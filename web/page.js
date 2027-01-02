// Calls the line through Twilio's Voice SDK. https://www.twilio.com/docs/voice/sdks/javascript
const $ = (id) => document.getElementById(id);

const PROBLEMS = {
  blocked: 'The microphone is blocked. Allow it in your browser\'s site settings, then try again.',
  noMic: 'No working microphone was found. Connect one, or close any other app that is using it, then try again.',
  unsupported: 'This browser cannot make calls. Try the latest Chrome, Edge, Firefox or Safari.',
  off: 'Calls from the browser are not switched on yet.',
  busy: 'The line has had many calls in the last hour. Please try again later.',
  offline: 'The call could not connect. Check your internet connection, then try again.',
  dropped: 'The call was cut off. Start a new call and begin again.',
  failed: 'The call could not start. Please try again.',
};

let call = null;
let device = null;
let started = 0;
let ticking = 0;
const heard = { you: 0, line: 0 };

function show(state, status, message, button) {
  document.body.dataset.state = state;
  const live = state === 'talking';
  $('status').textContent = status;
  $('message').textContent = message;
  $('talking').hidden = !live;
  $('controls').hidden = !live;
  $('start').hidden = live;
  $('start').disabled = state === 'connecting';
  if (button) $('start-label').textContent = button;
  // The button that had focus may have just been hidden.
  if (live) $('end').focus({ preventScroll: true });
  else if (state === 'ended' || state === 'problem') $('start').focus({ preventScroll: true });
}

const seconds = () => Math.max(0, Math.floor((Date.now() - started) / 1000));
const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

function level(who, volume) {
  // Speech is mostly quiet, so small sounds are made easier to see.
  heard[who] = Math.min(1, Math.sqrt(volume));
}

/** Two painted ribbons, each as tall as its voice is loud. */
const still = matchMedia('(prefers-reduced-motion: reduce)');
const drawn = { you: 0, line: 0 };
function paint(time) {
  if (document.body.dataset.state !== 'talking') return;
  for (const [who, middle, offset] of [['you', 135, 0], ['line', 165, 2.1]]) {
    drawn[who] += (heard[who] - drawn[who]) * 0.18;
    const height = 16 + drawn[who] * 105;
    const shift = offset + (still.matches ? 0 : time / 420);
    let d = '';
    for (let x = -20; x <= 1020; x += 20) d += `${d ? 'L' : 'M'}${x} ${(middle + Math.sin(x / 95 - shift) * height * (0.85 + 0.15 * Math.sin(x / 130 + offset))).toFixed(1)}`;
    $(`ribbon-${who}`).setAttribute('d', d);
  }
  requestAnimationFrame(paint);
}

function setMuted(muted) {
  call?.mute(muted);
  $('mute').setAttribute('aria-pressed', String(muted));
  $('mute-label').textContent = muted ? 'Unmute' : 'Mute';
  $('mute-icon').setAttribute('href', muted ? '#i-mic-off' : '#i-mic');
  if (muted) level('you', 0);
}

function close() {
  clearInterval(ticking);
  const old = device;
  call = null;
  device = null;
  old?.destroy();
}

function fail(kind) {
  close();
  show('problem', 'No call', PROBLEMS[kind], 'Try again');
}

/** Twilio's error numbers, in words a caller can act on. */
function kindOf(error) {
  if (error?.name === 'NotAllowedError' || [31208, 31401].includes(error?.code)) return 'blocked';
  if (['NotFoundError', 'NotReadableError'].includes(error?.name) || error?.code === 31402) return 'noMic';
  if ([31003, 31005, 31009, 53000, 53001, 53405].includes(error?.code)) return 'offline';
  return 'failed';
}

async function start() {
  if (call || device || $('start').disabled) return;
  if (!globalThis.Twilio?.Device || !navigator.mediaDevices?.getUserMedia) return fail('unsupported');
  show('connecting', 'Connecting', 'Allow the microphone if your browser asks.', 'Connecting');
  try {
    // Ask first, so that nobody is connected to a line that cannot hear them.
    const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
    for (const track of mic.getTracks()) track.stop();
  } catch (error) {
    return fail(kindOf(error));
  }

  let token;
  try {
    const answer = await fetch('/browser-token', { method: 'POST' });
    if (!answer.ok) return fail(answer.status === 503 ? 'off' : answer.status === 429 ? 'busy' : 'failed');
    ({ token } = await answer.json());
  } catch {
    return fail('offline');
  }

  try {
    const mine = new globalThis.Twilio.Device(token, { logLevel: 'error', closeProtection: 'This will end your call.' });
    device = mine;
    // Events from a call that is already over must not change the screen.
    const on = (source, name, run) => source.on(name, (...args) => { if (device === mine) run(...args); });
    on(mine, 'error', (error) => fail(started ? 'dropped' : kindOf(error)));
    started = 0;
    const made = await mine.connect();
    if (device !== mine) return made.disconnect();
    call = made;
    on(made, 'accept', () => {
      started = Date.now();
      $('clock').textContent = '0:00';
      level('line', 0);
      level('you', 0);
      setMuted(false);
      ticking = setInterval(() => { $('clock').textContent = clock(seconds()); }, 250);
      show('talking', 'Connected', 'Say “English” or “Pidgin” to begin. You can talk over it, except when it gives emergency advice.');
      requestAnimationFrame(paint);
    });
    on(made, 'volume', (you, line) => { level('you', made.isMuted() ? 0 : you); level('line', line); });
    on(made, 'reconnecting', () => { $('status').textContent = 'Reconnecting'; });
    on(made, 'reconnected', () => { $('status').textContent = 'Connected'; });
    on(made, 'error', (error) => fail(started ? 'dropped' : kindOf(error)));
    on(made, 'disconnect', () => {
      if (!started) return fail('failed');
      const length = clock(seconds());
      close();
      show('ended', 'Call ended', `The call lasted ${length}. If it told you to go to hospital, go now.`, 'Call again');
    });
    on(made, 'cancel', () => fail('failed'));
    on(made, 'reject', () => fail('failed'));
  } catch (error) {
    fail(kindOf(error));
  }
}

$('start').addEventListener('click', () => void start());
$('end').addEventListener('click', () => call?.disconnect());
$('mute').addEventListener('click', () => setMuted(!call?.isMuted()));
