// First call, memory, and the call back, through the real server with a fake phone. The
// real Twilio SDK places the calls, but its requests are caught here and go nowhere.
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import twilio from 'twilio';
import { EncryptedFile } from '../../src/followup/memory.ts';
import { CheckBacks } from '../../src/followup/plan.ts';
import { createApp } from '../../src/server/app.ts';
import { placeCall } from '../../src/server/outbound.ts';
import { CALLER, FakePhone, HOST, TOKEN, post } from '../fake-phone.ts';
import { describe, expect, test } from '../harness.ts';
import { drugsNamed } from '../support.ts';

const HOUR = 3_600_000;
const TO_ADVICE = ['english', 'no', 'toothache', '1 day', '30', 'no', 'none', 'none', 'none', 'yes'];
const HEALTH = /tooth|paracetamol|medicine|sick|health|clinic|hospital|doctor/i;

interface Line {
  port: number;
  records: Record<string, any>[];
  /** What Twilio was asked to do. */
  requests: Record<string, any>[];
  checkBacks: CheckBacks;
  file: string;
  later: (hours: number) => Promise<void>;
  restart: () => Promise<void>;
}

async function withLine(run: (l: Line) => Promise<void>, max = 200) {
  let now = Date.parse('2027-01-04T10:00Z');
  const l = { records: [], requests: [], file: join(mkdtempSync(join(tmpdir(), 'cb-')), 'c.bin') } as unknown as Line;
  const client = twilio('ACtest', TOKEN, {
    httpClient: { request: async (r: any) => { l.requests.push(r.data); return { statusCode: 201, body: { sid: 'CAout' } }; } } as any,
  });
  let stop = async () => {};
  const open = async () => {
    const onRecord = (r: object) => { l.records.push(r); };
    l.checkBacks = new CheckBacks({ memory: new EncryptedFile(l.file, 'k'.repeat(32)), place: placeCall(client, { from: '+15005550006', host: HOST }), onRecord, now: () => now, max });
    const app = createApp({
      host: HOST, twilioAuthToken: TOKEN, commit: 'test', checkBacks: l.checkBacks, onRecord,
      timings: { silenceMs: 60_000, fillerMs: 60_000, charsPerSecond: 1e9 },
    });
    await new Promise<void>((done) => app.server.listen(0, '127.0.0.1', done));
    l.port = (app.server.address() as AddressInfo).port;
    stop = app.stop;
  };
  l.later = async (hours) => { now += hours * HOUR; await l.checkBacks.tick(); };
  l.restart = async () => { await stop(); await open(); };
  await open();
  try { await run(l); } finally { await stop(); }
}

async function say(phone: FakePhone, lines: string[]) {
  let last = { text: '', interruptible: true };
  for (const line of lines) last = await phone.say(line);
  return last;
}

/** A first call that ends with the given answer to "Can I call you back?" */
async function firstCall(l: Line, answer = 'yes', lines = TO_ADVICE) {
  const phone = await FakePhone.dial(l.port);
  const asked = await say(phone, [...lines, 'yes']); // "Did you hear all of that?"
  const bye = await phone.say(answer);
  await phone.until(() => phone.ended, 'the end of the call');
  expect(phone.problems).toEqual([]);
  return { asked: asked.text, bye: bye.text };
}
const pickUp = (l: Line, by = 'human') => FakePhone.answer(l.port, String(l.requests.at(-1)!.Url), CALLER, by);
const status = (l: Line, CallStatus: string) => post(l.port, String(l.requests.at(-1)!.StatusCallback).replace(`https://${HOST}`, ''), { CallSid: 'CAout', CallStatus });

describe('consent', () => {
  test('a clear yes is remembered and the call is placed the next day', () => withLine(async (l) => {
    const { asked, bye } = await firstCall(l);
    expect(asked).toContain('I would keep your number');
    expect(bye).toContain('I will call you tomorrow');
    expect(l.checkBacks.size).toBe(1);
    await l.later(12);
    expect(l.requests).toHaveLength(0);
    await l.later(12);
    expect(l.requests).toHaveLength(1);
    expect(l.requests[0]).toMatchObject({ To: CALLER, From: '+15005550006', MachineDetection: 'Enable' });
    expect(String(l.requests[0]!.Url)).not.toMatch(HEALTH);
    expect(String(l.requests[0]!.Url)).not.toContain(CALLER.slice(1));
  }));
  test.each(['no', 'hmm maybe', "I don't know", 'yes but not now'])('"%s" is not consent', (answer) => withLine(async (l) => {
    await firstCall(l, answer);
    expect(l.checkBacks.size).toBe(0);
  }));
  test('hanging up before the question is not consent', () => withLine(async (l) => {
    const phone = await FakePhone.dial(l.port);
    await say(phone, TO_ADVICE);
    await phone.hangUp();
    await phone.until(() => l.records.length === 1, 'the record');
    expect(l.checkBacks.size).toBe(0);
  }));
  test('it is not offered when the line cannot take more', () => withLine(async (l) => {
    const phone = await FakePhone.dial(l.port);
    expect((await say(phone, [...TO_ADVICE, 'yes'])).text).not.toMatch(/call you back/i);
  }, 0));
});

