// Repeating planner events: which days they fall on. Run: node tests/recur.test.mjs
import { occurrenceStarts, expandRows } from '../public/js/eco/todo-recur.js';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  PASS', m); } else { fail++; console.log('  FAIL', m); } };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

ok(eq(occurrenceStarts('2026-12-01', 'daily', '2026-12-03', '2026-12-05'), ['2026-12-03', '2026-12-04', '2026-12-05']), 'daily inside the window');
ok(eq(occurrenceStarts('2026-12-01', 'weekly', '2026-12-01', '2026-12-31'), ['2026-12-01', '2026-12-08', '2026-12-15', '2026-12-22', '2026-12-29']), 'weekly across a month');
ok(eq(occurrenceStarts('2026-12-01', 'weekly', '2027-01-01', '2027-01-31'), ['2027-01-05', '2027-01-12', '2027-01-19', '2027-01-26']), 'weekly picks up where the window starts');
ok(eq(occurrenceStarts('2026-01-31', 'monthly', '2026-01-01', '2026-04-30'), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']), 'monthly on the 31st falls on the last day of short months');
ok(eq(occurrenceStarts('2024-02-29', 'yearly', '2024-01-01', '2028-12-31'), ['2024-02-29', '2025-02-28', '2026-02-28', '2027-02-28', '2028-02-29']), 'yearly on 29 Feb');
ok(eq(occurrenceStarts('2026-12-01', 'daily', '2026-12-01', '2026-12-31', '2026-12-03'), ['2026-12-01', '2026-12-02', '2026-12-03']), 'stops at the end date');
ok(eq(occurrenceStarts('2026-12-10', 'daily', '2026-12-01', '2026-12-12'), ['2026-12-10', '2026-12-11', '2026-12-12']), 'never before the first date');
ok(eq(occurrenceStarts('2026-12-10', 'none', '2026-12-01', '2026-12-31'), ['2026-12-10']), 'a normal entry is just itself');
ok(occurrenceStarts('2020-01-01', 'daily', '2026-11-30', '2026-12-02').length === 3, 'a daily event from years ago is still found quickly');

const rows = [
  { id: 1, plan_date: '2026-12-02', end_date: null, repeat: 'weekly', repeat_until: null, title: 'Standup' },
  { id: 2, plan_date: '2026-11-30', end_date: '2026-12-02', repeat: 'none', title: 'Trip' },
  { id: 3, plan_date: '2026-12-29', end_date: '2026-12-31', repeat: 'none', title: 'Later' },
  { id: 4, plan_date: '2026-11-26', end_date: '2026-11-29', repeat: 'monthly', repeat_until: null, title: 'Long monthly' },
];
const out = expandRows(rows, '2026-12-01', '2026-12-14');
ok(out.filter((r) => r.id === 1).map((r) => r.plan_date).join() === '2026-12-02,2026-12-09', 'a weekly event shows once a week with the same id');
ok(out.some((r) => r.id === 2) && !out.some((r) => r.id === 3), 'entries outside the window are left out');
ok(out.filter((r) => r.id === 4).length === 0, 'a multi-day monthly entry that ended before the window is left out');
const wide = expandRows([{ id: 5, plan_date: '2026-11-29', end_date: '2026-12-02', repeat: 'weekly', repeat_until: null }], '2026-12-01', '2026-12-03');
ok(wide.length === 1 && wide[0].plan_date === '2026-11-29' && wide[0].end_date === '2026-12-02', 'a repeat that began before the window but runs into it is kept');
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
