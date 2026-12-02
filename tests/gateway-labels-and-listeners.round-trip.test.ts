// Modeler-style documents whose gateways carry labels and execution listeners:
// each one prints onto the statement that creates its gateway, so the rebuild
// keeps it with no exception. Only a gateway the script derives no statement
// for loses its label, and the comparison accounts for it.

import { describe, expect, it } from 'vitest';

import {
  astToIr,
  irToDsl,
  irToXml,
  LayoutError,
  xmlToIr,
  type PrintWarningCategory,
} from '@bpmn-script/transform';

import { bpmnDoc } from './helpers/bpmn-doc.js';
import {
  compareModels,
  type ModelComparison,
  type NormalizationName,
} from './helpers/model-equivalence.js';
import { onlyProcess, parseToAst, validate } from './helpers/pipeline.js';

const flow = (id: string, from: string, to: string, condition?: string) =>
  condition === undefined
    ? `    <bpmn:sequenceFlow id="${id}" sourceRef="${from}" targetRef="${to}" />\n`
    : `    <bpmn:sequenceFlow id="${id}" sourceRef="${from}" targetRef="${to}">\n` +
      `      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">${condition}</bpmn:conditionExpression>\n` +
      '    </bpmn:sequenceFlow>\n';

const listener = (event: string, binding: string, body = '') => {
  const open = `<operaton:executionListener event="${event}"${binding === '' ? '' : ` ${binding}`}`;
  return body === ''
    ? `${open} />`
    : `${open}>${body}</operaton:executionListener>`;
};

// A gateway with a label and the listeners given, as a modeler writes it.
const gateway = (
  kind: string,
  id: string,
  name: string,
  listeners: string[],
  extra = '',
) =>
  `    <bpmn:${kind} id="${id}" name="${name}"${extra}>` +
  (listeners.length === 0
    ? ''
    : `<bpmn:extensionElements>${listeners.join('')}</bpmn:extensionElements>`) +
  `</bpmn:${kind}>\n`;

const task = (id: string, name: string) =>
  `    <bpmn:userTask id="${id}" name="${name}" operaton:assignee="demo" />\n`;

const START = '    <bpmn:startEvent id="StartEvent_1" name="Claim filed" />\n';
const END = '    <bpmn:endEvent id="Event_End" name="Claim closed" />\n';

// The xsi prefix the modeler writes on every formal expression.
const doc = (body: string, roots = '') =>
  bpmnDoc(body, roots)
    .replace(
      'xmlns:bpmn=',
      'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:bpmn=',
    )
    .replace('<bpmn:process id="p"', '<bpmn:process id="p" name="Claims"');

const IF = doc(
  START +
    gateway(
      'exclusiveGateway',
      'Gateway_0split',
      'Large amount?',
      [listener('start', 'class="com.acme.Audit"')],
      ' default="Flow_auto"',
    ) +
    task('Approve', 'Approve the claim') +
    task('AutoApprove', 'Approve automatically') +
    gateway('exclusiveGateway', 'Gateway_1merge', 'Merged', [
      listener('end', 'expression="${audit.done()}"'),
    ]) +
    task('Archive', 'Archive the claim') +
    END +
    flow('Flow_1', 'StartEvent_1', 'Gateway_0split') +
    flow('Flow_large', 'Gateway_0split', 'Approve', '${amount &gt; 100}') +
    flow('Flow_auto', 'Gateway_0split', 'AutoApprove') +
    flow('Flow_2', 'Approve', 'Gateway_1merge') +
    flow('Flow_3', 'AutoApprove', 'Gateway_1merge') +
    flow('Flow_4', 'Gateway_1merge', 'Archive') +
    flow('Flow_5', 'Archive', 'Event_End'),
);

const WHILE = doc(
  START +
    gateway(
      'exclusiveGateway',
      'Gateway_0loop',
      'More?',
      [
        listener('start', 'class="com.acme.Count"'),
        listener('end', 'delegateExpression="${counter}"'),
      ],
      ' default="Flow_done"',
    ) +
    task('Work', 'Work on the claim') +
    END +
    flow('Flow_1', 'StartEvent_1', 'Gateway_0loop') +
    flow('Flow_more', 'Gateway_0loop', 'Work', '${more}') +
    flow('Flow_2', 'Work', 'Gateway_0loop') +
    flow('Flow_done', 'Gateway_0loop', 'Event_End'),
);

const DO_WHILE = doc(
  START +
    task('Work', 'Work on the claim') +
    gateway(
      'exclusiveGateway',
      'Gateway_0again',
      'Again?',
      [
        listener(
          'end',
          'class="com.acme.Check"',
          '<operaton:field name="limit" stringValue="3" />',
        ),
      ],
      ' default="Flow_done"',
    ) +
    END +
    flow('Flow_1', 'StartEvent_1', 'Work') +
    flow('Flow_2', 'Work', 'Gateway_0again') +
    flow('Flow_again', 'Gateway_0again', 'Work', '${again}') +
    flow('Flow_done', 'Gateway_0again', 'Event_End'),
);

