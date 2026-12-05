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
import { checkAsk, buildRequest, askGemini, streamGemini, csvUrl, trimCsv } from '../lib/ai.js';
import { userClient, workspaceDigest } from '../lib/ai-digest.js';

// Gemini can take a while on a long answer, and the function must stay alive for the whole stream or the
// answer stops mid sentence. 60 seconds is the most the Hobby plan allows.
export const maxDuration = 60;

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
    // Both reads at once. One after the other was costing a second of waiting for no reason.
    const [whole, notes] = await Promise.all([
      db ? (deps.workspaceDigest || workspaceDigest)(db) : Promise.resolve(''),
      g.admin.from('app_settings').select('ai_notes').eq('workspace_id', g.workspace.id).maybeSingle()
        .then(({ data }) => String(data?.ai_notes || '')).catch(() => ''),
    ]);
    context = [whole, context].filter(Boolean).join('\n\n--- the page they are on ---\n');
    house = notes.slice(0, 4000);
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
  const request = buildRequest({ ...value, context, who, house, place: g.workspace.name });

  // Streaming: the answer is pushed out piece by piece, so the first words show up in about a second
  // instead of after the whole thing is written. The browser falls back to the plain reply below if it
  // cannot read a stream, so nothing depends on this working everywhere.
  if (body?.stream === true && typeof res.write === 'function') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');          // tells a proxy in between not to hold the pieces back
    const push = (what) => { try { res.write(`data: ${JSON.stringify(what)}\n\n`); } catch { /* they left */ } };
    try { res.write(`: ${' '.repeat(2048)}\n\n`); } catch { /* they left */ }   // shakes any buffering loose
    push({ open: true });
    const out = await (deps.streamGemini || streamGemini)({ ...request }, { ...deps, onText: (piece) => push({ t: piece }) });
    if (out.error) push({ error: out.error });
    push({ done: true, cut: !!out.cut });
    return res.end();
  }

  const out = await askGemini(request, deps);
  if (out.error) return send(res, 502, { error: out.error });
  send(res, 200, { ok: true, text: out.text });
};
export default makeHandler(requireWork);
