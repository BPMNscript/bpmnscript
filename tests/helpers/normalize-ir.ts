// Canonicalizes authored vs synthesized ids before `toEqual`: gateways,
// boundaries, event sub-processes and flows are re-keyed by structure; task and
// event ids must survive verbatim. Flows never cross a sub-process, so this
// runs per container.
//
// Loaded outside vitest through Node's type stripping: import only the
// workspace packages and sibling files, with `.ts` extensions.

import { ENGINE_KEYS } from '@bpmn-script/language';
import {
  changesAJoin,
  derivedName,
  isAlwaysTaken,
  isGateway,
  renderRawFallback,
  repeats,
  type BpmnProcess,
  type ConditionValue,
  type EventDefinition,
  type FlowContainer,
  type FlowElement,
  type JuelNode,
  type Gateway,
  type SequenceFlow,
} from '@bpmn-script/transform';
import { isDisjointChoice } from './disjoint-conditions.ts';

/** One per normalization the comparison helper can report. */
export const NORMALIZATIONS = [
  'synthesized-ids',
  'gateway-names',
  'pass-through-gateways',
  'element-order',
  'expression-parse-trees',
  'implicit-end',
  'uncontrolled-flow',
  'unconditioned-last-route',
  'nested-forks',
  'dangling-error-reference',
  'derived-name',
  'unreachable',
  'single-token-inclusive-join',
] as const;

export type NormalizationName = (typeof NORMALIZATIONS)[number];

/**
 * A condition as one comparable string: a UEL body as written, a script as
 * its fence with the language lowercased, since the engine looks the script
 * engine up that way. An imported UEL body never has the fence shape, so the
 * two forms cannot collide.
 */
export function conditionKey(condition: ConditionValue): string {
  if (typeof condition === 'string') return condition;
  const fence =
    '```' + condition.format.toLowerCase() + ' ' + condition.code + '```';
  return condition.resource === undefined
    ? fence
    : `${fence} from ${condition.resource}`;
}

/**
 * `off` switches normalizations off. `expression-parse-trees`, `implicit-end`
 * and `dangling-error-reference` are applied by the caller, never here.
 * Declarations are a set: unless `element-order` is off they are sorted by
 * code, which is unique after the importer's dedup.
 */
export function normalizeIr(
  ir: BpmnProcess,
  off: ReadonlySet<NormalizationName> = new Set(),
): BpmnProcess {
  const named = off.has('derived-name') ? ir : withoutDerivedNames(ir);
  const normalized = normalizeContainer(named, off, hasErrorCatch(named));
  if (off.has('element-order')) return normalized;
  const byCode = (a: { code: string }, b: { code: string }): number =>
    a.code.localeCompare(b.code);
  return {
    ...normalized,
    ...(normalized.errorDecls && {
      errorDecls: [...normalized.errorDecls].sort(byCode),
    }),
    ...(normalized.escalationDecls && {
      escalationDecls: [...normalized.escalationDecls].sort(byCode),
    }),
  };
}

// The compiler writes the derived name on a process or an activity the
// script gives no label, so only an original that had none compares
// differently. Equal names drop on both sides.
function withoutDerivedNames<T extends BpmnProcess | FlowElement>(el: T): T {
  const own =
    'name' in el && el.name !== undefined && el.name === derivedName(el)
      ? { ...el, name: undefined }
      : el;
  return 'flowElements' in own
    ? { ...own, flowElements: own.flowElements.map(withoutDerivedNames) }
    : own;
}

export function hasOnly(x: object, keys: readonly string[]): boolean {
  return Object.entries(x).every(
    ([k, v]) => v === undefined || keys.includes(k),
  );
}

// A normalization that splices flows keeps their take listeners only where
// every token passing the spliced flow ran exactly that sequence: a merge's
// out-flow after each in-flow (`inlinePassThroughJoins`). Where a listener
// would run a different number of times, as on a fork's in-flow or an inner
// fork's connecting flow, the flow is not plain and the normalization does
// not apply; a minted end's flow with listeners is no implicit end either.
export function isPlainFlow(sf: SequenceFlow): boolean {
  return hasOnly(sf, ['id', 'sourceRef', 'targetRef']);
}

