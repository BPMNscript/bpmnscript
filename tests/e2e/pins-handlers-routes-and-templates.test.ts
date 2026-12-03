// What a call or decision step pins (a case, a tenant, a version tag), a
// boundary on a named event handler, a connector on a thrown message, a field
// value with text around a template, an inclusive join one token reaches,
// paths that stop without an end event and routes written on a step: each is
// read from a real engine. Every journey deploys a hand-written original and
// its rebuild (import, print, parse and validate the printed source, compile,
// export) and compares what the engine did.

import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';

import { startFixture } from '../fixtures/index.js';
import type { FixtureAdapter } from '../fixtures/index.js';
import {
  DEPLOY_TIMEOUT_MS,
  SKIP_DOCKER as SKIP,
} from '../helpers/e2e-fixture.js';
import {
  activitiesByStart,
  caseTaskOf,
  deployBoth,
  deployFiles,
  runToEnd,
  same,
  taskScope,
  variablesAfterRun,
  variablesOf,
  waitForTaskId,
  waitUntilFinished,
} from '../helpers/engine-rest.js';
import { flow } from '../helpers/bpmn-doc.js';
import { modelerDoc } from '../helpers/modeler-rebuild.js';
import { rebuildThroughDsl } from '../helpers/pipeline.js';

const LOG_DELEGATE = 'com.example.demo.LogDelegate';
const FAILING_DELEGATE = 'com.example.demo.FailingChargeDelegate';
const RECORDING_LISTENER = 'com.example.demo.RecordingExecutionListener';

// The engine's own REST API, reached from inside its container.
const VERSION_URL = 'http://localhost:8080/engine-rest/version';

const script = (id: string, body = '1'): string =>
  `    <bpmn:scriptTask id="${id}" name="${id}" scriptFormat="groovy"><bpmn:script>${body}</bpmn:script></bpmn:scriptTask>`;

const unique = (): string => randomUUID().slice(0, 8);

// The compiler mints the id of a gateway and of a boundary event, so a trace
// names those by type alone.
const withoutMintedId = (entry: string): string =>
  entry.replace(/^[^:]+:(boundary\w*|\w*Gateway)$/, '$1');

