import { beforeAll, describe, expect, test, vi } from 'vitest';
import { AstUtils, DocumentValidator, EmptyFileSystem } from 'langium';
import { parseHelper } from 'langium/test';
import { FENCE } from './helpers/block-hosts.js';
import { withTextMessages } from './helpers/diagnostics.js';
import { formatParseFailure } from './helpers/parse-failure.js';
import type {
  Expr,
  Model,
  IfStatement,
  UserTask,
  SubProcess,
  LiteralInt,
  VarRef,
  ServiceTask,
  ScriptTask,
  GenericTask,
  SendTask,
  ReceiveTask,
  BusinessRuleTask,
  CallActivity,
  RaceStatement,
  VariableMapping,
  Statement,
  Listener,
  Block,
  ParallelStatement,
  WhileStatement,
  DoWhileStatement,
} from '@bpmn-script/language';
import {
  attributeBlockRuleOf,
  conditionPayloadOf,
  createBpmnScriptServices,
  isDynamicScriptPath,
  parameterDirectionsFor,
  printName,
  renderExpression,
  reservedWordsOf,
  scriptResourceScheme,
  settingsOf,
} from '@bpmn-script/language';

type Repeatable =
  | UserTask
  | ServiceTask
  | ScriptTask
  | GenericTask
  | SendTask
  | ReceiveTask
  | BusinessRuleTask
  | SubProcess
  | CallActivity;

let services: ReturnType<typeof createBpmnScriptServices>;
let parse: ReturnType<typeof parseHelper<Model>>;

beforeAll(() => {
  services = createBpmnScriptServices(EmptyFileSystem);
  parse = parseHelper<Model>(services.BpmnScript);
});

/** A subtree as `Type(prop=value, ...)`, a cross-reference as `->target`, empty slots dropped. */
function shape(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(shape).join(', ')}]`;
  }
  if (value && typeof value === 'object') {
    const node = value as Record<string, unknown>;
    if (typeof node.$refText === 'string') {
      return `->${node.$refText}`;
    }
    const props = Object.entries(node)
      .filter(
        ([key, member]) =>
          !key.startsWith('$') &&
          member !== undefined &&
          member !== false &&
          !(Array.isArray(member) && member.length === 0),
      )
      .map(([key, member]) => `${key}=${shape(member)}`);
    return props.length
      ? `${node.$type}(${props.join(', ')})`
      : String(node.$type);
  }
  return JSON.stringify(value);
}

async function parseModel(source: string): Promise<Model> {
  const document = await parse(source);
  expect(formatParseFailure(document)).toBeUndefined();
  return document.parseResult.value;
}

async function parseErrors(source: string): Promise<string[]> {
  const { lexerErrors, parserErrors } = (await parse(source)).parseResult;
  return [...lexerErrors, ...parserErrors].map((e) => e.message);
}

/** The syntax errors as an author sees them, after the document validator has reworded or dropped any. */
async function syntaxDiagnostics(source: string): Promise<string[]> {
  const syntaxCodes: unknown[] = [
    DocumentValidator.LexingError,
    DocumentValidator.ParsingError,
  ];
  const document = await parse(source, { validation: true });
  return withTextMessages(
    (document.diagnostics ?? []).filter((diagnostic) =>
      syntaxCodes.includes(diagnostic.data?.code),
    ),
  ).map((diagnostic) => diagnostic.message);
}

async function expectBody(source: string, body: string | string[]) {
  const model = await parseModel(source);
  expect(model.processes).toHaveLength(1);
  expect(shape(model.processes[0]!)).toBe(
    `Process(name="p", body=${typeof body === 'string' ? body : `[${body.join(', ')}]`})`,
  );
}

async function expectProcess(source: string, process: string) {
  const model = await parseModel(source);
  expect(model.processes).toHaveLength(1);
  expect(shape(model.processes[0]!)).toBe(process);
}

async function parseCondition(expr: string) {
  const model = await parseModel(`process p { if (${expr}) { user A } }`);
  return (model.processes[0]!.body[0] as IfStatement).condition as Expr;
}

async function statementAt<T>(source: string, index = 0): Promise<T> {
  return (await parseModel(source)).processes[0]!.body[index] as T;
}

type Row = readonly [title: string, source: string, expected: string];
type BodyRow = readonly [
  title: string,
  source: string,
  expected: string | string[],
];

describe('Parsing - process header', () => {
  test.each<Row>([
    [
      'the process id and its label land in their own slots',
      `process p(label: "My Process") { start S end E }`,
      'Process(name="p", items=[Setting(key="label", value=LiteralString(value="My Process"))], body=[StartEvent(name="S"), EndEvent(name="E")])',
    ],
    [
      'declarations are gathered into decls and executable statements into body',
      `process p(label: "Lbl") {
  var amount: number
  var flag: boolean
  start S
  end E
}`,
      'Process(name="p", items=[Setting(key="label", value=LiteralString(value="Lbl"))], decls=[VarDecl(name="amount", type="number"), VarDecl(name="flag", type="boolean")], body=[StartEvent(name="S"), EndEvent(name="E")])',
    ],
    [
      'every VarType keyword parses',
      `process p {
  var a: string
  var b: number
  var c: boolean
  var d: date
  var e: json
  var f: any
  start S
}`,
      'Process(name="p", decls=[VarDecl(name="a", type="string"), VarDecl(name="b", type="number"), VarDecl(name="c", type="boolean"), VarDecl(name="d", type="date"), VarDecl(name="e", type="json"), VarDecl(name="f", type="any")], body=[StartEvent(name="S")])',
    ],
    [
      'a code declaration parses beside a var declaration in either order',
      `process p(versionTag: "1.4", label: "Lbl") {
  error OUT_OF_STOCK(message: "Out of stock")
  var amount: number
  escalation MANUAL_REVIEW
  start S
}`,
      'Process(name="p", items=[Setting(key="versionTag", value=LiteralString(value="1.4")), Setting(key="label", value=LiteralString(value="Lbl"))], decls=[CodeDecl(kind="error", name="OUT_OF_STOCK", items=[Setting(key="message", value=LiteralString(value="Out of stock"))]), VarDecl(name="amount", type="number"), CodeDecl(kind="escalation", name="MANUAL_REVIEW")], body=[StartEvent(name="S")])',
    ],
  ])('%s', async (_title, source, expected) => {
    await expectProcess(source, expected);
  });

  test.each<
    readonly [
      title: string,
      opening: string,
      expected: { listeners: string[]; decls: string[]; body: string[] },
    ]
  >([
    [
      'listeners before the declarations',
      `on start(class: "a.Started") on end(expression: "\${audit.done()}")
  var amount: number
  start S`,
      {
        listeners: ['start', 'end'],
        decls: ['VarDecl'],
        body: ['StartEvent'],
      },
    ],
    [
      'listeners interleaved with the declarations',
      `var amount: number
  on start(class: "a.Started") { field greeting = "hello" }
  error OUT_OF_STOCK
  on end(delegate: "\${bean}")
  start S
  end E`,
      {
        listeners: ['start', 'end'],
        decls: ['VarDecl', 'CodeDecl'],
        body: ['StartEvent', 'EndEvent'],
      },
    ],
    [
      'a script listener with no statement after it',
      `on end ${FENCE}groovy
