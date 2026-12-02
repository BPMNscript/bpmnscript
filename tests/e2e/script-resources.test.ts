// A script loaded from a file is read by the engine on first run, from the
// place its path names. Each journey deploys a hand-written original and its
// rebuild (import, print, parse and validate the printed source, compile,
// export), runs both, and compares what the engine computed. The path of every
// loaded script must survive the rebuild verbatim, so the engine reads the same
// file for both.

import { describe, it, expect, beforeAll } from 'vitest';

import { astToIr, irToXml, xmlToIr } from '@bpmn-script/transform';

import { startFixture } from '../fixtures/index.js';
import type { FixtureAdapter } from '../fixtures/index.js';
import {
  DEPLOY_TIMEOUT_MS,
  SKIP_DOCKER as SKIP,
} from '../helpers/e2e-fixture.js';
import {
  deployFiles,
  historicVariables,
  waitUntilFinished,
} from '../helpers/engine-rest.js';
import { parseToAst, printDsl, validationErrors } from '../helpers/pipeline.js';

const NAMESPACES = `xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:operaton="http://operaton.org/schema/1.0/bpmn"
                  targetNamespace="http://example.com/script-resources"`;

function definitions(key: string, task: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions ${NAMESPACES}>
  <bpmn:process id="${key}" isExecutable="true" operaton:historyTimeToLive="P1D">
    <bpmn:startEvent id="Start" />
${task}
    <bpmn:endEvent id="End" />
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start" targetRef="Work" />
    <bpmn:sequenceFlow id="Flow_2" sourceRef="Work" targetRef="End" />
  </bpmn:process>
</bpmn:definitions>
`;
}

const scriptTask = (resource: string): string =>
  `    <bpmn:scriptTask id="Work" scriptFormat="groovy" operaton:resultVariable="price" operaton:resource="${resource}" />`;

const DEPLOYED = definitions(
  'res-deployed',
  scriptTask('deployment://price.groovy'),
);
const DYNAMIC = definitions('res-dynamic', scriptTask('${scriptPath}'));
const MISSING = definitions(
  'res-missing',
  scriptTask('deployment://absent.groovy'),
);

// The inline body reads the input parameter, so the variable it sets shows
// what the loaded input script computed.
const CLASSPATH = definitions(
  'res-classpath',
  `    <bpmn:scriptTask id="Work" scriptFormat="groovy">
      <bpmn:extensionElements>
        <operaton:executionListener event="end">
          <operaton:script scriptFormat="groovy" resource="classpath://scripts/audit.groovy" />
        </operaton:executionListener>
        <operaton:inputOutput>
          <operaton:inputParameter name="quoted">
            <operaton:script scriptFormat="groovy" resource="classpath://scripts/quote.groovy" />
          </operaton:inputParameter>
        </operaton:inputOutput>
      </bpmn:extensionElements>
      <bpmn:script>execution.setVariable("seen", quoted)</bpmn:script>
    </bpmn:scriptTask>`,
);

async function rebuild(xml: string): Promise<string> {
  const {
    processes: [ir],
  } = await xmlToIr(xml);
  const dsl = printDsl(ir);
  expect(await validationErrors(dsl)).toEqual([]);
  return irToXml(astToIr(await parseToAst(dsl)));
}

const resourcesOf = (xml: string): string[] =>
  [...xml.matchAll(/operaton:resource="([^"]*)"|\sresource="([^"]*)"/g)].map(
    (m) => m[1] ?? m[2],
  );

describe.skipIf(SKIP)(
  'E2E: a rebuilt process loads its scripts from the same files',
  () => {
    let fixture: FixtureAdapter;

    beforeAll(() => {
      fixture = startFixture();
    }, DEPLOY_TIMEOUT_MS);

    // Deploys the process and the files in one deployment, for the original
    // and for the rebuild, and hands each variant to `run`. The rebuild must
    // carry the original's script paths verbatim: a different path, or a body
    // inlined in place of the path, would run a different script.
    async function both<T>(
      key: string,
      xml: string,
      files: Record<string, string>,
      run: (variant: string) => Promise<T>,
    ): Promise<Record<'original' | 'rebuilt', T>> {
      const rebuilt = await rebuild(xml);
      expect(resourcesOf(rebuilt).sort()).toEqual(resourcesOf(xml).sort());
      const results = {} as Record<'original' | 'rebuilt', T>;
      for (const [variant, source] of [
        ['original', xml],
        ['rebuilt', rebuilt],
      ] as const) {
        await deployFiles(fixture, `${key}-${variant}`, {
          [`${key}.bpmn`]: source,
          ...files,
        });
        results[variant] = await run(variant);
      }
      return results;
    }

    async function variablesAfterRun(
      key: string,
      variables: Record<string, unknown>,
    ): Promise<Record<string, unknown>> {
      const { processInstanceId } = await fixture.startProcess(key, variables);
      expect(await waitUntilFinished(fixture, processInstanceId)).toBe(true);
      const all = await historicVariables(fixture, processInstanceId);
      return Object.fromEntries(all.map((v) => [v.name, v.value]));
    }

    it(
      'a script loaded from the deployment computes the same result after the round trip',
      async () => {
        const outcomes = await both(
          'res-deployed',
          DEPLOYED,
          { 'price.groovy': 'units * unitPrice' },
          () => variablesAfterRun('res-deployed', { units: 4, unitPrice: 25 }),
        );
        const expected = { units: 4, unitPrice: 25, price: 100 };
        expect(outcomes).toEqual({ original: expected, rebuilt: expected });
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'listener and input scripts loaded from the classpath run after the round trip',
      async () => {
        const outcomes = await both('res-classpath', CLASSPATH, {}, () =>
          variablesAfterRun('res-classpath', { units: 4, unitPrice: 25 }),
        );
        const expected = {
          units: 4,
          unitPrice: 25,
          quoted: 115,
          seen: 115,
          audited: 'Work',
        };
        expect(outcomes).toEqual({ original: expected, rebuilt: expected });
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'a dynamic path chooses the script at run time in the original and the rebuild',
      async () => {
        const outcomes = await both(
          'res-dynamic',
          DYNAMIC,
          { 'flat.groovy': 'units * 10', 'bulk.groovy': 'units * 8' },
          async () => ({
            flat: (
              await variablesAfterRun('res-dynamic', {
                units: 5,
                scriptPath: 'deployment://flat.groovy',
              })
            ).price,
            bulk: (
              await variablesAfterRun('res-dynamic', {
                units: 5,
                scriptPath: 'deployment://bulk.groovy',
              })
            ).price,
          }),
        );
        const expected = { flat: 50, bulk: 40 };
        expect(outcomes).toEqual({ original: expected, rebuilt: expected });
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'a script task whose file was not deployed fails the same way before and after the round trip',
      async () => {
        const failures = await both('res-missing', MISSING, {}, async () => {
          const failure = await fixture.startProcess('res-missing', {}).then(
            () => '',
            (error: Error) => error.message,
          );
          return failure.replace(/:\d+:[0-9a-f-]{36}/g, ':<version>:<id>');
        });
        expect(failures.original).toMatch(/absent\.groovy/);
        expect(failures.rebuilt).toBe(failures.original);
      },
      DEPLOY_TIMEOUT_MS,
    );
  },
);
