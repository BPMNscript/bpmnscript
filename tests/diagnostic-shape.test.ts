// Every diagnostic keeps the shape CONTRIBUTING.md "Diagnostic messages"
// sets: a headline of at most 100 characters that starts in lowercase and ends
// without a period, then at most one note and one help line of at most 120 and
// nothing else, plain wording, and no engine method name. Checked statically
// over every message the sources spell, with each value the scan cannot read
// as long as a generated id, at run time over what a corpus of documents and
// scripts draws, and over the messages that fill in a list or a value, built
// with the longest one a real input gives.

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { Diagnostic } from 'vscode-languageserver-types';

import * as language from '@bpmn-script/language';
import * as transform from '@bpmn-script/transform';
import { irToDsl, xmlToIr } from '@bpmn-script/transform';

import { bpmnDoc } from './helpers/bpmn-doc.js';
import { validate } from './helpers/pipeline.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// `ServiceTask.execute`, `BpmnParse.parseTimer`; a file name such as
// `BPMN20.xsd` is not one.
const ENGINE_NAME = /\b[A-Z][A-Za-z0-9]*\.(?!xsd\b)[a-z][A-Za-z0-9]*\b/;
const HEADLINE_LIMIT = 100;
const LINE_LIMIT = 120;
const WORDING: [fault: string, pattern: RegExp][] = [
  ['a semicolon', /;/],
  ["'would'", /\bwould\b/i],
  ["'the following'", /\bthe following\b/i],
  ["'the engine' for Operaton", /\bthe engine\b/i],
];

// What an interpolation the scan cannot evaluate fills in: an id as long as
// the ones a modeler generates.
const HOLE = 'Activity_1a2b3c4';

// Operaton's own error text, quoted as `Operaton refuses to deploy it ("...")`
// at the end of a line, keeps the engine's wording and length.
const withoutOperatonQuote = (line: string): string =>
  line.replace(/(Operaton refuses to deploy it) \("[^"]*"\)$/, '$1');

const isDetail = (line: string): boolean => /^(note|help): /.test(line);

/** What breaks the shape, `undefined` when nothing does. */
function shapeFault(message: string): string | undefined {
  const lines = message.split('\n').map((l) => withoutOperatonQuote(l.trim()));
  const [headline, ...rest] = lines;
  const notes = lines.filter((l) => l.startsWith('note: '));
  const helps = lines.filter((l) => l.startsWith('help: '));
  if (notes.length > 1) return 'more than one note';
  if (helps.length > 1) return 'more than one help';
  if (rest.some((l) => !isDetail(l))) return 'a line that is no note or help';
  const named = ENGINE_NAME.exec(message);
  if (named !== null) return `engine name ${named[0]}`;
  const text = lines.join('\n');
  const wording = WORDING.find(([, pattern]) => pattern.test(text));
  if (wording !== undefined) return wording[0];
  if (!isDetail(headline)) {
    if (headline.length > HEADLINE_LIMIT) {
      return `headline of ${headline.length} characters`;
    }
    if (!/^[a-z'"<]/.test(headline) && !headline.startsWith(HOLE)) {
      return 'a headline that starts in uppercase';
    }
    // A headline cut to length ends in '...'.
    if (/(?<!\.)\.$/.test(headline)) return 'a headline with a final period';
  }
  const long = [...notes, ...helps].find((l) => l.length > LINE_LIMIT);
  return long === undefined ? undefined : `line of ${long.length} characters`;
}

function filesUnder(dir: string, extension: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return name === 'node_modules' || name === 'out' || name === 'generated'
        ? []
        : filesUnder(path, extension);
    }
    return name.endsWith(extension) ? [path] : [];
  });
}

const LANGUAGE: Record<string, unknown> = language;

const PARSED = new Map<string, ts.SourceFile>();

const parsed = (file: string): ts.SourceFile => {
  let source = PARSED.get(file);
  if (source === undefined) {
    source = ts.createSourceFile(
      file,
      readFileSync(file, 'utf-8'),
      ts.ScriptTarget.Latest,
      true,
    );
    PARSED.set(file, source);
  }
  return source;
};

