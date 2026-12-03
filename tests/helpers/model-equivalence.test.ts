import { describe, it, expect } from 'vitest';
import {
  astToIr,
  HISTORY_TIME_TO_LIVE,
  irToDsl,
  xmlToIr,
} from '@bpmn-script/transform';
import type {
  BpmnDocument,
  BpmnProcess,
  ConditionValue,
  FlowElement,
} from '@bpmn-script/transform';
import {
  compareDocuments,
  compareModels,
  conditionKey,
  type ModelComparison,
  type ModelReport,
  type NormalizationName,
} from './model-equivalence.js';
import { bpmnDoc } from './bpmn-doc.js';
import { onlyProcess, parseToAst, validationErrors } from './pipeline.js';

const compile = async (source: string) =>
  onlyProcess(astToIr(await parseToAst(source)));

// Each `changed` row swaps one part of this baseline.
const ifA = (then: string, otherwise: string): string => `  if (a) {
    step ${then}
  } else {
    step ${otherwise}
  }`;
const ifB = `  if (b) {
    step W
  }`;
const PARTS = [
  ifA('X', 'Y'),
  `  parallel {
    {
      step P1
    }
    {
      step P2
    }
  }`,
  '  step Z(asyncBefore: true)',
  ifB,
];
const withPart = (index: number, part: string): string =>
  `process p {
  var a: any
  var b: any
${PARTS.map((p, i) => (i === index ? part : p)).join('\n')}
}`;
const base = withPart(-1, '');

const joinSource = `process p {
  var c: any
  if (c) (joinAsyncAfter: true) {
  } else {
    await timer Wait(at: "2027-01-01T00:00:00")
  }
  receive Pay
  goto Pay
}`;

const swappedGotos = (then: string, otherwise: string): string => `process p {
  var a: any
  step X
  step Y
  if (a) {
    await signal("Foo")
    goto ${then}
  } else {
    await signal("Foo")
    goto ${otherwise}
  }
}`;

const table: [title: string, a: string, b: string, want: ModelComparison][] = [
  [
    'a single-quoted and a double-quoted JUEL string are canonical',
    `process p {
  var x: any
  if ("\${x == 'a'}") {
    step A
  }
}`,
    `process p {
  var x: any
  if (x == "a") {
    step A
  }
}`,
    'canonical',
  ],
  [
    'two unnamed events in swapped parallel branches are restructured',
    `process p {
  parallel {
    {
      await signal("A")
    }
    {
      await signal("B")
    }
  }
}`,
    `process p {
  parallel {
    {
      await signal("B")
    }
    {
      await signal("A")
    }
  }
}`,
    'restructured',
  ],
  [
    'two event handlers printed in the other order are canonical',
    `process p {
  step A
  on signal("A") {
    step HA
  }
  on signal("B") {
    step HB
  }
}`,
    `process p {
  step A
  on signal("B") {
    step HB
  }
  on signal("A") {
    step HA
  }
}`,
    'canonical',
  ],
  [
    'a branch printed after its block and reached by goto is restructured',
    `process p {
  if (true) {
    receive Approve
    emit signal("Shutdown")
    end Done
  } else if (true) {
    emit signal("Shutdown")
  }
  emit link("Skip")
  await link("Skip")
  end Done19
  on signal("Ready") {
    step Handle
  }
}`,
    `process p {
  if (true) {
    goto Approve
  } else if (true) {
    emit signal("Shutdown")
  }
  emit link("Skip")
  receive Approve
  emit signal("Shutdown")
  end Done
  await link("Skip")
  end Done19
  on signal("Ready") {
    step Handle
  }
}`,
    'restructured',
  ],
  [
    'a do-while printed as an if with a backward goto is the same model',
    `process p {
  var x: any
  var y: any
  if (x) {
    step A
  } else if (y) {
    do {
      step B
      call Call(process: "run")
    } while (y)
    call Call8(process: "run")
  } else {
    goto Call
  }
}`,
    `process p {
  var x: any
  var y: any
  if (x) {
    step A
  } else if (y) {
    step B
    call Call(process: "run")
    if (y) {
      goto B
    } else {
      call Call8(process: "run")
    }
  } else {
    goto Call
  }
}`,
    'same',
  ],
  [
    'swapped if and else bodies are changed',
    base,
    withPart(0, ifA('Y', 'X')),
    'changed',
  ],
  [
    'a condition replaced by true is changed',
    base,
    withPart(3, ifB.replace('(b)', '(true)')),
    'changed',
  ],
  [
    'asyncBefore dropped from a step is changed',
    base,
    withPart(2, '  step Z'),
    'changed',
  ],
  [
    'a parallel printed as a sequence is changed',
    base,
    withPart(1, '  step P1\n  step P2'),
    'changed',
  ],
  [
    'an added else branch is changed',
    base,
    withPart(3, ifB.replace(/\}$/, '} else {\n    step W2\n  }')),
    'changed',
  ],
  [
    "a route that skips an if's joinAsyncAfter join is changed",
    joinSource,
    `process p {
  var c: any
  if (c) (joinAsyncAfter: true) {
  } else {
    goto Wait
  }
  receive Pay
  goto Pay
  await timer Wait(at: "2027-01-01T00:00:00")
  goto Pay
}`,
    'changed',
  ],
  [
    'two identical unnamed events whose gotos are swapped are changed',
    swappedGotos('X', 'Y'),
    swappedGotos('Y', 'X'),
    'changed',
  ],
];

// Shapes the compiler never emits, as a modeler's document can: node kinds by
// id, and flows as `[id: ]source -> target[ ? condition]`.
const model = (
  kinds: Record<string, string>,
  flows: string[],
): BpmnProcess => ({
  id: 'p',
  isExecutable: true,
  flowElements: Object.entries(kinds).map(
    ([id, kind]) => ({ kind, id }) as FlowElement,
  ),
  sequenceFlows: flows.map((flow, i) => {
    const [, id = `Flow_${i}`, sourceRef, targetRef, condition] =
      /^(?:(\S+): )?(\S+) -> (\S+)(?: \? (.+))?$/.exec(flow)!;
    return {
      id,
      sourceRef,
      targetRef,
      ...(condition === undefined ? {} : { conditionExpression: condition }),
    };
  }),
});

// A parallel fork into A, B and C whose branches meet at `join`, A and B first
// through an exclusive merge when `merged`.
const forked = (join: string, merged = false): BpmnProcess =>
  model(
    {
      S: 'startEvent',
      F: 'parallelGateway',
      A: 'userTask',
      B: 'userTask',
      C: 'userTask',
      ...(merged ? { M: 'exclusiveGateway' } : {}),
      J: join,
      E: 'endEvent',
    },
    [
      'S -> F',
      'F -> A',
      'F -> B',
      'F -> C',
      ...(merged ? ['A -> M', 'B -> M', 'M -> J'] : ['A -> J', 'B -> J']),
      'C -> J',
      'J -> E',
    ],
  );
const chainedJoins = (end: string): BpmnProcess =>
  model(
    {
      T: 'userTask',
      Gateway_a_join: 'exclusiveGateway',
      Gateway_b_join: 'exclusiveGateway',
      E1: 'endEvent',
      E2: 'endEvent',
    },
    [
      'T -> Gateway_a_join',
      'Gateway_a_join -> Gateway_b_join',
      `Gateway_b_join -> ${end}`,
    ],
  );
const split = (routes: string[], kind = 'exclusiveGateway'): BpmnProcess =>
  model({ T: 'userTask', G: kind, A: 'userTask', B: 'userTask' }, [
    'T -> G',
    ...routes,
  ]);
// A parallel fork F into A and, through a second fork G, into B and C, or F
// into all three; `condition` goes on the route into C.
const innerFork = (condition = ''): BpmnProcess =>
  model(
    {
      S: 'startEvent',
      F: 'parallelGateway',
      G: 'parallelGateway',
      A: 'userTask',
      B: 'userTask',
      C: 'userTask',
    },
    ['S -> F', 'F -> A', 'F -> G', 'G -> B', `G -> C${condition}`],
  );
const flatFork = (condition = ''): BpmnProcess =>
  model(
    {
      S: 'startEvent',
      F: 'parallelGateway',
      A: 'userTask',
      B: 'userTask',
      C: 'userTask',
    },
    ['S -> F', 'F -> A', 'F -> B', `F -> C${condition}`],
  );
const documented = (ir: BpmnProcess, id: string): BpmnProcess => ({
  ...ir,
  flowElements: ir.flowElements.map((el) =>
    el.id === id ? { ...el, documentation: 'Why we merge' } : el,
  ),
});
const nestedSplits = (
  [outer, inner]: [string, string],
  merge?: string,
  flowId = (_n: number): string => '',
): BpmnProcess =>
  model(
    {
      T: 'userTask',
      A: 'userTask',
      B: 'userTask',
      C: 'userTask',
      D: 'userTask',
      [outer]: 'exclusiveGateway',
      [inner]: 'exclusiveGateway',
      ...(merge === undefined ? {} : { [merge]: 'exclusiveGateway' }),
    },
    [
      `T -> ${outer}`,
      `${outer} -> A ? \${a}`,
      `${outer} -> ${inner} ? \${b}`,
      `${inner} -> B ? \${c}`,
      `${inner} -> C ? \${d}`,
      ...(merge === undefined
        ? ['A -> D', 'B -> D', 'C -> D']
        : [`A -> ${merge}`, `B -> ${merge}`, `C -> ${merge}`, `${merge} -> D`]),
    ].map((flow, n) => flowId(n) + flow),
  );

const withFields = (
  ir: BpmnProcess,
  id: string,
  fields: Record<string, unknown>,
): BpmnProcess => ({
  ...ir,
  flowElements: ir.flowElements.map((el) =>
    el.id === id ? ({ ...el, ...fields } as FlowElement) : el,
  ),
});
const message = (messageName: string) => ({
  eventDefinition: { kind: 'message', messageName },
});
// A task, then a race between two message catches, each to its own task.
const race = (catchId: string): BpmnProcess =>
  withFields(
    withFields(
      model(
        {
          T: 'userTask',
          R: 'eventBasedGateway',
          [catchId]: 'intermediateCatchEvent',
          Catch_p_0_b1: 'intermediateCatchEvent',
          A: 'userTask',
          B: 'userTask',
        },
        ['T -> R', `R -> ${catchId}`, 'R -> Catch_p_0_b1', `${catchId} -> A`],
      ),
      catchId,
      message('Paid'),
    ),
    'Catch_p_0_b1',
    message('Cancelled'),
  );