function normalizeContainer<T extends FlowContainer>(
  container: T,
  off: ReadonlySet<NormalizationName>,
  errorCaught: boolean,
): T {
  // Judged on the container as authored: a pruned element with two outgoing
  // flows was still a token source.
  const single = off.has('single-token-inclusive-join')
    ? container
    : withSingleTokenJoinsExclusive(container);
  // Before re-keying, so both halves have the same element set.
  const read = withoutIgnoredConditions(single);
  const described = off.has('gateway-names')
    ? read
    : withoutGatewayDocumentation(read);
  const taken = off.has('unconditioned-last-route')
    ? described
    : withoutSoleDefaults(withoutShadowedRoutes(described));
  // After the shadowed routes, so a step only they led to is dead too.
  const reachable = off.has('unreachable') ? taken : withoutUnreachable(taken);
  const joined = inlinePassThroughJoins(reachable, off);
  // Nested forks merge first, while the outer fork is still a gateway.
  const forks = off.has('nested-forks')
    ? joined
    : mergeNestedForks(joined, off);
  // Last-route defaults come before the steps that read a gateway's default.
  const defaulted = off.has('unconditioned-last-route')
    ? forks
    : withLastRouteDefaults(forks);
  const cascaded = off.has('pass-through-gateways')
    ? defaulted
    : mergeExclusiveCascades(defaulted, off);
  const inlined = off.has('uncontrolled-flow')
    ? cascaded
    : inlineImplicitSplits(cascaded, off, errorCaught);

  const keyed = (
    signatureOf: (fe: FlowElement) => string | undefined,
  ): Map<string, string> =>
    off.has('synthesized-ids')
      ? new Map()
      : buildCanonicalIds(inlined, signatureOf);
  // A boundary on an event sub-process is keyed by the handler's key, since
  // the handler's own id differs between the two sides.
  const handlerKeys = keyed(eventSubProcessSignature);
  const hostKey = (id: string): string => handlerKeys.get(id) ?? id;
  const gatewayIdMap = keyed((fe) => gatewaySignature(fe, inlined, hostKey));
  const handlerIdMap = keyed(eventSubProcessSignature);
  const boundaryIdMap = keyed((fe) => boundarySignature(fe, hostKey));

  const rekey = !off.has('synthesized-ids');
  const canonicalId = (id: string): string =>
    gatewayIdMap.get(id) ?? boundaryIdMap.get(id) ?? id;

  const flowElements: FlowElement[] = inlined.flowElements.map((fe) => {
    // A `triggeredByEvent` one has no surface id. Its `defaultFlowId` names
    // a flow of this container, not of its body.
    if (fe.kind === 'subProcess') {
      const normalized = {
        ...normalizeContainer(fe, off, errorCaught),
        ...reKeyedDefault(fe),
        ...routeOrder(fe),
      };
      return fe.triggeredByEvent === true
        ? { ...normalized, id: handlerIdMap.get(fe.id) ?? fe.id }
        : normalized;
    }

    if (fe.kind === 'boundaryEvent') {
      return {
        ...fe,
        id: canonicalId(fe.id),
        attachedToRef: hostKey(fe.attachedToRef),
        ...reKeyedDefault(fe),
        ...routeOrder(fe),
      };
    }

    if (!isGateway(fe))
      return { ...fe, ...reKeyedDefault(fe), ...routeOrder(fe) };
    return {
      ...fe,
      id: canonicalId(fe.id),
      ...reKeyedDefault(fe),
      ...routeOrder(fe),
    };
  });
  if (!off.has('element-order'))
    flowElements.sort((a, b) => a.id.localeCompare(b.id));

  // Operaton takes the first non-default flow of an exclusive gateway that
  // carries no condition or one that holds, in document order. Every other
  // node but an event-based gateway takes its flows in document order too,
  // and synchronous branches run in that order, so the order is compared.
  function routeOrder(fe: FlowElement): { routeOrder?: string[] } {
    if (fe.kind === 'eventBasedGateway') return {};
    const declared = 'defaultFlowId' in fe ? fe.defaultFlowId : undefined;
    const routes = inlined.sequenceFlows
      .filter((sf) => sf.sourceRef === fe.id && sf.id !== declared)
      .map(
        (sf) =>
          `${canonicalId(sf.targetRef)} ${flowConditionKey(sf, '<none>')}`,
      );
    return routes.length > 1 ? { routeOrder: routes } : {};
  }

  function reKeyedDefault(fe: FlowElement): { defaultFlowId?: string } {
    const declared = 'defaultFlowId' in fe ? fe.defaultFlowId : undefined;
    if (declared === undefined) return {};
    const target = inlined.sequenceFlows.find((sf) => sf.id === declared);
    if (target === undefined) return { defaultFlowId: declared };
    // Flows between one pair of nodes share a key, so the condition tells
    // which of them is the default.
    const id = normalizeFlow(target, canonicalId, rekey).id;
    return {
      defaultFlowId:
        rekey && target.conditionExpression !== undefined
          ? `${id} ${conditionKey(target.conditionExpression)}`
          : id,
    };
  }

  const sequenceFlows: SequenceFlow[] = inlined.sequenceFlows.map((sf) =>
    normalizeFlow(sf, canonicalId, rekey),
  );
  if (!off.has('element-order'))
    sequenceFlows.sort(
      (a, b) =>
        a.id.localeCompare(b.id) ||
        flowConditionKey(a, '').localeCompare(flowConditionKey(b, '')),
    );

  return {
    ...container,
    flowElements,
    sequenceFlows,
  } as T;
}

/**
 * Reads an inclusive gateway with one unconditioned outgoing flow as an
 * exclusive one, in a container where no two tokens can ever be live at once.
 *
 * With one leaf execution in the scope, `activatesGateway` of
 * `InclusiveGatewayActivityBehavior` fires at once (no other execution can
 * still arrive), and an unconditioned flow is always taken, so the token
 * passes as it does an exclusive merge. The script spells only the exclusive
 * merge.
 * A second token needs a source of concurrency in the container: an element
 * other than an exclusive or event-based gateway with two or more outgoing
 * flows, a non-interrupting boundary event, or a non-interrupting event
 * sub-process. Elements nothing reaches count too, so this runs before any
 * pruning. A nested container is judged on its own, since its tokens live in
 * their own scope.
 * This is an exception, not an equivalence: process instance modification can
 * start a second token anywhere, and then the original's inclusive join waits
 * where the exclusive merge does not.
 */
function withSingleTokenJoinsExclusive<T extends FlowContainer>(
  container: T,
): T {
  if (!hasOneToken(container)) return container;
  const outgoing = new Map<string, SequenceFlow[]>();
  for (const sf of container.sequenceFlows)
    outgoing.set(sf.sourceRef, [...(outgoing.get(sf.sourceRef) ?? []), sf]);
  return {
    ...container,
    flowElements: container.flowElements.map((fe) => {
      const flows = outgoing.get(fe.id) ?? [];
      return fe.kind === 'inclusiveGateway' &&
        flows.length === 1 &&
        flows[0].conditionExpression === undefined
        ? ({ ...fe, kind: 'exclusiveGateway' } as FlowElement)
        : fe;
    }),
  };
}

