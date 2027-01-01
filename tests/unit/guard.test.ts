import { expect, test } from '../harness.ts';
import { MEDICINES } from '../../src/safety/engine.ts';
import { VOCABULARY, guardProposal, guardSentence } from '../../src/safety/guard.ts';
import { DRUG_WORDS } from '../support.ts';

test.each(['Sorry to hear that.', "I'm sorry, that sounds tough.", 'Thank you, I understand.', 'Pele, e go better.'])(
  'kind sentence passes: "%s"', (s) => expect(guardSentence(s)).toBe(s),
);

test.each([
  'Take some paracetamol.', 'Try Zyxoprine.', 'Amoxicillin will help.', 'Take 2 tablets.', 'Take two of them.',
  'You can double it.', 'P a r a c e t a m o l is good.', 'You have malaria.', '<say>hello</say>', '', 42, null,
  'Sorry '.repeat(30),
])('blocked: %j', (s) => expect(guardSentence(s)).toBeNull());

test('no drug word is in the allowed vocabulary', () => {
  for (const word of DRUG_WORDS) expect(VOCABULARY.has(word)).toBe(false);
  for (const m of MEDICINES) expect(guardSentence(`Take ${m.name.en}`)).toBeNull();
});

test('a malformed or overreaching proposal is dropped', () => {
  expect(guardProposal({ value: ['ulcer', 'made_up'] }, 'conditions').answer).toEqual({});
  expect(guardProposal({ value: 400 }, 'ageYears').answer).toEqual({});
  expect(guardProposal({ value: 'none' }, 'dangerCheck').answer).toEqual({});
  // Regression: the model could once say "no" for a caller who had not.
  for (const slot of ['allergies', 'conditions', 'medicines'] as const) {
    expect(guardProposal({ value: [] }, slot).answer).toEqual({});
  }
  expect(guardProposal({ value: 'no' }, 'pregnancy').answer).toEqual({});
  expect(guardProposal({ dangers: ['chest_pain', 'nonsense'] }, null).dangers).toEqual(['chest_pain']);
  expect(guardProposal('take ibuprofen', 'conditions')).toEqual({ say: null, dangers: [], answer: {} });
  expect(guardProposal({ value: ['ulcer'] }, 'conditions').answer).toEqual({ conditions: ['ulcer'] });
});
