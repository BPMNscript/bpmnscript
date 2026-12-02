// BpmnParse reads only the implementation of a thrown message and never its
// reference, so a throw without a name deploys and runs. Every catch position
// fails the deployment without one. Each journey deploys a hand-written
// original and its rebuild (import, print, parse and validate the printed
// source, compile, export) and compares what the engine did.

import { describe, it, expect, beforeAll } from 'vitest';

import {
  astToIr,
  irToXml,
  UnsupportedEventFeatureError,
  xmlToIr,
} from '@bpmn-script/transform';

import { startFixture } from '../fixtures/index.js';
import type { FixtureAdapter } from '../fixtures/index.js';
import {
  DEPLOY_TIMEOUT_MS,
  SKIP_DOCKER as SKIP,
} from '../helpers/e2e-fixture.js';
import {
  activitiesByStart,
  completeExternalTask,
  deployFiles,
  externalTasksOf,
  fetchAndLock,
  historicVariables,
  startWithBusinessKey,
  waitUntilFinished,
} from '../helpers/engine-rest.js';
import { parseToAst, printDsl, validationErrors } from '../helpers/pipeline.js';

const NAMESPACES = `xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:operaton="http://operaton.org/schema/1.0/bpmn"
                  targetNamespace="http://example.com/thrown-messages"`;

const definitions = (body: string, roots = ''): string =>
  `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions ${NAMESPACES}>
${roots}${body}
</bpmn:definitions>
`;

const processXml = (key: string, elements: string): string =>
  `  <bpmn:process id="${key}" isExecutable="true" operaton:historyTimeToLive="P1D">
${elements}
  </bpmn:process>`;

const flow = (from: string, to: string): string =>
  `    <bpmn:sequenceFlow id="Flow_${from}_${to}" sourceRef="${from}" targetRef="${to}" />`;

// Four throws in a row: an expression with no reference, a throw with no
// implementation, an expression behind a reference to no root, and a message
// end. The variables show which implementations ran.
const CHAIN = definitions(
  processXml(
    'thrown-chain',
    `    <bpmn:startEvent id="Start" />
    <bpmn:intermediateThrowEvent id="Notify">
      <bpmn:messageEventDefinition id="Notify_def" operaton:expression="\${execution.setVariable('notified', true)}" />
    </bpmn:intermediateThrowEvent>
    <bpmn:intermediateThrowEvent id="Pass">
      <bpmn:messageEventDefinition id="Pass_def" />
    </bpmn:intermediateThrowEvent>
    <bpmn:intermediateThrowEvent id="Forward">
      <bpmn:messageEventDefinition id="Forward_def" messageRef="Absent" operaton:expression="\${execution.setVariable('forwarded', true)}" />
    </bpmn:intermediateThrowEvent>
    <bpmn:endEvent id="Close">
      <bpmn:messageEventDefinition id="Close_def" operaton:expression="\${execution.setVariable('closed', true)}" />
    </bpmn:endEvent>
${flow('Start', 'Notify')}
${flow('Notify', 'Pass')}
${flow('Pass', 'Forward')}
${flow('Forward', 'Close')}`,
  ),
);

const EXTERNAL = definitions(
  processXml(
    'thrown-external',
    `    <bpmn:startEvent id="Start" />
    <bpmn:endEvent id="Close">
      <bpmn:messageEventDefinition id="Close_def" operaton:type="external" operaton:topic="notify" />
    </bpmn:endEvent>
${flow('Start', 'Close')}`,
  ),
);

const NAMELESS_ROOT = '  <bpmn:message id="Unnamed" />\n';

// What each refused shape is: a catch or a receive task whose message has no
// name (written without a reference, or referring to a root with no name or a
// blank one), and the text the engine refuses it with.
const MISSING_REF = /attribute .messageRef. is required/;
const EMPTY_NAME = /message event subscription with an empty or missing name/;
const BLANK_ROOT = '  <bpmn:message id="Blank" name="   " />\n';
const REFUSED = [
  [
    'an intermediate catch without a reference',
    `    <bpmn:startEvent id="Start" />
    <bpmn:intermediateCatchEvent id="Wait">
      <bpmn:messageEventDefinition id="Wait_def" />
    </bpmn:intermediateCatchEvent>
    <bpmn:endEvent id="End" />
${flow('Start', 'Wait')}
${flow('Wait', 'End')}`,
    '',
    'Wait',
    MISSING_REF,
  ],
  [
    'an intermediate catch referring to a root without a name',
    `    <bpmn:startEvent id="Start" />
    <bpmn:intermediateCatchEvent id="Wait">
      <bpmn:messageEventDefinition id="Wait_def" messageRef="Unnamed" />
    </bpmn:intermediateCatchEvent>
    <bpmn:endEvent id="End" />
${flow('Start', 'Wait')}
${flow('Wait', 'End')}`,
    NAMELESS_ROOT,
    'Wait',
    EMPTY_NAME,
  ],
  [
    'an intermediate catch referring to a root whose name is only whitespace',
    `    <bpmn:startEvent id="Start" />
    <bpmn:intermediateCatchEvent id="Wait">
      <bpmn:messageEventDefinition id="Wait_def" messageRef="Blank" />
    </bpmn:intermediateCatchEvent>
    <bpmn:endEvent id="End" />
${flow('Start', 'Wait')}
${flow('Wait', 'End')}`,
    BLANK_ROOT,
    'Wait',
    EMPTY_NAME,
  ],
  [
    'a receive task referring to a root without a name',
    `    <bpmn:startEvent id="Start" />
    <bpmn:receiveTask id="Wait" messageRef="Unnamed" />
    <bpmn:endEvent id="End" />
${flow('Start', 'Wait')}
${flow('Wait', 'End')}`,
    NAMELESS_ROOT,
    'Wait',
    EMPTY_NAME,
  ],
] as const;