// T continues after its job, so the gateway behind it stays a gateway: a step
// would otherwise route for an exclusive gateway with one route and a default.
const asyncAfterT = (ir: BpmnProcess): BpmnProcess =>
  withFields(ir, 'T', { asyncAfter: true });
const choice = (gateway = 'G', condition = '${a}'): BpmnProcess =>
  asyncAfterT(
    model(
      {
        T: 'userTask',
        [gateway]: 'exclusiveGateway',
        A: 'userTask',
        B: 'userTask',
      },
      [`T -> ${gateway}`, `${gateway} -> A ? ${condition}`, `${gateway} -> B`],
    ),
  );
// Each node keeps the order of its own flows, which the engine follows.
const reversed = (ir: BpmnProcess): BpmnProcess => {
  const flowElements = [...ir.flowElements].reverse();
  return {
    ...ir,
    flowElements,
    sequenceFlows: flowElements.flatMap((el) =>
      ir.sequenceFlows.filter((f) => f.sourceRef === el.id),
    ),
  };
};
// A task through a settings-free merge `M` into the task A.
const passThrough = (): BpmnProcess =>
  model({ T: 'userTask', M: 'exclusiveGateway', A: 'userTask' }, [
    'T -> M',
    'M -> A',
  ]);
const merged = (merge: string): BpmnProcess =>
  model({ A: 'userTask', [merge]: 'exclusiveGateway', B: 'userTask' }, [
    `f1: A -> ${merge}`,
    `f2: ${merge} -> B`,
  ]);
const singleRoute = (kind: string, condition: string): BpmnProcess =>
  model({ A: 'userTask', M: kind, B: 'userTask' }, [
    'A -> M',
    `M -> B${condition}`,
  ]);

const boundaryEscape = (endId: string): BpmnProcess => {
  const ir = model(
    {
      A: 'userTask',
      Boundary_x: 'boundaryEvent',
      [endId]: 'endEvent',
    },
    ['Boundary_x -> ' + endId],
  );
  return withFields(ir, 'Boundary_x', {
    attachedToRef: 'A',
    eventDefinition: message('Stop').eventDefinition,
  });
};

const bridged = (
  level: ModelComparison,
  names: NormalizationName[],
  elements: string[],
): ModelReport => ({
  level,
  normalizations: [{ names, elements }],
  differences: [],
});
// The gateway that stays, and its flows, against the one flow that replaces
// them where the gateway is inlined.
const keptGateway = (kind: string): ModelReport => {
  const gateway = `Gateway_${kind}_[in:A]_[out:B]`;
  return {
    level: 'changed',
    normalizations: [],
    differences: [
      gateway,
      `Flow_A_${gateway}`,
      `Flow_${gateway}_B`,
      'Flow_A_B',
    ].map((element, i) => ({
      container: 'p',
      element,
      only: i < 3 ? 'a' : 'b',
      fields: [],
    })),
  };
};
const CHOICE = 'Gateway_exclusiveGateway_[in:T]_[out:A,B]';
const SPLIT = 'Gateway_p_0_split';
const MERGE = 'Gateway_exclusiveGateway_[in:T]_[out:A]';
const FORK = 'Gateway_parallelGateway_[in:T]_[out:B,C]';
const JOIN = 'Gateway_exclusiveGateway_[in:A,B]_[out:C]';
const OUTER_FORK = 'Gateway_parallelGateway_[in:S]_[out:B,C]';
// A start and a task, then the end `endId` or none.
const stops = (endId?: string): BpmnProcess =>
  endId === undefined
    ? model({ S: 'startEvent', T: 'userTask' }, ['S -> T'])
    : model({ S: 'startEvent', T: 'userTask', [endId]: 'endEvent' }, [
        'S -> T',
        `T -> ${endId}`,
      ]);

// One node `A` carrying `fields`, as a modeler's document can.
const carrying = (fields: Record<string, unknown>): BpmnProcess =>
  withFields(model({ A: 'userTask' }, []), 'A', fields);
const script = (format: string, code = 'x') => ({
  kind: 'script',
  format,
  code,
});
const scriptCase = (
  title: string,
  at: (format: string) => Record<string, unknown>,
): [string, BpmnProcess, BpmnProcess, ModelReport] => [
  `a script language differing only in case in ${title}`,
  carrying(at('JavaScript')),
  carrying(at('javascript')),
  { level: 'canonical', normalizations: [], differences: [] },
];
const withDecls = (ir: BpmnProcess, fields: Partial<BpmnProcess>) => ({
  ...ir,
  ...fields,
});
// A task with an error boundary on `code`, or an external task whose mapping
// raises it.
const raising = (code: string, via: 'boundary' | 'mapping'): BpmnProcess =>
  via === 'boundary'
    ? withFields(
        model({ A: 'userTask', B: 'boundaryEvent', E: 'endEvent' }, ['B -> E']),
        'B',
        {
          attachedToRef: 'A',
          eventDefinition: { kind: 'error', errorCode: code },
        },
      )
    : carrying({
        kind: 'serviceTask',
        binding: {
          kind: 'external',
          topic: 't',
          errorMappings: [{ errorCode: code, condition: '${true}' }],
        },
      });
const DECLARED = { name: 'Declined', code: 'Declined' };
const forkBeyond = (host: Record<string, unknown>, fork: boolean) =>
  withFields(
    model(
      {
        T: 'userTask',
        ...(fork ? { F: 'parallelGateway' } : {}),
        B: 'userTask',
        C: 'userTask',
      },
      fork
        ? ['T -> F', 'f1: F -> B', 'f2: F -> C']
        : ['f1: T -> B', 'f2: T -> C'],
    ),
    'T',
    host,
  );
const SUB_PROCESS = {
  kind: 'subProcess',
  flowElements: [],
  sequenceFlows: [],
};
const FORK_OF_A = 'Gateway_parallelGateway_[in:A]_[out:B,C]';
const PASS_THROUGH =
  'Gateway_parallelGateway_[in:A]_[out:gateway:parallelGateway]';
const INNER = 'Gateway_parallelGateway_[in:gateway:parallelGateway]_[out:B,C]';
const FORK_OF_T = 'Gateway_parallelGateway_[in:T]_[out:B,C]';

