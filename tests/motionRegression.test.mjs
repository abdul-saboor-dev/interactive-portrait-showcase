/**
 * motionRegression.test.mjs — regression tests for the jitter/slowness
 * regression Pink reported hands-on against the final preview
 * (commit b48b32a). These encode the motion-harness metrics
 * (PERFORMANCE_RECOVERY_REPORT.md) as permanent budgets, driving the
 * PRODUCTION damp/select/duration/loader code — not copies of it.
 *
 * Budgets encoded:
 *  1. Step input reaches the exact target cell fast, and rests there.
 *  2. Smooth traces: no out-of-order frame jumps, no A-B-A oscillation.
 *  3. On a capable-device budget the decoded cache NEVER evicts over
 *     a full load + revisit cycle (the thrash that caused stutter).
 *  4. Desktop pointer gain matches the original implementation
 *     (stage-relative), while phone screen-edges still reach extremes.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  damp, selectFrameIndex, yawPitchToFractionalGrid,
  gridToIndex, normalizePointerToStage, normalizedToYawPitch,
  NEUTRAL_YAW, NEUTRAL_PITCH, COLS,
} from '../src/features/portrait/frameData.js';
import { FrameLoader } from '../src/features/portrait/frameLoader.js';
import { resolveCacheBudget } from '../src/features/portrait/cacheBudget.js';
import { stageSidePx } from '../src/features/portrait/stageLayout.js';

const DT = 1000 / 60;
const allLoaded = () => new Set(Array.from({ length: 340 }, (_, i) => i));
const cellOf = (yaw, pitch) => {
  const { col, row } = yawPitchToFractionalGrid(yaw, pitch);
  return gridToIndex(Math.round(col), Math.round(row));
};

/** Simulate the production TRACKING loop (damp → select) at 60 fps.
 *  Starts settled at the first target (traces are continuous paths,
 *  not teleports from neutral). */
function simulateTracking(targets) {
  const loaded = allLoaded();
  let cur = { ...targets[0] };
  let idx = cellOf(cur.yaw, cur.pitch);
  const seq = [];
  for (const tgt of targets) {
    cur = {
      yaw: damp(cur.yaw, tgt.yaw, DT, 35),
      pitch: damp(cur.pitch, tgt.pitch, DT, 35),
    };
    const { col, row } = yawPitchToFractionalGrid(cur.yaw, cur.pitch);
    idx = selectFrameIndex(col, row, idx, loaded);
    seq.push(idx);
  }
  return seq;
}

test('step input: exact target cell reached within 200 ms and held at rest', () => {
  // 100 ms at neutral, then a step to (15°, -8°) held for ~3 s.
  const targets = [
    ...Array.from({ length: 6 }, () => ({ yaw: NEUTRAL_YAW, pitch: NEUTRAL_PITCH })),
    ...Array.from({ length: 174 }, () => ({ yaw: 15, pitch: -8 })),
  ];
  const seq = simulateTracking(targets);
  const targetCell = cellOf(15, -8);
  const firstHit = seq.findIndex((v, i) => i >= 6 && v === targetCell);
  assert.ok(firstHit > 0, 'target cell is reached');
  const latencyMs = (firstHit - 6) * DT;
  assert.ok(latencyMs <= 200, `step latency ${latencyMs.toFixed(0)} ms exceeds 200 ms budget`);
  // Rest accuracy: the final resting frame IS the target cell (the
  // old 0.18 hysteresis left it one cell off — never reaching it).
  assert.equal(seq[seq.length - 1], targetCell);
});

test('smooth traces: no out-of-order jumps and no A-B-A oscillation', () => {
  const traces = {
    circle: Array.from({ length: 360 }, (_, i) => {
      const a = (i / 360) * Math.PI * 4;
      return { yaw: Math.cos(a) * 12, pitch: Math.sin(a) * 8 };
    }),
    reversals: Array.from({ length: 384 }, (_, i) => {
      const ph = (i % 48) / 48;
      const tri = ph < 0.5 ? ph * 2 : 2 - ph * 2;
      return { yaw: -14 + 28 * tri, pitch: NEUTRAL_PITCH };
    }),
    diagonal: Array.from({ length: 144 }, (_, i) => {
      const legs = [[-18, -16], [18, 12], [-18, -16], [NEUTRAL_YAW, NEUTRAL_PITCH]];
      const leg = Math.min(3, Math.floor(i / 36));
      const u = (i % 36) / 36;
      const a = leg === 0 ? { yaw: NEUTRAL_YAW, pitch: NEUTRAL_PITCH } : { yaw: legs[leg - 1][0], pitch: legs[leg - 1][1] };
      return { yaw: a.yaw + (legs[leg][0] - a.yaw) * u, pitch: a.pitch + (legs[leg][1] - a.pitch) * u };
    }),
  };
  for (const [name, targets] of Object.entries(traces)) {
    const seq = simulateTracking(targets);
    // A-B-A is asserted on the smooth paths (circle, reversals). The
    // diagonal's sharp corners can legitimately graze a cell corner
    // and revisit a frame once — the original shows the same single
    // occurrence in the harness — so the diagonal is held to the
    // no-jump rule below only.
    if (name !== 'diagonal') {
      for (let i = 2; i < seq.length; i++) {
        assert.ok(!(seq[i] === seq[i - 2] && seq[i] !== seq[i - 1]), `${name}: A-B-A oscillation at tick ${i}`);
      }
    }
    for (let i = 1; i < seq.length; i++) {
      if (seq[i] === seq[i - 1]) continue;
      const dc = Math.abs((seq[i] % COLS) - (seq[i - 1] % COLS));
      const dr = Math.abs(Math.floor(seq[i] / COLS) - Math.floor(seq[i - 1] / COLS));
      assert.ok(Math.max(dc, dr) <= 1, `${name}: out-of-order jump of ${Math.max(dc, dr)} cells at tick ${i}`);
    }
  }
});

