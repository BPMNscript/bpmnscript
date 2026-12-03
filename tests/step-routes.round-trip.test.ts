// A step that leaves through conditioned flows prints them as routes on the
// step itself (`then { }`): the engine takes every flow whose condition holds
// and the default only when none does, which is what the rebuilt step does with
// no gateway behind it, whatever the step's class decides. Routes that meet
// again at an inclusive gateway have no spelling and keep the gateway print, as
// does a repeated step with a default.

import { describe, expect, it } from 'vitest';

import { astToIr, irToDsl, irToXml, xmlToIr } from '@bpmn-script/transform';

import { bpmnDoc } from './helpers/bpmn-doc.js';
import { compareDocuments } from './helpers/model-equivalence.js';
import { parseToAst, roundTrip, validationErrors } from './helpers/pipeline.js';
import type { BpmnProcess } from '@bpmn-script/transform';

type Route = [id: string, to: string, condition?: string];

const route = ([id, to, condition]: Route): string =>
  condition === undefined
    ? `    <bpmn:sequenceFlow id="${id}" sourceRef="Check" targetRef="${to}" />`
    : `    <bpmn:sequenceFlow id="${id}" sourceRef="Check" targetRef="${to}">` +
      `<bpmn:conditionExpression>${condition}</bpmn:conditionExpression></bpmn:sequenceFlow>`;

interface StepOptions {
  /** What each route runs into: the end event, a task, or a merge gateway of this kind. */
  meet?:
    | 'end'
    | 'task'
    | 'exclusiveGateway'
    | 'inclusiveGateway'
    | 'parallelGateway';
  defaultId?: string;
  /** The attributes of the step element. */
  host?: string;
  /** Runs the step once per item of a collection. */
  repeated?: boolean;
}

/** A service task `Check` leaving through `routes`, each into a user task of its own. */
const step = (
  routes: Route[],
  {
    meet = 'end',
    defaultId,
    host = 'operaton:expression="${run}"',
    repeated = false,
  }: StepOptions = {},
): string => {
  const targets = [...new Set(routes.map(([, to]) => to))];
  const into = meet === 'end' ? 'E' : meet === 'task' ? 'After' : 'M';
  const merged = meet.endsWith('Gateway');
  return bpmnDoc(
    [
      '    <bpmn:startEvent id="S" />',
      `    <bpmn:serviceTask id="Check" ${host}${
        defaultId === undefined ? '' : ` default="${defaultId}"`
      }>`,
      ...(repeated
        ? [
            '      <bpmn:multiInstanceLoopCharacteristics operaton:collection="items" operaton:elementVariable="item" />',
          ]
        : []),
      '    </bpmn:serviceTask>',
      ...targets.map((to) => `    <bpmn:userTask id="${to}" />`),
      ...(meet === 'task' || merged
        ? ['    <bpmn:userTask id="After" />']
        : []),
      ...(merged ? [`    <bpmn:${meet} id="M" />`] : []),
      '    <bpmn:endEvent id="E" />',
      '    <bpmn:sequenceFlow id="F0" sourceRef="S" targetRef="Check" />',
      ...routes.map(route),
      ...targets.map(
        (to, i) =>
          `    <bpmn:sequenceFlow id="J${i}" sourceRef="${to}" targetRef="${into}" />`,
      ),
      ...(merged
        ? ['    <bpmn:sequenceFlow id="JM" sourceRef="M" targetRef="After" />']
        : []),
      ...(meet === 'end'
        ? []
        : [
            '    <bpmn:sequenceFlow id="JE" sourceRef="After" targetRef="E" />',
          ]),
    ].join('\n'),
  );
};

const DISJOINT: Route[] = [
  ['R1', 'Small', '${amount &lt; 100}'],
  ['R2', 'Large', '${amount &gt;= 100}'],
];

async function print(xml: string) {
  const { processes, warnings } = await xmlToIr(xml);
  const printed = irToDsl(processes);
  const rebuilt = astToIr(await parseToAst(printed.source));
  return {
    processes,
    importWarnings: warnings,
    printWarnings: printed.warnings,
    source: printed.source,
    errors: await validationErrors(printed.source),
    rebuilt,
    compiled: await irToXml(rebuilt),
  };
}

const branch = (head: string, ...body: string[]): string[] => [
  `    ${head}{`,
  ...body.map((l) => `      ${l}`),
  '    }',
];

