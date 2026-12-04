// ToDo: boards (Trello style), a shared planner, a notepad and the workspace's locked credentials.
import { esc, icon, toast } from '../ui.js';
import { ensureCss, loadPeople } from '../todo-data.js';

const TAB_KEY = 'ehos.todoTab';

export async function render({ el, params }) {
  ensureCss();
  const TABS = ['boards', 'planner', 'notes', 'sheets', 'vault'];
  let tab = params.get('tab') || '';
  if (!TABS.includes(tab)) { try { tab = localStorage.getItem(TAB_KEY) || 'boards'; } catch { tab = 'boards'; } }
  if (!TABS.includes(tab)) tab = 'boards';
  let stop = null; let seq = 0;

  el.innerHTML = `
    <div class="page-head todo-head">
      <div class="todo-title"><h1>ToDo</h1><p>Plan work with boards, lists and cards, keep the team's calendar, write notes, open your sheets and hold your logins safely.</p></div>
      <div class="seg todo-tabs" role="group" aria-label="ToDo">
        <button data-tab="boards" aria-pressed="false">${icon('board', 14)} Boards</button>
        <button data-tab="planner" aria-pressed="false">${icon('calendar', 14)} Planner</button>
        <button data-tab="notes" aria-pressed="false">${icon('file', 14)} Notepad</button>
        <button data-tab="sheets" aria-pressed="false">${icon('sheet', 14)} Sheets</button>
        <button data-tab="vault" aria-pressed="false">${icon('key', 14)} Credentials</button></div>
    </div>
    <div id="todo-body"></div>`;
  const bodyEl = el.querySelector('#todo-body');

  async function show(next) {
    tab = next; const mine = ++seq;
    try { localStorage.setItem(TAB_KEY, tab); } catch { /* ignore */ }
    el.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === tab)));
    if (typeof stop === 'function') { try { stop(); } catch { /* ignore */ } }
    stop = null; bodyEl.innerHTML = '';
    try {
      let c;
      if (tab === 'planner') c = await (await import('../todo-planner.js')).renderPlanner(bodyEl);
      else if (tab === 'notes') c = await (await import('../notepad.js')).renderNotepad(bodyEl);
      else if (tab === 'sheets') c = await (await import('../sheets.js')).renderSheets(bodyEl);
      else if (tab === 'vault') c = await (await import('../vault.js')).renderVault(bodyEl);
      else c = await (await import('../todo-board.js')).renderBoards(bodyEl);
      if (mine === seq) stop = c; else if (typeof c === 'function') c();
    } catch (e) { bodyEl.innerHTML = `<div class="panel"><div class="empty"><h3>This didn't load</h3><p>${esc(e.message)}</p></div></div>`; }
  }
  el.querySelector('.todo-tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b && b.dataset.tab !== tab) show(b.dataset.tab); });

  try { await loadPeople(); } catch (e) { toast(e.message, 'error'); }
  await show(tab);
  return () => { seq++; if (typeof stop === 'function') stop(); };
}
