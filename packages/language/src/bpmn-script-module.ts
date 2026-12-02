import { type Module, createGrammarConfig, inject } from 'langium';
import {
  createDefaultModule,
  createDefaultSharedModule,
  type DefaultSharedModuleContext,
  type LangiumServices,
  type LangiumSharedServices,
  type PartialLangiumServices,
  type PartialLangiumSharedServices,
} from 'langium/lsp';
import {
  BpmnScriptGeneratedModule,
  BpmnScriptGeneratedSharedModule,
} from './generated/module.js';
import {
  BpmnScriptValidator,
  registerValidationChecks,
} from './bpmn-script-validator.js';
import {
  DefaultVariableSymbolProvider,
  type VariableSymbolProvider,
} from './variable-symbol-provider.js';
import { BpmnScriptCompletionProvider } from './bpmn-script-completion.js';
import { BpmnScriptDocumentValidator } from './bpmn-script-document-validator.js';
import { BpmnScriptScopeProvider } from './bpmn-script-scope-provider.js';
import { BpmnScriptLinker } from './bpmn-script-linker.js';
import {
  BpmnScriptLexerErrorMessageProvider,
  BpmnScriptParserErrorMessageProvider,
} from './bpmn-script-parser-error-message-provider.js';
import { BpmnScriptSemanticTokenProvider } from './bpmn-script-semantic-tokens.js';
import { BpmnScriptValueConverter } from './bpmn-script-value-converter.js';
import { BpmnScriptDefinitionProvider } from './bpmn-script-definition.js';
import { BpmnScriptHoverProvider } from './bpmn-script-hover.js';
import {
  BpmnScriptReferences,
  BpmnScriptRenameProvider,
} from './bpmn-script-references.js';
import {
  BpmnScriptDocumentSymbolProvider,
  BpmnScriptNodeKindProvider,
} from './bpmn-script-symbols.js';

export type BpmnScriptAddedServices = {
  references: {
    VariableSymbolProvider: VariableSymbolProvider;
  };
  validation: {
    BpmnScriptValidator: BpmnScriptValidator;
  };
};

export type BpmnScriptServices = LangiumServices & BpmnScriptAddedServices;

export const BpmnScriptModule: Module<
  BpmnScriptServices,
  PartialLangiumServices & BpmnScriptAddedServices
> = {
  parser: {
    ParserErrorMessageProvider: (services) =>
      new BpmnScriptParserErrorMessageProvider(services),
    LexerErrorMessageProvider: () => new BpmnScriptLexerErrorMessageProvider(),
    ValueConverter: () => new BpmnScriptValueConverter(),
    // A caret on a name's opening backtick still names it.
    GrammarConfig: (services) => ({
      ...createGrammarConfig(services),
      nameRegexp: /^[\w\p{L}`]$/u,
    }),
  },
  references: {
    VariableSymbolProvider: () => new DefaultVariableSymbolProvider(),
    References: (services) => new BpmnScriptReferences(services),
    ScopeProvider: (services) => new BpmnScriptScopeProvider(services),
    Linker: (services) => new BpmnScriptLinker(services),
  },
  validation: {
    BpmnScriptValidator: (services) => new BpmnScriptValidator(services),
    DocumentValidator: (services) => new BpmnScriptDocumentValidator(services),
  },
  lsp: {
    CompletionProvider: (services) =>
      new BpmnScriptCompletionProvider(services),
    SemanticTokenProvider: (services) =>
      new BpmnScriptSemanticTokenProvider(services),
    DefinitionProvider: (services) =>
      new BpmnScriptDefinitionProvider(services),
    HoverProvider: (services) => new BpmnScriptHoverProvider(services),
    RenameProvider: (services) => new BpmnScriptRenameProvider(services),
    DocumentSymbolProvider: (services) =>
      new BpmnScriptDocumentSymbolProvider(services),
  },
};

/** `NodeKindProvider` is a shared service, so overriding it takes a second module. */
export const BpmnScriptSharedModule: Module<
  LangiumSharedServices,
  PartialLangiumSharedServices
> = {
  lsp: {
    NodeKindProvider: () => new BpmnScriptNodeKindProvider(),
  },
};

export function createBpmnScriptServices(context: DefaultSharedModuleContext): {
  shared: LangiumSharedServices;
  BpmnScript: BpmnScriptServices;
} {
  const shared = inject(
    createDefaultSharedModule(context),
    BpmnScriptGeneratedSharedModule,
    BpmnScriptSharedModule,
  );
  const BpmnScript = inject(
    createDefaultModule({ shared }),
    BpmnScriptGeneratedModule,
    BpmnScriptModule,
  );
  shared.ServiceRegistry.register(BpmnScript);
  registerValidationChecks(BpmnScript);
  if (!context.connection) {
    // Not inside a language server, so initialize the configuration now.
    shared.workspace.ConfigurationProvider.initialized({});
  }
  return { shared, BpmnScript };
}
