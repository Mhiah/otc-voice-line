// Random weeks: odd hours, missed calls, crashes, restarts and late reports. Dates are
// checked with the system's own Africa/Lagos calendar, not with the code under test.
import * as fc from 'fast-check';
import type { Memory } from '../../src/followup/memory.ts';
import { CheckBacks } from '../../src/followup/plan.ts';
import type { CheckBack } from '../../src/followup/plan.ts';
import { expect, test } from '../harness.ts';

const format = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
function lagos(t: number) {
  const p = Object.fromEntries(format.formatToParts(t).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}
const daysBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000;

const RESULTS = ['better', 'same', 'see_doctor', 'worse', 'emergency', 'bad_reaction', 'not_gone', 'try_later', 'stopped', null] as const;
const after = fc.oneof(
  fc.constantFrom('silence', 'missed', 'refused', 'unclear error', 'late report', 'answered then crash').map((what) => ({ what, result: null })),
  fc.constantFrom(...RESULTS).map((result) => ({ what: 'talked', result })),
);
const step = fc.record({ minutes: fc.integer({ min: 1, max: 400 }), restart: fc.boolean(), after });

const given = { phone: '+2348000000001', lang: 'en' as const, complaints: ['toothache' as const], medicineIds: ['paracetamol-500-tablet'], first: 'suggested' as const };

test('calls come only on days 1 to 3, in the daytime, at most twice a day, and never after the end', async () => {
  let placed = 0;
  let crashes = 0;
  await fc.assert(fc.asyncProperty(fc.integer({ min: 0, max: 10_079 }), fc.array(step, { minLength: 30, maxLength: 60 }), async (offset, steps) => {
    let now = Date.parse('2027-01-03T00:00Z') + offset * 60_000;
    const first = lagos(now).date;
    let disk = '[]';
    const memory: Memory = { load: () => JSON.parse(disk) as CheckBack[], save: (l) => { disk = JSON.stringify(l); } };
    const calls: { date: string; call: number; id: string }[] = [];
    let ended = false;
    let plan: { what: string } = { what: '' };
    // tick() survives errors from place(), so a failed check in there must be kept and thrown outside.
    const broken: unknown[] = [];
    const tick = async () => { await line.tick(); if (broken.length) throw broken[0]; };
    const open = () => new CheckBacks({
      memory, now: () => now,
      place: async (c) => {
        const { date, hour } = lagos(now);
        try {
          expect(ended).toBe(false);
          expect(hour).toBeGreaterThanOrEqual(9);
          expect(hour).toBeLessThan(19);
          const day = daysBetween(first, date);
          expect(day).toBeGreaterThanOrEqual(1);
          expect(day).toBeLessThanOrEqual(3);
          expect(c.day).toBe(day);
          expect(calls.filter((x) => x.date === date).length).toBeLessThan(2);
          expect((JSON.parse(disk) as CheckBack[])[0]!.attempt).not.toBeNull(); // saved before ringing
        } catch (error) { broken.push(error); }
        calls.push({ date, call: c.calls, id: c.id });
        placed += 1;
        if (plan.what === 'refused') throw Object.assign(new Error('no'), { status: 400 });
        if (plan.what === 'unclear error') throw new Error('timeout');
      },
    });
    let line = open();
    line.add(given);
    for (const s of steps) {
      now += s.minutes * 60_000;
      if (s.restart) { line = open(); crashes += 1; }
      plan = s.after;
      const had = calls.length;
      await tick();
      if (calls.length === had) continue;
      const { id, call } = calls.at(-1)!;
      if (s.after.what === 'missed') line.missed(id, call);
      if (s.after.what === 'late report') { line.missed(id, call - 1); line.finish(id, call - 1, 'better'); }
      if (s.after.what === 'answered then crash') { expect(line.answered(id, call)).not.toBeNull(); line = open(); }
      if (s.after.what === 'talked') {
        expect(line.answered(id, call)).not.toBeNull();
        line.missed(id, call); // Twilio's "completed" report can arrive first
        line.finish(id, call, s.after.result);
        if (s.after.result === 'better' || s.after.result === 'stopped') {
          ended = true;
          expect(disk).toBe('[]');
        }
      }
    }
    plan = { what: 'silence' };
    for (let i = 0; i < 8 * 24; i += 1) { now += 3_600_000; await tick(); }
    expect(disk).toBe('[]'); // nothing is kept after the last day
  }), { numRuns: 1000 });
  console.log(`1000 random weeks: ${placed} calls placed, ${crashes} restarts`);
  expect(placed).toBeGreaterThan(1000);
});

test('a day when the server was off is skipped, not caught up', async () => {
  let now = Date.parse('2027-01-04T12:00Z');
  const days: number[] = [];
  const line = new CheckBacks({ memory: { load: () => [], save: () => {} }, now: () => now, place: async (c) => { days.push(c.day); } });
  line.add(given);
  now = Date.parse('2027-01-06T15:00Z');
  await line.tick();
  expect(days).toEqual([2]);
});

test('Twilio gave no clear answer, but the phone rang: the person who picks up is not cut off', async () => {
  let now = Date.parse('2027-01-04T12:00Z');
  const placed: CheckBack[] = [];
  const line = new CheckBacks({ memory: { load: () => [], save: () => {} }, now: () => now, place: async (c) => { placed.push(c); throw new Error('timeout'); } });
  line.add(given);
  now += 86_400_000;
  await line.tick();
  expect(line.answered(placed[0]!.id, placed[0]!.calls)).not.toBeNull();
  await line.tick();
  expect(placed).toHaveLength(1);
});

test('two people on one phone are not rung at the same time, and "stop" ends both', async () => {
  let now = Date.parse('2027-01-04T12:00Z');
  const ids = new Set<string>();
  const line = new CheckBacks({ memory: { load: () => [], save: () => {} }, now: () => now, place: async (c) => { ids.add(c.id); } });
  line.add(given);
  line.add({ ...given, complaints: ['headache'] });
  now += 86_400_000;
  await line.tick();
  expect(ids.size).toBe(1);
  expect(line.forget(given.phone)).toBe(2);
  expect(line.size).toBe(0);
});
