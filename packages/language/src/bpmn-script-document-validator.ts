/**
 * Drops the link failures of identifiers outside a code position or a bare
 * compensation target, which never resolve by design: the undeclared-variable
 * warning speaks for the first, the compensation-target error for a target
 * with accessors. Not the linker: skipping the reference there would leave a
 * stale `_ref` that `unlink()` never walks.
 *
 * Also reports three slips once each in place of the errors their recovery
 * produces: a listener written with its binding in a block, a fence written
 * as a setting's value, and a process listener after the first statement.
 */

import {
  CstUtils,
  DefaultDocumentValidator,
  DocumentValidator,
  type AstNode,
  type Cancellation,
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
import {
  FENCED_SCRIPT_TOKEN_NAME,
  processListenerPlacementMessage,
  SCRIPT_OUT_OF_PLACE_MESSAGE,
} from './bpmn-script-parser-error-message-provider.js';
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

function indexAt(tokens: readonly Token[], offset: number): number {
  return tokens.findIndex((token) => token.startOffset === offset);
}

function fenceAfter(
  tokens: readonly Token[],
  index: number,
): Token | undefined {
  const next = tokens[index + 1];
  return next?.tokenType.name === FENCED_SCRIPT_TOKEN_NAME ? next : undefined;
}

function isListenerPlacement(error: ParserError): boolean {
  return error.message === processListenerPlacementMessage(error.token.image);
}

const CLOSER: Readonly<Record<string, string>> = { '(': ')', '{': '}' };

/** The index of the token closing the bracket at `tokens[openIndex]`. */
function closingIndex(
  tokens: readonly Token[],
  openIndex: number,
): number | undefined {
  const open = tokens[openIndex]?.image ?? '';
  let depth = 0;
  for (let at = openIndex; at < tokens.length; at++) {
    const { image } = tokens[at]!;
    if (image === open) depth++;
    if (image === CLOSER[open] && --depth === 0) return at;
  }
  return undefined;
}

interface Block {
  open: number;
  close: number;
  /** The offset of the first token inside the braces. */
  first: number | undefined;
}

/**
 * The block after the listener head whose event word sits at `tokens[index]`,
 * past its parens and its script.
 */
function blockAfterListenerHead(
  tokens: readonly Token[],
  index: number,
): Block | undefined {
  let at = index + 1;
  if (tokens[at]?.image === '(') at = (closingIndex(tokens, at) ?? at) + 1;
  if (tokens[at]?.tokenType.name === FENCED_SCRIPT_TOKEN_NAME) at++;
  const brace = tokens[at];
  const close = brace?.image === '{' ? closingIndex(tokens, at) : undefined;
  return close === undefined
    ? undefined
    : {
        open: brace!.startOffset,
        close: tokens[close]!.startOffset,
        first: tokens[at + 1]?.startOffset,
      };
}

export class BpmnScriptDocumentValidator extends DefaultDocumentValidator {
  private readonly lexer: Lexer;

  constructor(services: LangiumCoreServices) {
    super(services);
    this.lexer = services.parser.Lexer;
  }

  /**
   * Validation findings on what recovery made of a slip go with its parse
   * errors: the plain value a fenced setting leaves behind, and the statement
   * a misplaced process listener's event word opens.
   */
  override async validateDocument(
    document: LangiumDocument,
    options?: ValidationOptions,
    cancelToken?: Cancellation.CancellationToken,
  ): Promise<Diagnostic[]> {
    const diagnostics = await super.validateDocument(
      document,
      options,
      cancelToken,
    );
    const spans = this.recoverySpans(document.parseResult);
    if (spans.length === 0) return diagnostics;
    const text = document.textDocument;
    return diagnostics.filter((diagnostic) => {
      if (diagnostic.data?.code === DocumentValidator.ParsingError) return true;
      const at = text.offsetAt(diagnostic.range.start);
      return !spans.some(([from, to]) => at >= from && at < to);
    });
  }

  private recoverySpans(parseResult: ParseResult): Array<[number, number]> {
    const root = parseResult.value;
    const spans: Array<[number, number]> = [];
    let tokens: Token[] | undefined;
    for (const error of parseResult.parserErrors) {
      const { token } = error;
      if (isListenerPlacement(error)) {
        const statement = root.$cstNode
          ? CstUtils.findLeafNodeAtOffset(root.$cstNode, token.startOffset)
              ?.astNode.$cstNode
          : undefined;
        if (statement) spans.push([statement.offset, statement.end]);
      } else if (token.image === ':') {
        tokens ??= this.tokensOf(root);
        const index = indexAt(tokens, token.startOffset);
        const key = tokens[index - 1];
        // Only inside settings parens is the word before the colon a key the
        // slip turned into a value; elsewhere it is a step name that keeps
        // its own findings.
        const opener = tokens[index - 2]?.image;
        if (
          fenceAfter(tokens, index) &&
          key &&
          (opener === '(' || opener === ',')
        ) {
          spans.push([key.startOffset, token.startOffset]);
        }
      }
    }
    return spans;
  }

  /**
   * A listener's block holds parameters only, so `on create { class = ... }`
   * leaves the block untaken and the member block holding the listener meets
   * a stray `{`. Recovery skips that brace and reads its contents as members,
   * and the `}` closing it ends the enclosing block one brace early, so the
   * last `}` lands outside the process. Those follow-on errors go, and the
   * stray brace carries the one message that explains the slip.
   *
   * A setting's value is an expression, so `key: <fence>` parses `key` as a
   * plain value and fails at the colon; the error moves onto the fence.
   *
   * After a misplaced `on start` or `on end`, recovery reads the event word
   * as a statement that fails at the next token, and that second error goes.
   * A block of steps after its head fails as a parameter block at its first
   * token, recovery closes it there, and its `}` then closes the process
   * early, so those errors go as they do for a listener's stray brace. A
   * parameter block failing further in keeps its errors.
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
    let skipAt: number | undefined;
    let placedBlock: Block | undefined;
    for (const error of parseResult.parserErrors) {
      const offset = error.token.startOffset;
      if (placedBlock && offset > placedBlock.open) {
        if (offset === placedBlock.first) {
          stray = placedBlock;
          skipTopLevel = true;
        }
        placedBlock = undefined;
      }
      if (stray && offset > stray.open && offset <= stray.close) continue;
      // The process closes one brace early, and the top-level rule reports
      // whichever token follows.
      if (skipTopLevel && error.context.ruleStack.length <= 1) {
        skipTopLevel = false;
        continue;
      }
      if (offset === skipAt) continue;
      // Parser errors carry no reliable previous token once recovery has
      // run, so the neighbours come from the token stream.
      if (isListenerPlacement(error)) {
        tokens ??= this.tokensOf(root);
        const index = indexAt(tokens, offset);
        skipAt = tokens[index + 1]?.startOffset;
        placedBlock = blockAfterListenerHead(tokens, index);
        parserErrors.push(error);
        continue;
      }
      if (error.token.image !== '{' && error.token.image !== ':') {
        parserErrors.push(error);
        continue;
      }
      tokens ??= this.tokensOf(root);
      const index = indexAt(tokens, offset);
      if (error.token.image === ':') {
        const fence = fenceAfter(tokens, index);
        parserErrors.push(
          fence
            ? { ...error, token: fence, message: SCRIPT_OUT_OF_PLACE_MESSAGE }
            : error,
        );
        continue;
      }
      if (!endsListenerHead(root, tokens[index - 1])) {
        parserErrors.push(error);
        continue;
      }
      const close = closingIndex(tokens, index);
      if (close !== undefined) {
        stray = { open: offset, close: tokens[close]!.startOffset };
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

  private tokensOf(root: AstNode): Token[] {
    return this.lexer.tokenize(root.$cstNode?.root.fullText ?? '').tokens;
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
