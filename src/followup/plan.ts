// Who to call back, and when. One call a day for the 3 days after the first call, with
// one more try on a day nobody is reached. Only between 9 am and 7 pm in Lagos.
//
// A call we are not sure about counts as made. Ringing a sick person twice by mistake is
// worse than trying later, and "not reached" is never taken to mean "fine".
import { randomBytes } from 'node:crypto';
import type { Complaint, Lang } from '../safety/types.ts';
import type { FirstOutcome, Result } from './flow.ts';
import type { Memory } from './memory.ts';
import type { CheckBackRecord } from './session.ts';

export const LAST_DAY = 3;
const TRIES_PER_DAY = 2;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const LAGOS = HOUR; // UTC+1 all year
const OPENS = 9;
const CLOSES = 19;
const LAST_START = 18;
const RETRY_AFTER = 2 * HOUR;
const GIVE_UP_AFTER = HOUR / 3;

/** What is remembered, and nothing more. Deleted when the check-backs end. */
export interface CheckBack {
  id: string;
  phone: string;
  lang: Lang;
  complaints: Complaint[];
  medicineIds: string[];
  first: FirstOutcome;
  startedAt: number;
  /** Which day's call comes next: 1, 2 or 3. */
  day: number;
  nextAt: number;
  triesToday: number;
  /** Calls placed so far. Tells a late report about an old call from the current one. */
  calls: number;
  attempt: { state: 'placed' | 'talking'; at: number } | null;
}

export const lagosDay = (t: number): number => Math.floor((t + LAGOS) / DAY);
export const lagosHour = (t: number): number => Math.floor(((t + LAGOS) % DAY) / HOUR);

/** The same time of day as the first call, moved into calling hours on that day. */
export function slot(startedAt: number, day: number): number {
  const t = startedAt + day * DAY;
  const midnight = lagosDay(t) * DAY - LAGOS;
  return Math.min(Math.max(t, midnight + OPENS * HOUR), midnight + LAST_START * HOUR);
}

export interface CheckBacksOptions {
  memory: Memory;
  /** Starts a phone call. An error with a 4xx `status` means it was certainly not placed. */
  place: (c: CheckBack) => Promise<void>;
  onRecord?: (record: CheckBackRecord) => void;
  now?: () => number;
  max?: number;
}

export class CheckBacks {
  private list: CheckBack[];
  private readonly o: CheckBacksOptions;
  private readonly now: () => number;
  private ticking = false;

  constructor(o: CheckBacksOptions) {
    this.o = o;
    this.now = o.now ?? Date.now;
    this.list = o.memory.load();
  }

  /** The line must not offer a call back it cannot keep. */
  get open(): boolean { return this.list.length < (this.o.max ?? 200); }
  get size(): number { return this.list.length; }

  /** Only call this after a clear yes from the caller. */
  add(c: Pick<CheckBack, 'phone' | 'lang' | 'complaints' | 'medicineIds' | 'first'>): void {
    const startedAt = this.now();
    this.list.push({
      ...c, id: randomBytes(16).toString('base64url'), startedAt, day: 1, nextAt: slot(startedAt, 1), triesToday: 0, calls: 0, attempt: null,
    });
    this.save();
  }

  /** Places the calls that are due. Run about once a minute. */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const now = this.now();
      for (const c of [...this.list]) {
        if (c.attempt) {
          // We never heard how it ended, perhaps because the server restarted.
          if (now - c.attempt.at > GIVE_UP_AFTER) this.missed(c.id, c.calls, true);
          continue;
        }
        if (lagosDay(now) > lagosDay(c.nextAt)) this.catchUp(c, now);
        if (!this.list.includes(c) || now < c.nextAt) continue;
        if (lagosHour(now) < OPENS || lagosHour(now) >= CLOSES) continue;
        if (this.list.some((x) => x.phone === c.phone && x.attempt)) continue;
        // Saved before ringing, so a crash cannot lead to a second call.
        c.attempt = { state: 'placed', at: now };
        c.calls += 1;
        c.triesToday += 1;
        const call = c.calls;
        this.save();
        try {
          await this.o.place({ ...c });
        } catch (error) {
          const status = (error as { status?: unknown } | null)?.status;
          if (typeof status === 'number' && status >= 400 && status < 500) this.missed(c.id, call);
        }
      }
    } finally {
      this.ticking = false;
    }
  }

  /** Someone picked up. Returns what we remember, or null if this is not the current call. */
  answered(id: string, call: number): CheckBack | null {
    const c = this.list.find((x) => x.id === id);
    if (!c?.attempt || c.calls !== call) return null;
    c.attempt = { state: 'talking', at: this.now() };
    this.save();
    return { ...c };
  }

  /** The conversation that is under way, if there is one. */
  talking(id: string): { about: CheckBack; daysAgo: number } | null {
    const c = this.list.find((x) => x.id === id);
    return c?.attempt?.state === 'talking' ? { about: { ...c }, daysAgo: lagosDay(this.now()) - lagosDay(c.startedAt) } : null;
  }

  /** Nobody was reached: no answer, busy, or voicemail. */
  missed(id: string, call: number, evenIfTalking = false): void {
    const c = this.list.find((x) => x.id === id);
    if (!c?.attempt || c.calls !== call || (c.attempt.state === 'talking' && !evenIfTalking)) return;
    c.attempt = null;
    const later = this.now() + RETRY_AFTER;
    if (c.triesToday < TRIES_PER_DAY && lagosDay(later) === lagosDay(c.nextAt) && lagosHour(later) < LAST_START) c.nextAt = later;
    else this.nextDay(c);
    this.save();
  }

  /** The conversation is over. */
  finish(id: string, call: number, result: Result | null): void {
    const c = this.list.find((x) => x.id === id);
    if (!c?.attempt || c.calls !== call) return;
    if (result === null) return this.missed(id, call, true); // Cut off half way is not "fine".
    if (result === 'stopped') return void this.forget(c.phone);
    c.attempt = null;
    if (result === 'better') this.remove(c);
    else {
      if (result === 'see_doctor') c.first = 'referred';
      if (['worse', 'emergency', 'bad_reaction', 'not_gone'].includes(result)) c.first = 'emergency';
      // Once they have been told to see someone, the medicine is not mentioned again.
      if (c.first !== 'suggested') c.medicineIds = [];
      this.nextDay(c, false);
    }
    this.save();
  }

  /** Deletes everything kept for a number. Returns how many check-backs that ended. */
  forget(phone: string): number {
    const before = this.list.length;
    this.list = this.list.filter((c) => c.phone !== phone);
    if (this.list.length !== before) this.save();
    return before - this.list.length;
  }

  /** The server was off on a day it should have called. */
  private catchUp(c: CheckBack, now: number): void {
    while (this.list.includes(c) && lagosDay(c.nextAt) < lagosDay(now)) this.nextDay(c);
    this.save();
  }

  private nextDay(c: CheckBack, unreached = true): void {
    c.day += 1;
    c.triesToday = 0;
    if (c.day > LAST_DAY) {
      this.remove(c);
      if (unreached) this.o.onRecord?.({ kind: 'checkBack', day: LAST_DAY, firstOutcome: c.first, outcome: 'unreached', language: c.lang });
    } else {
      c.nextAt = slot(c.startedAt, c.day);
    }
  }

  private remove(c: CheckBack): void { this.list = this.list.filter((x) => x !== c); }
  private save(): void { this.o.memory.save(this.list); }
}
