import * as fc from 'fast-check';
import { expect, test } from '../harness.ts';
import { decisionSpeech } from '../../src/flow/script.ts';
import { decide, derivedDangers } from '../../src/safety/engine.ts';
import { ALLERGIES, COMPLAINTS, CONDITIONS, DANGER_SIGNS, MEDICINE_GROUPS, SLOTS } from '../../src/safety/types.ts';
import type { Answers } from '../../src/safety/types.ts';
import { HAND_LIMITS, unsafe } from '../support.ts';

const RUNS = 20_000;
// Short lists most of the time, so plenty of cases do reach a suggestion.
const some = <T>(xs: readonly T[], min = 0) =>
  fc.oneof({ weight: 5, arbitrary: fc.uniqueArray(fc.constantFrom(...xs), { minLength: min, maxLength: min + 1 }) },
    { weight: 1, arbitrary: fc.uniqueArray(fc.constantFrom(...xs), { minLength: min, maxLength: 4 }) });
const orUnknown = <T>(a: fc.Arbitrary<T>) =>
  fc.oneof({ weight: 19, arbitrary: a }, { weight: 1, arbitrary: fc.constant('unknown' as const) });

const anyone: fc.Arbitrary<Answers> = fc.record({
  complaints: orUnknown(some(COMPLAINTS, 1)),
  durationDays: orUnknown(fc.oneof(fc.integer({ min: 0, max: 4 }), fc.integer({ min: 0, max: 60 }))),
  ageYears: orUnknown(fc.oneof(fc.integer({ min: 0, max: 120 }), fc.double({ min: 0, max: 17, noNaN: true }))),
  pregnancy: fc.constantFrom('no', 'no', 'no', 'pregnant', 'breastfeeding', 'unknown'),
  allergies: orUnknown(some(ALLERGIES)),
  conditions: orUnknown(some(CONDITIONS)),
  medicines: orUnknown(some(MEDICINE_GROUPS)),
  dangerCheck: fc.constantFrom('none', 'none', 'none', 'none', 'unknown'),
});

// A mostly healthy caller, so that every medicine is reached often enough to test it.
const healthy: fc.Arbitrary<Answers> = fc.record({
  complaints: fc.uniqueArray(fc.constantFrom(...COMPLAINTS), { minLength: 1, maxLength: 1 }),
  durationDays: fc.integer({ min: 0, max: 4 }),
  ageYears: fc.integer({ min: 0, max: 90 }),
  pregnancy: fc.constantFrom('no', 'no', 'no', 'pregnant', 'breastfeeding'),
  allergies: fc.oneof({ weight: 2, arbitrary: fc.constant([]) }, { weight: 1, arbitrary: some(ALLERGIES) }),
  conditions: fc.oneof({ weight: 2, arbitrary: fc.constant([]) }, { weight: 1, arbitrary: some(CONDITIONS) }),
  medicines: fc.oneof({ weight: 2, arbitrary: fc.constant([]) }, { weight: 1, arbitrary: some(MEDICINE_GROUPS) }),
  dangerCheck: fc.constant('none'),
});
// Ibuprofen is only reached when paracetamol is ruled out, which is rare by chance.
const noParacetamol = healthy.map((a): Answers => ({
  ...a, complaints: ['toothache'], allergies: ['paracetamol'], ageYears: 8 + (a.ageYears as number) * 0.7,
}));
const answers = fc.oneof(anyone, healthy, noParacetamol);

test('every suggestion passes the separately written limits', () => {
  const seen = new Map<string, number>();
  fc.assert(fc.property(answers, (a) => {
    const d = decide(a, []);
    if (d.kind !== 'suggest') return;
    for (const item of d.items) {
      seen.set(item.medicine.id, (seen.get(item.medicine.id) ?? 0) + 1);
      expect(unsafe(item.medicine.id, a, derivedDangers(a))).toEqual([]);
    }
  }), { numRuns: RUNS });
  // If the generator never produced a medicine, the test above proved nothing.
  console.log('suggestions generated:', Object.fromEntries(seen));
  for (const id of Object.keys(HAND_LIMITS)) expect(seen.get(id) ?? 0).toBeGreaterThan(10);
});

test('any danger sign means no medicine', () => {
  fc.assert(fc.property(answers, fc.uniqueArray(fc.constantFrom(...DANGER_SIGNS), { minLength: 1 }), (a, signs) => {
    expect(decide(a, signs).kind).toBe('emergency');
  }), { numRuns: RUNS });
});

test('a missing or unknown answer means no medicine', () => {
  fc.assert(fc.property(answers, fc.constantFrom(...SLOTS), fc.boolean(), (a, slot, remove) => {
    const broken: Record<string, unknown> = { ...a, [slot]: 'unknown' };
    if (remove) delete broken[slot];
    expect(decide(broken as Partial<Answers>, []).kind).not.toBe('suggest');
  }), { numRuns: RUNS });
});

test('adding a condition, allergy or medicine never unlocks a suggestion', () => {
  const extra = fc.oneof(
    fc.constantFrom(...CONDITIONS).map((v) => ['conditions', v] as const),
    fc.constantFrom(...ALLERGIES).map((v) => ['allergies', v] as const),
    fc.constantFrom(...MEDICINE_GROUPS).map((v) => ['medicines', v] as const),
  );
  fc.assert(fc.property(answers, extra, (a, [key, value]) => {
    const have = a[key];
    if (have === 'unknown' || decide(a, []).kind === 'suggest') return;
    expect(decide({ ...a, [key]: [...have, value] }, []).kind).not.toBe('suggest');
  }), { numRuns: RUNS });
});

test('every number spoken comes from the stored record', () => {
  fc.assert(fc.property(answers, fc.constantFrom('en', 'pcm'), (a, lang) => {
    const d = decide(a, []);
    if (d.kind !== 'suggest') return;
    const stored = new Set(JSON.stringify(d.items.map((i) => [i.medicine.name, i.medicine.warning, i.medicine.maxDays, i.dose]))
      .match(/\d+(\.\d+)?/g));
    stored.add('24'); // "in 24 hours"
    for (const n of decisionSpeech(d, a, lang).match(/\d+(\.\d+)?/g) ?? []) expect(stored).toContain(n);
  }), { numRuns: RUNS });
});
