import { describe, expect, it } from 'vitest';

import { changesAJoin, isAlwaysTaken } from '../src/route-semantics.js';
import type { FlowContainer, FlowElement } from '../src/ir/types.js';

const NBSP = ' ';

describe('which conditions the engine always takes', () => {
  it.each<
    [
      title: string,
      condition: Parameters<typeof isAlwaysTaken>[0],
      taken: boolean,
    ]
  >([
    ['no condition', undefined, true],
    ['the constant true', '${true}', true],
    ['the constant true behind the other opener', '#{true}', true],
    ['the constant true with inner spaces', '${ true }', true],
    ['the constant true in parentheses', '${(true)}', true],
    ['the constant true padded with newlines', '\n ${true}\n', true],
    ['the constant false', '${false}', false],
    ['a variable', '${c}', false],
    ['a comparison', '${true == c}', false],
    ['the word true without a template', 'true', false],
    ['text around the template', 'x${true}', false],
    ['two templates', '${true}${true}', false],
    ['a no-break space the engine keeps around it', `\${true}${NBSP}`, false],
    [
      'a script that returns true',
      { kind: 'script', format: 'groovy', code: 'true' },
      false,
    ],
  ])('%s', (_title, condition, taken) => {
    expect(isAlwaysTaken(condition as never)).toBe(taken);
  });
});

describe('which dropped routes change how a join activates', () => {
  const link =
    (kind: 'intermediateThrowEvent' | 'intermediateCatchEvent') =>
    (id: string) =>
      ({
        kind,
        id,
        eventDefinition: { kind: 'link', linkName: 'L' },
      }) as FlowElement;
  const make: Record<string, (id: string) => FlowElement> = {
    p: (id) => ({ kind: 'parallelGateway', id }),
    i: (id) => ({ kind: 'inclusiveGateway', id }),
    x: (id) => ({ kind: 'exclusiveGateway', id }),
    t: (id) => ({ kind: 'task', id }),
    lt: link('intermediateThrowEvent'),
    lc: link('intermediateCatchEvent'),
  };
  // Elements as `kind:id`, flows as `source>target`; the flow `d` is dropped.
  const container = (elements: string, ...flows: string[]): FlowContainer => ({
    id: 'p',
    flowElements: [
      { kind: 'startEvent', id: 'S' },
      ...elements.split(' ').map((spec) => {
        const [kind, id] = spec.split(':');
        return make[kind!]!(id!);
      }),
    ],
    sequenceFlows: flows.map((flow, i) => {
      const [sourceRef, targetRef] = flow.replace(/^d=/, '').split('>');
      return {
        id: flow.startsWith('d=') ? 'd' : `f${i}`,
        sourceRef: sourceRef!,
        targetRef: targetRef!,
      };
    }),
  });

  it.each<[title: string, container: FlowContainer, changes: boolean]>([
    [
      'a route into a parallel join, which waits for a token per flow',
      container('x:G t:A p:J', 'S>G', 'G>A', 'd=G>J', 'A>J'),
      true,
    ],
    [
      'a route into an inclusive join that a merge ahead of it can send two tokens along one flow',
      container(
        'p:F t:T1 t:T2 t:T3 x:X t:A i:J',
        'S>F',
        'F>T1',
        'F>T2',
        'F>T3',
        'T1>X',
        'T2>X',
        'X>A',
        'd=X>J',
        'A>J',
        'T3>J',
      ),
      true,
    ],
    [
      'a route into an inclusive join whose flows each carry at most one token',
      container('i:F t:A t:B i:J', 'S>F', 'F>A', 'F>B', 'd=F>J', 'A>J', 'B>J'),
      false,
    ],
    [
      'a route into an inclusive join behind a join, which passes on one token',
      container(
        'p:F t:A t:B p:K x:G t:C t:D i:J',
        'S>F',
        'F>A',
        'F>B',
        'F>D',
        'A>K',
        'B>K',
        'K>G',
        'G>C',
        'd=G>J',
        'C>J',
        'D>J',
      ),
      false,
    ],
    [
      'a route into an inclusive join behind an inclusive loop merge, which passes on every token it is sent',
      container(
        'p:F i:K t:T i:G t:B x:X i:J',
        'S>F',
        'F>K',
        'K>T',
        'T>G',
        'G>J',
        'G>K',
        'F>B',
        'B>X',
        'X>J',
        'd=X>J',
      ),
      true,
    ],
    [
      'a route into an inclusive join behind a non-interrupting boundary, which can fire again',
      {
        ...container(
          'x:G t:A t:B i:J',
          'S>G',
          'G>A',
          'd=G>J',
          'A>J',
          'H>B',
          'B>J',
        ),
        flowElements: [
          ...container('x:G t:A t:B i:J').flowElements,
          {
            kind: 'boundaryEvent',
            id: 'H',
            attachedToRef: 'A',
            eventDefinition: {
              kind: 'timer',
              timerKind: 'cycle',
              expression: 'R/PT1H',
            },
            cancelActivity: false,
          },
        ],
      },
      true,
    ],
    [
      'a route into an inclusive join behind a boundary whose host a merge reaches twice',
      {
        ...container(
          'p:F t:T1 t:T2 t:M x:G t:A t:B i:J',
          'S>F',
          'F>T1',
          'F>T2',
          'T1>M',
          'T2>M',
          'S>G',
          'G>A',
          'd=G>J',
          'A>J',
          'H>B',
          'B>J',
        ),
        flowElements: [
          ...container('p:F t:T1 t:T2 t:M x:G t:A t:B i:J').flowElements,
          {
            kind: 'boundaryEvent',
            id: 'H',
            attachedToRef: 'M',
            eventDefinition: {
              kind: 'timer',
              timerKind: 'duration',
              expression: 'PT1H',
            },
          },
        ],
      },
      true,
    ],
    [
      'a route into an inclusive join behind a link catch two throws lead to',
      container(
        'p:F lt:L1 lt:L2 lc:C t:A x:G i:J',
        'S>F',
        'F>L1',
        'F>L2',
        'C>G',
        'G>A',
        'd=G>J',
        'A>J',
      ),
      true,
    ],
    [
      "a route that was a step's only way to an inclusive join",
      container(
        'p:F x:G t:A t:B i:J',
        'S>F',
        'F>G',
        'F>B',
        'G>A',
        'd=G>J',
        'B>J',
      ),
      true,
    ],
    [
      'a route into a step',
      container('x:G t:A t:B', 'S>G', 'G>A', 'd=G>B', 'A>B'),
      false,
    ],
  ])('%s', (_title, model, changes) => {
    expect(changesAJoin(model, new Set(['d']))).toBe(changes);
  });
});
