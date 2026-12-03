import { describe, expect, it } from 'vitest';

import { irToXml } from '../src/ir-to-xml.js';
import { xmlToIr } from '../src/xml-to-ir.js';
import { isGateway, type FlowContainer } from '../src/ir/types.js';
import { ir } from './helpers/parse.js';

const inProcess = (statements: string): string => `process P { ${statements} }`;

/** Element ids, flows as `source -> target [condition]`, and default flows, each as a whole set. */
function shape(container: FlowContainer) {
  const condition = (c: unknown): string =>
    c === undefined ? '' : ` [${typeof c === 'string' ? c : 'script'}]`;
  return {
    elements: container.flowElements.map((fe) => fe.id).sort(),
    flows: container.sequenceFlows
      .map(
        (f) =>
          `${f.sourceRef} -> ${f.targetRef}${condition(f.conditionExpression)}`,
      )
      .sort(),
    defaults: Object.fromEntries(
      container.flowElements.flatMap((fe) =>
        'defaultFlowId' in fe && fe.defaultFlowId !== undefined
          ? [[fe.id, fe.defaultFlowId]]
          : [],
      ),
    ),
  };
}

describe('astToIr: the flows of routes keep the branch order', () => {
  // Red when the flow of an empty branch, drawn once the next statement is
  // known, lands behind the flows of the branches written after it.
  it.each<[string, string, string[]]>([
    [
      'an empty branch before a branch with a body',
      'service C(class: "a.B") then { if (a) { } if (b) { user X } } user Y',
      ['C -> Y [${a}]', 'C -> X [${b}]'],
    ],
    [
      'two empty branches around one with a body',
      'service C(class: "a.B") then { if (a) { } if (b) { user X } if (c) { } } user Y',
      ['C -> Y [${a}]', 'C -> X [${b}]', 'C -> Y [${c}]'],
    ],
  ])('%s', async (_title, statements, flows) => {
    const process = await ir(inProcess(statements));

    expect(
      process.sequenceFlows
        .filter((f) => f.sourceRef === 'C')
        .map(
          (f) =>
            `C -> ${f.targetRef}${
              f.conditionExpression === undefined
                ? ''
                : ` [${f.conditionExpression as string}]`
            }`,
        ),
    ).toEqual(flows);
  });
});

