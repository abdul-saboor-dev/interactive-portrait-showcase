/**
 * preloader.js — preloader readiness rules (pure, unit-tested).
 *
 * The intro is gated on the first frame actually being painted
 * (PortraitCanvas onFirstDraw). Two safeguards keep it from ever
 * becoming a trap:
 *
 *  - Watchdog: if nothing has painted within WATCHDOG_MS — a failed
 *    critical frame, a stalled decode, a dead network — the overlay
 *    lifts anyway. Behind it is either the nearest loaded frame
 *    (the draw loop falls back gracefully) or the near-black stage
 *    with its captions: a composed page, never a stuck loader.
 *  - Progress is only ever the ratio of loaded critical frames
 *    (neutral + neighbours). There is no estimated/fake component.
 */

export const PRELOADER_WATCHDOG_MS = 8000;

export function shouldForceReveal(elapsedMs, firstDrawn) {
  return !firstDrawn && elapsedMs >= PRELOADER_WATCHDOG_MS;
}

/** Progress shown by the preloader: critical frames loaded / total. */
export function criticalProgressPercent(loadedCritical, totalCritical) {
  if (!totalCritical || totalCritical <= 0) return 100;
  const ratio = Math.max(0, Math.min(1, loadedCritical / totalCritical));
  return Math.round(ratio * 100);
}
