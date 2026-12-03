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
  fenceFor,
  formPropertyBoolean,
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
  DECISION_MODIFIER_KEYS,
  reservedWordsOf,
  STEP_ROUTES_WORD,
  TRIGGER_PAYLOAD,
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

  test('the routes word and `stop` are grammar keywords, and a handler hosts every boundary trigger but compensation and cancel', () => {
    const reserved = reservedWordsOf(
      createBpmnScriptServices(EmptyFileSystem).BpmnScript.Grammar,
    );
    expect({
      keywords: [STEP_ROUTES_WORD, 'stop'].filter((word) => reserved.has(word)),
      handlerHosts: Object.entries(TRIGGER_PAYLOAD)
        .filter(([, rule]) => rule.handlerHost)
        .map(([word]) => word),
      boundaries: Object.entries(TRIGGER_PAYLOAD)
        .filter(([, rule]) => rule.boundary && !rule.handlerHost)
        .map(([word]) => word),
    }).toEqual({
      keywords: ['then', 'stop'],
      handlerHosts: [
        'error',
        'escalation',
        'message',
        'signal',
        'timer',
        'condition',
      ],
      boundaries: ['compensation', 'cancel'],
    });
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
  test('a throw takes a connector but no type, a listener neither, and the call and decision pins stay in print order', () => {
    const withParameters = Object.entries(ATTRIBUTE_BLOCK_RULES)
      .map(([type, rule]) => [type, parameterDirectionsFor(rule)] as const)
      .filter(([, directions]) => directions.length > 0);
    expect({
      service: SERVICE_TASK_BINDING_KEYS,
      throw: THROW_BINDING_KEYS,
      listener: LISTENER_BINDING_KEYS,
      call: ATTRIBUTE_BLOCK_RULES.CallActivity.own,
      decision: DECISION_MODIFIER_KEYS,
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
      throw: ['class', 'expression', 'delegate', 'topic', 'connector'],
      listener: ['class', 'expression', 'delegate'],
      call: [
        'label',
        'documentation',
        'process',
        'case',
        'binding',
        'version',
        'versionTag',
        'tenant',
        'businessKey',
        'mapper',
        'mapperDelegate',
      ],
      decision: [
        'binding',
        'version',
        'versionTag',
        'tenant',
        'mapDecisionResult',
      ],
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
        ThrowStatement: ['input', 'field', 'request', 'response'],
        EmitStatement: ['input', 'output', 'field', 'request', 'response'],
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

const ticks = (count: number): string => '`'.repeat(count);

describe('fence length', () => {
  test.each<
    readonly [
      title: string,
      source: string,
      tokens: readonly string[],
      split: { tag: string; code: string },
    ]
  >([
    [
      'a three-backtick fence runs past a four-run in its body',
      `${ticks(3)}js a${ticks(4)}b${ticks(3)}`,
      ['FENCED_SCRIPT'],
      { tag: 'js', code: ` a${ticks(4)}b` },
    ],
    [
      'a three-backtick fence closes at its first three-run',
      `${ticks(3)}js a${ticks(3)} user B`,
      ['FENCED_SCRIPT', 'user', 'ID'],
      { tag: 'js', code: ' a' },
    ],
    [
      'a four-backtick fence encloses a three-run',
      `${ticks(4)}js\nx = "${ticks(3)}"\n${ticks(4)}`,
      ['FENCED_SCRIPT'],
      { tag: 'js', code: `x = "${ticks(3)}"\n` },
    ],
    [
      'a four-backtick fence encloses a five-run and a body ending on a shorter run',
      `${ticks(4)}groovy\nx${ticks(5)}y${ticks(3)}\n${ticks(4)}`,
      ['FENCED_SCRIPT'],
      { tag: 'groovy', code: `x${ticks(5)}y${ticks(3)}\n` },
    ],
    [
      'a five-backtick fence encloses three- and four-runs',
      `${ticks(5)}py\n${ticks(3)}a${ticks(4)}\n${ticks(5)}`,
      ['FENCED_SCRIPT'],
      { tag: 'py', code: `${ticks(3)}a${ticks(4)}\n` },
    ],
  ])('%s', (_title, source, tokens, split) => {
    const lexer =
      createBpmnScriptServices(EmptyFileSystem).BpmnScript.parser.Lexer;
    const lexed = lexer.tokenize(source);
    expect({
      errors: lexed.errors.length,
      tokens: lexed.tokens.map((t) => t.tokenType.name),
      split: splitFencedScript(lexed.tokens[0]!.image),
    }).toEqual({ errors: 0, tokens, split });
  });

  test.each<readonly [title: string, code: string, fence: string]>([
    ['an empty body takes three', '', ticks(3)],
    ['a body holding runs of one and two takes three', 'a`b``c', ticks(3)],
    ['a body holding a three-run takes four', `x = "${ticks(3)}"`, ticks(4)],
    [
      'a body holding three- and four-runs takes five',
      `${ticks(3)} ${ticks(4)}`,
      ticks(5),
    ],
    ['a body holding only a five-run takes three', `a${ticks(5)}b`, ticks(3)],
  ])(
    'fenceFor picks the shortest fence that fits: %s',
    (_title, code, fence) => {
      const source = `${fence}js\n${code}\n${fence}`;
      const lexed =
        createBpmnScriptServices(
          EmptyFileSystem,
        ).BpmnScript.parser.Lexer.tokenize(source);
      expect([
        fenceFor(code),
        lexed.tokens.map((t) => splitFencedScript(t.image)),
      ]).toEqual([fence, [{ tag: 'js', code: `${code}\n` }]]);
    },
  );
});

test("a form property's boolean reads exactly the engine's ten spellings, case-sensitively", () => {
  const read = (words: string[]) =>
    words.map((word) => [word, formPropertyBoolean(word) ?? 'refused']);
  expect(
    read([
      'true',
      'enabled',
      'on',
      'active',
      'yes',
      'false',
      'disabled',
      'off',
      'inactive',
      'no',
      'True',
      'NO',
      '1',
      '',
      'toString',
    ]),
  ).toEqual([
    ['true', true],
    ['enabled', true],
    ['on', true],
    ['active', true],
    ['yes', true],
    ['false', false],
    ['disabled', false],
    ['off', false],
    ['inactive', false],
    ['no', false],
    ['True', 'refused'],
    ['NO', 'refused'],
    ['1', 'refused'],
    ['', 'refused'],
    ['toString', 'refused'],
  ]);
});

/** The Monarch tokenizer the web editor runs, which no package exports by path. */
const MONARCH = new URL(
  '../../../node_modules/@codingame/monaco-vscode-editor-api/vscode/src/vs/editor/standalone/common/monarch/',
  import.meta.url,
).href;

/** Each line as written, the text Monarch colours as a fence in brackets. */
async function monarchFences(lines: readonly string[]): Promise<string[]> {
  // Variable specifiers keep tsc out of the generated grammar and the untyped lexer.
  const grammar = '../syntaxes/bpmn-script.monarch.ts';
  const compiler = `${MONARCH}monarchCompile.js`;
  const tokenizer = `${MONARCH}monarchLexer.js`;
  const { default: definition } = (await import(grammar)) as {
    default: unknown;
  };
  const { compile } = (await import(compiler)) as {
    compile: (id: string, definition: unknown) => unknown;
  };
  type Tokenized = {
    tokens: { offset: number; type: string }[];
    endState: unknown;
  };
  const { MonarchTokenizer } = (await import(tokenizer)) as {
    MonarchTokenizer: new (...args: unknown[]) => {
      getInitialState(): unknown;
      tokenize(line: string, hasEOL: boolean, state: unknown): Tokenized;
    };
  };
  const configuration = {
    getValue: () => 20_000,
    onDidChangeConfiguration: () => ({ dispose() {} }),
  };
  const monarch = new MonarchTokenizer(
    {},
    {},
    'bpmn-script',
    compile('bpmn-script', definition),
    configuration,
  );
  let state = monarch.getInitialState();
  return lines.map((line) => {
    const { tokens, endState } = monarch.tokenize(line, true, state);
    state = endState;
    return tokens
      .map(({ offset, type }, index) => {
        const text = line.slice(offset, tokens[index + 1]?.offset);
        return type.startsWith('FENCED-SCRIPT') ? `[${text}]` : text;
      })
      .join('');
  });
}

describe('the Monarch grammar closes a fence on a run as long as its opening', () => {
  test.each<readonly [title: string, lines: readonly string[]]>([
    [
      'three backticks across lines, a four-run inside',
      ['script S [```js]', '[a````b]', '[```] user A'],
    ],
    [
      'four backticks across lines, a three-run inside',
      ['script S [````js]', '[x = "```"]', '[````] user A'],
    ],
    [
      'five backticks on one line, three- and four-runs inside',
      ['script S [`````py ```a```` `````] user A'],
    ],
  ])('%s', async (_title, expected) => {
    const lines = expected.map((line) => line.replace(/[[\]]/g, ''));
    expect(await monarchFences(lines)).toEqual(expected);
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
