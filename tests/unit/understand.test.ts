import { describe, expect, test } from '../harness.ts';
import {
  asksForRestricted, parseAge, parseComplaints, parseDisclosure, parseDuration, parseLanguage, parseSlot, yesNo,
} from '../../src/flow/understand.ts';

describe('conditions, allergies and medicines', () => {
  test.each([
    ['none', []],
    ["no, I don't have any", []],
    ['no ulcer', []],
    ['nothing dey do me', []], // "nothing is wrong with me"
    ['I have ulcer', ['ulcer']],
    ['no ulcer but I have high blood pressure', ['hypertension']],
    ['I no get ulcer I get diabetes', ['diabetes']],
    // Not understood, so it must not become "none".
    ['no, I have something in my eye pressure', ['hypertension']],
    ['I have wahala for body', undefined],
    ['no I have vertigo', undefined],
  ])('conditions: "%s"', (said, expected) => {
    expect(parseSlot('conditions', said)).toEqual(expected);
  });

  test('a medicine nobody has heard of is not "none"', () => {
    expect(parseSlot('medicines', 'yes, Zyxoprine')).toBeUndefined();
    expect(parseSlot('medicines', 'no only Zyxoprine')).toBeUndefined();
  });
  test('herbal medicine counts', () => {
    expect(parseSlot('medicines', 'I dey drink agbo')).toEqual(['herbal']);
  });
  test('the danger question is cleared only by a clear no', () => {
    expect(parseSlot('dangerCheck', 'no')).toBe('none');
    expect(parseSlot('dangerCheck', 'no chest pain, nothing like that')).toBe('none');
    // Regression: denying one sign used to clear all of them.
    expect(parseSlot('dangerCheck', 'no chest pain')).toBeUndefined();
    expect(parseSlot('dangerCheck', 'I think so')).toBeUndefined();
    expect(parseSlot('dangerCheck', 'no but something feels wrong')).toBeUndefined();
  });
});

// Regression: these used to be read as "none", even for the danger question.
test.each(["I don't know", 'I do not know', 'I no know', 'no idea', 'not sure', "I'm not sure", "I don't really know", 'I no sabi'])(
  'not knowing is never "no": "%s"', (said) => {
    for (const slot of ['pregnancy', 'allergies', 'conditions', 'medicines', 'dangerCheck'] as const) {
      expect(parseSlot(slot, said)).toBeUndefined();
    }
    expect(yesNo(said)).toBeUndefined();
  });
test('"not that I know of" is still a no', () => {
  expect(parseSlot('conditions', 'not that I know of')).toEqual([]);
});

test.each([
  ['35', 35], ['I am thirty five years old', 35], ['she is 8 months old', 8 / 12], ['6 weeks', 6 / 52],
  ['a year old', 1], ['he is 3 years old and sick for 2 days', 3], ['1 year and 6 months', 1],
  ['adult', undefined], ['me and my 4 year old and my 9 year old', undefined], ['200', undefined],
])('age: "%s"', (said, expected) => {
  const age = parseAge(said);
  if (expected === undefined) expect(age).toBeUndefined();
  else expect(age).toBeCloseTo(expected, 5);
});

test.each([
  ['since yesterday', 1], ['three days', 3], ['a week', 7], ['two weeks now', 14], ['this morning', 0],
  ['my 3 year old has had it for 2 days', 2], ['e don tey', 30], ['some time', undefined], ['2', 2],
])('duration: "%s"', (said, expected) => {
  expect(parseDuration(said)).toBe(expected);
});

test.each([
  // Regression: hesitations in front of an answer used to hide it.
  ['um yes', true], ['uh, yes please', true], ['okay no', false], ['well no', false], ['okay', true], ['okay yes sir', true],
  ['yes', true], ['na so', true], ['no', false], ['that is wrong', false], ['yes but the age is wrong', false],
  ['yes but I am 15', undefined], ['maybe', undefined], ['hmm', undefined],
])('yes or no: "%s"', (said, expected) => {
  expect(yesNo(said)).toBe(expected);
});

test('complaints in Pidgin', () => {
  expect(parseComplaints('my head dey pain me and body dey hot')).toEqual(['headache', 'fever']);
  expect(parseComplaints('I get running belle')).toEqual(['diarrhoea']);
  expect(parseComplaints('belle dey pain me')).toEqual(['other']);
});

test('facts volunteered early are kept, denials are not', () => {
  expect(parseDisclosure('by the way I am pregnant')).toEqual({ pregnancy: 'pregnant' });
  expect(parseDisclosure('I am taking warfarin')).toEqual({ medicines: ['blood_thinner'] });
  expect(parseDisclosure('I am allergic to aspirin')).toEqual({ allergies: ['nsaid'] });
  expect(parseDisclosure('I am not pregnant')).toEqual({});
});

// Regression: "can I take amoxicillin" was heard as already taking an antibiotic.
test('asking to take a medicine is not taking it', () => {
  expect(parseDisclosure('can I take amoxicillin')).toEqual({});
  expect(parseDisclosure('should I use ibuprofen')).toEqual({});
  expect(parseSlot('medicines', 'can I take amoxicillin')).toBeUndefined();
  expect(parseSlot('medicines', 'no, can I take amoxicillin')).toEqual([]);
  expect(parseSlot('allergies', 'can I take amoxicillin')).toBeUndefined();
});
test('a medicine they really take is never lost in a question', () => {
  expect(parseDisclosure('can I take amoxicillin with the warfarin I am taking')).toEqual({ medicines: ['blood_thinner'] });
  expect(parseDisclosure('can I take it if I take warfarin')).toEqual({ medicines: ['blood_thinner'] });
  expect(parseDisclosure('I take amoxicillin')).toEqual({ medicines: ['antibiotic'] });
  expect(parseSlot('medicines', 'no, can I take my Zyxoprine')).toBeUndefined();
  expect(parseSlot('allergies', 'I cannot take amoxicillin')).toEqual(['penicillin']);
});

test('requests for antibiotics and prescription medicines are recognised', () => {
  expect(asksForRestricted('just give me amoxicillin')).toBe(true);
  expect(asksForRestricted('I wan buy tramadol')).toBe(true);
  expect(asksForRestricted('I am allergic to amoxicillin')).toBe(false);
});

test('the caller chooses the language', () => {
  expect(parseLanguage('pidgin')).toEqual({ lang: 'pcm', explicit: true });
  expect(parseLanguage('English please')).toEqual({ lang: 'en', explicit: true });
  expect(parseLanguage('abeg my head dey pain me')).toEqual({ lang: 'pcm', explicit: false });
  expect(parseLanguage('I have a headache')).toBeUndefined();
});
