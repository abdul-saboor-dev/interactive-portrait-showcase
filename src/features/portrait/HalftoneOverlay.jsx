/**
 * HalftoneOverlay.jsx
 * Opening-only halftone rendering of the neutral frame, drawn on a
 * canvas that exactly overlays the portrait canvas (same stage box,
 * same square geometry, image drawn 0,0 → full size in both), so the
 * crossfade to the photographic canvas underneath is a pure opacity
 * change — no movement, resize or replacement.
 *
 * Sequence: the preloader (higher z-index, opaque) covers everything
 * while frames load. This overlay computes its cells as soon as the
 * neutral frame is decoded. When the portrait's first frame is
 * painted, App fades the preloader out (revealing the halftone) and
 * fades this overlay out more slowly (revealing the photograph).
 *
 * Cells are computed once, from the 512² source, and never recomputed
 * per frame; the overlay unmounts after its fade. It never runs under
 * prefers-reduced-motion (App does not mount it then).
 */

import { useEffect, useRef } from 'react';
import { NEUTRAL_COL, NEUTRAL_ROW, gridToIndex } from './frameData.js';
import { computeHalftoneCells } from './halftoneReveal.js';

const NEUTRAL_IDX = gridToIndex(NEUTRAL_COL, NEUTRAL_ROW);
const SOURCE = 512;

export default function HalftoneOverlay({ getImage, isCenterLoaded, revealed }) {
  const canvasRef = useRef(null);
  const drawnRef = useRef(false);

  useEffect(() => {
    if (drawnRef.current || !isCenterLoaded) return;
    const img = getImage(NEUTRAL_IDX);
    const canvas = canvasRef.current;
    if (!img || !canvas) return;

    try {
      // Sample the neutral frame at source resolution.
      const sample = document.createElement('canvas');
      sample.width = SOURCE;
      sample.height = SOURCE;
      const sctx = sample.getContext('2d', { willReadFrequently: true });
      sctx.drawImage(img, 0, 0, SOURCE, SOURCE);
      const { data } = sctx.getImageData(0, 0, SOURCE, SOURCE);
      const luminance = new Float32Array(SOURCE * SOURCE);
      const alpha = new Uint8Array(SOURCE * SOURCE);
      for (let i = 0, p = 0; i < luminance.length; i++, p += 4) {
        luminance[i] = (0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2]) / 255;
        alpha[i] = data[p + 3];
      }
      const cells = computeHalftoneCells({ width: SOURCE, height: SOURCE, luminance, alpha });
      if (cells.length === 0) return;

      // Draw at the overlay's displayed size (DPR-capped like the portrait).
      const rect = canvas.getBoundingClientRect();
      if (rect.width === 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      const ctx = canvas.getContext('2d');
      const scale = canvas.width / SOURCE;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.beginPath();
      for (const c of cells) {
        ctx.moveTo((c.cx + c.r) * scale, c.cy * scale);
        ctx.arc(c.cx * scale, c.cy * scale, c.r * scale, 0, Math.PI * 2);
      }
      ctx.fill();
      drawnRef.current = true;
    } catch {
      // If sampling is unavailable the overlay simply stays transparent
      // and the standard opening shows through — never a broken opening.
    }
  }, [getImage, isCenterLoaded]);

  return (
    <canvas
      ref={canvasRef}
      className={`halftone-overlay${revealed ? ' is-revealed' : ''}`}
      aria-hidden="true"
    />
  );
}
