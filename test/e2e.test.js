// End-to-end: boots the real server in-process and drives it with socket clients (no mocks).
const path = require('path'), os = require('os'), fs = require('fs');
Object.assign(process.env, { DB_FILE: path.join(os.tmpdir(), 'ca-e2e-' + process.pid + '.json'), HGB_MODEL: path.join(__dirname, 'fixtures/model-hgb.test.json'), OSRM: '0',
  DRIVER_WAIT_MS: '300', AMBULANCE_SIM_SPEED: '400', NORESPONSE_MS: '600000', ADMIN_PASSWORD: 'adm-test-pw', SECRET: 'test-secret' });
try { fs.rmSync(process.env.DB_FILE); } catch {}
const test = require('node:test'), assert = require('node:assert'), { io: ioc } = require('socket.io-client');
const { srv, io } = require('../server'), { seed } = require('../seed'), { makeBlackbox } = require('../sim');
let base; const sock = []; const wait = (ms) => new Promise(r => setTimeout(r, ms));
const api = async (p, o = {}) => { const r = await fetch(base + p, { ...o, headers: { 'content-type': 'application/json', ...(o.headers || {}) }, body: o.body && JSON.stringify(o.body) }); return { status: r.status, body: await r.json().catch(() => ({})), r }; };
const connect = (auth) => new Promise(res => { const s = ioc(base, { auth, transports: ['websocket'], forceNew: true }); sock.push(s); s.on('connect', () => res(s)); });
const once = (s, ev, ms = 4000) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout waiting for ' + ev)), ms); s.once(ev, d => { clearTimeout(t); res(d); }); });
const device = async id => (await api('/api/device/register', { method: 'POST', body: { deviceId: id } })).body.token;
const ctx = {};

test.before(async () => { await seed(true); await new Promise(r => srv.listen(0, r)); base = 'http://127.0.0.1:' + srv.address().port; });
test.after(() => { sock.forEach(s => s.close()); io.close(); srv.close(); try { fs.rmSync(process.env.DB_FILE); } catch {} });

test('health reports the ML model and simulated SMS', async () => { const h = (await api('/api/health')).body; assert.strictEqual(h.model, true); assert.strictEqual(h.sms, 'simulated'); });

test('crash -> severity, trust, ranking, geohash fan-out, privacy', async () => {
  ctx.hosp = []; for (const n of [1, 2, 3]) { const l = (await api('/api/auth/login', { method: 'POST', body: { email: `h${n}@demo.hospital`, password: 'demo123' } })).body; const s = await connect({}); s.emit('hospital:join', { token: l.token }); await once(s, 'state'); ctx.hosp.push({ s, token: l.token, id: l.id }); }
  ctx.tokV = await device('dev-victim-01'); const tokN = await device('dev-near-0001'), tokF = await device('dev-far-00001');
  const put = await api('/api/users/dev-victim-01', { method: 'PUT', headers: { 'x-device-token': ctx.tokV }, body: { name: 'Test Victim', passengers: 2, blood: 'O+', contactName: 'Mum', contactPhone: '+919999900000', consent: true } }); assert.strictEqual(put.status, 200);
  assert.strictEqual((await api('/api/users/dev-victim-01', { headers: { 'x-device-token': tokN } })).status, 401, 'other device cannot read the profile');
  ctx.v = await connect({ token: ctx.tokV }); ctx.near = await connect({ token: tokN }); ctx.far = await connect({ token: tokF });
  const loc = { lat: 22.7196, lon: 75.8577 };
  ctx.v.emit('telemetry', { ...loc, speed: 60, deviceId: 'dev-victim-01', name: 'Test Victim' }); ctx.near.emit('telemetry', { lat: 22.7240, lon: 75.8600, name: 'Near' }); ctx.far.emit('telemetry', { lat: 28.6139, lon: 77.2090, name: 'Delhi' }); await wait(300);
  const nearGot = once(ctx.near, 'crash'), farGot = once(ctx.far, 'crash', 700).then(() => 'received', () => 'none'), hospGot = ctx.hosp.map(h => once(h.s, 'incident')), ack = once(ctx.v, 'incident_ack');
  ctx.v.emit('crash', { ...loc, acc: 6, g: 9.5 * 9.80665, rotRate: 120, deviceId: 'dev-victim-01', name: 'Test Victim', blackbox: makeBlackbox('Moderate', { hz: 50, seed: 11 }), ts: Date.now() });
  const a = await ack; ctx.inc = a.id;
  assert.strictEqual(a.severity.level, 'Moderate'); assert.strictEqual(a.trust, 'verified'); assert.ok(a.hospitals.length === 4 && a.hospitals.every(h => h.eta > 0));
  assert.strictEqual((await nearGot).severity, 'Moderate'); assert.strictEqual(await farGot, 'none', 'phone in another city is not alerted');
  const got = await Promise.race(hospGot); assert.ok(got.metrics.peakG > 8 && got.verify.verdict === 'CONFIRMED'); assert.deepStrictEqual(Object.keys(got.patient).sort(), ['blood', 'passengers'], 'alerted hospital sees no name/contact yet');
  ctx.inc_ = (await api('/api/admin/overview', { headers: { authorization: 'Bearer ' + (await api('/api/auth/login', { method: 'POST', body: { email: 'admin@crashalert.app', password: 'adm-test-pw' } })).body.token } })).body;
  ctx.admin = (await api('/api/auth/login', { method: 'POST', body: { email: 'admin@crashalert.app', password: 'adm-test-pw' } })).body.token;
  assert.ok(ctx.inc_.logs.some(l => l.type === 'SMS_SIMULATED'), 'emergency contact message recorded');
});

