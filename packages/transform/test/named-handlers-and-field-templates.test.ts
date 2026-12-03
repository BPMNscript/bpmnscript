import { describe, expect, it } from 'vitest';

import { createModdle, irToXml } from '../src/ir-to-xml.js';
import { xmlToIr } from '../src/xml-to-ir.js';
import type { ImportWarning } from '../src/xml-to-ir.js';
import { UnsupportedEventFeatureError } from '../src/errors.js';
import type {
  BpmnProcess,
  FieldInjection,
  FlowElement,
} from '../src/ir/types.js';
import {
  bpmnDefs,
  extensionElements,
  operatonDoc,
} from './helpers/bpmn-doc.js';
import { expectRefusal } from './helpers/expect-refusal.js';
import { ir } from './helpers/parse.js';
import { byId, onlyProcess } from './helpers/ir-query.js';

const outline = (process: BpmnProcess) =>
  process.flowElements.map((fe) => ({
    id: fe.id,
    ...(fe.kind === 'boundaryEvent' ? { attachedTo: fe.attachedToRef } : {}),
    ...(fe.kind === 'subProcess' && fe.triggeredByEvent === true
      ? { handler: true }
      : {}),
  }));

describe('astToIr: a named handler hosts a boundary', () => {
  const HOST = 'service Work(class: "a.B") end Done ';

  // Red when the handler keeps its minted id (the boundary then points at a
  // host that is no element) or the boundary is lowered before its host.
  it.each([
    [
      'a named handler takes its name as the id of its event sub-process, and a boundary attaches to it',
      `${HOST} on error ErrorHandler { end Rolled } on ErrorHandler: error { end Failed }`,
      [
        { id: 'StartEvent_P' },
        { id: 'Work' },
        { id: 'Done' },
        { id: 'ErrorHandler', handler: true },
        { id: 'Boundary_ErrorHandler_error', attachedTo: 'ErrorHandler' },
        { id: 'Failed' },
      ],
    ],
    [
      'a handler without a name keeps the id minted from its position',
      `${HOST} on error { end Rolled }`,
      [
        { id: 'StartEvent_P' },
        { id: 'Work' },
        { id: 'Done' },
        { id: 'EventSubProcess_P_2', handler: true },
      ],
    ],
  ])('%s', async (_title, body, expected) => {
    const process = await ir(`process P { ${body} }`);
    expect(outline(process)).toEqual(expected);
  });
});

describe('xmlToIr: a boundary on an event sub-process', () => {
  const START_DEFINITION = {
    error: '<bpmn:errorEventDefinition />',
    escalation: '<bpmn:escalationEventDefinition />',
    message: '<bpmn:messageEventDefinition messageRef="M" />',
    signal: '<bpmn:signalEventDefinition signalRef="Sg" />',
    timer:
      '<bpmn:timerEventDefinition><bpmn:timeDuration>PT1H</bpmn:timeDuration></bpmn:timerEventDefinition>',
    condition:
      '<bpmn:conditionalEventDefinition><bpmn:condition>${go}</bpmn:condition></bpmn:conditionalEventDefinition>',
    compensation: '<bpmn:compensateEventDefinition />',
    cancel: '<bpmn:cancelEventDefinition />',
  } as const;

  const doc = (definition: string, attrs: string): string =>
    bpmnDefs`${definition.includes('messageRef') ? '  <bpmn:message id="M" name="Ping" />\n' : ''}${definition.includes('signalRef') ? '  <bpmn:signal id="Sg" name="Alarm" />\n' : ''}  <bpmn:process id="p" isExecutable="true" xmlns:operaton="http://operaton.org/schema/1.0/bpmn" operaton:historyTimeToLive="P30D">
    <bpmn:startEvent id="S" />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />
    <bpmn:subProcess id="Handler" triggeredByEvent="true">
      <bpmn:startEvent id="HStart"><bpmn:errorEventDefinition /></bpmn:startEvent>
      <bpmn:endEvent id="HEnd" />
      <bpmn:sequenceFlow id="HF" sourceRef="HStart" targetRef="HEnd" />
    </bpmn:subProcess>
    <bpmn:boundaryEvent id="B" attachedToRef="Handler" ${attrs}>${definition}</bpmn:boundaryEvent>
${definition.includes('compensateEventDefinition') ? '' : '    <bpmn:endEvent id="BE" />\n    <bpmn:sequenceFlow id="F2" sourceRef="B" targetRef="BE" />\n'}  </bpmn:process>`;

  // Red when an event sub-process is left out of the host map (every row then
  // refuses as "does not name an activity") or when the compensation refusal
  // is dropped.
  it.each([
    ['an interrupting error boundary', 'error', '', { kind: 'error' }],
    [
      'an interrupting escalation boundary',
      'escalation',
      '',
      { kind: 'escalation' },
    ],
    [
      'an interrupting message boundary',
      'message',
      '',
      { kind: 'message', messageName: 'Ping' },
    ],
    [
      'a non-interrupting signal boundary',
      'signal',
      'cancelActivity="false"',
      { kind: 'signal', signalName: 'Alarm' },
    ],
    [
      'an interrupting timer boundary',
      'timer',
      '',
      { kind: 'timer', timerKind: 'duration', expression: 'PT1H' },
    ],
    [
      'a non-interrupting condition boundary',
      'condition',
      'cancelActivity="false"',
      { kind: 'conditional', condition: '${go}' },
    ],
  ] as const)(
    '%s imports with the handler as its host',
    async (_t, trigger, attrs, definition) => {
      const { processes, warnings } = await xmlToIr(
        doc(START_DEFINITION[trigger], attrs),
      );
      expect(warnings).toEqual([]);
      expect(byId(onlyProcess(processes), 'B')).toEqual({
        kind: 'boundaryEvent',
        id: 'B',
        attachedToRef: 'Handler',
        eventDefinition: definition,
        ...(attrs === '' ? {} : { cancelActivity: false }),
      });
    },
  );

  it.each([
    [
      'a compensation boundary on an event sub-process is refused, since the engine behaviour is unverified',
      'compensation',
      /compensation boundary event attaches to 'Handler', an event sub-process/,
    ],
    [
      'a cancel boundary on an event sub-process keeps its refusal',
      'cancel',
      /cancel boundary event attaches to 'Handler', an event sub-process/,
    ],
  ] as const)('%s', async (_title, trigger, detail) => {
    await expectRefusal(
      xmlToIr(doc(START_DEFINITION[trigger], '')),
      UnsupportedEventFeatureError,
      detail,
    );
  });
});

