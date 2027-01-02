// Starts the phone server. Settings come from the environment: see .env.example.
import { execFileSync } from 'node:child_process';
import twilio from 'twilio';
import { createApp } from './app.ts';
import { createClaude } from './claude.ts';
import { placeCall } from './outbound.ts';
import { EncryptedFile } from '../followup/memory.ts';
import { CheckBacks } from '../followup/plan.ts';

const env = process.env;
const need = (name: string): string => {
  const value = env[name];
  if (!value) throw new Error(`${name} is not set. See .env.example.`);
  return value;
};

function commit(): string {
  const given = env.RENDER_GIT_COMMIT || env.GIT_COMMIT;
  if (given) return given;
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return 'unknown';
  }
}

// Render tells us our own address. A setting of our own wins, for a custom domain.
const host = (env.PUBLIC_HOST || env.RENDER_EXTERNAL_HOSTNAME || need('PUBLIC_HOST')).replace(/^https?:\/\//, '').replace(/\/+$/, '');
const twilioAuthToken = need('TWILIO_AUTH_TOKEN');
const { TWILIO_ACCOUNT_SID: accountSid, TWILIO_PHONE_NUMBER: from, TWILIO_API_KEY: apiKeySid, TWILIO_API_SECRET: apiKeySecret, TWILIO_APP_SID: appSid } = env;
const phone = accountSid && from ? { client: twilio(accountSid, twilioAuthToken), from } : null;
const onRecord = (record: object) => console.log(JSON.stringify(record));
const memory = phone && env.CHECK_BACK_KEY ? new EncryptedFile(env.CHECK_BACK_FILE || 'private/check-backs.bin', env.CHECK_BACK_KEY) : null;
// Find out now if the disk is missing or full, not after someone has agreed to a call back.
memory?.save(memory.load());
const checkBacks = phone && memory
  ? new CheckBacks({
      memory,
      place: placeCall(phone.client, { from: phone.from, host }),
      onRecord,
    })
  : null;
const claude = env.ANTHROPIC_API_KEY && env.CLAUDE_OFF !== '1' ? createClaude(env.CLAUDE_MODEL ? { model: env.CLAUDE_MODEL } : {}) : null;

const { server, stop } = createApp({
  host,
  twilioAuthToken,
  commit: commit(),
  ...(claude ? { interpreter: claude } : {}),
  ...(phone ? { sendSms: async (to: string, body: string) => { await phone.client.messages.create({ to, from: phone.from, body }); } } : {}),
  ...(checkBacks ? { checkBacks } : {}),
  ...(accountSid && apiKeySid && apiKeySecret && appSid
    ? { browser: { accountSid, apiKeySid, apiKeySecret, appSid, maxPerHour: Number(env.BROWSER_CALLS_PER_HOUR || 60) } }
    : {}),
  onRecord,
});

const port = Number(env.PORT ?? 8080);
server.listen(port, () => {
  const address = server.address();
  console.log(`listening on ${address && typeof address === 'object' ? address.port : port} for ${host}`);
});
if (checkBacks) setInterval(() => { checkBacks.tick().catch(() => console.error('check-back failed')); }, 60_000);
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => void stop().then(() => process.exit(0)));
