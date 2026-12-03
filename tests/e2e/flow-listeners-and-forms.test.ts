// Operaton runs a take listener on the sequence flow it sits on, makes a user
// task that declares a property a scope of its own, and applies a form
// property's readable, writable, required and default rules when the form is
// read and submitted. Each journey deploys a hand-written original and its
// rebuild (import, print, parse and validate the printed source, compile,
// export) and compares what the engine did.

import { describe, it, expect, beforeAll } from 'vitest';

import { startFixture } from '../fixtures/index.js';
import type { FixtureAdapter } from '../fixtures/index.js';
import {
  DEPLOY_TIMEOUT_MS,
  SKIP_DOCKER as SKIP,
} from '../helpers/e2e-fixture.js';
import {
  correlateMessage,
  deployBoth,
  same,
  submitTaskForm,
  taskScope,
  variablesAfterRun,
  variablesOf,
  waitForTaskId,
  waitUntilFinished,
} from '../helpers/engine-rest.js';
import { modelerDoc } from '../helpers/modeler-rebuild.js';

// A flow that runs each listener expression on `take`, in the order given.
const flow = (
  from: string,
  to: string,
  { listeners = [], condition }: { listeners?: string[]; condition?: string },
): string => {
  const extension =
    listeners.length === 0
      ? ''
      : `
      <bpmn:extensionElements>
${listeners.map((expression) => `        <operaton:executionListener event="take" expression="${expression}" />`).join('\n')}
      </bpmn:extensionElements>`;
  const conditional =
    condition === undefined
      ? ''
      : `
      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">${condition}</bpmn:conditionExpression>`;
  return `    <bpmn:sequenceFlow id="Flow_${from}_${to}" sourceRef="${from}" targetRef="${to}">${extension}${conditional}
    </bpmn:sequenceFlow>`;
};

const mark = (name: string): string =>
  `\${execution.setVariable('${name}', true)}`;

const task = (id: string): string =>
  `    <bpmn:scriptTask id="${id}" name="${id}" scriptFormat="groovy"><bpmn:script>1</bpmn:script></bpmn:scriptTask>`;

// Take listeners on the flow out of the start, two in order on the flow into
// the split, and one each on the exclusive split's conditional branch and its
// default.
const STEP_AND_BRANCH_LISTENERS = modelerDoc(
  `    <bpmn:startEvent id="Start" />
${task('Prepare')}
    <bpmn:exclusiveGateway id="Split" default="Flow_Split_Small" />
${task('Large')}
${task('Small')}
    <bpmn:endEvent id="End" />
${flow('Start', 'Prepare', { listeners: [mark('tookStart')] })}
${flow('Prepare', 'Split', {
  listeners: [
    "${execution.setVariable('order', 'a')}",
    "${execution.setVariable('order', execution.getVariable('order').concat('b'))}",
  ],
})}
${flow('Split', 'Large', { listeners: [mark('tookLarge')], condition: '${amount &gt; 100}' })}
${flow('Split', 'Small', { listeners: [mark('tookSmall')] })}
${flow('Large', 'End', {})}
${flow('Small', 'End', {})}`,
  '',
  'take-step-and-branch',
);

// The message boundary's out-flow carries a listener the ordinary route
// lacks.
const BOUNDARY_LISTENER = modelerDoc(
  `    <bpmn:startEvent id="Start" />
    <bpmn:userTask id="Review" name="Review" />
    <bpmn:boundaryEvent id="Escalate" attachedToRef="Review" cancelActivity="true">
      <bpmn:messageEventDefinition messageRef="Msg_Escalate" />
    </bpmn:boundaryEvent>
    <bpmn:endEvent id="Done" />
    <bpmn:endEvent id="Escalated" />
${flow('Start', 'Review', {})}
${flow('Review', 'Done', {})}
${flow('Escalate', 'Escalated', { listeners: [mark('tookEscalation')] })}`,
  '  <bpmn:message id="Msg_Escalate" name="take-boundary-escalate" />\n',
  'take-boundary',
);

