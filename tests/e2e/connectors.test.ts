// A connector replaces the step's behaviour at parse time, so what it does can
// only be read from a real engine: that the Connect plug-in is registered,
// that an HTTP connector is on the classpath, and where the response lands.

import { describe, it, expect } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { startFixture } from '../fixtures/index.js';
import {
  DEPLOY_TIMEOUT_MS,
  SKIP_DOCKER as SKIP,
} from '../helpers/e2e-fixture.js';
import {
  historicVariables,
  waitUntilFinished,
} from '../helpers/engine-rest.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const VERSION_KEY = 'connector-engine-version';

// The engine's own REST API, reached from inside its container.
const VERSION_URL = 'http://localhost:8080/engine-rest/version';

const VERSION_CALL = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
    xmlns:operaton="http://operaton.org/schema/1.0/bpmn"
    targetNamespace="http://example.com/bpmn">
  <bpmn:process id="${VERSION_KEY}" isExecutable="true" operaton:historyTimeToLive="P1D">
    <bpmn:startEvent id="Start_1" />
    <bpmn:serviceTask id="ReadVersion">
      <bpmn:extensionElements>
        <operaton:connector>
          <operaton:connectorId>http-connector</operaton:connectorId>
          <operaton:inputOutput>
            <operaton:inputParameter name="url">${VERSION_URL}</operaton:inputParameter>
            <operaton:inputParameter name="method">GET</operaton:inputParameter>
            <operaton:outputParameter name="status">\${statusCode}</operaton:outputParameter>
          </operaton:inputOutput>
        </operaton:connector>
      </bpmn:extensionElements>
    </bpmn:serviceTask>
    <bpmn:endEvent id="End_1" />
    <bpmn:sequenceFlow id="f1" sourceRef="Start_1" targetRef="ReadVersion" />
    <bpmn:sequenceFlow id="f2" sourceRef="ReadVersion" targetRef="End_1" />
  </bpmn:process>
</bpmn:definitions>
`;

describe.skipIf(SKIP)('E2E: connectors', () => {
  it(
    "a connector written in BPMN calls the engine's own REST API and its response lands in the process",
    async () => {
      const xmlPath = resolve(__dirname, `../../out/${VERSION_KEY}.bpmn`);
      mkdirSync(dirname(xmlPath), { recursive: true });
      writeFileSync(xmlPath, VERSION_CALL);

      const fixture = startFixture();
      await fixture.deploy(xmlPath, `${VERSION_KEY}-test`);
      const { processInstanceId } = await fixture.startProcess(VERSION_KEY);

      expect(await waitUntilFinished(fixture, processInstanceId)).toBe(true);
      const variables = await historicVariables(fixture, processInstanceId);
      expect(variables.map((v) => [v.name, v.value])).toEqual([
        ['status', 200],
      ]);
    },
    DEPLOY_TIMEOUT_MS,
  );
});
