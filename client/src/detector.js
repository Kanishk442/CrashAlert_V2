// Two-stage CrashAlert & BrakeAlert detection pipeline:
// Stage 1: Deterministic heuristic algorithm (runs FIRST on IMU + GPS telemetry)
// Stage 2: Trained MLP neural network (7-16-4 from model.json, runs SECOND)

let cachedModel = null;

export async function loadModel(baseUrl = '') {
  if (cachedModel) return cachedModel;
  const res = await fetch(`${baseUrl}/model.json`);
  if (!res.ok) throw new Error('Failed to load model.json');
  cachedModel = await res.json();
  return cachedModel;
}

export function getCachedModel() {
  return cachedModel;
}

/**
 * Extract the 7 standardized kinematic window features expected by model.json:
 * [max_horiz_mag, mean_horiz_mag, frac_horiz_gt_3, max_abs_vert, std_vert, directional_coherence, max_jerk]
 */
export function extractWindowFeatures(windowSamples, dt = 0.02) {
  const n = windowSamples.length;
  if (!n) return [0, 0, 0, 0, 0, 0, 0];
  const hm = windowSamples.map(s => Math.hypot(s.h[0] || 0, s.h[1] || 0));
  const mean = arr => arr.reduce((a, b) => a + b, 0) / arr.length;
  const mh = mean(hm);
  const mv = mean(windowSamples.map(s => s.v || 0));
  const mvec0 = mean(windowSamples.map(s => s.h[0] || 0));
  const mvec1 = mean(windowSamples.map(s => s.h[1] || 0));
  let maxJerk = 0;
  for (let i = 1; i < n; i++) {
    const j = Math.abs(hm[i] - hm[i - 1]) / dt / 100;
    if (j > maxJerk) maxJerk = j;
  }
  return [
    Math.max(...hm),
    mh,
    hm.filter(x => x > 3).length / n,
    Math.max(...windowSamples.map(s => Math.abs(s.v || 0))),
    Math.sqrt(mean(windowSamples.map(s => ((s.v || 0) - mv) ** 2))),
    Math.hypot(mvec0, mvec1) / (mh + 1e-6),
    maxJerk,
  ];
}

/**
 * Stage 1: Algorithm-first deterministic detector.
 * Evaluates peak g-force / linear acceleration, rotational rate, and sustained deceleration.
 */
export function runAlgorithmStage({
  accelMag = 0,       // m/s^2 (including or linear, compared against threshold)
  linearPeak = 0,     // m/s^2 linear horizontal/total peak
  rotRate = 0,        // deg/s total gyro magnitude
  speedKmh = 0,
  threshold = 25,     // 25 m/s^2 (~2.55g demo) or 40 m/s^2 (~4.08g real vehicle)
} = {}) {
  const gForce = accelMag / 9.8;
  const highImpact = accelMag >= threshold || linearPeak >= threshold * 0.85;
  const rollWithImpact = rotRate >= 700 && accelMag >= threshold * 0.5;
  const hardBrakeSpike = linearPeak >= 7.5 && rotRate < 350;

  let verdict = 'NORMAL';
  const reasons = [];
  if (highImpact) {
    verdict = 'CRASH_CANDIDATE';
    reasons.push(`high_impact (${gForce.toFixed(2)}g >= ${(threshold / 9.8).toFixed(2)}g)`);
  }
  if (rollWithImpact) {
    verdict = 'CRASH_CANDIDATE';
    reasons.push(`roll_plus_impact (rot=${Math.round(rotRate)}°/s, ${gForce.toFixed(2)}g)`);
  }
  if (verdict === 'NORMAL' && hardBrakeSpike) {
    verdict = 'HARD_BRAKE_CANDIDATE';
    reasons.push(`sustained_decel (${linearPeak.toFixed(1)} m/s²)`);
  }

  return {
    stage: 1,
    name: 'heuristic_algorithm',
    verdict,
    triggered: verdict === 'CRASH_CANDIDATE',
    gForce: Number(gForce.toFixed(3)),
    reasons,
  };
}

/**
 * Stage 2: MLP Neural Network inference (runs AFTER Stage 1 algorithm).
 */
export function runMlStage(features, model = cachedModel) {
  if (!model || !Array.isArray(features) || features.length !== model.mean.length) {
    return {
      stage: 2,
      name: 'mlp_classifier',
      available: false,
      label: 'unavailable',
      confidence: 0,
      probs: {},
    };
  }
  let x = features.map((v, i) => (v - model.mean[i]) / model.scale[i]);
  model.W.forEach((W, l) => {
    const y = model.b[l].map((b, j) => b + x.reduce((s, xi, i) => s + xi * W[i][j], 0));
    x = l < model.W.length - 1 ? y.map(v => Math.max(0, v)) : y;
  });
  const m = Math.max(...x);
  const ex = x.map(v => Math.exp(v - m));
  const sum = ex.reduce((a, b) => a + b, 0);
  const p = ex.map(v => v / sum);
  const topIdx = p.indexOf(Math.max(...p));
  const probs = {};
  model.classes.forEach((c, i) => {
    probs[c] = Number(p[i].toFixed(4));
  });
  return {
    stage: 2,
    name: 'mlp_classifier',
    available: true,
    label: model.classes[topIdx],
    confidence: Number(p[topIdx].toFixed(4)),
    probs,
  };
}

/**
 * Full 2-step pipeline:
 * 1. Runs `runAlgorithmStage` first.
 * 2. Runs `runMlStage` second.
 * 3. Combines both into an auditable decision object.
 */
