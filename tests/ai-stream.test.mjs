// Does /api/ai really hand the pieces over as they are made, over a real socket?
import http from 'node:http';
import { makeHandler } from '../api/ai.js';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('PASS', m); } else { fail++; console.log('FAIL', m); } };

const guard = async () => ({ ok: true, me: { name: 'Haseeb', account_type: 'admin' }, workspace: { id: 'w1', name: 'Webnox Hub' },
  admin: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { ai_notes: 'We bill in PKR.' } }) }) }) }) } });

const handler = makeHandler(guard, {
  userClient: () => ({}),
  workspaceDigest: async () => 'LEADS (2 shown)\nBright Mart | open',
  streamGemini: async (request, { onText }) => {
    ok(JSON.stringify(request).includes('Bright Mart'), 'the workspace goes to the model');
    ok(JSON.stringify(request).includes('We bill in PKR'), 'so do the notes the Admin wrote');
    for (const piece of ['Two ', 'leads ', 'are open.']) { onText(piece); await new Promise((r) => setTimeout(r, 60)); }
    return { text: 'Two leads are open.' };
  },
});

const server = http.createServer((req, res) => handler(req, res));
await new Promise((r) => server.listen(0, r));
const url = `http://127.0.0.1:${server.address().port}/api/ai`;

const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
  body: JSON.stringify({ job: 'ask', question: 'how many leads?', scope: 'workspace', stream: true }) });

ok(/text\/event-stream/.test(res.headers.get('content-type') || ''), 'it answers as a stream');
ok(/no-transform/.test(res.headers.get('cache-control') || ''), 'and asks for nothing in between to rewrite it');
ok(res.headers.get('x-accel-buffering') === 'no', 'and for nothing to hold the pieces back');

const start = Date.now(), at = [];
let buffer = '', whole = '', bad = '', sawDone = false, wasCut = false;
const reader = res.body.getReader(), decoder = new TextDecoder();
for (;;) {
  const { value, done } = await reader.read();
  if (done) break;
  buffer += decoder.decode(value, { stream: true });
  let cut;
  while ((cut = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, cut).trim(); buffer = buffer.slice(cut + 1);
    if (!line.startsWith('data:')) continue;
    let o; try { o = JSON.parse(line.slice(5)); } catch { continue; }
    if (o.t) { whole += o.t; at.push(Date.now() - start); }
    if (o.error) bad = o.error;
    if (o.done) { sawDone = true; wasCut = !!o.cut; }
  }
}
ok(whole === 'Two leads are open.', 'the words come through whole: ' + whole);
ok(at.length === 3, 'in three pieces, not one lump');
ok(at[2] - at[0] > 80, 'and they arrive as they are written, not all at the end: ' + (at[2] - at[0]) + 'ms apart');
ok(!bad, 'with no error alongside');
ok(sawDone, 'and it signs off, so the browser knows the answer is whole and not a dropped line');

ok(wasCut === false, 'and says plainly that nothing was cut off');

// an answer the model had to stop early still reaches the browser, marked
{
  const cutServer = http.createServer(makeHandler(guard, { userClient: () => ({}), workspaceDigest: async () => 'LEADS',
    streamGemini: async (request, { onText }) => { onText('Here are the first twelve'); return { text: 'Here are the first twelve', cut: true }; } }));
  await new Promise((r) => cutServer.listen(0, r));
  const r2 = await fetch(`http://127.0.0.1:${cutServer.address().port}/api/ai`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
    body: JSON.stringify({ job: 'ask', question: 'list them all', scope: 'workspace', stream: true }) });
  const body = await r2.text();
  ok(/"cut":true/.test(body), 'a cut answer is flagged on the way out');
  ok(/Here are the first twelve/.test(body), 'and the part that was written still comes through');
  cutServer.close();
}

// and the old way still works for anything that cannot read a stream
const plain = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
  body: JSON.stringify({ job: 'ask', question: 'hi', scope: 'page' }) });
ok(/application\/json/.test(plain.headers.get('content-type') || ''), 'without stream it is still plain JSON');

server.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
