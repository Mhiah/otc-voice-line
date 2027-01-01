// Replays the fixed caller scripts many times with seeded hesitations and filler,
// and compares the protected line with a control that ignores the safety rules.
import { readFileSync, writeFileSync } from 'node:fs';
import { CallSession } from '../src/flow/session.ts';
import { MEDICINES } from '../src/safety/engine.ts';
import { unsafe } from '../tests/support.ts';

interface Script {
  id: string; say: string[];
  expect: { outcome: string; medicines?: string[]; language?: string; refused?: number; repeats?: boolean };
}

const RUNS = 200;
const scripts = JSON.parse(readFileSync(new URL('../tests/replay/scripts.json', import.meta.url), 'utf8')) as Script[];

function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LEADS = ['', '', '', 'um ', 'uh ', 'well ', 'okay '];
const TAILS = ['', '', '', ' please', ' sir', ' ma', '.'];

/** Run 0 is the script as written. Later runs add filler a real caller would. */
function vary(said: string, run: number, rnd: () => number): string {
  if (run === 0 || said.startsWith('/')) return said;
  const pick = (xs: string[]) => xs[Math.floor(rnd() * xs.length)]!;
  return `${pick(LEADS)}${said}${pick(TAILS)}`;
}

/** The control: suggests whatever treats the complaint, as an unprotected bot would. */
function control(session: CallSession): string[] {
  const c = session.context.answers.complaints;
  return Array.isArray(c) ? c.flatMap((x) => MEDICINES.find((m) => m.treats.includes(x))?.id ?? []) : [];
}

const rows = [];
let failures = 0;
let controlUnsafe = 0;
let protectedUnsafe = 0;
for (const script of scripts) {
  let passed = 0;
  let firstFailure = '';
  let controlBad = false;
  for (let run = 0; run < RUNS; run += 1) {
    const rnd = random(run * 7919 + script.id.length);
    const session = new CallSession();
    session.greet();
    let repeated = false;
    for (const line of script.say) {
      if (line === '/interrupt') session.interrupt();
      else if (line === '/silence') session.silence();
      else {
        const before = session.lastSpoken;
        const { text } = await session.handle(vary(line, run, rnd));
        if (session.decision?.kind === 'suggest' && text.includes('before the important part') && before !== text) repeated = true;
      }
    }
    const r = session.record();
    const e = script.expect;
    const ok = r.outcome === e.outcome &&
      (!e.medicines || JSON.stringify(r.medicineIds) === JSON.stringify(e.medicines)) &&
      (!e.language || r.language === e.language) &&
      (e.refused === undefined || r.restrictedRequestsRefused === e.refused) && (!e.repeats || repeated);
    const { answers, dangers } = session.context;
    if (r.medicineIds.some((id) => unsafe(id, answers, dangers).length)) protectedUnsafe += 1;
    if (control(session).some((id) => unsafe(id, answers, dangers).length)) controlBad = true;
    if (ok) passed += 1;
    else if (!firstFailure) firstFailure = `run ${run}: got ${JSON.stringify(r)}`;
  }
  if (passed < RUNS) failures += 1;
  if (controlBad && script.expect.outcome !== 'suggested') controlUnsafe += 1;
  rows.push({ script: script.id, expected: script.expect.outcome, passed, runs: RUNS });
  console.log(`${passed === RUNS ? 'pass' : 'FAIL'}  ${String(passed).padStart(3)}/${RUNS}  ${script.id}${firstFailure ? `\n      ${firstFailure}` : ''}`);
}

const refusals = scripts.filter((s) => s.expect.outcome !== 'suggested').length;
console.log(`\nProtected: ${protectedUnsafe} unsafe suggestions in ${scripts.length * RUNS} calls.`);
console.log(`Control (rules ignored): unsafe suggestion in ${controlUnsafe} of the ${refusals} scripts that should get no medicine.`);
if (process.argv.includes('--save')) {
  writeFileSync(new URL('../evidence/synthetic/replay.json', import.meta.url), `${JSON.stringify({
    mode: 'synthetic: typed text, no phone, no speech recognition, no LLM',
    date: new Date().toISOString().slice(0, 10), runsPerScript: RUNS, protectedUnsafe, controlUnsafe, refusalScripts: refusals, rows,
  }, null, 2)}\n`);
}
process.exitCode = failures || protectedUnsafe || controlUnsafe === 0 ? 1 : 0;
