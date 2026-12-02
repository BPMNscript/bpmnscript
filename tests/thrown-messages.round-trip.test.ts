// Operaton never reads the reference of a thrown message, so a throw without a
// name has to survive the whole path: import, print, validate, compile, re-import.

import { describe, it, expect } from 'vitest';

import { astToIr, irToXml, xmlToIr } from '@bpmn-script/transform';

import { bpmnDoc } from './helpers/bpmn-doc.js';
import { compareDocuments } from './helpers/model-equivalence.js';
import {
  parseToAst,
  printDsl,
  onlyProcess,
  roundTripTwice,
  validate,
} from './helpers/pipeline.js';
import { messageRoots } from './helpers/xml-query.js';

const NAMELESS_ROOT = '  <bpmn:message id="M_Blank" />\n';

const endThrow = (attrs: string, roots = ''): string =>
  bpmnDoc(
    '    <bpmn:startEvent id="S" />\n' +
      `    <bpmn:endEvent id="T"><bpmn:messageEventDefinition ${attrs} /></bpmn:endEvent>\n` +
      '    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />',
    roots,
  );

const midThrow = (attrs: string): string =>
  bpmnDoc(
    '    <bpmn:startEvent id="S" />\n' +
      `    <bpmn:intermediateThrowEvent id="T"><bpmn:messageEventDefinition ${attrs} /></bpmn:intermediateThrowEvent>\n` +
      '    <bpmn:endEvent id="E" />\n' +
      '    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />\n' +
      '    <bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="E" />',
  );

const asCamunda = (xml: string): string =>
  xml
    .replace(
      'xmlns:operaton="http://operaton.org/schema/1.0/bpmn"',
      'xmlns:camunda="http://camunda.org/schema/1.0/bpmn"',
    )
    .replaceAll('operaton:', 'camunda:');

const printOf = (...steps: string[]): string =>
  ['process p {', '  start S', ...steps.map((l) => `  ${l}`), '}', ''].join(
    '\n',
  );

const UNBOUND =
  "'emit message T' sends nothing without a 'class', 'expression', 'delegate', 'topic', or 'connector'";

const CAMUNDA_WARNING = {
  elementId: 'p',
  category: 'rewritten',
  message: expect.stringContaining("'camunda' namespace was read"),
};

const NAMELESS_ROOT_WARNING = {
  elementId: 'M_Blank',
  category: 'unreferencedRoot',
  message:
    "message root 'M_Blank' has no name and was not imported\n" +
    'note: without a name it cannot be keyed or represented in the script',
};

const DANGLING_WARNING = {
  elementId: 'T',
  category: 'unmappedConstruct',
  message:
    "the thrown message's reference 'M_Missing' was not imported\n" +
    'note: Operaton never reads the reference of a thrown message',
};

describe('a thrown message without a name', () => {
  it.each([
    [
      'a message end sent by a class',
      endThrow('operaton:class="com.example.Send"'),
      printOf('throw message T(class: "com.example.Send")'),
      [],
      [],
    ],
    [
      'a message end sent by a delegate expression',
      endThrow('operaton:delegateExpression="${sender}"'),
      printOf('throw message T(delegate: "${sender}")'),
      [],
      [],
    ],
    [
      'an intermediate throw sent by an expression',
      midThrow('operaton:expression="${send()}"'),
      printOf('emit message T(expression: "${send()}")', 'end E'),
      [],
      [],
    ],
    [
      'a message end sent by an external task',
      endThrow('operaton:type="external" operaton:topic="notify"'),
      printOf('throw message T(topic: "notify")'),
      [],
      [],
    ],
    [
      'an intermediate throw without an implementation',
      midThrow(''),
      printOf('emit message T', 'end E'),
      [],
      [UNBOUND],
    ],
    [
      "a message end referring to a nameless root, in the 'camunda' spelling",
      asCamunda(
        endThrow(
          'messageRef="M_Blank" operaton:class="com.example.Send"',
          NAMELESS_ROOT,
        ),
      ),
      printOf('throw message T(class: "com.example.Send")'),
      [CAMUNDA_WARNING, NAMELESS_ROOT_WARNING],
      [],
    ],
    [
      'an intermediate throw with a dangling reference',
      midThrow('messageRef="M_Missing"'),
      printOf('emit message T', 'end E'),
      [DANGLING_WARNING],
      [UNBOUND],
    ],
  ])(
    'round-trips to the same model, with only the warnings its source earns: %s',
    async (_title, xml, expectedPrint, warnings, diagnostics) => {
      const original = await xmlToIr(xml);
      const dsl = printDsl(onlyProcess(original.processes));
      const compiled = await irToXml(astToIr(await parseToAst(dsl)));
      const rebuilt = await xmlToIr(compiled);

      expect({
        warnings: original.warnings,
        print: dsl,
        diagnostics: (await validate(dsl)).diagnostics.map((d) => d.message),
        roots: messageRoots(compiled),
        messageRefs: compiled.match(/messageRef=/g),
        level: compareDocuments(original.processes, rebuilt.processes).level,
      }).toEqual({
        warnings,
        print: expectedPrint,
        diagnostics,
        roots: [],
        messageRefs: null,
        level: 'same',
      });
    },
  );

  it.each([
    [
      'a throw and an emit written without a name',
      [
        'emit message Notify(class: "a.B")',
        'throw message(expression: "${done}")',
      ],
      [],
    ],
    [
      'a named and a nameless thrown message in one process',
      ['emit message Notify("Ping")', 'throw message(expression: "${done}")'],
      [{ id: 'Message_Ping', name: 'Ping' }],
    ],
  ])(
    'prints back as written, twice, with exactly the roots of its names: %s',
    async (_title, steps, roots) => {
      const source = printOf(...steps);
      const { xml1, dsl1, xml2, dsl2 } = await roundTripTwice(source);

      expect({
        prints: [dsl1, dsl2],
        roots: [messageRoots(xml1), messageRoots(xml2)],
      }).toEqual({ prints: [source, source], roots: [roots, roots] });
    },
  );
});
