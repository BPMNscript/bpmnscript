// Operaton never takes a route after an exclusive gateway's first route
// without a condition. The print leaves such a route out when every step
// behind it is reached another way, and the rebuilt model then compares equal
// to the original; a step reached only through it keeps the route.

import { describe, expect, it } from 'vitest';

import { astToIr, irToDsl, xmlToIr } from '@bpmn-script/transform';

import { bpmnDoc } from './helpers/bpmn-doc.js';
import { compareModels } from './helpers/model-equivalence.js';
import {
  onlyProcess,
  parseToAst,
  validationErrors,
} from './helpers/pipeline.js';

const flow = (id: string, from: string, to: string, condition?: string) =>
  condition === undefined
    ? `    <bpmn:sequenceFlow id="${id}" sourceRef="${from}" targetRef="${to}" />`
    : `    <bpmn:sequenceFlow id="${id}" sourceRef="${from}" targetRef="${to}">` +
      `<bpmn:conditionExpression>${condition}</bpmn:conditionExpression></bpmn:sequenceFlow>`;

// `A` runs before the gateway, so a route back to it is reached without that route.
const choice = (later: { step?: string; flow: string }) =>
  bpmnDoc(
    [
      '    <bpmn:startEvent id="S" />',
      '    <bpmn:userTask id="A" />',
      '    <bpmn:exclusiveGateway id="G" />',
      '    <bpmn:userTask id="B" />',
      '    <bpmn:userTask id="C" />',
      ...(later.step === undefined
        ? []
        : [`    <bpmn:userTask id="${later.step}" />`]),
      '    <bpmn:endEvent id="E1" />',
      '    <bpmn:endEvent id="E2" />',
      flow('F0', 'S', 'A'),
      flow('F1', 'A', 'G'),
      flow('F2', 'G', 'B', '${c}'),
      flow('F3', 'G', 'C'),
      later.flow,
      ...(later.step === undefined ? [] : [flow('F7', later.step, 'E2')]),
      flow('F5', 'B', 'E1'),
      flow('F6', 'C', 'E2'),
    ].join('\n'),
  );

// `D` is the gateway's default and also follows `B`, so it is reached without it.
const inclusiveWithDefault = bpmnDoc(
  [
    '    <bpmn:startEvent id="S" />',
    '    <bpmn:userTask id="A" />',
    '    <bpmn:inclusiveGateway id="G" default="F4" />',
    '    <bpmn:userTask id="B" />',
    '    <bpmn:userTask id="C" />',
    '    <bpmn:userTask id="D" />',
    '    <bpmn:endEvent id="E" />',
    flow('F0', 'S', 'A'),
    flow('F1', 'A', 'G'),
    flow('F2', 'G', 'B', '${c}'),
    flow('F3', 'G', 'C'),
    flow('F4', 'G', 'D'),
    flow('F5', 'B', 'D'),
    flow('F6', 'C', 'E'),
    flow('F7', 'D', 'E'),
  ].join('\n'),
);

const wait = bpmnDoc(
  [
    '    <bpmn:startEvent id="S" />',
    '    <bpmn:eventBasedGateway id="R" />',
    '    <bpmn:intermediateCatchEvent id="W"><bpmn:timerEventDefinition><bpmn:timeDuration>PT1H</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:intermediateCatchEvent>',
    '    <bpmn:endEvent id="E" />',
    flow('F0', 'S', 'R'),
    flow('F1', 'R', 'W'),
    flow('F2', 'W', 'E'),
  ].join('\n'),
);

async function rebuild(xml: string) {
  const {
    processes: [ir],
    warnings,
  } = await xmlToIr(xml);
  const printed = irToDsl([ir!]);
  const rebuilt = onlyProcess(astToIr(await parseToAst(printed.source)));
  const { level, differences, normalizations } = compareModels(ir!, rebuilt);
  return {
    source: printed.source,
    warnings: [...warnings, ...printed.warnings].map((w) => [
      w.category,
      w.elementId,
    ]),
    errors: await validationErrors(printed.source),
    level,
    differences,
    names: normalizations.map((n) => n.names),
  };
}