describe('a step with conditioned flows prints them as routes on the step', () => {
  // Red when a step with conditioned flows prints behind a gateway again: the
  // source then holds an `if` or `parallel` block, and the rebuild a gateway.
  it.each<
    [
      title: string,
      xml: string,
      vars: string[],
      host: string,
      routes: string[],
      tail: string[],
      level?: 'same' | 'canonical',
    ]
  >([
    [
      'two complementary comparisons that end at one end event',
      step(DISJOINT),
      ['amount'],
      'expression: "${run}"',
      [
        ...branch('if (amount < 100) ', 'user Small'),
        ...branch('if (amount >= 100) ', 'user Large'),
      ],
      ['  end E'],
    ],
    [
      'distinct string literals that run on into a common task',
      step(
        [
          ['R1', 'Small', '${kind == "a"}'],
          ['R2', 'Large', '${kind == "b"}'],
        ],
        { meet: 'task' },
      ),
      ['kind'],
      'expression: "${run}"',
      [
        ...branch('if (kind == "a") ', 'user Small'),
        ...branch('if (kind == "b") ', 'user Large'),
      ],
      ['  user After', '  end E'],
    ],
    [
      'two conditions that can hold together, with no default',
      step([
        ['R1', 'Small', '${amount > 1}'],
        ['R2', 'Large', '${amount > 2}'],
      ]),
      ['amount'],
      'expression: "${run}"',
      [
        ...branch('if (amount > 1) ', 'user Small'),
        ...branch('if (amount > 2) ', 'user Large'),
      ],
      ['  end E'],
    ],
    [
      'conditions on different variables',
      step([
        ['R1', 'Small', '${a == 1}'],
        ['R2', 'Large', '${b == 2}'],
      ]),
      ['a', 'b'],
      'expression: "${run}"',
      [
        ...branch('if (a == 1) ', 'user Small'),
        ...branch('if (b == 2) ', 'user Large'),
      ],
      ['  end E'],
    ],
    [
      'a flow with no condition beside a conditioned one',
      step([
        ['R1', 'Small', '${a == 1}'],
        ['R2', 'Large'],
      ]),
      ['a'],
      'expression: "${run}"',
      [...branch('if (a == 1) ', 'user Small'), ...branch('', 'user Large')],
      ['  end E'],
    ],
    [
      'two conditions and a default that is listed between them',
      step(
        [
          ['R1', 'Small', '${amount &lt; 100}'],
          ['R3', 'Other'],
          ['R2', 'Large', '${amount &gt; 500}'],
        ],
        { defaultId: 'R3' },
      ),
      ['amount'],
      'expression: "${run}"',
      [
        ...branch('if (amount < 100) ', 'user Small'),
        ...branch('if (amount > 500) ', 'user Large'),
        ...branch('else ', 'user Other'),
      ],
      ['  end E'],
    ],
    [
      'a flow with no condition beside a conditioned one and a default',
      step(
        [
          ['R1', 'Small', '${a == 1}'],
          ['R2', 'Large'],
          ['R3', 'Other'],
        ],
        { defaultId: 'R3' },
      ),
      ['a'],
      'expression: "${run}"',
      [
        ...branch('if (a == 1) ', 'user Small'),
        ...branch('if (true) ', 'user Large'),
        ...branch('else ', 'user Other'),
      ],
      ['  end E'],
      // The rebuilt flow carries the condition `${true}` the original lacks.
      'canonical',
    ],
    [
      'a class host with one condition and a default',
      step(
        [
          ['R1', 'Small', '${big}'],
          ['R2', 'Other'],
        ],
        { defaultId: 'R2', host: 'operaton:class="org.example.Check"' },
      ),
      ['big'],
      'class: "org.example.Check"',
      [...branch('if (big) ', 'user Small'), ...branch('else ', 'user Other')],
      ['  end E'],
    ],
    [
      'a delegate host with two overlapping conditions and no default',
      step(
        [
          ['R1', 'Small', '${amount > 1}'],
          ['R2', 'Large', '${amount > 2}'],
        ],
        { host: 'operaton:delegateExpression="${delegate}"' },
      ),
      ['amount'],
      'delegate: "${delegate}"',
      [
        ...branch('if (amount > 1) ', 'user Small'),
        ...branch('if (amount > 2) ', 'user Large'),
      ],
      ['  end E'],
    ],
    [
      'a delegate expression host with a condition and a default',
      step(
        [
          ['R1', 'Small', '${big}'],
          ['R2', 'Other'],
        ],
        {
          defaultId: 'R2',
          host: 'operaton:delegateExpression="${delegate}"',
        },
      ),
      ['big'],
      'delegate: "${delegate}"',
      [...branch('if (big) ', 'user Small'), ...branch('else ', 'user Other')],
      ['  end E'],
    ],
    [
      'routes that meet at an exclusive merge before the next task',
      step(
        [
          ['R1', 'Small', '${big}'],
          ['R2', 'Other'],
        ],
        { defaultId: 'R2', meet: 'exclusiveGateway' },
      ),
      ['big'],
      'expression: "${run}"',
      [...branch('if (big) ', 'user Small'), ...branch('else ', 'user Other')],
      ['  user After', '  end E'],
    ],
  ])(
    '%s, validates, compiles with no gateway and compares with no differences',
    async (_title, xml, vars, host, routes, tail, level = 'same') => {
      const run = await print(xml);
      const report = compareDocuments(run.processes, run.rebuilt);

      expect({
        importWarnings: run.importWarnings,
        printWarnings: run.printWarnings,
        errors: run.errors,
        source: run.source,
        gateways: run.rebuilt[0]!.flowElements.filter((fe) =>
          fe.kind.endsWith('Gateway'),
        ),
        comparison: { level: report.level, differences: report.differences },
      }).toEqual({
        importWarnings: [],
        printWarnings: [],
        errors: [],
        source: [
          'process p {',
          ...vars.map((v) => `  var ${v}: any`),
          '  start S',
          `  service Check(${host}) then {`,
          ...routes,
          '  }',
          ...tail,
          '}',
          '',
        ].join('\n'),
        gateways: [],
        comparison: { level, differences: [] },
      });
    },
  );

  // Red when a route's take listener is dropped, or when routes whose chains
  // all end print a `stop` after the block or a jump for a chain.
  it.each<[title: string, body: string[], source: string[]]>([
    [
      'a take listener on a route opens the head of its branch',
      [
        '    <bpmn:startEvent id="S" />',
        '    <bpmn:serviceTask id="Check" operaton:expression="${run}" />',
        '    <bpmn:userTask id="Next" />',
        '    <bpmn:endEvent id="E" />',
        '    <bpmn:sequenceFlow id="F0" sourceRef="S" targetRef="Check" />',
        '    <bpmn:sequenceFlow id="F1" sourceRef="Check" targetRef="Next"><bpmn:extensionElements><operaton:executionListener class="a.Take" event="take" /></bpmn:extensionElements><bpmn:conditionExpression>${ready}</bpmn:conditionExpression></bpmn:sequenceFlow>',
        '    <bpmn:sequenceFlow id="F2" sourceRef="Check" targetRef="E" />',
        '    <bpmn:sequenceFlow id="F3" sourceRef="Next" targetRef="E" />',
      ],
      [
        '  service Check(expression: "${run}") then {',
        '    if (ready) {',
        '      on take(class: "a.Take")',
        '      user Next',
        '    }',
        '    {',
        '    }',
        '  }',
        '  end E',
      ],
    ],
    [
      'routes whose chains all end print each chain in its branch and nothing after the block',
      [
        '    <bpmn:startEvent id="S" />',
        '    <bpmn:serviceTask id="Check" operaton:expression="${run}" />',
        '    <bpmn:userTask id="A" />',
        '    <bpmn:userTask id="B" />',
        '    <bpmn:sequenceFlow id="F0" sourceRef="S" targetRef="Check" />',
        '    <bpmn:sequenceFlow id="F1" sourceRef="Check" targetRef="A"><bpmn:conditionExpression>${a}</bpmn:conditionExpression></bpmn:sequenceFlow>',
        '    <bpmn:sequenceFlow id="F2" sourceRef="Check" targetRef="B"><bpmn:conditionExpression>${b}</bpmn:conditionExpression></bpmn:sequenceFlow>',
      ],
      [
        '  service Check(expression: "${run}") then {',
        '    if (a) {',
        '      user A',
        '      stop',
        '    }',
        '    if (b) {',
        '      user B',
        '      stop',
        '    }',
        '  }',
      ],
    ],
    [
      'a script task, a call and a sub-process carry their routes after their own block',
      [
        '    <bpmn:startEvent id="S" />',
        '    <bpmn:scriptTask id="Calc" scriptFormat="groovy"><bpmn:script>x = 1</bpmn:script></bpmn:scriptTask>',
        '    <bpmn:callActivity id="Call" calledElement="other"><bpmn:extensionElements><operaton:in source="x" target="y" /></bpmn:extensionElements></bpmn:callActivity>',
        '    <bpmn:subProcess id="Sub"><bpmn:startEvent id="SubS" /><bpmn:endEvent id="SubE" />',
        '      <bpmn:sequenceFlow id="SF" sourceRef="SubS" targetRef="SubE" /></bpmn:subProcess>',
        '    <bpmn:userTask id="Next" />',
        '    <bpmn:endEvent id="E" />',
        '    <bpmn:sequenceFlow id="F0" sourceRef="S" targetRef="Calc" />',
        '    <bpmn:sequenceFlow id="F1" sourceRef="Calc" targetRef="Call"><bpmn:conditionExpression>${a}</bpmn:conditionExpression></bpmn:sequenceFlow>',
        '    <bpmn:sequenceFlow id="F2" sourceRef="Call" targetRef="Sub"><bpmn:conditionExpression>${b}</bpmn:conditionExpression></bpmn:sequenceFlow>',
        '    <bpmn:sequenceFlow id="F3" sourceRef="Sub" targetRef="Next"><bpmn:conditionExpression>${c}</bpmn:conditionExpression></bpmn:sequenceFlow>',
        '    <bpmn:sequenceFlow id="F4" sourceRef="Next" targetRef="E" />',
      ],
      [
        '  script Calc ```groovy',
        'x = 1``` then {',
        '    if (a) {',
        '    }',
        '  }',
        '  call Call(process: "other") {',
        '    in y = x',
        '  } then {',
        '    if (b) {',
        '    }',
        '  }',
        '  subprocess Sub {',
        '    start SubS',
        '    end SubE',
        '  } then {',
        '    if (c) {',
        '    }',
        '  }',
        '  user Next',
        '  end E',
      ],
    ],
  ])('%s', async (_title, body, source) => {
    const run = await print(bpmnDoc(body.join('\n')));
    const report = compareDocuments(run.processes, run.rebuilt);

    expect({
      printWarnings: run.printWarnings,
      errors: run.errors,
      body: run.source
        .split('\n')
        .filter((l) => !l.startsWith('process ') && !l.startsWith('  var '))
        .slice(0, -2),
      comparison: { level: report.level, differences: report.differences },
    }).toEqual({
      printWarnings: [],
      errors: [],
      body: ['  start S', ...source],
      comparison: { level: 'same', differences: [] },
    });
  });

  // Red when a step's only flow, conditioned, prints as a guard gateway again.
  it('a step whose one flow carries a condition prints that flow as the only route', async () => {
    const run = await print(
      bpmnDoc(
        [
          '    <bpmn:startEvent id="S" />',
          '    <bpmn:serviceTask id="Check" operaton:expression="${run}" />',
          '    <bpmn:userTask id="Next" />',
          '    <bpmn:endEvent id="E" />',
          '    <bpmn:sequenceFlow id="F0" sourceRef="S" targetRef="Check" />',
          '    <bpmn:sequenceFlow id="F1" sourceRef="Check" targetRef="Next"><bpmn:conditionExpression>${ready}</bpmn:conditionExpression></bpmn:sequenceFlow>',
          '    <bpmn:sequenceFlow id="F2" sourceRef="Next" targetRef="E" />',
        ].join('\n'),
      ),
    );

    expect({
      source: run.source,
      errors: run.errors,
      comparison: compareDocuments(run.processes, run.rebuilt).level,
    }).toEqual({
      source: [
        'process p {',
        '  var ready: any',
        '  start S',
        '  service Check(expression: "${run}") then {',
        '    if (ready) {',
        '    }',
        '  }',
        '  user Next',
        '  end E',
        '}',
        '',
      ].join('\n'),
      errors: [],
      comparison: 'same',
    });
  });

  // Red when either exception stops keeping the gateway print: `then` has no
  // join to write behind routes that meet at an inclusive gateway, and the
  // engine looks for a repeated step's default behind the whole repetition.
  it.each<[title: string, xml: string, source: string[]]>([
    [
      'routes that meet at an inclusive join',
      step(
        [
          ['R1', 'Small', '${a == 1}'],
          ['R2', 'Large', '${b == 2}'],
        ],
        { meet: 'inclusiveGateway' },
      ),
      [
        'process p {',
        '  var a: any',
        '  var b: any',
        '  start S',
        '  service Check(expression: "${run}")',
        '  parallel {',
        '    if (a == 1) {',
        '      user Small',
        '    }',
        '    if (b == 2) {',
        '      user Large',
        '    }',
        '    else fail',
        '  }',
        '  user After',
        '  end E',
        '}',
        '',
      ],
    ],
    [
      'a repeated step with a default',
      step(
        [
          ['R1', 'Small', '${big}'],
          ['R2', 'Other'],
        ],
        { defaultId: 'R2', repeated: true },
      ),
      [
        'process p {',
        '  var big: any',
        '  var items: any',
        '  start S',
        '  service Check for each item in items(expression: "${run}")',
        '  if (big) {',
        '    user Small',
        '  } else {',
        '    user Other',
        '  }',
        '  end E',
        '}',
        '',
      ],
    ],
  ])('%s keeps the gateway print', async (_title, xml, source) => {
    const run = await print(xml);

    expect({ source: run.source, errors: run.errors }).toEqual({
      source: source.join('\n'),
      errors: [],
    });
  });
});

