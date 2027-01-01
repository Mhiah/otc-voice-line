import { expect, test } from '../harness.ts';
import { explore } from './walk.ts';

test('control: with the guard removed, the walk finds a violation', () => {
  const r = explore('toothache', () => true, true);
  console.log('control found:', r.violations);
  // It has to be an unsafe suggestion, not just any complaint about the walk.
  expect(r.violations.join()).toMatch(/without an engine decision|danger|unknown|condition|allergy|pregnant/);
});
