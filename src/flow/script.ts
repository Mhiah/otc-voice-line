// Everything the caller hears that matters, in English and Nigerian Pidgin.
// The LLM never writes any of this. Pidgin wording still needs a second fluent reader.
import type {
  Allergy, Answers, Complaint, Condition, DangerSign, Decision, Dose, Lang, Medicine, MedicineGroup, Slot,
} from '../safety/types.ts';

type Text = Record<Lang, string>;

export const LINES = {
  greeting: {
    en: 'Hello. I am an automated health line, not a doctor. I ask some safety questions, then I can tell you about a medicine you can buy without a prescription. If it is an emergency, go to the nearest hospital now. Should I speak English or Pidgin?',
    pcm: 'Hello. I be computer health line, I no be doctor. I go ask you some safety question, then I fit tell you medicine wey you fit buy without prescription. If na emergency, go the nearest hospital now. Make I speak English or Pidgin?',
  },
  reask: { en: 'Sorry, I did not get that.', pcm: 'Sorry, I no hear that one well.' },
  noted: { en: 'Thank you, I will come to that.', pcm: 'I don hear you, we go reach that one.' },
  refuseRestricted: {
    en: 'I cannot suggest that one. It needs a doctor or a pharmacist to check you first.',
    pcm: 'I no fit tell you to buy that one. Doctor or pharmacist must check you first.',
  },
  silence: { en: 'Are you still there?', pcm: 'You still dey there?' },
  silenceEnd: {
    en: 'I cannot hear you, so I will end the call. Please call again. If you feel very sick, go to a hospital now.',
    pcm: 'I no dey hear you, so I go end the call. Abeg call again. If body dey do you badly, go hospital now.',
  },
  interrupted: { en: 'You cut in before the important part, so let me say it again.', pcm: 'You talk before I finish the important part, make I talk am again.' },
  changed: { en: 'Thank you for telling me. That changes my answer.', pcm: 'Thank you say you tell me. That one change my answer.' },
  askSms: { en: 'Should I send you a text message with all this, to show at the chemist?', pcm: 'Make I send you text message with everything, so you go show the chemist?' },
  askCheckBack: { 
    en: 'Can I call you back over the next 3 days to ask how you are? I would keep your number and what you told me until then.',
    pcm: 'I fit call you back inside the next 3 days to ask how body dey? I go keep your number and wetin you tell me till then.',
  },
  willCall: { en: 'I will call you tomorrow.', pcm: 'I go call you tomorrow.' },
  forgotten: { en: 'Done. I will not call you again, and I have deleted what I kept.', pcm: 'I don do am. I no go call you again, and I don delete wetin I keep.' },
  askHeard: { en: 'Did you hear all of that? Say no and I will repeat it.', pcm: 'You hear everything? Talk no make I talk am again.' },
  repeat: { en: 'I will say it again.', pcm: 'Make I talk am again.' },
  trouble: { en: 'Sorry, something went wrong on my side. Please say that again.', pcm: 'Sorry, something spoil for my side. Abeg talk am again.' },
  timeUp: {
    en: 'I have to end this call now. Please call again. If you feel very sick, go to a hospital now.',
    pcm: 'I must end this call now. Abeg call again. If body dey do you badly, go hospital now.',
  },
  goodbye: {
    en: 'Thank you for calling. If anything gets worse, go to a clinic straight away. Goodbye.',
    pcm: 'Thank you say you call. If e worse, go clinic sharp sharp. Bye bye.',
  },
} satisfies Record<string, Text>;

export const QUESTIONS: Record<Slot, Text> = {
  complaints: { en: 'What is the problem today?', pcm: 'Wetin dey do you today?' },
  durationDays: { en: 'How many days has it been going on?', pcm: 'How many days e don dey do you?' },
  ageYears: { en: 'How old is the person who is sick?', pcm: 'The person wey dey sick, how many years e be?' },
  pregnancy: {
    en: 'Is the person pregnant or breastfeeding? If it does not apply, say no.',
    pcm: 'The person get belle or dey breastfeed? If e no concern am, talk no.',
  },
  allergies: {
    en: 'Has any medicine or food ever given them a bad reaction? Tell me which one, or say none.',
    pcm: 'Any medicine or food don ever do them bad reaction? Tell me which one, or talk none.',
  },
  conditions: {
    en: 'Do they have any health condition, such as ulcer, high blood pressure, diabetes, asthma, or a kidney, liver or heart problem? Tell me which, or say none.',
    pcm: 'They get any sickness like ulcer, high blood pressure, diabetes, asthma, or kidney, liver or heart problem? Tell me which one, or talk none.',
  },
  medicines: {
    en: 'Are they taking any other medicine now, even herbal medicine? Tell me which, or say none.',
    pcm: 'They dey take any other medicine now, even agbo? Tell me which one, or talk none.',
  },
  dangerCheck: {
    en: 'First, is there any chest pain, trouble breathing, fits, fainting, a stiff neck, or blood in vomit or stool? Say yes or no.',
    pcm: 'First one. Chest pain dey, or e hard to breathe, or fits, or fainting, or stiff neck, or blood for vomit or shit? Talk yes or no.',
  },
};

