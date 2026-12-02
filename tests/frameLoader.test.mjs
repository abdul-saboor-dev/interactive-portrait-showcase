import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FrameLoader, CENTER_IDX } from '../src/features/portrait/frameLoader.js';

const tick = () => new Promise((r) => setTimeout(r, 0));
async function waitFor(cond, timeoutMs = 2000) {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
}

function makeLoader(overrides = {}) {
  const calls = [];
  const decodeFrame = async (url) => {
    calls.push(url);
    return { url, close() {} };
  };
  const loader = new FrameLoader({
    decodeFrame, concurrency: 3, retryDelayMs: 1, ...overrides,
  });
  return { loader, calls };
}

test('loads centre first and reports critical progress', async () => {
  const progress = [];
  const { loader } = makeLoader({ onProgress: (p) => progress.push(p) });
  loader.start();
  await tick(); await tick();
  assert.equal(loader.centerLoaded, true);
  assert.ok(loader.loadedSet.has(CENTER_IDX));
  assert.ok(progress.some((p) => p.centerLoaded));
  loader.destroy();
});

test('deduplication: an index is never requested twice concurrently', async () => {
  const { loader, calls } = makeLoader();
  loader.start();
  // Hammer prioritize on the same cell while loads are in flight.
  loader.prioritize(9, 9, 1, 0);
  loader.prioritize(9, 9, 1, 0);
  await tick(); await tick();
  assert.equal(new Set(calls).size, calls.length);
  loader.destroy();
});

test('retries a failing frame twice, then leaves it missing without breaking others', async () => {
  let failCount = 0;
  const decodeFrame = async (url) => {
    if (url.includes('_000_')) { failCount++; throw new Error('boom'); }
    return { url, close() {} };
  };
  const { loader } = makeLoader({ decodeFrame, concurrency: 6 });
  loader.start();
  await waitFor(() => failCount >= 3 && loader.loadedSet.size > 100);
  assert.equal(loader.loadedSet.has(0), false);       // frame 0 gave up
  assert.ok(failCount >= 3, `expected 1 try + 2 retries, got ${failCount}`);
  loader.destroy();
});

test('prioritize moves the target neighbourhood ahead of background frames', async () => {
  const { loader, calls } = makeLoader({ concurrency: 1 });
  loader.start(); // first request is the centre frame
  loader.prioritize(19, 16, 0, 0);
  await tick(); await tick(); await tick();
  assert.ok(
    calls.some((u) => u.includes('_339_')),
    `corner frame should be requested early; first calls: ${calls.slice(0, 6).join(', ')}`,
  );
  loader.destroy();
});

test('destroy aborts in-flight work and stops the queue', async () => {
  let resolveCount = 0;
  const decodeFrame = () => new Promise((res) => setTimeout(() => { resolveCount++; res({ close() {} }); }, 20));
  const { loader } = makeLoader({ decodeFrame });
  loader.start();
  loader.destroy();
  await new Promise((r) => setTimeout(r, 60));
  // Frames that resolved after destroy must not be cached.
  assert.equal(loader.loadedSet.size, 0);
  assert.ok(resolveCount > 0); // sanity: the fake decoder did run
});
