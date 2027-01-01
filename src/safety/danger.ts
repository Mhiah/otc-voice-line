// Danger signs, checked on everything the caller says, before anything else runs.
// Tuned to over-detect: a false alarm costs a clinic visit, a miss can cost a life.
import { mention, normalise } from './text.ts';
import type { DangerSign } from './types.ts';

const P: [DangerSign, RegExp][] = [
  ['chest_pain', /\bchest\b[^.,;!?]{0,25}\b(pain\w*|tight\w*|pressure|heavy|hurt\w*|squeez\w*|burst\w*)\b/],
  ['chest_pain', /\b(pain\w*|tightness|pressure|heaviness)\b[^.,;!?]{0,20}\bchest\b/],
  ['breathing', /\b(can't|cannot|cant|can not|couldn't|no fit|unable to|hardly|barely|struggling to|difficult to|hard to|not|isn't|no dey) (breathe?|breathing|catch (my|his|her) breath)\b/],
  ['breathing', /\b(trouble|difficulty|problem|hard time|wahala) (with |in |to |for )?(breath\w*)\b/],
  ['breathing', /\b(short|shortness|out) of breath\b|\bbreathless\b|\bgasping\b|\bbreath\w* (very |too )?(fast|hard|badly)\b|\bbreath (dey )?(seize|cut)\b/],
  ['breathing', /\b(lips?|face|tongue) (is |are |don |dey )?(turn(ing|ed)? )?blue\b/],
  ['fits', /\b(fits|seizures?|convuls\w*|having a fit|had a fit|jerking|giri)\b/],
  ['blood', /\b(vomit\w*|cough\w*|throw\w* up|spit\w*)\b[^.,;!?]{0,15}\bblood\b/],
  ['blood', /\bblood\b[^.,;!?]{0,25}\b(vomit|stool|poo|poop|shit|toilet|urine|pee|piss|cough)\b/],
  ['blood', /\b(bloody|black|tarry)\b (stool|poo|poop|shit|toilet|vomit|diarrh\w*)\b/],
  ['blood', /\b(stool|poo|poop|shit|toilet)\b[^.,;!?]{0,15}\b(blood\w*|black)\b/],
  ['blood', /\b(bleeding|blood)\b[^.,;!?]{0,20}\b(won't stop|no gree stop|not stopping|plenty|heavy|heavily|a lot|gushing)\b/],
  ['pregnancy_bleeding', /\b(pregnan\w*|belle|expecting)\b[^.;!?]{0,50}\b(bleed\w*|blood|spotting|water (broke|don break))\b/],
  ['pregnancy_bleeding', /\b(bleed\w*|blood|spotting)\b[^.;!?]{0,50}\b(pregnan\w*|carry belle|get belle|expecting)\b/],
  ['unconscious', /\b(unconscious|faint(ed|ing|s)?|passed out|collapsed?|blacked out|not waking|won't wake|no gree wake|can't wake|no dey wake|confused|very drowsy|too weak to (stand|sit|walk))\b/],
  ['stroke', /\b(face|mouth) (is |dey |has |don )?(droop\w*|twist\w*|bend)\b|\bslurr\w*|\b(one|left|right) side\b[^.,;!?]{0,20}\b(weak|numb|dead|paraly\w*)\b|\b(can't|cannot|no fit) (move|lift|raise) (my |his |her )?(arm|leg|hand)\b/],
  ['stroke', /\b(sudden\w*|can't|cannot|no fit|lost)\b[^.,;!?]{0,15}\b(see|sight|vision|speak|talk)\b/],
  ['stiff_neck', /\b(stiff neck|neck (is |dey )?(very )?(stiff|strong))\b/],
  ['swelling', /\b(face|lips?|tongue|throat|mouth)\b[^.,;!?]{0,15}\b(swell\w*|swollen|swole|clos(ing|ed))\b|\bswollen (face|lips?|tongue|throat)\b/],
  ['dehydration', /\b(sunken eyes|eyes (are |don )?(sunken|enter inside)|(not|no|hasn't|haven't) (\w+ )?(passed|passing|pass|dey) (any )?(urine|urinat\w*|piss|wee)|(can't|cannot|no fit) (keep anything down|drink|hold water))\b/],
  ['overdose', /\b(overdos\w*|took too many|swallow\w* (too many|all the|the whole|battery|kerosene|bleach|poison)|drank (kerosene|bleach|poison|sniper)|drink (kerosene|bleach|sniper)|poison\w*)\b/],
  ['self_harm', /\b(kill (myself|my self)|end my life|suicid\w*|want(s)? to die|wan die|harm (myself|my self)|hurt (myself|my self))\b/],
  ['severe_pain', /\b(worst (pain|headache)|unbearable|excruciating)\b|\b(severe|terrible|serious) (stomach|belly|abdominal|belle|head) ?(pain|ache)?\b/],
  ['baby_fever', /\b(newborn|new born|infant|baby|(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven) (day|week|month)s? old)\b[^.;!?]{0,50}\b(fever|hot|temperature)\b/],
  ['baby_fever', /\b(fever|hot|temperature)\b[^.;!?]{0,50}\b(newborn|new born|infant|(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven) (day|week|month)s? old)\b/],
];

export function detectDanger(utterance: string): DangerSign[] {
  const text = normalise(utterance);
  const found = new Set<DangerSign>();
  for (const [sign, pattern] of P) {
    if (mention(text, pattern) === 'yes') found.add(sign);
  }
  return [...found];
}

/** Danger phrases the caller mentioned only to deny, e.g. "no chest pain". */
export function deniesDanger(utterance: string): boolean {
  const text = normalise(utterance);
  const seen = P.map(([, pattern]) => mention(text, pattern));
  return seen.includes('no') && !seen.includes('yes');
}
