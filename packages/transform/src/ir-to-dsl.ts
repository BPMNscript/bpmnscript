/**
 * IR -> DSL, the inverse of `astToIr`. Dominator patterns (ADR 0014) fold what
 * they can; the rest degrades to `goto`, else an {@link UNSTRUCTURED_MARKER}.
 * Matched gateways are elided: the desugarer derives gateway ids from
 * structural coordinates, so re-parsing re-synthesizes the same ids.
 */

import {
  BUSINESS_KEY_FIELD_KEY,
  CALL_MAPPER_KEY_BY_KIND,
  CALL_TARGET_KEYS,
  DATE_PATTERN_KEY,
  DOCUMENTATION_KEY,
  ELSE_FAIL_WORD,
  CONNECTOR_BINDING_KEY,
  TENANT_KEY,
  END_TRIGGERS,
  ENGINE_KEYS,
  type EngineKey,
  ERROR_MAPPING_HEAD,
  ERROR_MAPPING_WHEN,
  ENGINE_ID_TEXT,
  EXPRESSION_ANYWHERE,
  EXPRESSION_OPEN,
  EXTERNAL_BINDING_KEY,
  EXTERNAL_TASK_EL_NAME,
  fenceFor,
  FORM_PROPERTIES_WORD,
  FORM_PROPERTY_UNTYPED,
  FORM_PROPERTY_VARIABLE_KEY,
  FIELD_DIRECTION,
  FLOW_LISTENER_EVENT,
  formatPlainWordList,
  formFieldVariableType,
  formPropertyVariableSource,
  HISTORY_TIME_TO_LIVE_NONE,
  isPlainName,
  INPUT_DIRECTION,
  isReservedName,
  printName,
  joinSettingKey,
  LABEL_KEY,
  isNonBooleanType,
  LOOP_VARIABLES,
  nonBooleanShape,
  OUTPUT_DIRECTION,
  PROCESS_ENGINE_HEADER_KEYS,
  PROCESS_PRIORITY_KEYS,
  STARTABLE_KEY,
  PROPERTY_DIRECTION,
  REQUEST_DIRECTION,
  RESPONSE_DIRECTION,
  runSettingKey,
  SCRIPT_RESOURCE_WORD,
  singleTemplateBody,
  TASK_PRIORITY_KEY,
  TIMER_PARTICLE_BY_KIND,
  TYPE_BINDING_KEY,
  USER_TASK_SETTING_KEYS,
  USER_TASK_VERBATIM_KEYS,
  VALUE_DOCUMENTATION_KEYS,
  VARIABLE_DECLARATION_EXPRESSION_KEYS,
  VARIABLE_DECLARATION_KEYS,
  VARIABLE_EVENTS_KEY,
  VARIABLE_NAME_KEY,
  JUEL_LITERAL_WORDS,
  JUEL_RESERVED_WORDS,
  withoutStringLiterals,
} from '@bpmn-script/language';
import type { ConditionProbe, VarType } from '@bpmn-script/language';
import type {
  BpmnDocument,
  BpmnProcess,
  ConditionValue,
  CallableBinding,
  CallVariableMapping,
  CodeBinding,
  EndEventDefinition,
  EngineAttributes,
  ErrorMapping,
  EventDefinition,
  ExtensionProperty,
  FlowContainer,
  FlowElement,
  FormField,
  FormFieldConstraint,
  FormFieldValue,
  FormProperty,
  FormReference,
  Gateway,
  IoMapped,
  IoValue,
  JobSettings,
  ListenerBinding,
  Named,
  Repeatable,
  ScriptSource,
  SequenceFlow,
  ServiceTaskBinding,
  SettingsCarrier,
  VariableDeclaration,
} from './ir/types.js';
import {
  carriesFields,
  conditionSource,
  eventIdentities,
  gatewayDefaultFlowId,
  isGateway,
  repeats,
  splitTimerJobSettings,
} from './ir/types.js';
import {
  boundaryEventIdBase,
  CATCH_EVENT_PREFIX,
  claimDeclarationName,
  claimId,
  isMintedEndId,
  isMintedStartId,
  makeSequenceFlowId,
  THROW_EVENT_PREFIX,
} from './synthesize-ids.js';
import { oneLine } from './errors.js';
import { derivedName, HISTORY_TIME_TO_LIVE } from './ir-to-xml.js';
import { analyzeCfg, type CfgAnalysis, closure } from './cfg-analysis.js';
import { changesAJoin, isDisjointChoice } from './route-semantics.js';
import {
  bareExpression,
  escapeQuoted,
  type JuelNode,
  parseJuel,
  renderRawFallback,
} from './juel.js';

export const INDENT = '  ';

/**
 * One entry per line, except a fenced script body: indenting inside the fence
 * would rewrite the code.
 */
type Lines = string[];

/**
 * Each code's name as printed, keyed by code, and the type the validator
 * gives each variable the printed script declares.
 */
interface PrintNames {
  error: Map<string, string>;
  escalation: Map<string, string>;
  types: ReadonlyMap<string, VarType>;
  /** The printed name of each event handler a boundary attaches to, by id. */
  handlers: ReadonlyMap<string, string>;
}

export type PrintContainer = Pick<FlowContainer, 'id' | 'flowElements'>;

export type PrintWarningCategory =
  | 'label'
  | 'documentation'
  | 'droppedEdge'
  | 'defaultFlow'
  | 'degradedSplit'
  | 'droppedCondition'
  | 'refusedStatement'
  | 'droppedSetting'
  | 'skippedJoin'
  | 'addedJoin'
  | 'changedJoin'
  | 'nestedFork'
  | 'foldedGateway'
  | 'unreachable';

/** `message` follows the same headline-and-notes shape as an import warning. */
export interface PrintWarning {
  elementId: string;
  category: PrintWarningCategory;
  message: string;
}

/**
 * Prints each process as a block of its own, one blank line apart, with the
 * warnings in process order.
 */
export function irToDsl(document: BpmnDocument): {
  source: string;
  warnings: PrintWarning[];
} {
  const taken = new Set(document.flatMap((process) => allIds(process)));
  const printed = document.map((model) => printProcess(model, taken));
  return {
    source: printed.map((block) => block.source).join('\n'),
    warnings: printed.flatMap((block) => block.warnings),
  };
}

function allIds(container: FlowContainer): string[] {
  return [
    container.id,
    ...container.flowElements.flatMap((el) =>
      el.kind === 'subProcess' ? allIds(el) : [el.id],
    ),
  ];
}

/**
 * A handler gets a name only when a boundary attaches to it, since a boundary's
 * host is a statement name. The id stays when a statement may carry it, as the
 * compiler then gives the rebuilt handler the same id; otherwise the name is
 * derived from it and claimed in `taken`.
 */
function handlerNames(
  container: FlowContainer,
  taken: Set<string>,
): Map<string, string> {
  const names = new Map<string, string>();
  const hosts = new Set(
    container.flowElements.flatMap((el) =>
      isBoundary(el) ? [el.attachedToRef] : [],
    ),
  );
  for (const el of container.flowElements) {
    if (isHandler(el) && hosts.has(el.id)) {
      names.set(
        el.id,
        ENGINE_ID_TEXT.test(el.id) && !isReservedName(el.id, container.id)
          ? el.id
          : claimId(`Handler_${el.id.replace(/[^\w.-]/g, '_')}`, taken),
      );
    }
    if (el.kind === 'subProcess') {
      for (const [id, name] of handlerNames(el, taken)) names.set(id, name);
    }
  }
  return names;
}

function printProcess(
  model: BpmnProcess,
  taken: Set<string>,
): {
  source: string;
  warnings: PrintWarning[];
} {
  const warnings: PrintWarning[] = [];
  const process = withNestedForks(
    withoutUnreachable(model, warnings),
    warnings,
  );
  const codes = codeDeclarations(process);
  const names: PrintNames = {
    ...codes.names,
    types: variableTypes(process),
    handlers: handlerNames(process, taken),
  };
  warnGatewayDocumentation(process, warnings);
  warnRefusedStatements(process, warnings);

  const body = printBody(process, warnings, names, {
    placed: new Set(),
    missed: new Set(),
  });

  const declarations = [
    ...codes.lines.map((line) => INDENT + line),
    ...variableDecls(process),
  ];

  // Above the declarations, an `on start` line never sits right over the
  // `start` statement.
  const listeners = (process.executionListeners ?? [])
    .flatMap((listener) => renderListener(listener.event, listener.binding))
    .map((line) => INDENT + line);

  const header = buildProcessHeader(process, names);
  const lines = [
    header,
    ...listeners,
    ...declarations,
    ...body.map((l) => INDENT + l),
    '}',
  ];
  return { source: lines.join('\n') + '\n', warnings };
}

/**
 * Operaton deploys an element nothing leads to and never runs it, but every
 * statement of a script has a way in, so it would draw "this step can never
 * run". Where a container has no start event, every element without a route in
 * is an entry, as the printer treats it.
 */
function withoutUnreachable<T extends FlowContainer>(
  container: T,
  warnings: PrintWarning[],
): T {
  const { next, lead } = flowGraph(
    container.flowElements,
    container.sequenceFlows,
  );
  const linkName = (el: FlowElement): string | undefined =>
    'eventDefinition' in el && el.eventDefinition?.kind === 'link'
      ? el.eventDefinition.linkName
      : undefined;
  for (const el of container.flowElements) {
    if (el.kind !== 'intermediateThrowEvent' || linkName(el) === undefined) {
      continue;
    }
    for (const other of container.flowElements) {
      if (
        other.kind === 'intermediateCatchEvent' &&
        linkName(other) === linkName(el)
      ) {
        lead(el.id, other.id);
      }
    }
  }
  // An undo step has no flow in: it runs only through its boundary's association.
  for (const el of container.flowElements) {
    if (isBoundary(el) && el.compensationHandler !== undefined) {
      lead(el.id, el.compensationHandler);
    }
  }
  const hasStart = container.flowElements.some(
    (el) => el.kind === 'startEvent',
  );
  const entries = container.flowElements
    .filter(
      (el) =>
        el.kind === 'startEvent' ||
        isHandler(el) ||
        (!hasStart &&
          !isBoundary(el) &&
          !container.sequenceFlows.some((f) => f.targetRef === el.id)),
    )
    .map((el) => el.id);
  const live = closure(entries, (n) => next.get(n) ?? []);
  const dead = new Set(
    container.flowElements.map((el) => el.id).filter((id) => !live.has(id)),
  );
  for (const id of dead) warnings.push(unreachableWarning(id));
  return {
    ...container,
    flowElements: container.flowElements
      .filter((el) => !dead.has(el.id))
      .map((el) =>
        el.kind === 'subProcess' ? withoutUnreachable(el, warnings) : el,
      ),
    sequenceFlows: container.sequenceFlows.filter(
      (f) => !dead.has(f.sourceRef) && !dead.has(f.targetRef),
    ),
  };
}

function unreachableWarning(elementId: string): PrintWarning {
  return {
    elementId,
    category: 'unreachable',
    message:
      `'${elementId}' was left out of the script, since no route reaches it\n` +
      'note: the engine never runs it either, but a start-before-activity on its id finds nothing in the rebuilt process',
  };
}

/**
 * A parallel fork starts every route at once, so routes meeting at a join of
 * their own before the fork's own join can leave from a fork of their own
 * without changing what runs. That gives each join a block of its own to close:
 * the script has no form for a join that takes only some of a block's
 * branches.
 */
function withNestedForks<T extends FlowContainer>(
  container: T,
  warnings: PrintWarning[],
): T {
  const elements = [...container.flowElements];
  const origin = new Map<string, string>();
  // Per original fork, whether a nesting moved a branch: the inner fork
  // takes the place of the group's first flow.
  const reordered = new Map<string, boolean>();
  let flows = container.sequenceFlows;
  const taken = new Set([...elements, ...flows].map((x) => x.id));
  for (let nested = true; nested;) {
    nested = false;
    for (const fork of elements) {
      if (fork.kind !== 'parallelGateway') continue;
      const outs = flows.filter((f) => f.sourceRef === fork.id);
      const group = ownJoinGroup(fork.id, outs, elements, flows);
      if (group === undefined) continue;
      const inner = claimId(`${fork.id}_fork`, taken);
      const entry = makeSequenceFlowId(fork.id, inner, taken);
      const original = origin.get(fork.id) ?? fork.id;
      const at = group.map((f) => outs.indexOf(f));
      const adjacent = Math.max(...at) - Math.min(...at) === group.length - 1;
      reordered.set(original, (reordered.get(original) ?? false) || !adjacent);
      origin.set(inner, original);
      elements.splice(elements.indexOf(fork) + 1, 0, {
        kind: 'parallelGateway',
        id: inner,
      });
      flows = flows.flatMap((f) => {
        if (!group.includes(f)) return [f];
        const moved = { ...f, sourceRef: inner };
        return f === group[0]
          ? [{ id: entry, sourceRef: fork.id, targetRef: inner }, moved]
          : [moved];
      });
      nested = true;
      break;
    }
  }
  for (const [forkId, moved] of reordered) {
    warnings.push(nestedForkWarning(forkId, moved));
  }
  return {
    ...container,
    flowElements: elements.map((el) =>
      el.kind === 'subProcess' ? withNestedForks(el, warnings) : el,
    ),
    sequenceFlows: flows,
  };
}

function nestedForkWarning(forkId: string, reordered: boolean): PrintWarning {
  return {
    elementId: forkId,
    category: 'nestedFork',
    message: reordered
      ? `gateway '${forkId}' was printed as nested 'parallel' blocks that start its branches in another order\n` +
        'note: Operaton starts branches in document order, and a join that takes only some of them needs them in a block of their own'
      : `gateway '${forkId}' was printed as nested 'parallel' blocks\n` +
        'note: each join that takes only some branches gets a fork of its own, and every branch still starts at once',
  };
}

/**
 * The routes out of `forkId` that all run into one parallel join and nowhere
 * else, when some other route runs into a different join. A join whose every
 * route in starts inside one route's region belongs to that route.
 */
function ownJoinGroup(
  forkId: string,
  outs: readonly SequenceFlow[],
  elements: readonly FlowElement[],
  flows: readonly SequenceFlow[],
): SequenceFlow[] | undefined {
  if (outs.length < 3) return undefined;
  const { next, prev } = flowGraph(elements, flows);
  const joins = new Set(
    elements
      .filter(
        (el) =>
          el.kind === 'parallelGateway' && (prev.get(el.id)?.length ?? 0) > 1,
      )
      .map((el) => el.id),
  );
  const routes = outs.map((f) => {
    const region = new Set([f.targetRef]);
    const exits = new Set<string>();
    for (let grew = true; grew;) {
      grew = false;
      exits.clear();
      for (const n of region) {
        for (const m of next.get(n) ?? []) {
          if (region.has(m) || m === forkId) continue;
          if (joins.has(m) && !prev.get(m)!.every((p) => region.has(p))) {
            exits.add(m);
          } else {
            region.add(m);
            grew = true;
          }
        }
      }
    }
    return { f, region, exits: [...exits] };
  });
  const joinedAlone = (join: string) =>
    routes.filter((r) => r.exits.length === 1 && r.exits[0] === join);
  for (const join of new Set(routes.flatMap((r) => r.exits))) {
    const group = joinedAlone(join);
    if (
      group.length >= 2 &&
      group.length < routes.length &&
      prev.get(join)!.every((p) => group.some((r) => r.region.has(p))) &&
      routes.some((r) => r.exits.some((e) => e !== join))
    ) {
      return group.map((r) => r.f);
    }
  }
  return undefined;
}

/**
 * An undo step has no sequence flow: its boundary's association is the only
 * way in, so it prints inside that boundary's block and nowhere else.
 */
function compensationHandlerIds(container: FlowContainer): Set<string> {
  return new Set(
    container.flowElements.flatMap((el) =>
      isBoundary(el) && el.compensationHandler !== undefined
        ? [el.compensationHandler]
        : [],
    ),
  );
}

/** Flows plus the hop from each boundary event's host into it. */
function flowGraph(
  elements: readonly FlowElement[],
  flows: readonly SequenceFlow[],
) {
  const next = new Map<string, string[]>();
  const prev = new Map<string, string[]>();
  const lead = (from: string, to: string): void => {
    next.set(from, [...(next.get(from) ?? []), to]);
    prev.set(to, [...(prev.get(to) ?? []), from]);
  };
  for (const f of flows) lead(f.sourceRef, f.targetRef);
  for (const el of elements) if (isBoundary(el)) lead(el.attachedToRef, el.id);
  return { next, prev, lead };
}

const GATEWAY_HAS_NO_STATEMENT = [
  'note: the script derives every split and every merge from its block ' +
    'structure, so no statement here carries it, and the process runs the ' +
    'same without it',
];

/** Reported once the walk shows the gateway has no statement to carry it. */
function gatewayLabelWarning(gatewayId: string, name: string): PrintWarning {
  return {
    elementId: gatewayId,
    category: 'label',
    message: [
      `label '${oneLine(name)}' on gateway '${gatewayId}' was not written to the script`,
      ...GATEWAY_HAS_NO_STATEMENT,
    ].join('\n'),
  };
}

/**
 * Gateways only: `xmlToIr` reports every other element's elided documentation,
 * so a wider rule would report it twice.
 */
function warnGatewayDocumentation(
  container: FlowContainer,
  warnings: PrintWarning[],
): void {
  for (const el of container.flowElements) {
    if ('flowElements' in el) {
      warnGatewayDocumentation(el, warnings);
      continue;
    }
    if (!isGateway(el)) continue;
    if (el.documentation !== undefined) {
      warnings.push({
        elementId: el.id,
        category: 'documentation',
        message: [
          `documentation on gateway '${el.id}' was not written to the script`,
          ...GATEWAY_HAS_NO_STATEMENT,
        ].join('\n'),
      });
    }
  }
}

/**
 * A synthesized end printed for its position is reported by the emitter, which
 * alone knows the position.
 */
function warnRefusedStatements(
  container: FlowContainer,
  warnings: PrintWarning[],
  startTriggerSuppressed = false,
): void {
  for (const el of container.flowElements) {
    if (
      !isElidedOnPrint(el, container, startTriggerSuppressed) &&
      isReservedName(el.id, container.id)
    ) {
      warnings.push(reservedNameWarning(el.id));
    }
    if (el.kind === 'subProcess') {
      warnRefusedStatements(el, warnings, el.triggeredByEvent === true);
    }
  }
}

function reservedNameWarning(elementId: string): PrintWarning {
  return {
    elementId,
    category: 'refusedStatement',
    message:
      `step '${elementId}' has a name the script keeps for the names it derives itself\n` +
      'note: the printed script draws an error there when it is read back\n' +
      'help: rename the step in the model and print it again',
  };
}

interface Branch {
  route: SequenceFlow;
  join: string | undefined;
  ownEntry?: string;
  outer?: Branch;
}

/**
 * Flows whose take lines printed, and those a route could not carry them on.
 * One per process: an event sub-process's header prints the take lines of a
 * flow inside it.
 */
interface TakeLedger {
  placed: Set<SequenceFlow>;
  missed: Set<SequenceFlow>;
}

/**
 * The statement printed last, while nothing has printed behind it. The
 * compiler draws its one route out to whatever follows, so a merge the print
 * removes after it hands its route's take lines back to it. `frontier` is
 * where that route has got to.
 */
interface TakeSite {
  lines: string[];
  start: number;
  length: number;
  end: number;
  frontier: string;
  carried: Lines[];
  render: (carried: Lines[]) => Lines;
}

/**
 * The routes Operaton never takes out of a gateway: after an exclusive
 * gateway's first route without a condition, and the fallback of an inclusive
 * gateway that has one (a route without a condition is always taken, and the
 * fallback only when none is). A route written `${true}` is taken as often but
 * is not listed: the script accepts routes after `if (true)`, so the print
 * keeps them.
 */
function neverTakenRoutes(
  gateway: Gateway,
  routes: readonly SequenceFlow[],
): SequenceFlow[] {
  const fallbackId = gatewayDefaultFlowId(gateway);
  const regular = routes.filter((f) => f.id !== fallbackId);
  const free = regular.findIndex((f) => f.conditionExpression === undefined);
  if (free < 0) return [];
  const fallback = routes.filter((f) => f.id === fallbackId);
  switch (gateway.kind) {
    case 'exclusiveGateway':
      // Operaton refuses to deploy a weighed fallback, which the print reports.
      return [
        ...regular.slice(free + 1),
        ...fallback.filter((f) => f.conditionExpression === undefined),
      ];
    case 'inclusiveGateway':
      return fallback;
    default:
      return [];
  }
}

/**
 * Drops the routes `neverTakenRoutes` finds, with a warning per gateway, where
 * every step behind them is also reached without them: a step reached only
 * through such a route would otherwise vanish from the print. A route a
 * parallel gateway counts on, or that is a step's only way to an inclusive
 * one, stays (`changesAJoin`).
 */
function withoutNeverTakenRoutes(
  container: FlowContainer,
  warnings: PrintWarning[],
): FlowContainer {
  const entered = new Set(container.sequenceFlows.map((f) => f.targetRef));
  const entries = container.flowElements
    .map((el) => el.id)
    .filter((id) => !entered.has(id));
  const reach = (seeds: readonly string[], dead: ReadonlySet<string>) =>
    closure(seeds, (n) =>
      container.sequenceFlows
        .filter((f) => f.sourceRef === n && !dead.has(f.id))
        .map((f) => f.targetRef),
    );

  const dead = new Set<string>();
  const stripped = new Set<string>();
  const remaining = (): FlowContainer => ({
    ...container,
    sequenceFlows: container.sequenceFlows.filter((f) => !dead.has(f.id)),
  });
  for (const el of container.flowElements.filter(isGateway)) {
    const never = neverTakenRoutes(
      el,
      container.sequenceFlows.filter((f) => f.sourceRef === el.id),
    );
    if (never.length === 0) continue;
    const trial = new Set([...dead, ...never.map((f) => f.id)]);
    const kept = reach(entries, trial);
    const behind = reach(
      never.map((f) => f.targetRef),
      trial,
    );
    if (![...behind].every((id) => kept.has(id))) continue;
    if (changesAJoin(remaining(), new Set(never.map((f) => f.id)))) continue;
    for (const f of never) dead.add(f.id);
    warnings.push(
      el.kind === 'exclusiveGateway'
        ? droppedRoutesWarning(el.id)
        : droppedFallbackWarning(el.id),
    );
    if (never.some((f) => f.id === gatewayDefaultFlowId(el))) {
      stripped.add(el.id);
    }
  }
  if (dead.size === 0) return container;
  return {
    ...container,
    sequenceFlows: container.sequenceFlows.filter((f) => !dead.has(f.id)),
    flowElements: container.flowElements.map((el) => {
      if (!stripped.has(el.id) || !('defaultFlowId' in el)) return el;
      const { defaultFlowId: _dropped, ...rest } = el;
      return rest;
    }),
  };
}

/**
 * Prints a container's body. A step that ends the token inside a block goes
 * last in the body; when what precedes it would run into it, the body is
 * printed again with each step where it stands. A step that ends the token
 * at the end of a chain with another chain printed after it also goes last,
 * since the script has no statement that stops the flow there.
 */
function printBody(
  container: FlowContainer,
  warnings: PrintWarning[],
  names: PrintNames,
  takes: TakeLedger,
  startTriggerSuppressed = false,
): string[] {
  const attempt = (claimedTail?: string, inlineSplits = false) => {
    const trial = {
      warnings: [] as PrintWarning[],
      takes: { placed: new Set(takes.placed), missed: new Set(takes.missed) },
    };
    const emitter = new Emitter(
      container,
      trial.warnings,
      names,
      trial.takes,
      startTriggerSuppressed,
      true,
      claimedTail,
      inlineSplits,
    );
    return { trial, emitter, lines: emitter.emit() };
  };
  // A chain that ends at a step with no flow on, with another chain printed
  // after it, runs into that chain. Each way out is tried in turn and kept
  // only when it leaves fewer such chains.
  const running = (run: ReturnType<typeof attempt>): number =>
    run.emitter.tailRefused
      ? Infinity
      : run.emitter.chainsRunningOn.length + run.emitter.inlinedBeforeMore;
  let result = attempt();
  const natural = result;
  if (running(result) > 0) {
    const better = (run: ReturnType<typeof attempt>): boolean =>
      natural.emitter.tailRefused
        ? running(run) === 0
        : running(run) < running(result);
    const inline = attempt(undefined, true);
    if (better(inline)) result = inline;
    // Printing one step last settles the chains that run into it; the
    // choices that never meet still print inline.
    const claims = new Set([
      ...natural.emitter.chainsRunningOn,
      ...natural.emitter.deadEnds(),
    ]);
    for (const deadEnd of [...claims].slice(0, 3)) {
      if (running(result) === 0) break;
      const claimed = attempt(deadEnd, true);
      if (better(claimed)) result = claimed;
    }
  }
  if (result.emitter.tailRefused) {
    return new Emitter(
      container,
      warnings,
      names,
      takes,
      startTriggerSuppressed,
    ).emit();
  }
  warnings.push(...result.trial.warnings);
  for (const flow of result.trial.takes.placed) takes.placed.add(flow);
  for (const flow of result.trial.takes.missed) takes.missed.add(flow);
  return result.lines;
}

