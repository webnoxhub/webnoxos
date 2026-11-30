// Browser copy of lib/slug-rules.js, without the master page names (no public file may carry them; the server and the database still refuse them).
// Used for a friendly message before anything is sent.
export const RESERVED_SLUGS = [
  'login', 'logout', 'signin', 'sign-in', 'signup', 'sign-up', 'register', 'join', 'app', 'api', 'css', 'js', 'img', 'assets', 'static',
  'master', 'admin', 'administrator', 'root', 'www', 'mail', 'email',
  'set-password', 'reset-password', 'forgot-password', 'password', 'lead-form', 'form', 'forms', 'index', 'home', 'about',
  'contact', 'help', 'support', 'docs', 'pricing', 'terms', 'privacy', 'status', 'billing', 'settings', 'dashboard', 'team',
  'favicon', 'logo', 'robots', 'sitemap', 'apple-touch-icon', 'manifest', 'workspace', 'workspaces', 'new', 'null', 'undefined',
];
const SET = new Set(RESERVED_SLUGS);
export const isReservedSlug = (s) => SET.has(String(s || '').trim().toLowerCase());
export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
