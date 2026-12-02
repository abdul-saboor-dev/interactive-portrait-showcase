/**
 * halftoneReveal.js
 * Opening-only halftone → photographic reveal — FEATURE-FLAGGED OFF.
 *
 * History (evaluated in Phase 02, see PHASE02_REPORT.md):
 *  - 221c13a: WebGL2 halftone pipeline (494 lines, ping-pong mask FBOs,
 *    brush-trail reveal around the pointer, warm-paper ink aesthetic).
 *  - 14834ac: circular dots → square pixel cells, white on black.
 *  - e5b253d: sequential pixel formation during startup.
 *  - 5538a0c: pivot to the standalone portrait removed the effect.
 *
 * The historical effect was a *permanent* halftone state with a photo
 * reveal at the cursor — a different concept from this piece, and a
 * WebGL2 pipeline is a heavy price for an opening beat. A refined
 * opening-only version is cheap, though: render the neutral frame once
 * as halftone cells on an offscreen canvas, then let the existing
 * preloader fade cross to the photographic canvas underneath.
 *
 * It ships DISABLED because its superiority could not be visually
 * verified in this environment (no usable headless browser — see
 * PHASE02_REPORT.md §1). An offline proof rendered from the real
 * neutral frame accompanies the report; enabling this is a one-line
 * change once Pink has seen that proof and the flag-off code path has
 * had one real-browser check. It must never run under
 * prefers-reduced-motion.
 */

export const HALFTONE_REVEAL_ENABLED = false;

/** Cell pitch in source pixels for the opening render (resolution-
 *  independent in effect: cells are computed from the 512² source and
 *  drawn scaled with the canvas). 6 px ≈ the historical 7 px screen at
 *  a slightly finer facial-detail setting. */
export const HALFTONE_CELL_PX = 6;

/**
 * Dot/cell reach curve from the historical pipeline (14834ac):
 * deep shadows keep micro-cells (hair, contours), highlights grow to
 * 0.44 of the half-pitch so neighbours never touch (≥12% gap).
 */
export function halftoneReach(luminance) {
  const t = Math.max(0, Math.min(1, luminance));
  if (t <= 0.001) return 0;
  return 0.065 + (0.44 - 0.065) * Math.pow(t, 0.82);
}

/**
 * Pure cell computation, unit-testable without a canvas.
 * Input:  { width, height, luminance: Float32Array(0..1),
 *           alpha: Uint8Array(0..255) } at source resolution.
 * Output: [{ cx, cy, r }] in source pixels — cell centres with the
 *         subject (alpha > 12) only, r = reach × half-pitch.
 */
export function computeHalftoneCells({ width, height, luminance, alpha }, cellPx = HALFTONE_CELL_PX) {
  const cells = [];
  const half = cellPx / 2;
  for (let cy = half; cy < height; cy += cellPx) {
    for (let cx = half; cx < width; cx += cellPx) {
      const sx = Math.min(width - 1, Math.floor(cx));
      const sy = Math.min(height - 1, Math.floor(cy));
      const i = sy * width + sx;
      if (alpha[i] <= 12) continue;
      const r = halftoneReach(luminance[i]) * half;
      if (r > 0) cells.push({ cx, cy, r });
    }
  }
  return cells;
}
