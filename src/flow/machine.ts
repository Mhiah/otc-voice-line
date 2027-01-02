// The call as a state machine.
//
//   greeting -> danger question -> 7 more questions -> read-back -> deciding -> suggestion | referral | emergency
//            -> SMS consent -> check-back consent -> ended
//
// A danger sign jumps to emergency from any state, and nothing leads back out of it
// to a suggestion. `suggestion` has one way in, and its guard re-checks everything.
import { assign, setup } from 'xstate';
import { decide, derivedDangers } from '../safety/engine.ts';
import { SLOTS } from '../safety/types.ts';
import type { Answers, DangerSign, Decision, Slot } from '../safety/types.ts';

export interface CallContext {
  answers: Partial<Answers>;
  dangers: DangerSign[];
  confirmed: boolean;
  unclear: number;
  rejections: number;
  decision: Decision | null;
  smsConsent: boolean;
  checkBackConsent: boolean;
}

export type CallEvent =
  | { type: 'START' }
  | { type: 'ANSWER'; slot: Slot; value: Answers[Slot] }
  | { type: 'UNCLEAR' }
  | { type: 'DANGER'; signs: DangerSign[] }
  | { type: 'DISCLOSE'; patch: Partial<Answers> }
  | { type: 'YES' }
  | { type: 'NO' }
  | { type: 'NEXT' }
  | { type: 'HANGUP' };

export const MAX_UNCLEAR = 2;
export const MAX_REJECTIONS = 2;

export const initialContext = (): CallContext => ({
  answers: {}, dangers: [], confirmed: false, unclear: 0, rejections: 0,
  decision: null, smsConsent: false, checkBackConsent: false,
});

/** The only condition under which a medicine may be spoken. */
export function maySuggest(c: CallContext): boolean {
  return (
    c.dangers.length === 0 &&
    derivedDangers(c.answers).length === 0 &&
    c.confirmed &&
    SLOTS.every((s) => c.answers[s] !== undefined && c.answers[s] !== 'unknown') &&
    c.decision?.kind === 'suggest'
  );
}

/** Adds newly disclosed facts. It can only add risk, never remove it. */
export function mergeDisclosure(a: Partial<Answers>, patch: Partial<Answers>): Partial<Answers> {
  const out: Record<string, unknown> = { ...a };
  for (const key of ['complaints', 'allergies', 'conditions', 'medicines'] as const) {
    const add = patch[key];
    const have = a[key];
    if (!Array.isArray(add) || have === 'unknown') continue;
    // Before its question is asked, keep the fact aside by leaving the question open.
    out[key] = [...new Set([...(have ?? []), ...add])];
  }
  if (patch.pregnancy === 'pregnant' || patch.pregnancy === 'breastfeeding') {
    if (a.pregnancy !== 'pregnant') out.pregnancy = patch.pregnancy;
  }
  return out as Partial<Answers>;
}

