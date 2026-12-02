/**
 * frameData.js
 * Grid metadata and helpers for all 340 portrait frames.
 *
 * Grid: 20 columns (yaw) × 17 rows (pitch)
 *   col 0  → yaw -20°  (head turned left)
 *   col 19 → yaw +20°  (head turned right)
 *   row 0  → pitch -20° (head tilted up)
 *   row 16 → pitch +13.7° (head tilted down)
 *   idx = row * 20 + col  (0–339)
 *
 * Neutral pose: col 9 (yaw -1.1°), row 9 (pitch -1.1°) — closest to 0°/0°
 * AND verified as the true front-facing photograph by symmetry analysis
 * (see neutral.js, the authoritative canonical-neutral definition).
 */

import { FRAME_FILENAMES } from './frameList.generated.js';

export const COLS = 20;
export const ROWS = 17;

// Yaw values by column index (degrees). col 0 = -20°, col 19 = +20°.
export const YAW_VALUES = [
  -20.0, -17.9, -15.8, -13.7, -11.6, -9.5, -7.4, -5.3, -3.2, -1.1,
   1.1,   3.2,   5.3,   7.4,   9.5, 11.6, 13.7, 15.8, 17.9, 20.0,
];

// Pitch values by row index (degrees). row 0 = -20° (up), row 16 = +13.7° (down).
export const PITCH_VALUES = [
  -20.0, -17.9, -15.8, -13.7, -11.6, -9.5, -7.4, -5.3, -3.2, -1.1,
   1.1,   3.2,   5.3,   7.4,   9.5, 11.6, 13.7,
];

// Default neutral: column and row whose yaw/pitch is closest to 0°.
export const NEUTRAL_COL = 9;   // yaw -1.1° — nearest available to 0°
export const NEUTRAL_ROW = 9;   // pitch -1.1° — nearest available to 0°
export const NEUTRAL_YAW   = YAW_VALUES[NEUTRAL_COL];   // -1.1°
export const NEUTRAL_PITCH = PITCH_VALUES[NEUTRAL_ROW];  // -1.1°

/** Returns the public URL for a given (col, row) grid coordinate. */
export function getFrameUrl(col, row) {
  const idx = row * COLS + col;
  return `/frames/${FRAME_FILENAMES[idx]}`;
}

/** Returns flat frame index for grid coordinate. */
export function gridToIndex(col, row) {
  return row * COLS + col;
}

/** Returns grid coordinate for a flat frame index. */
export function indexToGrid(idx) {
  return { col: idx % COLS, row: Math.floor(idx / COLS) };
}

/**
 * Maps a yaw/pitch value (degrees) to a fractional grid column/row.
 * Yaw  -20° → col 0,  +20°   → col 19
 * Pitch -20° → row 0, +13.7° → row 16
 */
export function yawPitchToFractionalGrid(yaw, pitch) {
  const yawMin   = YAW_VALUES[0];          // -20
  const yawMax   = YAW_VALUES[COLS - 1];   // +20
  const pitchMin = PITCH_VALUES[0];        // -20
  const pitchMax = PITCH_VALUES[ROWS - 1]; // +13.7

  const col = ((yaw   - yawMin)   / (yawMax   - yawMin))   * (COLS - 1);
  const row = ((pitch - pitchMin) / (pitchMax - pitchMin)) * (ROWS - 1);
  return { col, row };
}

/**
 * Maps a normalized pointer position to yaw/pitch (degrees).
 *
 * nx ∈ [-1, 1]: left edge = -1 → yaw -20°, right edge = +1 → yaw +20°
 * ny ∈ [-1, 1]: top edge  = -1 → pitch -20° (looking up)
 *               bottom edge = +1 → pitch +13.7° (looking down)
 *
 * The yaw range is symmetric (-20 to +20 = 40°).
 * The pitch range is asymmetric (-20 to +13.7 = 33.7°).
 * Both are mapped linearly within their own actual range.
 */
export function normalizedToYawPitch(nx, ny) {
  const yawMin   = YAW_VALUES[0];          // -20
  const yawMax   = YAW_VALUES[COLS - 1];   // +20
  const pitchMin = PITCH_VALUES[0];        // -20
  const pitchMax = PITCH_VALUES[ROWS - 1]; // +13.7

  const yaw   = yawMin   + (nx + 1) / 2 * (yawMax   - yawMin);
  const pitch = pitchMin + (ny + 1) / 2 * (pitchMax - pitchMin);
  return { yaw, pitch };
}

/** Clamps a value to [min, max] */
export function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

/**
 * Normalises a pointer position against the VIEWPORT (not the canvas
 * rect). The stage may be wider than the screen in the mobile art
 * direction (stage sized from viewport height), so canvas-relative
 * normalisation would silently shrink the reachable yaw range on
 * phones — a screen-edge touch must always mean the extreme pose.
 * Returns { nx, ny } ∈ [-1, 1]².
 */
