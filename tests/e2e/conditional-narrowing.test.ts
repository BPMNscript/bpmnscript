// Operaton re-evaluates a conditional event on a variable change only when the
// variable's name equals `variableName` and the change is one of the listed
// `variableEvents`; a process start condition is evaluated only when the
// evaluation passes the named variable. Each journey deploys a hand-written
// original and its rebuild (import, print, parse and validate the printed
// source, compile, export) and compares what the engine did.

import { describe, it, expect, beforeAll } from 'vitest';

import { astToIr, irToXml, xmlToIr } from '@bpmn-script/transform';

import { startFixture } from '../fixtures/index.js';
import type { FixtureAdapter } from '../fixtures/index.js';
import {
  DEPLOY_TIMEOUT_MS,
  SKIP_DOCKER as SKIP,
} from '../helpers/e2e-fixture.js';
import type { HistoricActivityInstance } from '../helpers/engine-rest.js';
import {
  activeTaskKeys,
  definitionByKey,
  deployFiles,
  engineGet,
  evaluateStartConditions,
  historicActivities,
  historicInstances,
  setProcessVariable,
  waitFor,
  waitUntilFinished,
} from '../helpers/engine-rest.js';
import { parseToAst, printDsl, validationErrors } from '../helpers/pipeline.js';

