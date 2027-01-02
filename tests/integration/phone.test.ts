// Whole calls through the real server and a real socket, with a fake phone. No audio.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { CallSession } from '../../src/flow/session.ts';
import type { AnonymousRecord } from '../../src/flow/session.ts';
import { createApp } from '../../src/server/app.ts';
import type { AppOptions } from '../../src/server/app.ts';
import { CALLER, FakePhone, HOST, TOKEN, invalid, post, sign } from '../fake-phone.ts';
import { describe, expect, test } from '../harness.ts';

const QUICK = { silenceMs: 60_000, fillerMs: 60_000, charsPerSecond: 1e9 };
const TO_READ_BACK = ['english', 'no', 'toothache', '1 day', '30', 'no', 'none', 'none', 'none'];

async function withLine(options: Partial<AppOptions>, run: (port: number, records: AnonymousRecord[]) => Promise<void>) {
  const records: AnonymousRecord[] = [];
  const { server, stop } = createApp({
    host: HOST, twilioAuthToken: TOKEN, commit: 'abcdef1234567890', onRecord: (r) => records.push(r as AnonymousRecord), ...options,
    timings: { ...QUICK, ...options.timings },
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  try {
    await run((server.address() as AddressInfo).port, records);
  } finally {
    await stop();
  }
}

async function sayAll(phone: FakePhone, lines: string[]) {
  let last = { text: '', interruptible: true };
  for (const line of lines) last = await phone.say(line);
  return last;
}

describe('who can reach the line', () => {
  const form = { CallSid: 'CAtest', From: CALLER };
  const url = `https://${HOST}/voice`;

  test('a request signed by Twilio gets instructions for the call', () => withLine({}, async (port) => {
    const { status, body } = await post(port, '/voice', form);
    expect(status).toBe(200);
    expect(body).toContain('<ConversationRelay');
    expect(body).toContain('profanityFilter="false"');
    expect(body).toContain('ignoreBackchannel="true"');
  }));

  test.each([
    ['no signature', null],
    ['another account', sign(url, form, 'some-other-token')],
    ['a changed number', sign(url, { ...form, From: '+15005550001' })],
    ['another address', sign('https://evil.example.test/voice', form)],
    ['an empty signature', ''],
  ] as [string, string | null][])('refused: %s', (_name, signature) => withLine({}, async (port) => {
    expect((await post(port, '/voice', form, signature)).status).toBe(403);
    expect((await post(port, '/relay-ended', form, signature)).status).toBe(403);
  }));

  test('an oversized request is refused', () => withLine({}, async (port) => {
    expect((await post(port, '/voice', { CallSid: 'x'.repeat(30_000) })).status).toBe(413);
  }));

  test('the socket needs the ticket for that same call', () => withLine({ setupMs: 150 }, async (port, records) => {
    const good = await FakePhone.dial(port);
    for (const ticket of ['', 'wrong', good.ticket]) { // the last is real, but for another call
      const thief = new FakePhone(port);
      thief.ticket = ticket;
      await thief.connect();
      await thief.until(() => thief.closeCode !== null, 'the socket to be closed');
      expect(thief.closeCode).toBe(1008);
    }
    const mute = new FakePhone(port);
    await mute.open();
    await mute.until(() => mute.closeCode !== null, 'the silent socket to be closed');
    expect(mute.closeCode).toBe(1008);
    expect((await good.say('english')).text).not.toBe('');
    expect(records).toHaveLength(0);
  }));

  test('a full line apologises instead of taking the call', () => withLine({ maxCalls: 1 }, async (port) => {
    await FakePhone.dial(port).then((p) => p.say('english'));
    const { body } = await post(port, '/voice', { CallSid: 'CAother' });
    expect(body).toContain('hospital');
    expect(body).not.toContain('ConversationRelay');
  }));
});

describe('the fake phone is strict', () => {
  test.each([
    [{ type: 'text', token: 'hi', interruptible: 'any' }],
    [{ type: 'text', token: 'hi', voice: '' }],
    [{ type: 'text' }],
    [{ type: 'speak', token: 'hi' }],
  ] as [Record<string, unknown>][])('it rejects %j', (m) => { expect(invalid(m)).not.toBeNull(); });
  test('it accepts a correct message', () => { expect(invalid({ type: 'text', token: 'hi', last: true, interruptible: false })).toBeNull(); });
});

interface Script { id: string; say: string[]; expect: { outcome: string; medicines?: string[] } }
const scripts = JSON.parse(readFileSync(new URL('../replay/scripts.json', import.meta.url), 'utf8')) as Script[];

describe('the phone gives the same result as text mode', () => {
  test.each(scripts.map((s) => [s.id, s] as [string, Script]))('%s', (_id, script) => {
    const silent = script.say.includes('/silence');
    return withLine({ sendSms: async () => {}, timings: silent ? { silenceMs: 150 } : {} }, async (port, records) => {
      const text = new CallSession({ offers: { sms: true, checkBack: false } });
      text.greet();
      const phone = await FakePhone.dial(port);
      for (const line of script.say) {
        if (line === '/interrupt') { phone.interrupt('Ask for'); text.interrupt('Ask for'); continue; }
        const expected = line === '/silence' ? text.silence() : await text.handle(line);
        const spoken = line === '/silence' ? await phone.listen() : await phone.say(line);
        expect(spoken).toEqual({ text: expected.text, interruptible: expected.interruptible });
      }
      if (silent) await phone.until(() => phone.ended, 'the end message');
      await phone.hangUp();
      await phone.until(() => records.length === 1, 'the record');
      expect(records).toEqual([text.record()]);
      expect(records[0]!.outcome).toBe(script.expect.outcome);
      if (script.expect.medicines) expect(records[0]!.medicineIds).toEqual(script.expect.medicines);
      expect(phone.problems).toEqual([]);
    });
  });
});

describe('during a call', () => {
  test('a dose that was cut off is repeated', () => withLine({}, async (port) => {
    const phone = await FakePhone.dial(port);
    const dose = await sayAll(phone, [...TO_READ_BACK, 'yes']);
    expect(dose.text).toMatch(/paracetamol/i);
    phone.interrupt(dose.text.slice(0, 40));
    const again = await phone.say('wait what');
    expect(again.text).toContain('before the important part');
    expect(again.text).toMatch(/paracetamol/i);
  }));

  test('emergency advice cannot be talked over', () => withLine({}, async (port, records) => {
    const phone = await FakePhone.dial(port);
    const reply = await sayAll(phone, ['english', 'headache', 'my chest is paining me']);
    expect(reply.interruptible).toBe(false);
    await phone.hangUp();
    await phone.until(() => records.length === 1, 'the record');
    expect(records[0]!.outcome).toBe('emergency');
  }));

  test('the call resumes where it was after a drop', () => withLine({}, async (port, records) => {
    const phone = await FakePhone.dial(port);
    const question = await sayAll(phone, ['english', 'no', 'toothache', '1 day']);
    await phone.drop();
    await phone.connect({ connectionType: 'reconnect', reconnectAttempt: 1 });
    const next = await phone.say('30');
    expect(next.text).not.toBe(question.text);
    await sayAll(phone, ['no', 'none', 'none', 'none', 'yes']);
    await phone.hangUp();
    await phone.until(() => records.length === 1, 'the record');
    expect(records[0]!.outcome).toBe('suggested');
  }));

  test('a reply made during the drop is heard after it', () => {
    let release = () => {};
    const interpreter = { interpret: () => new Promise<unknown>((done) => { release = () => done(null); }) };
    return withLine({ interpreter }, async (port) => {
      const phone = await FakePhone.dial(port);
      await phone.say('english');
      phone.prompt('toothache');
      await new Promise((r) => setTimeout(r, 50));
      await phone.drop();
      release();
      await new Promise((r) => setTimeout(r, 50));
      expect(phone.unread).toBe(0);
      await phone.connect({ connectionType: 'reconnect', reconnectAttempt: 1 });
      expect((await phone.listen()).text).not.toBe('');
    });
  });

  test('a call the server has lost starts again from the greeting', () => withLine({}, async (port) => {
    const phone = await FakePhone.dial(port);
    await sayAll(phone, ['english', 'toothache']);
    await phone.hangUp(); // the server forgets the call
    await phone.connect({ connectionType: 'reconnect', reconnectAttempt: 1 });
    expect((await phone.listen()).text).toBe(phone.greeting);
  }));

  test('a drop that never comes back is closed and recorded once', () => withLine({ reconnectMs: 100 }, async (port, records) => {
    const phone = await FakePhone.dial(port);
    await sayAll(phone, ['english', 'toothache']);
    await phone.drop();
    await phone.until(() => records.length > 0, 'the record');
    await new Promise((r) => setTimeout(r, 200));
    expect(records.map((r) => r.outcome)).toEqual(['incomplete']);
  }));

  test('broken, unknown and repeated messages do not disturb the call', () => withLine({}, async (port) => {
    const phone = await FakePhone.dial(port);
    await phone.say('english');
    await phone.say('no');
    for (const junk of ['', '{', '[]', 'null', '{"type":"prompt"}', '{"type":"prompt","voicePrompt":5,"last":true}', '{"type":"nope"}']) phone.send(junk);
    phone.send({ type: 'setup', sessionId: 'VXother', callSid: 'CAother' });
    phone.send({ type: 'prompt', voicePrompt: 'I have a', last: false });
    phone.send({ type: 'error', description: 'something' });
    expect((await phone.say('toothache')).text).toMatch(/how (many|long)/i);
    expect(phone.unread).toBe(0);
  }));

  test('stopping the server records the calls in progress and closes them', async () => {
    let phone: FakePhone | undefined;
    let kept: AnonymousRecord[] = [];
    await withLine({}, async (port, records) => {
      kept = records;
      phone = await FakePhone.dial(port);
      await sayAll(phone, ['english', 'toothache']);
    });
    expect(kept.map((r) => r.outcome)).toEqual(['incomplete']);
    await phone!.until(() => phone!.closeCode !== null, 'the socket to close');
    expect(phone!.closeCode).toBe(1012);
  });

  test('a call that runs too long is ended kindly', () => withLine({ timings: { maxCallMs: 200 } }, async (port, records) => {
    const phone = await FakePhone.dial(port);
    const bye = await phone.listen();
    expect(bye.text).toContain('hospital');
    await phone.until(() => phone.ended, 'the end message');
    expect(records).toHaveLength(1);
  }));
});

describe('texts', () => {
  const send = async (answer: string) => {
    const sent: [string, string][] = [];
    await withLine({ sendSms: async (to, body) => { sent.push([to, body]); } }, async (port, records) => {
      const phone = await FakePhone.dial(port);
      expect((await sayAll(phone, [...TO_READ_BACK, 'yes'])).text).toMatch(/text/i);
      await phone.say(answer);
      await phone.hangUp();
      await phone.until(() => records.length === 1, 'the record');
    });
    return sent;
  };
  test('sent once to the caller after a clear yes', async () => {
    const sent = await send('yes');
    expect(sent).toHaveLength(1);
    expect(sent[0]![0]).toBe(CALLER);
    expect(sent[0]![1]).toMatch(/paracetamol/i);
  });
  test('not sent without one', async () => { expect(await send('hmm maybe')).toEqual([]); });
});

test('the real program answers a call, reports its commit and logs nothing private', async () => {
  const program = spawn(process.execPath, ['src/server/main.ts'], {
    cwd: new URL('../..', import.meta.url),
    env: {
      ...process.env, PORT: '0', PUBLIC_HOST: HOST, TWILIO_AUTH_TOKEN: TOKEN, GIT_COMMIT: 'abcdef1234567890', RENDER_GIT_COMMIT: '',
      CLAUDE_OFF: '1', TWILIO_ACCOUNT_SID: '', TWILIO_PHONE_NUMBER: '',
    },
  });
  let log = '';
  program.stdout.on('data', (d) => { log += String(d); });
  program.stderr.on('data', (d) => { log += String(d); });
  try {
    const waiter = new FakePhone(0);
    await waiter.until(() => /listening on \d+/.test(log), `start-up, got: ${log}`, 20_000);
    const port = Number(/listening on (\d+)/.exec(log)![1]);
    const health = await (await fetch(`http://127.0.0.1:${port}/health`)).json() as Record<string, unknown>;
    expect(health).toMatchObject({ ok: true, claude: false });
    const phone = await FakePhone.dial(port);
    await phone.say('english');
    const version = await phone.say('what version are you');
    expect(version.text).toContain(String(health.commit).slice(0, 7).split('').join(' '));
    const dose = await sayAll(phone, ['no', 'my name is Adaeze and I have a toothache', ...TO_READ_BACK.slice(3), 'yes']);
    expect(dose.text).toMatch(/paracetamol/i);
    expect(dose.text).not.toMatch(/text (you|message)/i); // it cannot send one
    await phone.hangUp();
    await waiter.until(() => log.includes('"outcome":"suggested"'), 'the record');
    for (const secret of [CALLER, CALLER.slice(4), 'Adaeze', 'toothache', phone.callSid, TOKEN]) expect(log).not.toContain(secret);
  } finally {
    program.kill();
  }
});