describe('irToXml: a boundary on an event sub-process', () => {
  // Red when the layout leaves the boundary without a shape or off its host.
  it('writes the boundary on its event sub-process with a shape on the host', async () => {
    const process = await ir(
      'process P { service Work(class: "a.B") on error ErrorHandler { end Rolled } on ErrorHandler: error { end Failed } }',
    );
    const xml = await irToXml([process]);
    const { rootElement, warnings } = await createModdle().fromXML(xml);
    expect(warnings).toEqual([]);

    const defs = rootElement as unknown as {
      rootElements: {
        flowElements: { id: string; attachedToRef?: { id: string } }[];
      }[];
      diagrams: {
        plane: {
          planeElement: {
            $type: string;
            bpmnElement?: { id: string };
            bounds?: { x: number; y: number; width: number; height: number };
          }[];
        };
      }[];
    };
    const boundary = defs.rootElements[0]!.flowElements.find(
      (fe) => fe.id === 'Boundary_ErrorHandler_error',
    );
    expect(boundary?.attachedToRef?.id).toBe('ErrorHandler');

    const bounds = (id: string) =>
      defs.diagrams[0]!.plane.planeElement.find(
        (el) => el.$type === 'bpmndi:BPMNShape' && el.bpmnElement?.id === id,
      )?.bounds;
    const host = bounds('ErrorHandler')!;
    const edge = bounds('Boundary_ErrorHandler_error')!;
    expect({
      centreInsideHostColumns:
        edge.x + edge.width / 2 >= host.x &&
        edge.x + edge.width / 2 <= host.x + host.width,
      centreOnHostRows:
        edge.y + edge.height / 2 >= host.y &&
        edge.y + edge.height / 2 <= host.y + host.height,
    }).toEqual({ centreInsideHostColumns: true, centreOnHostRows: true });
  });
});

