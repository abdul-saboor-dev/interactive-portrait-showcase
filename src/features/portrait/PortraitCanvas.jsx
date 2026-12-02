/**
 * PortraitCanvas.jsx
 *
 * Mouse/touch/pen-controlled portrait using 340 transparent frames.
 *
 * ── State machine (animRef.current.mode) ────────────────────────────────────
 *
 *   TRACKING  Normal operation. curRef follows tgtRef with TAU_MS smoothing.
 *             tgtRef is updated directly from pointer events.
 *
 *   RETURNING Idle/recenter return. Cubic ease-in-out over RETURN_DURATION_MS
 *             from returnStartRef → neutral. No pointer involvement.
 *             Cancelled immediately by any pointer movement.
 *
 *   HANDOFF   First movement after a return. Cubic ease-in-out over
 *             HANDOFF_DURATION_MS from wherever curRef is now → the cursor's
 *             first post-return position. After completion, switches to TRACKING.
 *             Subsequent pointer movements during HANDOFF update tgtRef normally
 *             so the handoff always ends at the current cursor position.
 *
 * ── Coordinate mapping ───────────────────────────────────────────────────────
 *   Pointer events are captured on window (full viewport interactive).
 *   Normalisation is relative to a stage-centred window of
 *   min(stage, viewport) per axis (normalizePointerToStage):
 *   the original canvas-relative gain when the stage is fully visible
 *   (desktop), and screen-edge = extreme pose when the stage overflows
 *   the screen (portrait phones, where the stage can be wider than
 *   the screen). The final refinement's full-viewport normalisation
 *   had cut desktop pointer gain by ~1.85× at 1920×1080 — a major
 *   contributor to the "slow" feel Pink reported (performance-recovery).
 *     nx ∈ [-1,1]: window left  → yaw -20°,    window right → yaw +20°
 *     ny ∈ [-1,1]: window top   → pitch -20°,  window bottom → pitch +13.7°
 *   Pointer outside the window is clamped.
 *
 * ── Touch model ──────────────────────────────────────────────────────────────
 *   Unified Pointer Events: pointerdown starts a drag immediately,
 *   pointermove tracks the finger, pointerup/pointercancel (touch/pen)
 *   begins the distance-aware return to the canonical neutral pose.
 *   Re-engaging mid-return starts a HANDOFF from the displayed pose —
 *   the pose is never reset. The stage sets touch-action: none (the
 *   page has no scrollable content); viewport zoom is never disabled.
 *
 * ── Opening gate ─────────────────────────────────────────────────────────────
 *   Until App signals `interactive` (preloader fully lifted), pointer
 *   input is recorded but does not move the portrait: the opening
 *   always finishes on the exact front-facing frame, and the first
 *   movement afterwards is a smooth HANDOFF from neutral — never a
 *   snap sideways because the visitor happened to move during loading.
 *
 * ── Smoothing (TRACKING only) ────────────────────────────────────────────────
 *   alpha = 1 − exp(−Δt / TAU_MS)
 *   curRef += (tgtRef − curRef) × alpha
 *   Δt clamped to MAX_DELTA_MS after tab inactivity.
 *
 * ── Jitter filter ────────────────────────────────────────────────────────────
 *   Pointer displacement < JITTER_PX is ignored so sensor noise does not
 *   perpetually defer the idle reset.
 */

import { useEffect, useRef, useCallback } from 'react';
import {
  COLS, ROWS,
  YAW_VALUES, PITCH_VALUES,
  normalizedToYawPitch,
  normalizePointerToStage,
  yawPitchToFractionalGrid,
  selectFrameIndex,
  damp,
  easeInOutCubic,
  poseDistanceDeg,
  returnDurationMs,
  handoffDurationMs,
  clamp,
} from './frameData.js';
import { CANONICAL_NEUTRAL } from './neutral.js';
import { currentStageLayout, computeDrawRect } from './stageLayout.js';

const NEUTRAL_YAW = CANONICAL_NEUTRAL.yaw;
const NEUTRAL_PITCH = CANONICAL_NEUTRAL.pitch;

