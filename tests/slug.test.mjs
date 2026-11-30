// Workspace slugs as web addresses: reserved names (JS list + SQL trigger) and the rewrite rules. Run: node tests/slug.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { RESERVED_SLUGS, isReservedSlug, SLUG_PATTERN } from '../lib/slug-rules.js';
import * as browser from '../public/js/slug-rules.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const check = (name, ok) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };

check('reserved: site pages are blocked', ['login', 'app', 'api', 'master-login', 'set-password', 'lead-form', 'Login', ' ADMIN '].every(isReservedSlug));
check('reserved: normal business names are allowed', ['wh', 'webnox', 'acme-ecom', 'my-agency-2'].every((s) => !isReservedSlug(s)));
check('browser copy is the same list minus the master page names', JSON.stringify(browser.RESERVED_SLUGS) === JSON.stringify(RESERVED_SLUGS.filter((x) => !/^master-/.test(x))));
check('slug pattern', SLUG_PATTERN.test('wh') && SLUG_PATTERN.test('a-b-2') && !SLUG_PATTERN.test('-x') && !SLUG_PATTERN.test('a.b') && !SLUG_PATTERN.test('a'.repeat(41)));

// the SQL list must match the JS list
const sql = fs.readFileSync(path.join(root, 'supabase', '20261201_slugs.sql'), 'utf8');
const inSql = [...sql.match(/array\[([\s\S]*?)\]/)[1].matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1]);
check('SQL reserved list equals the JS list', JSON.stringify([...inSql].sort()) === JSON.stringify([...RESERVED_SLUGS].sort()));
const schema = fs.readFileSync(path.join(root, 'supabase', 'schema.sql'), 'utf8');
check('schema.sql ends with the reserved slug function', schema.trimEnd().endsWith(sql.trimEnd()));

// the trigger itself
const db = new PGlite();
await db.exec(sql);
await db.exec(`create table workspaces (id serial primary key, slug text not null unique, short_code text);
  create trigger workspaces_slug_normalise before insert or update of slug, short_code on workspaces for each row execute function slug_normalise();`);
const ins = async (s) => { try { await db.query('insert into workspaces (slug, short_code) values ($1, $2)', [s, 'ab']); return 'ok'; } catch (e) { return e.message; } };
check('insert: normal slug is saved and tidied', (await ins('  My Agency ')) === 'ok' && (await db.query("select slug from workspaces where slug='my-agency'")).rows.length === 1);
check('insert: "wh" is allowed', (await ins('wh')) === 'ok');
check('insert: reserved slug is refused', /reserved/.test(await ins('login')));
check('insert: reserved after tidying is refused', /reserved/.test(await ins(' Master-Login ')));
await db.exec("insert into workspaces (slug, short_code) values ('x1','ab')");
let msg = 'ok'; try { await db.exec("update workspaces set slug='admin' where slug='x1'"); } catch (e) { msg = e.message; }
check('update: changing to a reserved slug is refused', /reserved/.test(msg));
await db.exec("update workspaces set short_code='cd' where slug='x1'");
check('update: other changes still work', (await db.query("select short_code from workspaces where slug='x1'")).rows[0].short_code === 'CD');

// rewrite rules
const vj = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
const rw = vj.rewrites.find((r) => r.destination === '/login.html');
const re = new RegExp('^' + rw.source.replace('/:slug(', '/(').replace(/\)$/, ')') + '$');
check('vercel: /wh and /Wh open the sign-in page', re.test('/wh') && re.test('/Wh') && re.test('/acme-ecom'));
check('vercel: files, folders and the home page are not caught', !re.test('/') && !re.test('/logo.png') && !re.test('/api/me') && !re.test('/js/app.js') && !re.test('/login.html'));
check('vercel: /master-login opens the master page', vj.rewrites.some((r) => r.source === '/master-login' && r.destination === '/master-signin.html'));
check('vercel: the old master address redirects', vj.redirects.some((r) => r.source === '/master-signin' && r.destination === '/master-login'));

process.exit(failed ? 1 : 0);
