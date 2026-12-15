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
import { readQuestion, answer as straightAnswer, teamList } from '../lib/ai-query.js';

// The digest of a workspace is the slow part of a question. Follow ups usually come within a minute, so
// each person's digest is kept for a short while on this instance. It is keyed by the token itself, so
// it is only ever handed back to the same session that read it.
const DIGEST_MS = 90_000;
const digests = new Map();
function cachedDigest(token, make) {
  const now = Date.now();
  for (const [k, v] of digests) if (now - v.at > DIGEST_MS) digests.delete(k);
  const hit = digests.get(token);
  if (hit) return hit.p;
  const p = make().catch(() => '');
  digests.set(token, { at: now, p });
  if (digests.size > 200) digests.delete(digests.keys().next().value);
  return p;
}
export const _clearDigests = () => digests.clear();   // for the tests

// Gemini can take a while on a long answer, and the function must stay alive for the whole stream or the
// answer stops mid sentence. 60 seconds is the most the Hobby plan allows.
export const maxDuration = 60;

export const makeHandler = (guard, deps = {}) => async function handler(req, res) {
  // A workspace question needs the guard and the team list. Neither needs the other, so both start at
  // once. The read goes through the asker's own token, so starting it before the guard has answered
  // shows nothing the database would not show that token anyway; if the guard says no, it is dropped.
  const token = /^Bearer\s+(.+)$/i.exec(req.headers?.authorization || req.headers?.Authorization || '')?.[1];
  const db = req.method === 'POST' && token ? (deps.userClient || userClient)(token) : null;
  const bodyP = req.method === 'POST' ? readJson(req).then((b) => ({ b }), () => ({ bad: true })) : Promise.resolve({});
  const teamP = bodyP.then(({ b }) => (db && String(b?.scope) === 'workspace' ? (deps.teamList || teamList)(db) : []))
    .catch(() => []);

  const g = await guard(req);
  if (!g.ok) return send(res, g.status, { error: g.error });
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });

  const got = await bodyP;
  if (got.bad) return send(res, 400, { error: 'Invalid JSON body' });
  const body = got.b;
  const { error, value } = checkAsk(body);
  if (error) return send(res, 400, { error });

  let context = value.context;
  let house = '';
  const streaming = body?.stream === true && typeof res.write === 'function';
  const openStream = () => {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');          // tells a proxy in between not to hold the pieces back
    const push = (what) => { try { res.write(`data: ${JSON.stringify(what)}\n\n`); } catch { /* they left */ } };
    try { res.write(`: ${' '.repeat(2048)}\n\n`); } catch { /* they left */ }   // shakes any buffering loose
    push({ open: true });
    return push;
  };

  if (String(body?.scope) === 'workspace' && value.job === 'ask') {
    // A plain count or list ("Haseeb ki sales kitni hain", "open sales ki sheet dede") is answered straight
    // from the rows, exactly and at once. Only what these rules do not recognise goes on to the model.
    const people = await teamP;
    const plan = db ? readQuestion(value.question, people, g.me.id) : null;
    if (plan) {
      let out;
      try { out = await (deps.straightAnswer || straightAnswer)(db, plan, { people }); } catch { out = null; }
      if (out?.text) {
        if (!streaming) return send(res, 200, { ok: true, text: out.text, sheet: out.sheet || null, direct: true });
        const push = openStream();
        push({ t: out.text });
        if (out.sheet) push({ sheet: out.sheet });
        push({ done: true, cut: false, direct: true });
        return res.end();
      }
    }
  }

  if (String(body?.scope) === 'workspace') {
    // Both reads at once. One after the other was costing a second of waiting for no reason.
    const [whole, notes] = await Promise.all([
      db ? cachedDigest(token, () => (deps.workspaceDigest || workspaceDigest)(db)) : Promise.resolve(''),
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
  if (streaming) {
    const push = openStream();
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
