// Runtime for the exported HistGradientBoosting model (ml/export_hgb.py). Used by the server and (copy) the browser.
// Feature names supported: raw columns ('Acc X'..'gyro_z'), '<raw>_diff', acc_mag, gyro_mag, *_diff,
// and window features r{max|std|mean|pk}_{acc_mag|gyro_mag}_{W}  (pk = max |first difference| in the window).
const G = 9.80665;
const RAW = { 'Acc X': 'ax', 'Acc Y': 'ay', 'Acc Z': 'az', gyro_x: 'gx', gyro_y: 'gy', gyro_z: 'gz' };
const WIN = /^r(max|std|mean|pk)_(acc_mag|gyro_mag)_(\d+)$/;

function sigmoid(z) { return 1 / (1 + Math.exp(-z)); }
function predictRaw(model, x) {
  let s = model.baseline;
  for (const t of model.trees) {
    let n = 0;
    while (t.f[n] >= 0) {
      const v = x[t.f[n]];
      n = v !== v ? (t.m[n] ? t.l[n] : t.r[n]) : (v <= t.t[n] ? t.l[n] : t.r[n]);
    }
    s += t.v[n];
  }
  return s;
}
// x = raw feature vector; standardised here exactly like sklearn's StandardScaler.transform
const standardise = (model, x) => (model.mean ? x.map((v, i) => (v - model.mean[i]) / model.scale[i]) : x);
const proba = (model, x) => sigmoid(predictRaw(model, standardise(model, x)));

// browser units (m/s^2, deg/s) -> the units the model was trained in
function toModelUnits(s, units = {}) {
  const a = units.acc === 'g' ? 1 / G : 1, g = units.gyro === 'rad' ? Math.PI / 180 : 1;
  return { ax: s.ax * a, ay: s.ay * a, az: s.az * a, gx: s.gx * g, gy: s.gy * g, gz: s.gz * g };
}
const mag = (a, b, c) => Math.sqrt(a * a + b * b + c * c);
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
const std = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1)); };
const diffs = a => a.map((v, i) => (i ? v - a[i - 1] : 0));

function unsupported(model) {
  return model.features.filter(f => !(RAW[f] || /_diff$/.test(f) && (RAW[f.slice(0, -5)] || /^(acc|gyro)_mag$/.test(f.slice(0, -5))) || /^(acc|gyro)_mag$/.test(f) || WIN.test(f)));
}
function needSamples(model) {
  return 2 + Math.max(0, ...model.features.map(f => (WIN.exec(f) || [0, 0, 0, 0])[3] | 0));
}
// S: array of samples in MODEL units, oldest first. Returns the feature vector for the newest sample (or null).
function buildFeatures(model, S) {
  if (S.length < needSamples(model)) return null;
  const col = k => S.map(s => s[k]);
  const series = { acc_mag: S.map(s => mag(s.ax, s.ay, s.az)), gyro_mag: S.map(s => mag(s.gx, s.gy, s.gz)) };
  const last = a => a[a.length - 1];
  return model.features.map(f => {
    if (RAW[f]) return last(col(RAW[f]));
    if (series[f]) return last(series[f]);
    const d = /^(.*)_diff$/.exec(f);
    if (d) { const a = RAW[d[1]] ? col(RAW[d[1]]) : series[d[1]]; return a[a.length - 1] - a[a.length - 2]; }
    const w = WIN.exec(f), W = +w[3], a = series[w[2]];
    const tail = a.slice(-W);
    if (w[1] === 'max') return Math.max(...tail);
    if (w[1] === 'mean') return mean(tail);
    if (w[1] === 'std') return std(tail);
    return Math.max(...diffs(a).slice(-W).map(Math.abs)); // pk
  });
}
// Score every row of a raw recording (browser units). Returns [{i, p}] for rows that have enough history.
function scoreSeries(model, raw, step = 1) {
  const S = raw.map(s => toModelUnits(s, model.units)), need = needSamples(model), out = [];
  for (let i = need - 1; i < S.length; i += step) {
    const x = buildFeatures(model, S.slice(Math.max(0, i - need + 1), i + 1));
    if (x) out.push({ i, p: proba(model, x) });
  }
  return out;
}
module.exports = { G, sigmoid, predictRaw, proba, toModelUnits, buildFeatures, needSamples, unsupported, scoreSeries };
