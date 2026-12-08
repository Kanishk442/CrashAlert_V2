// Emergency-contact fallback. With TWILIO_* env vars set it sends a real SMS (and WhatsApp if TWILIO_WHATSAPP_FROM is set);
// otherwise it records the message as SIMULATED so the flow can be demonstrated without credentials.
const sid = process.env.TWILIO_ACCOUNT_SID, tok = process.env.TWILIO_AUTH_TOKEN, from = process.env.TWILIO_FROM, wa = process.env.TWILIO_WHATSAPP_FROM;
const live = !!(sid && tok && from);
async function twilio(to, body, whatsapp) {
  const f = whatsapp ? 'whatsapp:' + wa : from, t = whatsapp ? 'whatsapp:' + to : to;
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, { method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from(sid + ':' + tok).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ From: f, To: t, Body: body }) });
  if (!r.ok) throw new Error('Twilio ' + r.status);
}
const link = i => (i.lat || i.lon) ? `https://maps.google.com/?q=${i.lat},${i.lon}` : 'location unavailable';
const text = (i, extra) => `CrashAlert: ${i.name || 'Your contact'} may have been in a crash at ${new Date(i.ts).toLocaleTimeString('en-IN')}. Location: ${link(i)}${extra ? ' ' + extra : ''}`;
async function contact(i, phone, extra) {
  if (!phone) return { sent: false, reason: 'no contact phone' };
  const body = text(i, extra);
  if (!live) return { sent: false, simulated: true, to: phone, body };
  try { await twilio(phone, body, false); if (wa) await twilio(phone, body, true).catch(() => {}); return { sent: true, to: phone, body }; }
  catch (e) { return { sent: false, error: e.message, to: phone, body }; }
}
module.exports = { contact, live };
