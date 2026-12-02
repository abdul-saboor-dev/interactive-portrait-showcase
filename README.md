# Interactive Portrait Showcase

**Live demo:** https://interactive-portrait-showcase.vercel.app/

A photographic portrait that follows your cursor. 340 transparent frames —
a 20 × 17 grid of head poses — are smoothed in real time onto a single
canvas, so the subject's gaze and head turn feel continuous rather than
stepped. Near-black, cinematic, and deliberately minimal: the portrait is
the entire interface. The portrait stays clean and photographic at every
moment — no filters, no dot patterns, no effects layered over the
photography.

Built with React 19, Vite, and Canvas 2D. No animation or 3D libraries.

## How it works

### Pose grid
- 20 columns of yaw (−20° … +20°) × 17 rows of pitch (−20° … +13.7°);
  frame index = `row * 20 + col` (0–339).
- Filenames encode index, col, row, yaw, pitch and pixel offsets;
  `scripts/validate-assets.mjs` verifies the whole grid (naming, mapping,
  512×512 dimensions, alpha, no duplicates, generated list in sync).

### Canonical neutral pose
The resting frame is not assumed to be the grid's numerical centre — it
was verified photographically. The four candidate centre frames were
compared on the PNG masters with PIL: mirror-symmetry of the alpha mask
and of the luminance pattern, alpha centroid, and head-mass centroid.
Index **189** (col 9, row 9; yaw −1.1°, pitch −1.1°; "frame 190 of 340")
is decisively the most symmetric in luminance (mirror-difference 0.086
vs 0.109 for the +1.1° column) — the frame where the subject faces
directly forward. It is defined once, in
`src/features/portrait/neutral.js`, and that single definition drives
the critical loading order, the preloader, the first draw, idle/neutral
recovery, the reduced-motion composition, the error fallback, the HTML
preload and the social image. It is permanently pinned in the decoded
cache. Registration across all 340 frames is uniform (alpha centroid
σ ≈ 1.4 px; bbox left/right/bottom constant), so no per-frame alignment
correction exists anywhere in the renderer.

### Rendering & motion (`PortraitCanvas.jsx`)
- One `requestAnimationFrame` loop; no React state is touched per frame —
  all high-frequency data lives in refs. The loop **stops completely**
  when the portrait is settled at rest and is woken by pointer input,
  the return timers, or the tab becoming visible — zero per-frame work
  while resting. It pauses on hidden tabs and resumes without a time jump.
- Time-based exponential damping (τ = 35 ms) in `TRACKING`; a three-state
  machine adds `RETURNING` (distance-aware ease home, 240–560 ms) and
  `HANDOFF` (80–150 ms when the visitor re-engages mid-return) —
  transitions never reset the current pose, so there are no jumps, no
  overshoot and no restart of a recovery already in flight.
- **Nearest-cell frame selection** (no hysteresis): the displayed frame
  is always the pose's nearest cell. A 0.18-cell hysteresis shipped in
  an earlier refinement and was removed by the performance-recovery
  pass after Pink's hands-on testing and motion-harness measurements
  showed it made the portrait rest a cell off-target and delayed every
  frame change (see `PERFORMANCE_RECOVERY_REPORT.md` in the project
  notes). Boundary stability comes from the damped pose itself.
  No crossfading (it ghosts facial features).
- Pointer normalisation is **stage-relative**: a stage-centred window
  of min(stage, viewport) per axis — the original canvas-relative gain
  on desktop, and a screen-edge pointer still reaches the extreme pose
  on portrait phones where the stage overflows the screen.
- `prefers-reduced-motion`: damping and eased returns snap instantly and
  CSS transitions are removed — the portrait still responds, without
  animated motion.

### Interaction
- **Desktop:** the portrait tracks the cursor across the full viewport;
  2 s of inactivity, pointer exit, or window blur starts the return to
  the canonical neutral frame.
- **Touch:** unified Pointer Events — contact responds from the first
  pixel, drags track the finger, and release or cancellation begins the
  same distance-aware, interruptible return. Re-engaging mid-return
  hands off from the displayed pose. The hint caption reads "Drag to
  look around" on coarse pointers. No device-motion permissions, no
  zoom disabling, no scroll trapping beyond the full-viewport stage
  itself (the page has no scrollable content).

### Mobile art direction (`stageLayout.js`)
Measured with PIL, the subject's visible content occupies the lower
~82% of the square canvas (alpha bbox top ≈ 94/512; face — head-band
centroid — at source point (254, 197)). Sizing the stage from viewport
width therefore stranded the face low on tall phones. Portrait phones
and tablets now size the stage from viewport height (`svh`, so mobile
browser chrome showing/hiding cannot resize it and jump the portrait),
and the canvas draws every frame through one measured optical-centre
transform — the face anchored at 37% of the stage, at a 1.03 cover
scale — identical for all frames. On a 390×844 phone the face centre
moves from ~66% to ~42% of viewport height. Desktop keeps the exact
identity transform: its composition is unchanged.

