// The TextMate grammar cannot import TypeScript, and its generated copy under
// the gitignored `syntaxes/` never shows in a diff, so these pin the two lists.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { AstUtils, EmptyFileSystem, GrammarAST } from 'langium';
import {
  ATTRIBUTE_BLOCK_RULES,
  CATCH_TRIGGERS,
  ELSE_FAIL_WORD,
  EMIT_TRIGGERS,
  END_TRIGGERS,
  EXECUTION_LISTENER_EVENTS,
  FLAG_WORD_RULE,
  LISTENER_BINDING_KEYS,
  ON_TRIGGERS,
  parameterDirectionsFor,
  SERVICE_TASK_BINDING_KEYS,
  SETTING_KEY_RULE,
  splitFencedScript,
  START_TRIGGERS,
  TASK_LISTENER_EVENTS,
  TEMPLATE_START,
  THROW_BINDING_KEYS,
  THROW_TRIGGERS,
  createBpmnScriptServices,
  reservedWordsOf,
} from '@bpmn-script/language';

const TEXTMATE_GRAMMAR = fileURLToPath(
  new URL('../syntaxes/bpmn-script.tmLanguage.json', import.meta.url),
);

/** The `keyword.control` alternation as `textmate-postprocess.mjs` leaves it, hyphen-aware so `invoice-start` colours no `start`. */
const ALTERNATION = /^\(\?<!\[\\w-\]\)\((.*)\)\(\?!\[\\w-\]\)$/;

function textMateKeywords(): string[] {
  let raw;
  try {
    raw = readFileSync(TEXTMATE_GRAMMAR, 'utf8');
  } catch {
    throw new Error(
      `${TEXTMATE_GRAMMAR} is missing. It is generated and gitignored; run \`npm run langium:generate\`.`,
    );
  }
  const grammar = JSON.parse(raw) as {
    patterns: { name?: string; match?: string }[];
  };
  const keywordPattern = grammar.patterns.find((p) =>
    p.name?.startsWith('keyword.control'),
  );
  const match = keywordPattern?.match?.match(ALTERNATION);
  if (!match) {
    throw new Error(
      'No `keyword.control` alternation in the generated TextMate grammar.',
    );
  }
  return match[1]!.split('|').sort();
}

describe('lists that must not drift apart', () => {
  test('the editor highlights exactly the words the parser reserves', () => {
    const services = createBpmnScriptServices(EmptyFileSystem);
    const reserved = [...reservedWordsOf(services.BpmnScript.Grammar)].sort();
    expect(textMateKeywords()).toEqual(reserved);
  });

  test('no word is both a trigger a handler catches and an event a listener fires on', () => {
    const triggers = new Set<string>([
      ...ON_TRIGGERS,
      ...THROW_TRIGGERS,
      ...EMIT_TRIGGERS,
      ...CATCH_TRIGGERS,
      ...START_TRIGGERS,
      ...END_TRIGGERS,
    ]);
    const listenerEvents = [
      ...EXECUTION_LISTENER_EVENTS,
      ...TASK_LISTENER_EVENTS,
    ];
    expect(listenerEvents.filter((event) => triggers.has(event))).toEqual([]);
  });

  test('a process listener takes exactly the execution listener events', () => {
    const grammar =
      createBpmnScriptServices(EmptyFileSystem).BpmnScript.Grammar;
    const rule = grammar.rules.find((r) => r.name === 'ProcessListener');
    const event = AstUtils.streamAst(rule!)
      .filter(GrammarAST.isAssignment)
      .find((assignment) => assignment.feature === 'event');
    const words = AstUtils.streamAst(event!)
      .filter(GrammarAST.isKeyword)
      .map((keyword) => keyword.value)
      .toArray();
    expect(words).toEqual([...EXECUTION_LISTENER_EVENTS]);
  });

  test('the completion provider names datatype rules the grammar has', () => {
    const services = createBpmnScriptServices(EmptyFileSystem);
    const rules = new Set(
      services.BpmnScript.Grammar.rules.map((rule) => rule.name),
    );
    expect(
      [SETTING_KEY_RULE, FLAG_WORD_RULE].filter((name) => !rules.has(name)),
    ).toEqual([]);
  });
});

