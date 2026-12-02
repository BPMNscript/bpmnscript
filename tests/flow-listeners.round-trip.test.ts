// Modeler-style documents whose sequence flows carry take listeners. Each slot
// of the script imports its listener, prints it where the flow starts, and
// rebuilds it as written; a flow no slot covers is warned and left out.

import { describe, expect, it } from 'vitest';

import type {
  ModelComparison,
  NormalizationName,
} from './helpers/model-equivalence.js';
import {
  linesMatching,
  modelerDoc,
  rebuild,
  summaryOf,
  validationOf,
} from './helpers/modeler-rebuild.js';

const AUDIT = 'class="com.acme.Audit"';
const NOTIFY = 'expression="${notify.sent()}"';

/** A flow with take listeners, each given as the binding attributes it carries. */
const flow = (
  id: string,
  from: string,
  to: string,
  listeners: string[] = [],
  condition?: string,
  event = ' event="take"',
  ns = 'operaton',
) => {
  const extension =
    listeners.length === 0
      ? ''
      : '<bpmn:extensionElements>' +
        listeners
          .map((l) => `<${ns}:executionListener${event} ${l} />`)
          .join('') +
        '</bpmn:extensionElements>';
  const expression =
    condition === undefined
      ? ''
      : `<bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">${condition}</bpmn:conditionExpression>`;
  return `    <bpmn:sequenceFlow id="${id}" sourceRef="${from}" targetRef="${to}">${extension}${expression}</bpmn:sequenceFlow>\n`;
};

const task = (id: string) =>
  `    <bpmn:userTask id="${id}" name="${id} the claim" operaton:assignee="demo" />\n`;
const gateway = (kind: string, id: string, extra = '') =>
  `    <bpmn:${kind} id="${id}"${extra} />\n`;
const catchEvent = (id: string, definition: string) =>
  `    <bpmn:intermediateCatchEvent id="${id}">${definition}</bpmn:intermediateCatchEvent>\n`;
const START = '    <bpmn:startEvent id="Begin" name="Claim opened" />\n';
const END = '    <bpmn:endEvent id="Done" name="Claim closed" />\n';
const TIMER =
  '<bpmn:timerEventDefinition><bpmn:timeDuration>PT1H</bpmn:timeDuration></bpmn:timerEventDefinition>';

const STEP =
  START +
  task('Review') +
  END +
  flow('F1', 'Begin', 'Review') +
  flow('F2', 'Review', 'Done', [AUDIT]);

const START_FLOW =
  START +
  task('Review') +
  END +
  flow('F1', 'Begin', 'Review', [AUDIT]) +
  flow('F2', 'Review', 'Done');

const HANDLER =
  START +
  task('Review') +
  END +
  task('Escalate') +
  '    <bpmn:endEvent id="Escalated" name="Claim escalated" />\n' +
  `    <bpmn:boundaryEvent id="Late" attachedToRef="Review">${TIMER}</bpmn:boundaryEvent>\n` +
  flow('F1', 'Begin', 'Review') +
  flow('F2', 'Review', 'Done') +
  flow('F3', 'Late', 'Escalate', [AUDIT]) +
  flow('F4', 'Escalate', 'Escalated');

const RACE =
  START +
  gateway('eventBasedGateway', 'Race') +
  catchEvent('Timeout', TIMER) +
  catchEvent(
    'Reply',
    '<bpmn:signalEventDefinition signalRef="Signal_Reply" />',
  ) +
  task('Remind') +
  task('Handle') +
  gateway('exclusiveGateway', 'Merge') +
  END +
  flow('F1', 'Begin', 'Race') +
  flow('F2', 'Race', 'Timeout') +
  flow('F3', 'Race', 'Reply') +
  flow('F4', 'Timeout', 'Remind', [AUDIT]) +
  flow('F5', 'Reply', 'Handle') +
  flow('F6', 'Remind', 'Merge') +
  flow('F7', 'Handle', 'Merge') +
  flow('F8', 'Merge', 'Done');

