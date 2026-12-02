// LSP 3.18 lets a diagnostic message be markup; ours are all plain strings.

import { Diagnostic } from 'vscode-languageserver-types';

export type TextDiagnostic = Omit<Diagnostic, 'message'> & { message: string };

export function withTextMessages(
  diagnostics: readonly Diagnostic[],
): TextDiagnostic[] {
  return diagnostics.map((diagnostic) => ({
    ...diagnostic,
    message: Diagnostic.getMessageString(diagnostic),
  }));
}

export const UNREACHABLE =
  'this step can never run\n' +
  'note: a statement before it always ends or redirects the flow, so the step would have no incoming flow, which is invalid BPMN';

export const undeclaredVariable = (name: string): string =>
  `variable '${name}' is not declared\nhelp: add 'var ${name}: <type>' to the process`;
