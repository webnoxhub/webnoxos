// Server side of the assistant. Pure helpers, so they can be tested without a network.
//
// The browser sends the question plus the slice of the workspace the person is already looking at. The
// server never reads the database for this, so the assistant can only ever see what that person could see
// anyway. Google AI Studio (Gemini) answers.

// Google retires model names fairly often, so the name is a setting, with a short list to fall back on and
// a last resort of asking the key itself which models it may use.
export const MODEL = process.env.GEMINI_MODEL || '';
export const FALLBACKS = ['gemini-flash-latest', 'gemini-2.5-flash', 'gemini-flash-lite-latest', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'];
export const BUSY_WAIT_MS = 1200;   // one short wait before giving a busy model up
// Gemini thinks to itself before it writes, which costs several seconds on a question this plain.
// 2.5 names take a budget, and zero turns it off. Gemini 3 and later (which is what the -latest names
// point at now) take a level instead, and their default is "medium": sending them the old budget could be
// refused, the retry then went out with no setting at all, and the model thought at length on every
// question. That was most of the wait. They are now asked for the lowest level, "minimal".
// Older names do not take either setting, so nothing goes to them.
export const TAKES_THINKING = /2\.5|-latest|gemini-[3-9]/;
const TAKES_LEVEL = /-latest|gemini-[3-9]/;
export const MAX_CONTEXT = 24_000;     // characters of workspace text sent with a question
export const MAX_QUESTION = 4_000;
export const KEEP_TURNS = 10;          // how much of the conversation goes back with each question

const JOBS = {
  ask: 'Answer questions about this workspace. Work only from the information given below. If it does not contain the answer, say so plainly and name what is missing.',
  write: 'Write or improve the text the person asks for. Give the text itself, ready to use, with no preamble and no options unless asked.',
  summary: 'Sum up what is given, shortest first: what matters, what changed, what needs doing. No padding.',
  sheet: 'Answer questions about the spreadsheet below. It is given as CSV, the first row being the headings. Do the arithmetic carefully and say which rows an answer came from. If a formula is asked for, give it in Google Sheets form, starting with =.',
};

export const HOUSE_STYLE = [
  'You are the assistant inside Webnox OS, a business management app.',
  'Be brief and plain. Short sentences, everyday words, no corporate phrasing, no em dashes.',
  'Never invent a number, a name or a date. Everything you state must come from the information given.',
  'If something is missing or unclear, say which one thing would settle it.',
].join(' ');

// What goes to the model: the house style and the job as standing instructions, then the conversation so
// far, then the new question with the page attached. Sending the earlier turns is what lets someone say
// "and the second one?" and be understood.
export function buildRequest({ job = 'ask', question = '', context = '', history = [], who = '', house = '', place = '' } = {}) {
  const work = JOBS[job] || JOBS.ask;
  const q = String(question || '').slice(0, MAX_QUESTION).trim();
  const ctx = String(context || '').slice(0, MAX_CONTEXT).trim();
  const turns = (Array.isArray(history) ? history : []).slice(-KEEP_TURNS)
    .filter((t) => t && typeof t.text === 'string' && t.text.trim() && !t.error)
    .map((t) => ({ role: t.me ? 'user' : 'model', parts: [{ text: t.text.slice(0, 4000) }] }));
  while (turns.length && turns[0].role !== 'user') turns.shift();          // a conversation starts with a person

  const head = ctx
    ? `Here is the page this person is looking at right now. Use it as the facts.\n<<<\n${ctx}\n>>>`
    : 'Nothing was sent from the page this time.';
  const ask = [head, who ? `Asked by: ${who}` : '', `Their message:\n${q}`].filter(Boolean).join('\n\n');

  const notes = String(house || '').trim();
  const rules = [HOUSE_STYLE, place ? `This workspace is ${place}.` : '', work,
    notes ? `How this business works, written by its Admin. Follow it:\n${notes.slice(0, 4000)}` : ''].filter(Boolean).join('\n\n');

  return {
    systemInstruction: { parts: [{ text: rules }] },
    contents: [...turns, { role: 'user', parts: [{ text: ask }] }],
  };
}

export function checkAsk(body) {
  const job = String(body?.job || 'ask');
  if (!JOBS[job]) return { error: 'Unknown job' };
  const question = String(body?.question || '').trim();
  if (!question) return { error: 'Type a question first.' };
  if (question.length > MAX_QUESTION) return { error: 'That question is too long.' };
  const history = Array.isArray(body?.history) ? body.history.slice(-KEEP_TURNS) : [];
  return { value: { job, question, context: String(body?.context || ''), history } };
}

// Pulls the answer out of whatever shape the API replies with, without throwing.
export function readReply(data) {
  const parts = data?.candidates?.[0]?.content?.parts;
  const text = Array.isArray(parts) ? parts.map((p) => p?.text || '').join('').trim() : '';
  if (text) return { text };
  const stop = data?.candidates?.[0]?.finishReason;
  if (stop === 'SAFETY' || stop === 'PROHIBITED_CONTENT') return { error: 'The model would not answer that one.' };
  if (stop === 'MAX_TOKENS') return { error: 'The answer was too long to finish. Ask for something narrower.' };
  if (data?.error?.message) return { error: String(data.error.message).slice(0, 300) };
  return { error: 'No answer came back.' };
}

// A Google Sheet that is shared "anyone with the link" can be read as CSV. Anything else is refused by
// Google, and we say so instead of guessing.
export function csvUrl(key, gid = '0') {
  if (!/^[a-zA-Z0-9-_]{20,}$/.test(String(key || ''))) return null;
  return `https://docs.google.com/spreadsheets/d/${key}/export?format=csv&gid=${encodeURIComponent(String(gid || '0'))}`;
}

// Keeps a sheet small enough to send, and says what was left out.
export function trimCsv(csv, maxRows = 300, maxChars = 18_000) {
  const lines = String(csv || '').split(/\r?\n/).filter((l) => l.trim());
  const kept = lines.slice(0, maxRows).join('\n').slice(0, maxChars);
  const left = lines.length - Math.min(lines.length, maxRows);
  return left > 0 ? `${kept}\n(… ${left} more rows were left out)` : kept;
}

let chosen = '';   // the model that answered last time, so the list is walked at most once

// Asks the key which models it can actually use, and takes the quickest one that can answer.
export async function listModels(key, fetcher = fetch) {
  try {
    const res = await fetcher('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': key } });
    const data = await res.json();
    if (!res.ok || !Array.isArray(data?.models)) return [];
    return data.models
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, ''))
      .filter((n) => /gemini/.test(n) && !/(vision|audio|tts|image|embedding|live)/.test(n))
      .sort((a, b) => (/flash/.test(b) - /flash/.test(a)) || a.localeCompare(b));
  } catch { return []; }
}

