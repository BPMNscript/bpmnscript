import { describe, it, expect } from 'vitest';
import {
  normalizeIr,
  NORMALIZATIONS,
  type NormalizationName,
} from './normalize-ir.js';
import type {
  BpmnProcess,
  EventDefinition,
  FlowElement,
  SequenceFlow,
} from '@bpmn-script/transform';

function process(
  flowElements: FlowElement[],
  sequenceFlows: SequenceFlow[],
): BpmnProcess {
  return { id: 'Process_1', isExecutable: true, flowElements, sequenceFlows };
}

function boundary(
  id: string,
  attachedToRef: string,
  eventDefinition: EventDefinition,
  cancelActivity?: false,
  compensationHandler?: string,
): FlowElement {
  return {
    kind: 'boundaryEvent',
    id,
    attachedToRef,
    eventDefinition,
    ...(cancelActivity === false ? { cancelActivity } : {}),
    ...(compensationHandler === undefined ? {} : { compensationHandler }),
  } as FlowElement;
}

const ERROR_A = { kind: 'error', errorCode: 'A' } as const;
const ERROR_B = { kind: 'error', errorCode: 'B' } as const;
const CANCEL = { kind: 'message', messageName: 'Cancel' } as const;
const TIMER_PT2H = {
  kind: 'timer',
  timerKind: 'duration',
  expression: 'PT2H',
} as const;

describe('normalizeIr', () => {
  // Each boundary pair differs in one signature axis (payload, host,
  // interrupting flag); dropping that axis collapses the pair onto `#1`.
  it('re-keys boundaries and gateways by content regardless of authored ids and order, and leaves tasks and events alone', () => {
    const tasks: FlowElement[] = [
      { kind: 'userTask', id: 'Pack', name: 'Pack the order' },
      { kind: 'userTask', id: 'Ship' },
      { kind: 'endEvent', id: 'EndEvent_Timeout_Boundary' },
    ];
    const authored = process(
      [
        ...tasks,
        { kind: 'exclusiveGateway', id: 'Decide', name: 'Packed?' },
        boundary('Boundary_Pack_error', 'Pack', ERROR_A),
        boundary('Boundary_Pack_error_2', 'Pack', ERROR_B),
        boundary('Boundary_Ship_error', 'Ship', ERROR_A),
        boundary('Boundary_Pack_message', 'Pack', CANCEL),
        boundary('Boundary_Pack_message_2', 'Pack', CANCEL, false),
      ],
      [
        { id: 'Flow_1', sourceRef: 'Pack', targetRef: 'Decide' },
        { id: 'Flow_2', sourceRef: 'Boundary_Pack_error', targetRef: 'Ship' },
      ],
    );
    const reordered = process(
      [
        boundary('B5', 'Pack', CANCEL, false),
        boundary('B4', 'Pack', CANCEL),
        boundary('B3', 'Ship', ERROR_A),
        boundary('B2', 'Pack', ERROR_B),
        boundary('B1', 'Pack', ERROR_A),
        { kind: 'exclusiveGateway', id: 'Gateway_p_0_split', name: 'Packed?' },
        ...tasks,
      ],
      [
        { id: 'Flow_X', sourceRef: 'Pack', targetRef: 'Gateway_p_0_split' },
        { id: 'Flow_Y', sourceRef: 'B1', targetRef: 'Ship' },
      ],
    );

    const errorA =
      'Boundary_[host:Pack]_[trigger:error]_[code:A]_[interrupting]';
    const normalized = normalizeIr(authored);
    expect(normalizeIr(reordered)).toEqual(normalized);
    expect(normalized.flowElements).toEqual([
      boundary(errorA, 'Pack', ERROR_A),
      boundary(
        'Boundary_[host:Pack]_[trigger:error]_[code:B]_[interrupting]',
        'Pack',
        ERROR_B,
      ),
      boundary(
        'Boundary_[host:Pack]_[trigger:message]_[code:Cancel]_[interrupting]',
        'Pack',
        CANCEL,
      ),
      boundary(
        'Boundary_[host:Pack]_[trigger:message]_[code:Cancel]_[non-interrupting]',
        'Pack',
        CANCEL,
        false,
      ),
      boundary(
        'Boundary_[host:Ship]_[trigger:error]_[code:A]_[interrupting]',
        'Ship',
        ERROR_A,
      ),
      { kind: 'endEvent', id: 'EndEvent_Timeout_Boundary' },
      {
        kind: 'exclusiveGateway',
        id: 'Gateway_exclusiveGateway_[in:Pack]_[out:]',
        name: 'Packed?',
      },
      { kind: 'userTask', id: 'Pack', name: 'Pack the order' },
      { kind: 'userTask', id: 'Ship' },
    ]);
    expect(normalized.sequenceFlows.map((sf) => sf.id)).toEqual([
      `Flow_${errorA}_Ship`,
      'Flow_Pack_Gateway_exclusiveGateway_[in:Pack]_[out:]',
    ]);
  });

  it.each([
    {
      title: 'an inclusive fork and join, default flow re-keyed with the fork',
      shape: (fork: string, join: string, dflt: string): BpmnProcess =>
        process(
          [
            { kind: 'inclusiveGateway', id: fork, defaultFlowId: dflt },
            { kind: 'userTask', id: 'Review' },
            { kind: 'userTask', id: 'Skip' },
            { kind: 'inclusiveGateway', id: join },
          ],
          [
            {
              id: 'Flow_1',
              sourceRef: fork,
              targetRef: 'Review',
              conditionExpression: '${big}',
            },
            { id: dflt, sourceRef: fork, targetRef: 'Skip' },
            { id: 'Flow_3', sourceRef: 'Review', targetRef: join },
            { id: 'Flow_4', sourceRef: 'Skip', targetRef: join },
          ],
        ),
      authored: ['Any', 'AllDone', 'ToSkip'] as const,
      synthesized: [
        'Gateway_p_0_fork',
        'Gateway_p_0_join',
        'Flow_Gateway_p_0_fork_default',
      ] as const,
      gateways: [
        {
          kind: 'inclusiveGateway',
          id: 'Gateway_inclusiveGateway_[in:]_[out:Review,Skip]',
          defaultFlowId:
            'Flow_Gateway_inclusiveGateway_[in:]_[out:Review,Skip]_Skip',
        },
        {
          kind: 'inclusiveGateway',
          id: 'Gateway_inclusiveGateway_[in:Review,Skip]_[out:]',
        },
      ],
    },
    {
      title: 'an event-based race',
      shape: (id: string): BpmnProcess =>
        process(
          [
            { kind: 'eventBasedGateway', id },
            {
              kind: 'intermediateCatchEvent',
              id: 'Wait',
              eventDefinition: TIMER_PT2H,
            },
            { kind: 'userTask', id: 'Escalate' },
          ],
          [
            { id: 'Flow_1', sourceRef: 'Escalate', targetRef: id },
            { id: 'Flow_2', sourceRef: id, targetRef: 'Wait' },
          ],
        ),
      authored: ['FirstOf'] as const,
      synthesized: ['Gateway_p_1_race'] as const,
      gateways: [
        {
          kind: 'eventBasedGateway',
          id: 'Gateway_eventBasedGateway_[in:Escalate]_[out:Wait]',
        },
      ],
    },
  ])(
    'keys $title by position, so authored and synthesized ids meet',
    ({ shape, authored, synthesized, gateways }) => {
      const build = shape as (...ids: string[]) => BpmnProcess;
      const normalized = normalizeIr(build(...authored));
      expect(normalizeIr(build(...synthesized))).toEqual(normalized);
      expect(
        normalized.flowElements.filter((fe) => fe.kind.endsWith('Gateway')),
      ).toEqual(gateways);
    },
  );

  // Revert: the `subProcess` branch returning its normalized container
  // without `reKeyedDefault` leaves the block row's default at `Flow_2`.
  it.each([
    [
      'a task naming a generated route',
      'userTask',
      'Flow_2',
      'Flow_Triage_Skip',
    ],
    [
      'a block naming a generated route',
      'subProcess',
      'Flow_2',
      'Flow_Triage_Skip',
    ],
    ['a task naming no default', 'userTask', undefined, undefined],
  ] as const)(
    "re-keys %s's defaultFlowId with the flow it names, and adds none where there is none",
    (_title, kind, authored, expected) => {
      const triage: FlowElement =
        kind === 'subProcess'
          ? { kind, id: 'Triage', flowElements: [], sequenceFlows: [] }
          : { kind, id: 'Triage' };
      const normalized = normalizeIr(
        process(
          [
            {
              ...triage,
              ...(authored === undefined ? {} : { defaultFlowId: authored }),
            },
            { kind: 'userTask', id: 'Review' },
            { kind: 'userTask', id: 'Skip' },
          ],
          [
            {
              id: 'Flow_1',
              sourceRef: 'Triage',
              targetRef: 'Review',
              conditionExpression: '${big}',
            },
            { id: 'Flow_2', sourceRef: 'Triage', targetRef: 'Skip' },
          ],
        ),
      );
      // Without a default both flows are routes, so their order is kept.
      expect(normalized.flowElements.find((fe) => fe.id === 'Triage')).toEqual({
        ...triage,
        ...(expected === undefined
          ? { routeOrder: ['Review ${big}', 'Skip <none>'] }
          : { defaultFlowId: expected }),
      });
      expect(normalized.sequenceFlows.map((sf) => sf.id)).toEqual([
        'Flow_Triage_Review',
        'Flow_Triage_Skip',
      ]);
    },
  );

  const JOIN = 'Gateway_exclusiveGateway_[in:A,B]_[out:E]';
  const TASKS: FlowElement[] = [
    { kind: 'userTask', id: 'A' },
    { kind: 'userTask', id: 'B' },
    { kind: 'userTask', id: 'E' },
  ];

  // Revert: drop the settings guard in `inlinePassThroughJoins` -> the kept
  // row red, its join inlined and its setting gone from the comparison.
  it.each([
    [
      'a pass-through join carrying a setting is kept and re-keyed',
      { asyncBefore: true as const },
      [...TASKS, { kind: 'exclusiveGateway', id: JOIN, asyncBefore: true }],
      [
        { id: `Flow_A_${JOIN}`, sourceRef: 'A', targetRef: JOIN },
        { id: `Flow_B_${JOIN}`, sourceRef: 'B', targetRef: JOIN },
        { id: `Flow_${JOIN}_E`, sourceRef: JOIN, targetRef: 'E' },
      ],
    ],
    [
      'a pass-through join carrying none is inlined',
      {},
      TASKS,
      [
        { id: 'Flow_A_E', sourceRef: 'A', targetRef: 'E' },
        { id: 'Flow_B_E', sourceRef: 'B', targetRef: 'E' },
      ],
    ],
  ])('%s', (_title, settings, flowElements, sequenceFlows) => {
    const ir = process(
      [
        ...TASKS,
        { kind: 'exclusiveGateway', id: 'Gateway_p_1_join', ...settings },
      ],
      [
        { id: 'Flow_A', sourceRef: 'A', targetRef: 'Gateway_p_1_join' },
        { id: 'Flow_B', sourceRef: 'B', targetRef: 'Gateway_p_1_join' },
        { id: 'Flow_J', sourceRef: 'Gateway_p_1_join', targetRef: 'E' },
      ],
    );
    expect(normalizeIr(ir)).toEqual({ ...ir, flowElements, sequenceFlows });
  });
});

