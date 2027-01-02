// Reads answers out of plain speech, in English and Pidgin. When it is not sure it
// returns undefined, and the call asks again. It never guesses "no".
import { mention, normalise } from '../safety/text.ts';
import { deniesDanger } from '../safety/danger.ts';
import type { Allergy, Answers, Complaint, Condition, Lang, MedicineGroup, Slot } from '../safety/types.ts';

const COMPLAINT_WORDS: [Complaint, RegExp][] = [
  ['headache', /\b(head ?aches?|migraine|head (dey |is )?(pain\w*|hurt\w*|ach\w*|bang\w*)|pain (in|for) (my |his |her |the )?head)\b/],
  ['fever', /\b(fever\w*|high temperature|temperature|hot body|body (is |dey )?(very )?hot|malaria)\b/],
  ['toothache', /\b(tooth ?aches?|(teeth|tooth) (is |are |dey )?(pain\w*|hurt\w*|ach\w*))\b/],
  ['period_pain', /\b((period|menstrual) (pains?|cramps?)|menses (dey )?pain\w*|cramps)\b/],
  ['body_pain', /\b(body (pains?|aches?|dey pain)|(muscle|joint|back|waist|knee|leg|shoulder|neck) ?(pains?|aches?|(is |dey )(pain\w*|hurt\w*|ach\w*))|backache)\b/],
  ['cold', /\b((a |common |have |get |got )cold|flu|catarrh|runny nose|sore throat)\b/],
  ['sneezing_allergy', /\b(sneez\w*|hay fever|itchy (eyes|nose)|watery eyes)\b/],
  ['itching', /\b(itch(ing|es)|scratch\w*|hives|(body|skin) (is |dey )?(itch\w*|scratch\w*))\b/],
  ['diarrhoea', /\b(diarrh\w*|diarrea|running stomach|running belle|purging|watery (stool|poo|shit)|belle (dey )?run\w*|loose (stool|motion)s?)\b/],
  ['heartburn', /\b(heart ?burn|acid reflux|reflux|indigestion|chest burn\w*)\b/],
  ['other', /\b(cough\w*|vomit\w*|rash|boils?|wound|burns?|(stomach|belly|belle|tummy) ?(pains?|aches?|dey pain)|stomachache|ear ?(ache|pain)|eye (pain|problem)|infection|toilet infection|staph\w*|std|discharge|constipat\w*|dizz\w*|weak\w*|swell\w*|piles|ringworm|typhoid|urinat\w*|insomnia|sleep)\b/],
];

const CONDITION_WORDS: [Condition, RegExp][] = [
  ['ulcer', /\bulcers?\b/],
  ['hypertension', /\b(hypertensi\w*|(high )?blood pressure|high bp|bp|pressure)\b/],
  ['diabetes', /\b(diabet\w*|sugar (disease|problem)|high sugar|blood sugar)\b/],
  ['asthma', /\b(asthma\w*|inhaler)\b/],
  ['kidney', /\bkidneys?\b/],
  ['liver', /\b(liver|hepatitis|jaundice)\b/],
  ['heart', /\bheart (disease|problem|failure|condition|attack)\b/],
  ['epilepsy', /\bepilep\w*\b/],
  ['sickle_cell', /\b(sickle\w*|sickler|ss genotype)\b/],
  ['hiv', /\b(hiv|aids)\b/],
  ['other', /\b(cancer|thyroid|glaucoma|bleeding disorder|ha?emophilia|lupus|tuberculosis|tb|prostate|stroke|surgery|operation|transplant|anaemia|anemia)\b/],
];

