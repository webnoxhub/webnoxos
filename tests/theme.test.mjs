// Light / dark mode switch: remembered choice, default, and the attribute the stylesheet looks for.
// Run: node tests/theme.test.mjs
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  PASS', m); } else { fail++; console.log('  FAIL', m); } };

const store = new Map(); const events = []; const classes = new Set(); const metas = [];
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v) };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.window = { dispatchEvent: (e) => events.push(e) };
globalThis.document = {
  documentElement: { dataset: {}, classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c) } },
  querySelector: () => metas[0] || null,
  createElement: () => ({}),
  head: { append: (m) => metas.push(m) },
};
const { initTheme, setTheme, toggleTheme, currentTheme } = await import('../public/js/eco/theme.js');

ok(initTheme() === 'light' && document.documentElement.dataset.theme === 'light', 'light is the default');
ok(setTheme('dark') === 'dark' && currentTheme() === 'dark', 'switching to dark sets the page attribute');
ok(store.get('ehos.theme') === 'dark', 'the choice is remembered');
ok(classes.has('theme-anim'), 'the fade class is on while switching');
ok(events.at(-1)?.detail === 'dark', 'the app is told when the theme changes');
ok(metas[0]?.content === '#0B1120', 'the browser colour follows the theme');
document.documentElement.dataset.theme = '';
ok(initTheme() === 'dark', 'a remembered dark choice is applied on the next start');
ok(toggleTheme() === 'light' && store.get('ehos.theme') === 'light', 'toggle goes back to light and remembers it');
store.set('ehos.theme', 'purple');
ok(initTheme() === 'light', 'an unknown stored value falls back to light');
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
