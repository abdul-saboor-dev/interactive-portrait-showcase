/**
 * Motion engine simulation — drives the REAL selection/damping/cache code
 * from the repo (frameData.js, frameCache.js) plus faithful fixtures for
 * the original implementation's logic (verified line-by-line against
 * git 71ac819: damp alpha = 1-exp(-dt/35), fixed 500/120 ms easeInOutCubic
 * transitions, nearestLoadedIndex selection with NO hysteresis, unbounded
 * Image-element store that never evicts).
 */
import {
  damp, easeInOutCubic, selectFrameIndex, nearestLoadedIndex,
  yawPitchToFractionalGrid, returnDurationMs, handoffDurationMs,
  poseDistanceDeg, predictiveIndices, buildStagedOrder, indexToGrid, gridToIndex,
  NEUTRAL_YAW, NEUTRAL_PITCH, COLS, ROWS,
} from '../src/features/portrait/frameData.js';
import { FrameCache } from '../src/features/portrait/frameCache.js';

export const DT = 1000 / 60;
const NEUTRAL = { yaw: NEUTRAL_YAW, pitch: NEUTRAL_PITCH };

/** Simulated decoder/loader: staged queue, concurrency, per-frame decode
 *  latency, real FrameCache (or unbounded Map for the original). */
export class DecodeSim {
  constructor({ cacheMax = Infinity, decodeMs = 25, concurrency = 6, predictive = true } = {}) {
    this.decodeMs = decodeMs; this.concurrency = concurrency; this.predictive = predictive;
    this.time = 0;
    this.loadedSet = new Set();
    this.stats = { hits: 0, misses: 0, evictions: 0, decodes: 0, redecodes: 0 };
    this.everLoaded = new Set();
    if (cacheMax === Infinity) {
      this.store = new Map();
      this.get = (i) => this.store.get(i) ?? null;
      this.put = (i, v) => { this.store.set(i, v); };
    } else {
      this.cache = new FrameCache(cacheMax, { onEvict: (idx) => { this.loadedSet.delete(idx); this.stats.evictions++; } });
      this.cache.pin(gridToIndex(9, 9));
      this.get = (i) => this.cache.get(i);
      this.put = (i, v) => this.cache.set(i, v);
    }
    const { critical, near, rest } = buildStagedOrder();
    this.queue = [...critical, ...near, ...rest];
    this.queued = new Set(this.queue);
    this.inFlight = new Map(); // idx -> completion time
    this.lastPrioCell = { col: -1, row: -1 };
  }
  getImage(idx) {
    const v = this.get(idx);
    if (v) this.stats.hits++; else this.stats.misses++;
    return v;
  }
  prioritize(col, row, dirC, dirR) {
    if (!this.predictive) return;
    const around = predictiveIndices(col, row, dirC, dirR);
    if (this.cache) this.cache.setProtected(around);
    const wanted = around.filter((i) => !this.loadedSet.has(i) && !this.inFlight.has(i));
    if (!wanted.length) return;
    const ws = new Set(wanted);
    for (const i of wanted) this.queued.add(i);
    this.queue = [...wanted, ...this.queue.filter((i) => !ws.has(i))];
  }
  /** Advance simulated loader time to t (ms). */
  advanceTo(t) {
    // complete decodes whose time has come, in completion order; pump queue
    for (;;) {
      // start new decodes if slots free
      while (this.inFlight.size < this.concurrency && this.queue.length) {
        const idx = this.queue.shift();
        this.queued.delete(idx);
        if (this.loadedSet.has(idx) || this.inFlight.has(idx)) continue;
        this.inFlight.set(idx, this.time + this.decodeMs);
      }
      // find earliest completion <= t
      let nextIdx = -1, nextT = Infinity;
      for (const [i, ct] of this.inFlight) if (ct < nextT) { nextT = ct; nextIdx = i; }
      if (nextIdx === -1 || nextT > t) break;
      this.time = nextT;
      this.inFlight.delete(nextIdx);
      this.stats.decodes++;
      if (this.everLoaded.has(nextIdx)) this.stats.redecodes++;
      this.everLoaded.add(nextIdx);
      this.put(nextIdx, { idx: nextIdx, close() {} });
      this.loadedSet.add(nextIdx);
    }
    this.time = t;
    // also start decodes at current time if slots free
    while (this.inFlight.size < this.concurrency && this.queue.length) {
      const idx = this.queue.shift();
      this.queued.delete(idx);
      if (this.loadedSet.has(idx) || this.inFlight.has(idx)) continue;
      this.inFlight.set(idx, this.time + this.decodeMs);
    }
  }
}

