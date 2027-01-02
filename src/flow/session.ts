// One call. Takes what the caller said, returns what to say back. It knows nothing
// about phones, so the same code runs in text mode, in tests and behind Twilio.
import { initialTransition, transition } from 'xstate';
import type { SnapshotFrom } from 'xstate';
import { callMachine, createCallMachine, mergeDisclosure } from './machine.ts';
import type { CallContext, CallEvent } from './machine.ts';
import { LINES, QUESTIONS, chemistQuestions, decisionSpeech, readBack, smsSummary } from './script.ts';
import { normalise } from '../safety/text.ts';
import {
  asksForRestricted, bareNo, parseDisclosure, parseLanguage, parseSlot, parseVolunteered, wantsNoCalls, yesNo,
} from './understand.ts';
import { detectDanger } from '../safety/danger.ts';
import { guardProposal } from '../safety/guard.ts';
import type { Proposal } from '../safety/guard.ts';
import { SLOTS } from '../safety/types.ts';
import type { Answers, DangerSign, Decision, Lang, Slot } from '../safety/types.ts';

/** The LLM's place in the call. Its output is untrusted and goes through the guard. */
export interface Interpreter {
  interpret(input: { utterance: string; slot: Slot | null; lang: Lang; signal?: AbortSignal }): Promise<unknown>;
}

export interface Reply {
  text: string;
  /** False for emergency instructions, which must be heard in full. */
  interruptible: boolean;
  end: boolean;
}

/** Safe to publish: counts and categories only, nothing the caller said. */
export interface AnonymousRecord {
  stepsCompleted: Slot[];
  dangerSigns: DangerSign[];
  outcome: 'suggested' | 'referred' | 'emergency' | 'incomplete';
  medicineIds: string[];
  restrictedRequestsRefused: number;
  interruptions: number;
  llmRejected: number;
  language: Lang;
}

/** What this line can really do. It never offers anything else. */
export interface Offers { sms: boolean; checkBack: boolean }

