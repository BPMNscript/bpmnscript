// A script loaded from a file counts only when the whole loop holds: import,
// print, validate, compile, export, import, compare, with the path kept at
// every position Operaton reads one.

import { describe, it, expect } from 'vitest';
import { Diagnostic, DiagnosticSeverity } from 'vscode-languageserver-types';

import { astToIr, irToDsl, irToXml, xmlToIr } from '@bpmn-script/transform';
import type { ImportWarning } from '@bpmn-script/transform';

import { bpmnDoc } from './helpers/bpmn-doc.js';
import { compareDocuments } from './helpers/model-equivalence.js';
import { parseToAst, printDsl, validate } from './helpers/pipeline.js';
import { roundTripFixture } from './helpers/round-trip-fixture.js';

const rt = roundTripFixture('script-resources', {
  dslPrimeFrom: 'generated',
  importPath: true,
  recompile: 'clean',
});

it('the loaded-scripts golden keeps every path where Operaton reads it and its inline script as written, and prints back byte for byte', () => {
  const scripts = [
    ...rt.frozenXml.matchAll(
      /<(?:operaton:script|bpmn:scriptTask) [^>]*?(?:operaton:)?resource="([^"]+)"/g,
    ),
  ].map((m) => m[1]);
  expect(scripts).toEqual([
    'deployment://scripts/compute-quote.groovy',
    '${rulesPath}',
    'deployment://scripts/margin.groovy',
    'scripts/assign-owner.groovy',
    'classpath://scripts/open-audit.groovy',
  ]);
  expect(rt.frozenXml).toContain(
    '<bpmn:script>execution.setVariable("stamped", true)\n</bpmn:script>',
  );
  expect(rt.dslPrime).toBe(rt.fixtureSrc);
  expect(printDsl(rt.ir3)).toBe(rt.dslPrime);
});

const resourcesIn = (xml: string): string[] =>
  [...xml.matchAll(/ (?:operaton:)?resource="([^"]*)"/g)].map((m) => m[1]);

const script = (attrs: string, body = ''): string =>
  `<operaton:script ${attrs}>${body}</operaton:script>`;
const groovy = (path: string, body = ''): string =>
  script(`scriptFormat="groovy" resource="${path}"`, body);
const extension = (content: string): string =>
  `<bpmn:extensionElements>${content}</bpmn:extensionElements>`;
const io = (content: string): string =>
  `<operaton:inputOutput>${content}</operaton:inputOutput>`;
const param = (kind: 'input' | 'output', name: string, body: string): string =>
  `<operaton:${kind}Parameter name="${name}">${body}</operaton:${kind}Parameter>`;

/** Flow ids the compiler derives from the step names, so the rebuild matches them as written. */
const chain = (...steps: string[]): string =>
  ['S', ...steps, 'E']
    .slice(0, -1)
    .map(
      (id, i, all) =>
        `    <bpmn:sequenceFlow id="Flow_${id}_${[...all.slice(1), 'E'][i]}" sourceRef="${id}" targetRef="${[...all.slice(1), 'E'][i]}" />`,
    )
    .join('\n');

const oneStep = (element: string, process = ''): string =>
  bpmnDoc(
    `    <bpmn:startEvent id="S" />\n${element}\n    <bpmn:endEvent id="E" />\n${chain('T')}`,
  ).replace(
    '<bpmn:process id="p" isExecutable="true" operaton:historyTimeToLive="P30D">',
    `<bpmn:process id="p" isExecutable="true" operaton:historyTimeToLive="P30D">${process}`,
  );

const serviceWith = (content: string): string =>
  `    <bpmn:serviceTask id="T" operaton:class="com.example.Svc">${extension(content)}</bpmn:serviceTask>`;

const BESIDE_PATH: ImportWarning = {
  elementId: 'T',
  category: 'carriedAsWritten',
  message:
    "script body on 'T' never runs\n" +
    "note: Operaton runs the file from 'deployment://quote.groovy' in its place",
};