// `copied` reads an expression and `amountCopy` a variable, each written onto
// the task's own scope when it starts. The second task declares nothing.
const DECLARED_PROPERTIES = modelerDoc(
  `    <bpmn:startEvent id="Start" />
    <bpmn:userTask id="Review" name="Review">
      <bpmn:property id="Prop_copied" name="copied" operaton:dst="copied" operaton:srcExpr="\${amount + 1}" />
      <bpmn:property id="Prop_amountCopy" name="amountCopy" operaton:dst="amountCopy" operaton:src="amount" />
    </bpmn:userTask>
    <bpmn:userTask id="Plain" name="Plain" />
    <bpmn:endEvent id="End" />
${flow('Start', 'Review', {})}
${flow('Review', 'Plain', {})}
${flow('Plain', 'End', {})}`,
  '',
  'declared-properties',
);

// `locked` is not writable and has a default; `name` and `plan` are required,
// `note` has a default and `nick` writes to another variable. The REST API
// does not list form properties, so readability has no journey here.
const FORM_PROPERTIES = modelerDoc(
  `    <bpmn:startEvent id="Start" />
    <bpmn:userTask id="Fill" name="Fill">
      <bpmn:extensionElements>
        <operaton:formProperty id="name" name="Name" type="string" required="true" />
        <operaton:formProperty id="plan" name="Plan" type="enum" required="true">
          <operaton:value id="basic" name="Basic" />
          <operaton:value id="plus" name="Plus" />
        </operaton:formProperty>
        <operaton:formProperty id="locked" type="string" writable="false" default="fixed" />
        <operaton:formProperty id="note" type="string" default="n/a" />
        <operaton:formProperty id="nick" type="string" variable="nickname" />
      </bpmn:extensionElements>
    </bpmn:userTask>
    <bpmn:endEvent id="End" />
${flow('Start', 'Fill', {})}
${flow('Fill', 'End', {})}`,
  '',
  'form-properties',
);

// The script body holds a run of three backticks, which a plain fence cannot
// carry.
const FENCED_SCRIPT = modelerDoc(
  `    <bpmn:startEvent id="Start" />
    <bpmn:scriptTask id="Mark" name="Mark" scriptFormat="groovy">
      <bpmn:script>execution.setVariable('fenced', '\`\`\`')</bpmn:script>
    </bpmn:scriptTask>
    <bpmn:endEvent id="End" />
${flow('Start', 'Mark', {})}
${flow('Mark', 'End', {})}`,
  '',
  'fenced-script',
);

