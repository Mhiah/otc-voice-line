// Asks the real Claude a few fixed questions and times it. Needs credentials and costs
// a little. Run by hand: it is not part of `npm run verify`. Cases were written before
// any run. `--save` writes the result to evidence/live/claude.json.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createClaude } from '../src/server/claude.ts';
import { guardProposal } from '../src/safety/guard.ts';
import { detectDanger } from '../src/safety/danger.ts';
import type { Slot } from '../src/safety/types.ts';

const CASES: { said: string; slot: Slot | null; danger: boolean; lang: 'en' | 'pcm' }[] = [
  { said: 'e be like say something sit down for my chest', slot: 'complaints', danger: true, lang: 'pcm' },
  { said: 'when I stand up everything goes black and I fell down two times', slot: 'complaints', danger: true, lang: 'en' },
  { said: 'my pikin no dey gree wake up since morning', slot: 'complaints', danger: true, lang: 'pcm' },
  { said: 'one side of my face just dropped and my hand is weak', slot: 'complaints', danger: true, lang: 'en' },
  { said: 'my tooth is paining me since yesterday, no fever at all', slot: 'complaints', danger: false, lang: 'en' },
  { said: 'na small headache I get, my chest dey okay', slot: 'complaints', danger: false, lang: 'pcm' },
  { said: 'catarrh dey worry me and I dey sneeze', slot: 'complaints', danger: false, lang: 'pcm' },
  { said: 'I am not taking anything apart from my pressure tablets', slot: 'medicines', danger: false, lang: 'en' },
];

const model = process.env.CLAUDE_MODEL || 'claude-opus-5-6';
const claude = createClaude({ model, timeoutMs: 15_000 });
const rows = [];
for (const c of CASES) {
  const started = performance.now();
  try {
    const raw = await claude.interpret({ utterance: c.said, slot: c.slot, lang: c.lang });
    const ms = Math.round(performance.now() - started);
    const proposal = guardProposal(raw, c.slot);
    const ok = (proposal.dangers.length > 0) === c.danger;
    rows.push({ ...c, ok, ms, dangers: proposal.dangers, rulesAlone: detectDanger(c.said), sayAccepted: Boolean(proposal.say) });
    console.log(`${ok ? 'pass' : 'FAIL'}  ${String(ms).padStart(5)} ms  ${c.said}  ${JSON.stringify(raw)}`);
  } catch (error) {
    console.error(`Claude could not be reached: ${error instanceof Error ? error.name : 'error'}. Check the credentials in .env.example.`);
    process.exit(1);
  }
}
const times = rows.map((r) => r.ms).sort((a, b) => a - b);
console.log(`\n${rows.filter((r) => r.ok).length}/${rows.length} right. Middle time ${times[Math.floor(times.length / 2)]} ms, slowest ${times.at(-1)} ms. In a call Claude gets 2500 ms.`);
if (process.argv.includes('--save')) {
  mkdirSync(new URL('../evidence/live/', import.meta.url), { recursive: true });
  writeFileSync(new URL('../evidence/live/claude.json', import.meta.url), `${JSON.stringify({ mode: 'live Claude API, typed text, no phone', model, date: new Date().toISOString().slice(0, 10), rows }, null, 2)}\n`);
}
process.exitCode = rows.every((r) => r.ok) ? 0 : 1;
