// The web server: Twilio's webhooks, the Conversation Relay socket and /health.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import twilio from 'twilio';
import { WebSocketServer } from 'ws';
import type { RawData, WebSocket } from 'ws';
import { CallSession } from '../flow/session.ts';
import type { CheckBacks } from '../followup/plan.ts';
import { SAY } from '../followup/script.ts';
import { FollowUpSession } from '../followup/session.ts';
import type { CheckBackRecord } from '../followup/session.ts';
import type { AnonymousRecord, Interpreter } from '../flow/session.ts';
import { BrowserPasses, PAGE_HEADERS, loadPage } from './browser.ts';
import type { BrowserCalls } from './browser.ts';
import { RelayCall } from './relay.ts';
import type { Timings } from './relay.ts';
import { apologyTwiml, connectTwiml, emptyTwiml, hangUpTwiml } from './twiml.ts';

export interface AppOptions {
  /** The public host name Twilio calls, without https://. */
  host: string;
  twilioAuthToken: string;
  commit: string;
  interpreter?: Interpreter;
  /** Leave out if texts cannot be sent. The line then does not offer one. */
  sendSms?: (to: string, body: string) => Promise<void>;
  /** Leave out if the line cannot call back. It then does not offer to. */
  checkBacks?: CheckBacks;
  /** Leave out to keep the test page from making calls. */
  browser?: BrowserCalls;
  /** Receives outcomes only, never what was said or who called. */
  onRecord?: (record: AnonymousRecord | CheckBackRecord) => void;
  timings?: Partial<Timings>;
  maxCalls?: number;
  setupMs?: number;
  reconnectMs?: number;
  /** How long stopping may wait for texts that are still being sent. */
  stopMs?: number;
}

const PATHS = new Set(['/voice', '/relay-ended', '/check-back', '/check-back-status']);
const MAX_BODY = 20_000;
// Codes after which Twilio tries to reconnect. Any other code means the call is over.
const RECONNECTS_AFTER = new Set([1001, 1006, 1011, 1012, 1013]);

async function readForm(req: IncomingMessage): Promise<Record<string, string> | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY) return null;
    chunks.push(chunk);
  }
  return Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
}

function parse(data: RawData): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(String(data));
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export interface App {
  server: Server;
  /** Records the calls in progress, then closes everything. */
  stop: () => Promise<void>;
}

type AnyCall = Pick<RelayCall, 'receive' | 'attach' | 'detach' | 'finish'>;

