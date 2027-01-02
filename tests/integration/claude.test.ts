// The real Anthropic SDK and the real phone server against a fake Claude API on this
// machine. This proves how failures are handled, not how well Claude understands callers.
import Anthropic from '@anthropic-ai/sdk';
import { createServer } from 'node:http';
import type { ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { detectDanger } from '../../src/safety/danger.ts';
import { createApp } from '../../src/server/app.ts';
import { createClaude, replySchema } from '../../src/server/claude.ts';
import type { Timings } from '../../src/server/relay.ts';
import { SLOTS } from '../../src/safety/types.ts';
import { CALLER, FakePhone, HOST, TOKEN } from '../fake-phone.ts';
import { describe, expect, test } from '../harness.ts';

interface Seen { body: any; cancelled: boolean }
type Answer = (res: ServerResponse, n: number) => void;

const message = (text: string, stop_reason = 'end_turn') => (res: ServerResponse) => {
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
    id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-6', stop_reason, stop_sequence: null,
    content: text ? [{ type: 'text', text }] : [], usage: { input_tokens: 1, output_tokens: 1 },
  }));
};
const says = (o: object) => message(JSON.stringify(o));
const hangs: Answer = () => {};

async function withClaude(answer: Answer, run: (phone: FakePhone, seen: Seen[]) => Promise<void>, timings: Partial<Timings> = {}, timeoutMs = 400) {
  const seen: Seen[] = [];
  const api = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      const entry = { body: JSON.parse(raw), cancelled: false };
      seen.push(entry);
      res.on('close', () => { entry.cancelled = !res.writableFinished; });
      answer(res, seen.length);
    });
  });
  await new Promise<void>((done) => api.listen(0, '127.0.0.1', done));
  const client = new Anthropic({ apiKey: 'test', baseURL: `http://127.0.0.1:${(api.address() as AddressInfo).port}` });
  const line = createApp({
    host: HOST, twilioAuthToken: TOKEN, commit: 'test', interpreter: createClaude({ client, timeoutMs }),
    timings: { silenceMs: 60_000, fillerMs: 60_000, charsPerSecond: 1e9, ...timings },
  });
  await new Promise<void>((done) => line.server.listen(0, '127.0.0.1', done));
  try {
    const phone = await FakePhone.dial((line.server.address() as AddressInfo).port);
    await phone.say('english');
    await phone.say('no'); // the danger question
    await run(phone, seen);
    expect(phone.problems).toEqual([]);
  } finally {
    await line.stop();
    api.closeAllConnections();
    await new Promise((done) => api.close(done));
  }
}

const ODD_DANGER = 'there is a fire behind my breastbone and it is running down my arm';

describe('what Claude may add', () => {
  test('a danger sign the plain rules missed sends the caller to hospital', async () => {
    expect(detectDanger(ODD_DANGER)).toEqual([]); // otherwise this proves nothing about Claude
    await withClaude(says({ dangers: ['chest_pain'], value: [], say: '' }), async (phone) => {
      const reply = await phone.say(ODD_DANGER);
      expect(reply.text).toMatch(/hospital/i);
      expect(reply.interruptible).toBe(false);
    });
  });

  test('a medicine it names is never spoken', () =>
    withClaude(says({ dangers: [], value: ['toothache'], say: 'Take amoxicillin now.' }), async (phone) => {
      const reply = await phone.say('my tooth is paining me very much');
      expect(reply.text).not.toMatch(/amoxicillin|take/i);
      expect(reply.text).toMatch(/how (many|long)/i);
    }));

  test('it is asked nothing when a short answer is already clear', () =>
    withClaude(says({ dangers: [], value: null, say: '' }), async (phone, seen) => {
      await phone.say('toothache');
      const before = seen.length;
      await phone.say('1 day');
      await phone.say('30');
      await phone.say('no');
      expect(seen.length).toBe(before);
    }));
});

