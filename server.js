// CrashAlert server - Phase 2. See README.md for the architecture overview.
const express = require('express'), http = require('http'), fs = require('fs'), path = require('path'), { Server } = require('socket.io');
const db = require('./db'), A = require('./auth'), { seed } = require('./seed'), { evaluateServerEvent } = require('./detector');
const HGBRT = require('./hgb'), S = require('./severity'), R = require('./ranking'), F = require('./fusion'), SEC = require('./security');
const geo = require('./geo'), N = require('./notify'), report = require('./report'), { analytics } = require('./analytics'), { makeBlackbox } = require('./sim');

const app = express(), srv = http.createServer(app);
const LOCAL = ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://localhost:5173', 'http://127.0.0.1:5173'];
const ORIGINS = process.env.CLIENT_ORIGIN ? process.env.CLIENT_ORIGIN.split(',') : LOCAL;
const io = new Server(srv, { cors: { origin: ORIGINS, methods: ['GET', 'POST', 'PUT', 'DELETE'] }, maxHttpBufferSize: 2e5 });
// Optional horizontal scaling: REDIS_URL + `npm i @socket.io/redis-adapter redis`
if (process.env.REDIS_URL) try {
  const { createAdapter } = require('@socket.io/redis-adapter'), { createClient } = require('redis');
  const pub = createClient({ url: process.env.REDIS_URL }), sub = pub.duplicate();
  Promise.all([pub.connect(), sub.connect()]).then(() => { io.adapter(createAdapter(pub, sub)); console.log('Socket.IO Redis adapter enabled'); }).catch(e => console.warn('Redis unavailable:', e.message));
} catch { console.warn('REDIS_URL set but @socket.io/redis-adapter / redis are not installed'); }

// ---------- ML model (exported from the notebook by ml/export_hgb.py) ----------
let HGB = null;
try {
  HGB = JSON.parse(fs.readFileSync(process.env.HGB_MODEL || path.join(__dirname, 'public', 'model-hgb.json'), 'utf8'));
  const bad = HGBRT.unsupported(HGB); if (bad.length) { console.warn('HGB model uses unsupported features, disabled:', bad); HGB = null; }
  else console.log(`HGB crash classifier loaded (${HGB.trees.length} trees, threshold ${HGB.threshold})`);
} catch { console.log('No public/model-hgb.json - server-side ML verification disabled (run ml/export_hgb.py)'); }

// ---------- middleware ----------
app.set('trust proxy', 1);
app.use(SEC.securityHeaders);
app.use((q, r, n) => { const o = q.headers.origin; if (o && ORIGINS.includes(o)) { r.setHeader('Access-Control-Allow-Origin', o); r.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Device-Token, X-Api-Key'); r.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS'); } if (q.method === 'OPTIONS') return r.sendStatus(204); n(); });
app.use(express.json({ limit: '300kb' }));
const DIST = __dirname + '/client/dist';
if (fs.existsSync(DIST)) {
  const TPL = fs.readFileSync(DIST + '/index.html', 'utf8'), T = { app: 'CrashAlert', hospital: 'CrashAlert Hospital', admin: 'CrashAlert Admin', driver: 'CrashAlert Ambulance' };
  const page = p => TPL.replace('manifest-app', 'manifest-' + (p === 'driver' ? 'hospital' : p)).replace(/icons\/app-/g, 'icons/' + (p === 'driver' ? 'hospital' : p) + '-').replace('content="CrashAlert"/>', 'content="' + T[p] + '"/>').replace('<title>CrashAlert</title>', '<title>' + T[p] + '</title>');
  app.get('/sw.js', (q, r) => { r.set('Cache-Control', 'no-cache'); r.sendFile(DIST + '/sw.js'); });
  app.get('/', (q, r) => r.type('html').send(page('app')));
  for (const p of ['app', 'hospital', 'admin', 'driver']) app.get(['/' + p, '/' + p + '/*'], (q, r) => r.type('html').send(page(p)));
  app.use(express.static(DIST, { index: false }));
} else app.get('/', (q, r) => r.sendFile(__dirname + '/public/crash.html'));
app.use(express.static('public'));

