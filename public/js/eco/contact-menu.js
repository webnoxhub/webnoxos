// Phone and email buttons that always lead somewhere.
// A plain mailto: or tel: link does nothing on a computer with no mail or calling app set up, so each
// button opens a small menu: webmail, the mail app, or copy the address.
import { esc, icon, toast, copyText } from './ui.js';

export function outreachBlock({ phone, email, wa }) {
  const btn = (attr, value, label) =>
    `<button type="button" class="out" data-${attr}="${esc(value)}" title="${esc(label)}" aria-label="${esc(label)}" aria-haspopup="menu">${icon(attr === 'call' ? 'phone' : 'mail', 15)}</button>`;
  return `<div class="outreach">
    ${phone ? btn('call', phone, 'Call ' + phone) : `<span title="No phone">${icon('phone', 15)}</span>`}
    ${wa ? `<a class="wa" href="${esc(wa)}" target="_blank" rel="noopener" title="WhatsApp" aria-label="WhatsApp">${icon('chat', 15)}</a>` : `<span title="No phone">${icon('chat', 15)}</span>`}
    ${email ? btn('mail', email, 'Email ' + email) : `<span title="No email">${icon('mail', 15)}</span>`}
  </div>`;
}

// Handles clicks on every outreach button inside root (now and after a redraw).
export function bindOutreach(root) {
  root.addEventListener('click', (e) => {
    const call = e.target.closest('[data-call]');
    if (call) { openMenu(call, phoneItems(call.dataset.call)); return; }
    const mail = e.target.closest('[data-mail]');
    if (mail) openMenu(mail, mailItems(mail.dataset.mail));
  });
}

const openTab = (url) => window.open(url, '_blank', 'noopener');

function phoneItems(phone) {
  return { head: phone, items: [
    { label: 'Call', run: () => { window.location.href = 'tel:' + phone.replace(/[^\d+]/g, ''); } },
    { label: 'Copy number', run: () => copyOne(phone, 'Number') },
  ] };
}

function mailItems(email) {
  const to = encodeURIComponent(email);
  return { head: email, items: [
    { label: 'Gmail', run: () => openTab('https://mail.google.com/mail/?view=cm&fs=1&to=' + to) },
    { label: 'Outlook', run: () => openTab('https://outlook.office.com/mail/deeplink/compose?to=' + to) },
    { label: 'Mail app', run: () => { window.location.href = 'mailto:' + email; } },
    { label: 'Copy address', run: () => copyOne(email, 'Email address') },
  ] };
}

async function copyOne(text, what) {
  toast(await copyText(text) ? what + ' copied' : 'Could not copy, the address is ' + text, 'ok');
}

let close = null;
function openMenu(btn, { head, items }) {
  if (close) { const was = close.btn; close(); if (was === btn) return; }
  const menu = document.createElement('div');
  menu.className = 'out-menu';
  menu.setAttribute('role', 'menu');
  menu.innerHTML = `<div class="head">${esc(head)}</div>${items.map((it, i) =>
    `<button type="button" role="menuitem" data-i="${i}">${esc(it.label)}</button>`).join('')}`;
  document.body.append(menu);

  const r = btn.getBoundingClientRect();
  const w = menu.offsetWidth, h = menu.offsetHeight;
  menu.style.left = Math.round(Math.min(Math.max(8, r.left), window.innerWidth - w - 8)) + 'px';
  const below = r.bottom + 6;
  menu.style.top = Math.round(below + h > window.innerHeight - 8 ? Math.max(8, r.top - h - 6) : below) + 'px';
  menu.querySelector('button')?.focus();

  const done = () => { menu.remove(); document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', key, true); window.removeEventListener('scroll', done, true); window.removeEventListener('resize', done); close = null; };
  const away = (e) => { if (!menu.contains(e.target) && e.target !== btn) done(); };
  const key = (e) => { if (e.key === 'Escape') { done(); btn.focus(); } };
  done.btn = btn; close = done;
  document.addEventListener('pointerdown', away, true);
  document.addEventListener('keydown', key, true);
  window.addEventListener('scroll', done, true);
  window.addEventListener('resize', done);
  menu.addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]');
    if (!b) return;
    const run = items[Number(b.dataset.i)].run;
    done();
    run();
  });
}
