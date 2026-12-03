// ToDo: the Notepad. A note belongs to the person who wrote it and stays private until they share it
// with the workspace. Typing saves itself a moment after you stop.
import { supabase } from './supabase.js';
import { q } from './data.js';
import { state } from './state.js';
import { esc, icon, toast, confirmDialog, loadingBlock, emptyState } from './ui.js';
import { fmtRelative } from './time.js';
import { nameOf } from './todo-data.js';

const SAVE_AFTER = 900;
const PICK_KEY = 'ehos.noteOpen';

export async function renderNotepad(el) {
  let notes = [], openId = null, search = '', dead = false;
  let timer = null, saving = false, dirty = null;

  el.innerHTML = `<div class="np">
      <aside class="np-side">
        <div class="np-side-top">
          <button class="btn btn-primary btn-sm" data-new>${icon('plus', 14)} New note</button>
          <label class="np-find">${icon('search', 14)}<input id="npFind" type="search" placeholder="Search notes" aria-label="Search notes"></label>
        </div>
        <div class="np-list" id="npList">${loadingBlock(4)}</div>
      </aside>
      <section class="np-main" id="npMain"></section>
    </div>
    <div class="explain">${icon('info', 14)}<span>A note is yours alone until you turn on Share with team. Shared notes can be read by everyone in the workspace, and only you can change or delete them.</span></div>`;

  const listEl = el.querySelector('#npList'), mainEl = el.querySelector('#npMain');
  const mine = (n) => n.user_id === state.profile.id;
  const titleOf = (n) => n.title.trim() || firstLine(n.body) || 'Untitled note';
  const firstLine = (b) => String(b || '').split('\n').find((l) => l.trim())?.trim().slice(0, 60) || '';

  async function load() {
    notes = await q(supabase.from('notes').select('*').order('pinned', { ascending: false }).order('updated_at', { ascending: false }));
    if (dead) return;
    if (!notes.some((n) => n.id === openId)) openId = null;
    if (!openId) { try { openId = Number(localStorage.getItem(PICK_KEY)) || null; } catch { /* ignore */ } }
    if (!notes.some((n) => n.id === openId)) openId = notes[0]?.id ?? null;
    paint();
  }

  function paint() { paintList(); paintOne(); }

  function paintList() {
    const s = search.trim().toLowerCase();
    const rows = notes.filter((n) => !s || (n.title + ' ' + n.body).toLowerCase().includes(s));
    if (!rows.length) {
      listEl.innerHTML = `<p class="np-none">${s ? 'Nothing matches that.' : 'No notes yet.'}</p>`;
      return;
    }
    listEl.innerHTML = rows.map((n) => `<button class="np-item${n.id === openId ? ' is-on' : ''}" data-open="${n.id}">
        <span class="np-item-top">${n.pinned ? `<i class="np-pin" title="Pinned">${icon('flag', 12)}</i>` : ''}<b>${esc(titleOf(n))}</b></span>
        <span class="np-item-sub">${esc(firstLine(n.body) || 'Empty')}</span>
        <span class="np-item-foot">${esc(fmtRelative(n.updated_at))}${n.shared ? ' · <i>Shared</i>' : ''}${mine(n) ? '' : ' · ' + esc(nameOf(n.user_id))}</span>
      </button>`).join('');
  }

  function paintOne() {
    const n = notes.find((x) => x.id === openId);
    if (!n) { mainEl.innerHTML = emptyState('No note open', 'Pick a note on the left, or start a new one.'); return; }
    const own = mine(n);
    mainEl.innerHTML = `
      <div class="np-bar">
        <input class="np-title" id="npTitle" value="${esc(n.title)}" placeholder="Title" maxlength="200" ${own ? '' : 'readonly'}>
        <div class="np-bar-acts">
          <span class="np-state" id="npState">${esc(own ? 'Saved ' + fmtRelative(n.updated_at) : 'Shared by ' + nameOf(n.user_id))}</span>
          ${own ? `<span class="np-share"><label class="switch" title="Everyone in the workspace can read it"><input type="checkbox" id="npShare" ${n.shared ? 'checked' : ''} aria-label="Share with team"><span></span></label><em>Share with team</em></span>
          <button class="btn btn-ghost btn-icon btn-sm${n.pinned ? ' is-on' : ''}" data-pin title="${n.pinned ? 'Unpin' : 'Pin to the top'}" aria-pressed="${n.pinned}">${icon('flag', 15)}</button>
          <button class="btn btn-ghost btn-icon btn-sm" data-copy title="Copy the note">${icon('copy', 15)}</button>
          <button class="btn btn-ghost btn-icon btn-sm np-del" data-del title="Delete">${icon('trash', 15)}</button>` : `<button class="btn btn-ghost btn-icon btn-sm" data-copy title="Copy the note">${icon('copy', 15)}</button>`}
        </div>
      </div>
      <textarea class="np-body" id="npBody" placeholder="Start writing…" spellcheck="true" ${own ? '' : 'readonly'}>${esc(n.body)}</textarea>`;
    if (own) {
      const t = mainEl.querySelector('#npTitle'), b = mainEl.querySelector('#npBody');
      t.addEventListener('input', () => queue({ title: t.value }));
      b.addEventListener('input', () => queue({ body: b.value }));
    }
  }

  const stateEl = () => mainEl.querySelector('#npState');
  function queue(patch) {
    dirty = { ...(dirty || {}), ...patch };
    const s = stateEl(); if (s) s.textContent = 'Saving…';
    clearTimeout(timer);
    timer = setTimeout(flush, SAVE_AFTER);
  }

  async function flush() {
    clearTimeout(timer);
    if (!dirty || saving || !openId) return;
    const patch = dirty; dirty = null; saving = true;
    try {
      const row = (await q(supabase.from('notes').update(patch).eq('id', openId).select().single()));
      const i = notes.findIndex((x) => x.id === row.id);
      if (i >= 0) notes[i] = row;
      if (dead) return;
      const s = stateEl(); if (s) s.textContent = 'Saved ' + fmtRelative(row.updated_at);
      paintList();
    } catch (e) {
      dirty = { ...patch, ...(dirty || {}) };   // keep it, try again on the next change
      const s = stateEl(); if (s) s.textContent = 'Not saved';
      toast(e.message, 'error');
    } finally { saving = false; }
  }

  async function open(id) {
    await flush();
    openId = id;
    try { localStorage.setItem(PICK_KEY, String(id)); } catch { /* ignore */ }
    paint();
  }

  el.addEventListener('click', async (e) => {
    const pick = e.target.closest('[data-open]');
    if (pick) return open(Number(pick.dataset.open));

    if (e.target.closest('[data-new]')) {
      try {
        const row = await q(supabase.from('notes').insert({ workspace_id: state.profile.workspace_id, user_id: state.profile.id, title: '', body: '' }).select().single());
        notes.unshift(row); await open(row.id);
        mainEl.querySelector('#npTitle')?.focus();
      } catch (err) { toast(err.message, 'error'); }
      return;
    }

    const n = notes.find((x) => x.id === openId);
    if (!n) return;

    if (e.target.closest('[data-copy]')) {
      const { copyText } = await import('./ui.js');
      toast(await copyText((n.title ? n.title + '\n\n' : '') + n.body) ? 'Note copied' : 'Could not copy', 'ok');
      return;
    }
    if (e.target.closest('[data-pin]')) {
      try {
        const row = await q(supabase.from('notes').update({ pinned: !n.pinned }).eq('id', n.id).select().single());
        notes[notes.findIndex((x) => x.id === row.id)] = row;
        notes.sort((a, b) => Number(b.pinned) - Number(a.pinned) || String(b.updated_at).localeCompare(a.updated_at));
        paint();
      } catch (err) { toast(err.message, 'error'); }
      return;
    }
    if (e.target.closest('[data-del]')) {
      if (!await confirmDialog({ title: 'Delete this note?', text: 'The note goes for good. This cannot be undone.', confirm: 'Delete', danger: true })) return;
      try {
        clearTimeout(timer); dirty = null;
        await q(supabase.from('notes').delete().eq('id', n.id));
        notes = notes.filter((x) => x.id !== n.id);
        openId = notes[0]?.id ?? null;
        paint(); toast('Note deleted');
      } catch (err) { toast(err.message, 'error'); }
    }
  });

  el.addEventListener('change', async (e) => {
    if (e.target.id !== 'npShare') return;
    const n = notes.find((x) => x.id === openId); if (!n) return;
    try {
      const row = await q(supabase.from('notes').update({ shared: e.target.checked }).eq('id', n.id).select().single());
      notes[notes.findIndex((x) => x.id === row.id)] = row;
      paintList();
      toast(row.shared ? 'Shared with the team' : 'Back to private');
    } catch (err) { e.target.checked = !e.target.checked; toast(err.message, 'error'); }
  });

  el.querySelector('#npFind').addEventListener('input', (e) => { search = e.target.value; paintList(); });
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', flush);

  function onHide() { if (document.visibilityState === 'hidden') flush(); }

  await load();
  return () => {
    dead = true;
    document.removeEventListener('visibilitychange', onHide);
    window.removeEventListener('pagehide', flush);
    flush();
  };
}