/**
 * One per container: the parent's CFG treats a sub-process as one opaque node.
 */
class Emitter {
  private readonly cfg: CfgAnalysis;
  private readonly byId = new Map<string, FlowElement>();
  /** IR order keeps emission deterministic. */
  private readonly outgoingBySource = new Map<string, SequenceFlow[]>();
  private readonly emittedNodes = new Set<string>();
  private readonly consumedFlows = new Set<string>();
  private readonly settingsTaken = new Set<string>();
  /**
   * Each statement's `await`/`parallel` branch path, `''` outside any. Jumps
   * are checked after the walk, since a jump can precede its target.
   */
  private readonly branchOf = new Map<string, string>();
  private branchPath = '';
  /**
   * Innermost branch being walked. `ownEntry` is set only for an if-chain
   * branch, whose first statement a sibling's `goto` may target; an
   * `await`/`parallel` branch entry is reachable only from its own split.
   */
  private branch: Branch | undefined;
  private readonly jumps: { target: string; branchPath: string }[] = [];
  private readonly deferredEnds: {
    lines: string[];
    index: number;
    stmt: Lines;
    id: string;
  }[] = [];
  /**
   * The minted plain end the print leaves out, unless a chain hoisted behind it
   * forces it to print.
   */
  private readonly elidedTail: string | undefined;
  private readonly linkedCatch: ReadonlyMap<string, string>;
  private readonly adjoinedHops = new Set<string>();
  private readonly skippedJoins = new Set<string>();
  private readonly ownMerges: ReadonlyMap<string, string>;
  /** The back edges that close a do-while on their gateway's test. */
  private readonly doWhileTests: ReadonlySet<SequenceFlow>;
  private site: TakeSite | undefined;
  /**
   * The step where the token ends that prints last in the container's body,
   * once a block's walk meets one. Only the last statement of a body has no
   * flow on, so a block that falls through after such a step would draw one.
   */
  private tail: string | undefined;
  /** Set when the claimed step cannot go last, so the print is redone without it. */
  tailRefused = false;
  /** Set while the claimed step itself prints, which no walk may jump over. */
  private placingTail = false;
  /** Boundary bodies are walked inside the container but end on their own. */
  private boundaryBodies = 0;
  /** Greater than zero while a branch of an inlined choice is walked. */
  private inlined = 0;
  /** The last node a walk at the top of the body printed. */
  private lastNode: string | undefined;
  /** The lines of each top-level chain, and the step it ends on. */
  private readonly chains: {
    lines: string[];
    from: number;
    to: number;
    endsOn: string | undefined;
  }[] = [];
  /**
   * The steps ending a chain that another chain prints after, where the
   * script has no statement to stop the flow. Settled by `emit`.
   */
  chainsRunningOn: string[] = [];
  /**
   * Each inlined choice with the chain it printed in, and whether a statement
   * printed after it or after a block around it.
   */
  private readonly inlinedChoices: { chain: number; followed: boolean }[] = [];
  /**
   * How many inlined choices have a statement after them, which the steps
   * inside would run into. Settled by `emit`.
   */
  inlinedBeforeMore = 0;

  private readonly container: FlowContainer;
  /** The container's undo steps, kept out of every walk of `container`. */
  private readonly undoSteps: ReadonlyMap<string, FlowElement>;

  constructor(
    whole: FlowContainer,
    private readonly warnings: PrintWarning[],
    private readonly names: PrintNames,
    private readonly takes: TakeLedger,
    /** An event sub-process prints its start trigger in the `on` header. */
    private readonly startTriggerSuppressed = false,
    private readonly placeTailLast = false,
    /** A step the caller found ending a chain that others follow. */
    private readonly claimedTail?: string,
    /** A choice whose routes never meet prints each route in its own branch. */
    private readonly inlineSplits = false,
  ) {
    this.tail = claimedTail;
    const undoIds = compensationHandlerIds(whole);
    this.undoSteps = new Map(
      whole.flowElements
        .filter((el) => undoIds.has(el.id))
        .map((el) => [el.id, el]),
    );
    const container = withoutNeverTakenRoutes(
      {
        ...whole,
        flowElements: whole.flowElements.filter((el) => !undoIds.has(el.id)),
      },
      warnings,
    );
    this.container = container;
    this.elidedTail = container.flowElements.find(
      (el) =>
        el.kind === 'endEvent' &&
        el.eventDefinition === undefined &&
        isMintedEndId(el.id, container.id, []) &&
        isElidedOnPrint(el, container),
    )?.id;
    for (const el of container.flowElements) {
      // The desugarer resolves collisions, so a duplicate means malformed IR.
      if (this.byId.has(el.id)) {
        throw new Error(
          `irToDsl: duplicate flow element id '${el.id}' in container '${container.id}'.`,
        );
      }
      this.byId.set(el.id, el);
    }
    for (const f of container.sequenceFlows) {
      const list = this.routesOut(f.sourceRef);
      list.push(f);
      this.outgoingBySource.set(f.sourceRef, list);
    }
    this.linkedCatch = linkedCatches(container, this.elidedTail);
    // The throw -> catch hop counts as a route in every shape predicate, so a
    // branch ending in the throw reads as continuing where its catch goes.
    this.cfg = analyzeCfg(withLinkHops(container, this.linkedCatch));
    this.doWhileTests = new Set(
      this.cfg.backEdges().filter((f) => this.isDoWhileTest(f)),
    );
    this.ownMerges = this.pairMerges();
  }

  /**
   * Walking up the dominator tree from a merge, each split passed is closed by
   * a merge passed earlier; the first split left open owns it. Loop heads and
   * do-while tests open and close nothing. Of several merges a split collects,
   * the one nearest it wins. A merge entered from outside its split has no
   * owner.
   */
  private pairMerges(): Map<string, string> {
    const loopEnds = new Set(
      this.cfg.backEdges().flatMap((f) => {
        if (this.doWhileTests.has(f)) return [f.sourceRef];
        const isWhileHead =
          f.conditionExpression === undefined &&
          this.successors(f.targetRef).length > 1;
        return isWhileHead ? [f.targetRef] : [];
      }),
    );
    const routes = (n: string): number =>
      loopEnds.has(n) ? 0 : this.successors(n).length;
    const isMerge = (n: string): boolean => !loopEnds.has(n) && this.isMerge(n);
    const idom = (n: string) => this.cfg.loopImmediateDominator(n);
    const nests = (outer: string, split: string): boolean =>
      outer !== split && this.cfg.loopDominates(outer, split);

    const owner = new Map<string, string>();
    for (const el of this.container.flowElements) {
      if (!isMerge(el.id)) continue;
      let open = 0;
      let n = idom(el.id);
      for (; n !== undefined; n = idom(n)) {
        if (isMerge(n)) open++;
        else if (routes(n) > 1 && open-- === 0) break;
      }
      if (
        n !== undefined &&
        this.cfg.incoming(el.id).every((p) => this.cfg.loopDominates(n, p))
      ) {
        owner.set(el.id, n);
      }
    }
    const mergeOf = (split: string): string | undefined =>
      [...owner].find(([, s]) => s === split)?.[0];

    // A goto into a nested branch makes the outer split dominate the nested
    // merge, so the count above misassigns it. The nested split keeps the merge
    // its routes fall into and the outer split takes the next; innermost first.
    const fallsInto = (from: string, split: string): string | undefined => {
      const seen = new Set<string>();
      for (let n: string | undefined = from; n !== undefined;) {
        if (n === split || seen.has(n)) return undefined;
        seen.add(n);
        const closes = owner.get(n);
        if (isMerge(n) && (closes === undefined || !nests(split, closes))) {
          return n;
        }
        const past: string | undefined =
          routes(n) === 1 ? n : routes(n) > 1 ? mergeOf(n) : undefined;
        n = past === undefined ? undefined : this.successors(past)[0];
      }
      return undefined;
    };
    const depth = (n: string): number => {
      let d = 0;
      for (let m = idom(n); m !== undefined; m = idom(m)) d++;
      return d;
    };
    const unpaired = this.container.flowElements
      .map((el) => el.id)
      .filter((n) => routes(n) > 1 && mergeOf(n) === undefined)
      .sort((a, b) => depth(b) - depth(a));
    for (const split of unpaired) {
      const reached = new Set(
        this.successors(split).map((t) => fallsInto(t, split)),
      );
      reached.delete(undefined);
      const [merge] = reached;
      const outer = merge === undefined ? undefined : owner.get(merge);
      if (reached.size !== 1 || outer === undefined || !nests(outer, split)) {
        continue;
      }
      owner.set(merge!, split);
      const next = fallsInto(this.successors(merge!)[0]!, outer);
      if (next !== undefined && (owner.get(next) ?? outer) === outer) {
        owner.set(next, outer);
      }
    }

    const merges = new Map<string, string>();
    for (const [merge, split] of owner) {
      const held = merges.get(split);
      if (held === undefined || depth(merge) < depth(held)) {
        merges.set(split, merge);
      }
    }
    return merges;
  }

  /**
   * The split's own merge if unprinted, of the given kind, and reached before
   * `stop`.
   */
  private ownJoin(
    splitId: string,
    outs: readonly SequenceFlow[],
    stop: string | undefined,
    kind?: Gateway['kind'],
  ): string | undefined {
    const merge = this.ownMerges.get(splitId);
    if (
      merge === undefined ||
      this.emittedNodes.has(merge) ||
      (kind !== undefined && this.byId.get(merge)?.kind !== kind) ||
      this.entersUnprintedLoop(splitId, merge) ||
      // One route reaching it suffices; the rest print inside their branches.
      !outs.some((f) => this.reachable(f.targetRef, splitId, stop).has(merge))
    ) {
      return undefined;
    }
    const runsPast = outs.some((f) =>
      [...this.reachableInRegion(f.targetRef, splitId, merge)].some(
        (n) =>
          n !== merge &&
          this.isGatewayId(n) &&
          !this.cfg.loopDominates(splitId, n),
      ),
    );
    return runsPast ? undefined : merge;
  }

  /**
   * The pass that walks a node first owns it in the print. Entry chains print
   * before boundary handlers, so a handler jumping into one takes a `goto`;
   * handlers print before the orphan sweep, which would detach their chains.
   */
  emit(): string[] {
    const lines: string[] = [];

    // 1. The elided start first: the compiler re-derives it only at the head
    //    of a body that opens with no `start`.
    for (const el of this.container.flowElements) {
      if (
        el.kind === 'startEvent' &&
        isElidedOnPrint(el, this.container, this.startTriggerSuppressed) &&
        !this.emittedNodes.has(el.id)
      ) {
        this.walkChain(lines, () => this.emitFrom(el.id, undefined, lines, 0));
      }
    }
    // A chain printed after the one reaching the elided end pushes that end
    // off the tail, where it prints under its reserved id, so starts reaching
    // the tail go last.
    const tail = this.elidedTail;
    const reachesTail = (
      el: Extract<FlowElement, { kind: 'startEvent' }>,
    ): boolean =>
      tail !== undefined &&
      !isElidedOnPrint(el, this.container, this.startTriggerSuppressed) &&
      this.reachable(el.id, undefined, undefined).has(tail);
    const starts = this.container.flowElements
      .filter((el) => el.kind === 'startEvent')
      .toSorted((a, b) => Number(reachesTail(a)) - Number(reachesTail(b)));
    for (const el of starts) {
      if (!this.emittedNodes.has(el.id)) {
        this.walkChain(lines, () => this.emitStartGroup(el, lines));
      }
    }

    // 2. Every entry-reached chain pass 1 left for a jump.
    const owned = this.reachableFromEntries();
    this.sweepChains(owned, lines);

    // 3. Boundary handlers must follow the body they guard. Keyed by element
    //    index so pass 6 interleaves them with event sub-processes in model
    //    order.
    //    A handler whose host is unprinted waits: the handler walk that
    //    reaches the host prints it, and printing this handler first would put
    //    the host inside its own escape path.
    const pending = this.container.flowElements.flatMap((el, index) =>
      isBoundary(el) && !this.emittedNodes.has(el.id) ? [{ el, index }] : [],
    );
    const boundaries: {
      index: number;
      host: string;
      base: string;
      rank: number;
      block: string[];
    }[] = [];
    // No walk prints a handler, so a boundary on one never waits for its host.
    const handlerIds = new Set(
      this.container.flowElements.filter(isHandler).map((el) => el.id),
    );
    while (pending.length > 0) {
      const ready = pending.findIndex(
        ({ el }) =>
          handlerIds.has(el.attachedToRef) ||
          this.emittedNodes.has(el.attachedToRef),
      );
      const { el, index } = pending.splice(Math.max(ready, 0), 1)[0]!;
      // A walk that met a malformed boundary has printed it already.
      if (this.emittedNodes.has(el.id)) continue;
      const block: string[] = [];
      this.emitBoundaryHandler(el, block, 0);
      const base = boundaryEventIdBase(
        el.attachedToRef,
        renderTrigger(el.eventDefinition, this.names).head,
      );
      boundaries.push({
        index,
        host: el.attachedToRef,
        base,
        rank: boundaryIdRank(el.id, base),
        block,
      });
    }
    boundaries.sort((a, b) => a.index - b.index);
    const boundaryBlocks = new Map(boundaries.map((b) => [b.index, b.block]));
    // Boundaries sharing a host and trigger mint ids by statement order (base,
    // `_2`, `_3`, ...), so each group's blocks are reordered across its own
    // slots by rank; model order would swap the ids on the next compile.
    for (const group of Map.groupBy(boundaries, (b) => b.base).values()) {
      const slots = group.map((m) => m.index).toSorted((a, b) => a - b);
      // Two authored ids (both rank Infinity) tie and keep model order.
      const byRank = [...group].sort((a, b) =>
        a.rank === b.rank ? 0 : a.rank - b.rank,
      );
      slots.forEach((slot, i) => boundaryBlocks.set(slot, byRank[i]!.block));
    }
    // A boundary on a handler prints right after it, the host the compiler
    // looks for before the boundary.
    const behindHandler = new Map<string, string[]>();
    for (const { index, host } of boundaries) {
      if (!handlerIds.has(host)) continue;
      behindHandler.set(host, [
        ...(behindHandler.get(host) ?? []),
        ...boundaryBlocks.get(index)!,
      ]);
      boundaryBlocks.delete(index);
    }

    // 4. Orphans: a cycle no entry reaches, and what a handler left for a jump.
    this.sweepChains(
      new Set(
        this.container.flowElements
          .filter((el) => !isHandler(el) && !isBoundary(el))
          .map((el) => el.id),
      ),
      lines,
    );

    this.chainsRunningOn = this.chains
      .slice(0, -1)
      .filter(
        (chain) => !this.stopsTheFlow(chain) && chain.endsOn !== undefined,
      )
      .map((chain) => chain.endsOn!);

    // 5. Every route left becomes a jump; `consume` reports a dropped
    //    condition.
    const bodyEnd = lines.length;
    for (const f of this.container.sequenceFlows) {
      if (!this.consumedFlows.has(f.id)) {
        this.consume(f);
        this.pushGoto(f.targetRef, lines, true);
      }
    }
    const somethingFollows =
      lines.length !== bodyEnd ||
      (this.tail !== undefined && !this.emittedNodes.has(this.tail));
    this.inlinedBeforeMore = this.inlinedChoices.filter(
      (choice) =>
        choice.followed ||
        choice.chain !== this.chains.length - 1 ||
        somethingFollows,
    ).length;

    const last = this.tail;
    if (last !== undefined && !this.emittedNodes.has(last)) {
      // The step has no flow on, so what comes before it must not run into it.
      if (!endsTheFlow(lines)) {
        this.tailRefused = true;
        return lines;
      }
      this.placingTail = true;
      this.emitFrom(last, undefined, lines, 0);
      this.placingTail = false;
    }

    // A synthesized end stays elided only at its block's tail, the one place
    // the compiler re-derives it, which is known only now. Handlers appended
    // below do not count as following it. Reverse order keeps indices valid.
    const printedEnds: string[] = [];
    for (const d of this.deferredEnds.toReversed()) {
      if (d.index >= d.lines.length) continue;
      d.lines.splice(d.index, 0, ...d.stmt);
      printedEnds.unshift(d.id);
    }
    for (const id of printedEnds) this.warnings.push(reservedNameWarning(id));

    // 6. Handlers in model order: the compiler numbers an event sub-process by
    //    statement index, so any other order renumbers it.
    this.container.flowElements.forEach((el, index) => {
      const block = boundaryBlocks.get(index);
      if (block !== undefined) lines.push(...block);
      if (isHandler(el) && !this.emittedNodes.has(el.id)) {
        this.emitHandler(el, lines);
      }
      lines.push(...(behindHandler.get(el.id) ?? []));
    });

    // Swept after the walk: an elided pass-through or a jump forwarded through
    // a gateway has no site to report at, and a leftover merge can still open
    // the next statement.
    for (const el of this.container.flowElements) {
      if (!isGateway(el) || this.settingsTaken.has(el.id)) continue;
      if (el.name !== undefined)
        this.warnings.push(gatewayLabelWarning(el.id, el.name));
      if (jobSettingItems(el).length > 0) {
        this.warnings.push(droppedSettingWarning(el.id, 'engine settings'));
      }
      if ((el.executionListeners?.length ?? 0) > 0) {
        this.warnings.push(droppedSettingWarning(el.id, 'listeners'));
      }
    }
    for (const f of this.container.sequenceFlows) {
      if (
        (f.takeListeners?.length ?? 0) > 0 &&
        (!this.takes.placed.has(f) || this.takes.missed.has(f))
      ) {
        this.warnings.push(unplacedTakeWarning(f.id));
      }
    }

    // The validator refuses a `goto` into an `await`/`parallel` branch from
    // outside that branch.
    for (const { target, branchPath } of this.jumps) {
      const inside = this.branchOf.get(target);
      if (
        inside !== undefined &&
        inside !== '' &&
        !`${branchPath}/`.startsWith(`${inside}/`)
      ) {
        this.warnings.push(crossBranchJumpWarning(target));
      }
    }

    return lines;
  }

  /**
   * Prints every unprinted node of `pool`. Each walk starts at a chain head
   * (every predecessor in `pool` printed), else in a cycle at a node a printed
   * one flows into; model order breaks ties. Started mid-chain, a walk would
   * print the tail first and need a `goto` into it, which a synthesized throw
   * or catch cannot take.
   */
  private sweepChains(pool: ReadonlySet<string>, lines: string[]): void {
    const leftover = () =>
      this.container.flowElements.filter(
        (el) =>
          pool.has(el.id) &&
          !this.emittedNodes.has(el.id) &&
          el.id !== this.tail,
      );
    const preds = (el: FlowElement) => this.cfg.incoming(el.id);
    for (let rest = leftover(); rest.length > 0; rest = leftover()) {
      const head =
        rest.find((el) =>
          preds(el).every((p) => !pool.has(p) || this.emittedNodes.has(p)),
        ) ??
        rest.find((el) => preds(el).some((p) => this.emittedNodes.has(p))) ??
        rest[0]!;
      if (this.settlesAsJump(head.id)) continue;
      const before = this.emittedNodes.size;
      this.walkChain(lines, () => this.emitFrom(head.id, undefined, lines, 0));
      // No progress means malformed IR; without this the loop never ends.
      if (this.emittedNodes.size === before) {
        throw new Error(
          `irToDsl: walking '${head.id}' in container '${this.container.id}' printed nothing.`,
        );
      }
    }
  }

  /** Records what one top-level walk printed and the step it ended on. */
  private walkChain(lines: string[], walk: () => void): void {
    const from = lines.length;
    this.lastNode = undefined;
    walk();
    if (lines.length > from) {
      this.chains.push({
        lines,
        from,
        to: lines.length,
        endsOn:
          this.lastNode !== undefined && this.endsTheToken(this.lastNode)
            ? this.lastNode
            : undefined,
      });
    }
  }

  /**
   * Whether nothing can run on from the chain into what prints after it. A
   * synthesized end printed only because something follows it counts.
   */
  private stopsTheFlow(chain: { lines: string[]; from: number; to: number }) {
    return (
      this.deferredEnds.some(
        (d) => d.lines === chain.lines && d.index === chain.to,
      ) || endsTheFlow(chain.lines.slice(chain.from, chain.to))
    );
  }

  /**
   * A `goto` never names a gateway, so every route into a chain head that is
   * one prints as a jump forwarded through it. When that forward lands on a
   * printed node, walking the head would only add a jump nothing reaches.
   */
  private settlesAsJump(id: string): boolean {
    if (!this.isGatewayId(id)) return false;
    const real = this.forwardToRealTarget(id, new Set());
    if (real === undefined || !this.emittedNodes.has(real)) return false;
    this.emittedNodes.add(id);
    for (const f of this.routesOut(id)) this.consumedFlows.add(f.id);
    return true;
  }

  private emitStartGroup(
    start: Extract<FlowElement, { kind: 'startEvent' }>,
    lines: string[],
  ): void {
    const route = this.soleRoute(start.id);
    if (route === undefined || this.isGuardRoute(route)) {
      this.emitFrom(start.id, undefined, lines, 0);
      return;
    }
    this.emitStartsInto(route.targetRef, lines);
    this.emitFrom(route.targetRef, undefined, lines, 0);
  }

  /**
   * Starts written back to back all enter the next statement. Walked one at a
   * time, the second would `goto` the step, which fails for an elided end.
   */
  private emitStartsInto(step: string, lines: string[]): void {
    for (const el of this.startsInto(step)) {
      this.emittedNodes.add(el.id);
      this.branchOf.set(el.id, this.branchPath);
      lines.push(
        ...renderStartEvent(
          el,
          this.startTriggerSuppressed,
          this.names,
          this.ownTake(el.id),
        ),
      );
      this.consume(this.soleRoute(el.id)!);
    }
  }

  private startsInto(
    step: string,
  ): Extract<FlowElement, { kind: 'startEvent' }>[] {
    return this.container.flowElements.filter(
      (el): el is Extract<FlowElement, { kind: 'startEvent' }> =>
        el.kind === 'startEvent' &&
        !this.emittedNodes.has(el.id) &&
        this.soleRoute(el.id)?.targetRef === step,
    );
  }

  /**
   * A link hop counts only for throws in `adjoinedHops`, whose catch already
   * printed right behind them; unlike {@link reachable}, other hops are not
   * crossed.
   */
  private flowsOnTo(from: string, to: string): boolean {
    return closure(
      [from],
      (n) =>
        this.adjoinedHops.has(n) ? this.successors(n) : this.modelSuccessors(n),
      to,
    ).has(to);
  }

  /**
   * Nodes reachable from a start or an unentered node. Boundaries are excluded
   * (the handler owns its chain), and so is a catch printed behind its throw.
   */
  private reachableFromEntries(): Set<string> {
    const entered = new Set([
      ...this.container.sequenceFlows.map((f) => f.targetRef),
      ...this.linkedCatch.values(),
    ]);
    const entries = this.container.flowElements
      .filter(
        (el) =>
          !isBoundary(el) &&
          !isHandler(el) &&
          (el.kind === 'startEvent' || !entered.has(el.id)),
      )
      .map((el) => el.id);
    return closure(entries, (n) => this.successors(n));
  }

  /** Includes the hop from a link throw into the catch printed behind it. */
  private successors(id: string): string[] {
    const next = this.modelSuccessors(id);
    const linked = this.linkedCatch.get(id);
    return linked === undefined ? next : [...next, linked];
  }

