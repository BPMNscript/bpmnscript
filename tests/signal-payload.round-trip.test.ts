// A signal throw's payload and the fields a delegate receives travel the whole
// path: import, print, validate, compile, export, re-import. Each row checks
// the slot the rebuilt document writes them in, since Operaton reads a literal
// field and an expression field differently, and a payload only off a thrown
// signal's definition.

import { describe, it, expect } from 'vitest';

import { astToIr, irToXml, xmlToIr } from '@bpmn-script/transform';
import type { ImportWarning } from '@bpmn-script/transform';

import { bpmnDoc } from './helpers/bpmn-doc.js';
import { compareModels } from './helpers/model-equivalence.js';
import type { NormalizationName } from './helpers/model-equivalence.js';
import {
  onlyProcess,
  parseToAst,
  printDsl,
  roundTripTwice,
  validate,
} from './helpers/pipeline.js';

const SIGNAL_ROOT = '  <bpmn:signal id="Sig" name="sig" />\n';

const extension = (children: string): string =>
  `<bpmn:extensionElements>${children}</bpmn:extensionElements>`;

/** `S -> Ev -> E`, where `Ev` is the given intermediate throw. */
const midThrow = (element: string, roots = ''): string =>
  bpmnDoc(
    '    <bpmn:startEvent id="S" />\n' +
      `    ${element}\n` +
      '    <bpmn:endEvent id="E" />\n' +
      '    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Ev" />\n' +
      '    <bpmn:sequenceFlow id="F2" sourceRef="Ev" targetRef="E" />',
    roots,
  );

/** `S -> Ev`, where `Ev` is the given end event. */
const endThrow = (element: string, roots = ''): string =>
  bpmnDoc(
    '    <bpmn:startEvent id="S" />\n' +
      `    ${element}\n` +
      '    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Ev" />',
    roots,
  );

const signalThrow = (tag: string, attrs: string, payload: string): string =>
  `<bpmn:${tag} id="Ev"><bpmn:signalEventDefinition signalRef="Sig"${attrs}>` +
  (payload === '' ? '' : extension(payload)) +
  `</bpmn:signalEventDefinition></bpmn:${tag}>`;

const field = (name: string, slot: string): string =>
  slot.startsWith('<')
    ? `<operaton:field name="${name}">${slot}</operaton:field>`
    : `<operaton:field name="${name}" ${slot} />`;

const expressionChild = (text: string): string =>
  `<operaton:expression>${text}</operaton:expression>`;

const printOf = (vars: string[], ...lines: string[]): string =>
  [
    'process p {',
    ...vars.map((v) => `  var ${v}: any`),
    '  start S',
    ...lines.map((l) => `  ${l}`),
    '}',
    '',
  ].join('\n');

const rewrittenExpression = (field: string, where: string): ImportWarning => ({
  elementId: 'Ev',
  category: 'rewritten',
  message:
    `injected field '${field}' on ${where} is rewritten from an 'expression' attribute or child to a 'stringValue' attribute\n` +
    'note: its text holds no expression, so the delegate reads the same value',
});

/**
 * The first `tag` inside the element `id` of `xml`, one trimmed line per
 * element, so a row states the exact slots Operaton reads.
 */
function writtenBack(xml: string, tag: string, id = 'Ev'): string[] {
  const block = new RegExp(
    `<bpmn:(\\w+)[^>]*?\\sid="${id}"[^>]*>([\\s\\S]*?)</bpmn:\\1>`,
  ).exec(xml);
  const inner = new RegExp(
    `<${tag}\\b[^>]*?/>|<${tag}\\b[\\s\\S]*?</${tag}>`,
  ).exec(block?.[2] ?? '');
  return (inner?.[0] ?? '').split('\n').map((line) => line.trim());
}

async function roundTripOf(xml: string, writtenTag: string) {
  const imported = await xmlToIr(xml);
  const ir = onlyProcess(imported.processes);
  const dsl = printDsl(ir);
  const { diagnostics } = await validate(dsl);
  const rebuiltXml = await irToXml(astToIr(await parseToAst(dsl)));
  const reimported = await xmlToIr(rebuiltXml);
  const comparison = compareModels(ir, onlyProcess(reimported.processes));
  return {
    warnings: imported.warnings,
    print: dsl,
    diagnostics: diagnostics.map((d) => d.message),
    writtenBack: writtenBack(rebuiltXml, writtenTag),
    reimportWarnings: reimported.warnings,
    level: comparison.level,
    normalizations: comparison.normalizations.map((n) => n.names),
  };
}

