import {
  CstUtils,
  GrammarUtils,
  type LangiumDocument,
  type MaybePromise,
} from 'langium';
import { DefaultDefinitionProvider } from 'langium/lsp';
import type { LocationLink } from 'vscode-languageserver-types';
import {
  isCallActivity,
  isLiteralString,
  isSetting,
  type Model,
} from './generated/ast.js';
import { CALL_TARGET_KEYS } from './vocabulary.js';

type DefinitionArgs = Parameters<DefaultDefinitionProvider['getDefinition']>;

/**
 * A call starts its callee by key at run time, so the key stays a string. When
 * a `process` of that name sits in the same file, Go to Definition on the
 * string jumps to it; a key resolved elsewhere in the deployment has no link.
 */
export class BpmnScriptDefinitionProvider extends DefaultDefinitionProvider {
  override getDefinition(
    ...[document, params, cancelToken]: DefinitionArgs
  ): MaybePromise<LocationLink[] | undefined> {
    return (
      this.calledProcess(document, params.position) ??
      super.getDefinition(document, params, cancelToken)
    );
  }

  private calledProcess(
    document: LangiumDocument,
    position: DefinitionArgs[1]['position'],
  ): LocationLink[] | undefined {
    const root = document.parseResult.value as Model;
    const leaf =
      root.$cstNode &&
      CstUtils.findLeafNodeAtOffset(
        root.$cstNode,
        document.textDocument.offsetAt(position),
      );
    const literal = leaf?.astNode;
    const setting = literal?.$container;
    if (
      leaf === undefined ||
      !isLiteralString(literal) ||
      !isSetting(setting) ||
      setting.key !== CALL_TARGET_KEYS[0] ||
      !isCallActivity(setting.$container)
    ) {
      return undefined;
    }
    const target = root.processes.find((p) => p.name === literal.value);
    const name =
      target && GrammarUtils.findNodeForProperty(target.$cstNode, 'name');
    if (target === undefined || name === undefined) return undefined;
    return [
      {
        originSelectionRange: leaf.range,
        targetUri: document.uri.toString(),
        targetRange: target.$cstNode!.range,
        targetSelectionRange: name.range,
      },
    ];
  }
}