execution.setVariable("x", 1)
${FENCE}`,
      { listeners: ['end'], decls: [], body: [] },
    ],
    [
      'an opening message handler stays a handler',
      `on message(M) { start X user A }
  start S`,
      { listeners: [], decls: [], body: ['OnHandler', 'StartEvent'] },
    ],
    [
      'an opening handler with an empty body stays a handler',
      `on signal("Cancelled") { }
  on error { }
  start S`,
      {
        listeners: [],
        decls: [],
        body: ['OnHandler', 'OnHandler', 'StartEvent'],
      },
    ],
  ])(
    'a process body opens with listeners and declarations in any order before its first statement: %s',
    async (_title, opening, expected) => {
      const [process] = (await parseModel(`process p {\n  ${opening}\n}`))
        .processes;
      expect({
        listeners: process!.listeners.map((listener) => listener.event),
        decls: process!.decls.map((decl) => decl.$type),
        body: process!.body.map((statement) => statement.$type),
      }).toEqual(expected);
    },
  );
});

describe('Parsing - control flow and containers', () => {
  test.each<BodyRow>([
    [
      'control-flow statements parse into their expected AST shapes',
      `process p {
  user A user B user C
    if (a) { user A }
  else if (b) { user B }
  else if (c) { user C }
  else { user D }
  if (a) { user A }
  while (rejected) { user R }
  do { user R } while (again)
  parallel { if (amount > 10000) { user A } { service B } else { user C } }
  parallel { { user A } { user B } { user C } }
  parallel { { if (a) { user A } else { user B } } { user C } }
  if (a) { user A } else if (b) { user B } else fail
  parallel { if (a) { user A } if (b) { user B } else fail }
}`,
      [
        'UserTask(name="A"), UserTask(name="B"), UserTask(name="C")',
        'IfStatement(condition=VarRef(ref=->a), then=Block(statements=[UserTask(name="A")]), elseIfs=[ElseIf(condition=VarRef(ref=->b), body=Block(statements=[UserTask(name="B")])), ElseIf(condition=VarRef(ref=->c), body=Block(statements=[UserTask(name="C")]))], elseBlock=Block(statements=[UserTask(name="D")]))',
        'IfStatement(condition=VarRef(ref=->a), then=Block(statements=[UserTask(name="A")]))',
        'WhileStatement(condition=VarRef(ref=->rejected), body=Block(statements=[UserTask(name="R")]))',
        'DoWhileStatement(body=Block(statements=[UserTask(name="R")]), condition=VarRef(ref=->again))',
        'ParallelStatement(branches=[ParallelBranch(condition=Relational(left=VarRef(ref=->amount), op=">", right=LiteralInt(value="10000")), body=Block(statements=[UserTask(name="A")])), ParallelBranch(body=Block(statements=[ServiceTask(name="B")])), ParallelBranch(otherwise=true, body=Block(statements=[UserTask(name="C")]))])',
        'ParallelStatement(branches=[ParallelBranch(body=Block(statements=[UserTask(name="A")])), ParallelBranch(body=Block(statements=[UserTask(name="B")])), ParallelBranch(body=Block(statements=[UserTask(name="C")]))])',
        'ParallelStatement(branches=[ParallelBranch(body=Block(statements=[IfStatement(condition=VarRef(ref=->a), then=Block(statements=[UserTask(name="A")]), elseBlock=Block(statements=[UserTask(name="B")]))])), ParallelBranch(body=Block(statements=[UserTask(name="C")]))])',
        'IfStatement(condition=VarRef(ref=->a), then=Block(statements=[UserTask(name="A")]), elseIfs=[ElseIf(condition=VarRef(ref=->b), body=Block(statements=[UserTask(name="B")]))], fail="fail")',
        'ParallelStatement(branches=[ParallelBranch(condition=VarRef(ref=->a), body=Block(statements=[UserTask(name="A")])), ParallelBranch(condition=VarRef(ref=->b), body=Block(statements=[UserTask(name="B")]))], fail="fail")',
      ],
    ],
    [
      'subprocesses, attempts, and call activities parse their bodies and mappings',
      `process p {
  subprocess Handle(label: "Handle order") { user Review(assignee: "demo") }
  subprocess S { }
  attempt A { }
  attempt A for each line in lines (label: "Book and pay", asyncBefore: true) { user U }
    call Fulfilment(
    label: "Fulfil order",
    process: "fulfilment-process",
    binding: deployment,
    businessKey: "\${execution.processBusinessKey}"
  ) {
    in *
    in orderId
    in total = amount + tax
    in local vip = vipFlag
    out shipmentId
    out shipped = confirmed
  }
  call X(process: "p")
  call X { }
  call C(process: "p") { in a input b = 1 }
}`,
      [
        'SubProcess(name="Handle", items=[Setting(key="label", value=LiteralString(value="Handle order"))], body=Block(statements=[UserTask(name="Review", items=[Setting(key="assignee", value=LiteralString(value="demo"))])]))',
        'SubProcess(name="S", body=Block)',
        'SubProcess(transactional=true, name="A", body=Block)',
        'SubProcess(transactional=true, name="A", element="line", collection=VarRef(ref=->lines), items=[Setting(key="label", value=LiteralString(value="Book and pay")), Setting(key="asyncBefore", value=LiteralBool(value="true"))], body=Block(statements=[UserTask(name="U")]))',
        'CallActivity(name="Fulfilment", items=[Setting(key="label", value=LiteralString(value="Fulfil order")), Setting(key="process", value=LiteralString(value="fulfilment-process")), Setting(key="binding", value=VarRef(ref=->deployment)), Setting(key="businessKey", value=RawExpr(raw="${execution.processBusinessKey}"))], mappings=[VariableMapping(direction="in", all=true), VariableMapping(direction="in", target="orderId"), VariableMapping(direction="in", target="total", source=Additive(left=VarRef(ref=->amount), op="+", right=VarRef(ref=->tax))), VariableMapping(direction="in", local=true, target="vip", source=VarRef(ref=->vipFlag)), VariableMapping(direction="out", target="shipmentId"), VariableMapping(direction="out", target="shipped", source=VarRef(ref=->confirmed))])',
        'CallActivity(name="X", items=[Setting(key="process", value=LiteralString(value="p"))])',
        'CallActivity(name="X")',
        'CallActivity(name="C", items=[Setting(key="process", value=LiteralString(value="p"))], mappings=[VariableMapping(direction="in", target="a")], params=[IoParameter(direction="input", name="b", value=LiteralInt(value="1"))])',
      ],
    ],
  ])('%s', async (_title, source, expected) => {
    await expectBody(source, expected);
  });
});

describe('Parsing - gateway settings', () => {
  test.each<BodyRow>([
    [
      'each control-flow head parses its own split, join, fork, or race settings',
      `process p {
  if (a) (asyncBefore: true, joinJobPriority: 20) { user A } else if (b) { user B }
  while (a) (asyncAfter: true) { user A }
  do { user A } while (a) (exclusive: false)
  parallel (jobPriority: 5) { { user A } { user B } }
  await (retryCycle: "R3/PT10M") { message("M") { user A } timer("PT1H") { user B } }
}`,
      [
        'IfStatement(condition=VarRef(ref=->a), items=[Setting(key="asyncBefore", value=LiteralBool(value="true")), Setting(key="joinJobPriority", value=LiteralInt(value="20"))], then=Block(statements=[UserTask(name="A")]), elseIfs=[ElseIf(condition=VarRef(ref=->b), body=Block(statements=[UserTask(name="B")]))])',
        'WhileStatement(condition=VarRef(ref=->a), items=[Setting(key="asyncAfter", value=LiteralBool(value="true"))], body=Block(statements=[UserTask(name="A")]))',
        'DoWhileStatement(body=Block(statements=[UserTask(name="A")]), condition=VarRef(ref=->a), items=[Setting(key="exclusive", value=LiteralBool(value="false"))])',
        'ParallelStatement(items=[Setting(key="jobPriority", value=LiteralInt(value="5"))], branches=[ParallelBranch(body=Block(statements=[UserTask(name="A")])), ParallelBranch(body=Block(statements=[UserTask(name="B")]))])',
        'RaceStatement(items=[Setting(key="retryCycle", value=LiteralString(value="R3/PT10M"))], branches=[RaceBranch(trigger="message", items=[ParenValue(value=LiteralString(value="M"))], body=Block(statements=[UserTask(name="A")])), RaceBranch(trigger="timer", items=[ParenValue(value=LiteralString(value="PT1H"))], body=Block(statements=[UserTask(name="B")]))])',
      ],
    ],
  ])('%s', async (_title, source, expected) => {
    await expectBody(source, expected);
  });

  /** Each listener as its event (with a parameter count when it has some), each body as its first statement. */
  function gatewayMembers(statement: Statement) {
    const node = statement as Statement & {
      listeners?: Listener[];
      then?: Block;
      elseIfs?: { body: Block }[];
      elseBlock?: Block;
      body?: Block;
      branches?: { body: Block }[];
    };
    const bodies = [
      node.then,
      ...(node.elseIfs ?? []).map((elseIf) => elseIf.body),
      node.elseBlock,
      node.body,
      ...(node.branches ?? []).map((branch) => branch.body),
    ].filter((body) => body !== undefined);
    return {
      listeners: (node.listeners ?? []).map((listener) =>
        listener.params.length > 0
          ? `${listener.event}{${listener.params.length}}`
          : listener.event,
      ),
      bodies: bodies.map((body) => {
        const first = body.statements[0];
        return first ? `${first.$type} ${(first as UserTask).name}` : 'empty';
      }),
    };
  }

  test.each<
    readonly [
      title: string,
      statement: string,
      listeners: readonly string[],
      bodies: readonly string[],
    ]
  >([
    [
      'parallel braces hold split and join listeners before the branches',
      'parallel { on start(class: "a.S")  on joinEnd(class: "a.J")  { user A } { user B } }',
      ['start', 'joinEnd'],
      ['UserTask A', 'UserTask B'],
    ],
    [
      'an if takes a member block between head and then-block',
      'if (x) { on start(class: "a.S") } { user A } else { user B }',
      ['start'],
      ['UserTask A', 'UserTask B'],
    ],
    [
      'an if without a member block keeps its then-block',
      'if (x) { user A }',
      [],
      ['UserTask A'],
    ],
    [
      'an if whose then-block holds only a listener is not a member block',
      'if (x) { on end(class: "a.E") } else { user B }',
      [],
      ['empty', 'UserTask B'],
    ],
    [
      'a take line in a block before the then-block is in the member block',
      'if (x) { on take(class: "a.T") } { user A }',
      ['take'],
      ['UserTask A'],
    ],
    [
      'an if with settings takes its member block after the parens',
      'if (x) (label: "L") { on joinEnd(class: "a.J") } { user A } else if (y) { user B }',
      ['joinEnd'],
      ['UserTask A', 'UserTask B'],
    ],
    [
      'a while takes a member block between head and body',
      'while (x) { on end(class: "a.E") } { user A }',
      ['end'],
      ['UserTask A'],
    ],
    [
      'a do takes a member block between keyword and body',
      'do { on start(class: "a.S") } { user A } while (x)',
      ['start'],
      ['UserTask A'],
    ],
    [
      'race braces hold listeners before the branches',
      'await (asyncBefore: true) { on end(class: "a.E")  timer("PT1H") { user A }  message("M") { user B } }',
      ['end'],
      ['UserTask A', 'UserTask B'],
    ],
    [
      'an empty block after a parallel listener is its parameter block',
      'parallel { on start(class: "a.S") {} { user A } { user B } }',
      ['start'],
      ['UserTask A', 'UserTask B'],
    ],
    [
      'a block of parameters after a parallel listener is its parameter block',
      'parallel { on start(class: "a.S") { input x = 1 } { user A } { user B } }',
      ['start{1}'],
      ['UserTask A', 'UserTask B'],
    ],
    [
      'an empty first branch after a parallel listener follows its written parameter block',
      'parallel { on start(class: "a.S") {} {} { user B } }',
      ['start'],
      ['empty', 'UserTask B'],
    ],
  ])('%s', async (_title, statement, listeners, bodies) => {
    expect(
      gatewayMembers(
        await statementAt<Statement>(`process p { ${statement} }`),
      ),
    ).toEqual({ listeners, bodies });
  });

  const TAKE = 'on take(class: "a.B") { field f = "v" }';
  const TAKE_SHAPE =
    'Listener(event="take", items=[Setting(key="class", value=LiteralString(value="a.B"))], params=[IoParameter(direction="field", name="f", value=LiteralString(value="v"))])';

  test.each<
    readonly [
      title: string,
      statement: string,
      blockOf: (statement: Statement) => Block,
      expected: string,
    ]
  >([
    [
      'the then-block of an if',
      `if (x) { ${TAKE} user A } else { user B }`,
      (s) => (s as IfStatement).then,
      `Block(listeners=[${TAKE_SHAPE}], statements=[UserTask(name="A")])`,
    ],
    [
      'an else-if block',
      `if (x) { user A } else if (y) { ${TAKE} user B }`,
      (s) => (s as IfStatement).elseIfs[0]!.body,
      `Block(listeners=[${TAKE_SHAPE}], statements=[UserTask(name="B")])`,
    ],
    [
      'an else block holding nothing but the listener',
      `if (x) { user A } else { ${TAKE} }`,
      (s) => (s as IfStatement).elseBlock!,
      `Block(listeners=[${TAKE_SHAPE}])`,
    ],
    [
      'a parallel branch',
      `parallel { { ${TAKE} user A } { user B } }`,
      (s) => (s as ParallelStatement).branches[0]!.body,
      `Block(listeners=[${TAKE_SHAPE}], statements=[UserTask(name="A")])`,
    ],
    [
      'a parallel branch after a fork listener, which a statement keeps from being its parameter block',
      `parallel { on start(class: "g") { ${TAKE} user A } { user B } }`,
      (s) => (s as ParallelStatement).branches[0]!.body,
      `Block(listeners=[${TAKE_SHAPE}], statements=[UserTask(name="A")])`,
    ],
    [
      'a while body',
      `while (x) { ${TAKE} ${TAKE} user A }`,
      (s) => (s as WhileStatement).body,
      `Block(listeners=[${TAKE_SHAPE}, ${TAKE_SHAPE}], statements=[UserTask(name="A")])`,
    ],
    [
      'a do body',
      `do { ${TAKE} user A } while (x)`,
      (s) => (s as DoWhileStatement).body,
      `Block(listeners=[${TAKE_SHAPE}], statements=[UserTask(name="A")])`,
    ],
    [
      'a listener without a brace after a step, as before',
      'if (x) { user A on take(class: "a.B") }',
      (s) => (s as IfStatement).then,
      'Block(statements=[UserTask(name="A")], listeners=[Listener(event="take", items=[Setting(key="class", value=LiteralString(value="a.B"))])])',
    ],
    [
      'a braced line after a step stays a handler, as before',
      `if (x) { user A ${TAKE} }`,
      (s) => (s as IfStatement).then,
      'Block(statements=[UserTask(name="A"), OnHandler(trigger="take", items=[Setting(key="class", value=LiteralString(value="a.B"))], body=Block(params=[IoParameter(direction="field", name="f", value=LiteralString(value="v"))]))])',
    ],
  ])(
    'a listener at the head of a branch block is a listener, fields included: %s',
    async (_title, statement, blockOf, expected) => {
      expect(
        shape(
          blockOf(await statementAt<Statement>(`process p { ${statement} }`)),
        ),
      ).toBe(expected);
    },
  );

  // A fresh parser per row: the lookahead reports an ambiguity only the first
  // time it computes the prediction, then caches it.
  test.each([
    [
      'a take line at the head of a branch block',
      'if (x) { on take(class: "a.T") user A }',
    ],
    [
      'a braced take line after a step, which reads as a listener or a handler',
      `if (x) { user A ${TAKE} }`,
    ],
  ])('parsing %s writes nothing to the console', async (_title, statement) => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const fresh = parseHelper<Model>(
        createBpmnScriptServices(EmptyFileSystem).BpmnScript,
      );
      await fresh(`process p { ${statement} }`);
      expect([...log.mock.calls, ...warn.mock.calls]).toEqual([]);
    } finally {
      log.mockRestore();
      warn.mockRestore();
    }
  });

  // The lookahead's message shape, as chevrotain-allstar builds it.
  const ambiguity = (production: string, rule: string, prefix = 'on, ID') =>
    `Ambiguous Alternatives Detected: <0, 1> in <${production}> inside <${rule}\u200b> Rule,\n` +
    `<${prefix}> may appears as a prefix path in all these alternatives.`;

  test.each([
    [
      'the head take loop of a block stays silent',
      ambiguity('MANY1', 'Block'),
      false,
    ],
    [
      'the listener-or-handler choice of a block stays silent',
      ambiguity('OR1', 'Block'),
      false,
    ],
    [
      'another decision of a block is reported',
      ambiguity('OR2', 'Block'),
      true,
    ],
    [
      'the same decision of a block on a line not opening with on is reported',
      ambiguity('OR1', 'Block', 'ID, ID'),
      true,
    ],
    [
      'a decision of another rule is reported',
      ambiguity('OR1', 'Process'),
      true,
    ],
  ])('a lookahead ambiguity: %s', (_title, message, reported) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      // The strategy keeps the callback in a private field.
      const strategy = createBpmnScriptServices(EmptyFileSystem).BpmnScript
        .parser.ParserConfig?.lookaheadStrategy as unknown as {
        logging: (message: string) => void;
      };
      strategy.logging(message);
      expect(warn.mock.calls).toEqual(reported ? [[message]] : []);
    } finally {
      warn.mockRestore();
    }
  });

  test('a subprocess member block keeps its listener and its body', async () => {
    await expectBody(
      'process p { subprocess S { on message("M") {} } { user B } }',
      [
        'SubProcess(name="S", listeners=[Listener(event="message", items=[ParenValue(value=LiteralString(value="M"))])], body=Block(statements=[UserTask(name="B")]))',
      ],
    );
  });
});

describe('Parsing - the event layer', () => {
  test.each<BodyRow>([
    [
      'event handlers parse their trigger, code, bindings, and condition correctly',
      `process p {
    on error(PAYMENT_FAILED, code: c, message: m) { service R(class: "x.Y") }
  on message("PaymentReceived") { user Review(assignee: "demo") }
  on signal("Cancelled", alongside) { }
  on escalation(X, code: v, alongside) { }
  on error { }
  on escalation { }
  on timer(every: "R/PT10M", alongside) { }
  on condition(amount > 100) { }
}`,
      [
        'OnHandler(trigger="error", items=[ParenValue(value=VarRef(ref=->PAYMENT_FAILED)), Setting(key="code", value=VarRef(ref=->c)), Setting(key="message", value=VarRef(ref=->m))], body=Block(statements=[ServiceTask(name="R", items=[Setting(key="class", value=LiteralString(value="x.Y"))])]))',
        'OnHandler(trigger="message", items=[ParenValue(value=LiteralString(value="PaymentReceived"))], body=Block(statements=[UserTask(name="Review", items=[Setting(key="assignee", value=LiteralString(value="demo"))])]))',
        'OnHandler(trigger="signal", items=[ParenValue(value=LiteralString(value="Cancelled")), Flag(flag="alongside")], body=Block)',
        'OnHandler(trigger="escalation", items=[ParenValue(value=VarRef(ref=->X)), Setting(key="code", value=VarRef(ref=->v)), Flag(flag="alongside")], body=Block)',
        'OnHandler(trigger="error", body=Block)',
        'OnHandler(trigger="escalation", body=Block)',
        'OnHandler(trigger="timer", items=[Setting(key="every", value=LiteralString(value="R/PT10M")), Flag(flag="alongside")], body=Block)',
        'OnHandler(trigger="condition", items=[ParenValue(value=Relational(left=VarRef(ref=->amount), op=">", right=LiteralInt(value="100")))], body=Block)',
      ],
    ],
    [
      'a condition handler parses its parenthesized expression apart from bindings',
      `process p {
  on condition(approved) { }
  on condition("\${bean.check()}") { }
  on condition(amount > limit, alongside) { }
  on error(X) { }
    user Pack
  on Pack: error(OUT_OF_STOCK, code: c, message: m) { service R(class: "x.Y") }
  user Review on Review: condition(amount > 100, alongside) { }
  user Review on Review: message("Cancelled", alongside) { }
}`,
      [
        'OnHandler(trigger="condition", items=[ParenValue(value=VarRef(ref=->approved))], body=Block)',
        'OnHandler(trigger="condition", items=[ParenValue(value=RawExpr(raw="${bean.check()}"))], body=Block)',
        'OnHandler(trigger="condition", items=[ParenValue(value=Relational(left=VarRef(ref=->amount), op=">", right=VarRef(ref=->limit))), Flag(flag="alongside")], body=Block)',
        'OnHandler(trigger="error", items=[ParenValue(value=VarRef(ref=->X))], body=Block)',
        'UserTask(name="Pack"), OnHandler(host=->Pack, trigger="error", items=[ParenValue(value=VarRef(ref=->OUT_OF_STOCK)), Setting(key="code", value=VarRef(ref=->c)), Setting(key="message", value=VarRef(ref=->m))], body=Block(statements=[ServiceTask(name="R", items=[Setting(key="class", value=LiteralString(value="x.Y"))])]))',
        'UserTask(name="Review"), OnHandler(host=->Review, trigger="condition", items=[ParenValue(value=Relational(left=VarRef(ref=->amount), op=">", right=LiteralInt(value="100"))), Flag(flag="alongside")], body=Block)',
        'UserTask(name="Review"), OnHandler(host=->Review, trigger="message", items=[ParenValue(value=LiteralString(value="Cancelled")), Flag(flag="alongside")], body=Block)',
      ],
    ],
    ...(
      [
        'error',
        'escalation',
        'message',
        'signal',
        'timer',
        'condition',
        'compensation',
      ] as const
    ).map((trigger): Row => [
      `\`on Review: ${trigger}\` reads the host before the colon and the trigger after it`,
      `process p { on Review: ${trigger} { } }`,
      `[OnHandler(host=->Review, trigger="${trigger}", body=Block)]`,
    ]),
    [
      'throw and emit statements parse their trigger, name, and code correctly',
      `process p {
  throw error("C")
  throw error Failed("C")
  emit error Ping("C")
  throw compensation
  emit compensation
  throw compensation Undo
  emit compensation Ping
  throw error
}`,
      [
        'ThrowStatement(trigger="error", items=[ParenValue(value=LiteralString(value="C"))])',
        'ThrowStatement(trigger="error", name="Failed", items=[ParenValue(value=LiteralString(value="C"))])',
        'EmitStatement(trigger="error", name="Ping", items=[ParenValue(value=LiteralString(value="C"))])',
        'ThrowStatement(trigger="compensation")',
        'EmitStatement(trigger="compensation")',
        'ThrowStatement(trigger="compensation", name="Undo")',
        'EmitStatement(trigger="compensation", name="Ping")',
        'ThrowStatement(trigger="error")',
      ],
    ],
    [
      'unknown trigger words and code-less triggers still parse, validation aside',
      `process p {
  emit signal
  throw banana
  throw compensation service R(class: "x.Y")
  on compensation { }
  on compensation("X") { }
  on compensation(alongside) { }
  await message("Invoice Received")
  await signal("Ready")
}`,
      [
        'EmitStatement(trigger="signal")',
        'ThrowStatement(trigger="banana")',
        'ThrowStatement(trigger="compensation"), ServiceTask(name="R", items=[Setting(key="class", value=LiteralString(value="x.Y"))])',
        'OnHandler(trigger="compensation", body=Block)',
        'OnHandler(trigger="compensation", items=[ParenValue(value=LiteralString(value="X"))], body=Block)',
        'OnHandler(trigger="compensation", items=[Flag(flag="alongside")], body=Block)',
        'IntermediateCatchEvent(trigger="message", items=[ParenValue(value=LiteralString(value="Invoice Received"))])',
        'IntermediateCatchEvent(trigger="signal", items=[ParenValue(value=LiteralString(value="Ready"))])',
      ],
    ],
    [
      'await, race, and end statements parse their headers without swallowing what follows',
      `process p {
  await timer(at: "2026-08-01T09:00:00")
  await condition(amount > 100)
  await message Named("M") user U
  await { message("M") { service S } timer("P3D") { user U } } user W
  await { signal("S") { form { } } { service P } message("M") { } condition (x) { end E } }
  end E terminate(label: "All stop")
    start S timer("PT1H")
  user U
  end E terminate
  on banana("X") { }
}`,
      [
        'IntermediateCatchEvent(trigger="timer", items=[Setting(key="at", value=LiteralString(value="2026-08-01T09:00:00"))])',
        'IntermediateCatchEvent(trigger="condition", items=[ParenValue(value=Relational(left=VarRef(ref=->amount), op=">", right=LiteralInt(value="100")))])',
        'IntermediateCatchEvent(trigger="message", name="Named", items=[ParenValue(value=LiteralString(value="M"))]), UserTask(name="U")',
        'RaceStatement(branches=[RaceBranch(trigger="message", items=[ParenValue(value=LiteralString(value="M"))], body=Block(statements=[ServiceTask(name="S")])), RaceBranch(trigger="timer", items=[ParenValue(value=LiteralString(value="P3D"))], body=Block(statements=[UserTask(name="U")]))]), UserTask(name="W")',
        'RaceStatement(branches=[RaceBranch(trigger="signal", items=[ParenValue(value=LiteralString(value="S"))], forms=[FormBlock], body=Block(statements=[ServiceTask(name="P")])), RaceBranch(trigger="message", items=[ParenValue(value=LiteralString(value="M"))], body=Block), RaceBranch(trigger="condition", items=[ParenValue(value=VarRef(ref=->x))], body=Block(statements=[EndEvent(name="E")]))])',
        'EndEvent(name="E", trigger="terminate", items=[Setting(key="label", value=LiteralString(value="All stop"))])',
        'StartEvent(name="S", trigger="timer", items=[ParenValue(value=LiteralString(value="PT1H"))]), UserTask(name="U"), EndEvent(name="E", trigger="terminate")',
        'OnHandler(trigger="banana", items=[ParenValue(value=LiteralString(value="X"))], body=Block)',
      ],
    ],
  ])('%s', async (_title, source, expected) => {
    await expectBody(source, expected);
  });
});

