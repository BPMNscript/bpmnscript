import { describe, it, expect } from 'vitest';

import {
  endsTheFlow,
  irToDsl as printDsl,
  UNSTRUCTURED_MARKER,
} from '../src/ir-to-dsl.js';
import { astToIr } from '../src/ast-to-ir.js';
import { xmlToIr } from '../src/xml-to-ir.js';
import { isGateway } from '../src/ir/types.js';
import { bpmnDoc } from './helpers/bpmn-doc.js';
import { ir, parse, validate } from './helpers/parse.js';
import { AstUtils } from 'langium';
import {
  isScriptLiteral,
  NO_HISTORY_TIME_TO_LIVE_MESSAGE,
  HISTORY_TIME_TO_LIVE,
} from '@bpmn-script/language';
import { irToXml } from '../src/ir-to-xml.js';
import { byId, only, onlyProcess } from './helpers/ir-query.js';
import {
  around,
  boundaryEvent,
  builtinBinding,
  callActivity,
  chained,
  chainedSub,
  classBinding,
  conditionDef,
  delegateBinding,
  edge,
  errorDef,
  escalationDef,
  eventHandler,
  exprBinding,
  externalBinding,
  flowChain,
  gateway,
  ioParam,
  linkDef,
  listValue,
  mapEntry,
  mapValue,
  messageDef,
  minimalProcess,
  processIr,
  scriptTask,
  scriptValue,
  serviceTask,
  signalDef,
  textValue,
  timerDef,
  triggeredSub,
  typedEvent,
} from './helpers/ir-fixtures.js';
import type { PrintWarning } from '../src/ir-to-dsl.js';
import type {
  BpmnProcess,
  ConditionValue,
  ConnectorBinding,
  ExecutionListener,
  FieldInjection,
  FlowContainer,
  FlowElement,
  FormField,
  FormProperty,
  JobSettings,
  LoopCharacteristics,
  Repeatable,
  SequenceFlow,
  ServiceTask,
  StartEvent,
  Task,
  UserTask,
  EndEvent,
  CatchEventDefinition,
  EventDefinition,
  ExclusiveGateway,
  ServiceTaskBinding,
  VersionBinding,
} from '../src/ir/types.js';

const start = (id: string): StartEvent => ({ kind: 'startEvent', id });
const user = (id: string): UserTask => ({ kind: 'userTask', id });
const task = (id: string): Task => ({ kind: 'task', id });
const end = (id: string): EndEvent => ({ kind: 'endEvent', id });
const chain = (...ids: string[]): SequenceFlow[] =>
  ids.slice(1).map((target, i) => edge(ids[i]!, target));

const irToDsl = (process: BpmnProcess): string => printDsl([process]).source;

// Round trips compare up to the ids the compiler mints.
const SYNTH_GATEWAY = /^Gateway_.*_(split|join|fork|loop)$/;
const SYNTH_START = /^StartEvent_/;
const SYNTH_END = /^EndEvent_/;

function normId(id: string): string {
  if (SYNTH_GATEWAY.test(id)) return '<GW>';
  if (SYNTH_START.test(id)) return '<START>';
  if (SYNTH_END.test(id)) return '<END>';
  return id;
}

function elemKey(kind: string, id: string): string {
  return `${kind}:${normId(id)}`;
}

function edgeKey(f: SequenceFlow): string {
  const cond = f.conditionExpression ? `[${f.conditionExpression}]` : '';
  return `${normId(f.sourceRef)}->${normId(f.targetRef)}${cond}`;
}

function elementMultiset(ir: BpmnProcess): string[] {
  return ir.flowElements.map((e) => elemKey(e.kind, e.id)).sort();
}

function edgeMultiset(ir: BpmnProcess): string[] {
  return ir.sequenceFlows.map(edgeKey).sort();
}

async function reDesugar(dsl: string): Promise<BpmnProcess> {
  const doc = await parse(dsl);
  const errors = doc.parseResult.parserErrors;
  expect(
    errors,
    `Parser errors in generated DSL:\n${dsl}\n--\n${errors
      .map((e) => e.message)
      .join('\n')}`,
  ).toHaveLength(0);
  return onlyProcess(astToIr(doc.parseResult.value));
}

// Errors the model itself draws; a fixture feeding one names it.
const MODEL_REFUSAL = {
  mintedId: 'is the id generated for the implicit',
  orphanStep: 'this step can never run',
  deadElse: "this 'else' branch can never run",
} as const;

// Re-parsing alone accepts a statement a printed jump cut off.
async function printed(
  ir: BpmnProcess,
  ...refused: (keyof typeof MODEL_REFUSAL)[]
): Promise<string> {
  const dsl = irToDsl(ir);
  await reDesugar(dsl);
  const allowed = refused.map((key) => MODEL_REFUSAL[key]);
  const errors = (await validate(dsl)).diagnostics
    .filter((d) => d.severity === 1)
    .map((d) => (typeof d.message === 'string' ? d.message : d.message.value))
    .filter((message) => !allowed.some((text) => message.includes(text)));
  expect(errors, `Validation errors in generated DSL:\n${dsl}`).toEqual([]);
  return dsl;
}

// `var` lines come from the model, so a dropped condition is checked on the body.
const bodyOf = (source: string): string =>
  source
    .split('\n')
    .filter((line) => !line.startsWith('  var '))
    .join('\n');

async function expectIdempotent(
  ir: BpmnProcess,
  ...refused: (keyof typeof MODEL_REFUSAL)[]
): Promise<string> {
  const dsl = await printed(ir, ...refused);
  const ir2 = await reDesugar(dsl);
  expect(elementMultiset(ir2)).toEqual(elementMultiset(ir));
  expect(edgeMultiset(ir2)).toEqual(edgeMultiset(ir));
  return dsl;
}

// Degrading to jumps re-mints gateways, so a print keeps real-node reachability.
function realReachability(ir: BpmnProcess): Set<string> {
  const real = new Set(
    ir.flowElements.filter((e) => !isGateway(e)).map((e) => e.id),
  );
  const adj = new Map<string, string[]>();
  for (const f of ir.sequenceFlows) {
    (adj.get(f.sourceRef) ?? adj.set(f.sourceRef, []).get(f.sourceRef)!).push(
      f.targetRef,
    );
  }
  const pairs = new Set<string>();
  for (const s of real) {
    const stack = [...(adj.get(s) ?? [])];
    const seen = new Set<string>();
    while (stack.length > 0) {
      const n = stack.pop()!;
      if (seen.has(n)) continue;
      seen.add(n);
      if (real.has(n)) pairs.add(`${s}->${n}`);
      else for (const m of adj.get(n) ?? []) stack.push(m);
    }
  }
  return pairs;
}

describe('irToDsl: goto degradation', () => {
  it('prints crossing splits no join closes with a goto, losing no real-node connection', async () => {
    // `G2` re-enters `A`, which `G1` also targets, so no join post-dominates either.
    const ir = minimalProcess(
      [
        start('S'),
        gateway('G1', 'd1'),
        user('A'),
        user('B'),
        gateway('G2', 'd2'),
        end('E'),
      ],
      [
        edge('S', 'G1'),
        edge('G1', 'A', { condition: '${p}' }),
        edge('G1', 'B', { id: 'd1' }),
        edge('A', 'E'),
        edge('B', 'G2'),
        edge('G2', 'A', { condition: '${q}' }),
        edge('G2', 'E', { id: 'd2' }),
      ],
    );
    const dsl = await printed(ir);
    expect(dsl).toMatch(/\bgoto\s+\w/);
    expect(realReachability(await reDesugar(dsl))).toEqual(
      realReachability(ir),
    );
  });
});

// Operaton refuses mail without `to` and shell without `command`, so `printed` catches a dropped field.
describe('irToDsl: mail and shell task bindings', () => {
  const MAIL_FIELDS: FieldInjection[] = [
    { name: 'to', value: 'ops@example.com' },
    { name: 'text', value: '${incident.body}' },
  ];
  const SHELL_FIELDS: FieldInjection[] = [
    { name: 'command', value: 'echo' },
    { name: 'arg1', value: 'hello' },
  ];

  it.each([
    [
      'a mail binding on a service task',
      {
        kind: 'serviceTask',
        id: 'Notify',
        binding: builtinBinding('mail', MAIL_FIELDS),
      },
      'service Notify(type: "mail") {\n' +
        '    field to = "ops@example.com"\n' +
        '    field text = "${incident.body}"\n' +
        '  }',
    ],
    [
      'a shell binding on a decide task',
      {
        kind: 'serviceTask',
        id: 'Run',
        element: 'businessRule',
        binding: builtinBinding('shell', SHELL_FIELDS),
      },
      'decide Run(type: "shell") {\n' +
        '    field command = "echo"\n' +
        '    field arg1 = "hello"\n' +
        '  }',
    ],
  ] as const satisfies ReadonlyArray<readonly [string, ServiceTask, string]>)(
    '%s prints its type and fields and reads back as the same binding',
    async (_title, el, block) => {
      const dsl = await printed(around(el));
      expect(dsl).toContain(block);
      const back = (await reDesugar(dsl)).flowElements.find(
        (e) => e.id === el.id,
      )!;
      expect(back.kind === 'serviceTask' && back.binding).toEqual(el.binding);
    },
  );
});

describe('irToDsl: an external task prints its priority, properties and mappings only with something to print', () => {
  it.each<[string, ServiceTaskBinding, string]>([
    [
      'a topic alone prints no parens beyond it',
      { kind: 'external', topic: 't' },
      'service V(topic: "t")',
    ],
    [
      'an integer taskPriority prints bare, as jobPriority does',
      { kind: 'external', topic: 't', taskPriority: '42' },
      'service V(topic: "t", taskPriority: 42)',
    ],
    [
      'an expression taskPriority prints quoted so it re-lexes as raw EL',
      {
        kind: 'external',
        topic: 't',
        taskPriority: '${amount > 1000 ? 90 : 10}',
      },
      'service V(topic: "t", taskPriority: "${amount > 1000 ? 90 : 10}")',
    ],
    [
      'a taskPriority opening with #{ prints as written',
      { kind: 'external', topic: 't', taskPriority: '#{x}' },
      'service V(topic: "t", taskPriority: "#{x}")',
    ],
    [
      'an empty property value prints as "" and lowers back to the empty string, which both engine readers store',
      { kind: 'external', topic: 't', properties: [{ key: 'k', value: '' }] },
      'service V(topic: "t") {\n    property k = ""\n  }',
    ],
    [
      'properties then mappings print after the fields, a declared code by its name and an undeclared one under a synthesized header',
      {
        kind: 'external',
        topic: 't',
        properties: [
          { key: 'amount', value: '100' },
          { key: 'currency', value: 'EUR' },
        ],
        errorMappings: [
          {
            errorCode: 'DECLINED',
            condition: '${externalTask.errorMessage == "declined"}',
          },
          { errorCode: 'TIMEOUT', condition: '${externalTask.retries == 0}' },
        ],
      },
      'service V(topic: "t") {\n' +
        '    property amount = "100"\n' +
        '    property currency = "EUR"\n' +
        '    error PaymentDeclined when externalTask.errorMessage == "declined"\n' +
        '    error TIMEOUT when externalTask.retries == 0\n' +
        '  }',
    ],
    [
      'a mapping body with no opener prints as a quoted literal that compiles back verbatim',
      {
        kind: 'external',
        topic: 't',
        errorMappings: [
          { errorCode: 'DECLINED', condition: 'true' },
          { errorCode: 'TIMEOUT', condition: '{a < 4}' },
          { errorCode: 'EMPTY', condition: '' },
        ],
      },
      'service V(topic: "t") {\n' +
        '    error PaymentDeclined when "true"\n' +
        '    error TIMEOUT when "{a < 4}"\n' +
        '    error EMPTY when ""\n' +
        '  }',
    ],
  ])('%s', async (_title, binding, expected) => {
    const dsl = await printed({
      ...around(serviceTask('V', binding)),
      errorDecls: [{ name: 'PaymentDeclined', code: 'DECLINED' }],
    });
    expect(dsl).toContain(expected);
    const back = byId(await reDesugar(dsl), 'V');
    expect(back.kind === 'serviceTask' && back.binding).toEqual(binding);
  });
});

describe('irToDsl: connector bindings', () => {
  const connector = (
    connectorId: string,
    lists: Pick<ConnectorBinding, 'inputParameters' | 'outputParameters'> = {},
  ): ConnectorBinding => ({ kind: 'connector', connectorId, ...lists });

  it.each<[string, ServiceTask, string]>([
    [
      'an id alone prints the setting and no member block',
      serviceTask('V', connector('http-connector')),
      'service V(connector: "http-connector")',
    ],
    [
      'every request value form prints as the same form an input takes',
      serviceTask(
        'V',
        connector('http-connector', {
          inputParameters: [
            ioParam('method', textValue('GET')),
            ioParam('url', textValue('${base}/version')),
            ioParam(
              'headers',
              mapValue([mapEntry('Accept', textValue('application/json'))]),
            ),
            ioParam('ids', listValue([textValue('a'), textValue('${b}')])),
            ioParam('payload', scriptValue('groovy', 'out = 1')),
          ],
        }),
      ),
      'service V(connector: "http-connector") {\n' +
        '    request method = "GET"\n' +
        '    request url = "${base}/version"\n' +
        '    request headers = { "Accept": "application/json" }\n' +
        '    request ids = ["a", "${b}"]\n' +
        '    request payload = ```groovy\nout = 1```\n' +
        '  }',
    ],
    [
      "request then response lines print before the step's own input and output",
      {
        ...serviceTask(
          'V',
          connector('http-connector', {
            inputParameters: [ioParam('url', textValue('${base}/version'))],
            outputParameters: [
              ioParam('status', textValue('${statusCode}')),
              ioParam('body', scriptValue('javascript', 'response')),
            ],
          }),
        ),
        inputParameters: [ioParam('base', textValue('http://localhost'))],
        outputParameters: [ioParam('reachable', textValue('${status == 200}'))],
      },
      'service V(connector: "http-connector") {\n' +
        '    request url = "${base}/version"\n' +
        '    response status = "${statusCode}"\n' +
        '    response body = ```javascript\nresponse```\n' +
        '    input base = "http://localhost"\n' +
        '    output reachable = "${status == 200}"\n' +
        '  }',
    ],
    [
      'a send step and a request name that is a keyword',
      {
        ...serviceTask(
          'V',
          connector('mail-send', {
            inputParameters: [ioParam('in', textValue('ops@example.com'))],
          }),
        ),
        element: 'send',
      },
      'send V(connector: "mail-send") {\n' +
        '    request `in` = "ops@example.com"\n' +
        '  }',
    ],
    [
      'a decide step with a raw-template id',
      {
        ...serviceTask('V', connector('${connectorName}')),
        element: 'businessRule',
      },
      'decide V(connector: "${connectorName}")',
    ],
  ])('%s', async (_title, el, statement) => {
    const dsl = irToDsl(around(el));
    expect(dsl).toBe(`process p {\n  start S\n  ${statement}\n  end E\n}\n`);
    expect(byId(await reDesugar(dsl), 'V')).toEqual(el);
  });

  it('a response name is a known variable and a request name is not', () => {
    const dsl = irToDsl({
      ...around(
        serviceTask(
          'V',
          connector('http-connector', {
            inputParameters: [ioParam('url', textValue('x'))],
            outputParameters: [ioParam('status', textValue('${statusCode}'))],
          }),
        ),
      ),
      sequenceFlows: [
        edge('S', 'V'),
        { ...edge('V', 'E'), conditionExpression: '${status == url}' },
      ],
    });
    expect(dsl.split('\n').filter((line) => line.includes('var '))).toEqual([
      '  var url: any',
    ]);
  });
});

describe('irToDsl: scripts loaded from a file', () => {
  const loaded = (format: string, resource: string) => ({
    ...scriptValue(format, ''),
    resource,
  });

  it.each<[title: string, el: FlowElement, statement: string]>([
    [
      'a script task prints its empty fence and path after the result variable and members',
      {
        ...scriptTask('Sc', 'groovy', ''),
        resource: 'deployment://calc.groovy',
        resultVariable: 'out',
        inputParameters: [ioParam('seed', textValue('1'))],
      },
      'script Sc(resultVariable: "out") {\n' +
        '    input seed = "1"\n' +
        '  } ```groovy``` from "deployment://calc.groovy"',
    ],
    [
      'a body beside a path prints the fence with its body, then the path',
      { ...scriptTask('Sc', 'groovy', 'x = 1\n'), resource: 'calc.groovy' },
      'script Sc ```groovy\nx = 1\n``` from "calc.groovy"',
    ],
    [
      'a dynamic path prints as the raw template it is',
      {
        ...scriptTask('Sc', 'groovy', ''),
        resource: '${dir}/calc.groovy',
      },
      'script Sc ```groovy``` from "${dir}/calc.groovy"',
    ],
    [
      'a path with a quote and a backslash prints escaped',
      { ...scriptTask('Sc', 'groovy', ''), resource: 'a"b\\c.groovy' },
      'script Sc ```groovy``` from "a\\"b\\\\c.groovy"',
    ],
    [
      'a format the alias table does not know prints as its own tag',
      { ...scriptTask('Sc', 'xquery', ''), resource: 'q.xq' },
      'script Sc ```xquery``` from "q.xq"',
    ],
    [
      'an execution listener prints the path after the event',
      {
        ...serviceTask('L', classBinding('com.example.C')),
        executionListeners: [
          { event: 'end', binding: loaded('javascript', 'classpath://bye.js') },
        ],
      },
      'service L(class: "com.example.C") {\n' +
        '    on end ```javascript``` from "classpath://bye.js"\n' +
        '  }',
    ],
    [
      'a timer task listener prints the timer clause, then the script',
      {
        ...user('L'),
        taskListeners: [
          {
            event: 'timeout',
            binding: loaded('groovy', 'late.groovy'),
            timer: timerDef('duration', 'PT1H'),
          },
        ],
      },
      'user L {\n' +
        '    on timeout after "PT1H" ```groovy``` from "late.groovy"\n' +
        '  }',
    ],
    [
      'an input, an output, a list item and a map value print the path in place of the fence',
      {
        ...scriptTask('Sc', 'javascript', 'x;\n'),
        inputParameters: [ioParam('a', loaded('groovy', 'a.groovy'))],
        outputParameters: [
          ioParam('b', loaded('groovy', 'b.groovy')),
          ioParam(
            'c',
            listValue([loaded('groovy', 'c.groovy'), textValue('t')]),
          ),
          ioParam('d', mapValue([mapEntry('k', loaded('groovy', 'd.groovy'))])),
        ],
      },
      'script Sc {\n' +
        '    input a = ```groovy``` from "a.groovy"\n' +
        '    output b = ```groovy``` from "b.groovy"\n' +
        '    output c = [```groovy``` from "c.groovy", "t"]\n' +
        '    output d = { "k": ```groovy``` from "d.groovy" }\n' +
        '  } ```javascript\nx;\n```',
    ],
    [
      'a connector request value prints the path',
      serviceTask('V', {
        kind: 'connector',
        connectorId: 'http-connector',
        inputParameters: [
          ioParam('payload', loaded('groovy', 'deployment://p.groovy')),
        ],
      }),
      'service V(connector: "http-connector") {\n' +
        '    request payload = ```groovy``` from "deployment://p.groovy"\n' +
        '  }',
    ],
    [
      'a script without a path prints as before',
      {
        ...scriptTask('Sc', 'groovy', 'x = 1\n'),
        inputParameters: [ioParam('a', scriptValue('groovy', 'a\n'))],
      },
      'script Sc {\n' +
        '    input a = ```groovy\na\n```\n' +
        '  } ```groovy\nx = 1\n```',
    ],
  ])('%s', async (_title, el, statement) => {
    const dsl = irToDsl(around(el));
    expect(dsl).toBe(`process p {\n  start S\n  ${statement}\n  end E\n}\n`);
    expect(byId(await reDesugar(dsl), el.id)).toEqual(el);
  });
});

describe('irToDsl: task kinds', () => {
  const source = (statement: string): string =>
    `process p {\n  start S\n  ${statement}\n  end E\n}\n`;

  it.each([
    [
      'a plain task prints as a step statement',
      task('Draft'),
      'step Draft',
      'step Draft(label: "Draft it")',
    ],
    [
      'a receive task names its message in the parens',
      { kind: 'receiveTask', id: 'Wait', messageName: 'OrderPaid' },
      'receive Wait(message: "OrderPaid")',
      'receive Wait(label: "Draft it", message: "OrderPaid")',
    ],
    [
      'a receive task with no message name prints as a bare statement',
      { kind: 'receiveTask', id: 'Wait' },
      'receive Wait',
      'receive Wait(label: "Draft it")',
    ],
    [
      'a send element prints under the send keyword',
      {
        kind: 'serviceTask',
        id: 'Notify',
        element: 'send',
        binding: classBinding('com.example.Notify'),
      },
      'send Notify(class: "com.example.Notify")',
      'send Notify(label: "Draft it", class: "com.example.Notify")',
    ],
    [
      'a businessRule element prints under the decide keyword',
      {
        kind: 'serviceTask',
        id: 'Rate',
        element: 'businessRule',
        binding: { kind: 'decision', decisionRef: 'riskRating' },
      },
      'decide Rate(decision: "riskRating")',
      'decide Rate(label: "Draft it", decision: "riskRating")',
    ],
  ] as const)('%s', async (_title, node, nameless, labeled) => {
    expect(await printed(around(node))).toBe(source(nameless));
    expect(await printed(around({ ...node, name: 'Draft it' }))).toBe(
      source(labeled),
    );
  });

  it('prints a decision binding decision, version pin, mapping, result variable', async () => {
    const rate = around({
      kind: 'serviceTask',
      id: 'Rate',
      element: 'businessRule',
      binding: {
        kind: 'decision',
        decisionRef: 'riskRating',
        binding: { kind: 'latest' },
        mapDecisionResult: 'singleEntry',
      },
      resultVariable: 'risk',
    });
    expect(await printed(rate)).toContain(
      'decide Rate(decision: "riskRating", binding: latest, ' +
        'mapDecisionResult: singleEntry, resultVariable: "risk")',
    );
  });
});

describe('irToDsl: call activity', () => {
  it('prints every setting, every mapping form and each version binding, calls falling through in chain order', async () => {
    const call = (id: string, binding?: VersionBinding): FlowElement => ({
      ...callActivity(id, 'p'),
      ...(binding ? { binding } : {}),
    });
    const dsl = await printed(
      chained([
        start('S'),
        {
          kind: 'callActivity',
          id: 'CallSub',
          name: 'Call sub',
          calledElement: 'sub-process',
          binding: { kind: 'deployment' },
          businessKey: '${execution.processBusinessKey}',
          inMappings: [
            { kind: 'all' },
            { kind: 'variable', source: 'amount', target: 'amount' },
            { kind: 'variable', source: 'x', target: 'y' },
            {
              kind: 'expression',
              sourceExpression: '${total * 2}',
              target: 'doubled',
              local: true,
            },
          ],
          outMappings: [
            { kind: 'variable', source: 'result', target: 'outcome' },
            {
              kind: 'expression',
              sourceExpression: '${status}',
              target: 'final',
            },
            { kind: 'all', local: true },
          ],
        },
        call('Plain'),
        call('Latest', { kind: 'latest' }),
        call('Pinned', { kind: 'version', version: '3' }),
        call('Dynamic', { kind: 'version', version: '${v}' }),
        end('E'),
      ]),
    );
    expect(dsl).toBe(
      'process proc(historyTimeToLive: none) {\n' +
        '  var x: any\n' +
        '  start S\n' +
        '  call CallSub(label: "Call sub", process: "sub-process", ' +
        'binding: deployment, businessKey: "${execution.processBusinessKey}") {\n' +
        '    in *\n' +
        '    in amount\n' +
        '    in y = x\n' +
        '    in local doubled = "${total * 2}"\n' +
        '    out outcome = result\n' +
        '    out final = "${status}"\n' +
        '    out local *\n' +
        '  }\n' +
        '  call Plain(process: "p")\n' +
        '  call Latest(process: "p", binding: latest)\n' +
        '  call Pinned(process: "p", version: 3)\n' +
        '  call Dynamic(process: "p", version: "${v}")\n' +
        '  end E\n' +
        '}\n',
    );
  });
});

describe('irToDsl: event layer', () => {
  it('declares every code in the header and raises each one by name', async () => {
    const ir = await reDesugar(
      [
        'process p {',
        '  error OUT_OF_STOCK(message: "Out of stock")',
        '  error OrderFailed(code: "order.failed")',
        '  escalation MANUAL_REVIEW',
        '  user Pack',
        '  throw error(OrderFailed)',
        '  on Pack: error(OUT_OF_STOCK, code: c) { user Restock }',
        '  on Pack: error { user Escalate }',
        '}',
      ].join('\n'),
    );

    expect(await printed(ir)).toBe(
      `process p {
  error OrderFailed(code: "order.failed")
  error OUT_OF_STOCK(message: "Out of stock")
  escalation MANUAL_REVIEW
  user Pack
  throw error(OrderFailed)
  on Pack: error(OUT_OF_STOCK, code: c) {
    user Restock
  }
  on Pack: error {
    user Escalate
  }
}
`,
    );
  });

  it('prints the implementation a thrown or emitted message carries', async () => {
    const thrown = minimalProcess(
      [
        start('S'),
        {
          ...typedEvent('endEvent', 'Sent', messageDef('Ack')),
          binding: classBinding('com.example.Send'),
        },
      ],
      [edge('S', 'Sent', { id: 'F' })],
    );
    expect(await printed(thrown)).toContain(
      'throw message Sent("Ack", class: "com.example.Send")',
    );

    const emitted = around({
      ...typedEvent('intermediateThrowEvent', 'Ping', messageDef('Ack')),
      binding: externalBinding('send-ack'),
    });
    expect(await printed(emitted)).toContain(
      'emit message Ping("Ack", topic: "send-ack")',
    );
  });
});

// The statement opening on `line` (0-based), through its closing brace.
function statementAt(dsl: string, line: number): string {
  const lines = dsl.split('\n');
  const end = lines[line]!.endsWith('{') ? lines.indexOf('  }', line) : line;
  return lines.slice(line, end + 1).join('\n') + '\n';
}

const thrownEnd = (el: EndEvent): BpmnProcess =>
  minimalProcess([start('S'), el], [edge('S', el.id, { id: 'F' })]);

describe('irToDsl: a thrown signal carries its payload in the call step forms', () => {
  const payload: Extract<EventDefinition, { kind: 'signal' }> = {
    ...signalDef('S'),
    async: true,
    businessKey: '${bk}',
    inMappings: [
      { kind: 'all', local: true },
      { kind: 'variable', source: 'amount', target: 'amount' },
      { kind: 'variable', source: 'a', target: 'b' },
      {
        kind: 'expression',
        sourceExpression: '${total * 2}',
        target: 'doubled',
      },
    ],
  };

  it.each<[string, BpmnProcess, string, string[]]>([
    [
      'an emitted signal prints async and the business key after its name, then one line per mapping kind',
      around(typedEvent('intermediateThrowEvent', 'Notify', payload)),
      '  emit signal Notify("S", async: true, businessKey: "${bk}") {\n' +
        '    in local *\n' +
        '    in amount\n' +
        '    in b = a\n' +
        '    in doubled = "${total * 2}"\n' +
        '  }\n',
      ['a'],
    ],
    [
      'a thrown signal end prints the same payload with its job settings after it',
      thrownEnd({
        ...typedEvent('endEvent', 'Done', payload),
        asyncBefore: true,
      }),
      '  throw signal Done("S", async: true, businessKey: "${bk}", asyncBefore: true) {\n' +
        '    in local *\n' +
        '    in amount\n' +
        '    in b = a\n' +
        '    in doubled = "${total * 2}"\n' +
        '  }\n',
      ['a'],
    ],
    [
      'a business key alone stays in the parens and opens no block',
      around(
        typedEvent('intermediateThrowEvent', 'Notify', {
          ...signalDef('S'),
          businessKey: '${bk}',
        }),
      ),
      '  emit signal Notify("S", businessKey: "${bk}")\n',
      [],
    ],
  ])('%s', async (_title, process, statement, declared) => {
    const dsl = await printed(process);
    // The `var` lines, then `start S`, then the statement.
    expect(statementAt(dsl, declared.length + 2)).toBe(statement);
    expect(dsl.split('\n').filter((line) => line.startsWith('  var '))).toEqual(
      declared.map((name) => `  var ${name}: any`),
    );
  });
});

