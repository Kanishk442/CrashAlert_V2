const fs = require('fs');
const path = require('path');

let model = null;
try {
  model = JSON.parse(fs.readFileSync(path.join(__dirname, 'public', 'model.json'), 'utf8'));
} catch (e) {
  console.warn('Could not preload public/model.json:', e.message);
}

function runAlgorithmStage({ accelMag = 0, linearPeak = 0, rotRate = 0, threshold = 25 } = {}) {
  const gForce = accelMag / 9.8;
  const highImpact = accelMag >= threshold || linearPeak >= threshold * 0.85;
  const rollWithImpact = rotRate >= 700 && accelMag >= threshold * 0.5;
  const hardBrakeSpike = linearPeak >= 7.5 && rotRate < 350;

  let verdict = 'NORMAL';
  const reasons = [];
  if (highImpact) {
    verdict = 'CRASH_CANDIDATE';
    reasons.push(`high_impact (${gForce.toFixed(2)}g)`);
  }
  if (rollWithImpact) {
    verdict = 'CRASH_CANDIDATE';
    reasons.push(`roll_plus_impact (${Math.round(rotRate)}°/s)`);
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

function runMlStage(features) {
  if (!model || !Array.isArray(features) || features.length !== model.mean.length) {
    return { stage: 2, name: 'mlp_classifier', available: false, label: 'unavailable', confidence: 0, probs: {} };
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
  model.classes.forEach((c, i) => { probs[c] = Number(p[i].toFixed(4)); });
  return {
    stage: 2,
    name: 'mlp_classifier',
    available: true,
    label: model.classes[topIdx],
    confidence: Number(p[topIdx].toFixed(4)),
    probs,
  };
}

function evaluateServerEvent(payload = {}) {
  const accelMag = Number(payload.g ?? payload.accelMag ?? 0);
  const linearPeak = Number(payload.decel ?? payload.linearPeak ?? Math.max(0, accelMag - 9.8));
  const rotRate = Number(payload.rotRate ?? 0);
  const threshold = Number(payload.threshold ?? 25);

  // Stage 1: Algorithm runs first
  const algorithm = runAlgorithmStage({ accelMag, linearPeak, rotRate, threshold });

  // Stage 2: ML model runs second
  const features = Array.isArray(payload.features) && payload.features.length === 7
    ? payload.features
    : [linearPeak, linearPeak * 0.45, linearPeak > 3 ? 0.4 : 0, Math.abs(payload.verticalPeak || 0), Math.abs(payload.verticalPeak || 0) * 0.3, 0.5, Number(payload.jerk || 0)];
  const ml = runMlStage(features);

  return {
    order: ['algorithm', 'ml'],
    algorithm,
    ml,
  };
}

module.exports = { runAlgorithmStage, runMlStage, evaluateServerEvent };