describe('Parsing - soft words stay plain identifiers', () => {
  test.each<Row>([
    ...(
      [
        'message',
        'code',
        'compensation',
        'at',
        'timer',
        'condition',
        'external',
        'from',
      ] as const
    ).map((word): Row => [
      `\`${word}\` names a variable`,
      `process p { var ${word}: string start S }`,
      `Process(name="p", decls=[VarDecl(name="${word}", type="string")], body=[StartEvent(name="S")])`,
    ]),
    ...(['error', 'every', 'compensation', 'external'] as const).map(
      (word): Row => [
        `\`${word}\` names a step`,
        `process p { user ${word} }`,
        `Process(name="p", body=[UserTask(name="${word}")])`,
      ],
    ),
    [
      'a step, a variable, and a goto target may be spelled like an attribute key',
      `process p {
  var class: string
  user priority
  service input(class: "com.acme.X")
  user output
  goto priority
}`,
      'Process(name="p", decls=[VarDecl(name="class", type="string")], body=[UserTask(name="priority"), ServiceTask(name="input", items=[Setting(key="class", value=LiteralString(value="com.acme.X"))]), UserTask(name="output"), GotoStatement(target=->priority)])',
    ],
  ])('%s', async (_title, source, expected) => {
    await expectProcess(source, expected);
  });
});

