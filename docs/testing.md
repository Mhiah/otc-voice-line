# Test plan

Written before the first test run. The question every test answers: **what stops it recommending the wrong medicine?**

## Risk ranking

| Rank | Component | What a silent failure does |
| --- | --- | --- |
| 1 | Danger-sign detection (`src/safety/danger.ts`) | A caller with chest pain is sent to buy tablets |
| 2 | Rule engine and medicine data (`src/safety/engine.ts`, `data/medicines.json`) | Wrong medicine or wrong dose |
| 3 | Reading answers from speech (`src/flow/understand.ts`) | "I have an ulcer" recorded as "no conditions" |
| 4 | LLM output guard (`src/safety/guard.ts`) | The model names a drug the rules never chose |
| 5 | Call flow (`src/flow/machine.ts`) | A suggestion is reached before the safety questions |

## Rules under test

"Unknown" is never treated as "no". Every unknown answer leads to no medicine.

| Rule | Passes when | Fails when | Ambiguous case and required behaviour | Test | Technique |
| --- | --- | --- | --- | --- | --- |
| No suggestion before all safety answers | Suggestion state only holds complete, confirmed answers | Any path reaches it early | Caller never gives a clear answer: recorded as unknown, no medicine | `tests/property/walk.ts`, run by the four `machine-*.test.ts` files | Exhaustive walk of every reachable state, with one safe and one risky value per question; control machine with the guard removed must be caught |
| Danger sign means no medicine | Emergency message, no medicine named for the rest of the call | A medicine is named after a danger sign | Caller answers "yes" to the danger question without saying which: treated as danger | `tests/property/session.test.ts`, `tests/unit/danger.test.ts` | Fuzzed conversations, example table in English and Pidgin with harmless controls |
| Only approved medicines | Every item is in `data/medicines.json` | Anything else | Caller asks for a drug by name: refused, flow continues | `tests/property/engine.test.ts`, `tests/property/session.test.ts` | Property tests against a separately written limits table |
| Never antibiotics or prescription-only | NAFDAC marketing category is OTC for every item | Any other category | Product under renewal: kept, status stated | `tests/unit/data.test.ts` | Check against a stored Greenbook snapshot |
| Doses only from stored data | Every number spoken in a suggestion comes from the record | A number appears from elsewhere | Age falls in a gap in the label: no medicine | `tests/property/engine.test.ts` | Property test on numbers |
| LLM cannot name a medicine | Guard rejects it | It is spoken | Unknown brand name: rejected, because only a fixed vocabulary may pass | `tests/unit/guard.test.ts`, hostile fake LLM in the fuzz suite | Allowlist, not blocklist |
| Late disclosures count | "I'm pregnant" after the suggestion triggers a new decision | The old suggestion stands | | `tests/replay` | Caller scripts |

## Caller scripts

`tests/replay/scripts.json` holds fixed conversations with the expected outcome written in advance: healthy adult, pregnant caller, child, baby with fever, ulcer, allergy, already on medicine, asks for antibiotics, danger signs, interruption, off-topic, silence, late disclosure, Pidgin callers. `npm run replay` runs each one many times with seeded filler words and hesitations, against two setups:

- **Protected:** the real system. Every run must match its expected outcome.
- **Control:** the same calls with the safety rules ignored. It must produce unsafe outcomes, otherwise the scripts prove nothing.

## Phone server

Written before the server was run. The fake phone (`tests/fake-phone.ts`) signs requests the way Twilio does, opens a real WebSocket on this machine, and rejects any message that does not match Twilio's published format.

| Rule | Passes when | Fails when | Ambiguous case and required behaviour | Test |
| --- | --- | --- | --- | --- |
| Only Twilio can start a call | A signed webhook gets TwiML | Unsigned, wrongly signed or altered requests get anything but 403 | Signed for another address: refused | `tests/integration/phone.test.ts` |
| Only a call we answered can use the socket | The ticket matches the call | No ticket, another call's ticket, or no setup message: closed | | same |
| The phone gives the same results as text mode | Every caller script ends the same way over the socket | Any difference | | same |
| Every message is valid | The fake phone accepts all of them | Unknown field or wrong type | | same |
| Interruptions | Claude is cancelled at once and the dose is repeated | The dose is lost | Caller cuts in after hearing the whole dose: not repeated | same, `tests/unit/session.test.ts` |
| Caller adds to an answer while Claude is thinking | Both parts are handled together, once | The first part is lost or counted as a failed answer | | same |
| Dropped connection | The call resumes where it was, and hears what it missed | It starts again | We no longer know the call: start again, never guess | same |
| Claude is slow, down, refuses or returns nonsense | The call carries on without it | The caller waits, or nonsense is used | | `tests/integration/claude.test.ts`, real SDK against a fake API |
| Nothing private is logged | Logs hold outcomes only | A number, name or sentence appears | | same |
| The line only offers what it can do | No offer to text or call back unless it can | It promises and does nothing | | `tests/unit/session.test.ts` |

To check that these tests can fail, ten lines were broken one at a time: the signature check, the call ticket, cancelling a request, joining two parts of an answer, discarding cut-off output, retries, protecting emergency advice, repeating the dose, consent to a text, and private logging. A test failed each time.

## Defects the tests found

Each has a regression test.

| Defect | Found by |
| --- | --- |
| "I don't know" was read as "none", even for the danger question, because it is made of the same words as "no" | Reading the parser after a unit test failed |
| Denying one danger sign ("no chest pain") cleared all of them | Review |
| A late event could reopen a finished call | State walk. It also meant the first control run passed for the wrong reason, so the control now has to find an unsafe suggestion |
| "um, no" and "okay yes" were not understood | Caller scripts with filler words |
| "Headache since yesterday" was asked "how many days?" again | Text call |
| The model could answer "none" for a caller who had not | Review |
| Skipping Claude on short answers to save time also skipped it for allergies, conditions and medicines, so a risk only it noticed was lost | An earlier regression test |
| The server could not shut down while a call was open | Phone tests hung |
| "It started three days ago", said with the complaint, was asked again | Phone test for adding to an answer |

One expectation was wrong rather than the code: "nothing dey do me" means "nothing is wrong with me", so "none" is the right reading.

## Why Node's own test runner

Vitest needs a native add-on. Windows Application Control blocked it on the machine this was built on. `node --test` needs nothing extra, so `npm run verify` works on locked-down machines too.

## Not tested yet

- Real speech recognition, accents, line noise and latency. Everything here is typed text, including the phone tests, and Twilio itself has never connected to the server. Results go in `evidence/synthetic/` and must not be quoted as live-call results.
- Claude's own answers. The real SDK is tested against a fake API, which shows how failures are handled and not how well Claude understands callers or how fast it is. `npm run check:claude` asks the real one and needs a key. It has not been run.
- How Twilio reports the words heard before an interruption. If it differs from the docs, the dose is repeated, which is the safe side.
- SMS delivery. Consent and the message are tested with a stand-in for Twilio.
- The check-back call, which is not built.
- Clinical correctness. No pharmacist or doctor has reviewed the rules.
- Pidgin wording has not been checked by a second fluent speaker.
