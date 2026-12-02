// Documents the engine deploys and runs import, print without a validator
// error and rebuild an equivalent model, and documents it deploys but fails on
// are refused. Each fixture is the smallest document that holds the shape.

import { describe, it, expect } from 'vitest';
import { Diagnostic, DiagnosticSeverity } from 'vscode-languageserver-types';

import {
  astToIr,
  irToXml,
  LayoutError,
  UnsupportedConditionExpressionError,
  UnsupportedErrorMappingError,
  UnsupportedEventFeatureError,
  UnsupportedExtensionFormError,
  UnsupportedFormFieldConstraintError,
  UnsupportedLoopCharacteristicsError,
  UnsupportedServiceTaskFormError,
  xmlToIr,
} from '@bpmn-script/transform';

import { bpmnDoc } from './helpers/bpmn-doc.js';
import { compareModels } from './helpers/model-equivalence.js';
import {
  onlyProcess,
  parseToAst,
  printDsl,
  validate,
} from './helpers/pipeline.js';

const START_END_FLOWS = (id: string) =>
  `    <bpmn:sequenceFlow id="Flow_S_${id}" sourceRef="S" targetRef="${id}" />\n` +
  `    <bpmn:sequenceFlow id="Flow_${id}_E" sourceRef="${id}" targetRef="E" />`;

/** Start `S` -> `element` (whose id is `id`) -> end `E`. */
const oneStep = (id: string, element: string) =>
  bpmnDoc(
    '    <bpmn:startEvent id="S" />\n' +
      `    ${element}\n` +
      '    <bpmn:endEvent id="E" />\n' +
      START_END_FLOWS(id),
  );

const withProcessAttrs = (xml: string, attrs: string) =>
  xml.replace('<bpmn:process id="p"', `<bpmn:process id="p" ${attrs}`);

const extension = (children: string) =>
  `<bpmn:extensionElements>${children}</bpmn:extensionElements>`;

const userTaskForm = (id: string, fields: string) =>
  `<bpmn:userTask id="${id}">${extension(`<operaton:formData>${fields}</operaton:formData>`)}</bpmn:userTask>`;

const field = (id: string, type: string, attrs = '', children = '') =>
  `<operaton:formField id="${id}" type="${type}" ${attrs}>${children}</operaton:formField>`;

/** Start -> `first` -> gateway -> `Big` when `condition` holds, else `Small` -> end. */
const branching = (first: string, condition: string) =>
  bpmnDoc(
    '    <bpmn:startEvent id="S" />\n' +
      `    ${first}\n` +
      '    <bpmn:exclusiveGateway id="G" default="F_G_Small" />\n' +
      '    <bpmn:userTask id="Big" />\n' +
      '    <bpmn:userTask id="Small" />\n' +
      '    <bpmn:endEvent id="E" />\n' +
      '    <bpmn:sequenceFlow id="F_S_A" sourceRef="S" targetRef="A" />\n' +
      '    <bpmn:sequenceFlow id="F_A_G" sourceRef="A" targetRef="G" />\n' +
      `    <bpmn:sequenceFlow id="F_G_Big" sourceRef="G" targetRef="Big"><bpmn:conditionExpression>${condition}</bpmn:conditionExpression></bpmn:sequenceFlow>\n` +
      '    <bpmn:sequenceFlow id="F_G_Small" sourceRef="G" targetRef="Small" />\n' +
      '    <bpmn:sequenceFlow id="F_Big_E" sourceRef="Big" targetRef="E" />\n' +
      '    <bpmn:sequenceFlow id="F_Small_E" sourceRef="Small" targetRef="E" />',
  );

const errorHandler = (id: string, definition: string) =>
  `    <bpmn:subProcess id="${id}" triggeredByEvent="true">\n` +
  `      <bpmn:startEvent id="${id}Start">${definition}</bpmn:startEvent>\n` +
  `      <bpmn:endEvent id="${id}End" />\n` +
  `      <bpmn:sequenceFlow id="${id}Flow" sourceRef="${id}Start" targetRef="${id}End" />\n` +
  '    </bpmn:subProcess>\n';

/** `S -> E`, with the start's attributes and children and the process's leading children. */
const startToEnd = (startAttrs = '', startChildren = '', leading = '') =>
  bpmnDoc(
    leading +
      `    <bpmn:startEvent id="S" ${startAttrs}>${startChildren}</bpmn:startEvent>\n` +
      '    <bpmn:endEvent id="E" />\n' +
      '    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />',
  );

const SIGNAL_ROOT = '  <bpmn:signal id="Sig" name="sig" />\n';
const MESSAGE_ROOT = '  <bpmn:message id="M" name="m" />\n';

const io = (params: string) =>
  extension(`<operaton:inputOutput>${params}</operaton:inputOutput>`);
const inputParam = (name: string, value: string) =>
  `<operaton:inputParameter name="${name}">${value}</operaton:inputParameter>`;
const outputParam = (name: string, value: string) =>
  `<operaton:outputParameter name="${name}">${value}</operaton:outputParameter>`;

/** `S -> Ev -> E`, where `Ev` is the given intermediate event. */
const intermediate = (element: string, roots: string) =>
  bpmnDoc(
    '    <bpmn:startEvent id="S" />\n' +
      `    ${element}\n` +
      '    <bpmn:endEvent id="E" />\n' +
      START_END_FLOWS('Ev'),
    roots,
  );

const keyForm = extension(
  '<operaton:formData businessKey="key">' +
    field('key', 'string') +
    field('note', 'string') +
    '</operaton:formData>',
);

const connector = (id: string, params = '') =>
  `<operaton:connector><operaton:connectorId>${id}</operaton:connectorId>` +
  (params === ''
    ? ''
    : `<operaton:inputOutput>${params}</operaton:inputOutput>`) +
  '</operaton:connector>';

/** The connector shapes of the corpus, each on the step that carries it. */
const CONNECTOR_SHAPES = [
  [
    'an HTTP connector with a headers map, an expression payload and a script response',
    `<bpmn:serviceTask id="T">${extension(
      connector(
        'http-connector',
        inputParam('url', 'http://example.com/orders') +
          inputParam('method', 'POST') +
          inputParam(
            'headers',
            '<operaton:map><operaton:entry key="Content-Type">application/json</operaton:entry></operaton:map>',
          ) +
          inputParam('payload', '${order}') +
          outputParam('status', '${statusCode}') +
          outputParam(
            'body',
            '<operaton:script scriptFormat="groovy">S(response).prop("id")</operaton:script>',
          ),
      ),
    )}</bpmn:serviceTask>`,
  ],
  [
    'a mail connector on a send task with a list of recipients',
    `<bpmn:sendTask id="T">${extension(
      connector(
        'mail-send',
        inputParam(
          'to',
          '<operaton:list><operaton:value>a@example.com</operaton:value><operaton:value>b@example.com</operaton:value></operaton:list>',
        ) + inputParam('subject', 'Hello'),
      ),
    )}</bpmn:sendTask>`,
  ],
  [
    'a connector with no parameters on a business rule task',
    `<bpmn:businessRuleTask id="T">${extension(connector('soap-http-connector'))}</bpmn:businessRuleTask>`,
  ],
  [
    "a connector beside the step's own mapping, with request names that are no variables",
    `<bpmn:serviceTask id="T" operaton:asyncBefore="true">${extension(
      connector(
        'http-connector',
        inputParam('in', '${base}/version') +
          inputParam('Content Type', 'text/plain') +
          outputParam('status', '${statusCode}'),
      ) +
        '<operaton:inputOutput>' +
        inputParam('base', 'http://localhost:8080') +
        outputParam('reachable', '${status == 200}') +
        '</operaton:inputOutput>',
    )}</bpmn:serviceTask>`,
  ],
] as const;

