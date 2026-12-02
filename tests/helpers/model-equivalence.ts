// Whether a recompiled print keeps its source's model, cheapest check first:
// `normalizeIr` equality; that after canonicalizing JUEL and minted ids; and a
// path signature where every step keeps its content and reaches the same next
// steps through the same conditions, defaults and non-trivial gateways.
//
// Loaded outside vitest through Node's type stripping: import only the
// workspace packages and `normalize-ir.ts`, with `.ts` extensions.

import {
  eventIdentities,
  isGateway,
  isSynthesizedTerminalId,
  javaTrim,
  parseJuel,
} from '@bpmn-script/transform';
import type {
  BpmnDocument,
  BpmnProcess,
  FlowContainer,
  FlowElement,
  SequenceFlow,
} from '@bpmn-script/transform';
import {
  NORMALIZATIONS,
  conditionKey,
  hasOnly,
  isPlainFlow,
  normalizeIr,
  type NormalizationName,
} from './normalize-ir.ts';

export { NORMALIZATIONS, conditionKey, normalizeIr, type NormalizationName };

export type ModelComparison = 'same' | 'canonical' | 'restructured' | 'changed';

export interface AppliedNormalization {
  /** One name, or a minimal group needed only together, in `NORMALIZATIONS` order. */
  names: NormalizationName[];
  /** Keys of the differences that appear only with these switched off, sorted. */
  elements: string[];
}

export interface ElementDifference {
  /** Container path from the process, ids joined by '/'. */
  container: string;
  /** Element or flow key, or the process's own id for its own fields. */
  element: string;
  only?: 'a' | 'b';
  /** Differing fields as dotted paths; empty when `only` is set. */
  fields: { path: string; a?: unknown; b?: unknown }[];
}

export interface ModelReport {
  level: ModelComparison;
  normalizations: AppliedNormalization[];
  /** Measured on the fully reduced models: empty iff `level` is `same` or `canonical`. */
  differences: ElementDifference[];
}

export function compareModels(a: BpmnProcess, b: BpmnProcess): ModelReport {
  const bridged = bridge(a, b, new Set());
  const differences = diffModels(reduce(bridged), reduce(b));
  const level: ModelComparison =
    stable(normalizeIr(bridged)) === stable(normalizeIr(b))
      ? 'same'
      : stable(reduce(bridged)) === stable(reduce(b))
        ? 'canonical'
        : stable(modelSignature(bridged)) === stable(modelSignature(b))
          ? 'restructured'
          : 'changed';
  return {
    level,
    normalizations: differences.length === 0 ? needed(a, b) : [],
    differences,
  };
}

const LEVELS: readonly ModelComparison[] = [
  'same',
  'canonical',
  'restructured',
  'changed',
];

// Processes are paired by id. An unpaired process is a difference and makes
// the document `changed`; otherwise the worst pair decides the level.
export function compareDocuments(
  a: BpmnDocument,
  b: BpmnDocument,
): ModelReport {
  const inB = new Map(b.map((p) => [p.id, p]));
  const inA = new Set(a.map((p) => p.id));
  const differences: ElementDifference[] = [];
  const merged = new Map<string, AppliedNormalization>();
  let worst = 0;
  for (const original of a) {
    const rebuild = inB.get(original.id);
    if (rebuild === undefined) {
      differences.push(unpaired(original.id, 'a'));
      worst = LEVELS.length - 1;
      continue;
    }
    const report = compareModels(original, rebuild);
    worst = Math.max(worst, LEVELS.indexOf(report.level));
    differences.push(...report.differences);
    for (const { names, elements } of report.normalizations) {
      const key = names.join();
      merged.set(key, {
        names,
        elements: [
          ...new Set([...(merged.get(key)?.elements ?? []), ...elements]),
        ].sort(),
      });
    }
  }
  for (const { id } of b) {
    if (inA.has(id)) continue;
    differences.push(unpaired(id, 'b'));
    worst = LEVELS.length - 1;
  }
  return {
    level: LEVELS[worst],
    normalizations: differences.length === 0 ? inCompareOrder(merged) : [],
    differences,
  };
}

