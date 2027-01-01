// One phone call over Conversation Relay. It turns Twilio's messages into calls on
// a conversation, and replies into messages for Twilio. It knows nothing about sockets.
// Message formats: https://www.twilio.com/docs/voice/conversationrelay/websocket-messages
import { LINES } from '../flow/script.ts';
import type { Reply } from '../flow/session.ts';
import type { Lang } from '../safety/types.ts';

export type Outgoing =
  | { type: 'text'; token: string; last: boolean; interruptible: boolean }
  | { type: 'end' };

export interface Timings {
  /** Quiet time after we finish speaking before asking if they are there. */
  silenceMs: number;
  /** How long Claude may think before we say "Okay" so the line is not dead. */
  fillerMs: number;
  /** After a cut-in while Claude is thinking, how long to wait for the rest of it. */
  holdMs: number;
  maxCallMs: number;
  /** Rough speaking speed, to guess when we have finished talking. */
  charsPerSecond: number;
}

export const DEFAULT_TIMINGS: Timings = { silenceMs: 8_000, fillerMs: 1_000, holdMs: 4_000, maxCallMs: 600_000, charsPerSecond: 13 };

/** A first call or a check-back. */
export interface Conversation<R> {
  readonly lang: Lang;
  handle(said: string, signal?: AbortSignal): Promise<Reply>;
  interrupt(heard?: string): void;
  silence(): Reply;
  record(): R;
  sms(): string | null;
}

export interface RelayOptions<R> {
  session: Conversation<R>;
  greeting: string;
  timings?: Partial<Timings>;
  /** Called once, when the call is over. */
  onFinish: (result: { record: R; sms: string | null }) => void;
}

const MAX_UTTERANCE = 1_000;

export class RelayCall<R = unknown> {
  private readonly session: Conversation<R>;
  private readonly timings: Timings;
  private readonly onFinish: RelayOptions<R>['onFinish'];
  private out: ((message: Outgoing) => void) | null = null;
  private missed: Outgoing[] = [];
  private thinking: { said: string; abort: AbortController } | null = null;
  /** Heard but not handled yet, because the caller started talking again. */
  private held = '';
  private quiet: NodeJS.Timeout | undefined;
  private ending: NodeJS.Timeout | undefined;
  private readonly limit: NodeJS.Timeout;
  private finished = false;

  constructor(o: RelayOptions<R>) {
    this.session = o.session;
    this.onFinish = o.onFinish;
    this.timings = { ...DEFAULT_TIMINGS, ...o.timings };
    this.limit = setTimeout(() => {
      this.cancelThinking();
      this.speak({ text: LINES.timeUp[this.session.lang], interruptible: false, end: true });
    }, this.timings.maxCallMs);
    // Twilio speaks the greeting itself, from the TwiML.
    this.listenFor(o.greeting);
  }

  /** Connects, or reconnects after a drop. Anything said in between is sent now. */
  attach(send: (message: Outgoing) => void): void {
    this.out = send;
    const waiting = this.missed;
    this.missed = [];
    for (const m of waiting) send(m);
  }

  detach(): void { this.out = null; }

  async receive(message: Record<string, unknown>): Promise<void> {
    if (this.finished) return;
    if (message.type === 'interrupt' && this.thinking) {
      // They are still talking, so stop Claude now and wait for the rest.
      this.held = this.thinking.said;
      this.cancelThinking();
      clearTimeout(this.quiet);
      this.quiet = setTimeout(() => void this.hear(''), this.timings.holdMs);
    } else if (message.type === 'interrupt') {
      const heard = message.utteranceUntilInterrupt;
      this.session.interrupt(typeof heard === 'string' ? heard : '');
      this.listenFor('');
    }
    if (message.type === 'prompt' && message.last === true && typeof message.voicePrompt === 'string') {
      const said = message.voicePrompt.trim().slice(0, MAX_UTTERANCE);
      if (said) await this.hear(said);
    }
  }

  private async hear(said: string): Promise<void> {
    clearTimeout(this.quiet);
    clearTimeout(this.ending);
    // They added something while we were still thinking. Nothing has been recorded yet,
    // so stop, and handle both parts together.
    const turn = { said: [this.thinking?.said ?? this.held, said].filter(Boolean).join('. ').slice(0, MAX_UTTERANCE), abort: new AbortController() };
    this.cancelThinking();
    this.held = '';
    this.thinking = turn;
    const filler = setTimeout(
      () => this.send({ type: 'text', token: 'Okay. ', last: false, interruptible: true }), this.timings.fillerMs);
    let reply: Reply;
    try {
      reply = await this.session.handle(turn.said, turn.abort.signal);
    } catch {
      if (turn.abort.signal.aborted) return;
      reply = { text: LINES.trouble[this.session.lang], interruptible: true, end: false };
    } finally {
      clearTimeout(filler);
    }
    if (this.thinking !== turn || this.finished) return;
    this.thinking = null;
    this.speak(reply);
  }

  private speak(reply: Reply): void {
    const sentences = reply.text.match(/[^.!?]+[.!?]*\s*/g) ?? [reply.text];
    sentences.forEach((token, i) => this.send({
      type: 'text', token, last: i === sentences.length - 1, interruptible: reply.interruptible,
    }));
    if (!reply.end) return this.listenFor(reply.text);
    clearTimeout(this.quiet);
    clearTimeout(this.ending);
    // Twilio does not say whether "end" cuts off speech, so let the goodbye finish.
    this.ending = setTimeout(() => {
      this.send({ type: 'end' });
      this.finish();
    }, this.speakingTime(reply.text) + 500);
  }

  private listenFor(spoken: string): void {
    clearTimeout(this.quiet);
    this.quiet = setTimeout(() => {
      if (!this.thinking) this.speak(this.session.silence());
    }, this.speakingTime(spoken) + this.timings.silenceMs);
  }

  private speakingTime(text: string): number { return (text.length / this.timings.charsPerSecond) * 1_000; }

  private cancelThinking(): void {
    this.thinking?.abort.abort();
    this.thinking = null;
  }

  private send(message: Outgoing): void {
    if (this.finished) return;
    if (this.out) this.out(message);
    else this.missed.push(message);
  }

  /** The call is over, however it ended. Safe to call more than once. */
  finish(): void {
    if (this.finished) return;
    this.finished = true;
    this.cancelThinking();
    for (const t of [this.quiet, this.ending, this.limit]) clearTimeout(t);
    this.onFinish({ record: this.session.record(), sms: this.session.sms() });
  }
}