const clampNum = (v, a, b) => Math.max(a, Math.min(b, v));
const CONFIGS = {
  original: { tau: 35, hysteresis: null, durations: 'fixed', cacheMax: Infinity, predictive: false, decodeMs: 25 },
  phase01:  { tau: 35, hysteresis: 0.18, durations: 'fixed', cacheMax: 180, predictive: true, decodeMs: 25 },
  current:  { tau: 35, hysteresis: 0.18, durations: 'distance', cacheMax: 120, predictive: true, decodeMs: 25 },
  // performance-recovery production configuration: hysteresis 0 (the
  // frameData default), all 340 frames resident on capable devices,
  // tightened duration clamps (240+10d / 80+4d, caps 560/150).
  recovered: { tau: 35, hysteresis: 0, durations: 'distance', cacheMax: 340, predictive: true, decodeMs: 25,
    returnFn: (d) => clampNum(240 + d * 10, 240, 560), handoffFn: (d) => clampNum(80 + d * 4, 80, 150) },
};

/**
 * Run one trace. trace(tMs) -> {yaw,pitch} target, or null for "no input"
 * (idle). Returns per-tick records + summary metrics.
 */
export function runTrace(configNameOrObj, traceFn, durationMs, { warm = false } = {}) {
  const cfg = typeof configNameOrObj === 'string' ? { ...CONFIGS[configNameOrObj] } : { ...CONFIGS.current, ...configNameOrObj };
  const sim = new DecodeSim(cfg);
  if (warm) {
    // Pre-decode everything through the same cache (fast-forward loader):
    // run the pump until queue drained, ignoring interaction.
    let t = 0;
    while (sim.queue.length || sim.inFlight.size) { t += 50; sim.advanceTo(t); if (t > 600000) break; }
    sim.time = 0;
  }
  const state = {
    cur: { ...NEUTRAL }, tgt: { ...NEUTRAL },
    mode: 'tracking', startYaw: NEUTRAL.yaw, startPitch: NEUTRAL.pitch, startTick: -1, duration: 0,
    lastIdx: -1, lastInputT: -Infinity,
  };
  const records = [];
  const ticks = Math.floor(durationMs / DT);
  for (let k = 0; k <= ticks; k++) {
    const t = k * DT;
    sim.advanceTo(t);
    const input = traceFn(t);
    if (input) {
      state.lastInputT = t;
      if (state.mode === 'returning') {
        state.mode = 'handoff';
        state.startYaw = state.cur.yaw; state.startPitch = state.cur.pitch; state.startTick = k;
        const d = poseDistanceDeg(state.cur.yaw, state.cur.pitch, input.yaw, input.pitch);
        state.duration = cfg.handoffFn ? cfg.handoffFn(d) : (cfg.durations === 'fixed' ? 120 : handoffDurationMs(d));
        state.tgt = { ...input };
      } else if (state.mode === 'handoff') {
        state.tgt = { ...input };
      } else {
        state.tgt = { ...input };
      }
      // predictive prioritisation on target-cell change (current/phase01 behaviour)
      const { col: fc, row: fr } = yawPitchToFractionalGrid(input.yaw, input.pitch);
      const tc = Math.round(fc), tr = Math.round(fr);
      if (tc !== sim.lastPrioCell.col || tr !== sim.lastPrioCell.row) {
        const dirC = Math.sign(tc - sim.lastPrioCell.col), dirR = Math.sign(tr - sim.lastPrioCell.row);
        sim.lastPrioCell = { col: tc, row: tr };
        sim.prioritize(tc, tr, dirC, dirR);
      }
    } else if (state.mode === 'tracking' && t - state.lastInputT >= 2000 && state.lastInputT > -Infinity) {
      // idle → begin return (mirrors IDLE_MS timer)
      const d = poseDistanceDeg(state.cur.yaw, state.cur.pitch, NEUTRAL.yaw, NEUTRAL.pitch);
      if (d >= 0.05) {
        state.mode = 'returning';
        state.startYaw = state.cur.yaw; state.startPitch = state.cur.pitch; state.startTick = k;
        state.duration = cfg.returnFn ? cfg.returnFn(d) : (cfg.durations === 'fixed' ? 500 : returnDurationMs(d));
        state.tgt = { ...NEUTRAL };
      }
      state.lastInputT = Infinity; // don't retrigger
    }

    // --- animation step (mirrors PortraitCanvas draw tick) ---
    if (state.mode === 'returning' || state.mode === 'handoff') {
      if (state.startTick < 0) state.startTick = k;
      const elapsed = (k - state.startTick) * DT;
      const tt = Math.min(elapsed / state.duration, 1);
      const e = easeInOutCubic(tt);
      const end = state.mode === 'returning' ? NEUTRAL : state.tgt;
      state.cur.yaw = state.startYaw + (end.yaw - state.startYaw) * e;
      state.cur.pitch = state.startPitch + (end.pitch - state.startPitch) * e;
      if (tt >= 1) { state.cur = { ...end }; state.mode = 'tracking'; state.startTick = -1; }
    } else {
      state.cur.yaw = damp(state.cur.yaw, state.tgt.yaw, DT, cfg.tau);
      state.cur.pitch = damp(state.cur.pitch, state.tgt.pitch, DT, cfg.tau);
    }

    // --- frame selection (real code) ---
    const { col: fc, row: fr } = yawPitchToFractionalGrid(state.cur.yaw, state.cur.pitch);
    let idx;
    if (cfg.hysteresis === null) idx = nearestLoadedIndex(fc, fr, sim.loadedSet);
    else idx = selectFrameIndex(fc, fr, state.lastIdx, sim.loadedSet, cfg.hysteresis);
    let displayed = state.lastIdx;
    let fallbackDist = 0;
    if (idx >= 0) {
      const img = sim.getImage(idx);
      if (img) displayed = idx;
    }
    const ideal = nearestLoadedIndex(fc, fr, new Set(Array.from({ length: 340 }, (_, i) => i)));
    if (displayed >= 0 && ideal >= 0) {
      const dc = Math.abs((displayed % COLS) - (ideal % COLS));
      const dr = Math.abs(Math.floor(displayed / COLS) - Math.floor(ideal / COLS));
      fallbackDist = Math.max(dc, dr);
    }
    state.lastIdx = displayed;
    records.push({ t, yaw: state.cur.yaw, pitch: state.cur.pitch, tgtYaw: state.tgt.yaw, tgtPitch: state.tgt.pitch, idx: displayed, ideal, fallbackDist, mode: state.mode });
  }
  return { records, cacheStats: { ...sim.stats, resident: sim.loadedSet.size } };
}

export function summarize(records) {
  let changes = 0, aba = 0, jumps = 0, fallbackTicks = 0, maxFallback = 0;
  const seq = records.map((r) => r.idx);
  for (let i = 1; i < seq.length; i++) {
    if (seq[i] !== seq[i - 1]) {
      changes++;
      const dc = Math.abs((seq[i] % COLS) - (seq[i - 1] % COLS));
      const dr = Math.abs(Math.floor(seq[i] / COLS) - Math.floor(seq[i - 1] / COLS));
      if (Math.max(dc, dr) > 1) jumps++;
    }
    if (i >= 2 && seq[i] === seq[i - 2] && seq[i] !== seq[i - 1]) aba++;
    if (records[i].fallbackDist > 0) fallbackTicks++;
    if (records[i].fallbackDist > maxFallback) maxFallback = records[i].fallbackDist;
  }
  return { changes, aba, jumps, fallbackTicks, maxFallback };
}