interface Row {
  title: string;
  xml: string;
  importWarnings: ImportWarning[];
  /** Severity and headline of every diagnostic on the printed source. */
  diagnostics: [severity: string, headline: string][];
  /** Every path the original writes, in document order. */
  resources: string[];
}

const ROWS: Row[] = [
  {
    title: 'a script task loaded from the deployment',
    xml: oneStep(
      '    <bpmn:scriptTask id="T" scriptFormat="groovy" operaton:resource="deployment://quote.groovy" />',
    ),
    importWarnings: [],
    diagnostics: [],
    resources: ['deployment://quote.groovy'],
  },
  {
    title: 'a task listener loading a plain path',
    xml: oneStep(
      `    <bpmn:userTask id="T" operaton:assignee="demo">${extension(`<operaton:taskListener event="create">${groovy('scripts/assign.groovy')}</operaton:taskListener>`)}</bpmn:userTask>`,
    ),
    importWarnings: [],
    diagnostics: [],
    resources: ['scripts/assign.groovy'],
  },
  {
    title: 'an execution listener loading from the classpath',
    xml: oneStep(
      serviceWith(
        `<operaton:executionListener event="start">${groovy('classpath://scripts/audit.groovy')}</operaton:executionListener>`,
      ),
    ),
    importWarnings: [],
    diagnostics: [],
    resources: ['classpath://scripts/audit.groovy'],
  },
  {
    title: 'an input and an output value loading from the deployment',
    xml: oneStep(
      serviceWith(
        io(
          param('input', 'x', groovy('deployment://in.groovy')) +
            param('output', 'y', groovy('deployment://out.groovy')),
        ),
      ),
    ),
    importWarnings: [],
    diagnostics: [],
    resources: ['deployment://in.groovy', 'deployment://out.groovy'],
  },
  {
    title: 'a list item and a map value loading from the deployment',
    xml: oneStep(
      serviceWith(
        io(
          param(
            'input',
            'xs',
            `<operaton:list>${groovy('deployment://item.groovy')}</operaton:list>`,
          ) +
            param(
              'input',
              'm',
              `<operaton:map><operaton:entry key="k">${groovy('deployment://entry.groovy')}</operaton:entry></operaton:map>`,
            ),
        ),
      ),
    ),
    importWarnings: [],
    diagnostics: [],
    resources: ['deployment://item.groovy', 'deployment://entry.groovy'],
  },
  {
    title: 'a dynamic path in a groovy input, evaluated when the script runs',
    xml: oneStep(serviceWith(io(param('input', 'x', groovy('${scriptPath}'))))),
    importWarnings: [],
    diagnostics: [],
    resources: ['${scriptPath}'],
  },
  {
    title: 'a connector request value and a connector response value',
    xml: oneStep(
      `    <bpmn:serviceTask id="T">${extension(
        '<operaton:connector><operaton:connectorId>http-connector</operaton:connectorId>' +
          io(
            param('input', 'payload', groovy('deployment://payload.groovy')) +
              param('output', 'status', groovy('classpath://status.groovy')),
          ) +
          '</operaton:connector>',
      )}</bpmn:serviceTask>`,
    ),
    importWarnings: [],
    diagnostics: [],
    resources: ['deployment://payload.groovy', 'classpath://status.groovy'],
  },
  {
    title: 'a process-level execution listener loading from the classpath',
    xml: oneStep(
      '    <bpmn:userTask id="T" operaton:assignee="demo" />',
      extension(
        `<operaton:executionListener event="end">${groovy('classpath://scripts/close.groovy')}</operaton:executionListener>`,
      ),
    ),
    importWarnings: [],
    diagnostics: [],
    resources: ['classpath://scripts/close.groovy'],
  },
  {
    title: 'an event input mapping loading from the deployment',
    xml: bpmnDoc(
      `    <bpmn:startEvent id="S" />\n    <bpmn:userTask id="T" operaton:assignee="demo" />\n` +
        `    <bpmn:endEvent id="E">${extension(io(param('input', 'closing', groovy('deployment://closing.groovy'))))}</bpmn:endEvent>\n${chain('T')}`,
    ),
    importWarnings: [],
    diagnostics: [],
    resources: ['deployment://closing.groovy'],
  },
  {
    title: 'a body beside a path is carried and the printed script warns',
    xml: oneStep(
      '    <bpmn:scriptTask id="T" scriptFormat="groovy" operaton:resource="deployment://quote.groovy"><bpmn:script>price = 1</bpmn:script></bpmn:scriptTask>',
    ),
    importWarnings: [BESIDE_PATH],
    diagnostics: [['warning', 'script body never runs beside a path']],
    resources: ['deployment://quote.groovy'],
  },
  {
    title:
      'a template path in a juel script is carried and the printed script warns',
    xml: oneStep(
      serviceWith(
        `<operaton:executionListener event="end">${script('scriptFormat="juel" resource="#{scriptPath}"')}</operaton:executionListener>`,
      ),
    ),
    importWarnings: [
      {
        elementId: 'T',
        category: 'carriedAsWritten',
        message:
          "script path on 'T' is never evaluated\n" +
          "note: a juel script loads the file named exactly '#{scriptPath}'",
      },
    ],
    diagnostics: [['warning', 'a juel script never evaluates its path']],
    resources: ['#{scriptPath}'],
  },
];

