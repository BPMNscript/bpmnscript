// A statement may carry a container's terminal id only where the compiler
// mints no such terminal, so the written document never holds a duplicate id.

import { describe, expect, it } from 'vitest';

import { astToIr, irToXml } from '@bpmn-script/transform';

import { parseToAst, validationErrors } from './helpers/pipeline.js';

describe('a name matching an unminted terminal compiles to unique ids', () => {
  it.each([
    [
      'an authored end named like the implicit end',
      'process P { user A end EndEvent_P }',
      'EndEvent_P',
    ],
    [
      'an authored start named like the implicit start',
      'process P { start StartEvent_P user A end F }',
      'StartEvent_P',
    ],
    [
      'a subprocess end named like the subprocess implicit end',
      'process P { subprocess S { user A end EndEvent_S } end F }',
      'EndEvent_S',
    ],
  ])('%s', async (_title, source, authoredId) => {
    expect(await validationErrors(source)).toEqual([]);

    const xml = await irToXml(astToIr(await parseToAst(source)));
    const ids = [...xml.matchAll(/<bpmn:\w+ id="([^"]+)"/g)].map((m) => m[1]);

    expect(ids.filter((id) => id === authoredId)).toEqual([authoredId]);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