const tasks = (...ids: string[]): FlowElement[] =>
  ids.map((id) => ({ kind: 'userTask', id }));
const flow = (id: string, sourceRef: string, targetRef: string) => ({
  id,
  sourceRef,
  targetRef,
});
const nested = (gateway: string, dflt: string): BpmnProcess =>
  process(
    [
      {
        kind: 'subProcess',
        id: 'S',
        flowElements: [
          ...tasks('A', 'B', 'C'),
          { kind: 'exclusiveGateway', id: gateway, defaultFlowId: dflt },
        ],
        sequenceFlows: [
          flow('f1', 'A', gateway),
          { ...flow('f2', gateway, 'B'), conditionExpression: '${x}' },
          flow(dflt, gateway, 'C'),
        ],
      },
    ],
    [],
  );
const fork = (gateway: FlowElement, flowIds: [string, string, string]) =>
  process(
    [...tasks('A', 'B', 'C'), gateway],
    [
      flow(flowIds[0], 'A', gateway.id),
      flow(flowIds[1], gateway.id, 'B'),
      flow(flowIds[2], gateway.id, 'C'),
    ],
  );

// A task leaving through a fork `gateway`, or directly when there is none,
// for B and C on conditions and for D otherwise.
const split = (
  gateway?: FlowElement,
  task: Record<string, unknown> = {},
): BpmnProcess => {
  const from = gateway?.id ?? 'A';
  return process(
    [
      { kind: 'serviceTask', id: 'A', ...BUILTIN, ...task } as FlowElement,
      ...tasks('B', 'C', 'D'),
      ...(gateway === undefined ? [] : [gateway]),
    ],
    [
      ...(gateway === undefined ? [] : [flow('f0', 'A', from)]),
      { ...flow('f1', from, 'B'), conditionExpression: '${b}' },
      { ...flow('f2', from, 'C'), conditionExpression: '${c}' },
      flow('f3', from, 'D'),
    ],
  );
};
// A task leaving to B on `${b}` through `kind` with a default to D, or through
// a plain flow when `kind` is undefined, where the default then sits on the task.
const oneRoute = (
  kind: 'exclusiveGateway' | 'inclusiveGateway' | undefined,
  hasDefault: boolean,
  host: Record<string, unknown> = {},
): BpmnProcess => {
  const from = kind === undefined ? 'A' : 'G';
  const defaultFlowId = hasDefault ? { defaultFlowId: 'f3' } : {};
  return process(
    [
      {
        kind: 'serviceTask',
        id: 'A',
        ...BUILTIN,
        ...(kind === undefined ? defaultFlowId : {}),
        ...host,
      } as FlowElement,
      ...tasks('B', 'D'),
      ...(kind === undefined
        ? []
        : [{ kind, id: 'G', ...defaultFlowId } as FlowElement]),
    ],
    [
      ...(kind === undefined ? [] : [flow('f0', 'A', 'G')]),
      { ...flow('f1', from, 'B'), conditionExpression: '${b}' },
      ...(hasDefault ? [flow('f3', from, 'D')] : []),
    ],
  );
};
// A task leaving to B and C on the two conditions, and to D by default when
// `hasDefault`, through an exclusive gateway, or directly when `viaGateway` is
// false, where the default then sits on the task.
const twoRoutes = (
  [forB, forC]: [string, string],
  viaGateway: boolean,
  hasDefault = false,
  host: Record<string, unknown> = {},
): BpmnProcess => {
  const from = viaGateway ? 'G' : 'A';
  const defaultFlowId = hasDefault ? { defaultFlowId: 'f3' } : {};
  return process(
    [
      {
        kind: 'serviceTask',
        id: 'A',
        ...BUILTIN,
        ...(viaGateway ? {} : defaultFlowId),
        ...host,
      } as FlowElement,
      ...tasks('B', 'C', 'D'),
      ...(viaGateway
        ? [
            {
              kind: 'exclusiveGateway',
              id: 'G',
              ...defaultFlowId,
            } as FlowElement,
          ]
        : []),
    ],
    [
      ...(viaGateway ? [flow('f0', 'A', 'G')] : []),
      { ...flow('f1', from, 'B'), conditionExpression: forB },
      { ...flow('f2', from, 'C'), conditionExpression: forC },
      ...(hasDefault ? [flow('f3', from, 'D')] : []),
    ],
  );
};
const BUILTIN = { binding: { kind: 'expression', expression: '${run}' } };
const CLASS_TASK = { binding: { kind: 'class', className: 'Route' } };
const DELEGATE_TASK = {
  binding: { kind: 'delegateExpression', expression: '${route}' },
};
const MI = { cardinality: '3' };
const PARAM = { name: 'v', value: { kind: 'text', text: '1' } };
const MI_AFTER = { cardinality: '3', asyncAfter: true };