describe('irToDsl: a field prints in the slot it was injected from', () => {
  const service = (field: FieldInjection): BpmnProcess =>
    around({
      kind: 'serviceTask',
      id: 'T',
      binding: { ...classBinding('com.example.D'), fields: [field] },
    });
  const binding = {
    ...classBinding('com.example.Send'),
    fields: [{ name: 'channel', value: 'mail' }],
  };

  it.each<[string, BpmnProcess, string, ...(keyof typeof MODEL_REFUSAL)[]]>([
    [
      'a literal holding an opener prints escaped, so it compiles back as text',
      service({ name: 'f', value: '${x}', literal: true }),
      '  service T(class: "com.example.D") {\n' +
        '    field f = "\\${x}"\n' +
        '  }\n',
    ],
    [
      'an evaluated field prints its opener raw',
      service({ name: 'f', value: '${x}' }),
      '  service T(class: "com.example.D") {\n' +
        '    field f = "${x}"\n' +
        '  }\n',
    ],
    [
      'plain text prints as written',
      service({ name: 'f', value: 'hello' }),
      '  service T(class: "com.example.D") {\n' +
        '    field f = "hello"\n' +
        '  }\n',
    ],
    [
      'a field on a thrown message end prints as a member of the throw, ahead of its parameters as on a step',
      thrownEnd({
        ...typedEvent('endEvent', 'Sent', messageDef('Ack')),
        binding,
        inputParameters: [ioParam('to', textValue('ops'))],
      }),
      '  throw message Sent("Ack", class: "com.example.Send") {\n' +
        '    field channel = "mail"\n' +
        '    input to = "ops"\n' +
        '  }\n',
    ],
    [
      'a field on an emitted message prints as a member of the emit, ahead of its parameters as on a step',
      around({
        ...typedEvent('intermediateThrowEvent', 'Sent', messageDef('Ack')),
        binding,
        inputParameters: [ioParam('to', textValue('ops'))],
      }),
      '  emit message Sent("Ack", class: "com.example.Send") {\n' +
        '    field channel = "mail"\n' +
        '    input to = "ops"\n' +
        '  }\n',
    ],
  ])('%s', async (_title, process, statement, ...refused) => {
    expect(statementAt(await printed(process, ...refused), 2)).toBe(statement);
  });
});

describe('irToDsl: blocks that can be given up', () => {
  const book = (element?: 'transaction'): FlowElement => ({
    ...chainedSub('Book', [user('Charge')]),
    name: 'Book and pay',
    asyncBefore: true,
    loop: { collection: 'lines', elementVariable: 'line' },
    ...(element === undefined ? {} : { element }),
  });

  it('prints the handler that catches the block being given up', async () => {
    const ir = minimalProcess(
      [
        start('St'),
        book('transaction'),
        end('En'),
        boundaryEvent('Boundary_Book_cancel', 'Book', { kind: 'cancel' }),
        end('Escaped'),
      ],
      [
        edge('St', 'Book', { id: 'f0' }),
        edge('Book', 'En', { id: 'f1' }),
        edge('Boundary_Book_cancel', 'Escaped', { id: 'f2' }),
      ],
    );
    const dsl = await printed(ir);
    expect(dsl).toContain('  on Book: cancel {\n');
    expect(dsl).toContain('    end Escaped\n');
  });
});

describe('irToDsl: link pairs and named catches', () => {
  it('prints a link pair as a chain-ending emit link and a named await link opening the next chain', async () => {
    const ir = minimalProcess(
      [
        start('S'),
        task('A'),
        typedEvent('intermediateThrowEvent', 'ToRetry', linkDef('Retry')),
        {
          ...typedEvent('intermediateCatchEvent', 'AtRetry', linkDef('Retry')),
          asyncBefore: true,
        },
        task('B'),
        end('E'),
      ],
      [...chain('S', 'A', 'ToRetry'), ...chain('AtRetry', 'B', 'E')],
    );
    expect(await expectIdempotent(ir)).toBe(
      'process p {\n' +
        '  start S\n' +
        '  step A\n' +
        '  emit link ToRetry("Retry")\n' +
        '  await link AtRetry("Retry", asyncBefore: true)\n' +
        '  step B\n' +
        '  end E\n' +
        '}\n',
    );
  });

  it('of several throws of one link name, none takes the catch along, so no throw strands behind the process end', async () => {
    const ir = await reDesugar(
      'process p { var c: any var x: any  start S  if (c) { if (x) { emit link("L") } else { step Q  emit link("L") }  await link("L")  step B }  step Z  end Done }',
    );
    expect(await printed(ir)).toBe(
      `process p {
  var c: any
  var x: any
  start S
  if (c) {
    if (x) {
      emit link("L")
    }
    step Q
    emit link("L")
  }
  step Z
  end Done
  await link("L")
  step B
  goto Z
}
`,
    );
  });
});

describe('irToDsl: boundary events', () => {
  it('prints the handler block for a boundary event a malformed flow edge points at, once', async () => {
    const ir: BpmnProcess = minimalProcess(
      [
        start('S'),
        user('A'),
        boundaryEvent('Boundary_A_error', 'A', errorDef('X')),
        user('Fix'),
      ],
      flowChain('S', 'A', 'Boundary_A_error', 'Fix'),
    );
    expect(await printed(ir)).toBe(
      `process p {
  error X
  start S
  user A
  on A: error(X) {
    user Fix
    stop
  }
}
`,
    );
  });

  it('prints a boundary event inside the sub-process container that holds its host', async () => {
    const ir: BpmnProcess = minimalProcess(
      [
        start('S'),
        {
          kind: 'subProcess',
          id: 'Inner',
          flowElements: [
            start('IS'),
            user('Check'),
            end('IE'),
            boundaryEvent(
              'Boundary_Check_condition',
              'Check',
              conditionDef('${stale}'),
            ),
            end('Stale'),
          ],
          sequenceFlows: [
            edge('IS', 'Check', { id: 'I1' }),
            edge('Check', 'IE', { id: 'I2' }),
            edge('Boundary_Check_condition', 'Stale', { id: 'I3' }),
          ],
        },
        end('E'),
      ],
      flowChain('S', 'Inner', 'E'),
    );
    expect(await printed(ir)).toContain('    on Check: condition(stale) {\n');
  });
});

describe('irToDsl: per-step compensation', () => {
  const compensation = { kind: 'compensation' } as const;
  const handlerBoundary = (host: string, handler: string) => ({
    ...boundaryEvent(`Boundary_${host}_compensation`, host, compensation),
    compensationHandler: handler,
  });
  // The printed script must parse without errors and validate.
  const printedClean = async (ir: BpmnProcess): Promise<string> => {
    const { source: dsl, warnings } = printDsl([ir]);
    expect(warnings).toEqual([]);
    const doc = await parse(dsl);
    expect(doc.parseResult.parserErrors, dsl).toEqual([]);
    const errors = (await validate(dsl)).diagnostics
      .filter((d) => d.severity === 1)
      .map((d) =>
        typeof d.message === 'string' ? d.message : d.message.value,
      );
    expect(errors, dsl).toEqual([]);
    return dsl;
  };
  const sub = (id: string, elements: FlowElement[]) => chainedSub(id, elements);

  it.each([
    [
      'a process-level step prints its undo step inside the block',
      minimalProcess(
        [
          start('S'),
          user('BookCar'),
          end('E'),
          handlerBoundary('BookCar', 'CancelCar'),
          user('CancelCar'),
        ],
        flowChain('S', 'BookCar', 'E'),
      ),
      `process p {
  start S
  user BookCar
  end E
  on BookCar: compensation {
    user CancelCar
  }
}
`,
    ],
    [
      'two hosts each print only their own undo step, in boundary order',
      minimalProcess(
        [
          start('S'),
          user('BookCar'),
          user('BookHotel'),
          end('E'),
          handlerBoundary('BookCar', 'CancelCar'),
          handlerBoundary('BookHotel', 'CancelHotel'),
          user('CancelHotel'),
          user('CancelCar'),
        ],
        flowChain('S', 'BookCar', 'BookHotel', 'E'),
      ),
      `process p {
  start S
  user BookCar
  user BookHotel
  end E
  on BookCar: compensation {
    user CancelCar
  }
  on BookHotel: compensation {
    user CancelHotel
  }
}
`,
    ],
    [
      'an undo subprocess keeps its own host-less compensation',
      minimalProcess(
        [
          start('S'),
          user('BookCar'),
          end('E'),
          handlerBoundary('BookCar', 'Undo'),
          {
            ...sub('Undo', [start('US'), user('Refund'), end('UE')]),
            flowElements: [
              start('US'),
              user('Refund'),
              end('UE'),
              eventHandler('Rollback', 'RS', compensation),
            ],
          },
        ],
        flowChain('S', 'BookCar', 'E'),
      ),
      `process p {
  start S
  user BookCar
  end E
  on BookCar: compensation {
    subprocess Undo {
      start US
      user Refund
      end UE
      on compensation {
        start RS
        user Rollback_Work
        end Rollback_End
      }
    }
  }
}
`,
    ],
    [
      'an undo block without a handler prints empty',
      minimalProcess(
        [
          start('S'),
          user('BookCar'),
          end('E'),
          boundaryEvent(
            'Boundary_BookCar_compensation',
            'BookCar',
            compensation,
          ),
        ],
        flowChain('S', 'BookCar', 'E'),
      ),
      `process p {
  start S
  user BookCar
  end E
  on BookCar: compensation {
  }
}
`,
    ],
    [
      'a host inside a subprocess prints its undo step in that subprocess',
      minimalProcess(
        [
          start('S'),
          {
            kind: 'subProcess',
            id: 'Trip',
            flowElements: [
              start('TS'),
              user('BookCar'),
              end('TE'),
              handlerBoundary('BookCar', 'CancelCar'),
              user('CancelCar'),
            ],
            sequenceFlows: flowChain('TS', 'BookCar', 'TE'),
          },
          end('E'),
        ],
        flowChain('S', 'Trip', 'E'),
      ),
      `process p {
  start S
  subprocess Trip {
    start TS
    user BookCar
    end TE
    on BookCar: compensation {
      user CancelCar
    }
  }
  end E
}
`,
    ],
    [
      'a repeated host prints its repetition and an undo step with settings',
      minimalProcess(
        [
          start('S'),
          { ...user('BookCar'), loop: { cardinality: '3' } },
          end('E'),
          handlerBoundary('BookCar', 'CancelCar'),
          { ...user('CancelCar'), loop: { collection: 'cars' } },
        ],
        flowChain('S', 'BookCar', 'E'),
      ),
      `process p {
  var cars: any
  start S
  user BookCar for 3
  end E
  on BookCar: compensation {
    user CancelCar for each in cars
  }
}
`,
    ],
    [
      'a container without a start prints its undo step in the block',
      minimalProcess(
        [
          user('BookCar'),
          end('E'),
          handlerBoundary('BookCar', 'CancelCar'),
          user('CancelCar'),
        ],
        flowChain('BookCar', 'E'),
      ),
      `process p {
  user BookCar
  end E
  on BookCar: compensation {
    user CancelCar
  }
}
`,
    ],
  ])('%s', async (_title, ir, expected) => {
    expect(await printedClean(ir)).toBe(expected);
  });

  it('a throw or emit with an activity reference prints its target after its name', async () => {
    const ir = minimalProcess(
      [
        start('S'),
        user('BookCar'),
        {
          kind: 'intermediateThrowEvent',
          id: 'Undo',
          eventDefinition: { ...compensation, activityRef: 'BookCar' },
        },
        {
          kind: 'endEvent',
          id: 'Fail',
          eventDefinition: { ...compensation, activityRef: 'BookCar' },
        },
      ],
      flowChain('S', 'BookCar', 'Undo', 'Fail'),
    );
    expect(await printedClean(ir)).toBe(
      `process p {
  start S
  user BookCar
  emit compensation Undo(BookCar)
  throw compensation Fail(BookCar)
}
`,
    );
  });
});

describe('irToDsl: synthesized terminal omission', () => {
  // Only the exact minted id is synthesized; `StartEvent_1` is authored.
  it("prints a modelling tool's default start and end under their own ids, label and initiator kept", async () => {
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(bpmnDoc`
    <bpmn:startEvent id="StartEvent_1" name="Order Received" operaton:initiator="who" />
    <bpmn:userTask id="Approve" />
    <bpmn:endEvent id="EndEvent_1" name="Order Filed" />
    <bpmn:sequenceFlow id="F1" sourceRef="StartEvent_1" targetRef="Approve" />
    <bpmn:sequenceFlow id="F2" sourceRef="Approve" targetRef="EndEvent_1" />`);
    expect(warnings).toEqual([]);

    const { source, warnings: printWarnings } = printDsl([ir]);
    expect(printWarnings).toEqual([]);
    expect(source).toBe(
      `process p {
  start StartEvent_1(label: "Order Received", initiator: "who")
  user Approve
  end EndEvent_1(label: "Order Filed")
}
`,
    );
    expect((await validate(source)).diagnostics).toEqual([]);
    expect((await reDesugar(source)).flowElements).toEqual(ir.flowElements);
  });

  it.each([
    [
      "the handler's minted start id, so the label is reported and the start left out",
      'StartEvent_Handler',
      [['label', 'StartEvent_Handler']],
      '  on error {\n  }\n',
    ],
    [
      "a modelling tool's start id, so the start prints with its label",
      'StartEvent_9',
      [],
      '  on error {\n    start StartEvent_9(label: "Restock Heard")\n  }\n',
    ],
  ] as const)(
    "an event handler's trigger start carries %s",
    async (_title, startId, expectedWarnings, handler) => {
      const {
        processes: [ir],
        warnings,
      } = await xmlToIr(bpmnDoc`
    <bpmn:startEvent id="S" />
    <bpmn:subProcess id="Handler" triggeredByEvent="true">
      <bpmn:startEvent id="${startId}" name="Restock Heard">
        <bpmn:errorEventDefinition />
      </bpmn:startEvent>
    </bpmn:subProcess>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />`);
      expect(warnings.map((w) => [w.category, w.elementId])).toEqual(
        expectedWarnings,
      );
      expect(await printed(ir)).toContain(handler);
    },
  );
});

describe('irToDsl: a minted start with nothing else to print', () => {
  // Red when the start is left out, so the block prints empty and the
  // validator refuses it for having no steps.
  it.each<[title: string, ir: BpmnProcess, body: string[]]>([
    [
      'a process holding only its start prints the start',
      minimalProcess([start('StartEvent_p')]),
      ['  start StartEvent_p'],
    ],
    [
      'a process whose start leads straight to a minted end prints the start',
      minimalProcess(
        [start('StartEvent_p'), end('EndEvent_p')],
        flowChain('StartEvent_p', 'EndEvent_p'),
      ),
      ['  start StartEvent_p'],
    ],
    [
      'a sub-process holding only its start prints the start',
      minimalProcess(
        [
          start('S'),
          {
            kind: 'subProcess',
            id: 'Sub',
            flowElements: [start('StartEvent_Sub')],
            sequenceFlows: [],
          },
          end('E'),
        ],
        flowChain('S', 'Sub', 'E'),
      ),
      [
        '  start S',
        '  subprocess Sub {',
        '    start StartEvent_Sub',
        '  }',
        '  end E',
      ],
    ],
  ])('%s', async (_, ir, body) => {
    const source = await printed(ir);
    expect(bodyOf(source)).toBe(['process p {', ...body, '}', ''].join('\n'));
    // A block that opens with a start mints none, so the name is free.
    expect(printDsl([ir]).warnings).toEqual([]);
  });
});

describe('irToDsl: ids the plain form cannot spell print in backticks', () => {
  const ir = processIr(
    'WFP-6-',
    [
      start('S'),
      user('Task.1'),
      user('user'),
      chainedSub('Sub.1', [start('S2'), task('Step.2'), end('E2')]),
      typedEvent('intermediateThrowEvent', 'Notify.1', signalDef('M')),
      user('Review-'),
      end('E'),
      boundaryEvent('B', 'Task.1', timerDef('duration', 'PT1H')),
    ],
    [
      ...flowChain('S', 'Task.1', 'user', 'Sub.1', 'Notify.1', 'Review-', 'E'),
      edge('B', 'Review-'),
    ],
  );

  it('prints every site in backticks, reports nothing, and the source compiles back to the same ids', async () => {
    const { source, warnings } = printDsl([ir]);
    expect(source).toBe(
      `process \`WFP-6-\` {
  start S
  user \`Task.1\`
  user \`user\`
  subprocess \`Sub.1\` {
    start S2
    step \`Step.2\`
    end E2
  }
  emit signal \`Notify.1\`("M")
  user \`Review-\`
  end E
  on \`Task.1\`: timer("PT1H") {
    goto \`Review-\`
  }
}
`,
    );
    expect(warnings).toEqual([]);
    expect((await validate(source)).diagnostics).toEqual([]);
    const rebuilt = await reDesugar(source);
    const ids = (container: FlowContainer): string[] =>
      container.flowElements.flatMap((el) => [
        el.id,
        ...('flowElements' in el ? ids(el) : []),
      ]);
    expect([rebuilt.id, ...ids(rebuilt)]).toEqual([
      'WFP-6-',
      'S',
      'Task.1',
      'user',
      'Sub.1',
      'S2',
      'Step.2',
      'E2',
      'Notify.1',
      'Review-',
      'E',
      'Boundary_Task.1_timer',
    ]);
  });
});

// The compiler never mints a plain end where the source rows put one, so they rename an authored end.
describe("irToDsl: a synthesized plain end that is not its block's tail", () => {
  const renamed = (ir: BpmnProcess, from: string, to: string): BpmnProcess => ({
    ...ir,
    flowElements: ir.flowElements.map((el) =>
      el.id === from ? { ...el, id: to } : el,
    ),
    sequenceFlows: ir.sequenceFlows.map((f) => ({
      ...f,
      sourceRef: f.sourceRef === from ? to : f.sourceRef,
      targetRef: f.targetRef === from ? to : f.targetRef,
    })),
  });

  it.each([
    [
      "a guard's throw with a single incoming flow inlines, so its tail end stays elided rather than deferred",
      'process p { error E  start S  step A  if (x) { throw error Named(E) }  step X }',
      `process p {
  error E
  var x: any
  start S
  step A
  if (x) {
    throw error Named(E)
  }
  step X
}
`,
      [],
    ],
    [
      "a plain end whose chain a second start's chain follows prints before that start, and its label rides along",
      'process p { start S  step A  end Done(label: "Order filed")  start T message("M")  step B  end Fin }',
      `process p {
  start S
  step A
  end EndEvent_p(label: "Order filed")
  start T message("M")
  step B
  end Fin
}
`,
      [['refusedStatement', 'EndEvent_p']],
    ],
    [
      'a plain end inside a branch prints at once, so the branch does not fall through',
      'process p { start S  step A  if (x) { end Done }  step X  end Fin }',
      `process p {
  var x: any
  start S
  step A
  if (x) {
    end EndEvent_p
  }
  step X
  end Fin
}
`,
      [['refusedStatement', 'EndEvent_p']],
    ],
    [
      'a link catch whose chain never reaches the plain end prints behind its throw, so that end stays the tail',
      'process p { start S  step A  if (x) { emit link T("L") }  step C  end Done  await link C2("L")  step B  end Fin }',
      `process p {
  var x: any
  start S
  step A
  if (x) {
    emit link T("L")
    await link C2("L")
    step B
    end Fin
  }
  step C
}
`,
      [],
    ],
    [
      'of three chains, the one whose own end is the synthesized tail prints last so that end stays implicit',
      // The validator refuses a second plain start, as `BpmnParse.selectInitial` does.
      minimalProcess(
        [
          start('S1'),
          task('A'),
          end('EndEvent_p'),
          typedEvent('startEvent', 'S2', messageDef('M2')),
          task('B'),
          end('E2'),
          typedEvent('startEvent', 'S3', messageDef('M3')),
          task('C'),
          end('E3'),
        ],
        [
          ...chain('S1', 'A', 'EndEvent_p'),
          ...chain('S2', 'B', 'E2'),
          ...chain('S3', 'C', 'E3'),
        ],
      ),
      `process p {
  start S2 message("M2")
  step B
  end E2
  start S3 message("M3")
  step C
  end E3
  start S1
  step A
}
`,
      [],
    ],
  ] as const)('%s', async (_title, fixture, source, reports) => {
    const ir =
      typeof fixture === 'string'
        ? renamed(await reDesugar(fixture), 'Done', 'EndEvent_p')
        : fixture;
    expect(await expectIdempotent(ir, 'mintedId')).toEqual(source);
    expectReports(printDsl([ir]).warnings, ...reports);
  });
});

// Behind an authored end the chain stays a jump, keeping the coordinate ids of its unnamed events.
describe('irToDsl: an authored chain a branch owns', () => {
  it.each([
    [
      'two branches whose chains end print them inline, and the implicit end stays unwritten',
      `process p {
  var a: any
  var b: any
  if (a) {
    user A
    throw message("Quote Received")
  } else if (b) {
    user B
    await {
      message("OrderReceived") {
        end Done
      }
      message("Quote Received") {
        user C
      }
    }
  } else {
    user D
  }
}
`,
    ],
    [
      'a guard clause whose branch runs a step into an end prints the step inside the branch',
      `process p {
  var a: any
  if (a) {
    user A
    end Stop
  }
  user B
}
`,
    ],
    [
      'a chain jumped to behind an authored end stays behind it, keeping the coordinate id of its unnamed throw',
      `process p {
  error E
  var x: any
  if (x) {
    goto X
  }
  user C
  end Done
  user X
  throw error(E)
}
`,
    ],
    [
      'a chain that runs into the implicit end is the tail and stays a jump',
      `process p {
  var a: any
  if (a) {
    goto X
  }
  user B
  end Done
  user X
}
`,
    ],
  ])('%s', async (_title, source) => {
    const ir = await reDesugar(source);
    expect(await expectIdempotent(ir)).toBe(source);
    expect(printDsl([ir]).warnings).toEqual([]);
  });
});

describe('irToDsl: routes leaving a loop beside the two it is built from', () => {
  const PRE_TEST_IR: BpmnProcess = minimalProcess(
    [
      start('S'),
      gateway('Loop'),
      user('Work'),
      user('Escalate'),
      end('E'),
      end('E2'),
    ],
    [
      edge('S', 'Loop'),
      edge('Loop', 'Work', { condition: '${more}' }),
      edge('Work', 'Loop'),
      edge('Loop', 'Escalate', { condition: '${escalate}' }),
      edge('Loop', 'E'),
      edge('Escalate', 'E2'),
    ],
  );

  const POST_TEST_IR: BpmnProcess = minimalProcess(
    [
      start('S'),
      user('Review'),
      gateway('Decide'),
      user('Escalate'),
      user('Done'),
      end('E'),
      end('E2'),
    ],
    [
      ...chain('S', 'Review', 'Decide'),
      edge('Decide', 'Review', { condition: '${rework}' }),
      edge('Decide', 'Escalate', { condition: '${escalate}' }),
      ...chain('Decide', 'Done', 'E'),
      edge('Escalate', 'E2'),
    ],
  );

  it.each([
    [
      'pre-test',
      PRE_TEST_IR,
      'Loop',
      [
        [
          'while (more) {',
          'while (more) (label: "Again?", asyncBefore: true) {\n' +
            '    on start(class: "com.acme.Loop")\n' +
            '  } {',
        ],
      ],
    ],
    [
      'post-test',
      POST_TEST_IR,
      'Decide',
      [
        ['do {', 'do {\n    on start(class: "com.acme.Loop")\n  } {'],
        [
          '} while (rework)',
          '} while (rework) (label: "Again?", asyncBefore: true)',
        ],
      ],
    ],
  ] as const)(
    'writes the loop label, settings and listeners on the %s loop once, and none on the choice its surplus route becomes',
    async (_title, plain, loopId, edits) => {
      const ir = withJobSettings(plain, {
        [loopId]: {
          name: 'Again?',
          asyncBefore: true,
          executionListeners: [listenerOn('start', 'com.acme.Loop')],
        },
      });
      const { source, warnings } = printDsl([ir]);

      expect(source).toBe(
        edits.reduce(
          (text, [plainHead, head]) => text.replace(plainHead, head),
          irToDsl(plain),
        ),
      );
      expect(warnings).toEqual([]);
      await printed(ir);
    },
  );
});

describe('irToDsl: a loop head whose exit is listed before its route into the body', () => {
  // The engine tests the exit first, which `while (c)` cannot say, so the loop
  // stays unfolded and its back edge becomes the hand-repair marker.
  const marker = `${UNSTRUCTURED_MARKER} (dropped edge into L)`;
  it.each<[title: string, exits: SequenceFlow[], body: string[]]>([
    [
      'an exit listed first keeps its place ahead of the body',
      [edge('L', 'A', { condition: '${x > 1}' })],
      [
        '  if (x > 1) {',
        '  } else if (n > 100) {',
        '    user T',
        `    ${marker}`,
        '  } else fail',
        '  user A',
        '  end EA',
      ],
    ],
    [
      'an exit listed first keeps its place with another exit after the body',
      [
        edge('L', 'A', { condition: '${x > 1}' }),
        edge('L', 'B', { condition: '${y > 1}' }),
      ],
      [
        '  if (x > 1) {',
        '    user A',
        '    end EA',
        '  } else if (n > 100) {',
        '    goto T',
        '  } else if (y > 1) {',
        '  } else fail',
        '  user B',
        '  end EB',
        '  user T',
        `  ${marker}`,
      ],
    ],
  ])('%s', async (_, exits, body) => {
    const [first, ...after] = exits;
    const exitSteps = exits.map((f) => f.targetRef);
    const ir = minimalProcess(
      [
        start('S'),
        gateway('L'),
        user('T'),
        ...exitSteps.map(user),
        ...exitSteps.map((id) => end(`E${id}`)),
      ],
      [
        edge('S', 'L'),
        first!,
        edge('L', 'T', { condition: '${n > 100}' }),
        ...after,
        edge('T', 'L'),
        ...exitSteps.map((id) => edge(id, `E${id}`)),
      ],
    );
    const { source, warnings } = printDsl([ir]);

    expect(bodyOf(source)).toBe(
      ['process p {', '  start S', ...body, '}', ''].join('\n'),
    );
    expectReports(warnings, ['droppedEdge', 'L']);
    const second = irToDsl(await reDesugar(await printed(ir)));
    const withoutMarker = bodyOf(source)
      .split('\n')
      .filter((line) => line.trim() !== marker)
      .join('\n');
    expect(bodyOf(second)).toBe(withoutMarker);
  });
});

describe('irToDsl: a loop route with no condition listed before a conditioned one', () => {
  // Operaton's exclusive split: the first route but the default, in document
  // order, with no condition or one that holds, else the default.
  const run = (ir: BpmnProcess, vars: Record<string, unknown>): string[] => {
    const holds = (c: string): boolean =>
      Boolean(
        new Function(...Object.keys(vars), `return ${c.slice(2, -1)};`)(
          ...Object.values(vars),
        ),
      );
    const trace: string[] = [];
    let at: FlowElement = only(ir, 'startEvent');
    while (at.kind !== 'endEvent' && trace.length < 4) {
      if (at.kind === 'userTask') trace.push(at.id);
      const fallback = 'defaultFlowId' in at ? at.defaultFlowId : undefined;
      const outs = ir.sequenceFlows.filter((f) => f.sourceRef === at.id);
      const next =
        outs.find(
          (f) =>
            f.id !== fallback &&
            (f.conditionExpression === undefined ||
              (typeof f.conditionExpression === 'string' &&
                holds(f.conditionExpression))),
        ) ?? outs.find((f) => f.id === fallback);
      if (next === undefined) return [...trace, 'stuck'];
      at = byId(ir, next.targetRef);
    }
    return trace;
  };
  const marker = `${UNSTRUCTURED_MARKER} (dropped edge into L)`;

  it.each<
    [
      title: string,
      elements: FlowElement[],
      flows: SequenceFlow[],
      body: string[],
      reports: [keyof typeof REPORT, string][],
      runs: Record<string, unknown>[],
    ]
  >([
    [
      'an exit listed before the back edge of a do-while drops the back edge, which never runs',
      [start('S'), user('T'), gateway('L'), end('E')],
      [...chain('S', 'T', 'L', 'E'), edge('L', 'T', { condition: '${c}' })],
      ['  user T', '  end E'],
      [['droppedRoutes', 'L']],
      [{ c: true }, { c: false }],
    ],
    [
      'an exit listed before a route back into a printed step drops that route, which never runs',
      [start('S'), user('T'), gateway('G'), user('A'), end('EA')],
      [
        ...chain('S', 'T', 'G', 'A', 'EA'),
        edge('G', 'T', { condition: '${x > 5}' }),
      ],
      ['  user T', '  user A', '  end EA'],
      [['droppedRoutes', 'G']],
      [{ x: 0 }, { x: 10 }],
    ],
    [
      'a back edge to a while head listed before a conditioned route is marked',
      [
        start('S'),
        gateway('L', 'Flow_L_E'),
        user('T'),
        gateway('G'),
        user('B'),
        end('EB'),
        end('E'),
      ],
      [
        edge('S', 'L'),
        edge('L', 'T', { condition: '${n > 100}' }),
        edge('L', 'E'),
        ...chain('T', 'G', 'L'),
        edge('G', 'B', { condition: '${x > 1}' }),
        edge('B', 'EB'),
      ],
      [
        '  if (n > 100) {',
        '    user T',
        '    if (true) {',
        `      ${marker}`,
        '    } else if (x > 1) {',
        '      user B',
        '    }',
        '  } else {',
        '    end E',
        '  }',
        '  end EB',
      ],
      [['droppedEdge', 'L']],
      [],
    ],
  ])('%s', async (_, elements, flows, body, reports, runs) => {
    const ir = minimalProcess(elements, flows);
    const { source, warnings } = printDsl([ir]);

    expect(bodyOf(source)).toBe(
      ['process p {', '  start S', ...body, '}', ''].join('\n'),
    );
    expectReports(warnings, ...reports);
    const rebuilt = await reDesugar(await printed(ir));
    const withoutMarker = bodyOf(source)
      .split('\n')
      .filter((line) => line.trim() !== marker)
      .join('\n');
    expect(bodyOf(irToDsl(rebuilt))).toBe(withoutMarker);
    expect(runs.map((vars) => run(rebuilt, vars))).toEqual(
      runs.map((vars) => run(ir, vars)),
    );
  });
});