  private modelSuccessors(id: string): string[] {
    return this.routesOut(id).map((f) => f.targetRef);
  }

  private routesOut(id: string): SequenceFlow[] {
    return this.outgoingBySource.get(id) ?? [];
  }

  private isGatewayId(id: string): boolean {
    const el = this.byId.get(id);
    return el !== undefined && isGateway(el);
  }

  /** A join that waits for more than one route before it lets the run on. */
  private isSynchronizing(id: string): boolean {
    const kind = this.byId.get(id)?.kind;
    return (
      (kind === 'parallelGateway' || kind === 'inclusiveGateway') &&
      this.cfg.incoming(id).length > 1
    );
  }

  /** A gateway with one route out: where the compiler closes a block. */
  private isMerge(id: string): boolean {
    return this.isGatewayId(id) && this.successors(id).length === 1;
  }

  private soleRoute(id: string): SequenceFlow | undefined {
    const outs = this.routesOut(id);
    return outs.length === 1 ? outs[0] : undefined;
  }

  /**
   * A loop hands its leftover routes to a choice chain under its own id, so
   * take once.
   */
  private takeHeadSettings(id: string): GatewayParts {
    const el = this.byId.get(id);
    if (el === undefined || !isGateway(el) || this.settingsTaken.has(id)) {
      return NO_GATEWAY_PARTS;
    }
    this.settingsTaken.add(id);
    return gatewayParts(el);
  }

  /**
   * Only an unprinted one-route merge, the shape the compiler re-synthesizes.
   * Counts model routes, not unconsumed ones: an enclosing loop consumes a
   * tail merge's back edge before the body is walked.
   */
  private takeJoinSettings(join: string | undefined): GatewayParts {
    if (join === undefined) return NO_GATEWAY_PARTS;
    const el = this.byId.get(join);
    if (
      el === undefined ||
      !isGateway(el) ||
      this.emittedNodes.has(join) ||
      this.settingsTaken.has(join) ||
      this.routesOut(join).length !== 1
    ) {
      return NO_GATEWAY_PARTS;
    }
    this.settingsTaken.add(join);
    return gatewayParts(el, joinSettingKey);
  }

  private blockSettings(
    splitId: string,
    join: string | undefined,
  ): GatewayParts {
    const head = this.takeHeadSettings(splitId);
    const tail = this.takeJoinSettings(join);
    return {
      settings: [...head.settings, ...tail.settings],
      listeners: [...head.listeners, ...tail.listeners],
    };
  }

  private unconsumed(flows: readonly SequenceFlow[]): SequenceFlow[] {
    return flows.filter((f) => !this.consumedFlows.has(f.id));
  }

  private unconsumedOut(id: string): SequenceFlow[] {
    return this.unconsumed(this.routesOut(id));
  }

  private emitHandler(
    handler: Extract<FlowElement, { kind: 'subProcess' }>,
    lines: string[],
  ): void {
    this.emittedNodes.add(handler.id);
    pushBlock(
      lines,
      buildOnHeader(handler, this.names, (flow) => this.takeLines(flow)),
      printBody(handler, this.warnings, this.names, this.takes, true),
    );
  }

  /**
   * A boundary body shares this container's state, so a rejoining chain
   * degrades to a `goto` like any other.
   */
  private emitBoundaryHandler(
    boundary: Extract<FlowElement, { kind: 'boundaryEvent' }>,
    lines: string[],
    depth: number,
  ): void {
    this.emittedNodes.add(boundary.id);
    const body: string[] = [];
    const undoStep =
      boundary.compensationHandler === undefined
        ? undefined
        : this.undoSteps.get(boundary.compensationHandler);
    if (undoStep !== undefined) {
      body.push(
        ...new Emitter(
          { ...this.container, flowElements: [undoStep], sequenceFlows: [] },
          this.warnings,
          this.names,
          this.takes,
        ).emit(),
      );
    } else {
      this.boundaryBodies++;
      const next = this.followLinear(boundary.id, undefined, body, depth);
      if (next !== STOP) this.emitFrom(next, undefined, body, depth);
      this.boundaryBodies--;
    }
    pushBlock(
      lines,
      buildBoundaryHeader(boundary, this.names, this.ownTake(boundary.id)),
      body,
    );
  }

  /** Records the flow's take lines as printed. */
  private takeLines(flow: SequenceFlow | undefined): Lines[] {
    const listeners = flow?.takeListeners ?? [];
    if (listeners.length === 0) return [];
    this.takes.placed.add(flow!);
    return listeners.map((binding) =>
      renderListener(FLOW_LISTENER_EVENT, binding),
    );
  }

  /**
   * The compiler puts a member block's take lines on the one route it draws
   * out of the element.
   */
  private ownTake(id: string): Lines[] {
    return this.takeLines(this.soleRoute(id));
  }

  /**
   * A route a gateway takes into a branch opens the branch block. A step's
   * own routes have no gateway in the script to take them from.
   */
  private branchTake(route: SequenceFlow): string[] {
    if (!this.isGatewayId(route.sourceRef)) return [];
    return this.takeLines(route)
      .flat()
      .map((line) => INDENT + line);
  }

  private openSite(
    lines: string[],
    start: number,
    length: number,
    id: string,
    render: (carried: Lines[]) => Lines,
  ): void {
    const route = this.soleRoute(id);
    this.site =
      route === undefined
        ? undefined
        : {
            lines,
            start,
            length,
            end: lines.length,
            frontier: route.targetRef,
            carried: [],
            render,
          };
  }

  /**
   * A route out of a gateway the print removes continues the route of the
   * statement before it, which then carries its take lines too. Only a merge
   * that lets each arriving token through on its own qualifies; a
   * synchronizing join runs its route out once for several in.
   */
  private carryThrough(flow: SequenceFlow, lines: string[]): void {
    if (!this.isGatewayId(flow.sourceRef)) return;
    const site = this.site;
    const listeners = flow.takeListeners ?? [];
    if (
      site?.lines !== lines ||
      lines.length !== site.end ||
      site.frontier !== flow.sourceRef ||
      this.isSynchronizing(flow.sourceRef)
    ) {
      if (listeners.length > 0) this.takes.missed.add(flow);
      return;
    }
    site.frontier = flow.targetRef;
    if (listeners.length === 0) return;
    site.carried.push(...this.takeLines(flow));
    const stmt = site.render(site.carried);
    lines.splice(site.start, site.length, ...stmt);
    site.end += stmt.length - site.length;
    site.length = stmt.length;
  }

  private emitFrom(
    node: string | undefined,
    stop: string | undefined,
    lines: string[],
    depth: number,
  ): void {
    if (depth > MAX_NESTING_DEPTH) {
      if (node !== undefined) this.pushGoto(node, lines);
      return;
    }
    let current = node;
    let guard = this.byId.size + 1;
    while (current !== undefined && current !== stop && guard-- > 0) {
      // A start whose step reaches the elided end prints right before that
      // step. Nothing may flow into a start, so a live chain reaching the step
      // closes with a `goto` first, except into the elided end, which takes
      // none.
      if (
        depth === 0 &&
        this.elidedTail !== undefined &&
        this.startsInto(current).length > 0 &&
        this.reachable(current, undefined, undefined).has(this.elidedTail)
      ) {
        const flowsOn =
          node !== undefined &&
          current !== node &&
          this.flowsOnTo(node, current);
        if (!flowsOn) this.emitStartsInto(current, lines);
        else if (current !== this.elidedTail) {
          this.pushGoto(current, lines);
          this.emitStartsInto(current, lines);
        }
      }
      if (
        this.emittedNodes.has(current) ||
        (this.branch !== undefined && this.leavesInnermostBranch(current)) ||
        this.claimsTail(current, depth)
      ) {
        this.pushGoto(current, lines);
        return;
      }
      const inlinedBefore = this.inlinedChoices.length;
      const next = this.emitNode(current, stop, lines, depth);
      if (next === STOP) return;
      for (const choice of this.inlinedChoices.slice(inlinedBefore)) {
        choice.followed = true;
      }
      if (this.linkedCatch.get(current) === next)
        this.adjoinedHops.add(current);
      current = next;
    }
  }

  /**
   * Whether `id` is the step that prints last in the body, reached from inside
   * a block. The first such step claims the place; any other keeps its own.
   */
  private claimsTail(id: string, depth: number): boolean {
    if (!this.placeTailLast) return false;
    // A handler never claims the place, but must not print the claimed step
    // inline: when it is the handler's own host, the compiler refuses that.
    if (this.boundaryBodies > 0) return this.tail === id;
    if (this.inlined > 0)
      return this.claimedTail !== undefined && this.tail === id;
    if (depth === 0) {
      return (
        this.claimedTail !== undefined && !this.placingTail && this.tail === id
      );
    }
    if (this.tail === undefined && this.endsTheToken(id)) this.tail = id;
    return this.tail === id;
  }

  /** The steps that end the token, the most reached first. */
  deadEnds(): string[] {
    return this.container.flowElements
      .map((el) => el.id)
      .filter((id) => this.endsTheToken(id))
      .toSorted(
        (a, b) => this.cfg.incoming(b).length - this.cfg.incoming(a).length,
      );
  }

  /** A step, event or sub-process with no flow on, which falls through in its block. */
  private endsTheToken(id: string): boolean {
    const el = this.byId.get(id);
    if (el === undefined || this.routesOut(id).length > 0) return false;
    switch (el.kind) {
      case 'startEvent':
      case 'endEvent':
      case 'boundaryEvent':
      case 'exclusiveGateway':
      case 'parallelGateway':
      case 'inclusiveGateway':
      case 'eventBasedGateway':
        return false;
      case 'intermediateThrowEvent':
        // A link throw ends the flow where it stands.
        if (el.eventDefinition.kind === 'link') return false;
        break;
      case 'subProcess':
        if (isHandler(el)) return false;
        break;
      default:
        break;
    }
    return !isElidedOnPrint(el, this.container);
  }

  /**
   * An if-chain branch only forbids carrying an enclosing block's tail into it.
   * The nearest `await`/`parallel` ancestor, shadowed by if-chain branches in
   * `this.branch`, is found through `outer`: no `goto` may enter it from
   * outside.
   */
  private leavesInnermostBranch(current: string): boolean {
    const branch = this.branch!;
    if (
      this.liesOutsideBranch(
        current,
        branch.route,
        branch.join,
        branch.ownEntry === undefined,
      ) &&
      (branch.ownEntry === undefined ||
        this.reachesEnclosingJoin(current, branch))
    ) {
      return true;
    }
    if (branch.ownEntry === undefined) return false;
    let ancestor = branch.outer;
    while (ancestor !== undefined && ancestor.ownEntry !== undefined) {
      ancestor = ancestor.outer;
    }
    return (
      ancestor !== undefined &&
      this.liesOutsideBranch(current, ancestor.route, ancestor.join, true)
    );
  }

  /**
   * Whether `node` is also entered from outside the branch without leading back
   * in. The validator refuses a `goto` into a branch from outside, so the
   * branch jumps out and the outside walk prints the node. A node leading into
   * `join` stays in the branch, since no outside placement is valid, unless
   * the branch is an `await`/`parallel` one entered from a node the fork never
   * reaches, with no way back to the fork: printed behind that node, it takes
   * the branch's `goto`, which leads out of the branch rather than in.
   */
  private liesOutsideBranch(
    node: string,
    route: SequenceFlow,
    join: string | undefined,
    forkBranch: boolean,
  ): boolean {
    const fork = route.sourceRef;
    const first = route.targetRef;
    const outside = this.cfg
      .incoming(node)
      .filter(
        (p) =>
          !this.cfg.loopDominates(first, p) && !(p === fork && node === first),
      );
    if (outside.length === 0) return false;
    if (
      join === undefined ||
      !this.reachable(node, fork, undefined).has(join)
    ) {
      return true;
    }
    if (!forkBranch || this.reachable(node, undefined, fork).has(fork)) {
      return false;
    }
    const fromFork = this.reachable(fork, undefined, undefined);
    return outside.some((p) => !fromFork.has(p));
  }

  /**
   * Whether `p` lies in a fork/race branch that must jump to `entry`. The fork
   * is not printed yet, so its own merge stands in for its join.
   */
  private jumpsOutOfBranch(p: string, entry: string): boolean {
    let route = this.forkRoute(p, entry);
    for (let d = p; route === undefined && !this.cfg.loopDominates(d, entry);) {
      const split = this.cfg.loopImmediateDominator(d);
      if (split === undefined) return false;
      route = this.forkRoute(split, d);
      d = split;
    }
    return (
      route !== undefined &&
      this.liesOutsideBranch(
        entry,
        route,
        this.ownMerges.get(route.sourceRef),
        true,
      )
    );
  }

  /**
   * Whether `node`, reached in an if-chain branch, runs into or lies past an
   * enclosing block's join, so printing it here would carry that block's tail
   * into the branch. Steps on a cycle through the branch entry are the
   * branch's own loop and do not count. Walks exclude the enclosing split, or a
   * loop around the block would pull every node past the join. Only a merge
   * gateway counts as reaching a join.
   */
  private reachesEnclosingJoin(node: string, branch: Branch): boolean {
    if (branch.join !== undefined) {
      const split = branch.route.sourceRef;
      const entry = branch.route.targetRef;
      const loops = this.cyclesThroughEntry(entry, split);
      const after = this.reachable(
        branch.join,
        split,
        undefined,
        (n) => !loops(n),
      );
      if (
        after.has(node) &&
        !loops(node) &&
        this.cfg.postDominates(node, branch.join)
      ) {
        return true;
      }
    }
    for (let b = branch.outer; b !== undefined; b = b.outer) {
      if (b.join === undefined) continue;
      const split = b.route.sourceRef;
      const seen = this.reachable(
        node,
        branch.route.sourceRef,
        undefined,
        (n) => n !== split,
      );
      if (this.isGatewayId(b.join) && seen.has(b.join)) return true;
      const entry = branch.route.targetRef;
      const walled = !this.wallStaysOff(entry, b.join, split);
      const past = this.reachable(
        b.join,
        split,
        undefined,
        (n) => !walled || n !== entry,
      );
      if (past.has(node) && !(walled && node === entry)) return true;
    }
    return false;
  }

  /** Whether `n` lies on a cycle through `entry` inside `split`'s region. */
  private cyclesThroughEntry(
    entry: string,
    split: string,
  ): (n: string) => boolean {
    const fromEntry = this.reachable(entry, split, undefined);
    return (n) =>
      fromEntry.has(n) && this.reachable(n, split, undefined).has(entry);
  }

  /**
   * A wall at `entry` hides nothing when `entry` post-dominates `join`, or
   * when flow past `join` loops back into `entry` anyway.
   */
  private wallStaysOff(entry: string, join: string, split: string): boolean {
    if (this.cfg.postDominates(entry, join)) return true;
    const beforeEntry = this.reachable(
      join,
      split,
      undefined,
      (n) => n !== entry,
    );
    const loops = this.cyclesThroughEntry(entry, split);
    return this.cfg
      .incoming(entry)
      .some((p) => p !== entry && beforeEntry.has(p) && loops(p));
  }

  private forkRoute(split: string, target: string): SequenceFlow | undefined {
    const kind = this.byId.get(split)?.kind;
    if (
      (kind !== 'parallelGateway' &&
        kind !== 'inclusiveGateway' &&
        kind !== 'eventBasedGateway') ||
      this.successors(split).length < 2 ||
      this.ownMerges.get(split) === target
    ) {
      return undefined;
    }
    return this.routesOut(split).find((f) => f.targetRef === target);
  }

  private emitNode(
    id: string,
    stop: string | undefined,
    lines: string[],
    depth: number,
  ): string | typeof STOP {
    const el = this.byId.get(id);
    if (el === undefined) return STOP;
    this.branchOf.set(id, this.branchPath);
    if (depth === 0) this.lastNode = id;

    // A do-while body entry is reached before its loop gateway, so recognize it
    // here or the body prints ahead of the loop and degrades.
    const doWhile = this.tryDoWhileEntry(id, stop, lines, depth);
    if (doWhile !== undefined) return doWhile;

    // Model routes: a construct may hand down an empty leftover list.
    if (isGateway(el) && this.routesOut(id).length === 0) {
      this.emittedNodes.add(id);
      this.warnings.push(emptySplitWarning(el.kind, id));
      return STOP;
    }

    // A gateway has no statement to jump from, so the final sweep cannot cover
    // it: every out-edge is captured here.
    if (el.kind === 'exclusiveGateway') {
      // Recognized before the if-chain so it is not mistaken for an XOR split.
      const loop = this.tryWhile(el, stop, lines, depth);
      if (loop !== undefined) return loop;
      return this.emitChoice(el.id, stop, lines, depth);
    }
    if (el.kind === 'parallelGateway' || el.kind === 'inclusiveGateway') {
      return this.emitFork(el.id, el.kind, stop, lines, depth);
    }
    if (el.kind === 'eventBasedGateway') {
      return this.emitRaceGateway(el, stop, lines, depth);
    }

    if (el.kind === 'subProcess') {
      // The import refuses a flow into an event sub-process: malformed IR.
      if (el.triggeredByEvent === true) {
        throw new Error(
          `irToDsl: event sub-process '${id}' in container '${this.container.id}' is reached through a flow edge; a handler is entered by its trigger alone.`,
        );
      }
      this.emittedNodes.add(id);
      const keyword = el.element === 'transaction' ? 'attempt' : 'subprocess';
      const header = (carried: Lines[]): Lines =>
        bodyHeader(
          `${keyword} ${printName(id)}${repeatClause(el, this.names)}`,
          [...namedSettings(el), ...engineSettings(el)],
          structuredMembers(el, [...this.ownTake(id), ...carried]),
        );
      const head = header([]);
      const start = lines.length;
      pushBlock(
        lines,
        head,
        printBody(el, this.warnings, this.names, this.takes),
      );
      this.openSite(lines, start, head.length, id, header);
      return this.followLinear(id, stop, lines, depth);
    }

    // A malformed boundary with inbound flow prints here rather than being
    // lost.
    if (isBoundary(el)) {
      this.emitBoundaryHandler(el, lines, depth);
      return STOP;
    }

    this.emittedNodes.add(id);
    const stmt = this.renderStatement(el);
    this.site = undefined;
    if (
      stmt !== undefined &&
      el.kind === 'endEvent' &&
      el.eventDefinition === undefined &&
      isElidedOnPrint(el, this.container)
    ) {
      // The compiler never mints an end inside a branch or loop body, so one
      // there prints; a top-level one is settled in `emit`.
      if (depth > 0) {
        lines.push(...stmt);
        this.warnings.push(reservedNameWarning(id));
      } else {
        this.deferredEnds.push({ lines, index: lines.length, stmt, id });
      }
    } else if (stmt !== undefined) {
      lines.push(...stmt);
      this.openSite(
        lines,
        lines.length - stmt.length,
        stmt.length,
        id,
        (carried) => this.renderStatement(el, carried)!,
      );
    }
    const linked = this.linkedCatch.get(id);
    if (linked !== undefined) return linked;
    return this.followLinear(id, stop, lines, depth);
  }

  /**
   * Several routes out of a step fork: Operaton's `performOutgoingBehavior`
   * takes every route whose condition holds or that has none, and the default
   * only when none was taken, i.e. inclusive semantics (parallel with no
   * conditions or default). One condition beside the default acts as a choice.
   * Reads model routes: one an enclosing loop already consumed still fires.
   */
  private followLinear(
    id: string,
    stop: string | undefined,
    lines: string[],
    depth: number,
  ): string | typeof STOP {
    const outs = this.routesOut(id);
    if (outs.length <= 1) return this.emitChoice(id, stop, lines, depth);
    const fallbackId = this.splitFallbackFlowId(id);
    const weighed = outs.filter(
      (f) => f.id !== fallbackId && f.conditionExpression !== undefined,
    );
    if (outs.length === 2 && fallbackId !== undefined && weighed.length === 1) {
      return this.emitChoice(id, stop, lines, depth);
    }
    // At most one condition holds, so the first-match chain takes the route
    // the step takes; only the error code differs when none holds.
    if (isDisjointChoice(outs, fallbackId)) {
      return this.emitChoice(id, stop, lines, depth);
    }
    const kind =
      weighed.length > 0 || fallbackId !== undefined
        ? 'inclusiveGateway'
        : 'parallelGateway';
    return this.emitFork(id, kind, stop, lines, depth);
  }

  /** Keyed on the id: a step whose own routes split has no gateway node. */
  private emitChoice(
    splitId: string,
    stop: string | undefined,
    lines: string[],
    depth: number,
  ): string | typeof STOP {
    this.emittedNodes.add(splitId);
    return this.emitRoutes(
      splitId,
      this.unconsumedOut(splitId),
      stop,
      lines,
      depth,
    );
  }

  /**
   * Routes are passed in so loop emitters can hand over the ones they did not
   * spend.
   */
  private emitRoutes(
    splitId: string,
    outs: SequenceFlow[],
    stop: string | undefined,
    lines: string[],
    depth: number,
  ): string | typeof STOP {
    this.warnFallbackCondition(splitId);

    if (outs.length === 0) return STOP;
    if (outs.length === 1) {
      const only = outs[0]!;
      if (!this.leavesBesideStop(splitId, only, stop)) {
        return this.takeFallThrough(only, stop, lines, depth);
      }
      this.consumedFlows.add(only.id);
      this.emitIfChain(
        [only],
        [],
        undefined,
        stop,
        splitId,
        this.takeHeadSettings(splitId),
        lines,
        depth,
      );
      return STOP;
    }

    const { fallback, conditioned, unconditioned } = this.weighRoutes(
      splitId,
      outs,
    );
    const fails = this.failsWithoutMatch(splitId);

    if (
      this.inlineSplits &&
      this.boundaryBodies === 0 &&
      this.routesNeverMeet(splitId, outs, stop)
    ) {
      for (const f of outs) this.consumedFlows.add(f.id);
      this.emitIfChain(
        conditioned,
        unconditioned,
        fallback,
        undefined,
        splitId,
        this.blockSettings(splitId, undefined),
        lines,
        depth,
        fails,
        true,
      );
      this.inlinedChoices.push({ chain: this.chains.length, followed: false });
      return STOP;
    }

    const found =
      this.ownJoin(splitId, outs, stop) ??
      this.cleanJoin(splitId, outs, stop) ??
      this.convergence(splitId, outs, stop) ??
      this.guardClauseContinuation(unconditioned) ??
      this.enclosingContinuation(splitId, outs, stop);
    const noMatch =
      found === undefined
        ? this.noMatchContinuation(splitId, outs, stop)
        : undefined;
    // Operaton tries the routes in document order, so only the last one can
    // lose its condition without changing which route a holding condition
    // takes, and under `else fail` none can: it prints as an empty branch.
    const fallThrough = !fails && noMatch === outs.at(-1) ? noMatch : undefined;
    const join = found ?? noMatch?.targetRef;

    for (const f of outs) this.consumedFlows.add(f.id);
    this.emitIfChain(
      conditioned.filter((f) => f !== fallThrough),
      unconditioned,
      fallback,
      join,
      splitId,
      this.blockSettings(splitId, join),
      lines,
      depth,
      fails,
    );

    return join !== undefined ? this.continueAt(join, stop, lines) : STOP;
  }

  /**
   * Whether every route runs on into steps of its own that nothing else
   * reaches, so each can print inside its branch and none needs a `goto` or a
   * join. The print is faithful only while nothing follows the choice.
   */
  private routesNeverMeet(
    splitId: string,
    outs: readonly SequenceFlow[],
    stop: string | undefined,
  ): boolean {
    if (stop !== undefined || outs.length < 2) return false;
    const claimed = new Set<string>();
    return outs.every((f) => {
      // The step printed last takes a `goto` from any branch.
      if (f.targetRef === this.tail) return true;
      const region = this.reachable(f.targetRef, splitId, undefined);
      return [...region].every((n) => {
        const own =
          !claimed.has(n) &&
          !this.emittedNodes.has(n) &&
          this.cfg.incoming(n).every((p) => p === splitId || region.has(p));
        claimed.add(n);
        return own;
      });
    });
  }