describe('astToIr: a path that stops', () => {
  // Red when a stopped branch is joined again, or when the tail of a stopped
  // path mints an end event.
  it.each<[string, string, ReturnType<typeof shape>]>([
    [
      'a stopped parallel branch draws no flow to the join and the other branch flows straight on',
      'parallel { { service A(class: "a.B") stop } { user R } } user Z',
      {
        elements: [
          'A',
          'EndEvent_P',
          'Gateway_P_0_fork',
          'R',
          'StartEvent_P',
          'Z',
        ].sort(),
        flows: [
          'StartEvent_P -> Gateway_P_0_fork',
          'Gateway_P_0_fork -> A',
          'Gateway_P_0_fork -> R',
          'R -> Z',
          'Z -> EndEvent_P',
        ].sort(),
        defaults: {},
      },
    ],
    [
      'every parallel branch stopping at the process tail leaves no join and no end event',
      'parallel { { user A stop } { user B stop } }',
      {
        elements: ['A', 'B', 'Gateway_P_0_fork', 'StartEvent_P'].sort(),
        flows: [
          'StartEvent_P -> Gateway_P_0_fork',
          'Gateway_P_0_fork -> A',
          'Gateway_P_0_fork -> B',
        ].sort(),
        defaults: {},
      },
    ],
    [
      'an if without else whose then stops sends the default flow straight to the next statement',
      'if (x) { user A stop } user B',
      {
        elements: [
          'A',
          'B',
          'EndEvent_P',
          'Gateway_P_0_split',
          'StartEvent_P',
        ].sort(),
        flows: [
          'StartEvent_P -> Gateway_P_0_split',
          'Gateway_P_0_split -> A [${x}]',
          'Gateway_P_0_split -> B',
          'B -> EndEvent_P',
        ].sort(),
        defaults: { Gateway_P_0_split: 'Flow_Gateway_P_0_split_default' },
      },
    ],
    [
      'an if with else whose then stops sends the else tail straight to the next statement',
      'if (x) { user A stop } else { user B } user C',
      {
        elements: [
          'A',
          'B',
          'C',
          'EndEvent_P',
          'Gateway_P_0_split',
          'StartEvent_P',
        ].sort(),
        flows: [
          'StartEvent_P -> Gateway_P_0_split',
          'Gateway_P_0_split -> A [${x}]',
          'Gateway_P_0_split -> B',
          'B -> C',
          'C -> EndEvent_P',
        ].sort(),
        defaults: { Gateway_P_0_split: 'Flow_Gateway_P_0_split_default' },
      },
    ],
    [
      'a stopped race branch draws no flow to the join',
      'await { message("M") { user X stop } signal("S") { user Y } } user Z',
      {
        elements: [
          'Catch_P_0_b0',
          'Catch_P_0_b1',
          'EndEvent_P',
          'Gateway_P_0_race',
          'StartEvent_P',
          'X',
          'Y',
          'Z',
        ].sort(),
        flows: [
          'StartEvent_P -> Gateway_P_0_race',
          'Gateway_P_0_race -> Catch_P_0_b0',
          'Gateway_P_0_race -> Catch_P_0_b1',
          'Catch_P_0_b0 -> X',
          'Catch_P_0_b1 -> Y',
          'Y -> Z',
          'Z -> EndEvent_P',
        ].sort(),
        defaults: {},
      },
    ],
    [
      'a step before stop is left with no outgoing flow and no end event is minted',
      'user R(assignee: "demo") stop',
      {
        elements: ['R', 'StartEvent_P'].sort(),
        flows: ['StartEvent_P -> R'],
        defaults: {},
      },
    ],
    [
      'a stopped boundary handler body mints no end event',
      'user Host on Host: error { service F(class: "a.B") stop }',
      {
        elements: [
          'Boundary_Host_error',
          'EndEvent_P',
          'F',
          'Host',
          'StartEvent_P',
        ].sort(),
        flows: [
          'StartEvent_P -> Host',
          'Host -> EndEvent_P',
          'Boundary_Host_error -> F',
        ].sort(),
        defaults: {},
      },
    ],
    [
      'an if whose then ends keeps its merge, only a stop drops one',
      'if (x) { end A } else { user B }',
      {
        elements: [
          'A',
          'B',
          'EndEvent_P',
          'Gateway_P_0_join',
          'Gateway_P_0_split',
          'StartEvent_P',
        ].sort(),
        flows: [
          'StartEvent_P -> Gateway_P_0_split',
          'Gateway_P_0_split -> A [${x}]',
          'Gateway_P_0_split -> B',
          'B -> Gateway_P_0_join',
          'Gateway_P_0_join -> EndEvent_P',
        ].sort(),
        defaults: { Gateway_P_0_split: 'Flow_Gateway_P_0_split_default' },
      },
    ],
  ])('%s', async (_title, statements, expected) => {
    expect(shape(await ir(inProcess(statements)))).toEqual(expected);
  });
});

