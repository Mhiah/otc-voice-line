import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EncryptedFile } from '../../src/followup/memory.ts';
import type { CheckBack } from '../../src/followup/plan.ts';
import { lagosDay, lagosHour, slot } from '../../src/followup/plan.ts';
import { FollowUpSession, parseFeeling, risky } from '../../src/followup/session.ts';
import { wantsNoCalls } from '../../src/flow/understand.ts';
import { describe, expect, test } from '../harness.ts';
import { drugsNamed } from '../support.ts';

const about = (o: Partial<CheckBack> = {}): CheckBack => ({
  id: 'x', phone: '+2348000000001', lang: 'en', complaints: ['toothache'], medicineIds: ['paracetamol-500-tablet'], first: 'suggested',
  startedAt: 0, day: 1, nextAt: 0, triesToday: 1, calls: 1, attempt: { state: 'talking', at: 0 }, ...o,
});

async function talk(lines: string[], o: Partial<CheckBack> = {}) {
  const session = new FollowUpSession({ about: about(o), daysAgo: o.day ?? 1 });
  session.greet();
  let reply = { text: '', interruptible: true, end: false };
  for (const line of lines) reply = await session.handle(line);
  return { session, ...reply };
}

describe('how someone says they feel', () => {
  test.each([
    ['it is better', 'better'], ['much better thank you', 'better'], ['the pain is gone', 'better'], ['e don better', 'better'], ['body don dey fine', 'better'],
    ['the same', 'same'], ['no change', 'same'], ['it is not better', 'same'], ['e never better', 'same'], ['e still dey pain me', 'same'],
    ['a bit better but still paining me', 'same'], ['not worse', undefined],
    ['worse', 'worse'], ['it is getting worse', 'worse'], ['e don worse', 'worse'], ['better yesterday but worse now', 'worse'], ['the pain don increase', 'worse'],
    ['yes', undefined], ['okay', undefined], ['who is this', undefined],
  ] as [string, string | undefined][])('"%s" is %s', (said, expected) => { expect(parseFeeling(said)).toBe(expected); });
});

describe('asking for no more calls', () => {
  test.each(['stop calling me', "please don't call me again", 'no call me again', 'do not call this number', 'delete my number'])('"%s" counts', (s) => { expect(wantsNoCalls(s)).toBe(true); });
  test.each(['the pain will not stop', 'call me back tomorrow', 'I stopped the medicine', 'you can call me'])('"%s" does not', (s) => { expect(wantsNoCalls(s)).toBe(false); });
});

describe('the conversation', () => {
  test('it remembers the first call, once they say it was them', async () => {
    const { text } = await talk(['yes']);
    expect(text).toContain('Yesterday you told me about toothache');
    expect(text).toMatch(/paracetamol/i);
  });
  test('the greeting says nothing about health', () => {
    for (const lang of ['en', 'pcm'] as const) {
      const { text } = new FollowUpSession({ about: about({ lang }), daysAgo: 1 }).greet();
      expect(text).not.toMatch(/health|sick|medicine|clinic|toothache|paracetamol|pain/i);
    }
  });
  const WELL = ['yes', 'better', 'no', 'no'];
  test.each([
    ['better', WELL, {}, 'better'],
    ['the same, first day', ['yes', 'the same', 'no', 'no'], {}, 'same'],
    ['the same when the medicine has run its days', ['yes', 'the same', 'no', 'no'], { day: 3 }, 'see_doctor'],
    ['worse', ['yes', 'it is worse'], {}, 'worse'],
    ['yes to the danger question', ['yes', 'better', 'yes'], {}, 'emergency'],
    ['a danger sign in their own words', ['yes', 'my chest is paining me'], {}, 'emergency'],
    ['a danger sign from someone else who picked up', ['no', 'she fainted'], {}, 'emergency'],
    ['a rash', ['yes', 'better', 'no', 'small rash'], {}, 'bad_reaction'],
    ['a rash mentioned early', ['yes', 'better but I have a rash'], {}, 'bad_reaction'],
    ['never took it', ['yes', 'better', 'no', "I didn't take it"], {}, 'better'],
    ['says she is pregnant', ['yes', 'better but I am pregnant now', 'no', 'no'], { medicineIds: ['ibuprofen-200-tablet'] }, 'see_doctor'],
    ['does not know how it is', ['yes', "I don't know", "I don't know", 'no', 'no'], {}, 'see_doctor'],
    ['does not know about danger signs', ['yes', 'better', "I don't know", "I don't know"], {}, 'see_doctor'],
    ['was sent to hospital and did not go', ['yes', 'better', 'no', 'no'], { first: 'emergency', medicineIds: [] }, 'not_gone'],
    ['was sent to hospital and went', ['yes', 'better', 'no', 'yes'], { first: 'emergency', medicineIds: [] }, 'better'],
    ['was sent to a doctor and did not go', ['yes', 'the same', 'no', 'no'], { first: 'referred', medicineIds: [] }, 'see_doctor'],
    ['wrong person, try again', ['no', 'yes'], {}, 'try_later'],
    ['wrong person, no clear yes', ['no', 'who are you'], {}, 'stopped'],
    ['stop calling', ['yes', 'stop calling me'], {}, 'stopped'],
  ] as [string, string[], Partial<CheckBack>, string][])('%s', async (_name, lines, o, expected) => {
    const { session, text, end, interruptible } = await talk(lines, o);
    expect(session.result).toBe(expected);
    expect(end).toBe(true);
    const urgent = ['worse', 'emergency', 'bad_reaction', 'not_gone'].includes(expected);
    expect(interruptible).toBe(!urgent);
    if (urgent) {
      expect(text).toMatch(/(hospital|clinic)[^.]*now/i);
      expect(drugsNamed(text)).toEqual([]);
    }
  });
  test('the promise to call again is only made when it is true', async () => {
    const same = ['yes', 'the same', 'no', 'no'];
    expect((await talk(same)).text).toContain('call again tomorrow');
    expect((await talk(same, { day: 3 })).text).not.toContain('tomorrow');
    expect((await talk(WELL)).text).not.toContain('tomorrow');
  });
  test('the number of days comes from the label', async () => {
    const { text } = await talk(['yes', 'the same', 'no', 'no'], { medicineIds: ['loratadine-10-tablet'] });
    expect(text).toContain('Stop after 7 days');
  });
  test('advice that was cut off is repeated', async () => {
    const { session, text } = await talk(['yes', 'the same', 'no', 'no']);
    session.interrupt();
    expect((await session.handle('what')).text).toContain(text.split('.')[0]);
  });
  test('a danger sign after the goodbye still wins', async () => {
    const { session } = await talk(WELL);
    expect((await session.handle('wait, he cannot breathe')).text).toMatch(/hospital/i);
    expect(session.result).toBe('emergency');
  });
  test('antibiotics are still refused', async () => {
    const { text, session } = await talk(['yes', 'just give me amoxicillin']);
    expect(text).toContain('cannot suggest');
    expect(session.step).toBe('feeling');
  });
  test('Pidgin callers are answered in Pidgin', async () => {
    expect((await talk(['na me'], { lang: 'pcm' })).text).toContain('e don better');
  });
});

