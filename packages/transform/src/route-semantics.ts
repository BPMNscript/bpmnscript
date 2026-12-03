import { javaTrim } from '@bpmn-script/language';
import { closure } from './cfg-analysis.js';
import { bareExpression } from './juel.js';
import type {
  ConditionValue,
  FlowContainer,
  FlowElement,
  SequenceFlow,
} from './ir/types.js';

/**
 * Whether a UEL condition body is the constant `true`, with or without
 * parentheses, behind either opener. The engine trims a flow condition with
 * `String.trim` before it parses it, so padding that only JavaScript's
 * `trim()` strips (U+00A0, U+FEFF) leaves a body the engine cannot parse.
 */
export function isConstantTrueBody(body: string): boolean {
  const text = javaTrim(body);
  if (text !== text.trim()) return false;
  const bare = bareExpression(text);
  let node = bare?.expr;
  while (node?.kind === 'paren') node = node.inner;
  return node?.kind === 'bool' && node.value === 'true';
}

/**
 * Whether a route is taken whenever the engine gets to it: it has no
 * condition, or the condition is the constant `true`. An exclusive gateway
 * takes the first such route, so the routes after it never run.
 */
export function isAlwaysTaken(condition: ConditionValue | undefined): boolean {
  return (
    condition === undefined ||
    (typeof condition === 'string' && isConstantTrueBody(condition))
  );
}

/** Each link throw with the catches of the same name, which it leads to. */
export function linkPairs(
  flowElements: readonly FlowElement[],
): [throwId: string, catchId: string][] {
  const linkName = (el: FlowElement) =>
    'eventDefinition' in el && el.eventDefinition?.kind === 'link'
      ? el.eventDefinition.linkName
      : undefined;
  const catches = Map.groupBy(
    flowElements.filter(
      (el) =>
        el.kind === 'intermediateCatchEvent' && linkName(el) !== undefined,
    ),
    (el) => linkName(el)!,
  );
  return flowElements.flatMap((el) =>
    el.kind === 'intermediateThrowEvent' && linkName(el) !== undefined
      ? (catches.get(linkName(el)!) ?? []).map((c): [string, string] => [
          el.id,
          c.id,
        ])
      : [],
  );
}

/**
 * Where a token at a node can come from: the sources of its flows, a
 * boundary's host, and the link throws that lead to it.
 */
export function tokenSourcesOf(
  container: Pick<FlowContainer, 'flowElements'>,
  flows: readonly SequenceFlow[],
): (node: string) => string[] {
  const sources = new Map<string, string[]>();
  const add = (from: string, to: string) =>
    sources.set(to, [...(sources.get(to) ?? []), from]);
  for (const f of flows) add(f.sourceRef, f.targetRef);
  for (const [from, to] of linkPairs(container.flowElements)) add(from, to);
  const byId = new Map(container.flowElements.map((el) => [el.id, el]));
  return (node) => {
    const el = byId.get(node);
    return el?.kind === 'boundaryEvent'
      ? [el.attachedToRef]
      : (sources.get(node) ?? []);
  };
}

/**
 * Whether removing the flows `dropped` changes how a parallel or inclusive
 * gateway activates.
 * A parallel gateway waits for a token per incoming flow
 * (`ParallelGatewayActivityBehavior`), so a flow into one counts even when
 * nothing ever takes it.
 * An inclusive gateway fires once as many tokens wait at it as it has incoming
 * flows, whichever flows they came along
 * (`InclusiveGatewayActivityBehavior.activatesGateway`). Removing a flow into
 * one lowers that count, which fires it early only when a second token can
 * arrive along one of its other flows while a token can still reach it, so
 * only a merge, a link catch or a non-interrupting boundary ahead of it makes
 * the count matter.
 * Short of the count, it waits while a token elsewhere can still reach it
 * along any flow whatever its condition (`isReachable`), so removing a flow
 * that is a node's only way there changes it too.
 */
export function changesAJoin(
  container: FlowContainer,
  dropped: ReadonlySet<string>,
): boolean {
  const byId = new Map(container.flowElements.map((el) => [el.id, el]));
  const flows = container.sequenceFlows;
  const kept = flows.filter((f) => !dropped.has(f.id));
  const into = flows.filter((f) => dropped.has(f.id));
  if (into.some((f) => byId.get(f.targetRef)?.kind === 'parallelGateway')) {
    return true;
  }
  const tokenSources = tokenSourcesOf(container, kept);
  const countMatters = (join: string): boolean => {
    const ahead = closure(
      kept.filter((f) => f.targetRef === join).map((f) => f.sourceRef),
      tokenSources,
    );
    // A parallel join ahead passes on one token for the ones it waits for,
    // unless a merge further ahead feeds it twice. An inclusive one fires for
    // a lone token whenever no other can reach it, so it can pass on several.
    return [...ahead].some((n) => {
      const el = byId.get(n);
      return (
        n === join ||
        (el?.kind !== 'parallelGateway' && tokenSources(n).length > 1) ||
        (el?.kind === 'boundaryEvent' && el.cancelActivity === false)
      );
    });
  };
  if (
    into.some(
      (f) =>
        byId.get(f.targetRef)?.kind === 'inclusiveGateway' &&
        countMatters(f.targetRef),
    )
  ) {
    return true;
  }
  const inclusive = container.flowElements
    .filter((el) => el.kind === 'inclusiveGateway')
    .map((el) => el.id);
  if (inclusive.length === 0) return false;
  const reaching = (live: typeof flows) =>
    closure(inclusive, (n) =>
      live.filter((f) => f.targetRef === n).map((f) => f.sourceRef),
    );
  return reaching(kept).size !== reaching(flows).size;
}
