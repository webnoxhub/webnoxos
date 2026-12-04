// The assistant's server side: what it sends, what it accepts, and how it copes when Google says no.
// Run: node tests/ai.test.mjs
import { buildPrompt, checkAsk, readReply, csvUrl, trimCsv, askGemini, listModels, _resetModel, MAX_QUESTION, MAX_CONTEXT, FALLBACKS } from '../lib/ai.js';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('PASS', m); } else { fail++; console.log('FAIL', m); } };
const reply = (text) => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) });
const fails = (status, message) => ({ ok: false, status, json: async () => ({ error: { message } }) });

console.log('\nWhat gets sent');
const p = buildPrompt({ job: 'ask', question: 'Who is behind?', context: 'Sara: 3 open cards' });
ok(p.includes('Who is behind?') && p.includes('Sara: 3 open cards'), 'the question and what the person can see both go in');
ok(/never invent/i.test(p), 'the model is told not to invent anything');
ok(buildPrompt({ job: 'sheet', question: 'x' }).includes('CSV'), 'a sheet question says the data is CSV');
ok(buildPrompt({ job: 'write', question: 'x' }).includes('ready to use'), 'a writing job asks for the text itself');
ok(buildPrompt({ question: 'x' }).includes('No workspace information'), 'with nothing to go on, it says so rather than inventing');
ok(buildPrompt({ question: 'q', context: 'z'.repeat(MAX_CONTEXT + 500) }).length < MAX_CONTEXT + 2000, 'a huge page is cut down before it is sent');

console.log('\nWhat is accepted');
ok(checkAsk({ job: 'ask', question: 'hi' }).value.question === 'hi', 'a normal question goes through');
ok(checkAsk({ question: '   ' }).error, 'an empty question is turned away');
ok(checkAsk({ job: 'delete-everything', question: 'hi' }).error === 'Unknown job', 'an unknown job is turned away');
ok(checkAsk({ question: 'x'.repeat(MAX_QUESTION + 1) }).error, 'a question past the limit is turned away');
ok(checkAsk({ question: 'hi' }).value.job === 'ask', 'no job named means a plain question');

console.log('\nReading the answer');
ok(readReply({ candidates: [{ content: { parts: [{ text: 'A' }, { text: 'B' }] } }] }).text === 'AB', 'the pieces of an answer are joined');
ok(readReply({ candidates: [{ finishReason: 'SAFETY' }] }).error, 'a refused answer comes back as a message, not a crash');
ok(/too long/i.test(readReply({ candidates: [{ finishReason: 'MAX_TOKENS' }] }).error), 'a cut-off answer says so');
ok(readReply({}).error === 'No answer came back.', 'an empty reply is handled');
ok(readReply(null).error, 'no reply at all is handled');

console.log('\nReading a sheet');
const KEY = '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms';
ok(csvUrl(KEY, '7').includes('format=csv') && csvUrl(KEY, '7').includes('gid=7'), 'a sheet is asked for as CSV, on the right tab');
ok(csvUrl('short') === null && csvUrl('') === null, 'a bad sheet id is refused');
ok(csvUrl(KEY).includes('gid=0'), 'no tab given means the first one');
const many = Array.from({ length: 500 }, (_, i) => `r${i},1`).join('\n');
const cut = trimCsv(many, 300);
ok(cut.split('\n').length <= 302 && /200 more rows/.test(cut), 'a long sheet is cut down and says how much was left out');
ok(trimCsv('a,b\n1,2') === 'a,b\n1,2', 'a short sheet is sent whole');

console.log('\nWhen Google says no');
_resetModel();
ok((await askGemini('hi', { key: '', fetcher: async () => reply('x') })).error.includes('GEMINI_API_KEY'), 'with no key it says which setting is missing');
_resetModel();
ok((await askGemini('hi', { key: 'k', fetcher: async () => fails(429, 'quota') })).error.includes('rate limit'), 'a rate limit is explained plainly');
_resetModel();
ok((await askGemini('hi', { key: 'k', fetcher: async () => fails(400, 'API key not valid') })).error.includes('not accepted'), 'a bad key is explained plainly');
_resetModel();
ok((await askGemini('hi', { key: 'k', fetcher: async () => { throw new Error('offline'); } })).error.includes('Could not reach'), 'no network is explained plainly');

console.log('\nWhen a model name has been retired');
_resetModel();
let asked = [];
const walker = async (url, init) => {
  if (!init || init.method !== 'POST') return { ok: true, status: 200, json: async () => ({ models: [{ name: 'models/gemini-9-flash', supportedGenerationMethods: ['generateContent'] }] }) };
  const name = decodeURIComponent(url.split('/models/')[1].split(':')[0]);
  asked.push(name);
  return name === 'gemini-9-flash' ? reply('found me') : fails(404, 'not found');
};
const out = await askGemini('hi', { key: 'k', model: 'gemini-gone', fetcher: walker });
ok(out.text === 'found me', 'it keeps trying and ends up on a model the key really has');
ok(asked[0] === 'gemini-gone', 'the name set on Vercel is tried first');
ok(FALLBACKS.every((f) => asked.includes(f)), 'then the known names, before asking Google for a list');
asked = [];
await askGemini('again', { key: 'k', model: '', fetcher: walker });
ok(asked[0] === 'gemini-9-flash', 'the one that worked is used first next time, so the walk happens once');

const names = await listModels('k', async () => ({ ok: true, status: 200, json: async () => ({ models: [
  { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] },
  { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
  { name: 'models/gemini-tts', supportedGenerationMethods: ['generateContent'] },
  { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
] }) }));
ok(names[0] === 'gemini-2.5-flash', 'the quickest usable model comes first: ' + names.join(', '));
ok(!names.some((n) => /tts|embedding/.test(n)), 'models that cannot answer questions are left out');
ok((await listModels('k', async () => { throw new Error('x'); })).length === 0, 'a failed list is empty, not a crash');

console.log('\nWhen Google is busy');
_resetModel();
let calls = 0;
const busyOnce = async (url, init) => {
  if (!init || init.method !== 'POST') return { ok: true, status: 200, json: async () => ({ models: [] }) };
  calls++;
  return calls === 1 ? { ok: false, status: 503, json: async () => ({ error: { message: 'The model is overloaded.' } }) } : reply('here you go');
};
const busyOut = await askGemini('hi', { key: 'k', model: 'gemini-x', fetcher: busyOnce });
ok(busyOut.text === 'here you go', 'a busy model is given one more go before moving on');
ok(calls === 2, 'and that second go is to the same model: ' + calls);

_resetModel();
const alwaysBusy = async (url, init) => (!init || init.method !== 'POST')
  ? { ok: true, status: 200, json: async () => ({ models: [] }) }
  : { ok: false, status: 503, json: async () => ({ error: { message: 'high demand' } }) };
const allBusy = await askGemini('hi', { key: 'k', fetcher: alwaysBusy });
ok(/busy/i.test(allBusy.error) && /minute/i.test(allBusy.error), 'when every model is busy it says so plainly: ' + allBusy.error);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
