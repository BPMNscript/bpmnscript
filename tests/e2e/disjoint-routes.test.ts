// A step leaving through several flows whose conditions cannot hold together
// takes the one that holds, and refuses to go on when none does. The printer
// writes that as `if / else if / else fail`, which the compiler turns into an
// exclusive split behind the step. Each journey runs a hand-written original
// and its rebuild (import, print, parse and validate the printed source,
// compile, export) on the engine, starts each with every value and compares
// the routes taken.

import { describe, it, expect, beforeAll } from 'vitest';

import { astToIr, irToXml, xmlToIr } from '@bpmn-script/transform';

import { startFixture } from '../fixtures/index.js';
import type { FixtureAdapter } from '../fixtures/index.js';
import {
  DEPLOY_TIMEOUT_MS,
  SKIP_DOCKER as SKIP,
} from '../helpers/e2e-fixture.js';
import {
  attemptStart,
  deployFiles,
  historicInstances,
  waitForTaskKeys,
} from '../helpers/engine-rest.js';
import { parseToAst, printDsl, validationErrors } from '../helpers/pipeline.js';

const definitions = (key: string, elements: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:operaton="http://operaton.org/schema/1.0/bpmn"
                  targetNamespace="http://example.com/disjoint-routes">
  <bpmn:process id="${key}" isExecutable="true" operaton:historyTimeToLive="P1D">
${elements}
  </bpmn:process>
</bpmn:definitions>
`;

const flow = (id: string, to: string, condition = ''): string =>
  condition === ''
    ? `    <bpmn:sequenceFlow id="${id}" sourceRef="Check" targetRef="${to}" />`
    : `    <bpmn:sequenceFlow id="${id}" sourceRef="Check" targetRef="${to}">
      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">${condition}</bpmn:conditionExpression>
    </bpmn:sequenceFlow>`;

// A step with two conditioned flows, and a default when `withDefault`.
const model = (key: string, withDefault: boolean): string =>
  definitions(
    key,
    `    <bpmn:startEvent id="Start" />
    <bpmn:serviceTask id="Check" operaton:expression="\${true}"${
      withDefault ? ' default="F3"' : ''
    } />
    <bpmn:userTask id="Small" />
    <bpmn:userTask id="Large" />
    <bpmn:userTask id="Other" />
    <bpmn:endEvent id="End" />
    <bpmn:sequenceFlow id="F0" sourceRef="Start" targetRef="Check" />
${flow('F1', 'Small', '${kind == "a"}')}
${flow('F2', 'Large', '${kind == "b"}')}
${withDefault ? flow('F3', 'Other') : ''}
    <bpmn:sequenceFlow id="F4" sourceRef="Small" targetRef="End" />
    <bpmn:sequenceFlow id="F5" sourceRef="Large" targetRef="End" />
    <bpmn:sequenceFlow id="F6" sourceRef="Other" targetRef="End" />`,
  );

// A step with no flow to take fails in `performOutgoingBehavior`; the rebuilt
// exclusive split with no route to take fails in its own behaviour.
const NO_FLOW_FROM_STEP = 'ENGINE-02006';
const NO_FLOW_FROM_SPLIT = 'ENGINE-02004';

async function rebuild(xml: string, expectedTail: RegExp): Promise<string> {
  const {
    processes: [ir],
  } = await xmlToIr(xml);
  const dsl = printDsl(ir);
  expect(await validationErrors(dsl)).toEqual([]);
  expect(dsl).toMatch(expectedTail);
  return irToXml(astToIr(await parseToAst(dsl)));
}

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
        tail: /\} else fail\n/,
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
        tail: /\} else \{\n {4}user Other\n/,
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
        const rebuilt = await rebuild(original, tail);
        const outcomes: Record<string, unknown> = {};
        for (const [variant, source] of [
          ['original', original],
          ['rebuilt', rebuilt],
        ] as const) {
          await deployFiles(fixture, `${key}-${variant}`, {
            [`${key}.bpmn`]: source,
          });
          const refusal =
            variant === 'original' ? NO_FLOW_FROM_STEP : NO_FLOW_FROM_SPLIT;
          outcomes[variant] = {
            a: await observe(key, 'a', refusal),
            b: await observe(key, 'b', refusal),
            c: await observe(key, 'c', refusal),
          };
        }
        expect(outcomes).toEqual({ original: expected, rebuilt: expected });
      },
      DEPLOY_TIMEOUT_MS,
    );
  },
);
