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
  mobile: 72,
  standard: 120,
  spacious: 168,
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
