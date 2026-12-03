// Operaton reads a process's history time to live as an absent attribute, a
// gateway's name onto its history entries, and a gateway's execution listeners
// like any activity's. Each journey deploys a hand-written original and its
// rebuild (import, print, parse and validate the printed source, compile,
// export) and compares what the engine did.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';

import { startFixture } from '../fixtures/index.js';
import type { FixtureAdapter } from '../fixtures/index.js';
import { startEngine } from '../fixtures/engine.js';
import {
  DEPLOY_TIMEOUT_MS,
  SKIP_DOCKER as SKIP,
} from '../helpers/e2e-fixture.js';
import {
  definitionByKey,
  deployBoth,
  deployFiles,
  engineAt,
  gatewayActivities,
  runToEnd,
  variablesAfterRun,
} from '../helpers/engine-rest.js';
import { bpmnDoc, flow } from '../helpers/bpmn-doc.js';
import { modelerDoc } from '../helpers/modeler-rebuild.js';
import { rebuildThroughDsl } from '../helpers/pipeline.js';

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

// `PLAIN` without a history time to live, the process the journeys are about,
// or with `ttl`.
const plain = (key: string, ttl?: string): string =>
  bpmnDoc(PLAIN, '', key).replace(
    ' operaton:historyTimeToLive="P30D"',
    ttl === undefined ? '' : ` operaton:historyTimeToLive="${ttl}"`,
  );

// Named exclusive split and join, then a named parallel fork and join.
const NAMED_GATEWAYS = modelerDoc(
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
  '',
  'named-gateways',
);

// A start listener on the exclusive split and an end listener on the parallel
// join, each recording that it ran.
const LISTENED_GATEWAYS = modelerDoc(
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
  '',
  'listened-gateways',
);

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

    it(
      'a process without a history time to live stays without one after the round trip',
      async () => {
        const absent = plain('ttl-absent');
        const control = plain('ttl-control', 'P5D');
        const read = (key: string) => definitionByKey(relaxed, key);
        const ttls = async (key: string, xml: string) => {
          const outcomes = await deployBoth(relaxed, key, xml, async () => ({
            historyTimeToLive: (await read(key)).historyTimeToLive,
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
        const xml = plain('ttl-refused');
        const rebuilt = await rebuildThroughDsl(xml);
        expect(rebuilt.dsl).toContain('historyTimeToLive: none');
        const sources = { original: xml, rebuilt: rebuilt.xml };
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
        const outcomes = await deployBoth(
          shared,
          'named-gateways',
          NAMED_GATEWAYS,
          async () =>
            gatewayActivities(
              shared,
              await runToEnd(shared, 'named-gateways', { amount: 150 }),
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
        const outcomes = await deployBoth(
          shared,
          'listened-gateways',
          LISTENED_GATEWAYS,
          () => variablesAfterRun(shared, 'listened-gateways', { amount: 150 }),
        );
        const expected = { amount: 150, splitStarted: 150, joinEnded: true };
        expect(outcomes).toEqual({ original: expected, rebuilt: expected });
      },
      DEPLOY_TIMEOUT_MS,
    );
  },
);