const unpaired = (id: string, only: 'a' | 'b'): ElementDifference => ({
  container: id,
  element: id,
  only,
  fields: [],
});

// `needed` lists single names in `NORMALIZATIONS` order, then groups by size,
// each in the order its subsets are enumerated.
function inCompareOrder(
  merged: ReadonlyMap<string, AppliedNormalization>,
): AppliedNormalization[] {
  const rank = (e: AppliedNormalization) =>
    e.names.map((n) => NORMALIZATIONS.indexOf(n));
  return [...merged.values()].sort((x, y) => {
    if (x.names.length !== y.names.length)
      return x.names.length - y.names.length;
    const [rx, ry] = [rank(x), rank(y)];
    const at = rx.findIndex((r, i) => r !== ry[i]);
    return at < 0 ? 0 : rx[at] - ry[at];
  });
}

// A bridge adjusts the original (`a`) one way, and switching its normalization
// off takes it away.
function bridge(
  a: BpmnProcess,
  b: BpmnProcess,
  off: ReadonlySet<NormalizationName>,
): BpmnProcess {
  return off.has('dangling-error-reference')
    ? a
    : withDanglingErrorDeclarations(a, b);
}

// One way only: an error code the original uses without declaring it (an
// `errorRef` that resolved to no root) is emitted as a `bpmn:error` of that
// code, so a rebuild declaration of it is expected. The rebuild cannot invent
// a message, so a declaration carrying one is a real change, as is a rebuild
// that loses a declaration the original has.
function withDanglingErrorDeclarations(
  a: BpmnProcess,
  b: BpmnProcess,
): BpmnProcess {
  const declared = new Set((a.errorDecls ?? []).map((d) => d.code));
  const used = eventIdentities(a).errorCodes;
  const added = (b.errorDecls ?? []).filter(
    (d) => d.message === undefined && used.has(d.code) && !declared.has(d.code),
  );
  return added.length === 0
    ? a
    : { ...a, errorDecls: [...(a.errorDecls ?? []), ...added] };
}

// Expressions are canonicalized before ids: a minted coordinate name embeds
// its event definition.
function reduce(
  ir: BpmnProcess,
  off: ReadonlySet<NormalizationName> = new Set(),
): BpmnProcess {
  const scripted = lowercaseScriptFormats(trimDocumentation(ir));
  const expressions = off.has('expression-parse-trees')
    ? scripted
    : canonicalExpressions(scripted);
  const normalized = normalizeIr(
    off.has('synthesized-ids')
      ? expressions
      : canonicalizeCoordinateIds(expressions),
    off,
  );
  return off.has('implicit-end') ? normalized : withoutImplicitEnds(normalized);
}

