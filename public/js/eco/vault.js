// ToDo: Credentials. A locked place for logins the team shares.
//
// The passphrase is typed here and never sent anywhere. Each password is sealed in this browser before it is
// saved, so the database holds nothing readable. That also means nobody, this app included, can get a
// password back if the passphrase is lost.
import { supabase } from './supabase.js';
import { q } from './data.js';
import { state } from './state.js';
import { esc, icon, toast, openModal, confirmDialog, loadingBlock, emptyState, copyText, busy } from './ui.js';
import { fmtRelative } from './time.js';
import { nameOf } from './todo-data.js';
import { randomSalt, deriveKey, seal, unseal, makeVerifier, checkVerifier, suggestPassword, ITERATIONS } from './vault-crypto.js';

const LOCK_AFTER = 10 * 60_000;   // locks itself after this long without a click or a key

let key = null;                   // the unlocked key, kept in this tab's memory only
let lockAt = 0;

export function lockVault() { key = null; lockAt = 0; }
window.addEventListener('pagehide', lockVault);

export async function renderVault(el) {
  let meta = null, items = [], search = '', dead = false, tick = null;
  const canManage = state.isAdmin;

  el.innerHTML = `<div id="vaultBox">${loadingBlock(4)}</div>`;
  const box = el.querySelector('#vaultBox');

  async function load() {
    [meta, items] = await Promise.all([
      q(supabase.from('vault_meta').select('*').maybeSingle()),
      q(supabase.from('vault_items').select('*').order('title')),
    ]);
    if (!dead) paint();
  }

  function touch() { if (key) lockAt = Date.now() + LOCK_AFTER; }

  function paint() {
    if (!meta) return paintSetup();
    if (!key) return paintLocked();
    paintList();
  }

  // ---------- no passphrase yet ----------
  function paintSetup() {
    box.innerHTML = `<section class="panel vt-mid">
      <span class="vt-badge">${icon('key', 22)}</span>
      <h2>Keep your team's logins in one place</h2>
      <p>Choose one passphrase for this workspace. Every password here is locked with it inside your browser, so nobody can read them from the database, not even us.</p>
      <p class="vt-warn">${icon('alert', 14)} Write the passphrase down somewhere safe. If it is lost, what is stored here cannot be opened again by anyone.</p>
      ${canManage ? '<button class="btn btn-primary" data-setup>Set the passphrase</button>'
        : '<p class="muted">An Admin needs to set the passphrase before this can be used.</p>'}
    </section>`;
  }

  // ---------- locked ----------
  function paintLocked() {
    box.innerHTML = `<section class="panel vt-mid">
      <span class="vt-badge">${icon('shield', 22)}</span>
      <h2>Credentials are locked</h2>
      <p>${items.length ? `${items.length} ${items.length === 1 ? 'login is' : 'logins are'} stored here.` : 'Nothing is stored here yet.'} Type the workspace passphrase to open them.</p>
      <form class="vt-unlock" id="vtUnlock">
        <input type="password" id="vtPass" class="input" placeholder="Workspace passphrase" autocomplete="off" aria-label="Workspace passphrase">
        <button class="btn btn-primary" type="submit">Unlock</button>
      </form>
      <p class="form-error" id="vtErr" hidden></p>
    </section>`;
    setTimeout(() => box.querySelector('#vtPass')?.focus(), 40);
  }

  // ---------- unlocked ----------
  function paintList() {
    const s = search.trim().toLowerCase();
    const rows = items.filter((i) => !s || (i.title + ' ' + i.username + ' ' + i.url).toLowerCase().includes(s));
    box.innerHTML = `
      <div class="vt-bar">
        <label class="np-find">${icon('search', 14)}<input id="vtFind" type="search" placeholder="Search logins" value="${esc(search)}" aria-label="Search logins"></label>
        <span class="vt-open">${icon('shield', 14)} Unlocked</span>
        <button class="btn btn-ghost btn-sm" data-lock>Lock now</button>
        <button class="btn btn-primary btn-sm" data-add>${icon('plus', 14)} Add login</button>
      </div>
      <section class="panel">${rows.length ? `<div class="table-wrap"><table class="table">
        <thead><tr><th>What it is for</th><th>Username</th><th>Password</th><th>Who can see</th><th>Updated</th><th class="r">Actions</th></tr></thead>
        <tbody>${rows.map((i) => `<tr data-row="${i.id}">
          <td><b>${esc(i.title)}</b>${i.url ? `<div class="small"><a href="${esc(safeUrl(i.url))}" target="_blank" rel="noopener">${esc(i.url)}</a></div>` : ''}</td>
          <td>${i.username ? `<span class="vt-mono">${esc(i.username)}</span> <button class="btn btn-ghost btn-icon btn-sm" data-cuser="${i.id}" title="Copy the username">${icon('copy', 14)}</button>` : '<span class="muted">—</span>'}</td>
          <td><span class="vt-mono vt-secret" data-show="${i.id}">••••••••</span>
            <button class="btn btn-ghost btn-icon btn-sm" data-eye="${i.id}" title="Show the password">${icon('eye', 14)}</button>
            <button class="btn btn-ghost btn-icon btn-sm" data-cpass="${i.id}" title="Copy the password">${icon('copy', 14)}</button></td>
          <td>${i.everyone ? '<span class="badge active">Everyone</span>' : '<span class="badge">Admins only</span>'}</td>
          <td class="muted small">${esc(fmtRelative(i.updated_at))}<div>by ${esc(i.created_by === state.profile.id ? 'you' : nameOf(i.created_by))}</div></td>
          <td class="r"><button class="btn btn-ghost btn-sm" data-edit="${i.id}">Edit</button>
            ${canRemove(i) ? `<button class="btn btn-ghost btn-icon btn-sm np-del" data-del="${i.id}" title="Delete">${icon('trash', 14)}</button>` : ''}</td>
        </tr>`).join('')}</tbody></table></div>`
        : emptyState(s ? 'Nothing matches that' : 'No logins saved yet', s ? 'Try another word.' : 'Add the first one and it will be locked right away.')}
      </section>
      <div class="explain">${icon('info', 14)}<span>Everything is locked with the workspace passphrase inside your browser. This list locks itself after ten quiet minutes, and whenever you close the tab. "Admins only" entries stay hidden from the rest of the team.</span></div>`;
  }

  const canRemove = (i) => canManage || i.created_by === state.profile.id;
  const safeUrl = (u) => (/^https?:\/\//i.test(u) ? u : 'https://' + u);

  // ---------- add and edit ----------
  function openForm(item) {
    const m = openModal({
      title: item ? 'Edit login' : 'Add login',
      icon: 'key',
      body: `<form id="vtForm" class="form-grid">
        <div class="field span-2"><label for="vtTitle">What it is for</label><input class="input" id="vtTitle" name="title" required maxlength="120" value="${esc(item?.title || '')}" placeholder="Facebook page, hosting panel, client email"></div>
        <div class="field"><label for="vtUser">Username or email</label><input class="input" id="vtUser" name="username" maxlength="200" value="${esc(item?.username || '')}" autocomplete="off"></div>
        <div class="field"><label for="vtNew">Password</label>
          <span class="vt-pass"><input class="input" name="password" type="text" id="vtNew" autocomplete="off" placeholder="${item ? 'Leave as it is' : ''}">
          <button class="btn btn-ghost btn-icon btn-sm" type="button" data-gen title="Suggest a strong password">${icon('refresh', 14)}</button></span></div>
        <div class="field span-2"><label for="vtUrl">Web address</label><input class="input" id="vtUrl" name="url" maxlength="300" value="${esc(item?.url || '')}" placeholder="example.com"></div>
        <div class="field span-2"><label for="vtNotes">Notes</label><textarea class="input" id="vtNotes" name="notes" rows="3" placeholder="Recovery codes, which account it belongs to, anything else"></textarea></div>
        <div class="field span-2"><label for="vtWho">Who can see it</label>
          <select class="select" id="vtWho" name="everyone"><option value="">Admins and Managers only</option><option value="1" ${item?.everyone ? 'selected' : ''}>Everyone in the workspace</option></select></div>
        <p class="form-error span-2" id="vtFormErr" hidden></p>
      </form>`,
      foot: `<button class="btn btn-ghost" data-cancel>Cancel</button><button class="btn btn-primary" id="vtSave">${item ? 'Save' : 'Add login'}</button>`,
    });
    const form = m.querySelector('#vtForm'), err = m.querySelector('#vtFormErr');
    m.querySelector('[data-cancel]').addEventListener('click', () => m.close());
    m.querySelector('[data-gen]').addEventListener('click', () => { m.querySelector('#vtNew').value = suggestPassword(); });

    // the secret of an entry being edited is opened only once the form is on screen
    if (item) unseal(key, item.sealed).then((secret) => {
      if (!secret) { err.textContent = 'This entry was locked with a different passphrase, so it cannot be opened.'; err.hidden = false; return; }
      form.password.value = secret.password || '';
      form.notes.value = secret.notes || '';
    });

    m.querySelector('#vtSave').addEventListener('click', () => busy(m.querySelector('#vtSave'), async () => {
      const title = form.title.value.trim();
      if (!title) { err.textContent = 'Say what this login is for.'; err.hidden = false; return; }
      err.hidden = true;
      const row = {
        title,
        username: form.username.value.trim(),
        url: form.url.value.trim(),
        everyone: !!form.everyone.value,
        sealed: await seal(key, { password: form.password.value, notes: form.notes.value }),
      };
      try {
        if (item) {
          const saved = await q(supabase.from('vault_items').update(row).eq('id', item.id).select().single());
          items[items.findIndex((x) => x.id === item.id)] = saved;
        } else {
          const saved = await q(supabase.from('vault_items').insert({ ...row, workspace_id: state.profile.workspace_id, created_by: state.profile.id }).select().single());
          items.push(saved);
        }
        items.sort((a, b) => a.title.localeCompare(b.title));
        m.close(); paintList(); toast(item ? 'Login saved' : 'Login added');
      } catch (e2) { err.textContent = e2.message; err.hidden = false; }
    }));
  }

  // ---------- events ----------
  el.addEventListener('click', async (e) => {
    touch();
    if (e.target.closest('[data-setup]')) return setupPass();
    if (e.target.closest('[data-lock]')) { lockVault(); paint(); toast('Locked'); return; }
    if (e.target.closest('[data-add]')) return openForm(null);

    const edit = e.target.closest('[data-edit]');
    if (edit) return openForm(items.find((i) => i.id === Number(edit.dataset.edit)));

    const eye = e.target.closest('[data-eye]');
    if (eye) {
      const i = items.find((x) => x.id === Number(eye.dataset.eye));
      const cell = box.querySelector(`[data-show="${i.id}"]`);
      if (cell.dataset.on) { cell.textContent = '••••••••'; delete cell.dataset.on; eye.title = 'Show the password'; return; }
      const secret = await unseal(key, i.sealed);
      if (!secret) return toast('This entry was locked with a different passphrase.', 'error');
      cell.textContent = secret.password || '(no password saved)';
      cell.dataset.on = '1'; eye.title = 'Hide the password';
      setTimeout(() => { if (cell.dataset.on) { cell.textContent = '••••••••'; delete cell.dataset.on; } }, 30_000);
      return;
    }

    const cp = e.target.closest('[data-cpass]');
    if (cp) {
      const i = items.find((x) => x.id === Number(cp.dataset.cpass));
      const secret = await unseal(key, i.sealed);
      if (!secret) return toast('This entry was locked with a different passphrase.', 'error');
      toast(await copyText(secret.password || '') ? 'Password copied' : 'Could not copy', secret.password ? 'ok' : 'error');
      return;
    }
    const cu = e.target.closest('[data-cuser]');
    if (cu) {
      const i = items.find((x) => x.id === Number(cu.dataset.cuser));
      toast(await copyText(i.username) ? 'Username copied' : 'Could not copy');
      return;
    }
    const del = e.target.closest('[data-del]');
    if (del) {
      const i = items.find((x) => x.id === Number(del.dataset.del));
      if (!await confirmDialog({ title: `Delete "${i.title}"?`, text: 'The login goes for good. This cannot be undone.', confirm: 'Delete', danger: true })) return;
      try {
        await q(supabase.from('vault_items').delete().eq('id', i.id));
        items = items.filter((x) => x.id !== i.id);
        paintList(); toast('Login deleted');
      } catch (err) { toast(err.message, 'error'); }
    }
  });

  el.addEventListener('input', (e) => { touch(); if (e.target.id === 'vtFind') { search = e.target.value; paintList(); box.querySelector('#vtFind')?.focus(); } });
  el.addEventListener('keydown', touch);

  el.addEventListener('submit', async (e) => {
    if (e.target.id !== 'vtUnlock') return;
    e.preventDefault();
    const pass = box.querySelector('#vtPass').value, err = box.querySelector('#vtErr');
    const btn = e.target.querySelector('button');
    await busy(btn, async () => {
      const k = await deriveKey(pass, meta.salt, meta.iterations);
      if (!await checkVerifier(k, meta.verifier)) {
        err.textContent = 'That passphrase does not open this workspace. Try again.'; err.hidden = false;
        return;
      }
      key = k; touch(); startTimer(); paint();
    });
  });

  function setupPass() {
    const m = openModal({
      title: 'Set the workspace passphrase',
      icon: 'key',
      body: `<form id="vtSet" class="form-grid">
        <p class="muted span-2" style="margin:0">Pick something long that you will remember, and keep a copy somewhere safe. It is never sent anywhere, so it cannot be reset or recovered later.</p>
        <div class="field"><label for="vtPassA">Passphrase</label><input class="input" id="vtPassA" name="a" type="password" autocomplete="new-password" minlength="8"></div>
        <div class="field"><label for="vtPassB">Type it again</label><input class="input" id="vtPassB" name="b" type="password" autocomplete="new-password"></div>
        <p class="form-error span-2" id="vtSetErr" hidden></p>
      </form>`,
      foot: `<button class="btn btn-ghost" data-cancel>Cancel</button><button class="btn btn-primary" id="vtSetGo">Set passphrase</button>`,
    });
    const f = m.querySelector('#vtSet'), err = m.querySelector('#vtSetErr');
    m.querySelector('[data-cancel]').addEventListener('click', () => m.close());
    m.querySelector('#vtSetGo').addEventListener('click', () => busy(m.querySelector('#vtSetGo'), async () => {
      const a = f.a.value, b = f.b.value;
      if (a.length < 8) { err.textContent = 'Use at least 8 characters.'; err.hidden = false; return; }
      if (a !== b) { err.textContent = 'The two do not match.'; err.hidden = false; return; }
      try {
        const salt = randomSalt();
        const k = await deriveKey(a, salt, ITERATIONS);
        meta = await q(supabase.from('vault_meta').insert({
          workspace_id: state.profile.workspace_id, salt, verifier: await makeVerifier(k), iterations: ITERATIONS, created_by: state.profile.id,
        }).select().single());
        key = k; touch(); startTimer();
        m.close(); paint(); toast('Credentials are ready');
      } catch (e) { err.textContent = e.message; err.hidden = false; }
    }));
  }

  function startTimer() {
    clearInterval(tick);
    tick = setInterval(() => {
      if (!key) return;
      if (Date.now() > lockAt) { lockVault(); if (!dead) paint(); }
    }, 15_000);
  }
  if (key) { touch(); startTimer(); }

  await load();
  return () => { dead = true; clearInterval(tick); };
}
