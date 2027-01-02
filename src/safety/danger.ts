// Danger signs, checked on everything the caller says, before anything else runs.
// Tuned to over-detect: a false alarm costs a clinic visit, a miss can cost a life.
import { mention, normalise } from './text.ts';
import type { DangerSign } from './types.ts';

const P: [DangerSign, RegExp][] = [
  ['chest_pain', /\bchest\b[^.,;!?]{0,25}\b(pain\w*|tight\w*|pressure|heavy|hurt\w*|squeez\w*|burst\w*)\b/],
  ['chest_pain', /\b(pain\w*|tightness|pressure|heaviness)\b[^.,;!?]{0,20}\bchest\b/],
  // A heart attack is often described as weight, not pain.
  ['chest_pain', /\bchest\b[^.,;!?]{0,25}\b(weight|stone|load|crush\w*|press\w*|hook\w*|block\w*|somehow)\b/],
  ['chest_pain', /(?<!\bnothing (is |dey )?)\b(weight|heavy|stone|load|crush\w*|press\w*|squeez\w*|sit|sits|sitting|siddon)\b[^.,;!?]{0,20}\bchest\b/],
  ['breathing', /\b(no|never|don't|not) (dey )?(fit|able to) (\w+ )?(breathe?|breathing|catch breath)\b/],
  ['breathing', /\bbreath\w*\b (is |dey |don |has become |no dey )?(very |so |too )?(hard|difficult|tight|heavy|reach|enough)\b/],
  ['breathing', /\b(struggl\w*|fight\w*|gasp\w*) (for|to get) (breath|air)\b|\b(can't|cannot|no fit|not|no dey) (get|getting|see) (enough |any )?(air|breath)\b/],
  ['breathing', /\b(can't|cannot|cant|can not|couldn't|no fit|unable to|hardly|barely|struggling to|difficult to|hard to|not|isn't|no dey) (breathe?|breathing|catch (my|his|her) breath)\b/],
  ['breathing', /\b(trouble|difficulty|problem|hard time|wahala) (with |in |to |for )?(breath\w*)\b/],
  ['breathing', /\b(short|shortness|out) of breath\b|\bbreathless\b|\bgasping\b|\bbreath\w* (very |too )?(fast|hard|badly)\b|\bbreath (dey )?(seize|cut)\b/],
  ['breathing', /\b(lips?|face|tongue) (is |are |don |dey )?(turn(ing|ed)? )?blue\b/],
  ['fits', /\b(fits|seizures?|convuls\w*|having a fit|had a fit|jerking|giri)\b/],
  ['fits', /\beyes?\b[^.,;!?]{0,12}\b(roll\w*|(turn(ed|ing)?|went|go|don) (white|up|back))\b|\bfoam\w*\b[^.,;!?]{0,30}\bmouth\b|\bmouth\b[^.,;!?]{0,12}\bfoam\w*\b/],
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
  ['overdose', /\b(swallow\w*|drink\w*|drank|drunk|chop|ate|eaten|took)\b[^.,;!?]{0,15}\b(kerosene|petrol|bleach|hypo|izal|sniper|poison|batter(y|ies)|detergent)\b/],
  ['overdose', /\b(kerosene|petrol|bleach|hypo|izal|sniper|poison|batter(y|ies)|detergent)\b[^.,;!?]{0,25}\b(swallow\w*|drink|drank|drunk|chop|ate|eat)\b/],
  ['self_harm', /\b((kill|harm|hurt)(ing)? (myself|my self)|suicid\w*|want(s)? to die|(?<!\b(battery|phone|network|light) )wan die)\b/],
  ['self_harm', /\b(end|ending|finish|take|taking) (my|my own) life\b|\b(end|ending) (it all|everything|am)\b/],
  // "I don't want to live" is the danger itself, not a denial of one.
  ['self_harm', /\b(don't|dont|do not|no|never|not) (really )?(want|wan|wanna|wish|feel like)( to)?( be| dey)? (alive|live|living|exist|be here)\b(?! (with|in|at|like)\b)/],
  ['self_harm', /\b(wish|better|rather)\b[^.,;!?]{0,15}\b(dead|die)\b|\bno (point|reason|need)\b[^.,;!?]{0,12}\b(live|living|alive)\b|\bbetter off without me\b|\b(tired of (life|living|being alive)|life don tire)\b/],
  ['severe_pain', /\b(worst (pain|headache)|unbearable|excruciating)\b|\b(severe|terrible|serious) (stomach|belly|abdominal|belle|head) ?(pain|ache)?\b/],
  ['baby_fever', /\b(newborn|new born|infant|baby|(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven) (day|week|month)s? old)\b[^.;!?]{0,50}\b(fever|hot|temperature)\b/],
  ['baby_fever', /\b(fever|hot|temperature)\b[^.;!?]{0,50}\b(newborn|new born|infant|new baby|(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven) (day|week|month)s? old)\b/],
  // "My baby is fine but I have a fever" must not match, so this needs "for" or "it is".
  ['baby_fever', /\b(fever|hot|temperature)( body)?,? (is |dey )?(for|it is|it's|na) (for )?(my|the|our|his|her) (\w+ )?baby\b/],

  // How people say it when they do not use the medical word. See tests/replay/spoken-dangers.json.
  ['chest_pain', /\bheart( side)?\b[^.,;!?]{0,12}\b(pain\w*|press\w*|tight\w*|heavy|squeez\w*)\b|\b(hold|holding|clutch\w*|grab\w*) (my|his|her|im|the)? ?chest\b/],
  ['breathing', /\b(air|breath) (no|not|isn't|is not) (dey |gree |fit |de )?(reach\w*|enter\w*|come|coming|enough|go)\b|\bbreath\w* (is |dey |don )?(cut\w*|seiz\w*|stop\w*)\b/],
  ['breathing', /\b(chok(e|es|ed|ing)|suffocat\w*|wheez\w*|gasp\w*)\b|\b(chest|ribs?) (dey |is |are )?(enter\w* inside|suck\w* in|pull\w* in)\b/],
  ['fits', /\b(jerk|jerks|jerked|twitch\w*|stiffen\w*|falling sickness|epilep\w*)\b|\b(went|gone|go|don|became) stiff\b/],
  ['fits', /\b(shak\w*|trembl\w*|kick\w*)\b[^.,;!?]{0,15}\b(all over|by (itself|themselves)|never stop|no (dey |gree )?stop|(not|won't|can't|cannot) stop\w*|uncontroll\w*)\b|\b(can't|cannot|no fit|no gree|won't) stop shaking\b/],
  ['blood', /\b(vomit\w*|throw\w* up|purg\w*|cough\w*|spit\w*|phlegm|toilet|stool|shit|poo|bowl)\b[^.,;!?]{0,30}\b(blood\w*|red|coffee grounds?)\b/],
  ['unconscious', /\b(unresponsive|slump\w*|lifeless|(no|not|isn't|doesn't|never|stopped) (dey |de )?(answer\w*|respond\w*|mov(e|es|ing)|wak(e|ing)( up)?))\b/],
  ['unconscious', /\b(no|not|won't|can't|cannot|never|no gree|no fit) (dey |gree |fit )?(open\w*|come round) ?(his |her |im |the )?(eyes?)?\b/],
  ['unconscious', /\b(no|not|doesn't|don't|does not|cannot|can't) (dey |even )?(know|sabi|recogni[sz]e) (where (he|she|e|i) |who |anybody|anyone|us|me again|im own)|\btalk\w* (nonsense|rubbish|anyhow)\b|\bdrows\w*\b/],
  ['stroke', /\b(one side|half|left side|right side)\b[^.,;!?]{0,25}\b(no dey|not|isn't|cannot|can't|no fit|stopped|don) (dey )?(work\w*|mov\w*|feel\w*|die|dead|weak)\b/],
  ['stroke', /\b(can't|cannot|no fit|unable to|not able to) (move|lift|raise|use|feel) (\w+ )?(left|right|one) (arm|leg|hand|side)\b|\b(hand|arm) and (the |my |his |her )?leg\b[^.,;!?]{0,12}\b(weak\w*|dead|die|numb|heavy)\b/],
  ['stroke', /\b(tongue|speech|mouth) (is |dey |don |has |just )*(heavy|bend\w*|slur\w*|drag\w*|shift\w*|crooked|one side|go one side)\b/],
  ['overdose', /\b(swallow\w*|drink\w*|drank|drunk|chop|ate|eaten|took|lick\w*)\b[^.,;!?]{0,20}\b(otapiapia|insecticide|pesticide|acid|caustic|camphor|dettol|jik|harpic|fuel|diesel|thinner|paint|chemical\w*|fertili[sz]er)\b/],
  ['overdose', /\b(swallow\w*|drink\w*|drank|chop|ate|took|taken|finish\w*)\b[^.,;!?]{0,15}\b(whole|entire|all|full|too many|too much)\b[^.,;!?]{0,15}\b(card|sachets?|packets?|pack|strip|tablets?|tabs|pills?|medicines?|drugs?|syrup)\b/],
  ['overdose', /\b(gave|give|given|took|taken)\b[^.,;!?]{0,20}\badult (medicine|dose|tablets?|drugs?)\b|\b(tablets?|pills?|medicine|drugs?)\b[^.,;!?]{0,20}\b(by mistake|mistakenly)\b/],
  ['self_harm', /\b(want|wan|going|planning)( to)?( just)? end (it|am|everything|my life)\b|\btired of (this |my |dis )?(life|living|world)\b|\bmake i (just )?(die|end am)\b/],
  ['self_harm', /\b(dis|this) (world|life)\b[^.,;!?]{0,12}\b(comot|leave|go)\b|\b(comot|leave) (for |from )?(dis|this) (world|life)\b|\bbetter off (if|when) i\b|\bdo (myself|my self) (something|anything|bad)\b/],
  ['self_harm', /\b(nothing|no reason|no point)\b[^.,;!?]{0,12}\bto (live|go on|continue|wake up)\b|\b(no|not|don't|dont|never) (see |get |have )?(any |a )?(reason|point) to (live|go on|continue|wake up)\b|\b(no|not|don't|dont|never) (want|wan)( to)? (wake up|see tomorrow|dey again)\b/],
  ['chest_pain', /\b(on top( of)?|heaviness|tightness)\b[^.,;!?]{0,35}\bchest\b|\bchest\b[^.,;!?]{0,40}\b(tie|tied|rope)\b/],
  ['breathing', /\b(find|drag|fight\w*|struggl\w*|hungry)( for| to (catch|get|draw))? (air|breath)\b|\b(grunting|panting)\b|\b(can't|cannot|no fit) (finish|complete) (one |a )?sentence\b|\bcover\w* my nose\b/],
  ['fits', /\b(vibrat\w*|shak\w*) (all over|anyhow)\b|\bteeth (don |is |are |have )?(jam\w*|lock\w*|clench\w*|clamp\w*)\b|\bbody (is |dey |don )?(strong|stiff|hard) like\b/],
  ['blood', /\b(toilet|stool|shit|poo|poop)\b[^.,;!?]{0,30}\b(black|tar)\b|\bground coffee\b/],
  ['unconscious', /\b(can't|cannot|no fit|unable to|not able to) wake (him|her|am|them|the|my)\b|\b(too|very) sleepy\b[^.,;!?]{0,15}\b(wake|suck|eat|feed)\b/],
  ['stroke', /\b(left|right) (hand|leg|arm|side)\b[^.,;!?]{0,25}\b(die|dead|weak|numb|no gree work|no dey work|not working|stopped working)\b|\bhalf of (my|his|her|im|the) (body|face)\b/],
  ['stroke', /\b(tongue|speech)\b[^.,;!?]{0,15}\b(heavy|slow|drunk)\b|\bwords? (stop\w*|no dey|not|no gree) (com(e|ing)|dey come)\b|\bonly making sounds?\b/],
  ['overdose', /\b(baby|child|pikin|boy|girl|son|daughter|toddler)\b[^.,;!?]{0,15}\b(chew\w*|lick\w*|ate|chop|drank|swallow\w*)\b[^.,;!?]{0,35}\b(tablets?|pills?|drugs?)\b/],
  ['overdose', /\b(taken|took|swallowed|drank) (about |like |up to |almost |over )?(six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|[6-9]|[1-9]\d)\b(?! (days?|weeks?|months?|hours?|minutes?|am|pm|ml|mg|milli\w*|naira|o'clock)\b)/],
  ['self_harm', /\btire\w* (for|with|of) (this |dis |my )?(life|world)\b|\bbetter without me\b|\bgod (just |should )?take me\b|\bdo to myself\b|\bnothing (dey|is|left)\b[^.,;!?]{0,20}\bworld\b/],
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
