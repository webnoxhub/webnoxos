// Static checks for the Master sign-in page. Run: npm test
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const ROUTE = 'master-login';
const allowed = new Set(['robots.txt']);
let failed = 0;
const check = (name, ok) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; };

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
}

const files = walk(root);
const leaks = files.filter(f => !allowed.has(path.relative(root, f).replace(/\\/g, '/'))
  && fs.readFileSync(f, 'utf8').includes(ROUTE));
check('master route string appears only in robots.txt (no page links to it)', leaks.length === 0);

const html = fs.readFileSync(path.join(root, 'master-signin.html'), 'utf8');
check('title is "Sign in · Webnox OS"', html.includes('<title>Sign in · Webnox OS</title>'));
check('noindex meta present', html.includes('<meta name="robots" content="noindex, nofollow">'));
const visible = html.replace(/<script[\s\S]*?<\/script>/g, '');
check('word "Master" appears exactly once in the page', (visible.match(/Master/g) || []).length === 1);
check('page has no links', !/<a\s/i.test(html));

const sp = fs.readFileSync(path.join(root, 'set-password.html'), 'utf8');
check('set-password page is noindex', sp.includes('<meta name="robots" content="noindex, nofollow">'));
check('set-password page has no links', !/<a\s/i.test(sp));
const idx = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
check('index forwards invite/recovery links to set-password', idx.includes('/set-password.html'));

const appHtml = fs.readFileSync(path.join(root, 'app.html'), 'utf8');
const loginHtml = fs.readFileSync(path.join(root, 'login.html'), 'utf8');
check('app.html never says "Master"', !/Master/.test(appHtml));
check('login.html never says "Master"', !/Master/.test(loginHtml));
check('login.html has no links', !/<a\s/i.test(loginHtml));
check('app.html is noindex', appHtml.includes('noindex'));

const js = fs.readFileSync(path.join(root, 'js', 'auth.js'), 'utf8');
check('refusal sentence is defined exactly once and shared by both logins',
  (js.match(/These details don't work here\./g) || []).length === 1 && /REFUSED/.test(js));
check('both logins use the 600 ms failure floor', (js.match(/FLOOR_MS/g) || []).length >= 3);
check('no console logging in auth.js', !/console\./.test(js));
// Only the business sign-in may remember a workspace; the Master page never touches browser storage.
const masterPart = js.slice(js.indexOf('export async function initMasterLogin'), js.indexOf('export async function initSetPassword'));
check('Master sign-in never touches localStorage', !/localStorage|webnox_last_workspace/.test(masterPart));
check('only the business sign-in uses localStorage', (js.match(/localStorage/g) || []).length > 0 && !/localStorage/.test(js.slice(js.indexOf('export async function initSetPassword'), js.indexOf('export async function initBusinessLogin'))));

const robots = fs.readFileSync(path.join(root, 'robots.txt'), 'utf8');
check('robots.txt disallows the route', robots.includes('Disallow: /' + ROUTE));

// Home page: details, the way into a workspace, and no way to the master page
check('home page keeps the invite/recovery forwarder', /type=\(invite\|recovery\)/.test(idx) && /error_code=/.test(idx));
check('home page no longer jumps straight to the sign-in page', !/location\.replace\('\/login\.html'\)/.test(idx));
check('home page has Join us and Already have a workspace', idx.includes('id="join"') && idx.includes('Already have a workspace') && idx.includes('id="wsForm"'));
check('home page shows the logo and the animated vector', idx.includes('/logo.png') && idx.includes('id="lpArt"') && idx.includes('<animateMotion'));
check('home page never mentions the master page', !/Master/i.test(idx) && !/master-(login|signin)/.test(idx));
const land = fs.readFileSync(path.join(root, 'js', 'landing.js'), 'utf8');
check('landing script sends people to /<slug> only after the workspace is confirmed', /location\.assign\('\/' \+ b\.slug\)/.test(land));
check('landing script never references the master page', !/master/i.test(land));
const authJs = fs.readFileSync(path.join(root, 'js', 'auth.js'), 'utf8');
check('business sign-in reads the workspace from the address', /pathSlug/.test(authJs));

process.exit(failed ? 1 : 0);