const reportTable: [
  title: string,
  a: BpmnProcess,
  b: BpmnProcess,
  want: ModelReport,
][] = [
  [
    'identical models',
    choice(),
    choice(),
    { level: 'same', normalizations: [], differences: [] },
  ],
  [
    'a race whose catch events carry modeler ids',
    race('Event_0abc'),
    race('Catch_p_0_b0'),
    bridged(
      'canonical',
      ['synthesized-ids'],
      ['p/Catch_p_0_b0', 'p/Event_0abc', 'p/Flow_1', 'p/Flow_3'],
    ),
  ],
  [
    'a hand-named and a synthesized split',
    choice('G'),
    choice('Gateway_p_0_split'),
    bridged(
      'same',
      ['synthesized-ids'],
      ['p/Flow_0', 'p/Flow_1', 'p/Flow_2', 'p/G', 'p/Gateway_p_0_split'],
    ),
  ],
  [
    'a label on a gateway that stays is compared like any other field',
    withFields(choice(), 'G', { name: 'Paid?' }),
    choice(),
    {
      level: 'changed',
      normalizations: [],
      differences: [
        {
          container: 'p',
          element: CHOICE,
          fields: [{ path: 'name', a: 'Paid?' }],
        },
      ],
    },
  ],
  [
    'a label on a pass-through merge goes with the merge',
    withFields(passThrough(), 'M', { name: 'Merged' }),
    model({ T: 'userTask', A: 'userTask' }, ['T -> A']),
    {
      level: 'same',
      normalizations: ['gateway-names', 'pass-through-gateways'].map(
        (name) => ({
          names: [name as NormalizationName],
          elements: [
            `p/Flow_${MERGE}_A`,
            'p/Flow_T_A',
            `p/Flow_T_${MERGE}`,
            `p/${MERGE}`,
          ],
        }),
      ),
      differences: [],
    },
  ],
  [
    'a label on an inner fork goes with the fork merged into the outer one',
    withFields(innerFork(), 'G', { name: 'Both' }),
    flatFork(),
    {
      level: 'same',
      normalizations: [
        {
          names: ['synthesized-ids'],
          elements: ['p/Flow_2', 'p/Flow_3', 'p/Flow_4'],
        },
        ...(['gateway-names', 'nested-forks'] as const).map((name) => ({
          names: [name],
          elements: [
            `p/Flow_${OUTER_FORK}_B`,
            `p/Flow_${OUTER_FORK}_C`,
            'p/Flow_S_B',
            'p/Flow_S_C',
            `p/Flow_S_${OUTER_FORK}`,
            `p/${OUTER_FORK}`,
            'p/S',
          ],
        })),
      ],
      differences: [],
    },
  ],
  [
    'a pass-through merge with a listener is never removed',
    withFields(passThrough(), 'M', {
      executionListeners: [
        {
          event: 'start',
          binding: { kind: 'class', className: 'com.acme.Audit' },
        },
      ],
    }),
    model({ T: 'userTask', A: 'userTask' }, ['T -> A']),
    {
      level: 'changed',
      normalizations: [],
      differences: [
        ...[MERGE, `Flow_${MERGE}_A`, `Flow_T_${MERGE}`].map((element) => ({
          container: 'p',
          element,
          only: 'a' as const,
          fields: [],
        })),
        { container: 'p', element: 'Flow_T_A', only: 'b', fields: [] },
      ],
    },
  ],
  [
    'an extra settings-free merge',
    passThrough(),
    model({ T: 'userTask', A: 'userTask' }, ['T -> A']),
    bridged(
      'same',
      ['pass-through-gateways'],
      [`p/Flow_${MERGE}_A`, 'p/Flow_T_A', `p/Flow_T_${MERGE}`, `p/${MERGE}`],
    ),
  ],
  [
    'reversed element order',
    forked('parallelGateway'),
    reversed(forked('parallelGateway')),
    bridged('same', ['element-order'], ['p']),
  ],
  [
    'a single-quoted and a double-quoted JUEL string',
    choice('G', "${x == 'a'}"),
    choice('G', '${x == "a"}'),
    bridged('canonical', ['expression-parse-trees'], [`p/Flow_${CHOICE}_A`]),
  ],
  ...(
    [
      ['no time to live against none', undefined, undefined],
      ['no time to live against the default', undefined, HISTORY_TIME_TO_LIVE],
      ['the default against no time to live', HISTORY_TIME_TO_LIVE, undefined],
      ['no time to live against another value', undefined, 'P7D'],
    ] as const
  ).map(([what, a, b]): [string, BpmnProcess, BpmnProcess, ModelReport] => [
    `a process with ${what} is compared like any other setting`,
    { ...choice(), historyTimeToLive: a },
    { ...choice(), historyTimeToLive: b },
    a === b
      ? { level: 'same', normalizations: [], differences: [] }
      : {
          level: 'changed',
          normalizations: [],
          differences: [
            {
              container: 'p',
              element: 'p',
              fields: [
                {
                  path: 'historyTimeToLive',
                  ...(a === undefined ? {} : { a }),
                  ...(b === undefined ? {} : { b }),
                },
              ],
            },
          ],
        },
  ]),
  [
    'a pass-through merge under different gateway ids on each side, flow ids equal, is bridged only by synthesized ids and pass-through gateways together',
    merged('M'),
    merged('N'),
    bridged(
      'same',
      ['synthesized-ids', 'pass-through-gateways'],
      ['p/M', 'p/N', 'p/f1', 'p/f2'],
    ),
  ],
  [
    'a changed pair reports no normalizations, though switching some off re-keys or widens its remaining difference',
    withFields(choice(SPLIT), SPLIT, { name: 'Paid?', documentation: 'x' }),
    withFields(choice(SPLIT), SPLIT, { documentation: 'y' }),
    {
      level: 'changed',
      normalizations: [],
      differences: [
        {
          container: 'p',
          element: CHOICE,
          fields: [{ path: 'name', a: 'Paid?' }],
        },
      ],
    },
  ],
  [
    'a boundary-escape end named for a hand-named boundary against the container end',
    boundaryEscape('EndEvent_Boundary_x'),
    boundaryEscape('EndEvent_p'),
    bridged(
      'canonical',
      ['synthesized-ids'],
      ['p/EndEvent_Boundary_x', 'p/EndEvent_p', 'p/Flow_0'],
    ),
  ],
  [
    'a branch that stops against the same branch closed by the minted end',
    stops(),
    stops('EndEvent_p'),
    {
      level: 'canonical',
      normalizations: [
        { names: ['synthesized-ids'], elements: ['p/EndEvent_p', 'p/Flow_1'] },
        {
          names: ['implicit-end'],
          elements: ['p/Flow_T_endEvent:', 'p/endEvent:'],
        },
      ],
      differences: [],
    },
  ],
  ...(
    [
      ['an authored id', stops('Done'), 'Done'],
      [
        'a name',
        withFields(stops('EndEvent_p'), 'EndEvent_p', { name: 'x' }),
        'endEvent:',
      ],
    ] as const
  ).map(([what, b, end]): [string, BpmnProcess, BpmnProcess, ModelReport] => [
    `a branch that stops against an end with ${what} is a difference`,
    stops(),
    b,
    {
      level: 'changed',
      normalizations: [],
      differences: [end, `Flow_T_${end}`].map((element) => ({
        container: 'p',
        element,
        only: 'b',
        fields: [],
      })),
    },
  ]),
  [
    'an unconditioned last route of an exclusive split against the same route as its default',
    asyncAfterT(split(['G -> A ? ${a}', 'G -> B'])),
    withFields(asyncAfterT(split(['G -> A ? ${a}', 'G -> B'])), 'G', {
      defaultFlowId: 'Flow_2',
    }),
    bridged('same', ['unconditioned-last-route'], [`p/${CHOICE}`]),
  ],
  [
    'a settings-free fork behind a fork against one flat fork',
    innerFork(),
    flatFork(),
    {
      level: 'same',
      normalizations: [
        {
          names: ['synthesized-ids'],
          elements: ['p/Flow_2', 'p/Flow_3', 'p/Flow_4'],
        },
        {
          names: ['nested-forks'],
          elements: [
            `p/Flow_${OUTER_FORK}_B`,
            `p/Flow_${OUTER_FORK}_C`,
            'p/Flow_S_B',
            'p/Flow_S_C',
            `p/Flow_S_${OUTER_FORK}`,
            `p/${OUTER_FORK}`,
            'p/S',
          ],
        },
      ],
      differences: [],
    },
  ],
  [
    'two flows leaving a task against a parallel fork after it',
    model({ T: 'userTask', B: 'userTask', C: 'userTask' }, [
      'f1: T -> B',
      'f2: T -> C',
    ]),
    model(
      { T: 'userTask', F: 'parallelGateway', B: 'userTask', C: 'userTask' },
      ['f0: T -> F', 'f1: F -> B', 'f2: F -> C'],
    ),
    bridged(
      'same',
      ['uncontrolled-flow'],
      [
        `p/Flow_${FORK}_B`,
        `p/Flow_${FORK}_C`,
        'p/Flow_T_B',
        'p/Flow_T_C',
        `p/Flow_T_${FORK}`,
        `p/${FORK}`,
        'p/T',
      ],
    ),
  ],
  [
    'two flows entering a task against an exclusive merge in front of it',
    model({ A: 'userTask', B: 'userTask', C: 'userTask' }, [
      'A -> C',
      'B -> C',
    ]),
    model(
      { A: 'userTask', B: 'userTask', M: 'exclusiveGateway', C: 'userTask' },
      ['A -> M', 'B -> M', 'M -> C'],
    ),
    bridged(
      'same',
      ['uncontrolled-flow'],
      [
        'p/Flow_A_C',
        `p/Flow_A_${JOIN}`,
        'p/Flow_B_C',
        `p/Flow_B_${JOIN}`,
        `p/Flow_${JOIN}_C`,
        `p/${JOIN}`,
      ],
    ),
  ],
  ...(
    [
      ['a flow condition', (open: string) => choice('G', `${open}{a}`)],
      [
        'a completion condition',
        (open: string) =>
          carrying({ loop: { completionCondition: `${open}{done}` } }),
      ],
      [
        'a loop cardinality',
        (open: string) => carrying({ loop: { cardinality: `${open}{n}` } }),
      ],
    ] as const
  ).map(([where, build]): [string, BpmnProcess, BpmnProcess, ModelReport] => [
    `a #{...} and a \${...} with the same parse tree in ${where}`,
    build('#'),
    build('$'),
    bridged(
      'canonical',
      ['expression-parse-trees'],
      where === 'a flow condition' ? [`p/Flow_${CHOICE}_A`] : ['p/A'],
    ),
  ]),
  [
    'a #{...} and a ${...} composite stay different',
    choice('G', '#{a}#{b}'),
    choice('G', '${a}${b}'),
    {
      level: 'changed',
      normalizations: [],
      differences: [
        {
          container: 'p',
          element: `Flow_${CHOICE}_A`,
          fields: [
            { path: 'conditionExpression', a: '#{a}#{b}', b: '${a}${b}' },
          ],
        },
      ],
    },
  ],
  ...(
    [
      [
        'a property value',
        (v: string) => ({
          binding: {
            kind: 'external',
            topic: 't',
            properties: [{ key: 'k', value: v }],
          },
        }),
        'binding.properties',
      ],
      [
        'the code of a script in another language',
        (v: string) => ({ kind: 'scriptTask', format: 'groovy', code: v }),
        'code',
      ],
    ] as const
  ).map(([what, at, path]): [string, BpmnProcess, BpmnProcess, ModelReport] => [
    `${what} is a literal, so #{a} and \${a} differ`,
    carrying(at('#{a}')),
    carrying(at('${a}')),
    {
      level: 'changed',
      normalizations: [],
      differences: [
        {
          container: 'p',
          element: 'A',
          fields: [
            path === 'code'
              ? { path, a: '#{a}', b: '${a}' }
              : {
                  path,
                  a: [{ key: 'k', value: '#{a}' }],
                  b: [{ key: 'k', value: '${a}' }],
                },
          ],
        },
      ],
    },
  ]),
  ...(
    [
      [
        'a juel script',
        (v: string) => ({ kind: 'scriptTask', format: 'juel', code: v }),
      ],
      [
        'a field injection',
        (v: string) => ({
          binding: {
            kind: 'class',
            className: 'X',
            fields: [{ name: 'f', value: v }],
          },
        }),
      ],
    ] as const
  ).map(([what, at]): [string, BpmnProcess, BpmnProcess, ModelReport] => [
    `${what} is an expression, so #{a} and \${a} are canonical`,
    carrying(at('#{a}')),
    carrying(at('${a}')),
    bridged('canonical', ['expression-parse-trees'], ['p/A']),
  ]),
  scriptCase('a script task', (format) => ({
    kind: 'scriptTask',
    format,
    code: 'x',
  })),
  scriptCase('an execution listener', (format) => ({
    executionListeners: [{ event: 'start', binding: script(format) }],
  })),
  scriptCase('a task listener', (format) => ({
    taskListeners: [{ event: 'create', binding: script(format) }],
  })),
  scriptCase('an input parameter', (format) => ({
    inputParameters: [{ name: 'v', value: script(format) }],
  })),
  scriptCase('a map inside a list of an output parameter', (format) => ({
    outputParameters: [
      {
        name: 'v',
        value: {
          kind: 'list',
          items: [
            { kind: 'map', entries: [{ key: 'k', value: script(format) }] },
          ],
        },
      },
    ],
  })),
  [
    'declarations in another order',
    withDecls(choice(), {
      errorDecls: [DECLARED, { name: 'Late', code: 'Late' }],
      escalationDecls: [
        { name: 'A', code: 'A' },
        { name: 'B', code: 'B' },
      ],
    }),
    withDecls(choice(), {
      errorDecls: [{ name: 'Late', code: 'Late' }, DECLARED],
      escalationDecls: [
        { name: 'B', code: 'B' },
        { name: 'A', code: 'A' },
      ],
    }),
    bridged('same', ['element-order'], ['p']),
  ],
  [
    'two error codes with their messages swapped',
    withDecls(choice(), {
      errorDecls: [
        { name: 'A', code: 'A', message: 'one' },
        { name: 'B', code: 'B', message: 'two' },
      ],
    }),
    withDecls(choice(), {
      errorDecls: [
        { name: 'A', code: 'A', message: 'two' },
        { name: 'B', code: 'B', message: 'one' },
      ],
    }),
    {
      level: 'changed',
      normalizations: [],
      differences: [
        {
          container: 'p',
          element: 'p',
          fields: [
            {
              path: 'errorDecls',
              a: [
                { name: 'A', code: 'A', message: 'one' },
                { name: 'B', code: 'B', message: 'two' },
              ],
              b: [
                { name: 'A', code: 'A', message: 'two' },
                { name: 'B', code: 'B', message: 'one' },
              ],
            },
          ],
        },
      ],
    },
  ],
  ...(['boundary', 'mapping'] as const).map(
    (via): [string, BpmnProcess, BpmnProcess, ModelReport] => [
      `an error reference without a root against its rebuilt declaration, on a ${via}`,
      raising('Declined', via),
      withDecls(raising('Declined', via), { errorDecls: [DECLARED] }),
      bridged('same', ['dangling-error-reference'], ['p']),
    ],
  ),
  ...(
    [
      [
        'a rebuilt declaration carrying a message',
        raising('Declined', 'boundary'),
        withDecls(raising('Declined', 'boundary'), {
          errorDecls: [{ ...DECLARED, message: 'no' }],
        }),
        'b',
        [{ ...DECLARED, message: 'no' }],
      ],
      [
        'a rebuild losing a declaration of the original',
        withDecls(raising('Declined', 'boundary'), { errorDecls: [DECLARED] }),
        raising('Declined', 'boundary'),
        'a',
        [DECLARED],
      ],
      [
        'a rebuilt declaration nothing uses',
        choice(),
        withDecls(choice(), { errorDecls: [DECLARED] }),
        'b',
        [DECLARED],
      ],
    ] as const
  ).map(
    ([title, a, b, side, decls]): [
      string,
      BpmnProcess,
      BpmnProcess,
      ModelReport,
    ] => [
      `${title} is a difference`,
      a,
      b,
      {
        level: 'changed',
        normalizations: [],
        differences: [
          {
            container: 'p',
            element: 'p',
            fields: [{ path: 'errorDecls', [side]: decls }],
          },
        ],
      },
    ],
  ),
  [
    'the same declaration on both sides of a used error code',
    withDecls(raising('Declined', 'boundary'), { errorDecls: [DECLARED] }),
    withDecls(raising('Declined', 'boundary'), { errorDecls: [DECLARED] }),
    { level: 'same', normalizations: [], differences: [] },
  ],
  [
    'two flows leaving a sub-process against a fork after it, with no condition to evaluate',
    forkBeyond(SUB_PROCESS, true),
    forkBeyond(SUB_PROCESS, false),
    bridged(
      'same',
      ['uncontrolled-flow'],
      [
        `p/Flow_${FORK_OF_T}_B`,
        `p/Flow_${FORK_OF_T}_C`,
        'p/Flow_T_B',
        'p/Flow_T_C',
        `p/Flow_T_${FORK_OF_T}`,
        `p/${FORK_OF_T}`,
        'p/T',
      ],
    ),
  ],
  [
    'two models that differ only in the condition on the single outgoing flow of an exclusiveGateway are reported as differing',
    singleRoute('exclusiveGateway', ' ? ${x}'),
    singleRoute('exclusiveGateway', ''),
    keptGateway('exclusiveGateway'),
  ],
  // The step takes the one conditioned flow of an inclusive gateway itself, so
  // the gateway folds into it and only the condition differs.
  [
    'two models that differ only in the condition on the single outgoing flow of an inclusiveGateway are reported as differing',
    singleRoute('inclusiveGateway', ' ? ${x}'),
    singleRoute('inclusiveGateway', ''),
    {
      level: 'changed',
      normalizations: [],
      differences: [
        {
          container: 'p',
          element: 'Flow_A_B',
          fields: [
            {
              path: 'conditionExpression',
              a:
                '$' +
                JSON.stringify({ accessors: [], kind: 'varRef', name: 'x' }),
            },
          ],
        },
      ],
    },
  ],
];

