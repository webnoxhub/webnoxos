// ToDo: the card window. Description, people, labels, dates, checklists, files and comments.
import { supabase } from './supabase.js';
import { state } from './state.js';
import { q } from './data.js';
import { esc, icon, openModal, confirmDialog, toast } from './ui.js';
import { fmtDateTime } from './time.js';
import { COLORS, COLOR_KEYS, PRIORITIES, allPeople, av, nameOf, me, canRemove, askText, safeName, kb } from './todo-data.js';

const BUCKET = 'todo-files';
const MAX_BYTES = 20 * 1048576;

// The card with its board and the board's lists in one request. If that combined request is ever refused, ask for the pieces one by one.
async function loadCardRow(cardId) {
  try {
    return await q(supabase.from('todo_cards').select('*, board:todo_boards(id, name, lists:todo_lists(id, name, pos))').eq('id', cardId).maybeSingle());
  } catch {
    const c = await q(supabase.from('todo_cards').select('*').eq('id', cardId).maybeSingle());
    if (!c) return null;
    const [b, ls] = await Promise.all([
      q(supabase.from('todo_boards').select('id, name').eq('id', c.board_id).maybeSingle()),
      q(supabase.from('todo_lists').select('id, name, pos').eq('board_id', c.board_id).order('pos')),
    ]);
    return { ...c, board: b ? { ...b, lists: ls } : null };
  }
}

