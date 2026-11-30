// Email for in-app notifications (server only). Pure helpers, so they can be tested without a network.

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Constant time compare, so the webhook secret can't be guessed from response timing.
export function safeEqual(a, b) {
  const x = String(a ?? ''), y = String(b ?? '');
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x.charCodeAt(i) || 0) ^ (y.charCodeAt(i) || 0);
  return diff === 0;
}

// Only in-app hash links are allowed, never an address taken from the row.
export function openLink(site, link) {
  const l = typeof link === 'string' && /^#\/[\w\-./?=&%]*$/.test(link) ? link : '';
  return `${String(site || '').replace(/\/+$/, '')}/app.html${l}`;
}

export function buildEmail(rec, { name = '', site = '' } = {}) {
  const title = String(rec?.title || rec?.text || 'New notification').slice(0, 200);
  const body = String(rec?.body || '').slice(0, 500);
  const url = openLink(site, rec?.link);
  const hi = name ? `Hi ${String(name).split(/\s+/)[0]},` : 'Hi,';
  const logo = site ? `${String(site).replace(/\/+$/, '')}/logo.png?v=2` : '';
  const html = `<!doctype html><html><body style="margin:0;background:#F3F5F9;font-family:Arial,Helvetica,sans-serif;color:#0F172A">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" style="max-width:520px;background:#fff;border-radius:12px;border:1px solid #E2E8F0" cellpadding="0" cellspacing="0"><tr><td style="padding:28px">
${logo ? `<img src="${esc(logo)}" alt="Webnox OS" height="34" style="display:block;height:34px;width:auto;margin:0 0 22px">` : ''}
<p style="margin:0 0 6px;font-size:14px;color:#64748B">${esc(hi)}</p>
<h1 style="margin:0 0 10px;font-size:19px;line-height:1.35">${esc(title)}</h1>
${body ? `<p style="margin:0 0 22px;font-size:15px;line-height:1.55;color:#334155">${esc(body)}</p>` : '<div style="height:12px"></div>'}
<a href="${esc(url)}" style="display:inline-block;background:#4F46E5;color:#fff;text-decoration:none;font-weight:600;font-size:14px;padding:11px 20px;border-radius:8px">Open in Webnox OS</a>
<p style="margin:26px 0 0;font-size:12px;color:#94A3B8;line-height:1.5">You can turn these emails off any time on your Profile page.</p>
</td></tr></table></td></tr></table></body></html>`;
  const text = `${hi}\n\n${title}\n${body ? body + '\n' : ''}\nOpen in Webnox OS: ${url}\n\nYou can turn these emails off any time on your Profile page.`;
  return { subject: title, html, text };
}

// Resend (https://resend.com). Returns { ok, error? }; never throws.
export async function sendMail({ to, subject, html, text }, { apiKey, from, fetchImpl = fetch }) {
  try {
    const r = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject, html, text }),
    });
    if (!r.ok) return { ok: false, error: `Mail service said ${r.status}` };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message || 'Mail service unreachable' };
  }
}
