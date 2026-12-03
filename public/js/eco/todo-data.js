// ToDo: shared helpers (colours, people, small dialogs, live refresh, the stylesheet).
import { supabase } from './supabase.js';
import { state } from './state.js';
import { q, loadDirectory } from './data.js';
import { addDays } from './time.js';
import { expandRows } from './todo-recur.js';
import { esc, openModal, avatar } from './ui.js';

export const COLORS = {
  blue: '#3B82F6', green: '#16A34A', amber: '#D97706', red: '#DC2626',
  violet: '#7C3AED', pink: '#DB2777', teal: '#0D9488', slate: '#64748B',
};
export const COLOR_KEYS = Object.keys(COLORS);
export const colorOf = (k) => COLORS[k] || COLORS.blue;
export const PRIORITIES = { none: 'No priority', low: 'Low', medium: 'Medium', high: 'High', urgent: 'Urgent' };

let cssDone = false;
export function ensureCss() {
  if (cssDone || document.querySelector('link[data-todo-css]')) { cssDone = true; return; }
  const l = document.createElement('link');
  l.rel = 'stylesheet'; l.href = '/css/todo.css'; l.dataset.todoCss = '1';
  document.head.append(l);
  cssDone = true;
}

// ---------- People ----------
let people = [];
export async function loadPeople() {
  const dir = await loadDirectory();
  people = dir.filter((d) => d.status === 'active').map((d) => {
    const parts = String(d.name || '').trim().split(/\s+/);
    return { id: d.id, name: d.name || 'Member', first_name: parts[0] || '', last_name: parts.slice(1).join(' '), title: d.job_title || '' };
  }).sort((a, b) => a.name.localeCompare(b.name));
  return people;
}
export const allPeople = () => people;
export const personOf = (id) => people.find((p) => p.id === id) || null;
export const nameOf = (id) => personOf(id)?.name || 'Former member';
export const av = (id, size = 'sm') => {
  const p = personOf(id);
  return `<span class="todo-av" title="${esc(p?.name || 'Former member')}">${avatar(p || { first_name: '?', last_name: '' }, size)}</span>`;
};
export const me = () => state.user.id;
export const canRemove = (row) => state.isAdmin || row?.created_by === me();

// ---------- Small dialogs ----------
export function askText({ title, label = '', value = '', confirm = 'Save', placeholder = '', multiline = false }) {
  return new Promise((resolve) => {
    let done = false;
    const m = openModal({
      title: esc(title),
      body: `<div class="field">${label ? `<label for="ask-in">${esc(label)}</label>` : ''}${multiline
        ? `<textarea id="ask-in" class="textarea" maxlength="4000" placeholder="${esc(placeholder)}">${esc(value)}</textarea>`
        : `<input id="ask-in" class="input" maxlength="300" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off">`}</div>`,
      foot: `<button class="btn" data-cancel>Cancel</button><button class="btn btn-primary" data-ok>${esc(confirm)}</button>`,
      onClose: () => { if (!done) resolve(null); },
    });
    const input = m.querySelector('#ask-in');
    const ok = () => { const v = input.value.trim(); if (!v) { input.focus(); return; } done = true; m.close(); resolve(v); };
    m.querySelector('[data-cancel]').onclick = () => m.close();
    m.querySelector('[data-ok]').onclick = ok;
    if (!multiline) input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    input.select?.();
  });
}

export function colorPicker(current, name = 'color') {
  return `<div class="todo-colors" role="radiogroup" aria-label="Colour">${COLOR_KEYS.map((k) =>
    `<button type="button" role="radio" aria-checked="${k === current}" data-color="${k}" title="${k}" style="--c:${COLORS[k]}"></button>`).join('')}</div>`;
}
// wire a colour picker: onPick(key)
export function bindColors(root, onPick) {
  root.querySelectorAll('.todo-colors').forEach((box) => box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-color]'); if (!b) return;
    box.querySelectorAll('[data-color]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    onPick?.(b.dataset.color, box);
  }));
}