// A minted none end event, as `canonicalizeCoordinateIds` renames it.
const MINTED_END = /^endEvent:(#\d+)?$/;

// Drops each minted, settings-free none end event whose every incoming flow is
// plain and its source's only outgoing one, the source being no gateway: a
// gateway left with no flow runs its own code, not the one below. Operaton ends a token that finds
// no outgoing flow with the `execution.end(true)` a none end event runs
// (`BpmnActivityBehavior.handleNoTransitions`), and with `asyncAfter` the
// activity end is then the async step, so the job count matches too. Only a
// minted id marks an end as one the compiler wrote for a branch without
// `end`, so this needs `synthesized-ids`. It runs after `normalizeIr`, so
// pass-through gateways are already gone.
function withoutImplicitEnds<T extends FlowContainer>(container: T): T {
  const byId = new Map(container.flowElements.map((el) => [el.id, el]));
  const fanOut = (id: string): number =>
    container.sequenceFlows.filter((f) => f.sourceRef === id).length;
  const ends = new Set(
    container.flowElements
      .filter((el) => el.kind === 'endEvent' && MINTED_END.test(el.id))
      .filter((el) => hasOnly(el, ['kind', 'id']))
      .map((el) => el.id)
      .filter((id) => {
        const incoming = container.sequenceFlows.filter(
          (f) => f.targetRef === id,
        );
        return incoming.every(
          (f) =>
            isPlainFlow(f) &&
            fanOut(f.sourceRef) === 1 &&
            !isGateway(byId.get(f.sourceRef)!),
        );
      }),
  );
  return {
    ...container,
    flowElements: container.flowElements
      .filter((el) => !ends.has(el.id))
      .map((el) => (el.kind === 'subProcess' ? withoutImplicitEnds(el) : el)),
    sequenceFlows: container.sequenceFlows.filter(
      (f) => !ends.has(f.targetRef),
    ),
  };
}

// Only for pairs whose reduced models are equal: on a differing pair, switching
// `synthesized-ids` off re-labels an existing difference's key, which would
// read as a new one. A normalization is needed when switching it off alone
// yields a difference. Two that overlap (each suffices alone) are needed by
// neither, so the smallest jointly needed groups over the names not needed
// singly stand in for them.
function needed(original: BpmnProcess, b: BpmnProcess): AppliedNormalization[] {
  const rebuilds = new Map<string, BpmnProcess>();
  const rebuild = (off: ReadonlySet<NormalizationName>): BpmnProcess => {
    const key = [...off].sort().join();
    if (!rebuilds.has(key)) rebuilds.set(key, reduce(b, off));
    return rebuilds.get(key)!;
  };
  const switchedOff = (names: NormalizationName[]) => {
    const off = new Set(names);
    const added = diffModels(
      reduce(bridge(original, b, off), off),
      rebuild(off),
    );
    const elements = [...new Set(added.map(keyOf))].sort();
    return { added: added.length, entry: { names, elements } };
  };

  const allOff = new Set(NORMALIZATIONS);
  if (stable(reduce(original, allOff)) === stable(rebuild(allOff))) return [];

  const singles = NORMALIZATIONS.map((n) => switchedOff([n])).filter(
    ({ added }) => added > 0,
  );
  const rest = NORMALIZATIONS.filter(
    (n) => !singles.some(({ entry }) => entry.names[0] === n),
  );
  const groups: AppliedNormalization[] = [];
  // Switching every remaining one off at once adds nothing when none of them
  // is needed, alone or in a group.
  if (switchedOff(rest).added > 0) {
    for (let size = 2; size <= rest.length; size++) {
      for (const names of subsets(rest, size)) {
        if (groups.some((g) => g.names.every((n) => names.includes(n))))
          continue;
        const { added, entry } = switchedOff(names);
        if (added > 0) groups.push(entry);
      }
    }
  }
  return [...singles.map(({ entry }) => entry), ...groups];
}

function subsets<T>(xs: readonly T[], size: number): T[][] {
  if (size === 0) return [[]];
  return xs.flatMap((x, i) =>
    subsets(xs.slice(i + 1), size - 1).map((rest) => [x, ...rest]),
  );
}

function keyOf(d: ElementDifference): string {
  return d.container === d.element
    ? d.container
    : `${d.container}/${d.element}`;
}

function diffModels(a: BpmnProcess, b: BpmnProcess): ElementDifference[] {
  const out: ElementDifference[] = [];
  diffContainer(a, b, a.id, a.id, out);
  return out;
}

// A sub-process's own fields and body order are an entry of its parent; its
// body's elements are entries of its own path.
function diffContainer(
  a: FlowContainer,
  b: FlowContainer,
  parent: string,
  element: string,
  out: ElementDifference[],
): void {
  const path = parent === element ? parent : `${parent}/${element}`;
  const { flowElements: _ae, sequenceFlows: _af, ...ownA } = a;
  const { flowElements: _be, sequenceFlows: _bf, ...ownB } = b;
  const elementsA = keyed(a.flowElements, a.sequenceFlows);
  const elementsB = keyed(b.flowElements, b.sequenceFlows);

  // With `element-order` on both sides are sorted, so only an order that
  // normalization left alone can show up here.
  const orderOf = (
    own: Map<string, FlowElement | SequenceFlow>,
    other: Map<string, FlowElement | SequenceFlow>,
    flows: boolean,
  ): string[] =>
    [...own]
      .filter(([k, x]) => other.has(k) && 'sourceRef' in x === flows)
      .map(([k]) => k);
  const fields = fieldDiffs(ownA, ownB);
  for (const [field, flows] of [
    ['flowElements', false],
    ['sequenceFlows', true],
  ] as const) {
    const orderA = orderOf(elementsA, elementsB, flows);
    const orderB = orderOf(elementsB, elementsA, flows);
    if (stable(orderA) !== stable(orderB)) {
      fields.push({ path: field, a: orderA, b: orderB });
    }
  }
  if (fields.length > 0) out.push({ container: parent, element, fields });

  for (const [key, x] of elementsA) {
    const y = elementsB.get(key);
    if (y === undefined) {
      out.push({ container: path, element: key, only: 'a', fields: [] });
    } else if ('flowElements' in x && 'flowElements' in y) {
      diffContainer(x, y, path, key, out);
    } else {
      const fields = fieldDiffs(x, y);
      if (fields.length > 0)
        out.push({ container: path, element: key, fields });
    }
  }
  for (const key of elementsB.keys()) {
    if (!elementsA.has(key)) {
      out.push({ container: path, element: key, only: 'b', fields: [] });
    }
  }
}

// Ids, with an occurrence suffix: re-keyed flows between one pair of nodes
// (a conditioned route and its fallback) share an id.
function keyed(
  elements: FlowElement[],
  flows: SequenceFlow[],
): Map<string, FlowElement | SequenceFlow> {
  const seen = new Map<string, number>();
  return new Map(
    [...elements, ...flows].map((x) => {
      const n = (seen.get(x.id) ?? 0) + 1;
      seen.set(x.id, n);
      return [n === 1 ? x.id : `${x.id} #${n}`, x];
    }),
  );
}

function fieldDiffs(
  a: unknown,
  b: unknown,
  path = '',
  out: ElementDifference['fields'] = [],
): ElementDifference['fields'] {
  if (stable(a) === stable(b)) return out;
  const isRecord = (x: unknown): x is Record<string, unknown> =>
    x !== null && typeof x === 'object' && !Array.isArray(x);
  if (isRecord(a) && isRecord(b)) {
    for (const k of [
      ...new Set([...Object.keys(a), ...Object.keys(b)]),
    ].sort()) {
      fieldDiffs(a[k], b[k], path === '' ? k : `${path}.${k}`, out);
    }
  } else {
    out.push({
      path,
      ...(a === undefined ? {} : { a }),
      ...(b === undefined ? {} : { b }),
    });
  }
  return out;
}

// `toEqual` semantics on a string: sorted keys, `undefined` dropped.
export function stable(x: unknown): string {
  return JSON.stringify(x, (_k, v: unknown) => {
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      const o = v as Record<string, unknown>;
      return Object.fromEntries(
        Object.keys(o)
          .sort()
          .filter((k) => o[k] !== undefined)
          .map((k) => [k, o[k]]),
      );
    }
    return v;
  });
}

