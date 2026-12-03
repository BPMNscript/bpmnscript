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
import { roundTrip, validationErrors } from './helpers/pipeline.js';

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

// Red when one escaped opener makes the whole field plain text: the compile
// then writes `stringValue` and the engine never evaluates `${b}`.
it('a field that escapes one opener and evaluates another compiles to the expression and prints back', async () => {
  const run = await roundTrip(
    [
      'process p {',
      '  service Step(type: "mail") {',
      '    field to = "ops@example.com"',
      '    field text = "Hi"',
      '    field subject = "\\${a}-${b}"',
      '  }',
      '}',
    ].join('\n'),
  );

  expect({
    rebuilt: fieldsOf(run.xml),
    printed: run.dsl.split('\n').filter((l) => l.includes('field subject')),
    errors: await validationErrors(run.dsl),
  }).toEqual({
    rebuilt: [
      TO_REBUILT,
      ['text', 'stringValue', 'Hi'],
      ['subject', 'expression', '\\${a}-${b}'],
    ],
    printed: ['    field subject = "\\\\${a}-${b}"'],
    errors: [],
  });
});

// The engine evaluates an error declaration's message, so a template in it is
// written as it stands and `\${` is the text escape, as in a field. Red when
// the print escapes a leading opener (the written template then reads back as
// text) or the compile drops the backslash of an escaped one (the engine then
// evaluates it).
it.each<[title: string, written: string, message: string]>([
  ['a template alone', 'message: "${reason}"', '${reason}'],
  [
    'text around a template',
    'message: "Failed: ${reason}"',
    'Failed: ${reason}',
  ],
  [
    'an escaped opener, which the engine keeps as text',
    'message: "\\${reason}"',
    '\\${reason}',
  ],
  [
    'an escaped opener beside a template',
    'message: "\\${a}-${b}"',
    '\\${a}-${b}',
  ],
])(
  'an error message with %s reaches the engine as written and prints back',
  async (_title, written, message) => {
    const run = await roundTrip(
      `process p { error BOOM(${written}) user A throw error(BOOM) }`,
    );

    expect({
      declared: run.ir1.errorDecls,
      exported: /operaton:errorMessage="([^"]*)"/.exec(run.xml)?.[1],
      reimported: run.ir3.errorDecls,
      printed: run.dsl.split('\n').filter((l) => l.includes('error BOOM')),
      errors: await validationErrors(run.dsl),
    }).toEqual({
      declared: [{ name: 'BOOM', code: 'BOOM', message }],
      exported: message,
      reimported: [{ name: 'BOOM', code: 'BOOM', message }],
      printed: [`  error BOOM(message: "${message.replace(/\\/g, '\\\\')}")`],
      errors: [],
    });
  },
);
