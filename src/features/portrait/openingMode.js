/**
 * openingMode.js
 * Which opening the visitor gets, decided once at startup.
 *
 * Phase 03: Pink wants to compare both openings on the preview before
 * deciding, so the choice is URL-driven:
 *   ?halftone=1  → halftone-to-photographic opening
 *   ?halftone=0  → standard opening (forced)
 *   (absent)     → the shipped default (HALFTONE_REVEAL_ENABLED)
 *   anything else → the shipped default (invalid values never enable)
 *
 * The default stays OFF: the halftone opening ships disabled until
 * Pink has compared both on the live preview.
 */

import { HALFTONE_REVEAL_ENABLED } from './halftoneReveal.js';

export function resolveHalftoneEnabled(search, defaultEnabled = HALFTONE_REVEAL_ENABLED) {
  if (typeof search !== 'string' || search.length === 0) return defaultEnabled;
  let value = null;
  try {
    value = new URLSearchParams(search).get('halftone');
  } catch {
    return defaultEnabled;
  }
  if (value === '1') return true;
  if (value === '0') return false;
  return defaultEnabled;
}
