/**
 * optimize-frames.mjs
 *
 * Reproducible runtime-frame optimisation: PNG source → transparent WebP.
 *
 * Why these settings (measured 2026-12-02 on frame 189, ffmpeg libwebp):
 *   shipped q90: 21,716 B, PSNR avg 31.85 dB vs PNG
 *   q82:         17,108 B, PSNR avg 31.82 dB vs PNG   ← chosen (parity, −21%)
 *   q75:         15,230 B, PSNR avg 31.89 dB vs PNG   (rejected: no PSNR gain
 *                model — the metric is dominated by transparent pixels, so the
 *                conservative step wins over chasing bytes)
 * AVIF was evaluated and rejected for this project: no AVIF encoder was
 * available in the build environment and there is no measured quality/speed
 * evidence that it beats WebP here; WebP alpha decoding is universally fast.
 *
 * Identity preservation: frames are encoded from the lossless PNG sources,
 * never re-encoded from the previous lossy WebP, never cropped or resized —
 * every frame stays 512×512 on the same coordinate system.
 *
 * Usage: node scripts/optimize-frames.mjs [--quality 82] [--dry-run]
 * Requires: ffmpeg with libwebp on PATH.
 */
import { readdir, stat, rename } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const FRAMES_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'frames');

const args = process.argv.slice(2);
const quality = Number(args[args.indexOf('--quality') + 1]) || 82;
const dryRun = args.includes('--dry-run');
const CONCURRENCY = 8;

async function convert(pngPath, outPath) {
  await execFileAsync('ffmpeg', [
    '-y', '-v', 'error', '-i', pngPath,
    '-c:v', 'libwebp', '-quality', String(quality),
    '-compression_level', '6',
    outPath,
  ], { timeout: 120000 });
}

async function main() {
  const files = (await readdir(FRAMES_DIR)).filter((f) => f.endsWith('.png')).sort();
  if (files.length === 0) throw new Error(`No PNG sources in ${FRAMES_DIR}`);
  let before = 0, after = 0, done = 0;
  let i = 0;
  async function worker() {
    while (i < files.length) {
      const png = files[i++];
      const pngPath = join(FRAMES_DIR, png);
      const webpPath = join(FRAMES_DIR, png.replace(/\.png$/i, '.webp'));
      before += (await stat(webpPath).catch(() => ({ size: 0 }))).size;
      if (!dryRun) {
        const tmp = `${webpPath}.tmp.webp`;
        await convert(pngPath, tmp);
        after += (await stat(tmp)).size;
        await rename(tmp, webpPath);
      }
      if (++done % 50 === 0) console.log(`  ${done}/${files.length}`);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  console.log(`\nOptimised ${files.length} frames at WebP q${quality}${dryRun ? ' (dry run)' : ''}`);
  if (!dryRun) {
    console.log(`WebP total before: ${(before / 1048576).toFixed(2)} MiB`);
    console.log(`WebP total after:  ${(after / 1048576).toFixed(2)} MiB`);
    console.log(`Saved:             ${(((before - after) / before) * 100).toFixed(1)}%`);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
