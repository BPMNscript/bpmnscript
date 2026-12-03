// A step leaving through several flows whose conditions cannot hold together
// takes the one that holds, and refuses to go on when none does. The printer
// writes that as routes on the step, which the compiler turns back into the
// step's own flows. Each journey runs a hand-written original and its rebuild
// (import, print, parse and validate the printed source, compile, export) on
// the engine, starts each with every value and compares the routes taken.

import { describe, it, expect, beforeAll } from 'vitest';

import { startFixture } from '../fixtures/index.js';
import type { FixtureAdapter } from '../fixtures/index.js';
import {
  DEPLOY_TIMEOUT_MS,
  SKIP_DOCKER as SKIP,
} from '../helpers/e2e-fixture.js';
import {
  attemptStart,
  deployBoth,
  historicInstances,
  same,
  waitForTaskKeys,
} from '../helpers/engine-rest.js';
import { flow } from '../helpers/bpmn-doc.js';
import { modelerDoc } from '../helpers/modeler-rebuild.js';
import { rebuildThroughDsl } from '../helpers/pipeline.js';

// A step with two conditioned flows, and a default when `withDefault`.
const model = (key: string, withDefault: boolean): string =>
  modelerDoc(
    `    <bpmn:startEvent id="Start" />
    <bpmn:serviceTask id="Check" operaton:expression="\${true}"${
      withDefault ? ' default="Flow_Check_Other"' : ''
    } />
    <bpmn:userTask id="Small" />
    <bpmn:userTask id="Large" />
    <bpmn:userTask id="Other" />
    <bpmn:endEvent id="End" />
${flow('Start', 'Check')}
${flow('Check', 'Small', '${kind == "a"}')}
${flow('Check', 'Large', '${kind == "b"}')}
${withDefault ? flow('Check', 'Other') : ''}
${flow('Small', 'End')}
${flow('Large', 'End')}
${flow('Other', 'End')}`,
    '',
    key,
  );

// A step with no flow to take fails in `performOutgoingBehavior`, and so does
// the rebuilt step.
const NO_FLOW_FROM_STEP = 'ENGINE-02006';

describe.skipIf(SKIP)(
  'E2E: a step with disjoint conditioned flows routes as it does after the round trip',
  () => {
    let fixture: FixtureAdapter;

    beforeAll(() => {
      fixture = startFixture();
    }, DEPLOY_TIMEOUT_MS);

    // Starts the key with `kind` and reports where the run went: the open
    // user tasks, or the engine's refusal, which must carry `refusal`.
    async function observe(
      key: string,
      kind: string,
      refusal: string,
    ): Promise<{ tasks: string[]; refused: boolean; left: number }> {
      const before = (await historicInstances(fixture, key)).length;
      const started = await attemptStart(fixture, key, { kind });
      const left = (await historicInstances(fixture, key)).length - before;
      if (started.status !== 200) {
        expect(started.body).toContain(refusal);
        return { tasks: [], refused: true, left };
      }
      const { id } = JSON.parse(started.body) as { id: string };
      return {
        tasks: await waitForTaskKeys(fixture, id, (keys) => keys.length > 0),
        refused: false,
        left,
      };
    }

    it.each([
      {
        title: 'without a default, a value that matches nothing stops the run',
        key: 'disjoint-fails',
        withDefault: false,
        tail: /\) then \{\n {4}if \(kind == "a"\) \{\n {6}user Small\n {4}\}\n {4}if \(kind == "b"\) \{\n {6}user Large\n {4}\}\n {2}\}\n/,
        expected: {
          a: { tasks: ['Small'], refused: false, left: 1 },
          b: { tasks: ['Large'], refused: false, left: 1 },
          c: { tasks: [], refused: true, left: 0 },
        },
      },
      {
        title: 'with a default, a value that matches nothing takes the default',
        key: 'disjoint-default',
        withDefault: true,
        tail: /\n {4}else \{\n {6}user Other\n {4}\}\n {2}\}\n/,
        expected: {
          a: { tasks: ['Small'], refused: false, left: 1 },
          b: { tasks: ['Large'], refused: false, left: 1 },
          c: { tasks: ['Other'], refused: false, left: 1 },
        },
      },
    ])(
      '$title',
      async ({ key, withDefault, tail, expected }) => {
        const original = model(key, withDefault);
        expect((await rebuildThroughDsl(original)).dsl).toMatch(tail);
        const outcomes = await deployBoth(fixture, key, original, async () => ({
          a: await observe(key, 'a', NO_FLOW_FROM_STEP),
          b: await observe(key, 'b', NO_FLOW_FROM_STEP),
          c: await observe(key, 'c', NO_FLOW_FROM_STEP),
        }));
        expect(outcomes).toEqual(same(expected));
      },
      DEPLOY_TIMEOUT_MS,
    );
  },
);