// Documented, so it is not read as T's own split.
const documentedInclusive = documented(
  split(['G -> A ? ${a}', 'G -> B'], 'inclusiveGateway'),
  'G',
);
const waiting = (ir: BpmnProcess): BpmnProcess =>
  withFields(ir, 'W', message('Go'));
const builtTable: [
  title: string,
  a: BpmnProcess,
  b: BpmnProcess,
  want: ModelComparison,
][] = [
  [
    'a parallel join and an exclusive join over the same branches are changed',
    forked('parallelGateway'),
    forked('exclusiveGateway'),
    'changed',
  ],
  [
    'an exclusive merge dropped in front of a parallel join is changed',
    forked('parallelGateway', true),
    forked('parallelGateway'),
    'changed',
  ],
  [
    'two chained joins leading to different ends are changed',
    chainedJoins('E1'),
    chainedJoins('E2'),
    'changed',
  ],
  [
    'swapped overlapping conditions at an exclusive split are changed',
    split(['G -> A ? ${a}', 'G -> B ? ${a}']),
    split(['G -> B ? ${a}', 'G -> A ? ${a}']),
    'changed',
  ],
  [
    'a route with no condition swapped with a conditioned one at an exclusive split is changed',
    split(['G -> A', 'G -> B ? ${a}']),
    split(['G -> B ? ${a}', 'G -> A']),
    'changed',
  ],
  [
    'an event-based gateway with one route out is not a transparent merge',
    waiting(
      model(
        { T: 'userTask', R: 'eventBasedGateway', W: 'intermediateCatchEvent' },
        ['T -> R', 'R -> W'],
      ),
    ),
    waiting(model({ T: 'userTask', W: 'intermediateCatchEvent' }, ['T -> W'])),
    'changed',
  ],
  [
    "a modeler's own flow and gateway ids and an extra merge are the same model",
    nestedSplits(['Gateway_p_0_split', 'Gateway_p_1_split']),
    nestedSplits(
      ['Gateway_0x', 'Gateway_1y'],
      'Gateway_2z',
      (n) => `SequenceFlow_${n}: `,
    ),
    'same',
  ],
  [
    'documentation on an otherwise transparent merge is tolerated as gateway text',
    nestedSplits(['G1', 'G2'], 'M'),
    documented(nestedSplits(['G1', 'G2'], 'M'), 'M'),
    'same',
  ],
  // Each row breaks one condition for an end to stand for a branch that
  // stops, so dropping that one guard turns its row red.
  [
    'a minted end reached on a condition is changed',
    stops(),
    model({ S: 'startEvent', T: 'userTask', EndEvent_p: 'endEvent' }, [
      'S -> T',
      'T -> EndEvent_p ? ${x}',
    ]),
    'changed',
  ],
  [
    'a minted end beside another flow of its source is changed',
    model({ S: 'startEvent', T: 'userTask', B: 'userTask' }, [
      'S -> T',
      'f: T -> B',
    ]),
    model(
      {
        S: 'startEvent',
        T: 'userTask',
        B: 'userTask',
        EndEvent_p: 'endEvent',
      },
      ['S -> T', 'f: T -> B', 'T -> EndEvent_p'],
    ),
    'changed',
  ],
  // Each row breaks one condition for a route or a fork to compare as the
  // printer's rewrite of it, so dropping that one guard turns its row red.
  [
    'an unconditioned last route of an inclusive gateway against the same route as its default is changed',
    documentedInclusive,
    withFields(documentedInclusive, 'G', { defaultFlowId: 'Flow_2' }),
    'changed',
  ],
  [
    'an unconditioned route ahead of a conditioned one at an exclusive split against the same route as its default is changed',
    split(['G -> A', 'G -> B ? ${a}']),
    withFields(split(['G -> A', 'G -> B ? ${a}']), 'G', {
      defaultFlowId: 'Flow_1',
    }),
    'changed',
  ],
  [
    'the default moved between two conditioned flows to one target is changed',
    withFields(
      split(['f: G -> A ? ${c}', 'g: G -> A ? ${d}'], 'inclusiveGateway'),
      'G',
      { defaultFlowId: 'f' },
    ),
    withFields(
      split(['f: G -> A ? ${c}', 'g: G -> A ? ${d}'], 'inclusiveGateway'),
      'G',
      { defaultFlowId: 'g' },
    ),
    'changed',
  ],
  [
    'a fork leading first into a nested fork runs the nested branches first, as one flat fork listing them first does',
    model(
      {
        S: 'startEvent',
        F: 'parallelGateway',
        G: 'parallelGateway',
        A: 'userTask',
        B: 'userTask',
        C: 'userTask',
      },
      ['S -> F', 'F -> G', 'F -> A', 'G -> B', 'G -> C'],
    ),
    model(
      {
        S: 'startEvent',
        F: 'parallelGateway',
        A: 'userTask',
        B: 'userTask',
        C: 'userTask',
      },
      ['S -> F', 'F -> B', 'F -> C', 'F -> A'],
    ),
    'same',
  ],
  ...(['parallelGateway', 'inclusiveGateway', 'userTask'] as const).map(
    (kind): [string, BpmnProcess, BpmnProcess, ModelComparison] => [
      `swapped branches out of the ${kind} are restructured`,
      split(['G -> A', 'G -> B'], kind),
      split(['G -> B', 'G -> A'], kind),
      'restructured',
    ],
  ),
  [
    'a fork with a job setting behind a fork against one flat fork is changed',
    withFields(innerFork(), 'G', { asyncBefore: true }),
    flatFork(),
    'changed',
  ],
  [
    'a condition on a route out of a fork is never read, so the forks merge',
    innerFork(' ? ${c}'),
    flatFork(' ? ${c}'),
    'same',
  ],
  [
    'a fork behind a fork that continues after its job against one flat fork is changed',
    withFields(innerFork(), 'F', { asyncAfter: true }),
    withFields(flatFork(), 'F', { asyncAfter: true }),
    'changed',
  ],
  [
    'an exclusive split behind a fork against one flat fork is restructured',
    withFields(innerFork(), 'G', { kind: 'exclusiveGateway' }),
    flatFork(),
    'restructured',
  ],
  [
    'a fork behind an exclusive split against one flat split is changed',
    model(
      {
        S: 'startEvent',
        F: 'exclusiveGateway',
        G: 'parallelGateway',
        A: 'userTask',
        B: 'userTask',
        C: 'userTask',
      },
      ['S -> F', 'F -> A ? ${a}', 'F -> G', 'G -> B', 'G -> C'],
    ),
    model(
      {
        S: 'startEvent',
        F: 'exclusiveGateway',
        A: 'userTask',
        B: 'userTask',
        C: 'userTask',
      },
      ['S -> F', 'F -> A ? ${a}', 'F -> B ? ${b}', 'F -> C'],
    ),
    'changed',
  ],
  [
    'a fork that a second flow also enters behind a fork against one flat fork is changed',
    model(
      {
        S: 'startEvent',
        T: 'userTask',
        F: 'parallelGateway',
        G: 'parallelGateway',
        A: 'userTask',
        B: 'userTask',
        C: 'userTask',
      },
      ['S -> F', 'S -> T', 'F -> A', 'F -> G', 'T -> G', 'G -> B', 'G -> C'],
    ),
    model(
      {
        S: 'startEvent',
        T: 'userTask',
        F: 'parallelGateway',
        A: 'userTask',
        B: 'userTask',
        C: 'userTask',
      },
      ['S -> F', 'F -> A', 'F -> B', 'F -> C'],
    ),
    'changed',
  ],
  [
    'a condition on the flow from a fork into a second fork is never read, so the forks merge',
    model(
      {
        S: 'startEvent',
        F: 'parallelGateway',
        G: 'parallelGateway',
        A: 'userTask',
        B: 'userTask',
        C: 'userTask',
      },
      ['S -> F', 'F -> A', 'F -> G ? ${c}', 'G -> B', 'G -> C'],
    ),
    flatFork(),
    'same',
  ],
  [
    'a fork with no route out behind a fork against the outer fork alone is restructured',
    model(
      {
        S: 'startEvent',
        F: 'parallelGateway',
        G: 'parallelGateway',
        A: 'userTask',
        B: 'userTask',
      },
      ['S -> F', 'F -> A', 'F -> B', 'F -> G'],
    ),
    model(
      { S: 'startEvent', F: 'parallelGateway', A: 'userTask', B: 'userTask' },
      ['S -> F', 'F -> A', 'F -> B'],
    ),
    'restructured',
  ],
  [
    'two forks that feed each other, splitting their routes differently, are changed',
    model(
      {
        S: 'startEvent',
        E: 'endEvent',
        G1: 'parallelGateway',
        G2: 'parallelGateway',
        A: 'userTask',
        B: 'userTask',
        C: 'userTask',
      },
      [
        'S -> E',
        'S -> G1',
        'G1 -> G2',
        'G1 -> A',
        'G2 -> G1',
        'G2 -> B',
        'G2 -> C',
      ],
    ),
    model(
      {
        S: 'startEvent',
        E: 'endEvent',
        G1: 'parallelGateway',
        G2: 'parallelGateway',
        A: 'userTask',
        B: 'userTask',
        C: 'userTask',
      },
      [
        'S -> E',
        'S -> G1',
        'G1 -> G2',
        'G1 -> A',
        'G1 -> B',
        'G2 -> G1',
        'G2 -> C',
      ],
    ),
    'changed',
  ],
];

