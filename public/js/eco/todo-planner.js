// ToDo: the shared Planner. A calendar the whole team sees. Click a day to add an event or a task.
import { supabase } from './supabase.js';
import { q } from './data.js';
import { esc, icon, openModal, confirmDialog, toast, loadingBlock, busy } from './ui.js';
import { todayStr, addDays, addMonths, startOfWeek, startOfMonth, fmtMonth, fmtDateShort, fmtLongDay } from './time.js';
import { colorOf, colorPicker, bindColors, allPeople, av, nameOf, me, canRemove, watch, loadPlanner, REPEATS,
  loadPlannerCards, attachCards, detachCard, loadCardChoices, loadBoardLists, createCardFor } from './todo-data.js';
import { openCard } from './todo-card.js';

const VIEW_KEY = 'ehos.plannerView';
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const hhmm = (t) => (t ? String(t).slice(0, 5) : '');
export function fmtT(t) {
  if (!t) return '';
  const [h, m] = String(t).split(':').map(Number);
  return `${((h + 11) % 12) + 1}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'AM' : 'PM'}`;
}
// every item that touches day d
export const onDay = (item, d) => item.plan_date <= d && d <= (item.end_date || item.plan_date);
export const sortDay = (a, b) => (Number(b.all_day) - Number(a.all_day)) || String(a.start_time || '').localeCompare(String(b.start_time || '')) || (a.id - b.id);

