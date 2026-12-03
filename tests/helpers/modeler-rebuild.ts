// Shared by the round-trip suites that start from a hand-written modeler
// document: import it, print it, rebuild the XML from the print, import that
// and compare the two models.

import { Diagnostic } from 'vscode-languageserver-types';

import { astToIr, irToDsl, irToXml, xmlToIr } from '@bpmn-script/transform';

import { bpmnDoc } from './bpmn-doc.js';
import {
  compareModels,
  type ModelComparison,
  type NormalizationName,
} from './model-equivalence.js';
import { onlyProcess, parseToAst, validate } from './pipeline.js';

/** A modeler document with the `xsi` prefix its formal expressions use. */
export function modelerDoc(body: string, roots = '', key = 'p'): string {
  return bpmnDoc(body, roots, key).replace(
    'xmlns:bpmn=',
    'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:bpmn=',
  );
}

/** What a modeler document leaves to the rebuild: element ids and derived names. */
export const MINTED: NormalizationName[][] = [
  ['synthesized-ids'],
  ['derived-name'],
];

// `secondSource` prints the reimport, catching a value that drifts only on
// the second print.
export async function rebuild(xml: string) {
  const imported = await xmlToIr(xml);
  const printed = irToDsl(imported.processes);
  const rebuiltXml = await irToXml(astToIr(await parseToAst(printed.source)));
  const reimported = await xmlToIr(rebuiltXml);
  return {
    importWarnings: imported.warnings,
    source: printed.source,
    printWarnings: printed.warnings,
    rebuiltXml,
    reimportWarnings: reimported.warnings,
    secondSource: irToDsl(reimported.processes).source,
    comparison: compareModels(
      onlyProcess(imported.processes),
      onlyProcess(reimported.processes),
    ),
  };
}

/** Every validator diagnostic of the printed source, as `severity: headline`. */
export async function validationOf(source: string): Promise<string[]> {
  return (await validate(source)).diagnostics.map(
    (d) =>
      `${d.severity === 1 ? 'error' : 'warning'}: ${Diagnostic.getMessageString(d).split('\n')[0]}`,
  );
}

/** The comparison's level, the normalization names it applied and its differences. */
export function summaryOf(run: {
  comparison: ReturnType<typeof compareModels>;
}) {
  return [
    run.comparison.level,
    run.comparison.normalizations.map((n) => n.names),
    run.comparison.differences,
  ] satisfies [ModelComparison, NormalizationName[][], unknown];
}

/** The printed lines that match, trimmed: what a row asserts about its print. */
export function linesMatching(source: string, pattern: RegExp): string[] {
  return source
    .split('\n')
    .filter((line) => pattern.test(line))
    .map((line) => line.trim());
}
