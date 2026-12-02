// Modeler-style documents whose conditional event definitions name the variable
// and the kinds of change that re-evaluate them. Each position imports both
// settings, prints them into the condition trigger, and rebuilds them as written.

import { describe, expect, it } from 'vitest';

import { Diagnostic } from 'vscode-languageserver-types';

import {
  astToIr,
  irToDsl,
  irToXml,
  LayoutError,
  xmlToIr,
} from '@bpmn-script/transform';

import { bpmnDoc } from './helpers/bpmn-doc.js';
import {
  compareModels,
  type ModelComparison,
  type NormalizationName,
} from './helpers/model-equivalence.js';
import { onlyProcess, parseToAst, validate } from './helpers/pipeline.js';

const CONDITION = '<bpmn:condition>${amount &gt; 100}</bpmn:condition>';

const definition = (events: string) =>
  `<bpmn:conditionalEventDefinition variableName="amount" variableEvents="${events}">${CONDITION}</bpmn:conditionalEventDefinition>`;

const flow = (id: string, from: string, to: string) =>
  `    <bpmn:sequenceFlow id="${id}" sourceRef="${from}" targetRef="${to}" />\n`;

const task = (id: string) =>
  `    <bpmn:userTask id="${id}" name="${id}" operaton:assignee="demo" />\n`;

const START = '    <bpmn:startEvent id="Begin" name="Begin" />\n';
const END = '    <bpmn:endEvent id="Done" name="Done" />\n';

/** A user task with a boundary event: the flow runs Begin, Review, Done. */
const boundary = (def: string) =>
  START +
  task('Review') +
  END +
  `    <bpmn:boundaryEvent id="Late" attachedToRef="Review">${def}</bpmn:boundaryEvent>\n` +
  task('Escalate') +
  '    <bpmn:endEvent id="Escalated" name="Escalated" />\n' +
  flow('F1', 'Begin', 'Review') +
  flow('F2', 'Review', 'Done') +
  flow('F3', 'Late', 'Escalate') +
  flow('F4', 'Escalate', 'Escalated');

const intermediateCatch = (def: string) =>
  START +
  `    <bpmn:intermediateCatchEvent id="Threshold">${def}</bpmn:intermediateCatchEvent>\n` +
  task('Review') +
  END +
  flow('F1', 'Begin', 'Threshold') +
  flow('F2', 'Threshold', 'Review') +
  flow('F3', 'Review', 'Done');

const raceBranch = (def: string) =>
  START +
  '    <bpmn:eventBasedGateway id="Race" />\n' +
  `    <bpmn:intermediateCatchEvent id="Threshold">${def}</bpmn:intermediateCatchEvent>\n` +
  '    <bpmn:intermediateCatchEvent id="Timeout"><bpmn:timerEventDefinition><bpmn:timeDuration>PT1H</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:intermediateCatchEvent>\n' +
  task('Review') +
  task('Remind') +
  '    <bpmn:exclusiveGateway id="Merge" />\n' +
  END +
  flow('F1', 'Begin', 'Race') +
  flow('F2', 'Race', 'Threshold') +
  flow('F3', 'Race', 'Timeout') +
  flow('F4', 'Threshold', 'Review') +
  flow('F5', 'Timeout', 'Remind') +
  flow('F6', 'Review', 'Merge') +
  flow('F7', 'Remind', 'Merge') +
  flow('F8', 'Merge', 'Done');

const eventSubProcess = (def: string) =>
  START +
  task('Review') +
  END +
  flow('F1', 'Begin', 'Review') +
  flow('F2', 'Review', 'Done') +
  '    <bpmn:subProcess id="Watch" triggeredByEvent="true">\n' +
  `      <bpmn:startEvent id="Threshold" isInterrupting="false">${def}</bpmn:startEvent>\n` +
  '      <bpmn:userTask id="Escalate" name="Escalate" operaton:assignee="demo" />\n' +
  '      <bpmn:endEvent id="Escalated" name="Escalated" />\n' +
  '      <bpmn:sequenceFlow id="F3" sourceRef="Threshold" targetRef="Escalate" />\n' +
  '      <bpmn:sequenceFlow id="F4" sourceRef="Escalate" targetRef="Escalated" />\n' +
  '    </bpmn:subProcess>\n';

