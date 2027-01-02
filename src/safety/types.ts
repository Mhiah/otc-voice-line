// The facts the rule engine works from. Every answer has an "unknown" value,
// and "unknown" always means no medicine.

export type Lang = 'en' | 'pcm';

export const COMPLAINTS = [
  'headache', 'fever', 'body_pain', 'toothache', 'period_pain', 'cold',
  'sneezing_allergy', 'itching', 'diarrhoea', 'heartburn', 'other',
] as const;
export type Complaint = (typeof COMPLAINTS)[number];

export const CONDITIONS = [
  'ulcer', 'hypertension', 'diabetes', 'asthma', 'kidney', 'liver', 'heart',
  'epilepsy', 'sickle_cell', 'hiv', 'other',
] as const;
export type Condition = (typeof CONDITIONS)[number];

export const ALLERGIES = ['nsaid', 'paracetamol', 'penicillin', 'sulfa', 'food', 'other'] as const;
export type Allergy = (typeof ALLERGIES)[number];

export const MEDICINE_GROUPS = [
  'paracetamol', 'nsaid', 'blood_thinner', 'bp_medicine', 'diabetes_medicine',
  'antimalarial', 'antibiotic', 'antacid', 'antihistamine', 'vitamins', 'herbal', 'other',
] as const;
export type MedicineGroup = (typeof MEDICINE_GROUPS)[number];

export const DANGER_SIGNS = [
  'chest_pain', 'breathing', 'fits', 'blood', 'baby_fever', 'pregnancy_bleeding',
  'pregnancy_warning', 'unconscious', 'stroke', 'stiff_neck', 'swelling',
  'dehydration', 'overdose', 'self_harm', 'severe_pain', 'unspecified',
] as const;
export type DangerSign = (typeof DANGER_SIGNS)[number];

export type Pregnancy = 'no' | 'pregnant' | 'breastfeeding' | 'unknown';
export type ListAnswer<T> = readonly T[] | 'unknown';

export interface Answers {
  complaints: ListAnswer<Complaint>;
  durationDays: number | 'unknown';
  ageYears: number | 'unknown';
  pregnancy: Pregnancy;
  allergies: ListAnswer<Allergy>;
  conditions: ListAnswer<Condition>;
  medicines: ListAnswer<MedicineGroup>;
  dangerCheck: 'none' | 'unknown';
}

export const SLOTS = [
  'dangerCheck', 'complaints', 'durationDays', 'ageYears', 'pregnancy',
  'allergies', 'conditions', 'medicines',
] as const satisfies readonly (keyof Answers)[];
export type Slot = (typeof SLOTS)[number];

export interface Dose {
  minAge: number;
  maxAgeExclusive: number;
  amountMin: number;
  amountMax: number;
  timesPerDay: number | null;
  minHoursBetween: number | null;
  maxPer24h: number | null;
}

export interface Medicine {
  id: string;
  name: Record<Lang, string>;
  unit: Record<Lang, string>;
  treats: Complaint[];
  doses: Dose[];
  maxDays: number;
  okInPregnancy: boolean;
  okInBreastfeeding: boolean;
  okWithConditions: Condition[];
  okWithAllergies: Allergy[];
  okWithMedicines: MedicineGroup[];
  warning: Record<Lang, string>;
  source: { productId: number; nafdacNumber: string; labelSections: string };
}

export type ReferReason =
  | 'incomplete' | 'unclear_answer' | 'complaint_not_covered' | 'too_long'
  | 'too_young' | 'pregnant_needs_check' | 'no_safe_match';

export type Decision =
  | { kind: 'emergency'; signs: DangerSign[] }
  | { kind: 'refer'; reasons: ReferReason[] }
  | { kind: 'suggest'; items: { medicine: Medicine; dose: Dose; for: Complaint[] }[] };
