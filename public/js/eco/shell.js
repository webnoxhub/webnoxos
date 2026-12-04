// Workspace app shell: boot, role-based navigation, hash router.
// Started by /js/app.js once it knows the person belongs to a workspace.
import { supabase } from './supabase.js';
import { state, computePerms, can, canAny } from './state.js';
import { q, withManager } from './data.js';
import { setTimezone } from './time.js';
import { startTracking, endTracking } from './tracker.js';
import { currentTheme, toggleTheme } from './theme.js';
import { refreshTimer, mountTimerPill } from './timer.js';
import { mountWorkClock } from './work-clock.js';
import { mountAssistant } from './assistant.js';
import { esc, icon, avatar, fullName, closeDrawer, ROLE_ICONS, toast } from './ui.js';
import { watchAway } from '/js/away-logout.js';

// Pages that exist so far. Each phase adds its pages here.
const READY = new Set(['admin-dashboard', 'assistant-page', 'member-home', 'team', 'tasks', 'my-tasks', 'tracking', 'logins', 'logs', 'my-activity', 'profile', 'settings', 'leads', 'clients', 'projects', 'finance', 'permissions', 'billing', 'todo']);

const ADMIN_NAV = [
  { route: 'dashboard', label: 'Dashboard', icon: 'dashboard', page: 'admin-dashboard' },
  { route: 'assistant', label: 'Assistant', icon: 'chat', page: 'assistant-page' },
  { route: 'team', label: 'Team', icon: 'users', page: 'team' },
  { route: 'permissions', label: 'Permissions', icon: 'shield', page: 'permissions', owner: true },
  { route: 'tasks', label: 'Tasks', icon: 'tasks', page: 'tasks' },
  { route: 'todo', label: 'ToDo', icon: 'list', page: 'todo' },
  { route: 'leads', label: 'Leads', icon: 'target', page: 'leads' },
  { route: 'clients', label: 'Clients', icon: 'briefcase', page: 'clients' },
  { route: 'projects', label: 'Projects', icon: 'folder', page: 'projects' },
  { route: 'finance', label: 'Finance', icon: 'wallet', page: 'finance' },
  { route: 'tracking', label: 'Work tracking', icon: 'chart', page: 'tracking' },
  { route: 'logins', label: 'Login history', icon: 'login', page: 'logins' },
  { route: 'logs', label: 'Activity logs', icon: 'activity', page: 'logs' },
  { route: 'billing', label: 'Billing', icon: 'wallet', page: 'billing', owner: true },
  { route: 'settings', label: 'Settings', icon: 'settings', page: 'settings', owner: true },
];
// Extra items a manager (non-admin) gets for their own work
const MANAGER_SELF = [
  { route: 'my-tasks', label: 'My tasks', icon: 'tasks', page: 'my-tasks' },
  { route: 'my-time', label: 'My work time', icon: 'clock', page: 'tracking' },
  { route: 'profile', label: 'Profile', icon: 'user', page: 'profile' },
];
function memberNav() {
  return [
    { route: 'home', label: 'Dashboard', icon: 'home', page: 'member-home' },
    { route: 'assistant', label: 'Assistant', icon: 'chat', page: 'assistant-page' },
    { route: 'my-tasks', label: 'My tasks', icon: 'tasks', page: 'my-tasks' },
    { route: 'todo', label: 'ToDo', icon: 'list', page: 'todo' },
    { route: 'team', label: 'Team', icon: 'users', page: 'team' },
    can('leads') && { route: 'leads', label: 'Leads', icon: 'target', page: 'leads' },
    (canAny('clients') || state.agentOf?.length) && { route: 'clients', label: state.perms.clients?.view ? 'Clients' : 'My clients', icon: 'briefcase', page: 'clients' },
    (canAny('projects') || state.projectOf.length) && { route: 'projects', label: can('projects') ? 'Projects' : 'My projects', icon: 'folder', page: 'projects' },
    can('finance') && { route: 'finance', label: 'Finance', icon: 'wallet', page: 'finance' },
    { route: 'my-time', label: 'My work time', icon: 'clock', page: 'tracking' },
    { route: 'my-activity', label: 'My activity', icon: 'activity', page: 'my-activity' },
    { route: 'profile', label: 'Profile', icon: 'user', page: 'profile' },
  ].filter(Boolean);
}

