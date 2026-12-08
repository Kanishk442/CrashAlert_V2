import {io} from 'socket.io-client';
const isLocal = typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
export const SERVER_URL = import.meta.env.VITE_API_BASE_URL || (isLocal && window.location.port !== '3000' ? '' : (isLocal ? 'http://localhost:3000' : ''));
export const SOCKET_URL = import.meta.env.VITE_WS_BASE_URL || undefined; // default: same origin (proxied to :3000 by Vite in dev)
export const socket = (auth = {}) => io(SOCKET_URL, {auth});
export const deviceId = (() => { let d = localStorage.getItem('ca_device'); if (!d) { d = 'dev-' + (crypto.randomUUID ? crypto.randomUUID().slice(0, 12) : Math.random().toString(36).slice(2, 14)); localStorage.setItem('ca_device', d); } return d; })();
export const api = async (p, o = {}) => { const url = p.startsWith('http') ? p : `${SERVER_URL}${p}`; const r = await fetch(url, {...o, headers: {'content-type': 'application/json', ...(o.headers || {})}, body: o.body && JSON.stringify(o.body)}); const j = await r.json().catch(() => ({})); if (!r.ok) throw j; return j; };
const bearer = k => (p, o = {}) => api(p, {...o, headers: {authorization: 'Bearer ' + (localStorage.getItem(k) || ''), ...(o.headers || {})}});
export const tokenApi = bearer('ca_htoken'), adminApi = bearer('ca_atoken');
// device token: proves "this is the phone that registered", required for profile access and trusted crash reports
export async function deviceToken() { let t = localStorage.getItem('ca_dtoken'); if (!t) { t = (await api('/api/device/register', {method: 'POST', body: {deviceId}})).token; localStorage.setItem('ca_dtoken', t); } return t; }
export const userApi = async (p, o = {}) => { const go = async () => api(p, {...o, headers: {'x-device-token': await deviceToken(), ...(o.headers || {})}}); try { return await go(); } catch (e) { if (e && e.error === 'unauthorized') { localStorage.removeItem('ca_dtoken'); return go(); } throw e; } };
export const audio = {ctx: null};
export const unlockAudio = () => { try { if (!audio.ctx) audio.ctx = new (window.AudioContext || window.webkitAudioContext)(); audio.ctx.resume(); } catch {} };
export const beep = (f, d, type = 'square', vol = .3) => { const c = audio.ctx; if (!c) return; const o = c.createOscillator(), g = c.createGain(); o.connect(g); g.connect(c.destination); o.type = type; o.frequency.value = f; g.gain.value = vol; o.start(); o.stop(c.currentTime + d); };
export const alarm = () => { let n = 0; const t = setInterval(() => { beep(n % 2 ? 700 : 1000, .25); if (++n > 5) clearInterval(t); }, 300); };
const rad = Math.PI / 180;
export const hav = (a, b) => { const x = Math.sin((b.lat - a.lat) * rad / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lon - a.lon) * rad / 2) ** 2; return 12742000 * Math.asin(Math.sqrt(x)); };
export const brg = (a, b) => { const dl = (b.lon - a.lon) * rad, y = Math.sin(dl) * Math.cos(b.lat * rad), x = Math.cos(a.lat * rad) * Math.sin(b.lat * rad) - Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos(dl); return (Math.atan2(y, x) / rad + 360) % 360; };
export const cmp = b => ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(b / 45) % 8];
export const TIERS = [{n: 'Bronze', at: 1}, {n: 'Silver', at: 5}, {n: 'Gold', at: 10}, {n: 'Platinum', at: 25}];
export const googleNav = p => `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lon}`;
export const reportUrl = (id, tokenKey) => `${SERVER_URL}/api/incidents/${id}/report?token=${encodeURIComponent(localStorage.getItem(tokenKey) || '')}`;