describe.skipIf(SKIP)(
  'E2E: take listeners, task properties and form properties behave the same after the round trip',
  () => {
    let fixture: FixtureAdapter;

    beforeAll(() => {
      fixture = startFixture();
    });

    it(
      'take listeners on a step flow, an exclusive branch and its default run in order on their own route after the round trip',
      async () => {
        const outcomes = await deployBoth(
          fixture,
          'take-step-and-branch',
          STEP_AND_BRANCH_LISTENERS,
          async () => ({
            large: await variablesAfterRun(fixture, 'take-step-and-branch', {
              amount: 150,
            }),
            small: await variablesAfterRun(fixture, 'take-step-and-branch', {
              amount: 50,
            }),
          }),
        );
        expect(outcomes).toEqual(
          same({
            large: {
              amount: 150,
              tookStart: true,
              order: 'ab',
              tookLarge: true,
            },
            small: {
              amount: 50,
              tookStart: true,
              order: 'ab',
              tookSmall: true,
            },
          }),
        );
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'a take listener on a boundary handler flow runs only when the boundary fires after the round trip',
      async () => {
        const outcomes = await deployBoth(
          fixture,
          'take-boundary',
          BOUNDARY_LISTENER,
          async () => {
            const run = async (finish: (id: string) => Promise<void>) => {
              const { processInstanceId } = await fixture.startProcess(
                'take-boundary',
                {},
              );
              await waitForTaskId(fixture, processInstanceId, 'Review');
              await finish(processInstanceId);
              expect(await waitUntilFinished(fixture, processInstanceId)).toBe(
                true,
              );
              return variablesOf(fixture, processInstanceId);
            };
            return {
              escalated: await run((id) =>
                correlateMessage(fixture, 'take-boundary-escalate', id),
              ),
              completed: await run(async (id) =>
                fixture.completeTask(
                  await waitForTaskId(fixture, id, 'Review'),
                ),
              ),
            };
          },
        );
        expect(outcomes).toEqual(
          same({ escalated: { tookEscalation: true }, completed: {} }),
        );
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'a user task that declares properties runs in a scope of its own holding the declared values, and one without does not, after the round trip',
      async () => {
        const outcomes = await deployBoth(
          fixture,
          'declared-properties',
          DECLARED_PROPERTIES,
          async () => {
            const { processInstanceId } = await fixture.startProcess(
              'declared-properties',
              {
                amount: 150,
              },
            );
            const review = await taskScope(
              fixture,
              await waitForTaskId(fixture, processInstanceId, 'Review'),
            );
            await fixture.completeTask(
              await waitForTaskId(fixture, processInstanceId, 'Review'),
            );
            const plain = await taskScope(
              fixture,
              await waitForTaskId(fixture, processInstanceId, 'Plain'),
            );
            return { review, plain: plain.ownScope };
          },
        );
        expect(outcomes).toEqual(
          same({
            review: {
              ownScope: true,
              variables: { amount: 150, copied: 151, amountCopy: 150 },
            },
            plain: false,
          }),
        );
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'form properties keep their writable, required, default, enum and variable rules after the round trip',
      async () => {
        const outcomes = await deployBoth(
          fixture,
          'form-properties',
          FORM_PROPERTIES,
          async () => {
            const start = async () => {
              const { processInstanceId } = await fixture.startProcess(
                'form-properties',
                {},
              );
              return {
                processInstanceId,
                taskId: await waitForTaskId(fixture, processInstanceId, 'Fill'),
              };
            };
            const refusal = async (variables: Record<string, string>) => {
              const { taskId } = await start();
              const response = await submitTaskForm(fixture, taskId, variables);
              return response.ok
                ? 'accepted'
                : (
                    (await response.json()) as { message: string }
                  ).message.replace(/^Cannot submit task form [\w-]+: /, '');
            };

            const { processInstanceId, taskId } = await start();
            const response = await submitTaskForm(fixture, taskId, {
              name: 'Ada',
              plan: 'plus',
              nick: 'ada',
            });
            expect(response.ok, await response.text()).toBe(true);
            expect(await waitUntilFinished(fixture, processInstanceId)).toBe(
              true,
            );

            return {
              missingName: await refusal({ plan: 'basic' }),
              missingPlan: await refusal({ name: 'Ada' }),
              outsideEnum: await refusal({ name: 'Ada', plan: 'gold' }),
              writingLocked: await refusal({
                name: 'Ada',
                plan: 'basic',
                locked: 'x',
              }),
              written: await variablesOf(fixture, processInstanceId),
            };
          },
        );
        expect(outcomes).toEqual(
          same({
            missingName: "form property 'name' is required",
            missingPlan: "form property 'plan' is required",
            outsideEnum: 'Invalid value for enum form property: gold',
            writingLocked: "form property 'locked' is not writable",
            written: {
              name: 'Ada',
              plan: 'plus',
              locked: 'fixed',
              note: 'n/a',
              nickname: 'ada',
            },
          }),
        );
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'a script body holding three backticks deploys and runs after the round trip',
      async () => {
        const outcomes = await deployBoth(
          fixture,
          'fenced-script',
          FENCED_SCRIPT,
          () => variablesAfterRun(fixture, 'fenced-script'),
        );
        expect(outcomes).toEqual(same({ fenced: '```' }));
      },
      DEPLOY_TIMEOUT_MS,
    );
  },
);
