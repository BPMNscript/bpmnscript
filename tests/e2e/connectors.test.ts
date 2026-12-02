// A connector replaces the step's behaviour at parse time, so what it does can
// only be read from a real engine: that the Connect plug-in is registered,
// that an HTTP connector is on the classpath, where the response lands, and
// that a rebuilt process does what its original does. The rebuild goes through
// the whole pipeline: import, print, parse and validate the printed source,
// compile, export.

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
  historicVariables,
  waitUntilFinished,
} from '../helpers/engine-rest.js';
import { parseToAst, printDsl, validationErrors } from '../helpers/pipeline.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = resolve(__dirname, '../../out/connectors');

const VERSION_KEY = 'connector-engine-version';

// The engine's own REST API, reached from inside its container.
const ENGINE_REST = 'http://localhost:8080/engine-rest';
const VERSION_URL = `${ENGINE_REST}/version`;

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

const NAMESPACES = `xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
    xmlns:operaton="http://operaton.org/schema/1.0/bpmn"
    targetNamespace="http://example.com/bpmn"`;

const connectorIds = (xml: string): string[] =>
  Array.from(
    xml.matchAll(/<operaton:connectorId>([^<]*)<\/operaton:connectorId>/g),
    (m) => m[1]!,
  );

const MAPPED_KEY = 'connector-mapped';

// Three steps with a connector each. The service task reads its own input
// into the request and maps the response into variables its own output reads
// back; the send and business rule tasks keep a bare response line each.
const MAPPED_CALLS = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions ${NAMESPACES}>
  <bpmn:process id="${MAPPED_KEY}" isExecutable="true" operaton:historyTimeToLive="P1D">
    <bpmn:startEvent id="Start_1" />
    <bpmn:serviceTask id="ReadVersion">
      <bpmn:extensionElements>
        <operaton:connector>
          <operaton:connectorId>http-connector</operaton:connectorId>
          <operaton:inputOutput>
            <operaton:inputParameter name="url">\${base}/version</operaton:inputParameter>
            <operaton:inputParameter name="method">GET</operaton:inputParameter>
            <operaton:inputParameter name="headers">
              <operaton:map>
                <operaton:entry key="Accept">application/json</operaton:entry>
              </operaton:map>
            </operaton:inputParameter>
            <operaton:outputParameter name="status">\${statusCode}</operaton:outputParameter>
            <operaton:outputParameter name="hasVersion">
              <operaton:script scriptFormat="groovy">response.contains('"version"')</operaton:script>
            </operaton:outputParameter>
          </operaton:inputOutput>
        </operaton:connector>
        <operaton:inputOutput>
          <operaton:inputParameter name="base">${ENGINE_REST}</operaton:inputParameter>
          <operaton:outputParameter name="reachable">\${status == 200}</operaton:outputParameter>
        </operaton:inputOutput>
      </bpmn:extensionElements>
    </bpmn:serviceTask>
    <bpmn:sendTask id="Notify">
      <bpmn:extensionElements>
        <operaton:connector>
          <operaton:connectorId>http-connector</operaton:connectorId>
          <operaton:inputOutput>
            <operaton:inputParameter name="url">${ENGINE_REST}/version</operaton:inputParameter>
            <operaton:inputParameter name="method">GET</operaton:inputParameter>
            <operaton:outputParameter name="notifyStatus">\${statusCode}</operaton:outputParameter>
          </operaton:inputOutput>
        </operaton:connector>
      </bpmn:extensionElements>
    </bpmn:sendTask>
    <bpmn:businessRuleTask id="Decide">
      <bpmn:extensionElements>
        <operaton:connector>
          <operaton:connectorId>http-connector</operaton:connectorId>
          <operaton:inputOutput>
            <operaton:inputParameter name="url">${ENGINE_REST}/version</operaton:inputParameter>
            <operaton:inputParameter name="method">GET</operaton:inputParameter>
            <operaton:outputParameter name="decideStatus">\${statusCode}</operaton:outputParameter>
          </operaton:inputOutput>
        </operaton:connector>
      </bpmn:extensionElements>
    </bpmn:businessRuleTask>
    <bpmn:endEvent id="End_1" />
    <bpmn:sequenceFlow id="f1" sourceRef="Start_1" targetRef="ReadVersion" />
    <bpmn:sequenceFlow id="f2" sourceRef="ReadVersion" targetRef="Notify" />
    <bpmn:sequenceFlow id="f3" sourceRef="Notify" targetRef="Decide" />
    <bpmn:sequenceFlow id="f4" sourceRef="Decide" targetRef="End_1" />
  </bpmn:process>