type Row = readonly [
  title: string,
  xml: string,
  warnings: ImportWarning[],
  print: string,
  writtenBack: string[],
];

// The rebuilt document mints its own flow and signal ids and names each
// element after its id, which the comparison bridges.
const BRIDGED: NormalizationName[][] = [['synthesized-ids'], ['derived-name']];

async function expectCarried(
  [, xml, warnings, print, written]: Row,
  writtenTag: string,
): Promise<void> {
  expect(await roundTripOf(xml, writtenTag)).toEqual({
    warnings,
    print,
    diagnostics: [],
    writtenBack: written,
    reimportWarnings: [],
    level: 'same',
    normalizations: BRIDGED,
  });
}

describe('a process that throws signals with payloads round-trips equivalent and drops nothing Operaton reads', () => {
  it.each<Row>([
    [
      'an intermediate throw delivered asynchronously',
      midThrow(
        signalThrow('intermediateThrowEvent', ' operaton:async="true"', ''),
        SIGNAL_ROOT,
      ),
      [],
      printOf([], 'emit signal Ev("sig", async: true)', 'end E'),
      [
        '<bpmn:signalEventDefinition signalRef="Signal_sig" operaton:async="true" />',
      ],
    ],
    [
      'an end signal passing every local variable',
      endThrow(
        signalThrow(
          'endEvent',
          '',
          '<operaton:in variables="all" local="true" />',
        ),
        SIGNAL_ROOT,
      ),
      [],
      printOf([], 'throw signal Ev("sig") {', '  in local *', '}'),
      [
        '<bpmn:signalEventDefinition signalRef="Signal_sig">',
        '<bpmn:extensionElements>',
        '<operaton:in variables="all" local="true" />',
        '</bpmn:extensionElements>',
        '</bpmn:signalEventDefinition>',
      ],
    ],
    [
      'an intermediate throw passing every variable, then mapping a variable to itself, to another name, and an expression',
      midThrow(
        signalThrow(
          'intermediateThrowEvent',
          '',
          '<operaton:in variables="all" />' +
            '<operaton:in source="amount" target="amount" />' +
            '<operaton:in source="a" target="b" />' +
            '<operaton:in sourceExpression="${a + 1}" target="c" />',
        ),
        SIGNAL_ROOT,
      ),
      [],
      printOf(
        ['a'],
        'emit signal Ev("sig") {',
        '  in *',
        '  in amount',
        '  in b = a',
        '  in c = "${a + 1}"',
        '}',
        'end E',
      ),
      [
        '<bpmn:signalEventDefinition signalRef="Signal_sig">',
        '<bpmn:extensionElements>',
        '<operaton:in variables="all" />',
        '<operaton:in source="amount" target="amount" />',
        '<operaton:in source="a" target="b" />',
        '<operaton:in sourceExpression="${a + 1}" target="c" />',
        '</bpmn:extensionElements>',
        '</bpmn:signalEventDefinition>',
      ],
    ],
    [
      'an end signal whose payload carries a business key',
      endThrow(
        signalThrow('endEvent', '', '<operaton:in businessKey="${orderId}" />'),
        SIGNAL_ROOT,
      ),
      [],
      printOf([], 'throw signal Ev("sig", businessKey: "${orderId}")'),
      [
        '<bpmn:signalEventDefinition signalRef="Signal_sig">',
        '<bpmn:extensionElements>',
        '<operaton:in businessKey="${orderId}" />',
        '</bpmn:extensionElements>',
        '</bpmn:signalEventDefinition>',
      ],
    ],
    [
      'an asynchronous intermediate throw with a business key and a mapping, after an async job',
      midThrow(
        signalThrow(
          'intermediateThrowEvent',
          ' operaton:async="true"',
          '<operaton:in sourceExpression="${total * 2}" target="doubled" />' +
            '<operaton:in businessKey="${orderId}" />',
        ).replace('id="Ev"', 'id="Ev" operaton:asyncBefore="true"'),
        SIGNAL_ROOT,
      ),
      [],
      printOf(
        [],
        'emit signal Ev("sig", async: true, businessKey: "${orderId}", asyncBefore: true) {',
        '  in doubled = "${total * 2}"',
        '}',
        'end E',
      ),
      [
        '<bpmn:signalEventDefinition signalRef="Signal_sig" operaton:async="true">',
        '<bpmn:extensionElements>',
        '<operaton:in businessKey="${orderId}" />',
        '<operaton:in sourceExpression="${total * 2}" target="doubled" />',
        '</bpmn:extensionElements>',
        '</bpmn:signalEventDefinition>',
      ],
    ],
  ])('%s', async (...row) => {
    await expectCarried(row, 'bpmn:signalEventDefinition');
  });
});

