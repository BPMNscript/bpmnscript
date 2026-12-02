// A step with no outgoing flow ends its token, but the script has no statement
// for that: it runs on into whatever prints next, so a second chain would gain
// a flow from it. The print puts such a step where nothing follows it: last,
// with the chains that reach it ending in a `goto`, or inside a branch of a
// choice that ends the body.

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

/** The body of the one process, a statement per line. */
const statements = (source: string) =>
  source
    .trimEnd()
    .split('\n')
    .filter((line) => line.startsWith('  ') && !line.startsWith('  var '));

const SIGNAL = '  <bpmn:signal id="Sig" name="Ping" />\n';

const shapes = [
  [
    'a signal throw ends the first chain, and a second start follows it',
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
      '  goto Ping',
      '  start S2 signal("Ping")',
      '  user B',
      '  end E',
      '  emit signal Ping("Ping")',
    ],
  ],
  [
    'a task both chains run through ends in the dead end, which prints after both',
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
      '  goto Ping',
      '  start S2 signal("Ping")',
      '  user B',
      '  goto Shared',
      '  emit signal Ping("Ping")',
    ],
  ],
  [
    'four steps with no flow on, each at the end of its own route of a nested choice',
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
      '    } else if ("${not fast}") {',
      '      user X2',
      '    } else fail',
      '  } else if (kind == "manual") {',
      '    user Z1',
      '    user Z2',
      '  } else fail',
    ],
  ],
] as const;

it.each(shapes)(
  'prints %s so the dead end stops the flow',
  async (_, body, printed) => {
    const run = await rebuild(modelerDoc(body.join('\n'), SIGNAL));

    expect(statements(run.source)).toEqual(printed);
    expect(await validationOf(run.source)).toEqual([]);
    expect(summaryOf(run)[2]).toEqual([]);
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
