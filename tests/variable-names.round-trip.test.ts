// The engine keys a variable by its exact name, so a name the plain form
// cannot spell (a keyword, a dot, a space, quotes) imports, prints in
// backticks, validates and compiles back to the same attribute text.

import { describe, it, expect } from 'vitest';

import { astToIr, irToDsl, irToXml, xmlToIr } from '@bpmn-script/transform';

import { validate } from './helpers/pipeline.js';
import { parseToAst } from './helpers/pipeline.js';

const NAMESPACES =
  'xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" ' +
  'xmlns:operaton="http://operaton.org/schema/1.0/bpmn" targetNamespace="http://test"';

const escapeAttribute = (text: string): string =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('\n', '&#10;');

const unescapeAttribute = (text: string): string =>
  text
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(+code))
    .replaceAll('&quot;', '"')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');

/** One executable process whose `A` element carries the position under test. */
function document(
  element: (name: string) => string,
  name: string,
  withBoundary = '',
): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    `<bpmn:definitions ${NAMESPACES}>\n` +
    '  <bpmn:process id="P" isExecutable="true" operaton:historyTimeToLive="P30D">\n' +
    '    <bpmn:startEvent id="S" />\n' +
    `    ${element(escapeAttribute(name))}\n` +
    `    ${withBoundary}\n` +
    '    <bpmn:endEvent id="E" />\n' +
    '    <bpmn:sequenceFlow id="f1" sourceRef="S" targetRef="A" />\n' +
    '    <bpmn:sequenceFlow id="f2" sourceRef="A" targetRef="E" />\n' +
    '  </bpmn:process>\n' +
    '</bpmn:definitions>'
  );
}

const call = (mapping: (name: string) => string) => (name: string) =>
  `<bpmn:callActivity id="A" calledElement="sub"><bpmn:extensionElements>${mapping(name)}</bpmn:extensionElements></bpmn:callActivity>`;

const task =
  (parameters: (name: string) => string) =>
  (name: string): string =>
    `<bpmn:userTask id="A"><bpmn:extensionElements><operaton:inputOutput>${parameters(name)}</operaton:inputOutput></bpmn:extensionElements></bpmn:userTask>`;

const caught = (definition: (name: string) => string) => (name: string) =>
  `<bpmn:userTask id="A" />\n    <bpmn:boundaryEvent id="B" attachedToRef="A">${definition(name)}</bpmn:boundaryEvent>\n    <bpmn:sequenceFlow id="f3" sourceRef="B" targetRef="E" />`;

interface Position {
  title: string;
  /** The XML that places the name. */
  xml: (name: string) => string;
  /** The attribute each compiled name sits in. */
  attribute: RegExp;
  /** The script around the printed name, one line per member. */
  script: (printed: string) => string;
}

const onHandler = (trigger: string): string =>
  `process P {\n  start S\n  user A\n  end E\n  on A: ${trigger} {\n    goto E\n  }\n}\n`;

const CALL_HEAD = 'process P {\n  start S\n  call A(process: "sub") {\n';
const CALL_TAIL = '  }\n  end E\n}\n';