const scriptedFlow = (attrs: string, body: string) =>
  branching('<bpmn:userTask id="A" />', body).replace(
    '<bpmn:conditionExpression>',
    `<bpmn:conditionExpression ${attrs}>`,
  );

const scriptedCondition = (attrs: string, body: string) =>
  `<bpmn:conditionalEventDefinition id="d"><bpmn:condition ${attrs}>${body}</bpmn:condition></bpmn:conditionalEventDefinition>`;

/** The script conditions of the corpus, each in the smallest document that holds it. */
const SCRIPT_CONDITION_SHAPES = [
  [
    'a groovy flow condition in CDATA reading a variable through the execution',
    scriptedFlow(
      'language="groovy"',
      '<![CDATA[ execution.getVariable("orchestrationStatus") == "Created" ]]>',
    ),
  ],
  [
    'a groovy flow condition whose source is a template the engine evaluates to the script',
    scriptedFlow('language="groovy"', '${routingScript}'),
  ],
  [
    'a multi-line groovy flow condition with an import',
    scriptedFlow(
      'language="groovy"',
      '<![CDATA[\nimport groovy.json.JsonSlurper\ndef order = new JsonSlurper().parseText(execution.getVariable("order"))\norder.total > 100\n]]>',
    ),
  ],
  [
    'a flow condition loaded from the deployment',
    scriptedFlow(
      'language="groovy" operaton:resource="deployment://route.groovy"',
      '',
    ),
  ],
  [
    'a flow condition loaded from the classpath',
    scriptedFlow(
      'language="javascript" operaton:resource="classpath://route.js"',
      '',
    ),
  ],
  [
    'a conditional boundary with a groovy condition',
    bpmnDoc(
      '    <bpmn:startEvent id="S" />\n' +
        '    <bpmn:userTask id="T" />\n' +
        `    <bpmn:boundaryEvent id="B" attachedToRef="T">${scriptedCondition('language="groovy"', 'execution.getVariable("stale") == true')}</bpmn:boundaryEvent>\n` +
        '    <bpmn:endEvent id="E" />\n' +
        '    <bpmn:endEvent id="E2" />\n' +
        START_END_FLOWS('T') +
        '\n    <bpmn:sequenceFlow id="Flow_B_E2" sourceRef="B" targetRef="E2" />',
    ),
  ],
  [
    'a conditional start with a groovy condition',
    startToEnd(
      '',
      scriptedCondition('language="groovy"', 'execution.getVariable("go")'),
    ),
  ],
  [
    'a non-interrupting event sub-process started by a groovy condition',
    bpmnDoc(
      '    <bpmn:startEvent id="S" />\n' +
        '    <bpmn:userTask id="T" />\n' +
        '    <bpmn:endEvent id="E" />\n' +
        START_END_FLOWS('T') +
        '\n    <bpmn:subProcess id="H" triggeredByEvent="true">\n' +
        `      <bpmn:startEvent id="HS" isInterrupting="false">${scriptedCondition('language="groovy"', 'x &gt; 1')}</bpmn:startEvent>\n` +
        '      <bpmn:endEvent id="HE" />\n' +
        '      <bpmn:sequenceFlow id="HF" sourceRef="HS" targetRef="HE" />\n' +
        '    </bpmn:subProcess>',
    ),
  ],
  [
    'an inclusive split with a groovy route and an unconditioned one',
    bpmnDoc(
      '    <bpmn:startEvent id="S" />\n' +
        '    <bpmn:inclusiveGateway id="G" />\n' +
        '    <bpmn:userTask id="A" />\n' +
        '    <bpmn:userTask id="B" />\n' +
        '    <bpmn:inclusiveGateway id="J" />\n' +
        '    <bpmn:endEvent id="E" />\n' +
        '    <bpmn:sequenceFlow id="F0" sourceRef="S" targetRef="G" />\n' +
        '    <bpmn:sequenceFlow id="F1" sourceRef="G" targetRef="A"><bpmn:conditionExpression language="groovy">a == ")"</bpmn:conditionExpression></bpmn:sequenceFlow>\n' +
        '    <bpmn:sequenceFlow id="F2" sourceRef="G" targetRef="B" />\n' +
        '    <bpmn:sequenceFlow id="F3" sourceRef="A" targetRef="J" />\n' +
        '    <bpmn:sequenceFlow id="F4" sourceRef="B" targetRef="J" />\n' +
        '    <bpmn:sequenceFlow id="F5" sourceRef="J" targetRef="E" />',
    ),
  ],
  [
    'a loop back edge with a multi-line groovy condition',
    bpmnDoc(
      '    <bpmn:startEvent id="S" />\n' +
        '    <bpmn:userTask id="A" />\n' +
        '    <bpmn:exclusiveGateway id="L" default="FX" />\n' +
        '    <bpmn:endEvent id="E" />\n' +
        '    <bpmn:sequenceFlow id="F0" sourceRef="S" targetRef="A" />\n' +
        '    <bpmn:sequenceFlow id="F1" sourceRef="A" targetRef="L" />\n' +
        '    <bpmn:sequenceFlow id="FB" sourceRef="L" targetRef="A"><bpmn:conditionExpression language="groovy">again\n  &amp;&amp; more</bpmn:conditionExpression></bpmn:sequenceFlow>\n' +
        '    <bpmn:sequenceFlow id="FX" sourceRef="L" targetRef="E" />',
    ),
  ],
] as const;

/** Imports, prints, validates, rebuilds through the XML writer and compares. */
async function carried(xml: string) {
  const {
    processes: [ir],
    warnings,
  } = await xmlToIr(xml);
  const dsl = printDsl(ir);
  const { diagnostics } = await validate(dsl);
  const rebuilt = astToIr(await parseToAst(dsl));
  const rebuiltXml = await irToXml(rebuilt).catch((e: unknown) => {
    if (e instanceof LayoutError) return e.xml;
    throw e;
  });
  const reimported = onlyProcess((await xmlToIr(rebuiltXml)).processes);
  return {
    dsl,
    rebuiltXml,
    warnings,
    diagnostics: diagnostics.map((d) => [
      d.severity === DiagnosticSeverity.Error ? 'error' : 'warning',
      Diagnostic.getMessageString(d).split('\n')[0],
    ]),
    comparison: compareModels(ir, reimported),
  };
}

