import {
  BpmnScriptLanguageMetaData,
  DiagnosticSeverity,
} from '@bpmn-script/language';
import type { Model } from '@bpmn-script/language';
import chalk from 'chalk';
import * as path from 'node:path';

import {
  astToIr,
  irToXml,
  LayoutError,
  NO_PROCESS_MESSAGE,
} from '@bpmn-script/transform';
import {
  CLI_VERSION,
  type CommandOptions,
  buildDocument,
  diagnosticsOf,
  fail,
  failInternal,
  formatDiagnostic,
  guardOutputPath,
  resolveInputPath,
  resolveOutputPath,
  warn,
  writeOutput,
} from './util.js';

export async function buildAction(
  fileName: string,
  opts: CommandOptions,
): Promise<void> {
  const resolvedInput = resolveInputPath(fileName);

  // A wrong extension fails later with an internal Langium "service registry contains no services".
  const extensions: readonly string[] =
    BpmnScriptLanguageMetaData.fileExtensions;
  if (!extensions.includes(path.extname(resolvedInput))) {
    fail(
      2,
      `${fileName}: error: expected a file with one of these extensions: ${extensions.join(', ')}\n` +
        "  help: decompile a .bpmn file with 'bpmns parse'",
    );
  }

  const outPath = resolveOutputPath(resolvedInput, '.bpmn', opts.output);
  guardOutputPath(resolvedInput, outPath, opts);

  let document;
  try {
    document = await buildDocument(resolvedInput);
  } catch (err) {
    fail(2, `${fileName}: error: failed to parse: ${(err as Error).message}`);
  }

  const errors = diagnosticsOf(document, DiagnosticSeverity.Error);
  if (errors.length > 0) {
    for (const diag of errors) {
      console.error(chalk.red(formatDiagnostic(document, diag)));
    }
    process.exit(1);
  }

  // After the error gate: a keyword typo also parses into a model with no processes.
  const ast = document.parseResult.value as Model;
  if (ast.processes.length === 0)
    fail(1, `${fileName}: error: ${NO_PROCESS_MESSAGE}`);

  for (const diag of diagnosticsOf(document, DiagnosticSeverity.Warning)) {
    warn(formatDiagnostic(document, diag));
  }

  let processes;
  try {
    processes = astToIr(ast);
  } catch (err) {
    failInternal(err);
  }

  let xml: string;
  try {
    xml = await irToXml(processes, { exporterVersion: CLI_VERSION });
  } catch (err) {
    if (!(err instanceof LayoutError)) failInternal(err);
    // Operaton deploys the document without a diagram.
    xml = err.xml;
    warn(
      `${fileName}: warning: the file was written without a diagram\n  note: ${err.message}`,
    );
  }

  await writeOutput(outPath, xml);
  console.log(chalk.green(`Built: ${outPath}`));
}
