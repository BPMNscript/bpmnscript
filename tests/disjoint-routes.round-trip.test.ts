// A step that leaves through several conditioned flows takes every one that
// holds. When no two conditions can hold together, the first-match chain
// `if / else if / else fail` (or `else` for a default) routes the same way, so
// the printer writes the chain and the rebuilt exclusive split folds back into
// the step on comparison. Overlapping conditions stay a `parallel` block.

import { describe, expect, it } from 'vitest';

import { astToIr, irToDsl, irToXml, xmlToIr } from '@bpmn-script/transform';

import { bpmnDoc } from './helpers/bpmn-doc.js';
import { compareDocuments } from './helpers/model-equivalence.js';
import { parseToAst, validationErrors } from './helpers/pipeline.js';

type Route = [id: string, to: string, condition?: string];

const route = ([id, to, condition]: Route): string =>
  condition === undefined
    ? `    <bpmn:sequenceFlow id="${id}" sourceRef="Check" targetRef="${to}" />`
    : `    <bpmn:sequenceFlow id="${id}" sourceRef="Check" targetRef="${to}">` +
      `<bpmn:conditionExpression>${condition}</bpmn:conditionExpression></bpmn:sequenceFlow>`;

/** A service task `Check` leaving through `routes`, each into a user task of its own. */
const step = (
  routes: Route[],
  { merge = false, defaultId }: { merge?: boolean; defaultId?: string } = {},
): string => {
  const targets = [...new Set(routes.map(([, to]) => to))];
  return bpmnDoc(
    [
      '    <bpmn:startEvent id="S" />',
      `    <bpmn:serviceTask id="Check" operaton:expression="\${run}"${
        defaultId === undefined ? '' : ` default="${defaultId}"`
      } />`,
      ...targets.map((to) => `    <bpmn:userTask id="${to}" />`),
      ...(merge ? ['    <bpmn:userTask id="After" />'] : []),
      '    <bpmn:endEvent id="E" />',
      '    <bpmn:sequenceFlow id="F0" sourceRef="S" targetRef="Check" />',
      ...routes.map(route),
      ...targets.map(
        (to, i) =>
          `    <bpmn:sequenceFlow id="J${i}" sourceRef="${to}" targetRef="${
            merge ? 'After' : 'E'
          }" />`,
      ),
      ...(merge
        ? ['    <bpmn:sequenceFlow id="JE" sourceRef="After" targetRef="E" />']
        : []),
    ].join('\n'),
  );
};

const DISJOINT: Route[] = [
  ['R1', 'Small', '${amount &lt; 100}'],
  ['R2', 'Large', '${amount &gt;= 100}'],
];

async function print(xml: string) {
  const { processes, warnings } = await xmlToIr(xml);
  const printed = irToDsl(processes);
  const rebuilt = astToIr(await parseToAst(printed.source));
  return {
    processes,
    importWarnings: warnings,
    printWarnings: printed.warnings,
    source: printed.source,
    errors: await validationErrors(printed.source),
    rebuilt,
    compiled: await irToXml(rebuilt),
  };
}

describe('a step with disjoint conditioned flows prints as an if chain', () => {
  it.each<
    [
      title: string,
      xml: string,
      variable: string,
      chain: string[],
      names: string[],
    ]
  >([
    [
      'two complementary comparisons that end apart',
      step(DISJOINT),
      'amount',
      [
        '  if (amount < 100) {',
        '    user Small',
        '  } else if (amount >= 100) {',
        '    user Large',
        '  } else fail',
      ],
      ['Check', 'E', 'Large', 'S', 'Small'],
    ],
    [
      'distinct string literals that run on into a common task',
      step(
        [
          ['R1', 'Small', '${kind == "a"}'],
          ['R2', 'Large', '${kind == "b"}'],
        ],
        { merge: true },
      ),
      'kind',
      [
        '  if (kind == "a") {',
        '    user Small',
        '  } else if (kind == "b") {',
        '    user Large',
        '  } else fail',
        '  user After',
      ],
      ['After', 'Check', 'E', 'Large', 'S', 'Small'],
    ],
    [
      'three ranges',
      step([
        ['R1', 'Small', '${amount &lt; 1}'],
        ['R2', 'Mid', '${amount == 1}'],
        ['R3', 'Large', '${amount &gt; 1}'],
      ]),
      'amount',
      [
        '  if (amount < 1) {',
        '    user Small',
        '  } else if (amount == 1) {',
        '    user Mid',
        '  } else if (amount > 1) {',
        '    user Large',
        '  } else fail',
      ],
      ['Check', 'E', 'Large', 'Mid', 'S', 'Small'],
    ],
    [
      'two disjoint routes and a default',
      step(
        [
          ...DISJOINT.slice(0, 1),
          ['R2', 'Large', '${amount &gt; 500}'],
          ['R3', 'Other'],
        ],
        {
          defaultId: 'R3',
        },
      ),
      'amount',
      [
        '  if (amount < 100) {',
        '    user Small',
        '  } else if (amount > 500) {',
        '    user Large',
        '  } else {',
        '    user Other',
        '  }',
      ],
      ['Check', 'E', 'Large', 'Other', 'S', 'Small'],
    ],
  ])(
    '%s, validates, compiles and compares with no differences',
    async (_title, xml, variable, chain, names) => {
      const run = await print(xml);
      const { level, differences } = compareDocuments(
        run.processes,
        run.rebuilt,
      );

      expect({
        importWarnings: run.importWarnings,
        printWarnings: run.printWarnings,
        errors: run.errors,
        source: run.source,
        comparison: { level, differences },
        // Gateway ids are minted; every authored element keeps its name.
        names: run.rebuilt[0]!.flowElements.filter(
          (fe) => !fe.kind.endsWith('Gateway'),
        )
          .map((fe) => fe.id)
          .sort(),
      }).toEqual({
        importWarnings: [],
        printWarnings: [],
        errors: [],
        source: [
          'process p {',
          `  var ${variable}: any`,
          '  start S',
          '  service Check(expression: "${run}")',
          ...chain,
          '  end E',
          '}',
          '',
        ].join('\n'),
        comparison: { level: 'same', differences: [] },
        names,
      });
    },
  );

  it.each<[title: string, routes: Route[]]>([
    [
      'conditions that can hold together',
      [
        ['R1', 'Small', '${amount > 1}'],
        ['R2', 'Large', '${amount > 2}'],
      ],
    ],
    [
      'conditions on different variables',
      [
        ['R1', 'Small', '${a == 1}'],
        ['R2', 'Large', '${b == 2}'],
      ],
    ],
    [
      'a flow with no condition beside a conditioned one and no default',
      [
        ['R1', 'Small', '${a == 1}'],
        ['R2', 'Large'],
      ],
    ],
  ])('%s print as a parallel block', async (_title, routes) => {
    const { source } = await print(step(routes));
    expect(source).toMatch(/^ {2}parallel \{$/m);
    expect(source).not.toMatch(/else if/);
  });
});
