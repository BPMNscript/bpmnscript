import { describe, it, expect, vi } from 'vitest';

// Mocked rather than provoking the library's real crash: this file only needs
// `irToXml` to see some throw and wrap it.
vi.mock('bpmn-auto-layout', () => ({
  layoutProcess: vi.fn(() => {
    throw new TypeError('Cannot set properties of undefined');
  }),
}));

import { irToXml } from '../src/ir-to-xml.js';
import { LayoutError } from '../src/errors.js';
import {
  boundaryEvent,
  chainedSub,
  minimalProcess,
} from './helpers/ir-fixtures.js';

describe('irToXml: layoutProcess guard', () => {
  // The pre-layout document of a process holding a sub-process carries the
  // bounds-less expansion hint, which must not survive into the fallback.
  it('wraps a layoutProcess throw in LayoutError carrying the document without its diagram', async () => {
    const err = await irToXml([
      minimalProcess([chainedSub('Sub', [{ kind: 'task', id: 'Sub_X' }])]),
    ]).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(LayoutError);
    const { message, xml } = err as LayoutError;
    expect(message).toContain('Cannot set properties of undefined');
    expect(xml).toContain('<bpmn:subProcess');
    expect(xml).not.toContain('bpmndi:');
  });

  // The layout input draws the association as a flow; the fallback must not.
  it('falls back to the written association, without the flow the layout input draws instead', async () => {
    const err = await irToXml([
      minimalProcess([
        { kind: 'task', id: 'Host' },
        { kind: 'task', id: 'Undo' },
        {
          ...boundaryEvent('B', 'Host', { kind: 'compensation' }),
          compensationHandler: 'Undo',
        },
      ]),
    ]).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(LayoutError);
    const { xml } = err as LayoutError;
    expect(
      [...xml.matchAll(/<bpmn:(association|sequenceFlow)\b[^>]*>/g)].map(
        (m) => m[0],
      ),
    ).toEqual([
      '<bpmn:association id="Association_B" associationDirection="One" sourceRef="B" targetRef="Undo" />',
    ]);
    expect(xml).not.toContain('bpmndi:');
  });
});
