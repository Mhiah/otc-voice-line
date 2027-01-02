import { CallSession } from '../../src/flow/session.ts';
import type { Offers } from '../../src/flow/session.ts';
import { parseVolunteered } from '../../src/flow/understand.ts';
import { describe, expect, test } from '../harness.ts';

async function toDecision(offers: Partial<Offers> = {}) {
  const session = new CallSession({ offers });
  session.greet();
  let reply = { text: '', interruptible: true, end: false };
  for (const line of ['english', 'no', 'toothache', '1 day', '30', 'no', 'none', 'none', 'none', 'yes']) reply = await session.handle(line);
  expect(session.decision?.kind).toBe('suggest');
  return { session, text: reply.text };
}

describe('danger signs are asked about first', () => {
  const start = async (...lines: string[]) => {
    const session = new CallSession();
    session.greet();
    let text = '';
    for (const line of lines) ({ text } = await session.handle(line));
    return { session, text };
  };
  test('straight after the language, before what is wrong', async () => {
    expect((await start('english')).text).toMatch(/^First.*chest pain.*yes or no/);
    expect((await start('pidgin')).text).toMatch(/^First.*chest pain/i);
  });
  test('"yes" ends it there, with nothing else asked', async () => {
    const { session, text } = await start('english', 'yes');
    expect(text).toMatch(/nearest hospital/);
    expect(session.decision?.kind).toBe('emergency');
  });
  test('a caller who opens with the problem is not asked for it again', async () => {
    const opened = await start('I have a headache since yesterday');
    expect(opened.text).toContain('chest pain');
    const { session, text } = await start('I have a headache since yesterday', 'no');
    expect(session.context.answers).toMatchObject({ dangerCheck: 'none', complaints: ['headache'], durationDays: 1 });
    expect(text).toContain('How old');
  });
  test('the problem given in place of yes or no is kept, and the question is asked again', async () => {
    const { session, text } = await start('english', 'I have a toothache');
    expect(text).toContain('chest pain');
    expect(text).not.toContain('did not get that');
    expect(session.context.answers.dangerCheck).toBeUndefined(); // telling us the problem is not a "no"
    expect((await session.handle('no')).text).toContain('How many days');
  });
  test('"no, just a headache" answers both', async () => {
    const { session, text } = await start('english', 'no, I just have a headache');
    expect(session.context.answers).toMatchObject({ dangerCheck: 'none', complaints: ['headache'] });
    expect(text).toContain('How many days');
  });
  test('a "no" with something not understood is not a no', async () => {
    for (const said of ['no, I have a headache and my neck feels funny', "I don't know, I have a headache", 'I have a headache']) {
      expect((await start('english', said)).session.context.answers.dangerCheck).toBeUndefined();
    }
  });
  test('a caller who never answers it gets no medicine', async () => {
    const { session } = await start('english', 'hmm', 'hmm', 'toothache', '1 day', '30', 'no', 'none', 'none', 'none', 'yes');
    expect(session.context.answers.dangerCheck).toBe('unknown');
    expect(session.decision?.kind).toBe('refer');
  });
  test('saying the read-back is wrong starts again from the danger question', async () => {
    const { session, text } = await start('english', 'no', 'toothache', '1 day', '30', 'no', 'none', 'none', 'none', 'no that is wrong');
    expect(text).toContain('chest pain');
    expect(session.context.answers).toEqual({});
    // The first problem belonged to the rejected answers.
    expect((await session.handle('no')).text).toContain('What is the problem');
  });
});

describe('the line only offers what it can do', () => {
  test('no text and no call back when it can do neither', async () => {
    const { session, text } = await toDecision({ sms: false, checkBack: false });
    expect(text).toContain('Did you hear all of that?');
    const bye = await session.handle('yes');
    expect(bye.end).toBe(true);
    expect(session.sms()).toBeNull();
    expect(text + bye.text).not.toMatch(/text you|text message|call you/i);
  });

  test('"no" repeats the advice, but not for ever', async () => {
    const { session } = await toDecision({ sms: false, checkBack: false });
    for (let i = 0; i < 2; i += 1) expect((await session.handle('no')).text).toMatch(/paracetamol/i);
    expect((await session.handle('no')).end).toBe(true);
  });

  test('a text but no call back', async () => {
    const { session } = await toDecision({ sms: true, checkBack: false });
    expect((await session.handle('yes')).end).toBe(true);
    expect(session.sms()).toMatch(/paracetamol/i);
  });
});

describe('cutting off the advice', () => {
  test('cut off early: repeated', async () => {
    const { session, text } = await toDecision();
    session.interrupt(text.slice(0, 60));
    expect((await session.handle('wait what')).text).toContain('before the important part');
  });
  test('unknown how much was heard: repeated', async () => {
    const { session } = await toDecision();
    session.interrupt();
    expect((await session.handle('yes')).text).toContain('before the important part');
  });
  test('all of it heard, only the question after it was cut: not repeated', async () => {
    const { session, text } = await toDecision();
    session.interrupt(text.slice(0, -10));
    expect((await session.handle('yes')).text).not.toContain('before the important part');
  });
});

test('a danger sign after the goodbye still wins', async () => {
  const { session } = await toDecision({ sms: false, checkBack: false });
  expect((await session.handle('yes')).end).toBe(true);
  const reply = await session.handle('wait, my chest is paining me');
  expect(reply.text).toMatch(/hospital/i);
  expect(reply.interruptible).toBe(false);
  expect(session.record()).toMatchObject({ outcome: 'emergency', medicineIds: [] });
});

test('"it started three days ago" is a duration, a new medicine is not', () => {
  expect(parseVolunteered('durationDays', 'toothache, it started three days ago')).toBe(3);
  expect(parseVolunteered('durationDays', 'I started taking warfarin 3 days ago')).toBeUndefined();
});

test('a cancelled turn leaves no trace', async () => {
  const stop = new AbortController();
  const aware = new CallSession({
    interpreter: { interpret: ({ signal }) => new Promise((_, fail) => { signal!.addEventListener('abort', () => fail(new Error('stopped'))); }) },
  });
  aware.greet();
  await aware.handle('english');
  const before = JSON.stringify([aware.state, aware.context]);
  const turn = aware.handle('just give me amoxicillin for this thing', stop.signal);
  stop.abort();
  await expect(turn).rejects.toThrow();
  expect(JSON.stringify([aware.state, aware.context])).toBe(before);
  expect(aware.record().restrictedRequestsRefused).toBe(0);
});