const processStart = (def: string) =>
  `    <bpmn:startEvent id="Begin" name="Begin">${def}</bpmn:startEvent>\n` +
  task('Review') +
  END +
  flow('F1', 'Begin', 'Review') +
  flow('F2', 'Review', 'Done');

const doc = (body: string, camunda = false) => {
  const xml = bpmnDoc(body);
  return camunda
    ? xml
        .replaceAll('variableName', 'camunda:variableName')
        .replaceAll('variableEvents', 'camunda:variableEvents')
        .replace(
          'xmlns:bpmn=',
          'xmlns:camunda="http://camunda.org/schema/1.0/bpmn" xmlns:bpmn=',
        )
    : xml;
};

async function rebuild(xml: string) {
  const imported = await xmlToIr(xml);
  const printed = irToDsl(imported.processes);
  const rebuilt = astToIr(await parseToAst(printed.source));
  const rebuiltXml = await irToXml(rebuilt).catch((e: unknown) => {
    if (e instanceof LayoutError) return e.xml;
    throw e;
  });
  const reimported = await xmlToIr(rebuiltXml);
  return {
    importWarnings: imported.warnings,
    source: printed.source,
    printWarnings: printed.warnings,
    rebuiltXml,
    comparison: compareModels(
      onlyProcess(imported.processes),
      onlyProcess(reimported.processes),
    ),
  };
}

// What a modeler document needs besides the settings under test: ids for the
// elements it leaves unnamed, and the order the printer lays elements out in.
const IDS_AND_NAMES: NormalizationName[][] = [
  ['synthesized-ids'],
  ['derived-name'],
];
const IDS_ORDER_AND_NAMES: NormalizationName[][] = [
  ['synthesized-ids'],
  ['element-order'],
  ['derived-name'],
];

const PROCESS_START_WARNING = {
  severity: 'warning',
  message: "setting 'variableEvents' has no effect on a process start",
};

describe('a conditional event keeps its variable name and events through the round trip', () => {
  it.each<
    [
      title: string,
      build: (def: string) => string,
      events: string,
      camunda: boolean,
      validationWarnings: object[],
      level: ModelComparison,
      normalizations: NormalizationName[][],
    ]
  >([
    [
      'a boundary event',
      boundary,
      'create, update',
      false,
      [],
      'same',
      IDS_ORDER_AND_NAMES,
    ],
    [
      'an intermediate catch event',
      intermediateCatch,
      'create, update',
      false,
      [],
      'same',
      IDS_AND_NAMES,
    ],
    [
      'a race branch',
      raceBranch,
      'create, update',
      false,
      [],
      'canonical',
      IDS_ORDER_AND_NAMES,
    ],
    [
      'an event sub-process start',
      eventSubProcess,
      'create, update',
      false,
      [],
      'same',
      IDS_AND_NAMES,
    ],
    [
      'a process start, whose variable events have no effect',
      processStart,
      'create, update',
      false,
      [PROCESS_START_WARNING],
      'same',
      IDS_AND_NAMES,
    ],
    [
      'the camunda spelling of a boundary event',
      boundary,
      'delete',
      true,
      [],
      'same',
      IDS_ORDER_AND_NAMES,
    ],
    [
      'a list written without spaces',
      boundary,
      'create,update',
      false,
      [],
      'same',
      IDS_ORDER_AND_NAMES,
    ],
  ])(
    '%s',
    async (
      _title,
      build,
      events,
      camunda,
      validationWarnings,
      level,
      normalizations,
    ) => {
      const run = await rebuild(doc(build(definition(events)), camunda));

      expect(run.importWarnings.map((w) => w.category)).toEqual(
        camunda ? ['rewritten'] : [],
      );
      expect(run.printWarnings).toEqual([]);
      expect(run.source).toContain(
        `(amount > 100, variableName: "amount", variableEvents: "${events}"`,
      );
      expect(
        (await validate(run.source)).diagnostics.map((d) => ({
          severity: d.severity === 1 ? 'error' : 'warning',
          message: Diagnostic.getMessageString(d).split('\n')[0],
        })),
      ).toEqual(validationWarnings);
      expect(run.rebuiltXml.match(/operaton:variable\w+="[^"]*"/g)).toEqual([
        'operaton:variableName="amount"',
        `operaton:variableEvents="${events}"`,
      ]);
      expect([
        run.comparison.level,
        run.comparison.normalizations.map((n) => n.names),
        run.comparison.differences,
      ]).toEqual([level, normalizations, []]);
    },
  );
});
