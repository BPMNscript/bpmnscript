// A step or loop whose only route out is conditioned stops the run when the
// condition is false: the engine has no flow to take. The printer writes a
// step's route as `then { if (c) { } }`, which the compiler turns back into
// the step's own conditioned flow, and a gateway's as `if (c) { } else fail`,
// an inclusive split with one conditioned flow and no default. Each journey
// runs a hand-written original and its rebuild (import, print, parse and
// validate the printed source, compile, export) on the engine and compares
// the runs.

import { describe, it, expect, beforeAll } from 'vitest';

import { astToIr, irToXml, xmlToIr } from '@bpmn-script/transform';

import { startFixture } from '../fixtures/index.js';
import type { FixtureAdapter } from '../fixtures/index.js';
import {
  DEPLOY_TIMEOUT_MS,
  SKIP_DOCKER as SKIP,
} from '../helpers/e2e-fixture.js';
import {
  activityIdsByStart,
  attemptStart,
  deployFiles,
  historicInstances,
  waitForTaskKeys,
  waitUntilFinished,
} from '../helpers/engine-rest.js';
import { parseToAst, printDsl, validationErrors } from '../helpers/pipeline.js';

const definitions = (key: string, elements: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:operaton="http://operaton.org/schema/1.0/bpmn"
                  targetNamespace="http://example.com/guard-routes">
  <bpmn:process id="${key}" isExecutable="true" operaton:historyTimeToLive="P1D">
${elements}
  </bpmn:process>
</bpmn:definitions>
`;

const flow = (id: string, from: string, to: string, condition = ''): string =>
  condition === ''
    ? `    <bpmn:sequenceFlow id="${id}" sourceRef="${from}" targetRef="${to}" />`
    : `    <bpmn:sequenceFlow id="${id}" sourceRef="${from}" targetRef="${to}">
      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">${condition}</bpmn:conditionExpression>
    </bpmn:sequenceFlow>`;

// The step's only flow carries the condition.
const STEP_GUARD = definitions(
  'guard-step',
  `    <bpmn:startEvent id="Start" />
    <bpmn:serviceTask id="Check" operaton:expression="\${true}" />
    <bpmn:userTask id="Review" />
    <bpmn:endEvent id="End" />
${flow('F1', 'Start', 'Check')}
${flow('F2', 'Check', 'Review', '${ok}')}
${flow('F3', 'Review', 'End')}`,
);

// An exclusive gateway after the step has a back route and an exit, both
// conditioned and neither the default.
const LOOP_GUARD = definitions(
  'guard-loop',
  `    <bpmn:startEvent id="Start" />
    <bpmn:scriptTask id="Count" scriptFormat="groovy">
      <bpmn:script>execution.setVariable('n', n + 1)</bpmn:script>
    </bpmn:scriptTask>
    <bpmn:exclusiveGateway id="Again" />
    <bpmn:endEvent id="End" />
${flow('F1', 'Start', 'Count')}
${flow('F2', 'Count', 'Again')}
${flow('F3', 'Again', 'Count', '${n &lt; 2}')}
${flow('F4', 'Again', 'End', '${n == 2}')}`,
);

const DIRECT_SOURCE = `process guard-direct {
  var ok: boolean

  start Start
  if (ok) {
    user Review
  } else fail
  end End
}
`;

// A step with no flow to take fails in `performOutgoingBehavior`, and so does
// the rebuilt step; an inclusive split with no flow to take fails in its own
// behaviour.
const NO_FLOW_FROM_STEP = 'ENGINE-02006';
const NO_FLOW_FROM_SPLIT = 'ENGINE-02004';

async function rebuild(xml: string, printed: RegExp): Promise<string> {
  const {
    processes: [ir],
  } = await xmlToIr(xml);
  const dsl = printDsl(ir);
  expect(await validationErrors(dsl)).toEqual([]);
  expect(dsl).toMatch(printed);
  return irToXml(astToIr(await parseToAst(dsl)));
}

describe.skipIf(SKIP)(
  'E2E: a conditioned only route stops the run as the original does',
  () => {
    let fixture: FixtureAdapter;

    beforeAll(() => {
      fixture = startFixture();
    }, DEPLOY_TIMEOUT_MS);

    async function both<T>(
      key: string,
      xml: string,
      printed: RegExp,
      run: (variant: 'original' | 'rebuilt') => Promise<T>,
    ): Promise<Record<'original' | 'rebuilt', T>> {
      const rebuilt = await rebuild(xml, printed);
      const results = {} as Record<'original' | 'rebuilt', T>;
      for (const [variant, source] of [
        ['original', xml],
        ['rebuilt', rebuilt],
      ] as const) {
        await deployFiles(fixture, `${key}-${variant}`, {
          [`${key}.bpmn`]: source,
        });
        results[variant] = await run(variant);
      }
      return results;
    }

    // Starts the key and reports where the run stopped: the open user tasks,
    // or the engine's refusal, which must carry `refusal`, with the instances
    // it left behind.
    async function startAndObserve(
      key: string,
      variables: Record<string, unknown>,
      refusal: string,
    ): Promise<{ stopped: boolean; tasks: string[]; left: number }> {
      const before = (await historicInstances(fixture, key)).length;
      const started = await attemptStart(fixture, key, variables);
      const left = (await historicInstances(fixture, key)).length - before;
      if (started.status !== 200) {
        expect(started.body).toContain(refusal);
        return { stopped: true, tasks: [], left };
      }
      const { id } = JSON.parse(started.body) as { id: string };
      return {
        stopped: false,
        tasks: await waitForTaskKeys(fixture, id, (keys) => keys.length > 0),
        left,
      };
    }

    it(
      'a step whose only route is conditioned stops the run when the condition is false, after the round trip',
      async () => {
        const outcomes = await both(
          'guard-step',
          STEP_GUARD,
          / then \{\n {4}if \(ok\) \{\n {4}\}\n/,
          async () => ({
            holds: await startAndObserve(
              'guard-step',
              { ok: true },
              NO_FLOW_FROM_STEP,
            ),
            fails: await startAndObserve(
              'guard-step',
              { ok: false },
              NO_FLOW_FROM_STEP,
            ),
          }),
        );
        const expected = {
          holds: { stopped: false, tasks: ['Review'], left: 1 },
          fails: { stopped: true, tasks: [], left: 0 },
        };
        expect(outcomes).toEqual({ original: expected, rebuilt: expected });
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'a loop with a conditioned exit repeats and stops as the original, after the round trip',
      async () => {
        const run = async (key: string, n: number) => {
          const started = await attemptStart(fixture, key, { n });
          if (started.status !== 200) {
            expect(started.body).toContain(NO_FLOW_FROM_SPLIT);
            return { stopped: true, work: [] as string[] };
          }
          const { id } = JSON.parse(started.body) as { id: string };
          expect(await waitUntilFinished(fixture, id)).toBe(true);
          // Gateway ids are regenerated, so the history is read as the work.
          const work = (await activityIdsByStart(fixture, id)).filter((a) =>
            ['Count', 'End'].includes(a),
          );
          return { stopped: false, work };
        };
        const outcomes = await both(
          'guard-loop',
          LOOP_GUARD,
          /else fail/,
          async () => ({
            fromZero: await run('guard-loop', 0),
            fromFive: await run('guard-loop', 5),
          }),
        );
        const expected = {
          fromZero: { stopped: false, work: ['Count', 'Count', 'End'] },
          fromFive: { stopped: true, work: [] },
        };
        expect(outcomes).toEqual({ original: expected, rebuilt: expected });
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'a single-branch else fail written in the script deploys and fails only when its condition is false',
      async () => {
        const dsl = await parseToAst(DIRECT_SOURCE);
        expect(await validationErrors(DIRECT_SOURCE)).toEqual([]);
        const xml = await irToXml(astToIr(dsl));
        expect(xml.match(/<bpmn:conditionExpression/g)).toHaveLength(1);
        expect(xml).not.toMatch(/ default="/);
        await deployFiles(fixture, 'guard-direct', {
          'guard-direct.bpmn': xml,
        });
        expect({
          holds: await startAndObserve(
            'guard-direct',
            { ok: true },
            NO_FLOW_FROM_SPLIT,
          ),
          fails: await startAndObserve(
            'guard-direct',
            { ok: false },
            NO_FLOW_FROM_SPLIT,
          ),
        }).toEqual({
          holds: { stopped: false, tasks: ['Review'], left: 1 },
          fails: { stopped: true, tasks: [], left: 0 },
        });
      },
      DEPLOY_TIMEOUT_MS,
    );
  },
);