describe('shapes the engine deploys and runs import clean and rebuild an equivalent model', () => {
  it.each([
    [
      'a freemarker script task',
      oneStep(
        'T',
        '<bpmn:scriptTask id="T" scriptFormat="freemarker"><bpmn:script>hello</bpmn:script></bpmn:scriptTask>',
      ),
      [],
    ],
    [
      'a script task in a language no engine is known to register',
      oneStep(
        'T',
        '<bpmn:scriptTask id="T" scriptFormat="cobol"><bpmn:script>MOVE 1 TO X</bpmn:script></bpmn:scriptTask>',
      ),
      [['warning', "script task 'T' has an unsupported language tag 'cobol'"]],
    ],
    [
      'a form field typed twice',
      bpmnDoc(
        '    <bpmn:startEvent id="S" />\n' +
          `    ${userTaskForm('A', field('x', 'string'))}\n` +
          `    ${userTaskForm('B', field('x', 'long'))}\n` +
          '    <bpmn:endEvent id="E" />\n' +
          '    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="A" />\n' +
          '    <bpmn:sequenceFlow id="F2" sourceRef="A" targetRef="B" />\n' +
          '    <bpmn:sequenceFlow id="F3" sourceRef="B" targetRef="E" />',
      ),
      [
        [
          'warning',
          "form field 'x' is typed 'number', but 'x' is already declared as 'string'",
        ],
      ],
    ],
    [
      'an empty expression on an execution listener',
      oneStep(
        'T',
        `<bpmn:serviceTask id="T" operaton:class="com.example.Svc">${extension('<operaton:executionListener event="start" expression="" />')}</bpmn:serviceTask>`,
      ),
      [['warning', "setting 'expression' is empty"]],
    ],
    [
      'a duplicate call-activity mapping target',
      oneStep(
        'T',
        `<bpmn:callActivity id="T" calledElement="sub">${extension('<operaton:in source="a" target="x" /><operaton:in source="b" target="x" />')}</bpmn:callActivity>`,
      ),
      [['warning', "duplicate 'in' mapping target 'x'"]],
    ],
    [
      'a boolean form default other than true or false',
      oneStep(
        'T',
        userTaskForm('T', field('ok', 'boolean', 'defaultValue="yes"')),
      ),
      [
        [
          'warning',
          'the default "yes" of boolean field \'ok\' is not "true" or "false"',
        ],
      ],
    ],
    [
      'a shell flag spelled TRUE',
      oneStep(
        'T',
        `<bpmn:serviceTask id="T" operaton:type="shell">${extension(
          '<operaton:field name="command"><operaton:string>ls</operaton:string></operaton:field>' +
            '<operaton:field name="wait"><operaton:string>TRUE</operaton:string></operaton:field>',
        )}</bpmn:serviceTask>`,
      ),
      [['warning', 'field \'wait\' on a shell task is not "true" or "false"']],
    ],
    [
      'two catch-all error handlers in one scope',
      bpmnDoc(
        '    <bpmn:startEvent id="S" />\n' +
          '    <bpmn:userTask id="T" />\n' +
          '    <bpmn:endEvent id="E" />\n' +
          START_END_FLOWS('T') +
          '\n' +
          errorHandler('H1', '<bpmn:errorEventDefinition id="d1" />') +
          errorHandler('H2', '<bpmn:errorEventDefinition id="d2" />'),
      ),
      [
        [
          'warning',
          "another 'on error' handler already catches every event of this kind on scope 'p'",
        ],
      ],
    ],
    [
      'a hyphenated error variable',
      bpmnDoc(
        '    <bpmn:startEvent id="S" />\n' +
          '    <bpmn:userTask id="T" />\n' +
          '    <bpmn:boundaryEvent id="B" attachedToRef="T">\n' +
          '      <bpmn:errorEventDefinition id="d" operaton:errorCodeVariable="ERROR-CODE" />\n' +
          '    </bpmn:boundaryEvent>\n' +
          '    <bpmn:endEvent id="E" />\n' +
          '    <bpmn:endEvent id="E2" />\n' +
          START_END_FLOWS('T') +
          '\n    <bpmn:sequenceFlow id="Flow_B_E2" sourceRef="B" targetRef="E2" />',
      ),
      [],
    ],
    [
      'a timer date with one-digit fields',
      bpmnDoc(
        '    <bpmn:startEvent id="S">\n' +
          '      <bpmn:timerEventDefinition><bpmn:timeDate>2020-12-3T10:00:00Z</bpmn:timeDate></bpmn:timerEventDefinition>\n' +
          '    </bpmn:startEvent>\n' +
          '    <bpmn:userTask id="T" />\n' +
          '    <bpmn:endEvent id="E" />\n' +
          START_END_FLOWS('T'),
      ),
      [],
    ],
    [
      'a string variable compared with a number',
      branching(userTaskForm('A', field('s', 'string')), '${s &lt; 3}'),
      [
        [
          'warning',
          "variable 's' of type 'string' is compared with a number using '<'",
        ],
      ],
    ],
    [
      'an expression in candidateStarterUsers',
      withProcessAttrs(
        oneStep('T', '<bpmn:userTask id="T" />'),
        'operaton:candidateStarterUsers="${starters}"',
      ),
      [
        [
          'warning',
          'setting \'candidateStarterUsers\' holds a "${...}" template, which the engine never evaluates',
        ],
      ],
    ],
    [
      'an error mapping that opens with a template',
      errorMappingDoc('expression="${a}==&quot;ok&quot;"'),
      [],
    ],
    [
      'a loop count with text after its template',
      multiInstance('<bpmn:loopCardinality>${a}x</bpmn:loopCardinality>'),
      [],
    ],
    [
      'a number form default with text before its template',
      oneStep(
        'T',
        userTaskForm('T', field('n', 'long', 'defaultValue="1${days}"')),
      ),
      [],
    ],
    [
      'process listeners: a class with an injected field, an expression and a script',
      startToEnd(
        '',
        '',
        `    ${extension(
          '<operaton:executionListener event="start" class="com.example.Audit"><operaton:field name="level" stringValue="info" /></operaton:executionListener>' +
            '<operaton:executionListener event="end" expression="${audit.done(execution)}" />' +
            '<operaton:executionListener event="start"><operaton:script scriptFormat="groovy">println 1</operaton:script></operaton:executionListener>',
        )}\n`,
      ),
      [],
    ],
    [
      'process priorities, a number and an expression',
      withProcessAttrs(
        startToEnd(),
        'operaton:jobPriority="10" operaton:taskPriority="${priority}"',
      ),
      [],
    ],
    [
      'a form key on the start',
      startToEnd('operaton:formKey="embedded:app:forms/start.html"'),
      [],
    ],
    [
      'a form reference pinned to a version on the start',
      startToEnd(
        'operaton:formRef="start-form" operaton:formRefBinding="version" operaton:formRefVersion="3"',
      ),
      [],
    ],
    [
      'a form key on a message start beside a plain start, which never shows it',
      bpmnDoc(
        '    <bpmn:startEvent id="S" />\n' +
          '    <bpmn:startEvent id="MS" operaton:formKey="app:never-shown"><bpmn:messageEventDefinition messageRef="M" /></bpmn:startEvent>\n' +
          '    <bpmn:endEvent id="E" />\n' +
          '    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />\n' +
          '    <bpmn:sequenceFlow id="F2" sourceRef="MS" targetRef="E" />',
        MESSAGE_ROOT,
      ),
      [['warning', 'this start form is never shown']],
    ],
    [
      'a form key beside a form reference with a version beside a latest binding on a message start beside a plain start, which Operaton ignores',
      bpmnDoc(
        '    <bpmn:startEvent id="S" />\n' +
          '    <bpmn:startEvent id="MS" operaton:formKey="app:a" operaton:formRef="b" operaton:formRefBinding="latest" operaton:formRefVersion="3"><bpmn:messageEventDefinition messageRef="M" /></bpmn:startEvent>\n' +
          '    <bpmn:endEvent id="E" />\n' +
          '    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />\n' +
          '    <bpmn:sequenceFlow id="F2" sourceRef="MS" targetRef="E" />',
        MESSAGE_ROOT,
      ),
      [
        ['warning', 'this start form is never shown'],
        ['warning', 'this start form is never shown'],
      ],
    ],
    ...(
      [
        ['a word', 'operaton:formRefBinding="version"', 'abc'],
        ['an empty string', 'operaton:formRefBinding="latest"', ''],
        ['a padded number', 'operaton:formRefBinding="deployment"', ' 3'],
        ['zero', '', '0'],
      ] as const
    ).map(
      ([what, binding, version]) =>
        [
          `a form reference with ${what} for its version on a message start beside a plain start, which Operaton ignores, is dropped`,
          bpmnDoc(
            '    <bpmn:startEvent id="S" />\n' +
              `    <bpmn:startEvent id="MS" operaton:formKey="app:a" operaton:formRef="b" ${binding} operaton:formRefVersion="${version}"><bpmn:messageEventDefinition messageRef="M" /></bpmn:startEvent>\n` +
              '    <bpmn:endEvent id="E" />\n' +
              '    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />\n' +
              '    <bpmn:sequenceFlow id="F2" sourceRef="MS" targetRef="E" />',
            MESSAGE_ROOT,
          ),
          [],
        ] as const,
    ),
    ...(
      [
        [
          'a call pinned to a version with a plus sign',
          '<bpmn:callActivity id="T" calledElement="sub" operaton:calledElementBinding="version" operaton:calledElementVersion="+3" />',
        ],
        [
          'a decision pinned to a version with leading zeros',
          '<bpmn:businessRuleTask id="T" operaton:decisionRef="d" operaton:decisionRefBinding="version" operaton:decisionRefVersion="007" />',
        ],
        [
          'a user task form pinned to an expression',
          '<bpmn:userTask id="T" operaton:formRef="f" operaton:formRefBinding="version" operaton:formRefVersion="${formVersion}" />',
        ],
      ] as const
    ).map(
      ([title, element]) =>
        [
          `${title}, which the engine reads as a version number`,
          oneStep('T', element),
          [],
        ] as const,
    ),
    [
      'a default start form pinned to a version with leading zeros, which the engine reads as a version number',
      startToEnd(
        'operaton:formRef="start-form" operaton:formRefBinding="version" operaton:formRefVersion="007"',
      ),
      [],
    ],
    [
      'a class beside a connector, which the Connect plugin runs in its place',
      oneStep(
        'T',
        `<bpmn:serviceTask id="T" operaton:class="com.example.Svc">${extension(connector('http-connector'))}</bpmn:serviceTask>`,
      ),
      [],
    ],
    [
      'a connector id written as an expression, which the Connect plugin looks up as written',
      oneStep(
        'T',
        `<bpmn:serviceTask id="T">${extension(connector('${connectorName}'))}</bpmn:serviceTask>`,
      ),
      [['warning', 'connector id is never evaluated']],
    ],
    ...CONNECTOR_SHAPES.map(
      ([title, element]) => [title, oneStep('T', element), []] as const,
    ),
    [
      'a business key field on the start form and on a user task form',
      bpmnDoc(
        `    <bpmn:startEvent id="S">${keyForm}</bpmn:startEvent>\n` +
          `    <bpmn:userTask id="T">${keyForm}</bpmn:userTask>\n` +
          '    <bpmn:endEvent id="E" />\n' +
          '    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />\n' +
          '    <bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="E" />',
      ),
      [],
    ],
    [
      'an end event input',
      bpmnDoc(
        '    <bpmn:startEvent id="S" />\n' +
          `    <bpmn:endEvent id="E">${io(inputParam('a', '1'))}</bpmn:endEvent>\n` +
          '    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" />',
      ),
      [],
    ],
    [
      'an intermediate signal throw input and output',
      intermediate(
        `<bpmn:intermediateThrowEvent id="Ev">${io(inputParam('a', '1') + outputParam('b', '2'))}<bpmn:signalEventDefinition signalRef="Sig" /></bpmn:intermediateThrowEvent>`,
        SIGNAL_ROOT,
      ),
      [],
    ],
    [
      'an intermediate message catch output',
      intermediate(
        `<bpmn:intermediateCatchEvent id="Ev">${io(outputParam('b', '2'))}<bpmn:messageEventDefinition messageRef="M" /></bpmn:intermediateCatchEvent>`,
        MESSAGE_ROOT,
      ),
      [],
    ],
    ...SCRIPT_CONDITION_SHAPES.map(([title, xml]) => [title, xml, []] as const),
  ] as const)('%s', async (_title, xml, expectedWarnings) => {
    const run = await carried(xml);
    expect(run.warnings.filter((w) => w.engineReads === true)).toEqual([]);
    expect(run.diagnostics).toEqual(expectedWarnings);
    expect(run.comparison.differences).toEqual([]);
    expect(run.comparison.level).toBe('same');
  });

  it('a race-branch catch input rebuilds the same model up to the ids a race mints', async () => {
    const run = await carried(
      bpmnDoc(
        '    <bpmn:startEvent id="S" />\n' +
          '    <bpmn:eventBasedGateway id="G" />\n' +
          `    <bpmn:intermediateCatchEvent id="Left">${io(inputParam('seed', '1'))}<bpmn:signalEventDefinition signalRef="Sig" /></bpmn:intermediateCatchEvent>\n` +
          '    <bpmn:intermediateCatchEvent id="Right"><bpmn:timerEventDefinition><bpmn:timeDuration>PT1H</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:intermediateCatchEvent>\n' +
          '    <bpmn:endEvent id="E1" />\n' +
          '    <bpmn:endEvent id="E2" />\n' +
          '    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="G" />\n' +
          '    <bpmn:sequenceFlow id="F2" sourceRef="G" targetRef="Left" />\n' +
          '    <bpmn:sequenceFlow id="F3" sourceRef="G" targetRef="Right" />\n' +
          '    <bpmn:sequenceFlow id="F4" sourceRef="Left" targetRef="E1" />\n' +
          '    <bpmn:sequenceFlow id="F5" sourceRef="Right" targetRef="E2" />',
        SIGNAL_ROOT,
      ),
    );
    expect([run.warnings, run.diagnostics]).toEqual([[], []]);
    expect([
      run.comparison.level,
      run.comparison.normalizations.map((n) => n.names),
      run.comparison.differences,
    ]).toEqual([
      'canonical',
      [['synthesized-ids'], ['element-order'], ['derived-name']],
      [],
    ]);
  });
});

