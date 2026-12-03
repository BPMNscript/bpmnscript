import { describe, expect, it } from 'vitest';

import { astToIr } from '../src/ast-to-ir.js';
import {
  makeDefaultFlowId,
  makeEventSubProcessId,
  makeGatewayLoopId,
  makeThrowEventId,
} from '../src/synthesize-ids.js';
import {
  isGateway,
  type BpmnProcess,
  type CallActivity,
  type FlowContainer,
  type Repeatable,
} from '../src/ir/types.js';
import { byId, only, subProcess } from './helpers/ir-query.js';
import {
  builtinBinding,
  classBinding,
  conditionDef,
  edge,
  errorDef,
  escalationDef,
  exprBinding,
  externalBinding,
  gateway,
  mapEntry,
  mapValue,
  messageDef,
  processIr,
  scriptTask,
  scriptValue,
  signalDef,
  textValue,
  timerDef,
} from './helpers/ir-fixtures.js';
import { ir, parse, validate } from './helpers/parse.js';

// Round trips pin valid lowering; this file keeps synthesized ids, fallbacks on rejected source and silent normalizations.

// An error and an escalation share one declaration namespace, so the
// escalation with code `X` needs a name of its own.
const CODE_DECLS = 'error PF error X escalation LS escalation EscX(code: "X")';

/**
 * Lowers `source(written)` for each row and compares what `read` takes off each
 * result against the row's expectation, all rows in one keyed record.
 */
async function expectLowering(
  rows: ReadonlyArray<readonly [string, unknown]>,
  source: (written: string) => string,
  read: (process: BpmnProcess) => unknown,
): Promise<void> {
  const actual: Record<string, unknown> = {};
  for (const [written] of rows)
    actual[written] = read(await ir(source(written)));
  expect(actual).toEqual(Object.fromEntries(rows));
}

const inProcess = (statements: string): string => `process P { ${statements} }`;

const endIds = (container: FlowContainer): string[] =>
  container.flowElements
    .filter((fe) => fe.kind === 'endEvent')
    .map((fe) => fe.id);

describe('astToIr: synthesized ids', () => {
  // Gateway ids are positional and never consult `taken`; only the implicit
  // start and end ids do.
  it('every named statement, also inside a race branch or a sub-process, reserves its name against the synthesized end', async () => {
    await expectLowering(
      [
        'user EndEvent_P',
        'step EndEvent_P',
        'service EndEvent_P(topic: "t")',
        'send EndEvent_P(class: "c")',
        'receive EndEvent_P',
        'decide EndEvent_P(decision: "d")',
        'script EndEvent_P ```js\nx = 1;\n```',
        'call EndEvent_P(process: "p")',
        'await message EndEvent_P("M")',
        'await { message("M") { user EndEvent_P } signal("S") { user B } }',
      ].map((statement) => [statement, ['EndEvent_P_2']] as const),
      inProcess,
      endIds,
    );
    const nested = await ir(
      'process P { user EndEvent_S subprocess S { user A } }',
    );
    expect(endIds(subProcess(nested, 'S'))).toEqual(['EndEvent_S_2']);
  });

  // A statement named `default` reached from the same gateway would take the
  // gateway's `Flow_<gateway>_default` for its own incoming flow, so the claim
  // has to precede the branch.
  it('claims a gateway default-flow id before its branches, so no two sequence flows share one', async () => {
    await expectLowering(
      [
        'if (a) { user default } else { user B }',
        'parallel { if (a) { user default } else { user B } }',
        'while (a) { user default }',
        'do { user default } while (a)',
      ].map((statement) => [statement, []] as const),
      inProcess,
      ({ sequenceFlows }) => {
        const ids = sequenceFlows.map((f) => f.id);
        return ids.filter((id, i) => ids.indexOf(id) !== i);
      },
    );
  });

  it('holds no id back for a split that weighs nothing, so a `default` beside it keeps the plain one', async () => {
    // An AND split leaves no branch out, so it names no fallback; claiming the
    // id anyway would move the authored collider onto a suffix for nothing.
    const result = await ir(
      `process P { parallel { { user default } { user B } } }`,
    );
    expect(
      result.sequenceFlows
        .filter((f) => f.targetRef === 'default')
        .map((f) => f.id),
    ).toEqual(['Flow_Gateway_P_0_fork_default']);
  });

  it('runs a do-while body first, the start entering it rather than the gateway', async () => {
    const loopId = makeGatewayLoopId('P_0');
    const defaultFlowId = makeDefaultFlowId(loopId);
    expect(await ir(`process P { do { user R } while (rejected) }`)).toEqual(
      processIr(
        'P',
        [
          { kind: 'startEvent', id: 'StartEvent_P' },
          { kind: 'userTask', id: 'R' },
          gateway(loopId, defaultFlowId),
          { kind: 'endEvent', id: 'EndEvent_P' },
        ],
        [
          edge('R', loopId),
          edge(loopId, 'R', { condition: '${rejected}' }),
          edge('StartEvent_P', 'R'),
          edge(loopId, 'EndEvent_P', { id: defaultFlowId }),
        ],
      ),
    );
  });
});

describe('astToIr: a file of several processes', () => {
  // `Flow_a_b_c` is the flow from `a_b` to `c` in one process and from `a` to
  // `b_c` in the other; every step name is unique, so only a claim set shared
  // across the file keeps the two flow ids apart.
  it('lowers every process in order into one document with ids unique across it, and each keeps its own code declarations', async () => {
    const doc = await parse(`
      process First {
        error PF
        user a_b
        user c
        if (ok) { user left } else { user right }
        throw error(PF)
      }
      process Second {
        error QF
        user a
        user b_c
        if (ok) { user other } else { user another }
        throw error(QF)
      }
    `);
    expect(doc.parseResult.parserErrors).toEqual([]);
    const document = astToIr(doc.parseResult.value);

    expect(document.map((p) => p.id)).toEqual(['First', 'Second']);
    expect(document.map((p) => p.errorDecls)).toEqual([
      [{ name: 'PF', code: 'PF' }],
      [{ name: 'QF', code: 'QF' }],
    ]);

    const ids = document.flatMap((p) => [
      ...p.flowElements.map((fe) => fe.id),
      ...p.sequenceFlows.map((f) => f.id),
    ]);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    expect(
      document.map((p) =>
        p.sequenceFlows
          .filter((f) => ['a_b', 'a'].includes(f.sourceRef))
          .map((f) => f.id),
      ),
    ).toEqual([['Flow_a_b_c'], ['Flow_a_b_c_2']]);
  });
});

