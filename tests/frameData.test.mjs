import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  COLS, ROWS, NEUTRAL_COL, NEUTRAL_ROW,
  gridToIndex, indexToGrid, yawPitchToFractionalGrid, normalizedToYawPitch,
  nearestLoadedIndex, selectFrameIndex, buildPreloadOrder, buildStagedOrder,
  predictiveIndices, chebyshevFromNeutral, damp, easeInOutCubic, clamp,
  getFrameUrl,
} from '../src/features/portrait/frameData.js';

const NEUTRAL_IDX = gridToIndex(NEUTRAL_COL, NEUTRAL_ROW);
const allLoaded = () => new Set(Array.from({ length: COLS * ROWS }, (_, i) => i));

test('grid mapping is a bijection over 340 frames', () => {
  assert.equal(COLS * ROWS, 340);
  for (let idx = 0; idx < 340; idx++) {
    const { col, row } = indexToGrid(idx);
    assert.equal(gridToIndex(col, row), idx);
    assert.ok(col >= 0 && col < COLS && row >= 0 && row < ROWS);
  }
});

test('neutral pose is index 189 at col 9, row 9', () => {
  assert.equal(NEUTRAL_IDX, 189);
  assert.deepEqual(indexToGrid(189), { col: 9, row: 9 });
});

test('frame URL for neutral matches the index.html preload', () => {
  assert.equal(
    getFrameUrl(9, 9),
    '/frames/Abdul-Saboor_189_9_9_yaw-1.1_pitch-1.1_px-0.8_py0.8.webp',
  );
});

test('pointer normalisation maps corners and centre correctly', () => {
  assert.deepEqual(normalizedToYawPitch(-1, -1), { yaw: -20, pitch: -20 });
  const br = normalizedToYawPitch(1, 1);
  assert.equal(br.yaw, 20);
  assert.ok(Math.abs(br.pitch - 13.7) < 1e-9);
  const c = normalizedToYawPitch(0, 0);
  assert.equal(c.yaw, 0);
  assert.ok(Math.abs(c.pitch - -3.15) < 1e-9);
});

test('yaw/pitch → fractional grid round-trips at cell centres', () => {
  const { col, row } = yawPitchToFractionalGrid(-1.1, -1.1);
  // The yaw/pitch tables are rounded to 0.1°, so the linear map lands
  // ~0.023 cells off the exact centre — it still rounds to cell 9.
  assert.ok(Math.abs(col - 9) < 0.05, `col ${col}`);
  assert.ok(Math.abs(row - 9) < 0.05, `row ${row}`);
});

test('nearest loaded falls back when the exact frame is missing', () => {
  const loaded = new Set([NEUTRAL_IDX]);
  assert.equal(nearestLoadedIndex(0, 0, loaded), NEUTRAL_IDX);
  assert.equal(nearestLoadedIndex(9, 9, new Set()), -1);
});

test('frame selection defaults to plain nearest-cell (performance-recovery)', () => {
  // The production default hysteresis is 0: the displayed frame is
  // always the nearest loaded cell, so the portrait can never rest a
  // cell away from where the pointer points (the Phase 01 0.18
  // hysteresis did exactly that — see PERFORMANCE_RECOVERY_REPORT.md).
  const loaded = allLoaded();
  const current = gridToIndex(9, 9);
  assert.equal(selectFrameIndex(9.6, 9, current, loaded), gridToIndex(10, 9));
  assert.equal(selectFrameIndex(9.4, 9, current, loaded), current);
  // Current frame missing → nearest fallback still works.
  loaded.delete(current);
  assert.notEqual(selectFrameIndex(9.1, 9, current, loaded), current);
});

test('explicit hysteresis still widens the current cell when requested', () => {
  // The mechanism remains available for experiments; production does
  // not use it (default 0 above).
  const loaded = allLoaded();
  const current = gridToIndex(9, 9);
  assert.equal(selectFrameIndex(9.6, 9, current, loaded, 0.18), current);
  assert.notEqual(selectFrameIndex(9.8, 9, current, loaded, 0.18), current);
});

test('preload order covers every frame exactly once, centre first', () => {
  const order = buildPreloadOrder();
  assert.equal(order.length, 340);
  assert.equal(new Set(order).size, 340);
  assert.equal(order[0], NEUTRAL_IDX);
});

test('staged order: 9 critical + 40 near + 291 rest, no overlaps', () => {
  const { critical, near, rest } = buildStagedOrder();
  assert.equal(critical.length, 9);
  assert.equal(near.length, 40);
  assert.equal(rest.length, 291);
  const all = [...critical, ...near, ...rest];
  assert.equal(new Set(all).size, 340);
  assert.ok(critical.includes(NEUTRAL_IDX));
  for (const idx of critical) assert.ok(chebyshevFromNeutral(idx) <= 1);
  for (const idx of near) assert.ok(chebyshevFromNeutral(idx) <= 3);
});

test('predictive indices stay in-grid, deduped, and lead with the direction of travel', () => {
  const idxs = predictiveIndices(9, 9, 1, 0);
  assert.equal(new Set(idxs).size, idxs.length);
  for (const idx of idxs) {
    const { col, row } = indexToGrid(idx);
    assert.ok(col >= 0 && col < COLS && row >= 0 && row < ROWS);
  }
  // Moving right: a cell to the right of target is prioritised.
  assert.ok(idxs.some((i) => indexToGrid(i).col > 9));
  // Corner case: no out-of-range indices at the grid edge.
  const corner = predictiveIndices(0, 0, -1, -1);
  assert.ok(corner.every((i) => i >= 0 && i < 340));
});

test('damp is frame-rate independent and snaps under reduced motion', () => {
  // Two 16ms steps ≈ one 32ms step (exponential damping property).
  const twoSteps = damp(damp(0, 10, 16, 35), 10, 16, 35);
  const oneStep = damp(0, 10, 32, 35);
  assert.ok(Math.abs(twoSteps - oneStep) < 1e-9);
  assert.equal(damp(0, 10, 16, 35, true), 10);
  assert.equal(damp(5, 10, 0, 35), 5);
});

test('easing endpoints and clamp', () => {
  assert.equal(easeInOutCubic(0), 0);
  assert.equal(easeInOutCubic(1), 1);
  assert.ok(Math.abs(easeInOutCubic(0.5) - 0.5) < 1e-12);
  assert.equal(clamp(5, 0, 3), 3);
  assert.equal(clamp(-5, 0, 3), 0);
});
