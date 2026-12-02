/**
 * diagnostics.js — development-only pose diagnostics.
 *
 * The yaw/pitch/frame readout was removed from the default visitor
 * experience in the final refinement: on the production piece it read
 * as a pose-tracking debugger, not as part of the artwork. It remains
 * available to developers only, and only when BOTH conditions hold:
 *
 *   1. a development build (import.meta.env.DEV), and
 *   2. an explicit ?debug=1 in the URL.
 *
 * In a production build it can never be enabled, whatever the URL says.
 */

export function isDiagnosticsEnabled(search, isDev) {
  if (!isDev) return false;
  if (typeof search !== 'string' || search.length === 0) return false;
  try {
    return new URLSearchParams(search).get('debug') === '1';
  } catch {
    return false;
  }
}

/** The flag as the app sees it (Vite injects import.meta.env.DEV). */
export function diagnosticsEnabledFromEnv() {
  if (typeof window === 'undefined') return false;
  const isDev = Boolean(import.meta.env?.DEV);
  return isDiagnosticsEnabled(window.location.search, isDev);
}
