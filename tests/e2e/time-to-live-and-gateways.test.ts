// Operaton reads a process's history time to live as an absent attribute, a
// gateway's name onto its history entries, and a gateway's execution listeners
// like any activity's. Each journey deploys a hand-written original and its
// rebuild (import, print, parse and validate the printed source, compile,
// export) and compares what the engine did.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';

import { astToIr, irToXml, xmlToIr } from '@bpmn-script/transform';

import { startFixture } from '../fixtures/index.js';
import type { FixtureAdapter } from '../fixtures/index.js';
import { startEngine } from '../fixtures/engine.js';
import {
  DEPLOY_TIMEOUT_MS,
  SKIP_DOCKER as SKIP,
} from '../helpers/e2e-fixture.js';
import {
  definitionByKey,
  deployFiles,
  engineAt,
  gatewayActivities,
  historicVariables,
  waitUntilFinished,
} from '../helpers/engine-rest.js';
import { parseToAst, printDsl, validationErrors } from '../helpers/pipeline.js';

const definitions = (body: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:operaton="http://operaton.org/schema/1.0/bpmn"
                  targetNamespace="http://example.com/time-to-live-and-gateways">
${body}
</bpmn:definitions>
`;

// `historyTimeToLive` is left out when `ttl` is undefined, which is the
// process the journeys are about.
const processXml = (key: string, elements: string, ttl?: string): string =>
  `  <bpmn:process id="${key}" isExecutable="true"${ttl === undefined ? '' : ` operaton:historyTimeToLive="${ttl}"`}>
${elements}
  </bpmn:process>`;

const flow = (from: string, to: string, condition?: string): string =>
  condition === undefined
    ? `    <bpmn:sequenceFlow id="Flow_${from}_${to}" sourceRef="${from}" targetRef="${to}" />`
    : `    <bpmn:sequenceFlow id="Flow_${from}_${to}" sourceRef="${from}" targetRef="${to}">
      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">${condition}</bpmn:conditionExpression>
    </bpmn:sequenceFlow>`;

const listener = (event: string, expression: string): string =>
  `      <bpmn:extensionElements>
        <operaton:executionListener event="${event}" expression="${expression}" />
      </bpmn:extensionElements>`;

const task = (id: string, name: string): string =>
  `    <bpmn:scriptTask id="${id}" name="${name}" scriptFormat="groovy"><bpmn:script>1</bpmn:script></bpmn:scriptTask>`;

const PLAIN = `    <bpmn:startEvent id="Start" />
    <bpmn:serviceTask id="Work" operaton:expression="\${true}" />
    <bpmn:endEvent id="End" />
${flow('Start', 'Work')}
${flow('Work', 'End')}`;

// Named exclusive split and join, then a named parallel fork and join.
const NAMED_GATEWAYS = definitions(
  processXml(
    'named-gateways',
    `    <bpmn:startEvent id="Start" />
    <bpmn:exclusiveGateway id="Split" name="Large amount?" default="Flow_Split_Small" />
    ${task('Large', 'Review')}
    ${task('Small', 'Approve')}
    <bpmn:exclusiveGateway id="Merge" name="Merged" />
    <bpmn:parallelGateway id="Fork" name="Fan out" />
    ${task('Left', 'Left work')}
    ${task('Right', 'Right work')}
    <bpmn:parallelGateway id="Join" name="Fan in" />
    <bpmn:endEvent id="End" />
${flow('Start', 'Split')}
${flow('Split', 'Large', '${amount &gt; 100}')}
${flow('Split', 'Small')}
${flow('Large', 'Merge')}
${flow('Small', 'Merge')}
${flow('Merge', 'Fork')}
${flow('Fork', 'Left')}
${flow('Fork', 'Right')}
${flow('Left', 'Join')}
${flow('Right', 'Join')}
${flow('Join', 'End')}`,
    'P1D',
  ),
);

// A start listener on the exclusive split and an end listener on the parallel
// join, each recording that it ran.
const LISTENED_GATEWAYS = definitions(
  processXml(
    'listened-gateways',
    `    <bpmn:startEvent id="Start" />
    <bpmn:exclusiveGateway id="Split" default="Flow_Split_Small">
${listener('start', "${execution.setVariable('splitStarted', amount)}")}
    </bpmn:exclusiveGateway>
    ${task('Large', 'Review')}
    ${task('Small', 'Approve')}
    <bpmn:exclusiveGateway id="Merge" />
    <bpmn:parallelGateway id="Fork" />
    ${task('Left', 'Left work')}
    ${task('Right', 'Right work')}
    <bpmn:parallelGateway id="Join">
${listener('end', "${execution.setVariable('joinEnded', true)}")}
    </bpmn:parallelGateway>
    <bpmn:endEvent id="End" />
${flow('Start', 'Split')}
${flow('Split', 'Large', '${amount &gt; 100}')}
${flow('Split', 'Small')}
${flow('Large', 'Merge')}
${flow('Small', 'Merge')}
${flow('Merge', 'Fork')}
${flow('Fork', 'Left')}
${flow('Fork', 'Right')}
${flow('Left', 'Join')}
${flow('Right', 'Join')}
${flow('Join', 'End')}`,
    'P1D',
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

// A script holding `historyTimeToLive: none` draws the validator's
// no-history-time-to-live warning, so `rebuild` asserts on errors only.
const variantsOf = async (
  xml: string,
): Promise<{
  dsl: string;
  sources: Record<'original' | 'rebuilt', string>;
}> => {
  const rebuilt = await rebuild(xml);
  return {
    dsl: rebuilt.dsl,
    sources: { original: xml, rebuilt: rebuilt.xml },
  };
};

describe.skipIf(SKIP)(
  'E2E: history time to live and gateway names and listeners behave the same after the round trip',
  () => {
    let shared: FixtureAdapter;
    let relaxed: FixtureAdapter;
    let stopRelaxed: (() => Promise<void>) | undefined;

    beforeAll(async () => {
      shared = startFixture();
      // The shared engine enforces a time to live; this one does not.
      const engine = await startEngine({
        SPRING_APPLICATION_JSON: JSON.stringify({
          'operaton.bpm.generic-properties.properties': {
            enforceHistoryTimeToLive: false,
          },
        }),
      });
      relaxed = engineAt(engine.restUrl);
      stopRelaxed = engine.stop;
    }, 180_000);

    afterAll(async () => {
      await stopRelaxed?.();
    });

    // Deploys the hand-written XML and its rebuild, each under its own key so
    // they coexist, and runs the journey against each.
    async function both<T>(
      fixture: FixtureAdapter,
      key: string,
      xml: string,
      run: (deployedKey: string) => Promise<T>,
    ): Promise<Record<'original' | 'rebuilt', T>> {
      const { sources } = await variantsOf(xml);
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

    async function runToEnd(
      fixture: FixtureAdapter,
      key: string,
      variables: Record<string, unknown>,
    ): Promise<string> {
      const { processInstanceId } = await fixture.startProcess(key, variables);
      expect(await waitUntilFinished(fixture, processInstanceId)).toBe(true);
      return processInstanceId;
    }

    it(
      'a process without a history time to live stays without one after the round trip',
      async () => {
        const absent = definitions(processXml('ttl-absent', PLAIN));
        const control = definitions(processXml('ttl-control', PLAIN, 'P5D'));
        const read = (key: string) => definitionByKey(relaxed, key);
        const ttls = async (key: string, xml: string) => {
          const outcomes = await both(relaxed, key, xml, async (deployed) => ({
            historyTimeToLive: (await read(deployed)).historyTimeToLive,
          }));
          return [
            outcomes.original.historyTimeToLive,
            outcomes.rebuilt.historyTimeToLive,
          ];
        };
        expect(await ttls('ttl-absent', absent)).toEqual([null, null]);
        expect(await ttls('ttl-control', control)).toEqual([5, 5]);
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'on an engine that enforces a time to live, the original and the rebuild without one are refused alike',
      async () => {
        const xml = definitions(processXml('ttl-refused', PLAIN));
        const { dsl, sources } = await variantsOf(xml);
        expect(dsl).toContain('historyTimeToLive: none');
        const refusals = await Promise.all(
          (['original', 'rebuilt'] as const).map((variant) =>
            deployFiles(shared, `ttl-refused-${variant}`, {
              [`ttl-refused-${variant}.bpmn`]: sources[variant],
            }).then(
              () => 'deployed',
              (error: Error) => /ENGINE-12018/.test(error.message),
            ),
          ),
        );
        expect(refusals).toEqual([true, true]);
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'gateway names reach the history after the round trip',
      async () => {
        const outcomes = await both(
          shared,
          'named-gateways',
          NAMED_GATEWAYS,
          async (key) =>
            gatewayActivities(
              shared,
              await runToEnd(shared, key, { amount: 150 }),
            ),
        );
        const expected = [
          'exclusiveGateway:Large amount?',
          'exclusiveGateway:Merged',
          // Each arriving token is an instance of the join.
          'parallelGateway:Fan in',
          'parallelGateway:Fan in',
          'parallelGateway:Fan out',
        ];
        expect(outcomes).toEqual({ original: expected, rebuilt: expected });
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'gateway listeners run after the round trip',
      async () => {
        const outcomes = await both(
          shared,
          'listened-gateways',
          LISTENED_GATEWAYS,
          async (key) => {
            const id = await runToEnd(shared, key, { amount: 150 });
            return Object.fromEntries(
              (await historicVariables(shared, id)).map((v) => [
                v.name,
                v.value,
              ]),
            );
          },
        );
        const expected = { amount: 150, splitStarted: 150, joinEnded: true };
        expect(outcomes).toEqual({ original: expected, rebuilt: expected });
      },
      DEPLOY_TIMEOUT_MS,
    );
  },
);