describe('compareModels', () => {
  // Ids that differ between the sides make `synthesized-ids` needed alone.
  // The pass-through gateway and the fork behind it are each explained by the
  // other tolerance as well, so neither is needed alone.
  it('overlapping tolerances are reported as a group beside one needed alone', () => {
    const original = model(
      {
        A: 'userTask',
        X: 'parallelGateway',
        F: 'parallelGateway',
        B: 'userTask',
        C: 'userTask',
      },
      ['A -> X', 'X -> F', 'F -> B', 'F -> C'],
    );
    const rebuild = model({ A: 'userTask', B: 'userTask', C: 'userTask' }, [
      'A -> B',
      'A -> C',
    ]);
    expect(compareModels(original, rebuild).normalizations).toEqual([
      {
        names: ['synthesized-ids'],
        elements: ['p/Flow_0', 'p/Flow_1', 'p/Flow_2', 'p/Flow_3'],
      },
      {
        names: ['uncontrolled-flow'],
        elements: [
          'p/A',
          'p/Flow_A_B',
          'p/Flow_A_C',
          `p/Flow_A_${FORK_OF_A}`,
          `p/Flow_${FORK_OF_A}_B`,
          `p/Flow_${FORK_OF_A}_C`,
          `p/${FORK_OF_A}`,
        ],
      },
      {
        names: ['pass-through-gateways', 'nested-forks'],
        elements: [
          'p/A',
          'p/Flow_A_B',
          'p/Flow_A_C',
          `p/Flow_A_${PASS_THROUGH}`,
          `p/Flow_${PASS_THROUGH}_${INNER}`,
          `p/Flow_${INNER}_B`,
          `p/Flow_${INNER}_C`,
          `p/${PASS_THROUGH}`,
          `p/${INNER}`,
        ],
      },
    ]);
  });

  it.each(reportTable)('%s', (_title, a, b, want) => {
    expect(compareModels(a, b)).toEqual(want);
  });

  it.each(table)('%s', async (_title, a, b, want) => {
    expect(compareModels(await compile(a), await compile(b)).level).toBe(want);
  });

  it.each(builtTable)('%s', (_title, a, b, want) => {
    expect(compareModels(a, b).level).toBe(want);
  });
});

describe('compareDocuments', () => {
  const named = (ir: BpmnProcess, id: string): BpmnProcess => ({ ...ir, id });
  const plain = (id: string) => named(model({ A: 'userTask' }, []), id);
  // `#{a}` and `${a}` differ only in the expression-parse-trees tolerance;
  // a one-step process with another step makes a `changed` pair.
  const script = (id: string, code: string) =>
    named(
      withFields(model({ A: 'userTask' }, []), 'A', {
        kind: 'scriptTask',
        format: 'juel',
        code,
      }),
      id,
    );
  const extra = (id: string) =>
    named(model({ A: 'userTask', B: 'userTask' }, []), id);
  const flowed = (id: string, flow: string) =>
    named(model({ A: 'userTask', B: 'userTask' }, [`${flow}: A -> B`]), id);
  const doc = (...ps: BpmnProcess[]) => ps as unknown as BpmnDocument;

  const parseTrees = (...elements: string[]): ModelReport['normalizations'] => [
    { names: ['expression-parse-trees'], elements },
  ];
  const typed = (
    level: ModelComparison,
    normalizations: ModelReport['normalizations'],
    differences: ModelReport['differences'] = [],
  ): ModelReport => ({ level, normalizations, differences });

  const rows: [string, BpmnDocument, BpmnDocument, ModelReport][] = [
    [
      'two pairs that both match are same',
      doc(plain('p'), plain('q')),
      doc(plain('p'), plain('q')),
      typed('same', []),
    ],
    [
      'a canonical pair beside a same pair makes the document canonical',
      doc(plain('p'), script('q', '#{a}')),
      doc(plain('p'), script('q', '${a}')),
      typed('canonical', parseTrees('q/A')),
    ],
    [
      'processes are paired by id, not by position',
      doc(script('p', '#{a}'), plain('q')),
      doc(plain('q'), script('p', '${a}')),
      typed('canonical', parseTrees('p/A')),
    ],
    [
      'the same tolerance in two pairs is one entry with the sorted union of elements',
      doc(script('q', '#{a}'), script('p', '#{a}')),
      doc(script('q', '${a}'), script('p', '${a}')),
      typed('canonical', parseTrees('p/A', 'q/A')),
    ],
    [
      'entries of different pairs are ordered as one comparison orders them',
      doc(script('p', '#{a}'), flowed('q', 'Flow_0')),
      doc(script('p', '${a}'), flowed('q', 'Flow_x')),
      typed('canonical', [
        { names: ['synthesized-ids'], elements: ['q/Flow_0', 'q/Flow_x'] },
        ...parseTrees('p/A'),
      ]),
    ],
    [
      'a process missing from the rebuild is one difference and level changed',
      doc(plain('p'), plain('q')),
      doc(plain('p')),
      typed(
        'changed',
        [],
        [{ container: 'q', element: 'q', only: 'a', fields: [] }],
      ),
    ],
    [
      'a process only in the rebuild follows the paired differences, in order',
      doc(plain('p')),
      doc(plain('r'), plain('p')),
      typed(
        'changed',
        [],
        [{ container: 'r', element: 'r', only: 'b', fields: [] }],
      ),
    ],
    [
      'a changed pair reports its own differences and no normalizations',
      doc(script('p', '#{a}'), plain('q')),
      doc(script('p', '${a}'), extra('q')),
      typed(
        'changed',
        [],
        [{ container: 'q', element: 'B', only: 'b', fields: [] }],
      ),
    ],
  ];

  it.each(rows)('%s', (_title, a, b, want) => {
    expect(compareDocuments(a, b)).toEqual(want);
  });

  it('merged groups follow the single names, as in one comparison', () => {
    const original = named(
      model(
        {
          A: 'userTask',
          X: 'parallelGateway',
          F: 'parallelGateway',
          B: 'userTask',
          C: 'userTask',
        },
        ['A -> X', 'X -> F', 'F -> B', 'F -> C'],
      ),
      'p',
    );
    const rebuild = named(
      model({ A: 'userTask', B: 'userTask', C: 'userTask' }, [
        'A -> B',
        'A -> C',
      ]),
      'p',
    );
    const { normalizations } = compareDocuments(
      doc(original, script('q', '#{a}')),
      doc(rebuild, script('q', '${a}')),
    );
    expect(normalizations.map((n) => n.names)).toEqual([
      ['synthesized-ids'],
      ['expression-parse-trees'],
      ['uncontrolled-flow'],
      ['pass-through-gateways', 'nested-forks'],
    ]);
  });

  it('a single-process document compares exactly as the process does', () => {
    const pairs: [BpmnProcess, BpmnProcess][] = [
      [script('p', '#{a}'), script('p', '${a}')],
      [plain('p'), extra('p')],
    ];
    for (const [a, b] of pairs)
      expect(compareDocuments(doc(a), doc(b))).toEqual(compareModels(a, b));
  });
});

