// Sealing credentials in the browser: the right passphrase opens them, a wrong one never does.
// Run: node tests/vault.test.mjs
globalThis.btoa ||= (s) => Buffer.from(s, 'binary').toString('base64');
globalThis.atob ||= (s) => Buffer.from(s, 'base64').toString('binary');

const C = await import('../public/js/eco/vault-crypto.js');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('PASS', m); } else { fail++; console.log('FAIL', m); } };
const FAST = 1000;   // the app uses 250,000; the maths is the same and this keeps the test quick

const salt = C.randomSalt();
const key = await C.deriveKey('open sesame please', salt, FAST);
const wrong = await C.deriveKey('open sesame pleasr', salt, FAST);

const secret = { password: 'hunter2 🔑 لاهور', notes: 'recovery code 44-19' };
const sealed = await C.seal(key, secret);

ok(!sealed.includes('hunter2') && !sealed.includes('44-19'), 'the sealed text carries none of the secret');
ok(sealed.split('.').length === 2, 'the sealed text is a nonce and a body');
const back = await C.unseal(key, sealed);
ok(back.password === secret.password && back.notes === secret.notes, 'the right passphrase gives the secret back, accents and all');
ok(await C.unseal(wrong, sealed) === undefined, 'a passphrase one letter out gives nothing back');
ok(await C.unseal(key, 'not.sealed') === undefined, 'damaged text gives nothing back, it does not throw');
ok(await C.unseal(key, '') === undefined, 'empty text gives nothing back');

const again = await C.seal(key, secret);
ok(again !== sealed, 'sealing the same secret twice never produces the same text');
ok(await C.unseal(await C.deriveKey('open sesame please', salt, FAST), sealed) !== undefined, 'the same passphrase and salt always rebuild the same key');
ok(await C.unseal(await C.deriveKey('open sesame please', C.randomSalt(), FAST), sealed) === undefined, 'another workspace salt gives a different key');

const v = await C.makeVerifier(key);
ok(await C.checkVerifier(key, v) === true, 'the check phrase recognises the right passphrase');
ok(await C.checkVerifier(wrong, v) === false, 'the check phrase turns away a wrong passphrase');
ok(!/webnox-vault/.test(v), 'the check phrase is not readable in the stored text');

const p = C.suggestPassword();
ok(p.length === 20 && !/[0O1lI]/.test(p), 'a suggested password is 20 characters with no look-alike letters');
ok(C.suggestPassword() !== C.suggestPassword(), 'two suggestions are never the same');
ok(C.ITERATIONS >= 250_000, 'the app derives keys slowly enough to be worth attacking: ' + C.ITERATIONS);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