function hasOneToken(container: FlowContainer): boolean {
  const kinds = new Map(container.flowElements.map((fe) => [fe.id, fe.kind]));
  const counts = new Map<string, number>();
  for (const { sourceRef } of container.sequenceFlows)
    counts.set(sourceRef, (counts.get(sourceRef) ?? 0) + 1);
  const forks = [...counts].some(
    ([id, n]) =>
      n >= 2 &&
      kinds.get(id) !== 'exclusiveGateway' &&
      kinds.get(id) !== 'eventBasedGateway',
  );
  return (
    !forks &&
    !container.flowElements.some(
      (fe) =>
        (fe.kind === 'boundaryEvent' && fe.cancelActivity === false) ||
        (fe.kind === 'subProcess' &&
          fe.triggeredByEvent === true &&
          fe.flowElements.some(
            (e) => e.kind === 'startEvent' && e.isInterrupting === false,
          )),
    )
  );
}

// A gateway with one outgoing flow is only transparent when that flow is
// unconditioned: a condition decides whether the token moves at all.
// A settings-free exclusive gateway with one outgoing flow merges without
// synchronizing, as an activity with several incoming flows does, so it is
// transparent unless the node it leads to is a parallel or inclusive join.
// A parallel or inclusive gateway is transparent only with one incoming flow,
// and an event-based one never is, since it waits for its event.
// A merge of several flows that leads to a node other than a gateway is the
// implicit merge of `uncontrolled-flow`; any other is a pass-through gateway.
function inlinePassThroughJoins(
  ir: FlowContainer,
  off: ReadonlySet<NormalizationName>,
): FlowContainer {
  const byId = new Map(ir.flowElements.map((fe) => [fe.id, fe]));
  const outOf = new Map<string, SequenceFlow>();
  for (const fe of ir.flowElements) {
    if (!isGateway(fe) || fe.kind === 'eventBasedGateway') continue;
    if (!isInlinable(fe, off)) continue;
    const outgoing = ir.sequenceFlows.filter((sf) => sf.sourceRef === fe.id);
    const incoming = ir.sequenceFlows.filter((sf) => sf.targetRef === fe.id);
    if (outgoing.length !== 1 || incoming.length === 0) continue;
    if (outgoing[0].conditionExpression !== undefined) continue;
    if (incoming.length === 1 && !off.has('pass-through-gateways')) {
      outOf.set(fe.id, outgoing[0]);
    } else if (incoming.length > 1 && fe.kind === 'exclusiveGateway') {
      outOf.set(fe.id, outgoing[0]);
    }
  }
  const successorOf = new Map([...outOf].map(([id, sf]) => [id, sf.targetRef]));

  // A chain of joins resolves to the first node that stays; a gateway-only
  // cycle is kept whole.
  const resolve = (id: string): string | undefined => {
    const seen = new Set<string>();
    let at = id;
    while (successorOf.has(at)) {
      if (seen.has(at)) return undefined;
      seen.add(at);
      at = successorOf.get(at)!;
    }
    return at;
  };
  // Keeping a merge only shortens other chains, so the loop reaches the same
  // fixpoint whatever the element order.
  for (let kept = true; kept;) {
    kept = false;
    for (const [id] of successorOf) {
      const end = resolve(id);
      const target = end === undefined ? undefined : byId.get(end);
      const merges = ir.sequenceFlows.filter((sf) => sf.targetRef === id);
      const synchronizes =
        target?.kind === 'parallelGateway' ||
        target?.kind === 'inclusiveGateway';
      const switchedOff = off.has(
        target !== undefined && isGateway(target)
          ? 'pass-through-gateways'
          : 'uncontrolled-flow',
      );
      if (
        end === undefined ||
        (merges.length > 1 && (synchronizes || switchedOff))
      ) {
        successorOf.delete(id);
        kept = true;
      }
    }
  }
  if (successorOf.size === 0) return ir;

  // A token entering a removed gateway leaves through its one flow, so the
  // spliced flow takes the listeners of each removed out-flow after its own
  // (the rule at `isPlainFlow`).
  const spliced = (sf: SequenceFlow): SequenceFlow => {
    const take = [...(sf.takeListeners ?? [])];
    for (let at = sf.targetRef; successorOf.has(at);) {
      const out = outOf.get(at)!;
      take.push(...(out.takeListeners ?? []));
      at = out.targetRef;
    }
    return {
      ...sf,
      targetRef: resolve(sf.targetRef)!,
      ...(take.length > 0 && { takeListeners: take }),
    };
  };
  const flowElements = ir.flowElements.filter((fe) => !successorOf.has(fe.id));
  const sequenceFlows = ir.sequenceFlows
    .filter((sf) => !successorOf.has(sf.sourceRef))
    .map((sf) => (successorOf.has(sf.targetRef) ? spliced(sf) : sf));

  return { ...ir, flowElements, sequenceFlows };
}