function topLevelInitializer(
  source: ts.SourceFile,
  name: string,
  exportedOnly: boolean,
): ts.Expression | undefined {
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    const isExported = (statement.modifiers ?? []).some(
      (m) => m.kind === ts.SyntaxKind.ExportKeyword,
    );
    if (exportedOnly && !isExported) continue;
    for (const decl of statement.declarationList.declarations) {
      if (ts.isIdentifier(decl.name) && decl.name.text === name) {
        return decl.initializer;
      }
    }
  }
  return undefined;
}

/** A `const` an enclosing block declares before its use. */
function blockInitializer(name: ts.Identifier): ts.Expression | undefined {
  for (let at: ts.Node = name; at.parent !== undefined; at = at.parent) {
    if (!ts.isBlock(at)) continue;
    for (const statement of at.statements) {
      if (
        !ts.isVariableStatement(statement) ||
        statement.getStart() > name.getStart() ||
        !statement.declarationList.getText().startsWith('const ')
      ) {
        continue;
      }
      const decl = statement.declarationList.declarations.find(
        (d) => ts.isIdentifier(d.name) && d.name.text === name.text,
      );
      if (decl !== undefined) return decl.initializer;
    }
  }
  return undefined;
}

/**
 * A constant's initializer: a `const` of an enclosing block, one declared at
 * top level in the file that uses it, or one another source file exports.
 */
function constantInitializer(name: ts.Identifier): ts.Expression | undefined {
  const here = name.getSourceFile();
  return (
    blockInitializer(name) ??
    topLevelInitializer(here, name.text, false) ??
    SOURCES.filter((file) => file !== here.fileName)
      .map((file) => topLevelInitializer(parsed(file), name.text, true))
      .find((init) => init !== undefined)
  );
}

/** A constant's string value, where {@link constantInitializer} finds it. */
function localConstant(name: ts.Identifier): string | undefined {
  const init = constantInitializer(name);
  return init === undefined ? undefined : folded(init);
}