describe('astToIr: source the validator rejects still lowers', () => {
  it('throws when the model contains no process definitions', async () => {
    const doc = await parse('');
    expect(() => astToIr(doc.parseResult.value)).toThrow(
      /no process definitions/i,
    );
  });

  it('generates no id that equals a process name, even a name in a reserved shape', async () => {
    const doc = await parse(
      'process Flow_S_E { start S end E }\nprocess StartEvent_x { user U }\nprocess x { user V }',
    );
    const document = astToIr(doc.parseResult.value);
    expect(
      document.map((p) => [
        p.id,
        ...p.flowElements.map((fe) => fe.id),
        ...p.sequenceFlows.map((f) => f.id),
      ]),
    ).toEqual([
      ['Flow_S_E', 'S', 'E', 'Flow_S_E_2'],
      [
        'StartEvent_x',
        'StartEvent_StartEvent_x',
        'U',
        'EndEvent_StartEvent_x',
        'Flow_StartEvent_StartEvent_x_U',
        'Flow_U_EndEvent_StartEvent_x',
      ],
      [
        'x',
        'StartEvent_x_2',
        'V',
        'EndEvent_x',
        'Flow_StartEvent_x_2_V',
        'Flow_V_EndEvent_x',
      ],
    ]);
  });

  it('keeps the first of a duplicated header key or error code, binds nothing for an unknown service type, and stores no call binding for an unknown strategy', async () => {
    const result = await ir(
      'process p(versionTag: "1.4", versionTag: "2.0") {' +
        ' error PF(message: "first") error Repeated(code: "PF", message: "second")' +
        ' service S(type: "ftp")' +
        ' call C(process: "p", binding: weekly)' +
        ' call Empty { } }',
    );
    expect([
      result.versionTag,
      result.errorDecls,
      only(result, 'serviceTask').binding,
      byId(result, 'C'),
      (byId(result, 'Empty') as CallActivity).calledElement,
    ]).toEqual([
      '1.4',
      [{ name: 'PF', code: 'PF', message: 'first' }],
      classBinding(''),
      { kind: 'callActivity', id: 'C', calledElement: 'p' },
      '',
    ]);
  });

  // A field with nowhere to go is dropped, a missing code catches all, and a
  // word the position does not admit falls back to the error kind its
  // validator message speaks of.
  it('lowers every handler head, whatever it carries', async () => {
    await expectLowering(
      [
        ['on error("")', errorDef('')],
        ['on error(X, coed: c)', errorDef('X')],
        ['on error(PF, code: "LITERAL")', errorDef('PF')],
        ['on escalation', { kind: 'escalation' }],
        ['on message', messageDef('')],
        ['on message("X", code: c)', messageDef('X')],
        ['on timer', timerDef('duration', '')],
        ['on condition', conditionDef('${true}')],
        ['on compensation("X", code: c)', { kind: 'compensation' }],
        ['on banana("X")', errorDef('X')],
        ['on banana(every: "x")', errorDef()],
      ],
      (head) => `process p { ${CODE_DECLS} ${head} { } }`,
      (result) =>
        only(subProcess(result, makeEventSubProcessId('p_0')), 'startEvent')
          .eventDefinition,
    );
  });

  // BPMN has no intermediate error throw, so an unadmitted word falls back to
  // `error` for a throw and to `escalation` for an emit.
  it('lowers every throw and emit trigger, whatever it names', async () => {
    const thrown = makeThrowEventId('p_1');
    const end = (eventDefinition: unknown) => ({
      kind: 'endEvent',
      id: thrown,
      eventDefinition,
    });
    const emitted = (eventDefinition: unknown) => ({
      kind: 'intermediateThrowEvent',
      id: thrown,
      eventDefinition,
    });
    await expectLowering(
      [
        ['throw compensation("X")', end({ kind: 'compensation' })],
        ['throw banana("X")', end(errorDef('X'))],
        ['throw timer("X")', end(errorDef('X'))],
        ['emit signal', emitted(signalDef(''))],
        ['emit error(X)', emitted(escalationDef('X'))],
        ['emit banana("X")', emitted(escalationDef('X'))],
      ],
      (statement) =>
        `process p { ${CODE_DECLS} service A(class: "x.A") ${statement} service B(class: "x.B") }`,
      (result) => byId(result, thrown),
    );
  });

  it('drops a listener, field or run key with nowhere to go and an end trigger an end does not take, and keeps a form reference as written', async () => {
    const result = await ir(
      'process p { escalation Late' +
        ' user T { on start on nonsense(class: "x") }' +
        ' service S(class: "x.S") { on create(class: "x.C") }' +
        ' service Ship(topic: "shipping") { field greeting = "hello" }' +
        ' service Run(expression: "${bean.run()}") { field greeting = "hello" }' +
        ' user Review(formRef: "review-form") { on assignment ```groovy\nx = 1\n``` { field role = "clerk" } }' +
        ' step X(runAsyncBefore: true, runRetryCycle: "R2/PT1M")' +
        ' end E escalation(Late) }',
    );
    expect(result.flowElements.slice(1)).toEqual([
      {
        kind: 'userTask',
        id: 'T',
        executionListeners: [{ event: 'start', binding: classBinding('') }],
      },
      { kind: 'serviceTask', id: 'S', binding: classBinding('x.S') },
      { kind: 'serviceTask', id: 'Ship', binding: externalBinding('shipping') },
      {
        kind: 'serviceTask',
        id: 'Run',
        binding: exprBinding('${bean.run()}'),
      },
      {
        kind: 'userTask',
        id: 'Review',
        formRef: { key: 'review-form' },
        taskListeners: [
          { event: 'assignment', binding: scriptValue('groovy', 'x = 1\n') },
        ],
      },
      { kind: 'task', id: 'X' },
      { kind: 'endEvent', id: 'E' },
    ]);
  });

  it('lowers a handler whose host does not resolve to a boundary event all the same', async () => {
    // The lowering keys on the host slot, not on resolution.
    const result = await ir(
      'process p { service A(class: "x.A") on Missing: timer("PT1H") { user R } }',
    );
    expect(only(result, 'boundaryEvent')).toEqual({
      kind: 'boundaryEvent',
      id: 'Boundary_Missing_timer',
      attachedToRef: 'Missing',
      eventDefinition: timerDef('duration', 'PT1H'),
    });
  });
});