describe('irToDsl: a split inside a loop body whose every route is conditioned', () => {
  const reviewLoopIr = (
    staying: readonly (readonly [step: string, condition: string])[],
    exit: 'E' | 'E2' = 'E2',
  ): BpmnProcess =>
    minimalProcess(
      [
        start('S'),
        user('Approve'),
        gateway('G1'),
        ...staying.map(([id]): FlowElement => ({ kind: 'userTask', id })),
        gateway('G2'),
        user('Pay'),
        end('E'),
        ...(exit === 'E2' ? [{ kind: 'endEvent', id: 'E2' } as const] : []),
      ],
      [
        ...chain('S', 'Approve', 'G1'),
        edge('G1', 'Pay', { condition: '${approved}' }),
        ...staying.map(([id, condition]) => edge('G1', id, { condition })),
        ...staying.map(([id]) => edge(id, 'G2')),
        edge('G2', 'Approve', { condition: '${clarified}' }),
        edge('G2', exit, { condition: '${!clarified}' }),
        edge('Pay', 'E'),
      ],
    );

  const loopHead = (declared: string): string =>
    `process p {\n${declared}  start S\n  do {\n    user Approve\n`;
  const loopTail =
    '    } else fail\n' +
    '  } while (clarified)\n' +
    '  if (!clarified) {\n' +
    '  } else fail\n';
  const reviewBranch = '    } else if (!approved) {\n' + '      user Review\n';

  it.each([
    [
      'walks the one route that stays in the loop inline and jumps on the one that leaves',
      reviewLoopIr([['Review', '${!approved}']]),
      loopHead('  var approved: any\n  var clarified: any\n') +
        '    if (approved) {\n' +
        '      goto Pay\n' +
        reviewBranch +
        loopTail +
        '  end E2\n' +
        '  user Pay\n' +
        '  end E\n' +
        '}\n',
    ],
    [
      'walks both routes that stay in the loop inline',
      reviewLoopIr([
        ['Review', '${!approved && !escalated}'],
        ['Escalate', '${escalated}'],
      ]),
      loopHead(
        '  var approved: any\n  var clarified: any\n  var escalated: any\n',
      ) +
        '    if (approved) {\n' +
        '      goto Pay\n' +
        '    } else if (!approved && !escalated) {\n' +
        '      user Review\n' +
        '    } else if (escalated) {\n' +
        '      user Escalate\n' +
        loopTail +
        '  end E2\n' +
        '  user Pay\n' +
        '  end E\n' +
        '}\n',
    ],
    [
      'keeps the split inside the loop when its leaving route and the loop exit share one end',
      reviewLoopIr([['Review', '${!approved}']], 'E'),
      loopHead('  var approved: any\n  var clarified: any\n') +
        '    if (approved) {\n' +
        '      goto Pay\n' +
        reviewBranch +
        loopTail +
        '  end E\n' +
        '  user Pay\n' +
        '  goto E\n' +
        '}\n',
    ],
  ])('%s', async (_title, ir, expected) => {
    const { source, warnings } = printDsl([ir]);
    expect(source).toBe(expected);
    expect(warnings).toEqual([]);
    await printed(ir);
  });
});

function formBlockLines(dsl: string): string[] {
  const lines = dsl.split('\n');
  const start = lines.findIndex((line) => line.trim() === 'form {');
  const body: string[] = [];
  let depth = 1;
  for (let i = start + 1; depth > 0; i++) {
    const line = lines[i]!;
    depth += (line.match(/{/g)?.length ?? 0) - (line.match(/}/g)?.length ?? 0);
    if (depth > 0) body.push(line.trim());
  }
  return body;
}

describe('irToDsl: form fields print their parens and block only with something to print', () => {
  const PLAN_FIELD: FormField = {
    id: 'plan',
    type: 'enum',
    label: 'Plan',
    defaultValue: 'basic',
    values: [
      { id: 'basic', label: 'Basic' },
      { id: 'plus' },
      { id: 'weird', label: '${weird}' },
    ],
    properties: [{ key: 'hint', value: '${hint}' }],
  };

  const FIELD_ROWS: [string, FormField, string[]][] = [
    [
      'a plain field prints unchanged: no parens, no block',
      { id: 'ok', type: 'boolean' },
      ['ok: boolean'],
    ],
    [
      'a date field prints its pattern first, then the flag constraint',
      {
        id: 'birthDate',
        type: 'date',
        label: 'Date of birth',
        datePattern: 'dd/MM/yyyy',
        constraints: [{ name: 'required' }],
      },
      [
        'birthDate: date "Date of birth" (pattern: "dd/MM/yyyy", required: true)',
      ],
    ],
    [
      'a number default opening with #{ prints quoted so it re-lexes as a raw template',
      { id: 'seed', type: 'number', defaultValue: '#{seed}' },
      ['seed: number = "#{seed}"'],
    ],
    [
      'a number prints an all-digit bound bare and a negative bound quoted',
      {
        id: 'amount',
        type: 'number',
        constraints: [
          { name: 'min', config: '-5' },
          { name: 'max', config: '5000' },
        ],
      },
      ['amount: number (min: "-5", max: 5000)'],
    ],
    [
      'a string with a validator constraint opens a block for its property',
      {
        id: 'iban',
        type: 'string',
        constraints: [{ name: 'validator', config: 'com.example.Check' }],
        properties: [{ key: 'placeholder', value: 'Filled in later' }],
      },
      [
        'iban: string (validator: "com.example.Check") {',
        'property placeholder = "Filled in later"',
        '}',
      ],
    ],
    [
      'an enum prints its labelled, bare and escaped values before a raw property value',
      PLAN_FIELD,
      [
        'plan: enum "Plan" = "basic" {',
        'basic "Basic"',
        'plus',
        'weird "\\${weird}"',
        'property hint = "${hint}"',
        '}',
      ],
    ],
  ];

  it.each(FIELD_ROWS)('%s', async (_title, field, expected) => {
    const dsl = await printed(
      around({ kind: 'userTask', id: 'T', formFields: [field] }),
    );
    expect(formBlockLines(dsl)).toEqual(expected);
  });
});

describe('irToDsl: form properties', () => {
  /** The lines between `<head> {` and its closing brace, trimmed. */
  function blockLinesOf(dsl: string, head: string): string[] {
    const lines = dsl.split('\n');
    const start = lines.findIndex((line) => line.trim() === `${head} {`);
    if (start < 0) return [];
    const body: string[] = [];
    let depth = 1;
    for (let i = start + 1; depth > 0; i++) {
      const line = lines[i]!;
      depth +=
        (line.match(/{/g)?.length ?? 0) - (line.match(/}/g)?.length ?? 0);
      if (depth > 0) body.push(line.trim());
    }
    return body;
  }

  const ALL_ATTRIBUTES: FormProperty = {
    id: 'amount',
    name: 'Amount',
    type: 'number',
    defaultValue: '10',
    required: true,
    readable: false,
    writable: false,
    variable: 'total',
    expression: '#{bean.amount}',
  };

  const ROWS: [string, FormProperty[], string[]][] = [
    [
      'every attribute prints in the settings order with the default bare',
      [ALL_ATTRIBUTES],
      [
        'amount: number "Amount" = 10 (required: true, readable: false, writable: false, variable: total, expression: "#{bean.amount}")',
      ],
    ],
    [
      'a property without a type prints any and no parens',
      [{ id: 'note' }],
      ['note: any'],
    ],
    [
      'a variable that is not a plain identifier prints quoted',
      [
        { id: 'a', type: 'string', variable: 'order.total' },
        { id: 'b', type: 'string', variable: 'if' },
      ],
      ['a: string (variable: "order.total")', 'b: string (variable: "if")'],
    ],
    [
      'a name, a default and a variable that look like expressions print as text',
      [
        {
          id: 'x',
          name: '${name}',
          type: 'string',
          defaultValue: '${d}',
          variable: '${v}',
        },
      ],
      ['x: string "\\${name}" = "${d}" (variable: "\\${v}")'],
    ],
    [
      'a date property prints its pattern before the flags',
      [
        {
          id: 'due',
          type: 'date',
          datePattern: 'dd/MM/yyyy',
          required: false,
        },
      ],
      ['due: date (pattern: "dd/MM/yyyy", required: false)'],
    ],
    [
      'an enum prints its labelled and bare values in order',
      [
        {
          id: 'plan',
          name: 'Plan',
          type: 'enum',
          defaultValue: 'basic',
          values: [{ id: 'basic', label: 'Basic' }, { id: 'plus' }],
        },
      ],
      ['plan: enum "Plan" = "basic" {', 'basic "Basic"', 'plus', '}'],
    ],
  ];

  const HOSTS: [
    string,
    'userTask' | 'startEvent',
    (props: FormProperty[]) => BpmnProcess,
  ][] = [
    [
      'a user task',
      'userTask',
      (formProperties) => around({ kind: 'userTask', id: 'T', formProperties }),
    ],
    [
      "the process's initial start",
      'startEvent',
      (formProperties) =>
        minimalProcess(
          [{ kind: 'startEvent', id: 'S', formProperties }, end('E')],
          chain('S', 'E'),
        ),
    ],
  ];

  const CASES = HOSTS.flatMap(([host, kind, build]) =>
    ROWS.map(
      ([title, properties, expected]) =>
        [
          `${title} on ${host}`,
          kind,
          build(properties),
          properties,
          expected,
        ] as const,
    ),
  );

  async function expectClean(dsl: string): Promise<void> {
    await reDesugar(dsl);
    const diagnostics = (await validate(dsl)).diagnostics.map((d) =>
      typeof d.message === 'string' ? d.message : d.message.value,
    );
    expect(diagnostics, `Diagnostics for:\n${dsl}`).toEqual([]);
  }

  async function formPropertiesOf(
    dsl: string,
    host: 'userTask' | 'startEvent',
  ): Promise<FormProperty[] | undefined> {
    const back = (await reDesugar(dsl)).flowElements.find(
      (el) => el.kind === host,
    );
    return back !== undefined && 'formProperties' in back
      ? back.formProperties
      : undefined;
  }

  it.each(CASES)(
    '%s prints the block and re-parses to the same properties',
    async (_title, kind, process, properties, expected) => {
      const dsl = irToDsl(process);
      await expectClean(dsl);
      expect(blockLinesOf(dsl, 'form properties')).toEqual(expected);
      expect(await formPropertiesOf(dsl, kind)).toEqual(properties);
    },
  );

  it('form properties print after form fields on the same element', async () => {
    const dsl = irToDsl(
      around({
        kind: 'userTask',
        id: 'T',
        formFields: [{ id: 'amount', type: 'number' }],
        formProperties: [ALL_ATTRIBUTES],
      }),
    );
    await expectClean(dsl);
    expect(blockLinesOf(dsl, 'form')).toEqual(['amount: number']);
    expect(blockLinesOf(dsl, 'form properties')).toEqual([
      'amount: number "Amount" = 10 (required: true, readable: false, writable: false, variable: total, expression: "#{bean.amount}")',
    ]);
    expect(dsl.indexOf('form {')).toBeLessThan(
      dsl.indexOf('form properties {'),
    );
  });

  it('an empty list prints no block', () => {
    expect(
      irToDsl(around({ kind: 'userTask', id: 'T', formProperties: [] })),
    ).not.toContain('form properties');
  });
});

describe('irToDsl: enum value ids', () => {
  it.each([
    ['a keyword id prints in backticks', 'true', '`true`'],
    ['another keyword id prints in backticks', 'false', '`false`'],
    ['a dotted id prints in backticks', '_1.10', '`_1.10`'],
    ['a plain id prints unchanged', 'basic', 'basic'],
  ])('%s and round-trips', async (_title, id, printedId) => {
    const field: FormField = {
      id: 'plan',
      type: 'enum',
      defaultValue: id,
      values: [{ id, label: 'Label' }, { id: 'other' }],
    };
    const ir = around({ kind: 'userTask', id: 'T', formFields: [field] });
    const dsl = await printed(ir);
    expect(formBlockLines(dsl)).toEqual([
      'plan: enum = "' + id + '" {',
      `${printedId} "Label"`,
      'other',
      '}',
    ]);
    const back = byId(await reDesugar(dsl), 'T');
    expect(back.kind === 'userTask' && back.formFields?.[0]?.values).toEqual([
      { id, label: 'Label' },
      { id: 'other' },
    ]);
  });
});

describe('irToDsl: engine attributes', () => {
  const ENGINE_IR: BpmnProcess = {
    id: 'p',
    isExecutable: true,
    versionTag: '3.1',
    flowElements: [
      { kind: 'startEvent', id: 'S', asyncAfter: true },
      {
        kind: 'userTask',
        id: 'U',
        name: 'Review',
        assignee: 'ana',
        formKey: 'embedded:app:forms/r.html',
        candidateGroups: 'ops',
        candidateUsers: 'ana,bo',
        dueDate: '${due}',
        followUpDate: 'P1D',
        priority: '20',
        asyncBefore: true,
        exclusive: false,
        jobPriority: '50',
        retryCycle: 'R3/PT10M',
        formFields: [{ id: 'amount', type: 'number' }],
      },
      {
        kind: 'serviceTask',
        id: 'V',
        binding: exprBinding('${c.run(execution)}'),
        resultVariable: 'res',
        asyncBefore: true,
      },
      {
        kind: 'scriptTask',
        id: 'Sc',
        format: 'javascript',
        code: 'x = 1;\n',
        resultVariable: 'out',
        asyncAfter: true,
      },
      {
        kind: 'callActivity',
        id: 'C',
        calledElement: 'other',
        businessKey: 'bk',
        inMappings: [{ kind: 'all' }],
        asyncBefore: true,
      },
      {
        kind: 'subProcess',
        id: 'Sub',
        asyncBefore: true,
        flowElements: [user('Inner')],
        sequenceFlows: [],
      },
      {
        kind: 'intermediateCatchEvent',
        id: 'Catch_p_1',
        eventDefinition: timerDef('duration', 'PT1H'),
        asyncBefore: true,
      },
      {
        kind: 'intermediateThrowEvent',
        id: 'Throw_p_1',
        eventDefinition: escalationDef('ESC'),
        exclusive: false,
      },
      { kind: 'endEvent', id: 'E', asyncBefore: true },
      {
        kind: 'boundaryEvent',
        id: 'Boundary_U_error',
        attachedToRef: 'U',
        eventDefinition: errorDef('BOOM'),
        asyncBefore: true,
      },
      {
        kind: 'endEvent',
        id: 'Failed',
        eventDefinition: errorDef('PF'),
        asyncAfter: true,
      },
      {
        kind: 'subProcess',
        id: 'H',
        triggeredByEvent: true,
        asyncBefore: true,
        flowElements: [
          typedEvent('startEvent', 'StartEvent_H', escalationDef('ESC')),
        ],
        sequenceFlows: [],
      },
    ],
    sequenceFlows: [
      ...flowChain(
        'S',
        'U',
        'V',
        'Sc',
        'C',
        'Sub',
        'Catch_p_1',
        'Throw_p_1',
        'E',
      ),
      edge('Boundary_U_error', 'Failed', { id: 'F9' }),
    ],
  };

  it('renders the parens on every statement kind that takes them, in a fixed setting order', async () => {
    expect(await printed(ENGINE_IR)).toBe(
      [
        'process p(versionTag: "3.1", historyTimeToLive: none) {',
        '  error BOOM',
        '  error PF',
        '  escalation ESC',
        '  start S(asyncAfter: true)',
        '  user U(label: "Review", assignee: "ana", formKey: "embedded:app:forms/r.html", candidateGroups: "ops", candidateUsers: "ana,bo", dueDate: "${due}", followUpDate: "P1D", priority: 20, asyncBefore: true, exclusive: false, jobPriority: 50, retryCycle: "R3/PT10M") {',
        '    form {',
        '      amount: number',
        '    }',
        '  }',
        '  service V(expression: "${c.run(execution)}", resultVariable: "res", asyncBefore: true)',
        '  script Sc(resultVariable: "out", asyncAfter: true) ```javascript',
        'x = 1;',
        '```',
        '  call C(process: "other", businessKey: "bk", asyncBefore: true) {',
        '    in *',
        '  }',
        '  subprocess Sub(asyncBefore: true) {',
        '    user Inner',
        '    stop',
        '  }',
        '  await timer("PT1H", asyncBefore: true)',
        '  emit escalation(ESC, exclusive: false)',
        '  end E(asyncBefore: true)',
        '  on U: error(BOOM, asyncBefore: true) {',
        '    throw error Failed(PF, asyncAfter: true)',
        '  }',
        '  on escalation(ESC, asyncBefore: true) {',
        '  }',
        '}',
        '',
      ].join('\n'),
    );
  });

  const timerHandler = (
    startId: string,
    subProcessSettings: JobSettings = {},
  ): BpmnProcess =>
    processIr(
      'p',
      [
        start('S'),
        end('E'),
        {
          ...triggeredSub('EventSubProcess_p_1', [
            {
              kind: 'startEvent',
              id: startId,
              eventDefinition: timerDef('cycle', 'R/PT1H'),
              isInterrupting: false,
              exclusive: false,
              jobPriority: '5',
              retryCycle: 'R1/PT1M',
            },
            end('EndEvent_EventSubProcess_p_1'),
          ]),
          ...subProcessSettings,
        },
      ],
      [edge('S', 'E')],
    );

  it.each<[string, BpmnProcess, string[]]>([
    [
      "a synthesized start's timer-job settings print on the `on timer` head",
      timerHandler('StartEvent_EventSubProcess_p_1'),
      [
        '  on timer(every: "R/PT1H", exclusive: false, jobPriority: 5, retryCycle: "R1/PT1M", alongside) {',
        '  }',
      ],
    ],
    [
      "the sub-process's async flags print ahead of the start's timer-job settings",
      timerHandler('StartEvent_EventSubProcess_p_1', { asyncBefore: true }),
      [
        '  on timer(every: "R/PT1H", asyncBefore: true, exclusive: false, jobPriority: 5, retryCycle: "R1/PT1M", alongside) {',
        '  }',
      ],
    ],
    [
      'an authored start keeps them on its own statement',
      timerHandler('Tick'),
      [
        '  on timer(every: "R/PT1H", alongside) {',
        '    start Tick(exclusive: false, jobPriority: 5, retryCycle: "R1/PT1M")',
        '  }',
      ],
    ],
  ])('%s', async (_title, ir, handlerLines) => {
    const dsl = await printed(ir);
    expect(dsl.split('\n').slice(-2 - handlerLines.length, -2)).toEqual(
      handlerLines,
    );
    const back = (await reDesugar(dsl)).flowElements.find(
      (fe) => fe.kind === 'subProcess' && fe.triggeredByEvent === true,
    );
    const start = back?.kind === 'subProcess' && only(back, 'startEvent');
    expect(
      start && {
        exclusive: start.exclusive,
        jobPriority: start.jobPriority,
        retryCycle: start.retryCycle,
      },
    ).toEqual({ exclusive: false, jobPriority: '5', retryCycle: 'R1/PT1M' });
  });
});

const jumpToEndIr = (
  end: Partial<Omit<Extract<FlowElement, { kind: 'endEvent' }>, 'kind'>>,
): BpmnProcess => {
  const { id = 'EndEvent_p', ...attrs } = end;
  return minimalProcess(
    [start('S'), user('A'), user('B'), { kind: 'endEvent', id, ...attrs }],
    [
      edge('S', 'A', { id: 'F1' }),
      { id: 'F2', sourceRef: 'A', targetRef: id },
      edge('A', 'B', { id: 'F3' }),
      { id: 'F4', sourceRef: 'B', targetRef: id },
    ],
  );
};

const backEdgeIr = (
  start: Partial<Omit<Extract<FlowElement, { kind: 'startEvent' }>, 'kind'>>,
): BpmnProcess => {
  const { id = 'StartEvent_p', ...attrs } = start;
  return minimalProcess(
    [{ kind: 'startEvent', id, ...attrs }, user('A')],
    flowChain(id, 'A', id),
  );
};

const DONE_LISTENERS: ExecutionListener[] = [
  { event: 'end', binding: classBinding('com.example.Done') },
];

describe('irToDsl: whether a synthesized terminal prints', () => {
  it.each([
    [
      'an engine attribute on an end',
      'end',
      { asyncBefore: true },
      'end EndEvent_p(asyncBefore: true)',
      ['mintedId'],
    ],
    [
      'a terminate on an end, which cannot be re-derived',
      'end',
      { eventDefinition: { kind: 'terminate' } },
      'end EndEvent_p terminate',
      ['mintedId'],
    ],
    [
      'a listener on an end',
      'end',
      { executionListeners: DONE_LISTENERS },
      'end EndEvent_p {\n    on end(class: "com.example.Done")\n  }',
      ['mintedId'],
    ],
    [
      "an id carrying another kind's synthesized prefix on an end, authored here",
      'end',
      { id: 'StartEvent_p' },
      'end StartEvent_p',
      ['mintedId'],
    ],
    ['nothing on an end', 'end', {}, null, []],
    [
      'a label alone on an end, which nothing else can carry, forces the print',
      'end',
      { name: 'Order Filed' },
      'end EndEvent_p(label: "Order Filed")',
      ['mintedId'],
    ],
    [
      'an engine attribute on a start',
      'start',
      { asyncBefore: true },
      'start StartEvent_p(asyncBefore: true)',
      ['mintedId'],
    ],
    [
      "an id carrying another kind's synthesized prefix on a start, authored here",
      'start',
      { id: 'EndEvent_p' },
      'start EndEvent_p',
      ['mintedId'],
    ],
    ['nothing on a start', 'start', {}, null, []],
    ['a label alone on a start', 'start', { name: 'Order Received' }, null, []],
  ] as const)(
    'carries %s',
    async (_title, side, payload, expected, refused) => {
      const id =
        'id' in payload
          ? payload.id
          : side === 'end'
            ? 'EndEvent_p'
            : 'StartEvent_p';
      const dsl = await printed(
        side === 'end' ? jumpToEndIr(payload) : backEdgeIr(payload),
        ...refused,
      );
      if (expected === null) {
        expect(dsl).not.toContain(`${side} ${id}`);
        expect(dsl).not.toContain(`goto ${id}`);
        if ('name' in payload) expect(dsl).not.toContain(payload.name);
        expect(dsl).toContain(`${UNSTRUCTURED_MARKER} (dropped edge into`);
      } else {
        expect(dsl).toContain(expected);
        expect(dsl).toContain(`goto ${id}`);
        expect(dsl).not.toContain('dropped edge');
      }
    },
  );
});

describe('irToDsl: members inside the braces', () => {
  it('prints fields, the form, parameters and listeners in one fixed order on every carrier', async () => {
    const ir = minimalProcess(
      [
        start('S'),
        {
          ...serviceTask('V', externalBinding('charge')),
          inputParameters: [
            ioParam('plain', textValue('ready')),
            ioParam('expr', textValue('${order.id}')),
            ioParam('items', listValue([])),
          ],
          outputParameters: [
            ioParam('code', textValue('200')),
            ioParam('blank', mapValue([])),
          ],
        },
        {
          ...user('Nested'),
          inputParameters: [
            ioParam(
              'rows',
              listValue([
                textValue('a'),
                // `end` is a keyword, so only the quoted key re-parses.
                mapValue([
                  mapEntry('k', textValue('v')),
                  mapEntry('end', textValue('z')),
                ]),
              ]),
            ),
            ioParam(
              'lookup',
              mapValue([
                mapEntry('ids', listValue([textValue('x')])),
                mapEntry('with space', textValue('w')),
              ]),
            ),
            ioParam('total', scriptValue('groovy', 'sum(a, b)\n')),
          ],
        },
        {
          ...scriptTask('Sc', 'javascript', 'x = 1;\n'),
          inputParameters: [ioParam('seed', scriptValue('groovy', 'seed()\n'))],
        },
        {
          ...chainedSub('Sub', [user('Inner')]),
          // An empty map ending the members puts `{}` `}` `{` in a row.
          inputParameters: [
            ioParam('seed', textValue('1')),
            ioParam('extra', mapValue([])),
          ],
        },
        {
          ...callActivity('C', 'other'),
          outputParameters: [ioParam('total', textValue('${sum}'))],
          inMappings: [{ kind: 'all' }],
        },
        {
          ...user('Listened'),
          executionListeners: [
            { event: 'start', binding: classBinding('com.example.Enter') },
            { event: 'end', binding: exprBinding('${audit.log()}') },
          ],
          taskListeners: [
            { event: 'create', binding: delegateBinding('${assignHook}') },
            {
              event: 'timeout',
              binding: classBinding('com.example.T'),
              timer: timerDef('duration', 'PT1H'),
            },
            {
              event: 'timeout',
              binding: classBinding('com.example.D'),
              timer: timerDef('date', '${deadline}'),
            },
          ],
        },
        {
          ...serviceTask('Scripted', classBinding('com.example.C')),
          executionListeners: [
            { event: 'end', binding: scriptValue('groovy', "println 'bye'\n") },
          ],
        },
        {
          ...user('Ordered'),
          name: 'Review',
          assignee: 'ana',
          asyncBefore: true,
          inputParameters: [ioParam('seed', textValue('1'))],
          outputParameters: [ioParam('note', textValue('${n}'))],
          executionListeners: [
            { event: 'start', binding: classBinding('com.example.Enter') },
          ],
          taskListeners: [
            { event: 'complete', binding: classBinding('com.example.Done') },
          ],
          formFields: [{ id: 'amount', type: 'number' }],
        },
        {
          kind: 'serviceTask',
          id: 'Ship',
          binding: {
            kind: 'class',
            className: 'com.example.Ship',
            fields: [
              { name: 'greeting', value: 'hello' },
              { name: 'target', value: '${order.address}' },
            ],
          },
          inputParameters: [ioParam('amount', textValue('${total}'))],
          executionListeners: [
            {
              event: 'start',
              binding: {
                kind: 'delegateExpression',
                expression: '${auditHook}',
                fields: [{ name: 'level', value: 'INFO' }],
              },
            },
          ],
        },
        {
          ...user('Review'),
          formRef: {
            key: 'review-form',
            binding: { kind: 'version', version: '3' },
          },
          taskListeners: [
            {
              event: 'create',
              binding: {
                kind: 'class',
                className: 'com.example.Assign',
                fields: [{ name: 'role', value: 'clerk' }],
              },
            },
          ],
        },
        {
          ...user('Latest'),
          assignee: 'ana',
          candidateGroups: 'ops',
          formRef: { key: 'f', binding: { kind: 'latest' } },
        },
        {
          ...user('Deployed'),
          formRef: { key: 'f', binding: { kind: 'deployment' } },
        },
        {
          ...typedEvent(
            'intermediateCatchEvent',
            'Catch_p_1',
            signalDef('Ping'),
          ),
          executionListeners: [
            { event: 'start', binding: classBinding('com.example.W') },
          ],
        },
        end('E'),
        {
          ...triggeredSub('H', [
            typedEvent('startEvent', 'StartEvent_H', escalationDef('ESC')),
          ]),
          executionListeners: [
            { event: 'end', binding: classBinding('com.example.H') },
          ],
        },
      ],
      flowChain(
        'S',
        'V',
        'Nested',
        'Sc',
        'Sub',
        'C',
        'Listened',
        'Scripted',
        'Ordered',
        'Ship',
        'Review',
        'Latest',
        'Deployed',
        'Catch_p_1',
        'E',
      ),
    );
    expect(await printed(ir)).toBe(`process p {
  escalation ESC
  start S
  service V(topic: "charge") {
    input plain = "ready"
    input expr = "\${order.id}"
    input items = []
    output code = "200"
    output blank = {}
  }
  user Nested {
    input rows = ["a", { "k": "v", "end": "z" }]
    input lookup = { "ids": ["x"], "with space": "w" }
    input total = \`\`\`groovy
sum(a, b)
\`\`\`
  }
  script Sc {
    input seed = \`\`\`groovy
seed()
\`\`\`
  } \`\`\`javascript
x = 1;
\`\`\`
  subprocess Sub {
    input seed = "1"
    input extra = {}
  } {
    user Inner
    stop
  }
  call C(process: "other") {
    output total = "\${sum}"
    in *
  }
  user Listened {
    on start(class: "com.example.Enter")
    on end(expression: "\${audit.log()}")
    on create(delegate: "\${assignHook}")
    on timeout after "PT1H"(class: "com.example.T")
    on timeout at "\${deadline}"(class: "com.example.D")
  }
  service Scripted(class: "com.example.C") {
    on end \`\`\`groovy
println 'bye'
\`\`\`
  }
  user Ordered(label: "Review", assignee: "ana", asyncBefore: true) {
    form {
      amount: number
    }
    input seed = "1"
    output note = "\${n}"
    on start(class: "com.example.Enter")
    on complete(class: "com.example.Done")
  }
  service Ship(class: "com.example.Ship") {
    field greeting = "hello"
    field target = "\${order.address}"
    input amount = "\${total}"
    on start(delegate: "\${auditHook}") {
      field level = "INFO"
    }
  }
  user Review(formRef: "review-form", version: 3) {
    on create(class: "com.example.Assign") {
      field role = "clerk"
    }
  }
  user Latest(assignee: "ana", formRef: "f", binding: latest, candidateGroups: "ops")
  user Deployed(formRef: "f", binding: deployment)
  await signal("Ping") {
    on start(class: "com.example.W")
  }
  end E
  on escalation(ESC) {
    on end(class: "com.example.H")
  } {
  }
}
`);
  });
});

