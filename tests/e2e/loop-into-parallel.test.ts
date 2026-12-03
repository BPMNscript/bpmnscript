// A parallel gateway fires only once an execution has arrived on every
// incoming flow. A `do` body opening with a `parallel` is entered once from
// before the loop and again on each repeat, so the compiled fork must take
// only one of those flows or the first run waits at it forever.

import { describe, it, expect, beforeAll } from 'vitest';

import { astToIr, irToXml } from '@bpmn-script/transform';

import { startFixture } from '../fixtures/index.js';
import type { FixtureAdapter } from '../fixtures/index.js';
import {
  DEPLOY_TIMEOUT_MS,
  SKIP_DOCKER as SKIP,
} from '../helpers/e2e-fixture.js';
import {
  activityIdsByStart,
  attemptStart,
  deployFiles,
  waitUntilFinished,
} from '../helpers/engine-rest.js';
import { parseToAst, validationErrors } from '../helpers/pipeline.js';

const FENCE = '`'.repeat(3);

const SOURCE = `process do-parallel {
  var n: number
  start S
  do {
    parallel {
      { script A ${FENCE}groovy 1${FENCE} }
      { script B ${FENCE}groovy 1${FENCE} }
    }
    script Count ${FENCE}groovy execution.setVariable('n', n + 1)${FENCE}
  } while (n < 2)
  end E
}
`;

describe.skipIf(SKIP)('E2E: a do loop whose body opens with a parallel', () => {
  let fixture: FixtureAdapter;

  beforeAll(() => {
    fixture = startFixture();
  }, DEPLOY_TIMEOUT_MS);

  it(
    'runs the parallel branches on every pass and finishes',
    async () => {
      expect(await validationErrors(SOURCE)).toEqual([]);
      const xml = await irToXml(astToIr(await parseToAst(SOURCE)));
      await deployFiles(fixture, 'do-parallel', { 'do-parallel.bpmn': xml });
      const started = await attemptStart(fixture, 'do-parallel', { n: 0 });
      expect(started.status).toBe(200);
      const { id } = JSON.parse(started.body) as { id: string };
      const finished = await waitUntilFinished(fixture, id);
      const work = (await activityIdsByStart(fixture, id))
        .filter((a) => ['A', 'B', 'Count', 'E'].includes(a))
        .sort();
      expect({ finished, work }).toEqual({
        finished: true,
        work: ['A', 'A', 'B', 'B', 'Count', 'Count', 'E'],
      });
    },
    DEPLOY_TIMEOUT_MS,
  );
});