### Loading (`frameLoader.js`, `useFramePreloader.js`)
Nothing waits for all 340 frames:
- **Stage A — critical:** canonical neutral + 8 neighbours (9 frames,
  ≈152 KiB). The preloader's progress reports *only* this stage — real
  progress, no invented percentages.
- **Stage B — near:** Chebyshev ≤ 3 around neutral (49 frames total).
- **Stage C — background:** the rest, in radial order.
- **Predictive:** pointer movement re-queues the target cell's neighbours
  and the frames ahead of the movement direction to the front.
- Deduplication, bounded retries (2, with backoff), adaptive concurrency
  (2 on Save-Data / slow-2g, otherwise 6), abort on unmount.
- Decoded frames live in an LRU cache with a device-tiered budget
  (`cacheBudget.js`): constrained devices (Save-Data / 2g / ≤2 GB RAM)
  keep 40 frames, touch-first/lower-RAM devices 120, and capable
  devices keep **all 340 frames resident** — the original
  implementation's behaviour, restored by the performance-recovery
  pass after the bounded budgets were measured to thrash (over a
  60 s session the 120-frame budget evicted 1,245 frames and
  re-decoded 1,025). The canonical neutral is pinned and the ±2-cell
  pose neighbourhood is protected from eviction on the bounded tiers;
  evicted `ImageBitmap`s are `close()`d. Downloaded (compressed) and
  decoded assets are managed separately.
- A frame that fails permanently is skipped: the renderer falls back to
  the nearest loaded frame instead of breaking.

### Preloader & handoff
The canvas is mounted from the first render and never replaced. The
preloader is a minimal overlay on the same #050505 composition —
wordmark, hairline progress track, critical-stage percentage — and
fades only once the first frame has actually been *painted*. Pointer
input during loading is recorded but cannot move the portrait: the
opening always finishes on the exact front-facing frame, and the first
movement afterwards is a smooth handoff from neutral. An 8-second
watchdog lifts the overlay even if a critical asset fails outright —
the visitor is never trapped behind a loader.

### Diagnostics
The yaw/pitch/frame readout is **not** part of the visitor experience.
It exists only as a development diagnostic: a dev build plus `?debug=1`
(`src/features/portrait/diagnostics.js`). Production builds cannot
enable it.

### Images
PNG sources (512×512 RGBA, 59,339,416 B total) are kept in the repo as
the lossless masters and pruned from the build by a Vite plugin.
Runtime frames are transparent WebP encoded from those PNGs at quality
82 (`scripts/optimize-frames.mjs`, ffmpeg libwebp). Measured:
**5,808,666 B total — 23.0% smaller than the previous q90 set and
90.2% smaller than the PNG masters**, with PSNR parity on sampled
frames (31.5–33.6 dB before and after) and no cropping, resizing or
per-frame alignment changes, so identity and pose consistency are
untouched. Frames are never re-encoded from the lossy WebP copies.
AVIF was evaluated and not adopted: no encoder/quality evidence in
this environment justified it over WebP.

### Identity & sharing
- Favicon system: a minimal gaze mark (ring + centred pupil — the
  subject looking straight at you) on the project's near-black tile:
  `favicon.svg`, `favicon.ico`, 16×16 and 32×32 PNGs, and a 180×180
  Apple touch icon, rasterised by `scripts/generate-icons.py`.
- Social preview (`public/og-image.jpg`, 1200×630): composed by
  `scripts/generate-og-image.py` from the real canonical neutral
  portrait on the near-black field — no synthetic face.

## Accessibility
- Canvas carries `role="img"`, a full description, and fallback text;
  screen-reader-only heading and description explain the piece.
- Stable canonical-neutral composition with no pointer, keyboard or
  touch input; reduced-motion visitors get the same composition
  without animated transitions.
- Zoom is never disabled; captions respect safe-area insets.

## Development

```bash
npm install
npm run dev          # dev server
npm run build        # production build (PNG masters pruned from dist/)
npm run preview      # serve the production build
npm run lint         # oxlint
npm test             # node:test unit tests (grid, neutral, layout,
                     # loader, cache, diagnostics, preloader, motion)
npm run validate:assets   # verify all 340 frames against the pose grid
npm run optimize:frames   # re-encode runtime WebP from the PNG masters
python3 scripts/generate-icons.py      # regenerate favicon rasters
python3 scripts/generate-og-image.py   # regenerate the social preview
```

## Deployment
Deployed on Vercel from this repository. `vercel.json` serves `/frames/*`
and hashed `/assets/*` with `Cache-Control: public, max-age=31536000,
immutable` — frame filenames are content-stable, so returning visitors
load the portrait from cache.

## Notes & limitations
- Earlier dot-pattern/filter experiments exist only in Git history;
  none of that code or configuration is in this build.
- Performance figures in the refinement reports are laboratory/local
  measurements and live-preview observations; no field Core Web
  Vitals are claimed.