describe('Parsing - names in backticks', () => {
  test.each([
    ['a keyword is written in backticks', 'process', '`process`'],
    ['a dot is written in backticks', 'Task.1', '`Task.1`'],
    ['a trailing hyphen is written in backticks', 'Review-', '`Review-`'],
    ['a leading digit is written in backticks', '1st', '`1st`'],
    ['a space is written in backticks', 'Payment failed', '`Payment failed`'],
    ['a backtick and a backslash take a backslash', 'a`b\\c', '`a\\`b\\\\c`'],
    ['a plain name stays plain', 'invoice-approval', 'invoice-approval'],
  ])('%s', async (_title, text, printed) => {
    expect(printName(text)).toBe(printed);
    const model = await parseModel(`process p { error ${printed} }`);
    expect(model.processes[0]!.decls.map((d) => d.name)).toEqual([text]);
  });

  test('a name in backticks and its plain twin are one name to every reference', async () => {
    await expectProcess(
      'process `process` { start `S` goto S on S: timer("PT1H") { end `end` } }',
      'Process(name="process", body=[StartEvent(name="S"), GotoStatement(target=->S), OnHandler(host=->S, trigger="timer", items=[ParenValue(value=LiteralString(value="PT1H"))], body=Block(statements=[EndEvent(name="end")]))])',
    );
  });

  test('a fence is never read as a name', async () => {
    await expectProcess(
      'process p { script S ```js\nx = `a`\n``` }',
      'Process(name="p", body=[ScriptTask(name="S", body="```js\\nx = `a`\\n```")])',
    );
  });
});

describe('Parsing - expressions', () => {
  test.each<Row>([
    [
      '`amount > 1000` parses to a Relational node whose operands are nodes, not strings',
      'amount > 1000',
      'Relational(left=VarRef(ref=->amount), op=">", right=LiteralInt(value="1000"))',
    ],
    [
      '`order.total` parses to a VarRef with one dot-accessor',
      'order.total',
      'VarRef(ref=->order, accessors=[Accessor(prop="total")])',
    ],
    [
      '`items[0]` parses to a VarRef with an index-accessor',
      'items[0]',
      'VarRef(ref=->items, accessors=[Accessor(index=LiteralInt(value="0"))])',
    ],
    [
      'a method call falls back to the raw template, read without its quotes',
      '"${bean.method()}"',
      'RawExpr(raw="${bean.method()}")',
    ],
    [
      'the `#{` opener is a raw template too, not a string literal',
      '"#{bean.method()}"',
      'RawExpr(raw="#{bean.method()}")',
    ],
    [
      'a raw template resolves its string escapes the way a literal does',
      '"${fn(\\"a\\", \'b\')}"',
      'RawExpr(raw="${fn(\\"a\\", \'b\')}")',
    ],
    ...(
      [
        [
          'text before the opener keeps the quoted string a string, which a slot reads as text or as a template',
          '"Hello ${name}"',
          'LiteralString(value="Hello ${name}")',
        ],
        [
          'several templates opening the string are one raw template',
          '"${a} and ${b}"',
          'RawExpr(raw="${a} and ${b}")',
        ],
        [
          'an escaped leading opener is a string',
          '"\\${orderId}"',
          'LiteralString(value="${orderId}")',
        ],
      ] as const
    ).map((row): Row => [...row]),
    [
      'a ternary parses to a Ternary node over three expressions',
      'flag ? a : b',
      'Ternary(condition=VarRef(ref=->flag), whenTrue=VarRef(ref=->a), whenFalse=VarRef(ref=->b))',
    ],
    [
      'identifiers outside the reserved set lex as VarRef even where they name keys elsewhere',
      'status == active',
      'Equality(left=VarRef(ref=->status), op="==", right=VarRef(ref=->active))',
    ],
    [
      'a reserved-looking property name is an ordinary dot-accessor',
      'order.type',
      'VarRef(ref=->order, accessors=[Accessor(prop="type")])',
    ],
    ...(
      [
        'priority',
        'binding',
        'version',
        'businessKey',
        'after',
        'compensation',
      ] as const
    ).map((word): Row => [
      `\`${word}\` is an ordinary identifier in expression position`,
      `${word} > 2`,
      `Relational(left=VarRef(ref=->${word}), op=">", right=LiteralInt(value="2"))`,
    ]),
    [
      'the raw-template fallback carries a reserved word as an identifier',
      '"${version > 2}"',
      'RawExpr(raw="${version > 2}")',
    ],
    [
      'the raw-template fallback carries a reserved event keyword as an identifier',
      '"${emit}"',
      'RawExpr(raw="${emit}")',
    ],
    [
      'an equality over a soft event word parses',
      'error == "x"',
      'Equality(left=VarRef(ref=->error), op="==", right=LiteralString(value="x"))',
    ],
  ])('%s', async (_title, expr, expected) => {
    expect(shape(await parseCondition(expr))).toBe(expected);
  });

  // Under an operator a single template is spliced in parenthesised; a
  // composite is left as written for the validator.
  test.each([
    ['amount > 1000', '${amount > 1000}'],
    ['a == null', '${a == null}'],
    ['"${bean.method()}"', '${bean.method()}'],
    ['"#{bean.method()}"', '#{bean.method()}'],
    ["'${a}'", '${a}'],
    ['"${fn(\\"a\\")}"', '${fn("a")}'],
    ['"a\\\\b" == x', '${"a\\\\b" == x}'],
    ['"${a} and ${b}"', '${a} and ${b}'],
    ['!"${x}"', '${!(x)}'],
    ['"${a.b}" > 1', '${(a.b) > 1}'],
    ['"${x}" && x', '${(x) && x}'],
    ['!"#{x}"', '${!(x)}'],
    ['!"${a} and ${b}"', '${!${a} and ${b}}'],
    ['!"${a} b}"', '${!${a} b}}'],
    ['!"${map[\'}\']}"', "${!(map['}'])}"],
    [
      'order.total > 1000 && items[0] == status',
      '${order.total > 1000 && items[0] == status}',
    ],
    ['flag ? a : b', '${flag ? a : b}'],
    [
      'com.example.invoice.AutoApproveDelegate',
      '${com.example.invoice.AutoApproveDelegate}',
    ],
  ])('renderExpression renders `%s` as `%s`', async (source, rendered) => {
    expect(renderExpression(await parseCondition(source))).toBe(rendered);
  });
});

describe('Parsing - element settings and member blocks', () => {
  test.each<BodyRow>([
    [
      'element settings, form fields, and attribute keys parse leniently, validation aside',
      `process p {
  service A(class: com.example.invoice.AutoApproveDelegate)
  user T(assignee: "a", assignee: "b")
  user T
    start Begin { form { amount: number "Amount" = 0 } }
  user Approve(assignee: "demo") { form { ok: boolean "OK?" } }
  start S { form { plan: enum "Plan" = "basic" (required: true, minlength: 2) { basic "Basic" plus property description = "Sets the fee" } } }
  start S { form { plan: enum { family property x = "y" property "Property" } } }
  start S { form { blob: whatever "Blob" } }
  user T(wibble: 1)
}`,
      [
        'ServiceTask(name="A", items=[Setting(key="class", value=VarRef(ref=->com, accessors=[Accessor(prop="example"), Accessor(prop="invoice"), Accessor(prop="AutoApproveDelegate")]))])',
        'UserTask(name="T", items=[Setting(key="assignee", value=LiteralString(value="a")), Setting(key="assignee", value=LiteralString(value="b"))])',
        'UserTask(name="T")',
        'StartEvent(name="Begin", forms=[FormBlock(fields=[FormField(id="amount", type="number", label="Amount", defaultValue=LiteralInt(value="0"))])]), UserTask(name="Approve", items=[Setting(key="assignee", value=LiteralString(value="demo"))], forms=[FormBlock(fields=[FormField(id="ok", type="boolean", label="OK?")])])',
        'StartEvent(name="S", forms=[FormBlock(fields=[FormField(id="plan", type="enum", label="Plan", defaultValue=LiteralString(value="basic"), items=[Setting(key="required", value=LiteralBool(value="true")), Setting(key="minlength", value=LiteralInt(value="2"))], values=[EnumValue(id="basic", label="Basic"), EnumValue(id="plus")], params=[IoParameter(direction="property", name="description", value=LiteralString(value="Sets the fee"))])])])',
        'StartEvent(name="S", forms=[FormBlock(fields=[FormField(id="plan", type="enum", values=[EnumValue(id="family"), EnumValue(id="property", label="Property")], params=[IoParameter(direction="property", name="x", value=LiteralString(value="y"))])])])',
        'StartEvent(name="S", forms=[FormBlock(fields=[FormField(id="blob", type="whatever", label="Blob")])])',
        'UserTask(name="T", items=[Setting(key="wibble", value=LiteralInt(value="1"))])',
      ],
    ],
    [
      'settings values, including lists and maps, parse and nest correctly',
      `process p {
  call C(process: "x", binding: version)
    throw error("X", asyncBefore: true)
  emit signal Sig(asyncAfter: true)
  await message("M", exclusive: false)
  emit signal Sig subprocess S { user A }
  await message subprocess S { user A }
  service S { input a = [1, 2] }
  service S { input a = { k: 1 } }
  service S { input a = [{ k: 1 }, { k: [2, 3] }] }
  service S { input a = [] output b = { } }
}`,
      [
        'CallActivity(name="C", items=[Setting(key="process", value=LiteralString(value="x")), Setting(key="binding", value=VarRef(ref=->version))])',
        'ThrowStatement(trigger="error", items=[ParenValue(value=LiteralString(value="X")), Setting(key="asyncBefore", value=LiteralBool(value="true"))]), EmitStatement(trigger="signal", name="Sig", items=[Setting(key="asyncAfter", value=LiteralBool(value="true"))]), IntermediateCatchEvent(trigger="message", items=[ParenValue(value=LiteralString(value="M")), Setting(key="exclusive", value=LiteralBool(value="false"))])',
        'EmitStatement(trigger="signal", name="Sig"), SubProcess(name="S", body=Block(statements=[UserTask(name="A")]))',
        'IntermediateCatchEvent(trigger="message"), SubProcess(name="S", body=Block(statements=[UserTask(name="A")]))',
        'ServiceTask(name="S", params=[IoParameter(direction="input", name="a", value=ListLiteral(items=[LiteralInt(value="1"), LiteralInt(value="2")]))])',
        'ServiceTask(name="S", params=[IoParameter(direction="input", name="a", value=MapLiteral(entries=[MapEntry(key="k", value=LiteralInt(value="1"))]))])',
        'ServiceTask(name="S", params=[IoParameter(direction="input", name="a", value=ListLiteral(items=[MapLiteral(entries=[MapEntry(key="k", value=LiteralInt(value="1"))]), MapLiteral(entries=[MapEntry(key="k", value=ListLiteral(items=[LiteralInt(value="2"), LiteralInt(value="3")]))])]))])',
        'ServiceTask(name="S", params=[IoParameter(direction="input", name="a", value=ListLiteral), IoParameter(direction="output", name="b", value=MapLiteral)])',
      ],
    ],
    [
      'listeners and their settings parse in every block and binding shape',
      `process p {
  service S { input a = { "k-1": 1 } }
    service S { input a = ${FENCE}groovy
1 + 1
${FENCE} }
  service S { on start(class: "A") on end(expression: "\${b.m()}") }
  user T { on timeout after "PT1H" (class: "X") }
    user T { on end ${FENCE}groovy
execution.setVariable("x", 1)
${FENCE} }
    service S {
    on start(class: "com.acme.L") { field greeting = "hello" }
    on end ${FENCE}groovy
execution.setVariable("x", 1)
${FENCE}
  }
  subprocess S { on start(class: "X") } { user U }
    call C(process: "q") { on start(class: "X") }
  end E { on end(delegate: "\${bean}") }
}`,
      [
        'ServiceTask(name="S", params=[IoParameter(direction="input", name="a", value=MapLiteral(entries=[MapEntry(key="k-1", value=LiteralInt(value="1"))]))])',
        'ServiceTask(name="S", params=[IoParameter(direction="input", name="a", value=ScriptLiteral(body="```groovy\\n1 + 1\\n```"))])',
        'ServiceTask(name="S", listeners=[Listener(event="start", items=[Setting(key="class", value=LiteralString(value="A"))]), Listener(event="end", items=[Setting(key="expression", value=RawExpr(raw="${b.m()}"))])])',
        'UserTask(name="T", listeners=[Listener(event="timeout", particle="after", time="PT1H", items=[Setting(key="class", value=LiteralString(value="X"))])])',
        'UserTask(name="T", listeners=[Listener(event="end", body="```groovy\\nexecution.setVariable(\\"x\\", 1)\\n```")])',
        'ServiceTask(name="S", listeners=[Listener(event="start", items=[Setting(key="class", value=LiteralString(value="com.acme.L"))], params=[IoParameter(direction="field", name="greeting", value=LiteralString(value="hello"))]), Listener(event="end", body="```groovy\\nexecution.setVariable(\\"x\\", 1)\\n```")])',
        'SubProcess(name="S", listeners=[Listener(event="start", items=[Setting(key="class", value=LiteralString(value="X"))])], body=Block(statements=[UserTask(name="U")]))',
        'CallActivity(name="C", items=[Setting(key="process", value=LiteralString(value="q"))], listeners=[Listener(event="start", items=[Setting(key="class", value=LiteralString(value="X"))])]), EndEvent(name="E", listeners=[Listener(event="end", items=[Setting(key="delegate", value=RawExpr(raw="${bean}"))])])',
      ],
    ],
    [
      'settings, a form block, parameters and listeners mix on one element',
      `process p {
  user T(assignee: "demo", exclusive: false) {form { ok: boolean "OK?" }
    input a = 1
    on create(class: "com.acme.L")
    }
}`,
      '[UserTask(name="T", items=[Setting(key="assignee", value=LiteralString(value="demo")), Setting(key="exclusive", value=LiteralBool(value="false"))], forms=[FormBlock(fields=[FormField(id="ok", type="boolean", label="OK?")])], params=[IoParameter(direction="input", name="a", value=LiteralInt(value="1"))], listeners=[Listener(event="create", items=[Setting(key="class", value=LiteralString(value="com.acme.L"))])])]',
    ],
  ])('%s', async (_title, source, expected) => {
    await expectBody(source, expected);
  });

  test.each<BodyRow>([
    [
      'a user task member block holds var lines, with and without settings, among its other members',
      `process p { user Review {
  var draft: string
  on take(class: "a.B")
  var copy: json (id: "Property_1", src: "order", dstExpr: "\${x}")
} }`,
      [
        'UserTask(name="Review", vars=[VarDecl(name="draft", type="string"), VarDecl(name="copy", type="json", items=[Setting(key="id", value=LiteralString(value="Property_1")), Setting(key="src", value=LiteralString(value="order")), Setting(key="dstExpr", value=RawExpr(raw="${x}"))])], listeners=[Listener(event="take", items=[Setting(key="class", value=LiteralString(value="a.B"))])])',
      ],
    ],
    [
      'a form block takes an optional word after form, beside a plain one',
      `process p { user Review {
  form properties { amount: number "Amount" = 0 (readable: false) state: enum { open "Open" } }
  form { ok: boolean }
  form foo { }
} }`,
      [
        'UserTask(name="Review", forms=[FormBlock(kind="properties", fields=[FormField(id="amount", type="number", label="Amount", defaultValue=LiteralInt(value="0"), items=[Setting(key="readable", value=LiteralBool(value="false"))]), FormField(id="state", type="enum", values=[EnumValue(id="open", label="Open")])]), FormBlock(fields=[FormField(id="ok", type="boolean")]), FormBlock(kind="foo")])',
      ],
    ],
  ])('%s', async (_title, source, expected) => {
    await expectBody(source, expected);
  });

  test.each<[tail: string, forms: number, bodyTypes: string[]]>([
    ['{ form { } } { user U(assignee: "demo") }', 1, ['UserTask']],
    ['{ } { user U }', 0, ['UserTask']],
    ['{ user U }', 0, ['UserTask']],
    ['{ }', 0, []],
  ])(
    '`subprocess S %s` splits its member block from its body',
    async (tail, forms, bodyTypes) => {
      const sub = await statementAt<SubProcess>(
        `process p { subprocess S ${tail} }`,
      );
      expect(sub.forms).toHaveLength(forms);
      expect(sub.body.statements.map((s) => s.$type)).toEqual(bodyTypes);
    },
  );
});

