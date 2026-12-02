// Each journey deploys a hand-written process and its rebuild to the engine
// and compares what the two do. The rebuild goes through the whole pipeline:
// import, print, parse and validate the printed source, compile, export.
// Original and rebuild share a process key and run one after the other; a
// start takes the latest version.

import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { astToIr, irToXml, xmlToIr } from '@bpmn-script/transform';

import type { FixtureAdapter } from '../fixtures/index.js';
import { startFixture } from '../fixtures/index.js';
import {
  DEPLOY_TIMEOUT_MS,
  SKIP_DOCKER as SKIP,
} from '../helpers/e2e-fixture.js';
import {
  completeExternalTask,
  correlateMessage,
  eventSubscriptions,
  fetchAndLock,
  historicVariables,
  jobDefinitionsFor,
  jobsOfInstance,
  setJobDefinitionSuspended,
  latestDefinitionId,
  startFormOf,
  startWithBusinessKey,
  submitStartForm,
  waitFor,
  waitUntilFinished,
} from '../helpers/engine-rest.js';
import { parseToAst, printDsl, validationErrors } from '../helpers/pipeline.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = resolve(__dirname, '../../out/process-settings');

const NAMESPACES = `xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:operaton="http://operaton.org/schema/1.0/bpmn"
                  targetNamespace="http://example.com/process-settings"`;