// Operaton leaves any node but a gateway through every outgoing flow whose
// condition holds or that has none, takes the node's `default` only when no
// other is taken, and refuses to continue when none is
// (`BpmnActivityBehavior.performOutgoingBehavior`). That is what an inclusive
// fork, or a parallel fork with unconditioned flows, does when it sits behind
// the node's only flow. So does an exclusive gateway with one conditioned
// route and a default, which takes the route when it holds and the default
// otherwise, and an inclusive gateway with one conditioned flow and no
// default, which takes it or stops. The fork stays where the node routes
// differently:
// - `asyncAfter` makes each flow the node takes its own job: one job per
//   branch, where the node in front of a fork makes one.
// - a `class` or `delegateExpression` may be an `ActivityBehavior` that picks
//   its outgoing flow by id itself.
// - a multi-instance node's flows leave its body, so the node itself finds
//   no flow, looks for the `default` it names among its own, and fails.
// - a conditioned fork stays on any host the engine runs as its own scope
//   (`evaluatesInOwnScope`). Flows without a condition evaluate nothing, so
//   timing and scope cannot change a route.
// - a conditioned fork stays behind a script task, an expression service
//   task or a connector when the process has an error catcher anywhere:
//   those hosts call `leave()` inside their error propagation, so a condition
//   that throws reaches the catcher, which a gateway would not do.
// Where no condition holds and there is no default, both refuse, though the
// engine message then names the fork instead of the node, and the history
// records the fork as one more activity instance.
function inlineImplicitSplits(
  ir: FlowContainer,
  off: ReadonlySet<NormalizationName>,
  errorCaught: boolean,
): FlowContainer {
  const byId = new Map(ir.flowElements.map((fe) => [fe.id, fe]));
  const hostOf = new Map<string, string>();
  const defaultOf = new Map<string, string>();
  for (const fork of ir.flowElements) {
    if (!isGateway(fork) || fork.kind === 'eventBasedGateway') continue;
    if (!isInlinable(fork, off)) continue;
    const incoming = ir.sequenceFlows.filter((sf) => sf.targetRef === fork.id);
    const outgoing = ir.sequenceFlows.filter((sf) => sf.sourceRef === fork.id);
    if (incoming.length !== 1 || !isPlainFlow(incoming[0])) continue;
    if (!isForkOrSingleRoute(fork, outgoing)) continue;
    if (
      fork.kind === 'parallelGateway' &&
      outgoing.some((sf) => sf.conditionExpression !== undefined)
    )
      continue;
    const host = byId.get(incoming[0].sourceRef);
    if (host === undefined || isGateway(host)) continue;
    if (ir.sequenceFlows.filter((sf) => sf.sourceRef === host.id).length > 1)
      continue;
    if (host.asyncAfter === true) continue;
    if (
      outgoing.some((sf) => sf.conditionExpression !== undefined) &&
      (evaluatesInOwnScope(host, ir) ||
        (errorCaught && leavesInErrorPropagation(host)))
    )
      continue;
    if ('loop' in host && host.loop !== undefined) {
      if (host.loop.asyncAfter === true) continue;
      if (fork.kind !== 'parallelGateway' && fork.defaultFlowId !== undefined)
        continue;
    }
    if (
      'binding' in host &&
      (host.binding?.kind === 'class' ||
        host.binding?.kind === 'delegateExpression')
    )
      continue;
    hostOf.set(fork.id, host.id);
    if (fork.kind !== 'parallelGateway' && fork.defaultFlowId !== undefined)
      defaultOf.set(host.id, fork.defaultFlowId);
  }
  if (hostOf.size === 0) return ir;

  const flowElements = ir.flowElements
    .filter((fe) => !hostOf.has(fe.id))
    .map((fe) =>
      defaultOf.has(fe.id)
        ? ({ ...fe, defaultFlowId: defaultOf.get(fe.id) } as FlowElement)
        : fe,
    );
  const sequenceFlows = ir.sequenceFlows
    .filter((sf) => !hostOf.has(sf.targetRef))
    .map((sf) => ({
      ...sf,
      sourceRef: hostOf.get(sf.sourceRef) ?? sf.sourceRef,
    }));
  return { ...ir, flowElements, sequenceFlows };
}

// The comparison canonicalizes a flow condition inside the subset to `$` and
// the JSON of its parse tree; the disjointness check reads UEL text, so such a
// condition is written back as `${...}` first.
function readable(sf: SequenceFlow): SequenceFlow {
  const text = sf.conditionExpression;
  if (typeof text !== 'string' || !text.startsWith('${"')) return sf;
  try {
    const expr = JSON.parse(text.slice(1)) as JuelNode;
    const body = renderRawFallback({ kind: 'structured', expr });
    return { ...sf, conditionExpression: `\${${body}}` };
  } catch {
    return sf;
  }
}

// A fork leaves through two or more flows. A single-route split is an
// exclusive gateway with one conditioned route and a default, or an inclusive
// one with a conditioned flow and no default. An exclusive gateway also folds
// when its routes are conditioned and disjoint.
function isForkOrSingleRoute(
  gateway: Gateway,
  outgoing: SequenceFlow[],
): boolean {
  switch (gateway.kind) {
    case 'parallelGateway':
      return outgoing.length >= 2;
    case 'inclusiveGateway':
      return (
        outgoing.length >= 2 ||
        (outgoing.length === 1 &&
          gateway.defaultFlowId === undefined &&
          outgoing[0].conditionExpression !== undefined)
      );
    case 'exclusiveGateway':
      return (
        (outgoing.length === 2 &&
          gateway.defaultFlowId !== undefined &&
          outgoing.some(
            (sf) =>
              sf.id !== gateway.defaultFlowId &&
              sf.conditionExpression !== undefined,
          )) ||
        isDisjointChoice(outgoing.map(readable), gateway.defaultFlowId)
      );
    default:
      return false;
  }
}

// An exclusive gateway `G1` whose default is a plain flow into a second
// exclusive gateway `G2` with that one flow in, or into an inclusive one with a
// single conditioned flow and no default, selects like one exclusive gateway
// with `G1`'s routes, then `G2`'s, then `G2`'s default
// (`ExclusiveGatewayActivityBehavior.doLeave`, `InclusiveGatewayActivityBehavior`):
// the same conditions run in the same order on the same execution, and with no
// route holding both refuse. The history records `G2` as one more activity
// instance, and the engine message names `G2`. A `G2` with several flows in
// may hold several tokens and stays.
function mergeExclusiveCascades(
  ir: FlowContainer,
  off: ReadonlySet<NormalizationName>,
): FlowContainer {
  let current = ir;
  for (;;) {
    const next = mergeOneCascade(current, off);
    if (next === undefined) return current;
    current = next;
  }
}

