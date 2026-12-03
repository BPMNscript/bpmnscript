/**
 * Langium resolves the caret through `findDeclarations` first, so every
 * reference shows its declaration with no case of its own.
 */

import { GrammarAST, type AstNode, type MaybePromise } from 'langium';
import { MultilineCommentHoverProvider } from 'langium/lsp';
import type { Hover } from 'vscode-languageserver-types';
import {
  isCodeDecl,
  isLiteralString,
  type CodeDecl,
  type ParenItem,
} from './generated/ast.js';
import {
  isNamedStatement,
  type NamedStatement,
} from './bpmn-script-scope-provider.js';
import {
  attributeBlockRuleOf,
  EVENT_CODE_FIELD,
  EVENT_MESSAGE_FIELD,
  STEP_ROUTES_WORD,
  STOP_WORD,
} from './vocabulary.js';
import { isVariableSymbolNode } from './bpmn-script-references.js';
import { settingsOf } from './paren-items.js';

function literalSetting(items: ParenItem[], key: string): string | undefined {
  const setting = settingsOf(items).find((item) => item.key === key);
  return setting && isLiteralString(setting.value)
    ? setting.value.value
    : undefined;
}

function namedStatementHover(node: NamedStatement): string {
  const description = attributeBlockRuleOf(node)?.description;
  const label = literalSetting(node.items, 'label');
  const head = `${description} '${node.name}'`;
  return label === undefined ? head : `${head}: ${label}`;
}

function codeDeclHover(decl: CodeDecl): string {
  const article = /^[aeiou]/i.test(decl.kind) ? 'an' : 'a';
  let line = `${article} ${decl.kind} '${decl.name}'`;
  // Not `declaredCodeOf`, which falls back to the name; an empty code is not quoted.
  const code = literalSetting(decl.items, EVENT_CODE_FIELD);
  if (code) line += ` with code "${code}"`;
  const message = literalSetting(decl.items, EVENT_MESSAGE_FIELD);
  if (message !== undefined) line += `: ${message}`;
  return line;
}

function ownHoverContent(node: AstNode): string | undefined {
  if (isNamedStatement(node)) return namedStatementHover(node);
  if (isCodeDecl(node)) return codeDeclHover(node);
  if (isVariableSymbolNode(node)) return `${node.name}: ${node.type}`;
  return undefined;
}

const KEYWORD_HOVER: Readonly<Record<string, string>> = {
  [STOP_WORD]:
    'ends this path with no end event: the step before it has no outgoing flow, which Operaton ends as it ends a path at an end event',
  [STEP_ROUTES_WORD]:
    "conditions on the step's own outgoing flows: Operaton takes every flow whose condition holds, and the else flow only when none does",
};

export class BpmnScriptHoverProvider extends MultilineCommentHoverProvider {
  protected override getKeywordHoverContent(
    node: AstNode,
  ): MaybePromise<Hover | undefined> {
    const text = GrammarAST.isKeyword(node)
      ? KEYWORD_HOVER[node.value]
      : undefined;
    return text === undefined
      ? super.getKeywordHoverContent(node)
      : { contents: { kind: 'markdown', value: text } };
  }

  protected override async getAstNodeHoverContent(
    node: AstNode,
  ): Promise<string | undefined> {
    const own = ownHoverContent(node);
    const doc = await super.getAstNodeHoverContent(node);
    if (own !== undefined && doc !== undefined) return `${own}\n\n${doc}`;
    return own ?? doc;
  }
}
