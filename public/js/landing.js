// Webnox OS home page: background, scroll reveals, "Enter your workspace" and "Join us".
import { initNet } from '/js/net-bg.js';

const $ = (id) => document.getElementById(id);
const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/;
const LAST = 'webnox_last_workspace';
const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// background and the vector
initNet($('lpNet'));
if (reduce) { try { $('lpArt').pauseAnimations(); } catch { /* old browser */ } }

// show the real address in the "how it works" example
document.querySelectorAll('[data-addr]').forEach((n) => { n.textContent = location.host + '/yourname'; });
$('wsHost').textContent = location.host + '/';

// header: big at the top, small and blurred once the page scrolls (two thresholds so it never flickers)
const nav = document.querySelector('.lp-nav');
let small = false;
const onScroll = () => {
  const y = window.scrollY || document.documentElement.scrollTop;
  if (!small && y > 48) { small = true; nav.classList.add('is-small'); }
  else if (small && y < 12) { small = false; nav.classList.remove('is-small'); }
};
window.addEventListener('scroll', onScroll, { passive: true });
onScroll();

// reveal on scroll
const io = 'IntersectionObserver' in window ? new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: .14, rootMargin: '0px 0px -40px 0px' }) : null;
document.querySelectorAll('.lp-reveal').forEach((n) => (io ? io.observe(n) : n.classList.add('in')));
setTimeout(() => document.querySelectorAll('.lp-reveal:not(.in)').forEach((n) => { const r = n.getBoundingClientRect(); if (r.top < innerHeight * 1.2) n.classList.add('in'); }), 2500);   // safety net

// ---------- Enter your workspace ----------
const dlg = $('wsDlg'), form = $('wsForm'), input = $('wsSlug'), err = $('wsErr'), go = $('wsGo'), last = $('wsLast');
let opener = null;
const store = { get() { try { return (localStorage.getItem(LAST) || '').toLowerCase(); } catch { return ''; } } };

async function brand(slug) {
  try {
    const r = await fetch('/api/public/workspace-brand', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug }) });
    const b = await r.json();
    return b && b.name ? b : null;
  } catch { return undefined; }   // undefined = could not check
}
const showErr = (m) => { err.textContent = m; err.hidden = !m; if (m) { input.parentElement.classList.remove('lp-shake'); void input.parentElement.offsetWidth; input.parentElement.classList.add('lp-shake'); } };
const clean = (v) => String(v || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^[^/]*\//, '').replace(/[/?#].*$/, '');

function openDlg(e) {
  opener = e && e.currentTarget && e.currentTarget.focus ? e.currentTarget : null;
  showErr(''); dlg.hidden = false; document.body.style.overflow = 'hidden';
  const remembered = store.get();
  last.hidden = true;
  if (SLUG.test(remembered)) {
    brand(remembered).then((b) => {
      if (!b) return;
      last.innerHTML = '<span>Continue to ' + b.name.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])) + '</span><span aria-hidden="true">→</span>';
      last.onclick = () => { location.assign('/' + b.slug); };
      last.hidden = false;
    });
  }
  setTimeout(() => input.focus(), 60);
}
function closeDlg() { dlg.hidden = true; document.body.style.overflow = ''; if (opener) opener.focus(); if (location.hash === '#workspace') history.replaceState(null, '', location.pathname + location.search); }

document.querySelectorAll('[data-open-ws]').forEach((b) => b.addEventListener('click', openDlg));
$('wsClose').addEventListener('click', closeDlg);
dlg.addEventListener('click', (e) => { if (e.target === dlg) closeDlg(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !dlg.hidden) closeDlg(); });
input.addEventListener('input', () => showErr(''));
if (location.hash === '#workspace') openDlg();

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (go.disabled) return;
  const slug = clean(input.value);
  if (!slug) return showErr('Type your workspace name.');
  if (!SLUG.test(slug)) return showErr('A workspace name uses only letters, numbers and hyphens.');
  go.disabled = true; go.classList.add('is-busy'); showErr('');
  const b = await brand(slug);
  if (b) { go.querySelector('span').textContent = 'Opening ' + b.name + '…'; location.assign('/' + b.slug); return; }
  go.disabled = false; go.classList.remove('is-busy');
  showErr(b === null ? 'We could not find a workspace with that name. Check it and try again.' : 'Could not check right now. Check your connection and try again.');
});
