// Modeler-style user tasks that declare `bpmn:property` entries. Each one
// imports as a `var` line in the task's member block, prints there, and
// rebuilds as the same property with the same engine settings.

import { describe, expect, it } from 'vitest';

import type {
  ModelComparison,
  NormalizationName,
} from './helpers/model-equivalence.js';
import {
  linesMatching,
  modelerDoc,
  rebuild,
  summaryOf,
  validationOf,
} from './helpers/modeler-rebuild.js';

const property = (attributes: string) => `<bpmn:property ${attributes} />`;

/** The document of one user task carrying the given property markup. */
const withProperties = (properties: string, siblings = '') =>
  modelerDoc(
    siblings +
      '    <bpmn:startEvent id="Begin" name="Claim opened" />\n' +
      `    <bpmn:userTask id="Review" name="Review the claim" operaton:assignee="demo">${properties}</bpmn:userTask>\n` +
      '    <bpmn:endEvent id="Done" name="Claim closed" />\n' +
      '    <bpmn:sequenceFlow id="F1" sourceRef="Begin" targetRef="Review" />\n' +
      '    <bpmn:sequenceFlow id="F2" sourceRef="Review" targetRef="Done" />',
  );

const headline = (w: { message: string }) => w.message.split('\n')[0];
const propertyTags = (xml: string) => xml.match(/<bpmn:property [^>]*>/g) ?? [];

const IDS: NormalizationName[][] = [['synthesized-ids'], ['derived-name']];

describe('a user task property declaration keeps its id, type and engine settings through the round trip', () => {
  it.each<
    [
      title: string,
      properties: string,
      printed: string[],
      importWarnings: string[],
      written: string[],
    ]
  >([
    [
      'the modeler placeholder with a name and an id',
      property('id="Property_1" name="__targetRef_placeholder"'),
      ['var __targetRef_placeholder: string (id: "Property_1")'],
      [],
      ['<bpmn:property id="Property_1" name="__targetRef_placeholder" />'],
    ],
    [
      'a property with only an id is named by it',
      property('id="Property_2"'),
      ['var Property_2: string (id: "Property_2")'],
      [],
      ['<bpmn:property id="Property_2" name="Property_2" />'],
    ],
    [
      'a type with src and dst',
      property(
        'id="Property_3" name="copy" operaton:type="boolean" operaton:src="outer" operaton:dst="inner"',
      ),
      ['var copy: boolean (id: "Property_3", src: "outer", dst: "inner")'],
      [],
      [
        '<bpmn:property id="Property_3" name="copy" operaton:type="boolean" operaton:src="outer" operaton:dst="inner" />',
      ],
    ],
    [
      'srcExpr, dst and dstExpr',
      property(
        'id="Property_4" name="calc" operaton:srcExpr="${outer * 2}" operaton:dst="calc" operaton:dstExpr="${target}"',
      ),
      [
        'var calc: string (id: "Property_4", srcExpr: "${outer * 2}", dst: "calc", dstExpr: "${target}")',
      ],
      [],
      [
        '<bpmn:property id="Property_4" name="calc" operaton:srcExpr="${outer * 2}" operaton:dst="calc" operaton:dstExpr="${target}" />',
      ],
    ],
    [
      'src, dst, link and linkExpr',
      property(
        'id="Property_5" name="shared" operaton:src="a" operaton:dst="shared" operaton:link="a" operaton:linkExpr="${b}"',
      ),
      [
        'var shared: string (id: "Property_5", src: "a", dst: "shared", link: "a", linkExpr: "${b}")',
      ],
      [],
      [
        '<bpmn:property id="Property_5" name="shared" operaton:src="a" operaton:dst="shared" operaton:link="a" operaton:linkExpr="${b}" />',
      ],
    ],
    [
      'a type the script has no word for is written back as any',
      property('id="Property_6" name="count" operaton:type="long"'),
      ['var count: any (id: "Property_6")'],
      [
        "the type 'long' of property 'count' on 'Review' is written back as 'any'",
      ],
      ['<bpmn:property id="Property_6" name="count" operaton:type="any" />'],
    ],
    [
      'two properties keep their order',
      property('id="Property_7" name="first"') +
        property('id="Property_8" name="second" operaton:type="number"'),
      [
        'var first: string (id: "Property_7")',
        'var second: number (id: "Property_8")',
      ],
      [],
      [
        '<bpmn:property id="Property_7" name="first" />',
        '<bpmn:property id="Property_8" name="second" operaton:type="number" />',
      ],
    ],
  ])('%s', async (_title, properties, printed, importWarnings, written) => {
    const run = await rebuild(withProperties(properties));

    expect(run.importWarnings.map(headline)).toEqual(importWarnings);
    expect(run.printWarnings).toEqual([]);
    expect(linesMatching(run.source, /^\s*var /)).toEqual(printed);
    expect(await validationOf(run.source)).toEqual([]);
    expect(propertyTags(run.rebuiltXml)).toEqual(written);
    expect(summaryOf(run)).toEqual(['same' satisfies ModelComparison, IDS, []]);
  });

  it('the modeler placeholder next to its data input association keeps the property and reports no engine-read drop', async () => {
    const run = await rebuild(
      withProperties(
        property('id="Property_9" name="__targetRef_placeholder"') +
          '<bpmn:dataInputAssociation id="DataInputAssociation_1"><bpmn:sourceRef>DataObjectReference_1</bpmn:sourceRef><bpmn:targetRef>Property_9</bpmn:targetRef></bpmn:dataInputAssociation>',
        '    <bpmn:dataObjectReference id="DataObjectReference_1" dataObjectRef="DataObject_1" />\n' +
          '    <bpmn:dataObject id="DataObject_1" />\n',
      ),
    );

    expect(run.importWarnings.map((w) => [w.category, headline(w)])).toEqual([
      [
        'unmappedConstruct',
        "'bpmn:dataObjectReference' element 'DataObjectReference_1' was not imported",
      ],
      [
        'unmappedConstruct',
        "'bpmn:dataObject' element 'DataObject_1' was not imported",
      ],
      [
        'unmappedConstruct',
        "'bpmn:dataInputAssociation' element 'DataInputAssociation_1' on 'Review' was not imported",
      ],
    ]);
    expect(linesMatching(run.source, /^\s*var /)).toEqual([
      'var __targetRef_placeholder: string (id: "Property_9")',
    ]);
    expect(await validationOf(run.source)).toEqual([]);
    expect(propertyTags(run.rebuiltXml)).toEqual([
      '<bpmn:property id="Property_9" name="__targetRef_placeholder" />',
    ]);
    expect(run.comparison.level).toBe('same');
  });
});
