import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FrameCache } from '../src/features/portrait/frameCache.js';
import { resolveCacheBudget, DECODED_MIB_PER_FRAME } from '../src/features/portrait/cacheBudget.js';
import {
  damp, selectFrameIndex, yawPitchToFractionalGrid,
  returnDurationMs, handoffDurationMs, poseDistanceDeg, gridToIndex,
} from '../src/features/portrait/frameData.js';

const fakeBitmap = () => ({ closed: false, close() { this.closed = true; } });
const allLoaded = () => new Set(Array.from({ length: 340 }, (_, i) => i));

// ── Adaptive budget ──────────────────────────────────────────────────
test('budget tiers: constrained / mobile / standard / spacious', () => {
  assert.equal(resolveCacheBudget({ saveData: true }).tier, 'constrained');
  assert.equal(resolveCacheBudget({ effectiveType: 'slow-2g' }).tier, 'constrained');
  assert.equal(resolveCacheBudget({ deviceMemory: 2 }).tier, 'constrained');
  assert.equal(resolveCacheBudget({ coarsePointer: true }).tier, 'mobile');
  assert.equal(resolveCacheBudget({ deviceMemory: 4 }).tier, 'mobile');
  assert.equal(resolveCacheBudget({}).tier, 'standard');
  assert.equal(resolveCacheBudget({ deviceMemory: 16 }).tier, 'spacious');
  // Coarse pointer caps even a high-RAM device at mobile.
  assert.equal(resolveCacheBudget({ deviceMemory: 16, coarsePointer: true }).tier, 'mobile');
});

test('budget is expressed in decoded MiB; capable devices keep all 340 frames', () => {
  // Performance-recovery: memory is the LAST priority on capable
  // hardware. The bounded 120/168 budgets thrashed (harness: 1,245
  // evictions / 1,025 re-decodes in a 60 s session at 120). Standard
  // and spacious now hold the full frame set — the original
  // implementation's effective behaviour; bounded budgets remain only
  // for constrained signals and touch-first/lower-RAM devices.
  const byEnv = [
    [{ saveData: true }, 40],
    [{ coarsePointer: true }, 120],
    [{ deviceMemory: 4 }, 120],
    [{}, 340],
    [{ deviceMemory: 16 }, 340],
  ];
  for (const [env, entries] of byEnv) {
    const b = resolveCacheBudget(env);
    assert.equal(b.maxEntries, entries, `${b.tier} tier`);
    assert.equal(b.budgetMiB, b.maxEntries * DECODED_MIB_PER_FRAME);
  }
});

// ── Protected eviction ───────────────────────────────────────────────
test('protected neighbourhood survives eviction; unprotected LRU is evicted', () => {
  const cache = new FrameCache(4);
  const keep = fakeBitmap();
  cache.set(10, fakeBitmap()); cache.set(11, fakeBitmap());
  cache.set(12, keep); cache.set(13, fakeBitmap());
  cache.setProtected([12, 13]);
  cache.set(14, fakeBitmap()); // must evict 10, not protected 12/13
  assert.equal(cache.has(10), false);
  assert.equal(cache.has(12), true);
  assert.equal(keep.closed, false);
  cache.setProtected([]); // protection moves away → 12 becomes evictable
  cache.set(15, fakeBitmap()); cache.set(16, fakeBitmap());
  assert.equal(cache.size <= 4, true);
});

test('onEvict fires so the loader can drop the index from loadedSet', () => {
  const evicted = [];
  const cache = new FrameCache(2, { onEvict: (idx) => evicted.push(idx) });
  cache.set(1, fakeBitmap()); cache.set(2, fakeBitmap()); cache.set(3, fakeBitmap());
  assert.deepEqual(evicted, [1]);
});

test('prolonged interaction: cache stays bounded under a moving protected pose', () => {
  const cache = new FrameCache(resolveCacheBudget({ coarsePointer: true }).maxEntries);
  let closed = 0;
  // Simulate 3000 pose changes across the whole grid, protecting the
  // 3×3 neighbourhood each time and inserting every visited frame.
  for (let step = 0; step < 3000; step++) {
    const idx = step % 340;
    const col = idx % 20, row = Math.floor(idx / 20);
    const prot = [];
    for (let dc = -1; dc <= 1; dc++) for (let dr = -1; dr <= 1; dr++) {
      const c = Math.min(19, Math.max(0, col + dc)), r = Math.min(16, Math.max(0, row + dr));
      prot.push(gridToIndex(c, r));
    }
    cache.setProtected(prot);
    if (!cache.has(idx)) {
      const b = fakeBitmap();
      const orig = b.close.bind(b); b.close = () => { closed++; orig(); };
      cache.set(idx, b);
    } else cache.get(idx);
    assert.ok(cache.size <= cache.maxEntries, `size ${cache.size} exceeded budget at step ${step}`);
    for (const p of prot.slice(0, 1)) assert.ok(cache.has(p) || cache.size <= cache.maxEntries);
  }
  assert.ok(closed > 2000, `expected most frames evicted+closed over 3000 steps, got ${closed}`);
});

