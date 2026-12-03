// A field value is an expression when its text holds an unescaped `${` or `#{`
// anywhere, and plain text when every opener is written `\${`. The print
// writes each value in the form that keeps its meaning, the compile writes
// `operaton:expression` or `stringValue` to match, and the field the engine
// evaluates is the field the model had.

import { expect, it } from 'vitest';

import {
  modelerDoc,
  rebuild,
  summaryOf,
  validationOf,
} from './helpers/modeler-rebuild.js';

const plain = (name: string, text: string): string =>
  `<operaton:field name="${name}" stringValue="${text}" />`;
const template = (name: string, text: string): string =>
  `<operaton:field name="${name}"><operaton:expression>${text}</operaton:expression></operaton:field>`;

const process = (task: string): string =>
  [
    '    <bpmn:startEvent id="S" />',
    task,
    '    <bpmn:endEvent id="E" />',
    '    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Step" />',
    '    <bpmn:sequenceFlow id="F2" sourceRef="Step" targetRef="E" />',
  ].join('\n');

/** A mail task, which the engine refuses without a recipient. */
const mail = (...fields: string[]): string =>
  `    <bpmn:serviceTask id="Step" operaton:type="mail"><bpmn:extensionElements>${[plain('to', 'ops@example.com'), ...fields].join('')}</bpmn:extensionElements></bpmn:serviceTask>`;

const TO_PRINTED = '    field to = "ops@example.com"';
const TO_REBUILT: Field = ['to', 'stringValue', 'ops@example.com'];

type Field = [name: string, writtenAs: string, value: string];

/** Every field of the document, in order. */
const fieldsOf = (xml: string): Field[] =>
  [
    ...xml.matchAll(
      /<operaton:field name="([^"]+)"(?: stringValue="([^"]*)")?[^>]*>(?:\s*<operaton:expression>([\s\S]*?)<\/operaton:expression>)?/g,
    ),
  ].map((m) =>
    m[3] === undefined
      ? [m[1]!, 'stringValue', m[2]!]
      : [m[1]!, 'expression', m[3]],
  );

// Red when a value with text around its template reads as plain text (the
// compile then writes `stringValue` and the engine never evaluates it), or a
// text value with a mid-text opener prints unescaped and turns into an
// expression on the way back.
it.each<[title: string, task: string, printed: string[], fields: Field[]]>([
  [
    'mail fields with text around a template, beside plain text',
    mail(
      template('subject', 'Hello ${name}, ticket #{id}'),
      plain('text', 'See the ticket'),
    ),
    [
      TO_PRINTED,
      '    field subject = "Hello ${name}, ticket #{id}"',
      '    field text = "See the ticket"',
    ],
    [
      TO_REBUILT,
      ['subject', 'expression', 'Hello ${name}, ticket #{id}'],
      ['text', 'stringValue', 'See the ticket'],
    ],
  ],
  [
    'a multi-line mail body with a template on each of its lines',
    mail(
      template(
        'html',
        'Dear ${name},\n\nYour order ${order.id} has shipped.\n',
      ),
    ),
    [
      TO_PRINTED,
      '    field html = "Dear ${name},\\n\\nYour order ${order.id} has shipped.\\n"',
    ],
    [
      TO_REBUILT,
      [
        'html',
        'expression',
        'Dear ${name},\n\nYour order ${order.id} has shipped.\n',
      ],
    ],
  ],
  [
    'a text value that holds an opener mid-text, printed escaped',
    mail(plain('text', 'Total ${x} due')),
    [TO_PRINTED, '    field text = "Total \\${x} due"'],
    [TO_REBUILT, ['text', 'stringValue', 'Total ${x} due']],
  ],
  [
    'a field on a listener with text around a template',
    `    <bpmn:userTask id="Step"><bpmn:extensionElements><operaton:executionListener class="org.example.Audit" event="start">${template('note', 'Opened ${id}')}</operaton:executionListener></bpmn:extensionElements></bpmn:userTask>`,
    ['      field note = "Opened ${id}"'],
    [['note', 'expression', 'Opened ${id}']],
  ],
])(
  '%s round trips as the value it was',
  async (_title, task, printed, fields) => {
    const run = await rebuild(modelerDoc(process(task)));

    expect({
      importWarnings: run.importWarnings,
      printed: run.source.split('\n').filter((l) => l.includes('field ')),
      printWarnings: run.printWarnings,
      validation: await validationOf(run.source),
      rebuilt: fieldsOf(run.rebuiltXml),
      comparison: summaryOf(run),
    }).toEqual({
      importWarnings: [],
      printed,
      printWarnings: [],
      validation: [],
      rebuilt: fields,
      comparison: ['same', [['synthesized-ids'], ['derived-name']], []],
    });
  },
);