const COMPLAINT: Record<Complaint, Text> = {
  headache: { en: 'headache', pcm: 'headache' },
  fever: { en: 'fever', pcm: 'fever' },
  body_pain: { en: 'body pain', pcm: 'body pain' },
  toothache: { en: 'toothache', pcm: 'tooth pain' },
  period_pain: { en: 'period pain', pcm: 'menses pain' },
  cold: { en: 'a cold', pcm: 'cold and catarrh' },
  sneezing_allergy: { en: 'sneezing or itchy eyes', pcm: 'sneezing or eye scratching' },
  itching: { en: 'itching', pcm: 'body scratching' },
  diarrhoea: { en: 'diarrhoea', pcm: 'running belle' },
  heartburn: { en: 'heartburn', pcm: 'heartburn' },
  other: { en: 'another problem', pcm: 'another problem' },
};
const CONDITION: Record<Condition, Text> = {
  ulcer: { en: 'ulcer', pcm: 'ulcer' }, hypertension: { en: 'high blood pressure', pcm: 'high blood pressure' },
  diabetes: { en: 'diabetes', pcm: 'diabetes' }, asthma: { en: 'asthma', pcm: 'asthma' },
  kidney: { en: 'a kidney problem', pcm: 'kidney problem' }, liver: { en: 'a liver problem', pcm: 'liver problem' },
  heart: { en: 'a heart problem', pcm: 'heart problem' }, epilepsy: { en: 'epilepsy', pcm: 'epilepsy' },
  sickle_cell: { en: 'sickle cell', pcm: 'sickle cell' }, hiv: { en: 'HIV', pcm: 'HIV' },
  other: { en: 'another condition', pcm: 'another sickness' },
};
const ALLERGY: Record<Allergy, Text> = {
  nsaid: { en: 'pain relief tablets', pcm: 'pain tablet' }, paracetamol: { en: 'fever tablets', pcm: 'fever tablet' },
  penicillin: { en: 'penicillin type medicine', pcm: 'penicillin type medicine' }, sulfa: { en: 'sulfa medicine', pcm: 'sulfa medicine' },
  food: { en: 'a food or dust allergy', pcm: 'food or dust allergy' }, other: { en: 'another medicine', pcm: 'another medicine' },
};
const GROUP: Record<MedicineGroup, Text> = {
  paracetamol: { en: 'a fever or pain tablet', pcm: 'fever or pain tablet' }, nsaid: { en: 'a pain relief medicine', pcm: 'pain medicine' },
  blood_thinner: { en: 'a blood thinner', pcm: 'blood thinner' }, bp_medicine: { en: 'blood pressure medicine', pcm: 'blood pressure medicine' },
  diabetes_medicine: { en: 'diabetes medicine', pcm: 'diabetes medicine' }, antimalarial: { en: 'malaria medicine', pcm: 'malaria medicine' },
  antibiotic: { en: 'an antibiotic', pcm: 'antibiotic' }, antacid: { en: 'stomach acid medicine', pcm: 'ulcer medicine' },
  antihistamine: { en: 'allergy medicine', pcm: 'allergy medicine' }, vitamins: { en: 'vitamins', pcm: 'vitamins' },
  herbal: { en: 'herbal medicine', pcm: 'agbo' }, other: { en: 'another medicine', pcm: 'another medicine' },
};
const SIGN: Record<DangerSign, Text> = {
  chest_pain: { en: 'chest pain', pcm: 'chest pain' }, breathing: { en: 'trouble breathing', pcm: 'hard breathing' },
  fits: { en: 'fits', pcm: 'fits' }, blood: { en: 'bleeding', pcm: 'bleeding' },
  baby_fever: { en: 'fever in a baby', pcm: 'hot body for small baby' },
  pregnancy_bleeding: { en: 'bleeding in pregnancy', pcm: 'bleeding with belle' },
  pregnancy_warning: { en: 'fever or headache in pregnancy', pcm: 'fever or headache with belle' },
  unconscious: { en: 'fainting or confusion', pcm: 'fainting or confusion' },
  stroke: { en: 'signs of a stroke', pcm: 'sign of stroke' }, stiff_neck: { en: 'a stiff neck', pcm: 'stiff neck' },
  swelling: { en: 'swelling of the face or throat', pcm: 'face or throat wey swell' },
  dehydration: { en: 'signs of losing too much water', pcm: 'sign say water don finish for body' },
  overdose: { en: 'taking too much of something harmful', pcm: 'say person swallow wetin dey harmful' },
  self_harm: { en: 'thoughts of harming yourself', pcm: 'thinking to harm yourself' },
  severe_pain: { en: 'very severe pain', pcm: 'very serious pain' },
  unspecified: { en: 'a danger sign', pcm: 'danger sign' },
};

