// A rebuilt process has to behave like its original, so each journey deploys
// both to the engine and compares what they do. The rebuild goes through the
// whole pipeline: import, print, parse and validate the printed source,
// compile, export. Original and rebuild share a process key; each runs to its
// outcome before the next deploys, and a start takes the latest version.

import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';

import type { FixtureAdapter } from '../fixtures/index.js';
import { startFixture } from '../fixtures/index.js';
import { SKIP_DOCKER as SKIP } from '../helpers/e2e-fixture.js';
import {
  deployBoth,
  externalTasksOf,
  failExternalTask,
  fetchAndLock,
  historicActivities,
  incidentsOf,
  startWithBusinessKey,
  waitFor,
  waitUntilFinished,
} from '../helpers/engine-rest.js';
import { modelerDoc } from '../helpers/modeler-rebuild.js';
import { rebuildThroughDsl } from '../helpers/pipeline.js';

const ROUTED_KEY = 'honest-routed';
const ROUTED_BPMN = modelerDoc(
  `    <bpmn:startEvent id="Received" />
    <bpmn:exclusiveGateway id="Size" />
    <bpmn:endEvent id="Large" />
    <bpmn:endEvent id="Small" />
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Received" targetRef="Size" />
    <bpmn:sequenceFlow id="Flow_Large" sourceRef="Size" targetRef="Large">
      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">#{amount &gt; 100}</bpmn:conditionExpression>
    </bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="Flow_Small" sourceRef="Size" targetRef="Small">
      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">#{amount &lt;= 100}</bpmn:conditionExpression>
    </bpmn:sequenceFlow>`,
  '',
  ROUTED_KEY,
);

// An external task with one error mapping and an error boundary. `declared`
// adds the bpmn:error the boundary refers to; without it the reference is
// dangling and the engine reads its text as the code.
function mappedTask(
  key: string,
  mapping: string,
  declared: boolean,
): { key: string; topic: string; xml: string } {
  const topic = `${key}-topic`;
  const xml = modelerDoc(
    `    <bpmn:startEvent id="Placed" />
    <bpmn:serviceTask id="Charge" operaton:type="external" operaton:topic="${topic}">
      <bpmn:extensionElements>
        <operaton:errorEventDefinition id="Mapping_1" errorRef="${declared ? 'Err_Declined' : 'Declined'}" expression="${mapping}" />
      </bpmn:extensionElements>
    </bpmn:serviceTask>
    <bpmn:boundaryEvent id="OnDeclined" attachedToRef="Charge">
      <bpmn:errorEventDefinition id="Catch_1" errorRef="${declared ? 'Err_Declined' : 'Declined'}" />
    </bpmn:boundaryEvent>
    <bpmn:endEvent id="Charged" />
    <bpmn:endEvent id="Refused" />
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Placed" targetRef="Charge" />
    <bpmn:sequenceFlow id="Flow_2" sourceRef="Charge" targetRef="Charged" />
    <bpmn:sequenceFlow id="Flow_3" sourceRef="OnDeclined" targetRef="Refused" />`,
    declared
      ? '  <bpmn:error id="Err_Declined" name="Declined" errorCode="Declined" />\n'
      : '',
    key,
  );
  return { key, topic, xml };
}

