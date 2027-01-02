// The real program, started the way the host starts it: settings only from the environment,
// one disk, and a restart. Nothing here contacts Render, Twilio or Claude.
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../src/server/app.ts';
import { CALLER, FakePhone, HOST, TOKEN } from '../fake-phone.ts';
import { describe, expect, test } from '../harness.ts';

const ROOT = new URL('../../', import.meta.url);
const COMMIT = '0123456789abcdef0123456789abcdef01234567';
const read = (name: string) => readFileSync(new URL(name, ROOT), 'utf8');

/** Only what the host would give, so a setting from this machine cannot hide a missing one. */
const hosted = (extra: Record<string, string> = {}) => ({
  PATH: process.env.PATH ?? '', SYSTEMROOT: process.env.SYSTEMROOT ?? '', NODE_ENV: 'production',
  PORT: '0', RENDER_EXTERNAL_HOSTNAME: HOST, RENDER_GIT_COMMIT: COMMIT, TWILIO_AUTH_TOKEN: TOKEN, ...extra,
});

interface Program { child: ChildProcess; port: number; log: () => string; code: () => number | null }

async function start(env: Record<string, string>): Promise<Program> {
  const child = spawn(process.execPath, ['src/server/main.ts'], { cwd: ROOT, env });
  let log = '';
  let code: number | null = null;
  child.stdout.on('data', (d) => { log += String(d); });
  child.stderr.on('data', (d) => { log += String(d); });
  child.on('exit', (c) => { code = c ?? -1; });
  const program = { child, port: 0, log: () => log, code: () => code };
  await new FakePhone(0).until(() => /listening on \d+/.test(log) || code !== null, `start-up, got: ${log}`, 20_000);
  program.port = Number(/listening on (\d+)/.exec(log)?.[1] ?? 0);
  return program;
}

async function end({ child, code }: Program): Promise<void> {
  if (code() === null) child.kill('SIGTERM');
  await new FakePhone(0).until(() => code() !== null, 'the program to stop', 10_000);
}

const health = async (p: Program) => await (await fetch(`http://127.0.0.1:${p.port}/health`)).json() as Record<string, unknown>;
const withDisk = (file: string, key = 'k'.repeat(44)) => hosted({
  TWILIO_ACCOUNT_SID: `AC${'0'.repeat(32)}`, TWILIO_PHONE_NUMBER: '+15005550006', CHECK_BACK_KEY: key, CHECK_BACK_FILE: file,
});

describe('starting on the host', () => {
  test('the address and commit come from the host, and it only claims what it has', async () => {
    // Settings left blank in the dashboard arrive as empty text, not as missing.
    const p = await start(hosted({ PUBLIC_HOST: '', ANTHROPIC_API_KEY: '', CHECK_BACK_KEY: '', TWILIO_ACCOUNT_SID: '' }));
    try {
      expect(p.log()).toContain(`for ${HOST}`);
      expect(await health(p)).toMatchObject({ ok: true, commit: COMMIT, claude: false, checkBacks: false, browserCalls: false });
      const phone = await FakePhone.dial(p.port);
      await phone.say('english');
      await phone.hangUp();
    } finally { await end(p); }
  });

  test('with a Claude key it says Claude is on', async () => {
    const p = await start(hosted({ ANTHROPIC_API_KEY: 'not-a-real-key' }));
    try { expect(await health(p)).toMatchObject({ claude: true }); } finally { await end(p); }
  });

  test('without the Twilio token it stops and names what is missing', async () => {
    const p = await start(hosted({ TWILIO_AUTH_TOKEN: '' }));
    expect(p.code()).toBe(1);
    expect(p.log()).toContain('TWILIO_AUTH_TOKEN is not set');
  });
});

describe('the disk', () => {
  test('a promised call back survives a restart, and the wrong key never overwrites it', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'disk-')), 'check-backs.bin');
    let p = await start(withDisk(file));
    const empty = readFileSync(file).length;
    try {
      const phone = await FakePhone.dial(p.port);
      // ... is that right? yes. A text? No, because that would contact Twilio. A call back? Yes.
      for (const words of ['english', 'toothache', '1 day', '30', 'no', 'none', 'none', 'none', 'no', 'yes', 'no']) await phone.say(words);
      expect((await phone.say('yes')).text).toContain('I will call you tomorrow');
      await phone.hangUp();
      // Windows ends a program at once, without the clean stop it gets on the host.
      await phone.until(() => readFileSync(file).length > empty + 50, 'the promise to reach the disk');
    } finally { await end(p); }
    const kept = readFileSync(file);
    expect(kept.length).toBeGreaterThan(empty + 50);
    expect(kept.includes(CALLER)).toBe(false);

    p = await start(withDisk(file, 'x'.repeat(44)));
    expect(p.code()).toBe(1);
    expect(p.log()).toContain('CHECK_BACK_KEY');
    expect(readFileSync(file).equals(kept)).toBe(true);

    p = await start(withDisk(file));
    try {
      expect(await health(p)).toMatchObject({ checkBacks: true });
      expect(readFileSync(file).length).toBe(kept.length);
    } finally { await end(p); }
  });

  test('a disk that cannot be written stops the start, not the first caller', async () => {
    const blocked = join(mkdtempSync(join(tmpdir(), 'disk-')), 'a-file');
    writeFileSync(blocked, '');
    const p = await start(withDisk(join(blocked, 'check-backs.bin')));
    try {
      expect(p.code()).toBe(1);
      expect(p.log()).toMatch(/ENOTDIR|EEXIST|ENOENT/);
      expect(p.log()).not.toContain('listening');
    } finally { await end(p); }
  });
});