test('fusion: second phone and a CCTV event merge into the same incident', async () => {
  const before = (await api('/api/admin/overview', { headers: { authorization: 'Bearer ' + ctx.admin } })).body.incidents.length;
  const m = once(ctx.near, 'incident_ack'); ctx.near.emit('crash', { lat: 22.7197, lon: 75.8578, g: 120, deviceId: 'dev-near-0001', ts: Date.now() }); assert.strictEqual((await m).merged, true);
  const bad = await api('/api/ingest/event', { method: 'POST', headers: { 'x-api-key': 'nope' }, body: { source: 'cctv', lat: 22.7196, lon: 75.8577 } }); assert.strictEqual(bad.status, 401);
  const c = await api('/api/ingest/event', { method: 'POST', headers: { 'x-api-key': 'demo-ingest-key' }, body: { source: 'cctv', cameraId: 'CAM-12', confidence: 0.82, lat: 22.71965, lon: 75.85775 } });
  assert.strictEqual(c.body.incident, ctx.inc); assert.ok(c.body.sources >= 3 && c.body.confidence > 0.95, 'combined confidence ' + c.body.confidence);
  assert.strictEqual((await api('/api/admin/overview', { headers: { authorization: 'Bearer ' + ctx.admin } })).body.incidents.length, before, 'no duplicate incident');
});

test('dispatch -> live ambulance position -> on scene -> resolve -> report', async () => {
  const inc = (await api('/api/admin/overview', { headers: { authorization: 'Bearer ' + ctx.admin } })).body.incidents.find(i => i.id === ctx.inc);
  const responder = ctx.hosp.find(x => inc.hospitals.includes(x.id)); assert.ok(responder, 'an on-duty hospital was alerted: ' + inc.hospitals);
  const helpV = once(ctx.v, 'help'), pos = once(ctx.v, 'amb:pos', 6000), scene = new Promise(res => ctx.v.on('incident_update', u => u.status === 'on_scene' && res(u)));
  responder.s.emit('hospital:dispatch', { iid: ctx.inc, hid: responder.id }); const dr = await once(responder.s, 'dispatch_result'); assert.strictEqual(dr.ok, true);
  assert.strictEqual((await helpV).ambulance.plate.length > 3, true); const p = await pos; assert.strictEqual(p.src, 'sim'); assert.ok(p.eta >= 1);
  await Promise.race([scene, wait(9000).then(() => { throw new Error('ambulance never reached the scene'); })]);
  const link = await api(`/api/hospital/incidents/${ctx.inc}/driver-link`, { headers: { authorization: 'Bearer ' + responder.token } }); assert.ok(link.body.token);
  const dsock = await connect({}); dsock.emit('driver:join', { token: link.body.token }); assert.strictEqual((await once(dsock, 'driver:state')).id, ctx.inc);
  assert.strictEqual((await api(`/api/hospital/incidents/${ctx.inc}/resolve`, { method: 'POST', headers: { authorization: 'Bearer ' + responder.token }, body: { outcome: 'Treated' } })).status, 200);
  const rep = await fetch(`${base}/api/incidents/${ctx.inc}/report?token=${responder.token}`); const html = await rep.text(); assert.ok(rep.status === 200 && html.includes('Incident report') && html.includes('Test Victim') && html.includes('<svg'));
  const other = ctx.hosp.find(x => x !== responder && inc.hospitals.includes(x.id)); if (other) { const r2 = await (await fetch(`${base}/api/incidents/${ctx.inc}/report?token=${other.token}`)).text(); assert.ok(!r2.includes('Test Victim'), 'non-responding hospital report hides the name'); }
  assert.strictEqual((await fetch(`${base}/api/incidents/${ctx.inc}/report`)).status, 401);
});

test('analytics: hotspots, response times and the live false-alarm counter', async () => {
  ctx.v.emit('countdown_cancel'); await wait(150);
  const a = (await api('/api/admin/analytics', { headers: { authorization: 'Bearer ' + ctx.admin } })).body;
  assert.ok(a.hotspots.length > 3 && a.response.detectToDispatch.n > 10 && a.falseAlarm.cancelled >= 1 && a.severity.Minor > 0);
});

test('anti-spoofing: unregistered socket with an absurd claim is flagged suspect, not dropped', async () => {
  const s = await connect({}), ack = once(s, 'incident_ack'); s.emit('crash', { lat: 22.80, lon: 75.95, g: 5000, deviceId: 'forged', ts: Date.now() });
  const a = await ack; assert.strictEqual(a.trust, 'suspect');
});
test('rate limits: login brute force is throttled', async () => {
  let last; for (let i = 0; i < 12; i++) last = await api('/api/auth/login', { method: 'POST', body: { email: 'x@y.z', password: 'bad' } }); assert.strictEqual(last.status, 429);
});
