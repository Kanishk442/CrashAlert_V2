// Crash analysis from the "black box" (last ~15 s of raw IMU + GPS speed): peak g, delta-V, pre-impact speed,
// rollover, ML verification, and a Minor / Moderate / Severe estimate.
// The severity thresholds are transparent heuristics (delta-V and peak deceleration are the usual injury predictors),
// NOT clinically validated. Calibrate them on real crash data before any real-world use.
const H = require('./hgb'), G = H.G;
const mag = v => Math.hypot(v[0], v[1], v[2]);

function analyseBlackbox(bb) {
  if (!bb || !Array.isArray(bb.acc) || bb.acc.length < 10 || !bb.hz) return null;
  const hz = bb.hz, n = bb.acc.length, a = bb.acc.map(mag), gm = (bb.gyro || []).map(mag);
  let pk = 0; a.forEach((v, i) => { if (v > a[pk]) pk = i; });
  const peakG = a[pk] / G, peakT = pk / hz;
  // gravity/steady-state estimate = mean acceleration vector of the first second
  const k = Math.max(3, Math.min(n, Math.round(hz))), g0 = [0, 1, 2].map(j => bb.acc.slice(0, k).reduce((s, v) => s + v[j], 0) / k);
  const w = Math.round(0.3 * hz), lo = Math.max(0, pk - w), hi = Math.min(n - 1, pk + w);
  const dvv = [0, 0, 0]; for (let i = lo; i <= hi; i++) for (let j = 0; j < 3; j++) dvv[j] += (bb.acc[i][j] - g0[j]) / hz;
  const dv = mag(dvv); // m/s over a +-0.3 s window around the peak
  const sp = bb.speeds || [], at = (t0, t1, f) => { const x = sp.filter(s => s[0] >= t0 && s[0] <= t1).map(s => s[1]); return x.length ? f(...x) : null; };
  const preSpeed = at(peakT - 6, peakT - 0.3, Math.max), postSpeed = at(peakT + 0.5, peakT + 8, Math.min);
  let run = 0, best = 0; const rl = Math.max(0, Math.round((peakT - 2) * hz)), rh = Math.min(gm.length - 1, Math.round((peakT + 2) * hz));
  for (let i = rl; i <= rh; i++) { run = gm[i] > 360 ? run + 1 : 0; best = Math.max(best, run); }
  return { hz, samples: n, peakG: +peakG.toFixed(2), peakAt: +peakT.toFixed(2), dv: +dv.toFixed(1), preSpeed: preSpeed == null ? null : Math.round(preSpeed),
    postSpeed: postSpeed == null ? null : Math.round(postSpeed), rollover: best >= 0.3 * hz, peakGyro: gm.length ? Math.round(Math.max(...gm)) : null };
}

// ML verification with the exported HistGradientBoosting model (null if no model is deployed)
function verify(model, bb) {
  if (!model) return { verdict: 'NO_MODEL', maxProb: null };
  if (!bb || !bb.acc || bb.acc.length < H.needSamples(model) + 5) return { verdict: 'NO_DATA', maxProb: null };
  const raw = bb.acc.map((a, i) => { const g = (bb.gyro && bb.gyro[i]) || [0, 0, 0]; return { ax: a[0], ay: a[1], az: a[2], gx: g[0], gy: g[1], gz: g[2] }; });
  const sc = H.scoreSeries(model, raw, 1); if (!sc.length) return { verdict: 'NO_DATA', maxProb: null };
  const thr = model.threshold ?? 0.5, maxProb = Math.max(...sc.map(s => s.p)), above = sc.filter(s => s.p >= thr).length;
  return { verdict: maxProb >= thr ? 'CONFIRMED' : 'NOT_CONFIRMED', maxProb: +maxProb.toFixed(3), rowsAbove: above, rows: sc.length, threshold: thr };
}

// (ML verification feeds the trust score, not the severity: "is it real" and "how bad" are separate questions)
function estimate(m, claimed = {}) {
  const peakG = m ? m.peakG : (claimed.g || 0) / G, dv = m ? m.dv : null, speed = m ? m.preSpeed : null, roll = m ? m.rollover : (claimed.rotRate || 0) > 700;
  let score = 0; const f = [];
  const add = (pts, why) => { if (pts) { score += pts; f.push(`${why} (+${pts})`); } };
  add(peakG >= 15 ? 3 : peakG >= 8 ? 2 : peakG >= 4 ? 1 : 0, `peak ${peakG.toFixed(1)} g`);
  if (dv != null) add(dv >= 15 ? 3 : dv >= 10 ? 2 : dv >= 5 ? 1 : 0, `delta-V ${dv} m/s`);
  if (speed != null) add(speed >= 80 ? 2 : speed >= 50 ? 1 : 0, `pre-impact ${speed} km/h`);
  if (roll) add(2, 'rollover / high rotation');
  const level = score >= 5 ? 'Severe' : score >= 2 ? 'Moderate' : 'Minor';
  return { level, score, factors: f, basis: m ? 'blackbox' : 'claimed-peak-only' };
}
module.exports = { analyseBlackbox, verify, estimate };
