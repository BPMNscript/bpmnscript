// An exclusive split that runs into an inclusive merge prints as a choice and
// compiles back with an exclusive merge. Where no two tokens can be live at
// once the two merges behave alike, and the comparison says so with the
// tolerance `single-token-inclusive-join`; a fork elsewhere in the container
// can hold a second token, and the pair then stays different.

import { expect, it } from 'vitest';

import {
  modelerDoc,
  rebuild,
  summaryOf,
  validationOf,
} from './helpers/modeler-rebuild.js';
import { idsOfTag } from './helpers/xml-query.js';

const flow = (id: string, from: string, to: string, condition?: string) =>
  condition === undefined
    ? `    <bpmn:sequenceFlow id="${id}" sourceRef="${from}" targetRef="${to}" />`
    : `    <bpmn:sequenceFlow id="${id}" sourceRef="${from}" targetRef="${to}">` +
      `<bpmn:conditionExpression>\${${condition}}</bpmn:conditionExpression></bpmn:sequenceFlow>`;

/** An exclusive split into an inclusive merge, with `extra` elements beside it. */
const choice = (
  extra: readonly string[] = [],
  extraFlows: readonly string[] = [],
): string =>
  [
    '    <bpmn:startEvent id="S" />',
    '    <bpmn:exclusiveGateway id="Split" default="D" />',
    '    <bpmn:userTask id="A" />',
    '    <bpmn:userTask id="B" />',
    '    <bpmn:inclusiveGateway id="Merge" />',
    '    <bpmn:endEvent id="E" />',
    ...extra,
    flow('F0', 'S', 'Split'),
    flow('F1', 'Split', 'A', 'urgent'),
    flow('D', 'Split', 'B'),
    flow('F3', 'A', 'Merge'),
    flow('F4', 'B', 'Merge'),
    flow('F5', 'Merge', 'E'),
    ...extraFlows,
  ].join('\n');

const FORK = [
  [
    '    <bpmn:parallelGateway id="Fork" />',
    '    <bpmn:userTask id="X" />',
    '    <bpmn:userTask id="Y" />',
  ],
  [flow('G1', 'Fork', 'X'), flow('G2', 'Fork', 'Y')],
] as const;

// Red when the tolerance stops applying (the first row then compares
// `changed` with no normalizations), or applies past the single-token
// container (the second row then compares equal).
it.each<
  [
    title: string,
    body: string,
    comparison: [level: string, normalizations: string[][]],
  ]
>([
  [
    'an exclusive split into an inclusive merge compares as the exclusive merge it prints as',
    choice(),
    [
      'same',
      [
        ['synthesized-ids'],
        ['element-order'],
        ['derived-name'],
        ['single-token-inclusive-join'],
      ],
    ],
  ],
  [
    'the same pair beside a parallel fork stays different',
    choice(...FORK),
    ['changed', []],
  ],
])('%s', async (_title, body, [level, normalizations]) => {
  const run = await rebuild(modelerDoc(body));
  const [actualLevel, actualNormalizations] = summaryOf(run);

  expect({
    importWarnings: run.importWarnings,
    validation: await validationOf(run.source),
    inclusiveGatewaysRebuilt: idsOfTag(run.rebuiltXml, 'inclusiveGateway'),
    level: actualLevel,
    normalizations: actualNormalizations,
  }).toEqual({
    importWarnings: [],
    validation: [],
    inclusiveGatewaysRebuilt: [],
    level,
    normalizations,
  });
});
