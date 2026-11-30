// POST /api/notify-email  (called by a Supabase Database Webhook on INSERT into public.notifications)
// Emails the person the notification is for, unless they switched emails off.
// Protected by a shared secret in the x-webhook-secret header; it is not a browser endpoint.
import { createClient } from '@supabase/supabase-js';
import { readJson, siteUrl } from '../lib/invites.js';
import { send } from '../lib/master-guard.js';
import { buildEmail, safeEqual, sendMail } from '../lib/notify-email.js';

let cached;
function defaultAdmin() {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) return null;
  if (!cached) cached = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return cached;
}

export const makeHandler = ({ getAdmin = defaultAdmin, mail = sendMail } = {}) => async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  const secret = process.env.NOTIFY_WEBHOOK_SECRET;
  if (!secret) return send(res, 500, { error: 'Server not configured' });
  if (!safeEqual(req.headers['x-webhook-secret'], secret)) return send(res, 401, { error: 'Unauthorized' });

  let body; try { body = await readJson(req); } catch { return send(res, 400, { error: 'Invalid JSON body' }); }
  const rec = body && body.record;
  if (!body || body.type !== 'INSERT' || body.table !== 'notifications' || !rec || !rec.user_id) {
    return send(res, 200, { sent: false, reason: 'not a new notification' });
  }

  const admin = getAdmin();
  if (!admin) return send(res, 500, { error: 'Server not configured' });
  const apiKey = process.env.RESEND_API_KEY, from = process.env.MAIL_FROM;
  if (!apiKey || !from) return send(res, 200, { sent: false, reason: 'mail not configured' });

  try {
    const { data: p } = await admin.from('profiles').select('name,email,status,email_notify').eq('id', rec.user_id).maybeSingle();
    if (!p || p.status !== 'active') return send(res, 200, { sent: false, reason: 'person not active' });
    if (p.email_notify === false) return send(res, 200, { sent: false, reason: 'person turned emails off' });
    let to = p.email;
    if (!to) { const { data } = await admin.auth.admin.getUserById(rec.user_id); to = data && data.user && data.user.email; }
    if (!to) return send(res, 200, { sent: false, reason: 'no email address' });

    const m = buildEmail(rec, { name: p.name, site: siteUrl() });
    const r = await mail({ to, ...m }, { apiKey, from });
    return send(res, 200, r.ok ? { sent: true } : { sent: false, reason: r.error });
  } catch (e) {
    return send(res, 200, { sent: false, reason: e.message || 'failed' });   // 200: a webhook retry would only repeat the same failure
  }
};
export default makeHandler();
