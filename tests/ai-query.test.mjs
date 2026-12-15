// Straight answers: reading a plain count or list out of a question, and answering it from the rows.
// Run: node tests/ai-query.test.mjs
import { readQuestion, findPerson, answer, toCsv } from '../lib/ai-query.js';
import { makeHandler } from '../api/ai.js';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('PASS', m); } else { fail++; console.log('FAIL', m); } };

const PEOPLE = [
  { id: 'u1', name: 'Haseeb Gul' }, { id: 'u2', name: 'Nimra Khan' }, { id: 'u3', name: 'Ali Raza' }, { id: 'u4', name: 'Ali Shah' },
];

console.log('\nReading the question');
let a = readQuestion('haseeb ki sales kitni hen', PEOPLE, 'u2');
ok(a && a.topic === 'leads' && a.person.id === 'u1' && !a.sheet && a.urdu, 'Roman Urdu count of a person\'s sales');
a = readQuestion('mujhe haseeb ki open sales ki sheet dede', PEOPLE, 'u2');
ok(a && a.person.id === 'u1' && a.state === 'open' && a.sheet, '"mujhe" is not read as the asker, the sheet and "open" are picked up');
a = readQuestion('How many leads does Nimra have in proposal?', PEOPLE, 'u1');
ok(a && a.person.id === 'u2' && a.state === 'proposal' && !a.urdu, 'English, with a pipeline stage');
a = readQuestion('meri won sales ki list do', PEOPLE, 'u2');
ok(a && a.person.id === 'u2' && a.state === 'won', '"meri" is the asker');
ok(readQuestion('kitni sales hain', PEOPLE, 'u1').person === null, 'no name means the whole workspace');
ok(findPerson('ali ki sales', PEOPLE).clash, 'two people called Ali are not guessed at');
ok(findPerson('ali raza ki sales', PEOPLE).id === 'u3', 'a full name settles it');
ok(readQuestion('write a follow up to the oldest lead', PEOPLE, 'u1') === null, 'a writing job goes to the model');
ok(readQuestion('what should the team finish first this week?', PEOPLE, 'u1') === null, 'a question with no topic goes to the model');
ok(readQuestion('sales are slow, why?', PEOPLE, 'u1') === null, 'a "why" goes to the model');
ok(readQuestion('haseeb ki is mahine kitni sales hain', PEOPLE, 'u1') === null, 'a time range goes to the model, not an all-time count');
a = readQuestion('haseeb ke overdue tasks kitne hain', PEOPLE, 'u1');
ok(a && a.topic === 'tasks' && a.state === 'overdue', 'tasks work the same way');

// a stand-in for Supabase that applies eq() filters, so it can be checked that the person filter is sent
function fakeDb(tables) {
  const asked = [];
  return {
    asked,
    from(table) {
      const filters = [];
      const chain = {
        select() { return chain; }, order() { return chain; }, limit() { return chain; },
        eq(col, v) { filters.push([col, v]); return chain; },
        then(res) {
          asked.push({ table, filters: [...filters] });
          if (tables[table] === 'locked') return Promise.resolve({ data: null, error: { message: 'no' } }).then(res);
          const rows = (tables[table] || []).filter((r) => filters.every(([c, v]) => r[c] === v));
          return Promise.resolve({ data: rows, error: null }).then(res);
        },
      };
      return chain;
    },
  };
}
const LEADS = [
  { company: 'Noor, Traders', status: 'new', estimated_value: 1000, currency: 'USD', assigned_to: 'u1', created_at: '2026-12-01' },
  { company: 'Makeup Gallery', status: 'proposal', estimated_value: 50000, currency: 'PKR', assigned_to: 'u1', created_at: '2026-12-02' },
  { company: 'Bazaar', status: 'won', estimated_value: 2000, currency: 'USD', assigned_to: 'u1', created_at: '2026-11-01' },
  { company: 'Lost Co', status: 'lost', assigned_to: 'u1', created_at: '2026-10-01' },
  { company: 'Other', status: 'new', assigned_to: 'u2', created_at: '2026-12-03' },
];