async function rebuild(xml: string): Promise<string> {
  const {
    processes: [ir],
  } = await xmlToIr(xml);
  const dsl = printDsl(ir);
  expect(await validationErrors(dsl)).toEqual([]);
  return irToXml(astToIr(await parseToAst(dsl)));
}

describe.skipIf(SKIP)(
  'E2E: a thrown message without a name behaves the same after the round trip',
  () => {
    let fixture: FixtureAdapter;

    beforeAll(() => {
      fixture = startFixture();
    }, DEPLOY_TIMEOUT_MS);

    async function both<T>(
      key: string,
      xml: string,
      run: (variant: string) => Promise<T>,
    ): Promise<Record<'original' | 'rebuilt', T>> {
      const rebuilt = await rebuild(xml);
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

    it(
      'a thrown message without a name runs its implementation and passes the token on, before and after the round trip',
      async () => {
        const outcomes = await both('thrown-chain', CHAIN, async () => {
          const { processInstanceId } = await fixture.startProcess(
            'thrown-chain',
            {},
          );
          expect(await waitUntilFinished(fixture, processInstanceId)).toBe(
            true,
          );
          const variables = await historicVariables(fixture, processInstanceId);
          return {
            variables: Object.fromEntries(
              variables.map((v) => [v.name, v.value]),
            ),
            activities: (
              await activitiesByStart(fixture, processInstanceId)
            ).sort(),
          };
        });
        const expected = {
          variables: { notified: true, forwarded: true, closed: true },
          activities: [
            'Close:messageEndEvent',
            'Forward:intermediateMessageThrowEvent',
            'Notify:intermediateMessageThrowEvent',
            'Pass:intermediateNoneThrowEvent',
            'Start:startEvent',
          ],
        };
        expect(outcomes).toEqual({ original: expected, rebuilt: expected });
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'an external message end without a name creates the same external task before and after the round trip',
      async () => {
        const outcomes = await both(
          'thrown-external',
          EXTERNAL,
          async (variant) => {
            const businessKey = `thrown-external-${variant}`;
            const processInstanceId = await startWithBusinessKey(
              fixture,
              'thrown-external',
              businessKey,
            );
            const open = await externalTasksOf(fixture, processInstanceId);
            const task = await fetchAndLock(fixture, 'notify', businessKey);
            await completeExternalTask(fixture, task.id);
            return {
              topics: open.map((t) => t.topicName),
              finished: await waitUntilFinished(fixture, processInstanceId),
            };
          },
        );
        const expected = { topics: ['notify'], finished: true };
        expect(outcomes).toEqual({ original: expected, rebuilt: expected });
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'a thrown message whose reference has an undeclared prefix is refused by Operaton and by the import alike',
      async () => {
        const xml = definitions(
          processXml(
            'thrown-prefix',
            `    <bpmn:startEvent id="Start" />
    <bpmn:endEvent id="Close">
      <bpmn:messageEventDefinition id="Close_def" messageRef="x:M" operaton:expression="\${execution.setVariable('closed', true)}" />
    </bpmn:endEvent>
${flow('Start', 'Close')}`,
          ),
        );
        await expect(
          deployFiles(fixture, 'thrown-prefix', {
            'thrown-prefix.bpmn': xml,
          }),
        ).rejects.toThrow(
          /HTTP 400.*UndeclaredPrefix.*prefix 'x' is not declared/s,
        );
        const refusal = await xmlToIr(xml).then(
          () => undefined,
          (error: unknown) => error,
        );
        expect(refusal).toBeInstanceOf(UnsupportedEventFeatureError);
        expect((refusal as UnsupportedEventFeatureError).elementId).toBe(
          'Close',
        );
      },
      DEPLOY_TIMEOUT_MS,
    );

    it.each(REFUSED)(
      'a message catch without a name is refused by Operaton and by the import alike: %s',
      async (_title, elements, roots, elementId, engineText) => {
        const xml = definitions(processXml('catch-refused', elements), roots);
        await expect(
          deployFiles(fixture, 'catch-refused', { 'catch-refused.bpmn': xml }),
        ).rejects.toThrow(engineText);
        const refusal = await xmlToIr(xml).then(
          () => undefined,
          (error: unknown) => error,
        );
        expect(refusal).toBeInstanceOf(UnsupportedEventFeatureError);
        expect((refusal as UnsupportedEventFeatureError).elementId).toBe(
          elementId,
        );
      },
      DEPLOY_TIMEOUT_MS,
    );
  },
);
