// A boundary on an event sub-process is written in the script as a statement
// naming that handler, and a field value with text around a template survives
// the import, the print and the compile.

import { describe, it, expect } from 'vitest';

import { astToIr, irToDsl, xmlToIr } from '@bpmn-script/transform';
import type { BpmnDocument } from '@bpmn-script/transform';
import { Diagnostic } from 'vscode-languageserver-types';

import { compareDocuments } from './helpers/model-equivalence.js';
import { parseToAst, validate } from './helpers/pipeline.js';

const HEAD =
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" ' +
  'xmlns:operaton="http://operaton.org/schema/1.0/bpmn" targetNamespace="http://test">\n' +
  '  <bpmn:error id="Err_Boom" name="BOOM" errorCode="BOOM" />\n' +
  '  <bpmn:error id="Err_Late" name="LATE" errorCode="LATE" />\n';

/** An error handler `handler` with an error boundary on it that ends at `RollbackFailed`. */
function guardedHandler(handler: string): string {
  return (
    HEAD +
    '  <bpmn:process id="P" isExecutable="true" operaton:historyTimeToLive="P30D">\n' +
    '    <bpmn:startEvent id="S" />\n' +
    '    <bpmn:userTask id="Work" operaton:assignee="demo" />\n' +
    '    <bpmn:endEvent id="E" />\n' +
    '    <bpmn:sequenceFlow id="f1" sourceRef="S" targetRef="Work" />\n' +
    '    <bpmn:sequenceFlow id="f2" sourceRef="Work" targetRef="E" />\n' +
    `    <bpmn:subProcess id="${handler}" triggeredByEvent="true">\n` +
    '      <bpmn:startEvent id="Caught"><bpmn:errorEventDefinition errorRef="Err_Boom" /></bpmn:startEvent>\n' +
    '      <bpmn:serviceTask id="Rollback" operaton:class="org.example.Rollback" />\n' +
    '      <bpmn:endEvent id="RolledBack" />\n' +
    '      <bpmn:sequenceFlow id="h1" sourceRef="Caught" targetRef="Rollback" />\n' +
    '      <bpmn:sequenceFlow id="h2" sourceRef="Rollback" targetRef="RolledBack" />\n' +
    '    </bpmn:subProcess>\n' +
    `    <bpmn:boundaryEvent id="Boundary_${handler}_error" attachedToRef="${handler}">\n` +
    '      <bpmn:errorEventDefinition errorRef="Err_Late" />\n' +
    '    </bpmn:boundaryEvent>\n' +
    '    <bpmn:endEvent id="RollbackFailed" />\n' +
    `    <bpmn:sequenceFlow id="b1" sourceRef="Boundary_${handler}_error" targetRef="RollbackFailed" />\n` +
    '  </bpmn:process>\n' +
    '</bpmn:definitions>'
  );
}

const FIELDS =
  HEAD +
  '  <bpmn:process id="P" isExecutable="true" operaton:historyTimeToLive="P30D">\n' +
  '    <bpmn:startEvent id="S" />\n' +
  '    <bpmn:serviceTask id="Mail" operaton:type="mail">\n' +
  '      <bpmn:extensionElements>\n' +
  '        <operaton:field name="to"><operaton:string>ops@example.com</operaton:string></operaton:field>\n' +
  '        <operaton:field name="subject"><operaton:expression>Hello ${name}, ticket #{id}</operaton:expression></operaton:field>\n' +
  '        <operaton:field name="text"><operaton:string>See the ticket</operaton:string></operaton:field>\n' +
  '      </bpmn:extensionElements>\n' +
  '    </bpmn:serviceTask>\n' +
  '    <bpmn:serviceTask id="Notify" operaton:class="org.example.Notify">\n' +
  '      <bpmn:extensionElements>\n' +
  '        <operaton:field name="note"><operaton:string>Total ${x} due</operaton:string></operaton:field>\n' +
  '        <operaton:field name="plain"><operaton:string>Hello</operaton:string></operaton:field>\n' +
  '      </bpmn:extensionElements>\n' +
  '    </bpmn:serviceTask>\n' +
  '    <bpmn:endEvent id="E" />\n' +
  '    <bpmn:sequenceFlow id="f1" sourceRef="S" targetRef="Mail" />\n' +
  '    <bpmn:sequenceFlow id="f2" sourceRef="Mail" targetRef="Notify" />\n' +
  '    <bpmn:sequenceFlow id="f3" sourceRef="Notify" targetRef="E" />\n' +
  '  </bpmn:process>\n' +
  '</bpmn:definitions>';

async function roundTrip(xml: string): Promise<{
  source: string;
  imported: BpmnDocument;
  rebuilt: BpmnDocument;
  errors: string[];
}> {
  const { processes: imported } = await xmlToIr(xml);
  const { source } = irToDsl(imported);
  const rebuilt = astToIr(await parseToAst(source));
  const errors = (await validate(source)).diagnostics.map((d) =>
    Diagnostic.getMessageString(d),
  );
  return { source, imported, rebuilt, errors };
}

describe('a boundary on an event sub-process round trips through its printed name', () => {
  it.each([
    [
      'an id a statement can carry stays the handler name and the comparison is exact',
      'ErrorHandler',
      'ErrorHandler',
    ],
    [
      'an id in minted form is renamed in the script and the comparison re-keys it',
      'EventSubProcess_1',
      'Handler_EventSubProcess_1',
    ],
  ])('%s', async (_title, id, name) => {
    const { source, imported, rebuilt, errors } = await roundTrip(
      guardedHandler(id),
    );

    expect(source.split('\n').filter((line) => /^ {2}on /.test(line))).toEqual([
      `  on error ${name}(BOOM) {`,
      `  on ${name}: error(LATE) {`,
    ]);
    expect(errors).toEqual([]);
    const report = compareDocuments(imported, rebuilt);
    expect(report.differences).toEqual([]);
    expect(report.level).toBe('same');
  });
});

describe('a field value with text around a template round trips as the value it was', () => {
  it('prints the evaluated value raw and the text value escaped, and compares equal', async () => {
    const { source, imported, rebuilt, errors } = await roundTrip(FIELDS);

    expect(
      source.split('\n').filter((line) => line.includes('field ')),
    ).toEqual([
      '    field to = "ops@example.com"',
      '    field subject = "Hello ${name}, ticket #{id}"',
      '    field text = "See the ticket"',
      '    field note = "Total \\${x} due"',
      '    field plain = "Hello"',
    ]);
    expect(errors).toEqual([]);
    const report = compareDocuments(imported, rebuilt);
    expect(report.differences).toEqual([]);
    expect(report.level).toBe('same');
  });
});
