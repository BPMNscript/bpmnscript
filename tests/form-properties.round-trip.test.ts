// Modeler-style documents whose user tasks and process start carry
// `operaton:formProperty` entries, and whose form fields and external tasks
// carry properties without a value. Each imports, prints, and rebuilds as
// written.

import { describe, expect, it } from 'vitest';

import type {
  ModelComparison,
  NormalizationName,
} from './helpers/model-equivalence.js';
import {
  modelerDoc,
  rebuild,
  summaryOf,
  validationOf,
} from './helpers/modeler-rebuild.js';

const FLOWS =
  '    <bpmn:sequenceFlow id="F1" sourceRef="Begin" targetRef="Review" />\n' +
  '    <bpmn:sequenceFlow id="F2" sourceRef="Review" targetRef="Done" />';

const extension = (content: string) =>
  content === ''
    ? ''
    : `<bpmn:extensionElements>${content}</bpmn:extensionElements>`;

/** A start, a user task and an end, each carrying the extension content given. */
const document = (start: string, review: string, tasks = '') =>
  modelerDoc(
    `    <bpmn:startEvent id="Begin" name="Claim opened">${extension(start)}</bpmn:startEvent>\n` +
      `    <bpmn:userTask id="Review" name="Review the claim" operaton:assignee="demo">${extension(review)}</bpmn:userTask>\n` +
      tasks +
      '    <bpmn:endEvent id="Done" name="Claim closed" />\n' +
      FLOWS,
  );

const headline = (w: { message: string }) => w.message.split('\n')[0];
const tags = (xml: string, tag: string) =>
  xml.match(new RegExp(`<operaton:${tag} [^>]*>`, 'g')) ?? [];

/** Every `form properties { }` block of the print, with its indentation removed. */
function formPropertiesBlocks(source: string): string[] {
  const lines = source.split('\n');
  const blocks: string[] = [];
  lines.forEach((line, start) => {
    if (!line.trim().startsWith('form properties {')) return;
    const indent = line.length - line.trimStart().length;
    const end = lines.findIndex(
      (l, i) => i > start && l === `${' '.repeat(indent)}}`,
    );
    blocks.push(
      lines
        .slice(start, end + 1)
        .map((l) => l.slice(indent))
        .join('\n'),
    );
  });
  return blocks;
}

const IDS: NormalizationName[][] = [['synthesized-ids'], ['derived-name']];

const ALL_ATTRIBUTES =
  '<operaton:formProperty id="amount" name="Loan amount" type="long" required="true" readable="false" writable="false" variable="loanAmount" expression="#{loan.amount}" default="500" />';
const ENUM_PROPERTY =
  '<operaton:formProperty id="plan" name="Plan" type="enum" default="basic">' +
  '<operaton:value id="basic" name="Basic" /><operaton:value id="plus" />' +
  '</operaton:formProperty>';
const DATE_PROPERTY =
  '<operaton:formProperty id="since" type="date" datePattern="dd.MM.yyyy" />';
const UNTYPED_PROPERTY = '<operaton:formProperty id="note" name="Note" />';
const FORM_FIELD =
  '<operaton:formData><operaton:formField id="reason" label="Reason" type="string" /></operaton:formData>';
const YES_OFF =
  '<operaton:formProperty id="agree" type="boolean" required="yes" writable="off" />';