export function createApp(o: AppOptions): App {
  const calls = new Map<string, { call: AnyCall; greeting: string; socket: WebSocket | null; grace?: NodeJS.Timeout }>();
  const maxCalls = o.maxCalls ?? 20;
  const texts = new Set<Promise<void>>();
  const page = loadPage(o);
  const passes = o.browser ? new BrowserPasses(o.browser) : null;

  /** Proves the socket belongs to a call whose signed webhook we answered. */
  const ticketFor = (callSid: string, checkBack = '') =>
    createHmac('sha256', o.twilioAuthToken).update(`relay:${callSid}:${checkBack}`).digest('base64url');
  const validTicket = (callSid: string, checkBack: string, ticket: unknown) => {
    const expected = Buffer.from(ticketFor(callSid, checkBack));
    const given = Buffer.from(String(ticket));
    return expected.length === given.length && timingSafeEqual(expected, given);
  };

  const server = createServer(async (req, res) => {
    const reply = (status: number, type: string, body: string) => {
      res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }).end(body);
    };
    try {
      const path = (req.url ?? '').split('?')[0]!;
      if (req.method === 'GET' && path === '/health') {
        return reply(200, 'application/json', JSON.stringify({ ok: true, commit: o.commit, calls: calls.size, claude: Boolean(o.interpreter), checkBacks: Boolean(o.checkBacks), browserCalls: Boolean(passes) }));
      }
      const file = req.method === 'GET' ? page.get(path) : undefined;
      if (file) {
        res.writeHead(200, { ...PAGE_HEADERS, 'content-type': file.type, 'cache-control': /^(font|image)\/(?!svg)/.test(file.type) ? 'public, max-age=86400' : 'no-cache' }).end(file.body);
        return;
      }
      if (req.method === 'POST' && path === '/browser-token') {
        // Browsers always send Origin with a POST, and other sites cannot fake it.
        if (req.headers.origin !== `https://${o.host}`) return reply(403, 'text/plain', 'Forbidden');
        if (!passes) return reply(503, 'text/plain', 'Browser calls are off');
        const token = passes.give();
        return token ? reply(200, 'application/json', JSON.stringify({ token })) : reply(429, 'text/plain', 'Too many calls');
      }
      if (req.method !== 'POST' || !PATHS.has(path)) return reply(404, 'text/plain', 'Not found');

      const form = await readForm(req);
      if (!form) return reply(413, 'text/plain', 'Too large');
      // The address is built from our own setting. The Host header can be forged.
      const signature = req.headers['x-twilio-signature'];
      if (typeof signature !== 'string' || !twilio.validateRequest(o.twilioAuthToken, signature, `https://${o.host}${req.url}`, form)) {
        return reply(403, 'text/plain', 'Forbidden');
      }
      if (path === '/relay-ended') {
        return reply(200, 'text/xml', form.SessionStatus === 'failed' ? apologyTwiml() : emptyTwiml());
      }
      if (path === '/check-back' || path === '/check-back-status') {
        const query = new URL(req.url!, 'https://local').searchParams;
        const id = query.get('id') ?? '';
        const call = Number(query.get('call'));
        if (path === '/check-back-status') {
          // Does nothing if the conversation took place.
          o.checkBacks?.missed(id, call);
          return reply(200, 'text/xml', emptyTwiml());
        }
        // Say nothing at all to voicemail: other people may listen to it.
        const machine = /^(machine|fax)/.test(form.AnsweredBy ?? '');
        if (!form.CallSid || machine || calls.size >= maxCalls) return reply(200, 'text/xml', hangUpTwiml());
        const about = o.checkBacks?.answered(id, call);
        if (!about) return reply(200, 'text/xml', hangUpTwiml());
        return reply(200, 'text/xml', connectTwiml({
          host: o.host, ticket: ticketFor(form.CallSid, id), greeting: SAY.greeting[about.lang], checkBack: id,
        }));
      }
      if (!form.CallSid) return reply(400, 'text/plain', 'Missing CallSid');
      const fromBrowser = form.From?.startsWith('client:') ?? false;
      if (fromBrowser && !passes?.accept(form.From!, form.CallSid)) return reply(200, 'text/xml', hangUpTwiml());
      if (calls.size >= maxCalls) return reply(200, 'text/xml', apologyTwiml());
      return reply(200, 'text/xml', connectTwiml({ host: o.host, ticket: ticketFor(form.CallSid) }));
    } catch {
      if (!res.headersSent) reply(500, 'text/plain', 'Error');
      else res.end();
    }
  });

  const sockets = new WebSocketServer({ server, path: '/relay', maxPayload: 65_536 });

  sockets.on('connection', (socket) => {
    let sessionId: string | null = null;
    const noSetup = setTimeout(() => socket.close(1008), o.setupMs ?? 5_000);
    socket.on('error', () => socket.terminate());

    socket.on('message', (data) => {
      const message = parse(data);
      if (!message) return;
      if (sessionId) {
        const entry = calls.get(sessionId);
        // A replaced socket must not go on speaking for the call.
        if (entry?.socket === socket) void entry.call.receive(message);
        return;
      }
      const { callSid, sessionId: id, customParameters } = message;
      const given = customParameters as Record<string, unknown> | undefined;
      const checkBack = typeof given?.checkBack === 'string' ? given.checkBack : '';
      if (message.type !== 'setup' || typeof callSid !== 'string' || typeof id !== 'string' || !validTicket(callSid, checkBack, given?.ticket)) {
        socket.close(1008);
        return;
      }
      clearTimeout(noSetup);
      let entry = calls.get(id);
      const resumed = entry !== undefined;
      if (!entry) {
        if (calls.size >= maxCalls) { socket.close(1008); return; }
        const made = checkBack ? newCheckBack(id, checkBack) : newCall(id, message);
        if (!made) { socket.close(1008); return; }
        entry = { ...made, socket };
        calls.set(id, entry);
      }
      sessionId = id;
      clearTimeout(entry.grace);
      entry.socket = socket;
      entry.call.attach((m) => { if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(m)); });
      // Twilio thinks this call is under way, but we have lost it. Start again, never guess.
      if (!resumed && message.connectionType === 'reconnect') {
        socket.send(JSON.stringify({ type: 'text', token: entry.greeting, last: true, interruptible: true }));
      }
    });

    socket.on('close', (code) => {
      clearTimeout(noSetup);
      const entry = sessionId ? calls.get(sessionId) : undefined;
      if (!entry || entry.socket !== socket) return;
      entry.socket = null;
      entry.call.detach();
      if (RECONNECTS_AFTER.has(code)) entry.grace = setTimeout(() => entry.call.finish(), o.reconnectMs ?? 15_000);
      else entry.call.finish();
    });
  });

  function over(id: string): void {
    clearTimeout(calls.get(id)?.grace);
    calls.delete(id);
  }

  function newCheckBack(id: string, checkBack: string): { call: AnyCall; greeting: string } | null {
    const found = o.checkBacks?.talking(checkBack);
    if (!found) return null;
    const session = new FollowUpSession({ ...found, ...(o.interpreter ? { interpreter: o.interpreter } : {}) });
    const greeting = session.greet().text;
    const call = new RelayCall({
      session, greeting,
      ...(o.timings ? { timings: o.timings } : {}),
      onFinish: ({ record }) => {
        over(id);
        o.onRecord?.(record);
        o.checkBacks?.finish(checkBack, found.about.calls, session.result);
      },
    });
    return { call, greeting };
  }

  function newCall(id: string, setup: Record<string, unknown>): { call: AnyCall; greeting: string } {
    // Kept in memory for this call only, to send the text the caller agreed to.
    const caller = typeof setup.from === 'string' && /^\+\d{7,15}$/.test(setup.from) ? setup.from : null;
    const checkBacks = caller ? o.checkBacks : undefined;
    const session = new CallSession({
      ...(o.interpreter ? { interpreter: o.interpreter } : {}),
      offers: { sms: Boolean(o.sendSms && caller), checkBack: Boolean(checkBacks?.open) },
      ...(checkBacks ? { forget: () => void checkBacks.forget(caller!) } : {}),
      version: o.commit,
    });
    const greeting = session.greet().text;
    const call = new RelayCall({
      session, greeting,
      ...(o.timings ? { timings: o.timings } : {}),
      onFinish: ({ record, sms }) => {
        over(id);
        o.onRecord?.(record);
        const { decision, context: { checkBackConsent, answers } } = session;
        if (checkBackConsent && decision && checkBacks) {
          checkBacks.add({
            phone: caller!, lang: session.lang, medicineIds: record.medicineIds,
            complaints: Array.isArray(answers.complaints) ? [...answers.complaints] : [],
            first: decision.kind === 'suggest' ? 'suggested' : decision.kind === 'refer' ? 'referred' : 'emergency',
          });
        }
        if (sms && caller && o.sendSms) {
          const text: Promise<void> = o.sendSms(caller, sms).catch(() => console.error('text message failed')).finally(() => texts.delete(text));
          texts.add(text);
        }
      },
    });
    return { call, greeting };
  }

  return {
    server,
    stop: async () => {
      for (const { call } of [...calls.values()]) call.finish();
      // Open sockets would keep the server from ever closing. 1012 means "restarting".
      for (const socket of sockets.clients) socket.close(1012);
      sockets.close();
      await new Promise<void>((done) => {
        setTimeout(() => { for (const socket of sockets.clients) socket.terminate(); }, 500).unref();
        server.close(() => done());
        server.closeAllConnections();
      });
      // The program exits after this, which would lose a text the caller agreed to.
      let late: NodeJS.Timeout | undefined;
      await Promise.race([Promise.all(texts), new Promise((done) => { late = setTimeout(done, o.stopMs ?? 10_000); })]);
      clearTimeout(late);
    },
  };
}
