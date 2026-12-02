/**
 * neutral.test.mjs — canonical front-facing pose (final refinement).
 *
 * The canonical neutral was verified photographically (PIL symmetry
 * analysis, see src/features/portrait/neutral.js): index 189
 * (col 9, row 9, yaw −1.1°, pitch −1.1°). These tests pin the single
 * authoritative definition and every surface that must agree with it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CANONICAL_NEUTRAL, NEUTRAL_INDEX, NEUTRAL_FILENAME, NEUTRAL_URL,
} from '../src/features/portrait/neutral.js';
import {
  NEUTRAL_COL, NEUTRAL_ROW, gridToIndex, COLS,
} from '../src/features/portrait/frameData.js';
import { FRAME_FILENAMES } from '../src/features/portrait/frameList.generated.js';
import { FrameCache } from '../src/features/portrait/frameCache.js';
import { CENTER_IDX } from '../src/features/portrait/frameLoader.js';

test('canonical neutral is index 189 = col 9, row 9 (frame 190 of 340)', () => {
  assert.equal(NEUTRAL_INDEX, 189);
  assert.equal(CANONICAL_NEUTRAL.col, 9);
  assert.equal(CANONICAL_NEUTRAL.row, 9);
  assert.equal(CANONICAL_NEUTRAL.frameNumber, 190);
  assert.equal(CANONICAL_NEUTRAL.totalFrames, 340);
  assert.equal(CANONICAL_NEUTRAL.yaw, -1.1);
  assert.equal(CANONICAL_NEUTRAL.pitch, -1.1);
});

test('neutral.js agrees with frameData grid constants (single source)', () => {
  assert.equal(gridToIndex(NEUTRAL_COL, NEUTRAL_ROW), NEUTRAL_INDEX);
  assert.equal(CANONICAL_NEUTRAL.col, NEUTRAL_COL);
  assert.equal(CANONICAL_NEUTRAL.row, NEUTRAL_ROW);
  assert.equal(COLS, 20);
});

test('canonical filename and URL come from the generated manifest', () => {
  assert.equal(NEUTRAL_FILENAME, FRAME_FILENAMES[189]);
  assert.ok(NEUTRAL_URL.endsWith(NEUTRAL_FILENAME));
  assert.ok(NEUTRAL_FILENAME.includes('_189_9_9_'), NEUTRAL_FILENAME);
});

test('loader critical frame IS the canonical neutral', () => {
  assert.equal(CENTER_IDX, NEUTRAL_INDEX);
});

test('index.html preload references the canonical frame; OG uses the composed preview', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(html.includes(`/frames/${NEUTRAL_FILENAME}`), 'preload must reference the canonical frame file');
  assert.ok(html.includes('rel="preload"'), 'canonical frame is preloaded');
  // The OG image is a composition built FROM this same frame
  // (scripts/generate-og-image.py reads exactly this file).
  assert.ok(html.includes('/og-image.jpg'), 'OG image wired');
  const ogScript = readFileSync(new URL('../scripts/generate-og-image.py', import.meta.url), 'utf8');
  assert.ok(ogScript.includes(NEUTRAL_FILENAME), 'OG composition source is the canonical frame');
});

test('canonical neutral is pinned: cache eviction can never remove it', () => {
  const cache = new FrameCache(4);
  cache.pin(NEUTRAL_INDEX);
  cache.set(NEUTRAL_INDEX, { id: 'neutral' });
  for (let i = 0; i < 50; i++) cache.set(1000 + i, { id: i });
  assert.ok(cache.has(NEUTRAL_INDEX), 'neutral frame survived 50 insertions into a 4-slot cache');
  assert.ok(cache.size <= 5, 'overflow allowed only by the pin, never unbounded');
});