describe('normalizeIr switches', () => {
  const ordered = process(tasks('A', 'B'), [
    flow('f1', 'A', 'B'),
    flow('f2', 'B', 'A'),
  ]);

  it.each<[string, BpmnProcess, BpmnProcess, NormalizationName[]]>([
    [
      'a named settings-free merge in front of a task',
      process(
        [
          ...tasks('A', 'B'),
          { kind: 'exclusiveGateway', id: 'M', name: 'Merged' },
        ],
        [flow('f1', 'A', 'M'), flow('f2', 'M', 'B')],
      ),
      process(tasks('A', 'B'), [flow('f1', 'A', 'B')]),
      ['gateway-names', 'pass-through-gateways'],
    ],
    [
      'a named settings-free fork behind a fork against one flat fork',
      process(
        [
          ...tasks('A', 'B', 'C'),
          { kind: 'parallelGateway', id: 'F' },
          { kind: 'parallelGateway', id: 'G', name: 'Both' },
        ],
        [
          flow('f0', 'F', 'A'),
          flow('f1', 'F', 'G'),
          flow('f2', 'G', 'B'),
          flow('f3', 'G', 'C'),
        ],
      ),
      process(
        [...tasks('A', 'B', 'C'), { kind: 'parallelGateway', id: 'F' }],
        [flow('f0', 'F', 'A'), flow('f2', 'F', 'B'), flow('f3', 'F', 'C')],
      ),
      ['gateway-names', 'nested-forks'],
    ],
    [
      'an extra settings-free merge in front of a task',
      process(
        [...tasks('A', 'B'), { kind: 'exclusiveGateway', id: 'M' }],
        [flow('f1', 'A', 'M'), flow('f2', 'M', 'B')],
      ),
      process(tasks('A', 'B'), [flow('f1', 'A', 'B')]),
      ['pass-through-gateways'],
    ],
    [
      'the same elements and flows in reversed order',
      ordered,
      process(tasks('B', 'A'), [flow('f2', 'B', 'A'), flow('f1', 'A', 'B')]),
      ['element-order'],
    ],
    [
      'a hand-named and a synthesized split',
      split({ kind: 'exclusiveGateway', id: 'Decide' }),
      split({ kind: 'exclusiveGateway', id: 'Gateway_p_0_split' }),
      ['synthesized-ids'],
    ],
    [
      'a hand-named and a synthesized gateway with a default flow inside a block',
      nested('Decide', 'ToC'),
      nested('Gateway_p_0_split', 'Flow_Gateway_p_0_split_default'),
      ['synthesized-ids'],
    ],
    [
      'several flows entering a task against an exclusive merge in front of it',
      process(
        [...tasks('A', 'B', 'C'), { kind: 'exclusiveGateway', id: 'M' }],
        [flow('f1', 'A', 'M'), flow('f2', 'B', 'M'), flow('f3', 'M', 'C')],
      ),
      process(tasks('A', 'B', 'C'), [
        flow('f1', 'A', 'C'),
        flow('f2', 'B', 'C'),
      ]),
      ['uncontrolled-flow'],
    ],
    [
      'two unconditioned flows leaving a task against a parallel fork after it',
      fork({ kind: 'parallelGateway', id: 'G' }, ['f1', 'f2', 'f3']),
      process(tasks('A', 'B', 'C'), [
        flow('f2', 'A', 'B'),
        flow('f3', 'A', 'C'),
      ]),
      ['uncontrolled-flow'],
    ],
    [
      'conditioned flows and a default leaving a task against an inclusive fork after it',
      split({ kind: 'inclusiveGateway', id: 'G', defaultFlowId: 'f3' }),
      split(undefined, { defaultFlowId: 'f3' }),
      ['uncontrolled-flow'],
    ],
    [
      'a single-route parallel gateway after a task',
      process(
        [...tasks('A', 'B'), { kind: 'parallelGateway', id: 'G' }],
        [flow('f1', 'A', 'G'), flow('f2', 'G', 'B')],
      ),
      process(tasks('A', 'B'), [flow('f1', 'A', 'B')]),
      ['pass-through-gateways'],
    ],
    [
      'a named parallel fork against a parallel split stays apart without gateway names',
      fork({ kind: 'parallelGateway', id: 'G', name: 'Both' }, [
        'f1',
        'f2',
        'f3',
      ]),
      process(tasks('A', 'B', 'C'), [
        flow('f2', 'A', 'B'),
        flow('f3', 'A', 'C'),
      ]),
      ['gateway-names', 'uncontrolled-flow'],
    ],
    [
      'a default flow into a second exclusive gateway against one gateway with both sets of routes',
      process(
        [
          ...tasks('A', 'B', 'C', 'D'),
          { kind: 'exclusiveGateway', id: 'G', defaultFlowId: 'fd' },
          { kind: 'exclusiveGateway', id: 'H', defaultFlowId: 'f3' },
        ],
        [
          flow('f0', 'A', 'G'),
          { ...flow('f1', 'G', 'B'), conditionExpression: '${c1}' },
          flow('fd', 'G', 'H'),
          { ...flow('f2', 'H', 'C'), conditionExpression: '${c2}' },
          flow('f3', 'H', 'D'),
        ],
      ),
      process(
        [
          ...tasks('A', 'B', 'C', 'D'),
          { kind: 'exclusiveGateway', id: 'G', defaultFlowId: 'f3' },
        ],
        [
          flow('f0', 'A', 'G'),
          { ...flow('f1', 'G', 'B'), conditionExpression: '${c1}' },
          { ...flow('f2', 'G', 'C'), conditionExpression: '${c2}' },
          flow('f3', 'G', 'D'),
        ],
      ),
      ['pass-through-gateways'],
    ],
    [
      'a loop exit whose default runs into a single-route inclusive guard against one loop gateway',
      process(
        [
          ...tasks('A', 'E'),
          { kind: 'exclusiveGateway', id: 'L', defaultFlowId: 'fd' },
          { kind: 'inclusiveGateway', id: 'G' },
        ],
        [
          flow('f0', 'A', 'L'),
          { ...flow('f1', 'L', 'A'), conditionExpression: '${retry}' },
          flow('fd', 'L', 'G'),
          { ...flow('f2', 'G', 'E'), conditionExpression: '${!retry}' },
        ],
      ),
      process(
        [...tasks('A', 'E'), { kind: 'exclusiveGateway', id: 'L' }],
        [
          flow('f0', 'A', 'L'),
          { ...flow('f1', 'L', 'A'), conditionExpression: '${retry}' },
          { ...flow('f2', 'L', 'E'), conditionExpression: '${!retry}' },
        ],
      ),
      ['pass-through-gateways'],
    ],
    [
      'an exclusive gateway with one route and a default after a task against the task routing itself',
      oneRoute('exclusiveGateway', true),
      oneRoute(undefined, true),
      ['uncontrolled-flow'],
    ],
    [
      'an inclusive gateway with one conditioned flow after a task against the task routing itself',
      oneRoute('inclusiveGateway', false),
      oneRoute(undefined, false),
      ['uncontrolled-flow'],
    ],
    [
      'an exclusive gateway with disjoint conditioned routes after a task against the task routing itself',
      twoRoutes(['${n == 1}', '${n == 2}'], true),
      twoRoutes(['${n == 1}', '${n == 2}'], false),
      ['uncontrolled-flow'],
    ],
    [
      'an exclusive gateway with disjoint conditioned routes and a default after a task against the task routing itself',
      twoRoutes(['${n < 1}', '${n > 5}'], true, true),
      twoRoutes(['${n < 1}', '${n > 5}'], false, true),
      ['uncontrolled-flow'],
    ],
    [
      'a documented merge in front of a task against the task alone',
      process(
        [
          ...tasks('A', 'B'),
          { kind: 'exclusiveGateway', id: 'M', documentation: 'Joins' },
        ],
        [flow('f1', 'A', 'M'), flow('f2', 'M', 'B')],
      ),
      process(tasks('A', 'B'), [flow('f1', 'A', 'B')]),
      ['gateway-names', 'pass-through-gateways'],
    ],
    [
      'a documented choice that stays against the same choice without the text',
      split({ kind: 'exclusiveGateway', id: 'G', documentation: 'Paid?' }),
      split({ kind: 'exclusiveGateway', id: 'G' }),
      ['gateway-names'],
    ],
  ])(
    '%s: only its own normalizations make the difference vanish',
    (_, a, b, names) => {
      expect(normalizeIr(a)).toEqual(normalizeIr(b));
      for (const n of NORMALIZATIONS) {
        const off = new Set([n]);
        const equal =
          JSON.stringify(normalizeIr(a, off)) ===
          JSON.stringify(normalizeIr(b, off));
        expect([n, equal]).toEqual([n, !names.includes(n)]);
      }
    },
  );

  // Each row breaks one condition under which Operaton leaves the task the way
  // the fork routes, so dropping that one guard turns its row red.
  it.each<[string, BpmnProcess, BpmnProcess]>([
    [
      'a task continuing after its job',
      split({ kind: 'inclusiveGateway', id: 'G' }, { asyncAfter: true }),
      split(undefined, { asyncAfter: true }),
    ],
    [
      'a loop continuing after its job',
      split({ kind: 'inclusiveGateway', id: 'G' }, { loop: MI_AFTER }),
      split(undefined, { loop: MI_AFTER }),
    ],
    [
      'a loop with a default flow',
      split(
        { kind: 'inclusiveGateway', id: 'G', defaultFlowId: 'f3' },
        { loop: MI },
      ),
      split(undefined, { loop: MI, defaultFlowId: 'f3' }),
    ],
    [
      'a delegate class, which may pick its flow itself',
      split({ kind: 'inclusiveGateway', id: 'G' }, CLASS_TASK),
      split(undefined, CLASS_TASK),
    ],
    [
      'a delegate expression, which may pick its flow itself',
      split({ kind: 'inclusiveGateway', id: 'G' }, DELEGATE_TASK),
      split(undefined, DELEGATE_TASK),
    ],
    [
      'a parallel fork ignoring the conditions the task would evaluate',
      split({ kind: 'parallelGateway', id: 'G' }),
      split(),
    ],
    [
      'a fork that also joins',
      process(
        [...tasks('A', 'B', 'C', 'D'), { kind: 'parallelGateway', id: 'G' }],
        [
          flow('f1', 'A', 'G'),
          flow('f0', 'D', 'G'),
          flow('f2', 'G', 'B'),
          flow('f3', 'G', 'C'),
        ],
      ),
      process(tasks('A', 'B', 'C', 'D'), [
        flow('f2', 'A', 'B'),
        flow('f3', 'A', 'C'),
        flow('f4', 'D', 'B'),
        flow('f5', 'D', 'C'),
      ]),
    ],
    [
      'a task whose only flow carries a condition',
      process(
        [...tasks('A', 'B', 'C'), { kind: 'parallelGateway', id: 'G' }],
        [
          { ...flow('f1', 'A', 'G'), conditionExpression: '${go}' },
          flow('f2', 'G', 'B'),
          flow('f3', 'G', 'C'),
        ],
      ),
      process(tasks('A', 'B', 'C'), [
        flow('f2', 'A', 'B'),
        flow('f3', 'A', 'C'),
      ]),
    ],
    [
      'a task with a second flow of its own',
      process(
        [...tasks('A', 'B', 'C', 'D'), { kind: 'parallelGateway', id: 'G' }],
        [
          flow('f1', 'A', 'G'),
          flow('f4', 'A', 'D'),
          flow('f2', 'G', 'B'),
          flow('f3', 'G', 'C'),
        ],
      ),
      process(tasks('A', 'B', 'C', 'D'), [
        flow('f2', 'A', 'B'),
        flow('f3', 'A', 'C'),
        flow('f4', 'A', 'D'),
      ]),
    ],
  ])(
    'a fork after %s stays apart from flows leaving the task directly',
    (_, withFork, direct) => {
      expect(normalizeIr(withFork)).not.toEqual(normalizeIr(direct));
    },
  );

  // Operaton runs each of these hosts as a scope of its own, so the
  // conditions on its flows see its local variables and run before its output
  // mapping and end listeners; behind a gateway they would run after it.
  const NO_BINDING = { binding: undefined };
  const catching = boundary('Boundary_D', 'D', ERROR_A);
  const attached = (code: string): FlowElement =>
    boundary('Boundary_A', 'A', { kind: code } as EventDefinition);
  it.each<[string, Record<string, unknown>, FlowElement[], keeps: boolean]>([
    ['an output parameter', { outputParameters: [PARAM] }, [], true],
    ['an input parameter', { inputParameters: [PARAM] }, [], true],
    [
      'an end listener',
      { executionListeners: [{ event: 'end', binding: BUILTIN.binding }] },
      [],
      true,
    ],
    [
      'a timeout task listener',
      {
        kind: 'userTask',
        ...NO_BINDING,
        taskListeners: [
          { event: 'timeout', binding: BUILTIN.binding, timer: TIMER_PT2H },
        ],
      },
      [],
      true,
    ],
    [
      'a sub-process',
      {
        kind: 'subProcess',
        ...NO_BINDING,
        flowElements: [],
        sequenceFlows: [],
      },
      [],
      true,
    ],
    ['multiple instances', { loop: MI }, [], true],
    [
      'a decision binding',
      { binding: { kind: 'decision', decisionRef: 'd' } },
      [],
      true,
    ],
    [
      'an external binding',
      { binding: { kind: 'external', topic: 't' } },
      [],
      true,
    ],
    [
      'a call activity',
      { kind: 'callActivity', ...NO_BINDING, calledElement: 'c' },
      [],
      true,
    ],
    [
      'a receive task with a message',
      { kind: 'receiveTask', ...NO_BINDING, messageName: 'm' },
      [],
      true,
    ],
    [
      'an intermediate catch event',
      {
        kind: 'intermediateCatchEvent',
        ...NO_BINDING,
        eventDefinition: CANCEL,
      },
      [],
      true,
    ],
    [
      'a compensation throw event',
      {
        kind: 'intermediateThrowEvent',
        ...NO_BINDING,
        eventDefinition: { kind: 'compensation' },
      },
      [],
      true,
    ],
    ['an error boundary event', {}, [attached('error')], true],
    [
      'a start listener',
      { executionListeners: [{ event: 'start', binding: BUILTIN.binding }] },
      [],
      false,
    ],
    [
      'a receive task without a message',
      { kind: 'receiveTask', ...NO_BINDING },
      [],
      false,
    ],
    ['a compensation boundary event', {}, [attached('compensation')], false],
    ['no scope of its own', {}, [], false],
    // Operaton calls leave() inside its error propagation for an expression
    // service task, a script task and a connector, so a condition that throws
    // there reaches any error catcher of the process; behind a gateway it does
    // not.
    ['an expression task beside an error boundary', {}, [catching], true],
    [
      'a connector task beside an error boundary',
      { binding: { kind: 'connector', connectorId: 'http-connector' } },
      [catching],
      true,
    ],
    [
      'a script task beside an error boundary',
      { kind: 'scriptTask', ...NO_BINDING },
      [catching],
      true,
    ],
    [
      'an expression task beside an error event sub-process',
      {},
      [
        {
          kind: 'subProcess',
          id: 'Handler',
          triggeredByEvent: true,
          flowElements: [
            { kind: 'startEvent', id: 'S', eventDefinition: ERROR_A },
          ],
          sequenceFlows: [],
        } as unknown as FlowElement,
      ],
      true,
    ],
    [
      'an expression task beside an error boundary inside a sub-process',
      {},
      [
        {
          kind: 'subProcess',
          id: 'Inner',
          flowElements: [...tasks('X'), boundary('BX', 'X', ERROR_A)],
          sequenceFlows: [],
        } as unknown as FlowElement,
      ],
      true,
    ],
    [
      'a user task beside an error boundary',
      { kind: 'userTask', ...NO_BINDING },
      [catching],
      false,
    ],
    [
      'an expression task beside a message boundary only',
      {},
      [boundary('Boundary_D', 'D', CANCEL)],
      false,
    ],
  ])('a conditioned fork behind %s', (_, host, extra, keeps) => {
    const withExtra = (ir: BpmnProcess): BpmnProcess => ({
      ...ir,
      flowElements: [...ir.flowElements, ...extra],
    });
    const fork = withExtra(split({ kind: 'inclusiveGateway', id: 'G' }, host));
    const direct = withExtra(split(undefined, host));
    if (keeps) expect(normalizeIr(fork)).not.toEqual(normalizeIr(direct));
    else expect(normalizeIr(fork)).toEqual(normalizeIr(direct));
  });

  it('the normalizations end with single-token-inclusive-join', () => {
    expect(NORMALIZATIONS).toEqual([
      'synthesized-ids',
      'gateway-names',
      'pass-through-gateways',
      'element-order',
      'expression-parse-trees',
      'implicit-end',
      'uncontrolled-flow',
      'unconditioned-last-route',
      'nested-forks',
      'dangling-error-reference',
      'derived-name',
      'unreachable',
      'single-token-inclusive-join',
    ]);
  });

  const listening = (id: string): FlowElement => ({
    kind: 'exclusiveGateway',
    id,
    executionListeners: [
      { event: 'start', binding: { kind: 'class', className: 'Audit' } },
    ],
  });
  it.each<[string, BpmnProcess, BpmnProcess]>([
    [
      'a history time to live against none',
      { ...ordered, historyTimeToLive: 'P30D' },
      ordered,
    ],
    [
      'a label on a choice that stays against none',
      split({ kind: 'exclusiveGateway', id: 'G', name: 'Paid?' }),
      split({ kind: 'exclusiveGateway', id: 'G' }),
    ],
    [
      'a merge with a listener in front of a task against the task alone',
      process(
        [...tasks('A', 'B'), listening('M')],
        [flow('f1', 'A', 'M'), flow('f2', 'M', 'B')],
      ),
      process(tasks('A', 'B'), [flow('f1', 'A', 'B')]),
    ],
    [
      'a fork with a listener behind a fork against one flat fork',
      process(
        [
          ...tasks('A', 'B', 'C'),
          { kind: 'parallelGateway', id: 'F' },
          { ...listening('G'), kind: 'parallelGateway' } as FlowElement,
        ],
        [
          flow('f0', 'F', 'A'),
          flow('f1', 'F', 'G'),
          flow('f2', 'G', 'B'),
          flow('f3', 'G', 'C'),
        ],
      ),
      process(
        [...tasks('A', 'B', 'C'), { kind: 'parallelGateway', id: 'F' }],
        [flow('f0', 'F', 'A'), flow('f2', 'F', 'B'), flow('f3', 'F', 'C')],
      ),
    ],
  ])('%s stays unequal under every switch', (_, a, b) => {
    for (const n of [...NORMALIZATIONS, undefined]) {
      const off = new Set(n === undefined ? [] : [n]);
      expect([n, normalizeIr(a, off)]).not.toEqual([n, normalizeIr(b, off)]);
    }
  });

  it.each(['exclusiveGateway', 'inclusiveGateway'] as const)(
    'a conditioned single route out of a %s is kept',
    (kind) => {
      const build = (conditionExpression?: string) =>
        process(
          [...tasks('A', 'B'), { kind, id: 'M' }],
          [
            flow('f1', 'A', 'M'),
            { ...flow('f2', 'M', 'B'), conditionExpression },
          ],
        );
      expect(normalizeIr(build('${x}'))).not.toEqual(normalizeIr(build()));
    },
  );
});