// openCard(id, { onChange }) — onChange runs once when the window closes after something was edited.
export async function openCard(cardId, { onChange } = {}) {
  let card, board, lists, assigned, checklists, items, comments, files;
  let changed = false; let draft = ''; let closed = false; let ready = false;

  // The window opens at once with a placeholder, then everything loads in a single round trip.
  const m = openModal({
    title: `<input id="tc-title" class="tc-title" maxlength="300" value="" placeholder="Loading card" aria-label="Card title" disabled>`,
    subtitle: '&nbsp;',
    body: `<div class="loading-block"><div class="skeleton"></div><div class="skeleton" style="width:70%"></div><div class="skeleton" style="width:85%"></div></div>`,
    foot: `<span class="tc-foot-note">Ticks, people and dates save as you click. Press Save to finish.</span><button class="btn" data-act="close-card">Close</button><button class="btn btn-primary" data-act="save-card" disabled>${icon('check', 14)}Save</button>`,
    wide: true,
    onClose: () => { closed = true; setTimeout(() => { if (changed) onChange?.(); }, 300); },
  });
  m.classList.add('todo-modal');
  const body = m.querySelector('.modal-body');

  try {
    const [c, mem, cls, its, cms, fls] = await Promise.all([
      loadCardRow(cardId),
      q(supabase.from('todo_card_members').select('user_id').eq('card_id', cardId)),
      q(supabase.from('todo_checklists').select('*').eq('card_id', cardId).order('pos')),
      q(supabase.from('todo_check_items').select('*').eq('card_id', cardId).order('pos')),
      q(supabase.from('todo_comments').select('*').eq('card_id', cardId).order('created_at')),
      q(supabase.from('todo_files').select('*').eq('card_id', cardId).order('created_at')),
    ]);
    if (closed) return;
    if (!c) { toast('That card is no longer there.', 'error'); m.close(); onChange?.(); return; }
    const { board: b, ...row } = c;
    card = row; board = b ? { id: b.id, name: b.name } : null;
    lists = [...(b?.lists || [])].sort((x, y) => (x.pos || 0) - (y.pos || 0));
    assigned = new Set(mem.map((r) => r.user_id));
    checklists = cls; items = its; comments = cms; files = fls;
  } catch (e) { toast(e.message, 'error'); if (!closed) m.close(); return; }

  const titleIn = m.querySelector('#tc-title');
  titleIn.value = card.title; titleIn.disabled = false; titleIn.removeAttribute('placeholder');
  m.querySelector('.sub').textContent = `on ${board?.name || 'board'}`;
  m.querySelector('[data-act="save-card"]').disabled = false;
  ready = true;

  const fail = (e) => { toast(e.message || String(e), 'error'); };
  async function run(fn) { try { await fn(); changed = true; return true; } catch (e) { fail(e); return false; } }
  let popSel = null;   // the box that was just ticked gets a small pop after the window repaints
  const nextPos = (rows) => rows.reduce((mx, r) => Math.max(mx, r.pos || 0), 0) + 1;

  function paint(focusSel) {
    if (closed) return;
    const top = body.scrollTop;
    const dateIn = (id, v) => `<input id="${id}" type="date" class="input input-sm" value="${esc(v || '')}">`;
    body.innerHTML = `<div class="tc-grid">
      <div class="tc-main">
        <section class="tc-sec"><h4>${icon('edit', 14)}Description</h4>
          <textarea id="tc-desc" class="textarea" maxlength="8000" placeholder="Add notes, links or details">${esc(card.description || '')}</textarea></section>

        <section class="tc-sec"><h4>${icon('tasks', 14)}Checklists<span class="sp"></span><button class="btn btn-sm" data-act="add-check">${icon('plus', 13)}Add checklist</button></h4>
          ${checklists.length ? checklists.map(checklistHTML).join('') : '<p class="muted small">No checklists yet. Add one to break this card into steps.</p>'}</section>

        <section class="tc-sec"><h4>${icon('paperclip', 14)}Attachments<span class="sp"></span>
          <label class="btn btn-sm" for="tc-files">${icon('upload', 13)}Attach files</label><input id="tc-files" type="file" multiple class="hidden"></h4>
          ${files.length ? files.map(fileHTML).join('') : '<p class="muted small">Any file, up to 20 MB each.</p>'}</section>

        <section class="tc-sec"><h4>${icon('chat', 14)}Comments</h4>
          <div class="field" style="margin-bottom:12px"><textarea id="tc-comment" class="textarea" style="min-height:64px" maxlength="4000" placeholder="Write a comment">${esc(draft)}</textarea>
            <div><button class="btn btn-primary btn-sm" data-act="comment">Comment</button></div></div>
          ${comments.length ? [...comments].reverse().map(commentHTML).join('') : '<p class="muted small">No comments yet.</p>'}</section>
      </div>

      <aside class="tc-side">
        <label class="row" style="gap:8px;cursor:pointer"><input type="checkbox" id="tc-done" class="tick-ok" ${card.done ? 'checked' : ''}><b style="font-weight:600">${card.done ? 'Done' : 'Mark as done'}</b></label>
        <div><label class="l" for="tc-list">List</label><select id="tc-list" class="select select-sm">${lists.map((l) => `<option value="${l.id}" ${l.id === card.list_id ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div>
        <div><label class="l">Assigned to</label><div class="tc-people">${allPeople().map((p) => `<label><input type="checkbox" data-member="${p.id}" ${assigned.has(p.id) ? 'checked' : ''}>${av(p.id)}<span class="nm">${esc(p.name)}${p.id === me() ? ' (you)' : ''}</span></label>`).join('')}</div></div>
        <div><label class="l">Labels</label><div class="tc-labels">${COLOR_KEYS.map((k) => `<button type="button" data-label="${k}" aria-pressed="${card.labels.includes(k)}" title="${k}" style="--c:${COLORS[k]}"></button>`).join('')}</div></div>
        <div><label class="l" for="tc-prio">Priority</label><select id="tc-prio" class="select select-sm">${Object.entries(PRIORITIES).map(([k, v]) => `<option value="${k}" ${k === card.priority ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
        <div><label class="l" for="tc-start">Start date</label>${dateIn('tc-start', card.start_date)}</div>
        <div><label class="l" for="tc-due">Due date</label>${dateIn('tc-due', card.due_date)}</div>
        <div class="tc-acts"><button class="btn btn-sm" data-act="copy-card">${icon('copy', 13)}Copy card</button><button class="btn btn-sm" data-act="archive-card">${icon('folder', 13)}Archive</button></div>
        ${canRemove(card) ? `<button class="btn btn-danger btn-sm" data-act="delete-card">${icon('trash', 13)}Delete card</button>` : ''}
      </aside></div>`;
    body.scrollTop = top;
    if (popSel) { body.querySelector(popSel)?.classList.add('pop'); popSel = null; }
    if (focusSel) body.querySelector(focusSel)?.focus();
  }

  function checklistHTML(cl) {
    const its = items.filter((i) => i.checklist_id === cl.id);
    const done = its.filter((i) => i.done).length;
    const pct = its.length ? Math.round((done / its.length) * 100) : 0;
    return `<div class="tc-check" data-cl="${cl.id}">
      <div class="tc-check-head"><b data-act="rename-check" title="Rename">${esc(cl.title)}</b><span class="muted small">${done}/${its.length}</span>
        <button class="btn btn-ghost btn-icon btn-sm" data-act="delete-check" aria-label="Delete checklist">${icon('trash', 13)}</button></div>
      <div class="tc-bar" aria-hidden="true"><i style="width:${pct}%"></i></div>
      ${its.map((i) => `<div class="tc-item ${i.done ? 'done' : ''}" data-item="${i.id}"><input type="checkbox" ${i.done ? 'checked' : ''} aria-label="${esc(i.text)}"><span data-act="edit-item" title="Edit">${esc(i.text)}</span>
        <button class="btn btn-ghost btn-icon btn-sm x" data-act="delete-item" aria-label="Delete item">${icon('x', 12)}</button></div>`).join('')}
      <input class="input input-sm" style="margin-top:6px" data-newitem="${cl.id}" maxlength="500" placeholder="Add an item and press Enter"></div>`;
  }
  const fileHTML = (f) => `<div class="tc-file" data-file="${f.id}">${icon('file', 16)}<div class="grow"><b>${esc(f.name)}</b><small>${esc(kb(f.size_bytes))} · ${esc(nameOf(f.created_by))} · ${esc(fmtDateTime(f.created_at))}</small></div>
    <button class="btn btn-sm" data-act="open-file">Open</button>${canRemove(f) ? `<button class="btn btn-ghost btn-icon btn-sm" data-act="delete-file" aria-label="Remove file">${icon('x', 13)}</button>` : ''}</div>`;
  const commentHTML = (c) => `<div class="tc-comment" data-comment="${c.id}">${av(c.created_by, '')}<div class="body">
    <div class="who"><b>${esc(nameOf(c.created_by))}</b><span>${esc(fmtDateTime(c.created_at))}${c.edited_at ? ' · edited' : ''}</span></div>
    <p>${esc(c.body)}</p>
    <div class="acts">${c.created_by === me() ? '<button data-act="edit-comment">Edit</button>' : ''}${canRemove(c) ? '<button data-act="delete-comment">Delete</button>' : ''}</div></div></div>`;

  async function save(patch) {
    return run(async () => { await q(supabase.from('todo_cards').update(patch).eq('id', card.id)); Object.assign(card, patch); });
  }

  // Title and description: save what changed. Calls queue up, so a blur and a Save click never double up.
  const snap = { title: card.title, desc: card.description || '' };
  let queue = Promise.resolve();
  const flush = () => (queue = queue.then(async () => {
    const t = m.querySelector('#tc-title'), d = m.querySelector('#tc-desc');
    if (t) {
      const v = t.value.trim();
      if (!v) t.value = card.title;
      else if (v !== snap.title && await save({ title: v })) snap.title = v;
    }
    if (d) {
      const v = d.value.trim();
      if (v !== snap.desc && await save({ description: v || null })) snap.desc = v;
    }
  }));
  const reload = async (what) => {
    try {
      if (what === 'check') {
        [checklists, items] = await Promise.all([
          q(supabase.from('todo_checklists').select('*').eq('card_id', card.id).order('pos')),
          q(supabase.from('todo_check_items').select('*').eq('card_id', card.id).order('pos'))]);
      } else if (what === 'files') files = await q(supabase.from('todo_files').select('*').eq('card_id', card.id).order('created_at'));
      else if (what === 'comments') comments = await q(supabase.from('todo_comments').select('*').eq('card_id', card.id).order('created_at'));
    } catch (e) { fail(e); }
  };

  // --- typing fields save when you leave them ---
  m.addEventListener('input', (e) => {
    if (!ready) return;
    if (e.target.id === 'tc-desc') card.description = e.target.value;
    if (e.target.id === 'tc-comment') draft = e.target.value;
  });
  m.addEventListener('focusout', (e) => {
    if (!ready) return;
    if (e.target.id === 'tc-title' || e.target.id === 'tc-desc') flush();
  });
  m.addEventListener('keydown', (e) => {
    if (!ready) return;
    if (e.target.id === 'tc-title' && e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
    if (e.target.id === 'tc-comment' && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); m.querySelector('[data-act="comment"]')?.click(); }
    const ni = e.target.closest?.('[data-newitem]');
    if (ni && e.key === 'Enter') { e.preventDefault(); addItem(Number(ni.dataset.newitem), ni.value); }
  });

  async function addItem(clId, text) {
    const t = text.trim(); if (!t) return;
    await run(async () => {
      await q(supabase.from('todo_check_items').insert({ checklist_id: clId, text: t, pos: nextPos(items.filter((i) => i.checklist_id === clId)) }));
      await reload('check');
    });
    paint(`[data-newitem="${clId}"]`);
  }

  // --- changes on the side panel and the checklist ticks ---
  m.addEventListener('change', async (e) => {
    if (!ready) return;
    const t = e.target;
    if (t.id === 'tc-done') { await save({ done: t.checked }); if (t.checked) popSel = '#tc-done'; return paint(); }
    if (t.id === 'tc-list') { await save({ list_id: Number(t.value), pos: 1e9 }); return; }
    if (t.id === 'tc-prio') return save({ priority: t.value });
    if (t.id === 'tc-start' || t.id === 'tc-due') {
      const s = m.querySelector('#tc-start').value || null; const d = m.querySelector('#tc-due').value || null;
      if (s && d && d < s) { toast('The due date is before the start date.', 'error'); return paint(); }
      return save(t.id === 'tc-start' ? { start_date: s } : { due_date: d });
    }
    if (t.dataset.member) {
      const uid = t.dataset.member;
      await run(async () => {
        if (t.checked) { await q(supabase.from('todo_card_members').insert({ card_id: card.id, user_id: uid })); assigned.add(uid); }
        else { await q(supabase.from('todo_card_members').delete().eq('card_id', card.id).eq('user_id', uid)); assigned.delete(uid); }
      });
      if (t.checked) popSel = `[data-member="${uid}"]`;
      return paint();
    }
    const itemRow = t.closest('[data-item]');
    if (itemRow && t.type === 'checkbox') {
      const id = Number(itemRow.dataset.item);
      await run(async () => { await q(supabase.from('todo_check_items').update({ done: t.checked }).eq('id', id)); await reload('check'); });
      if (t.checked) popSel = `[data-item="${id}"] input`;
      return paint();
    }
    if (t.id === 'tc-files') { const picked = [...t.files]; t.value = ''; return upload(picked); }
  });

  async function upload(picked) {
    if (!picked.length) return;
    for (const f of picked) {
      if (f.size > MAX_BYTES) { toast(`${f.name} is bigger than 20 MB.`, 'error'); continue; }
      const path = `${state.workspace.id}/${card.id}/${crypto.randomUUID()}-${safeName(f.name)}`;
      const up = await supabase.storage.from(BUCKET).upload(path, f, { contentType: f.type || 'application/octet-stream' });
      if (up.error) { toast(`${f.name}: ${up.error.message}`, 'error'); continue; }
      try {
        await q(supabase.from('todo_files').insert({ card_id: card.id, name: f.name.slice(0, 200), storage_path: path, size_bytes: f.size, mime: f.type || null }));
        changed = true;
      } catch (err) { await supabase.storage.from(BUCKET).remove([path]); fail(err); }
    }
    await reload('files'); paint();
  }

  // --- buttons ---
  m.addEventListener('click', async (e) => {
    if (!ready && !e.target.closest('[data-act="close-card"]')) return;
    const lab = e.target.closest('[data-label]');
    if (lab) {
      const k = lab.dataset.label;
      const next = card.labels.includes(k) ? card.labels.filter((x) => x !== k) : [...card.labels, k];
      await save({ labels: next }); return paint();
    }
    const el = e.target.closest('[data-act]'); if (!el) return;
    const act = el.dataset.act;
    const clId = Number(el.closest('[data-cl]')?.dataset.cl);
    const itemId = Number(el.closest('[data-item]')?.dataset.item);

    if (act === 'close-card') { m.close(); return; }
    if (act === 'save-card') {
      el.disabled = true;
      try { await flush(); changed = true; toast('Card saved'); m.close(); }
      catch (err) { el.disabled = false; fail(err); }
      return;
    }

    if (act === 'add-check') {
      const title = await askText({ title: 'New checklist', label: 'Title', value: 'Checklist', confirm: 'Add' });
      if (!title) return;
      await run(async () => { await q(supabase.from('todo_checklists').insert({ card_id: card.id, title, pos: nextPos(checklists) })); await reload('check'); });
      return paint();
    }
    if (act === 'rename-check') {
      const cl = checklists.find((c) => c.id === clId);
      const title = await askText({ title: 'Rename checklist', label: 'Title', value: cl.title });
      if (!title) return;
      await run(async () => { await q(supabase.from('todo_checklists').update({ title }).eq('id', clId)); cl.title = title; });
      return paint();
    }
    if (act === 'delete-check') {
      const ok = await confirmDialog({ title: 'Delete this checklist?', text: 'Its items will be removed too.', confirm: 'Delete', danger: true });
      if (!ok) return;
      await run(async () => { await q(supabase.from('todo_checklists').delete().eq('id', clId)); await reload('check'); });
      return paint();
    }
    if (act === 'edit-item') {
      const it = items.find((i) => i.id === itemId);
      const text = await askText({ title: 'Edit item', label: 'Item', value: it.text });
      if (!text) return;
      await run(async () => { await q(supabase.from('todo_check_items').update({ text }).eq('id', itemId)); it.text = text; });
      return paint();
    }
    if (act === 'delete-item') {
      await run(async () => { await q(supabase.from('todo_check_items').delete().eq('id', itemId)); await reload('check'); });
      return paint();
    }
    if (act === 'open-file') {
      const f = files.find((x) => x.id === Number(el.closest('[data-file]').dataset.file));
      const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(f.storage_path, 300);
      if (error) return fail(error);
      window.open(data.signedUrl, '_blank', 'noopener');
      return;
    }
    if (act === 'delete-file') {
      const f = files.find((x) => x.id === Number(el.closest('[data-file]').dataset.file));
      const ok = await confirmDialog({ title: 'Remove this file?', text: f.name, confirm: 'Remove', danger: true });
      if (!ok) return;
      await run(async () => { await q(supabase.from('todo_files').delete().eq('id', f.id)); await supabase.storage.from(BUCKET).remove([f.storage_path]); await reload('files'); });
      return paint();
    }
    if (act === 'comment') {
      const text = (m.querySelector('#tc-comment')?.value || '').trim(); if (!text) return;
      await run(async () => { await q(supabase.from('todo_comments').insert({ card_id: card.id, body: text })); draft = ''; await reload('comments'); });
      return paint();
    }
    if (act === 'edit-comment') {
      const c = comments.find((x) => x.id === Number(el.closest('[data-comment]').dataset.comment));
      const text = await askText({ title: 'Edit comment', value: c.body, multiline: true });
      if (!text) return;
      await run(async () => { await q(supabase.from('todo_comments').update({ body: text, edited_at: new Date().toISOString() }).eq('id', c.id)); await reload('comments'); });
      return paint();
    }
    if (act === 'delete-comment') {
      const c = comments.find((x) => x.id === Number(el.closest('[data-comment]').dataset.comment));
      const ok = await confirmDialog({ title: 'Delete this comment?', confirm: 'Delete', danger: true });
      if (!ok) return;
      await run(async () => { await q(supabase.from('todo_comments').delete().eq('id', c.id)); await reload('comments'); });
      return paint();
    }
    if (act === 'copy-card') {
      try {
        const last = await q(supabase.from('todo_cards').select('pos').eq('list_id', card.list_id).order('pos', { ascending: false }).limit(1));
        const row = await q(supabase.from('todo_cards').insert({
          list_id: card.list_id, title: `${card.title} (copy)`.slice(0, 300), description: card.description, priority: card.priority,
          labels: card.labels, start_date: card.start_date, due_date: card.due_date, pos: (last[0]?.pos || 0) + 1,
        }).select().single());
        for (const cl of checklists) {
          const ncl = await q(supabase.from('todo_checklists').insert({ card_id: row.id, title: cl.title, pos: cl.pos }).select().single());
          const its = items.filter((i) => i.checklist_id === cl.id);
          if (its.length) await q(supabase.from('todo_check_items').insert(its.map((i) => ({ checklist_id: ncl.id, text: i.text, pos: i.pos }))));
        }
        changed = true; toast('Card copied. Checklists came along, comments and files did not.'); m.close();
      } catch (err) { fail(err); }
      return;
    }
    if (act === 'archive-card') {
      await save({ archived: true });
      toast('Card archived. Find it under Archived on the board.'); m.close(); return;
    }
    if (act === 'delete-card') {
      const ok = await confirmDialog({ title: 'Delete this card?', text: 'Its checklists, comments and files are deleted too. This cannot be undone.', confirm: 'Delete card', danger: true });
      if (!ok) return;
      try {
        const paths = files.map((f) => f.storage_path);
        await q(supabase.from('todo_cards').delete().eq('id', card.id));
        if (paths.length) await supabase.storage.from(BUCKET).remove(paths);
        changed = true; m.close();
      } catch (err) { fail(err); }
    }
  });

  paint();
}
