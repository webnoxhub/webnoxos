// The assistant. One function for every kind of help, so the project stays inside Vercel's function count.
//   POST /api/ai  { job: 'ask'|'write'|'summary'|'sheet', question, context, history, scope }
//   POST /api/ai  { job: 'sheet', question, sheet: { key, gid } }
//
// scope 'page' (the quick panel): the browser sends the page the person is looking at, and nothing is read
// here at all. scope 'workspace' (the Assistant page): the whole workspace is read, but through a client
// built from THE ASKER'S OWN token, so the database's row rules still decide what comes back.
import { requireWork } from '../lib/work-guard.js';
import { send } from '../lib/master-guard.js';
import { readJson } from '../lib/invites.js';
import { checkAsk, buildRequest, askGemini, csvUrl, trimCsv } from '../lib/ai.js';
import { userClient, workspaceDigest } from '../lib/ai-digest.js';

export const makeHandler = (guard, deps = {}) => async function handler(req, res) {
  const g = await guard(req);
  if (!g.ok) return send(res, g.status, { error: g.error });
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });

  let body; try { body = await readJson(req); } catch { return send(res, 400, { error: 'Invalid JSON body' }); }
  const { error, value } = checkAsk(body);
  if (error) return send(res, 400, { error });

  let context = value.context;
  let house = '';

  if (String(body?.scope) === 'workspace') {
    const token = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || req.headers.Authorization || '')?.[1];
    const db = (deps.userClient || userClient)(token);
    const whole = db ? await (deps.workspaceDigest || workspaceDigest)(db) : '';
    context = [whole, context].filter(Boolean).join('\n\n--- the page they are on ---\n');
    try {
      const { data } = await g.admin.from('app_settings').select('ai_notes').eq('workspace_id', g.workspace.id).maybeSingle();
      house = String(data?.ai_notes || '').slice(0, 4000);
    } catch { /* no notes written yet */ }
  }
  if (value.job === 'sheet' && body?.sheet?.key) {
    const url = csvUrl(body.sheet.key, body.sheet.gid);
    if (!url) return send(res, 400, { error: 'That sheet address does not look right.' });
    try {
      const r = await (deps.fetcher || fetch)(url, { redirect: 'follow' });
      const text = await r.text();
      if (!r.ok || /<html/i.test(text.slice(0, 200))) {
        return send(res, 400, { error: 'Google would not hand over that sheet. In the sheet use Share, then set General access to "Anyone with the link", so the assistant can read it.' });
      }
      context = trimCsv(text);
    } catch { return send(res, 502, { error: 'Could not fetch that sheet from Google.' }); }
  }

  const who = [g.me.name, g.me.account_type].filter(Boolean).join(', ');
  const out = await askGemini(buildRequest({ ...value, context, who, house, place: g.workspace.name }), deps);
  if (out.error) return send(res, 502, { error: out.error });
  send(res, 200, { ok: true, text: out.text });
};
export default makeHandler(requireWork);