const SUB_PROCESS =
  START +
  END +
  '    <bpmn:subProcess id="Inner" name="Inner work">\n' +
  '      <bpmn:startEvent id="InnerStart" name="Inner opened" />\n' +
  '      <bpmn:endEvent id="InnerEnd" name="Inner closed" />\n' +
  '      <bpmn:sequenceFlow id="G1" sourceRef="InnerStart" targetRef="InnerEnd" />\n' +
  '    </bpmn:subProcess>\n' +
  flow('F1', 'Begin', 'Inner') +
  flow('F2', 'Inner', 'Done', [AUDIT, NOTIFY]);

const IF_ELSE_IF_ELSE =
  START +
  gateway('exclusiveGateway', 'Split', ' default="F4"') +
  task('Small') +
  task('Medium') +
  task('Large') +
  gateway('exclusiveGateway', 'Merge') +
  END +
  flow('F1', 'Begin', 'Split') +
  flow('F2', 'Split', 'Small', [AUDIT], '${amount &lt; 10}') +
  flow('F3', 'Split', 'Medium', [NOTIFY], '${amount &lt; 100}') +
  flow('F4', 'Split', 'Large', [AUDIT, NOTIFY]) +
  flow('F5', 'Small', 'Merge', [NOTIFY]) +
  flow('F6', 'Medium', 'Merge') +
  flow('F7', 'Large', 'Merge') +
  flow('F8', 'Merge', 'Done');

const IMPLICIT_DEFAULT =
  START +
  gateway('exclusiveGateway', 'Split', ' default="F3"') +
  task('Big') +
  gateway('exclusiveGateway', 'Merge') +
  END +
  flow('F1', 'Begin', 'Split') +
  flow('F2', 'Split', 'Big', [], '${amount &gt; 100}') +
  flow('F3', 'Split', 'Merge', [AUDIT]) +
  flow('F4', 'Big', 'Merge') +
  flow('F5', 'Merge', 'Done');

const PARALLEL =
  START +
  gateway('parallelGateway', 'Fork') +
  task('Policy') +
  task('Fraud') +
  gateway('parallelGateway', 'Join') +
  END +
  flow('F1', 'Begin', 'Fork') +
  flow('F2', 'Fork', 'Policy', [AUDIT]) +
  flow('F3', 'Fork', 'Fraud') +
  flow('F4', 'Policy', 'Join') +
  flow('F5', 'Fraud', 'Join') +
  flow('F6', 'Join', 'Done');

const WHILE =
  START +
  gateway('exclusiveGateway', 'Loop', ' default="F4"') +
  task('Work') +
  END +
  flow('F1', 'Begin', 'Loop') +
  flow('F2', 'Loop', 'Work', [AUDIT], '${more}') +
  flow('F3', 'Work', 'Loop') +
  flow('F4', 'Loop', 'Done');

const DO_WHILE =
  START +
  task('Work') +
  gateway('exclusiveGateway', 'Again', ' default="F4"') +
  END +
  flow('F1', 'Begin', 'Work') +
  flow('F2', 'Work', 'Again') +
  flow('F3', 'Again', 'Work', [AUDIT], '${again}') +
  flow('F4', 'Again', 'Done');

const BACK_EDGE =
  START +
  task('Draft') +
  gateway('exclusiveGateway', 'Check', ' default="F5"') +
  task('Publish') +
  task('Archive') +
  gateway('exclusiveGateway', 'Merge') +
  END +
  flow('F1', 'Begin', 'Draft') +
  flow('F2', 'Draft', 'Check') +
  flow('F4', 'Check', 'Publish', [], '${approved}') +
  flow('F3', 'Check', 'Draft', [AUDIT], '${rejected}') +
  flow('F5', 'Check', 'Archive') +
  flow('F6', 'Publish', 'Merge') +
  flow('F7', 'Archive', 'Merge') +
  flow('F8', 'Merge', 'Done');

const STEP_OTHER_EVENT =
  START +
  task('Review') +
  END +
  flow('F1', 'Begin', 'Review') +
  flow('F2', 'Review', 'Done', [AUDIT], undefined, ' event="start"');

