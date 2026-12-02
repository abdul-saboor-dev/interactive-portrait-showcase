# Interactive Portrait Showcase

**Live demo:** https://interactive-portrait-showcase.vercel.app/

A photographic portrait that follows your cursor. 340 transparent frames —
a 20 × 17 grid of head poses — are smoothed in real time onto a single
canvas, so the subject's gaze and head turn feel continuous rather than
stepped. Near-black, cinematic, and deliberately minimal: the portrait is
the entire interface.

Built with React 19, Vite, and Canvas 2D. No animation or 3D libraries.

## How it works

### Pose grid
- 20 columns of yaw (−20° … +20°) × 17 rows of pitch (−20° … +13.7°);
  frame index = `row * 20 + col` (0–339).
- The neutral pose is col 9 / row 9 — index **189** (yaw −1.1°, pitch −1.1°) —
  preloaded from `index.html` so the first usable portrait arrives early.
- Filenames encode index, col, row, yaw, pitch and pixel offsets;
  `scripts/validate-assets.mjs` verifies the whole grid (naming, mapping,
  512×512 dimensions, alpha, no duplicates, generated list in sync).

### Rendering & motion (`PortraitCanvas.jsx`)
- One `requestAnimationFrame` loop; no React state is touched per frame —
  all high-frequency data lives in refs.
- Time-based exponential damping (τ = 35 ms) in `TRACKING`; a three-state
  machine adds `RETURNING` (500 ms ease to neutral after 2 s idle, or
  600 ms after the pointer leaves / the window blurs) and `HANDOFF`
  (120 ms ease when the cursor re-engages mid-return) — transitions never
  reset the current pose, so there are no jumps.
- **Hysteresis frame selection:** the displayed frame is kept until the
  pose moves 0.5 + 0.18 cells away, so resting on a cell boundary cannot
  oscillate between two frames. No crossfading (it ghosts facial features).
- The loop pauses when the tab is hidden and resumes without a time jump;
  drawing is dirty-checked; DPR is capped adaptively (2×, 1.5× on very
  large canvases).
- `prefers-reduced-motion`: damping and eased returns snap instantly and
  all CSS transitions are removed — the portrait still responds, without
  animated motion.

### Loading (`frameLoader.js`, `useFramePreloader.js`)
Nothing waits for all 340 frames:
- **Stage A — critical:** neutral + 8 neighbours (9 frames, ≈152 KiB).
  The preloader's progress bar reports *only* this stage — real progress.
- **Stage B — near:** Chebyshev ≤ 3 around neutral (49 frames total),
  for smooth early interaction.
- **Stage C — background:** the rest, in radial order.
- **Predictive:** pointer movement re-queues the target cell's neighbours
  and the frames ahead of the movement direction to the front.
- Deduplication, bounded retries (2, with backoff), adaptive concurrency
  (2 on Save-Data / slow-2g, otherwise 6), abort on unmount.
- Decoded frames live in a bounded LRU cache whose budget adapts to the device (40–168 frames by tier — Save-Data/2g/low-RAM, mobile, standard, spacious — neutral pinned, and the on-screen pose neighbourhood protected from eviction);
  evicted `ImageBitmap`s are `close()`d. A decoded frame is ~1 MiB, so an
  unbounded cache could pin ~340 MiB — the budget keeps memory flat.
- A frame that fails permanently is skipped: the renderer falls back to
  the nearest loaded frame instead of breaking.

### Preloader & handoff
The canvas is mounted from the first render and never replaced. The
preloader is a minimal overlay on the same #050505 composition — wordmark,
hairline progress track, critical-stage percentage — and fades out over
the already-positioned portrait once the neutral frame is drawn. No
spinner, no fake progress, no layout shift, no flash.

### Images
PNG sources (512×512 RGBA, 56.59 MiB total) are kept in the repo as the
lossless masters and pruned from the build. Runtime frames are transparent
WebP encoded from those PNGs at quality 82 (`scripts/optimize-frames.mjs`,
ffmpeg libwebp; the older `scripts/convert-webp.mjs` cwebp pipeline is kept
at the same quality). Measured: **5,808,666 B total — 23.0 % smaller than
the previous q90 set and 90.2 % smaller than the PNG sources**, with PSNR
parity on sampled frames (31.5–33.6 dB before and after) and no cropping,
resizing or per-frame alignment changes, so identity and pose consistency
are untouched. AVIF was evaluated and not adopted: no encoder/quality
evidence in this environment justified it over WebP.

## Accessibility
- Canvas carries `role="img"`, a full description, and fallback text;
  screen-reader-only heading and description explain the piece.
- Stable neutral composition with no pointer, keyboard or touch input.
- Zoom is never disabled; captions respect safe-area insets.

## Development

```bash
npm install
npm run dev          # dev server
npm run build        # production build (PNG frames pruned from dist/)
npm run preview      # serve the production build
npm run lint         # oxlint — currently 0 errors, 0 warnings
npm test             # node:test unit tests (grid, hysteresis, loader, cache)
npm run validate:assets   # verify all 340 frames against the pose grid
npm run optimize:frames   # re-encode runtime WebP from the PNG masters
```

## Deployment
Deployed on Vercel from this repository. `vercel.json` serves `/frames/*`
and hashed `/assets/*` with `Cache-Control: public, max-age=31536000,
immutable` — frame filenames are content-stable, so returning visitors
load the portrait from cache.

## Notes & limitations
- The halftone/pixel experiments from earlier branches are **not** in this
  build; they were removed before this refinement (history only).
- Performance figures in the refinement report are laboratory/local
  measurements; no field Core Web Vitals are claimed.
