// SYNTHETIC crash recordings for demos/tests (admin "Simulate accident", load test). Not real sensor data.
function rng(seed) { let s = seed >>> 0 || 1; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; }
const LEVELS = { Minor: { g: 4.6, speed: 28, roll: false }, Moderate: { g: 9.5, speed: 55, roll: false }, Severe: { g: 21, speed: 88, roll: true } };
function makeBlackbox(level = 'Moderate', { hz = 50, seconds = 15, seed = Date.now() } = {}) {
  const L = LEVELS[level] || LEVELS.Moderate, r = rng(seed), n = hz * seconds, hit = Math.round(hz * (seconds - 4)), len = Math.round(0.09 * hz);
  const acc = [], gyro = [];
  for (let i = 0; i < n; i++) {
    const k = i - hit, pulse = k >= 0 && k < len ? Math.sin(Math.PI * k / len) * L.g * 9.80665 : 0, ring = k >= len && k < len + hz * 0.4 ? Math.sin(k) * 6 * Math.exp(-(k - len) / 6) : 0;
    const dir = [0.8, 0.5, 0.3];
    acc.push([0, 1, 2].map(j => +((j === 2 ? 9.8 : 0) + (r() - .5) * 0.8 + dir[j] * (pulse + ring)).toFixed(2)));
    const spin = L.roll && k >= 0 && k < hz * 0.8 ? 520 : (k >= 0 && k < len ? 180 : 0);
    gyro.push([0, 1, 2].map(j => +((r() - .5) * 12 + spin * (j === 0 ? 0.8 : 0.4)).toFixed(1)));
  }
  const speeds = []; for (let t = 0; t < seconds; t += 1) speeds.push([t, Math.round(t < seconds - 4 ? L.speed + (r() - .5) * 3 : Math.max(0, L.speed * (1 - (t - (seconds - 4)) / 1.5)))]);
  return { hz, t0: Date.now() - seconds * 1000, acc, gyro, speeds };
}
module.exports = { makeBlackbox, LEVELS };