function mergeOneCascade(
  ir: FlowContainer,
  off: ReadonlySet<NormalizationName>,
): FlowContainer | undefined {
  const byId = new Map(ir.flowElements.map((fe) => [fe.id, fe]));
  for (const first of ir.flowElements) {
    if (first.kind !== 'exclusiveGateway' || first.defaultFlowId === undefined)
      continue;
    if (!isInlinable(first, off)) continue;
    const link = ir.sequenceFlows.find((sf) => sf.id === first.defaultFlowId);
    if (link === undefined || !isPlainFlow(link)) continue;
    const second = byId.get(link.targetRef);
    if (second === undefined || second.id === first.id) continue;
    if (!isGateway(second) || !isInlinable(second, off)) continue;
    if (
      ir.sequenceFlows.filter((sf) => sf.targetRef === second.id).length !== 1
    )
      continue;
    const secondOut = ir.sequenceFlows.filter(
      (sf) => sf.sourceRef === second.id,
    );
    if (second.kind === 'inclusiveGateway') {
      if (
        secondOut.length !== 1 ||
        secondOut[0].conditionExpression === undefined ||
        second.defaultFlowId !== undefined
      )
        continue;
    } else if (second.kind !== 'exclusiveGateway') continue;

    const rest = ir.sequenceFlows.filter(
      (sf) => sf.id !== link.id && sf.sourceRef !== second.id,
    );
    const lastOfFirst = rest.map((sf) => sf.sourceRef).lastIndexOf(first.id);
    const moved = secondOut.map((sf) => ({ ...sf, sourceRef: first.id }));
    const merged = {
      ...withoutDefault(first),
      ...(second.kind === 'exclusiveGateway' &&
        second.defaultFlowId !== undefined && {
          defaultFlowId: second.defaultFlowId,
        }),
    } as FlowElement;
    return {
      ...ir,
      flowElements: ir.flowElements
        .filter((fe) => fe.id !== second.id)
        .map((fe) => (fe.id === first.id ? merged : fe)),
      sequenceFlows: [
        ...rest.slice(0, lastOfFirst + 1),
        ...moved,
        ...rest.slice(lastOfFirst + 1),
      ],
    };
  }
  return undefined;
}

// Whether any container of the process has an error boundary or an error
// event sub-process.
function hasErrorCatch(container: FlowContainer): boolean {
  return container.flowElements.some(
    (fe) =>
      (fe.kind === 'boundaryEvent' && fe.eventDefinition.kind === 'error') ||
      (fe.kind === 'subProcess' &&
        ((fe.triggeredByEvent === true &&
          fe.flowElements.some(
            (e) =>
              e.kind === 'startEvent' && e.eventDefinition?.kind === 'error',
          )) ||
          hasErrorCatch(fe))),
  );
}

// Whether `host` calls `leave()` inside `executeWithErrorPropagation`.
function leavesInErrorPropagation(host: FlowElement): boolean {
  return (
    host.kind === 'scriptTask' ||
    (host.kind === 'serviceTask' &&
      (host.binding?.kind === 'expression' ||
        host.binding?.kind === 'connector'))
  );
}

// Whether Operaton runs `host` as a scope of its own (`BpmnParse` makes one
// of each of these), so that the conditions on its flows see its local
// variables and still run before its output mapping and end listeners.
// A fork behind it evaluates them after the scope has ended.
function evaluatesInOwnScope(host: FlowElement, ir: FlowContainer): boolean {
  const h = host as {
    inputParameters?: unknown[];
    outputParameters?: unknown[];
    executionListeners?: { event: string }[];
    taskListeners?: { event: string }[];
    loop?: Parameters<typeof repeats>[0];
    binding?: { kind: string };
    messageName?: string;
  };
  return (
    (h.inputParameters?.length ?? 0) > 0 ||
    (h.outputParameters?.length ?? 0) > 0 ||
    (h.executionListeners ?? []).some((l) => l.event === 'end') ||
    (h.taskListeners ?? []).some((l) => l.event === 'timeout') ||
    repeats(h.loop) ||
    // The result of a decision and the variables of a worker are local.
    h.binding?.kind === 'decision' ||
    h.binding?.kind === 'external' ||
    host.kind === 'subProcess' ||
    host.kind === 'callActivity' ||
    host.kind === 'intermediateCatchEvent' ||
    (host.kind === 'intermediateThrowEvent' &&
      host.eventDefinition.kind === 'compensation') ||
    (host.kind === 'receiveTask' && h.messageName !== undefined) ||
    // An event caught on the host makes it the scope that catches it,
    // except for compensation.
    ir.flowElements.some(
      (fe) =>
        fe.kind === 'boundaryEvent' &&
        fe.attachedToRef === host.id &&
        fe.eventDefinition.kind !== 'compensation',
    )
  );
}