// Names that turned the setting down once. Asking them again with it would only waste a round trip.
const plainly = new Set();

export function genConfig(model, think = true) {
  // 1400 was cutting real answers off mid sentence, and a stream that stops looks like a fault rather
  // than a limit. This is room for a long list without letting one question run away with the clock.
  const cfg = { temperature: 0.4, maxOutputTokens: 3000 };
  if (!think || plainly.has(String(model)) || !TAKES_THINKING.test(String(model))) return cfg;
  return { ...cfg, thinkingConfig: TAKES_LEVEL.test(String(model)) ? { thinkingLevel: 'minimal' } : { thinkingBudget: 0 } };
}

// One place that turns a refusal into words a person can act on, and says whether to try another model.
function refusal(status, data, model, think = false) {
  const msg = data?.error?.message || `The model answered with ${status}.`;
  if (status === 404) return { error: `Model "${model}" is not available for this key.`, retry: true };
  if (status === 429) return { error: 'The key has hit its rate limit for now. Wait a minute and try again.', retry: false };
  if (status === 400 && /API key/i.test(msg)) return { error: 'That API key was not accepted by Google.', retry: false };
  // Some names will not take the thinking setting, and Google says only "Request contains an invalid
  // argument" about it, naming nothing. So any 400 on a request that carried the setting is worth one
  // more go without it before it is called a real failure.
  if (status === 400 && think) return { error: String(msg).slice(0, 300), retry: false, noThink: true };
  if (status === 403) return { error: 'That API key is not allowed to use this model.', retry: false };
  // The free tier gets busy. That is about this one model at this moment, so wait a beat, then try the next.
  if (status === 503 || status === 500 || /overload|high demand|unavailable/i.test(msg)) {
    return { error: 'The model is busy right now.', retry: true, busy: true };
  }
  return { error: String(msg).slice(0, 300), retry: false };
}

async function callOnce(model, request, key, fetcher, think = true) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  let res;
  try {
    res = await fetcher(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ ...request, generationConfig: genConfig(model, think) }),
    });
  } catch { return { error: 'Could not reach the model. Try again.', retry: false }; }
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (res.ok) return readReply(data);
  return refusal(res.status, data, model, think && !!genConfig(model, think).thinkingConfig);
}

// Google's streaming endpoint sends the answer in pieces, each one a `data: {json}` line. Reading them as
// they land is what lets the browser show the first words straight away instead of waiting for the lot.
export function readSse(buffer, onPiece) {
  let rest = buffer, cut;
  while ((cut = rest.indexOf('\n')) >= 0) {
    const line = rest.slice(0, cut).trim();
    rest = rest.slice(cut + 1);
    if (!line.startsWith('data:')) continue;
    const body = line.slice(5).trim();
    if (!body || body === '[DONE]') continue;
    try { onPiece(JSON.parse(body)); } catch { /* half a line, or a keep alive */ }
  }
  return rest;
}