const unwrapped = (node: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(node) || ts.isAsExpression(node)
    ? unwrapped(node.expression)
    : node;

/**
 * The lines an argument list passes, with each spread expanded: an array
 * literal or an array constant to its elements, and a choice between two
 * arrays to the elements of both, so a note on either branch counts. A spread
 * the scan cannot read, such as a call, adds nothing.
 */
function expandedArgs(args: readonly ts.Expression[]): ts.Expression[] {
  const elementsOf = (node: ts.Expression): ts.Expression[] => {
    const inner = unwrapped(node);
    if (ts.isArrayLiteralExpression(inner)) return expandedArgs(inner.elements);
    if (ts.isConditionalExpression(inner)) {
      return [...elementsOf(inner.whenTrue), ...elementsOf(inner.whenFalse)];
    }
    if (ts.isIdentifier(inner)) {
      const init = constantInitializer(inner);
      return init === undefined ? [] : elementsOf(init);
    }
    return [];
  };
  return args.flatMap((arg) =>
    ts.isSpreadElement(arg) ? elementsOf(arg.expression) : [arg],
  );
}

const exported = (node: ts.Expression): unknown =>
  ts.isIdentifier(node)
    ? (LANGUAGE[node.text] ?? localConstant(node))
    : ts.isStringLiteral(node)
      ? node.text
      : undefined;

/** An expression as text: folded, a known constant, or {@link HOLE}. */
const textOf = (node: ts.Expression): string => {
  const value = folded(node) ?? exported(node);
  return typeof value === 'string' ? value : HOLE;
};

/** A type alias the file declares at top level, followed to its type. */
function aliased(type: ts.TypeNode | undefined): ts.TypeNode | undefined {
  if (type === undefined || !ts.isTypeReferenceNode(type)) return type;
  const alias = type
    .getSourceFile()
    .statements.find(
      (s): s is ts.TypeAliasDeclaration =>
        ts.isTypeAliasDeclaration(s) && s.name.text === type.typeName.getText(),
    );
  return alias === undefined ? type : alias.type;
}

/** The texts a parameter typed as a union of string literals can take. */
function literalUnionOf(name: ts.Identifier): string[] {
  for (let at: ts.Node = name; at.parent !== undefined; at = at.parent) {
    if (!ts.isFunctionLike(at)) continue;
    const param = at.parameters.find(
      (p) => ts.isIdentifier(p.name) && p.name.text === name.text,
    );
    if (param === undefined) continue;
    const type = aliased(param.type);
    const members =
      type === undefined ? [] : ts.isUnionTypeNode(type) ? type.types : [type];
    const texts = members.flatMap((m) =>
      ts.isLiteralTypeNode(m) && ts.isStringLiteral(m.literal)
        ? [m.literal.text]
        : [],
    );
    return texts.length === members.length ? texts : [];
  }
  return [];
}

/**
 * An interpolation's text when it is a string, a parameter typed as string
 * literals or a choice between two texts (the longest), a count, or a word list over constants the language package
 * exports, which fill to their longest real text.
 */
function interpolated(node: ts.Expression): string {
  const value = exported(node);
  if (typeof value === 'string') return value;
  const literals = ts.isIdentifier(node) ? literalUnionOf(node) : [];
  if (literals.length > 0) {
    return literals.reduce((a, b) => (b.length > a.length ? b : a));
  }
  if (ts.isPropertyAccessExpression(node) && node.name.text === 'length') {
    return '12';
  }
  // A value cut to a fixed width fills that width.
  if (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'clip' &&
    node.arguments.length === 2 &&
    ts.isNumericLiteral(node.arguments[1])
  ) {
    return 'x'.repeat(Number(node.arguments[1].text));
  }
  if (ts.isConditionalExpression(node)) {
    const [yes, no] = [folded(node.whenTrue), folded(node.whenFalse)];
    if (yes !== undefined && no !== undefined) {
      return yes.length >= no.length ? yes : no;
    }
  }
  if (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    /^format(Plain)?WordList$/.test(node.expression.text)
  ) {
    const args = node.arguments.map(exported);
    if (args.every((arg) => arg !== undefined)) {
      return (LANGUAGE[node.expression.text] as (...a: unknown[]) => string)(
        ...args,
      );
    }
  }
  return HOLE;
}

/** A string expression as text, each other interpolation as {@link HOLE}. */
function folded(node: ts.Node): string | undefined {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isTemplateExpression(node)) {
    return (
      node.head.text +
      node.templateSpans
        .map((span) => interpolated(span.expression) + span.literal.text)
        .join('')
    );
  }
  if (ts.isParenthesizedExpression(node)) return folded(node.expression);
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    return textOf(node.left) + textOf(node.right);
  }
  return undefined;
}

type Refusal = new (...args: unknown[]) => Error;

const REFUSALS = new Map(
  Object.entries(transform as Record<string, unknown>).flatMap(
    ([name, value]): [string, Refusal][] =>
      typeof value === 'function' &&
      value.prototype instanceof transform.UnsupportedConstructError
        ? [[name, value as Refusal]]
        : [],
  ),
);

/**
 * A refusal's message, built by its real constructor so the fixed headline
 * text counts: each argument folded, an array argument as its folded lines.
 * An argument the scan cannot read fills in as {@link HOLE}.
 */
function refusalAt(node: ts.Node): string | undefined {
  if (!ts.isNewExpression(node)) return undefined;
  const refusal = REFUSALS.get(node.expression.getText());
  if (refusal === undefined) return undefined;
  const args = expandedArgs(node.arguments ?? []).map((arg) =>
    ts.isArrayLiteralExpression(arg)
      ? arg.elements.map((e) => folded(e) ?? interpolated(e))
      : (folded(arg) ?? interpolated(arg)),
  );
  try {
    return new refusal(...args).message;
  } catch {
    // An argument that picks lines, such as an event position, is not text.
    return undefined;
  }
}

// The longest fixed text a refusal wrapper puts before its detail.
const WRAPPER_PREFIX = new transform.UnsupportedServiceTaskFormError(
  HOLE,
  '',
  'Business rule task',
).message;

const WRAPPER_NAMES = new Set(['refusal', 'refuse', 'refused']);