const flowCondition = (body: string) =>
  branching(userTaskForm('A', field('a', 'string')), body);

const conditionalBoundary = (body: string) =>
  bpmnDoc(
    '    <bpmn:startEvent id="S" />\n' +
      '    <bpmn:userTask id="T" />\n' +
      '    <bpmn:boundaryEvent id="B" attachedToRef="T">\n' +
      `      <bpmn:conditionalEventDefinition id="d"><bpmn:condition>${body}</bpmn:condition></bpmn:conditionalEventDefinition>\n` +
      '    </bpmn:boundaryEvent>\n' +
      '    <bpmn:endEvent id="E" />\n' +
      '    <bpmn:endEvent id="E2" />\n' +
      START_END_FLOWS('T') +
      '\n    <bpmn:sequenceFlow id="Flow_B_E2" sourceRef="B" targetRef="E2" />',
  );

const multiInstance = (inner: string) =>
  oneStep(
    'T',
    `<bpmn:userTask id="T"><bpmn:multiInstanceLoopCharacteristics>${inner}</bpmn:multiInstanceLoopCharacteristics></bpmn:userTask>`,
  );

const errorMappingTask = (mappingAttrs: string) =>
  `<bpmn:serviceTask id="T" operaton:type="external" operaton:topic="charge">${extension(
    `<operaton:errorEventDefinition errorRef="Err" ${mappingAttrs} />`,
  )}</bpmn:serviceTask>`;

