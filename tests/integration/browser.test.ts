// The server side of calling from a browser: the page's files, the passes, and who may use them.
import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createApp } from '../../src/server/app.ts';
import type { AppOptions } from '../../src/server/app.ts';
import { BrowserPasses } from '../../src/server/browser.ts';
import { FakePhone, HOST, TOKEN, post } from '../fake-phone.ts';
import { describe, expect, test } from '../harness.ts';

const browser = { accountSid: `AC${'1'.repeat(32)}`, apiKeySid: `SK${'2'.repeat(32)}`, apiKeySecret: 'not-a-real-secret', appSid: `AP${'3'.repeat(32)}` };

async function withServer(options: Partial<AppOptions>, run: (port: number) => Promise<void>) {
  const { server, stop } = createApp({ host: HOST, twilioAuthToken: TOKEN, commit: 'abcdef1234567890', ...options });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  try { await run((server.address() as AddressInfo).port); } finally { await stop(); }
}
const ask = (port: number, origin: string | null = `https://${HOST}`) =>
  fetch(`http://127.0.0.1:${port}/browser-token`, { method: 'POST', headers: origin ? { origin } : {} });

/** Reads a pass and checks its signature by hand, without Twilio's library. */
function open(token: string) {
  const [head, body, signature] = token.split('.') as [string, string, string];
  expect(createHmac('sha256', browser.apiKeySecret).update(`${head}.${body}`).digest('base64url')).toBe(signature);
  return JSON.parse(Buffer.from(body, 'base64url').toString()) as Record<string, any>;
}

describe('passes', () => {
  test('a pass can only call our own line, and ends after 15 minutes', () => withServer({ browser }, async (port) => {
    const answer = await ask(port);
    expect(answer.status).toBe(200);
    expect(answer.headers.get('cache-control')).toBe('no-store');
    const pass = open((await answer.json() as { token: string }).token);
    expect(pass.sub).toBe(browser.accountSid);
    expect(pass.exp - pass.iat).toBe(900);
    expect(pass.grants.voice.outgoing).toEqual({ application_sid: browser.appSid });
    expect(pass.grants.voice.incoming?.allow ?? false).toBe(false);
    expect(Object.keys(pass.grants).sort()).toEqual(['identity', 'voice']);
    expect(pass.grants.identity).toMatch(/^web_[0-9a-f]{24}$/);
  }));
  test.each(['https://evil.example', `http://${HOST}`, 'null', null])('another site (%j) gets none', (origin) => withServer({ browser }, async (port) => {
    expect((await ask(port, origin)).status).toBe(403);
  }));
  test('without the settings it says so', () => withServer({}, async (port) => { expect((await ask(port)).status).toBe(503); }));
  test('there is an hourly limit, and it clears', () => {
    let now = 0;
    const passes = new BrowserPasses({ ...browser, maxPerHour: 2 }, () => now);
    expect([passes.give(), passes.give(), passes.give()].map(Boolean)).toEqual([true, true, false]);
    now = 3_600_000;
    expect(passes.give()).not.toBeNull();
  });
  test('the limit reaches the page as 429', () => withServer({ browser: { ...browser, maxPerHour: 1 } }, async (port) => {
    await ask(port);
    expect((await ask(port)).status).toBe(429);
  }));
});

describe('a call from a browser', () => {
  const ring = (port: number, From: string, CallSid: string) => post(port, '/voice', { CallSid, From, To: '', Direction: 'inbound' });
  test('one pass makes one call, and a repeated webhook is not a second call', () => withServer({ browser }, async (port) => {
    expect((await ring(port, 'client:web_a', 'CA1')).body).toContain('<ConversationRelay');
    expect((await ring(port, 'client:web_a', 'CA1')).body).toContain('<ConversationRelay');
    expect((await ring(port, 'client:web_a', 'CA2')).body).not.toContain('<ConversationRelay');
    expect((await ring(port, 'client:web_b', 'CA3')).body).toContain('<ConversationRelay');
  }));
  test('browser callers we never gave a pass are turned away', () => withServer({ browser }, async (port) => {
    expect((await ring(port, 'client:someone', 'CA1')).body).not.toContain('<ConversationRelay');
  }));
  test('they are turned away when browser calls are off', () => withServer({}, async (port) => {
    expect((await ring(port, 'client:web_a', 'CA1')).body).not.toContain('<ConversationRelay');
  }));
  test('ordinary phone calls are not affected', () => withServer({ browser }, async (port) => {
    const phone = await FakePhone.dial(port);
    expect((await phone.say('english')).text.length).toBeGreaterThan(5);
  }));
});

describe('the page files', () => {
  test('the page is served with strict headers and no settings in it', () => withServer({ browser }, async (port) => {
    const answer = await fetch(`http://127.0.0.1:${port}/`);
    const html = await answer.text();
    expect(answer.status).toBe(200);
    expect(answer.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(answer.headers.get('content-security-policy')).not.toContain('unsafe');
    expect(html).toContain(`<link rel="canonical" href="https://${HOST}/">`);
    expect(html).toContain('abcdef1');
    expect(html).not.toContain('{{');
    for (const secret of [...Object.values(browser), TOKEN]) expect(html).not.toContain(secret);
  }));
  test('every file the page asks for exists', () => withServer({}, async (port) => {
    const get = (path: string) => fetch(`http://127.0.0.1:${port}${path}`);
    const html = await (await get('/')).text();
    const css = await (await get('/page.css')).text();
    const wanted = [...html.matchAll(/(?:src|srcset|href)="(\/[^"]+)"/g), ...html.matchAll(new RegExp(`og:image" content="https://${HOST}([^"]+)`, 'g')), ...css.matchAll(/url\("?(\/[^")]+)/g)].map((m) => m[1]!);
    expect(wanted.length).toBeGreaterThan(5);
    for (const path of wanted) expect([path, (await get(path)).status]).toEqual([path, 200]);
    for (const [, id] of html.matchAll(/<use href="#([^"]+)"/g)) expect(html).toContain(`id="${id}"`);
  }));
  test.each(['/.env', '/../package.json', '/..%2f.env', '/src/server/main.ts', '/index.html', '/data/medicines.json'])('%s cannot be read', (path) => withServer({}, async (port) => {
    expect((await fetch(`http://127.0.0.1:${port}${path}`)).status).toBe(404);
  }));
});