  /**
   * Whether the split's default runs straight into `stop` beside `route`, so
   * the block end stands for it and `route` keeps its `if`. Only the default
   * qualifies: another unconditioned route could fire alongside `route`.
   */
  private leavesBesideStop(
    splitId: string,
    route: SequenceFlow,
    stop: string | undefined,
  ): boolean {
    return (
      route.conditionExpression !== undefined &&
      this.routesOut(splitId).some(
        (o) =>
          o !== route &&
          o.targetRef === stop &&
          o.conditionExpression === undefined &&
          o.id === this.splitFallbackFlowId(splitId),
      )
    );
  }

  /**
   * The `else` goes to the fallback, else the route into the join (a `true`
   * head over that empty branch would make the rest unreachable), else the
   * last unconditioned route; other unconditioned routes head as `true`.
   */
  private emitIfChain(
    weighed: SequenceFlow[],
    unweighed: SequenceFlow[],
    fallback: SequenceFlow | undefined,
    join: string | undefined,
    splitId: string,
    parts: GatewayParts,
    lines: string[],
    depth: number,
    fails = false,
    inline = false,
  ): void {
    // Operaton takes the first route in document order that has no condition
    // or one that holds, so the heads keep that order and only a route listed
    // after every condition can be the `else`.
    const order = this.routesOut(splitId);
    const lastWeighed = Math.max(-1, ...weighed.map((f) => order.indexOf(f)));
    const trailing = unweighed.filter((f) => order.indexOf(f) > lastWeighed);
    const elseFlow =
      fallback ?? trailing.find((f) => f.targetRef === join) ?? trailing.at(-1);
    const heads = [...weighed, ...unweighed]
      .filter((f) => f !== elseFlow)
      .sort((a, b) => order.indexOf(a) - order.indexOf(b))
      .map((f): [condition: string, flow: SequenceFlow] => [
        weighed.includes(f) ? this.routeCondition(f) : 'true',
        f,
      ]);

    heads.forEach(([condition, f], i) => {
      lines.push(
        ...(i === 0
          ? gatewayOpen(`if (${condition})`, parts)
          : [`} else if (${condition}) {`]),
      );
      lines.push(
        ...this.branchTake(f),
        ...this.emitIfBranch(f, join, splitId, depth, inline),
      );
    });

    // The compiler lowers an empty `else` as none, so it prints only for the
    // take lines of the route it stands for.
    const elseBody =
      elseFlow === undefined
        ? []
        : [
            ...this.branchTake(elseFlow),
            ...this.emitIfBranch(elseFlow, join, splitId, depth, inline),
          ];
    if (elseBody.length > 0) lines.push('} else {', ...elseBody);
    lines.push(fails ? `} else ${ELSE_FAIL_WORD}` : '}');
  }

  /**
   * The fallback counts as unconditioned even with a condition, or nothing
   * would catch the no-match case.
   */
  private weighRoutes(
    splitId: string,
    outs: SequenceFlow[],
  ): {
    fallback: SequenceFlow | undefined;
    conditioned: SequenceFlow[];
    unconditioned: SequenceFlow[];
  } {
    const fallbackId = this.splitFallbackFlowId(splitId);
    const fallback = outs.find((f) => f.id === fallbackId);
    return {
      fallback,
      conditioned: outs.filter(
        (f) => f !== fallback && f.conditionExpression !== undefined,
      ),
      unconditioned: outs.filter(
        (f) => f === fallback || f.conditionExpression === undefined,
      ),
    };
  }

  /**
   * Each route becomes a jump in its own branch; the marker records the lost
   * split kind.
   */
  private emitJumps(
    splitId: string,
    kind: Gateway['kind'],
    outs: SequenceFlow[],
    lines: string[],
    depth: number,
  ): void {
    lines.push(degradedSplitMarker(splitId, kind));
    const { fallback, conditioned, unconditioned } = this.weighRoutes(
      splitId,
      outs,
    );
    this.emitIfChain(
      conditioned,
      unconditioned,
      fallback,
      undefined,
      splitId,
      NO_GATEWAY_PARTS,
      lines,
      depth,
    );
  }

  /**
   * A loop prints ahead of its body, so entering the body before its head
   * prints needs a `goto`.
   */
  private entersUnprintedLoop(from: string, to: string): boolean {
    return this.cfg
      .headsEnteredPast(from, to)
      .some((head) => !this.emittedNodes.has(head));
  }

  /**
   * A join past `stop` is refused: in a loop body, routes reconverging behind
   * the loop pass the dominance checks but would drop the back edge. Every
   * route must reach the join, since a route that never ends has no
   * post-dominators.
   */
  private cleanJoin(
    splitId: string,
    outs: SequenceFlow[],
    stop: string | undefined,
  ): string | undefined {
    const join = this.cfg.immediatePostDominator(splitId);
    if (join === undefined || !this.byId.has(join)) return undefined;
    if (stop !== undefined && !this.cfg.postDominates(stop, join)) {
      return undefined;
    }
    if (!this.cfg.dominates(splitId, join)) return undefined;
    if (this.entersUnprintedLoop(splitId, join)) return undefined;
    for (const f of outs) {
      if (f.targetRef === join) continue;
      if (
        !this.cfg.dominates(splitId, f.targetRef) ||
        !this.cfg.postDominates(join, f.targetRef)
      ) {
        return undefined;
      }
    }
    return join;
  }

  /**
   * Reconvergence where post-dominators cannot say (a branch that ends, or a
   * self-loop leaving no post-dominators). Live routes: those reaching the
   * exit, else those sharing a node with another route, else all. Picks the
   * first node every live route reaches, preferring a merge, then the exit,
   * then the nearest step no live route can end or leave before.
   */
  private convergence(
    splitId: string,
    outs: readonly SequenceFlow[],
    stop: string | undefined,
  ): string | undefined {
    const exit = stop ?? this.elidedTail;
    const routes = outs
      .filter((f) => this.successors(f.targetRef).length > 0)
      .map((f) => ({ f, reach: this.reachable(f.targetRef, splitId, stop) }));
    const shares = ({ reach }: (typeof routes)[number]): boolean =>
      [...reach].some((n) =>
        routes.some((r) => r.reach !== reach && r.reach.has(n)),
      );
    const running = routes.filter(
      ({ reach }) => exit !== undefined && reach.has(exit),
    );
    const live =
      running.length > 0
        ? running
        : routes.some(shares)
          ? routes.filter(shares)
          : routes;
    if (live.length === 0) return undefined;
    // A node dominating the split lies upstream, so it is no merge; `stop` is
    // kept, since a loop head dominates its body and ends it.
    const shared = [...live[0]!.reach].filter(
      (n) =>
        live.every((r) => r.reach.has(n)) &&
        (n === stop ||
          (!this.cfg.dominates(n, splitId) && !this.emittedNodes.has(n))) &&
        !this.entersUnprintedLoop(splitId, n),
    );
    const merge = shared.find((n) => this.isMerge(n));
    if (merge !== undefined) return merge;
    if (exit !== undefined && shared.includes(exit)) {
      // A lone route into the elided end past no merge was written as a jump
      // behind an authored end; the guard clause keeps it that way.
      return live.length === 1 && stop === undefined ? undefined : exit;
    }
    // A lone weighed route's whole chain is its branch: take the farthest step.
    const [only] = live;
    const weighed =
      live.length === 1 &&
      only!.f.conditionExpression !== undefined &&
      only!.f.id !== this.splitFallbackFlowId(splitId);
    // A step is the merge only if no live route can end or reach `stop`
    // before it; otherwise the next pass would print it hoisted, not nested.
    const leavesBefore = (entry: string, n: string): boolean =>
      [...this.reachable(entry, splitId, n)].some(
        (m) => m !== n && (m === stop || this.successors(m).length === 0),
      );
    const holds = (n: string): boolean =>
      live.every((r) => !leavesBefore(r.f.targetRef, n));
    return weighed ? shared.findLast(holds) : shared.find(holds);
  }

  /**
   * Breadth order. `stop` is included but not crossed; the split is excluded.
   */
  private reachable(
    from: string,
    splitId: string | undefined,
    stop: string | undefined,
    inRegion: (n: string) => boolean = () => true,
  ): Set<string> {
    return closure(from === splitId ? [] : [from], (n) =>
      n === stop || !inRegion(n)
        ? []
        : this.successors(n).filter((m) => m !== splitId),
    );
  }

  /**
   * Over unconsumed routes only: a consumed edge already has its place in the
   * print.
   */
  private reachesUnconsumed(
    from: string,
    wall: string,
    target: string,
  ): boolean {
    return closure(
      from === wall ? [] : [from],
      (n) =>
        this.unconsumedOut(n)
          .map((f) => f.targetRef)
          .filter((m) => m !== wall),
      target,
    ).has(target);
  }

  /**
   * Stops past the first node outside the split's region (a jump target). A
   * gateway outside it is an enclosing merge, not a jump, so the walk
   * continues.
   */
  private reachableInRegion(
    from: string,
    splitId: string,
    stop: string | undefined,
  ): Set<string> {
    return this.reachable(from, splitId, stop, (n) =>
      this.inRegion(splitId, n),
    );
  }

  private inRegion(splitId: string, n: string): boolean {
    return this.cfg.loopDominates(splitId, n) || this.isGatewayId(n);
  }

  /**
   * A guard clause: one branch terminates and the sole unconditioned route
   * continues after the `if`.
   */
  private guardClauseContinuation(
    unconditioned: SequenceFlow[],
  ): string | undefined {
    return unconditioned.length === 1 ? unconditioned[0]!.targetRef : undefined;
  }

  /**
   * An all-conditioned split in a loop body or branch where some routes leave:
   * the staying routes continue at `stop` and only the leaving ones jump.
   * Jumping throughout would hoist the staying steps out of the loop.
   */
  private enclosingContinuation(
    splitId: string,
    outs: SequenceFlow[],
    stop: string | undefined,
  ): string | undefined {
    if (stop === undefined) return undefined;
    if (outs.some((f) => f.conditionExpression === undefined)) return undefined;
    const stays = outs.some(
      (f) =>
        this.cfg.dominates(splitId, f.targetRef) &&
        this.cfg.postDominates(stop, f.targetRef),
    );
    return stays ? stop : undefined;
  }

  /**
   * With no join, the jump passes would print whichever chain comes next after
   * the `if`, and the next print would pick a different structure. Continuing
   * at a route's own entry keeps the two prints the same. The last route is
   * preferred, since only it can print as the fall-through rather than as an
   * empty branch.
   */
  private noMatchContinuation(
    splitId: string,
    outs: SequenceFlow[],
    stop: string | undefined,
  ): SequenceFlow | undefined {
    if (
      stop !== undefined ||
      this.splitFallbackFlowId(splitId) !== undefined ||
      // Reached with two unconditioned routes: an empty condition body passes
      // the import's one-unconditioned-route check and imports as none.
      outs.some((f) => f.conditionExpression === undefined)
    ) {
      return undefined;
    }
    // A printed entry resumes as a `goto`, which no other route can share.
    const resumable = (f: SequenceFlow): boolean =>
      this.cfg.incoming(f.targetRef).length === 1 ||
      this.emittedNodes.has(f.targetRef);
    const last = outs.at(-1)!;
    return resumable(last) ? last : outs.find(resumable);
  }

  /**
   * Walk or `goto` is decided per branch. `this.branch` is installed because a
   * route can dip past its join into a sibling's step, which only
   * {@link leavesInnermostBranch} stops.
   */
  private emitIfBranch(
    route: SequenceFlow,
    join: string | undefined,
    splitId: string,
    depth: number,
    inline = false,
  ): string[] {
    const entry = route.targetRef;
    const body: string[] = [];
    if (inline) {
      this.inlined++;
      this.emitFrom(entry, undefined, body, depth + 1);
      this.inlined--;
    } else if (join === undefined) {
      this.pushGoto(entry, body);
    } else if (entry === join) {
      // An empty branch.
    } else if (
      !this.emittedNodes.has(entry) &&
      this.branchStaysInRegion(entry, join, splitId)
    ) {
      const outerBranch = this.branch;
      this.branch = { route, join, ownEntry: entry, outer: outerBranch };
      this.emitFrom(entry, join, body, depth + 1);
      this.branch = outerBranch;
    } else if (!this.runsInto(entry, join)) {
      this.pushGoto(entry, body);
    }
    return body.map((l) => INDENT + l);
  }

  /**
   * A jump to where the block continues prints as an empty branch; a `goto`
   * would make the next pass pick another continuation. Only plain exclusive
   * merges may lie between: a parallel/inclusive join would count the token.
   */
  private runsInto(entry: string, join: string): boolean {
    const fromEntry = this.plainChain(entry);
    const fromJoin = this.plainChain(join);
    const meet = fromJoin.findIndex((n) => fromEntry.includes(n));
    if (meet < 0) return false;
    const onlyMerges = (chain: string[], end: number) =>
      chain
        .slice(0, end)
        .every((n) => this.byId.get(n)?.kind === 'exclusiveGateway');
    return (
      onlyMerges(fromJoin, meet) &&
      onlyMerges(fromEntry, fromEntry.indexOf(fromJoin[meet]!))
    );
  }

  private plainChain(id: string): string[] {
    const chain: string[] = [];
    for (let n = id; !chain.includes(n);) {
      chain.push(n);
      const el = this.byId.get(n);
      const outs = this.routesOut(n);
      if (
        el === undefined ||
        !isGateway(el) ||
        outs.length !== 1 ||
        runsCode(el)
      ) {
        break;
      }
      n = outs[0]!.targetRef;
    }
    return chain;
  }

  /**
   * Whether the branch walks `entry` inline rather than jumping. Jump when
   * entering an unprinted loop or when a predecessor outside the branch also
   * enters. Gateways, routes into a gateway join, synthesized ids and
   * single-route ends walk inline. With an elided tail, walk inline unless the
   * chain reaches that end (hoisting would push the end off the tail). With
   * none, a chain opening a do-while walks inline (hoisted, its `do` would
   * follow a terminator); a chain the block's tail re-enters jumps; others
   * walk inline only outside every loop and where ids stay stable.
   */
  private branchStaysInRegion(
    entry: string,
    join: string,
    splitId: string,
  ): boolean {
    if (this.entersUnprintedLoop(splitId, entry)) return false;
    if (this.cfg.postDominates(join, entry)) return true;
    const el = this.byId.get(entry);
    // Predecessors that leave the branch its entry: dominated by this or an
    // enclosing if-chain split, a back edge of a loop `entry` heads, an
    // `await`/`parallel` branch jumping here, or a boundary handler body.
    const splits = [splitId];
    for (let b = this.branch; b?.ownEntry !== undefined; b = b.outer) {
      splits.push(b.route.sourceRef);
    }
    const doWhileEdges = this.doWhileBackEdges(entry);
    const latches = new Set(
      [
        ...doWhileEdges,
        ...(this.cfg.ownLoopTest(entry) === entry
          ? this.cfg.backEdges().filter((f) => f.targetRef === entry)
          : []),
      ].map((f) => f.sourceRef),
    );
    const owned = this.cfg
      .incoming(entry)
      .every(
        (p) =>
          splits.some((s) => this.cfg.dominates(s, p)) ||
          this.cfg.loopDominates(entry, p) ||
          latches.has(p) ||
          this.jumpsOutOfBranch(p, entry) ||
          this.reachedOnlyThroughBoundary(p),
      );
    // A printed join is behind the split, so dominating `entry` does not put
    // `entry` after it.
    if (
      el === undefined ||
      !owned ||
      (this.cfg.dominates(join, entry) && !this.emittedNodes.has(join))
    ) {
      return false;
    }
    if (isGateway(el)) return true;
    const joinEl = this.byId.get(join);
    if (
      joinEl !== undefined &&
      isGateway(joinEl) &&
      this.reachable(entry, splitId, join).has(join)
    ) {
      return true;
    }
    if (isSynthesizedTerminalId(entry, el.kind, this.container)) return true;
    if (el.kind === 'endEvent' && this.cfg.incoming(entry).length === 1) {
      return true;
    }
    const after = this.reachable(join, splitId, undefined);
    if (this.elidedTail === undefined) {
      if (doWhileEdges.length > 0) return true;
      if (this.cfg.incoming(entry).some((p) => p !== splitId && after.has(p))) {
        return false;
      }
      return (
        this.noRealLoop(splitId) &&
        this.namedChainKeepsIdsInline(entry, splitId, join)
      );
    }
    const walled =
      after.has(entry) && this.wallStaysOff(entry, join, splitId)
        ? new Set<string>()
        : after;
    return !this.reachable(
      entry,
      splitId,
      join,
      (n) => !walled.has(n) && this.inRegion(splitId, n),
    ).has(this.elidedTail);
  }

  /**
   * Whether `splitId` is outside every recognized do-while (a do-while keeps a
   * leaving branch hoisted). A do-while test that also branches counts as
   * inside.
   */
  private noRealLoop(splitId: string): boolean {
    return !this.cfg
      .backEdges()
      .some(
        (f) =>
          this.doWhileTests.has(f) &&
          this.cfg.loopDominates(f.targetRef, splitId),
      );
  }

  /**
   * A node in a handler body is dominated by its boundary event as others are
   * by the start.
   */
  private reachedOnlyThroughBoundary(p: string): boolean {
    for (
      let cur: string | undefined = p;
      cur !== undefined;
      cur = this.cfg.loopImmediateDominator(cur)
    ) {
      const el = this.byId.get(cur);
      if (el !== undefined && isBoundary(el)) return true;
    }
    return false;
  }

  /**
   * Inline keeps ids stable only if the chain holds no synthesized throw,
   * catch or end, whose id comes from its position. The walk stops at nodes
   * `entry` does not loop-dominate and at back edges. A bare entry is no
   * chain: several routes may share one authored terminal.
   */
  private namedChainKeepsIdsInline(
    entry: string,
    splitId: string,
    join: string,
  ): boolean {
    const backEdgeIds = new Set(this.cfg.backEdges().map((f) => f.id));
    const chain = closure(entry === splitId ? [] : [entry], (n) =>
      n === join || !this.cfg.loopDominates(entry, n)
        ? []
        : this.routesOut(n)
            .filter((f) => !backEdgeIds.has(f.id) && f.targetRef !== splitId)
            .map((f) => f.targetRef),
    );
    if ([...chain].every((n) => n === entry || n === join)) return false;
    return [...chain].every(
      (n) =>
        n === join ||
        !isSynthesizedTerminalId(n, this.byId.get(n)!.kind, this.container),
    );
  }

  /**
   * `branch` is the fork/race route; a loop body passes none and stays in its
   * enclosing branch.
   */
  private emitBranch(
    entry: string,
    join: string | undefined,
    lines: string[],
    depth: number,
    branch?: SequenceFlow,
  ): void {
    const outer = this.branchPath;
    const outerBranch = this.branch;
    if (branch !== undefined) {
      this.branchPath = `${outer}/${branch.id}`;
      this.branch = { route: branch, join, outer: outerBranch };
    }
    const body: string[] = [];
    if (entry !== join) this.emitFrom(entry, join, body, depth + 1);
    for (const l of body) lines.push(INDENT + l);
    this.branchPath = outer;
    this.branch = outerBranch;
  }

  private tryWhile(
    loop: Extract<FlowElement, { kind: 'exclusiveGateway' }>,
    stop: string | undefined,
    lines: string[],
    depth: number,
  ): string | typeof STOP | undefined {
    // Unconditioned, unlike a do-while back edge, so the two never both fire.
    // A self-loop is no body.
    const backEdge = this.unconsumed(this.cfg.backEdges()).find(
      (f) =>
        f.targetRef === loop.id &&
        f.sourceRef !== loop.id &&
        f.conditionExpression === undefined &&
        !this.testedAfter(f),
    );
    if (backEdge === undefined) return undefined;

    // Operaton tests the routes in document order and `while (c)` reads back
    // with the body route first, so only a body route listed first folds.
    const fallbackId = this.splitFallbackFlowId(loop.id);
    const cond = this.routesOut(loop.id).find((f) => f.id !== fallbackId);
    if (
      cond?.conditionExpression === undefined ||
      !this.reachesUnconsumed(cond.targetRef, loop.id, backEdge.sourceRef)
    ) {
      return undefined;
    }

    return this.emitLoop(
      loop.id,
      [cond, backEdge],
      cond.targetRef,
      (parts) => [
        gatewayOpen(`while (${renderCondition(cond, this.names)})`, parts),
        '}',
      ],
      stop,
      lines,
      depth,
    );
  }

  /**
   * The routes left after `spent` are consumed before the body walk, so a jump
   * onto the head sees the same routing. The first spent route is the one the
   * test takes into the body, whose take lines open it.
   */
  private emitLoop(
    loopId: string,
    spent: readonly SequenceFlow[],
    entry: string,
    frame: (parts: GatewayParts) => [open: Lines, close: string],
    stop: string | undefined,
    lines: string[],
    depth: number,
  ): string | typeof STOP {
    this.emittedNodes.add(loopId);
    for (const f of spent) this.consumedFlows.add(f.id);
    const rest = this.unconsumedOut(loopId);
    for (const f of rest) this.consumedFlows.add(f.id);
    const [open, close] = frame(this.takeHeadSettings(loopId));
    lines.push(...open, ...this.branchTake(spent[0]!));
    this.emitBranch(entry, loopId, lines, depth);
    lines.push(close);
    return this.emitRoutes(loopId, rest, stop, lines, depth);
  }

  /**
   * The body's end is where the rest of a split's routes fall through, so a
   * route of an exclusive split listed after this unconditioned one would be
   * tested first, while Operaton never reaches it.
   */
  private testedAfter(f: SequenceFlow): boolean {
    if (this.byId.get(f.sourceRef)?.kind !== 'exclusiveGateway') return false;
    const fallbackId = this.splitFallbackFlowId(f.sourceRef);
    if (f.id === fallbackId) return false;
    const routes = this.routesOut(f.sourceRef);
    return routes.slice(routes.indexOf(f) + 1).some((o) => o.id !== fallbackId);
  }

  /**
   * Nested loops at one body entry all return to `node`. The outermost test is
   * the candidate whose other routes never reach another candidate over
   * unconsumed flows; a `continue` runs on to the real test.
   */
  private tryDoWhileEntry(
    node: string,
    stop: string | undefined,
    lines: string[],
    depth: number,
  ): string | typeof STOP | undefined {
    const candidates = this.doWhileBackEdges(node);
    const outermost = candidates.filter((f) =>
      this.routesOut(f.sourceRef)
        .filter((o) => o.id !== f.id)
        .every((o) =>
          candidates.every(
            (c) =>
              c.sourceRef === f.sourceRef ||
              !this.reachesUnconsumed(o.targetRef, f.sourceRef, c.sourceRef),
          ),
        ),
    );
    if (outermost.length !== 1) return undefined;
    const backEdge = outermost[0]!;
    return this.emitLoop(
      backEdge.sourceRef,
      [backEdge],
      node,
      ({ settings, listeners }) => [
        gatewayOpen('do', { settings: [], listeners }),
        `} while (${renderCondition(backEdge, this.names)})${headSettings(settings)}`,
      ],
      stop,
      lines,
      depth,
    );
  }

  private doWhileBackEdges(node: string): SequenceFlow[] {
    const candidates = this.unconsumed(this.cfg.backEdges()).filter(
      (f) => f.targetRef === node && this.doWhileTests.has(f),
    );
    // Once `ownLoopTest` names another gateway, only its back edge qualifies.
    const owner = this.cfg.ownLoopTest(node);
    return owner === undefined || owner === node
      ? candidates
      : candidates.filter((f) => f.sourceRef === owner);
  }

  /**
   * The condition tells a do-while from a `while`'s join-to-head edge. Operaton
   * tests every route but the default in document order, unconditioned ones
   * included, and `while (c)` reads back as the first, so only the route listed
   * first qualifies.
   */
  private isDoWhileTest(f: SequenceFlow): boolean {
    if (f.sourceRef === f.targetRef) return false;
    if (f.conditionExpression === undefined) return false;
    // A jump-cycle head closes on a `goto`, not on this gateway's test.
    if (this.cfg.isJumpCycleHead(f.targetRef)) return false;
    const head = this.byId.get(f.sourceRef);
    const fallbackId = this.splitFallbackFlowId(f.sourceRef);
    const firstTest = this.routesOut(f.sourceRef).find(
      (o) => o.id !== fallbackId,
    );
    return (
      head?.kind === 'exclusiveGateway' &&
      firstTest === f &&
      this.enclosesBody(f.targetRef, head.id) &&
      this.reachable(f.targetRef, undefined, head.id).has(head.id)
    );
  }

