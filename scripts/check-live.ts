// Checks a running server from the outside. Needs no keys and makes no call.
//   npm run check:live -- https://your-address [--commit <sha>]
// Without --commit, the server must be running the newest code on GitHub's main branch.
import { WebSocket } from 'ws';

const args = process.argv.slice(2);
const at = args.indexOf('--commit');
const given = at >= 0 ? args.splice(at, 2)[1] : undefined;
if (!args[0]) {
  console.error('Usage: npm run check:live -- https://your-address [--commit <sha>]');
  process.exit(2);
}
const base = new URL(args[0].includes('://') ? args[0] : `https://${args[0]}`).origin;
const LIMIT = 15_000;
const get = (path: string, init: RequestInit = {}) => fetch(base + path, { redirect: 'manual', signal: AbortSignal.timeout(LIMIT), ...init });

let failed = 0;
async function check(name: string, run: () => Promise<string | null>): Promise<void> {
  let wrong: string | null;
  try { wrong = await run(); } catch (error) { wrong = error instanceof Error ? error.message : 'no answer'; }
  if (wrong !== null) failed += 1;
  console.log(wrong === null ? `ok    ${name}` : `FAIL  ${name}: ${wrong}`);
}
const expectStatus = async (wanted: number, res: Promise<Response>) => {
  const { status } = await res;
  return status === wanted ? null : `expected ${wanted}, got ${status}`;
};

let health: Record<string, unknown> = {};
await check('the server is up', async () => {
  const res = await get('/health');
  if (res.status !== 200) return `expected 200, got ${res.status}`;
  health = await res.json() as Record<string, unknown>;
  return health.ok === true ? null : 'it does not say ok';
});

await check('it runs the expected commit', async () => {
  let wanted = given;
  if (!wanted) {
    const res = await fetch('https://api.github.com/repos/Mhiah/otc-voice-line/commits/main', { signal: AbortSignal.timeout(LIMIT) });
    if (!res.ok) return `GitHub answered ${res.status}, so there is nothing to compare with`;
    wanted = (await res.json() as { sha: string }).sha;
  }
  return health.commit === wanted ? null : `expected ${wanted.slice(0, 7)}, got ${String(health.commit).slice(0, 7)}`;
});

await check('the page loads with its security rules', async () => {
  const res = await get('/');
  if (res.status !== 200) return `expected 200, got ${res.status}`;
  if (!res.headers.get('content-security-policy')?.includes("default-src 'none'")) return 'no content security policy';
  return (await res.text()).includes('id="start"') ? null : 'no Start call button';
});

const form = { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'CallSid=CAcheck&From=%2B15005550001' };
await check('a call request without a signature is refused', () => expectStatus(403, get('/voice', form)));
await check('a call request with a false signature is refused', () =>
  expectStatus(403, get('/voice', { ...form, headers: { ...form.headers, 'x-twilio-signature': 'bm90IHR3aWxpbw==' } })));
await check('another website cannot get a browser pass', () =>
  expectStatus(403, get('/browser-token', { method: 'POST', headers: { origin: 'https://example.com' } })));
await check('private files are not served', async () => {
  for (const path of ['/.env', '/package.json', '/src/server/main.ts', '/private/check-backs.bin']) {
    const wrong = await expectStatus(404, get(path));
    if (wrong) return `${path}: ${wrong}`;
  }
  return null;
});
await check('a live connection opens, and is closed without a ticket', () => new Promise((done, fail) => {
  const socket = new WebSocket(`${base.replace(/^http/, 'ws')}/relay`, { handshakeTimeout: LIMIT });
  const late = setTimeout(() => { socket.terminate(); done('it stayed open'); }, LIMIT);
  socket.on('open', () => socket.send(JSON.stringify({ type: 'setup', callSid: 'CAcheck', sessionId: 'VXcheck', customParameters: { ticket: 'none' } })));
  socket.on('close', (code) => { clearTimeout(late); done(code === 1008 ? null : `closed with ${code}, expected 1008`); });
  socket.on('error', (error) => { clearTimeout(late); fail(error); });
}));

const on = (value: unknown) => (value ? 'on' : 'off');
console.log(`\nClaude ${on(health.claude)}, call backs ${on(health.checkBacks)}, browser calls ${on(health.browserCalls)}.`);
console.log(failed ? `${failed} failed.` : 'All checks passed. This does not prove that a real call works.');
process.exitCode = failed ? 1 : 0;
