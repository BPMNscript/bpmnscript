// Loaded outside vitest through Node's type stripping: import only the
// workspace packages.

import {
  bareExpression,
  renderRawFallback,
  type ConditionValue,
  type JuelNode,
  type SequenceFlow,
} from '@bpmn-script/transform';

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

/**
 * Whether no two of the conditions can hold at once, so an exclusive chain
 * over them takes the route a step leaving through all of them takes. Only
 * what can be proved counts: a condition outside the bare UEL subset (a
 * script, a method call, text around the template) is never disjoint.
 */
export function conditionsAreDisjoint(
  conditions: readonly ConditionValue[],
): boolean {
  const nodes = conditions.map(parsed);
  return nodes.every((a, i) =>
    nodes.every(
      (b, j) =>
        j <= i || (a !== undefined && b !== undefined && disjoint(a, b)),
    ),
  );
}

function parsed(condition: ConditionValue): JuelNode | undefined {
  return typeof condition === 'string'
    ? strip(bareExpression(condition)?.expr)
    : undefined;
}

function strip(node: JuelNode | undefined): JuelNode | undefined {
  let at = node;
  while (at?.kind === 'paren') at = at.inner;
  return at;
}

function same(a: JuelNode, b: JuelNode): boolean {
  const text = (n: JuelNode) =>
    renderRawFallback({ kind: 'structured', expr: n });
  return text(a) === text(b);
}

const NEGATED: Record<string, string> = {
  '==': '!=',
  '!=': '==',
  '<': '>=',
  '>=': '<',
  '>': '<=',
  '<=': '>',
};

/** The node that holds exactly when `node` does not, where its shape names one. */
function negation(node: JuelNode): JuelNode | undefined {
  if (node.kind === 'unary' && node.op === '!') return strip(node.operand);
  if (node.kind === 'binary' && node.op in NEGATED) {
    return { ...node, op: NEGATED[node.op] as typeof node.op };
  }
  return undefined;
}

function disjoint(a: JuelNode, b: JuelNode): boolean {
  if (isFalse(a) || isFalse(b)) return true;
  const notA = negation(a);
  const notB = negation(b);
  if ((notA && same(notA, b)) || (notB && same(notB, a))) return true;
  if (a.kind === 'binary' && a.op === '&&') {
    if (disjoint(strip(a.left)!, b) || disjoint(strip(a.right)!, b)) {
      return true;
    }
  }
  if (b.kind === 'binary' && b.op === '&&') {
    if (disjoint(a, strip(b.left)!) || disjoint(a, strip(b.right)!)) {
      return true;
    }
  }
  if (a.kind === 'binary' && a.op === '||') {
    return disjoint(strip(a.left)!, b) && disjoint(strip(a.right)!, b);
  }
  if (b.kind === 'binary' && b.op === '||') {
    return disjoint(a, strip(b.left)!) && disjoint(a, strip(b.right)!);
  }
  return differentLiterals(a, b) || disjointRanges(a, b);
}

function isFalse(node: JuelNode): boolean {
  return node.kind === 'bool' && node.value === 'false';
}

interface Comparison {
  subject: string;
  op: '==' | '<' | '<=' | '>' | '>=';
  literal: JuelNode;
}

const FLIPPED: Record<Comparison['op'], Comparison['op']> = {
  '<': '>',
  '<=': '>=',
  '>': '<',
  '>=': '<=',
  '==': '==',
};

/** `x op literal`, with the literal on either side, or undefined. */
function comparison(node: JuelNode): Comparison | undefined {
  if (node.kind !== 'binary' || !(node.op in FLIPPED)) return undefined;
  const op = node.op as Comparison['op'];
  const [left, right] = [strip(node.left)!, strip(node.right)!];
  if (left.kind === 'varRef' && isLiteral(right)) {
    return { subject: key(left), op, literal: right };
  }
  if (right.kind === 'varRef' && isLiteral(left)) {
    return { subject: key(right), op: FLIPPED[op], literal: left };
  }
  return undefined;
}

function key(node: JuelNode): string {
  return renderRawFallback({ kind: 'structured', expr: node });
}

