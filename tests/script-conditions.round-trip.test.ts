// A script condition counts only when the whole loop holds: import, print,
// validate, compile, export, import, compare, with the language and the code
// kept where Operaton reads them. The single-shape rows live in the
// engine-faithful table; this file holds the shapes that table cannot state.

import { describe, it, expect } from 'vitest';
import { Diagnostic, DiagnosticSeverity } from 'vscode-languageserver-types';

import { astToIr, irToDsl, irToXml, xmlToIr } from '@bpmn-script/transform';

import { bpmnDoc } from './helpers/bpmn-doc.js';
import { compareDocuments } from './helpers/model-equivalence.js';
import type { NormalizationName } from './helpers/model-equivalence.js';
import { parseToAst, printDsl, validate } from './helpers/pipeline.js';
import { roundTripFixture } from './helpers/round-trip-fixture.js';

const rt = roundTripFixture('script-conditions', {
  dslPrimeFrom: 'generated',
  importPath: true,
  recompile: 'clean',
});

/** The attributes of every condition element, in document order. */
const conditionAttributes = (xml: string): string[] =>
  [
    ...xml.matchAll(
      /<bpmn:(?:conditionExpression|condition) xsi:type="bpmn:tFormalExpression" ([^>]*?) ?\/?>/g,
    ),
  ].map((m) => m[1]);

/** The `name` of every flow leaving a gateway, with the escapes the writer uses decoded. */
const routeNames = (xml: string): string[] =>
  [...xml.matchAll(/ name="([^"]*)" sourceRef="Gateway_/g)].map((m) =>
    m[1]
      .replaceAll('&#34;', '"')
      .replaceAll('&#62;', '>')
      .replaceAll('&#10;', '\n'),
  );

it('the script-conditions golden writes every condition with its language, names each route by its code, and prints back to itself', () => {
  expect(conditionAttributes(rt.frozenXml)).toEqual([
    'language="groovy"',
    'language="groovy"',
    'language="groovy"',
    'language="groovy" operaton:resource="deployment://scripts/express.groovy"',
    'language="javascript"',
  ]);
  expect(routeNames(rt.frozenXml)).toEqual([
    'execution.getVariable("weight") > 30',
    'def zone = execution.getVariable("zone")\nzone in ["EU", "CH"]',
    'deployment://scripts/express.groovy',
    'execution.getVariable("labelMissing") == true;',
  ]);
  expect(rt.dslPrime).toBe(rt.fixtureSrc);
  expect(printDsl(rt.ir3)).toBe(rt.dslPrime);
});

const withXsi = (xml: string): string =>
  xml.replace(
    '<bpmn:definitions ',
    '<bpmn:definitions xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ',
  );

const condition = (language: string, body: string): string =>
  `<bpmn:conditionExpression xsi:type="bpmn:tFormalExpression" language="${language}">${body}</bpmn:conditionExpression>`;

/** Start -> exclusive split `G` -> one task per route -> end; `Other` is the default. */
const split = (routes: [target: string, condition: string][]): string =>
  withXsi(
    bpmnDoc(
      '    <bpmn:startEvent id="S" />\n' +
        '    <bpmn:exclusiveGateway id="G" default="F_G_Other" />\n' +
        [...routes.map(([target]) => target), 'Other']
          .map((t) => `    <bpmn:userTask id="${t}" />\n`)
          .join('') +
        '    <bpmn:endEvent id="E" />\n' +
        '    <bpmn:sequenceFlow id="F_S_G" sourceRef="S" targetRef="G" />\n' +
        routes
          .map(
            ([target, body]) =>
              `    <bpmn:sequenceFlow id="F_G_${target}" sourceRef="G" targetRef="${target}">${body}</bpmn:sequenceFlow>\n`,
          )
          .join('') +
        '    <bpmn:sequenceFlow id="F_G_Other" sourceRef="G" targetRef="Other" />\n' +
        [...routes.map(([target]) => target), 'Other']
          .map(
            (t) =>
              `    <bpmn:sequenceFlow id="F_${t}_E" sourceRef="${t}" targetRef="E" />`,
          )
          .join('\n'),
    ),
  );

