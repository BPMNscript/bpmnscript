// BpmnParse reads only the implementation of a thrown message and never its
// reference, so a throw without a name deploys and runs. Every catch position
// fails the deployment without one. Each journey deploys a hand-written
// original and its rebuild (import, print, parse and validate the printed
// source, compile, export) and compares what the engine did.

import { describe, it, expect, beforeAll } from 'vitest';

import { UnsupportedEventFeatureError, xmlToIr } from '@bpmn-script/transform';

import { startFixture } from '../fixtures/index.js';
import type { FixtureAdapter } from '../fixtures/index.js';
import {
  DEPLOY_TIMEOUT_MS,
  SKIP_DOCKER as SKIP,
} from '../helpers/e2e-fixture.js';
import {
  activitiesByStart,
  completeExternalTask,
  deployBoth,
  deployFiles,
  externalTasksOf,
  fetchAndLock,
  startWithBusinessKey,
  variablesOf,
  waitUntilFinished,
} from '../helpers/engine-rest.js';
import { bpmnDoc, flow } from '../helpers/bpmn-doc.js';

// Four throws in a row: an expression with no reference, a throw with no
// implementation, an expression behind a reference to no root, and a message
// end. The variables show which implementations ran.
const CHAIN = bpmnDoc(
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
  '',
  'thrown-chain',
);

const EXTERNAL = bpmnDoc(
  `    <bpmn:startEvent id="Start" />
    <bpmn:endEvent id="Close">
      <bpmn:messageEventDefinition id="Close_def" operaton:type="external" operaton:topic="notify" />
    </bpmn:endEvent>
${flow('Start', 'Close')}`,
  '',
  'thrown-external',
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

describe.skipIf(SKIP)(
  'E2E: a thrown message without a name behaves the same after the round trip',
  () => {
    let fixture: FixtureAdapter;

    beforeAll(() => {
      fixture = startFixture();
    }, DEPLOY_TIMEOUT_MS);

    it(
      'a thrown message without a name runs its implementation and passes the token on, before and after the round trip',
      async () => {
        const outcomes = await deployBoth(
          fixture,
          'thrown-chain',
          CHAIN,
          async () => {
            const { processInstanceId } = await fixture.startProcess(
              'thrown-chain',
              {},
            );
            expect(await waitUntilFinished(fixture, processInstanceId)).toBe(
              true,
            );
            return {
              variables: await variablesOf(fixture, processInstanceId),
              activities: (
                await activitiesByStart(fixture, processInstanceId)
              ).sort(),
            };
          },
        );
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
        const outcomes = await deployBoth(
          fixture,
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
        const xml = bpmnDoc(
          `    <bpmn:startEvent id="Start" />
    <bpmn:endEvent id="Close">
      <bpmn:messageEventDefinition id="Close_def" messageRef="x:M" operaton:expression="\${execution.setVariable('closed', true)}" />
    </bpmn:endEvent>
${flow('Start', 'Close')}`,
          '',
          'thrown-prefix',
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
        const xml = bpmnDoc(elements, roots, 'catch-refused');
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