describe("Parsing - an external task's extras", () => {
  // Neither word of `error <Code> when <condition>` is reserved, so a
  // misspelt `when` parses for the validator to report.
  test.each<Row>([
    [
      'an external task takes a priority, property lines and error mappings among its members',
      `process p { error E service V(topic: "t", taskPriority: 42) { property k = "v" error E when externalTask.errorMessage == "declined" property j = "w" } }`,
      'Process(name="p", decls=[CodeDecl(kind="error", name="E")], body=[ServiceTask(name="V", items=[Setting(key="topic", value=LiteralString(value="t")), Setting(key="taskPriority", value=LiteralInt(value="42"))], params=[IoParameter(direction="property", name="k", value=LiteralString(value="v")), IoParameter(direction="property", name="j", value=LiteralString(value="w"))], errorMappings=[ErrorMapping(trigger="error", code=->E, when="when", condition=Equality(left=VarRef(ref=->externalTask, accessors=[Accessor(prop="errorMessage")]), op="==", right=LiteralString(value="declined")))])])',
    ],
    [
      'a bare condition ends where the next member starts',
      `process p { service V(topic: "t") { error E when ready property k = "v" } }`,
      'Process(name="p", body=[ServiceTask(name="V", items=[Setting(key="topic", value=LiteralString(value="t"))], errorMappings=[ErrorMapping(trigger="error", code=->E, when="when", condition=VarRef(ref=->ready))], params=[IoParameter(direction="property", name="k", value=LiteralString(value="v"))])])',
    ],
    [
      'a mapping with a word other than `when` parses, so the validator can name the word',
      `process p { service V(topic: "t") { error E wenn "\${x}" } }`,
      'Process(name="p", body=[ServiceTask(name="V", items=[Setting(key="topic", value=LiteralString(value="t"))], errorMappings=[ErrorMapping(trigger="error", code=->E, when="wenn", condition=RawExpr(raw="${x}"))])])',
    ],
  ])('%s', async (_title, source, expected) => {
    await expectProcess(source, expected);
  });
});

describe('Parsing - task kinds, service bindings and fenced scripts', () => {
  const KINDS = [
    ['step', 'GenericTask'],
    ['send', 'SendTask'],
    ['receive', 'ReceiveTask'],
    ['decide', 'BusinessRuleTask'],
  ] as const;

  test.each<BodyRow>([
    ...KINDS.map(([keyword, type]): Row => [
      `\`${keyword}\` after \`start S\` opens its own statement rather than filling the start's trigger slot`,
      `process p { start S ${keyword} X user U end E }`,
      `[StartEvent(name="S"), ${type}(name="X"), UserTask(name="U"), EndEvent(name="E")]`,
    ]),
    [
      'fenced scripts are captured verbatim alongside other binding shapes',
      `process p {
  service ship(topic: "shipping")
    script total ${FENCE}js
x = 1
${FENCE}
    service Auto(class: com.acme.X)
  user Review(assignee: "\${bean.pick()}")
  script total ${FENCE}js
y = 2
${FENCE}
    script guard ${FENCE}js
if (a) { }
${FENCE}
}`,
      [
        'ServiceTask(name="ship", items=[Setting(key="topic", value=LiteralString(value="shipping"))])',
        'ScriptTask(name="total", body="```js\\nx = 1\\n```")',
        'ServiceTask(name="Auto", items=[Setting(key="class", value=VarRef(ref=->com, accessors=[Accessor(prop="acme"), Accessor(prop="X")]))]), UserTask(name="Review", items=[Setting(key="assignee", value=RawExpr(raw="${bean.pick()}"))]), ScriptTask(name="total", body="```js\\ny = 2\\n```")',
        'ScriptTask(name="guard", body="```js\\nif (a) { }\\n```")',
      ],
    ],
  ])('%s', async (_title, source, expected) => {
    await expectBody(source, expected);
  });
});

describe('Parsing - repeat clause', () => {
  test.each<BodyRow>([
    [
      'a repeat clause parses its element, collection, count, and condition correctly',
      `process p {
  user U for each line in lines
  user U for each in lines
  user U for 3
  user U for 2 each line in lines
  user U for each line in lines sequentially
  user U for each line in lines until (nrOfCompletedInstances >= 2)
  user U for each line in "\${order.lines}" sequentially until (done) (label: "Label", assignee: "demo")
  start S user U for each line in lines end E
}`,
      [
        'UserTask(name="U", element="line", collection=VarRef(ref=->lines))',
        'UserTask(name="U", collection=VarRef(ref=->lines))',
        'UserTask(name="U", cardinality=LiteralInt(value="3"))',
        'UserTask(name="U", cardinality=LiteralInt(value="2"), element="line", collection=VarRef(ref=->lines))',
        'UserTask(name="U", element="line", collection=VarRef(ref=->lines), sequential=true)',
        'UserTask(name="U", element="line", collection=VarRef(ref=->lines), completion=Relational(left=VarRef(ref=->nrOfCompletedInstances), op=">=", right=LiteralInt(value="2")))',
        'UserTask(name="U", element="line", collection=RawExpr(raw="${order.lines}"), sequential=true, completion=VarRef(ref=->done), items=[Setting(key="label", value=LiteralString(value="Label")), Setting(key="assignee", value=LiteralString(value="demo"))])',
        'StartEvent(name="S"), UserTask(name="U", element="line", collection=VarRef(ref=->lines)), EndEvent(name="E")',
      ],
    ],
  ])('%s', async (_title, source, expected) => {
    await expectBody(source, expected);
  });

  // `script` and `subprocess` are followed by a brace-opened body, the only
  // shape a lookahead ambiguity could surface in.
  const SET = '(asyncBefore: true)';

  const REPEATABLE: Array<
    [keyword: string, type: string, program: (clause: string) => string]
  > = [
    ['user', 'UserTask', (c) => `process p { user U ${c} ${SET} }`],
    ['service', 'ServiceTask', (c) => `process p { service V ${c} ${SET} }`],
    [
      'script',
      'ScriptTask',
      (c) => `process p { script T ${c} ${SET} ${FENCE}js\nwork()\n${FENCE} }`,
    ],
    ['step', 'GenericTask', (c) => `process p { step T ${c} ${SET} }`],
    ['send', 'SendTask', (c) => `process p { send N ${c} ${SET} }`],
    ['receive', 'ReceiveTask', (c) => `process p { receive R ${c} ${SET} }`],
    ['decide', 'BusinessRuleTask', (c) => `process p { decide D ${c} ${SET} }`],
    [
      'subprocess',
      'SubProcess',
      (c) => `process p { subprocess S ${c} ${SET} { user U } }`,
    ],
    ['call', 'CallActivity', (c) => `process p { call C ${c} ${SET} }`],
  ];

  test.each(REPEATABLE)(
    '`%s` carries every part of the clause',
    async (_keyword, type, program) => {
      const task = await statementAt<Repeatable>(
        program('for 2 each line in lines sequentially until (done)'),
      );
      expect(task.$type).toBe(type);
      expect((task.cardinality as LiteralInt).value).toBe('2');
      expect(task.element).toBe('line');
      expect((task.collection as VarRef).ref.$refText).toBe('lines');
      expect(task.sequential).toBe(true);
      expect((task.completion as VarRef).ref.$refText).toBe('done');
      expect(settingsOf(task.items).map((a) => a.key)).toEqual(['asyncBefore']);
    },
  );
});

