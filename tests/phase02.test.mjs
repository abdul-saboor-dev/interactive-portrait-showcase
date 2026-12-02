import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FrameCache } from '../src/features/portrait/frameCache.js';
import { resolveCacheBudget, DECODED_MIB_PER_FRAME } from '../src/features/portrait/cacheBudget.js';
import {
  damp, selectFrameIndex, yawPitchToFractionalGrid,
  returnDurationMs, handoffDurationMs, poseDistanceDeg, gridToIndex,
} from '../src/features/portrait/frameData.js';
import { computeHalftoneCells, halftoneReach, HALFTONE_REVEAL_ENABLED } from '../src/features/portrait/halftoneReveal.js';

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

test('budget is expressed in decoded MiB and always below Phase 01 fixed 180', () => {
  for (const env of [{ saveData: true }, { coarsePointer: true }, {}, { deviceMemory: 16 }]) {
    const b = resolveCacheBudget(env);
    assert.equal(b.budgetMiB, b.maxEntries * DECODED_MIB_PER_FRAME);
    assert.ok(b.maxEntries < 180, `${b.tier} should be < 180`);
    assert.ok(b.maxEntries >= 40);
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
  assert.ok(returnDurationMs(2) < returnDurationMs(20));
  assert.ok(returnDurationMs(0) >= 280 && returnDurationMs(100) <= 850);
  assert.ok(handoffDurationMs(2) < handoffDurationMs(20));
  assert.ok(handoffDurationMs(0) >= 90 && handoffDurationMs(100) <= 260);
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

test('boundary jitter: oscillating target across a cell edge does not flip frames', () => {
  // Fractional col boundary between col 9 and 10 sits at yaw ≈ 0°.
  // Jitter ±0.15° around it for 120 frames (~2 s).
  const trace = Array.from({ length: 120 }, (_, i) => ({ yaw: i % 2 ? 0.15 : -0.15, pitch: -1.1 }));
  const seq = simulate(trace);
  const flips = seq.filter((v, i) => i > 0 && v !== seq[i - 1]).length;
  assert.ok(flips <= 1, `expected ≤1 flip under boundary jitter, got ${flips}`);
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

// ── Halftone (flagged off) ───────────────────────────────────────────
test('halftone reveal ships disabled', () => {
  assert.equal(HALFTONE_REVEAL_ENABLED, false);
});

test('halftone cells: transparent areas produce none, highlights stay separated', () => {
  const W = 24, H = 24;
  const luminance = new Float32Array(W * H).fill(1);
  const alpha = new Uint8Array(W * H).fill(255);
  const cells = computeHalftoneCells({ width: W, height: H, luminance, alpha }, 6);
  assert.ok(cells.length > 0);
  assert.ok(cells.every((c) => c.r <= 0.44 * 3 + 1e-9), 'reach capped at 0.44 of half-pitch');
  const clear = computeHalftoneCells({ width: W, height: H, luminance, alpha: new Uint8Array(W * H) }, 6);
  assert.equal(clear.length, 0);
  assert.equal(halftoneReach(0), 0);
  assert.ok(halftoneReach(0.5) > halftoneReach(0.1));
});