describe('normalizeIr keys that survive a rebuild', () => {
  const ERROR_SIGNATURE =
    'Boundary_[host:Pack]_[trigger:error]_[code:A]_[interrupting]';
  const GATEWAY = `Gateway_exclusiveGateway_[in:${ERROR_SIGNATURE}]_[out:Ship,Skip]`;
  const routed = (
    boundaryId: string,
    gatewayId: string,
    extra: Record<string, unknown>,
    flows: SequenceFlow[],
  ): BpmnProcess =>
    process(
      [
        ...tasks('Pack', 'Ship', 'Skip'),
        ...(flows.some((sf) => sf.sourceRef === gatewayId)
          ? [{ kind: 'exclusiveGateway', id: gatewayId } as FlowElement]
          : []),
        { ...boundary(boundaryId, 'Pack', ERROR_A), ...extra } as FlowElement,
      ],
      flows,
    );
  const guarded = (b: string, g: string): SequenceFlow[] => [
    flow('Flow_1', b, g),
    { ...flow('Flow_2', g, 'Ship'), conditionExpression: '${a}' },
    { ...flow('Flow_3', g, 'Skip'), conditionExpression: '${b}' },
  ];

  // Revert: `name` in `gatewaySignature` returning the raw id for a boundary
  // keys the gateway `[in:B1]` on one side and `[in:Boundary_Pack_error]` on
  // the other. Revert: the boundary branch of the element map without
  // `reKeyedDefault` and `routeOrder` leaves `Flow_2` as the default.
  it.each([
    {
      title: 'a gateway fed by a boundary, whatever the boundary was named',
      authored: routed(
        'Boundary_Pack_error',
        'Decide',
        {},
        guarded('Boundary_Pack_error', 'Decide'),
      ),
      rebuilt: routed(
        'B1',
        'Gateway_p_0_split',
        {},
        guarded('B1', 'Gateway_p_0_split'),
      ),
      elements: [ERROR_SIGNATURE, GATEWAY, 'Pack', 'Ship', 'Skip'],
      flows: [
        `Flow_${ERROR_SIGNATURE}_${GATEWAY}`,
        `Flow_${GATEWAY}_Ship`,
        `Flow_${GATEWAY}_Skip`,
      ],
      boundary: {},
    },
    {
      title: 'a boundary default, whatever its flow was named',
      authored: routed(
        'Boundary_Pack_error',
        'Decide',
        { defaultFlowId: 'Flow_2' },
        [
          {
            ...flow('Flow_1', 'Boundary_Pack_error', 'Ship'),
            conditionExpression: '${a}',
          },
          flow('Flow_2', 'Boundary_Pack_error', 'Skip'),
        ],
      ),
      rebuilt: routed('B1', 'Decide', { defaultFlowId: 'Flow_generated' }, [
        { ...flow('Flow_1', 'B1', 'Ship'), conditionExpression: '${a}' },
        flow('Flow_generated', 'B1', 'Skip'),
      ]),
      elements: [ERROR_SIGNATURE, 'Pack', 'Ship', 'Skip'],
      flows: [`Flow_${ERROR_SIGNATURE}_Ship`, `Flow_${ERROR_SIGNATURE}_Skip`],
      boundary: { defaultFlowId: `Flow_${ERROR_SIGNATURE}_Skip` },
    },
    {
      title: 'the routes of a boundary without a default, in document order',
      authored: routed('Boundary_Pack_error', 'Decide', {}, [
        {
          ...flow('Flow_1', 'Boundary_Pack_error', 'Ship'),
          conditionExpression: '${a}',
        },
        {
          ...flow('Flow_2', 'Boundary_Pack_error', 'Skip'),
          conditionExpression: '${b}',
        },
      ]),
      rebuilt: routed('B1', 'Decide', {}, [
        { ...flow('Flow_1', 'B1', 'Ship'), conditionExpression: '${a}' },
        { ...flow('Flow_2', 'B1', 'Skip'), conditionExpression: '${b}' },
      ]),
      elements: [ERROR_SIGNATURE, 'Pack', 'Ship', 'Skip'],
      flows: [`Flow_${ERROR_SIGNATURE}_Ship`, `Flow_${ERROR_SIGNATURE}_Skip`],
      boundary: { routeOrder: ['Ship ${a}', 'Skip ${b}'] },
    },
  ])(
    '$title compares equal',
    ({ authored, rebuilt, elements, flows, boundary: extra }) => {
      const normalized = normalizeIr(authored);
      expect(normalizeIr(rebuilt)).toEqual(normalized);
      expect(normalized.flowElements.map((fe) => fe.id)).toEqual(elements);
      expect(normalized.sequenceFlows.map((sf) => sf.id)).toEqual(flows);
      expect(
        normalized.flowElements.find((fe) => fe.id === ERROR_SIGNATURE),
      ).toEqual({ ...boundary(ERROR_SIGNATURE, 'Pack', ERROR_A), ...extra });
    },
  );
});

