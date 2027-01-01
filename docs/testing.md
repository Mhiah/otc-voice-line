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

One expectation was wrong rather than the code: "nothing dey do me" means "nothing is wrong with me", so "none" is the right reading.

## Why Node's own test runner

Vitest needs a native add-on. Windows Application Control blocked it on the machine this was built on. `node --test` needs nothing extra, so `npm run verify` works on locked-down machines too.

## Not tested yet

- Real speech recognition, accents, line noise and latency. Everything here is typed text. Results go in `evidence/synthetic/` and must not be quoted as live-call results.
- Claude as the language model. The LLM boundary is tested with a hostile fake.
- SMS delivery and the check-back call.
- Clinical correctness. No pharmacist or doctor has reviewed the rules.
- Pidgin wording has not been checked by a second fluent speaker.