const isRefusalTyped = (type: ts.TypeNode | undefined): boolean =>
  type !== undefined &&
  ts.isTypeReferenceNode(type) &&
  type.typeName.getText() === 'Refusal';

/**
 * Whether `name` is a refusal wrapper: a value declared as a `Refusal`, or a
 * parameter named like one.
 */
function isWrapper(name: ts.Identifier): boolean {
  for (let at: ts.Node = name; at.parent !== undefined; at = at.parent) {
    const params = ts.isFunctionLike(at) ? at.parameters : [];
    const param = params.find(
      (p) => ts.isIdentifier(p.name) && p.name.text === name.text,
    );
    if (param !== undefined) {
      return isRefusalTyped(param.type) || WRAPPER_NAMES.has(name.text);
    }
    const local = ts.isBlock(at)
      ? at.statements
          .filter(ts.isVariableStatement)
          .flatMap((s) => [...s.declarationList.declarations])
          .find((d) => ts.isIdentifier(d.name) && d.name.text === name.text)
      : undefined;
    if (local !== undefined) return isRefusalTyped(local.type);
  }
  return false;
}

/** Whether a function declares that it returns a refusal's lines as a tuple. */
const returnsLines = (fn: ts.SignatureDeclaration): boolean => {
  const type = fn.type;
  const members =
    type === undefined ? [] : ts.isUnionTypeNode(type) ? type.types : [type];
  return members.some((member) => {
    if (!ts.isTupleTypeNode(member)) return false;
    const first = member.elements[0];
    const head =
      first !== undefined && ts.isNamedTupleMember(first) ? first.type : first;
    return head?.kind === ts.SyntaxKind.StringKeyword;
  });
};

/**
 * The message a refusal wrapper builds, or a refusal's lines a function
 * returns for one, with the longest wrapper headline before the detail.
 */
function wrappedRefusalAt(node: ts.Node): string | undefined {
  let lines: ts.Expression[] | undefined;
  if (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    isWrapper(node.expression)
  ) {
    lines = expandedArgs(node.arguments);
  } else if (
    ts.isArrayLiteralExpression(node) &&
    ts.isReturnStatement(node.parent)
  ) {
    const fn = ts.findAncestor(node.parent, ts.isFunctionLike);
    if (fn !== undefined && returnsLines(fn)) {
      lines = expandedArgs(node.elements);
    }
  }
  if (lines === undefined || lines.length === 0) return undefined;
  const [detail, ...notes] = lines.map(textOf);
  return [WRAPPER_PREFIX + detail, ...notes].join('\n');
}

// A note a helper builds fills in as a line of its own, and the helper spells
// it at its own site, where the scan reads it. A CLI line opens with the file
// and the severity, which stand before the headline as a compiler's location
// does.
const asDrawn = (message: string): string =>
  message
    .replace(new RegExp(`^${HOLE}: (error|warning): `), '')
    .split('\n')
    .filter((line, i) => i === 0 || line !== HOLE)
    .join('\n');

const isConcatenated = (node: ts.Node): boolean =>
  ts.isBinaryExpression(node.parent) &&
  node.parent.operatorToken.kind === ts.SyntaxKind.PlusToken;

/** A string expression standing alone, such as a constant's value; a call or an array literal reads its parts itself. */
const isWholeString = (node: ts.Node): boolean =>
  (ts.isBinaryExpression(node) ||
    ts.isTemplateExpression(node) ||
    ts.isStringLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node)) &&
  !isConcatenated(node) &&
  !ts.isCallExpression(node.parent) &&
  !ts.isNewExpression(node.parent) &&
  !ts.isArrayLiteralExpression(node.parent);

const calleeName = (node: ts.CallExpression | ts.NewExpression): string =>
  node.expression.getText().replace(/^.*\./, '');

/**
 * A message handed whole to what reports it: the text `accept` draws, the
 * last argument of `warn`, the first of an error's constructor.
 */
