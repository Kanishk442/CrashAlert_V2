const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const H = require('../hgb');
const model = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/model-hgb.test.json')));
const fx = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/parity.json')));

test('exported model uses only supported features', () => assert.deepStrictEqual(H.unsupported(model), []));
test('JS runtime matches sklearn predict_proba (synthetic fixture)', () => {
  // pandas rolling std/mean are incremental (~1e-13 drift); a feature sitting exactly on a split threshold
  // can then flip one split. So: >=99.5% of rows must agree to 1e-6 and no row may differ by more than 0.05.
  const got = new Map(H.scoreSeries(model, fx.raw).map(r => [r.i, r.p]));
  let worst = 0, n = 0, off = 0;
  for (const e of fx.expected) { if (!got.has(e.i)) continue; const d = Math.abs(got.get(e.i) - e.p); worst = Math.max(worst, d); if (d > 1e-6) off++; n++; }
  assert.ok(n > 600, 'compared ' + n + ' rows');
  assert.ok(off / n <= 0.005, off + ' of ' + n + ' rows differ by >1e-6');
  assert.ok(worst < 0.05, 'max abs diff ' + worst);
});
test('client copy of hgb.js is identical to the server copy', () => {
  const a = fs.readFileSync(path.join(__dirname, '../hgb.js'), 'utf8').replace(/module\.exports = .*;\n?$/, '');
  const b = fs.readFileSync(path.join(__dirname, '../client/src/hgb.js'), 'utf8').replace(/export \{.*\};\n?$/, '');
  assert.strictEqual(a, b);
});
