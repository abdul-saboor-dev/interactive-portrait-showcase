/**
 * frameCache.js
 * Bounded LRU cache for decoded portrait frames.
 *
 * A decoded 512×512 RGBA frame costs ~1 MiB, so keeping all 340 decoded
 * forever would pin ~340 MiB. This cache caps how many decoded frames are
 * retained (default 180 — far more than the working set around any pose,
 * including its full hysteresis neighbourhood and predictive ring).
 *
 * Entries may be ImageBitmap or HTMLImageElement. When an evicted entry is
 * an ImageBitmap its close() is called so the decoded pixels are released
 * immediately instead of waiting for GC.
 */
export class FrameCache {
  constructor(maxEntries = 180) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new RangeError('FrameCache maxEntries must be a positive integer');
    }
    this.maxEntries = maxEntries;
    /** Map preserves insertion order → first key is least recently used. */
    this.entries = new Map();
    /** Indices that must not be evicted (e.g. the neutral frame). */
    this.pinned = new Set();
  }

  get size() {
    return this.entries.size;
  }

  has(idx) {
    return this.entries.has(idx);
  }

  /** Returns the frame or null; a hit makes it most-recently-used. */
  get(idx) {
    const value = this.entries.get(idx);
    if (value === undefined) return null;
    this.entries.delete(idx);
    this.entries.set(idx, value);
    return value;
  }

  set(idx, value) {
    if (this.entries.has(idx)) this.entries.delete(idx);
    this.entries.set(idx, value);
    this.evictOverflow();
  }

  pin(idx) {
    this.pinned.add(idx);
  }

  evictOverflow() {
    while (this.entries.size > this.maxEntries) {
      let evicted = false;
      for (const key of this.entries.keys()) {
        if (this.pinned.has(key)) continue;
        const value = this.entries.get(key);
        this.entries.delete(key);
        if (value && typeof value.close === 'function') value.close();
        evicted = true;
        break;
      }
      if (!evicted) break; // everything pinned — allow overflow rather than loop
    }
  }

  clear() {
    for (const value of this.entries.values()) {
      if (value && typeof value.close === 'function') value.close();
    }
    this.entries.clear();
  }
}
