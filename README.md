# otc-voice-line

*Placeholder name. The final name is still to be chosen.*

![Painting of a mother with her child on her back, talking on a phone beside a street kiosk. The words say: Ask before you buy medicine.](web/art/share.jpg)

[![CI](https://github.com/Mhiah/otc-voice-line/actions/workflows/ci.yml/badge.svg)](https://github.com/Mhiah/otc-voice-line/actions/workflows/ci.yml)
[![CodeQL](https://github.com/Mhiah/otc-voice-line/actions/workflows/codeql.yml/badge.svg)](https://github.com/Mhiah/otc-voice-line/actions/workflows/codeql.yml)

A phone line for Nigeria. You say what is wrong, in English or Pidgin. It asks the safety questions a careful chemist should ask, and only then tells you about a medicine you can buy without a prescription. If it hears a danger sign, it sends you to hospital and names no medicine at all.

**What stops it recommending the wrong medicine?** The language model never chooses one. Plain code does, from a short fixed list, and only after every safety question has a clear answer. A test visits every state the call can reach and finds none that breaks this.

> **Status: calls and call backs work against a fake phone on one computer. There is no phone number yet, and Twilio and Claude have not been connected to it.** No pharmacist or doctor has reviewed the medicine rules. Do not use this for real health decisions.

## For judges, start here

| What you'll see | Time | Where |
| --- | --- | --- |
| The full conversation, typed instead of spoken | 2 min | `npm ci`, then `npm run chat` |
| Every safety check, with no keys or account | 2 min | `npm ci`, then `npm run verify` (needs Google Chrome installed) |
| The same checks already run on GitHub | 1 min | [CI runs](https://github.com/Mhiah/otc-voice-line/actions/workflows/ci.yml) |
| The list of medicines and where each dose comes from | 2 min | [data/medicines.json](data/medicines.json) |

## The problem

In Nigeria the chemist shop is often the first stop, and sometimes the only one. Two things go wrong there. People buy a medicine that is unsafe for them, because nobody asked about pregnancy, an ulcer or what else they are taking. And packs can be fake.

A voice call needs no app, no data and no reading, so it works on any phone.

## How a call goes

1. You choose English or Pidgin. **The first question is about danger signs,** such as chest pain or trouble breathing. Nothing else is asked until that is answered.
2. You say what is wrong. It asks how long, who is sick and how old, pregnancy or breastfeeding, allergies, conditions and other medicines.
3. It reads everything back. Nothing is decided until you say it is right.
4. One of three things happens:
   - **A medicine:** what to ask for, the dose for that age, and when to stop.
   - **See a pharmacist or doctor:** when any answer is unclear or nothing on the list is safe for you.
   - **Go to hospital now:** when there is a danger sign. No medicine is named.
5. It explains how to check the pack is genuine, and what to ask at the counter.
6. It asks before sending a text summary, and asks separately before calling back. The text is built but has never been sent through Twilio.

If you interrupt while it is giving the dose, it repeats the dose. Emergency instructions are marked so the phone line will not let them be cut off.

## The call back

If you say a clear yes, it calls once a day for the next 3 days, between 9 am and 7 pm in Lagos.

1. It first asks whether it was you who called. Until you say yes, it says nothing about health. It hangs up on voicemail without a word.
2. It reminds you what you told it, then asks if things are better, the same or worse. It checks for danger signs, and for a bad reaction or whether you saw someone.
3. **Worse, a danger sign or a bad reaction means "go to a clinic or hospital now".** It never suggests another medicine.
4. If an answer stays unclear, it tells you to see someone today. It does not assume you are fine.
5. Better means no more calls. Say "stop calling me" on any call and it deletes what it kept.

It remembers your number, language, complaint, which medicine it told you about, and when to call. That sits in one encrypted file on the server, and is deleted when you are better, when you say stop, or after day 3. It is not kept in Twilio Conversation Memory, because [Twilio says](https://www.twilio.com/docs/conversations/memory) that is "not intended for use with sensitive information about individuals".

## How the phone part works

1. Twilio sends a signed request when someone calls. Anything without a valid signature is refused.
2. The server replies with a ticket for that one call, and Twilio opens a live connection with it. Twilio turns speech into text and text into speech.
3. Danger signs are checked first, by plain code. Then Claude reads the sentence, and may add a risk or a kind word.
4. If the caller talks again while Claude is thinking, that request is cancelled and both parts are handled together.
5. If Claude takes longer than 2.5 seconds, fails or declines, the call carries on without it.
6. If the connection drops, the call resumes where it was.

Ask "what version are you?" and the line reads out its git commit. `/health` shows the same one. Logs hold outcomes only, never a number or anything said.

## Calling from a browser

The server also has a web page with one Start call button, for anyone who cannot ring a US number.

1. The page asks the server for a pass. Each pass lasts 15 minutes, works for one call, and can only reach this line. There is an hourly limit.
2. Twilio's own browser library carries the sound. The rest of the call is the same as on a phone.
3. Two painted ribbons move with your voice and the line's voice. Every failure, such as a blocked microphone, says what happened and how to try again.
4. A browser has no phone number, so there is no text and no call back.

It has been tested in Chrome with a stand-in for Twilio, not with a real call.

## What keeps it safe

- **Unclear never means no.** "I don't know" is recorded as unknown, and unknown always means no medicine.
- **Danger signs are checked first,** by plain code, on everything you say, before any model is asked.
- **The model can only add caution.** It may report a risk you mentioned. It cannot say "no conditions" for you, clear the danger question, or name a medicine. Anything it wants to say must use words from a fixed list, and no medicine is on it.
- **Doses come from stored label data.** Each medicine keeps its NAFDAC number, source document and label section.
- **No antibiotics or prescription medicines,** even when asked. Every item is listed as over-the-counter by NAFDAC.
- **Late facts count.** Say "I'm pregnant" after the suggestion and it decides again.

## Results

From typed text on one computer, not phone calls.

| Check | Result |
| --- | --- |
| Call states that break a safety rule | None in 128,588 states, walked in three parts that share a few states |
| Unsafe suggestions in replayed caller scripts | 0 in 5,600 calls |
| The same scripts with the rules switched off | Unsafe in 14 of the 15 scripts that should get no medicine. The other stops at the first question, before it knows the problem |
| Random callers with a model trying to cause harm | 4,000 calls, no rule broken |
| Caller scripts through the phone server with a fake phone | 28 of 28 match text mode, word for word |
| Check-back states that break a safety rule | None in 936 states |
| Random weeks of check-backs, with restarts and missed calls | 1,000 weeks, no call at the wrong time and nothing kept after day 3 |
| Ways Claude can fail, such as slow, down or cut off | 10 tried, the call carried on each time |

The state check uses one safe and one risky answer per question, and tries every event from every state. [docs/testing.md](docs/testing.md) has the plan, what each test proves and the defects found. Saved results are in [evidence/synthetic](evidence/synthetic).

## The medicines

Six products, read from their label documents in the [NAFDAC Greenbook](https://greenbook.nafdac.gov.ng/): paracetamol tablets, paracetamol syrup for children, ibuprofen, loratadine, oral rehydration salts, and an alginate antacid.

Two labels were rejected when they did not add up. One rehydration salts label gives 200 ml of water for a sachet whose weight matches 1 litre. One tablet is registered as paracetamol only, but its label lists caffeine.

`npm run check:greenbook` looks each product up again on the live register.

## Run it

Needs Node 22.18 or newer.

```bash
git clone https://github.com/Mhiah/otc-voice-line.git
cd otc-voice-line
npm ci
npm run chat      # talk to it; /interrupt and /silence simulate a real call
npm run verify    # types, tests and caller scripts
```

To run the phone server, copy `.env.example` to `.env`, fill it in, then `npm start`. It needs a public address that Twilio can reach. The browser page is served at `/`, and its button works once the three browser settings in `.env` are filled in. `npm run check:claude` tries the real Claude on eight fixed sentences and times it.

[docs/hosting.md](docs/hosting.md) compares two hosts, gives the steps for Render, and says what happens to calls when a new version goes live. Once it is online, `npm run check:live -- https://your-address` checks it from the outside without any keys.

On Windows, clone into a short folder path. The TypeScript compiler fails when the full path is very long.

## Known limits

- No phone or browser call has been made yet. Speech recognition, accents, line noise and delay are untested. Twilio's voice settings page lists no Nigerian English, so the line uses US English.
- The real Claude has not been tried. Its speed inside the 2.5 second limit is unknown.
- It is not hosted yet. The settings file for Render is ready and has been tried on one computer, not on Render.
- Calls live in one server's memory. If the server restarts, callers start again. Check-backs do survive a restart, if the server has a permanent disk.
- No check-back has rung a real phone. Twilio's voicemail detection can be wrong, which is why the greeting says nothing about health.
- Anyone who picks up and says "yes, that was me" is believed.
- No clinical review. The rules follow the labels and are stricter in places, but that is a builder's reading.
- The Pidgin has not been checked by a second fluent speaker.
- Six medicines only. Many callers will be told to see a pharmacist.
- It understands set phrases. A danger sign described in an unusual way could be missed, which is why it also asks directly.
- Nothing proves a pack is genuine. It explains how to check, and most packs on this list will not have a scratch code.

## Reported upstream

Nothing yet. Only bugs that have been reproduced will be listed here.

## Licence

[MIT](LICENSE). The fonts in `web/fonts` are Knewave and Atkinson Hyperlegible, under the licences beside them. Icons are from [Font Awesome Free](https://fontawesome.com/license/free). The paintings were made with AI.
