// The web server: Twilio's webhooks, the Conversation Relay socket and /health.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import twilio from 'twilio';
import { WebSocketServer } from 'ws';
import type { RawData, WebSocket } from 'ws';
import { LINES } from '../flow/script.ts';
import { CallSession } from '../flow/session.ts';
import type { AnonymousRecord, Interpreter } from '../flow/session.ts';
import { RelayCall } from './relay.ts';
import type { Timings } from './relay.ts';
import { apologyTwiml, connectTwiml, emptyTwiml } from './twiml.ts';

export interface AppOptions {
  /** The public host name Twilio calls, without https://. */
  host: string;
  twilioAuthToken: string;
  commit: string;
  interpreter?: Interpreter;
  /** Leave out if texts cannot be sent. The line then does not offer one. */
  sendSms?: (to: string, body: string) => Promise<void>;
  /** Receives outcomes only, never what was said or who called. */
  onRecord?: (record: AnonymousRecord) => void;
  timings?: Partial<Timings>;
  maxCalls?: number;
  setupMs?: number;
  reconnectMs?: number;
}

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

export function createApp(o: AppOptions): App {
  const calls = new Map<string, { call: RelayCall; socket: WebSocket | null; grace?: NodeJS.Timeout }>();
  const maxCalls = o.maxCalls ?? 20;

  /** Proves the socket belongs to a call whose signed webhook we answered. */
  const ticketFor = (callSid: string) =>
    createHmac('sha256', o.twilioAuthToken).update(`relay:${callSid}`).digest('base64url');
  const validTicket = (callSid: string, ticket: unknown) => {
    const expected = Buffer.from(ticketFor(callSid));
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
        return reply(200, 'application/json', JSON.stringify({ ok: true, commit: o.commit, calls: calls.size, claude: Boolean(o.interpreter) }));
      }
      if (req.method !== 'POST' || (path !== '/voice' && path !== '/relay-ended')) return reply(404, 'text/plain', 'Not found');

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
      if (!form.CallSid) return reply(400, 'text/plain', 'Missing CallSid');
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
      const ticket = (customParameters as Record<string, unknown> | undefined)?.ticket;
      if (message.type !== 'setup' || typeof callSid !== 'string' || typeof id !== 'string' || !validTicket(callSid, ticket)) {
        socket.close(1008);
        return;
      }
      clearTimeout(noSetup);
      let entry = calls.get(id);
      const resumed = entry !== undefined;
      if (!entry) {
        if (calls.size >= maxCalls) { socket.close(1008); return; }
        entry = { call: newCall(id, message), socket };
        calls.set(id, entry);
      }
      sessionId = id;
      clearTimeout(entry.grace);
      entry.socket = socket;
      entry.call.attach((m) => { if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(m)); });
      // Twilio thinks this call is under way, but we have lost it. Start again, never guess.
      if (!resumed && message.connectionType === 'reconnect') {
        socket.send(JSON.stringify({ type: 'text', token: LINES.greeting.en, last: true, interruptible: true }));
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

  function newCall(id: string, setup: Record<string, unknown>): RelayCall {
    // Kept in memory for this call only, to send the text the caller agreed to.
    const caller = typeof setup.from === 'string' && /^\+\d{7,15}$/.test(setup.from) ? setup.from : null;
    const session = new CallSession({
      ...(o.interpreter ? { interpreter: o.interpreter } : {}),
      offers: { sms: Boolean(o.sendSms && caller), checkBack: false }, // No check-back call yet.
      version: o.commit,
    });
    return new RelayCall({
      session,
      greeting: session.greet().text,
      ...(o.timings ? { timings: o.timings } : {}),
      onFinish: ({ record, sms }) => {
        clearTimeout(calls.get(id)?.grace);
        calls.delete(id);
        o.onRecord?.(record);
        if (sms && caller && o.sendSms) o.sendSms(caller, sms).catch(() => console.error('text message failed'));
      },
    });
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
    },
  };
}