export function normalizePointerToViewport(clientX, clientY, viewportW, viewportH) {
  if (!viewportW || !viewportH) return { nx: 0, ny: 0 };
  return {
    nx: clamp((clientX / viewportW) * 2 - 1, -1, 1),
    ny: clamp((clientY / viewportH) * 2 - 1, -1, 1),
  };
}

/**
 * Performance-recovery pointer normalisation.
 *
 * The final refinement normalised against the full VIEWPORT. On a wide
 * desktop that silently cut pointer sensitivity: the stage is a
 * centred square of side min(96vh, 100vw) — at 1920×1080 that's
 * ≈1037 px — so yaw gain fell from the original's 40° per 1037 px of
 * pointer travel to 40° per 1920 px (≈1.85× more travel for the same
 * pose), which reads as lag/slowness even though the animation maths
 * never changed. The original normalised against the canvas rect.
 *
 * This hybrid restores the original gain wherever the stage is fully
 * visible, while keeping the phone fix: the mapping window is centred
 * on the STAGE centre, and its size is min(stage, viewport) per axis.
 * When the stage overflows the viewport (portrait phones, stage wider
 * than the screen), the window is the viewport, so a screen-edge touch
 * still reaches the extreme pose. When the stage is inside the
 * viewport (desktop), the window is the stage — the original mapping.
 *
 * rect: { cx, cy, width, height } — stage centre + size in client px.
 */
export function normalizePointerToStage(clientX, clientY, rect, viewportW, viewportH) {
  if (!rect || !viewportW || !viewportH) return { nx: 0, ny: 0 };
  const mapW = Math.min(rect.width, viewportW);
  const mapH = Math.min(rect.height, viewportH);
  if (!mapW || !mapH) return { nx: 0, ny: 0 };
  return {
    nx: clamp(((clientX - rect.cx) / mapW) * 2, -1, 1),
    ny: clamp(((clientY - rect.cy) / mapH) * 2, -1, 1),
  };
}

/**
 * Finds the nearest loaded frame for a given fractional (col, row).
 * Fast path: if the rounded integer cell is already loaded, return it directly.
 * Fallback: linear scan over the loaded set (bounded by 340 frames).
 */
export function nearestLoadedIndex(fCol, fRow, loadedSet) {
  const tc = Math.round(clamp(fCol, 0, COLS - 1));
  const tr = Math.round(clamp(fRow, 0, ROWS - 1));
  const exact = gridToIndex(tc, tr);
  if (loadedSet.has(exact)) return exact;

  let bestIdx = -1;
  let bestDist = Infinity;
  for (const idx of loadedSet) {
    const c = idx % COLS;
    const r = Math.floor(idx / COLS);
    const d = (c - fCol) ** 2 + (r - fRow) ** 2;
    if (d < bestDist) { bestDist = d; bestIdx = idx; }
  }
  return bestIdx;
}

/** Chebyshev (square-ring) distance of a frame index from the neutral cell. */
export function chebyshevFromNeutral(idx) {
  const { col, row } = indexToGrid(idx);
  return Math.max(Math.abs(col - NEUTRAL_COL), Math.abs(row - NEUTRAL_ROW));
}

/**
 * Splits all 340 frames into loading stages:
 *  critical — neutral + immediate neighbours (Chebyshev ≤ 1, 9 frames):
 *             everything needed for the first usable portrait.
 *  near     — Chebyshev ≤ 3 (40 frames): smooth early interaction coverage.
 *  rest     — everything else, radial order, for background loading.
 * Each stage is ordered nearest-first.
 */
export function buildStagedOrder() {
  const radial = buildPreloadOrder();
  const critical = [], near = [], rest = [];
  for (const idx of radial) {
    const d = chebyshevFromNeutral(idx);
    if (d <= 1) critical.push(idx);
    else if (d <= 3) near.push(idx);
    else rest.push(idx);
  }
  return { critical, near, rest };
}

/**
 * Frame indices to prioritise predictively: the target cell, its neighbours,
 * and the cells along the pointer's movement direction from it.
 * dirCol/dirRow are the (normalised-ish) grid-space movement direction.
 */
export function predictiveIndices(col, row, dirCol = 0, dirRow = 0) {
  const out = [];
  const seen = new Set();
  const push = (c, r) => {
    c = Math.round(clamp(c, 0, COLS - 1));
    r = Math.round(clamp(r, 0, ROWS - 1));
    const idx = gridToIndex(c, r);
    if (!seen.has(idx)) { seen.add(idx); out.push(idx); }
  };
  // Steps ahead along the movement direction first (most likely needed next).
  for (let step = 3; step >= 1; step--) push(col + dirCol * step, row + dirRow * step);
  push(col, row);
  for (let dc = -1; dc <= 1; dc++) for (let dr = -1; dr <= 1; dr++) push(col + dc, row + dr);
  return out;
}