const definitions = (body: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
                  xmlns:operaton="http://operaton.org/schema/1.0/bpmn"
                  targetNamespace="http://example.com/conditional-narrowing">
${body}
</bpmn:definitions>
`;

const processXml = (key: string, elements: string): string =>
  `  <bpmn:process id="${key}" isExecutable="true" operaton:historyTimeToLive="P1D">
${elements}
  </bpmn:process>`;

const flow = (from: string, to: string): string =>
  `    <bpmn:sequenceFlow id="Flow_${from}_${to}" sourceRef="${from}" targetRef="${to}" />`;

const conditionOf = (expression: string, attributes: string): string =>
  `<bpmn:conditionalEventDefinition ${attributes}>
        <bpmn:condition xsi:type="bpmn:tFormalExpression">${expression}</bpmn:condition>
      </bpmn:conditionalEventDefinition>`;

// The boundary's condition reads `other`, but only a change of `trigger`
// re-evaluates it.
const NAMED_BOUNDARY = definitions(
  processXml(
    'narrowing-boundary',
    `    <bpmn:startEvent id="Start" />
    <bpmn:userTask id="Review" name="Review" />
    <bpmn:boundaryEvent id="Escalate" name="Escalate" attachedToRef="Review" cancelActivity="true">
      ${conditionOf('${other == true}', 'operaton:variableName="trigger"')}
    </bpmn:boundaryEvent>
    <bpmn:endEvent id="Done" name="Done" />
    <bpmn:endEvent id="Escalated" name="Escalated" />
${flow('Start', 'Review')}
${flow('Review', 'Done')}
${flow('Escalate', 'Escalated')}`,
  ),
);

const UPDATE_ONLY_SUBPROCESS = definitions(
  processXml(
    'narrowing-subprocess',
    `    <bpmn:startEvent id="Start" />
    <bpmn:userTask id="Hold" name="Hold" />
    <bpmn:endEvent id="End" />
    <bpmn:subProcess id="Watch" name="Watch" triggeredByEvent="true">
      <bpmn:startEvent id="Changed" name="Changed" isInterrupting="false">
        ${conditionOf('${x >= 1}', 'operaton:variableName="x" operaton:variableEvents="update"')}
      </bpmn:startEvent>
      <bpmn:endEvent id="Seen" name="Seen" />
      <bpmn:sequenceFlow id="Flow_Changed_Seen" sourceRef="Changed" targetRef="Seen" />
    </bpmn:subProcess>
${flow('Start', 'Hold')}
${flow('Hold', 'End')}`,
  ),
);

const NAMED_START = definitions(
  processXml(
    'narrowing-start',
    `    <bpmn:startEvent id="Start" name="Start">
      ${conditionOf('${true}', 'operaton:variableName="go"')}
    </bpmn:startEvent>
    <bpmn:endEvent id="End" name="End" />
${flow('Start', 'End')}`,
  ),
);

async function rebuild(xml: string): Promise<{ dsl: string; xml: string }> {
  const {
    processes: [ir],
  } = await xmlToIr(xml);
  const dsl = printDsl(ir);
  expect(await validationErrors(dsl)).toEqual([]);
  return { dsl, xml: await irToXml(astToIr(await parseToAst(dsl))) };
}

describe.skipIf(SKIP)(
  'E2E: a conditional event narrowed to a variable name and variable events behaves the same after the round trip',
  () => {
    let fixture: FixtureAdapter;

    beforeAll(() => {
      fixture = startFixture();
    }, DEPLOY_TIMEOUT_MS);

    // Deploys the hand-written XML and its rebuild one after the other (the
    // second becomes the latest version of the key) and runs the journey
    // against each.
    async function both<T>(
      key: string,
      xml: string,
      expectedSetting: string,
      run: () => Promise<T>,
    ): Promise<Record<'original' | 'rebuilt', T>> {
      const rebuilt = await rebuild(xml);
      expect(rebuilt.dsl).toContain(expectedSetting);
      const results = {} as Record<'original' | 'rebuilt', T>;
      for (const [variant, source] of [
        ['original', xml],
        ['rebuilt', rebuilt.xml],
      ] as const) {
        await deployFiles(fixture, `${key}-${variant}`, {
          [`${key}-${variant}.bpmn`]: source,
        });
        results[variant] = await run();
      }
      return results;
    }

    // Element types rather than ids or names: the rebuild derives its own.
    async function finishedTypes(processInstanceId: string): Promise<string[]> {
      const activities = await waitFor(
        () =>
          engineGet<(HistoricActivityInstance & { activityType: string })[]>(
            fixture,
            `/engine-rest/history/activity-instance?processInstanceId=${encodeURIComponent(processInstanceId)}`,
            `finishedTypes(${processInstanceId})`,
          ),
        (list) => list.every((a) => a.endTime !== null),
      );
      return activities
        .map((a) => `${a.activityType}${a.canceled ? ' (canceled)' : ''}`)
        .sort();
    }

    it(
      'a boundary condition with a variable name fires only when that variable changes after the round trip',
      async () => {
        const outcomes = await both(
          'narrowing-boundary',
          NAMED_BOUNDARY,
          'variableName: "trigger"',
          async () => {
            const { processInstanceId } = await fixture.startProcess(
              'narrowing-boundary',
              {},
            );
            await setProcessVariable(fixture, processInstanceId, 'other', true);
            const afterOther = activeTaskKeys(
              await fixture.getActiveTasks(processInstanceId),
            );
            await setProcessVariable(fixture, processInstanceId, 'trigger', 1);
            expect(await waitUntilFinished(fixture, processInstanceId)).toBe(
              true,
            );
            return {
              afterOther,
              history: await finishedTypes(processInstanceId),
            };
          },
        );
        const expected = {
          afterOther: ['Review'],
          history: [
            'boundaryConditional',
            'noneEndEvent',
            'startEvent',
            'userTask (canceled)',
          ],
        };
        expect(outcomes).toEqual({ original: expected, rebuilt: expected });
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'an event sub-process start limited to updates ignores the variable creation after the round trip',
      async () => {
        const watchStarts = async (
          processInstanceId: string,
        ): Promise<number> =>
          (await historicActivities(fixture, processInstanceId)).filter(
            (a) => a.activityName === 'Seen',
          ).length;
        const outcomes = await both(
          'narrowing-subprocess',
          UPDATE_ONLY_SUBPROCESS,
          'variableEvents: "update"',
          async () => {
            const { processInstanceId } = await fixture.startProcess(
              'narrowing-subprocess',
              {},
            );
            await setProcessVariable(fixture, processInstanceId, 'x', 1);
            const afterCreate = await watchStarts(processInstanceId);
            await setProcessVariable(fixture, processInstanceId, 'x', 2);
            const afterUpdate = await waitFor(
              async () => watchStarts(processInstanceId),
              (count) => count > 0,
            );
            return { afterCreate, afterUpdate };
          },
        );
        const expected = { afterCreate: 0, afterUpdate: 1 };
        expect(outcomes).toEqual({ original: expected, rebuilt: expected });
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'a conditional process start with a variable name starts only when the evaluation passes that variable after the round trip',
      async () => {
        const outcomes = await both(
          'narrowing-start',
          NAMED_START,
          'variableName: "go"',
          async () => {
            const { id } = await definitionByKey(fixture, 'narrowing-start');
            const withOther = await evaluateStartConditions(fixture, id, {
              other: true,
            });
            const withGo = await evaluateStartConditions(fixture, id, {
              go: true,
            });
            const started = await historicInstances(fixture, 'narrowing-start');
            return {
              withOther: withOther.length,
              withGo: withGo.length,
              instancesOfThisVersion: started.filter(
                (i) => i.processDefinitionId === id,
              ).length,
            };
          },
        );
        const expected = { withOther: 0, withGo: 1, instancesOfThisVersion: 1 };
        expect(outcomes).toEqual({ original: expected, rebuilt: expected });
      },
      DEPLOY_TIMEOUT_MS,
    );
  },
);
