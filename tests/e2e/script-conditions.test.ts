// A script condition is run by the engine in the script engine its `language`
// names. Each journey deploys a hand-written original and its rebuild (import,
// print, parse and validate the printed source, compile, export), starts both
// the same way, and compares the route the engine took. A rebuild that lost
// the language would hand the groovy text to the expression language and fail.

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
  deployFiles,
  setProcessVariable,
  waitForTaskId,
  waitUntilFinished,
} from '../helpers/engine-rest.js';
import { parseToAst, printDsl, validationErrors } from '../helpers/pipeline.js';

const NAMESPACES = `xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
                  xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:operaton="http://operaton.org/schema/1.0/bpmn"
                  targetNamespace="http://example.com/script-conditions"`;

const process = (
  key: string,
  body: string,
): string => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions ${NAMESPACES}>
  <bpmn:process id="${key}" isExecutable="true" operaton:historyTimeToLive="P1D">
${body}
  </bpmn:process>
</bpmn:definitions>
`;

const condition = (
  attributes: string,
  body: string,
  element = 'conditionExpression',
): string =>
  `<bpmn:${element} xsi:type="bpmn:tFormalExpression" ${attributes}>${body}</bpmn:${element}>`;

// Start, a split on two conditions, a script task per route, an end.
function split(key: string, big: string, small: string): string {
  const route = (id: string, to: string, expression: string): string =>
    `    <bpmn:sequenceFlow id="${id}" sourceRef="Split" targetRef="${to}">
      ${expression}
    </bpmn:sequenceFlow>`;
  return process(
    key,
    `    <bpmn:startEvent id="Start" />
    <bpmn:exclusiveGateway id="Split" />
    <bpmn:scriptTask id="Big" scriptFormat="groovy"><bpmn:script>1</bpmn:script></bpmn:scriptTask>
    <bpmn:scriptTask id="Small" scriptFormat="groovy"><bpmn:script>1</bpmn:script></bpmn:scriptTask>
    <bpmn:endEvent id="End" />
    <bpmn:sequenceFlow id="F1" sourceRef="Start" targetRef="Split" />
