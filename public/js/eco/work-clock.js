// The small "worked today" clock in the top bar. The server owns the number (active time in the app today,
// counted once); the browser only keeps it ticking while the person is active, and stops it at idle and sign out.
import { supabase } from './supabase.js';
import { rpc } from './data.js';
import { fmtClock, fmtDuration } from './time.js';

const RESYNC_MS = 60_000;
const SWEEP_MS = 30 * 60_000;

export function mountWorkClock(slot) {
  if (!slot) return;
  let base = 0, target = 0, dayEnd = 0, running = false, at = Date.now(), loaded = false;

  slot.innerHTML = `<div class="wk-pill" role="status" aria-label="Time worked today" hidden>
      <span class="wk-dot" aria-hidden="true"></span><span class="wk-time">0:00:00</span><span class="wk-of"></span></div>`;
  const pill = slot.firstElementChild, timeEl = pill.querySelector('.wk-time'), ofEl = pill.querySelector('.wk-of');
  const targetLabel = () => (target % 3600 ? fmtDuration(target) : `${target / 3600}h`);

  const secondsNow = () => base + (running ? (Date.now() - at) / 1000 : 0);

  function paint() {
    if (!loaded) return;
    const s = secondsNow();
    const over = target > 0 && s >= target;
    timeEl.textContent = over ? '+' + fmtClock(s - target) : fmtClock(s);
    ofEl.textContent = target > 0 && !over ? '/ ' + targetLabel() : '';
    pill.classList.toggle('is-over', over);
    pill.classList.toggle('is-live', running);
    pill.title = `Worked today: ${fmtDuration(s)}` + (target > 0 ? ` of ${fmtDuration(target)}${over ? ' (target reached, extra time shows as +)' : ''}` : '')
      + `. Counts only while you are active in the app${running ? '' : '; paused right now'}.`;
    pill.hidden = false;
  }

  let inflight = null;
  async function sync() {
    if (inflight) return inflight;
    inflight = rpc('my_work_today').then((r) => {
      if (!r) return;
      base = Number(r.seconds) || 0; target = Number(r.target) || 0; running = !!r.active; at = Date.now();
      dayEnd = Date.parse(r.day_end) || 0; loaded = true;
      paint();
    }).catch(() => { /* keep what is showing */ }).finally(() => { inflight = null; });
    return inflight;
  }

  // ticking, and a new day starts at the workspace's midnight
  setInterval(() => { paint(); if (dayEnd && Date.now() >= dayEnd) sync(); }, 1000);
  setInterval(sync, RESYNC_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); });
  window.addEventListener('ehos:presence', (e) => {
    const active = e.detail?.state === 'active';
    if (loaded) { base = secondsNow(); at = Date.now(); running = active; paint(); }
    setTimeout(sync, 1500);   // let the heartbeat land first, then take the server's number
  });
  sync();

  // The daily check of finished days (tells the Admin who fell short). Safe to repeat; the server does it once.
  const sweep = () => supabase.rpc('work_sweep').then(() => {}, () => {});
  setTimeout(sweep, 4000);
  setInterval(sweep, SWEEP_MS);
}
