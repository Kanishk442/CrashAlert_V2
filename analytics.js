// Admin analytics: accident hotspots, response-time metrics, hour-of-day profile, severity mix, false-alarm rate.
const med = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const p90 = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(0.9 * s.length))]; };
const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const sec = (a, b) => (a != null && b != null && b >= a) ? (b - a) / 1000 : null;
const stat = a => ({ n: a.length, mean: avg(a), median: med(a), p90: p90(a) });
const SEV = { Minor: 1, Moderate: 2, Severe: 3 };
function analytics(incidents, logs, cell = 0.005) {
  const real = incidents.filter(i => i.status !== 'cleared' || i.dispatchedAt);
  const grid = new Map();
  for (const i of incidents) {
    if (!(i.lat || i.lon)) continue;
    const k = Math.round(i.lat / cell) + ':' + Math.round(i.lon / cell), c = grid.get(k) || { n: 0, lat: 0, lon: 0, sev: 0 };
    c.n++; c.lat += i.lat; c.lon += i.lon; c.sev += SEV[i.severity && i.severity.level] || 1; grid.set(k, c);
  }
  const hotspots = [...grid.values()].map(c => ({ lat: c.lat / c.n, lon: c.lon / c.n, count: c.n, severity: +(c.sev / c.n).toFixed(2) })).sort((a, b) => b.count - a.count).slice(0, 40);
  const hours = Array(24).fill(0); incidents.forEach(i => hours[new Date(i.ts).getHours()]++);
  const sev = { Minor: 0, Moderate: 0, Severe: 0 }; incidents.forEach(i => { const l = i.severity && i.severity.level; if (l) sev[l]++; });
  const cancelled = logs.filter(l => l.type === 'COUNTDOWN_CANCELLED').length;
  return {
    total: incidents.length, hotspots, hours, severity: sev,
    response: {
      detectToDispatch: stat(real.map(i => sec(i.ts, i.dispatchedAt)).filter(x => x != null)),
      dispatchToScene: stat(real.map(i => sec(i.dispatchedAt, i.onSceneAt)).filter(x => x != null)),
      sceneToResolved: stat(real.map(i => sec(i.onSceneAt, i.resolvedAt)).filter(x => x != null)),
      detectToScene: stat(real.map(i => sec(i.ts, i.onSceneAt)).filter(x => x != null)),
    },
    falseAlarm: { cancelled, declared: incidents.length, rate: cancelled + incidents.length ? +(cancelled / (cancelled + incidents.length)).toFixed(3) : null,
      markedSafe: incidents.filter(i => i.status === 'cleared').length },
    byTrust: ['verified', 'plausible', 'suspect', 'simulated'].reduce((o, k) => (o[k] = incidents.filter(i => i.trust && i.trust.label === k).length, o), {}),
  };
}
module.exports = { analytics, med, p90 };