describe.skipIf(SKIP)(
  'E2E: pins, handlers, routes and templates behave the same after the round trip',
  () => {
    let fixture: FixtureAdapter;

    beforeAll(() => {
      fixture = startFixture();
    });

    async function runOf(
      key: string,
      variables: Record<string, unknown> = {},
    ): Promise<{ variables: Record<string, unknown>; trace: string[] }> {
      const processInstanceId = await runToEnd(fixture, key, variables);
      return {
        variables: await variablesOf(fixture, processInstanceId),
        trace: (await activitiesByStart(fixture, processInstanceId))
          .map(withoutMintedId)
          .sort(),
      };
    }

    it(
      'a case call runs its case and passes variables in and out after the round trip',
      async () => {
        const caseKey = `claim-review-${unique()}`;
        const original = modelerDoc(
          `    <bpmn:startEvent id="Start" />
    <bpmn:callActivity id="ReviewClaim" name="ReviewClaim" operaton:caseRef="${caseKey}" operaton:caseBinding="deployment">
      <bpmn:extensionElements>
        <operaton:in source="claimId" target="claimId" />
        <operaton:out source="verdict" target="verdict" />
      </bpmn:extensionElements>
    </bpmn:callActivity>
    <bpmn:endEvent id="End" />
${flow('Start', 'ReviewClaim')}
${flow('ReviewClaim', 'End')}`,
          '',
          'case-call',
        );
        const cmmn = `<?xml version="1.0" encoding="UTF-8"?>
<cmmn:definitions xmlns:cmmn="http://www.omg.org/spec/CMMN/20151109/MODEL"
                  xmlns:operaton="http://operaton.org/schema/1.0/cmmn"
                  targetNamespace="http://example.com/cases">
  <cmmn:case id="${caseKey}" operaton:historyTimeToLive="P1D">
    <cmmn:casePlanModel id="Plan" name="Claim review" autoComplete="true">
      <cmmn:planItem id="Item_Assess" definitionRef="Assess" />
      <cmmn:humanTask id="Assess" name="Assess claim" />
    </cmmn:casePlanModel>
  </cmmn:case>
</cmmn:definitions>
`;
        const outcomes = await deployBoth(
          fixture,
          'case-call',
          original,
          async () => {
            const { processInstanceId } = await fixture.startProcess(
              'case-call',
              { claimId: 'C-1' },
            );
            const caseTask = await caseTaskOf(fixture, processInstanceId);
            const seenByCase = (await taskScope(fixture, caseTask.id))
              .variables;
            await fixture.completeTask(caseTask.id, { verdict: 'approved' });
            expect(await waitUntilFinished(fixture, processInstanceId)).toBe(
              true,
            );
            return {
              caseSaw: seenByCase.claimId,
              variables: await variablesOf(fixture, processInstanceId),
            };
          },
          { 'claim-review.cmmn': cmmn },
        );
        expect(outcomes).toEqual(
          same({
            caseSaw: 'C-1',
            variables: { claimId: 'C-1', verdict: 'approved' },
          }),
        );
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'a tenant pin calls the tenant definition after the round trip',
      async () => {
        const calleeKey = `tenant-callee-${unique()}`;
        const tenant = `acme-${unique()}`;
        const callee = (marker: string): string =>
          modelerDoc(
            `    <bpmn:startEvent id="Start" />
${script('Mark', `execution.setVariable('marker', '${marker}')`)}
    <bpmn:endEvent id="End" />
${flow('Start', 'Mark')}
${flow('Mark', 'End')}`,
            '',
            calleeKey,
          );
        await deployFiles(
          fixture,
          `${calleeKey}-acme`,
          { 'callee.bpmn': callee('acme') },
          tenant,
        );
        await deployFiles(fixture, `${calleeKey}-shared`, {
          'callee.bpmn': callee('shared'),
        });
        const caller = (tenantId: string | undefined): string =>
          modelerDoc(
            `    <bpmn:startEvent id="Start" />
    <bpmn:callActivity id="Bill" name="Bill" calledElement="${calleeKey}" operaton:calledElementBinding="latest"${tenantId === undefined ? '' : ` operaton:calledElementTenantId="${tenantId}"`}>
      <bpmn:extensionElements>
        <operaton:out source="marker" target="marker" />
      </bpmn:extensionElements>
    </bpmn:callActivity>
    <bpmn:endEvent id="End" />
${flow('Start', 'Bill')}
${flow('Bill', 'End')}`,
            '',
            'tenant-call',
          );

        expect(
          await deployBoth(fixture, 'tenant-call', caller(tenant), () =>
            variablesAfterRun(fixture, 'tenant-call'),
          ),
        ).toEqual(same({ marker: 'acme' }));
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'a version tag pin calls the tagged process version and decision version after the round trip',
      async () => {
        const calleeKey = `tagged-callee-${unique()}`;
        const decisionKey = `tagged-risk-${unique()}`;
        for (const [tag, marker] of [
          ['v1', 'first'],
          ['v2', 'second'],
        ] as const) {
          await deployFiles(fixture, `${calleeKey}-${tag}`, {
            'callee.bpmn': modelerDoc(
              `    <bpmn:startEvent id="Start" />
${script('Mark', `execution.setVariable('marker', '${marker}')`)}
    <bpmn:endEvent id="End" />
${flow('Start', 'Mark')}
${flow('Mark', 'End')}`,
              '',
              calleeKey,
            ).replace(
              'isExecutable="true"',
              `isExecutable="true" operaton:versionTag="${tag}"`,
            ),
            'risk.dmn': `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/"
             xmlns:operaton="http://operaton.org/schema/1.0/dmn"
             id="risk-${tag}" name="risk" namespace="http://example.com/dmn">
  <decision id="${decisionKey}" name="risk" operaton:versionTag="${tag}" operaton:historyTimeToLive="P1D">
    <decisionTable id="Table_${tag}" hitPolicy="FIRST">
      <input id="In_${tag}"><inputExpression id="Expr_${tag}" typeRef="integer"><text>amount</text></inputExpression></input>
      <output id="Out_${tag}" name="level" typeRef="string" />
      <rule id="Rule_${tag}"><inputEntry id="Entry_${tag}"><text></text></inputEntry><outputEntry id="Result_${tag}"><text>"${marker}"</text></outputEntry></rule>
    </decisionTable>
  </decision>
</definitions>
`,
          });
        }
        const caller = modelerDoc(
          `    <bpmn:startEvent id="Start" />
    <bpmn:callActivity id="Bill" name="Bill" calledElement="${calleeKey}" operaton:calledElementBinding="versionTag" operaton:calledElementVersionTag="v1">
      <bpmn:extensionElements>
        <operaton:out source="marker" target="marker" />
      </bpmn:extensionElements>
    </bpmn:callActivity>
    <bpmn:businessRuleTask id="Score" name="Score" operaton:decisionRef="${decisionKey}" operaton:decisionRefBinding="versionTag" operaton:decisionRefVersionTag="v1" operaton:resultVariable="score" operaton:mapDecisionResult="singleEntry" />
    <bpmn:endEvent id="End" />
${flow('Start', 'Bill')}
${flow('Bill', 'Score')}
${flow('Score', 'End')}`,
          '',
          'tag-call',
        );

        expect(
          await deployBoth(fixture, 'tag-call', caller, () =>
            variablesAfterRun(fixture, 'tag-call', { amount: 5 }),
          ),
        ).toEqual(same({ amount: 5, marker: 'first', score: 'first' }));
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'an error boundary on an event sub-process catches an error its handler throws after the round trip',
      async () => {
        const original = modelerDoc(
          `    <bpmn:startEvent id="Start" />
${script('Work', "throw new org.operaton.bpm.engine.delegate.BpmnError('WORK_FAILED')")}
    <bpmn:endEvent id="Done" name="Done" />
    <bpmn:subProcess id="ErrorHandler" triggeredByEvent="true">
      <bpmn:startEvent id="HandlerStart" isInterrupting="true">
        <bpmn:errorEventDefinition errorRef="Err_Work" />
      </bpmn:startEvent>
      <bpmn:serviceTask id="Rollback" name="Rollback" operaton:class="${FAILING_DELEGATE}" />
      <bpmn:endEvent id="RolledBack" name="RolledBack" />
      <bpmn:sequenceFlow id="Flow_HandlerStart_Rollback" sourceRef="HandlerStart" targetRef="Rollback" />
      <bpmn:sequenceFlow id="Flow_Rollback_RolledBack" sourceRef="Rollback" targetRef="RolledBack" />
    </bpmn:subProcess>
    <bpmn:boundaryEvent id="RollbackError" attachedToRef="ErrorHandler">
      <bpmn:errorEventDefinition errorRef="Err_Charge" />
    </bpmn:boundaryEvent>
    <bpmn:endEvent id="RollbackFailed" name="RollbackFailed" />
${flow('Start', 'Work')}
${flow('Work', 'Done')}
${flow('RollbackError', 'RollbackFailed')}`,
          `  <bpmn:error id="Err_Work" name="Work" errorCode="WORK_FAILED" />
  <bpmn:error id="Err_Charge" name="Charge" errorCode="CHARGE_FAILED" />
`,
          'handler-boundary',
        );

        const traceOf = async (failCharge: boolean): Promise<string[]> =>
          (await runOf('handler-boundary', { failCharge })).trace;
        const outcomes = await deployBoth(
          fixture,
          'handler-boundary',
          original,
          async () => ({
            handlerFails: await traceOf(true),
            handlerSucceeds: await traceOf(false),
          }),
        );
        const handler = [
          'ErrorHandler:subProcess',
          'HandlerStart:errorStartEvent',
          'Rollback:serviceTask',
          'Start:startEvent',
          'Work:scriptTask',
        ];
        expect(outcomes).toEqual(
          same({
            handlerFails: [
              ...handler,
              'RollbackFailed:noneEndEvent',
              'boundaryError',
            ].sort(),
            handlerSucceeds: [...handler, 'RolledBack:noneEndEvent'].sort(),
          }),
        );
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'a connector on an intermediate throw and a message end calls the engine and stores the response after the round trip',
      async () => {
        const connector = (id: string, variable: string): string =>
          `<bpmn:messageEventDefinition id="${id}_def">
        <bpmn:extensionElements>
          <operaton:connector>
            <operaton:connectorId>http-connector</operaton:connectorId>
            <operaton:inputOutput>
              <operaton:inputParameter name="url">${VERSION_URL}</operaton:inputParameter>
              <operaton:inputParameter name="method">GET</operaton:inputParameter>
              <operaton:outputParameter name="${variable}">\${statusCode}</operaton:outputParameter>
            </operaton:inputOutput>
          </operaton:connector>
        </bpmn:extensionElements>
      </bpmn:messageEventDefinition>`;
        const original = modelerDoc(
          `    <bpmn:startEvent id="Start" />
    <bpmn:intermediateThrowEvent id="Notify" name="Notify">
      ${connector('Notify', 'notifyStatus')}
    </bpmn:intermediateThrowEvent>
    <bpmn:endEvent id="Close" name="Close">
      ${connector('Close', 'closeStatus')}
    </bpmn:endEvent>
${flow('Start', 'Notify')}
${flow('Notify', 'Close')}`,
          '',
          'thrown-connector',
        );

        expect(
          await deployBoth(fixture, 'thrown-connector', original, () =>
            runOf('thrown-connector'),
          ),
        ).toEqual(
          same({
            variables: { notifyStatus: 200, closeStatus: 200 },
            trace: [
              'Close:messageEndEvent',
              'Notify:intermediateMessageThrowEvent',
              'Start:startEvent',
            ],
          }),
        );
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'a field value with text around a template is evaluated after the round trip',
      async () => {
        const original = modelerDoc(
          `    <bpmn:startEvent id="Start" />
    <bpmn:serviceTask id="Greet" name="Greet" operaton:class="${LOG_DELEGATE}">
      <bpmn:extensionElements>
        <operaton:executionListener class="${RECORDING_LISTENER}" event="end">
          <operaton:field name="marker" expression="Hello \${name}" />
        </operaton:executionListener>
        <operaton:field name="marker" expression="Hello \${name}" />
      </bpmn:extensionElements>
    </bpmn:serviceTask>
    <bpmn:endEvent id="End" />
${flow('Start', 'Greet')}
${flow('Greet', 'End')}`,
          '',
          'template-field',
        );

        expect(
          await deployBoth(fixture, 'template-field', original, () =>
            variablesAfterRun(fixture, 'template-field', { name: 'Ada' }),
          ),
        ).toEqual(
          same({
            name: 'Ada',
            listenerLog: 'Greet:execute:Hello Ada,Greet:end:Hello Ada',
          }),
        );
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'an inclusive join only one token reaches passes it on at once, as the rebuild exclusive merge does',
      async () => {
        const original = modelerDoc(
          `    <bpmn:startEvent id="Start" />
    <bpmn:exclusiveGateway id="Split" name="Split" default="Flow_Split_Small" />
${script('Big')}
${script('Small')}
    <bpmn:inclusiveGateway id="Join" name="Join" />
${script('Finish')}
    <bpmn:endEvent id="End" />
${flow('Start', 'Split')}
${flow('Split', 'Big', '${amount &gt; 100}')}
${flow('Split', 'Small')}
${flow('Big', 'Join')}
${flow('Small', 'Join')}
${flow('Join', 'Finish')}
${flow('Finish', 'End')}`,
          '',
          'single-token-join',
        );

        const traces = await deployBoth(
          fixture,
          'single-token-join',
          original,
          async () => ({
            big: (await runOf('single-token-join', { amount: 150 })).trace,
            small: (await runOf('single-token-join', { amount: 50 })).trace,
          }),
        );
        const path = (branch: string, merge: string): string[] =>
          [
            'exclusiveGateway',
            `${branch}:scriptTask`,
            merge,
            'Finish:scriptTask',
            'End:noneEndEvent',
            'Start:startEvent',
          ].sort();
        expect(traces).toEqual({
          original: {
            big: path('Big', 'inclusiveGateway'),
            small: path('Small', 'inclusiveGateway'),
          },
          rebuilt: {
            big: path('Big', 'exclusiveGateway'),
            small: path('Small', 'exclusiveGateway'),
          },
        });
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'branches that stop without an end event end the instance as the original does',
      async () => {
        const original = modelerDoc(
          `    <bpmn:startEvent id="Start" />
    <bpmn:parallelGateway id="Fork" name="Fork" />
    <bpmn:serviceTask id="Notify" name="Notify" operaton:class="${LOG_DELEGATE}" />
    <bpmn:userTask id="Review" name="Review" />
${flow('Start', 'Fork')}
${flow('Fork', 'Notify')}
${flow('Fork', 'Review')}`,
          '',
          'stopped-branches',
        );

        const count = (xml: string, element: string): number =>
          xml.split(`<bpmn:${element} `).length - 1;
        expect(
          [original, (await rebuildThroughDsl(original)).xml].map((xml) => [
            count(xml, 'endEvent'),
            count(xml, 'parallelGateway'),
          ]),
        ).toEqual([
          [0, 1],
          [0, 1],
        ]);

        const traces = await deployBoth(
          fixture,
          'stopped-branches',
          original,
          async () => {
            const { processInstanceId } =
              await fixture.startProcess('stopped-branches');
            await fixture.completeTask(
              await waitForTaskId(fixture, processInstanceId, 'Review'),
            );
            expect(await waitUntilFinished(fixture, processInstanceId)).toBe(
              true,
            );
            return (await activitiesByStart(fixture, processInstanceId))
              .map(withoutMintedId)
              .sort();
          },
        );
        expect(traces).toEqual(
          same([
            'Notify:serviceTask',
            'Review:userTask',
            'Start:startEvent',
            'parallelGateway',
          ]),
        );
      },
      DEPLOY_TIMEOUT_MS,
    );

    it.each([
      {
        title: 'both conditions hold: both routes run and the default does not',
        variables: { amount: 2000, vip: true },
        ran: ['Approve', 'Notify'],
      },
      {
        title: 'one condition holds: only its route runs',
        variables: { amount: 10, vip: true },
        ran: ['Notify'],
      },
      {
        title: 'no condition holds: only the default runs',
        variables: { amount: 10, vip: false },
        ran: ['Book'],
      },
    ])(
      'a step with overlapping route conditions takes every route that holds after the round trip: $title',
      async ({ variables, ran }) => {
        const route = (id: string): string =>
          `${script(id)}
    <bpmn:endEvent id="End${id}" />
${flow(id, `End${id}`)}`;
        const original = modelerDoc(
          `    <bpmn:startEvent id="Start" />
    <bpmn:serviceTask id="Check" name="Check" operaton:class="${LOG_DELEGATE}" default="Flow_Check_Book" />
${route('Approve')}
${route('Notify')}
${route('Book')}
${flow('Start', 'Check')}
${flow('Check', 'Approve', '${amount &gt; 1000}')}
${flow('Check', 'Notify', '${vip}')}
${flow('Check', 'Book')}`,
          '',
          'step-routes',
        );

        expect((await rebuildThroughDsl(original)).xml).not.toMatch(/Gateway/);
        const traces = await deployBoth(
          fixture,
          'step-routes',
          original,
          async () => (await runOf('step-routes', variables)).trace,
        );
        const expected = [
          'Start:startEvent',
          'Check:serviceTask',
          ...ran.flatMap((id) => [`${id}:scriptTask`, `End${id}:noneEndEvent`]),
        ].sort();
        expect(traces).toEqual(same(expected));
      },
      DEPLOY_TIMEOUT_MS,
    );
  },
);