const EXPRESSION_KEYS =
  /^(conditionExpression|condition|expression|value|source|collection|cardinality|completionCondition|delegateExpression|code|stringValue)$/;
const EXPRESSION_BODY = /^[$#]\{[\s\S]*\}$/;

const INT_TEXT = /^-?\d+$/;

// A body in the JUEL subset compares by parse tree, whichever opener it has,
// since the engine evaluates `#{` and `${` the same way; a raw body stays
// verbatim. The `$` prefix is part of the form that callers parse.
//
// The engine trims the text of a sequence flow condition and of a conditional
// event condition (UEL and script alike) before it parses it, reads a
// condition that is the constant `true` like no condition at all, and parses a
// loop cardinality without a template as an integer. Other texts, such as
// completion conditions and script task code, are read as written. The engine
// trims by `String.trim`, which `javaTrim` mirrors; JavaScript's `trim()`
// also strips U+00A0 and U+FEFF, which the engine keeps.
function canonicalExpressions<T>(value: T): T {
  if (Array.isArray(value)) return value.map(canonicalExpressions) as T;
  if (value === null || typeof value !== 'object') return value;
  const o = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(o).flatMap((k): [string, unknown][] => {
      const flowCondition = k === 'conditionExpression' && 'sourceRef' in o;
      const trimmed =
        flowCondition || (k === 'condition' && o.kind === 'conditional');
      const v = trimmed ? trimCondition(o[k]) : o[k];
      // A property value and the code of another script language are
      // literals the engine passes on as written.
      const literal =
        (k === 'value' && typeof o.key === 'string') ||
        (k === 'code' && String(o.format).toLowerCase() !== 'juel');
      if (typeof v !== 'string' || !EXPRESSION_KEYS.test(k) || literal) {
        return [[k, canonicalExpressions(v)]];
      }
      const text =
        k === 'cardinality' && isIntCardinality(v) ? `\${${Number(v)}}` : v;
      const body = k === 'completionCondition' ? text : javaTrim(text);
      if (!EXPRESSION_BODY.test(body)) return [[k, text]];
      const parsed = parseJuel(body);
      if (flowCondition && isConstantTrue(parsed)) return [];
      return [
        [k, parsed.kind === 'structured' ? '$' + stable(parsed.expr) : text],
      ];
    }),
  ) as T;
}