describe('irToDsl: repeated activities', () => {
  const OVER_LINES: LoopCharacteristics = {
    collection: 'lines',
    elementVariable: 'line',
  };

  type RepeatableElement = Extract<FlowElement, Repeatable>;

  const printRepeated = (
    el: RepeatableElement,
    loop: LoopCharacteristics,
  ): Promise<string> => printed(around({ ...el, asyncBefore: true, loop }));

  it.each([
    [
      { collection: 'lines', elementVariable: 'line' },
      'for each line in lines',
    ],
    [{ collection: 'lines' }, 'for each in lines'],
    [{ collection: 'check-close' }, 'for each in check-close'],
    [{ collection: 'var' }, 'for each in "var"'],
    [
      { collection: '${order.lines}', elementVariable: 'line' },
      'for each line in "${order.lines}"',
    ],
    [{ cardinality: '3' }, 'for 3'],
    [{ cardinality: '${n}' }, 'for n'],
    [{ cardinality: '#{lineCount}' }, 'for lineCount'],
    [{ cardinality: '${a} #{b}' }, 'for "${a} #{b}"'],
    [
      { cardinality: '3', collection: 'lines', elementVariable: 'line' },
      'for 3 each line in lines',
    ],
    [
      { collection: 'lines', elementVariable: 'line', sequential: true },
      'for each line in lines sequentially',
    ],
    [
      {
        collection: 'lines',
        elementVariable: 'line',
        sequential: true,
        completionCondition: '${nrOfCompletedInstances >= 2}',
      },
      'for each line in lines sequentially until (nrOfCompletedInstances >= 2)',
    ],
  ] as const satisfies ReadonlyArray<readonly [LoopCharacteristics, string]>)(
    'prints %j as `%s`',
    async (loop, clause) => {
      expect(await printRepeated(task('Record'), loop)).toContain(
        `step Record ${clause}(asyncBefore: true)`,
      );
    },
  );

  it.each([
    [
      'declares every bare collection once, at any depth',
      minimalProcess(
        [
          start('S'),
          { kind: 'task', id: 'Record', loop: OVER_LINES },
          { kind: 'task', id: 'Price', loop: OVER_LINES },
          chainedSub('Fulfil', [
            {
              kind: 'task',
              id: 'Pick',
              loop: { collection: 'parcels', elementVariable: 'parcel' },
            },
          ]),
          end('E'),
        ],
        flowChain('S', 'Record', 'Price', 'Fulfil', 'E'),
      ),
      ['process p {\n  var lines: any\n  var parcels: any\n'],
      [],
      1,
    ],
    [
      'declares neither the element it binds nor a collection expression',
      around({
        kind: 'task',
        id: 'Record',
        loop: { collection: '${order.lines}', elementVariable: 'line' },
      }),
      [],
      ['var '],
      0,
    ],
    [
      'leaves a collection a form field already types undeclared',
      minimalProcess(
        [
          {
            kind: 'startEvent',
            id: 'S',
            formFields: [{ id: 'lines', type: 'string' }],
          },
          { kind: 'task', id: 'Record', loop: OVER_LINES },
          end('E'),
        ],
        flowChain('S', 'Record', 'E'),
      ),
      ['form {\n      lines: string\n    }'],
      ['var lines'],
      0,
    ],
    [
      'leaves a collection a catch binding already types undeclared',
      minimalProcess(
        [
          start('S'),
          { kind: 'task', id: 'Record', loop: { collection: 'c' } },
          { kind: 'task', id: 'Note', loop: { collection: 'm' } },
          { kind: 'task', id: 'Escalate', loop: { collection: 'x' } },
          end('E'),
          eventHandler(
            'H',
            'HS',
            errorDef('BOOM', { codeVariable: 'c', messageVariable: 'm' }),
          ),
          eventHandler('G', 'GS', escalationDef('OVER', 'x')),
        ],
        flowChain('S', 'Record', 'Note', 'Escalate', 'E'),
      ),
      ['on error(BOOM, code: c, message: m)', 'on escalation(OVER, code: x)'],
      ['var '],
      0,
    ],
  ] as const)('%s', async (_title, ir, has, hasNot, declarations) => {
    const dsl = await printed(ir);
    for (const text of has) expect(dsl).toContain(text);
    for (const text of hasNot) expect(dsl).not.toContain(text);
    expect(dsl.match(/var lines: any/g) ?? []).toHaveLength(declarations);
  });
});

describe('irToDsl: a structured expression slot keeps its opener and its text', () => {
  const flowProcess = (condition: string): BpmnProcess =>
    minimalProcess(
      [start('S'), user('Triage'), user('A'), end('E1'), end('E2')],
      [
        edge('S', 'Triage'),
        edge('Triage', 'A', { condition }),
        edge('Triage', 'E2'),
        edge('A', 'E1'),
      ],
    );
  const loopProcess = (loop: LoopCharacteristics): BpmnProcess =>
    around({ ...task('Record'), asyncBefore: true, loop });
  /** Every printed line that carries a condition. */
  const conditionLines = (dsl: string): string[] =>
    dsl.split('\n').filter((l) => /\b(if|until)\b/.test(l));

  it.each([
    [
      'a #{...} flow condition prints as bare DSL',
      flowProcess('#{a > 1}'),
      '    if (a > 1) {',
    ],
    [
      'a ${...} flow condition still prints as bare DSL',
      flowProcess('${a > 1}'),
      '    if (a > 1) {',
    ],
    [
      'a flow condition with no opener is still wrapped as one template',
      flowProcess('amount > 1000'),
      '    if ("${amount > 1000}") {',
    ],
    [
      'a #{...} completion condition prints as bare DSL',
      loopProcess({ cardinality: '3', completionCondition: '#{done}' }),
      '  step Record for 3 until (done)(asyncBefore: true)',
    ],
    [
      'a ${...} completion condition still prints as bare DSL',
      loopProcess({ cardinality: '3', completionCondition: '${done}' }),
      '  step Record for 3 until (done)(asyncBefore: true)',
    ],
  ] as const satisfies ReadonlyArray<readonly [string, BpmnProcess, string]>)(
    '%s',
    async (_title, ir, line) => {
      const dsl = await printed(ir);
      expect(conditionLines(dsl)).toEqual([line]);
    },
  );

  // The validator refuses a composite condition, so these are only re-parsed.
  it.each([
    [
      'text around a template',
      '${esitoConferma}=="ok"',
      '    if ("${esitoConferma}==\\"ok\\"") {',
    ],
    ['two templates', '#{a} && ${b}', '    if ("#{a} && ${b}") {'],
  ])(
    'a composite flow condition with %s prints as written and rebuilds unchanged',
    async (_title, condition, line) => {
      const dsl = irToDsl(flowProcess(condition));
      expect(conditionLines(dsl)).toEqual([line]);
      const rebuilt = await reDesugar(dsl);
      expect(
        rebuilt.sequenceFlows.flatMap((f) => f.conditionExpression ?? []),
      ).toEqual([condition]);
    },
  );

  it('declares the variables a #{...} body reads, and none for a composite that prints raw', () => {
    const declarations = (condition: string): string[] =>
      irToDsl(flowProcess(condition))
        .split('\n')
        .filter((line) => line.startsWith('  var '));
    expect(declarations('#{x > 1}')).toEqual(['  var x: any']);
    expect(declarations('${x > 1}')).toEqual(['  var x: any']);
    expect(declarations('#{x} && ${y}')).toEqual([]);
  });
});

// Rows opening with `${` lex as a raw expression, whose reader does not unescape.
describe('irToDsl: prose comes back byte for byte', () => {
  const PROSE = [
    ['plain prose', 'Review the order', false],
    ['prose holding a quote', 'Review the "rush" order', true],
    ['prose holding a backslash', 'Review C:\\orders\\rush', true],
    ['prose opening with a template', '${orderId} is the reference', true],
    ['prose holding a template', 'Reference ${orderId} was confirmed', false],
    ['prose opening with a bare dollar', '$50 is the threshold', false],
    ['prose spanning two lines', 'Review the order.\nThen release it.', true],
    ['prose holding a carriage return', 'Review the order.\rNow.', true],
    [
      'prose spanning two lines the way a text editor ends them',
      'Review the order.\r\nThen release it.',
      true,
    ],
    [
      'prose opening with a template and holding a quote',
      '${orderId} is the "rush" reference',
      true,
    ],
    [
      'prose opening with a template and spanning two lines',
      '${orderId}\nis the reference',
      true,
    ],
  ] as const;

  it.each(PROSE)(
    'label and documentation, %s',
    async (_title, text, escapes) => {
      const print = (prose: string): Promise<string> =>
        printed(
          around({ ...user('Review'), name: prose, documentation: prose }),
        );

      const dsl = await print(text);
      // A lone carriage return breaks a line for every reader too.
      expect(dsl.split(/\r\n|\r|\n/)).toHaveLength(
        (await print('Review the order')).split(/\r\n|\r|\n/).length,
      );
      expect(dsl.includes('\\')).toBe(escapes);
      const { name, documentation } = only(await reDesugar(dsl), 'userTask');
      expect({ name, documentation }).toEqual({
        name: text,
        documentation: text,
      });
    },
  );
});

// `never` holds a neighbouring report's phrase, keeping two reports apart.
const REPORT = {
  label: { category: 'label', says: ['block structure'] },
  documentation: {
    category: 'documentation',
    says: ['block structure', 'carries it'],
    never: ['label'],
  },
  refusedStatement: {
    category: 'refusedStatement',
    says: ['draws an error', 'rename the step in the model'],
  },
  droppedEdge: {
    category: 'droppedEdge',
    says: ['left out of the script', 'hand-repair'],
  },
  degradedSplit: {
    category: 'degradedSplit',
    says: ['leaves as a jump', 'runs at most one branch'],
  },
  emptySplit: {
    category: 'degradedSplit',
    says: ['no route out', 'left out of the script'],
  },
  crossBranchJump: {
    category: 'refusedStatement',
    says: ['crosses', 'draws an error'],
    never: ['rename the step'],
  },
  raceCondition: {
    category: 'droppedCondition',
    says: [
      'on a branch of',
      'takes the first to resolve',
      'the run is the same without it',
    ],
    never: ['stops with an error'],
  },
  droppedFlowCondition: {
    category: 'droppedCondition',
    says: ['stops with an error', 'the rebuilt process continues'],
  },
  divertedRun: {
    category: 'droppedCondition',
    says: ['takes the fallback'],
    never: ['stops with an error'],
  },
  unweighedBranch: {
    category: 'droppedCondition',
    says: ['takes every route', 'the run is the same without it'],
    never: ['stops the run'],
  },
  forkFallbackCondition: {
    category: 'defaultFlow',
    says: ['on the fallback', 'the run is the same without it'],
    never: ['stops the run'],
  },
  choiceFallbackCondition: {
    category: 'defaultFlow',
    says: ['on the fallback', 'refuses to deploy'],
    never: ['the run is the same without it'],
  },
  droppedFallback: {
    category: 'defaultFlow',
    says: ['fallback of gateway', 'was not written', 'never does'],
  },
  droppedRoutes: {
    category: 'droppedEdge',
    says: ['routes after the unconditioned route', 'never run'],
  },
  plainWait: {
    category: 'foldedGateway',
    says: ['with one branch', 'plain wait', 'current step'],
  },
  droppedSetting: {
    category: 'droppedSetting',
    says: ['engine settings', 'block structure', 'runs without them'],
  },
  droppedListener: {
    category: 'droppedSetting',
    says: ['listeners on gateway', 'block structure', 'runs without them'],
    never: ['engine settings'],
  },
} as const satisfies Record<
  string,
  {
    category: PrintWarning['category'];
    says: readonly string[];
    never?: readonly string[];
  }
>;

const JARGON = ['flow node', 'token', 'sequence flow'];

function expectReports(
  warnings: readonly PrintWarning[],
  ...expected: readonly (readonly [keyof typeof REPORT, string])[]
): void {
  expect(warnings.map((w) => [w.category, w.elementId])).toEqual(
    expected.map(([name, id]) => [REPORT[name].category, id]),
  );
  expected.forEach(([name], i) => {
    const report: { says: readonly string[]; never?: readonly string[] } =
      REPORT[name];
    const { message } = warnings[i]!;
    for (const phrase of report.says) expect(message).toContain(phrase);
    for (const phrase of report.never ?? []) {
      expect(message, `${name} must not say "${phrase}"`).not.toContain(phrase);
    }
    for (const word of JARGON) {
      expect(
        message.toLowerCase(),
        `${name} must not use "${word}": ${message}`,
      ).not.toContain(word);
    }
  });
}

type Route = { id?: string; condition?: string };

const loopIntoSplitIr = (
  split: FlowElement,
  back: Route,
  on: Route,
): BpmnProcess =>
  minimalProcess(
    [start('S'), gateway('Loop'), user('Review'), split, end('E')],
    [
      edge('S', 'Loop'),
      edge('Loop', 'Review', { condition: '${again}' }),
      edge('Review', split.id),
      edge(split.id, 'Loop', back),
      edge(split.id, 'E', on),
      edge('Loop', 'E'),
    ],
  );

describe('warnings: text the script has nowhere to write', () => {
  const gatewayTextIr = (carried: boolean): BpmnProcess => {
    const text = (documentation: string) => (carried ? { documentation } : {});
    return minimalProcess(
      [
        start('S'),
        {
          kind: 'exclusiveGateway',
          id: 'Choice',
          ...(carried ? { name: 'Amount check' } : {}),
          ...text('Small orders skip the review.'),
        },
        { kind: 'parallelGateway', id: 'Fork', ...text('Both routes run.') },
        {
          kind: 'inclusiveGateway',
          id: 'Some',
          ...text('Whichever conditions hold.'),
        },
        { kind: 'eventBasedGateway', id: 'Race', ...text('First reply wins.') },
        chainedSub('Sub', [
          start('NS'),
          {
            kind: 'exclusiveGateway',
            id: 'Nested',
            ...text('Nested, and reported all the same.'),
          },
          end('NE'),
        ]),
        end('E'),
      ],
      flowChain('S', 'Choice', 'Fork', 'Some', 'Race', 'Sub', 'E'),
    );
  };

  it('reports the documentation on every gateway kind, at any depth, and leaves the printed source alone', async () => {
    const carried = printDsl([gatewayTextIr(true)]);
    const plain = printDsl([gatewayTextIr(false)]);

    expect(carried.source).toBe(await printed(gatewayTextIr(false)));
    expectReports(plain.warnings, ['plainWait', 'Race']);
    expectReports(
      carried.warnings,
      ['documentation', 'Choice'],
      ['documentation', 'Fork'],
      ['documentation', 'Some'],
      ['documentation', 'Race'],
      ['documentation', 'Nested'],
      ['plainWait', 'Race'],
      ['label', 'Choice'],
    );
  });
});

describe('warnings: edges with no form in the script', () => {
  // `Ring1` and `Ring2` forward to each other, so the walk comes back round.
  it('drops an arrival at a ring of one-way gateways', async () => {
    const ir = minimalProcess(
      [start('S'), user('A'), gateway('Ring1'), gateway('Ring2'), end('E')],
      [
        edge('S', 'A'),
        edge('S', 'Ring1'),
        edge('A', 'E'),
        ...chain('Ring1', 'Ring2', 'Ring1'),
      ],
    );
    const ring = printDsl([ir]);

    expect(ring.source).toContain(
      `${UNSTRUCTURED_MARKER} (dropped edge into Ring1)`,
    );
    expect(ring.source).not.toContain('goto Ring');
    // The ring is reached from the jump and again from the closing sweep.
    expectReports(
      ring.warnings,
      ['degradedSplit', 'S'],
      ['droppedEdge', 'Ring1'],
      ['droppedEdge', 'Ring1'],
    );
    await printed(ir);
  });
});

describe('warnings: a split the script has no form for', () => {
  it('prints a step split whose route loops straight back to the step as a parallel block with a goto', async () => {
    const ir = minimalProcess(
      [start('S'), user('T1'), user('Cont'), end('E')],
      [...chain('S', 'T1', 'T1', 'Cont', 'E')],
    );

    const { source, warnings } = printDsl([ir]);
    const again = await reDesugar(await printed(ir));

    expect(source).toBe(
      `process p {
  start S
  user T1
  parallel {
    {
      goto T1
    }
    {
      user Cont
      end E
    }
  }
}
`,
    );
    expect(warnings).toEqual([]);
    expect(realReachability(again)).toEqual(realReachability(ir));
    expect(irToDsl(again)).toBe(source);
  });
});

describe('irToDsl: a split degraded to jumps keeps its conditions on them', () => {
  it('keeps a race off the block form when a wait routes on twice, and forks the wait itself', async () => {
    const ir = minimalProcess(
      [
        start('S'),
        { kind: 'eventBasedGateway', id: 'Race' },
        typedEvent(
          'intermediateCatchEvent',
          'C1',
          timerDef('duration', 'PT1M'),
        ),
        typedEvent('intermediateCatchEvent', 'C2', messageDef('m')),
        user('A'),
        user('B'),
        end('E'),
      ],
      [
        ...chain('S', 'Race', 'C1'),
        edge('Race', 'C2'),
        edge('C1', 'A'),
        edge('C1', 'B'),
        edge('C2', 'E'),
        edge('A', 'E'),
        edge('B', 'E'),
      ],
    );
    const { source, warnings } = printDsl([ir]);

    expect(source).toContain(
      `${UNSTRUCTURED_MARKER} (split Race degraded to jumps; was event-based)`,
    );
    expect(source).toContain(
      `${UNSTRUCTURED_MARKER} (split C1 degraded to jumps; was parallel)`,
    );
    expectReports(warnings, ['degradedSplit', 'Race'], ['degradedSplit', 'C1']);
    await printed(ir);
  });
});

describe('irToDsl: a split with no route out', () => {
  it.each([
    [
      'a parallel split ends the run there, as the script does',
      'parallelGateway',
      'ends the run here',
    ],
    [
      'an inclusive split stops the model with an error',
      'inclusiveGateway',
      'stops the run with an error',
    ],
    [
      'a wait with nothing to wait for holds the model forever',
      'eventBasedGateway',
      'waits here forever',
    ],
    [
      'an exclusive split keeps the model from deploying',
      'exclusiveGateway',
      'refuses to deploy',
    ],
  ] as const)('%s', async (_title, kind, says) => {
    const ir = minimalProcess(
      [start('S'), { kind, id: 'G' }],
      [edge('S', 'G')],
    );
    const { source, warnings } = printDsl([ir]);

    expect(source).toBe('process p {\n  start S\n}\n');
    expectReports(warnings, ['emptySplit', 'G']);
    expect(warnings[0]!.message).toContain(says);
    await printed(ir);
  });
});

describe('irToDsl: a parallel join with no route out', () => {
  // Red when the join reports itself as left out, or claims the engine ends
  // the run where the rebuilt process goes on.
  it('prints as the join of its block and says the rebuilt path goes on after it', async () => {
    const ir = minimalProcess(
      [
        start('S'),
        gateway('X', 'FZ'),
        { kind: 'parallelGateway', id: 'F' },
        task('A'),
        task('B'),
        { kind: 'parallelGateway', id: 'J' },
        task('Z'),
        end('E'),
      ],
      [
        edge('S', 'X'),
        edge('X', 'F', { condition: '${x}' }),
        edge('X', 'Z', { id: 'FZ' }),
        ...chain('Z', 'E'),
        edge('F', 'A'),
        edge('F', 'B'),
        edge('A', 'J'),
        edge('B', 'J'),
      ],
    );
    const { source, warnings } = printDsl([ir]);

    expect(bodyOf(source)).toBe(
      [
        'process p {',
        '  start S',
        '  if (x) {',
        '    parallel {',
        '      {',
        '        step A',
        '      }',
        '      {',
        '        step B',
        '      }',
        '    }',
        '  }',
        '  step Z',
        '  end E',
        '}',
        '',
      ].join('\n'),
    );
    expect(warnings).toEqual([
      {
        elementId: 'J',
        category: 'degradedSplit',
        message:
          "parallel gateway 'J' has no route out, and the script goes on after the block it joins\n" +
          "note: the engine ends the path at 'J', so the run is the same only where the rebuilt path ends right after the block, with no enclosing join waiting for it",
      },
    ]);
    await printed(ir);
  });
});

describe('irToDsl: a route with no condition at an exclusive split', () => {
  // Operaton takes the first route in document order that carries no condition
  // or one that holds, so a `true` head keeps an early one in its place.
  it.each<
    [title: string, split: FlowElement, routes: SequenceFlow[], body: string[]]
  >([
    [
      'listed before a conditioned route, it heads the chain as true',
      gateway('G'),
      [edge('G', 'A'), edge('G', 'B', { condition: '${x > 5}' })],
      [
        '  if (true) {',
        '    user A',
        '  } else if (x > 5) {',
        '    user B',
        '  }',
        '  end E',
      ],
    ],
    [
      'listed between two conditioned routes, it heads its place as true',
      gateway('G'),
      [
        edge('G', 'B', { condition: '${x > 5}' }),
        edge('G', 'A'),
        edge('G', 'C', { condition: '${x > 9}' }),
      ],
      [
        '  if (x > 5) {',
        '    user B',
        '  } else if (true) {',
        '    user A',
        '  } else if (x > 9) {',
        '    user C',
        '  }',
        '  end E',
      ],
    ],
    [
      'listed last, it is the continuation as drawn',
      gateway('G'),
      [edge('G', 'B', { condition: '${x > 5}' }), edge('G', 'A')],
      [
        '  if (x > 5) {',
        '    user B',
        '  } else {',
        '    user A',
        '  }',
        '  end E',
      ],
    ],
    [
      'named as the default, it is tried last wherever it is listed',
      gateway('G', 'F_A'),
      [
        edge('G', 'A', { id: 'F_A' }),
        edge('G', 'B', { condition: '${x > 5}' }),
      ],
      [
        '  if (x > 5) {',
        '    user B',
        '  } else {',
        '    user A',
        '  }',
        '  end E',
      ],
    ],
  ])('%s', async (_, split, routes, body) => {
    const steps = routes.map((f) => f.targetRef);
    const ir = minimalProcess(
      [start('S'), split, ...steps.map(user), end('E')],
      [edge('S', 'G'), ...routes, ...steps.map((id) => edge(id, 'E'))],
    );
    const { source, warnings } = printDsl([ir]);

    expect(bodyOf(source)).toBe(
      ['process p {', '  start S', ...body, '}', ''].join('\n'),
    );
    expect(warnings).toEqual([]);
    expect(irToDsl(await reDesugar(await printed(ir)))).toBe(source);
  });
});

describe('irToDsl: a split that routes back into itself', () => {
  it.each([
    [
      'a plain route back beside a weighed way on',
      gateway('G'),
      [edge('G', 'G'), edge('G', 'A', { condition: '${go}' })],
      '  if (true) {\n' +
        `    ${UNSTRUCTURED_MARKER} (dropped edge into G)\n` +
        '  } else if (go) {\n' +
        '  }\n',
      [['droppedEdge', 'G']],
    ],
    [
      'a weighed route back beside the fallback',
      gateway('G', 'F_on'),
      [
        edge('G', 'G', { condition: '${again}' }),
        edge('G', 'A', { id: 'F_on' }),
      ],
      '  if (again) {\n' +
        `    ${UNSTRUCTURED_MARKER} (dropped edge into G)\n` +
        '  }\n',
      [['droppedEdge', 'G']],
    ],
  ] as const)(
    '%s prints the marker rather than a loop',
    async (_title, split, routes, chain, reports) => {
      const ir = minimalProcess(
        [start('S'), split, user('A'), end('E')],
        [edge('S', 'G'), ...routes, edge('A', 'E')],
      );
      const { source, warnings } = printDsl([ir]);

      expect(bodyOf(source)).toBe(
        'process p {\n  start S\n' + chain + '  user A\n  end E\n}\n',
      );
      expectReports(warnings, ...reports);
      await printed(ir);
    },
  );
});

describe('irToDsl: a jump into a branch of a fork or a race', () => {
  it('reports the jump the script refuses, from the sibling branch it was printed in', async () => {
    // The first branch walks `B` inline, so the second jumps across the branch border.
    const ir = minimalProcess(
      [
        start('S'),
        { kind: 'parallelGateway', id: 'Fork' },
        gateway('X'),
        user('A'),
        user('B'),
        { kind: 'parallelGateway', id: 'Join' },
        end('E'),
      ],
      [
        ...chain('S', 'Fork', 'X'),
        edge('X', 'A', { condition: '${a}' }),
        edge('X', 'B', { condition: '${b}' }),
        edge('A', 'Join'),
        ...chain('Fork', 'B', 'Join', 'E'),
      ],
    );
    const { source, warnings } = printDsl([ir]);

    expect(bodyOf(source)).toBe(
      'process p {\n' +
        '  start S\n' +
        '  parallel {\n' +
        '    {\n' +
        '      if (a) {\n' +
        '        user A\n' +
        '      } else if (b) {\n' +
        '        user B\n' +
        '      } else fail\n' +
        '    }\n' +
        '    {\n' +
        '      goto B\n' +
        '    }\n' +
        '  }\n' +
        '  end E\n' +
        '}\n',
    );
    expectReports(warnings, ['crossBranchJump', 'B']);
    const errors = (await validate(source)).diagnostics
      .filter((d) => d.severity === 1)
      .map((d) =>
        typeof d.message === 'string' ? d.message : d.message.value,
      );
    expect(errors).toEqual([
      expect.stringContaining("'goto B' jumps into a branch of a 'parallel'"),
    ]);
  });

  it('says nothing about a jump written inside the branch it lands in', async () => {
    const ir = minimalProcess(
      [
        start('S'),
        { kind: 'parallelGateway', id: 'Fork' },
        gateway('Head'),
        user('A'),
        gateway('Again', 'F_out'),
        user('Retry'),
        user('B'),
        { kind: 'parallelGateway', id: 'Join' },
        end('E'),
      ],
      [
        ...chain('S', 'Fork', 'Head', 'A', 'Again'),
        edge('Again', 'Retry', { condition: '${retry}' }),
        edge('Retry', 'Head'),
        edge('Again', 'Join', { id: 'F_out' }),
        ...chain('Fork', 'B', 'Join', 'E'),
      ],
    );
    const { source, warnings } = printDsl([ir]);

    expect(source).toContain('        user Retry\n        goto A\n');
    expect(warnings).toEqual([]);
    await printed(ir);
  });
});

describe('irToDsl: a branch walk stops where the block comes back together', () => {
  // The post-dominator queries miss every one of these shapes.
  it.each([
    [
      'a do-while prints back as written',
      `process p {
  start S
  do {
    user W
  } while (count < 10)
  end E
}
`,
    ],
    [
      'a throw guard with no else prints the continuation after it at the body level, no gateway named',
      `process p {
  error BOOM
  start S
  service Pre(class: "x.Pre")
  if (amount > 1000) {
    throw error(BOOM)
  }
  service Post(class: "x.Post")
  end Done
}
`,
    ],
    [
      'a throw guard inside a loop body keeps the statement after it inside the loop',
      `process p {
  error X
  start S
  while (retries < 3) {
    service A(class: "x.A")
    if (retries < 1) {
      throw error(X)
    }
    service B(class: "x.B")
  }
  end Done
}
`,
    ],
    [
      'a fork with a throwing branch prints the throw inline and the continuation after the block',
      `process p {
  error BOOM(message: "it broke")
  start Begin
  parallel {
    {
      service A(label: "a", class: "x.A")
    }
    {
      throw error(BOOM)
    }
  }
  end Finish
}
`,
    ],
    [
      'a fork whose ending branch runs a step first still joins the survivor at the merge',
      `process p {
  start Begin
  parallel {
    {
      user A
    }
    {
      user B
      end Abandoned terminate
    }
  }
  end Finish
}
`,
    ],
    [
      'a fork whose surviving branches each hold a nested fork resumes after the outer join, not the first inner one',
      `process p {
  error BOOM(message: "it broke")
  start Begin
  parallel {
    {
      parallel {
        {
          service A(label: "a", class: "x.A")
        }
        {
          service B(label: "b", class: "x.B")
        }
      }
    }
    {
      parallel {
        {
          service C(label: "c", class: "x.C")
        }
        {
          service D(label: "d", class: "x.D")
        }
      }
    }
    {
      throw error(BOOM)
    }
  }
  end Finish
}
`,
    ],
    [
      'a race with empty branches into a step that loops on itself prints the step after the block',
      `process p {
  await {
    message("M") {
    }
    timer("PT1H") {
    }
  }
  user A
  goto A
}
`,
    ],
    [
      'a race whose branch holds a throw guard stops at the merge, and the end prints after the block',
      `process p {
  await {
    timer("PT1H") {
      if (c) {
        throw message("PaymentDone")
      }
    }
    timer("PT2H") {
    }
  }
  end Done
}
`,
    ],
    [
      'an if chain with an ending branch, an empty branch and an else chain keeps the else, and the implicit end stays unwritten',
      `process onboarding {
  subprocess Sub4 {
    if (true) {
      end Done7
    } else if (true) {
    } else {
      service Approve10(class: "org.acme.Audit")
    }
  }
}
`,
    ],
    [
      'a fork branch holding an empty if with an ending else stops at the join, not at the else',
      `process p {
  parallel {
    {
      if (c) {
      } else {
        end X
      }
    }
    {
      user B
    }
  }
  end Done
}
`,
    ],
    [
      'a fork whose fallback runs straight into the join beside a nested fork and an ending branch takes that join',
      `process p {
  parallel {
    if (a) {
      parallel {
        if (b) {
          user P
        }
        if (c) {
          user Q
        }
      }
    }
    if (d) {
      end X
    }
  }
  end Done
}
`,
    ],
    [
      'an if whose one branch runs on to the implicit end beside two that end keeps the end unwritten',
      `process p {
  if (b) {
    user A
  } else if (c) {
    user B
    end D
  } else {
    user C
    end E
  }
}
`,
    ],
    [
      'an if over a parallel beside two ending branches that share a step stops at its own join, not at that step',
      `process p {
  if (b) {
    parallel {
      {
        user A1
      }
      {
        user A2
      }
    }
  } else if (c) {
    user B
    end D
  } else {
    user C
    goto B
  }
}
`,
    ],
    [
      'an if over a parallel beside an ending else keeps the join settings on the parallel',
      `process p {
  if (b) {
    parallel (joinAsyncBefore: true) {
      {
        user A1
      }
      {
        user A2
      }
    }
  } else {
    end E
  }
}
`,
    ],
    [
      'an if with an ending else whose branch holds a nested if stops at its own join, not at the nested one',
      `process p {
  if (c) {
    user A
    if (b) {
      user B1
    }
    user A2
  } else {
    end X
  }
}
`,
    ],
    [
      'a race whose one branch ends and whose other runs on to the implicit end keeps that branch whole',
      `process p {
  await {
    message("M") {
      if (x) {
        emit message("PaymentDone")
      } else {
        user Charge
      }
      step Approve
    }
    timer("P3D") {
      user Archive
      end Done terminate
    }
  }
}
`,
    ],
  ] as const)('%s', async (_title, source) => {
    const ir = await reDesugar(source);
    expect(bodyOf(await expectIdempotent(ir))).toEqual(source);
    expect(printDsl([ir]).warnings).toEqual([]);
  });

  // `P` is upstream of the split, so it is no merge of it.
  it.each([
    [
      'an if whose branch and following chain both jump back to the step above the split',
      `process p {
  var a: any
  user P
  if (a) {
    user A
    goto P
  }
  user B
  goto P
}
`,
    ],
    [
      'an if whose two branches both jump back to the step above the split',
      `process p {
  var a: any
  user P
  if (a) {
    user A
    goto P
  } else {
    user B
    goto P
  }
}
`,
    ],
  ] as const)(
    '%s prints as the guard clause, with the jump back outside the block',
    async (_title, authored) => {
      const ir = await reDesugar(authored);
      const source = await printed(ir);
      expect(bodyOf(source)).toEqual(
        `process p {
  user P
  if (a) {
    goto A
  }
  user B
  goto P
  user A
  goto P
}
`,
      );
      expect(printDsl([ir]).warnings).toEqual([]);
      expect(realReachability(await reDesugar(source))).toEqual(
        realReachability(ir),
      );
    },
  );
});

