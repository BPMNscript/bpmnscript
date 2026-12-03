/**
 * Orders each node's `outgoing` list so `bpmn-auto-layout` places every
 * branch of a split where it belongs. The order is free for the engine, which
 * follows the sequence flows' document order.
 *
 * The library walks a container depth-first and puts each placed target of a
 * node below the target listed before it. A target with several incoming flows
 * is skipped while a source of it is still unvisited, so a placed target that
 * follows a skipped one is put below an element that has no grid cell: the
 * library throws, or draws it in the start column. Listing the targets with a
 * single incoming flow first, and the merge targets the library will skip last,
 * avoids both. Whether it skips a target depends on what the walk has visited
 * by then, so this repeats the walk's visit order (bpmn-auto-layout 1.3)
 * without its grid.
 *
 * The grid can still overwrite a cell when a merge target moves right of its
 * sources, which no list order rules out. A split listed the other way round
 * lands differently, so the caller retries once with `listReversed`.
 */

import type { ModdleElement } from 'bpmn-moddle';

/** Each node's outgoing flows as first built, which both list directions start from. */
const builtOrder = new WeakMap<ModdleElement, ModdleElement[]>();

const isBoundary = (node: ModdleElement): boolean =>
  node.attachedToRef !== undefined;

const isFlow = (element: ModdleElement): boolean =>
  element.$type === 'bpmn:SequenceFlow';

const isExclusive = (node: ModdleElement): boolean =>
  node.$type === 'bpmn:ExclusiveGateway';

/** Whether `from` reaches `target` along sequence flows. */
function reaches(
  from: ModdleElement,
  target: ModdleElement,
  seen = new Set<ModdleElement>(),
): boolean {
  if (from === target) return true;
  if (seen.has(from)) return false;
  seen.add(from);
  return (from.outgoing ?? []).some((flow: ModdleElement) =>
    reaches(flow.targetRef, target, seen),
  );
}

/**
 * Whether the library skips `target` for now: it waits for the sources that
 * are not visited yet, unless one of them is reached through `target` itself
 * (a loop), which it would otherwise wait on forever.
 */
function waitsForSource(
  target: ModdleElement,
  visited: ReadonlySet<ModdleElement>,
): boolean {
  if (target.incoming.length < 2) return false;
  const pending = target.incoming.find(
    (flow: ModdleElement) => !visited.has(flow.sourceRef),
  );
  return pending !== undefined && !reaches(target, pending.sourceRef);
}

/** A node something other than itself or its own boundary events leads into. */
const hasOtherIncoming = (node: ModdleElement): boolean =>
  node.incoming.some(
    (flow: ModdleElement) =>
      flow.sourceRef !== node && flow.sourceRef.attachedToRef !== node,
  );

const merges = (flow: ModdleElement): number =>
  flow.targetRef.incoming.length > 1 ? 1 : 0;

/** Reorders `outgoing` of every node in `nodes`, one container's nodes in document order. */
export function orderOutgoingForLayout(
  nodes: readonly ModdleElement[],
  listReversed = false,
): void {
  for (const node of nodes) {
    if (!builtOrder.has(node)) builtOrder.set(node, [...node.outgoing]);
  }
  const visited = new Set<ModdleElement>();
  const attachers = new Map<ModdleElement, ModdleElement[]>();
  for (const node of nodes.filter(isBoundary)) {
    attachers.set(node.attachedToRef, [
      ...(attachers.get(node.attachedToRef) ?? []),
      node,
    ]);
  }

  /** Orders the flows of `node` and returns the targets the library places, last placed first. */
  const orderTargets = (
    node: ModdleElement,
    stack: readonly ModdleElement[],
  ): ModdleElement[] => {
    const built = builtOrder.get(node)!;
    const remaining = (listReversed ? [...built].reverse() : [...built]).sort(
      (a, b) => merges(a) - merges(b),
    );
    const ordered: ModdleElement[] = [];
    const placed: ModdleElement[] = [];
    let previous: ModdleElement | undefined;
    while (remaining.length > 0) {
      const next = remaining.findIndex((flow) => {
        const target = flow.targetRef;
        return (
          visited.has(target) ||
          (previous === undefined && stack.length === 0) ||
          !waitsForSource(target, visited)
        );
      });
      if (next < 0) {
        ordered.push(...remaining);
        break;
      }
      const [flow] = remaining.splice(next, 1);
      ordered.push(flow);
      const target = flow.targetRef;
      if (visited.has(target)) continue;
      visited.add(target);
      previous = target;
      placed.unshift(target);
    }
    node.outgoing.splice(0, node.outgoing.length, ...ordered);
    return placed;
  };

  const walk = (stack: ModdleElement[]): void => {
    while (stack.length > 0) {
      const node = stack.pop()!;
      const placed = orderTargets(node, stack);
      const next = [
        ...placed.filter(isExclusive),
        ...placed.filter((target) => !isExclusive(target)),
      ];
      for (const attacher of attachers.get(node) ?? []) {
        for (const flow of [...(attacher.outgoing ?? [])].reverse()) {
          if (visited.has(flow.targetRef)) continue;
          visited.add(flow.targetRef);
          next.push(flow.targetRef);
        }
      }
      stack.push(...next);
    }
  };

  const walked = nodes.filter((node) => !isBoundary(node));
  while (visited.size < walked.length) {
    const before = visited.size;
    const starts = walked.filter(
      (node) => !hasOtherIncoming(node) && !visited.has(node),
    );
    for (const start of starts) visited.add(start);
    walk([...starts]);
    // The library then restarts from the first node the walk left out.
    const left = walked.find((node) => !visited.has(node));
    if (left !== undefined) {
      visited.add(left);
      walk([left]);
    }
    if (visited.size === before) break;
  }
}

/** Lists every split of `container` and of the sub-processes in it the other way round. */
export function reverseSplitsForLayout(container: ModdleElement): void {
  const nodes: ModdleElement[] = (container.flowElements ?? []).filter(
    (element: ModdleElement) => !isFlow(element),
  );
  orderOutgoingForLayout(nodes, true);
  for (const node of nodes) {
    if (node.flowElements !== undefined) reverseSplitsForLayout(node);
  }
}