describe('astToIr: normalizations that print back unchanged', () => {
  it('keeps a fenced script language exactly as written, and lowers a builtin type to its lower-case discriminator', async () => {
    // Operaton compares the builtin type case-insensitively.
    const result = await ir(
      'process P { script A ```JS\nx = 1;\n``` script B ```js\r\nx = 1;\n``` service M(type: "Mail") }',
    );
    expect(result.flowElements.slice(1, -1)).toEqual([
      scriptTask('A', 'JS', 'x = 1;\n'),
      scriptTask('B', 'js', 'x = 1;\n'),
      { kind: 'serviceTask', id: 'M', binding: builtinBinding('mail') },
    ]);
  });

  // A bare or quoted collection names a variable to Operaton; every other
  // spelling becomes an expression or it names a variable nobody declared.
  // Only a whole-number count prints bare again, so only it lowers bare: a
  // decimal has no fixed point, and a quoted count is a JUEL string literal.
  it('lowers a collection or count to a variable name only where Operaton reads one', async () => {
    await expectLowering(
      [
        [
          'for each line in lines',
          { collection: 'lines', elementVariable: 'line' },
        ],
        [
          'for each line in "order.lines"',
          { collection: 'order.lines', elementVariable: 'line' },
        ],
        [
          'for each line in order.lines',
          { collection: '${order.lines}', elementVariable: 'line' },
        ],
        [
          'for each line in "${order.lines}"',
          { collection: '${order.lines}', elementVariable: 'line' },
        ],
        [
          'for each `my var` in lines',
          { collection: 'lines', elementVariable: 'my var' },
        ],
        [
          'for each `user` in lines',
          { collection: 'lines', elementVariable: 'user' },
        ],
        [
          'for each `${invoice}` in lines',
          { collection: 'lines', elementVariable: '${invoice}' },
        ],
        ['for 3', { cardinality: '3' }],
        ['for 3.5', { cardinality: '${3.5}' }],
        ['for "order.lines"', { cardinality: '${"order.lines"}' }],
        ['for "${n}"', { cardinality: '${n}' }],
        ['for (n)', { cardinality: '${(n)}' }],
      ],
      (clause) => `process P { user X ${clause} }`,
      (result) => (byId(result, 'X') as Repeatable).loop,
    );
  });

  it('declares each used code first, naming an undeclared code by its own text', async () => {
    await expectLowering(
      [
        [
          'error SECOND(message: "second") error FIRST(message: "first") throw error(FIRST)',
          {
            errorDecls: [
              { name: 'FIRST', code: 'FIRST', message: 'first' },
              { name: 'SECOND', code: 'SECOND', message: 'second' },
            ],
          },
        ],
        [
          'throw error("order.failed")',
          { errorDecls: [{ name: 'order.failed', code: 'order.failed' }] },
        ],
        [
          'emit escalation(MR)',
          { escalationDecls: [{ name: 'MR', code: 'MR' }] },
        ],
      ],
      (statements) => `process p { ${statements} service A(class: "x.A") }`,
      ({ errorDecls, escalationDecls }) => ({ errorDecls, escalationDecls }),
    );
  });

  it('lowers a full-featured call, wrapping expressions and a bareword mapper in ${...}', async () => {
    const result = await ir(`process p {
      var amount: number
      var tax: number
      var vipFlag: boolean
      var confirmed: boolean
      call Fulfilment(
        label: "Fulfil order",
        process: "fulfilment-process",
        binding: deployment,
        businessKey: "\${execution.processBusinessKey}",
        mapperDelegate: callMapperBean
      ) {
        in *
        in orderId
        in total = amount + tax
        in local vip = vipFlag
        out shipmentId
        out shipped = confirmed
      }
      call V(process: "v", version: 1.5)
    }`);
    expect(byId(result, 'Fulfilment')).toEqual({
      kind: 'callActivity',
      id: 'Fulfilment',
      name: 'Fulfil order',
      calledElement: 'fulfilment-process',
      binding: { kind: 'deployment' },
      businessKey: '${execution.processBusinessKey}',
      mapper: { kind: 'delegateExpression', expression: '${callMapperBean}' },
      inMappings: [
        { kind: 'all' },
        { kind: 'variable', source: 'orderId', target: 'orderId' },
        {
          kind: 'expression',
          sourceExpression: '${amount + tax}',
          target: 'total',
        },
        { kind: 'variable', source: 'vipFlag', target: 'vip', local: true },
      ],
      outMappings: [
        { kind: 'variable', source: 'shipmentId', target: 'shipmentId' },
        { kind: 'variable', source: 'confirmed', target: 'shipped' },
      ],
    });
    expect((byId(result, 'V') as CallActivity).binding).toEqual({
      kind: 'version',
      version: '1.5',
    });
  });
});

describe('astToIr: valid source no other test in this package lowers', () => {
  it('carries the history and starter header keys, joins two starts into one step or the end, and ends an empty alongside boundary on its own end', async () => {
    expect(
      await ir(
        'process P(historyTimeToLive: "P5D", candidateStarterUsers: "u", candidateStarterGroups: "g") { start A start B message("M") user T end E }',
      ),
    ).toEqual({
      ...processIr('P', [
        { kind: 'startEvent', id: 'A' },
        { kind: 'startEvent', id: 'B', eventDefinition: messageDef('M') },
        { kind: 'userTask', id: 'T' },
        { kind: 'endEvent', id: 'E' },
      ]),
      historyTimeToLive: 'P5D',
      candidateStarterUsers: 'u',
      candidateStarterGroups: 'g',
      sequenceFlows: [edge('A', 'T'), edge('B', 'T'), edge('T', 'E')],
    });

    expect(await ir('process P { start A start B message("M") }')).toEqual(
      processIr(
        'P',
        [
          { kind: 'startEvent', id: 'A' },
          { kind: 'startEvent', id: 'B', eventDefinition: messageDef('M') },
          { kind: 'endEvent', id: 'EndEvent_P' },
        ],
        [edge('A', 'EndEvent_P'), edge('B', 'EndEvent_P')],
      ),
    );

    expect(
      await ir('process P { user A on A: signal("S", alongside) { } }'),
    ).toEqual(
      processIr(
        'P',
        [
          { kind: 'startEvent', id: 'StartEvent_P' },
          { kind: 'userTask', id: 'A' },
          {
            kind: 'boundaryEvent',
            id: 'Boundary_A_signal',
            attachedToRef: 'A',
            eventDefinition: signalDef('S'),
            cancelActivity: false,
          },
          { kind: 'endEvent', id: 'EndEvent_Boundary_A_signal' },
          { kind: 'endEvent', id: 'EndEvent_P' },
        ],
        [
          edge('Boundary_A_signal', 'EndEvent_Boundary_A_signal'),
          edge('StartEvent_P', 'A'),
          edge('A', 'EndEvent_P'),
        ],
      ),
    );
  });

  it('lowers the raise forms no round trip here reaches', async () => {
    await expectLowering(
      [
        ['throw escalation Sent(EscX)', escalationDef('X')],
        ['throw signal Sent("S")', signalDef('S')],
        ['emit compensation Sent', { kind: 'compensation' }],
      ],
      (written) => `process P { escalation EscX(code: "X") user A ${written} }`,
      (process) => {
        const node = byId(process, 'Sent');
        return 'eventDefinition' in node ? node.eventDefinition : undefined;
      },
    );
  });
});

