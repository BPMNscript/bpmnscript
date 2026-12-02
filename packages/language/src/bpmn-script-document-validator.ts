/**
 * Drops the link failures of identifiers outside a code position or a bare
 * compensation target, which never resolve by design: the undeclared-variable
 * warning speaks for the first, the compensation-target error for a target
 * with accessors. Not the linker: skipping the reference there would leave a
 * stale `_ref` that `unlink()` never walks.
 *
 * Also explains a listener written with its binding in a block, reporting it
 * once in place of the errors its recovery produces.
 */

import {
  CstUtils,
  DefaultDocumentValidator,
  type AstNode,
  type LangiumCoreServices,
  type LangiumDocument,
  type Lexer,
  type LexerResult,
  type ParseResult,
  type ValidationOptions,
} from 'langium';
import type { Diagnostic } from 'vscode-languageserver-types';
import { isListener, isVarRef } from './generated/ast.js';
import { isCodePosition, isStepTarget } from './paren-items.js';
import { diagnosticText } from './vocabulary.js';

type ParserError = ParseResult['parserErrors'][number];
type Token = LexerResult['tokens'][number];

const LISTENER_BLOCK_MESSAGE = diagnosticText(
  'a listener takes its binding in the parens',
  'note: the block after a listener holds parameters only',
  "help: write it as 'on <event>(class: ...)'",
);

function isExpectedToResolve(source: AstNode): boolean {
  return (
    !isVarRef(source) ||
    isCodePosition(source) ||
    (isStepTarget(source) && source.accessors.length === 0)
  );
}

/**
 * Whether `token` ends a listener's head: its event word, timer, parens or
 * script. Every token a listener holds outside its parens' items and its
 * parameters belongs to the listener node itself, and of those only its own
 * parameter block's `}` comes after the head.
 */
function endsListenerHead(root: AstNode, token: Token | undefined): boolean {
  const leaf =
    token && root.$cstNode
      ? CstUtils.findLeafNodeAtOffset(root.$cstNode, token.startOffset)
      : undefined;
  return leaf !== undefined && leaf.text !== '}' && isListener(leaf.astNode);
}

/** The offset of the `}` closing the `{` at `tokens[openIndex]`. */
function closingBraceOffset(
  tokens: readonly Token[],
  openIndex: number,
): number | undefined {
  let depth = 0;
  for (const token of tokens.slice(openIndex)) {
    if (token.image === '{') depth++;
    if (token.image === '}' && --depth === 0) return token.startOffset;
  }
  return undefined;
}

export class BpmnScriptDocumentValidator extends DefaultDocumentValidator {
  private readonly lexer: Lexer;

  constructor(services: LangiumCoreServices) {
    super(services);
    this.lexer = services.parser.Lexer;
  }

  /**
   * A listener's block holds parameters only, so `on create { class = ... }`
   * leaves the block untaken and the member block holding the listener meets
   * a stray `{`. Recovery skips that brace and reads its contents as members,
   * and the `}` closing it ends the enclosing block one brace early, so the
   * last `}` lands outside the process. Those follow-on errors go, and the
   * stray brace carries the one message that explains the slip.
   */
  protected override processParsingErrors(
    parseResult: ParseResult,
    diagnostics: Diagnostic[],
    options: ValidationOptions,
  ): void {
    const root = parseResult.value;
    const parserErrors: ParserError[] = [];
    let tokens: Token[] | undefined;
    // An error at the end of the file has no offset, so it falls in no span.
    let stray: { open: number; close: number } | undefined;
    let skipTopLevel = false;
    for (const error of parseResult.parserErrors) {
      const offset = error.token.startOffset;
      if (stray && offset > stray.open && offset <= stray.close) continue;
      // The process closes one brace early, and the top-level rule reports
      // whichever token follows.
      if (skipTopLevel && error.context.ruleStack.length <= 1) {
        skipTopLevel = false;
        continue;
      }
      if (error.token.image !== '{') {
        parserErrors.push(error);
        continue;
      }
      // Parser errors carry no reliable previous token once recovery has
      // run, so the brace's neighbour comes from the token stream.
      tokens ??= this.lexer.tokenize(root.$cstNode?.root.fullText ?? '').tokens;
      const index = tokens.findIndex((token) => token.startOffset === offset);
      if (!endsListenerHead(root, tokens[index - 1])) {
        parserErrors.push(error);
        continue;
      }
      const close = closingBraceOffset(tokens, index);
      if (close !== undefined) {
        stray = { open: offset, close };
        skipTopLevel = true;
      }
      parserErrors.push({ ...error, message: LISTENER_BLOCK_MESSAGE });
    }
    super.processParsingErrors(
      { ...parseResult, parserErrors },
      diagnostics,
      options,
    );
  }

  protected override processLinkingErrors(
    document: LangiumDocument,
    diagnostics: Diagnostic[],
    options: ValidationOptions,
  ): void {
    // Not a spread: `textDocument` is a lazy getter that would build the whole document.
    const reported: LangiumDocument = Object.create(document, {
      references: {
        value: document.references.filter(
          (reference) =>
            reference.error === undefined ||
            isExpectedToResolve(reference.error.info.container),
        ),
      },
    });
    super.processLinkingErrors(reported, diagnostics, options);
  }
}
