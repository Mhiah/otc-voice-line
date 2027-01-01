// One check-back conversation. Like CallSession, it knows nothing about phones.
import { LINES } from '../flow/script.ts';
import type { Interpreter, Reply } from '../flow/session.ts';
import { asksForRestricted, parseDisclosure, parseLanguage, parseSlot, wantsNoCalls, yesNo } from '../flow/understand.ts';
import { detectDanger } from '../safety/danger.ts';
import { MEDICINES } from '../safety/engine.ts';
import { guardProposal } from '../safety/guard.ts';
import { mention, normalise } from '../safety/text.ts';
import type { Answers, Lang, MedicineGroup } from '../safety/types.ts';
import { next, start } from './flow.ts';
import type { FirstOutcome, FollowUpEvent, FollowUpState, Result } from './flow.ts';
import { LAST_DAY } from './plan.ts';
import type { CheckBack } from './plan.ts';
import { SAY, isUrgent, maxDays, recall, resultSpeech } from './script.ts';

/** Safe to publish: categories only. */
export interface CheckBackRecord {
  kind: 'checkBack';
  day: number;
  firstOutcome: FirstOutcome;
  outcome: Result | 'incomplete' | 'unreached';
  language: Lang;
}

const MAX_SILENCES = 3;
const WORSE = /\b(worse|worst|worsen\w*|bad pass|more (serious|painful|pain)|(pain|e) (don )?(increase\w*|pass before|strong pass))\b/;
const BETTER = /\b(better|fine|well|gone|stopped|recovered|healed|improv\w*|ok now|okay now|no dey (pain|worry|do) me again|e don go)\b/;
const SAME = /\b(same|no change|not changed|no different|still (dey|there|paining|pains|hurts|hurting|have|has|is)|as before)\b/;
const REACTION = /\b(rash|hives|reaction)\b/;
const REACTION_ANSWER = /\b(rash|hives|reaction|swell\w*|swollen|itch\w*|vomit\w*|throw\w* up|threw up|dizz\w*)\b/;

/** When someone says two things, the less hopeful one counts. */
export function parseFeeling(utterance: string): 'better' | 'same' | 'worse' | undefined {
  const t = normalise(utterance);
  if (mention(t, WORSE) === 'yes') return 'worse';
  const better = mention(t, BETTER);
  if (better === 'no' || mention(t, SAME) !== undefined) return 'same';
  return better === 'yes' ? 'better' : undefined;
}

const OWN_GROUP: Record<string, MedicineGroup> = {
  'paracetamol-500-tablet': 'paracetamol', 'paracetamol-120-suspension': 'paracetamol', 'ibuprofen-200-tablet': 'nsaid',
  'loratadine-10-tablet': 'antihistamine', 'alginate-antacid-liquid': 'antacid',
};

/** Does this new fact rule out a medicine we already told them about? */
export function risky(patch: Partial<Answers>, medicineIds: readonly string[]): boolean {
  const all = <T>(given: readonly T[] | 'unknown' | undefined, ok: readonly T[]) => !Array.isArray(given) || given.every((x) => ok.includes(x));
  return MEDICINES.filter((m) => medicineIds.includes(m.id)).some((m) =>
    (patch.pregnancy === 'pregnant' && !m.okInPregnancy) || (patch.pregnancy === 'breastfeeding' && !m.okInBreastfeeding) ||
    !all(patch.conditions, m.okWithConditions) || !all(patch.allergies, m.okWithAllergies) ||
    !all(patch.medicines, [...m.okWithMedicines, ...medicineIds.flatMap((id) => OWN_GROUP[id] ?? [])]));
}

export class FollowUpSession {
  lang: Lang;
  private state: FollowUpState;
  private readonly about: CheckBack;
  private readonly daysAgo: number;
  private readonly interpreter: Interpreter | undefined;
  private silences = 0;
  private repeat = false;

  constructor(o: { about: CheckBack; daysAgo: number; interpreter?: Interpreter }) {
    this.about = o.about;
    this.daysAgo = o.daysAgo;
    this.interpreter = o.interpreter;
    this.lang = o.about.lang;
    const limit = maxDays(o.about.medicineIds);
    this.state = start(o.about.first, limit !== null && o.about.day >= limit);
  }

  get step(): FollowUpState['step'] { return this.state.step; }
  get result(): Result | null { return this.state.result; }

  greet(): Reply { return this.reply(SAY.greeting[this.lang]); }

