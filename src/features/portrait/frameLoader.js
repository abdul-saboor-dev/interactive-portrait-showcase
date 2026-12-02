/**
 * frameLoader.js
 * Framework-free staged/predictive loading engine for the 340 frames.
 *
 *  Stage A (critical): neutral + 8 neighbours — drives progress reporting.
 *  Stage B (near):     Chebyshev ≤ 3 around neutral.
 *  Stage C (rest):     radial order, background.
 *  Predictive:         prioritize(col,row,dirCol,dirRow) re-queues the
 *                      frames the pointer is heading toward first.
 *
 * Guarantees: deduplication (an index is queued/in-flight at most once),
 * bounded retries (2, backoff 300ms·try), adaptive concurrency, abort on
 * destroy(), and a bounded decoded cache (FrameCache; the neutral frame
 * is pinned). A frame that exhausts retries stays missing — callers fall
 * back to the nearest loaded frame.
 *
 * The decoder is injectable for tests; the default uses fetch +
 * createImageBitmap (decoded resource that close() can release), falling
 * back to <img> + decode().
 */
import {
  buildStagedOrder, predictiveIndices, getFrameUrl, indexToGrid, gridToIndex,
  COLS, ROWS,
} from './frameData.js';
import { NEUTRAL_INDEX } from './neutral.js';
import { FrameCache } from './frameCache.js';
import { resolveCacheBudget } from './cacheBudget.js';

// The critical frame is the canonical neutral pose (neutral.js) —
// pinned in the cache below and never evicted.
export const CENTER_IDX = NEUTRAL_INDEX; // 189
const MAX_RETRIES = 2;

export async function defaultDecodeFrame(url, signal) {
  if (typeof createImageBitmap === 'function' && typeof fetch === 'function') {
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    const blob = await res.blob();
    return createImageBitmap(blob);
  }
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}

export function defaultConcurrency() {
  if (typeof navigator === 'undefined') return 6;
  const conn = navigator.connection;
  if (conn?.saveData) return 2;
  if (conn?.effectiveType && /(^|-)2g$/.test(conn.effectiveType)) return 2;
  return 6;
}

export class FrameLoader {
  constructor({
    decodeFrame = defaultDecodeFrame,
    concurrency = defaultConcurrency(),
    cacheSize = null,
    cacheBudget = null,
    onProgress = null,
    retryDelayMs = 300,
  } = {}) {
    this.decodeFrame = decodeFrame;
    this.concurrency = concurrency;
    this.onProgress = onProgress;
    this.retryDelayMs = retryDelayMs;
    // Device-aware decoded budget (cacheBudget.js): an explicit
    // cacheSize still wins (tests, tuning), otherwise the tier for
    // this device decides — 40 MiB constrained, 120 mobile, and all
    // 340 frames resident on capable (standard/spacious) devices.
    this.cacheBudget = cacheBudget ?? resolveCacheBudget();
    // When a decoded frame is evicted it must also leave loadedSet,
    // or frame selection would keep targeting a frame getImage()
    // can no longer return (Phase 02 fix). It can be re-fetched
    // on demand via prioritize().
    this.cache = new FrameCache(cacheSize ?? this.cacheBudget.maxEntries, {
      onEvict: (idx) => { this.loadedSet.delete(idx); },
    });
    this.cache.pin(CENTER_IDX);
    this.loadedSet = new Set();
    const { critical, near, rest } = buildStagedOrder();
    this.criticalSet = new Set(critical);
    this.criticalTotal = critical.length;
    this.criticalLoaded = 0;
    this.queue = [...critical, ...near, ...rest];
    this.queued = new Set(this.queue);
    this.inFlight = new Set();
    this.attempts = new Map();
    this.controllers = new Set();
    this.retryTimers = new Set();
    this.active = 0;
    this.destroyed = false;
    this.started = false;
    this._flushTimer = null;
  }

  setProgressHandler(fn) {
    this.onProgress = fn;
  }

  get centerLoaded() {
    return this.loadedSet.has(CENTER_IDX);
  }

  get criticalProgress() {
    return this.criticalTotal ? this.criticalLoaded / this.criticalTotal : 1;
  }

  getImage(idx) {
    return this.cache.get(idx);
  }