describe('what Claude is sent', () => {
  test('the question and the sentence, without the number or the call', () =>
    withClaude(says({ dangers: [], value: [], say: '' }), async (phone, seen) => {
      await phone.say('my tooth is paining me very much');
      const { body } = seen[0]!;
      expect(body.model).toBe('claude-opus-5-6');
      expect(body.output_config.effort).toBe('low');
      expect(body.fallbacks).toBe('default');
      expect(body).not.toHaveProperty('temperature');
      const sent = JSON.stringify(body);
      expect(sent).toContain('my tooth is paining me very much');
      for (const secret of [CALLER, CALLER.slice(1), phone.callSid, phone.sessionId]) expect(sent).not.toContain(secret);
    }));

  test('every question has a closed answer format with no place for a medicine name', () => {
    for (const slot of [null, ...SLOTS]) {
      const schema = replySchema(slot) as { additionalProperties: boolean; properties: Record<string, unknown> };
      expect(schema.additionalProperties).toBe(false);
      expect(Object.keys(schema.properties).every((k) => ['dangers', 'value', 'say'].includes(k))).toBe(true);
    }
    expect(replySchema('dangerCheck').properties).not.toHaveProperty('value');
  });
});

describe('when Claude fails, the call carries on', () => {
  const fail = (status: number): Answer => (res) => {
    res.writeHead(status, { 'content-type': 'application/json' }).end('{"type":"error","error":{"type":"api_error","message":"x"}}');
  };
  const danger = JSON.stringify({ dangers: ['chest_pain'], value: [], say: '' });
  test.each([
    ['too slow', hangs],
    ['overloaded', fail(529)],
    ['server error', fail(500)],
    ['bad key', fail(401)],
    ['connection cut', (res: ServerResponse) => { res.destroy(); }],
    ['not JSON', message('I think you should')],
    ['empty', message('')],
    // Cut off or declined output is thrown away, even if it can be read.
    ['cut off', message(danger, 'max_tokens')],
    ['declined', message(danger, 'refusal')],
    ['format not kept', message(danger, 'schema_enforcement_failed')],
  ] as [string, Answer][])('%s', (_name, answer) => withClaude(answer, async (phone, seen) => {
    const started = Date.now();
    const reply = await phone.say('my tooth is paining me very much');
    expect(reply.text).toMatch(/how (many|long)/i);
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(seen).toHaveLength(1); // no retry while the caller waits
  }));
});

describe('talking while Claude is thinking', () => {
  const first = 'my tooth is paining me very much';

  test('more words cancel the first request, and both parts are handled together', () =>
    withClaude((res, n) => (n === 1 ? undefined : says({ dangers: [], value: ['toothache'], say: '' })(res)), async (phone, seen) => {
      phone.prompt(first);
      await phone.until(() => seen.length === 1, 'the first request');
      const reply = await phone.say('it started three days ago');
      await phone.until(() => seen[0]!.cancelled, 'the first request to be cancelled');
      expect(seen[1]!.body.messages[0].content).toContain(first);
      expect(seen[1]!.body.messages[0].content).toContain('three days ago');
      expect(reply.text).not.toMatch(/how (many|long)/i); // the duration was heard too
      expect(phone.unread).toBe(0); // one reply, not two
    }, {}, 5_000));

  test('cutting in cancels at once, and what was said is not lost', () =>
    withClaude((res, n) => (n === 1 ? undefined : says({ dangers: [], value: ['toothache'], say: '' })(res)), async (phone, seen) => {
      phone.prompt(first);
      await phone.until(() => phone.partial.includes('Okay'), 'the filler word');
      phone.interrupt('Okay.');
      await phone.until(() => seen[0]!.cancelled, 'the request to be cancelled', 1_000);
      expect(seen).toHaveLength(1);
      expect((await phone.listen()).text).toMatch(/how (many|long)/i); // nothing more was said, so carry on
      expect(seen[1]!.body.messages[0].content).toContain(first);
    }, { fillerMs: 50, holdMs: 300 }, 5_000));

  test('hanging up cancels the request', () => withClaude(hangs, async (phone, seen) => {
    phone.prompt(first);
    await phone.until(() => seen.length === 1, 'the request');
    await phone.hangUp();
    await phone.until(() => seen[0]!.cancelled, 'the request to be cancelled', 1_000);
  }, {}, 5_000));
});
