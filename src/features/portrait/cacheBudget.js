/**
 * cacheBudget.js
 * Device-aware decoded-frame budget.
 *
 * Phase 01 used a fixed 180-frame cache for every device: 180 MiB of raw
 * pixels (512×512×4 B = 1 MiB per frame) even on a 2 GB phone. The budget
 * is now chosen from signals the browser already exposes — no permission
 * prompts, no fingerprinting beyond what the app itself needs:
 *
 *   constrained — Save-Data, a 2g-class connection, or ≤2 GB device RAM:
 *                 the portrait must still work, it just keeps a smaller
 *                 working set around the current pose.
 *   mobile      — coarse pointer (touch-first) or ≤4 GB RAM.
 *   standard    — the default desktop/laptop budget.
 *   spacious    — ≥8 GB RAM and a fine pointer: keep more frames resident
 *                 for wide, fast sweeps.
 *
 * The environment is injectable so the tiers are unit-testable in Node.
 */

export const DECODED_BYTES_PER_FRAME = 512 * 512 * 4; // 1 MiB
export const DECODED_MIB_PER_FRAME = DECODED_BYTES_PER_FRAME / (1024 * 1024);

const TIERS = {
  constrained: 40,
  mobile: 120,
  // Performance-recovery (2026-12-02): capable devices keep EVERY
  // decoded frame — the original implementation's behaviour. The
  // bounded budgets (120/168) were measured in the motion harness to
  // thrash badly: over a 60 s wandering session the 120 budget caused
  // 1,245 evictions and 1,025 RE-decodes of previously displayed
  // frames, each miss displaying a fallback frame until the re-decode
  // landed — visible stutter that Pink reported hands-on. Memory is
  // now the LAST priority on capable hardware (340 frames ≈ 340 MiB
  // decoded worst case); a bounded budget remains only where the
  // device signals genuine constraint (constrained tier) or is a
  // touch-first/lower-RAM device (mobile tier).
  standard: 340,
  spacious: 340,
};

export function resolveCacheBudget(env = null) {
  const e = env ?? defaultEnv();
  let tier = 'standard';
  if (e.saveData || (e.effectiveType && /(^|-)2g$/.test(e.effectiveType)) ||
      (typeof e.deviceMemory === 'number' && e.deviceMemory <= 2)) {
    tier = 'constrained';
  } else if (e.coarsePointer || (typeof e.deviceMemory === 'number' && e.deviceMemory <= 4)) {
    tier = 'mobile';
  } else if (typeof e.deviceMemory === 'number' && e.deviceMemory >= 8 && !e.coarsePointer) {
    tier = 'spacious';
  }
  const maxEntries = TIERS[tier];
  return { tier, maxEntries, budgetMiB: maxEntries * DECODED_MIB_PER_FRAME };
}

function defaultEnv() {
  if (typeof navigator === 'undefined') return {};
  const conn = navigator.connection;
  let coarsePointer = false;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    coarsePointer = window.matchMedia('(pointer: coarse)').matches;
  }
  return {
    deviceMemory: navigator.deviceMemory,
    saveData: !!conn?.saveData,
    effectiveType: conn?.effectiveType,
    coarsePointer,
  };
}