describe('a field value with text around a template', () => {
  const field = (attrs: string, body = ''): string =>
    body === ''
      ? `        <operaton:field ${attrs} />`
      : `        <operaton:field ${attrs}>${body}</operaton:field>`;
  // The mail behaviour refuses a task without a recipient and a body.
  const MAIL_BASE = [
    field('name="to" stringValue="ops@example.com"'),
    field('name="html" stringValue="Hi"'),
  ].join('\n');
  const MAIL_BASE_FIELDS = [
    { name: 'to', value: 'ops@example.com' },
    { name: 'html', value: 'Hi' },
  ];
  const mailTask = (fields: string): string =>
    operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:serviceTask id="T" operaton:type="mail">${extensionElements(`${MAIL_BASE}\n${fields}`)}</bpmn:serviceTask>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />
    <bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="E" />`;
  const listener = (fields: string): string =>
    operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:userTask id="T">${extensionElements(
      `<operaton:executionListener class="a.L" event="start">\n${fields}\n</operaton:executionListener>`,
    )}</bpmn:userTask>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />
    <bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="E" />`;

  const importedFields = async (
    xml: string,
  ): Promise<{ fields: FieldInjection[]; warnings: ImportWarning[] }> => {
    const { processes, warnings } = await xmlToIr(xml);
    const node = byId(onlyProcess(processes), 'T') as Extract<
      FlowElement,
      { kind: 'serviceTask' | 'userTask' }
    >;
    const binding =
      node.kind === 'serviceTask'
        ? node.binding
        : node.executionListeners?.[0]?.binding;
    return {
      fields:
        binding !== undefined && 'fields' in binding
          ? (binding.fields ?? [])
          : [],
      warnings,
    };
  };

  // Red when the importer drops a slot that holds an opener after text, sets
  // `literal` on an evaluated one, or the exporter picks the slot by the
  // leading opener alone.
  it.each([
    [
      'an expression child with text before the template imports as the expression it is',
      mailTask(
        field(
          'name="subject"',
          '<operaton:expression>Hello ${name}</operaton:expression>',
        ),
      ),
      [...MAIL_BASE_FIELDS, { name: 'subject', value: 'Hello ${name}' }],
      '<operaton:expression>Hello ${name}</operaton:expression>',
    ],
    [
      'an expression attribute imports the same, and a listener field takes it too',
      listener(field('name="subject" expression="Re: ${topic}"')),
      [{ name: 'subject', value: 'Re: ${topic}' }],
      '<operaton:expression>Re: ${topic}</operaton:expression>',
    ],
    [
      'a pretty-printed expression body keeps its newline and indentation',
      mailTask(
        field(
          'name="text"',
          '\n          <operaton:expression>\n            ${report}\n          </operaton:expression>\n        ',
        ),
      ),
      [
        ...MAIL_BASE_FIELDS,
        { name: 'text', value: '\n            ${report}\n          ' },
      ],
      '<operaton:expression>\n            ${report}\n          </operaton:expression>',
    ],
    [
      'a stringValue holding a template after text stays literal text and exports as the stringValue',
      mailTask(field('name="subject" stringValue="Total ${x}"')),
      [
        ...MAIL_BASE_FIELDS,
        { name: 'subject', value: 'Total ${x}', literal: true },
      ],
      'stringValue="Total ${x}"',
    ],
  ] as const)('%s', async (_title, xml, expectedFields, exported) => {
    const { fields, warnings } = await importedFields(xml);
    expect(warnings).toEqual([]);
    expect(fields).toEqual(expectedFields);

    const { processes } = await xmlToIr(xml);
    expect(await irToXml(processes)).toContain(exported);
  });

  it('a shell field with text around a template is refused, since the shell behaviour reads every field as fixed text', async () => {
    await expectRefusal(
      xmlToIr(
        operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:serviceTask id="T" operaton:type="shell">${extensionElements(
      `${field('name="command" stringValue="echo"')}\n${field('name="arg1"', '<operaton:expression>hi ${name}</operaton:expression>')}`,
    )}</bpmn:serviceTask>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />
    <bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="E" />`,
      ),
      Error,
      /arg1/,
    );
  });

  // Red when a quoted value is not classified by whether its opener was
  // escaped in the source.
  it.each([
    [
      'text before a template compiles to the expression',
      'field subject = "Hello ${name}"',
      { name: 'subject', value: 'Hello ${name}' },
    ],
    [
      'a raw template compiles to the expression',
      'field subject = "${greeting}"',
      { name: 'subject', value: '${greeting}' },
    ],
    [
      'an escaped opener after text compiles to literal text',
      'field subject = "Hello \\${name}"',
      { name: 'subject', value: 'Hello ${name}', literal: true },
    ],
    [
      'an escaped leading opener compiles to literal text',
      'field subject = "\\${name} here"',
      { name: 'subject', value: '${name} here', literal: true },
    ],
    [
      'an escaped opener before a real one compiles to the expression that keeps the escape',
      'field subject = "\\${a}-${b}"',
      { name: 'subject', value: '\\${a}-${b}' },
    ],
    [
      'a real opener before an escaped one compiles to the expression that keeps the escape',
      'field subject = "${a}-\\#{b}"',
      { name: 'subject', value: '${a}-\\#{b}' },
    ],
    [
      'text with no opener compiles to a plain value',
      'field subject = "Hello"',
      { name: 'subject', value: 'Hello' },
    ],
  ])('%s', async (_title, line, expected) => {
    const process = await ir(
      `process P { service M(type: "mail") { ${line} } }`,
    );
    const node = byId(process, 'M') as Extract<
      FlowElement,
      { kind: 'serviceTask' }
    >;
    expect(node.binding).toEqual({
      kind: 'builtin',
      type: 'mail',
      fields: [expected],
    });
  });
});
