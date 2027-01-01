// Shared text matching: does the caller say they have something, or that they don't?

export function normalise(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2018\u2019`]/g, "'")
    .replace(/[^a-z0-9',.;!?% -]/g, ' ')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const NEGATORS = new Set([
  'no', 'not', 'never', 'without', "don't", 'dont', "doesn't", 'doesnt', "didn't", "haven't", 'havent',
  "hasn't", "isn't", 'isnt', "ain't", "aren't", "wasn't", 'nor', 'none', 'neither', 'deny',
]);
// Words that end the reach of an earlier "no". "I no get ulcer I get diabetes" must
// count diabetes as present, so a new subject or "and" stops the search.
const STOPPERS = new Set(['but', 'only', 'just', 'except', 'although', 'though', 'and', 'i', 'he', 'she', 'we', 'my', 'because', 'yes', 'so']);

/** True when a "no" before or after the match clearly covers it. Doubt means false. */
function isNegated(text: string, start: number, end: number): boolean {
  const clauseStart = Math.max(...[',', '.', ';', '!', '?'].map((c) => text.lastIndexOf(c, start - 1))) + 1;
  const before = text.slice(clauseStart, start).trim().split(' ').filter(Boolean).reverse();
  for (const word of before.slice(0, 9)) {
    if (STOPPERS.has(word)) break;
    if (NEGATORS.has(word)) {
      // "never had chest pain like this" is a caller describing chest pain.
      return !(word === 'never' && /^[^.,;]*\b(like this|before|this bad)\b/.test(text.slice(end)));
    }
  }
  return /^ (no dey|no de)\b/.test(text.slice(end));
}

export type Mention = 'yes' | 'no' | undefined;

/** Any clear "has it" wins over a "doesn't have it". Expects normalised text. */
export function mention(text: string, pattern: RegExp): Mention {
  let result: Mention;
  for (const m of text.matchAll(new RegExp(pattern.source, 'g'))) {
    if (!isNegated(text, m.index, m.index + m[0].length)) return 'yes';
    result = 'no';
  }
  return result;
}