describe('astToIr: a join that a stop leaves with one flow', () => {
  const joinOf = async (statements: string) => {
    const process = await ir(inProcess(statements));
    const join = process.flowElements
      .filter(isGateway)
      .find((fe) => fe.id.endsWith('_join'));
    return {
      join: join && {
        label: join.name,
        asyncBefore: 'asyncBefore' in join ? join.asyncBefore : undefined,
        listeners: join.executionListeners?.map((l) => l.event),
      },
      flows: process.sequenceFlows
        .filter(
          (f) => f.sourceRef.endsWith('_join') || f.targetRef.endsWith('_join'),
        )
        .map((f) => `${f.sourceRef} -> ${f.targetRef}`),
    };
  };

  // Red when the pruned join takes its label, async flag or listeners with it
  // again, which drops what the author wrote without a word.
  it.each<[string, string, Awaited<ReturnType<typeof joinOf>>]>([
    [
      'a label keeps the join of a parallel',
      'parallel (joinLabel: "Merged") { { user A stop } { user B } } user Z',
      {
        join: { label: 'Merged', asyncBefore: undefined, listeners: undefined },
        flows: ['B -> Gateway_P_0_join', 'Gateway_P_0_join -> Z'],
      },
    ],
    [
      'an async flag keeps the join of an if',
      'if (x) (joinAsyncBefore: true) { user A stop } else { user B } user Z',
      {
        join: { label: undefined, asyncBefore: true, listeners: undefined },
        flows: ['B -> Gateway_P_0_join', 'Gateway_P_0_join -> Z'],
      },
    ],
    [
      'a join listener keeps the join of a parallel',
      'parallel { on joinStart(class: "a.J") {} { user A stop } { user B } } user Z',
      {
        join: {
          label: undefined,
          asyncBefore: undefined,
          listeners: ['start'],
        },
        flows: ['B -> Gateway_P_0_join', 'Gateway_P_0_join -> Z'],
      },
    ],
    [
      'a join with nothing configured is dropped and the flow runs on',
      'parallel { { user A stop } { user B } } user Z',
      { join: undefined, flows: [] },
    ],
  ])('%s', async (_title, statements, expected) => {
    expect(await joinOf(statements)).toEqual(expected);
  });
});

