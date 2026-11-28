// Dashboard: what is waiting for me in ToDo, and what the team has planned this week.
import { supabase } from './supabase.js';
import { q } from './data.js';
import { esc, icon, emptyState } from './ui.js';
import { todayStr, addDays, dueLabel, dueState, fmtDateShort, fmtWeekday } from './time.js';
import { ensureCss, loadPeople, loadPlanner, colorOf, me, watch } from './todo-data.js';
import { fmtT, sortDay, onDay } from './todo-planner.js';

// Returns a function that stops it (call it when the page is left).
export async function mountTodoWidget(host) {
  ensureCss();
  let dead = false; let stopWatch = null;
  host.innerHTML = '<div class="grid-2" style="margin-bottom:20px"><section class="panel"><div class="panel-body muted">Loading ToDo…</div></section><section class="panel"><div class="panel-body muted">Loading planner…</div></section></div>';

  async function load() {
    const today = todayStr(); const to = addDays(today, 6);
    const [ids, planned, pl] = await Promise.all([
      q(supabase.from('todo_card_members').select('card_id').eq('user_id', me())),
      q(supabase.from('todo_planner').select('*').eq('kind', 'task').eq('done', false).contains('members', [me()]).lte('plan_date', addDays(today, 14))),
      loadPlanner(today, to),
    ]);
    const cardIds = ids.map((r) => r.card_id);
    const cards = cardIds.length ? await q(supabase.from('todo_cards').select('id, title, due_date, priority').in('id', cardIds).eq('done', false).eq('archived', false)) : [];
    if (dead) return;

    const mine = [
      ...cards.map((c) => ({ kind: 'card', id: c.id, title: c.title, due: c.due_date })),
      ...planned.map((t) => ({ kind: 'task', id: t.id, title: t.title, due: t.plan_date })),
    ].sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999') || a.title.localeCompare(b.title));
    const overdue = mine.filter((x) => x.due && dueState({ due_date: x.due }) === 'over').length;

    const week = [];
    for (let i = 0; i < 7; i++) {
      const d = addDays(today, i);
      pl.occ.filter((r) => onDay(r, d)).sort(sortDay).forEach((r) => week.push({ d, r }));
    }

    host.innerHTML = `<div class="grid-2" style="margin-bottom:20px">
      <section class="panel">
        <div class="panel-head"><div><h2>My ToDo</h2><p>${mine.length ? `${mine.length} waiting${overdue ? `, ${overdue} overdue` : ''}` : 'Cards and planner tasks assigned to you'}</p></div><a class="btn btn-sm btn-ghost" href="#/todo">Open ToDo</a></div>
        <div class="list">${mine.length ? mine.slice(0, 6).map((x) => `
          <div class="list-item clickable" ${x.kind === 'card' ? `data-todo-card="${x.id}"` : 'data-todo-plan'}>
            <div class="grow"><div class="title">${esc(x.title)}</div><div class="meta"><span class="tw-kind">${icon(x.kind === 'card' ? 'board' : 'calendar', 12)}${x.kind === 'card' ? 'Card' : 'Planner task'}</span></div></div>
            ${x.due ? `<span class="due ${dueState({ due_date: x.due })}">${esc(dueLabel(x.due))}</span>` : '<span class="muted small">No date</span>'}
          </div>`).join('') + (mine.length > 6 ? `<div class="list-item"><span class="muted small">+${mine.length - 6} more in ToDo</span></div>` : '')
          : emptyState('Nothing waiting for you', 'When someone assigns you a card or a planner task, it shows up here.')}</div>
      </section>
      <section class="panel">
        <div class="panel-head"><div><h2>Planner</h2><p>The next 7 days for the whole team</p></div><a class="btn btn-sm btn-ghost" href="#/todo?tab=planner">Open planner</a></div>
        <div class="list">${week.length ? week.slice(0, 8).map(({ d, r }) => `
          <div class="list-item clickable tw-row" data-todo-plan>
            <span class="day ${d === today ? 'today' : ''}">${d === today ? 'Today' : `${esc(fmtWeekday(d))} ${esc(fmtDateShort(d))}`}</span>
            <span class="tw-dot" style="--c:${colorOf(r.color)}"></span>
            <div class="grow"><div class="title">${esc(r.title)}</div>${!r.all_day && r.start_time ? `<div class="meta"><span>${esc(fmtT(r.start_time))}${r.end_time ? ` – ${esc(fmtT(r.end_time))}` : ''}</span></div>` : ''}</div>
            ${r.kind === 'task' ? `<span class="tw-kind">${icon('tasks', 12)}Task</span>` : ''}
          </div>`).join('') + (week.length > 8 ? `<div class="list-item"><span class="muted small">+${week.length - 8} more in the planner</span></div>` : '')
          : emptyState('Nothing planned this week', 'Add events and tasks in the planner.', '<a class="btn btn-sm" href="#/todo?tab=planner">Open planner</a>')}</div>
      </section></div>`;
  }

  host.addEventListener('click', async (e) => {
    const c = e.target.closest('[data-todo-card]');
    if (c) { const { openCard } = await import('./todo-card.js'); openCard(Number(c.dataset.todoCard), { onChange: refresh }); return; }
    if (e.target.closest('[data-todo-plan]')) location.hash = '#/todo?tab=planner';
  });
  const refresh = () => load().catch(() => {});
  try { await loadPeople(); await load(); }
  catch (e) { host.innerHTML = `<div class="form-error" style="margin-bottom:20px">ToDo did not load: ${esc(e.message)}</div>`; }
  stopWatch = watch(['todo_cards', 'todo_card_members', 'todo_planner'], refresh);
  return () => { dead = true; stopWatch?.(); };
}