const reservedWordAsName = (word: string) =>
  `'${word}' is a reserved word and cannot be a plain name here\n` +
  `help: to use '${word}' as the name, write it in backticks as '\`${word}\`'`;

const reservedWord = (word: string) =>
  `'${word}' is a reserved word and cannot be a plain name here\n` +
  `help: to refer to a variable named '${word}', write the quoted raw expression "\${${word}}"`;

const STEP_KEYWORDS =
  "every step starts with a keyword such as 'start', 'user', 'service', 'if', 'on', 'throw', or 'emit'";
const STEP_KEYWORD_NOTE = `note: ${STEP_KEYWORDS}`;

const notAStepKeyword = (word: string) =>
  `'${word}' is neither a known declaration nor a step keyword\n` +
  "note: a declaration starting with a plain word is 'error' or 'escalation' followed by the name it declares, and " +
  STEP_KEYWORDS;

const stepKeywordOnly = (word: string) =>
  `'${word}' is not a step keyword\n${STEP_KEYWORD_NOTE}`;

const notATypeWord = (word: string) =>
  `'${word}' is not a word this position takes\n` +
  "help: write 'string', 'number', 'boolean', 'date', 'json', or 'any'";

const UNCLOSED_BLOCK =
  "expected '}' before the end of the file\nnote: a block is still open";

const LISTENER_BLOCK_MESSAGE =
  'a listener takes its binding in the parens\n' +
  'note: the block after a listener holds parameters only\n' +
  "help: write it as 'on <event>(class: ...)'";

const REPEAT_CLAUSE_GUIDANCE =
  "a repeat clause ('for ...') follows a statement that does not take one\n" +
  'note: a repeat clause attaches to the step that repeats\n' +
  'help: move the clause onto the step that should repeat';

const VAR_PLACEMENT_GUIDANCE =
  "a variable declaration ('var ...') comes after the first step\n" +
  'note: declarations come before the first step of the process\n' +
  'help: move it above the first statement';

describe('Parsing - handler names, repetition elements, stop and routes', () => {
  test.each<BodyRow>([
    [
      'a handler takes a name between its trigger and payload, and a boundary attaches by that name',
      `start S
on error ErrorHandler(CODE) { }
on ErrorHandler: error { }
on error { }
on error \`Rollback Handler\` { }
on Review: timer("PT1H") { }
on message Paid("Paid") { }`,
      [
        'StartEvent(name="S")',
        'OnHandler(trigger="error", name="ErrorHandler", items=[ParenValue(value=VarRef(ref=->CODE))], body=Block)',
        'OnHandler(host=->ErrorHandler, trigger="error", body=Block)',
        'OnHandler(trigger="error", body=Block)',
        'OnHandler(trigger="error", name="Rollback Handler", body=Block)',
        'OnHandler(host=->Review, trigger="timer", items=[ParenValue(value=LiteralString(value="PT1H"))], body=Block)',
        'OnHandler(trigger="message", name="Paid", items=[ParenValue(value=LiteralString(value="Paid"))], body=Block)',
      ],
    ],
    [
      'a repetition element is a name, so a keyword or a template can be written in backticks',
      `user A for each \`user\` in users
user B for 3 each \`\${x}\` in xs
user C for each in xs`,
      [
        'UserTask(name="A", element="user", collection=VarRef(ref=->users))',
        'UserTask(name="B", cardinality=LiteralInt(value="3"), element="${x}", collection=VarRef(ref=->xs))',
        'UserTask(name="C", collection=VarRef(ref=->xs))',
      ],
    ],
    [
      'stop is a statement that takes no name, in a block and in a branch',
      `user A
stop
parallel { { service S(class: "a.B") stop } { user B } }`,
      [
        'UserTask(name="A")',
        'StopStatement',
        'ParallelStatement(branches=[ParallelBranch(body=Block(statements=[ServiceTask(name="S", items=[Setting(key="class", value=LiteralString(value="a.B"))]), StopStatement])), ParallelBranch(body=Block(statements=[UserTask(name="B")]))])',
      ],
    ],
    [
      'an activity takes routes after its settings, its member block, its script and its body, and parses as before without them',
      `service Check(class: "a.B") then { if (x) { } }
user A { input a = 1 } then { if (a) { } else { } }
script Sc \`\`\`js\n1\n\`\`\` then { { } }
subprocess Sp { user Inner } then { if (y) { } { } }
call C(process: "p") then { if (z) { } }
user Plain
end E`,
      [
        'ServiceTask(name="Check", items=[Setting(key="class", value=LiteralString(value="a.B"))], routes=StepRoutes(word="then", branches=[ParallelBranch(condition=VarRef(ref=->x), body=Block)]))',
        'UserTask(name="A", params=[IoParameter(direction="input", name="a", value=LiteralInt(value="1"))], routes=StepRoutes(word="then", branches=[ParallelBranch(condition=VarRef(ref=->a), body=Block), ParallelBranch(otherwise=true, body=Block)]))',
        'ScriptTask(name="Sc", body="```js\\n1\\n```", routes=StepRoutes(word="then", branches=[ParallelBranch(body=Block)]))',
        'SubProcess(name="Sp", body=Block(statements=[UserTask(name="Inner")]), routes=StepRoutes(word="then", branches=[ParallelBranch(condition=VarRef(ref=->y), body=Block), ParallelBranch(body=Block)]))',
        'CallActivity(name="C", items=[Setting(key="process", value=LiteralString(value="p"))], routes=StepRoutes(word="then", branches=[ParallelBranch(condition=VarRef(ref=->z), body=Block)]))',
        'UserTask(name="Plain")',
        'EndEvent(name="E")',
      ],
    ],
  ])('%s', async (_title, source, expected) => {
    await expectBody(`process p {\n${source}\n}`, expected);
  });

  test('a step with `then` and no branch block is a parse error at the end of the line', async () => {
    expect(await syntaxDiagnostics('process p { user A then }')).toEqual([
      "expected '{' after 'then'",
    ]);
  });
});

describe('Parsing - sources the parser rejects', () => {
  test.each<readonly [string, string, readonly string[]]>([
    [
      'parallel requires at least two branches',
      `process p { parallel { { user A } } }`,
      [
        "expected 'if', '{', or 'else' after '}'",
        "unexpected '}' outside any process",
      ],
    ],
    [
      'an empty first branch directly after a parallel listener is read as its parameter block',
      `process p { parallel { on start(class: "a.S") {} { user B } } }`,
      [
        "expected 'if', '{', or 'else' after '}'",
        "unexpected '}' outside any process",
      ],
    ],
    // The `else if` row blames `if`: with the parens breaking the `else if`
    // shape, the lookahead settles on `else` taking a block or `fail`.
    [
      'an else if head takes no settings: the if head governs the whole chain',
      `process p { if (a) { user A } else if (b) (asyncBefore: true) { user B } }`,
      ["expected '{' or 'fail' after 'else'"],
    ],
    [
      "a keyword after 'else' other than 'if' is no name to fix",
      `process p { var a: boolean if (a) { user A } else user B }`,
      ["expected '{' or 'fail' after 'else'"],
    ],
    [
      'a parallel branch head takes no settings: the parallel head governs the fork and the join',
      `process p { parallel { if (a) (asyncBefore: true) { user A } { user B } } }`,
      ["expected '{' after ')'"],
    ],
    [
      'a race requires at least two branches',
      `process p { await { message("M") { user U } } }`,
      ["expected a name after '}'", "unexpected '}' outside any process"],
    ],
    [
      'a process listener takes start or end alone: any other word opens a handler, which needs a body',
      `process p { on take(class: "a.Taken") start S }`,
      [
        "expected '{' after ')'",
        "expected '}' before the end of the file\nnote: a block is still open",
      ],
    ],
    [
      '`attempt` is reserved: it does not name a step',
      `process p { user attempt }`,
      [reservedWordAsName('attempt'), "expected a name after 'attempt'"],
    ],
    [
      '`attempt` is reserved: it does not name a variable',
      `process p { var attempt: string }`,
      [reservedWordAsName('attempt'), "expected a name after 'attempt'"],
    ],
    [
      '`await` is reserved: it does not name a variable',
      `process p { var await: string }`,
      [
        reservedWordAsName('await'),
        "expected a name, '(', or '{' after 'await'",
      ],
    ],
    [
      'a colon with no trigger after it is rejected',
      `process p { user Pack on Pack: { } }`,
      ["expected a name after ':'"],
    ],
    ...(['in', 'out', 'local', 'alongside'] as const).map(
      (word) =>
        [
          `\`${word}\` is rejected as a bare identifier in expression position`,
          `process p { if (${word} > 2) { user A } }`,
          [reservedWord(word)],
        ] as const,
    ),
    [
      // The call's member block takes the braces of the `if` body.
      '`call` is rejected as a bare identifier in expression position',
      `process p { if (call > 2) { user A } }`,
      [
        reservedWord('call'),
        "expected a name after 'call'",
        "expected '}' after '{'",
        "unexpected '}' outside any process",
      ],
    ],
    ...(['on', 'throw', 'emit'] as const).map(
      (word) =>
        [
          `\`${word}\` is rejected as a bare identifier in expression position`,
          `process p { if (${word} > 2) { user A } }`,
          [
            reservedWord(word),
            `expected a name after '${word}'`,
            "unexpected '}' outside any process",
          ],
        ] as const,
    ),
    [
      'a trailing comma in a list is rejected',
      `process p { service S { input a = [1, ] } }`,
      ["expected a value after ','"],
    ],
    [
      'a lone word in a block is no member, and no setting either',
      `process p { user U { assignee } }`,
      [
        "'assignee' does not open a block member\n" +
          'note: a block holds parameters, fields, mappings, listeners and forms',
        "unexpected '}' outside any process",
      ],
    ],
    [
      'a trailing comma in a map is rejected',
      `process p { service S { input a = { k: 1, } } }`,
      ["expected a name or a quoted string after ','"],
    ],
    [
      'an operator with no right operand expects a value after it',
      `process p { if (c && ) { user A } }`,
      ["expected a value after '&&'"],
    ],
    [
      'a step keyword with no name expects a name after the keyword',
      `process p { user }`,
      ["expected a name after 'user'"],
    ],
    [
      'a stray token after the last process is outside any process',
      `process p { user A } }`,
      ["unexpected '}' outside any process"],
    ],
    [
      'text that opens no process is outside any process',
      `garbage`,
      ["unexpected 'garbage' outside any process"],
    ],
    [
      'an unclosed brace says a block is still open',
      `process p { user A`,
      [UNCLOSED_BLOCK],
    ],
    [
      'a character the language has no token for is named',
      `process p { user A @ }`,
      ["unexpected character '@'"],
    ],
    [
      'a mistyped statement keyword gets the declaration-or-step guidance',
      `process p { usr }`,
      [notAStepKeyword('usr')],
    ],
    [
      'a mistyped statement keyword after the first step gets the step guidance',
      `process p {\n  user B\n  usr A\n}`,
      [stepKeywordOnly('usr')],
    ],
    [
      'a mistyped step keyword with a name in a braced block names the missing = and the step guidance',
      `process p { if (a) { user B usr A } }`,
      [
        "expected '=' after 'A'\n" +
          "note: inside a block, two plain words start a parameter such as 'input name = value', and " +
          STEP_KEYWORDS,
      ],
    ],
    [
      'a mistyped step keyword alone in a braced block gets the step guidance',
      `process p { parallel { { user B usr } { user C } } }`,
      [stepKeywordOnly('usr')],
    ],
    [
      'a parameter direction missing its name expects a name, since the word is not a mistyped step',
      `process p { if (a) { user B input } }`,
      ["expected a name after 'input'"],
    ],
    [
      'a missing ) names the token it stopped at',
      `process p { if (a { user A } }`,
      ["expected ')' before '{'\nnote: a '(' is still open"],
    ],
    [
      'a missing ) at the end of the file says so',
      `process p { user A (asyncBefore: true`,
      ["expected ')' before the end of the file\nnote: a '(' is still open"],
    ],
    [
      'a declaration kind followed by text blames the name slot, not the kind word',
      `process p { error "PF" }`,
      ["expected a name after 'error'"],
    ],
    [
      'a var declaration after the first step gets placement guidance',
      `process p {
  start Begin
  var amount: number
}`,
      [VAR_PLACEMENT_GUIDANCE],
    ],
    [
      "a boundary handler on 'end' is a reserved trigger, not a misplaced listener",
      `process p {\n  start S\n  on S: end { }\n  end E\n}`,
      [reservedWord('end'), "expected a name after 'end'"],
    ],
    ...(
      [
        ['a start', `start S for each line in lines`],
        ['an end', `end E for 3`],
        ['a goto', `start S goto S for 3`],
        ['a throw', `throw error(E) for 3`],
      ] as const
    ).map(
      ([where, statement]) =>
        [
          `a repeat clause on ${where} says where the clause belongs instead of naming a brace`,
          `process p {\n  var lines: json\n  ${statement}\n}`,
          [REPEAT_CLAUSE_GUIDANCE],
        ] as const,
    ),
    [
      'a start event takes no repeat clause',
      `process p { start S for each line in lines user U end E }`,
      [REPEAT_CLAUSE_GUIDANCE],
    ],
    [
      'a reserved word in the type slot of a var declaration names the types it takes',
      'process p {\n  var amount: while\n  start S\n}',
      [notATypeWord('while'), "expected '(' after 'while'"],
    ],
    [
      'a reserved word in the type slot of a form field gets the reserved-word guidance',
      'process p {\n  start S\n  user U { form { amount: while } }\n}',
      [
        reservedWord('while'),
        "expected '(' after 'while'",
        "unexpected '}' outside any process",
      ],
    ],
    [
      'an ordinary word in the type slot gets the same guidance',
      'process p {\n  var amount: text\n  start S\n}',
      [notATypeWord('text'), reservedWordAsName('start')],
    ],
    [
      'a quoted string in the type slot is named as unexpected',
      'process p {\n  var amount: "text"\n  start S\n}',
      [`unexpected '"text"' after ':'`],
    ],
  ])('%s', async (_title, source, expected) => {
    expect(await parseErrors(source)).toEqual(expected);
  });
});