describe('irToDsl: an event sub-process a flow edge leads into', () => {
  it('is refused as malformed, the import turning the flow down ahead of it', () => {
    const ir = minimalProcess(
      [start('S'), eventHandler('H', 'H_Start', messageDef('m'))],
      [edge('S', 'H')],
    );

    expect(() => printDsl([ir])).toThrow(/flow edge/);
  });
});

describe('warnings: a condition the script has nowhere to write', () => {
  const oneWeighedRouteIr = (source: FlowElement, target = 'A'): BpmnProcess =>
    minimalProcess(
      [start('S'), source, user('A'), end('E')],
      [
        edge('S', source.id),
        edge(source.id, target, { condition: '${approved}' }),
        edge(target, 'E'),
      ],
    );

  it.each([
    [
      'a fork that opens every route',
      { kind: 'parallelGateway', id: 'G' },
      'unweighedBranch',
    ],
    [
      'a wait that takes the first to resolve',
      { kind: 'eventBasedGateway', id: 'G' },
      'raceCondition',
    ],
  ] as const)(
    'reports the condition on the one route out of %s',
    async (_title, node, report) => {
      const ir = oneWeighedRouteIr(node);
      const { source, warnings } = printDsl([ir]);

      expect(bodyOf(source)).not.toContain('approved');
      expectReports(
        warnings,
        ...(node.kind === 'eventBasedGateway'
          ? ([['plainWait', node.id]] as const)
          : []),
        [report, node.id],
      );
      await printed(ir);
    },
  );

  it.each([
    ['an exclusive split keeps it as an if', 'exclusiveGateway', true, []],
    [
      'an inclusive split reports a run that goes on elsewhere',
      'inclusiveGateway',
      false,
      [['divertedRun', 'Split']],
    ],
  ] as const)(
    'a weighed route beside a fallback that closes a loop: %s',
    async (_title, kind, keepsIf, reports) => {
      const ir = loopIntoSplitIr(
        { kind, id: 'Split', defaultFlowId: 'Flow_again' },
        { id: 'Flow_again' },
        { condition: '${settled}' },
      );
      const { source, warnings } = printDsl([ir]);

      expect(source).toContain('while (again) {');
      expect(bodyOf(source).includes('settled')).toBe(keepsIf);
      expectReports(warnings, ...reports);
      await printed(ir);
    },
  );

  it('keeps the run that goes on elsewhere off a split whose fallback is weighed', () => {
    const { warnings } = printDsl([
      loopIntoSplitIr(
        gateway('Split', 'Flow_again'),
        { id: 'Flow_again', condition: '${retry}' },
        { condition: '${settled}' },
      ),
    ]);

    expectReports(
      warnings,
      ['choiceFallbackCondition', 'Split'],
      ['droppedEdge', 'Loop'],
    );
  });

  it('reports it on a route the walk never reaches, which has no place after the end', async () => {
    const ir = minimalProcess(
      [start('S'), user('A'), end('E')],
      [
        ...chain('S', 'A', 'E'),
        edge('Detached', 'A', { condition: '${approved}' }),
      ],
    );
    const { source, warnings } = printDsl([ir]);

    expect(source).not.toContain('goto A');
    expect(source).toContain('(dropped edge into A)');
    expect(bodyOf(source)).not.toContain('approved');
    expectReports(
      warnings,
      ['droppedFlowCondition', 'Detached'],
      ['droppedEdge', 'A'],
    );
    await printed(ir);
  });
});

describe('a route Operaton fails on when its condition is false', () => {
  const shapes = (
    process: BpmnProcess,
  ): [string, (string | null)[], boolean][] =>
    process.flowElements
      .filter(isGateway)
      .map((g) => [
        g.kind,
        process.sequenceFlows
          .filter((f) => f.sourceRef === g.id)
          .map((f) =>
            typeof f.conditionExpression === 'string'
              ? f.conditionExpression
              : (f.conditionExpression?.code ?? null),
          ),
        'defaultFlowId' in g && g.defaultFlowId !== undefined,
      ]);

  // The guard compiles to an inclusive split with one route and a join.
  const guard = (condition: string): ReturnType<typeof shapes> => [
    ['inclusiveGateway', [condition], false],
    ['exclusiveGateway', [null], false],
  ];

  type Row = [
    title: string,
    ir: BpmnProcess,
    body: string[],
    gateways: ReturnType<typeof shapes>,
  ];

  const rows: Row[] = [
    [
      'the only route out of a step prints as its one route, with no gateway',
      minimalProcess(
        [start('S'), user('A'), user('B'), end('E')],
        [
          edge('S', 'A'),
          edge('A', 'B', { condition: '${ok}' }),
          edge('B', 'E'),
        ],
      ),
      [
        '  start S',
        '  user A then {',
        '    if (ok) {',
        '    }',
        '  }',
        '  user B',
        '  end E',
      ],
      [],
    ],
    [
      'a do-while exit prints as a guard after the loop',
      minimalProcess(
        [start('S'), user('A'), gateway('G'), user('B'), end('E')],
        [
          edge('S', 'A'),
          edge('A', 'G'),
          edge('G', 'A', { condition: '${again}' }),
          edge('G', 'B', { condition: '${done}' }),
          edge('B', 'E'),
        ],
      ),
      [
        '  start S',
        '  do {',
        '    user A',
        '  } while (again)',
        '  if (done) {',
        '  } else fail',
        '  user B',
        '  end E',
      ],
      [['exclusiveGateway', ['${again}', null], true], ...guard('${done}')],
    ],
    [
      'two nested loops whose exits are both conditioned print one guard after each loop',
      minimalProcess(
        [
          start('S'),
          user('A'),
          user('B'),
          gateway('G2'),
          gateway('G1'),
          end('E'),
        ],
        [
          edge('S', 'A'),
          edge('A', 'B'),
          edge('B', 'G2'),
          edge('G2', 'B', { condition: '${c2}' }),
          edge('G2', 'G1', { condition: '${d2}' }),
          edge('G1', 'A', { condition: '${c1}' }),
          edge('G1', 'E', { condition: '${d1}' }),
        ],
      ),
      [
        '  start S',
        '  do {',
        '    user A',
        '    do {',
        '      user B',
        '    } while (c2)',
        '    if (d2) {',
        '    } else fail',
        '  } while (c1)',
        '  if (d1) {',
        '  } else fail',
        '  end E',
      ],
      [
        ['exclusiveGateway', ['${c2}', null], true],
        ...guard('${d2}'),
        ['exclusiveGateway', ['${c1}', null], true],
        ...guard('${d1}'),
      ],
    ],
    [
      'a script condition on a step prints as the route fence',
      minimalProcess(
        [start('S'), user('A'), user('B'), end('E')],
        [
          edge('S', 'A'),
          {
            ...edge('A', 'B'),
            conditionExpression: scriptValue('groovy', 'x > 1'),
          },
          edge('B', 'E'),
        ],
      ),
      [
        '  start S',
        '  user A then {',
        '    if (```groovy x > 1```) {',
        '    }',
        '  }',
        '  user B',
        '  end E',
      ],
      [],
    ],
    [
      'the only route out of a start event prints as a guard after it',
      minimalProcess(
        [start('S'), user('A'), end('E')],
        [edge('S', 'A', { condition: '${ok}' }), edge('A', 'E')],
      ),
      ['  start S', '  if (ok) {', '  } else fail', '  user A', '  end E'],
      guard('${ok}'),
    ],
    [
      'the only route out of a catch event prints as a guard after it',
      minimalProcess(
        [
          start('S'),
          typedEvent('intermediateCatchEvent', 'W', messageDef('m')),
          user('A'),
          end('E'),
        ],
        [
          edge('S', 'W'),
          edge('W', 'A', { condition: '${ok}' }),
          edge('A', 'E'),
        ],
      ),
      [
        '  start S',
        '  await message W("m")',
        '  if (ok) {',
        '  } else fail',
        '  user A',
        '  end E',
      ],
      guard('${ok}'),
    ],
    [
      'the only route out of a one-way exclusive gateway prints as a guard',
      minimalProcess(
        [start('S'), user('A'), gateway('G'), user('B'), end('E')],
        [
          edge('S', 'A'),
          edge('A', 'G'),
          edge('G', 'B', { condition: '${ok}' }),
          edge('B', 'E'),
        ],
      ),
      [
        '  start S',
        '  user A',
        '  if (ok) {',
        '  } else fail',
        '  user B',
        '  end E',
      ],
      guard('${ok}'),
    ],
    [
      'a loop exit into a step already printed jumps from inside the guard',
      minimalProcess(
        [start('S'), user('X'), user('A'), gateway('G')],
        [
          edge('S', 'X'),
          edge('X', 'A'),
          edge('A', 'G'),
          edge('G', 'A', { condition: '${again}' }),
          edge('G', 'X', { condition: '${redo}' }),
        ],
      ),
      [
        '  start S',
        '  user X',
        '  do {',
        '    user A',
        '  } while (again)',
        '  if (redo) {',
        '    goto X',
        '  } else fail',
      ],
      [
        ['exclusiveGateway', ['${again}', null], true],
        ['inclusiveGateway', ['${redo}'], false],
      ],
    ],
    [
      'a split naming a fallback it has no route for prints its only route as a guard',
      minimalProcess(
        [
          start('S'),
          user('A'),
          { kind: 'exclusiveGateway', id: 'G', defaultFlowId: 'Flow_absent' },
          user('B'),
          end('E'),
        ],
        [
          edge('S', 'A'),
          edge('A', 'G'),
          edge('G', 'B', { condition: '${ok}' }),
          edge('B', 'E'),
        ],
      ),
      [
        '  start S',
        '  user A',
        '  if (ok) {',
        '  } else fail',
        '  user B',
        '  end E',
      ],
      guard('${ok}'),
    ],
    [
      'the only route out of a single-route inclusive gateway prints as a guard',
      minimalProcess(
        [
          start('S'),
          user('A'),
          { kind: 'inclusiveGateway', id: 'G' },
          user('B'),
          end('E'),
        ],
        [
          edge('S', 'A'),
          edge('A', 'G'),
          edge('G', 'B', { condition: '${ok}' }),
          edge('B', 'E'),
        ],
      ),
      [
        '  start S',
        '  user A',
        '  if (ok) {',
        '  } else fail',
        '  user B',
        '  end E',
      ],
      guard('${ok}'),
    ],
  ];

  it.each(rows)('%s', async (_title, ir, body, gateways) => {
    const { source, warnings } = printDsl([ir]);

    expect(bodyOf(source)).toBe(['process p {', ...body, '}', ''].join('\n'));
    expect(warnings).toEqual([]);
    expect(shapes(await reDesugar(await printed(ir)))).toEqual(gateways);
  });

  it.each([
    [
      "a step's route with a take listener carries it in the head of its branch",
      user('A'),
      [
        '  start S',
        '  user A then {',
        '    if (ok) {',
        '      on take(class: "com.acme.Take")',
        '    }',
        '  }',
        '  user B',
        '  end E',
      ],
      [],
    ],
    [
      "a gateway's route with a take listener carries it inside the guard",
      gateway('A'),
      [
        '  start S',
        '  if (ok) {',
        '    on take(class: "com.acme.Take")',
        '  } else fail',
        '  user B',
        '  end E',
      ],
      [],
    ],
  ] as const)('%s', async (_title, source, body, reports) => {
    const ir = minimalProcess(
      [start('S'), source, user('B'), end('E')],
      [
        edge('S', source.id),
        {
          ...edge(source.id, 'B', { condition: '${ok}' }),
          takeListeners: [{ kind: 'class', className: 'com.acme.Take' }],
        },
        edge('B', 'E'),
      ],
    );
    const { source: dsl, warnings } = printDsl([ir]);

    expect(bodyOf(dsl)).toBe(['process p {', ...body, '}', ''].join('\n'));
    expectReports(warnings, ...reports);
    await printed(ir);
  });

  it.each(rows)(
    '%s, and the guard prints back unchanged',
    async (_title, ir) => {
      const first = await printed(ir);
      const compiled = await irToXml([await reDesugar(first)]);
      const {
        processes: [imported],
      } = await xmlToIr(compiled);

      expect(printDsl([imported!]).source).toBe(first);
      expect(printDsl([imported!]).warnings).toEqual([]);
    },
  );
});

describe('a route the engine never takes', () => {
  const droppedRoutes = (id: string): PrintWarning => ({
    elementId: id,
    category: 'droppedEdge',
    message:
      `routes after the unconditioned route of gateway '${id}' were not written\n` +
      'note: Operaton takes the first route without a condition, so the routes after it never run',
  });
  const droppedFallback = (id: string): PrintWarning => ({
    elementId: id,
    category: 'defaultFlow',
    message:
      `the fallback of gateway '${id}' was not written\n` +
      'note: a branch without a condition always runs, so the fallback never does',
  });
  // No branch carries a condition, so the rebuilt block joins as a parallel one.
  const changedJoin = (id: string): PrintWarning => ({
    elementId: id,
    category: 'changedJoin',
    message:
      `inclusive gateway '${id}' was printed as the join of a 'parallel' block\n` +
      `note: the rebuilt join waits for every branch, so a branch an interrupting boundary event leads away leaves it waiting forever, where '${id}' goes on`,
  });
  const plainWait = (id: string): PrintWarning => ({
    elementId: id,
    category: 'foldedGateway',
    message:
      `gateway '${id}' with one branch was written as a plain wait\n` +
      'note: an instance waiting there shows the event as its current step, where the original shows the gateway',
  });

  // `A` runs before the gateway, so a route back to it is reached without that route.
  const choice = (...routes: [target: string, condition?: string][]) => {
    const targets = routes.map(([target]) => target);
    const steps = ['B', 'C', 'D'].filter((id) => targets.includes(id));
    return minimalProcess(
      [
        start('S'),
        user('A'),
        gateway('G'),
        ...steps.map((id) => user(id)),
        end('E1'),
        end('E2'),
      ],
      [
        ...chain('S', 'A', 'G'),
        ...routes.map(([target, condition]) =>
          edge('G', target, condition === undefined ? {} : { condition }),
        ),
        ...steps.map((id) => edge(id, id === 'B' ? 'E1' : 'E2')),
      ],
    );
  };

  const fork = (fallback: 'A' | 'D') =>
    minimalProcess(
      [
        start('S'),
        user('A'),
        { kind: 'inclusiveGateway', id: 'G', defaultFlowId: 'Flow_default' },
        { kind: 'inclusiveGateway', id: 'J' },
        user('B'),
        user('C'),
        ...(fallback === 'D' ? [user('D')] : []),
        end('E'),
      ],
      [
        ...chain('S', 'A', 'G'),
        edge('G', 'B'),
        edge('G', 'C'),
        edge('G', fallback, { id: 'Flow_default' }),
        edge('B', 'J'),
        edge('C', 'J'),
        ...(fallback === 'D' ? [edge('D', 'J')] : []),
        edge('J', 'E'),
      ],
    );

  const wait = (definition: CatchEventDefinition) =>
    minimalProcess(
      [
        start('S'),
        { kind: 'eventBasedGateway', id: 'R' },
        typedEvent('intermediateCatchEvent', 'W', definition),
        end('E'),
      ],
      chain('S', 'R', 'W', 'E'),
    );

  type Row = [
    title: string,
    ir: BpmnProcess,
    body: string[],
    warnings: PrintWarning[],
  ];

  const rows: Row[] = [
    [
      'the routes after the first unconditioned route of an exclusive gateway are dropped when their steps are reached another way',
      choice(['B', '${c}'], ['C'], ['A', '${again}']),
      [
        '  start S',
        '  user A',
        '  if (c) {',
        '    user B',
        '    end E1',
        '  }',
        '  user C',
        '  end E2',
      ],
      [droppedRoutes('G')],
    ],
    [
      'the routes after the first unconditioned route stay when a step is reached only through them',
      choice(['B', '${c}'], ['C'], ['D', '${d}']),
      [
        '  start S',
        '  user A',
        '  if (c) {',
        '    user B',
        '    end E1',
        '  } else if (true) {',
        '    user C',
        '  } else if (d) {',
        '    user D',
        '  }',
        '  end E2',
      ],
      [],
    ],
    [
      'the fallback of an inclusive gateway is dropped when its step is reached another way',
      fork('A'),
      [
        '  start S',
        '  user A',
        '  parallel {',
        '    {',
        '      user B',
        '    }',
        '    {',
        '      user C',
        '    }',
        '  }',
        '  end E',
      ],
      [droppedFallback('G'), changedJoin('J')],
    ],
    [
      'the fallback of an inclusive gateway stays, with a true condition on the branches beside it, when only it reaches a step',
      fork('D'),
      [
        '  start S',
        '  user A',
        '  parallel {',
        '    if (true) {',
        '      user B',
        '    }',
        '    if (true) {',
        '      user C',
        '    }',
        '    else {',
        '      user D',
        '    }',
        '  }',
        '  end E',
      ],
      [],
    ],
  ];

  it.each(rows)('%s', async (_title, ir, body, warnings) => {
    const { source, warnings: reported } = printDsl([ir]);

    expect(bodyOf(source)).toBe(['process p {', ...body, '}', ''].join('\n'));
    expect(reported).toEqual(warnings);
    await printed(ir);
  });

  it.each(rows)(
    '%s, and the print reads back unchanged',
    async (_title, ir) => {
      const first = await printed(ir);
      const compiled = await irToXml([await reDesugar(first)]);
      const {
        processes: [imported],
      } = await xmlToIr(compiled);

      expect(bodyOf(printDsl([imported!]).source)).toBe(bodyOf(first));
    },
  );

  it.each<[title: string, definition: CatchEventDefinition, trigger: string]>([
    ['a message wait', messageDef('Paid'), '  await message W("Paid")'],
    ['a timer wait', timerDef('duration', 'PT1H'), '  await timer W("PT1H")'],
    [
      'a condition wait',
      conditionDef('${x > 1}'),
      '  await condition W(x > 1)',
    ],
  ])(
    'an event-based gateway with one branch prints as a plain wait and says so: %s',
    async (_title, definition, trigger) => {
      const ir = wait(definition);
      const { source, warnings } = printDsl([ir]);

      expect(bodyOf(source)).toBe(
        ['process p {', '  start S', trigger, '  end E', '}', ''].join('\n'),
      );
      expect(warnings).toEqual([plainWait('R')]);
      await printed(ir);
    },
  );
});

const DEFAULT_FLOW_ID = 'Flow_Gateway_p_1_fork_default';

// Desugared `parallel { if (amount > 10000) { user Audit } { user Record } }`, the fallback placed per `fallback`.
function inclusiveIr(
  fallback: 'branch' | 'join' | 'none' | 'all-conditioned' | 'second-branch',
  fallbackCondition?: string,
): BpmnProcess {
  const third = fallback === 'branch';
  const named = fallback !== 'none' && fallback !== 'all-conditioned';
  const defaultEdge = {
    id: DEFAULT_FLOW_ID,
    ...(fallbackCondition === undefined
      ? {}
      : { condition: fallbackCondition }),
  };
  const recordEdge =
    fallback === 'second-branch'
      ? defaultEdge
      : fallback === 'all-conditioned'
        ? { condition: '${urgent}' }
        : {};
  return minimalProcess(
    [
      start('S'),
      {
        kind: 'inclusiveGateway',
        id: 'Gateway_p_1_fork',
        ...(named ? { defaultFlowId: DEFAULT_FLOW_ID } : {}),
      },
      { kind: 'inclusiveGateway', id: 'Gateway_p_1_join' },
      user('Audit'),
      user('Record'),
      ...(third ? [user('Triage') as FlowElement] : []),
      end('E'),
    ],
    [
      edge('S', 'Gateway_p_1_fork'),
      edge('Gateway_p_1_fork', 'Audit', { condition: '${amount > 10000}' }),
      edge('Audit', 'Gateway_p_1_join'),
      edge('Gateway_p_1_fork', 'Record', recordEdge),
      edge('Record', 'Gateway_p_1_join'),
      ...(third
        ? [
            edge('Gateway_p_1_fork', 'Triage', defaultEdge),
            edge('Triage', 'Gateway_p_1_join'),
          ]
        : []),
      ...(fallback === 'join'
        ? [edge('Gateway_p_1_fork', 'Gateway_p_1_join', defaultEdge)]
        : []),
      edge('Gateway_p_1_join', 'E'),
    ],
  );
}

// Where the token ends, the rebuild must not draw a flow on to a join, a loop
// head or the next statement: the print writes `stop` right after the step.
describe('a step where the token ends prints a stop right after it', () => {
  const sub = (id: string, elements: FlowElement[], flows: SequenceFlow[]) =>
    ({
      kind: 'subProcess',
      id,
      flowElements: elements,
      sequenceFlows: flows,
    }) as const;

  /** What the compiled script draws out of `id`, minted ids unified. */
  const flowsOut = (container: FlowContainer, id: string): string[] => [
    ...container.sequenceFlows
      .filter((f) => f.sourceRef === id)
      .map((f) => normId(f.targetRef)),
    ...container.flowElements.flatMap((el) =>
      el.kind === 'subProcess' ? flowsOut(el, id) : [],
    ),
  ];

  // `G` branches on `a`; the route through `A` ends at `X`, the rest meets at `C`.
  const thenBlock = minimalProcess(
    [
      start('S'),
      gateway('G', 'Flow_default'),
      user('A'),
      user('X'),
      user('B'),
      user('C'),
      end('E'),
    ],
    [
      edge('S', 'G'),
      edge('G', 'A', { condition: '${a}' }),
      edge('G', 'B', { id: 'Flow_default' }),
      edge('A', 'X'),
      edge('B', 'C'),
      edge('C', 'E'),
    ],
  );
  const twoDeadEnds = minimalProcess(
    [
      start('S'),
      gateway('G', 'Flow_default'),
      user('A'),
      user('X1'),
      user('B'),
      user('X2'),
      user('C'),
      end('E'),
    ],
    [
      edge('S', 'G'),
      edge('G', 'A', { condition: '${a}' }),
      edge('G', 'B', { condition: '${b}' }),
      edge('G', 'C', { id: 'Flow_default' }),
      edge('A', 'X1'),
      edge('B', 'X2'),
      edge('C', 'E'),
    ],
  );

  it.each([
    [
      'a then-block ending in a step stops inside the block',
      thenBlock,
      [
        '  start S',
        '  if (a) {',
        '    user A',
        '    user X',
        '    stop',
        '  }',
        '  user B',
        '  user C',
        '  end E',
      ],
      { X: [] },
    ],
    [
      'two such steps each stop inside their own block',
      twoDeadEnds,
      [
        '  start S',
        '  if (a) {',
        '    user A',
        '    user X1',
        '    stop',
        '  } else if (b) {',
        '    user B',
        '    user X2',
        '    stop',
        '  }',
        '  user C',
        '  end E',
      ],
      { X1: [], X2: [] },
    ],
    [
      'a step ending the whole body stops it',
      minimalProcess(
        [start('S'), user('A'), user('X')],
        [edge('S', 'A'), edge('A', 'X')],
      ),
      ['  start S', '  user A', '  user X', '  stop'],
      { X: [] },
    ],
    [
      'a step ending a then-block stops inside its sub-process',
      minimalProcess(
        [
          start('S'),
          sub(
            'Sub',
            [
              start('SubS'),
              gateway('G', 'Flow_default'),
              user('A'),
              user('X'),
              user('B'),
              end('SubE'),
            ],
            [
              edge('SubS', 'G'),
              edge('G', 'A', { condition: '${a}' }),
              edge('G', 'B', { id: 'Flow_default' }),
              edge('A', 'X'),
              edge('B', 'SubE'),
            ],
          ),
          end('E'),
        ],
        [edge('S', 'Sub'), edge('Sub', 'E')],
      ),
      [
        '  start S',
        '  subprocess Sub {',
        '    start SubS',
        '    if (a) {',
        '      user A',
        '      user X',
        '      stop',
        '    }',
        '    user B',
        '    end SubE',
        '  }',
        '  end E',
      ],
      { X: [] },
    ],
    [
      'two steps ending the token print inside their branches when the choice ends the body',
      minimalProcess(
        [
          start('S'),
          gateway('G', 'Flow_default'),
          user('A'),
          user('X1'),
          user('B'),
          user('X2'),
        ],
        [
          edge('S', 'G'),
          edge('G', 'A', { condition: '${a}' }),
          edge('G', 'B', { id: 'Flow_default' }),
          edge('A', 'X1'),
          edge('B', 'X2'),
        ],
      ),
      [
        '  start S',
        '  if (a) {',
        '    user A',
        '    user X1',
        '    stop',
        '  }',
        '  user B',
        '  user X2',
        '  stop',
      ],
      { X1: [], X2: [] },
    ],
    [
      'a step ending a block of a boundary handler stays in the handler',
      minimalProcess(
        [
          start('S'),
          user('U'),
          boundaryEvent('BT', 'U', timerDef('duration', 'PT1H')),
          gateway('G', 'Flow_default'),
          user('H1'),
          user('X'),
          user('H2'),
          end('E'),
          end('E2'),
        ],
        [
          edge('S', 'U'),
          edge('U', 'E'),
          edge('BT', 'G'),
          edge('G', 'H1', { condition: '${a}' }),
          edge('G', 'H2', { id: 'Flow_default' }),
          edge('H1', 'X'),
          edge('H2', 'E2'),
        ],
      ),
      [
        '  start S',
        '  user U',
        '  end E',
        '  on U: timer("PT1H") {',
        '    if (a) {',
        '      user H1',
        '      user X',
        '      stop',
        '    }',
        '    user H2',
        '    end E2',
        '  }',
      ],
      { X: [] },
    ],
    [
      'a step that hosts the handler leading back to it stops outside that handler',
      minimalProcess(
        [
          start('S'),
          gateway('G0', 'Flow_default0'),
          user('A'),
          user('T'),
          boundaryEvent('BT', 'T', timerDef('duration', 'PT1H')),
          gateway('G1', 'Flow_default1'),
          user('X'),
          end('E'),
        ],
        [
          edge('S', 'G0'),
          edge('G0', 'A', { condition: '${c}' }),
          edge('G0', 'X', { id: 'Flow_default0' }),
          edge('A', 'T'),
          edge('BT', 'G1'),
          edge('G1', 'X', { condition: '${d}' }),
          edge('G1', 'T', { id: 'Flow_default1' }),
          edge('X', 'E'),
        ],
      ),
      [
        '  start S',
        '  if (c) {',
        '    user A',
        '    user T',
        '    stop',
        '  }',
        '  user X',
        '  end E',
        '  on T: timer("PT1H") {',
        '    if (d) {',
        '      goto X',
        '    }',
        '    goto T',
        '  }',
      ],
      {},
    ],
  ] satisfies [string, BpmnProcess, string[], Record<string, string[]>][])(
    '%s',
    async (_title, ir, body, dead) => {
      const { source, warnings } = printDsl([ir]);
      const declared = source
        .split('\n')
        .filter((line) => !line.startsWith('  var '));

      expect(declared).toEqual(['process p {', ...body, '}', '']);
      expect(warnings).toEqual([]);
      const compiled = await reDesugar(await printed(ir));
      for (const [id, targets] of Object.entries(dead)) {
        expect(flowsOut(compiled, id), `flows out of ${id}`).toEqual(targets);
      }
    },
  );
});