describe.skipIf(SKIP)(
  'E2E: a rebuilt process behaves like its original',
  () => {
    let fixture: FixtureAdapter;

    beforeAll(() => {
      fixture = startFixture();
    });

    async function visited(processInstanceId: string): Promise<string[]> {
      const activities = await waitFor(
        () => historicActivities(fixture, processInstanceId),
        (list) => list.every((a) => a.endTime !== null),
      );
      return activities.map((a) => a.activityId).sort();
    }

    it('a process routed by #{...} conditions takes the same route after the round trip', async () => {
      const rebuilt = (await rebuildThroughDsl(ROUTED_BPMN)).xml;
      expect(rebuilt).not.toContain('#{');
      expect(rebuilt).toContain('${');

      const routes = await deployBoth(
        fixture,
        ROUTED_KEY,
        ROUTED_BPMN,
        async () => {
          const route: Record<number, string[]> = {};
          for (const amount of [150, 50]) {
            const { processInstanceId } = await fixture.startProcess(
              ROUTED_KEY,
              {
                amount,
              },
            );
            expect(await waitUntilFinished(fixture, processInstanceId)).toBe(
              true,
            );
            // The rebuild writes the exclusive split as its own gateway pair, so
            // the route is read off the end events.
            route[amount] = (await visited(processInstanceId)).filter(
              (id) => id === 'Large' || id === 'Small',
            );
          }
          return route;
        },
      );

      expect(routes['original']).toEqual({
        150: ['Large'],
        50: ['Small'],
      });
      expect(routes['rebuilt']).toEqual(routes['original']);
    }, 120_000);

    // What the engine does with the failure of a locked task, per mapping.
    // The mapping result is compared with Boolean.TRUE, so a string literal
    // "true" never matches and the failure ends as an incident.
    const MAPPINGS = [
      {
        title:
          'a #{...} error mapping catches the failure at the boundary in the original and the rebuild',
        mapping: '#{externalTask.priority == 0}',
        declared: true,
        route: 'boundary',
        rebuiltMapping: /expression="\$\{externalTask\.priority == 0\}"/,
      },
      {
        title:
          'a bare error mapping stays a literal that never matches, so the boundary is not taken in either',
        mapping: 'true',
        declared: true,
        route: 'incident',
        rebuiltMapping: /expression="true"/,
      },
      {
        title:
          'a dangling errorRef still raises its text as the code, so the boundary catches it in both',
        mapping: '${true}',
        declared: false,
        route: 'boundary',
        rebuiltMapping: /errorCode="Declined"/,
      },
    ] as const;

    it.each(MAPPINGS)(
      '$title',
      async ({ mapping, declared, route, rebuiltMapping }) => {
        const key = `honest-${randomUUID().slice(0, 8)}`;
        const { topic, xml } = mappedTask(key, mapping, declared);
        const rebuilt = (await rebuildThroughDsl(xml)).xml;
        expect(rebuilt).toMatch(rebuiltMapping);
        // The original has the declaration only when the journey says so; the
        // rebuild always has it.
        expect(xml.includes('<bpmn:error ')).toBe(declared);
        expect(rebuilt).toContain('<bpmn:error ');

        const outcomes = await deployBoth(fixture, key, xml, async () => {
          const businessKey = randomUUID();
          const processInstanceId = await startWithBusinessKey(
            fixture,
            key,
            businessKey,
          );
          const task = await fetchAndLock(fixture, topic, businessKey);
          await failExternalTask(fixture, task.id, {
            errorMessage: 'declined',
            retries: 0,
          });

          if (route === 'boundary') {
            expect(await waitUntilFinished(fixture, processInstanceId)).toBe(
              true,
            );
            return {
              // The rebuild names its own boundary id, so the route is read
              // off the end events; only the boundary leads to Refused.
              ends: (await visited(processInstanceId)).filter(
                (id) => id === 'Charged' || id === 'Refused',
              ),
            };
          }
          const incidents = await waitFor(
            () => incidentsOf(fixture, processInstanceId),
            (list) => list.length > 0,
          );
          return {
            incidents: incidents.map((i) => [i.incidentType, i.activityId]),
            tasks: (await externalTasksOf(fixture, processInstanceId)).map(
              (t) => [t.topicName, t.retries],
            ),
          };
        });

        expect(outcomes['original']).toEqual(
          route === 'boundary'
            ? { ends: ['Refused'] }
            : {
                incidents: [['failedExternalTask', 'Charge']],
                tasks: [[topic, 0]],
              },
        );
        expect(outcomes['rebuilt']).toEqual(outcomes['original']);
      },
      120_000,
    );
  },
);