  /**
   * Whether the `do` body nests cleanly: no gateway before the test is entered
   * from outside the body (the test would print past that block's end), and
   * no gateway the body bypasses the test to reach is also reached from the
   * test's exit (the test sits inside that block).
   */
  private enclosesBody(node: string, test: string): boolean {
    const body = this.reachable(node, test, test);
    const reachesTest = (n: string): boolean =>
      this.reachable(n, node, test).has(test);
    const afterTest = this.reachable(
      test,
      node,
      undefined,
      (n) => n === test || !reachesTest(n),
    );
    return [...body].every((n) => {
      if (n === node || !isGateway(this.byId.get(n)!)) return true;
      if (reachesTest(n)) return this.cfg.incoming(n).every((p) => body.has(p));
      return !afterTest.has(n);
    });
  }

  /**
   * Both fork kinds print as `parallel`: a condition on any branch reads back
   * as inclusive, none as parallel. Keyed on id, since a step can split too.
   */
  private emitFork(
    splitId: string,
    kind: ForkKind,
    stop: string | undefined,
    lines: string[],
    depth: number,
  ): string | typeof STOP {
    this.emittedNodes.add(splitId);
    const fork: Fork = {
      id: splitId,
      kind,
      fallbackId: this.splitFallbackFlowId(splitId),
    };
    this.warnFallbackCondition(splitId);
    const outs = this.unconsumedOut(splitId);

    if (outs.length === 0) return STOP;
    if (outs.length === 1) {
      return this.takeFallThrough(outs[0]!, stop, lines, depth);
    }

    const join = this.forkJoin(splitId, outs, stop, kind);

    const meet =
      join === undefined ? this.unsyncedMeet(splitId, stop) : undefined;

    for (const f of outs) this.consumedFlows.add(f.id);

    if (join === undefined && !this.routesEndApart(splitId, outs, stop, meet)) {
      this.warnings.push(
        degradedSplitWarning(
          splitId,
          isGateway(this.byId.get(splitId)!) ? 'gateway' : 'element',
        ),
      );
      this.emitJumps(splitId, kind, outs, lines, depth);
      return STOP;
    }

    if (join === undefined && meet === undefined) {
      this.warnAddedJoin(splitId, outs);
    }
    this.warnUnweighedBranchCondition(fork, outs);

    // A fallback straight into the merge is implicit; omit it while two
    // branches remain, the block's minimum.
    const kept = outs.filter((f) => !this.isImplicitFallback(fork, f, join));
    const branches = kept.length >= 2 ? kept : outs;
    // The script refuses an `else` beside a branch with no condition, so each
    // such branch is headed `if (true)`.
    const trueHeads =
      fork.kind === 'inclusiveGateway' &&
      branches.some((f) => f.id === fork.fallbackId);
    this.warnChangedJoin(fork, join, branches, trueHeads);

    const { settings, listeners } = this.blockSettings(splitId, join);
    const blocks = branches.map((f) => {
      const body = this.branchTake(f);
      this.emitBranch(f.targetRef, join, body, depth, f);
      return { head: this.branchHead(fork, f, trueHeads), body };
    });
    lines.push(`parallel${headSettings(settings)} {`);
    const bareEmptyFirst =
      blocks[0]!.head === '' && blocks[0]!.body.length === 0;
    for (const l of forkListenerLines(listeners, bareEmptyFirst)) {
      lines.push(INDENT + l);
    }
    for (const { head, body } of blocks) {
      lines.push(INDENT + head + '{');
      for (const l of body) lines.push(INDENT + l);
      lines.push(INDENT + '}');
    }
    if (this.failsWithoutMatch(splitId)) {
      lines.push(INDENT + `else ${ELSE_FAIL_WORD}`);
    }
    lines.push('}');

    const after = join ?? meet;
    return after === undefined ? STOP : this.continueAt(after, stop, lines);
  }

  /**
   * Where the routes out of a fork meet at a step with no join, as in a fork
   * whose routes all run into one end event. Each branch jumps to it and it
   * prints after the block, whose join then has no route in, so the compiler
   * leaves it out and the step is entered once per route, as in the model.
   */
  private unsyncedMeet(
    splitId: string,
    stop: string | undefined,
  ): string | undefined {
    const meet = this.cfg.immediatePostDominator(splitId);
    const el = meet === undefined ? undefined : this.byId.get(meet);
    if (
      el === undefined ||
      isGateway(el) ||
      el.id === stop ||
      this.emittedNodes.has(el.id) ||
      this.cfg.incoming(el.id).length < 2 ||
      isElidedOnPrint(el, this.container) ||
      !this.cfg.dominates(splitId, el.id)
    ) {
      return undefined;
    }
    return el.id;
  }

  /**
   * The compiler joins every branch of a block that does not end, so two
   * routes stopping at a step with no way on meet at a join the model lacks.
   */
  private warnAddedJoin(splitId: string, outs: readonly SequenceFlow[]): void {
    const openEnds = outs.map((f) => {
      const seen = new Set([f.targetRef]);
      const stops: string[] = [];
      for (const n of seen) {
        if (this.emittedNodes.has(n)) continue;
        const next = this.successors(n);
        if (next.length === 0 && this.byId.get(n)?.kind !== 'endEvent') {
          stops.push(n);
        }
        for (const m of next) seen.add(m);
      }
      return stops;
    });
    if (openEnds.filter((stops) => stops.length > 0).length < 2) return;
    this.warnings.push(addedJoinWarning(splitId, openEnds.flat()));
  }

  /**
   * A joinless fork prints only if each route is its own region, entered
   * through its head alone, ending or jumping to a nameable printed node or
   * to `meet`, and not reaching the block exit. Only the routes enter `meet`.
   */
  private routesEndApart(
    splitId: string,
    outs: readonly SequenceFlow[],
    stop: string | undefined,
    meet?: string,
  ): boolean {
    const exit = stop ?? this.elidedTail;
    const route = new Map<string, SequenceFlow>();
    for (const f of outs) {
      let ends = false;
      const queue = [f.targetRef];
      for (let i = 0; i < queue.length; i++) {
        const n = queue[i]!;
        if (n === exit) return false;
        if (n === meet) {
          ends = true;
          continue;
        }
        if (this.emittedNodes.has(n)) {
          if (this.forwardToRealTarget(n, new Set()) === undefined) {
            return false;
          }
          ends = true;
          continue;
        }
        const owner = route.get(n);
        if (owner === f) continue;
        if (owner !== undefined) return false;
        route.set(n, f);
        const next = this.successors(n);
        if (next.length === 0) ends = true;
        queue.push(...next);
      }
      if (!ends) return false;
    }
    return (
      [...route].every(([n, f]) =>
        this.cfg
          .incoming(n)
          .every(
            (p) => route.get(p) === f || (p === splitId && n === f.targetRef),
          ),
      ) &&
      (meet === undefined ||
        this.cfg.incoming(meet).every((p) => route.has(p) || p === splitId))
    );
  }

  /**
   * The compiler makes a block inclusive only for a weighed branch, so an
   * inclusive fork that weighs none reads back as parallel. The fork runs the
   * same either way, its join does not.
   */
  private warnChangedJoin(
    fork: Fork,
    join: string | undefined,
    branches: readonly SequenceFlow[],
    trueHeads: boolean,
  ): void {
    if (join === undefined || this.byId.get(join)?.kind !== 'inclusiveGateway')
      return;
    const weighed = branches.some(
      (f) => f.id !== fork.fallbackId && f.conditionExpression !== undefined,
    );
    if (!weighed && !trueHeads) this.warnings.push(changedJoinWarning(join));
  }

  /**
   * The fork weighs no condition on its fallback, so it heads as `else`
   * regardless.
   */
  private branchHead(
    fork: Fork,
    flow: SequenceFlow,
    trueHeads: boolean,
  ): string {
    if (fork.kind !== 'inclusiveGateway') return '';
    if (flow.id === fork.fallbackId) return 'else ';
    if (flow.conditionExpression !== undefined) {
      return `if (${this.routeCondition(flow)}) `;
    }
    return trueHeads ? 'if (true) ' : '';
  }

  private isImplicitFallback(
    fork: Fork,
    flow: SequenceFlow,
    join: string | undefined,
  ): boolean {
    return (
      fork.kind === 'inclusiveGateway' &&
      flow.id === fork.fallbackId &&
      flow.targetRef === join &&
      (flow.takeListeners?.length ?? 0) === 0
    );
  }

  /**
   * Whether the engine stops the run when no condition holds, which prints as
   * `else fail`. Reads model routes: the engine weighs every route, printed or
   * not. A step split throws as its gateway form does
   * (`BpmnActivityBehavior.handleNoTransitions`).
   */
  private failsWithoutMatch(splitId: string): boolean {
    return (
      this.byId.get(splitId)?.kind !== 'parallelGateway' &&
      this.splitFallbackFlowId(splitId) === undefined &&
      this.routesOut(splitId).every((f) => f.conditionExpression !== undefined)
    );
  }

  /**
   * A step's `default` is honoured too, by Operaton's `handleNoTransitions`.
   */
  private splitFallbackFlowId(splitId: string): string | undefined {
    const el = this.byId.get(splitId);
    if (el === undefined) return undefined;
    if (isGateway(el)) return gatewayDefaultFlowId(el);
    return 'defaultFlowId' in el ? el.defaultFlowId : undefined;
  }

  private splitFallbackFlow(splitId: string): SequenceFlow | undefined {
    const fallbackId = this.splitFallbackFlowId(splitId);
    return this.routesOut(splitId).find((f) => f.id === fallbackId);
  }

  /**
   * The engine refuses to deploy a choice whose fallback has a condition; a
   * fork or step ignores it.
   */
  private warnFallbackCondition(splitId: string): void {
    const condition = this.splitFallbackFlow(splitId)?.conditionExpression;
    if (condition === undefined) return;
    this.warnings.push(
      this.byId.get(splitId)?.kind === 'exclusiveGateway'
        ? choiceFallbackConditionWarning(splitId, conditionSource(condition))
        : forkFallbackConditionWarning(splitId, conditionSource(condition)),
    );
  }

  /** A printed branch condition would read back as an inclusive fork. */
  private warnUnweighedBranchCondition(fork: Fork, outs: SequenceFlow[]): void {
    if (fork.kind !== 'parallelGateway') return;
    if (!outs.some((f) => f.conditionExpression !== undefined)) return;
    this.warnings.push(unweighedBranchWarning(fork.id, outs));
  }

  /**
   * The fork's own merge, else, when a branch ends and leaves the fork no
   * post-dominator, where the survivors reconverge. Each branch lists the
   * fork-dominated `joinKind` merges on its post-dominator chain; the first
   * common to all is the join. A merge right behind a nested split is that
   * split's own and is skipped. Only real merges count, not loop heads or
   * tests.
   */
  private forkJoin(
    forkId: string,
    outs: SequenceFlow[],
    stop: string | undefined,
    joinKind: Gateway['kind'],
  ): string | undefined {
    const own = this.ownJoin(forkId, outs, stop, joinKind);
    if (own !== undefined) return own;
    const survivorChains: string[][] = [];
    for (const f of outs) {
      const chain: string[] = [];
      let prev = f.targetRef;
      let cur = this.cfg.immediatePostDominator(prev);
      const seen = new Set<string>();
      while (cur !== undefined && !seen.has(cur)) {
        seen.add(cur);
        const nested = this.routesOut(prev).length > 1;
        if (
          cur !== forkId &&
          !nested &&
          this.byId.get(cur)?.kind === joinKind &&
          (this.isMerge(cur) || this.mergesForward(cur)) &&
          this.cfg.dominates(forkId, cur)
        ) {
          chain.push(cur);
        }
        prev = cur;
        cur = this.cfg.immediatePostDominator(cur);
      }
      if (chain.length > 0) survivorChains.push(chain);
    }
    if (survivorChains.length === 0) return undefined;

    const [first, ...rest] = survivorChains;
    for (const cand of first!) {
      if (rest.every((chain) => chain.includes(cand))) return cand;
    }
    return undefined;
  }

  private mergesForward(id: string): boolean {
    const ins = this.cfg.incoming(id);
    return ins.length > 1 && !ins.some((p) => this.cfg.dominates(id, p));
  }

  /**
   * Keyed on the waits alone, so it holds without a merge; any non-wait branch
   * degrades.
   */
  private emitRaceGateway(
    race: Extract<FlowElement, { kind: 'eventBasedGateway' }>,
    stop: string | undefined,
    lines: string[],
    depth: number,
  ): string | typeof STOP {
    this.emittedNodes.add(race.id);
    const outs = this.unconsumedOut(race.id);

    if (outs.length === 0) return STOP;
    if (outs.length === 1) {
      if (this.routesOut(race.id).length === 1) {
        this.warnings.push(plainWaitWarning(race.id));
      }
      return this.takeFallThrough(outs[0]!, stop, lines, depth);
    }

    const waits = outs.map((f) => this.raceWait(f.targetRef));
    for (const f of outs) this.consumedFlows.add(f.id);

    if (waits.some((w) => w === undefined)) {
      this.warnings.push(degradedSplitWarning(race.id));
      this.emitJumps(race.id, race.kind, outs, lines, depth);
      return STOP;
    }

    if (outs.some((f) => f.conditionExpression !== undefined)) {
      this.warnings.push(raceConditionWarning(race.id, outs));
    }

    // An XOR merge: exactly one branch of a race ever runs.
    const join = this.forkJoin(race.id, outs, stop, 'exclusiveGateway');

    const { settings, listeners } = this.blockSettings(race.id, join);
    lines.push(`await${headSettings(settings)} {`);
    for (const l of listeners.flat()) lines.push(INDENT + l);
    waits.forEach((wait, i) => {
      const { el, body } = wait!;
      this.emittedNodes.add(el.id);
      const branchLines: string[] = [];
      if (body !== undefined) {
        this.consume(body);
        this.emitBranch(body.targetRef, join, branchLines, depth, outs[i]);
      }
      const trigger = renderTrigger(el.eventDefinition, this.names);
      const head = bodyHeader(
        trigger.head,
        [...trigger.items, ...jobSettingItems(el)],
        structuredMembers(el, this.ownTake(el.id)),
      );
      for (const l of head) lines.push(INDENT + l);
      for (const l of branchLines) lines.push(INDENT + l);
      lines.push(INDENT + '}');
    });
    lines.push('}');

    return join === undefined ? STOP : this.continueAt(join, stop, lines);
  }

  private raceWait(target: string): RaceWait | undefined {
    const el = this.byId.get(target);
    if (el?.kind !== 'intermediateCatchEvent') return undefined;
    if (this.emittedNodes.has(el.id)) return undefined;
    const outs = this.unconsumedOut(el.id);
    if (outs.length > 1) return undefined;
    return outs[0] === undefined ? { el } : { el, body: outs[0] };
  }

  /**
   * The head text for a route's condition. The importer keeps a body without
   * an opener only where the engine never evaluates it, and the script can
   * only spell it inside `${...}`, which the engine then has to parse. Text
   * that is no expression would fail the deployment, so such a route prints as
   * `true`: it is never taken either way.
   */
  private routeCondition(flow: SequenceFlow): string {
    const condition = flow.conditionExpression;
    if (
      typeof condition !== 'string' ||
      EXPRESSION_ANYWHERE.test(condition) ||
      !hasAdjacentOperands(condition)
    ) {
      return renderCondition(flow, this.names);
    }
    this.warnings.push(unspellableConditionWarning(flow.id, condition));
    return renderCondition(
      { ...flow, conditionExpression: '${true}' },
      this.names,
    );
  }

  /**
   * Every route printed as plain flow goes through here, so its dropped
   * condition is always reported.
   */
  private consume(flow: SequenceFlow): void {
    this.consumedFlows.add(flow.id);
    if (flow.conditionExpression === undefined) return;
    const warning = this.droppedConditionWarning(
      flow,
      conditionSource(flow.conditionExpression),
    );
    if (warning !== undefined) this.warnings.push(warning);
  }

  private takeFallThrough(
    flow: SequenceFlow,
    stop: string | undefined,
    lines: string[],
    depth: number,
  ): string | typeof STOP {
    if (this.isGuardRoute(flow))
      return this.emitGuard(flow, stop, lines, depth);
    this.consume(flow);
    this.carryThrough(flow, lines);
    return this.continueAt(flow.targetRef, stop, lines);
  }

  /**
   * A conditioned route with no fallback beside it. Operaton stops the run
   * when its condition is false, so it prints as `if (c) { } else fail` rather
   * than as plain flow. A step's own take listeners would run whatever the
   * condition says, so such a route keeps the plain print and its warning.
   */
  private isGuardRoute(flow: SequenceFlow): boolean {
    const sourceId = flow.sourceRef;
    const source = this.byId.get(sourceId);
    if (source === undefined || flow.conditionExpression === undefined) {
      return false;
    }
    if (source.kind === 'parallelGateway') return false;
    if (source.kind === 'eventBasedGateway') return false;
    if (flow.id === this.splitFallbackFlowId(sourceId)) return false;
    if (this.divertsToFallback(sourceId)) return false;
    return isGateway(source) || (flow.takeListeners?.length ?? 0) === 0;
  }

  /**
   * The guard's branch is empty and the walk goes on behind it. A target
   * already printed is jumped to from inside the branch.
   */
  private emitGuard(
    flow: SequenceFlow,
    stop: string | undefined,
    lines: string[],
    depth: number,
  ): string | typeof STOP {
    this.consumedFlows.add(flow.id);
    const target = flow.targetRef;
    const jumps = this.emittedNodes.has(target);
    this.emitIfChain(
      [flow],
      [],
      undefined,
      jumps ? stop : target,
      flow.sourceRef,
      this.takeHeadSettings(flow.sourceRef),
      lines,
      depth,
      true,
    );
    return jumps ? STOP : this.continueAt(target, stop, lines);
  }

  /** Whether a dropped condition beside the unconditioned fallback diverts the run. */
  private divertsToFallback(sourceId: string): boolean {
    const fallback = this.splitFallbackFlow(sourceId);
    return fallback !== undefined && fallback.conditionExpression === undefined;
  }

  /**
   * Beside an unconditioned fallback a dropped condition diverts the run rather
   * than failing it.
   */
  private droppedConditionWarning(
    flow: SequenceFlow,
    condition: string,
  ): PrintWarning | undefined {
    const sourceId = flow.sourceRef;
    const source = this.byId.get(sourceId);
    if (flow.id === this.splitFallbackFlowId(sourceId)) return undefined;
    switch (source?.kind) {
      case 'parallelGateway':
        return unweighedBranchWarning(sourceId, [flow]);
      case 'eventBasedGateway':
        return raceConditionWarning(sourceId, [flow]);
      default: {
        const place =
          source !== undefined && isGateway(source)
            ? `gateway '${sourceId}'`
            : `the route out of '${sourceId}'`;
        return this.divertsToFallback(sourceId)
          ? divertedRunWarning(sourceId, place, condition)
          : droppedFlowConditionWarning(
              sourceId,
              place,
              condition,
              this.routesOut(sourceId).length === 1,
            );
      }
    }
  }

  /**
   * A printed pass-through running into `stop` is fallen through, not jumped:
   * it is still in its block.
   */
  private continueAt(
    target: string,
    stop: string | undefined,
    lines: string[],
  ): string | typeof STOP {
    if (target === stop) return STOP;
    if (this.emittedNodes.has(target)) {
      if (stop !== undefined && this.runsInto(target, stop)) return STOP;
      this.pushGoto(target, lines);
      return STOP;
    }
    return target;
  }

  /**
   * The single jump site: a `goto` never names a gateway; one still holding a
   * choice drops the edge.
   */
  private pushGoto(target: string, lines: string[], unplaced = false): void {
    const crossed = new Set<string>();
    const path: SequenceFlow[] = [];
    const real = this.forwardToRealTarget(target, crossed, path);
    if (real === undefined) {
      lines.push(droppedEdgeMarker(target));
      this.warnings.push(droppedEdgeWarning(target));
      return;
    }
    if (endsTheFlow(lines)) {
      // The compiler refuses a statement after one that never falls through.
      // A route the walk met while placing the rest of its block is printed
      // inside it already; only a leftover route has no other home.
      this.dropUnplacedJump(target, lines, unplaced);
      return;
    }
    for (const f of path) this.carryThrough(f, lines);
    for (const id of crossed) {
      if (this.isSynchronizing(id) && !this.skippedJoins.has(id)) {
        this.skippedJoins.add(id);
        this.warnings.push(skippedJoinWarning(id, real));
      }
    }
    lines.push(`goto ${printName(real)}`);
    this.jumps.push({ target: real, branchPath: this.branchPath });
  }

  private dropUnplacedJump(
    target: string,
    lines: string[],
    unplaced: boolean,
  ): void {
    const headline = droppedEdgeWarning(target).message;
    const reported = this.warnings.some((w) => w.message === headline);
    if (!unplaced || reported) return;
    lines.push(droppedEdgeMarker(target));
    this.warnings.push(droppedEdgeWarning(target));
  }

  /**
   * A jump into a gateway with one outcome equals a jump to its successor.
   * Crosses the single unconsumed out-edge, else the sole edge of a gateway
   * that never had a choice (consumed means printed, not gone).
   */
  private forwardToRealTarget(
    target: string,
    seen: Set<string>,
    path: SequenceFlow[] = [],
  ): string | undefined {
    const el = this.byId.get(target);
    if (el === undefined) return target;
    if (!isGateway(el)) {
      return isElidedOnPrint(el, this.container) ? undefined : target;
    }
    if (seen.has(target)) return undefined;
    seen.add(target);
    const outs = this.routesOut(target);
    const unconsumed = this.unconsumed(outs);
    let forward: SequenceFlow | undefined;
    if (unconsumed.length === 1) forward = unconsumed[0];
    else if (outs.length === 1) forward = outs[0];
    if (forward === undefined) return undefined;
    path.push(forward);
    return this.forwardToRealTarget(forward.targetRef, seen, path);
  }

  /**
   * A synthesized id is omitted: the compiler re-derives it from the
   * statement's position.
   */
  private terminalNameSuffix(
    el: Extract<
      FlowElement,
      { kind: 'endEvent' | 'intermediateThrowEvent' | 'intermediateCatchEvent' }
    >,
  ): string {
    return isSynthesizedTerminalId(el.id, el.kind, this.container)
      ? ''
      : ` ${printName(el.id)}`;
  }

  /** `carried` holds take lines a removed merge handed back to the statement. */
  private renderStatement(
    el: FlowElement,
    carried: Lines[] = [],
  ): Lines | undefined {
    if (
      el.kind === 'startEvent' &&
      isElidedOnPrint(el, this.container, this.startTriggerSuppressed)
    ) {
      return undefined;
    }
    // Only a statement that prints a member block may claim its route's lines.
    const take = (): Lines[] => [...this.ownTake(el.id), ...carried];
    switch (el.kind) {
      case 'startEvent':
        return renderStartEvent(
          el,
          this.startTriggerSuppressed,
          this.names,
          take(),
        );
      case 'endEvent': {
        const members = startOrEndMembers(el);
        const definition = el.eventDefinition;
        if (definition === undefined || isEndCarried(definition)) {
          const head = definition === undefined ? '' : ` ${definition.kind}`;
          return bracketed(
            `end ${printName(el.id)}${head}`,
            [...namedSettings(el), ...jobSettingItems(el)],
            members,
          );
        }
        return renderThrow(
          definition,
          this.terminalNameSuffix(el),
          [
            ...signalPayloadSettings(definition),
            ...throwBindingSettings(el),
            ...jobSettingItems(el),
          ],
          throwMembers(el, definition, members),
          this.names,
        );
      }
      case 'intermediateThrowEvent': {
        const trigger = renderTrigger(el.eventDefinition, this.names);
        return bracketed(
          `emit ${trigger.head}${this.terminalNameSuffix(el)}`,
          [
            ...trigger.items,
            ...signalPayloadSettings(el.eventDefinition),
            ...throwBindingSettings(el),
            ...jobSettingItems(el),
          ],
          throwMembers(el, el.eventDefinition, structuredMembers(el, take())),
        );
      }
      case 'intermediateCatchEvent': {
        const trigger = renderTrigger(el.eventDefinition, this.names);
        return bracketed(
          `await ${trigger.head}${this.terminalNameSuffix(el)}`,
          [...trigger.items, ...jobSettingItems(el)],
          structuredMembers(el, take()),
        );
      }
      case 'userTask':
        return renderUserTask(el, this.names, take());
      case 'serviceTask':
        return renderServiceTask(el, this.names, take());
      case 'task':
        return bracketed(
          `step ${printName(el.id)}${repeatClause(el, this.names)}`,
          [...namedSettings(el), ...engineSettings(el)],
          structuredMembers(el, take()),
        );
      case 'receiveTask':
        return renderReceiveTask(el, this.names, take());
      case 'callActivity':
        return renderCallActivity(el, this.names, take());
      case 'scriptTask':
        return renderScriptTask(el, this.names, take());
      // Printed by `emitNode`; listed for exhaustiveness.
      case 'subProcess':
      case 'boundaryEvent':
      case 'exclusiveGateway':
      case 'parallelGateway':
      case 'inclusiveGateway':
      case 'eventBasedGateway':
        return undefined;
      default: {
        const exhaustive: never = el;
        throw new Error(
          `irToDsl: unhandled FlowElement kind: ${JSON.stringify(exhaustive)}`,
        );
      }
    }
  }
}

