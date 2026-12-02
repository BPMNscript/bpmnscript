// A connector replaces the step's behaviour, so a model counts only when the
// whole loop holds: import, print, validate, compile, export, import, compare.

import { describe, it, expect } from 'vitest';
import { Diagnostic, DiagnosticSeverity } from 'vscode-languageserver-types';

import { astToIr, irToXml, xmlToIr } from '@bpmn-script/transform';
import type { ImportWarning, ServiceTaskBinding } from '@bpmn-script/transform';

import { bpmnDoc } from './helpers/bpmn-doc.js';
import { camundaAliasWarning } from './helpers/import-first.js';
import { compareModels } from './helpers/model-equivalence.js';
import { bindingOf } from './helpers/ir-query.js';
import {
  onlyProcess,
  parseToAst,
  printDsl,
  validate,
} from './helpers/pipeline.js';
import { roundTripFixture } from './helpers/round-trip-fixture.js';

const rt = roundTripFixture('connector', {
  dslPrimeFrom: 'generated',
  importPath: true,
  recompile: 'clean',
});

const CONNECTOR_BINDINGS: Record<string, ServiceTaskBinding> = {
  PostOrder: {
    kind: 'connector',
    connectorId: 'http-connector',
    inputParameters: [
      {
        name: 'url',
        value: { kind: 'text', text: 'https://shop.example.com/orders' },
      },
      { name: 'method', value: { kind: 'text', text: 'POST' } },
      {
        name: 'headers',
        value: {
          kind: 'map',
          entries: [
            {
              key: 'Content-Type',
              value: { kind: 'text', text: 'application/json' },
            },
            {
              key: 'Accept',
              value: { kind: 'text', text: 'application/json' },
            },
          ],
        },
      },
      { name: 'payload', value: { kind: 'text', text: '${orderId}' } },
    ],
    outputParameters: [
      { name: 'status', value: { kind: 'text', text: '${statusCode}' } },
      {
        name: 'shopOrderId',
        value: {
          kind: 'script',
          format: 'javascript',
          code: 'JSON.parse(response).id\n',
        },
      },
    ],
  },
  MailCustomer: {
    kind: 'connector',
    connectorId: 'mail-send',
    inputParameters: [
      { name: 'to', value: { kind: 'text', text: '${customerMail}' } },
      {
        name: 'subject',
        value: { kind: 'text', text: 'Your order was received' },
      },
      {
        name: 'text',
        value: { kind: 'text', text: 'Thank you for your order.' },
      },
    ],
  },
  RateAddress: { kind: 'connector', connectorId: 'soap-http-connector' },
  ReportDelivery: {
    kind: 'connector',
    connectorId: 'http-connector',
    inputParameters: [
      {
        name: 'url',
        value: { kind: 'text', text: '${reportBase}/deliveries' },
      },
      { name: 'Content Type', value: { kind: 'text', text: 'text/plain' } },
    ],
    outputParameters: [
      { name: 'reportStatus', value: { kind: 'text', text: '${statusCode}' } },
    ],
  },
};

it('keeps the whole connector binding of every step at each hop and through import, written as an operaton:connector element', () => {
  for (const [label, ir] of [
    ...rt.hops,
    ['imported', rt.irFromImport],
  ] as const) {
    for (const [id, binding] of Object.entries(CONNECTOR_BINDINGS)) {
      expect(bindingOf(ir, id), `${id} in ${label}`).toStrictEqual(binding);
    }
  }
  expect(rt.frozenXml).toContain(
    '<bpmn:serviceTask id="ReportDelivery" name="Report the delivery">\n' +
      '      <bpmn:extensionElements>\n' +
      '        <operaton:connector>\n' +
      '          <operaton:connectorId>http-connector</operaton:connectorId>\n' +
      '          <operaton:inputOutput>\n' +
      '            <operaton:inputParameter name="url">${reportBase}/deliveries</operaton:inputParameter>\n' +
      '            <operaton:inputParameter name="Content Type">text/plain</operaton:inputParameter>\n' +
      '            <operaton:outputParameter name="reportStatus">${statusCode}</operaton:outputParameter>\n' +
      '          </operaton:inputOutput>\n' +
      '        </operaton:connector>\n' +
      '        <operaton:inputOutput>\n',
  );
});

const oneStep = (element: string, ns = 'operaton') =>
  bpmnDoc(
    '    <bpmn:startEvent id="S" />\n' +
      `    ${element}\n` +
      '    <bpmn:endEvent id="E" />\n' +
      '    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />\n' +
      '    <bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="E" />',
  ).replace(
    'xmlns:operaton="http://operaton.org/schema/1.0/bpmn"',
    ns === 'operaton'
      ? 'xmlns:operaton="http://operaton.org/schema/1.0/bpmn"'
      : 'xmlns:camunda="http://camunda.org/schema/1.0/bpmn"',
  );

