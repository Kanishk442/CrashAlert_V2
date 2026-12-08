// Weighted hospital ranking: road ETA (OSRM, haversine fallback) + trauma capability + ICU + capacity + free ambulances,
// with weights that shift toward capability as the estimated severity rises.
const TRAUMA = { 'Level-I Trauma': 1, 'Level-II Trauma': .8, 'Cardiac & Trauma': .65, 'Neuro & Spine': .6, 'Orthopaedic': .5, 'General Emergency': .4 };
const W = {
  Minor:    { eta: .70, trauma: .05, icu: .00, cap: .10, amb: .15 },
  Moderate: { eta: .50, trauma: .15, icu: .07, cap: .13, amb: .15 },
  Severe:   { eta: .35, trauma: .30, icu: .15, cap: .10, amb: .10 },
};
const OSRM = process.env.OSRM_URL || 'https://router.project-osrm.org';
const rad = Math.PI / 180;
const hav = (a, b) => { const x = Math.sin((b.lat - a.lat) * rad / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lon - a.lon) * rad / 2) ** 2; return 12742000 * Math.asin(Math.sqrt(x)); };
const cache = new Map();
async function getJson(url, ms = 2500) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
  try { const r = await fetch(url, { signal: ac.signal }); if (!r.ok) throw new Error(r.status); return await r.json(); } finally { clearTimeout(t); }
}
// road ETA in minutes for each hospital -> incident. Returns [{eta, dist, via}]
async function etas(inc, hs) {
  const fb = h => { const d = hav(inc, h); return { eta: Math.round(d * 1.35 / 1000 / 40 * 60 + 2), dist: d, via: 'estimate' }; };
  if (process.env.OSRM === '0' || !hs.length) return hs.map(fb);
  const key = [inc.lat.toFixed(3), inc.lon.toFixed(3), hs.map(h => h.id).join()].join('|'), hit = cache.get(key);
  if (hit && Date.now() - hit.t < 60000) return hit.v;
  try {
    const co = [inc, ...hs].map(p => `${p.lon.toFixed(5)},${p.lat.toFixed(5)}`).join(';');
    const j = await getJson(`${OSRM}/table/v1/driving/${co}?sources=${hs.map((_, i) => i + 1).join(';')}&destinations=0&annotations=duration,distance`);
    if (j.code !== 'Ok') throw new Error(j.code);
    const v = hs.map((h, i) => { const s = j.durations[i][0], d = j.distances ? j.distances[i][0] : null; return s == null ? fb(h) : { eta: Math.max(1, Math.round(s / 60 + 1)), dist: d ?? hav(inc, h), via: 'road' }; });
    cache.set(key, { t: Date.now(), v }); if (cache.size > 200) cache.delete(cache.keys().next().value);
    return v;
  } catch { return hs.map(fb); }
}
// route polyline [[lat,lon]...] from a to b (used to move the ambulance marker); straight line if routing is unavailable
async function route(a, b) {
  const line = () => Array.from({ length: 21 }, (_, i) => [a.lat + (b.lat - a.lat) * i / 20, a.lon + (b.lon - a.lon) * i / 20]);
  if (process.env.OSRM === '0') return { pts: line(), via: 'straight' };
  try {
    const j = await getJson(`${OSRM}/route/v1/driving/${a.lon},${a.lat};${b.lon},${b.lat}?overview=full&geometries=geojson`, 3000);
    if (j.code !== 'Ok') throw new Error(j.code);
    return { pts: j.routes[0].geometry.coordinates.map(([lo, la]) => [la, lo]), via: 'road' };
  } catch { return { pts: line(), via: 'straight' }; }
}
const clamp = x => Math.max(0, Math.min(1, x));
// hs: hospitals with {onDuty, freeAmb}; returns sorted [{h, score, eta, dist, via, parts}]
function rank(level, hs, e) {
  const w = W[level] || W.Moderate;
  return hs.map((h, i) => {
    const parts = { eta: clamp(1 - e[i].eta / 30), trauma: TRAUMA[h.spec] ?? .4, icu: clamp((h.icu || 0) / 10), cap: clamp((h.beds || 0) / 60), amb: clamp((h.freeAmb || 0) / 2) };
    let s = Object.keys(w).reduce((t, k) => t + w[k] * parts[k], 0);
    if (!h.onDuty) s *= 0.4; // can't receive the alert live
    return { h, score: +(s * 100).toFixed(1), eta: e[i].eta, dist: e[i].dist, via: e[i].via, parts };
  }).sort((a, b) => b.score - a.score);
}
module.exports = { rank, etas, route, hav, TRAUMA, W };
