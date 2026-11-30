// Workspace slugs are also web addresses: webnoxos.vercel.app/<slug> opens that workspace's sign-in page.
// A slug must not clash with a page or folder of the site itself. Keep this list in step with
// public/js/slug-rules.js (the browser copy) and the slug_normalise() function in supabase/schema.sql.
export const RESERVED_SLUGS = [
  'login', 'logout', 'signin', 'sign-in', 'signup', 'sign-up', 'register', 'join', 'app', 'api', 'css', 'js', 'img', 'assets', 'static',
  'master', 'master-login', 'master-signin', 'admin', 'administrator', 'root', 'www', 'mail', 'email',
  'set-password', 'reset-password', 'forgot-password', 'password', 'lead-form', 'form', 'forms', 'index', 'home', 'about',
  'contact', 'help', 'support', 'docs', 'pricing', 'terms', 'privacy', 'status', 'billing', 'settings', 'dashboard', 'team',
  'favicon', 'logo', 'robots', 'sitemap', 'apple-touch-icon', 'manifest', 'workspace', 'workspaces', 'new', 'null', 'undefined',
];
const SET = new Set(RESERVED_SLUGS);
export const isReservedSlug = (s) => SET.has(String(s || '').trim().toLowerCase());
export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
