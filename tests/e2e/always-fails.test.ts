// An original that Operaton deploys but that holds an element failing every
// time it runs is refused by the importer as its own class. Each journey
// deploys a hand-written original, starts it twice with different variables
// and sees the engine refuse both runs, starts a twin without the shape and
// sees it run, and imports the original to get the refusal with that shape.

import { describe, it, expect, beforeAll } from 'vitest';

import {
  ALWAYS_FAILING_SHAPES,
  ElementFailsEveryRunError,
  xmlToIr,
} from '@bpmn-script/transform';
import type { AlwaysFailingShape } from '@bpmn-script/transform';

import { startFixture } from '../fixtures/index.js';
import type { FixtureAdapter } from '../fixtures/index.js';
import {
  DEPLOY_TIMEOUT_MS,
  SKIP_DOCKER as SKIP,
} from '../helpers/e2e-fixture.js';
import {
  attemptStart,
  deployFiles,
  historicInstances,
  waitForTaskKeys,
  waitUntilFinished,
} from '../helpers/engine-rest.js';

const model = (key: string, elements: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
                  xmlns:operaton="http://operaton.org/schema/1.0/bpmn"
                  targetNamespace="http://example.com/always-fails">
  <bpmn:process id="${key}" isExecutable="true" operaton:historyTimeToLive="P1D">
${elements}
  </bpmn:process>
</bpmn:definitions>
`;

const flow = (id: string, from: string, to: string, body?: string): string =>
  body === undefined
    ? `    <bpmn:sequenceFlow id="${id}" sourceRef="${from}" targetRef="${to}" />`
    : `    <bpmn:sequenceFlow id="${id}" sourceRef="${from}" targetRef="${to}">
      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">${body}</bpmn:conditionExpression>
    </bpmn:sequenceFlow>`;

const START_END = `    <bpmn:startEvent id="Start" />
    <bpmn:endEvent id="End" />`;

// A step between start and end; `attrs` and `inner` carry the shape.
const step = (kind: string, attrs: string, inner = ''): string =>
  `${START_END}
    <bpmn:${kind} id="T" ${attrs}>${inner}</bpmn:${kind}>
${flow('F1', 'Start', 'T')}
${flow('F2', 'T', 'End')}`;

const userTask = (attrs: string, inner = ''): string =>
  step('userTask', attrs, inner);

// An exclusive gateway whose first route carries the condition under test.
const flowCondition = (body: string): string =>
  `    <bpmn:startEvent id="Start" />
    <bpmn:exclusiveGateway id="G" default="F3" />
    <bpmn:endEvent id="End" />
    <bpmn:endEvent id="Other" />
${flow('F1', 'Start', 'G')}
${flow('F2', 'G', 'End', body)}
${flow('F3', 'G', 'Other')}`;

// An intermediate catch event evaluates its condition on arrival.
const conditionalEvent = (body: string): string =>
  `${START_END}
    <bpmn:intermediateCatchEvent id="T">
      <bpmn:conditionalEventDefinition>
        <bpmn:condition xsi:type="bpmn:tFormalExpression">${body}</bpmn:condition>
      </bpmn:conditionalEventDefinition>
    </bpmn:intermediateCatchEvent>
${flow('F1', 'Start', 'T')}
${flow('F2', 'T', 'End')}`;

// A service task that runs twice in a row; the engine asks the completion
// condition after each run.
const completion = (body: string): string =>
  step(
    'serviceTask',
    'operaton:expression="${true}"',
    `<bpmn:multiInstanceLoopCharacteristics isSequential="true">
        <bpmn:loopCardinality>2</bpmn:loopCardinality>
        <bpmn:completionCondition xsi:type="bpmn:tFormalExpression">${body}</bpmn:completionCondition>
      </bpmn:multiInstanceLoopCharacteristics>`,
  );

// A service task repeated `count` times; the completion condition is read
// after an instance only when the count is above one, or the repetition is
// parallel.
const repeated = (
  count: number,
  sequential: boolean,
  completionBody: string,
): string =>
  step(
    'serviceTask',
    'operaton:expression="${true}"',
    `<bpmn:multiInstanceLoopCharacteristics${sequential ? ' isSequential="true"' : ''}>
        <bpmn:loopCardinality>${count}</bpmn:loopCardinality>
        <bpmn:completionCondition xsi:type="bpmn:tFormalExpression">${completionBody}</bpmn:completionCondition>
      </bpmn:multiInstanceLoopCharacteristics>`,
  );

// A process whose only start event waits for a condition; starting it by key
// still runs.
const conditionalStart = (body: string): string =>
  `    <bpmn:startEvent id="Start">
      <bpmn:conditionalEventDefinition>
        <bpmn:condition xsi:type="bpmn:tFormalExpression">${body}</bpmn:condition>
      </bpmn:conditionalEventDefinition>
    </bpmn:startEvent>
    <bpmn:userTask id="T" />
    <bpmn:endEvent id="End" />
${flow('F1', 'Start', 'T')}
${flow('F2', 'T', 'End')}`;

// An event sub-process starts on a condition the engine evaluates when the
// process starts.
const conditionalHandler = (body: string): string =>
  `${START_END}
    <bpmn:userTask id="T" />
    <bpmn:subProcess id="H" triggeredByEvent="true">
      <bpmn:startEvent id="HStart">
        <bpmn:conditionalEventDefinition>
          <bpmn:condition xsi:type="bpmn:tFormalExpression">${body}</bpmn:condition>
        </bpmn:conditionalEventDefinition>
      </bpmn:startEvent>
      <bpmn:endEvent id="HEnd" />
      <bpmn:sequenceFlow id="HF" sourceRef="HStart" targetRef="HEnd" />
    </bpmn:subProcess>
${flow('F1', 'Start', 'T')}
${flow('F2', 'T', 'End')}`;

// A user task with a conditional boundary event, evaluated when the task starts.
const conditionalBoundary = (body: string): string =>
  `${START_END}
    <bpmn:endEvent id="Escaped" />
    <bpmn:userTask id="T" />
    <bpmn:boundaryEvent id="B" attachedToRef="T">
      <bpmn:conditionalEventDefinition>
        <bpmn:condition xsi:type="bpmn:tFormalExpression">${body}</bpmn:condition>
      </bpmn:conditionalEventDefinition>
    </bpmn:boundaryEvent>
${flow('F1', 'Start', 'T')}
${flow('F2', 'T', 'End')}
${flow('F3', 'B', 'Escaped')}`;

const cardinality = (body: string): string =>
  step(
    'serviceTask',
    'operaton:expression="${true}"',
    `<bpmn:multiInstanceLoopCharacteristics><bpmn:loopCardinality>${body}</bpmn:loopCardinality></bpmn:multiInstanceLoopCharacteristics>`,
  );

const transaction = (withStart: boolean): string =>
  `${START_END}
    <bpmn:transaction id="T">
${withStart ? '      <bpmn:startEvent id="SubStart" />\n' : ''}      <bpmn:userTask id="In" />
      <bpmn:endEvent id="SubEnd" />
${withStart ? '      <bpmn:sequenceFlow id="SubF1" sourceRef="SubStart" targetRef="In" />\n' : ''}      <bpmn:sequenceFlow id="SubF2" sourceRef="In" targetRef="SubEnd" />
    </bpmn:transaction>
${flow('F1', 'Start', 'T')}
${flow('F2', 'T', 'End')}`;

const OK_SERVICE = 'operaton:expression="${true}"';

// A process that finishes at once, for the call activities to call.
const CALLEE = 'af-callee';

interface Row {
  title: string;
  shape: AlwaysFailingShape;
  original: string;
  twin: string;
  // Where the twin comes to rest: a finished instance or an open task.
  twinStops: 'finished' | 'T' | 'In';
}

const rows: Row[] = [
  {
    title: 'a flow condition with no opener',
    shape: 'flow-condition-without-opener',
    original: flowCondition('ok'),
    twin: flowCondition('${ok}'),
    twinStops: 'finished',
  },
  {
    title: 'a flow condition with text before its template',
    shape: 'flow-condition-text-around-template',
    original: flowCondition('is ${ok}'),
    twin: flowCondition('${ok}'),
    twinStops: 'finished',
  },
  {
    title: 'a flow condition with an empty body',
    shape: 'flow-condition-empty',
    original: flowCondition(''),
    twin: flowCondition('${ok}'),
    twinStops: 'finished',
  },
  {
    title: 'a conditional event condition with no opener',
    shape: 'conditional-event-condition-without-opener',
    original: conditionalEvent('ok'),
    twin: conditionalEvent('${ok}'),
    twinStops: 'finished',
  },
  {
    title: 'a conditional event condition with text before its template',
    shape: 'conditional-event-condition-text-around-template',
    original: conditionalEvent('is ${ok}'),
    twin: conditionalEvent('${ok}'),
    twinStops: 'finished',
  },
  {
    title: 'a conditional event condition with an empty body',
    shape: 'conditional-event-condition-empty',
    original: conditionalEvent(''),
    twin: conditionalEvent('${ok}'),
    twinStops: 'finished',
  },
  {
    title: 'a conditional boundary event condition with no opener',
    shape: 'conditional-event-condition-without-opener',
    original: conditionalBoundary('ok'),
    twin: conditionalBoundary('${ok}'),
    twinStops: 'finished',
  },
  {
    title: 'an event sub-process start condition with no opener',
    shape: 'conditional-event-condition-without-opener',
    original: conditionalHandler('ok'),
    twin: conditionalHandler('${ok}'),
    twinStops: 'finished',
  },
  {
    title: 'a completion condition with no opener',
    shape: 'completion-condition-without-opener',
    original: completion('ok'),
    twin: completion('${nrOfCompletedInstances >= 1}'),
    twinStops: 'finished',
  },
  {
    title: 'a completion condition with text before its template',
    shape: 'completion-condition-text-around-template',
    original: completion('is ${ok}'),
    twin: completion('${nrOfCompletedInstances >= 1}'),
    twinStops: 'finished',
  },
  {
    title: 'a completion condition with an empty body',
    shape: 'completion-condition-empty',
    original: completion(''),
    twin: completion('${nrOfCompletedInstances >= 1}'),
    twinStops: 'finished',
  },
  {
    title: 'a delegate expression on a service task that is plain text',
    shape: 'delegate-expression-not-one-template',
    original: step('serviceTask', 'operaton:delegateExpression="myBean"'),
    twin: step('serviceTask', OK_SERVICE),
    twinStops: 'finished',
  },
  {
    title: 'an empty delegate expression on a send task',
    shape: 'delegate-expression-not-one-template',
    original: step('sendTask', 'operaton:delegateExpression=""'),
    twin: step('sendTask', OK_SERVICE),
    twinStops: 'finished',
  },
  {
    title: 'a task listener with a blank class',
    shape: 'task-listener-blank-class',
    original: userTask(
      '',
      '<bpmn:extensionElements><operaton:taskListener event="create" class="  " /></bpmn:extensionElements>',
    ),
    twin: userTask(''),
    twinStops: 'T',
  },
  {
    title:
      'a task listener with a blank class on assignment, on a task with a fixed assignee',
    shape: 'task-listener-blank-class',
    original: userTask(
      'operaton:assignee="kermit"',
      '<bpmn:extensionElements><operaton:taskListener event="assignment" class="  " /></bpmn:extensionElements>',
    ),
    twin: userTask('operaton:assignee="kermit"'),
    twinStops: 'T',
  },
  {
    title:
      'a completion condition with no opener on a parallel repetition of one run',
    shape: 'completion-condition-without-opener',
    original: repeated(1, false, 'ok'),
    twin: repeated(1, false, '${nrOfCompletedInstances >= 1}'),
    twinStops: 'finished',
  },
  {
    title: 'a task property with a starting value and no dst',
    shape: 'task-property-without-dst',
    original: userTask('', '<bpmn:property name="n" operaton:src="a" />'),
    twin: userTask(
      '',
      '<bpmn:property name="n" operaton:src="a" operaton:dst="n" />',
    ),
    twinStops: 'T',
  },
  {
    title: 'a task property that links a variable and names no src',
    shape: 'task-property-link-without-src',
    original: userTask(
      '',
      '<bpmn:property name="n" operaton:link="a" operaton:dst="n" />',
    ),
    twin: userTask(
      '',
      '<bpmn:property name="n" operaton:src="a" operaton:link="a" operaton:dst="n" />',
    ),
    twinStops: 'T',
  },
  {
    title: 'a due date that is a word',
    shape: 'task-date-unreadable',
    original: userTask('operaton:dueDate="soon"'),
    twin: userTask('operaton:dueDate="P3D"'),
    twinStops: 'T',
  },
  {
    title: 'a task priority that is a word',
    shape: 'task-priority-not-a-number',
    original: userTask('operaton:priority="high"'),
    twin: userTask('operaton:priority="50"'),
    twinStops: 'T',
  },
  {
    title: 'a loop count with text after its template',
    shape: 'loop-cardinality-text-around-template',
    original: cardinality('${a} runs'),
    twin: cardinality('${a}'),
    twinStops: 'finished',
  },
  {
    title: 'a transaction with no start event',
    shape: 'transaction-without-start',
    original: transaction(false),
    twin: transaction(true),
    twinStops: 'In',
  },
  {
    title: 'a service task whose class name is an expression',
    shape: 'class-name-holding-expression',
    original: step('serviceTask', 'operaton:class="${myBean}"'),
    twin: step('serviceTask', OK_SERVICE),
    twinStops: 'finished',
  },
  {
    title: "a task listener on 'create' whose class name is an expression",
    shape: 'class-name-holding-expression',
    original: userTask(
      '',
      '<bpmn:extensionElements><operaton:taskListener event="create" class="${myBean}" /></bpmn:extensionElements>',
    ),
    twin: userTask(''),
    twinStops: 'T',
  },
  ...(['start', 'end'] as const).map((event): Row => ({
    title: `an execution listener on '${event}' whose class name is an expression`,
    shape: 'class-name-holding-expression',
    original: step(
      'serviceTask',
      OK_SERVICE,
      `<bpmn:extensionElements><operaton:executionListener event="${event}" class="\${myBean}" /></bpmn:extensionElements>`,
    ),
    twin: step('serviceTask', OK_SERVICE),
    twinStops: 'finished',
  })),
  {
    title: 'a call activity whose variable mapping class is an expression',
    shape: 'class-name-holding-expression',
    original: step(
      'callActivity',
      `calledElement="${CALLEE}" operaton:variableMappingClass="\${myBean}"`,
    ),
    twin: step('callActivity', `calledElement="${CALLEE}"`),
    twinStops: 'finished',
  },
];

// The same text where the engine does not read it on every run: these start
// and run to their rest, so the importer keeps its ordinary refusal for them
// instead of claiming they fail every run.
const NEVER_READ: { title: string; model: string; stops: 'finished' | 'T' }[] =
  [
    {
      title:
        'a text completion condition on a sequential repetition of one run',
      model: repeated(1, true, 'ok'),
      stops: 'finished',
    },
    {
      title: 'a text condition on the only start event of a process',
      model: conditionalStart('ok'),
      stops: 'T',
    },
    {
      title: "a blank class on an 'update' task listener",
      model: userTask(
        '',
        '<bpmn:extensionElements><operaton:taskListener event="update" class="  " /></bpmn:extensionElements>',
      ),
      stops: 'T',
    },
    {
      title: "an expression class name on an 'update' task listener",
      model: userTask(
        '',
        '<bpmn:extensionElements><operaton:taskListener event="update" class="${myBean}" /></bpmn:extensionElements>',
      ),
      stops: 'T',
    },
    {
      title:
        "a blank class on an 'assignment' listener of a task with no assignee",
      model: userTask(
        '',
        '<bpmn:extensionElements><operaton:taskListener event="assignment" class="  " /></bpmn:extensionElements>',
      ),
      stops: 'T',
    },
  ];

// What the engine answers to every start of an original with the shape.
const ENGINE_SAYS: Record<AlwaysFailingShape, RegExp> = {
  'flow-condition-without-opener': /condition expression returns non-Boolean/,
  'flow-condition-text-around-template':
    /condition expression returns non-Boolean/,
  'flow-condition-empty': /condition expression returns non-Boolean/,
  'conditional-event-condition-without-opener':
    /condition expression returns non-Boolean/,
  'conditional-event-condition-text-around-template':
    /condition expression returns non-Boolean/,
  'conditional-event-condition-empty':
    /condition expression returns non-Boolean/,
  'completion-condition-without-opener':
    /ENGINE-02028 Could not resolve expression of type 'completionCondition'/,
  'completion-condition-text-around-template':
    /ENGINE-02028 Could not resolve expression of type 'completionCondition'/,
  'completion-condition-empty':
    /ENGINE-02028 Could not resolve expression of type 'completionCondition'/,
  'delegate-expression-not-one-template':
    /ENGINE-02033 Delegate Expression '(myBean)?' did neither resolve/,
  'task-listener-blank-class': /ENGINE-09017 Cannot load class ' {2}'/,
  'task-property-without-dst': /exception occurred in the persistence layer/,
  'task-property-link-without-src': /source variable 'null' does not exist/,
  'task-date-unreadable': /ENGINE-09027 Exception while resolving duedate/,
  'task-priority-not-a-number': /Priority does not resolve to a number: high/,
  'loop-cardinality-text-around-template':
    /NumberFormatException.*For input string: .*\d runs/,
  'transaction-without-start': /No initial activity found for subprocess T/,
  'class-name-holding-expression':
    /ENGINE-09017 Cannot load class '\$\{myBean\}'/,
};

// Two runs that differ in every variable a condition, a count or a copy could read.
const RUNS = [
  { ok: true, a: 2 },
  { ok: false, a: 3 },
];

describe.skipIf(SKIP)(
  'E2E: an element that fails every time it runs fails on Operaton and is refused on import',
  () => {
    let fixture: FixtureAdapter;

    beforeAll(async () => {
      fixture = startFixture();
      await deployFiles(fixture, CALLEE, {
        [`${CALLEE}.bpmn`]: model(
          CALLEE,
          `${START_END}\n${flow('F1', 'Start', 'End')}`,
        ),
      });
    }, DEPLOY_TIMEOUT_MS);

    it('every shape on the list has a journey', () => {
      expect([...new Set(rows.map((row) => row.shape))].sort()).toEqual(
        [...ALWAYS_FAILING_SHAPES].sort(),
      );
    });

    it.each(rows.map((row, index) => ({ ...row, key: `af-${index}` })))(
      '$title deploys, fails on every run, and is refused as $shape',
      async ({ shape, original, twin, twinStops, key }) => {
        await deployFiles(fixture, `${key}-fails`, {
          [`${key}-fails.bpmn`]: model(`${key}-fails`, original),
        });
        await deployFiles(fixture, `${key}-twin`, {
          [`${key}-twin.bpmn`]: model(`${key}-twin`, twin),
        });

        for (const variables of RUNS) {
          const started = await attemptStart(
            fixture,
            `${key}-fails`,
            variables,
          );
          expect(started.status).toBe(500);
          expect(started.body).toMatch(ENGINE_SAYS[shape]);
        }
        expect(await historicInstances(fixture, `${key}-fails`)).toEqual([]);

        const started = await attemptStart(fixture, `${key}-twin`, RUNS[0]);
        expect(started.status).toBe(200);
        const { id } = JSON.parse(started.body) as { id: string };
        if (twinStops === 'finished') {
          expect(await waitUntilFinished(fixture, id)).toBe(true);
        } else {
          expect(
            await waitForTaskKeys(fixture, id, (keys) => keys.length > 0),
          ).toEqual([twinStops]);
        }

        const refusal = await xmlToIr(model(key, original)).catch(
          (error: unknown) => error,
        );
        expect(refusal).toBeInstanceOf(ElementFailsEveryRunError);
        expect((refusal as ElementFailsEveryRunError).shape).toBe(shape);
      },
      DEPLOY_TIMEOUT_MS,
    );

    it.each(NEVER_READ.map((row, index) => ({ ...row, key: `nr-${index}` })))(
      '$title deploys and runs when no variable is set',
      async ({ model: elements, stops, key }) => {
        await deployFiles(fixture, key, {
          [`${key}.bpmn`]: model(key, elements),
        });
        const started = await attemptStart(fixture, key, {});
        expect(started.status).toBe(200);
        const { id } = JSON.parse(started.body) as { id: string };
        if (stops === 'finished') {
          expect(await waitUntilFinished(fixture, id)).toBe(true);
        } else {
          expect(
            await waitForTaskKeys(fixture, id, (keys) => keys.length > 0),
          ).toEqual([stops]);
        }
      },
      DEPLOY_TIMEOUT_MS,
    );
  },
);