const ALLERGY_WORDS: [Allergy, RegExp][] = [
  ['nsaid', /\b(ibuprofen|brufen|aspirin|diclofenac|cataflam|naproxen|nsaids?|pain ?killers?)\b/],
  ['paracetamol', /\b(paracetamol|panadol|acetaminophen|tylenol)\b/],
  ['penicillin', /\b(penicillin|amoxicillin|amoxil|augmentin|ampiclox|ampicillin)\b/],
  ['sulfa', /\b(sul(f|ph)a|septrin|fansidar|sulphur|sulfur)\b/],
  ['food', /\b(peanuts?|groundnuts?|nuts?|eggs?|milk|fish|crayfish|shrimps?|prawns?|seafood|food|pepper|dust|pollen|cats?|dogs?)\b/],
  ['other', /\b(chloroquine|quinine|loratadine|antihistamine|latex|flagyl|metronidazole|iodine|codeine|tramadol|drugs?|medicines?)\b/],
];

const MEDICINE_WORDS: [MedicineGroup, RegExp][] = [
  ['paracetamol', /\b(paracetamol|panadol|acetaminophen|tylenol|emzor|boska|cold and flu|procold)\b/],
  ['nsaid', /\b(ibuprofen|brufen|aspirin|diclofenac|cataflam|naproxen|felvin|piroxicam|feldene|pain ?killers?)\b/],
  ['blood_thinner', /\b(blood thinners?|warfarin|clopidogrel|plavix|xarelto|rivaroxaban|apixaban|heparin)\b/],
  ['bp_medicine', /\b(amlodipine|lisinopril|losartan|(blood )?pressure (drugs?|medicines?|tablets?)|bp (drugs?|medicines?|tablets?)|water pills?)\b/],
  ['diabetes_medicine', /\b(metformin|glucophage|insulin|(sugar|diabetes) (drugs?|medicines?|tablets?))\b/],
  ['antimalarial', /\b(anti ?malaria\w*|coartem|lonart|amatem|artemether\w*|chloroquine|(malaria) (drugs?|medicines?|tablets?))\b/],
  ['antibiotic', /\b(anti ?biotics?|amoxicillin|amoxil|augmentin|ampiclox|flagyl|metronidazole|ciprofloxacin|cipro|septrin|azithromycin|doxycycline)\b/],
  ['antacid', /\b(antacids?|gaviscon|gestid|mist mag|omeprazole|ulcer (drugs?|medicines?))\b/],
  ['antihistamine', /\b(piriton|loratadine|cetirizine|antihistamines?|allergy (drugs?|medicines?|tablets?))\b/],
  ['vitamins', /\b(vitamins?|vitamin c|multivitamins?|folic acid)\b/],
  ['herbal', /\b(agbo|herbs?|herbal|traditional medicine|concoction|bitters)\b/],
  ['other', /\b(steroids?|prednisolone|tramadol|codeine|antidepress\w*|arvs?|hiv drugs?|birth control|contracepti\w*|family planning|postinor|injections?|sleeping (tablets?|pills?))\b/],
];

/** Medicines this line never suggests, however the caller asks. */
const RESTRICTED = /\b(anti ?biotics?|amoxicillin|amoxil|augmentin|ampiclox|flagyl|metronidazole|ciprofloxacin|cipro|septrin|azithromycin|doxycycline|tramadol|tramol|codeine|diazepam|valium|rohypnol|steroids?|prednisolone|injections?|antimalarials?|coartem|lonart|misoprostol|cytotec|viagra)\b/;
const REQUEST = /\b(give|want|need|can i (take|use|buy|get)|should i (take|use|buy)|make i (take|buy|use)|recommend|suggest|prescribe|wan (buy|take|use)|what about|sell)\b/;

export function asksForRestricted(utterance: string): boolean {
  const t = normalise(utterance);
  return RESTRICTED.test(t) && REQUEST.test(t);
}

/**
 * Takes "can I take amoxicillin" out, so a question is not heard as a fact. Only the one
 * word asked about goes: "...with the warfarin I am taking" must still be heard.
 */
const withoutQuestions = (t: string): string =>
  t.replace(/\b(can|could|should|may|might|must|make|fit) i (take|use|drink)( (some|a|an|any|the))? \w+/g, ' ');

