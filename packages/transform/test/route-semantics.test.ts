import { describe, expect, it } from 'vitest';

import { conditionsAreDisjoint } from '../src/disjoint-conditions.js';
import { isAlwaysTaken, isDisjointChoice } from '../src/route-semantics.js';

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

describe('which conditions can never hold together', () => {
  it.each<[title: string, conditions: string[], disjoint: boolean]>([
    // accepted
    [
      'one variable against distinct strings',
      ['${s == "a"}', '${s == "b"}'],
      true,
    ],
    [
      'one variable against distinct integers',
      ['${n == 1}', '${n == 2}'],
      true,
    ],
    [
      'one variable against true and false',
      ['${b == true}', '${b == false}'],
      true,
    ],
    ['a literal on the left', ['${"a" == s}', '${s == "b"}'], true],
    ['a bare condition and its negation', ['${ok}', '${!ok}'], true],
    ['a comparison and its complement', ['${n < 5}', '${n >= 5}'], true],
    ['equality and inequality', ['${s == "a"}', '${s != "a"}'], true],
    ['ranges that stop short of each other', ['${n < 5}', '${n > 7}'], true],
    ['ranges that meet in an open end', ['${n <= 5}', '${n > 5}'], true],
    ['a point outside a range', ['${n == 1}', '${n >= 2}'], true],
    ['a negative literal', ['${n < -1}', '${n >= -1}'], true],
    ['one side being a constant false', ['${false}', '${x > 1}'], true],
    ['a conjunction with a negated part', ['${a && b}', '${!a}'], true],
    [
      'a disjunction whose every part is apart',
      ['${n == 1 || n == 2}', '${n == 3}'],
      true,
    ],
    ['parentheses around either side', ['${(n == 1)}', '#{(n == 2)}'], true],
    [
      'three conditions, each pair apart',
      ['${n < 1}', '${n == 1}', '${n > 1}'],
      true,
    ],
    // rejected
    ['ranges that share a value', ['${n <= 5}', '${n >= 5}'], false],
    ['overlapping ranges', ['${n < 5}', '${n < 3}'], false],
    ['different variables', ['${a == 1}', '${b == 2}'], false],
    ['different accessors of one name', ['${o.a == 1}', '${o.b == 2}'], false],
    [
      'an integer and a string of the same text',
      ['${n == 1}', '${n == "1"}'],
      false,
    ],
    [
      'strings a number coercion merges',
      ['${n == "1"}', '${n == "1.0"}'],
      false,
    ],
    [
      'strings a boolean coercion merges',
      ['${b == "true"}', '${b == "TRUE"}'],
      false,
    ],
    ['the same literal twice', ['${n == 1}', '${n == 1}'], false],
    [
      'integers a double cannot tell apart',
      ['${n == 9007199254740993}', '${n == 9007199254740992}'],
      false,
    ],
    ['two unrelated conditions', ['${a}', '${b}'], false],
    [
      'a disjunction with one overlapping part',
      ['${n == 1 || n == 3}', '${n == 3}'],
      false,
    ],
    ['a method call', ['${f.g(1)}', '${!f.g(1)}'], false],
    ['text around the template', ['x${n == 1}', '${n == 2}'], false],
    [
      'one pair overlapping among three',
      ['${n < 1}', '${n == 1}', '${n >= 1}'],
      false,
    ],
    ['a single condition', ['${n == 1}'], true],
  ])('%s', (_title, conditions, expected) => {
    expect(conditionsAreDisjoint(conditions)).toBe(expected);
  });

  it('a script condition is never disjoint', () => {
    const script = { kind: 'script', format: 'groovy', code: 'false' } as const;
    expect(conditionsAreDisjoint([script, '${false}'])).toBe(false);
  });
});

describe('which routes pick like an exclusive chain', () => {
  const route = (id: string, condition?: string) => ({
    id,
    sourceRef: 'S',
    targetRef: id,
    ...(condition !== undefined && { conditionExpression: condition }),
  });
  it.each<
    [
      title: string,
      routes: ReturnType<typeof route>[],
      fallback: string | undefined,
      expected: boolean,
    ]
  >([
    [
      'two disjoint routes and no default',
      [route('a', '${n == 1}'), route('b', '${n == 2}')],
      undefined,
      true,
    ],
    [
      'two disjoint routes beside a default',
      [route('a', '${n == 1}'), route('b', '${n == 2}'), route('d')],
      'd',
      true,
    ],
    [
      'a default that carries a condition',
      [route('a', '${n == 1}'), route('b', '${n == 2}'), route('d', '${x}')],
      'd',
      false,
    ],
    [
      'an unconditioned route that is not the default',
      [route('a', '${n == 1}'), route('b')],
      undefined,
      false,
    ],
    [
      'one conditioned route and a default',
      [route('a', '${n == 1}'), route('d')],
      'd',
      false,
    ],
    [
      'overlapping routes',
      [route('a', '${n > 1}'), route('b', '${n > 2}')],
      undefined,
      false,
    ],
  ])('%s', (_title, routes, fallback, expected) => {
    expect(isDisjointChoice(routes, fallback)).toBe(expected);
  });
});