describe('no statement prints after one that never falls through', () => {
  // Every route of the first split ends or returns, and the second split's
  // exit is where the walk would resume.
  const ir = minimalProcess(
    [
      start('S'),
      user('A'),
      gateway('G1'),
      user('B'),
      gateway('G2'),
      end('E1'),
      end('E2'),
    ],
    [
      edge('S', 'A'),
      edge('A', 'G1'),
      edge('G1', 'E1', { condition: '${o == "r"}' }),
      edge('G1', 'B', { condition: '${o == "f"}' }),
      edge('B', 'G2'),
      edge('G2', 'E2', { condition: '${f}' }),
      edge('G2', 'A'),
    ],
  );

  it('an if-chain whose branches all end or jump is followed by nothing', async () => {
    const { source, warnings } = printDsl([ir]);

    expect(source).toBe(
      [
        'process p {',
        '  var f: any',
        '  var o: any',
        '  start S',
        '  user A',
        '  if (o == "r") {',
        '    end E1',
        '  } else if (o == "f") {',
        '    user B',
        '    if (f) {',
        '      end E2',
        '    }',
        '    goto A',
        '  } else fail',
        '}',
        '',
      ].join('\n'),
    );
    expect(warnings).toEqual([]);
    await printed(ir);
  });
});

describe('where the printed flow ends', () => {
  it.each([
    ['a step', ['user A'], false],
    ['a jump', ['user A', 'goto B'], true],
    ['an end event', ['user A', 'end E'], true],
    ['a thrown error', ['user A', 'throw error Boom'], true],
    ['a stop', ['user A', 'stop'], true],
    [
      'an if whose branches both stop',
      ['if (a) {', '  user A', '  stop', '} else {', '  user B', '  stop', '}'],
      true,
    ],
    [
      'a parallel block whose branches both stop',
      [
        'parallel {',
        '  {',
        '    user A',
        '    stop',
        '  }',
        '  {',
        '    user B',
        '    stop',
        '  }',
        '}',
      ],
      true,
    ],
    ['a link throw', ['emit link("X")'], true],
    ['a message throw', ['emit message("X")'], false],
    ['an empty body', [], false],
    ['a comment after a jump', ['goto A', '// note'], true],
    ['a handler after a jump', ['goto A', 'on error {', '  end H', '}'], true],
    ['an if without else', ['if (a) {', '  goto A', '}'], false],
    [
      'an if whose branches all jump',
      ['if (a) {', '  goto A', '} else {', '  end E', '}'],
      true,
    ],
    [
      'an if whose else fails and whose branches end',
      ['if (a) {', '  goto A', '} else if (b) {', '  end E', '} else fail'],
      true,
    ],
    [
      'an if with one branch that falls',
      ['if (a) {', '  goto A', '} else {', '  user B', '}'],
      false,
    ],
    ['an if with an empty branch', ['if (a) {', '} else fail'], false],
    [
      'an if whose branch ends in a nested chain',
      ['if (a) {', '  if (b) {', '    goto A', '  } else fail', '} else fail'],
      true,
    ],
    [
      'an if carrying listeners ahead of its body',
      ['if (a) {', '  on take(class: "X")', '} {', '  goto A', '} else fail'],
      true,
    ],
    [
      'a parallel block whose branches end',
      [
        'parallel {',
        '  {',
        '    goto A',
        '  }',
        '  {',
        '    user B',
        '    end E',
        '  }',
        '}',
      ],
      true,
    ],
    [
      'a parallel block with one falling branch',
      [
        'parallel {',
        '  {',
        '    goto A',
        '  }',
        '  {',
        '    user B',
        '  }',
        '}',
      ],
      false,
    ],
    [
      'a parallel block with every branch conditioned',
      [
        'parallel {',
        '  if (a) {',
        '    goto A',
        '  }',
        '  if (b) {',
        '    end E',
        '  }',
        '}',
      ],
      false,
    ],
    [
      'a parallel block with every branch conditioned and an else fail',
      [
        'parallel {',
        '  if (a) {',
        '    goto A',
        '  }',
        '  if (b) {',
        '    end E',
        '  }',
        '  else fail',
        '}',
      ],
      true,
    ],
    [
      'an await block whose branches end',
      [
        'await {',
        '  timer("PT1H") {',
        '    goto A',
        '  }',
        '  signal("go") {',
        '    end E',
        '  }',
        '}',
      ],
      true,
    ],
    ['a do-while whose body ends', ['do {', '  goto A', '} while (a)'], true],
    ['a while loop', ['while (a) {', '  goto A', '}'], false],
  ] satisfies [string, string[], boolean][])(
    '%s',
    async (_title, lines, ends) => {
      expect(endsTheFlow(lines)).toBe(ends);

      // The validator reads the same shape from the syntax tree, and reports
      // a step after it exactly when the flow cannot reach the step.
      const source = [
        'process p {',
        '  var a: any',
        '  var b: any',
        '  start S',
        ...lines.map((line) => `  ${line}`),
        '  user Z',
        '}',
        '',
      ].join('\n');
      const checked = await validate(source);
      expect(checked.document.parseResult.parserErrors).toEqual([]);
      const unreachable = checked.diagnostics
        .map((d) =>
          typeof d.message === 'string' ? d.message : d.message.value,
        )
        .filter((message) => message.startsWith('this step can never run'));
      expect(unreachable.length > 0).toBe(ends);
    },
  );
});

