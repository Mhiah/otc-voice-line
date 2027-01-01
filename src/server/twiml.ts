// What Twilio is told to do when a call arrives.
import twilio from 'twilio';
import { LINES } from '../flow/script.ts';

// Words the speech recogniser is likely to get wrong.
const HINTS = [
  'Pidgin', 'NAFDAC', 'paracetamol', 'Panadol', 'ibuprofen', 'warfarin', 'amlodipine', 'agbo', 'catarrh', 'belle',
  'running stomach', 'running belle', 'pikin', 'wahala', 'ulcer', 'sickle cell', 'asthma', 'diabetes', 'breastfeeding',
  'convulsion', 'stiff neck', 'no fit breathe', 'body dey hot', 'head dey pain me',
].join(',');

export function connectTwiml(o: { host: string; ticket: string; greeting?: string; checkBack?: string }): string {
  const response = new twilio.twiml.VoiceResponse();
  const connect = response.connect({ action: `https://${o.host}/relay-ended` });
  const relay = connect.conversationRelay({
    url: `wss://${o.host}/relay`,
    welcomeGreeting: o.greeting ?? LINES.greeting.en,
    language: 'en-US',
    // On by default, and it would turn "blood for shit" into "blood for s***".
    profanityFilter: false,
    interruptible: 'speech',
    interruptSensitivity: 'medium',
    echoPromptFiltering: true,
    applicationReconnect: true,
    hints: HINTS,
    // The SDK's type spells this in lower case. The docs, and so Twilio, use this.
    ...({ ignoreBackchannel: true } as object),
  });
  relay.parameter({ name: 'ticket', value: o.ticket });
  if (o.checkBack) relay.parameter({ name: 'checkBack', value: o.checkBack });
  return response.toString();
}

export function hangUpTwiml(): string {
  const response = new twilio.twiml.VoiceResponse();
  response.hangup();
  return response.toString();
}

/** For when the conversation cannot start, or breaks and cannot be resumed. */
export function apologyTwiml(): string {
  const response = new twilio.twiml.VoiceResponse();
  response.say('Sorry, this line is having a problem. Please call again later. If you feel very sick, go to the nearest hospital now.');
  response.hangup();
  return response.toString();
}

export function emptyTwiml(): string {
  return new twilio.twiml.VoiceResponse().toString();
}
