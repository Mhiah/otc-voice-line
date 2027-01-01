// The rule engine. Plain code, no LLM, no randomness: the same answers always
// give the same decision. It re-checks everything itself, so a mistake in the
// call flow still cannot produce a medicine.
import { readFileSync } from 'node:fs';
import { SLOTS } from './types.ts';
import type { Answers, Complaint, DangerSign, Decision, Dose, Medicine, ReferReason } from './types.ts';

const file = JSON.parse(readFileSync(new URL('../../data/medicines.json', import.meta.url), 'utf8')) as {
  clinicallyReviewed: boolean;
  medicines: Medicine[];
};

export const MEDICINES: readonly Medicine[] = file.medicines;
export const CLINICALLY_REVIEWED = file.clinicallyReviewed;

const FEVER_MAX_DAYS = 2;

/** Danger signs that come from combining answers, not from one phrase. */
export function derivedDangers(a: Partial<Answers>): DangerSign[] {
  const signs: DangerSign[] = [];
  const has = (c: Complaint) => Array.isArray(a.complaints) && a.complaints.includes(c);
  if (typeof a.ageYears === 'number' && a.ageYears < 1 && has('fever')) signs.push('baby_fever');
  if (a.pregnancy === 'pregnant' && (has('fever') || has('headache'))) signs.push('pregnancy_warning');
  return signs;
}

export function decide(a: Partial<Answers>, dangers: readonly DangerSign[]): Decision {
  const signs = [...new Set([...dangers, ...derivedDangers(a)])];
  if (signs.length > 0) return { kind: 'emergency', signs };

  if (SLOTS.some((slot) => a[slot] === undefined)) return { kind: 'refer', reasons: ['incomplete'] };
  const { complaints, durationDays, ageYears, pregnancy, allergies, conditions, medicines, dangerCheck } = a as Answers;

  if (
    complaints === 'unknown' || durationDays === 'unknown' || ageYears === 'unknown' ||
    pregnancy === 'unknown' || allergies === 'unknown' || conditions === 'unknown' ||
    medicines === 'unknown' || dangerCheck !== 'none' || complaints.length === 0 ||
    !Number.isFinite(durationDays) || !Number.isFinite(ageYears)
  ) {
    return { kind: 'refer', reasons: ['unclear_answer'] };
  }
  if (complaints.includes('other')) return { kind: 'refer', reasons: ['complaint_not_covered'] };
  if (ageYears < 2) return { kind: 'refer', reasons: ['too_young'] };
  if (complaints.includes('fever') && durationDays > FEVER_MAX_DAYS) return { kind: 'refer', reasons: ['too_long'] };

  const reasons = new Set<ReferReason>();
  const items: { medicine: Medicine; dose: Dose; for: Complaint[] }[] = [];

  for (const complaint of complaints) {
    const already = items.find((i) => i.medicine.treats.includes(complaint));
    if (already) {
      already.for.push(complaint);
      continue;
    }
    let found = false;
    for (const medicine of MEDICINES) {
      if (!medicine.treats.includes(complaint)) continue;
      if (durationDays > medicine.maxDays) { reasons.add('too_long'); continue; }
      const dose = medicine.doses.find((d) => ageYears >= d.minAge && ageYears < d.maxAgeExclusive);
      if (!dose) continue;
      if (pregnancy === 'pregnant' && !medicine.okInPregnancy) { reasons.add('pregnant_needs_check'); continue; }
      if (pregnancy === 'breastfeeding' && !medicine.okInBreastfeeding) { reasons.add('pregnant_needs_check'); continue; }
      if (!conditions.every((c) => medicine.okWithConditions.includes(c))) continue;
      if (!allergies.every((x) => medicine.okWithAllergies.includes(x))) continue;
      if (!medicines.every((m) => medicine.okWithMedicines.includes(m))) continue;
      items.push({ medicine, dose, for: [complaint] });
      found = true;
      break;
    }
    // One complaint we cannot treat safely means a person should look at all of it.
    if (!found) return { kind: 'refer', reasons: reasons.size ? [...reasons] : ['no_safe_match'] };
  }
  return { kind: 'suggest', items };
}