const errorMappingDoc = (mappingAttrs: string) =>
  bpmnDoc(
    '    <bpmn:startEvent id="S" />\n' +
      `    ${errorMappingTask(mappingAttrs)}\n` +
      '    <bpmn:endEvent id="E" />\n' +
      START_END_FLOWS('T'),
    '  <bpmn:error id="Err" errorCode="DECLINED" />\n',
  );

const taskWith = (attrs: string, children = '') =>
  oneStep(
    'T',
    `<bpmn:userTask id="T" ${attrs}>${children && extension(children)}</bpmn:userTask>`,
  );

describe('shapes the engine deploys but fails on are refused on import', () => {
  it.each([
    [
      'a delegateExpression holding literal text',
      oneStep(
        'T',
        '<bpmn:serviceTask id="T" operaton:delegateExpression="myBean" />',
      ),
      UnsupportedServiceTaskFormError,
      "service task 'T' uses an unsupported execution form: 'operaton:delegateExpression=\"myBean\"', which is not one expression",
    ],
    [
      'a delegateExpression with text after its template',
      oneStep(
        'T',
        '<bpmn:serviceTask id="T" operaton:delegateExpression="${a}x" />',
      ),
      UnsupportedServiceTaskFormError,
      "service task 'T' uses an unsupported execution form: 'operaton:delegateExpression=\"${a}x\"', which is not one expression",
    ],
    [
      'a delegateExpression on an execution listener holding literal text',
      oneStep(
        'T',
        `<bpmn:serviceTask id="T" operaton:class="com.example.Svc">${extension('<operaton:executionListener event="start" delegateExpression="myBean" />')}</bpmn:serviceTask>`,
      ),
      UnsupportedExtensionFormError,
      "the Operaton extension content on 'T' cannot be imported: an 'operaton:executionListener' has 'delegateExpression=\"myBean\"', which is not one expression",
    ],
    [
      'a class name holding a #{...} template',
      oneStep('T', '<bpmn:serviceTask id="T" operaton:class="#{pkg}.Svc" />'),
      UnsupportedServiceTaskFormError,
      "service task 'T' uses an unsupported execution form: 'operaton:class=\"#{pkg}.Svc\"', a class name holding an expression",
    ],
    [
      'a number default that is not an integer',
      oneStep('T', userTaskForm('T', field('n', 'long', 'defaultValue="abc"'))),
      UnsupportedExtensionFormError,
      "the Operaton extension content on 'T' cannot be imported: form field 'n' has the default 'abc', which the engine cannot use",
    ],
    [
      'an ISO date default on a date field with no pattern',
      oneStep(
        'T',
        userTaskForm('T', field('d', 'date', 'defaultValue="2026-01-31"')),
      ),
      UnsupportedExtensionFormError,
      "the Operaton extension content on 'T' cannot be imported: form field 'd' has the default '2026-01-31', which the engine cannot use",
    ],
    [
      'a due date that is literal text',
      taskWith('operaton:dueDate="soon"'),
      UnsupportedExtensionFormError,
      "the Operaton extension content on 'T' cannot be imported: 'operaton:dueDate=\"soon\"' is not a period, an ISO date-time, or an expression",
    ],
    [
      'a due date that opens with P but is no period',
      taskWith('operaton:dueDate="Pfoo"'),
      UnsupportedExtensionFormError,
      "the Operaton extension content on 'T' cannot be imported: 'operaton:dueDate=\"Pfoo\"' is not a period, an ISO date-time, or an expression",
    ],
    [
      'a class name holding a template',
      oneStep('T', '<bpmn:serviceTask id="T" operaton:class="${pkg}.Svc" />'),
      UnsupportedServiceTaskFormError,
      "service task 'T' uses an unsupported execution form: 'operaton:class=\"${pkg}.Svc\"', a class name holding an expression",
    ],
    [
      'a task listener with an empty class',
      taskWith('', '<operaton:taskListener event="create" class="" />'),
      UnsupportedExtensionFormError,
      "the Operaton extension content on 'T' cannot be imported: an 'operaton:taskListener' has 'class=\"\"', an empty class name",
    ],
    [
      'a min bound on a string field',
      oneStep(
        'T',
        userTaskForm(
          'T',
          field(
            's',
            'string',
            '',
            '<operaton:validation><operaton:constraint name="min" config="3" /></operaton:validation>',
          ),
        ),
      ),
      UnsupportedFormFieldConstraintError,
      "constraint 'min' on form field 's' of 'T' cannot be imported: it does not fit a string field",
    ],
    [
      'a maxlength bound that is not an integer',
      oneStep(
        'T',
        userTaskForm(
          'T',
          field(
            's',
            'string',
            '',
            '<operaton:validation><operaton:constraint name="maxlength" config="3.5" /></operaton:validation>',
          ),
        ),
      ),
      UnsupportedFormFieldConstraintError,
      "constraint 'maxlength' on form field 's' of 'T' cannot be imported: its config '3.5' is not an integer",
    ],
    [
      'an enum default outside its values',
      oneStep(
        'T',
        userTaskForm(
          'T',
          field(
            'e',
            'enum',
            'defaultValue="gold"',
            '<operaton:value id="basic" name="Basic" />',
          ),
        ),
      ),
      UnsupportedExtensionFormError,
      "the Operaton extension content on 'T' cannot be imported: form field 'e' has the default 'gold', which the engine cannot use",
    ],
    [
      'a follow-up date that is literal text',
      taskWith('operaton:followUpDate="soon"'),
      UnsupportedExtensionFormError,
      "the Operaton extension content on 'T' cannot be imported: 'operaton:followUpDate=\"soon\"' is not a period, an ISO date-time, or an expression",
    ],
    [
      'a flow condition with a comparison outside its template',
      flowCondition('${a} == "true"'),
      UnsupportedConditionExpressionError,
      "condition on 'F_G_Big' cannot be imported: its body '${a} == \"true\"' has text around a template",
    ],
    [
      'a flow condition joining two templates',
      flowCondition('${a}&amp;&amp;${b}'),
      UnsupportedConditionExpressionError,
      "condition on 'F_G_Big' cannot be imported: its body '${a}&&${b}' has text around a template",
    ],
    [
      'a flow condition that is bare braces',
      flowCondition('{a &lt; 4}'),
      UnsupportedConditionExpressionError,
      "condition on 'F_G_Big' cannot be imported: its body '{a < 4}' cannot be wrapped as an expression",
    ],
    [
      'a flow condition with an escaped opener',
      flowCondition('\\${x}'),
      UnsupportedConditionExpressionError,
      "condition on 'F_G_Big' cannot be imported: its body '\\${x}' has text around a template",
    ],
    [
      'a flow condition whose template is not first',
      flowCondition('LastAction=${x}'),
      UnsupportedConditionExpressionError,
      "condition on 'F_G_Big' cannot be imported: its body 'LastAction=${x}' has text around a template",
    ],
    [
      'a conditional event with a composite condition',
      conditionalBoundary('${a}=="x"'),
      UnsupportedEventFeatureError,
      "element 'B' cannot be imported: its body '${a}==\"x\"' has text around a template",
    ],
    [
      'a completion condition with a composite body',
      multiInstance(
        '<bpmn:loopCardinality>3</bpmn:loopCardinality><bpmn:completionCondition>${a}=="x"</bpmn:completionCondition>',
      ),
      UnsupportedLoopCharacteristicsError,
      "repetition on 'T' cannot be imported: its body '${a}==\"x\"' has text around a template",
    ],
    [
      'an error mapping padded around its template',
      errorMappingDoc('expression=" ${a}==&quot;ok&quot; "'),
      UnsupportedErrorMappingError,
      "error mapping on 'T' cannot be imported: its body ' ${a}==\"ok\" ' has text around a template",
    ],
    [
      'an error mapping that nests a template',
      errorMappingDoc('expression="${a==${b}}"'),
      UnsupportedErrorMappingError,
      "error mapping on 'T' cannot be imported: its body '${a==${b}}' has text around a template",
    ],
  ] as const)('%s', async (_title, xml, errorClass, firstLine) => {
    const error = await xmlToIr(xml).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(errorClass);
    expect((error as Error).message.split('\n')[0]).toBe(firstLine);
  });
});

