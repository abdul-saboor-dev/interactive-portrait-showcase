/**
 * stageLayout.js — responsive art direction for the portrait stage.
 *
 * Root cause of the old mobile defect (measured with PIL on the PNG
 * masters, all 340 frames): the subject's visible (non-transparent)
 * content does not fill the 512×512 canvas. The alpha bbox is
 * left 0 / right 511 / bottom 511 in every frame, but the top sits at
 * y≈94 and the alpha-mass centroid is at (256, 352) — the visible
 * portrait lives in the lower ~82% of the canvas, and the face
 * (head-band alpha centroid of the canonical neutral frame) sits at
 * source point (254, 197), i.e. 38.4% down the canvas. A square stage
 * sized by viewport *width* and anchored to the bottom therefore
 * parks the face far below the optical centre of a tall phone, under
 * a slab of empty transparent canvas.
 *
 * Fix, two parts, both derived from those measurements:
 *
 *  1. Stage sizing per breakpoint (mirrored in App.css): portrait
 *     phones/tablets size the stage from viewport *height* (svh —
 *     the small-viewport unit, so mobile browser chrome showing or
 *     hiding does not resize the stage and jump the portrait).
 *
 *  2. Optical-centre drawing (PortraitCanvas): the frame is drawn so
 *     the measured optical centre (OPTICAL_X, OPTICAL_Y) lands at
 *     (50%, anchorY) of the canvas, scaled by `scale` just enough
 *     that the image still covers the canvas bottom and sides. The
 *     SAME transform applies to every frame — registration is uniform
 *     (centroid σ ≈ 1.4 px), so no per-frame crop or offset exists.
 *     The default (desktop) layout is the identity transform:
 *     scale 1, anchorY = OPTICAL_Y/512, which reproduces the
 *     long-standing desktop composition pixel-for-pixel.
 *
 * Pure and injectable so the geometry is unit-tested at real device
 * viewports (tests/stageLayout.test.mjs).
 */

export const SOURCE_SIZE = 512;

/** Measured optical centre of the canonical neutral frame (PIL,
 *  head-band alpha centroid, PNG master). See neutral.js for method. */
export const OPTICAL_X = 254;
export const OPTICAL_Y = 197;

/** Measured alpha-mass centroid of the neutral frame. */
export const MASS_CENTROID = { x: 256, y: 352 };

const LAYOUTS = {
  // Identity transform — the verified desktop composition. anchorX is
  // the source centre (256): the desktop draw must not shift at all.
  desktop: { name: 'desktop', anchorX: SOURCE_SIZE / 2, anchorY: OPTICAL_Y / SOURCE_SIZE, scale: 1 },
  // Portrait phones: face lifted to the designed anchor, centred on
  // the measured optical x (254 — the face sits 2 px left of centre
  // in the source; the anchor corrects exactly that).
  phonePortrait: { name: 'phonePortrait', anchorX: OPTICAL_X, anchorY: 0.37, scale: 1.03 },
  // Portrait tablets: same optical intent.
  tabletPortrait: { name: 'tabletPortrait', anchorX: OPTICAL_X, anchorY: 0.37, scale: 1.03 },
};

/**
 * Stage side length in px for a viewport, mirroring App.css exactly:
 *   default:        min(96vh, 1400px, 100vw)
 *   width ≤ 900:    min(92vh, 900px, 96vw)
 *   portrait phone: 92svh   (CSS @media max-width:600px, portrait)
 *   portrait tablet: 88svh  (CSS @media 601–1024px, portrait)
 * `h` is treated as the svh height for the portrait rules (the small
 * viewport height is the stable, chrome-visible height).
 */
export function stageSidePx(w, h) {
  const portrait = h >= w;
  if (portrait && w <= 600) return 0.92 * h;
  if (portrait && w <= 1024) return 0.88 * h;
  if (w <= 900) return Math.min(0.92 * h, 900, 0.96 * w);
  return Math.min(0.96 * h, 1400, w);
}

/** Which art-direction layout applies at a viewport. */
export function resolveStageLayout(w, h) {
  const portrait = h >= w;
  if (portrait && w <= 600) return { ...LAYOUTS.phonePortrait };
  if (portrait && w <= 1024) return { ...LAYOUTS.tabletPortrait };
  return { ...LAYOUTS.desktop };
}

/**
 * Draw rectangle (in canvas backing pixels) that places the optical
 * centre at (50%, anchorY) of a square canvas of `canvasPx`, with the
 * layout's cover scale. For the desktop layout this is exactly
 * { dx: 0, dy: 0, size: canvasPx }.
 */
export function computeDrawRect(canvasPx, layout) {
  const size = canvasPx * layout.scale;
  const dx = canvasPx * 0.5 - (layout.anchorX / SOURCE_SIZE) * size;
  const dy = canvasPx * layout.anchorY - (OPTICAL_Y / SOURCE_SIZE) * size;
  return { dx, dy, size };
}

/**
 * Screen-space geometry for a viewport: stage box + where the face
 * (optical centre) and the top of the head land. Used by the geometry
 * tests and the composition simulations — the numbers the art
 * direction is judged by.
 */
export function compositionGeometry(w, h) {
  const side = stageSidePx(w, h);
  const layout = resolveStageLayout(w, h);
  const stageTop = h - side; // stage is bottom-anchored
  const stageLeft = (w - side) / 2; // and horizontally centred
  const rect = computeDrawRect(side, layout);
  const faceX = stageLeft + rect.dx + (OPTICAL_X / SOURCE_SIZE) * rect.size;
  const faceY = stageTop + rect.dy + (OPTICAL_Y / SOURCE_SIZE) * rect.size;
  // Top of the visible subject: alpha bbox top = 94/512 in every frame.
  const headTopY = stageTop + rect.dy + (94 / SOURCE_SIZE) * rect.size;
  // Bottom of the drawn image (must cover the stage bottom).
  const imageBottom = stageTop + rect.dy + rect.size;
  return {
    layout: layout.name, side, stageTop, stageLeft,
    faceX, faceY, faceXFrac: faceX / w, faceYFrac: faceY / h,
    headTopY, imageBottom, viewportH: h,
  };
}

/** Browser-side resolver (reads the live viewport). */
export function currentStageLayout() {
  if (typeof window === 'undefined') return { ...LAYOUTS.desktop };
  return resolveStageLayout(window.innerWidth, window.innerHeight);
}
