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
import { parseToAst, printDsl, validate } from './helpers/pipeline.js';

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

/** Imports, prints, validates, rebuilds through the XML writer and compares. */
async function carried(xml: string) {
  const { ir, warnings } = await xmlToIr(xml);
  const dsl = printDsl(ir);
  const { diagnostics } = await validate(dsl);
  const rebuilt = astToIr(await parseToAst(dsl));
  const rebuiltXml = await irToXml(rebuilt).catch((e: unknown) => {
    if (e instanceof LayoutError) return e.xml;
    throw e;
  });
  const reimported = (await xmlToIr(rebuiltXml)).ir;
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
  ] as const)('%s', async (_title, xml, expectedWarnings) => {
    const run = await carried(xml);
    expect(run.diagnostics).toEqual(expectedWarnings);
    expect(run.comparison.differences).toEqual([]);
    expect(run.comparison.level).toBe('same');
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
      ],
    ],
    [
      'a conditional event',
      conditionalBoundary('#{a &gt; 1}'),
      'on T: condition(a > 1) {',
      '>${a &gt; 1}</bpmn:condition>',
      'B',
      ['synthesized-ids', 'element-order', 'expression-parse-trees'],
    ],
    [
      'a loop count',
      multiInstance('<bpmn:loopCardinality>#{n}</bpmn:loopCardinality>'),
      'user T for n',
      '>${n}</bpmn:loopCardinality>',
      'T',
      ['expression-parse-trees'],
    ],
    [
      'a completion condition',
      multiInstance(
        '<bpmn:loopCardinality>3</bpmn:loopCardinality><bpmn:completionCondition>#{done}</bpmn:completionCondition>',
      ),
      'user T for 3 until (done)',
      '>${done}</bpmn:completionCondition>',
      'T',
      ['expression-parse-trees'],
    ],
    [
      'an error mapping',
      errorMappingDoc('expression="#{externalTask.retries == 0}"'),
      'error DECLINED when externalTask.retries == 0',
      'expression="${externalTask.retries == 0}"',
      'T',
      ['expression-parse-trees'],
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

  it('a name that differs from the written condition is still reported', async () => {
    const xml = branching('<bpmn:userTask id="A" />', '#{v == true}').replace(
      'id="F_G_Big" ',
      'id="F_G_Big" name="big" ',
    );
    const run = await carried(xml);
    expect(
      run.warnings.map((w) => [w.category, w.message.split('\n')[0]]),
    ).toEqual([
      ['rewritten', "'#{' on 'F_G_Big' is written back as '${'"],
      ['label', "name 'big' on the flow 'F_G_Big' was not imported"],
    ]);
  });
});

describe('a bare error mapping round-trips as a literal string', () => {
  it.each([
    ['a word', 'true'],
    ['a code', 'DECLINED'],
    ['braces without an opener', '{a < 4}'],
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

  it('an empty `when ""` writes an empty expression attribute the importer then refuses', async () => {
    const dsl = [
      'process p {',
      '  error DECLINED',
      '  start S',
      '  service T(topic: "charge") {',
      '    error DECLINED when ""',
      '  }',
      '  end E',
      '}',
    ].join('\n');
    const xml = await irToXml(astToIr(await parseToAst(dsl)));
    expect(xml).toContain('expression=""');
    await expect(xmlToIr(xml)).rejects.toBeInstanceOf(
      UnsupportedErrorMappingError,
    );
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