describe('script conditions', () => {
  const script = (
    format: string,
    code: string,
    resource?: string,
  ): ConditionValue => ({
    kind: 'script',
    format,
    code,
    ...(resource === undefined ? {} : { resource }),
  });

  it.each<[title: string, condition: ConditionValue, key: string]>([
    ['a UEL body keys as written', '${x > 1}', '${x > 1}'],
    [
      'a script keys as its fence with the language lowercased',
      script('Groovy', 'x > 1'),
      '```groovy x > 1```',
    ],
    [
      'a loaded script keys with its path',
      script('JavaScript', '', 'deployment://d.js'),
      '```javascript ``` from deployment://d.js',
    ],
  ])('%s', (_title, condition, key) => {
    expect(conditionKey(condition)).toBe(key);
  });

  // An exclusive split whose route into A carries `first`, beside a UEL route.
  const routed = (
    first: ConditionValue,
    routes = ['G -> A', 'G -> B ? ${y}'],
  ): BpmnProcess => {
    const ir = split(routes);
    return {
      ...ir,
      sequenceFlows: ir.sequenceFlows.map((f) =>
        f.targetRef === 'A' ? { ...f, conditionExpression: first } : f,
      ),
    };
  };
  const groovy = script('groovy', 'x > 1');
  const gateway = 'Gateway_exclusiveGateway_[in:T]_[out:A,B]';
  const routeA = 'A ```groovy x > 1```';
  const routeB = 'B ${"accessors":[],"kind":"varRef","name":"y"}';
  const routeOrder = (a: string[], b: string[]) => ({
    container: 'p',
    element: gateway,
    fields: [{ path: 'routeOrder', a, b }],
  });

  it.each<[title: string, a: BpmnProcess, b: BpmnProcess, want: ModelReport]>([
    [
      'an equal script condition is the same',
      routed(groovy),
      routed(script('groovy', 'x > 1')),
      { level: 'same', normalizations: [], differences: [] },
    ],
    [
      'a language differing in case only is canonical',
      routed(script('Groovy', 'x > 1')),
      routed(groovy),
      { level: 'canonical', normalizations: [], differences: [] },
    ],
    [
      'changed script code is changed in the route order and in the code',
      routed(groovy),
      routed(script('groovy', 'x > 2')),
      {
        level: 'changed',
        normalizations: [],
        differences: [
          routeOrder([routeA, routeB], ['A ```groovy x > 2```', routeB]),
          {
            container: 'p',
            element: `Flow_${gateway}_A`,
            fields: [
              { path: 'conditionExpression.code', a: 'x > 1', b: 'x > 2' },
            ],
          },
        ],
      },
    ],
    [
      'a swapped route order is changed',
      routed(groovy),
      routed(groovy, ['G -> B ? ${y}', 'G -> A']),
      {
        level: 'changed',
        normalizations: [],
        differences: [routeOrder([routeA, routeB], [routeB, routeA])],
      },
    ],
  ])('%s', (_title, a, b, want) => {
    expect(compareModels(a, b)).toEqual(want);
  });
});

// A user task T whose take lines go on its flow to A, compiled.
const takes = (...names: string[]) =>
  compile(`process p {
  user T {${names.map((n) => ` on take(class: "com.acme.${n}")`).join('')} }
  user A
}`);
const [takesAB, takesA, takesBA] = await Promise.all([
  takes('a', 'b'),
  takes('a'),
  takes('b', 'a'),
]);

describe('take listeners through the splicing normalizations', () => {
  const listeners = (names: string[]) =>
    names.map((n) => ({ kind: 'class' as const, className: `com.acme.${n}` }));
  // Sets the take listeners of each flow named `source -> target`.
  const taking = (
    ir: BpmnProcess,
    lists: Record<string, string[]>,
  ): BpmnProcess => ({
    ...ir,
    sequenceFlows: ir.sequenceFlows.map((f) => {
      const names = lists[`${f.sourceRef} -> ${f.targetRef}`];
      return names === undefined
        ? f
        : { ...f, takeListeners: listeners(names) };
    }),
  });
  // The compiled flow `source -> target` routed through a settings-free
  // gateway `M`, with `into` on the flow into it and `out` on the flow out.
  const through = (
    ir: BpmnProcess,
    [source, target]: [string, string],
    into: string[],
    out: string[],
  ): BpmnProcess => ({
    ...ir,
    flowElements: [
      ...ir.flowElements,
      { kind: 'exclusiveGateway', id: 'M' } as FlowElement,
    ],
    sequenceFlows: ir.sequenceFlows.flatMap((f) =>
      f.sourceRef === source && f.targetRef === target
        ? [
            { id: 'Flow_in', sourceRef: source, targetRef: 'M' },
            { id: 'Flow_out', sourceRef: 'M', targetRef: target },
          ].map((g, i) => {
            const names = i === 0 ? into : out;
            return names.length === 0
              ? g
              : { ...g, takeListeners: listeners(names) };
          })
        : [f],
    ),
  });
  const TA: [string, string] = ['T', 'A'];

  // A and B meet at the merge J in front of C, or meet at C directly.
  const meeting = (lists: Record<string, string[]>, join: boolean) =>
    taking(
      model(
        {
          A: 'userTask',
          B: 'userTask',
          C: 'userTask',
          ...(join ? { J: 'exclusiveGateway' } : {}),
        },
        join ? ['A -> J', 'B -> J', 'J -> C'] : ['A -> C', 'B -> C'],
      ),
      lists,
    );
  // T forks to B and C through `kind`, or leaves to both itself.
  const forking = (
    lists: Record<string, string[]>,
    kind?: 'parallelGateway' | 'inclusiveGateway',
  ) =>
    taking(
      kind === undefined
        ? model({ T: 'userTask', B: 'userTask', C: 'userTask' }, [
            'T -> B',
            'T -> C',
          ])
        : model({ T: 'userTask', F: kind, B: 'userTask', C: 'userTask' }, [
            'T -> F',
            'F -> B',
            'F -> C',
          ]),
      lists,
    );

  const PASS = [['synthesized-ids'], ['pass-through-gateways']];
  const MERGE = [['uncontrolled-flow']];
  it.each<
    [
      title: string,
      a: BpmnProcess,
      b: BpmnProcess,
      level: ModelComparison,
      names: string[][],
    ]
  >([
    [
      "a pass-through gateway's in-flow listeners stay on the spliced flow",
      through(takesAB, TA, ['a', 'b'], []),
      takesAB,
      'same',
      PASS,
    ],
    [
      "a pass-through gateway's out-flow listeners move onto the spliced flow",
      through(takesAB, TA, [], ['a', 'b']),
      takesAB,
      'same',
      PASS,
    ],
    [
      'listeners on both flows of a pass-through gateway run in path order',
      through(takesAB, TA, ['a'], ['b']),
      takesAB,
      'same',
      PASS,
    ],
    [
      'listeners of a pass-through gateway in the other order are changed',
      through(takesAB, TA, ['a'], ['b']),
      takesBA,
      'changed',
      [],
    ],
    [
      "a rebuild losing a pass-through gateway's out-flow listener is changed",
      through(takesAB, TA, ['a'], ['b']),
      takesA,
      'changed',
      [],
    ],
    [
      "an implicit merge keeps an in-flow's listener",
      meeting({ 'A -> C': ['a'] }, false),
      meeting({ 'A -> J': ['a'] }, true),
      'same',
      MERGE,
    ],
    [
      "an implicit merge runs its out-flow's listeners after each in-flow's",
      meeting({ 'A -> C': ['a', 'x'], 'B -> C': ['x'] }, false),
      meeting({ 'A -> J': ['a'], 'J -> C': ['x'] }, true),
      'same',
      MERGE,
    ],
    [
      "a rebuild losing an implicit merge's out-flow listener is changed",
      meeting({ 'J -> C': ['x'] }, true),
      meeting({}, false),
      'changed',
      [],
    ],
    [
      "an implicit split keeps its out-flows' listeners",
      forking({ 'F -> B': ['b'] }, 'parallelGateway'),
      forking({ 'T -> B': ['b'] }),
      'same',
      [['synthesized-ids'], ['uncontrolled-flow']],
    ],
    [
      "a rebuild losing an implicit split's out-flow listener is changed",
      forking({ 'F -> B': ['b'] }, 'parallelGateway'),
      forking({}),
      'changed',
      [],
    ],
    // Inlined, the fork's in-flow would run once per branch.
    [
      'a parallel split with an in-flow listener is not inlined',
      forking({ 'T -> F': ['x'] }, 'parallelGateway'),
      forking({}),
      'changed',
      [],
    ],
    [
      'an inclusive split with an in-flow listener is not inlined',
      forking({ 'T -> F': ['x'] }, 'inclusiveGateway'),
      forking({}),
      'changed',
      [],
    ],
    [
      "a nested fork's out-flow listeners stay on the merged fork's flows",
      taking(innerFork(), { 'G -> B': ['b'] }),
      taking(flatFork(), { 'F -> B': ['b'] }),
      'same',
      [['synthesized-ids'], ['nested-forks']],
    ],
    [
      "a rebuild losing a nested fork's out-flow listener is changed",
      taking(innerFork(), { 'G -> B': ['b'] }),
      flatFork(),
      'changed',
      [],
    ],
    // Merged, the connecting flow's listeners would run once, not per branch.
    [
      'a nested fork whose connecting flow has a listener is not merged',
      taking(innerFork(), { 'F -> G': ['x'] }),
      flatFork(),
      'changed',
      [],
    ],
    [
      'a minted end reached through a flow with a listener stays',
      stops(),
      taking(stops('EndEvent_p'), { 'T -> EndEvent_p': ['x'] }),
      'changed',
      [],
    ],
  ])('%s', (_title, a, b, level, names) => {
    const report = compareModels(a, b);
    expect({
      level: report.level,
      names: report.normalizations.map((n) => n.names),
    }).toEqual({ level, names });
  });
});

