// A file of several executable processes through every stage, in both
// directions, compared process by process.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { astToIr, irToDsl, irToXml, xmlToIr } from '@bpmn-script/transform';
import type { ImportWarning } from '@bpmn-script/transform';

import { compareDocuments } from './helpers/model-equivalence.js';
import type { AppliedNormalization } from './helpers/model-equivalence.js';
import { parseToAst, validate } from './helpers/pipeline.js';

const FIXTURES = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures');

const unmapped = (elementId: string, message: string): ImportWarning => ({
  elementId,
  category: 'unmappedConstruct',
  message,
});

// The ids a fixture hand-writes for its flows, and the ones the compiler
// derives from the step names, which `synthesized-ids` makes meet.
const synthesizedIds = (...elements: string[]): AppliedNormalization[] => [
  { names: ['synthesized-ids'], elements },
];

interface Row {
  title: string;
  file: string;
  processIds: string[];
  warnings: ImportWarning[];
  /** Collaborations and `bpmn:process` elements in the compiled file. */
  compiled: { collaborations: number; processes: number };
  normalizations: AppliedNormalization[];
  dsl: string;
}

const ROWS: Row[] = [
  {
    title:
      'two pools of a collaboration, one named apart from its process, joined by a message flow',
    file: 'two-pools.bpmn',
    processIds: ['order-fulfilment', 'billing'],
    warnings: [
      {
        elementId: 'order-fulfilment',
        category: 'rewritten',
        message:
          "the file's 'camunda' namespace was read as the 'operaton' namespace\n" +
          "note: 'BpmnParse.OPERATON_BPMN_EXTENSIONS_NS' falls back to the 'camunda' URI wherever the 'operaton' spelling is absent\n" +
          "note: the rebuilt document carries 'operaton:' alone",
      },
      unmapped(
        'Participant_Billing',
        "pool 'Accounting' (Participant_Billing) was not imported\n" +
          "note: it names the imported process 'billing'\n" +
          "note: 'BpmnParse.parseCollaboration' records it for the diagram alone\n" +
          'note: the rebuilt pool is named after the process',
      ),
      unmapped(
        'Flow_Confirmed',
        "message flow 'Flow_Confirmed' from 'Announce' to 'OrderConfirmed' was not imported\n" +
          "note: 'BpmnParse' reads no message flow, so the process runs the same without it",
      ),
    ],
    compiled: { collaborations: 1, processes: 2 },
    normalizations: synthesizedIds(
      'billing/Flow_Invoice_PaymentRefused',
      'billing/Flow_OrderConfirmed_Invoice',
      'billing/Flow_d',
      'billing/Flow_e',
      'order-fulfilment/Flow_Announce_OrderRefused',
      'order-fulfilment/Flow_Confirm_Announce',
      'order-fulfilment/Flow_OrderPlaced_Confirm',
      'order-fulfilment/Flow_a',
      'order-fulfilment/Flow_b',
      'order-fulfilment/Flow_c',
    ),
    dsl: `process order-fulfilment {
  error PAYMENT_REFUSED(message: "The payment was refused")
  start OrderPlaced
  user Confirm(label: "Confirm the order", assignee: "demo")
  emit message Announce("OrderConfirmed", class: "com.example.orders.AnnounceDelegate")
  throw error OrderRefused(PAYMENT_REFUSED)
}

process billing {
  error PAYMENT_REFUSED(message: "The payment was refused")
  start OrderConfirmed message("OrderConfirmed")
  user Invoice(label: "Send the invoice", assignee: "demo")
  throw error PaymentRefused(PAYMENT_REFUSED)
}
`,
  },
  {
    title:
      'three processes without a collaboration calling their siblings, beside a non-executable fourth',
    file: 'three-processes.bpmn',
    processIds: ['intake', 'screening', 'archive'],
    warnings: [
      unmapped(
        'sketch',
        "process 'sketch' is not marked executable and was not imported\n" +
          "note: 'BpmnParse.parseProcessDefinitions' does not deploy it either",
      ),
    ],
    compiled: { collaborations: 1, processes: 3 },
    normalizations: synthesizedIds(
      'archive/Flow_ArchiveStarted_Store',
      'archive/Flow_Store_ArchiveDone',
      'archive/Flow_f',
      'archive/Flow_g',
      'intake/Flow_Archive_Filed',
      'intake/Flow_Received_Screen',
      'intake/Flow_Screen_Archive',
      'intake/Flow_a',
      'intake/Flow_b',
      'intake/Flow_c',
      'screening/Flow_Check_ScreeningDone',
      'screening/Flow_ScreeningStarted_Check',
      'screening/Flow_d',
      'screening/Flow_e',
    ),
    dsl: `process intake {
  start Received
  call Screen(label: "Screen the request", process: "screening", binding: deployment)
  call Archive(label: "Archive the request", process: "archive")
  end Filed
}

process screening {
  start ScreeningStarted
  user Check(label: "Check the request", assignee: "demo")
  end ScreeningDone
}

process archive {
  start ArchiveStarted
  user Store(label: "Store the request", assignee: "demo")
  end ArchiveDone
}
`,
  },
];

const countOf = (xml: string, tag: string): number =>
  xml.match(new RegExp(`<bpmn:${tag}[ >]`, 'g'))?.length ?? 0;

describe('a file with several executable processes round-trips equivalent, process by process', () => {
  it.each(ROWS)(
    '$title',
    async ({ file, processIds, warnings, compiled, normalizations, dsl }) => {
      const original = await xmlToIr(
        readFileSync(resolve(FIXTURES, file), 'utf-8'),
      );
      expect([original.processes.map((p) => p.id), original.warnings]).toEqual([
        processIds,
        warnings,
      ]);

      // XML -> DSL -> XML
      const printed = irToDsl(original.processes);
      expect(printed).toEqual({ source: dsl, warnings: [] });
      expect((await validate(dsl)).diagnostics).toEqual([]);
      const lowered = astToIr(await parseToAst(dsl));
      const xml = await irToXml(lowered);
      expect([countOf(xml, 'collaboration'), countOf(xml, 'process')]).toEqual([
        compiled.collaborations,
        compiled.processes,
      ]);
      const rebuilt = await xmlToIr(xml);
      expect(rebuilt.processes.map((p) => p.id)).toEqual(processIds);
      const forward = compareDocuments(original.processes, rebuilt.processes);
      expect([
        forward.level,
        forward.differences,
        forward.normalizations,
      ]).toEqual(['same', [], normalizations]);

      // DSL -> XML -> DSL
      const backward = compareDocuments(lowered, rebuilt.processes);
      expect([
        backward.level,
        backward.differences,
        backward.normalizations,
      ]).toEqual(['same', [], []]);
      expect(irToDsl(rebuilt.processes).source).toBe(dsl);
    },
  );
});
