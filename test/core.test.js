const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const S = require('../severity'), F = require('../fusion'), R = require('../ranking'), geo = require('../geo'), sec = require('../security'), { makeBlackbox } = require('../sim'), { analytics } = require('../analytics');
const model = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/model-hgb.test.json')));

test('severity separates simulated Minor / Moderate / Severe crashes', () => {
  const lv = l => S.estimate(S.analyseBlackbox(makeBlackbox(l, { seed: 3 }))).level;
  assert.deepStrictEqual(['Minor', 'Moderate', 'Severe'].map(lv), ['Minor', 'Moderate', 'Severe']);
});
test('black-box analysis finds the impact time and rollover', () => {
  const a = S.analyseBlackbox(makeBlackbox('Severe', { seed: 1 }));
  assert.ok(Math.abs(a.peakAt - 11) < 0.3); assert.strictEqual(a.rollover, true); assert.ok(a.preSpeed >= 80);
});
test('ML verification: crash recording confirmed, quiet recording not', () => {
  assert.strictEqual(S.verify(model, makeBlackbox('Severe', { seed: 2 })).verdict, 'CONFIRMED');
  const quiet = makeBlackbox('Minor', { seed: 2 }); quiet.acc = quiet.acc.map(() => [0, 0, 9.8]); quiet.gyro = quiet.gyro.map(() => [0, 0, 0]);
  assert.strictEqual(S.verify(model, quiet).verdict, 'NOT_CONFIRMED');
  assert.strictEqual(S.verify(null, quiet).verdict, 'NO_MODEL');
});
test('fusion merges nearby events inside the time window and raises confidence', () => {
  const inc = { id: 'I1', status: 'open', lat: 22.72, lon: 75.86, ts: 1000000, sources: [{ kind: 'v2v-verified' }] };
  assert.strictEqual(F.match([inc], { lat: 22.7205, lon: 75.8605, ts: 1000000 + 30000 }), inc);          // ~70 m, 30 s
  assert.strictEqual(F.match([inc], { lat: 22.74, lon: 75.86, ts: 1000000 + 30000 }), null);              // 2 km away
  assert.strictEqual(F.match([inc], { lat: 22.72, lon: 75.86, ts: 1000000 + 300000 }), null);             // 5 min later
  const one = F.confidence([{ kind: 'v2v-verified' }]), two = F.confidence([{ kind: 'v2v-verified' }, { kind: 'cctv', conf: .8 }]);
  assert.ok(two > one && two < 1);
});
test('ranking: ETA dominates for minor, capability dominates for severe', () => {
  const near = { id: 'a', spec: 'General Emergency', beds: 20, icu: 0, onDuty: true, freeAmb: 2 }, far = { id: 'b', spec: 'Level-I Trauma', beds: 60, icu: 10, onDuty: true, freeAmb: 2 };
  const e = [{ eta: 6, dist: 3000, via: 'road' }, { eta: 16, dist: 9000, via: 'road' }];
  assert.strictEqual(R.rank('Minor', [near, far], e)[0].h.id, 'a');
  assert.strictEqual(R.rank('Severe', [near, far], e)[0].h.id, 'b');
  const off = R.rank('Moderate', [{ ...near, onDuty: false }, far], e); assert.strictEqual(off[0].h.id, 'b');
});
test('ranking falls back to estimated ETA when routing is unavailable', async () => {
  process.env.OSRM = '0'; const r = await R.etas({ lat: 22.7, lon: 75.8 }, [{ id: 'x', lat: 22.72, lon: 75.8 }]);
  assert.strictEqual(r[0].via, 'estimate'); assert.ok(r[0].eta >= 3 && r[0].eta < 15); delete process.env.OSRM;
});
test('geohash rooms: neighbours cover the alert radius', () => {
  const a = { lat: 22.7196, lon: 75.8577 }, b = { lat: 22.7196 + 4800 / 111320, lon: 75.8577 }, c = { lat: 22.7196, lon: 75.8577 + 4800 / (111320 * Math.cos(22.7 * Math.PI / 180)) };
  const rooms = new Set(geo.neighbors(a.lat, a.lon, 5000));
  assert.ok(rooms.has(geo.encode(b.lat, b.lon)) && rooms.has(geo.encode(c.lat, c.lon)));
  assert.notStrictEqual(geo.encode(a.lat, a.lon), geo.encode(a.lat + 1, a.lon));
});
test('anti-spoofing: unregistered device with no telemetry scores low, genuine alert scores high', () => {
  const bb = S.analyseBlackbox(makeBlackbox('Severe', { seed: 5 })), v = S.verify(model, makeBlackbox('Severe', { seed: 5 }));
  const e = { g: 200, lat: 22.72, lon: 75.86 };
  const good = sec.trust({ authed: true, e, peer: { seen: Date.now(), lat: 22.72, lon: 75.86 }, bbAnalysis: bb, verify: v, deviceId: 'good' });
  const bad = sec.trust({ authed: false, e: { ...e, g: 900 }, peer: null, bbAnalysis: null, verify: { verdict: 'NO_DATA' }, deviceId: 'bad' });
  assert.strictEqual(good.label, 'verified'); assert.strictEqual(bad.label, 'suspect');
  assert.strictEqual(sec.trust({ authed: true, e, peer: { seen: Date.now(), lat: 22.72, lon: 75.86 }, bbAnalysis: bb, verify: v, deviceId: 'good' }).reasons.some(r => r.includes('repeat')), true);
});
test('rate limiter blocks the burst after the limit', () => {
  const k = 'tst:' + Math.random(); const r = Array.from({ length: 6 }, () => sec.hit(k, 5, 60000)); assert.deepStrictEqual(r, [true, true, true, true, true, false]);
});
test('analytics: response times, hotspots and false-alarm rate', () => {
  const inc = [{ ts: 0, dispatchedAt: 40000, onSceneAt: 340000, resolvedAt: 940000, lat: 22.72, lon: 75.86, severity: { level: 'Severe' }, status: 'resolved', trust: { label: 'verified' } },
    { ts: 5000, dispatchedAt: 65000, onSceneAt: 485000, lat: 22.7201, lon: 75.8601, severity: { level: 'Minor' }, status: 'dispatched' }];
  const a = analytics(inc, [{ type: 'COUNTDOWN_CANCELLED' }, { type: 'COUNTDOWN_CANCELLED' }]);
  assert.strictEqual(a.response.detectToDispatch.median, 50); assert.strictEqual(a.hotspots[0].count, 2); assert.strictEqual(a.falseAlarm.cancelled, 2);
  assert.strictEqual(a.falseAlarm.rate, 0.5);
});
