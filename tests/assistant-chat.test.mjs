// Does the Assistant page really hold on to a conversation, and only this person's?
// The code under test is read straight out of the page file, so this cannot drift from what ships.
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('PASS', m); } else { fail++; console.log('FAIL', m); } };

const src = readFileSync(new URL('../public/js/eco/pages/assistant-page.js', import.meta.url), 'utf8');
const cut = (from, to) => { const a = src.indexOf(from); const b = src.indexOf(to, a); return src.slice(a, b); };
const code = cut("const KEY = 'ehos.assistantTalk';", '\nexport async function render');

function freshStorage() {
  const box = new Map();
  return { get length() { return box.size; }, key: (i) => [...box.keys()][i],
    getItem: (k) => (box.has(k) ? box.get(k) : null), setItem: (k, v) => box.set(k, String(v)),
    removeItem: (k) => box.delete(k), clear: () => box.clear(), _keys: () => [...box.keys()] };
}

function load(local, session, mine) {
  const fn = new Function('localStorage', 'sessionStorage', `${code}\n return loadTalk;`);
  return fn(local, session)(mine);
}
// Object.keys on a Storage object needs the keys to be real properties, so mirror them on.
const asObject = (s) => new Proxy(s, { ownKeys: () => s._keys(), getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) });

const now = Date.now();
const talk = [{ me: true, text: 'how many leads?' }, { text: 'Fifty one.' }];

{
  const local = freshStorage(), session = freshStorage();
  local.setItem('ehos.assistantTalk.user-1', JSON.stringify({ at: now, talk }));
  const got = load(asObject(local), session, 'user-1');
  ok(got.length === 2 && got[1].text === 'Fifty one.', 'a saved conversation comes back');
}
{
  const local = freshStorage(), session = freshStorage();
  local.setItem('ehos.assistantTalk.user-2', JSON.stringify({ at: now, talk }));
  const got = load(asObject(local), session, 'user-1');
  ok(got.length === 0, 'someone else on the same machine gets nothing of mine');
  ok(local.getItem('ehos.assistantTalk.user-2') === null, 'and their copy is cleared off this machine');
}
{
  const local = freshStorage(), session = freshStorage();
  local.setItem('ehos.assistantTalk.user-1', JSON.stringify({ at: now - 8 * 24 * 60 * 60 * 1000, talk }));
  ok(load(asObject(local), session, 'user-1').length === 0, 'anything older than a week is let go');
}
{
  const local = freshStorage(), session = freshStorage();
  session.setItem('ehos.assistantTalk', JSON.stringify(talk));
  ok(load(asObject(local), session, 'user-1').length === 2, 'a conversation from the old place is carried over');
}
{
  const local = freshStorage(), session = freshStorage();
  local.setItem('ehos.assistantTalk.user-1', 'not json at all');
  ok(load(asObject(local), session, 'user-1').length === 0, 'rubbish in storage starts a fresh one instead of breaking the page');
}
{
  const local = freshStorage(), session = freshStorage();
  ok(load(asObject(local), session, 'user-1').length === 0, 'nothing saved means an empty conversation');
}

ok(/localStorage\.setItem\(`\$\{KEY\}\.\$\{mine\}`/.test(src), 'and it is saved under this person, in storage that outlives the tab');
ok(!/sessionStorage\.setItem/.test(src), 'nothing is written to the storage that kept emptying itself');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
