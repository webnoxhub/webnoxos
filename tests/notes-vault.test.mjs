// Notepad and Credentials (PART 23): who can read what, and what the database is allowed to hold.
// Run: node tests/notes-vault.test.mjs
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const schema = fs.readFileSync(path.join(here, '..', 'supabase', 'schema.sql'), 'utf8');
const migration = fs.readFileSync(path.join(here, '..', 'supabase', '20261203_notes_vault.sql'), 'utf8');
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
const fails = async (uid, sql, params) => {
  try { await as(uid, () => q(sql, params)); return false; } catch { return true; }
};

await ex(PRE);
await ex(schema);
await ex(migration);
await ex(migration);
ok(true, 'schema (with PART 23) loads, and the stand-alone migration runs twice');

const mk = async (email, name) => (await q(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`, [email, { name }]))[0].id;
const WS = (await q(`insert into workspaces(name,slug,short_code) values ('Alpha Co','alpha','AL') returning id`))[0].id;
const OTHER = (await q(`insert into workspaces(name,slug,short_code) values ('Beta Co','beta','BE') returning id`))[0].id;
const person = async (email, name, type, ws = WS) => {
  const id = await mk(email, name);
  await q(`update profiles set workspace_id=$2, account_type=$3 where id=$1`, [id, ws, type]);
  return id;
};
const ADMIN = await person('boss@alpha.com', 'Alpha Boss', 'admin');
const SARA = await person('sara@alpha.com', 'Sara Khan', 'member');
const OMAR = await person('omar@alpha.com', 'Omar Ali', 'member');
const OUT = await person('zoe@beta.com', 'Zoe Beta', 'admin', OTHER);

console.log('\nNotepad');
const note = async (uid, patch = {}) => (await as(uid, () => q(
  `insert into notes (workspace_id, user_id, title, body, shared) values ($1,$2,$3,$4,$5) returning id`,
  [patch.ws || WS, uid, patch.title || 'Note', patch.body || 'text', !!patch.shared])))[0].id;

const saraPrivate = await note(SARA, { title: 'My private note' });
const saraShared = await note(SARA, { title: 'Team note', shared: true });
ok((await as(SARA, () => q(`select id from notes`))).length === 2, 'Sara sees both of her notes');
ok((await as(OMAR, () => q(`select id from notes`))).map((r) => r.id).join() === String(saraShared), 'Omar sees only the shared one');
ok((await as(ADMIN, () => q(`select id from notes`))).length === 1, 'even an Admin cannot read a private note');
ok((await as(OUT, () => q(`select id from notes`))).length === 0, 'another workspace sees nothing');

await as(OMAR, () => q(`update notes set body='changed' where id=$1`, [saraShared]));
ok((await q(`select body from notes where id=$1`, [saraShared]))[0].body === 'text', 'Omar cannot change a shared note he does not own');
await as(SARA, () => q(`update notes set body='mine now' where id=$1`, [saraShared]));
ok((await q(`select body from notes where id=$1`, [saraShared]))[0].body === 'mine now', 'Sara can change her own note');
await as(OMAR, () => q(`delete from notes where id=$1`, [saraShared]));
ok((await q(`select count(*)::int c from notes where id=$1`, [saraShared]))[0].c === 1, 'Omar cannot delete it either');
ok(await fails(SARA, `insert into notes (workspace_id, user_id, title) values ($1,$2,'x')`, [WS, OMAR]), 'nobody can write a note in somebody else\'s name');
ok(await fails(SARA, `insert into notes (workspace_id, user_id, title) values ($1,$2,'x')`, [OTHER, SARA]), 'nobody can put a note in another workspace');

const before = (await q(`select updated_at from notes where id=$1`, [saraPrivate]))[0].updated_at;
await new Promise((r) => setTimeout(r, 25));
await as(SARA, () => q(`update notes set body='again' where id=$1`, [saraPrivate]));
ok((await q(`select updated_at from notes where id=$1`, [saraPrivate]))[0].updated_at > before, 'editing a note moves its updated time');

console.log('\nCredentials');
ok(await fails(SARA, `insert into vault_meta (workspace_id, salt, verifier) values ($1,'s','v')`, [WS]), 'a member cannot set the workspace passphrase');
await as(ADMIN, () => q(`insert into vault_meta (workspace_id, salt, verifier, created_by) values ($1,'salt-aaa','sealed-check',$2)`, [WS, ADMIN]));
ok((await as(SARA, () => q(`select salt from vault_meta`)))[0].salt === 'salt-aaa', 'everyone in the workspace can read the salt, which gives nothing away on its own');
ok((await as(OUT, () => q(`select salt from vault_meta`))).length === 0, 'another workspace cannot read it');

const item = async (uid, title, everyone) => (await as(uid, () => q(
  `insert into vault_items (workspace_id, title, username, sealed, everyone, created_by) values ($1,$2,'user@x','iv.sealed',$3,$4) returning id`,
  [WS, title, everyone, uid])))[0].id;
const secret = await item(ADMIN, 'Hosting panel', false);
const shared = await item(ADMIN, 'Facebook page', true);
const sarasOwn = await item(SARA, 'Her own tool', false);

ok((await as(ADMIN, () => q(`select id from vault_items`))).length === 3, 'an Admin reads every login in the workspace');
const omarSees = (await as(OMAR, () => q(`select title from vault_items order by title`))).map((r) => r.title);
ok(omarSees.join() === 'Facebook page', 'a member reads only the ones marked for everyone: ' + omarSees.join(', '));
const saraSees = (await as(SARA, () => q(`select title from vault_items order by title`))).map((r) => r.title);
ok(saraSees.join() === 'Facebook page,Her own tool', 'a member also reads the ones she added herself: ' + saraSees.join(', '));
ok((await as(OUT, () => q(`select id from vault_items`))).length === 0, 'another workspace reads none of them');

await as(OMAR, () => q(`update vault_items set title='taken over' where id=$1`, [shared]));
ok((await q(`select title from vault_items where id=$1`, [shared]))[0].title === 'Facebook page', 'a member cannot change a login he only has permission to read');
await as(OMAR, () => q(`delete from vault_items where id=$1`, [shared]));
ok((await q(`select count(*)::int c from vault_items where id=$1`, [shared]))[0].c === 1, 'and cannot delete it');
await as(SARA, () => q(`update vault_items set title='Her own tool v2' where id=$1`, [sarasOwn]));
ok((await q(`select title from vault_items where id=$1`, [sarasOwn]))[0].title === 'Her own tool v2', 'she can change the one she added');
await as(ADMIN, () => q(`delete from vault_items where id=$1`, [sarasOwn]));
ok((await q(`select count(*)::int c from vault_items where id=$1`, [sarasOwn]))[0].c === 0, 'an Admin can delete any of them');
ok(await fails(SARA, `insert into vault_items (workspace_id, title, sealed, created_by) values ($1,'x','iv.s',$2)`, [WS, ADMIN]), 'nobody can add a login in somebody else\'s name');
ok(await fails(ADMIN, `insert into vault_items (workspace_id, title, sealed, created_by) values ($1,'x','iv.s',$2)`, [OTHER, ADMIN]), 'nobody can add one to another workspace');

const cols = (await q(`select column_name from information_schema.columns where table_name='vault_items'`)).map((r) => r.column_name);
ok(!cols.some((c) => /^(password|secret|pass|plain)$/.test(c)), 'the table has no column for a plain password: ' + cols.join(', '));
ok(cols.includes('sealed'), 'the password only ever arrives already sealed');
ok((await q(`select sealed from vault_items where id=$1`, [secret]))[0].sealed === 'iv.sealed', 'the database stores the sealed text exactly as the browser sent it');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
