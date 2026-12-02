/**
 * neutral.js — the ONE authoritative definition of the canonical
 * front-facing (neutral) pose.
 *
 * Verified photographically on 2026-12-02 (final refinement), not
 * assumed from grid geometry. The four candidate centre frames
 * (cols 9/10 × rows 9/10, i.e. yaw/pitch ±1.1°) were compared with PIL
 * on the PNG masters:
 *
 *   idx  yaw/pitch    alpha mirror-diff   luminance mirror-diff   head-centroid x
 *   189  −1.1°/−1.1°      0.0155               0.0859                254.1
 *   190  +1.1°/−1.1°      0.0160               0.1088                254.6
 *   209  −1.1°/+1.1°      0.0150               0.0870                254.2
 *   210  +1.1°/+1.1°      0.0159               0.1104                254.7
 *
 * Luminance symmetry is decisive: at col 10 the face's light/shadow
 * pattern is ~26% less mirror-symmetric (the head is measurably
 * turned), while col 9 is near-perfectly symmetric in both alpha and
 * luminance. Between rows 9 and 10 at col 9 the scores are within
 * noise, and row 9 (pitch −1.1°) wins on luminance symmetry
 * (0.0859 < 0.0870) and head-centroid height. Full-frame registration
 * is uniform (alpha centroid σ ≈ 1.4 px across all 340 frames;
 * bbox left/right/bottom constant at 0/511/511).
 *
 * Canonical neutral = index 189 (0-based) = col 9, row 9
 *                   = "FRAME 190 / 340" in 1-based display numbering.
 *
 * Everything that needs the neutral pose — critical loading order,
 * preloader, first draw, idle/neutral recovery, reduced-motion
 * composition, error fallback, HTML preload/OG — must take it from
 * here. frameData.js derives its NEUTRAL_* constants from the grid;
 * this module is the single place that names the canonical frame.
 */

import {
  COLS, NEUTRAL_COL, NEUTRAL_ROW, NEUTRAL_YAW, NEUTRAL_PITCH,
  gridToIndex, getFrameUrl,
} from './frameData.js';
import { FRAME_FILENAMES } from './frameList.generated.js';

export const NEUTRAL_INDEX = gridToIndex(NEUTRAL_COL, NEUTRAL_ROW); // 189
export const NEUTRAL_FRAME_NUMBER = NEUTRAL_INDEX + 1; // 190 (1-based)
export const NEUTRAL_FILENAME = FRAME_FILENAMES[NEUTRAL_INDEX];
export const NEUTRAL_URL = getFrameUrl(NEUTRAL_COL, NEUTRAL_ROW);

export const CANONICAL_NEUTRAL = Object.freeze({
  col: NEUTRAL_COL,
  row: NEUTRAL_ROW,
  index: NEUTRAL_INDEX,
  frameNumber: NEUTRAL_FRAME_NUMBER,
  yaw: NEUTRAL_YAW,
  pitch: NEUTRAL_PITCH,
  filename: NEUTRAL_FILENAME,
  url: NEUTRAL_URL,
  totalFrames: FRAME_FILENAMES.length,
  cols: COLS,
});