describe('normalizeIr routes the engine never takes', () => {
  const KEY = /Gateway_\w+_\[in:[^\]]*\]_\[out:[^\]]*\]/g;
  const shown = (text: string): string => text.replace(KEY, 'G');
  /** Flows as `from->to condition` and every default as `owner: flow`. */
  const view = (ir: BpmnProcess) => ({
    flows: ir.sequenceFlows.map((sf) =>
      shown(
        `${sf.sourceRef}->${sf.targetRef}${
          sf.conditionExpression === undefined
            ? ''
            : ` ${String(sf.conditionExpression)}`
        }`,
      ),
    ),
    defaults: ir.flowElements.flatMap((fe) =>
      'defaultFlowId' in fe && fe.defaultFlowId !== undefined
        ? [shown(`${fe.id}: ${fe.defaultFlowId}`)]
        : [],
    ),
  });
  const cond = (f: SequenceFlow, c: string): SequenceFlow => ({
    ...f,
    conditionExpression: c,
  });
  /** A gateway `G` entered from `A`, leaving to B, C and D. */
  const choice = (
    kind: 'exclusiveGateway' | 'inclusiveGateway' | 'parallelGateway',
    routes: SequenceFlow[],
    gateway: Record<string, unknown> = {},
  ): BpmnProcess =>
    process(
      [
        ...tasks('A', 'B', 'C', 'D'),
        { kind, id: 'G', ...gateway } as FlowElement,
      ],
      [flow('f0', 'A', 'G'), ...routes],
    );
  const to = (id: string, target: string): SequenceFlow =>
    flow(id, 'G', target);

  const shadowed = [
    {
      title: 'a conditioned route behind an unconditioned middle one',
      ir: choice('exclusiveGateway', [
        cond(to('f1', 'B'), '${c1}'),
        to('f2', 'C'),
        cond(to('f3', 'D'), '${c2}'),
      ]),
      expected: {
        flows: ['A->B ${c1}', 'A->C'],
        defaults: ['A: Flow_A_C'],
      },
      switchedOff: {
        flows: ['A->G', 'G->B ${c1}', 'G->C', 'G->D ${c2}'],
        defaults: [],
      },
    },
    {
      title: 'a default beside an unconditioned route',
      ir: choice(
        'exclusiveGateway',
        [cond(to('f1', 'B'), '${c1}'), to('f2', 'C'), to('f3', 'D')],
        { defaultFlowId: 'f3' },
      ),
      expected: {
        flows: ['A->B ${c1}', 'A->C'],
        defaults: ['A: Flow_A_C'],
      },
      switchedOff: {
        flows: ['A->G', 'G->B ${c1}', 'G->C', 'G->D'],
        defaults: ['G: Flow_G_D'],
      },
    },
    {
      title: 'every route behind an unconditioned first one',
      ir: choice('exclusiveGateway', [
        to('f1', 'B'),
        cond(to('f2', 'C'), '${c1}'),
        cond(to('f3', 'D'), '${c2}'),
      ]),
      expected: { flows: ['A->B'], defaults: [] },
      switchedOff: {
        flows: ['A->G', 'G->B', 'G->C ${c1}', 'G->D ${c2}'],
        defaults: [],
      },
    },
    {
      title: 'an inclusive default beside an unconditioned route',
      ir: choice(
        'inclusiveGateway',
        [cond(to('f1', 'B'), '${c1}'), to('f2', 'C'), to('f3', 'D')],
        { defaultFlowId: 'f3' },
      ),
      expected: { flows: ['A->B ${c1}', 'A->C'], defaults: [] },
      switchedOff: {
        flows: ['A->B ${c1}', 'A->C', 'A->D'],
        defaults: ['A: Flow_A_D'],
      },
    },
    {
      title: 'an inclusive default beside only conditioned routes',
      ir: choice(
        'inclusiveGateway',
        [
          cond(to('f1', 'B'), '${c1}'),
          cond(to('f2', 'C'), '${c2}'),
          to('f3', 'D'),
        ],
        { defaultFlowId: 'f3' },
      ),
      expected: {
        flows: ['A->B ${c1}', 'A->C ${c2}', 'A->D'],
        defaults: ['A: Flow_A_D'],
      },
      switchedOff: {
        flows: ['A->B ${c1}', 'A->C ${c2}', 'A->D'],
        defaults: ['A: Flow_A_D'],
      },
    },
    {
      title: 'a sole default flow on a task',
      ir: process(
        [{ kind: 'userTask', id: 'A', defaultFlowId: 'f1' }, ...tasks('B')],
        [flow('f1', 'A', 'B')],
      ),
      expected: { flows: ['A->B'], defaults: [] },
      switchedOff: { flows: ['A->B'], defaults: ['A: Flow_A_B'] },
    },
    {
      title: 'a sole default flow on a gateway that stays',
      ir: choice('exclusiveGateway', [to('f1', 'B')], {
        asyncBefore: true,
        defaultFlowId: 'f1',
      }),
      expected: { flows: ['A->G', 'G->B'], defaults: [] },
      switchedOff: { flows: ['A->G', 'G->B'], defaults: ['G: Flow_G_B'] },
    },
  ];

  // Revert: dropping the `unconditioned-last-route` guard around
  // `withoutShadowedRoutes` or `withoutSoleDefaults` brings the routes and
  // the default back with the switch on, and their removal with it off fails
  // the second assertion.
  it.each(shadowed)(
    '$title compares as the engine runs it, and shows again with unconditioned-last-route off',
    ({ ir, expected, switchedOff }) => {
      expect(view(normalizeIr(ir))).toEqual(expected);
      expect(
        view(normalizeIr(ir, new Set(['unconditioned-last-route']))),
      ).toEqual(switchedOff);
    },
  );

  /** `G` routes to B unconditioned, then conditioned to `behind`; `rest` and a gateway `J` follow. */
  const joinedAfter = (
    join: 'parallelGateway' | 'inclusiveGateway' | 'exclusiveGateway',
    behind: string,
    rest: SequenceFlow[],
  ): BpmnProcess =>
    process(
      [
        ...tasks('A', 'B', 'Y'),
        { kind: 'exclusiveGateway', id: 'G' },
        { kind: join, id: 'J' } as FlowElement,
      ],
      [
        flow('f0', 'A', 'G'),
        flow('f1', 'G', 'B'),
        cond(flow('f2', 'G', behind), '${c}'),
        ...rest,
      ],
    );

  // A parallel gateway waits for a token on every flow into it, and an
  // inclusive one while a token elsewhere can still reach it, so a route into
  // a parallel join, or a node's only way to an inclusive one, stays though the
  // gateway never takes it.
  // Revert: removing the `changesAJoin` check in `withoutShadowedRoutes`
  // drops the route in the first and third row.
  it.each([
    {
      title: 'into a parallel join',
      ir: joinedAfter('parallelGateway', 'J', [flow('f3', 'B', 'J')]),
      flows: ['f0', 'f1', 'f2', 'f3'],
    },
    {
      title: 'to a step that is the only way to an inclusive join',
      ir: joinedAfter('inclusiveGateway', 'Y', [flow('f4', 'Y', 'J')]),
      flows: ['f0', 'f1', 'f2', 'f4'],
    },
    {
      title: 'into an inclusive join the gateway also reaches through B',
      ir: joinedAfter('inclusiveGateway', 'J', [flow('f3', 'B', 'J')]),
      flows: ['f0', 'f3'],
    },
    {
      title: 'into an exclusive merge',
      ir: joinedAfter('exclusiveGateway', 'J', [flow('f3', 'B', 'J')]),
      flows: ['f0', 'f3'],
    },
    {
      title: 'to a step an inclusive join is reached without',
      ir: joinedAfter('inclusiveGateway', 'Y', [flow('f3', 'B', 'J')]),
      flows: ['f0', 'f3'],
    },
  ])(
    'a route behind an unconditioned one $title is kept only where a join counts on it',
    ({ ir, flows }) => {
      const kept = normalizeIr(ir, new Set(['synthesized-ids']));
      expect(kept.sequenceFlows.map((sf) => sf.id)).toEqual(flows);
    },
  );

  it.each([
    {
      title: 'an inclusive default beside a route that is the constant true',
      ir: choice(
        'inclusiveGateway',
        [
          cond(to('f1', 'B'), '${ true }'),
          cond(to('f2', 'C'), '${c}'),
          to('f3', 'D'),
        ],
        { defaultFlowId: 'f3' },
      ),
      expected: { flows: ['A->B ${ true }', 'A->C ${c}'], defaults: [] },
    },
    {
      title: 'the routes after one that is the constant true in parentheses',
      ir: choice('exclusiveGateway', [
        cond(to('f1', 'B'), '#{(true)}'),
        cond(to('f2', 'C'), '${c1}'),
        to('f3', 'D'),
      ]),
      expected: { flows: ['A->G', 'G->B #{(true)}'], defaults: [] },
    },
  ])('$title is dropped like one without a condition', ({ ir, expected }) => {
    expect(view(normalizeIr(ir))).toEqual(expected);
  });

  it.each([
    {
      title:
        'an inclusive gateway takes an unconditioned route and evaluates the rest',
      ir: choice('inclusiveGateway', [
        to('f1', 'B'),
        cond(to('f2', 'C'), '${c1}'),
      ]),
      expected: { flows: ['A->B', 'A->C ${c1}'], defaults: [] },
    },
    {
      title:
        'an exclusive gateway whose unconditioned route is last keeps it as the default',
      ir: choice('exclusiveGateway', [
        cond(to('f1', 'B'), '${c1}'),
        to('f2', 'C'),
      ]),
      expected: {
        flows: ['A->B ${c1}', 'A->C'],
        defaults: ['A: Flow_A_C'],
      },
    },
    {
      title: 'a condition on a parallel branch is never read',
      ir: choice('parallelGateway', [
        cond(to('f1', 'B'), '${c1}'),
        to('f2', 'C'),
      ]),
      expected: { flows: ['A->B', 'A->C'], defaults: [] },
    },
    {
      title: 'a condition on an event-based branch is never read',
      ir: process(
        [
          { kind: 'userTask', id: 'A' },
          { kind: 'eventBasedGateway', id: 'G' },
          ...['W1', 'W2'].map((id): FlowElement => ({
            kind: 'intermediateCatchEvent',
            id,
            eventDefinition: { kind: 'message', messageName: id },
          })),
        ],
        [flow('f0', 'A', 'G'), cond(to('f1', 'W1'), '${c1}'), to('f2', 'W2')],
      ),
      expected: { flows: ['A->G', 'G->W1', 'G->W2'], defaults: [] },
    },
  ])('$title', ({ ir, expected }) => {
    expect(view(normalizeIr(ir))).toEqual(expected);
  });
});

