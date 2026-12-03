// Note kinds (PART 25): a note is plain writing, formatted writing, or a drawing.
// Run: node tests/note-kinds.test.mjs
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const schema = fs.readFileSync(path.join(here, '..', 'supabase', 'schema.sql'), 'utf8');
const migration = fs.readFileSync(path.join(here, '..', 'supabase', '20261203_note_kinds.sql'), 'utf8');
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

await ex(PRE);
await ex(schema);
await ex(migration);
await ex(migration);
ok(true, 'schema (with PART 25) loads, and the stand-alone migration runs twice');

const WS = (await q(`insert into workspaces(name,slug,short_code) values ('Alpha Co','alpha','AL') returning id`))[0].id;
const U = (await q(`insert into auth.users (email, raw_user_meta_data) values ('a@alpha.com','{"name":"A"}') returning id`))[0].id;
await q(`update profiles set workspace_id=$2, account_type='admin' where id=$1`, [U, WS]);

const add = (kind, body) => q(`insert into notes (workspace_id, user_id, title, body${kind ? ', kind' : ''}) values ($1,$2,'t',$3${kind ? ',$4' : ''}) returning id, kind`,
  kind ? [WS, U, body, kind] : [WS, U, body]);

ok((await add(null, 'plain writing'))[0].kind === 'text', 'a note with no kind given is plain writing, so older notes keep working');
ok((await add('rich', '<p>formatted</p>'))[0].kind === 'rich', 'a formatted note can be saved');
ok((await add('draw', '{"v":1,"strokes":[]}'))[0].kind === 'draw', 'a drawing can be saved');

let refused = false;
try { await add('video', 'x'); } catch { refused = true; }
ok(refused, 'any other kind is refused');

const old = (await q(`select kind from notes where body = 'plain writing'`))[0].kind;
ok(old === 'text', 'notes written before this change still read as plain writing');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