describe('astToIr: routes on a step', () => {
  // Red when a route gets a gateway again, when `else` stops being the step's
  // default, or when a branch tail goes anywhere but the next statement.
  it.each<[string, string, ReturnType<typeof shape>]>([
    [
      'one condition and else leave the step through a conditioned flow and its default',
      'service C(class: "a.B") then { if (a) { user X } else { user Y } } user Z',
      {
        elements: ['C', 'EndEvent_P', 'StartEvent_P', 'X', 'Y', 'Z'].sort(),
        flows: [
          'StartEvent_P -> C',
          'C -> X [${a}]',
          'C -> Y',
          'X -> Z',
          'Y -> Z',
          'Z -> EndEvent_P',
        ].sort(),
        defaults: { C: 'Flow_C_default' },
      },
    ],
    [
      'two conditions and else take every true one and else only when none holds',
      'service C(class: "a.B") then { if (a) { user X } if (b) { user Y } else { user W } } user Z',
      {
        elements: [
          'C',
          'EndEvent_P',
          'StartEvent_P',
          'W',
          'X',
          'Y',
          'Z',
        ].sort(),
        flows: [
          'StartEvent_P -> C',
          'C -> X [${a}]',
          'C -> Y [${b}]',
          'C -> W',
          'X -> Z',
          'Y -> Z',
          'W -> Z',
          'Z -> EndEvent_P',
        ].sort(),
        defaults: { C: 'Flow_C_default' },
      },
    ],
    [
      'two conditions without else and nothing after end each branch in the implicit end',
      'service C(class: "a.B") then { if (a) { user X } if (b) { user Y } }',
      {
        elements: ['C', 'EndEvent_P', 'StartEvent_P', 'X', 'Y'].sort(),
        flows: [
          'StartEvent_P -> C',
          'C -> X [${a}]',
          'C -> Y [${b}]',
          'X -> EndEvent_P',
          'Y -> EndEvent_P',
        ].sort(),
        defaults: {},
      },
    ],
    [
      'a bare branch beside a condition leaves through an unconditioned flow',
      'user C then { { user X } if (b) { user Y } } user Z',
      {
        elements: ['C', 'EndEvent_P', 'StartEvent_P', 'X', 'Y', 'Z'].sort(),
        flows: [
          'StartEvent_P -> C',
          'C -> X',
          'C -> Y [${b}]',
          'X -> Z',
          'Y -> Z',
          'Z -> EndEvent_P',
        ].sort(),
        defaults: {},
      },
    ],
    [
      'empty branches draw their flows straight to the next statement, else as the default',
      'service C(class: "a.B") then { if (a) { } else { } } user Z',
      {
        elements: ['C', 'EndEvent_P', 'StartEvent_P', 'Z'].sort(),
        flows: [
          'StartEvent_P -> C',
          'C -> Z [${a}]',
          'C -> Z',
          'Z -> EndEvent_P',
        ].sort(),
        defaults: { C: 'Flow_C_default' },
      },
    ],
    [
      'a script condition lands on the step flow as a script',
      'service C(class: "a.B") then { if (```groovy ok```) { user X } else { user Y } } user Z',
      {
        elements: ['C', 'EndEvent_P', 'StartEvent_P', 'X', 'Y', 'Z'].sort(),
        flows: [
          'StartEvent_P -> C',
          'C -> X [script]',
          'C -> Y',
          'X -> Z',
          'Y -> Z',
          'Z -> EndEvent_P',
        ].sort(),
        defaults: { C: 'Flow_C_default' },
      },
    ],
    [
      'routes whose every branch stops draw no flow to the next statement',
      'service C(class: "a.B") then { if (a) { user X stop } else { user Y stop } } user Z',
      {
        elements: ['C', 'EndEvent_P', 'StartEvent_P', 'X', 'Y', 'Z'].sort(),
        flows: [
          'StartEvent_P -> C',
          'C -> X [${a}]',
          'C -> Y',
          'Z -> EndEvent_P',
        ].sort(),
        defaults: { C: 'Flow_C_default' },
      },
    ],
    [
      'routes on a sub-process leave the sub-process itself',
      'subprocess S { user In } then { if (a) { user X } } user Z',
      {
        elements: ['EndEvent_P', 'S', 'StartEvent_P', 'X', 'Z'].sort(),
        flows: [
          'StartEvent_P -> S',
          'S -> X [${a}]',
          'X -> Z',
          'Z -> EndEvent_P',
        ].sort(),
        defaults: {},
      },
    ],
  ])('%s', async (_title, statements, expected) => {
    expect(shape(await ir(inProcess(statements)))).toEqual(expected);
  });
});

describe('irToXml: routes on a step and stopped paths', () => {
  it('the exported XML carries the default attribute and the conditioned flows of a step, and no end event for a stopped path', async () => {
    const compiled = await ir(
      inProcess(
        'service C(class: "a.B") then { if (a) { user X stop } if (b) { user Y stop } else { user W stop } }',
      ),
    );
    const xml = await irToXml([compiled]);
    const imported = await xmlToIr(xml);
    expect({
      warnings: imported.warnings,
      shape: shape(imported.processes[0]!),
    }).toEqual({ warnings: [], shape: shape(compiled) });
    const step = /<[a-z]+:?serviceTask[^>]*>/.exec(xml)?.[0] ?? '';
    const flows = [
      ...xml.matchAll(
        /<[a-z]*:?sequenceFlow id="([^"]+)"(?: name="[^"]*")? sourceRef="C" targetRef="([^"]+)"(?:\s*\/>|>\s*<[a-z]*:?conditionExpression[^>]*>([^<]*)<)/g,
      ),
    ].map((m) => [m[1], m[2], m[3]]);
    expect({
      defaultAttribute: /default="([^"]+)"/.exec(step)?.[1],
      flows,
      endEvents: [...xml.matchAll(/<[a-z]*:?endEvent /g)].length,
    }).toEqual({
      defaultAttribute: 'Flow_C_default',
      flows: [
        ['Flow_C_X', 'X', '${a}'],
        ['Flow_C_Y', 'Y', '${b}'],
        ['Flow_C_default', 'W', undefined],
      ],
      endEvents: 0,
    });
  });
});