const STOP = Symbol('stop');

type ForkKind = 'parallelGateway' | 'inclusiveGateway';

interface Fork {
  id: string;
  kind: ForkKind;
  fallbackId: string | undefined;
}

const SPLIT_KIND_WORD: Record<Gateway['kind'], string> = {
  exclusiveGateway: 'exclusive',
  parallelGateway: 'parallel',
  inclusiveGateway: 'inclusive',
  eventBasedGateway: 'event-based',
};

interface RaceWait {
  el: Extract<FlowElement, { kind: 'intermediateCatchEvent' }>;
  body?: SequenceFlow;
}

/**
 * Printed where an edge that cannot be named or placed would have gone, instead
 * of inventing a target.
 */
export const UNSTRUCTURED_MARKER =
  '// unstructured region: hand-repair required';

/**
 * Whether the last flow statement of `lines` always ends or diverts the flow,
 * so that no statement can follow it. Reads the printed text, where a
 * statement opens on an unindented line and its block closes on an unindented
 * `}`. A shape the reading does not recognize counts as falling through.
 */
export function endsTheFlow(lines: readonly string[]): boolean {
  const open = lines.findLastIndex(
    (l) => /^[^\s}/]/.test(l) && !/^on /.test(l),
  );
  if (open < 0) return false;
  const statement = lines.slice(open);
  switch (/^\w+/.exec(statement[0]!)?.[0]) {
    case 'goto':
    case 'end':
    case 'throw':
      return true;
    case 'emit':
      return /^emit link\b/.test(statement[0]!);
    case 'if':
      return chainEnds(statement);
    case 'do':
      return endsTheFlow(
        statement.slice(1, -1).map((l) => l.slice(INDENT.length)),
      );
    case 'parallel':
      return branchesEnd(statement, false);
    case 'await':
      return branchesEnd(statement, true);
    default:
      return false;
  }
}

/** An `if` with an `else` whose every branch ends the flow. */
function chainEnds(statement: readonly string[]): boolean {
  const branches: string[][] = [[]];
  let closed = false;
  for (const l of statement.slice(1)) {
    // A listener block closing in front of the branch's own `{`.
    if (l === '} {') continue;
    if (!l.startsWith('}')) {
      branches.at(-1)!.push(l.slice(INDENT.length));
      continue;
    }
    closed ||= l === '} else {' || l === `} else ${ELSE_FAIL_WORD}`;
    branches.push([]);
  }
  branches.pop();
  return closed && branches.every(endsTheFlow);
}

/**
 * A `parallel` ends the flow when it has an `else fail` or a branch without a
 * condition, an `await` always; either way every branch must end it too.
 */