describe('astToIr: gateway labels and listeners', () => {
  const listener = (event: 'start' | 'end', className: string) => ({
    event,
    binding: classBinding(className),
  });

  // Each row goes red when its statement's lowering stops reading `label`,
  // `joinLabel`, the split listeners or the join listeners.
  it('names and wires the split and join a gateway statement creates', async () => {
    await expectLowering(
      [
        [
          'if (x) (label: "Large?", joinLabel: "Merged", asyncBefore: true) { on start(class: "a.S")  on joinEnd(class: "a.J") } { user A } else { user B }',
          {
            Gateway_P_0_split: {
              name: 'Large?',
              executionListeners: [listener('start', 'a.S')],
            },
            Gateway_P_0_join: {
              name: 'Merged',
              executionListeners: [listener('end', 'a.J')],
            },
          },
        ],
        [
          'while (x) (label: "Again?") { on end(class: "a.E") } { user A }',
          {
            Gateway_P_0_loop: {
              name: 'Again?',
              executionListeners: [listener('end', 'a.E')],
            },
          },
        ],
        [
          'do { on start(class: "a.S") } { user A } while (x) (label: "Again?")',
          {
            Gateway_P_0_loop: {
              name: 'Again?',
              executionListeners: [listener('start', 'a.S')],
            },
          },
        ],
        [
          'parallel (label: "Fork", joinLabel: "Join") { on start(class: "a.S")  on joinStart(class: "a.J") { user A } { user B } }',
          {
            Gateway_P_0_fork: {
              name: 'Fork',
              executionListeners: [listener('start', 'a.S')],
            },
            Gateway_P_0_join: {
              name: 'Join',
              executionListeners: [listener('start', 'a.J')],
            },
          },
        ],
        [
          'await (label: "First?", joinLabel: "Done") { on end(class: "a.E")  on joinEnd(class: "a.J")  timer("PT1H") { user A }  message("M") { user B } }',
          {
            Gateway_P_0_race: {
              name: 'First?',
              executionListeners: [listener('end', 'a.E')],
            },
            Gateway_P_0_join: {
              name: 'Done',
              executionListeners: [listener('end', 'a.J')],
            },
          },
        ],
        // Every branch ends, so the join is pruned and takes both with it.
        [
          'if (x) (joinLabel: "J") { on joinEnd(class: "a.J") } { end E1 } else { end E2 }',
          { Gateway_P_0_split: {} },
        ],
      ],
      inProcess,
      (process) =>
        Object.fromEntries(
          process.flowElements
            .filter(isGateway)
            .map(({ id, name, executionListeners }) => [
              id,
              {
                ...(name && { name }),
                ...(executionListeners && { executionListeners }),
              },
            ]),
        ),
    );
  });
});

describe('astToIr: else fail', () => {
  // Goes red when the single-branch split is lowered as an exclusive gateway
  // again, or when the inclusive choice widens to a chain or an `else`.
  const splitOf = (container: FlowContainer) => {
    const split = container.flowElements.find((fe) => isGateway(fe));
    return {
      split: split && {
        kind: split.kind,
        name: split.name,
        defaultFlowId: 'defaultFlowId' in split ? split.defaultFlowId : null,
        listeners: split.executionListeners?.map((l) => l.event),
      },
      flows: container.sequenceFlows
        .filter((flow) => flow.sourceRef === split?.id)
        .map((flow) => [
          flow.targetRef,
          flow.conditionExpression !== undefined,
        ]),
    };
  };

  it('a single-branch else fail compiles to an inclusive split with one conditioned flow and no default, every other if keeps its exclusive split', async () => {
    const rows: Array<[string, string]> = [
      ['an empty then-block', 'if (x) { } else fail'],
      ['a then-block with a step', 'if (x) { user A } else fail'],
      [
        'head settings, a label and a split listener',
        'if (x) (label: "Ok?", asyncBefore: true) { on start(class: "a.S") } { user A } else fail',
      ],
      [
        'inside a sub-process',
        'subprocess Inner { start S if (x) { user A } else fail }',
      ],
      [
        'a two-branch chain',
        'if (x) { user A } else if (y) { user B } else fail',
      ],
      ['a single branch with an else block', 'if (x) { user A } else { }'],
      ['a single branch with no else', 'if (x) { user A }'],
    ];
    const actual: Record<string, unknown> = {};
    for (const [title, statements] of rows) {
      const process = await ir(inProcess(statements));
      actual[title] = splitOf(
        title === 'inside a sub-process'
          ? subProcess(process, 'Inner')
          : process,
      );
    }
    const gatewayRow = (
      kind: string,
      flows: Array<[string, boolean]>,
      extra: object = {},
      defaultFlowId: string | null = null,
    ) => ({
      split: {
        kind,
        defaultFlowId,
        name: undefined,
        listeners: undefined,
        ...extra,
      },
      flows,
    });
    expect(actual).toEqual({
      'an empty then-block': gatewayRow('inclusiveGateway', [
        ['Gateway_P_0_join', true],
      ]),
      'a then-block with a step': gatewayRow('inclusiveGateway', [['A', true]]),
      'head settings, a label and a split listener': gatewayRow(
        'inclusiveGateway',
        [['A', true]],
        { name: 'Ok?', listeners: ['start'] },
      ),
      'inside a sub-process': gatewayRow('inclusiveGateway', [['A', true]]),
      'a two-branch chain': gatewayRow('exclusiveGateway', [
        ['A', true],
        ['B', true],
      ]),
      'a single branch with an else block': gatewayRow(
        'exclusiveGateway',
        [
          ['A', true],
          ['Gateway_P_0_join', false],
        ],
        {},
        makeDefaultFlowId('Gateway_P_0_split'),
      ),
      'a single branch with no else': gatewayRow(
        'exclusiveGateway',
        [
          ['A', true],
          ['Gateway_P_0_join', false],
        ],
        {},
        makeDefaultFlowId('Gateway_P_0_split'),
      ),
    });
  });
});