  _emitProgress(immediate = false) {
    if (!this.onProgress) return;
    const emit = () => {
      this._flushTimer = null;
      if (this.destroyed) return;
      this.onProgress({
        centerLoaded: this.centerLoaded,
        criticalProgress: this.criticalProgress,
        loadedCount: this.loadedSet.size,
      });
    };
    if (immediate) {
      if (this._flushTimer !== null) { clearTimeout(this._flushTimer); this._flushTimer = null; }
      emit();
    } else if (this._flushTimer === null) {
      // Throttle background progress to ~7 updates/second.
      this._flushTimer = setTimeout(emit, 150);
    }
  }

  start() {
    if (this.started) return;
    this.started = true;
    this._pump();
  }

  _pump() {
    while (!this.destroyed && this.active < this.concurrency && this.queue.length > 0) {
      const idx = this.queue.shift();
      this.queued.delete(idx);
      if (this.loadedSet.has(idx) || this.inFlight.has(idx)) continue;
      this.inFlight.add(idx);
      this.active++;
      const { col, row } = indexToGrid(idx);
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      if (controller) this.controllers.add(controller);

      this.decodeFrame(getFrameUrl(col, row), controller?.signal)
        .then((frame) => {
          if (this.destroyed) {
            if (frame && typeof frame.close === 'function') frame.close();
            return;
          }
          this.cache.set(idx, frame);
          this.loadedSet.add(idx);
          if (this.criticalSet.has(idx)) this.criticalLoaded++;
          this._emitProgress(idx === CENTER_IDX);
        })
        .catch(() => {
          if (this.destroyed) return;
          const tries = (this.attempts.get(idx) || 0) + 1;
          this.attempts.set(idx, tries);
          if (tries <= MAX_RETRIES) {
            const timer = setTimeout(() => {
              this.retryTimers.delete(timer);
              if (this.destroyed || this.loadedSet.has(idx) || this.queued.has(idx)) return;
              this.queue.push(idx);
              this.queued.add(idx);
              this._pump();
            }, this.retryDelayMs * tries);
            this.retryTimers.add(timer);
          }
        })
        .finally(() => {
          this.inFlight.delete(idx);
          if (controller) this.controllers.delete(controller);
          this.active--;
          this._pump();
        });
    }
  }

  /** Move frames around (col,row) — and ahead along the movement
   *  direction — to the front of the queue. Dedup-safe.
   *  Also: (a) protects that neighbourhood from cache eviction while
   *  it is on/near screen, and (b) re-queues frames that were evicted
   *  earlier, so returning to a pose re-fetches instead of hesitating
   *  on a missing frame. */
  prioritize(col, row, dirCol = 0, dirRow = 0) {
    if (this.destroyed) return;
    const around = predictiveIndices(col, row, dirCol, dirRow);
    // Eviction protection covers the whole ±2-cell neighbourhood of
    // the current pose (performance-recovery: eviction must never
    // force a re-decode anywhere the eye can travel in one gesture),
    // not only the ±1 predictive ring.
    const protectedSet = new Set(around);
    for (let dc = -2; dc <= 2; dc++) {
      for (let dr = -2; dr <= 2; dr++) {
        const c = col + dc, r = row + dr;
        if (c < 0 || r < 0 || c >= COLS || r >= ROWS) continue;
        protectedSet.add(gridToIndex(c, r));
      }
    }
    this.cache.setProtected([...protectedSet]);
    const wanted = around.filter(
      (idx) => !this.loadedSet.has(idx) && !this.inFlight.has(idx),
    );
    if (wanted.length === 0) return;
    const wantedSet = new Set(wanted);
    for (const idx of wanted) this.queued.add(idx);
    this.queue = [...wanted, ...this.queue.filter((idx) => !wantedSet.has(idx))];
    this._pump();
  }

  destroy() {
    this.destroyed = true;
    for (const controller of this.controllers) controller.abort();
    this.controllers.clear();
    for (const timer of this.retryTimers) clearTimeout(timer);
    this.retryTimers.clear();
    if (this._flushTimer !== null) clearTimeout(this._flushTimer);
    this.queue = [];
    this.queued.clear();
  }
}