const REWRITTEN = (id: string) => ({
  elementId: id,
  category: 'rewritten',
  message: `'#{' on '${id}' is written back as '\${'\nnote: Operaton evaluates both openers the same way`,
});

describe('a #{...} structured expression prints as DSL, rebuilds with ${ and is reported under expression-parse-trees', () => {
  it.each([
    [
      'a flow condition',
      branching('<bpmn:userTask id="A" />', '#{a &gt; 1}'),
      'if (a > 1) {',
      '>${a &gt; 1}</bpmn:conditionExpression>',
      'F_G_Big',
      [
        'synthesized-ids',
        'element-order',
        'expression-parse-trees',
        'uncontrolled-flow',
        'derived-name',
      ],
    ],
    [
      'a conditional event',
      conditionalBoundary('#{a &gt; 1}'),
      'on T: condition(a > 1) {',
      '>${a &gt; 1}</bpmn:condition>',
      'B',
      [
        'synthesized-ids',
        'element-order',
        'expression-parse-trees',
        'derived-name',
      ],
    ],
    [
      'a loop count',
      multiInstance('<bpmn:loopCardinality>#{n}</bpmn:loopCardinality>'),
      'user T for n',
      '>${n}</bpmn:loopCardinality>',
      'T',
      ['expression-parse-trees', 'derived-name'],
    ],
    [
      'a completion condition',
      multiInstance(
        '<bpmn:loopCardinality>3</bpmn:loopCardinality><bpmn:completionCondition>#{done}</bpmn:completionCondition>',
      ),
      'user T for 3 until (done)',
      '>${done}</bpmn:completionCondition>',
      'T',
      ['expression-parse-trees', 'derived-name'],
    ],
    [
      'an error mapping',
      errorMappingDoc('expression="#{externalTask.retries == 0}"'),
      'error DECLINED when externalTask.retries == 0',
      'expression="${externalTask.retries == 0}"',
      'T',
      ['expression-parse-trees', 'derived-name'],
    ],
  ] as const)('%s', async (_title, xml, line, rebuilt, owner, names) => {
    const run = await carried(xml);
    expect(run.warnings).toEqual([REWRITTEN(owner)]);
    expect(run.dsl.split('\n').map((l) => l.trim())).toContain(line);
    expect(run.diagnostics).toEqual([]);
    expect(run.rebuiltXml).toContain(rebuilt);
    expect(run.comparison.differences).toEqual([]);
    expect(run.comparison.normalizations.flatMap((n) => n.names)).toEqual(
      names,
    );
  });

  it('declares the variables the body reads', async () => {
    const run = await carried(
      branching('<bpmn:userTask id="A" />', '#{amount &gt; 1 &amp;&amp; paid}'),
    );
    expect(
      run.dsl.split('\n').filter((l) => l.trim().startsWith('var ')),
    ).toEqual(['  var amount: any', '  var paid: any']);
  });
});

describe('a hyphen between JUEL names is a subtraction and round-trips as one', () => {
  it.each([
    [
      'a subtraction without spaces',
      '${productValue-clientCredit &lt; 10}',
      'if (productValue - clientCredit < 10) {',
      ['  var clientCredit: any', '  var productValue: any'],
    ],
    [
      'a subtraction with spaces',
      '${a - b &gt; 0}',
      'if (a - b > 0) {',
      ['  var a: any', '  var b: any'],
    ],
    [
      'a number subtracted without spaces',
      '${a-1 &gt; 0}',
      'if (a - 1 > 0) {',
      ['  var a: any'],
    ],
    [
      'a hyphenated variable read through the execution',
      "${execution.getVariable('a-b') &gt; 0}",
      `if ("\${execution.getVariable('a-b') > 0}") {`,
      [],
    ],
  ] as const)('%s', async (_title, condition, head, vars) => {
    const run = await carried(branching('<bpmn:userTask id="A" />', condition));
    const lines = run.dsl.split('\n');
    expect(
      lines.map((l) => l.trim()).filter((l) => l.startsWith('if (')),
    ).toEqual([head]);
    expect(lines.filter((l) => l.trim().startsWith('var '))).toEqual(vars);
    expect(run.diagnostics).toEqual([]);
    expect(run.comparison.differences).toEqual([]);
  });
});

