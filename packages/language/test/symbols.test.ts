import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { EmptyFileSystem } from 'langium';
import { expectSymbols } from 'langium/test';
import type { DocumentSymbol } from 'vscode-languageserver-types';
import { SymbolKind } from 'vscode-languageserver-types';
import { createBpmnScriptServices } from '@bpmn-script/language';

const KIND_NAME: Record<number, string> = {};
for (const [name, value] of Object.entries(SymbolKind)) {
  if (typeof value === 'number') KIND_NAME[value] = name;
}

function flatten(symbols: DocumentSymbol[], depth: number): string[] {
  return symbols.flatMap((symbol) => [
    `${'  '.repeat(depth)}${KIND_NAME[symbol.kind]} ${symbol.name}`,
    ...flatten(symbol.children ?? [], depth + 1),
  ]);
}

// A mapping has no name, so `BookCarrier`'s mapping lines are no symbols.
const EXPECTED = [
  'Module parcel-dispatch',
  '  Constant ADDRESS_REJECTED',
  '  Constant PAYMENT_DECLINED',
  '  Constant OVERSIZED_PARCEL',
  '  Event ParcelOrdered',
  '  Function CheckAddress',
  '  Namespace PackGoods',
  '    Event PackStart',
  '    Function PickItems',
  '    Event Oversized',
  '    Function SealParcel',
  '    Event PackDone',
  '  Function ComputeShipping',
  '  Function ChargePostage',
  '  Function PrintLabel',
  '  Function BookCarrier',
  '  Function HandOverParcel',
  '  Event ParcelDispatched',
  '  Event on CheckAddress: message("AddressVerified")',
  '    Function MarkAddressVerified',
  '  Event on CheckAddress: timer("PT4H", alongside)',
  '    Function SendAddressReminder',
  '  Event on PackGoods: error(ADDRESS_REJECTED, code: c, message: m)',
  '    Function CorrectAddress',
  '    Function NotifyInsuranceDesk',
  '    Function RecordAddressFix',
  '  Event on PackGoods: escalation(OVERSIZED_PARCEL, code: e, alongside)',
  '    Function ArrangeFreight',
  '  Event on ComputeShipping: timer("PT1H", alongside)',
  '    Function NotifyShippingDelay',
  '  Event on ChargePostage: error(PAYMENT_DECLINED)',
  '    Function ReviewPayment',
  '  Event on PrintLabel: message("ExpediteRequested")',
  '    Function ExpediteShipment',
  '  Event on BookCarrier: signal("CarrierStrike")',
  '    Function BookAlternateCarrier',
  '  Event on HandOverParcel: condition(weight > 30, alongside)',
  '    Function CallForklift',
  '  Event on signal("CarrierStrike", alongside)',
  '    Event StrikeNoted',
  '    Function RecordCarrierStrike',
  '    Event StrikeRecorded',
];

const symbols = expectSymbols(
  createBpmnScriptServices(EmptyFileSystem).BpmnScript,
);

describe('document outline', () => {
  test('every element kinded, every handler named by its header and holding its steps', async () => {
    const text = readFileSync(
      new URL(
        '../../../tests/golden/boundary-events.bpmnscript',
        import.meta.url,
      ),
      'utf8',
    );
    await symbols({
      text,
      assert: (result) => expect(flatten(result, 0)).toEqual(EXPECTED),
    });
  });

  test('a named handler is listed under its name, the boundary on it under its header', async () => {
    await symbols({
      text: 'process P { user A on error H { user B } on H: timer("PT1H") { user C } }',
      assert: (result) =>
        expect(flatten(result, 0)).toEqual([
          'Module P',
          '  Function A',
          '  Event H',
          '    Function B',
          '  Event on H: timer("PT1H")',
          '    Function C',
        ]),
    });
  });

  test('a variable and a code constant are kinded by their declaration, not by the declared type', async () => {
    await symbols({
      text: 'process P { var total: number var tag: string error BAD start S end E }',
      assert: (result) =>
        expect(flatten(result, 0)).toEqual([
          'Module P',
          '  Variable total',
          '  Variable tag',
          '  Constant BAD',
          '  Event S',
          '  Event E',
        ]),
    });
  });
});
