// Operaton never reads the reference of a thrown message, so a throw without a
// name has to survive the whole path: import, print, validate, compile, re-import.

import { describe, it, expect } from 'vitest';

import { endThrow, midThrow } from './helpers/bpmn-doc.js';
import {
  MINTED,
  rebuild,
  summaryOf,
  validationOf,
} from './helpers/modeler-rebuild.js';
import { roundTripTwice, validate } from './helpers/pipeline.js';
import { messageRoots } from './helpers/xml-query.js';

const NAMELESS_ROOT = '  <bpmn:message id="M_Blank" />\n';

const messageEnd = (attrs: string, roots = ''): string =>
  endThrow(
    `<bpmn:endEvent id="T"><bpmn:messageEventDefinition ${attrs} /></bpmn:endEvent>`,
    roots,
  );

const messageThrow = (attrs: string): string =>
  midThrow(
    `<bpmn:intermediateThrowEvent id="T"><bpmn:messageEventDefinition ${attrs} /></bpmn:intermediateThrowEvent>`,
  );

const asCamunda = (xml: string): string =>
  xml
    .replace(
      'xmlns:operaton="http://operaton.org/schema/1.0/bpmn"',
      'xmlns:camunda="http://camunda.org/schema/1.0/bpmn"',
    )
    .replaceAll('operaton:', 'camunda:');

const printOf = (...steps: string[]): string =>
  ['process p {', '  start S', ...steps.map((l) => `  ${l}`), '}', ''].join(
    '\n',
  );

const UNBOUND =
  "'emit message T' sends nothing without a 'class', 'expression', 'delegate', 'topic', or 'connector'";

const CAMUNDA_WARNING = {
  elementId: 'p',
  category: 'rewritten',
  message: expect.stringContaining("'camunda' namespace was read"),
};

const NAMELESS_ROOT_WARNING = {
  elementId: 'M_Blank',
  category: 'unreferencedRoot',
  message:
    "message root 'M_Blank' has no name and was not imported\n" +
    'note: without a name it cannot be keyed or represented in the script',
};

const DANGLING_WARNING = {
  elementId: 'T',
  category: 'unmappedConstruct',
  message:
    "the thrown message's reference 'M_Missing' was not imported\n" +
    'note: Operaton never reads the reference of a thrown message',
};

describe('a thrown message without a name', () => {
  it.each([
    [
      'a message end sent by a class',
      messageEnd('operaton:class="com.example.Send"'),
      printOf('throw message T(class: "com.example.Send")'),
      [],
      [],
    ],
    [
      'a message end sent by a delegate expression',
      messageEnd('operaton:delegateExpression="${sender}"'),
      printOf('throw message T(delegate: "${sender}")'),
      [],
      [],
    ],
    [
      'an intermediate throw sent by an expression',
      messageThrow('operaton:expression="${send()}"'),
      printOf('emit message T(expression: "${send()}")', 'end E'),
      [],
      [],
    ],
    [
      'a message end sent by an external task',
      messageEnd('operaton:type="external" operaton:topic="notify"'),
      printOf('throw message T(topic: "notify")'),
      [],
      [],
    ],
    [
      'an intermediate throw without an implementation',
      messageThrow(''),
      printOf('emit message T', 'end E'),
      [],
      [UNBOUND],
    ],
    [
      "a message end referring to a nameless root, in the 'camunda' spelling",
      asCamunda(
        messageEnd(
          'messageRef="M_Blank" operaton:class="com.example.Send"',
          NAMELESS_ROOT,
        ),
      ),
      printOf('throw message T(class: "com.example.Send")'),
      [CAMUNDA_WARNING, NAMELESS_ROOT_WARNING],
      [],
    ],
    [
      'an intermediate throw with a dangling reference',
      messageThrow('messageRef="M_Missing"'),
      printOf('emit message T', 'end E'),
      [DANGLING_WARNING],
      [UNBOUND],
    ],
  ])(
    'round-trips to the same model, with only the warnings its source earns: %s',
    async (_title, xml, expectedPrint, warnings, diagnostics) => {
      const run = await rebuild(xml);

      expect({
        warnings: run.importWarnings,
        print: run.source,
        diagnostics: (await validate(run.source)).diagnostics.map(
          (d) => d.message,
        ),
        roots: messageRoots(run.rebuiltXml),
        messageRefs: run.rebuiltXml.match(/messageRef=/g),
        level: run.comparison.level,
      }).toEqual({
        warnings,
        print: expectedPrint,
        diagnostics,
        roots: [],
        messageRefs: null,
        level: 'same',
      });
    },
  );

  it.each([
    [
      'a throw and an emit written without a name',
      [
        'emit message Notify(class: "a.B")',
        'throw message(expression: "${done}")',
      ],
      [],
    ],
    [
      'a named and a nameless thrown message in one process',
      ['emit message Notify("Ping")', 'throw message(expression: "${done}")'],
      [{ id: 'Message_Ping', name: 'Ping' }],
    ],
  ])(
    'prints back as written, twice, with exactly the roots of its names: %s',
    async (_title, steps, roots) => {
      const source = printOf(...steps);
      const { xml1, dsl1, xml2, dsl2 } = await roundTripTwice(source);

      expect({
        prints: [dsl1, dsl2],
        roots: [messageRoots(xml1), messageRoots(xml2)],
      }).toEqual({ prints: [source, source], roots: [roots, roots] });
    },
  );
});

// A thrown message can run a connector, the way a service task does: the
// connector id, its request lines and its response lines sit on the message
// definition of an intermediate throw or a message end event.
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
it.each<[title: string, xml: string, printed: string[]]>([
  [
    'an intermediate message throw',
    midThrow(
      `<bpmn:intermediateThrowEvent id="Step">${definition}</bpmn:intermediateThrowEvent>`,
      ROOTS,
    ),
    ['  emit message Step("Shipped", connector: "http-connector") {', ...BLOCK],
  ],
  [
    'a message end event',
    endThrow(`<bpmn:endEvent id="Step">${definition}</bpmn:endEvent>`, ROOTS),
    [
      '  throw message Step("Shipped", connector: "http-connector") {',
      ...BLOCK,
    ],
  ],
])(
  '%s with a connector round trips as the same model',
  async (_title, xml, printed) => {
    const run = await rebuild(xml);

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
      comparison: ['same', MINTED, []],
    });
  },
);
