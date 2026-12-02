// A saga drawn the way a modeler draws it links each undo activity to its step
// through a boundary event and an association. Each journey deploys such a
// hand-written original and its rebuild (import, print, parse and validate the
// printed source, compile, export) under one key, runs each to its outcome, and
// compares which undo steps the engine ran and in what order.

import { describe, it, expect, beforeAll } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  astToIr,
  irToXml,
  UnsupportedEventFeatureError,
  xmlToIr,
} from '@bpmn-script/transform';

import { buildExample, startFixture } from '../fixtures/index.js';
import type { FixtureAdapter } from '../fixtures/index.js';
import {
  DEPLOY_TIMEOUT_MS,
  dslPath,
  SKIP_DOCKER as SKIP,
} from '../helpers/e2e-fixture.js';
import {
  activityIdsByStart,
  deployFiles,
  waitUntilFinished,
} from '../helpers/engine-rest.js';
import { parseToAst, printDsl, validationErrors } from '../helpers/pipeline.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = resolve(__dirname, '../../out/compensation-steps');

const NAMESPACES = `xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
                  xmlns:operaton="http://operaton.org/schema/1.0/bpmn"
                  targetNamespace="http://example.com/compensation-steps"`;

function definitions(key: string, body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions ${NAMESPACES}>
  <bpmn:process id="${key}" isExecutable="true" operaton:historyTimeToLive="P1D">
${body}
  </bpmn:process>
</bpmn:definitions>
`;
}

// A task with its compensation boundary and undo task. Both sleep: the engine
// orders undo steps by the millisecond each step completed in and runs them
// one after another, so steps that finish in the same millisecond have no
// defined order. `repeated` makes it a sequential multi-instance task of that
// cardinality.
function step(id: string, repeated?: number): string {
  const loop =
    repeated === undefined
      ? ''
      : `<bpmn:multiInstanceLoopCharacteristics isSequential="true"><bpmn:loopCardinality xsi:type="bpmn:tFormalExpression">${repeated}</bpmn:loopCardinality></bpmn:multiInstanceLoopCharacteristics>`;
  return `    <bpmn:scriptTask id="${id}" scriptFormat="groovy">${loop}<bpmn:script>Thread.sleep(25)</bpmn:script></bpmn:scriptTask>
    <bpmn:boundaryEvent id="On${id}" attachedToRef="${id}"><bpmn:compensateEventDefinition /></bpmn:boundaryEvent>
    <bpmn:scriptTask id="Undo${id}" isForCompensation="true" scriptFormat="groovy"><bpmn:script>Thread.sleep(25)</bpmn:script></bpmn:scriptTask>`;
}

// Artifacts follow the flow elements of their container.
const link = (id: string): string =>
  `    <bpmn:association id="Link${id}" associationDirection="One" sourceRef="On${id}" targetRef="Undo${id}" />`;

const chain = (...ids: string[]): string =>
  ids
    .slice(1)
    .map(
      (to, i) =>
        `    <bpmn:sequenceFlow id="Flow_${ids[i]}_${to}" sourceRef="${ids[i]}" targetRef="${to}" />`,
    )
    .join('\n');

const THROW = (activityRef?: string): string =>
  `    <bpmn:intermediateThrowEvent id="Compensate">
      <bpmn:compensateEventDefinition${activityRef === undefined ? '' : ` activityRef="${activityRef}"`} />
    </bpmn:intermediateThrowEvent>`;

const START = '    <bpmn:startEvent id="Start" />';
const END = '    <bpmn:endEvent id="End" />';

// Three steps, then a throw that undoes whatever finished.
const SAGA = definitions(
  'saga-process',
  [
    START,
    step('BookCar'),
    step('BookHotel'),
    step('BookFlight'),
    THROW(),
    END,
    chain('Start', 'BookCar', 'BookHotel', 'BookFlight', 'Compensate', 'End'),
    ...['BookCar', 'BookHotel', 'BookFlight'].map(link),
  ].join('\n'),
);

const REPEATED = definitions(
  'saga-repeated',
  [
    START,
    step('Reserve', 3),
    THROW(),
    END,
    chain('Start', 'Reserve', 'Compensate', 'End'),
    link('Reserve'),
  ].join('\n'),
);

const TARGETED = definitions(
  'saga-targeted',
  [
    START,
    step('BookCar'),
    step('BookHotel'),
    step('BookFlight'),
    THROW('BookHotel'),
    END,
    chain('Start', 'BookCar', 'BookHotel', 'BookFlight', 'Compensate', 'End'),
    ...['BookCar', 'BookHotel', 'BookFlight'].map(link),
  ].join('\n'),
);

// A transaction whose cancel end fires after one step finished.
const ATTEMPT = definitions(
  'saga-attempt',
  `${START}
    <bpmn:transaction id="Attempt">
      <bpmn:startEvent id="AttemptStart" />
${step('Hold')}
      <bpmn:endEvent id="GiveUp"><bpmn:cancelEventDefinition /></bpmn:endEvent>
${chain('AttemptStart', 'Hold', 'GiveUp')}
${link('Hold')}
    </bpmn:transaction>
    <bpmn:boundaryEvent id="OnAttempt" attachedToRef="Attempt"><bpmn:cancelEventDefinition /></bpmn:boundaryEvent>
    <bpmn:task id="Apologize" />
    <bpmn:endEvent id="Cancelled" />
${END}
${chain('Start', 'Attempt', 'End')}
${chain('OnAttempt', 'Apologize', 'Cancelled')}`,
);

// A sub-process with its own undo block that also carries a compensation
// boundary without a handler.
const BARE_BOUNDARY = definitions(
  'saga-bare-boundary',
  `${START}
    <bpmn:subProcess id="Trip">
      <bpmn:startEvent id="TripStart" />
      <bpmn:scriptTask id="BookTrip" scriptFormat="groovy"><bpmn:script>Thread.sleep(25)</bpmn:script></bpmn:scriptTask>
      <bpmn:endEvent id="TripEnd" />
${chain('TripStart', 'BookTrip', 'TripEnd')}
      <bpmn:subProcess id="TripReversal" triggeredByEvent="true">
        <bpmn:startEvent id="ReversalStart"><bpmn:compensateEventDefinition /></bpmn:startEvent>
        <bpmn:scriptTask id="UndoTrip" scriptFormat="groovy"><bpmn:script>Thread.sleep(25)</bpmn:script></bpmn:scriptTask>
        <bpmn:endEvent id="ReversalEnd" />
${chain('ReversalStart', 'UndoTrip', 'ReversalEnd')}
      </bpmn:subProcess>
    </bpmn:subProcess>
    <bpmn:boundaryEvent id="OnTrip" attachedToRef="Trip"><bpmn:compensateEventDefinition /></bpmn:boundaryEvent>
${THROW()}
${END}
${chain('Start', 'Trip', 'Compensate', 'End')}`,
);

// A sub-process with two undo blocks.
const TWO_UNDO_BLOCKS = definitions(
  'saga-two-undo-blocks',
  `${START}
    <bpmn:subProcess id="Trip">
      <bpmn:startEvent id="TripStart" />
      <bpmn:endEvent id="TripEnd" />
${chain('TripStart', 'TripEnd')}
${['First', 'Second']
  .map(
    (
      name,
    ) => `      <bpmn:subProcess id="${name}Reversal" triggeredByEvent="true">
        <bpmn:startEvent id="${name}Start"><bpmn:compensateEventDefinition /></bpmn:startEvent>
        <bpmn:endEvent id="${name}End" />
${chain(`${name}Start`, `${name}End`)}
      </bpmn:subProcess>`,
  )
  .join('\n')}
    </bpmn:subProcess>
${END}
${chain('Start', 'Trip', 'End')}`,
);

async function rebuild(xml: string): Promise<string> {
  const {
    processes: [ir],
  } = await xmlToIr(xml);
  const dsl = printDsl(ir);
  expect(await validationErrors(dsl)).toEqual([]);
  return irToXml(astToIr(await parseToAst(dsl)));
}

const isUndoOrOutcome = (id: string): boolean =>
  id.startsWith('Undo') || id === 'Apologize' || id === 'Cancelled';

describe.skipIf(SKIP)(
  'E2E: a rebuilt per-step saga compensates like its original',
  () => {
    let fixture: FixtureAdapter;

    beforeAll(() => {
      fixture = startFixture();
      mkdirSync(OUT_DIR, { recursive: true });
    }, DEPLOY_TIMEOUT_MS);

    async function deploy(xml: string, name: string): Promise<void> {
      const xmlPath = resolve(OUT_DIR, `${name}.bpmn`);
      writeFileSync(xmlPath, xml);
      const { deploymentId } = await fixture.deploy(xmlPath, name);
      expect(deploymentId).toBeTruthy();
    }

    // Runs the original, then its rebuild, and returns the undo steps and
    // outcome each ran.
    async function runBoth(
      key: string,
      xml: string,
      variables?: Record<string, unknown>,
    ): Promise<Record<'original' | 'rebuilt', string[]>> {
      const outcomes = {} as Record<'original' | 'rebuilt', string[]>;
      for (const [variant, source] of [
        ['original', xml],
        ['rebuilt', await rebuild(xml)],
      ] as const) {
        await deploy(source, `${key}-${variant}`);
        const { processInstanceId } = await fixture.startProcess(
          key,
          variables,
        );
        expect(await waitUntilFinished(fixture, processInstanceId)).toBe(true);
        outcomes[variant] = (
          await activityIdsByStart(fixture, processInstanceId)
        ).filter(isUndoOrOutcome);
      }
      return outcomes;
    }

    it.each([
      {
        title:
          'a throw at process level runs every undo step, latest booking first',
        key: 'saga-process',
        xml: SAGA,
        undone: ['UndoBookFlight', 'UndoBookHotel', 'UndoBookCar'],
      },
      {
        title: 'a repeated step runs its undo step once per repetition',
        key: 'saga-repeated',
        xml: REPEATED,
        undone: ['UndoReserve', 'UndoReserve', 'UndoReserve'],
      },
      {
        title: 'a targeted throw runs only the undo step of its target',
        key: 'saga-targeted',
        xml: TARGETED,
        undone: ['UndoBookHotel'],
      },
      {
        title:
          'a step inside a block given up by a cancel end is undone before the cancel handler runs',
        key: 'saga-attempt',
        xml: ATTEMPT,
        undone: ['UndoHold', 'Apologize', 'Cancelled'],
      },
      {
        title:
          'a sub-process with its own undo block runs it, also beside a compensation boundary without a handler',
        key: 'saga-bare-boundary',
        xml: BARE_BOUNDARY,
        undone: ['UndoTrip'],
      },
    ])(
      '$title',
      async ({ key, xml, undone }) => {
        const outcomes = await runBoth(key, xml);
        expect(outcomes.original).toEqual(undone);
        expect(outcomes.rebuilt).toEqual(undone);
      },
      120_000,
    );

    it('two undo blocks in one sub-process are refused by Operaton and by the import alike', async () => {
      await expect(
        deployFiles(fixture, 'saga-two-undo-blocks', {
          'saga-two-undo-blocks.bpmn': TWO_UNDO_BLOCKS,
        }),
      ).rejects.toThrow(
        /HTTP 400.*multiple event subprocesses with compensation start event are not supported on the same scope/s,
      );
      const refusal = await xmlToIr(TWO_UNDO_BLOCKS).then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(refusal).toBeInstanceOf(UnsupportedEventFeatureError);
      expect((refusal as UnsupportedEventFeatureError).elementId).toBe(
        'SecondReversal',
      );
    }, 120_000);

    it('a throw written before the repeated step it targets deploys, and runs before anything is there to undo', async () => {
      const dsl = `process saga-throw-first {
  emit compensation Compensate(Book)
  service Book for 3 (expression: "\${true}")
  on Book: compensation { service UndoBook(expression: "\${true}") }
}`;
      expect(await validationErrors(dsl)).toEqual([]);
      await deploy(
        await irToXml(astToIr(await parseToAst(dsl))),
        'saga-throw-first',
      );
      const { processInstanceId } =
        await fixture.startProcess('saga-throw-first');
      expect(await waitUntilFinished(fixture, processInstanceId)).toBe(true);
      expect(
        (await activityIdsByStart(fixture, processInstanceId)).filter(
          (id) => id === 'Book' || id.startsWith('Undo'),
        ),
      ).toEqual(['Book', 'Book', 'Book']);
    }, 120_000);

    it('the travel saga example undoes its bookings when the payment is declined and none when it goes through', async () => {
      const xmlPath = resolve(OUT_DIR, 'travel-saga.bpmn');
      buildExample(dslPath('travel-saga'), xmlPath);
      const { deploymentId } = await fixture.deploy(xmlPath, 'travel-saga');
      expect(deploymentId).toBeTruthy();

      const undone: Record<string, string[]> = {};
      for (const paymentDeclined of [true, false]) {
        const { processInstanceId } = await fixture.startProcess(
          'travel-saga',
          { paymentDeclined },
        );
        expect(await waitUntilFinished(fixture, processInstanceId)).toBe(true);
        undone[String(paymentDeclined)] = (
          await activityIdsByStart(fixture, processInstanceId)
        ).filter((id) => id.startsWith('Cancel') || id.startsWith('TripC'));
      }
      // The example's undo steps are instant, so equal start times can swap
      // them; the order is pinned by the journeys above.
      undone['true'] = [...(undone['true'] ?? [])].sort();
      expect(undone).toEqual({
        true: ['CancelCar', 'CancelFlight', 'CancelHotel', 'TripCancelled'],
        false: ['TripConfirmed'],
      });
    }, 120_000);
  },
);