describe('binding keys and parameter directions', () => {
  test('throws and listeners never take the connector key, every service-like step does', () => {
    const withParameters = Object.entries(ATTRIBUTE_BLOCK_RULES)
      .map(([type, rule]) => [type, parameterDirectionsFor(rule)] as const)
      .filter(([, directions]) => directions.length > 0);
    expect({
      service: SERVICE_TASK_BINDING_KEYS,
      throw: THROW_BINDING_KEYS,
      listener: LISTENER_BINDING_KEYS,
      directions: Object.fromEntries(withParameters),
    }).toEqual({
      service: [
        'class',
        'expression',
        'delegate',
        'topic',
        'type',
        'connector',
      ],
      throw: ['class', 'expression', 'delegate', 'topic'],
      listener: ['class', 'expression', 'delegate'],
      directions: {
        EndEvent: ['input'],
        UserTask: ['input', 'output'],
        ServiceTask: [
          'input',
          'output',
          'field',
          'property',
          'request',
          'response',
        ],
        ScriptTask: ['input', 'output'],
        GenericTask: ['input', 'output'],
        SendTask: [
          'input',
          'output',
          'field',
          'property',
          'request',
          'response',
        ],
        ReceiveTask: ['input', 'output'],
        BusinessRuleTask: [
          'input',
          'output',
          'field',
          'property',
          'request',
          'response',
        ],
        SubProcess: ['input', 'output'],
        CallActivity: ['input', 'output'],
        ThrowStatement: ['input', 'field'],
        EmitStatement: ['input', 'output', 'field'],
        IntermediateCatchEvent: ['input', 'output'],
        RaceBranch: ['input', 'output'],
      },
    });
  });
});

function grammarPatterns(): { name?: string; match?: string }[] {
  const raw = readFileSync(TEXTMATE_GRAMMAR, 'utf8');
  return (JSON.parse(raw) as { patterns: { name?: string; match?: string }[] })
    .patterns;
}

/** Oniguruma agrees with JS `RegExp` on the lookaround and classes used here. */
function tokensOf(line: string, namePrefix: string): string[] {
  const pattern = grammarPatterns().find((p) => p.name?.startsWith(namePrefix));
  if (!pattern?.match) {
    throw new Error(
      `No ${namePrefix} pattern in the generated TextMate grammar.`,
    );
  }
  return [...line.matchAll(new RegExp(pattern.match, 'g'))].map((m) => m[0]);
}

describe('the TextMate grammar scopes a line', () => {
  test.each<[string, string, string[], string[], string[]]>([
    [
      'a hyphenated process name colours only the keyword',
      'process invoice-start {',
      ['process'],
      [],
      [],
    ],
    [
      'a hyphenated step name colours only the keyword',
      '  step end-of-day',
      ['step'],
      [],
      [],
    ],
    [
      'a hyphenated setting value colours only the keyword',
      '  user for-review(assignee: x)',
      ['user'],
      [],
      [],
    ],
    [
      'numbers and operators get their own scope, a hyphenated digit gets none',
      '  if (amount == 100 && count-2 > 0.5) {',
      ['if'],
      ['100', '0.5'],
      ['==', '&&', '>'],
    ],
  ])('%s', (_title, line, keywords, numbers, operators) => {
    expect(tokensOf(line, 'keyword.control')).toEqual(keywords);
    expect(tokensOf(line, 'constant.numeric')).toEqual(numbers);
    expect(tokensOf(line, 'keyword.operator')).toEqual(operators);
  });
});

