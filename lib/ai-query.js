// Straight answers from the workspace, with no model in between.
//
// "Haseeb ki sales kitni hain?" or "mujhe Haseeb ki open sales ki sheet dede" is a count or a list, not a
// conversation. Sending it to Gemini with the whole workspace attached took seconds and could still get the
// count wrong, because the model only ever saw the newest 60 rows. Here the question is read with plain
// rules, the rows are fetched exactly, and the answer (and the sheet, if one was asked for) is written
// out at once. Anything these rules do not recognise still goes to the model as before.
//
// The reads go through the same `db` the digest uses: a client made from the ASKER'S OWN token, so the
// database's row rules still decide what comes back. Never pass the service client in here.

export const MAX_ROWS = 2000;

const WORD = (list) => new RegExp(`(^|[^\\p{L}])(${list.join('|')})(?=$|[^\\p{L}])`, 'iu');

// What the question is about. Sales in this business are the leads a person works.
const TOPICS = {
  leads: WORD(['sales?', 'leads?', 'deals?', 'pipeline', 'prospects?']),
  tasks: WORD(['tasks?', 'kaam']),
};
// A count, a list or a sheet. Without one of these the question is left to the model.
const COUNT = WORD(['kitni', 'kitne', 'kitna', 'how many', 'how much', 'count', 'total', 'number of', 'tadaad', 'kul']);
const SHOW = WORD(['batao', 'bata', 'btao', 'dikhao', 'dikha', 'show', 'list', 'give', 'dedo', 'dede', 'de do', 'de de', 'chahiye', 'chaiye', 'send', 'bhejo']);
const SHEET = WORD(['sheets?', 'csv', 'excel', 'xlsx?', 'download', 'export', 'file', 'spreadsheet']);
// Writing jobs are the model's, even when they mention a lead.
const WRITE = WORD(['write', 'draft', 'likho', 'likh', 'email', 'message', 'msg', 'reply', 'follow ?up', 'summar\\w*', 'why', 'kyun', 'kyu']);
// Not "me" or "mujhe": in Roman Urdu "me" means "in", and "mujhe ... dede" is only "give me".
// A time range is not something these rules read, so a question with one goes to the model rather than
// getting an all-time count that looks like an answer to it.
const WHEN = WORD(['today', 'yesterday', 'week', 'month', 'year', 'quarter', 'since', 'before', 'after', 'aaj', 'kal', 'hafte', 'hafta', 'mahine', 'mahina', 'saal', 'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december', '\\d{4}', 'last', 'pichle', 'pichli']);
const ME = WORD(['my', 'mine', 'meri', 'mere', 'mera']);
const URDU = WORD(['ki', 'ka', 'ke', 'hen', 'hain', 'hai', 'kitni', 'kitne', 'mujhe', 'meri', 'mere', 'dede', 'dedo', 'batao', 'kya', 'wali', 'wale']);

const LEAD_STATES = {
  open: WORD(['open', 'khuli', 'khuly', 'active', 'pending', 'running', 'chal rahi', 'baqi', 'baki', 'in progress']),
  won: WORD(['won', 'win', 'jeeti', 'jeet', 'closed', 'close', 'done', 'complete', 'completed', 'converted', 'hogai', 'ho gai', 'successful']),
  lost: WORD(['lost', 'haari', 'dead', 'rejected', 'cancel\\w*']),
};
const STAGES = ['new', 'contacted', 'qualified', 'meeting', 'proposal', 'negotiation', 'won', 'lost'];
const TASK_STATES = {
  open: WORD(['open', 'pending', 'baqi', 'baki', 'remaining', 'not done', 'unfinished']),
  overdue: WORD(['overdue', 'late', 'past due', 'der']),
  done: WORD(['done', 'completed', 'complete', 'finished', 'mukammal', 'hogaye', 'ho gaye']),
};

const fold = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');