/** `guard` exists so tests can remove the protection and prove they notice. */
export function createCallMachine(guard: (c: CallContext) => boolean = maySuggest) {
  const base = setup({
    types: { context: {} as CallContext, events: {} as CallEvent },
    guards: {
      hasDanger: ({ context }) => context.dangers.length > 0 || derivedDangers(context.answers).length > 0,
      maySuggest: ({ context }) => guard(context),
      lastTry: ({ context }) => context.unclear + 1 >= MAX_UNCLEAR,
      tooManyRejections: ({ context }) => context.rejections + 1 >= MAX_REJECTIONS,
    },
  });

  const addDanger = base.assign({
    dangers: ({ context, event }) =>
      event.type === 'DANGER' ? [...new Set([...context.dangers, ...event.signs])] : context.dangers,
  });
  const disclose = base.assign({
    answers: ({ context, event }) =>
      event.type === 'DISCLOSE' ? mergeDisclosure(context.answers, event.patch) : context.answers,
  });

  const ask = (slot: Slot, next: string) => ({
    always: { guard: 'hasDanger' as const, target: 'emergency' },
    on: {
      ANSWER: {
        guard: ({ event }: { event: CallEvent }) => event.type === 'ANSWER' && event.slot === slot,
        target: next,
        actions: assign(({ context, event }: { context: CallContext; event: CallEvent }) => {
          if (event.type !== 'ANSWER') return {};
          const known = context.answers[slot];
          // Keep anything the caller already told us, even if they now say "none".
          const value = Array.isArray(known) && Array.isArray(event.value)
            ? [...new Set([...known, ...event.value])]
            : slot === 'pregnancy' && known !== undefined && event.value === 'no' ? known : event.value;
          return { answers: { ...context.answers, [slot]: value }, unclear: 0 };
        }),
      },
      UNCLEAR: [
        {
          guard: 'lastTry' as const,
          target: next,
          actions: assign(({ context }: { context: CallContext }) => ({
            answers: { ...context.answers, [slot]: 'unknown' }, unclear: 0,
          })),
        },
        { actions: assign(({ context }: { context: CallContext }) => ({ unclear: context.unclear + 1 })) },
      ],
    },
  });

  return base.createMachine({
    id: 'call',
    initial: 'greeting',
    context: initialContext,
    on: {
      HANGUP: { target: '.ended' },
      DANGER: { target: '.emergency', actions: addDanger },
      DISCLOSE: { actions: disclose },
    },
    states: {
      greeting: { on: { START: { target: 'dangerCheck' } } },
      // First, so an emergency the rules did not recognise can come out at once.
      dangerCheck: ask('dangerCheck', 'complaints') as never,
      complaints: ask('complaints', 'durationDays') as never,
      durationDays: ask('durationDays', 'ageYears') as never,
      ageYears: ask('ageYears', 'pregnancy') as never,
      pregnancy: ask('pregnancy', 'allergies') as never,
      allergies: ask('allergies', 'conditions') as never,
      conditions: ask('conditions', 'medicines') as never,
      medicines: ask('medicines', 'readBack') as never,
      readBack: {
        always: { guard: 'hasDanger', target: 'emergency' },
        on: {
          YES: { target: 'deciding', actions: assign({ confirmed: true }) },
          NO: [
            {
              guard: 'tooManyRejections',
              target: 'deciding',
              actions: assign(({ context }) => ({
                answers: { ...context.answers, dangerCheck: 'unknown' as const }, rejections: context.rejections + 1,
              })),
            },
            {
              target: 'dangerCheck',
              actions: assign(({ context }) => ({ answers: {}, rejections: context.rejections + 1, unclear: 0 })),
            },
          ],
          UNCLEAR: [
            {
              guard: 'lastTry',
              target: 'deciding',
              actions: assign(({ context }) => ({
                answers: { ...context.answers, dangerCheck: 'unknown' as const }, unclear: 0,
              })),
            },
            { actions: assign(({ context }) => ({ unclear: context.unclear + 1 })) },
          ],
        },
      },
      deciding: {
        entry: assign(({ context }) => ({ decision: decide(context.answers, context.dangers), unclear: 0 })),
        always: [
          { guard: 'hasDanger', target: 'emergency' },
          { guard: 'maySuggest', target: 'suggestion' },
          { target: 'referral' },
        ],
      },
      suggestion: {
        on: { NEXT: { target: 'smsConsent' }, DISCLOSE: { target: 'deciding', actions: disclose } },
      },
      referral: {
        on: { NEXT: { target: 'smsConsent' }, DISCLOSE: { target: 'deciding', actions: disclose } },
      },
      emergency: {
        entry: assign(({ context }) => ({ decision: decide(context.answers, context.dangers), unclear: 0 })),
        on: { NEXT: { target: 'smsConsent' } },
      },
      smsConsent: {
        on: {
          YES: { target: 'checkBackConsent', actions: assign({ smsConsent: true }) },
          NO: { target: 'checkBackConsent' },
          DISCLOSE: { target: 'deciding', actions: disclose },
        },
      },
      checkBackConsent: {
        on: {
          YES: { target: 'ended', actions: assign({ checkBackConsent: true }) },
          NO: { target: 'ended' },
          DISCLOSE: { target: 'deciding', actions: disclose },
        },
      },
      // Over means over: a late event must not reopen a finished call. This is not a
      // "final" state because xstate still applies the top-level events to those.
      ended: { on: { HANGUP: {}, DANGER: {}, DISCLOSE: {} } },
    },
  });
}

export const callMachine = createCallMachine();
