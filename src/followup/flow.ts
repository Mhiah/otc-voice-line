// The check-back call as a pure function: a state and an event give the next state.
//
//   identity -> feeling -> danger -> last question -> done
//
// Nothing about anyone's health is said until `identity` has a clear yes. A danger sign
// ends the questions from any step. Only "better" ends the check-backs as good news.
import type { DangerSign } from '../safety/types.ts';

export type FirstOutcome = 'suggested' | 'referred' | 'emergency';

export type Result =
  | 'better' | 'same' // no danger sign, no reaction, nothing unclear
  | 'see_doctor' // today
  | 'worse' | 'emergency' | 'bad_reaction' | 'not_gone' // go now
  | 'try_later' | 'stopped';

export interface FollowUpState {
  step: 'identity' | 'tryLater' | 'feeling' | 'danger' | 'last' | 'done';
  first: FirstOutcome;
  /** The medicine has been taken for as long as its label allows. */
  limitReached: boolean;
  feeling: 'better' | 'same' | 'unknown' | null;
  /** They told us something the first advice did not allow for. */
  newRisk: boolean;
  dangers: DangerSign[];
  unclear: number;
  result: Result | null;
}

export type FollowUpEvent =
  | { type: 'YES' | 'NO' | 'UNCLEAR' | 'RISK' | 'REACTION' | 'STOP' }
  | { type: 'FEELING'; value: 'better' | 'same' | 'worse' }
  | { type: 'DANGER'; signs: DangerSign[] };

export const MAX_UNCLEAR = 2;

export const start = (first: FirstOutcome, limitReached: boolean): FollowUpState => ({
  step: 'identity', first, limitReached, feeling: null, newRisk: false, dangers: [], unclear: 0, result: null,
});

const done = (s: FollowUpState, result: Result): FollowUpState => ({ ...s, step: 'done', unclear: 0, result });
const go = (s: FollowUpState, step: FollowUpState['step']): FollowUpState => ({ ...s, step, unclear: 0 });

/** Every question is answered and nothing urgent was found. Doubt still means a doctor. */
function settle(s: FollowUpState): FollowUpState {
  if (s.newRisk || s.feeling === null || s.feeling === 'unknown') return done(s, 'see_doctor');
  if (s.feeling === 'better') return done(s, 'better');
  return done(s, s.first === 'suggested' && s.limitReached ? 'see_doctor' : 'same');
}

export function next(s: FollowUpState, e: FollowUpEvent): FollowUpState {
  if (e.type === 'DANGER') {
    if (e.signs.length === 0) return s;
    return done({ ...s, dangers: [...new Set([...s.dangers, ...e.signs])] }, 'emergency');
  }
  if (s.step === 'done') return s;
  if (e.type === 'STOP') return done(s, 'stopped');

  const confirmed = s.step !== 'identity' && s.step !== 'tryLater';
  if (e.type === 'RISK') return confirmed ? { ...s, newRisk: true } : s;
  if (e.type === 'REACTION') return confirmed ? done(s, 'bad_reaction') : s;

  const gaveUp = e.type === 'UNCLEAR' && s.unclear + 1 >= MAX_UNCLEAR;
  if (e.type === 'UNCLEAR' && !gaveUp && s.step !== 'tryLater') return { ...s, unclear: s.unclear + 1 };

  switch (s.step) {
    case 'identity':
      if (e.type === 'YES') return go(s, 'feeling');
      if (e.type === 'NO') return go(s, 'tryLater');
      return gaveUp ? done(s, 'try_later') : s;
    case 'tryLater': // Calling again needs a clear yes.
      return done(s, e.type === 'YES' ? 'try_later' : 'stopped');
    case 'feeling':
      if (e.type === 'FEELING') return e.value === 'worse' ? done(s, 'worse') : go({ ...s, feeling: e.value }, 'danger');
      return gaveUp ? go({ ...s, feeling: 'unknown' }, 'danger') : s;
    case 'danger':
      if (e.type === 'YES') return done({ ...s, dangers: ['unspecified'] }, 'emergency');
      if (e.type === 'NO') return go(s, 'last');
      return gaveUp ? done(s, 'see_doctor') : s;
    case 'last':
      if (s.first === 'suggested') { // Any bad reaction?
        if (e.type === 'YES') return done(s, 'bad_reaction');
        if (e.type === 'NO') return settle(s);
        return gaveUp ? done(s, 'see_doctor') : s;
      }
      // Did you see someone?
      if (e.type === 'YES') return settle(s);
      if (e.type === 'NO' || gaveUp) {
        if (s.first === 'emergency') return done(s, 'not_gone');
        return s.feeling === 'better' ? settle(s) : done(s, 'see_doctor');
      }
      return s;
  }
}
