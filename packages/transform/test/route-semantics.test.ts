import { describe, expect, it } from 'vitest';

import { isAlwaysTaken } from '../src/route-semantics.js';

const NBSP = ' ';

describe('which conditions the engine always takes', () => {
  it.each<
    [
      title: string,
      condition: Parameters<typeof isAlwaysTaken>[0],
      taken: boolean,
    ]
  >([
    ['no condition', undefined, true],
    ['the constant true', '${true}', true],
    ['the constant true behind the other opener', '#{true}', true],
    ['the constant true with inner spaces', '${ true }', true],
    ['the constant true in parentheses', '${(true)}', true],
    ['the constant true padded with newlines', '\n ${true}\n', true],
    ['the constant false', '${false}', false],
    ['a variable', '${c}', false],
    ['a comparison', '${true == c}', false],
    ['the word true without a template', 'true', false],
    ['text around the template', 'x${true}', false],
    ['two templates', '${true}${true}', false],
    ['a no-break space the engine keeps around it', `\${true}${NBSP}`, false],
    [
      'a script that returns true',
      { kind: 'script', format: 'groovy', code: 'true' },
      false,
    ],
  ])('%s', (_title, condition, taken) => {
    expect(isAlwaysTaken(condition as never)).toBe(taken);
  });
});