describe('fields round-trip in the slot Operaton injects them from', () => {
  const serviceTask = (attrs: string, fields: string): string =>
    midThrow(
      `<bpmn:serviceTask id="Ev" ${attrs}>${extension(fields)}</bpmn:serviceTask>`,
    );
  const thrownMessage = (tag: string, binding: string, fields: string) =>
    `<bpmn:${tag} id="Ev"><bpmn:messageEventDefinition ${binding}>${extension(fields)}</bpmn:messageEventDefinition></bpmn:${tag}>`;

  it.each<readonly [...Row, string]>([
    [
      'a literal stringValue opening with an expression opener stays literal text',
      serviceTask(
        'operaton:class="com.example.D"',
        field('raw', 'stringValue="${x}"'),
      ),
      [],
      printOf(
        [],
        'service Ev(class: "com.example.D") {',
        '  field raw = "\\${x}"',
        '}',
        'end E',
      ),
      [
        '<bpmn:extensionElements>',
        '<operaton:field name="raw" stringValue="${x}" />',
        '</bpmn:extensionElements>',
      ],
      'bpmn:extensionElements',
    ],
    [
      'an expression child holding an expression stays evaluated',
      serviceTask(
        'operaton:class="com.example.D"',
        field('ev', expressionChild('${x}')),
      ),
      [],
      printOf(
        [],
        'service Ev(class: "com.example.D") {',
        '  field ev = "${x}"',
        '}',
        'end E',
      ),
      [
        '<bpmn:extensionElements>',
        '<operaton:field name="ev">',
        '<operaton:expression>${x}</operaton:expression>',
        '</operaton:field>',
        '</bpmn:extensionElements>',
      ],
      'bpmn:extensionElements',
    ],
    [
      'an expression child of plain text returns as the stringValue the delegate reads the same',
      serviceTask(
        'operaton:delegateExpression="${svc}"',
        field('plain', expressionChild('hello')),
      ),
      [rewrittenExpression('plain', "'Ev'")],
      printOf(
        [],
        'service Ev(delegate: "${svc}") {',
        '  field plain = "hello"',
        '}',
        'end E',
      ),
      [
        '<bpmn:extensionElements>',
        '<operaton:field name="plain" stringValue="hello" />',
        '</bpmn:extensionElements>',
      ],
      'bpmn:extensionElements',
    ],
    [
      'a send task with a class binding keeps a literal and an evaluated field apart',
      midThrow(
        `<bpmn:sendTask id="Ev" operaton:class="com.example.Send">${extension(
          field('to', 'stringValue="${who}"') +
            field('body', expressionChild('${text}')),
        )}</bpmn:sendTask>`,
      ),
      [],
      printOf(
        [],
        'send Ev(class: "com.example.Send") {',
        '  field to = "\\${who}"',
        '  field body = "${text}"',
        '}',
        'end E',
      ),
      [
        '<bpmn:extensionElements>',
        '<operaton:field name="to" stringValue="${who}" />',
        '<operaton:field name="body">',
        '<operaton:expression>${text}</operaton:expression>',
        '</operaton:field>',
        '</bpmn:extensionElements>',
      ],
      'bpmn:extensionElements',
    ],
    [
      'a message end sent by a class carries its fields on the message definition',
      endThrow(
        thrownMessage(
          'endEvent',
          'operaton:class="com.example.Send"',
          field('to', 'stringValue="${who}"') +
            field('channel', 'stringValue="mail"'),
        ),
      ),
      [],
      printOf(
        [],
        'throw message Ev(class: "com.example.Send") {',
        '  field to = "\\${who}"',
        '  field channel = "mail"',
        '}',
      ),
      [
        '<bpmn:messageEventDefinition operaton:class="com.example.Send">',
        '<bpmn:extensionElements>',
        '<operaton:field name="to" stringValue="${who}" />',
        '<operaton:field name="channel" stringValue="mail" />',
        '</bpmn:extensionElements>',
        '</bpmn:messageEventDefinition>',
      ],
      'bpmn:messageEventDefinition',
    ],
    [
      'an intermediate message throw sent by a delegate carries an evaluated and a rewritten plain field',
      midThrow(
        thrownMessage(
          'intermediateThrowEvent',
          'operaton:delegateExpression="${sender}"',
          field('body', expressionChild('${text}')) +
            field('channel', expressionChild('mail')),
        ),
      ),
      [rewrittenExpression('channel', "the message definition of 'Ev'")],
      printOf(
        [],
        'emit message Ev(delegate: "${sender}") {',
        '  field body = "${text}"',
        '  field channel = "mail"',
        '}',
        'end E',
      ),
      [
        '<bpmn:messageEventDefinition operaton:delegateExpression="${sender}">',
        '<bpmn:extensionElements>',
        '<operaton:field name="body">',
        '<operaton:expression>${text}</operaton:expression>',
        '</operaton:field>',
        '<operaton:field name="channel" stringValue="mail" />',
        '</bpmn:extensionElements>',
        '</bpmn:messageEventDefinition>',
      ],
      'bpmn:messageEventDefinition',
    ],
    [
      'a shell command of literal text opening with an opener stays the fixed value the shell reads',
      serviceTask(
        'operaton:type="shell"',
        field('command', 'stringValue="${cmd}"'),
      ),
      [],
      printOf(
        [],
        'service Ev(type: "shell") {',
        '  field command = "\\${cmd}"',
        '}',
        'end E',
      ),
      [
        '<bpmn:extensionElements>',
        '<operaton:field name="command" stringValue="${cmd}" />',
        '</bpmn:extensionElements>',
      ],
      'bpmn:extensionElements',
    ],
    [
      'a listener class keeps a literal field opening with an opener',
      midThrow(
        `<bpmn:userTask id="Ev">${extension(
          '<operaton:executionListener event="start" class="com.example.Audit">' +
            field('level', 'stringValue="${lvl}"') +
            '</operaton:executionListener>',
        )}</bpmn:userTask>`,
      ),
      [],
      printOf(
        [],
        'user Ev {',
        '  on start(class: "com.example.Audit") {',
        '    field level = "\\${lvl}"',
        '  }',
        '}',
        'end E',
      ),
      [
        '<bpmn:extensionElements>',
        '<operaton:executionListener event="start" class="com.example.Audit">',
        '<operaton:field name="level" stringValue="${lvl}" />',
        '</operaton:executionListener>',
        '</bpmn:extensionElements>',
      ],
      'bpmn:extensionElements',
    ],
  ])('%s', async (...[title, xml, warnings, print, written, tag]) => {
    await expectCarried([title, xml, warnings, print, written], tag);
  });
});

