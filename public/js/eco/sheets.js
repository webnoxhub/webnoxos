// ToDo: Google Sheets linked into the workspace.
//
// The sheet itself stays in Google. Only its address is saved here, and it opens inside the page with the
// Google account the person is already signed in with, so Google decides who may see or change it.
import { supabase } from './supabase.js';
import { q } from './data.js';
import { state } from './state.js';
import { esc, icon, toast, openModal, confirmDialog, loadingBlock, emptyState, copyText, busy } from './ui.js';
import { fmtRelative } from './time.js';
import { nameOf } from './todo-data.js';

const PICK_KEY = 'ehos.sheetOpen';

// Pulls the long id and the tab number out of any Google Sheets link.
export function readSheetUrl(raw) {
  const text = String(raw || '').trim();
  const key = (/\/spreadsheets\/d\/(?:e\/)?([a-zA-Z0-9-_]{20,})/.exec(text) || [])[1];
  if (!key) return null;
  const gid = (/[#?&]gid=(\d+)/.exec(text) || [])[1] || '0';
  return { key, gid };
}
export const embedUrl = (s) =>
  `https://docs.google.com/spreadsheets/d/${s.sheet_key}/edit?rm=minimal&widget=true&chrome=false&gid=${s.gid}`;
export const openUrl = (s) =>
  `https://docs.google.com/spreadsheets/d/${s.sheet_key}/edit#gid=${s.gid}`;

export async function renderSheets(el) {
  let rows = [], openId = null, dead = false;
  const canRemove = (s) => state.isAdmin || s.added_by === state.profile.id;

  el.innerHTML = `<div id="shBox">${loadingBlock(4)}</div>`;
  const box = el.querySelector('#shBox');

  async function load() {
    rows = await q(supabase.from('sheets').select('*').order('title'));
    if (dead) return;
    if (!rows.some((r) => r.id === openId)) {
      try { openId = Number(localStorage.getItem(PICK_KEY)) || null; } catch { /* ignore */ }
    }
    if (!rows.some((r) => r.id === openId)) openId = rows[0]?.id ?? null;
    paint();
  }

  function paint() {
    if (!rows.length) {
      box.innerHTML = `<section class="panel vt-mid">
        <span class="vt-badge">${icon('sheet', 22)}</span>
        <h2>Bring your Google Sheets in here</h2>
        <p>Paste the link to a sheet and it opens right inside the OS, with your own Google account. Nothing from the sheet is copied, so whoever you shared it with in Google is still the only one who can open it.</p>
        <button class="btn btn-primary" data-add>${icon('plus', 15)} Link a sheet</button>
      </section>`;
      return;
    }
    const open = rows.find((r) => r.id === openId) || rows[0];
    box.innerHTML = `<div class="sh">
      <aside class="np-side">
        <div class="np-side-top"><button class="btn btn-primary btn-sm" data-add>${icon('plus', 14)} Link a sheet</button></div>
        <div class="np-list">${rows.map((r) => `<button class="np-item${r.id === open.id ? ' is-on' : ''}" data-open="${r.id}">
            <span class="np-item-top"><b>${esc(r.title)}</b></span>
            ${r.note ? `<span class="np-item-sub">${esc(r.note)}</span>` : ''}
            <span class="np-item-foot">${esc(fmtRelative(r.created_at))} · ${esc(r.added_by === state.profile.id ? 'you' : nameOf(r.added_by))}</span>
          </button>`).join('')}</div>
      </aside>
      <section class="sh-main">
        <div class="np-bar">
          <b class="sh-title">${esc(open.title)}</b>
          <div class="np-bar-acts">
            <a class="btn btn-ghost btn-sm" href="${esc(openUrl(open))}" target="_blank" rel="noopener">${icon('external', 14)} Open in Google</a>
            <button class="btn btn-ghost btn-icon btn-sm" data-copy="${open.id}" title="Copy the link">${icon('copy', 15)}</button>
            <button class="btn btn-ghost btn-icon btn-sm" data-edit="${open.id}" title="Rename">${icon('edit', 15)}</button>
            ${canRemove(open) ? `<button class="btn btn-ghost btn-icon btn-sm np-del" data-del="${open.id}" title="Remove from the OS">${icon('trash', 15)}</button>` : ''}
          </div>
        </div>
        <div class="sh-frame"><iframe src="${esc(embedUrl(open))}" title="${esc(open.title)}" loading="lazy"></iframe></div>
      </section>
    </div>
    <div class="explain">${icon('info', 14)}<span>The sheet opens with the Google account signed in on this browser. If it stays blank, open it in Google first and make sure that account can see it. Removing it here only takes the link off the OS; the sheet itself stays in your Google Drive.</span></div>`;
  }

  function openForm(row) {
    const m = openModal({
      title: row ? 'Edit sheet' : 'Link a Google Sheet',
      icon: 'sheet',
      body: `<div class="form-grid">
        ${row ? '' : `<div class="field span-2"><label for="shUrl">Sheet link</label>
          <input class="input" id="shUrl" placeholder="https://docs.google.com/spreadsheets/d/..." autocomplete="off">
          <small class="muted">In Google Sheets use Share, then Copy link. Paste it here.</small></div>`}
        <div class="field span-2"><label for="shTitle">Name it</label><input class="input" id="shTitle" maxlength="120" value="${esc(row?.title || '')}" placeholder="Monthly budget"></div>
        <div class="field span-2"><label for="shNote">Note</label><input class="input" id="shNote" maxlength="200" value="${esc(row?.note || '')}" placeholder="What this sheet is for"></div>
        <p class="form-error span-2" id="shErr" hidden></p>
      </div>`,
      foot: `<button class="btn btn-ghost" data-cancel>Cancel</button><button class="btn btn-primary" id="shSave">${row ? 'Save' : 'Link it'}</button>`,
    });
    m.querySelector('[data-cancel]').addEventListener('click', () => m.close());
    const err = m.querySelector('#shErr');
    const fail = (msg) => { err.textContent = msg; err.hidden = false; };

    m.querySelector('#shSave').addEventListener('click', () => busy(m.querySelector('#shSave'), async () => {
      const title = m.querySelector('#shTitle').value.trim();
      const note = m.querySelector('#shNote').value.trim();
      try {
        if (row) {
          if (!title) return fail('Give the sheet a name.');
          const saved = await q(supabase.from('sheets').update({ title, note }).eq('id', row.id).select().single());
          rows[rows.findIndex((r) => r.id === row.id)] = saved;
        } else {
          const parsed = readSheetUrl(m.querySelector('#shUrl').value);
          if (!parsed) return fail('That does not look like a Google Sheets link. It should contain /spreadsheets/d/');
          const saved = await q(supabase.from('sheets').insert({
            workspace_id: state.profile.workspace_id, added_by: state.profile.id,
            title: title || 'Untitled sheet', note, url: m.querySelector('#shUrl').value.trim(),
            sheet_key: parsed.key, gid: parsed.gid,
          }).select().single());
          rows.push(saved); openId = saved.id;
          try { localStorage.setItem(PICK_KEY, String(saved.id)); } catch { /* ignore */ }
        }
        rows.sort((a, b) => a.title.localeCompare(b.title));
        m.close(); paint(); toast(row ? 'Sheet saved' : 'Sheet linked');
      } catch (e) { fail(e.message); }
    }));
  }

  el.addEventListener('click', async (e) => {
    if (e.target.closest('[data-add]')) return openForm(null);
    const pick = e.target.closest('[data-open]');
    if (pick) {
      openId = Number(pick.dataset.open);
      try { localStorage.setItem(PICK_KEY, String(openId)); } catch { /* ignore */ }
      paint(); return;
    }
    const ed = e.target.closest('[data-edit]');
    if (ed) return openForm(rows.find((r) => r.id === Number(ed.dataset.edit)));
    const cp = e.target.closest('[data-copy]');
    if (cp) {
      const s = rows.find((r) => r.id === Number(cp.dataset.copy));
      toast(await copyText(openUrl(s)) ? 'Link copied' : 'Could not copy');
      return;
    }
    const del = e.target.closest('[data-del]');
    if (del) {
      const s = rows.find((r) => r.id === Number(del.dataset.del));
      if (!await confirmDialog({ title: `Remove "${s.title}"?`, text: 'This only takes the link off the OS. The sheet itself stays in Google Drive.', confirm: 'Remove', danger: true })) return;
      try {
        await q(supabase.from('sheets').delete().eq('id', s.id));
        rows = rows.filter((r) => r.id !== s.id);
        openId = rows[0]?.id ?? null;
        paint(); toast('Sheet removed');
      } catch (err) { toast(err.message, 'error'); }
    }
  });

  await load();
  return () => { dead = true; };
}