const join = (items: string[], lang: Lang) =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} ${lang === 'en' ? 'and' : 'and'} ${items.at(-1)}`;

export const complaintNames = (items: readonly Complaint[], lang: Lang): string => join(items.map((c) => COMPLAINT[c][lang]), lang);

function spokenAge(age: number, lang: Lang): string {
  if (age >= 1) return `${Math.floor(age)} ${lang === 'en' ? (Math.floor(age) === 1 ? 'year old' : 'years old') : 'years'}`;
  return lang === 'en' ? 'a baby under 1 year' : 'baby wey never reach 1 year';
}

/** Repeats the answers so a misheard one can be caught before the rules run. */
export function readBack(a: Partial<Answers>, lang: Lang): string {
  const unsure = lang === 'en' ? 'not sure' : 'no sure';
  const none = lang === 'en' ? 'none' : 'none';
  const list = <T extends string>(v: readonly T[] | 'unknown' | undefined, names: Record<T, Text>) =>
    v === undefined || v === 'unknown' ? unsure : v.length ? join(v.map((x) => names[x][lang]), lang) : none;
  const age = typeof a.ageYears === 'number' ? spokenAge(a.ageYears, lang) : unsure;
  const days = typeof a.durationDays === 'number'
    ? a.durationDays === 0 ? (lang === 'en' ? 'since today' : 'since today') : `${a.durationDays} ${a.durationDays === 1 ? 'day' : 'days'}` : unsure;
  const preg = a.pregnancy === 'pregnant' ? (lang === 'en' ? 'yes, pregnant' : 'yes, get belle')
    : a.pregnancy === 'breastfeeding' ? (lang === 'en' ? 'breastfeeding' : 'dey breastfeed') : a.pregnancy === 'no' ? 'no' : unsure;
  const facts = lang === 'en'
    ? `Problem: ${list(a.complaints, COMPLAINT)}, for ${days}. Age: ${age}. Pregnant or breastfeeding: ${preg}. Allergies: ${list(a.allergies, ALLERGY)}. Conditions: ${list(a.conditions, CONDITION)}. Other medicines: ${list(a.medicines, GROUP)}.`
    : `Problem: ${list(a.complaints, COMPLAINT)}, for ${days}. Age: ${age}. Belle or breastfeeding: ${preg}. Allergy: ${list(a.allergies, ALLERGY)}. Sickness: ${list(a.conditions, CONDITION)}. Other medicine: ${list(a.medicines, GROUP)}.`;
  return lang === 'en' ? `Let me check I heard you. ${facts} Is that right?` : `Make I check say I hear you well. ${facts} E correct?`;
}

/** Every number here is read from the stored dose record. */
export function doseSentence(m: Medicine, d: Dose, lang: Lang): string {
  const plural = (n: number) => (lang === 'en' && n !== 1 ? `${m.unit[lang]}s` : m.unit[lang]);
  const amount = d.amountMin === d.amountMax
    ? `${d.amountMin} ${plural(d.amountMin)}`
    : `${d.amountMin} ${lang === 'en' ? 'to' : 'to'} ${d.amountMax} ${plural(d.amountMax)}`;
  const parts: string[] = [];
  if (d.timesPerDay === null) {
    parts.push(lang === 'en' ? `Drink ${amount} over one day, in small sips` : `Drink ${amount} inside one day, small small`);
  } else if (d.timesPerDay === 1) {
    parts.push(lang === 'en' ? `Take ${amount}, one time a day` : `Take ${amount}, one time for one day`);
  } else {
    parts.push(lang === 'en' ? `Take ${amount}, up to ${d.timesPerDay} times a day` : `Take ${amount}, no pass ${d.timesPerDay} times for one day`);
    if (d.minHoursBetween !== null) {
      parts.push(lang === 'en' ? `Wait at least ${d.minHoursBetween} hours between doses` : `Wait at least ${d.minHoursBetween} hours before you take another one`);
    }
    if (d.maxPer24h !== null) {
      parts.push(lang === 'en' ? `Never more than ${d.maxPer24h} ${plural(d.maxPer24h)} in 24 hours` : `No pass ${d.maxPer24h} ${plural(d.maxPer24h)} inside 24 hours`);
    }
  }
  return `${parts.join('. ')}.`;
}

export const GENUINE: Text = {
  en: 'Before you pay, find the NAFDAC number on the pack and search for it on the NAFDAC Greenbook website, or ask the pharmacist to. If the pack has a scratch panel, scratch it and text the code to the short number printed on the pack.',
  pcm: 'Before you pay, find the NAFDAC number for the pack and check am for NAFDAC Greenbook website, or tell the pharmacist make e check am. If the pack get scratch panel, scratch am and text the code to the short number wey dey the pack.',
};

export function decisionSpeech(d: Decision, a: Partial<Answers>, lang: Lang): string {
  const en = lang === 'en';
  if (d.kind === 'emergency') {
    const signs = join(d.signs.map((s) => SIGN[s][lang]), lang);
    const selfHarm = d.signs.includes('self_harm')
      ? (en ? ' Please stay with someone you trust until you get there.' : ' Abeg stay with person wey you trust till you reach there.') : '';
    return en
      ? `You mentioned ${signs}. That can be serious. Go to the nearest hospital or clinic now. In Nigeria you can also call 112. Do not buy medicine for this first.${selfHarm}`
      : `You talk about ${signs}. That one fit serious. Go the nearest hospital or clinic now now. For Nigeria you fit call 112 too. No buy medicine for this one first.${selfHarm}`;
  }
  if (d.kind === 'refer') {
    const long = d.reasons.includes('too_long');
    return en
      ? `${long ? 'This has gone on too long for a medicine from the shop.' : 'I cannot safely suggest a medicine for this.'} Please see a pharmacist, clinic or doctor today, and tell them everything you told me.`
      : `${long ? 'This one don tey pass wetin shop medicine fit handle.' : 'I no fit tell you any medicine for this one safely.'} Abeg see pharmacist, clinic or doctor today, and tell them everything wey you tell me.`;
  }
  const fever = Array.isArray(a.complaints) && a.complaints.includes('fever');
  const items = d.items.map(({ medicine: m, dose, for: c }) => {
    const what = join(c.map((x) => COMPLAINT[x][lang]), lang);
    return en
      ? `For ${what}, you can ask for ${m.name.en}. ${doseSentence(m, dose, lang)} Stop after ${m.maxDays} days if it is not better, and see a doctor. ${m.warning.en}`
      : `For ${what}, you fit ask for ${m.name.pcm}. ${doseSentence(m, dose, lang)} If e no better after ${m.maxDays} days, stop am and go see doctor. ${m.warning.pcm}`;
  });
  const malaria = fever ? (en ? ' Fever can be malaria, so ask for a malaria test today.' : ' Fever fit be malaria, so do malaria test today.') : '';
  return `${items.join(' ')}${malaria} ${GENUINE[lang]}`;
}

/** What to ask at the counter. Used on the call and in the text message. */
export function chemistQuestions(d: Decision, lang: Lang): string[] {
  const en = lang === 'en';
  const qs = d.kind === 'suggest'
    ? [
        en ? 'Is this safe with my conditions and other medicines?' : 'This one safe with my sickness and my other medicine?',
        en ? 'Can you show me the NAFDAC number and expiry date?' : 'Show me the NAFDAC number and expiry date?',
        en ? 'Is the dose on this pack the same as in my message?' : 'The dose for this pack na the same as my message?',
      ]
    : [
        en ? 'Do I need a test or a doctor today?' : 'I need test or doctor today?',
        en ? 'Which clinic is open near here?' : 'Which clinic dey open near here?',
      ];
  return qs;
}

/** Text message, built from the record. No name or phone number is included. */
export function smsSummary(a: Partial<Answers>, d: Decision, lang: Lang): string {
  const facts = readBack(a, lang).replace(/^[^.]*\. /, '').replace(/ (Is that right|E correct)\?$/, '');
  const head = d.kind === 'emergency' ? (lang === 'en' ? 'GO TO A HOSPITAL OR CLINIC NOW.' : 'GO HOSPITAL OR CLINIC NOW NOW.') : '';
  const label = lang === 'en' ? 'Ask:' : 'Ask dem:';
  const check = d.kind === 'suggest' ? '\ngreenbook.nafdac.gov.ng' : '';
  return `${head ? `${head}\n` : ''}${facts}\n\n${decisionSpeech(d, a, lang)}\n\n${label}\n- ${chemistQuestions(d, lang).join('\n- ')}${check}`;
}
