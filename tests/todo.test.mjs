// ToDo + Planner (PART 19): boards, lists, cards, assignments, checklists, comments, files,
// the shared planner, and who may see or remove what.
// Run: node tests/todo.test.mjs
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const schema = fs.readFileSync(path.join(here, '..', 'supabase', 'schema.sql'), 'utf8');
const todoSql = fs.readFileSync(path.join(here, '..', 'supabase', '20261128_todo.sql'), 'utf8');
const improveSql = fs.readFileSync(path.join(here, '..', 'supabase', '20261129_todo_improve.sql'), 'utf8');
process.on('unhandledRejection', e => { console.log('UNCAUGHT:', String(e.message).slice(0, 300)); process.exit(1); });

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
async function expectErr(fn, msg, pattern) {
  try { await fn(); ok(false, msg + ' (no error thrown)'); }
  catch (e) { ok(!pattern || pattern.test(e.message), msg + ' -> ' + e.message.slice(0, 90)); }
}

await ex(PRE);
await ex(schema);
ok(true, 'schema.sql (with PART 19) loads on a fresh database');
await ex(todoSql);
ok(true, 'the stand-alone ToDo migration runs again without errors');
await ex(improveSql);
await ex(improveSql);
ok(true, 'the repeat migration runs twice without errors');

