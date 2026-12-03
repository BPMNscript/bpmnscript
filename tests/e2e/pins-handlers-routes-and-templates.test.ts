// What a call or decision step pins (a case, a tenant, a version tag), a
// boundary on a named event handler, a connector on a thrown message, a field
// value with text around a template, an inclusive join one token reaches,
// paths that stop without an end event and routes written on a step: each is
// read from a real engine. Every journey deploys a hand-written original and
// its rebuild (import, print, parse and validate the printed source, compile,
// export) and compares what the engine did.

import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';

import { astToIr, irToXml, xmlToIr } from '@bpmn-script/transform';

import { startFixture } from '../fixtures/index.js';
import type { FixtureAdapter } from '../fixtures/index.js';
import {
  DEPLOY_TIMEOUT_MS,
  SKIP_DOCKER as SKIP,
} from '../helpers/e2e-fixture.js';
import {
  activitiesByStart,
  caseTaskOf,
  deployFiles,
  historicVariables,
  taskScope,
  waitForTaskId,
  waitUntilFinished,
} from '../helpers/engine-rest.js';
import { parseToAst, printDsl, validationErrors } from '../helpers/pipeline.js';

const LOG_DELEGATE = 'com.example.demo.LogDelegate';
const FAILING_DELEGATE = 'com.example.demo.FailingChargeDelegate';
const RECORDING_LISTENER = 'com.example.demo.RecordingExecutionListener';

// The engine's own REST API, reached from inside its container.
const VERSION_URL = 'http://localhost:8080/engine-rest/version';

const definitions = (body: string, roots = ''): string =>
  `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
                  xmlns:operaton="http://operaton.org/schema/1.0/bpmn"
                  targetNamespace="http://example.com/pins-handlers-routes-and-templates">
${roots}${body}
</bpmn:definitions>
`;

const processXml = (key: string, elements: string, attributes = ''): string =>
  `  <bpmn:process id="${key}" isExecutable="true" operaton:historyTimeToLive="P1D"${attributes}>
${elements}
  </bpmn:process>`;

const flow = (from: string, to: string, condition?: string): string =>
  condition === undefined
    ? `    <bpmn:sequenceFlow id="Flow_${from}_${to}" sourceRef="${from}" targetRef="${to}" />`
    : `    <bpmn:sequenceFlow id="Flow_${from}_${to}" sourceRef="${from}" targetRef="${to}">
      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">${condition}</bpmn:conditionExpression>
    </bpmn:sequenceFlow>`;

const script = (id: string, body = '1'): string =>
  `    <bpmn:scriptTask id="${id}" name="${id}" scriptFormat="groovy"><bpmn:script>${body}</bpmn:script></bpmn:scriptTask>`;

const unique = (): string => randomUUID().slice(0, 8);

type Variant = 'original' | 'rebuilt';

// The compiler mints the id of a gateway and of a boundary event, so a trace
// names those by type alone.
const withoutMintedId = (entry: string): string =>
  entry.replace(/^[^:]+:(boundary\w*|\w*Gateway)$/, '$1');

async function rebuild(xml: string): Promise<string> {
  const {
    processes: [ir],
  } = await xmlToIr(xml);
  const dsl = printDsl(ir);
  expect(await validationErrors(dsl)).toEqual([]);
  return irToXml(astToIr(await parseToAst(dsl)));
}