function lineMessage(node: ts.Node): string | undefined {
  if (!ts.isCallExpression(node) && !ts.isNewExpression(node)) return undefined;
  const args = node.arguments ?? [];
  const name = calleeName(node);
  const arg =
    ts.isCallExpression(node) && name === 'accept'
      ? args[1]
      : ts.isCallExpression(node) && name === 'warn'
        ? args[args.length - 1]
        : ts.isNewExpression(node) && name.endsWith('Error')
          ? args[0]
          : undefined;
  return arg === undefined ? undefined : folded(arg);
}

/**
 * The lines a call or an array literal passes together, which become one
 * message (`diagnosticText`, a refusal's notes, `[...].join('\n')`), or a
 * whole string standing alone. Only messages with a note or help line count,
 * or every `diagnosticText`; parts before the headline, such as a warning's
 * category, are not part of the message.
 */
function joinedMessage(node: ts.Node): string | undefined {
  const parts = (
    ts.isCallExpression(node) || ts.isNewExpression(node)
      ? (node.arguments ?? []).map(folded)
      : ts.isArrayLiteralExpression(node)
        ? node.elements.map(folded)
        : isWholeString(node)
          ? [folded(node)]
          : []
  ).filter((p): p is string => p !== undefined);
  const hasDetail = (part: string): boolean => /^\s*(note|help): /m.test(part);
  const composed =
    ts.isCallExpression(node) && calleeName(node) === 'diagnosticText';
  const first = composed ? 0 : parts.findIndex(hasDetail);
  if (first === -1 || parts.length === 0) return undefined;
  const head =
    !composed && /^\s*(note|help): /.test(parts[first]) && first > 0
      ? [parts[first - 1]]
      : [];
  return [
    ...head,
    parts[first],
    ...parts.slice(first + 1).filter(hasDetail),
  ].join('\n');
}

/**
 * The messages one source file spells: each whole string expression, and the
 * lines a call or an array literal passes together, which become one message
 * (`diagnosticText`, a refusal's notes, `[...].join('\n')`).
 */