/**
 * Frame selection.
 *
 * Performance-recovery (2026-12-02): the default hysteresis is now 0 —
 * plain nearest-cell selection, exactly as the original implementation
 * behaved. The 0.18-cell hysteresis added in Phase 01 was measured
 * (deterministic harness driving this function) to be a regression:
 * it held the displayed frame until the pose was 0.68 cells from its
 * centre, which (a) left the portrait resting a full cell away from
 * the pointer's actual cell whenever the target landed in the sticky
 * band (step-input test: target cell never reached), and (b) delayed
 * every frame change during motion, bunching the cadence. With a
 * static target the damped pose converges monotonically and crosses
 * each boundary exactly once, hysteresis or not; hysteresis only
 * trades lag against flips for oscillating targets, and Pink's
 * hands-on verdict on the original (no hysteresis) was that it felt
 * smoother. Boundary stability comes from the τ-damped pose itself
 * plus the pointer jitter filter. The parameter is retained for
 * experiments/tests; production uses the default 0.
 */
export function selectFrameIndex(fCol, fRow, currentIdx, loadedSet, hysteresis = 0) {
  if (currentIdx >= 0 && loadedSet.has(currentIdx)) {
    const { col, row } = indexToGrid(currentIdx);
    if (Math.abs(fCol - col) <= 0.5 + hysteresis && Math.abs(fRow - row) <= 0.5 + hysteresis) {
      return currentIdx;
    }
  }
  return nearestLoadedIndex(fCol, fRow, loadedSet);
}

/**
 * Frame-rate-independent exponential damping step.
 * tauMs is the time constant; dtMs is clamped by the caller.
 * With reducedMotion (or tau ≤ 0) it snaps straight to the target.
 */
export function damp(current, target, dtMs, tauMs, reducedMotion = false) {
  if (reducedMotion || tauMs <= 0) return target;
  const alpha = 1 - Math.exp(-dtMs / tauMs);
  return current + (target - current) * alpha;
}

/** Euclidean angular distance (degrees) between two poses. */
export function poseDistanceDeg(aYaw, aPitch, bYaw, bPitch) {
  return Math.hypot(aYaw - bYaw, aPitch - bPitch);
}

/**
 * Distance-aware transition durations (Phase 02, retuned in the
 * performance-recovery pass).
 * Phase 01 used fixed 500 ms returns / 120 ms handoffs. Phase 02 scaled
 * duration with distance but clamped to 280–850 ms / 90–260 ms — in
 * Pink's hands-on testing of the final preview that read as SLOW:
 * a mid-return re-engagement took ~200 ms to reach the new target
 * cell in the motion harness, and far returns lingered up to 850 ms.
 * The clamps are tightened so a full-range return is ≈ the original
 * 500 ms and a handoff is ≈ the original 120 ms at typical distances,
 * while short nudges home stay proportionally quicker (no velocity
 * discontinuity at either end). Harness: mid-return re-engagement
 * latency 200 ms → 117 ms with these clamps (see
 * PERFORMANCE_RECOVERY_REPORT.md).
 */
export function returnDurationMs(distanceDeg) {
  return clamp(240 + distanceDeg * 10, 240, 560);
}

export function handoffDurationMs(distanceDeg) {
  return clamp(80 + distanceDeg * 4, 80, 150);
}

/** Cubic ease-in-out, t ∈ [0,1] → [0,1]. */
export function easeInOutCubic(t) {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
}

/**
 * Builds the progressive preload order: center-outward BFS.
 * Center is (NEUTRAL_COL, NEUTRAL_ROW) = (9, 9).
 */
export function buildPreloadOrder() {
  const visited = new Uint8Array(COLS * ROWS);
  const order   = [];
  const heap    = [[0, NEUTRAL_COL, NEUTRAL_ROW]];
  visited[gridToIndex(NEUTRAL_COL, NEUTRAL_ROW)] = 1;

  while (heap.length > 0) {
    heap.sort((a, b) => a[0] - b[0]);
    const [, col, row] = heap.shift();
    order.push(gridToIndex(col, row));
    for (let dc = -1; dc <= 1; dc++) {
      for (let dr = -1; dr <= 1; dr++) {
        if (dc === 0 && dr === 0) continue;
        const nc = col + dc;
        const nr = row + dr;
        if (nc < 0 || nc >= COLS || nr < 0 || nr >= ROWS) continue;
        const ni = gridToIndex(nc, nr);
        if (!visited[ni]) {
          visited[ni] = 1;
          heap.push([(nc - NEUTRAL_COL) ** 2 + (nr - NEUTRAL_ROW) ** 2, nc, nr]);
        }
      }
    }
  }
  return order;
}
