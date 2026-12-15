// The assistant's server side: what it sends, what it accepts, and how it copes when Google says no.
// Run: node tests/ai.test.mjs
import { readFileSync } from 'node:fs';
import { buildRequest, checkAsk, readReply, csvUrl, trimCsv, askGemini, streamGemini, listModels, readSse, genConfig, _resetModel, MAX_QUESTION, MAX_CONTEXT, FALLBACKS, KEEP_TURNS } from '../lib/ai.js';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('PASS', m); } else { fail++; console.log('FAIL', m); } };
const reply = (text) => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) });
const fails = (status, message) => ({ ok: false, status, json: async () => ({ error: { message } }) });

console.log('\nWhat gets sent');
const text = (r) => JSON.stringify(r);
const one = buildRequest({ job: 'ask', question: 'Who is behind?', context: 'Sara: 3 open cards' });
ok(text(one).includes('Who is behind?') && text(one).includes('Sara: 3 open cards'), 'the question and what the person can see both go in');
ok(/never invent/i.test(one.systemInstruction.parts[0].text), 'the model is told not to invent anything');
ok(one.contents.length === 1 && one.contents[0].role === 'user', 'a first question is one turn from the person');
ok(buildRequest({ job: 'sheet', question: 'x' }).systemInstruction.parts[0].text.includes('CSV'), 'a sheet question says the data is CSV');
ok(buildRequest({ job: 'write', question: 'x' }).systemInstruction.parts[0].text.includes('ready to use'), 'a writing job asks for the text itself');
ok(text(buildRequest({ question: 'x' })).includes('Nothing was sent from the page'), 'with nothing to go on, it says so rather than inventing');
ok(text(buildRequest({ question: 'q', context: 'z'.repeat(MAX_CONTEXT + 500) })).length < MAX_CONTEXT + 3000, 'a huge page is cut down before it is sent');
ok(text(buildRequest({ question: 'q', who: 'Haseeb, admin' })).includes('Haseeb, admin'), 'the model is told who is asking');

console.log('\nWhat the Admin taught it');
const taught = buildRequest({ question: 'x', house: 'We bill in PKR. Keep follow ups to three lines.', place: 'Webnox Hub' });
ok(taught.systemInstruction.parts[0].text.includes('We bill in PKR'), 'the notes the Admin wrote go with every question');
ok(taught.systemInstruction.parts[0].text.includes('Webnox Hub'), 'the model is told which workspace this is');
ok(!buildRequest({ question: 'x' }).systemInstruction.parts[0].text.includes('How this business works'), 'with no notes written, nothing extra is added');

console.log('\nThe conversation so far');
const chat = buildRequest({
  question: 'and the second one?',
  history: [{ me: true, text: 'name three leads' }, { text: 'Bright Mart, Kiran, Noor' }],
});
ok(chat.contents.length === 3, 'the earlier turns go back with the new question');
ok(chat.contents[0].role === 'user' && chat.contents[1].role === 'model', 'each turn is marked as the person or the model');
ok(chat.contents[2].parts[0].text.includes('and the second one?'), 'the new question comes last');
const long = buildRequest({ question: 'x', history: Array.from({ length: 40 }, (_, i) => ({ me: i % 2 === 0, text: 't' + i })) });
ok(long.contents.length <= KEEP_TURNS + 1, 'only the recent turns go, so an old conversation does not grow forever');
const started = buildRequest({ question: 'x', history: [{ text: 'a model line with no question before it' }, { me: true, text: 'hi' }, { text: 'hello' }] });
ok(started.contents[0].role === 'user', 'a conversation always starts with the person, never the model');
const noErr = buildRequest({ question: 'x', history: [{ me: true, text: 'hi' }, { text: 'Google is busy', error: true }] });
ok(noErr.contents.length === 2, 'an error message is not fed back as if the model had said it');

console.log('\nWhat is accepted');
ok(checkAsk({ job: 'ask', question: 'hi' }).value.question === 'hi', 'a normal question goes through');
ok(checkAsk({ question: 'hi', history: 'not a list' }).value.history.length === 0, 'a history that is not a list is ignored, not a crash');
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
ok((await askGemini({ contents: [] }, { key: '', fetcher: async () => reply('x') })).error.includes('GEMINI_API_KEY'), 'with no key it says which setting is missing');
_resetModel();
ok((await askGemini({ contents: [] }, { key: 'k', fetcher: async () => fails(429, 'quota') })).error.includes('rate limit'), 'a rate limit is explained plainly');
_resetModel();
ok((await askGemini({ contents: [] }, { key: 'k', fetcher: async () => fails(400, 'API key not valid') })).error.includes('not accepted'), 'a bad key is explained plainly');
_resetModel();
ok((await askGemini({ contents: [] }, { key: 'k', fetcher: async () => { throw new Error('offline'); } })).error.includes('Could not reach'), 'no network is explained plainly');