test('a new fact matters only if it rules out that medicine', () => {
  expect(risky({ pregnancy: 'pregnant' }, ['ibuprofen-200-tablet'])).toBe(true);
  expect(risky({ medicines: ['blood_thinner'] }, ['paracetamol-500-tablet'])).toBe(true);
  expect(risky({ medicines: ['paracetamol'] }, ['paracetamol-500-tablet'])).toBe(false); // the one we told them about
});

describe('calling times in Lagos', () => {
  const at = (iso: string) => Date.parse(iso); // written in UTC; Lagos is one hour ahead
  test.each([
    ['afternoon stays the same', '2027-01-04T14:00Z', 1, '2027-01-05T14:00Z'],
    ['late night moves to 6 pm', '2027-01-04T22:30Z', 1, '2027-01-05T17:00Z'],
    ['after midnight moves to 9 am', '2027-01-04T02:00Z', 2, '2027-01-06T08:00Z'],
    ['11:30 pm UTC is already the next day in Lagos', '2027-01-04T23:30Z', 1, '2027-01-06T08:00Z'],
  ] as [string, string, number, string][])('%s', (_n, from, day, expected) => { expect(new Date(slot(at(from), day)).toISOString()).toBe(new Date(at(expected)).toISOString()); });
  test('day and hour', () => {
    expect(lagosHour(at('2027-01-04T23:30Z'))).toBe(0);
    expect(lagosDay(at('2027-01-04T23:30Z'))).toBe(lagosDay(at('2027-01-05T12:00Z')));
  });
});

describe('the memory file', () => {
  const secret = 'a'.repeat(40);
  const path = () => join(mkdtempSync(join(tmpdir(), 'cb-')), 'sub', 'file.bin');
  test('comes back the same, and cannot be read without the key', () => {
    const p = path();
    new EncryptedFile(p, secret).save([about()]);
    const raw = readFileSync(p, 'latin1');
    for (const word of ['2348000000001', 'toothache', 'paracetamol', 'suggested']) expect(raw).not.toContain(word);
    expect(new EncryptedFile(p, secret).load()).toEqual([about()]);
    expect(() => new EncryptedFile(p, 'b'.repeat(40)).load()).toThrow('cannot be read');
  });
  test('a changed file is refused and left alone', () => {
    const p = path();
    new EncryptedFile(p, secret).save([about()]);
    const data = readFileSync(p);
    data[data.length - 1]! ^= 1;
    writeFileSync(p, data);
    expect(() => new EncryptedFile(p, secret).load()).toThrow('cannot be read');
    expect(readFileSync(p).equals(data)).toBe(true);
  });
  test('no file means nothing to remember, and a short key is refused', () => {
    expect(new EncryptedFile(path(), secret).load()).toEqual([]);
    expect(() => new EncryptedFile(path(), 'short')).toThrow('32');
  });
});
