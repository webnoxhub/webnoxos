// Light / dark mode for the workspace app. The choice is remembered in this browser.
const KEY = 'ehos.theme';
const root = document.documentElement;

export function currentTheme() { return root.dataset.theme === 'dark' ? 'dark' : 'light'; }

function apply(t) {
  root.dataset.theme = t;
  let meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) { meta = document.createElement('meta'); meta.name = 'theme-color'; document.head.append(meta); }
  meta.content = t === 'dark' ? '#0B1120' : '#F8FAFC';
}

// Call once when the workspace app starts. Light unless the person chose dark.
export function initTheme() {
  let t = 'light';
  try { t = localStorage.getItem(KEY) === 'dark' ? 'dark' : 'light'; } catch { /* private mode */ }
  apply(t);
  return t;
}

export function setTheme(t) {
  root.classList.add('theme-anim');
  apply(t);
  try { localStorage.setItem(KEY, t); } catch { /* ignore */ }
  setTimeout(() => root.classList.remove('theme-anim'), 350);
  window.dispatchEvent(new CustomEvent('ehos:theme', { detail: t }));
  return t;
}
export const toggleTheme = () => setTheme(currentTheme() === 'dark' ? 'light' : 'dark');
