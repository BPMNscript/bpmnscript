// Operaton reads a thrown signal's payload and async flag off the signal
// definition, a thrown message's fields off the message definition, and a
// literal field as text. Each journey deploys a hand-written original and its
// rebuild (import, print, parse and validate the printed source, compile,
// export) and compares what the engine did.

import { describe, it, expect, beforeAll } from 'vitest';

import { startFixture } from '../fixtures/index.js';
import type { FixtureAdapter } from '../fixtures/index.js';
import {
  DEPLOY_TIMEOUT_MS,
  SKIP_DOCKER as SKIP,
} from '../helpers/e2e-fixture.js';
import {
  deployBoth,
  deployFiles,
  historicInstances,
  historicActivities,
  runToEnd,
  variablesAfterRun,
  variablesOf,
  waitFor,
  waitUntilFinished,
} from '../helpers/engine-rest.js';
import { bpmnDoc, flow } from '../helpers/bpmn-doc.js';

const LOG_DELEGATE = 'com.example.demo.LogDelegate';

// The signal start process the payload reaches: it ends at once, so its
// variables and business key are read from history.
const PAYLOAD_CATCHER = bpmnDoc(
  `    <bpmn:startEvent id="Start">
      <bpmn:signalEventDefinition id="Start_def" signalRef="PayloadSignal" />
    </bpmn:startEvent>
    <bpmn:endEvent id="End" />
${flow('Start', 'End')}`,
  '  <bpmn:signal id="PayloadSignal" name="payload-signal" />\n',
  'payload-catcher',
);

// The three payload forms a throw carries: a variable copied under another
// name, an expression stored under a name, and the business key.
const PAYLOAD_THROWER = bpmnDoc(
  `    <bpmn:startEvent id="Start" />
    <bpmn:intermediateThrowEvent id="Announce">
      <bpmn:signalEventDefinition id="Announce_def" signalRef="PayloadSignal">
        <bpmn:extensionElements>
          <operaton:in source="amount" target="received" />
          <operaton:in sourceExpression="\${amount * 2}" target="doubled" />
          <operaton:in businessKey="\${caseKey}" />
        </bpmn:extensionElements>
      </bpmn:signalEventDefinition>
    </bpmn:intermediateThrowEvent>
    <bpmn:endEvent id="End" />
${flow('Start', 'Announce')}
${flow('Announce', 'End')}`,
  '  <bpmn:signal id="PayloadSignal" name="payload-signal" />\n',
  'payload-thrower',
);

// The catching side is an intermediate catch, so a delivery is a job on its
// own instance.
const ASYNC_CATCHER = bpmnDoc(
  `    <bpmn:startEvent id="Start" />
    <bpmn:intermediateCatchEvent id="Wait">
      <bpmn:signalEventDefinition id="Wait_def" signalRef="AsyncSignal" />
    </bpmn:intermediateCatchEvent>
    <bpmn:endEvent id="End" />
${flow('Start', 'Wait')}
${flow('Wait', 'End')}`,
  '  <bpmn:signal id="AsyncSignal" name="async-signal" />\n',
  'async-catcher',
);

const ASYNC_THROWER = bpmnDoc(
  `    <bpmn:startEvent id="Start" />
    <bpmn:intermediateThrowEvent id="Announce">
      <bpmn:signalEventDefinition id="Announce_def" signalRef="AsyncSignal" operaton:async="true" />
    </bpmn:intermediateThrowEvent>
    <bpmn:scriptTask id="Pause" scriptFormat="groovy">
      <bpmn:script>Thread.sleep(500)</bpmn:script>
    </bpmn:scriptTask>
    <bpmn:endEvent id="End" />
${flow('Start', 'Announce')}
${flow('Announce', 'Pause')}
${flow('Pause', 'End')}`,
  '  <bpmn:signal id="AsyncSignal" name="async-signal" />\n',
  'async-thrower',
);

// One field per slot on the same delegate: a text that holds `${who}` and an
// expression that evaluates it.
const FIELD_STEPS = bpmnDoc(
  `    <bpmn:startEvent id="Start" />
    <bpmn:serviceTask id="Literal" operaton:class="${LOG_DELEGATE}">
      <bpmn:extensionElements>
        <operaton:field name="marker" stringValue="\${who}" />
      </bpmn:extensionElements>
    </bpmn:serviceTask>
    <bpmn:serviceTask id="Evaluated" operaton:class="${LOG_DELEGATE}">
      <bpmn:extensionElements>
        <operaton:field name="marker" expression="\${who}" />
      </bpmn:extensionElements>
    </bpmn:serviceTask>
    <bpmn:endEvent id="End" />
${flow('Start', 'Literal')}
${flow('Literal', 'Evaluated')}
${flow('Evaluated', 'End')}`,
  '',
  'field-steps',
);

const FIELD_THROWS = bpmnDoc(
  `    <bpmn:startEvent id="Start" />
    <bpmn:intermediateThrowEvent id="Notify">
      <bpmn:messageEventDefinition id="Notify_def" operaton:class="${LOG_DELEGATE}">
        <bpmn:extensionElements>
          <operaton:field name="marker" stringValue="\${who}" />
        </bpmn:extensionElements>
      </bpmn:messageEventDefinition>
    </bpmn:intermediateThrowEvent>
    <bpmn:endEvent id="Close">
      <bpmn:messageEventDefinition id="Close_def" operaton:class="${LOG_DELEGATE}">
        <bpmn:extensionElements>
          <operaton:field name="marker" expression="\${who}" />
        </bpmn:extensionElements>
      </bpmn:messageEventDefinition>
    </bpmn:endEvent>
${flow('Start', 'Notify')}
${flow('Notify', 'Close')}`,
  '',
  'field-throws',
);