describe('the call back', () => {
  test('it remembers the first call, and "worse" means a clinic now', () => withLine(async (l) => {
    await firstCall(l);
    await l.later(24);
    const phone = (await pickUp(l))!;
    expect(phone.greeting).not.toMatch(HEALTH);
    const memory = await phone.say('yes it was me');
    expect(memory.text).toContain('toothache');
    expect(memory.text).toMatch(/paracetamol/i);
    const reply = await phone.say('e don worse');
    expect(reply.text).toMatch(/clinic or hospital now/i);
    expect(drugsNamed(reply.text)).toEqual([]);
    expect(reply.interruptible).toBe(false);
    await phone.until(() => phone.ended, 'the end');
    await status(l, 'completed');
    expect(l.records.at(-1)).toEqual({ kind: 'checkBack', day: 1, firstOutcome: 'suggested', outcome: 'worse', language: 'en' });

    // The next day it asks whether they went, and no longer mentions the medicine.
    await l.later(24);
    expect(l.requests).toHaveLength(2);
    const again = (await pickUp(l))!;
    const second = await again.say('yes');
    expect(second.text).toContain('I asked you to go to a hospital or clinic');
    expect(drugsNamed(second.text)).toEqual([]);
    expect((await say(again, ['the same', 'no', 'no'])).text).toMatch(/hospital or clinic now/i);
  }));

  test('"better" ends it and deletes the memory', () => withLine(async (l) => {
    await firstCall(l);
    await l.later(24);
    const phone = (await pickUp(l))!;
    expect((await say(phone, ['yes', 'better', 'no', 'no'])).text).toContain('I am glad');
    await phone.until(() => phone.ended, 'the end');
    expect(l.checkBacks.size).toBe(0);
    await l.later(24);
    await l.later(24);
    expect(l.requests).toHaveLength(1);
  }));

  test('someone else picks up: they learn nothing', () => withLine(async (l) => {
    await firstCall(l);
    await l.later(24);
    const phone = (await pickUp(l))!;
    const replies = [phone.greeting, (await phone.say('no')).text, (await phone.say('yes')).text];
    expect(replies.join(' ')).not.toMatch(HEALTH);
    await phone.until(() => phone.ended, 'the end');
    expect(l.checkBacks.size).toBe(1);
  }));

  test('voicemail hears nothing, and one more try comes two hours later', () => withLine(async (l) => {
    await firstCall(l);
    await l.later(24);
    expect(await pickUp(l, 'machine_start')).toBeNull();
    await status(l, 'completed');
    await l.later(1);
    expect(l.requests).toHaveLength(1);
    await l.later(1);
    expect(l.requests).toHaveLength(2);
    await status(l, 'no-answer');
    await l.later(3);
    expect(l.requests).toHaveLength(2);
  }));

  test('hanging up half way is not taken as fine', () => withLine(async (l) => {
    await firstCall(l);
    await l.later(24);
    const phone = (await pickUp(l))!;
    await say(phone, ['yes', 'better']);
    await phone.hangUp();
    await phone.until(() => l.records.length === 2, 'the record');
    expect(l.records[1]!.outcome).toBe('incomplete');
    await l.later(2);
    expect(l.requests).toHaveLength(2);
  }));

  test('a check-back survives a restart, and a dropped connection', () => withLine(async (l) => {
    await firstCall(l);
    await l.restart();
    expect(l.checkBacks.size).toBe(1);
    await l.later(24);
    const phone = (await pickUp(l))!;
    await phone.say('yes');
    await phone.drop();
    await phone.connect({ connectionType: 'reconnect', reconnectAttempt: 1 });
    expect((await phone.say('better')).text).toContain('chest pain');
  }));

  test('"stop calling me" works on the call back and on a new call', () => withLine(async (l) => {
    await firstCall(l);
    await l.later(24);
    const phone = (await pickUp(l))!;
    expect((await phone.say('stop calling me')).text).toContain('I will not call this number again');
    await phone.until(() => phone.ended, 'the end');
    expect(l.checkBacks.size).toBe(0);

    await firstCall(l);
    expect(l.checkBacks.size).toBe(1);
    const inbound = await FakePhone.dial(l.port);
    expect((await say(inbound, ['english', 'please stop calling me'])).text).toContain('deleted');
    expect(l.checkBacks.size).toBe(0);
  }));
});

describe('who can use it', () => {
  test('unsigned, unknown and old requests get nothing', () => withLine(async (l) => {
    await firstCall(l);
    await l.later(24);
    const path = String(l.requests[0]!.Url).replace(`https://${HOST}`, '');
    for (const p of [path, path.replace('/check-back', '/check-back-status')]) {
      expect((await post(l.port, p, { CallSid: 'CAx' }, null)).status).toBe(403);
    }
    expect(await FakePhone.answer(l.port, `https://${HOST}/check-back?id=guess&call=1`, CALLER)).toBeNull();
    expect(await FakePhone.answer(l.port, `https://${HOST}${path.replace('call=1', 'call=0')}`, CALLER)).toBeNull();
    // A ticket from an ordinary call does not open someone's memory, even while they are on the line.
    const real = (await pickUp(l))!;
    const other = await FakePhone.dial(l.port);
    const thief = new FakePhone(l.port);
    Object.assign(thief, { ticket: other.ticket, callSid: other.callSid, checkBack: new URL(String(l.requests[0]!.Url)).searchParams.get('id') });
    await thief.connect();
    await thief.until(() => thief.closeCode !== null, 'the socket to be closed');
    expect(thief.closeCode).toBe(1008);
    expect((await real.say('yes')).text).toContain('toothache');
  }));

  test('nothing private is in the records or readable on disk', () => withLine(async (l) => {
    await firstCall(l);
    const stored = readFileSync(l.file, 'latin1') + JSON.stringify(l.records);
    for (const word of [CALLER.slice(1), 'toothache']) expect(stored).not.toContain(word);
  }));
});