describe('the TextMate grammar and the lexer agree on a name in backticks', () => {
  test('the name pattern runs before the keywords, so a keyword inside colours as a name', () => {
    const names = grammarPatterns().map((p) => p.name);
    expect(names.indexOf('entity.name.bpmn-script')).toBe(
      names.indexOf('keyword.control.bpmn-script') - 1,
    );
  });

  test.each([
    ['a keyword in backticks', 'user `process`', ['`process`']],
    ['an escaped backtick stays inside', 'goto `a\\`b`', ['`a\\`b`']],
    ['two names on one line', 'on `T.1`: error(`x y`)', ['`T.1`', '`x y`']],
    ['a fence opener is no name', 'script S ```js', []],
  ])('%s', (_title, line, expected) => {
    const lexer =
      createBpmnScriptServices(EmptyFileSystem).BpmnScript.parser.Lexer;
    const lexed = lexer
      .tokenize(line)
      .tokens.filter((t) => t.tokenType.name === 'QUOTED_NAME')
      .map((t) => t.image);
    expect([tokensOf(line, 'entity.name'), lexed]).toEqual([
      expected,
      expected,
    ]);
  });
});

test("the TextMate grammar colours the word the parser reads after 'else' as the fallback that fails, and not as a variable name", () => {
  const pattern = grammarPatterns().find(
    (p) => p.match?.includes('(else)') === true,
  );
  const scoped = (line: string): string[] =>
    [...line.matchAll(new RegExp(pattern?.match ?? '$^', 'g'))].flatMap((m) =>
      m.slice(1),
    );
  expect([
    scoped(`  } else ${ELSE_FAIL_WORD}`),
    scoped(`  var ${ELSE_FAIL_WORD}: boolean`),
  ]).toEqual([['else', ELSE_FAIL_WORD], []]);
});

describe('splitFencedScript', () => {
  test('a CRLF-checked-out source normalizes the body to LF', () => {
    expect(
      splitFencedScript('```groovy\r\ndef a = 1\r\ndef b = 2\r\n```'),
    ).toEqual({ tag: 'groovy', code: 'def a = 1\ndef b = 2\n' });
  });

  test('the tag runs to the first whitespace', () => {
    expect([
      splitFencedScript('```groovy 1 + 1```'),
      splitFencedScript('```http://www.java.com/java\nx```'),
    ]).toEqual([
      { tag: 'groovy', code: ' 1 + 1' },
      { tag: 'http://www.java.com/java', code: 'x' },
    ]);
  });
});

describe('the Monarch grammar patch', () => {
  test('keeps the keyword list, the fence state and the else-fail rule first', async () => {
    // A variable specifier keeps tsc out of the generated, gitignored file.
    const file = '../syntaxes/bpmn-script.monarch.ts';
    const { default: monarch } = (await import(file)) as {
      default: {
        keywords: string[];
        tokenizer: { fence?: unknown; initial: { regex: RegExp }[] };
      };
    };
    const services = createBpmnScriptServices(EmptyFileSystem);
    expect([...monarch.keywords].sort()).toEqual(
      [...reservedWordsOf(services.BpmnScript.Grammar)].sort(),
    );
    expect(monarch.tokenizer.fence).toBeDefined();
    expect(monarch.tokenizer.initial[0]!.regex.source).toContain(
      `(else)(\\s+)(${ELSE_FAIL_WORD})`,
    );
  });
});

test('TEMPLATE_START opens exactly the quoted values the grammar lexes as a raw template', () => {
  const grammar = readFileSync(
    fileURLToPath(new URL('../src/bpmn-script.langium', import.meta.url)),
    'utf8',
  );
  const source = /terminal RAW_TEMPLATE: \/(.*)\/;/.exec(grammar)?.[1];
  const rawTemplate = new RegExp(`^(?:${source})$`);
  const bodies = ['${x}', '#{x}', ' ${x}', 'a${x}', '$x}', '{x}', '${x} tail'];

  expect(bodies.map((body) => [body, rawTemplate.test(`"${body}"`)])).toEqual(
    bodies.map((body) => [body, TEMPLATE_START.test(body)]),
  );
});
