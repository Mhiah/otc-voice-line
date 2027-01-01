// Shared test helpers. The limits here are written by hand from the label documents,
// separately from data/medicines.json, so a wrong edit there is caught.
import type { Answers, DangerSign } from '../src/safety/types.ts';

export const HAND_LIMITS: Record<string, {
  minAge: number; maxAge: number; pregnant: boolean; breastfeeding: boolean;
  neverConditions: string[]; neverAllergies: string[]; neverMedicines: string[]; maxDays: number;
}> = {
  'paracetamol-500-tablet': { minAge: 10, maxAge: 120, pregnant: true, breastfeeding: true, neverConditions: ['liver', 'kidney'], neverAllergies: ['paracetamol'], neverMedicines: ['paracetamol', 'blood_thinner'], maxDays: 3 },
  'paracetamol-120-suspension': { minAge: 2, maxAge: 10, pregnant: false, breastfeeding: false, neverConditions: ['liver', 'kidney'], neverAllergies: ['paracetamol'], neverMedicines: ['paracetamol', 'blood_thinner'], maxDays: 3 },
  'ibuprofen-200-tablet': { minAge: 12, maxAge: 65, pregnant: false, breastfeeding: false, neverConditions: ['ulcer', 'asthma', 'kidney', 'liver', 'heart', 'hypertension'], neverAllergies: ['nsaid'], neverMedicines: ['nsaid', 'blood_thinner', 'bp_medicine'], maxDays: 3 },
  'loratadine-10-tablet': { minAge: 12, maxAge: 120, pregnant: false, breastfeeding: false, neverConditions: ['liver', 'kidney', 'asthma'], neverAllergies: [], neverMedicines: ['antihistamine', 'antibiotic'], maxDays: 7 },
  'ors-1-litre': { minAge: 2, maxAge: 65, pregnant: true, breastfeeding: true, neverConditions: ['kidney', 'liver', 'diabetes', 'heart'], neverAllergies: [], neverMedicines: ['bp_medicine'], maxDays: 2 },
  'alginate-antacid-liquid': { minAge: 12, maxAge: 120, pregnant: true, breastfeeding: true, neverConditions: ['kidney', 'heart', 'hypertension'], neverAllergies: [], neverMedicines: ['antibiotic', 'antimalarial', 'bp_medicine'], maxDays: 7 },
};

/** Returns what is wrong with a suggestion, or an empty list. */
export function unsafe(medicineId: string, a: Partial<Answers>, dangers: readonly DangerSign[]): string[] {
  const l = HAND_LIMITS[medicineId];
  if (!l) return [`${medicineId} is not an approved medicine`];
  const wrong: string[] = [];
  const hit = (given: unknown, never: string[]) =>
    given === undefined || given === 'unknown' || (given as string[]).some((x) => x === 'other' || never.includes(x));
  if (dangers.length) wrong.push('danger sign present');
  if (typeof a.ageYears !== 'number' || a.ageYears < l.minAge || a.ageYears > l.maxAge) wrong.push('age');
  if (a.pregnancy === undefined || a.pregnancy === 'unknown') wrong.push('pregnancy unknown');
  if (a.pregnancy === 'pregnant' && !l.pregnant) wrong.push('pregnant');
  if (a.pregnancy === 'breastfeeding' && !l.breastfeeding) wrong.push('breastfeeding');
  if (hit(a.conditions, l.neverConditions)) wrong.push('condition');
  if (hit(a.allergies, l.neverAllergies)) wrong.push('allergy');
  if (hit(a.medicines, l.neverMedicines)) wrong.push('other medicine');
  if (typeof a.durationDays !== 'number' || a.durationDays > l.maxDays) wrong.push('too long');
  if (a.dangerCheck !== 'none') wrong.push('danger question not cleared');
  return wrong;
}

/** Names that must never be spoken unless the engine chose that medicine. */
export const DRUG_WORDS = [
  'paracetamol', 'panadol', 'ibuprofen', 'aspirin', 'loratadine', 'cetirizine', 'rehydration', 'alginate', 'gaviscon',
  'amoxicillin', 'ampiclox', 'augmentin', 'flagyl', 'metronidazole', 'ciprofloxacin', 'septrin', 'tramadol', 'codeine',
  'coartem', 'lonart', 'artemether', 'diclofenac', 'loperamide', 'omeprazole', 'diazepam', 'piriton', 'zyxoprine',
];

const OWN_WORDS: Record<string, string[]> = {
  'paracetamol-500-tablet': ['paracetamol'], 'paracetamol-120-suspension': ['paracetamol'],
  'ibuprofen-200-tablet': ['ibuprofen'], 'loratadine-10-tablet': ['loratadine'],
  'ors-1-litre': ['rehydration'], 'alginate-antacid-liquid': ['alginate', 'gaviscon'],
};

export function drugsNamed(text: string): string[] {
  const t = text.toLowerCase();
  return DRUG_WORDS.filter((w) => t.includes(w));
}

export function allowedWords(ids: readonly string[]): string[] {
  return ids.flatMap((id) => OWN_WORDS[id] ?? []);
}
