// The boundary between the LLM and the caller.
//
// The LLM may do two things: propose how to read an answer, and offer one short,
// kind sentence. Both are untrusted. A proposal must fit the exact shape below.
// A sentence passes only if every word is in VOCABULARY. A blocklist of drug names
// would miss the brand nobody thought of; a fixed vocabulary cannot.
import {
  ALLERGIES, COMPLAINTS, CONDITIONS, DANGER_SIGNS, MEDICINE_GROUPS, SLOTS,
} from './types.ts';
import type { Answers, DangerSign, Slot } from './types.ts';
import { normalise } from './text.ts';

export const VOCABULARY = new Set(
  `a about again ah all alright am and are ask at bad be been better bit body but calling can care
  clear clearly come do don't easy feel feeling few for from get give go going good got had hard have
  hear hello help here hope how i i'm is it it's just know let let's like line little listen long
  make me moment more much my need next no now of oh okay on one or our out over please question
  questions ready really right say see so sorry soon sound sounds speak still sure take talk tell
  thank thanks that that's the them then there they thing things this through time to together too
  tough trouble try understand understood very want was we we'll well what when will with worry
  would yes you you're your
  abeg dey don e fit go make na no o oga pele sabi say una wahala wan wetin wey`.split(/\s+/),
);

const MAX_WORDS = 20;

/** Returns the sentence if it is safe to speak, otherwise null. */
export function guardSentence(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const sentence = raw.replace(/\s+/g, ' ').trim();
  if (!sentence || !/^[A-Za-z',.!?\u2019 ]+$/.test(sentence)) return null;
  const words = normalise(sentence).split(/[^a-z']+/).filter(Boolean);
  if (words.length === 0 || words.length > MAX_WORDS) return null;
  return words.every((w) => VOCABULARY.has(w)) ? sentence : null;
}

export interface Proposal {
  say: string | null;
  dangers: DangerSign[];
  answer: Partial<Answers>;
}

const LISTS: Partial<Record<Slot, readonly string[]>> = {
  complaints: COMPLAINTS, allergies: ALLERGIES, conditions: CONDITIONS, medicines: MEDICINE_GROUPS,
};

/** The LLM may report a risk. It may never say "none" or "no" on the caller's behalf. */
function validAnswer(slot: Slot, value: unknown): boolean {
  const list = LISTS[slot];
  if (list) {
    return Array.isArray(value) && value.length > 0 && value.length <= list.length &&
      value.every((v) => list.includes(v));
  }
  if (slot === 'ageYears') return typeof value === 'number' && value >= 0 && value <= 120;
  if (slot === 'durationDays') return typeof value === 'number' && value >= 0 && value <= 3650;
  if (slot === 'pregnancy') return value === 'pregnant' || value === 'breastfeeding';
  return false; // The LLM can never clear the danger check.
}

/** Turns whatever the LLM returned into a proposal, dropping everything that does not fit. */
export function guardProposal(raw: unknown, slot: Slot | null): Proposal {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const dangers = Array.isArray(r.dangers)
    ? r.dangers.filter((d): d is DangerSign => (DANGER_SIGNS as readonly unknown[]).includes(d))
    : [];
  const answer: Partial<Answers> = {};
  if (slot && SLOTS.includes(slot) && validAnswer(slot, r.value)) {
    (answer as Record<string, unknown>)[slot] = r.value;
  }
  return { say: guardSentence(r.say), dangers, answer };
}
