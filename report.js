// Printable incident report (HTML -> browser "Save as PDF"). Includes a black-box chart, timeline and responder details.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mag = v => Math.hypot(v[0], v[1], v[2]);
function chart(bb, peakAt) {
  if (!bb || !bb.acc || !bb.acc.length) return '<p class="m">No black-box recording for this incident.</p>';
  const W = 720, Ht = 190, P = 34, n = bb.acc.length, a = bb.acc.map(v => mag(v) / 9.80665), g = (bb.gyro || []).map(mag);
  const ma = Math.max(6, ...a), mg = Math.max(100, ...g, 1), x = i => P + (W - 2 * P) * i / (n - 1);
  const line = (arr, mx, col) => `<polyline fill="none" stroke="${col}" stroke-width="1.2" points="${arr.map((v, i) => x(i).toFixed(1) + ',' + (Ht - 22 - (Ht - 40) * v / mx).toFixed(1)).join(' ')}"/>`;
  const px = x(Math.round(peakAt * bb.hz));
  return `<svg viewBox="0 0 ${W} ${Ht}" width="100%" role="img" aria-label="Sensor recording"><rect x="${P}" y="10" width="${W - 2 * P}" height="${Ht - 32}" fill="#fafafa" stroke="#ddd"/>
${line(g, mg, '#9ca3af')}${line(a, ma, '#b91c1c')}<line x1="${px}" x2="${px}" y1="10" y2="${Ht - 22}" stroke="#111" stroke-dasharray="3 3"/>
<text x="${px + 4}" y="22" font-size="10">impact</text><text x="${P}" y="${Ht - 6}" font-size="10" fill="#555">0 s</text><text x="${W - P - 24}" y="${Ht - 6}" font-size="10" fill="#555">${(n / bb.hz).toFixed(0)} s</text>
<text x="${P + 4}" y="${Ht - 26}" font-size="10" fill="#b91c1c">acceleration magnitude (peak ${ma.toFixed(1)} g)</text><text x="${P + 4}" y="${Ht - 38}" font-size="10" fill="#6b7280">rotation rate (peak ${Math.round(mg)} deg/s)</text></svg>`;
}
function render(inc, bb, hospital) {
  const t = ts => ts ? new Date(ts).toLocaleString('en-IN') : '-', p = inc.patient || {}, m = inc.metrics || {}, s = inc.severity || {}, v = inc.verify || {}, tr = inc.trust || {};
  const row = (k, val) => `<tr><th>${esc(k)}</th><td>${val}</td></tr>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Incident ${esc(inc.id)}</title><style>
body{font:14px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#111;max-width:780px;margin:24px auto;padding:0 16px}h1{font-size:20px;margin:0}h2{font-size:14px;text-transform:uppercase;letter-spacing:.06em;color:#555;margin:24px 0 6px;border-bottom:1px solid #ddd;padding-bottom:4px}
table{border-collapse:collapse;width:100%}th{text-align:left;width:190px;color:#555;font-weight:500;padding:4px 8px 4px 0;vertical-align:top}td{padding:4px 0}.m{color:#666}.tl li{margin:2px 0}button{font:inherit;padding:6px 12px;margin-bottom:12px}@media print{button{display:none}body{margin:0}}</style></head><body>
<button onclick="print()">Print / Save as PDF</button><h1>Incident report ${esc(inc.id)}</h1><div class="m">Generated ${t(Date.now())}${hospital ? ' for ' + esc(hospital) : ''} - CrashAlert</div>
<h2>Summary</h2><table>${row('Detected', t(inc.ts))}${row('Location', inc.lat || inc.lon ? `${inc.lat.toFixed(5)}, ${inc.lon.toFixed(5)} (+/-${Math.round(inc.acc || 0)} m)` : 'unavailable')}
${row('Status', esc(inc.status))}${row('Severity estimate', esc(s.level || '-') + (s.factors ? '<br><span class="m">' + s.factors.map(esc).join('; ') + '</span>' : ''))}
${row('Report confidence', Math.round((inc.confidence || 0) * 100) + '% from ' + (inc.sources || []).map(x => esc(x.kind)).join(', '))}
${row('Alert trust', esc(tr.label || '-') + (tr.reasons ? '<br><span class="m">' + tr.reasons.map(esc).join('<br>') + '</span>' : ''))}</table>
<h2>Impact analysis</h2><table>${row('Peak acceleration', m.peakG != null ? m.peakG + ' g' : 'n/a')}${row('Delta-V (0.6 s window)', m.dv != null ? m.dv + ' m/s' : 'n/a')}${row('Pre-impact speed', m.preSpeed != null ? m.preSpeed + ' km/h' : 'n/a')}
${row('Rollover indicated', m.rollover ? 'yes' : 'no')}${row('ML verification', esc(v.verdict || '-') + (v.maxProb != null ? ` (max probability ${v.maxProb}, threshold ${v.threshold})` : ''))}</table>${chart(bb, m.peakAt || 0)}
<h2>Occupant (shared with responding hospital)</h2><table>${row('Name', esc(p.name || 'Unknown'))}${row('Occupants', esc(p.passengers || 1))}${row('Blood group', esc(p.blood || 'unknown'))}${row('Emergency contact', esc(p.contactName || '-') + ' ' + esc(p.contactPhone || ''))}</table>
<h2>Response</h2><table>${row('Responding hospital', esc(inc.by || 'none yet'))}${row('Ambulance', inc.ambulance ? `${esc(inc.ambulance.plate)} - ${esc(inc.ambulance.driver)} ${esc(inc.ambulance.driverPhone || '')}` : '-')}
${row('Hospitals alerted', (inc.ranking || []).map(r => `${esc(r.name)} (score ${r.score}, ETA ${r.eta} min)`).join('<br>') || '-')}</table>
<h2>Timeline</h2><ul class="tl">${(inc.timeline || []).map(e => `<li>${t(e.ts)} - ${esc(e.text)}</li>`).join('')}</ul>
<p class="m">Severity and verification are automated estimates from phone sensors and must not replace clinical triage.</p></body></html>`;
}
module.exports = { render };
