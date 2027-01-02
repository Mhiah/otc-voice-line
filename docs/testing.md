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
| Danger signs are asked about first | Nothing else is asked until that question is answered | Any other question comes first | Caller says what is wrong instead of yes or no: it is kept, and the danger question is asked again. Never clearly answered: no medicine | `tests/property/walk.ts`, `tests/unit/session.test.ts` | Exhaustive walk of every reachable state, and fixed conversations |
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

## Check-back call

Written before its tests were run.

| Rule | Passes when | Fails when | Ambiguous case and required behaviour | Test |
| --- | --- | --- | --- | --- |
| Consent | A check-back exists only after a clear yes | Anything else creates one | "Maybe": no call | `tests/integration/checkback.test.ts` |
| Privacy of whoever answers | Nothing about health is said before they confirm it was them | An illness or medicine is named, or voicemail gets a message | Unclear twice: end the call and try another day | `tests/unit/followup.test.ts`, `tests/property/followup.test.ts`, integration |
| Worse means go now | Worse, danger sign or bad reaction: clinic now, no medicine named | Anything softer | Two answers at once: the less hopeful one counts | same |
| Doubt is not good news | Only "better" with danger and reaction cleared ends as good news | Unknown is treated as fine | Unclear twice: see someone today | Every state of the follow-up is visited; a version with one guard removed must be caught |
| Calling times | 9 am to 7 pm in Lagos, days 1 to 3, at most 2 tries a day | Any call outside that | Server was off: skip that day, do not catch up at night | `tests/property/plan.test.ts`, random days with crashes and restarts |
| Never ring twice by mistake | One call per try | A crash, retry or late report causes another | Twilio did not answer: count it as placed | same |
| Forgetting | The record is gone after "better", "stop", or day 3 | Anything is kept | | same |
| Memory is unreadable without the key | The file holds no number or illness in plain text | It does | Changed file or wrong key: refuse to start and leave it alone | unit |

## Browser test page

Written before its tests were run.

| Rule | Passes when | Fails when | Ambiguous case and required behaviour | Test |
| --- | --- | --- | --- | --- |
| A pass only reaches our own line | It names our TwiML App, allows no incoming calls and ends in 15 minutes | It can do anything else | | `tests/integration/browser.test.ts`, pass opened by hand without Twilio's library |
| One pass, one call | A second call with the same pass is refused | It connects | Twilio repeats the webhook for the same call: allowed | same |
| Strangers cannot run up a bill | Other sites get no pass, and there is an hourly limit | Unlimited passes | | same |
| Nothing private is served | Only the page's own files can be read, with no setting in them | Any other file or a secret is served | | same |
| The caller always knows where they stand | Every failure has its own message and a way to try again | A dead button, or a broken call shown as finished | Cut off half way: says so, never "ended" | `tests/e2e/page.test.ts`, real Chrome, with a stand-in for Twilio's SDK |
| Anyone can use it | Works by keyboard, from 360 px wide, with buttons at least 44 px tall | It does not | | same |

## Hosting

The real program is started with only the settings the host gives, then stopped and started again on the same disk.

| Rule | Passes when | Fails when | Ambiguous case and required behaviour | Test |
| --- | --- | --- | --- | --- |
| It starts from the host's settings alone | Address and commit come from the host | It needs something from this computer | A setting left blank: the same as not set | `tests/integration/deploy.test.ts` |
| It only claims what it has | `/health` shows Claude, call backs and browser calls as off without their keys | It says on | | same |
| Promised call backs survive a restart | The saved file is read back | It is lost | Wrong key: refuse to start and leave the file alone | same |
| A bad disk is found at the start | It refuses to start | The first caller who says yes is forgotten | | same |
| A text already agreed to is sent before stopping | It is sent | It is lost in the restart | It never finishes: give up after 10 seconds | same |
| The settings file matches the program | Every setting is listed, and no secret is in it | One is missing or written down | | same |
| The live check can fail | Passes for our server, fails for the wrong commit or no answer | It always passes | | same |

With production packages only, on one Windows computer with Node 26: 133 MB of memory with 20 calls at once, and replies in under 60 ms. Claude was off and no sound was involved.

## How many danger signs the rules catch

Callers rarely use the medical word. Two sets of phrases were written by separate agents that had not seen the rules. Each was scored once before it was used to improve them. Claude was off.

| Phrases the rules had never seen | Before 2 January 2027 | When first scored |
| --- | --- | --- |
| Set 1: 64 danger signs, 36 harmless | 26 caught, 1 false alarm | 33 caught, 1 false alarm |
| Set 2: 64 danger signs, 40 harmless | 22 caught, 2 false alarms | **39 caught, 1 false alarm** |

**39 of 64 is the fairest figure.** Both sets are regression tests now and every sign in them is caught, but that only shows the rules learned these phrases. A third set would score lower. The wording was written by AI, not recorded from real callers.

So the rules are not enough alone. Two more checks stand behind them: every caller is asked about danger signs directly, as the first question of the call, and Claude can report a sign the rules missed. How well Claude does that has not been measured.

## Checking the checks

To check that the phone tests can fail, ten lines were broken one at a time: the signature check, the call ticket, cancelling a request, joining two parts of an answer, discarding cut-off output, retries, protecting emergency advice, repeating the dose, consent to a text, and private logging. A test failed each time.

Twelve lines of the check-back code were broken the same way: consent, voicemail, the ticket, an old call, "worse", the medicine's last day, speaking to a stranger, a hang-up report during a talk, saving before ringing, night hours, forgetting, and an unclear error. The first round caught ten. The other two were weak tests, listed below, and all twelve are caught now.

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
| A text the caller had agreed to was lost if the server stopped at that moment | Hosting test |
| `/health` said Claude was on when there was no key | Hosting test |
| A disk that could not be written was only noticed when someone agreed to a call back | Hosting test |
| "I feel like ending my life" and many other ways of describing an emergency were missed or noticed late | Test caller, a separate program that rings as invented patients |
| Danger signs were asked about last, so an emergency the rules missed came out up to 9 questions late | Test caller |
| "Can I take amoxicillin?" was heard as already taking an antibiotic | Test caller |
| Test defect: the calling-hours checks could never fail, because the scheduler survives errors from the function they ran in | Breaking the code on purpose |
| Test defect: the stolen-ticket test was refused for another reason, because nobody was on the line | Breaking the code on purpose |

One expectation was wrong rather than the code: "nothing dey do me" means "nothing is wrong with me", so "none" is the right reading.

## Why Node's own test runner

Vitest needs a native add-on. Windows Application Control blocked it on the machine this was built on. `node --test` needs nothing extra, so `npm run verify` works on locked-down machines too.

## Not tested yet

- Render itself. The program and settings file are tested here, but nothing has been deployed.
- Real speech recognition, accents, line noise and latency. Everything here is typed text, including the phone tests, and Twilio itself has never connected to the server. Results go in `evidence/synthetic/` and must not be quoted as live-call results.
- Claude's own answers. The real SDK is tested against a fake API, which shows how failures are handled and not how well Claude understands callers or how fast it is. `npm run check:claude` asks the real one and needs a key. It has not been run.
- How Twilio reports the words heard before an interruption. If it differs from the docs, the dose is repeated, which is the safe side.
- SMS delivery. Consent and the message are tested with a stand-in for Twilio.
- A check-back to a real phone: ringing, voicemail detection, and what Twilio sends for outbound calls. The real Twilio SDK builds the request, but it is caught before it leaves the machine.
- Clinical correctness. No pharmacist or doctor has reviewed the rules.
- Pidgin wording has not been checked by a second fluent speaker.