const PARALLEL = doc(
  START +
    gateway('parallelGateway', 'Gateway_0fork', 'Both', [
      listener('start', 'class="com.acme.Fork"'),
    ]) +
    task('CheckPolicy', 'Check the policy') +
    task('CheckFraud', 'Check for fraud') +
    gateway('parallelGateway', 'Gateway_1join', 'Joined', [
      listener('start', 'class="com.acme.Join"'),
      listener(
        'end',
        '',
        '<operaton:script scriptFormat="groovy">println "joined"</operaton:script>',
      ),
    ]) +
    END +
    flow('Flow_1', 'StartEvent_1', 'Gateway_0fork') +
    flow('Flow_2', 'Gateway_0fork', 'CheckPolicy') +
    flow('Flow_3', 'Gateway_0fork', 'CheckFraud') +
    flow('Flow_4', 'CheckPolicy', 'Gateway_1join') +
    flow('Flow_5', 'CheckFraud', 'Gateway_1join') +
    flow('Flow_6', 'Gateway_1join', 'Event_End'),
);

const RACE = doc(
  START +
    gateway('eventBasedGateway', 'Gateway_0race', 'First reply', [
      listener('start', 'class="com.acme.Wait"'),
    ]) +
    '    <bpmn:intermediateCatchEvent id="Event_timer"><bpmn:timerEventDefinition><bpmn:timeDuration xsi:type="bpmn:tFormalExpression">PT1H</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:intermediateCatchEvent>\n' +
    '    <bpmn:intermediateCatchEvent id="Event_reply"><bpmn:messageEventDefinition messageRef="Message_Reply" /></bpmn:intermediateCatchEvent>\n' +
    task('Remind', 'Remind the claimant') +
    task('Handle', 'Handle the reply') +
    gateway('exclusiveGateway', 'Gateway_1replied', 'Replied', [
      listener('end', 'class="com.acme.Done"'),
    ]) +
    END +
    flow('Flow_1', 'StartEvent_1', 'Gateway_0race') +
    flow('Flow_2', 'Gateway_0race', 'Event_timer') +
    flow('Flow_3', 'Gateway_0race', 'Event_reply') +
    flow('Flow_4', 'Event_timer', 'Remind') +
    flow('Flow_5', 'Event_reply', 'Handle') +
    flow('Flow_6', 'Remind', 'Gateway_1replied') +
    flow('Flow_7', 'Handle', 'Gateway_1replied') +
    flow('Flow_8', 'Gateway_1replied', 'Event_End'),
  '  <bpmn:message id="Message_Reply" name="Reply" />\n',
);

const PASS_THROUGH = doc(
  START +
    gateway('exclusiveGateway', 'Gateway_0ready', 'Ready?', []) +
    task('Work', 'Work on the claim') +
    END +
    flow('Flow_1', 'StartEvent_1', 'Gateway_0ready') +
    flow('Flow_2', 'Gateway_0ready', 'Work') +
    flow('Flow_3', 'Work', 'Event_End'),
);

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
    comparison: compareModels(
      onlyProcess(imported.processes),
      onlyProcess(reimported.processes),
    ),
  };
}

// What every modeler document needs, its gateways' labels and listeners aside:
// its own ids, and its own element order.
const MODELER_IDS_AND_ORDER: NormalizationName[][] = [
  ['synthesized-ids'],
  ['element-order'],
];

describe('gateway labels and listeners round-trip without an exception', () => {
  it.each<
    [
      title: string,
      xml: string,
      level: ModelComparison,
      normalizations: NormalizationName[][],
      printWarnings: [string, PrintWarningCategory][],
    ]
  >([
    [
      'an if names and wires its split and its merge',
      IF,
      'same',
      MODELER_IDS_AND_ORDER,
      [],
    ],
    [
      'a while names and wires its loop gateway',
      WHILE,
      'same',
      MODELER_IDS_AND_ORDER,
      [],
    ],
    [
      'a do-while names and wires its loop gateway',
      DO_WHILE,
      'same',
      MODELER_IDS_AND_ORDER,
      [],
    ],
    [
      'a parallel names and wires its fork and its join',
      PARALLEL,
      'same',
      MODELER_IDS_AND_ORDER,
      [],
    ],
    [
      'an await names and wires its race and its merge',
      RACE,
      'canonical',
      MODELER_IDS_AND_ORDER,
      [],
    ],
    [
      'a named pass-through gateway loses only its label, under the gateway-names exception',
      PASS_THROUGH,
      'same',
      [['synthesized-ids'], ['gateway-names'], ['pass-through-gateways']],
      [['Gateway_0ready', 'label']],
    ],
  ])('%s', async (_title, xml, level, normalizations, printWarnings) => {
    const run = await rebuild(xml);

    expect(run.importWarnings).toEqual([]);
    expect(run.printWarnings.map((w) => [w.elementId, w.category])).toEqual(
      printWarnings,
    );
    expect((await validate(run.source)).diagnostics).toEqual([]);
    expect([
      run.comparison.level,
      run.comparison.normalizations.map((n) => n.names),
      run.comparison.differences,
    ]).toEqual([level, normalizations, []]);
  });
});
