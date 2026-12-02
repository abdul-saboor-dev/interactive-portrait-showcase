/**
 * openingMode.test.mjs — Phase 03 halftone URL parameter parsing.
 * ?halftone=1 enables, ?halftone=0 forces standard, absent/invalid
 * fall back to the shipped default (off).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveHalftoneEnabled } from '../src/features/portrait/openingMode.js';

test('halftone param: "1" enables', () => {
  assert.equal(resolveHalftoneEnabled('?halftone=1'), true);
  assert.equal(resolveHalftoneEnabled('?x=2&halftone=1'), true);
});

test('halftone param: "0" forces standard, even over a true default', () => {
  assert.equal(resolveHalftoneEnabled('?halftone=0'), false);
  assert.equal(resolveHalftoneEnabled('?halftone=0', true), false);
});

test('halftone param: absent falls back to the default', () => {
  assert.equal(resolveHalftoneEnabled(''), false);
  assert.equal(resolveHalftoneEnabled('?other=1'), false);
  assert.equal(resolveHalftoneEnabled('?other=1', true), true);
  assert.equal(resolveHalftoneEnabled(undefined), false);
  assert.equal(resolveHalftoneEnabled(null), false);
});

test('halftone param: invalid values never enable', () => {
  for (const v of ['true', 'yes', '2', '-1', '01', '']) {
    assert.equal(resolveHalftoneEnabled(`?halftone=${v}`), false, `value "${v}"`);
  }
  assert.equal(resolveHalftoneEnabled('?halftone=true', true), true, 'invalid falls back to default');
});