// ── Distance-aware durations ─────────────────────────────────────────
test('return/handoff durations scale with distance and stay clamped', () => {
  // Performance-recovery clamps: a full-range return ≈ the original
  // fixed 500 ms, a handoff ≈ the original 120 ms at typical
  // distances (Phase 02's 850/260 ms maxima read as slow in Pink's
  // hands-on testing).
  assert.ok(returnDurationMs(2) < returnDurationMs(20));
  assert.ok(returnDurationMs(0) >= 240 && returnDurationMs(100) <= 560);
  assert.ok(handoffDurationMs(2) < handoffDurationMs(20));
  assert.ok(handoffDurationMs(0) >= 80 && handoffDurationMs(100) <= 150);
  assert.equal(poseDistanceDeg(0, 0, 3, 4), 5);
});

// ── Synthetic pointer traces through damp + hysteresis selection ────
function simulate(traceYawPitch, dtMs = 16.7) {
  const loaded = allLoaded();
  let cur = { yaw: -1.1, pitch: -1.1 };
  let currentIdx = 189;
  const seq = [];
  for (const tgt of traceYawPitch) {
    cur = {
      yaw: damp(cur.yaw, tgt.yaw, dtMs, 35),
      pitch: damp(cur.pitch, tgt.pitch, dtMs, 35),
    };
    const { col, row } = yawPitchToFractionalGrid(cur.yaw, cur.pitch);
    currentIdx = selectFrameIndex(col, row, currentIdx, loaded);
    seq.push(currentIdx);
  }
  return seq;
}

test('boundary hover: slow oscillation across a cell edge tracks without A-B-A flips', () => {
  // REPLACED in the performance-recovery pass. The old test drove a
  // 30 Hz square-wave target (±0.15° alternating every tick) — an
  // input that cannot occur through the app itself (the pointer
  // jitter filter blocks sub-2.5px updates, and no hand or sensor
  // alternates at tick rate) — and the 0.18 hysteresis that satisfied
  // it caused the sticky-lag regression Pink reported. The realistic
  // case is a slow hover drifting across a boundary (6 Hz sine,
  // ±0.32° ≈ ±0.15 cells, the motion-harness trace): the frame SHOULD
  // follow genuine movement, but never oscillate A-B-A at tick level.
  const trace = Array.from({ length: 240 }, (_, i) => ({
    yaw: Math.sin((i / 240) * Math.PI * 2 * 6) * 0.32, pitch: -1.1,
  }));
  const seq = simulate(trace);
  let aba = 0;
  for (let i = 2; i < seq.length; i++) if (seq[i] === seq[i - 2] && seq[i] !== seq[i - 1]) aba++;
  assert.equal(aba, 0, 'no tick-level A-B-A oscillation during boundary hover');
});

test('static target near a boundary: pose settles on the nearest frame and stays', () => {
  // With a constant target the damped pose converges monotonically —
  // it crosses each boundary at most once, hysteresis or not. The
  // resting frame must be the target's true nearest cell.
  const trace = Array.from({ length: 180 }, () => ({ yaw: 0.4, pitch: -1.1 }));
  const seq = simulate(trace);
  const last = seq[seq.length - 1];
  const tail = seq.slice(-30);
  assert.ok(tail.every((v) => v === last), 'resting frame is stable');
  const { col, row } = yawPitchToFractionalGrid(0.4, -1.1);
  assert.equal(last, gridToIndex(Math.round(col), Math.round(row)), 'resting frame is the nearest cell');
});

test('circular trace: no A-B-A oscillation in the frame sequence', () => {
  const trace = [];
  for (let i = 0; i < 240; i++) {
    const t = (i / 240) * Math.PI * 2;
    trace.push({ yaw: Math.cos(t) * 10, pitch: Math.sin(t) * 8 - 1.1 });
  }
  const seq = simulate(trace);
  let aba = 0;
  for (let i = 2; i < seq.length; i++) if (seq[i] === seq[i - 2] && seq[i] !== seq[i - 1]) aba++;
  assert.equal(aba, 0);
  assert.ok(new Set(seq).size > 12, 'circle should visit many poses');
});

test('fast diagonal: damped pose reaches the corner cell quickly, without overshoot frames', () => {
  const trace = Array.from({ length: 60 }, () => ({ yaw: 20, pitch: 13.7 }));
  const seq = simulate(trace);
  assert.equal(seq[seq.length - 1], gridToIndex(19, 16));
  const reachAt = seq.findIndex((v) => v === gridToIndex(19, 16));
  assert.ok(reachAt > 0 && reachAt < 30, `corner reached at frame ${reachAt} (~${reachAt * 16.7}ms)`);
});

test('slow drift: frame changes are single-step (no skipped neighbours)', () => {
  const trace = [];
  for (let i = 0; i <= 200; i++) trace.push({ yaw: -1.1 + i * 0.1, pitch: -1.1 }); // 0.1°/frame drift
  const seq = simulate(trace);
  for (let i = 1; i < seq.length; i++) {
    const a = { c: seq[i - 1] % 20, r: Math.floor(seq[i - 1] / 20) };
    const b = { c: seq[i] % 20, r: Math.floor(seq[i] / 20) };
    assert.ok(Math.abs(b.c - a.c) <= 1 && Math.abs(b.r - a.r) <= 1, `jump ${seq[i - 1]}→${seq[i]}`);
  }
});
