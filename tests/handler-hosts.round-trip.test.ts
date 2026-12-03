// A boundary event on an event sub-process is written in the script as a
// statement that names the handler (`on ErrorHandler: error { }`), so the
// handler carries a name the way every other host does. A handler whose id the
// script cannot spell is renamed, and the comparison re-keys it.

import { expect, it } from 'vitest';

import {
  modelerDoc,
  rebuild,
  summaryOf,
  validationOf,
} from './helpers/modeler-rebuild.js';

const ROOTS =
  '  <bpmn:error id="Err_Boom" name="BOOM" errorCode="BOOM" />\n' +
  '  <bpmn:error id="Err_Late" name="LATE" errorCode="LATE" />\n';

/** An error handler `handler` with an error boundary that ends at `RollbackFailed`. */
const guardedHandler = (handler: string, indent: string): string =>
  [
    `<bpmn:subProcess id="${handler}" triggeredByEvent="true">`,
    '  <bpmn:startEvent id="Caught"><bpmn:errorEventDefinition errorRef="Err_Boom" /></bpmn:startEvent>',
    '  <bpmn:serviceTask id="Rollback" operaton:class="org.example.Rollback" />',
    '  <bpmn:endEvent id="RolledBack" />',
    '  <bpmn:sequenceFlow id="h1" sourceRef="Caught" targetRef="Rollback" />',
    '  <bpmn:sequenceFlow id="h2" sourceRef="Rollback" targetRef="RolledBack" />',
    '</bpmn:subProcess>',
    `<bpmn:boundaryEvent id="Late_${handler}" attachedToRef="${handler}">`,
    '  <bpmn:errorEventDefinition errorRef="Err_Late" />',
    '</bpmn:boundaryEvent>',
    '<bpmn:endEvent id="RollbackFailed" />',
    `<bpmn:sequenceFlow id="b1" sourceRef="Late_${handler}" targetRef="RollbackFailed" />`,
  ]
    .map((line) => indent + line)
    .join('\n');

const inProcess = (handler: string): string =>
  [
    '    <bpmn:startEvent id="S" />',
    '    <bpmn:userTask id="Work" operaton:assignee="demo" />',
    '    <bpmn:endEvent id="E" />',
    '    <bpmn:sequenceFlow id="f1" sourceRef="S" targetRef="Work" />',
    '    <bpmn:sequenceFlow id="f2" sourceRef="Work" targetRef="E" />',
    guardedHandler(handler, '    '),
  ].join('\n');

const inSubProcess = (handler: string): string =>
  [
    '    <bpmn:startEvent id="S" />',
    '    <bpmn:subProcess id="Outer">',
    '      <bpmn:startEvent id="OS" />',
    '      <bpmn:userTask id="Work" operaton:assignee="demo" />',
    '      <bpmn:endEvent id="OE" />',
    '      <bpmn:sequenceFlow id="o1" sourceRef="OS" targetRef="Work" />',
    '      <bpmn:sequenceFlow id="o2" sourceRef="Work" targetRef="OE" />',
    guardedHandler(handler, '      '),
    '    </bpmn:subProcess>',
    '    <bpmn:endEvent id="E" />',
    '    <bpmn:sequenceFlow id="f1" sourceRef="S" targetRef="Outer" />',
    '    <bpmn:sequenceFlow id="f2" sourceRef="Outer" targetRef="E" />',
  ].join('\n');

const MINTED = [['synthesized-ids'], ['derived-name']];

// Red when the printer leaves the name off a handler something attaches to
// (the boundary then has no host to name), or the importer drops the boundary:
// the rebuilt document has no boundary on the handler, or a different one.
it.each<[title: string, body: string, printed: string[], attached: string]>([
  [
    'an error boundary on an error handler at process level',
    inProcess('ErrorHandler'),
    ['  on error ErrorHandler(BOOM) {', '  on ErrorHandler: error(LATE) {'],
    'ErrorHandler',
  ],
  [
    'an error boundary on an error handler inside a sub-process',
    inSubProcess('ErrorHandler'),
    ['    on error ErrorHandler(BOOM) {', '    on ErrorHandler: error(LATE) {'],
    'ErrorHandler',
  ],
  [
    'a handler whose id is in minted form, renamed in the script',
    inProcess('EventSubProcess_1'),
    [
      '  on error Handler_EventSubProcess_1(BOOM) {',
      '  on Handler_EventSubProcess_1: error(LATE) {',
    ],
    'Handler_EventSubProcess_1',
  ],
])(
  '%s round trips with the boundary attached to the handler',
  async (_title, body, printed, attached) => {
    const run = await rebuild(modelerDoc(body, ROOTS));

    expect({
      importWarnings: run.importWarnings,
      printed: run.source.split('\n').filter((l) => /^\s+on .*\{$/.test(l)),
      printWarnings: run.printWarnings,
      validation: await validationOf(run.source),
      attachedTo: [
        ...run.rebuiltXml.matchAll(
          /<bpmn:boundaryEvent [^>]*attachedToRef="([^"]+)"/g,
        ),
      ].map((m) => m[1]),
      comparison: summaryOf(run),
    }).toEqual({
      importWarnings: [],
      printed,
      printWarnings: [],
      validation: [],
      attachedTo: [attached],
      comparison: ['same', MINTED, []],
    });
  },
);