// The printer gives each join that takes only some of a parallel fork's routes
// a settings-free fork of its own behind that fork. Every route still starts
// at once, so the inner fork's routes are the outer one's. An outer fork with
// `asyncAfter` makes a job per outgoing flow, so it keeps its inner forks.
function mergeNestedForks(
  ir: FlowContainer,
  off: ReadonlySet<NormalizationName>,
): FlowContainer {
  const byId = new Map(ir.flowElements.map((fe) => [fe.id, fe]));
  const outerOf = new Map<string, string>();
  for (const fork of ir.flowElements) {
    if (fork.kind !== 'parallelGateway' || !isInlinable(fork, off)) continue;
    const incoming = ir.sequenceFlows.filter((sf) => sf.targetRef === fork.id);
    const outgoing = ir.sequenceFlows.filter((sf) => sf.sourceRef === fork.id);
    if (incoming.length !== 1 || !isPlainFlow(incoming[0])) continue;
    if (outgoing.length < 2) continue;
    if (outgoing.some((sf) => sf.conditionExpression !== undefined)) continue;
    const outer = byId.get(incoming[0].sourceRef);
    if (outer?.kind !== 'parallelGateway' || outer.asyncAfter === true)
      continue;
    outerOf.set(fork.id, outer.id);
  }
  // A fork nested in a nested fork resolves to the outermost; a cycle of
  // forks nothing enters is kept whole.
  const resolve = (id: string): string | undefined => {
    const seen = new Set<string>();
    let at = id;
    while (outerOf.has(at)) {
      if (seen.has(at)) return undefined;
      seen.add(at);
      at = outerOf.get(at)!;
    }
    return at;
  };
  // Decided before deleting: a deletion would let the rest of a cycle resolve.
  const cyclic = [...outerOf.keys()].filter((id) => resolve(id) === undefined);
  for (const id of cyclic) outerOf.delete(id);
  if (outerOf.size === 0) return ir;

  // The inner fork's flows take the place of the flow into it: the engine
  // starts the outer fork's branches in order, each running into the inner
  // fork before the next one starts.
  const spliced = (sf: SequenceFlow): SequenceFlow[] =>
    outerOf.has(sf.targetRef)
      ? ir.sequenceFlows
          .filter((inner) => inner.sourceRef === sf.targetRef)
          .flatMap(spliced)
      : [sf];
  const flowElements = ir.flowElements.filter((fe) => !outerOf.has(fe.id));
  const sequenceFlows = ir.sequenceFlows
    .filter((sf) => !outerOf.has(sf.sourceRef))
    .flatMap(spliced)
    .map((sf) =>
      outerOf.has(sf.sourceRef)
        ? { ...sf, sourceRef: resolve(sf.sourceRef)! }
        : sf,
    );
  return { ...ir, flowElements, sequenceFlows };
}

// A parallel or event-based gateway leaves through every flow, or starts the
// race, without reading a condition
// (`ParallelGatewayActivityBehavior`, `EventBasedGatewayActivityBehavior`).
function withoutIgnoredConditions(ir: FlowContainer): FlowContainer {
  const ignoring = new Set(
    ir.flowElements
      .filter(
        (fe) =>
          fe.kind === 'parallelGateway' || fe.kind === 'eventBasedGateway',
      )
      .map((fe) => fe.id),
  );
  if (!ir.sequenceFlows.some((sf) => ignoring.has(sf.sourceRef))) return ir;
  return {
    ...ir,
    sequenceFlows: ir.sequenceFlows.map((sf) => {
      if (!ignoring.has(sf.sourceRef)) return sf;
      const { conditionExpression: _read, ...plain } = sf;
      return plain;
    }),
  };
}

// Operaton starts an element of a container only from one of these: a start
// event; an event sub-process, which listens while its container runs; a
// boundary event of a started host; a link catch, since the flow into a link
// throw is rewired onto the catch of the same name (`BpmnParse` link event
// targets); a compensation handler, which its boundary's association makes
// the host's handler (`BpmnParse.parseAssociation`); and the target of any
// flow of a started element. A container without a start event is refused at
// deployment (`BpmnParse`, "must define a startEvent element"), so one that
// has none is left whole. Anything else never runs, as a flow it cannot reach
// leaves it to a started element.
// An exception, not bookkeeping: process instance modification starts any
// activity directly (`ActivityBeforeInstantiationCmd`,
// `ActivityAfterInstantiationCmd`), so the original can run what the
// comparison leaves out. A removed sub-process takes its body with it.
function withoutUnreachable(ir: FlowContainer): FlowContainer {
  if (!ir.flowElements.some((fe) => fe.kind === 'startEvent')) return ir;
  const linkName = (fe: FlowElement): string | undefined =>
    'eventDefinition' in fe && fe.eventDefinition?.kind === 'link'
      ? fe.eventDefinition.linkName
      : undefined;
  const live = new Set<string>();
  const pending: string[] = ir.flowElements
    .filter(
      (fe) =>
        fe.kind === 'startEvent' ||
        (fe.kind === 'subProcess' && fe.triggeredByEvent === true),
    )
    .map((fe) => fe.id);
  do {
    for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
      if (live.has(id)) continue;
      live.add(id);
      for (const sf of ir.sequenceFlows)
        if (sf.sourceRef === id) pending.push(sf.targetRef);
    }
    const thrown = new Set(
      ir.flowElements
        .filter((fe) => fe.kind === 'intermediateThrowEvent' && live.has(fe.id))
        .map(linkName),
    );
    for (const fe of ir.flowElements) {
      if (fe.kind === 'boundaryEvent') {
        if (live.has(fe.attachedToRef)) pending.push(fe.id);
        if (live.has(fe.id) && fe.compensationHandler !== undefined)
          pending.push(fe.compensationHandler);
      } else if (fe.kind === 'intermediateCatchEvent') {
        const name = linkName(fe);
        if (name !== undefined && thrown.has(name)) pending.push(fe.id);
      }
    }
  } while (pending.some((id) => !live.has(id)));
  if (ir.flowElements.every((fe) => live.has(fe.id))) return ir;
  // A parallel gateway waits for a token on every flow into it, and an
  // inclusive one fires as soon as the tokens at it reach its count of
  // incoming flows (`InclusiveGatewayActivityBehavior.activatesGateway`), so a
  // dead step that flows into either changes when it fires and stays, with
  // the host of a boundary.
  const joins = new Set(
    ir.flowElements
      .filter(
        (fe) => fe.kind === 'parallelGateway' || fe.kind === 'inclusiveGateway',
      )
      .map((fe) => fe.id),
  );
  const joined = ir.sequenceFlows.filter(
    (sf) =>
      !live.has(sf.sourceRef) &&
      live.has(sf.targetRef) &&
      joins.has(sf.targetRef),
  );
  const kept = new Set(live);
  for (const sf of joined) {
    kept.add(sf.sourceRef);
    const source = ir.flowElements.find((fe) => fe.id === sf.sourceRef);
    if (source?.kind === 'boundaryEvent') kept.add(source.attachedToRef);
  }
  return {
    ...ir,
    flowElements: ir.flowElements.filter((fe) => kept.has(fe.id)),
    sequenceFlows: ir.sequenceFlows.filter(
      (sf) => kept.has(sf.sourceRef) && kept.has(sf.targetRef),
    ),
  };
}

