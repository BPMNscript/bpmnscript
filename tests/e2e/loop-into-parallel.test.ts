// A parallel gateway fires only once an execution has arrived on every
// incoming flow. A `parallel` can be entered along several flows: at the head
// of a `do` body (before the loop and on each repeat), after several `start`s,
// and after a step's routes. The compiled fork must take only one of them or
// the first run waits at it forever.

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
  startByMessage,
  waitUntilFinished,
} from '../helpers/engine-rest.js';
import { parseToAst, validationErrors } from '../helpers/pipeline.js';

const FENCE = '`'.repeat(3);

const CASES: ReadonlyArray<{
  title: string;
  key: string;
  source: string;
  start: (fixture: FixtureAdapter) => Promise<string>;
  work: string[];
}> = [
  {
    title: 'a do loop whose body opens with a parallel runs it on every pass',
    key: 'do-parallel',
    source: `process do-parallel {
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
`,
    start: async (fixture) => {
      const started = await attemptStart(fixture, 'do-parallel', { n: 0 });
      expect(started.status).toBe(200);
      return (JSON.parse(started.body) as { id: string }).id;
    },
    work: ['A', 'A', 'B', 'B', 'Count', 'Count', 'E', 'S'],
  },
  {
    title: 'a parallel after two starts runs it from the start that fired',
    key: 'starts-parallel',
    source: `process starts-parallel {
  start MessageA message("starts-parallel-a")
  start MessageB message("starts-parallel-b")
  parallel {
    { script A ${FENCE}groovy 1${FENCE} }
    { script B ${FENCE}groovy 1${FENCE} }
  }
  end E
}
`,
    start: (fixture) => startByMessage(fixture, 'starts-parallel-b'),
    work: ['A', 'B', 'E', 'MessageB'],
  },
  {
    title: 'a parallel after routes runs it from the route taken',
    key: 'routes-parallel',
    source: `process routes-parallel {
  var c: boolean
  start S
  script X ${FENCE}groovy 1${FENCE} then {
    if (c) {
      script A ${FENCE}groovy 1${FENCE}
    } else {
      script B ${FENCE}groovy 1${FENCE}
    }
  }
  parallel {
    { script C ${FENCE}groovy 1${FENCE} }
    { script D ${FENCE}groovy 1${FENCE} }
  }
  end E
}
`,
    start: async (fixture) => {
      const started = await attemptStart(fixture, 'routes-parallel', {
        c: true,
      });
      expect(started.status).toBe(200);
      return (JSON.parse(started.body) as { id: string }).id;
    },
    work: ['A', 'C', 'D', 'E', 'S', 'X'],
  },
];

describe.skipIf(SKIP)(
  'E2E: a parallel fork entered from several places',
  () => {
    let fixture: FixtureAdapter;

    beforeAll(() => {
      fixture = startFixture();
    }, DEPLOY_TIMEOUT_MS);

    it.each(CASES)(
      '$title and finishes',
      async ({ key, source, start, work }) => {
        expect(await validationErrors(source)).toEqual([]);
        const xml = await irToXml(astToIr(await parseToAst(source)));
        await deployFiles(fixture, key, { [`${key}.bpmn`]: xml });
        const id = await start(fixture);
        const finished = await waitUntilFinished(fixture, id);
        const ran = (await activityIdsByStart(fixture, id))
          .filter((a) => !a.startsWith('Gateway_') && !a.startsWith('Flow_'))
          .sort();
        expect({ finished, ran }).toEqual({ finished: true, ran: work });
      },
      DEPLOY_TIMEOUT_MS,
    );
  },
);