const POSITIONS: Position[] = [
  {
    title: 'an operaton:in source',
    xml: call((name) => `<operaton:in source="${name}" target="t" />`),
    attribute: /<operaton:in source="([^"]*)"/g,
    script: (printed) =>
      `process P {\n  var ${printed}: any\n  start S\n  call A(process: "sub") {\n    in t = ${printed}\n${CALL_TAIL}`,
  },
  {
    title: 'an operaton:in target',
    xml: call((name) => `<operaton:in source="s" target="${name}" />`),
    attribute: /<operaton:in source="s" target="([^"]*)"/g,
    script: (printed) =>
      `process P {\n  var s: any\n  start S\n  call A(process: "sub") {\n    in ${printed} = s\n${CALL_TAIL}`,
  },
  {
    title: 'an operaton:out target',
    xml: call((name) => `<operaton:out source="s" target="${name}" />`),
    attribute: /<operaton:out source="s" target="([^"]*)"/g,
    script: (printed) => `${CALL_HEAD}    out ${printed} = s\n${CALL_TAIL}`,
  },
  {
    title: 'an operaton:out source',
    xml: call((name) => `<operaton:out source="${name}" target="t" />`),
    attribute: /<operaton:out source="([^"]*)"/g,
    script: (printed) => `${CALL_HEAD}    out t = ${printed}\n${CALL_TAIL}`,
  },
  {
    title: 'an operaton:inputParameter name',
    xml: task(
      (name) =>
        `<operaton:inputParameter name="${name}">x</operaton:inputParameter>`,
    ),
    attribute: /<operaton:inputParameter name="([^"]*)"/g,
    script: (printed) =>
      `process P {\n  start S\n  user A {\n    input ${printed} = "x"\n  }\n  end E\n}\n`,
  },
  {
    title: 'an operaton:outputParameter name',
    xml: task(
      (name) =>
        `<operaton:outputParameter name="${name}">x</operaton:outputParameter>`,
    ),
    attribute: /<operaton:outputParameter name="([^"]*)"/g,
    script: (printed) =>
      `process P {\n  start S\n  user A {\n    output ${printed} = "x"\n  }\n  end E\n}\n`,
  },
  {
    title: 'an error code catch binding',
    xml: caught(
      (name) =>
        `<bpmn:errorEventDefinition operaton:errorCodeVariable="${name}" />`,
    ),
    attribute: /operaton:errorCodeVariable="([^"]*)"/g,
    script: (printed) => onHandler(`error(code: ${printed})`),
  },
  {
    title: 'an error message catch binding',
    xml: caught(
      (name) =>
        `<bpmn:errorEventDefinition operaton:errorMessageVariable="${name}" />`,
    ),
    attribute: /operaton:errorMessageVariable="([^"]*)"/g,
    script: (printed) => onHandler(`error(message: ${printed})`),
  },
  {
    title: 'an escalation code catch binding',
    xml: caught(
      (name) =>
        `<bpmn:escalationEventDefinition operaton:escalationCodeVariable="${name}" />`,
    ),
    attribute: /operaton:escalationCodeVariable="([^"]*)"/g,
    script: (printed) => onHandler(`escalation(code: ${printed})`),
  },
  {
    title: 'a repetition element variable',
    xml: (name) =>
      `<bpmn:userTask id="A"><bpmn:multiInstanceLoopCharacteristics operaton:collection="items" operaton:elementVariable="${name}" /></bpmn:userTask>`,
    attribute: /operaton:elementVariable="([^"]*)"/g,
    script: (printed) =>
      `process P {\n  var items: any\n  start S\n  user A for each ${printed} in items\n  end E\n}\n`,
  },
];

const NAMES: [title: string, name: string, printed: string][] = [
  ['a plain name prints plain', 'etag', 'etag'],
  ['a keyword', 'var', '`var`'],
  ['a literal word', 'true', '`true`'],
  ['a statement keyword', 'user', '`user`'],
  ['a template opener', '${invoice}', '`${invoice}`'],
  ['a dot', 'inputs.b', '`inputs.b`'],
  ['a space', 'a b', '`a b`'],
  ['quotes around digits', '"1610"', '`"1610"`'],
  ['a trailing hyphen', 'Content-', '`Content-`'],
  ['a backtick and a backslash', 'a`b\\c', '`a\\`b\\\\c`'],
];

async function compiledAttributes(
  source: string,
  attribute: RegExp,
): Promise<string[]> {
  const xml = await irToXml(astToIr(await parseToAst(source)));
  return [...xml.matchAll(attribute)].map((m) => unescapeAttribute(m[1]!));
}

describe('a variable name the plain form cannot spell round-trips in backticks', () => {
  describe.each(POSITIONS)('$title', (position) => {
    it.each(NAMES)('%s', async (_title, name, printed) => {
      const imported = await xmlToIr(document(position.xml, name));
      expect(imported.warnings).toEqual([]);

      const { source, warnings } = irToDsl(imported.processes);
      expect(warnings).toEqual([]);
      expect(source).toBe(position.script(printed));
      expect((await validate(source)).diagnostics).toEqual([]);

      expect(await compiledAttributes(source, position.attribute)).toEqual([
        name,
      ]);
    });

    it('a name with a line break is refused', async () => {
      await expect(xmlToIr(document(position.xml, 'a\nb'))).rejects.toThrow(
        /has a line break/,
      );
    });
  });
});
