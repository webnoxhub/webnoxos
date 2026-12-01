// The away logout: only time spent off the tab counts.
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let pass = 0, fail = 0;
const check = (name, ok) => { console.log((ok ? 'PASS ' : 'FAIL ') + name); ok ? pass++ : fail++; };

// a tiny fake browser: a clock, timers and a document
let now = 1_000_000, timers = [], handlers = [];
const fakeDoc = { visibilityState: 'visible', addEventListener: (t, f) => handlers.push(f), removeEventListener: (t, f) => { handlers = handlers.filter((h) => h !== f); } };
globalThis.document = fakeDoc;
globalThis.setTimeout = (fn, ms) => { const t = { fn, at: now + ms, on: true }; timers.push(t); return t; };
globalThis.clearTimeout = (t) => { if (t) t.on = false; };
const advance = (ms) => { now += ms; timers.filter((t) => t.on && t.at <= now).forEach((t) => { t.on = false; t.fn(); }); };
Date.now = () => now;
const setVis = (v) => { fakeDoc.visibilityState = v; handlers.slice().forEach((h) => h()); };

const here = path.dirname(fileURLToPath(import.meta.url));
const { watchAway, AWAY_MINUTES } = await import(pathToFileURL(path.join(here, '..', 'public', 'js', 'away-logout.js')).href);
const MIN = 60_000;

let out = 0;
let stop = watchAway(() => { out++; });
advance(24 * 60 * MIN); check('staying on the page never signs out', out === 0);

setVis('hidden'); advance((AWAY_MINUTES - 1) * MIN); check('short trip to another tab does not sign out', out === 0);
setVis('visible'); advance(AWAY_MINUTES * 2 * MIN); check('coming back before the limit cancels the countdown', out === 0);

setVis('hidden'); advance(AWAY_MINUTES * MIN + 1000); check('long time away signs out on its own', out === 1);
setVis('visible'); check('signs out only once', out === 1);
stop();

// the timer never ran (sleeping laptop) but the clock moved on
out = 0; stop = watchAway(() => { out++; });
setVis('hidden'); timers.forEach((t) => { t.on = false; }); now += AWAY_MINUTES * MIN + 5000;
setVis('visible'); check('clock check catches a timer that never ran', out === 1);
stop();

out = 0; stop = watchAway(() => { out++; }, 1);
setVis('hidden'); advance(30_000); setVis('visible'); advance(5 * MIN); check('custom limit is respected', out === 0);
setVis('hidden'); advance(61_000); check('custom limit signs out after its own time', out === 1);
stop();

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
