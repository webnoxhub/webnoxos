// Gathers a short written picture of the whole workspace for the assistant.
//
// Every read here goes through a Supabase client built from the ASKER'S OWN token, so the database's own
// row rules decide what comes back. A member sees what a member sees. Never swap this for the service key:
// that would hand one person's question everybody else's data.
import { createClient } from '@supabase/supabase-js';

export const MAX_DIGEST = 26_000;
const ROWS = 60;          // per table, newest or most pressing first

export function userClient(token, make = createClient) {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key || !token) return null;
  return make(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
}

const money = (n, c = '') => (n === null || n === undefined || n === '' ? '' : `${c}${Number(n).toLocaleString('en-US')}`);
const day = (d) => (d ? String(d).slice(0, 10) : '');
const line = (...bits) => bits.map((b) => (b === null || b === undefined ? '' : String(b).trim())).filter(Boolean).join(' | ');

// Each part is fetched on its own and a part that fails is simply left out, so one locked table never
// costs the person every other answer.
async function grab(db, table, columns, tweak = (q) => q, rows = ROWS) {
  try {
    const { data, error } = await tweak(db.from(table).select(columns).limit(rows));
    return error ? [] : (data || []);
  } catch { return []; }
}

// Totals per person, worked out here from every row rather than left to the model to count from the 60
// it is shown. "How many sales does Haseeb have" then has its answer written down already.
const TALLY_ROWS = 2000;
function tally(rows, who, kind) {
  const per = new Map();
  for (const r of rows) {
    const k = who(r.assigned_to);
    const t = per.get(k) || { all: 0, open: 0, won: 0, lost: 0, late: 0, value: new Map() };
    t.all++;
    if (kind === 'leads') {
      if (r.status === 'won') t.won++; else if (r.status === 'lost') t.lost++; else t.open++;
      if (r.status !== 'lost' && r.estimated_value !== null && r.estimated_value !== undefined) {
        const c = String(r.currency || 'USD').toUpperCase();
        t.value.set(c, (t.value.get(c) || 0) + Number(r.estimated_value));
      }
    } else if (r.status === 'completed') t.won++;
    else { t.open++; if (r.due_date && String(r.due_date).slice(0, 10) < new Date().toISOString().slice(0, 10)) t.late++; }
    per.set(k, t);
  }
  return [...per].sort((a, b) => b[1].all - a[1].all);
}