function isLiteral(node: JuelNode): boolean {
  return (
    node.kind === 'int' ||
    node.kind === 'decimal' ||
    node.kind === 'string' ||
    node.kind === 'bool' ||
    numeric(node) !== undefined
  );
}

/** The value of an integer or decimal literal, a negated one included. */
function numeric(node: JuelNode): number | undefined {
  if (node.kind === 'int' || node.kind === 'decimal') {
    const value = Number(node.value);
    return Number.isFinite(value) ? value : undefined;
  }
  if (node.kind === 'unary' && node.op === '-') {
    const inner = strip(node.operand)!;
    const value =
      inner.kind === 'int' || inner.kind === 'decimal'
        ? numeric(inner)
        : undefined;
    return value === undefined ? undefined : -value;
  }
  return undefined;
}

/**
 * Past 2^53 a Double coercion can fold two distinct Long literals into one
 * value, so only integers a Double holds exactly are compared.
 */
function exact(value: number): boolean {
  return Math.abs(value) <= Number.MAX_SAFE_INTEGER;
}

/**
 * JUEL's `==` coerces a string literal to the subject's type
 * (`BooleanOperations.eq`), and `Boolean.valueOf` turns every string but a
 * casing of `true` into false, so with a Boolean `x` equal to false both
 * `x == 'yes'` and `x == 'no'` hold. Two string literals are apart only when
 * exactly one is a casing of `true`: they then differ as strings and as
 * Booleans, and a number or enum coercion of `true` throws instead of holding.
 */
function stringsApart(a: string, b: string): boolean {
  const isTrue = (s: string) => s.toLowerCase() === 'true';
  return isTrue(a) !== isTrue(b);
}

/** `x == a` and `x == b` for one subject and different literals of one type. */
function differentLiterals(a: JuelNode, b: JuelNode): boolean {
  const [ca, cb] = [comparison(a), comparison(b)];
  if (ca?.op !== '==' || cb?.op !== '==' || ca.subject !== cb.subject) {
    return false;
  }
  const [x, y] = [ca.literal, cb.literal];
  if (x.kind === 'string' && y.kind === 'string') {
    return stringsApart(x.value, y.value);
  }
  if (x.kind === 'bool' && y.kind === 'bool') return x.value !== y.value;
  const [nx, ny] = [numeric(x), numeric(y)];
  return (
    nx !== undefined && ny !== undefined && exact(nx) && exact(ny) && nx !== ny
  );
}

interface Range {
  lo: number;
  loOpen: boolean;
  hi: number;
  hiOpen: boolean;
}

function range({ op, literal }: Comparison): Range | undefined {
  const value = numeric(literal);
  if (value === undefined || !exact(value)) return undefined;
  const all = { lo: -Infinity, loOpen: true, hi: Infinity, hiOpen: true };
  switch (op) {
    case '==':
      return { lo: value, loOpen: false, hi: value, hiOpen: false };
    case '<':
      return { ...all, hi: value };
    case '<=':
      return { ...all, hi: value, hiOpen: false };
    case '>':
      return { ...all, lo: value };
    case '>=':
      return { ...all, lo: value, loOpen: false };
  }
}

/** Two numeric comparisons of one subject whose ranges share no value. */
function disjointRanges(a: JuelNode, b: JuelNode): boolean {
  const [ca, cb] = [comparison(a), comparison(b)];
  if (ca === undefined || cb === undefined || ca.subject !== cb.subject) {
    return false;
  }
  const [ra, rb] = [range(ca), range(cb)];
  if (ra === undefined || rb === undefined) return false;
  const lo = Math.max(ra.lo, rb.lo);
  const hi = Math.min(ra.hi, rb.hi);
  if (lo > hi) return true;
  if (lo < hi) return false;
  const open = (r: Range, side: 'lo' | 'hi') =>
    r[side] === lo && (side === 'lo' ? r.loOpen : r.hiOpen);
  return open(ra, 'lo') || open(rb, 'lo') || open(ra, 'hi') || open(rb, 'hi');
}
