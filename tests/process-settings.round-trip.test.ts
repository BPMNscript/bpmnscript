import { describe, it, expect } from 'vitest';

import { NO_HISTORY_TIME_TO_LIVE_MESSAGE } from '@bpmn-script/language';
import { astToIr, irToXml, LayoutError, xmlToIr } from '@bpmn-script/transform';

import { bpmnDoc } from './helpers/bpmn-doc.js';
import { compareModels } from './helpers/model-equivalence.js';
import { normalizeIr } from './helpers/normalize-ir.js';
import {
  onlyProcess,
  parseToAst,
  printDsl,
  roundTrip,
  validate,
} from './helpers/pipeline.js';
import { elementById } from './helpers/ir-query.js';
import { roundTripFixture } from './helpers/round-trip-fixture.js';

const rt = roundTripFixture('process-settings', {
  dslPrimeFrom: 'generated',
  importPath: true,
  recompile: 'clean',
});

it('the import prints the frozen XML back to the source unchanged', async () => {
  expect(printDsl(onlyProcess((await xmlToIr(rt.frozenXml)).processes))).toBe(
    rt.fixtureSrc,
  );
});

// `S -> E`, with the start's attributes and children and the process's leading children.
const startToEnd = (startAttrs = '', startChildren = '', leading = '') =>
  bpmnDoc(
    leading +
      `    <bpmn:startEvent id="S" ${startAttrs}>${startChildren}</bpmn:startEvent>\n` +
      '    <bpmn:endEvent id="E" />\n' +
      '    <bpmn:sequenceFlow id="Flow_S_E" sourceRef="S" targetRef="E" />',
  );

const extension = (children: string) =>
  `<bpmn:extensionElements>${children}</bpmn:extensionElements>`;
const field = (id: string) => `<operaton:formField id="${id}" type="string" />`;
const keyForm = extension(
  `<operaton:formData businessKey="key">${field('key')}${field('note')}</operaton:formData>`,
);
const io = (params: string) =>
  extension(`<operaton:inputOutput>${params}</operaton:inputOutput>`);
const inputParam = (name: string, value: string) =>
  `<operaton:inputParameter name="${name}">${value}</operaton:inputParameter>`;
const outputParam = (name: string, value: string) =>
  `<operaton:outputParameter name="${name}">${value}</operaton:outputParameter>`;
const SIGNAL_ROOT = '  <bpmn:signal id="Sig" name="sig" />\n';
const MESSAGE_ROOT = '  <bpmn:message id="M" name="m" />\n';

/** `S -> Ev -> E` for the intermediate event `element`. */
const between = (element: string, roots: string) =>
  bpmnDoc(
    '    <bpmn:startEvent id="S" />\n' +
      `    ${element}\n` +
      '    <bpmn:endEvent id="E" />\n' +
      '    <bpmn:sequenceFlow id="Flow_S_Ev" sourceRef="S" targetRef="Ev" />\n' +
      '    <bpmn:sequenceFlow id="Flow_Ev_E" sourceRef="Ev" targetRef="E" />',
    roots,
  );

async function rebuild(xml: string) {
  const imported = await xmlToIr(xml);
  const dsl = printDsl(onlyProcess(imported.processes));
  const rebuilt = onlyProcess(astToIr(await parseToAst(dsl)));
  const rebuiltXml = await irToXml([rebuilt]).catch((e: unknown) => {
    if (e instanceof LayoutError) return e.xml;
    throw e;
  });
  const reimported = await xmlToIr(rebuiltXml);
  return {
    warnings: imported.warnings,
    dsl,
    rebuiltXml,
    secondDsl: printDsl(onlyProcess(reimported.processes)),
    comparison: compareModels(
      onlyProcess(imported.processes),
      onlyProcess(reimported.processes),
    ),
  };
}

