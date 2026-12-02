/**
 * App.jsx
 * Interactive portrait — 340 frames following the visitor's cursor.
 *
 * The portrait canvas is mounted from the first render and never replaced:
 * the preloader is an overlay on the same composition, so when the
 * canonical neutral frame is ready the overlay simply fades away over
 * the already-positioned portrait — no remount, no repositioning, no flash.
 *
 * Preloader progress is real: it tracks only the critical frames
 * (canonical neutral + neighbours) that make the portrait usable. It
 * never waits for all 340 frames and never shows invented percentages.
 * A watchdog (preloader.js) guarantees the overlay always lifts, even
 * if a critical asset fails outright.
 *
 * The portrait is clean and photographic throughout — there is no
 * dot-pattern, pixelation or filter stage anywhere in the experience.
 * The pose readout exists only as a dev diagnostic (?debug=1 in a
 * development build — see diagnostics.js), never in the default
 * visitor experience.
 */

import { useCallback, useEffect, useState } from 'react';
import { useFramePreloader } from '../features/portrait/useFramePreloader.js';
import PortraitCanvas from '../features/portrait/PortraitCanvas.jsx';
import { diagnosticsEnabledFromEnv } from '../features/portrait/diagnostics.js';
import { PRELOADER_WATCHDOG_MS, shouldForceReveal } from '../features/portrait/preloader.js';
import '../styles/App.css';

const FADE_MS = 700;

export default function App() {
  const { getImage, loadedSet, criticalProgress, prioritize, isCenterLoaded } = useFramePreloader();
  const [showDiagnostics] = useState(() => diagnosticsEnabledFromEnv());
  const [loaderGone, setLoaderGone] = useState(false);
  const [hasInteracted, setHasInteracted] = useState(false);
  // The fade is gated on the first frame *actually painted* by the
  // canvas (onFirstDraw), not just on the loader's decoded report —
  // the overlay can never lift over an empty canvas, and the portrait
  // underneath is already at its final size and position.
  const [firstDrawn, setFirstDrawn] = useState(false);
  const handleFirstDraw = useCallback(() => setFirstDrawn(true), []);

  // Once the first frame is painted, fade the overlay out, then unmount.
  // `interactive` (below) flips only when the overlay is fully gone, so
  // the portrait finishes its opening on the exact front-facing frame.
  useEffect(() => {
    if (!firstDrawn) return;
    const t = setTimeout(() => setLoaderGone(true), FADE_MS);
    return () => clearTimeout(t);
  }, [firstDrawn]);

  // Watchdog: if nothing paints within the deadline (failed critical
  // frame, stalled network), lift the overlay anyway. Behind it the
  // canvas shows the nearest loaded frame, or the composed near-black
  // stage — the visitor is never trapped behind a loader.
  useEffect(() => {
    if (firstDrawn) return;
    const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const t = setTimeout(() => {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (shouldForceReveal(now - start, firstDrawn)) setLoaderGone(true);
    }, PRELOADER_WATCHDOG_MS + 50);
    return () => clearTimeout(t);
  }, [firstDrawn]);

  useEffect(() => {
    const mark = () => setHasInteracted(true);
    window.addEventListener('pointermove', mark, { once: true, passive: true });
    window.addEventListener('touchstart', mark, { once: true, passive: true });
    return () => {
      window.removeEventListener('pointermove', mark);
      window.removeEventListener('touchstart', mark);
    };
  }, []);

  const [coarsePointer] = useState(() => (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches
  ));

  const criticalPct = Math.round(criticalProgress * 100);
  const revealed = firstDrawn || loaderGone;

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
          className={`preloader${revealed ? ' is-done' : ''}`}
          role="status"
          aria-label={`Loading portrait, ${criticalPct} percent of the opening frames ready`}
          aria-hidden={revealed}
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
        {coarsePointer ? 'Drag to look around' : 'Move to look around'}
      </footer>

      {/* Pose readout: DEV-ONLY diagnostic element (diagnostics.js).
          Not mounted at all in the default visitor experience. */}
      {showDiagnostics && <div id="pose-readout" className="pose-readout" aria-hidden="true" />}

      {/* ── Portrait Stage (single persistent canvas) ── */}
      <div className="portrait-stage" onContextMenu={(e) => e.preventDefault()}>
        <PortraitCanvas
          getImage={getImage}
          loadedSet={loadedSet}
          isCenterLoaded={isCenterLoaded}
          prioritize={prioritize}
          onFirstDraw={handleFirstDraw}
          interactive={loaderGone}
          showDiagnostics={showDiagnostics}
        />
      </div>
    </div>
  );
}
