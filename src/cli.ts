// Text mode: the whole call in a terminal, with no phone and no keys.
// Type /interrupt to talk over the last reply, /silence to say nothing.
import { createInterface } from 'node:readline';
import { CallSession } from './flow/session.ts';

const session = new CallSession();
const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: '\nyou> ' });
const say = (text: string) => console.log(`\nline> ${text}`);

say(session.greet().text);
rl.prompt();
for await (const line of rl) {
  const input = line.trim();
  if (input === '/interrupt') {
    session.interrupt();
    rl.prompt();
    continue;
  }
  const reply = input === '/silence' || !input ? session.silence() : await session.handle(input);
  say(reply.text);
  if (reply.end) break;
  rl.prompt();
}
rl.close();

const sms = session.sms();
if (sms) console.log(`\n--- text message ---\n${sms}`);
console.log(`\n--- anonymous record ---\n${JSON.stringify(session.record(), null, 2)}`);