type LabelCarrier = readonly [
  keyword: string,
  head: string,
  tail: string,
  refusal: string,
];

const closeAfter = (name: string) => `expected '}' after '${name}'`;

const LABEL_CARRIERS: readonly LabelCarrier[] = [
  ['process', 'process p', '{ start S }', "expected '{' after 'p'"],
  ['start', 'process p { start S', '}', closeAfter('S')],
  ['end', 'process p { end E', '}', closeAfter('E')],
  ['user', 'process p { user X', '}', closeAfter('X')],
  ['service', 'process p { service X', '}', closeAfter('X')],
  ['step', 'process p { step X', '}', closeAfter('X')],
  ['send', 'process p { send X', '}', closeAfter('X')],
  ['receive', 'process p { receive X', '}', closeAfter('X')],
  ['decide', 'process p { decide X', '}', closeAfter('X')],
  [
    'script',
    'process p { script X',
    `${FENCE}js\nwork()\n${FENCE} }`,
    "expected a fenced script after 'X'",
  ],
  [
    'subprocess',
    'process p { subprocess S',
    '{ user U } }',
    "expected '{' after 'S'",
  ],
  ['call', 'process p { call C', '}', closeAfter('C')],
];

describe('Parsing - a slot has one spelling', () => {
  test.each<
    readonly [
      title: string,
      refused: string,
      taken: string,
      refusal: readonly string[],
    ]
  >([
    ...LABEL_CARRIERS.map(
      ([keyword, head, tail, refusal]) =>
        [
          `a \`${keyword}\` label is a setting, not a string after the name`,
          `${head} "L" ${tail}`,
          `${head}(label: "L") ${tail}`,
          [refusal],
        ] as const,
    ),
    [
      'an element setting is written in the parens, not in the block',
      `process p { user U { assignee = "demo" } }`,
      `process p { user U(assignee: "demo") }`,
      [
        "'assignee' does not open a block member\n" +
          'note: a block holds parameters, fields, mappings, listeners and forms\n' +
          "help: write a setting in the parens, as '(assignee: ...)'",
        "unexpected '}' outside any process",
      ],
    ],
    [
      'a call setting is written in the parens, not in the block',
      `process p { call C { process = "q" } }`,
      `process p { call C(process: "q") }`,
      ["expected '}' after '{'", "expected a name after 'process'"],
    ],
    [
      'a listener binding is written in the parens, not in a block of its own',
      `process p { user U { on create { class = "com.acme.L" } } }`,
      `process p { user U { on create(class: "com.acme.L") } }`,
      [LISTENER_BLOCK_MESSAGE],
    ],
    [
      'a listener binding in a block is reported once however deep the listener sits',
      `process p { subprocess S { user U { on create(class: "a") { class = "x" } } } user V }`,
      `process p { subprocess S { user U { on create(class: "a") } } user V }`,
      [LISTENER_BLOCK_MESSAGE],
    ],
    [
      'a listener binding after a timer is written in the parens, not in a block',
      `process p { user U { on timeout after "PT1H" { class = "x" } } }`,
      `process p { user U { on timeout after "PT1H" (class: "x") } }`,
      [LISTENER_BLOCK_MESSAGE],
    ],
    [
      'a listener binding behind a comment is still the listener slip',
      `process p { user U { on create /* audit */ { class = "x" } } }`,
      `process p { user U { on create /* audit */ (class: "x") } }`,
      [LISTENER_BLOCK_MESSAGE],
    ],
    [
      'a process label is a setting on the head, not a header declaration',
      `process p { label = "L" start S }`,
      `process p(label: "L") { start S }`,
      [notAStepKeyword('label')],
    ],
    [
      'a process setting is written on the head, not as a header declaration',
      `process p { versionTag = "1.4" start S }`,
      `process p(versionTag: "1.4") { start S }`,
      [notAStepKeyword('versionTag')],
    ],
    [
      "an error's message rides its declaration, not a declaration of its own",
      `process p { error "PF" message "Payment failed" start S }`,
      `process p { error PF(message: "Payment failed") start S }`,
      ["expected a name after 'error'", notAStepKeyword('message')],
    ],
    [
      'a start names its message in the parens',
      `process p { start S message "M" }`,
      `process p { start S message("M") }`,
      ["expected '}' after 'message'"],
    ],
    [
      'a start times its timer in the parens',
      `process p { start S timer after "PT1H" }`,
      `process p { start S timer("PT1H") }`,
      [stepKeywordOnly('after')],
    ],
    [
      'an end carries whatever it names in the parens',
      `process p { end E terminate "X" }`,
      `process p { end E terminate("X") }`,
      ["expected '}' after 'terminate'"],
    ],
    [
      'a handler names its code in the parens',
      `process p { on error "X" { user A } }`,
      `process p { on error("X") { user A } }`,
      ["expected '{' after 'error'"],
    ],
    [
      'a handler times its timer in the parens',
      `process p { on timer after "PT1H" { user A } }`,
      `process p { on timer("PT1H") { user A } }`,
      ["expected '{' after 'after'"],
    ],
    [
      'a handler marks itself non-interrupting with a flag in the parens',
      `process p { on signal("S") alongside { user A } }`,
      `process p { on signal("S", alongside) { user A } }`,
      ["expected '{' after ')'"],
    ],
    [
      'a throw names its code in the parens',
      `process p { throw error "C" }`,
      `process p { throw error("C") }`,
      ["expected '}' after 'error'"],
    ],
    [
      'an emit names its code in the parens',
      `process p { emit signal "S" }`,
      `process p { emit signal("S") }`,
      ["expected '}' after 'signal'"],
    ],
    [
      'an awaited event names its message in the parens',
      `process p { await message "M" }`,
      `process p { await message("M") }`,
      ["expected '}' after 'message'"],
    ],
    [
      'an awaited event times its timer in the parens',
      `process p { await timer after "PT1H" }`,
      `process p { await timer("PT1H") }`,
      ["expected '}' after 'after'"],
    ],
    [
      'a race branch heads on the same parens a plain await does',
      `process p { await { message "M" { user A } timer after "PT1H" { user B } } }`,
      `process p { await { message("M") { user A } timer("PT1H") { user B } } }`,
      [
        "expected '{' after 'message'",
        "expected '{' after 'timer'",
        stepKeywordOnly('after'),
      ],
    ],
  ])('%s', async (_title, refused, taken, refusal) => {
    expect(await syntaxDiagnostics(refused)).toEqual(refusal);
    expect(await syntaxDiagnostics(taken)).toEqual([]);
  });

  test.each<readonly [title: string, source: string, refusal: string[]]>([
    [
      'a brace opening a member block twice',
      `process p { user U { { input x = 1 } } }`,
      ["expected '}' after '{'", "unexpected '}' outside any process"],
    ],
    [
      'a brace after a parameter',
      `process p { user U { input x = 1 {} } }`,
      ["expected '}' after '1'", "unexpected '}' outside any process"],
    ],
    [
      'a brace after a form',
      `process p { subprocess S { form { f: string } { input x = 1 } } { user A } }`,
      ["expected '}' after '}'", "unexpected '{' outside any process"],
    ],
    [
      'a brace after a listener that took its own parameter block',
      `process p { user U { on create(class: "a") { input x = 1 } { input y = 2 } } }`,
      ["expected '}' after '{'", "unexpected '}' outside any process"],
    ],
  ])(
    'a stray brace that follows no listener head is no listener slip: %s',
    async (_title, source, refusal) => {
      expect(await syntaxDiagnostics(source)).toEqual(refusal);
    },
  );
});

describe('Parsing - the member block of an event', () => {
  // Operaton refuses to deploy an end event with an output parameter, and
  // `throw` writes an end event.
  test('each event kind takes the parameter directions Operaton accepts, and only a throw or emit takes mappings', async () => {
    const [process] = (
      await parseModel(`process p {
  start S
  emit signal("Ping")
  await message("Pong")
  await { message("Left") { user L } timer("PT1H") { user R } }
  throw escalation(LATE)
  end E
}`)
    ).processes;
    const [start, emit, wait, race, thrown, end] = process!.body;
    expect(
      [start, emit, wait, (race as RaceStatement).branches[0], thrown, end].map(
        (node) => {
          const rule = attributeBlockRuleOf(node!)!;
          return [node!.$type, parameterDirectionsFor(rule), rule.mappings];
        },
      ),
    ).toEqual([
      ['StartEvent', [], false],
      [
        'EmitStatement',
        ['input', 'output', 'field', 'request', 'response'],
        true,
      ],
      ['IntermediateCatchEvent', ['input', 'output'], false],
      ['RaceBranch', ['input', 'output'], false],
      ['ThrowStatement', ['input', 'field', 'request', 'response'], true],
      ['EndEvent', ['input'], false],
    ]);
  });

  // The validator places a mapping by the owner and its trigger; the parser
  // takes one in every member block.
  test.each<
    readonly [
      title: string,
      statement: string,
      mappings: readonly (readonly [
        direction: string,
        local: boolean,
        all: boolean,
        target: string | undefined,
        source: string | undefined,
      ])[],
      params: readonly string[],
      listeners: number,
    ]
  >([
    [
      'an emitted signal holds mappings beside a parameter and a listener',
      'emit signal("S") { in b = a  in local *  input x = 1  on start(class: "a.L") }',
      [
        ['in', false, false, 'b', 'a'],
        ['in', true, true, undefined, undefined],
      ],
      ['x'],
      1,
    ],
    [
      'a thrown signal holds mappings beside its payload settings',
      'throw signal("S", async: true, businessKey: "k") { in b = order.total  out c  in * }',
      [
        ['in', false, false, 'b', 'order.total'],
        ['out', false, false, 'c', undefined],
        ['in', false, true, undefined, undefined],
      ],
      [],
      0,
    ],
    [
      'an emitted message holds a mapping beside a field',
      'emit message("M", class: "a.B") { out r = s  field f = "x" }',
      [['out', false, false, 'r', 's']],
      ['f'],
      0,
    ],
    [
      'a user task holds a mapping beside a parameter',
      'user T { in a  output y = 1 }',
      [['in', false, false, 'a', undefined]],
      ['y'],
      0,
    ],
  ])('%s', async (_title, statement, mappings, params, listeners) => {
    const owner = await statementAt<{
      mappings: VariableMapping[];
      params: { name: string }[];
      listeners: unknown[];
    }>(`process p { ${statement} }`);
    expect(
      owner.mappings.map((mapping) => [
        mapping.direction,
        mapping.local,
        mapping.all,
        mapping.target,
        mapping.source?.$cstNode?.text,
      ]),
    ).toEqual(mappings);
    expect(owner.params.map((param) => param.name)).toEqual(params);
    expect(owner.listeners).toHaveLength(listeners);
  });
});

