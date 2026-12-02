// Operaton runs a take listener on the sequence flow it sits on, makes a user
// task that declares a property a scope of its own, and applies a form
// property's readable, writable, required and default rules when the form is
// read and submitted. Each journey deploys a hand-written original and its
// rebuild (import, print, parse and validate the printed source, compile,
// export) and compares what the engine did.

import { describe, it, expect, beforeAll } from 'vitest';

import { astToIr, irToXml, xmlToIr } from '@bpmn-script/transform';

import { startFixture } from '../fixtures/index.js';
import type { FixtureAdapter } from '../fixtures/index.js';
import {
  DEPLOY_TIMEOUT_MS,
  SKIP_DOCKER as SKIP,
} from '../helpers/e2e-fixture.js';
import {
  correlateMessage,
  deployFiles,
  historicVariables,
  submitTaskForm,
  taskScope,
  waitForTaskId,
  waitUntilFinished,
} from '../helpers/engine-rest.js';
import { parseToAst, printDsl, validationErrors } from '../helpers/pipeline.js';

const definitions = (body: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
                  xmlns:operaton="http://operaton.org/schema/1.0/bpmn"
                  targetNamespace="http://example.com/flow-listeners-and-forms">
${body}
</bpmn:definitions>
`;

const processXml = (key: string, elements: string): string =>
  `  <bpmn:process id="${key}" isExecutable="true" operaton:historyTimeToLive="P1D">
${elements}
  </bpmn:process>`;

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
const STEP_AND_BRANCH_LISTENERS = definitions(
  processXml(
    'take-step-and-branch',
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
  ),
);

// The message boundary's out-flow carries a listener the ordinary route
// lacks.
const BOUNDARY_LISTENER = definitions(
  `  <bpmn:message id="Msg_Escalate" name="take-boundary-escalate" />
${processXml(
  'take-boundary',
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
)}`,
);

// `copied` reads an expression and `amountCopy` a variable, each written onto
// the task's own scope when it starts. The second task declares nothing.
const DECLARED_PROPERTIES = definitions(
  processXml(
    'declared-properties',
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
  ),
);

// `locked` is not writable and has a default; `name` and `plan` are required,
// `note` has a default and `nick` writes to another variable. The REST API
// does not list form properties, so readability has no journey here.
const FORM_PROPERTIES = definitions(
  processXml(
    'form-properties',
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
  ),
);

// The script body holds a run of three backticks, which a plain fence cannot
// carry.
const FENCED_SCRIPT = definitions(
  processXml(
    'fenced-script',
    `    <bpmn:startEvent id="Start" />
    <bpmn:scriptTask id="Mark" name="Mark" scriptFormat="groovy">
      <bpmn:script>execution.setVariable('fenced', '\`\`\`')</bpmn:script>
    </bpmn:scriptTask>
    <bpmn:endEvent id="End" />
${flow('Start', 'Mark', {})}
${flow('Mark', 'End', {})}`,
  ),
);

async function rebuild(xml: string): Promise<string> {
  const {
    processes: [ir],
  } = await xmlToIr(xml);
  const dsl = printDsl(ir);
  expect(await validationErrors(dsl)).toEqual([]);
  return irToXml(astToIr(await parseToAst(dsl)));
}

describe.skipIf(SKIP)(
  'E2E: take listeners, task properties and form properties behave the same after the round trip',
  () => {
    let fixture: FixtureAdapter;

    beforeAll(() => {
      fixture = startFixture();
    });

    // Deploys the hand-written XML and its rebuild, each under its own key so
    // they coexist, and runs the journey against each.
    async function both<T>(
      key: string,
      xml: string,
      run: (deployedKey: string) => Promise<T>,
    ): Promise<Record<'original' | 'rebuilt', T>> {
      const sources = { original: xml, rebuilt: await rebuild(xml) };
      const results = {} as Record<'original' | 'rebuilt', T>;
      for (const variant of ['original', 'rebuilt'] as const) {
        const deployedKey = `${key}-${variant}`;
        const source = sources[variant].replace(
          `<bpmn:process id="${key}"`,
          `<bpmn:process id="${deployedKey}"`,
        );
        await deployFiles(fixture, deployedKey, {
          [`${deployedKey}.bpmn`]: source,
        });
        results[variant] = await run(deployedKey);
      }
      return results;
    }

    const same = <T>(expected: T): Record<'original' | 'rebuilt', T> => ({
      original: expected,
      rebuilt: expected,
    });

    async function variablesOf(
      processInstanceId: string,
    ): Promise<Record<string, unknown>> {
      return Object.fromEntries(
        (await historicVariables(fixture, processInstanceId)).map((v) => [
          v.name,
          v.value,
        ]),
      );
    }

    async function runToEnd(
      key: string,
      variables: Record<string, unknown>,
    ): Promise<Record<string, unknown>> {
      const { processInstanceId } = await fixture.startProcess(key, variables);
      expect(await waitUntilFinished(fixture, processInstanceId)).toBe(true);
      return variablesOf(processInstanceId);
    }

    it(
      'take listeners on a step flow, an exclusive branch and its default run in order on their own route after the round trip',
      async () => {
        const outcomes = await both(
          'take-step-and-branch',
          STEP_AND_BRANCH_LISTENERS,
          async (key) => ({
            large: await runToEnd(key, { amount: 150 }),
            small: await runToEnd(key, { amount: 50 }),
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
        const outcomes = await both(
          'take-boundary',
          BOUNDARY_LISTENER,
          async (key) => {
            const run = async (finish: (id: string) => Promise<void>) => {
              const { processInstanceId } = await fixture.startProcess(key, {});
              await waitForTaskId(fixture, processInstanceId, 'Review');
              await finish(processInstanceId);
              expect(await waitUntilFinished(fixture, processInstanceId)).toBe(
                true,
              );
              return variablesOf(processInstanceId);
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
        const outcomes = await both(
          'declared-properties',
          DECLARED_PROPERTIES,
          async (key) => {
            const { processInstanceId } = await fixture.startProcess(key, {
              amount: 150,
            });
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
        const outcomes = await both(
          'form-properties',
          FORM_PROPERTIES,
          async (key) => {
            const start = async () => {
              const { processInstanceId } = await fixture.startProcess(key, {});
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
              written: await variablesOf(processInstanceId),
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
        const outcomes = await both('fenced-script', FENCED_SCRIPT, (key) =>
          runToEnd(key, {}),
        );
        expect(outcomes).toEqual(same({ fenced: '```' }));
      },
      DEPLOY_TIMEOUT_MS,
    );
  },
);
