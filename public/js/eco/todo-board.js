// ToDo: boards with lists and cards. Drag a card to move it; click it to open.
import { supabase } from './supabase.js';
import { q } from './data.js';
import { esc, icon, confirmDialog, openModal, toast, emptyState, loadingBlock } from './ui.js';
import { dueLabel, dueState, todayStr, addDays, fmtDateShort } from './time.js';
import { colorOf, colorPicker, bindColors, askText, av, me, canRemove, posBetween, watch, allPeople } from './todo-data.js';
import { openCard } from './todo-card.js';

const KEY = 'ehos.todoBoard';
const byPos = (a, b) => (a.pos - b.pos) || (a.id - b.id);

export async function renderBoards(el) {
  let boards = []; let boardId = null; let lists = []; let cards = [];
  let assigned = new Map(); let stats = new Map();
  const f = { q: '', who: '', due: '', hideDone: false };
  let dragging = null; let stopWatch = null; let dead = false;

  el.innerHTML = `<div id="tb-top"></div><div id="tb-body">${loadingBlock(4)}</div>`;

  // The lists fill whatever room is left under the toolbars, so cards have space and nothing is wasted below.
  let fitQueued = false;
  function fit() {
    fitQueued = false;
    const lists = el.querySelector('.tb-lists');
    if (!lists) return;
    const room = Math.round(window.innerHeight - lists.getBoundingClientRect().top - 18);
    lists.style.height = room > 280 ? room + 'px' : '';
  }
  const refit = () => { if (!fitQueued) { fitQueued = true; requestAnimationFrame(fit); } };
  window.addEventListener('resize', refit);
  const top = el.querySelector('#tb-top'); const box = el.querySelector('#tb-body');

  async function loadBoards() {
    boards = await q(supabase.from('todo_boards').select('*').eq('archived', false).order('created_at'));
    if (!boards.length) {
      const b = await q(supabase.from('todo_boards').insert({ name: 'General' }).select().single());
      await q(supabase.from('todo_lists').insert(['To do', 'In progress', 'Done'].map((name, i) => ({ board_id: b.id, name, pos: i + 1 }))));
      boards = [b];
    }
    let saved = null; try { saved = Number(localStorage.getItem(KEY)); } catch { /* ignore */ }
    if (!boards.some((b) => b.id === boardId)) boardId = boards.some((b) => b.id === saved) ? saved : boards[0].id;
  }

  async function loadBoard() {
    lists = await q(supabase.from('todo_lists').select('*').eq('board_id', boardId).order('pos'));
    cards = await q(supabase.from('todo_cards').select('*').eq('board_id', boardId).eq('archived', false).order('pos'));
    assigned = new Map(); stats = new Map();
    const ids = cards.map((c) => c.id);
    for (const id of ids) stats.set(id, { chk: 0, chkDone: 0, comments: 0, files: 0 });
    if (!ids.length) return;
    const [mem, its, com, fil] = await Promise.all([
      q(supabase.from('todo_card_members').select('card_id, user_id').in('card_id', ids)),
      q(supabase.from('todo_check_items').select('card_id, done').in('card_id', ids)),
      q(supabase.from('todo_comments').select('card_id').in('card_id', ids)),
      q(supabase.from('todo_files').select('card_id').in('card_id', ids)),
    ]);
    for (const r of mem) { if (!assigned.has(r.card_id)) assigned.set(r.card_id, []); assigned.get(r.card_id).push(r.user_id); }
    for (const r of its) { const s = stats.get(r.card_id); if (s) { s.chk++; if (r.done) s.chkDone++; } }
    for (const r of com) { const s = stats.get(r.card_id); if (s) s.comments++; }
    for (const r of fil) { const s = stats.get(r.card_id); if (s) s.files++; }
  }

  async function reload(showLoading = false) {
    if (dead) return;
    try {
      if (showLoading) box.innerHTML = loadingBlock(4);
      await loadBoards(); await loadBoard();
      if (dead) return;
      drawTop(); draw();
    } catch (e) { box.innerHTML = emptyState("This board didn't load", e.message, '<button class="btn" id="retry">Try again</button>'); box.querySelector('#retry')?.addEventListener('click', () => reload(true)); }
  }
  // a teammate changed something: refresh, but never while you are typing, dragging or have a window open
  const soft = () => {
    if (dead) return;
    if (dragging || document.querySelector('.modal, .tb-add-form, .todo-pop')) { setTimeout(soft, 2500); return; }
    reload();
  };

  const board = () => boards.find((b) => b.id === boardId);

  function drawTop() {
    const b = board();
    top.innerHTML = `<div class="tb-bar">
      <select class="select" id="tb-board" style="width:auto;max-width:240px" aria-label="Board">${boards.map((x) => `<option value="${x.id}" ${x.id === boardId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
      <button class="btn btn-sm" id="tb-new">${icon('plus', 13)}New board</button>
      <button class="btn btn-sm btn-ghost" id="tb-edit">${icon('settings', 13)}Edit board</button>
      <button class="btn btn-sm btn-ghost" id="tb-arch">${icon('folder', 13)}Archived</button>
      <span class="grow"></span>
      <div class="search" style="min-width:180px">${icon('search', 15)}<input class="input" id="tb-q" placeholder="Search cards" aria-label="Search cards" value="${esc(f.q)}"></div>
      <select class="select" id="tb-who" style="width:auto" aria-label="Assigned to">
        <option value="">Everyone</option><option value="me" ${f.who === 'me' ? 'selected' : ''}>Assigned to me</option><option value="none" ${f.who === 'none' ? 'selected' : ''}>Unassigned</option>
        ${allPeople().map((p) => `<option value="${p.id}" ${f.who === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
      <select class="select" id="tb-due" style="width:auto" aria-label="Due date">
        <option value="">Any due date</option><option value="over" ${f.due === 'over' ? 'selected' : ''}>Overdue</option><option value="week" ${f.due === 'week' ? 'selected' : ''}>Due in 7 days</option><option value="none" ${f.due === 'none' ? 'selected' : ''}>No due date</option></select>
      <label class="row small" style="gap:6px;cursor:pointer"><input type="checkbox" id="tb-hide" ${f.hideDone ? 'checked' : ''}>Hide done</label>
    </div>`;
    if (b) top.querySelector('#tb-board').style.borderLeft = `4px solid ${colorOf(b.color)}`;
  }

  const visible = (c) => {
    if (f.hideDone && c.done) return false;
    if (f.q && !(`${c.title} ${c.description || ''}`.toLowerCase().includes(f.q.toLowerCase()))) return false;
    if (f.due === 'none') { if (c.due_date) return false; }
    else if (f.due) {
      const t = todayStr();
      if (!c.due_date || c.done) return false;
      if (f.due === 'over' && c.due_date >= t) return false;
      if (f.due === 'week' && (c.due_date < t || c.due_date > addDays(t, 7))) return false;
    }
    const a = assigned.get(c.id) || [];
    if (f.who === 'me') return a.includes(me());
    if (f.who === 'none') return !a.length;
    if (f.who) return a.includes(f.who);
    return true;
  };

  function cardHTML(c) {
    const s = stats.get(c.id) || {}; const a = assigned.get(c.id) || [];
    const ds = c.due_date ? dueState({ due_date: c.due_date, status: c.done ? 'completed' : '' }) : '';
    return `<div class="todo-card ${c.done ? 'is-done' : ''}" draggable="true" data-card="${c.id}" tabindex="0" role="button" aria-label="${esc(c.title)}">
      ${c.labels?.length ? `<div class="todo-labels">${c.labels.map((k) => `<i style="--c:${colorOf(k)}"></i>`).join('')}</div>` : ''}
      <div class="row-top"><input type="checkbox" class="todo-tick" ${c.done ? 'checked' : ''} aria-label="Done"><div class="tt">${esc(c.title)}</div></div>
      <div class="todo-meta">
        ${c.due_date ? `<span class="due ${ds}">${icon('calendar', 12)}${esc(dueLabel(c.due_date))}</span>` : ''}
        ${c.priority !== 'none' ? `<span class="prio ${esc(c.priority)}">${icon('flag', 12)}${esc(c.priority)}</span>` : ''}
        ${s.chk ? `<span class="m ${s.chk === s.chkDone ? 'ok' : ''}">${icon('tasks', 12)}${s.chkDone}/${s.chk}</span>` : ''}
        ${c.description ? `<span class="m" title="Has a description">${icon('edit', 12)}</span>` : ''}
        ${s.comments ? `<span class="m">${icon('chat', 12)}${s.comments}</span>` : ''}
        ${s.files ? `<span class="m">${icon('paperclip', 12)}${s.files}</span>` : ''}
        <span class="grow"></span>
        ${a.length ? `<span class="todo-avs">${a.slice(0, 4).map((id) => av(id)).join('')}</span>` : ''}
      </div></div>`;
  }

  function draw() {
    if (!board()) return;
    box.innerHTML = `<div class="tb-lists">
      ${lists.map((l) => {
        const cs = cards.filter((c) => c.list_id === l.id).sort(byPos);
        const shown = cs.filter(visible);
        return `<section class="tb-list" data-list="${l.id}" aria-label="${esc(l.name)}">
          <div class="tb-list-head"><h3 data-act="rename-list" title="Rename">${esc(l.name)}</h3><span class="count">${shown.length}${shown.length !== cs.length ? `/${cs.length}` : ''}</span>
            <div class="tb-menu"><button class="btn btn-ghost btn-icon btn-sm" data-act="list-menu" aria-label="List menu" aria-haspopup="true">${icon('menu', 14)}</button></div></div>
          <div class="tb-cards">${shown.map(cardHTML).join('')}</div>
          <div class="tb-add" data-add="${l.id}"><button class="btn btn-ghost btn-sm tb-add-btn" data-act="add-card">${icon('plus', 14)}Add a card</button></div>
        </section>`;
      }).join('')}
      <div class="tb-newlist"><div class="tb-list" style="width:auto">
        <div class="tb-add" id="newlist"><button class="btn btn-ghost btn-sm tb-add-btn" data-act="add-list">${icon('plus', 14)}Add a list</button></div></div></div>
    </div>`;
    refit();
  }

  // ---------- toolbar ----------
  top.addEventListener('change', async (e) => {
    const t = e.target;
    if (t.id === 'tb-board') { boardId = Number(t.value); try { localStorage.setItem(KEY, String(boardId)); } catch { /* ignore */ } await loadBoard(); drawTop(); draw(); }
    if (t.id === 'tb-who') { f.who = t.value; draw(); }
    if (t.id === 'tb-due') { f.due = t.value; draw(); }
    if (t.id === 'tb-hide') { f.hideDone = t.checked; draw(); }
  });
  top.addEventListener('input', (e) => { if (e.target.id === 'tb-q') { f.q = e.target.value; draw(); } });
  top.addEventListener('click', async (e) => {
    if (e.target.closest('#tb-new')) {
      const name = await askText({ title: 'New board', label: 'Board name', confirm: 'Create', placeholder: 'e.g. Website launch' });
      if (!name) return;
      try {
        const b = await q(supabase.from('todo_boards').insert({ name }).select().single());
        await q(supabase.from('todo_lists').insert(['To do', 'In progress', 'Done'].map((n, i) => ({ board_id: b.id, name: n, pos: i + 1 }))));
        boardId = b.id; try { localStorage.setItem(KEY, String(b.id)); } catch { /* ignore */ }
        await reload();
      } catch (err) { toast(err.message, 'error'); }
    }
    if (e.target.closest('#tb-edit')) editBoard();
    if (e.target.closest('#tb-arch')) openArchive();
  });

  async function openArchive() {
    let rows;
    try { rows = await q(supabase.from('todo_cards').select('id, title, list_id, due_date, created_by, updated_at').eq('board_id', boardId).eq('archived', true).order('updated_at', { ascending: false })); }
    catch (err) { toast(err.message, 'error'); return; }
    const listName = (id) => lists.find((l) => l.id === id)?.name || 'a list';
    const rowHTML = (r) => `<div class="tc-file" data-arch="${r.id}"><div class="grow"><b>${esc(r.title)}</b><small>in ${esc(listName(r.list_id))}${r.due_date ? ` · due ${esc(fmtDateShort(r.due_date))}` : ''}</small></div>
      <button class="btn btn-sm" data-restore>Restore</button>${canRemove(r) ? `<button class="btn btn-ghost btn-icon btn-sm" data-del aria-label="Delete forever">${icon('trash', 13)}</button>` : ''}</div>`;
    const m = openModal({ title: 'Archived cards', body: rows.length ? rows.map(rowHTML).join('') : '<p class="muted">Nothing archived on this board.</p>', foot: '<button class="btn" data-close2>Close</button>', onClose: () => reload() });
    m.querySelector('[data-close2]').onclick = () => m.close();
    m.addEventListener('click', async (e) => {
      const row = e.target.closest('[data-arch]'); if (!row) return;
      const id = Number(row.dataset.arch);
      try {
        if (e.target.closest('[data-restore]')) { await q(supabase.from('todo_cards').update({ archived: false }).eq('id', id)); row.remove(); toast('Card restored'); }
        if (e.target.closest('[data-del]')) {
          const ok = await confirmDialog({ title: 'Delete this card forever?', confirm: 'Delete', danger: true });
          if (!ok) return;
          const paths = (await q(supabase.from('todo_files').select('storage_path').eq('card_id', id))).map((r) => r.storage_path);
          await q(supabase.from('todo_cards').delete().eq('id', id));
          if (paths.length) await supabase.storage.from('todo-files').remove(paths);
          row.remove();
        }
      } catch (err) { toast(err.message, 'error'); }
    });
  }

  function editBoard() {
    const b = board(); let color = b.color;
    const m = openModal({
      title: 'Edit board',
      body: `<div class="field"><label for="eb-name">Name</label><input id="eb-name" class="input" maxlength="120" value="${esc(b.name)}"></div>
        <div class="field"><label>Colour</label>${colorPicker(color)}</div>`,
      foot: `${canRemove(b) ? '<button class="btn btn-danger" data-del style="margin-right:auto">Delete board</button>' : ''}<button class="btn" data-archive>Archive</button><button class="btn btn-primary" data-save>Save</button>`,
    });
    bindColors(m, (k) => { color = k; });
    m.querySelector('[data-save]').onclick = async () => {
      const name = m.querySelector('#eb-name').value.trim(); if (!name) return;
      try { await q(supabase.from('todo_boards').update({ name, color }).eq('id', b.id)); m.close(); await reload(); } catch (err) { toast(err.message, 'error'); }
    };
    m.querySelector('[data-archive]').onclick = async () => {
      if (boards.length < 2) { toast('Keep at least one board. Create another one first.', 'error'); return; }
      try { await q(supabase.from('todo_boards').update({ archived: true }).eq('id', b.id)); m.close(); await reload(); } catch (err) { toast(err.message, 'error'); }
    };
    m.querySelector('[data-del]')?.addEventListener('click', async () => {
      if (boards.length < 2) { toast('Keep at least one board. Create another one first.', 'error'); return; }
      m.close();
      const ok = await confirmDialog({ title: `Delete "${b.name}"?`, text: 'All its lists, cards, checklists, comments and files are deleted. This cannot be undone.', confirm: 'Delete board', danger: true });
      if (!ok) return;
      try { await deleteWithFiles(() => q(supabase.from('todo_boards').delete().eq('id', b.id)), { board: b.id }); boardId = null; await reload(); } catch (err) { toast(err.message, 'error'); }
    });
  }

  // Remove the rows first (the database decides who may), then the stored files.
  async function deleteWithFiles(del, { board: bid, list: lid }) {
    let cq = supabase.from('todo_cards').select('id'); cq = bid ? cq.eq('board_id', bid) : cq.eq('list_id', lid);
    const ids = (await q(cq)).map((c) => c.id);
    const paths = ids.length ? (await q(supabase.from('todo_files').select('storage_path').in('card_id', ids))).map((r) => r.storage_path) : [];
    await del();
    if (paths.length) await supabase.storage.from('todo-files').remove(paths);
  }

  // ---------- board area ----------
  function closePops() { box.querySelectorAll('.todo-pop').forEach((p) => p.remove()); }
  const outside = (e) => { if (!e.target.closest('.tb-menu')) closePops(); };
  document.addEventListener('click', outside);

  function openAddCard(wrap) {
    const listId = Number(wrap.dataset.add);
    wrap.innerHTML = `<form class="tb-add-form tb-add"><textarea class="textarea" maxlength="300" placeholder="Card title, then Enter" aria-label="Card title"></textarea>
      <div class="row"><button class="btn btn-primary btn-sm" type="submit">Add card</button><button class="btn btn-ghost btn-sm" type="button" data-cancel>Cancel</button></div></form>`;
    const form = wrap.querySelector('form'); const ta = form.querySelector('textarea'); ta.focus();
    wrap.scrollIntoView({ block: 'nearest' });
    const close = () => { wrap.innerHTML = `<button class="btn btn-ghost btn-sm tb-add-btn" data-act="add-card">${icon('plus', 14)}Add a card</button>`; };
    form.querySelector('[data-cancel]').onclick = close;
    ta.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const title = ta.value.trim(); if (!title) return;
      ta.disabled = true;
      try {
        const last = cards.filter((c) => c.list_id === listId).reduce((mx, c) => Math.max(mx, c.pos), 0);
        const row = await q(supabase.from('todo_cards').insert({ list_id: listId, title, pos: last + 1 }).select().single());
        cards.push(row); stats.set(row.id, { chk: 0, chkDone: 0, comments: 0, files: 0 });
        draw();
        // keep the end of the list in view, so the card just added and the box to type in are both there
        const cardsBox = box.querySelector(`[data-list="${listId}"] .tb-cards`);
        if (cardsBox) cardsBox.scrollTop = cardsBox.scrollHeight;
        openAddCard(box.querySelector(`[data-add="${listId}"]`));
      } catch (err) { toast(err.message, 'error'); ta.disabled = false; ta.focus(); }
    });
  }

  box.addEventListener('click', async (e) => {
    if (e.target.closest('.todo-tick')) return;                 // handled in 'change'
    const act = e.target.closest('[data-act]')?.dataset.act;
    const listEl = e.target.closest('[data-list]'); const listId = Number(listEl?.dataset.list);
    if (act === 'add-card') return openAddCard(e.target.closest('[data-add]'));
    if (act === 'add-list') {
      const wrap = e.target.closest('#newlist');
      wrap.innerHTML = `<form class="tb-add-form tb-add"><input class="input" maxlength="120" placeholder="List name" aria-label="List name"><div class="row"><button class="btn btn-primary btn-sm" type="submit">Add list</button><button class="btn btn-ghost btn-sm" type="button" data-cancel>Cancel</button></div></form>`;
      const form = wrap.querySelector('form'); const inp = form.querySelector('input'); inp.focus();
      form.querySelector('[data-cancel]').onclick = () => draw();
      inp.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') draw(); });
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault(); const name = inp.value.trim(); if (!name) return;
        try { await q(supabase.from('todo_lists').insert({ board_id: boardId, name, pos: lists.reduce((mx, l) => Math.max(mx, l.pos), 0) + 1 })); await reload(); } catch (err) { toast(err.message, 'error'); }
      });
      return;
    }
    if (act === 'rename-list') {
      const l = lists.find((x) => x.id === listId);
      const name = await askText({ title: 'Rename list', label: 'List name', value: l.name });
      if (!name) return;
      try { await q(supabase.from('todo_lists').update({ name }).eq('id', listId)); l.name = name; draw(); } catch (err) { toast(err.message, 'error'); }
      return;
    }
    if (act === 'list-menu') {
      const wrap = e.target.closest('.tb-menu'); const had = wrap.querySelector('.todo-pop'); closePops(); if (had) return;
      const l = lists.find((x) => x.id === listId);
      const pop = document.createElement('div'); pop.className = 'todo-pop';
      pop.innerHTML = `<button data-pop="rename">${icon('edit', 14)}Rename list</button>${canRemove(l) ? `<button class="danger" data-pop="delete">${icon('trash', 14)}Delete list</button>` : ''}`;
      wrap.append(pop);
      pop.addEventListener('click', async (ev) => {
        const what = ev.target.closest('[data-pop]')?.dataset.pop; closePops();
        if (what === 'rename') box.querySelector(`[data-list="${listId}"] [data-act="rename-list"]`)?.click();
        if (what === 'delete') {
          const n = cards.filter((c) => c.list_id === listId).length;
          const ok = await confirmDialog({ title: `Delete "${l.name}"?`, text: n ? `${n} card${n === 1 ? '' : 's'} in it will be deleted too.` : 'This list is empty.', confirm: 'Delete list', danger: true });
          if (!ok) return;
          try { await deleteWithFiles(() => q(supabase.from('todo_lists').delete().eq('id', listId)), { list: listId }); await reload(); } catch (err) { toast(err.message, 'error'); }
        }
      });
      return;
    }
    const cardEl = e.target.closest('.todo-card');
    if (cardEl) openCard(Number(cardEl.dataset.card), { onChange: () => reload() });
  });
  box.addEventListener('keydown', (e) => {
    const cardEl = e.target.closest?.('.todo-card');
    if (cardEl && e.target === cardEl && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openCard(Number(cardEl.dataset.card), { onChange: () => reload() }); }
  });
  box.addEventListener('change', async (e) => {
    const tick = e.target.closest('.todo-tick'); if (!tick) return;
    const c = cards.find((x) => x.id === Number(tick.closest('.todo-card').dataset.card));
    c.done = tick.checked; draw();
    try { await q(supabase.from('todo_cards').update({ done: c.done }).eq('id', c.id)); } catch (err) { toast(err.message, 'error'); reload(); }
  });

  // ---------- drag and drop ----------
  box.addEventListener('dragstart', (e) => {
    const c = e.target.closest?.('.todo-card'); if (!c) return;
    dragging = Number(c.dataset.card); c.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(dragging));
  });
  box.addEventListener('dragend', () => { dragging = null; box.querySelectorAll('.dragging, .over').forEach((n) => n.classList.remove('dragging', 'over')); });
  box.addEventListener('dragover', (e) => {
    if (!dragging) return;
    const l = e.target.closest('.tb-list[data-list]'); if (!l) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'move';
    box.querySelectorAll('.tb-cards.over').forEach((n) => { if (n.parentElement !== l) n.classList.remove('over'); });
    l.querySelector('.tb-cards').classList.add('over');
  });
  box.addEventListener('drop', async (e) => {
    if (!dragging) return;
    const l = e.target.closest('.tb-list[data-list]'); if (!l) return;
    e.preventDefault();
    const id = dragging; dragging = null;
    const listId = Number(l.dataset.list);
    const els = [...l.querySelectorAll('.todo-card:not(.dragging)')];
    let idx = els.length;
    for (let i = 0; i < els.length; i++) { const r = els[i].getBoundingClientRect(); if (e.clientY < r.top + r.height / 2) { idx = i; break; } }
    const nb = els.map((n) => cards.find((c) => c.id === Number(n.dataset.card)));
    const pos = posBetween(nb[idx - 1]?.pos, nb[idx]?.pos);
    const c = cards.find((x) => x.id === id); if (!c) return;
    c.list_id = listId; c.pos = pos; draw();
    try { await q(supabase.from('todo_cards').update({ list_id: listId, pos }).eq('id', id)); } catch (err) { toast(err.message, 'error'); reload(); }
  });

  await reload();
  stopWatch = watch(['todo_cards', 'todo_lists', 'todo_card_members', 'todo_check_items', 'todo_comments', 'todo_files'], soft);
  return () => { dead = true; document.removeEventListener('click', outside); window.removeEventListener('resize', refit); stopWatch?.(); };
}