function trimCondition(condition: unknown): unknown {
  if (typeof condition === 'string') return javaTrim(condition);
  if (condition !== null && typeof condition === 'object') {
    const script = condition as { code?: unknown };
    if (typeof script.code === 'string') {
      return { ...script, code: javaTrim(script.code) };
    }
  }
  return condition;
}

// `Integer.parseInt` reads the text as it stands, so no surrounding space.
function isIntCardinality(text: string): boolean {
  const n = Number(text);
  return INT_TEXT.test(text) && n >= -(2 ** 31) && n < 2 ** 31;
}

function isConstantTrue(parsed: ReturnType<typeof parseJuel>): boolean {
  let node = parsed.kind === 'structured' ? parsed.expr : undefined;
  while (node?.kind === 'paren') node = node.inner;
  return node?.kind === 'bool' && node.value === 'true';
}

// The engine trims each documentation text, so only its trimmed form is
// content. A whitespace-only text stays present as `""`.
function trimDocumentation<T>(value: T): T {
  if (Array.isArray(value)) return value.map(trimDocumentation) as T;
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [
      k,
      k === 'documentation' && typeof v === 'string'
        ? javaTrim(v)
        : trimDocumentation(v),
    ]),
  ) as T;
}

// The engine looks a script engine up by its lower-cased language
// (`ScriptingEngines.getScriptEngineForLanguage`), so case never matters,
// wherever the script sits.
function lowercaseScriptFormats<T>(value: T): T {
  if (Array.isArray(value)) return value.map(lowercaseScriptFormats) as T;
  if (value === null || typeof value !== 'object') return value;
  const o = value as Record<string, unknown>;
  const scripted =
    (o.kind === 'script' || o.kind === 'scriptTask') &&
    typeof o.format === 'string';
  return Object.fromEntries(
    Object.entries(o).map(([k, v]) => [
      k,
      scripted && k === 'format'
        ? (v as string).toLowerCase()
        : lowercaseScriptFormats(v),
    ]),
  ) as T;
}

