// Plays Twilio's part on this machine: signs the webhook, reads the TwiML, opens the
// Conversation Relay socket and refuses any message Twilio would refuse. No audio.
// It signs requests with its own code, so it does not share a mistake with the server.
import { createHmac } from 'node:crypto';
import { WebSocket } from 'ws';

export const HOST = 'line.example.test';
export const TOKEN = 'test-token-not-a-real-one';
export const CALLER = '+2348000000001';

export type Message = Record<string, unknown>;

export function sign(url: string, form: Record<string, string>, token = TOKEN): string {
  const signed = url + Object.keys(form).sort().map((k) => k + form[k]).join('');
  return createHmac('sha1', token).update(signed, 'utf8').digest('base64');
}

export async function post(port: number, path: string, form: Record<string, string>, signature?: string | null): Promise<{ status: number; body: string }> {
  const given = signature === undefined ? sign(`https://${HOST}${path}`, form) : signature;
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...(given === null ? {} : { 'x-twilio-signature': given }) },
    body: new URLSearchParams(form).toString(),
  });
  return { status: res.status, body: await res.text() };
}

/** What Twilio documents for each message we may send. Returns what is wrong, or null. */
export function invalid(m: Message): string | null {
  const fields: Record<string, Record<string, string>> = {
    text: { type: 'string', token: 'string', last: 'boolean', lang: 'string', interruptible: 'boolean', preemptible: 'boolean' },
    end: { type: 'string', handoffData: 'string' },
  };
  const allowed = fields[String(m.type)];
  if (!allowed) return `unknown type ${String(m.type)}`;
  for (const [key, value] of Object.entries(m)) {
    if (!allowed[key]) return `unknown field ${key}`;
    if (typeof value !== allowed[key]) return `${key} must be a ${allowed[key]}`;
  }
  return m.type === 'text' && typeof m.token !== 'string' ? 'text needs a token' : null;
}

const attribute = (xml: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(xml)?.[1] ?? '';

export interface Spoken { text: string; interruptible: boolean }

let calls = 0;

export class FakePhone {
  readonly port: number;
  readonly callSid: string;
  readonly sessionId: string;
  ticket = '';
  checkBack = '';
  greeting = '';
  ended = false;
  closeCode: number | null = null;
  readonly problems: string[] = [];
  private outbound = '';
  private socket: WebSocket | null = null;
  private tokens: string[] = [];
  private readonly heard: Spoken[] = [];
  private waiting: (() => void)[] = [];

  constructor(port: number) {
    calls += 1;
    this.port = port;
    this.callSid = `CAtest${calls}`;
    this.sessionId = `VXtest${calls}`;
  }

  /** Rings the line and picks up. */
  static async dial(port: number): Promise<FakePhone> {
    const phone = new FakePhone(port);
    const { status, body } = await post(port, '/voice', { CallSid: phone.callSid, From: CALLER, To: '+15005550006' });
    if (status !== 200) throw new Error(`webhook answered ${status}`);
    if (!attribute(body, 'url').startsWith(`wss://${HOST}/`)) throw new Error(`no socket address in ${body}`);
    phone.greeting = attribute(body, 'welcomeGreeting');
    phone.ticket = /<Parameter name="ticket" value="([^"]*)"/.exec(body)?.[1] ?? '';
    await phone.connect();
    return phone;
  }

  /** Twilio rings someone for us, they pick up, and it asks the server what to do. Null means it hung up. */
  static async answer(port: number, url: string, to: string, answeredBy = 'human'): Promise<FakePhone | null> {
    const phone = new FakePhone(port);
    phone.outbound = to;
    const path = url.replace(`https://${HOST}`, '');
    const { status, body } = await post(port, path, { CallSid: phone.callSid, From: '+15005550006', To: to, Direction: 'outbound-api', AnsweredBy: answeredBy });
    if (status !== 200) throw new Error(`webhook answered ${status}`);
    if (!body.includes('<ConversationRelay')) {
      if (!/<Response>\s*<Hangup\s*\/>\s*<\/Response>/.test(body)) throw new Error(`expected a plain hang up, got ${body}`);
      return null;
    }
    phone.greeting = attribute(body, 'welcomeGreeting');
    phone.ticket = /<Parameter name="ticket" value="([^"]*)"/.exec(body)?.[1] ?? '';
    phone.checkBack = /<Parameter name="checkBack" value="([^"]*)"/.exec(body)?.[1] ?? '';
    await phone.connect();
    return phone;
  }

  async connect(setup: Message = {}): Promise<void> {
    await this.open();
    this.send({
      type: 'setup', sessionId: this.sessionId, callSid: this.callSid, from: this.outbound ? '+15005550006' : CALLER, to: this.outbound || '+15005550006',
      direction: this.outbound ? 'outbound-api' : 'inbound', callType: 'PSTN', callStatus: 'RINGING', customParameters: { ticket: this.ticket, ...(this.checkBack ? { checkBack: this.checkBack } : {}) }, ...setup,
    });
  }

  async open(): Promise<void> {
    const socket = new WebSocket(`ws://127.0.0.1:${this.port}/relay`);
    this.socket = socket;
    this.closeCode = null;
    socket.on('message', (data) => this.receive(JSON.parse(String(data)) as Message));
    socket.on('close', (code) => { if (this.socket === socket) this.closeCode = code; this.wake(); });
    await new Promise<void>((done, fail) => { socket.once('open', () => done()); socket.once('error', fail); });
  }

  private receive(m: Message): void {
    const problem = invalid(m);
    if (problem) this.problems.push(problem);
    if (m.type === 'end') this.ended = true;
    if (m.type === 'text') {
      this.tokens.push(String(m.token));
      if (m.last) {
        this.heard.push({ text: this.tokens.join('').trim(), interruptible: m.interruptible !== false });
        this.tokens = [];
      }
    }
    this.wake();
  }

  private wake(): void { for (const w of this.waiting.splice(0)) w(); }

  async until(done: () => boolean, what: string, ms = 5_000): Promise<void> {
    const deadline = Date.now() + ms;
    while (!done()) {
      const left = deadline - Date.now();
      if (left <= 0) throw new Error(`timed out waiting for ${what}`);
      await new Promise<void>((next) => { const t = setTimeout(next, Math.min(left, 25)); this.waiting.push(() => { clearTimeout(t); next(); }); });
    }
  }

  /** Text received so far that is not a finished reply yet. */
  get partial(): string { return this.tokens.join(''); }
  get unread(): number { return this.heard.length; }

  async listen(ms?: number): Promise<Spoken> {
    await this.until(() => this.heard.length > 0, 'a reply', ms);
    return this.heard.shift()!;
  }

  prompt(voicePrompt: string): void { this.send({ type: 'prompt', voicePrompt, lang: 'en-US', last: true }); }

  async say(words: string): Promise<Spoken> {
    this.prompt(words);
    return this.listen();
  }

  interrupt(utteranceUntilInterrupt: string): void {
    this.send({ type: 'interrupt', utteranceUntilInterrupt, durationUntilInterruptMs: 400 });
  }

  send(m: Message | string): void { this.socket?.send(typeof m === 'string' ? m : JSON.stringify(m)); }

  /** The line drops without a goodbye. The server sees code 1006. */
  async drop(): Promise<void> { this.socket?.terminate(); await this.until(() => this.closeCode !== null, 'the drop'); }

  async hangUp(): Promise<void> {
    if (this.closeCode === null) this.socket?.close(1000);
    await this.until(() => this.closeCode !== null, 'hang up');
  }
}
