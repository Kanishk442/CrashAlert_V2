// Rate limiting + anti-spoofing. A suspicious alert is NEVER dropped (a real crash must not be lost to a false
// positive in the checks) - it is forwarded with a low trust score so hospitals can weigh it.
const buckets = new Map();
function hit(key, max, ms) {
  if (process.env.RATE_LIMIT === '0') return true;
  const now = Date.now(), b = buckets.get(key) || { n: 0, t: now };
  if (now - b.t > ms) { b.n = 0; b.t = now; }
  b.n++; buckets.set(key, b);
  if (buckets.size > 20000) for (const [k, v] of buckets) if (now - v.t > ms) buckets.delete(k);
  return b.n <= max;
}
const http = (name, max, ms) => (q, r, n) => hit(name + ':' + (q.ip || q.socket.remoteAddress), max, ms) ? n() : r.status(429).json({ error: 'Too many requests, slow down' });
const lastCrash = new Map();
function trust({ authed, simulated, e, peer, bbAnalysis, verify, deviceId }) {
  const reasons = []; let s = 0, max = 0;
  const chk = (w, ok, yes, no) => { max += w; if (ok) { s += w; reasons.push('+ ' + yes); } else reasons.push('- ' + no); };
  if (simulated) return { score: 1, label: 'simulated', reasons: ['Simulated by administrator'] };
  chk(2, authed, 'registered device', 'unregistered device');
  const g = (e.g || 0) / 9.80665; chk(1, g >= 2 && g <= 60, `plausible impact ${g.toFixed(1)} g`, `implausible impact ${g.toFixed(1)} g`);
  const fresh = peer && Date.now() - (peer.seen || 0) < 20000 && (peer.lat || peer.lon);
  chk(1, fresh, 'live telemetry before crash', 'no recent telemetry');
  if (fresh && (e.lat || e.lon)) { const d = require('./ranking').hav(peer, e); chk(1, d < 300, 'position consistent with telemetry', `position jumped ${Math.round(d)} m`); }
  if (bbAnalysis) { chk(2, bbAnalysis.peakG >= Math.max(2, g * 0.5), 'black box matches claimed impact', 'black box does not show the claimed impact'); }
  else { max += 2; reasons.push('- no black-box data'); }
  if (verify && verify.verdict !== 'NO_MODEL') chk(2, verify.verdict === 'CONFIRMED', 'ML model confirms crash pattern', verify.verdict === 'NO_DATA' ? 'not enough data for ML check' : 'ML model does not confirm');
  const last = lastCrash.get(deviceId || 'x') || 0; lastCrash.set(deviceId || 'x', Date.now());
  chk(1, Date.now() - last > 60000, 'no repeat alert within 60 s', 'repeat alert within 60 s');
  const score = +(s / max).toFixed(2);
  return { score, label: score >= 0.75 ? 'verified' : score >= 0.45 ? 'plausible' : 'suspect', reasons };
}
const securityHeaders = (q, r, n) => { r.setHeader('X-Content-Type-Options', 'nosniff'); r.setHeader('Referrer-Policy', 'no-referrer'); r.setHeader('X-Frame-Options', 'DENY'); r.setHeader('Permissions-Policy', 'geolocation=(self), accelerometer=(self), gyroscope=(self)'); n(); };
module.exports = { hit, http, trust, securityHeaders };