// Minted ids (`Catch_p_0_b1`, `Throw_p_2`, `EventSubProcess_p_3`) move whenever
// the printer reorders or hoists a statement, so each is renamed to its content
// (`#n` on a tie). A race branch's catch has no id slot in the script, so it is
// recognised by position whatever its id. Gateways need no rename here:
// `normalizeIr` re-keys every one, and the signature never prints their ids.
function canonicalizeCoordinateIds(container: BpmnProcess): BpmnProcess {
  const rename = new Map<string, string>();
  const used = new Map<string, number>();
  const mint = (id: string, base: string): void => {
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    rename.set(id, n === 1 ? base : `${base}#${n}`);
  };

  // A handler's body is renamed first, so its content key holds no coordinate.
  const elements = container.flowElements.map((el) =>
    el.kind === 'subProcess'
      ? (canonicalizeCoordinateIds(
          el as unknown as BpmnProcess,
        ) as unknown as FlowElement)
      : el,
  );
  const kindOf = new Map(container.flowElements.map((e) => [e.id, e.kind]));
  const raceBranches = new Set(
    container.sequenceFlows
      .filter((f) => kindOf.get(f.sourceRef) === 'eventBasedGateway')
      .map((f) => f.targetRef),
  );
  for (const el of elements) {
    if (el.kind === 'subProcess' && el.triggeredByEvent === true) {
      mint(el.id, `EventSubProcess:${handlerContent(el)}`);
    } else if (
      isSynthesizedTerminalId(el.id, el.kind, container) ||
      (el.kind === 'intermediateCatchEvent' && raceBranches.has(el.id))
    ) {
      const def = 'eventDefinition' in el ? stable(el.eventDefinition) : '';
      mint(el.id, `${el.kind}:${def}`);
    }
  }

  const to = (id: string): string => rename.get(id) ?? id;
  const flowElements = elements.map((el): FlowElement => {
    const renamed = { ...el, id: to(el.id) };
    if ('attachedToRef' in renamed)
      renamed.attachedToRef = to(renamed.attachedToRef);
    return renamed;
  });
  const sequenceFlows = container.sequenceFlows.map((sf) => ({
    ...sf,
    sourceRef: to(sf.sourceRef),
    targetRef: to(sf.targetRef),
  }));
  return { ...container, flowElements, sequenceFlows };
}

// Cannot tie: two handlers with one trigger are a validator error.
function handlerContent(handler: FlowElement & { kind: 'subProcess' }): string {
  const start = handler.flowElements.find((e) => e.kind === 'startEvent');
  return stable({
    ...ownContent(handler),
    start: start === undefined ? undefined : ownContent(start),
  });
}

function ownContent(el: object): Record<string, unknown> {
  const {
    id: _id,
    flowElements: _elements,
    sequenceFlows: _flows,
    defaultFlowId: _default,
    ...rest
  } = el as Record<string, unknown>;
  return rest;
}

// Per container: its content, each non-gateway node, and each gateway-only
// route between two nodes labelled with what it crosses.
export function modelSignature(ir: BpmnProcess): string[] {
  return [
    ...new Set(
      containerSignature(
        canonicalizeCoordinateIds(
          canonicalExpressions(lowercaseScriptFormats(trimDocumentation(ir))),
        ),
      ),
    ),
  ].sort();
}