console.log('\nWhen a model name has been retired');
_resetModel();
let asked = [];
const walker = async (url, init) => {
  if (!init || init.method !== 'POST') return { ok: true, status: 200, json: async () => ({ models: [{ name: 'models/gemini-9-flash', supportedGenerationMethods: ['generateContent'] }] }) };
  const name = decodeURIComponent(url.split('/models/')[1].split(':')[0]);
  asked.push(name);
  return name === 'gemini-9-flash' ? reply('found me') : fails(404, 'not found');
};
const out = await askGemini({ contents: [] }, { key: 'k', model: 'gemini-gone', fetcher: walker });
ok(out.text === 'found me', 'it keeps trying and ends up on a model the key really has');
ok(asked[0] === 'gemini-gone', 'the name set on Vercel is tried first');
ok(FALLBACKS.every((f) => asked.includes(f)), 'then the known names, before asking Google for a list');
asked = [];
await askGemini({ contents: [] }, { key: 'k', model: '', fetcher: walker });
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
const busyOut = await askGemini({ contents: [] }, { key: 'k', model: 'gemini-x', fetcher: busyOnce });
ok(busyOut.text === 'here you go', 'a busy model is given one more go before moving on');
ok(calls === 2, 'and that second go is to the same model: ' + calls);

_resetModel();
const alwaysBusy = async (url, init) => (!init || init.method !== 'POST')
  ? { ok: true, status: 200, json: async () => ({ models: [] }) }
  : { ok: false, status: 503, json: async () => ({ error: { message: 'high demand' } }) };
const allBusy = await askGemini({ contents: [] }, { key: 'k', fetcher: alwaysBusy });
ok(/busy/i.test(allBusy.error) && /minute/i.test(allBusy.error), 'when every model is busy it says so plainly: ' + allBusy.error);


console.log('\nThinking is turned off, where the model takes the setting');
ok(genConfig('gemini-2.5-flash').thinkingConfig.thinkingBudget === 0, 'a 2.5 model is told not to think first');
ok(genConfig('gemini-flash-latest').thinkingConfig.thinkingLevel === 'minimal' && genConfig('gemini-flash-latest').thinkingConfig.thinkingBudget === undefined, 'a -latest name (Gemini 3 now) is asked for the lowest thinking level, not the old budget');
ok(genConfig('gemini-3.6-flash').thinkingConfig.thinkingLevel === 'minimal', 'and so is any Gemini 3 or later name');
ok(!genConfig('gemini-2.0-flash').thinkingConfig, 'an older name is not sent a setting it does not know');
ok(!genConfig('gemini-2.5-flash', false).thinkingConfig, 'and it can be left off on purpose');
ok(genConfig('gemini-2.5-flash').temperature === 0.4, 'the rest of the settings are still there');

_resetModel();
{
  let bodies = [];
  const fetcher = async (url, init) => {
    bodies.push(JSON.parse(init.body));
    // Google's own words when a model will not take the setting. It names nothing, which is the whole problem.
    if (bodies.length === 1) return { ok: false, status: 400, json: async () => ({ error: { message: 'Request contains an invalid argument.' } }) };
    return reply('fine');
  };
  const out = await askGemini({ contents: [] }, { key: 'k', model: 'gemini-2.5-flash', fetcher });
  ok(out.text === 'fine', 'a plain 400 on a request carrying the thinking setting is tried again without it');
  ok(bodies.length === 2 && bodies[0].generationConfig.thinkingConfig && !bodies[1].generationConfig.thinkingConfig, 'and the second go is to the same model, plainly');
  ok(!genConfig('gemini-2.5-flash').thinkingConfig, 'and that model is not asked with it again');
  _resetModel();
  ok(genConfig('gemini-2.5-flash').thinkingConfig, 'until a fresh start');
}
_resetModel();
{
  let tries = 0;
  const fetcher = async () => { tries++; return { ok: false, status: 400, json: async () => ({ error: { message: 'Request contains an invalid argument.' } }) }; };
  const out = await askGemini({ contents: [] }, { key: 'k', model: 'gemini-2.5-flash', fetcher });
  ok(tries === 2, 'a 400 that is really a 400 is not retried for ever');
  ok(/invalid argument/i.test(out.error), 'and the real message is what comes back');
}
_resetModel();
{
  let bodies = [];
  const fetcher = async (url, init) => { bodies.push(JSON.parse(init.body)); return reply('fine'); };
  await askGemini({ contents: [] }, { key: 'k', model: 'gemini-2.0-flash', fetcher });
  ok(!bodies[0].generationConfig.thinkingConfig, 'an older name is never sent the setting in the first place');
  ok(bodies.length === 1, 'so it answers first time');
}

console.log('\nReading the stream Google sends');
{
  const seen = [];
  const rest = readSse('data: {"a":1}\n\ndata: {"a":2}\ndata: {"a"', (o) => seen.push(o.a));
  ok(seen.join(',') === '1,2', 'each finished line is read');
  ok(rest === 'data: {"a"', 'half a line is kept back for the next piece');
  const two = [];
  readSse(': a keep alive\ndata: [DONE]\ndata: {"a":3}\n', (o) => two.push(o.a));
  ok(two.join(',') === '3', 'keep alives and the end marker are skipped');
  let broke = false;
  try { readSse('data: not json\n', () => { broke = true; }); } catch { broke = true; }
  ok(!broke, 'a line that is not readable is passed over, not thrown');
}

