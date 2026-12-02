// One document holding every construct the import converts or refuses, so an
// interaction between them (a spurious warning, a refusal naming the wrong
// construct) shows even when each construct's own test stays green.

import { describe, it, expect } from 'vitest';

import {
  astToIr,
  irToXml,
  dataConstructDropMessage,
  loopDroppedMessage,
  manualTaskMessage,
  xmlToIr,
  UnsupportedConditionExpressionError,
  UnsupportedElementError,
  UnsupportedEventFeatureError,
  UnsupportedExtensionFormError,
  UnsupportedServiceTaskFormError,
} from '@bpmn-script/transform';
import type { ImportWarning } from '@bpmn-script/transform';

import { bpmnDoc } from './helpers/bpmn-doc.js';
import { normalizeIr } from './helpers/normalize-ir.js';
import {
  onlyProcess,
  parseToAst,
  printDsl,
  validate,
} from './helpers/pipeline.js';

// moddle declares `GlobalScriptTask.script` an attribute where the XSD has an
// element; the root's unparsable child must not be reported again on the process.
const GLOBAL_SCRIPT_TASK_ROOT =
  '  <bpmn:globalScriptTask id="G3">\n' +
  '    <bpmn:script>x</bpmn:script>\n' +
  '  </bpmn:globalScriptTask>\n';

const FIXTURE = bpmnDoc(
  '    <bpmn:startEvent id="S" />\n' +
    '    <bpmn:exclusiveGateway id="Decide" default="Flow_Decide_Review" />\n' +
    '    <bpmn:manualTask id="SignOff" />\n' +
    '    <bpmn:userTask id="Escalate" operaton:assignee="demo" />\n' +
    '    <bpmn:userTask id="Review" operaton:assignee="demo">\n' +
    '      <bpmn:standardLoopCharacteristics />\n' +
    '    </bpmn:userTask>\n' +
    '    <bpmn:endEvent id="E" />\n' +
    '    <bpmn:dataObject id="OrderDetails" />\n' +
    '    <bpmn:dataObjectReference id="OrderRef" />\n' +
    '    <bpmn:dataStoreReference id="ArchiveStore" />\n' +
    '    <bpmn:sequenceFlow id="Flow_S_Decide" sourceRef="S" targetRef="Decide" />\n' +
    '    <bpmn:sequenceFlow id="Flow_Decide_SignOff" sourceRef="Decide" targetRef="SignOff">\n' +
    // A free variable here would draw an unrelated "not declared" diagnostic.
    '      <bpmn:conditionExpression operaton:resource="deployment://check.groovy">${1 &lt; 2}</bpmn:conditionExpression>\n' +
    '    </bpmn:sequenceFlow>\n' +
    // The same path beside a language is a loaded script and draws no warning.
    '    <bpmn:sequenceFlow id="Flow_Decide_Escalate" sourceRef="Decide" targetRef="Escalate">\n' +
    '      <bpmn:conditionExpression language="groovy" operaton:resource="deployment://check.groovy" />\n' +
    '    </bpmn:sequenceFlow>\n' +
    '    <bpmn:sequenceFlow id="Flow_Decide_Review" sourceRef="Decide" targetRef="Review" />\n' +
    '    <bpmn:sequenceFlow id="Flow_SignOff_E" sourceRef="SignOff" targetRef="E" />\n' +
    '    <bpmn:sequenceFlow id="Flow_Escalate_E" sourceRef="Escalate" targetRef="E" />\n' +
    '    <bpmn:sequenceFlow id="Flow_Review_E" sourceRef="Review" targetRef="E" />',
  GLOBAL_SCRIPT_TASK_ROOT,
);

const IMPORTED_FLOW_NOTE =
  'note: BPMNscript imports the executable flow and the engine settings on ' +
  'its steps, and nothing declared or drawn beside it';

const dataDropped = (tag: string, id: string) =>
  dataConstructDropMessage(`'bpmn:${tag}' element '${id}'`);

const EXPECTED_WARNINGS: ImportWarning[] = [
  {
    elementId: 'SignOff',
    category: 'rewritten',
    message: manualTaskMessage('SignOff'),
  },
  {
    elementId: 'Review',
    category: 'unmappedConstruct',
    message: loopDroppedMessage('bpmn:standardLoopCharacteristics', 'Review'),
  },
  {
    elementId: 'OrderDetails',
    category: 'unmappedConstruct',
    message: dataDropped('dataObject', 'OrderDetails'),
  },
  {
    elementId: 'OrderRef',
    category: 'unmappedConstruct',
    message: dataDropped('dataObjectReference', 'OrderRef'),
  },
  {
    elementId: 'ArchiveStore',
    category: 'unmappedConstruct',
    message: dataDropped('dataStoreReference', 'ArchiveStore'),
  },
  {
    elementId: 'Flow_Decide_SignOff',
    category: 'extensionAttribute',
    message:
      "setting 'operaton:resource' on 'Flow_Decide_SignOff' was not imported\n" +
      "note: it only takes effect alongside a 'language' attribute\n" +
      'note: on its own the condition runs as the expression written in the body',
  },
  {
    elementId: 'G3',
    category: 'unmappedConstruct',
    message: `root 'bpmn:globalScriptTask' element 'G3' was not imported\n${IMPORTED_FLOW_NOTE}`,
  },
];

