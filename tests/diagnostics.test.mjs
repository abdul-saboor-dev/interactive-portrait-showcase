/**
 * diagnostics.test.mjs — the pose readout is a dev-only diagnostic.
 * Default visitor experience: never mounted, in any build, with any URL.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDiagnosticsEnabled } from '../src/features/portrait/diagnostics.js';

test('production build: diagnostics can never be enabled', () => {
  assert.equal(isDiagnosticsEnabled('?debug=1', false), false);
  assert.equal(isDiagnosticsEnabled('?debug=1&x=2', false), false);
  assert.equal(isDiagnosticsEnabled('', false), false);
});

test('dev build: requires the explicit ?debug=1 flag', () => {
  assert.equal(isDiagnosticsEnabled('?debug=1', true), true);
  assert.equal(isDiagnosticsEnabled('?debug=0', true), false);
  assert.equal(isDiagnosticsEnabled('?debug=true', true), false);
  assert.equal(isDiagnosticsEnabled('', true), false);
  assert.equal(isDiagnosticsEnabled('?other=1', true), false);
  assert.equal(isDiagnosticsEnabled(undefined, true), false);
  assert.equal(isDiagnosticsEnabled(null, true), false);
});

test('App mounts the readout element only behind the diagnostics flag', () => {
  const app = readFileSync(new URL('../src/app/App.jsx', import.meta.url), 'utf8');
  assert.ok(app.includes('showDiagnostics &&'), 'readout element is conditional');
  assert.ok(app.includes('diagnosticsEnabledFromEnv'), 'flag comes from diagnostics.js');
});