console.log('\nStreaming an answer');
const stream = (...chunks) => ({
  ok: true, status: 200,
  body: { getReader: () => { let i = 0; const e = new TextEncoder();
    return { read: async () => (i < chunks.length ? { value: e.encode(chunks[i++]), done: false } : { value: undefined, done: true }) }; } },
});
const piece = (t, finish) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: t }] }, ...(finish ? { finishReason: finish } : {}) }] })}\n\n`;

_resetModel();
{
  const got = [];
  const out = await streamGemini({ contents: [] }, { key: 'k', model: 'm', fetcher: async () => stream(piece('Hello '), piece('there.', 'STOP')), onText: (t) => got.push(t) });
  ok(got.join('') === 'Hello there.', 'the words arrive in pieces as they are written');
  ok(got.length === 2, 'and each piece is handed over on its own, not held to the end');
  ok(out.text === 'Hello there.', 'the whole answer comes back too');
}
_resetModel();
{
  const out = await streamGemini({ contents: [] }, { key: 'k', model: 'm', fetcher: async () => stream('data: {"candidates":[{"finishReason":"SAFETY"}]}\n\n') });
  ok(/would not answer/i.test(out.error), 'a refusal is explained rather than left blank');
}
_resetModel();
{
  let calls = 0;
  const fetcher = async () => { calls++; return calls === 1 ? { ok: false, status: 404, json: async () => ({}) } : stream(piece('ok')); };
  const out = await streamGemini({ contents: [] }, { key: 'k', model: 'gone', fetcher });
  ok(out.text === 'ok', 'a missing model name moves on to the next one');
}
_resetModel();
{
  let calls = 0;
  const fetcher = async () => { calls++; return calls === 1 ? stream(piece('half ')) : stream(piece('again')); };
  const out = await streamGemini({ contents: [] }, { key: 'k', model: 'm', fetcher });
  ok(calls === 1 && out.text === 'half', 'once words have reached the person it never starts over on another model');
}
_resetModel();
ok(/not set up yet/i.test((await streamGemini({}, { key: '' })).error), 'with no key it says what is missing');


console.log('\nThe notes an Admin writes can actually be saved');
{
  const schema = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
  const sql = readFileSync(new URL('../supabase/20261206_ai_notes_grant.sql', import.meta.url), 'utf8');
  ok(schema.includes(sql.trim()), 'the migration is in schema.sql, so a fresh database gets it too');
  ok(/add column if not exists ai_notes/.test(schema), 'the column is there');
  // Writes to this table are granted column by column, so a new column needs its own grant or every
  // save comes back as "You don't have permission to do that", even for an Admin.
  ok(/grant update \(ai_notes\) on public\.app_settings to authenticated;/.test(schema), 'and the column is granted, not just created');
  ok(/create policy settings_admin_update on public\.app_settings/.test(schema), 'the row policy still decides who may write');
}


console.log('\nAn answer that stops part way is kept and marked, not thrown away');
_resetModel();
{
  const half = (t, why) => ({ ok: true, status: 200, body: { getReader: () => { let i = 0; const e = new TextEncoder();
    const lines = [`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: t }] }, finishReason: why }] })}\n\n`];
    return { read: async () => (i < lines.length ? { value: e.encode(lines[i++]), done: false } : { value: undefined, done: true }) }; } } });
  const out = await streamGemini({ contents: [] }, { key: 'k', model: 'm', fetcher: async () => half('Here are the first twelve', 'MAX_TOKENS') });
  ok(out.text === 'Here are the first twelve', 'the part that did arrive is kept');
  ok(out.cut === true, 'and it is marked as cut short');
  ok(!out.error, 'it is not reported as a failure, because it is not one');
}
_resetModel();
{
  const whole = (t) => ({ ok: true, status: 200, body: { getReader: () => { let i = 0; const e = new TextEncoder();
    const lines = [`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: t }] }, finishReason: 'STOP' }] })}\n\n`];
    return { read: async () => (i < lines.length ? { value: e.encode(lines[i++]), done: false } : { value: undefined, done: true }) }; } } });
  const out = await streamGemini({ contents: [] }, { key: 'k', model: 'm', fetcher: async () => whole('All of it.') });
  ok(out.cut === false, 'a finished answer is not marked');
}
ok(genConfig('gemini-2.5-flash').maxOutputTokens === 3000, 'there is room for a long answer now');

_resetModel();
{
  // the same must hold for the streamed path, which is the one the Assistant page uses
  let bodies = [];
  const fetcher = async (url, init) => {
    bodies.push(JSON.parse(init.body));
    if (bodies.length === 1) return { ok: false, status: 400, json: async () => ({ error: { message: 'Request contains an invalid argument.' } }) };
    return stream(piece('hello', 'STOP'));
  };
  const out = await streamGemini({ contents: [] }, { key: 'k', model: 'gemini-2.5-flash', fetcher });
  ok(out.text === 'hello', 'the streamed path recovers from that 400 the same way');
  ok(bodies.length === 2 && !bodies[1].generationConfig.thinkingConfig, 'by dropping the setting, not by changing model');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