describe('spellings Operaton reads identically', () => {
  const flow = (condition: ConditionValue): BpmnProcess => {
    const ir = model({ A: 'userTask', B: 'userTask' }, ['A -> B']);
    return {
      ...ir,
      sequenceFlows: ir.sequenceFlows.map((f) => ({
        ...f,
        conditionExpression: condition,
      })),
    };
  };
  const onElement = (
    kind: string,
    extra: Record<string, unknown>,
  ): BpmnProcess => ({
    ...model({}, []),
    flowElements: [{ kind, id: 'A', ...extra } as unknown as FlowElement],
  });
  const conditional = (condition: ConditionValue): BpmnProcess =>
    onElement('intermediateCatchEvent', {
      eventDefinition: { kind: 'conditional', condition },
    });
  const completion = (completionCondition: string): BpmnProcess =>
    onElement('userTask', { loop: { collection: 'xs', completionCondition } });
  const cardinality = (value: string): BpmnProcess =>
    onElement('userTask', { loop: { cardinality: value } });
  const scriptTask = (code: string): BpmnProcess =>
    onElement('scriptTask', { format: 'groovy', code });
  const documented = (documentation?: string): BpmnProcess => ({
    ...onElement('userTask', {
      ...(documentation === undefined ? {} : { documentation }),
    }),
    ...(documentation === undefined ? {} : { documentation }),
  });
  const groovy = (code: string): ConditionValue => ({
    kind: 'script',
    format: 'groovy',
    code,
  });
  const NBSP = ' ';

  // How a compared text reads after canonicalization: its JUEL parse tree.
  const tree = (node: object) => '$' + JSON.stringify(node);
  const x = tree({ accessors: [], kind: 'varRef', name: 'x' });
  const int = (value: string) => tree({ kind: 'int', value });

  const same = (names: string[][]) => ({ level: 'canonical', names });
  const parsed = [['expression-parse-trees']];

  it.each<
    [
      title: string,
      a: BpmnProcess,
      b: BpmnProcess,
      want: { level: string; names: string[][] },
      changes: [path: string, a: unknown, b: unknown][],
    ]
  >([
    [
      'a flow condition with surrounding newlines equals the bare one',
      flow('\n  ${x == 1}\n'),
      flow('${x == 1}'),
      same(parsed),
      [],
    ],
    [
      'a raw flow condition with a trailing space equals the bare one',
      flow('#{not weatherOk} '),
      flow('#{not weatherOk}'),
      same(parsed),
      [],
    ],
    [
      'a no-break space around a flow condition is kept',
      flow(`\${x}${NBSP}`),
      flow('${x}'),
      { level: 'changed', names: [] },
      [['conditionExpression', `\${x}${NBSP}`, x]],
    ],
    [
      'a bare number is not a template',
      flow('111'),
      flow('${111}'),
      { level: 'changed', names: [] },
      [['conditionExpression', '111', int('111')]],
    ],
    [
      'a conditional event condition is trimmed',
      conditional(' ${ready} '),
      conditional('${ready}'),
      same(parsed),
      [],
    ],
    [
      'a script condition is trimmed',
      flow(groovy('\n  x > 1\n')),
      flow(groovy('x > 1')),
      same(parsed),
      [],
    ],
    [
      'script task code is not trimmed',
      scriptTask('\nx = 1\n'),
      scriptTask('x = 1'),
      { level: 'changed', names: [] },
      [['code', '\nx = 1\n', 'x = 1']],
    ],
    [
      'a completion condition is not trimmed',
      completion(' ${done}'),
      completion('${done}'),
      { level: 'changed', names: [] },
      [
        [
          'loop.completionCondition',
          ' ${done}',
          tree({ accessors: [], kind: 'varRef', name: 'done' }),
        ],
      ],
    ],
    [
      'an integer cardinality equals the template of that integer',
      cardinality('4'),
      cardinality('${4}'),
      same(parsed),
      [],
    ],
    [
      'a negative integer cardinality equals its template',
      cardinality('-4'),
      cardinality('${-4}'),
      same(parsed),
      [],
    ],
    [
      'a cardinality with a leading space is refused by the engine and stays different',
      cardinality(' 4'),
      cardinality('${4}'),
      { level: 'changed', names: [] },
      [['loop.cardinality', ' 4', int('4')]],
    ],
    [
      'a cardinality template with a leading space is not trimmed',
      cardinality(' ${4}'),
      cardinality('${4}'),
      { level: 'changed', names: [] },
      [['loop.cardinality', ' ${4}', int('4')]],
    ],
    [
      'a collection with a trailing space is not trimmed',
      onElement('userTask', { loop: { collection: '${xs} ' } }),
      onElement('userTask', { loop: { collection: '${xs}' } }),
      { level: 'changed', names: [] },
      [
        [
          'loop.collection',
          '${xs} ',
          tree({ accessors: [], kind: 'varRef', name: 'xs' }),
        ],
      ],
    ],
    [
      'a cardinality beyond the int range stays different',
      cardinality('2147483648'),
      cardinality('${2147483648}'),
      { level: 'changed', names: [] },
      [['loop.cardinality', '2147483648', int('2147483648')]],
    ],
    [
      'documentation with surrounding whitespace equals the trimmed text',
      documented('\n  why\n'),
      documented('why'),
      same([]),
      [],
    ],
    [
      'whitespace-only documentation equals the empty text',
      documented('\n'),
      documented(''),
      same([]),
      [],
    ],
    [
      'whitespace-only documentation differs from none',
      documented('\n'),
      documented(),
      { level: 'changed', names: [] },
      [
        ['documentation', '', undefined],
        ['documentation', '', undefined],
      ],
    ],
  ])('%s', (_title, a, b, want, changes) => {
    const report = compareModels(a, b);
    expect({
      level: report.level,
      names: report.normalizations.map((n) => n.names),
      changes: report.differences.flatMap((d) =>
        d.fields.map((f) => [f.path, f.a, f.b]),
      ),
    }).toEqual({ ...want, changes });
  });

  it.each<[title: string, condition: string, kept: boolean]>([
    ['${true} is no condition', '${true}', false],
    ['#{ true } is no condition', '#{ true }', false],
    ['a parenthesised true is no condition', '${(true)}', false],
    ["the string 'true' is a condition", "${'true'}", true],
    ['false is a condition', '${false}', true],
  ])('%s', (_title, condition, kept) => {
    const routes = (kind: string, c?: string): BpmnProcess =>
      model({ T: 'userTask', G: kind, A: 'userTask', B: 'userTask' }, [
        'T -> G',
        `G -> A${c === undefined ? '' : ` ? ${c}`}`,
        'G -> B ? ${y}',
      ]);
    const step = (c?: string): BpmnProcess =>
      model({ A: 'userTask', B: 'userTask' }, [
        `A -> B${c === undefined ? '' : ` ? ${c}`}`,
      ]);
    const levels = [
      compareModels(
        routes('exclusiveGateway', condition),
        routes('exclusiveGateway'),
      ),
      compareModels(
        routes('inclusiveGateway', condition),
        routes('inclusiveGateway'),
      ),
      compareModels(step(condition), step()),
    ].map((r) => r.level);
    expect(levels).toEqual(
      kept ? Array(3).fill('changed') : Array(3).fill('canonical'),
    );
  });
});

describe('a compiled guard compares with the original it prints from', () => {
  it.each([
    {
      title: 'a loop exit whose default is a conditioned guard',
      names: ['synthesized-ids', 'pass-through-gateways', 'element-order'],
      source: `process p {
  var retry: any
  do {
    step A
  } while (retry)
  if (!retry) {
  } else fail
}`,
      original: model(
        {
          StartEvent_p: 'startEvent',
          A: 'task',
          G: 'exclusiveGateway',
          EndEvent_p: 'endEvent',
        },
        [
          'StartEvent_p -> A',
          'A -> G',
          'G -> A ? ${retry}',
          'G -> EndEvent_p ? ${!retry}',
        ],
      ),
    },
    {
      title: 'a step whose only route is conditioned',
      names: [
        'synthesized-ids',
        'pass-through-gateways',
        'element-order',
        'uncontrolled-flow',
      ],
      source: `process p {
  var ok: any
  step A
  if (ok) {
  } else fail
  step B
}`,
      original: model(
        {
          StartEvent_p: 'startEvent',
          A: 'task',
          B: 'task',
          EndEvent_p: 'endEvent',
        },
        ['StartEvent_p -> A', 'A -> B ? ${ok}', 'B -> EndEvent_p'],
      ),
    },
  ])('$title', async ({ source, original, names }) => {
    const report = compareModels(await compile(source), {
      ...original,
      historyTimeToLive: HISTORY_TIME_TO_LIVE,
    });
    expect({
      level: report.level,
      names: report.normalizations.flatMap((n) => n.names),
      differences: report.differences,
    }).toEqual({ level: 'same', names, differences: [] });
  });
});

