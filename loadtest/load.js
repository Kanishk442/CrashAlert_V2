// Alert-latency load test. Start the server first:  RATE_LIMIT=0 NORESPONSE_MS=600000 node server.js
//   node loadtest/load.js [clients=1000] [trials=5]      (env URL=http://localhost:3000)
// Clients are spread over a 30 km box and send telemetry every 2 s (like the app). One of them reports a crash; we
// measure how long each receiver in range takes to get the alert and how long the hospital takes to get the incident.
const { io } = require('socket.io-client'), fs = require('fs'), URL_ = process.env.URL || 'http://localhost:3000';
const N = +process.argv[2] || 1000, TRIALS = +process.argv[3] || 5, C = [22.7196, 75.8577], BOX = 0.27;
const pct = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(1); };
const hav = (a, b) => { const r = Math.PI / 180, x = Math.sin((b[0] - a[0]) * r / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin((b[1] - a[1]) * r / 2) ** 2; return 12742000 * Math.asin(Math.sqrt(x)); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const j = async (p, o) => (await fetch(URL_ + p, { headers: { 'content-type': 'application/json' }, ...o, body: o && o.body && JSON.stringify(o.body) })).json();
  const tok = (await j('/api/device/register', { method: 'POST', body: { deviceId: 'loadtest-crasher' } })).token;
  const hl = await j('/api/auth/login', { method: 'POST', body: { email: 'admin@crashalert.app', password: process.env.ADMIN_PASSWORD || 'admin123' } });
  const hosp = io(URL_, { transports: ['websocket'] }); await new Promise(r => hosp.on('connect', r)); hosp.emit('admin:join', { token: hl.token }); await sleep(200);
  const clients = [], rx = new Map(); let t0 = 0;
  const t_conn = performance.now();
  for (let i = 0; i < N; i += 100) {
    await Promise.all(Array.from({ length: Math.min(100, N - i) }, () => new Promise(res => {
      const pos = [C[0] + (Math.random() - .5) * BOX, C[1] + (Math.random() - .5) * BOX], s = io(URL_, { transports: ['websocket'], auth: clients.length === 0 ? { token: tok } : {}, forceNew: true });
      s.on('connect', () => { s.emit('telemetry', { lat: pos[0], lon: pos[1], speed: 30, name: 'lt' + clients.length }); res(); }); s.on('crash', () => { if (t0) rx.set(s, performance.now() - t0); });
      s.on('connect_error', res); clients.push({ s, pos });
    })));
  }
  const connectS = ((performance.now() - t_conn) / 1000).toFixed(1);
  const iv = setInterval(() => clients.forEach(c => c.s.connected && c.s.emit('telemetry', { lat: c.pos[0], lon: c.pos[1], speed: 30, name: 'lt' })), 2000);
  await sleep(1500); const crasher = clients[0], res = [];
  for (let t = 0; t < TRIALS; t++) {
    rx.clear(); let hl_ = null; const hh = e => { hl_ = performance.now() - t0; }; hosp.once('incident', hh);
    const loc = [C[0] + (Math.random() - .5) * 0.05, C[1] + (Math.random() - .5) * 0.05]; crasher.s.emit('telemetry', { lat: loc[0], lon: loc[1], speed: 50, name: 'lt0' }); await sleep(200);
    t0 = performance.now(); crasher.s.emit('crash', { lat: loc[0], lon: loc[1], g: 9 * 9.80665, ts: Date.now() + t * 100000 }); // distinct ts per trial so fusion doesn't merge trials
    await sleep(2500); const lat = [...rx.values()];
    const inRange = clients.filter(c => c !== crasher && c.s.connected && hav(c.pos, loc) <= 5000).length;
    res.push({ trial: t + 1, receivers: lat.length, inRange5km: inRange, alertP50ms: pct(lat, .5), alertP95ms: pct(lat, .95), alertMaxMs: pct(lat, 1), consoleIncidentMs: hl_ == null ? null : +hl_.toFixed(1) });
    hosp.off('incident', hh); await sleep(500);
  }
  clearInterval(iv); const h = await j('/api/health');
  const out = { clients: N, connectedOk: clients.filter(c => c.s.connected).length, connectSeconds: +connectS, loadGeneratorRssMB: Math.round(process.memoryUsage().rss / 1e6), trials: res, note: 'single machine, localhost; client and server share CPU' };
  console.log(JSON.stringify(out, null, 1)); fs.writeFileSync(`loadtest/results-${N}.json`, JSON.stringify(out, null, 1));
  process.exit(0);
})();
