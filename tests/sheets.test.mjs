// Linked Google Sheets (PART 26): who can link, see and remove them, and reading a sheet link.
// Run: node tests/sheets.test.mjs
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const schema = fs.readFileSync(path.join(here, '..', 'supabase', 'schema.sql'), 'utf8');
const migration = fs.readFileSync(path.join(here, '..', 'supabase', '20261204_sheets.sql'), 'utf8');
process.on('unhandledRejection', (e) => { console.log('UNCAUGHT:', String(e.message).slice(0, 300)); process.exit(1); });

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  PASS', m); } else { fail++; console.log('  FAIL', m); } };

// ---------- reading a link ----------
const { readSheetUrl, embedUrl, openUrl } = await import('../public/js/eco/sheets.js').catch(async () => {
  // the module pulls in browser-only files, so read just the three functions out of it
  const src = fs.readFileSync(path.join(here, '..', 'public', 'js', 'eco', 'sheets.js'), 'utf8');
  const cut = src.slice(src.indexOf('export function readSheetUrl'), src.indexOf('export async function renderSheets'));
  const mod = await import('data:text/javascript,' + encodeURIComponent(cut));
  return mod;
});

console.log('\nReading a Google Sheets link');
const LONG = '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms';
ok(readSheetUrl(`https://docs.google.com/spreadsheets/d/${LONG}/edit#gid=0`).key === LONG, 'a plain edit link gives the id');
ok(readSheetUrl(`https://docs.google.com/spreadsheets/d/${LONG}/edit#gid=1557430452`).gid === '1557430452', 'the tab number is picked up');
ok(readSheetUrl(`https://docs.google.com/spreadsheets/d/${LONG}/edit?usp=sharing`).gid === '0', 'no tab in the link means the first one');
ok(readSheetUrl(`  https://docs.google.com/spreadsheets/d/${LONG}/edit?gid=42#gid=42  `).gid === '42', 'spaces and a query form still work');
ok(readSheetUrl('https://docs.google.com/document/d/' + LONG + '/edit') === null, 'a Google Doc link is turned away');
ok(readSheetUrl('https://example.com/sheet') === null, 'any other address is turned away');
ok(readSheetUrl('') === null && readSheetUrl(null) === null, 'nothing typed gives nothing back');
const row = { sheet_key: LONG, gid: '7' };
ok(embedUrl(row).includes(LONG) && embedUrl(row).includes('gid=7'), 'the address it opens at carries the id and the tab');
ok(openUrl(row) === `https://docs.google.com/spreadsheets/d/${LONG}/edit#gid=7`, 'the Open in Google address is the normal sheet address');

// ---------- the table ----------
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
await ex(PRE); await ex(schema); await ex(migration); await ex(migration);
console.log('\nThe table');
ok(true, 'schema (with PART 26) loads, and the stand-alone migration runs twice');

const mk = async (email, name) => (await q(`insert into auth.users (email, raw_user_meta_data) values ($1,$2) returning id`, [email, { name }]))[0].id;
const WS = (await q(`insert into workspaces(name,slug,short_code) values ('Alpha Co','alpha','AL') returning id`))[0].id;
const WS2 = (await q(`insert into workspaces(name,slug,short_code) values ('Beta Co','beta','BE') returning id`))[0].id;
const person = async (email, name, type, ws = WS) => {
  const id = await mk(email, name);
  await q(`update profiles set workspace_id=$2, account_type=$3 where id=$1`, [id, ws, type]);
  return id;
};
const ADMIN = await person('boss@alpha.com', 'Boss', 'admin');
const SARA = await person('sara@alpha.com', 'Sara', 'member');
const OMAR = await person('omar@alpha.com', 'Omar', 'member');
const OUT = await person('zoe@beta.com', 'Zoe', 'admin', WS2);

const link = (uid, title, ws = WS) => as(uid, () => q(
  `insert into sheets (workspace_id, title, url, sheet_key, added_by) values ($1,$2,'u','k',$3) returning id`, [ws, title, uid]));
const SARAS = (await link(SARA, 'Budget'))[0].id;
await link(ADMIN, 'Payroll');
ok((await as(OMAR, () => q(`select title from sheets order by title`))).length === 2, 'everyone in the workspace sees the linked sheets');
ok((await as(OUT, () => q(`select * from sheets`))).length === 0, 'another workspace sees none of them');

let refused = false;
try { await link(SARA, 'Sneaky', WS2); } catch { refused = true; }
ok(refused, 'nobody can link a sheet into another workspace');
refused = false;
try { await as(SARA, () => q(`insert into sheets (workspace_id, title, url, sheet_key, added_by) values ($1,'x','u','k',$2)`, [WS, ADMIN])); } catch { refused = true; }
ok(refused, 'nobody can link one in somebody else\'s name');

await as(OMAR, () => q(`update sheets set title='taken' where id=$1`, [SARAS]));
ok((await q(`select title from sheets where id=$1`, [SARAS]))[0].title === 'Budget', 'a member cannot rename a sheet somebody else linked');
await as(SARA, () => q(`update sheets set title='Budget 2027' where id=$1`, [SARAS]));
ok((await q(`select title from sheets where id=$1`, [SARAS]))[0].title === 'Budget 2027', 'she can rename her own');
await as(OMAR, () => q(`delete from sheets where id=$1`, [SARAS]));
ok((await q(`select count(*)::int c from sheets where id=$1`, [SARAS]))[0].c === 1, 'and he cannot remove it');
await as(ADMIN, () => q(`delete from sheets where id=$1`, [SARAS]));
ok((await q(`select count(*)::int c from sheets where id=$1`, [SARAS]))[0].c === 0, 'an Admin can remove any of them');

const cols = (await q(`select column_name from information_schema.columns where table_name='sheets'`)).map((r) => r.column_name);
ok(!cols.some((c) => /cell|value|data|rows/.test(c)), 'nothing from inside the sheet is stored here: ' + cols.join(', '));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