async function streamOnce(model, request, key, fetcher, onText, think = true) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
  let res;
  try {
    res = await fetcher(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ ...request, generationConfig: genConfig(model, think) }),
    });
  } catch { return { error: 'Could not reach the model. Try again.', retry: false }; }
  if (!res.ok) {
    let data = null;
    try { data = await res.json(); } catch { /* not JSON */ }
    return refusal(res.status, data, model, think && !!genConfig(model, think).thinkingConfig);
  }
  const reader = res.body?.getReader?.();
  if (!reader) return readReply(await res.json().catch(() => null));   // no stream here: take it whole

  const decoder = new TextDecoder();
  let buffer = '', whole = '', stop = '', bad = '';
  const take = (data) => {
    const parts = data?.candidates?.[0]?.content?.parts;
    const piece = Array.isArray(parts) ? parts.map((x) => x?.text || '').join('') : '';
    if (piece) { whole += piece; onText(piece); }
    const why = data?.candidates?.[0]?.finishReason;
    if (why && why !== 'STOP') stop = why;
    if (data?.error?.message) bad = String(data.error.message);
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer = readSse(buffer + decoder.decode(value, { stream: true }), take);
    }
  } catch { if (!whole) return { error: 'The answer stopped halfway. Ask again.', retry: false }; return { text: whole.trim(), cut: true }; }

  // Words already went out, so this is an answer that stopped, not one that failed. Say which, so the
  // person is told it was cut rather than being left to wonder why it trails off.
  if (whole.trim()) return { text: whole.trim(), cut: stop === 'MAX_TOKENS' };
  if (bad) return { error: bad.slice(0, 300), retry: false };
  if (stop === 'SAFETY' || stop === 'PROHIBITED_CONTENT') return { error: 'The model would not answer that one.', retry: false };
  if (stop === 'MAX_TOKENS') return { error: 'The answer was too long to finish. Ask for something narrower.', retry: false };
  return { error: 'No answer came back.', retry: true };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const NO_KEY = 'The assistant is not set up yet. Add GEMINI_API_KEY on Vercel.';

// Walks the model names until one answers. `run(model, think)` makes the actual call, so the same walk
// serves both the whole answer and the streamed one. `sent` says whether words have already reached the
// person: once they have, moving to another model would repeat them, so the walk stops there.
async function walkModels(key, model, fetcher, run, sent = () => false) {
  const tried = new Set();
  const order = [model, chosen, ...FALLBACKS].filter((m) => m && !tried.has(m) && tried.add(m));
  let busy = false;
  const go = async (m) => {
    let out = await run(m, true);
    if (out.noThink && !sent()) { plainly.add(m); out = await run(m, false); }               // same model, plainly
    if (out.busy && !sent()) { await wait(BUSY_WAIT_MS); out = await run(m, true); }         // one more go
    if (out.busy) busy = true;
    return out;
  };
  const done = (m, out) => { if (out.text) chosen = m; return { text: out.text, cut: !!out.cut, error: sent() ? '' : out.error }; };

  for (const m of order) {
    const out = await go(m);
    if (sent() || !out.retry) return done(m, out);
  }
  for (const m of await listModels(key, fetcher)) {          // last resort: whatever this key does have
    if (tried.has(m)) continue;
    tried.add(m);
    const out = await go(m);
    if (sent() || !out.retry) return done(m, out);
  }
  if (busy) return { error: 'Google is busy on every model this key can use. Give it a minute and ask again.' };
  return { error: 'No Gemini model on this key could answer. Set GEMINI_MODEL on Vercel to one from Google AI Studio.' };
}

export async function askGemini(request, { key = process.env.GEMINI_API_KEY, model = MODEL, fetcher = fetch } = {}) {
  if (!key) return { error: NO_KEY };
  return walkModels(key, model, fetcher, (m, think) => callOnce(m, request, key, fetcher, think));
}

// The same, but the answer arrives in pieces and `onText` gets each one as it lands.
export async function streamGemini(request, { key = process.env.GEMINI_API_KEY, model = MODEL, fetcher = fetch, onText = () => {} } = {}) {
  if (!key) return { error: NO_KEY };
  let sent = false;
  const emit = (piece) => { sent = true; onText(piece); };
  return walkModels(key, model, fetcher, (m, think) => streamOnce(m, request, key, fetcher, emit, think), () => sent);
}

export const _resetModel = () => { chosen = ''; plainly.clear(); };   // for the tests