</bpmn:definitions>
`;

const SHADOWED_KEY = 'connector-shadowed';

// The class is not on the engine's classpath. It never loads because the
// plug-in builds the connector's behaviour over it.
const SHADOWED_CLASS = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions ${NAMESPACES}>
  <bpmn:process id="${SHADOWED_KEY}" isExecutable="true" operaton:historyTimeToLive="P1D">
    <bpmn:startEvent id="Start_1" />
    <bpmn:serviceTask id="ReadVersion" operaton:class="com.example.DoesNotExist">
      <bpmn:extensionElements>
        <operaton:connector>
          <operaton:connectorId>http-connector</operaton:connectorId>
          <operaton:inputOutput>
            <operaton:inputParameter name="url">${ENGINE_REST}/version</operaton:inputParameter>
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

const AUTHORED_KEY = 'connector-authored';

const AUTHORED_DSL = `process ${AUTHORED_KEY} {
  start Started
  service ReadVersion(connector: "http-connector") {
    request url = "${ENGINE_REST}/version"
    request method = "GET"
    response status = "\${statusCode}"
  }
  end Finished
}
`;

describe.skipIf(SKIP)('E2E: connectors', () => {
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

  // A process key runs its latest deployed version, so each deployment runs
  // to its end before the next one deploys.
  async function variablesOfRun(
    key: string,
    xml: string,
    name: string,
  ): Promise<[string, unknown][]> {
    await deploy(xml, name);
    const { processInstanceId } = await fixture.startProcess(key);
    expect(await waitUntilFinished(fixture, processInstanceId)).toBe(true);
    const variables = await historicVariables(fixture, processInstanceId);
    return variables
      .map((v): [string, unknown] => [v.name, v.value])
      .sort(([a], [b]) => a.localeCompare(b));
  }

  async function rebuild(xml: string): Promise<string> {
    const {
      processes: [ir],
    } = await xmlToIr(xml);
    const dsl = printDsl(ir);
    expect(await validationErrors(dsl)).toEqual([]);
    return irToXml(astToIr(await parseToAst(dsl)));
  }

  it(
    "a connector written in BPMN calls the engine's own REST API and its response lands in the process",
    async () => {
      const key = `${VERSION_KEY}-${randomUUID().slice(0, 8)}`;
      const variables = await variablesOfRun(
        key,
        VERSION_CALL.replace(VERSION_KEY, key),
        key,
      );
      expect(variables).toEqual([['status', 200]]);
    },
    DEPLOY_TIMEOUT_MS,
  );

  it(
    'an HTTP connector maps the response the same way after the round trip',
    async () => {
      const rebuilt = await rebuild(MAPPED_CALLS);
      expect(connectorIds(rebuilt)).toEqual(connectorIds(MAPPED_CALLS));

      const expected: [string, unknown][] = [
        ['base', ENGINE_REST],
        ['decideStatus', 200],
        ['hasVersion', true],
        ['notifyStatus', 200],
        ['reachable', true],
        ['status', 200],
      ];
      const original = await variablesOfRun(
        MAPPED_KEY,
        MAPPED_CALLS,
        `${MAPPED_KEY}-original`,
      );
      expect(original).toEqual(expected);
      expect(
        await variablesOfRun(MAPPED_KEY, rebuilt, `${MAPPED_KEY}-rebuilt`),
      ).toEqual(original);
    },
    DEPLOY_TIMEOUT_MS * 2,
  );

  it(
    'a class beside a connector never runs, in the original and the rebuild',
    async () => {
      const { warnings } = await xmlToIr(SHADOWED_CLASS);
      expect(warnings).toEqual([
        {
          elementId: 'ReadVersion',
          category: 'extensionAttribute',
          message:
            "setting 'class' on 'ReadVersion' was not imported\n" +
            "note: it has no effect alongside 'operaton:connector'",
        },
      ]);
      const rebuilt = await rebuild(SHADOWED_CLASS);
      expect(rebuilt).not.toContain('DoesNotExist');

      const original = await variablesOfRun(
        SHADOWED_KEY,
        SHADOWED_CLASS,
        `${SHADOWED_KEY}-original`,
      );
      expect(original).toEqual([['status', 200]]);
      expect(
        await variablesOfRun(SHADOWED_KEY, rebuilt, `${SHADOWED_KEY}-rebuilt`),
      ).toEqual(original);
    },
    DEPLOY_TIMEOUT_MS * 2,
  );

  it(
    'an authored connector step compiles, validates clean, deploys and completes',
    async () => {
      expect(await validationErrors(AUTHORED_DSL)).toEqual([]);
      const xml = await irToXml(astToIr(await parseToAst(AUTHORED_DSL)));
      expect(await variablesOfRun(AUTHORED_KEY, xml, AUTHORED_KEY)).toEqual([
        ['status', 200],
      ]);
    },
    DEPLOY_TIMEOUT_MS,
  );
});