describe('an authored signal payload and literal field compile to the slots Operaton reads and print back as written', () => {
  it('compiles, re-imports and prints the source unchanged, twice, with the same document each time', async () => {
    const source = printOf(
      ['a'],
      'emit signal Ev("sig", async: true, businessKey: "${key}") {',
      '  in b = a',
      '  in local *',
      '}',
      'service T(class: "com.example.D") {',
      '  field raw = "\\${x}"',
      '  field ev = "${x}"',
      '}',
      'throw message M(class: "com.example.Send") {',
      '  field to = "\\${who}"',
      '}',
    );
    const { xml1, dsl1, xml2, dsl2 } = await roundTripTwice(source);

    expect({
      diagnostics: (await validate(source)).diagnostics.map((d) => d.message),
      prints: [dsl1, dsl2],
      sameDocument: xml2 === xml1,
      signal: writtenBack(xml1, 'bpmn:signalEventDefinition'),
      step: writtenBack(xml1, 'bpmn:extensionElements', 'T'),
      message: writtenBack(xml1, 'bpmn:messageEventDefinition', 'M'),
    }).toEqual({
      diagnostics: [],
      prints: [source, source],
      sameDocument: true,
      signal: [
        '<bpmn:signalEventDefinition signalRef="Signal_sig" operaton:async="true">',
        '<bpmn:extensionElements>',
        '<operaton:in businessKey="${key}" />',
        '<operaton:in source="a" target="b" />',
        '<operaton:in variables="all" local="true" />',
        '</bpmn:extensionElements>',
        '</bpmn:signalEventDefinition>',
      ],
      step: [
        '<bpmn:extensionElements>',
        '<operaton:field name="raw" stringValue="${x}" />',
        '<operaton:field name="ev">',
        '<operaton:expression>${x}</operaton:expression>',
        '</operaton:field>',
        '</bpmn:extensionElements>',
      ],
      message: [
        '<bpmn:messageEventDefinition operaton:class="com.example.Send">',
        '<bpmn:extensionElements>',
        '<operaton:field name="to" stringValue="${who}" />',
        '</bpmn:extensionElements>',
        '</bpmn:messageEventDefinition>',
      ],
    });
  });
});