function containerSignature(container: BpmnProcess): string[] {
  const byId = new Map(container.flowElements.map((e) => [e.id, e]));
  const outgoing = new Map<string, BpmnProcess['sequenceFlows']>();
  for (const f of container.sequenceFlows) {
    outgoing.set(f.sourceRef, [...(outgoing.get(f.sourceRef) ?? []), f]);
  }

  // A settings-free, unnamed exclusive gateway is pure routing that a hoist or
  // a loop printed as a `goto` adds or removes; its flow conditions still label
  // the route. Any other gateway changes how the route runs, or carries a
  // label the route must keep.
  // A join synchronizes its incoming flows, so their number is part of it.
  const gatewayMark = (el: FlowElement): string | undefined => {
    const settings = ownContent(el);
    if (el.kind === 'exclusiveGateway' && Object.keys(settings).length === 1) {
      return undefined;
    }
    const joins = container.sequenceFlows.filter((f) => f.targetRef === el.id);
    return stable({ ...settings, joins: joins.length });
  };

  const nodes = container.flowElements.filter((el) => !isGateway(el));
  const routes: { from: string; route: string; to: string }[] = [];
  for (const el of nodes) {
    // Simple paths only, so gateway-only cycles terminate.
    // ponytail: exponential in the length of a gateway-only chain; fine for
    // the chains the compiler emits, memoize per gateway if that changes.
    const walk = (at: string, labels: string[], onPath: Set<string>): void => {
      const source = byId.get(at);
      // An exclusive gateway tries its non-default flows in document order.
      const ranked =
        source?.kind === 'exclusiveGateway'
          ? (outgoing.get(at) ?? []).filter(
              (f) => f.id !== source.defaultFlowId,
            )
          : [];
      for (const f of outgoing.get(at) ?? []) {
        const route = [...labels];
        const rank = ranked.includes(f) ? `#${ranked.indexOf(f)} ` : '';
        // The engine never evaluates the condition of a default flow.
        if (
          source !== undefined &&
          'defaultFlowId' in source &&
          source.defaultFlowId === f.id
        ) {
          route.push('else');
        } else if (f.conditionExpression !== undefined) {
          route.push(`if ${rank}${conditionKey(f.conditionExpression)}`);
        }
        // Listeners run on this route only, so they label it like a condition.
        if (f.takeListeners !== undefined) {
          route.push(`take ${stable(f.takeListeners)}`);
        }
        const target = byId.get(f.targetRef);
        if (target !== undefined && isGateway(target)) {
          if (onPath.has(target.id)) continue;
          const mark = gatewayMark(target);
          if (mark !== undefined) route.push(mark);
          walk(target.id, route, new Set([...onPath, target.id]));
        } else {
          routes.push({
            from: el.id,
            route: route.join('; '),
            to: f.targetRef,
          });
        }
      }
    };
    walk(el.id, [], new Set());
  }

  const key = nodeKeys(byId, nodes, routes);
  const lines = [`container ${stable(ownContent(container))}`];
  for (const el of nodes) {
    lines.push(`node ${key(el.id)}`);
    if (el.kind === 'subProcess') {
      for (const line of containerSignature(el as unknown as BpmnProcess)) {
        lines.push(`${key(el.id)} / ${line}`);
      }
    }
  }
  for (const r of routes) {
    lines.push(`${key(r.from)} -> [${r.route}] -> ${key(r.to)}`);
  }
  return lines;
}

// A node is named by id and content with the positional `#n` dropped; nodes
// that then tie (identical unnamed events) are told apart by colour refinement
// over their routes, or swapped gotos between them would go unnoticed.
function nodeKeys(
  byId: Map<string, FlowElement>,
  nodes: FlowElement[],
  routes: { from: string; route: string; to: string }[],
): (id: string) => string {
  const base = (id: string): string => {
    const el = byId.get(id);
    return `${id.replace(/#\d+$/, '')} ${el === undefined ? '?' : stable(ownContent(el))}`;
  };
  const colour = (id: string): string => shape.get(id) ?? base(id);
  let shape = new Map(nodes.map((el) => [el.id, base(el.id)]));
  for (let classes = 0; ;) {
    const next = new Map(
      nodes.map((el) => [
        el.id,
        stable([
          colour(el.id),
          routes
            .filter((r) => r.from === el.id)
            .map((r) => `-> [${r.route}] ${colour(r.to)}`)
            .sort(),
          routes
            .filter((r) => r.to === el.id)
            .map((r) => `<- [${r.route}] ${colour(r.from)}`)
            .sort(),
        ]),
      ]),
    );
    // Ranks keep shapes short and independent of element order.
    const ranked = [...new Set(next.values())].sort();
    shape = new Map(
      [...next].map(([id, s]) => [id, String(ranked.indexOf(s))]),
    );
    if (ranked.length === classes) break;
    classes = ranked.length;
  }

  const byBase = new Map<string, string[]>();
  for (const el of nodes) {
    const b = base(el.id);
    byBase.set(b, [...(byBase.get(b) ?? []), shape.get(el.id)!]);
  }
  return (id: string): string => {
    const b = base(id);
    const shapes = [...new Set(byBase.get(b) ?? [])].sort(
      (x, y) => Number(x) - Number(y),
    );
    return shapes.length > 1
      ? `${b} #${shapes.indexOf(shape.get(id)!) + 1}`
      : b;
  };
}