function branchesEnd(statement: readonly string[], race: boolean): boolean {
  const bodies: string[][] = [];
  const heads: string[] = [];
  let body: string[] | undefined;
  let fails = false;
  for (const l of statement.slice(1, -1)) {
    if (body !== undefined) {
      if (l === `${INDENT}}`) body = undefined;
      else body.push(l.slice(INDENT.length * 2));
    } else if (l === `${INDENT}else ${ELSE_FAIL_WORD}`) {
      fails = true;
    } else if (/^ {2}(?:\S.*)?\{$/.test(l) && !l.startsWith(`${INDENT}on `)) {
      heads.push(l.trim());
      body = [];
      bodies.push(body);
    } else {
      return false;
    }
  }
  const counts = race || fails || heads.includes('{');
  return counts && bodies.length > 0 && bodies.every(endsTheFlow);
}

function droppedEdgeMarker(target: string): string {
  return `${UNSTRUCTURED_MARKER} (dropped edge into ${target})`;
}

function degradedSplitMarker(splitId: string, kind: Gateway['kind']): string {
  return `${UNSTRUCTURED_MARKER} (split ${splitId} degraded to jumps; was ${SPLIT_KIND_WORD[kind]})`;
}

function droppedEdgeWarning(target: string): PrintWarning {
  return {
    elementId: target,
    category: 'droppedEdge',
    message:
      `a route into '${target}' was left out of the script\n` +
      'note: the route has no form in the script, so this part of the script is unstructured\n' +
      `help: start hand-repair at the marker comment where it belonged, which refers to '${target}'`,
  };
}

function degradedSplitWarning(
  splitId: string,
  noun: 'gateway' | 'element' = 'gateway',
): PrintWarning {
  return {
    elementId: splitId,
    category: 'degradedSplit',
    message:
      `${noun} '${splitId}' was printed as jumps and its split was lost\n` +
      'note: each branch leaves as a jump that ends its path, so the rebuilt process runs at most one branch\n' +
      'help: start hand-repair at the marker line above the jumps',
  };
}

function addedJoinWarning(splitId: string, stops: string[]): PrintWarning {
  return {
    elementId: splitId,
    category: 'addedJoin',
    message:
      `the routes out of '${splitId}' stop at ${formatPlainWordList(
        stops.map((id) => `'${id}'`),
        'and',
      )} without an end event, and the rebuilt process joins them\n` +
      'note: the engine ends each route where it stops, while the rebuilt process waits for all of them and goes on as one route',
  };
}

function changedJoinWarning(joinId: string): PrintWarning {
  return {
    elementId: joinId,
    category: 'changedJoin',
    message:
      `inclusive gateway '${joinId}' was printed as the join of a 'parallel' block\n` +
      `note: the rebuilt join waits for every branch, so a branch an interrupting boundary event leads away leaves it waiting forever, where '${joinId}' goes on`,
  };
}

function skippedJoinWarning(joinId: string, target: string): PrintWarning {
  return {
    elementId: joinId,
    category: 'skippedJoin',
    message:
      `a jump was printed past gateway '${joinId}' and its join was lost\n` +
      `note: each route jumps to '${target}' without waiting, so '${target}' and what follows run once per route instead of once`,
  };
}

function emptySplitWarning(kind: Gateway['kind'], id: string): PrintWarning {
  const model = {
    // Operaton ends the execution: the whole run at top level, one branch in a
    // fork.
    parallelGateway: [
      "note: the engine ends the run here too, but inside a fork's branch it ends only that branch, and the fork never completes",
    ],
    // Operaton throws `stuckExecutionException`.
    inclusiveGateway: [
      'note: the engine stops the run with an error here, where the script ' +
        'ends it, so what runs is not the same',
    ],
    // A wait state with nothing to wait for never completes.
    eventBasedGateway: [
      'note: the engine waits here forever, where the script ends the run, ' +
        'so what runs is not the same',
    ],
    // Operaton's `BpmnParse` rejects it: "has no outgoing sequence flows".
    exclusiveGateway: [
      'note: the engine refuses to deploy the model as drawn, while the ' +
        'script deploys and ends the run here',
    ],
  }[kind];
  return {
    elementId: id,
    category: 'degradedSplit',
    message: [
      `gateway '${id}' has no route out and was left out of the script`,
      ...model,
    ].join('\n'),
  };
}

function crossBranchJumpWarning(target: string): PrintWarning {
  return {
    elementId: target,
    category: 'refusedStatement',
    message:
      `the jump into '${target}' crosses the border of a branch of an 'await' or 'parallel' block\n` +
      'note: the steps of a branch run only when the whole block is reached, ' +
      'so the printed script draws an error there when it is read back\n' +
      'help: redraw the route in the model, or move the step out of the branch',
  };
}

/** Quotes the condition when exactly one of `flows` carries one. */
function quotedCondition(flows: readonly SequenceFlow[]): string {
  const conditions = flows.flatMap((f) =>
    f.conditionExpression === undefined
      ? []
      : [conditionSource(f.conditionExpression)],
  );
  return conditions.length === 1 ? ` '${oneLine(conditions[0]!)}'` : '';
}

function raceConditionWarning(
  raceId: string,
  flows: readonly SequenceFlow[],
): PrintWarning {
  return {
    elementId: raceId,
    category: 'droppedCondition',
    message:
      `condition${quotedCondition(flows)} on a branch of gateway '${raceId}' was dropped\n` +
      'note: a wait opens every branch at once and takes the first to ' +
      'resolve, so the condition is weighed nowhere and the run is the same without it',
  };
}

/** `place` is where the route starts, `only` whether it is the sole route out. */
function droppedFlowConditionWarning(
  sourceId: string,
  place: string,
  condition: string,
  only: boolean,
): PrintWarning {
  return {
    elementId: sourceId,
    category: 'droppedCondition',
    message:
      `condition '${oneLine(condition)}' on ${place} was dropped\n` +
      (only
        ? `note: it is the only route out of '${sourceId}'`
        : `note: it is the plain route on from '${sourceId}'`) +
      ', so where Operaton stops with an error when it is false, the rebuilt process continues',
  };
}

function divertedRunWarning(
  splitId: string,
  place: string,
  condition: string,
): PrintWarning {
  return {
    elementId: splitId,
    category: 'droppedCondition',
    message:
      `condition '${oneLine(condition)}' on ${place} was dropped\n` +
      `note: where Operaton takes the fallback of '${splitId}' when it is false, the rebuilt process always takes this route`,
  };
}

function unweighedBranchWarning(
  forkId: string,
  flows: readonly SequenceFlow[],
): PrintWarning {
  return {
    elementId: forkId,
    category: 'droppedCondition',
    message:
      `condition${quotedCondition(flows)} on a branch of parallel gateway '${forkId}' was dropped\n` +
      'note: a parallel gateway takes every route whatever the conditions say, so the run is the same without it',
  };
}

function forkFallbackConditionWarning(
  forkId: string,
  condition: string,
): PrintWarning {
  return {
    elementId: forkId,
    category: 'defaultFlow',
    message:
      `condition '${oneLine(condition)}' on the fallback of gateway '${forkId}' was dropped\n` +
      'note: a fallback runs when no other branch does, whatever its ' +
      'condition says, so the run is the same without it',
  };
}

function choiceFallbackConditionWarning(
  splitId: string,
  condition: string,
): PrintWarning {
  return {
    elementId: splitId,
    category: 'defaultFlow',
    message:
      `condition '${oneLine(condition)}' on the fallback of exclusive gateway '${splitId}' was dropped\n` +
      'note: an exclusive gateway takes one route, and the engine refuses ' +
      'to deploy one whose fallback is weighed, so the original process does ' +
      'not deploy, while the rebuilt one deploys and runs',
  };
}

const OPERATOR_WORDS: ReadonlySet<string> = new Set([
  ...JUEL_RESERVED_WORDS,
  ...JUEL_LITERAL_WORDS,
]);

/**
 * Whether two names or numbers stand side by side with no operator between,
 * as in `some condition`: no JUEL expression reads that, so wrapping the text
 * in `${...}` cannot deploy. Anything else is left to the engine.
 */
function hasAdjacentOperands(text: string): boolean {
  const pairs = withoutStringLiterals(text).matchAll(
    /([\w.]+)\s+(?=([A-Za-z_]\w*))/g,
  );
  return [...pairs].some(
    ([, left, right]) =>
      !OPERATOR_WORDS.has(left!) && !OPERATOR_WORDS.has(right!),
  );
}

function unspellableConditionWarning(
  flowId: string,
  condition: string,
): PrintWarning {
  return {
    elementId: flowId,
    category: 'droppedCondition',
    message:
      `condition '${oneLine(condition)}' on '${flowId}' was written as 'true'\n` +
      'note: it has no opener and is no expression, and the route is never taken, so the run is the same',
  };
}

function droppedRoutesWarning(gatewayId: string): PrintWarning {
  return {
    elementId: gatewayId,
    category: 'droppedEdge',
    message:
      `routes after the unconditioned route of gateway '${gatewayId}' were not written\n` +
      'note: Operaton takes the first route without a condition, so the routes after it never run',
  };
}

function droppedFallbackWarning(gatewayId: string): PrintWarning {
  return {
    elementId: gatewayId,
    category: 'defaultFlow',
    message:
      `the fallback of gateway '${gatewayId}' was not written\n` +
      'note: a branch without a condition always runs, so the fallback never does',
  };
}

/**
 * The gateway stays a wait state: Operaton leaves the execution there until
 * an event fires, so an instance shows the gateway as its current activity.
 */
function plainWaitWarning(gatewayId: string): PrintWarning {
  return {
    elementId: gatewayId,
    category: 'foldedGateway',
    message:
      `gateway '${gatewayId}' with one branch was written as a plain wait\n` +
      'note: an instance waiting there shows the event as its current step, where the original shows the gateway',
  };
}

function droppedSettingWarning(
  gatewayId: string,
  what: 'engine settings' | 'listeners',
): PrintWarning {
  return {
    elementId: gatewayId,
    category: 'droppedSetting',
    message:
      `${what} on gateway '${gatewayId}' were not written to the script\n` +
      'note: the script derives every split and every merge from its block ' +
      'structure, and this gateway has no statement to carry them, so the ' +
      'process runs without them',
  };
}

function unplacedTakeWarning(flowId: string): PrintWarning {
  return {
    elementId: flowId,
    category: 'droppedSetting',
    message:
      `listeners on flow '${flowId}' were not written to the script\n` +
      'note: the script has no block where this flow starts, so the process ' +
      'runs without them',
  };
}

/** Deeper nesting degrades to a `goto` rather than overflowing the stack. */
const MAX_NESTING_DEPTH = 1000;

/** Keyed by the vocabulary, so a new header key fails to compile here. */
const PROCESS_HEADER_RENDER: Record<
  (typeof PROCESS_ENGINE_HEADER_KEYS)[number],
  (value: string) => string
> = {
  versionTag: quoteLiteral,
  historyTimeToLive: quote,
  candidateStarterUsers: quote,
  candidateStarterGroups: quote,
};

function buildProcessHeader(process: BpmnProcess, names: PrintNames): string {
  const settings: string[] = namedSettings(process);
  for (const key of PROCESS_ENGINE_HEADER_KEYS) {
    const value = process[key];
    if (key === 'historyTimeToLive') {
      // The compiler writes the default for a script without the setting and
      // leaves the attribute out only for an explicit `none`.
      if (value === undefined) {
        settings.push(setting(key, HISTORY_TIME_TO_LIVE_NONE));
      }
      if (value === undefined || value === HISTORY_TIME_TO_LIVE) continue;
    }
    if (value !== undefined) {
      settings.push(setting(key, PROCESS_HEADER_RENDER[key](value)));
    }
  }
  if (process.isStartableInTasklist !== undefined) {
    settings.push(
      setting(STARTABLE_KEY, String(process.isStartableInTasklist)),
    );
  }
  for (const key of PROCESS_PRIORITY_KEYS) {
    const value = process[key];
    if (value !== undefined) {
      settings.push(setting(key, renderNumericValue(value)));
    }
  }
  return `process ${printName(process.id)}${parens(settings)} {`;
}

function isHandler(
  el: FlowElement,
): el is Extract<FlowElement, { kind: 'subProcess' }> {
  return el.kind === 'subProcess' && el.triggeredByEvent === true;
}

/**
 * Link throws whose catch prints right behind them. The compiler lowers
 * `emit link("X")  await link("X")` in a branch as a dead-end throw and an
 * unentered catch whose chain continues inside the block.
 *
 * A throw owns its catch when the catch's chain meets a node no `goto` can
 * name: a gateway of the throw's block, a merge reached on the catch's one-in
 * run without opening its split, or a boundary body's minted end. A chain
 * meeting a step jumps back by name and stays an entry, unless the tail rule
 * links it. Dominators are computed without the catches, since the analysis
 * enters at each one. A catch owned by two throws stays an entry.
 */
function linkedCatches(
  container: FlowContainer,
  elidedTail: string | undefined,
): Map<string, string> {
  const entered = new Set(container.sequenceFlows.map((f) => f.targetRef));
  const byId = new Map(container.flowElements.map((el) => [el.id, el]));
  const catches = new Map<string, string>();
  for (const el of container.flowElements) {
    if (
      el.kind === 'intermediateCatchEvent' &&
      el.eventDefinition.kind === 'link' &&
      !entered.has(el.id) &&
      !catches.has(el.eventDefinition.linkName)
    ) {
      catches.set(el.eventDefinition.linkName, el.id);
    }
  }
  const catchIds = new Set(catches.values());
  if (catchIds.size === 0) return new Map();
  const cfg = analyzeCfg({
    ...container,
    flowElements: container.flowElements.filter((el) => !catchIds.has(el.id)),
  });
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, number>();
  for (const f of container.sequenceFlows) {
    outgoing.set(f.sourceRef, [
      ...(outgoing.get(f.sourceRef) ?? []),
      f.targetRef,
    ]);
    incoming.set(f.targetRef, (incoming.get(f.targetRef) ?? 0) + 1);
  }
  const next = (id: string): string[] => outgoing.get(id) ?? [];
  // A loop's gateways open and close the loop, never a block around it.
  const backEdges = analyzeCfg(container).backEdges();
  const loopGateways = new Set(
    backEdges.flatMap((f) => [f.sourceRef, f.targetRef]),
  );
  // A do-loop's back edge lands on its first body step, so count forward edges
  // only.
  const forwardIn = (id: string): number =>
    (incoming.get(id) ?? 0) -
    backEdges.filter((f) => f.targetRef === id).length;
  const onward = (id: string): string[] => {
    const el = byId.get(id);
    const hop =
      el?.kind === 'intermediateThrowEvent' &&
      el.eventDefinition.kind === 'link'
        ? catches.get(el.eventDefinition.linkName)
        : undefined;
    return hop === undefined ? next(id) : [hop];
  };
  // Starts print before catch entries, so a start reaching the tail claims it.
  const tailFromStarts =
    elidedTail !== undefined &&
    closure(
      container.flowElements
        .filter((el) => el.kind === 'startEvent')
        .map((el) => el.id),
      next,
    ).has(elidedTail);

  const owns = (throwId: string, catchId: string): boolean => {
    const dominators = new Set<string>();
    for (
      let d = cfg.immediateDominator(throwId);
      d !== undefined && byId.has(d);
      d = cfg.immediateDominator(d)
    ) {
      dominators.add(d);
    }
    const outOfDominators = (n: string) =>
      next(n).filter((m) => !dominators.has(m));
    const block = closure(
      [...dominators].flatMap(outOfDominators),
      outOfDominators,
    );

    const walk = (step: (id: string) => string[]) => {
      const chain = new Set<string>();
      // Open-split count, or undefined once off the catch's one-in run.
      const first = next(catchId);
      const queue: [string, number | undefined][] = first.map((n) => [
        n,
        first.length === 1 ? 0 : undefined,
      ]);
      let unnameable = false;
      while (queue.length > 0) {
        const [n, open] = queue.pop()!;
        if (chain.has(n)) continue;
        chain.add(n);
        const node = byId.get(n);
        if (node === undefined) continue;
        const gateway = isGateway(node);
        if (block.has(n) || dominators.has(n)) {
          unnameable ||= gateway;
          continue;
        }
        const merge = gateway && next(n).length === 1;
        unnameable ||=
          (open === 0 && merge) ||
          [...dominators].some(
            (d) =>
              byId.get(d)?.kind === 'boundaryEvent' && isMintedEndId(n, d, []),
          );
        const onRun =
          open !== undefined &&
          (gateway || (forwardIn(n) === 1 && next(n).length === 1));
        const opens = !gateway || loopGateways.has(n) ? 0 : merge ? -1 : 1;
        const depth = onRun ? open + opens : undefined;
        queue.push(
          ...step(n).map((m): [string, number | undefined] => [m, depth]),
        );
      }
      return { chain, unnameable };
    };
    const own = walk(next);
    // Tail rule: with an elided end, a catch chain printed as an entry would
    // push the end off the tail, unless the chain itself is what reaches the
    // end and no start does first.
    const displacesTail =
      elidedTail !== undefined &&
      (!own.chain.has(elidedTail) || tailFromStarts);
    // A chain ending in another throw continues through that throw's catch.
    return own.unnameable || displacesTail || walk(onward).unnameable;
  };

  const owned = container.flowElements.flatMap((el) => {
    if (
      el.kind !== 'intermediateThrowEvent' ||
      el.eventDefinition.kind !== 'link'
    ) {
      return [];
    }
    const catchId = catches.get(el.eventDefinition.linkName);
    return catchId !== undefined && owns(el.id, catchId)
      ? [[el.id, catchId] as const]
      : [];
  });
  return new Map(
    owned.filter(([, c]) => owned.filter(([, o]) => o === c).length === 1),
  );
}

/**
 * Each throw -> catch hop drawn as a flow, which also stops the analysis
 * entering at the catch.
 */
function withLinkHops(
  container: FlowContainer,
  linked: ReadonlyMap<string, string>,
): FlowContainer {
  return {
    ...container,
    sequenceFlows: [
      ...container.sequenceFlows,
      ...[...linked].map(([sourceRef, targetRef]) => ({
        id: `${sourceRef}->${targetRef}`,
        sourceRef,
        targetRef,
      })),
    ],
  };
}

function isBoundary(
  el: FlowElement,
): el is Extract<FlowElement, { kind: 'boundaryEvent' }> {
  return el.kind === 'boundaryEvent';
}

/**
 * 1 for `base`, n for `base_n`. An authored id ranks last: the print drops it,
 * so printed first it would take a minted sibling's id on the next compile.
 */
function boundaryIdRank(id: string, base: string): number {
  if (id === base) return 1;
  const suffix = id.startsWith(`${base}_`) ? id.slice(base.length + 1) : '';
  return /^[2-9]\d*$/.test(suffix) ? Number(suffix) : Infinity;
}

const END_CARRIED_KINDS = new Set<EventDefinition['kind']>(END_TRIGGERS);

function isEndCarried(
  def: EventDefinition,
): def is Extract<EventDefinition, { kind: (typeof END_TRIGGERS)[number] }> {
  return END_CARRIED_KINDS.has(def.kind);
}

/**
 * Whether the id is absent from the print, so no `goto` can name it; shared
 * with `xmlToIr`. For a plain end it means only that the printer may drop it,
 * which position decides. Only the first plain start can go: the compiler
 * re-derives a start only at the body's head.
 */
export function isElidedOnPrint(
  el: FlowElement,
  container: PrintContainer,
  startTriggerSuppressed = false,
): boolean {
  switch (el.kind) {
    case 'startEvent':
      return (
        container.flowElements.find(
          (s) =>
            s.kind === 'startEvent' &&
            isPlainUnnamed(s, container, startTriggerSuppressed),
        )?.id === el.id
      );
    case 'endEvent':
      if (!isSynthesizedTerminalId(el.id, el.kind, container)) return false;
      // A carried definition or a `name` has no other home, so it forces the
      // print.
      if (el.eventDefinition === undefined)
        return el.name === undefined && !carriesPrintableContent(el);
      return !isEndCarried(el.eventDefinition);
    case 'intermediateThrowEvent':
    case 'intermediateCatchEvent':
      return isSynthesizedTerminalId(el.id, el.kind, container);
    case 'boundaryEvent':
      return true;
    case 'subProcess':
      return el.triggeredByEvent === true;
    case 'userTask':
    case 'serviceTask':
    case 'callActivity':
    case 'scriptTask':
    case 'task':
    case 'receiveTask':
      return false;
    case 'exclusiveGateway':
    case 'parallelGateway':
    case 'inclusiveGateway':
    case 'eventBasedGateway':
      return true;
    default: {
      const exhaustive: never = el;
      throw new Error(
        `irToDsl: unhandled FlowElement kind: ${JSON.stringify(exhaustive)}`,
      );
    }
  }
}

/**
 * A start with nothing of its own to print, so nothing is lost by dropping it.
 */
function isPlainUnnamed(
  el: Extract<FlowElement, { kind: 'startEvent' }>,
  container: PrintContainer,
  startTriggerSuppressed: boolean,
): boolean {
  // A trigger forces the print unless the `on` header carries it, along with
  // a timer start's job settings.
  if (el.eventDefinition !== undefined && !startTriggerSuppressed) return false;
  const own =
    startTriggerSuppressed && el.eventDefinition?.kind === 'timer'
      ? splitTimerJobSettings(el).continuation
      : el;
  return (
    isSynthesizedTerminalId(el.id, el.kind, container) &&
    !carriesPrintableContent(own)
  );
}

/**
 * Read only through {@link isElidedOnPrint}, or a jump could name a statement
 * never emitted. Labels are handled by the callers.
 */
function carriesPrintableContent(
  el: Extract<FlowElement, { kind: 'startEvent' | 'endEvent' }>,
): boolean {
  return (
    jobSettingItems(el).length > 0 ||
    startOrEndMembers(el).length > 0 ||
    (el.kind === 'startEvent' && formReferenceSettings(el).length > 0)
  );
}

function startOrEndMembers(
  el: Extract<FlowElement, { kind: 'startEvent' | 'endEvent' }>,
  take: Lines[] = [],
): Lines[] {
  const forms = el.kind === 'startEvent' ? formBlocks(el) : [];
  return [...forms, ...structuredMembers(el, take)];
}

/** `take` holds the take lines of the flow the element starts, after its own listeners. */
function structuredMembers(el: SettingsCarrier, take: Lines[] = []): Lines[] {
  return [...ioParameters(el), ...listenerMembers(el), ...take];
}

/** `keyOf` respells each key for a second carrier sharing the parens. */
function jobSettingItems(
  el: JobSettings,
  keyOf: (key: string) => string = (key) => key,
): string[] {
  const text: Record<EngineKey, string | undefined> = {
    asyncBefore: el.asyncBefore === true ? 'true' : undefined,
    asyncAfter: el.asyncAfter === true ? 'true' : undefined,
    exclusive: el.exclusive === false ? 'false' : undefined,
    jobPriority:
      el.jobPriority === undefined
        ? undefined
        : renderNumericValue(el.jobPriority),
    retryCycle: el.retryCycle === undefined ? undefined : quote(el.retryCycle),
  };
  return ENGINE_KEYS.flatMap((key) =>
    text[key] === undefined ? [] : [setting(keyOf(key), text[key])],
  );
}

/** What a gateway's statement carries: its head-paren items and listener lines. */
interface GatewayParts {
  settings: string[];
  listeners: Lines[];
}

const NO_GATEWAY_PARTS: GatewayParts = { settings: [], listeners: [] };

/**
 * `keyOf` respells the label, the job settings and the listener events for the
 * join, which shares its statement with the split.
 */
function gatewayParts(
  el: Gateway,
  keyOf: (key: string) => string = (key) => key,
): GatewayParts {
  return {
    settings: [
      ...(el.name === undefined
        ? []
        : [setting(keyOf(LABEL_KEY), quoteLiteral(el.name))]),
      ...jobSettingItems(el, keyOf),
    ],
    listeners: (el.executionListeners ?? []).map((listener) =>
      renderListener(keyOf(listener.event), listener.binding),
    ),
  };
}

/**
 * A gateway with settings or listeners must keep a statement of its own, since
 * both change the run; a label alone never does.
 */
function runsCode(el: Gateway): boolean {
  return (
    jobSettingItems(el).length > 0 || (el.executionListeners?.length ?? 0) > 0
  );
}

/** Opens an `if`, `while` or `do` body, behind a member block when it has listeners. */
function gatewayOpen(head: string, parts: GatewayParts): Lines {
  const lines = withMembers(
    head + headSettings(parts.settings),
    parts.listeners,
  );
  lines[lines.length - 1] += ' {';
  return lines;
}

/**
 * A brace right after a listener line parses as that listener's parameter
 * block whenever it can be one, so a bare empty first branch would vanish into
 * it; a written `{}` on the last listener keeps the branch.
 */
function forkListenerLines(
  listeners: readonly Lines[],
  bareEmptyFirst: boolean,
): string[] {
  const lines = listeners.map((listener) => [...listener]);
  const last = lines.at(-1);
  if (bareEmptyFirst && last?.length === 1) last[0] += ' {}';
  return lines.flat();
}

/** Own settings, then the loop's under the `run` spellings and its documentation. */
function engineSettings(el: EngineAttributes & Repeatable): string[] {
  return [
    ...jobSettingItems(el),
    ...(repeats(el.loop)
      ? [
          ...jobSettingItems(el.loop, runSettingKey),
          ...quotedSetting(
            VALUE_DOCUMENTATION_KEYS.count,
            el.loop.cardinalityDocumentation,
          ),
          ...quotedSetting(
            VALUE_DOCUMENTATION_KEYS.each,
            el.loop.elementVariableDocumentation,
          ),
        ]
      : []),
  ];
}

function quotedSetting(key: string, text: string | undefined): string[] {
  return text === undefined ? [] : [setting(key, quoteLiteral(text))];
}

/** Fields hang off the binding, so `structuredMembers` cannot place them. */
function fieldMembers(binding: ServiceTaskBinding | ListenerBinding): Lines[] {
  const fields = carriesFields(binding) ? (binding.fields ?? []) : [];
  return fields.map((field) => {
    const value = field.literal === true ? quoteAsText : quote;
    return [
      `${FIELD_DIRECTION} ${printName(field.name)} = ${value(field.value)}`,
    ];
  });
}

function ioParameters(el: IoMapped): Lines[] {
  return parameterLines(el, INPUT_DIRECTION, OUTPUT_DIRECTION);
}

/** IR order is the engine's evaluation order. */
function parameterLines(
  el: IoMapped,
  inputWord: string,
  outputWord: string,
): Lines[] {
  const members: Lines[] = [];
  for (const param of el.inputParameters ?? []) {
    members.push([
      `${inputWord} ${printName(param.name)} = ${renderIoValue(param.value)}`,
    ]);
  }
  for (const param of el.outputParameters ?? []) {
    members.push([
      `${outputWord} ${printName(param.name)} = ${renderIoValue(param.value)}`,
    ]);
  }
  return members;
}

/**
 * A map key is a plain `STRING` in the grammar, never an expression, so it
 * quotes as a literal.
 */
function renderIoValue(value: IoValue): string {
  switch (value.kind) {
    case 'text':
      return quote(value.text);
    case 'list':
      return `[${value.items.map(renderIoValue).join(', ')}]`;
    case 'map': {
      const entries = value.entries.map(
        (entry) => `${quoteLiteral(entry.key)}: ${renderIoValue(entry.value)}`,
      );
      return entries.length === 0 ? '{}' : `{ ${entries.join(', ')} }`;
    }
    case 'script':
      return renderScript(value);
    default: {
      const exhaustive: never = value;
      throw new Error(
        `irToDsl: unhandled io value kind: ${JSON.stringify(exhaustive)}`,
      );
    }
  }
}

/**
 * The two listener event vocabularies are disjoint, so the event word tells
 * them apart on re-parse.
 */
function listenerMembers(el: SettingsCarrier): Lines[] {
  const members = (el.executionListeners ?? []).map((listener) =>
    renderListener(listener.event, listener.binding),
  );
  for (const listener of el.taskListeners ?? []) {
    members.push(
      renderListener(listener.event, listener.binding, listener.timer),
    );
  }
  return members;
}

function renderListener(
  event: string,
  binding: ListenerBinding,
  timer?: Extract<EventDefinition, { kind: 'timer' }>,
): Lines {
  const clause =
    timer !== undefined
      ? ` ${TIMER_PARTICLE_BY_KIND[timer.timerKind]} ${quote(timer.expression)}`
      : '';
  const head = `on ${event}${clause}`;
  const timerDocumentation = quotedSetting(
    VALUE_DOCUMENTATION_KEYS.timer,
    timer?.expressionDocumentation,
  );
  return binding.kind === 'script'
    ? [
        `${head}${timerDocumentation.length > 0 ? parens(timerDocumentation) : ''} ${renderScript(binding)}`,
      ]
    : withMembers(
        head + parens([renderCodeBinding(binding), ...timerDocumentation]),
        fieldMembers(binding),
      );
}

function renderCodeBinding(binding: CodeBinding): string {
  switch (binding.kind) {
    case 'class':
      return setting('class', quote(binding.className));
    case 'expression':
      return setting('expression', quote(binding.expression));
    case 'delegateExpression':
      return setting('delegate', quote(binding.expression));
    default: {
      const exhaustive: never = binding;
      throw new Error(
        `irToDsl: unhandled code binding kind: ${JSON.stringify(exhaustive)}`,
      );
    }
  }
}

/**
 * The tag is the language exactly as stored, since Operaton may resolve an
 * alias and its full name to different script engines. No newline before the
 * closing fence: the parser would absorb it into the body. A loaded script
 * with no body is an empty fence on one line, and its path is quoted like the
 * other raw slots so `${...}` re-lexes as a template. Only a condition may
 * put one line of code inline after the tag: the engine trims a condition's
 * text, while every other script runs as written and would gain the leading
 * space.
 */
function renderScript(source: ScriptSource, inline = false): string {
  const { format: tag, code, resource } = source;
  const fence = fenceFor(code);
  const fenced =
    code === '' && resource !== undefined
      ? `${fence}${tag}${fence}`
      : inline && !/[\r\n]/.test(code)
        ? `${fence}${tag} ${code}${fence}`
        : `${fence}${tag}\n${code}${fence}`;
  return resource === undefined
    ? fenced
    : `${fenced} ${SCRIPT_RESOURCE_WORD} ${quote(resource)}`;
}

/**
 * An id in its own kind's minted form, which the validator refuses in source.
 * An end also matches the throw prefix, since `throw` lowers to an end event.
 */
export function isSynthesizedTerminalId(
  id: string,
  kind: FlowElement['kind'],
  container: PrintContainer,
): boolean {
  switch (kind) {
    case 'startEvent':
      return isMintedStartId(id, container.id);
    case 'endEvent':
      return (
        isMintedEndId(
          id,
          container.id,
          container.flowElements.filter(isBoundary).map((b) => b.id),
        ) || id.startsWith(THROW_EVENT_PREFIX)
      );
    case 'intermediateThrowEvent':
      return id.startsWith(THROW_EVENT_PREFIX);
    case 'intermediateCatchEvent':
      return id.startsWith(CATCH_EVENT_PREFIX);
    default:
      return false;
  }
}

function renderThrow(
  def: Exclude<EndEventDefinition, { kind: (typeof END_TRIGGERS)[number] }>,
  nameSuffix: string,
  settings: string[],
  members: Lines[],
  names: PrintNames,
): Lines {
  switch (def.kind) {
    case 'error':
    case 'escalation':
    case 'signal':
    case 'message':
    case 'compensation': {
      const trigger = renderTrigger(def, names);
      return bracketed(
        `throw ${trigger.head}${nameSuffix}`,
        [...trigger.items, ...settings],
        members,
      );
    }
    default: {
      const exhaustive: never = def;
      throw new Error(
        `irToDsl: unhandled thrown definition: ${JSON.stringify(exhaustive)}`,
      );
    }
  }
}

/**
 * An elided start's timer-job settings and the take lines of its flow lift
 * into the header, where the compiler puts them back.
 */
function buildOnHeader(
  handler: Extract<FlowElement, { kind: 'subProcess' }>,
  names: PrintNames,
  takeLines: (flow: SequenceFlow | undefined) => Lines[],
): Lines {
  const start = handler.flowElements.find(
    (e): e is Extract<FlowElement, { kind: 'startEvent' }> =>
      e.kind === 'startEvent',
  );
  if (start === undefined || start.eventDefinition === undefined) {
    throw new Error(
      `irToDsl: event subprocess '${handler.id}' has no trigger start event.`,
    );
  }
  const trigger = renderTrigger(start.eventDefinition, names);
  const name = names.handlers.get(handler.id);
  const elided = isElidedOnPrint(start, handler, true);
  const lifted = elided
    ? jobSettingItems(splitTimerJobSettings(start).timer)
    : [];
  const routes = handler.sequenceFlows.filter((f) => f.sourceRef === start.id);
  const take = elided && routes.length === 1 ? takeLines(routes[0]) : [];
  return bodyHeader(
    `on ${trigger.head}${name === undefined ? '' : ` ${printName(name)}`}`,
    [
      ...trigger.items,
      ...engineSettings(handler),
      ...lifted,
      ...alongsideFlag(start.isInterrupting === false),
    ],
    structuredMembers(handler, take),
  );
}

function buildBoundaryHeader(
  boundary: Extract<FlowElement, { kind: 'boundaryEvent' }>,
  names: PrintNames,
  take: Lines[],
): Lines {
  const trigger = renderTrigger(boundary.eventDefinition, names);
  return bodyHeader(
    `on ${printName(names.handlers.get(boundary.attachedToRef) ?? boundary.attachedToRef)}: ${trigger.head}`,
    [
      ...trigger.items,
      ...jobSettingItems(boundary),
      ...alongsideFlag(boundary.cancelActivity === false),
    ],
    structuredMembers(boundary, take),
  );
}

function renderTrigger(
  def: EventDefinition,
  names: PrintNames,
): {
  head: string;
  items: string[];
} {
  switch (def.kind) {
    case 'error':
      return {
        head: 'error',
        items: [
          ...codeItem(names.error, def.errorCode),
          ...eventBindingSettings(def),
        ],
      };
    case 'escalation':
      return {
        head: 'escalation',
        items: [
          ...codeItem(names.escalation, def.escalationCode),
          ...eventBindingSettings(def),
        ],
      };
    case 'compensation':
      return {
        head: 'compensation',
        items:
          def.activityRef === undefined ? [] : [printName(def.activityRef)],
      };
    case 'message':
      return { head: 'message', items: payloadItem(def.messageName) };
    case 'signal':
      return { head: 'signal', items: payloadItem(def.signalName) };
    case 'timer':
      return renderTimerTrigger(def);
    case 'conditional':
      return {
        head: 'condition',
        items: [
          renderConditionValue(def.condition, names),
          ...quotedSetting(
            VALUE_DOCUMENTATION_KEYS.condition,
            def.conditionDocumentation,
          ),
          // Always quoted: an expression-shaped name reads back byte for byte.
          ...quotedSetting(VARIABLE_NAME_KEY, def.variableName),
          ...quotedSetting(VARIABLE_EVENTS_KEY, def.variableEvents),
        ],
      };
    case 'link':
      return { head: 'link', items: payloadItem(def.linkName) };
    case 'cancel':
      return { head: 'cancel', items: [] };
    case 'terminate':
      throw new Error(
        'irToDsl: a terminate definition has no trigger head; it prints on the end statement.',
      );
    default: {
      const exhaustive: never = def;
      throw new Error(
        `irToDsl: unhandled EventDefinition kind: ${JSON.stringify(exhaustive)}`,
      );
    }
  }
}

function payloadItem(code: string | undefined): string[] {
  return code === undefined ? [] : [quote(code)];
}

function codeItem(
  names: ReadonlyMap<string, string>,
  code: string | undefined,
): string[] {
  return code === undefined ? [] : [names.get(code) ?? printName(code)];
}

function renderTimerTrigger(def: Extract<EventDefinition, { kind: 'timer' }>): {
  head: string;
  items: string[];
} {
  const particle = TIMER_PARTICLE_BY_KIND[def.timerKind];
  const time = quote(def.expression);
  return {
    head: 'timer',
    items: [
      def.timerKind === 'duration' ? time : setting(particle, time),
      ...quotedSetting(
        VALUE_DOCUMENTATION_KEYS.timer,
        def.expressionDocumentation,
      ),
    ],
  };
}

function eventBindingSettings(
  def: Extract<EventDefinition, { kind: 'error' | 'escalation' }>,
): string[] {
  const parts: string[] = [];
  if (def.codeVariable !== undefined) {
    parts.push(setting('code', printName(def.codeVariable)));
  }
  if (def.kind === 'error' && def.messageVariable !== undefined) {
    parts.push(setting('message', printName(def.messageVariable)));
  }
  return parts;
}

function alongsideFlag(nonInterrupting: boolean): string[] {
  return nonInterrupting ? ['alongside'] : [];
}

function renderStartEvent(
  el: Extract<FlowElement, { kind: 'startEvent' }>,
  startTriggerSuppressed: boolean,
  names: PrintNames,
  take: Lines[] = [],
): Lines {
  const trigger =
    el.eventDefinition === undefined || startTriggerSuppressed
      ? { head: '', items: [] }
      : renderTrigger(el.eventDefinition, names);
  const head = trigger.head === '' ? '' : ` ${trigger.head}`;
  return bracketed(
    `start ${printName(el.id)}${head}`,
    [
      ...trigger.items,
      ...namedSettings(el),
      ...formReferenceSettings(el),
      ...(el.initiator === undefined
        ? []
        : [setting('initiator', quote(el.initiator))]),
      ...jobSettingItems(el),
    ],
    startOrEndMembers(el, take),
  );
}

function renderUserTask(
  el: Extract<FlowElement, { kind: 'userTask' }>,
  names: PrintNames,
  take: Lines[] = [],
): Lines {
  const settings = namedSettings(el);
  for (const key of USER_TASK_SETTING_KEYS) {
    // One slot prints the whole reference, `binding` and `version` included.
    if (key === 'formKey') settings.push(...formReferenceSettings(el));
    if (!isVerbatimUserTaskKey(key)) continue;
    const value = el[key];
    if (value === undefined) continue;
    settings.push(
      setting(
        key,
        key === 'priority' ? renderNumericValue(value) : quote(value),
      ),
    );
  }
  settings.push(...engineSettings(el));
  return bracketed(
    `user ${printName(el.id)}${repeatClause(el, names)}`,
    settings,
    [
      ...(el.variableDeclarations ?? []).map(renderVariableDeclaration),
      ...formBlocks(el),
      ...structuredMembers(el, take),
    ],
  );
}

/**
 * The engine evaluates the `Expr` settings, so they print as templates; it
 * reads the rest as text, so a leading `${` there stays text.
 */
function renderVariableDeclaration(decl: VariableDeclaration): Lines {
  const settings = VARIABLE_DECLARATION_KEYS.flatMap((key) => {
    const value = decl[key];
    if (value === undefined) return [];
    const evaluated = (
      VARIABLE_DECLARATION_EXPRESSION_KEYS as readonly string[]
    ).includes(key);
    return [setting(key, evaluated ? quote(value) : quoteLiteral(value))];
  });
  return [`var ${printName(decl.name)}: ${decl.type}${headSettings(settings)}`];
}

const USER_TASK_VERBATIM_KEY_SET: ReadonlySet<string> = new Set(
  USER_TASK_VERBATIM_KEYS,
);

function isVerbatimUserTaskKey(
  key: string,
): key is (typeof USER_TASK_VERBATIM_KEYS)[number] {
  return USER_TASK_VERBATIM_KEY_SET.has(key);
}

/** On a user task these take `formKey`'s slot in the vocabulary's print order. */
function formReferenceSettings(el: FormReference): string[] {
  return [
    ...(el.formKey === undefined
      ? []
      : [setting('formKey', quote(el.formKey))]),
    ...(el.formRef === undefined
      ? []
      : [
          setting('formRef', quote(el.formRef.key)),
          ...(el.formRef.binding === undefined
            ? []
            : [versionBindingSetting(el.formRef.binding)]),
          ...(el.formRef.version === undefined
            ? []
            : [setting('version', renderNumericValue(el.formRef.version))]),
        ]),
  ];
}

/** `form { }` for the fields, then `form properties { }`; the engine reads both. */
function formBlocks(el: {
  formFields?: FormField[];
  formProperties?: FormProperty[];
}): Lines[] {
  return [
    ...(el.formFields === undefined
      ? []
      : [renderFormBlock('form', el.formFields.flatMap(renderFormField))]),
    ...(el.formProperties === undefined || el.formProperties.length === 0
      ? []
      : [
          renderFormBlock(
            `form ${FORM_PROPERTIES_WORD}`,
            el.formProperties.flatMap(renderFormProperty),
          ),
        ]),
  ];
}

/** Braces even with no fields: `form` alone does not parse. */
function renderFormBlock(head: string, fieldLines: Lines): Lines {
  return [`${head} {`, ...fieldLines.map((line) => INDENT + line), '}'];
}

function renderFormField(field: FormField): Lines {
  const label =
    field.label !== undefined ? ` ${quoteLiteral(field.label)}` : '';
  const def =
    field.defaultValue !== undefined
      ? ` = ${renderFormDefault(field.defaultValue, field.type)}`
      : '';
  return renderFieldHead(
    `${printName(field.id)}: ${field.type}${label}${def}`,
    fieldSettings(field),
    fieldBlockMembers(field),
  );
}

/** A property's `name` is plain text and its `default` an expression, as on a field. */
function renderFormProperty(property: FormProperty): Lines {
  const type = property.type ?? FORM_PROPERTY_UNTYPED;
  const label =
    property.name !== undefined ? ` ${quoteLiteral(property.name)}` : '';
  const def =
    property.defaultValue !== undefined
      ? ` = ${renderFormDefault(property.defaultValue, type)}`
      : '';
  const settings = [
    ...optionalSetting(DATE_PATTERN_KEY, property.datePattern, quote),
    ...optionalSetting('required', property.required, String),
    ...optionalSetting('readable', property.readable, String),
    ...optionalSetting('writable', property.writable, String),
    ...optionalSetting(FORM_PROPERTY_VARIABLE_KEY, property.variable, (name) =>
      isPlainName(name) ? name : quoteLiteral(name),
    ),
    ...optionalSetting('expression', property.expression, quote),
  ];
  const values = (property.values ?? []).map((value) => [
    renderFormValue(value),
  ]);
  return renderFieldHead(
    `${printName(property.id)}: ${type}${label}${def}`,
    settings,
    values,
  );
}

function optionalSetting<T>(
  key: string,
  value: T | undefined,
  render: (value: T) => string,
): string[] {
  return value === undefined ? [] : [setting(key, render(value))];
}

/** Unlike statement heads, a field puts a space before its parens. */
function renderFieldHead(
  head: string,
  settings: string[],
  members: Lines[],
): Lines {
  return withMembers(
    settings.length === 0 ? head : `${head} ${parens(settings)}`,
    members,
  );
}

/**
 * Bare only for a number or boolean literal that lowers back to the same text.
 * Operaton evaluates a default as an expression, so anything else bare
 * (`maybe`, `1 + 1`, `-3`) would change meaning.
 */
function renderFormDefault(value: string, type: string): string {
  const bare =
    (type === 'number' || type === 'boolean') &&
    FORM_DEFAULT_LITERAL.test(value) &&
    (type !== 'number' || String(Number(value)) === value);
  return bare ? value : quote(value);
}

// Canonical spellings only (`1.50` would lower to `1.5`). The round-trip check
// in `renderFormDefault` catches values `Number` rounds (past 2^53).
const FORM_DEFAULT_LITERAL = /^(0|[1-9]\d*)(\.\d*[1-9])?$|^(true|false)$/;

function fieldSettings(field: FormField): string[] {
  const settings: string[] = [
    ...(field.businessKey === true
      ? [setting(BUSINESS_KEY_FIELD_KEY, 'true')]
      : []),
    ...(field.datePattern === undefined
      ? []
      : [setting(DATE_PATTERN_KEY, quote(field.datePattern))]),
  ];
  for (const constraint of field.constraints ?? []) {
    settings.push(renderFormConstraint(constraint));
  }
  return settings;
}

function renderFormConstraint(constraint: FormFieldConstraint): string {
  switch (constraint.name) {
    case 'required':
    case 'readonly':
      return setting(constraint.name, 'true');
    case 'min':
    case 'max':
    case 'minlength':
    case 'maxlength':
      return setting(
        constraint.name,
        renderNumericValue(constraint.config ?? ''),
      );
    case 'validator':
      return setting('validator', quote(constraint.config ?? ''));
    default: {
      const exhaustive: never = constraint.name;
      throw new Error(
        `irToDsl: unhandled form constraint name: ${JSON.stringify(exhaustive)}`,
      );
    }
  }
}

function fieldBlockMembers(field: FormField): Lines[] {
  const values = (field.values ?? []).map((value) => [renderFormValue(value)]);
  return [...values, ...propertyMembers(field.properties)];
}

function renderFormValue(value: FormFieldValue): string {
  const id = printName(value.id);
  return value.label === undefined ? id : `${id} ${quoteLiteral(value.label)}`;
}

/**
 * `quote`, not `quoteLiteral`: a `${...}` value must re-lex as an expression.
 */
function propertyMembers(properties: ExtensionProperty[] | undefined): Lines[] {
  return (properties ?? []).map((p) => [
    `${PROPERTY_DIRECTION} ${printName(p.key)} = ${p.value === undefined ? 'null' : quote(p.value)}`,
  ]);
}

/** `codeDeclarations` names every mapped code. */
function errorMappingMembers(
  mappings: ErrorMapping[] | undefined,
  names: PrintNames,
): Lines[] {
  return (mappings ?? []).map((m) => [
    `${ERROR_MAPPING_HEAD} ${names.error.get(m.errorCode) ?? printName(m.errorCode)} ${ERROR_MAPPING_WHEN} ${renderErrorMappingCondition(m.condition)}`,
  ]);
}

/**
 * The engine reads an error mapping without an opener as a literal string,
 * which never matches. It prints as a quoted plain string, which the compiler
 * writes back verbatim; every other body prints as in any condition.
 */
function renderErrorMappingCondition(body: string): string {
  return EXPRESSION_ANYWHERE.test(body)
    ? renderRawCondition(body)
    : quoteLiteral(body);
}

function renderReceiveTask(
  el: Extract<FlowElement, { kind: 'receiveTask' }>,
  names: PrintNames,
  take: Lines[] = [],
): Lines {
  const settings = [
    ...namedSettings(el),
    ...(el.messageName === undefined
      ? []
      : [setting('message', quote(el.messageName))]),
    ...engineSettings(el),
  ];
  return bracketed(
    `receive ${printName(el.id)}${repeatClause(el, names)}`,
    settings,
    structuredMembers(el, take),
  );
}

const SERVICE_TASK_LIKE_KEYWORD = {
  service: 'service',
  send: 'send',
  businessRule: 'decide',
} as const;

function renderServiceTask(
  el: Extract<FlowElement, { kind: 'serviceTask' }>,
  names: PrintNames,
  take: Lines[] = [],
): Lines {
  const keyword = SERVICE_TASK_LIKE_KEYWORD[el.element ?? 'service'];
  const binding = el.binding;
  const settings = [
    ...namedSettings(el),
    ...bindingSettings(binding),
    ...resultVariableSetting(el),
    ...engineSettings(el),
  ];
  return bracketed(
    `${keyword} ${printName(el.id)}${repeatClause(el, names)}`,
    settings,
    [
      ...fieldMembers(binding),
      ...propertyMembers(
        binding.kind === 'external' ? binding.properties : undefined,
      ),
      ...errorMappingMembers(
        binding.kind === 'external' ? binding.errorMappings : undefined,
        names,
      ),
      ...(binding.kind === 'connector'
        ? parameterLines(binding, REQUEST_DIRECTION, RESPONSE_DIRECTION)
        : []),
      ...structuredMembers(el, take),
    ],
  );
}

function bindingSettings(binding: ServiceTaskBinding): string[] {
  switch (binding.kind) {
    case 'class':
    case 'expression':
    case 'delegateExpression':
      return [renderCodeBinding(binding)];
    case 'external':
      return [
        setting(EXTERNAL_BINDING_KEY, quote(binding.topic)),
        ...(binding.taskPriority === undefined
          ? []
          : [
              setting(
                TASK_PRIORITY_KEY,
                renderNumericValue(binding.taskPriority),
              ),
            ]),
      ];
    case 'decision':
      return [
        setting('decision', quote(binding.decisionRef)),
        ...callablePinSettings(binding),
        ...(binding.mapDecisionResult === undefined
          ? []
          : [setting('mapDecisionResult', binding.mapDecisionResult)]),
      ];
    case 'builtin':
      return [setting(TYPE_BINDING_KEY, quote(binding.type))];
    case 'connector':
      return [setting(CONNECTOR_BINDING_KEY, quote(binding.connectorId))];
    default: {
      const exhaustive: never = binding;
      throw new Error(
        `irToDsl: unhandled service binding kind: ${JSON.stringify(exhaustive)}`,
      );
    }
  }
}

function throwBindingSettings(el: { binding?: ServiceTaskBinding }): string[] {
  return el.binding === undefined ? [] : bindingSettings(el.binding);
}

/** A thrown signal's `async` and business key, in the call step's spelling. */
function signalPayloadSettings(def: EventDefinition): string[] {
  if (def.kind !== 'signal') return [];
  return [
    ...(def.async === true ? [setting('async', 'true')] : []),
    ...(def.businessKey === undefined
      ? []
      : [setting('businessKey', quote(def.businessKey))]),
  ];
}

/**
 * A throw's block in the order of the steps it borrows from: injected fields
 * ahead of the parameters as on a service step, `in` mappings after them as on
 * a call step.
 */
function throwMembers(
  el: { binding?: ServiceTaskBinding },
  def: EventDefinition,
  members: Lines[],
): Lines[] {
  const mappings = def.kind === 'signal' ? (def.inMappings ?? []) : [];
  return [
    ...(el.binding === undefined ? [] : fieldMembers(el.binding)),
    ...(el.binding?.kind === 'connector'
      ? parameterLines(el.binding, REQUEST_DIRECTION, RESPONSE_DIRECTION)
      : []),
    ...members,
    ...mappings.map((mapping) => [renderCallMapping('in', mapping)]),
  ];
}

function versionBindingSetting(binding: CallableBinding): string {
  switch (binding.kind) {
    case 'latest':
    case 'deployment':
      return setting('binding', binding.kind);
    case 'version':
      return setting('version', renderNumericValue(binding.version));
    case 'versionTag':
      return setting('versionTag', quote(binding.versionTag));
    default: {
      const exhaustive: never = binding;
      throw new Error(
        `irToDsl: unhandled version binding kind: ${JSON.stringify(exhaustive)}`,
      );
    }
  }
}

/** The version pin and the tenant of a called process, case or decision. */
function callablePinSettings(pin: {
  binding?: CallableBinding;
  tenantId?: string;
}): string[] {
  return [
    ...(pin.binding === undefined ? [] : [versionBindingSetting(pin.binding)]),
    ...(pin.tenantId === undefined
      ? []
      : [setting(TENANT_KEY, quote(pin.tenantId))]),
  ];
}

function renderCallActivity(
  el: Extract<FlowElement, { kind: 'callActivity' }>,
  names: PrintNames,
  take: Lines[] = [],
): Lines {
  const [processKey, caseKey] = CALL_TARGET_KEYS;
  const settings: string[] = [
    ...namedSettings(el),
    setting(
      el.calls === 'case' ? caseKey : processKey,
      quote(el.calledElement),
    ),
    ...callablePinSettings(el),
  ];

  if (el.businessKey !== undefined) {
    settings.push(setting('businessKey', quote(el.businessKey)));
  }

  // `quote`, not `quoteLiteral`: the body must re-lex as an expression.
  if (el.mapper !== undefined) {
    settings.push(
      setting(
        CALL_MAPPER_KEY_BY_KIND[el.mapper.kind],
        quote(
          el.mapper.kind === 'class'
            ? el.mapper.className
            : el.mapper.expression,
        ),
      ),
    );
  }

  settings.push(...engineSettings(el));

  const members: Lines[] = [...structuredMembers(el)];
  for (const mapping of el.inMappings ?? []) {
    members.push([renderCallMapping('in', mapping)]);
  }
  for (const mapping of el.outMappings ?? []) {
    members.push([renderCallMapping('out', mapping)]);
  }
  members.push(...take);

  return bracketed(
    `call ${printName(el.id)}${repeatClause(el, names)}`,
    settings,
    members,
  );
}

/**
 * Operaton trims before detecting an expression, so trimming keeps the `${`
 * right after the quote.
 */
/** Leading zeros are quoted, since the script reads a bare `007` as 7. */
function renderNumericValue(value: string): string {
  if (/^(0|[1-9]\d*)$/.test(value)) return value;
  return quote(EXPRESSION_OPEN.test(value) ? value.trim() : value);
}

function resultVariableSetting(el: { resultVariable?: string }): string[] {
  return el.resultVariable !== undefined
    ? [setting('resultVariable', quote(el.resultVariable))]
    : [];
}

function renderCallMapping(
  keyword: 'in' | 'out',
  mapping: CallVariableMapping,
): string {
  const localPrefix = mapping.local === true ? 'local ' : '';
  let body: string;
  switch (mapping.kind) {
    case 'all':
      body = '*';
      break;
    case 'variable':
      body =
        mapping.source === mapping.target
          ? printName(mapping.target)
          : `${printName(mapping.target)} = ${printName(mapping.source)}`;
      break;
    case 'expression':
      body = `${printName(mapping.target)} = ${quote(mapping.sourceExpression)}`;
      break;
    default: {
      const exhaustive: never = mapping;
      throw new Error(
        `irToDsl: unhandled call mapping kind: ${JSON.stringify(exhaustive)}`,
      );
    }
  }
  return `${keyword} ${localPrefix}${body}`;
}

function renderScriptTask(
  el: Extract<FlowElement, { kind: 'scriptTask' }>,
  names: PrintNames,
  take: Lines[] = [],
): Lines {
  const settings = [
    ...namedSettings(el),
    ...resultVariableSetting(el),
    ...engineSettings(el),
  ];
  const lines = bracketed(
    `script ${printName(el.id)}${repeatClause(el, names)}`,
    settings,
    structuredMembers(el, take),
  );
  lines[lines.length - 1] += ` ${renderScript(el)}`;
  return lines;
}

// A label equal to the derived name compiles to the same name, so the
// script leaves it out.
function namedSettings(el: (FlowElement | BpmnProcess) & Named): string[] {
  return [
    ...(el.name === undefined || el.name === derivedName(el)
      ? []
      : [setting('label', quoteLiteral(el.name))]),
    ...quotedSetting(DOCUMENTATION_KEY, el.documentation),
  ];
}

function setting(key: string, value: string): string {
  return `${key}: ${value}`;
}

function bracketed(head: string, settings: string[], members: Lines[]): Lines {
  return withMembers(head + parens(settings), members);
}

function bodyHeader(head: string, settings: string[], members: Lines[]): Lines {
  const lines = withMembers(head + parens(settings), members);
  lines[lines.length - 1] += ' {';
  return lines;
}

function pushBlock(
  lines: string[],
  header: Lines,
  body: readonly string[],
): void {
  lines.push(...header);
  for (const l of body) lines.push(INDENT + l);
  lines.push('}');
}

function withMembers(head: string, members: Lines[]): Lines {
  if (members.length === 0) return [head];
  return [`${head} {`, ...members.flat().map((line) => INDENT + line), '}'];
}

function parens(settings: string[]): string {
  return settings.length === 0 ? '' : `(${settings.join(', ')})`;
}

function headSettings(settings: string[]): string {
  return settings.length === 0 ? '' : ` ${parens(settings)}`;
}

export const BARE_CARDINALITY = /^\d+$/;

/**
 * Names are claimed across both kinds, which share one scope. An undeclared
 * code still gets a declaration, since a use site is a bare name.
 */
function codeDeclarations(process: BpmnProcess): {
  lines: string[];
  names: Pick<PrintNames, 'error' | 'escalation'>;
} {
  const names = {
    error: new Map<string, string>(),
    escalation: new Map<string, string>(),
  };
  const lines: string[] = [];
  const taken = new Set<string>();

  const declare = (
    kind: 'error' | 'escalation',
    decl: { name?: string; code: string; message?: string },
  ): void => {
    const name = claimDeclarationName(decl.code, taken, decl.name);
    names[kind].set(decl.code, printName(name));
    lines.push(
      `${kind} ${printName(name)}` +
        parens([
          ...(decl.code === name
            ? []
            : [setting('code', quoteLiteral(decl.code))]),
          ...(decl.message === undefined
            ? []
            : [setting('message', quoteLiteral(decl.message))]),
        ]),
    );
  };

  for (const decl of process.errorDecls ?? []) declare('error', decl);
  for (const decl of process.escalationDecls ?? []) declare('escalation', decl);

  const { errorCodes, escalationCodes } = eventIdentities(process);
  for (const code of errorCodes) {
    if (!names.error.has(code)) declare('error', { code });
  }
  for (const code of escalationCodes) {
    if (!names.escalation.has(code)) declare('escalation', { code });
  }
  return { lines, names };
}

/**
 * BPMN has no declarations, so every bare variable read gets `var <name>: any`,
 * minus what the validator's `DefaultVariableSymbolProvider` already types.
 * Sorted by name, since restructuring reorders statements.
 */
function variableDecls(process: BpmnProcess): string[] {
  const reads = new Set<string>();
  const typed = new Set<string>();
  let anyRepeats = false;

  // A script's code is not JUEL and declares no variable.
  const read = (body: ConditionValue | undefined, exempt?: string): void => {
    if (typeof body !== 'string') return;
    const result = bareExpression(body);
    if (result === undefined) return;
    for (const name of varRoots(result.expr)) {
      if (name !== exempt) reads.add(name);
    }
  };

  const readMappingSources = (
    mappings: readonly CallVariableMapping[] | undefined,
  ): void => {
    for (const mapping of mappings ?? []) {
      if (mapping.kind === 'variable' && mapping.source !== mapping.target) {
        reads.add(mapping.source);
      }
    }
  };

  const walk = (container: FlowContainer): void => {
    for (const el of container.flowElements) {
      if ('formFields' in el) {
        for (const field of el.formFields ?? []) typed.add(field.id);
      }
      if ('formProperties' in el) {
        for (const property of el.formProperties ?? []) {
          const source = formPropertyVariableSource(
            property.variable !== undefined,
            property.expression !== undefined,
          );
          const declared =
            source === 'variable' ? property.variable : property.id;
          if (source !== undefined && declared !== undefined) {
            typed.add(declared);
          }
        }
      }
      const def = 'eventDefinition' in el ? el.eventDefinition : undefined;
      if (def?.kind === 'error' || def?.kind === 'escalation') {
        if (def.codeVariable !== undefined) typed.add(def.codeVariable);
        if ('messageVariable' in def && def.messageVariable !== undefined) {
          typed.add(def.messageVariable);
        }
      }
      if ('inputParameters' in el || 'outputParameters' in el) {
        for (const param of el.inputParameters ?? []) typed.add(param.name);
        for (const param of el.outputParameters ?? []) typed.add(param.name);
      }
      // A request parameter sets no variable; a response parameter sets one.
      if (el.kind === 'serviceTask' && el.binding.kind === 'connector') {
        for (const param of el.binding.outputParameters ?? []) {
          typed.add(param.name);
        }
      }
      const loop = 'loop' in el ? el.loop : undefined;
      if (repeats(loop)) {
        anyRepeats = true;
        if (loop.elementVariable !== undefined) typed.add(loop.elementVariable);
        read(loop.cardinality);
        if (loop.collection !== undefined && isPlainName(loop.collection)) {
          reads.add(loop.collection);
        }
        read(loop.completionCondition);
      }
      if (def?.kind === 'conditional') read(def.condition);
      if (el.kind === 'serviceTask' && el.binding.kind === 'external') {
        for (const mapping of el.binding.errorMappings ?? []) {
          read(mapping.condition, EXTERNAL_TASK_EL_NAME);
        }
      }
      if (el.kind === 'callActivity') readMappingSources(el.inMappings);
      if (def?.kind === 'signal') readMappingSources(def.inMappings);
      if (el.kind === 'subProcess') walk(el);
    }
    for (const flow of container.sequenceFlows) read(flow.conditionExpression);
  };
  walk(process);

  if (anyRepeats) for (const name of LOOP_VARIABLES) typed.add(name);
  return [...reads]
    .filter((name) => !typed.has(name))
    .sort()
    .map((name) => `${INDENT}var ${printName(name)}: any`);
}

/**
 * The type the validator gives each variable the printed script declares: a
 * form field's, a catch binding's text, a repeat's counters. Anything else is
 * `any`, which a condition may read. A name two sites type differently keeps
 * the type a condition cannot read, since the script's first declaration wins
 * and the print does not track which comes first.
 */
function variableTypes(process: BpmnProcess): Map<string, VarType> {
  const types = new Map<string, VarType>();
  let anyRepeats = false;
  const note = (name: string, type: VarType | undefined): void => {
    if (type === undefined) return;
    const held = types.get(name);
    if (
      held === undefined ||
      (!isNonBooleanType(held) && isNonBooleanType(type))
    ) {
      types.set(name, type);
    }
  };

  const walk = (container: FlowContainer): void => {
    for (const el of container.flowElements) {
      for (const field of 'formFields' in el ? (el.formFields ?? []) : []) {
        note(field.id, formFieldVariableType(field.type));
      }
      for (const property of 'formProperties' in el
        ? (el.formProperties ?? [])
        : []) {
        const source = formPropertyVariableSource(
          property.variable !== undefined,
          property.expression !== undefined,
        );
        const declared =
          source === 'variable' ? property.variable : property.id;
        if (source === undefined || declared === undefined) continue;
        note(
          declared,
          property.type === undefined
            ? FORM_PROPERTY_UNTYPED
            : formFieldVariableType(property.type),
        );
      }
      const def = 'eventDefinition' in el ? el.eventDefinition : undefined;
      if (def?.kind === 'error' || def?.kind === 'escalation') {
        const bound = [
          def.codeVariable,
          'messageVariable' in def ? def.messageVariable : undefined,
        ];
        for (const name of bound) {
          if (name !== undefined) note(name, 'string');
        }
      }
      if (repeats('loop' in el ? el.loop : undefined)) anyRepeats = true;
      if (el.kind === 'subProcess') walk(el);
    }
  };
  walk(process);
  if (anyRepeats) {
    for (const name of LOOP_VARIABLES) {
      if (!types.has(name)) types.set(name, 'number');
    }
  }
  return types;
}

function* varRoots(node: JuelNode): Generator<string> {
  switch (node.kind) {
    case 'varRef':
      yield node.name;
      for (const accessor of node.accessors) {
        if ('index' in accessor) yield* varRoots(accessor.index);
      }
      break;
    case 'unary':
      yield* varRoots(node.operand);
      break;
    case 'binary':
      yield* varRoots(node.left);
      yield* varRoots(node.right);
      break;
    case 'ternary':
      yield* varRoots(node.condition);
      yield* varRoots(node.whenTrue);
      yield* varRoots(node.whenFalse);
      break;
    case 'paren':
      yield* varRoots(node.inner);
      break;
    default:
      break;
  }
}

/**
 * Operaton reads a bare `operaton:collection` as a variable name, only `${...}`
 * as an expression.
 */
function repeatClause(el: Repeatable, names: PrintNames): string {
  const loop = el.loop;
  if (!repeats(loop)) return '';

  const parts: string[] = [];
  if (loop.cardinality !== undefined) {
    parts.push(
      BARE_CARDINALITY.test(loop.cardinality)
        ? loop.cardinality
        : cardinalityValue(loop.cardinality),
    );
  }
  if (loop.collection !== undefined) {
    const element =
      loop.elementVariable === undefined
        ? ''
        : `${printName(loop.elementVariable)} `;
    const collection = isPlainName(loop.collection)
      ? loop.collection
      : quote(loop.collection);
    parts.push(`each ${element}in ${collection}`);
  }
  if (loop.sequential === true) parts.push('sequentially');
  if (loop.completionCondition !== undefined) {
    parts.push(
      `until (${documentedCondition(loop.completionCondition, loop.completionConditionDocumentation, names)})`,
    );
  }
  return ` for ${parts.join(' ')}`;
}

/**
 * Text around a template is one composite expression, evaluated to text the
 * engine reads as an integer. Quoting keeps it verbatim, where wrapping it as a
 * raw body would nest one '${' inside another.
 */
function cardinalityValue(body: string): string {
  return singleTemplateBody(body.trim()) === undefined
    ? quote(body)
    : renderRawCondition(body);
}

/** The text inside a condition head's parentheses. */
function renderCondition(flow: SequenceFlow, names: PrintNames): string {
  return documentedCondition(
    flow.conditionExpression ?? '',
    flow.conditionDocumentation,
    names,
  );
}

function documentedCondition(
  condition: ConditionValue,
  documentation: string | undefined,
  names: PrintNames,
): string {
  return [
    renderConditionValue(condition, names),
    ...quotedSetting(VALUE_DOCUMENTATION_KEYS.condition, documentation),
  ].join(', ');
}

function renderConditionValue(
  condition: ConditionValue,
  names: PrintNames,
): string {
  return typeof condition === 'string'
    ? renderRawCondition(condition, names.types)
    : renderScript(condition, true);
}

/**
 * Prints a single `${...}` or `#{...}` template inside the JUEL subset as DSL,
 * which compiles to `${...}`; the engine evaluates both openers alike. Any
 * other body with an opener prints as written, since re-wrapping a composite
 * would change what is evaluated. Only a body with no opener at all is
 * wrapped. A single template prints trimmed. That is safe only because the
 * engine trims a sequence flow's and a conditional event's condition, and the
 * importer refuses a padded template in the other slots, where the engine
 * evaluates the padding into a string.
 *
 * With `types` (a condition slot), a template the validator would refuse as
 * non-Boolean prints as a raw template too: the text is the same, and a raw
 * template is not type-checked.
 */
function renderRawCondition(
  body: string,
  types?: ReadonlyMap<string, VarType>,
): string {
  const bare = bareExpression(body);
  if (bare !== undefined && !refusedAsCondition(bare.expr, types)) {
    return renderRawFallback(bare);
  }
  if (singleTemplateBody(body.trim()) !== undefined) return quote(body.trim());
  if (EXPRESSION_ANYWHERE.test(body)) return quote(body);
  return renderRawFallback(parseJuel(body));
}

function refusedAsCondition(
  node: JuelNode,
  types: ReadonlyMap<string, VarType> | undefined,
): boolean {
  return (
    types !== undefined &&
    nonBooleanShape(probeOf(node), (name) => types.get(name)) !== undefined
  );
}

const ARITHMETIC_OPERATORS: ReadonlySet<string> = new Set([
  '+',
  '-',
  '*',
  '/',
  '%',
]);

/** The expression as the validator's boolean check reads it. */
function probeOf(node: JuelNode): ConditionProbe {
  switch (node.kind) {
    case 'paren':
      return probeOf(node.inner);
    case 'string':
      return { kind: 'string' };
    case 'null':
      return { kind: 'null' };
    case 'int':
    case 'decimal':
      return { kind: 'number' };
    case 'unary':
      return { kind: node.op === '-' ? 'arithmetic' : 'other' };
    case 'binary':
      return {
        kind: ARITHMETIC_OPERATORS.has(node.op) ? 'arithmetic' : 'other',
      };
    case 'varRef':
      return node.accessors.length === 0
        ? { kind: 'variable', name: node.name }
        : { kind: 'other' };
    case 'ternary':
      return {
        kind: 'ternary',
        whenTrue: probeOf(node.whenTrue),
        whenFalse: probeOf(node.whenFalse),
      };
    case 'bool':
      return { kind: 'other' };
  }
}

/**
 * For a value the engine evaluates: `${`/`#{` must keep re-lexing as a raw
 * template.
 */
function quote(value: string): string {
  return `"${escapeQuoted(value)}"`;
}

/**
 * For text that must round-trip byte for byte. A leading `${`/`#{` gets a
 * backslash so it lexes as a `STRING`; the reader returns `\$`/`\#` unchanged.
 */
function quoteLiteral(value: string): string {
  const escaped = escapeQuoted(value);
  return `"${/^[$#]\{/.test(escaped) ? '\\' + escaped : escaped}"`;
}

/**
 * For text in a slot the engine evaluates, where an opener anywhere starts an
 * expression: every opener gets a backslash, which the reader consumes.
 */
function quoteAsText(value: string): string {
  return `"${escapeQuoted(value).replace(/([$#])\{/g, '\\$1{')}"`;
}
