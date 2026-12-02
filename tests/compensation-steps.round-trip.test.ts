import { it, expect, describe, beforeAll } from 'vitest';

import { astToIr, irToXml, xmlToIr } from '@bpmn-script/transform';
import type { BpmnDocument, ImportWarning } from '@bpmn-script/transform';

import { compareDocuments } from './helpers/model-equivalence.js';
import type { ModelReport } from './helpers/model-equivalence.js';
import { parseToAst, printDsl, validate } from './helpers/pipeline.js';
import { roundTripFixture } from './helpers/round-trip-fixture.js';

roundTripFixture('compensation-steps', {
  importPath: true,
  recompile: 'clean',
});

const flow = (from: string, to: string): string =>
  `    <bpmn:sequenceFlow id="Flow_${from}_${to}" sourceRef="${from}" targetRef="${to}" />`;
const chain = (...ids: string[]): string =>
  ids
    .slice(1)
    .map((to, i) => flow(ids[i], to))
    .join('\n');
const undo = (id: string, host: string): string =>
  `    <bpmn:boundaryEvent id="${id}" attachedToRef="${host}">
      <bpmn:compensateEventDefinition />
    </bpmn:boundaryEvent>`;
const handler = (id: string): string =>
  `    <bpmn:serviceTask id="${id}" isForCompensation="true" operaton:class="com.example.${id}Delegate" />`;
const association = (boundary: string, target: string): string =>
  `    <bpmn:association id="Association_${boundary}" associationDirection="One" sourceRef="${boundary}" targetRef="${target}" />`;

// The shape Camunda Modeler writes: handlers sit beside their step without a
// flow, every association lives in the process artifacts (also the ones whose
// handler is inside the sub-process or the transaction), the repeated step
// keeps its association at its own level, the sub-process with its own undo
// block also carries a compensation boundary without a handler, and the throws
// sit in an event sub-process.
const MODELER_SAGA = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:operaton="http://operaton.org/schema/1.0/bpmn" id="Definitions_modeler_saga" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:error id="Error_Failure" name="Failure" errorCode="FAILURE" />
  <bpmn:process id="modeler-saga" isExecutable="true" operaton:historyTimeToLive="P30D">
    <bpmn:startEvent id="Begin" />
    <bpmn:serviceTask id="BookCar" operaton:class="com.example.BookCarDelegate" />
${undo('UndoCar', 'BookCar')}
${handler('CancelCar')}
    <bpmn:subProcess id="Trip">
      <bpmn:startEvent id="TripBegin" />
      <bpmn:serviceTask id="BookHotel" operaton:class="com.example.BookHotelDelegate" />
${undo('UndoHotel', 'BookHotel')}
${handler('ReleaseHotel')}
      <bpmn:endEvent id="TripEnd" />
${chain('TripBegin', 'BookHotel', 'TripEnd')}
      <bpmn:subProcess id="ReturnTrip" triggeredByEvent="true" isForCompensation="true">
        <bpmn:startEvent id="UndoTripStart">
          <bpmn:compensateEventDefinition />
        </bpmn:startEvent>
        <bpmn:serviceTask id="RefundTrip" operaton:class="com.example.RefundTripDelegate" />
        <bpmn:endEvent id="UndoTripEnd" />
${chain('UndoTripStart', 'RefundTrip', 'UndoTripEnd')}
      </bpmn:subProcess>
    </bpmn:subProcess>
${undo('UndoTrip', 'Trip')}
    <bpmn:serviceTask id="ReserveSeats" operaton:class="com.example.ReserveSeatsDelegate">
      <bpmn:multiInstanceLoopCharacteristics>
        <bpmn:loopCardinality>3</bpmn:loopCardinality>
      </bpmn:multiInstanceLoopCharacteristics>
    </bpmn:serviceTask>
${undo('UndoSeats', 'ReserveSeats')}
${handler('ReleaseSeats')}
    <bpmn:transaction id="Pay">
      <bpmn:startEvent id="PayBegin" />
      <bpmn:serviceTask id="ChargeCard" operaton:class="com.example.ChargeCardDelegate" />
      <bpmn:endEvent id="PayEnd" />
${chain('PayBegin', 'ChargeCard', 'PayEnd')}
    </bpmn:transaction>
${undo('UndoPay', 'Pay')}
${handler('RefundCard')}
    <bpmn:endEvent id="Done" />
${chain('Begin', 'BookCar', 'Trip', 'ReserveSeats', 'Pay', 'Done')}
    <bpmn:subProcess id="OnFailure" triggeredByEvent="true">
      <bpmn:startEvent id="CaughtFailure">
        <bpmn:errorEventDefinition errorRef="Error_Failure" />
      </bpmn:startEvent>
      <bpmn:intermediateThrowEvent id="UndoCarOnly">
        <bpmn:compensateEventDefinition activityRef="BookCar" waitForCompletion="false" />
      </bpmn:intermediateThrowEvent>
      <bpmn:endEvent id="UndoAll">
        <bpmn:compensateEventDefinition waitForCompletion="true" />
      </bpmn:endEvent>