export async function workspaceDigest(db, { names = new Map() } = {}) {
  if (!db) return '';
  const who = (id) => names.get(id) || (id ? 'someone' : 'nobody');
  const parts = [];

  const [leads, clients, projects, tasks, invoices, cards, planner, people, notes, leadAll, taskAll] = await Promise.all([
    grab(db, 'leads', 'company,contact_name,status,priority,service,estimated_value,assigned_to,next_follow_up,created_at', (q) => q.order('created_at', { ascending: false })),
    grab(db, 'clients', 'name,status,services,monthly_retainer,project_manager,onboarding_date', (q) => q.order('name')),
    grab(db, 'projects', 'name,client,status,manager_id,created_at', (q) => q.order('created_at', { ascending: false })),
    grab(db, 'tasks', 'title,status,priority,assigned_to,due_date,completed_at', (q) => q.order('due_date', { ascending: true, nullsFirst: false })),
    grab(db, 'invoices', 'invoice_number,kind,client_id,description,status,total,currency,issue_date,due_date', (q) => q.order('issue_date', { ascending: false })),
    grab(db, 'todo_cards', 'title,done,due_date,list_id,archived', (q) => q.eq('archived', false).order('updated_at', { ascending: false })),
    grab(db, 'todo_planner', 'title,kind,plan_date,done,notes', (q) => q.gte('plan_date', new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10)).order('plan_date')),
    grab(db, 'profiles', 'id,name,account_type,status,department,title', (q) => q.eq('status', 'active')),
    grab(db, 'notes', 'title,body,shared,updated_at', (q) => q.order('updated_at', { ascending: false }).limit(15)),
    grab(db, 'leads', 'assigned_to,status,estimated_value,currency', (q) => q, TALLY_ROWS),
    grab(db, 'tasks', 'assigned_to,status,due_date', (q) => q, TALLY_ROWS),
  ]);

  for (const p of people) names.set(p.id, p.name || 'someone');

  if (people.length) {
    parts.push('TEAM (' + people.length + '):\n' + people.map((p) =>
      line(p.name, p.title, p.department, p.account_type)).join('\n'));
  }
  if (leadAll.length) {
    parts.push(`SALES BY PERSON, counted from all ${leadAll.length} leads (a sale is a lead; open means not won or lost). Columns: person | all | open | won | lost | value not lost\n` +
      tally(leadAll, (id) => (id ? who(id) : 'not assigned'), 'leads').map(([k, t]) =>
        line(k, t.all, t.open, t.won, t.lost, [...t.value].map(([c, v]) => money(v, c + ' ')).join(' + '))).join('\n'));
  }
  if (taskAll.length) {
    parts.push(`TASKS BY PERSON, counted from all ${taskAll.length} tasks. Columns: person | all | open | overdue | done\n` +
      tally(taskAll, (id) => (id ? who(id) : 'not assigned'), 'tasks').map(([k, t]) => line(k, t.all, t.open, t.late, t.won)).join('\n'));
  }
  if (leads.length) {
    const open = leads.filter((l) => !['won', 'lost'].includes(l.status)).length;
    parts.push(`LEADS (${leads.length} shown, ${open} still open). Columns: company | contact | status | priority | service | value | assigned to | next follow up | added\n` +
      leads.map((l) => line(l.company, l.contact_name, l.status, l.priority, l.service, money(l.estimated_value), who(l.assigned_to), day(l.next_follow_up), day(l.created_at))).join('\n'));
  }
  if (clients.length) {
    parts.push('CLIENTS. Columns: name | status | services | monthly retainer | manager | since\n' +
      clients.map((c) => line(c.name, c.status, c.services, money(c.monthly_retainer), who(c.project_manager), day(c.onboarding_date))).join('\n'));
  }
  if (projects.length) {
    parts.push('PROJECTS. Columns: name | client | status | manager | started\n' +
      projects.map((p) => line(p.name, p.client, p.status, who(p.manager_id), day(p.created_at))).join('\n'));
  }
  if (tasks.length) {
    const open = tasks.filter((t) => t.status !== 'done' && t.status !== 'completed').length;
    parts.push(`TASKS (${open} not finished). Columns: title | status | priority | assigned to | due\n` +
      tasks.map((t) => line(t.title, t.status, t.priority, who(t.assigned_to), day(t.due_date))).join('\n'));
  }
  if (invoices.length) {
    parts.push('INVOICES. Columns: number | kind | description | status | total | issued | due\n' +
      invoices.map((i) => line(i.invoice_number, i.kind, i.description, i.status, money(i.total, i.currency ? i.currency + ' ' : ''), day(i.issue_date), day(i.due_date))).join('\n'));
  }
  if (cards.length) {
    parts.push('TODO CARDS. Columns: title | done | due\n' +
      cards.map((c) => line(c.title, c.done ? 'done' : 'open', day(c.due_date))).join('\n'));
  }
  if (planner.length) {
    parts.push('PLANNER, last week and ahead. Columns: date | kind | title | done\n' +
      planner.map((p) => line(day(p.plan_date), p.kind, p.title, p.done ? 'done' : '')).join('\n'));
  }
  if (notes.length) {
    parts.push('RECENT NOTES. Columns: title | shared | first line\n' +
      notes.map((n) => line(n.title, n.shared ? 'shared' : 'private',
        String(n.body || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120))).join('\n'));
  }

  return parts.join('\n\n').slice(0, MAX_DIGEST);
}
