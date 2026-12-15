// The assistant panel. Opens from the top bar, answers from what this person can already see.
//
// Nothing is read from the database here: each question carries a short written picture of the page the
// person is on, built by `pageContext`, so the assistant can never see more than they can.
import { supabase } from './supabase.js';
import { state } from './state.js';
import { esc, icon, toast, copyText } from './ui.js';
import { cleanHtml } from './rich-text.js';

const JOBS = [
  ['ask', 'Ask', 'Questions about your workspace'],
  ['write', 'Write', 'Draft or tidy up a message'],
  ['summary', 'Summary', 'Sum up what is on this page'],
];
const STARTERS = {
  ask: ['What needs doing first today?', 'Which leads went quiet?', 'Who has the most open cards?'],
  write: ['A short follow up to this lead', 'Reply saying we need two more days', 'Turn these notes into an email'],
  summary: ['Sum up this page', 'What changed this week?', 'Give me three bullet points'],
};

let panel = null;
let talk = [];   // the conversation, kept while this tab is open

// The model writes plain text with the odd **bold** and bullet list. This turns that into simple markup,
// which `cleanHtml` then strips of anything that is not on its allow-list before it is shown.
export function mark(text) {
  const esc2 = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const lines = String(text || '').split('\n');
  let out = '', list = '';
  const closeList = () => { if (list) { out += `</${list}>`; list = ''; } };
  for (const raw of lines) {
    const line = raw.trimEnd();
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    const number = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (bullet || number) {
      const want = bullet ? 'ul' : 'ol';
      if (list !== want) { closeList(); out += `<${want}>`; list = want; }
      out += `<li>${inline(esc2((bullet || number)[1]))}</li>`;
      continue;
    }
    closeList();
    if (!line.trim()) continue;
    const head = /^#{1,3}\s+(.*)$/.exec(line);
    out += head ? `<h3>${inline(esc2(head[1]))}</h3>` : `<p>${inline(esc2(line))}</p>`;
  }
  closeList();
  return out || `<p>${esc2(text)}</p>`;
}
const inline = (v) => v
  .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
  .replace(/`([^`]+)`/g, '<code>$1</code>');

let cssDone = false;
function loadCss() {
  if (cssDone || document.querySelector('link[data-assistant-css]')) { cssDone = true; return; }
  const l = document.createElement('link');
  l.rel = 'stylesheet'; l.href = '/css/assistant.css'; l.dataset.assistantCss = '1';
  document.head.append(l);
  cssDone = true;
}

export function mountAssistant(slot) {
  if (!slot) return;
  loadCss();
  slot.innerHTML = `<button class="btn btn-ghost btn-icon as-open" title="Assistant" aria-label="Assistant">${icon('chat', 18)}</button>`;
  slot.querySelector('.as-open').addEventListener('click', toggle);
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); toggle(); }
  });
}

function toggle() { panel ? close() : open(); }
function close() { panel?.remove(); panel = null; }

function open() {
  panel = document.createElement('aside');
  panel.className = 'as-panel';
  panel.setAttribute('aria-label', 'Assistant');
  panel.innerHTML = `
    <header class="as-head">
      <b>${icon('chat', 15)} Assistant</b>
      <div class="seg as-jobs">${JOBS.map(([j, label, tip], i) =>
        `<button data-job="${j}" title="${esc(tip)}" aria-pressed="${i === 0}">${label}</button>`).join('')}</div>
      <button class="btn btn-ghost btn-icon btn-sm" data-fresh title="Start again">${icon('refresh', 15)}</button>
      <button class="btn btn-ghost btn-icon btn-sm" data-close title="Close">${icon('x', 15)}</button>
    </header>
    <div class="as-talk" id="asTalk"></div>
    <form class="as-ask">
      <textarea id="asQ" rows="2" placeholder="Ask about your workspace…" aria-label="Your question"></textarea>
      <button class="btn btn-primary btn-sm" type="submit" id="asGo">Send</button>
    </form>
    <p class="as-foot">Answers come from what you can see on this page. Check anything important.</p>`;
  document.body.append(panel);

  const talkEl = panel.querySelector('#asTalk'), ta = panel.querySelector('#asQ');
  let job = 'ask';

  function paint() {
    talkEl.innerHTML = talk.length
      ? talk.map((t) => t.me
        ? `<div class="as-me">${esc(t.text)}</div>`
        : `<div class="as-it${t.error ? ' is-bad' : ''}">${t.error ? esc(t.text) : cleanHtml(mark(t.text))}
             ${t.error ? '' : `<button class="btn btn-ghost btn-sm as-copy" data-copy="${esc(t.text)}">${icon('copy', 13)} Copy</button>`}</div>`).join('')
      : `<div class="as-start"><p class="muted">${esc(JOBS.find(([j]) => j === job)[2])}</p>
          ${(STARTERS[job] || []).map((s) => `<button type="button" class="as-chip" data-try="${esc(s)}">${esc(s)}</button>`).join('')}</div>`;
    talkEl.scrollTop = talkEl.scrollHeight;
  }
  paint();
  setTimeout(() => ta.focus(), 50);

  panel.addEventListener('click', async (e) => {
    if (e.target.closest('[data-close]')) return close();
    if (e.target.closest('[data-fresh]')) { talk = []; paint(); ta.focus(); return; }
    const j = e.target.closest('[data-job]');
    if (j) {
      job = j.dataset.job;
      panel.querySelectorAll('[data-job]').forEach((b) => b.setAttribute('aria-pressed', String(b === j)));
      ta.placeholder = job === 'write' ? 'What should I write?' : job === 'summary' ? 'What should I sum up?' : 'Ask about your workspace…';
      paint(); return;
    }
    const tryIt = e.target.closest('[data-try]');
    if (tryIt) { ta.value = tryIt.dataset.try; ta.focus(); return; }
    const cp = e.target.closest('[data-copy]');
    if (cp) toast(await copyText(cp.dataset.copy) ? 'Copied' : 'Could not copy');
  });

  panel.querySelector('.as-ask').addEventListener('submit', async (e) => {
    e.preventDefault();
    const question = ta.value.trim();
    if (!question) return;
    const go = panel.querySelector('#asGo');
    ta.value = ''; go.disabled = true; go.textContent = 'Thinking…';
    talk.push({ me: true, text: question });
    paint();
    try {
      // the earlier turns go too, so a follow up like "and the second one?" still makes sense
      const out = await askServer({ job, question, context: pageContext(), history: talk.slice(0, -1) });
      talk.push({ text: out.text || out.error, error: !!out.error });
    } catch (err) { talk.push({ text: err.message, error: true }); }
    go.disabled = false; go.textContent = 'Send';
    paint(); ta.focus();
  });

  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); panel.querySelector('.as-ask').requestSubmit(); }
    if (e.key === 'Escape') close();
  });
}

// Sends a question with the signed-in person's own token, so the server knows who is asking.
async function post(payload) {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) return null;
  return fetch('/api/ai', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
  });
}

export async function askServer(payload) {
  const res = await post(payload);
  if (!res) return { error: 'Sign in again and retry.' };
  const out = await res.json().catch(() => ({}));
  return res.ok ? out : { error: out.error || `The assistant answered with ${res.status}.` };
}

// The same question, but the answer is shown as it is written. `onText` is handed everything written so
// far, not just the new piece, so whoever is drawing it can simply replace what is on screen.
// If the stream does not come through, this quietly reads the whole answer instead.
export async function askStream(payload, onText = () => {}) {
  let res;
  try { res = await post({ ...payload, stream: true }); } catch { return { error: 'Could not reach the assistant.' }; }
  if (!res) return { error: 'Sign in again and retry.' };

  const kind = res.headers.get('content-type') || '';
  if (!res.ok || !/event-stream/i.test(kind) || !res.body?.getReader) {
    const out = await res.json().catch(() => ({}));
    if (res.ok && out.text) { onText(out.text); return { text: out.text, sheet: out.sheet || null }; }
    return { error: out.error || `The assistant answered with ${res.status}.` };
  }

  const reader = res.body.getReader(), decoder = new TextDecoder();
  let buffer = '', whole = '', bad = '', ended = false, cut = false, sheet = null;
  const take = (line) => {
    if (!line.startsWith('data:')) return;
    let o; try { o = JSON.parse(line.slice(5)); } catch { return; }
    if (o.t) { whole += o.t; onText(whole); }
    if (o.sheet?.csv) sheet = o.sheet;              // a sheet asked for in the question, ready to download
    if (o.error) bad = o.error;
    if (o.done) { ended = true; cut = cut || !!o.cut; }
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let at;
      while ((at = buffer.indexOf('\n')) >= 0) { take(buffer.slice(0, at).trim()); buffer = buffer.slice(at + 1); }
    }
  } catch { if (!whole) return { error: 'The answer stopped halfway. Ask again.' }; }
  take(buffer.trim());

  // The server signs off with a done line. Without one the connection was dropped part way through,
  // so the answer on screen is only half of what was being written. Say so rather than leave it hanging.
  if (whole.trim()) return { text: whole.trim(), cut: cut || !ended, sheet };
  return { error: bad || 'No answer came back.' };
}

// A short written picture of the page on screen, written out plainly so the model can follow it:
// which page, what the table holds, which cards sit in which list.
export function pageContext(root = document.querySelector('.content')) {
  if (!root) return '';
  const clean = (v) => String(v || '').replace(/\s+/g, ' ').trim();
  // A cell with a dropdown in it reads as every choice at once, so take the one that is picked.
  const cellText = (cell) => {
    const picks = cell.querySelectorAll('select');
    if (!picks.length) return clean(cell.innerText);
    const copy = cell.cloneNode(true);
    copy.querySelectorAll('select').forEach((s2, i) => {
      s2.replaceWith(document.createTextNode(' ' + (picks[i].selectedOptions[0]?.text || '') + ' '));
    });
    return clean(copy.textContent);
  };
  const today = new Date();
  const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const page = clean(document.getElementById('page-title')?.textContent) || clean(document.title);
  const bits = [`Page: ${page}`,
    `Workspace: ${clean(state.workspace?.name)}`,
    `Today: ${day}`];

  for (const t of root.querySelectorAll('table')) {
    const head = [...t.querySelectorAll('thead th')].map((h) => clean(h.textContent)).filter(Boolean);
    const body = [...t.querySelectorAll('tbody tr')].slice(0, 120)
      .map((r) => [...r.children].map(cellText).join(' | '))
      .filter((line) => line.replace(/[|\s]/g, ''));
    if (!body.length) continue;
    bits.push(`Table${head.length ? ` (columns: ${head.join(' | ')})` : ''}:\n${body.join('\n')}`);
  }

  // a board: each list with the cards in it
  const lists = [...root.querySelectorAll('.tb-list[data-list]')];
  if (lists.length) {
    bits.push('Board:\n' + lists.map((l) => {
      const name = clean(l.querySelector('h3')?.textContent) || 'List';
      const cards = [...l.querySelectorAll('.todo-card')].slice(0, 60)
        .map((c) => `  - ${c.querySelector('input[type=checkbox]')?.checked ? '[done] ' : ''}${clean(c.innerText)}`);
      return `${name} (${cards.length}):\n${cards.join('\n') || '  (empty)'}`;
    }).join('\n'));
  }

  const notes = [...root.querySelectorAll('.np-item')].slice(0, 40).map((n) => '- ' + clean(n.innerText));
  if (notes.length) bits.push('Notes:\n' + notes.join('\n'));

  const plan = [...root.querySelectorAll('.pl-chip')].slice(0, 80).map((n) => '- ' + clean(n.innerText));
  if (plan.length) bits.push('Planner:\n' + plan.join('\n'));

  const stats = [...root.querySelectorAll('.stat, .kpi, .tile')].slice(0, 30).map((n) => '- ' + clean(n.innerText));
  if (stats.length) bits.push('Figures on the page:\n' + stats.join('\n'));

  if (bits.length === 3) bits.push('Everything on the page:\n' + root.innerText.replace(/\n{3,}/g, '\n\n').slice(0, 8000));
  return bits.join('\n\n').slice(0, 20_000);
}
