// A file of several processes has to deploy and run like the processes it
// stands for. Each journey deploys the file as BPMN, then the rebuild of it
// (import, print, parse and validate the print, compile, export), and compares
// what the engine makes of both. A start takes the latest version, and each
// run finishes before the next deploy.

import { describe, it, expect, beforeAll } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { astToIr, irToDsl, irToXml, xmlToIr } from '@bpmn-script/transform';

import type { FixtureAdapter } from '../fixtures/index.js';
import { buildExample, startFixture } from '../fixtures/index.js';
import {
  DEPLOY_TIMEOUT_MS,
  SKIP_DOCKER as SKIP,
  dslPath,
} from '../helpers/e2e-fixture.js';
import {
  deploymentDefinitions,
  historicActivities,
  historicInstances,
  historicVariables,
  startByMessage,
  waitFor,
  waitUntilFinished,
} from '../helpers/engine-rest.js';
import { parseToAst, validationErrors } from '../helpers/pipeline.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = resolve(__dirname, '../../out/multi-process');

const START_MESSAGE = 'MultiProcessReviewRequested';

// Two executable processes, the second started by a message, and a pool of a
// process that is not executable, which the engine never deploys.
const TWO_PROCESSES = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:operaton="http://operaton.org/schema/1.0/bpmn"
                  targetNamespace="http://example.com/multi-process">
  <bpmn:message id="Msg_Review" name="${START_MESSAGE}" />
  <bpmn:collaboration id="Collab_1">
    <bpmn:participant id="Pool_Intake" name="Intake" processRef="mp-intake" />
    <bpmn:participant id="Pool_Review" name="Review" processRef="mp-review" />
    <bpmn:participant id="Pool_External" name="External" processRef="mp-external" />
  </bpmn:collaboration>
  <bpmn:process id="mp-intake" isExecutable="true" operaton:historyTimeToLive="P1D">
    <bpmn:startEvent id="IntakeStarted" />
    <bpmn:task id="Register" />
    <bpmn:endEvent id="IntakeDone" />
    <bpmn:sequenceFlow id="Flow_I1" sourceRef="IntakeStarted" targetRef="Register" />
    <bpmn:sequenceFlow id="Flow_I2" sourceRef="Register" targetRef="IntakeDone" />
  </bpmn:process>
  <bpmn:process id="mp-review" isExecutable="true" operaton:historyTimeToLive="P1D">
    <bpmn:startEvent id="ReviewRequested">
      <bpmn:messageEventDefinition messageRef="Msg_Review" />
    </bpmn:startEvent>
    <bpmn:task id="Assess" />
    <bpmn:endEvent id="ReviewDone" />
    <bpmn:sequenceFlow id="Flow_R1" sourceRef="ReviewRequested" targetRef="Assess" />
    <bpmn:sequenceFlow id="Flow_R2" sourceRef="Assess" targetRef="ReviewDone" />
  </bpmn:process>
  <bpmn:process id="mp-external" isExecutable="false">
    <bpmn:startEvent id="ExternalStarted" />
    <bpmn:endEvent id="ExternalDone" />
    <bpmn:sequenceFlow id="Flow_E1" sourceRef="ExternalStarted" targetRef="ExternalDone" />
  </bpmn:process>