describe('each carried setting survives an XML-first round trip with the same model', () => {
  it.each([
    [
      'process listeners: a class with a field, an expression and a script',
      startToEnd(
        '',
        '',
        `    ${extension(
          '<operaton:executionListener event="start" class="com.example.Audit"><operaton:field name="level" stringValue="info" /></operaton:executionListener>' +
            '<operaton:executionListener event="end" expression="${audit.done(execution)}" />' +
            '<operaton:executionListener event="start"><operaton:script scriptFormat="groovy">println 1</operaton:script></operaton:executionListener>',
        )}\n`,
      ),
      [
        [
          '      <operaton:executionListener event="start" class="com.example.Audit">',
          '        <operaton:field name="level" stringValue="info" />',
          '      </operaton:executionListener>',
          '      <operaton:executionListener event="end" expression="${audit.done(execution)}" />',
          '      <operaton:executionListener event="start">',
          '        <operaton:script scriptFormat="groovy">println 1</operaton:script>',
          '      </operaton:executionListener>',
        ].join('\n'),
      ],
    ],
    [
      'process priorities, a number and an expression',
      startToEnd().replace(
        '<bpmn:process id="p"',
        '<bpmn:process id="p" operaton:jobPriority="10" operaton:taskPriority="${priority}"',
      ),
      ['operaton:jobPriority="10" operaton:taskPriority="${priority}"'],
    ],
    [
      'a form key on the start',
      startToEnd('operaton:formKey="embedded:app:forms/start.html"'),
      ['operaton:formKey="embedded:app:forms/start.html"'],
    ],
    [
      'an empty form key on the start and on a user task',
      bpmnDoc(
        '    <bpmn:startEvent id="S" operaton:formKey="" />\n' +
          '    <bpmn:userTask id="T" operaton:formKey="" />\n' +
          '    <bpmn:endEvent id="E" />\n' +
          '    <bpmn:sequenceFlow id="Flow_S_T" sourceRef="S" targetRef="T" />\n' +
          '    <bpmn:sequenceFlow id="Flow_T_E" sourceRef="T" targetRef="E" />',
      ),
      [
        '<bpmn:startEvent id="S" operaton:formKey="">',
        '<bpmn:userTask id="T" name="T" operaton:formKey="">',
      ],
    ],
    [
      'an empty form reference with a binding on the start',
      startToEnd('operaton:formRef="" operaton:formRefBinding="latest"'),
      ['operaton:formRef="" operaton:formRefBinding="latest"'],
    ],
    [
      'a form reference pinned to a version on the start',
      startToEnd(
        'operaton:formRef="start-form" operaton:formRefBinding="version" operaton:formRefVersion="3"',
      ),
      [
        'operaton:formRef="start-form" operaton:formRefBinding="version" operaton:formRefVersion="3"',
      ],
    ],
    [
      'a business key field on a start form and on a user task form',
      bpmnDoc(
        `    <bpmn:startEvent id="S">${keyForm}</bpmn:startEvent>\n` +
          `    <bpmn:userTask id="T">${keyForm}</bpmn:userTask>\n` +
          '    <bpmn:endEvent id="E" />\n' +
          '    <bpmn:sequenceFlow id="Flow_S_T" sourceRef="S" targetRef="T" />\n' +
          '    <bpmn:sequenceFlow id="Flow_T_E" sourceRef="T" targetRef="E" />',
      ),
      [
        '<bpmn:startEvent id="S">\n      <bpmn:extensionElements>\n        <operaton:formData businessKey="key">',
        '<bpmn:userTask id="T" name="T">\n      <bpmn:extensionElements>\n        <operaton:formData businessKey="key">',
      ],
    ],
    [
      'an end event input',
      bpmnDoc(
        '    <bpmn:startEvent id="S" />\n' +
          `    <bpmn:endEvent id="E">${io(inputParam('a', '1'))}</bpmn:endEvent>\n` +
          '    <bpmn:sequenceFlow id="Flow_S_E" sourceRef="S" targetRef="E" />',
      ),
      ['<operaton:inputParameter name="a">1</operaton:inputParameter>'],
    ],
    [
      'an intermediate signal throw input and output',
      between(
        `<bpmn:intermediateThrowEvent id="Ev">${io(inputParam('a', '1') + outputParam('b', '2'))}<bpmn:signalEventDefinition signalRef="Sig" /></bpmn:intermediateThrowEvent>`,
        SIGNAL_ROOT,
      ),
      [
        '<operaton:inputParameter name="a">1</operaton:inputParameter>',
        '<operaton:outputParameter name="b">2</operaton:outputParameter>',
      ],
    ],
    [
      'an intermediate message catch output',
      between(
        `<bpmn:intermediateCatchEvent id="Ev">${io(outputParam('b', '2'))}<bpmn:messageEventDefinition messageRef="M" /></bpmn:intermediateCatchEvent>`,
        MESSAGE_ROOT,
      ),
      ['<operaton:outputParameter name="b">2</operaton:outputParameter>'],
    ],
  ])('%s', async (_title, xml, fragments) => {
    const run = await rebuild(xml);
    expect(run.warnings).toEqual([]);
    expect((await validate(run.dsl)).diagnostics).toEqual([]);
    // Every original here leaves the process unnamed.
    expect({
      ...run.comparison,
      normalizations: run.comparison.normalizations.map((n) => n.names),
    }).toEqual({
      level: 'same',
      normalizations: [['derived-name']],
      differences: [],
    });
    expect(
      fragments.filter((fragment) => !run.rebuiltXml.includes(fragment)),
    ).toEqual([]);
    expect(run.secondDsl).toBe(run.dsl);
  });

  it('a race-branch catch input rebuilds canonically, differing in minted ids and element order only', async () => {
    const run = await rebuild(
      bpmnDoc(
        '    <bpmn:startEvent id="S" />\n' +
          '    <bpmn:eventBasedGateway id="G" />\n' +
          `    <bpmn:intermediateCatchEvent id="Left">${io(inputParam('seed', '1'))}<bpmn:signalEventDefinition signalRef="Sig" /></bpmn:intermediateCatchEvent>\n` +
          '    <bpmn:intermediateCatchEvent id="Right"><bpmn:timerEventDefinition><bpmn:timeDuration>PT1H</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:intermediateCatchEvent>\n' +
          '    <bpmn:endEvent id="E1" />\n' +
          '    <bpmn:endEvent id="E2" />\n' +
          '    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="G" />\n' +
          '    <bpmn:sequenceFlow id="F2" sourceRef="G" targetRef="Left" />\n' +
          '    <bpmn:sequenceFlow id="F3" sourceRef="G" targetRef="Right" />\n' +
          '    <bpmn:sequenceFlow id="F4" sourceRef="Left" targetRef="E1" />\n' +
          '    <bpmn:sequenceFlow id="F5" sourceRef="Right" targetRef="E2" />',
        SIGNAL_ROOT,
      ),
    );
    expect(run.warnings).toEqual([]);
    expect([
      run.comparison.level,
      run.comparison.normalizations.map((n) => n.names),
      run.comparison.differences,
    ]).toEqual([
      'canonical',
      [['synthesized-ids'], ['element-order'], ['derived-name']],
      [],
    ]);
    expect(run.rebuiltXml).toContain(
      '<operaton:inputParameter name="seed">1</operaton:inputParameter>',
    );
    expect(run.secondDsl).toBe(run.dsl);
  });
});