// ── Constants ─────────────────────────────────────────────────────────────────
const FRAME_SIZE         = 512;
const TAU_MS             = 35;   // tracking smoothing τ (ms)
const MAX_DELTA_MS       = 100;  // clamp Δt after tab sleep
const IDLE_MS            = 2000; // inactivity before return begins
const JITTER_PX          = 2.5;  // min displacement to count as intentional
// Return/handoff durations are distance-aware (frameData.js): a far
// sweep home takes longer than a near nudge, so velocity stays calm
// and continuous instead of jumping at fixed-duration boundaries.

// Yaw / pitch extents
const YAW_MIN   = YAW_VALUES[0];
const YAW_MAX   = YAW_VALUES[COLS - 1];
const PITCH_MIN = PITCH_VALUES[0];
const PITCH_MAX = PITCH_VALUES[ROWS - 1];

// Easing lives in frameData.js (easeInOutCubic) so it is unit-testable.

// ── Animation modes ───────────────────────────────────────────────────────────
const MODE_TRACKING  = 'tracking';
const MODE_RETURNING = 'returning';
const MODE_HANDOFF   = 'handoff';

// ── Component ──────────────────────────────────────────────────────────────────
export default function PortraitCanvas({ getImage, loadedSet, isCenterLoaded, prioritize, onFirstDraw, interactive = false, showDiagnostics = false }) {
  const canvasRef = useRef(null);
  const rafRef    = useRef(null);

  // Opening gate: false until the preloader has fully lifted.
  const interactiveRef = useRef(interactive);
  // Latest pointer target recorded while the gate was closed.
  const pendingTargetRef = useRef(null);
  // Dev-only pose readout (diagnostics.js) — never in production default.
  const showDiagnosticsRef = useRef(showDiagnostics);
  showDiagnosticsRef.current = showDiagnostics;
  // Responsive art direction (stageLayout.js): which optical-centre
  // transform the draw step applies. Updated on resize/orientation.
  const layoutRef = useRef(null);
  if (layoutRef.current === null) layoutRef.current = currentStageLayout();

  // Current displayed yaw/pitch (mutated every RAF tick)
  const curRef = useRef({ yaw: NEUTRAL_YAW, pitch: NEUTRAL_PITCH });

  // Target yaw/pitch from pointer (used during TRACKING and HANDOFF)
  const tgtRef = useRef({ yaw: NEUTRAL_YAW, pitch: NEUTRAL_PITCH });

  // Animation state
  const animRef = useRef({
    mode:       MODE_TRACKING,
    // RETURNING / HANDOFF: start pose and start timestamp
    startYaw:   NEUTRAL_YAW,
    startPitch: NEUTRAL_PITCH,
    startTs:    null,
    duration:   0,
  });

  // Idle timer
  const idleTimerRef = useRef(null);

  // Last pointer coords (jitter filter)
  const lastPtrRef = useRef({ x: null, y: null });

  // prefers-reduced-motion: snap instead of animating (see draw loop)
  const reducedMotionRef = useRef(false);

  // Last grid cell we asked the loader to prioritise (avoids repeat calls)
  const lastPrioRef = useRef({ col: -1, row: -1 });

  // Dirty-check: last rendered frame index
  const lastIdxRef = useRef(-1);

  // First successful draw (gates the preloader fade — Phase 02)
  const firstDrawRef = useRef(false);

  // Last cell we re-queued because its frame was missing/evicted
  const lastMissingRef = useRef(-1);

  // Previous RAF timestamp for Δt
  const lastTsRef = useRef(null);

  // Wake callback for the draw loop: the loop stops completely when
  // the portrait is settled at rest (no per-frame work at all), and
  // pointer input / return timers call this to restart it.
  const wakeRef = useRef(null);
  const wake = useCallback(() => { wakeRef.current?.(); }, []);

  // ── Helpers ───────────────────────────────────────────────────────────────────
  function clearIdleTimer() {
    if (idleTimerRef.current !== null) {
      clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  }

  function beginReturn() {
    const cur  = curRef.current;
    // Already resting on the canonical neutral frame: nothing to
    // animate — quietly re-arm the idle check without waking the loop.
    if (poseDistanceDeg(cur.yaw, cur.pitch, NEUTRAL_YAW, NEUTRAL_PITCH) < 0.05) {
      scheduleIdleReset();
      return;
    }
    wake();
    const anim = animRef.current;
    anim.mode       = MODE_RETURNING;
    anim.startYaw   = cur.yaw;
    anim.startPitch = cur.pitch;
    anim.startTs    = null;   // set on first tick so Δt doesn't include idle wait
    anim.duration   = returnDurationMs(poseDistanceDeg(cur.yaw, cur.pitch, NEUTRAL_YAW, NEUTRAL_PITCH));
    // tgtRef isn't used in RETURNING, but keep it at neutral for consistency
    tgtRef.current = { yaw: NEUTRAL_YAW, pitch: NEUTRAL_PITCH };
  }

  function scheduleIdleReset() {
    clearIdleTimer();
    if (animRef.current.mode === MODE_RETURNING || animRef.current.mode === MODE_HANDOFF) {
      // Already animating — don't restart the countdown yet
      return;
    }
    idleTimerRef.current = setTimeout(beginReturn, IDLE_MS);
  }

  // ── Pointer handler ────────────────────────────────────────────────────────
  function handlePointer(clientX, clientY) {
    wake();
    // Jitter filter
    const prev = lastPtrRef.current;
    if (prev.x !== null) {
      const dx = clientX - prev.x;
      const dy = clientY - prev.y;
      if (dx * dx + dy * dy < JITTER_PX * JITTER_PX) return;
    }
    lastPtrRef.current = { x: clientX, y: clientY };

    // Normalise against the stage (see header + frameData.js
    // normalizePointerToStage): stage-centred window of
    // min(stage, viewport) per axis — original canvas-relative gain
    // on desktop, full-range reach on overflowing portrait stages.
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const { nx, ny } = normalizePointerToStage(
      clientX, clientY,
      { cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2, width: rect.width, height: rect.height },
      window.innerWidth, window.innerHeight,
    );
    const { yaw, pitch } = normalizedToYawPitch(nx, ny);
    const clampedYaw   = clamp(yaw,   YAW_MIN,   YAW_MAX);
    const clampedPitch = clamp(pitch, PITCH_MIN, PITCH_MAX);

    // Opening gate: record where the visitor is pointing, but the
    // portrait stays on the canonical neutral frame until App lifts
    // the preloader; the stored target then drives a smooth handoff.
    if (!interactiveRef.current) {
      pendingTargetRef.current = { yaw: clampedYaw, pitch: clampedPitch };
      return;
    }

    const anim = animRef.current;

    if (anim.mode === MODE_RETURNING) {
      // Cancel return: start a HANDOFF from wherever curRef is right now
      clearIdleTimer();
      anim.mode       = MODE_HANDOFF;
      anim.startYaw   = curRef.current.yaw;
      anim.startPitch = curRef.current.pitch;
      anim.startTs    = null;
      anim.duration   = handoffDurationMs(poseDistanceDeg(curRef.current.yaw, curRef.current.pitch, clampedYaw, clampedPitch));
      tgtRef.current  = { yaw: clampedYaw, pitch: clampedPitch };
      // No idle timer restart yet; will be scheduled when HANDOFF completes
      return;
    }

    if (anim.mode === MODE_HANDOFF) {
      // During handoff: update destination but don't restart the handoff clock
      tgtRef.current = { yaw: clampedYaw, pitch: clampedPitch };
      return;
    }

    // MODE_TRACKING — normal fast tracking
    tgtRef.current = { yaw: clampedYaw, pitch: clampedPitch };
    scheduleIdleReset();

    // Predictive loading: when the target cell changes, pull the frames
    // around it — and ahead of the movement direction — to the queue front.
    if (prioritize) {
      const { col: fCol, row: fRow } = yawPitchToFractionalGrid(clampedYaw, clampedPitch);
      const tc = Math.round(fCol), tr = Math.round(fRow);
      const last = lastPrioRef.current;
      if (tc !== last.col || tr !== last.row) {
        const dirC = Math.sign(tc - last.col), dirR = Math.sign(tr - last.row);
        lastPrioRef.current = { col: tc, row: tr };
        prioritize(tc, tr, dirC, dirR);
      }
    }
  }

  // ── Opening gate ──────────────────────────────────────────────────────────
  // When App lifts the preloader (interactive → true), hand off smoothly
  // from the displayed pose (neutral) to wherever the visitor is already
  // pointing, if anywhere meaningful — otherwise just start the idle clock.
  useEffect(() => {
    const was = interactiveRef.current;
    interactiveRef.current = interactive;
    if (!interactive || was) return;
    const pending = pendingTargetRef.current;
    pendingTargetRef.current = null;
    if (pending && poseDistanceDeg(curRef.current.yaw, curRef.current.pitch, pending.yaw, pending.pitch) > 0.5) {
      const anim = animRef.current;
      anim.mode       = MODE_HANDOFF;
      anim.startYaw   = curRef.current.yaw;
      anim.startPitch = curRef.current.pitch;
      anim.startTs    = null;
      anim.duration   = handoffDurationMs(poseDistanceDeg(curRef.current.yaw, curRef.current.pitch, pending.yaw, pending.pitch));
      tgtRef.current  = { yaw: pending.yaw, pitch: pending.pitch };
    } else {
      scheduleIdleReset();
    }
  }, [interactive]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Event listeners ────────────────────────────────────────────────────────
  useEffect(() => {
    // Pointer Events unify mouse / touch / pen — the old separate
    // touchmove listener duplicated every touch move. The stage sets
    // touch-action: none (the page has no scrollable content), so touch
    // drags track the portrait without fighting browser gestures.
    const onPointerMove = (e) => handlePointer(e.clientX, e.clientY);
    // A touch (or pen) makes contact: respond from the first pixel,
    // don't wait for the first move event.
    const onPointerDown = (e) => {
      lastPtrRef.current = { x: null, y: null }; // bypass jitter filter for a fresh contact
      handlePointer(e.clientX, e.clientY);
    };

    // Pointer left the window or the window lost focus: return to neutral
    // sooner than the generic idle timeout.
    const beginReturnSoon = () => {
      clearIdleTimer();
      if (animRef.current.mode === MODE_TRACKING) {
        idleTimerRef.current = setTimeout(beginReturn, 600);
      }
    };
    const onPointerOut = (e) => { if (!e.relatedTarget) beginReturnSoon(); };
    const onBlur = () => beginReturnSoon();
    // Touch/pen release or cancellation: the gesture is over — begin
    // the (distance-aware, interruptible) return to neutral promptly.
    // Mouse-up is not a release: the cursor is still present.
    const onPointerEnd = (e) => { if (e.pointerType !== 'mouse') beginReturnSoon(); };

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const applyMotionPref = () => { reducedMotionRef.current = motionQuery.matches; };
    applyMotionPref();
    motionQuery.addEventListener?.('change', applyMotionPref);

    const applyLayout = () => { layoutRef.current = currentStageLayout(); };
    applyLayout();

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointerup', onPointerEnd, { passive: true });
    window.addEventListener('pointercancel', onPointerEnd, { passive: true });
    document.documentElement.addEventListener('pointerout', onPointerOut);
    window.addEventListener('blur', onBlur);
    window.addEventListener('resize', applyLayout);
    window.addEventListener('orientationchange', applyLayout);

    // Start 2-second countdown immediately on mount
    scheduleIdleReset();

    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerEnd);
      window.removeEventListener('pointercancel', onPointerEnd);
      document.documentElement.removeEventListener('pointerout', onPointerOut);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('resize', applyLayout);
      window.removeEventListener('orientationchange', applyLayout);
      motionQuery.removeEventListener?.('change', applyMotionPref);
      clearIdleTimer();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Canvas resize & backing-store scaling ───────────────────────────────────
  const updateCanvasSize = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    // The portrait is kept square; use the measured rendered CSS dimension
    const cssSize = Math.round(Math.min(rect.width, rect.height));
    // Adaptive DPR cap: full 2× on ordinary sizes, 1.5× for very large
    // canvases where the extra fill cost buys no visible sharpness.
    const dprCap = cssSize > 1000 ? 1.5 : 2;
    const dpr = Math.min(window.devicePixelRatio || 1, dprCap);
    const targetSize = Math.max(1, Math.round(cssSize * dpr));

    if (canvas.width !== targetSize || canvas.height !== targetSize) {
      canvas.width  = targetSize;
      canvas.height = targetSize;

      // Reapply canvas context settings after size modification
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
      }

      // Invalidate dirty-check so the current frame immediately redraws onto the new buffer
      lastIdxRef.current = -1;
    }
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    updateCanvasSize();

    let resizeObserver = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        updateCanvasSize();
      });
      resizeObserver.observe(canvas);
    }

    return () => {
      if (resizeObserver) resizeObserver.disconnect();
    };
  }, [updateCanvasSize]);

  // ── RAF draw loop ─────────────────────────────────────────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
    }

    let hidden = document.hidden;
    const onVisibility = () => {
      hidden = document.hidden;
      // Reset the clock so resuming doesn't apply a huge clamped Δt jump.
      lastTsRef.current = null;
      if (!hidden) wake();
    };
    document.addEventListener('visibilitychange', onVisibility);

    const draw = (ts) => {
      rafRef.current = requestAnimationFrame(draw);
      if (hidden) { lastTsRef.current = ts; return; }

      if (!isCenterLoaded && loadedSet.size === 0) {
        lastTsRef.current = ts;
        return;
      }

      // Δt — clamped to guard against tab-sleep spikes
      const rawDelta = lastTsRef.current !== null ? ts - lastTsRef.current : 16;
      const deltaMs  = Math.min(rawDelta, MAX_DELTA_MS);
      lastTsRef.current = ts;

      const cur  = curRef.current;
      const tgt  = tgtRef.current;
      const anim = animRef.current;

      // ── Animation state machine ──────────────────────────────────────────────

      if (anim.mode === MODE_RETURNING || anim.mode === MODE_HANDOFF) {
        // Fixed-duration eased interpolation
        if (anim.startTs === null) anim.startTs = ts;

        const elapsed = ts - anim.startTs;
        const t = reducedMotionRef.current ? 1 : Math.min(elapsed / anim.duration, 1);
        const e = easeInOutCubic(t);

        if (anim.mode === MODE_RETURNING) {
          cur.yaw   = anim.startYaw   + (NEUTRAL_YAW   - anim.startYaw)   * e;
          cur.pitch = anim.startPitch + (NEUTRAL_PITCH - anim.startPitch) * e;
        } else {
          // HANDOFF: interpolate from startYaw/Pitch → tgtRef (cursor)
          cur.yaw   = anim.startYaw   + (tgt.yaw   - anim.startYaw)   * e;
          cur.pitch = anim.startPitch + (tgt.pitch - anim.startPitch) * e;
        }

        if (t >= 1) {
          if (anim.mode === MODE_RETURNING) {
            // Land exactly on neutral
            cur.yaw   = NEUTRAL_YAW;
            cur.pitch = NEUTRAL_PITCH;
            // Sync tgtRef so TRACKING starts from here (prevents jump)
            tgtRef.current = { yaw: NEUTRAL_YAW, pitch: NEUTRAL_PITCH };
          } else {
            // HANDOFF complete: cur is already at tgt; just sync
            cur.yaw   = tgt.yaw;
            cur.pitch = tgt.pitch;
          }
          anim.mode = MODE_TRACKING;
          // Restart idle countdown now that we're back in normal tracking
          scheduleIdleReset();
        }

      } else {
        // MODE_TRACKING — frame-rate-independent exponential smoothing
        // (shared damp(); snaps instantly under prefers-reduced-motion)
        cur.yaw   = damp(cur.yaw,   tgt.yaw,   deltaMs, TAU_MS, reducedMotionRef.current);
        cur.pitch = damp(cur.pitch, tgt.pitch, deltaMs, TAU_MS, reducedMotionRef.current);
      }

      // ── Frame selection ──────────────────────────────────────────────────────
      const { col: fCol, row: fRow } = yawPitchToFractionalGrid(cur.yaw, cur.pitch);
      // Hysteresis: keep the displayed frame until the pose clearly leaves
      // its cell, so boundary-hover can't oscillate between two frames.
      const idx = selectFrameIndex(fCol, fRow, lastIdxRef.current, loadedSet);
      if (idx < 0) return;

      const img = getImage(idx);
      // If the target frame isn't loaded yet, keep the last valid frame displayed.
      // Do not skip — the animation clock still advances correctly.
      // If it was evicted from the decoded cache, ask the loader to
      // re-fetch that cell (once per cell) instead of hesitating there
      // every time the pose returns to it.
      if (!img) {
        if (prioritize && lastMissingRef.current !== idx) {
          lastMissingRef.current = idx;
          const { col, row } = yawPitchToFractionalGrid(cur.yaw, cur.pitch);
          prioritize(Math.round(col), Math.round(row), 0, 0);
        }
        return;
      }

      // Dirty-check: only redraw when the frame actually changes.
      // We always update during animations; only suppress when truly settled.
      const isAnimating = (anim.mode !== MODE_TRACKING) ||
        Math.abs(cur.yaw   - tgt.yaw)   > 0.001 ||
        Math.abs(cur.pitch - tgt.pitch) > 0.001;

      if (idx === lastIdxRef.current && !isAnimating) {
        // Settled at rest: stop the loop entirely. No draws, no ticks,
        // no CPU — pointer input, the idle/return timers and tab
        // visibility wake it again via wakeRef. The clock resets so
        // the next tick starts from a clean Δt (no time jump).
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
        lastTsRef.current = null;
        return;
      }
      lastIdxRef.current = idx;

      // ── Draw ──────────────────────────────────────────────────────────────────
      if (!ctx.imageSmoothingEnabled || ctx.imageSmoothingQuality !== 'high') {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
      }

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      // Optical-centre art direction (stageLayout.js): the same
      // measured transform for every frame — desktop is the identity,
      // portrait phones/tablets lift the face to its designed anchor.
      const rect = computeDrawRect(canvas.width, layoutRef.current);
      ctx.drawImage(img, rect.dx, rect.dy, rect.size, rect.size);

      // The preloader fade is gated on this — the first frame actually
      // painted — not merely on the loader reporting the centre frame
      // decoded, so the overlay can never lift on an empty canvas.
      if (!firstDrawRef.current) {
        firstDrawRef.current = true;
        if (onFirstDraw) onFirstDraw();
      }

      // Pose readout — DEV-ONLY diagnostic (diagnostics.js): App only
      // mounts the element when diagnostics are enabled, and this
      // write is additionally gated. Direct DOM write on frame change
      // only — no React re-render. Absent from the default experience.
      const readout = showDiagnosticsRef.current ? document.getElementById('pose-readout') : null;
      if (readout) {
        const { col, row } = { col: idx % COLS, row: Math.floor(idx / COLS) };
        const fmt = (v) => `${v < 0 ? '−' : '+'}${Math.abs(v).toFixed(1).padStart(4, '0')}°`;
        readout.textContent = `YAW ${fmt(YAW_VALUES[col])} · PITCH ${fmt(PITCH_VALUES[row])} · FRAME ${idx + 1} / 340`;
      }
    };

    wakeRef.current = () => {
      if (rafRef.current === null && !document.hidden) {
        lastTsRef.current = null;
        rafRef.current = requestAnimationFrame(draw);
      }
    };

    rafRef.current = requestAnimationFrame(draw);
    return () => {
      wakeRef.current = null;
      document.removeEventListener('visibilitychange', onVisibility);
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [getImage, loadedSet, isCenterLoaded, prioritize, onFirstDraw]); // eslint-disable-line react-hooks/exhaustive-deps -- wake is a stable useCallback; scheduleIdleReset/beginReturn operate only on refs and timers

  return (
    <canvas
      ref={canvasRef}
      width={FRAME_SIZE}
      height={FRAME_SIZE}
      className="portrait-canvas"
      onContextMenu={(e) => e.preventDefault()}
      role="img"
      aria-label="Interactive portrait of Abdul Saboor. Moving your cursor, or dragging on touch screens, changes the direction of his gaze and head pose across 340 photographic frames."
    >
      Portrait of Abdul Saboor. This interactive artwork needs JavaScript and
      canvas; the portrait itself is a photographic head-and-shoulders study
      against a near-black background.
    </canvas>
  );
}