</bpmn:definitions>
`;

async function rebuild(xml: string): Promise<string> {
  const { processes } = await xmlToIr(xml);
  const dsl = irToDsl(processes).source;
  expect(await validationErrors(dsl)).toEqual([]);
  return irToXml(astToIr(await parseToAst(dsl)));
}

describe.skipIf(SKIP)(
  'E2E: several processes in one file behave like the processes they stand for',
  () => {
    let fixture: FixtureAdapter;

    beforeAll(() => {
      fixture = startFixture();
      mkdirSync(OUT_DIR, { recursive: true });
    });

    async function deploy(xml: string, name: string): Promise<string> {
      const xmlPath = resolve(OUT_DIR, `${name}.bpmn`);
      writeFileSync(xmlPath, xml);
      const { deploymentId } = await fixture.deploy(xmlPath, name);
      expect(deploymentId).toBeTruthy();
      return deploymentId;
    }

    async function variablesOf(
      processInstanceId: string,
    ): Promise<Record<string, unknown>> {
      const variables = await historicVariables(fixture, processInstanceId);
      return Object.fromEntries(variables.map((v) => [v.name, v.value]));
    }

    async function visited(processInstanceId: string): Promise<string[]> {
      const activities = await waitFor(
        () => historicActivities(fixture, processInstanceId),
        (list) => list.length > 0 && list.every((a) => a.endTime !== null),
      );
      return activities.map((a) => a.activityId).sort();
    }

    it(
      'every process of a file and of its rebuild deploys as its own definition under its original key',
      async () => {
        const rebuilt = await rebuild(TWO_PROCESSES);
        const keysOf = async (xml: string, name: string) =>
          (await deploymentDefinitions(fixture, await deploy(xml, name)))
            .map((definition) => definition.key)
            .sort();

        expect(await keysOf(TWO_PROCESSES, 'mp-keys-original')).toEqual([
          'mp-intake',
          'mp-review',
        ]);
        expect(await keysOf(rebuilt, 'mp-keys-rebuilt')).toEqual([
          'mp-intake',
          'mp-review',
        ]);
      },
      2 * DEPLOY_TIMEOUT_MS,
    );

    it(
      'a call into a sibling process resolves inside the same deployment after the round trip',
      async () => {
        const compiledPath = resolve(OUT_DIR, 'order-billing-compiled.bpmn');
        buildExample(dslPath('order-billing'), compiledPath);
        const compiled = readFileSync(compiledPath, 'utf-8');
        const rebuilt = await rebuild(compiled);

        for (const [variant, xml] of [
          ['compiled', compiled],
          ['rebuilt', rebuilt],
        ] as const) {
          const deploymentId = await deploy(xml, `mp-call-${variant}`);
          const definitions = await deploymentDefinitions(
            fixture,
            deploymentId,
          );
          const inDeployment = new Set(definitions.map((d) => d.id));
          expect(definitions.map((d) => d.key).sort()).toEqual([
            'billing',
            'order-fulfilment',
          ]);

          const { processInstanceId } = await fixture.startProcess(
            'order-fulfilment',
            { amount: 100 },
          );
          expect(await waitUntilFinished(fixture, processInstanceId)).toBe(
            true,
          );

          expect(await variablesOf(processInstanceId)).toEqual({
            amount: 100,
            reserved: true,
            invoiceTotal: 120,
          });
          // The called instance ran the billing of this deployment, not an older
          // version's: the earlier variant's runs sit on other definition ids.
          const billed = (await historicInstances(fixture, 'billing')).filter(
            (instance) => inDeployment.has(instance.processDefinitionId),
          );
          expect(billed.map((instance) => instance.endTime !== null)).toEqual([
            true,
          ]);
        }
      },
      2 * DEPLOY_TIMEOUT_MS,
    );

    it(
      'a process of a file starts on its message after the round trip',
      async () => {
        const rebuilt = await rebuild(TWO_PROCESSES);

        const runs: Record<string, string[]> = {};
        for (const [variant, xml] of [
          ['original', TWO_PROCESSES],
          ['rebuilt', rebuilt],
        ] as const) {
          const deploymentId = await deploy(xml, `mp-message-${variant}`);
          const review = (
            await deploymentDefinitions(fixture, deploymentId)
          ).find((definition) => definition.key === 'mp-review');
          const before = (await historicInstances(fixture, 'mp-review')).length;

          const processInstanceId = await startByMessage(
            fixture,
            START_MESSAGE,
          );
          expect(await waitUntilFinished(fixture, processInstanceId)).toBe(
            true,
          );

          // A rebuild without the second process leaves the original's
          // subscription answering, so the instance has to sit on this
          // deployment's definition.
          const instances = await historicInstances(fixture, 'mp-review');
          expect(instances.length).toBe(before + 1);
          expect(
            instances.find((instance) => instance.id === processInstanceId)
              ?.processDefinitionId,
          ).toBe(review?.id);
          runs[variant] = await visited(processInstanceId);
        }

        expect(runs['original']).toEqual([
          'Assess',
          'ReviewDone',
          'ReviewRequested',
        ]);
        expect(runs['rebuilt']).toEqual(runs['original']);
      },
      2 * DEPLOY_TIMEOUT_MS,
    );
  },
);
