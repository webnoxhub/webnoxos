// The two public form endpoints behind one function, so the project stays inside Vercel's function count.
//   POST /api/public/form   and   POST /api/public/lead
// /api/public/workspace-brand has its own file, and an exact path always wins over this one.
import { makeFormHandler, makeLeadHandler } from '../../lib/public-form.js';

const handlers = { form: makeFormHandler(), lead: makeLeadHandler() };

export default function handler(req, res) {
  const kind = String(req.query?.kind || (req.url || '').split('?')[0].split('/').pop() || '');
  const run = handlers[kind];
  if (!run) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify({ error: 'Not found' }));
  }
  return run(req, res);
}
