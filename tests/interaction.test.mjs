/**
 * interaction.test.mjs — pointer normalisation and the
 * interrupted-recovery contract at unit level.
 *
 * Touch/mouse both flow through normalizePointerToStage
 * (performance-recovery): a stage-centred window of
 * min(stage, viewport) per axis — a touch at the screen edge reaches
 * the extreme pose even when the stage is wider than the screen
 * (portrait art direction), and desktop gain matches the original
 * canvas-relative mapping. normalizePointerToViewport is retained as
 * a utility and still covered below. Recovery interruption is
 * simulated with the production damp/select code: redirecting
 * mid-return must continue from the displayed pose with no
 * positional jump and no neighbour-skipping.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizePointerToViewport, normalizedToYawPitch,
  damp, selectFrameIndex, yawPitchToFractionalGrid,
  easeInOutCubic, poseDistanceDeg, handoffDurationMs,
} from '../src/features/portrait/frameData.js';

test('viewport normalisation: screen edges are the extremes, centre is 0', () => {
  assert.deepEqual(normalizePointerToViewport(0, 0, 390, 844), { nx: -1, ny: -1 });
  assert.deepEqual(normalizePointerToViewport(390, 844, 390, 844), { nx: 1, ny: 1 });
  assert.deepEqual(normalizePointerToViewport(195, 422, 390, 844), { nx: 0, ny: 0 });
  // Out-of-viewport positions clamp instead of exceeding the grid.
  assert.deepEqual(normalizePointerToViewport(-50, 9999, 390, 844), { nx: -1, ny: 1 });
  assert.deepEqual(normalizePointerToViewport(10, 10, 0, 0), { nx: 0, ny: 0 });
});

test('screen-edge touch maps to the extreme yaw/pitch', () => {
  const { nx, ny } = normalizePointerToViewport(390, 0, 390, 844);
  const { yaw, pitch } = normalizedToYawPitch(nx, ny);
  assert.equal(yaw, 20);
  assert.equal(pitch, -20);
});

test('interrupted recovery: HANDOFF redirect is continuous, monotonic, no snap back', () => {
  const allLoaded = new Set(Array.from({ length: 340 }, (_, i) => i));
  // The real path: a mid-return pose is redirected via HANDOFF —
  // easeInOutCubic over handoffDurationMs from the DISPLAYED pose to
  // the new target (PortraitCanvas). Simulate exactly that at 60 fps.
  const start = { yaw: 10, pitch: 5 };
  const target = { yaw: -18, pitch: -12 };
  const dist = poseDistanceDeg(start.yaw, start.pitch, target.yaw, target.pitch);
  const duration = handoffDurationMs(dist);
  let prevIdx = -1;
  let prev = { ...start };
  let maxStepDeg = 0;
  let prevDist = dist;
  const visited = [];
  for (let elapsed = 0; elapsed <= duration + 16; elapsed += 16.7) {
    const t = Math.min(elapsed / duration, 1);
    const e = easeInOutCubic(t);
    const cur = {
      yaw: start.yaw + (target.yaw - start.yaw) * e,
      pitch: start.pitch + (target.pitch - start.pitch) * e,
    };
    maxStepDeg = Math.max(maxStepDeg, Math.hypot(cur.yaw - prev.yaw, cur.pitch - prev.pitch));
    prev = { ...cur };
    const d = poseDistanceDeg(cur.yaw, cur.pitch, target.yaw, target.pitch);
    assert.ok(d <= prevDist + 1e-9, 'approach is monotonic — never moves away or snaps back');
    prevDist = d;
    const { col, row } = yawPitchToFractionalGrid(cur.yaw, cur.pitch);
    const idx = selectFrameIndex(col, row, prevIdx, allLoaded);
    if (idx !== prevIdx) visited.push(idx);
    prevIdx = idx;
  }
  // Continuity bound: easeInOutCubic's peak slope is 3× its average,
  // so the largest legitimate per-frame step for this handoff is
  // dist × 3 × (dt/duration). A snap would blow far past it.
  const peakBound = dist * 3 * (16.7 / duration) * 1.1;
  assert.ok(maxStepDeg <= peakBound, `largest per-frame step ${maxStepDeg.toFixed(2)}° exceeds eased peak bound ${peakBound.toFixed(2)}°`);
  // (The old absolute <7° cap encoded Phase 02's 260 ms handoff
  // maximum; the performance-recovery clamp is 150 ms, so a full-range
  // handoff's legitimate eased peak step is larger — the relative
  // peakBound above is the snap detector that matters.)
  // No A-B-A oscillation in the visited frame sequence.
  for (let i = 2; i < visited.length; i++) {
    assert.notEqual(visited[i], visited[i - 2], `oscillation at ${visited[i - 2]}→${visited[i - 1]}→${visited[i]}`);
  }
  // Lands exactly on the target's frame.
  const end = yawPitchToFractionalGrid(target.yaw, target.pitch);
  assert.equal(prevIdx, selectFrameIndex(end.col, end.row, -1, allLoaded));
});

test('slow drift under TRACKING damp never skips a neighbour cell', () => {
  const allLoaded = new Set(Array.from({ length: 340 }, (_, i) => i));
  let cur = { yaw: -1.1, pitch: -1.1 };
  const target = { yaw: 6, pitch: 3 };
  let prevIdx = -1;
  for (let frame = 0; frame < 600; frame++) {
    // Slow drift: small tau-relative steps via a distant, creeping target.
    const creep = {
      yaw: -1.1 + (target.yaw + 1.1) * Math.min(1, frame / 600),
      pitch: -1.1 + (target.pitch + 1.1) * Math.min(1, frame / 600),
    };
    cur = { yaw: damp(cur.yaw, creep.yaw, 16.7, 35), pitch: damp(cur.pitch, creep.pitch, 16.7, 35) };
    const { col, row } = yawPitchToFractionalGrid(cur.yaw, cur.pitch);
    const idx = selectFrameIndex(col, row, prevIdx, allLoaded);
    if (prevIdx >= 0 && idx !== prevIdx) {
      const dc = Math.abs((idx % 20) - (prevIdx % 20));
      const dr = Math.abs(Math.floor(idx / 20) - Math.floor(prevIdx / 20));
      assert.ok(dc <= 1 && dr <= 1, `neighbour skip ${prevIdx}→${idx}`);
    }
    prevIdx = idx;
  }
});
