// An element with no outgoing flow ends its path, and `stop` is the statement
// for that: the print writes it right behind the element, wherever the element
// sits, so no chain runs on into the next one and no join or end event the
// model lacks is drawn.

import { expect, it } from 'vitest';

import {
  modelerDoc,
  rebuild,
  summaryOf,
  validationOf,
} from './helpers/modeler-rebuild.js';

const flow = (id: string, from: string, to: string, condition?: string) =>
  condition === undefined
    ? `    <bpmn:sequenceFlow id="${id}" sourceRef="${from}" targetRef="${to}" />`
    : `    <bpmn:sequenceFlow id="${id}" sourceRef="${from}" targetRef="${to}">` +
      `<bpmn:conditionExpression>\${${condition}}</bpmn:conditionExpression></bpmn:sequenceFlow>`;

const signalStart = (id: string) =>
  `    <bpmn:startEvent id="${id}"><bpmn:signalEventDefinition signalRef="Sig" /></bpmn:startEvent>`;
const signalThrow = (id: string) =>
  `    <bpmn:intermediateThrowEvent id="${id}"><bpmn:signalEventDefinition signalRef="Sig" /></bpmn:intermediateThrowEvent>`;
const task = (id: string) => `    <bpmn:userTask id="${id}" />`;
const gateway = (id: string) => `    <bpmn:exclusiveGateway id="${id}" />`;
const fork = (id: string) => `    <bpmn:parallelGateway id="${id}" />`;

/** The body of the one process, a statement per line. */
const statements = (source: string) =>
  source
    .trimEnd()
    .split('\n')
    .filter((line) => line.startsWith('  ') && !line.startsWith('  var '));

const SIGNAL = '  <bpmn:signal id="Sig" name="Ping" />\n';

// Red when the print leaves out a `stop`: the rebuilt element then runs on
// into whatever follows, or an end event the model lacks is minted.
const shapes = [
  [
    'a signal throw that ends the first chain, with a second start after it',
    [
      '    <bpmn:startEvent id="S1" />',
      task('A'),
      signalThrow('Ping'),
      signalStart('S2'),
      task('B'),
      '    <bpmn:endEvent id="E" />',
      flow('F1', 'S1', 'A'),
      flow('F2', 'A', 'Ping'),
      flow('F3', 'S2', 'B'),
      flow('F4', 'B', 'E'),
    ],
    [
      '  start S1',
      '  user A',
      '  emit signal Ping("Ping")',
      '  stop',
      '  start S2 signal("Ping")',
      '  user B',
      '  end E',
    ],
  ],
  [
    'a task both chains run through, which ends in the dead end',
    [
      '    <bpmn:startEvent id="S1" />',
      task('A'),
      task('Shared'),
      signalThrow('Ping'),
      signalStart('S2'),
      task('B'),
      flow('F1', 'S1', 'A'),
      flow('F2', 'A', 'Shared'),
      flow('F3', 'Shared', 'Ping'),
      flow('F4', 'S2', 'B'),
      flow('F5', 'B', 'Shared'),
    ],
    [
      '  start S1',
      '  user A',
      '  user Shared',
      '  emit signal Ping("Ping")',
      '  stop',
      '  start S2 signal("Ping")',
      '  user B',
      '  goto Shared',
    ],
  ],
  [
    'a task at the process tail with no end event after it',
    [
      '    <bpmn:startEvent id="S" />',
      task('A'),
      task('B'),
      flow('F1', 'S', 'A'),
      flow('F2', 'A', 'B'),
    ],
    ['  start S', '  user A', '  user B', '  stop'],
  ],
  [
    'three steps with no flow on, each at the end of its own route of a nested choice',
    [
      '    <bpmn:startEvent id="S" />',
      gateway('G1'),
      gateway('G2'),
      task('Ask'),
      task('X1'),
      task('X2'),
      task('Z1'),
      task('Z2'),
      flow('F0', 'S', 'G1'),
      flow('F1', 'G1', 'Ask', 'kind == "auto"'),
      flow('F2', 'G1', 'Z1', 'kind == "manual"'),
      flow('F3', 'Ask', 'G2'),
      flow('F4', 'G2', 'X1', 'fast'),
      flow('F5', 'G2', 'X2', 'not fast'),
      flow('F6', 'Z1', 'Z2'),
    ],
    [
      '  start S',
      '  if (kind == "auto") {',
      '    user Ask',
      '    if (fast) {',
      '      user X1',
      '      stop',
      '    } else if ("${not fast}") {',
      '      user X2',
      '      stop',
      '    } else fail',
      '  } else if (kind == "manual") {',
      '    user Z1',
      '    user Z2',
      '    stop',
      '  } else fail',
    ],
  ],
  [
    'a parallel branch that ends while the other goes on to a join that only it reaches',
    [
      '    <bpmn:startEvent id="S" />',
      fork('F'),
      task('A'),
      task('R'),
      fork('J'),
      task('Z'),
      '    <bpmn:endEvent id="E" />',
      flow('F1', 'S', 'F'),
      flow('F2', 'F', 'A'),
      flow('F3', 'F', 'R'),
      flow('F4', 'R', 'J'),
      flow('F5', 'J', 'Z'),
      flow('F6', 'Z', 'E'),
    ],
    [
      '  start S',
      '  parallel {',
      '    {',
      '      user A',
      '      stop',
      '    }',
      '    {',
      '      user R',
      '    }',
      '  }',
      '  user Z',
      '  end E',
    ],
  ],
  [
    'a parallel branch that ends while the other goes on with no join in the model',
    [
      '    <bpmn:startEvent id="S" />',
      fork('F'),
      task('A'),
      task('R'),
      task('Z'),
      '    <bpmn:endEvent id="E" />',
      flow('F1', 'S', 'F'),
      flow('F2', 'F', 'A'),
      flow('F3', 'F', 'R'),
      flow('F4', 'R', 'Z'),
      flow('F5', 'Z', 'E'),
    ],
    [
      '  start S',
      '  parallel {',
      '    {',
      '      user A',
      '      stop',
      '    }',
      '    {',
      '      user R',
      '      user Z',
      '      end E',
      '    }',
      '  }',
    ],
  ],
  [
    'every branch of a parallel block ending, so no join and nothing after it',
    [
      '    <bpmn:startEvent id="S" />',
      fork('F'),
      task('A'),
      task('B'),
      flow('F1', 'S', 'F'),
      flow('F2', 'F', 'A'),
      flow('F3', 'F', 'B'),
    ],
    [
      '  start S',
      '  parallel {',
      '    {',
      '      user A',
      '      stop',
      '    }',
      '    {',
      '      user B',
      '      stop',
      '    }',
      '  }',
    ],
  ],
  [
    'both routes out of a sub-process, each ending without an end event',
    [
      '    <bpmn:startEvent id="S" />',
      '    <bpmn:subProcess id="P"><bpmn:startEvent id="PS" /><bpmn:endEvent id="PE" />',
      flow('F1', 'PS', 'PE'),
      '    </bpmn:subProcess>',
      task('A'),
      task('B'),
      flow('F2', 'S', 'P'),
      flow('F3', 'P', 'A'),
      flow('F4', 'P', 'B'),
    ],
    [
      '  start S',
      '  subprocess P {',
      '    start PS',
      '    end PE',
      '  }',
      '  parallel {',
      '    {',
      '      user A',
      '      stop',
      '    }',
      '    {',
      '      user B',
      '      stop',
      '    }',
      '  }',
    ],
  ],
  [
    'one route that ends without an end event beside one that ends at an end event',
    [
      '    <bpmn:startEvent id="S" />',
      fork('F'),
      task('A'),
      task('B'),
      '    <bpmn:endEvent id="E" />',
      flow('F1', 'S', 'F'),
      flow('F2', 'F', 'A'),
      flow('F3', 'F', 'B'),
      flow('F4', 'B', 'E'),
    ],
    [
      '  start S',
      '  parallel {',
      '    {',
      '      user A',
      '      stop',
      '    }',
      '    {',
      '      user B',
      '      end E',
      '    }',
      '  }',
    ],
  ],
  [
    'a choice route that ends beside a default that goes on',
    [
      '    <bpmn:startEvent id="S" />',
      gateway('G'),
      task('A'),
      task('Z'),
      '    <bpmn:endEvent id="E" />',
      flow('F1', 'S', 'G'),
      flow('F2', 'G', 'A', 'urgent'),
      flow('F3', 'G', 'Z'),
      flow('F4', 'Z', 'E'),
    ],
    [
      '  start S',
      '  if (urgent) {',
      '    user A',
      '    stop',
      '  }',
      '  user Z',
      '  end E',
    ],
  ],
  [
    'a sub-process whose last step ends it, with a step of its own that ends too',
    [
      '    <bpmn:startEvent id="S" />',
      '    <bpmn:subProcess id="Sub">',
      '      <bpmn:startEvent id="SubS" />',
      '      <bpmn:userTask id="Inner" />',
      '      <bpmn:sequenceFlow id="SF1" sourceRef="SubS" targetRef="Inner" />',
      '    </bpmn:subProcess>',
      flow('F1', 'S', 'Sub'),
    ],
    [
      '  start S',
      '  subprocess Sub {',
      '    start SubS',
      '    user Inner',
      '    stop',
      '  }',
      '  stop',
    ],
  ],
] as const;

