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

let panel = null, talk = [];

// The model writes plain text with the odd **bold** and bullet list. This turns that into simple markup,
// which `cleanHtml` then strips of anything that is not on its allow-list before it is shown.
function mark(text) {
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
      const out = await askServer({ job, question, context: pageContext() });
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
export async function askServer(payload) {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) return { error: 'Sign in again and retry.' };
  const res = await fetch('/api/ai', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
  });
  const out = await res.json().catch(() => ({}));
  return res.ok ? out : { error: out.error || `The assistant answered with ${res.status}.` };
}

// A short written picture of the page on screen: headings, table rows, cards and plain text.
export function pageContext(root = document.querySelector('.content')) {
  if (!root) return '';
  const bits = [`Workspace: ${state.workspace?.name || ''}. Looking at: ${document.title}. Today: ${new Date().toISOString().slice(0, 10)}.`];
  for (const t of root.querySelectorAll('table')) {
    const rows = [...t.querySelectorAll('tr')].slice(0, 60)
      .map((r) => [...r.children].map((c) => c.innerText.replace(/\s+/g, ' ').trim()).join(' | '))
      .filter(Boolean);
    if (rows.length > 1) bits.push(rows.join('\n'));
  }
  const cards = [...root.querySelectorAll('.todo-card, .np-item, .pl-chip')].slice(0, 80)
    .map((c) => c.innerText.replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (cards.length) bits.push(cards.join('\n'));
  if (bits.length === 1) bits.push(root.innerText.replace(/\n{3,}/g, '\n\n').slice(0, 6000));
  return bits.join('\n\n').slice(0, 20_000);
}