describe('stopping', () => {
  const callThenStop = async (sendSms: () => Promise<void>) => {
    const { server, stop } = createApp({
      host: HOST, twilioAuthToken: TOKEN, commit: COMMIT, sendSms, stopMs: 300,
      timings: { silenceMs: 60_000, fillerMs: 60_000, charsPerSecond: 1e9 },
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const phone = await FakePhone.dial((server.address() as { port: number }).port);
    for (const words of ['english', 'toothache', '1 day', '30', 'no', 'none', 'none', 'none', 'no', 'yes', 'yes']) await phone.say(words);
    const before = Date.now();
    await stop();
    return Date.now() - before;
  };

  test('a text the caller agreed to is sent before the server stops', async () => {
    let sent = false;
    await callThenStop(async () => { await new Promise((done) => setTimeout(done, 150)); sent = true; });
    expect(sent).toBe(true);
  });

  test('a text that never finishes cannot hold the server open', async () => {
    expect(await callThenStop(() => new Promise(() => {}))).toBeLessThan(5_000);
  });
});

describe('render.yaml', () => {
  const yaml = read('render.yaml');
  const settings = [...yaml.matchAll(/- key: (\w+)\n((?: {8}\w.*\n?)*)/g)].map((m) => ({ key: m[1]!, rest: m[2]!.trim() }));

  test('it asks for every setting the program reads, and no others', () => {
    const used = new Set([...read('src/server/main.ts').matchAll(/\b(?:env\.|need\(')([A-Z_]+)|\b(TWILIO_[A-Z_]+):/g)].map((m) => m[1] ?? m[2]!));
    // Given by the host, or only useful elsewhere.
    for (const given of ['PORT', 'RENDER_GIT_COMMIT', 'RENDER_EXTERNAL_HOSTNAME', 'GIT_COMMIT', 'PUBLIC_HOST', 'CLAUDE_OFF', 'CLAUDE_MODEL']) used.delete(given);
    expect(settings.map((s) => s.key).sort()).toEqual([...used].sort());
    for (const { key } of settings) expect(read('.env.example')).toContain(`${key}=`);
  });

  test('no secret is written in it', () => {
    expect(settings.length).toBeGreaterThan(8);
    for (const { key, rest } of settings) {
      if (['CHECK_BACK_FILE', 'BROWSER_CALLS_PER_HOUR'].includes(key)) continue;
      expect([key, rest]).toEqual([key, key === 'CHECK_BACK_KEY' ? 'generateValue: true' : 'sync: false']);
    }
  });

  test('call backs are kept on the disk, and only tested code is deployed', () => {
    const mount = /mountPath: (\S+)/.exec(yaml)![1]!;
    expect(settings.find((s) => s.key === 'CHECK_BACK_FILE')!.rest.startsWith(`value: ${mount}/`)).toBe(true);
    expect(yaml).toContain('autoDeployTrigger: checksPass');
    expect(yaml).toContain('healthCheckPath: /health');
    expect(existsSync(new URL('.node-version', ROOT))).toBe(true);
  });
});

describe('checking the live line', () => {
  const check = (args: string[]) => new Promise<{ code: number | null; log: string }>((done) => {
    const child = spawn(process.execPath, ['scripts/check-live.ts', ...args], { cwd: ROOT });
    let log = '';
    child.stdout.on('data', (d) => { log += String(d); });
    child.stderr.on('data', (d) => { log += String(d); });
    child.on('exit', (code) => done({ code, log }));
  });

  test('passes for our own server, and fails for the wrong version', async () => {
    const p = await start(hosted());
    try {
      const good = await check([`http://127.0.0.1:${p.port}`, '--commit', COMMIT]);
      expect(good.log).not.toContain('FAIL');
      expect(good.code).toBe(0);
      const old = await check([`http://127.0.0.1:${p.port}`, '--commit', 'f'.repeat(40)]);
      expect(old.code).toBe(1);
      expect(old.log).toMatch(/FAIL.*commit/i);
    } finally { await end(p); }
  });

  test('fails when nothing answers', async () => {
    expect((await check(['http://127.0.0.1:9', '--commit', COMMIT])).code).toBe(1);
  });
});
