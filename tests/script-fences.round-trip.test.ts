// Modeler-style documents whose scripts hold runs of backticks. The printer
// opens each script with the shortest fence whose length no run in the body
// has, and the rebuild carries the body byte for byte.

import { describe, expect, it } from 'vitest';

import type { NormalizationName } from './helpers/model-equivalence.js';
import {
  modelerDoc,
  rebuild,
  summaryOf,
  validationOf,
} from './helpers/modeler-rebuild.js';

const FLOWS = (conditioned: string) =>
  '    <bpmn:sequenceFlow id="F1" sourceRef="Begin" targetRef="Review" />\n' +
  conditioned;

const START = '    <bpmn:startEvent id="Begin" name="Claim opened" />\n';
const END = '    <bpmn:endEvent id="Done" name="Claim closed" />\n';
const REVIEW =
  '    <bpmn:userTask id="Review" name="Review the claim" operaton:assignee="demo" />\n';

/** A script task whose body is the given text. */
const scriptTask = (body: string) =>
  modelerDoc(
    START +
      `    <bpmn:scriptTask id="Calc" name="Calculate the claim" scriptFormat="javascript"><bpmn:script>${body}</bpmn:script></bpmn:scriptTask>\n` +
      END +
      '    <bpmn:sequenceFlow id="F1" sourceRef="Begin" targetRef="Calc" />\n' +
      '    <bpmn:sequenceFlow id="F2" sourceRef="Calc" targetRef="Done" />',
  );

/** A user task with a start listener whose script is the given text. */
const listenerScript = (body: string) =>
  modelerDoc(
    START +
      `    <bpmn:userTask id="Review" name="Review the claim" operaton:assignee="demo"><bpmn:extensionElements><operaton:executionListener event="start"><operaton:script scriptFormat="javascript">${body}</operaton:script></operaton:executionListener></bpmn:extensionElements></bpmn:userTask>\n` +
      END +
      FLOWS(
        '    <bpmn:sequenceFlow id="F2" sourceRef="Review" targetRef="Done" />',
      ),
  );

/** An if whose condition is a script of the given text. */
const scriptCondition = (body: string) =>
  modelerDoc(
    START +
      '    <bpmn:exclusiveGateway id="Split" default="F4" />\n' +
      REVIEW +
      '    <bpmn:userTask id="Archive" name="Archive the claim" operaton:assignee="demo" />\n' +
      '    <bpmn:exclusiveGateway id="Merge" />\n' +
      END +
      '    <bpmn:sequenceFlow id="F1" sourceRef="Begin" targetRef="Split" />\n' +
      `    <bpmn:sequenceFlow id="F2" sourceRef="Split" targetRef="Review"><bpmn:conditionExpression xsi:type="bpmn:tFormalExpression" language="javascript">${body}</bpmn:conditionExpression></bpmn:sequenceFlow>\n` +
      '    <bpmn:sequenceFlow id="F4" sourceRef="Split" targetRef="Archive" />\n' +
      '    <bpmn:sequenceFlow id="F5" sourceRef="Review" targetRef="Merge" />\n' +
      '    <bpmn:sequenceFlow id="F6" sourceRef="Archive" targetRef="Merge" />\n' +
      '    <bpmn:sequenceFlow id="F7" sourceRef="Merge" targetRef="Done" />',
  );

const FENCE = /`{3,}javascript/g;
const IDS: NormalizationName[][] = [['synthesized-ids'], ['derived-name']];
const IDS_ORDER: NormalizationName[][] = [
  ['synthesized-ids'],
  ['element-order'],
  ['derived-name'],
];

const hosts: [
  host: string,
  build: (body: string) => string,
  normalizations: NormalizationName[][],
][] = [
  ['a script task', scriptTask, IDS],
  ['a listener script', listenerScript, IDS],
  ['a script condition', scriptCondition, IDS_ORDER],
];

const bodies: [body: string, fence: string][] = [
  ['const fence = "```";', '````'],
  ['const fence = "````";', '```'],
  ['const fence = "`````";', '```'],
  ['const a = "```"; const b = "````";', '`````'],
  ['const a = "```"; const b = "````"; const c = "`````";', '``````'],
];

describe('a script holding backticks is fenced by the shortest fence no run in it matches', () => {
  it.each(
    hosts.flatMap(([host, build, normalizations]) =>
      bodies.map(
        ([body, fence]) =>
          [
            `${host} holding ${[...body.matchAll(/`+/g)].map((m) => m[0].length).join(', ')} backticks in a row`,
            build(body),
            body,
            fence,
            normalizations,
          ] as const,
      ),
    ),
  )('%s', async (_title, xml, body, fence, normalizations) => {
    const run = await rebuild(xml);

    expect(run.importWarnings).toEqual([]);
    expect(run.printWarnings).toEqual([]);
    expect(run.source.match(FENCE)).toEqual([`${fence}javascript`]);
    expect(await validationOf(run.source)).toEqual([]);
    expect(run.rebuiltXml).toContain(body);
    expect(summaryOf(run)).toEqual(['same', normalizations, []]);
  });
});
