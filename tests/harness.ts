// Node's own test runner plus Jest's plain-JavaScript assertions. Nothing here
// needs a native add-on, which locked-down Windows machines refuse to load.
import { describe as nodeDescribe, test as nodeTest } from 'node:test';
import { expect as jestExpect } from 'expect';

type Body = () => void | Promise<void>;
interface Each {
  // Tuple rows are spread into the arguments; anything else is passed as it is.
  <T extends any[] | [any]>(rows: readonly T[]): (name: string, fn: (...args: T) => void | Promise<void>) => void;
  <T extends readonly any[]>(rows: readonly T[]): (name: string, fn: (...args: T) => void | Promise<void>) => void;
  <T>(rows: readonly T[]): (name: string, fn: (arg: T) => void | Promise<void>) => void;
}

const title = (name: string, args: readonly unknown[]) => {
  let i = 0;
  return name.replace(/%[sj]/g, (kind) => (kind === '%j' ? String(JSON.stringify(args[i++])) : String(args[i++])));
};

function each(run: (name: string, fn: Body) => void): Each {
  return (rows: readonly unknown[]) =>
    (name: string, fn: (...args: any[]) => void | Promise<void>): void => {
      if (rows.length === 0) throw new Error(`no cases for "${name}"`);
      for (const row of rows) {
        const args: unknown[] = Array.isArray(row) ? row : [row];
        run(title(name, args), () => fn(...args));
      }
    };
}

const runTest = (name: string, fn: Body, timeout = 60_000) => { void nodeTest(name, { timeout }, () => fn()); };
const runDescribe = (name: string, fn: Body) => { void nodeDescribe(name, () => { void fn(); }); };

export const test = Object.assign(runTest, { each: each(runTest) });
export const describe = Object.assign(runDescribe, { each: each(runDescribe) });
export const expect = jestExpect;
