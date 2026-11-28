// ToDo: boards (Trello style) and a shared planner. Everyone in the workspace can use both.
import { esc, icon, toast } from '../ui.js';
import { ensureCss, loadPeople } from '../todo-data.js';

const TAB_KEY = 'ehos.todoTab';

export async function render({ el, params }) {
  ensureCss();
  let tab = params.get('tab') || '';
  if (tab !== 'planner' && tab !== 'boards') { try { tab = localStorage.getItem(TAB_KEY) || 'boards'; } catch { tab = 'boards'; } }
  let stop = null; let seq = 0;

  el.innerHTML = `
    <div class="page-head">
      <div><h1>ToDo</h1><p>Plan work with boards, lists and cards, and keep the team's calendar in one place.</p></div>
      <div class="actions"><div class="seg todo-tabs" role="group" aria-label="ToDo">
        <button data-tab="boards" aria-pressed="false">${icon('board', 14)} Boards</button>
        <button data-tab="planner" aria-pressed="false">${icon('calendar', 14)} Planner</button></div></div>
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
      const c = tab === 'planner'
        ? await (await import('../todo-planner.js')).renderPlanner(bodyEl)
        : await (await import('../todo-board.js')).renderBoards(bodyEl);
      if (mine === seq) stop = c; else if (typeof c === 'function') c();
    } catch (e) { bodyEl.innerHTML = `<div class="panel"><div class="empty"><h3>This didn't load</h3><p>${esc(e.message)}</p></div></div>`; }
  }
  el.querySelector('.todo-tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b && b.dataset.tab !== tab) show(b.dataset.tab); });

  try { await loadPeople(); } catch (e) { toast(e.message, 'error'); }
  await show(tab);
  return () => { seq++; if (typeof stop === 'function') stop(); };
}