it('a document holding every construct the import converts warns exactly per the contract and prints a clean, equivalent script', async () => {
  const {
    processes: [ir],
    warnings,
  } = await xmlToIr(FIXTURE);
  expect(warnings).toEqual(EXPECTED_WARNINGS);
  const dsl = printDsl(ir);
  const { diagnostics } = await validate(dsl);
  expect(diagnostics).toEqual([]);
  expect(normalizeIr(onlyProcess(astToIr(await parseToAst(dsl))))).toEqual(
    normalizeIr(ir),
  );
});

// Labels equal to the id in words are the ones an import may wrongly treat as
// derivable; the export derives a label only for tasks and sub-processes.
const LABELLED = bpmnDoc(
  '    <bpmn:startEvent id="OrderPlaced" name="Order Placed" />\n' +
    '    <bpmn:userTask id="ShipOrder" name="Ship the order" />\n' +
    '    <bpmn:subProcess id="Packing" name="Packing">\n' +
    '      <bpmn:startEvent id="PackingStarted" name="Packing Started" />\n' +
    '      <bpmn:endEvent id="Packed" name="Packed" />\n' +
    '      <bpmn:sequenceFlow id="P1" sourceRef="PackingStarted" targetRef="Packed" />\n' +
    '    </bpmn:subProcess>\n' +
    '    <bpmn:subProcess id="OnTimeout" triggeredByEvent="true">\n' +
    '      <bpmn:startEvent id="TimedOut" name="Timed Out">\n' +
    '        <bpmn:timerEventDefinition><bpmn:timeDuration>PT1H</bpmn:timeDuration></bpmn:timerEventDefinition>\n' +
    '      </bpmn:startEvent>\n' +
    '      <bpmn:endEvent id="Abandoned" name="Abandoned" />\n' +
    '      <bpmn:sequenceFlow id="T1" sourceRef="TimedOut" targetRef="Abandoned" />\n' +
    '    </bpmn:subProcess>\n' +
    '    <bpmn:endEvent id="OrderShipped" name="Order Shipped" />\n' +
    '    <bpmn:sequenceFlow id="F1" sourceRef="OrderPlaced" targetRef="ShipOrder" />\n' +
    '    <bpmn:sequenceFlow id="F2" sourceRef="ShipOrder" targetRef="Packing" />\n' +
    '    <bpmn:sequenceFlow id="F3" sourceRef="Packing" targetRef="OrderShipped" />',
);

it('every label written on a surface that carries one survives XML -> script -> XML, also when it equals the id in words', async () => {
  const names = (xml: string) =>
    Object.fromEntries(
      [...xml.matchAll(/<bpmn:\w+ id="([^"]+)" name="([^"]*)"/g)].map(
        ([, id, name]) => [id, name],
      ),
    );
  const {
    processes: [ir],
    warnings,
  } = await xmlToIr(LABELLED);
  expect(warnings).toEqual([]);
  const rebuilt = await irToXml(astToIr(await parseToAst(printDsl(ir))));
  const kept = names(rebuilt);
  expect(
    Object.fromEntries(
      Object.keys(names(LABELLED)).map((id) => [id, kept[id]]),
    ),
  ).toEqual(names(LABELLED));
});

async function refusalError(
  xml: string,
  errorClass: abstract new (...args: never[]) => Error,
): Promise<Error> {
  try {
    await xmlToIr(xml);
  } catch (e) {
    expect(e).toBeInstanceOf(errorClass);
    return e as Error;
  }
  throw new Error('expected xmlToIr to refuse the document');
}

// Start `S` -> `id` -> end `E`, with `extra` after the flows.
const oneStep = (id: string, element: string, extra = '') =>
  bpmnDoc(
    '    <bpmn:startEvent id="S" />\n' +
      `    ${element}\n` +
      '    <bpmn:endEvent id="E" />\n' +
      `    <bpmn:sequenceFlow id="Flow_S_${id}" sourceRef="S" targetRef="${id}" />\n` +
      `    <bpmn:sequenceFlow id="Flow_${id}_E" sourceRef="${id}" targetRef="E" />` +
      extra,
  );

const connector = (id: string) =>
  `<bpmn:extensionElements><operaton:connector><operaton:connectorId>${id}` +
  '</operaton:connectorId></operaton:connector></bpmn:extensionElements>';

const COMPENSATED_ROOM =
  '<bpmn:serviceTask id="ReserveRoom" operaton:class="com.example.Reserve" />\n' +
  '    <bpmn:boundaryEvent id="CompensationBoundary" attachedToRef="ReserveRoom">\n' +
  '      <bpmn:compensateEventDefinition id="d" />\n' +
  '    </bpmn:boundaryEvent>';

const association = (target: string) =>
  `\n    <bpmn:association id="Assoc1" sourceRef="CompensationBoundary" targetRef="${target}" />`;

