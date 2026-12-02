import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FrameCache } from '../src/features/portrait/frameCache.js';

const fakeBitmap = () => ({ closed: false, close() { this.closed = true; } });

test('evicts least-recently-used and closes evicted bitmaps', () => {
  const cache = new FrameCache(3);
  const a = fakeBitmap(), b = fakeBitmap(), c = fakeBitmap(), d = fakeBitmap();
  cache.set(1, a); cache.set(2, b); cache.set(3, c);
  assert.equal(cache.get(1), a); // touch 1 → LRU order: 2, 3, 1
  cache.set(4, d);
  assert.equal(cache.has(2), false);
  assert.equal(b.closed, true);
  assert.equal(a.closed, false);
  assert.equal(cache.size, 3);
});

test('pinned entries survive eviction (neutral frame)', () => {
  const cache = new FrameCache(2);
  cache.pin(189);
  const neutral = fakeBitmap();
  cache.set(189, neutral);
  cache.set(1, fakeBitmap());
  cache.set(2, fakeBitmap());
  assert.equal(cache.has(189), true);
  assert.equal(neutral.closed, false);
});

test('missing keys return null; clear closes everything', () => {
  const cache = new FrameCache(2);
  assert.equal(cache.get(42), null);
  const a = fakeBitmap();
  cache.set(1, a);
  cache.clear();
  assert.equal(a.closed, true);
  assert.equal(cache.size, 0);
});

test('rejects invalid budgets', () => {
  assert.throws(() => new FrameCache(0), RangeError);
});