it('a process without a history time to live round-trips without one', async () => {
  const run = await rebuild(
    startToEnd().replace(' operaton:historyTimeToLive="P30D"', ' name="Order"'),
  );
  expect(run.warnings).toEqual([]);
  expect(run.dsl.split('\n')[0]).toBe(
    'process p(label: "Order", historyTimeToLive: none) {',
  );
  expect(
    (await validate(run.dsl)).diagnostics.map((d) =>
      typeof d.message === 'string' ? d.message : d.message.value,
    ),
  ).toEqual([NO_HISTORY_TIME_TO_LIVE_MESSAGE]);
  expect(run.comparison).toEqual({
    level: 'same',
    normalizations: [],
    differences: [],
  });
  expect(run.rebuiltXml).not.toContain('historyTimeToLive');
  expect(run.secondDsl).toBe(run.dsl);
});

it('a start form reference pinned to a version survives both directions', async () => {
  const source = `process p {
  start S(formRef: "start-form", version: 3)
  end E
}
`;
  const run = await roundTrip(source);
  const attributes =
    'operaton:formRef="start-form" operaton:formRefBinding="version" operaton:formRefVersion="3"';
  expect(run.xml).toContain(attributes);
  expect(run.warnings).toEqual([]);
  expect(run.dsl).toBe(source);
  expect((await validate(run.dsl)).diagnostics).toEqual([]);
  expect(normalizeIr(run.ir3)).toEqual(normalizeIr(run.ir1));
  expect(elementById(run.ir2, 'S')).toMatchObject({
    kind: 'startEvent',
    formRef: { key: 'start-form', binding: { kind: 'version', version: '3' } },
  });
});