export function evaluateTelemetryPipeline({ sensor, windowSamples = [], threshold = 25, model = cachedModel, hgbMax = null }) {
  // Step 1: Algorithm executes first
  const algorithm = runAlgorithmStage({ ...sensor, threshold });

  // Step 2: ML model executes second
  const features = windowSamples.length >= 10
    ? extractWindowFeatures(windowSamples.slice(-50))
    : [
        sensor?.linearPeak ?? Math.max(0, (sensor?.accelMag ?? 0) - 9.8),
        (sensor?.linearPeak ?? 0) * 0.45,
        (sensor?.linearPeak ?? 0) > 3 ? 0.4 : 0.0,
        Math.abs(sensor?.verticalPeak ?? 0),
        Math.abs(sensor?.verticalPeak ?? 0) * 0.3,
        0.5,
        (sensor?.jerk ?? 0),
      ];
  const ml = runMlStage(features, model);

  // Combined policy:
  // - Reject pure hand-shake false positives if algorithm didn't see extreme crash G and ML strongly says "shake" or "bump"
  const mlSuppressesFalsePositive =
    ml.available &&
    (ml.label === 'shake' || ml.label === 'bump') &&
    ml.confidence >= 0.85 &&
    (sensor?.accelMag ?? 0) < threshold * 1.4;

  // Stage 2b (if model-hgb.json is deployed): the trained crash classifier must agree, unless the impact is extreme.
  const hgb = hgbMax == null ? { available: false } : { available: true, maxProb: Number(hgbMax.toFixed(3)), threshold: getHgb()?.threshold ?? 0.5 };
  const hgbSuppresses = hgb.available && hgb.maxProb < hgb.threshold && (sensor?.accelMag ?? 0) < threshold * 1.6;
  const crashConfirmed = algorithm.triggered && !mlSuppressesFalsePositive && !hgbSuppresses;
  const hardBrakeConfirmed =
    !crashConfirmed &&
    (algorithm.verdict === 'HARD_BRAKE_CANDIDATE' || (ml.available && ml.label === 'hard_brake' && ml.confidence >= 0.8));

  return {
    order: ['algorithm', 'ml'],
    algorithm,
    ml,
    decision: crashConfirmed ? 'CRASH' : hardBrakeConfirmed ? 'HARD_BRAKE' : 'NORMAL',
    hgb,
    suppressedFalsePositive: algorithm.triggered && (mlSuppressesFalsePositive || hgbSuppresses),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Phase 2: HistGradientBoosting stage, resampling to the model's sample rate, and the 15 s "black box" recorder.
// ---------------------------------------------------------------------------------------------------------------
import * as HGB from './hgb';
let hgbModel = null;
export async function loadHgb(baseUrl = '') {
  try {
    const r = await fetch(`${baseUrl}/model-hgb.json`); if (!r.ok || !(r.headers.get('content-type') || '').includes('json')) return null;
    const m = await r.json(); const bad = HGB.unsupported(m); if (bad.length) { console.warn('HGB model unsupported features', bad); return null; }
    return (hgbModel = m);
  } catch { return null; }
}
export const getHgb = () => hgbModel;

// Zero-order-hold resampler: devicemotion fires at a device-dependent rate; the model was trained at a fixed rate.
export class Recorder {
  constructor(hz = 50, seconds = 20) { this.hz = hz; this.max = hz * seconds; this.step = 1000 / hz; this.next = 0; this.buf = []; this.speeds = []; this.t0 = 0; }
  setRate(hz) { if (hz && hz !== this.hz) { this.hz = hz; this.step = 1000 / hz; this.max = hz * 20; this.buf = []; this.next = 0; } }
  push(t, ax, ay, az, gx, gy, gz) {
    if (!this.next) { this.next = t; this.t0 = t; }
    if (t - this.next > 2000) { this.next = t; } // gap (tab was in background): do not back-fill
    let added = 0;
    while (this.next <= t) { this.buf.push({ax, ay, az, gx, gy, gz, t: this.next}); this.next += this.step; added++; }
    if (this.buf.length > this.max) this.buf.splice(0, this.buf.length - this.max);
    return added;
  }
  speed(t, kmh) { this.speeds.push([t, kmh]); if (this.speeds.length > 60) this.speeds.shift(); }
  // last `sec` seconds in the wire format the server expects (2-decimals to keep it small)
  snapshot(sec = 15) {
    const n = Math.min(this.buf.length, Math.round(sec * this.hz)), s = this.buf.slice(-n); if (n < 20) return null;
    const r = v => Math.round(v * 100) / 100, t0 = s[0].t, tEnd = s[n - 1].t;
    return {hz: this.hz, t0: Date.now() - (tEnd - t0), acc: s.map(x => [r(x.ax), r(x.ay), r(x.az)]), gyro: s.map(x => [r(x.gx), r(x.gy), r(x.gz)]),
      speeds: this.speeds.filter(p => p[0] >= t0).map(p => [Math.round((p[0] - t0) / 100) / 10, Math.round(p[1])])};
  }
  // HGB probability for the newest sample (null when no model / not enough history)
  score() {
    if (!hgbModel) return null; const need = HGB.needSamples(hgbModel); if (this.buf.length < need) return null;
    const S = this.buf.slice(-need).map(s => HGB.toModelUnits(s, hgbModel.units)), x = HGB.buildFeatures(hgbModel, S); return x ? HGB.proba(hgbModel, x) : null;
  }
}
