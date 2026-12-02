/* motion-harness.mjs — deterministic simulation harness for the portrait
 * motion pipeline. Drives the REAL selection/damping/cache code (see
 * motion-harness-engine.mjs) with synthetic pointer traces at 60 fps.
 * Usage: node scripts/motion-harness.mjs ['["original","phase01","current","recovered"]']
 * Numbers are simulations of the real code, not browser measurements.
 */
import { runTrace, summarize, DT } from './motion-harness-engine.mjs';
import { NEUTRAL_YAW, NEUTRAL_PITCH, yawPitchToFractionalGrid, gridToIndex } from '../src/features/portrait/frameData.js';

const N = { yaw: NEUTRAL_YAW, pitch: NEUTRAL_PITCH };
const cellOf = (yaw, pitch) => { const { col, row } = yawPitchToFractionalGrid(yaw, pitch); return gridToIndex(Math.round(col), Math.round(row)); };

const traces = {
  step:        { dur: 3000, fn: (t) => (t < 100 ? { ...N } : { yaw: 15, pitch: -8 }) },
  slowDrift:   { dur: 10000, fn: (t) => ({ yaw: -15 + 30 * (t / 10000), pitch: N.pitch }) },
  fastDiagonal:{ dur: 2400, fn: (t) => { const legs = [[-18, -16], [18, 12], [-18, -16], [0, 0]]; const leg = Math.min(3, Math.floor(t / 600)); const u = (t % 600) / 600; const a = leg === 0 ? N : { yaw: legs[leg - 1][0], pitch: legs[leg - 1][1] }; const b = { yaw: legs[leg][0], pitch: legs[leg][1] }; return { yaw: a.yaw + (b.yaw - a.yaw) * u, pitch: a.pitch + (b.pitch - a.pitch) * u }; } },
  circle:      { dur: 6000, fn: (t) => { const a = (t / 6000) * Math.PI * 2 * 2; return { yaw: Math.cos(a) * 12, pitch: Math.sin(a) * 8 }; } },
  reversals:   { dur: 6400, fn: (t) => { const ph = (t % 800) / 800; const tri = ph < 0.5 ? ph * 2 : 2 - ph * 2; return { yaw: -14 + 28 * tri, pitch: N.pitch }; } },
  boundaryHover: { dur: 4000, fn: (t) => { // hover across the col 9/10 boundary (yaw = 0°) ±0.15 cell (≈0.32°)
      return { yaw: Math.sin((t / 4000) * Math.PI * 2 * 6) * 0.32, pitch: N.pitch }; } },
  wander:      { dur: 60000, fn: (t) => { const s = t / 1000; return { yaw: 13 * Math.sin(s * 0.9) + 5 * Math.sin(s * 2.7 + 1.3), pitch: 7 * Math.sin(s * 1.1 + 0.5) + 3 * Math.sin(s * 3.1) }; } },
  release:     { dur: 6000, fn: (t) => (t < 1500 ? { yaw: 16, pitch: 10 } : null) },
};

function stepLatency(records, target) {
  const targetCell = cellOf(target.yaw, target.pitch);
  for (const r of records) { if (r.t >= 100 && r.idx === targetCell) return r.t - 100; }
  return Infinity;
}
function settleAfterRelease(records) {
  // release at 1500ms input stops; idle timer 2000ms; find first tick at neutral idx that stays
  const neutralIdx = cellOf(N.yaw, N.pitch);
  for (let i = 0; i < records.length; i++) {
    if (records[i].t > 1500 && records[i].idx === neutralIdx) {
      let stays = true;
      for (let j = i; j < records.length; j++) if (records[j].idx !== neutralIdx) { stays = false; break; }
      if (stays) return records[i].t - 1500;
    }
  }
  return Infinity;
}

const versions = process.argv[2] ? JSON.parse(process.argv[2]) : ['original', 'phase01', 'current'];
for (const v of versions) {
  const cfg = typeof v === 'string' ? v : v;
  const name = typeof v === 'string' ? v : v.name;
  console.log(`\n===== ${name} =====`);
  for (const [tn, tr] of Object.entries(traces)) {
    const warm = tn === 'wander' ? false : true; // interaction traces run warm (post-load); wander runs cold to expose loader/cache dynamics
    const { records, cacheStats } = runTrace(cfg, tr.fn, tr.dur, { warm });
    const s = summarize(records);
    let extra = '';
    if (tn === 'step') extra = ` latencyToTargetCell=${stepLatency(records, { yaw: 15, pitch: -8 })}ms`;
    if (tn === 'release') extra = ` settleToNeutralAfterRelease=${settleAfterRelease(records)}ms (incl. 2000ms idle delay)`;
    console.log(`${tn.padEnd(14)} changes=${s.changes} aba=${s.aba} jumps>1cell=${s.jumps} fallbackTicks=${s.fallbackTicks} maxFallbackCells=${s.maxFallback}${extra}`);
    if (tn === 'wander') console.log(`  cache(cold wander): hits=${cacheStats.hits} misses=${cacheStats.misses} evictions=${cacheStats.evictions} decodes=${cacheStats.decodes} redecodes=${cacheStats.redecodes} residentAtEnd=${cacheStats.resident}`);
  }
  // warm wander for cache comparison too
  const { records, cacheStats } = runTrace(cfg, traces.wander.fn, traces.wander.dur, { warm: true });
  const s = summarize(records);
  console.log(`wanderWarm     changes=${s.changes} aba=${s.aba} jumps>1cell=${s.jumps} fallbackTicks=${s.fallbackTicks} maxFallbackCells=${s.maxFallback}`);
  console.log(`  cache(warm wander): hits=${cacheStats.hits} misses=${cacheStats.misses} evictions=${cacheStats.evictions} decodes=${cacheStats.decodes} redecodes=${cacheStats.redecodes} residentAtEnd=${cacheStats.resident}`);
}