console.log('\nAnswering from the rows');
let db = fakeDb({ leads: LEADS });
let out = await answer(db, readQuestion('haseeb ki sales kitni hen', PEOPLE, 'u2'), { people: PEOPLE });
ok(db.asked[0].filters.some(([c, v]) => c === 'assigned_to' && v === 'u1'), 'only that person\'s leads are asked for');
ok(/\*\*4\*\*/.test(out.text) && /Open 2, won 1, lost 1/.test(out.text), 'the count is exact: ' + out.text.split('\n')[0]);
ok(out.text.includes('USD 1,000') && out.text.includes('PKR 50,000'), 'values in different currencies are not added together');
ok(!out.sheet, 'no sheet unless asked');

db = fakeDb({ leads: LEADS });
out = await answer(db, readQuestion('mujhe haseeb ki open sales ki sheet dede', PEOPLE, 'u2'), { people: PEOPLE });
ok(out.sheet && out.sheet.rows === 2, 'the sheet has the two open sales');
ok(out.sheet.csv.split('\r\n')[0].startsWith('Company,Contact'), 'with headings');
ok(out.sheet.csv.includes('"Noor, Traders"'), 'and a comma inside a name is quoted');
ok(out.sheet.csv.includes('Haseeb Gul') && !out.sheet.csv.includes('Bazaar'), 'names, not ids, and nothing won or lost');
ok(/^sales-haseeb-gul-open-\d{4}-\d\d-\d\d\.csv$/.test(out.sheet.name), 'the file is named for what is in it: ' + out.sheet.name);

out = await answer(fakeDb({ leads: LEADS }), readQuestion('kitni sales hain', PEOPLE, 'u1'), { people: PEOPLE });
ok(/\*\*5\*\*/.test(out.text) && out.text.includes('Haseeb Gul: 4') && out.text.includes('Nimra Khan: 1'), 'the whole workspace is split by person');

out = await answer(fakeDb({ leads: 'locked' }), readQuestion('haseeb ki sales kitni hen', PEOPLE, 'u2'), { people: PEOPLE });
ok(/nahi parhi/.test(out.text), 'a person who may not read leads is told so, nothing is made up');

out = await answer(fakeDb({ leads: LEADS }), readQuestion('ali ki sales kitni hain', PEOPLE, 'u2'), { people: PEOPLE });
ok(/Poora naam/.test(out.text), 'two Alis: it asks for the full name');

ok(toCsv(['a'], [['x"y']]) === 'a\r\n"x""y"', 'quotes inside a cell are doubled');

console.log('\nThrough the endpoint');
const guard = async () => ({ ok: true, me: { id: 'u2', name: 'Nimra Khan' }, workspace: { id: 'w', name: 'W' }, admin: { from: () => { const c = { select: () => c, eq: () => c, maybeSingle: async () => ({ data: null }) }; return c; } } });
const req = (body) => ({ method: 'POST', headers: { authorization: 'Bearer tok' }, body });
function fakeRes() {
  const r = { statusCode: 0, chunks: [], headers: {}, setHeader(k, v) { r.headers[k] = v; }, write(c) { r.chunks.push(c); }, end(c) { if (c) r.chunks.push(c); r.ended = true; } };
  return r;
}
let modelAsked = false;
const deps = {
  userClient: () => fakeDb({ leads: LEADS, profiles: PEOPLE }),
  teamList: async () => PEOPLE,
  streamGemini: async () => { modelAsked = true; return { text: 'model' }; },
  workspaceDigest: async () => '',
};
const h = makeHandler(guard, deps);
let res = fakeRes();
await h(req({ job: 'ask', scope: 'workspace', stream: true, question: 'mujhe haseeb ki open sales ki sheet dede' }), res);
const said = res.chunks.join('');
ok(!modelAsked, 'a plain count or sheet never waits on the model');
ok(said.includes('"sheet"') && said.includes('"done":true'), 'the sheet goes down the same stream, then it signs off');

res = fakeRes();
await h(req({ job: 'ask', scope: 'workspace', stream: true, question: 'write a follow up to the oldest lead' }), res);
ok(modelAsked, 'anything else still goes to the model');

modelAsked = false;
res = fakeRes();
await h(req({ job: 'ask', scope: 'page', stream: true, question: 'haseeb ki sales kitni hen' }), res);
ok(modelAsked, 'the quick panel reads nothing, so it never takes the straight path');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