it.each(shapes)(
  'prints %s with a stop, and the rebuild has the original flows',
  async (_, body, printed) => {
    const run = await rebuild(modelerDoc(body.join('\n'), SIGNAL));

    expect(statements(run.source)).toEqual(printed);
    expect(await validationOf(run.source)).toEqual([]);
    expect(run.printWarnings).toEqual([]);
    const [level, normalizations, differences] = summaryOf(run);
    expect({
      level,
      implicitEnd: normalizations.flat().includes('implicit-end'),
      differences,
    }).toEqual({ level: 'same', implicitEnd: false, differences: [] });
  },
);

const timerBoundary = (id: string, host: string) =>
  `    <bpmn:boundaryEvent id="${id}" attachedToRef="${host}"><bpmn:timerEventDefinition>` +
  '<bpmn:timeDuration>PT1H</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:boundaryEvent>';

// `Retry` is reached only through the handler of `Review`, and the handler of
// `Redo`, listed first in the model, leads back into that same chain.
it('prints a handler whose host only the other handler reaches after it', async () => {
  const body = [
    '    <bpmn:startEvent id="S" />',
    task('Review'),
    '    <bpmn:endEvent id="Done" />',
    task('Notify'),
    task('Redo'),
    '    <bpmn:endEvent id="Failed" />',
    timerBoundary('RedoTimeout', 'Redo'),
    timerBoundary('ReviewTimeout', 'Review'),
    flow('F1', 'S', 'Review'),
    flow('F2', 'Review', 'Done'),
    flow('F3', 'ReviewTimeout', 'Notify'),
    flow('F4', 'Notify', 'Redo'),
    flow('F5', 'Redo', 'Failed'),
    flow('F6', 'RedoTimeout', 'Notify'),
  ].join('\n');

  const run = await rebuild(modelerDoc(body));

  expect(await validationOf(run.source)).toEqual([]);
  expect(summaryOf(run)[2]).toEqual([]);
});
