// Geohash rooms: each phone sits in a precision-5 cell (~4.9 km). An alert is emitted once to the surrounding cells'
// rooms instead of looping over every connected client, so cost scales with local density, not total users.
const B32 = '0123456789bcdefghjkmnpqrstuvwxyz';
function encode(lat, lon, p = 5) {
  let la = [-90, 90], lo = [-180, 180], h = '', bit = 0, ch = 0, even = true;
  while (h.length < p) {
    const r = even ? lo : la, v = even ? lon : lat, mid = (r[0] + r[1]) / 2;
    if (v >= mid) { ch = ch * 2 + 1; r[0] = mid; } else { ch = ch * 2; r[1] = mid; }
    even = !even; if (++bit === 5) { h += B32[ch]; bit = 0; ch = 0; }
  }
  return h;
}
const CELL_DEG = 180 / 2 ** 12; // precision 5: 13 lon bits + 12 lat bits -> 0.0439 deg both ways
function neighbors(lat, lon, radiusM = 5000, p = 5) {
  const mLon = 111320 * Math.max(0.2, Math.cos(lat * Math.PI / 180)) * CELL_DEG;
  const ring = Math.max(1, Math.ceil(radiusM / Math.min(mLon, 111320 * CELL_DEG)));
  const out = new Set();
  for (let dy = -ring; dy <= ring; dy++) for (let dx = -ring; dx <= ring; dx++) out.add(encode(Math.max(-89.9, Math.min(89.9, lat + dy * CELL_DEG)), lon + dx * CELL_DEG, p));
  return [...out];
}
module.exports = { encode, neighbors };