// ---------- Position between two neighbours ----------
export function posBetween(prev, next) {
  if (prev == null && next == null) return 1;
  if (prev == null) return next - 1;
  if (next == null) return prev + 1;
  return (prev + next) / 2;
}

// ---------- Live refresh: when a teammate changes something, reload ----------
export function watch(tables, onChange) {
  let timer = null;
  const ch = supabase.channel(`todo-${Math.random().toString(36).slice(2)}`);
  for (const table of tables) {
    ch.on('postgres_changes', { event: '*', schema: 'public', table, filter: `workspace_id=eq.${state.workspace.id}` }, () => {
      clearTimeout(timer); timer = setTimeout(onChange, 500);
    });
  }
  ch.subscribe();
  return () => { clearTimeout(timer); supabase.removeChannel(ch); };
}

export const safeName = (n) => String(n).replace(/[^\w.\-]+/g, '_').slice(-100) || 'file';
export const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round((n || 0) / 1024))} KB`);

// Planner rows for a window, with repeating events spread over the days they fall on.
// rows = what is stored (edit these); occ = what to draw.
export async function loadPlanner(from, to) {
  const rows = await q(supabase.from('todo_planner').select('*')
    .or(`and(plan_date.gte.${addDays(from, -60)},plan_date.lte.${to}),and(repeat.neq.none,plan_date.lte.${to})`).order('plan_date'));
  return { rows, occ: expandRows(rows, from, to) };
}
export const REPEATS = { none: 'Does not repeat', daily: 'Every day', weekly: 'Every week', monthly: 'Every month', yearly: 'Every year' };

// ---------- Cards attached to planner entries ----------
// Which cards hang off each entry, for a set of entry ids: Map(planner_id -> [card, ...])
export async function loadPlannerCards(ids) {
  const map = new Map();
  if (!ids.length) return map;
  const rows = await q(supabase.from('todo_planner_cards')
    .select('planner_id, card_id, card:todo_cards(id, title, done, archived, due_date, priority, list_id, board_id)')
    .in('planner_id', ids));
  for (const r of rows) {
    if (!r.card) continue;                       // the card was deleted
    const list = map.get(r.planner_id) || [];
    list.push(r.card);
    map.set(r.planner_id, list);
  }
  for (const list of map.values()) list.sort((a, b) => Number(a.done) - Number(b.done) || a.title.localeCompare(b.title));
  return map;
}

export const attachCards = (plannerId, cardIds) =>
  q(supabase.from('todo_planner_cards').insert(cardIds.map((card_id) => ({ planner_id: plannerId, card_id }))));
export const detachCard = (plannerId, cardId) =>
  q(supabase.from('todo_planner_cards').delete().eq('planner_id', plannerId).eq('card_id', cardId));

// Every live card with the board and list it sits on, for the picker.
export async function loadCardChoices() {
  const rows = await q(supabase.from('todo_cards')
    .select('id, title, done, due_date, list:todo_lists(id, name), board:todo_boards(id, name, archived)')
    .eq('archived', false).order('updated_at', { ascending: false }).limit(400));
  return rows.filter((c) => !c.board?.archived)
    .map((c) => ({ id: c.id, title: c.title, done: c.done, due_date: c.due_date, where: `${c.board?.name || 'Board'} · ${c.list?.name || 'List'}` }));
}

// Boards and their lists, so a card can be created straight from the planner.
export async function loadBoardLists() {
  const boards = await q(supabase.from('todo_boards').select('id, name, lists:todo_lists(id, name, pos)').eq('archived', false).order('name'));
  return boards.map((b) => ({ ...b, lists: (b.lists || []).sort((x, y) => x.pos - y.pos) })).filter((b) => b.lists.length);
}

export async function createCardFor(plannerId, { list_id, board_id, title }) {
  const card = await q(supabase.from('todo_cards').insert({ list_id, board_id, title }).select('id, title, done, due_date').single());
  await attachCards(plannerId, [card.id]);
  return card;
}
