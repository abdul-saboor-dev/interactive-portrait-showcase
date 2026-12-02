/**
 * preloader.test.mjs — intro readiness, watchdog, and total-failure
 * resilience: the preloader can never trap the visitor, and a loader
 * whose every decode fails terminates its retries in bounded time
 * (the canvas then falls back to the nearest loaded frame — here,
 * none — while the watchdog lifts the overlay over the composed stage).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PRELOADER_WATCHDOG_MS, shouldForceReveal, criticalProgressPercent,
} from '../src/features/portrait/preloader.js';
import { FrameLoader } from '../src/features/portrait/frameLoader.js';

test('watchdog fires only when nothing has painted by the deadline', () => {
  assert.equal(shouldForceReveal(PRELOADER_WATCHDOG_MS - 1, false), false);
  assert.equal(shouldForceReveal(PRELOADER_WATCHDOG_MS, false), true);
  assert.equal(shouldForceReveal(PRELOADER_WATCHDOG_MS * 3, false), true);
  assert.equal(shouldForceReveal(PRELOADER_WATCHDOG_MS * 3, true), false);
});

test('progress is the honest critical ratio, clamped', () => {
  assert.equal(criticalProgressPercent(0, 9), 0);
  assert.equal(criticalProgressPercent(9, 9), 100);
  assert.equal(criticalProgressPercent(12, 9), 100);
  assert.equal(criticalProgressPercent(0, 0), 100);
});

test('total decode failure: retries are bounded, loader never hangs or loops', async () => {
  let calls = 0;
  const loader = new FrameLoader({
    decodeFrame: async () => { calls++; throw new Error('network down'); },
    retryDelayMs: 1,
    concurrency: 6,
  });
  loader.start();
  await new Promise((r) => setTimeout(r, 400));
  loader.destroy();
  // 340 frames × (1 initial + 2 retries) is the hard ceiling.
  assert.ok(calls > 0 && calls <= 340 * 3, `decode calls ${calls}`);
  assert.equal(loader.loadedSet.size, 0);
  assert.equal(loader.centerLoaded, false);
  assert.equal(loader.criticalProgress, 0);
  const settled = calls;
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(calls, settled, 'no further attempts after retries are exhausted/destroyed');
});
