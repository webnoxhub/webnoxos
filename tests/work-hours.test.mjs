// Daily work target (PART 22): what counts as worked time, the clock RPC, and the daily check that tells the Admin.
// Run: node tests/work-hours.test.mjs
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const schema = fs.readFileSync(path.join(here, '..', 'supabase', 'schema.sql'), 'utf8');
const migration = fs.readFileSync(path.join(here, '..', 'supabase', '20261202_work_hours.sql'), 'utf8');
process.on('unhandledRejection', (e) => { console.log('UNCAUGHT:', String(e.message).slice(0, 300)); process.exit(1); });

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  PASS', m); } else { fail++; console.log('  FAIL', m); } };

const PRE = `
  create role anon nologin; create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}'::jsonb);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth, public to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant all on sequences to anon, authenticated;
  alter default privileges in schema public grant execute on functions to anon, authenticated;
`;
const db = new PGlite();
const q = async (sql, params) => (await db.query(sql, params)).rows;
const ex = (sql) => db.exec(sql);
async function as(uid, fn) {
  await ex(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false);`);
  try { return await fn(); } finally { await ex(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}

await ex(PRE);
await ex(schema);
await ex(migration);
await ex(migration);
ok(true, 'schema (with PART 22) loads, and the stand-alone migration runs twice');

const mk = async (email, name) => (await q(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`, [email, { name }]))[0].id;
const WS = (await q(`insert into workspaces(name,slug,short_code) values ('Alpha Co','alpha','AL') returning id`))[0].id;
const person = async (email, name, type) => {
  const id = await mk(email, name);
  await q(`update profiles set workspace_id=$2, account_type=$3, created_at = now() - interval '30 days' where id=$1`, [id, WS, type]);
  return id;
};
const ADMIN = await person('boss@alpha.com', 'Alpha Boss', 'admin');
const SARA = await person('sara@alpha.com', 'Sara Khan', 'member');
const OMAR = await person('omar@alpha.com', 'Omar Ali', 'member');
await q(`update app_settings set timezone='UTC' where workspace_id=$1`, [WS]);
ok((await q(`select daily_target_minutes d from app_settings where workspace_id=$1`, [WS]))[0].d === 120, 'the default target is 2 hours (120 minutes)');

// a finished session with one active interval, at hours relative to the start of yesterday (UTC)
const Y = `(date_trunc('day', now() at time zone 'UTC') - interval '1 day')`;
const T = (h) => `(${Y} + interval '${h} hours') at time zone 'UTC'`;
async function session(user, a, b, state = 'active') {
  const s = (await q(`insert into user_sessions (workspace_id, user_id, started_at, last_seen_at, ended_at, end_reason)
    values ($1, $2, ${T(a)}, ${T(b)}, ${T(b)}, 'logout') returning id`, [WS, user]))[0].id;
  await q(`insert into activity_intervals (workspace_id, session_id, user_id, state, started_at, ended_at) values ($1, $2, $3, $4, ${T(a)}, ${T(b)})`, [WS, s, user, state]);
}
const secs = async (user, a, b) => (await q(`select work_active_seconds($1, ${T(a)}, ${T(b)}) s`, [user]))[0].s;

console.log('\nWhat counts as worked time');
await session(SARA, 9, 10);                       // 1h
await session(SARA, 9.5, 10.5);                   // overlaps: a second device
await session(SARA, 12, 12.5, 'idle');            // idle never counts
ok(await secs(SARA, 0, 24) === 5400, 'two overlapping sessions are counted once (9:00 to 10:30 = 1h 30m), idle is left out');
ok(await secs(SARA, 9.75, 10.25) === 1800, 'only the part inside the asked range counts');
ok(await secs(OMAR, 0, 24) === 0, 'someone who never signed in has 0');