// The person a question is about: a teammate named in it, or the asker for "my" / "meri".
// A full name beats a first name, and a first name shared by two people is not guessed at.
export function findPerson(question, people = [], meId = '') {
  const q = ` ${fold(question).replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  let best = null, bestLen = 0, clash = false;
  for (const p of people) {
    const full = fold(p.name).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    if (!full) continue;
    const first = full.split(' ')[0];
    for (const n of new Set([full, first])) {
      if (n.length < 3 || !q.includes(` ${n} `)) continue;
      if (n.length > bestLen) { best = p; bestLen = n.length; clash = false; }
      else if (n.length === bestLen && best && best.id !== p.id) clash = true;
    }
  }
  if (best && !clash) return best;
  if (best && clash) return { clash: true, name: best.name };
  if (ME.test(question)) return people.find((p) => p.id === meId) || (meId ? { id: meId, name: 'you' } : null);
  return null;
}

// Reads the question. Returns null when it is not a plain count or list, so the model takes it.
export function readQuestion(question, people = [], meId = '') {
  const q = String(question || '');
  if (q.length > 300 || WRITE.test(q) || WHEN.test(q)) return null;
  const topic = Object.keys(TOPICS).find((t) => TOPICS[t].test(q));
  if (!topic) return null;
  const sheet = SHEET.test(q);
  if (!sheet && !COUNT.test(q) && !SHOW.test(q)) return null;

  const person = findPerson(q, people, meId);
  let state = '';
  if (topic === 'leads') {
    state = STAGES.find((s) => s !== 'won' && s !== 'lost' && WORD([s]).test(q))
      || Object.keys(LEAD_STATES).find((s) => LEAD_STATES[s].test(q)) || '';
  } else {
    state = Object.keys(TASK_STATES).find((s) => TASK_STATES[s].test(q)) || '';
  }
  return { topic, person, state, sheet, urdu: URDU.test(q) };
}

const day = (d) => (d ? String(d).slice(0, 10) : '');
const num = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
const cell = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const toCsv = (head, rows) => [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');

// Totals per currency, so USD and PKR are never added together.
function sums(rows) {
  const by = new Map();
  for (const r of rows) {
    if (r.estimated_value === null || r.estimated_value === undefined || r.estimated_value === '') continue;
    const c = String(r.currency || 'USD').toUpperCase();
    by.set(c, (by.get(c) || 0) + Number(r.estimated_value));
  }
  return [...by].map(([c, v]) => `${c} ${num(v)}`).join(' + ');
}

const today = (tz = 'Asia/Karachi') => new Date().toLocaleDateString('en-CA', { timeZone: tz });

async function fetchRows(db, table, columns, tweak) {
  const { data, error } = await tweak(db.from(table).select(columns)).limit(MAX_ROWS);
  if (error) return { error: true, rows: [] };
  return { rows: data || [] };
}

// Runs what readQuestion found. Gives back the words to show and, when asked, a sheet to download.
export async function answer(db, ask, { people = [] } = {}) {
  const ur = ask.urdu;
  const names = new Map(people.map((p) => [p.id, p.name || '']));
  const who = ask.person && !ask.person.clash ? ask.person : null;
  if (ask.person?.clash) {
    return { text: ur ? `"${ask.person.name.split(' ')[0]}" naam ke ek se zyada log hain. Poora naam likh dein.` : `More than one person is called "${ask.person.name.split(' ')[0]}". Use the full name.` };
  }
  const whoName = who ? (who.name === 'you' ? (ur ? 'Aap' : 'You') : who.name) : '';

  if (ask.topic === 'leads') {
    const got = await fetchRows(db, 'leads',
      'id,company,contact_name,phone,email,status,priority,service,source,estimated_value,currency,assigned_to,next_follow_up,won_at,created_at',
      (qy) => { let x = qy.order('created_at', { ascending: false }); if (who) x = x.eq('assigned_to', who.id); return x; });
    if (got.error) return { text: ur ? 'Aap ke account se leads nahi parhi ja sakti.' : 'Your account cannot read leads.' };
    const all = got.rows;
    const isOpen = (l) => l.status !== 'won' && l.status !== 'lost';
    const pick = ask.state === 'open' ? all.filter(isOpen)
      : ask.state ? all.filter((l) => l.status === ask.state) : all;
    const open = all.filter(isOpen), won = all.filter((l) => l.status === 'won'), lost = all.filter((l) => l.status === 'lost');
    const label = ask.state || '';

    let text;
    const of = whoName ? (ur ? `${whoName} ki` : `${whoName === 'You' ? 'Your' : `${whoName}'s`}`) : (ur ? 'Workspace ki' : 'The workspace has');
    if (ur) {
      text = label
        ? `${of} ${label} sales: **${pick.length}**${sums(pick) ? ` (value ${sums(pick)})` : ''}.`
        : `${of} kul sales: **${all.length}**. Open ${open.length}, won ${won.length}, lost ${lost.length}.`;
    } else if (whoName) {
      text = label
        ? `${of} ${label} sales: **${pick.length}**${sums(pick) ? ` (value ${sums(pick)})` : ''}.`
        : `${of} sales: **${all.length}** in all. Open ${open.length}, won ${won.length}, lost ${lost.length}.`;
    } else {
      text = label
        ? `${of} **${pick.length}** ${label} sales${sums(pick) ? ` (value ${sums(pick)})` : ''}.`
        : `${of} **${all.length}** sales in all. Open ${open.length}, won ${won.length}, lost ${lost.length}.`;
    }
    if (!label && all.length) {
      const lines = [];
      if (sums(open)) lines.push(`- Open value: ${sums(open)}`);
      if (sums(won)) lines.push(`- Won value: ${sums(won)}`);
      if (lines.length) text += `\n${lines.join('\n')}`;
    }
    if (!who && all.length && !ask.sheet) {
      const per = new Map();
      for (const l of pick) { const k = names.get(l.assigned_to) || (ur ? 'Kisi ko nahi di' : 'Not assigned'); per.set(k, (per.get(k) || 0) + 1); }
      text += `\n${[...per].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => `- ${k}: ${v}`).join('\n')}`;
    }
    if (all.length >= MAX_ROWS) text += ur ? `\n(Sirf pehli ${MAX_ROWS} ginti hui hain.)` : `\n(Only the first ${MAX_ROWS} were counted.)`;
    if (!ask.sheet) return { text };
    if (!pick.length) return { text: text + (ur ? '\nSheet ke liye koi row nahi mili.' : '\nThere are no rows to put in a sheet.') };

    const head = ['Company', 'Contact', 'Phone', 'Email', 'Status', 'Priority', 'Service', 'Source', 'Value', 'Currency', 'Assigned to', 'Next follow up', 'Added'];
    const rows = pick.map((l) => [l.company, l.contact_name, l.phone, l.email, l.status, l.priority, l.service, l.source,
      l.estimated_value ?? '', l.currency, names.get(l.assigned_to) || '', day(l.next_follow_up), day(l.created_at)]);
    const name = ['sales', whoName && whoName !== 'You' && whoName !== 'Aap' ? whoName : (who ? 'mine' : ''), label, today()].filter(Boolean).join('-')
      .toLowerCase().replace(/[^a-z0-9-]+/g, '-');
    text += ur ? `\nSheet tayyar hai (${rows.length} rows). Neeche se download karein.` : `\nThe sheet is ready (${rows.length} rows). Download it below.`;
    return { text, sheet: { name: `${name}.csv`, csv: toCsv(head, rows), rows: rows.length } };
  }

  // tasks
  const got = await fetchRows(db, 'tasks', 'id,title,status,priority,assigned_to,due_date,completed_at,created_at',
    (qy) => { let x = qy.order('due_date', { ascending: true, nullsFirst: false }); if (who) x = x.eq('assigned_to', who.id); return x; });
  if (got.error) return { text: ur ? 'Aap ke account se tasks nahi parhe ja sakte.' : 'Your account cannot read tasks.' };
  const all = got.rows, now = today();
  const isOpen = (t) => t.status !== 'completed';
  const open = all.filter(isOpen), late = open.filter((t) => t.due_date && day(t.due_date) < now), done = all.filter((t) => !isOpen(t));
  const pick = ask.state === 'open' ? open : ask.state === 'overdue' ? late : ask.state === 'done' ? done : all;
  const of = whoName ? (ur ? `${whoName} ke` : `${whoName === 'You' ? 'Your' : `${whoName}'s`}`) : (ur ? 'Workspace ke' : 'Workspace');
  let text = ask.state
    ? (ur ? `${of} ${ask.state} tasks: **${pick.length}**.` : `${of} ${ask.state} tasks: **${pick.length}**.`)
    : (ur ? `${of} kul tasks: **${all.length}**. Baqi ${open.length}, late ${late.length}, mukammal ${done.length}.`
      : `${of} tasks: **${all.length}** in all. Open ${open.length}, overdue ${late.length}, done ${done.length}.`);
  if (!ask.sheet) return { text };
  if (!pick.length) return { text: text + (ur ? '\nSheet ke liye koi row nahi mili.' : '\nThere are no rows to put in a sheet.') };
  const head = ['Task', 'Status', 'Priority', 'Assigned to', 'Due', 'Completed', 'Added'];
  const rows = pick.map((t) => [t.title, t.status, t.priority, names.get(t.assigned_to) || '', day(t.due_date), day(t.completed_at), day(t.created_at)]);
  const name = ['tasks', whoName && whoName !== 'You' && whoName !== 'Aap' ? whoName : (who ? 'mine' : ''), ask.state, now].filter(Boolean).join('-')
    .toLowerCase().replace(/[^a-z0-9-]+/g, '-');
  text += ur ? `\nSheet tayyar hai (${rows.length} rows). Neeche se download karein.` : `\nThe sheet is ready (${rows.length} rows). Download it below.`;
  return { text, sheet: { name: `${name}.csv`, csv: toCsv(head, rows), rows: rows.length } };
}

// The team as this person may see it, for matching names in a question.
export async function teamList(db) {
  if (!db) return [];
  try {
    const { data, error } = await db.from('profiles').select('id,name,account_type,status,department,title').eq('status', 'active').limit(500);
    return error ? [] : (data || []);
  } catch { return []; }
}
