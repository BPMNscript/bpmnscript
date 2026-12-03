// Its own file because `vi.mock` applies to the whole file.
import { describe, expect, test, vi } from 'vitest';

vi.mock('bpmn-auto-layout', () => ({
  layoutProcess: vi.fn(() => {
    throw new TypeError('Cannot set properties of undefined');
  }),
}));

import { compileDslToBpmn } from '../src/index.js';

describe('compileDslToBpmn: layoutProcess guard', () => {
  test('a layouter crash still compiles, without a diagram, and reports why', async () => {
    const result = await compileDslToBpmn(
      'process p { start S end E }',
      '0.0.1',
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.output).toContain('<bpmn:process');
    expect(result.output).not.toContain('bpmndi:');
    expect(result.layoutWarning).toBe(
      "'bpmn-auto-layout' failed to lay out the process: Cannot set properties of undefined",
    );
  });
});