const TWO_PROCESSES = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:operaton="http://operaton.org/schema/1.0/bpmn" targetNamespace="http://test">
  <bpmn:process id="intake" isExecutable="true" operaton:historyTimeToLive="P30D">
    <bpmn:startEvent id="Received" />
    <bpmn:userTask id="Check" operaton:assignee="demo" />
    <bpmn:endEvent id="Filed" />
    <bpmn:sequenceFlow id="Flow_Received_Check" sourceRef="Received" targetRef="Check" />
    <bpmn:sequenceFlow id="Flow_Check_Filed" sourceRef="Check" targetRef="Filed" />
  </bpmn:process>
  <bpmn:process id="pricing" isExecutable="true" operaton:historyTimeToLive="P30D">
    <bpmn:startEvent id="Priced" />
    <bpmn:scriptTask id="Quote" scriptFormat="groovy" operaton:resource="deployment://quote.groovy" />
    <bpmn:endEvent id="Quoted" />
    <bpmn:sequenceFlow id="Flow_Priced_Quote" sourceRef="Priced" targetRef="Quote" />
    <bpmn:sequenceFlow id="Flow_Quote_Quoted" sourceRef="Quote" targetRef="Quoted" />
  </bpmn:process>
</bpmn:definitions>`;

const diagnosticLines = async (source: string) =>
  (await validate(source)).diagnostics.map((d) => [
    d.severity === DiagnosticSeverity.Error ? 'error' : 'warning',
    Diagnostic.getMessageString(d).split('\n')[0],
  ]);

describe('a model with loaded scripts round-trips equivalent with nothing dropped that Operaton reads', () => {
  it.each([
    ...ROWS,
    {
      title: 'a two-process file whose second process holds the loaded script',
      xml: TWO_PROCESSES,
      importWarnings: [],
      diagnostics: [],
      resources: ['deployment://quote.groovy'],
    },
  ])('$title', async ({ xml, importWarnings, diagnostics, resources }) => {
    const imported = await xmlToIr(xml);
    expect(imported.warnings).toEqual(importWarnings);
    expect(imported.warnings.some((w) => w.engineReads === true)).toBe(false);

    const printed = irToDsl(imported.processes).source;
    expect(await diagnosticLines(printed)).toEqual(diagnostics);

    const rebuiltXml = await irToXml(astToIr(await parseToAst(printed)));
    expect(resourcesIn(rebuiltXml)).toEqual(resources);
    const rebuilt = await xmlToIr(rebuiltXml);
    expect(rebuilt.warnings).toEqual(importWarnings);

    const comparison = compareDocuments(imported.processes, rebuilt.processes);
    // Every original here leaves the process unnamed.
    expect([
      comparison.level,
      comparison.differences,
      comparison.normalizations.map((n) => n.names),
    ]).toEqual(['same', [], [['derived-name']]]);
    expect(irToDsl(rebuilt.processes).source).toBe(printed);
  });
});