describe('astToIr: flow take listeners', () => {
  const take = (className: string) => [classBinding(className)];
  const listenedFlows = (container: FlowContainer): unknown[] => [
    ...container.sequenceFlows.flatMap(({ id, sourceRef, targetRef, ...f }) =>
      f.takeListeners === undefined
        ? []
        : [{ id, sourceRef, targetRef, takeListeners: f.takeListeners }],
    ),
    ...container.flowElements.flatMap((fe) =>
      fe.kind === 'subProcess' ? listenedFlows(fe) : [],
    ),
  ];
  const flow = (sourceRef: string, targetRef: string, id?: string) => ({
    id: id ?? `Flow_${sourceRef}_${targetRef}`,
    sourceRef,
    targetRef,
  });

  // Rows reading "no flow" go red when a gateway's member block or a line
  // after a statement is read as a slot; every other row when its slot is.
  it.each([
    [
      "a step's take line lands on its flow to the next step",
      'user A { on take(class: "t") } user B',
      [{ ...flow('A', 'B'), takeListeners: take('t') }],
    ],
    [
      'several take lines run in the order written, fields and scripts included',
      'user A { on take(class: "t") { field f = "v" }  on take(expression: "${x}")  on take ```groovy\nx = 1\n``` } user B',
      [
        {
          ...flow('A', 'B'),
          takeListeners: [
            { ...classBinding('t'), fields: [{ name: 'f', value: 'v' }] },
            exprBinding('${x}'),
            scriptValue('groovy', 'x = 1\n'),
          ],
        },
      ],
    ],
    [
      "the last step's take line lands on its flow to the implicit end",
      'user A { on take(class: "t") }',
      [{ ...flow('A', 'EndEvent_P'), takeListeners: take('t') }],
    ],
    [
      "a step's take line lands on its flow into a parallel fork",
      'user A { on take(class: "t") } parallel { { user B } { user C } }',
      [{ ...flow('A', 'Gateway_P_1_fork'), takeListeners: take('t') }],
    ],
    [
      "a step's take line lands on its flow into a loop",
      'user A { on take(class: "t") } while (x) { user B }',
      [{ ...flow('A', 'Gateway_P_1_loop'), takeListeners: take('t') }],
    ],
    [
      "a loop body's last step's take line lands on its flow back to the loop",
      'while (x) { user A { on take(class: "t") } }',
      [{ ...flow('A', 'Gateway_P_0_loop'), takeListeners: take('t') }],
    ],
    [
      "a branch's last step's take line lands on its flow to the join",
      'if (x) { user A { on take(class: "t") } } else { user B }',
      [{ ...flow('A', 'Gateway_P_0_join'), takeListeners: take('t') }],
    ],
    [
      "a start's take line lands on its flow",
      'start S { on take(class: "t") } user A',
      [{ ...flow('S', 'A'), takeListeners: take('t') }],
    ],
    [
      "a catch's take line lands on its flow",
      'await message W("M") { on take(class: "t") } user B',
      [{ ...flow('W', 'B'), takeListeners: take('t') }],
    ],
    [
      "a thrown signal's take line lands on its flow",
      'emit signal X("S") { on take(class: "t") } user B',
      [{ ...flow('X', 'B'), takeListeners: take('t') }],
    ],
    [
      "a sub-process's take line lands on its flow out, not inside it",
      'subprocess Sub { on take(class: "t") } { user B } user C',
      [{ ...flow('Sub', 'C'), takeListeners: take('t') }],
    ],
    [
      "a call's take line lands on its flow",
      'call C(process: "p") { on take(class: "t") } user B',
      [{ ...flow('C', 'B'), takeListeners: take('t') }],
    ],
    [
      "a boundary handler's take line lands on the boundary event's flow",
      'user A on A: signal("S") { on take(class: "t") } { user B }',
      [{ ...flow('Boundary_A_signal', 'B'), takeListeners: take('t') }],
    ],
    [
      "an empty boundary handler's take line lands on the flow to its end",
      'user A on A: signal("S") { on take(class: "t") } { }',
      [
        {
          ...flow('Boundary_A_signal', 'EndEvent_Boundary_A_signal'),
          takeListeners: take('t'),
        },
      ],
    ],
    [
      "an event sub-process's take line lands on its start's flow",
      'user A on message("M") { on take(class: "t") } { user B }',
      [
        {
          ...flow('StartEvent_EventSubProcess_P_1', 'B'),
          takeListeners: take('t'),
        },
      ],
    ],
    [
      "an event sub-process's take lines run before those of the start written in its body",
      'user A on message("M") { on take(class: "h") } { start S0 { on take(class: "s") } user X }',
      [
        {
          ...flow('S0', 'X'),
          takeListeners: [classBinding('h'), classBinding('s')],
        },
      ],
    ],
    [
      "a race branch's take line lands on its catch's flow",
      'await { message("M") { on take(class: "t") } { user B } signal("S") { user C } }',
      [{ ...flow('Catch_P_0_b0', 'B'), takeListeners: take('t') }],
    ],
    [
      'a then-block head lands on the flow into the then-block',
      'if (x) { on take(class: "t") user A }',
      [{ ...flow('Gateway_P_0_split', 'A'), takeListeners: take('t') }],
    ],
    [
      'an else-if head lands on the flow into its block',
      'if (x) { user A } else if (y) { on take(class: "t") user B }',
      [{ ...flow('Gateway_P_0_split', 'B'), takeListeners: take('t') }],
    ],
    [
      'an else head lands on the default flow',
      'if (x) { user A } else { on take(class: "t") user B }',
      [
        {
          ...flow(
            'Gateway_P_0_split',
            'B',
            makeDefaultFlowId('Gateway_P_0_split'),
          ),
          takeListeners: take('t'),
        },
      ],
    ],
    [
      'an else holding only take lines puts them on the default flow to the join',
      'if (x) { user A } else { on take(class: "t") }',
      [
        {
          ...flow(
            'Gateway_P_0_split',
            'Gateway_P_0_join',
            makeDefaultFlowId('Gateway_P_0_split'),
          ),
          takeListeners: take('t'),
        },
      ],
    ],
    [
      'an empty then-block before else fail puts them on the conditioned flow to the join',
      'if (x) { on take(class: "t") } else fail',
      [
        {
          ...flow('Gateway_P_0_split', 'Gateway_P_0_join'),
          takeListeners: take('t'),
        },
      ],
    ],
    [
      'a parallel branch head lands on the flow into the branch',
      'parallel { { on take(class: "t") user A } { user B } }',
      [{ ...flow('Gateway_P_0_fork', 'A'), takeListeners: take('t') }],
    ],
    [
      'an empty parallel branch puts them on the flow straight to the join',
      'parallel { { on take(class: "t") } { user B } }',
      [
        {
          ...flow('Gateway_P_0_fork', 'Gateway_P_0_join'),
          takeListeners: take('t'),
        },
      ],
    ],
    [
      'a while body head lands on the flow into the body',
      'while (x) { on take(class: "t") user A }',
      [{ ...flow('Gateway_P_0_loop', 'A'), takeListeners: take('t') }],
    ],
    [
      'a do body head lands on the back edge',
      'do { on take(class: "t") user A } while (x)',
      [{ ...flow('Gateway_P_0_loop', 'A'), takeListeners: take('t') }],
    ],
    [
      "a step's take line runs on every flow of its routes before the head line of a route",
      'service A(class: "a.B") { on take(class: "m") } then { if (x) { on take(class: "h") user B } if (y) { user C } if (z) { } } user D',
      [
        { ...flow('A', 'B'), takeListeners: [...take('m'), ...take('h')] },
        { ...flow('A', 'C'), takeListeners: take('m') },
        { ...flow('A', 'D'), takeListeners: take('m') },
      ],
    ],
    [
      "a take line after a branch's first statement lands on no flow",
      'if (x) { user A  on take(class: "t") }',
      [],
    ],
    [
      "a take line in a gateway's member block lands on no flow",
      'if (x) { on take(class: "t") } { user A }',
      [],
    ],
  ] as const)('%s', async (_title, statements, expected) => {
    expect(listenedFlows(await ir(inProcess(statements)))).toEqual(expected);
  });
});