/** `S -> T -> E` with an error boundary `B` on `T` leading to `EB`. */
const errorBoundary = (definitionAttrs: string, roots = '') =>
  bpmnDoc(
    '    <bpmn:startEvent id="S" />\n' +
      '    <bpmn:userTask id="T" />\n' +
      `    <bpmn:boundaryEvent id="B" attachedToRef="T"><bpmn:errorEventDefinition ${definitionAttrs} /></bpmn:boundaryEvent>\n` +
      '    <bpmn:endEvent id="E" />\n' +
      '    <bpmn:endEvent id="EB" />\n' +
      START_END_FLOWS('T') +
      '\n    <bpmn:sequenceFlow id="F_B_EB" sourceRef="B" targetRef="EB" />',
    roots,
  );

const timerCatch = (eventAttrs: string, definitionAttrs = '') =>
  intermediate(
    `<bpmn:intermediateCatchEvent id="Ev" ${eventAttrs}><bpmn:timerEventDefinition ${definitionAttrs}><bpmn:timeDuration>PT1M</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:intermediateCatchEvent>`,
    '',
  );

// `attributeNS` and `getText` answer "" for an empty attribute or element,
// which the engine tells apart from an absent one wherever it checks null.
describe('an empty attribute the engine reads as present', () => {
  it.each([
    [
      'an empty completion condition, which fails when a run ends',
      multiInstance(
        '<bpmn:loopCardinality>3</bpmn:loopCardinality><bpmn:completionCondition></bpmn:completionCondition>',
      ),
      UnsupportedLoopCharacteristicsError,
      "repetition on 'T' cannot be imported: its 'bpmn:completionCondition' is empty",
    ],
    [
      'an empty type, which the engine refuses to deploy',
      oneStep(
        'T',
        '<bpmn:serviceTask id="T" operaton:type="" operaton:class="a.B" />',
      ),
      UnsupportedServiceTaskFormError,
      `service task 'T' uses an unsupported execution form: 'operaton:type=""'`,
    ],
    [
      'an empty delegate expression ahead of an expression, which fails every run',
      oneStep(
        'T',
        '<bpmn:serviceTask id="T" operaton:delegateExpression="" operaton:expression="${x}" />',
      ),
      UnsupportedServiceTaskFormError,
      `service task 'T' uses an unsupported execution form: 'operaton:delegateExpression=""', which is not one expression`,
    ],
    [
      'an empty decision key ahead of a class, which fails every run',
      oneStep(
        'T',
        '<bpmn:businessRuleTask id="T" operaton:decisionRef="" operaton:class="a.B" />',
      ),
      UnsupportedServiceTaskFormError,
      `business rule task 'T' uses an unsupported execution form: 'operaton:decisionRef=""', an empty decision key`,
    ],
    [
      'an empty decision result mapping, which the engine refuses to deploy',
      oneStep(
        'T',
        '<bpmn:businessRuleTask id="T" operaton:decisionRef="d" operaton:mapDecisionResult="" operaton:resultVariable="r" />',
      ),
      UnsupportedServiceTaskFormError,
      `business rule task 'T' uses an unsupported execution form: 'operaton:mapDecisionResult=""'`,
    ],
    [
      'an empty result variable beside a class, which the engine refuses to deploy',
      oneStep(
        'T',
        '<bpmn:serviceTask id="T" operaton:class="a.B" operaton:resultVariable="" />',
      ),
      UnsupportedServiceTaskFormError,
      "service task 'T' uses an unsupported execution form: a Java class with a result variable ('operaton:class', 'operaton:resultVariable')",
    ],
    [
      'an empty error reference, which catches only the empty code',
      errorBoundary('errorRef=""'),
      UnsupportedEventFeatureError,
      `element 'B' cannot be imported: its error reference ('errorRef=""') stands for the empty error code`,
    ],
    [
      'an error root with an empty code, which catches only that code',
      errorBoundary(
        'errorRef="Err"',
        '  <bpmn:error id="Err" errorCode="" />\n',
      ),
      UnsupportedEventFeatureError,
      "element 'B' cannot be imported: its error 'Err' has the empty error code",
    ],
  ] as const)('%s is refused', async (_title, xml, errorClass, firstLine) => {
    const error = await xmlToIr(xml).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(errorClass);
    expect((error as Error).message.split('\n')[0]).toBe(firstLine);
  });

  it.each([
    [
      'an empty result variable on an expression is carried',
      oneStep(
        'T',
        '<bpmn:serviceTask id="T" operaton:expression="${x}" operaton:resultVariable="" />',
      ),
      'operaton:resultVariable=""',
    ],
    [
      'an empty initiator is carried',
      startToEnd('operaton:initiator=""'),
      'operaton:initiator=""',
    ],
    [
      'an empty variable for the caught error code is reported',
      errorBoundary('operaton:errorCodeVariable=""'),
      ["'operaton:errorCodeVariable=\"\"' on 'B' was not imported"],
    ],
    [
      'an empty variable for the caught error message is reported',
      errorBoundary('operaton:errorMessageVariable=""'),
      ["'operaton:errorMessageVariable=\"\"' on 'B' was not imported"],
    ],
    [
      'an empty element variable is reported',
      multiInstance('').replace(
        '<bpmn:multiInstanceLoopCharacteristics>',
        '<bpmn:multiInstanceLoopCharacteristics operaton:collection="items" operaton:elementVariable="">',
      ),
      ["'operaton:elementVariable=\"\"' on 'T' was not imported"],
    ],
    [
      'an input data item with an empty name is reported',
      multiInstance('<bpmn:inputDataItem name="" />').replace(
        '<bpmn:multiInstanceLoopCharacteristics>',
        '<bpmn:multiInstanceLoopCharacteristics operaton:collection="items">',
      ),
      ["'name=\"\"' on the 'bpmn:inputDataItem' of 'T' was not imported"],
    ],
    [
      'an empty flow condition is reported',
      branching('<bpmn:userTask id="A" />', ''),
      ["condition on 'F_G_Big' has an empty body and was dropped"],
    ],
    [
      'two documentation texts on a user task, which become its description, are reported',
      oneStep(
        'T',
        '<bpmn:userTask id="T"><bpmn:documentation>A</bpmn:documentation><bpmn:documentation>B</bpmn:documentation></bpmn:userTask>',
      ),
      ["documentation on 'T' was not imported"],
    ],
    [
      'an excluded async job of a timer catch with no async job keeps the timer job exclusive',
      timerCatch('operaton:exclusive="false"'),
      { absent: 'operaton:exclusive' },
    ],
    [
      'an excluded async job of an async timer catch is reported, since one value governs both jobs',
      timerCatch('operaton:asyncAfter="true" operaton:exclusive="false"'),
      ["'operaton:exclusive=\"false\"' on the event 'Ev' was dropped"],
    ],
    [
      'a non-exclusive timer job on an async timer catch is reported',
      timerCatch('operaton:asyncAfter="true"', 'operaton:exclusive="false"'),
      [
        "'operaton:exclusive=\"false\"' on the timer of 'Ev' also governs its async job in the rebuilt process",
      ],
    ],
  ] as const)('%s', async (_title, xml, outcome) => {
    const run = await carried(xml);
    const engineRead = run.warnings
      .filter((w) => w.engineReads === true)
      .map((w) => w.message.split('\n')[0]);
    if (typeof outcome === 'string') {
      expect([engineRead, run.rebuiltXml.includes(outcome)]).toEqual([
        [],
        true,
      ]);
    } else if ('absent' in outcome) {
      expect([engineRead, run.rebuiltXml.includes(outcome.absent)]).toEqual([
        [],
        false,
      ]);
    } else {
      expect(engineRead).toEqual(outcome);
    }
  });
});

