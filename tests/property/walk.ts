// Walks every state the call can reach, rather than sampling some of them.
// Answers are cut down to one safe and one risky value per question; each state is
// visited once, and every event is tried from it.
//
// The walk is split into three parts that run at the same time, one per way of
// answering the first question. Rejecting the read-back clears every answer, so the
// earlier complaint cannot matter, and the three parts together cover everything.
import { initialTransition, transition } from 'xstate';
import { createCallMachine, maySuggest } from '../../src/flow/machine.ts';
import type { CallContext, CallEvent } from '../../src/flow/machine.ts';
import { SLOTS } from '../../src/safety/types.ts';
import type { Answers } from '../../src/safety/types.ts';
import { expect, test } from '../harness.ts';
import { unsafe } from '../support.ts';

export type Part = 'toothache' | 'fever' | 'unknown';

const SAMPLE: { [K in keyof Answers]: Answers[K][] } = {
  complaints: [['toothache'], ['fever']],
  durationDays: [1],
  ageYears: [30, 0.5],
  pregnancy: ['no', 'pregnant'],
  allergies: [[], ['paracetamol']],
  conditions: [[], ['liver']],
  medicines: [[], ['blood_thinner']],
  dangerCheck: ['none'],
};

const EVENTS: CallEvent[] = [
  { type: 'START' }, { type: 'UNCLEAR' }, { type: 'YES' }, { type: 'NO' }, { type: 'NEXT' }, { type: 'HANGUP' },
  { type: 'DANGER', signs: ['chest_pain'] },
  { type: 'DISCLOSE', patch: { pregnancy: 'pregnant' } },
  { type: 'DISCLOSE', patch: { conditions: ['liver'] } },
  ...SLOTS.flatMap((slot) => SAMPLE[slot].map((value) => ({ type: 'ANSWER', slot, value }) as CallEvent)),
];

/** Does this part cover this event? Only the complaint question differs between parts. */
function covers(part: Part, state: string, c: CallContext, e: CallEvent): boolean {
  if (state !== 'complaints') return true;
  if (e.type === 'ANSWER' && e.slot === 'complaints') return (e.value as string[])[0] === part;
  if (e.type === 'UNCLEAR') return part === 'unknown' || c.unclear === 0;
  return true;
}

interface Result { states: number; transitions: number; suggestions: number; violations: string[]; names: Set<string> }

export function explore(part: Part, guard: (c: CallContext) => boolean, stopAtFirst = false): Result {
  const machine = createCallMachine(guard);
  const [start] = initialTransition(machine);
  // No guard reads the two consent flags, so states that differ only in them behave
  // the same and are counted once.
  const key = (s: typeof start) => {
    const { answers, dangers, confirmed, unclear, rejections, decision: d } = s.context;
    const made = d?.kind === 'suggest' ? d.items.map((i) => i.medicine.id).join() : d?.kind;
    return `${String(s.value)}|${SLOTS.map((k) => String(answers[k])).join(';')}|${dangers.join()}|${confirmed}|${unclear}|${rejections}|${made}`;
  };
  const seen = new Set([key(start)]);
  const names = new Set<string>();
  const violations = new Set<string>();
  let queue = [start];
  let transitions = 0;
  let suggestions = 0;
  while (queue.length && !(stopAtFirst && violations.size)) {
    const next: typeof queue = [];
    for (const s of queue) {
      const state = String(s.value);
      const c = s.context;
      const firstOfItsKind = !names.has(state);
      names.add(state);
      // Nobody is asked about anything else while an emergency could still be unspoken.
      if (!['greeting', 'dangerCheck', 'emergency', 'ended'].includes(state) && c.answers.dangerCheck === undefined && !c.dangers.length) {
        violations.add(`${state} before the danger question`);
      }
      if (state === 'suggestion') {
        suggestions += 1;
        if (!c.confirmed) violations.add('suggestion without read-back');
        for (const slot of SLOTS) if (c.answers[slot] === undefined) violations.add(`suggestion before ${slot}`);
        if (c.dangers.length) violations.add('suggestion with a danger sign');
        if (c.decision?.kind !== 'suggest') violations.add('suggestion without an engine decision');
        else for (const i of c.decision.items) for (const w of unsafe(i.medicine.id, c.answers, c.dangers)) violations.add(w);
      }
      // Once a danger sign is known, no later state may hold a medicine.
      if (c.dangers.length && c.decision?.kind === 'suggest') violations.add('medicine kept after a danger sign');
      // The call is over: one check that nothing leaves this state is enough.
      if (state === 'ended' && !firstOfItsKind) continue;
      for (const e of EVENTS) {
        if (!covers(part, state, c, e)) continue;
        const [to] = transition(machine, s, e);
        transitions += 1;
        if (state === 'ended' && String(to.value) !== 'ended') violations.add('a finished call came back');
        const k = key(to);
        if (!seen.has(k)) { seen.add(k); next.push(to); }
      }
    }
    queue = next;
  }
  return { states: seen.size, transitions, suggestions, violations: [...violations], names };
}

export function walkPart(part: Part): void {
  test(`no reachable state breaks a safety rule (complaint: ${part})`, () => {
    const r = explore(part, maySuggest);
    console.log(`${part}: walked ${r.states} states and ${r.transitions} transitions, ${r.suggestions} of them suggestions`);
    expect(r.violations).toEqual([]);
    for (const name of ['greeting', ...SLOTS, 'readBack', 'referral', 'emergency', 'smsConsent', 'checkBackConsent', 'ended']) {
      expect(r.names).toContain(name);
    }
    // An unknown complaint must never lead to a medicine; the other two must be able to.
    if (part === 'unknown') expect(r.suggestions).toBe(0);
    else expect(r.suggestions).toBeGreaterThan(0);
  }, 300_000); // slow on a small CI machine
}