describe('normalizeIr gateways that stay where selection could differ', () => {
  const KEYED = /Gateway_(\w+)_\[in:[^\]]*\]_\[out:[^\]]*\]/g;
  /** Flows as `from->to condition` and every default as `owner: flow`, gateways by kind. */
  const layout = (ir: BpmnProcess, off: NormalizationName[] = []) => {
    const normalized = normalizeIr(ir, new Set(off));
    return {
      flows: normalized.sequenceFlows.map((sf) =>
        `${sf.sourceRef}->${sf.targetRef}${
          sf.conditionExpression === undefined
            ? ''
            : ` ${String(sf.conditionExpression)}`
        }`.replace(KEYED, '$1'),
      ),
      defaults: normalized.flowElements.flatMap((fe) =>
        'defaultFlowId' in fe && fe.defaultFlowId !== undefined
          ? [`${fe.id}: ${fe.defaultFlowId}`.replace(KEYED, '$1')]
          : [],
      ),
    };
  };
  const when = (sf: SequenceFlow, condition: string): SequenceFlow => ({
    ...sf,
    conditionExpression: condition,
  });
  const LISTENER = {
    executionListeners: [
      { event: 'start', binding: { kind: 'class', className: 'Audit' } },
    ],
  };

  // `G` falls back to `H`, which routes to C and D on its own. A and X both
  // enter `G`, so no host takes it over.
  const cascade = (
    opts: {
      first?: Record<string, unknown>;
      second?: Record<string, unknown>;
      link?: Record<string, unknown>;
      lastRoute?: string;
      extra?: SequenceFlow[];
    } = {},
  ): BpmnProcess =>
    process(
      [
        ...tasks('A', 'B', 'C', 'D', 'X'),
        {
          kind: 'exclusiveGateway',
          id: 'G',
          defaultFlowId: 'fd',
          ...opts.first,
        } as FlowElement,
        {
          kind: 'exclusiveGateway',
          id: 'H',
          defaultFlowId: 'f3',
          ...opts.second,
        } as FlowElement,
      ],
      [
        flow('f0', 'A', 'G'),
        flow('fx', 'X', 'G'),
        ...(opts.extra ?? []),
        when(flow('f1', 'G', 'B'), '${c1}'),
        { ...flow('fd', 'G', 'H'), ...opts.link },
        when(flow('f2', 'H', 'C'), '${c2}'),
        opts.lastRoute === undefined
          ? flow('f3', 'H', 'D')
          : when(flow('f3', 'H', 'D'), opts.lastRoute),
      ],
    );
  const X = 'exclusiveGateway';
  const merged = {
    flows: [
      `A->${X}`,
      `${X}->B \${c1}`,
      `${X}->C \${c2}`,
      `${X}->D`,
      `X->${X}`,
    ],
    defaults: [`${X}: Flow_${X}_D`],
  };
  // Both gateways stay, with the link flow between them.
  const apart = (first = X, second = X) => ({
    flows: [
      `A->${first}`,
      `${first}->B \${c1}`,
      `${first}->${second}`,
      `${second}->C \${c2}`,
      `${second}->D`,
      `X->${first}`,
    ],
    defaults: [`${first}: Flow_${first}_${second}`, `${second}: Flow_${X}_D`],
  });

  // Revert: dropping one condition of `mergeOneCascade` (the settings check on
  // the second gateway, its single way in, the plain link flow, the exclusive
  // kind of the first gateway, the single route of an inclusive second one)
  // merges its row.
  it.each<[string, BpmnProcess, ReturnType<typeof layout>]>([
    ['two exclusive gateways in a row compare as one', cascade(), merged],
    [
      'a listener on the second gateway keeps both',
      cascade({ second: LISTENER }),
      apart(),
    ],
    [
      'a job setting on the second gateway keeps both',
      cascade({ second: { asyncBefore: true } }),
      apart(),
    ],
    [
      'a second gateway entered by two flows keeps both',
      cascade({ extra: [flow('fy', 'X', 'H')] }),
      { ...apart(), flows: [...apart().flows, `X->${X}`] },
    ],
    [
      'an inclusive first gateway keeps both',
      cascade({ first: { kind: 'inclusiveGateway' } }),
      {
        flows: [
          'A->inclusiveGateway',
          `${X}->C \${c2}`,
          `${X}->D`,
          'inclusiveGateway->B ${c1}',
          `inclusiveGateway->${X}`,
          'X->inclusiveGateway',
        ],
        defaults: [
          `${X}: Flow_${X}_D`,
          `inclusiveGateway: Flow_inclusiveGateway_${X}`,
        ],
      },
    ],
    [
      'a take listener on the default flow keeps both',
      cascade({
        link: {
          takeListeners: [{ binding: { kind: 'class', className: 'T' } }],
        },
      }),
      apart(),
    ],
    [
      'an inclusive second gateway with two conditioned flows keeps both',
      cascade({
        second: { kind: 'inclusiveGateway', defaultFlowId: undefined },
        lastRoute: '${c3}',
      }),
      {
        flows: [
          `A->${X}`,
          `${X}->B \${c1}`,
          `${X}->inclusiveGateway`,
          `inclusiveGateway->C \${c2}`,
          `inclusiveGateway->D \${c3}`,
          `X->${X}`,
        ],
        defaults: [`${X}: Flow_${X}_inclusiveGateway`],
      },
    ],
  ])('%s', (_title, ir, expected) => {
    expect(layout(ir)).toEqual(expected);
  });

  // A host that routes differently from a gateway behind it keeps the gateway:
  // one job per flow, a scope of its own for the conditions, or a delegate that
  // may pick its flow itself. Revert: dropping the matching host exclusion in
  // `inlineImplicitSplits` folds the gateway into its row's host.
  const hosts: [string, Record<string, unknown>][] = [
    ['a task continuing after its job', { asyncAfter: true }],
    ['a task with an input mapping', { inputParameters: [PARAM] }],
    ['a delegate class', CLASS_TASK],
  ];
  it.each(
    (
      [
        [
          'an exclusive gateway with one route and a default',
          'exclusiveGateway',
        ],
        ['an inclusive gateway with one conditioned flow', 'inclusiveGateway'],
      ] as const
    ).flatMap(([gateway, kind]) =>
      hosts.map(([host, settings]) => ({
        title: `${gateway} behind ${host}`,
        ir: oneRoute(kind, kind === 'exclusiveGateway', settings),
        kind,
      })),
    ),
  )('$title stays a gateway', ({ ir, kind }) => {
    expect(layout(ir)).toEqual({
      flows: [
        `A->${kind}`,
        `${kind}->B \${b}`,
        ...(kind === 'exclusiveGateway' ? [`${kind}->D`] : []),
      ],
      defaults: kind === 'exclusiveGateway' ? [`${kind}: Flow_${kind}_D`] : [],
    });
  });

  it.each([
    {
      title: 'a loop host with a default',
      ir: oneRoute('exclusiveGateway', true, {
        loop: { completionCondition: '${done}' },
      }),
      flows: [
        'A->exclusiveGateway',
        'exclusiveGateway->B ${b}',
        'exclusiveGateway->D',
      ],
    },
    {
      title: 'two routes and a default',
      ir: split({ kind: 'exclusiveGateway', id: 'G', defaultFlowId: 'f3' }),
      flows: [
        'A->exclusiveGateway',
        'exclusiveGateway->B ${b}',
        'exclusiveGateway->C ${c}',
        'exclusiveGateway->D',
      ],
    },
  ])('an exclusive gateway with $title stays a gateway', ({ ir, flows }) => {
    expect(layout(ir)).toEqual({
      flows,
      defaults: ['exclusiveGateway: Flow_exclusiveGateway_D'],
    });
  });

  // The chain takes the first holding route where the task takes every one, so
  // only conditions that cannot hold together fold. Revert: dropping the
  // disjointness test from `isForkOrSingleRoute` folds the overlapping rows;
  // dropping a host exclusion folds the last.
  it.each([
    {
      title: 'routes that can hold together',
      ir: twoRoutes(['${n > 1}', '${n > 2}'], true),
    },
    {
      title: 'routes on different variables',
      ir: twoRoutes(['${a == 1}', '${b == 2}'], true),
    },
    {
      title: 'script routes',
      ir: twoRoutes(
        [{ kind: 'script', format: 'groovy', code: 'a' } as never, '${!a}'],
        true,
      ),
    },
    {
      title: 'disjoint routes behind a task continuing after its job',
      ir: twoRoutes(['${n == 1}', '${n == 2}'], true, false, {
        asyncAfter: true,
      }),
    },
    {
      title: 'disjoint routes beside a default that carries a condition',
      ir: {
        ...twoRoutes(['${n == 1}', '${n == 2}'], true, true),
        sequenceFlows: twoRoutes(
          ['${n == 1}', '${n == 2}'],
          true,
          true,
        ).sequenceFlows.map((sf) =>
          sf.id === 'f3' ? { ...sf, conditionExpression: '${x}' } : sf,
        ),
      },
      out: 'B,C,D',
    },
  ])(
    'an exclusive gateway with $title stays a gateway',
    ({ ir, out = 'B,C' }) => {
      expect(
        normalizeIr(ir)
          .flowElements.filter((fe) => fe.kind === 'exclusiveGateway')
          .map((fe) => fe.id),
      ).toEqual([`Gateway_exclusiveGateway_[in:A]_[out:${out}]`]);
    },
  );

  it('a gateway keeps its documentation while gateway-names is off', () => {
    const documented = split({
      kind: 'exclusiveGateway',
      id: 'G',
      documentation: 'Paid?',
    });
    const [gateway] = normalizeIr(
      documented,
      new Set(['gateway-names']),
    ).flowElements.filter((fe) => fe.kind === 'exclusiveGateway');
    expect([
      gateway.documentation,
      normalizeIr(documented).flowElements.find(
        (fe) => fe.kind === 'exclusiveGateway',
      )?.documentation,
    ]).toEqual(['Paid?', undefined]);
  });
});