// An exclusive gateway takes the first non-default flow in document order
// whose condition holds or that has none, so a flow behind an always-taken
// one (no condition, or the constant `true`), and the default, never run. A
// gateway with such a route first and conditioned routes after it, or with a
// default beside it, deploys, so the original can hold the dropped flows too.
// Their targets stay.
// An inclusive gateway takes the default only when no other flow is selected
// (`InclusiveGatewayActivityBehavior`), and an always-taken flow is always
// selected, so beside one the default never runs; every other flow of an
// inclusive gateway is evaluated and stays.
// A flow a parallel gateway counts on, or that is a step's only way to an
// inclusive one, stays though nothing takes it (`changesAJoin`): dropping it
// would let the join go on.
function withoutShadowedRoutes(ir: FlowContainer): FlowContainer {
  const dropped = new Set<string>();
  const cleared = new Set<string>();
  for (const fe of ir.flowElements) {
    if (fe.kind !== 'exclusiveGateway' && fe.kind !== 'inclusiveGateway')
      continue;
    const routes = ir.sequenceFlows.filter(
      (sf) => sf.sourceRef === fe.id && sf.id !== fe.defaultFlowId,
    );
    const first = routes.findIndex((sf) =>
      isAlwaysTaken(sf.conditionExpression),
    );
    if (first < 0) continue;
    const shadowed =
      fe.kind === 'exclusiveGateway'
        ? routes.slice(first + 1).map((sf) => sf.id)
        : [];
    if (fe.defaultFlowId !== undefined) shadowed.push(fe.defaultFlowId);
    const remaining = {
      ...ir,
      sequenceFlows: ir.sequenceFlows.filter((sf) => !dropped.has(sf.id)),
    };
    if (changesAJoin(remaining, new Set(shadowed))) continue;
    if (fe.defaultFlowId !== undefined) cleared.add(fe.id);
    for (const id of shadowed) dropped.add(id);
  }
  if (dropped.size === 0) return ir;
  return {
    ...ir,
    flowElements: ir.flowElements.map((fe) =>
      cleared.has(fe.id) ? withoutDefault(fe) : fe,
    ),
    sequenceFlows: ir.sequenceFlows.filter((sf) => !dropped.has(sf.id)),
  };
}

// A default that is the node's only flow is taken like any plain flow, on
// every kind of node (`BpmnActivityBehavior.performOutgoingBehavior`).
function withoutSoleDefaults(ir: FlowContainer): FlowContainer {
  const sole = (fe: FlowElement): boolean => {
    if (!('defaultFlowId' in fe) || fe.defaultFlowId === undefined)
      return false;
    const out = ir.sequenceFlows.filter((sf) => sf.sourceRef === fe.id);
    return (
      out.length === 1 &&
      out[0].id === fe.defaultFlowId &&
      out[0].conditionExpression === undefined
    );
  };
  if (!ir.flowElements.some(sole)) return ir;
  return {
    ...ir,
    flowElements: ir.flowElements.map((fe) =>
      sole(fe) ? withoutDefault(fe) : fe,
    ),
  };
}

// The engine stores a gateway's documentation as a property and never reads it
// during a run. The script has no slot for it, so it is a difference only
// while `gateway-names` is off.
function withoutGatewayDocumentation(ir: FlowContainer): FlowContainer {
  const documented = (fe: FlowElement): boolean =>
    isGateway(fe) && fe.documentation !== undefined;
  if (!ir.flowElements.some(documented)) return ir;
  return {
    ...ir,
    flowElements: ir.flowElements.map((fe) => {
      if (!documented(fe)) return fe;
      const { documentation: _text, ...rest } = fe as Gateway;
      return rest as FlowElement;
    }),
  };
}

function withoutDefault(fe: FlowElement): FlowElement {
  const { defaultFlowId: _default, ...rest } = fe as FlowElement & {
    defaultFlowId?: string;
  };
  return rest as FlowElement;
}

// Operaton's exclusive gateway skips its `default` and takes the first other
// flow in document order that has no condition or one that holds
// (`ExclusiveGatewayActivityBehavior`). The first unconditioned route wins, so
// what follows it never runs (`withoutShadowedRoutes`), and an unconditioned
// last route behind only conditioned ones is taken exactly when a default
// would be. An inclusive gateway always takes an unconditioned flow, so there
// it is no default.
function withLastRouteDefaults(ir: FlowContainer): FlowContainer {
  const flowElements = ir.flowElements.map((fe): FlowElement => {
    if (fe.kind !== 'exclusiveGateway' || fe.defaultFlowId !== undefined)
      return fe;
    const routes = ir.sequenceFlows.filter((sf) => sf.sourceRef === fe.id);
    const fallback = routes.findIndex(
      (sf) => sf.conditionExpression === undefined,
    );
    if (routes.length < 2 || fallback !== routes.length - 1) return fe;
    return { ...fe, defaultFlowId: routes[fallback].id };
  });
  return { ...ir, flowElements };
}

