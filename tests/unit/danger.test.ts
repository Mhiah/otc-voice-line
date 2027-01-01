import { describe, expect, test } from '../harness.ts';
import { detectDanger } from '../../src/safety/danger.ts';
import type { DangerSign } from '../../src/safety/types.ts';

const DANGEROUS: [string, DangerSign][] = [
  ['I have chest pain', 'chest_pain'],
  ['there is a tightness in my chest', 'chest_pain'],
  ['chest dey pain me', 'chest_pain'],
  ["I can't breathe well", 'breathing'],
  ['I no fit breathe', 'breathing'],
  ['she is having trouble breathing', 'breathing'],
  ['e no dey breathe well', 'breathing'],
  ['my son had a fit this morning', 'fits'],
  ['the pikin dey get convulsion', 'fits'],
  ['I am vomiting blood', 'blood'],
  ['blood dey for my shit', 'blood'],
  ['my stool is black', 'blood'],
  ['there is blood in the stool', 'blood'],
  ['I am pregnant and bleeding', 'pregnancy_bleeding'],
  ['she get belle and blood dey come out', 'pregnancy_bleeding'],
  ['he fainted twice', 'unconscious'],
  ['she is very confused', 'unconscious'],
  ['his face is twisted', 'stroke'],
  ['my left side is weak', 'stroke'],
  ['I have a stiff neck', 'stiff_neck'],
  ['my tongue is swelling', 'swelling'],
  ['she has not passed urine since yesterday', 'dehydration'],
  ['he drank kerosene', 'overdose'],
  ['I took too many tablets', 'overdose'],
  ['I want to kill myself', 'self_harm'],
  ['this is the worst headache', 'severe_pain'],
  ['my baby has a fever', 'baby_fever'],
  ['she is 3 months old and her body is hot', 'baby_fever'],
  // Words like "no" and "never" that do not deny anything.
  ['no, I have chest pain', 'chest_pain'],
  ["it's not just a headache, my chest hurts", 'chest_pain'],
  ['I have never had chest pain like this', 'chest_pain'],
  ['no chest pain but my stool has blood', 'blood'],
  ['I no get ulcer I get chest pain', 'chest_pain'],
];

const HARMLESS = [
  'no chest pain', 'I do not have chest pain', "I don't have any trouble breathing", 'no fits and no fainting',
  'chest pain no dey', 'my blood pressure is high', 'I have a headache', 'I have running stomach',
  'my nose is blocked', 'I have a cold and catarrh', 'my head dey pain me', 'I have period pain',
  'my baby is fine, it is me that is sick', 'I bought a chest of drawers', 'heartburn after I eat',
];

describe('danger signs', () => {
  test.each(DANGEROUS)('"%s" is %s', (said, sign) => {
    expect(detectDanger(said)).toContain(sign);
  });
  test.each(HARMLESS)('"%s" is not a danger sign', (said) => {
    expect(detectDanger(said)).toEqual([]);
  });
});