describe('normalizeIr elements nothing can activate', () => {
  const KEYED =
    /Gateway_\w+_\[in:[^\]]*\]_\[out:[^\]]*\]|Boundary_\[host:(\w+)\].*?\]_\[(?:non-)?interrupting\]|EventSubProcess_.*?\]_\[(?:non-)?interrupting\]/g;
  const shown = (text: string): string =>
    text.replace(KEYED, (key, host?: string) =>
      host !== undefined
        ? `Boundary@${host}`
        : key.startsWith('Gateway')
          ? 'G'
          : 'Handler',
    );
  const elementsOf = (ir: FlowElement | BpmnProcess): string[] =>
    ('flowElements' in ir ? ir.flowElements : [])
      .map((fe) =>
        fe.kind === 'subProcess'
          ? `${shown(fe.id)}(${elementsOf(fe).join(' ')})`
          : shown(fe.id),
      )
      .sort();
  const view = (ir: BpmnProcess) => ({
    elements: elementsOf(ir),
    flows: ir.sequenceFlows
      .map((sf) => `${shown(sf.sourceRef)}->${shown(sf.targetRef)}`)
      .sort(),
  });

  const start: FlowElement = { kind: 'startEvent', id: 'S0' };
  // The key pattern above stops at the first `]`, which a boundary's key holds.
  const JOIN_OF_A_AND_BOUNDARY =
    'Gateway_parallelGateway_[in:A,Boundary@D]_[out:]';
  const link = (
    kind: 'intermediateThrowEvent' | 'intermediateCatchEvent',
    id: string,
    linkName: string,
  ): FlowElement =>
    ({ kind, id, eventDefinition: { kind: 'link', linkName } }) as FlowElement;
  const compensation = (id: string, host: string, handler: string) =>
    boundary(id, host, { kind: 'compensation' }, undefined, handler);
  const body = (
    id: string,
    flowElements: FlowElement[],
    sequenceFlows: SequenceFlow[],
    triggeredByEvent?: true,
  ): FlowElement =>
    ({
      kind: 'subProcess',
      id,
      flowElements,
      sequenceFlows,
      ...(triggeredByEvent === undefined ? {} : { triggeredByEvent }),
    }) as FlowElement;

  const MESSAGE_START: FlowElement = {
    kind: 'startEvent',
    id: 'HS',
    eventDefinition: { kind: 'message', messageName: 'm' },
  } as FlowElement;

  // Revert: dropping the `unreachable` guard in `normalizeContainer`, or
  // making `withoutUnreachable` keep everything, leaves the dead elements in
  // the first assertion; deleting the start-event guard empties the last row.
  it.each([
    {
      title: 'a step no flow reaches, and the flow it sends',
      ir: process(
        [start, ...tasks('A', 'D')],
        [flow('f1', 'S0', 'A'), flow('f2', 'D', 'A')],
      ),
      expected: { elements: ['A', 'S0'], flows: ['S0->A'] },
      withoutIt: ['A', 'D', 'S0'],
    },
    {
      title: 'a cycle whose steps only reach each other',
      ir: process(
        [start, ...tasks('A', 'D', 'E')],
        [flow('f1', 'S0', 'A'), flow('f2', 'D', 'E'), flow('f3', 'E', 'D')],
      ),
      expected: { elements: ['A', 'S0'], flows: ['S0->A'] },
      withoutIt: ['A', 'D', 'E', 'S0'],
    },
    {
      title: 'a step behind a route the gateway never takes',
      ir: process(
        [start, ...tasks('B', 'C'), { kind: 'exclusiveGateway', id: 'G' }],
        [
          flow('f1', 'S0', 'G'),
          flow('f2', 'G', 'B'),
          { ...flow('f3', 'G', 'C'), conditionExpression: '${c}' },
        ],
      ),
      expected: { elements: ['B', 'S0'], flows: ['S0->B'] },
      withoutIt: ['B', 'C', 'S0'],
    },
    {
      title: 'a link catch whose name a live throw carries',
      ir: process(
        [
          start,
          ...tasks('A', 'B'),
          link('intermediateThrowEvent', 'T', 'x'),
          link('intermediateCatchEvent', 'K', 'x'),
        ],
        [flow('f1', 'S0', 'A'), flow('f2', 'A', 'T'), flow('f3', 'K', 'B')],
      ),
      expected: {
        elements: ['A', 'B', 'K', 'S0', 'T'],
        flows: ['S0->A', 'A->T', 'K->B'],
      },
      withoutIt: ['A', 'B', 'K', 'S0', 'T'],
    },
    {
      title: 'a link catch whose only throw has another name',
      ir: process(
        [
          start,
          ...tasks('A', 'B'),
          link('intermediateThrowEvent', 'T', 'x'),
          link('intermediateCatchEvent', 'K', 'y'),
        ],
        [flow('f1', 'S0', 'A'), flow('f2', 'A', 'T'), flow('f3', 'K', 'B')],
      ),
      expected: { elements: ['A', 'S0', 'T'], flows: ['S0->A', 'A->T'] },
      withoutIt: ['A', 'B', 'K', 'S0', 'T'],
    },
    {
      title: 'a link catch whose only throw is itself dead',
      ir: process(
        [
          start,
          ...tasks('A', 'B', 'D'),
          link('intermediateThrowEvent', 'T', 'x'),
          link('intermediateCatchEvent', 'K', 'x'),
        ],
        [flow('f1', 'S0', 'A'), flow('f2', 'D', 'T'), flow('f3', 'K', 'B')],
      ),
      expected: { elements: ['A', 'S0'], flows: ['S0->A'] },
      withoutIt: ['A', 'B', 'D', 'K', 'S0', 'T'],
    },
    {
      title: 'a compensation handler of a boundary on a live host',
      ir: process(
        [start, ...tasks('A', 'U'), compensation('Bc', 'A', 'U')],
        [flow('f1', 'S0', 'A')],
      ),
      expected: { elements: ['A', 'Boundary@A', 'S0', 'U'], flows: ['S0->A'] },
      withoutIt: ['A', 'Boundary@A', 'S0', 'U'],
    },
    {
      title: 'a compensation handler of a boundary on a dead host',
      ir: process(
        [start, ...tasks('A', 'D', 'U'), compensation('Bc', 'D', 'U')],
        [flow('f1', 'S0', 'A')],
      ),
      expected: { elements: ['A', 'S0'], flows: ['S0->A'] },
      withoutIt: ['A', 'Boundary@D', 'D', 'S0', 'U'],
    },
    {
      title: 'a boundary of a live host that nothing else reaches',
      ir: process(
        [start, ...tasks('A', 'B'), boundary('Bt', 'A', TIMER_PT2H)],
        [flow('f1', 'S0', 'A'), flow('f2', 'Bt', 'B')],
      ),
      expected: {
        elements: ['A', 'B', 'Boundary@A', 'S0'],
        flows: ['S0->A', 'Boundary@A->B'],
      },
      withoutIt: ['A', 'B', 'Boundary@A', 'S0'],
    },
    {
      title: 'a dead sub-process with its body',
      ir: process(
        [
          start,
          ...tasks('A'),
          body(
            'P',
            [{ kind: 'startEvent', id: 'PS' }, ...tasks('PA')],
            [flow('g1', 'PS', 'PA')],
          ),
        ],
        [flow('f1', 'S0', 'A')],
      ),
      expected: { elements: ['A', 'S0'], flows: ['S0->A'] },
      withoutIt: ['A', 'P(PA PS)', 'S0'],
    },
    {
      title:
        'an event sub-process in a live sub-process, and a dead step in it',
      ir: process(
        [
          start,
          body(
            'P',
            [
              { kind: 'startEvent', id: 'PS' },
              ...tasks('PA', 'PD'),
              body(
                'H',
                [MESSAGE_START, ...tasks('HT')],
                [flow('h1', 'HS', 'HT')],
                true,
              ),
            ],
            [flow('g1', 'PS', 'PA')],
          ),
        ],
        [flow('f1', 'S0', 'P')],
      ),
      expected: {
        elements: ['P(Handler(HS HT) PA PS)', 'S0'],
        flows: ['S0->P'],
      },
      withoutIt: ['P(Handler(HS HT) PA PD PS)', 'S0'],
    },
    {
      title: 'a step no flow reaches that flows into a parallel join',
      ir: process(
        [start, ...tasks('A', 'D'), { kind: 'parallelGateway', id: 'J' }],
        [flow('f1', 'S0', 'A'), flow('f2', 'A', 'J'), flow('f3', 'D', 'J')],
      ),
      expected: {
        elements: ['A', 'D', 'G', 'S0'],
        flows: ['A->G', 'D->G', 'S0->A'],
      },
      withoutIt: ['A', 'D', 'G', 'S0'],
    },
    {
      // With D gone, J fires on the second token through M while T3 is
      // still on its way, and again after T3.
      title:
        'a step no flow reaches that flows into an inclusive join, which counts its flows',
      ir: process(
        [
          start,
          { kind: 'parallelGateway', id: 'F' },
          ...tasks('T1', 'T2', 'T3', 'M', 'D'),
          { kind: 'inclusiveGateway', id: 'J' },
        ],
        [
          flow('f0', 'S0', 'F'),
          flow('f1', 'F', 'T1'),
          flow('f2', 'F', 'T2'),
          flow('f3', 'F', 'T3'),
          flow('f4', 'T1', 'M'),
          flow('f5', 'T2', 'M'),
          flow('f6', 'M', 'J'),
          flow('f7', 'T3', 'J'),
          flow('f8', 'D', 'J'),
        ],
      ),
      expected: {
        elements: ['D', 'G', 'M', 'S0', 'T1', 'T2', 'T3'],
        flows: [
          'D->G',
          'M->G',
          'S0->T1',
          'S0->T2',
          'S0->T3',
          'T1->M',
          'T2->M',
          'T3->G',
        ],
      },
      withoutIt: ['D', 'G', 'M', 'S0', 'T1', 'T2', 'T3'],
    },
    {
      title: 'a step no flow reaches that flows into an exclusive merge',
      ir: process(
        [
          start,
          ...tasks('A', 'D'),
          { kind: 'exclusiveGateway', id: 'J' },
          { kind: 'endEvent', id: 'E0' },
        ],
        [
          flow('f1', 'S0', 'A'),
          flow('f2', 'A', 'J'),
          flow('f3', 'D', 'J'),
          flow('f4', 'J', 'E0'),
        ],
      ),
      expected: { elements: ['A', 'E0', 'S0'], flows: ['A->E0', 'S0->A'] },
      withoutIt: ['A', 'D', 'E0', 'S0'],
    },
    {
      title:
        'a boundary event of a step no flow reaches that flows into a parallel join',
      ir: process(
        [
          start,
          ...tasks('A', 'D'),
          boundary('Bt', 'D', TIMER_PT2H),
          { kind: 'parallelGateway', id: 'J' },
        ],
        [flow('f1', 'S0', 'A'), flow('f2', 'A', 'J'), flow('f3', 'Bt', 'J')],
      ),
      expected: {
        elements: ['A', 'Boundary@D', 'D', JOIN_OF_A_AND_BOUNDARY, 'S0'],
        flows: [
          `A->${JOIN_OF_A_AND_BOUNDARY}`,
          `Boundary@D->${JOIN_OF_A_AND_BOUNDARY}`,
          'S0->A',
        ],
      },
      withoutIt: ['A', 'Boundary@D', 'D', JOIN_OF_A_AND_BOUNDARY, 'S0'],
    },
    {
      title:
        'a model without a start event, which the engine refuses to deploy',
      ir: process(tasks('A', 'D'), [flow('f1', 'D', 'A')]),
      expected: { elements: ['A', 'D'], flows: ['D->A'] },
      withoutIt: ['A', 'D'],
    },
  ])('$title', ({ ir, expected, withoutIt }) => {
    expect(view(normalizeIr(ir))).toEqual({
      ...expected,
      flows: [...expected.flows].sort(),
    });
    expect(
      elementsOf(
        normalizeIr(ir, new Set(['unreachable' as NormalizationName])),
      ),
    ).toEqual(withoutIt);
  });
});