describe.skipIf(SKIP)(
  'E2E: pins, handlers, routes and templates behave the same after the round trip',
  () => {
    let fixture: FixtureAdapter;

    beforeAll(() => {
      fixture = startFixture();
    });

    // Deploys the hand-written XML and its rebuild, each under its own key so
    // they coexist, with the extra resources in the same deployment.
    async function deployBoth(
      key: string,
      xml: string,
      extra: Record<string, string> = {},
    ): Promise<{
      keys: Record<Variant, string>;
      sources: Record<Variant, string>;
    }> {
      const sources = { original: xml, rebuilt: await rebuild(xml) };
      const keys = {} as Record<Variant, string>;
      for (const variant of ['original', 'rebuilt'] as const) {
        const deployedKey = `${key}-${variant}`;
        sources[variant] = sources[variant].replace(
          `<bpmn:process id="${key}"`,
          `<bpmn:process id="${deployedKey}"`,
        );
        await deployFiles(fixture, deployedKey, {
          [`${deployedKey}.bpmn`]: sources[variant],
          ...extra,
        });
        keys[variant] = deployedKey;
      }
      return { keys, sources };
    }

    async function variablesOf(
      processInstanceId: string,
    ): Promise<Record<string, unknown>> {
      return Object.fromEntries(
        (await historicVariables(fixture, processInstanceId)).map((v) => [
          v.name,
          v.value,
        ]),
      );
    }

    async function runToEnd(
      key: string,
      variables: Record<string, unknown> = {},
    ): Promise<{ variables: Record<string, unknown>; trace: string[] }> {
      const { processInstanceId } = await fixture.startProcess(key, variables);
      expect(await waitUntilFinished(fixture, processInstanceId)).toBe(true);
      return {
        variables: await variablesOf(processInstanceId),
        trace: (await activitiesByStart(fixture, processInstanceId))
          .map(withoutMintedId)
          .sort(),
      };
    }

    const same = <T>(expected: T): Record<Variant, T> => ({
      original: expected,
      rebuilt: expected,
    });

    it(
      'a case call runs its case and passes variables in and out after the round trip',
      async () => {
        const caseKey = `claim-review-${unique()}`;
        const original = definitions(
          processXml(
            'case-call',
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
          ),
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
        const { keys } = await deployBoth('case-call', original, {
          'claim-review.cmmn': cmmn,
        });

        const outcomes = {} as Record<Variant, unknown>;
        for (const variant of ['original', 'rebuilt'] as const) {
          const { processInstanceId } = await fixture.startProcess(
            keys[variant],
            { claimId: 'C-1' },
          );
          const caseTask = await caseTaskOf(fixture, processInstanceId);
          const seenByCase = (await taskScope(fixture, caseTask.id)).variables;
          await fixture.completeTask(caseTask.id, { verdict: 'approved' });
          expect(await waitUntilFinished(fixture, processInstanceId)).toBe(
            true,
          );
          outcomes[variant] = {
            caseSaw: seenByCase.claimId,
            variables: await variablesOf(processInstanceId),
          };
        }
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
          definitions(
            processXml(
              calleeKey,
              `    <bpmn:startEvent id="Start" />
${script('Mark', `execution.setVariable('marker', '${marker}')`)}
    <bpmn:endEvent id="End" />
${flow('Start', 'Mark')}
${flow('Mark', 'End')}`,
            ),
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
          definitions(
            processXml(
              'tenant-call',
              `    <bpmn:startEvent id="Start" />
    <bpmn:callActivity id="Bill" name="Bill" calledElement="${calleeKey}" operaton:calledElementBinding="latest"${tenantId === undefined ? '' : ` operaton:calledElementTenantId="${tenantId}"`}>
      <bpmn:extensionElements>
        <operaton:out source="marker" target="marker" />
      </bpmn:extensionElements>
    </bpmn:callActivity>
    <bpmn:endEvent id="End" />
${flow('Start', 'Bill')}
${flow('Bill', 'End')}`,
            ),
          );

        const pinned = await deployBoth('tenant-call', caller(tenant));
        expect({
          original: (await runToEnd(pinned.keys.original)).variables,
          rebuilt: (await runToEnd(pinned.keys.rebuilt)).variables,
        }).toEqual(same({ marker: 'acme' }));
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
            'callee.bpmn': definitions(
              processXml(
                calleeKey,
                `    <bpmn:startEvent id="Start" />
${script('Mark', `execution.setVariable('marker', '${marker}')`)}
    <bpmn:endEvent id="End" />
${flow('Start', 'Mark')}
${flow('Mark', 'End')}`,
                ` operaton:versionTag="${tag}"`,
              ),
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
        const caller = definitions(
          processXml(
            'tag-call',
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
          ),
        );

        const { keys } = await deployBoth('tag-call', caller);
        expect({
          original: (await runToEnd(keys.original, { amount: 5 })).variables,
          rebuilt: (await runToEnd(keys.rebuilt, { amount: 5 })).variables,
        }).toEqual(same({ amount: 5, marker: 'first', score: 'first' }));
      },
      DEPLOY_TIMEOUT_MS,
    );

    it(
      'an error boundary on an event sub-process catches an error its handler throws after the round trip',
      async () => {
        const original = definitions(
          processXml(
            'handler-boundary',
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
          ),
          `  <bpmn:error id="Err_Work" name="Work" errorCode="WORK_FAILED" />
  <bpmn:error id="Err_Charge" name="Charge" errorCode="CHARGE_FAILED" />
`,
        );

        const { keys } = await deployBoth('handler-boundary', original);
        const traceOf = async (
          key: string,
          failCharge: boolean,
        ): Promise<string[]> => (await runToEnd(key, { failCharge })).trace;
        const outcomes = {} as Record<Variant, unknown>;
        for (const variant of ['original', 'rebuilt'] as const) {
          outcomes[variant] = {
            handlerFails: await traceOf(keys[variant], true),
            handlerSucceeds: await traceOf(keys[variant], false),
          };
        }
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
        const original = definitions(
          processXml(
            'thrown-connector',
            `    <bpmn:startEvent id="Start" />
    <bpmn:intermediateThrowEvent id="Notify" name="Notify">
      ${connector('Notify', 'notifyStatus')}
    </bpmn:intermediateThrowEvent>
    <bpmn:endEvent id="Close" name="Close">
      ${connector('Close', 'closeStatus')}
    </bpmn:endEvent>
${flow('Start', 'Notify')}
${flow('Notify', 'Close')}`,
          ),
        );

        const { keys } = await deployBoth('thrown-connector', original);
        expect({
          original: await runToEnd(keys.original),
          rebuilt: await runToEnd(keys.rebuilt),
        }).toEqual(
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
        const original = definitions(
          processXml(
            'template-field',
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
          ),
        );

        const { keys } = await deployBoth('template-field', original);
        expect({
          original: (await runToEnd(keys.original, { name: 'Ada' })).variables,
          rebuilt: (await runToEnd(keys.rebuilt, { name: 'Ada' })).variables,
        }).toEqual(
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
        const original = definitions(
          processXml(
            'single-token-join',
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
          ),
        );

        const { keys } = await deployBoth('single-token-join', original);
        const traces = {} as Record<Variant, unknown>;
        for (const variant of ['original', 'rebuilt'] as const) {
          traces[variant] = {
            big: (await runToEnd(keys[variant], { amount: 150 })).trace,
            small: (await runToEnd(keys[variant], { amount: 50 })).trace,
          };
        }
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
        const original = definitions(
          processXml(
            'stopped-branches',
            `    <bpmn:startEvent id="Start" />
    <bpmn:parallelGateway id="Fork" name="Fork" />
    <bpmn:serviceTask id="Notify" name="Notify" operaton:class="${LOG_DELEGATE}" />
    <bpmn:userTask id="Review" name="Review" />
${flow('Start', 'Fork')}
${flow('Fork', 'Notify')}
${flow('Fork', 'Review')}`,
          ),
        );

        const { keys, sources } = await deployBoth(
          'stopped-branches',
          original,
        );
        const count = (xml: string, element: string): number =>
          xml.split(`<bpmn:${element} `).length - 1;
        expect(
          (['original', 'rebuilt'] as const).map((variant) => [
            count(sources[variant], 'endEvent'),
            count(sources[variant], 'parallelGateway'),
          ]),
        ).toEqual([
          [0, 1],
          [0, 1],
        ]);

        const traces = {} as Record<Variant, string[]>;
        for (const variant of ['original', 'rebuilt'] as const) {
          const { processInstanceId } = await fixture.startProcess(
            keys[variant],
          );
          await fixture.completeTask(
            await waitForTaskId(fixture, processInstanceId, 'Review'),
          );
          expect(await waitUntilFinished(fixture, processInstanceId)).toBe(
            true,
          );
          traces[variant] = (
            await activitiesByStart(fixture, processInstanceId)
          )
            .map(withoutMintedId)
            .sort();
        }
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
        const original = definitions(
          processXml(
            'step-routes',
            `    <bpmn:startEvent id="Start" />
    <bpmn:serviceTask id="Check" name="Check" operaton:class="${LOG_DELEGATE}" default="Flow_Check_Book" />
${route('Approve')}
${route('Notify')}
${route('Book')}
${flow('Start', 'Check')}
${flow('Check', 'Approve', '${amount &gt; 1000}')}
${flow('Check', 'Notify', '${vip}')}
${flow('Check', 'Book')}`,
          ),
        );

        const { keys, sources } = await deployBoth('step-routes', original);
        expect(sources.rebuilt).not.toMatch(/Gateway/);
        const traces = {} as Record<Variant, string[]>;
        for (const variant of ['original', 'rebuilt'] as const) {
          traces[variant] = (await runToEnd(keys[variant], variables)).trace;
        }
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
