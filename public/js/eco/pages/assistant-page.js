// The Assistant page: a full conversation that can see the whole workspace, not just one screen.
//
// Every question goes to /api/ai with scope 'workspace'. The server reads the workspace through the
// asker's own session, so a member only ever gets answers about what a member may see.
import { supabase } from '../supabase.js';
import { q } from '../data.js';
import { state } from '../state.js';
import { esc, icon, toast, copyText, openModal, busy } from '../ui.js';
import { cleanHtml } from '../rich-text.js';
import { askStream, mark } from '../assistant.js';

// The conversation is kept on this machine, under this person's own id, so two people sharing a computer
// never see each other's. sessionStorage lost it the moment the tab was closed or the session was renewed,
// which is why the chat kept emptying itself. localStorage keeps it, and anything older than a week goes.
const KEY = 'ehos.assistantTalk';
const WEEK = 7 * 24 * 60 * 60 * 1000;

function loadTalk(mine) {
  for (const k of Object.keys(localStorage)) {               // drop other people's and anything stale
    if (!k.startsWith(`${KEY}.`)) continue;
    try {
      const held = JSON.parse(localStorage.getItem(k) || 'null');
      if (k !== `${KEY}.${mine}` || !held || Date.now() - (held.at || 0) > WEEK) localStorage.removeItem(k);
    } catch { localStorage.removeItem(k); }
  }
  try {
    const held = JSON.parse(localStorage.getItem(`${KEY}.${mine}`) || 'null');
    if (Array.isArray(held?.talk)) return held.talk;
  } catch { /* start fresh */ }
  try { return JSON.parse(sessionStorage.getItem(KEY) || '[]'); } catch { return []; }   // carry the old one over
}
// A sheet the assistant made is a CSV file the browser saves. The byte order mark lets Excel read Urdu
// names and currency signs correctly.
function download(sheet) {
  const blob = new Blob(['\ufeff' + sheet.csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = String(sheet.name || 'sheet.csv').replace(/[^\w.-]+/g, '-');
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const MAX_KEEP_CSV = 300_000;   // a bigger sheet still downloads, it just is not kept for later

const SUGGEST = [
  ['Sales', ['How many sales does each person have?', 'Give me a sheet of my open sales', 'How many won sales do I have?']],
  ['Leads', ['Which leads are still open, and who has each one?', 'Which leads have had no contact for two weeks?', 'What is the total value sitting in the pipeline?']],
  ['Work', ['What should the team finish first this week?', 'Which tasks are past their due date?', 'Where is each project up to?']],
  ['Money', ['Which invoices are unpaid?', 'What are we billing every month right now?']],
  ['Writing', ['Write a follow up to the oldest quiet lead', 'Sum up this week for the team in five lines']],
];

export async function render({ el }) {
  const mine = state.profile?.id || 'me';
  let talk = loadTalk(mine);
  let busyNow = false;

  el.innerHTML = `
    <div class="page-head">
      <div><h1>Assistant</h1><p>Ask about anything in the workspace: leads, clients, projects, work and money.</p></div>
      <div class="actions">
        ${state.isAdmin ? `<button class="btn" id="aiNotes">${icon('settings', 15)} Teach it</button>` : ''}
        <button class="btn" id="aiFresh">${icon('refresh', 15)} Start again</button>
      </div>
    </div>
    <section class="panel ai-page">
      <div class="ai-talk" id="aiTalk"></div>
      <form class="ai-ask" id="aiForm">
        <textarea id="aiQ" rows="2" placeholder="Ask anything about the workspace…" aria-label="Your question"></textarea>
        <button class="btn btn-primary" type="submit" id="aiGo">Ask</button>
      </form>
      <p class="ai-note">${icon('info', 13)}<span>It reads the workspace with your own account, so it can only tell you what you are allowed to see. It can be wrong about numbers, so check anything you are about to send out.</span></p>
    </section>`;

  const talkEl = el.querySelector('#aiTalk'), ta = el.querySelector('#aiQ'), go = el.querySelector('#aiGo');

  // The conversation scrolls inside its own box, so the page itself must not scroll too. This class
  // pins the shell to the window and lets the box take the space that is left, which keeps the
  // second scrollbar off the right hand side. It comes off again when you leave the page.
  document.documentElement.classList.add('ai-full');
  window.scrollTo(0, 0);

  function save() {
    const keep = talk.slice(-40).map((t) => (t.sheet && t.sheet.csv.length > MAX_KEEP_CSV ? { ...t, sheet: null } : t));
    try { localStorage.setItem(`${KEY}.${mine}`, JSON.stringify({ at: Date.now(), talk: keep })); } catch { /* full */ }
    try { sessionStorage.removeItem(KEY); } catch { /* fine */ }
  }

  // An answer that was cut off still says most of what was asked, so it is kept and marked rather than
  // thrown away, and the line below tells the person it is only part of one.
  const CUT = `<p class="ai-cut">${icon('info', 12)}<span>That answer stopped before the end. Ask for a narrower slice of it, or say carry on.</span></p>`;
  const bubble = (t) => (t.me
    ? `<div class="as-me ai-in">${esc(t.text)}</div>`
    : `<div class="as-it ai-in${t.error ? ' is-bad' : ''}">${t.error ? esc(t.text) : cleanHtml(mark(t.text))}
         ${t.cut ? CUT : ''}
         ${t.error ? '' : actions(t)}</div>`);
  // Copy, and Download when the answer came with a sheet. The sheet is looked up by its place in the
  // conversation, so its contents never go through an attribute.
  function actions(t) {
    const at = talk.indexOf(t);
    const dl = t.sheet?.csv ? `<button class="btn btn-primary btn-sm as-copy" data-sheet="${at}">${icon('download', 13)} Download sheet (${Number(t.sheet.rows) || 0} rows)</button>` : '';
    return `${dl}<button class="btn btn-ghost btn-sm as-copy" data-copy="${esc(t.text)}">${icon('copy', 13)} Copy</button>`;
  }

  // While an answer is being written it sits in a bubble of its own, filled in as the words land.
  const liveBubble = () => `<div class="as-it ai-in is-live"><div class="ai-stream"></div><span class="ai-dots"><i></i><i></i><i></i></span></div>`;
  const toBottom = () => { talkEl.scrollTop = talkEl.scrollHeight; };
  const nearBottom = () => talkEl.scrollTop + talkEl.clientHeight >= talkEl.scrollHeight - 60;

  function paint() {
    talkEl.innerHTML = talk.length
      ? talk.map(bubble).join('')
      : `<div class="ai-hello">
          <span class="vt-badge">${icon('chat', 22)}</span>
          <h2>What would you like to know?</h2>
          <p class="muted">It can see leads, clients, projects, tasks, the ToDo board, the planner, invoices and the team.</p>
          ${SUGGEST.map(([group, qs]) => `<div class="ai-group"><b>${esc(group)}</b>
            ${qs.map((s) => `<button type="button" class="as-chip" data-try="${esc(s)}">${esc(s)}</button>`).join('')}</div>`).join('')}
        </div>`;
    toBottom();
  }
  paint();
  setTimeout(() => ta.focus(), 60);

  el.addEventListener('click', async (e) => {
    const tryIt = e.target.closest('[data-try]');
    if (tryIt) { ta.value = tryIt.dataset.try; ta.focus(); return; }
    const sh = e.target.closest('[data-sheet]');
    if (sh) { const t = talk[Number(sh.dataset.sheet)]; if (t?.sheet?.csv) download(t.sheet); else toast('That sheet is no longer here. Ask for it again.'); return; }
    const cp = e.target.closest('[data-copy]');
    if (cp) { toast(await copyText(cp.dataset.copy) ? 'Copied' : 'Could not copy'); return; }
    if (e.target.closest('#aiFresh')) { talk = []; save(); paint(); ta.focus(); return; }
    if (e.target.closest('#aiNotes')) teach();
  });

  el.querySelector('#aiForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const question = ta.value.trim();
    if (!question || busyNow) return;
    ta.value = ''; busyNow = true; go.disabled = true;

    // The question and an empty bubble for the answer are added on their own rather than drawing the
    // whole conversation again, so only these two rise into place and the rest stays still.
    if (!talk.length) talkEl.innerHTML = '';
    talk.push({ me: true, text: question });
    talkEl.insertAdjacentHTML('beforeend', bubble(talk[talk.length - 1]) + liveBubble());
    toBottom();
    const live = talkEl.lastElementChild, into = live.querySelector('.ai-stream');

    let out;
    try {
      // The answer is written straight into that bubble as it arrives, so there is something to read
      // after about a second instead of a blank wait for the whole thing.
      out = await askStream({ job: 'ask', question, scope: 'workspace', history: talk.slice(0, -1) }, (sofar) => {
        const follow = nearBottom();
        into.innerHTML = cleanHtml(mark(sofar));
        if (follow) toBottom();
      });
    } catch (err) { out = { error: err.message }; }

    // Finish that same bubble off in place rather than swapping a new one in, so nothing jumps.
    const answer = { text: out.text || out.error, error: !out.text, cut: !!out.cut };
    if (out.text && out.sheet?.csv) answer.sheet = out.sheet;
    talk.push(answer);
    live.classList.remove('is-live');
    live.querySelector('.ai-dots')?.remove();
    if (answer.error) { live.classList.add('is-bad'); into.textContent = answer.text; }
    else {
      into.innerHTML = cleanHtml(mark(answer.text));
      live.insertAdjacentHTML('beforeend', (answer.cut ? CUT : '') + actions(answer));
      if (answer.sheet) download(answer.sheet);      // they asked for the sheet, so it comes straight down
    }
    busyNow = false; go.disabled = false;
    save(); toBottom(); ta.focus();
  });

  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); el.querySelector('#aiForm').requestSubmit(); }
  });

  // ---- what the assistant should know about this business ----
  async function teach() {
    let now = '';
    try { now = (await q(supabase.from('app_settings').select('ai_notes').maybeSingle()))?.ai_notes || ''; } catch { /* none yet */ }
    const m = openModal({
      title: 'Teach the assistant', icon: 'settings',
      body: `<div class="form-grid">
        <p class="muted span-2" style="margin:0">Write how this business works in plain words. It goes with every question, so the assistant answers your way. For example: what each pipeline stage means, which currency you bill in, who looks after what, how you like a follow up written.</p>
        <div class="field span-2"><label for="aiNoteBox">Notes for the assistant</label>
          <textarea class="input" id="aiNoteBox" rows="10" maxlength="4000" placeholder="We bill in PKR. A lead is qualified once they give a budget. Taha handles cosmetics clients. Keep follow ups to three lines and never promise a date.">${esc(now)}</textarea></div>
        <p class="form-error span-2" id="aiNoteErr" hidden></p>
      </div>`,
      foot: `<button class="btn btn-ghost" data-cancel>Cancel</button><button class="btn btn-primary" id="aiNoteSave">Save</button>`,
    });
    m.querySelector('[data-cancel]').addEventListener('click', () => m.close());
    m.querySelector('#aiNoteSave').addEventListener('click', () => busy(m.querySelector('#aiNoteSave'), async () => {
      try {
        await q(supabase.from('app_settings').update({ ai_notes: m.querySelector('#aiNoteBox').value.trim() }).eq('workspace_id', state.profile.workspace_id));
        m.close(); toast('The assistant will follow that from now on');
      } catch (err) { const e2 = m.querySelector('#aiNoteErr'); e2.textContent = err.message; e2.hidden = false; }
    }));
  }

  return () => document.documentElement.classList.remove('ai-full');
}