const MARK = '<img class="brand-logo is-default" alt="Webnox OS" src="/logo.png?v=2">';
const logoHtml = (src) => (src ? `<img class="brand-logo" alt="" src="${esc(src)}">` : MARK);

const PILL = { admin: 'Admin', manager: 'Manager' };
let signingOut = false;
let cleanup = null;
let routeSeq = 0;

export async function start({ profile: boot, workspace, held = false }) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return location.replace('/login.html');
  state.user = session.user;
  state.workspace = workspace;
  // A workspace on hold: the Admin signs in, but Billing is the only page there is.
  state.held = !!held;

  const [profile, roles, settings, permRows, switches, projectOf] = await Promise.all([
    q(supabase.from('profiles').select('*').eq('id', session.user.id).maybeSingle()),
    q(supabase.from('team_roles').select('*').order('sort')),
    q(supabase.from('app_settings').select('*').eq('workspace_id', workspace.id).maybeSingle()),
    q(supabase.from('role_permissions').select('role_key, module, can_view, can_edit, can_delete')).catch(() => []),
    q(supabase.from('workspace_roles').select('role_key, active, can_edit').eq('workspace_id', workspace.id)).catch(() => []),
    q(supabase.from('project_members').select('project_id').eq('member_id', session.user.id).eq('status', 'approved')).catch(() => []),
  ]);
  if (!profile || profile.status !== 'active') { await supabase.auth.signOut(); return location.replace('/login.html?m=inactive'); }

  state.profile = profile;
  state.myRoles = withManager(profile).sort((a, b) => roles.findIndex((x) => x.key === a) - roles.findIndex((x) => x.key === b));
  state.roles = roles;
  state.settings = settings || { workspace_id: workspace.id, timezone: 'Asia/Karachi', idle_minutes: 5, company_name: workspace.name, currency: 'USD' };
  state.isOwner = profile.account_type === 'admin';
  state.isAdmin = state.isOwner || profile.account_type === 'manager';
  state.permRows = permRows;
  state.roleSwitches = Object.fromEntries(switches.map((r) => [r.role_key, { active: r.active, can_edit: r.can_edit }]));
  state.agentOf = [];
  state.projectOf = (projectOf || []).map((r) => r.project_id);
  computePerms();
  setTimezone(state.settings.timezone);

  // A sign-in that happened a moment ago is a "login"; reopening the app later is a "resume".
  const fresh = Date.now() - Date.parse(session.user.last_sign_in_at || 0) < 90_000;
  renderShell();
  if (!state.held) {
    // Tracking and the running timer sync in the background so the page does not wait on them
    startTracking({ userId: profile.id, idleMinutes: state.settings.idle_minutes, via: fresh ? 'login' : 'resume' }).catch(() => {});
    // Bill / salary reminders and last month's report notice: safe to repeat, each happens once
    if (state.isAdmin || can('finance')) supabase.rpc('finance_sweep').then(() => {}, () => {});
    refreshTimer().catch(() => {});
    mountWorkClock(document.getElementById('work-slot'));
    mountAssistant(document.getElementById('assistant-slot'));
  }
  window.addEventListener('hashchange', route);
  // Slim down the page header once the page is scrolled. The header keeps the same footprint in the
  // layout (the space it gives up becomes bottom margin), so nothing below it jumps and it cannot flicker.
  const root = document.documentElement;
  const foot = (h) => h.offsetHeight + parseFloat(getComputedStyle(h).marginBottom);
  const compensate = () => {
    const h = document.querySelector('.content > .page-head'); if (!h || h.dataset.comp) return;
    root.classList.remove('is-scrolled'); h.style.marginBottom = ''; const before = foot(h);
    root.classList.add('is-scrolled'); const after = foot(h);
    h.style.marginBottom = `${parseFloat(getComputedStyle(h).marginBottom) + before - after}px`; h.dataset.comp = '1';
  };
  // A page whose table scrolls inside itself (Leads) barely moves the window, so its scroll counts too.
  const scrolledBy = () => window.scrollY + (document.querySelector('.content .head-sticky')?.scrollTop || 0);
  const onScroll = () => {
    const y = scrolledBy(), on = root.classList.contains('is-scrolled');
    if (!on && y > 60) compensate();
    else if (on && y < 6) { root.classList.remove('is-scrolled'); const h = document.querySelector('.content > .page-head'); if (h) { h.style.marginBottom = ''; delete h.dataset.comp; } }
    else if (on) compensate();   // a new page was drawn while scrolled
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  route();

  supabase.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT' && !signingOut) location.replace(loginUrl());
  });
  // away from this tab for a long time: sign out
  watchAway(async () => {
    signingOut = true;
    try { await endTracking(); } catch { /* ignore */ }
    try { await supabase.auth.signOut(); } catch { /* ignore */ }
    location.replace(loginUrl() + (state.workspace?.slug ? '&' : '?') + 'm=away');
  });
  window.addEventListener('ehos:account-inactive', async () => {
    signingOut = true;
    await supabase.auth.signOut();
    location.replace('/login.html?m=inactive');
  });
  // keep the timer pill honest if the server paused it (e.g. after a long sleep)
  if (!state.held) {
    setInterval(refreshTimer, 60_000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshTimer(); });
  }
}