// The parallel-join row pins the print as it stands: `then` has no join to
// write behind routes that meet at a parallel gateway, so the split degrades to
// jumps and the comparison reports `changed`.
describe('what the comparison still normalizes once routes sit on the step', () => {
  it.each<
    [
      title: string,
      xml: string,
      level: string,
      normalizations: string[][],
      source: string[],
    ]
  >([
    [
      'routes that meet at an exclusive merge',
      step(
        [
          ['R1', 'Small', '${big}'],
          ['R2', 'Other'],
        ],
        { defaultId: 'R2', meet: 'exclusiveGateway' },
      ),
      'same',
      [['synthesized-ids'], ['element-order'], ['uncontrolled-flow']],
      [
        'process p {',
        '  var big: any',
        '  start S',
        '  service Check(expression: "${run}") then {',
        '    if (big) {',
        '      user Small',
        '    }',
        '    else {',
        '      user Other',
        '    }',
        '  }',
        '  user After',
        '  end E',
        '}',
        '',
      ],
    ],
    [
      'routes that meet at a parallel join',
      step(
        [
          ['R1', 'Small', '${a == 1}'],
          ['R2', 'Large', '${b == 2}'],
        ],
        { meet: 'parallelGateway' },
      ),
      'changed',
      [],
      [
        'process p {',
        '  var a: any',
        '  var b: any',
        '  start S',
        '  service Check(expression: "${run}")',
        "  // unstructured region: hand-repair required (split 'Check' printed as jumps, was inclusive)",
        '  if (a == 1) {',
        '    goto Small',
        '  } else if (b == 2) {',
        '    goto Large',
        '  }',
        '  user Small',
        '  user After',
        '  end E',
        '  user Large',
        '  goto After',
        '}',
        '',
      ],
    ],
  ])('%s', async (_title, xml, level, normalizations, source) => {
    const run = await print(xml);
    const report = compareDocuments(run.processes, run.rebuilt);

    expect({
      level: report.level,
      normalizations: report.normalizations.map((n) => n.names),
      source: run.source,
      errors: run.errors,
    }).toEqual({
      level,
      normalizations,
      source: source.join('\n'),
      errors: [],
    });
  });
});

