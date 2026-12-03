// A thrown message can run a connector, the way a service task does: the
// connector id, its request lines and its response lines sit on the message
// definition of an intermediate throw or a message end event, and survive the
// import, the print and the compile.

import { expect, it } from 'vitest';

import {
  modelerDoc,
  rebuild,
  summaryOf,
  validationOf,
} from './helpers/modeler-rebuild.js';

const CONNECTOR =
  '<bpmn:extensionElements><operaton:connector>' +
  '<operaton:connectorId>http-connector</operaton:connectorId>' +
  '<operaton:inputOutput>' +
  '<operaton:inputParameter name="url">https://example.com/hooks/shipped</operaton:inputParameter>' +
  '<operaton:inputParameter name="method">POST</operaton:inputParameter>' +
  '<operaton:outputParameter name="status">${statusCode}</operaton:outputParameter>' +
  '</operaton:inputOutput></operaton:connector></bpmn:extensionElements>';

const definition = `<bpmn:messageEventDefinition messageRef="Msg_Shipped">${CONNECTOR}</bpmn:messageEventDefinition>`;

const ROOTS = '  <bpmn:message id="Msg_Shipped" name="Shipped" />\n';

const intermediate = [
  '    <bpmn:startEvent id="S" />',
  `    <bpmn:intermediateThrowEvent id="Step">${definition}</bpmn:intermediateThrowEvent>`,
  '    <bpmn:endEvent id="E" />',
  '    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Step" />',
  '    <bpmn:sequenceFlow id="F2" sourceRef="Step" targetRef="E" />',
].join('\n');

const terminal = [
  '    <bpmn:startEvent id="S" />',
  `    <bpmn:endEvent id="Step">${definition}</bpmn:endEvent>`,
  '    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Step" />',
].join('\n');

const BLOCK = [
  '    request url = "https://example.com/hooks/shipped"',
  '    request method = "POST"',
  '    response status = "${statusCode}"',
  '  }',
];

/** The connector of the document as its id, then `[request or response, name, value]`. */
const connectorOf = (xml: string): [string, string, string, string][] =>
  [
    ...xml.matchAll(
      /<operaton:connectorId>([^<]*)<\/operaton:connectorId>|<operaton:(input|output)Parameter name="([^"]+)">([^<]*)</g,
    ),
  ].map((m) =>
    m[1] !== undefined
      ? ['connector', '', '', m[1]]
      : [m[2] === 'input' ? 'request' : 'response', m[3]!, '', m[4]!],
  ) as [string, string, string, string][];

// Red when the importer refuses the connector on a message definition, the
// printer leaves its lines out (the source then throws a bare message), or the
// compile drops it: the rebuilt document has no connector, or another one.
it.each<[title: string, body: string, printed: string[]]>([
  [
    'an intermediate message throw',
    intermediate,
    ['  emit message Step("Shipped", connector: "http-connector") {', ...BLOCK],
  ],
  [
    'a message end event',
    terminal,
    [
      '  throw message Step("Shipped", connector: "http-connector") {',
      ...BLOCK,
    ],
  ],
])(
  '%s with a connector round trips as the same model',
  async (_title, body, printed) => {
    const run = await rebuild(modelerDoc(body, ROOTS));

    expect({
      importWarnings: run.importWarnings,
      printed: run.source
        .split('\n')
        .filter(
          (l) =>
            /^ {2}(emit|throw) /.test(l) ||
            /^ {4}(request|response) /.test(l) ||
            l === '  }',
        ),
      printWarnings: run.printWarnings,
      validation: await validationOf(run.source),
      connector: connectorOf(run.rebuiltXml),
      comparison: summaryOf(run),
    }).toEqual({
      importWarnings: [],
      printed,
      printWarnings: [],
      validation: [],
      connector: [
        ['connector', '', '', 'http-connector'],
        ['request', 'url', '', 'https://example.com/hooks/shipped'],
        ['request', 'method', '', 'POST'],
        ['response', 'status', '', '${statusCode}'],
      ],
      comparison: ['same', [['synthesized-ids'], ['derived-name']], []],
    });
  },
);
