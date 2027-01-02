// The test page, and the passes that let a browser call the line.
//
// Anyone can open the page and every call costs money, so a pass is narrow: it can only
// reach our own line, works for one call, and only so many are given out each hour.
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import twilio from 'twilio';

export interface BrowserCalls {
  accountSid: string;
  apiKeySid: string;
  apiKeySecret: string;
  /** The TwiML App whose Voice URL is our /voice. */
  appSid: string;
  maxPerHour?: number;
}

const HOUR = 3_600_000;
/** Longer than the longest call, so that a call can still reconnect near its end. */
const PASS_SECONDS = 15 * 60;
const PREFIX = 'web_';

export class BrowserPasses {
  private readonly o: BrowserCalls;
  private readonly now: () => number;
  private given: number[] = [];
  private readonly used = new Map<string, { callSid: string; at: number }>();

  constructor(o: BrowserCalls, now: () => number = Date.now) {
    this.o = o;
    this.now = now;
  }

  /** Null means too many were given out in the last hour. */
  give(): string | null {
    const now = this.now();
    this.given = this.given.filter((t) => now - t < HOUR);
    if (this.given.length >= (this.o.maxPerHour ?? 60)) return null;
    this.given.push(now);
    const { AccessToken } = twilio.jwt;
    const token = new AccessToken(this.o.accountSid, this.o.apiKeySid, this.o.apiKeySecret, {
      identity: PREFIX + randomBytes(12).toString('hex'), ttl: PASS_SECONDS,
    });
    token.addGrant(new AccessToken.VoiceGrant({ outgoingApplicationSid: this.o.appSid, incomingAllow: false }));
    return token.toJwt();
  }

  /** May this caller start this call? Twilio may send the same call twice, which is fine. */
  accept(from: string, callSid: string): boolean {
    const now = this.now();
    for (const [id, { at }] of this.used) if (now - at > HOUR) this.used.delete(id);
    const before = this.used.get(from);
    if (before) return before.callSid === callSid;
    if (!from.startsWith(`client:${PREFIX}`)) return false;
    this.used.set(from, { callSid, at: now });
    return true;
  }
}

export interface PageFile { type: string; body: Buffer }

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
};

/** Every file the page may use, read once. Nothing else on the disk can be asked for. */
export function loadPage(o: { host: string; commit: string }): Map<string, PageFile> {
  const root = fileURLToPath(new URL('../../web/', import.meta.url));
  const files = new Map<string, PageFile>();
  for (const name of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
    const type = TYPES[extname(name)];
    if (type) files.set(`/${name.replaceAll('\\', '/')}`, { type, body: readFileSync(join(root, name)) });
  }
  const html = files.get('/index.html')!.body.toString('utf8')
    .replaceAll('{{HOST}}', o.host).replace('{{COMMIT}}', o.commit.slice(0, 7))
    .replace('{{ICONS}}', files.get('/icons.svg')!.body.toString('utf8'));
  files.delete('/index.html');
  files.set('/', { type: TYPES['.html']!, body: Buffer.from(html) });
  const sdk = dirname(createRequire(import.meta.url).resolve('@twilio/voice-sdk'));
  files.set('/voice-sdk.js', { type: TYPES['.js']!, body: readFileSync(join(sdk, '../dist/twilio.min.js')) });
  return files;
}

/** The addresses are the ones Twilio lists in the Voice SDK's README. */
export const PAGE_HEADERS = {
  'content-security-policy': [
    "default-src 'none'", "script-src 'self'", "style-src 'self'", "font-src 'self'", "img-src 'self'",
    'media-src mediastream: https://media.twiliocdn.com https://sdk.twilio.com',
    "connect-src 'self' https://eventgw.twilio.com wss://voice-js.roaming.twilio.com https://media.twiliocdn.com https://sdk.twilio.com",
    "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
  ].join('; '),
  'permissions-policy': 'microphone=(self)',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'strict-transport-security': 'max-age=31536000',
};
