/**
 * App.jsx
 * Interactive portrait — 340 frames following the visitor's cursor.
 *
 * The portrait canvas is mounted from the first render and never replaced:
 * the preloader is an overlay on the same composition, so when the neutral
 * frame is ready the overlay simply fades away over the already-positioned
 * portrait — no remount, no repositioning, no flash.
 *
 * Preloader progress is real: it tracks only the 9 critical frames
 * (neutral + neighbours) that make the portrait usable. It never waits
 * for all 340 frames and never shows invented percentages.
 */

import { useCallback, useEffect, useState } from 'react';
import { useFramePreloader } from '../features/portrait/useFramePreloader.js';
import PortraitCanvas from '../features/portrait/PortraitCanvas.jsx';
import HalftoneOverlay from '../features/portrait/HalftoneOverlay.jsx';
import { resolveHalftoneEnabled } from '../features/portrait/openingMode.js';
import '../styles/App.css';

const FADE_MS = 700;
const HALFTONE_FADE_MS = 1500;

export default function App() {
  const { getImage, loadedSet, criticalProgress, prioritize, isCenterLoaded } = useFramePreloader();
  // Opening variant, decided once at startup: ?halftone=1 / ?halftone=0,
  // default off (see openingMode.js). Never under reduced motion.
  const [halftoneEnabled] = useState(() => {
    if (typeof window === 'undefined') return false;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    return !reduced && resolveHalftoneEnabled(window.location.search);
  });
  const [halftoneGone, setHalftoneGone] = useState(false);
  const [loaderGone, setLoaderGone] = useState(false);
  const [hasInteracted, setHasInteracted] = useState(false);
  // Phase 02: the fade is gated on the first frame *actually painted*
  // by the canvas (onFirstDraw), not just on the loader's decoded
  // report — the overlay can never lift over an empty canvas, and the
  // portrait underneath is already at its final size and position.
  const [firstDrawn, setFirstDrawn] = useState(false);
  const handleFirstDraw = useCallback(() => setFirstDrawn(true), []);

  // Once the first frame is painted, fade the overlay out, then unmount.
  useEffect(() => {
    if (!firstDrawn) return;
    const t = setTimeout(() => setLoaderGone(true), FADE_MS);
    return () => clearTimeout(t);
  }, [firstDrawn]);

  // Halftone opening: unmount the overlay once its slower fade completes.
  useEffect(() => {
    if (!firstDrawn || !halftoneEnabled) return;
    const t = setTimeout(() => setHalftoneGone(true), HALFTONE_FADE_MS);
    return () => clearTimeout(t);
  }, [firstDrawn, halftoneEnabled]);

  useEffect(() => {
    const mark = () => setHasInteracted(true);
    window.addEventListener('pointermove', mark, { once: true, passive: true });
    window.addEventListener('touchstart', mark, { once: true, passive: true });
    return () => {
      window.removeEventListener('pointermove', mark);
      window.removeEventListener('touchstart', mark);
    };
  }, []);

  const criticalPct = Math.round(criticalProgress * 100);

  return (
    <div className="app">
      <h1 className="sr-only">Interactive Portrait — Abdul Saboor</h1>
      <p className="sr-only">
        A photographic portrait that follows your cursor across 340 frames.
        Without a pointer it rests at a neutral pose.
      </p>

      {/* ── Cinematic preloader (overlay; the canvas lives underneath) ── */}
      {!loaderGone && (
        <div
          className={`preloader${firstDrawn ? ' is-done' : ''}`}
          role="status"
          aria-label={`Loading portrait, ${criticalPct} percent of the opening frames ready`}
          aria-hidden={firstDrawn}
        >
          <div className="preloader-inner">
            <p className="preloader-name">Abdul&nbsp;Saboor</p>
            <p className="preloader-sub">Interactive Portrait</p>
            <div className="preloader-track">
              <div className="preloader-fill" style={{ width: `${criticalPct}%` }} />
            </div>
            <p className="preloader-pct">{criticalPct}%</p>
          </div>
        </div>
      )}

      {/* ── Minimal captions (decorative; content is in the sr-only text) ── */}
      <header className="caption caption-top" aria-hidden="true">
        <span className="caption-name">Abdul Saboor</span>
        <span className="caption-work">Interactive Portrait · MMXXVI</span>
      </header>
      <footer
        className={`caption caption-bottom${hasInteracted ? ' is-hidden' : ''}`}
        aria-hidden="true"
      >
        Move to look around
      </footer>

      {/* Pose readout: written directly by the canvas on frame change
          (no React re-render); decorative technical micro-detail. */}
      <div id="pose-readout" className="pose-readout" aria-hidden="true" />

      {/* ── Portrait Stage (single persistent canvas) ── */}
      <div className="portrait-stage" onContextMenu={(e) => e.preventDefault()}>
        <PortraitCanvas
          getImage={getImage}
          loadedSet={loadedSet}
          isCenterLoaded={isCenterLoaded}
          prioritize={prioritize}
          onFirstDraw={handleFirstDraw}
        />
        {halftoneEnabled && !halftoneGone && (
          <HalftoneOverlay
            getImage={getImage}
            isCenterLoaded={isCenterLoaded}
            revealed={firstDrawn}
          />
        )}
      </div>
    </div>
  );
}