const mk = async (email, name) =>
  (await q(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`, [email, { name }]))[0].id;
const ALPHA = (await q(`insert into workspaces(name,slug,short_code) values ('Alpha Co','alpha','AL') returning id`))[0].id;
const BETA  = (await q(`insert into workspaces(name,slug,short_code) values ('Beta Co','beta','BE') returning id`))[0].id;
const person = async (email, name, ws, type) => {
  const id = await mk(email, name);
  await q(`update profiles set workspace_id=$2, account_type=$3, status='active' where id=$1`, [id, ws, type]);
  return id;
};
const ADMIN  = await person('boss@alpha.com', 'Alpha Boss', ALPHA, 'admin');
const SARA   = await person('sara@alpha.com', 'Sara Khan', ALPHA, 'member');
const OMAR   = await person('omar@alpha.com', 'Omar Ali', ALPHA, 'member');
const B_BOSS = await person('boss@beta.com', 'Beta Boss', BETA, 'admin');

// ── Boards, lists, cards ──────────────────────────────────────────────
console.log('\nBoards, lists and cards');
const board = (await as(SARA, () => q(`insert into todo_boards(name) values ('Launch plan') returning *`)))[0];
ok(board.workspace_id === ALPHA && board.created_by === SARA, 'a board takes the workspace and the creator from the signed-in person');
const lst = await as(SARA, () => q(`insert into todo_lists(board_id,name,pos) values ($1,'To do',1),($1,'Doing',2),($1,'Done',3) returning *`, [board.id]));
ok(lst.length === 3 && lst.every((l) => l.workspace_id === ALPHA), 'lists take the workspace from the board');
const card = (await as(SARA, () => q(`insert into todo_cards(list_id,title,description,due_date,labels,priority) values ($1,'Write launch email','Draft v1','2026-12-05','{green,blue}','high') returning *`, [lst[0].id])))[0];
ok(card.board_id === board.id && card.workspace_id === ALPHA, 'a card takes board and workspace from its list');
await as(SARA, () => q(`insert into todo_cards(list_id,workspace_id,title) values ($1,$2,'sneaky')`, [lst[0].id, BETA]));
ok((await q(`select workspace_id from todo_cards where title='sneaky'`))[0].workspace_id === ALPHA, 'a workspace id sent by the client is ignored, the list decides');
await q(`delete from todo_cards where title='sneaky'`);

await as(OMAR, () => q(`update todo_cards set list_id=$2, pos=2 where id=$1`, [card.id, lst[1].id]));
ok((await q(`select list_id from todo_cards where id=$1`, [card.id]))[0].list_id === lst[1].id, 'any member can move a card to another list');

await as(OMAR, () => q(`update todo_cards set done=true where id=$1`, [card.id]));
let c = (await q(`select done, done_at from todo_cards where id=$1`, [card.id]))[0];
ok(c.done && c.done_at, 'ticking a card records when it was done');
await as(OMAR, () => q(`update todo_cards set done=false where id=$1`, [card.id]));
ok((await q(`select done_at from todo_cards where id=$1`, [card.id]))[0].done_at === null, 'un-ticking clears it');

const other = (await as(B_BOSS, () => q(`insert into todo_boards(name) values ('Beta board') returning *`)))[0];
const otherList = (await as(B_BOSS, () => q(`insert into todo_lists(board_id,name) values ($1,'Backlog') returning *`, [other.id])))[0];
await expectErr(() => as(SARA, () => q(`insert into todo_cards(list_id,title) values ($1,'into another workspace')`, [otherList.id])), 'a card cannot be put in another workspace\'s list', /row-level security/i);
ok((await as(SARA, () => q(`select * from todo_boards`))).length === 1, 'a workspace only sees its own boards');
ok((await as(B_BOSS, () => q(`select * from todo_cards`))).length === 0, 'another workspace sees none of these cards');
await expectErr(() => as(SARA, () => q(`update todo_cards set workspace_id=$2 where id=$1`, [card.id, BETA])), 'workspace_id cannot be changed by a client', /permission denied/i);
await expectErr(() => as(SARA, () => q(`update todo_cards set board_id=$2 where id=$1`, [card.id, other.id])), 'board_id cannot be changed by a client', /permission denied/i);

// ── Assigning people ──────────────────────────────────────────────────
console.log('\nAssigning');
await as(SARA, () => q(`insert into todo_card_members(card_id,user_id) values ($1,$2),($1,$3)`, [card.id, OMAR, SARA]));
const noteOmar = await q(`select text from notifications where user_id=$1`, [OMAR]);
ok(noteOmar.length === 1 && /Sara Khan assigned you/.test(noteOmar[0].text), 'the assigned person gets a notice');
ok((await q(`select count(*)::int n from notifications where user_id=$1`, [SARA]))[0].n === 0, 'assigning yourself sends no notice');
await expectErr(() => as(SARA, () => q(`insert into todo_card_members(card_id,user_id) values ($1,$2)`, [card.id, B_BOSS])), 'someone from another workspace cannot be assigned', /not an active member/);
await as(OMAR, () => q(`delete from todo_card_members where card_id=$1 and user_id=$2`, [card.id, SARA]));
ok((await q(`select count(*)::int n from todo_card_members where card_id=$1`, [card.id]))[0].n === 1, 'any member can unassign');

// ── Checklists ────────────────────────────────────────────────────────
console.log('\nChecklists');
const cl = (await as(SARA, () => q(`insert into todo_checklists(card_id,title) values ($1,'Steps') returning *`, [card.id])))[0];
const items = await as(SARA, () => q(`insert into todo_check_items(checklist_id,text,pos) values ($1,'Subject line',1),($1,'Body',2) returning *`, [cl.id]));
ok(items.every((i) => i.card_id === card.id && i.workspace_id === ALPHA), 'items take the card and workspace from their checklist');
await as(OMAR, () => q(`update todo_check_items set done=true where id=$1`, [items[0].id]));
const it = (await q(`select done, done_by, done_at from todo_check_items where id=$1`, [items[0].id]))[0];
ok(it.done && it.done_by === OMAR && it.done_at, 'a ticked item records who ticked it');
await expectErr(() => as(SARA, () => q(`insert into todo_check_items(checklist_id,text) values ($1,'x')`, [0])), 'an item needs a real checklist', /Checklist not found/);
await expectErr(() => as(SARA, () => q(`insert into todo_check_items(checklist_id,text) values ($1,'   ')`, [cl.id])), 'an empty item is refused', /check/i);

// ── Comments and files ────────────────────────────────────────────────
console.log('\nComments and files');
const com = (await as(OMAR, () => q(`insert into todo_comments(card_id,body) values ($1,'Looks good') returning *`, [card.id])))[0];
await as(SARA, () => q(`update todo_comments set body='changed' where id=$1`, [com.id]));
ok((await q(`select body from todo_comments where id=$1`, [com.id]))[0].body === 'Looks good', 'only the author can edit a comment');
await as(OMAR, () => q(`update todo_comments set body='Looks great', edited_at=now() where id=$1`, [com.id]));
ok((await q(`select body from todo_comments where id=$1`, [com.id]))[0].body === 'Looks great', 'the author can edit their comment');
await as(SARA, () => q(`delete from todo_comments where id=$1`, [com.id]));
ok((await q(`select count(*)::int n from todo_comments`))[0].n === 1, 'a member cannot delete someone else\'s comment');

const file = (await as(SARA, () => q(`insert into todo_files(card_id,name,storage_path,size_bytes,mime) values ($1,'brief.pdf',$2,1200,'application/pdf') returning *`, [card.id, `${ALPHA}/${card.id}/abc-brief.pdf`])))[0];
ok(file.workspace_id === ALPHA, 'a file row takes the workspace from its card');
await as(OMAR, () => q(`delete from todo_files where id=$1`, [file.id]));
ok((await q(`select count(*)::int n from todo_files`))[0].n === 1, 'a member cannot delete a file someone else added');
await as(ADMIN, () => q(`delete from todo_files where id=$1`, [file.id]));
ok((await q(`select count(*)::int n from todo_files`))[0].n === 0, 'an Admin can');

// ── Deleting ──────────────────────────────────────────────────────────
console.log('\nDeleting');
await as(OMAR, () => q(`delete from todo_cards where id=$1`, [card.id]));
ok((await q(`select count(*)::int n from todo_cards where id=$1`, [card.id]))[0].n === 1, 'a member cannot delete a card someone else made');
await as(OMAR, () => q(`delete from todo_lists where id=$1`, [lst[2].id]));
ok((await q(`select count(*)::int n from todo_lists where id=$1`, [lst[2].id]))[0].n === 1, 'a member cannot delete someone else\'s list');
await as(OMAR, () => q(`delete from todo_boards where id=$1`, [board.id]));
ok((await q(`select count(*)::int n from todo_boards where id=$1`, [board.id]))[0].n === 1, 'a member cannot delete someone else\'s board');
await as(ADMIN, () => q(`delete from todo_cards where id=$1`, [card.id]));
ok((await q(`select count(*)::int n from todo_cards where id=$1`, [card.id]))[0].n === 0, 'an Admin can delete the card');
ok((await q(`select count(*)::int n from todo_check_items`))[0].n === 0 && (await q(`select count(*)::int n from todo_checklists`))[0].n === 0, 'its checklists and items go with it');

// ── Planner ───────────────────────────────────────────────────────────
console.log('\nPlanner');
const ev = (await as(SARA, () => q(`insert into todo_planner(kind,title,plan_date,end_date,all_day,start_time,end_time,members,color) values ('event','Team meeting','2026-12-03','2026-12-03',false,'10:00','11:00',$1,'violet') returning *`, [[OMAR, SARA]])))[0];
ok(ev.workspace_id === ALPHA && ev.members.length === 2, 'an event is saved with its attendees');
ok((await q(`select count(*)::int n from notifications where user_id=$1 and text like '%Team meeting%'`, [OMAR]))[0].n === 1, 'attendees are told, the organiser is not');
ok((await q(`select count(*)::int n from notifications where user_id=$1 and text like '%Team meeting%'`, [SARA]))[0].n === 0, 'no notice for the person who made it');
const tk = (await as(OMAR, () => q(`insert into todo_planner(kind,title,plan_date) values ('task','Send invoice','2026-12-04') returning *`)))[0];
ok(tk.kind === 'task' && tk.all_day === true, 'a quick task needs only a title and a day');
ok((await as(SARA, () => q(`select * from todo_planner`))).length === 2, 'the whole team sees every planner entry');
ok((await as(B_BOSS, () => q(`select * from todo_planner`))).length === 0, 'another workspace sees none');
await as(SARA, () => q(`update todo_planner set done=true where id=$1`, [tk.id]));
ok((await q(`select done from todo_planner where id=$1`, [tk.id]))[0].done === true, 'any member can tick a planner task');
await expectErr(() => as(SARA, () => q(`insert into todo_planner(title,plan_date,end_date) values ('Backwards','2026-12-05','2026-12-01')`)), 'an end date before the start date is refused', /planner_dates_ok/);
await as(SARA, () => q(`update todo_planner set members=$2 where id=$1`, [ev.id, [OMAR, SARA, ADMIN]]));
ok((await q(`select count(*)::int n from notifications where user_id=$1 and text like '%Team meeting%'`, [OMAR]))[0].n === 1, 'adding one more attendee does not notify the others again');
ok((await q(`select count(*)::int n from notifications where user_id=$1 and text like '%Team meeting%'`, [ADMIN]))[0].n === 1, 'the new attendee is told');
await as(OMAR, () => q(`delete from todo_planner where id=$1`, [ev.id]));
ok((await q(`select count(*)::int n from todo_planner where id=$1`, [ev.id]))[0].n === 1, 'a member cannot delete someone else\'s event');
await as(ADMIN, () => q(`delete from todo_planner where id=$1`, [ev.id]));
ok((await q(`select count(*)::int n from todo_planner where id=$1`, [ev.id]))[0].n === 0, 'an Admin can');

// ── Repeating events ──────────────────────────────────────────────────
console.log('\nRepeating events');
const rep = (await as(SARA, () => q(`insert into todo_planner(kind,title,plan_date,repeat,repeat_until) values ('event','Weekly standup','2026-12-07','weekly','2027-03-01') returning *`)))[0];
ok(rep.repeat === 'weekly' && String(rep.repeat_until).includes('2027'), 'an event can repeat until a date');
ok((await as(OMAR, () => q(`select repeat from todo_planner where id=$1`, [rep.id])))[0].repeat === 'weekly', 'teammates see that it repeats');
await expectErr(() => as(SARA, () => q(`insert into todo_planner(kind,title,plan_date,repeat) values ('task','Repeating task','2026-12-07','daily')`)), 'a task cannot repeat', /planner_repeat_ok/);
await expectErr(() => as(SARA, () => q(`insert into todo_planner(kind,title,plan_date,repeat) values ('event','Odd','2026-12-07','hourly')`)), 'only the known repeat rules are accepted', /planner_repeat_values/);
await expectErr(() => as(SARA, () => q(`insert into todo_planner(kind,title,plan_date,repeat,repeat_until) values ('event','Backwards','2026-12-07','daily','2026-12-01')`)), 'the repeat cannot end before it starts', /planner_repeat_until_ok/);
await as(OMAR, () => q(`update todo_planner set repeat='daily', repeat_until=null where id=$1`, [rep.id]));
ok((await q(`select repeat from todo_planner where id=$1`, [rep.id]))[0].repeat === 'daily', 'any member can change how it repeats');

// ── Tidy up ───────────────────────────────────────────────────────────
console.log('\nDeleting a workspace');
await q(`select purge_workspace($1)`, [ALPHA]);
ok((await q(`select count(*)::int n from todo_boards where workspace_id=$1`, [ALPHA]))[0].n === 0, 'a deleted workspace takes its boards with it');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