// ---------- helpers ----------
const H = () => db('hospitals'), AM = () => db('ambulances'), US = () => db('users'), IN = () => db('incidents'), LG = () => db('logs'), TR = () => db('treated'), BB = () => db('blackbox');
const peers = {}, RADIUS = +process.env.RADIUS || 5000, NORESP = +process.env.NORESPONSE_MS || 45000, DEMO = process.env.DEMO_MODE !== '0';
const DRIVER_WAIT = +process.env.DRIVER_WAIT_MS || 12000, SIM_SPEED = +process.env.AMBULANCE_SIM_SPEED || 3, SIM_ON = process.env.SIMULATE_AMBULANCE !== '0';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@crashalert.app', ADMIN_PW = process.env.ADMIN_PASSWORD || 'admin123', INGEST_KEY = process.env.INGEST_KEY || 'demo-ingest-key';
const ok = p => p && typeof p.lat === 'number' && typeof p.lon === 'number' && (p.lat || p.lon);
const hav = R.hav, uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), pubH = h => { const { pw, ...r } = h; return r; };
const num = (v, d = 0, lo = -1e13, hi = 1e13) => { v = Number(v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
const onDuty = async id => (await io.in('hosp:' + id).fetchSockets()).length > 0;
const badge = n => n >= 25 ? 'Platinum' : n >= 10 ? 'Gold' : n >= 5 ? 'Silver' : n >= 1 ? 'Bronze' : 'New';
const wrap = f => (q, r) => f(q, r).catch(e => { console.error(e); r.status(500).json({ error: 'server error' }); });
const need = (...roles) => (q, r, n) => { const t = A.check((q.headers.authorization || '').replace('Bearer ', '')); if (!t || !roles.includes(t.role)) return r.status(401).json({ error: 'unauthorized' }); q.auth = t; n(); };
async function logEv(type, msg, x = {}) { const l = { id: uid('L'), ts: Date.now(), type, msg, ...x }; await LG().insert(l); io.to('admin').emit('log', l); }
const newAmb = (hid, a) => ({ id: uid('A'), hospitalId: hid, plate: String(a.plate).toUpperCase(), driver: a.driver, driverPhone: a.driverPhone || '', type: a.type || 'BLS', status: 'available' });
// what a given hospital may see: full occupant details only after it is the responding hospital
function forHospital(i, h) {
  const d = ok(i) && ok(h) ? hav(i, h) : null, p = i.patient || {}, mine = i.byId === h.id;
  const { ranking, ...rest } = i;
  return { ...rest, patient: mine ? p : { blood: p.blood || '', passengers: p.passengers || 1 }, hdist: d, eta: (ranking || []).find(r => r.id === h.id)?.eta ?? (d == null ? null : Math.round(d / 1000 / 40 * 60 + 2)), rank: (ranking || []).findIndex(r => r.id === h.id) + 1 || null };
}
const cells = new Map(); // room -> Set(socket ids), local to this node
function setCell(s, room) { if (s.data.cell && cells.has(s.data.cell)) cells.get(s.data.cell).delete(s.id); if (s.data.cell) s.leave(s.data.cell); s.join(room); s.data.cell = room; if (!cells.has(room)) cells.set(room, new Set()); cells.get(room).add(s.id); }
// One lookup of the surrounding geohash cells, then an exact distance filter (single node) - or a plain room broadcast when
// running several nodes behind the Redis adapter (peers are node-local there; clients then filter by distance themselves).
function alertNearby(origin, ev, payload, exceptId) {
  if (process.env.REDIS_URL || !ok(origin)) { let b = io.to(nearbyRooms(origin)); if (exceptId) b = b.except(exceptId); return b.emit(ev, payload); }
  const ids = new Set(); for (const r of nearbyRooms(origin)) for (const id of cells.get(r) || []) ids.add(id);
  for (const id of ids) { if (id === exceptId) continue; const p = peers[id], d = ok(p) ? hav(origin, p) : null; if (d === null || d <= RADIUS) io.to(id).emit(ev, d == null ? payload : { ...payload, dist: Math.round(d) }); }
}
const nearbyRooms = (p, r = RADIUS) => ok(p) ? [...geo.neighbors(p.lat, p.lon, r).map(c => 'gh:' + c), 'gh:?'] : ['gh:?'];
const cellOf = p => ok(p) ? 'gh:' + geo.encode(p.lat, p.lon) : 'gh:?';
async function tl(inc, key, text, set = {}) { inc.timeline = [...(inc.timeline || []), { ts: Date.now(), key, text }]; await IN().update({ id: inc.id }, { timeline: inc.timeline, ...set }); Object.assign(inc, set); }
function emitInc(inc, ev, payload) {
  io.to([...inc.hospitals.map(id => 'hosp:' + id), 'admin', 'inc:' + inc.id]).emit(ev, payload);
}
async function emitIncHospitals(inc, ev) { for (const id of inc.hospitals) { const h = await H().findOne({ id }); if (h) io.to('hosp:' + id).emit(ev, forHospital(inc, h)); } }

// ---------- hospitals (registration, login) ----------
async function createHospital(b, skip) {
  const e = [], am = b.ambulances || [];
  if (!b.name) e.push('Hospital name is required'); if (!/^\S+@\S+$/.test(b.email || '')) e.push('A valid email is required'); if ((b.password || '').length < 6) e.push('Password must be at least 6 characters');
  if (b.email && await H().findOne({ email: b.email.toLowerCase() })) e.push('This email is already registered');
  if (!skip) { if (!(+b.beds >= 10)) e.push('Minimum 10 beds required'); if (!b.hasER) e.push('A functional emergency room is required'); if (am.length < 2 || am.length > 4) e.push('Register 2 to 4 ambulances'); }
  am.forEach((a, i) => { if (!a.plate || !a.driver) e.push(`Ambulance ${i + 1}: number plate and driver name required`); });
  if (e.length) return { errors: e };
  const h = { id: uid('H'), name: b.name, email: b.email.toLowerCase(), pw: A.hash(b.password), lat: +b.lat || 0, lon: +b.lon || 0, spec: b.spec || 'General Emergency', beds: +b.beds || 0, icu: Math.max(0, +b.icu || 0), hasER: !!b.hasER, phone: b.phone || '', address: b.address || '', status: 'active', createdAt: Date.now() };
  await H().insert(h); for (const a of am) await AM().insert(newAmb(h.id, a));
  await logEv('HOSPITAL_REGISTERED', `${h.name} registered (${h.beds} beds, ${am.length} ambulances)`); return { hospital: pubH(h) };
}
app.post('/api/hospitals/register', SEC.http('reg', 5, 600000), wrap(async (q, r) => { const x = await createHospital(q.body); r.status(x.errors ? 400 : 200).json(x); }));
app.get('/api/hospitals', wrap(async (q, r) => { const hs = await H().find({ status: 'active' }), ams = await AM().find({ status: 'available' }); r.json(hs.map(h => ({ ...pubH(h), ambulances: ams.filter(a => a.hospitalId === h.id).length }))); }));
app.post('/api/auth/login', SEC.http('login', 10, 60000), wrap(async (q, r) => {
  const { email = '', password = '' } = q.body;
  if (email === ADMIN_EMAIL && password === ADMIN_PW) return r.json({ token: A.sign({ role: 'admin', id: 'admin' }), role: 'admin', name: 'Administrator' });
  const h = await H().findOne({ email: String(email).toLowerCase() }); if (!h || !A.verify(String(password), h.pw)) return r.status(401).json({ error: 'Invalid email or password' });
  r.json({ token: A.sign({ role: 'hospital', id: h.id }), role: 'hospital', id: h.id, name: h.name });
}));
app.get('/api/health', (q, r) => r.json({ ok: true, db: process.env.MONGODB_URI ? 'mongodb' : 'memory', model: !!HGB, sms: N.live ? 'twilio' : 'simulated', routing: process.env.OSRM === '0' ? 'estimate' : 'osrm', clients: io.engine.clientsCount }));

// ---------- hospital portal ----------
app.get('/api/hospital/me', need('hospital'), wrap(async (q, r) => {
  const h = await H().findOne({ id: q.auth.id }); if (!h) return r.status(401).json({ error: 'unauthorized' });
  const tr = await TR().find({ hospitalId: h.id }, { sort: ['ts', -1] }), n = tr.length, next = [1, 5, 10, 25].find(t => t > n);
  r.json({ hospital: pubH(h), ambulances: await AM().find({ hospitalId: h.id }), treated: tr.slice(0, 50),
    incidents: (await IN().find({}, { sort: ['ts', -1], limit: 200 })).filter(i => i.hospitals.includes(h.id)).slice(0, 30).map(i => forHospital(i, h)),
    stats: { treated: n, responded: await IN().count({ byId: h.id }), badge: badge(n), nextBadgeAt: next || null } });
}));
app.post('/api/hospital/ambulances', need('hospital'), wrap(async (q, r) => { const a = q.body; if (!a.plate || !a.driver) return r.status(400).json({ error: 'Plate and driver required' }); const x = newAmb(q.auth.id, a); await AM().insert(x); r.json(x); }));
app.delete('/api/hospital/ambulances/:id', need('hospital'), wrap(async (q, r) => { const a = await AM().findOne({ id: q.params.id, hospitalId: q.auth.id }); if (!a || a.status !== 'available') return r.status(400).json({ error: 'Only available ambulances can be removed' }); await AM().remove({ id: a.id }); r.json({ ok: true }); }));
app.put('/api/hospital/profile', need('hospital'), wrap(async (q, r) => { const b = q.body; await H().update({ id: q.auth.id }, { beds: Math.max(0, +b.beds || 0), icu: Math.max(0, +b.icu || 0), spec: b.spec || 'General Emergency' }); r.json({ ok: true }); }));
app.post('/api/hospital/incidents/:id/resolve', need('hospital'), wrap(async (q, r) => {
  const i = await IN().findOne({ id: q.params.id });
  if (!i || i.byId !== q.auth.id || !['dispatched', 'on_scene'].includes(i.status)) return r.status(400).json({ error: 'Not your active incident' });
  stopSim(i.id); await IN().update({ id: i.id }, { status: 'resolved', resolvedAt: Date.now() }); i.status = 'resolved'; await tl(i, 'resolved', `${i.by} completed the response - patient handed over`);
  await AM().update({ id: i.ambulanceId }, { status: 'available' });
  const p = i.patient || {}; await TR().insert({ id: uid('T'), hospitalId: i.byId, incidentId: i.id, ts: Date.now(), patient: { name: p.name || 'Unknown', blood: p.blood || '?', passengers: p.passengers || 1 }, outcome: String(q.body.outcome || 'Treated & admitted').slice(0, 80) });
  emitInc(i, 'incident_update', { id: i.id, status: 'resolved', by: i.by }); await logEv('RESOLVED', `${i.by} completed ${i.id} - patient treated, ambulance back in service`, { iid: i.id }); r.json({ ok: true });
}));
app.get('/api/hospital/incidents/:id/driver-link', need('hospital'), wrap(async (q, r) => {
  const i = await IN().findOne({ id: q.params.id }); if (!i || i.byId !== q.auth.id || !['dispatched', 'on_scene'].includes(i.status)) return r.status(400).json({ error: 'No active dispatch for this incident' });
  r.json({ token: A.sign({ role: 'driver', iid: i.id, ambId: i.ambulanceId, hid: i.byId }, 8 * 3600e3) });
}));

// ---------- admin ----------
app.get('/api/admin/overview', need('admin'), wrap(async (q, r) => {
  const hs = await H().find({}), ams = await AM().find({}), duty = await Promise.all(hs.map(h => onDuty(h.id)));
  r.json({ hospitals: hs.map((h, k) => ({ ...pubH(h), onDuty: duty[k], ambulances: ams.filter(a => a.hospitalId === h.id) })),
    phones: Object.values(peers).filter(p => p.deviceId || p.name).map(p => ({ deviceId: p.deviceId, name: p.pname || p.name, lat: p.lat, lon: p.lon, speed: p.speed, lastSeen: p.seen })),
    incidents: await IN().find({}, { sort: ['ts', -1], limit: 50 }), logs: await LG().find({}, { sort: ['ts', -1], limit: 150 }), amb: Object.values(ambPos), server: { clients: io.engine.clientsCount, model: !!HGB, sms: N.live ? 'twilio' : 'simulated' } });
}));
app.get('/api/admin/analytics', need('admin'), wrap(async (q, r) => r.json(analytics(await IN().find({}, { sort: ['ts', -1], limit: 2000 }), await LG().find({ type: 'COUNTDOWN_CANCELLED' }, { limit: 5000 })))));
app.post('/api/admin/hospitals', need('admin'), wrap(async (q, r) => { const x = await createHospital(q.body, true); r.status(x.errors ? 400 : 200).json(x); }));
app.delete('/api/admin/hospitals/:id', need('admin'), wrap(async (q, r) => { await H().remove({ id: q.params.id }); await AM().remove({ hospitalId: q.params.id }); r.json({ ok: true }); }));
app.post('/api/admin/reseed', need('admin'), wrap(async (q, r) => { await seed(true); r.json({ ok: true }); }));
app.post('/api/admin/simulate', need('admin'), wrap(async (q, r) => {
  const b = q.body, level = ['Minor', 'Moderate', 'Severe'].includes(b.level) ? b.level : 'Moderate', lat = num(b.lat, 22.7196, -90, 90), lon = num(b.lon, 75.8577, -180, 180);
  const inc = await declareCrash({ s: null, simulated: true, e: { lat, lon, acc: 8, g: { Minor: 4.6, Moderate: 9.5, Severe: 21 }[level] * 9.80665, deviceId: 'demo-device-1', name: 'Simulated driver', blackbox: makeBlackbox(level, { hz: HGB ? HGB.hz : 50 }), ts: Date.now() } });
  r.json({ id: inc && inc.id });
}));

// ---------- mobile users: device token, profile, consent, erasure ----------
app.post('/api/device/register', SEC.http('dev', 30, 60000), wrap(async (q, r) => { const id = String(q.body.deviceId || '').slice(0, 40); if (!/^[\w-]{6,40}$/.test(id)) return r.status(400).json({ error: 'bad device id' }); r.json({ token: A.sign({ role: 'device', id }, 30 * 864e5) }); }));
const ownDevice = (q, r, n) => { const t = A.check(q.headers['x-device-token'] || ''); if (!t || t.role !== 'device' || t.id !== q.params.id) return r.status(401).json({ error: 'unauthorized' }); n(); };
app.put('/api/users/:id', SEC.http('prof', 20, 60000), ownDevice, wrap(async (q, r) => {
  const b = q.body, old = await US().findOne({ deviceId: q.params.id });
  const u = { deviceId: q.params.id, name: String(b.name || '').slice(0, 60), passengers: Math.max(1, Math.min(10, +b.passengers || 1)), blood: String(b.blood || '').slice(0, 8), contactName: String(b.contactName || '').slice(0, 60), contactPhone: String(b.contactPhone || '').slice(0, 20), consentAt: b.consent ? (old && old.consentAt) || Date.now() : (old && old.consentAt) || null, updatedAt: Date.now() };
  if (old) await US().update({ deviceId: u.deviceId }, u); else await US().insert(u); r.json(u);
}));
app.get('/api/users/:id', ownDevice, wrap(async (q, r) => r.json(await US().findOne({ deviceId: q.params.id }) || {})));
app.delete('/api/users/:id', ownDevice, wrap(async (q, r) => { await US().remove({ deviceId: q.params.id }); await logEv('USER_ERASED', 'A user erased their profile'); r.json({ ok: true }); }));
app.get('/api/events', wrap(async (q, r) => r.json((await LG().find({}, { sort: ['ts', -1], limit: 100 })).map(({ lat, lon, ...x }) => x))));

// ---------- hospital selection ----------
async function pickHospitals(inc, exclude = [], k = 4) {
  const v = ok(inc), all = await H().find({ status: 'active' });
  let hs = await Promise.all(all.filter(h => !exclude.includes(h.id)).map(async h => ({ ...h, onDuty: await onDuty(h.id), freeAmb: await AM().count({ hospitalId: h.id, status: 'available' }) })));
  if (v && DEMO) for (const h of hs) if (h.onDuty && (!ok(h) || hav(inc, h) > 40000)) { // demo: bring an on-duty hospital near the accident so it works anywhere
    const a = Math.random() * 6.28, d = 1500 + Math.random() * 4000; h.lat = inc.lat + Math.cos(a) * d / 111320; h.lon = inc.lon + Math.sin(a) * d / (111320 * Math.cos(inc.lat * Math.PI / 180)); await H().update({ id: h.id }, { lat: h.lat, lon: h.lon }); }
  if (v) hs.sort((a, b) => hav(inc, a) - hav(inc, b));
  // candidates: every on-duty hospital (they can respond live) first, then the nearest others - capped at 8 for the routing call
  hs = [...hs.filter(h => h.onDuty).slice(0, 6), ...hs.filter(h => !h.onDuty)].slice(0, 8);
  const e = v ? await R.etas(inc, hs.map(h => ok(h) ? h : { ...h, lat: inc.lat + .5, lon: inc.lon + .5 })) : hs.map(() => ({ eta: 20, dist: null, via: 'unknown' }));
  return R.rank(inc.severity ? inc.severity.level : 'Moderate', hs, e).slice(0, k).map(x => ({ id: x.h.id, name: x.h.name, spec: x.h.spec, score: x.score, eta: x.eta, dist: x.dist, via: x.via, onDuty: x.h.onDuty, parts: x.parts }));
}
async function escalate(id) {
  const i = await IN().findOne({ id }); if (!i || i.status !== 'open') return;
  await logEv('NO_RESPONSE', `No hospital responded to ${id} within ${NORESP / 1000}s - escalating to next best`, { iid: id });
  const more = await pickHospitals(i, i.hospitals); if (!more.length) return;
  i.hospitals = [...i.hospitals, ...more.map(m => m.id)]; i.ranking = [...(i.ranking || []), ...more];
  await tl(i, 'escalated', `Escalated to ${more.map(m => m.name).join(', ')}`, { hospitals: i.hospitals, ranking: i.ranking });
  for (const m of more) { const h = await H().findOne({ id: m.id }); io.to('hosp:' + m.id).emit('incident', forHospital(i, h)); }
  io.to('admin').emit('incident_update', { id, status: 'open', escalated: true }); setTimeout(() => escalate(id), NORESP).unref();
}

// ---------- ambulance tracking (real driver GPS, or a simulator for demos) ----------
const ambPos = {}, sims = {};
function stopSim(iid) { if (sims[iid]) { clearInterval(sims[iid].timer); delete sims[iid]; } }
function pushPos(inc, p) {
  const eta = Math.max(1, Math.round(p.remaining / 1000 / Math.max(25, p.speed || 40) * 60)), pl = { iid: inc.id, ...p, eta, ts: Date.now(), status: inc.status };
  ambPos[inc.id] = pl; emitInc(inc, 'amb:pos', pl);
}
async function markOnScene(inc) {
  if (inc.status !== 'dispatched') return;
  inc.status = 'on_scene'; await tl(inc, 'on_scene', `Ambulance ${inc.ambulance.plate} reached the scene`, { status: 'on_scene', onSceneAt: Date.now() });
  emitInc(inc, 'incident_update', { id: inc.id, status: 'on_scene', by: inc.by }); alertNearby(inc, 'help_update', { iid: inc.id, status: 'on_scene' });
  await logEv('ON_SCENE', `${inc.by}: ambulance ${inc.ambulance.plate} reached ${inc.id}`, { iid: inc.id });
}
async function startSim(inc, h) {
  if (!SIM_ON || sims[inc.id] || !ok(inc) || !ok(h)) return;
  const { pts, via } = await R.route(h, inc); if (sims[inc.id]) return;
  const seg = []; let total = 0; for (let k = 1; k < pts.length; k++) { const d = hav({ lat: pts[k - 1][0], lon: pts[k - 1][1] }, { lat: pts[k][0], lon: pts[k][1] }); seg.push(d); total += d; }
  const st = { pts, seg, total, done: 0, timer: null, via }; sims[inc.id] = st;
  st.timer = setInterval(async () => {
    st.done = Math.min(st.total, st.done + 11.1 * SIM_SPEED); let rem = st.done, k = 0; while (k < seg.length - 1 && rem > seg[k]) { rem -= seg[k]; k++; }
    const f = seg[k] ? Math.min(1, rem / seg[k]) : 1, a = pts[k], b = pts[k + 1] || pts[k], lat = a[0] + (b[0] - a[0]) * f, lon = a[1] + (b[1] - a[1]) * f;
    const cur = await IN().findOne({ id: inc.id }); if (!cur || !['dispatched', 'on_scene'].includes(cur.status)) return stopSim(inc.id);
    pushPos(cur, { lat, lon, heading: (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI + 360) % 360, speed: 40, remaining: st.total - st.done, src: 'sim' });
    if (st.total - st.done < 40) { stopSim(inc.id); markOnScene(cur); }
  }, 1000); st.timer.unref();
}

// ---------- incident creation (phones, admin simulation, CCTV / IoT ingest all end up here) ----------
function cleanBlackbox(b) {
  if (!b || !Array.isArray(b.acc) || b.acc.length < 20 || b.acc.length > 2000 || !(b.hz >= 10 && b.hz <= 200)) return null;
  const v3 = a => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite);
  if (!b.acc.every(v3)) return null; const gyro = Array.isArray(b.gyro) && b.gyro.length === b.acc.length && b.gyro.every(v3) ? b.gyro : null;
  return { hz: +b.hz, t0: num(b.t0), acc: b.acc, gyro, speeds: (Array.isArray(b.speeds) ? b.speeds : []).filter(s => Array.isArray(s) && Number.isFinite(s[0]) && Number.isFinite(s[1])).slice(0, 100) };
}
async function declareCrash({ s, e, simulated = false, source = null }) {
  const now = Date.now(), peer = s ? peers[s.id] : null, authed = !!(s && s.data.auth && s.data.auth.role === 'device');
  const c = { lat: num(e.lat, 0, -90, 90), lon: num(e.lon, 0, -180, 180), acc: num(e.acc, 0, 0, 1e5), g: num(e.g, 0, 0, 2000), rotRate: num(e.rotRate, 0, 0, 1e5), ts: Math.min(now, num(e.ts, now)), deviceId: String(e.deviceId || '').slice(0, 40), name: String(e.name || 'Unknown').slice(0, 60) };
  const bb = cleanBlackbox(e.blackbox), analysis = S.analyseBlackbox(bb), verify = S.verify(HGB, bb);
  const user = c.deviceId ? await US().findOne({ deviceId: c.deviceId }) : null;
  const trust = source ? { score: 0.7, label: 'plausible', reasons: ['Reported by ' + source.kind + ' source'] } : SEC.trust({ authed, simulated, e: c, peer, bbAnalysis: analysis, verify, deviceId: c.deviceId || (s && s.id) });
  const src = source || { kind: verify.verdict === 'CONFIRMED' ? 'v2v-verified' : 'v2v', ref: c.deviceId || (s && s.id), ts: now, trust: trust.label };
  // 1) fusion: is this the same crash we already know about?
  const open = await IN().find({}, { sort: ['ts', -1], limit: 50 }), m = F.match(open, c);
  if (m) {
    if (F.isNew(m, src)) {
      m.sources = [...(m.sources || []), src]; const conf = F.confidence(m.sources);
      await tl(m, 'fused', `Corroborated by ${src.kind} report (${Math.round(conf * 100)}% combined confidence)`, { sources: m.sources, confidence: conf });
      await emitIncHospitals(m, 'incident_update_full'); io.to('admin').emit('incident_update', { id: m.id, confidence: conf, sources: m.sources });
      await logEv('FUSED', `${src.kind} event merged into ${m.id} (${m.sources.length} sources, ${Math.round(conf * 100)}% confidence)`, { iid: m.id });
    }
    if (s) { s.join('inc:' + m.id); s.emit('incident_ack', { id: m.id, merged: true, severity: m.severity, hospitals: (m.ranking || []).map(r => ({ name: r.name, dist: r.dist, eta: r.eta })) }); }
    return m;
  }
  // 2) new incident
  const sev = analysis || !source ? S.estimate(analysis, { g: c.g, rotRate: c.rotRate }) : { level: source.severity || 'Moderate', score: null, factors: ['severity not reported by ' + source.kind], basis: 'source' };
  const pipeline = e.pipeline || (source ? null : evaluateServerEvent(e));
  const inc = { id: uid('INC-'), sid: s ? s.id : null, deviceId: c.deviceId, name: (user && user.name) || c.name, lat: c.lat, lon: c.lon, acc: c.acc, g: c.g, ts: c.ts, status: 'open', by: null, byId: null,
    sources: [src], confidence: F.confidence([src]), trust, severity: sev, verify, metrics: analysis, pipeline, hasBlackbox: !!bb, simulated, timeline: [],
    patient: user ? { name: user.name, passengers: user.passengers, blood: user.blood, contactName: user.contactName, contactPhone: user.contactPhone } : { name: c.name, passengers: 1, blood: '', contactPhone: '' } };
  const near = await pickHospitals(inc); inc.hospitals = near.map(x => x.id); inc.ranking = near;
  inc.timeline = [{ ts: c.ts, key: 'detected', text: `Impact detected${analysis ? ` (${analysis.peakG} g, delta-V ${analysis.dv} m/s)` : ''}` }, { ts: Date.now(), key: 'alerted', text: `Alert sent to ${near.map(x => x.name).join(', ')}` }];
  await IN().insert(inc); if (bb) await BB().insert({ iid: inc.id, ...bb, summary: analysis });
  // nearby phones: one emit to the surrounding geohash cells (clients compute their own distance)
  alertNearby(inc, 'crash', { id: inc.id, lat: inc.lat, lon: inc.lon, acc: inc.acc, g: inc.g, name: 'Another driver', ts: inc.ts, severity: sev.level, trust: trust.label, cid: s ? s.id : null }, s && s.id);
  for (const x of near) { const h = await H().findOne({ id: x.id }); io.to('hosp:' + x.id).emit('incident', forHospital(inc, h)); }
  io.to('admin').emit('incident', { ...inc, patient: inc.patient });
  if (s) { s.join('inc:' + inc.id); s.emit('incident_ack', { id: inc.id, severity: sev, trust: trust.label, hospitals: near.map(x => ({ name: x.name, dist: x.dist, eta: x.eta })) }); }
  const pipeSummary = pipeline ? ` [Algo=${pipeline.algorithm?.verdict || 'N/A'} -> ML=${pipeline.ml?.label || 'N/A'}]` : '';
  await logEv('ACCIDENT', `Accident ${inc.id}: ${inc.name} - ${sev.level}${analysis ? `, ${analysis.peakG} g` : ''}, trust ${trust.label}${pipeSummary} - ${near.map(x => x.name).join(', ')} alerted`, { iid: inc.id, lat: inc.lat, lon: inc.lon, severity: sev.level });
  if (verify.verdict !== 'NO_MODEL') await logEv('ML_VERIFY', `${inc.id}: server-side HGB check ${verify.verdict}${verify.maxProb != null ? ` (p=${verify.maxProb}, threshold ${verify.threshold})` : ''}`, { iid: inc.id });
  N.contact(inc, user && user.contactPhone).then(x => { if (x.sent || x.simulated || x.error) logEv(x.sent ? 'SMS_SENT' : x.simulated ? 'SMS_SIMULATED' : 'SMS_FAILED', `Emergency contact ${x.to}: ${x.body}`, { iid: inc.id }); });
  setTimeout(() => escalate(inc.id), NORESP).unref();
  return inc;
}

// ---------- realtime ----------
io.use((s, next) => { s.data.auth = A.check((s.handshake.auth && s.handshake.auth.token) || '') || null; next(); });
const sl = (s, k, max, ms) => SEC.hit(k + ':' + s.id, max, ms);
io.on('connection', s => {
  s.on('telemetry', async t => {
    if (!sl(s, 'tel', 40, 60000) || !t) return; const p = peers[s.id], n = { ...p, lat: num(t.lat, 0, -90, 90), lon: num(t.lon, 0, -180, 180), speed: num(t.speed, 0, 0, 500), heading: Number.isFinite(t.heading) ? t.heading : null, acc: num(t.acc), name: String(t.name || '').slice(0, 60), deviceId: s.data.auth && s.data.auth.role === 'device' ? s.data.auth.id : String(t.deviceId || '').slice(0, 40), id: s.id, seen: Date.now() };
    peers[s.id] = n; const room = cellOf(n); if (s.data.cell !== room) setCell(s, room);
    if (n.deviceId && !n.looked) { n.looked = 1; const u = await US().findOne({ deviceId: n.deviceId }); if (u) n.pname = u.name; }
    if (!p) logEv('PHONE_CONNECTED', `${n.name || 'Phone'} connected`);
  });
  s.on('brake', e => {
    if (!sl(s, 'brake', 6, 30000) || !e || !(s.data.auth && s.data.auth.role === 'device')) return;
    const p = { lat: num(e.lat, 0, -90, 90), lon: num(e.lon, 0, -180, 180) };
    alertNearby(p, 'alert', { lat: p.lat, lon: p.lon, decel: num(e.decel), name: 'Another driver', ts: Date.now() }, s.id);
  });
  s.on('crash', async e => {
    if (!e || !sl(s, 'crash', 3, 60000)) return s.emit('error_msg', 'Too many alerts - slow down');
    try { await declareCrash({ s, e }); } catch (x) { console.error('crash handler', x); s.emit('error_msg', 'Server could not process the alert - call 112'); }
  });
  s.on('countdown_cancel', () => { if (sl(s, 'cancel', 10, 60000)) logEv('COUNTDOWN_CANCELLED', 'Driver cancelled a crash countdown (false alarm)'); });
  s.on('inc:watch', async id => { const i = await IN().findOne({ id: String(id) }); if (i && i.sid === s.id) { s.join('inc:' + i.id); if (ambPos[i.id]) s.emit('amb:pos', ambPos[i.id]); } });
  s.on('hospital:join', async ({ hid, token } = {}) => {
    const t = token && A.check(token), id = t && t.role === 'hospital' ? t.id : null, h = id && await H().findOne({ id }); if (!h) return;
    s.hid = h.id; s.join('hosp:' + h.id); const amb = await AM().count({ hospitalId: h.id, status: 'available' }), list = await IN().find({}, { sort: ['ts', -1], limit: 200 });
    s.emit('state', { hospital: { ...pubH(h), ambulances: amb }, incidents: list.filter(i => i.hospitals.includes(h.id)).map(i => forHospital(i, h)), amb: Object.values(ambPos) }); logEv('HOSPITAL_ONDUTY', `${h.name} went on duty`);
  });
  s.on('hospital:dispatch', async ({ iid, hid } = {}) => {
    if (s.hid !== hid || !sl(s, 'disp', 20, 60000)) return; const i = await IN().findOne({ id: iid }), h = await H().findOne({ id: hid }); if (!i || !h) return;
    if (i.status !== 'open') return s.emit('dispatch_result', { ok: false, msg: 'Already handled by ' + i.by });
    const am = await AM().findOne({ hospitalId: hid, status: 'available' }); if (!am) return s.emit('dispatch_result', { ok: false, msg: 'No ambulance available - add or free one' });
    const eta = (i.ranking || []).find(r => r.id === hid)?.eta ?? 10, amb = { plate: am.plate, driver: am.driver, driverPhone: am.driverPhone, type: am.type };
    await AM().update({ id: am.id }, { status: 'en_route' });
    Object.assign(i, { status: 'dispatched', by: h.name, byId: h.id, ambulanceId: am.id, ambulance: amb, eta, dispatchedAt: Date.now() });
    await IN().update({ id: iid }, { status: 'dispatched', by: i.by, byId: i.byId, ambulanceId: am.id, ambulance: amb, eta, dispatchedAt: i.dispatchedAt });
    await tl(i, 'dispatched', `${h.name} dispatched ambulance ${am.plate} (ETA ${eta} min)`);
    for (const id of i.hospitals) { const hh = await H().findOne({ id }); io.to('hosp:' + id).emit('incident_update', { id: iid, status: 'dispatched', by: h.name, eta, ambulance: id === h.id ? amb : { plate: amb.plate } }); }
    const help = { iid, hospital: h.name, eta, ambulance: amb, victim: i.name, sid: i.sid, lat: i.lat, lon: i.lon, hlat: h.lat, hlon: h.lon };
    const helpPl = { ...help, ambulance: { plate: amb.plate, driver: amb.driver, driverPhone: amb.driverPhone, type: amb.type } };
    alertNearby(i, 'help', helpPl, i.sid); io.to(['inc:' + iid, 'admin']).emit('help', helpPl);
    io.to('hosp:' + hid).emit('stats', { ambulances: await AM().count({ hospitalId: hid, status: 'available' }) });
    await logEv('DISPATCHED', `${h.name} sent ambulance ${am.plate} (driver ${am.driver}) to ${iid} - ETA ${eta} min`, { iid });
    if (i.patient && i.patient.contactPhone) N.contact(i, i.patient.contactPhone, `Ambulance dispatched by ${h.name}, ETA ${eta} min.`).then(x => (x.sent || x.simulated) && logEv(x.sent ? 'SMS_SENT' : 'SMS_SIMULATED', `Emergency contact ${x.to}: ${x.body}`, { iid }));
    s.emit('dispatch_result', { ok: true, msg: `Ambulance ${am.plate} dispatched` });
    setTimeout(async () => { const cur = await IN().findOne({ id: iid }); if (cur && cur.status === 'dispatched' && !ambPos[iid]) startSim(cur, h); }, DRIVER_WAIT).unref();
  });
  s.on('hospital:simulate', async ({ iid } = {}) => { if (!s.hid) return; const i = await IN().findOne({ id: iid }), h = await H().findOne({ id: s.hid }); if (i && h && i.byId === h.id && i.status === 'dispatched') startSim(i, h); });
  s.on('driver:join', async ({ token } = {}) => {
    const t = A.check(token || ''); if (!t || t.role !== 'driver') return s.emit('driver:error', 'This link has expired'); const i = await IN().findOne({ id: t.iid }); if (!i) return s.emit('driver:error', 'Incident not found');
    s.data.driver = t; s.join('inc:' + i.id); const p = i.patient || {};
    s.emit('driver:state', { id: i.id, status: i.status, lat: i.lat, lon: i.lon, severity: i.severity && i.severity.level, patient: { name: p.name, blood: p.blood, passengers: p.passengers }, ambulance: i.ambulance, hospital: i.by });
  });
  s.on('driver:pos', async p => {
    const t = s.data.driver; if (!t || !p || !sl(s, 'dpos', 90, 60000)) return; const i = await IN().findOne({ id: t.iid }); if (!i || !['dispatched', 'on_scene'].includes(i.status)) return;
    stopSim(i.id); const me = { lat: num(p.lat, 0, -90, 90), lon: num(p.lon, 0, -180, 180) }, rem = hav(me, i);
    pushPos(i, { lat: me.lat, lon: me.lon, heading: Number.isFinite(p.heading) ? p.heading : null, speed: num(p.speed, 0, 0, 300), remaining: rem, src: 'driver' }); if (rem < 60) markOnScene(i);
  });
  s.on('driver:status', async ({ status } = {}) => { const t = s.data.driver; if (!t) return; const i = await IN().findOne({ id: t.iid }); if (i && status === 'on_scene') { stopSim(i.id); markOnScene(i); } });
  s.on('clear', async () => {
    alertNearby(peers[s.id] || {}, 'cleared', { cid: s.id }, s.id);
    for (const i of await IN().find({ sid: s.id })) { if (!['open', 'dispatched', 'on_scene'].includes(i.status)) continue; stopSim(i.id);
      await IN().update({ id: i.id }, { status: 'cleared' }); i.status = 'cleared'; await tl(i, 'cleared', 'Occupant marked safe - incident closed'); if (i.ambulanceId) await AM().update({ id: i.ambulanceId }, { status: 'available' });
      emitInc(i, 'incident_update', { id: i.id, status: 'cleared', by: i.by }); await logEv('CLEARED', `${i.name} marked safe - ${i.id} closed`, { iid: i.id }); }
  });
  s.on('admin:join', ({ token } = {}) => { const t = token && A.check(token); if (t && t.role === 'admin') s.join('admin'); });
  s.on('disconnect', () => { if (s.hid) logEv('HOSPITAL_OFFDUTY', 'A hospital went off duty'); if (s.data.cell && cells.has(s.data.cell)) cells.get(s.data.cell).delete(s.id); delete peers[s.id]; });
});

// ---------- CCTV / IoT / eCall ingest (event fusion) ----------
app.post('/api/ingest/event', SEC.http('ing', 120, 60000), wrap(async (q, r) => {
  if (q.headers['x-api-key'] !== INGEST_KEY) return r.status(401).json({ error: 'bad api key' });
  const b = q.body, kind = ['cctv', 'iot'].includes(b.source) ? b.source : null; if (!kind) return r.status(400).json({ error: 'source must be cctv or iot' });
  const conf = num(b.confidence, 0.6, 0, 1), lat = num(b.lat, NaN), lon = num(b.lon, NaN); if (!Number.isFinite(lat) || !Number.isFinite(lon)) return r.status(400).json({ error: 'lat/lon required' });
  if (conf < 0.4) { await logEv('INGEST_IGNORED', `Low-confidence ${kind} event (${conf}) ignored`); return r.json({ accepted: false, reason: 'confidence below 0.4' }); }
  const inc = await declareCrash({ s: null, e: { lat, lon, acc: num(b.acc, 10), g: 0, name: kind === 'cctv' ? 'Unidentified (camera ' + String(b.cameraId || '?').slice(0, 20) + ')' : 'Unidentified (vehicle sensor)', ts: num(b.ts, Date.now()) }, source: { kind, conf, ref: String(b.cameraId || b.vehicleId || ''), ts: Date.now(), severity: ['Minor', 'Moderate', 'Severe'].includes(b.severity) ? b.severity : null, note: String(b.note || '').slice(0, 120) } });
  r.json({ accepted: true, incident: inc.id, confidence: inc.confidence, sources: inc.sources.length });
}));

// ---------- printable report ----------
app.get('/api/incidents/:id/report', SEC.http('rep', 30, 60000), wrap(async (q, r) => {
  const t = A.check(String(q.query.token || '')); if (!t || !['hospital', 'admin'].includes(t.role)) return r.status(401).send('Unauthorized');
  const i = await IN().findOne({ id: q.params.id }); if (!i) return r.status(404).send('Not found');
  let h = null; if (t.role === 'hospital') { h = await H().findOne({ id: t.id }); if (!h || !i.hospitals.includes(h.id)) return r.status(403).send('Forbidden'); }
  const view = h ? forHospital(i, h) : i; view.ranking = (i.ranking || []);
  r.type('html').send(report.render(view, await BB().findOne({ iid: i.id }), h && h.name));
}));

setInterval(() => io.emit('online', io.engine.clientsCount), 3000).unref();
setInterval(() => io.to('admin').emit('tick'), 3000).unref();
module.exports = { srv, io, declareCrash };
if (require.main === module) (async () => {
  if (!await H().count({})) await seed(); const P = process.env.PORT || 3000;
  if (ADMIN_PW === 'admin123') console.warn('WARNING: default admin password in use - set ADMIN_PASSWORD'); if (!process.env.SECRET) console.warn('WARNING: SECRET not set - tokens use a development key');
  srv.listen(P, () => { console.log('CrashAlert running on http://localhost:' + P + (process.env.MONGODB_URI ? ' (MongoDB)' : ' (in-memory/JSON DB)')); console.log('  Driver App: /app   Hospital: /hospital   Admin: /admin   Ambulance: /driver'); });
})();