${route('F2', 'Big', big)}
${route('F3', 'Small', small)}
    <bpmn:sequenceFlow id="F4" sourceRef="Big" targetRef="End" />
    <bpmn:sequenceFlow id="F5" sourceRef="Small" targetRef="End" />`,
  );
}

const WORK = ['Big', 'Small', 'Review', 'Escalated', 'Done'];

const CDATA = (code: string): string => `<![CDATA[${code}]]>`;

const BOUNDARY = process(
  'cond-boundary',
  `    <bpmn:startEvent id="Start" />
    <bpmn:userTask id="Review" />
    <bpmn:boundaryEvent id="Ready" attachedToRef="Review" cancelActivity="true">
      <bpmn:conditionalEventDefinition>
        ${condition('language="groovy"', CDATA('ready == true'), 'condition')}
      </bpmn:conditionalEventDefinition>
    </bpmn:boundaryEvent>
    <bpmn:endEvent id="Done" />
    <bpmn:endEvent id="Escalated" />
    <bpmn:sequenceFlow id="F1" sourceRef="Start" targetRef="Review" />
    <bpmn:sequenceFlow id="F2" sourceRef="Review" targetRef="Done" />
    <bpmn:sequenceFlow id="F3" sourceRef="Ready" targetRef="Escalated" />`,
);

const FENCED = `process cond-fenced {
  start Start
  if (\`\`\`groovy amount > 100\`\`\`) {
    script Big \`\`\`groovy 1\`\`\`
  } else {
    script Small \`\`\`groovy 1\`\`\`
  }
  end End
}
`;

async function rebuild(xml: string): Promise<string> {
  const {
    processes: [ir],
  } = await xmlToIr(xml);
  const dsl = printDsl(ir);
  expect(await validationErrors(dsl)).toEqual([]);
  return irToXml(astToIr(await parseToAst(dsl)));
}

describe.skipIf(SKIP)(
  'E2E: a script condition routes the same after the round trip',
  () => {
    let fixture: FixtureAdapter;

    beforeAll(() => {
      fixture = startFixture();
    }, DEPLOY_TIMEOUT_MS);

    // Deploys the original and the rebuild in turn (files beside the process,
    // when a condition loads one) and returns what `run` observed for each.
    async function both<T>(
      key: string,
      xml: string,
      files: Record<string, string>,
      run: () => Promise<T>,
    ): Promise<Record<'original' | 'rebuilt', T>> {
      const rebuilt = await rebuild(xml);
      expect(rebuilt).toMatch(/language="groovy"/);
      const results = {} as Record<'original' | 'rebuilt', T>;
      for (const [variant, source] of [
        ['original', xml],
        ['rebuilt', rebuilt],
      ] as const) {
        await deployFiles(fixture, `${key}-${variant}`, {
          [`${key}.bpmn`]: source,
          ...files,
        });
        results[variant] = await run();
      }
      return results;
    }

    // The rebuild regenerates the ids of gateways and boundary events, so a
    // route is read as the work activities it passed through.
    const landmarks = (ids: string[]): string =>
      ids
        .filter((id) => WORK.includes(id))
        .sort()
        .join(' ');

    // The work an instance ran, or the engine's error.
    async function route(
      key: string,
      variables: Record<string, unknown>,
    ): Promise<string> {
      const started = await fixture.startProcess(key, variables).then(
        ({ processInstanceId }) => processInstanceId,
        (error: Error) => `error: ${error.message}`,
      );
      if (started.startsWith('error: ')) {
        return started;
      }
      expect(await waitUntilFinished(fixture, started)).toBe(true);
      return landmarks(await activityIdsByStart(fixture, started));
    }

    const ROUTES = { big: 'Big', small: 'Small' };

    it(
      'a split routed by groovy conditions takes the same route after the round trip',
      async () => {
        const outcomes = await both(
          'cond-split',
          split(
            'cond-split',
            condition('language="groovy"', CDATA('amount > 100')),
            condition('language="groovy"', CDATA('amount <= 100')),
          ),
          {},
          async () => ({
            high: await route('cond-split', { amount: 150 }),
            low: await route('cond-split', { amount: 50 }),
          }),
        );
        const expected = { high: ROUTES.big, low: ROUTES.small };
        expect(outcomes).toEqual({ original: expected, rebuilt: expected });
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'a groovy condition whose source is an expression evaluates the same after the round trip',
      async () => {
        const outcomes = await both(
          'cond-juel-text',
          split(
            'cond-juel-text',
            condition(
              'language="groovy"',
              CDATA("${execution.getVariable('approved')} == true"),
            ),
            condition(
              'language="groovy"',
              CDATA("${execution.getVariable('approved')} == false"),
            ),
          ),
          {},
          async () => ({
            approved: await route('cond-juel-text', { approved: true }),
            rejected: await route('cond-juel-text', { approved: false }),
          }),
        );
        expect(outcomes.rebuilt).toEqual(outcomes.original);
        expect(outcomes.original).toEqual({
          approved: ROUTES.big,
          rejected: ROUTES.small,
        });
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'a groovy conditional boundary event interrupts its task after the round trip',
      async () => {
        const outcomes = await both('cond-boundary', BOUNDARY, {}, async () => {
          const { processInstanceId } = await fixture.startProcess(
            'cond-boundary',
            {},
          );
          await waitForTaskId(fixture, processInstanceId, 'Review');
          await setProcessVariable(fixture, processInstanceId, 'ready', true);
          expect(await waitUntilFinished(fixture, processInstanceId)).toBe(
            true,
          );
          return landmarks(
            await activityIdsByStart(fixture, processInstanceId),
          );
        });
        const expected = 'Escalated Review';
        expect(outcomes).toEqual({ original: expected, rebuilt: expected });
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'a condition loaded from the deployment routes the same after the round trip',
      async () => {
        const outcomes = await both(
          'cond-loaded',
          split(
            'cond-loaded',
            condition(
              'language="groovy" operaton:resource="deployment://big.groovy"',
              '',
            ),
            condition('language="groovy"', CDATA('amount <= 100')),
          ),
          { 'big.groovy': 'amount > 100' },
          async () => ({
            high: await route('cond-loaded', { amount: 150 }),
            low: await route('cond-loaded', { amount: 50 }),
          }),
        );
        const expected = { high: ROUTES.big, low: ROUTES.small };
        expect(outcomes).toEqual({ original: expected, rebuilt: expected });
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'a condition authored as a fenced script runs on the engine',
      async () => {
        expect(await validationErrors(FENCED)).toEqual([]);
        const xml = await irToXml(astToIr(await parseToAst(FENCED)));
        expect(xml).toMatch(/language="groovy"/);
        await deployFiles(fixture, 'cond-fenced', { 'cond-fenced.bpmn': xml });
        expect({
          high: await route('cond-fenced', { amount: 150 }),
          low: await route('cond-fenced', { amount: 50 }),
        }).toEqual({
          high: ROUTES.big,
          low: ROUTES.small,
        });
      },
      DEPLOY_TIMEOUT_MS,
    );
  },
);
