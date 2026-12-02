/**
 * noHalftone.test.mjs — regression guard for the final creative
 * direction: the dot-pattern opening experiment was removed entirely.
 * No runtime code, stylesheet, markup, doc or test may reference it.
 * (Git history keeps the experiment; this tree must not.)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const SELF = fileURLToPath(import.meta.url);

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else yield p;
  }
}

test('zero halftone references in src, tests, markup, docs and config', () => {
  const targets = [
    ...walk(join(root, 'src')),
    ...walk(join(root, 'tests')),
    join(root, 'index.html'),
    join(root, 'README.md'),
    join(root, 'vercel.json'),
    join(root, 'package.json'),
  ];
  const offenders = [];
  for (const file of targets) {
    if (file === SELF) continue;
    const text = readFileSync(file, 'utf8');
    if (/halftone/i.test(text)) offenders.push(file.replace(root, ''));
    if (/HALFTONE/.test(text)) offenders.push(file.replace(root, ''));
  }
  assert.deepEqual(offenders, []);
});