const loginUrl = () => '/login.html' + (state.workspace?.slug ? '?w=' + encodeURIComponent(state.workspace.slug) : '');
const roleLine = () => {
  const role = PILL[state.profile.account_type] || 'Member';
  // A logo that already carries the business name stands alone: no workspace name as text.
  return state.workspace.logo_only && state.workspace.logo_url ? role : `${role} of ${state.workspace.name}`;
};

function navItems() {
  if (state.held) return [{ route: 'billing', label: 'Billing', icon: 'wallet', page: 'billing' }];
  const keep = (n) => READY.has(n.page);
  if (!state.isAdmin) return memberNav().filter(keep);
  const items = ADMIN_NAV.filter((n) => (!n.owner || state.isOwner) && keep(n));
  return state.isOwner ? items.concat([{ route: 'profile', label: 'Profile', icon: 'user', page: 'profile', hidden: true }]) : items.concat(MANAGER_SELF);
}

function renderShell() {
  const p = state.profile;
  const nav = navItems();
  const roleLinks = !state.isOwner && state.myRoles.length ? `
    <div class="nav-title">My roles</div>
    ${state.myRoles.map((key) => {
      const r = state.roles.find((x) => x.key === key);
      return `<a href="#/role/${esc(key)}" data-route="role/${esc(key)}" title="${esc(r?.name || key)}">${icon(ROLE_ICONS[key] || 'briefcase')}<span style="flex:1">${esc(r?.name || key)}</span><span class="role-dot" data-role="${esc(key)}"></span></a>`;
    }).join('')}` : '';

  document.getElementById('app').innerHTML = `
    <div class="shell">
      <aside class="sidebar" aria-label="Main navigation">
        <div class="brand ws-brand">
          <div class="brand-logo-box" id="brandLogo">${logoHtml(state.workspace.logo_url)}</div>
          <div class="brand-name">${esc(fullName(p))}<small>${esc(roleLine())}</small></div>
        </div>
        <nav class="nav">
          ${nav.filter((n) => !n.hidden).map((n) => `${n.route === 'my-tasks' && state.isAdmin ? '<div class="nav-title">My work</div>' : ''}<a href="#/${n.route}" data-route="${n.route}" title="${n.label}">${icon(n.icon)}<span>${n.label}</span></a>`).join('')}
          ${roleLinks}
        </nav>
      </aside>
      <div class="main">
        <header class="topbar">
          <button class="btn btn-ghost btn-icon menu-btn" id="menu" aria-label="Open menu">${icon('menu', 18)}</button>
          <button class="btn btn-ghost btn-icon collapse-btn" id="collapse" aria-label="Collapse sidebar" title="Collapse sidebar">${icon('sidebar', 18)}</button>
          <div class="page-title" id="page-title"></div>
          <div class="page-sub" id="page-sub"></div>
          <div class="spacer"></div>
          <div id="assistant-slot"></div>
          <div id="work-slot"></div>
          <div id="timer-slot"></div>
          <button class="btn btn-ghost btn-icon" id="theme" aria-label="Switch to dark mode" title="Dark mode"></button>
          <div id="bell-slot"></div>
          <div class="pmenu-wrap">
            <button class="pmenu-btn" id="pmenu" aria-haspopup="true" aria-expanded="false" aria-label="Your account">${avatar(p)}</button>
          </div>
        </header>
        <main class="content" id="content"></main>
        <footer class="app-foot">© 2026 Powered by Webnox OS. All rights reserved.</footer>
      </div>
    </div>`;

  const shell = document.querySelector('.shell');
  document.getElementById('menu').onclick = () => shell.classList.toggle('nav-open');
  shell.addEventListener('click', (e) => {
    if (shell.classList.contains('nav-open') && (e.target.closest('.nav a') || e.target === shell)) shell.classList.remove('nav-open');
  });

  // Collapse / expand the sidebar (desktop), remembered per browser
  const setCollapsed = (on) => {
    shell.classList.toggle('collapsed', on);
    const b = document.getElementById('collapse');
    b.setAttribute('aria-label', on ? 'Expand sidebar' : 'Collapse sidebar'); b.title = b.getAttribute('aria-label');
    try { localStorage.setItem('ehos.sidebar', on ? 'collapsed' : 'open'); } catch { /* ignore */ }
  };
  let startCollapsed = false;
  try { startCollapsed = localStorage.getItem('ehos.sidebar') === 'collapsed'; } catch { /* ignore */ }
  setCollapsed(startCollapsed);
  document.getElementById('collapse').onclick = () => setCollapsed(!shell.classList.contains('collapsed'));

  // Account menu (top right)
  const pbtn = document.getElementById('pmenu');
  let pmenu = null;
  const closeMenu = () => { pmenu?.remove(); pmenu = null; pbtn.setAttribute('aria-expanded', 'false'); document.removeEventListener('click', outsideMenu, true); };
  const outsideMenu = (e) => { if (pmenu && !pmenu.contains(e.target) && !pbtn.contains(e.target)) closeMenu(); };
  pbtn.onclick = () => {
    if (pmenu) return closeMenu();
    pmenu = document.createElement('div');
    pmenu.className = 'pmenu';
    pmenu.setAttribute('role', 'menu');
    pmenu.innerHTML = `
      <div class="pmenu-head">${avatar(p, 'lg')}<div style="min-width:0"><div class="name">${esc(fullName(p))}</div><div class="sub">${esc(p.email)}</div>
        <div class="sub">${esc(roleLine())}</div></div></div>
      ${state.held ? '' : `<a role="menuitem" href="#/profile">${icon('user', 16)}My profile</a>`}
      ${!state.held && state.isOwner && READY.has('settings') ? `<a role="menuitem" href="#/settings">${icon('settings', 16)}Settings</a>` : ''}
      ${!state.held && state.isOwner && READY.has('permissions') ? `<a role="menuitem" href="#/permissions">${icon('shield', 16)}Permissions</a>` : ''}
      ${state.held ? '' : `<a role="menuitem" href="#/profile">${icon('key', 16)}Change password</a>`}
      ${!state.held && state.isOwner ? `<button role="menuitem" data-logo>${icon('image', 16)}Workspace logo</button>` : ''}
      ${state.held || state.isOwner ? '' : `<a role="menuitem" href="#/my-activity">${icon('activity', 16)}My activity</a>`}
      <div class="pmenu-sep"></div>
      <button role="menuitem" class="danger" data-signout>${icon('logout', 16)}Sign out</button>`;
    document.body.append(pmenu);
    pbtn.setAttribute('aria-expanded', 'true');
    pmenu.querySelectorAll('a').forEach((a) => a.addEventListener('click', closeMenu));
    pmenu.querySelector('[data-signout]').onclick = () => { closeMenu(); signOut(); };
    const lg = pmenu.querySelector('[data-logo]');
    if (lg) lg.onclick = () => {
      closeMenu();
      import('./logo.js').then((m) => m.openLogoModal({ current: state.workspace.logo_url || '', logoOnly: !!state.workspace.logo_only }, (logo, logoOnly) => {
        state.workspace.logo_url = logo || ''; state.workspace.logo_only = !!logoOnly;
        document.querySelectorAll('.brand-name small, .pmenu-head .sub').forEach((n) => { n.textContent = roleLine(); });
        document.getElementById('brandLogo').innerHTML = logoHtml(state.workspace.logo_url);
      }));
    };
    setTimeout(() => document.addEventListener('click', outsideMenu, true), 0);
  };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && pmenu) closeMenu(); });

  // Light / dark mode
  const themeBtn = document.getElementById('theme');
  const paintTheme = () => {
    const dark = currentTheme() === 'dark';
    themeBtn.innerHTML = icon(dark ? 'sun' : 'moon', 18);
    themeBtn.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
    themeBtn.title = dark ? 'Light mode' : 'Dark mode';
  };
  themeBtn.onclick = () => { toggleTheme(); paintTheme(); };
  paintTheme();

  import('./notify.js').then((m) => m.mountBell(document.getElementById('bell-slot')));
  if (state.held) return;
  mountTimerPill(document.getElementById('timer-slot'), async (taskId) => {
    const { openTaskDrawer } = await import('./task-drawer.js');
    openTaskDrawer(taskId);
  });
}

