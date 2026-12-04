// The workspace digest: that it reads as the asker, leaves out nothing it has, and copes with a locked table.
// Run: node tests/ai-digest.test.mjs
import { userClient, workspaceDigest, MAX_DIGEST } from '../lib/ai-digest.js';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('PASS', m); } else { fail++; console.log('FAIL', m); } };

// a stand-in for Supabase: every call records what was asked for and answers from this map
function fakeDb(tables, locked = new Set()) {
  const asked = [];
  const db = {
    asked,
    from(table) {
      asked.push(table);
      const chain = {
        select() { return chain; }, order() { return chain; }, eq() { return chain; },
        gte() { return chain; }, limit() { return chain; },
        then(res) { return Promise.resolve(locked.has(table) ? { data: null, error: { message: 'no' } } : { data: tables[table] || [], error: null }).then(res); },
      };
      return chain;
    },
  };
  return db;
}

const TABLES = {
  profiles: [{ id: 'u1', name: 'Haseeb Gul', account_type: 'admin', title: 'Team Lead', department: 'Operations' },
             { id: 'u2', name: 'Nimra', account_type: 'member', title: 'Sales Rep', department: 'Sales' }],
  leads: [{ company: 'Al-Haram Traders', contact_name: 'Bilal', status: 'new', priority: 'high', service: 'Cosmetics', estimated_value: 120000, assigned_to: 'u2', next_follow_up: '2026-12-09', created_at: '2026-11-30T10:00:00Z' },
          { company: 'Makeup Gallery', status: 'won', priority: 'medium', created_at: '2026-11-02T10:00:00Z' }],
  clients: [{ name: 'Noor Traders', status: 'active', services: 'Ads', monthly_retainer: 45000, project_manager: 'u1', onboarding_date: '2026-06-01' }],
  projects: [{ name: 'Website rebuild', client: 'Noor Traders', status: 'active', manager_id: 'u2', created_at: '2026-10-01T00:00:00Z' }],
  tasks: [{ title: 'Send the proposal', status: 'todo', priority: 'high', assigned_to: 'u2', due_date: '2026-12-06' },
          { title: 'Old thing', status: 'done', assigned_to: 'u1' }],
  invoices: [{ invoice_number: 'INV-003', kind: 'client', description: 'November ads', status: 'unpaid', total: 45000, currency: 'PKR', issue_date: '2026-12-01', due_date: '2026-12-15' }],
  todo_cards: [{ title: 'Buy Bazaar', done: false, due_date: null }],
  todo_planner: [{ title: 'Monday stand up', kind: 'event', plan_date: '2026-12-08', done: false }],
  notes: [{ title: 'Client call notes', body: '<p>Asked for a <b>landing page</b></p>', shared: true, updated_at: '2026-12-01' }],
};

const out = await workspaceDigest(fakeDb(TABLES));
console.log('\nWhat the assistant is told');
ok(/TEAM \(2\)/.test(out), 'the team is listed with a count');
ok(out.includes('Al-Haram Traders') && out.includes('Cosmetics'), 'leads are there with their details');
ok(/LEADS \(2 shown, 1 still open\)/.test(out), 'it says how many leads are still open');
ok(out.includes('Nimra') && !out.includes('u2'), 'a person is named, not shown as a database id');
ok(out.includes('120,000'), 'money is written so it can be read: ' + /[\d,]+/.exec(out.slice(out.indexOf('120')))?.[0]);
ok(out.includes('Noor Traders') && out.includes('Website rebuild'), 'clients and projects are there');
ok(out.includes('INV-003') && out.includes('PKR'), 'invoices come with their currency');
ok(out.includes('Buy Bazaar') && out.includes('Monday stand up'), 'the board and the planner are there');
ok(out.includes('Asked for a landing page') && !out.includes('<b>'), 'a note comes through as words, with its markup stripped');
ok(/TASKS \(1 not finished\)/.test(out), 'it says how many tasks are still open');
ok(out.includes('Columns:'), 'every block says what its columns mean');

console.log('\nWhen something cannot be read');
const half = await workspaceDigest(fakeDb(TABLES, new Set(['invoices', 'leads'])));
ok(!half.includes('INV-003') && !half.includes('Al-Haram'), 'a table this person may not read is simply left out');
ok(half.includes('Noor Traders'), 'and everything else still comes through');
ok((await workspaceDigest(fakeDb({}))) === '', 'an empty workspace gives an empty digest, not a crash');
ok((await workspaceDigest(null)) === '', 'no database at all gives nothing back');

console.log('\nReading as the person who asked');
let built = null;
const madeWith = (token) => userClient(token, (url, key, opts) => { built = { url, key, opts }; return 'client'; });
process.env.SUPABASE_URL = 'https://x.supabase.co';
process.env.SUPABASE_PUBLISHABLE_KEY = 'anon-key';
madeWith('the-user-token');
ok(built.opts.global.headers.Authorization === 'Bearer the-user-token', 'the workspace is read with the asker\'s own token, so the database rules still apply');
ok(built.key === 'anon-key', 'the public key is used, never the secret one');
ok(userClient('', () => 'client') === null, 'with no token no client is built');
delete process.env.SUPABASE_URL;
ok(userClient('tok', () => 'client') === null, 'with no server settings no client is built');

ok(MAX_DIGEST <= 30_000, 'the digest has a ceiling, so one huge workspace cannot blow the request up');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
