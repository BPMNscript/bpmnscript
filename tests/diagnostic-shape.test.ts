// Every diagnostic reads like a compiler error: a headline, at most one note
// and one help line, and engine behaviour in plain words instead of engine
// method names. Checked twice: statically over every message the sources
// spell, and at run time over what a corpus of documents and scripts draws.

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { Diagnostic } from 'vscode-languageserver-types';

import { irToDsl, xmlToIr } from '@bpmn-script/transform';

import { bpmnDoc } from './helpers/bpmn-doc.js';
import { validate } from './helpers/pipeline.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// `ServiceTask.execute`, `BpmnParse.parseTimer`; a file name such as
// `BPMN20.xsd` is not one.
const ENGINE_NAME = /\b[A-Z][A-Za-z0-9]*\.(?!xsd\b)[a-z][A-Za-z0-9]*\b/;
const NOTE_LIMIT = 200;

/** What breaks the shape, `undefined` when nothing does. */
function shapeFault(message: string): string | undefined {
  const lines = message.split('\n');
  const notes = lines.filter((l) => /^\s*note: /.test(l));
  const helps = lines.filter((l) => /^\s*help: /.test(l));
  if (notes.length > 1) return 'more than one note';
  if (helps.length > 1) return 'more than one help';
  const named = ENGINE_NAME.exec(message);
  if (named !== null) return `engine name ${named[0]}`;
  const long = notes.find((l) => l.length > NOTE_LIMIT);
  return long === undefined ? undefined : `note of ${long.length} characters`;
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

/** A string expression as text, each interpolation as `...`. */
function folded(node: ts.Node): string | undefined {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isTemplateExpression(node)) {
    return (
      node.head.text +
      node.templateSpans.map((span) => `...${span.literal.text}`).join('')
    );
  }
  if (ts.isParenthesizedExpression(node)) return folded(node.expression);
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    return (folded(node.left) ?? '...') + (folded(node.right) ?? '...');
  }
  return undefined;
}

const isConcatenated = (node: ts.Node): boolean =>
  ts.isBinaryExpression(node.parent) &&
  node.parent.operatorToken.kind === ts.SyntaxKind.PlusToken;

/**
 * The messages one source file spells: each whole string expression, and the
 * lines a call or an array literal passes together, which become one message
 * (`diagnosticText`, a refusal's notes, `[...].join('\n')`).
 */
function spelledMessages(file: string): { at: string; message: string }[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, 'utf-8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const found: { at: string; message: string }[] = [];
  const visit = (node: ts.Node): void => {
    const parts =
      ts.isCallExpression(node) || ts.isNewExpression(node)
        ? (node.arguments ?? []).map(folded)
        : ts.isArrayLiteralExpression(node)
          ? node.elements.map(folded)
          : (ts.isBinaryExpression(node) || ts.isTemplateExpression(node)) &&
              !isConcatenated(node)
            ? [folded(node)]
            : [];
    const lines = parts.filter((p): p is string => p !== undefined);
    if (lines.some((l) => /^(note|help): |\nnote: |\nhelp: /.test(l))) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart());
      found.push({
        at: `${relative(ROOT, file)}:${line + 1}`,
        message: lines.join('\n'),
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

describe('every diagnostic has one headline, at most one note and one help line, and no engine method name', () => {
  it('in every message the sources spell', () => {
    const spelled = SOURCES.flatMap(spelledMessages);
    expect(spelled.length).toBeGreaterThan(500);
    expect(
      spelled.flatMap(({ at, message }) => {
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
      'addedJoin',
      'behaviourChanged',
      'changedJoin',
      'extensionAttribute',
      'nestedFork',
      'skippedJoin',
      'unreachable',
    ]);
  });
});