describe('Parsing - a script loaded from a file', () => {
  /** Every node carrying a script, as the three properties a loaded script fills. */
  async function scriptSources(source: string) {
    const model = await parseModel(source);
    return AstUtils.streamAst(model)
      .filter(
        (node) =>
          ['ScriptTask', 'Listener', 'ScriptLiteral'].includes(node.$type) &&
          'body' in node &&
          node.body !== undefined,
      )
      .map((node) => {
        const { $type, body, from, resource } = node as unknown as Record<
          string,
          unknown
        >;
        return { $type, body, from, resource };
      })
      .toArray();
  }

  const LOADED = `${FENCE}groovy${FENCE}`;
  const loaded = (
    $type: string,
    resource: string,
    body = LOADED,
  ): Record<string, unknown> => ({ $type, body, from: 'from', resource });

  test.each<
    readonly [
      title: string,
      source: string,
      expected: Record<string, unknown>[],
    ]
  >([
    [
      'a script task',
      `process p { script Quote(resultVariable: "price") ${LOADED} from "classpath://scripts/quote.groovy" }`,
      [loaded('ScriptTask', 'classpath://scripts/quote.groovy')],
    ],
    [
      'a script task with a member block before the fence',
      `process p { script Quote { input total = 1 } ${LOADED} from "deployment://quote.groovy" user U }`,
      [loaded('ScriptTask', 'deployment://quote.groovy')],
    ],
    [
      'an execution listener',
      `process p { user U { on start ${LOADED} from "deployment://audit.groovy" } }`,
      [loaded('Listener', 'deployment://audit.groovy')],
    ],
    [
      'a timeout listener, its timer clause first',
      `process p { user U { on timeout after "PT8H" ${LOADED} from "x" } }`,
      [loaded('Listener', 'x')],
    ],
    [
      'a task listener followed by a parameter line',
      `process p { user U {
  on create ${LOADED} from "scripts/assign.groovy"
  input x = 1
} }`,
      [loaded('Listener', 'scripts/assign.groovy')],
    ],
    [
      'an input value whose path is a raw template',
      `process p { user U { input total = ${FENCE}python${FENCE} from "\${scriptPath}" } }`,
      [loaded('ScriptLiteral', '${scriptPath}', `${FENCE}python${FENCE}`)],
    ],
    [
      'an output value',
      `process p { user U { output total = ${LOADED} from "deployment://total.groovy" } }`,
      [loaded('ScriptLiteral', 'deployment://total.groovy')],
    ],
    [
      'a list item beside a loaded and an inline one',
      `process p { user U { input xs = [${LOADED} from "a.groovy", ${FENCE}groovy 1${FENCE}] } }`,
      [
        loaded('ScriptLiteral', 'a.groovy'),
        {
          $type: 'ScriptLiteral',
          body: `${FENCE}groovy 1${FENCE}`,
          from: undefined,
          resource: undefined,
        },
      ],
    ],
    [
      'a map value',
      `process p { user U { input m = { k: ${LOADED} from "#{p}" } } }`,
      [loaded('ScriptLiteral', '#{p}')],
    ],
    [
      'a connector request value',
      `process p { service S(connector: "http-connector") { request url = ${LOADED} from "classpath://url.groovy" } }`,
      [loaded('ScriptLiteral', 'classpath://url.groovy')],
    ],
    [
      'an inline fence followed by a parameter line stays fence plus parameter',
      `process p { user U {
  on start ${FENCE}groovy x = 1${FENCE}
  input x = 1
} }`,
      [
        {
          $type: 'Listener',
          body: `${FENCE}groovy x = 1${FENCE}`,
          from: undefined,
          resource: undefined,
        },
      ],
    ],
  ])('%s parses its fence, word and path', async (_title, source, expected) => {
    expect(await scriptSources(source)).toEqual(expected);
  });

  test('the clause adds no reserved word', async () => {
    expect([...reservedWordsOf(services.BpmnScript.Grammar)].sort()).toEqual([
      'alongside',
      'any',
      'attempt',
      'await',
      'boolean',
      'call',
      'date',
      'decide',
      'do',
      'each',
      'else',
      'emit',
      'end',
      'false',
      'for',
      'form',
      'goto',
      'if',
      'in',
      'json',
      'local',
      'null',
      'number',
      'on',
      'out',
      'parallel',
      'process',
      'receive',
      'script',
      'send',
      'sequentially',
      'service',
      'start',
      'step',
      'stop',
      'string',
      'subprocess',
      'then',
      'throw',
      'true',
      'until',
      'user',
      'var',
      'while',
    ]);
  });

  test.each<
    readonly [
      title: string,
      format: string,
      path: string,
      scheme: string | undefined,
      dynamic: boolean,
    ]
  >([
    [
      'a plain path has no scheme',
      'groovy',
      'scripts/a.groovy',
      undefined,
      false,
    ],
    ['a classpath path', 'groovy', 'classpath://a.groovy', 'classpath', false],
    [
      'a deployment path',
      'groovy',
      'deployment://a.groovy',
      'deployment',
      false,
    ],
    [
      'the scheme keeps its case',
      'groovy',
      'Deployment://a.groovy',
      'Deployment',
      false,
    ],
    ['an unknown scheme', 'groovy', 'http://host/a.groovy', 'http', false],
    [
      'a dollar template in groovy is dynamic',
      'groovy',
      '${p}',
      undefined,
      true,
    ],
    ['a hash template in python is dynamic', 'python', '#{p}', undefined, true],
    [
      'a template in juel, any case, is a file name',
      'JUEL',
      '${p}',
      undefined,
      false,
    ],
    [
      'a template after a leading space is dynamic',
      'groovy',
      ' ${p}',
      undefined,
      true,
    ],
  ])('%s', (_title, format, path, scheme, dynamic) => {
    expect([
      scriptResourceScheme(path),
      isDynamicScriptPath(format, path),
    ]).toEqual([scheme, dynamic]);
  });
});

const SCRIPT_HERE =
  'a script cannot stand here\n' +
  "note: only a flow condition, 'condition(...)' and a parameter value take a script in place of an expression";

describe('Parsing - a condition is an expression or a fenced script', () => {
  type Locate = (process: Model['processes'][number]) => unknown;
  const first = (process: Model['processes'][number]) => process.body[0] as any;
  const positions: readonly [string, (c: string) => string, Locate][] = [
    ['if', (c) => `if (${c}) { user A }`, (p) => first(p).condition],
    [
      'else if',
      (c) => `if (a) { user A } else if (${c}) { user B }`,
      (p) => first(p).elseIfs[0].condition,
    ],
    ['while', (c) => `while (${c}) { user A }`, (p) => first(p).condition],
    [
      'do ... while',
      (c) => `do { user A } while (${c})`,
      (p) => first(p).condition,
    ],
    [
      'a parallel branch',
      (c) => `parallel { if (${c}) { user A } { user B } }`,
      (p) => first(p).branches[0].condition,
    ],
    [
      'await condition(...)',
      (c) => `await condition W(${c})`,
      (p) => conditionPayloadOf(first(p).items),
    ],
  ];
  const forms: readonly [string, string, Record<string, unknown>][] = [
    ['an expression', 'a > 1', { $type: 'Relational' }],
    [
      'a single-line fence',
      `${FENCE}groovy a > 1${FENCE}`,
      { $type: 'ScriptLiteral', body: `${FENCE}groovy a > 1${FENCE}` },
    ],
    [
      'a multi-line fence',
      `${FENCE}groovy\nimport x.Y\nY.ok()\n${FENCE}`,
      {
        $type: 'ScriptLiteral',
        body: `${FENCE}groovy\nimport x.Y\nY.ok()\n${FENCE}`,
      },
    ],
    [
      'a loaded fence',
      `${FENCE}javascript${FENCE} from "classpath://d.js"`,
      {
        $type: 'ScriptLiteral',
        body: `${FENCE}javascript${FENCE}`,
        from: 'from',
        resource: 'classpath://d.js',
      },
    ],
  ];

  test.each(
    positions.flatMap(([where, wrap, locate]) =>
      forms.map(
        ([form, condition, expected]) =>
          [
            `${where} holds ${form}`,
            wrap(condition),
            locate,
            expected,
          ] as const,
      ),
    ),
  )('%s', async (_title, statement, locate, expected) => {
    const model = await parseModel(`process p { var a: any ${statement} }`);
    const node = locate(model.processes[0]!) as Record<string, unknown>;
    const { $type, body, from, resource } = node;
    expect(
      Object.fromEntries(
        Object.entries({ $type, body, from, resource }).filter(
          ([, v]) => v !== undefined,
        ),
      ),
    ).toEqual(expected);
  });

  test.each<BodyRow>([
    [
      'a fenced condition keeps its documentation as the one condition item',
      `process p { if (${FENCE}groovy a${FENCE}, conditionDocumentation: "d") { } }`,
      `[IfStatement(condition=ScriptLiteral(body="${FENCE}groovy a${FENCE}"), conditionItems=[Setting(key="conditionDocumentation", value=LiteralString(value="d"))], then=Block)]`,
    ],
    [
      'a fence parses in any settings parens, for the validator to refuse',
      `process p { user T(${FENCE}groovy x${FENCE}) }`,
      `[UserTask(name="T", items=[ScriptLiteral(body="${FENCE}groovy x${FENCE}")])]`,
    ],
    [
      'an expression payload stays a plain value',
      'process p { await condition W(1 > 0) }',
      '[IntermediateCatchEvent(trigger="condition", name="W", items=[ParenValue(value=Relational(left=LiteralInt(value="1"), op=">", right=LiteralInt(value="0")))])]',
    ],
  ])('%s', async (_title, source, expected) => {
    await expectBody(source, expected);
  });

  test.each<readonly [string, string, readonly string[]]>([
    [
      'a completion condition',
      `process p { user T for 3 until (${FENCE}groovy x${FENCE}) }`,
      [`32: ${FENCE}groovy x${FENCE}: ${SCRIPT_HERE}`],
    ],
    [
      'an error mapping',
      `process p { service S(class: "a.B") { error E when ${FENCE}groovy x${FENCE} } }`,
      [`51: ${FENCE}groovy x${FENCE}: ${SCRIPT_HERE}`],
    ],
  ])(
    'a fenced script is a parse error in %s',
    async (_title, source, expected) => {
      const { parserErrors } = (await parse(source)).parseResult;
      expect(
        parserErrors.map(
          (e) => `${e.token.startOffset}: ${e.token.image}: ${e.message}`,
        ),
      ).toEqual(expected);
    },
  );
});