describe('form properties keep every attribute through the round trip', () => {
  it.each<
    [
      title: string,
      xml: string,
      printed: string[],
      importWarnings: string[],
      written: string[],
    ]
  >([
    [
      'a user task with every attribute',
      document('', ALL_ATTRIBUTES),
      [
        'form properties {\n  amount: number "Loan amount" = 500 (required: true, readable: false, writable: false, variable: loanAmount, expression: "#{loan.amount}")\n}',
      ],
      [],
      [ALL_ATTRIBUTES],
    ],
    [
      'an enum with its labelled and bare values on a user task',
      document('', ENUM_PROPERTY),
      [
        'form properties {\n  plan: enum "Plan" = "basic" {\n    basic "Basic"\n    plus\n  }\n}',
      ],
      [],
      [
        '<operaton:formProperty id="plan" name="Plan" type="enum" default="basic">',
      ],
    ],
    [
      'a date pattern on the process start',
      document(DATE_PROPERTY, ''),
      ['form properties {\n  since: date (pattern: "dd.MM.yyyy")\n}'],
      [],
      [
        '<operaton:formProperty id="since" type="date" datePattern="dd.MM.yyyy" />',
      ],
    ],
    [
      'a property without a type is any',
      document('', UNTYPED_PROPERTY),
      ['form properties {\n  note: any "Note"\n}'],
      [],
      [UNTYPED_PROPERTY],
    ],
    [
      'the other spellings of a flag are written back as booleans',
      document('', YES_OFF),
      [
        'form properties {\n  agree: boolean (required: true, writable: false)\n}',
      ],
      [
        "'required=\"yes\"' on form property 'agree' of 'Review' was imported as true",
        "'writable=\"off\"' on form property 'agree' of 'Review' was imported as false",
      ],
      [
        '<operaton:formProperty id="agree" type="boolean" required="true" writable="false" />',
      ],
    ],
  ])('%s', async (_title, xml, printed, importWarnings, written) => {
    const run = await rebuild(xml);

    expect(run.importWarnings.map(headline)).toEqual(importWarnings);
    expect(run.printWarnings).toEqual([]);
    expect(formPropertiesBlocks(run.source)).toEqual(printed);
    expect(await validationOf(run.source)).toEqual([]);
    expect(tags(run.rebuiltXml, 'formProperty')).toEqual(written);
    expect(summaryOf(run)).toEqual(['same' satisfies ModelComparison, IDS, []]);
  });

  it('a form properties block beside a form keeps the form field and the property', async () => {
    const run = await rebuild(document('', FORM_FIELD + UNTYPED_PROPERTY));

    expect(run.importWarnings).toEqual([]);
    expect(run.printWarnings).toEqual([]);
    expect(formPropertiesBlocks(run.source)).toEqual([
      'form properties {\n  note: any "Note"\n}',
    ]);
    expect(await validationOf(run.source)).toEqual([]);
    expect(tags(run.rebuiltXml, 'formField')).toEqual([
      '<operaton:formField id="reason" label="Reason" type="string" />',
    ]);
    expect(tags(run.rebuiltXml, 'formProperty')).toEqual([UNTYPED_PROPERTY]);
    expect(summaryOf(run)).toEqual(['same' satisfies ModelComparison, IDS, []]);
  });
});

const VALUELESS_FIELD =
  '<operaton:formData><operaton:formField id="reason" label="Reason" type="string">' +
  '<operaton:properties><operaton:property id="hint" /><operaton:property id="help" value="Say why" /></operaton:properties>' +
  '</operaton:formField></operaton:formData>';

const EXTERNAL_TASK =
  '    <bpmn:serviceTask id="Charge" name="Charge the card" operaton:type="external" operaton:topic="charge">' +
  '<bpmn:extensionElements><operaton:properties><operaton:property name="gateway" /><operaton:property name="mode" value="live" /></operaton:properties></bpmn:extensionElements>' +
  '</bpmn:serviceTask>\n';

describe('a property without a value keeps its key through the round trip', () => {
  it.each<[title: string, xml: string, printed: string[], written: string[]]>([
    [
      'on a form field',
      document('', VALUELESS_FIELD),
      ['property hint = null', 'property help = "Say why"'],
      [
        '<operaton:property id="hint" />',
        '<operaton:property id="help" value="Say why" />',
      ],
    ],
    [
      'on an external task',
      document('', '', EXTERNAL_TASK).replace(
        'sourceRef="Review" targetRef="Done"',
        'sourceRef="Review" targetRef="Charge" />\n    <bpmn:sequenceFlow id="F3" sourceRef="Charge" targetRef="Done"',
      ),
      ['property gateway = null', 'property mode = "live"'],
      [
        '<operaton:property name="gateway" />',
        '<operaton:property name="mode" value="live" />',
      ],
    ],
  ])('%s', async (_title, xml, printed, written) => {
    const run = await rebuild(xml);

    expect(run.importWarnings).toEqual([]);
    expect(run.printWarnings).toEqual([]);
    expect(
      run.source
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.startsWith('property ')),
    ).toEqual(printed);
    expect(await validationOf(run.source)).toEqual([]);
    expect(tags(run.rebuiltXml, 'property')).toEqual(written);
    expect(summaryOf(run)).toEqual(['same' satisfies ModelComparison, IDS, []]);
  });
});
