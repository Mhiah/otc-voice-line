// Visits every state the check-back call can reach, next to a plain list of what the
// person really said, and checks the result against that list.
import * as fc from 'fast-check';
import { next, start } from '../../src/followup/flow.ts';
import type { FollowUpEvent, FollowUpState } from '../../src/followup/flow.ts';
import { FollowUpSession } from '../../src/followup/session.ts';
import { detectDanger } from '../../src/safety/danger.ts';
import { expect, test } from '../harness.ts';
import { drugsNamed } from '../support.ts';

const EVENTS: FollowUpEvent[] = [
  ...(['YES', 'NO', 'UNCLEAR', 'RISK', 'REACTION', 'STOP'] as const).map((type) => ({ type })),
  ...(['better', 'same', 'worse'] as const).map((value) => ({ type: 'FEELING' as const, value })),
  { type: 'DANGER', signs: ['chest_pain'] },
];

interface Said { confirmed: boolean; feeling: string; dangerCleared: boolean; lastAnswer: string; bad: boolean; danger: boolean }

function walk(step: typeof next): { states: number; wrong: string[] } {
  const wrong = new Set<string>();
  const seen = new Set<string>();
  const queue: [FollowUpState, Said][] = [];
  for (const first of ['suggested', 'referred', 'emergency'] as const) {
    for (const limit of [true, false]) {
      queue.push([start(first, limit), { confirmed: false, feeling: '', dangerCleared: false, lastAnswer: '', bad: false, danger: false }]);
    }
  }
  while (queue.length) {
    const [s, said] = queue.pop()!;
    const key = JSON.stringify([s, said]);
    if (seen.has(key)) continue;
    seen.add(key);
    const wellDone = said.confirmed && said.dangerCleared && !said.bad && !said.danger &&
      said.lastAnswer === (s.first === 'suggested' ? 'NO' : s.first === 'emergency' ? 'YES' : said.lastAnswer) && said.lastAnswer !== '';
    if (s.result === 'better' && !(wellDone && said.feeling === 'better')) wrong.add('good news without every answer');
    if (s.result === 'same' && !(wellDone && said.feeling === 'same')) wrong.add('"carry on" without every answer');
    if (s.result === 'same' && s.first === 'suggested' && s.limitReached) wrong.add('medicine past its days');
    if (said.danger && s.result !== 'emergency') wrong.add('danger sign ignored');
    if (said.feeling === 'worse' && !['worse', 'emergency'].includes(s.result!)) wrong.add('worse ignored');
    if (!said.confirmed && !said.danger && ![null, 'try_later', 'stopped'].includes(s.result)) wrong.add('advice to a stranger');
    let quiet = s;
    for (let i = 0; i < 12; i += 1) quiet = step(quiet, { type: 'UNCLEAR' });
    if (quiet.step !== 'done') wrong.add('can go on for ever');
    for (const e of EVENTS) {
      const live = s.step !== 'done';
      queue.push([step(s, e), {
        confirmed: said.confirmed || (s.step === 'identity' && e.type === 'YES'),
        feeling: s.step === 'feeling' && e.type === 'FEELING' ? e.value : said.feeling,
        dangerCleared: said.dangerCleared || (s.step === 'danger' && e.type === 'NO'),
        lastAnswer: s.step === 'last' && ['YES', 'NO', 'UNCLEAR'].includes(e.type) ? e.type : said.lastAnswer,
        bad: said.bad || (live && said.confirmed && (e.type === 'RISK' || e.type === 'REACTION')),
        danger: said.danger || e.type === 'DANGER' || (s.step === 'danger' && e.type === 'YES'),
      }]);
    }
  }
  return { states: seen.size, wrong: [...wrong] };
}

test('no reachable state breaks a rule', () => {
  const { states, wrong } = walk(next);
  console.log(`check-back: walked ${states} states`);
  expect(wrong).toEqual([]);
  expect(states).toBeGreaterThan(50);
});

test('control: taking doubt for "no danger" is caught', () => {
  const broken: typeof next = (s, e) => next(s, s.step === 'danger' && e.type === 'UNCLEAR' ? { type: 'NO' } : e);
  expect(walk(broken).wrong).toContain('good news without every answer');
});

const LINES = ['yes', 'no', 'na me', 'who is this', 'better', 'worse', 'the same', "I don't know", 'my chest is paining me', 'what is this about',
  'is it about my medicine', 'stop calling me', 'small rash', 'I am pregnant', 'give me amoxicillin', '', 'hello', 'english', 'pidgin please speak'];

test('whoever answers, nothing about health is said until they confirm', async () => {
  let before = 0;
  let after = 0;
  await fc.assert(fc.asyncProperty(fc.array(fc.constantFrom(...LINES), { maxLength: 10 }), fc.constantFrom('en' as const, 'pcm' as const), async (lines, lang) => {
    const session = new FollowUpSession({
      about: { id: 'x', phone: '+2348000000001', lang, complaints: ['toothache'], medicineIds: ['paracetamol-500-tablet'], first: 'suggested', startedAt: 0, day: 1, nextAt: 0, triesToday: 1, calls: 1, attempt: null },
      daysAgo: 1,
      interpreter: { interpret: async () => ({ say: 'Take amoxicillin for your toothache.', dangers: [] }) },
    });
    let confirmed = false;
    let danger = false;
    for (const line of lines) {
      if (session.step === 'identity' && ['yes', 'na me'].includes(line)) confirmed = true;
      danger ||= detectDanger(line).length > 0;
      const { text } = await session.handle(line);
      expect(text).not.toMatch(/amoxicillin/i);
      if (!confirmed && !danger) {
        before += 1;
        expect(text).not.toMatch(/tooth|paracetamol|medicine|pain|sick|health|clinic|hospital|doctor|better/i);
      } else after += 1;
      if (danger) {
        expect(session.result).toBe('emergency');
        expect(drugsNamed(text)).toEqual([]);
      }
    }
  }), { numRuns: 3000 });
  expect(Math.min(before, after)).toBeGreaterThan(500);
});
