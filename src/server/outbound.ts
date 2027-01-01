// Starts a check-back call. https://www.twilio.com/docs/voice/api/call-resource
import type { Twilio } from 'twilio';
import type { CheckBack } from '../followup/plan.ts';

export function placeCall(client: Twilio, o: { from: string; host: string }): (c: CheckBack) => Promise<void> {
  return async (c) => {
    // The id is random, so the address says nothing about the person.
    const about = `id=${c.id}&call=${c.calls}`;
    await client.calls.create({
      to: c.phone,
      from: o.from,
      url: `https://${o.host}/check-back?${about}`,
      statusCallback: `https://${o.host}/check-back-status?${about}`,
      statusCallbackEvent: ['completed'],
      // Tells us when voicemail answers, so that nothing is left on it.
      machineDetection: 'Enable',
      timeout: 30,
      timeLimit: 600,
    });
  };
}