  async handle(utterance: string, signal?: AbortSignal): Promise<Reply> {
    this.silences = 0;
    const chosen = parseLanguage(utterance);
    if (chosen?.explicit) this.lang = chosen.lang;

    // Danger signs first, from plain code, whoever is speaking and even after the goodbye.
    const signs = detectDanger(utterance);
    if (signs.some((d) => !this.state.dangers.includes(d))) return this.move({ type: 'DANGER', signs });
    if (this.step === 'done') {
      if (!this.repeat) return this.reply(SAY.goodbye[this.lang], true);
      this.repeat = false;
      return this.ending(LINES.interrupted[this.lang]);
    }
    if (wantsNoCalls(utterance)) return this.move({ type: 'STOP' });

    const event = this.read(utterance);
    const simple = event.type !== 'UNCLEAR' && utterance.trim().split(/\s+/).length <= 4;
    const proposal = guardProposal(simple ? null : await this.ask(utterance, signal), null);
    signal?.throwIfAborted();
    if (proposal.dangers.length) return this.move({ type: 'DANGER', signs: proposal.dangers });
    if (!this.confirmed) return this.move(event);

    if (this.about.first === 'suggested') {
      if (mention(normalise(utterance), REACTION) === 'yes') return this.move({ type: 'REACTION' });
      if (risky(parseDisclosure(utterance), this.about.medicineIds)) {
        this.state = next(this.state, { type: 'RISK' });
        if (event.type === 'UNCLEAR') return this.reply(`${SAY.noted[this.lang]} ${this.question()}`);
      }
    }
    if (asksForRestricted(utterance) && event.type === 'UNCLEAR') {
      return this.reply(`${LINES.refuseRestricted[this.lang]} ${this.question()}`);
    }
    return this.move(event, proposal.say ?? '');
  }

  interrupt(): void { if (this.step === 'done') this.repeat = true; }

  silence(): Reply {
    this.silences += 1;
    if (this.silences >= MAX_SILENCES) return this.reply(SAY.goodbye[this.lang], true);
    return this.reply(`${LINES.silence[this.lang]} ${this.question()}`.trim());
  }

  sms(): null { return null; }

  record(): CheckBackRecord {
    return { kind: 'checkBack', day: this.about.day, firstOutcome: this.about.first, outcome: this.result ?? 'incomplete', language: this.lang };
  }

  private get confirmed(): boolean { return this.step !== 'identity' && this.step !== 'tryLater'; }

  private read(utterance: string): FollowUpEvent {
    const t = normalise(utterance);
    const yes = yesNo(utterance);
    const answer = (v: boolean | undefined): FollowUpEvent => ({ type: v === undefined ? 'UNCLEAR' : v ? 'YES' : 'NO' });
    switch (this.step) {
      case 'identity':
        if (/\b(not me|no be me|wasn't me|wrong (number|person)|someone else)\b/.test(t)) return { type: 'NO' };
        if (yes === undefined && /\b(na me|it's me|it is me|it was me|that was me|speaking|i did|i called)\b/.test(t)) return { type: 'YES' };
        return answer(yes);
      case 'feeling': {
        const value = parseFeeling(utterance);
        return value ? { type: 'FEELING', value } : { type: 'UNCLEAR' };
      }
      case 'danger': // A "no" must clear the whole list, as on the first call.
        return yes === true ? { type: 'YES' } : { type: parseSlot('dangerCheck', utterance) === 'none' ? 'NO' : 'UNCLEAR' };
      case 'last': {
        if (this.about.first === 'suggested') {
          const seen = mention(t, REACTION_ANSWER);
          return seen === 'yes' ? { type: 'YES' } : answer(yes ?? (seen === 'no' ? false : undefined));
        }
        if (yes === undefined && /\b(i|we|she|he) (went|don go|saw)\b/.test(t)) return { type: 'YES' };
        return answer(yes);
      }
      default:
        return answer(yes);
    }
  }

  private async ask(utterance: string, signal?: AbortSignal): Promise<unknown> {
    try {
      return await this.interpreter?.interpret({ utterance, slot: null, lang: this.lang, ...(signal ? { signal } : {}) });
    } catch {
      return null; // The call carries on without the model.
    }
  }

  private move(event: FollowUpEvent, lead = ''): Reply {
    const before = this.state;
    this.state = next(before, event);
    if (this.step === 'done') return this.ending(lead);
    const intro = before.step === 'identity' && this.step === 'feeling'
      ? recall(this.about, this.daysAgo, this.lang)
      : event.type === 'UNCLEAR' && before.step === this.step ? LINES.reask[this.lang] : lead;
    return this.reply(`${intro} ${this.question()}`.trim());
  }

  private ending(lead = ''): Reply {
    const again = this.about.day < LAST_DAY && !['better', 'stopped'].includes(this.result!);
    const text = [isUrgent(this.result) ? '' : lead, resultSpeech(this.state, this.about, this.lang),
      again ? SAY.again[this.lang] : '', SAY.goodbye[this.lang]].filter(Boolean).join(' ');
    return { ...this.reply(text, true), interruptible: !isUrgent(this.result) };
  }

  private question(): string {
    switch (this.step) {
      case 'identity': return SAY.greeting[this.lang];
      case 'last': return (this.about.first === 'suggested' ? SAY.reaction : SAY.gone)[this.lang];
      case 'done': return '';
      default: return SAY[this.step][this.lang];
    }
  }

  private reply(text: string, end = false): Reply { return { text, interruptible: true, end }; }
}