describe('normalizeIr inclusive joins only one token reaches', () => {
  type Piece = { flowElements: FlowElement[]; sequenceFlows: SequenceFlow[] };
  const EMPTY: Piece = { flowElements: [], sequenceFlows: [] };
  const OFF = new Set<NormalizationName>(['single-token-inclusive-join']);

  // An exclusive split whose routes meet at a `kind` gateway, `extra` beside it.
  const piece = (
    kind: 'inclusiveGateway' | 'exclusiveGateway',
    extra: Piece = EMPTY,
    soleCondition?: string,
  ): Piece => ({
    flowElements: [
      { kind: 'startEvent', id: 'S' },
      ...tasks('A', 'B'),
      { kind: 'exclusiveGateway', id: 'G' },
      { kind, id: 'J' },
      { kind: 'endEvent', id: 'E' },
      ...extra.flowElements,
    ],
    sequenceFlows: [
      flow('f0', 'S', 'G'),
      { ...flow('f1', 'G', 'A'), conditionExpression: '${x}' },
      flow('f2', 'G', 'B'),
      flow('f3', 'A', 'J'),
      flow('f4', 'B', 'J'),
      { ...flow('f5', 'J', 'E'), conditionExpression: soleCondition },
      ...extra.sequenceFlows,
    ],
  });
  const whole = (p: Piece): BpmnProcess =>
    process(p.flowElements, p.sequenceFlows);
  const fork = (kind: string): Piece => ({
    flowElements: [{ kind, id: 'F' } as FlowElement, ...tasks('C1', 'C2')],
    sequenceFlows: [flow('g1', 'F', 'C1'), flow('g2', 'F', 'C2')],
  });
  const handler = (interrupting: boolean): Piece => ({
    flowElements: [
      {
        kind: 'subProcess',
        id: 'H',
        triggeredByEvent: true,
        flowElements: [
          {
            kind: 'startEvent',
            id: 'HS',
            eventDefinition: { kind: 'message', messageName: 'm' },
            ...(interrupting ? {} : { isInterrupting: false }),
          } as FlowElement,
        ],
        sequenceFlows: [],
      } as FlowElement,
    ],
    sequenceFlows: [],
  });
  const boundaryOnA = (cancelActivity?: false): Piece => ({
    flowElements: [
      boundary('Bd', 'A', TIMER_PT2H, cancelActivity),
      { kind: 'endEvent', id: 'E2' },
    ],
    sequenceFlows: [flow('g1', 'Bd', 'E2')],
  });

  // Revert: dropping the rewrite in `withSingleTokenJoinsExclusive` turns the
  // `true` rows red; dropping one container test in `hasOneToken` turns its
  // `false` row red; judging the container after `withoutUnreachable` turns
  // the unreachable-step row red.
  it.each<[string, Piece, string | undefined, boolean]>([
    ['an exclusive split into an inclusive merge', EMPTY, undefined, true],
    [
      'an event-based fork, whose one token takes one route',
      {
        flowElements: [
          { kind: 'eventBasedGateway', id: 'EB' } as FlowElement,
          ...tasks('C1', 'C2'),
        ],
        sequenceFlows: [flow('g1', 'EB', 'C1'), flow('g2', 'EB', 'C2')],
      },
      undefined,
      true,
    ],
    ['an interrupting boundary event', boundaryOnA(), undefined, true],
    ['an interrupting event sub-process', handler(true), undefined, true],
    [
      'a step with two unconditioned flows that nothing reaches',
      {
        flowElements: tasks('X', 'C1', 'C2'),
        sequenceFlows: [flow('g1', 'X', 'C1'), flow('g2', 'X', 'C2')],
      },
      undefined,
      false,
    ],
    ['a parallel fork elsewhere', fork('parallelGateway'), undefined, false],
    ['an inclusive fork elsewhere', fork('inclusiveGateway'), undefined, false],
    ['a non-interrupting boundary event', boundaryOnA(false), undefined, false],
    ['a non-interrupting event sub-process', handler(false), undefined, false],
    [
      'a single outgoing flow that carries a condition',
      EMPTY,
      '${done}',
      false,
    ],
  ])('%s compares as an exclusive merge: %s', (_t, extra, cond, rewritten) => {
    const original = whole(piece('inclusiveGateway', extra, cond));
    const exclusive = whole(piece('exclusiveGateway', extra, cond));
    if (rewritten)
      expect(normalizeIr(original)).toEqual(normalizeIr(exclusive));
    else expect(normalizeIr(original)).not.toEqual(normalizeIr(exclusive));
    expect(normalizeIr(original, OFF)).not.toEqual(normalizeIr(exclusive, OFF));
  });

  it('each nested container is judged on its own', () => {
    const inner = (
      kind: 'inclusiveGateway' | 'exclusiveGateway',
      extra = EMPTY,
    ) =>
      ({
        kind: 'subProcess',
        id: 'Sub',
        ...piece(kind, extra),
      }) as FlowElement;
    const outer = (sub: FlowElement, outerFork: boolean) =>
      process(
        [
          sub,
          ...(outerFork
            ? [
                { kind: 'parallelGateway', id: 'F' } as FlowElement,
                ...tasks('C1', 'C2'),
              ]
            : []),
        ],
        outerFork ? [flow('g1', 'F', 'Sub'), flow('g2', 'F', 'C2')] : [],
      );
    // A fork around the sub-process leaves the sub-process's own join read.
    expect(normalizeIr(outer(inner('inclusiveGateway'), true))).toEqual(
      normalizeIr(outer(inner('exclusiveGateway'), true)),
    );
    // A fork inside it keeps its join, whatever the outer container is.
    const forked = fork('parallelGateway');
    expect(
      normalizeIr(outer(inner('inclusiveGateway', forked), false)),
    ).not.toEqual(normalizeIr(outer(inner('exclusiveGateway', forked), false)));
  });
});

describe('normalizeIr boundaries on event sub-processes', () => {
  // Revert: dropping `attachedToRef: hostKey(...)` from the boundary, or the
  // `hostKey` in `boundarySignature`, leaves the renamed handler's boundary
  // pointing at the old id.
  it('a boundary on a renamed event sub-process compares through the handler key', () => {
    const build = (handlerId: string, boundaryId: string): BpmnProcess =>
      process(
        [
          {
            kind: 'subProcess',
            id: handlerId,
            triggeredByEvent: true,
            flowElements: [
              {
                kind: 'startEvent',
                id: 'HS',
                eventDefinition: ERROR_A,
              } as FlowElement,
            ],
            sequenceFlows: [],
          } as FlowElement,
          boundary(boundaryId, handlerId, TIMER_PT2H),
          { kind: 'endEvent', id: 'E' },
        ],
        [flow('f1', boundaryId, 'E')],
      );
    const a = normalizeIr(build('EventSubProcess_1', 'Boundary_1'));
    const b = normalizeIr(build('ErrorHandler', 'Boundary_x'));
    expect(a).toEqual(b);
    expect(a.flowElements.filter((fe) => fe.kind === 'boundaryEvent')).toEqual([
      expect.objectContaining({
        attachedToRef:
          'EventSubProcess_[trigger:error]_[code:A]_[interrupting]',
      }),
    ]);
  });
});