describe('a condition the validator would refuse as non-boolean prints as written', () => {
  // `Pruefung` is declared by the form field, so the validator knows its type.
  const typed = (type: FormField['type'], condition: string) =>
    minimalProcess(
      [
        start('S'),
        {
          kind: 'userTask',
          id: 'U',
          formFields: [{ id: 'Pruefung', type }],
          loop: { cardinality: '2', completionCondition: condition },
        },
        gateway('G', 'Flow_default'),
        user('A'),
        user('B'),
        end('E'),
      ],
      [
        edge('S', 'U'),
        edge('U', 'G'),
        edge('G', 'A', { condition }),
        edge('G', 'B', { id: 'Flow_default' }),
        edge('A', 'E'),
        edge('B', 'E'),
      ],
    );

  it.each([
    [
      'a text field read alone stays a raw template',
      'string',
      '#{Pruefung}',
      '"#{Pruefung}"',
    ],
    [
      'a number field read alone stays a raw template',
      'number',
      '#{Pruefung}',
      '"#{Pruefung}"',
    ],
    [
      'a date field read alone stays a raw template',
      'date',
      '${Pruefung}',
      '"${Pruefung}"',
    ],
    [
      'an arithmetic sum stays a raw template',
      'boolean',
      '${1 + 2}',
      '"${1 + 2}"',
    ],
    [
      'a ternary with no boolean arm stays a raw template',
      'boolean',
      '${Pruefung ? 1 : 2}',
      '"${Pruefung ? 1 : 2}"',
    ],
    [
      'a boolean field read alone prints as a bare variable',
      'boolean',
      '#{Pruefung}',
      'Pruefung',
    ],
    [
      'a text field compared with a literal prints as a bare comparison',
      'string',
      '#{Pruefung == "ja"}',
      'Pruefung == "ja"',
    ],
  ] as const)('%s', async (_title, type, condition, written) => {
    const dsl = await printed(typed(type, condition));

    expect(dsl).toContain(`  if (${written}) {`);
    expect(dsl).toContain(`user U for 2 until (${written})`);
    const route = (await reDesugar(dsl)).sequenceFlows.find(
      (f) => f.targetRef === 'A',
    )!;
    const body = (text: string) => text.replace(/^[$#]\{(.*)\}$/, '$1');
    expect(body(route.conditionExpression as string)).toBe(body(condition));
  });
});

describe('irToDsl: conditioned parallel branches', () => {
  const block = (declared: string, ...branches: string[]): string =>
    'process p {\n' +
    declared +
    '  start S\n' +
    '  parallel {\n' +
    '    if (amount > 10000) {\n' +
    '      user Audit\n' +
    '    }\n' +
    branches.join('') +
    '  }\n' +
    '  end E\n' +
    '}\n';
  const plainRecord = '    {\n      user Record\n    }\n';
  const trueRecord = '    if (true) {\n      user Record\n    }\n';
  const withTrueRecord = (ir: BpmnProcess): BpmnProcess => ({
    ...ir,
    sequenceFlows: ir.sequenceFlows.map((f) =>
      f.targetRef === 'Record' && f.sourceRef === 'Gateway_p_1_fork'
        ? { ...f, conditionExpression: '${true}' }
        : f,
    ),
  });
  const elseRecord = '    else {\n      user Record\n    }\n';
  const elseTriage = '    else {\n      user Triage\n    }\n';
  const AMOUNT = '  var amount: any\n';

  it.each<
    [
      title: string,
      ir: BpmnProcess,
      source: string,
      reports: (readonly [keyof typeof REPORT, string])[],
      lowersTo: BpmnProcess,
      refused: (keyof typeof MODEL_REFUSAL)[],
    ]
  >([
    [
      'heads the unconditioned branch beside a fallback only it can reach with a true condition, so the else is one the script accepts',
      inclusiveIr('branch'),
      block(AMOUNT, trueRecord, elseTriage),
      [],
      withTrueRecord(inclusiveIr('branch')),
      [],
    ],
    [
      'leaves out the fallback that runs straight into the merge, being one a branch without a condition keeps from ever running, and says so',
      inclusiveIr('join'),
      block(AMOUNT, plainRecord),
      [['droppedFallback', 'Gateway_p_1_fork']],
      inclusiveIr('none'),
      [],
    ],
    [
      'prints one weighed branch beside a bare fallback as the block with an else, and reports nothing',
      inclusiveIr('second-branch'),
      block(AMOUNT, elseRecord),
      [],
      inclusiveIr('second-branch'),
      [],
    ],
    [
      'says nothing about a fallback while one branch is unconditioned, that branch being taken whatever the conditions do',
      inclusiveIr('none'),
      block(AMOUNT, plainRecord),
      [],
      inclusiveIr('none'),
      [],
    ],
    [
      "closes a fork whose every branch is conditioned and whose model names no fallback with 'else fail', and reports nothing",
      inclusiveIr('all-conditioned'),
      block(
        '  var amount: any\n  var urgent: any\n',
        '    if (urgent) {\n      user Record\n    }\n    else fail\n',
      ),
      [],
      inclusiveIr('all-conditioned'),
      [],
    ],
    [
      'writes a fallback the model weighs as the fallback, keeping it off a run of its own, and reports the condition it leaves out',
      inclusiveIr('second-branch', '${urgent}'),
      block('  var amount: any\n  var urgent: any\n', elseRecord),
      [['forkFallbackCondition', 'Gateway_p_1_fork']],
      inclusiveIr('second-branch'),
      [],
    ],
    [
      'leaves out a weighed fallback that runs straight into the merge with the condition it carries, and says the fallback was not written',
      inclusiveIr('join', '${late}'),
      block('  var amount: any\n  var late: any\n', plainRecord),
      [['droppedFallback', 'Gateway_p_1_fork']],
      inclusiveIr('none'),
      [],
    ],
    [
      'heads the unconditioned branch beside a weighed fallback with a true condition and reports the condition it leaves out',
      inclusiveIr('branch', '${late}'),
      block('  var amount: any\n  var late: any\n', trueRecord, elseTriage),
      [['forkFallbackCondition', 'Gateway_p_1_fork']],
      withTrueRecord(inclusiveIr('branch')),
      [],
    ],
  ])('%s', async (_title, ir, source, reports, lowersTo, refused) => {
    const print = printDsl([ir]);
    expect(print.source).toBe(source);
    expectReports(print.warnings, ...reports);

    const back = await reDesugar(await printed(ir, ...refused));
    expect(elementMultiset(back)).toEqual(elementMultiset(lowersTo));
    expect(edgeMultiset(back)).toEqual(edgeMultiset(lowersTo));
  });

  it('keeps a conditioned branch that runs straight into the merge as an empty block', async () => {
    const ir = minimalProcess(
      [
        start('S'),
        {
          kind: 'inclusiveGateway',
          id: 'Gateway_p_1_fork',
          defaultFlowId: DEFAULT_FLOW_ID,
        },
        { kind: 'inclusiveGateway', id: 'Gateway_p_1_join' },
        user('Record'),
        end('E'),
      ],
      [
        edge('S', 'Gateway_p_1_fork'),
        edge('Gateway_p_1_fork', 'Gateway_p_1_join', {
          id: 'Flow_skip',
          condition: '${amount > 10000}',
        }),
        ...chain('Gateway_p_1_fork', 'Record', 'Gateway_p_1_join'),
        edge('Gateway_p_1_fork', 'Gateway_p_1_join', { id: DEFAULT_FLOW_ID }),
        edge('Gateway_p_1_join', 'E'),
      ],
    );

    expect(await printed(ir)).toBe(
      'process p {\n' +
        '  var amount: any\n' +
        '  start S\n' +
        '  parallel {\n' +
        '    if (amount > 10000) {\n' +
        '    }\n' +
        '    {\n' +
        '      user Record\n' +
        '    }\n' +
        '  }\n' +
        '  end E\n' +
        '}\n',
    );
  });
});

describe('irToDsl: a split left with nowhere to go when no condition holds', () => {
  // Operaton stops the run there, so every route keeps its condition and the
  // split closes with `else fail`; the route the block continues at prints as
  // an empty branch.
  const invoiceIr = (
    approval: [condition: string, target: string][],
  ): BpmnProcess =>
    minimalProcess(
      [
        start('S'),
        user('Approve'),
        gateway('G'),
        user('Pay'),
        user('Review'),
        gateway('G2'),
        end('E1'),
        end('E2'),
      ],
      [
        ...chain('S', 'Approve', 'G'),
        ...approval.map(([condition, target]) =>
          edge('G', target, { condition }),
        ),
        edge('Pay', 'E1'),
        edge('Review', 'G2'),
        edge('G2', 'E2', { condition: '${!clarified}' }),
        edge('G2', 'Approve', { condition: '${clarified}' }),
      ],
    );
  it.each<
    [
      title: string,
      ir: BpmnProcess,
      body: string[],
      reports: (readonly [keyof typeof REPORT, string])[],
    ]
  >([
    [
      'overlapping conditions keep their order, and the last continues after the block behind an empty branch',
      minimalProcess(
        [start('S'), gateway('G'), user('A'), user('B'), end('EA'), end('EB')],
        [
          edge('S', 'G'),
          edge('G', 'A', { condition: '${x > 1}' }),
          edge('G', 'B', { condition: '${x > 5}' }),
          edge('A', 'EA'),
          edge('B', 'EB'),
        ],
      ),
      [
        '  start S',
        '  if (x > 1) {',
        '    user A',
        '    end EA',
        '  } else if (x > 5) {',
        '  } else fail',
        '  user B',
        '  end EB',
      ],
      [],
    ],
    [
      'an approval listed before its review continues at the review',
      invoiceIr([
        ['${approved}', 'Pay'],
        ['${!approved}', 'Review'],
      ]),
      [
        '  start S',
        '  user Approve',
        '  if (approved) {',
        '    user Pay',
        '    end E1',
        '  } else if (!approved) {',
        '  } else fail',
        '  user Review',
        '  if (!clarified) {',
        '    end E2',
        '  } else if (clarified) {',
        '  } else fail',
        '  goto Approve',
      ],
      [],
    ],
    [
      'an approval listed after its review continues at the approval',
      invoiceIr([
        ['${!approved}', 'Review'],
        ['${approved}', 'Pay'],
      ]),
      [
        '  start S',
        '  user Approve',
        '  if (!approved) {',
        '    user Review',
        '    if (!clarified) {',
        '      end E2',
        '    } else if (clarified) {',
        '      goto Approve',
        '    } else fail',
        '  } else if (approved) {',
        '  } else fail',
        '  user Pay',
        '  end E1',
      ],
      [],
    ],
    [
      'a last route into a step reached from elsewhere keeps its condition behind an empty first branch',
      minimalProcess(
        [
          start('S'),
          gateway('G0'),
          gateway('G'),
          user('A'),
          user('B'),
          end('EA'),
          end('EB'),
        ],
        [
          edge('S', 'G0'),
          edge('G0', 'B', { condition: '${p}' }),
          edge('G0', 'G'),
          edge('G', 'A', { condition: '${a}' }),
          edge('G', 'B', { condition: '${b}' }),
          edge('A', 'EA'),
          edge('B', 'EB'),
        ],
      ),
      [
        '  start S',
        '  if (p) {',
        '    goto B',
        '  }',
        '  if (a) {',
        '  } else if (b) {',
        '    goto B',
        '  } else fail',
        '  user A',
        '  end EA',
        '  user B',
        '  end EB',
      ],
      [],
    ],
  ])('%s', async (_, ir, body, reports) => {
    const { source, warnings } = printDsl([ir]);
    expect(bodyOf(source)).toBe(['process p {', ...body, '}', ''].join('\n'));
    expectReports(warnings, ...reports);
    await printed(ir);
  });

  it('reads the fallback an imported step carries, and reports only the condition on it that is weighed nowhere', async () => {
    const condition = (body: string): string =>
      `<bpmn:conditionExpression xsi:type="bpmn:tFormalExpression" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">${body}</bpmn:conditionExpression>`;
    const {
      processes: [ir],
      warnings: imported,
    } = await xmlToIr(bpmnDoc`
    <bpmn:startEvent id="S" />
    <bpmn:userTask id="Triage" default="F2" />
    <bpmn:endEvent id="E1" />
    <bpmn:endEvent id="E2" />
    <bpmn:sequenceFlow id="F0" sourceRef="S" targetRef="Triage" />
    <bpmn:sequenceFlow id="F1" sourceRef="Triage" targetRef="E1">
      ${condition('${paid}')}
    </bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="F2" sourceRef="Triage" targetRef="E2">
      ${condition('${urgent}')}
    </bpmn:sequenceFlow>`);

    expect(imported).toEqual([]);
    expect(ir.flowElements.find((e) => e.id === 'Triage')).toEqual({
      kind: 'userTask',
      id: 'Triage',
      defaultFlowId: 'F2',
    });

    const { source, warnings } = printDsl([ir]);
    expect(bodyOf(source)).toBe(
      'process p {\n' +
        '  start S\n' +
        '  user Triage then {\n' +
        '    if (paid) {\n' +
        '      end E1\n' +
        '    }\n' +
        '    else {\n' +
        '    }\n' +
        '  }\n' +
        '  end E2\n' +
        '}\n',
    );
    expectReports(warnings, ['forkFallbackCondition', 'Triage']);
    await printed(ir);
  });

  it('an empty condition body leaves two routes unconditioned, so none is resumed', async () => {
    // Operaton counts an empty body as a condition and the import refuses it,
    // so the flow's condition is removed from the imported process instead.
    const {
      processes: [withCondition],
    } = await xmlToIr(bpmnDoc`
    <bpmn:startEvent id="S" />
    <bpmn:exclusiveGateway id="G" />
    <bpmn:userTask id="A" />
    <bpmn:userTask id="B" />
    <bpmn:userTask id="C" />
    <bpmn:endEvent id="EA" />
    <bpmn:endEvent id="EB" />
    <bpmn:endEvent id="EC" />
    <bpmn:sequenceFlow id="F0" sourceRef="S" targetRef="G" />
    <bpmn:sequenceFlow id="F1" sourceRef="G" targetRef="A">
      <bpmn:conditionExpression>${'${a}'}</bpmn:conditionExpression>
    </bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="F2" sourceRef="G" targetRef="B" />
    <bpmn:sequenceFlow id="F3" sourceRef="G" targetRef="C">
      <bpmn:conditionExpression>${'${c}'}</bpmn:conditionExpression>
    </bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="FA" sourceRef="A" targetRef="EA" />
    <bpmn:sequenceFlow id="FB" sourceRef="B" targetRef="EB" />
    <bpmn:sequenceFlow id="FC" sourceRef="C" targetRef="EC" />`);
    const ir = {
      ...withCondition,
      sequenceFlows: withCondition.sequenceFlows.map((flow) => {
        const copy = { ...flow };
        if (copy.id === 'F1') delete copy.conditionExpression;
        return copy;
      }),
    };

    const { source, warnings } = printDsl([ir]);
    expect(bodyOf(source)).toBe(
      [
        'process p {',
        '  start S',
        '  if (true) {',
        '    goto A',
        '  } else if (true) {',
        '    goto B',
        '  } else if (c) {',
        '    goto C',
        '  }',
        '  user A',
        '  end EA',
        '  user B',
        '  end EB',
        '  user C',
        '  end EC',
        '}',
        '',
      ].join('\n'),
    );
    expect(warnings).toEqual([]);
    await printed(ir);
  });

  it('says nothing about an invented fallback at a step whose route back into the loop the loop already printed', async () => {
    const ir = minimalProcess(
      [
        start('S'),
        gateway('Loop'),
        user('Review'),
        user('Escalate'),
        user('Reject'),
        user('Settle'),
        end('E'),
      ],
      [
        edge('S', 'Loop'),
        edge('Loop', 'Review', { condition: '${again}' }),
        edge('Loop', 'Settle'),
        edge('Review', 'Loop'),
        edge('Review', 'Escalate', { condition: '${overdue}' }),
        edge('Review', 'Reject', { condition: '${abandoned}' }),
        edge('Escalate', 'E'),
        edge('Reject', 'E'),
        edge('Settle', 'E'),
      ],
    );
    const { source, warnings } = printDsl([ir]);

    expect(source).toContain('while (again) {');
    expectReports(warnings, ['degradedSplit', 'Review']);
    expect(warnings[0]!.message.split('\n')[0]).toBe(
      "element 'Review' was printed as jumps and its split was lost",
    );
    await printed(ir);
  });

  it.each<
    [
      title: string,
      ir: BpmnProcess,
      reports: (readonly [keyof typeof REPORT, string])[],
    ]
  >([
    [
      'says nothing about an invented fallback at a fork that opens every branch',
      minimalProcess(
        [
          start('S'),
          { kind: 'parallelGateway', id: 'Gateway_p_1_fork' },
          user('Audit'),
          user('Record'),
          { kind: 'parallelGateway', id: 'Gateway_p_1_join' },
          end('E'),
        ],
        [
          edge('S', 'Gateway_p_1_fork'),
          edge('Gateway_p_1_fork', 'Audit', { condition: '${amount > 10000}' }),
          edge('Gateway_p_1_fork', 'Record', { condition: '${urgent}' }),
          edge('Audit', 'Gateway_p_1_join'),
          ...chain('Record', 'Gateway_p_1_join', 'E'),
        ],
      ),
      [['unweighedBranch', 'Gateway_p_1_fork']],
    ],
    [
      'reports the refusal alone when the one route the loop leaves is the weighed fallback itself',
      loopIntoSplitIr(
        gateway('Pick', 'Flow_settled'),
        {},
        { id: 'Flow_settled', condition: '${settled}' },
      ),
      [['choiceFallbackCondition', 'Pick']],
    ],
  ])('%s', (_title, ir, reports) => {
    expectReports(printDsl([ir]).warnings, ...reports);
  });
});

const RACE_IR: BpmnProcess = minimalProcess(
  [
    start('S'),
    { kind: 'eventBasedGateway', id: 'Gateway_p_1_race' },
    typedEvent('intermediateCatchEvent', 'Catch_p_1_b0', messageDef('Paid')),
    typedEvent(
      'intermediateCatchEvent',
      'Catch_p_1_b1',
      timerDef('duration', 'P3D'),
    ),
    user('Ship'),
    user('Chase'),
    gateway('Gateway_p_1_join'),
    end('E'),
  ],
  [
    ...chain(
      'S',
      'Gateway_p_1_race',
      'Catch_p_1_b0',
      'Ship',
      'Gateway_p_1_join',
    ),
    ...chain(
      'Gateway_p_1_race',
      'Catch_p_1_b1',
      'Chase',
      'Gateway_p_1_join',
      'E',
    ),
  ],
);

describe('irToDsl: race', () => {
  it.each([
    [
      'a condition weighing a race branch, which the block form has nowhere to put',
      'Gateway_p_1_race',
      'Catch_p_1_b1',
      'raceCondition',
    ],
    [
      'a condition on the route from a wait into its own body, which the engine reads',
      'Catch_p_1_b0',
      'Ship',
      'droppedFlowCondition',
    ],
  ] as const)('reports %s', async (_title, sourceRef, targetRef, report) => {
    const ir: BpmnProcess = {
      ...RACE_IR,
      sequenceFlows: RACE_IR.sequenceFlows.map((f) =>
        f.sourceRef === sourceRef && f.targetRef === targetRef
          ? { ...f, conditionExpression: '${overdue}' }
          : f,
      ),
    };
    const { source, warnings } = printDsl([ir]);

    expect(bodyOf(source)).toBe(bodyOf(irToDsl(RACE_IR)));
    expectReports(warnings, [report, sourceRef]);
    await printed(ir);
  });

  it('prints a wait with no route out as an empty branch, which ends the run where the model does when nothing follows the race', async () => {
    const ir = minimalProcess(
      [
        start('S'),
        { kind: 'eventBasedGateway', id: 'Gateway_p_1_race' },
        typedEvent(
          'intermediateCatchEvent',
          'Catch_p_1_b0',
          messageDef('Paid'),
        ),
        typedEvent(
          'intermediateCatchEvent',
          'Catch_p_1_b1',
          timerDef('duration', 'P3D'),
        ),
        user('Chase'),
        end('E'),
      ],
      [
        ...chain('S', 'Gateway_p_1_race', 'Catch_p_1_b0'),
        ...chain('Gateway_p_1_race', 'Catch_p_1_b1', 'Chase', 'E'),
      ],
    );
    const { source, warnings } = printDsl([ir]);
    expect(source).toBe(
      'process p {\n' +
        '  start S\n' +
        '  await {\n' +
        '    message("Paid") {\n' +
        '    }\n' +
        '    timer("P3D") {\n' +
        '      user Chase\n' +
        '      end E\n' +
        '    }\n' +
        '  }\n' +
        '}\n',
    );
    expect(warnings).toEqual([]);
    await printed(ir);
  });

  it('degrades when a branch does not open on a wait, and loses no edge doing it', async () => {
    const ir = minimalProcess(
      [
        start('S'),
        { kind: 'eventBasedGateway', id: 'Gateway_p_1_race' },
        typedEvent(
          'intermediateCatchEvent',
          'Catch_p_1_b0',
          messageDef('Paid'),
        ),
        user('Chase'),
        end('E'),
      ],
      [
        ...chain('S', 'Gateway_p_1_race', 'Catch_p_1_b0', 'E'),
        ...chain('Gateway_p_1_race', 'Chase', 'E'),
      ],
    );
    const { source, warnings } = printDsl([ir]);

    expect(source).toBe(
      'process p {\n' +
        '  start S\n' +
        `  ${UNSTRUCTURED_MARKER} (split Gateway_p_1_race degraded to jumps; was event-based)\n` +
        '  if (true) {\n' +
        `    ${UNSTRUCTURED_MARKER} (dropped edge into Catch_p_1_b0)\n` +
        '  } else {\n' +
        '    goto Chase\n' +
        '  }\n' +
        '  await message("Paid")\n' +
        '  end E\n' +
        '  user Chase\n' +
        '  goto E\n' +
        '}\n',
    );
    expectReports(
      warnings,
      ['degradedSplit', 'Gateway_p_1_race'],
      ['droppedEdge', 'Catch_p_1_b0'],
    );
    await printed(ir);
  });
});

const listenerOn = (
  event: ExecutionListener['event'],
  className: string,
): ExecutionListener => ({
  event,
  binding: { kind: 'class', className },
});

/** Sets job settings, a label and listeners on the gateways keyed by id. */
function withJobSettings(
  ir: BpmnProcess,
  settings: Record<
    string,
    JobSettings & Pick<ExclusiveGateway, 'name' | 'executionListeners'>
  >,
): BpmnProcess {
  return {
    ...ir,
    flowElements: ir.flowElements.map((el) =>
      el.id in settings ? { ...el, ...settings[el.id] } : el,
    ),
  };
}

describe('irToDsl: gateway settings', () => {
  const LONE_PASS_THROUGH_IR: BpmnProcess = minimalProcess(
    [start('S'), gateway('G'), user('A'), end('E')],
    flowChain('S', 'G', 'A', 'E'),
  );

  // A jump into the one-way merge forwards through it to `R`.
  const PASS_THROUGH_IR: BpmnProcess = minimalProcess(
    [start('S'), user('A'), gateway('Gateway_p_9_join'), user('R'), end('E')],
    [
      ...chain('S', 'A', 'E'),
      edge('A', 'Gateway_p_9_join'),
      edge('Gateway_p_9_join', 'R'),
      edge('R', 'E'),
    ],
  );

  // Hostile input: a back edge into a parallel fork, which no goto can name.
  const GOTO_INTO_FORK_IR: BpmnProcess = minimalProcess(
    [
      start('S'),
      { kind: 'parallelGateway', id: 'Gateway_p_1_fork' },
      user('A'),
      user('B'),
      end('E'),
    ],
    [
      edge('S', 'Gateway_p_1_fork', { id: 'f0' }),
      edge('Gateway_p_1_fork', 'A', { id: 'f1' }),
      edge('Gateway_p_1_fork', 'B', { id: 'f2' }),
      edge('A', 'E', { id: 'f3' }),
      edge('B', 'Gateway_p_1_fork', { id: 'f4' }),
    ],
  );

  // The split prints as an `if`; the join's every route in prints as a jump
  // past it, so the compiler synthesizes none.
  const UNTAKEN_JOIN_IR: BpmnProcess = minimalProcess(
    [
      start('S'),
      { ...gateway('X'), name: 'Split' },
      user('A'),
      user('C'),
      gateway('M'),
      gateway('J'),
      user('B'),
      end('E'),
    ],
    [
      edge('S', 'X'),
      edge('X', 'A', { condition: '${a}' }),
      edge('X', 'C', { condition: '${c}' }),
      edge('X', 'M'),
      ...chain('A', 'J'),
      ...chain('C', 'J'),
      ...chain('M', 'J', 'B', 'E'),
    ],
  );

  const reported = (id: string) =>
    [
      ['label', id],
      ['droppedSetting', id],
      ['droppedListener', id],
    ] as const;

  it.each([
    [
      'a one-way split the flow walks through',
      LONE_PASS_THROUGH_IR,
      'G',
      reported('G'),
      [],
    ],
    [
      'a merge a branch runs through',
      PASS_THROUGH_IR,
      'Gateway_p_9_join',
      reported('Gateway_p_9_join'),
      ['parallel {'],
    ],
    [
      'a join every route jumps past, while its split keeps its label',
      UNTAKEN_JOIN_IR,
      'J',
      reported('J'),
      ['if (a) (label: "Split") {'],
    ],
    [
      'a fork degraded to jumps',
      GOTO_INTO_FORK_IR,
      'Gateway_p_1_fork',
      [
        ['degradedSplit', 'Gateway_p_1_fork'],
        ['droppedEdge', 'Gateway_p_1_fork'],
        ...reported('Gateway_p_1_fork'),
      ],
      ['if (true) {'],
    ],
  ] as const)(
    'reports the label, settings and listeners of %s once and writes none of them',
    async (_title, ir, id, reports, blockHeads) => {
      const { source, warnings } = printDsl([
        withJobSettings(ir, {
          [id]: {
            name: 'Checked',
            asyncBefore: true,
            jobPriority: '7',
            executionListeners: [listenerOn('end', 'com.acme.Audit')],
          },
        }),
      ]);

      expect(source).toBe(await printed(ir));
      expectReports(warnings, ...reports);
      expect(
        source
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => /^(if|while|do|parallel|await)\b/.test(line)),
      ).toEqual(blockHeads);
    },
  );

  it.each([
    ['a label alone', { name: 'Checked' }, [['label', 'G']] as const],
    [
      'listeners alone',
      { executionListeners: [listenerOn('start', 'com.acme.Audit')] },
      [['droppedListener', 'G']] as const,
    ],
  ])(
    'reports only what a gateway without a statement carries: %s',
    async (_title, extra, reports) => {
      const { source, warnings } = printDsl([
        withJobSettings(LONE_PASS_THROUGH_IR, { G: extra }),
      ]);

      expect(source).toBe(await printed(LONE_PASS_THROUGH_IR));
      expectReports(warnings, ...reports);
    },
  );
});

describe('irToDsl: splits whose routes reconverge on a step that is already printed or ends a loop body', () => {
  const route = (from: string, to: string, condition?: string): SequenceFlow =>
    edge(from, to, condition === undefined ? {} : { condition });
  // `W` loops through `B`, then a split reaches `W` again.
  const loop = (
    flows: SequenceFlow[],
    extra: Parameters<typeof minimalProcess>[0],
  ): BpmnProcess =>
    minimalProcess(
      [start('S'), gateway('W'), user('B'), gateway('G'), user('X'), ...extra],
      [
        route('S', 'W'),
        route('W', 'B', '${c}'),
        route('W', 'E1', '${!c}'),
        route('B', 'G'),
        ...flows,
      ],
    );

  it.each<
    [
      title: string,
      ir: BpmnProcess,
      body: string[],
      reports: (readonly [keyof typeof REPORT, string])[],
    ]
  >([
    [
      'a branch reaching a step an earlier sibling branch printed jumps to it instead of printing it again',
      minimalProcess(
        [
          start('S'),
          typedEvent('startEvent', 'S2', messageDef('M2')),
          gateway('G0'),
          gateway('G'),
          user('P'),
          user('A'),
          user('B'),
          user('Xs'),
          end('E'),
          end('E3'),
        ],
        [
          route('S', 'G0'),
          route('S2', 'Xs'),
          route('G0', 'P', '${p}'),
          route('G0', 'G', '${!p}'),
          route('P', 'Xs'),
          route('G', 'A', '${a}'),
          route('G', 'B', '${b}'),
          route('G', 'E3', '${c}'),
          route('A', 'Xs'),
          route('B', 'Xs'),
          route('Xs', 'E'),
        ],
      ),
      [
        '  start S',
        '  if (p) {',
        '    user P',
        '    user Xs',
        '    end E',
        '  } else if (!p) {',
        '  } else fail',
        '  if (a) {',
        '    user A',
        '    goto Xs',
        '  } else if (b) {',
        '    user B',
        '    goto Xs',
        '  } else if (c) {',
        '  } else fail',
        '  end E3',
        '  start S2 message("M2")',
        '  goto Xs',
      ],
      [],
    ],
    [
      'routes reaching the loop head from inside a branch of a body split end the body without a goto',
      minimalProcess(
        [
          start('S'),
          gateway('W'),
          gateway('G0'),
          gateway('G'),
          user('B'),
          user('A'),
          user('C'),
          end('E'),
        ],
        [
          route('S', 'W'),
          route('W', 'B', '${c}'),
          route('W', 'E', '${!c}'),
          route('B', 'G0'),
          route('G0', 'G', '${x}'),
          route('G0', 'A', '${y}'),
          route('G0', 'C', '${z}'),
          route('G', 'A', '${a}'),
          route('G', 'C', '${b}'),
          route('A', 'W'),
          route('C', 'W'),
        ],
      ),
      [
        '  start S',
        '  while (c) {',
        '    user B',
        '    if (x) {',
        '      if (a) {',
        '        user A',
        '      } else if (b) {',
        '        user C',
        '      } else fail',
        '    } else if (y) {',
        '      goto A',
        '    } else if (z) {',
        '      goto C',
        '    } else fail',
        '  }',
        '  if (!c) {',
        '  } else fail',
        '  end E',
      ],
      [],
    ],
    [
      'a loop branch that ends prints its end inline instead of jumping out to it',
      loop(
        [
          route('G', 'X', '${a}'),
          route('G', 'Y', '${b}'),
          route('X', 'W'),
          route('Y', 'E2'),
        ],
        [user('Y'), end('E1'), end('E2')],
      ),
      [
        '  start S',
        '  while (c) {',
        '    user B',
        '    if (a) {',
        '      user X',
        '    } else if (b) {',
        '      user Y',
        '      end E2',
        '    } else fail',
        '  }',
        '  if (!c) {',
        '  } else fail',
        '  end E1',
      ],
      [],
    ],
    [
      // The rebuild puts a minted join between the test and `T`; the end must
      // print in the branch both with and without it.
      'a loop test whose bare back edge comes first prints its conditioned end inside the branch, before the goto back',
      minimalProcess(
        [start('S'), user('T'), gateway('G'), end('E')],
        [
          route('S', 'T'),
          route('T', 'G'),
          route('G', 'T'),
          route('G', 'E', '${c}'),
        ],
      ),
      [
        '  start S',
        '  user T',
        '  if (true) {',
        '  } else if (c) {',
        '    end E',
        '  }',
        '  goto T',
      ],
      [],
    ],
    [
      'a loop test whose conditioned end comes before its bare back edge prints the end inside the branch, before the goto back',
      minimalProcess(
        [start('S'), user('T'), gateway('G'), end('E')],
        [
          route('S', 'T'),
          route('T', 'G'),
          route('G', 'E', '${d}'),
          route('G', 'T'),
        ],
      ),
      ['  start S', '  user T', '  if (d) {', '    end E', '  }', '  goto T'],
      [],
    ],
  ])('%s', async (_, ir, body, reports) => {
    const { source, warnings } = printDsl([ir]);
    expect(bodyOf(source)).toBe(['process p {', ...body, '}', ''].join('\n'));
    expectReports(warnings, ...reports);
    // The reported fallbacks add no-match routes; every route of the model stays.
    const rebuilt = await reDesugar(await printed(ir));
    const reprinted = realReachability(rebuilt);
    expect(
      [...realReachability(ir)].filter((pair) => !reprinted.has(pair)),
    ).toEqual([]);
    // A reported fallback drops its condition's `var`, so the reprint compares bodies.
    expect(bodyOf(irToDsl(rebuilt))).toBe(bodyOf(source));
  });
});

describe('irToDsl: routes on a step inside a fork branch', () => {
  // Red when the walk from the routes passes the step they meet at and hands
  // the fork's join to the routed step, which then prints as a gateway.
  it.each<[title: string, source: string, routes: string[]]>([
    [
      'routes meeting at a step print as the routes of the step before it',
      'process P { parallel { { service A(class: "a.B") then { if (x) { user X } else { user Y } } user Z } { user B } } user C }',
      ['        else {', '          user Y', '        }'],
    ],
    [
      'two conditioned routes meeting at a step print as the routes of the step before it',
      'process P { parallel { { service A(class: "a.B") then { if (x) { user X } if (y) { user Y } } user Z } { user B } } user C }',
      ['        if (y) {', '          user Y', '        }'],
    ],
  ])('%s', async (_, source, routes) => {
    const dsl = await expectIdempotent(await ir(source));
    expect(bodyOf(dsl)).toBe(
      [
        'process P {',
        '  parallel {',
        '    {',
        '      service A(class: "a.B") then {',
        '        if (x) {',
        '          user X',
        '        }',
        ...routes,
        '      }',
        '      user Z',
        '    }',
        '    {',
        '      user B',
        '    }',
        '  }',
        '  user C',
        '}',
        '',
      ].join('\n'),
    );
  });
});

describe('irToDsl: process settings, start form references, business keys and event parameters', () => {
  const PROCESS_LISTENERS: ExecutionListener[] = [
    {
      event: 'start',
      binding: {
        kind: 'class',
        className: 'com.example.Audit',
        fields: [{ name: 'level', value: 'INFO' }],
      },
    },
    { event: 'end', binding: exprBinding('${audit.done(execution)}') },
    { event: 'end', binding: scriptValue('groovy', "println 'bye'\n") },
  ];

  it.each<[title: string, ir: BpmnProcess, source: string]>([
    [
      'a form key on the start prints in its parens',
      minimalProcess(
        [
          {
            ...start('S'),
            name: 'Received',
            formKey: 'embedded:app:forms/start.html',
            initiator: 'starter',
          },
          end('E'),
        ],
        chain('S', 'E'),
      ),
      `process p {
  start S(label: "Received", formKey: "embedded:app:forms/start.html", initiator: "starter")
  end E
}
`,
    ],
    [
      'a form reference pinned to a version on the start prints its version',
      minimalProcess(
        [
          {
            ...start('S'),
            formRef: {
              key: 'start-form',
              binding: { kind: 'version', version: '3' },
            },
            asyncBefore: true,
          },
          end('E'),
        ],
        chain('S', 'E'),
      ),
      `process p {
  start S(formRef: "start-form", version: 3, asyncBefore: true)
  end E
}
`,
    ],
    [
      'the process priorities print in the header after the tasklist flag',
      {
        ...minimalProcess([start('S'), end('E')], chain('S', 'E')),
        isStartableInTasklist: false,
        jobPriority: '10',
        taskPriority: '${p}',
      },
      `process p(isStartableInTasklist: false, jobPriority: 10, taskPriority: "\${p}") {
  start S
  end E
}
`,
    ],
    [
      'process listeners print under the header as a step prints its own',
      {
        ...minimalProcess([start('S'), end('E')], chain('S', 'E')),
        executionListeners: PROCESS_LISTENERS,
      },
      `process p {
  on start(class: "com.example.Audit") {
    field level = "INFO"
  }
  on end(expression: "\${audit.done(execution)}")
  on end \`\`\`groovy
println 'bye'
\`\`\`
  start S
  end E
}
`,
    ],
    [
      'a business key field opens its settings on a start form and on a user task form',
      minimalProcess(
        [
          {
            ...start('S'),
            formFields: [
              {
                id: 'customer',
                type: 'string',
                businessKey: true,
                constraints: [{ name: 'required' }],
              },
              { id: 'note', type: 'string' },
            ],
          },
          {
            ...user('Review'),
            formFields: [{ id: 'orderId', type: 'number', businessKey: true }],
          },
          end('E'),
        ],
        chain('S', 'Review', 'E'),
      ),
      `process p {
  start S {
    form {
      customer: string (businessKey: true, required: true)
      note: string
    }
  }
  user Review {
    form {
      orderId: number (businessKey: true)
    }
  }
  end E
}
`,
    ],
    [
      'an input parameter on an end prints in its block',
      minimalProcess(
        [
          start('S'),
          {
            ...end('E'),
            inputParameters: [ioParam('outcome', textValue('${result}'))],
          },
        ],
        chain('S', 'E'),
      ),
      `process p {
  start S
  end E {
    input outcome = "\${result}"
  }
}
`,
    ],
    [
      'input and output parameters on an emit print in its block',
      around({
        ...typedEvent('intermediateThrowEvent', 'Notify', messageDef('Ping')),
        inputParameters: [ioParam('orderId', textValue('${order.id}'))],
        outputParameters: [ioParam('sent', textValue('true'))],
      }),
      `process p {
  start S
  emit message Notify("Ping") {
    input orderId = "\${order.id}"
    output sent = "true"
  }
  end E
}
`,
    ],
    [
      'an output parameter on an await prints in its block',
      around({
        ...typedEvent(
          'intermediateCatchEvent',
          'Catch_p_1',
          messageDef('Paid'),
        ),
        outputParameters: [ioParam('amount', textValue('${payment.amount}'))],
      }),
      `process p {
  start S
  await message("Paid") {
    output amount = "\${payment.amount}"
  }
  end E
}
`,
    ],
    [
      'an input parameter on a race branch prints in the branch head',
      minimalProcess(
        [
          start('S'),
          { kind: 'eventBasedGateway', id: 'Gateway_p_1_race' },
          {
            ...typedEvent(
              'intermediateCatchEvent',
              'Catch_p_1_b0',
              messageDef('Paid'),
            ),
            inputParameters: [ioParam('due', textValue('${order.due}'))],
          },
          typedEvent(
            'intermediateCatchEvent',
            'Catch_p_1_b1',
            timerDef('duration', 'P3D'),
          ),
          user('Ship'),
          user('Chase'),
        ],
        [
          ...chain('S', 'Gateway_p_1_race', 'Catch_p_1_b0', 'Ship'),
          ...chain('Gateway_p_1_race', 'Catch_p_1_b1', 'Chase'),
        ],
      ),
      `process p {
  start S
  await {
    message("Paid") {
      input due = "\${order.due}"
    } {
      user Ship
      stop
    }
    timer("P3D") {
      user Chase
      stop
    }
  }
}
`,
    ],
  ])(
    '%s, and the print re-parses without an error',
    async (_title, ir, source) => {
      expect(await printed(ir)).toBe(source);
    },
  );

  it.each<[title: string, ir: BpmnProcess, source: string]>([
    [
      'a form key on a start',
      backEdgeIr({ formKey: 'embedded:app:forms/start.html' }),
      `process p {
  start StartEvent_p(formKey: "embedded:app:forms/start.html")
  user A
  goto StartEvent_p
}
`,
    ],
    [
      'an input parameter on an end',
      jumpToEndIr({
        inputParameters: [ioParam('outcome', textValue('${result}'))],
      }),
      `process p {
  start S
  user A
  parallel {
    {
      goto EndEvent_p
    }
    {
      user B
      goto EndEvent_p
    }
  }
  end EndEvent_p {
    input outcome = "\${result}"
  }
}
`,
    ],
  ])(
    '%s with a minted id keeps the line a jump lands on',
    async (_title, ir, source) => {
      expect(await printed(ir, 'mintedId')).toBe(source);
    },
  );

  it('prints process listeners under the header in model order, ahead of code and variable declarations', async () => {
    const ir: BpmnProcess = {
      ...minimalProcess(
        [
          start('S'),
          gateway('G'),
          user('A'),
          { ...end('Failed'), eventDefinition: errorDef('REJECTED') },
        ],
        [
          ...chain('S', 'G'),
          edge('G', 'A', { condition: '${approved}' }),
          edge('G', 'Failed', { condition: '${!approved}' }),
        ],
      ),
      executionListeners: [
        { event: 'end', binding: classBinding('com.example.Close') },
        { event: 'start', binding: classBinding('com.example.Open') },
      ],
    };
    const lines = (await printed(ir)).split('\n');
    expect(lines.slice(0, 5)).toEqual([
      'process p {',
      '  on end(class: "com.example.Close")',
      '  on start(class: "com.example.Open")',
      '  error REJECTED',
      '  var approved: any',
    ]);
  });
});

it('a form reference on a start whose form Operaton never parses prints back as authored', async () => {
  const source = `process P {
  start S
  start A message("MA", formRef: "a")
  start B message("MB", formRef: "b", binding: latest, version: 2)
  start C message("MC", formKey: "k", formRef: "c", binding: deployment)
  end E
}
`;
  const doc = await parse(source);
  expect(await printed(onlyProcess(astToIr(doc.parseResult.value)))).toBe(
    source,
  );
});

it('a document of several processes prints as consecutive blocks one blank line apart, that compile back to the same document', async () => {
  const doc = await parse(`
    process First {
      error PF
      user a_b
      user c
      throw error(PF)
    }
    process Second {
      user a
      if (ok) { user b_c } else { user d }
    }
  `);
  expect(doc.parseResult.parserErrors).toEqual([]);
  const document = astToIr(doc.parseResult.value);

  const { source, warnings } = printDsl(document);
  expect(warnings).toEqual([]);
  expect(source).toBe(`process First {
  error PF
  user a_b
  user c
  throw error(PF)
}

process Second {
  var ok: any
  user a
  if (ok) {
    user b_c
  } else {
    user d
  }
}
`);

  const reparsed = await parse(source);
  expect(reparsed.parseResult.parserErrors).toEqual([]);
  expect(
    (await validate(source)).diagnostics.filter((d) => d.severity === 1),
  ).toEqual([]);
  const rebuilt = astToIr(reparsed.parseResult.value);
  expect(rebuilt).toEqual(document);
  expect(printDsl(rebuilt).source).toBe(source);
});

describe('irToDsl: script conditions', () => {
  // Replaces every flow and conditional-event condition, sub-processes included.
  function mapConditions(
    container: FlowContainer,
    f: (c: ConditionValue) => ConditionValue,
  ): void {
    for (const flow of container.sequenceFlows) {
      if (flow.conditionExpression !== undefined) {
        flow.conditionExpression = f(flow.conditionExpression);
      }
    }
    for (const el of container.flowElements) {
      if (
        'eventDefinition' in el &&
        el.eventDefinition?.kind === 'conditional'
      ) {
        el.eventDefinition.condition = f(el.eventDefinition.condition);
      }
      if (el.kind === 'subProcess') mapConditions(el, f);
    }
  }

  const scriptConditionsOf = (process: BpmnProcess): ConditionValue[] => {
    const found: ConditionValue[] = [];
    mapConditions(process, (c) => {
      if (typeof c !== 'string') found.push(c);
      return c;
    });
    return found;
  };

  // Compiles a UEL source, then swaps each listed body for its script.
  async function withScripts(
    source: string,
    scripts: Record<string, ConditionValue>,
  ): Promise<BpmnProcess> {
    const process = await ir(source);
    mapConditions(process, (c) =>
      typeof c === 'string' ? (scripts[c] ?? c) : c,
    );
    return process;
  }

  async function fenceBodies(source: string): Promise<string[]> {
    const doc = await parse(source);
    expect(doc.parseResult.parserErrors).toEqual([]);
    return AstUtils.streamAst(doc.parseResult.value)
      .filter(isScriptLiteral)
      .map((node) =>
        node.resource === undefined
          ? node.body
          : `${node.body} from ${node.resource}`,
      )
      .toArray();
  }

  const groovy = (code: string) => scriptValue('groovy', code);

  it.each<
    [
      title: string,
      source: string,
      scripts: Record<string, ConditionValue>,
      printedLines: string[],
      bodies: string[],
    ]
  >([
    [
      'a one-line flow condition prints inline in the head, its documentation after it',
      'process p {\n  start S\n  if (ok, conditionDocumentation: "d") { user A } else { user B }\n  end E\n}',
      { '${ok}': groovy('amount > (100) && x{') },
      [
        'process p {',
        '  start S',
        '  if (```groovy amount > (100) && x{```, conditionDocumentation: "d") {',
        '    user A',
        '  } else {',
        '    user B',
        '  }',
        '  end E',
        '}',
        '',
      ],
      ['```groovy amount > (100) && x{```'],
    ],
    [
      'a multi-line flow condition prints as a block fence',
      'process p {\n  start S\n  if (ok) { user A } else { user B }\n  end E\n}',
      { '${ok}': groovy('def a = 1\na > 0') },
      [
        'process p {',
        '  start S',
        '  if (```groovy\ndef a = 1\na > 0```) {',
        '    user A',
        '  } else {',
        '    user B',
        '  }',
        '  end E',
        '}',
        '',
      ],
      ['```groovy\ndef a = 1\na > 0```'],
    ],
    [
      'a loaded flow condition prints its empty fence and path',
      'process p {\n  start S\n  if (ok) { user A } else { user B }\n  end E\n}',
      { '${ok}': { ...groovy(''), resource: 'deployment://c.groovy' } },
      [
        'process p {',
        '  start S',
        '  if (```groovy``` from "deployment://c.groovy") {',
        '    user A',
        '  } else {',
        '    user B',
        '  }',
        '  end E',
        '}',
        '',
      ],
      ['```groovy``` from deployment://c.groovy'],
    ],
    [
      'a multi-line else-if condition prints as a block fence',
      'process p {\n  start S\n  if (a) { user A } else if (b) { user B } else { user C }\n  end E\n}',
      { '${b}': groovy('b\n  && c') },
      [
        'process p {',
        '  var a: any',
        '  start S',
        '  if (a) {',
        '    user A',
        '  } else if (```groovy\nb\n  && c```) {',
        '    user B',
        '  } else {',
        '    user C',
        '  }',
        '  end E',
        '}',
        '',
      ],
      ['```groovy\nb\n  && c```'],
    ],
    [
      'a while exit prints inline',
      'process p {\n  start S\n  while (more) { user A }\n  end E\n}',
      { '${more}': groovy('more()') },
      [
        'process p {',
        '  start S',
        '  while (```groovy more()```) {',
        '    user A',
        '  }',
        '  end E',
        '}',
        '',
      ],
      ['```groovy more()```'],
    ],
    [
      'a multi-line conditional catch prints as a block fence',
      'process p {\n  start S\n  await condition(x > 1)\n  end E\n}',
      { '${x > 1}': groovy('x\n> 1') },
      [
        'process p {',
        '  start S',
        '  await condition(```groovy\nx\n> 1```)',
        '  end E',
        '}',
        '',
      ],
      ['```groovy\nx\n> 1```'],
    ],
    [
      'a conditional boundary prints inline',
      'process p {\n  start S\n  user T\n  end E\n  on T: condition(stale) {\n    user F\n  }\n}',
      { '${stale}': groovy('stale') },
      [
        'process p {',
        '  start S',
        '  user T',
        '  end E',
        '  on T: condition(```groovy stale```) {',
        '    user F',
        '  }',
        '}',
        '',
      ],
      ['```groovy stale```'],
    ],
  ])('%s', async (_title, source, scripts, printedLines, bodies) => {
    const dsl = irToDsl(await withScripts(source, scripts));

    expect(dsl).toBe(printedLines.join('\n'));
    expect(await fenceBodies(dsl)).toEqual(bodies);
    expect((await validate(dsl)).diagnostics).toEqual([]);
    expect(scriptConditionsOf(await ir(dsl))).toEqual(Object.values(scripts));
  });

  it.each([
    ['a mixed-case name keeps its case', 'JavaScript'],
    ['an alias keeps its short name', 'py'],
    ['an unknown language', 'lxs'],
  ])(
    'every fence prints the language exactly as written and compiles back to it: %s',
    async (_title, format) => {
      const script = scriptValue(format, 'x');
      const process = minimalProcess(
        [
          start('S'),
          {
            ...scriptTask('Sc', format, 'x'),
            executionListeners: [{ event: 'end', binding: script }],
            inputParameters: [ioParam('a', script)],
          },
          typedEvent('intermediateCatchEvent', 'W', {
            kind: 'conditional',
            condition: script,
          }),
          end('E'),
        ],
        chain('S', 'Sc', 'W', 'E'),
      );
      const dsl = irToDsl(process);

      expect(
        [...dsl.matchAll(/```(\S+)[\s\S]*?```/g)].map((m) => m[1]),
      ).toEqual([format, format, format, format]);
      expect((await parse(dsl)).parseResult.parserErrors).toEqual([]);
      expect(
        (
          byId(await ir(dsl), 'Sc') as Extract<
            FlowElement,
            { kind: 'scriptTask' }
          >
        ).format,
      ).toBe(format);
    },
  );

  it('a warning quoting a script condition shows its code', () => {
    const process = minimalProcess(
      [start('S'), gateway('Split', 'Flow_B'), user('A'), user('B'), end('E')],
      [
        edge('S', 'Split'),
        edge('Split', 'A', { condition: '${a}' }),
        {
          ...edge('Split', 'B', { id: 'Flow_B' }),
          conditionExpression: groovy('b\n  && c'),
        },
        edge('A', 'E'),
        edge('B', 'E'),
      ],
    );

    expect(printDsl([process]).warnings).toEqual([
      {
        elementId: 'Split',
        category: 'defaultFlow',
        message:
          "condition 'b\\n  && c' on the fallback of exclusive gateway 'Split' was dropped\n" +
          'note: an exclusive gateway takes one route, and the engine refuses to deploy one whose fallback is weighed, so the original process does not deploy, while the rebuilt one deploys and runs',
      },
    ]);
  });
});

const diagnosticTexts = async (source: string): Promise<string[]> =>
  (await validate(source)).diagnostics.map((d) =>
    typeof d.message === 'string' ? d.message : d.message.value,
  );

describe('irToDsl: the history time to live', () => {
  it('prints none for a process without one and leaves out the default, each process on its own', async () => {
    const rows = [
      ['a process without one states none', undefined],
      ['the default the compiler writes is left out', HISTORY_TIME_TO_LIVE],
      ['any other value prints quoted', 'P7D'],
    ] as const;
    const [first, ...others] = rows.map(([, ttl], i): BpmnProcess => {
      const { historyTimeToLive: _default, ...rest } = processIr(
        `p${i}`,
        [start(`S${i}`), user(`A${i}`), end(`E${i}`)],
        chain(`S${i}`, `A${i}`, `E${i}`),
      );
      return ttl === undefined ? rest : { ...rest, historyTimeToLive: ttl };
    });

    const { source, warnings } = printDsl([first!, ...others]);

    expect(source.split('\n').filter((l) => l.startsWith('process'))).toEqual([
      'process p0(historyTimeToLive: none) {',
      'process p1 {',
      'process p2(historyTimeToLive: "P7D") {',
    ]);
    expect(warnings).toEqual([]);
    expect(await diagnosticTexts(source)).toEqual([
      NO_HISTORY_TIME_TO_LIVE_MESSAGE,
    ]);
    const doc = await parse(source);
    expect(
      astToIr(doc.parseResult.value).map((p) => p.historyTimeToLive),
    ).toEqual(rows.map(([, ttl]) => ttl));
  });
});

describe('irToDsl: a conditional trigger prints its narrowing settings', () => {
  const NO_EFFECT_ON_START =
    "setting 'variableEvents' has no effect on a process start";
  const body = (inner: string): string =>
    `process p {\n  var amount: any\n${inner}\n}`;

  it.each<
    [
      title: string,
      source: string,
      printedLines: string[],
      validationWarnings: string[],
    ]
  >([
    [
      'a boundary prints both settings after the condition, ahead of alongside',
      body(
        '  start S\n  user T\n  on T: condition(amount > 100, variableName: amount, variableEvents: "create, update", alongside) { user B }',
      ),
      [
        '  on T: condition(amount > 100, variableName: "amount", variableEvents: "create, update", alongside) {',
      ],
      [],
    ],
    [
      'a boundary keeps its job setting after the settings',
      body(
        '  start S\n  user T\n  on T: condition(amount > 100, variableEvents: "delete", asyncBefore: true) { user B }',
      ),
      [
        '  on T: condition(amount > 100, variableEvents: "delete", asyncBefore: true) {',
      ],
      [],
    ],
    [
      'an event sub-process start prints them in the handler head',
      body(
        '  start S\n  on condition(amount > 100, variableName: "amount", variableEvents: "update", alongside) { user B }',
      ),
      [
        '  on condition(amount > 100, variableName: "amount", variableEvents: "update", alongside) {',
      ],
      [],
    ],
    [
      'an await prints them in its parens',
      body(
        '  start S\n  await condition(amount > 100, variableName: "amount", variableEvents: "delete,")',
      ),
      [
        '  await condition(amount > 100, variableName: "amount", variableEvents: "delete,")',
      ],
      [],
    ],
    [
      'a race branch prints them in its parens',
      body(
        '  start S\n  await { condition(amount > 100, variableEvents: "create") { user A } timer("PT1H") { user B } }',
      ),
      ['    condition(amount > 100, variableEvents: "create") {'],
      [],
    ],
    [
      'a process start prints them and draws the no-effect warning for the events',
      body(
        '  start S condition(amount > 100, variableName: "amount", variableEvents: "update")\n  user A',
      ),
      [
        '  start S condition(amount > 100, variableName: "amount", variableEvents: "update")',
      ],
      [NO_EFFECT_ON_START],
    ],
    [
      'an expression-shaped name prints escaped and reads back byte for byte',
      body(
        '  start S\n  await condition(amount > 100, variableName: "\\${x}")',
      ),
      ['  await condition(amount > 100, variableName: "\\${x}")'],
      [],
    ],
    [
      'the documentation stays ahead of the settings',
      body(
        '  start S\n  await condition(amount > 100, conditionDocumentation: "d", variableName: "amount")',
      ),
      [
        '  await condition(amount > 100, conditionDocumentation: "d", variableName: "amount")',
      ],
      [],
    ],
  ])('%s', async (_title, source, printedLines, validationWarnings) => {
    const process = await ir(source);
    const { source: dsl, warnings } = printDsl([process]);

    expect(
      dsl.split('\n').filter((line) => /\bcondition\(/.test(line)),
    ).toEqual(printedLines);
    expect(warnings).toEqual([]);
    expect(
      (await validate(dsl)).diagnostics.map(
        (d) =>
          (typeof d.message === 'string' ? d.message : d.message.value).split(
            '\n',
          )[0],
      ),
    ).toEqual(validationWarnings);
    expect(conditionalDefs(await ir(dsl))).toEqual(conditionalDefs(process));
  });

  function conditionalDefs(container: FlowContainer): EventDefinition[] {
    return container.flowElements.flatMap((el) => [
      ...('eventDefinition' in el && el.eventDefinition?.kind === 'conditional'
        ? [el.eventDefinition]
        : []),
      ...(el.kind === 'subProcess' ? conditionalDefs(el) : []),
    ]);
  }
});

describe('irToDsl: a gateway prints its label and listeners on the statement that creates it', () => {
  it.each([
    [
      'an if carries the split in the head parens and the join beside it',
      `process p {
  var amount: any
  if (amount > 100) (label: "Large amount?", asyncBefore: true, joinLabel: "Merged", joinAsyncBefore: true) {
    on start(class: "com.acme.Audit")
    on joinEnd(expression: "\${audit.done()}")
  } {
    user Approve
  } else {
    user AutoApprove
  }
  user Archive
}
`,
      [],
    ],
    [
      'a while carries its one gateway',
      `process p {
  var more: any
  while (more) (label: "More?", asyncAfter: true, retryCycle: "R3/PT1M") {
    on start(class: "com.acme.Count")
    on end(delegate: "\${counter}")
  } {
    user Work
  }
}
`,
      [],
    ],
    [
      'a do-while carries its listeners after do and its label after the test',
      `process p {
  var again: any
  do {
    on end(class: "com.acme.Check") {
      field limit = "3"
    }
  } {
    user Work
  } while (again) (label: "Again?", asyncBefore: true)
}
`,
      [],
    ],
    [
      'a parallel carries its listeners before the first branch',
      `process p {
  parallel (label: "Both", asyncBefore: true, exclusive: false, joinLabel: "Joined", joinAsyncAfter: true) {
    on start(class: "com.acme.Fork")
    on joinStart(class: "com.acme.Join")
    {
      user A
    }
    {
      user B
    }
  }
  user C
}
`,
      [],
    ],
    [
      'a parallel whose first branch is bare and empty gives the last listener its own braces',
      `process p {
  parallel (label: "Maybe") {
    on start(class: "com.acme.Fork") {}
    {
    }
    {
      user B
    }
  }
  user C
}
`,
      ["branch 1 of the 'parallel' statement has no steps"],
    ],
    [
      'an await carries its listeners before the first trigger',
      `process p {
  await (label: "First reply", joinLabel: "Replied", joinAsyncBefore: true) {
    on start(class: "com.acme.Wait")
    on joinEnd(class: "com.acme.Done")
    timer("PT1H") {
      user Remind
    }
    message("Reply") {
      user Handle
    }
  }
  user Close
}
`,
      [],
    ],
  ] as const)('%s', async (_title, authored, diagnostics) => {
    const { source, warnings } = printDsl([await reDesugar(authored)]);

    expect(source).toBe(authored);
    expect(warnings).toEqual([]);
    expect(await diagnosticTexts(source)).toEqual(diagnostics);
  });
});

const takeCount = (process: BpmnProcess): number =>
  process.sequenceFlows.reduce(
    (sum, f) => sum + (f.takeListeners?.length ?? 0),
    0,
  ) +
  process.flowElements.reduce(
    (sum, el) =>
      sum + (el.kind === 'subProcess' ? takeCount({ ...process, ...el }) : 0),
    0,
  );

describe("irToDsl: a flow's take listeners print where the flow starts", () => {
  it.each([
    [
      'a start, a step, an emit, an await, a script and a sub-process carry the take lines of the flow they start, after their own listeners',
      `process p {
  start S {
    on take(class: "com.acme.Started")
  }
  user Review {
    on start(class: "com.acme.Open")
    on create(class: "com.acme.Assign")
    on take(class: "com.acme.Audit") {
      field level = "high"
    }
    on take(expression: "\${audit.twice()}")
  }
  emit signal("Done") {
    on take(expression: "\${audit.emitted()}")
  }
  await message("Reply") {
    on take(delegate: "\${onReply}")
  }
  script Calc {
    on take \`\`\`groovy
audit()\`\`\`
  } \`\`\`groovy
x = 1\`\`\`
  subprocess Sub {
    on take(class: "com.acme.Left")
  } {
    user Inner {
      on take(class: "com.acme.Inside")
    }
  }
  end E
}
`,
      8,
      [],
    ],
    [
      'a boundary handler and an event sub-process carry the take line of the flow their trigger starts',
      `process p {
  start S
  user A
  end E
  on A: timer("PT1H") {
    on take(class: "com.acme.Late")
  } {
    user Escalate
  }
  on message("Cancel") {
    on take(class: "com.acme.Cancelled")
  } {
    user Undo
  }
}
`,
      2,
      [],
    ],
    [
      "an if's branches open with the take lines of the routes into them, a branch holding nothing else included",
      `process p {
  var big: any
  var small: any
  start S
  if (big) {
    on take(class: "com.acme.Big")
    user Approve
  } else if (small) {
    on take(class: "com.acme.Small")
  } else {
    on take(class: "com.acme.Other")
    user Check
  }
  user Archive
}
`,
      3,
      [],
    ],
    [
      'the default route straight into the join prints as an else holding only its take line',
      `process p {
  var big: any
  start S
  if (big) {
    user Approve
  } else {
    on take(class: "com.acme.Skipped")
  }
  user Archive
}
`,
      1,
      [],
    ],
    [
      'a then-branch holding only its take line keeps the else after it',
      `process p {
  var big: any
  start S
  if (big) {
    on take(class: "com.acme.Big")
  } else {
    user Check
  }
  user Archive
}
`,
      1,
      [],
    ],
    [
      'parallel and inclusive branches open with the take lines of the routes into them, after the fork listeners',
      `process p {
  var calm: any
  var rush: any
  start S
  parallel {
    on start(class: "com.acme.Fork")
    {
      on take(class: "com.acme.First")
    }
    {
      on take(class: "com.acme.Second")
      user B
    }
  }
  parallel {
    if (rush) {
      on take(class: "com.acme.Rush")
      user C
    }
    if (calm) {
      user D
    }
    else {
      on take(class: "com.acme.Calm")
    }
  }
  user Archive
}
`,
      4,
      [],
    ],
    [
      "a loop body opens with the take line of the route the loop's test takes into it",
      `process p {
  var again: any
  var more: any
  start S
  while (more) {
    on take(class: "com.acme.Round")
    user Work
  }
  do {
    on take(class: "com.acme.Again")
    user Retry
  } while (again)
}
`,
      2,
      [],
    ],
    [
      "a race's wait carries the take line of the route into its body",
      `process p {
  start S
  await {
    message("Reply") {
      on take(class: "com.acme.Replied")
    } {
      user Handle
    }
    timer("PT1H") {
      user Remind
    }
  }
  user Close
}
`,
      1,
      [],
    ],
  ] as const)('%s', async (_title, authored, listenerCount, diagnostics) => {
    const compiled = await reDesugar(authored);
    const { source, warnings } = printDsl([compiled]);

    expect(takeCount(compiled)).toBe(listenerCount);
    expect(source).toBe(authored);
    expect(warnings).toEqual([]);
    expect(await diagnosticTexts(source)).toEqual(diagnostics);
  });

  it("an event sub-process's take lines print on the start written in its body, which compiles back to the same flow", async () => {
    const authored = `process p {
  start S
  user A
  end E
  on message("Cancel") {
    on take(class: "com.acme.Handler")
  } {
    start Undo {
      on take(class: "com.acme.Start")
    }
    user Revert
  }
}
`;
    const compiled = await reDesugar(authored);
    const { source, warnings } = printDsl([compiled]);

    expect(source).toBe(`process p {
  start S
  user A
  end E
  on message("Cancel") {
    start Undo {
      on take(class: "com.acme.Handler")
      on take(class: "com.acme.Start")
    }
    user Revert
  }
}
`);
    expect(warnings).toEqual([]);
    expect(await diagnosticTexts(source)).toEqual([]);
    expect(await reDesugar(source)).toEqual(compiled);
  });

  const audit = (className: string): SequenceFlow['takeListeners'] => [
    { kind: 'class', className },
  ];
  const withTake = (flow: SequenceFlow, className: string): SequenceFlow => ({
    ...flow,
    takeListeners: audit(className),
  });
  const unplaced = (flowId: string): PrintWarning => ({
    elementId: flowId,
    category: 'droppedSetting',
    message:
      `listeners on flow '${flowId}' were not written to the script\n` +
      'note: the script has no block where this flow starts, so the process runs without them',
  });

  it.each([
    [
      'a merge the print removes hands its take line to the step before it',
      minimalProcess(
        [start('S'), user('A'), gateway('M'), user('B'), end('E')],
        [
          edge('S', 'A'),
          withTake(edge('A', 'M'), 'com.acme.ToMerge'),
          withTake(edge('M', 'B'), 'com.acme.FromMerge'),
          edge('B', 'E'),
        ],
      ),
      `  start S
  user A {
    on take(class: "com.acme.ToMerge")
    on take(class: "com.acme.FromMerge")
  }
  user B
  end E`,
      [],
      2,
    ],
    [
      'a merge a handler jumps through hands its take line to each route in',
      minimalProcess(
        [
          start('S'),
          user('A'),
          boundaryEvent('Boundary_A_timer', 'A', timerDef('duration', 'PT1H')),
          user('Late'),
          gateway('M'),
          user('B'),
          end('E'),
        ],
        [
          edge('S', 'A'),
          edge('A', 'M'),
          edge('Boundary_A_timer', 'Late'),
          edge('Late', 'M'),
          withTake(edge('M', 'B'), 'com.acme.FromMerge'),
          edge('B', 'E'),
        ],
      ),
      `  start S
  user A {
    on take(class: "com.acme.FromMerge")
  }
  user B
  end E
  on A: timer("PT1H") {
    user Late {
      on take(class: "com.acme.FromMerge")
    }
    goto B
  }`,
      [],
      2,
    ],
    [
      'a merge a jump with no statement before it crosses is reported, though another route carries its line',
      minimalProcess(
        [
          start('S'),
          user('A'),
          boundaryEvent('Boundary_A_timer', 'A', timerDef('duration', 'PT1H')),
          gateway('M'),
          user('B'),
          end('E'),
        ],
        [
          edge('S', 'A'),
          edge('A', 'M'),
          edge('Boundary_A_timer', 'M'),
          withTake(edge('M', 'B', { id: 'Merged' }), 'com.acme.Merged'),
          edge('B', 'E'),
        ],
      ),
      `  start S
  user A {
    on take(class: "com.acme.Merged")
  }
  user B
  end E
  on A: timer("PT1H") {
    goto B
  }`,
      [unplaced('Merged')],
      1,
    ],
    [
      'a synchronizing join the print skips runs its route out once, so no route in takes its line',
      minimalProcess(
        [
          start('S'),
          user('A'),
          boundaryEvent('Boundary_A_timer', 'A', timerDef('duration', 'PT1H')),
          user('Late'),
          { kind: 'parallelGateway', id: 'M' },
          user('B'),
          end('E'),
        ],
        [
          edge('S', 'A'),
          edge('A', 'M'),
          edge('Boundary_A_timer', 'Late'),
          edge('Late', 'M'),
          withTake(edge('M', 'B', { id: 'Joined' }), 'com.acme.Joined'),
          edge('B', 'E'),
        ],
      ),
      `  start S
  user A
  user B
  end E
  on A: timer("PT1H") {
    user Late
    goto B
  }`,
      [
        {
          elementId: 'M',
          category: 'skippedJoin',
          message:
            "a jump was printed past gateway 'M' and its join was lost\n" +
            "note: each route jumps to 'B' without waiting, so 'B' and what follows run once per route instead of once",
        },
        unplaced('Joined'),
      ],
      0,
    ],
    [
      "a join's route out has no block to start in",
      minimalProcess(
        [
          start('S'),
          gateway('X'),
          user('A'),
          user('B'),
          gateway('J'),
          user('C'),
          end('E'),
        ],
        [
          edge('S', 'X'),
          edge('X', 'A', { condition: '${big}' }),
          edge('X', 'B'),
          edge('A', 'J'),
          edge('B', 'J'),
          withTake(edge('J', 'C', { id: 'Out' }), 'com.acme.Joined'),
          edge('C', 'E'),
        ],
      ),
      `  var big: any
  start S
  if (big) {
    user A
  } else {
    user B
  }
  user C
  end E`,
      [unplaced('Out')],
      0,
    ],
    [
      "a loop's exit has no block to start in",
      minimalProcess(
        [start('S'), gateway('L', 'Exit'), user('W'), user('C'), end('E')],
        [
          edge('S', 'L'),
          edge('L', 'W', { condition: '${more}' }),
          withTake(edge('L', 'C', { id: 'Exit' }), 'com.acme.Done'),
          edge('W', 'L'),
          edge('C', 'E'),
        ],
      ),
      `  var more: any
  start S
  while (more) {
    user W
  }
  user C
  end E`,
      [unplaced('Exit')],
      0,
    ],
    [
      'the route from an event-based gateway to its wait has no block to start in',
      minimalProcess(
        [
          start('S'),
          { kind: 'eventBasedGateway', id: 'R' },
          typedEvent('intermediateCatchEvent', 'M1', messageDef('Reply')),
          typedEvent(
            'intermediateCatchEvent',
            'T1',
            timerDef('duration', 'PT1H'),
          ),
          end('E'),
        ],
        [
          edge('S', 'R'),
          withTake(edge('R', 'M1', { id: 'ToReply' }), 'com.acme.Waiting'),
          edge('R', 'T1'),
          edge('M1', 'E'),
          edge('T1', 'E'),
        ],
      ),
      `  start S
  await {
    message("Reply") {
      goto E
    }
    timer("PT1H") {
      goto E
    }
  }
  end E`,
      [unplaced('ToReply')],
      0,
    ],
    [
      'a step with two routes out has no block for either',
      minimalProcess(
        [start('S'), user('A'), user('B'), user('C'), end('E')],
        [
          edge('S', 'A'),
          withTake(edge('A', 'B', { id: 'AB' }), 'com.acme.One'),
          withTake(edge('A', 'C', { id: 'AC' }), 'com.acme.Two'),
          edge('B', 'E'),
          edge('C', 'E'),
        ],
      ),
      `  start S
  user A
  parallel {
    {
      user B
      goto E
    }
    {
      user C
      goto E
    }
  }
  end E`,
      [unplaced('AB'), unplaced('AC')],
      0,
    ],
  ] as const)('%s', async (_title, model, body, expected, listenersBack) => {
    const { source, warnings } = printDsl([model]);

    expect(source).toBe(`process p {\n${body}\n}\n`);
    expect(warnings).toEqual(expected);
    await printed(model);
    expect(takeCount(await reDesugar(source))).toBe(listenersBack);
  });
});

describe("irToDsl: a user task's declarations print as var lines", () => {
  it('prints each declaration in order with its id and copy settings', async () => {
    const declared: UserTask = {
      ...user('Review'),
      variableDeclarations: [
        { name: 'plain', type: 'string' },
        {
          name: 'amount',
          type: 'number',
          id: 'Property_1',
          src: 'total',
          dst: 'amount',
          link: 'shared',
        },
        {
          name: '__targetRef_placeholder',
          type: 'any',
          srcExpr: '${order.total}',
          dst: 'placeholder',
          dstExpr: '${target}',
          linkExpr: '${link}',
        },
      ],
    };
    const { source, warnings } = printDsl([around(declared)]);

    expect(source).toBe(`process p {
  start S
  user Review {
    var plain: string
    var amount: number (id: "Property_1", src: "total", dst: "amount", link: "shared")
    var __targetRef_placeholder: any (srcExpr: "\${order.total}", dst: "placeholder", dstExpr: "\${target}", linkExpr: "\${link}")
  }
  end E
}
`);
    expect(warnings).toEqual([]);
    expect(await diagnosticTexts(source)).toEqual([]);
    expect(byId(await reDesugar(source), 'Review')).toEqual(declared);
  });
});

describe('irToDsl: a script prints in the shortest fence that fits', () => {
  it.each([
    ['a body without backticks takes three', 'x = 1', '```'],
    ['a body holding a run of three takes four', 'x = "```"', '````'],
    [
      'a body holding runs of three and four takes five',
      'a = "```"; b = "````"',
      '`````',
    ],
    [
      'a body holding shorter and longer runs keeps three when no run is three',
      'a = `x`; b = "````"',
      '```',
    ],
  ] as const)('%s', async (_title, code, fence) => {
    const model = around(scriptTask('Calc', 'groovy', code));
    const { source } = printDsl([model]);

    expect(source).toBe(
      `process p {\n  start S\n  script Calc ${fence}groovy\n${code}${fence}\n  end E\n}\n`,
    );
    expect(byId(await reDesugar(source), 'Calc')).toEqual(
      model.flowElements[1],
    );
    await printed(model);
  });
});

describe('irToDsl: callable pins, repeat elements in backticks and thrown-message connectors', () => {
  const decision = (binding: object): FlowElement => ({
    kind: 'serviceTask',
    id: 'C',
    element: 'businessRule',
    resultVariable: 'score',
    binding: { kind: 'decision', decisionRef: 'risk', ...binding },
  });
  const message = (binding: ConnectorBinding): FlowElement => ({
    kind: 'intermediateThrowEvent',
    id: 'C',
    eventDefinition: messageDef('M'),
    binding,
  });

  it.each<[title: string, element: FlowElement, statement: string]>([
    [
      'a case call prints case in place of process, with its pin and tenant',
      {
        kind: 'callActivity',
        id: 'C',
        calledElement: 'claims',
        calls: 'case',
        binding: { kind: 'version', version: '2' },
        tenantId: 'acme',
      },
      '  call C(case: "claims", version: 2, tenant: "acme")',
    ],
    [
      'a process call prints the version tag before the tenant and an expression tenant verbatim',
      {
        kind: 'callActivity',
        id: 'C',
        calledElement: 'billing',
        binding: { kind: 'versionTag', versionTag: '2024.1' },
        tenantId: '${tenantId}',
      },
      '  call C(process: "billing", versionTag: "2024.1", tenant: "${tenantId}")',
    ],
    [
      'a decision prints its version tag and tenant ahead of the result mapping',
      decision({
        binding: { kind: 'versionTag', versionTag: 'v3' },
        tenantId: 'acme',
      }),
      '  decide C(decision: "risk", versionTag: "v3", tenant: "acme", resultVariable: "score")',
    ],
    [
      'a repeat element that is a reserved word prints in backticks',
      {
        ...user('C'),
        loop: { collection: 'lines', elementVariable: 'user' },
      },
      '  user C for each `user` in lines',
    ],
    [
      'a repeat element with a space and an expression opener prints in backticks',
      {
        ...user('C'),
        loop: { collection: 'lines', elementVariable: '${my var}' },
      },
      '  user C for each `${my var}` in lines',
    ],
  ])('%s', async (_title, element, statement) => {
    const model = around(element);
    const { source, warnings } = printDsl([model]);

    // The model declares the collection it iterates.
    const declared = 'loop' in element ? '  var lines: any\n' : '';
    expect(source).toBe(
      `process p {\n${declared}  start S\n${statement}\n  end E\n}\n`,
    );
    expect(warnings).toEqual([]);
    expect(await diagnosticTexts(source)).toEqual([]);
    expect(byId(await reDesugar(source), 'C')).toEqual(element);
  });

  it('a thrown message with a connector prints the connector and its request and response lines', async () => {
    const throwing = message({
      kind: 'connector',
      connectorId: 'http-connector',
      inputParameters: [{ name: 'url', value: textValue('${base}') }],
      outputParameters: [{ name: 'status', value: textValue('${statusCode}') }],
    });
    const { source, warnings } = printDsl([around(throwing)]);

    expect(source).toBe(
      `process p {
  start S
  emit message C("M", connector: "http-connector") {
    request url = "\${base}"
    response status = "\${statusCode}"
  }
  end E
}
`,
    );
    expect(warnings).toEqual([]);
    expect(await diagnosticTexts(source)).toEqual([]);
    expect(byId(await reDesugar(source), 'C')).toEqual(throwing);
  });
});

describe('irToDsl: a handler a boundary attaches to prints its name', () => {
  /** The handler `H` with a boundary on it, in a process or in a sub-process. */
  const guarded = (
    handlerId: string,
    boundary: EventDefinition,
    extra: FlowElement[] = [],
  ): BpmnProcess =>
    minimalProcess(
      [
        start('S'),
        user('Work'),
        ...extra,
        end('E'),
        // The body's ids stay `H_...`: only the handler's own id varies.
        { ...eventHandler('H', 'HS', errorDef('X')), id: handlerId },
        boundaryEvent('B', handlerId, boundary),
        end('Failed'),
      ],
      [
        ...chain('S', 'Work', ...extra.map((el) => el.id), 'E'),
        edge('B', 'Failed'),
      ],
    );
  /** The boundary listed ahead of the handler it attaches to. */
  const boundaryFirst = (model: BpmnProcess): BpmnProcess => ({
    ...model,
    flowElements: model.flowElements.toSorted(
      (a, b) =>
        Number(b.kind === 'boundaryEvent') - Number(a.kind === 'boundaryEvent'),
    ),
  });
  const handlerBody = (name: string): string =>
    `  on error ${name}(X) {\n    start HS\n    user H_Work\n    end H_End\n  }\n`;
  const tail = (head: string): string =>
    `  ${head} {\n    end Failed\n  }\n}\n`;

  const insideSub = minimalProcess(
    [
      start('S'),
      {
        kind: 'subProcess',
        id: 'Sub',
        flowElements: [
          start('SS'),
          user('Inner'),
          end('SE'),
          eventHandler('SubH', 'SHS', errorDef('X')),
          boundaryEvent('B', 'SubH', errorDef('Y')),
          end('Failed'),
        ],
        sequenceFlows: [
          edge('SS', 'Inner'),
          edge('Inner', 'SE'),
          edge('B', 'Failed'),
        ],
      },
      end('E'),
    ],
    [edge('S', 'Sub'), edge('Sub', 'E')],
  );

  const MINTED = 'EventSubProcess_1';

  it.each<[title: string, model: BpmnProcess, name: string, source: string]>([
    [
      'an error boundary on an error handler names the handler and follows it',
      guarded('H', errorDef('Y')),
      'H',
      `process p {\n  error X\n  error Y\n  start S\n  user Work\n  end E\n${handlerBody('H')}${tail('on H: error(Y)')}`,
    ],
    [
      'a boundary listed ahead of its handler still prints after it',
      boundaryFirst(guarded('H', errorDef('Y'))),
      'H',
      `process p {\n  error Y\n  error X\n  start S\n  user Work\n  end E\n${handlerBody('H')}${tail('on H: error(Y)')}`,
    ],
    [
      'a timer boundary on a handler follows it with the timer in its parens',
      guarded('H', timerDef('duration', 'PT1H')),
      'H',
      `process p {\n  error X\n  start S\n  user Work\n  end E\n${handlerBody('H')}${tail('on H: timer("PT1H")')}`,
    ],
    [
      'an id in minted form is renamed, and the boundary attaches to the new name',
      guarded(MINTED, errorDef('Y')),
      'Handler_EventSubProcess_1',
      `process p {\n  error X\n  error Y\n  start S\n  user Work\n  end E\n${handlerBody('Handler_EventSubProcess_1')}${tail('on Handler_EventSubProcess_1: error(Y)')}`,
    ],
    [
      'a renamed handler takes the next free name when the file already uses one',
      guarded(MINTED, errorDef('Y'), [user('Handler_EventSubProcess_1')]),
      'Handler_EventSubProcess_1_2',
      `process p {\n  error X\n  error Y\n  start S\n  user Work\n  user Handler_EventSubProcess_1\n  end E\n${handlerBody('Handler_EventSubProcess_1_2')}${tail('on Handler_EventSubProcess_1_2: error(Y)')}`,
    ],
  ])('%s', async (_title, model, name, source) => {
    const printedDsl = printDsl([model]);

    expect(printedDsl.source).toBe(source);
    expect(printedDsl.warnings).toEqual([]);
    expect(await diagnosticTexts(source)).toEqual([]);
    const rebuilt = await reDesugar(source);
    expect(
      rebuilt.flowElements.flatMap((el) =>
        el.kind === 'subProcess' && el.triggeredByEvent === true ? [el.id] : [],
      ),
    ).toEqual([name]);
    expect(
      rebuilt.flowElements.flatMap((el) =>
        el.kind === 'boundaryEvent' ? [el.attachedToRef] : [],
      ),
    ).toEqual([name]);
  });

  it('a handler inside a sub-process names itself in that body and the boundary follows it there', async () => {
    const { source, warnings } = printDsl([insideSub]);

    expect(source).toBe(
      `process p {
  error X
  error Y
  start S
  subprocess Sub {
    start SS
    user Inner
    end SE
    on error SubH(X) {
      start SHS
      user SubH_Work
      end SubH_End
    }
    on SubH: error(Y) {
      end Failed
    }
  }
  end E
}
`,
    );
    expect(warnings).toEqual([]);
    expect(await diagnosticTexts(source)).toEqual([]);
    const sub = (await reDesugar(source)).flowElements.find(
      (el) => el.kind === 'subProcess',
    )!;
    expect(
      'flowElements' in sub &&
        sub.flowElements.flatMap((el) =>
          el.kind === 'boundaryEvent' ? [el.attachedToRef] : [],
        ),
    ).toEqual(['SubH']);
  });

  it.each<[title: string, handler: FlowElement, line: string]>([
    [
      'a handler nothing attaches to prints without a name',
      eventHandler('H', 'HS', errorDef('X')),
      '  on error(X) {',
    ],
    [
      'a message handler with no boundary prints without a name',
      eventHandler('Pack', 'HS', messageDef('M')),
      '  on message("M") {',
    ],
  ])('%s', async (_title, handler, line) => {
    const model = minimalProcess(
      [start('S'), user('Work'), end('E'), handler],
      [edge('S', 'Work'), edge('Work', 'E')],
    );
    const { source, warnings } = printDsl([model]);

    expect(source.split('\n').filter((l) => l.startsWith('  on '))).toEqual([
      line,
    ]);
    expect(warnings).toEqual([]);
    expect(await diagnosticTexts(source)).toEqual([]);
  });
});

describe('irToDsl: a field value with text around a template', () => {
  const field = (value: FieldInjection): BpmnProcess =>
    around({
      kind: 'serviceTask',
      id: 'T',
      binding: { ...classBinding('com.example.D'), fields: [value] },
    });

  it.each<[title: string, value: FieldInjection, line: string]>([
    [
      'an evaluated value with text before and after its template prints raw',
      { name: 'subject', value: 'Hello ${name}, welcome #{place}' },
      '    field subject = "Hello ${name}, welcome #{place}"',
    ],
    [
      'an evaluated value keeps the whitespace before its opener',
      { name: 'subject', value: '\n  ${name}' },
      '    field subject = "\\n  ${name}"',
    ],
    [
      'a text value with an opener after other text prints every opener escaped',
      { name: 'subject', value: 'Total ${x} and #{y}', literal: true },
      '    field subject = "Total \\${x} and \\#{y}"',
    ],
    [
      'a text value with a backslash before its opener keeps both',
      { name: 'subject', value: 'a\\${x}', literal: true },
      '    field subject = "a\\\\\\${x}"',
    ],
    [
      'a value with no opener prints as plain text',
      { name: 'subject', value: 'Hello' },
      '    field subject = "Hello"',
    ],
  ])('%s', async (_title, value, line) => {
    const model = field(value);
    const { source, warnings } = printDsl([model]);

    expect(source.split('\n').filter((l) => l.includes('field '))).toEqual([
      line,
    ]);
    expect(warnings).toEqual([]);
    expect(await diagnosticTexts(source)).toEqual([]);
    const back = byId(await reDesugar(source), 'T') as ServiceTask;
    expect(back.binding).toEqual((byId(model, 'T') as ServiceTask).binding);
  });
});