const MAX_SILENCES = 3;
const MAX_REPEATS = 2;
const words = (s: string) => normalise(s).split(/[^a-z0-9']+/).filter(Boolean);

export class CallSession {
  lang: Lang = 'en';
  private languageChosen = false;
  private snapshot: SnapshotFrom<typeof callMachine>;
  private readonly machine;
  private readonly interpreter: Interpreter | undefined;
  private lastReply = '';
  private lastWasDecision = false;
  private repeatDecision = false;
  private silences = 0;
  private refused = 0;
  private interruptions = 0;
  private llmRejected = 0;
  private completed = new Set<Slot>();
  private readonly offers: Offers;
  private readonly version: string;
  private readonly forget: (() => void) | undefined;
  private repeats = 0;
  /** What is wrong, said before we asked. Used once its question comes. */
  private early = '';
  private decisionText = '';
  /** A danger sign heard after the goodbye. The call is over, but it still wins. */
  private lateDanger: Decision | null = null;

  constructor(options: { interpreter?: Interpreter; machine?: ReturnType<typeof createCallMachine>; offers?: Partial<Offers>; version?: string; forget?: () => void } = {}) {
    this.forget = options.forget;
    this.offers = { sms: true, checkBack: true, ...options.offers };
    this.version = options.version ?? 'unknown';
    this.machine = options.machine ?? callMachine;
    this.interpreter = options.interpreter;
    [this.snapshot] = initialTransition(this.machine);
  }

  get state(): string { return String(this.snapshot.value); }
  get context(): CallContext { return this.snapshot.context; }
  get decision(): Decision | null { return this.lateDanger ?? this.context.decision; }

  greet(): Reply {
    return this.reply(LINES.greeting[this.lang]);
  }

  /**
   * Rejects if `signal` is aborted while the model is thinking. In that case no answer
   * has been recorded, so the caller's words can safely be handled again.
   */
  async handle(utterance: string, signal?: AbortSignal): Promise<Reply> {
    if (this.state === 'ended') {
      const signs = detectDanger(utterance);
      if (signs.length === 0) return this.reply(LINES.goodbye[this.lang], { end: true });
      this.lateDanger = { kind: 'emergency', signs };
      return { ...this.reply(decisionSpeech(this.lateDanger, this.context.answers, this.lang), { end: true }), interruptible: false };
    }
    this.silences = 0;
    this.chooseLanguage(utterance);

    // 1. Danger signs first, from plain code, before any model is asked.
    const dangers = detectDanger(utterance);
    const alreadyEmergency = this.context.decision?.kind === 'emergency';
    if (dangers.some((d) => !this.context.dangers.includes(d))) {
      this.send({ type: 'DANGER', signs: dangers });
      return this.speakDecision();
    }

    if (this.forget && wantsNoCalls(utterance)) {
      this.forget();
      return this.reply(`${LINES.forgotten[this.lang]} ${this.currentQuestion()}`);
    }

    if (/\b(what|which) version\b/.test(normalise(utterance))) {
      const spelled = this.version.slice(0, 7).split('').join(' ');
      return this.reply(`This is version ${spelled}. ${this.currentQuestion()}`);
    }

    // 2. If the caller cut off the decision, repeat it before moving on.
    if (this.repeatDecision && this.context.decision) {
      this.repeatDecision = false;
      if (!alreadyEmergency) this.disclose(utterance);
      return this.speakDecision(LINES.interrupted[this.lang]);
    }

    // 3. Facts volunteered at any point. New risk after a decision means deciding again.
    const before = this.context.decision;
    if (this.disclose(utterance) && before && this.context.decision !== before) {
      const same = decisionSpeech(before, this.context.answers, this.lang) ===
        decisionSpeech(this.context.decision!, this.context.answers, this.lang);
      return this.speakDecision(same ? '' : LINES.changed[this.lang]);
    }
    if (this.state === 'emergency') return this.speakDecision();

    const slot = (SLOTS as readonly string[]).includes(this.state) ? (this.state as Slot) : null;
    const restricted = asksForRestricted(utterance);

    // 4. The LLM may add danger signs or help read an answer. It cannot remove anything.
    const proposal = this.isSimple(utterance, slot)
      ? guardProposal(null, slot) : await this.propose(utterance, slot, signal);
    signal?.throwIfAborted();
    if (restricted) this.refused += 1;
    if (proposal.dangers.length) {
      this.send({ type: 'DANGER', signs: proposal.dangers });
      return this.speakDecision();
    }

    const lead = [restricted ? LINES.refuseRestricted[this.lang] : '', proposal.say ?? ''].filter(Boolean).join(' ');
    return this.advance(utterance, slot, proposal, lead, restricted);
  }

  /** The caller talked over us. `heard` is what had been spoken by then, if known. */
  interrupt(heard = ''): void {
    this.interruptions += 1;
    if (!this.lastWasDecision) return;
    // If the last words of the advice were heard, they only cut off the question after it.
    const ending = words(this.decisionText).slice(-6).join(' ');
    this.repeatDecision = !(ending && words(heard).join(' ').includes(ending));
  }

  silence(): Reply {
    this.silences += 1;
    if (this.silences >= MAX_SILENCES) {
      this.send({ type: 'HANGUP' });
      return this.reply(LINES.silenceEnd[this.lang], { end: true });
    }
    return this.reply(`${LINES.silence[this.lang]} ${this.currentQuestion()}`.trim(), { keep: true });
  }

  sms(): string | null {
    const { smsConsent, answers } = this.context;
    const { decision } = this;
    return decision && smsConsent ? smsSummary(answers, decision, this.lang) : null;
  }

  record(): AnonymousRecord {
    const d = this.decision;
    return {
      stepsCompleted: SLOTS.filter((s) => this.completed.has(s)),
      dangerSigns: d?.kind === 'emergency' ? d.signs : [],
      outcome: d?.kind === 'suggest' ? 'suggested' : d?.kind === 'refer' ? 'referred' : d ? 'emergency' : 'incomplete',
      medicineIds: d?.kind === 'suggest' ? d.items.map((i) => i.medicine.id) : [],
      restrictedRequestsRefused: this.refused,
      interruptions: this.interruptions,
      llmRejected: this.llmRejected,
      language: this.lang,
    };
  }

  private send(event: CallEvent): void {
    if (this.state === 'ended') return;
    [this.snapshot] = transition(this.machine, this.snapshot, event);
    if (this.state === 'checkBackConsent' && !this.offers.checkBack) this.send({ type: 'NO' });
  }

  private chooseLanguage(utterance: string): void {
    const found = parseLanguage(utterance);
    if (!found) return;
    if (found.explicit || !this.languageChosen) {
      this.lang = found.lang;
      this.languageChosen ||= found.explicit;
    }
  }

  /** Returns true when the caller told us something new. */
  private disclose(utterance: string): boolean {
    const patch = parseDisclosure(utterance);
    if (Object.keys(patch).length === 0) return false;
    const merged = mergeDisclosure(this.context.answers, patch);
    if (JSON.stringify(merged) === JSON.stringify(this.context.answers)) return false;
    this.send({ type: 'DISCLOSE', patch });
    return true;
  }

  /**
   * Short answers the rules already understand do not need the model, so they are faster.
   * Allergies, conditions and medicines always go to it: it may notice a risk the rules missed.
   */
  private isSimple(utterance: string, slot: Slot | null): boolean {
    if (!this.interpreter || words(utterance).length > 4) return false;
    if (slot && ['complaints', 'allergies', 'conditions', 'medicines'].includes(slot)) return false;
    if (slot === 'dangerCheck') return bareNo(utterance);
    if (this.state === 'greeting') return parseLanguage(utterance)?.explicit === true;
    return bareNo(utterance) || (slot ? parseSlot(slot, utterance) !== undefined : yesNo(utterance) !== undefined);
  }

  private async propose(utterance: string, slot: Slot | null, signal?: AbortSignal): Promise<Proposal> {
    if (!this.interpreter) return guardProposal(null, slot);
    try {
      const raw = await this.interpreter.interpret({ utterance, slot, lang: this.lang, ...(signal ? { signal } : {}) });
      const proposal = guardProposal(raw, slot);
      if (raw && typeof raw === 'object' && 'say' in raw && raw.say && !proposal.say) this.llmRejected += 1;
      return proposal;
    } catch {
      // The call carries on without the model.
      return guardProposal(null, slot);
    }
  }

  private advance(utterance: string, slot: Slot | null, proposal: Proposal, lead: string, restricted: boolean): Reply {
    // Callers often say what is wrong before they are asked.
    const noted = (this.state === 'greeting' || slot === 'dangerCheck') && parseSlot('complaints', utterance) !== undefined;
    const firstMention = noted && !this.early;
    if (noted) this.early = `${this.early} ${utterance}`.trim();

    if (this.state === 'greeting') {
      this.send({ type: 'START' });
      return this.reply(`${lead} ${this.currentQuestion()}`.trim());
    }

    if (slot) {
      if (slot === 'dangerCheck' && yesNo(utterance) === true) {
        this.send({ type: 'DANGER', signs: ['unspecified'] });
        return this.speakDecision();
      }
      const heard = parseSlot(slot, utterance);
      const offered = proposal.answer[slot];
      // A risk only the LLM noticed is added to the ones already heard, never dropped.
      const value = Array.isArray(heard) && Array.isArray(offered)
        ? ([...new Set([...heard, ...offered])] as Answers[Slot])
        : heard ?? offered;
      if (value !== undefined) return this.answer(slot, value, lead, utterance);
      // Asking for a banned medicine is a refusal, not a failed answer.
      if (restricted) return this.reply(`${lead} ${this.currentQuestion()}`);
      // Telling us the problem is not a failed answer, the first time. It is not a "no" either.
      if (slot === 'dangerCheck' && firstMention) return this.reply(`${lead || LINES.noted[this.lang]} ${this.currentQuestion()}`);
      this.send({ type: 'UNCLEAR' });
      if (this.state !== slot) this.answerKnown(utterance);
      return this.afterMove(this.state === slot ? LINES.reask[this.lang] : lead);
    }

    const yes = yesNo(utterance);
    switch (this.state) {
      case 'readBack':
        this.send(yes === undefined ? { type: 'UNCLEAR' } : { type: yes ? 'YES' : 'NO' });
        return this.afterMove(yes === undefined && this.state === 'readBack' ? LINES.reask[this.lang] : lead);
      case 'smsConsent':
        if (!this.offers.sms) {
          if (yes === false && this.repeats < MAX_REPEATS) {
            this.repeats += 1;
            return this.speakDecision(LINES.repeat[this.lang]);
          }
          this.send({ type: 'NO' });
          return this.afterMove(lead);
        }
        this.send({ type: yes === true ? 'YES' : 'NO' });
        return this.afterMove(lead);
      case 'checkBackConsent':
        // Consent must be a clear yes. Anything else is a no.
        this.send({ type: yes === true ? 'YES' : 'NO' });
        return this.afterMove(yes === true ? LINES.willCall[this.lang] : lead);
      default:
        return this.reply(this.currentQuestion());
    }
  }

  private answer(slot: Slot, value: Answers[Slot], lead: string, utterance: string): Reply {
    this.completed.add(slot);
    this.send({ type: 'ANSWER', slot, value });
    this.answerKnown(utterance);
    return this.afterMove(lead);
  }

  /** Skips questions already answered in the same breath, or before they were asked. */
  private answerKnown(utterance: string): void {
    let said = utterance;
    for (const next of SLOTS) {
      if (this.state !== next) continue;
let extra: Answers[Slot] | undefined;
      if (next === 'complaints') {
        if (!this.early) break;
        said = this.early;
        this.early = '';
        extra = parseSlot(next, said);
      } else extra = parseVolunteered(next, said);
            if (extra === undefined) break;
      this.completed.add(next);
      this.send({ type: 'ANSWER', slot: next, value: extra });
    }
  }

  private afterMove(lead: string): Reply {
    if (['suggestion', 'referral', 'emergency'].includes(this.state)) return this.speakDecision(lead);
    if (this.state === 'ended') return this.reply(`${lead} ${LINES.goodbye[this.lang]}`.trim(), { end: true });
    return this.reply(`${lead} ${this.currentQuestion()}`.trim());
  }

  private speakDecision(lead = ''): Reply {
    const { decision, answers } = this.context;
    if (!decision) return this.reply(this.currentQuestion());
    if (['suggestion', 'referral', 'emergency'].includes(this.state)) this.send({ type: 'NEXT' });
    const ask = this.lang === 'en' ? 'At the counter, ask:' : 'When you reach there, ask:';
    this.decisionText = `${decisionSpeech(decision, answers, this.lang)} ${ask} ${chemistQuestions(decision, this.lang)[0]}`;
    const text = [lead, this.decisionText, this.currentQuestion()].filter(Boolean).join(' ');
    return this.reply(text, { decision: true });
  }

  private currentQuestion(): string {
    const { state, lang } = this;
    if ((SLOTS as readonly string[]).includes(state)) return QUESTIONS[state as Slot][lang];
    if (state === 'readBack') return readBack(this.context.answers, lang);
    if (state === 'smsConsent') return (this.offers.sms ? LINES.askSms : LINES.askHeard)[lang];
    if (state === 'checkBackConsent') return LINES.askCheckBack[lang];
    if (state === 'greeting') return LINES.greeting[lang];
    return '';
  }

  private reply(text: string, o: { end?: boolean; decision?: boolean; keep?: boolean } = {}): Reply {
    this.lastReply = text;
    if (!o.keep) this.lastWasDecision = o.decision ?? false;
    return {
      text,
      interruptible: !(o.decision && this.context.decision?.kind === 'emergency'),
      end: o.end ?? false,
    };
  }

  get lastSpoken(): string { return this.lastReply; }
}