export async function renderPlanner(el) {
  let view = 'month'; try { view = localStorage.getItem(VIEW_KEY) === 'week' ? 'week' : 'month'; } catch { /* ignore */ }
  let anchor = todayStr(); let mine = false; let showCards = true;
  let items = []; let occ = []; let dueCards = []; let dead = false; let stopWatch = null;
  let linked = new Map();   // planner entry id -> the cards attached to it

  el.innerHTML = `<div id="pl-head"></div><div class="pl-wrap" id="pl-body">${loadingBlock(5)}</div>
    <div class="explain">${icon('info', 14)}<span>Everyone in the workspace sees this planner. Click a day to add an event or a task, click an entry to change it. Cards from your boards show up on their due date.</span></div>`;
  const head = el.querySelector('#pl-head'); const body = el.querySelector('#pl-body');

  const range = () => {
    if (view === 'week') { const from = startOfWeek(anchor); return { from, to: addDays(from, 6), days: 7 }; }
    const from = startOfWeek(startOfMonth(anchor)); return { from, to: addDays(from, 41), days: 42 };
  };

  async function load() {
    const { from, to } = range();
    try {
      const [pl, due] = await Promise.all([
        loadPlanner(from, to),
        showCards ? q(supabase.from('todo_cards').select('id, title, due_date, done, labels').eq('archived', false).gte('due_date', from).lte('due_date', to)) : [],
      ]);
      items = pl.rows; occ = pl.occ;
      dueCards = due;
      linked = await loadPlannerCards(items.map((r) => r.id)).catch(() => new Map());
      if (!dead) draw();
    } catch (e) { body.innerHTML = `<div class="empty"><h3>The planner didn't load</h3><p>${esc(e.message)}</p></div>`; }
  }

  const keep = (r) => !mine || r.created_by === me() || (r.members || []).includes(me());

  function drawHead() {
    const { from, to } = range();
    const label = view === 'week' ? `${fmtDateShort(from)} – ${fmtDateShort(to)}` : fmtMonth(anchor);
    head.innerHTML = `<div class="pl-head">
      <button class="btn btn-icon" data-nav="-1" aria-label="Previous">${icon('chevronL', 16)}</button>
      <button class="btn" data-nav="today">Today</button>
      <button class="btn btn-icon" data-nav="1" aria-label="Next">${icon('chevronR', 16)}</button>
      <h2>${esc(label)}</h2><span class="grow"></span>
      <label class="row small" style="gap:6px;cursor:pointer"><input type="checkbox" id="pl-cards" ${showCards ? 'checked' : ''}>Card due dates</label>
      <div class="seg" role="group" aria-label="Show"><button data-mine="0" aria-pressed="${!mine}">Everyone</button><button data-mine="1" aria-pressed="${mine}">Mine</button></div>
      <div class="seg" role="group" aria-label="View"><button data-view="month" aria-pressed="${view === 'month'}">Month</button><button data-view="week" aria-pressed="${view === 'week'}">Week</button></div>
      <button class="btn btn-primary" data-add="${todayStr()}">${icon('plus', 15)}Add</button></div>`;
  }

  function chip(r) {
    const tm = !r.all_day && r.start_time ? `<span class="tm">${esc(fmtT(r.start_time))}</span>` : '';
    const cards = linked.get(r.id) || [];
    const open = cards.filter((c) => !c.done).length;
    const badge = cards.length
      ? `<span class="pl-cards-n" title="${cards.length} card${cards.length === 1 ? '' : 's'} attached, ${open} still open">${icon('list', 10)}${open || cards.length}</span>`
      : '';
    return `<div class="pl-chip ${r.done ? 'done' : ''}" role="button" tabindex="0" data-item="${r.id}" style="--c:${colorOf(r.color)}" title="${esc(r.title)}">
      ${r.kind === 'task' ? `<input type="checkbox" data-tick ${r.done ? 'checked' : ''} aria-label="Done">` : ''}${r._repeat ? icon('refresh', 11) : ''}${tm}<span class="t">${esc(r.title)}</span>${badge}</div>`;
  }
  const cardChip = (c) => `<div class="pl-chip card ${c.done ? 'done' : ''}" role="button" tabindex="0" data-card="${c.id}" title="Card due: ${esc(c.title)}">${icon('list', 12)}<span class="t">${esc(c.title)}</span></div>`;

  function draw() {
    drawHead();
    const { from, days } = range(); const today = todayStr(); const limit = view === 'week' ? 99 : 3;
    let cells = '';
    for (let i = 0; i < days; i++) {
      const d = addDays(from, i);
      const list = [...occ.filter((r) => keep(r) && onDay(r, d)).sort(sortDay).map((r) => ({ html: chip(r) })),
        ...dueCards.filter((c) => c.due_date === d).map((c) => ({ html: cardChip(c) }))];
      const out = view === 'month' && d.slice(0, 7) !== anchor.slice(0, 7);
      cells += `<div class="cal-day ${d === today ? 'today' : ''} ${out ? 'out' : ''}" data-date="${d}" tabindex="0" aria-label="${esc(fmtLongDay(d))}">
        <div class="dn"><span>${view === 'week' ? `${DOW[i]} ${Number(d.slice(8))}` : Number(d.slice(8))}</span><button class="add" data-add="${d}" aria-label="Add on ${esc(fmtLongDay(d))}">${icon('plus', 12)}</button></div>
        ${list.slice(0, limit).map((x) => x.html).join('')}
        ${list.length > limit ? `<button class="pl-more" data-more="${d}">+${list.length - limit} more</button>` : ''}</div>`;
    }
    body.innerHTML = `<div class="cal ${view}">${view === 'month' ? `<div class="cal-dow">${DOW.map((x) => `<div>${x}</div>`).join('')}</div>` : ''}<div class="cal-grid">${cells}</div></div>`;
  }

  // ---------- add / edit window ----------
  function openForm({ item = null, date }) {
    const editing = !!item;
    const v = item || { kind: 'event', title: '', notes: '', plan_date: date, end_date: null, all_day: true, start_time: null, end_time: null, color: 'blue', members: [], repeat: 'none', repeat_until: null };
    const s = { kind: v.kind, color: v.color || 'blue' };
    const m = openModal({
      title: editing ? 'Edit entry' : `Add to ${esc(fmtDateShort(v.plan_date))}`,
      subtitle: editing ? `Added by ${esc(nameOf(item.created_by))}${item.repeat && item.repeat !== 'none' ? ' · changes apply to every date' : ''}` : '',
      body: `<div class="seg pl-kind" role="group" aria-label="Type"><button type="button" data-kind="event" aria-pressed="${s.kind === 'event'}">${icon('calendar', 13)} Event</button><button type="button" data-kind="task" aria-pressed="${s.kind === 'task'}">${icon('tasks', 13)} Task</button></div>
        <div class="field"><label for="pf-title">Title</label><input id="pf-title" class="input" maxlength="300" value="${esc(v.title)}" placeholder="What is it?" autocomplete="off"></div>
        <div class="form-grid">
          <div class="field"><label for="pf-date">Date</label><input id="pf-date" type="date" class="input" value="${esc(v.plan_date)}"></div>
          <div class="field" data-for="event"><label for="pf-end">Ends on</label><input id="pf-end" type="date" class="input" value="${esc(v.end_date || v.plan_date)}"></div>
          <label class="row span-2 small" data-for="event" style="gap:8px;cursor:pointer"><input type="checkbox" id="pf-all" ${v.all_day ? 'checked' : ''}>All day</label>
          <div class="field" data-for="timed"><label for="pf-st">Starts</label><input id="pf-st" type="time" class="input" value="${esc(hhmm(v.start_time))}"></div>
          <div class="field" data-for="timed"><label for="pf-et">Ends</label><input id="pf-et" type="time" class="input" value="${esc(hhmm(v.end_time))}"></div>
          <div class="field" data-for="event"><label for="pf-rep">Repeats</label><select id="pf-rep" class="select">${Object.entries(REPEATS).map(([k, t]) => `<option value="${k}" ${(v.repeat || 'none') === k ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
          <div class="field" data-for="repeat"><label for="pf-until">Repeat until <span class="muted">(optional)</span></label><input id="pf-until" type="date" class="input" value="${esc(v.repeat_until || '')}"></div>
        </div>
        <div class="field"><label id="pf-plabel">${s.kind === 'task' ? 'Assigned to' : 'Who is invited'}</label><div class="pl-people">${allPeople().map((p) =>
          `<label><input type="checkbox" data-p="${p.id}" ${(v.members || []).includes(p.id) ? 'checked' : ''}>${av(p.id)}${esc(p.name)}</label>`).join('')}</div></div>
        <div class="field"><label>Colour</label>${colorPicker(s.color)}</div>
        <div class="field"><label for="pf-notes">Notes</label><textarea id="pf-notes" class="textarea" maxlength="4000" placeholder="Optional">${esc(v.notes || '')}</textarea></div>
        <div class="field"><label>Cards<span class="muted" style="font-weight:400"> · work from your boards that belongs to this</span></label>
          <div class="pl-cards" id="pf-cards"></div>
          <div class="row" style="gap:8px"><button type="button" class="btn btn-sm" data-pick>${icon('link', 14)} Attach a card</button>
            <button type="button" class="btn btn-sm" data-newcard>${icon('plus', 14)} New card</button></div></div>`,
      foot: `${editing && canRemove(item) ? '<button class="btn btn-danger" data-del style="margin-right:auto">Delete</button>' : ''}<button class="btn" data-cancel>Cancel</button><button class="btn btn-primary" data-save>${editing ? 'Save' : 'Add'}</button>`,
    });
    bindColors(m, (k) => { s.color = k; });
    const $ = (sel) => m.querySelector(sel);

    // ----- cards attached to this entry -----
    // While a new entry has no id yet, picks are held here and saved the moment the entry is created.
    let attached = editing ? [...(linked.get(item.id) || [])] : [];
    let pending = [];
    const cardsBox = $('#pf-cards');

    function paintCards() {
      cardsBox.innerHTML = attached.length
        ? attached.map((c) => `<span class="pl-card-chip ${c.done ? 'done' : ''}">
            <button type="button" class="pl-card-open" data-opencard="${c.id}" title="Open this card">${icon('list', 12)}<b>${esc(c.title)}</b>${c.where ? `<i>${esc(c.where)}</i>` : ''}</button>
            <button type="button" data-unlink="${c.id}" aria-label="Take ${esc(c.title)} off this entry">${icon('x', 12)}</button></span>`).join('')
        : '<p class="muted small" style="margin:0">No cards yet. Attach one from your boards, or make a new one.</p>';
    }
    paintCards();

    async function addCard(card) {
      if (attached.some((c) => c.id === card.id)) return;
      attached.push(card); paintCards();
      if (editing) {
        try { await attachCards(item.id, [card.id]); linked.set(item.id, attached); draw(); }
        catch (err) { attached = attached.filter((c) => c.id !== card.id); paintCards(); toast(err.message, 'error'); }
      } else pending.push(card.id);
    }

    cardsBox.addEventListener('click', async (e) => {
      const openIt = e.target.closest('[data-opencard]');
      if (openIt) { openCard(Number(openIt.dataset.opencard), { onChange: load }); return; }
      const b = e.target.closest('[data-unlink]'); if (!b) return;
      const id = Number(b.dataset.unlink);
      const was = attached;
      attached = attached.filter((c) => c.id !== id); paintCards();
      if (!editing) { pending = pending.filter((x) => x !== id); return; }
      try { await detachCard(item.id, id); linked.set(item.id, attached); draw(); }
      catch (err) { attached = was; paintCards(); toast(err.message, 'error'); }
    });

    $('[data-pick]').addEventListener('click', async () => {
      let choices = [];
      const pm = openModal({
        title: 'Attach a card', icon: 'link',
        body: `<label class="np-find" style="margin-bottom:10px">${icon('search', 14)}<input id="pc-find" type="search" placeholder="Search your cards" aria-label="Search cards"></label>
          <div class="pl-pick" id="pc-list">${loadingBlock(4)}</div>`,
        foot: '<button class="btn btn-ghost" data-cancel2>Close</button>',
      });
      pm.querySelector('[data-cancel2]').onclick = () => pm.close();
      const listBox = pm.querySelector('#pc-list');
      const paint = (term = '') => {
        const t = term.trim().toLowerCase();
        const rows = choices.filter((c) => !attached.some((a) => a.id === c.id) && (!t || (c.title + ' ' + c.where).toLowerCase().includes(t)));
        listBox.innerHTML = rows.length
          ? rows.slice(0, 80).map((c) => `<button type="button" class="pl-pick-row" data-card-id="${c.id}">
              <span class="t">${c.done ? '<s>' + esc(c.title) + '</s>' : esc(c.title)}</span><span class="w">${esc(c.where)}</span></button>`).join('')
          : `<p class="muted" style="padding:10px">${choices.length ? 'Nothing matches that.' : 'No cards on your boards yet.'}</p>`;
      };
      try { choices = await loadCardChoices(); paint(); }
      catch (err) { listBox.innerHTML = `<p class="form-error">${esc(err.message)}</p>`; return; }
      pm.querySelector('#pc-find').addEventListener('input', (e) => paint(e.target.value));
      listBox.addEventListener('click', (e) => {
        const b = e.target.closest('[data-card-id]'); if (!b) return;
        addCard(choices.find((c) => c.id === Number(b.dataset.cardId)));
        pm.close();
      });
    });

    $('[data-newcard]').addEventListener('click', async () => {
      let boards = [];
      try { boards = await loadBoardLists(); } catch (err) { return toast(err.message, 'error'); }
      if (!boards.length) return toast('Make a board with a list first.', 'error');
      const nm = openModal({
        title: 'New card for this entry', icon: 'plus',
        body: `<div class="field"><label for="nc-title">Card title</label><input id="nc-title" class="input" maxlength="300" placeholder="What needs doing?"></div>
          <div class="field"><label for="nc-where">Put it on</label><select id="nc-where" class="select">${boards.map((b) => b.lists.map((l) =>
            `<option value="${b.id}:${l.id}">${esc(b.name)} · ${esc(l.name)}</option>`).join('')).join('')}</select></div>`,
        foot: '<button class="btn btn-ghost" data-cancel3>Cancel</button><button class="btn btn-primary" data-make>Add card</button>',
      });
      nm.querySelector('[data-cancel3]').onclick = () => nm.close();
      nm.querySelector('[data-make]').onclick = () => busy(nm.querySelector('[data-make]'), async () => {
        const title = nm.querySelector('#nc-title').value.trim();
        if (!title) return toast('Give the card a title.', 'error');
        const [board_id, list_id] = nm.querySelector('#nc-where').value.split(':').map(Number);
        const where = nm.querySelector('#nc-where').selectedOptions[0].textContent;
        try {
          if (editing) {
            const card = await createCardFor(item.id, { board_id, list_id, title });
            attached.push({ ...card, where }); paintCards();
            linked.set(item.id, attached); draw();
          } else {
            const card = await q(supabase.from('todo_cards').insert({ board_id, list_id, title }).select('id, title, done').single());
            attached.push({ ...card, where }); pending.push(card.id); paintCards();
          }
          nm.close();
        } catch (err) { toast(err.message, 'error'); }
      });
    });

    const sync = () => {
      m.querySelectorAll('[data-kind]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kind === s.kind)));
      m.querySelectorAll('[data-for="event"]').forEach((n) => n.classList.toggle('hidden', s.kind !== 'event'));
      m.querySelectorAll('[data-for="timed"]').forEach((n) => n.classList.toggle('hidden', s.kind !== 'event' || $('#pf-all').checked));
      m.querySelectorAll('[data-for="repeat"]').forEach((n) => n.classList.toggle('hidden', s.kind !== 'event' || $('#pf-rep').value === 'none'));
      $('#pf-plabel').textContent = s.kind === 'task' ? 'Assigned to' : 'Who is invited';
    };
    m.addEventListener('click', (e) => { const b = e.target.closest('[data-kind]'); if (b) { s.kind = b.dataset.kind; sync(); } });
    $('#pf-all').addEventListener('change', sync);
    $('#pf-rep').addEventListener('change', sync);
    $('#pf-date').addEventListener('change', () => { if ($('#pf-end').value < $('#pf-date').value) $('#pf-end').value = $('#pf-date').value; });
    sync();
    $('[data-cancel]').onclick = () => m.close();
    $('#pf-title').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('[data-save]').click(); } });

    $('[data-save]').onclick = async () => {
      const title = $('#pf-title').value.trim(); const plan_date = $('#pf-date').value;
      if (!title) { toast('Give it a title.', 'error'); $('#pf-title').focus(); return; }
      if (!plan_date) { toast('Pick a date.', 'error'); return; }
      const isEvent = s.kind === 'event';
      const end = isEvent ? $('#pf-end').value : '';
      if (end && end < plan_date) { toast('It cannot end before it starts.', 'error'); return; }
      const rep = isEvent ? $('#pf-rep').value : 'none'; const until = rep === 'none' ? '' : $('#pf-until').value;
      if (until && until < plan_date) { toast('The repeat cannot end before the first date.', 'error'); return; }
      const all_day = !isEvent || $('#pf-all').checked;
      const st = all_day ? '' : $('#pf-st').value; const et = all_day ? '' : $('#pf-et').value;
      if (!all_day && !st) { toast('Add a start time, or tick All day.', 'error'); return; }
      if (!all_day && et && (!end || end === plan_date) && et < st) { toast('It cannot end before it starts.', 'error'); return; }
      const row = {
        kind: s.kind, title, notes: $('#pf-notes').value.trim() || null, plan_date,
        end_date: end && end !== plan_date ? end : null, all_day, start_time: st || null, end_time: et || null,
        repeat: rep, repeat_until: until || null,
        color: s.color, members: [...m.querySelectorAll('[data-p]:checked')].map((x) => x.dataset.p),
      };
      const btn = $('[data-save]'); btn.disabled = true;
      try {
        if (editing) await q(supabase.from('todo_planner').update(row).eq('id', item.id));
        else {
          const made = await q(supabase.from('todo_planner').insert(row).select('id').single());
          if (pending.length) await attachCards(made.id, pending);   // the picks made before it existed
        }
        m.close(); await load();
      } catch (err) { toast(err.message, 'error'); btn.disabled = false; }
    };
    $('[data-del]')?.addEventListener('click', async () => {
      m.close();
      const ok = await confirmDialog({ title: 'Delete this entry?', text: item.title, confirm: 'Delete', danger: true });
      if (!ok) return;
      try { await q(supabase.from('todo_planner').delete().eq('id', item.id)); await load(); } catch (err) { toast(err.message, 'error'); }
    });
  }

  // ---------- clicks ----------
  head.addEventListener('click', (e) => {
    const nav = e.target.closest('[data-nav]')?.dataset.nav;
    if (nav) {
      if (nav === 'today') anchor = todayStr();
      else if (view === 'week') anchor = addDays(anchor, 7 * Number(nav));
      else anchor = addMonths(anchor, Number(nav));
      return load();
    }
    const v = e.target.closest('[data-view]')?.dataset.view;
    if (v) { view = v; try { localStorage.setItem(VIEW_KEY, v); } catch { /* ignore */ } return load(); }
    const mi = e.target.closest('[data-mine]'); if (mi) { mine = mi.dataset.mine === '1'; return draw(); }
    const add = e.target.closest('[data-add]'); if (add) openForm({ date: add.dataset.add });
  });
  head.addEventListener('change', (e) => { if (e.target.id === 'pl-cards') { showCards = e.target.checked; load(); } });

  body.addEventListener('click', (e) => {
    if (e.target.matches('[data-tick]')) return;
    const more = e.target.closest('[data-more]');
    if (more) { view = 'week'; anchor = more.dataset.more; try { localStorage.setItem(VIEW_KEY, 'week'); } catch { /* ignore */ } return load(); }
    const it = e.target.closest('[data-item]');
    if (it) { const r = items.find((x) => x.id === Number(it.dataset.item)); if (r) openForm({ item: r, date: r.plan_date }); return; }
    const cd = e.target.closest('[data-card]');
    if (cd) { openCard(Number(cd.dataset.card), { onChange: load }); return; }
    const add = e.target.closest('[data-add]'); if (add) return openForm({ date: add.dataset.add });
    const day = e.target.closest('.cal-day'); if (day) openForm({ date: day.dataset.date });
  });
  body.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.target.matches('input, button')) return;
    const t = e.target.closest('[data-item], [data-card], .cal-day');
    if (t && t === e.target) { e.preventDefault(); t.click(); }
  });
  body.addEventListener('change', async (e) => {
    if (!e.target.matches('[data-tick]')) return;
    const r = items.find((x) => x.id === Number(e.target.closest('[data-item]').dataset.item));
    r.done = e.target.checked; draw();
    try { await q(supabase.from('todo_planner').update({ done: r.done }).eq('id', r.id)); } catch (err) { toast(err.message, 'error'); load(); }
  });

  const soft = () => { if (dead) return; if (document.querySelector('.modal')) { setTimeout(soft, 2500); return; } load(); };
  await load();
  stopWatch = watch(['todo_planner', 'todo_cards'], soft);
  return () => { dead = true; stopWatch?.(); };
}
