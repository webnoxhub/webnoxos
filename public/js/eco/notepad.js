// ToDo: the Notepad. A note belongs to the person who wrote it and stays private until they share it
// with the workspace. Typing saves itself a moment after you stop.
//
// A note is either written (formatted text, `kind` rich, or plain text from before this existed) or drawn
// (`kind` draw, the strokes of a whiteboard). Text written by somebody else is cleaned before it is shown.
import { supabase } from './supabase.js';
import { q } from './data.js';
import { state } from './state.js';
import { esc, icon, toast, confirmDialog, loadingBlock, emptyState } from './ui.js';
import { fmtRelative } from './time.js';
import { nameOf } from './todo-data.js';
import { toolbarHTML, bindToolbar, cleanHtml, textToHtml } from './rich-text.js';
import { mountSketch, readDrawing, emptyDrawing, BOARD } from './sketch.js';

const SAVE_AFTER = 900;
const PICK_KEY = 'ehos.noteOpen';

// Sends one note to the printer, which is also how a note is saved as a PDF.
function printNote(n) {
  const w = window.open('', '_blank', 'width=820,height=900');
  if (!w) { toast('Allow pop-ups to print a note.', 'error'); return; }
  const title = esc(n.title.trim() || 'Note');
  const safe = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let inner;
  if (n.kind === 'draw') {
    const c = document.createElement('canvas');
    c.width = BOARD.w; c.height = BOARD.h;
    mountSketchTo(c, readDrawing(n.body));
    inner = `<img src="${c.toDataURL('image/png')}" alt="Drawing" style="width:100%;border:1px solid #ddd;border-radius:8px">`;
  } else inner = n.kind === 'rich' ? cleanHtml(n.body) : textToHtml(n.body);
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${safe(n.title.trim() || 'Note')}</title>
    <style>body{margin:40px;font:15px/1.7 Inter,system-ui,sans-serif;color:#111}h1{font-size:22px;margin:0 0 18px}
      img{max-width:100%}blockquote{margin:0 0 0 16px;padding-left:12px;border-left:3px solid #ddd;color:#555}
      pre{background:#f4f4f5;padding:10px;border-radius:6px;overflow:auto}</style></head>
    <body><h1>${title}</h1>${inner}</body></html>`);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 350);
}

// Paints a saved drawing onto a canvas of its own, for printing.
function mountSketchTo(canvas, strokes) {
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:-9999px;width:800px';
  document.body.append(box);
  mountSketch(box, { strokes, readOnly: true });
  const src = box.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0B1020'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(src, 0, 0);
  box.remove();
}

export async function renderNotepad(el) {
  let notes = [], openId = null, search = '', dead = false;
  let timer = null, saving = false, dirty = null;

  el.innerHTML = `<div class="np">
      <aside class="np-side">
        <div class="np-side-top">
          <div class="np-new"><button class="btn btn-primary btn-sm" data-new="rich">${icon('plus', 14)} Write</button>
            <button class="btn btn-sm" data-new="draw" title="A whiteboard you draw on">${icon('edit', 14)} Draw</button></div>
          <label class="np-find">${icon('search', 14)}<input id="npFind" type="search" placeholder="Search notes" aria-label="Search notes"></label>
        </div>
        <div class="np-list" id="npList">${loadingBlock(4)}</div>
      </aside>
      <section class="np-main" id="npMain"></section>
    </div>
    <div class="explain">${icon('info', 14)}<span>A note is yours alone until you turn on Share with team. Shared notes can be read by everyone in the workspace, and only you can change or delete them.</span></div>`;

  const listEl = el.querySelector('#npList'), mainEl = el.querySelector('#npMain');
  const mine = (n) => n.user_id === state.profile.id;
  const titleOf = (n) => n.title.trim() || firstLine(n) || 'Untitled note';
  // a line to show under the title in the list, whatever the note holds
  function firstLine(n) {
    if (n.kind === 'draw') { const c = readDrawing(n.body).length; return c ? `Drawing · ${c} stroke${c === 1 ? '' : 's'}` : 'Empty board'; }
    const text = n.kind === 'rich'
      ? new DOMParser().parseFromString(cleanHtml(n.body), 'text/html').body.textContent
      : n.body;
    return String(text || '').split('\n').find((l) => l.trim())?.trim().slice(0, 60) || '';
  }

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
        <span class="np-item-top">${n.pinned ? `<i class="np-pin" title="Pinned">${icon('flag', 12)}</i>` : ''}${n.kind === 'draw' ? `<i class="np-pin" title="Drawing">${icon('edit', 12)}</i>` : ''}<b>${esc(titleOf(n))}</b></span>
        <span class="np-item-sub">${esc(firstLine(n) || 'Empty')}</span>
        <span class="np-item-foot">${esc(fmtRelative(n.updated_at))}${n.shared ? ' · <i>Shared</i>' : ''}${mine(n) ? '' : ' · ' + esc(nameOf(n.user_id))}</span>
      </button>`).join('');
  }

  let sketch = null;   // the live whiteboard, when the open note is a drawing

  function paintOne() {
    sketch = null;
    const n = notes.find((x) => x.id === openId);
    if (!n) { mainEl.innerHTML = emptyState('No note open', 'Pick a note on the left, or start a new one.'); return; }
    const own = mine(n);
    const draw = n.kind === 'draw';
    mainEl.innerHTML = `
      <div class="np-bar">
        <input class="np-title" id="npTitle" value="${esc(n.title)}" placeholder="Title" maxlength="200" ${own ? '' : 'readonly'}>
        <div class="np-bar-acts">
          <span class="np-state" id="npState">${esc(own ? 'Saved ' + fmtRelative(n.updated_at) : 'Shared by ' + nameOf(n.user_id))}</span>
          ${own ? `<span class="np-share"><label class="switch" title="Everyone in the workspace can read it"><input type="checkbox" id="npShare" ${n.shared ? 'checked' : ''} aria-label="Share with team"><span></span></label><em>Share with team</em></span>
          <button class="btn btn-ghost btn-icon btn-sm${n.pinned ? ' is-on' : ''}" data-pin title="${n.pinned ? 'Unpin' : 'Pin to the top'}" aria-pressed="${n.pinned}">${icon('flag', 15)}</button>
          ${draw ? '' : `<button class="btn btn-ghost btn-icon btn-sm" data-copy title="Copy the note">${icon('copy', 15)}</button>`}
          <button class="btn btn-ghost btn-icon btn-sm" data-print title="Print or save as PDF">${icon('download', 15)}</button>
          <button class="btn btn-ghost btn-icon btn-sm np-del" data-del title="Delete">${icon('trash', 15)}</button>`
        : `${draw ? '' : `<button class="btn btn-ghost btn-icon btn-sm" data-copy title="Copy the note">${icon('copy', 15)}</button>`}
           <button class="btn btn-ghost btn-icon btn-sm" data-print title="Print or save as PDF">${icon('download', 15)}</button>`}
        </div>
      </div>
      ${draw ? '<div class="np-draw" id="npDraw"></div>'
        : `${own ? toolbarHTML() : ''}<div class="np-rich" id="npBody" ${own ? 'contenteditable="true" spellcheck="true"' : ''} role="textbox" aria-multiline="true" aria-label="Note"></div>`}`;

    if (draw) {
      sketch = mountSketch(mainEl.querySelector('#npDraw'), {
        strokes: readDrawing(n.body), readOnly: !own,
        onChange: (body) => queue({ body }),
      });
      return;
    }

    const body = mainEl.querySelector('#npBody');
    body.innerHTML = n.kind === 'rich' ? cleanHtml(n.body) : textToHtml(n.body);
    if (!own) return;

    const t = mainEl.querySelector('#npTitle');
    t.addEventListener('input', () => queue({ title: t.value }));
    const saveBody = () => queue({ body: cleanHtml(body.innerHTML), kind: 'rich' });
    body.addEventListener('input', saveBody);
    // anything pasted in arrives as plain text, so a copied web page cannot bring its markup with it
    body.addEventListener('paste', (e) => {
      e.preventDefault();
      const text = (e.clipboardData || window.clipboardData).getData('text/plain');
      document.execCommand('insertText', false, text);
    });
    bindToolbar(mainEl.querySelector('.rt-bar'), body, saveBody);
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

    const made = e.target.closest('[data-new]');
    if (made) {
      const kind = made.dataset.new === 'draw' ? 'draw' : 'rich';
      try {
        const row = await q(supabase.from('notes').insert({
          workspace_id: state.profile.workspace_id, user_id: state.profile.id, title: '', kind,
          body: kind === 'draw' ? emptyDrawing() : '',
        }).select().single());
        notes.unshift(row); await open(row.id);
        mainEl.querySelector('#npTitle')?.focus();
      } catch (err) { toast(err.message, 'error'); }
      return;
    }

    const n = notes.find((x) => x.id === openId);
    if (!n) return;

    if (e.target.closest('[data-copy]')) {
      const { copyText } = await import('./ui.js');
      const text = n.kind === 'rich'
        ? new DOMParser().parseFromString(cleanHtml(n.body), 'text/html').body.innerText
        : n.body;
      toast(await copyText((n.title ? n.title + '\n\n' : '') + text) ? 'Note copied' : 'Could not copy', 'ok');
      return;
    }
    if (e.target.closest('[data-print]')) { printNote(n); return; }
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