describe("a route Operaton never takes after an exclusive gateway's first route without a condition", () => {
  it.each([
    [
      'a loop back to a step already reached is left out and the models compare equal',
      choice({ flow: flow('F4', 'G', 'A', '${again}') }),
      [
        'process p {',
        '  var again: any',
        '  var c: any',
        '  start S',
        '  user A',
        '  if (c) {',
        '    user B',
        '    end E1',
        '  }',
        '  user C',
        '  end E2',
        '}',
        '',
      ],
      [['droppedEdge', 'G']],
      [
        ['synthesized-ids'],
        ['pass-through-gateways'],
        ['element-order'],
        ['unconditioned-last-route'],
      ],
    ],
    [
      'a step reached only through the later route keeps it, printed as before',
      choice({ step: 'D', flow: flow('F4', 'G', 'D', '${d}') }),
      [
        'process p {',
        '  var c: any',
        '  var d: any',
        '  start S',
        '  user A',
        '  if (c) {',
        '    user B',
        '    end E1',
        '  } else if (true) {',
        '    user C',
        '  } else if (d) {',
        '    user D',
        '  }',
        '  end E2',
        '}',
        '',
      ],
      [],
      [
        ['synthesized-ids'],
        ['pass-through-gateways'],
        ['element-order'],
        ['expression-parse-trees'],
        ['unconditioned-last-route'],
        ['uncontrolled-flow', 'unreachable'],
      ],
    ],
  ])('%s', async (_title, xml, source, warnings, names) => {
    const result = await rebuild(xml);

    expect(result.source).toBe(source.join('\n'));
    expect(result.warnings).toEqual(warnings);
    expect(result.errors).toEqual([]);
    expect(result.differences).toEqual([]);
    expect(result.names).toEqual(names);
  });

  it('an inclusive default beside a route without a condition is left out and the models compare equal', async () => {
    const result = await rebuild(inclusiveWithDefault);

    expect(result.source).toBe(
      [
        'process p {',
        '  var c: any',
        '  start S',
        '  user A',
        '  parallel {',
        '    if (c) {',
        '      user B',
        '      user D',
        '      goto E',
        '    }',
        '    {',
        '      user C',
        '      goto E',
        '    }',
        '  }',
        '  end E',
        '}',
        '',
      ].join('\n'),
    );
    expect(result.warnings).toEqual([['defaultFlow', 'G']]);
    expect(result.errors).toEqual([]);
    expect(result.differences).toEqual([]);
    expect(result.names).toEqual([
      ['synthesized-ids'],
      ['element-order'],
      ['unconditioned-last-route'],
    ]);
  });

  it.each([
    [
      'a route into a parallel join',
      bpmnDoc(
        [
          '    <bpmn:startEvent id="S" />',
          '    <bpmn:parallelGateway id="P" />',
          '    <bpmn:exclusiveGateway id="G" />',
          '    <bpmn:userTask id="A" />',
          '    <bpmn:userTask id="B" />',
          '    <bpmn:parallelGateway id="J" />',
          '    <bpmn:endEvent id="E" />',
          flow('F0', 'S', 'P'),
          flow('F1', 'P', 'G'),
          flow('F6', 'P', 'B'),
          flow('F7', 'B', 'J'),
          flow('F2', 'G', 'A'),
          flow('F3', 'G', 'J', '${x}'),
          flow('F4', 'A', 'J'),
          flow('F5', 'J', 'E'),
        ].join('\n'),
      ),
      [],
    ],
    [
      'a route that no step but an inclusive join sits behind',
      bpmnDoc(
        [
          '    <bpmn:startEvent id="S" />',
          '    <bpmn:parallelGateway id="P" />',
          '    <bpmn:userTask id="A" />',
          '    <bpmn:userTask id="X" />',
          '    <bpmn:exclusiveGateway id="G" />',
          '    <bpmn:endEvent id="E2" />',
          '    <bpmn:inclusiveGateway id="J" />',
          '    <bpmn:userTask id="T" />',
          '    <bpmn:endEvent id="E" />',
          flow('F0', 'S', 'P'),
          flow('F1', 'P', 'A'),
          flow('F2', 'P', 'X'),
          flow('F3', 'A', 'J'),
          flow('F4', 'X', 'G'),
          flow('F5', 'G', 'E2'),
          flow('F6', 'G', 'J', '${c}'),
          flow('F7', 'J', 'T'),
          flow('F8', 'T', 'E'),
        ].join('\n'),
      ),
      [
        ['degradedSplit', 'P'],
        ['skippedJoin', 'J'],
      ],
    ],
  ])(
    '%s that a join waits on stays in the print, so the models do not compare equal',
    async (_title, xml, warnings) => {
      const result = await rebuild(xml);

      expect(result.source).toContain('else if (');
      expect(result.warnings).toEqual(warnings);
      expect(result.errors).toEqual([]);
      expect(result.level).toBe('changed');
    },
  );

  // The condition on the second route is plain text, which the engine refuses
  // to read as a boolean whenever it runs; behind an always-taken route it
  // never runs.
  it.each([
    ['${(true)}', true],
    ['#{ true }', true],
    ['${c}', false],
  ])(
    'a text condition behind a route written %s is accepted by the import: %s',
    async (first, accepted) => {
      const xml = bpmnDoc(
        [
          '    <bpmn:startEvent id="S" />',
          '    <bpmn:exclusiveGateway id="G" />',
          '    <bpmn:userTask id="B" />',
          '    <bpmn:userTask id="C" />',
          flow('F0', 'S', 'G'),
          flow('F1', 'G', 'B', first),
          flow('F2', 'G', 'C', 'plain text'),
        ].join('\n'),
      );

      const outcome = xmlToIr(xml).then(
        () => 'accepted',
        (error: Error) => error.constructor.name,
      );
      await expect(outcome).resolves.toBe(
        accepted ? 'accepted' : 'ElementFailsEveryRunError',
      );
    },
  );

  it('a one-branch wait prints as a plain wait and says so', async () => {
    const result = await rebuild(wait);

    expect(result.source).toContain('  await timer W("PT1H")');
    expect(result.warnings).toEqual([['foldedGateway', 'R']]);
    expect(result.errors).toEqual([]);
  });
});

