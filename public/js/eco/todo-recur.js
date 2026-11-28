// Planner: turns a repeating event into the dates it falls on inside a window. Pure, no imports.
const pad = (n) => String(n).padStart(2, '0');
const fmt = (dt) => `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
export const daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / 86400000);
const addD = (s, n) => fmt(new Date(parse(s) + n * 86400000));

// All start dates of a repeating event that are between `from` and `to` (inclusive),
// never after `until`. A 31st becomes the last day of a shorter month.
export function occurrenceStarts(start, rule, from, to, until = null) {
  if (!rule || rule === 'none') return start >= from && start <= to ? [start] : [];
  const [y, m, d] = start.split('-').map(Number);
  const end = until && until < to ? until : to;
  const out = [];
  let i = 0;
  if (rule === 'daily' || rule === 'weekly') {
    const step = rule === 'daily' ? 1 : 7;
    i = Math.max(0, Math.floor(daysBetween(start, from) / step) - 1);
  }
  for (let n = 0; n < 5000; n++, i++) {
    let dt;
    if (rule === 'daily') dt = new Date(Date.UTC(y, m - 1, d + i));
    else if (rule === 'weekly') dt = new Date(Date.UTC(y, m - 1, d + 7 * i));
    else if (rule === 'monthly') { const last = new Date(Date.UTC(y, m + i, 0)).getUTCDate(); dt = new Date(Date.UTC(y, m - 1 + i, Math.min(d, last))); }
    else if (rule === 'yearly') { const last = new Date(Date.UTC(y + i, m, 0)).getUTCDate(); dt = new Date(Date.UTC(y + i, m - 1, Math.min(d, last))); }
    else break;
    const s = fmt(dt);
    if (s > end) break;
    if (s >= from) out.push(s);
  }
  return out;
}

// Planner rows -> one entry per day-span that touches [from, to].
// A repeated entry keeps the row's id and gets the date of that turn.
export function expandRows(rows, from, to) {
  const out = [];
  for (const r of rows) {
    const span = r.end_date ? daysBetween(r.plan_date, r.end_date) : 0;
    if (!r.repeat || r.repeat === 'none') {
      if (r.plan_date <= to && (r.end_date || r.plan_date) >= from) out.push(r);
      continue;
    }
    // an occurrence that began before the window can still run into it
    for (const s of occurrenceStarts(r.plan_date, r.repeat, addD(from, -span), to, r.repeat_until)) {
      out.push({ ...r, plan_date: s, end_date: span ? addD(s, span) : null, _repeat: true });
    }
  }
  return out;
}
