// Everything said on a check-back call. Fixed wording, never written by the LLM.
// Pidgin wording still needs a second fluent reader.
import { complaintNames, decisionSpeech } from '../flow/script.ts';
import { MEDICINES } from '../safety/engine.ts';
import type { Complaint, Lang } from '../safety/types.ts';
import type { FollowUpState, Result } from './flow.ts';
import type { CheckBack } from './plan.ts';

type Text = Record<Lang, string>;

export const SAY = {
  // Whoever picks up hears this, so it says nothing about health.
  greeting: {
    en: 'Hello. This is an automated call. Someone using this number asked me to call back. Was that you?',
    pcm: 'Hello. Na computer dey call you so. Person wey use this number tell me make I call back. Na you?',
  },
  tryLater: {
    en: 'Sorry to trouble you. Should I try again another time? Say yes or no.',
    pcm: 'Sorry say I disturb you. Make I try again another time? Talk yes or no.',
  },
  feeling: {
    en: 'How is it now: better, the same, or worse?',
    pcm: 'How e dey now: e don better, e still dey the same, or e don worse?',
  },
  danger: {
    en: 'Is there any chest pain, trouble breathing, fits, fainting, a stiff neck, or blood in vomit or stool? Say yes or no.',
    pcm: 'Chest pain dey, or e hard to breathe, or fits, or fainting, or stiff neck, or blood for vomit or shit? Talk yes or no.',
  },
  reaction: {
    en: 'Has there been any bad reaction since taking the medicine, such as a rash, swelling or vomiting? If it was not taken, say no.',
    pcm: 'Since you take the medicine, any bad reaction dey, like rash, swelling or vomiting? If you no take am, talk no.',
  },
  gone: {
    en: 'Has a doctor, clinic or pharmacist seen the person who is sick?',
    pcm: 'Doctor, clinic or pharmacist don see the person wey dey sick?',
  },
  noted: { en: 'Thank you for telling me.', pcm: 'Thank you say you tell me.' },
  again: { en: 'I will call again tomorrow. To stop these calls, say stop calling me.', pcm: 'I go call again tomorrow. If you no want the calls, talk stop calling me.' },
  goodbye: { en: 'Goodbye.', pcm: 'Bye bye.' },
} satisfies Record<string, Text>;

/** Longest time the suggested medicines may be taken, from the stored labels. */
export function maxDays(ids: readonly string[]): number | null {
  const days = MEDICINES.filter((m) => ids.includes(m.id)).map((m) => m.maxDays);
  return days.length ? Math.min(...days) : null;
}

/** What we remember. Only said after the caller confirms it was them. */
export function recall(c: CheckBack, daysAgo: number, lang: Lang): string {
  const en = lang === 'en';
  const when = daysAgo <= 1 ? (en ? 'Yesterday' : 'Yesterday') : en ? `${daysAgo} days ago` : `${daysAgo} days wey pass`;
  const what = c.complaints.length ? complaintNames(c.complaints as Complaint[], lang) : (en ? 'a health problem' : 'sickness');
  const names = MEDICINES.filter((m) => c.medicineIds.includes(m.id)).map((m) => m.name[lang]).join(en ? ' and ' : ' and ');
  const advice = c.first === 'suggested' && names
    ? (en ? `I told you about ${names}.` : `I tell you about ${names}.`)
    : c.first === 'emergency'
      ? (en ? 'I asked you to go to a hospital or clinic.' : 'I tell you make you go hospital or clinic.')
      : (en ? 'I asked you to see a pharmacist, clinic or doctor.' : 'I tell you make you see pharmacist, clinic or doctor.');
  return en ? `Thank you. ${when} you told me about ${what}. ${advice}` : `Thank you. ${when} you tell me about ${what}. ${advice}`;
}

const GO_NOW: ReadonlySet<Result> = new Set(['worse', 'emergency', 'bad_reaction', 'not_gone']);
export const isUrgent = (r: Result | null): boolean => r !== null && GO_NOW.has(r);

export function resultSpeech(s: FollowUpState, c: CheckBack, lang: Lang): string {
  const en = lang === 'en';
  const days = maxDays(c.medicineIds);
  switch (s.result) {
    case 'emergency':
      return decisionSpeech({ kind: 'emergency', signs: s.dangers }, {}, lang);
    case 'worse':
      return en
        ? 'I am sorry it is worse. Go to a clinic or hospital now. Do not buy another medicine first. Take any medicine you have been using with you, so they can see it.'
        : 'Sorry say e don worse. Go clinic or hospital now now. No buy another medicine first. Carry any medicine wey you dey take go, make them see am.';
    case 'bad_reaction':
      return en
        ? 'Stop the medicine. Go to a clinic or hospital now, and take the pack with you.'
        : 'Stop the medicine. Go clinic or hospital now now, and carry the pack go.';
    case 'not_gone':
      return en
        ? 'Please go to the nearest hospital or clinic now, even if it feels better. What you told me can be serious.'
        : 'Abeg go the nearest hospital or clinic now now, even if e be like say e don better. Wetin you tell me fit serious.';
    case 'see_doctor':
      return en
        ? 'Please see a pharmacist, clinic or doctor today, and do not take any more of the medicine until they say so. If it gets worse, go to a hospital straight away.'
        : 'Abeg see pharmacist, clinic or doctor today, and no take the medicine again until them talk say make you take am. If e worse, go hospital sharp sharp.';
    case 'same':
      if (s.first !== 'suggested' || days === null) {
        return en
          ? 'Keep to what the clinic or pharmacist told you. If it gets worse, go back straight away.'
          : 'Follow wetin the clinic or pharmacist tell you. If e worse, go back sharp sharp.';
      }
      return en
        ? `Do not take more than the dose I told you. Stop after ${days} days if it is not better, and see a doctor. If it gets worse, go to a clinic straight away.`
        : `No take pass the dose wey I tell you. If e no better after ${days} days, stop am and go see doctor. If e worse, go clinic sharp sharp.`;
    case 'better':
      return en
        ? 'I am glad. This was my last call about it, and I am deleting what you told me. If it comes back or gets worse, go to a clinic.'
        : 'I happy to hear am. I no go call you again for this one, and I dey delete wetin you tell me. If e come back or e worse, go clinic.';
    case 'try_later':
      return en ? 'All right.' : 'Okay.';
    case 'stopped':
      return en ? 'All right. I will not call this number again, and I am deleting what I kept.' : 'Okay. I no go call this number again, and I dey delete wetin I keep.';
    case null:
      return '';
  }
}
