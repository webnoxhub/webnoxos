// Cards attached to a planner entry (PART 24): who may attach, and what happens when things are deleted.
// Run: node tests/planner-cards.test.mjs
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const schema = fs.readFileSync(path.join(here, '..', 'supabase', 'schema.sql'), 'utf8');
const migration = fs.readFileSync(path.join(here, '..', 'supabase', '20261203_planner_cards.sql'), 'utf8');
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
const why = async (uid, sql, params) => {
  try { await as(uid, () => q(sql, params)); return ''; } catch (e) { return e.message; }
};

await ex(PRE);
await ex(schema);
await ex(migration);
await ex(migration);
ok(true, 'schema (with PART 24) loads, and the stand-alone migration runs twice');

const mk = async (email, name) => (await q(`insert into auth.users (email, raw_user_meta_data) values ($1,$2) returning id`, [email, { name }]))[0].id;
const WS = (await q(`insert into workspaces(name,slug,short_code) values ('Alpha Co','alpha','AL') returning id`))[0].id;
const WS2 = (await q(`insert into workspaces(name,slug,short_code) values ('Beta Co','beta','BE') returning id`))[0].id;
const person = async (email, name, type, ws = WS) => {
  const id = await mk(email, name);
  await q(`update profiles set workspace_id=$2, account_type=$3 where id=$1`, [id, ws, type]);
  return id;
};
const ADMIN = await person('boss@alpha.com', 'Alpha Boss', 'admin');
const SARA = await person('sara@alpha.com', 'Sara Khan', 'member');
const OUT = await person('zoe@beta.com', 'Zoe Beta', 'admin', WS2);

// a board, a list and two cards in Alpha; one card in Beta
const board = async (ws, uid, name) => (await as(uid, () => q(`insert into todo_boards (workspace_id, name) values ($1,$2) returning id`, [ws, name])))[0].id;
const list = async (uid, b, name) => (await as(uid, () => q(`insert into todo_lists (board_id, name) values ($1,$2) returning id`, [b, name])))[0].id;
const card = async (uid, b, l, t) => (await as(uid, () => q(`insert into todo_cards (board_id, list_id, title) values ($1,$2,$3) returning id`, [b, l, t])))[0].id;

const B = await board(WS, ADMIN, 'Delivery');
const L = await list(ADMIN, B, 'Doing');
const C1 = await card(ADMIN, B, L, 'Write the proposal');
const C2 = await card(SARA, B, L, 'Design the banner');
const B2 = await board(WS2, OUT, 'Beta board');
const L2 = await list(OUT, B2, 'Doing');
const C_OTHER = await card(OUT, B2, L2, 'Not yours');

const ENTRY = (await as(ADMIN, () => q(
  `insert into todo_planner (workspace_id, kind, title, plan_date) values ($1,'event','Monday stand up', current_date) returning id`, [WS])))[0].id;

console.log('\nAttaching');
await as(ADMIN, () => q(`insert into todo_planner_cards (planner_id, card_id) values ($1,$2)`, [ENTRY, C1]));
ok((await q(`select workspace_id from todo_planner_cards`))[0].workspace_id === WS, 'the workspace is filled in from the entry, never sent by the browser');
await as(SARA, () => q(`insert into todo_planner_cards (planner_id, card_id) values ($1,$2)`, [ENTRY, C2]));
ok((await q(`select count(*)::int c from todo_planner_cards`))[0].c === 2, 'any member of the workspace can attach a card');

const dup = await why(ADMIN, `insert into todo_planner_cards (planner_id, card_id) values ($1,$2)`, [ENTRY, C1]);
ok(/duplicate|unique/i.test(dup), 'the same card cannot be attached twice');
const cross = await why(ADMIN, `insert into todo_planner_cards (planner_id, card_id) values ($1,$2)`, [ENTRY, C_OTHER]);
ok(/another workspace/i.test(cross), 'a card from another workspace is refused: ' + cross);
ok((await as(OUT, () => q(`select * from todo_planner_cards`))).length === 0, 'another workspace reads none of these links');
ok((await as(SARA, () => q(`select * from todo_planner_cards`))).length === 2, 'everyone in the workspace sees what is attached');

const nope = await why(SARA, `update todo_planner_cards set card_id = $1 where planner_id = $2`, [C1, ENTRY]);
ok(nope !== '', 'a link is never edited, only made or removed');

console.log('\nRemoving');
await as(SARA, () => q(`delete from todo_planner_cards where planner_id=$1 and card_id=$2`, [ENTRY, C2]));
ok((await q(`select count(*)::int c from todo_planner_cards`))[0].c === 1, 'a member can take a card off an entry');
await q(`delete from todo_cards where id=$1`, [C1]);
ok((await q(`select count(*)::int c from todo_planner_cards`))[0].c === 0, 'deleting the card clears the link, and leaves the entry alone');
ok((await q(`select count(*)::int c from todo_planner where id=$1`, [ENTRY]))[0].c === 1, 'the planner entry is still there');

await as(ADMIN, () => q(`insert into todo_planner_cards (planner_id, card_id) values ($1,$2)`, [ENTRY, C2]));
await q(`delete from todo_planner where id=$1`, [ENTRY]);
ok((await q(`select count(*)::int c from todo_planner_cards`))[0].c === 0, 'deleting the entry clears its links, and leaves the card alone');
ok((await q(`select count(*)::int c from todo_cards where id=$1`, [C2]))[0].c === 1, 'the card is still on its board');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
