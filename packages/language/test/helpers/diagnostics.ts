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
  'note: the statement before it always ends or jumps away';

export const undeclaredVariable = (name: string): string =>
  `variable '${name}' is not declared\nhelp: add 'var ${name}: <type>' to the process`;
