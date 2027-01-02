// The test page in a real Chrome. The server and the page are real. Twilio's Voice SDK is
// replaced by a stand-in with the same events, because a real call needs a real account.
import type { AddressInfo } from 'node:net';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { after } from 'node:test';
import { createApp } from '../../src/server/app.ts';
import { HOST, TOKEN } from '../fake-phone.ts';
import { describe, expect, test } from '../harness.ts';

const browser = { accountSid: `AC${'1'.repeat(32)}`, apiKeySid: `SK${'2'.repeat(32)}`, apiKeySecret: 'not-a-real-secret', appSid: `AP${'3'.repeat(32)}` };

/** Same names and events as the SDK. `fake` lets a test play Twilio's part. */
const STAND_IN = `
  class Emitter { constructor() { this.h = {}; } on(n, f) { (this.h[n] ??= []).push(f); } emit(n, ...a) { for (const f of this.h[n] ?? []) f(...a); } }
  class Call extends Emitter { muted = false; mute(m) { this.muted = m; } isMuted() { return this.muted; } disconnect() { this.emit('disconnect', this); } }
  window.fake = { devices: 0, destroyed: 0 };
  window.Twilio = { Device: class extends Emitter {
    constructor(token) { super(); fake.token = token; fake.device = this; fake.devices += 1; }
    async connect() { if (fake.refuse) throw Object.assign(new Error('x'), fake.refuse); return (fake.call = new Call()); }
    destroy() { fake.destroyed += 1; }
  } };`;

let chrome: Promise<Browser> | undefined;
const launch = () => (chrome ??= chromium.launch({ channel: 'chrome', args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }));
after(async () => { await (await chrome)?.close(); });

interface Options { mic?: 'allowed' | 'blocked' | 'none'; on?: boolean; maxPerHour?: number; width?: number; realSdk?: boolean }
async function withPage(o: Options, run: (page: Page, problems: string[]) => Promise<void>) {
  const context = await (await launch()).newContext({ viewport: { width: o.width ?? 390, height: 844 } });
  const { server, stop } = createApp({
    host: HOST, twilioAuthToken: TOKEN, commit: 'abcdef1234567890', ...(o.on === false ? {} : { browser: { ...browser, maxPerHour: o.maxPerHour ?? 60 } }),
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  try {
    const page = await context.newPage();
    const problems: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
    page.on('pageerror', (e) => problems.push(String(e)));
    // The page believes it is on the public https address, so its security rules apply.
    await context.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.host !== HOST) { problems.push(`asked for ${url.host}`); return route.abort(); }
      if (url.pathname === '/favicon.ico') return route.fulfill({ status: 204 });
      if (url.pathname === '/voice-sdk.js' && !o.realSdk) return route.fulfill({ contentType: 'text/javascript', body: STAND_IN });
      const answer = await fetch(`http://127.0.0.1:${port}${url.pathname}`, { method: request.method(), headers: { origin: `https://${HOST}` } });
      await route.fulfill({ status: answer.status, headers: Object.fromEntries(answer.headers), body: Buffer.from(await answer.arrayBuffer()) });
    });
    if (o.mic === 'blocked' || o.mic === 'none') {
      const name = o.mic === 'none' ? 'NotFoundError' : 'NotAllowedError';
      await page.addInitScript(`navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('x', '${name}'))`);
    }
    await page.goto(`https://${HOST}/`);
    await run(page, problems);
  } finally {
    await context.close();
    await stop();
  }
}
const fake = (page: Page, code: string) => page.evaluate(`(() => { ${code} })()`);
const state = (page: Page) => page.evaluate('document.body.dataset.state') as Promise<string>;
/** Playwright's own waitForFunction uses eval, which the page's security rules forbid. */
async function until(page: Page, code: string) {
  for (let i = 0; i < 100; i += 1) {
    if (await page.evaluate(`Boolean(${code})`)) return;
    await page.waitForTimeout(50);
  }
  throw new Error(`waited 5 seconds for: ${code}`);
}
/** How far a ribbon swings from top to bottom, in drawing units. */
const tall = (page: Page, who: string) => page.evaluate(`(() => { const y = document.getElementById('ribbon-${who}').getAttribute('d').match(/ -?[\\d.]+/g).map(Number); return Math.max(...y) - Math.min(...y); })()`) as Promise<number>;
async function connect(page: Page) {
  await page.getByRole('button', { name: 'Start call' }).click();
  await until(page, 'window.fake.call');
  await fake(page, "fake.call.emit('accept', fake.call)");
}