function spelledMessages(file: string): { at: string; message: string }[] {
  const source = parsed(file);
  const found: { at: string; message: string }[] = [];
  const visit = (node: ts.Node): void => {
    const message =
      refusalAt(node) ??
      wrappedRefusalAt(node) ??
      lineMessage(node) ??
      joinedMessage(node);
    if (message !== undefined) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart());
      found.push({
        at: `${relative(ROOT, file)}:${line + 1}`,
        message: asDrawn(message),
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const SOURCES = ['transform', 'language', 'cli', 'conversion'].flatMap((pkg) =>
  filesUnder(join(ROOT, 'packages', pkg, 'src'), '.ts'),
);

// Shapes that draw the long merged warnings, beside the fixture corpus.
const flows = (pairs: string): string =>
  pairs
    .split(' ')
    .map((pair) => pair.split('>'))
    .map(
      ([from, to]) =>
        `<bpmn:sequenceFlow id="Flow_${from}_${to}" sourceRef="${from}" targetRef="${to}" />`,
    )
    .join('\n');

const joins = (kind: string, order: string): string =>
  bpmnDoc(
    [
      '<bpmn:startEvent id="S" />',
      `<bpmn:${kind} id="F" />`,
      ...['A', 'B', 'C', 'D', 'T'].map((id) => `<bpmn:userTask id="${id}" />`),
      ...['J1', 'J2', 'J3'].map((id) => `<bpmn:${kind} id="${id}" />`),
      '<bpmn:endEvent id="E" />',
      flows(`S>F ${order} A>J1 B>J1 C>J2 D>J2 J1>J3 J2>J3 J3>T T>E`),
    ].join('\n'),
  );

const SHAPES: [title: string, xml: string][] = [
  ['nested inclusive joins', joins('inclusiveGateway', 'F>A F>B F>C F>D')],
  ['interleaved parallel joins', joins('parallelGateway', 'F>A F>C F>B F>D')],
  [
    'a repeated step naming a default',
    bpmnDoc(
      [
        '<bpmn:startEvent id="S" />',
        '<bpmn:userTask id="T" default="Flow_T_B"><bpmn:multiInstanceLoopCharacteristics><bpmn:loopCardinality>2</bpmn:loopCardinality></bpmn:multiInstanceLoopCharacteristics></bpmn:userTask>',
        '<bpmn:userTask id="A" />',
        '<bpmn:userTask id="B" />',
        '<bpmn:endEvent id="E" />',
        flows('S>T'),
        '<bpmn:sequenceFlow id="Flow_T_A" sourceRef="T" targetRef="A"><bpmn:conditionExpression>${x}</bpmn:conditionExpression></bpmn:sequenceFlow>',
        flows('T>B A>E B>E'),
      ].join('\n'),
    ),
  ],
  [
    'a step no route reaches and a route out of a step that stops',
    bpmnDoc(
      [
        '<bpmn:startEvent id="S" />',
        '<bpmn:subProcess id="P"><bpmn:startEvent id="PS" /><bpmn:endEvent id="PE" />',
        '<bpmn:sequenceFlow id="Flow_PS_PE" sourceRef="PS" targetRef="PE" /></bpmn:subProcess>',
        '<bpmn:userTask id="A" />',
        '<bpmn:userTask id="B" />',
        '<bpmn:userTask id="O" />',
        flows('S>P P>A P>B'),
      ].join('\n'),
    ),
  ],
  [
    'an error catch storing its code under the empty name',
    bpmnDoc(
      [
        '<bpmn:startEvent id="S" />',
        '<bpmn:userTask id="T" />',
        '<bpmn:boundaryEvent id="B" attachedToRef="T"><bpmn:errorEventDefinition operaton:errorCodeVariable="" /></bpmn:boundaryEvent>',
        '<bpmn:endEvent id="E" />',
        '<bpmn:endEvent id="EB" />',
        flows('S>T T>E B>EB'),
      ].join('\n'),
    ),
  ],
];

const CORPUS: [title: string, xml: string][] = [
  ...[
    ...filesUnder(join(ROOT, 'tests', 'golden'), '.bpmn'),
    ...filesUnder(join(ROOT, 'tests', 'fixtures'), '.bpmn'),
  ].map((file): [string, string] => [
    relative(ROOT, file),
    readFileSync(file, 'utf-8'),
  ]),
  ...SHAPES,
];

const SCRIPTS = [
  ...filesUnder(join(ROOT, 'tests', 'golden'), '.bpmnscript'),
  ...filesUnder(join(ROOT, 'examples'), '.bpmnscript'),
];

const ID = HOLE;

const refusalOf = (xml: string): Promise<string> =>
  xmlToIr(xml).then(
    () => {
      throw new Error('the document imports');
    },
    (e: Error) => e.message,
  );

const userTaskWith = (inner: string): string =>
  bpmnDoc(
    `<bpmn:startEvent id="S" /><bpmn:userTask id="${ID}">${inner}</bpmn:userTask><bpmn:endEvent id="E" />${flows(`S>${ID} ${ID}>E`)}`,
  );

/**
 * Messages that fill a list or a value in, which the static scan sees only as
 * an id, each built with the longest text a real document or script gives it.
 */
const FILLED: [title: string, message: () => string | Promise<string>][] = [
  ...(
    [
      'start',
      'event subprocess start',
      'end',
      'intermediate throw',
      'boundary',
    ] as const
  ).map((position): [string, () => string] => [
    `the triggers a ${position} event supports`,
    () =>
      new transform.UnsupportedEventDefinitionError(
        ID,
        position,
        'bpmn:ConditionalEventDefinition',
      ).message,
  ]),
  ...(['form field', 'form property'] as const).map(
    (noun): [string, () => string] => [
      `the ${noun} types`,
      () =>
        new transform.UnsupportedFormFieldTypeError(
          ID,
          'approvalDecision',
          'customType',
          noun,
        ).message,
    ],
  ),
  [
    'the element kinds the importer reads',
    () =>
      new transform.UnsupportedElementError('bpmn:AdHocSubProcess', ID).message,
  ],
  [
    'the form constraint names Operaton deploys',
    () =>
      refusalOf(
        userTaskWith(
          '<bpmn:extensionElements><operaton:formData><operaton:formField id="approvalDecision" type="string"><operaton:validation><operaton:constraint name="pattern" /></operaton:validation></operaton:formField></operaton:formData></bpmn:extensionElements>',
        ),
      ),
  ],
  [
    'a completion condition of long text around a template',
    () =>
      refusalOf(
        userTaskWith(
          `<bpmn:multiInstanceLoopCharacteristics><bpmn:loopCardinality>3</bpmn:loopCardinality><bpmn:completionCondition>approved \${${'nrOfCompletedInstances + '.repeat(8)}1}</bpmn:completionCondition></bpmn:multiInstanceLoopCharacteristics>`,
        ),
      ),
  ],
  [
    'a decision setting with no decision',
    () => language.decisionModifierMessage('mapDecisionResult'),
  ],
  [
    'the hosts of an injected field',
    () => language.noFieldHostMessage('a branch of an await block'),
  ],
  [
    'a definitions root in a foreign namespace',
    () =>
      transform.readableParseError(
        'failed to parse document as <bpmn:Definitions>',
        '<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/DI" />',
      ),
  ],
  [
    'a root other than a definitions root',
    () =>
      transform.readableParseError(
        'failed to parse document as <bpmn:Definitions>',
        '<bpmndi:BPMNDiagram xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" />',
      ),
  ],
  [
    'a parse error quoting a long unparsed remainder',
    () =>
      transform.readableParseError(
        `unparsable content <${'z'.repeat(300)} detected`,
        '',
      ),
  ],
];

/** What one document draws: import warnings or the refusal, print warnings, and the validator on the print. */
async function drawn(xml: string): Promise<string[]> {
  const imported = await xmlToIr(xml).catch((e: unknown) => e as Error);
  if (imported instanceof Error) return [imported.message];
  const printed = irToDsl(imported.processes);
  const { diagnostics } = await validate(printed.source);
  return [
    ...imported.warnings.map((w) => w.message),
    ...printed.warnings.map((w) => w.message),
    ...diagnostics.map((d) => Diagnostic.getMessageString(d)),
  ];
}

// Parsed once at load: walking every source takes longer than a test timeout under load.
const SPELLED = SOURCES.flatMap(spelledMessages);

describe('every diagnostic has a short lowercase headline without a final period, then at most one short note and help line, plain wording, and no engine method name', () => {
  it('in every message the sources spell', () => {
    expect(SPELLED.length).toBeGreaterThan(500);
    expect(
      SPELLED.flatMap(({ at, message }) => {
        const fault = shapeFault(message);
        return fault === undefined ? [] : [`${at}: ${fault}`];
      }),
    ).toEqual([]);
  });

  it('in every message a document of the corpus draws', async () => {
    const faults: string[] = [];
    let messages = 0;
    for (const [title, xml] of CORPUS) {
      for (const message of await drawn(xml)) {
        messages++;
        const fault = shapeFault(message);
        if (fault !== undefined) faults.push(`${title}: ${fault}\n${message}`);
      }
    }
    for (const file of SCRIPTS) {
      const { diagnostics } = await validate(readFileSync(file, 'utf-8'));
      for (const message of diagnostics.map(Diagnostic.getMessageString)) {
        messages++;
        const fault = shapeFault(message);
        if (fault !== undefined) {
          faults.push(`${relative(ROOT, file)}: ${fault}\n${message}`);
        }
      }
    }
    expect(messages).toBeGreaterThan(SHAPES.length);
    expect(faults).toEqual([]);
  });

  it.each(FILLED)(
    'in a composed message filled with its longest real text: %s',
    async (_title, compose) => {
      expect(shapeFault(await compose())).toBeUndefined();
    },
  );

  it('draws each long merged warning from the shapes beside the corpus', async () => {
    const categories = new Set<string>();
    for (const [, xml] of SHAPES) {
      const imported = await xmlToIr(xml);
      for (const w of imported.warnings) categories.add(w.category);
      for (const w of irToDsl(imported.processes).warnings) {
        categories.add(w.category);
      }
    }
    expect([...categories].sort()).toEqual([
      'behaviourChanged',
      'changedJoin',
      'extensionAttribute',
      'nestedFork',
      'skippedJoin',
      'unreachable',
    ]);
  });
});