function definitions(process: string, extra = ''): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions ${NAMESPACES}>
${extra}${process}
</bpmn:definitions>
`;
}

async function rebuild(xml: string): Promise<string> {
  const { ir } = await xmlToIr(xml);
  const dsl = printDsl(ir);
  expect(await validationErrors(dsl)).toEqual([]);
  return irToXml(astToIr(await parseToAst(dsl)));
}

function uniqueKey(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

describe.skipIf(SKIP)(
  'E2E: process-level settings behave the same after the round trip',
  () => {
    let fixture: FixtureAdapter;

    beforeAll(() => {
      fixture = startFixture();
      mkdirSync(OUT_DIR, { recursive: true });
    });

    async function deploy(xml: string, name: string): Promise<void> {
      const xmlPath = resolve(OUT_DIR, `${name}.bpmn`);
      writeFileSync(xmlPath, xml);
      const { deploymentId } = await fixture.deploy(xmlPath, name);
      expect(deploymentId).toBeTruthy();
    }

    // Runs `observe` against the original, then against the rebuild, each
    // freshly deployed. Returns both observations and the rebuilt XML.
    async function observeBoth<T>(
      key: string,
      xml: string,
      observe: (variant: 'original' | 'rebuilt') => Promise<T>,
    ): Promise<{ original: T; rebuilt: T; rebuiltXml: string }> {
      const rebuiltXml = await rebuild(xml);
      await deploy(xml, `${key}-original`);
      const original = await observe('original');
      await deploy(rebuiltXml, `${key}-rebuilt`);
      const rebuilt = await observe('rebuilt');
      return { original, rebuilt, rebuiltXml };
    }

    async function variablesOf(
      processInstanceId: string,
    ): Promise<Record<string, unknown>> {
      const variables = await historicVariables(fixture, processInstanceId);
      return Object.fromEntries(variables.map((v) => [v.name, v.value]));
    }

    async function typesOf(
      processInstanceId: string,
    ): Promise<Record<string, [string, unknown]>> {
      const variables = await historicVariables(fixture, processInstanceId);
      return Object.fromEntries(
        variables.map((v) => [v.name, [v.type, v.value]]),
      );
    }

    it(
      'process listeners run on start and end in the original and the rebuild',
      async () => {
        const key = uniqueKey('settings-listeners');
        const xml =
          definitions(`  <bpmn:process id="${key}" isExecutable="true" operaton:historyTimeToLive="P1D">
    <bpmn:extensionElements>
      <operaton:executionListener event="start" expression="\${execution.setVariable('began', 'yes')}" />
      <operaton:executionListener event="end" expression="\${execution.setVariable('finished', 'yes')}" />
    </bpmn:extensionElements>
    <bpmn:startEvent id="Opened" />
    <bpmn:endEvent id="Closed" />
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Opened" targetRef="Closed" />
  </bpmn:process>`);

        const { original, rebuilt } = await observeBoth(key, xml, async () => {
          const { processInstanceId } = await fixture.startProcess(key);
          expect(await waitUntilFinished(fixture, processInstanceId)).toBe(
            true,
          );
          return waitFor(
            () => variablesOf(processInstanceId),
            (variables) => 'finished' in variables,
          );
        });

        expect(original).toEqual({ began: 'yes', finished: 'yes' });
        expect(rebuilt).toEqual(original);
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'a start form key and a start form reference reach the engine unchanged',
      async () => {
        const keyed = uniqueKey('settings-form-key');
        const referenced = uniqueKey('settings-form-ref');
        const startOf = (key: string, attributes: string): string =>
          definitions(`  <bpmn:process id="${key}" isExecutable="true" operaton:historyTimeToLive="P1D">
    <bpmn:startEvent id="Opened" ${attributes} />
    <bpmn:endEvent id="Closed" />
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Opened" targetRef="Closed" />
  </bpmn:process>`);

        const cases = [
          [
            keyed,
            startOf(keyed, 'operaton:formKey="embedded:app:forms/start.html"'),
          ],
          [
            referenced,
            startOf(
              referenced,
              'operaton:formRef="orderForm" operaton:formRefBinding="version" operaton:formRefVersion="3"',
            ),
          ],
        ] as const;

        const forms: Record<string, unknown> = {};
        for (const [key, xml] of cases) {
          const { original, rebuilt } = await observeBoth(key, xml, async () =>
            startFormOf(fixture, await latestDefinitionId(fixture, key)),
          );
          expect(rebuilt).toEqual(original);
          forms[key] = original;
        }

        expect(forms[keyed]).toMatchObject({
          key: 'embedded:app:forms/start.html',
        });
        expect(forms[referenced]).toMatchObject({
          operatonFormRef: { key: 'orderForm', binding: 'version', version: 3 },
        });
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      "the business key field is left out of the form service's field handling on submit",
      async () => {
        const key = uniqueKey('settings-business-key');
        const xml =
          definitions(`  <bpmn:process id="${key}" isExecutable="true" operaton:historyTimeToLive="P1D">
    <bpmn:startEvent id="Opened">
      <bpmn:extensionElements>
        <operaton:formData businessKey="orderNo">
          <operaton:formField id="orderNo" label="Order number" type="long" />
          <operaton:formField id="quantity" label="Quantity" type="long" />
        </operaton:formData>
      </bpmn:extensionElements>
    </bpmn:startEvent>
    <bpmn:userTask id="Review" />
    <bpmn:endEvent id="Closed" />
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Opened" targetRef="Review" />
    <bpmn:sequenceFlow id="Flow_2" sourceRef="Review" targetRef="Closed" />
  </bpmn:process>`);

        const { original, rebuilt, rebuiltXml } = await observeBoth(
          key,
          xml,
          async () => {
            const processInstanceId = await submitStartForm(
              fixture,
              await latestDefinitionId(fixture, key),
              { orderNo: '100', quantity: '5' },
            );
            return typesOf(processInstanceId);
          },
        );

        expect(rebuiltXml).toContain('businessKey="orderNo"');
        // The form service converts every field it handles to the field's
        // type and skips the business key field, so that one keeps the string
        // that was submitted.
        expect(original).toEqual({
          orderNo: ['String', '100'],
          quantity: ['Long', 5],
        });
        expect(rebuilt).toEqual(original);
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'process priorities price jobs and external tasks without a priority of their own',
      async () => {
        const key = uniqueKey('settings-priorities');
        const topic = `${key}-topic`;
        const xml =
          definitions(`  <bpmn:process id="${key}" isExecutable="true" operaton:historyTimeToLive="P1D" operaton:jobPriority="7" operaton:taskPriority="3">
    <bpmn:startEvent id="Opened" />
    <bpmn:serviceTask id="Ship" operaton:type="external" operaton:topic="${topic}" operaton:asyncBefore="true" />
    <bpmn:endEvent id="Closed" />
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Opened" targetRef="Ship" />
    <bpmn:sequenceFlow id="Flow_2" sourceRef="Ship" targetRef="Closed" />
  </bpmn:process>`);

        const { original, rebuilt } = await observeBoth(key, xml, async () => {
          // A suspended definition holds the job still, so its priority can
          // be read before the executor runs it.
          const definitions = await jobDefinitionsFor(fixture, key, 'Ship');
          for (const definition of definitions) {
            await setJobDefinitionSuspended(fixture, definition.id, true);
          }
          const businessKey = randomUUID();
          const processInstanceId = await startWithBusinessKey(
            fixture,
            key,
            businessKey,
          );
          const jobs = await waitFor(
            () => jobsOfInstance(fixture, processInstanceId),
            (list) => list.length > 0,
          );
          for (const definition of definitions) {
            await setJobDefinitionSuspended(fixture, definition.id, false);
          }
          const task = await fetchAndLock(fixture, topic, businessKey);
          await completeExternalTask(fixture, task.id);
          expect(await waitUntilFinished(fixture, processInstanceId)).toBe(
            true,
          );
          return {
            jobPriorities: jobs.map((job) => job.priority),
            externalTaskPriority: task.priority,
          };
        });

        expect(original).toEqual({
          jobPriorities: [7],
          externalTaskPriority: 3,
        });
        expect(rebuilt).toEqual(original);
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'event mappings write the same variables on an emit and an await',
      async () => {
        const key = uniqueKey('settings-event-mappings');
        const message = `${key}-go`;
        const xml = definitions(
          `  <bpmn:process id="${key}" isExecutable="true" operaton:historyTimeToLive="P1D">
    <bpmn:startEvent id="Opened" />
    <bpmn:intermediateThrowEvent id="Announce">
      <bpmn:extensionElements>
        <operaton:inputOutput>
          <operaton:inputParameter name="held">announced</operaton:inputParameter>
          <operaton:outputParameter name="sent">\${held}</operaton:outputParameter>
        </operaton:inputOutput>
      </bpmn:extensionElements>
      <bpmn:signalEventDefinition signalRef="Signal_${key}" />
    </bpmn:intermediateThrowEvent>
    <bpmn:intermediateCatchEvent id="Wait">
      <bpmn:extensionElements>
        <operaton:inputOutput>
          <operaton:outputParameter name="got">received</operaton:outputParameter>
        </operaton:inputOutput>
      </bpmn:extensionElements>
      <bpmn:messageEventDefinition messageRef="Message_${key}" />
    </bpmn:intermediateCatchEvent>
    <bpmn:endEvent id="Closed" />
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Opened" targetRef="Announce" />
    <bpmn:sequenceFlow id="Flow_2" sourceRef="Announce" targetRef="Wait" />
    <bpmn:sequenceFlow id="Flow_3" sourceRef="Wait" targetRef="Closed" />
  </bpmn:process>`,
          `  <bpmn:signal id="Signal_${key}" name="${key}-announce" />
  <bpmn:message id="Message_${key}" name="${message}" />
`,
        );

        const { original, rebuilt } = await observeBoth(key, xml, async () => {
          const { processInstanceId } = await fixture.startProcess(key);
          await waitFor(
            () => eventSubscriptions(fixture, processInstanceId),
            (subscriptions) => subscriptions.length > 0,
          );
          await correlateMessage(fixture, message, processInstanceId);
          expect(await waitUntilFinished(fixture, processInstanceId)).toBe(
            true,
          );
          return variablesOf(processInstanceId);
        });

        // History keeps the throw's own input variable beside the two outputs.
        expect(original).toEqual({
          held: 'announced',
          sent: 'announced',
          got: 'received',
        });
        expect(rebuilt).toEqual(original);
      },
      DEPLOY_TIMEOUT_MS,
    );
  },
);
