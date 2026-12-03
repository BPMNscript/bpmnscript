// A step that leaves through several routes into targets other steps also
// reach has no gateway behind it, so the layout library meets the shared
// targets straight from the step. Every row here draws a shape for each node
// and an edge for each flow, or the build writes a diagram-less file.

import { describe, expect, it } from 'vitest';

import { astToIr, irToXml } from '@bpmn-script/transform';

import { parseToAst, validationErrors } from './helpers/pipeline.js';

/** An empty target leaves the route's path without a flow. */
const route = (condition: string, target: string): string =>
  `    if (${condition}) {\n${target === '' ? '' : `      goto ${target}\n`}    }\n`;

const routed = (name: string, ...routes: [string, string][]): string =>
  `  service ${name}(expression: "\${true}") then {\n${routes
    .map(([condition, target]) => route(condition, target))
    .join('')}  }\n`;

const process_ = (...body: string[]): string =>
  `process Layout(historyTimeToLive: none) {\n  var x: any\n  start S\n${body.join('')}}\n`;

const task = (name: string, end?: string): string =>
  `  service ${name}(expression: "\${true}")\n${end === undefined ? '' : `  end ${end}\n`}`;

/** Ids of the elements the process draws, from the written XML. */
function drawn(xml: string) {
  const nodes: string[] = [];
  const flows: string[] = [];
  for (const [, type, id] of xml.matchAll(/<bpmn:(\w+) id="([^"]+)"/g)) {
    if (type === 'process') continue;
    (type === 'sequenceFlow' ? flows : nodes).push(id!);
  }
  const shapes = [
    ...xml.matchAll(/<bpmndi:BPMNShape [^>]*bpmnElement="([^"]+)"/g),
  ].map((m) => m[1]!);
  const edges = [
    ...xml.matchAll(/<bpmndi:BPMNEdge [^>]*bpmnElement="([^"]+)"/g),
  ].map((m) => m[1]!);
  return {
    nodes: nodes.sort(),
    flows: flows.sort(),
    shapes: shapes.sort(),
    edges: edges.sort(),
  };
}

describe('steps with routes into shared targets are drawn completely', () => {
  // Red when a step's merge targets stop being ordered by whether the layout
  // places them: the library then puts a target it skipped at a negative grid
  // index and throws on the step that merges it last.
  it.each<[title: string, source: string]>([
    [
      'two steps route into the same two targets, one of which loops back to them',
      process_(
        routed('B', ['x', 'Y'], ['!x', 'X'], ['x == 3', 'E1']),
        task('E1', 'EndE1'),
        task('Y', 'EndY'),
        task('X'),
        routed('A', ['x', 'Y'], ['!x', 'X'], ['x == 4', 'E2']),
        task('E2', 'EndE2'),
      ),
    ],
    [
      // The library moves T4 right of its sources over a cell the walk gave to
      // another step. Red when the retry with the routes listed the other way
      // round is removed.
      'a merge target the layout would overwrite another step with',
      process_(
        routed('T0', ['x == 0', ''], ['x == 1', 'T4']),
        routed('T1', ['x == 0', ''], ['x == 2', 'T8']),
        task('T2'),
        routed('T3', ['x == 0', ''], ['x == 1', 'T6'], ['x == 2', 'T9']),
        routed('T4', ['x == 0', ''], ['x == 1', 'T9']),
        routed('T6', ['x == 0', ''], ['x == 1', '']),
        routed('T7', ['x == 0', '']),
        routed('T8', ['x == 2', 'T2']),
        task('T9'),
        task('T10'),
      ),
    ],
  ])('%s', async (_title, source) => {
    expect(await validationErrors(source)).toEqual([]);

    const { nodes, flows, shapes, edges } = drawn(
      await irToXml(astToIr(await parseToAst(source))),
    );

    expect(shapes).toEqual(nodes);
    expect(edges).toEqual(flows);
  });
});