console.log('\nThe clock in the top bar');
const sara = await as(SARA, async () => (await q(`select my_work_today() r`))[0].r);
ok(sara.target === 7200 && sara.seconds === 0 && sara.active === false, 'a member gets a 2 hour target; yesterday does not count towards today');
const boss = await as(ADMIN, async () => (await q(`select my_work_today() r`))[0].r);
ok(boss.target === 0, 'the Admin has no target');
// a live session right now
const live = (await q(`insert into user_sessions (workspace_id, user_id, started_at, last_seen_at) values ($1, $2, now() - interval '10 minutes', now()) returning id`, [WS, SARA]))[0].id;
await q(`insert into activity_intervals (workspace_id, session_id, user_id, state, started_at) values ($1, $2, $3, 'active', now() - interval '10 minutes')`, [WS, live, SARA]);
const sara2 = await as(SARA, async () => (await q(`select my_work_today() r`))[0].r);
ok(sara2.active === true && sara2.seconds >= 590 && sara2.seconds <= 660, 'a live session counts up to this moment (about 10 minutes)');
await q(`update user_sessions set ended_at = now(), end_reason = 'logout' where id = $1`, [live]);
await q(`update activity_intervals set ended_at = now() where session_id = $1`, [live]);
const sara3 = await as(SARA, async () => (await q(`select my_work_today() r`))[0].r);
ok(sara3.active === false && sara3.seconds >= 590 && sara3.seconds <= 660, 'after sign out the clock stops and keeps what was earned');

console.log('\nThe daily check');
await session(OMAR, 9, 12);                       // 3h: more than the target
await as(ADMIN, () => q(`select work_sweep()`));
const results = await q(`select user_id, worked_seconds, target_seconds from work_day_results where day = (now() at time zone 'UTC')::date - 1`);
ok(results.length === 2 && !results.some((r) => r.user_id === ADMIN), 'yesterday was checked for both members and not for the Admin');
ok(results.find((r) => r.user_id === OMAR).worked_seconds === 10800, "Omar's 3 hours are recorded");
const notes = await q(`select user_id, kind, title, body, link from notifications where kind = 'work_target'`);
ok(notes.length === 1 && notes[0].user_id === ADMIN, 'only Sara fell short, and only the Admin was told');
ok(notes[0].title === 'Sara Khan did not complete the daily work target', 'the notice title is in English: ' + notes[0].title);
ok(/^Sara Khan worked 1h 30m of the 2h target on \d{1,2} \w{3} \d{4}\.$/.test(notes[0].body), 'the notice says how much and of what: ' + notes[0].body);
ok(notes[0].link === '#/tracking?member=' + SARA, 'the notice opens Sara in Work tracking');
ok((await q(`select count(*)::int c from activity_logs where action = 'work_target_missed' and subject_id = $1`, [SARA]))[0].c === 1, 'it is also written to the activity log');
await as(ADMIN, () => q(`select work_sweep()`));
await as(SARA, () => q(`select work_sweep()`));
ok((await q(`select count(*)::int c from notifications where kind = 'work_target'`))[0].c === 1, 'checking again, or from another account, never tells twice');

console.log('\nNew people and report access');
const NEW = await mk('new@alpha.com', 'New Hire');
await q(`update profiles set workspace_id=$2, account_type='member' where id=$1`, [NEW, WS]);   // created just now
await q(`delete from work_day_results`); await q(`delete from work_sweeps`); await q(`delete from notifications`);
await as(ADMIN, () => q(`select work_sweep()`));
ok(!(await q(`select 1 from work_day_results where user_id = $1`, [NEW])).length, 'someone who joined after the day began is not held to that day');
const seen = await as(OMAR, () => q(`select user_id from work_day_results`));
ok(seen.length === 1 && seen[0].user_id === OMAR, 'a member can read only their own results');
const mgr = await as(ADMIN, () => q(`select user_id from work_day_results`));
ok(mgr.length === 2, 'an Admin reads everyone in the workspace');

await q(`update app_settings set daily_target_minutes = 0 where workspace_id = $1`, [WS]);
await q(`delete from work_day_results`); await q(`delete from work_sweeps`); await q(`delete from notifications`);
await as(ADMIN, () => q(`select work_sweep()`));
ok((await q(`select count(*)::int c from notifications where kind = 'work_target'`))[0].c === 0, 'a target of 0 switches the check off');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