describe("a step's own take line runs ahead of the head lines of its routes", () => {
  // Red when the step's line replaces a route's head lines, which drops them.
  it('keeps both on the route flow through the XML and the printed source', async () => {
    const run = await roundTrip(
      [
        'process p(historyTimeToLive: none) {',
        '  var x: any',
        '  start S',
        '  service A(class: "a.B") { on take(class: "m") } then {',
        '    if (x == 1) {',
        '      on take(class: "h")',
        '      user B',
        '    }',
        '    if (x == 2) {',
        '      user C',
        '    }',
        '  }',
        '  end E',
        '}',
        '',
      ].join('\n'),
    );
    const listened = (ir: BpmnProcess) =>
      ir.sequenceFlows.flatMap((flow) =>
        flow.takeListeners === undefined
          ? []
          : [
              `${flow.sourceRef} -> ${flow.targetRef}: ${flow.takeListeners
                .map((listener) =>
                  'className' in listener ? listener.className : '?',
                )
                .join(', ')}`,
            ],
      );

    expect(await validationErrors(run.dsl)).toEqual([]);
    expect(listened(run.ir1)).toEqual(['A -> B: m, h', 'A -> C: m']);
    expect(listened(run.ir3)).toEqual(listened(run.ir1));
  });
});

// A sub-process keeps its routes after its own block, but they belong to the
// flow around it: a jump from a route to a step of that flow, and a boundary
// event that jumps to a route target, stay legal.
describe('routes on a sub-process reach the steps of the flow around it', () => {
  const sub = (...rest: string[]) =>
    [
      '    <bpmn:startEvent id="S" />',
      '    <bpmn:subProcess id="Sub"><bpmn:startEvent id="SubS" /><bpmn:endEvent id="SubE" />',
      '      <bpmn:sequenceFlow id="SF" sourceRef="SubS" targetRef="SubE" /></bpmn:subProcess>',
      '    <bpmn:sequenceFlow id="F0" sourceRef="S" targetRef="Sub" />',
      ...rest,
    ].join('\n');
  const when = (id: string, from: string, to: string, condition: string) =>
    `    <bpmn:sequenceFlow id="${id}" sourceRef="${from}" targetRef="${to}"><bpmn:conditionExpression>${condition}</bpmn:conditionExpression></bpmn:sequenceFlow>`;

  it.each<[title: string, xml: string, source: string[]]>([
    [
      'a boundary timer on the sub-process jumps to a route target',
      bpmnDoc(
        sub(
          '    <bpmn:userTask id="X" />',
          '    <bpmn:userTask id="Y" />',
          '    <bpmn:endEvent id="E" />',
          '    <bpmn:boundaryEvent id="T" attachedToRef="Sub"><bpmn:timerEventDefinition><bpmn:timeDuration>PT1H</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:boundaryEvent>',
          when('F1', 'Sub', 'X', '${a}'),
          when('F2', 'Sub', 'Y', '${b}'),
          '    <bpmn:sequenceFlow id="F3" sourceRef="T" targetRef="Y" />',
          '    <bpmn:sequenceFlow id="F4" sourceRef="X" targetRef="E" />',
          '    <bpmn:sequenceFlow id="F5" sourceRef="Y" targetRef="E" />',
        ),
      ),
      [
        'process p {',
        '  var a: any',
        '  var b: any',
        '  start S',
        '  subprocess Sub {',
        '    start SubS',
        '    end SubE',
        '  } then {',
        '    if (a) {',
        '      user X',
        '    }',
        '    if (b) {',
        '      user Y',
        '    }',
        '  }',
        '  end E',
        '  on Sub: timer("PT1H") {',
        '    goto Y',
        '  }',
        '}',
        '',
      ],
    ],
    [
      'a route branch jumps back to an earlier step',
      bpmnDoc(
        [
          '    <bpmn:startEvent id="S" />',
          '    <bpmn:userTask id="A" />',
          '    <bpmn:subProcess id="Sub"><bpmn:startEvent id="SubS" /><bpmn:endEvent id="SubE" />',
          '      <bpmn:sequenceFlow id="SF" sourceRef="SubS" targetRef="SubE" /></bpmn:subProcess>',
          '    <bpmn:endEvent id="E" />',
          '    <bpmn:sequenceFlow id="F0" sourceRef="S" targetRef="A" />',
          '    <bpmn:sequenceFlow id="F1" sourceRef="A" targetRef="Sub" />',
          when('F2', 'Sub', 'A', '${again}'),
          when('F3', 'Sub', 'E', '${!again}'),
        ].join('\n'),
      ),
      [
        'process p {',
        '  var again: any',
        '  start S',
        '  user A',
        '  subprocess Sub {',
        '    start SubS',
        '    end SubE',
        '  } then {',
        '    if (again) {',
        '      goto A',
        '    }',
        '    if (!again) {',
        '    }',
        '  }',
        '  end E',
        '}',
        '',
      ],
    ],
  ])('%s', async (_title, xml, source) => {
    const run = await print(xml);
    const report = compareDocuments(run.processes, run.rebuilt);

    expect({
      source: run.source,
      errors: run.errors,
      level: report.level,
    }).toEqual({ source: source.join('\n'), errors: [], level: 'same' });
  });
});