test('capable-device cache: full load + revisit cycle evicts nothing', async () => {
  // Drive the real FrameLoader with an instant fake decoder on the
  // standard (capable desktop) budget. After all 340 frames load,
  // sweeping the pointer across the whole grid must not evict or
  // re-decode a single frame — the bounded-cache thrash (1,245
  // evictions / 1,025 re-decodes per 60 s at the old 120 budget) is
  // the regression this guards.
  assert.equal(resolveCacheBudget({}).maxEntries, 340);
  let decodes = 0;
  const loader = new FrameLoader({
    decodeFrame: async () => { decodes++; return { close() {} }; },
    cacheBudget: resolveCacheBudget({}),
    retryDelayMs: 1,
  });
  loader.start();
  for (let i = 0; i < 200 && loader.loadedSet.size < 340; i++) {
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.equal(loader.loadedSet.size, 340, 'all frames resident after load');
  assert.equal(decodes, 340, 'each frame decoded exactly once during load');
  // Revisit the entire grid via the predictive path.
  for (let row = 0; row < 17; row++) {
    for (let col = 0; col < 20; col++) loader.prioritize(col, row, 1, 0);
  }
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(loader.loadedSet.size, 340, 'no frame evicted during revisit sweep');
  assert.equal(decodes, 340, 'no re-decodes during revisit sweep');
  loader.destroy();
});

test('desktop pointer gain matches the original stage-relative mapping', () => {
  // At 1920×1080 the stage side is min(96vh, 1400, 100vw) ≈ 1037 px,
  // centred. The original mapped yaw across the STAGE; the regressed
  // build mapped across the full 1920 px viewport (≈1.85× less gain).
  const side = stageSidePx(1920, 1080);
  const rect = { cx: 960, cy: 540, width: side, height: side };
  // Pointer at the stage's right edge → extreme yaw; at stage centre → 0.
  const edge = normalizePointerToStage(960 + side / 2, 540, rect, 1920, 1080);
  assert.equal(normalizedToYawPitch(edge.nx, edge.ny).yaw, 20);
  const centre = normalizePointerToStage(960, 540, rect, 1920, 1080);
  assert.deepEqual(centre, { nx: 0, ny: 0 });
  // Gain check: 100 px of pointer travel from centre produces the
  // original's yaw delta (100/side of the full 40° range), not the
  // regressed viewport gain (100/1920).
  const moved = normalizePointerToStage(1060, 540, rect, 1920, 1080);
  const yaw = normalizedToYawPitch(moved.nx, moved.ny).yaw;
  assert.ok(Math.abs(yaw - (100 / side) * 40) < 0.6, `yaw gain ${yaw.toFixed(2)}° per 100px ≈ original ${(100 / side * 40).toFixed(2)}°`);
});

test('phone: screen edge still reaches the extreme pose when the stage overflows', () => {
  // 390×844 portrait: stage side = 92svh ≈ 776 px, centred → the stage
  // overflows horizontally (left edge ≈ -193). Mapping window becomes
  // the viewport width, so x=0 and x=390 are the extremes.
  const side = stageSidePx(390, 844);
  const rect = { cx: 195, cy: 844 - side / 2, width: side, height: side };
  const left = normalizePointerToStage(0, 422, rect, 390, 844);
  const right = normalizePointerToStage(390, 422, rect, 390, 844);
  assert.equal(left.nx, -1);
  assert.equal(right.nx, 1);
  assert.equal(normalizedToYawPitch(left.nx, left.ny).yaw, -20);
  assert.equal(normalizedToYawPitch(right.nx, right.ny).yaw, 20);
});