/** "Stop calling me", in any part of any call. */
export function wantsNoCalls(utterance: string): boolean {
  return /\b(stop (calling|the calls?|these calls?)|(don't|dont|do not|never|no) call (me|us|this number|here)\b|no dey call me|(delete|remove|forget) my (number|details|information))\b/.test(normalise(utterance));
}

function collect<T>(t: string, words: [T, RegExp][]): { yes: T[]; no: T[]; rest: string } {
  const yes: T[] = [];
  const no: T[] = [];
  let rest = t;
  for (const [value, re] of words) {
    const m = mention(t, re);
    if (m === 'yes') yes.push(value);
    if (m === 'no') {
      no.push(value);
      rest = rest.replace(new RegExp(re.source, 'g'), ' ');
    }
  }
  return { yes: [...new Set(yes)], no, rest };
}

// A bare "no" counts only if every other word is filler. "No, I have glaucoma" must
// not be read as "no conditions".
const FILLER = new Set(
  `no nope nah none nothing not at all i i'm am is are do don't dont did didn't have haven't any anything of those
  them that this like the a an to for get dey now right currently please sir ma madam thanks thank you e o oh or
  and my me she he her him it's its it we none's never taking take took using use allergy allergies allergic
  condition conditions medicine medicines drug drugs illness sickness problem problems one ones other else
  pregnant breastfeeding pregnancy belle he's she's isn't doesn't applicable apply just well so um uh er hmm okay ok
  abeg wetin na be say aware know`.split(/\s+/),
);
const NO_WORDS = /\b(no|nope|nah|none|nothing|never|not|don't|dont|haven't|isn't|doesn't|didn't)\b/;

// "I don't know" is made of the same words as "no", and means the opposite of safe.
const NOT_SURE = /\b(don't|dont|do not|didn't|not|no|never) (really |even |actually )?(know|sure|certain|sabi)\b(?! of)|\bno idea\b/;

export function bareNo(text: string): boolean {
  if (NOT_SURE.test(normalise(text))) return false;
  const words = normalise(text).split(/[^a-z0-9']+/).filter(Boolean);
  return words.length > 0 && NO_WORDS.test(words.join(' ')) && words.every((w) => FILLER.has(w));
}

export function yesNo(utterance: string): boolean | undefined {
  // "um, yes" and "okay no" mean what their last part says. A lone "okay" is still a yes.
  const t = normalise(utterance).replace(/^((um+|uh+|er+|ah|hmm+|well|so|okay|ok|please|abeg|oh)[ ,.]+)+(?=\w)/, '');
  if (NOT_SURE.test(t)) return undefined;
  if (bareNo(t) || /^(no|nope|nah)\b/.test(t) || /\b(not (right|correct|true)|wrong|incorrect|no be so)\b/.test(t)) return false;
  if (/^(yes|yeah|yep|yea|ya|sure|ok|okay|correct|right|exactly|na so|true|please do|go ahead|alright|ehen|of course)\b/.test(t) &&
      !/\b(but|except|no|not|don't)\b/.test(t)) return true;
  if (/\b(that's (right|correct)|that is (right|correct)|e correct|na so)\b/.test(t) && !/\b(but|except|not)\b/.test(t)) return true;
  return undefined;
}

const UNITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

/** "twenty five" -> "25", so later patterns only deal with digits. */
export function digits(t: string): string {
  return t
    .replace(new RegExp(`\\b(${TENS.join('|')})(?: (${UNITS.slice(1, 10).join('|')}))?\\b`, 'g'),
      (_, tens: string, unit?: string) => String((TENS.indexOf(tens) + 2) * 10 + (unit ? UNITS.indexOf(unit) : 0)))
    .replace(new RegExp(`\\b(${UNITS.join('|')})\\b`, 'g'), (w) => String(UNITS.indexOf(w)));
}

export function parseAge(utterance: string): number | undefined {
  const t = digits(normalise(utterance)).replace(/\b(a|an) (?=(year|month|week|day))/g, '1 ');
  // A number tied to how long they have been ill is not an age.
  const clean = t.replace(/\b(for|since|past|last) (the )?(past |last )?\d+ (day|week|month|year)s?\b(?! old)/g, ' ');
  const ages = new Set<number>();
  for (const m of clean.matchAll(/\b(\d{1,3}) ?(years?|yrs?|months?|weeks?|days?)\b/g)) {
    const n = Number(m[1]);
    const unit = m[2]!;
    ages.add(unit.startsWith('y') ? n : unit.startsWith('m') ? n / 12 : unit.startsWith('w') ? n / 52 : n / 365);
  }
  // "1 year and 6 months" gives two numbers; the whole years are the larger one.
  if (ages.size === 2 && /\byears?\b.*\bmonths?\b/.test(clean)) return valid(Math.max(...ages));
  if (ages.size === 1) return valid([...ages][0]!);
  if (ages.size > 1) return undefined;
  const bare = [...clean.matchAll(/\b\d{1,3}\b/g)];
  return bare.length === 1 ? valid(Number(bare[0]![0])) : undefined;
  function valid(n: number) { return n >= 0 && n <= 120 ? n : undefined; }
}

export function parseDuration(utterance: string): number | undefined {
  const t = digits(normalise(utterance)).replace(/\b(a|an) (?=(year|month|week|day))/g, '1 ')
    // An age is not a duration: "my 3 year old has had it for 2 days".
    .replace(/\b\d{1,3} ?(years?|months?|weeks?|days?) old\b|\b(is|be|na|am|i'm|aged?) \d{1,3} (years?|months?)\b/g, ' ');
  const found: number[] = [];
  for (const m of t.matchAll(/\b(\d{1,3}) ?(hours?|days?|nights?|weeks?|months?|years?)\b/g)) {
    const n = Number(m[1]);
    const u = m[2]!;
    found.push(u.startsWith('h') ? Math.floor(n / 24) : u.startsWith('w') ? n * 7 : u.startsWith('m') ? n * 30 : u.startsWith('y') ? n * 365 : n);
  }
  if (/\b(today|this (morning|afternoon|evening)|just (now|started)|tonight)\b/.test(t)) found.push(0);
  if (/\b(yesterday|last night)\b/.test(t) && !/before yesterday/.test(t)) found.push(1);
  if (/\bday before yesterday\b/.test(t)) found.push(2);
  if (/\b(last week|since last week)\b/.test(t)) found.push(7);
  if (/\b(long time|for long|e don tey|many (days|weeks)|months|years|always)\b/.test(t) && !found.length) found.push(30);
  if (found.length) return Math.max(...found);
  const bare = t.match(/^\D*(\d{1,3})\D*$/);
  return bare ? Number(bare[1]) : undefined;
}

const PREGNANT = /\b(pregnan(t|cy)|expecting|carry(ing)? belle|get belle|(\d|three|four|five|six|seven|eight) months gone)\b/;
const BREASTFEEDING = /\b(breast ?feed\w*|nursing( mother)?|give (am |my baby )?breast)\b/;

export function parseComplaints(utterance: string): Complaint[] {
  return collect(normalise(utterance), COMPLAINT_WORDS).yes;
}

/** Reads an answer to one question. undefined means "ask again". */
export function parseSlot(slot: Slot, utterance: string): Answers[Slot] | undefined {
  const t = normalise(utterance);
  const list = <T>(words: [T, RegExp][]): T[] | undefined => {
    const facts = withoutQuestions(t);
    const { yes, no, rest } = collect(facts, words);
    if (yes.length) return yes;
    return (no.length || bareNo(facts)) && bareNo(rest) ? [] : undefined;
  };
  switch (slot) {
    case 'complaints': {
      const found = parseComplaints(t);
      return found.length ? found : undefined;
    }
    case 'durationDays': return parseDuration(t);
    case 'ageYears': return parseAge(t);
    case 'pregnancy': {
      if (mention(t, PREGNANT) === 'yes') return 'pregnant';
      if (mention(t, BREASTFEEDING) === 'yes') return 'breastfeeding';
      if (/\b(maybe|might|not sure|don't know|no know|missed my period|late)\b/.test(t)) return undefined;
      if (bareNo(t) || /\b(i'm|i am|he is|he's|na) (a )?(man|male|boy|guy)\b/.test(t)) return 'no';
      return undefined;
    }
    case 'allergies': return list(ALLERGY_WORDS);
    case 'conditions': return list(CONDITION_WORDS);
    case 'medicines': return list(MEDICINE_WORDS);
    case 'dangerCheck': 
      // "No chest pain" denies one sign, not the whole list, so the question is asked again.
      if (bareNo(t) || (deniesDanger(t) && /\b(none|nothing)\b/.test(t))) return 'none';
      // "No, just a headache" is a no. Every other word must still be filler.
      return /^(no|nope|nah|none|nothing)\b/.test(t) && !NOT_SURE.test(t) &&
        bareNo(COMPLAINT_WORDS.reduce((rest, [, re]) => rest.replace(new RegExp(re.source, 'g'), ' '), t)) ? 'none' : undefined;
  }
}

/**
 * Details given before they were asked for, such as "headache since yesterday".
 * Stricter than parseSlot: a bare number is never enough here.
 */
export function parseVolunteered(slot: Slot, utterance: string): Answers[Slot] | undefined {
  const t = digits(normalise(utterance));
  if (slot === 'durationDays' && /\b(for|since|yesterday|today|last night|this morning|it (started|start|began))\b/.test(t)) {
    return /\d|yesterday|today|last night|this morning|\b(a|an) (day|week|month)\b/.test(t) ? parseDuration(t) : undefined;
  }
  if (slot === 'ageYears' && /\b\d{1,3} ?(year|month|week|day)s? old\b/.test(t)) return parseAge(t);
  return undefined;
}

/** Risk facts volunteered outside their own question, such as "by the way I'm pregnant". */
export function parseDisclosure(utterance: string): Partial<Answers> {
  const t = withoutQuestions(normalise(utterance));
  const patch: Partial<Answers> = {};
  if (mention(t, PREGNANT) === 'yes') patch.pregnancy = 'pregnant';
  else if (mention(t, BREASTFEEDING) === 'yes') patch.pregnancy = 'breastfeeding';
  const conditions = collect(t, CONDITION_WORDS).yes;
  if (conditions.length) patch.conditions = conditions;
  if (/\b(allerg\w*|react\w* to|no dey gree)\b/.test(t)) {
    const allergies = collect(t, ALLERGY_WORDS).yes.filter((a) => a !== 'other');
    if (allergies.length) patch.allergies = allergies;
  } else if (/\b((i'm|i am|i dey|she is|he is|she's|he's|dey|been|already|currently) (taking|take|on|using|use|took|drink)|i (took|take|use))\b/.test(t)) {
    const medicines = collect(t, MEDICINE_WORDS).yes;
    if (medicines.length) patch.medicines = medicines;
  }
  return patch;
}

const PIDGIN = /\b(abeg|dey|wetin|una|wey|abi|wahala|oya|pikin|make i|na so|e don|belle|no fit|i wan|dem|sabi|no gree)\b/;

/** An explicit choice always wins. Otherwise Pidgin words suggest Pidgin; nothing suggests switching back. */
export function parseLanguage(utterance: string): { lang: Lang; explicit: boolean } | undefined {
  const t = normalise(utterance);
  if (mention(t, /\b(pidgin|pigin|broken( english)?)\b/) === 'yes') return { lang: 'pcm', explicit: true };
  if (mention(t, /\benglish\b/) === 'yes') return { lang: 'en', explicit: true };
  return PIDGIN.test(t) ? { lang: 'pcm', explicit: false } : undefined;
}