// An empty class beside a delegate expression: Operaton runs the expression.
const BLANK_CLASS = bpmnDoc(
  `    <bpmn:startEvent id="Start" />
    <bpmn:serviceTask id="Charge" operaton:class="" operaton:delegateExpression="\${chargeService}" />
    <bpmn:endEvent id="End" />
${flow('Start', 'Charge')}
${flow('Charge', 'End')}`,
  '',
  'blank-class',
);

describe.skipIf(SKIP)(
  'E2E: signal payloads, thrown-message fields and literal fields behave the same after the round trip',
  () => {
    let fixture: FixtureAdapter;

    beforeAll(() => {
      fixture = startFixture();
    }, DEPLOY_TIMEOUT_MS);

    it(
      'a thrown signal hands its payload and business key to the started process after the round trip',
      async () => {
        await deployFiles(fixture, 'payload-catcher', {
          'payload-catcher.bpmn': PAYLOAD_CATCHER,
        });
        const outcomes = await deployBoth(
          fixture,
          'payload-thrower',
          PAYLOAD_THROWER,
          async (variant) => {
            const caseKey = `payload-${variant}`;
            await runToEnd(fixture, 'payload-thrower', { amount: 21, caseKey });
            const [started] = await waitFor(
              async () =>
                (await historicInstances(fixture, 'payload-catcher')).filter(
                  (i) => i.businessKey === caseKey,
                ),
              (found) => found.length > 0,
            );
            expect(started).toBeDefined();
            expect(await waitUntilFinished(fixture, started.id)).toBe(true);
            return {
              businessKey: started.businessKey,
              variables: await variablesOf(fixture, started.id),
            };
          },
        );
        expect(outcomes).toEqual({
          original: {
            businessKey: 'payload-original',
            variables: { received: 21, doubled: 42 },
          },
          rebuilt: {
            businessKey: 'payload-rebuilt',
            variables: { received: 21, doubled: 42 },
          },
        });
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'an async signal throw is delivered by a job after the round trip',
      async () => {
        await deployFiles(fixture, 'async-catcher', {
          'async-catcher.bpmn': ASYNC_CATCHER,
        });
        const endOf = async (
          processInstanceId: string,
          activityId: string,
        ): Promise<number> => {
          const activities = await historicActivities(
            fixture,
            processInstanceId,
          );
          return Date.parse(
            activities.find((a) => a.activityId === activityId)?.endTime ?? '',
          );
        };
        const outcomes = await deployBoth(
          fixture,
          'async-thrower',
          ASYNC_THROWER,
          async () => {
            const { processInstanceId: catcherId } = await fixture.startProcess(
              'async-catcher',
              {},
            );
            const { processInstanceId: throwerId } = await fixture.startProcess(
              'async-thrower',
              {},
            );
            expect(await waitUntilFinished(fixture, throwerId)).toBe(true);
            expect(await waitUntilFinished(fixture, catcherId)).toBe(true);
            // A synchronous delivery ends the catch inside the throw, half a
            // second before the thrower's pause is over; a job delivers it
            // after the thrower committed.
            return {
              catchEndedAfterThrowerEnded:
                (await endOf(catcherId, 'Wait')) >=
                (await endOf(throwerId, 'End')),
            };
          },
        );
        const expected = { catchEndedAfterThrowerEnded: true };
        expect(outcomes).toEqual({ original: expected, rebuilt: expected });
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'a literal field holding a placeholder is injected as text and an expression field is evaluated after the round trip',
      async () => {
        const outcomes = await deployBoth(
          fixture,
          'field-steps',
          FIELD_STEPS,
          () => variablesAfterRun(fixture, 'field-steps', { who: 'alice' }),
        );
        const expected = {
          who: 'alice',
          listenerLog: 'Literal:execute:${who},Evaluated:execute:alice',
        };
        expect(outcomes).toEqual({ original: expected, rebuilt: expected });
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'a field on a thrown message reaches its class binding after the round trip',
      async () => {
        const outcomes = await deployBoth(
          fixture,
          'field-throws',
          FIELD_THROWS,
          () => variablesAfterRun(fixture, 'field-throws', { who: 'alice' }),
        );
        const expected = {
          who: 'alice',
          listenerLog: 'Notify:execute:${who},Close:execute:alice',
        };
        expect(outcomes).toEqual({ original: expected, rebuilt: expected });
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'a step with a blank class and a delegate expression runs the delegate after the round trip',
      async () => {
        const outcomes = await deployBoth(
          fixture,
          'blank-class',
          BLANK_CLASS,
          () => variablesAfterRun(fixture, 'blank-class', {}),
        );
        expect(outcomes).toEqual({
          original: { charged: true },
          rebuilt: { charged: true },
        });
      },
      DEPLOY_TIMEOUT_MS,
    );
  },
);