const SUPPORTED_ELEMENTS_NOTE =
  'note: BPMNscript imports start and end events, throws, emits, boundary events, event handlers, plain tasks, user tasks, service tasks, send tasks, receive tasks, business rule tasks, script tasks, exclusive gateways, parallel gateways, inclusive gateways, event-based gateways, embedded subprocesses, attempt blocks, call activities and sequence flows';

describe('every construct the import refuses names itself in its own message', () => {
  it.each([
    [
      'a scripted condition with an empty language states that Operaton refuses to deploy it',
      bpmnDoc(
        '    <bpmn:startEvent id="S" />\n' +
          '    <bpmn:userTask id="T" />\n' +
          '    <bpmn:endEvent id="E" />\n' +
          '    <bpmn:sequenceFlow id="Flow_S_T" sourceRef="S" targetRef="T">\n' +
          '      <bpmn:conditionExpression language="">${amount &gt; 1000}</bpmn:conditionExpression>\n' +
          '    </bpmn:sequenceFlow>\n' +
          '    <bpmn:sequenceFlow id="Flow_T_E" sourceRef="T" targetRef="E" />',
      ),
      UnsupportedConditionExpressionError,
      [
        "condition on 'Flow_S_T' cannot be imported: it declares an empty 'language'",
        'note: Operaton refuses to deploy it',
      ].join('\n'),
    ],
    [
      'a script task loading from a scheme Operaton cannot read names the scheme',
      oneStep(
        'Compute',
        '<bpmn:scriptTask id="Compute" scriptFormat="javascript" ' +
          'operaton:resource="file:///opt/check.js" />',
      ),
      UnsupportedExtensionFormError,
      [
        "the Operaton extension content on 'Compute' cannot be imported: the script on 'Compute' loads from unknown scheme 'file://'",
        'note: Operaton loads only classpath:// and deployment:// paths',
      ].join('\n'),
    ],
    [
      'a connector without an id names the connector',
      oneStep(
        'Notify',
        `<bpmn:serviceTask id="Notify">${connector(' ')}</bpmn:serviceTask>`,
      ),
      UnsupportedServiceTaskFormError,
      [
        "service task 'Notify' uses an unsupported execution form: an 'operaton:connector' without a 'connectorId'",
        'note: Operaton refuses to deploy it',
      ].join('\n'),
    ],
    [
      'a class with a result variable beside a connector names the class, not the connector',
      oneStep(
        'NotifyBeta',
        `<bpmn:serviceTask id="NotifyBeta" operaton:class="com.example.Svc" operaton:resultVariable="r">${connector('http-connector')}</bpmn:serviceTask>`,
      ),
      UnsupportedServiceTaskFormError,
      [
        "service task 'NotifyBeta' uses an unsupported execution form: a Java class with a result variable ('operaton:class', 'operaton:resultVariable')",
        "note: Operaton refuses to deploy it with \"'resultVariableName' not supported for serviceTask elements using 'class'\" ('BpmnParse.parseServiceTaskLike')",
      ].join('\n'),
    ],
    [
      'a compensation handler without a boundary event names the handler',
      oneStep(
        'ReserveRoom',
        '<bpmn:serviceTask id="ReserveRoom" operaton:class="com.example.Reserve" />\n' +
          '    <bpmn:serviceTask id="CancelReservation" operaton:class="com.example.Cancel" isForCompensation="true" />',
      ),
      UnsupportedEventFeatureError,
      [
        "element 'CancelReservation' cannot be imported: the compensation handler has no boundary event",
        'note: Operaton never runs it',
        "help: attach it with 'on <step>: compensation { ... }'",
      ].join('\n'),
    ],
    [
      'a compensation association pointing at a non-handler names the boundary and the target',
      oneStep(
        'ReserveRoom',
        COMPENSATED_ROOM + '\n    <bpmn:task id="NotAHandler" />',
        association('NotAHandler'),
      ),
      UnsupportedEventFeatureError,
      [
        "element 'CompensationBoundary' cannot be imported: its association targets 'NotAHandler', which lacks 'isForCompensation=\"true\"'",
        'note: Operaton refuses to deploy it ("compensation boundary catch must be connected to element with isForCompensation=true")',
      ].join('\n'),
    ],
    [
      'bpmn:adHocSubProcess stays refused on engine evidence',
      oneStep(
        'T',
        '<bpmn:adHocSubProcess id="T"><bpmn:userTask id="A" /></bpmn:adHocSubProcess>',
      ),
      UnsupportedElementError,
      "element 'T' of the kind 'bpmn:AdHocSubProcess' cannot be imported\n" +
        SUPPORTED_ELEMENTS_NOTE,
    ],
    [
      'bpmn:complexGateway stays refused on engine evidence',
      oneStep('T', '<bpmn:complexGateway id="T" />'),
      UnsupportedElementError,
      "element 'T' of the kind 'bpmn:ComplexGateway' cannot be imported\n" +
        SUPPORTED_ELEMENTS_NOTE,
    ],
  ] as const)('%s', async (_title, xml, errorClass, message) => {
    expect((await refusalError(xml, errorClass)).message).toBe(message);
  });
});