describe('an original with a branch nothing can activate', () => {
  const original = {
    ...model(
      {
        StartEvent_p: 'startEvent',
        G: 'exclusiveGateway',
        B: 'task',
        C: 'task',
        EndEvent_p: 'endEvent',
      },
      [
        'StartEvent_p -> G',
        'G -> B',
        'G -> C ? ${c}',
        'B -> EndEvent_p',
        'C -> EndEvent_p',
      ],
    ),
    historyTimeToLive: HISTORY_TIME_TO_LIVE,
  };

  // Revert: removing the `unreachable` step from `normalizeContainer`
  // leaves step `C` as an element only the original has.
  it('compares with its rebuild once the dead step is left out, naming unreachable', async () => {
    const report = compareModels(
      await compile('process p {\n  step B\n}'),
      original,
    );
    expect({
      level: report.level,
      names: report.normalizations.flatMap((n) => n.names),
      differences: report.differences,
    }).toEqual({
      level: 'same',
      names: [
        'synthesized-ids',
        'pass-through-gateways',
        'unconditioned-last-route',
        'unreachable',
      ],
      differences: [],
    });
  });
});

describe('an original with a flow that nothing takes into a gateway that waits for it', () => {
  const rebuilt = model({ S: 'startEvent', A: 'userTask', E: 'endEvent' }, [
    'S -> A',
    'A -> E',
  ]);

  // Revert: dropping the join check in `withoutShadowedRoutes` or
  // `withoutUnreachable` lets a rebuild without the flow compare equal, though
  // the original's join waits for it forever.
  // Revert for the two rows after them: dropping the fork or the
  // non-interrupting-boundary test in `hasOneToken` lets the inclusive join
  // read as an exclusive merge, and the route that keeps it waiting then goes.
  const keepsJoinWaiting = (
    source: Record<string, string>,
    flows: string[],
  ) => ({
    original: model(
      {
        G: 'exclusiveGateway',
        E2: 'endEvent',
        J: 'inclusiveGateway',
        T: 'userTask',
        E: 'endEvent',
        ...source,
      },
      [...flows, 'X -> G', 'G -> E2', 'G -> J ? ${c}', 'J -> T', 'T -> E'],
    ),
    other: model(
      {
        E2: 'endEvent',
        J: 'inclusiveGateway',
        T: 'userTask',
        E: 'endEvent',
        ...source,
      },
      [...flows, 'X -> E2', 'J -> T', 'T -> E'],
    ),
  });

  it.each([
    {
      title:
        'a route behind an unconditioned one that keeps an inclusive join waiting beside an inclusive fork',
      ...keepsJoinWaiting(
        {
          S: 'startEvent',
          F: 'inclusiveGateway',
          A: 'userTask',
          X: 'userTask',
        },
        ['S -> F', 'F -> A', 'F -> X', 'A -> J'],
      ),
    },
    {
      title:
        'a route behind an unconditioned one that keeps an inclusive join waiting beside a non-interrupting boundary',
      ...(() => {
        const pair = keepsJoinWaiting(
          { S: 'startEvent', A: 'userTask', X: 'boundaryEvent' },
          ['S -> A', 'A -> J'],
        );
        const timer = (ir: BpmnProcess): BpmnProcess => ({
          ...ir,
          flowElements: ir.flowElements.map((fe) =>
            fe.id === 'X'
              ? ({
                  kind: 'boundaryEvent',
                  id: 'X',
                  attachedToRef: 'A',
                  cancelActivity: false,
                  eventDefinition: {
                    kind: 'timer',
                    timerKind: 'duration',
                    expression: 'PT1H',
                  },
                } as FlowElement)
              : fe,
          ),
        });
        return { original: timer(pair.original), other: timer(pair.other) };
      })(),
    },
    {
      title: 'a step no flow reaches that flows into a parallel join',
      original: model(
        {
          S: 'startEvent',
          A: 'userTask',
          D: 'userTask',
          J: 'parallelGateway',
          E: 'endEvent',
        },
        ['S -> A', 'A -> J', 'D -> J', 'J -> E'],
      ),
      other: rebuilt,
    },
    {
      title: 'a route behind an unconditioned one into a parallel join',
      original: model(
        {
          S: 'startEvent',
          G: 'exclusiveGateway',
          A: 'userTask',
          J: 'parallelGateway',
          E: 'endEvent',
        },
        ['S -> G', 'G -> A', 'G -> J ? ${x}', 'A -> J', 'J -> E'],
      ),
      other: rebuilt,
    },
    {
      title:
        'a route behind an unconditioned one that keeps an inclusive join waiting',
      original: model(
        {
          S: 'startEvent',
          F: 'parallelGateway',
          A: 'userTask',
          X: 'userTask',
          G: 'exclusiveGateway',
          E2: 'endEvent',
          J: 'inclusiveGateway',
          T: 'userTask',
          E: 'endEvent',
        },
        [
          'S -> F',
          'F -> A',
          'F -> X',
          'A -> J',
          'X -> G',
          'G -> E2',
          'G -> J ? ${c}',
          'J -> T',
          'T -> E',
        ],
      ),
      other: model(
        {
          S: 'startEvent',
          F: 'parallelGateway',
          A: 'userTask',
          X: 'userTask',
          E2: 'endEvent',
          J: 'inclusiveGateway',
          T: 'userTask',
          E: 'endEvent',
        },
        ['S -> F', 'F -> A', 'F -> X', 'A -> J', 'X -> E2', 'J -> T', 'T -> E'],
      ),
    },
  ])(
    '$title does not compare equal to a rebuild without it',
    ({ original, other }) => {
      expect(compareModels(other, original).level).toBe('changed');
    },
  );
});

describe('an original that joins exclusive routes with an inclusive gateway', () => {
  const xml = (join: string, extra = '') =>
    bpmnDoc(
      [
        '    <bpmn:startEvent id="S" />',
        '    <bpmn:exclusiveGateway id="G" default="F2" />',
        '    <bpmn:userTask id="A" />',
        '    <bpmn:userTask id="B" />',
        `    <bpmn:${join} id="J" />`,
        '    <bpmn:endEvent id="E" />',
        '    <bpmn:sequenceFlow id="F0" sourceRef="S" targetRef="G" />',
        '    <bpmn:sequenceFlow id="F1" sourceRef="G" targetRef="A"><bpmn:conditionExpression>${x}</bpmn:conditionExpression></bpmn:sequenceFlow>',
        '    <bpmn:sequenceFlow id="F2" sourceRef="G" targetRef="B" />',
        '    <bpmn:sequenceFlow id="F3" sourceRef="A" targetRef="J" />',
        '    <bpmn:sequenceFlow id="F4" sourceRef="B" targetRef="J" />',
        '    <bpmn:sequenceFlow id="F5" sourceRef="J" targetRef="E" />',
        extra,
      ].join('\n'),
    );
  const rebuild = async (source: string) => {
    const { processes } = await xmlToIr(source);
    const printed = irToDsl(processes).source;
    expect(await validationErrors(printed)).toEqual([]);
    return { processes, rebuilt: astToIr(await parseToAst(printed)) };
  };

  // Revert: dropping the rewrite in `withSingleTokenJoinsExclusive` leaves the
  // inclusive gateway against the printed exclusive merge, so the level is
  // `changed` and the list empty.
  it('compares with its rebuild, and reports the tolerance it needed', async () => {
    const { processes, rebuilt } = await rebuild(xml('inclusiveGateway'));
    const report = compareDocuments(processes, rebuilt);
    expect([report.level, report.normalizations.at(-1)]).toEqual([
      'same',
      {
        names: ['single-token-inclusive-join'],
        elements: [
          'p/Flow_A_E',
          'p/Flow_A_Gateway_inclusiveGateway_[in:A,B]_[out:E]',
          'p/Flow_B_E',
          'p/Flow_B_Gateway_inclusiveGateway_[in:A,B]_[out:E]',
          'p/Flow_Gateway_inclusiveGateway_[in:A,B]_[out:E]_E',
          'p/Gateway_inclusiveGateway_[in:A,B]_[out:E]',
        ],
      },
    ]);
  });

  // Revert: dropping the fork test in `hasOneToken`.
  it('stays different when a fork elsewhere in the process could hold a second token', async () => {
    const forked = [
      '    <bpmn:parallelGateway id="P" />',
      '    <bpmn:userTask id="C1" />',
      '    <bpmn:userTask id="C2" />',
      '    <bpmn:sequenceFlow id="P1" sourceRef="P" targetRef="C1" />',
      '    <bpmn:sequenceFlow id="P2" sourceRef="P" targetRef="C2" />',
    ].join('\n');
    const { processes, rebuilt } = await rebuild(
      xml('inclusiveGateway', forked),
    );
    const report = compareDocuments(processes, rebuilt);
    expect([report.level, report.normalizations]).toEqual(['changed', []]);
  });
});

describe('an original with a boundary on an event sub-process', () => {
  const build = (handlerId: string, boundaryId: string): BpmnProcess => ({
    id: 'p',
    isExecutable: true,
    flowElements: [
      {
        kind: 'subProcess',
        id: handlerId,
        triggeredByEvent: true,
        flowElements: [
          {
            kind: 'startEvent',
            id: 'HS',
            eventDefinition: { kind: 'error', errorCode: 'A' },
          },
        ],
        sequenceFlows: [],
      },
      {
        kind: 'boundaryEvent',
        id: boundaryId,
        attachedToRef: handlerId,
        eventDefinition: {
          kind: 'timer',
          timerKind: 'duration',
          expression: 'PT2H',
        },
      },
      { kind: 'endEvent', id: 'E' },
    ] as FlowElement[],
    sequenceFlows: [{ id: 'f1', sourceRef: boundaryId, targetRef: 'E' }],
  });

  // Revert: dropping `attachedToRef: hostKey(...)` in `normalizeContainer`
  // leaves the boundary pointing at the handler's old id.
  it('compares with a rebuild that renames the handler', () => {
    const report = compareModels(
      build('EventSubProcess_1', 'Boundary_1'),
      build('ErrorHandler', 'Boundary_x'),
    );
    expect([report.level, report.normalizations.map((n) => n.names)]).toEqual([
      'same',
      [['synthesized-ids']],
    ]);
  });
});