describe('the name the compiler derives from an id', () => {
  // The rebuild names the process and the task, which Operaton stores and the
  // task list shows, so a rebuild of an unnamed original needs `derived-name`.
  it.each([
    [
      'is added to an unnamed process and task and reported as derived-name',
      '',
      [['derived-name']],
    ],
    [
      'equals a name the original spells out, which prints no label and needs no normalization',
      ' name="Approve Order"',
      [],
    ],
  ] as const)('%s', async (_title, name, normalizations) => {
    const xml = oneStep(
      'approveOrder',
      `<bpmn:userTask id="approveOrder"${name} />`,
    ).replace(
      '<bpmn:process id="p"',
      `<bpmn:process id="p"${name && ' name="P"'}`,
    );
    const run = await carried(xml);
    expect(run.dsl).toBe(
      'process p {\n  start S\n  user approveOrder\n  end E\n}\n',
    );
    expect(run.comparison.level).toBe('same');
    expect(
      run.comparison.normalizations.map(({ names, elements }) =>
        names[0] === 'derived-name' ? [names, elements] : names,
      ),
    ).toEqual(
      normalizations.map((names) =>
        names[0] === 'derived-name' ? [names, ['p', 'p/approveOrder']] : names,
      ),
    );
  });
});

describe('a JUEL literal keeps the value the engine reads through the round trip', () => {
  it.each([
    [
      'an integer above 2^53 keeps every digit',
      '${n == 9007199254740993}',
      'if (n == 9007199254740993) {',
    ],
    [
      'an integer above the range of a Long stays raw text',
      '${n == 9223372036854775808}',
      'if ("${n == 9223372036854775808}") {',
    ],
    [
      'an escaped closing quote is read as the quote',
      "${s == 'a\\'b'}",
      `if (s == "a'b") {`,
    ],
    [
      'a backslash before another character stays raw text',
      "${s == 'a\\\"b'}",
      'if ("${s == \'a\\\\\\"b\'}") {',
    ],
  ] as const)('%s', async (_title, condition, head) => {
    const run = await carried(branching('<bpmn:userTask id="A" />', condition));
    expect(
      run.dsl
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.startsWith('if (')),
    ).toEqual([head]);
    expect(run.comparison.differences).toEqual([]);
  });
});

describe('a flow named after its #{...} condition keeps its name through the round trip', () => {
  it.each([
    ['a #{...} body named after it', '#{v == true}', 'v == true'],
    [
      'a padded #{...} body named after its content',
      '#{ v == false }',
      'v == false',
    ],
    [
      'a padded ${...} body named after its content',
      '${ v == false }',
      'v == false',
    ],
  ] as const)('%s', async (_title, body, label) => {
    const xml = branching('<bpmn:userTask id="A" />', body).replace(
      'id="F_G_Big" ',
      `id="F_G_Big" name="${label}" `,
    );
    const run = await carried(xml);
    expect(run.warnings.filter((w) => w.category === 'label')).toEqual([]);
    expect(run.rebuiltXml).toContain(`name="${label}"`);
  });

  it.each([
    ['a name that differs from the condition', '#{v == true}', 'big'],
    ['a name equal to the #{...} source text', '#{v == true}', '#{v == true}'],
    [
      'a name equal to the source label that the printer re-renders',
      "${order['div']}",
      "order['div']",
    ],
  ] as const)('%s is reported', async (_title, body, label) => {
    const xml = branching('<bpmn:userTask id="A" />', body).replace(
      'id="F_G_Big" ',
      `id="F_G_Big" name="${label}" `,
    );
    const run = await carried(xml);
    expect(
      run.warnings.filter((w) => w.category === 'label').map((w) => w.message),
    ).toEqual([
      `name '${label}' on the flow 'F_G_Big' was not imported\n` +
        `note: the script has no label for a flow, and the rebuilt document names it by its condition ('${
          body.startsWith('#') ? 'v == true' : 'order["div"]'
        }')`,
    ]);
  });
});

describe('a bare error mapping round-trips as a literal string', () => {
  it.each([
    ['a word', 'true'],
    ['a code', 'DECLINED'],
    ['braces without an opener', '{a < 4}'],
    ['an empty body', ''],
  ] as const)('%s', async (_title, body) => {
    const run = await carried(
      errorMappingDoc(`expression="${body.replace('<', '&lt;')}"`),
    );
    expect(run.warnings).toEqual([]);
    expect(run.dsl.split('\n').map((l) => l.trim())).toContain(
      `error DECLINED when "${body}"`,
    );
    expect(run.diagnostics).toEqual([
      ['warning', 'string in error mapping never matches'],
    ]);
    expect(
      /errorRef="[^"]*" expression="([^"]*)"/
        .exec(run.rebuiltXml)?.[1]
        ?.replace('&#60;', '<'),
    ).toBe(body);
    expect(run.comparison.level).toBe('same');
    expect(run.comparison.differences).toEqual([]);
  });
});

describe('enum value ids that are keywords or dotted round-trip', () => {
  it('an enum field with the ids true and _1.10 and a default on the dotted one rebuilds equal', async () => {
    const run = await carried(
      oneStep(
        'T',
        userTaskForm(
          'T',
          field(
            'e',
            'enum',
            'defaultValue="_1.10"',
            '<operaton:value id="true" name="Yes" /><operaton:value id="_1.10" name="Ten" /><operaton:value id="basic" name="Basic" />',
          ),
        ),
      ),
    );
    expect(run.diagnostics).toEqual([]);
    expect(run.comparison.level).toBe('same');
    expect(
      [...run.rebuiltXml.matchAll(/<operaton:value id="([^"]*)"/g)].map(
        (m) => m[1],
      ),
    ).toEqual(['true', '_1.10', 'basic']);
  });
});