const withConnector = (ns: string, attrs: string, parameters = '') =>
  `<bpmn:serviceTask id="T" ${attrs}><bpmn:extensionElements>` +
  `<${ns}:connector><${ns}:connectorId>http-connector</${ns}:connectorId>${parameters}</${ns}:connector>` +
  '</bpmn:extensionElements></bpmn:serviceTask>';

/** What a binding beside a connector draws: the plug-in replaces it, so it is dropped. */
const shadowed = (attr: string): ImportWarning => ({
  elementId: 'T',
  category: 'extensionAttribute',
  message: `setting '${attr}' on 'T' was not imported\nnote: it has no effect alongside 'operaton:connector'`,
});

const CONNECTOR_ONLY: ServiceTaskBinding = {
  kind: 'connector',
  connectorId: 'http-connector',
};

const diagnosticLines = async (dsl: string) =>
  (await validate(dsl)).diagnostics.map((d) => [
    d.severity === DiagnosticSeverity.Error ? 'error' : 'warning',
    Diagnostic.getMessageString(d).split('\n')[0],
  ]);

describe('a connector in a hand-written document round-trips with nothing dropped that Operaton reads', () => {
  it.each([
    [
      'a camunda-prefixed connector with a JavaScript script response imports the spelling as written and compiles it lowercase, so it compares canonical',
      oneStep(
        withConnector(
          'camunda',
          '',
          '<camunda:inputOutput><camunda:outputParameter name="b"><camunda:script scriptFormat="JavaScript">response.id</camunda:script></camunda:outputParameter></camunda:inputOutput>',
        ),
        'camunda',
      ),
      [camundaAliasWarning('p')],
      [],
      'canonical',
      [
        {
          kind: 'connector',
          connectorId: 'http-connector',
          outputParameters: [
            {
              name: 'b',
              value: {
                kind: 'script',
                format: 'JavaScript',
                code: 'response.id',
              },
            },
          ],
        },
        {
          kind: 'connector',
          connectorId: 'http-connector',
          outputParameters: [
            {
              name: 'b',
              value: {
                kind: 'script',
                format: 'javascript',
                code: 'response.id',
              },
            },
          ],
        },
      ],
    ],
    [
      'a class beside a connector is dropped with one warning',
      oneStep(withConnector('operaton', 'operaton:class="com.example.Svc"')),
      [shadowed('class')],
      [],
      'same',
      [CONNECTOR_ONLY, CONNECTOR_ONLY],
    ],
    [
      'an external type and topic beside a connector are dropped with one warning each',
      oneStep(
        withConnector(
          'operaton',
          'operaton:type="external" operaton:topic="t"',
        ),
      ),
      [shadowed('type'), shadowed('topic')],
      [],
      'same',
      [CONNECTOR_ONLY, CONNECTOR_ONLY],
    ],
    [
      'an expression with a result variable beside a connector drops the expression and keeps the variable, which the printed step flags',
      oneStep(
        withConnector(
          'operaton',
          'operaton:expression="${x}" operaton:resultVariable="r"',
        ),
      ),
      [
        shadowed('expression'),
        {
          elementId: 'T',
          category: 'carriedAsWritten',
          message:
            "result variable 'r' on 'T' is never written\n" +
            'note: it was imported as written, and the printed script draws a warning at the step\n' +
            'note: the connector writes no result variable',
        },
      ],
      [
        [
          'warning',
          "setting 'resultVariable' has no effect beside 'connector'",
        ],
      ],
      'same',
      [CONNECTOR_ONLY, CONNECTOR_ONLY],
    ],
  ] as const)(
    '%s',
    async (
      _title,
      xml,
      importWarnings,
      diagnostics,
      level,
      [imported, rebuilt],
    ) => {
      const {
        processes: [ir],
        warnings,
      } = await xmlToIr(xml);
      const dsl = printDsl(ir);
      const reimported = onlyProcess(
        (await xmlToIr(await irToXml(astToIr(await parseToAst(dsl)))))
          .processes,
      );
      const comparison = compareModels(ir, reimported);
      expect(warnings).toEqual(importWarnings);
      expect(await diagnosticLines(dsl)).toEqual(diagnostics);
      expect(bindingOf(ir, 'T')).toEqual(imported);
      expect(bindingOf(reimported, 'T')).toEqual(rebuilt);
      expect(comparison.differences).toEqual([]);
      expect(comparison.level).toBe(level);
      // The compiler folds a script format to lowercase, the one canonical step.
      expect(printDsl(reimported)).toBe(
        dsl.replace('```JavaScript', '```javascript'),
      );
    },
  );
});