const STEP_CAMUNDA =
  START +
  task('Review') +
  END +
  flow('F1', 'Begin', 'Review') +
  flow('F2', 'Review', 'Done', [AUDIT], undefined, '', 'camunda');

const PASS_THROUGH =
  START +
  task('Review') +
  gateway('exclusiveGateway', 'Pass') +
  END +
  flow('F1', 'Begin', 'Review') +
  flow('F2', 'Review', 'Pass', [AUDIT]) +
  flow('F3', 'Pass', 'Done', [NOTIFY]);

const JOIN_OUT =
  START +
  gateway('parallelGateway', 'Fork') +
  task('Policy') +
  task('Fraud') +
  gateway('parallelGateway', 'Join') +
  task('Archive') +
  END +
  flow('F1', 'Begin', 'Fork') +
  flow('F2', 'Fork', 'Policy') +
  flow('F3', 'Fork', 'Fraud') +
  flow('F4', 'Policy', 'Join') +
  flow('F5', 'Fraud', 'Join') +
  flow('F6', 'Join', 'Archive', [AUDIT]) +
  flow('F7', 'Archive', 'Done');

const SIGNAL = '  <bpmn:signal id="Signal_Reply" name="Reply" />\n';
const camundaDoc = (body: string) =>
  modelerDoc(body).replace(
    'xmlns:bpmn=',
    'xmlns:camunda="http://camunda.org/schema/1.0/bpmn" xmlns:bpmn=',
  );

const headline = (w: { message: string }) => w.message.split('\n')[0];
const takeTag = (binding: string) =>
  `<operaton:executionListener event="take" ${binding} />`;
const takeTags = (xml: string) =>
  xml.match(/<operaton:executionListener event="take"[^>]*>/g) ?? [];

const IDS: NormalizationName[][] = [['synthesized-ids'], ['derived-name']];
const IDS_ORDER: NormalizationName[][] = [
  ['synthesized-ids'],
  ['element-order'],
  ['derived-name'],
];

const REWRITTEN_EVENT =
  "listener on flow 'F2' is written back with the event 'take'";
const REWRITTEN_NAMESPACE =
  "the file's 'camunda' namespace was read as the 'operaton' namespace";
const EMPTY_ELSE = "warning: the 'else' branch has no steps";

