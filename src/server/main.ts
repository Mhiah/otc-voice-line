// Starts the phone server. Settings come from the environment: see .env.example.
import { execFileSync } from 'node:child_process';
import twilio from 'twilio';
import { createApp } from './app.ts';
import { createClaude } from './claude.ts';

const env = process.env;
const need = (name: string): string => {
  const value = env[name];
  if (!value) throw new Error(`${name} is not set. See .env.example.`);
  return value;
};

function commit(): string {
  const given = env.RENDER_GIT_COMMIT ?? env.GIT_COMMIT;
  if (given) return given;
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return 'unknown';
  }
}

const host = need('PUBLIC_HOST').replace(/^https?:\/\//, '').replace(/\/+$/, '');
const twilioAuthToken = need('TWILIO_AUTH_TOKEN');
const { TWILIO_ACCOUNT_SID: accountSid, TWILIO_PHONE_NUMBER: from } = env;
const claude = createClaude(env.CLAUDE_MODEL ? { model: env.CLAUDE_MODEL } : {});

const { server, stop } = createApp({
  host,
  twilioAuthToken,
  commit: commit(),
  ...(env.CLAUDE_OFF === '1' ? {} : { interpreter: claude }),
  ...(accountSid && from
    ? { sendSms: async (to: string, body: string) => { await twilio(accountSid, twilioAuthToken).messages.create({ to, from, body }); } }
    : {}),
  onRecord: (record) => console.log(JSON.stringify(record)),
});

const port = Number(env.PORT ?? 8080);
server.listen(port, () => {
  const address = server.address();
  console.log(`listening on ${address && typeof address === 'object' ? address.port : port} for ${host}`);
});
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => void stop().then(() => process.exit(0)));