// Clicking anywhere on a date field opens the calendar
document.addEventListener('click', (e) => {
  const i = e.target.closest?.('input[type="date"]');
  if (i && !i.disabled && !i.readOnly && typeof i.showPicker === 'function') { try { i.showPicker(); } catch { /* not allowed here */ } }
});

async function signOut() {
  signingOut = true;
  const btn = document.getElementById('signout');
  if (btn) btn.disabled = true;
  await endTracking();
  await supabase.auth.signOut();
  location.replace(loginUrl());
}

async function route() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, query = ''] = raw.split('?');
  const params = new URLSearchParams(query);
  const nav = navItems();
  let item = nav.find((n) => n.route === path);
  let arg = null;

  if (!item && /^project\/\d+$/.test(path) && nav.some((n) => n.route === 'projects')) {
    arg = path.slice(8);
    item = { route: 'projects', page: 'project', label: 'Project' };
  }
  if (!item && !state.isOwner && path.startsWith('role/')) {
    arg = path.slice(5);
    if (state.myRoles.includes(arg)) item = { route: path, page: 'my-tasks', label: state.roles.find((r) => r.key === arg)?.name };
  }
  if (!item) { location.replace(`#/${nav[0].route}`); return; }

  document.querySelectorAll('.nav a').forEach((a) => a.toggleAttribute('aria-current', a.dataset.route === item.route));
  document.querySelectorAll('.nav a[aria-current]').forEach((a) => a.setAttribute('aria-current', 'page'));
  closeDrawer();
  if (typeof cleanup === 'function') { try { cleanup(); } catch { /* ignore */ } }
  cleanup = null;

  const el = document.getElementById('content');
  const title = document.getElementById('page-title');
  const sub = document.getElementById('page-sub');
  title.textContent = item.label || '';
  sub.textContent = '';
  el.innerHTML = '';
  window.scrollTo(0, 0);
  const seq = ++routeSeq;
  try {
    const mod = await import(`./pages/${item.page}.js`);
    const c = await mod.render({ el, params, arg, route: item.route, setTitle: (t) => { title.textContent = t; } });
    if (seq === routeSeq) cleanup = c; else if (typeof c === 'function') c();
    liftHead(el, title, sub, seq);
  } catch (e) {
    el.innerHTML = `<div class="panel"><div class="empty"><h3>This page didn't load</h3><p>${esc(e.message)}</p><button class="btn" onclick="location.reload()">Reload</button></div></div>`;
  }
}

// Each page writes its own heading and the line under it. Both are shown in the top bar instead, where they
// take no room from the work, and the heading block itself is hidden by the stylesheet.
function liftHead(el, title, sub, seq) {
  const take = () => {
    if (seq !== routeSeq) return true;
    const h1 = el.querySelector('.page-head h1');
    if (!h1) return false;
    const line = el.querySelector('.page-head h1 + p');
    if (h1.textContent.trim()) title.textContent = h1.textContent.trim();
    sub.textContent = line ? line.textContent.trim() : '';
    sub.title = sub.textContent;
    return true;
  };
  if (take()) return;
  setTimeout(take, 120);     // a page that fills its heading in a moment later
  setTimeout(take, 600);
}

export { toast };