describe('a flow take listener is printed where its flow starts and rebuilt as written', () => {
  it.each<
    [
      title: string,
      xml: string,
      printed: string[],
      importWarnings: string[],
      validation: string[],
      level: ModelComparison,
      normalizations: NormalizationName[][],
      written: string[],
    ]
  >([
    [
      'a step carries it in its member block',
      modelerDoc(STEP),
      ['on take(class: "com.acme.Audit")'],
      [],
      [],
      'same',
      IDS,
      [AUDIT],
    ],
    [
      'a start carries it in its member block',
      modelerDoc(START_FLOW),
      ['on take(class: "com.acme.Audit")'],
      [],
      [],
      'same',
      IDS,
      [AUDIT],
    ],
    [
      'a boundary handler carries it in its member block',
      modelerDoc(HANDLER),
      ['on take(class: "com.acme.Audit")'],
      [],
      [],
      'same',
      IDS_ORDER,
      [AUDIT],
    ],
    [
      'a race branch catch carries it in its member block',
      modelerDoc(RACE, SIGNAL),
      ['on take(class: "com.acme.Audit")'],
      [],
      [],
      'canonical',
      IDS_ORDER,
      [AUDIT],
    ],
    [
      'a sub-process carries several in order',
      modelerDoc(SUB_PROCESS),
      [
        'on take(class: "com.acme.Audit")',
        'on take(expression: "${notify.sent()}")',
      ],
      [],
      [],
      'same',
      IDS_ORDER,
      [AUDIT, NOTIFY],
    ],
    [
      'an if, an else if and an else take it at the head of their branch',
      modelerDoc(IF_ELSE_IF_ELSE),
      [
        'on take(class: "com.acme.Audit")',
        'on take(expression: "${notify.sent()}")',
        'on take(expression: "${notify.sent()}")',
        'on take(class: "com.acme.Audit")',
        'on take(expression: "${notify.sent()}")',
      ],
      [],
      [],
      'same',
      IDS_ORDER,
      [AUDIT, NOTIFY, NOTIFY, AUDIT, NOTIFY],
    ],
    [
      'an else with no step carries the listener of an implicit default route',
      modelerDoc(IMPLICIT_DEFAULT),
      ['on take(class: "com.acme.Audit")'],
      [],
      [EMPTY_ELSE],
      'same',
      IDS_ORDER,
      [AUDIT],
    ],
    [
      'a parallel branch takes it at the head of the branch',
      modelerDoc(PARALLEL),
      ['on take(class: "com.acme.Audit")'],
      [],
      [],
      'same',
      IDS_ORDER,
      [AUDIT],
    ],
    [
      'a while body takes the flow the loop condition takes into it',
      modelerDoc(WHILE),
      ['on take(class: "com.acme.Audit")'],
      [],
      [],
      'same',
      IDS_ORDER,
      [AUDIT],
    ],
    [
      'a do body takes the loop condition back edge at its head',
      modelerDoc(DO_WHILE),
      ['on take(class: "com.acme.Audit")'],
      [],
      [],
      'same',
      IDS_ORDER,
      [AUDIT],
    ],
    [
      'a back edge printed as an else if branch takes it at the head of that branch',
      modelerDoc(BACK_EDGE),
      ['on take(class: "com.acme.Audit")'],
      [],
      [],
      'same',
      IDS_ORDER,
      [AUDIT],
    ],
    [
      'a listener with another event is written back as take',
      modelerDoc(STEP_OTHER_EVENT),
      ['on take(class: "com.acme.Audit")'],
      [REWRITTEN_EVENT],
      [],
      'same',
      IDS,
      [AUDIT],
    ],
    [
      'the camunda spelling without an event is read as take',
      camundaDoc(STEP_CAMUNDA),
      ['on take(class: "com.acme.Audit")'],
      [REWRITTEN_EVENT, REWRITTEN_NAMESPACE],
      [],
      'same',
      IDS,
      [AUDIT],
    ],
    [
      'the listeners around an elided gateway run as one list in path order',
      modelerDoc(PASS_THROUGH),
      [
        'on take(class: "com.acme.Audit")',
        'on take(expression: "${notify.sent()}")',
      ],
      [],
      [],
      'same',
      [['synthesized-ids'], ['pass-through-gateways'], ['derived-name']],
      [AUDIT, NOTIFY],
    ],
  ])(
    '%s',
    async (
      _title,
      xml,
      printed,
      importWarnings,
      validation,
      level,
      normalizations,
      written,
    ) => {
      const run = await rebuild(xml);

      expect(run.importWarnings.map(headline)).toEqual(importWarnings);
      expect(run.printWarnings).toEqual([]);
      expect(linesMatching(run.source, /on take/)).toEqual(printed);
      expect(await validationOf(run.source)).toEqual(validation);
      expect(takeTags(run.rebuiltXml)).toEqual(written.map(takeTag));
      expect(summaryOf(run)).toEqual([level, normalizations, []]);
    },
  );

  it('a flow out of a parallel join has no block to carry it, so the print warns and the rebuild loses it', async () => {
    const run = await rebuild(modelerDoc(JOIN_OUT));

    expect(run.importWarnings).toEqual([]);
    expect(
      run.printWarnings.map((w) => [w.elementId, w.category, headline(w)]),
    ).toEqual([
      [
        'F6',
        'droppedSetting',
        "listeners on flow 'F6' were not written to the script",
      ],
    ]);
    expect(linesMatching(run.source, /on take/)).toEqual([]);
    expect(await validationOf(run.source)).toEqual([]);
    expect(takeTags(run.rebuiltXml)).toEqual([]);
    expect(run.comparison.level).toBe('changed');
    expect(
      run.comparison.differences.map((d) => d.fields.map((f) => f.path)),
    ).toEqual([['takeListeners']]);
  });
});
