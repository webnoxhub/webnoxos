// Email notifications: the email text, the webhook handler and its safety checks. Run: node tests/notify-email.test.mjs
import { buildEmail, safeEqual, openLink, sendMail } from '../lib/notify-email.js';
import { makeHandler } from '../api/notify-email.js';

let failed = 0;
const check = (name, ok) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };

process.env.NOTIFY_WEBHOOK_SECRET = 's3cret'; process.env.RESEND_API_KEY = 'k'; process.env.MAIL_FROM = 'Webnox OS <a@b.co>'; process.env.SITE_URL = 'https://x.app';

// ---- pure helpers
check('safeEqual: same', safeEqual('abc', 'abc'));
check('safeEqual: different', !safeEqual('abc', 'abd') && !safeEqual('abc', 'abcd') && !safeEqual(undefined, 'abc'));
check('openLink keeps an in-app hash link', openLink('https://x.app/', '#/leads?scope=unassigned') === 'https://x.app/app.html#/leads?scope=unassigned');
check('openLink drops anything that is not an in-app link', openLink('https://x.app', 'https://evil.com') === 'https://x.app/app.html' && openLink('https://x.app', 'javascript:alert(1)') === 'https://x.app/app.html');
const m = buildEmail({ title: 'New <b>lead</b>', body: 'By "Sam" & co', link: '#/leads' }, { name: 'Haseeb Gul', site: 'https://x.app' });
check('subject is the title', m.subject === 'New <b>lead</b>');
check('html escapes title and body', !m.html.includes('<b>lead</b>') && m.html.includes('New &lt;b&gt;lead&lt;/b&gt;') && m.html.includes('By &quot;Sam&quot; &amp; co'));
check('html greets by first name and has the button link', m.html.includes('Hi Haseeb,') && m.html.includes('href="https://x.app/app.html#/leads"'));
check('text version has link', m.text.includes('https://x.app/app.html#/leads'));
check('empty body still builds', buildEmail({ title: 'T' }, { site: 'https://x.app' }).html.includes('Open in Webnox OS'));
let call; const okFetch = async (u, o) => { call = { u, o }; return { ok: true }; };
const r1 = await sendMail({ to: 'a@a.co', subject: 's', html: 'h', text: 't' }, { apiKey: 'k', from: 'f', fetchImpl: okFetch });
check('sendMail posts to Resend with bearer key', r1.ok && call.u === 'https://api.resend.com/emails' && call.o.headers.Authorization === 'Bearer k' && JSON.parse(call.o.body).to[0] === 'a@a.co');
check('sendMail reports failure, never throws', !(await sendMail({}, { apiKey: 'k', from: 'f', fetchImpl: async () => ({ ok: false, status: 403 }) })).ok && !(await sendMail({}, { apiKey: 'k', from: 'f', fetchImpl: async () => { throw new Error('down'); } })).ok);

// ---- handler
const fakeAdmin = (prof, authEmail) => ({
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: prof }) }) }) }),
  auth: { admin: { getUserById: async () => ({ data: { user: authEmail ? { email: authEmail } : null } }) } },
});
async function run({ method = 'POST', headers = { 'x-webhook-secret': 's3cret' }, body, prof, authEmail, mail }) {
  const out = { status: 0, body: null };
  const res = { setHeader() {}, end(t) { out.body = JSON.parse(t); }, set statusCode(v) { out.status = v; }, get statusCode() { return out.status; } };
  const sent = [];
  const h = makeHandler({ getAdmin: () => fakeAdmin(prof, authEmail), mail: mail || (async (x) => { sent.push(x); return { ok: true }; }) });
  await h({ method, headers, body }, res);
  return { ...out, sent };
}
const ev = (over = {}) => ({ type: 'INSERT', table: 'notifications', record: { user_id: 'u1', title: 'Task assigned', body: 'By Sam', link: '#/todo', ...over } });
const active = { name: 'Ali Khan', email: 'ali@x.co', status: 'active', email_notify: true };

let r = await run({ method: 'GET', body: ev(), prof: active });
check('GET refused (405)', r.status === 405);
r = await run({ headers: {}, body: ev(), prof: active });
check('no secret refused (401), nothing sent', r.status === 401 && r.sent.length === 0);
r = await run({ headers: { 'x-webhook-secret': 'nope' }, body: ev(), prof: active });
check('wrong secret refused (401)', r.status === 401 && r.sent.length === 0);
r = await run({ body: ev(), prof: active });
check('valid notification is emailed', r.status === 200 && r.body.sent === true && r.sent.length === 1 && r.sent[0].to === 'ali@x.co' && r.sent[0].subject === 'Task assigned');
r = await run({ body: { ...ev(), type: 'UPDATE' }, prof: active });
check('updates are ignored', r.body.sent === false && r.sent.length === 0);
r = await run({ body: { ...ev(), table: 'profiles' }, prof: active });
check('other tables are ignored', r.body.sent === false && r.sent.length === 0);
r = await run({ body: ev(), prof: { ...active, email_notify: false } });
check('person who turned emails off gets none', r.body.sent === false && r.sent.length === 0);
r = await run({ body: ev(), prof: { ...active, status: 'disabled' } });
check('inactive person gets none', r.body.sent === false && r.sent.length === 0);
r = await run({ body: ev(), prof: null });
check('unknown person gets none', r.body.sent === false && r.sent.length === 0);
r = await run({ body: ev(), prof: { ...active, email: null }, authEmail: 'auth@x.co' });
check('falls back to the sign-in email', r.sent.length === 1 && r.sent[0].to === 'auth@x.co');
r = await run({ body: ev(), prof: active, mail: async () => ({ ok: false, error: 'Mail service said 403' }) });
check('mail failure still answers 200 with the reason', r.status === 200 && r.body.sent === false && /403/.test(r.body.reason));
delete process.env.RESEND_API_KEY;
r = await run({ body: ev(), prof: active });
check('mail not configured is a quiet no-op', r.status === 200 && r.body.sent === false && r.sent.length === 0);
delete process.env.NOTIFY_WEBHOOK_SECRET;
r = await run({ body: ev(), prof: active });
check('missing server secret refuses everything (500)', r.status === 500);

process.exit(failed ? 1 : 0);