${chain('CaughtFailure', 'UndoCarOnly', 'UndoAll')}
    </bpmn:subProcess>
${association('UndoCar', 'CancelCar')}
${association('UndoHotel', 'ReleaseHotel')}
${association('UndoSeats', 'ReleaseSeats')}
${association('UndoPay', 'RefundCard')}
  </bpmn:process>
</bpmn:definitions>`;

const waitDropped: ImportWarning = {
  elementId: 'UndoCarOnly',
  category: 'unmappedConstruct',
  message:
    `'waitForCompletion="false"' on 'UndoCarOnly' was not imported\n` +
    'note: Operaton always waits for the compensation to finish',
};

describe('a modeler-drawn saga with associations', () => {
  let original: BpmnDocument;
  let warnings: ImportWarning[];
  let dsl: string;
  let rebuiltXml: string;
  let report: ModelReport;

  beforeAll(async () => {
    const imported = await xmlToIr(MODELER_SAGA);
    original = imported.processes;
    warnings = imported.warnings;
    dsl = printDsl(original[0]);
    rebuiltXml = await irToXml([astToIr(await parseToAst(dsl))[0]]);
    report = compareDocuments(original, (await xmlToIr(rebuiltXml)).processes);
  });

  it('imports, prints and rebuilds equivalent', async () => {
    expect(warnings).toEqual([waitDropped]);
    expect((await validate(dsl)).diagnostics, dsl).toEqual([]);
    expect(report).toEqual({
      level: 'same',
      normalizations: [
        {
          names: ['synthesized-ids'],
          elements: [
            'modeler-saga/Boundary_BookCar_compensation',
            'modeler-saga/Boundary_Pay_compensation',
            'modeler-saga/Boundary_ReserveSeats_compensation',
            'modeler-saga/Boundary_Trip_compensation',
            'modeler-saga/EventSubProcess_modeler-saga_10',
            'modeler-saga/OnFailure',
            'modeler-saga/Trip/Boundary_BookHotel_compensation',
            'modeler-saga/Trip/EventSubProcess_modeler-saga_2_4',
            'modeler-saga/Trip/ReturnTrip',
            'modeler-saga/Trip/UndoHotel',
            'modeler-saga/UndoCar',
            'modeler-saga/UndoPay',
            'modeler-saga/UndoSeats',
            'modeler-saga/UndoTrip',
          ],
        },
        {
          names: ['element-order'],
          elements: ['modeler-saga', 'modeler-saga/Trip'],
        },
        {
          names: ['derived-name'],
          elements: [
            'modeler-saga',
            'modeler-saga/BookCar',
            'modeler-saga/CancelCar',
            'modeler-saga/Pay',
            'modeler-saga/Pay/ChargeCard',
            'modeler-saga/RefundCard',
            'modeler-saga/ReleaseSeats',
            'modeler-saga/ReserveSeats',
            'modeler-saga/Trip',
            'modeler-saga/Trip/BookHotel',
            'modeler-saga/Trip/EventSubProcess_[trigger:compensation]_[code:<compensation>]_[interrupting]/RefundTrip',
            'modeler-saga/Trip/ReleaseHotel',
          ],
        },
      ],
      differences: [],
    });
  });

  it('keeps the engine structure: flow-less handlers, one association each from their step', () => {
    const handlers = [
      ...rebuiltXml.matchAll(
        /<bpmn:\w+ id="(\w+)"[^>]*isForCompensation="true"/g,
      ),
    ].map((m) => m[1]);
    const associations = Object.fromEntries(
      [
        ...rebuiltXml.matchAll(
          /<bpmn:association [^>]*sourceRef="(\w+)" targetRef="(\w+)"/g,
        ),
      ].map((m) => [m[2], m[1]]),
    );
    const boundaryHost = Object.fromEntries(
      [
        ...rebuiltXml.matchAll(
          /<bpmn:boundaryEvent id="(\w+)" [^>]*attachedToRef="(\w+)"/g,
        ),
      ].map((m) => [m[1], m[2]]),
    );
    const flowEnds = [
      ...rebuiltXml.matchAll(
        /<bpmn:sequenceFlow [^>]*(?:sourceRef|targetRef)="(\w+)"/g,
      ),
    ].map((m) => m[1]);

    expect(handlers.sort()).toEqual(
      ['CancelCar', 'RefundCard', 'ReleaseHotel', 'ReleaseSeats'].sort(),
    );
    expect(flowEnds.filter((id) => handlers.includes(id))).toEqual([]);
    const hostOf = (handlerId: string): string =>
      boundaryHost[associations[handlerId]];
    expect(
      Object.fromEntries(Object.keys(associations).map((h) => [h, hostOf(h)])),
    ).toEqual({
      CancelCar: 'BookCar',
      ReleaseHotel: 'BookHotel',
      ReleaseSeats: 'ReserveSeats',
      RefundCard: 'Pay',
    });
  });
});