describe('astToIr: user task property declarations', () => {
  // Rows go red when the lowering stops reading `vars`, drops a key from the
  // settings list, or reorders the lines.
  it('var lines of a user task compile to its declarations in the order written, settings as text', async () => {
    await expectLowering(
      [
        ['var amount: number', [{ name: 'amount', type: 'number' }]],
        [
          'var a: string (id: "Property_1")\n var b: json (id: Prop_2, src: orders, srcExpr: "${order.address}", dst: "x", dstExpr: "${y}", link: z, linkExpr: "${w}")',
          [
            { name: 'a', type: 'string', id: 'Property_1' },
            {
              name: 'b',
              type: 'json',
              id: 'Prop_2',
              src: 'orders',
              srcExpr: '${order.address}',
              dst: 'x',
              dstExpr: '${y}',
              link: 'z',
              linkExpr: '${w}',
            },
          ],
        ],
      ],
      (written) => `process P { user A { ${written} } }`,
      (process) => {
        const node = byId(process, 'A');
        return node.kind === 'userTask' ? node.variableDeclarations : undefined;
      },
    );
  });

  it('the validator accepts the var lines the compiler reads', async () => {
    const { diagnostics } = await validate(
      'process P { user A { var b: json (id: Prop_2, src: orders, srcExpr: "${o}", dst: "x", dstExpr: "${y}", link: z, linkExpr: "${w}") } }',
    );
    expect(diagnostics).toEqual([]);
  });

  it('a user task without var lines carries no declarations', async () => {
    expect(byId(await ir('process P { user A }'), 'A')).not.toHaveProperty(
      'variableDeclarations',
    );
  });
});

describe('astToIr: error mapping conditions', () => {
  it('a quoted plain string in an error mapping compiles back exactly as written, any other condition as before', async () => {
    await expectLowering(
      [
        ['"true"', ['true']],
        ['"DECLINED"', ['DECLINED']],
        ['"say \\"hi\\""', ['say "hi"']],
        ['"a\\\\b"', ['a\\b']],
        ['""', ['']],
        ['"${x}"', ['${x}']],
        ['code == "DECLINED"', ['${code == "DECLINED"}']],
        ['("true")', ['${("true")}']],
      ],
      (written) =>
        `process P { error Declined service S(topic: "t") { error Declined when ${written} } }`,
      (process) => {
        const node = byId(process, 'S');
        return node.kind === 'serviceTask' && node.binding.kind === 'external'
          ? node.binding.errorMappings?.map((m) => m.condition)
          : undefined;
      },
    );
  });
});

describe('astToIr: connector bindings', () => {
  it("a connector setting with request and response lines compiles to the connector binding and leaves the step's own mapping alone", async () => {
    await expectLowering(
      [
        [
          'service Call(connector: "http-connector") { input base = "http://localhost" request url = "${base}/version" request headers = { "Accept": "application/json" } response status = "${statusCode}" output reachable = "${status == 200}" }',
          {
            kind: 'serviceTask',
            id: 'Call',
            binding: {
              kind: 'connector',
              connectorId: 'http-connector',
              inputParameters: [
                { name: 'url', value: textValue('${base}/version') },
                {
                  name: 'headers',
                  value: mapValue([
                    mapEntry('Accept', textValue('application/json')),
                  ]),
                },
              ],
              outputParameters: [
                { name: 'status', value: textValue('${statusCode}') },
              ],
            },
            inputParameters: [
              { name: 'base', value: textValue('http://localhost') },
            ],
            outputParameters: [
              { name: 'reachable', value: textValue('${status == 200}') },
            ],
          },
        ],
        [
          'send Call(connector: "mail-send") { request to = "ops@example.com" }',
          {
            kind: 'serviceTask',
            id: 'Call',
            element: 'send',
            binding: {
              kind: 'connector',
              connectorId: 'mail-send',
              inputParameters: [
                { name: 'to', value: textValue('ops@example.com') },
              ],
            },
          },
        ],
        [
          'decide Call(connector: "${id}")',
          {
            kind: 'serviceTask',
            id: 'Call',
            element: 'businessRule',
            binding: { kind: 'connector', connectorId: '${id}' },
          },
        ],
        [
          'emit message Call("M", connector: "http-connector") { request url = "${base}" response status = "${statusCode}" input base = "b" }',
          {
            kind: 'intermediateThrowEvent',
            id: 'Call',
            eventDefinition: messageDef('M'),
            binding: {
              kind: 'connector',
              connectorId: 'http-connector',
              inputParameters: [{ name: 'url', value: textValue('${base}') }],
              outputParameters: [
                { name: 'status', value: textValue('${statusCode}') },
              ],
            },
            inputParameters: [{ name: 'base', value: textValue('b') }],
          },
        ],
        [
          'throw message Call("M", connector: "http-connector")',
          {
            kind: 'endEvent',
            id: 'Call',
            eventDefinition: messageDef('M'),
            binding: { kind: 'connector', connectorId: 'http-connector' },
          },
        ],
      ],
      (written) => `process P { start S ${written} }`,
      (process) => byId(process, 'Call'),
    );
  });

  it('a call or a decision compiles the pins it writes: case key, version, version tag and tenant', async () => {
    const call = (id: string, ...fields: object[]) => ({
      kind: 'callActivity',
      id,
      ...Object.assign({}, ...fields),
    });
    const decision = (binding: object) => ({
      kind: 'serviceTask',
      id: 'C',
      element: 'businessRule',
      resultVariable: 'score',
      binding: { kind: 'decision', decisionRef: 'risk', ...binding },
    });
    await expectLowering(
      [
        [
          'call C(case: "claims")',
          call('C', { calledElement: 'claims', calls: 'case' }),
        ],
        [
          'call C(case: "claims", binding: deployment, tenant: "acme")',
          call('C', {
            calledElement: 'claims',
            calls: 'case',
            binding: { kind: 'deployment' },
            tenantId: 'acme',
          }),
        ],
        [
          'call C(case: "claims", version: 2)',
          call('C', {
            calledElement: 'claims',
            calls: 'case',
            binding: { kind: 'version', version: '2' },
          }),
        ],
        [
          'call C(process: "billing", versionTag: "2024.1", tenant: "${tenantId}")',
          call('C', {
            calledElement: 'billing',
            binding: { kind: 'versionTag', versionTag: '2024.1' },
            tenantId: '${tenantId}',
          }),
        ],
        [
          'decide C(decision: "risk", versionTag: "v3", tenant: "acme", resultVariable: "score")',
          decision({
            binding: { kind: 'versionTag', versionTag: 'v3' },
            tenantId: 'acme',
          }),
        ],
        [
          'decide C(decision: "risk", binding: latest, resultVariable: "score")',
          decision({ binding: { kind: 'latest' } }),
        ],
      ],
      (written) => `process P { start S ${written} }`,
      (process) => byId(process, 'C'),
    );
  });
});