// One carrying a job setting or a listener stays, or that would vanish from
// both sides of the comparison. Documentation is gone from every gateway while
// `gateway-names` is on (`withoutGatewayDocumentation`), so it bars inlining
// only while that is off. The script carries the label of every gateway that
// stays, and none of one removed here, so a named one may be removed only
// while `gateway-names` is on, its label going with it.
function isInlinable(
  gateway: Gateway,
  off: ReadonlySet<NormalizationName>,
): boolean {
  return (
    !ENGINE_KEYS.some((key) => key in gateway) &&
    gateway.executionListeners === undefined &&
    gateway.documentation === undefined &&
    (gateway.name === undefined || !off.has('gateway-names'))
  );
}

// `undefined` skips the element; ties get a positional `#n` suffix.
function buildCanonicalIds(
  ir: FlowContainer,
  signatureOf: (fe: FlowElement) => string | undefined,
): Map<string, string> {
  const map = new Map<string, string>();
  const signatureCount = new Map<string, number>();
  for (const fe of ir.flowElements) {
    const signature = signatureOf(fe);
    if (signature === undefined) continue;

    const seen = signatureCount.get(signature) ?? 0;
    signatureCount.set(signature, seen + 1);
    map.set(fe.id, seen === 0 ? signature : `${signature}#${seen}`);
  }
  return map;
}

// After join inlining, a hand-named gateway and its synthesized twin share
// their adjacency. A neighbouring gateway is named by its kind and a
// neighbouring boundary event by its trigger, since their own ids differ
// between the two sides.
function gatewaySignature(
  fe: FlowElement,
  ir: FlowContainer,
  hostKey: (id: string) => string,
): string | undefined {
  if (!isGateway(fe)) return undefined;

  const name = (id: string): string => {
    const el = ir.flowElements.find((e) => e.id === id);
    if (el !== undefined && isGateway(el)) return `gateway:${el.kind}`;
    // A boundary's id is minted differently on each side.
    return el === undefined ? id : (boundarySignature(el, hostKey) ?? id);
  };
  const incoming = ir.sequenceFlows
    .filter((sf) => sf.targetRef === fe.id)
    .map((sf) => name(sf.sourceRef))
    .sort();
  const outgoing = ir.sequenceFlows
    .filter((sf) => sf.sourceRef === fe.id)
    .map((sf) => name(sf.targetRef))
    .sort();

  return `Gateway_${fe.kind}_[in:${incoming.join(',')}]_[out:${outgoing.join(',')}]`;
}

// A handler's synthesized id moves when statements re-order, so key it by its
// trigger; two handlers with one trigger are a validator error.
function eventSubProcessSignature(fe: FlowElement): string | undefined {
  if (fe.kind !== 'subProcess' || fe.triggeredByEvent !== true)
    return undefined;

  const start = fe.flowElements.find((e) => e.kind === 'startEvent');
  const def = start?.kind === 'startEvent' ? start.eventDefinition : undefined;
  const kind = def?.kind ?? 'unknown';
  const code = definitionPayloadKey(def);
  const interrupting =
    start?.kind === 'startEvent' && start.isInterrupting === false
      ? 'non-interrupting'
      : 'interrupting';

  return `EventSubProcess_[trigger:${kind}]_[code:${code}]_[${interrupting}]`;
}

// The `_2` suffix separating two same-trigger boundaries on one host is not
// stable on import, since moddle may present them in either order.
function boundarySignature(
  fe: FlowElement,
  hostKey: (id: string) => string,
): string | undefined {
  if (fe.kind !== 'boundaryEvent') return undefined;

  const code = definitionPayloadKey(fe.eventDefinition);
  const interrupting =
    fe.cancelActivity === false ? 'non-interrupting' : 'interrupting';

  return `Boundary_[host:${hostKey(fe.attachedToRef)}]_[trigger:${fe.eventDefinition.kind}]_[code:${code}]_[${interrupting}]`;
}

function flowConditionKey(flow: SequenceFlow, absent: string): string {
  return flow.conditionExpression === undefined
    ? absent
    : conditionKey(flow.conditionExpression);
}

function definitionPayloadKey(def: EventDefinition | undefined): string {
  if (def === undefined) return '<none>';
  switch (def.kind) {
    case 'error':
      return def.errorCode ?? '<catch-all>';
    case 'escalation':
      return def.escalationCode ?? '<catch-all>';
    case 'message':
      return def.messageName ?? '<none>';
    case 'signal':
      return def.signalName;
    case 'link':
      return def.linkName;
    case 'timer':
      return `${def.timerKind} ${def.expression}`;
    case 'conditional':
      return conditionKey(def.condition);
    // Constants cannot collide: one undo block per container, one cancel
    // handler per block, and terminate is never a trigger.
    case 'compensation':
      return '<compensation>';
    case 'terminate':
      return '<terminate>';
    case 'cancel':
      return '<cancel>';
    default: {
      const exhaustive: never = def;
      return JSON.stringify(exhaustive);
    }
  }
}

// The DSL has no syntax for a flow id, so every flow is keyed by its ends.
function normalizeFlow(
  sf: SequenceFlow,
  canonicalId: (id: string) => string,
  rekey: boolean,
): SequenceFlow {
  const sourceRef = canonicalId(sf.sourceRef);
  const targetRef = canonicalId(sf.targetRef);
  return {
    ...sf,
    id: rekey ? `Flow_${sourceRef}_${targetRef}` : sf.id,
    sourceRef,
    targetRef,
  };
}