const diagnosticLines = async (source: string) =>
  (await validate(source)).diagnostics.map((d) => [
    d.severity === DiagnosticSeverity.Error ? 'error' : 'warning',
    Diagnostic.getMessageString(d).split('\n')[0],
  ]);

async function roundTrip(xml: string) {
  const imported = await xmlToIr(xml);
  const printed = irToDsl(imported.processes).source;
  const diagnostics = await diagnosticLines(printed);
  const rebuiltXml = await irToXml(astToIr(await parseToAst(printed)));
  const rebuilt = await xmlToIr(rebuiltXml);
  return {
    warnings: imported.warnings,
    printed,
    diagnostics,
    rebuiltXml,
    rebuiltWarnings: rebuilt.warnings,
    comparison: compareDocuments(imported.processes, rebuilt.processes),
    reprinted: irToDsl(rebuilt.processes).source,
  };
}

const ifHeads = (dsl: string): string[] =>
  dsl
    .split('\n')
    .filter((l) => /^\s*(\} else )?if \(/.test(l))
    .map((l) => l.trim());

interface Row {
  title: string;
  xml: string;
  /** Every `if` and `else if` head of the printed source, in order. */
  heads: string[];
  /** The attributes of every condition element the rebuild writes. */
  rebuilt: string[];
}

/**
 * The split's hand-written flow ids, the order the rebuild writes them in, and
 * the end its routes merge on, which the rebuild reaches through a join.
 */
const SPLIT_NORMALIZATIONS: NormalizationName[][] = [
  ['synthesized-ids'],
  ['element-order'],
  ['uncontrolled-flow'],
];

const ROWS: Row[] = [
  {
    title:
      'an ONAP-style split with two groovy routes in CDATA reading variables through the execution',
    xml: split([
      [
        'Created',
        condition(
          'groovy',
          '<![CDATA[ execution.getVariable("orchestrationStatus") == "Created" ]]>',
        ),
      ],
      [
        'Active',
        condition(
          'groovy',
          '<![CDATA[ execution.getVariable("orchestrationStatus") == "Active" ]]>',
        ),
      ],
    ]),
    heads: [
      'if (```groovy execution.getVariable("orchestrationStatus") == "Created"```) {',
      '} else if (```groovy execution.getVariable("orchestrationStatus") == "Active"```) {',
    ],
    rebuilt: ['language="groovy"', 'language="groovy"'],
  },
  {
    title: 'a javascript condition ending with a semicolon',
    xml: split([
      [
        'Approved',
        condition('javascript', 'execution.getVariable("approved") == true;'),
      ],
    ]),
    heads: [
      'if (```javascript execution.getVariable("approved") == true;```) {',
    ],
    rebuilt: ['language="javascript"'],
  },
  // Operaton resolves `py` and `python`, or `JavaScript` and `javascript`, to
  // possibly different script engines, so the language is kept exactly as written.
  {
    title: 'a py alias and a mixed-case JavaScript are kept exactly as written',
    xml: split([
      ['Heavy', condition('py', 'weight > 30')],
      ['Approved', condition('JavaScript', 'approved == true')],
    ]),
    heads: [
      'if (```py weight > 30```) {',
      '} else if (```JavaScript approved == true```) {',
    ],
    rebuilt: ['language="py"', 'language="JavaScript"'],
  },
];

describe('a process routed by script conditions round-trips equivalent', () => {
  it.each(ROWS)('$title', async ({ xml, heads, rebuilt }) => {
    const run = await roundTrip(xml);
    expect([run.warnings, run.diagnostics]).toEqual([[], []]);
    expect(ifHeads(run.printed)).toEqual(heads);
    expect(conditionAttributes(run.rebuiltXml)).toEqual(rebuilt);
    expect(run.rebuiltWarnings).toEqual([]);
    expect([
      run.comparison.level,
      run.comparison.normalizations.map((n) => n.names),
      run.comparison.differences,
    ]).toEqual(['same', SPLIT_NORMALIZATIONS, []]);
    expect(run.reprinted).toBe(run.printed);
  });
});