describe('astToIr: thrown signal payloads', () => {
  it('a thrown signal compiles its async flag, business key and in mappings onto its definition', async () => {
    await expectLowering(
      [
        [
          'emit signal Sent("S", async: true, businessKey: "${bk}")',
          { ...signalDef('S'), async: true, businessKey: '${bk}' },
        ],
        ['throw signal Sent("S", async: false)', signalDef('S')],
        [
          'throw signal Sent("S") { in a  in b = a  in total = amount + tax  in local c = a  in *  in local * }',
          {
            ...signalDef('S'),
            inMappings: [
              { kind: 'variable', source: 'a', target: 'a' },
              { kind: 'variable', source: 'a', target: 'b' },
              {
                kind: 'expression',
                sourceExpression: '${amount + tax}',
                target: 'total',
              },
              { kind: 'variable', source: 'a', target: 'c', local: true },
              { kind: 'all' },
              { kind: 'all', local: true },
            ],
          },
        ],
        [
          'emit signal Sent("S", businessKey: "${bk}") { in * }',
          {
            ...signalDef('S'),
            businessKey: '${bk}',
            inMappings: [{ kind: 'all' }],
          },
        ],
      ],
      (written) => `process P { user A ${written} }`,
      (process) => {
        const node = byId(process, 'Sent');
        return 'eventDefinition' in node ? node.eventDefinition : undefined;
      },
    );
  });
});

describe('astToIr: thrown message without a name', () => {
  it('a throw or emit without a name lowers without messageName, and a written name is kept', async () => {
    await expectLowering(
      [
        ['throw message Done(class: "a.B")', { kind: 'message' }],
        ['emit message Notify(expression: "${x}")', { kind: 'message' }],
        ['throw message', { kind: 'message' }],
        ['emit message Notify("Ping")', messageDef('Ping')],
      ],
      inProcess,
      (process) =>
        process.flowElements.flatMap((fe) =>
          fe.kind === 'endEvent' || fe.kind === 'intermediateThrowEvent'
            ? [fe.eventDefinition]
            : [],
        )[0],
    );
  });
});

describe('astToIr: compensation', () => {
  const shape = (container: FlowContainer) => ({
    elements: container.flowElements.map((fe) =>
      fe.kind === 'boundaryEvent' && fe.compensationHandler !== undefined
        ? `${fe.id} -> handler ${fe.compensationHandler}`
        : `${fe.kind} ${fe.id}`,
    ),
    flows: container.sequenceFlows.map((flow) => flow.id),
  });

  it('a step undo block compiles to a boundary and a handler with no sequence flow, whatever the handler or the host', async () => {
    const actual = {
      service: shape(
        await ir(
          'process P { service A(class: "a") on A: compensation { service Refund(class: "r") } }',
        ),
      ),
      subprocess: shape(
        await ir(
          'process P { service A(class: "a") on A: compensation { subprocess Undo { user Inner } } }',
        ),
      ),
      empty: shape(
        await ir('process P { service A(class: "a") on A: compensation { } }'),
      ),
      repeatedHost: shape(
        await ir(
          'process P { user A for each x in xs on A: compensation { user Refund } }',
        ),
      ),
      hostInSubprocess: shape(
        subProcess(
          await ir(
            'process P { subprocess S { service A(class: "a") on A: compensation { user Refund } } }',
          ),
          'S',
        ),
      ),
    };
    const flow = (from: string, to: string) => edge(from, to).id;
    expect(actual).toEqual({
      service: {
        elements: [
          'startEvent StartEvent_P',
          'serviceTask A',
          'Boundary_A_compensation -> handler Refund',
          'serviceTask Refund',
          'endEvent EndEvent_P',
        ],
        flows: [flow('StartEvent_P', 'A'), flow('A', 'EndEvent_P')],
      },
      subprocess: {
        elements: [
          'startEvent StartEvent_P',
          'serviceTask A',
          'Boundary_A_compensation -> handler Undo',
          'subProcess Undo',
          'endEvent EndEvent_P',
        ],
        flows: [flow('StartEvent_P', 'A'), flow('A', 'EndEvent_P')],
      },
      empty: {
        elements: [
          'startEvent StartEvent_P',
          'serviceTask A',
          'boundaryEvent Boundary_A_compensation',
          'endEvent EndEvent_P',
        ],
        flows: [flow('StartEvent_P', 'A'), flow('A', 'EndEvent_P')],
      },
      repeatedHost: {
        elements: [
          'startEvent StartEvent_P',
          'userTask A',
          'Boundary_A_compensation -> handler Refund',
          'userTask Refund',
          'endEvent EndEvent_P',
        ],
        flows: [flow('StartEvent_P', 'A'), flow('A', 'EndEvent_P')],
      },
      hostInSubprocess: {
        elements: [
          'startEvent StartEvent_S',
          'serviceTask A',
          'Boundary_A_compensation -> handler Refund',
          'userTask Refund',
          'endEvent EndEvent_S',
        ],
        flows: [flow('StartEvent_S', 'A'), flow('A', 'EndEvent_S')],
      },
    });
  });

  it('a subprocess undo step keeps its own body flows, and a repeated host keeps its repetition while the handler carries none', async () => {
    const result = await ir(
      'process P { user A for each x in xs on A: compensation { subprocess Undo { user Inner } } }',
    );
    const undo = subProcess(result, 'Undo');
    const flow = (from: string, to: string) => edge(from, to).id;
    expect({
      undo: shape(undo),
      host: byId(result, 'A'),
      handlerLoop: undo.loop,
    }).toEqual({
      undo: {
        elements: [
          'startEvent StartEvent_Undo',
          'userTask Inner',
          'endEvent EndEvent_Undo',
        ],
        flows: [
          flow('StartEvent_Undo', 'Inner'),
          flow('Inner', 'EndEvent_Undo'),
        ],
      },
      host: {
        kind: 'userTask',
        id: 'A',
        loop: { collection: 'xs', elementVariable: 'x' },
      },
      handlerLoop: undefined,
    });
  });

  it('a throw or emit compiles to its activityRef when it names a step, and to none otherwise', async () => {
    await expectLowering(
      [
        [
          'throw compensation(Refund)',
          { kind: 'compensation', activityRef: 'Refund' },
        ],
        [
          'throw compensation(`Refund`)',
          { kind: 'compensation', activityRef: 'Refund' },
        ],
        ['throw compensation', { kind: 'compensation' }],
        [
          'emit compensation Sent(Refund)',
          { kind: 'compensation', activityRef: 'Refund' },
        ],
        ['emit compensation Sent', { kind: 'compensation' }],
      ],
      (written) => `process P { user Refund ${written} }`,
      (process) => {
        const node = process.flowElements.find((fe) =>
          fe.kind === 'endEvent'
            ? fe.eventDefinition !== undefined
            : fe.kind === 'intermediateThrowEvent',
        );
        return node !== undefined && 'eventDefinition' in node
          ? node.eventDefinition
          : undefined;
      },
    );
  });
});

