import { javaTrim } from '@bpmn-script/language';
import { closure } from './cfg-analysis.js';
import { bareExpression } from './juel.js';
import { conditionsAreDisjoint } from './disjoint-conditions.js';
import type {
  ConditionValue,
  FlowContainer,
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

/**
 * Whether removing the flows `dropped` changes how a parallel or inclusive
 * gateway activates.
 * A parallel gateway waits for a token per incoming flow
 * (`ParallelGatewayActivityBehavior`), so a flow into one is a token source it
 * waits for even when nothing ever takes it.
 * An inclusive gateway waits while a token elsewhere can still reach it, along
 * any flow whatever its condition
 * (`InclusiveGatewayActivityBehavior.isReachable`), so removing a flow that is
 * a node's only way there changes it. Its count of incoming flows decides
 * only when the arrived tokens already equal it while another can still
 * arrive, which takes a second token on one of its flows, and is not compared.
 */
export function changesAJoin(
  container: FlowContainer,
  dropped: ReadonlySet<string>,
): boolean {
  const kind = new Map(container.flowElements.map((el) => [el.id, el.kind]));
  const flows = container.sequenceFlows;
  if (
    flows.some(
      (f) => dropped.has(f.id) && kind.get(f.targetRef) === 'parallelGateway',
    )
  ) {
    return true;
  }
  const inclusive = container.flowElements
    .filter((el) => el.kind === 'inclusiveGateway')
    .map((el) => el.id);
  if (inclusive.length === 0) return false;
  const reaching = (kept: typeof flows) =>
    closure(inclusive, (n) =>
      kept.filter((f) => f.targetRef === n).map((f) => f.sourceRef),
    );
  const before = reaching(flows);
  const after = reaching(flows.filter((f) => !dropped.has(f.id)));
  return after.size !== before.size;
}

/**
 * Whether routes with these flows pick the same one whether an exclusive chain
 * or the step itself leaves through them: two or more conditioned routes no two
 * of which can hold at once, beside a default that carries no condition (the
 * engine ignores a default's condition at a step and refuses it at a gateway).
 * `performOutgoingBehavior` takes every route whose condition holds, so only
 * with at most one holding can the first-match chain agree with it.
 */
export function isDisjointChoice(
  routes: readonly SequenceFlow[],
  defaultFlowId: string | undefined,
): boolean {
  const chosen = routes.filter((f) => f.id !== defaultFlowId);
  const fallback = routes.find((f) => f.id === defaultFlowId);
  const conditions = chosen.flatMap((f) =>
    f.conditionExpression === undefined ? [] : [f.conditionExpression],
  );
  return (
    chosen.length >= 2 &&
    conditions.length === chosen.length &&
    fallback?.conditionExpression === undefined &&
    conditionsAreDisjoint(conditions)
  );
}