describe('a bare-text condition on a route the engine never takes', () => {
  // `C` is reached only through the route, so the print has to keep it.
  const bareText = (condition: string) =>
    bpmnDoc(
      [
        '    <bpmn:startEvent id="S" />',
        '    <bpmn:userTask id="A" />',
        '    <bpmn:exclusiveGateway id="G" />',
        '    <bpmn:userTask id="B" />',
        '    <bpmn:userTask id="C" />',
        '    <bpmn:endEvent id="E" />',
        flow('F0', 'S', 'A'),
        flow('F1', 'A', 'G'),
        flow('F2', 'G', 'B'),
        flow('F3', 'G', 'C', condition),
        flow('F4', 'B', 'E'),
        flow('F5', 'C', 'E'),
      ].join('\n'),
    );

  it.each([
    [
      'text no expression can read prints as true instead of an expression the engine cannot parse, and says so',
      'some condition',
      '  } else if (true) {',
      [
        ['behaviourChanged', 'F3'],
        ['droppedCondition', 'F3'],
      ],
    ],
    [
      'text that is a valid expression still prints wrapped as one template',
      'amount > 1000',
      '  } else if ("${amount > 1000}") {',
      [['behaviourChanged', 'F3']],
    ],
  ])('%s', async (_title, condition, elseLine, warnings) => {
    const result = await rebuild(bareText(condition));

    expect(result.source).toBe(
      [
        'process p {',
        '  start S',
        '  user A',
        '  if (true) {',
        '    user B',
        elseLine,
        '    user C',
        '  }',
        '  end E',
        '}',
        '',
      ].join('\n'),
    );
    expect(result.warnings).toEqual(warnings);
    expect(result.errors).toEqual([]);
  });
});
