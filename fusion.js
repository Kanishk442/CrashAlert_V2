// Multi-source event fusion. One real crash can be reported by the victim's phone, other phones, CCTV analytics and
// vehicle/IoT sensors. Events within RADIUS m and WINDOW ms of an open incident are merged into it as corroboration
// (noisy-OR confidence) instead of creating duplicate incidents.
const { hav } = require('./ranking');
const RADIUS = +process.env.FUSION_RADIUS || 150, WINDOW = +process.env.FUSION_WINDOW_MS || 120000;
const BASE = { v2v: 0.55, 'v2v-verified': 0.85, cctv: 0.7, iot: 0.6 };
const reliability = (s) => s.conf != null ? Math.min(0.97, Math.max(0.05, s.conf)) * (s.kind === 'iot' ? 0.9 : 1) : (BASE[s.kind] ?? 0.5);
const confidence = sources => +(1 - sources.reduce((p, s) => p * (1 - reliability(s)), 1)).toFixed(3);
function match(incidents, ev) {
  if (!(ev.lat || ev.lon)) return null;
  return incidents.find(i => ['open', 'dispatched', 'on_scene'].includes(i.status) && (i.lat || i.lon) &&
    Math.abs((ev.ts || Date.now()) - i.ts) <= WINDOW && hav(i, ev) <= RADIUS) || null;
}
// does this source add new information, or is it the same device repeating itself?
const isNew = (inc, src) => !(inc.sources || []).some(s => s.kind === src.kind && s.ref && s.ref === src.ref);
module.exports = { match, confidence, isNew, RADIUS, WINDOW };
