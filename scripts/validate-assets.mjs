/**
 * validate-assets.mjs
 * Validates the 340-frame pose grid in public/frames/ without decoding images:
 *  - exactly 340 PNG + 340 WebP, one pair per grid index 0–339
 *  - filename encodes the same (index, col, row) as its grid position
 *  - every PNG is 512×512 (IHDR) and every WebP is 512×512 with alpha (VP8X)
 *  - no duplicate file contents (md5) within a format
 *  - src/features/portrait/frameList.generated.js matches the WebP files on disk
 * Exit code 1 on any failure. Usage: node scripts/validate-assets.mjs
 */
import { readdir, readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FRAMES_DIR = join(ROOT, 'public', 'frames');
const COLS = 20, ROWS = 17, EXPECTED = COLS * ROWS, SIZE = 512;
const NAME_RE = /^Abdul-Saboor_(\d{3})_(\d+)_(\d+)_yaw-?[\d.]+_pitch-?[\d.]+_px-?[\d.]+_py-?[\d.]+\.(png|webp)$/;

const errors = [];
const fail = (m) => errors.push(m);

function pngDims(buf) {
  if (buf.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return null;
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), colorType: buf[25] };
}
function webpDims(buf) {
  if (buf.subarray(0, 4).toString() !== 'RIFF' || buf.subarray(8, 12).toString() !== 'WEBP') return null;
  const chunk = buf.subarray(12, 16).toString();
  if (chunk === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3), alpha: Boolean(buf[20] & 16) };
  if (chunk === 'VP8L') { const v = buf.readUIntLE(21, 4); return { w: (v & 0x3fff) + 1, h: ((v >> 14) & 0x3fff) + 1, alpha: true }; }
  if (chunk === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff, alpha: false };
  return null;
}

const files = await readdir(FRAMES_DIR);
const byExt = { png: new Map(), webp: new Map() };
let totalPng = 0, totalWebp = 0;

for (const ext of ['png', 'webp']) {
  const list = files.filter((f) => f.endsWith(`.${ext}`)).sort();
  if (list.length !== EXPECTED) fail(`expected ${EXPECTED} .${ext} files, found ${list.length}`);
  const hashes = new Map();
  for (const name of list) {
    const m = NAME_RE.exec(name);
    if (!m) { fail(`unparseable filename: ${name}`); continue; }
    const [, idxS, colS, rowS] = m;
    const idx = Number(idxS), col = Number(colS), row = Number(rowS);
    if (idx !== row * COLS + col) fail(`${name}: index ${idx} != row*20+col (${row * COLS + col})`);
    if (col < 0 || col >= COLS || row < 0 || row >= ROWS) fail(`${name}: col/row out of grid`);
    if (byExt[ext].has(idx)) fail(`${name}: duplicate grid index ${idx}`);
    byExt[ext].set(idx, name);
    const buf = await readFile(join(FRAMES_DIR, name));
    if (ext === 'png') totalPng += buf.length; else totalWebp += buf.length;
    const hash = createHash('md5').update(buf).digest('hex');
    if (hashes.has(hash)) fail(`${name}: content duplicates ${hashes.get(hash)}`);
    hashes.set(hash, name);
    const dims = ext === 'png' ? pngDims(buf) : webpDims(buf);
    if (!dims) { fail(`${name}: unreadable image header`); continue; }
    if (dims.w !== SIZE || dims.h !== SIZE) fail(`${name}: dimensions ${dims.w}×${dims.h}, expected ${SIZE}×${SIZE}`);
    if (ext === 'png' && dims.colorType !== 6) fail(`${name}: PNG colour type ${dims.colorType}, expected 6 (RGBA)`);
    if (ext === 'webp' && !dims.alpha) fail(`${name}: WebP has no alpha channel`);
  }
  for (let idx = 0; idx < EXPECTED; idx++) if (!byExt[ext].has(idx)) fail(`missing .${ext} for grid index ${idx}`);
}

// Generated frame list must match disk, in order.
const generated = await readFile(join(ROOT, 'src', 'features', 'portrait', 'frameList.generated.js'), 'utf8');
const listed = [...generated.matchAll(/"([^"]+\.webp)"/g)].map((m) => m[1]);
if (listed.length !== EXPECTED) fail(`frameList.generated.js lists ${listed.length} frames, expected ${EXPECTED}`);
else for (let idx = 0; idx < EXPECTED; idx++) {
  if (listed[idx] !== byExt.webp.get(idx)) fail(`frameList[${idx}] = ${listed[idx]} but disk has ${byExt.webp.get(idx)}`);
}

console.log(`PNG  total: ${(totalPng / 1048576).toFixed(2)} MiB (${byExt.png.size} files)`);
console.log(`WebP total: ${(totalWebp / 1048576).toFixed(2)} MiB (${byExt.webp.size} files)`);
console.log(`WebP vs PNG saving: ${(((totalPng - totalWebp) / totalPng) * 100).toFixed(1)}%`);
if (errors.length) {
  console.error(`\n✗ ${errors.length} problem(s):`);
  for (const e of errors.slice(0, 30)) console.error(`  - ${e}`);
  process.exit(1);
}
console.log('✓ All 340 frames valid: naming, grid mapping, 512×512, alpha, no duplicates, frame list in sync.');