describe('the test page', () => {
  test('a whole call: start, talk, mute, end, call again', () => withPage({}, async (page, problems) => {
    await connect(page);
    expect(await page.getByRole('status').textContent()).toBe('Connected');
    expect(await page.getByRole('button', { name: 'Start call' }).count()).toBe(0);
    // Each ribbon follows its own voice, and only that one.
    expect(await tall(page, 'you')).toBeLessThan(60);
    await fake(page, "fake.call.emit('volume', 0.64, 0)");
    await page.waitForTimeout(600);
    expect(await tall(page, 'you')).toBeGreaterThan(120);
    expect(await tall(page, 'line')).toBeLessThan(60);
    await fake(page, "fake.call.emit('volume', 0, 0.64)");
    await page.waitForTimeout(600);
    expect(await tall(page, 'you')).toBeLessThan(60);
    expect(await tall(page, 'line')).toBeGreaterThan(120);
    await page.getByRole('button', { name: 'Mute' }).click();
    expect(await page.evaluate('fake.call.muted')).toBe(true);
    expect(await page.getByRole('button', { name: 'Unmute' }).getAttribute('aria-pressed')).toBe('true');
    await until(page, "document.getElementById('clock').textContent !== '0:00'");
    await page.getByRole('button', { name: 'End call' }).click();
    expect(await page.getByRole('status').textContent()).toBe('Call ended');
    // Never softer than what the line may have just said.
    expect(await page.locator('#message').textContent()).toContain('hospital, go now');
    expect(await page.evaluate('fake.destroyed')).toBe(1);
    const first = await page.evaluate('fake.token');
    await page.getByRole('button', { name: 'Call again' }).click();
    await until(page, 'fake.devices === 2');
    expect(await page.evaluate('fake.token')).not.toBe(first);
    expect(problems).toEqual([]);
  }));

  test.each([
    ['the microphone is blocked', { mic: 'blocked' }, 'microphone is blocked'],
    ['there is no microphone', { mic: 'none' }, 'No working microphone'],
    ['browser calls are off', { on: false }, 'not switched on yet'],
    ['too many calls this hour', { maxPerHour: 0 }, 'try again later'],
  ] as [string, Options, string][])('when %s it says so, and nothing is dialled', (_name, o, words) => withPage(o, async (page) => {
    await page.getByRole('button', { name: 'Start call' }).click();
    await until(page, "document.body.dataset.state === 'problem'");
    expect(await page.locator('#message').textContent()).toContain(words);
    expect(await page.evaluate('fake.devices')).toBe(0);
    expect(await page.getByRole('button', { name: 'Try again' }).isEnabled()).toBe(true);
  }));

  test('a call cut off half way is not shown as finished', () => withPage({}, async (page) => {
    await connect(page);
    await fake(page, "const c = fake.call; c.emit('error', { code: 53405 }); c.emit('disconnect', c);");
    expect(await state(page)).toBe('problem');
    expect(await page.locator('#message').textContent()).toContain('cut off');
  }));
  test('Twilio refuses before the call starts', () => withPage({}, async (page) => {
    await fake(page, 'fake.refuse = { code: 31005 }');
    await page.getByRole('button', { name: 'Start call' }).click();
    await until(page, "document.body.dataset.state === 'problem'");
    expect(await page.locator('#message').textContent()).toContain('internet connection');
  }));
  test('pressing start twice makes one call', () => withPage({}, async (page) => {
    await fake(page, "const b = document.getElementById('start'); b.click(); b.click();");
    await until(page, 'window.fake.call');
    expect(await page.evaluate('fake.devices')).toBe(1);
  }));
  test('it works with the keyboard alone', () => withPage({}, async (page) => {
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await until(page, 'window.fake.call');
    await fake(page, "fake.call.emit('accept', fake.call)");
    expect(await page.evaluate('document.activeElement.id')).toBe('end');
    await page.keyboard.press('Enter');
    expect(await state(page)).toBe('ended');
    expect(await page.evaluate('document.activeElement.id')).toBe('start');
  }));
  test.each([360, 390, 768, 1280])('at %s px nothing runs off the side and buttons are big enough', (width) => withPage({ width }, async (page) => {
    await connect(page);
    expect(await page.evaluate('document.documentElement.scrollWidth - innerWidth')).toBeLessThanOrEqual(0);
    const small = await page.evaluate("[...document.querySelectorAll('button,a')].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 44).map((e) => e.textContent)");
    expect(small).toEqual([]);
  }));
  test("Twilio's real SDK loads under the page's security rules", () => withPage({ realSdk: true }, async (page, problems) => {
    expect(await page.evaluate('typeof Twilio.Device')).toBe('function');
    expect(await page.evaluate('Twilio.Device.isSupported')).toBe(true);
    expect(problems).toEqual([]);
  }));
});
