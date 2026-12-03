// Sealing and unsealing credentials in the browser.
//
// The passphrase never leaves this page. A key is worked out from it with PBKDF2 and the workspace's own
// salt, then each secret is sealed with AES-GCM under a fresh random nonce. The database only sees the
// sealed text. There is no way to read a secret, or to recover one, without the passphrase.
const enc = new TextEncoder();
const dec = new TextDecoder();
export const ITERATIONS = 250_000;
const VERIFY = 'webnox-vault-v1';

const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const randomSalt = () => b64(crypto.getRandomValues(new Uint8Array(16)));

export async function deriveKey(passphrase, salt, iterations = ITERATIONS) {
  const base = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: unb64(salt), iterations, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

export async function seal(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const out = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(value)));
  return b64(iv) + '.' + b64(out);
}

// Returns undefined when the text was not sealed with this key (a wrong passphrase, or a damaged row).
export async function unseal(key, text) {
  try {
    const [iv, body] = String(text || '').split('.');
    const out = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(body));
    return JSON.parse(dec.decode(out));
  } catch { return undefined; }
}

export const makeVerifier = (key) => seal(key, VERIFY);
export const checkVerifier = async (key, verifier) => (await unseal(key, verifier)) === VERIFY;

// A readable password: no characters that are easy to mix up when typing them out.
export function suggestPassword(len = 20) {
  const abc = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%&*?';
  return [...crypto.getRandomValues(new Uint8Array(len))].map((n) => abc[n % abc.length]).join('');
}
