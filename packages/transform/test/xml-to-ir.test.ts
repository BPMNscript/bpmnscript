import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  asyncRespellingMessage,
  CAMUNDA_ALIAS_MESSAGE,
  shadowedSpellingMessage,
  unimportedSettingMessage,
  xmlToIr,
} from '../src/xml-to-ir.js';
import type { ImportWarning } from '../src/xml-to-ir.js';
import { irToXml } from '../src/ir-to-xml.js';
import { irToDsl } from '../src/ir-to-dsl.js';
import {
  ALWAYS_FAILING_SHAPES,
  ElementFailsEveryRunError,
  UnsupportedCallActivityError,
  UnsupportedVariableNameError,
  UnsupportedConditionExpressionError,
  UnsupportedConstructError,
  UnsupportedDocumentError,
  UnsupportedElementError,
  UnsupportedEventDefinitionError,
  UnsupportedAssignmentError,
  UnsupportedErrorMappingError,
  UnsupportedEventFeatureError,
  UnsupportedExtensionFormError,
  UnsupportedFormFieldConstraintError,
  UnsupportedFormReferenceError,
  UnsupportedGatewayShapeError,
  UnsupportedLoopCharacteristicsError,
  SUPPORTED_KINDS_MESSAGE,
  UnsupportedServiceTaskFormError,
  VARIABLE_NAME_RULE,
} from '../src/errors.js';
import type { AlwaysFailingShape } from '../src/errors.js';
import type {
  BpmnProcess,
  ConditionValue,
  EventDefinition,
  FieldInjection,
  FlowElement,
  FormField,
  FormProperty,
  ScriptValue,
  ServiceTaskBinding,
} from '../src/ir/types.js';
import { eachElement, isGateway } from '../src/ir/types.js';
import {
  formPropertyBoolean,
  HISTORY_TIME_TO_LIVE,
} from '@bpmn-script/language';
import { expectRefusal } from './helpers/expect-refusal.js';
import {
  boundaryEvent,
  builtinBinding,
  classBinding,
  conditionDef,
  delegateBinding,
  errorDef,
  escalationDef,
  exprBinding,
  externalBinding,
  HANDWRITTEN_IMPORT_IR,
  ioParam,
  listValue,
  mapEntry,
  mapValue,
  messageDef,
  minimalProcess,
  signalDef,
  textValue,
  timerDef,
  triggeredSub,
  typedEvent,
} from './helpers/ir-fixtures.js';
import type { XmlTag } from './helpers/bpmn-doc.js';
import {
  bpmnDefs,
  TIME_TO_LIVE,
  bpmnDoc,
  camundaDoc,
  dualDefs,
  dualDoc,
  extensionElements,
  handlerDoc,
  oneNodeDoc,
  operatonDefs,
  operatonDoc,
} from './helpers/bpmn-doc.js';
import { importById, importOnly } from './helpers/import-node.js';
import { byId, onlyProcess, subProcess } from './helpers/ir-query.js';
import { ir as parseIr, parse, validate } from './helpers/parse.js';

const here = dirname(fileURLToPath(import.meta.url));
const HANDWRITTEN_XML = readFileSync(
  resolve(here, '../../../tests/golden/invoice-approval-handwritten.bpmn'),
  'utf-8',
);

const expectParses = async (source: string): Promise<void> => {
  const doc = await parse(source, { validation: true });
  expect(doc.parseResult.parserErrors).toEqual([]);
  expect(doc.diagnostics ?? []).toEqual([]);
};

const HANDLER_TRIGGER =
  "note: an event handler catches one 'error', 'escalation', 'message', 'signal', 'timer', 'condition', or 'compensation' trigger on its single start event";
const THROW_CODE =
  'help: give a throw or emit the code or name its kind requires, and a compensation at most the step it undoes';
const THROWN_MESSAGE_FORMS = [
  "help: the supported forms are a Java class ('operaton:class', or its deprecated alias 'camunda:class'), an expression ('operaton:expression'), a delegate expression ('operaton:delegateExpression'), or an external task topic ('operaton:type=\"external\"' with 'operaton:topic')",
];

const ONE_VALUE_SLOT =
  'note: an injected field names exactly one value slot, and Operaton refuses to deploy one that names none or both of its literal slots';

const expectExtensionRefusal = async (
  xml: string,
  elementId: string,
  detail: string,
  notes: readonly string[],
): Promise<void> => {
  const e = await expectRefusal<UnsupportedExtensionFormError>(
    xmlToIr(xml),
    UnsupportedExtensionFormError,
    detail,
  );
  expect([e.elementId, e.message]).toEqual([
    elementId,
    [
      `the Operaton extension content on '${elementId}' cannot be imported: ${detail}`,
      ...notes,
    ].join('\n'),
  ]);
};

const expectEventRefusal = async (
  xml: string,
  elementId: string,
  detail: string,
  notes: readonly string[],
): Promise<UnsupportedEventFeatureError> => {
  const e = await expectRefusal<UnsupportedEventFeatureError>(
    xmlToIr(xml),
    UnsupportedEventFeatureError,
    detail,
  );
  expect([e.elementId, e.message]).toEqual([
    elementId,
    [`element '${elementId}' cannot be imported: ${detail}`, ...notes].join(
      '\n',
    ),
  ]);
  return e;
};

const warning = (
  elementId: string,
  message: string,
  category: ImportWarning['category'] = 'extensionAttribute',
  engineReads = false,
): ImportWarning => ({
  elementId,
  category,
  message,
  ...(engineReads ? { engineReads: true as const } : {}),
});

const unread = (
  subject: string,
  id: string,
  tag: string,
  engine?: string,
): ImportWarning => ({
  elementId: id,
  category: 'extensionAttribute',
  message: unimportedSettingMessage(subject, id, tag, engine),
  ...(engine === undefined ? {} : { engineReads: true as const }),
});

const danglingErrorRef = (ownerId: string, ref: string): ImportWarning => ({
  elementId: ownerId,
  category: 'rewritten',
  message:
    `unresolved errorRef '${ref}'\n` +
    `note: Operaton uses it as the error code, and the rebuild adds a bpmn:error with code '${ref}'`,
});

const CAMUNDA_ALIAS_WARNING: ImportWarning = {
  elementId: 'p',
  category: 'rewritten',
  message: CAMUNDA_ALIAS_MESSAGE,
};

const rootedDoc = (roots: string, body: string, defs = bpmnDefs): string =>
  defs`${roots}  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
${body}
  </bpmn:process>`;

describe('xmlToIr: canonical handwritten file', () => {
  it.each([
    ['operaton:', HANDWRITTEN_XML, []],
    [
      'camunda:',
      HANDWRITTEN_XML.replace(
        /xmlns:operaton="http:\/\/operaton\.org\/schema\/1\.0\/bpmn"/g,
        'xmlns:camunda="http://camunda.org/schema/1.0/bpmn"',
      ).replace(/operaton:/g, 'camunda:'),
      [{ ...CAMUNDA_ALIAS_WARNING, elementId: HANDWRITTEN_IMPORT_IR.id }],
    ],
  ])(
    'the %s spelling imports to the canonical IR, without diagram shapes or wiring',
    async (_prefix, xml, expected) => {
      const {
        processes: [ir],
        warnings,
      } = await xmlToIr(xml);
      expect(ir).toEqual(HANDWRITTEN_IMPORT_IR);
      expect(warnings).toEqual(expected);
    },
  );

  const constructsBody = (
    prefix: 'operaton' | 'camunda',
  ): string => `    <bpmn:startEvent id="Start" />
    <bpmn:userTask id="Review" name="Review" ${prefix}:assignee="alice">
      <bpmn:extensionElements>
        <${prefix}:taskListener event="create" class="com.example.C" />
        <${prefix}:inputOutput>
          <${prefix}:inputParameter name="amount">42</${prefix}:inputParameter>
        </${prefix}:inputOutput>
        <${prefix}:failedJobRetryTimeCycle>R3/PT10M</${prefix}:failedJobRetryTimeCycle>
      </bpmn:extensionElements>
    </bpmn:userTask>
    <bpmn:callActivity id="Call" calledElement="other">
      <bpmn:extensionElements>
        <${prefix}:in source="a" target="b" />
      </bpmn:extensionElements>
    </bpmn:callActivity>
    <bpmn:endEvent id="End" />
    <bpmn:sequenceFlow id="F1" sourceRef="Start" targetRef="Review" />
    <bpmn:sequenceFlow id="F2" sourceRef="Review" targetRef="Call" />
    <bpmn:sequenceFlow id="F3" sourceRef="Call" targetRef="End" />`;

  const expectConstructsImported = (ir: BpmnProcess): void => {
    expect(byId(ir, 'Review')).toEqual({
      kind: 'userTask',
      id: 'Review',
      name: 'Review',
      assignee: 'alice',
      taskListeners: [
        { event: 'create', binding: classBinding('com.example.C') },
      ],
      inputParameters: [ioParam('amount', textValue('42'))],
      retryCycle: 'R3/PT10M',
    });
    expect(byId(ir, 'Call')).toEqual({
      kind: 'callActivity',
      id: 'Call',
      calledElement: 'other',
      inMappings: [{ kind: 'variable', source: 'a', target: 'b' }],
    });
  };

  it('a camunda: file carrying an assignee, a task listener, an inputOutput, a call activity in mapping and a retry cycle imports every one of them, with exactly the one namespace warning', async () => {
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(camundaDoc`${constructsBody('camunda')}`);
    expectConstructsImported(ir);
    expect(warnings).toEqual([CAMUNDA_ALIAS_WARNING]);
  });
});

describe('xmlToIr: a document spelling one setting under both prefixes', () => {
  const listener = (prefix: string, className: string): string =>
    `<${prefix}:executionListener event="start" class="${className}" />`;
  const inputOutput = (prefix: string, name: string): string =>
    `<${prefix}:inputOutput><${prefix}:inputParameter name="${name}">1</${prefix}:inputParameter></${prefix}:inputOutput>`;
  const shadowed = (...names: string[]): ImportWarning => ({
    elementId: 'T',
    category: 'extensionAttribute',
    message: shadowedSpellingMessage('T', names),
  });

  it.each([
    {
      title: 'an attribute under both keeps the operaton: one',
      attrs: 'operaton:class="org.A" camunda:class="org.B"',
      children: '',
      node: { binding: classBinding('org.A') },
      warnings: [CAMUNDA_ALIAS_WARNING, shadowed('camunda:class')],
    },
    {
      title: 'an attribute under camunda: alone is read',
      attrs: 'camunda:class="org.B"',
      children: '',
      node: { binding: classBinding('org.B') },
      warnings: [CAMUNDA_ALIAS_WARNING],
    },
    {
      title:
        'a listener under both keeps every operaton: one and no camunda: one, whatever the order',
      attrs: 'operaton:class="org.A"',
      children: extensionElements(
        listener('camunda', 'org.B') +
          listener('operaton', 'org.C') +
          listener('camunda', 'org.D'),
      ),
      node: {
        binding: classBinding('org.A'),
        executionListeners: [
          { event: 'start', binding: classBinding('org.C') },
        ],
      },
      warnings: [
        CAMUNDA_ALIAS_WARNING,
        shadowed('<camunda:executionListener>'),
      ],
    },
    {
      title:
        'a listener under camunda: alone is read beside other operaton: content',
      attrs: 'operaton:class="org.A"',
      children: extensionElements(
        listener('camunda', 'org.B') + inputOutput('operaton', 'a'),
      ),
      node: {
        binding: classBinding('org.A'),
        executionListeners: [
          { event: 'start', binding: classBinding('org.B') },
        ],
        inputParameters: [ioParam('a', textValue('1'))],
      },
      warnings: [CAMUNDA_ALIAS_WARNING],
    },
    {
      title:
        'an extension element under both keeps the operaton: one, and one warning names every ignored spelling',
      attrs: 'operaton:class="org.A" camunda:class="org.B"',
      children: extensionElements(
        inputOutput('camunda', 'b') + inputOutput('operaton', 'a'),
      ),
      node: {
        binding: classBinding('org.A'),
        inputParameters: [ioParam('a', textValue('1'))],
      },
      warnings: [
        CAMUNDA_ALIAS_WARNING,
        shadowed('camunda:class', '<camunda:inputOutput>'),
      ],
    },
    {
      title:
        'list items and map entries under both are all read, since BpmnParseUtil reads them by tag alone',
      attrs: 'operaton:class="org.A"',
      children: extensionElements(
        '<operaton:inputOutput><operaton:inputParameter name="x"><operaton:list>' +
          '<camunda:value>b</camunda:value><operaton:value>a</operaton:value>' +
          '</operaton:list></operaton:inputParameter><operaton:inputParameter name="y"><operaton:map>' +
          '<camunda:entry key="k">b</camunda:entry><operaton:entry key="j">a</operaton:entry>' +
          '</operaton:map></operaton:inputParameter></operaton:inputOutput>',
      ),
      node: {
        binding: classBinding('org.A'),
        inputParameters: [
          ioParam('x', listValue([textValue('b'), textValue('a')])),
          ioParam(
            'y',
            mapValue([
              mapEntry('k', textValue('b')),
              mapEntry('j', textValue('a')),
            ]),
          ),
        ],
      },
      warnings: [CAMUNDA_ALIAS_WARNING],
    },
    {
      title:
        'error mappings under both are all read, since parseOperatonErrorEventDefinitions fetches them by tag alone',
      attrs: 'operaton:type="external" operaton:topic="t"',
      children: extensionElements(
        '<camunda:errorEventDefinition errorRef="B" expression="${x}" />' +
          '<operaton:errorEventDefinition errorRef="A" expression="${y}" />',
      ),
      node: {
        binding: {
          ...externalBinding('t'),
          errorMappings: [
            { errorCode: 'B', condition: '${x}' },
            { errorCode: 'A', condition: '${y}' },
          ],
        },
      },
      warnings: [
        danglingErrorRef('T', 'B'),
        danglingErrorRef('T', 'A'),
        CAMUNDA_ALIAS_WARNING,
      ],
    },
    {
      title:
        'a prefix redeclared onto the operaton URI on one element counts as operaton:',
      attrs:
        'xmlns:c="http://operaton.org/schema/1.0/bpmn" c:class="org.A" camunda:class="org.B"',
      children: '',
      node: { binding: classBinding('org.A') },
      warnings: [CAMUNDA_ALIAS_WARNING, shadowed('camunda:class')],
    },
    {
      title:
        'a default-namespace camunda: child is cut beside an operaton: one',
      attrs: 'operaton:class="org.A"',
      children: extensionElements(
        '<executionListener xmlns="http://camunda.org/schema/1.0/bpmn" event="start" class="org.B" />' +
          listener('operaton', 'org.C'),
      ),
      node: {
        binding: classBinding('org.A'),
        executionListeners: [
          { event: 'start', binding: classBinding('org.C') },
        ],
      },
      warnings: [CAMUNDA_ALIAS_WARNING, shadowed('<executionListener>')],
    },
    {
      title:
        'a > inside an earlier attribute value does not end the start tag early',
      attrs: 'name="a > b" operaton:class="org.A" camunda:class="org.B"',
      children: '',
      node: { name: 'a > b', binding: classBinding('org.A') },
      warnings: [CAMUNDA_ALIAS_WARNING, shadowed('camunda:class')],
    },
    {
      title:
        'CRLF line ends and a start tag over several lines still cut the right range',
      attrs:
        'operaton:class="org.A"\r\n        camunda:class="org.B"\r\n        ',
      children: extensionElements(
        '\r\n' +
          listener('camunda', 'org.B') +
          '\r\n' +
          listener('operaton', 'org.C'),
      ),
      node: {
        binding: classBinding('org.A'),
        executionListeners: [
          { event: 'start', binding: classBinding('org.C') },
        ],
      },
      warnings: [
        CAMUNDA_ALIAS_WARNING,
        shadowed('camunda:class', '<camunda:executionListener>'),
      ],
    },
    {
      title:
        'a camunda: child inside a cut camunda: child goes with it and adds no warning',
      attrs: 'operaton:class="org.A"',
      children: extensionElements(
        '<operaton:inputOutput><operaton:inputParameter name="a">1</operaton:inputParameter></operaton:inputOutput>' +
          '<camunda:inputOutput><operaton:inputParameter name="b">2</operaton:inputParameter>' +
          '<camunda:inputParameter name="c">3</camunda:inputParameter></camunda:inputOutput>',
      ),
      node: {
        binding: classBinding('org.A'),
        inputParameters: [ioParam('a', textValue('1'))],
      },
      warnings: [CAMUNDA_ALIAS_WARNING, shadowed('<camunda:inputOutput>')],
    },
  ])('$title', async ({ attrs, children, node, warnings: expected }) => {
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(
      oneNodeDoc('serviceTask', { attrs, children, doc: dualDoc }),
    );
    expect(byId(ir, 'T')).toEqual({ kind: 'serviceTask', id: 'T', ...node });
    expect(warnings).toEqual(expected);
  });
});

describe('xmlToIr: a malformed document declaring both URIs', () => {
  it('is reported by moddle exactly as when it declares one', async () => {
    const malformed = dualDoc`<bpmn:startEvent id="S" camunda:x="1" operaton:x="2"></bpmn:task>`;
    const message = async (xml: string): Promise<string> =>
      xmlToIr(xml).then(
        () => 'imported',
        (e: unknown) => (e as Error).message,
      );
    const one = await message(
      malformed.replace('http://camunda.org/schema/1.0', 'http://other.org/x'),
    );
    expect(one).toMatch(/unparsable content/);
    expect(await message(malformed)).toBe(one);
  });
});

describe('xmlToIr: script task support', () => {
  const scriptTask = (attrs: string, children = '') =>
    oneNodeDoc('scriptTask', { id: 'ST', attrs, children, doc: bpmnDoc });

  it.each([
    [
      'a missing scriptFormat imports as juel, naming the engine default',
      '',
      '<bpmn:script>x = 1;</bpmn:script>',
      { format: 'juel' },
      'rewritten',
      "script on 'ST' has no 'scriptFormat' and imports as 'juel'\n" +
        "note: Operaton substitutes its default script language, which is 'juel'",
    ],
    [
      'a scriptFormat outside the alias table is carried as written',
      'scriptFormat="cobol"',
      '<bpmn:script>1</bpmn:script>',
      { format: 'cobol' },
      'carriedAsWritten',
      "script on 'ST' names the language 'cobol', which BPMNscript has no fence alias for\n" +
        'note: it was imported as written, and the printed script draws a warning there',
    ],
    [
      'a self-closing bpmn:script imports as an empty body without a warning, since ScriptUtil.getScript deploys it',
      'scriptFormat="javascript"',
      '<bpmn:script/>',
      { code: '' },
      undefined,
      undefined,
    ],
    [
      'a self-closing operaton:script on a listener imports as an empty body without a warning, since ScriptUtil.getScript deploys it',
      'scriptFormat="javascript"',
      `<bpmn:extensionElements>
        <operaton:executionListener event="start">
          <operaton:script scriptFormat="groovy" />
        </operaton:executionListener>
      </bpmn:extensionElements>
      <bpmn:script>x = 1;</bpmn:script>`,
      {
        code: 'x = 1;',
        executionListeners: [
          {
            event: 'start',
            binding: { kind: 'script', format: 'groovy', code: '' },
          },
        ],
      },
      undefined,
      undefined,
    ],
  ] as const)(
    '%s',
    async (_title, attrs, children, carried, category, message) => {
      const { node, warnings } = await importOnly(
        scriptTask(attrs, children),
        'scriptTask',
      );
      expect(node).toMatchObject(carried);
      expect(warnings).toEqual(
        category === undefined ? [] : [{ elementId: 'ST', category, message }],
      );
    },
  );

  it('a URI scriptFormat prints a fence whose warning names the whole format', async () => {
    const {
      processes: [ir],
    } = await xmlToIr(
      scriptTask(
        'scriptFormat="http://www.java.com/java"',
        '<bpmn:script>x = 1;</bpmn:script>',
      ),
    );
    const { diagnostics } = await validate(irToDsl([ir]).source);
    expect(diagnostics.map((d) => [d.severity, d.message])).toEqual([
      [
        2,
        "script task 'ST' has an unsupported language tag 'http://www.java.com/java'\n" +
          'note: the engine looks the language up when the script first runs and fails there unless a JSR-223 engine registers that name\n' +
          "help: use 'juel', 'js', 'javascript', 'ecmascript', 'groovy', 'py', 'python', 'rb', 'ruby', 'feel', or 'freemarker'",
      ],
    ]);
  });

  it.each([
    [
      'an empty scriptFormat refuses',
      'scriptFormat=""',
      '<bpmn:script>x = 1;</bpmn:script>',
      "the script on 'ST' has an empty 'scriptFormat'",
      'note: Operaton refuses to deploy it',
    ],
    [
      'a path Operaton can never load refuses',
      'scriptFormat="groovy" operaton:resource="http://example.com/quote.groovy"',
      '',
      "the script on 'ST' loads from unknown scheme 'http://'",
      'note: Operaton loads only classpath:// and deployment:// paths',
    ],
    [
      'a whitespace-only path refuses',
      'scriptFormat="groovy" operaton:resource="  "',
      '',
      "the script on 'ST' loads from a blank path",
      'note: Operaton finds no file under a blank path',
    ],
    [
      'no script body and no resource refuses',
      'scriptFormat="javascript"',
      '',
      "the script on 'ST' has neither a script body nor a resource",
      'note: Operaton refuses to deploy it with neither',
    ],
  ])('%s', async (_title, attrs, children, detail, note) => {
    await expectExtensionRefusal(scriptTask(attrs, children), 'ST', detail, [
      note,
    ]);
  });
});

describe('xmlToIr: unsupported element', () => {
  it.each([
    [
      'an ad-hoc subprocess names its id',
      oneNodeDoc('adHocSubProcess', {
        children: '<bpmn:userTask id="A" />',
        doc: bpmnDoc,
      }),
      'bpmn:AdHocSubProcess',
      'T',
      "element 'T' of the kind 'bpmn:AdHocSubProcess' cannot be imported",
    ],
    [
      'an element with no id is named by its kind alone',
      bpmnDoc`    <bpmn:startEvent id="S" />
    <bpmn:complexGateway />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />`,
      'bpmn:ComplexGateway',
      undefined,
      "an element of the kind 'bpmn:ComplexGateway' cannot be imported",
    ],
  ])(
    '%s, and lists every kind that imports',
    async (_title, xml, qname, elementId, head) => {
      const e = await expectRefusal<UnsupportedElementError>(
        xmlToIr(xml),
        UnsupportedElementError,
      );
      expect([e.qname, e.elementId, e.message]).toEqual([
        qname,
        elementId,
        `${head}\n${SUPPORTED_KINDS_MESSAGE}`,
      ]);
    },
  );
});

describe('xmlToIr: the document level', () => {
  const STEPS = `    <bpmn:startEvent id="S" />
    <bpmn:userTask id="A" />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="A" />
    <bpmn:sequenceFlow id="F2" sourceRef="A" targetRef="E" />`;
  const process = (attrs: string, id = 'p', content = STEPS): string =>
    `  <bpmn:process id="${id}" ${TIME_TO_LIVE}${attrs}>\n${content}\n  </bpmn:process>`;
  const EXECUTABLE = process(' isExecutable="true"');
  const collaboration = (children: string): string =>
    `  <bpmn:collaboration id="C">\n${children}\n  </bpmn:collaboration>`;
  const unmapped = (elementId: string, message: string) =>
    warning(elementId, message, 'unmappedConstruct');
  const twoPools =
    collaboration(`    <bpmn:participant id="P1" name="Approval" processRef="approval" />
    <bpmn:participant id="P2" name="Sketch" processRef="sketch" />`);
  const approval = process(' isExecutable="true"', 'approval');
  const sketch = process(
    ' isExecutable="false"',
    'sketch',
    '    <bpmn:startEvent id="S2" />',
  );
  const twoPoolsWarnings = [
    unmapped(
      'sketch',
      "process 'sketch' is not marked executable and was not imported\nnote: Operaton does not deploy it either",
    ),
    unmapped(
      'P1',
      "pool 'Approval' (P1) was not imported\nnote: Operaton reads a pool for the diagram alone, and the rebuilt document draws process 'approval' without a pool",
    ),
    unmapped(
      'P2',
      "pool 'Sketch' (P2) was not imported\nnote: Operaton reads a pool for the diagram alone, and it refers to process 'sketch', which was not imported",
    ),
  ];

  it.each([
    [
      'one participant plus a message flow import with both warned',
      bpmnDefs`${collaboration(`    <bpmn:participant id="P1" name="Approval" processRef="p" />
    <bpmn:messageFlow id="MF" sourceRef="A" targetRef="P1" />`)}
${EXECUTABLE}`,
      {
        imports: 'p',
        warnings: [
          unmapped(
            'P1',
            "pool 'Approval' (P1) was not imported\nnote: Operaton reads a pool for the diagram alone, and the rebuilt document draws process 'p' without a pool",
          ),
          unmapped(
            'MF',
            "message flow 'MF' from 'A' to 'P1' was not imported\nnote: Operaton reads no message flow, so the process runs the same without it",
          ),
        ],
      },
    ],
    [
      'two pools over one executable and one non-executable process import the executable one, written first',
      bpmnDefs`${twoPools}\n${approval}\n${sketch}`,
      { imports: 'approval', warnings: twoPoolsWarnings },
    ],
    [
      'two processes neither marked executable refuse: the engine deploys none of them',
      bpmnDefs`${process('', 'p1')}\n${process('', 'p2', '    <bpmn:startEvent id="S2" />')}`,
      {
        refusal: UnsupportedDocumentError,
        message:
          'the document cannot be imported: none of its 2 processes is marked \'isExecutable="true"\'\nnote: Operaton deploys none of them in a new deployment',
      },
    ],
    [
      'one process without isExecutable imports as executable and says so',
      bpmnDefs`${process('')}`,
      {
        imports: 'p',
        warnings: [
          warning(
            'p',
            "process 'p' was imported as executable although it is not marked 'isExecutable=\"true\"'\nnote: Operaton skips such a process in a new deployment, and it is written back as executable",
            'behaviourChanged',
          ),
        ],
      },
    ],
    [
      'a DOCTYPE with an internal entity refuses',
      bpmnDefs`${EXECUTABLE}`.replace(
        '<bpmn:definitions',
        '<!DOCTYPE bpmn:definitions [<!ENTITY internal "VAL">]>\n<bpmn:definitions',
      ),
      {
        refusal: UnsupportedDocumentError,
        message:
          "the document cannot be imported: it carries a '<!DOCTYPE>' declaration\nnote: Operaton refuses to deploy a document with a DOCTYPE unless XXE processing is enabled, and BPMNscript does not expand its entities",
      },
    ],
    [
      'an entity XML does not predefine refuses',
      bpmnDefs`${process(' isExecutable="true"', 'p', STEPS.replace('id="A"', 'id="A" name="A&nbsp;B"'))}`,
      {
        refusal: UnsupportedDocumentError,
        message:
          "the document cannot be imported: it references the entity '&nbsp;'\nnote: XML does not predefine it and no DOCTYPE declares it, so Operaton's parse fails on it, where BPMNscript would keep it as literal text",
      },
    ],
    [
      'a predefined entity, and anything inside a comment or a CDATA section, import',
      bpmnDefs`${process(
        ' isExecutable="true"',
        'p',
        `    <!-- <!DOCTYPE x> &nbsp; -->
    <bpmn:startEvent id="S" />
    <bpmn:scriptTask id="A" name="A &amp; B" scriptFormat="javascript">
      <bpmn:script><![CDATA[x = "&nbsp;" + "<!DOCTYPE"]]></bpmn:script>
    </bpmn:scriptTask>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="A" />
    <bpmn:sequenceFlow id="F2" sourceRef="A" targetRef="E" />`,
      )}`,
      { imports: 'p', warnings: [] },
    ],
    [
      'isSequential outside true/false refuses, naming the validating parse',
      bpmnDefs`${process(' isExecutable="true"', 'p', STEPS.replace('<bpmn:userTask id="A" />', '<bpmn:userTask id="A"><bpmn:multiInstanceLoopCharacteristics isSequential="yes" /></bpmn:userTask>'))}`,
      {
        refusal: UnsupportedDocumentError,
        message:
          "the document cannot be imported: isSequential is 'yes', which is neither 'true' nor 'false'\n" +
          "note: BPMNscript reads the schema's boolean, and Operaton validates every file against 'BPMN20.xsd', which types 'isSequential' as 'xsd:boolean', so it refuses the deployment",
      },
    ],
    [
      'an id written on two elements refuses, naming the id',
      bpmnDefs`${process(' isExecutable="true"', 'p', STEPS.replace('<bpmn:userTask id="A" />', '<bpmn:userTask id="A" />\n    <bpmn:userTask id="A" />'))}`,
      {
        refusal: UnsupportedDocumentError,
        message:
          "the document cannot be imported: the id 'A' is written on two elements\nnote: Operaton validates every file against 'BPMN20.xsd' and refuses a duplicate 'xs:ID'",
      },
    ],
    [
      'an id outside the ASCII alphabet this tool reads refuses, naming the id',
      bpmnDefs`${process(' isExecutable="true"', 'p', STEPS.replaceAll('"A"', '"Auftrag_prüfen"'))}`,
      {
        refusal: UnsupportedDocumentError,
        detail: "the id 'Auftrag_prüfen' is outside what BPMNscript reads",
        message:
          "the document cannot be imported: the id 'Auftrag_prüfen' is outside what BPMNscript reads\n" +
          "note: the schema admits any letter, and BPMNscript reads ASCII letters, digits, '_', '-' and '.', starting with a letter or '_'\n" +
          'help: rename it',
      },
    ],
    [
      'a bpmn:import refuses, naming its type',
      bpmnDefs`  <bpmn:import importType="http://www.w3.org/2001/XMLSchema" location="types.xsd" namespace="http://test/types" />
${EXECUTABLE}`,
      {
        refusal: UnsupportedDocumentError,
        message:
          "the document cannot be imported: it declares a 'bpmn:import' of type 'http://www.w3.org/2001/XMLSchema'\nnote: Operaton fails the deployment on every import type but WSDL, and on WSDL unless the engine's WSDL importer is on the classpath",
      },
    ],
    [
      'two signal roots sharing a name refuse, naming both',
      bpmnDefs`  <bpmn:signal id="Signal_1" name="Go" />
  <bpmn:signal id="Signal_2" name="Go" />
${EXECUTABLE}`,
      {
        refusal: UnsupportedEventFeatureError,
        message:
          "element 'Signal_2' cannot be imported: signal roots 'Signal_1' and 'Signal_2' both declare the name 'Go'\n" +
          'note: Operaton fails the deployment on a duplicate signal name\n' +
          'help: leave one root per signal name',
      },
    ],
    [
      'a process without an id refuses',
      bpmnDefs`${EXECUTABLE.replace('id="p" ', '')}`,
      {
        refusal: UnsupportedDocumentError,
        detail: 'its process has no id',
        message:
          'the document cannot be imported: its process has no id\n' +
          'note: Operaton deploys a process under its id as the definition key, and the deployment fails without one',
      },
    ],
    [
      'a document with no bpmn:process refuses, since there is nothing to import',
      bpmnDefs`  <bpmn:message id="M" name="Ping" />`,
      {
        refusal: UnsupportedDocumentError,
        detail: "it holds no 'bpmn:process'",
        message: "the document cannot be imported: it holds no 'bpmn:process'",
      },
    ],
    [
      'a start without an id imports in a process the engine does not deploy',
      bpmnDefs`${approval}\n${process(' isExecutable="false"', 'sketch', '    <bpmn:startEvent />')}`,
      { imports: 'approval', warnings: [twoPoolsWarnings[0]] },
    ],
    [
      'an empty process refuses, since parseStartEvents fails the deployment without a start',
      bpmnDefs`${process(' isExecutable="true"', 'p', '')}`,
      {
        refusal: UnsupportedEventFeatureError,
        message:
          "element 'p' cannot be imported: it has no start event\n" +
          'note: Operaton fails the deployment on it ("process must define a startEvent element")\n' +
          'help: add a start event and lead it to the first step',
      },
    ],
  ] as const)('%s', async (_title, xml, expected) => {
    if ('refusal' in expected) {
      const e = await expectRefusal(
        xmlToIr(xml),
        expected.refusal,
        'detail' in expected ? expected.detail : undefined,
      );
      expect(e.message).toBe(expected.message);
      return;
    }
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(xml);
    expect(ir.id).toBe(expected.imports);
    expect(warnings).toEqual(expected.warnings);
  });

  it.each([
    [
      'a sequence flow imports under a minted id clear of every authored one',
      `    <bpmn:sequenceFlow sourceRef="S" targetRef="A" />
    <bpmn:sequenceFlow id="Flow_S_A" sourceRef="A" targetRef="E" />`,
      ['S', 'A', 'E'],
      ['Flow_S_A_2', 'Flow_S_A'],
      [],
    ],
    [
      "two tasks and an end event import under distinct minted ids, the end clear of the compiler's implicit end",
      `    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="A" />
    <bpmn:sequenceFlow id="F2" sourceRef="A" targetRef="E" />
    <bpmn:userTask />
    <bpmn:userTask />
    <bpmn:endEvent />`,
      ['S', 'A', 'E', 'UserTask_p', 'UserTask_p_2', 'EndEvent_p_2'],
      ['F1', 'F2'],
      ['UserTask_p', 'UserTask_p_2', 'EndEvent_p_2'],
    ],
    [
      "an end event imports clear of a boundary escape's implicit end, whose boundary id is the container's with a counter",
      `    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="A" />
    <bpmn:sequenceFlow id="F2" sourceRef="A" targetRef="E" />
    <bpmn:sequenceFlow id="F3" sourceRef="p_2" targetRef="E2" />
    <bpmn:endEvent id="E2" />
    <bpmn:boundaryEvent id="p_2" attachedToRef="A"><bpmn:timerEventDefinition><bpmn:timeDuration>PT1H</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:boundaryEvent>
    <bpmn:endEvent />`,
      ['S', 'A', 'E', 'E2', 'p_2', 'EndEvent_p_3'],
      ['F1', 'F2', 'F3'],
      ['EndEvent_p_3'],
    ],
  ])(
    'an element without an id, which the engine deploys: %s',
    async (_title, content, nodes, flows, leftOut) => {
      const {
        processes: [ir],
        warnings,
      } = await xmlToIr(
        bpmnDefs`${process(' isExecutable="true"', 'p', `    <bpmn:startEvent id="S" />\n    <bpmn:userTask id="A" />\n    <bpmn:endEvent id="E" />\n${content}`)}`,
      );
      // Nothing can flow into a node without an id, so the print leaves it out.
      const printed = irToDsl([ir]);
      const { diagnostics } = await validate(printed.source);
      expect([
        ir.flowElements.map((n) => n.id),
        ir.sequenceFlows.map((f) => f.id),
        warnings,
        printed.warnings
          .filter((w) => w.category === 'unreachable')
          .map((w) => w.elementId),
        diagnostics,
      ]).toEqual([nodes, flows, [], leftOut, []]);
    },
  );

  const TIMER =
    '<bpmn:timerEventDefinition><bpmn:timeDuration>PT1H</bpmn:timeDuration></bpmn:timerEventDefinition>';
  const LINEAR =
    '    <bpmn:startEvent id="S" />\n    <bpmn:userTask id="A" />\n    <bpmn:endEvent id="E" />\n';

  const DEPLOY = (quote = ''): string =>
    `note: Operaton fails the deployment on it${quote}`;
  const RUN = (when: string): string =>
    `note: Operaton deploys it, and fails the run ${when}`;
  const NO_ID = '("boundary event has no id")';
  const boundary = (def: string): string =>
    `${LINEAR}    <bpmn:boundaryEvent attachedToRef="A">${def}</bpmn:boundaryEvent>`;

  it.each([
    [
      'a lone start event',
      '    <bpmn:startEvent />',
      'startEvent',
      'p',
      DEPLOY(),
    ],
    [
      'a message start where the process has no plain start',
      `    <bpmn:startEvent><bpmn:messageEventDefinition messageRef="M1" /></bpmn:startEvent>
    <bpmn:startEvent id="S2"><bpmn:messageEventDefinition messageRef="M2" /></bpmn:startEvent>`,
      'startEvent',
      'p',
      DEPLOY(),
    ],
    [
      'a timer start',
      `    <bpmn:startEvent>${TIMER}</bpmn:startEvent>`,
      'startEvent',
      'p',
      DEPLOY(` ('Attribute "id" is required!')`),
    ],
    [
      'the start event of a subprocess',
      `${LINEAR}    <bpmn:subProcess id="Sub"><bpmn:startEvent /></bpmn:subProcess>`,
      'startEvent',
      'Sub',
      DEPLOY(),
    ],
    [
      'the start event of an event sub-process',
      `${LINEAR}    <bpmn:subProcess id="ES" triggeredByEvent="true"><bpmn:startEvent><bpmn:messageEventDefinition messageRef="M1" /></bpmn:startEvent></bpmn:subProcess>`,
      'startEvent',
      'ES',
      DEPLOY(),
    ],
    [
      'a timer boundary event',
      boundary(TIMER),
      'boundaryEvent',
      'p',
      DEPLOY(` ('Attribute "id" is required!')`),
    ],
    [
      'a message boundary event',
      boundary('<bpmn:messageEventDefinition messageRef="M1" />'),
      'boundaryEvent',
      'p',
      DEPLOY(` ${NO_ID}`),
    ],
    [
      'a signal boundary event',
      boundary('<bpmn:signalEventDefinition />'),
      'boundaryEvent',
      'p',
      DEPLOY(` ${NO_ID}`),
    ],
    [
      'an error boundary event, which deploys but fails the run the error reaches',
      boundary('<bpmn:errorEventDefinition />'),
      'boundaryEvent',
      'p',
      RUN('when an error is thrown inside its step'),
    ],
    [
      'an escalation boundary event, which deploys but fails the run the escalation reaches',
      `${LINEAR}    <bpmn:subProcess id="Sub"><bpmn:startEvent id="SS" /></bpmn:subProcess>
    <bpmn:boundaryEvent attachedToRef="Sub"><bpmn:escalationEventDefinition /></bpmn:boundaryEvent>`,
      'boundaryEvent',
      'p',
      RUN('when an escalation reaches it'),
    ],
    [
      'a cancel boundary event, which deploys but fails the run that cancels the transaction',
      `${LINEAR}    <bpmn:transaction id="Tx"><bpmn:startEvent id="SS" /></bpmn:transaction>
    <bpmn:boundaryEvent attachedToRef="Tx"><bpmn:cancelEventDefinition /></bpmn:boundaryEvent>`,
      'boundaryEvent',
      'p',
      RUN('when the transaction is cancelled'),
    ],
    [
      'a conditional boundary event, which deploys but fails the run of its step',
      boundary(
        '<bpmn:conditionalEventDefinition><bpmn:condition>go</bpmn:condition></bpmn:conditionalEventDefinition>',
      ),
      'boundaryEvent',
      'p',
      RUN('of its step'),
    ],
    [
      'a timer catch event',
      `${LINEAR}    <bpmn:intermediateCatchEvent>${TIMER}</bpmn:intermediateCatchEvent>`,
      'intermediateCatchEvent',
      'p',
      DEPLOY(` ('Attribute "id" is required!')`),
    ],
    [
      'an event-based gateway',
      `${LINEAR}    <bpmn:eventBasedGateway />`,
      'eventBasedGateway',
      'p',
      DEPLOY(),
    ],
  ])(
    'an element without an id, which the engine refuses: %s',
    async (_title, content, tag, container, failure) => {
      const err = await expectRefusal(
        xmlToIr(
          bpmnDefs`  <bpmn:message id="M1" name="One" />
  <bpmn:message id="M2" name="Two" />
${process(' isExecutable="true"', 'p', content)}`,
        ),
        UnsupportedDocumentError,
        `a 'bpmn:${tag}' in '${container}' has no id`,
      );
      expect(err.message.split('\n').slice(1)).toEqual([
        failure,
        'help: give it an id',
      ]);
    },
  );

  const HERE = "without an id in 'p')";
  const ELEMENT = (tag: string): string => `(a 'bpmn:${tag}' ${HERE}`;
  it.each([
    [
      'a boundary with no trigger definition reaches the one-trigger refusal',
      boundary(''),
      UnsupportedEventFeatureError,
      `element ${ELEMENT('boundaryEvent')} cannot be imported`,
    ],
    [
      'a boundary inside a sub-process without an id names neither minted id',
      `${LINEAR}    <bpmn:subProcess><bpmn:startEvent id="SS" /><bpmn:userTask id="B" /><bpmn:boundaryEvent attachedToRef="B" /></bpmn:subProcess>`,
      UnsupportedEventFeatureError,
      "element (a 'bpmn:boundaryEvent' without an id) cannot be imported",
    ],
    [
      'a compensation handler',
      `${LINEAR}    <bpmn:userTask isForCompensation="true" />`,
      UnsupportedEventFeatureError,
      `element ${ELEMENT('userTask')} cannot be imported`,
    ],
    [
      'a link throw naming no link',
      `${LINEAR}    <bpmn:intermediateThrowEvent><bpmn:linkEventDefinition /></bpmn:intermediateThrowEvent>`,
      UnsupportedEventFeatureError,
      `element ${ELEMENT('intermediateThrowEvent')} cannot be imported`,
    ],
    [
      'a service task with no binding',
      `${LINEAR}    <bpmn:serviceTask />`,
      UnsupportedServiceTaskFormError,
      `service task ${ELEMENT('serviceTask')} uses an unsupported execution form`,
    ],
    [
      'two input parameters sharing a name',
      `${LINEAR}    <bpmn:userTask><bpmn:extensionElements><operaton:inputOutput><operaton:inputParameter name="a">1</operaton:inputParameter><operaton:inputParameter name="a">2</operaton:inputParameter></operaton:inputOutput></bpmn:extensionElements></bpmn:userTask>`,
      UnsupportedExtensionFormError,
      `the Operaton extension content on ${ELEMENT('userTask')} cannot be imported`,
    ],
    [
      'a call activity naming nothing to call',
      `${LINEAR}    <bpmn:callActivity />`,
      UnsupportedCallActivityError,
      `call activity ${ELEMENT('callActivity')} cannot be imported`,
    ],
  ] as const)(
    'an element without an id refused past the id check names no minted id: %s',
    async (_title, content, refusal, subject) => {
      const err = await expectRefusal(
        xmlToIr(operatonDefs`${process(' isExecutable="true"', 'p', content)}`),
        refusal,
      );
      const minted = /\b[A-Z][A-Za-z]*_(p|SubProcess_p)(_\d+)?\b/;
      expect([
        err.message.split(': ')[0],
        Object.values(err).filter(
          (v) => typeof v === 'string' && minted.test(v),
        ),
      ]).toEqual([subject, []]);
    },
  );
});

describe('xmlToIr: a file with several executable processes', () => {
  const steps = (
    p: string,
    middle = `    <bpmn:userTask id="${p}_A" />`,
  ): string =>
    `    <bpmn:startEvent id="${p}_S" />
${middle}
    <bpmn:endEvent id="${p}_E" />
    <bpmn:sequenceFlow id="${p}_F1" sourceRef="${p}_S" targetRef="${p}_A" />
    <bpmn:sequenceFlow id="${p}_F2" sourceRef="${p}_A" targetRef="${p}_E" />`;
  const process = (id: string, attrs = '', content = steps(id)): string =>
    `  <bpmn:process id="${id}" isExecutable="true" ${TIME_TO_LIVE}${attrs}>\n${content}\n  </bpmn:process>`;
  const collaboration = (children: string): string =>
    `  <bpmn:collaboration id="C">\n${children}\n  </bpmn:collaboration>`;
  const participant = (id: string, ref: string, name?: string): string =>
    `    <bpmn:participant id="${id}"${name === undefined ? '' : ` name="${name}"`} processRef="${ref}" />`;
  const pool = (id: string, name: string, rebuilt: string): ImportWarning =>
    warning(
      id,
      `pool '${name}' (${id}) was not imported\nnote: Operaton reads a pool for the diagram alone, and ${rebuilt}`,
      'unmappedConstruct',
    );

  it.each<[string, string, string[], ImportWarning[]]>([
    [
      'pools named like their processes, or like the label derived from a nameless process id, joined by a message flow, import and warn for the flow alone',
      bpmnDefs`${collaboration(
        [
          participant('P1', 'order', 'Order'),
          participant('P2', 'billing', 'Billing'),
          participant('P3', 'shipping'),
          '    <bpmn:messageFlow id="MF" sourceRef="order_A" targetRef="P2" />',
        ].join('\n'),
      )}
${process('order', ' name="Order"')}
${process('billing')}
${process('shipping')}`,
      ['order', 'billing', 'shipping'],
      [
        warning(
          'MF',
          "message flow 'MF' from 'order_A' to 'P2' was not imported\nnote: Operaton reads no message flow, so the process runs the same without it",
          'unmappedConstruct',
        ),
      ],
    ],
    [
      'two pools named apart from their processes warn that the rebuilt pool takes the process name',
      bpmnDefs`${collaboration(
        [
          participant('P1', 'order', 'Customer'),
          participant('P2', 'billing', 'Accounting'),
        ].join('\n'),
      )}
${process('order', ' name="Order"')}
${process('billing')}`,
      ['order', 'billing'],
      [
        pool(
          'P1',
          'Customer',
          "the rebuilt pool around process 'order' is named after the process",
        ),
        pool(
          'P2',
          'Accounting',
          "the rebuilt pool around process 'billing' is named after the process",
        ),
      ],
    ],
    [
      'three executable processes without a collaboration import in document order',
      bpmnDefs`${process('c')}\n${process('a')}\n${process('b')}`,
      ['c', 'a', 'b'],
      [],
    ],
    [
      'two executable processes beside a non-executable pool import the two and warn for the third and its pool',
      bpmnDefs`${collaboration(
        [
          participant('P1', 'order', 'Order'),
          participant('P2', 'sketch', 'Sketch'),
        ].join('\n'),
      )}
${process('order', ' name="Order"')}
${process('sketch', '', steps('sketch')).replace('isExecutable="true"', 'isExecutable="false"')}
${process('billing')}`,
      ['order', 'billing'],
      [
        warning(
          'sketch',
          "process 'sketch' is not marked executable and was not imported\nnote: Operaton does not deploy it either",
          'unmappedConstruct',
        ),
        pool(
          'P2',
          'Sketch',
          "it refers to process 'sketch', which was not imported",
        ),
      ],
    ],
  ])('%s', async (_title, xml, ids, expectedWarnings) => {
    const { processes, warnings } = await xmlToIr(xml);
    expect([processes.map((p) => p.id), warnings]).toEqual([
      ids,
      expectedWarnings,
    ]);
  });

  it('every process receives the declarations it uses, and the unused ones go to the first', async () => {
    const xml = operatonDefs`  <bpmn:error id="Err_both" errorCode="BOTH" operaton:errorMessage="Both failed" />
  <bpmn:error id="Err_second" errorCode="SECOND" />
  <bpmn:error id="Err_unused" errorCode="UNUSED" />
  <bpmn:escalation id="Esc_second" escalationCode="ESC_SECOND" />
  <bpmn:escalation id="Esc_unused" escalationCode="ESC_UNUSED" />
${process(
  'first',
  '',
  `    <bpmn:startEvent id="first_S" />
    <bpmn:endEvent id="first_E"><bpmn:errorEventDefinition errorRef="Err_both" /></bpmn:endEvent>
    <bpmn:sequenceFlow id="first_F1" sourceRef="first_S" targetRef="first_E" />`,
)}
${process(
  'second',
  '',
  steps(
    'second',
    '    <bpmn:intermediateThrowEvent id="second_A"><bpmn:escalationEventDefinition escalationRef="Esc_second" /></bpmn:intermediateThrowEvent>',
  ).replace(
    '<bpmn:endEvent id="second_E" />',
    `<bpmn:endEvent id="second_E"><bpmn:errorEventDefinition errorRef="Err_both" /></bpmn:endEvent>
    <bpmn:subProcess id="second_H" triggeredByEvent="true">
      <bpmn:startEvent id="second_HS"><bpmn:errorEventDefinition errorRef="Err_second" /></bpmn:startEvent>
      <bpmn:endEvent id="second_HE" />
      <bpmn:sequenceFlow id="second_HF" sourceRef="second_HS" targetRef="second_HE" />
    </bpmn:subProcess>`,
  ),
)}
${process('third')}`;
    const { processes, warnings } = await xmlToIr(xml);
    const both = { name: 'BOTH', code: 'BOTH', message: 'Both failed' };
    expect([
      processes.map((p) => [p.id, p.errorDecls, p.escalationDecls]),
      warnings,
    ]).toEqual([
      [
        [
          'first',
          [both, { name: 'UNUSED', code: 'UNUSED' }],
          [{ name: 'ESC_UNUSED', code: 'ESC_UNUSED' }],
        ],
        [
          'second',
          [both, { name: 'SECOND', code: 'SECOND' }],
          [{ name: 'ESC_SECOND', code: 'ESC_SECOND' }],
        ],
        ['third', undefined, undefined],
      ],
      [],
    ]);
  });

  const linked = (p: string, catchId = `${p}_C`): string =>
    `    <bpmn:startEvent id="${p}_S" />
    <bpmn:intermediateThrowEvent id="${p}_T"><bpmn:linkEventDefinition name="L" /></bpmn:intermediateThrowEvent>
    <bpmn:intermediateCatchEvent id="${catchId}"><bpmn:linkEventDefinition name="L" /></bpmn:intermediateCatchEvent>
    <bpmn:endEvent id="${p}_E" />
    <bpmn:sequenceFlow id="${p}_F1" sourceRef="${p}_S" targetRef="${p}_T" />
    <bpmn:sequenceFlow id="${p}_F2" sourceRef="${catchId}" targetRef="${p}_E" />`;
  const messageStart = (p: string): string =>
    steps(p).replace(
      `<bpmn:startEvent id="${p}_S" />`,
      `<bpmn:startEvent id="${p}_S"><bpmn:messageEventDefinition messageRef="M_go" /></bpmn:startEvent>`,
    );

  it.each([
    [
      'two processes starting on one message name',
      bpmnDefs`  <bpmn:message id="M_go" name="Go" />
${process('a', '', messageStart('a'))}
${process('b', '', messageStart('b'))}`,
      'b_S',
      "processes 'a' and 'b' both start on message 'Go'",
      'note: Operaton fails the deployment on a second message start of one name',
    ],
    [
      'two message starts of one name in one process',
      bpmnDefs`  <bpmn:message id="M_go" name="Go" />
${process(
  'a',
  '',
  messageStart('a').replace(
    '<bpmn:endEvent id="a_E" />',
    `<bpmn:endEvent id="a_E" />
    <bpmn:startEvent id="a_S2"><bpmn:messageEventDefinition messageRef="M_go" /></bpmn:startEvent>
    <bpmn:sequenceFlow id="a_F3" sourceRef="a_S2" targetRef="a_A" />`,
  ),
)}`,
      'a_S2',
      "starts 'a_S' and 'a_S2' of process 'a' both start on message 'Go'",
      'note: Operaton fails the deployment on a second message subscription of one name in one scope',
    ],
    [
      'one link name caught in two processes',
      bpmnDefs`${process('a', '', linked('a'))}
${process('b', '', linked('b'))}`,
      'b_C',
      "link catches 'a_C' and 'b_C' both catch link 'L'",
      'note: Operaton fails the deployment on a second catch of one link name in a file',
    ],
  ])(
    'refuses %s, as Operaton does',
    async (_title, xml, elementId, detail, note) => {
      await expectEventRefusal(xml, elementId, detail, [note]);
    },
  );

  it('a message or signal root used only by a later process is not reported unreferenced', async () => {
    const xml = bpmnDefs`  <bpmn:message id="M_ping" name="Ping" />
  <bpmn:message id="M_never" name="Never" />
  <bpmn:signal id="Sig_go" name="Go" />
${process('first')}
${process(
  'second',
  '',
  steps(
    'second',
    '    <bpmn:intermediateCatchEvent id="second_A"><bpmn:messageEventDefinition messageRef="M_ping" /></bpmn:intermediateCatchEvent>',
  ).replace(
    '<bpmn:endEvent id="second_E" />',
    '<bpmn:endEvent id="second_E"><bpmn:signalEventDefinition signalRef="Sig_go" /></bpmn:endEvent>',
  ),
)}`;
    const { warnings } = await xmlToIr(xml);
    expect(warnings).toEqual([
      warning(
        'M_never',
        "message 'Never' declared by root 'M_never' was not imported\nnote: no 'on', 'throw' or 'emit' uses it",
        'unreferencedRoot',
      ),
    ]);
  });
});

describe('xmlToIr: start, end, and emit triggers', () => {
  const MESSAGE_ROOT =
    '  <bpmn:message id="Message_1" name="OrderReceived" />\n';
  const MESSAGE_DEF =
    '<bpmn:messageEventDefinition id="md" messageRef="Message_1" />';

  interface EventXmlOptions {
    attrs?: string;
    roots?: string;
    defs?: typeof bpmnDefs;
  }

  const startTriggerXml = (
    definition: string,
    { attrs = '', roots = '', defs = bpmnDefs }: EventXmlOptions = {},
  ): string =>
    defs`${roots}  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="TStart" ${attrs}>
      ${definition}
    </bpmn:startEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="TStart" targetRef="E" />
  </bpmn:process>`;

  const endTriggerXml = (
    definition: string,
    {
      attrs = '',
      roots = MESSAGE_ROOT,
      defs = operatonDefs,
    }: EventXmlOptions = {},
  ): string =>
    defs`${roots}  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
    <bpmn:endEvent id="Typed" ${attrs}>
      ${definition}
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Typed" />
  </bpmn:process>`;

  const emitXml = (definition: string): string =>
    operatonDefs`${MESSAGE_ROOT}  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
    <bpmn:intermediateThrowEvent id="Emit1">
      ${definition}
    </bpmn:intermediateThrowEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Emit1" />
    <bpmn:sequenceFlow id="F2" sourceRef="Emit1" targetRef="E" />
  </bpmn:process>`;

  const sendDef = (attrs: string): string =>
    `<bpmn:messageEventDefinition id="md" messageRef="Message_1" ${attrs} />`;

  const messageDefWith = (attrs: string, children: string): string =>
    `<bpmn:messageEventDefinition id="md" messageRef="Message_1" ${attrs}>
        <bpmn:extensionElements>
${children}
        </bpmn:extensionElements>
      </bpmn:messageEventDefinition>`;

  const IGNORED = [
    'note: Operaton ignores the trigger and starts the process as if none were written, so importing it would write back a document the engine runs differently from what it says',
  ];
  const subWith = (tag: string, content: string): string =>
    bpmnDoc`    <bpmn:startEvent id="S" />
    <${tag} id="Sub">
${content}
    </${tag}>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Sub" />
    <bpmn:sequenceFlow id="F2" sourceRef="Sub" targetRef="E" />`;

  it.each([
    [
      'a start on an escalation, which Operaton ignores',
      startTriggerXml('<bpmn:escalationEventDefinition id="d" />'),
      'TStart',
      'a process cannot start on an escalation',
      [
        ...IGNORED,
        "help: catch it with 'on escalation' inside the scope that raises it",
      ],
    ],
    [
      'a start on compensation, which Operaton ignores',
      startTriggerXml('<bpmn:compensateEventDefinition id="d" />'),
      'TStart',
      'a process cannot start on compensation',
      [...IGNORED, "help: undo a step with 'on <step>: compensation { ... }'"],
    ],
    [
      'a message start whose message name embeds an expression',
      startTriggerXml(MESSAGE_DEF, {
        roots: '  <bpmn:message id="Message_1" name="Order-${type}" />\n',
      }),
      'TStart',
      "the message name 'Order-${type}' of a message start event is an expression",
      [
        'note: Operaton rejects an expression there, because a process that has not started yet has no variables to evaluate it against',
        'help: give the message a fixed name',
      ],
    ],
    [
      'two plain starts in a process, which selectInitial fails the deployment on',
      bpmnDefs`  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S1" />
    <bpmn:startEvent id="S2" />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S1" targetRef="E" />
    <bpmn:sequenceFlow id="F2" sourceRef="S2" targetRef="E" />
  </bpmn:process>`,
      'S2',
      "the process 'p' has 2 plain or timer starts",
      [
        'note: Operaton fails the deployment on it ("multiple none start events or timer start events not supported on process definition")',
        'help: leave one plain or timer start, and give the others a message, signal or condition trigger',
      ],
    ],
    [
      'two starts in a subprocess',
      subWith(
        'bpmn:subProcess',
        `      <bpmn:startEvent id="S1" />
      <bpmn:startEvent id="S2" />
      <bpmn:endEvent id="SubEnd" />
      <bpmn:sequenceFlow id="SF1" sourceRef="S1" targetRef="SubEnd" />`,
      ),
      'Sub',
      'it has 2 start events',
      [
        'note: BPMNscript writes one entry point per subprocess or transaction, so a second start has nowhere to go',
        'help: leave one start and connect the steps that followed the others onto it',
      ],
    ],
    [
      'a trigger on the start of a subprocess',
      oneNodeDoc('subProcess', {
        id: 'Sub',
        doc: bpmnDoc,
        children: `<bpmn:startEvent id="SubStart"><bpmn:timerEventDefinition /></bpmn:startEvent>
      <bpmn:endEvent id="SubEnd" />
      <bpmn:sequenceFlow id="SF1" sourceRef="SubStart" targetRef="SubEnd" />`,
      }),
      'SubStart',
      'a subprocess cannot start on a trigger',
      [
        'note: Operaton rejects one there when it parses the file, since a subprocess is entered from the surrounding process',
        "help: put the trigger on an 'on' handler inside the subprocess if it should react to an event",
      ],
    ],
    [
      'a class with a resultVariable on an emit, quoting the engine',
      emitXml(
        sendDef(
          'operaton:class="com.example.Send" operaton:resultVariable="r"',
        ),
      ),
      'Emit1',
      "its message definition binds a Java class with a result variable ('operaton:class', 'operaton:resultVariable')",
      [
        "note: Operaton refuses to deploy it with \"'resultVariableName' not supported for intermediateMessageThrowEvent elements using 'class'\"",
      ],
    ],
    [
      'an expression with a resultVariable on a message end, whose value the engine stores',
      endTriggerXml(
        sendDef(
          'operaton:expression="${sender.send()}" operaton:resultVariable="r"',
        ),
      ),
      'Typed',
      "its message definition binds an expression with a result variable ('operaton:expression', 'operaton:resultVariable=\"r\"')",
      [
        "note: Operaton stores the expression's value under it, and a thrown message in BPMNscript takes no result variable, so dropping it would change what runs",
      ],
    ],
  ])('%s refuses', async (_title, xml, elementId, detail, notes) => {
    await expectEventRefusal(xml, elementId, detail, notes);
  });

  it.each([
    [
      'a start on an error imports as a plain start, with one warning',
      startTriggerXml('<bpmn:errorEventDefinition id="d" />'),
    ],
    [
      'a start on a named error imports the same, and the error root stays declared',
      startTriggerXml(
        '<bpmn:errorEventDefinition id="d" errorRef="Error_X" />',
        {
          roots: '  <bpmn:error id="Error_X" errorCode="X" />\n',
        },
      ),
    ],
  ])('%s', async (_title, xml) => {
    const { processes, warnings } = await xmlToIr(xml);
    expect(byId(processes[0], 'TStart')).toEqual({
      kind: 'startEvent',
      id: 'TStart',
    });
    expect(warnings).toEqual([
      {
        elementId: 'TStart',
        category: 'unmappedConstruct',
        message:
          "the error trigger on start 'TStart' was not imported\n" +
          'note: Operaton ignores it and starts the process as if none were written',
      },
    ]);
    const { diagnostics } = await validate(irToDsl(processes).source);
    expect(diagnostics.map((d) => d.message)).toEqual([]);
  });

  it('an error start beside a plain start fails the deployment like two plain starts', async () => {
    await expectEventRefusal(
      bpmnDefs`  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S1"><bpmn:errorEventDefinition id="d" /></bpmn:startEvent>
    <bpmn:startEvent id="S2" />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S1" targetRef="E" />
    <bpmn:sequenceFlow id="F2" sourceRef="S2" targetRef="E" />
  </bpmn:process>`,
      'S2',
      "the process 'p' has 2 plain or timer starts",
      [
        'note: Operaton fails the deployment on it ("multiple none start events or timer start events not supported on process definition")',
        'help: leave one plain or timer start, and give the others a message, signal or condition trigger',
      ],
    );
  });

  const EVENT_PROPERTIES = `<bpmn:extensionElements>
        <operaton:properties>
          <operaton:property name="k" value="v" />
        </operaton:properties>
      </bpmn:extensionElements>
      `;

  const neverWritten = (attr: string, binding: string): string =>
    `setting '${attr}' on 'Typed' was not imported\n` +
    'note: Operaton hands it to an expression ' +
    `binding alone, so ${binding} never writes it`;

  const readOffThrow = (what: string, carrier: string): string =>
    `${what} on 'Typed' was not imported\n` +
    `note: Operaton reads it off ${carrier} of a ` +
    `thrown message bound with 'operaton:type="external"', ` +
    'and the throw in BPMNscript has no position for it, so the rebuilt ' +
    'document runs without it';

  const neverReadOnThrow = (what: string): string =>
    `${what} on 'Typed' was not imported\n` +
    'note: Operaton reads it on a thrown message bound with ' +
    `'operaton:type="external"' alone, so the event runs as written without it`;

  const throwOnly = (what: string): string =>
    `${what} on 'TStart' was not imported\n` +
    "note: it only takes effect on a throw ('throw message' or 'emit " +
    "message'), and has no effect on a catch";

  const FIELD_HOME =
    'BPMNscript carries an injected field on the step, the listener or the ' +
    'thrown message whose class or delegate binding receives it, on the step whose ' +
    'built-in mail or shell behaviour does, and on no other position';

  const ERROR_ROOTS =
    MESSAGE_ROOT + '  <bpmn:error id="Error_X" errorCode="X" />\n';

  it.each([
    {
      case: 'a message emit carries its implementation',
      xml: emitXml(sendDef('operaton:delegateExpression="${sender}"')),
      id: 'Emit1',
      binding: delegateBinding('${sender}'),
      warnings: [],
    },
    {
      case: 'a topic with no external type names no worker and is dropped',
      xml: endTriggerXml(sendDef('operaton:topic="send-ack"')),
      id: 'Typed',
      binding: undefined,
      warnings: [
        "setting 'topic' on 'Typed' was not imported\n" +
          'note: it only takes effect alongside \'operaton:type="external"\', and on its own names no external worker',
      ],
    },
    {
      case: 'a result variable beside an external type is dropped: the type branch never writes it',
      xml: endTriggerXml(
        sendDef(
          'operaton:type="external" operaton:topic="send-ack" operaton:resultVariable="r"',
        ),
      ),
      id: 'Typed',
      binding: externalBinding('send-ack'),
      warnings: [
        neverWritten('resultVariable', `an 'operaton:type="external"' binding`),
      ],
    },
    {
      case: 'a result variable on a definition naming no implementation is dropped: nothing runs to write it',
      xml: endTriggerXml(sendDef('operaton:resultVariableName="r"')),
      id: 'Typed',
      binding: undefined,
      warnings: [
        neverWritten(
          'resultVariableName',
          'a definition naming no implementation',
        ),
      ],
    },
    {
      case: 'a field beside a class carries into the class the engine injects it into, read by the rules of a step',
      xml: endTriggerXml(
        messageDefWith(
          'operaton:class="com.example.Send"',
          '          <operaton:field name="to" stringValue="ops" />\n' +
            '          <operaton:field name="body"><operaton:expression>${text}</operaton:expression></operaton:field>\n' +
            '          <operaton:field name="raw" stringValue="${text}" />',
        ),
      ),
      id: 'Typed',
      binding: {
        ...classBinding('com.example.Send'),
        fields: [
          { name: 'to', value: 'ops' },
          { name: 'body', value: '${text}' },
          { name: 'raw', value: '${text}', literal: true },
        ],
      },
      warnings: [],
    },
    {
      case: 'a field beside a delegate expression carries into the delegate, and a plain-text expression field is rewritten as on a step',
      xml: endTriggerXml(
        messageDefWith(
          'operaton:delegateExpression="${sender}"',
          '          <operaton:field name="to"><operaton:expression>ops</operaton:expression></operaton:field>',
        ),
      ),
      id: 'Typed',
      binding: {
        ...delegateBinding('${sender}'),
        fields: [{ name: 'to', value: 'ops' }],
      },
      warnings: [
        "injected field 'to' on the message definition of 'Typed' is rewritten from an 'expression' attribute or child to a 'stringValue' attribute\n" +
          'note: its text holds no expression, so the delegate reads the same value',
      ],
    },
    {
      case: 'a field beside an expression is dropped: the engine injects into a class or a delegate alone',
      xml: endTriggerXml(
        messageDefWith(
          'operaton:expression="${sender.send()}"',
          '          <operaton:field name="to" stringValue="ops" />',
        ),
      ),
      id: 'Typed',
      binding: exprBinding('${sender.send()}'),
      warnings: [
        "injected field 'to' on the message definition of 'Typed' was not imported\n" +
          `note: ${FIELD_HOME}, and Operaton injects a field into a class or a delegate binding and into no other`,
      ],
    },
    {
      case: 'a task priority and a property list beside an external type are two engine-read drops',
      xml: endTriggerXml(
        EVENT_PROPERTIES +
          sendDef(
            'operaton:type="external" operaton:topic="send-ack" operaton:taskPriority="7"',
          ),
      ),
      id: 'Typed',
      binding: externalBinding('send-ack'),
      warnings: [
        readOffThrow("setting 'taskPriority'", 'the message definition'),
        readOffThrow("'operaton:properties' block", 'the event element'),
      ],
    },
    {
      case: 'the three extras beside a class are each a setting the engine never reads there',
      xml: endTriggerXml(
        EVENT_PROPERTIES +
          messageDefWith(
            'operaton:class="com.example.Send" operaton:taskPriority="7"',
            '          <operaton:errorEventDefinition id="Map_1" errorRef="Error_X" expression="${true}" />',
          ),
        { roots: ERROR_ROOTS },
      ),
      id: 'Typed',
      binding: classBinding('com.example.Send'),
      warnings: [
        neverReadOnThrow("setting 'taskPriority'"),
        neverReadOnThrow("'operaton:errorEventDefinition' named 'Map_1'"),
        neverReadOnThrow("'operaton:properties' block"),
      ],
    },
    {
      case: 'the extras on a caught message are throw-only settings, one warning each',
      xml: startTriggerXml(
        messageDefWith(
          'operaton:taskPriority="7" operaton:resultVariable="r"',
          '          <operaton:field name="to" stringValue="ops" />\n' +
            '          <operaton:errorEventDefinition id="Map_1" errorRef="Error_X" expression="${true}" />\n' +
            '          <operaton:connector><operaton:connectorId>http-connector</operaton:connectorId></operaton:connector>',
        ),
        { roots: ERROR_ROOTS, defs: operatonDefs },
      ),
      id: 'TStart',
      binding: undefined,
      warnings: [
        throwOnly("setting 'taskPriority'"),
        throwOnly("setting 'resultVariable'"),
        throwOnly("'operaton:field' named 'to'"),
        throwOnly("'operaton:errorEventDefinition' named 'Map_1'"),
        throwOnly("'operaton:connector'"),
      ],
    },
  ])('$case', async ({ xml, id, binding, warnings: expected }) => {
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(xml);
    const node = byId(ir, id);
    expect('binding' in node ? node.binding : undefined).toEqual(binding);
    expect(warnings.map((w) => w.message)).toEqual(expected);
  });

  const HTTP_CONNECTOR = (io = ''): string =>
    `          <operaton:connector>
            <operaton:connectorId>http-connector</operaton:connectorId>${io}
          </operaton:connector>`;
  const REQUEST_AND_RESPONSE =
    '<operaton:inputOutput><operaton:inputParameter name="url">http://example.com/orders</operaton:inputParameter>' +
    '<operaton:outputParameter name="status">${statusCode}</operaton:outputParameter></operaton:inputOutput>';
  const HTTP: ServiceTaskBinding = {
    kind: 'connector',
    connectorId: 'http-connector',
    inputParameters: [ioParam('url', textValue('http://example.com/orders'))],
    outputParameters: [ioParam('status', textValue('${statusCode}'))],
  };
  const BARE_CONNECTOR: ServiceTaskBinding = {
    kind: 'connector',
    connectorId: 'http-connector',
  };

  it.each([
    {
      case: 'a message end imports a connector with its request and response',
      xml: endTriggerXml(
        messageDefWith('', HTTP_CONNECTOR(REQUEST_AND_RESPONSE)),
      ),
      id: 'Typed',
      binding: HTTP,
      warnings: [],
    },
    {
      case: 'an emit imports a connector with neither',
      xml: emitXml(messageDefWith('', HTTP_CONNECTOR())),
      id: 'Emit1',
      binding: BARE_CONNECTOR,
      warnings: [],
    },
    {
      case: 'a message definition without a reference imports its connector',
      xml: endTriggerXml(
        `<bpmn:messageEventDefinition>${extensionElements(HTTP_CONNECTOR())}</bpmn:messageEventDefinition>`,
        { roots: '' },
      ),
      id: 'Typed',
      binding: BARE_CONNECTOR,
      warnings: [],
    },
    {
      case: 'a class beside a connector is dropped, since the plug-in replaces what it built',
      xml: endTriggerXml(
        messageDefWith('operaton:class="com.example.Send"', HTTP_CONNECTOR()),
      ),
      id: 'Typed',
      binding: BARE_CONNECTOR,
      warnings: [
        "setting 'class' on 'Typed' was not imported\n" +
          "note: it has no effect alongside 'operaton:connector'",
      ],
    },
    {
      case: 'a field beside a connector is dropped: the engine injects into a class or a delegate alone',
      xml: endTriggerXml(
        messageDefWith(
          '',
          `${HTTP_CONNECTOR()}\n          <operaton:field name="to" stringValue="ops" />`,
        ),
      ),
      id: 'Typed',
      binding: BARE_CONNECTOR,
      warnings: [
        "injected field 'to' on the message definition of 'Typed' was not imported\n" +
          `note: ${FIELD_HOME}, and Operaton injects a field into a class or a delegate binding and into no other`,
      ],
    },
  ])('$case', async ({ xml, id, binding, warnings: expected }) => {
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(xml);
    const node = byId(ir, id);
    expect([
      'binding' in node ? node.binding : undefined,
      warnings.map((w) => w.message),
    ]).toEqual([binding, expected]);
    const reimported = await xmlToIr(await irToXml([ir]));
    expect(byId(reimported.processes[0], id)).toEqual(node);
  });

  it('a thrown message with a connector without an id is refused as the plug-in refuses it', async () => {
    await expectEventRefusal(
      endTriggerXml(
        messageDefWith(
          '',
          '<operaton:connector><operaton:connectorId> </operaton:connectorId></operaton:connector>',
        ),
      ),
      'Typed',
      "its message definition binds an 'operaton:connector' without a 'connectorId'",
      ['note: Operaton refuses to deploy it'],
    );
  });
});

describe('xmlToIr: imports a repetition', () => {
  const repeat = (attrs = '', children = ''): string =>
    `<bpmn:multiInstanceLoopCharacteristics ${attrs}>${children}</bpmn:multiInstanceLoopCharacteristics>`;

  const repeatedTaskDoc = (attrs = '', children = ''): string =>
    oneNodeDoc('userTask', { children: repeat(attrs, children) });

  const on = (category: ImportWarning['category'], message: string) => ({
    elementId: 'T',
    category,
    message,
  });

  const both = (pair: string, rule: string, kept: string, dropped: string) =>
    on(
      'extensionAttribute',
      pair.replace(' name ', ` on 'T' both name `) +
        `, and '${dropped}' was dropped\nnote: ${rule}, so '${kept}' was imported`,
    );

  const unreadOnRepetition = (what: string): string =>
    `${what} on the repetition of 'T' was not imported\n` +
    'note: Operaton does not read it, so the imported process runs the same';

  it.each<[string, string, string, object, unknown[]]>([
    [
      'isSequential="true" imports the runs as sequential',
      'operaton:collection="lines" isSequential="true"',
      '',
      { collection: 'lines', sequential: true },
      [],
    ],
    [
      'operaton:collection and bpmn:loopDataInputRef spelling two variable names import the second',
      'operaton:collection="items"',
      '<bpmn:loopDataInputRef>lines</bpmn:loopDataInputRef>',
      { collection: 'lines' },
      [
        both(
          "'operaton:collection' and 'bpmn:loopDataInputRef' name the collection",
          "Operaton writes both into the same field, and 'bpmn:loopDataInputRef' second",
          'lines',
          'items',
        ),
      ],
    ],
    [
      'an expression collection outranks a bpmn:loopDataInputRef variable name',
      'operaton:collection="${items}"',
      '<bpmn:loopDataInputRef>lines</bpmn:loopDataInputRef>',
      { collection: '${items}' },
      [
        both(
          "'operaton:collection' and 'bpmn:loopDataInputRef' name the collection",
          "Operaton keeps an expression (a value containing '{') and a " +
            'variable name apart and reads the expression first',
          '${items}',
          'lines',
        ),
      ],
    ],
    ...[
      ['a keyword', 'user'],
      ['an expression', '${invoice}'],
      ['a name with a space', 'my var'],
    ].map(([what, name]): [string, string, string, object, unknown[]] => [
      `${what} as the element variable imports as written`,
      `operaton:collection="lines" operaton:elementVariable="${name}"`,
      '',
      { collection: 'lines', elementVariable: name },
      [],
    ]),
    [
      'a bpmn:inputDataItem name the plain form cannot spell imports as written',
      'operaton:collection="lines"',
      '<bpmn:inputDataItem id="Item" name="my var" />',
      { collection: 'lines', elementVariable: 'my var' },
      [],
    ],
    [
      'a bpmn:inputDataItem shadows operaton:elementVariable',
      'operaton:collection="lines" operaton:elementVariable="item"',
      '<bpmn:inputDataItem id="Item" name="line" />',
      { collection: 'lines', elementVariable: 'line' },
      [
        both(
          "'bpmn:inputDataItem' and 'operaton:elementVariable' name what each run sees",
          "Operaton writes both into the same field, and 'bpmn:inputDataItem' second",
          'line',
          'item',
        ),
      ],
    ],
    [
      'a bpmn:completionCondition carrying a language imports the template, warning that the engine reads no language',
      'operaton:collection="lines"',
      '<bpmn:completionCondition language="groovy">${nrOfCompletedInstances &gt; 1}</bpmn:completionCondition>',
      {
        collection: 'lines',
        completionCondition: '${nrOfCompletedInstances > 1}',
      },
      [
        on(
          'unmappedConstruct',
          "'language=\"groovy\"' on the 'bpmn:completionCondition' of 'T' was not imported\n" +
            'note: Operaton evaluates the text alone as an expression and reads no language, so the imported step runs the same',
        ),
      ],
    ],
    [
      'the older async spelling on the loop element carries asyncBefore and names the respelling',
      'operaton:collection="lines" operaton:async="true"',
      '',
      { collection: 'lines', asyncBefore: true },
      [on('rewritten', asyncRespellingMessage("the repetition of 'T'"))],
    ],
    ...(
      [
        [
          'a bpmn:loopDataOutputRef',
          '',
          '<bpmn:loopDataOutputRef>results</bpmn:loopDataOutputRef>',
          unreadOnRepetition("'bpmn:loopDataOutputRef'"),
        ],
        [
          'behavior="One"',
          'behavior="One"',
          '',
          unreadOnRepetition(`'behavior="One"'`),
        ],
        [
          'an operaton:jobPriority',
          'operaton:jobPriority="10"',
          '',
          unreadOnRepetition("'operaton:jobPriority'"),
        ],
        [
          'an attribute BPMN does not declare',
          'bogus="x"',
          '',
          "attribute 'bogus' on 'T' was not imported\n" +
            'note: BPMN does not declare it, and BPMNscript imports the executable flow and the engine settings on its steps, and nothing declared or drawn beside it',
        ],
      ] as const
    ).map(
      ([what, attrs, children, message]): [
        string,
        string,
        string,
        object,
        unknown[],
      ] => [
        `${what} on the repetition is reported as dropped`,
        `operaton:collection="lines" ${attrs}`,
        children,
        { collection: 'lines' },
        [on('unmappedConstruct', message)],
      ],
    ),
  ])('%s', async (_title, attrs, children, loop, expected) => {
    const { node, warnings } = await importOnly(
      repeatedTaskDoc(attrs, children),
      'userTask',
    );
    expect(node.loop).toEqual(loop);
    expect(warnings).toEqual(expected);
  });

  it.each([
    [
      'neither a count nor a collection',
      repeatedTaskDoc(),
      'it sets neither a number of runs nor a collection to run over',
      'Operaton refuses to deploy that',
    ],
    [
      'an empty bpmn:loopCardinality',
      repeatedTaskDoc('', '<bpmn:loopCardinality />'),
      "its 'bpmn:loopCardinality' is empty",
      'Operaton has no number of runs to read',
    ],
    [
      'a fractional bpmn:loopCardinality',
      repeatedTaskDoc('', '<bpmn:loopCardinality>3.5</bpmn:loopCardinality>'),
      "its 'bpmn:loopCardinality' is '3.5', which BPMNscript cannot write back unchanged",
      'BPMNscript writes a count as a plain whole number or as an expression, and this body is neither',
    ],
    [
      'an element variable with no collection',
      repeatedTaskDoc(
        'operaton:elementVariable="line"',
        '<bpmn:loopCardinality>3</bpmn:loopCardinality>',
      ),
      "it names 'line' for each run to see but no collection to take it from",
      'Operaton refuses to deploy that',
    ],
    [
      'an operaton:outputParameter on a repeated step',
      oneNodeDoc('userTask', {
        children: `${extensionElements(
          `        <operaton:inputOutput>
          <operaton:outputParameter name="result">ok</operaton:outputParameter>
        </operaton:inputOutput>`,
        )}${repeat('operaton:collection="lines"')}`,
      }),
      "it maps an 'operaton:outputParameter'",
      'Operaton fails the deployment on it ("operaton:outputParameter not allowed for multi-instance constructs")',
    ],
  ])('%s is refused', async (_title, xml, detail, note) => {
    const e = await expectRefusal<UnsupportedLoopCharacteristicsError>(
      xmlToIr(xml),
      UnsupportedLoopCharacteristicsError,
      detail,
    );
    expect([e.elementId, e.loopType, e.message]).toEqual([
      'T',
      'bpmn:MultiInstanceLoopCharacteristics',
      `repetition on 'T' cannot be imported: ${detail}\nnote: ${note}`,
    ]);
  });

  it.each([
    [
      'an element variable',
      repeatedTaskDoc(
        'operaton:collection="lines" operaton:elementVariable="a&#10;b"',
      ),
    ],
    [
      'a bpmn:inputDataItem name',
      repeatedTaskDoc(
        'operaton:collection="lines"',
        '<bpmn:inputDataItem id="Item" name="a&#10;b" />',
      ),
    ],
  ])(
    'an element variable holding a line break is refused (%s)',
    async (_title, xml) => {
      const e = await expectRefusal(
        xmlToIr(xml),
        UnsupportedVariableNameError,
        "its element variable names the variable 'a\\nb', which BPMNscript cannot write back unchanged",
      );
      expect(e.message.split('\n').slice(1)).toEqual([
        `note: ${VARIABLE_NAME_RULE}`,
      ]);
    },
  );

  const loopedHandler = (loop: string, roots = ''): string =>
    handlerDoc(
      '<bpmn:signalEventDefinition id="SigDef" signalRef="Signal_Escalate" />',
      { roots },
    ).replace(
      '<bpmn:subProcess id="Handler" triggeredByEvent="true">',
      `<bpmn:subProcess id="Handler" triggeredByEvent="true">\n      ${loop}`,
    );

  it('an event handler carrying a multi-instance repetition is refused', async () => {
    const e = await expectRefusal(
      xmlToIr(
        loopedHandler(
          repeat('', '<bpmn:loopCardinality>2</bpmn:loopCardinality>'),
        ),
      ),
      UnsupportedLoopCharacteristicsError,
      'an event handler cannot be repeated',
    );
    expect(e.message).toBe(
      "repetition on 'Handler' cannot be imported: an event handler cannot be repeated\n" +
        'note: an event handler is entered by its trigger',
    );
  });

  it('an event handler carrying a standard loop imports as a step that runs once, same as any other host', async () => {
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(
      loopedHandler(
        '<bpmn:standardLoopCharacteristics />',
        '  <bpmn:signal id="Signal_Escalate" name="Escalate" />\n',
      ),
    );
    expect(subProcess(ir, 'Handler').loop).toBeUndefined();
    expect(warnings).toEqual([
      {
        elementId: 'Handler',
        category: 'unmappedConstruct',
        message:
          "'bpmn:standardLoopCharacteristics' on 'Handler' was not imported\n" +
          'note: Operaton deploys the step and runs it once, and the imported step runs once too',
      },
    ]);
  });
});

describe('xmlToIr: a scripted condition on a sequence flow or a conditional event definition', () => {
  const flowDoc = (
    conditionAttrs: string,
    body = '${amount &gt; 1000}',
    flowAttrs = '',
    plainFlowAttrs = '',
  ): string =>
    operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:exclusiveGateway id="X" />
    <bpmn:userTask id="T" />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="X" />
    <bpmn:sequenceFlow id="F2" sourceRef="X" targetRef="T" ${flowAttrs}>
      <bpmn:conditionExpression ${conditionAttrs}>${body}</bpmn:conditionExpression>
    </bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="F3" sourceRef="X" targetRef="E" ${plainFlowAttrs} />
    <bpmn:sequenceFlow id="F4" sourceRef="T" targetRef="E" />`;
  const conditionOf = (ir: BpmnProcess): ConditionValue | undefined =>
    ir.sequenceFlows.find((f) => f.id === 'F2')?.conditionExpression;
  const XSI = 'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"';

  const boundaryConditionDoc = (conditionAttrs: string): string =>
    operatonDoc`    <bpmn:startEvent id="PStart" />
    <bpmn:userTask id="Review" />
    <bpmn:boundaryEvent id="Owner" attachedToRef="Review">
      <bpmn:conditionalEventDefinition id="CondDef">
        <bpmn:condition ${conditionAttrs}>\${amount &gt; 1000}</bpmn:condition>
      </bpmn:conditionalEventDefinition>
    </bpmn:boundaryEvent>
    <bpmn:endEvent id="PEnd" />
    <bpmn:sequenceFlow id="F1" sourceRef="PStart" targetRef="Review" />
    <bpmn:sequenceFlow id="F2" sourceRef="Review" targetRef="PEnd" />`;

  const TEXPRESSION =
    'note: Operaton fails the deployment on it ("Invalid type, only tFormalExpression is currently supported")';

  it.each([
    [
      'xsi:type="bpmn:tExpression" fails the deployment',
      flowDoc(`xsi:type="bpmn:tExpression" ${XSI}`),
      'F2',
      'it is typed \'xsi:type="bpmn:tExpression"\'',
      TEXPRESSION,
    ],
    [
      'an unprefixed xsi:type="tExpression" in a bpmn:-prefixed document, which moddle drops before any reader sees it, fails the deployment',
      flowDoc(`xsi:type="tExpression" ${XSI}`),
      'F2',
      'it is typed \'xsi:type="tExpression"\'',
      TEXPRESSION,
    ],
  ])('%s, and refuses', async (_title, xml, elementId, detail, note) => {
    const e = await expectRefusal<UnsupportedConditionExpressionError>(
      xmlToIr(xml),
      UnsupportedConditionExpressionError,
      detail,
    );
    expect([e.elementId, e.message]).toEqual([
      elementId,
      [`condition on '${elementId}' cannot be imported: ${detail}`, note].join(
        '\n',
      ),
    ]);
  });

  it('a lone operaton:resource on a boundary conditional event warns that it takes effect only beside a language', async () => {
    const { warnings } = await xmlToIr(
      boundaryConditionDoc('operaton:resource="deployment://check.groovy"'),
    );
    expect(warnings).toEqual([
      {
        elementId: 'Owner',
        category: 'extensionAttribute',
        message:
          "setting 'operaton:resource' on 'Owner' was not imported\n" +
          "note: it only takes effect alongside a 'language' attribute, and on its own the condition runs as the expression written in the body",
      },
    ]);
  });

  it.each([
    [
      'an unprefixed xsi:type="tFormalExpression" in a bpmn:-prefixed document, which moddle drops and parseConditionExpression resolves against BPMN20_NS, imports as the formal expression the engine reads',
      flowDoc(`xsi:type="tFormalExpression" ${XSI}`),
    ],
    [
      'an unprefixed xsi:type="tFormalExpression" in a default-namespace document imports as the formal expression the engine reads',
      `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" ${XSI} targetNamespace="http://test">
  <process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <startEvent id="S" />
    <exclusiveGateway id="X" />
    <userTask id="T" />
    <endEvent id="E" />
    <sequenceFlow id="F1" sourceRef="S" targetRef="X" />
    <sequenceFlow id="F2" sourceRef="X" targetRef="T">
      <conditionExpression xsi:type="tFormalExpression">\${amount &gt; 1000}</conditionExpression>
    </sequenceFlow>
    <sequenceFlow id="F3" sourceRef="X" targetRef="E" />
    <sequenceFlow id="F4" sourceRef="T" targetRef="E" />
  </process>
</definitions>`,
    ],
  ])('%s', async (_title, xml) => {
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(xml);
    expect(conditionOf(ir)).toBe('${amount > 1000}');
    expect(warnings).toEqual([]);
  });

  it.each([
    [
      'a conditioned flow named other than its condition text',
      'name="yes"',
      '',
      [
        {
          elementId: 'F2',
          category: 'label',
          message:
            "name 'yes' on the flow 'F2' was not imported\n" +
            "note: the script has no label for a flow, and the rebuilt document names it by its condition ('amount > 1000')",
        },
      ],
    ],
    [
      'an unconditioned flow named at all',
      '',
      'name="no"',
      [
        {
          elementId: 'F3',
          category: 'label',
          message:
            "name 'no' on the flow 'F3' was not imported\n" +
            'note: the script has no label for a flow, and the rebuilt document leaves it unnamed',
        },
      ],
    ],
  ])(
    '%s reports the label only when the rebuilt document would lose it',
    async (_title, flowAttrs, plainFlowAttrs, expected) => {
      const { warnings } = await xmlToIr(
        flowDoc('', '${amount &gt; 1000}', flowAttrs, plainFlowAttrs),
      );
      expect(warnings).toEqual(expected);
    },
  );

  /** One conditioned element per slot Operaton builds a script condition for. */
  const SCRIPT_SLOTS = {
    flow: (attrs: string, body: string) => flowDoc(attrs, body),
    'unprefixed flow': (attrs: string, body: string) =>
      flowDoc(`xsi:type="tFormalExpression" ${XSI} ${attrs}`, body),
    'conditional catch': (attrs: string, body: string) =>
      operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:intermediateCatchEvent id="C">
      <bpmn:conditionalEventDefinition>
        <bpmn:condition ${attrs}>${body}</bpmn:condition>
      </bpmn:conditionalEventDefinition>
    </bpmn:intermediateCatchEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="C" />
    <bpmn:sequenceFlow id="F2" sourceRef="C" targetRef="E" />`,
    boundary: (attrs: string, body: string) =>
      operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:userTask id="T" />
    <bpmn:boundaryEvent id="B" attachedToRef="T">
      <bpmn:conditionalEventDefinition>
        <bpmn:condition ${attrs}>${body}</bpmn:condition>
      </bpmn:conditionalEventDefinition>
    </bpmn:boundaryEvent>
    <bpmn:endEvent id="E" />
    <bpmn:endEvent id="E2" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />
    <bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="E" />
    <bpmn:sequenceFlow id="F3" sourceRef="B" targetRef="E2" />`,
    'conditional start': (attrs: string, body: string) =>
      operatonDoc`    <bpmn:startEvent id="CS">
      <bpmn:conditionalEventDefinition>
        <bpmn:condition ${attrs}>${body}</bpmn:condition>
      </bpmn:conditionalEventDefinition>
    </bpmn:startEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="CS" targetRef="E" />`,
  } as const;
  type ScriptSlot = keyof typeof SCRIPT_SLOTS;
  const SLOT_OWNER: Record<ScriptSlot, string> = {
    flow: 'F2',
    'unprefixed flow': 'F2',
    'conditional catch': 'C',
    boundary: 'B',
    'conditional start': 'CS',
  };

  /** The condition and its documentation, wherever the slot keeps them. */
  const scriptConditionAt = (
    ir: BpmnProcess,
    slot: ScriptSlot,
  ): { condition?: ConditionValue; conditionDocumentation?: string } => {
    const owner = SLOT_OWNER[slot];
    if (owner === 'F2') {
      const { conditionExpression, conditionDocumentation } =
        ir.sequenceFlows.find((f) => f.id === 'F2')!;
      return { condition: conditionExpression, conditionDocumentation };
    }
    const definition = (byId(ir, owner) as { eventDefinition: EventDefinition })
      .eventDefinition as Extract<EventDefinition, { kind: 'conditional' }>;
    return {
      condition: definition.condition,
      ...(definition.conditionDocumentation === undefined
        ? {}
        : { conditionDocumentation: definition.conditionDocumentation }),
    };
  };

  const NEVER_RUNS =
    "script body on 'F2' never runs\n" +
    "note: Operaton runs the file from 'deployment://check.groovy' in its place";

  it.each<
    [
      string,
      ScriptSlot,
      string,
      string,
      { condition?: ConditionValue; conditionDocumentation?: string },
      ImportWarning[],
    ]
  >([
    [
      'a CDATA body padded by newlines keeps the language as written and loses the padding the engine trims',
      'flow',
      'language="Groovy"',
      '<![CDATA[\n        amount > 100\n      ]]>',
      { condition: { kind: 'script', format: 'Groovy', code: 'amount > 100' } },
      [],
    ],
    [
      'a condition moddle drops for its unprefixed xsi:type keeps its script and documentation',
      'unprefixed flow',
      'language="groovy"',
      '<bpmn:documentation>large orders</bpmn:documentation>amount &gt; 100',
      {
        condition: { kind: 'script', format: 'groovy', code: 'amount > 100' },
        conditionDocumentation: 'large orders',
      },
      [],
    ],
    [
      'a source opening with a template is carried verbatim, since Operaton evaluates it to obtain the script',
      'flow',
      'language="groovy"',
      "${execution.getVariable('x')} == true",
      {
        condition: {
          kind: 'script',
          format: 'groovy',
          code: "${execution.getVariable('x')} == true",
        },
      },
      [],
    ],
    [
      'a body holding runs of backticks of any length is carried verbatim, since a longer fence encloses it',
      'flow',
      'language="groovy"',
      'x == "```" || y == "````" || `a` || b ',
      {
        condition: {
          kind: 'script',
          format: 'groovy',
          code: 'x == "```" || y == "````" || `a` || b',
        },
      },
      [],
    ],
    [
      'a conditional catch event runs its script condition',
      'conditional catch',
      'language="javascript"',
      'ready',
      { condition: { kind: 'script', format: 'javascript', code: 'ready' } },
      [],
    ],
    [
      'a boundary conditional event in juel runs it as a script and keeps its documentation',
      'boundary',
      'language="juel"',
      '<bpmn:documentation>flagged</bpmn:documentation>${flag}',
      {
        condition: { kind: 'script', format: 'juel', code: '${flag}' },
        conditionDocumentation: 'flagged',
      },
      [],
    ],
    [
      'a conditional start event runs its script condition',
      'conditional start',
      'language="groovy"',
      'go == true',
      { condition: { kind: 'script', format: 'groovy', code: 'go == true' } },
      [],
    ],
    [
      'a condition loading a deployed file keeps the path with an empty body',
      'flow',
      'language="groovy" operaton:resource="deployment://check.groovy"',
      '',
      {
        condition: {
          kind: 'script',
          format: 'groovy',
          code: '',
          resource: 'deployment://check.groovy',
        },
      },
      [],
    ],
    [
      'a typed formal expression with a body beside a path is carried with a warning that it never runs',
      'flow',
      `xsi:type="bpmn:tFormalExpression" ${XSI} language="groovy" operaton:resource="deployment://check.groovy"`,
      'x > 1',
      {
        condition: {
          kind: 'script',
          format: 'groovy',
          code: 'x > 1',
          resource: 'deployment://check.groovy',
        },
      },
      [{ elementId: 'F2', category: 'carriedAsWritten', message: NEVER_RUNS }],
    ],
  ])(
    'a condition with a script language imports as the script Operaton runs: %s',
    async (_title, slot, attrs, body, expected, expectedWarnings) => {
      const {
        processes: [ir],
        warnings,
      } = await xmlToIr(SCRIPT_SLOTS[slot](attrs, body));
      expect([scriptConditionAt(ir, slot), warnings]).toEqual([
        expected,
        expectedWarnings,
      ]);
    },
  );

  const DEPLOY_REFUSES = 'note: Operaton refuses to deploy it';
  const NO_ENGINE =
    'note: no known script engine has that name, so Operaton fails the script whenever it runs';
  const FAILS_EMPTY = 'note: Operaton fails the run whenever it evaluates it';

  it.each<[string, ScriptSlot, string, string, string, string]>([
    [
      'an empty language',
      'flow',
      'language=""',
      'x > 1',
      "it declares an empty 'language'",
      DEPLOY_REFUSES,
    ],
    [
      'an empty language moddle never sees',
      'unprefixed flow',
      'language=""',
      'x > 1',
      "it declares an empty 'language'",
      DEPLOY_REFUSES,
    ],
    [
      'a template as the language, with an empty body',
      'flow',
      'language="${day&lt;3}"',
      '',
      "the language '${day<3}' of its script is no script language name",
      NO_ENGINE,
    ],
    [
      'a language with a space',
      'boundary',
      'language="my lang"',
      'x',
      "the language 'my lang' of its script is no script language name",
      NO_ENGINE,
    ],
    [
      'an empty body',
      'flow',
      'language="groovy"',
      '',
      'its script is empty',
      FAILS_EMPTY,
    ],
    [
      'a whitespace body',
      'conditional catch',
      'language="groovy"',
      '  \n  ',
      'its script is empty',
      FAILS_EMPTY,
    ],
    [
      'a body ending in a backtick once trimmed',
      'flow',
      'language="javascript"',
      ' x == `a` \n',
      'its script ends with a backtick',
      'note: no fence can close right after a backtick',
    ],
    [
      'a path under a scheme Operaton cannot read',
      'conditional start',
      'language="groovy" operaton:resource="file:///opt/check.groovy"',
      '',
      "its script loads from unknown scheme 'file://'",
      'note: Operaton loads only classpath:// and deployment:// paths',
    ],
  ])(
    'a script condition Operaton cannot deploy or always fails on is refused with its reason: %s',
    async (_title, slot, attrs, body, detail, note) => {
      const owner = SLOT_OWNER[slot];
      const onFlow = owner === 'F2';
      const e = await expectRefusal<
        UnsupportedConditionExpressionError | UnsupportedEventFeatureError
      >(
        xmlToIr(SCRIPT_SLOTS[slot](attrs, body)),
        onFlow
          ? UnsupportedConditionExpressionError
          : UnsupportedEventFeatureError,
        detail,
      );
      expect([e.constructor, e.elementId, e.message]).toEqual([
        onFlow
          ? UnsupportedConditionExpressionError
          : UnsupportedEventFeatureError,
        owner,
        `${onFlow ? `condition on '${owner}'` : `element '${owner}'`} cannot be imported: ${detail}\n${note}`,
      ]);
    },
  );

  it.each([
    ['a scripted flow named by its code keeps its name', 'amount > 100', []],
    [
      'a scripted flow named otherwise has its name reported lost',
      'yes',
      [
        {
          elementId: 'F2',
          category: 'label',
          message:
            "name 'yes' on the flow 'F2' was not imported\n" +
            "note: the script has no label for a flow, and the rebuilt document names it by its condition ('amount > 100')",
        },
      ],
    ],
  ])('%s', async (_title, name, expected) => {
    const { warnings } = await xmlToIr(
      flowDoc('language="groovy"', ' amount &gt; 100 ', `name="${name}"`),
    );
    expect(warnings).toEqual(expected);
  });
});

describe('xmlToIr: a script language in every slot', () => {
  const SLOT_DOCS = {
    condition: [
      'F2',
      (language: string) =>
        operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:exclusiveGateway id="X" />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="X" />
    <bpmn:sequenceFlow id="F2" sourceRef="X" targetRef="E">
      <bpmn:conditionExpression language="${language}">ok</bpmn:conditionExpression>
    </bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="F3" sourceRef="X" targetRef="E" />`,
      (ir: BpmnProcess) =>
        (
          ir.sequenceFlows.find((f) => f.id === 'F2')!
            .conditionExpression as ScriptValue
        ).format,
    ],
    'script task': [
      'ST',
      (language: string) =>
        oneNodeDoc('scriptTask', {
          id: 'ST',
          attrs: `scriptFormat="${language}"`,
          children: '<bpmn:script>ok</bpmn:script>',
        }),
      (ir: BpmnProcess) =>
        (byId(ir, 'ST') as Extract<FlowElement, { kind: 'scriptTask' }>).format,
    ],
    listener: [
      'T',
      (language: string) =>
        oneNodeDoc('task', {
          children: extensionElements(
            `        <operaton:executionListener event="start">
          <operaton:script scriptFormat="${language}">ok</operaton:script>
        </operaton:executionListener>`,
          ),
        }),
      (ir: BpmnProcess) =>
        (
          (byId(ir, 'T') as Extract<FlowElement, { kind: 'task' }>)
            .executionListeners![0].binding as ScriptValue
        ).format,
    ],
    parameter: [
      'T',
      (language: string) =>
        oneNodeDoc('task', {
          children: extensionElements(
            `        <operaton:inputOutput>
          <operaton:inputParameter name="p">
            <operaton:script scriptFormat="${language}">ok</operaton:script>
          </operaton:inputParameter>
        </operaton:inputOutput>`,
          ),
        }),
      (ir: BpmnProcess) =>
        (
          (byId(ir, 'T') as Extract<FlowElement, { kind: 'task' }>)
            .inputParameters![0].value as ScriptValue
        ).format,
    ],
  } as const;

  /** The language and whether BPMNscript recognises it as a fence tag. */
  const LANGUAGES: [string, 'recognised' | 'unknown'][] = [
    ['py', 'recognised'],
    ['js', 'recognised'],
    ['JavaScript', 'recognised'],
    ['lxs', 'unknown'],
  ];

  const carried = (language: string, owner: string) => [
    {
      elementId: owner,
      category: 'carriedAsWritten',
      message:
        `script on '${owner}' names the language '${language}', which BPMNscript has no fence alias for\n` +
        'note: it was imported as written, and the printed script draws a warning there',
    },
  ];

  it.each(
    Object.entries(SLOT_DOCS).flatMap(([slot, [owner, doc, formatOf]]) =>
      LANGUAGES.map(
        ([language, known]) =>
          [
            `${slot} in '${language}'`,
            owner,
            doc,
            formatOf,
            language,
            known === 'recognised' ? [] : carried(language, owner),
          ] as const,
      ),
    ),
  )(
    'every script slot imports its language exactly as written, warning only for an unknown name: %s',
    async (_title, _owner, doc, formatOf, language, expected) => {
      const {
        processes: [ir],
        warnings,
      } = await xmlToIr(doc(language));
      expect([formatOf(ir), warnings]).toEqual([language, expected]);
    },
  );

  /** The headline subject each slot gives its script. */
  const SLOT_SUBJECT: Record<keyof typeof SLOT_DOCS, string> = {
    condition:
      "condition on 'F2' cannot be imported: the language '%' of its script",
    'script task':
      "the Operaton extension content on 'ST' cannot be imported: the language '%' of the script on 'ST'",
    listener:
      "the Operaton extension content on 'T' cannot be imported: the language '%' of the 'operaton:script' in an 'operaton:executionListener'",
    parameter:
      "the Operaton extension content on 'T' cannot be imported: the language '%' of the 'operaton:script' in 'operaton:inputParameter' 'p'",
  };

  it.each(
    Object.entries(SLOT_DOCS).flatMap(([slot, [owner, doc]]) =>
      [
        ['a space', 'my lang'],
        ['a leading digit', '1groovy'],
        ['a leading underscore', '_groovy'],
      ].map(
        ([shape, language]) =>
          [
            `${slot} in a language with ${shape}`,
            slot,
            owner,
            doc,
            language,
          ] as const,
      ),
    ),
  )(
    'every script slot refuses a language no fence tag can spell: %s',
    async (_title, slot, owner, doc, language) => {
      const error = await xmlToIr(doc(language)).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(UnsupportedConstructError);
      const e = error as UnsupportedConstructError & { elementId: string };
      expect([e.elementId, e.message]).toEqual([
        owner,
        `${SLOT_SUBJECT[slot as keyof typeof SLOT_DOCS].replace('%', language)} is no script language name\n` +
          'note: no known script engine has that name, so Operaton fails the script whenever it runs',
      ]);
    },
  );
});

describe('xmlToIr: warns for dropped extension attributes', () => {
  it('does NOT warn for the supported assignee/formKey/class attributes', async () => {
    const xml = operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:userTask id="T" name="T" operaton:assignee="alice" operaton:formKey="form:x" />
    <bpmn:serviceTask id="Svc" operaton:class="com.example.Svc" />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />
    <bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="Svc" />
    <bpmn:sequenceFlow id="F3" sourceRef="Svc" targetRef="E" />`;
    const { warnings } = await xmlToIr(xml);
    expect(warnings).toEqual([]);
  });

  const headerDoc = (
    processAttrs: string,
    startAttrs = '',
    startId = 'S',
  ): string =>
    operatonDefs`  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE} ${processAttrs}>
    <bpmn:startEvent id="${startId}" ${startAttrs} />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="${startId}" targetRef="E" />
  </bpmn:process>`;

  it.each([
    ['an authored history time to live is kept', 'P90D', 'P90D', []],
    [
      'the exported default is kept like any authored value',
      HISTORY_TIME_TO_LIVE,
      HISTORY_TIME_TO_LIVE,
      [],
    ],
    ['an absent history time to live stays absent', undefined, undefined, []],
    [
      'an empty history time to live imports absent, since only the configured default tells the two apart',
      '',
      undefined,
      [
        {
          elementId: 'p',
          category: 'rewritten',
          message:
            "setting 'historyTimeToLive' on process 'p' is empty and is written back absent\n" +
            'note: Operaton falls back to its configured default only for an absent one, so the two differ only on an engine that sets a default',
        },
      ],
    ],
  ])('%s', async (_title, authored, expected, expectedWarnings) => {
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(
      operatonDefs`  <bpmn:process id="p" isExecutable="true"${authored === undefined ? '' : ` operaton:historyTimeToLive="${authored}"`}>
    <bpmn:startEvent id="S" />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />
  </bpmn:process>`,
    );
    expect([ir.historyTimeToLive, warnings]).toEqual([
      expected,
      expectedWarnings,
    ]);
  });

  it('isStartableInTasklist imports as BpmnParse.isStartable reads it, true only for a case-insensitive "true"', async () => {
    const read = async (value: string) =>
      onlyProcess(
        (await xmlToIr(headerDoc(`operaton:isStartableInTasklist="${value}"`)))
          .processes,
      ).isStartableInTasklist;
    expect(
      await Promise.all(['TRUE', 'true', 'false', 'no'].map(read)),
    ).toEqual([true, true, false, false]);
  });

  const starterDoc = (processAttrs: string, children: string): string =>
    operatonDefs`  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE} ${processAttrs}>
    <bpmn:extensionElements>
${children}
    </bpmn:extensionElements>
    <bpmn:startEvent id="S" />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />
  </bpmn:process>`;
  const potentialStarter = (expression?: string): string =>
    `      <operaton:potentialStarter>${
      expression === undefined
        ? ''
        : `
        <bpmn:resourceAssignmentExpression>
          <bpmn:formalExpression>${expression}</bpmn:formalExpression>
        </bpmn:resourceAssignmentExpression>`
    }
      </operaton:potentialStarter>`;

  it.each([
    {
      title:
        'an operaton:potentialStarter lands on the two header settings ahead of the attributes, as parseStartAuthorization builds its lists',
      processAttrs:
        'operaton:candidateStarterUsers="demo" operaton:candidateStarterGroups="ops"',
      children: potentialStarter('user(a), user(b), group(g), h'),
      header: {
        candidateStarterUsers: 'a,b,demo',
        candidateStarterGroups: 'g,h,ops',
      },
      warnings: [
        [
          'rewritten',
          'p',
          "'operaton:potentialStarter' on 'p' imports as 'candidateStarterUsers: \"a,b\"' and 'candidateStarterGroups: \"g,h\"'\n" +
            "note: Operaton reads its formal expression that way, and BPMNscript writes it back as 'operaton:candidateStarterUsers' and 'operaton:candidateStarterGroups', which the engine reads the same",
        ],
      ],
    },
    {
      title:
        'an operaton:potentialStarter with no formal expression is dropped, saying the engine reads nothing else',
      processAttrs: '',
      children: potentialStarter(),
      header: {},
      warnings: [
        [
          'unmappedConstruct',
          'p',
          "'operaton:potentialStarter' on 'p' was not imported\n" +
            'note: it carries no formal expression, and Operaton reads nothing else off it',
        ],
      ],
    },
  ])(
    '$title',
    async ({ processAttrs, children, header, warnings: expected }) => {
      const {
        processes: [ir],
        warnings,
      } = await xmlToIr(starterDoc(processAttrs, children));
      expect([ir.candidateStarterUsers, ir.candidateStarterGroups]).toEqual([
        header.candidateStarterUsers,
        header.candidateStarterGroups,
      ]);
      expect(warnings.map((w) => [w.category, w.elementId, w.message])).toEqual(
        expected,
      );
    },
  );

  const signalDoc = (tag: string, defAttrs = ''): string =>
    rootedDoc(
      '  <bpmn:signal id="Sig" name="sig" />\n',
      `    <bpmn:${tag} id="Ev">
      <bpmn:signalEventDefinition signalRef="Sig" ${defAttrs}>
        <bpmn:extensionElements>
          <operaton:in source="a" target="b" />
        </bpmn:extensionElements>
      </bpmn:signalEventDefinition>
    </bpmn:${tag}>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Ev" />
    <bpmn:sequenceFlow id="F2" sourceRef="Ev" targetRef="E" />`,
      operatonDefs,
    );

  it.each([
    {
      title:
        'a retry cycle written as an attribute says the engine reads the element form alone',
      xml: oneNodeDoc('serviceTask', {
        id: 'Work',
        attrs:
          'operaton:class="com.example.W" operaton:failedJobRetryTimeCycle="R3/PT1M"',
      }),
      warnings: [
        {
          elementId: 'Work',
          category: 'extensionAttribute',
          message:
            "setting 'operaton:failedJobRetryTimeCycle' on 'Work' was not imported\n" +
            "note: Operaton reads a retry cycle as an 'operaton:failedJobRetryTimeCycle' element and never as an attribute, so the rebuilt document runs the same",
        },
      ],
    },
    {
      title:
        "async and an operaton:in on a caught signal's definition read nowhere, since the engine only reads them on a throw",
      xml: signalDoc('intermediateCatchEvent', 'operaton:async="true"'),
      warnings: [
        unread(
          "'operaton:in' named 'a'",
          'Ev',
          "a 'bpmn:signalEventDefinition'",
        ),
        unread(
          "setting 'operaton:async'",
          'Ev',
          "a 'bpmn:signalEventDefinition'",
        ),
      ],
    },
    {
      title:
        "a form handler class on the process's own start is a drop the engine reads",
      xml: headerDoc('', 'operaton:formHandlerClass="com.example.Forms"'),
      warnings: [
        unread(
          "setting 'operaton:formHandlerClass'",
          'S',
          "a 'bpmn:startEvent'",
          "reads it on the process's own start",
        ),
      ],
    },
    {
      title:
        "a process's own start printing no statement says its initiator went with it",
      xml: headerDoc('', 'operaton:initiator="claimant"', 'StartEvent_p'),
      warnings: [
        {
          elementId: 'StartEvent_p',
          category: 'extensionAttribute',
          message:
            "'operaton:initiator' setting on 'StartEvent_p' was not written to the script\n" +
            "note: 'StartEvent_p' is the kind of name BPMNscript generates for itself, which a script cannot repeat, so this start is left out entirely, and its initiator with it\n" +
            'help: rename it in the diagram to keep the initiator',
          engineReads: true,
        },
      ],
    },
  ])('$title', async ({ xml, warnings: expected }) => {
    const { warnings } = await xmlToIr(xml);
    expect(warnings).toEqual(expected);
  });
});

describe('xmlToIr: warns for dropped lanes', () => {
  it('names a lane nested in a childLaneSet as well as the lane holding it', async () => {
    const xml = bpmnDoc`    <bpmn:laneSet id="LS1">
      <bpmn:lane id="Lane_Outer" name="Operations">
        <bpmn:childLaneSet id="LS2">
          <bpmn:lane id="Lane_Inner" name="Dispatch" />
        </bpmn:childLaneSet>
      </bpmn:lane>
    </bpmn:laneSet>
    <bpmn:startEvent id="S" />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />`;

    const { warnings } = await xmlToIr(xml);
    expect(warnings).toEqual(
      [
        ['Lane_Outer', 'Operations'],
        ['Lane_Inner', 'Dispatch'],
      ].map(([id, name]) => ({
        elementId: id,
        category: 'lane',
        message: `lane '${name}' (${id}) was not imported\nnote: every step is placed in a single flat process`,
      })),
    );
  });
});

describe('xmlToIr: undeclared operaton extension element residual', () => {
  const residualXml = operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:userTask id="CleanTask" name="Clean Task">
      <bpmn:extensionElements/>
    </bpmn:userTask>
    <bpmn:userTask id="PropsTask" name="Props Task">
      <bpmn:extensionElements>
        <operaton:unknownSetting />
      </bpmn:extensionElements>
    </bpmn:userTask>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="CleanTask" />
    <bpmn:sequenceFlow id="F2" sourceRef="CleanTask" targetRef="PropsTask" />
    <bpmn:sequenceFlow id="F3" sourceRef="PropsTask" targetRef="E" />`;

  it('reports the undeclared element once (no silent loss) without flagging the clean task', async () => {
    const { warnings } = await xmlToIr(residualXml);
    // Moddle ties a residual drop to no step, so it lands on the process.
    expect(warnings).toEqual([
      {
        elementId: 'p',
        category: 'extensionAttribute',
        message:
          'engine-specific configuration (operaton:unknownSetting at line 11) was not imported\n' +
          'note: it could not be attributed to a specific step',
      },
    ]);
  });
});

describe('xmlToIr: line ends', () => {
  it.each([
    {
      title: 'a lone CR in a script task body imports as LF',
      tag: 'scriptTask',
      attrs: 'scriptFormat="javascript"',
      children: '<bpmn:script>a = 1;\rb = 2;</bpmn:script>',
      pick: (n: Record<string, unknown>) => n.code,
      expected: 'a = 1;\nb = 2;',
    },
    {
      title: 'a character reference to CR stays a CR, as a parser keeps it',
      tag: 'scriptTask',
      attrs: 'scriptFormat="javascript"',
      children:
        '<bpmn:script>a = 1;&#13;b = 2;&#xD;c = 3;\r\nd = 4;</bpmn:script>',
      pick: (n: Record<string, unknown>) => n.code,
      expected: 'a = 1;\rb = 2;\rc = 3;\nd = 4;',
    },
  ])('$title', async ({ tag, attrs, children, pick, expected }) => {
    const { processes } = await xmlToIr(oneNodeDoc(tag, { attrs, children }));
    expect(pick(byId(processes[0]!, 'T') as never)).toEqual(expected);
  });

  it('a refusal on a CRLF file reports the line it reports on the LF file', async () => {
    const lf = operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:userTask id="T">
      <bpmn:extensionElements>
        <operaton:unknownSetting />
      </bpmn:extensionElements>
    </bpmn:userTask>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />
    <bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="E" />`;
    const messages = async (xml: string) =>
      (await xmlToIr(xml)).warnings.map((w) => w.message);

    const expected = [
      'engine-specific configuration (operaton:unknownSetting at line 8) was not imported\n' +
        'note: it could not be attributed to a specific step',
    ];
    expect(await messages(lf)).toEqual(expected);
    expect(await messages(lf.replaceAll('\n', '\r\n'))).toEqual(expected);
    expect(await messages(lf.replaceAll('\n', '\r'))).toEqual(expected);
  });
});

describe('xmlToIr: bpmn:documentation', () => {
  const doc = (text: string): string =>
    `<bpmn:documentation>${text}</bpmn:documentation>`;

  const documented = (ir: BpmnProcess): [string, string][] => {
    const carried: [string, string][] = [];
    const visit = (node: BpmnProcess | FlowElement): void => {
      if ('documentation' in node && node.documentation !== undefined) {
        carried.push([node.id, node.documentation]);
      }
      if ('flowElements' in node) node.flowElements.forEach(visit);
    };
    visit(ir);
    return carried;
  };

  const dropped = (id: string, position: string): ImportWarning => ({
    elementId: id,
    category: 'documentation',
    message: `documentation on '${id}' was not imported\nnote: ${position} has no documentation in BPMNscript`,
  });

  const TIMER =
    '<bpmn:timerEventDefinition><bpmn:timeDuration>P1D</bpmn:timeDuration></bpmn:timerEventDefinition>';

  const KINDS = [
    ['userTask', ''],
    ['serviceTask', 'operaton:class="com.example.Svc"'],
    ['sendTask', 'operaton:class="com.example.Svc"'],
    ['businessRuleTask', 'operaton:class="com.example.Svc"'],
    ['scriptTask', 'scriptFormat="javascript"'],
    ['receiveTask', ''],
    ['task', ''],
    ['callActivity', 'calledElement="other"'],
    ['subProcess', ''],
    ['exclusiveGateway', ''],
    ['inclusiveGateway', ''],
    ['parallelGateway', ''],
  ] as const;

  const CONTENT: Partial<Record<string, string>> = {
    scriptTask: '<bpmn:script>total = 1;</bpmn:script>',
    subProcess:
      '<bpmn:startEvent id="SubS" /><bpmn:endEvent id="SubE" /><bpmn:sequenceFlow id="SubF" sourceRef="SubS" targetRef="SubE" />',
  };

  it('every position that holds documentation carries it verbatim, and every other one reports it', async () => {
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(operatonDefs`  ${doc('Exported by hand.')}
  <bpmn:error id="Err" name="Boom" errorCode="BOOM">${doc('Raised by the vendor.')}</bpmn:error>
  <bpmn:escalation id="Esc" name="Late" escalationCode="LATE">${doc('Raised on day three.')}</bpmn:escalation>
  <bpmn:message id="Msg" name="Paid">${doc('Sent by billing.')}</bpmn:message>
  <bpmn:signal id="Sig" name="Stocked">${doc('Broadcast by the warehouse.')}</bpmn:signal>
  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>${doc('Onboarding, end to end.')}
    <bpmn:startEvent id="S">${doc('Fires when HR files the request.')}</bpmn:startEvent>
${KINDS.map(([tag, attrs]) => `    <bpmn:${tag} id="${tag}" ${attrs}>${doc(`On ${tag}.`)}${CONTENT[tag] ?? ''}</bpmn:${tag}>`).join('\n')}
    <bpmn:userTask id="Verbatim"><bpmn:documentation>
        Two lines.
      </bpmn:documentation></bpmn:userTask>
    <bpmn:userTask id="Empty"><bpmn:documentation></bpmn:documentation></bpmn:userTask>
    <bpmn:userTask id="Rep">${doc('Review one application.')}
      <bpmn:multiInstanceLoopCharacteristics>${doc('Once per applicant.')}
        <bpmn:loopCardinality>3</bpmn:loopCardinality>
      </bpmn:multiInstanceLoopCharacteristics>
    </bpmn:userTask>
    <bpmn:boundaryEvent id="B" attachedToRef="Rep">${doc('Give up after a day.')}${TIMER}</bpmn:boundaryEvent>
    <bpmn:intermediateCatchEvent id="Await">${doc('Wait a day.')}
      <bpmn:timerEventDefinition>${doc('The day itself.')}<bpmn:timeDuration>P1D</bpmn:timeDuration></bpmn:timerEventDefinition>
    </bpmn:intermediateCatchEvent>
    <bpmn:intermediateThrowEvent id="Emit">${doc('Tell the warehouse.')}
      <bpmn:signalEventDefinition signalRef="Sig">${doc('The broadcast itself.')}</bpmn:signalEventDefinition>
    </bpmn:intermediateThrowEvent>
    <bpmn:endEvent id="Throw">${doc('Give up here.')}
      <bpmn:errorEventDefinition errorRef="Err">${doc('The error itself.')}</bpmn:errorEventDefinition>
    </bpmn:endEvent>
    <bpmn:endEvent id="Stop">${doc('Nothing else runs.')}
      <bpmn:terminateEventDefinition>${doc('The terminate itself.')}</bpmn:terminateEventDefinition>
    </bpmn:endEvent>
    <bpmn:endEvent id="E">${doc('The hire is on the payroll.')}</bpmn:endEvent>
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E">${doc('Straight through.')}</bpmn:sequenceFlow>
${KINDS.filter(([tag]) => tag.endsWith('Gateway'))
  .map(
    ([tag]) =>
      `    <bpmn:sequenceFlow id="Out_${tag}" sourceRef="${tag}" targetRef="E" />`,
  )
  .join('\n')}
    <bpmn:subProcess id="Handler" triggeredByEvent="true">${doc('Runs when the deadline passes.')}
      <bpmn:startEvent id="HStart">${doc('The deadline itself.')}${TIMER}</bpmn:startEvent>
      <bpmn:endEvent id="HEnd" />
      <bpmn:sequenceFlow id="SF1" sourceRef="HStart" targetRef="HEnd" />
    </bpmn:subProcess>
  </bpmn:process>`);
    expect(documented(ir)).toEqual([
      ['p', 'Onboarding, end to end.'],
      ['S', 'Fires when HR files the request.'],
      ...KINDS.map(([tag]) => [tag, `On ${tag}.`]),
      ['Verbatim', '\n        Two lines.\n      '],
      ['Empty', ''],
      ['Rep', 'Review one application.'],
      ['Stop', 'Nothing else runs.'],
      ['E', 'The hire is on the payroll.'],
      ['HStart', 'The deadline itself.'],
    ]);
    expect(warnings).toEqual([
      dropped('Rep', 'a repetition'),
      dropped('B', 'a boundary event'),
      dropped('Await', 'an event definition'),
      dropped('Await', 'an await'),
      dropped('Emit', 'an event definition'),
      dropped('Emit', 'an emit'),
      dropped('Throw', 'an event definition'),
      dropped('Throw', 'a throw'),
      dropped('Stop', 'an event definition'),
      dropped('F1', 'a sequence flow'),
      dropped('Handler', 'an event handler'),
      {
        elementId: 'Msg',
        category: 'unreferencedRoot',
        message:
          "message 'Paid' declared by root 'Msg' was not imported\n" +
          "note: no 'on', 'throw' or 'emit' uses it",
      },
      dropped('p', 'the definitions root'),
      dropped('Err', "a 'bpmn:error' root"),
      dropped('Esc', "a 'bpmn:escalation' root"),
      dropped('Msg', "a 'bpmn:message' root"),
      dropped('Sig', "a 'bpmn:signal' root"),
    ]);
  });

  it('a start and an end whose ids this tool writes for itself carry it and report that no script can spell it back', async () => {
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(
      bpmnDoc`    <bpmn:startEvent id="StartEvent_p">${doc('Where it begins.')}</bpmn:startEvent>
    <bpmn:userTask id="T" />
    <bpmn:endEvent id="EndEvent_p">${doc('Where it stops.')}</bpmn:endEvent>
    <bpmn:sequenceFlow id="F1" sourceRef="StartEvent_p" targetRef="T" />
    <bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="EndEvent_p" />`,
    );
    expect(documented(ir)).toEqual([
      ['StartEvent_p', 'Where it begins.'],
      ['EndEvent_p', 'Where it stops.'],
    ]);
    expect(warnings).toEqual([
      warning(
        'StartEvent_p',
        "documentation on 'StartEvent_p' was not written to the script\n" +
          "note: 'StartEvent_p' is the kind of name BPMNscript generates for itself, which a script cannot repeat, so this start is left out entirely, and its documentation with it\n" +
          'help: rename it in the diagram to keep the documentation',
        'documentation',
      ),
      warning(
        'EndEvent_p',
        "documentation on 'EndEvent_p' cannot be kept as written\n" +
          "note: 'EndEvent_p' is the kind of name BPMNscript generates for itself, which a script cannot repeat, so where the script can do without this end, it is left out with its documentation, and anywhere else it prints under that name and is refused when read back\n" +
          'help: rename it in the diagram to keep the documentation',
        'documentation',
      ),
    ]);
  });

  it.each([
    [
      'a second documentation child leaves the element with none',
      `${doc('The first.')}${doc('The second.')}`,
      "documentation on 'T' was not imported\nnote: BPMNscript holds one 'bpmn:documentation' and 'T' carries 2",
    ],
    [
      'a textFormat naming anything but plain text leaves the element with none',
      '<bpmn:documentation textFormat="text/html">&lt;p&gt;Hi&lt;/p&gt;</bpmn:documentation>',
      "documentation on 'T' was not imported\nnote: BPMNscript holds plain text and its 'textFormat' is 'text/html'",
    ],
  ])('%s', async (_title, children, detail) => {
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(oneNodeDoc('userTask', { children }));
    expect(documented(ir)).toEqual([]);
    // A user task's documentation is the description of each task.
    expect(warnings).toEqual([warning('T', detail, 'documentation', true)]);
  });
});

describe('xmlToIr: warns for unmapped BPMN content', () => {
  const withRoots = (
    roots: string,
    content = '',
    attrs = 'isExecutable="true"',
  ) =>
    bpmnDefs`${roots}
  <bpmn:process id="p" ${TIME_TO_LIVE} ${attrs}>
    <bpmn:startEvent id="S" />
    ${content}
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />
  </bpmn:process>`;

  it.each([
    [
      'content on bpmn:definitions itself is reported against the process',
      withRoots('  <bpmn:extension mustUnderstand="false" />'),
      [
        warning(
          'p',
          "element 'bpmn:extension' on 'p' was not imported\n" +
            'note: BPMNscript imports the executable flow and the engine settings on its steps, and nothing declared or drawn beside it',
          'unmappedConstruct',
        ),
      ],
    ],
    [
      'a dataObject with a dataState child at process level is reported once, whole',
      withRoots(
        '',
        '<bpmn:dataObject id="Data1"><bpmn:dataState id="State1" name="ready" /></bpmn:dataObject>',
      ),
      [
        {
          elementId: 'Data1',
          category: 'unmappedConstruct',
          message:
            "'bpmn:dataObject' element 'Data1' was not imported\n" +
            'note: Operaton keeps process variables in its own store and never dispatches on it, so the imported process runs the same',
        },
      ],
    ],
    [
      'a globalScriptTask root is reported once, and its own script child is not blamed on the process',
      withRoots(
        '  <bpmn:globalScriptTask id="G3">\n    <bpmn:script>x</bpmn:script>\n  </bpmn:globalScriptTask>',
      ),
      [
        {
          elementId: 'G3',
          category: 'unmappedConstruct',
          message:
            "root 'bpmn:globalScriptTask' element 'G3' was not imported\n" +
            'note: BPMNscript imports the executable flow and the engine settings on its steps, and nothing declared or drawn beside it',
        },
      ],
    ],
    [
      'an eventDefinitionRef is reported on the event that names it, beside the root it names',
      withRoots('  <bpmn:terminateEventDefinition id="TED" />').replace(
        '<bpmn:startEvent id="S" />',
        '<bpmn:startEvent id="S">\n      <bpmn:eventDefinitionRef>TED</bpmn:eventDefinitionRef>\n    </bpmn:startEvent>',
      ),
      [
        {
          elementId: 'S',
          category: 'unmappedConstruct',
          message:
            "'eventDefinitionRef' 'TED' on 'S' was not imported\n" +
            'note: Operaton reads only the event definitions nested in the event, so the rebuilt document runs the same',
        },
        {
          elementId: 'TED',
          category: 'unmappedConstruct',
          message:
            "root 'bpmn:terminateEventDefinition' element 'TED' was not imported\n" +
            'note: BPMNscript imports the executable flow and the engine settings on its steps, and nothing declared or drawn beside it',
        },
      ],
    ],
    [
      'isExecutable="false" is reported, and the process imports as executable regardless',
      withRoots('', '', 'isExecutable="false"'),
      [
        warning(
          'p',
          "process 'p' was imported as executable although it is marked 'isExecutable=\"false\"'\nnote: BPMNscript cannot express a process that is not executable, so it is written back as executable, and an engine deploys and runs what the original document held back",
          'behaviourChanged',
        ),
      ],
    ],
  ])('%s', async (_title, xml, expected) => {
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(xml);
    expect(ir.isExecutable).toBe(true);
    expect(warnings).toEqual(expected);
  });
});

describe('xmlToIr: callActivity import', () => {
  const callDoc = (attrs = '', extension = '', doc = operatonDoc) =>
    oneNodeDoc('callActivity', {
      id: 'CallSub',
      attrs: `calledElement="sub-process" ${attrs}`,
      children: extension && extensionElements(extension),
      doc,
    });

  it('a fully-featured call activity imports to the exact expected IR node, reporting nothing', async () => {
    const { node, warnings } = await importOnly(
      callDoc(
        'name="Call sub" operaton:calledElementBinding="version" operaton:calledElementVersion="3"',
        `        <operaton:in businessKey="\${execution.processBusinessKey}" />
        <operaton:in variables="all" />
        <operaton:in source="amount" target="amount" />
        <operaton:in sourceExpression="\${total * 2}" target="doubled" local="true" />
        <operaton:out source="result" target="outcome" />
        <operaton:out sourceExpression="\${status}" target="final" />`,
      ),
      'callActivity',
    );
    expect(node).toEqual({
      kind: 'callActivity',
      id: 'CallSub',
      name: 'Call sub',
      calledElement: 'sub-process',
      binding: { kind: 'version', version: '3' },
      businessKey: '${execution.processBusinessKey}',
      inMappings: [
        { kind: 'all' },
        { kind: 'variable', source: 'amount', target: 'amount' },
        {
          kind: 'expression',
          sourceExpression: '${total * 2}',
          target: 'doubled',
          local: true,
        },
      ],
      outMappings: [
        { kind: 'variable', source: 'result', target: 'outcome' },
        { kind: 'expression', sourceExpression: '${status}', target: 'final' },
      ],
    });
    expect(warnings).toEqual([]);
  });

  const onCall = (message: string, category = 'extensionAttribute') => ({
    elementId: 'CallSub',
    category,
    message,
  });

  const inIgnored = (attr: string, winner: string, why: string) =>
    onCall(
      `'${attr}' on an 'operaton:in' of 'CallSub' was not imported\n` +
        `note: it has no effect alongside '${winner}', since ${why}`,
    );
  const PROVIDER_READS_ALL =
    'Operaton passes every variable and reads nothing else';
  const KEY_ALONE = 'Operaton reads the business key alone off that element';

  it.each([
    {
      title:
        'a binding word parseBinding does not know imports as latest, naming the rewrite',
      xml: callDoc('camunda:calledElementBinding="bogus"', '', dualDoc),
      node: { binding: { kind: 'latest' } },
      warnings: [
        onCall(
          "'calledElementBinding=\"bogus\"' on 'CallSub' imports as 'binding: latest'\n" +
            'note: Operaton reads an unknown binding word as latest, and BPMNscript writes it back as \'calledElementBinding="latest"\', which the engine reads the same',
          'rewritten',
        ),
        CAMUNDA_ALIAS_WARNING,
      ],
    },
    {
      title:
        'operaton:variableMappingDelegateExpression imports as a delegate mapper',
      xml: callDoc(
        'operaton:variableMappingDelegateExpression="${mapperBean}"',
      ),
      node: {
        mapper: { kind: 'delegateExpression', expression: '${mapperBean}' },
      },
      warnings: [],
    },
    {
      title:
        'both mapper attributes import the class and report the delegate as shadowed',
      xml: callDoc(
        'operaton:variableMappingClass="com.acme.Mapper" ' +
          'operaton:variableMappingDelegateExpression="${mapperBean}"',
      ),
      node: { mapper: { kind: 'class', className: 'com.acme.Mapper' } },
      warnings: [
        onCall(
          "setting 'variableMappingDelegateExpression' on 'CallSub' was not imported\n" +
            "note: it has no effect alongside 'operaton:variableMappingClass'",
        ),
      ],
    },
    {
      title: 'source beside sourceExpression keeps source',
      xml: callDoc(
        '',
        '<operaton:in source="a" sourceExpression="${b}" target="c" />',
      ),
      node: { inMappings: [{ kind: 'variable', source: 'a', target: 'c' }] },
      warnings: [
        inIgnored(
          'sourceExpression',
          'source',
          "Operaton reads 'source' first",
        ),
      ],
    },
    {
      title: 'variables="all" beside source and target keeps all',
      xml: callDoc('', '<operaton:in variables="all" source="a" target="b" />'),
      node: { inMappings: [{ kind: 'all' }] },
      warnings: [
        inIgnored('source', 'variables="all"', PROVIDER_READS_ALL),
        inIgnored('target', 'variables="all"', PROVIDER_READS_ALL),
      ],
    },
    {
      title:
        'a businessKey beside source, target, variables and local keeps the key',
      xml: callDoc(
        '',
        '<operaton:in businessKey="${k}" source="a" target="b" variables="all" local="true" />',
      ),
      node: { businessKey: '${k}' },
      warnings: [
        inIgnored('source', 'businessKey', KEY_ALONE),
        inIgnored('target', 'businessKey', KEY_ALONE),
        inIgnored('variables', 'businessKey', KEY_ALONE),
        inIgnored('local', 'businessKey', KEY_ALONE),
      ],
    },
    {
      title: 'a second businessKey replaces the first',
      xml: callDoc(
        '',
        '<operaton:in businessKey="${a}" /><operaton:in businessKey="${b}" />',
      ),
      node: { businessKey: '${b}' },
      warnings: [
        onCall(
          "'operaton:in businessKey=\"${a}\"' on 'CallSub' was not imported\n" +
            'note: it has no effect alongside a later one, since Operaton reads each in turn and the last stands',
        ),
      ],
    },
  ])('$title', async ({ xml, node, warnings }) => {
    const imported = await importOnly(xml, 'callActivity');
    expect(imported.node).toEqual({
      kind: 'callActivity',
      id: 'CallSub',
      calledElement: 'sub-process',
      ...node,
    });
    expect(imported.warnings).toEqual(warnings);
  });

  it.each([
    [
      'calledElementBinding="version" without a version',
      callDoc('operaton:calledElementBinding="version"'),
      "'calledElementBinding=\"version\"' is set without a 'calledElementVersion'",
    ],
    [
      'neither a calledElement nor a caseRef',
      oneNodeDoc('callActivity', { id: 'CallSub' }),
      "it names neither a 'calledElement' nor an 'operaton:caseRef'",
    ],
    [
      'a calledElement beside a caseRef',
      callDoc('operaton:caseRef="claims"'),
      "it names a 'calledElement' beside 'operaton:caseRef=\"claims\"'",
    ],
    [
      'an operaton:in with source but no target',
      callDoc('', '<operaton:in source="a" />'),
      "an 'operaton:in' carries 'source' without a 'target'",
    ],
    [
      'an operaton:in with variables="foo"',
      callDoc('', '<operaton:in variables="foo" />'),
      "an 'operaton:in' carries a variables value other than all ('variables=\"foo\"')",
    ],
    [
      'an empty operaton:in',
      callDoc('', '<operaton:in />'),
      "an 'operaton:in' carries none of the recognized shapes",
    ],
    [
      'an operaton:in with an empty source, quoting the strict validation',
      callDoc('', '<operaton:in source="" target="b" />'),
      "an 'operaton:in' carries an empty source ('source=\"\"')",
    ],
    [
      'an operaton:in with sourceExpression but no target',
      callDoc('', '<operaton:in sourceExpression="${a}" />'),
      "an 'operaton:in' carries 'sourceExpression' without a 'target'",
    ],
  ])('a call activity with %s is refused', async (_title, xml, detail) => {
    await expectRefusal(xmlToIr(xml), UnsupportedCallActivityError, detail);
  });

  const PROCESS_CALL = {
    kind: 'callActivity',
    id: 'CallSub',
    calledElement: 'sub-process',
  } as const;
  const CASE_CALL = {
    kind: 'callActivity',
    id: 'CallSub',
    calledElement: 'claims',
    calls: 'case',
  } as const;
  const caseDoc = (attrs = '') =>
    oneNodeDoc('callActivity', {
      id: 'CallSub',
      attrs: `operaton:caseRef="claims" ${attrs}`,
    });
  const notRead = (attr: string, callee: 'process' | 'case') =>
    onCall(
      `setting '${attr}' on 'CallSub' was not imported\n` +
        `note: Operaton does not read it on a ${callee} call`,
    );
  const noEffect = (attr: string, without: string) =>
    onCall(
      `setting '${attr}' on 'CallSub' was not imported\n` +
        `note: it has no effect without '${without}'`,
    );

  it.each([
    {
      title: 'a case call imports its key, binding, version and tenant',
      xml: caseDoc(
        'operaton:caseBinding="version" operaton:caseVersion="2" operaton:caseTenantId="acme"',
      ),
      node: {
        ...CASE_CALL,
        binding: { kind: 'version', version: '2' },
        tenantId: 'acme',
      },
      warnings: [],
    },
    {
      title: 'a case call keeps a tenant beside the deployment binding',
      xml: caseDoc(
        'operaton:caseBinding="deployment" operaton:caseTenantId="acme"',
      ),
      node: {
        ...CASE_CALL,
        binding: { kind: 'deployment' },
        tenantId: 'acme',
      },
      warnings: [],
    },
    {
      title:
        'a case call drops the process pins, each as a setting Operaton does not read there',
      xml: caseDoc(
        'operaton:calledElementBinding="deployment" operaton:calledElementVersion="2" operaton:calledElementTenantId="acme"',
      ),
      node: CASE_CALL,
      warnings: [
        notRead('calledElementBinding', 'case'),
        notRead('calledElementVersion', 'case'),
        notRead('calledElementTenantId', 'case'),
      ],
    },
    {
      title: 'a case call drops both mappers, which Operaton never runs there',
      xml: caseDoc(
        'operaton:variableMappingClass="com.acme.Mapper" operaton:variableMappingDelegateExpression="${mapperBean}"',
      ),
      node: CASE_CALL,
      warnings: [
        onCall(
          "setting 'variableMappingClass' on 'CallSub' was not imported\n" +
            'note: Operaton runs no mapper on a case call',
        ),
        onCall(
          "setting 'variableMappingDelegateExpression' on 'CallSub' was not imported\n" +
            'note: Operaton runs no mapper on a case call',
        ),
      ],
    },
    {
      title:
        'a case call drops a version tag it can never use, since no case is found by one',
      xml: caseDoc('operaton:calledElementVersionTag="v3"'),
      node: CASE_CALL,
      warnings: [
        noEffect('calledElementVersionTag', 'caseBinding="versionTag"'),
      ],
    },
    {
      title: 'a process call imports a version tag binding with its tag',
      xml: callDoc(
        'operaton:calledElementBinding="versionTag" operaton:calledElementVersionTag="v3"',
      ),
      node: {
        ...PROCESS_CALL,
        binding: { kind: 'versionTag', versionTag: 'v3' },
      },
      warnings: [],
    },
    {
      title: 'a process call imports a tenant, text or an expression',
      xml: callDoc('operaton:calledElementTenantId="${tenantId}"'),
      node: { ...PROCESS_CALL, tenantId: '${tenantId}' },
      warnings: [],
    },
    {
      title:
        'a process call drops a version tag without the binding that reads it',
      xml: callDoc(
        'operaton:calledElementBinding="latest" operaton:calledElementVersionTag="v3"',
      ),
      node: { ...PROCESS_CALL, binding: { kind: 'latest' } },
      warnings: [
        noEffect(
          'calledElementVersionTag',
          'calledElementBinding="versionTag"',
        ),
      ],
    },
    {
      title:
        'a process call drops the case pins, each as a setting Operaton does not read there',
      xml: callDoc(
        'operaton:caseBinding="deployment" operaton:caseVersion="2" operaton:caseTenantId="acme"',
      ),
      node: PROCESS_CALL,
      warnings: [
        notRead('caseBinding', 'process'),
        notRead('caseVersion', 'process'),
        notRead('caseTenantId', 'process'),
      ],
    },
    {
      title: 'an empty tenant is dropped, since Operaton ignores it',
      xml: callDoc('operaton:calledElementTenantId=""'),
      node: PROCESS_CALL,
      warnings: [
        onCall(
          "setting 'calledElementTenantId' on 'CallSub' was not imported\n" +
            'note: Operaton ignores an empty tenant',
        ),
      ],
    },
  ])('$title', async ({ xml, node, warnings }) => {
    const imported = await importOnly(xml, 'callActivity');
    expect([imported.node, imported.warnings]).toEqual([node, warnings]);
  });

  it.each([
    [
      'a case call bound to a version tag, which finds no case',
      caseDoc(
        'operaton:caseBinding="versionTag" operaton:calledElementVersionTag="v3"',
      ),
      '\'caseBinding="versionTag"\' pins a version tag',
      [
        'note: Operaton finds no case by a version tag, so the call fails whenever it runs',
      ],
    ],
    [
      'a version tag binding without its tag',
      callDoc('operaton:calledElementBinding="versionTag"'),
      "'calledElementBinding=\"versionTag\"' is set without a 'calledElementVersionTag'",
      [
        "note: Operaton refuses to deploy it (\"Missing attribute 'calledElementVersionTag' when 'calledElementBinding' has value 'versionTag'\")",
      ],
    ],
    [
      'a version tag binding with an empty tag',
      callDoc(
        'operaton:calledElementBinding="versionTag" operaton:calledElementVersionTag=""',
      ),
      "'calledElementVersionTag' is empty beside 'calledElementBinding=\"versionTag\"'",
      [
        'note: Operaton finds no definition with an empty tag, so the call fails whenever it runs',
      ],
    ],
  ])(
    'a call activity with %s is refused',
    async (_title, xml, detail, notes) => {
      const e = await expectRefusal(
        xmlToIr(xml),
        UnsupportedCallActivityError,
        detail,
      );
      expect(e.message.split('\n').slice(1)).toEqual([
        ...notes,
        "help: name a 'calledElement', and map variables with 'source' or 'sourceExpression' and 'target', or 'variables=\"all\"'",
      ]);
    },
  );

  // Backticks carry any name but a line break, which the engine reads verbatim.
  it.each([
    [
      'an operaton:out target',
      '<operaton:out sourceExpression="${bean.value}" target="a&#10;b" />',
      "its 'operaton:out' target",
    ],
    [
      'an operaton:in source',
      '<operaton:in source="a&#10;b" target="total" />',
      "its 'operaton:in' source",
    ],
    [
      'an operaton:in target',
      '<operaton:in source="total" target="a&#10;b" />',
      "its 'operaton:in' target",
    ],
  ])(
    'a call activity mapping %s holding a line break is refused',
    async (_title, mapping, attribute) => {
      const e = await expectRefusal(
        xmlToIr(callDoc('', mapping)),
        UnsupportedVariableNameError,
        `${attribute} names the variable 'a\\nb', which BPMNscript cannot write back unchanged`,
      );
      expect(e.message.split('\n').slice(1)).toEqual([
        `note: ${VARIABLE_NAME_RULE}`,
      ]);
    },
  );
});

// The engine stores the caught value under any name; backticks carry all but
// one with a line break.
it.each([
  ['error code', 'errorEventDefinition', 'errorCodeVariable', 'code'],
  ['error message', 'errorEventDefinition', 'errorMessageVariable', 'message'],
  [
    'escalation code',
    'escalationEventDefinition',
    'escalationCodeVariable',
    'code',
  ],
] as const)(
  'a caught %s stored in a variable name with a line break is refused',
  async (_title, definition, attr, caught) => {
    const xml = rootedDoc(
      '',
      `    <bpmn:userTask id="A" />
    <bpmn:boundaryEvent id="B" attachedToRef="A"><bpmn:${definition} operaton:${attr}="a&#10;b" /></bpmn:boundaryEvent>`,
    );
    const e = await expectRefusal(
      xmlToIr(xml),
      UnsupportedEventFeatureError,
      `it stores the caught ${caught} in 'a\\nb', which BPMNscript cannot write back unchanged`,
    );
    expect(e.message.split('\n').slice(1)).toEqual([
      `note: 'operaton:${attr}' holds a variable name, and ${VARIABLE_NAME_RULE}`,
    ]);
  },
);

describe('xmlToIr: event layer import', () => {
  const fullEventXml = dualDefs`  <bpmn:error id="Error_PF" name="PF" errorCode="PF" operaton:errorMessage="boom" />
  <bpmn:escalation id="Escalation_LS" name="LS" escalationCode="LS" />
  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="PStart" />
    <bpmn:subProcess id="ErrHandler" triggeredByEvent="true">
      <bpmn:startEvent id="ErrStart">
        <bpmn:errorEventDefinition id="ErrStartDef" errorRef="Error_PF"
          operaton:errorCodeVariable="c" operaton:errorMessageVariable="m" />
      </bpmn:startEvent>
      <bpmn:userTask id="Recover" />
      <bpmn:endEvent id="ErrEnd" />
      <bpmn:sequenceFlow id="SF_ErrStart_Recover" sourceRef="ErrStart" targetRef="Recover" />
      <bpmn:sequenceFlow id="SF_Recover_ErrEnd" sourceRef="Recover" targetRef="ErrEnd" />
    </bpmn:subProcess>
    <bpmn:subProcess id="EscHandler" triggeredByEvent="true">
      <bpmn:startEvent id="EscStart" isInterrupting="false">
        <bpmn:escalationEventDefinition id="EscStartDef" escalationRef="Escalation_LS"
          camunda:escalationCodeVariable="v" />
      </bpmn:startEvent>
      <bpmn:userTask id="Notify" />
      <bpmn:endEvent id="EscEnd" />
      <bpmn:sequenceFlow id="SF_EscStart_Notify" sourceRef="EscStart" targetRef="Notify" />
      <bpmn:sequenceFlow id="SF_Notify_EscEnd" sourceRef="Notify" targetRef="EscEnd" />
    </bpmn:subProcess>
    <bpmn:intermediateThrowEvent id="Emit1">
      <bpmn:escalationEventDefinition id="Emit1Def" escalationRef="Escalation_LS" />
    </bpmn:intermediateThrowEvent>
    <bpmn:endEvent id="ThrowPF">
      <bpmn:errorEventDefinition id="ThrowPFDef" errorRef="Error_PF" />
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="F1" sourceRef="PStart" targetRef="Emit1" />
    <bpmn:sequenceFlow id="F2" sourceRef="Emit1" targetRef="ThrowPF" />
  </bpmn:process>`;

  const EXPECTED_EVENT_IR: BpmnProcess = {
    id: 'p',
    isExecutable: true,
    historyTimeToLive: HISTORY_TIME_TO_LIVE,
    errorDecls: [{ name: 'PF', code: 'PF', message: 'boom' }],
    escalationDecls: [{ name: 'LS', code: 'LS' }],
    flowElements: [
      { kind: 'startEvent', id: 'PStart' },
      triggeredSub('ErrHandler', [
        typedEvent(
          'startEvent',
          'ErrStart',
          errorDef('PF', { codeVariable: 'c', messageVariable: 'm' }),
        ),
        { kind: 'userTask', id: 'Recover' },
        { kind: 'endEvent', id: 'ErrEnd' },
      ]),
      triggeredSub('EscHandler', [
        typedEvent('startEvent', 'EscStart', escalationDef('LS', 'v'), false),
        { kind: 'userTask', id: 'Notify' },
        { kind: 'endEvent', id: 'EscEnd' },
      ]),
      typedEvent('intermediateThrowEvent', 'Emit1', escalationDef('LS')),
      typedEvent('endEvent', 'ThrowPF', errorDef('PF')),
    ],
    sequenceFlows: [
      { id: 'F1', sourceRef: 'PStart', targetRef: 'Emit1' },
      { id: 'F2', sourceRef: 'Emit1', targetRef: 'ThrowPF' },
    ],
  };

  it('imports an interrupting error handler, an alongside escalation handler (camunda: binding alias), a typed end, and an emit, sharing their roots, into the exact expected IR (deep equality)', async () => {
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(fullEventXml);
    expect(ir).toEqual(EXPECTED_EVENT_IR);
    expect(warnings).toEqual([CAMUNDA_ALIAS_WARNING]);
  });

  describe('refusals', () => {
    const wiredHandler = (flow: string): string =>
      bpmnDoc`    <bpmn:startEvent id="S" />
    <bpmn:subProcess id="Handler" triggeredByEvent="true">
      <bpmn:startEvent id="HStart">
        <bpmn:errorEventDefinition />
      </bpmn:startEvent>
      <bpmn:endEvent id="HEnd" />
      <bpmn:sequenceFlow id="SF1" sourceRef="HStart" targetRef="HEnd" />
    </bpmn:subProcess>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />
    ${flow}`;

    const workBoundaryDoc = (boundary: string): string =>
      rootedDoc(
        '',
        `    <bpmn:subProcess id="Work">
      <bpmn:startEvent id="WStart" />
      <bpmn:endEvent id="WEnd" />
      <bpmn:sequenceFlow id="WF" sourceRef="WStart" targetRef="WEnd" />
    </bpmn:subProcess>
    <bpmn:boundaryEvent id="B" attachedToRef="Work">
      ${boundary}
    </bpmn:boundaryEvent>
    <bpmn:endEvent id="E" />
    <bpmn:endEvent id="E2" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Work" />
    <bpmn:sequenceFlow id="F2" sourceRef="Work" targetRef="E" />
    <bpmn:sequenceFlow id="F3" sourceRef="B" targetRef="E2" />`,
      );

    const throwDoc = (definition: string, roots = ''): string =>
      rootedDoc(
        roots,
        `    <bpmn:endEvent id="Throw">
      ${definition}
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Throw" />`,
      );

    const thrownRoot = (
      first: string,
      second: string,
      thrown: string,
    ): string =>
      rootedDoc(
        `  <bpmn:error id="Error_A" errorCode="DUP" ${first} />\n` +
          `  <bpmn:error id="Error_B" errorCode="DUP" ${second} />\n`,
        `    <bpmn:endEvent id="E"><bpmn:errorEventDefinition errorRef="${thrown}" /></bpmn:endEvent>
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />`,
        operatonDefs,
      );

    const rootsOnly = (roots: string): string =>
      rootedDoc(
        roots,
        `    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />`,
        operatonDefs,
      );

    const DANGLING_ESCALATION =
      "its escalation reference ('escalationRef=\"Esc_Missing\"') names no 'bpmn:escalation' root";
    const MISSING_ESCALATION =
      'note: Operaton refuses to deploy it ("could not find escalation with id \'Esc_Missing\'")';
    const UNWIRED_HELP =
      "help: take the flow 'F2' off, since the handler runs when its trigger fires";

    it.each([
      [
        'an event handler with zero start events',
        bpmnDoc`    <bpmn:startEvent id="S" />
    <bpmn:subProcess id="Handler" triggeredByEvent="true">
      <bpmn:userTask id="T" />
    </bpmn:subProcess>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />`,
        'Handler',
        'an event handler must have exactly one start event carrying its trigger (found 0)',
        [HANDLER_TRIGGER],
      ],
      [
        'a handler start with two event definitions',
        handlerDoc(
          `<bpmn:errorEventDefinition />
        <bpmn:escalationEventDefinition />`,
          { body: '' },
        ),
        'Handler',
        'its start event must carry exactly one trigger definition (found 2)',
        [HANDLER_TRIGGER],
      ],
      [
        'isInterrupting="false" on an error handler',
        handlerDoc('<bpmn:errorEventDefinition errorRef="Error_X" />', {
          roots: '  <bpmn:error id="Error_X" errorCode="X" />\n',
          startAttrs: 'isInterrupting="false"',
        }),
        'Handler',
        'an error handler cannot be non-interrupting (\'isInterrupting="false"\')',
        ['note: BPMN requires an error trigger to interrupt its scope'],
      ],
      [
        'a flow into an event handler written without incoming/outgoing children, on the flow itself',
        wiredHandler(
          '<bpmn:sequenceFlow id="F2" sourceRef="S" targetRef="Handler" />',
        ),
        'Handler',
        "the flow 'F2' enters the event handler 'Handler'",
        [
          'note: Operaton fails the deployment on it ("Invalid incoming sequence flow of event subprocess"), since a handler is entered by its trigger',
          UNWIRED_HELP,
        ],
      ],
      [
        'a flow out of an event handler written without incoming/outgoing children, on the flow itself',
        wiredHandler(
          '<bpmn:sequenceFlow id="F2" sourceRef="Handler" targetRef="E" />',
        ),
        'Handler',
        "the flow 'F2' leaves the event handler 'Handler'",
        [
          'note: Operaton fails the deployment on it ("Invalid outgoing sequence flow of event subprocess"), since a handler ends where its body ends',
          UNWIRED_HELP,
        ],
      ],
      [
        'an error definition on an intermediate throw',
        rootedDoc(
          '  <bpmn:error id="Error_X" errorCode="X" />\n',
          `    <bpmn:intermediateThrowEvent id="BadEmit">
      <bpmn:errorEventDefinition errorRef="Error_X" />
    </bpmn:intermediateThrowEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="BadEmit" />
    <bpmn:sequenceFlow id="F2" sourceRef="BadEmit" targetRef="E" />`,
        ),
        'BadEmit',
        'an emit cannot carry an error',
        [
          'note: BPMN has no intermediate error throw',
          "help: write 'throw error' to end the path instead",
        ],
      ],
      [
        'two bpmn:Error roots sharing a code but disagreeing on the message',
        rootsOnly(`  <bpmn:error id="Error_A" errorCode="DUP" operaton:errorMessage="first" />
  <bpmn:error id="Error_B" errorCode="DUP" operaton:errorMessage="second" />\n`),
        'Error_B',
        "error roots 'Error_A' and 'Error_B' both declare code 'DUP' but disagree about the thrown message",
        [],
      ],
      [
        'two bpmn:Error roots sharing a code, the thrown second one without the message of the first',
        thrownRoot('operaton:errorMessage="first"', '', 'Error_B'),
        'Error_B',
        "error roots 'Error_A' and 'Error_B' both declare code 'DUP' but disagree about the thrown message",
        [],
      ],
      [
        'two bpmn:Error roots sharing a code, the thrown first one without the message of the second',
        thrownRoot('', 'operaton:errorMessage="second"', 'Error_A'),
        'Error_B',
        "error roots 'Error_A' and 'Error_B' both declare code 'DUP' but disagree about the thrown message",
        [],
      ],
      [
        'a declared message on a code-less bpmn:Error root',
        rootsOnly(
          '  <bpmn:error id="Error_NoCode" operaton:errorMessage="oops" />\n',
        ),
        'Error_NoCode',
        "this error root declares an error message but no 'errorCode'",
        ['note: a declared error message needs a code to be keyed by'],
      ],
      [
        'a boundary catch whose escalationRef names no root',
        workBoundaryDoc(
          '<bpmn:escalationEventDefinition escalationRef="Esc_Missing" />',
        ),
        'B',
        DANGLING_ESCALATION,
        [MISSING_ESCALATION],
      ],
      [
        'an escalation end whose escalationRef names no root',
        throwDoc(
          '<bpmn:escalationEventDefinition escalationRef="Esc_Missing" />',
        ),
        'Throw',
        DANGLING_ESCALATION,
        [MISSING_ESCALATION, THROW_CODE],
      ],
      [
        'an escalation end with no escalationRef',
        throwDoc('<bpmn:escalationEventDefinition />'),
        'Throw',
        "its escalation definition carries no 'escalationRef'",
        [
          'note: Operaton refuses to deploy it ("escalationEventDefinition does not have required attribute \'escalationRef\'")',
          THROW_CODE,
        ],
      ],
      [
        'an escalation end naming a code-less root',
        throwDoc(
          '<bpmn:escalationEventDefinition escalationRef="Esc_NoCode" />',
          '  <bpmn:escalation id="Esc_NoCode" />\n',
        ),
        'Throw',
        "its escalation reference names a root that carries no code ('Esc_NoCode')",
        [
          'note: Operaton refuses to deploy a throw of one ("throwing escalation event must have an \'escalationCode\'", and "escalation end event must have an \'escalationCode\'")',
          THROW_CODE,
        ],
      ],
      [
        'an error end with no errorRef',
        throwDoc('<bpmn:errorEventDefinition />'),
        'Throw',
        "its error definition carries no 'errorRef'",
        [
          'note: Operaton refuses to deploy it ("\'errorRef\' attribute is mandatory on error end event")',
          THROW_CODE,
        ],
      ],
      [
        'an error end naming a code-less root',
        throwDoc(
          '<bpmn:errorEventDefinition errorRef="Error_NoCode" />',
          '  <bpmn:error id="Error_NoCode" />\n',
        ),
        'Throw',
        "its error reference names a root that carries no code ('Error_NoCode')",
        [
          'note: Operaton refuses to deploy the throw ("\'errorCode\' is mandatory on errors referenced by throwing error event definitions")',
          THROW_CODE,
        ],
      ],
    ])('%s refuses', async (_title, xml, elementId, detail, notes) => {
      await expectEventRefusal(xml, elementId, detail, notes);
    });

    it("an error end whose errorRef names no root imports the reference text as the code, the engine's reading, with one warning", async () => {
      const {
        processes: [ir],
        warnings,
      } = await xmlToIr(
        throwDoc('<bpmn:errorEventDefinition errorRef="Error_Missing" />'),
      );
      const owner = byId(ir, 'Throw');
      expect('eventDefinition' in owner && owner.eventDefinition).toEqual(
        errorDef('Error_Missing'),
      );
      expect(warnings).toEqual([danglingErrorRef('Throw', 'Error_Missing')]);
      expect(ir.errorDecls).toBeUndefined();
      expect(await irToXml([ir])).toContain(
        '<bpmn:error id="Error_Error_Missing" name="Error_Missing" errorCode="Error_Missing" />',
      );
    });
  });
});

describe("xmlToIr: a conditional definition's variable name and events", () => {
  const conditional = (attrs: string): string =>
    `<bpmn:conditionalEventDefinition ${attrs}><bpmn:condition>\${amount &gt; 100}</bpmn:condition></bpmn:conditionalEventDefinition>`;

  /** Each position the engine reads a conditional definition on, and its owner. */
  const POSITIONS = {
    boundary: [
      'B',
      (def: string) => `    <bpmn:startEvent id="S" />
    <bpmn:userTask id="T" />
    <bpmn:boundaryEvent id="B" attachedToRef="T">${def}</bpmn:boundaryEvent>
    <bpmn:endEvent id="E" />
    <bpmn:endEvent id="E2" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />
    <bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="E" />
    <bpmn:sequenceFlow id="F3" sourceRef="B" targetRef="E2" />`,
    ],
    'intermediate catch': [
      'C',
      (def: string) => `    <bpmn:startEvent id="S" />
    <bpmn:intermediateCatchEvent id="C">${def}</bpmn:intermediateCatchEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="C" />
    <bpmn:sequenceFlow id="F2" sourceRef="C" targetRef="E" />`,
    ],
    'race branch': [
      'C',
      (def: string) => `    <bpmn:startEvent id="S" />
    <bpmn:eventBasedGateway id="G" />
    <bpmn:intermediateCatchEvent id="C">${def}</bpmn:intermediateCatchEvent>
    <bpmn:intermediateCatchEvent id="R"><bpmn:timerEventDefinition><bpmn:timeDuration>PT1H</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:intermediateCatchEvent>
    <bpmn:endEvent id="E1" />
    <bpmn:endEvent id="E2" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="G" />
    <bpmn:sequenceFlow id="F2" sourceRef="G" targetRef="C" />
    <bpmn:sequenceFlow id="F3" sourceRef="G" targetRef="R" />
    <bpmn:sequenceFlow id="F4" sourceRef="C" targetRef="E1" />
    <bpmn:sequenceFlow id="F5" sourceRef="R" targetRef="E2" />`,
    ],
    'event sub-process start': [
      'HStart',
      (def: string) => `    <bpmn:startEvent id="S" />
    <bpmn:subProcess id="Handler" triggeredByEvent="true">
      <bpmn:startEvent id="HStart">${def}</bpmn:startEvent>
      <bpmn:endEvent id="HEnd" />
      <bpmn:sequenceFlow id="SF1" sourceRef="HStart" targetRef="HEnd" />
    </bpmn:subProcess>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />`,
    ],
    'process start': [
      'CS',
      (def: string) => `    <bpmn:startEvent id="CS">${def}</bpmn:startEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="CS" targetRef="E" />`,
    ],
  } as const;
  type Position = keyof typeof POSITIONS;

  const definitionAt = (ir: BpmnProcess, owner: string): EventDefinition => {
    const container = owner === 'HStart' ? subProcess(ir, 'Handler') : ir;
    return (byId(container, owner) as { eventDefinition: EventDefinition })
      .eventDefinition;
  };

  const importAt = async (
    position: Position,
    attrs: string,
    tag: XmlTag = operatonDoc,
  ): Promise<{ definition: EventDefinition; warnings: ImportWarning[] }> => {
    const [owner, body] = POSITIONS[position];
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(tag`${body(conditional(attrs))}`);
    return { definition: definitionAt(ir, owner), warnings };
  };

  const NARROWED = {
    ...conditionDef('${amount > 100}'),
    variableName: 'amount',
    variableEvents: 'create, update',
  };

  it.each(
    (Object.keys(POSITIONS) as Position[]).flatMap((position) => [
      [position, 'operaton', operatonDoc, []],
      [position, 'camunda', camundaDoc, [CAMUNDA_ALIAS_WARNING]],
    ]) as [Position, string, XmlTag, ImportWarning[]][],
  )(
    'a conditional %s imports its variable name and events in the %s spelling',
    async (position, prefix, tag, expected) => {
      const { definition, warnings } = await importAt(
        position,
        `${prefix}:variableName="amount" ${prefix}:variableEvents="create, update"`,
        tag,
      );
      expect(definition).toEqual(NARROWED);
      expect(warnings).toEqual(expected);
    },
  );

  it.each<[string, string, XmlTag, Record<string, string>, ImportWarning[]]>([
    [
      'an expression-shaped name is carried as text, untrimmed',
      'operaton:variableName=" ${x} "',
      operatonDoc,
      { variableName: ' ${x} ' },
      [],
    ],
    [
      'an event list with a trailing comma is carried as written',
      'operaton:variableEvents="update, create,"',
      operatonDoc,
      { variableEvents: 'update, create,' },
      [],
    ],
    [
      'an empty event list imports absent, which the engine reads the same',
      'operaton:variableName="amount" operaton:variableEvents=""',
      operatonDoc,
      { variableName: 'amount' },
      [
        warning(
          'B',
          "setting 'variableEvents' on 'B' is empty and is written back absent\n" +
            'note: Operaton reads an empty list as every kind of change, as it reads an absent one',
          'rewritten',
        ),
      ],
    ],
    [
      'a name under both prefixes keeps the operaton: one',
      'camunda:variableName="a" operaton:variableName="b"',
      dualDoc,
      { variableName: 'b' },
      [
        CAMUNDA_ALIAS_WARNING,
        {
          elementId: 'B',
          category: 'extensionAttribute',
          message: shadowedSpellingMessage('B', ['camunda:variableName']),
        },
      ],
    ],
  ])('%s', async (_title, attrs, tag, fields, expected) => {
    const { definition, warnings } = await importAt('boundary', attrs, tag);
    expect(definition).toEqual({
      ...conditionDef('${amount > 100}'),
      ...fields,
    });
    expect(warnings).toEqual(expected);
  });

  const BAD_ENTRY =
    'note: Operaton listens only for create, update and delete, so that entry never matches';

  it.each([
    [
      'an event outside create, update and delete',
      'operaton:variableEvents="update, Create"',
      "a conditional definition's 'operaton:variableEvents' lists 'Create'",
      BAD_ENTRY,
    ],
    [
      'an expression in the event list',
      'operaton:variableEvents="${kind}"',
      "a conditional definition's 'operaton:variableEvents' lists '${kind}'",
      BAD_ENTRY,
    ],
    [
      'a no-break space is shown by its code',
      'operaton:variableEvents="create&#xA0;"',
      "a conditional definition's 'operaton:variableEvents' lists 'create\\u00A0'",
      BAD_ENTRY,
    ],
    [
      'a leading comma',
      'operaton:variableEvents=",create"',
      "a conditional definition's 'operaton:variableEvents' lists an empty entry",
      BAD_ENTRY,
    ],
    [
      'a blank event list',
      'operaton:variableEvents=" "',
      "a conditional definition's 'operaton:variableEvents' lists an empty entry",
      BAD_ENTRY,
    ],
    [
      'an empty variable name',
      'operaton:variableName=""',
      "a conditional definition's 'operaton:variableName' is empty",
      'note: Operaton then evaluates the condition again only when a variable with the empty name changes, which the script cannot write',
    ],
  ])('%s refuses', async (_title, attrs, detail, note) => {
    const [, body] = POSITIONS.boundary;
    await expectEventRefusal(
      operatonDoc`${body(conditional(attrs))}`,
      'B',
      detail,
      [note],
    );
  });
});

describe('xmlToIr: message/signal/timer/conditional import', () => {
  describe('refusals', () => {
    const UNRESOLVED_REF = [
      "note: BPMNscript matches it to a root id as written, and Operaton refuses a reference it cannot resolve through the document's namespace declarations",
    ];

    it.each([
      [
        'a prefixed messageRef whose prefix no declaration binds',
        handlerDoc(
          '<bpmn:messageEventDefinition id="d" messageRef="tns:Message_1" />',
          {
            roots: '  <bpmn:message id="Message_1" name="Ping" />\n',
            body: '',
          },
        ),
        'HStart',
        "its message reference ('messageRef=\"tns:Message_1\"') names no 'bpmn:Message' root",
        UNRESOLVED_REF,
      ],
      [
        'a thrown message whose messageRef has an undeclared prefix',
        rootedDoc(
          '',
          `    <bpmn:endEvent id="T"><bpmn:messageEventDefinition messageRef="x:M" /></bpmn:endEvent>
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />`,
        ),
        'T',
        "the thrown message's reference ('messageRef=\"x:M\"') uses the undeclared prefix 'x'",
        [
          "note: Operaton validates the reference as a QName and refuses to deploy one whose prefix has no 'xmlns' declaration",
        ],
      ],
      [
        'a receive task whose messageRef names no message',
        rootedDoc(
          '',
          `    <bpmn:receiveTask id="R" messageRef="Missing" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="R" />`,
        ),
        'R',
        "its message reference ('messageRef=\"Missing\"') names no 'bpmn:Message' root",
        UNRESOLVED_REF,
      ],
      [
        'a timer definition with zero time children',
        handlerDoc('<bpmn:timerEventDefinition id="d" />', { body: '' }),
        'HStart',
        "a timer definition must carry exactly one of 'timeDuration', 'timeDate' and 'timeCycle' (found 0)",
        [],
      ],
      [
        'a timer definition with a blank body',
        handlerDoc(
          `<bpmn:timerEventDefinition id="d">
          <bpmn:timeDuration>   </bpmn:timeDuration>
        </bpmn:timerEventDefinition>`,
          { body: '' },
        ),
        'HStart',
        "the 'timeDuration' of a timer definition has an empty body",
        [],
      ],
      [
        'a conditional definition without a condition child',
        handlerDoc('<bpmn:conditionalEventDefinition id="d" />', { body: '' }),
        'HStart',
        'a conditional definition must carry a condition with a non-empty body',
        [],
      ],
    ] as const)(
      '%s refuses with UnsupportedEventFeatureError naming the form',
      async (_title, xml, elementId, detail, notes) => {
        await expectEventRefusal(xml, elementId, detail, notes);
      },
    );

    it.each([
      [
        'a link definition on an end event',
        rootedDoc(
          '',
          `    <bpmn:endEvent id="E">
      <bpmn:linkEventDefinition name="Resume" />
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />`,
        ),
        'end',
        'bpmn:LinkEventDefinition',
        "end event 'E' carries an unsupported link definition 'bpmn:LinkEventDefinition'\n" +
          "note: a typed end event supports 'terminate', 'error', 'escalation', 'message', 'signal', or 'compensation', plus 'cancel' inside a block that can be given up",
      ],
      [
        'a conditional definition on an intermediate throw',
        oneNodeDoc('intermediateThrowEvent', {
          id: 'Emit',
          doc: bpmnDoc,
          children: `<bpmn:conditionalEventDefinition>
        <bpmn:condition>\${x}</bpmn:condition>
      </bpmn:conditionalEventDefinition>`,
        }),
        'intermediate throw',
        'bpmn:ConditionalEventDefinition',
        "intermediate throw event 'Emit' carries an unsupported conditional definition 'bpmn:ConditionalEventDefinition'\n" +
          "note: an emit supports 'escalation', 'message', 'signal', 'compensation', or 'link'",
      ],
      [
        'a link definition on a boundary event',
        rootedDoc(
          '',
          `    <bpmn:userTask id="Review" />
    <bpmn:boundaryEvent id="Boundary_Review_link" attachedToRef="Review">
      <bpmn:linkEventDefinition id="LinkDef" name="Resume" />
    </bpmn:boundaryEvent>
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Review" />`,
        ),
        'boundary',
        'bpmn:LinkEventDefinition',
        "boundary event 'Boundary_Review_link' carries an unsupported link definition 'bpmn:LinkEventDefinition'\n" +
          "note: a boundary event supports 'error', 'escalation', 'message', 'signal', 'timer', 'condition', or 'compensation', plus 'cancel' on a block that can be given up",
      ],
      [
        'the abstract bpmn:eventDefinition tag on a start, named a "special" definition',
        bpmnDoc`    <bpmn:startEvent id="S">
      <bpmn:eventDefinition id="Def" />
    </bpmn:startEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />`,
        'start',
        'bpmn:EventDefinition',
        "start event 'S' carries an unsupported special definition 'bpmn:EventDefinition'\n" +
          "note: a plain start event carries no definition, a process's start supports 'message', 'signal', 'timer', or 'condition', and an event handler's start supports 'error', 'escalation', 'message', 'signal', 'timer', 'condition', or 'compensation'",
      ],
    ] as const)(
      '%s refuses with UnsupportedEventDefinitionError naming what the position does take',
      async (_title, xml, eventKind, definitionType, supported) => {
        const e = await expectRefusal<UnsupportedEventDefinitionError>(
          xmlToIr(xml),
          UnsupportedEventDefinitionError,
        );
        expect([e.eventKind, e.definitionType, e.message]).toEqual([
          eventKind,
          definitionType,
          supported,
        ]);
      },
    );
  });

  describe('root honesty', () => {
    it('itemRef on a referenced bpmn:Message root warns once and still imports', async () => {
      const xml = handlerDoc(
        '<bpmn:messageEventDefinition id="d" messageRef="Message_X" />',
        {
          roots: `  <bpmn:itemDefinition id="Item_1" />
  <bpmn:message id="Message_X" name="X" itemRef="Item_1" />\n`,
        },
      );

      const {
        processes: [ir],
        warnings,
      } = await xmlToIr(xml);
      const start = byId(subProcess(ir, 'Handler'), 'HStart');
      expect(start.kind === 'startEvent' && start.eventDefinition).toEqual(
        messageDef('X'),
      );

      expect(warnings).toEqual([
        {
          elementId: 'Message_X',
          category: 'extensionAttribute',
          message:
            "setting 'itemRef' on message root 'Message_X' was not imported\n" +
            'note: it names a data structure Operaton does not execute',
        },
        {
          elementId: 'Item_1',
          category: 'unmappedConstruct',
          message:
            "root 'bpmn:itemDefinition' element 'Item_1' was not imported\n" +
            'note: BPMNscript imports the executable flow and the engine settings on its steps, and nothing declared or drawn beside it',
        },
      ]);
    });
  });
});

describe('xmlToIr: a message without a name', () => {
  const CAMUNDA_XMLNS = 'xmlns:camunda="http://camunda.org/schema/1.0/bpmn"';
  const NAMELESS_ROOT = '  <bpmn:message id="M_Blank" />\n';
  const NAMELESS_ROOT_WARNING: ImportWarning = {
    elementId: 'M_Blank',
    category: 'unreferencedRoot',
    message:
      "message root 'M_Blank' has no name and was not imported\n" +
      'note: without a name it cannot be keyed or represented in the script',
  };

  const thrownDoc = (
    tag: 'endEvent' | 'intermediateThrowEvent',
    defAttrs: string,
    roots = '',
  ): string =>
    rootedDoc(
      roots,
      `    <bpmn:${tag} id="T"><bpmn:messageEventDefinition ${defAttrs} /></bpmn:${tag}>
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />${
      tag === 'endEvent'
        ? ''
        : `
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="E" />`
    }`,
      operatonDefs,
    );

  const end = (binding?: ServiceTaskBinding): FlowElement => ({
    kind: 'endEvent',
    id: 'T',
    eventDefinition: { kind: 'message' },
    ...(binding === undefined ? {} : { binding }),
  });
  const emit = (binding?: ServiceTaskBinding): FlowElement => ({
    kind: 'intermediateThrowEvent',
    id: 'T',
    eventDefinition: { kind: 'message' },
    ...(binding === undefined ? {} : { binding }),
  });

  it.each([
    [
      'an end without a reference, sent by a class',
      thrownDoc('endEvent', 'operaton:class="com.example.Send"'),
      end(classBinding('com.example.Send')),
      [],
    ],
    [
      'an end without a reference, sent by a delegate expression',
      thrownDoc('endEvent', 'operaton:delegateExpression="${sender}"'),
      end(delegateBinding('${sender}')),
      [],
    ],
    [
      'an intermediate throw without a reference, sent by an expression',
      thrownDoc('intermediateThrowEvent', 'operaton:expression="${send()}"'),
      emit(exprBinding('${send()}')),
      [],
    ],
    [
      'an end without a reference, sent by an external task',
      thrownDoc('endEvent', 'operaton:type="external" operaton:topic="t"'),
      end(externalBinding('t')),
      [],
    ],
    [
      'an intermediate throw without a reference or an implementation',
      thrownDoc('intermediateThrowEvent', ''),
      emit(),
      [],
    ],
    [
      'an intermediate throw referring to a nameless root, sent by an external task',
      thrownDoc(
        'intermediateThrowEvent',
        'messageRef="M_Blank" operaton:type="external" operaton:topic="t"',
        NAMELESS_ROOT,
      ),
      emit(externalBinding('t')),
      [NAMELESS_ROOT_WARNING],
    ],
    [
      "an end referring to a nameless root, sent by a class in the 'camunda' spelling",
      thrownDoc(
        'endEvent',
        `messageRef="M_Blank" ${CAMUNDA_XMLNS} camunda:class="com.example.Send"`,
        NAMELESS_ROOT,
      ),
      end(classBinding('com.example.Send')),
      [CAMUNDA_ALIAS_WARNING, NAMELESS_ROOT_WARNING],
    ],
    [
      'an intermediate throw whose reference has a prefix declared on the definition',
      thrownDoc(
        'intermediateThrowEvent',
        'messageRef="tns:M" xmlns:tns="urn:example"',
      ),
      emit(),
      [
        {
          elementId: 'T',
          category: 'unmappedConstruct',
          message:
            "the thrown message's reference 'tns:M' was not imported\n" +
            'note: Operaton never reads the reference of a thrown message',
        },
      ],
    ],
    [
      'an intermediate throw whose reference resolves to no root',
      thrownDoc('intermediateThrowEvent', 'messageRef="M_Missing"'),
      emit(),
      [
        {
          elementId: 'T',
          category: 'unmappedConstruct',
          message:
            "the thrown message's reference 'M_Missing' was not imported\n" +
            'note: Operaton never reads the reference of a thrown message',
        },
      ],
    ],
  ] as const)(
    'a thrown message without a name imports with the implementation that sends it: %s',
    async (_title, xml, node, expectedWarnings) => {
      const {
        processes: [ir],
        warnings,
      } = await xmlToIr(xml);
      const printed = await validate(irToDsl([ir]).source);
      const exported = await irToXml([ir]);
      expect([
        byId(ir, 'T'),
        exported.match(/<bpmn:message |messageRef=/g),
        warnings,
        printed.diagnostics.filter((d) => d.severity === 1),
      ]).toEqual([node, null, expectedWarnings, []]);
    },
  );

  const CAUGHT = 'the caught message has no name';
  const CAUGHT_NOTE = [
    'note: Operaton refuses to deploy a message catch without one',
  ];
  const BLANK_REF = 'messageRef="M_Blank"';
  const catchDoc = (body: string): string =>
    rootedDoc(NAMELESS_ROOT, body, operatonDefs);

  it.each([
    [
      'an intermediate catch without a reference',
      catchDoc(`    <bpmn:intermediateCatchEvent id="Wait"><bpmn:messageEventDefinition /></bpmn:intermediateCatchEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Wait" />
    <bpmn:sequenceFlow id="F2" sourceRef="Wait" targetRef="E" />`),
      'Wait',
    ],
    [
      'a non-interrupting boundary without a reference',
      catchDoc(`    <bpmn:userTask id="U" />
    <bpmn:boundaryEvent id="B" attachedToRef="U" cancelActivity="false"><bpmn:messageEventDefinition /></bpmn:boundaryEvent>
    <bpmn:endEvent id="E" />
    <bpmn:endEvent id="EB" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="U" />
    <bpmn:sequenceFlow id="F2" sourceRef="U" targetRef="E" />
    <bpmn:sequenceFlow id="F3" sourceRef="B" targetRef="EB" />`),
      'B',
    ],
    [
      'a process start referring to a nameless root',
      operatonDefs`${NAMELESS_ROOT}  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="MS"><bpmn:messageEventDefinition ${BLANK_REF} /></bpmn:startEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="MS" targetRef="E" />
  </bpmn:process>`,
      'MS',
    ],
    [
      'an event sub-process start without a reference',
      handlerDoc('<bpmn:messageEventDefinition id="d" />', { body: '' }),
      'HStart',
    ],
    [
      'a receive task referring to a nameless root',
      catchDoc(`    <bpmn:receiveTask id="R" ${BLANK_REF} />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="R" />
    <bpmn:sequenceFlow id="F2" sourceRef="R" targetRef="E" />`),
      'R',
    ],
    [
      'an intermediate catch referring to a root whose name is only whitespace',
      rootedDoc(
        '  <bpmn:message id="M_Blank" name="  " />\n',
        `    <bpmn:intermediateCatchEvent id="Wait"><bpmn:messageEventDefinition ${BLANK_REF} /></bpmn:intermediateCatchEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Wait" />
    <bpmn:sequenceFlow id="F2" sourceRef="Wait" targetRef="E" />`,
        operatonDefs,
      ),
      'Wait',
    ],
    [
      'an intermediate catch sharing its nameless root with a throw',
      catchDoc(`    <bpmn:intermediateThrowEvent id="T"><bpmn:messageEventDefinition ${BLANK_REF} /></bpmn:intermediateThrowEvent>
    <bpmn:intermediateCatchEvent id="Wait"><bpmn:messageEventDefinition ${BLANK_REF} /></bpmn:intermediateCatchEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />
    <bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="Wait" />
    <bpmn:sequenceFlow id="F3" sourceRef="Wait" targetRef="E" />`),
      'Wait',
    ],
  ] as const)(
    'a message catch without a name is refused as Operaton refuses its deployment: %s',
    async (_title, xml, elementId) => {
      await expectEventRefusal(xml, elementId, CAUGHT, CAUGHT_NOTE);
    },
  );
});

describe('xmlToIr: compensation import', () => {
  const COMPENSATE = '<bpmn:compensateEventDefinition />';
  const undo = (id: string, host: string, attrs = ''): string =>
    `<bpmn:boundaryEvent id="${id}" attachedToRef="${host}" ${attrs}>${COMPENSATE}</bpmn:boundaryEvent>`;
  const handler = (id: string, tag = 'task', attrs = '', children = '') =>
    `<bpmn:${tag} id="${id}" isForCompensation="true" ${attrs}>${children}</bpmn:${tag}>`;
  const handles = (from: string, to: string, id = `A_${from}_${to}`) =>
    `<bpmn:association id="${id}" sourceRef="${from}" targetRef="${to}" />`;
  const CAR = '<bpmn:task id="BookCar" />';
  const REPEATED_CAR =
    '<bpmn:task id="BookCar"><bpmn:multiInstanceLoopCharacteristics>' +
    '<bpmn:loopCardinality>3</bpmn:loopCardinality>' +
    '</bpmn:multiInstanceLoopCharacteristics></bpmn:task>';
  const body = (id: string, inner = '') =>
    `<bpmn:startEvent id="${id}S" />${inner}<bpmn:endEvent id="${id}E" />` +
    `<bpmn:sequenceFlow id="${id}F" sourceRef="${id}S" targetRef="${id}E" />`;

  /** `S -> step -> E`, the other nodes and the artifacts beside it. */
  const saga = (step: string, nodes: string, artifacts = ''): string =>
    operatonDoc`    <bpmn:startEvent id="S" />
    ${nodes}
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="${step}" />
    <bpmn:sequenceFlow id="F2" sourceRef="${step}" targetRef="E" />
    ${artifacts}`;

  /** A sub-process `Booking` running `BookCar`, with the other nodes beside it. */
  const booking = (nodes: string, artifacts = '', host = CAR): string =>
    `<bpmn:subProcess id="Booking"><bpmn:startEvent id="BS" />${host}${nodes}` +
    '<bpmn:endEvent id="BE" />' +
    '<bpmn:sequenceFlow id="BF1" sourceRef="BS" targetRef="BookCar" />' +
    `<bpmn:sequenceFlow id="BF2" sourceRef="BookCar" targetRef="BE" />${artifacts}</bpmn:subProcess>`;

  const findDeep = (
    elements: readonly FlowElement[],
    id: string,
  ): FlowElement | undefined => {
    for (const el of elements) {
      if (el.id === id) return el;
      if (el.kind !== 'subProcess') continue;
      const nested = findDeep(el.flowElements, id);
      if (nested !== undefined) return nested;
    }
    return undefined;
  };

  const compensated = (
    id: string,
    host: string,
    compensationHandler?: string,
  ): FlowElement => ({
    kind: 'boundaryEvent',
    id,
    attachedToRef: host,
    eventDefinition: { kind: 'compensation' },
    ...(compensationHandler === undefined ? {} : { compensationHandler }),
  });

  it.each<
    [
      title: string,
      xml: string,
      expected: readonly (
        FlowElement | readonly [id: string, absent: undefined]
      )[],
      warnings: readonly ImportWarning[],
    ]
  >([
    [
      'at process level',
      saga(
        'BookCar',
        `${CAR}${undo('UndoCar', 'BookCar')}${handler('CancelCar')}`,
        handles('UndoCar', 'CancelCar'),
      ),
      [
        compensated('UndoCar', 'BookCar', 'CancelCar'),
        { kind: 'task', id: 'CancelCar' },
      ],
      [],
    ],
    [
      'in a sub-process, with the association at process level',
      saga(
        'Booking',
        booking(`${undo('UndoCar', 'BookCar')}${handler('CancelCar')}`),
        handles('UndoCar', 'CancelCar'),
      ),
      [
        compensated('UndoCar', 'BookCar', 'CancelCar'),
        { kind: 'task', id: 'CancelCar' },
      ],
      [],
    ],
    [
      'on a repeated host, which keeps its repetition while the handler runs once',
      saga(
        'BookCar',
        `${REPEATED_CAR}${undo('UndoCar', 'BookCar')}${handler('CancelCar')}`,
        handles('UndoCar', 'CancelCar'),
      ),
      [
        { kind: 'task', id: 'BookCar', loop: { cardinality: '3' } },
        compensated('UndoCar', 'BookCar', 'CancelCar'),
        { kind: 'task', id: 'CancelCar' },
      ],
      [],
    ],
    [
      'on a transaction host',
      saga(
        'BookCar',
        `<bpmn:transaction id="BookCar">${body('T')}</bpmn:transaction>` +
          `${undo('UndoCar', 'BookCar')}${handler('CancelCar')}`,
        handles('UndoCar', 'CancelCar'),
      ),
      [
        compensated('UndoCar', 'BookCar', 'CancelCar'),
        { kind: 'task', id: 'CancelCar' },
      ],
      [],
    ],
    [
      'with a sub-process handler',
      saga(
        'BookCar',
        `${CAR}${undo('UndoCar', 'BookCar')}` +
          handler('CancelCar', 'subProcess', '', body('C')),
        handles('UndoCar', 'CancelCar'),
      ),
      [
        compensated('UndoCar', 'BookCar', 'CancelCar'),
        {
          kind: 'subProcess',
          id: 'CancelCar',
          flowElements: [
            { kind: 'startEvent', id: 'CS' },
            { kind: 'endEvent', id: 'CE' },
          ],
          sequenceFlows: [{ id: 'CF', sourceRef: 'CS', targetRef: 'CE' }],
        },
      ],
      [],
    ],
    [
      'with a call activity, a receive task and a user task as handlers',
      saga(
        'BookCar',
        `${CAR}${undo('UndoCar', 'BookCar')}` +
          handler('CancelCar', 'callActivity', 'calledElement="cancel"') +
          '<bpmn:task id="BookHotel" />' +
          undo('UndoHotel', 'BookHotel') +
          handler('CancelHotel', 'receiveTask') +
          '<bpmn:task id="BookFlight" />' +
          undo('UndoFlight', 'BookFlight') +
          handler('CancelFlight', 'userTask'),
        handles('UndoCar', 'CancelCar') +
          handles('UndoHotel', 'CancelHotel') +
          handles('UndoFlight', 'CancelFlight'),
      ),
      [
        compensated('UndoCar', 'BookCar', 'CancelCar'),
        { kind: 'callActivity', id: 'CancelCar', calledElement: 'cancel' },
        compensated('UndoHotel', 'BookHotel', 'CancelHotel'),
        { kind: 'receiveTask', id: 'CancelHotel' },
        compensated('UndoFlight', 'BookFlight', 'CancelFlight'),
        { kind: 'userTask', id: 'CancelFlight' },
      ],
      [],
    ],
    [
      'without an association, as an empty undo block',
      saga('BookCar', `${CAR}${undo('UndoCar', 'BookCar')}`),
      [compensated('UndoCar', 'BookCar')],
      [],
    ],
    [
      'without an id, under a minted id and without a handler',
      saga(
        'BookCar',
        `${CAR}<bpmn:boundaryEvent attachedToRef="BookCar">${COMPENSATE}</bpmn:boundaryEvent>`,
      ),
      [compensated('BoundaryEvent_p', 'BookCar')],
      [],
    ],
    [
      'beside an association to a text annotation, which pairs nothing',
      saga(
        'BookCar',
        `${CAR}${undo('UndoCar', 'BookCar')}${handler('CancelCar')}`,
        handles('UndoCar', 'CancelCar') +
          '<bpmn:textAnnotation id="Note"><bpmn:text>undo</bpmn:text></bpmn:textAnnotation>' +
          handles('UndoCar', 'Note'),
      ),
      [
        compensated('UndoCar', 'BookCar', 'CancelCar'),
        { kind: 'task', id: 'CancelCar' },
      ],
      [
        ['bpmn:textAnnotation', 'Note'],
        ['bpmn:association', 'A_UndoCar_Note'],
      ].map(([tag, id]) =>
        warning(
          'p',
          `'${tag}' element '${id}' on 'p' was not imported\n` +
            'note: BPMNscript imports the executable flow and the engine settings on its steps, and nothing declared or drawn beside it',
          'unmappedConstruct',
        ),
      ),
    ],
    [
      'with \'cancelActivity="false"\', which a compensation boundary never acts on',
      saga(
        'BookCar',
        `${CAR}${undo('UndoCar', 'BookCar', 'cancelActivity="false"')}`,
      ),
      [compensated('UndoCar', 'BookCar')],
      [
        warning(
          'UndoCar',
          "'cancelActivity' on 'UndoCar' was not imported\n" +
            'note: a compensation boundary never cancels its step',
          'unmappedConstruct',
        ),
      ],
    ],
    [
      'with a target and \'waitForCompletion="false"\', which Operaton ignores on a catch',
      saga(
        'BookCar',
        `${CAR}<bpmn:boundaryEvent id="UndoCar" attachedToRef="BookCar">` +
          '<bpmn:compensateEventDefinition activityRef="BookCar" waitForCompletion="false" />' +
          '</bpmn:boundaryEvent>',
      ),
      [compensated('UndoCar', 'BookCar')],
      ["'activityRef'", '\'waitForCompletion="false"\''].map((attr) =>
        warning(
          'UndoCar',
          `${attr} on 'UndoCar' was not imported\n` +
            'note: Operaton ignores it on a compensation catch',
          'unmappedConstruct',
        ),
      ),
    ],
    [
      'without a handler on a sub-process holding its own undo block, which Operaton deploys beside that block',
      saga(
        'Booking',
        booking(
          '<bpmn:subProcess id="UndoBooking" triggeredByEvent="true">' +
            `<bpmn:startEvent id="US">${COMPENSATE}</bpmn:startEvent>` +
            '<bpmn:endEvent id="UE" />' +
            '<bpmn:sequenceFlow id="UF" sourceRef="US" targetRef="UE" />' +
            '</bpmn:subProcess>',
        ) + undo('UndoBookingStep', 'Booking'),
      ),
      [compensated('UndoBookingStep', 'Booking')],
      [],
    ],
  ])(
    'a compensation boundary imports with the handler its association targets: %s',
    async (_title, xml, expected, warnings) => {
      const result = await xmlToIr(xml);
      const elements = onlyProcess(result.processes).flowElements;
      expect(
        expected.map((el) =>
          findDeep(
            elements,
            Array.isArray(el) ? el[0] : (el as FlowElement).id,
          ),
        ),
      ).toEqual(expected.map((el) => (Array.isArray(el) ? undefined : el)));
      expect(result.warnings).toEqual(warnings);
    },
  );

  const errorHandler = (inner: string) =>
    '<bpmn:subProcess id="OnFailure" triggeredByEvent="true">' +
    '<bpmn:startEvent id="FS"><bpmn:errorEventDefinition /></bpmn:startEvent>' +
    `${inner}<bpmn:sequenceFlow id="FF" sourceRef="FS" targetRef="Undo" />` +
    '</bpmn:subProcess>';

  it.each<
    [
      title: string,
      xml: string,
      id: string,
      definition: EventDefinition,
      warnings: readonly ImportWarning[],
    ]
  >([
    [
      'an intermediate throw inside an event sub-process targets a step of the block around it',
      saga(
        'BookCar',
        `${CAR}${undo('UndoCar', 'BookCar')}${handler('CancelCar')}` +
          errorHandler(
            `<bpmn:intermediateThrowEvent id="Undo"><bpmn:compensateEventDefinition activityRef="BookCar" /></bpmn:intermediateThrowEvent>` +
              '<bpmn:endEvent id="FE" /><bpmn:sequenceFlow id="FF2" sourceRef="Undo" targetRef="FE" />',
          ),
        handles('UndoCar', 'CancelCar'),
      ),
      'Undo',
      { kind: 'compensation', activityRef: 'BookCar' },
      [],
    ],
    [
      'an end event inside an event sub-process targets a step of the block around it',
      saga(
        'BookCar',
        `${CAR}${undo('UndoCar', 'BookCar')}${handler('CancelCar')}` +
          errorHandler(
            '<bpmn:endEvent id="Undo"><bpmn:compensateEventDefinition activityRef="BookCar" /></bpmn:endEvent>',
          ),
        handles('UndoCar', 'CancelCar'),
      ),
      'Undo',
      { kind: 'compensation', activityRef: 'BookCar' },
      [],
    ],
    [
      'an end event written before the repeated step it targets imports, since Operaton parses end events after the activities',
      operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:endEvent id="Undo"><bpmn:compensateEventDefinition activityRef="BookCar" /></bpmn:endEvent>
    ${REPEATED_CAR}
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="BookCar" />
    <bpmn:sequenceFlow id="F2" sourceRef="BookCar" targetRef="Undo" />`,
      'Undo',
      { kind: 'compensation', activityRef: 'BookCar' },
      [],
    ],
    [
      'a throw with \'waitForCompletion="false"\' imports as the waiting throw Operaton runs',
      oneNodeDoc('intermediateThrowEvent', {
        id: 'Undo',
        children:
          '<bpmn:compensateEventDefinition waitForCompletion="false" />',
      }),
      'Undo',
      { kind: 'compensation' },
      [
        warning(
          'Undo',
          "'waitForCompletion=\"false\"' on 'Undo' was not imported\n" +
            'note: Operaton always waits for the compensation to finish',
          'unmappedConstruct',
        ),
      ],
    ],
  ])('%s', async (_title, xml, id, definition, warnings) => {
    const result = await xmlToIr(xml);
    const throwing = findDeep(onlyProcess(result.processes).flowElements, id);
    expect(
      throwing !== undefined && 'eventDefinition' in throwing
        ? throwing.eventDefinition
        : undefined,
    ).toEqual(definition);
    expect(result.warnings).toEqual(warnings);
  });

  it('isForCompensation on a compensation event sub-process imports without a warning, since the engine sets the same flag', async () => {
    const result = await xmlToIr(
      saga(
        'Booking',
        booking(
          '<bpmn:subProcess id="UndoBooking" triggeredByEvent="true" isForCompensation="true">' +
            `<bpmn:startEvent id="US">${COMPENSATE}</bpmn:startEvent>` +
            '<bpmn:endEvent id="UE" />' +
            '<bpmn:sequenceFlow id="UF" sourceRef="US" targetRef="UE" />' +
            '</bpmn:subProcess>',
        ),
      ),
    );
    expect(result.warnings).toEqual([]);
  });

  const MESSAGE_ROOT = '  <bpmn:message id="M" name="Cancel" />\n';

  it.each<
    [
      title: string,
      xml: string,
      elementId: string,
      detail: string,
      notes: readonly string[],
    ]
  >([
    [
      'a compensation handler no association pairs',
      saga('BookCar', `${CAR}${handler('CancelCar')}`),
      'CancelCar',
      'the compensation handler has no boundary event',
      [
        'note: Operaton never runs it',
        "help: attach it with 'on <step>: compensation { ... }'",
      ],
    ],
    [
      'a compensation handler whose association sits in a block inside the block of its step, which pairs nothing',
      saga(
        'Booking',
        booking('', handles('UndoCar', 'CancelCar')) +
          `<bpmn:task id="Outer" />${undo('UndoCar', 'Outer')}${handler('CancelCar')}`,
      ),
      'CancelCar',
      'the compensation handler has no boundary event',
      [
        'note: Operaton never runs it',
        "help: attach it with 'on <step>: compensation { ... }'",
      ],
    ],
    [
      'a compensation boundary with two handlers',
      saga(
        'BookCar',
        `${CAR}${undo('UndoCar', 'BookCar')}${handler('CancelCar')}${handler('RefundCar')}`,
        handles('UndoCar', 'CancelCar') + handles('UndoCar', 'RefundCar'),
      ),
      'UndoCar',
      "the compensation boundary has two handlers, 'CancelCar' and 'RefundCar'",
      ['note: Operaton runs only the last one'],
    ],
    [
      'one handler for two boundaries',
      saga(
        'BookCar',
        `${CAR}${undo('UndoCar', 'BookCar')}<bpmn:task id="BookHotel" />` +
          `${undo('UndoHotel', 'BookHotel')}${handler('CancelCar')}`,
        handles('UndoCar', 'CancelCar') + handles('UndoHotel', 'CancelCar'),
      ),
      'CancelCar',
      "the handler undoes two steps, 'BookCar' and 'BookHotel'",
      ['help: give each step its own undo step'],
    ],
    [
      'a handler in another block than its step',
      saga(
        'Booking',
        booking(handler('CancelCar')) + undo('UndoBooking', 'Booking'),
        handles('UndoBooking', 'CancelCar'),
      ),
      'CancelCar',
      "the handler sits in another block than its step 'Booking'",
      ['note: an undo step sits beside the step it undoes'],
    ],
    [
      "an association outside the repeated step's block",
      saga(
        'Booking',
        booking(
          `${undo('UndoCar', 'BookCar')}${handler('CancelCar')}`,
          '',
          REPEATED_CAR,
        ),
        handles('UndoCar', 'CancelCar'),
      ),
      'UndoCar',
      "its association sits outside the block of the repeated step 'BookCar'",
      ['note: Operaton then runs the handler outside the repetition'],
    ],
    [
      'a compensation boundary with an outgoing flow',
      saga(
        'BookCar',
        `${CAR}${undo('UndoCar', 'BookCar')}<bpmn:endEvent id="Gone" />` +
          '<bpmn:sequenceFlow id="F3" sourceRef="UndoCar" targetRef="Gone" />',
      ),
      'UndoCar',
      "the compensation boundary has an outgoing flow, 'F3'",
      ['note: a compensation boundary only starts its handler'],
    ],
    [
      'an association to a step that is no compensation handler',
      saga(
        'BookCar',
        `${CAR}${undo('UndoCar', 'BookCar')}<bpmn:task id="Plain" />`,
        handles('UndoCar', 'Plain'),
      ),
      'UndoCar',
      "its association targets 'Plain', which lacks 'isForCompensation=\"true\"'",
      [
        'note: Operaton refuses to deploy it ("compensation boundary catch must be connected to element with isForCompensation=true")',
      ],
    ],
    [
      'a flow into a compensation handler',
      saga(
        'BookCar',
        `${CAR}${undo('UndoCar', 'BookCar')}${handler('CancelCar')}` +
          '<bpmn:sequenceFlow id="F3" sourceRef="BookCar" targetRef="CancelCar" />',
        handles('UndoCar', 'CancelCar'),
      ),
      'CancelCar',
      "the flow 'F3' enters the compensation handler",
      ['note: Operaton refuses a flow into or out of a compensation handler'],
    ],
    [
      'a boundary event on a compensation handler',
      operatonDefs`${MESSAGE_ROOT}  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />${CAR}${undo('UndoCar', 'BookCar')}${handler('CancelCar')}
    <bpmn:boundaryEvent id="OnCancel" attachedToRef="CancelCar"><bpmn:messageEventDefinition messageRef="M" /></bpmn:boundaryEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="BookCar" />
    <bpmn:sequenceFlow id="F2" sourceRef="BookCar" targetRef="E" />
    ${handles('UndoCar', 'CancelCar')}
  </bpmn:process>`,
      'OnCancel',
      "a boundary event attaches to the compensation handler 'CancelCar'",
      [
        'note: Operaton cannot attach a boundary event to a compensation handler',
      ],
    ],
    [
      'a paired boundary on a sub-process holding its own undo block',
      saga(
        'Booking',
        booking(
          '<bpmn:subProcess id="UndoBooking" triggeredByEvent="true">' +
            `<bpmn:startEvent id="US">${COMPENSATE}</bpmn:startEvent>` +
            '<bpmn:endEvent id="UE" />' +
            '<bpmn:sequenceFlow id="UF" sourceRef="US" targetRef="UE" />' +
            '</bpmn:subProcess>',
        ) +
          undo('UndoBookingStep', 'Booking') +
          handler('CancelBooking'),
        handles('UndoBookingStep', 'CancelBooking'),
      ),
      'UndoBookingStep',
      "'Booking' has two undo blocks",
      ['note: Operaton allows one undo block per step'],
    ],
    [
      'isForCompensation on an event sub-process with a message start',
      operatonDefs`${MESSAGE_ROOT}  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
    <bpmn:subProcess id="OnCancel" triggeredByEvent="true" isForCompensation="true">
      <bpmn:startEvent id="OS"><bpmn:messageEventDefinition messageRef="M" /></bpmn:startEvent>
      <bpmn:endEvent id="OE" />
      <bpmn:sequenceFlow id="OF" sourceRef="OS" targetRef="OE" />
    </bpmn:subProcess>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />
  </bpmn:process>`,
      'OnCancel',
      '\'isForCompensation="true"\' marks an event handler without a compensation start',
      ['note: the script gives that mark only to an undo block'],
    ],
    [
      'a throw whose activityRef names no activity',
      oneNodeDoc('intermediateThrowEvent', {
        id: 'Undo',
        children: '<bpmn:compensateEventDefinition activityRef="Gone" />',
      }),
      'Undo',
      'its compensation target (\'activityRef="Gone"\') names no activity',
      [
        'note: Operaton refuses to deploy it ("Invalid attribute value for \'activityRef\'")',
      ],
    ],
    [
      'a throw whose target sits inside a sub-process beside it',
      operatonDoc`    <bpmn:startEvent id="S" />
    ${booking(`${undo('UndoCar', 'BookCar')}${handler('CancelCar')}`, handles('UndoCar', 'CancelCar'))}
    <bpmn:intermediateThrowEvent id="Undo"><bpmn:compensateEventDefinition activityRef="BookCar" /></bpmn:intermediateThrowEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Booking" />
    <bpmn:sequenceFlow id="F2" sourceRef="Booking" targetRef="Undo" />
    <bpmn:sequenceFlow id="F3" sourceRef="Undo" targetRef="E" />`,
      'Undo',
      "its compensation target 'BookCar' sits in another block",
      [
        "note: a compensation throw reaches the steps of its own block, and from an event handler also the block around it, so Operaton refuses to deploy it (\"Invalid attribute value for 'activityRef': no activity with id 'BookCar' in scope 'null'\")",
      ],
    ],
    [
      'a throw whose target is a gateway, which the script writes no step for',
      operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:parallelGateway id="Split" />
    <bpmn:task id="A" />
    <bpmn:task id="B" />
    <bpmn:parallelGateway id="Join" />
    <bpmn:intermediateThrowEvent id="Undo"><bpmn:compensateEventDefinition activityRef="Split" /></bpmn:intermediateThrowEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Split" />
    <bpmn:sequenceFlow id="F2" sourceRef="Split" targetRef="A" />
    <bpmn:sequenceFlow id="F3" sourceRef="Split" targetRef="B" />
    <bpmn:sequenceFlow id="F4" sourceRef="A" targetRef="Join" />
    <bpmn:sequenceFlow id="F5" sourceRef="B" targetRef="Join" />
    <bpmn:sequenceFlow id="F6" sourceRef="Join" targetRef="Undo" />
    <bpmn:sequenceFlow id="F7" sourceRef="Undo" targetRef="E" />`,
      'Undo',
      "its compensation target 'Split' is no step the script can refer to",
      ['note: the script writes no statement under that name'],
    ],
    [
      'a throw whose target is the undo step of a repeated step',
      operatonDoc`    <bpmn:startEvent id="S" />
    ${REPEATED_CAR}${undo('UndoCar', 'BookCar')}${handler('CancelCar')}
    <bpmn:intermediateThrowEvent id="Undo"><bpmn:compensateEventDefinition activityRef="CancelCar" /></bpmn:intermediateThrowEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="BookCar" />
    <bpmn:sequenceFlow id="F2" sourceRef="BookCar" targetRef="Undo" />
    <bpmn:sequenceFlow id="F3" sourceRef="Undo" targetRef="E" />
    ${handles('UndoCar', 'CancelCar')}`,
      'Undo',
      "its compensation target 'CancelCar' is the undo step of the repeated step 'BookCar'",
      [
        "note: Operaton parses it inside the repetition, so Operaton refuses to deploy it (\"Invalid attribute value for 'activityRef': no activity with id 'CancelCar' in scope 'null'\")",
      ],
    ],
    [
      'an end throw whose target is a repeated undo step written before it',
      operatonDoc`    <bpmn:startEvent id="S" />
    ${CAR}${undo('UndoCar', 'BookCar')}${handler('CancelCar', 'task', '', '<bpmn:multiInstanceLoopCharacteristics><bpmn:loopCardinality>2</bpmn:loopCardinality></bpmn:multiInstanceLoopCharacteristics>')}
    <bpmn:endEvent id="Undo"><bpmn:compensateEventDefinition activityRef="CancelCar" /></bpmn:endEvent>
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="BookCar" />
    <bpmn:sequenceFlow id="F2" sourceRef="BookCar" targetRef="Undo" />
    ${handles('UndoCar', 'CancelCar')}`,
      'Undo',
      "its compensation target 'CancelCar' is a repeated undo step",
      [
        "note: Operaton parses a repeated undo step inside its own repetition, so Operaton refuses to deploy it (\"Invalid attribute value for 'activityRef': no activity with id 'CancelCar' in scope 'null'\")",
      ],
    ],
    [
      'a throw written before the repeated step it targets',
      operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:intermediateThrowEvent id="Undo"><bpmn:compensateEventDefinition activityRef="BookCar" /></bpmn:intermediateThrowEvent>
    ${REPEATED_CAR}
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Undo" />
    <bpmn:sequenceFlow id="F2" sourceRef="Undo" targetRef="BookCar" />
    <bpmn:sequenceFlow id="F3" sourceRef="BookCar" targetRef="E" />`,
      'Undo',
      "its compensation target 'BookCar' is a repeated step written after it",
      [
        "note: Operaton reads the throw first and then finds only the repetition of 'BookCar', so Operaton refuses to deploy it (\"Invalid attribute value for 'activityRef': no activity with id 'BookCar' in scope 'null'\")",
      ],
    ],
    [
      'an event sub-process written before the repeated step its throw targets',
      operatonDoc`    <bpmn:startEvent id="S" />
    ${errorHandler(
      '<bpmn:endEvent id="Undo"><bpmn:compensateEventDefinition activityRef="BookCar" /></bpmn:endEvent>',
    )}
    ${REPEATED_CAR}
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="BookCar" />
    <bpmn:sequenceFlow id="F2" sourceRef="BookCar" targetRef="E" />`,
      'Undo',
      "its compensation target 'BookCar' is a repeated step written after it",
      [
        "note: Operaton reads the throw first and then finds only the repetition of 'BookCar', so Operaton refuses to deploy it (\"Invalid attribute value for 'activityRef': no activity with id 'BookCar' in scope 'null'\")",
      ],
    ],
    [
      'an event handler throw whose target is unreachable',
      operatonDoc`    <bpmn:startEvent id="S" />
    ${errorHandler(
      '<bpmn:endEvent id="Undo"><bpmn:compensateEventDefinition activityRef="BookCar" /></bpmn:endEvent>',
    )}
    ${CAR}
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />
    <bpmn:sequenceFlow id="F2" sourceRef="BookCar" targetRef="E" />`,
      'Undo',
      "its compensation target 'BookCar' is unreachable",
      [
        'note: the script leaves out an unreachable step, so the throw would refer to a step it does not hold',
      ],
    ],
    [
      'two compensation boundaries on one step',
      saga(
        'BookCar',
        `${CAR}${undo('UndoCar', 'BookCar')}${undo('UndoCarAgain', 'BookCar')}${handler('CancelCar')}`,
        handles('UndoCar', 'CancelCar'),
      ),
      'UndoCarAgain',
      "'BookCar' has two compensation boundaries, 'UndoCar' and 'UndoCarAgain'",
      [
        'note: Operaton refuses to deploy it ("multiple boundary events with compensateEventDefinition not supported on same activity")',
      ],
    ],
  ])(
    'a shape without a faithful form is refused: %s',
    async (_title, xml, elementId, detail, notes) => {
      await expectEventRefusal(xml, elementId, detail, notes);
    },
  );

  const undoHandler = (startAttrs = '') =>
    `<bpmn:subProcess id="UndoBooking" triggeredByEvent="true">
        <bpmn:startEvent id="UndoStart" ${startAttrs}>
          <bpmn:compensateEventDefinition id="d" />
        </bpmn:startEvent>
        <bpmn:endEvent id="UndoEnd" />
        <bpmn:sequenceFlow id="Flow_UndoStart_UndoEnd" sourceRef="UndoStart" targetRef="UndoEnd" />
      </bpmn:subProcess>`;

  const HOSTED = [
    'note: a compensation handler must be hosted directly by the block whose completed work it undoes',
    'help: move it inside that block',
  ];

  it.each([
    [
      'isInterrupting="false" on a compensation handler start',
      saga('Booking', booking(undoHandler('isInterrupting="false"'))),
      'UndoBooking',
      'a compensation handler cannot be non-interrupting (\'isInterrupting="false"\')',
      ['note: BPMN requires a compensation trigger to interrupt its scope'],
    ],
    [
      'a compensation event sub-process hosted directly by the process',
      bpmnDoc`    <bpmn:startEvent id="S" />
    ${undoHandler()}
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />`,
      'UndoBooking',
      'a compensation handler is hosted by the process',
      HOSTED,
    ],
    [
      'a compensation event sub-process hosted by another event sub-process',
      bpmnDoc`    <bpmn:startEvent id="PStart" />
    <bpmn:subProcess id="OuterHandler" triggeredByEvent="true">
      <bpmn:startEvent id="OuterStart">
        <bpmn:errorEventDefinition id="od" />
      </bpmn:startEvent>
      ${undoHandler()}
      <bpmn:endEvent id="OuterEnd" />
      <bpmn:sequenceFlow id="Flow_OuterStart_OuterEnd" sourceRef="OuterStart" targetRef="OuterEnd" />
    </bpmn:subProcess>
    <bpmn:endEvent id="PEnd" />
    <bpmn:sequenceFlow id="F1" sourceRef="PStart" targetRef="PEnd" />`,
      'UndoBooking',
      'a compensation handler is hosted by another event subprocess',
      HOSTED,
    ],
  ] as const)(
    'a host-less undo block is refused: %s',
    async (_title, xml, elementId, detail, notes) => {
      await expectEventRefusal(xml, elementId, detail, notes);
    },
  );

  it('two compensation event sub-processes in one block are refused as Operaton refuses them', async () => {
    const second = undoHandler()
      .replaceAll('Undo', 'Again')
      .replace('id="d"', 'id="d2"');
    await expectEventRefusal(
      saga('Booking', booking(undoHandler() + second)),
      'AgainBooking',
      "'Booking' has two compensation event sub-processes, 'UndoBooking' and 'AgainBooking'",
      [
        'note: Operaton refuses to deploy it ("multiple event subprocesses with compensation start event are not supported on the same scope")',
      ],
    );
  });
});

describe('xmlToIr: boundary event import', () => {
  const boundaryXml = bpmnDefs`  <bpmn:error id="Error_Oops" errorCode="OOPS" />
  <bpmn:message id="Message_Ping" name="Ping" />
  <bpmn:signal id="Signal_Go" name="Go" />
  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="PStart" />
    <bpmn:userTask id="Review" />
    <bpmn:subProcess id="Booking">
      <bpmn:startEvent id="BStart" />
      <bpmn:endEvent id="BEnd" />
      <bpmn:sequenceFlow id="SF_Booking" sourceRef="BStart" targetRef="BEnd" />
    </bpmn:subProcess>
    <bpmn:endEvent id="PEnd" />
    <bpmn:boundaryEvent id="Boundary_Review_error" attachedToRef="Review">
      <bpmn:errorEventDefinition id="ErrDef" errorRef="Error_Oops" />
    </bpmn:boundaryEvent>
    <bpmn:boundaryEvent id="Boundary_Review_message" attachedToRef="Review" cancelActivity="false">
      <bpmn:messageEventDefinition id="MsgDef" messageRef="Message_Ping" />
    </bpmn:boundaryEvent>
    <bpmn:boundaryEvent id="Boundary_Review_signal" attachedToRef="Review">
      <bpmn:signalEventDefinition id="SigDef" signalRef="Signal_Go" />
    </bpmn:boundaryEvent>
    <bpmn:boundaryEvent id="Boundary_Review_timer" attachedToRef="Review">
      <bpmn:timerEventDefinition id="TimerDef">
        <bpmn:timeDuration>PT2H</bpmn:timeDuration>
      </bpmn:timerEventDefinition>
    </bpmn:boundaryEvent>
    <bpmn:boundaryEvent id="Boundary_Review_condition" attachedToRef="Review">
      <bpmn:conditionalEventDefinition id="CondDef">
        <bpmn:condition>\${flag}</bpmn:condition>
      </bpmn:conditionalEventDefinition>
    </bpmn:boundaryEvent>
    <bpmn:boundaryEvent id="Boundary_Booking_escalation" attachedToRef="Booking">
      <bpmn:escalationEventDefinition id="EscDef" />
    </bpmn:boundaryEvent>
    <bpmn:sequenceFlow id="F1" sourceRef="PStart" targetRef="Review" />
    <bpmn:sequenceFlow id="F2" sourceRef="Review" targetRef="Booking" />
    <bpmn:sequenceFlow id="F3" sourceRef="Booking" targetRef="PEnd" />
  </bpmn:process>`;

  const EXPECTED_BOUNDARY_IR: BpmnProcess = minimalProcess(
    [
      { kind: 'startEvent', id: 'PStart' },
      { kind: 'userTask', id: 'Review' },
      {
        kind: 'subProcess',
        id: 'Booking',
        flowElements: [
          { kind: 'startEvent', id: 'BStart' },
          { kind: 'endEvent', id: 'BEnd' },
        ],
        sequenceFlows: [
          { id: 'SF_Booking', sourceRef: 'BStart', targetRef: 'BEnd' },
        ],
      },
      { kind: 'endEvent', id: 'PEnd' },
      boundaryEvent('Boundary_Review_error', 'Review', errorDef('OOPS')),
      boundaryEvent(
        'Boundary_Review_message',
        'Review',
        messageDef('Ping'),
        false,
      ),
      boundaryEvent('Boundary_Review_signal', 'Review', signalDef('Go')),
      boundaryEvent(
        'Boundary_Review_timer',
        'Review',
        timerDef('duration', 'PT2H'),
      ),
      boundaryEvent(
        'Boundary_Review_condition',
        'Review',
        conditionDef('${flag}'),
      ),
      boundaryEvent('Boundary_Booking_escalation', 'Booking', {
        kind: 'escalation',
      }),
    ],
    [
      { id: 'F1', sourceRef: 'PStart', targetRef: 'Review' },
      { id: 'F2', sourceRef: 'Review', targetRef: 'Booking' },
      { id: 'F3', sourceRef: 'Booking', targetRef: 'PEnd' },
    ],
  );

  it('imports all six boundary triggers with the right attachedToRef, cancelActivity, and an escalation boundary on a sub-process host, with zero warnings', async () => {
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(boundaryXml);
    expect(ir).toEqual({
      ...EXPECTED_BOUNDARY_IR,
      historyTimeToLive: HISTORY_TIME_TO_LIVE,
      errorDecls: [{ name: 'OOPS', code: 'OOPS' }],
    });
    expect(warnings).toEqual([]);
  });

  const TIMER_1H = `<bpmn:timerEventDefinition id="TimerDef">
        <bpmn:timeDuration>PT1H</bpmn:timeDuration>
      </bpmn:timerEventDefinition>`;

  const reviewBoundaryDoc = (
    boundary: string,
    extraFlows = '',
    doc = bpmnDoc,
  ): string =>
    doc`    <bpmn:startEvent id="PStart" />
    <bpmn:userTask id="Review" />
    ${boundary}
    <bpmn:endEvent id="PEnd" />
${extraFlows}    <bpmn:sequenceFlow id="F1" sourceRef="PStart" targetRef="Review" />
    <bpmn:sequenceFlow id="F2" sourceRef="Review" targetRef="PEnd" />`;

  describe('refusals', () => {
    it.each([
      [
        'a missing attachedToRef',
        reviewBoundaryDoc(`<bpmn:boundaryEvent id="Orphan">
      ${TIMER_1H}
    </bpmn:boundaryEvent>`),
        'Orphan',
        "a boundary event has no 'attachedToRef'",
        'BPMN requires every boundary event to attach to an activity in its own container',
      ],
      [
        'an incoming sequence flow',
        reviewBoundaryDoc(
          `<bpmn:boundaryEvent id="Boundary_Review_timer" attachedToRef="Review">
      <bpmn:incoming>F0</bpmn:incoming>
      ${TIMER_1H}
    </bpmn:boundaryEvent>`,
          '    <bpmn:sequenceFlow id="F0" sourceRef="PStart" targetRef="Boundary_Review_timer" />\n',
        ),
        'Boundary_Review_timer',
        'a boundary event carries an incoming sequence flow',
        'it is triggered by its own event, not by an incoming flow',
      ],
      [
        'cancelActivity="false" on an error boundary',
        reviewBoundaryDoc(`<bpmn:boundaryEvent id="Boundary_Review_error" attachedToRef="Review" cancelActivity="false">
      <bpmn:errorEventDefinition id="ErrDef" />
    </bpmn:boundaryEvent>`),
        'Boundary_Review_error',
        'an error boundary event cannot be non-interrupting (\'cancelActivity="false"\')',
        'BPMN gives an error boundary no non-interrupting form',
      ],
      [
        'an attachedToRef naming a gateway in the same container',
        bpmnDoc`    <bpmn:startEvent id="PStart" />
    <bpmn:exclusiveGateway id="Choose" />
    <bpmn:boundaryEvent id="Boundary_Choose_timer" attachedToRef="Choose">
      ${TIMER_1H}
    </bpmn:boundaryEvent>
    <bpmn:endEvent id="PEnd" />
    <bpmn:sequenceFlow id="F1" sourceRef="PStart" targetRef="Choose" />
    <bpmn:sequenceFlow id="F2" sourceRef="Choose" targetRef="PEnd" />`,
        'Boundary_Choose_timer',
        `'attachedToRef="Choose"' does not name a plain task, user task, service task, send task, business rule task, receive task, script task, subprocess, attempt block, or call activity that is itself a flow element of this same container`,
        'a boundary event can only attach to an activity alongside it',
      ],
      [
        // Moddle fills `incoming` from optional children alone; Operaton reads the flow's targetRef.
        'a sequence flow targeting a boundary event with no bpmn:incoming child',
        reviewBoundaryDoc(
          `<bpmn:boundaryEvent id="Boundary_Review_timer" attachedToRef="Review">
      ${TIMER_1H}
    </bpmn:boundaryEvent>`,
          '    <bpmn:sequenceFlow id="F0" sourceRef="PStart" targetRef="Boundary_Review_timer" />\n',
        ),
        'Boundary_Review_timer',
        'a boundary event carries an incoming sequence flow',
        'it is triggered by its own event, not by an incoming flow',
      ],
    ] as const)(
      '%s refuses with UnsupportedEventFeatureError naming the feature',
      async (_title, xml, elementId, detail, note) => {
        await expectEventRefusal(xml, elementId, detail, [`note: ${note}`]);
      },
    );
  });
});

describe('xmlToIr: intermediate catch event import', () => {
  const signalRootDoc = (attrs: string, definitions: string) =>
    rootedDoc(
      '  <bpmn:signal id="Signal_Ping" name="Ping" />\n',
      `    <bpmn:intermediateCatchEvent id="Wait" ${attrs}>
${definitions}
    </bpmn:intermediateCatchEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Wait" />
    <bpmn:sequenceFlow id="F2" sourceRef="Wait" targetRef="E" />`,
    );
  const ONE_TRIGGER =
    "note: only a single 'message', 'timer', 'signal', 'condition', or 'link' trigger can be awaited";

  it.each([
    [
      'an error trigger',
      oneNodeDoc('intermediateCatchEvent', {
        id: 'Wait',
        children: '<bpmn:errorEventDefinition id="d" />',
        doc: bpmnDoc,
      }),
      "an await cannot carry a 'bpmn:ErrorEventDefinition'",
      [
        "note: only 'message', 'timer', 'signal', 'condition', or 'link' triggers can be awaited inline",
        "help: catch an error or an escalation with an event handler and raise it with 'throw' or 'emit', undo steps with an undo block, and write a cancel on the end that gives up an attempt block",
      ],
    ],
    [
      'two event definitions on one catch',
      signalRootDoc(
        '',
        `      <bpmn:timerEventDefinition id="d1">
        <bpmn:timeDuration>PT1H</bpmn:timeDuration>
      </bpmn:timerEventDefinition>
      <bpmn:signalEventDefinition id="d2" signalRef="Signal_Ping" />`,
      ),
      'an await carries 2 event definitions',
      [ONE_TRIGGER],
    ],
    [
      'parallelMultiple="true"',
      signalRootDoc(
        'parallelMultiple="true"',
        '      <bpmn:signalEventDefinition id="d" signalRef="Signal_Ping" />',
      ),
      'an await with \'parallelMultiple="true"\' waits for several triggers together',
      [ONE_TRIGGER],
    ],
    [
      'a "none" catch with zero event definitions',
      oneNodeDoc('intermediateCatchEvent', { id: 'Wait', doc: bpmnDoc }),
      'an await has no event definition',
      [
        'note: a "none" intermediate catch waits for nothing BPMNscript can represent',
      ],
    ],
  ] as const)(
    '%s refuses with UnsupportedEventFeatureError naming the form',
    async (_title, xml, detail, notes) => {
      await expectEventRefusal(xml, 'Wait', detail, notes);
    },
  );
});

describe('xmlToIr: link events', () => {
  const LINK_DEF = '<bpmn:linkEventDefinition name="Retry" />';
  const link: EventDefinition = { kind: 'link', linkName: 'Retry' };

  interface PairOptions {
    throwAttrs?: string;
    throwChildren?: string;
    throwDef?: string;
    catchAttrs?: string;
    extraFlows?: string;
    defs?: XmlTag;
  }

  const pairDoc = ({
    throwAttrs = 'name="Retry"',
    throwChildren = '',
    throwDef = LINK_DEF,
    catchAttrs = 'name="Retry"',
    extraFlows = '',
    defs = bpmnDefs,
  }: PairOptions = {}): string =>
    defs`  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
    <bpmn:userTask id="A" />
    <bpmn:intermediateThrowEvent id="ToRetry" ${throwAttrs}>${throwChildren}
      ${throwDef}
    </bpmn:intermediateThrowEvent>
    <bpmn:intermediateCatchEvent id="AtRetry" ${catchAttrs}>
      ${LINK_DEF}
    </bpmn:intermediateCatchEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="A" />
    <bpmn:sequenceFlow id="F2" sourceRef="A" targetRef="ToRetry" />
    <bpmn:sequenceFlow id="F3" sourceRef="AtRetry" targetRef="E" />
${extraFlows}  </bpmn:process>`;

  it('engine settings and listeners on a link throw are reported one each and reach the IR on the catch alone', async () => {
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(
      pairDoc({
        throwAttrs:
          'name="Retry" operaton:asyncBefore="true" operaton:jobPriority="5"',
        throwChildren: extensionElements(
          `        <operaton:failedJobRetryTimeCycle>R3/PT5M</operaton:failedJobRetryTimeCycle>
        <operaton:executionListener event="end" class="com.example.L" />
        <operaton:properties>
          <operaton:property name="k" value="v" />
        </operaton:properties>
        <operaton:inputOutput>
          <operaton:inputParameter name="x">1</operaton:inputParameter>
        </operaton:inputOutput>`,
        ),
        catchAttrs: 'name="Retry" operaton:asyncBefore="true"',
        defs: operatonDefs,
      }),
    );
    expect([byId(ir, 'ToRetry'), byId(ir, 'AtRetry')]).toEqual([
      { kind: 'intermediateThrowEvent', id: 'ToRetry', eventDefinition: link },
      {
        kind: 'intermediateCatchEvent',
        id: 'AtRetry',
        eventDefinition: link,
        asyncBefore: true,
      },
    ]);
    const dropped = (what: string, does: string): ImportWarning => ({
      elementId: 'ToRetry',
      category: 'extensionAttribute',
      message:
        `${what} on 'ToRetry' was not imported\n` +
        `note: Operaton creates no activity for a link throw, so it never ${does} one`,
    });
    expect(warnings).toEqual([
      dropped("setting 'asyncBefore'", 'reads a setting on'),
      dropped("setting 'jobPriority'", 'reads a setting on'),
      dropped("setting 'retryCycle'", 'reads a setting on'),
      dropped("execution listener 'end'", 'runs a listener on'),
      dropped("'operaton:properties' block", 'reads a property list on'),
      dropped("'operaton:inputOutput' block", 'reads a mapping on'),
    ]);
  });

  const FLOW_HELP =
    "help: take the flow 'F4' off, and lead it from or to a step instead";

  it.each([
    [
      'a link definition with no name, on the throw',
      pairDoc({ throwDef: '<bpmn:linkEventDefinition />' }),
      'ToRetry',
      'a link definition carries no name',
      [
        'note: the name is what a link throw and its catch match on, so one without it has nothing to match',
        'help: give the link definition a name, and the same name to the throw and the catch it joins',
      ],
    ],
    [
      'a flow that leaves the link throw',
      pairDoc({
        extraFlows:
          '    <bpmn:sequenceFlow id="F4" sourceRef="ToRetry" targetRef="E" />\n',
      }),
      'ToRetry',
      "the flow 'F4' leaves the link throw 'ToRetry'",
      [
        'note: a link throw ends its path, and the token continues at the catch of the same name rather than along a flow',
        FLOW_HELP,
      ],
    ],
    [
      'a flow that enters the link catch',
      pairDoc({
        extraFlows:
          '    <bpmn:sequenceFlow id="F4" sourceRef="A" targetRef="AtRetry" />\n',
      }),
      'AtRetry',
      "the flow 'F4' enters the link catch 'AtRetry'",
      [
        'note: a link catch is entered by the throw of the same name rather than along a flow',
        FLOW_HELP,
      ],
    ],
  ] as const)('%s refuses', async (_title, xml, elementId, detail, notes) => {
    await expectEventRefusal(xml, elementId, detail, notes);
  });
});

describe('xmlToIr: a label on an event the surface gives no label to', () => {
  it.each([
    [
      'an emit',
      'its own',
      'Emit',
      'Undo the booking',
      oneNodeDoc('intermediateThrowEvent', {
        id: 'Emit',
        attrs: 'name="Undo the booking"',
        children: '<bpmn:compensateEventDefinition id="d" />',
        doc: bpmnDoc,
      }),
    ],
    [
      'an emit',
      'its id in words',
      'UndoBooking',
      'Undo Booking',
      oneNodeDoc('intermediateThrowEvent', {
        id: 'UndoBooking',
        attrs: 'name="Undo Booking"',
        children: '<bpmn:compensateEventDefinition id="d" />',
        doc: bpmnDoc,
      }),
    ],
  ] as const)(
    'on %s the label, %s, is dropped, and that is the only thing reported',
    async (surface, _which, id, label, xml) => {
      const {
        processes: [ir],
        warnings,
      } = await xmlToIr(xml);
      expect(byId(ir, id)).not.toHaveProperty('name');
      expect(warnings).toEqual([
        {
          elementId: id,
          category: 'label',
          message:
            `label '${label}' on '${id}' was not imported\n` +
            `note: ${surface} has no label in BPMNscript`,
        },
      ]);
    },
  );
});

describe('xmlToIr: flat engine settings on a user task', () => {
  const importUserTask = (attrs: string, children = '') =>
    importOnly(oneNodeDoc('userTask', { attrs, children }), 'userTask');

  it('carries every setting written on the task verbatim, warning about none', async () => {
    const { node, warnings } = await importUserTask(
      'operaton:asyncBefore="true" operaton:asyncAfter="true" ' +
        'operaton:exclusive="false" operaton:jobPriority="50" ' +
        'operaton:candidateGroups="managers,ops" ' +
        'operaton:candidateUsers="alice,bob" ' +
        'operaton:dueDate="2026-08-01T09:00:00" ' +
        'operaton:followUpDate="${followUp}" ' +
        'operaton:priority="7"',
      // Form data and retry cycle share one extensionElements wrapper.
      extensionElements(`        <operaton:formData>
          <operaton:formField id="amount" type="long" label="Amount" />
        </operaton:formData>
        <operaton:failedJobRetryTimeCycle>R3/PT10M</operaton:failedJobRetryTimeCycle>`),
    );
    expect(node).toEqual({
      kind: 'userTask',
      id: 'T',
      asyncBefore: true,
      asyncAfter: true,
      exclusive: false,
      jobPriority: '50',
      candidateGroups: 'managers,ops',
      candidateUsers: 'alice,bob',
      dueDate: '2026-08-01T09:00:00',
      followUpDate: '${followUp}',
      priority: '7',
      formFields: [{ id: 'amount', type: 'number', label: 'Amount' }],
      retryCycle: 'R3/PT10M',
    });
    expect(warnings).toEqual([]);

    const expression = await importUserTask('operaton:jobPriority="${high}"');
    expect(expression.node.jobPriority).toBe('${high}');
    expect(expression.warnings).toEqual([]);
  });
});
describe('xmlToIr: BPMN-native assignment and the quantity attributes', () => {
  const role = (
    tag: string,
    id: string,
    expression?: string,
    attrs = '',
  ): string =>
    `      <bpmn:${tag} id="${id}" ${attrs}>${
      expression === undefined
        ? ''
        : `
        <bpmn:resourceAssignmentExpression>
          <bpmn:formalExpression>${expression}</bpmn:formalExpression>
        </bpmn:resourceAssignmentExpression>`
    }
      </bpmn:${tag}>`;
  const importReview = (attrs: string, children: string) =>
    importOnly(
      oneNodeDoc('userTask', { id: 'Review', attrs, children }),
      'userTask',
    );
  const reported = (warnings: ImportWarning[]) =>
    warnings.map((w) => [w.category, w.elementId, w.message]);

  it.each([
    [
      'a humanPerformer beside operaton:assignee',
      'operaton:assignee="bob"',
      role('humanPerformer', 'Lead', 'demo'),
      "its 'bpmn:humanPerformer' element 'Lead' names an assignee ('demo') beside 'operaton:assignee=\"bob\"'",
      'note: Operaton refuses to deploy it as a duplicate assignee declaration',
    ],
    [
      'two humanPerformers',
      '',
      role('humanPerformer', 'Lead', 'demo') +
        role('humanPerformer', 'Backup', 'mary'),
      "it carries 2 'bpmn:humanPerformer' elements",
      'note: Operaton refuses to deploy more than one',
    ],
  ])('%s is refused', async (_title, attrs, children, detail, note) => {
    const err = await expectRefusal<UnsupportedAssignmentError>(
      xmlToIr(oneNodeDoc('userTask', { id: 'Review', attrs, children })),
      UnsupportedAssignmentError,
      detail,
    );
    expect([err.elementId, err.message]).toEqual([
      'Review',
      [`assignment on 'Review' cannot be imported: ${detail}`, note].join('\n'),
    ]);
  });

  it.each([
    [
      'a comma inside an expression does not split',
      "user(${a}), group(x), ${groupOf(b, 'c')}",
      {
        candidateUsers: '${a}',
        candidateGroups: "x,${groupOf(b, 'c')}",
      },
      `'candidateUsers: "\${a}"' and 'candidateGroups: "x,\${groupOf(b, 'c')}"'`,
      "'operaton:candidateUsers' and 'operaton:candidateGroups'",
    ],
    [
      'a bare $ opens an expression no } closes, so the comma after it does not split either',
      'group(x), a$b, c',
      { candidateGroups: 'x,a$b, c' },
      `'candidateGroups: "x,a$b, c"'`,
      "'operaton:candidateGroups'",
    ],
    [
      'a trailing comma draws no empty candidate',
      'user(alice), user(bob),',
      { candidateUsers: 'alice,bob' },
      `'candidateUsers: "alice,bob"'`,
      "'operaton:candidateUsers'",
    ],
  ])(
    'splits a potentialOwner as parseCommaSeparatedList does: %s',
    async (_title, expression, imported, settings, attributes) => {
      const { node, warnings } = await importReview(
        '',
        role('potentialOwner', 'Team', expression),
      );
      expect(node).toEqual({ kind: 'userTask', id: 'Review', ...imported });
      expect(reported(warnings)).toEqual([
        [
          'rewritten',
          'Review',
          `'bpmn:potentialOwner' element 'Team' on 'Review' imports as ${settings}\n` +
            'note: Operaton reads its formal expression that way, and BPMNscript ' +
            `writes it back as ${attributes}, which the engine reads the same`,
        ],
      ]);
    },
  );

  it('drops a role without a formal expression, any other resource role, and what a read role carries beside its expression, and leaves the generic drop on every other activity', async () => {
    const xml = operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:userTask id="Review">
${role('humanPerformer', 'Lead', 'demo', 'resourceRef="Res_1"')}
${role('potentialOwner', 'Empty')}
${role('performer', 'Actor', 'ops')}
      <bpmn:potentialOwner id="XsiSpelled">
        <bpmn:resourceAssignmentExpression>
          <bpmn:expression xsi:type="bpmn:tFormalExpression" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">demo</bpmn:expression>
        </bpmn:resourceAssignmentExpression>
      </bpmn:potentialOwner>
    </bpmn:userTask>
    <bpmn:serviceTask id="Svc" operaton:class="com.example.Svc">
${role('potentialOwner', 'Owner_1', 'managers')}
    </bpmn:serviceTask>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Review" />
    <bpmn:sequenceFlow id="F2" sourceRef="Review" targetRef="Svc" />
    <bpmn:sequenceFlow id="F3" sourceRef="Svc" targetRef="E" />`;
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(xml);
    expect(byId(ir, 'Review')).toEqual({
      kind: 'userTask',
      id: 'Review',
      assignee: 'demo',
    });
    expect(reported(warnings)).toEqual([
      [
        'rewritten',
        'Review',
        "'bpmn:humanPerformer' element 'Lead' on 'Review' imports as 'assignee: \"demo\"'\nnote: Operaton reads its formal expression that way, and BPMNscript writes it back as 'operaton:assignee', which the engine reads the same",
      ],
      [
        'unmappedConstruct',
        'Review',
        "'resourceRef' on the 'bpmn:humanPerformer' element 'Lead' on 'Review' was not imported\nnote: Operaton reads the role's formal expression alone",
      ],
      [
        'unmappedConstruct',
        'Review',
        "'bpmn:potentialOwner' element 'Empty' on 'Review' was not imported\nnote: it carries no formal expression, and Operaton reads nothing else off it",
      ],
      [
        'unmappedConstruct',
        'Review',
        "'bpmn:performer' element 'Actor' on 'Review' was not imported\nnote: Operaton reads a 'bpmn:humanPerformer' and a 'bpmn:potentialOwner' by tag and no other resource role",
      ],
      [
        'unmappedConstruct',
        'Review',
        "'bpmn:potentialOwner' element 'XsiSpelled' on 'Review' was not imported\nnote: it carries no formal expression, and Operaton reads nothing else off it",
      ],
      [
        'unmappedConstruct',
        'Svc',
        "'bpmn:potentialOwner' element 'Owner_1' on 'Svc' was not imported\nnote: BPMNscript imports the executable flow and the engine settings on its steps, and nothing declared or drawn beside it",
      ],
    ]);
  });

  it('a potential owner carrying resourceParameterBindings imports the expression and warns about the rest', async () => {
    const { node, warnings } = await importReview(
      '',
      `      <bpmn:potentialOwner id="PO_Bindings">
        <bpmn:resourceAssignmentExpression>
          <bpmn:formalExpression>user(alice)</bpmn:formalExpression>
        </bpmn:resourceAssignmentExpression>
        <bpmn:resourceParameterBinding />
      </bpmn:potentialOwner>`,
    );
    expect(node).toEqual({
      kind: 'userTask',
      id: 'Review',
      candidateUsers: 'alice',
    });
    expect(reported(warnings)).toEqual([
      [
        'rewritten',
        'Review',
        "'bpmn:potentialOwner' element 'PO_Bindings' on 'Review' imports as 'candidateUsers: \"alice\"'\n" +
          "note: Operaton reads its formal expression that way, and BPMNscript writes it back as 'operaton:candidateUsers', which the engine reads the same",
      ],
      [
        'unmappedConstruct',
        'Review',
        "'resourceParameterBindings' on the 'bpmn:potentialOwner' element 'PO_Bindings' on 'Review' was not imported\n" +
          "note: Operaton reads the role's formal expression alone",
      ],
    ]);
  });

  it('warns for a startQuantity or completionQuantity away from 1, which BpmnParse never reads', async () => {
    const xml = operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:userTask id="Review" startQuantity="3" />
    <bpmn:subProcess id="Sub" startQuantity="1">
      <bpmn:startEvent id="SubS" />
      <bpmn:serviceTask id="Svc" operaton:class="com.example.Svc" completionQuantity="2" />
      <bpmn:endEvent id="SubE" />
      <bpmn:sequenceFlow id="SubF1" sourceRef="SubS" targetRef="Svc" />
      <bpmn:sequenceFlow id="SubF2" sourceRef="Svc" targetRef="SubE" />
    </bpmn:subProcess>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Review" />
    <bpmn:sequenceFlow id="F2" sourceRef="Review" targetRef="Sub" />
    <bpmn:sequenceFlow id="F3" sourceRef="Sub" targetRef="E" />`;
    const { warnings } = await xmlToIr(xml);
    expect(reported(warnings)).toEqual([
      [
        'unmappedConstruct',
        'Review',
        "attribute 'startQuantity' on 'Review' was not imported\nnote: Operaton never reads it, so the step runs as if it read 1, as the original document does",
      ],
      [
        'unmappedConstruct',
        'Svc',
        "attribute 'completionQuantity' on 'Svc' was not imported\nnote: Operaton never reads it, so the step runs as if it read 1, as the original document does",
      ],
    ]);
  });
});

describe('xmlToIr: flat engine settings on every carrying node kind', () => {
  const everyKindXml = operatonDefs`  <bpmn:escalation id="Escalation_Up" escalationCode="UP" />
  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE} operaton:versionTag="1.4">
    <bpmn:startEvent id="Start" operaton:asyncBefore="true" />
    <bpmn:userTask id="Review" operaton:asyncBefore="true" />
    <bpmn:serviceTask id="Charge" operaton:expression="\${charge.run(execution)}"
                      operaton:asyncBefore="true" operaton:resultVariable="receipt" />
    <bpmn:scriptTask id="Calc" scriptFormat="javascript"
                     operaton:asyncBefore="true" operaton:resultVariable="total">
      <bpmn:script>1 + 1</bpmn:script>
    </bpmn:scriptTask>
    <bpmn:subProcess id="Booking" operaton:asyncBefore="true">
      <bpmn:startEvent id="BStart" />
      <bpmn:endEvent id="BEnd" />
      <bpmn:sequenceFlow id="SF_Booking" sourceRef="BStart" targetRef="BEnd" />
    </bpmn:subProcess>
    <bpmn:callActivity id="Sub" calledElement="other" operaton:asyncBefore="true" />
    <bpmn:intermediateThrowEvent id="Emit" operaton:asyncBefore="true">
      <bpmn:escalationEventDefinition escalationRef="Escalation_Up" />
    </bpmn:intermediateThrowEvent>
    <bpmn:intermediateCatchEvent id="Wait" operaton:asyncBefore="true">
      <bpmn:timerEventDefinition>
        <bpmn:timeDuration>PT1H</bpmn:timeDuration>
      </bpmn:timerEventDefinition>
    </bpmn:intermediateCatchEvent>
    <bpmn:endEvent id="End" operaton:asyncBefore="true" />
    <bpmn:boundaryEvent id="Boundary" attachedToRef="Review" operaton:asyncBefore="true">
      <bpmn:timerEventDefinition>
        <bpmn:timeDuration>PT2H</bpmn:timeDuration>
      </bpmn:timerEventDefinition>
    </bpmn:boundaryEvent>
    <bpmn:sequenceFlow id="F1" sourceRef="Start" targetRef="Review" />
    <bpmn:sequenceFlow id="F2" sourceRef="Review" targetRef="Charge" />
    <bpmn:sequenceFlow id="F3" sourceRef="Charge" targetRef="Calc" />
    <bpmn:sequenceFlow id="F4" sourceRef="Calc" targetRef="Booking" />
    <bpmn:sequenceFlow id="F5" sourceRef="Booking" targetRef="Sub" />
    <bpmn:sequenceFlow id="F6" sourceRef="Sub" targetRef="Emit" />
    <bpmn:sequenceFlow id="F7" sourceRef="Emit" targetRef="Wait" />
    <bpmn:sequenceFlow id="F8" sourceRef="Wait" targetRef="End" />
  </bpmn:process>`;

  it('every kind carries its own asyncBefore, alongside the process versionTag and the two resultVariables', async () => {
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(everyKindXml);
    const asyncById = Object.fromEntries(
      ir.flowElements.map((fe) => [
        fe.id,
        isGateway(fe) ? undefined : fe.asyncBefore,
      ]),
    );
    expect(asyncById).toEqual({
      Start: true,
      Review: true,
      Charge: true,
      Calc: true,
      Booking: true,
      Sub: true,
      Emit: true,
      Wait: true,
      End: true,
      Boundary: true,
    });
    expect(warnings).toEqual([]);

    const service = byId(ir, 'Charge');
    const script = byId(ir, 'Calc');
    expect(service.kind === 'serviceTask' && service.resultVariable).toBe(
      'receipt',
    );
    expect(script.kind === 'scriptTask' && script.resultVariable).toBe('total');
    expect(ir.versionTag).toBe('1.4');
  });

  const RESPELLED_RESULT_VARIABLE = {
    elementId: 'T',
    category: 'rewritten',
    message:
      "'operaton:resultVariableName=\"out\"' on 'T' imports as 'resultVariable: \"out\"'\n" +
      "note: Operaton reads the two spellings as one, and BPMNscript writes it back as 'operaton:resultVariable', which the engine reads the same",
  };

  it.each([
    {
      title: 'a script task',
      tag: 'scriptTask',
      attrs: 'scriptFormat="groovy" operaton:resultVariableName="out"',
      children: '<bpmn:script>1</bpmn:script>',
      kind: 'scriptTask' as const,
      resultVariable: 'out',
      warnings: [RESPELLED_RESULT_VARIABLE],
    },
    {
      title:
        'both spellings written, which keeps resultVariable and reports the older one',
      tag: 'serviceTask',
      attrs:
        'operaton:expression="${svc.run()}" operaton:resultVariable="kept" ' +
        'operaton:resultVariableName="out"',
      children: '',
      kind: 'serviceTask' as const,
      resultVariable: 'kept',
      warnings: [
        {
          elementId: 'T',
          category: 'extensionAttribute',
          message:
            "setting 'resultVariableName' on 'T' was not imported\n" +
            "note: it has no effect alongside 'operaton:resultVariable'",
        },
      ],
    },
  ])(
    'the older resultVariableName spelling imports as resultVariable on $title',
    async ({ tag, attrs, children, kind, resultVariable, warnings }) => {
      const imported = await importOnly(
        oneNodeDoc(tag, { attrs, children }),
        kind,
      );
      expect(imported.node.resultVariable).toBe(resultVariable);
      expect(imported.warnings).toEqual(warnings);
    },
  );
});

describe("xmlToIr: a timer job's lock is read where BpmnParse.parseTimer reads it", () => {
  const boundaryTimerDoc = (tagAttrs: string, defAttrs: string): string =>
    operatonDefs`  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
    <bpmn:userTask id="Host" />
    <bpmn:endEvent id="E" />
    <bpmn:boundaryEvent id="B" attachedToRef="Host" ${tagAttrs}>
      <bpmn:timerEventDefinition ${defAttrs}>
        <bpmn:timeDuration>PT1H</bpmn:timeDuration>
      </bpmn:timerEventDefinition>
    </bpmn:boundaryEvent>
    <bpmn:endEvent id="Escaped" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Host" />
    <bpmn:sequenceFlow id="F2" sourceRef="Host" targetRef="E" />
    <bpmn:sequenceFlow id="F3" sourceRef="B" targetRef="Escaped" />
  </bpmn:process>`;

  const handlerTimerDoc = (
    tagAttrs: string,
    defAttrs: string,
    subAttrs = '',
  ): string =>
    operatonDefs`  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
    <bpmn:subProcess id="Handler" triggeredByEvent="true" ${subAttrs}>
      <bpmn:startEvent id="HStart" ${tagAttrs}>
        <bpmn:timerEventDefinition ${defAttrs}><bpmn:timeCycle>R/PT1H</bpmn:timeCycle></bpmn:timerEventDefinition>
      </bpmn:startEvent>
      <bpmn:endEvent id="HEnd" />
      <bpmn:sequenceFlow id="SF1" sourceRef="HStart" targetRef="HEnd" />
    </bpmn:subProcess>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />
  </bpmn:process>`;

  const continuationCopy = (engineReads: boolean): ImportWarning =>
    warning(
      'Handler',
      "setting 'jobPriority' on 'Handler' was not imported\nnote: the 'on timer' head's 'jobPriority' configures the timer job its start event creates, while the event sub-process's own copy, which only its async continuation job takes, has no spelling in the script",
      'extensionAttribute',
      engineReads,
    );

  const bothJobs = (engineReads: boolean): ImportWarning =>
    warning(
      'B',
      "'operaton:exclusive=\"true\"' on the event 'B' was dropped\nnote: it governs the async job, and BPMNscript keeps one value for both jobs, the timer job's false",
      'extensionAttribute',
      engineReads,
    );

  it.each<
    [string, string, { tag?: string; def?: string; sub?: string }, unknown]
  >([
    [
      'the definition alone on a boundary',
      'B',
      { def: 'operaton:exclusive="false"' },
      { exclusive: false, warnings: [] },
    ],
    [
      'the tag true beside the definition false takes the definition and says which job each governs, a drop Operaton reads when the event is async',
      'B',
      {
        tag: 'operaton:exclusive="true" operaton:asyncBefore="true"',
        def: 'operaton:exclusive="false"',
      },
      { asyncBefore: true, exclusive: false, warnings: [bothJobs(true)] },
    ],
    [
      'the same disagreement on an event with no async continuation is an inert drop',
      'B',
      { tag: 'operaton:exclusive="true"', def: 'operaton:exclusive="false"' },
      { exclusive: false, warnings: [bothJobs(false)] },
    ],
    [
      "a timer job key on the event sub-process itself is dropped under one warning, since the head's copy is the start's",
      'Handler',
      { sub: 'operaton:asyncBefore="true" operaton:jobPriority="7"' },
      {
        asyncBefore: true,
        jobPriority: undefined,
        warnings: [continuationCopy(true)],
      },
    ],
    [
      'a timer job key on an event sub-process with no async continuation is an inert drop',
      'Handler',
      { sub: 'operaton:jobPriority="7"' },
      { jobPriority: undefined, warnings: [continuationCopy(false)] },
    ],
  ])('%s', async (_title, id, { tag = '', def = '', sub = '' }, expected) => {
    const xml =
      id === 'B' ? boundaryTimerDoc(tag, def) : handlerTimerDoc(tag, def, sub);
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(xml);
    const node =
      id === 'Handler'
        ? subProcess(ir, id)
        : id === 'B'
          ? byId(ir, id)
          : byId(subProcess(ir, 'Handler'), id);
    const { asyncBefore, exclusive, jobPriority } = node;
    expect({ asyncBefore, exclusive, jobPriority, warnings }).toEqual(expected);
  });
});

const TIMER_CATCH = `<bpmn:intermediateCatchEvent id="C">
      <bpmn:timerEventDefinition>
        <bpmn:timeDuration>P1D</bpmn:timeDuration>
      </bpmn:timerEventDefinition>
    </bpmn:intermediateCatchEvent>`;

const gatewayDoc = (tag: string, attrs: string, children = ''): string =>
  operatonDoc`    <bpmn:${tag} id="G" ${attrs}>${children}</bpmn:${tag}>
    <bpmn:startEvent id="S" />
    ${TIMER_CATCH}
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="G" />
    <bpmn:sequenceFlow id="F2" sourceRef="G" targetRef="C" />
    <bpmn:sequenceFlow id="F3" sourceRef="C" targetRef="E" />`;

describe('xmlToIr: the job settings on a gateway', () => {
  it('a split written with the older async spelling carries asyncBefore and names the respelling', async () => {
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(gatewayDoc('exclusiveGateway', 'operaton:async="true"'));
    expect(byId(ir, 'G')).toEqual({
      kind: 'exclusiveGateway',
      id: 'G',
      asyncBefore: true,
    });
    expect(warnings.map((w) => [w.elementId, w.category, w.message])).toEqual([
      ['G', 'rewritten', asyncRespellingMessage("'G'")],
    ]);
  });
});

const serviceTaskWith = (children: string): string =>
  oneNodeDoc('serviceTask', {
    id: 'Svc',
    attrs: 'operaton:class="com.example.Svc"',
    children: extensionElements(children),
  });

const importServiceTask = (children: string) =>
  importById(serviceTaskWith(children), 'Svc', 'serviceTask');

const userTaskWith = (children: string): string =>
  oneNodeDoc('userTask', {
    id: 'Review',
    children: extensionElements(children),
  });

const importUserTaskWith = (children: string) =>
  importById(userTaskWith(children), 'Review', 'userTask');

const ioBlock = (params: string): string =>
  `        <operaton:inputOutput>\n${params}\n        </operaton:inputOutput>`;

describe('xmlToIr: input/output parameters', () => {
  it('every activity kind and every event Operaton maps reads its own io block', async () => {
    const xml = operatonDefs`  <bpmn:signal id="Sig" name="sig" />
  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="Start" />
    <bpmn:userTask id="Review">${IO()}</bpmn:userTask>
    <bpmn:scriptTask id="Calc" scriptFormat="javascript">${IO()}
      <bpmn:script>1</bpmn:script>
    </bpmn:scriptTask>
    <bpmn:subProcess id="Booking">${IO()}
      <bpmn:startEvent id="BStart" />
      <bpmn:endEvent id="BEnd" />
      <bpmn:sequenceFlow id="SF_B" sourceRef="BStart" targetRef="BEnd" />
    </bpmn:subProcess>
    <bpmn:callActivity id="Sub" calledElement="other">${IO()}</bpmn:callActivity>
    <bpmn:intermediateThrowEvent id="Throw">${IO()}
      <bpmn:signalEventDefinition signalRef="Sig" />
    </bpmn:intermediateThrowEvent>
    <bpmn:intermediateCatchEvent id="Wait">${IO()}
      <bpmn:timerEventDefinition><bpmn:timeDuration>PT1H</bpmn:timeDuration></bpmn:timerEventDefinition>
    </bpmn:intermediateCatchEvent>
    <bpmn:endEvent id="End">${IO()}</bpmn:endEvent>
    <bpmn:sequenceFlow id="F1" sourceRef="Start" targetRef="Review" />
    <bpmn:sequenceFlow id="F2" sourceRef="Review" targetRef="Calc" />
    <bpmn:sequenceFlow id="F3" sourceRef="Calc" targetRef="Booking" />
    <bpmn:sequenceFlow id="F4" sourceRef="Booking" targetRef="Sub" />
    <bpmn:sequenceFlow id="F5" sourceRef="Sub" targetRef="Throw" />
    <bpmn:sequenceFlow id="F6" sourceRef="Throw" targetRef="Wait" />
    <bpmn:sequenceFlow id="F7" sourceRef="Wait" targetRef="End" />
  </bpmn:process>`;

    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(xml);
    const carried = ir.flowElements
      .filter(
        (fe) => 'inputParameters' in fe && fe.inputParameters !== undefined,
      )
      .map((fe) => fe.id);
    expect(carried).toEqual([
      'Review',
      'Calc',
      'Booking',
      'Sub',
      'Throw',
      'Wait',
      'End',
    ]);
    expect(warnings).toEqual([]);
  });

  const svcWarning = (message: string): ImportWarning => ({
    elementId: 'Svc',
    category: 'extensionAttribute',
    message,
  });
  const valueAttr = (attr: string): ImportWarning =>
    svcWarning(
      `'${attr}' on an 'operaton:value' in an 'operaton:list' in an 'operaton:inputParameter' named 'x' in an 'operaton:inputOutput' on 'Svc' was not imported\n` +
        "note: BPMNscript reads no such setting on an 'operaton:value', so the rebuilt document carries none",
    );

  it.each([
    {
      title: 'a parameter with an empty body imports as empty text',
      children: ioBlock('          <operaton:inputParameter name="nothing" />'),
      params: [ioParam('nothing', textValue(''))],
      warnings: [],
    },
    {
      title:
        'a parameter carrying body text beside one nested child keeps the child and warns on the text',
      children: ioBlock(
        `          <operaton:inputParameter name="x">text<operaton:list><operaton:value>a</operaton:value></operaton:list></operaton:inputParameter>`,
      ),
      params: [ioParam('x', listValue([textValue('a')]))],
      warnings: [
        svcWarning(
          "body text of 'operaton:inputParameter' 'x' was not imported\n" +
            "note: it carries a nested 'operaton:List' value beside it, and Operaton reads the nested value and never the text, so the rebuilt document carries the nested value alone",
        ),
      ],
    },
    {
      title:
        'an operaton:value carrying a modeler id and name reports each, naming the path down to it',
      children: ioBlock(`          <operaton:inputParameter name="x">
            <operaton:list>
              <operaton:value id="Item_1" name="First">z</operaton:value>
            </operaton:list>
          </operaton:inputParameter>`),
      params: [ioParam('x', listValue([textValue('z')]))],
      warnings: [valueAttr('id'), valueAttr('name')],
    },
    {
      title:
        'a foreign attribute on the operaton:inputOutput block itself reports',
      children: `        <operaton:inputOutput xmlns:foo="http://foo.example" foo:bar="1">
          <operaton:inputParameter name="x">v</operaton:inputParameter>
        </operaton:inputOutput>`,
      params: [ioParam('x', textValue('v'))],
      warnings: [
        svcWarning(
          "'foo:bar' on an 'operaton:inputOutput' on 'Svc' was not imported\n" +
            "note: BPMNscript reads no such setting on an 'operaton:inputOutput', so the rebuilt document carries none",
        ),
      ],
    },
  ])('$title', async ({ children, params, warnings: expected }) => {
    const { node: task, warnings } = await importServiceTask(children);
    expect(task.inputParameters).toEqual(params);
    expect(warnings).toEqual(expected);
  });

  const IO = (
    params = '<operaton:inputParameter name="amount">1</operaton:inputParameter>',
  ): string =>
    extensionElements(`        <operaton:inputOutput>
          ${params}
        </operaton:inputOutput>`);

  const ioRefusal = (tag: string, suffix = ''): [string, string[]] => [
    `an 'operaton:inputOutput' mapping on a 'bpmn:${tag}'`,
    [
      `note: Operaton fails the deployment on it ("operaton:inputOutput mapping unsupported for element type '${tag}'${suffix}")`,
    ],
  ];

  const TRIGGERED = " with attribute 'triggeredByEvent = true'";

  it.each([
    [
      "the process's own start",
      operatonDoc`    <bpmn:startEvent id="S">${IO()}</bpmn:startEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />`,
      'S',
      ioRefusal('startEvent'),
    ],
    [
      "an event handler's start",
      handlerDoc(`<bpmn:errorEventDefinition />${IO()}`, {
        defs: operatonDefs,
      }),
      'HStart',
      ioRefusal('startEvent'),
    ],
    [
      'a boundary event',
      operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:userTask id="Review" />
    <bpmn:boundaryEvent id="B" attachedToRef="Review">${IO()}
      <bpmn:timerEventDefinition><bpmn:timeDuration>PT1H</bpmn:timeDuration></bpmn:timerEventDefinition>
    </bpmn:boundaryEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Review" />
    <bpmn:sequenceFlow id="F2" sourceRef="Review" targetRef="E" />
    <bpmn:sequenceFlow id="F3" sourceRef="B" targetRef="E" />`,
      'B',
      ioRefusal('boundaryEvent'),
    ],
    [
      'a parallelGateway',
      gatewayDoc('parallelGateway', '', IO()),
      'G',
      ioRefusal('parallelGateway'),
    ],
    [
      'an event sub-process',
      handlerDoc('<bpmn:errorEventDefinition />', {
        defs: operatonDefs,
        body: `${IO()}      <bpmn:endEvent id="HEnd" />
      <bpmn:sequenceFlow id="SF1" sourceRef="HStart" targetRef="HEnd" />
`,
      }),
      'Handler',
      ioRefusal('subProcess', TRIGGERED),
    ],
    [
      'an output parameter on an end event',
      operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:endEvent id="E">${IO('<operaton:outputParameter name="out">1</operaton:outputParameter>')}</bpmn:endEvent>
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />`,
      'E',
      [
        "an 'operaton:outputParameter' on a 'bpmn:endEvent'",
        [
          'note: Operaton fails the deployment on it ("operaton:outputParameter not allowed for element type \'endEvent\'")',
        ],
      ],
    ],
  ] as const)(
    'an io mapping on %s refuses, quoting the parser that fails the deployment',
    async (_title, xml, elementId, [detail, notes]) => {
      await expectExtensionRefusal(xml, elementId, detail, notes);
    },
  );
});

describe('xmlToIr: execution listeners', () => {
  it('a gateway carries its start and end listeners like an activity, and the process carries its own', async () => {
    const listener = (event: string, body = ''): string =>
      extensionElements(
        body === ''
          ? `        <operaton:executionListener event="${event}" class="com.example.L" />`
          : `        <operaton:executionListener event="${event}" class="com.example.L">${body}</operaton:executionListener>`,
      );
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(
      operatonDefs`  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>${listener('start')}
    <bpmn:startEvent id="S" />
    <bpmn:parallelGateway id="Fork">${listener('start')}</bpmn:parallelGateway>
    <bpmn:exclusiveGateway id="G">${listener('end', '<operaton:field name="level" stringValue="high" />')}</bpmn:exclusiveGateway>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Fork" />
    <bpmn:sequenceFlow id="F2" sourceRef="Fork" targetRef="G" />
    <bpmn:sequenceFlow id="F3" sourceRef="G" targetRef="E" />
  </bpmn:process>`,
    );
    expect([ir.executionListeners, byId(ir, 'Fork'), byId(ir, 'G')]).toEqual([
      [{ event: 'start', binding: classBinding('com.example.L') }],
      {
        kind: 'parallelGateway',
        id: 'Fork',
        executionListeners: [
          { event: 'start', binding: classBinding('com.example.L') },
        ],
      },
      {
        kind: 'exclusiveGateway',
        id: 'G',
        executionListeners: [
          {
            event: 'end',
            binding: {
              ...classBinding('com.example.L'),
              fields: [{ name: 'level', value: 'high' }],
            },
          },
        ],
      },
    ]);
    expect(warnings).toEqual([]);
  });

  it.each([
    {
      case: 'an empty expression carries as written, since ExpressionExecutionListener evaluates it rather than refusing it',
      children: `        <operaton:executionListener event="start" expression="" />`,
      listeners: [{ event: 'start', binding: exprBinding('') }],
      warnings: [
        {
          elementId: 'Svc',
          category: 'carriedAsWritten',
          message:
            "an 'operaton:executionListener' on 'Svc' has 'expression=\"\"'\n" +
            'note: Operaton evaluates the empty text rather than refusing it, and the rebuilt document carries it',
        },
      ],
    },
    {
      case: 'a second attribute binding is shadowed by the one BpmnParse.parseExecutionListener resolves first',
      children: `        <operaton:executionListener event="start" class="com.example.A" expression="\${e}" />`,
      listeners: [{ event: 'start', binding: classBinding('com.example.A') }],
      warnings: [
        {
          elementId: 'Svc',
          category: 'extensionAttribute',
          message:
            "setting 'expression' on an 'operaton:executionListener' on 'Svc' was not imported\n" +
            "note: it has no effect alongside 'class'",
        },
      ],
    },
  ] as const)('$case', async ({ children, listeners, warnings: expected }) => {
    const { node: task, warnings } = await importServiceTask(children);
    expect(task.executionListeners).toEqual(listeners);
    expect(warnings).toEqual(expected);
  });
});

describe('xmlToIr: flow take listeners', () => {
  const flowDoc = (listeners: string, doc: XmlTag = operatonDoc): string =>
    doc`    <bpmn:startEvent id="S" />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F" sourceRef="S" targetRef="E">${extensionElements(listeners)}</bpmn:sequenceFlow>`;
  const REWRITTEN: ImportWarning = {
    elementId: 'F',
    category: 'rewritten',
    message:
      "listener on flow 'F' is written back with the event 'take'\n" +
      "note: Operaton runs a flow's listener when the flow is taken, whatever its event says",
  };

  it.each([
    [
      'a take listener imports as written',
      flowDoc(
        '        <operaton:executionListener event="take" class="a.T" />',
      ),
      [classBinding('a.T')],
      [],
    ],
    [
      'a listener without an event is written back as a take listener',
      flowDoc('        <operaton:executionListener class="a.T" />'),
      [classBinding('a.T')],
      [REWRITTEN],
    ],
    [
      'a start listener on a flow is written back as a take listener',
      flowDoc(
        '        <operaton:executionListener event="start" class="a.T" />',
      ),
      [classBinding('a.T')],
      [REWRITTEN],
    ],
    [
      'listeners keep document order, and one warning covers every rewritten event on the flow',
      flowDoc(`        <operaton:executionListener event="end" class="a.First" />
        <operaton:executionListener event="take" expression="\${audit.took()}" />
        <operaton:executionListener delegateExpression="\${last}" />`),
      [
        classBinding('a.First'),
        exprBinding('${audit.took()}'),
        delegateBinding('${last}'),
      ],
      [REWRITTEN],
    ],
    [
      'the camunda spelling imports like the operaton one',
      flowDoc(
        '        <camunda:executionListener event="take" class="a.T" />',
        camundaDoc,
      ),
      [classBinding('a.T')],
      [CAMUNDA_ALIAS_WARNING],
    ],
    [
      'a class listener carries its injected field',
      flowDoc(`        <operaton:executionListener event="take" class="a.T">
          <operaton:field name="level" stringValue="high" />
        </operaton:executionListener>`),
      [{ ...classBinding('a.T'), fields: [{ name: 'level', value: 'high' }] }],
      [],
    ],
    [
      'a script listener carries its script',
      flowDoc(`        <operaton:executionListener event="take">
          <operaton:script scriptFormat="groovy">x = 1</operaton:script>
        </operaton:executionListener>`),
      [{ kind: 'script', format: 'groovy', code: 'x = 1' }],
      [],
    ],
  ] as const)('%s', async (_title, xml, takeListeners, expected) => {
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(xml);
    expect(ir.sequenceFlows).toEqual([
      { id: 'F', sourceRef: 'S', targetRef: 'E', takeListeners },
    ]);
    expect(warnings).toEqual(expected);
  });

  it('a flow listener the activity reader refuses is refused the same way', async () => {
    await expectExtensionRefusal(
      flowDoc('        <operaton:executionListener event="take" />'),
      'F',
      "an 'operaton:executionListener' carries no binding",
      [
        "note: it runs one of 'class', 'expression', 'delegateExpression', or an 'operaton:script' child",
      ],
    );
  });
});

describe('xmlToIr: user task property declarations', () => {
  const taskWith = (properties: string, doc: XmlTag = operatonDoc): string =>
    oneNodeDoc('userTask', { children: properties, doc });
  const declarationsOf = async (xml: string) => {
    const { processes, warnings } = await xmlToIr(xml);
    const task = processes[0].flowElements.find((fe) => fe.kind === 'userTask');
    return {
      warnings,
      declarations:
        task?.kind === 'userTask' ? task.variableDeclarations : undefined,
    };
  };
  const unreadType = (type: string, name: string): ImportWarning => ({
    elementId: 'T',
    category: 'rewritten',
    message:
      `the type '${type}' of property '${name}' on 'T' is written back as 'any'\n` +
      'note: Operaton stores the type and never reads it',
  });

  it.each([
    [
      'a property with an id and a name keeps both',
      '<bpmn:property id="Property_1" name="amount" />',
      [{ name: 'amount', type: 'string', id: 'Property_1' }],
      [],
    ],
    [
      'a property with only an id is named by it and keeps it as its id',
      '<bpmn:property id="orderAddress" operaton:srcExpr="${order.address}" operaton:dst="address" />',
      [
        {
          name: 'orderAddress',
          type: 'string',
          id: 'orderAddress',
          srcExpr: '${order.address}',
          dst: 'address',
        },
      ],
      [],
    ],
    [
      'a property with only a name carries no id',
      '<bpmn:property name="n" />',
      [{ name: 'n', type: 'string' }],
      [],
    ],
    [
      'every engine setting is carried as written, an empty one included',
      '<bpmn:property id="Prop" name="n" operaton:type="number" operaton:src="a" operaton:srcExpr="${b}" operaton:dst="c" operaton:dstExpr="${d}" operaton:link="" operaton:linkExpr="${f}" />',
      [
        {
          name: 'n',
          type: 'number',
          id: 'Prop',
          src: 'a',
          srcExpr: '${b}',
          dst: 'c',
          dstExpr: '${d}',
          link: '',
          linkExpr: '${f}',
        },
      ],
      [],
    ],
    [
      'a name that is a keyword or holds a space is carried as written',
      '<bpmn:property name="end" /><bpmn:property name="a b" />',
      [
        { name: 'end', type: 'string' },
        { name: 'a b', type: 'string' },
      ],
      [],
    ],
    [
      'the type string and a missing type are one type',
      '<bpmn:property name="a" operaton:type="string" /><bpmn:property name="b" />',
      [
        { name: 'a', type: 'string' },
        { name: 'b', type: 'string' },
      ],
      [],
    ],
    [
      'a type outside the script types is written back as any with a warning',
      '<bpmn:property name="a" operaton:type="long" /><bpmn:property name="b" operaton:type="boolean" />',
      [
        { name: 'a', type: 'any' },
        { name: 'b', type: 'boolean' },
      ],
      [unreadType('long', 'a')],
    ],
    [
      'properties keep document order, as the modeler writes one per data input',
      '<bpmn:property id="Property_2" name="__targetRef_placeholder" /><bpmn:property id="Property_1" name="__targetRef_placeholder" />',
      [
        { name: '__targetRef_placeholder', type: 'string', id: 'Property_2' },
        { name: '__targetRef_placeholder', type: 'string', id: 'Property_1' },
      ],
      [],
    ],
  ] as const)('%s', async (_title, children, declarations, warnings) => {
    expect(await declarationsOf(taskWith(children))).toEqual({
      declarations,
      warnings,
    });
  });

  it('the camunda spelling of the settings imports like the operaton one', async () => {
    expect(
      await declarationsOf(
        taskWith(
          '<bpmn:property name="n" camunda:type="number" camunda:src="x" camunda:link="x" camunda:dst="y" />',
          camundaDoc,
        ),
      ),
    ).toEqual({
      declarations: [
        { name: 'n', type: 'number', src: 'x', link: 'x', dst: 'y' },
      ],
      warnings: [CAMUNDA_ALIAS_WARNING],
    });
  });

  it.each([
    ['src', 'operaton:src="a"'],
    ['srcExpr', 'operaton:srcExpr="${a}" operaton:dstExpr="${b}"'],
    ['link', 'operaton:link="a"'],
    ['linkExpr', 'operaton:linkExpr="${a}"'],
  ])(
    "a property whose '%s' gives a starting value with no dst to write it to is refused, a dstExpr not standing in",
    async (_key, attrs) => {
      const refusal = await xmlToIr(
        taskWith(`<bpmn:property name="n" ${attrs} />`),
      ).catch((error: unknown) => error);
      expect(refusal).toBeInstanceOf(ElementFailsEveryRunError);
      expect([
        (refusal as ElementFailsEveryRunError).shape,
        (refusal as Error).message,
      ]).toEqual([
        'task-property-without-dst',
        `the model deploys, but property 'n' on 'T' fails every time it runs\n` +
          "note: the engine writes the starting value under the name in 'dst' alone, so the task fails each time it starts",
      ]);
    },
  );

  it('a property whose link has no src to copy is refused, a link beside a src and a linkExpr alone not', async () => {
    const refusal = await xmlToIr(
      taskWith('<bpmn:property name="n" operaton:link="a" operaton:dst="d" />'),
    ).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(ElementFailsEveryRunError);
    expect([
      (refusal as ElementFailsEveryRunError).shape,
      (refusal as Error).message,
    ]).toEqual([
      'task-property-link-without-src',
      "the model deploys, but property 'n' on 'T' fails every time it runs\n" +
        "note: 'link' copies the variable named in 'src', so without it the task fails each time it starts",
    ]);
    expect(
      (
        await declarationsOf(
          taskWith(
            '<bpmn:property name="a" operaton:link="x" operaton:src="x" operaton:dst="d" /><bpmn:property name="b" operaton:linkExpr="${x}" operaton:dst="d" />',
          ),
        )
      ).declarations?.map((d) => d.name),
    ).toEqual(['a', 'b']);
  });

  it('the parts of a property Operaton does not read are reported while the property is carried', async () => {
    const { declarations, warnings } = await declarationsOf(
      operatonDefs`  <bpmn:itemDefinition id="Item" />
  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
    <bpmn:userTask id="T">
      <bpmn:property id="Prop" name="n" itemSubjectRef="Item" foo="bar" operaton:other="x">
        <bpmn:documentation>d</bpmn:documentation>
        <bpmn:dataState id="DS" name="ready" />
      </bpmn:property>
    </bpmn:userTask>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />
    <bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="E" />
  </bpmn:process>`,
    );
    expect({ declarations, warnings }).toEqual({
      declarations: [{ name: 'n', type: 'string', id: 'Prop' }],
      warnings: [
        {
          elementId: 'Prop',
          category: 'unmappedConstruct',
          message:
            "attribute 'itemSubjectRef' on 'Prop' was not imported\n" +
            'note: Operaton never reads it, so the rebuilt document runs the same',
        },
        {
          elementId: 'Prop',
          category: 'documentation',
          message:
            "documentation on 'Prop' was not imported\n" +
            'note: a property has no documentation in BPMNscript',
        },
        {
          elementId: 'Prop',
          category: 'unmappedConstruct',
          message:
            "attribute 'foo' on 'Prop' was not imported\n" +
            'note: BPMN does not declare it, and BPMNscript imports the executable flow and the engine settings on its steps, and nothing declared or drawn beside it',
        },
        {
          elementId: 'Prop',
          category: 'unmappedConstruct',
          message:
            "'bpmn:dataState' element 'DS' on 'Prop' was not imported\n" +
            'note: BPMNscript imports the executable flow and the engine settings on its steps, and nothing declared or drawn beside it',
        },
        {
          elementId: 'Prop',
          category: 'extensionAttribute',
          message:
            "setting 'operaton:other' on 'Prop' was not imported\n" +
            "note: BPMNscript reads no such setting on a 'bpmn:property', so the rebuilt document carries none",
        },
        {
          elementId: 'Item',
          category: 'unmappedConstruct',
          message:
            "root 'bpmn:itemDefinition' element 'Item' was not imported\n" +
            'note: BPMNscript imports the executable flow and the engine settings on its steps, and nothing declared or drawn beside it',
        },
      ],
    });
  });

  it('a property on a task Operaton does not read it on is dropped with its warning', async () => {
    const { processes, warnings } = await xmlToIr(
      oneNodeDoc('serviceTask', {
        attrs: 'operaton:class="a.B"',
        children: '<bpmn:property id="pp" name="pp" />',
      }),
    );
    expect(byId(processes[0], 'T')).not.toHaveProperty('variableDeclarations');
    expect(warnings).toEqual([
      {
        elementId: 'T',
        category: 'unmappedConstruct',
        message:
          "'bpmn:property' element 'pp' on 'T' was not imported\n" +
          'note: BPMNscript imports the executable flow and the engine settings on its steps, and nothing declared or drawn beside it',
      },
    ]);
  });

  it.each([
    [
      'a name with a line break, which backticks cannot carry',
      '<bpmn:property id="Prop" name="my&#10;amount" />',
      "its 'bpmn:property' name names the variable 'my\\namount', which BPMNscript cannot write back unchanged",
    ],
  ])('%s is refused', async (_title, children, detail) => {
    const refusal = await xmlToIr(taskWith(children)).catch((e: unknown) => e);
    expect(refusal).toBeInstanceOf(UnsupportedVariableNameError);
    expect((refusal as UnsupportedVariableNameError).detail).toBe(detail);
  });

  it('a property name that is a keyword or holds a space prints in backticks that re-parse and validate', async () => {
    const { processes } = await xmlToIr(
      taskWith('<bpmn:property name="end" /><bpmn:property name="a b" />'),
    );
    const { source } = irToDsl(processes);
    expect(
      source.split('\n').filter((line) => line.trim().startsWith('var ')),
    ).toEqual(['    var `end`: string', '    var `a b`: string']);
    const { diagnostics } = await validate(source);
    expect(diagnostics.map((d) => d.message)).toEqual([]);
  });

  it('a property with neither a name nor an id is refused, since Operaton fails its deployment', async () => {
    await expectExtensionRefusal(
      taskWith('<bpmn:property operaton:type="number" />'),
      'T',
      "a 'bpmn:property' carries neither a 'name' nor an 'id'",
      ['note: Operaton refuses to deploy it'],
    );
  });
});

describe('xmlToIr: task listeners', () => {
  it.each([
    {
      case: 'the five non-timeout events import in emission order, each with its binding',
      children: `        <operaton:taskListener event="create" class="com.example.C" />
        <operaton:taskListener event="assignment" expression="\${bean.assign()}" />
        <operaton:taskListener event="complete" delegateExpression="\${bean}" />
        <operaton:taskListener event="update" class="com.example.U" />
        <operaton:taskListener event="delete" class="com.example.D" />`,
      listeners: [
        { event: 'create', binding: classBinding('com.example.C') },
        { event: 'assignment', binding: exprBinding('${bean.assign()}') },
        { event: 'complete', binding: delegateBinding('${bean}') },
        { event: 'update', binding: classBinding('com.example.U') },
        { event: 'delete', binding: classBinding('com.example.D') },
      ],
      warnings: [],
    },
    {
      case: 'a timeout listener carries its timer as a timer event definition',
      children: `        <operaton:taskListener event="timeout" class="com.example.T">
          <bpmn:timerEventDefinition>
            <bpmn:timeDuration>PT8H</bpmn:timeDuration>
          </bpmn:timerEventDefinition>
        </operaton:taskListener>`,
      listeners: [
        {
          event: 'timeout',
          binding: classBinding('com.example.T'),
          timer: timerDef('duration', 'PT8H'),
        },
      ],
      warnings: [],
    },
    {
      case: 'an empty expression on a task listener carries as written, since ExpressionTaskListener evaluates it rather than failing',
      children: `        <operaton:taskListener event="complete" expression="" />`,
      listeners: [{ event: 'complete', binding: exprBinding('') }],
      warnings: [
        {
          elementId: 'Review',
          category: 'carriedAsWritten',
          message:
            "an 'operaton:taskListener' on 'Review' has 'expression=\"\"'\n" +
            'note: Operaton evaluates the empty text rather than refusing it, and the rebuilt document carries it',
        },
      ],
    },
    {
      case: 'operaton:exclusive on a timeout timer imports the timer and reports the lock flag the surface cannot carry',
      children: `        <operaton:taskListener event="timeout" class="com.example.T">
          <bpmn:timerEventDefinition operaton:exclusive="false">
            <bpmn:timeDuration>PT1H</bpmn:timeDuration>
          </bpmn:timerEventDefinition>
        </operaton:taskListener>`,
      listeners: [
        {
          event: 'timeout',
          binding: classBinding('com.example.T'),
          timer: timerDef('duration', 'PT1H'),
        },
      ],
      warnings: [
        {
          elementId: 'Review',
          category: 'extensionAttribute',
          message:
            "'operaton:exclusive=\"false\"' on the timer of an 'operaton:taskListener' with 'event=\"timeout\"' on 'Review' was not imported\n" +
            'note: Operaton locks the timeout job by it, and BPMNscript has no setting for it there, so the rebuilt document runs without it',
          engineReads: true,
        },
      ],
    },
    {
      case: 'a timer under a non-timeout listener warns and drops, since parseTaskListener reads no event definition there',
      children: `        <operaton:taskListener event="create" class="com.example.C">
          <bpmn:timerEventDefinition>
            <bpmn:timeDuration>PT1H</bpmn:timeDuration>
          </bpmn:timerEventDefinition>
        </operaton:taskListener>`,
      listeners: [{ event: 'create', binding: classBinding('com.example.C') }],
      warnings: [
        {
          elementId: 'Review',
          category: 'extensionAttribute',
          message:
            "'bpmn:TimerEventDefinition' on an 'operaton:taskListener' with 'event=\"create\"' was not imported\n" +
            'note: Operaton reads no event definition off a listener that is not a timeout, so the rebuilt document carries none',
        },
      ],
    },
  ] as const)('$case', async ({ children, listeners, warnings: expected }) => {
    const { node: task, warnings } = await importUserTaskWith(children);
    expect(task.taskListeners).toEqual(listeners);
    expect(warnings).toEqual(expected);
  });
});

describe('xmlToIr: a thrown signal carries its async flag and payload in the forms of a call step', () => {
  const SIGNAL_ROOT = '  <bpmn:signal id="Sig" name="sig" />\n';
  const BODIES: Record<string, (event: string) => string> = {
    'intermediate throw': (
      definition,
    ) => `    <bpmn:intermediateThrowEvent id="Ev">${definition}</bpmn:intermediateThrowEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Ev" />
    <bpmn:sequenceFlow id="F2" sourceRef="Ev" targetRef="E" />`,
    end: (
      definition,
    ) => `    <bpmn:endEvent id="Ev">${definition}</bpmn:endEvent>
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Ev" />`,
  };
  const signalThrowDoc = (
    position: string,
    defAttrs: string,
    children: string,
  ): string =>
    rootedDoc(
      SIGNAL_ROOT,
      BODIES[position](
        `<bpmn:signalEventDefinition signalRef="Sig" ${defAttrs}>` +
          (children === '' ? '' : extensionElements(children)) +
          '</bpmn:signalEventDefinition>',
      ),
      operatonDefs,
    );

  const shapes: readonly [
    string,
    string,
    string,
    EventDefinition,
    ImportWarning[],
  ][] = [
    [
      'a source and a target map one variable',
      '',
      '<operaton:in source="a" target="b" />',
      {
        ...signalDef('sig'),
        inMappings: [{ kind: 'variable', source: 'a', target: 'b' }],
      },
      [],
    ],
    [
      'a source expression and a target map one value',
      '',
      '<operaton:in sourceExpression="${a + 1}" target="b" />',
      {
        ...signalDef('sig'),
        inMappings: [
          { kind: 'expression', sourceExpression: '${a + 1}', target: 'b' },
        ],
      },
      [],
    ],
    [
      'variables="all" passes every variable, and local narrows it to the local ones',
      '',
      '<operaton:in variables="all" /><operaton:in variables="all" local="true" />',
      {
        ...signalDef('sig'),
        inMappings: [{ kind: 'all' }, { kind: 'all', local: true }],
      },
      [],
    ],
    [
      'a business key is the payload key, and an empty one beside a mapping is no key',
      '',
      '<operaton:in businessKey="${bk}" /><operaton:in businessKey="" source="a" target="b" />',
      {
        ...signalDef('sig'),
        businessKey: '${bk}',
        inMappings: [{ kind: 'variable', source: 'a', target: 'b' }],
      },
      [],
    ],
    [
      'async="true" is asynchronous delivery',
      'operaton:async="true"',
      '',
      { ...signalDef('sig'), async: true },
      [],
    ],
    [
      'async="false" is the default delivery and leaves no flag',
      'operaton:async="false"',
      '',
      signalDef('sig'),
      [],
    ],
    [
      'an operaton:out reads nowhere, since the engine reads only the in direction of a signal',
      '',
      '<operaton:out source="a" target="b" />',
      signalDef('sig'),
      [
        unread(
          "'operaton:out' named 'a'",
          'Ev',
          "a 'bpmn:signalEventDefinition'",
        ),
      ],
    ],
  ];

  it.each(
    Object.keys(BODIES).flatMap((position) =>
      shapes.map(
        ([title, ...rest]) =>
          [`${title} (${position})`, position, ...rest] as const,
      ),
    ),
  )(
    '%s',
    async (_title, position, defAttrs, children, definition, expected) => {
      const { processes, warnings } = await xmlToIr(
        signalThrowDoc(position, defAttrs, children),
      );
      const event = byId(onlyProcess(processes), 'Ev');
      expect('eventDefinition' in event && event.eventDefinition).toEqual(
        definition,
      );
      expect(warnings).toEqual(expected);
    },
  );

  it.each([
    [
      'a variables value other than all',
      '<operaton:in variables="some" />',
      "an 'operaton:in' carries a variables value other than all ('variables=\"some\"')",
      [],
    ],
    [
      'an empty source',
      '<operaton:in source="" target="b" />',
      "an 'operaton:in' carries an empty source ('source=\"\"')",
      [
        'note: Operaton refuses to deploy it ("Empty attribute \'source\' when passing variables")',
      ],
    ],
  ])(
    'a payload mapping with %s is refused at the throw as the call step refuses it',
    async (_title, child, detail, notes) => {
      await expectEventRefusal(
        signalThrowDoc('end', '', child),
        'Ev',
        detail,
        notes,
      );
    },
  );
});

const field = (attrs: string, body = ''): string =>
  body === ''
    ? `        <operaton:field ${attrs} />`
    : `        <operaton:field ${attrs}>${body}</operaton:field>`;

const boundElsewhere = (binding: string): string =>
  'Operaton injects a field into a class, a delegate or a built-in mail or ' +
  `shell binding and into no other, and this one is bound by ${binding}`;

describe('xmlToIr: an injected field rides a class or a delegate binding', () => {
  const importBound = (tag: string, attrs: string, fields: string) =>
    importById(
      oneNodeDoc(tag, {
        id: 'Svc',
        attrs,
        children: extensionElements(fields),
      }),
      'Svc',
      'serviceTask',
    );

  const warned = (message: string): ImportWarning => ({
    elementId: 'Svc',
    category: 'extensionAttribute',
    message,
  });

  const rewrote = (message: string): ImportWarning => ({
    ...warned(message),
    category: 'rewritten',
  });

  const dropped = (reason: string, name = "'greeting'"): ImportWarning =>
    warned(`injected field ${name} on 'Svc' was not imported\nnote: ${reason}`);

  const respelled = (reason: string, name?: string): ImportWarning => ({
    ...dropped(reason, name),
    engineReads: true,
  });

  const CLASS = 'operaton:class="com.example.Svc"';
  const GREETING = field('name="greeting" stringValue="hello"');
  const SVC = classBinding('com.example.Svc');
  const INJECTED = [{ name: 'greeting', value: 'hello' }];
  const SVC_INJECTED: ServiceTaskBinding = {
    kind: 'class',
    className: 'com.example.Svc',
    fields: INJECTED,
  };
  const withFields = (...fields: FieldInjection[]): ServiceTaskBinding => ({
    ...SVC,
    fields,
  });
  const STRING_CHILD_REWRITTEN = rewrote(
    "injected field 'greeting' on 'Svc' is rewritten from an 'operaton:string' child to a 'stringValue' attribute\n" +
      'note: the engine injects the same text either way',
  );

  const cases: readonly [
    string,
    string,
    string,
    string,
    ServiceTaskBinding,
    ImportWarning[],
  ][] = [
    [
      'an operaton:string child carries, and warns that export writes it back as a stringValue attribute',
      'serviceTask',
      CLASS,
      field('name="greeting"', '<operaton:string>hello</operaton:string>'),
      SVC_INJECTED,
      [STRING_CHILD_REWRITTEN],
    ],
    [
      'a stringValue opening with an expression opener carries as literal text, which the engine injects unevaluated',
      'serviceTask',
      CLASS,
      field('name="greeting" stringValue="${who}"'),
      withFields({ name: 'greeting', value: '${who}', literal: true }),
      [],
    ],
    [
      'an operaton:string child opening with an opener after whitespace carries as literal text, and warns of the stringValue it is written back as',
      'serviceTask',
      CLASS,
      field('name="greeting"', '<operaton:string>  ${who}</operaton:string>'),
      withFields({ name: 'greeting', value: '  ${who}', literal: true }),
      [STRING_CHILD_REWRITTEN],
    ],
    [
      'an operaton:expression child of plain text carries as a stringValue, since the engine evaluates such text to itself',
      'serviceTask',
      CLASS,
      field(
        'name="greeting"',
        '<operaton:expression>hello\n          world</operaton:expression>',
      ),
      withFields({ name: 'greeting', value: 'hello\n          world' }),
      [
        rewrote(
          "injected field 'greeting' on 'Svc' is rewritten from an 'expression' attribute or child to a 'stringValue' attribute\n" +
            'note: its text holds no expression, so the delegate reads the same value',
        ),
      ],
    ],
    [
      'an expression attribute of plain text carries as a stringValue, read by the engine like the child',
      'serviceTask',
      CLASS,
      field('name="greeting" expression="hello"'),
      withFields({ name: 'greeting', value: 'hello' }),
      [
        rewrote(
          "injected field 'greeting' on 'Svc' is rewritten from an 'expression' attribute or child to a 'stringValue' attribute\n" +
            'note: its text holds no expression, so the delegate reads the same value',
        ),
      ],
    ],
    [
      'an operaton:expression child holding an expression after text carries as the expression, which the engine evaluates to one string',
      'serviceTask',
      CLASS,
      field(
        'name="greeting"',
        '<operaton:expression>Hello ${who}</operaton:expression>',
      ),
      withFields({ name: 'greeting', value: 'Hello ${who}' }),
      [],
    ],
    [
      'an operaton:expression child holding a backslash drops, because the engine reads the backslash as an escape',
      'serviceTask',
      CLASS,
      field(
        'name="greeting"',
        '<operaton:expression>a\\b</operaton:expression>',
      ),
      SVC,
      [
        respelled(
          "an 'expression' attribute or child holding 'a\\b' would be written " +
            "back as a 'stringValue' attribute, and the engine would inject " +
            'that text rather than evaluate it',
        ),
      ],
    ],
    [
      'a shell field of literal text opening with an opener carries, since the shell behaviour reads it as the fixed value it is',
      'serviceTask',
      'operaton:type="shell"',
      field('name="command" stringValue="${cmd}"'),
      builtinBinding('shell', [
        { name: 'command', value: '${cmd}', literal: true },
      ]),
      [],
    ],
    [
      'a shell field written as a plain-text operaton:expression child still drops, since the shell behaviour refuses every evaluated field',
      'serviceTask',
      'operaton:type="shell"',
      [
        field('name="command" stringValue="echo"'),
        field('name="wait"', '<operaton:expression>true</operaton:expression>'),
      ].join('\n'),
      builtinBinding('shell', [{ name: 'command', value: 'echo' }]),
      [
        respelled(
          "an 'expression' attribute or child holding 'true' would be written " +
            "back as a 'stringValue' attribute, and the engine would inject " +
            'that text rather than evaluate it',
          "'wait'",
        ),
      ],
    ],
    [
      'a pretty-printed operaton:expression child carries verbatim, since the engine evaluates the body it is handed untrimmed',
      'serviceTask',
      CLASS,
      field(
        'name="greeting"',
        '\n          <operaton:expression>\n            ${who}\n          </operaton:expression>\n        ',
      ),
      withFields({
        name: 'greeting',
        value: '\n            ${who}\n          ',
      }),
      [],
    ],
    [
      'a stringValue beside an operaton:expression child carries the stringValue Operaton reads, and reports the child it passes over',
      'serviceTask',
      CLASS,
      field(
        'name="greeting" stringValue="hello"',
        '<operaton:expression>${who}</operaton:expression>',
      ),
      SVC_INJECTED,
      [
        warned(
          "'expression' attribute or child of the injected field 'greeting' on 'Svc' was not imported\n" +
            "note: it has no effect alongside a 'stringValue' attribute",
        ),
      ],
    ],
    [
      'a field declaring no name drops, because a field is injected under the name it declares',
      'serviceTask',
      CLASS,
      field('stringValue="hello"'),
      SVC,
      [
        respelled(
          'a field is injected under the name it declares, and this one ' +
            'declares none',
          '(unnamed)',
        ),
      ],
    ],
    [
      'a decision binding receives no field list, so the field drops',
      'businessRuleTask',
      'operaton:decisionRef="riskRating" operaton:decisionRefBinding="latest"',
      GREETING,
      {
        kind: 'decision',
        decisionRef: 'riskRating',
        binding: { kind: 'latest' },
      },
      [dropped(boundElsewhere("an 'operaton:decisionRef'"))],
    ],
  ];

  it.each(cases)(
    '%s',
    async (_title, tag, attrs, fields, binding, expected) => {
      const { node, warnings } = await importBound(tag, attrs, fields);
      expect(node.binding).toEqual(binding);
      expect(warnings).toEqual(expected);
    },
  );

  it('a field on a step with no binding to inject into is reported whole', async () => {
    const { warnings } = await importUserTaskWith(GREETING);
    expect(warnings).toEqual([
      {
        elementId: 'Review',
        category: 'extensionAttribute',
        message:
          "injected field 'greeting' on 'Review' was not imported\n" +
          'note: BPMNscript carries an injected field on the step, the listener or the thrown message whose class or delegate binding receives it, on the step whose built-in mail or shell behaviour does, and on no other position',
      },
    ]);
  });
});

describe('xmlToIr: a mail or shell task imports with its fields on the three tags', () => {
  const TO = field('name="to" stringValue="ops@example.com"');
  const COMMAND = field('name="command" stringValue="echo"');
  const MAIL_FIELDS = [
    TO,
    field(
      'name="text"',
      '<operaton:expression>${report}</operaton:expression>',
    ),
  ].join('\n');
  const SHELL_FIELDS = [
    COMMAND,
    field('name="outputVariable" stringValue="out"'),
  ].join('\n');
  const MAIL = builtinBinding('mail', [
    { name: 'to', value: 'ops@example.com' },
    { name: 'text', value: '${report}' },
  ]);
  const SHELL_INJECTED = [
    { name: 'command', value: 'echo' },
    { name: 'outputVariable', value: 'out' },
  ];
  const SHELL = builtinBinding('shell', SHELL_INJECTED);
  const shadowed = (attr: string, winner: string): ImportWarning => ({
    elementId: 'T',
    category: 'extensionAttribute',
    message: `setting '${attr}' on 'T' was not imported\nnote: it has no effect alongside '${winner}'`,
  });

  it.each([
    {
      title:
        'operaton:type="Shell" imports lower-case, and a resultVariable beside it stays on the node with the never-read warning',
      tag: 'serviceTask',
      attrs: 'operaton:type="Shell" operaton:resultVariable="out"',
      fields: SHELL_FIELDS,
      node: { binding: SHELL, resultVariable: 'out' },
      warnings: [
        {
          elementId: 'T',
          category: 'carriedAsWritten',
          message:
            "result variable 'out' on 'T' is never written\n" +
            "note: Operaton hands it to an expression binding alone, so an 'operaton:type' binding never writes it, and it was imported as written, so the printed script draws a warning at the step",
        },
      ],
    },
    {
      title:
        'a shell flag spelled TRUE imports as written with a warning, since the engine deploys it and reads it as false',
      tag: 'serviceTask',
      attrs: 'operaton:type="shell"',
      fields: `${SHELL_FIELDS}\n${field('name="wait" stringValue="TRUE"')}`,
      node: {
        binding: builtinBinding('shell', [
          ...SHELL_INJECTED,
          { name: 'wait', value: 'TRUE' },
        ]),
      },
      warnings: [
        {
          elementId: 'T',
          category: 'carriedAsWritten',
          message:
            "shell field 'wait' on 'T' is 'TRUE', which the engine reads as false\n" +
            "note: Operaton compares it with 'true' case-sensitively, and the printed script draws a warning at the field",
        },
      ],
    },
    {
      title:
        'a class and a topic beside type="mail" are reported as shadowed, as the engine never reaches them',
      tag: 'serviceTask',
      attrs:
        'operaton:class="com.example.Svc" operaton:type="mail" operaton:topic="notify"',
      fields: MAIL_FIELDS,
      node: { binding: MAIL },
      warnings: [
        shadowed('class', 'operaton:type="mail"'),
        shadowed('topic', 'operaton:type="mail"'),
      ],
    },
  ])('$title', async ({ tag, attrs, fields, node, warnings }) => {
    const imported = await importOnly(
      oneNodeDoc(tag, { attrs, children: extensionElements(fields) }),
      'serviceTask',
    );
    expect(imported.node).toEqual({ kind: 'serviceTask', id: 'T', ...node });
    expect(imported.warnings).toEqual(warnings);
  });
});

describe('xmlToIr: a blank operaton:class counts as absent', () => {
  const BLANK_WARNING: ImportWarning = {
    elementId: 'T',
    category: 'extensionAttribute',
    message:
      "setting 'operaton:class' on 'T' was not imported\n" +
      'note: it is blank, and Operaton binds a class only when it holds a name',
  };
  const thrown = (attrs: string): string =>
    rootedDoc(
      '',
      `    <bpmn:endEvent id="T"><bpmn:messageEventDefinition ${attrs} /></bpmn:endEvent>
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />`,
    );

  it.each([
    [
      'a service task with a whitespace class falls through to its delegate expression',
      oneNodeDoc('serviceTask', {
        attrs: 'operaton:class="  " operaton:delegateExpression="${svc}"',
      }),
      delegateBinding('${svc}'),
    ],
    [
      'a service task with an empty class falls through to its expression',
      oneNodeDoc('serviceTask', {
        attrs: 'operaton:class="" operaton:expression="${svc.run()}"',
      }),
      exprBinding('${svc.run()}'),
    ],
    [
      'a thrown message with a whitespace class falls through to its delegate expression',
      thrown('operaton:class="  " operaton:delegateExpression="${svc}"'),
      delegateBinding('${svc}'),
    ],
    [
      'a thrown message with an empty class falls through to its expression',
      thrown('operaton:class="" operaton:expression="${svc.run()}"'),
      exprBinding('${svc.run()}'),
    ],
  ])('%s', async (_title, xml, binding) => {
    const { processes, warnings } = await xmlToIr(xml);
    const node = byId(onlyProcess(processes), 'T');
    expect(node.kind === 'endEvent' || node.kind === 'serviceTask').toBe(true);
    expect('binding' in node ? node.binding : undefined).toEqual(binding);
    expect(warnings).toEqual([BLANK_WARNING]);
  });
});

const connector = (id: string, io = ''): string =>
  `        <operaton:connector><operaton:connectorId>${id}</operaton:connectorId>${io}</operaton:connector>`;
const DEPLOY_REFUSED = 'note: Operaton refuses to deploy it';

describe('xmlToIr: a service-like task the engine would refuse is refused with its rule', () => {
  const TO = field('name="to" stringValue="ops@example.com"');
  const TEXT = field('name="text" stringValue="Report attached"');
  const COMMAND = field('name="command" stringValue="echo"');
  const SUPPORTED_FORMS = [
    "help: the supported forms are a Java class ('operaton:class', or its deprecated alias 'camunda:class'), an expression ('operaton:expression'), a delegate expression ('operaton:delegateExpression'), an external task topic ('operaton:type=\"external\"' with 'operaton:topic'), a built-in mail or shell task with its fields ('operaton:type=\"mail\"' or 'operaton:type=\"shell\"' with their 'operaton:field' children), a decision reference on a business rule task ('operaton:decisionRef'), or a connector ('operaton:connector' with its 'operaton:connectorId')",
  ];

  const typed = (type: string, fields: string[], attrs = ''): string =>
    oneNodeDoc('serviceTask', {
      attrs: `operaton:type="${type}" ${attrs}`,
      children: fields.length === 0 ? '' : extensionElements(fields.join('\n')),
    });

  it.each([
    [
      'an external type without a topic',
      oneNodeDoc('serviceTask', { attrs: 'operaton:type="external"' }),
      'Service task',
      'T',
      "'operaton:type=\"external\"' without an 'operaton:topic'",
      SUPPORTED_FORMS,
    ],
    [
      'a connector without a connectorId',
      oneNodeDoc('serviceTask', {
        children: extensionElements('<operaton:connector />'),
      }),
      'Service task',
      'T',
      "an 'operaton:connector' without a 'connectorId'",
      [DEPLOY_REFUSED],
    ],
    [
      'a connector whose connectorId is blank, which the Connect plugin trims to empty',
      oneNodeDoc('sendTask', {
        children: extensionElements(connector('   ')),
      }),
      'Send task',
      'T',
      "an 'operaton:connector' without a 'connectorId'",
      [DEPLOY_REFUSED],
    ],
    [
      'a class with a result variable beside a connector, which the class still refuses',
      oneNodeDoc('serviceTask', {
        attrs: 'operaton:class="com.example.Svc" operaton:resultVariable="r"',
        children: extensionElements(connector('http-connector')),
      }),
      'Service task',
      'T',
      "a Java class with a result variable ('operaton:class', 'operaton:resultVariable')",
      [
        "note: Operaton refuses to deploy it with \"'resultVariableName' not supported for serviceTask elements using 'class'\"",
      ],
    ],
    [
      'a mail type missing its recipient beside a connector, which the mail parse still refuses',
      oneNodeDoc('serviceTask', {
        attrs: 'operaton:type="mail"',
        children: extensionElements(connector('mail-send')),
      }),
      'Service task',
      'T',
      "'operaton:type=\"mail\"' without a 'to' field",
      [
        'note: Operaton refuses to deploy it with "No recipient is defined on the mail activity"',
      ],
    ],
    [
      'a decision mapping outside the four Operaton accepts beside a connector',
      oneNodeDoc('businessRuleTask', {
        attrs:
          'operaton:decisionRef="d" operaton:mapDecisionResult="firstEntry"',
        children: extensionElements(connector('http-connector')),
      }),
      'Business rule task',
      'T',
      '\'operaton:mapDecisionResult="firstEntry"\'',
      [DEPLOY_REFUSED],
    ],
    [
      'a decision pinned to a version it never names beside a connector',
      oneNodeDoc('businessRuleTask', {
        attrs: 'operaton:decisionRef="d" operaton:decisionRefBinding="version"',
        children: extensionElements(connector('http-connector')),
      }),
      'Business rule task',
      'T',
      "'decisionRefBinding=\"version\"' is set without a 'decisionRefVersion'",
      [DEPLOY_REFUSED],
    ],
    [
      'a decision pinned to a version tag it never names beside a connector',
      oneNodeDoc('businessRuleTask', {
        attrs:
          'operaton:decisionRef="d" operaton:decisionRefBinding="versionTag"',
        children: extensionElements(connector('http-connector')),
      }),
      'Business rule task',
      'T',
      "'decisionRefBinding=\"versionTag\"' is set without a 'decisionRefVersionTag'",
      [DEPLOY_REFUSED],
    ],
    [
      'a blank class alone, which Operaton skips and then finds no binding',
      oneNodeDoc('serviceTask', { attrs: 'operaton:class="  "' }),
      'Service task',
      'T',
      'no execution discriminator',
      SUPPORTED_FORMS,
    ],
    ...(
      [
        ['an intermediate', 'intermediateThrowEvent', '  '],
        ['an end', 'endEvent', ''],
      ] as const
    ).map(
      ([where, tag, blank]) =>
        [
          `a blank class alone on ${where} thrown message, which Operaton refuses to deploy`,
          operatonDefs`  <bpmn:message id="Message_1" name="OrderReceived" />
  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
    <bpmn:${tag} id="Blank">
      <bpmn:messageEventDefinition id="md" messageRef="Message_1" operaton:class="${blank}" />
    </bpmn:${tag}>
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Blank" />
  </bpmn:process>`,
          'Thrown message',
          'Blank',
          'no execution discriminator',
          THROWN_MESSAGE_FORMS,
        ] as const,
    ),
    [
      'a send task with no binding, named as a send task',
      oneNodeDoc('sendTask'),
      'Send task',
      'T',
      'no execution discriminator',
      SUPPORTED_FORMS,
    ],
    [
      'a shell task with a field written as an expression',
      typed('shell', [
        COMMAND,
        field('name="arg1"', '<operaton:expression>${x}</operaton:expression>'),
      ]),
      'Service task',
      'T',
      "'operaton:type=\"shell\"' with the field 'arg1' written as an 'operaton:expression'",
      [
        'note: Operaton fails to deploy it, since it reads every shell field as a fixed value, and an expression is not one',
      ],
    ],
    [
      'a shell wait flag outside true and false',
      typed('shell', [COMMAND, field('name="wait" stringValue="yes"')]),
      'Service task',
      'T',
      "'operaton:type=\"shell\"' with the field 'wait' set to 'yes'",
      [
        'note: Operaton refuses to deploy it with "undefined value for shell wait parameter :yes"',
      ],
    ],
    [
      'a mail task with no fields at all, the same as one missing "to"',
      typed('mail', []),
      'Service task',
      'T',
      "'operaton:type=\"mail\"' without a 'to' field",
      [
        'note: Operaton refuses to deploy it with "No recipient is defined on the mail activity"',
      ],
    ],
    [
      'a mail field the behaviour does not declare',
      typed('mail', [TO, TEXT, field('name="recipient" stringValue="x"')]),
      'Service task',
      'T',
      "'operaton:type=\"mail\"' with a field 'recipient', which the mail behaviour does not declare",
      [
        'note: Operaton refuses to deploy it with "Field definition uses unexisting field \'recipient\'"',
      ],
    ],
    [
      'an operaton:type outside mail, shell and external, beside the class it outranks',
      typed('ftp', [], 'operaton:class="com.example.Svc"'),
      'Service task',
      'T',
      '\'operaton:type="ftp"\'',
      [
        "note: Operaton resolves it ahead of the 'operaton:class' alongside it",
        ...SUPPORTED_FORMS,
      ],
    ],
    [
      'a business rule task with a mapDecisionResult outside the four Operaton accepts',
      oneNodeDoc('businessRuleTask', {
        attrs:
          'operaton:decisionRef="d" operaton:mapDecisionResult="firstEntry"',
      }),
      'Business rule task',
      'T',
      '\'operaton:mapDecisionResult="firstEntry"\'',
      [
        'note: Operaton refuses to deploy it ("No decision result mapper found for name \'firstEntry\'")',
      ],
    ],
    [
      'a built-in type on the definition of a thrown message',
      operatonDefs`  <bpmn:message id="Message_1" name="OrderReceived" />
  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
    <bpmn:endEvent id="Typed">
      <bpmn:messageEventDefinition id="md" messageRef="Message_1" operaton:type="mail" />
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Typed" />
  </bpmn:process>`,
      'Thrown message',
      'Typed',
      '\'operaton:type="mail"\'',
      [
        'note: BPMNscript carries it on a service, send or business rule task alone',
        ...THROWN_MESSAGE_FORMS,
      ],
    ],
  ] as const)(
    '%s refuses',
    async (_title, xml, subject, id, construct, notes) => {
      const e = await expectRefusal<UnsupportedServiceTaskFormError>(
        xmlToIr(xml),
        UnsupportedServiceTaskFormError,
      );
      expect([e.subject, e.serviceTaskId, e.construct, e.message]).toEqual([
        subject,
        id,
        construct,
        [
          `${subject.toLowerCase()} '${id}' uses an unsupported execution form: ${construct}`,
          ...notes,
        ].join('\n'),
      ]);
    },
  );
});

describe('xmlToIr: a connector is the binding of the step the Connect plugin reads it on', () => {
  const ioOf = (params: string): string =>
    `<operaton:inputOutput>${params}</operaton:inputOutput>`;
  const request = (name: string, body: string): string =>
    `<operaton:inputParameter name="${name}">${body}</operaton:inputParameter>`;
  const response = (name: string, body: string): string =>
    `<operaton:outputParameter name="${name}">${body}</operaton:outputParameter>`;
  const URL = request('url', 'http://example.com/orders');
  const STATUS = response('status', '${statusCode}');
  const HTTP: ServiceTaskBinding = {
    kind: 'connector',
    connectorId: 'http-connector',
    inputParameters: [ioParam('url', textValue('http://example.com/orders'))],
    outputParameters: [ioParam('status', textValue('${statusCode}'))],
  };
  const connectorTask = (
    tag: string,
    children: string,
    attrs = '',
    wrapper = operatonDoc,
  ): string =>
    oneNodeDoc(tag, {
      attrs,
      children: extensionElements(children),
      doc: wrapper,
    });
  const shadow = (attr: string): ImportWarning =>
    warning(
      'T',
      `setting '${attr}' on 'T' was not imported\n` +
        "note: it has no effect alongside 'operaton:connector'",
    );

  it.each<[string, string, Record<string, unknown>, ImportWarning[]?]>([
    [
      'a connector written with the camunda prefix',
      connectorTask(
        'serviceTask',
        connector('http-connector', ioOf(URL + STATUS)).replaceAll(
          'operaton:',
          'camunda:',
        ),
        '',
        camundaDoc,
      ),
      { binding: HTTP },
      [CAMUNDA_ALIAS_WARNING],
    ],
    [
      'a connector written with the operaton prefix',
      connectorTask(
        'serviceTask',
        connector('http-connector', ioOf(URL + STATUS)),
      ),
      { binding: HTTP },
    ],
    [
      'a headers map in the request',
      connectorTask(
        'serviceTask',
        connector(
          'http-connector',
          ioOf(
            request(
              'headers',
              '<operaton:map><operaton:entry key="Accept">application/json</operaton:entry></operaton:map>',
            ),
          ),
        ),
      ),
      {
        binding: {
          kind: 'connector',
          connectorId: 'http-connector',
          inputParameters: [
            ioParam(
              'headers',
              mapValue([mapEntry('Accept', textValue('application/json'))]),
            ),
          ],
        },
      },
    ],
    [
      'a JavaScript script reading the response',
      connectorTask(
        'serviceTask',
        connector(
          'http-connector',
          ioOf(
            response(
              'body',
              '<operaton:script scriptFormat="JavaScript">S(response)</operaton:script>',
            ),
          ),
        ),
      ),
      {
        binding: {
          kind: 'connector',
          connectorId: 'http-connector',
          outputParameters: [
            ioParam('body', {
              kind: 'script',
              format: 'JavaScript',
              code: 'S(response)',
            }),
          ],
        },
      },
    ],
    [
      'a list in the request',
      connectorTask(
        'serviceTask',
        connector(
          'mail-send',
          ioOf(
            request(
              'to',
              '<operaton:list><operaton:value>a@example.com</operaton:value><operaton:value>${b}</operaton:value></operaton:list>',
            ),
          ),
        ),
      ),
      {
        binding: {
          kind: 'connector',
          connectorId: 'mail-send',
          inputParameters: [
            ioParam(
              'to',
              listValue([textValue('a@example.com'), textValue('${b}')]),
            ),
          ],
        },
      },
    ],
    [
      'an empty inputOutput inside the connector, which runs no parameter',
      connectorTask('serviceTask', connector('http-connector', ioOf(''))),
      { binding: { kind: 'connector', connectorId: 'http-connector' } },
    ],
    [
      'a padded connectorId, which the Connect plugin trims',
      connectorTask('serviceTask', connector('  http-connector\n ')),
      { binding: { kind: 'connector', connectorId: 'http-connector' } },
    ],
    [
      "the step's own inputOutput beside the connector's",
      connectorTask(
        'serviceTask',
        connector('http-connector', ioOf(URL + STATUS)) +
          ioOf(
            request('base', 'http://example.com') +
              response('ok', '${status == 200}'),
          ),
      ),
      {
        binding: HTTP,
        inputParameters: [ioParam('base', textValue('http://example.com'))],
        outputParameters: [ioParam('ok', textValue('${status == 200}'))],
      },
    ],
    [
      'an asynchronous connector step',
      connectorTask(
        'serviceTask',
        connector('http-connector', ioOf(URL + STATUS)),
        'operaton:asyncBefore="true"',
      ),
      { binding: HTTP, asyncBefore: true },
    ],
    [
      'a connector on a send task',
      connectorTask(
        'sendTask',
        connector('http-connector', ioOf(URL + STATUS)),
      ),
      { binding: HTTP, element: 'send' },
    ],
    [
      'a connector on a business rule task',
      connectorTask(
        'businessRuleTask',
        connector('http-connector', ioOf(URL + STATUS)),
      ),
      { binding: HTTP, element: 'businessRule' },
    ],
    [
      'a request name that is a keyword or holds a space, since it names no variable',
      connectorTask(
        'serviceTask',
        connector(
          'http-connector',
          ioOf(request('in', 'a') + request('Content Type', 'b')),
        ),
      ),
      {
        binding: {
          kind: 'connector',
          connectorId: 'http-connector',
          inputParameters: [
            ioParam('in', textValue('a')),
            ioParam('Content Type', textValue('b')),
          ],
        },
      },
    ],
  ])(
    '%s imports as the binding',
    async (_title, xml, expected, expectedWarnings = []) => {
      const { node, warnings } = await importOnly(xml, 'serviceTask');
      expect(node).toEqual({ kind: 'serviceTask', id: 'T', ...expected });
      expect(warnings).toEqual(expectedWarnings);
    },
  );

  const BARE = connector('http-connector');
  const BARE_BINDING = { kind: 'connector', connectorId: 'http-connector' };
  const OWN_IO = ioOf(request('a', '1'));
  const OWN_INPUT = ioParam('a', textValue('1'));
  const SCOPED_DECISION = warning(
    'T',
    "setting 'decisionRef' on 'T' was not imported\n" +
      "note: 'operaton:connector' runs in its place, though Operaton still runs the step as its own scope and the rebuilt step runs without one",
    'extensionAttribute',
    true,
  );

  it.each<
    [
      string,
      string,
      string,
      string,
      Record<string, unknown>,
      ImportWarning[],
      string?,
      string?,
    ]
  >([
    [
      'a class',
      'serviceTask',
      'operaton:class="com.example.Svc"',
      BARE,
      {},
      [shadow('class')],
    ],
    [
      'an expression',
      'serviceTask',
      'operaton:expression="${svc.run()}"',
      BARE,
      {},
      [shadow('expression')],
    ],
    [
      'a delegate expression',
      'sendTask',
      'operaton:delegateExpression="${svc}"',
      BARE,
      { element: 'send' },
      [shadow('delegateExpression')],
    ],
    [
      'an external type with its topic, priority, properties and error mapping',
      'serviceTask',
      'operaton:type="external" operaton:topic="orders" operaton:taskPriority="5"',
      BARE +
        '<operaton:properties><operaton:property name="k" value="v" /></operaton:properties>' +
        '<operaton:errorEventDefinition id="Map" errorRef="Err" expression="${true}" />',
      {},
      [
        shadow('type'),
        shadow('topic'),
        ...[
          "setting 'taskPriority'",
          "'operaton:properties' block",
          "'operaton:errorEventDefinition' 'Map'",
        ].map((what) =>
          warning(
            'T',
            `${what} on 'T' was not imported\n` +
              'note: the connector runs in place of the external task that reads it, so the step runs as written without it',
          ),
        ),
      ],
    ],
    [
      'a task priority without an external type',
      'serviceTask',
      'operaton:taskPriority="5"',
      BARE,
      {},
      [
        warning(
          'T',
          "setting 'taskPriority' on 'T' was not imported\n" +
            `note: Operaton reads it only on a step with 'operaton:type="external"', so the step runs as written without it`,
        ),
      ],
    ],
    [
      'a decision reference with a tenant and a result mapping on a step it alone makes a scope',
      'businessRuleTask',
      'operaton:decisionRef="d" operaton:decisionRefTenantId="acme" operaton:mapDecisionResult="singleEntry"',
      BARE,
      { element: 'businessRule' },
      [
        SCOPED_DECISION,
        shadow('decisionRefTenantId'),
        shadow('mapDecisionResult'),
      ],
    ],
    [
      'a decision reference on a step its own mapping makes a scope too',
      'businessRuleTask',
      'operaton:decisionRef="d"',
      BARE + OWN_IO,
      { element: 'businessRule', inputParameters: [OWN_INPUT] },
      [shadow('decisionRef')],
    ],
    [
      'a decision reference on a repeated step it alone makes a scope, since its own mapping scopes only the repetition',
      'businessRuleTask',
      'operaton:decisionRef="d"',
      BARE + OWN_IO,
      {
        element: 'businessRule',
        inputParameters: [OWN_INPUT],
        loop: { cardinality: '3', sequential: true },
      },
      [SCOPED_DECISION],
      '<bpmn:multiInstanceLoopCharacteristics isSequential="true"><bpmn:loopCardinality>3</bpmn:loopCardinality></bpmn:multiInstanceLoopCharacteristics>',
    ],
    [
      'a decision reference on a step a boundary event makes a scope too',
      'businessRuleTask',
      'operaton:decisionRef="d"',
      BARE,
      { element: 'businessRule' },
      [shadow('decisionRef')],
      '',
      `
    <bpmn:boundaryEvent id="B" attachedToRef="T"><bpmn:timerEventDefinition><bpmn:timeDuration>PT1H</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:boundaryEvent>
    <bpmn:sequenceFlow id="F3" sourceRef="B" targetRef="E" />`,
    ],
    [
      'a decision reference on a step it alone makes a scope, since a compensation boundary scopes nothing',
      'businessRuleTask',
      'operaton:decisionRef="d"',
      BARE,
      { element: 'businessRule' },
      [SCOPED_DECISION],
      '',
      `
    <bpmn:boundaryEvent id="B" attachedToRef="T"><bpmn:compensateEventDefinition /></bpmn:boundaryEvent>`,
    ],
    [
      'a class with an injected field',
      'serviceTask',
      'operaton:class="com.example.Svc"',
      BARE + field('name="greeting" stringValue="hello"'),
      {},
      [
        shadow('class'),
        warning(
          'T',
          "injected field 'greeting' on 'T' was not imported\n" +
            `note: ${boundElsewhere("an 'operaton:connector'")}`,
        ),
      ],
    ],
    [
      'an expression with a result variable, which the connector never writes',
      'serviceTask',
      'operaton:expression="${svc.run()}" operaton:resultVariable="r"',
      BARE,
      { resultVariable: 'r' },
      [
        shadow('expression'),
        warning(
          'T',
          "result variable 'r' on 'T' is never written\n" +
            'note: the connector writes no result variable, and it was imported as written, so the printed script draws a warning at the step',
          'carriedAsWritten',
        ),
      ],
    ],
  ])(
    '%s beside a connector is dropped with a warning naming the connector',
    async (
      _title,
      tag,
      attrs,
      children,
      extra,
      expectedWarnings,
      loop = '',
      siblings = '',
    ) => {
      const xml = operatonDefs`  <bpmn:error id="Err" errorCode="E1" />
  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
    <bpmn:${tag} id="T" ${attrs}>${extensionElements(children)}${loop}</bpmn:${tag}>${siblings}
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />
    <bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="E" />
  </bpmn:process>`;
      const { node, warnings } = await importOnly(xml, 'serviceTask');
      expect(node).toEqual({
        kind: 'serviceTask',
        id: 'T',
        binding: BARE_BINDING,
        ...extra,
      });
      expect(warnings).toEqual(expectedWarnings);
    },
  );

  it('two connectors on a service task are refused, since the Connect plugin fails on them', async () => {
    await expectExtensionRefusal(
      connectorTask('serviceTask', BARE + BARE),
      'T',
      "2 'operaton:connector' blocks",
      [
        'note: Operaton fails the deployment on them when the Connect plugin reads them ("Parsing exception: multiple elements with tag name \'connector\' found")',
      ],
    );
  });

  it('a response name is a variable, so one with a line break is refused', async () => {
    await expectExtensionRefusal(
      connectorTask(
        'serviceTask',
        connector('http-connector', ioOf(response('a&#10;b', '${statusCode}'))),
      ),
      'T',
      "'operaton:outputParameter' 'a\\nb' names a variable the script cannot spell",
      [
        `note: the engine sets the variable under that name, so writing another would change what runs, and ${VARIABLE_NAME_RULE}`,
      ],
    );
  });

  it.each<[string, string, string, ImportWarning[]]>([
    [
      'two connectors on a user task, which the Connect plugin never reads',
      connectorTask('userTask', BARE + BARE),
      'userTask',
      [0, 1].map(() =>
        unread("'operaton:connector'", 'T', "a 'bpmn:userTask'"),
      ),
    ],
    [
      'a connector on an end event without a message',
      operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:endEvent id="E">${extensionElements(BARE)}</bpmn:endEvent>
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />`,
      'endEvent',
      [unread("'operaton:connector'", 'E', "a 'bpmn:endEvent'")],
    ],
    [
      'an attribute on a connector the Connect plugin reads',
      connectorTask(
        'serviceTask',
        '<operaton:connector retries="3"><operaton:connectorId>http-connector</operaton:connectorId></operaton:connector>',
      ),
      'serviceTask',
      [
        unread(
          "'retries' on an 'operaton:connector'",
          'T',
          "an 'operaton:connector'",
        ),
      ],
    ],
  ])(
    '%s is reported as content the rebuild drops',
    async (_title, xml, kind, expected) => {
      const { warnings } = await importOnly(xml, kind as FlowElement['kind']);
      expect(warnings).toEqual(expected);
      expect(warnings.filter((w) => w.engineReads === true)).toEqual([]);
    },
  );
});

describe('xmlToIr: a user task names a deployed form by reference', () => {
  const importFormRef = (attrs: string) =>
    importOnly(oneNodeDoc('userTask', { attrs }), 'userTask');

  it.each([
    [
      'a formRef resolving to the form deployed alongside the process imports the key and the binding together, reporting nothing',
      'operaton:formRef="review-form" operaton:formRefBinding="deployment"',
      { key: 'review-form', binding: { kind: 'deployment' } },
      [],
    ],
    [
      'a version the binding beside it never resolves is reported, and the reference still imports',
      'operaton:formRef="review-form" operaton:formRefBinding="latest" operaton:formRefVersion="3"',
      { key: 'review-form', binding: { kind: 'latest' } },
      [
        "setting 'formRefVersion' on 'T' was not imported\n" +
          'note: it has no effect without \'formRefBinding="version"\'',
      ],
    ],
    [
      'a binding and a version with no formRef to pin are both reported, and the task still imports',
      'operaton:formRefBinding="latest" operaton:formRefVersion="3"',
      undefined,
      [
        "setting 'formRefBinding' on 'T' was not imported\n" +
          "note: it has no effect without an 'operaton:formRef'",
        "setting 'formRefVersion' on 'T' was not imported\n" +
          "note: it has no effect without an 'operaton:formRef'",
      ],
    ],
  ] as const)('%s', async (_title, attrs, formRef, messages) => {
    const { node, warnings } = await importFormRef(attrs);
    expect(node).toEqual({
      kind: 'userTask',
      id: 'T',
      ...(formRef === undefined ? {} : { formRef }),
    });
    expect(warnings.map((w) => w.message)).toEqual(messages);
  });

  it.each([
    [
      'a formKey beside a formRef',
      'operaton:formKey="embedded:app:forms/review.html" operaton:formRef="review-form" operaton:formRefBinding="latest"',
      "it names an 'operaton:formKey' beside the 'operaton:formRef'",
      [
        'note: a task renders one form, so Operaton refuses to deploy a user task with both a form key and a form reference',
      ],
    ],
    [
      'a formRef with no binding to resolve it',
      'operaton:formRef="review-form"',
      "its 'operaton:formRef' carries no 'operaton:formRefBinding'",
      [
        'note: Operaton refuses to deploy a user task whose form reference has no binding, since it cannot resolve which deployed form to render',
      ],
    ],
    [
      'a formRef bound by a word this tool cannot represent',
      'operaton:formRef="review-form" operaton:formRefBinding="versionTag"',
      '\'formRefBinding="versionTag"\' is outside the bindings Operaton resolves for a form',
      [
        "note: Operaton resolves 'deployment', 'latest' and 'version', and refuses to deploy any other",
      ],
    ],
  ])(
    '%s refuses, rather than importing a task Operaton would not deploy',
    async (_title, attrs, detail, notes) => {
      const error = await expectRefusal(
        xmlToIr(oneNodeDoc('userTask', { attrs })),
        UnsupportedFormReferenceError,
        detail,
      );
      expect(error.message).toBe(
        [`form reference on 'T' cannot be imported: ${detail}`, ...notes].join(
          '\n',
        ),
      );
    },
  );
});

describe('xmlToIr: an initiator and a form on a start that is not the process own', () => {
  const START_FORM = `<bpmn:extensionElements>
          <operaton:formData>
            <operaton:formField id="reason" type="string" />
          </operaton:formData>
        </bpmn:extensionElements>`;

  const dropped = (id: string): ImportWarning[] => [
    {
      elementId: id,
      category: 'extensionAttribute',
      message:
        `setting 'operaton:initiator' on '${id}' was not imported\n` +
        "note: Operaton reads it on the process's own start alone, so the " +
        'rebuilt document runs the same',
    },
    {
      elementId: id,
      category: 'extensionAttribute',
      message:
        `'operaton:formData' block on '${id}' was not imported\n` +
        "note: Operaton reads a form on the process's own start alone, so " +
        'the rebuilt document runs the same',
    },
  ];

  it('a handler start drops both with one warning each, saying the engine reads them on the process start alone', async () => {
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(
      handlerDoc(`${START_FORM}\n        <bpmn:errorEventDefinition />`, {
        startAttrs: 'operaton:initiator="who"',
        defs: operatonDefs,
      }),
    );
    const start = byId(subProcess(ir, 'Handler'), 'HStart');
    expect(start.kind === 'startEvent' && 'initiator' in start).toBe(false);
    expect(start.kind === 'startEvent' && 'formFields' in start).toBe(false);
    expect(warnings).toEqual(dropped('HStart'));
  });
});

const formOn = (fields: string): string =>
  `        <operaton:formData>\n${fields}\n        </operaton:formData>`;

const importForm = (fields: string) => importUserTaskWith(formOn(fields));

const validation = (constraints: string): string =>
  `            <operaton:validation>\n${constraints}\n            </operaton:validation>`;

describe('xmlToIr: form field constraints, values, pattern and properties', () => {
  it('reads a date pattern, constraints in document order, properties and enum values, warning about none', async () => {
    const { node: task, warnings } = await importForm(
      `          <operaton:formField id="due" type="date" label="Due" datePattern="dd/MM/yyyy">
            <operaton:properties>
              <operaton:property id="hint" value="Pick a day" />
              <operaton:property id="group" value="dates" />
            </operaton:properties>
${validation(`              <operaton:constraint name="validator" config="com.example.DueCheck" />
              <operaton:constraint name="readonly" />
              <operaton:constraint name="required" />`)}
          </operaton:formField>
          <operaton:formField id="amount" type="long" defaultValue="5">
${validation(`              <operaton:constraint name="min" config="-15" />
              <operaton:constraint name="max" config="100" />`)}
          </operaton:formField>
          <operaton:formField id="note" type="string">
${validation(`              <operaton:constraint name="maxlength" config="40" />
              <operaton:constraint name="minlength" config="2" />`)}
          </operaton:formField>
          <operaton:formField id="plan" type="enum" defaultValue="pro">
            <operaton:value id="basic" name="Basic" />
            <operaton:value id="pro" />
          </operaton:formField>`,
    );
    const expected: FormField[] = [
      {
        id: 'due',
        type: 'date',
        label: 'Due',
        datePattern: 'dd/MM/yyyy',
        constraints: [
          { name: 'validator', config: 'com.example.DueCheck' },
          { name: 'readonly' },
          { name: 'required' },
        ],
        properties: [
          { key: 'hint', value: 'Pick a day' },
          { key: 'group', value: 'dates' },
        ],
      },
      {
        id: 'amount',
        type: 'number',
        defaultValue: '5',
        constraints: [
          { name: 'min', config: '-15' },
          { name: 'max', config: '100' },
        ],
      },
      {
        id: 'note',
        type: 'string',
        constraints: [
          { name: 'maxlength', config: '40' },
          { name: 'minlength', config: '2' },
        ],
      },
      {
        id: 'plan',
        type: 'enum',
        defaultValue: 'pro',
        values: [{ id: 'basic', label: 'Basic' }, { id: 'pro' }],
      },
    ];
    expect(task.formFields).toEqual(expected);
    expect(warnings).toEqual([]);
  });

  const CONSTRAINT_NAMES = [
    "note: Operaton registers 'required', 'readonly', 'min', 'max', 'minlength', and 'maxlength', reads a custom validator class or expression off 'validator', and fails the deployment on any other name",
  ];

  it.each([
    {
      case: 'a name Operaton registers no validator for',
      constraints:
        '              <operaton:constraint name="minimum" config="0" />',
      name: 'minimum',
      detail: 'no validator is registered under that name',
      notes: CONSTRAINT_NAMES,
    },
    {
      case: 'a constraint with no name',
      constraints: '              <operaton:constraint config="0" />',
      name: '(none)',
      detail: 'it has no name',
      notes: CONSTRAINT_NAMES,
    },
    {
      case: "a 'validator' with no config",
      constraints: '              <operaton:constraint name="validator" />',
      name: 'validator',
      detail: 'it has no config',
      notes: [
        'note: Operaton needs a class name or an expression in its config',
      ],
    },
    {
      case: "a 'min' with no config",
      constraints: '              <operaton:constraint name="min" />',
      name: 'min',
      detail: 'it has no config',
      notes: ['note: Operaton parses its config on every submission'],
    },
    {
      case: "'required' written twice",
      constraints: `              <operaton:constraint name="required" />
              <operaton:constraint name="required" />`,
      name: 'required',
      detail: 'the field carries it twice',
      notes: [
        'note: Operaton deploys both, and BPMNscript holds each constraint once per field',
      ],
    },
  ])('refuses $case', async ({ constraints, name, detail, notes }) => {
    const err = await expectRefusal<UnsupportedFormFieldConstraintError>(
      xmlToIr(
        userTaskWith(
          formOn(`          <operaton:formField id="amount" type="long">
${validation(constraints)}
          </operaton:formField>`),
        ),
      ),
      UnsupportedFormFieldConstraintError,
      detail,
    );
    expect([
      err.elementId,
      err.fieldId,
      err.constraintName,
      err.message,
    ]).toEqual([
      'Review',
      'amount',
      name,
      [
        `constraint '${name}' on form field 'amount' of 'Review' cannot be imported: ${detail}`,
        ...notes,
      ].join('\n'),
    ]);
  });

  const reviewWarning = (message: string) => warning('Review', message);
  const readReviewWarning = (message: string) =>
    warning('Review', message, 'extensionAttribute', true);
  const rewrote = (message: string) => warning('Review', message, 'rewritten');

  it.each([
    {
      case: 'a datePattern on a string field is dropped',
      field: `          <operaton:formField id="note" type="string" datePattern="dd/MM/yyyy" />`,
      imported: { id: 'note', type: 'string' },
      warnings: [
        reviewWarning(
          "'datePattern' on form field 'note' of 'Review' was not imported\nnote: Operaton reads it on a date field alone",
        ),
      ],
    },
    {
      case: 'operaton:value children on a string field are dropped, reported once',
      field: `          <operaton:formField id="note" type="string">
            <operaton:value id="a" name="A" />
            <operaton:value id="b" />
          </operaton:formField>`,
      imported: { id: 'note', type: 'string' },
      warnings: [
        reviewWarning(
          "2 'operaton:value' children of form field 'note' of 'Review' were not imported\nnote: Operaton reads them on an enum field alone",
        ),
      ],
    },
    {
      case: 'a single operaton:value on a string field is dropped, reported in the singular',
      field: `          <operaton:formField id="note" type="string">
            <operaton:value id="a" name="A" />
          </operaton:formField>`,
      imported: { id: 'note', type: 'string' },
      warnings: [
        reviewWarning(
          "1 'operaton:value' child of form field 'note' of 'Review' was not imported\nnote: Operaton reads them on an enum field alone",
        ),
      ],
    },
    {
      case: "a config on 'required' is dropped and the constraint kept",
      field: `          <operaton:formField id="note" type="string">
${validation('              <operaton:constraint name="required" config="true" />')}
          </operaton:formField>`,
      imported: {
        id: 'note',
        type: 'string',
        constraints: [{ name: 'required' }],
      },
      warnings: [
        reviewWarning(
          "config 'true' on the 'required' constraint of form field 'note' of 'Review' was not imported\nnote: Operaton never reads it",
        ),
      ],
    },
    {
      case: 'an empty label and an empty default are kept as written',
      field: `          <operaton:formField id="note" type="string" label="" defaultValue="" />`,
      imported: { id: 'note', type: 'string', label: '', defaultValue: '' },
      warnings: [],
    },
    {
      case: 'a repeated enum value id keeps the first position and the last label',
      field: `          <operaton:formField id="plan" type="enum">
            <operaton:value id="a" name="A" />
            <operaton:value id="b" />
            <operaton:value id="a" name="Again" />
          </operaton:formField>`,
      imported: {
        id: 'plan',
        type: 'enum',
        values: [{ id: 'a', label: 'Again' }, { id: 'b' }],
      },
      warnings: [
        rewrote(
          "'operaton:value' 'a' of form field 'plan' of 'Review' is written twice and was imported once\nnote: it keeps its first position and its last name, as Operaton keeps it",
        ),
      ],
    },
    {
      case: 'an enum value with no id is dropped',
      field: `          <operaton:formField id="plan" type="enum">
            <operaton:value id="a" />
            <operaton:value name="Nameless" />
          </operaton:formField>`,
      imported: { id: 'plan', type: 'enum', values: [{ id: 'a' }] },
      warnings: [
        readReviewWarning(
          "'operaton:value' #2 of form field 'plan' of 'Review' has no id and was not imported",
        ),
      ],
    },
    {
      case: 'a repeated property id keeps the first position and the last value',
      field: `          <operaton:formField id="note" type="string">
            <operaton:properties>
              <operaton:property id="hint" value="First" />
              <operaton:property id="group" value="dates" />
              <operaton:property id="hint" value="Again" />
            </operaton:properties>
          </operaton:formField>`,
      imported: {
        id: 'note',
        type: 'string',
        properties: [
          { key: 'hint', value: 'Again' },
          { key: 'group', value: 'dates' },
        ],
      },
      warnings: [
        rewrote(
          "'operaton:property' 'hint' of form field 'note' of 'Review' is written twice and was imported once\nnote: it keeps its first position and its last value, as Operaton keeps it",
        ),
      ],
    },
    {
      case: 'a property missing its id is dropped, and an absent or empty value is kept as the engine map holds it',
      field: `          <operaton:formField id="note" type="string">
            <operaton:properties>
              <operaton:property value="orphan" />
              <operaton:property id="k" value="v" />
              <operaton:property id="empty" />
              <operaton:property id="blank" value="" />
            </operaton:properties>
          </operaton:formField>`,
      imported: {
        id: 'note',
        type: 'string',
        properties: [
          { key: 'k', value: 'v' },
          { key: 'empty' },
          { key: 'blank', value: '' },
        ],
      },
      warnings: [
        readReviewWarning(
          "'operaton:property' #1 of form field 'note' of 'Review' has no 'id' and was not imported",
        ),
      ],
    },
  ] satisfies {
    case: string;
    field: string;
    imported: FormField;
    warnings: unknown[];
  }[])('$case', async ({ field, imported, warnings: expected }) => {
    // The clean field comes first, so a misattributed warning fails.
    const { node: task, warnings } = await importForm(
      `          <operaton:formField id="clean" type="string" />\n${field}`,
    );
    expect(task.formFields).toEqual([
      { id: 'clean', type: 'string' },
      imported,
    ]);
    expect(warnings).toEqual(expected);
  });
});

const codedErrorsDoc = (body: string): string =>
  operatonDefs`  <bpmn:error id="Err_Declined" errorCode="DECLINED" />
  <bpmn:error id="Err_Timeout" errorCode="TIMEOUT" />
  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
${body}
    <bpmn:endEvent id="E" />
  </bpmn:process>`;

const externalTask = (attrs: string, children: string): string =>
  `    <bpmn:serviceTask id="Charge" operaton:type="external" operaton:topic="charge-card" ${attrs}>
${extensionElements(children)}</bpmn:serviceTask>`;

const errorMapping = (attrs: string): string =>
  `        <operaton:errorEventDefinition ${attrs} />`;

const propertiesOf = (entries: string): string =>
  `        <operaton:properties>\n${entries}\n        </operaton:properties>`;

describe('xmlToIr: external task extras', () => {
  const mappingDoc = (mapping: string): string =>
    operatonDefs`  <bpmn:error id="Err_Declined" errorCode="DECLINED" />
  <bpmn:error id="Err_Blank" />
  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
${externalTask('', mapping)}
    <bpmn:endEvent id="E" />
  </bpmn:process>`;

  it.each([
    [
      'a mapping whose errorRef names no root and carries no expression, which the engine checks before the root',
      errorMapping('errorRef="Err_Missing"'),
      "the 'operaton:errorEventDefinition' carries no expression",
      "note: Operaton fails the deployment on an 'operaton:errorEventDefinition' that carries no expression",
    ],
    [
      'a mapping whose errorRef names a root with no code',
      errorMapping('errorRef="Err_Blank" expression="${true}"'),
      "its 'errorRef' names the error root 'Err_Blank', which carries no code",
      "note: BPMNscript needs its 'errorRef' to name an error root that carries a code",
    ],
  ])('%s is refused', async (_title, mapping, detail, note) => {
    const err = await expectRefusal<UnsupportedErrorMappingError>(
      xmlToIr(mappingDoc(mapping)),
      UnsupportedErrorMappingError,
      detail,
    );
    expect([err.elementId, err.message]).toEqual([
      'Charge',
      `error mapping on 'Charge' cannot be imported: ${detail}\n${note}`,
    ]);
  });

  const SKIPPED_MAPPING_WARNING: ImportWarning = {
    elementId: 'Charge',
    category: 'unmappedConstruct',
    message:
      "'operaton:errorEventDefinition' on 'Charge' was not imported\n" +
      "note: it carries no 'errorRef', and Operaton skips one without it, so the rebuilt document runs the same",
  };

  it.each([
    {
      case: 'a mapping with no errorRef is skipped with a warning, as the engine skips it',
      body: externalTask('', errorMapping('expression="${true}"')),
      binding: externalBinding('charge-card'),
      warnings: [SKIPPED_MAPPING_WARNING],
    },
    {
      case: 'a property with no name is skipped and a repeated name is kept once with its last value, each naming which',
      body: externalTask(
        '',
        propertiesOf(`          <operaton:property name="k" value="v" />
          <operaton:property value="orphan" />
          <operaton:property name="k" value="w" />`),
      ),
      binding: {
        ...externalBinding('charge-card'),
        properties: [{ key: 'k', value: 'w' }],
      },
      warnings: [
        warning(
          'Charge',
          "'operaton:property' #2 of 'Charge' has no 'name' and was not imported",
          'extensionAttribute',
          true,
        ),
        warning(
          'Charge',
          "'operaton:property' 'k' of 'Charge' is written twice and was imported once\nnote: it keeps its last value, as Operaton keeps it, at its first position",
          'rewritten',
        ),
      ],
    },
    {
      case: 'the three extras on a class-bound service task are dropped, each naming the one reader',
      body: `    <bpmn:serviceTask id="Svc" operaton:class="com.example.Svc" operaton:taskPriority="42">
${extensionElements(`${propertiesOf('          <operaton:property name="k" value="v" />')}
${errorMapping('errorRef="Err_Declined" expression="${true}"')}`)}</bpmn:serviceTask>`,
      binding: classBinding('com.example.Svc'),
      warnings: [
        warning(
          'Svc',
          "setting 'taskPriority' on 'Svc' was not imported\nnote: Operaton reads it only on a step with 'operaton:type=\"external\"', so the step runs as written without it",
        ),
        warning(
          'Svc',
          "'operaton:properties' block on 'Svc' was not imported\nnote: Operaton reads it only on a step with 'operaton:type=\"external\"', so the step runs as written without it",
        ),
        warning(
          'Svc',
          "'operaton:errorEventDefinition' on 'Svc' was not imported\nnote: Operaton reads it only on a step with 'operaton:type=\"external\"', so the step runs as written without it",
        ),
      ],
    },
    {
      case: 'a mapping carrying a catch-side variable imports, and the variable is reported as a throw-side drop',
      body: externalTask(
        '',
        errorMapping(
          'errorRef="Err_Declined" expression="${true}" operaton:errorCodeVariable="c"',
        ),
      ),
      binding: {
        ...externalBinding('charge-card'),
        errorMappings: [{ errorCode: 'DECLINED', condition: '${true}' }],
      },
      warnings: [
        warning(
          'Charge',
          "setting 'errorCodeVariable' on 'Charge' was not imported\nnote: it only takes effect on a catch (an 'on' handler), and has no effect on a throw",
        ),
      ],
    },
  ])('$case', async ({ body, binding, warnings: expected }) => {
    // The clean task comes first, so a misattributed warning fails.
    const xml = operatonDefs`  <bpmn:error id="Err_Declined" errorCode="DECLINED" />
  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
    <bpmn:serviceTask id="Clean" operaton:type="external" operaton:topic="clean" operaton:taskPriority="1">
${extensionElements(`${propertiesOf('          <operaton:property name="a" value="b" />')}
${errorMapping('errorRef="Err_Declined" expression="${true}"')}`)}</bpmn:serviceTask>
${body}
    <bpmn:endEvent id="E" />
  </bpmn:process>`;
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(xml);
    const node = ir.flowElements.find(
      (fe) => fe.kind === 'serviceTask' && fe.id !== 'Clean',
    );
    expect(node?.kind === 'serviceTask' && node.binding).toEqual(binding);
    expect(warnings).toEqual(expected);
  });

  it('a decimal task priority refuses, quoting the engine error', async () => {
    await expectExtensionRefusal(
      codedErrorsDoc(externalTask('operaton:taskPriority="1.5"', '')),
      'Charge',
      '\'operaton:taskPriority="1.5"\' is not a whole number or an expression',
      [
        "note: Operaton refuses to deploy it (\"Value '1.5' for attribute 'taskPriority' is not a valid number\")",
      ],
    );
  });
});

// Moddle declares a parameter's nested value as repeating, which is what makes two values detectable.
describe('xmlToIr: the extension-form refusal matrix', () => {
  const HOSTS = {
    Svc: serviceTaskWith,
    Review: userTaskWith,
    Gate: (children: string) =>
      oneNodeDoc('exclusiveGateway', {
        id: 'Gate',
        children: extensionElements(children),
      }),
  };

  const nested = (body: string): string =>
    ioBlock(`          <operaton:inputParameter name="x">
${body}
          </operaton:inputParameter>`);

  const EMPTY_ATTRIBUTE = (attr: string): string =>
    `note: Operaton refuses to deploy it ("Attribute '${attr}' cannot be empty")`;

  it.each([
    {
      case: 'a map entry carrying two nested values',
      on: 'Svc',
      children: nested(`            <operaton:map>
              <operaton:entry key="k"><operaton:list /><operaton:map /></operaton:entry>
            </operaton:map>`),
      detail:
        "'operaton:entry' 'k' in 'operaton:inputParameter' 'x' carries 2 nested values ('operaton:List', 'operaton:Map')",
      notes: ['note: a value is one'],
    },
    {
      case: 'an input parameter with no name',
      on: 'Svc',
      children: ioBlock(
        `          <operaton:inputParameter>text</operaton:inputParameter>`,
      ),
      detail: "an 'operaton:inputParameter' has no name",
      notes: ['note: without a name there is nothing to bind its value to'],
    },
    {
      case: 'a map entry with no key',
      on: 'Svc',
      children: nested(`            <operaton:map>
              <operaton:entry>text</operaton:entry>
            </operaton:map>`),
      detail: "an 'operaton:entry' in 'operaton:inputParameter' 'x' has no key",
      notes: ['note: without a key there is nothing to look its value up by'],
    },
    {
      case: 'a script value loading from a scheme Operaton matches case-sensitively',
      on: 'Svc',
      children: nested(
        '            <operaton:script scriptFormat="groovy" resource="Deployment://calc.groovy" />',
      ),
      detail:
        "the 'operaton:script' in 'operaton:inputParameter' 'x' loads from unknown scheme 'Deployment://'",
      notes: ['note: Operaton loads only classpath:// and deployment:// paths'],
    },
    {
      case: 'a script value with no scriptFormat',
      on: 'Svc',
      children: nested('            <operaton:script>1 + 1</operaton:script>'),
      detail:
        "the 'operaton:script' in 'operaton:inputParameter' 'x' has no 'scriptFormat'",
      notes: ['note: without it there is no language to evaluate its body in'],
    },
    {
      case: 'a listener script whose body ends in a backtick',
      on: 'Svc',
      children: `        <operaton:executionListener event="start">
          <operaton:script scriptFormat="javascript">x = \`a\`</operaton:script>
        </operaton:executionListener>`,
      detail:
        "the 'operaton:script' in an 'operaton:executionListener' ends with a backtick",
      notes: ['note: no fence can close right after a backtick'],
    },
    {
      case: 'an operaton:entry inside an operaton:list',
      on: 'Svc',
      children: nested(`            <operaton:list>
              <operaton:entry key="k">v</operaton:entry>
            </operaton:list>`),
      detail:
        "an 'operaton:list' in 'operaton:inputParameter' 'x' carries a 'operaton:Entry'",
      notes: [
        "note: a list holds values, and an entry belongs in an 'operaton:map'",
      ],
    },
    {
      case: 'an operaton:entry where a parameter value belongs',
      on: 'Svc',
      children: ioBlock(
        `          <operaton:inputParameter name="x"><operaton:entry key="k">v</operaton:entry></operaton:inputParameter>`,
      ),
      detail:
        "'operaton:inputParameter' 'x' carries a 'operaton:Entry' where a value belongs",
      notes: ["note: an entry belongs in an 'operaton:map'"],
    },
    {
      case: 'two input parameters sharing a name',
      on: 'Svc',
      children:
        ioBlock(`          <operaton:inputParameter name="x">1</operaton:inputParameter>
          <operaton:inputParameter name="x">2</operaton:inputParameter>`),
      detail: "two 'operaton:inputParameter' children share 'name=\"x\"'",
      notes: [
        'note: Operaton runs both, the last write winning, and BPMNscript binds each parameter name once per direction',
      ],
    },
    {
      case: 'an input parameter whose name holds a line break',
      on: 'Svc',
      children: ioBlock(
        `          <operaton:inputParameter name="my&#10;param">1</operaton:inputParameter>`,
      ),
      detail:
        "'operaton:inputParameter' 'my\\nparam' names a variable the script cannot spell",
      notes: [
        `note: the engine sets the variable under that name, so writing another would change what runs, and ${VARIABLE_NAME_RULE}`,
      ],
    },
    {
      case: 'an injected field naming no value slot',
      on: 'Svc',
      children: `        <operaton:field name="greeting" />`,
      detail: "the injected field 'greeting' on 'Svc' names no value",
      notes: [ONE_VALUE_SLOT],
    },
    {
      case: 'an injected field naming an attribute and a child of the same slot',
      on: 'Svc',
      children: `        <operaton:field name="greeting" stringValue="hello"><operaton:string>hi</operaton:string></operaton:field>`,
      detail:
        "the injected field 'greeting' on 'Svc' names a 'stringValue' attribute and an 'operaton:string' child",
      notes: [ONE_VALUE_SLOT],
    },
    {
      case: 'a listener carrying no binding at all',
      on: 'Svc',
      children: `        <operaton:executionListener event="start" />`,
      detail: "an 'operaton:executionListener' carries no binding",
      notes: [
        "note: it runs one of 'class', 'expression', 'delegateExpression', or an 'operaton:script' child",
      ],
    },
    {
      case: 'an execution listener with class=""',
      on: 'Svc',
      children: `        <operaton:executionListener event="start" class="" />`,
      detail:
        "an 'operaton:executionListener' has an empty class ('class=\"\"')",
      notes: [EMPTY_ATTRIBUTE('class')],
    },
    {
      case: 'an execution listener with delegateExpression=""',
      on: 'Svc',
      children: `        <operaton:executionListener event="start" delegateExpression="" />`,
      detail:
        "an 'operaton:executionListener' has an empty delegate expression ('delegateExpression=\"\"')",
      notes: [EMPTY_ATTRIBUTE('delegateExpression')],
    },
    {
      case: 'a listener with no event',
      on: 'Svc',
      children: `        <operaton:executionListener class="com.example.L" />`,
      detail: "an 'operaton:executionListener' has no event",
      notes: [
        'note: without an event there is no point in the lifecycle for it to fire at',
      ],
    },
    {
      case: 'an execution listener whose event is neither start nor end',
      on: 'Svc',
      children: `        <operaton:executionListener event="take" class="com.example.L" />`,
      detail:
        "an 'operaton:executionListener' has an event its position does not accept ('event=\"take\"')",
      notes: ["note: the events it accepts are 'start' or 'end'"],
    },
    {
      // Operaton parses a gateway's execution listeners as a scope's, which
      // admits only start and end.
      case: 'an execution listener on an exclusive gateway whose event is take',
      on: 'Gate',
      children: `        <operaton:executionListener event="take" class="com.example.L" />`,
      detail:
        "an 'operaton:executionListener' has an event its position does not accept ('event=\"take\"')",
      notes: ["note: the events it accepts are 'start' or 'end'"],
    },
    {
      case: 'a timeout task listener with no timer',
      on: 'Review',
      children: `        <operaton:taskListener event="timeout" class="com.example.L" />`,
      detail:
        "an 'operaton:taskListener' with 'event=\"timeout\"' carries no 'bpmn:timerEventDefinition'",
      notes: ['note: without one nothing would ever fire it'],
    },
    {
      // No listener binding: the timer is read before one is resolved.
      case: 'a timeout task listener with two timers, since a timeout has one due time',
      on: 'Review',
      children: `        <operaton:taskListener event="timeout">
          <bpmn:timerEventDefinition>
            <bpmn:timeDuration>PT8H</bpmn:timeDuration>
          </bpmn:timerEventDefinition>
          <bpmn:timerEventDefinition>
            <bpmn:timeDuration>PT1H</bpmn:timeDuration>
          </bpmn:timerEventDefinition>
        </operaton:taskListener>`,
      detail:
        "an 'operaton:taskListener' with 'event=\"timeout\"' carries 2 'bpmn:timerEventDefinition' children",
      notes: ['note: a timeout has one due time'],
    },
    {
      case: 'a second operaton:formData, since Element.elementNS throws on it',
      on: 'Review',
      children: [1, 2]
        .map(
          () => `        <operaton:formData>
          <operaton:formField id="f" type="string" />
        </operaton:formData>`,
        )
        .join('\n'),
      detail: "2 'operaton:formData' blocks",
      notes: [
        'note: Operaton fails the deployment on them ("Parsing exception: multiple elements with tag name \'formData\' found")',
      ],
    },
  ] as const)(
    '$case is refused, naming the shape and the element',
    async ({ on, children, detail, notes }) => {
      await expectExtensionRefusal(HOSTS[on](children), on, detail, notes);
    },
  );
});

describe('xmlToIr: task kinds', () => {
  it('a business rule task imports the whole decision binding', async () => {
    const { node, warnings } = await importOnly(
      oneNodeDoc('businessRuleTask', {
        attrs:
          'operaton:decisionRef="riskRating" ' +
          'operaton:decisionRefBinding="version" ' +
          'operaton:decisionRefVersion="3" ' +
          'operaton:mapDecisionResult="singleEntry" ' +
          'operaton:resultVariable="risk"',
      }),
      'serviceTask',
    );
    expect(warnings).toEqual([]);
    expect(node.element).toBe('businessRule');
    expect(node.binding).toEqual({
      kind: 'decision',
      decisionRef: 'riskRating',
      binding: { kind: 'version', version: '3' },
      mapDecisionResult: 'singleEntry',
    });
    expect(node.resultVariable).toBe('risk');
  });

  it.each([
    {
      title: 'a decision imports its tenant, text or an expression',
      attrs: 'operaton:decisionRefTenantId="${tenantId}"',
      binding: {
        kind: 'decision',
        decisionRef: 'riskRating',
        tenantId: '${tenantId}',
      },
      warnings: [],
    },
    {
      title: 'a decision imports a version tag binding with its tag',
      attrs:
        'operaton:decisionRefBinding="versionTag" operaton:decisionRefVersionTag="v3"',
      binding: {
        kind: 'decision',
        decisionRef: 'riskRating',
        binding: { kind: 'versionTag', versionTag: 'v3' },
      },
      warnings: [],
    },
    {
      title: 'a decision drops a version tag without the binding that reads it',
      attrs:
        'operaton:decisionRefBinding="latest" operaton:decisionRefVersionTag="v3"',
      binding: {
        kind: 'decision',
        decisionRef: 'riskRating',
        binding: { kind: 'latest' },
      },
      warnings: [
        "setting 'decisionRefVersionTag' on 'T' was not imported\n" +
          'note: it has no effect without \'decisionRefBinding="versionTag"\'',
      ],
    },
    {
      title: 'an empty decision tenant is dropped, since Operaton ignores it',
      attrs: 'operaton:decisionRefTenantId=""',
      binding: { kind: 'decision', decisionRef: 'riskRating' },
      warnings: [
        "setting 'decisionRefTenantId' on 'T' was not imported\n" +
          'note: Operaton ignores an empty tenant',
      ],
    },
  ])('$title', async ({ attrs, binding, warnings }) => {
    const imported = await importOnly(
      oneNodeDoc('businessRuleTask', {
        attrs: `operaton:decisionRef="riskRating" ${attrs}`,
      }),
      'serviceTask',
    );
    expect([
      imported.node.binding,
      imported.warnings.map((w) => w.message),
    ]).toEqual([binding, warnings]);
  });

  const KINDS = [
    ['task', '', 'plain task'],
    ['sendTask', 'operaton:class="com.example.Send"', 'send task'],
    ['receiveTask', '', 'receive task'],
    [
      'businessRuleTask',
      'operaton:decisionRef="riskRating"',
      'business rule task',
    ],
  ] as const;

  const ORDER_PAID_ROOT =
    '  <bpmn:message id="Msg_OrderPaid" name="OrderPaid" />\n';

  const receiveDoc = (attrs: string, roots = ''): string =>
    operatonDefs`${roots}  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
    <bpmn:receiveTask id="T" ${attrs} />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />
    <bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="E" />
  </bpmn:process>`;

  const boundaryDoc = (tag: string, attrs: string, definition: string) =>
    operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:${tag} id="T" ${attrs} />
    <bpmn:boundaryEvent id="B" attachedToRef="T">
      ${definition}
    </bpmn:boundaryEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />
    <bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="E" />`;

  it('a receive task with a messageRef imports the message name, and the root it uses is not reported as unreferenced', async () => {
    const { node, warnings } = await importOnly(
      receiveDoc('messageRef="Msg_OrderPaid"', ORDER_PAID_ROOT),
      'receiveTask',
    );
    expect(node.messageName).toBe('OrderPaid');
    expect(warnings).toEqual([]);
  });

  it.each(KINDS)(
    'an escalation boundary event on a bpmn:%s still refuses',
    async (tag, binding, noun) => {
      await expectEventRefusal(
        boundaryDoc(
          tag,
          binding,
          '<bpmn:escalationEventDefinition id="EscDef" />',
        ),
        'B',
        `an escalation boundary event attaches to 'T', a ${noun}`,
        [
          'note: Operaton only allows an escalation boundary on a subprocess, a call activity, or a user task',
        ],
      );
    },
  );

  const MANUAL_TASK_WARNING = {
    elementId: 'M1',
    category: 'rewritten',
    message:
      "manual task 'M1' imports as a plain step\n" +
      "note: token flow, waiting, listeners, async and job configuration are all unchanged, while history and Cockpit report its activity type as 'task' rather than 'manualTask'",
  };

  it('a manual task imports as a plain step, warning that history will report it as a task', async () => {
    const { node, warnings } = await importOnly(
      oneNodeDoc('manualTask', { id: 'M1', attrs: 'name="Sign off"' }),
      'task',
    );
    expect(node).toEqual({ kind: 'task', id: 'M1', name: 'Sign off' });
    expect(warnings).toEqual([MANUAL_TASK_WARNING]);
  });

  it('an intermediate throw with no definition (the Modeler milestone) imports as a plain step carrying its io mapping, prints and re-parses, warning that history will report it as a task', async () => {
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(
      oneNodeDoc('intermediateThrowEvent', {
        id: 'M',
        attrs: 'name="Milestone reached" operaton:asyncBefore="true"',
        children: extensionElements(
          ioBlock(
            '          <operaton:inputParameter name="note">reached</operaton:inputParameter>',
          ),
        ),
      }),
    );
    expect(byId(ir, 'M')).toEqual({
      kind: 'task',
      id: 'M',
      name: 'Milestone reached',
      asyncBefore: true,
      inputParameters: [ioParam('note', textValue('reached'))],
    });
    expect(warnings).toEqual([
      {
        elementId: 'M',
        category: 'rewritten',
        message:
          "intermediate throw event 'M' carries no event definition and imports as a plain step\n" +
          "note: Operaton runs both alike, but history reports the activity type 'task' instead of 'intermediateNoneThrowEvent'",
      },
    ]);

    const { source } = irToDsl([ir]);
    expect(source).toContain(
      'step M(label: "Milestone reached", asyncBefore: true)',
    );
    await expectParses(source);
  });
});

describe('xmlToIr: a block that can be given up', () => {
  const BLOCK_BODY = `      <bpmn:userTask id="Charge" />
      <bpmn:endEvent id="Booked" />
      <bpmn:sequenceFlow id="BF1" sourceRef="BStart" targetRef="Charge" />
      <bpmn:sequenceFlow id="BF2" sourceRef="Charge" targetRef="Booked" />
`;

  const CANCEL_END = `      <bpmn:endEvent id="GiveUp" name="Give up the booking">
        <bpmn:cancelEventDefinition id="GiveUpDef" />
      </bpmn:endEvent>
`;

  const cancelBoundary = (id = 'Boundary_Book_cancel', attrs = ''): string =>
    `    <bpmn:boundaryEvent id="${id}" attachedToRef="Book" ${attrs}>
      <bpmn:cancelEventDefinition id="${id}_Def" />
    </bpmn:boundaryEvent>
`;

  interface BlockOptions {
    tag?: string;
    attrs?: string;
    body?: string;
    beside?: string;
    doc?: XmlTag;
  }

  const blockDoc = ({
    tag = 'transaction',
    attrs = '',
    body = BLOCK_BODY,
    beside = '',
    doc: wrapper = operatonDoc,
  }: BlockOptions = {}): string =>
    wrapper`    <bpmn:startEvent id="S" />
    <bpmn:${tag} id="Book" ${attrs}>
      <bpmn:startEvent id="BStart" />
${body}    </bpmn:${tag}>
${beside}    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Book" />
    <bpmn:sequenceFlow id="F2" sourceRef="Book" targetRef="E" />`;

  const pairedDoc = (options: BlockOptions = {}): string =>
    blockDoc({
      body: BLOCK_BODY + CANCEL_END,
      beside: cancelBoundary(),
      ...options,
    });

  it.each([
    [
      'a cancel end directly inside a plain subprocess',
      blockDoc({ tag: 'subProcess', body: BLOCK_BODY + CANCEL_END }),
      'GiveUp',
      'an end event carries a cancel definition outside a block that can be given up\n' +
        "note: Operaton only accepts one directly inside a 'bpmn:transaction', and " +
        'refuses to deploy the file otherwise\n' +
        "help: move the end inside a 'bpmn:transaction', or take the cancel definition off it",
    ],
    [
      'a cancel boundary on a plain subprocess',
      blockDoc({ tag: 'subProcess', beside: cancelBoundary() }),
      'Boundary_Book_cancel',
      "a cancel boundary event attaches to 'Book', a subprocess\n" +
        "note: Operaton only allows a cancel boundary on a 'bpmn:transaction', " +
        'and refuses to deploy the file otherwise\n' +
        "help: attach it to a 'bpmn:transaction', or take the cancel definition off it",
    ],
    [
      'a second cancel boundary on the same block',
      pairedDoc({
        beside: cancelBoundary() + cancelBoundary('Boundary_Book_cancel2'),
      }),
      'Boundary_Book_cancel2',
      "a second cancel boundary event attaches to 'Book'\n" +
        'note: Operaton allows one cancel boundary per block and refuses to ' +
        'deploy a file with two\n' +
        'help: leave one cancel boundary event on the block',
    ],
  ])('%s refuses', async (_title, xml, elementId, detail) => {
    const e = await expectRefusal<UnsupportedEventFeatureError>(
      xmlToIr(xml),
      UnsupportedEventFeatureError,
    );
    expect(e.elementId).toBe(elementId);
    expect(e.message).toBe(
      `element '${elementId}' cannot be imported: ${detail}`,
    );
  });

  it.each([
    [
      'a cancel end with no cancel boundary on its block warns, naming the runtime failure',
      blockDoc({ body: BLOCK_BODY + CANCEL_END }),
      'Book',
      "block 'Book' has an end event that gives it up, but no cancel boundary event\n" +
        'note: Operaton deploys the file, then stops with an error the first time that end is reached\n' +
        "help: write 'on Book: cancel { ... }' beside the block to catch it",
      'carriedAsWritten',
    ],
    [
      'a cancel boundary on a block that never gives itself up warns, naming the unreachable path',
      blockDoc({ beside: cancelBoundary() }),
      'Boundary_Book_cancel',
      "cancel boundary event on 'Book' can never fire\n" +
        'note: it was imported, but nothing inside the block gives it up, so what follows the boundary can never run',
      'carriedAsWritten',
    ],
    [
      'a method on the block is dropped, since Operaton never reads it there',
      blockDoc({ attrs: 'method="##Store"' }),
      'Book',
      "attribute 'method' on 'Book' was not imported\n" +
        "note: Operaton does not read it on a 'bpmn:transaction', so the imported block runs exactly as the original document does",
      'unmappedConstruct',
    ],
    [
      'triggeredByEvent on the block is dropped, since Operaton runs it as an ordinary step',
      blockDoc({ attrs: 'triggeredByEvent="true"' }),
      'Book',
      "attribute 'triggeredByEvent' on 'Book' was not imported\n" +
        "note: Operaton ignores it on a 'bpmn:transaction' and runs the block as an ordinary step of the surrounding flow, so the imported block runs exactly as the original document does",
      'unmappedConstruct',
    ],
  ])('%s', async (_title, xml, elementId, message, category) => {
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(xml);
    const book = subProcess(ir, 'Book');
    expect(book.element).toBe('transaction');
    expect(book).not.toHaveProperty('method');
    expect(book).not.toHaveProperty('triggeredByEvent');
    expect(warnings).toEqual([{ elementId, category, message }]);
  });
});

describe('xmlToIr: an either-branch split', () => {
  const xorDoc = (gateway: string, routes: string): string =>
    bpmnDefs`  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
    ${gateway}
    <bpmn:userTask id="A" />
    <bpmn:userTask id="B" />
    <bpmn:userTask id="C" />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="f0" sourceRef="S" targetRef="G" />
${routes}
    <bpmn:sequenceFlow id="fAe" sourceRef="A" targetRef="E" />
    <bpmn:sequenceFlow id="fBe" sourceRef="B" targetRef="E" />
    <bpmn:sequenceFlow id="fCe" sourceRef="C" targetRef="E" />
  </bpmn:process>`;
  const route = (id: string, target: string, condition?: string): string =>
    condition === undefined
      ? `    <bpmn:sequenceFlow id="${id}" sourceRef="G" targetRef="${target}" />`
      : `    <bpmn:sequenceFlow id="${id}" sourceRef="G" targetRef="${target}">
      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">${condition}</bpmn:conditionExpression>
    </bpmn:sequenceFlow>`;

  it.each([
    [
      'no outgoing flow',
      '<bpmn:exclusiveGateway id="G" />',
      '',
      "Exclusive Gateway 'G' has no outgoing sequence flows.",
    ],
    [
      'one outgoing flow carrying a condition',
      '<bpmn:exclusiveGateway id="G" />',
      route('fA', 'A', '${a}'),
      "Exclusive Gateway 'G' has only one outgoing sequence flow ('fA'). " +
        'This is not allowed to have a condition.',
    ],
    [
      'a default carrying a condition',
      '<bpmn:exclusiveGateway id="G" default="fA" />',
      [route('fA', 'A', '${a}'), route('fB', 'B')].join('\n'),
      "Exclusive Gateway 'G' has outgoing sequence flow 'fA' which is the " +
        'default flow but has a condition too.',
    ],
    [
      'a default carrying an empty condition body, which the engine counts as a condition',
      '<bpmn:exclusiveGateway id="G" default="fA" />',
      [route('fA', 'A', ''), route('fB', 'B')].join('\n'),
      "Exclusive Gateway 'G' has outgoing sequence flow 'fA' which is the " +
        'default flow but has a condition too.',
    ],
  ])(
    'an exclusive gateway with %s refuses with the sentence Operaton fails the deployment with',
    async (_title, gateway, routes, detail) => {
      const e = await expectRefusal<UnsupportedGatewayShapeError>(
        xmlToIr(xorDoc(gateway, routes)),
        UnsupportedGatewayShapeError,
        detail,
      );
      expect([e.elementId, e.message]).toEqual([
        'G',
        "exclusive gateway 'G' cannot be imported\n" +
          `note: Operaton fails the deployment with "${detail}", so no running process exists to write back\n` +
          "help: give every route but the fallback a condition, and name the fallback in the gateway's 'default'",
      ]);
    },
  );
});

describe('xmlToIr: a fallback route named on a step', () => {
  const condition = (body: string): string =>
    `<bpmn:conditionExpression xsi:type="bpmn:tFormalExpression" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">${body}</bpmn:conditionExpression>`;

  const stepDoc = (element: string): string =>
    bpmnDefs`  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
${element}
    <bpmn:endEvent id="E1" />
    <bpmn:endEvent id="E2" />
    <bpmn:sequenceFlow id="F0" sourceRef="S" targetRef="Triage" />
    <bpmn:sequenceFlow id="F1" sourceRef="Triage" targetRef="E1">
      ${condition('${paid}')}
    </bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="F2" sourceRef="Triage" targetRef="E2">
      ${condition('${urgent}')}
    </bpmn:sequenceFlow>
  </bpmn:process>`;

  const once =
    '<bpmn:multiInstanceLoopCharacteristics><bpmn:loopCardinality>2</bpmn:loopCardinality></bpmn:multiInstanceLoopCharacteristics>';
  const loop = { cardinality: '2' };
  const repeated = (named: string, routes: boolean) => ({
    elementId: 'Triage',
    category: 'behaviourChanged',
    message:
      `repeated step 'Triage' names default flow '${named}' and can never complete\n` +
      'note: the engine fails each run on completion, since the routes belong to the repetition, ' +
      (routes
        ? `while the rebuilt process takes '${named}' as the fallback of a split after the step`
        : 'while the imported step names no fallback and completes'),
  });

  it.each<[string, string, object, object[]]>([
    [
      'a default naming a flow that enters the step is dropped with the warning handleNoTransitions earns it',
      '<bpmn:userTask id="Triage" default="F0" />',
      { kind: 'userTask', id: 'Triage' },
      [
        {
          elementId: 'Triage',
          category: 'unmappedConstruct',
          message:
            "attribute 'default' on 'Triage' was not imported\n" +
            "note: it names 'F0', which is not a route out of the step, so Operaton fails the step whenever no other route holds, and the imported step names no fallback",
        },
      ],
    ],
    [
      'a repeated step keeps a default naming its own route and warns that the engine never takes it',
      `<bpmn:userTask id="Triage" default="F2">${once}</bpmn:userTask>`,
      { kind: 'userTask', id: 'Triage', loop, defaultFlowId: 'F2' },
      [repeated('F2', true)],
    ],
    [
      'a repeated step drops a default naming no route of its own and warns that the original always fails',
      `<bpmn:userTask id="Triage" default="F0">${once}</bpmn:userTask>`,
      { kind: 'userTask', id: 'Triage', loop },
      [repeated('F0', false)],
    ],
  ])('%s', async (_title, element, node, warnings) => {
    const imported = await importOnly(stepDoc(`    ${element}`), 'userTask');
    expect(imported.node).toEqual(node);
    expect(imported.warnings).toEqual(warnings);
  });
});

describe('xmlToIr: a wait with several branches', () => {
  interface WaitOptions {
    attrs?: string;
    children?: string;
    branches?: readonly { id: string; element: string }[];
    roots?: string;
    beside?: string;
    extraFlows?: string;
    defs?: XmlTag;
  }

  const messageBranch = {
    id: 'OnPaid',
    element: `<bpmn:intermediateCatchEvent id="OnPaid">
      <bpmn:messageEventDefinition id="OnPaidDef" messageRef="Message_Pay" />
    </bpmn:intermediateCatchEvent>`,
  };

  const timerBranch = {
    id: 'OnLate',
    element: `<bpmn:intermediateCatchEvent id="OnLate">
      <bpmn:timerEventDefinition id="OnLateDef">
        <bpmn:timeDuration>P3D</bpmn:timeDuration>
      </bpmn:timerEventDefinition>
    </bpmn:intermediateCatchEvent>`,
  };

  const MESSAGE_ROOT =
    '  <bpmn:message id="Message_Pay" name="PaymentReceived" />\n';

  const waitDoc = ({
    attrs = '',
    children = '',
    branches = [messageBranch, timerBranch],
    roots = MESSAGE_ROOT,
    beside = '',
    extraFlows = '',
    defs = bpmnDefs,
  }: WaitOptions = {}): string =>
    defs`${roots}  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
    <bpmn:eventBasedGateway id="Wait" ${attrs}${
      children === ''
        ? ' />'
        : `>\n      ${children}\n    </bpmn:eventBasedGateway>`
    }
${branches.map((b) => `    ${b.element}\n`).join('')}${beside}    <bpmn:exclusiveGateway id="Merge" />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F_S" sourceRef="S" targetRef="Wait" />
${branches
  .map(
    (b) =>
      `    <bpmn:sequenceFlow id="F_${b.id}" sourceRef="Wait" targetRef="${b.id}" />\n` +
      `    <bpmn:sequenceFlow id="F_${b.id}_M" sourceRef="${b.id}" targetRef="Merge" />\n`,
  )
  .join(
    '',
  )}${extraFlows}    <bpmn:sequenceFlow id="F_Merge" sourceRef="Merge" targetRef="E" />
  </bpmn:process>`;

  const NOT_A_WAIT = [
    'note: every branch of a wait with several branches has to begin with something to wait for, and only a message, a timer, a signal or a condition counts as one here',
    'help: begin each branch with a message, timer, signal or condition to wait for, and put the steps that follow it inside that branch',
  ];

  it.each([
    [
      'a branch that does not begin with something to wait for',
      waitDoc({
        branches: [
          messageBranch,
          { id: 'Ship', element: '<bpmn:userTask id="Ship" />' },
        ],
      }),
      'Ship',
      "a branch of the wait 'Wait' leads to 'Ship', a user task",
      NOT_A_WAIT,
    ],
    [
      'a branch that leads straight into a bpmn:transaction, named "an attempt block"',
      waitDoc({
        branches: [
          timerBranch,
          {
            id: 'Attempt',
            element: `<bpmn:transaction id="Attempt">
      <bpmn:startEvent id="AttemptStart" />
      <bpmn:endEvent id="AttemptEnd" />
      <bpmn:sequenceFlow id="ASF1" sourceRef="AttemptStart" targetRef="AttemptEnd" />
    </bpmn:transaction>`,
          },
        ],
      }),
      'Attempt',
      "a branch of the wait 'Wait' leads to 'Attempt', an attempt block",
      NOT_A_WAIT,
    ],
    [
      'a branch reached by more than one path',
      waitDoc({
        beside: '    <bpmn:userTask id="Chase" />\n',
        extraFlows:
          '    <bpmn:sequenceFlow id="F_Chase" sourceRef="Chase" targetRef="OnPaid" />\n',
      }),
      'OnPaid',
      "'OnPaid' is reached by more than one path",
      [
        'note: a step inside a wait with several branches can only be reached through the wait that opens it',
        "help: leave 'OnPaid' with the one path into it that starts at 'Wait', and lead the rest elsewhere",
      ],
    ],
    [
      'a wait marked operaton:asyncAfter, naming the engine rule',
      waitDoc({ attrs: 'operaton:asyncAfter="true"', defs: operatonDefs }),
      'Wait',
      "'Wait' is marked 'asyncAfter'",
      [
        'note: Operaton refuses to deploy it on a wait with several branches, and reads its other job settings as written',
        "help: drop the 'asyncAfter' setting from 'Wait'",
      ],
    ],
  ] as const)('%s refuses', async (_title, xml, elementId, detail, notes) => {
    await expectEventRefusal(xml, elementId, detail, notes);
  });

  const unreadOnWait = (attr: string): ImportWarning => ({
    elementId: 'Wait',
    category: 'unmappedConstruct',
    message:
      `attribute '${attr}' on 'Wait' was not imported\n` +
      'note: Operaton does not read it on a wait with several branches, so the imported process runs exactly as the original document does',
  });

  it.each([
    ['instantiate="true" is reported', 'instantiate="true"', ['instantiate']],
    [
      'eventGatewayType="Parallel" is reported',
      'eventGatewayType="Parallel"',
      ['eventGatewayType'],
    ],
    [
      'gatewayDirection, and instantiate and eventGatewayType at their defaults, say nothing',
      'gatewayDirection="Diverging" instantiate="false" eventGatewayType="Exclusive"',
      [],
    ],
  ])('%s', async (_title, attrs, reported) => {
    const { warnings } = await xmlToIr(waitDoc({ attrs }));
    expect(warnings).toEqual(reported.map(unreadOnWait));
  });
});

describe('xmlToIr: error and message roots', () => {
  const rootsDoc = (roots: string, thrown?: string): string =>
    rootedDoc(
      roots,
      `    <bpmn:endEvent id="E">${thrown === undefined ? '' : `<bpmn:errorEventDefinition errorRef="${thrown}" />`}</bpmn:endEvent>
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />`,
      operatonDefs,
    );

  it.each([
    ['both messageless', '', '', undefined, { name: 'DUP', code: 'DUP' }],
    [
      'only the second carrying a message',
      '',
      'operaton:errorMessage="Oops"',
      undefined,
      { name: 'DUP', code: 'DUP', message: 'Oops' },
    ],
    [
      'only the thrown second carrying a message',
      '',
      'operaton:errorMessage="Oops"',
      'Error_B',
      { name: 'DUP', code: 'DUP', message: 'Oops' },
    ],
    [
      'agreeing on the message',
      'operaton:errorMessage="Oops"',
      'operaton:errorMessage="Oops"',
      'Error_A',
      { name: 'DUP', code: 'DUP', message: 'Oops' },
    ],
  ])(
    'two bpmn:Error roots sharing a code, %s, merge into one declaration',
    async (_shape, first, second, thrown, decl) => {
      const {
        processes: [ir],
        warnings,
      } = await xmlToIr(
        rootsDoc(
          `  <bpmn:error id="Error_A" errorCode="DUP" ${first} />\n` +
            `  <bpmn:error id="Error_B" errorCode="DUP" ${second} />\n`,
          thrown,
        ),
      );
      expect(ir.errorDecls).toEqual([decl]);
      expect(warnings).toEqual([]);
    },
  );

  // Only an error end event reads its root's message; a catch keeps the code.
  it('a root without a message that only a boundary catch refers to merges with the thrown root carrying one', async () => {
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(
      operatonDefs`  <bpmn:error id="ErrThrown" errorCode="E1" operaton:errorMessage="boom" />
  <bpmn:error id="ErrCaught" errorCode="E1" />
  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
    <bpmn:subProcess id="Sub">
      <bpmn:startEvent id="SS" />
      <bpmn:endEvent id="SE"><bpmn:errorEventDefinition errorRef="ErrThrown" /></bpmn:endEvent>
      <bpmn:sequenceFlow id="SF" sourceRef="SS" targetRef="SE" />
    </bpmn:subProcess>
    <bpmn:boundaryEvent id="B" attachedToRef="Sub"><bpmn:errorEventDefinition errorRef="ErrCaught" /></bpmn:boundaryEvent>
    <bpmn:endEvent id="E" />
    <bpmn:endEvent id="EB" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Sub" />
    <bpmn:sequenceFlow id="F2" sourceRef="Sub" targetRef="E" />
    <bpmn:sequenceFlow id="F3" sourceRef="B" targetRef="EB" />
  </bpmn:process>`,
    );
    expect([ir.errorDecls, warnings]).toEqual([
      [{ name: 'E1', code: 'E1', message: 'boom' }],
      [],
    ]);
  });

  it.each([
    [
      'an unnamed, unreferenced bpmn:message root',
      '  <bpmn:message id="M1" />\n',
      'M1',
      "message root 'M1' has no name and was not imported\n" +
        'note: without a name it cannot be keyed or represented in the script',
    ],
    [
      'an error root with no code',
      '  <bpmn:error id="Error_NoCode" name="NoCode" />\n',
      'Error_NoCode',
      "error root 'Error_NoCode' has no code and was not imported\n" +
        'note: without a code it cannot be keyed or represented in the script',
    ],
  ])(
    '%s warns that it cannot be keyed, and is dropped',
    async (_title, roots, id, message) => {
      const {
        processes: [ir],
        warnings,
      } = await xmlToIr(rootsDoc(roots));
      expect([ir.errorDecls, ir.escalationDecls, warnings]).toEqual([
        undefined,
        undefined,
        [{ elementId: id, category: 'unreferencedRoot', message }],
      ]);
    },
  );
});

describe('xmlToIr: a shape the engine deploys and then fails on every run is refused', () => {
  const task = (tag: string, attrs: string, children = ''): string =>
    oneNodeDoc(tag, { attrs, children });
  const formField = (fieldXml: string): string =>
    task('userTask', '', extensionElements(formOn(fieldXml)));
  const extension = (detail: string, ...notes: string[]) =>
    [
      `the Operaton extension content on 'T' cannot be imported: ${detail}`,
      ...notes,
    ].join('\n');
  const constraint = (
    name: string,
    field: string,
    detail: string,
    note: string,
  ) =>
    `constraint '${name}' on form field '${field}' of 'T' cannot be imported: ${detail}\nnote: ${note}`;
  const CALL_FORMS =
    "help: name a 'calledElement', and map variables with 'source' or 'sourceExpression' and 'target', or 'variables=\"all\"'";
  const CLASS_HOLDS_EXPRESSION =
    "note: Operaton loads the class by that literal name every time it runs and fails, since no class name contains '{'";
  type RefusalRow = [
    title: string,
    xml: string,
    errorClass: abstract new (...args: never[]) => UnsupportedConstructError,
    message: string,
  ];

  it.each<RefusalRow>([
    [
      'a class on a flow listener that is a template, which runs only when the flow is taken',
      operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F" sourceRef="S" targetRef="E">${extensionElements(
      '        <operaton:executionListener event="take" class="${x}" />',
    )}</bpmn:sequenceFlow>`,
      UnsupportedExtensionFormError,
      extension(
        "an 'operaton:executionListener' has 'class=\"${x}\"', a class name holding an expression",
        CLASS_HOLDS_EXPRESSION,
      ).replace("on 'T'", "on 'F'"),
    ],
    ...[
      ['an empty variable mapping class', 'operaton:variableMappingClass=""'],
      [
        'an empty variable mapping class beside a delegate expression, which the engine takes first',
        'operaton:variableMappingClass="" operaton:variableMappingDelegateExpression="${m}"',
      ],
    ].map(([title, attrs]): RefusalRow => [
      title,
      task('callActivity', `calledElement="x" ${attrs}`),
      UnsupportedCallActivityError,
      "call activity 'T' cannot be imported: 'operaton:variableMappingClass=\"\"', an empty class name\n" +
        'note: Operaton loads the class by name every time it runs and fails on an empty one\n' +
        CALL_FORMS,
    ]),
    [
      "a 'min' constraint on a string field",
      formField(`          <operaton:formField id="note" type="string">
${validation('              <operaton:constraint name="min" config="3" />')}
          </operaton:formField>`),
      UnsupportedFormFieldConstraintError,
      constraint(
        'min',
        'note',
        'it does not fit a string field',
        "'min' fits a number field alone, and Operaton refuses every value submitted to a string field",
      ),
    ],
    [
      "a 'minlength' constraint on a number field",
      formField(`          <operaton:formField id="amount" type="long">
${validation('              <operaton:constraint name="minlength" config="3" />')}
          </operaton:formField>`),
      UnsupportedFormFieldConstraintError,
      constraint(
        'minlength',
        'amount',
        'it does not fit a number field',
        "'minlength' fits a string field alone, and Operaton refuses every value submitted to a number field",
      ),
    ],
    [
      "a 'maxlength' bound that is not an integer",
      formField(`          <operaton:formField id="note" type="string">
${validation('              <operaton:constraint name="maxlength" config="3.5" />')}
          </operaton:formField>`),
      UnsupportedFormFieldConstraintError,
      constraint(
        'maxlength',
        'note',
        "its config '3.5' is not an integer",
        'Operaton parses its config as an integer on every submission',
      ),
    ],
    [
      'an enum default naming none of its values',
      formField(`          <operaton:formField id="plan" type="enum" defaultValue="zzz">
            <operaton:value id="basic" />
          </operaton:formField>`),
      UnsupportedExtensionFormError,
      extension(
        "form field 'plan' has the default 'zzz', which the engine cannot use",
        "note: it is none of the field's values, and Operaton refuses it on every render of the form",
      ),
    ],
    [
      'a decimal default on a number field',
      formField(
        '          <operaton:formField id="amount" type="long" defaultValue="1.5" />',
      ),
      UnsupportedExtensionFormError,
      extension(
        "form field 'amount' has the default '1.5', which the engine cannot use",
        'note: Operaton parses it as an integer on every render of the form, and it is not one',
      ),
    ],
    [
      'an ISO default on a date field with no pattern',
      formField(
        '          <operaton:formField id="due" type="date" defaultValue="2026-01-01" />',
      ),
      UnsupportedExtensionFormError,
      extension(
        "form field 'due' has the default '2026-01-01', which the engine cannot use",
        "note: Operaton parses it under its own 'dd/MM/yyyy' on every render of the form, since the field has no pattern, and an ISO date does not fit it",
      ),
    ],
  ])('%s is refused', async (_title, xml, errorClass, message) => {
    const err = await expectRefusal(xmlToIr(xml), errorClass);
    expect(err.message).toBe(message);
  });

  const printedErrors = async (ir: BpmnProcess) =>
    (await validate(irToDsl([ir]).source)).diagnostics
      .filter((d) => d.severity === 1)
      .map((d) => d.message);

  it.each([
    [
      'a word default on a boolean field, which the printed script warns on',
      formField(
        '          <operaton:formField id="flag" type="boolean" defaultValue="maybe" />',
      ),
      [
        "the engine cannot use default 'maybe' on form field 'flag' of 'T' as written\n" +
          'note: Operaton reads this text as false on every render of the form, so the printed script draws a warning at the field',
      ],
    ],
    [
      'a default on an enum field with no values, which the printed script warns on',
      formField(
        '          <operaton:formField id="plan" type="enum" defaultValue="zzz" />',
      ),
      [
        "the engine cannot use default 'zzz' on form field 'plan' of 'T' as written\n" +
          "note: it is none of the field's values, and Operaton refuses it on every render of the form, so the printed script draws a warning at the field",
      ],
    ],
    [
      'a delegate expression that is a template',
      task('serviceTask', 'operaton:delegateExpression="${bean}"'),
      [],
    ],
    [
      'a class name with a dollar sign',
      task('serviceTask', 'operaton:class="com.example.Outer$Inner"'),
      [],
    ],
    [
      'a due date that is a partial or one-digit date, or a date with a template inside',
      task(
        'userTask',
        'operaton:dueDate="2020-12-3" operaton:followUpDate="2020-${m}-01"',
      ),
      [],
    ],
    [
      'a due date with a lowercase time separator and a follow-up date that is a time alone, both of which Joda reads',
      task(
        'userTask',
        'operaton:dueDate="2020-12-03t10:00" operaton:followUpDate="T10:00"',
      ),
      [],
    ],
    [
      'a number field default with a leading plus sign, which Long.valueOf reads',
      formField(
        '          <operaton:formField id="n" type="long" defaultValue="+5" />',
      ),
      [],
    ],
    [
      'a number field default with text before its template',
      formField(
        '          <operaton:formField id="n" type="long" defaultValue="1${days}" />',
      ),
      [],
    ],
    [
      'a due date period holding a template',
      task(
        'userTask',
        'operaton:dueDate="P${days}D" operaton:followUpDate="${later}"',
      ),
      [],
    ],
  ])(
    '%s is carried, and the printed script draws no error',
    async (_title, xml, messages) => {
      const {
        processes: [ir],
        warnings,
      } = await xmlToIr(xml);
      expect([warnings.map((w) => w.message), await printedErrors(ir)]).toEqual(
        [messages, []],
      );
    },
  );
});

describe('xmlToIr: an element that fails every time it runs is refused with its own class', () => {
  const esc = (text: string): string =>
    text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const shown = (text: string): string => text.replace(/\n/g, '\\n');
  const task = (tag: string, attrs: string, children = ''): string =>
    oneNodeDoc(tag, { attrs, children });
  const listener = (tag: string, kind: string, attrs: string): string =>
    task(
      tag,
      '',
      extensionElements(
        `        <operaton:${kind} event="${kind === 'taskListener' ? 'create' : 'start'}" ${attrs} />`,
      ),
    );
  const messageThrow = (
    kind: 'intermediateThrowEvent' | 'endEvent',
    attrs: string,
  ): string =>
    operatonDefs`  <bpmn:message id="M" name="m" />
  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
    <bpmn:${kind} id="T"><bpmn:messageEventDefinition messageRef="M" ${attrs} /></bpmn:${kind}>
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />
    ${kind === 'endEvent' ? '' : '<bpmn:endEvent id="E" /><bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="E" />'}
  </bpmn:process>`;

  const conditionDef = (body: string): string =>
    `<bpmn:conditionalEventDefinition><bpmn:condition>${esc(body)}</bpmn:condition></bpmn:conditionalEventDefinition>`;
  // `S -> B -> E`; after a gateway, `S -> X` with `B` and a timer `A` as its branches.
  const conditionalCatch = (body: string, afterGateway = false): string =>
    afterGateway
      ? operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:eventBasedGateway id="X" />
    <bpmn:intermediateCatchEvent id="B">${conditionDef(body)}</bpmn:intermediateCatchEvent>
    <bpmn:intermediateCatchEvent id="A"><bpmn:timerEventDefinition><bpmn:timeDuration>PT1M</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:intermediateCatchEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="X" />
    <bpmn:sequenceFlow id="F2" sourceRef="X" targetRef="B" />
    <bpmn:sequenceFlow id="F3" sourceRef="X" targetRef="A" />
    <bpmn:sequenceFlow id="F4" sourceRef="B" targetRef="E" />
    <bpmn:sequenceFlow id="F5" sourceRef="A" targetRef="E" />`
      : oneNodeDoc('intermediateCatchEvent', {
          id: 'B',
          children: conditionDef(body),
        });
  const conditionalBoundary = (body: string): string =>
    operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:userTask id="T" />
    <bpmn:boundaryEvent id="B" attachedToRef="T">${conditionDef(body)}</bpmn:boundaryEvent>
    <bpmn:endEvent id="E" />
    <bpmn:endEvent id="E2" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />
    <bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="E" />
    <bpmn:sequenceFlow id="F3" sourceRef="B" targetRef="E2" />`;
  const conditionalHandlerStart = (body: string): string =>
    handlerDoc(conditionDef(body), { id: 'B' });
  const conditionalProcessStart = (body: string): string =>
    operatonDoc`    <bpmn:startEvent id="B">${conditionDef(body)}</bpmn:startEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="B" targetRef="E" />`;
  // A service task repeated `cardinality` times, or over `collection`.
  const repetition = (
    body: string,
    {
      cardinality,
      collection,
      sequential = false,
    }: { cardinality?: string; collection?: string; sequential?: boolean },
  ): string =>
    task(
      'serviceTask',
      'operaton:expression="${true}"',
      `<bpmn:multiInstanceLoopCharacteristics${sequential ? ' isSequential="true"' : ''}${collection === undefined ? '' : ` operaton:collection="${collection}"`}>${cardinality === undefined ? '' : `<bpmn:loopCardinality>${cardinality}</bpmn:loopCardinality>`}<bpmn:completionCondition>${esc(body)}</bpmn:completionCondition></bpmn:multiInstanceLoopCharacteristics>`,
    );
  const TIMEOUT_TIMER =
    '<bpmn:timerEventDefinition><bpmn:timeDuration>PT8H</bpmn:timeDuration></bpmn:timerEventDefinition>';
  // A user task with one task listener per `[event, attributes]` pair.
  const listenersOn = (
    pairs: [event: string, attrs: string][],
    taskAttrs = '',
  ): string =>
    task(
      'userTask',
      taskAttrs,
      extensionElements(
        pairs
          .map(
            ([event, attrs]) =>
              `        <operaton:taskListener event="${event}" ${attrs}>${event === 'timeout' ? TIMEOUT_TIMER : ''}</operaton:taskListener>`,
          )
          .join('\n'),
      ),
    );
  const listenerOn = (event: string, attrs: string, taskAttrs = ''): string =>
    listenersOn([[event, attrs]], taskAttrs);

  type TextShape = 'without-opener' | 'text-around-template' | 'empty';
  const TEXT_TAIL = 'so the engine reads it as a string';
  const conditionNote = (what: string, shape: TextShape, body: string) =>
    `note: its ${what} ` +
    {
      'without-opener': `'${shown(body)}' has no '\${' or '#{' opener`,
      'text-around-template': `'${shown(body)}' has text around a template`,
      empty: 'is empty',
    }[shape] +
    `, ${TEXT_TAIL}, and a condition must give true or false`;

  interface Row {
    title: string;
    xml: string;
    shape: AlwaysFailingShape;
    elementId: string;
    subject: string;
    note: string;
  }

  // The element that carries the condition, per slot, in a model that runs it.
  interface Slot {
    name: string;
    kind: 'flow' | 'conditional-event' | 'completion';
    elementId: string;
    subject: string;
    what: string;
    xml: (body: string) => string;
  }
  const SLOTS: Slot[] = [
    {
      name: 'a flow out of an exclusive gateway',
      kind: 'flow',
      elementId: 'F2',
      subject: "flow 'F2'",
      what: 'condition',
      xml: (body) =>
        operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:exclusiveGateway id="X" />
    <bpmn:userTask id="T" />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="X" />
    <bpmn:sequenceFlow id="F2" sourceRef="X" targetRef="T">
      <bpmn:conditionExpression>${esc(body)}</bpmn:conditionExpression>
    </bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="F3" sourceRef="X" targetRef="E" />
    <bpmn:sequenceFlow id="F4" sourceRef="T" targetRef="E" />`,
    },
    {
      name: 'an intermediate conditional catch',
      kind: 'conditional-event',
      elementId: 'B',
      subject: "conditional event 'B'",
      what: 'condition',
      xml: (body) => conditionalCatch(body),
    },
    {
      name: 'a conditional boundary event',
      kind: 'conditional-event',
      elementId: 'B',
      subject: "conditional event 'B'",
      what: 'condition',
      xml: (body) => conditionalBoundary(body),
    },
    {
      name: 'the conditional start of an event sub-process',
      kind: 'conditional-event',
      elementId: 'HStart',
      subject: "conditional event 'HStart'",
      what: 'condition',
      xml: (body) => conditionalHandlerStart(body),
    },
    {
      name: 'a completion condition on two sequential runs',
      kind: 'completion',
      elementId: 'T',
      subject: "the repetition of 'T'",
      what: 'completion condition',
      xml: (body) => repetition(body, { cardinality: '2', sequential: true }),
    },
  ];

  type Outcome = TextShape | 'carried' | 'rewritten';
  const BODIES: [title: string, body: string, outcome: Outcome][] = [
    ['a comparison after a template', '${a} == "true"', 'text-around-template'],
    [
      'two templates joined by an operator',
      '${a}&&${b}',
      'text-around-template',
    ],
    ['a composite opening with `#{`', '#{a} && ${b}', 'text-around-template'],
    ['text before a template', 'LastAction=${x}', 'text-around-template'],
    ['an escaped opener', '\\${x}', 'text-around-template'],
    ['braces without an opener', '{a < 4}', 'without-opener'],
    ['a space between the hash and the brace', '# {x}', 'without-opener'],
    ['a comparison without an opener', 'a > 1', 'without-opener'],
    ['an empty body', '', 'empty'],
    ['one `${...}` template', '${a > 1}', 'carried'],
    ['one `#{...}` template', '#{a > 1}', 'rewritten'],
  ];
  // The engine trims a flow or event condition by Java's rule (up to U+0020)
  // and reads a completion condition as written.
  const PADDED: Record<Slot['kind'], [string, string, Outcome][]> = {
    flow: [
      ['a template padded with whitespace', ' ${a > 1}\n', 'carried'],
      ['whitespace alone', '  ', 'empty'],
      [
        'a no-break space before a template',
        ' ${a > 1}',
        'text-around-template',
      ],
    ],
    'conditional-event': [
      ['a template padded with whitespace', ' ${a > 1}\n', 'carried'],
      ['whitespace alone', '  ', 'empty'],
      [
        'a no-break space before a template',
        ' ${a > 1}',
        'text-around-template',
      ],
    ],
    completion: [
      [
        'a template padded with whitespace',
        ' ${a > 1}\n',
        'text-around-template',
      ],
      // moddle hands over no text for a whitespace-only body.
      ['whitespace alone', '  ', 'empty'],
    ],
  };

  const conditionRows = SLOTS.flatMap((slot) =>
    [...BODIES, ...PADDED[slot.kind]].flatMap(([title, body, outcome]) =>
      outcome === 'carried' || outcome === 'rewritten'
        ? []
        : [
            {
              title: `${title} in ${slot.name}`,
              xml: slot.xml(body),
              shape: `${slot.kind}-condition-${outcome}` as const,
              elementId: slot.elementId,
              subject: slot.subject,
              note: conditionNote(slot.what, outcome, body),
            } satisfies Row,
          ],
    ),
  );

  const DELEGATE = 'delegate-expression-not-one-template' as const;
  const delegateNote = (what: string, text: string) =>
    `note: its ${what} '${text}' is not one template, so the engine evaluates it to text, and text cannot run as a delegate`;
  const withProperty = (property: string): string =>
    task('userTask', '', property);
  const dateNote = (attr: string, text: string) =>
    `note: 'operaton:${attr}="${text}"' is not a period, an ISO date-time, or an expression, so the engine cannot read it when it creates the task`;

  const rows: Row[] = [
    ...conditionRows,
    {
      title: 'a delegate expression on a service task that is plain text',
      xml: task('serviceTask', 'operaton:delegateExpression="myBean"'),
      shape: DELEGATE,
      elementId: 'T',
      subject: "service task 'T'",
      note: delegateNote('delegate expression', 'myBean'),
    },
    {
      title:
        'a delegate expression on a send task with text before its template',
      xml: task('sendTask', 'operaton:delegateExpression="a${b}"'),
      shape: DELEGATE,
      elementId: 'T',
      subject: "send task 'T'",
      note: delegateNote('delegate expression', 'a${b}'),
    },
    {
      title:
        'an empty delegate expression on a send task, which the engine runs as an empty expression',
      xml: task('sendTask', 'operaton:delegateExpression=""'),
      shape: DELEGATE,
      elementId: 'T',
      subject: "send task 'T'",
      note: delegateNote('delegate expression', ''),
    },
    {
      title:
        'an empty delegate expression on a business rule task with no decision',
      xml: task('businessRuleTask', 'operaton:delegateExpression=""'),
      shape: DELEGATE,
      elementId: 'T',
      subject: "business rule task 'T'",
      note: delegateNote('delegate expression', ''),
    },
    {
      title:
        'a delegate expression on an intermediate message throw that is plain text',
      xml: messageThrow(
        'intermediateThrowEvent',
        'operaton:delegateExpression="bean"',
      ),
      shape: DELEGATE,
      elementId: 'T',
      subject: "thrown message 'T'",
      note: delegateNote('delegate expression', 'bean'),
    },
    {
      title: 'an empty delegate expression on a message end event',
      xml: messageThrow('endEvent', 'operaton:delegateExpression=""'),
      shape: DELEGATE,
      elementId: 'T',
      subject: "thrown message 'T'",
      note: delegateNote('delegate expression', ''),
    },
    {
      title:
        'a delegate expression on an execution listener that is plain text',
      xml: listener('task', 'executionListener', 'delegateExpression="bean"'),
      shape: DELEGATE,
      elementId: 'T',
      subject: "the execution listener on 'T'",
      note: delegateNote('delegate expression', 'bean'),
    },
    {
      title: 'an empty delegate expression on a task listener',
      xml: listener('userTask', 'taskListener', 'delegateExpression=""'),
      shape: DELEGATE,
      elementId: 'T',
      subject: "the task listener on 'T'",
      note: delegateNote('delegate expression', ''),
    },
    {
      title:
        'a variable mapping delegate expression on a call activity that is plain text',
      xml: task(
        'callActivity',
        'calledElement="x" operaton:variableMappingDelegateExpression="bean"',
      ),
      shape: DELEGATE,
      elementId: 'T',
      subject: "call activity 'T'",
      note: delegateNote('variable mapping delegate expression', 'bean'),
    },
    ...['', '  '].map((name): Row => ({
      title: `a task listener class of "${name}", which the engine cannot load`,
      xml: listener('userTask', 'taskListener', `class="${name}"`),
      shape: 'task-listener-blank-class',
      elementId: 'T',
      subject: "the task listener on 'T'",
      note: 'note: its class is blank, so the engine cannot load it',
    })),
    ...(
      [
        ['complete', ''],
        ['assignment', 'operaton:assignee="kermit"'],
      ] as const
    ).map(([event, taskAttrs]): Row => ({
      title: `a task listener with a blank class on '${event}'${taskAttrs === '' ? '' : ' of a task with a fixed assignee'}`,
      xml: listenerOn(event, 'class=" "', taskAttrs),
      shape: 'task-listener-blank-class',
      elementId: 'T',
      subject: "the task listener on 'T'",
      note: 'note: its class is blank, so the engine cannot load it',
    })),
    ...[
      [
        'a service task',
        task('serviceTask', 'operaton:class="${pkg}.Worker"'),
        "service task 'T'",
        '${pkg}.Worker',
      ],
      [
        'a business rule task',
        task('businessRuleTask', 'operaton:class="com.#{pkg}.Rules"'),
        "business rule task 'T'",
        'com.#{pkg}.Rules',
      ],
      [
        'a variable mapping class on a call activity',
        task(
          'callActivity',
          'calledElement="x" operaton:variableMappingClass="${pkg}.Mapper"',
        ),
        "call activity 'T'",
        '${pkg}.Mapper',
      ],
      [
        'an execution listener on start',
        listener('task', 'executionListener', 'class="${x}"'),
        "the execution listener on 'T'",
        '${x}',
      ],
      [
        'an execution listener on end',
        task(
          'userTask',
          '',
          extensionElements(
            '        <operaton:executionListener event="end" class="${x}" />',
          ),
        ),
        "the execution listener on 'T'",
        '${x}',
      ],
      [
        'a thrown message',
        operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:endEvent id="T">
      <bpmn:messageEventDefinition operaton:class="\${bean}" />
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />`,
        "thrown message 'T'",
        '${bean}',
      ],
      [
        "a task listener on 'create'",
        listenerOn('create', 'class="${bean}"'),
        "the task listener on 'T'",
        '${bean}',
      ],
      [
        "a task listener on 'complete'",
        listenerOn('complete', 'class="#{bean}"'),
        "the task listener on 'T'",
        '#{bean}',
      ],
      [
        "a task listener on 'assignment' of a task with a fixed assignee",
        listenerOn(
          'assignment',
          'class="${bean}"',
          'operaton:assignee="kermit"',
        ),
        "the task listener on 'T'",
        '${bean}',
      ],
    ].map(([title, xml, subject, className]): Row => ({
      title: `a class name holding an expression on ${title}`,
      xml,
      shape: 'class-name-holding-expression',
      elementId: 'T',
      subject,
      note: `note: its class name '${className}' holds an expression, and the engine loads the class by that literal name, so it finds none`,
    })),
    {
      title:
        'a completion condition that is text on a parallel repetition of one run',
      xml: repetition('ok', { cardinality: '1' }),
      shape: 'completion-condition-without-opener',
      elementId: 'T',
      subject: "the repetition of 'T'",
      note: conditionNote('completion condition', 'without-opener', 'ok'),
    },
    {
      title: 'a property with a starting value and no dst',
      xml: withProperty('<bpmn:property name="n" operaton:src="a" />'),
      shape: 'task-property-without-dst',
      elementId: 'T',
      subject: "property 'n' on 'T'",
      note: "note: the engine writes the starting value under the name in 'dst' alone, so the task fails each time it starts",
    },
    {
      title: 'a property that links a variable and names no src',
      xml: withProperty(
        '<bpmn:property name="n" operaton:link="a" operaton:dst="d" />',
      ),
      shape: 'task-property-link-without-src',
      elementId: 'T',
      subject: "property 'n' on 'T'",
      note: "note: 'link' copies the variable named in 'src', so without it the task fails each time it starts",
    },
    ...[
      ['a due date that is a word', 'dueDate', 'soon'],
      ['an empty due date, which the engine still evaluates', 'dueDate', ''],
      [
        'a follow-up date with a space before its period',
        'followUpDate',
        ' P3D',
      ],
    ].map(([title, attr, text]): Row => ({
      title,
      xml: task('userTask', `operaton:${attr}="${text}"`),
      shape: 'task-date-unreadable',
      elementId: 'T',
      subject: "user task 'T'",
      note: dateNote(attr, text),
    })),
    {
      title: 'a task priority that is a word',
      xml: task('userTask', 'operaton:priority="high"'),
      shape: 'task-priority-not-a-number',
      elementId: 'T',
      subject: "user task 'T'",
      note: 'note: \'operaton:priority="high"\' is not a whole number or an expression, so the engine cannot read it when it creates the task',
    },
    {
      title: 'a task priority with a letter before its template',
      xml: task('userTask', 'operaton:priority="n${a}"'),
      shape: 'task-priority-not-a-number',
      elementId: 'T',
      subject: "user task 'T'",
      note: 'note: \'operaton:priority="n${a}"\' has text around a template, so the engine reads it as a string that is not a whole number',
    },
    ...[' ${n} ', '#{n}\n', '${n} runs'].map((body): Row => ({
      title: `a loop count with text around its template (${shown(body)})`,
      xml: task(
        'userTask',
        '',
        `<bpmn:multiInstanceLoopCharacteristics><bpmn:loopCardinality>${body}</bpmn:loopCardinality></bpmn:multiInstanceLoopCharacteristics>`,
      ),
      shape: 'loop-cardinality-text-around-template',
      elementId: 'T',
      subject: "the repetition of 'T'",
      note: `note: its number of runs '${shown(body)}' has text around a template, so the engine reads it as a string that is not a whole number`,
    })),
    {
      title: 'a transaction with no start event',
      xml: bpmnDoc`    <bpmn:startEvent id="S" />
    <bpmn:transaction id="Sub">
      <bpmn:userTask id="In" />
      <bpmn:endEvent id="SubEnd" />
      <bpmn:sequenceFlow id="SF1" sourceRef="In" targetRef="SubEnd" />
    </bpmn:transaction>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Sub" />
    <bpmn:sequenceFlow id="F2" sourceRef="Sub" targetRef="E" />`,
      shape: 'transaction-without-start',
      elementId: 'Sub',
      subject: "transaction 'Sub'",
      note: 'note: it has no start event, so the engine finds no first step to run on entering it',
    },
  ];

  it.each(rows)(
    '$title is refused as an element that fails every time it runs',
    async ({ xml, shape, elementId, subject, note }) => {
      const err = await expectRefusal<ElementFailsEveryRunError>(
        xmlToIr(xml),
        ElementFailsEveryRunError,
      );
      expect([err.shape, err.elementId, err.message]).toEqual([
        shape,
        elementId,
        `the model deploys, but ${subject} fails every time it runs\n${note}`,
      ]);
      expect(err).toBeInstanceOf(UnsupportedConstructError);
    },
  );

  it('every shape the list names is refused by some row, and no row names another', async () => {
    const shapes = await Promise.all(
      rows.map((row) =>
        xmlToIr(row.xml).then(
          () => undefined,
          (err: unknown) =>
            err instanceof ElementFailsEveryRunError ? err.shape : undefined,
        ),
      ),
    );
    expect([...new Set(shapes)].sort()).toEqual(
      [...ALWAYS_FAILING_SHAPES].sort(),
    );
  });

  const printedErrors = async (ir: BpmnProcess) =>
    (await validate(irToDsl([ir]).source)).diagnostics
      .filter((d) => d.severity === 1)
      .map((d) => d.message);

  it.each(
    SLOTS.flatMap((slot) =>
      [...BODIES, ...PADDED[slot.kind]].flatMap(([title, body, outcome]) =>
        outcome === 'carried' || outcome === 'rewritten'
          ? [{ slot, title: `${title} in ${slot.name}`, body, outcome }]
          : [],
      ),
    ),
  )(
    '$title is carried, and the printed script draws no error',
    async ({ slot, body, outcome }) => {
      const {
        processes: [ir],
        warnings,
      } = await xmlToIr(slot.xml(body));
      expect(warnings).toEqual(
        outcome === 'rewritten'
          ? [
              {
                elementId: slot.elementId,
                category: 'rewritten',
                message: `'#{' on '${slot.elementId}' is written back as '\${'\nnote: Operaton evaluates both openers the same way`,
              },
            ]
          : [],
      );
      expect(await printedErrors(ir)).toEqual([]);
    },
  );

  // Positions where the engine never reads the flow's condition, so a bad one
  // there is imported as before.
  const FORK_TAIL = `    <bpmn:userTask id="A" />
    <bpmn:userTask id="B" />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="X" />`;
  const cond = (id: string, target: string, body?: string): string =>
    body === undefined
      ? `<bpmn:sequenceFlow id="${id}" sourceRef="X" targetRef="${target}" />`
      : `<bpmn:sequenceFlow id="${id}" sourceRef="X" targetRef="${target}"><bpmn:conditionExpression>${esc(body)}</bpmn:conditionExpression></bpmn:sequenceFlow>`;
  const waits = `<bpmn:intermediateCatchEvent id="A"><bpmn:timerEventDefinition><bpmn:timeDuration>PT1M</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:intermediateCatchEvent>
    <bpmn:intermediateCatchEvent id="B"><bpmn:timerEventDefinition><bpmn:timeDuration>PT1M</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:intermediateCatchEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="X" />`;
  const ENDS = `<bpmn:sequenceFlow id="F4" sourceRef="A" targetRef="E" />
    <bpmn:sequenceFlow id="F5" sourceRef="B" targetRef="E" />`;
  const UNREAD: [title: string, xml: (body: string) => string][] = [
    [
      'a flow out of a parallel gateway',
      (body) =>
        operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:parallelGateway id="X" />
    ${FORK_TAIL}
    ${cond('F2', 'A', body)}
    ${cond('F3', 'B')}
    ${ENDS}`,
    ],
    [
      'a flow out of an event-based gateway',
      (body) =>
        operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:eventBasedGateway id="X" />
    ${waits}
    ${cond('F2', 'A', body)}
    ${cond('F3', 'B')}
    ${ENDS}`,
    ],
    [
      'the default flow of a step',
      (body) =>
        operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:userTask id="X" default="F2" />
    ${FORK_TAIL}
    ${cond('F2', 'A', body)}
    ${cond('F3', 'B', '${go}')}
    ${ENDS}`,
    ],
    [
      'a flow after an unconditioned route of an exclusive gateway',
      (body) =>
        operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:exclusiveGateway id="X" />
    ${FORK_TAIL}
    ${cond('F3', 'B')}
    ${cond('F2', 'A', body)}
    ${ENDS}`,
    ],
    [
      'a flow after a route of an exclusive gateway that always holds',
      (body) =>
        operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:exclusiveGateway id="X" />
    ${FORK_TAIL}
    ${cond('F3', 'B', ' ${ true } ')}
    ${cond('F2', 'A', body)}
    ${ENDS}`,
    ],
  ];
  const BARE_WARNING = {
    elementId: 'F2',
    category: 'behaviourChanged',
    message:
      "condition on 'F2' is the bare text 'ok' and is rewritten as an expression\n" +
      "note: it has no '${...}' or '#{...}' opener, so the engine reads it as a literal string, and Operaton fails with \"condition expression returns non-Boolean\" whenever it runs, while the script writes it inside '${...}', which evaluates it",
  };
  const EMPTY_WARNING = {
    elementId: 'F2',
    category: 'behaviourChanged',
    message:
      "condition on 'F2' has an empty body and was dropped\n" +
      'note: Operaton reads it as a string and fails the flow on every run ("condition expression returns non-Boolean"), and the flow was imported with no condition',
    engineReads: true,
  };

  it.each(
    UNREAD.flatMap(([title, xml]) => [
      {
        title: `${title}, a body without an opener`,
        xml: xml('ok'),
        warnings: [BARE_WARNING],
      },
      {
        title: `${title}, an empty body`,
        xml: xml(''),
        warnings: [EMPTY_WARNING],
      },
    ]),
  )(
    '$title is imported with the warning it drew before',
    async ({ xml, warnings }) => {
      expect((await xmlToIr(xml)).warnings).toEqual(warnings);
    },
  );

  it.each(UNREAD)(
    '%s keeps its earlier refusal for text around a template',
    async (_title, xml) => {
      const err = await expectRefusal(
        xmlToIr(xml('${a} == 1')),
        UnsupportedConditionExpressionError,
      );
      expect(err.message).toBe(
        "condition on 'F2' cannot be imported: its body '${a} == 1' has text around a template\n" +
          'note: the engine evaluates it to a string, and Operaton fails with "condition expression returns non-Boolean" whenever it runs',
      );
    },
  );

  // Positions where the engine reads the text only on some runs, or never:
  // the refusal stays the ordinary one.
  const TEXT_BODY = '${a} == 1';
  const AROUND = "its body '${a} == 1' has text around a template";
  const unevaluatedEvent = (id: string): string =>
    `element '${id}' cannot be imported: ${AROUND}\n` +
    'note: the engine evaluates it to a string, and Operaton fails with "condition expression returns non-Boolean" whenever it runs';
  const unevaluatedCompletion =
    `repetition on 'T' cannot be imported: ${AROUND}\n` +
    'note: the engine evaluates it to a string, and Operaton fails whenever it evaluates it';
  const unevaluatedListener = (detail: string, note: string): string =>
    `the Operaton extension content on 'T' cannot be imported: an 'operaton:taskListener' has ${detail}\nnote: ${note}`;
  const BLANK_CLASS = unevaluatedListener(
    `'class=" "', a blank class name`,
    'Operaton loads the class by name every time it runs and fails on a blank one',
  );
  const TEXT_DELEGATE = unevaluatedListener(
    `'delegateExpression="bean"', which is not one expression`,
    'the engine evaluates it to text every time it runs and refuses text as a delegate',
  );
  const ordinaryRows: [
    title: string,
    xml: string,
    errorClass: abstract new (...args: never[]) => UnsupportedConstructError,
    message: string,
  ][] = [
    [
      'a completion condition on a sequential repetition of one run, which never reads it',
      repetition(TEXT_BODY, { cardinality: '1', sequential: true }),
      UnsupportedLoopCharacteristicsError,
      unevaluatedCompletion,
    ],
    [
      'a completion condition on a sequential repetition over a collection, whose size is unknown',
      repetition(TEXT_BODY, { collection: 'lines', sequential: true }),
      UnsupportedLoopCharacteristicsError,
      unevaluatedCompletion,
    ],
    [
      'a completion condition on a parallel repetition over a collection',
      repetition(TEXT_BODY, { collection: 'lines' }),
      UnsupportedLoopCharacteristicsError,
      unevaluatedCompletion,
    ],
    [
      'a completion condition on a sequential repetition counted by an expression, which may give one',
      repetition(TEXT_BODY, { cardinality: '${n}', sequential: true }),
      UnsupportedLoopCharacteristicsError,
      unevaluatedCompletion,
    ],
    [
      'a conditional start of the process, which the engine never evaluates when the process starts by key',
      conditionalProcessStart(TEXT_BODY),
      UnsupportedEventFeatureError,
      unevaluatedEvent('B'),
    ],
    [
      'a conditional catch after an event-based gateway, whose branches the engine evaluates in an order the document does not fix',
      conditionalCatch(TEXT_BODY, true),
      UnsupportedEventFeatureError,
      unevaluatedEvent('B'),
    ],
    [
      "a blank class on an 'update' listener",
      listenerOn('update', 'class=" "'),
      UnsupportedExtensionFormError,
      BLANK_CLASS,
    ],
    [
      "a blank class on a 'delete' listener",
      listenerOn('delete', 'class=" "'),
      UnsupportedExtensionFormError,
      BLANK_CLASS,
    ],
    [
      "a blank class on a 'timeout' listener",
      listenerOn('timeout', 'class=" "'),
      UnsupportedExtensionFormError,
      BLANK_CLASS,
    ],
    [
      "a blank class on an 'assignment' listener of a task with no assignee",
      listenerOn('assignment', 'class=" "'),
      UnsupportedExtensionFormError,
      BLANK_CLASS,
    ],
    [
      "a blank class on an 'assignment' listener of a task assigned by an expression",
      listenerOn('assignment', 'class=" "', 'operaton:assignee="${who}"'),
      UnsupportedExtensionFormError,
      BLANK_CLASS,
    ],
    [
      "a blank class on an 'assignment' listener beside a 'create' listener that may clear the assignee",
      listenersOn(
        [
          ['create', 'class="com.example.Clear"'],
          ['assignment', 'class=" "'],
        ],
        'operaton:assignee="kermit"',
      ),
      UnsupportedExtensionFormError,
      BLANK_CLASS,
    ],
    [
      "a delegate expression that is text on an 'update' listener",
      listenerOn('update', 'delegateExpression="bean"'),
      UnsupportedExtensionFormError,
      TEXT_DELEGATE,
    ],
    ...[
      ["an 'update' listener", listenerOn('update', 'class="${bean}"')],
      [
        "an 'assignment' listener of a task with no assignee",
        listenerOn('assignment', 'class="${bean}"'),
      ],
    ].map(
      ([title, xml]): [
        string,
        string,
        abstract new (...args: never[]) => UnsupportedConstructError,
        string,
      ] => [
        `a class name holding an expression on ${title}`,
        xml,
        UnsupportedExtensionFormError,
        unevaluatedListener(
          `'class="\${bean}"', a class name holding an expression`,
          "Operaton loads the class by that literal name every time it runs and fails, since no class name contains '{'",
        ),
      ],
    ),
  ];

  it.each(ordinaryRows)(
    '%s keeps its ordinary refusal',
    async (_title, xml, errorClass, message) => {
      const err = await expectRefusal(xmlToIr(xml), errorClass);
      expect(err.message).toBe(message);
    },
  );

  it('a text condition the engine may never read is imported with the warning it drew before, where the script can write it', async () => {
    const warningOn = (xml: string) =>
      xmlToIr(xml).then(({ warnings }) => warnings);
    expect([
      await warningOn(conditionalProcessStart('ok')),
      await warningOn(repetition('ok', { cardinality: '1', sequential: true })),
    ]).toEqual([
      [
        {
          elementId: 'B',
          category: 'behaviourChanged',
          message:
            "'bpmn:condition' on 'B' is the bare text 'ok' and is rewritten as an expression\n" +
            "note: it has no '${...}' or '#{...}' opener, so the engine reads it as a literal string, and Operaton fails with \"condition expression returns non-Boolean\" whenever it runs, while the script writes it inside '${...}', which evaluates it",
        },
      ],
      [
        {
          elementId: 'T',
          category: 'behaviourChanged',
          message:
            "'bpmn:completionCondition' on 'T' is the bare text 'ok' and is rewritten as an expression\n" +
            "note: it has no '${...}' or '#{...}' opener, so the engine reads it as a literal string, and Operaton fails whenever it evaluates it, while the script writes it inside '${...}', which evaluates it",
        },
      ],
    ]);
  });

  it('an empty variable mapping class keeps its earlier class', async () => {
    await expectRefusal(
      xmlToIr(
        task(
          'callActivity',
          'calledElement="x" operaton:variableMappingClass=""',
        ),
      ),
      UnsupportedCallActivityError,
    );
  });

  it('a loop count that may still read as a number is imported', async () => {
    for (const body of ['${a}${b}', '1${n}', '${n}', '-${n}']) {
      const {
        processes: [ir],
      } = await xmlToIr(
        task(
          'userTask',
          '',
          `<bpmn:multiInstanceLoopCharacteristics><bpmn:loopCardinality>${body}</bpmn:loopCardinality></bpmn:multiInstanceLoopCharacteristics>`,
        ),
      );
      expect(byId(ir, 'T')).toMatchObject({ loop: { cardinality: body } });
    }
  });
});

describe('xmlToIr: an error mapping that evaluates to text or cannot be wrapped', () => {
  const esc = (text: string): string =>
    text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

  const GRAPH = (userTask: string): string =>
    `<bpmn:startEvent id="S" />${userTask}<bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />
    <bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="E" />`;

  interface Slot {
    xml: (body: string) => string;
    errorClass: abstract new (...args: never[]) => UnsupportedConstructError;
    head: (detail: string) => string;
    /** the note naming what the engine does with a string */
    effect: string;
    /** a composite that opens with a template prints as written and re-parses to itself */
    keepsOpeningComposite: boolean;
    /** a body with no opener is a literal string that prints quoted, so it is carried as it stands */
    bareIsLiteral: boolean;
    /** the element and the words a warning about the slot opens with */
    warnedAt: [elementId: string, subject: string];
  }

  const SLOTS: Record<string, Slot> = {
    'an external task error mapping': {
      xml: (body) =>
        operatonDefs`  <bpmn:error id="Err" errorCode="DECLINED" />
  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    ${GRAPH(`<bpmn:serviceTask id="T" operaton:type="external" operaton:topic="charge"><bpmn:extensionElements><operaton:errorEventDefinition errorRef="Err" expression="${esc(body)}" /></bpmn:extensionElements></bpmn:serviceTask>`)}
  </bpmn:process>`,
      errorClass: UnsupportedErrorMappingError,
      head: (detail) => `error mapping on 'T' cannot be imported: ${detail}`,
      effect:
        'note: the script writes a quoted body back as the same expression only when it opens with a template that holds no other, and the engine evaluates this one to a string, so the mapping never matches',
      keepsOpeningComposite: true,
      bareIsLiteral: true,
      warnedAt: ['T', "error mapping on 'T'"],
    },
  };

  const wrapFails = (slot: Slot): string =>
    slot.effect.replace(
      'the engine evaluates it to a string, and',
      'the engine reads a body without an opener as a literal string, so',
    ) + ", and the script cannot wrap this one in '${...}' as one template";

  const BODIES: [
    string,
    string,
    'composite' | 'text first' | 'bare' | 'wrapped' | 'one' | 'rewritten',
  ][] = [
    ['a comparison after a template', '${a} == "true"', 'composite'],
    ['two templates joined by an operator', '${a}&&${b}', 'composite'],
    ['a composite opening with `#{`', '#{a} && ${b}', 'composite'],
    ['text before a template', 'LastAction=${x}', 'text first'],
    ['an escaped opener', '\\${x}', 'text first'],
    ['braces without an opener', '{a < 4}', 'bare'],
    ['a space between the hash and the brace', '# {x}', 'bare'],
    ['a comparison without an opener', 'a > 1', 'wrapped'],
    ['one `${...}` template', '${a > 1}', 'one'],
    ['one `#{...}` template', '#{a > 1}', 'rewritten'],
  ];

  const printedErrors = async (ir: BpmnProcess) =>
    (await validate(irToDsl([ir]).source)).diagnostics
      .filter((d) => d.severity === 1)
      .map((d) => d.message);

  it.each(
    Object.entries(SLOTS).flatMap(([slotName, slot]) =>
      BODIES.map(([title, body, shape]) => ({
        slotName,
        slot,
        title,
        body,
        shape,
      })),
    ),
  )('$title in $slotName ($body)', async ({ slot, body, shape }) => {
    const xml = slot.xml(body);
    const bareNote = slot.effect.replace(
      'the engine evaluates it to a string',
      "it has no '${...}' or '#{...}' opener, so the engine reads it as a literal string",
    );
    const [elementId, subject] = slot.warnedAt;
    if ((shape === 'wrapped' || shape === 'bare') && slot.bareIsLiteral) {
      const {
        processes: [ir],
        warnings,
      } = await xmlToIr(xml);
      expect(warnings).toEqual([]);
      expect(await printedErrors(ir)).toEqual([]);
      return;
    }
    if (shape === 'rewritten') {
      const {
        processes: [ir],
        warnings,
      } = await xmlToIr(xml);
      expect(warnings).toEqual([
        {
          elementId,
          category: 'rewritten',
          message: `'#{' on '${elementId}' is written back as '\${'\nnote: Operaton evaluates both openers the same way`,
        },
      ]);
      expect(await printedErrors(ir)).toEqual([]);
      return;
    }
    if (shape === 'wrapped') {
      const {
        processes: [ir],
        warnings,
      } = await xmlToIr(xml);
      expect(warnings).toEqual([
        {
          elementId,
          category: 'behaviourChanged',
          message: [
            `${subject} is the bare text '${body}' and is rewritten as an expression`,
            `${bareNote}, while the script writes it inside '\${...}', which evaluates it`,
          ].join('\n'),
        },
      ]);
      expect(await printedErrors(ir)).toEqual([]);
      return;
    }
    const printsAsWritten =
      shape === 'one' || (shape === 'composite' && slot.keepsOpeningComposite);
    if (printsAsWritten) {
      const {
        processes: [ir],
        warnings,
      } = await xmlToIr(xml);
      expect(warnings).toEqual([]);
      expect(await printedErrors(ir)).toEqual([]);
      if (slot.keepsOpeningComposite) {
        const printed = irToDsl([ir]).source;
        const back = await parseIr(printed);
        const node = byId(back, 'T');
        const mappings =
          'binding' in node && node.binding?.kind === 'external'
            ? (node.binding.errorMappings ?? []).map((m) => m.condition)
            : [];
        expect(mappings).toEqual([body]);
      }
      return;
    }
    const err = await expectRefusal(xmlToIr(xml), slot.errorClass);
    const text = `its body '${body}' has text around a template`;
    const bare = `its body '${body}' cannot be wrapped as an expression`;
    expect(err.message.split('\n')).toEqual(
      shape === 'bare'
        ? [slot.head(bare), wrapFails(slot)]
        : [slot.head(text), slot.effect],
    );
  });

  it.each([
    [
      'an error mapping that opens with a template holding another template',
      SLOTS['an external task error mapping']!,
      '${a=${b}}',
      "its body '${a=${b}}' has text around a template",
    ],
    [
      'an error mapping with a trailing space, which the printer trims into a different expression',
      SLOTS['an external task error mapping']!,
      '${a} ',
      "its body '${a} ' has text around a template",
    ],
    [
      'an error mapping with a trailing newline',
      SLOTS['an external task error mapping']!,
      '${a}\n',
      "its body '${a}\\n' has text around a template",
    ],
  ])('%s is refused', async (_title, slot, body, detail) => {
    const err = await expectRefusal(xmlToIr(slot.xml(body)), slot.errorClass);
    expect(err.message.split('\n')[0]).toBe(slot.head(detail));
  });
});

describe('xmlToIr: warnings on content Operaton reads carry engineReads', () => {
  const MESSAGE_ROOT = '  <bpmn:message id="M" name="m" />\n';
  const endOnly = `    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />`;

  const startDoc = (startAttrs: string, children = ''): string =>
    operatonDoc`    <bpmn:startEvent id="S" ${startAttrs}>${children}</bpmn:startEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />`;

  const throwDoc = (definition: string, roots: string): string =>
    operatonDefs`${roots}  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
    <bpmn:intermediateThrowEvent id="Ev">${definition}</bpmn:intermediateThrowEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Ev" />
    <bpmn:sequenceFlow id="F2" sourceRef="Ev" targetRef="E" />
  </bpmn:process>`;

  const timerBoundary = (tagAttrs: string, defAttrs: string): string =>
    operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:userTask id="Host" />
    <bpmn:boundaryEvent id="B" attachedToRef="Host" ${tagAttrs}>
      <bpmn:timerEventDefinition ${defAttrs}>
        <bpmn:timeDuration>PT1H</bpmn:timeDuration>
      </bpmn:timerEventDefinition>
    </bpmn:boundaryEvent>
    <bpmn:endEvent id="E" />
    <bpmn:endEvent id="Escaped" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Host" />
    <bpmn:sequenceFlow id="F2" sourceRef="Host" targetRef="E" />
    <bpmn:sequenceFlow id="F3" sourceRef="B" targetRef="Escaped" />`;

  const formData = extensionElements(
    '        <operaton:formData businessKey="key"><operaton:formField id="key" type="string" /></operaton:formData>',
  );
  const danglingKey = extensionElements(
    '        <operaton:formData businessKey="missing"><operaton:formField id="key" type="string" /></operaton:formData>',
  );
  const mapping = extensionElements(
    '<operaton:inputOutput><operaton:inputParameter name="a">1</operaton:inputParameter></operaton:inputOutput>',
  );
  const linkDoc = (throwChildren: string, catchChildren: string): string =>
    operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:intermediateThrowEvent id="ToL" name="L">${throwChildren}<bpmn:linkEventDefinition name="L" /></bpmn:intermediateThrowEvent>
    <bpmn:intermediateCatchEvent id="AtL" name="L">${catchChildren}<bpmn:linkEventDefinition name="L" /></bpmn:intermediateCatchEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="ToL" />
    <bpmn:sequenceFlow id="F2" sourceRef="AtL" targetRef="E" />`;
  const nestedStartDoc = (attrs: string, children: string): string =>
    operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:subProcess id="Sub">
      <bpmn:startEvent id="SubStart" ${attrs}>${children}</bpmn:startEvent>
      <bpmn:endEvent id="SubEnd" />
      <bpmn:sequenceFlow id="SF1" sourceRef="SubStart" targetRef="SubEnd" />
    </bpmn:subProcess>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Sub" />
    <bpmn:sequenceFlow id="F2" sourceRef="Sub" targetRef="E" />`;

  const READ = true;
  it.each<[string, string, [string, string, true?][]]>([
    [
      'a mapping on a link catch',
      linkDoc('', mapping),
      [['AtL', 'extensionAttribute', READ]],
    ],
    [
      'a mapping on a link throw, which Operaton never runs',
      linkDoc(mapping, ''),
      [['ToL', 'extensionAttribute']],
    ],
    [
      'a form handler class on the start',
      startDoc('operaton:formHandlerClass="com.example.Forms"'),
      [['S', 'extensionAttribute', READ]],
    ],
    [
      'a form key on a nested start, which Operaton never opens',
      nestedStartDoc('operaton:formKey="app:form"', ''),
      [['SubStart', 'extensionAttribute']],
    ],
    [
      'a form handler class and a business key naming no field on a message start beside a plain start, whose form Operaton never parses',
      operatonDefs`${MESSAGE_ROOT}  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
    <bpmn:startEvent id="MS" operaton:formHandlerClass="com.example.Forms">${danglingKey}<bpmn:messageEventDefinition messageRef="M" /></bpmn:startEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />
    <bpmn:sequenceFlow id="F2" sourceRef="MS" targetRef="E" />
  </bpmn:process>`,
      [
        ['MS', 'extensionAttribute'],
        ['MS', 'extensionAttribute'],
      ],
    ],
    [
      'a field the round trip would move to the other slot, as an expression holding a backslash and no opener',
      oneNodeDoc('serviceTask', {
        attrs: 'operaton:class="com.example.W"',
        children: extensionElements(
          '<operaton:field name="to"><operaton:expression>a\\b</operaton:expression></operaton:field>',
        ),
      }),
      [['T', 'extensionAttribute', READ]],
    ],
    [
      'a property list beside a thrown external message',
      throwDoc(
        '<bpmn:messageEventDefinition messageRef="M" operaton:type="external" operaton:topic="t" operaton:taskPriority="7" />',
        MESSAGE_ROOT,
      ),
      [['Ev', 'extensionAttribute', READ]],
    ],
    [
      'a timer boundary whose tag and definition disagree on exclusive',
      timerBoundary(
        'operaton:exclusive="true" operaton:asyncBefore="true"',
        'operaton:exclusive="false"',
      ),
      [['B', 'extensionAttribute', READ]],
    ],
    [
      'a timer boundary whose disagreeing exclusive has no async job to govern',
      timerBoundary('operaton:exclusive="true"', 'operaton:exclusive="false"'),
      [['B', 'extensionAttribute']],
    ],
    [
      "an event sub-process's own copy of a timer job setting",
      operatonDefs`  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
    <bpmn:subProcess id="Handler" triggeredByEvent="true" operaton:asyncBefore="true" operaton:jobPriority="7">
      <bpmn:startEvent id="HStart"><bpmn:timerEventDefinition><bpmn:timeCycle>R/PT1H</bpmn:timeCycle></bpmn:timerEventDefinition></bpmn:startEvent>
      <bpmn:endEvent id="HEnd" />
      <bpmn:sequenceFlow id="SF1" sourceRef="HStart" targetRef="HEnd" />
    </bpmn:subProcess>
${endOnly}
  </bpmn:process>`,
      [['Handler', 'extensionAttribute', READ]],
    ],
    [
      'an elided own start with an initiator',
      startDoc('operaton:initiator="me"').replaceAll('"S"', '"StartEvent_p"'),
      [['StartEvent_p', 'extensionAttribute', READ]],
    ],
    [
      'a timeout listener timer with an exclusive flag',
      oneNodeDoc('userTask', {
        children: extensionElements(
          '<operaton:taskListener event="timeout" class="com.example.L"><bpmn:timerEventDefinition operaton:exclusive="false"><bpmn:timeDuration>PT1H</bpmn:timeDuration></bpmn:timerEventDefinition></operaton:taskListener>',
        ),
      }),
      [['T', 'extensionAttribute', READ]],
    ],
    [
      'a form handler class on a user task',
      oneNodeDoc('userTask', { attrs: 'operaton:formHandlerClass="a.B"' }),
      [['T', 'extensionAttribute', READ]],
    ],
    [
      'a bpmn:property on a service task, which Operaton does not read',
      oneNodeDoc('serviceTask', {
        attrs: 'operaton:class="a.B"',
        children: '<bpmn:property id="pp" name="pp" />',
      }),
      [['T', 'unmappedConstruct']],
    ],
    [
      'a field without a name',
      oneNodeDoc('serviceTask', {
        attrs: 'operaton:class="a.B"',
        children: extensionElements('<operaton:field stringValue="x" />'),
      }),
      [['T', 'extensionAttribute', READ]],
    ],
    [
      'a form value without an id and a property without a key, while a property without a value is imported',
      oneNodeDoc('userTask', {
        children: extensionElements(
          '<operaton:formData><operaton:formField id="f" type="enum">' +
            '<operaton:value name="No id" />' +
            '<operaton:properties><operaton:property value="v" /><operaton:property id="k" /></operaton:properties>' +
            '</operaton:formField></operaton:formData>',
        ),
      }),
      [
        ['T', 'extensionAttribute', READ],
        ['T', 'extensionAttribute', READ],
      ],
    ],
    [
      "a nested start's business key",
      operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:subProcess id="Sub">
      <bpmn:startEvent id="SubStart">${formData}</bpmn:startEvent>
      <bpmn:endEvent id="SubEnd" />
      <bpmn:sequenceFlow id="SF1" sourceRef="SubStart" targetRef="SubEnd" />
    </bpmn:subProcess>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Sub" />
    <bpmn:sequenceFlow id="F2" sourceRef="Sub" targetRef="E" />`,
      [
        ['SubStart', 'extensionAttribute'],
        ['SubStart', 'extensionAttribute'],
      ],
    ],
    [
      'a lane, a flow label and an unreferenced root',
      operatonDefs`${MESSAGE_ROOT}  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:laneSet id="LS"><bpmn:lane id="L" name="Ops" /></bpmn:laneSet>
    <bpmn:startEvent id="S" />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" name="go" sourceRef="S" targetRef="E" />
  </bpmn:process>`,
      [
        ['L', 'lane'],
        ['F1', 'label'],
        ['M', 'unreferencedRoot'],
      ],
    ],
  ])('%s', async (_title, xml, expected) => {
    const { warnings } = await xmlToIr(xml);
    expect(
      warnings.map(({ elementId, category, engineReads }) => ({
        elementId,
        category,
        engineReads,
      })),
    ).toEqual(
      expected.map(([elementId, category, engineReads]) => ({
        elementId,
        category,
        engineReads,
      })),
    );
  });

  const danglingBusinessKey = (id: string): ImportWarning => ({
    elementId: id,
    category: 'extensionAttribute',
    message:
      `'businessKey' on an 'operaton:formData' on '${id}' was not imported\n` +
      'note: it refers to no form field, and Operaton marks only a field with that id, so the rebuilt document runs the same',
  });
  it.each([
    [
      "a business key naming no field of the process's own start form drops without an engine read, since Operaton marks only the field it names",
      startDoc('', danglingKey),
      [danglingBusinessKey('S')],
    ],
    [
      'a business key naming no field of a user task form drops without an engine read, since Operaton marks only the field it names',
      oneNodeDoc('userTask', { children: danglingKey }),
      [danglingBusinessKey('T')],
    ],
  ])('%s', async (_title, xml, expected) => {
    const { warnings } = await xmlToIr(xml);
    expect(warnings).toEqual(expected);
  });

  it.each([
    [
      'a boundary error event',
      operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:subProcess id="Host">
      <bpmn:startEvent id="HS" />
      <bpmn:endEvent id="HE" />
      <bpmn:sequenceFlow id="HF" sourceRef="HS" targetRef="HE" />
    </bpmn:subProcess>
    <bpmn:boundaryEvent id="B" attachedToRef="Host"><bpmn:errorEventDefinition errorRef="Declined" /></bpmn:boundaryEvent>
    <bpmn:endEvent id="E" />
    <bpmn:endEvent id="Caught" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Host" />
    <bpmn:sequenceFlow id="F2" sourceRef="Host" targetRef="E" />
    <bpmn:sequenceFlow id="F3" sourceRef="B" targetRef="Caught" />`,
      'B',
    ],
    [
      'an external task error mapping',
      oneNodeDoc('serviceTask', {
        attrs: 'operaton:type="external" operaton:topic="t"',
        children: extensionElements(
          '<operaton:errorEventDefinition errorRef="Declined" expression="${true}" />',
        ),
      }),
      'T',
    ],
  ])(
    'an unresolved errorRef on %s warns with the code note and the rebuild note',
    async (_title, xml, owner) => {
      const { warnings } = await xmlToIr(xml);
      expect(warnings).toEqual([
        {
          elementId: owner,
          category: 'rewritten',
          message:
            "unresolved errorRef 'Declined'\n" +
            "note: Operaton uses it as the error code, and the rebuild adds a bpmn:error with code 'Declined'",
        },
      ]);
    },
  );
});

describe('xmlToIr: process settings, start form references, business key fields and event mappings', () => {
  const SIGNAL_ROOT = '  <bpmn:signal id="Sig" name="sig" />\n';
  const MESSAGE_ROOT = '  <bpmn:message id="M" name="m" />\n';
  const io = (params: string): string =>
    extensionElements(`<operaton:inputOutput>${params}</operaton:inputOutput>`);
  const input = (name: string, value: string): string =>
    `<operaton:inputParameter name="${name}">${value}</operaton:inputParameter>`;
  const output = (name: string, value: string): string =>
    `<operaton:outputParameter name="${name}">${value}</operaton:outputParameter>`;
  const keyForm = (businessKey: string): string =>
    extensionElements(
      `<operaton:formData businessKey="${businessKey}"><operaton:formField id="key" type="string" /><operaton:formField id="note" type="string" /></operaton:formData>`,
    );

  /** `S -> E` in a process whose opening tag and leading children are given. */
  const processDoc = (
    attrs: string,
    children = '',
    defs: XmlTag = operatonDefs,
    roots = '',
  ): string =>
    defs`${roots}  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE} ${attrs}>${children}
    <bpmn:startEvent id="S" />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />
  </bpmn:process>`;

  /** `S -> E` where the start carries the given attributes and children. */
  const startDoc = (attrs: string, children = ''): string =>
    operatonDoc`    <bpmn:startEvent id="S" ${attrs}>${children}</bpmn:startEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />`;

  /** A plain start `S` and a message start `MS` that both lead to `E`. */
  const twoStartDoc = (messageStartAttrs: string): string =>
    operatonDefs`${MESSAGE_ROOT}  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
    <bpmn:startEvent id="MS" ${messageStartAttrs}><bpmn:messageEventDefinition messageRef="M" /></bpmn:startEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />
    <bpmn:sequenceFlow id="F2" sourceRef="MS" targetRef="E" />
  </bpmn:process>`;

  /** `S -> Ev -> E` with one intermediate event and the roots it refers to. */
  const eventDoc = (tag: string, children: string, roots: string): string =>
    operatonDefs`${roots}  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
    <bpmn:${tag} id="Ev">${children}</bpmn:${tag}>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Ev" />
    <bpmn:sequenceFlow id="F2" sourceRef="Ev" targetRef="E" />
  </bpmn:process>`;

  /** `S -> G` racing a signal catch `Left` against a timer catch `Right`. */
  const raceDoc = (leftChildren: string): string =>
    operatonDefs`${SIGNAL_ROOT}  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
    <bpmn:eventBasedGateway id="G" />
    <bpmn:intermediateCatchEvent id="Left">${leftChildren}<bpmn:signalEventDefinition signalRef="Sig" /></bpmn:intermediateCatchEvent>
    <bpmn:intermediateCatchEvent id="Right"><bpmn:timerEventDefinition><bpmn:timeDuration>PT1H</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:intermediateCatchEvent>
    <bpmn:endEvent id="E1" />
    <bpmn:endEvent id="E2" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="G" />
    <bpmn:sequenceFlow id="F2" sourceRef="G" targetRef="Left" />
    <bpmn:sequenceFlow id="F3" sourceRef="G" targetRef="Right" />
    <bpmn:sequenceFlow id="F4" sourceRef="Left" targetRef="E1" />
    <bpmn:sequenceFlow id="F5" sourceRef="Right" targetRef="E2" />
  </bpmn:process>`;

  const pick = (value: object, keys: readonly string[]): object =>
    Object.fromEntries(
      keys.map((key) => [key, (value as Record<string, unknown>)[key]]),
    );

  it.each<[string, string, string, Record<string, unknown>, ImportWarning[]?]>([
    [
      'process listeners: a class with an injected field, an expression and a script',
      processDoc(
        '',
        extensionElements(
          '<operaton:executionListener event="start" class="com.example.Audit"><operaton:field name="level" stringValue="info" /></operaton:executionListener>' +
            '<operaton:executionListener event="end" expression="${audit.done(execution)}" />' +
            '<operaton:executionListener event="start"><operaton:script scriptFormat="groovy">println 1</operaton:script></operaton:executionListener>',
        ),
      ),
      'p',
      {
        executionListeners: [
          {
            event: 'start',
            binding: {
              ...classBinding('com.example.Audit'),
              fields: [{ name: 'level', value: 'info' }],
            },
          },
          { event: 'end', binding: exprBinding('${audit.done(execution)}') },
          {
            event: 'start',
            binding: { kind: 'script', format: 'groovy', code: 'println 1' },
          },
        ],
      },
    ],
    [
      'process priorities, a number and an expression',
      processDoc('operaton:jobPriority="10" operaton:taskPriority="${p}"'),
      'p',
      { jobPriority: '10', taskPriority: '${p}' },
    ],
    [
      'process priorities in the camunda spelling',
      processDoc(
        'camunda:jobPriority="10" camunda:taskPriority="5"',
        '',
        dualDefs,
      ),
      'p',
      { jobPriority: '10', taskPriority: '5' },
      [warning('p', CAMUNDA_ALIAS_MESSAGE, 'rewritten')],
    ],
    [
      'a form key on the start',
      startDoc('operaton:formKey="embedded:app:forms/start.html"'),
      'S',
      { formKey: 'embedded:app:forms/start.html' },
    ],
    [
      'an empty form key on the start, which Operaton hands out as the empty key',
      startDoc('operaton:formKey=""'),
      'S',
      { formKey: '' },
    ],
    [
      'an empty form key on a user task',
      oneNodeDoc('userTask', { attrs: 'operaton:formKey=""' }),
      'T',
      { formKey: '' },
    ],
    [
      'an empty form reference with a binding on the start',
      startDoc('operaton:formRef="" operaton:formRefBinding="latest"'),
      'S',
      { formRef: { key: '', binding: { kind: 'latest' } } },
    ],
    [
      'a form reference pinned to a version on the start',
      startDoc(
        'operaton:formRef="start-form" operaton:formRefBinding="version" operaton:formRefVersion="3"',
      ),
      'S',
      {
        formRef: {
          key: 'start-form',
          binding: { kind: 'version', version: '3' },
        },
      },
    ],
    [
      'a form key on a message start beside a plain start, which never shows it',
      twoStartDoc('operaton:formKey="app:never-shown"'),
      'MS',
      { formKey: 'app:never-shown' },
    ],
    [
      'a form key beside a form reference without a binding on a message start beside a plain start, carried as written since Operaton ignores both',
      twoStartDoc('operaton:formKey="app:a" operaton:formRef="b"'),
      'MS',
      { formKey: 'app:a', formRef: { key: 'b' } },
    ],
    [
      'a version beside a latest binding on a message start beside a plain start, carried as written',
      twoStartDoc(
        'operaton:formRef="b" operaton:formRefBinding="latest" operaton:formRefVersion="3"',
      ),
      'MS',
      { formRef: { key: 'b', binding: { kind: 'latest' }, version: '3' } },
    ],
    [
      'a version without a binding on a message start beside a plain start, written back pinned to that version',
      twoStartDoc('operaton:formRef="b" operaton:formRefVersion="3"'),
      'MS',
      { formRef: { key: 'b', binding: { kind: 'version', version: '3' } } },
      [
        warning(
          'MS',
          "'operaton:formRefVersion' on 'MS' is written back with 'operaton:formRefBinding=\"version\"'\n" +
            "note: Operaton ignores a form reference on a start other than the process's default start",
          'rewritten',
        ),
      ],
    ],
    [
      'a form key beside a form reference on one of two message starts, since neither is the initial start',
      operatonDefs`${MESSAGE_ROOT}  <bpmn:message id="M2" name="m2" />
  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="MS1"><bpmn:messageEventDefinition messageRef="M" /></bpmn:startEvent>
    <bpmn:startEvent id="MS2" operaton:formKey="app:a" operaton:formRef="b"><bpmn:messageEventDefinition messageRef="M2" /></bpmn:startEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="MS1" targetRef="E" />
    <bpmn:sequenceFlow id="F2" sourceRef="MS2" targetRef="E" />
  </bpmn:process>`,
      'MS2',
      { formKey: 'app:a', formRef: { key: 'b' } },
    ],
    [
      'a business key field on the start form',
      startDoc('', keyForm('key')),
      'S',
      {
        formFields: [
          { id: 'key', type: 'string', businessKey: true },
          { id: 'note', type: 'string' },
        ],
      },
    ],
    [
      'a business key field on a user task form',
      oneNodeDoc('userTask', { children: keyForm('key') }),
      'T',
      {
        formFields: [
          { id: 'key', type: 'string', businessKey: true },
          { id: 'note', type: 'string' },
        ],
      },
    ],
    [
      'an end event input',
      operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:endEvent id="E">${io(input('a', '1'))}</bpmn:endEvent>
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />`,
      'E',
      { inputParameters: [ioParam('a', textValue('1'))] },
    ],
    [
      'an intermediate signal throw input and output',
      eventDoc(
        'intermediateThrowEvent',
        `${io(input('a', '1') + output('b', '2'))}<bpmn:signalEventDefinition signalRef="Sig" />`,
        SIGNAL_ROOT,
      ),
      'Ev',
      {
        inputParameters: [ioParam('a', textValue('1'))],
        outputParameters: [ioParam('b', textValue('2'))],
      },
    ],
    [
      'an intermediate message catch output',
      eventDoc(
        'intermediateCatchEvent',
        `${io(output('b', '2'))}<bpmn:messageEventDefinition messageRef="M" />`,
        MESSAGE_ROOT,
      ),
      'Ev',
      { outputParameters: [ioParam('b', textValue('2'))] },
    ],
    [
      'a race-branch catch input',
      raceDoc(io(input('seed', '1'))),
      'Left',
      { inputParameters: [ioParam('seed', textValue('1'))] },
    ],
  ])('%s', async (_title, xml, ownerId, expected, expectedWarnings = []) => {
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(xml);
    const owner = ownerId === ir.id ? ir : byId(ir, ownerId);
    expect(pick(owner, Object.keys(expected))).toEqual(expected);
    expect(warnings).toEqual(expectedWarnings);
  });
});

describe('xmlToIr: start form references and event mappings the rebuild cannot carry', () => {
  const MESSAGE_ROOT = '  <bpmn:message id="M" name="m" />\n';
  const NOT_SHOWN =
    "note: Operaton opens a start form only on the process's default start";

  it.each<[string, string, ImportWarning]>([
    [
      'a form key on a nested start is dropped, since Operaton never opens it',
      operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:subProcess id="Sub">
      <bpmn:startEvent id="SubStart" operaton:formKey="app:form" />
      <bpmn:endEvent id="SubEnd" />
      <bpmn:sequenceFlow id="SF1" sourceRef="SubStart" targetRef="SubEnd" />
    </bpmn:subProcess>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Sub" />
    <bpmn:sequenceFlow id="F2" sourceRef="Sub" targetRef="E" />`,
      warning(
        'SubStart',
        `form reference on start 'SubStart' was not imported\n${NOT_SHOWN}`,
      ),
    ],
    [
      'a form reference pinned by a version tag on a message start beside a plain start is dropped, since the script has no version tag setting',
      operatonDefs`${MESSAGE_ROOT}  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
    <bpmn:startEvent id="MS" operaton:formRef="b" operaton:formRefBinding="versionTag"><bpmn:messageEventDefinition messageRef="M" /></bpmn:startEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />
    <bpmn:sequenceFlow id="F2" sourceRef="MS" targetRef="E" />
  </bpmn:process>`,
      warning(
        'MS',
        `form reference on start 'MS' was not imported\n${NOT_SHOWN}`,
      ),
    ],
    [
      'a form key and a form reference whose version is no positive whole number on a message start beside a plain start are dropped, since the script cannot write that version',
      operatonDefs`${MESSAGE_ROOT}  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
    <bpmn:startEvent id="MS" operaton:formKey="app:a" operaton:formRef="b" operaton:formRefBinding="latest" operaton:formRefVersion="abc"><bpmn:messageEventDefinition messageRef="M" /></bpmn:startEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />
    <bpmn:sequenceFlow id="F2" sourceRef="MS" targetRef="E" />
  </bpmn:process>`,
      warning(
        'MS',
        `form reference on start 'MS' was not imported\n${NOT_SHOWN}`,
      ),
    ],
    [
      'a mapping on a link catch is dropped and flagged, since Operaton runs it',
      operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:intermediateThrowEvent id="ToL" name="L"><bpmn:linkEventDefinition name="L" /></bpmn:intermediateThrowEvent>
    <bpmn:intermediateCatchEvent id="AtL" name="L">${extensionElements(
      '<operaton:inputOutput><operaton:outputParameter name="a">1</operaton:outputParameter></operaton:inputOutput>',
    )}<bpmn:linkEventDefinition name="L" /></bpmn:intermediateCatchEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="ToL" />
    <bpmn:sequenceFlow id="F2" sourceRef="AtL" targetRef="E" />`,
      warning(
        'AtL',
        "mapping on link catch 'AtL' was not imported\n" +
          'note: Operaton runs it, so the rebuilt process runs without it',
        'extensionAttribute',
        true,
      ),
    ],
  ])('%s', async (_title, xml, expected) => {
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(xml);
    expect(warnings).toEqual([expected]);
    const node = byId(
      expected.elementId === 'SubStart' ? subProcess(ir, 'Sub') : ir,
      expected.elementId,
    );
    expect(
      ['formKey', 'formRef', 'inputParameters', 'outputParameters'].filter(
        (key) => key in node,
      ),
    ).toEqual([]);
  });

  const processWith = (attrs: string, children = ''): string =>
    operatonDefs`  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE} ${attrs}>${children}
    <bpmn:startEvent id="S" />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />
  </bpmn:process>`;
  const loneMessageStart = (attrs: string): string =>
    operatonDefs`${MESSAGE_ROOT}  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" ${attrs}><bpmn:messageEventDefinition messageRef="M" /></bpmn:startEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />
  </bpmn:process>`;
  const plainStart = (attrs: string): string =>
    operatonDoc`    <bpmn:startEvent id="S" ${attrs} />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />`;

  it.each<
    [
      string,
      string,
      abstract new (...args: never[]) => UnsupportedConstructError,
      string,
      string,
    ]
  >([
    [
      'a form key beside a form reference on the process start',
      plainStart('operaton:formKey="app:a" operaton:formRef="b"'),
      UnsupportedFormReferenceError,
      'S',
      "form reference on 'S' cannot be imported: it names an 'operaton:formKey' beside the 'operaton:formRef'\n" +
        'note: a start renders one form, so Operaton refuses to deploy a start event with both a form key and a form reference',
    ],
    [
      "a form key beside a form reference on a timer start beside a message start, the process's initial start",
      operatonDefs`${MESSAGE_ROOT}  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="MS"><bpmn:messageEventDefinition messageRef="M" /></bpmn:startEvent>
    <bpmn:startEvent id="TS" operaton:formKey="app:a" operaton:formRef="b"><bpmn:timerEventDefinition><bpmn:timeCycle>R/PT1H</bpmn:timeCycle></bpmn:timerEventDefinition></bpmn:startEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="MS" targetRef="E" />
    <bpmn:sequenceFlow id="F2" sourceRef="TS" targetRef="E" />
  </bpmn:process>`,
      UnsupportedFormReferenceError,
      'TS',
      "form reference on 'TS' cannot be imported: it names an 'operaton:formKey' beside the 'operaton:formRef'\n" +
        'note: a start renders one form, so Operaton refuses to deploy a start event with both a form key and a form reference',
    ],
    [
      "a form reference without a binding on a lone message start, the process's initial start",
      loneMessageStart('operaton:formRef="b"'),
      UnsupportedFormReferenceError,
      'S',
      "form reference on 'S' cannot be imported: its 'operaton:formRef' carries no 'operaton:formRefBinding'\n" +
        'note: Operaton refuses to deploy a start event whose form reference has no binding, since it cannot resolve which deployed form to render',
    ],
    [
      'a form reference bound to a version without one, which Operaton deploys but never renders',
      plainStart('operaton:formRef="b" operaton:formRefBinding="version"'),
      UnsupportedFormReferenceError,
      'S',
      "form reference on 'S' cannot be imported: 'formRefBinding=\"version\"' is set without a 'formRefVersion'\n" +
        'note: Operaton deploys it, but looks the form up by an absent version, so rendering it fails with "No Operaton Form Definition was found"',
    ],
    [
      'a job priority on the process that is no number',
      processWith('operaton:jobPriority="high"'),
      UnsupportedExtensionFormError,
      'p',
      "the Operaton extension content on 'p' cannot be imported: 'operaton:jobPriority=\"high\"' is not a whole number or an expression\n" +
        "note: Operaton refuses to deploy it (\"Value 'high' for attribute 'jobPriority' is not a valid number\")",
    ],
    ...(['jobPriority', 'taskPriority'] as const).map(
      (
        attr,
      ): [
        string,
        string,
        typeof UnsupportedExtensionFormError,
        string,
        string,
      ] => [
        `an empty ${attr} on the process`,
        processWith(`operaton:${attr}=""`),
        UnsupportedExtensionFormError,
        'p',
        `the Operaton extension content on 'p' cannot be imported: 'operaton:${attr}=""' is not a whole number or an expression\n` +
          `note: Operaton refuses to deploy it ("Value '' for attribute '${attr}' is not a valid number")`,
      ],
    ),
    [
      'an empty job priority on an async step',
      oneNodeDoc('task', {
        attrs: 'operaton:asyncBefore="true" operaton:jobPriority=""',
      }),
      UnsupportedExtensionFormError,
      'T',
      "the Operaton extension content on 'T' cannot be imported: 'operaton:jobPriority=\"\"' is not a whole number or an expression\n" +
        "note: Operaton refuses to deploy it (\"Value '' for attribute 'jobPriority' is not a valid number\")",
    ],
    [
      'an empty task priority on an external task',
      oneNodeDoc('serviceTask', {
        attrs:
          'operaton:type="external" operaton:topic="t" operaton:taskPriority=""',
      }),
      UnsupportedExtensionFormError,
      'T',
      "the Operaton extension content on 'T' cannot be imported: 'operaton:taskPriority=\"\"' is not a whole number or an expression\n" +
        "note: Operaton refuses to deploy it (\"Value '' for attribute 'taskPriority' is not a valid number\")",
    ],
    [
      'a job priority on the process one past the integer range',
      processWith('operaton:jobPriority="2147483648"'),
      UnsupportedExtensionFormError,
      'p',
      "the Operaton extension content on 'p' cannot be imported: 'operaton:jobPriority=\"2147483648\"' is not a whole number or an expression\n" +
        "note: Operaton refuses to deploy it (\"Value '2147483648' for attribute 'jobPriority' is not a valid number\")",
    ],
    [
      'a process listener on the take event',
      processWith(
        '',
        extensionElements(
          '<operaton:executionListener event="take" class="com.example.L" />',
        ),
      ),
      UnsupportedExtensionFormError,
      'p',
      "the Operaton extension content on 'p' cannot be imported: an 'operaton:executionListener' has an event its position does not accept ('event=\"take\"')\n" +
        "note: the events it accepts are 'start' or 'end'",
    ],
  ])(
    '%s is refused, since Operaton refuses to deploy it',
    async (_title, xml, errorClass, elementId, message) => {
      const error = await expectRefusal(xmlToIr(xml), errorClass);
      expect([
        (error as { elementId?: string }).elementId,
        error.message,
      ]).toEqual([elementId, message]);
    },
  );

  it.each(['', 'high', '2147483648', '-2147483649', ' 7'])(
    'the priority "%s" on a user task is refused, since Operaton fails to create the task',
    async (value) => {
      const error = await expectRefusal<ElementFailsEveryRunError>(
        xmlToIr(
          oneNodeDoc('userTask', { attrs: `operaton:priority="${value}"` }),
        ),
        ElementFailsEveryRunError,
      );
      expect([error.elementId, error.shape, error.message]).toEqual([
        'T',
        'task-priority-not-a-number',
        "the model deploys, but user task 'T' fails every time it runs\n" +
          `note: 'operaton:priority="${value}"' is not a whole number or an expression, so the engine cannot read it when it creates the task`,
      ]);
    },
  );

  it('a priority holding a template after digits is refused only because the script cannot write it, since the engine may read it', async () => {
    const error = await expectRefusal(
      xmlToIr(oneNodeDoc('userTask', { attrs: 'operaton:priority="1${x}"' })),
      UnsupportedExtensionFormError,
    );
    expect(error.message).toBe(
      "the Operaton extension content on 'T' cannot be imported: 'operaton:priority=\"1${x}\"' is not a whole number or an expression\n" +
        'note: the engine may read it as a whole number, but the script writes a priority only as a whole number or as an expression that opens with a template',
    );
  });

  it('priorities at the bounds of the integer range import as written', async () => {
    const {
      processes: [ir],
      warnings,
    } = await xmlToIr(
      operatonDefs`  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE} operaton:jobPriority="2147483647">
    <bpmn:startEvent id="S" />
    <bpmn:userTask id="U" operaton:priority="-2147483648" />
    <bpmn:serviceTask id="X" operaton:type="external" operaton:topic="t" operaton:taskPriority="+7" />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="U" />
    <bpmn:sequenceFlow id="F2" sourceRef="U" targetRef="X" />
    <bpmn:sequenceFlow id="F3" sourceRef="X" targetRef="E" />
  </bpmn:process>`,
    );
    expect([ir.jobPriority, byId(ir, 'U'), byId(ir, 'X'), warnings]).toEqual([
      '2147483647',
      { kind: 'userTask', id: 'U', priority: '-2147483648' },
      {
        kind: 'serviceTask',
        id: 'X',
        binding: { kind: 'external', topic: 't', taskPriority: '+7' },
      },
      [],
    ]);
  });
});

describe('xmlToIr: a pinned version the engine cannot read as a version number is refused', () => {
  it.each<
    [
      string,
      string,
      abstract new (...args: never[]) => UnsupportedConstructError,
      string,
    ]
  >([
    [
      'a call pinned to a word',
      oneNodeDoc('callActivity', {
        attrs:
          'calledElement="sub" operaton:calledElementBinding="version" operaton:calledElementVersion="abc"',
      }),
      UnsupportedCallActivityError,
      "call activity 'T' cannot be imported: 'calledElementVersion=\"abc\"' is not a version number the engine can read, or an expression\n" +
        'note: the engine parses the version as an integer each time the call is reached, and this text fails to parse',
    ],
    [
      'a decision pinned to zero',
      oneNodeDoc('businessRuleTask', {
        attrs:
          'operaton:decisionRef="d" operaton:decisionRefBinding="version" operaton:decisionRefVersion="0"',
      }),
      UnsupportedServiceTaskFormError,
      "business rule task 'T' uses an unsupported execution form: 'decisionRefVersion=\"0\"' is not a version number the engine can read, or an expression\n" +
        'note: the engine looks the version up each time the decision is evaluated, and no deployed version matches it, since versions start at 1',
    ],
    [
      'a user task form pinned to a number past the integer range',
      oneNodeDoc('userTask', {
        attrs:
          'operaton:formRef="f" operaton:formRefBinding="version" operaton:formRefVersion="2147483648"',
      }),
      UnsupportedFormReferenceError,
      "form reference on 'T' cannot be imported: 'formRefVersion=\"2147483648\"' is not a version number the engine can read, or an expression\n" +
        'note: the engine parses the version as an integer each time a form is looked up, and this text fails to parse',
    ],
    [
      'a default start form pinned to a padded number',
      operatonDoc`    <bpmn:startEvent id="S" operaton:formRef="f" operaton:formRefBinding="version" operaton:formRefVersion=" 3" />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />`,
      UnsupportedFormReferenceError,
      "form reference on 'S' cannot be imported: 'formRefVersion=\" 3\"' is not a version number the engine can read, or an expression\n" +
        'note: the engine parses the version as an integer each time a form is looked up, and this text fails to parse',
    ],
    [
      'a default start form pinned to an expression',
      operatonDoc`    <bpmn:startEvent id="S" operaton:formRef="f" operaton:formRefBinding="version" operaton:formRefVersion="\${v}" />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />`,
      UnsupportedFormReferenceError,
      "form reference on 'S' cannot be imported: 'formRefVersion=\"${v}\"' on the default start is an expression\n" +
        "note: the engine reads a start form's version as written, without evaluating it, so looking the form up fails",
    ],
  ])('%s', async (_title, xml, errorClass, message) => {
    const e = await expectRefusal(xmlToIr(xml), errorClass);
    expect(e.message.split('\n').slice(0, 2).join('\n')).toBe(message);
  });
});

describe('xmlToIr: a script loaded from a file', () => {
  const scriptTask = (attrs: string, children = '', wrapper = operatonDoc) =>
    oneNodeDoc('scriptTask', { id: 'ST', attrs, children, doc: wrapper });
  const script = (attrs: string, body = ''): string =>
    `<operaton:script ${attrs}>${body}</operaton:script>`;
  const GROOVY = script(
    'scriptFormat="groovy" resource="deployment://calc.groovy"',
  );
  const LOADED = {
    kind: 'script',
    format: 'groovy',
    code: '',
    resource: 'deployment://calc.groovy',
  } as const;
  const input = (body: string): string =>
    ioBlock(
      `          <operaton:inputParameter name="x">${body}</operaton:inputParameter>`,
    );
  const loadedTask = (format: string, resource: string, code = '') => ({
    kind: 'scriptTask',
    id: 'ST',
    format,
    code,
    resource,
  });

  type Row = [
    title: string,
    xml: string,
    id: string,
    pick: (node: FlowElement) => unknown,
    expected: unknown,
    warnings: ImportWarning[],
  ];
  const whole = (node: FlowElement): unknown => node;
  const inputs = (node: FlowElement): unknown =>
    'inputParameters' in node ? node.inputParameters : undefined;

  const expectImport = async (
    ...[, xml, id, pick, expected, warnings]: Row
  ) => {
    const { processes, warnings: actual } = await xmlToIr(xml);
    expect(pick(byId(onlyProcess(processes), id))).toEqual(expected);
    expect(actual).toEqual(warnings);
  };

  it.each<Row>([
    [
      'a script task loading from the deployment',
      scriptTask(
        'scriptFormat="groovy" operaton:resource="deployment://quote.groovy"',
      ),
      'ST',
      whole,
      loadedTask('groovy', 'deployment://quote.groovy'),
      [],
    ],
    [
      'a script task loading a plain path, which Operaton reads from the classpath',
      scriptTask(
        'scriptFormat="groovy" operaton:resource="scripts/quote.groovy"',
      ),
      'ST',
      whole,
      loadedTask('groovy', 'scripts/quote.groovy'),
      [],
    ],
    [
      'a script task loading from the classpath',
      scriptTask(
        'scriptFormat="javascript" operaton:resource="classpath://quote.js"',
      ),
      'ST',
      whole,
      loadedTask('javascript', 'classpath://quote.js'),
      [],
    ],
    [
      'a script task written with the camunda prefix',
      scriptTask(
        'scriptFormat="groovy" camunda:resource="deployment://quote.groovy"',
        '',
        camundaDoc,
      ),
      'ST',
      whole,
      loadedTask('groovy', 'deployment://quote.groovy'),
      [CAMUNDA_ALIAS_WARNING],
    ],
    [
      'a script task without a scriptFormat loads as juel',
      scriptTask('operaton:resource="deployment://quote.juel"'),
      'ST',
      whole,
      loadedTask('juel', 'deployment://quote.juel'),
      [
        warning(
          'ST',
          "script on 'ST' has no 'scriptFormat' and imports as 'juel'\n" +
            "note: Operaton substitutes its default script language, which is 'juel'",
          'rewritten',
        ),
      ],
    ],
    [
      'a task listener script',
      userTaskWith(
        `<operaton:taskListener event="create">${GROOVY}</operaton:taskListener>`,
      ),
      'Review',
      (node) => ('taskListeners' in node ? node.taskListeners : undefined),
      [{ event: 'create', binding: LOADED }],
      [],
    ],
    [
      'an execution listener script',
      serviceTaskWith(
        `<operaton:executionListener event="start">${GROOVY}</operaton:executionListener>`,
      ),
      'Svc',
      (node) =>
        'executionListeners' in node ? node.executionListeners : undefined,
      [{ event: 'start', binding: LOADED }],
      [],
    ],
    [
      'an input value',
      serviceTaskWith(input(GROOVY)),
      'Svc',
      inputs,
      [ioParam('x', LOADED)],
      [],
    ],
    [
      'an output value',
      serviceTaskWith(
        ioBlock(
          `          <operaton:outputParameter name="y">${GROOVY}</operaton:outputParameter>`,
        ),
      ),
      'Svc',
      (node) =>
        'outputParameters' in node ? node.outputParameters : undefined,
      [ioParam('y', LOADED)],
      [],
    ],
    [
      'a list item',
      serviceTaskWith(input(`<operaton:list>${GROOVY}</operaton:list>`)),
      'Svc',
      inputs,
      [ioParam('x', listValue([LOADED]))],
      [],
    ],
    [
      'a map value',
      serviceTaskWith(
        input(
          `<operaton:map><operaton:entry key="k">${GROOVY}</operaton:entry></operaton:map>`,
        ),
      ),
      'Svc',
      inputs,
      [ioParam('x', mapValue([mapEntry('k', LOADED)]))],
      [],
    ],
    [
      'a connector request value',
      oneNodeDoc('serviceTask', {
        children: extensionElements(
          connector(
            'http-connector',
            `<operaton:inputOutput><operaton:inputParameter name="payload">${GROOVY}</operaton:inputParameter></operaton:inputOutput>`,
          ),
        ),
      }),
      'T',
      (node) => ('binding' in node ? node.binding : undefined),
      {
        kind: 'connector',
        connectorId: 'http-connector',
        inputParameters: [ioParam('payload', LOADED)],
      },
      [],
    ],
    [
      'a dynamic path in groovy, which Operaton evaluates when the script runs',
      serviceTaskWith(
        input(script('scriptFormat="groovy" resource="${scriptPath}"')),
      ),
      'Svc',
      inputs,
      [ioParam('x', { ...LOADED, resource: '${scriptPath}' })],
      [],
    ],
  ])(
    'a loaded script imports with its path in every position Operaton reads one: %s',
    expectImport,
  );

  it.each<Row>([
    [
      'a body beside the path is carried and never runs',
      scriptTask(
        'scriptFormat="groovy" operaton:resource="deployment://quote.groovy"',
        '<bpmn:script>price = 1</bpmn:script>',
      ),
      'ST',
      whole,
      loadedTask('groovy', 'deployment://quote.groovy', 'price = 1'),
      [
        warning(
          'ST',
          "script body on 'ST' never runs\n" +
            "note: Operaton runs the file from 'deployment://quote.groovy' in its place",
          'carriedAsWritten',
        ),
      ],
    ],
    [
      'a blank CDATA body beside the path imports as an empty body',
      scriptTask(
        'scriptFormat="groovy" operaton:resource="deployment://quote.groovy"',
        '<bpmn:script><![CDATA[\n      ]]></bpmn:script>',
      ),
      'ST',
      whole,
      loadedTask('groovy', 'deployment://quote.groovy'),
      [],
    ],
    [
      'a template path in a juel script is a file name',
      serviceTaskWith(
        `<operaton:executionListener event="end">${script('scriptFormat="juel" resource="#{scriptPath}"')}</operaton:executionListener>`,
      ),
      'Svc',
      (node) =>
        'executionListeners' in node ? node.executionListeners : undefined,
      [
        {
          event: 'end',
          binding: {
            kind: 'script',
            format: 'juel',
            code: '',
            resource: '#{scriptPath}',
          },
        },
      ],
      [
        warning(
          'Svc',
          "script path on 'Svc' is never evaluated\n" +
            "note: a juel script loads the file named exactly '#{scriptPath}'",
          'carriedAsWritten',
        ),
      ],
    ],
  ])(
    'a body beside a path and a juel template path are carried with a warning: %s',
    expectImport,
  );
});

describe("xmlToIr: Operaton trims a timer's text before reading it", () => {
  it.each([
    [
      'a cron with line breaks around it',
      'timeCycle',
      '\n      0 0 9 * * MON-FRI\n    ',
      '0 0 9 * * MON-FRI',
    ],
    ['a repeat behind leading whitespace', 'timeCycle', ' R/PT10M', 'R/PT10M'],
    ['a nickname with trailing whitespace', 'timeCycle', '@daily ', '@daily'],
    ['a padded template', 'timeCycle', ' ${cycle} ', '${cycle}'],
    ['a padded duration', 'timeDuration', ' PT5M ', 'PT5M'],
    [
      'a padded date',
      'timeDate',
      ' 2027-01-01T00:00:00 ',
      '2027-01-01T00:00:00',
    ],
  ])('%s', async (_title, child, written, imported) => {
    const { processes } = await xmlToIr(
      operatonDoc`    <bpmn:startEvent id="S"><bpmn:timerEventDefinition><bpmn:${child}>${written}</bpmn:${child}></bpmn:timerEventDefinition></bpmn:startEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />`,
    );
    const start = byId(onlyProcess(processes), 'S');
    expect(
      start.kind === 'startEvent' && start.eventDefinition?.kind === 'timer'
        ? start.eventDefinition.expression
        : undefined,
    ).toBe(imported);
    const { diagnostics } = await validate(irToDsl(processes).source);
    expect(diagnostics.map((d) => d.message)).toEqual([]);
  });
});

describe('xmlToIr: form properties', () => {
  const task = (properties: string, formData = ''): string =>
    oneNodeDoc('userTask', {
      children: extensionElements(`${properties}${formData}`),
    });
  const startOnly = (properties: string): string =>
    operatonDoc`    <bpmn:startEvent id="S">${extensionElements(properties)}</bpmn:startEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />`;
  const spelled = (owner: string, attribute: string, word: string) => ({
    elementId: owner,
    category: 'rewritten',
    message:
      `'${attribute}="${word}"' on form property 'p' of '${owner}' was imported as ${formPropertyBoolean(word)}\n` +
      `note: Operaton reads "${word}" as ${formPropertyBoolean(word)}, and the rebuilt document writes it as "${formPropertyBoolean(word)}"`,
  });
  const MESSAGE_ROOT = '  <bpmn:message id="M" name="m" />\n';

  const formPropertiesOf = (
    process: BpmnProcess,
    id: string,
  ): FormProperty[] | undefined =>
    (
      byId(process, id) as {
        formProperties?: FormProperty[];
      }
    ).formProperties;

  it.each([
    {
      title:
        'every attribute a user task form property carries is read as written',
      xml: task(
        '<operaton:formProperty id="p" name="Amount" type="long" required="true" readable="false" writable="false" variable="total" expression="#{bean.x}" default="5" />',
      ),
      owner: 'T',
      imported: [
        {
          id: 'p',
          name: 'Amount',
          type: 'number',
          required: true,
          readable: false,
          writable: false,
          variable: 'total',
          expression: '#{bean.x}',
          defaultValue: '5',
        },
      ],
      warnings: [],
    },
    {
      title: 'a property without a type stays without one, in document order',
      xml: task(
        '<operaton:formProperty id="b" /><operaton:formProperty id="a" type="string" />',
      ),
      owner: 'T',
      imported: [{ id: 'b' }, { id: 'a', type: 'string' }],
      warnings: [],
    },
    {
      title:
        'an enum property keeps its values in order and a date property its pattern',
      xml: task(
        '<operaton:formProperty id="e" type="enum"><operaton:value id="x" name="Ex" /><operaton:value id="y" /></operaton:formProperty>' +
          '<operaton:formProperty id="d" type="date" datePattern="yyyy-MM-dd" />',
      ),
      owner: 'T',
      imported: [
        {
          id: 'e',
          type: 'enum',
          values: [{ id: 'x', label: 'Ex' }, { id: 'y' }],
        },
        { id: 'd', type: 'date', datePattern: 'yyyy-MM-dd' },
      ],
      warnings: [],
    },
    {
      title:
        'the engine boolean spellings import as booleans, each with a rewritten warning',
      xml: task(
        '<operaton:formProperty id="p" required="yes" readable="off" writable="enabled" />',
      ),
      owner: 'T',
      imported: [{ id: 'p', required: true, readable: false, writable: true }],
      warnings: [
        spelled('T', 'required', 'yes'),
        spelled('T', 'readable', 'off'),
        spelled('T', 'writable', 'enabled'),
      ],
    },
    {
      title: 'a form property beside a form data block leaves both on the task',
      xml: task(
        '<operaton:formProperty id="p" type="string" />',
        '<operaton:formData><operaton:formField id="f" type="string" /></operaton:formData>',
      ),
      owner: 'T',
      imported: [{ id: 'p', type: 'string' }],
      warnings: [],
    },
    {
      title: "the process's own start reads form properties",
      xml: startOnly('<operaton:formProperty id="p" type="boolean" />'),
      owner: 'S',
      imported: [{ id: 'p', type: 'boolean' }],
      warnings: [],
    },
    {
      title:
        'a date pattern on another type and values on a non-enum are dropped, as on a form field',
      xml: task(
        '<operaton:formProperty id="p" type="string" datePattern="dd" ><operaton:value id="x" /></operaton:formProperty>',
      ),
      owner: 'T',
      imported: [{ id: 'p', type: 'string' }],
      warnings: [
        {
          elementId: 'T',
          category: 'extensionAttribute',
          message:
            "'datePattern' on form property 'p' of 'T' was not imported\n" +
            'note: Operaton reads it on a date property alone',
        },
        {
          elementId: 'T',
          category: 'extensionAttribute',
          message:
            "1 'operaton:value' child of form property 'p' of 'T' was not imported\n" +
            'note: Operaton reads them on an enum property alone',
        },
      ],
    },
    {
      title:
        'an attribute the engine never reads on a form property is dropped without an engine read',
      xml: task('<operaton:formProperty id="p" value="x" />'),
      owner: 'T',
      imported: [{ id: 'p' }],
      warnings: [
        unread(
          "'value' on an 'operaton:formProperty' named 'p'",
          'T',
          "an 'operaton:formProperty'",
        ),
      ],
    },
  ])('$title', async ({ xml, owner, imported, warnings }) => {
    const result = await xmlToIr(xml);
    expect(formPropertiesOf(result.processes[0], owner)).toEqual(imported);
    expect(result.warnings).toEqual(warnings);
  });

  it('the camunda: spelling imports the same form property with exactly the namespace warning', async () => {
    const { processes, warnings } = await xmlToIr(
      camundaDoc`    <bpmn:startEvent id="S" />
    <bpmn:userTask id="T">${extensionElements('<camunda:formProperty id="p" type="long" />')}</bpmn:userTask>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />
    <bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="E" />`,
    );
    expect(formPropertiesOf(processes[0], 'T')).toEqual([
      { id: 'p', type: 'number' },
    ]);
    expect(warnings).toEqual([CAMUNDA_ALIAS_WARNING]);
  });

  it.each([
    {
      title:
        'a start that is not the process initial start drops its form property',
      xml: operatonDefs`${MESSAGE_ROOT}  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
    <bpmn:startEvent id="S" />
    <bpmn:startEvent id="MS">${extensionElements('<operaton:formProperty id="p" />')}<bpmn:messageEventDefinition messageRef="M" /></bpmn:startEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />
    <bpmn:sequenceFlow id="F2" sourceRef="MS" targetRef="E" />
  </bpmn:process>`,
      owner: 'MS',
      tag: "a 'bpmn:startEvent'",
    },
    {
      title: 'a sub-process start drops its form property',
      xml: operatonDoc`    <bpmn:startEvent id="S" />
    <bpmn:subProcess id="Sub">
      <bpmn:startEvent id="SubStart">${extensionElements('<operaton:formProperty id="p" />')}</bpmn:startEvent>
      <bpmn:endEvent id="SubEnd" />
      <bpmn:sequenceFlow id="SF1" sourceRef="SubStart" targetRef="SubEnd" />
    </bpmn:subProcess>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Sub" />
    <bpmn:sequenceFlow id="F2" sourceRef="Sub" targetRef="E" />`,
      owner: 'SubStart',
      tag: "a 'bpmn:startEvent'",
    },
    {
      title: 'a service task drops its form property',
      xml: oneNodeDoc('serviceTask', {
        attrs: 'operaton:class="a.B"',
        children: extensionElements('<operaton:formProperty id="p" />'),
      }),
      owner: 'T',
      tag: "a 'bpmn:serviceTask'",
    },
    {
      title: 'a generic task drops its form property',
      xml: oneNodeDoc('task', {
        children: extensionElements('<operaton:formProperty id="p" />'),
      }),
      owner: 'T',
      tag: "a 'bpmn:task'",
    },
    {
      title: 'a call activity drops its form property',
      xml: oneNodeDoc('callActivity', {
        attrs: 'calledElement="other"',
        children: extensionElements('<operaton:formProperty id="p" />'),
      }),
      owner: 'T',
      tag: "a 'bpmn:callActivity'",
    },
  ])('$title, without an engine read', async ({ xml, owner, tag }) => {
    const { processes, warnings } = await xmlToIr(xml);
    expect(
      processes
        .flatMap((p) => [...eachElement(p)])
        .filter((e) => 'formProperties' in e),
    ).toEqual([]);
    expect(warnings).toEqual([
      unread("'operaton:formProperty' named 'p'", owner, tag),
    ]);
  });

  it.each([
    [
      'an id is refused',
      '<operaton:formProperty type="string" />',
      "'operaton:FormProperty' is missing its required 'id' attribute",
    ],
    [
      'a flag the engine cannot read is refused',
      '<operaton:formProperty id="p" required="maybe" />',
      "the Operaton extension content on 'T' cannot be imported: required=\"maybe\" on form property 'p' of 'T' is not a boolean\n" +
        'note: Operaton fails the deployment on a flag that is not true, enabled, on, active, yes, false, disabled, off, inactive, or no',
    ],
    [
      'a type no form type is registered under is refused as a form property',
      '<operaton:formProperty id="p" type="double" />',
      "form property 'p' on 'T' has the unsupported type 'double'\n" +
        "note: the supported form property types are 'string', 'long', 'boolean', 'date', and 'enum'",
    ],
    [
      'an id with a line break, which backticks cannot carry, is refused',
      '<operaton:formProperty id="p&#10;q" />',
      "the form property id 'p\\nq' is one the script cannot spell\n" +
        'note: the id keys the property in the form data, so writing another would change what runs, and a line break cannot be written even in backticks',
    ],
  ])('%s', async (_title, property, message) => {
    await expect(xmlToIr(task(property))).rejects.toThrow(message);
  });

  it('a form property id that is a keyword or holds a space imports as written and prints in backticks that re-parse', async () => {
    const { processes, warnings } = await xmlToIr(
      task(
        '<operaton:formProperty id="start" /><operaton:formProperty id="a b" type="string" />',
      ),
    );
    expect(formPropertiesOf(processes[0], 'T')).toEqual([
      { id: 'start' },
      { id: 'a b', type: 'string' },
    ]);
    expect(warnings).toEqual([]);
    const { source } = irToDsl(processes);
    expect(
      source.split('\n').filter((line) => /^\s+`.+`: /.test(line)),
    ).toEqual(['      `start`: any', '      `a b`: string']);
    const { diagnostics } = await validate(source);
    expect(diagnostics.map((d) => d.message)).toEqual([]);
  });

  it('a form field id that is a keyword or holds a space imports as written, prints in backticks that re-parse, and a line break refuses', async () => {
    const fields = (xml: string) =>
      oneNodeDoc('userTask', { children: extensionElements(formOn(xml)) });
    const { processes, warnings } = await xmlToIr(
      fields(
        '<operaton:formField id="start" type="string" /><operaton:formField id="a b" type="string" />',
      ),
    );
    expect(
      (byId(processes[0], 'T') as { formFields?: FormField[] }).formFields,
    ).toEqual([
      { id: 'start', type: 'string' },
      { id: 'a b', type: 'string' },
    ]);
    expect(warnings).toEqual([]);
    const { source } = irToDsl(processes);
    expect(
      source.split('\n').filter((line) => /^\s+`.+`: /.test(line)),
    ).toEqual(['      `start`: string', '      `a b`: string']);
    const { diagnostics } = await validate(source);
    expect(diagnostics.map((d) => d.message)).toEqual([]);

    await expect(
      xmlToIr(fields('<operaton:formField id="p&#10;q" type="string" />')),
    ).rejects.toThrow(
      "the form field id 'p\\nq' is one the script cannot spell\n" +
        'note: the id is the variable the engine sets, so writing another would change what runs, and a line break cannot be written even in backticks',
    );
  });
});

describe('xmlToIr: a message or signal reference written as a qualified name', () => {
  const TARGET = 'http://test';
  /** The process's content, with the message and signal roots it refers to. */
  const qnameDoc = (
    body: string,
    declaration: string | undefined = `xmlns:tns="${TARGET}"`,
  ): string =>
    bpmnDefs`  <bpmn:message id="Msg" name="Ping" />
  <bpmn:signal id="Sig" name="Go" />
  <bpmn:process id="p" isExecutable="true" ${TIME_TO_LIVE}>
${body}
  </bpmn:process>`.replace(
      `targetNamespace="${TARGET}"`,
      `targetNamespace="${TARGET}" ${declaration}`,
    );
  const start = (definition: string): string =>
    `    <bpmn:startEvent id="S">${definition}</bpmn:startEvent>
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />`;
  const messageStart = (ref: string): string =>
    start(`<bpmn:messageEventDefinition messageRef="${ref}" />`);
  const signalStart = (ref: string): string =>
    start(`<bpmn:signalEventDefinition signalRef="${ref}" />`);
  const receive = (ref: string): string =>
    `    <bpmn:startEvent id="S" />
    <bpmn:receiveTask id="S2" messageRef="${ref}" />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="S2" />
    <bpmn:sequenceFlow id="F2" sourceRef="S2" targetRef="E" />`;

  it.each([
    [
      'a message start whose prefix is bound to the target namespace',
      messageStart('tns:Msg'),
      'S',
      { kind: 'message', messageName: 'Ping' },
    ],
    [
      'a signal start whose prefix is bound to the target namespace',
      signalStart('tns:Sig'),
      'S',
      { kind: 'signal', signalName: 'Go' },
    ],
    [
      'a receive task whose prefix is bound to the target namespace',
      receive('tns:Msg'),
      'S2',
      undefined,
    ],
  ])(
    '%s resolves to the root, as the engine does',
    async (_title, body, id, eventDefinition) => {
      const { processes } = await xmlToIr(qnameDoc(body));
      const node = byId(processes[0], id);
      if (eventDefinition === undefined) {
        expect(node).toMatchObject({
          kind: 'receiveTask',
          messageName: 'Ping',
        });
      } else {
        expect(node).toMatchObject({ eventDefinition });
      }
      const { diagnostics } = await validate(irToDsl(processes).source);
      expect(diagnostics.map((d) => d.message)).toEqual([]);
    },
  );

  const NO_MESSAGE_ROOT =
    "its message reference ('messageRef=\"tns:Msg\"') names no 'bpmn:Message' root";
  it.each([
    [
      'a prefix bound to another namespace than the target',
      qnameDoc(messageStart('tns:Msg'), 'xmlns:tns="http://other"'),
      NO_MESSAGE_ROOT,
    ],
    [
      'a prefix bound to the target namespace and an id no message carries',
      qnameDoc(messageStart('tns:Nope')),
      "its message reference ('messageRef=\"tns:Nope\"') names no 'bpmn:Message' root",
    ],
    [
      'a signal prefix bound to another namespace than the target',
      qnameDoc(signalStart('tns:Sig'), 'xmlns:tns="http://other"'),
      "its signal reference ('signalRef=\"tns:Sig\"') names no 'bpmn:Signal' root",
    ],
  ])('%s still refuses', async (_title, xml, detail) => {
    await expectEventRefusal(xml, 'S', detail, [
      "note: BPMNscript matches it to a root id as written, and Operaton refuses a reference it cannot resolve through the document's namespace declarations",
    ]);
  });
});

describe('xmlToIr: a parallel join that only one token can reach', () => {
  // `ParallelGatewayActivityBehavior` fires only once a token waits on every
  // incoming flow, so a join behind nothing that splits a token waits forever.
  const joinDoc = (head: string, flows: string): string =>
    operatonDoc`    <bpmn:startEvent id="S" />
    ${head}
    <bpmn:task id="A" />
    <bpmn:task id="B" />
    <bpmn:parallelGateway id="J" />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="fA" sourceRef="A" targetRef="J" />
    <bpmn:sequenceFlow id="fB" sourceRef="B" targetRef="J" />
    <bpmn:sequenceFlow id="fJ" sourceRef="J" targetRef="E" />
${flows}`;
  const flow = (id: string, from: string, to: string, condition?: string) =>
    condition === undefined
      ? `    <bpmn:sequenceFlow id="${id}" sourceRef="${from}" targetRef="${to}" />`
      : `    <bpmn:sequenceFlow id="${id}" sourceRef="${from}" targetRef="${to}"><bpmn:conditionExpression>${condition}</bpmn:conditionExpression></bpmn:sequenceFlow>`;
  it.each<[title: string, head: string, flows: string[]]>([
    [
      'the join of an exclusive split',
      '',
      [
        flow('f0', 'S', 'X'),
        flow('f1', 'X', 'A', '${a}'),
        flow('f2', 'X', 'B'),
      ],
    ],
    [
      'a join of an exclusive split that forks again',
      '<bpmn:task id="C" />',
      [
        flow('f0', 'S', 'X'),
        flow('f1', 'X', 'A', '${a}'),
        flow('f2', 'X', 'B'),
        flow('f3', 'J', 'C'),
      ],
    ],
  ])('refuses %s', async (_title, head, flows) => {
    const e = await expectRefusal<UnsupportedGatewayShapeError>(
      xmlToIr(
        joinDoc(
          `<bpmn:exclusiveGateway id="X" default="f2" />${head}`,
          flows.join('\n'),
        ),
      ),
      UnsupportedGatewayShapeError,
      'it waits for a token on each of its 2 incoming flows',
    );
    expect([e.elementId, e.message]).toEqual([
      'J',
      "parallel gateway 'J' cannot be imported\n" +
        'note: it waits for a token on each of its 2 incoming flows, and at most one reaches it, so Operaton keeps the run waiting there forever\n' +
        'help: join the routes with an exclusive gateway if the run is meant to go on',
    ]);
  });

  it.each<[title: string, head: string, flows: string[]]>([
    [
      'a parallel fork',
      '<bpmn:parallelGateway id="X" />',
      [flow('f0', 'S', 'X'), flow('f1', 'X', 'A'), flow('f2', 'X', 'B')],
    ],
    [
      'a parallel fork, the join forking again,',
      '<bpmn:parallelGateway id="X" /><bpmn:task id="C" />',
      [
        flow('f0', 'S', 'X'),
        flow('f1', 'X', 'A'),
        flow('f2', 'X', 'B'),
        flow('f3', 'J', 'C'),
      ],
    ],
    [
      'a step whose routes can both be taken',
      '<bpmn:task id="X" />',
      [
        flow('f0', 'S', 'X'),
        flow('f1', 'X', 'A', '${a}'),
        flow('f2', 'X', 'B', '${b}'),
      ],
    ],
    [
      'an exclusive split behind a fork whose two tokens meet ahead of it',
      '<bpmn:parallelGateway id="F" /><bpmn:task id="T1" /><bpmn:task id="T2" /><bpmn:exclusiveGateway id="X" />',
      [
        flow('f0', 'S', 'F'),
        flow('f3', 'F', 'T1'),
        flow('f4', 'F', 'T2'),
        flow('f5', 'T1', 'X'),
        flow('f6', 'T2', 'X'),
        flow('f1', 'X', 'A', '${a}'),
        flow('f2', 'X', 'B', '${!a}'),
      ],
    ],
    [
      'an unreachable exclusive split, which the print leaves out,',
      '<bpmn:exclusiveGateway id="X" />',
      [
        flow('f0', 'S', 'E'),
        flow('f1', 'X', 'A', '${a}'),
        flow('f2', 'X', 'B', '${!a}'),
      ],
    ],
  ])('imports a join that %s feeds', async (_title, head, flows) => {
    const {
      processes: [process],
    } = await xmlToIr(joinDoc(head, flows.join('\n')));
    expect(process!.flowElements.find((el) => el.id === 'J')?.kind).toBe(
      'parallelGateway',
    );
  });
});
