/**
 * stageLayout.test.mjs — responsive art-direction geometry.
 *
 * For every viewport in the brief, the composition must place the
 * face (measured optical centre) in its designed region, keep the
 * head fully on screen, and keep the drawn image covering the stage
 * bottom. Desktop must remain the identity transform.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  OPTICAL_X, OPTICAL_Y, SOURCE_SIZE,
  stageSidePx, resolveStageLayout, computeDrawRect, compositionGeometry,
} from '../src/features/portrait/stageLayout.js';

const VIEWPORTS = [
  // [w, h, label]
  [320, 568, 'small phone'], [360, 800, 'standard phone'], [390, 844, 'iPhone-class'],
  [393, 852, 'iPhone Pro'], [430, 932, 'large phone'],
  [844, 390, 'landscape phone'], [768, 1024, 'tablet portrait'], [1024, 768, 'tablet landscape'],
  [1366, 768, 'laptop'], [1440, 900, 'laptop+'], [1920, 1080, 'desktop'],
  [2560, 1440, 'QHD'], [3440, 1440, 'ultrawide'],
];

test('desktop layout is the identity transform (verified composition unchanged)', () => {
  const layout = resolveStageLayout(1920, 1080);
  assert.equal(layout.name, 'desktop');
  const rect = computeDrawRect(1037, layout);
  assert.ok(Math.abs(rect.dx) < 1e-9 && Math.abs(rect.dy) < 1e-9 && rect.size === 1037);
  assert.equal(layout.anchorY, OPTICAL_Y / SOURCE_SIZE);
  assert.equal(OPTICAL_X, 254);
  assert.equal(OPTICAL_Y, 197);
});

test('portrait phones/tablets use the optical layouts; everything else desktop', () => {
  assert.equal(resolveStageLayout(390, 844).name, 'phonePortrait');
  assert.equal(resolveStageLayout(320, 568).name, 'phonePortrait');
  assert.equal(resolveStageLayout(768, 1024).name, 'tabletPortrait');
  assert.equal(resolveStageLayout(844, 390).name, 'desktop'); // landscape phone
  assert.equal(resolveStageLayout(1024, 768).name, 'desktop');
  assert.equal(resolveStageLayout(3440, 1440).name, 'desktop');
});

test('stage side mirrors the CSS rules', () => {
  assert.equal(stageSidePx(390, 844), 0.92 * 844);
  assert.equal(stageSidePx(768, 1024), 0.88 * 1024);
  assert.equal(stageSidePx(1920, 1080), Math.min(0.96 * 1080, 1400, 1920));
  assert.equal(stageSidePx(844, 390), Math.min(0.92 * 390, 900, 0.96 * 844));
});

for (const [w, h, label] of VIEWPORTS) {
  test(`composition at ${label} ${w}×${h}: face placed, head visible, bottom covered`, () => {
    const g = compositionGeometry(w, h);
    // Face horizontally centred (stage is centred, optical x ≈ centre).
    assert.ok(Math.abs(g.faceXFrac - 0.5) < 0.02, `face x frac ${g.faceXFrac}`);
    // Face in the designed vertical band for every viewport class.
    assert.ok(g.faceYFrac > 0.30 && g.faceYFrac < 0.50, `face y frac ${g.faceYFrac.toFixed(3)}`);
    // Head top on screen (below the caption/safe-area zone).
    assert.ok(g.headTopY > 0.04 * h, `head top ${g.headTopY.toFixed(0)}px`);
    // Drawn image covers the stage bottom — no gap under the shoulders.
    assert.ok(g.imageBottom >= h - 1, `image bottom ${g.imageBottom.toFixed(0)} vs ${h}`);
  });
}

test('portrait phone face is dramatically higher than the old width-sized stage', () => {
  // Old (Phase 02) geometry: side = min(118vw, 92dvh), image drawn
  // full-bleed with no optical anchor → face at stageTop + 197/512*side.
  const oldSide = Math.min(1.18 * 390, 0.92 * 844);
  const oldFaceY = (844 - oldSide) + (OPTICAL_Y / SOURCE_SIZE) * oldSide;
  const g = compositionGeometry(390, 844);
  assert.ok(g.faceY < oldFaceY - 150, `face lifted ${(oldFaceY - g.faceY).toFixed(0)}px (${oldFaceY.toFixed(0)} → ${g.faceY.toFixed(0)})`);
});