describe('astToIr: scripts loaded from a file', () => {
  it('a loaded script compiles to its format, empty body and path in a script task, a listener and a nested parameter value', async () => {
    const result = await ir(
      'process P {\n' +
        '  script Sc(resultVariable: "out") ```JS``` from "deployment://calc.js"\n' +
        '  script Both ```groovy\nx = 1\n``` from "scripts/both.groovy"\n' +
        '  script Dyn {\n' +
        '    input m = { "k": [```groovy``` from "${dir}/k.groovy"] }\n' +
        '  } ```groovy\ny = 2\n```\n' +
        '  service M(class: "com.example.C") {\n' +
        '    on end ```javascript``` from "classpath://bye.js"\n' +
        '  }\n' +
        '}',
    );
    const [sc, both, dyn, svc] = result.flowElements.slice(1, -1);
    expect(sc).toEqual({
      ...scriptTask('Sc', 'JS', ''),
      resource: 'deployment://calc.js',
      resultVariable: 'out',
    });
    expect(both).toEqual({
      ...scriptTask('Both', 'groovy', 'x = 1\n'),
      resource: 'scripts/both.groovy',
    });
    expect(dyn).toEqual({
      ...scriptTask('Dyn', 'groovy', 'y = 2\n'),
      inputParameters: [
        {
          name: 'm',
          value: {
            kind: 'map',
            entries: [
              {
                key: 'k',
                value: {
                  kind: 'list',
                  items: [
                    {
                      kind: 'script',
                      format: 'groovy',
                      code: '',
                      resource: '${dir}/k.groovy',
                    },
                  ],
                },
              },
            ],
          },
        },
      ],
    });
    expect(svc).toMatchObject({
      executionListeners: [
        {
          event: 'end',
          binding: {
            kind: 'script',
            format: 'javascript',
            code: '',
            resource: 'classpath://bye.js',
          },
        },
      ],
    });
  });
});

describe('astToIr: script conditions', () => {
  const groovy = (code: string, resource?: string) => ({
    kind: 'script',
    format: 'groovy',
    code,
    ...(resource === undefined ? {} : { resource }),
  });
  const flowConditions = (container: FlowContainer): unknown[] =>
    container.sequenceFlows
      .map((flow) => flow.conditionExpression)
      .filter((c) => c !== undefined);
  const conditionalDefs = (container: FlowContainer): unknown[] =>
    container.flowElements.flatMap((fe) =>
      'eventDefinition' in fe && fe.eventDefinition?.kind === 'conditional'
        ? [fe.eventDefinition.condition]
        : [],
    );

  it('a script condition compiles to the script Operaton runs, code trimmed and language as written', async () => {
    await expectLowering(
      [
        ['if (```groovy amount > 100```) { user A }', [groovy('amount > 100')]],
        [
          'if (x) { user A } else if (```JS  a < b ```) { user B }',
          ['${x}', { kind: 'script', format: 'JS', code: 'a < b' }],
        ],
        ['while (```groovy\n  n < 3\n```) { user A }', [groovy('n < 3')]],
        ['do { user A } while (```groovy ok```)', [groovy('ok')]],
        [
          'parallel { if (```groovy a```) { user A } else { user B } }',
          [groovy('a')],
        ],
        [
          'if (```juel ${a}```) { user A }',
          [{ kind: 'script', format: 'juel', code: '${a}' }],
        ],
        [
          'if (```groovy``` from "deployment://c.groovy") { user A }',
          [groovy('', 'deployment://c.groovy')],
        ],
        [
          'user Check on Check: condition(```groovy ready```) { user B }',
          [groovy('ready')],
        ],
        [
          'await condition(```groovy\n  ready\n``` from "deployment://c.groovy")',
          [groovy('ready', 'deployment://c.groovy')],
        ],
      ],
      inProcess,
      (process) => [...flowConditions(process), ...conditionalDefs(process)],
    );
  });
});

describe("astToIr: a condition trigger's variable name and events", () => {
  const conditionalDefsDeep = (container: FlowContainer): unknown[] =>
    container.flowElements.flatMap((fe) => [
      ...('eventDefinition' in fe && fe.eventDefinition?.kind === 'conditional'
        ? [fe.eventDefinition]
        : []),
      ...(fe.kind === 'subProcess' ? conditionalDefsDeep(fe) : []),
    ]);
  const amount = conditionDef('${amount > 100}');

  it('a condition trigger compiles its narrowing settings as text on every position', async () => {
    await expectLowering(
      [
        [
          'on condition(amount > 100, variableName: "amount", variableEvents: "create, update") { user A }',
          [
            {
              ...amount,
              variableName: 'amount',
              variableEvents: 'create, update',
            },
          ],
        ],
        [
          'user T on T: condition(amount > 100, variableName: amount, variableEvents: update, alongside) { user B }',
          [{ ...amount, variableName: 'amount', variableEvents: 'update' }],
        ],
        [
          'await condition(amount > 100, variableEvents: "delete,")',
          [{ ...amount, variableEvents: 'delete,' }],
        ],
        [
          'await { condition(amount > 100, variableName: "\\${x}") { user A } timer("PT1H") { user B } }',
          [{ ...amount, variableName: '${x}' }],
        ],
        [
          'start S condition(amount > 100, variableName: "amount", variableEvents: "update") user A',
          [{ ...amount, variableName: 'amount', variableEvents: 'update' }],
        ],
        ['await condition(amount > 100)', [amount]],
      ],
      inProcess,
      conditionalDefsDeep,
    );
  });
});

describe('astToIr: form properties', () => {
  // Compiled from the parsed tree; the validator's form properties rules are not applied here.
  const SOURCE = `process p {
  start S {
    form properties { ticket: string }
  }
  user Review {
    form { note: string "Note" }
    form properties {
      amount: number "Amount" = 5 (required: true, readable: false, writable: false, variable: "total", expression: "#{bean.x}")
      memo: any
      kind: enum "Kind" = "a" {
        a "Alpha"
        b
      }
      due: date (pattern: "yyyy-MM-dd")
      urgent: boolean = "#{bean.urgent}" (required: false, writable: true)
    }
  }
}`;

  it('a form properties block compiles to the element form properties, beside the form fields, with any as no type', async () => {
    const result = await ir(SOURCE);
    expect(byId(result, 'S')).toEqual({
      kind: 'startEvent',
      id: 'S',
      formProperties: [{ id: 'ticket', type: 'string' }],
    });
    expect(byId(result, 'Review')).toEqual({
      kind: 'userTask',
      id: 'Review',
      formFields: [{ id: 'note', type: 'string', label: 'Note' }],
      formProperties: [
        {
          id: 'amount',
          name: 'Amount',
          type: 'number',
          defaultValue: '5',
          required: true,
          readable: false,
          writable: false,
          variable: 'total',
          expression: '#{bean.x}',
        },
        { id: 'memo' },
        {
          id: 'kind',
          name: 'Kind',
          type: 'enum',
          defaultValue: 'a',
          values: [{ id: 'a', label: 'Alpha' }, { id: 'b' }],
        },
        { id: 'due', type: 'date', datePattern: 'yyyy-MM-dd' },
        {
          id: 'urgent',
          type: 'boolean',
          defaultValue: '#{bean.urgent}',
          required: false,
          writable: true,
        },
      ],
    });
  });
});
