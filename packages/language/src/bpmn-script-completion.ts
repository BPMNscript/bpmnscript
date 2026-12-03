import {
  AstUtils,
  CstUtils,
  GrammarAST,
  GrammarUtils,
  isCompositeCstNode,
  isLeafCstNode,
  type AstNode,
  type AstNodeDescription,
  type CstNode,
  type MaybePromise,
  type ReferenceInfo,
  type Stream,
} from 'langium';
import {
  DefaultCompletionProvider,
  type CompletionAcceptor,
  type CompletionContext,
  type CompletionValueItem,
  type NextFeature,
} from 'langium/lsp';
import {
  CompletionItemKind,
  InsertTextFormat,
} from 'vscode-languageserver-types';
import {
  isBlock,
  isCodeDecl,
  isDoWhileStatement,
  isEmitStatement,
  isFormBlock,
  isFormField,
  isIfStatement,
  isListener,
  isOnHandler,
  isParallelStatement,
  isParenValue,
  isProcess,
  isRaceStatement,
  isSetting,
  isStatement,
  isSubProcess,
  isThrowStatement,
  isVarDecl,
  isVarRef,
  isWhileStatement,
  CodeDecl,
  ErrorMapping,
  Listener,
  LiteralBool,
  OnHandler,
  VariableMapping,
  VarRef,
  type Block,
  type ParenItem,
} from './generated/ast.js';
import type { BpmnScriptServices } from './bpmn-script-module.js';
import {
  hasLeavingFlow,
  isAttemptBlock,
  isBoundaryHost,
  isEscalationLegalHost,
  isUndoStep,
  isVariableUse,
  mappingDirectionsOf,
  NON_VARIABLE_ATTR_KEYS,
} from './bpmn-script-validator.js';
import {
  conditionPayloadOf,
  isStructuralParenKey,
  payloadDocumentationKeyOf,
  payloadItemOf,
  settingsOf,
  timerParticleOf,
  triggerWordOf,
} from './paren-items.js';
import {
  isRepeated,
  type VariableSymbolProvider,
} from './variable-symbol-provider.js';
import {
  type AttributeOwner,
  attributeBlockRuleOf,
  FLOW_LISTENER_EVENT,
  isGatewayBranchBlock,
  VARIABLE_DECLARATION_KEYS,
  BOOLEAN_SETTING_KEYS,
  BOUNDARY_TRIGGERS,
  BUSINESS_KEY_FIELD_KEY,
  CALL_BINDING_VALUES,
  CATCH_TRIGGERS,
  DECLARED_CODE_TRIGGERS,
  NAMELESS_RAISE_TRIGGERS,
  DECISION_RESULT_MAPPINGS,
  ELSE_FAIL_WORD,
  EMIT_TRIGGERS,
  END_TRIGGERS,
  ENGINE_KEYS,
  ERROR_MAPPING_HEAD,
  ERROR_MAPPING_WHEN,
  EVENT_CODE_FIELD,
  EVENT_MESSAGE_FIELD,
  eventBindingFieldsFor,
  EXECUTION_LISTENER_EVENTS,
  CONDITION_TRIGGER_KEYS,
  CONDITIONAL_VARIABLE_EVENTS,
  CONNECTOR_BINDING_KEY,
  CONNECTOR_DIRECTIONS,
  REQUEST_DIRECTION,
  RESPONSE_DIRECTION,
  EXTERNAL_BINDING_KEY,
  FIELD_BINDING_KEYS,
  FIELD_DIRECTION,
  FORM_FIELD_SETTING_KEYS,
  FORM_FIELD_TYPES,
  FORM_PROPERTIES_WORD,
  FORM_PROPERTY_SETTING_KEYS,
  FORM_PROPERTY_UNTYPED,
  gatewayStatementRuleOf,
  HANDLER_START_TRIGGERS,
  INPUT_DIRECTION,
  GATEWAY_HEAD_KEYS,
  GATEWAY_JOIN_KEYS,
  gatewayListenerEventsFor,
  HISTORY_TIME_TO_LIVE_NONE,
  isPlainName,
  LABEL_KEY,
  joinSettingKey,
  JUEL_LITERAL_WORDS,
  LISTENER_BINDING_KEYS,
  listenerEventsFor,
  namesACode,
  ON_TRIGGERS,
  OUTPUT_DIRECTION,
  parameterDirectionsFor,
  printName,
  PROCESS_BLOCK_RULE,
  PROCESS_HEADER_KEYS,
  PROPERTY_DIRECTION,
  RACE_TRIGGERS,
  RUN_ENGINE_KEYS,
  runSettingKey,
  SCRIPT_FORMAT_ALIASES,
  SCRIPT_RESOURCE_WORD,
  START_TRIGGERS,
  SIGNAL_THROW_KEYS,
  SIGNAL_THROW_TRIGGER,
  THROW_BINDING_KEYS,
  THROW_BINDING_TRIGGER,
  THROW_TRIGGERS,
  TIMER_PARTICLE_BY_KIND,
  TRIGGER_PAYLOAD,
  TYPE_BINDING_KEY,
  TYPE_BINDING_VALUES,
  VALUE_DOCUMENTATION_KEYS,
  VAR_TYPES,
  type EngineKey,
} from './vocabulary.js';

interface StructureForm {
  readonly label: string;
  readonly insertText: string;
}

const SCRIPT_LANGUAGES = [
  ...new Set(Object.values(SCRIPT_FORMAT_ALIASES)),
].join(',');

const declaredCodeChoices = (triggers: readonly string[]): string =>
  triggers.filter((word) => DECLARED_CODE_TRIGGERS.has(word)).join(',');

const subscriptionChoices = (triggers: readonly string[]): string =>
  triggers
    .filter((word) => namesACode(word) && !DECLARED_CODE_TRIGGERS.has(word))
    .join(',');

/** A code is written bare, a subscription name quoted. */
const triggerForms = (
  word: string,
  triggers: readonly string[],
  body = '',
): StructureForm[] => [
  {
    label: word,
    insertText:
      word + ' ${1|' + declaredCodeChoices(triggers) + '|}(${2:CODE})' + body,
  },
  {
    label: `${word} message`,
    insertText:
      word + ' ${1|' + subscriptionChoices(triggers) + '|}("${2:NAME}")' + body,
  },
];

/** A keyword absent here keeps Langium's bare-keyword item. */
const STRUCTURE_SNIPPETS: Readonly<
  Record<string, string | readonly StructureForm[]>
> = {
  process: 'process ${1:name} {\n\t$0\n}',
  var: 'var ${1:name}: ${2|' + VAR_TYPES.join(',') + '|}',
  start: 'start ${1:name}',
  end: 'end ${1:name}',
  user: 'user ${1:id}(assignee: "${2:user}")',
  service: 'service ${1:id}(class: "${2:com.example.Delegate}")',
  step: 'step ${1:id}',
  send: 'send ${1:id}(class: "${2:com.example.Delegate}")',
  receive: 'receive ${1:id}(message: "${2:MessageName}")',
  decide: 'decide ${1:id}(decision: "${2:decision-key}")',
  script: [
    {
      label: 'script',
      insertText: 'script ${1:id} ```${2|' + SCRIPT_LANGUAGES + '|}\n\t$0\n```',
    },
    {
      label: 'script from',
      insertText:
        'script ${1:id} ```${2|' +
        SCRIPT_LANGUAGES +
        '|}``` ' +
        SCRIPT_RESOURCE_WORD +
        ' "${3:classpath://}"',
    },
  ],
  if: 'if (${1:condition}) {\n\t$0\n}',
  while: 'while (${1:condition}) {\n\t$0\n}',
  do: 'do {\n\t$1\n} while (${2:condition})',
  parallel: [
    {
      label: 'parallel',
      insertText: 'parallel {\n\t{\n\t\t$1\n\t}\n\t{\n\t\t$2\n\t}\n}',
    },
    {
      label: 'parallel if',
      insertText:
        'parallel {\n\tif (${1:condition}) {\n\t\t$2\n\t}\n\telse {\n\t\t$3\n\t}\n}',
    },
  ],
  subprocess: 'subprocess ${1:id} {\n\t$0\n}',
  attempt: 'attempt ${1:id} {\n\t$0\n}',
  // Timer and condition are scaffolded at the trigger word.
  on: triggerForms('on', ON_TRIGGERS, ' {\n\t$0\n}'),
  throw: triggerForms('throw', THROW_TRIGGERS),
  emit: triggerForms('emit', EMIT_TRIGGERS),
  await: [
    {
      label: 'await',
      insertText:
        'await ${1|' + subscriptionChoices(CATCH_TRIGGERS) + '|}("${2:NAME}")',
    },
    {
      label: 'await any',
      insertText:
        'await {\n\t${1|' +
        subscriptionChoices(RACE_TRIGGERS) +
        '|}("${2:NAME}") {\n\t\t$3\n\t}\n\t${4|' +
        subscriptionChoices(RACE_TRIGGERS) +
        '|}("${5:OTHER}") {\n\t\t$6\n\t}\n}',
    },
  ],
  call: 'call ${1:id}(process: "${2:process-id}") {\n\tin ${3:input}\n\tout ${4:result}\n}',
  for: [
    { label: 'for each', insertText: 'for each ${1:item} in ${2:collection}' },
    { label: 'for', insertText: 'for ${1:3}' },
  ],
};

const ENGINE_VALUE_SNIPPETS: Readonly<Record<EngineKey, string>> = {
  asyncBefore: '${1|true,false|}',
  asyncAfter: '${1|true,false|}',
  exclusive: '${1|false,true|}',
  jobPriority: '${1:50}',
  retryCycle: '"${1:R3/PT10M}"',
};

const engineSnippets = (
  keyOf: (key: string) => string,
  keys: readonly EngineKey[] = ENGINE_KEYS,
): Record<string, string> =>
  Object.fromEntries(
    keys.map((key) => [
      keyOf(key),
      `${keyOf(key)}: ${ENGINE_VALUE_SNIPPETS[key]}`,
    ]),
  );

/**
 * Setting keys lex as plain IDs; the `\$` escapes keep an EL `${...}` from
 * opening a nested placeholder.
 */
const SETTING_SNIPPETS: Readonly<Record<string, string>> = {
  label: 'label: "${1:label}"',
  [joinSettingKey(LABEL_KEY)]: `${joinSettingKey(LABEL_KEY)}: "\${1:label}"`,
  documentation: 'documentation: "${1:documentation}"',
  variableName: 'variableName: "${1:variable}"',
  variableEvents: `variableEvents: "\${1|${CONDITIONAL_VARIABLE_EVENTS.join(',')}|}"`,
  ...Object.fromEntries(
    Object.values(VALUE_DOCUMENTATION_KEYS).map((key) => [
      key,
      `${key}: "\${1:documentation}"`,
    ]),
  ),
  ...engineSnippets((key) => key),
  ...engineSnippets(joinSettingKey),
  ...engineSnippets(
    runSettingKey,
    ENGINE_KEYS.filter((key) => RUN_ENGINE_KEYS.includes(runSettingKey(key))),
  ),
  assignee: 'assignee: "${1:user}"',
  formKey: 'formKey: "${1:form-key}"',
  formRef: 'formRef: "${1:form-id}"',
  candidateGroups: 'candidateGroups: "${1:group}"',
  candidateUsers: 'candidateUsers: "${1:user}"',
  dueDate: 'dueDate: "${1:\\${dateTime().plusDays(3)}}"',
  followUpDate: 'followUpDate: "${1:\\${dateTime().plusDays(1)}}"',
  priority: 'priority: ${1:50}',
  class: 'class: "${1:com.example.Delegate}"',
  expression: 'expression: "${1:\\${bean.method(execution)}}"',
  delegate: 'delegate: "${1:\\${beanName}}"',
  mapper: 'mapper: "${1:com.example.CallMapper}"',
  mapperDelegate: 'mapperDelegate: "${1:\\${callMapperBean}}"',
  [EXTERNAL_BINDING_KEY]: `${EXTERNAL_BINDING_KEY}: "\${1:topic-name}"`,
  [TYPE_BINDING_KEY]: `${TYPE_BINDING_KEY}: "\${1|${TYPE_BINDING_VALUES.join(',')}|}"`,
  [CONNECTOR_BINDING_KEY]: `${CONNECTOR_BINDING_KEY}: "\${1:http-connector}"`,
  taskPriority: 'taskPriority: ${1:50}',
  decision: 'decision: "${1:decision-key}"',
  mapDecisionResult:
    'mapDecisionResult: ${1|' + DECISION_RESULT_MAPPINGS.join(',') + '|}',
  message: 'message: "${1:MessageName}"',
  resultVariable: 'resultVariable: "${1:result}"',
  process: 'process: "${1:process-id}"',
  case: 'case: "${1:case-key}"',
  tenant: 'tenant: "${1:tenant-id}"',
  binding: 'binding: ${1|' + CALL_BINDING_VALUES.join(',') + '|}',
  version: 'version: ${1:1}',
  businessKey: 'businessKey: "${1:\\${execution.processBusinessKey}}"',
  // A signal throw is synchronous unless written, so only `true` is worth scaffolding.
  async: 'async: true',
  versionTag: 'versionTag: "${1:1.0.0}"',
  historyTimeToLive: 'historyTimeToLive: "${1:P30D}"',
  candidateStarterUsers: 'candidateStarterUsers: "${1:demo,manager}"',
  candidateStarterGroups: 'candidateStarterGroups: "${1:adjusters}"',
  isStartableInTasklist: 'isStartableInTasklist: ${1|false,true|}',
  initiator: 'initiator: "${1:starter}"',
  // The form flags are on while written, so neither scaffolds a choice.
  required: 'required: true',
  readonly: 'readonly: true',
  min: 'min: ${1:0}',
  max: 'max: ${1:100}',
  minlength: 'minlength: ${1:1}',
  maxlength: 'maxlength: ${1:80}',
  validator: 'validator: "${1:com.example.Validator}"',
  pattern: 'pattern: "${1:dd/MM/yyyy}"',
};

/** A catch binding names a variable, so it is bare, unlike a receive task's quoted `message`. */
const CATCH_BINDING_SNIPPETS: Readonly<Record<string, string>> = {
  [EVENT_CODE_FIELD]: `${EVENT_CODE_FIELD}: \${1:code}`,
  [EVENT_MESSAGE_FIELD]: `${EVENT_MESSAGE_FIELD}: \${1:message}`,
};

/** A form field's business key is a flag, unlike a call's, which is a value. */
const FORM_FIELD_SNIPPETS: Readonly<Record<string, string>> = {
  ...SETTING_SNIPPETS,
  [BUSINESS_KEY_FIELD_KEY]: `${BUSINESS_KEY_FIELD_KEY}: true`,
};

/** `readable` and `writable` default to true, so only `false` changes anything. */
const FORM_PROPERTY_SNIPPETS: Readonly<Record<string, string>> = {
  ...SETTING_SNIPPETS,
  readable: 'readable: false',
  writable: 'writable: false',
  variable: 'variable: "${1:name}"',
  expression: 'expression: "${1:#{bean.value}}"',
};

/** A form field's `property` and value lines have no slot on a form property. */
const inFormProperties = (field: AstNode): boolean =>
  isFormBlock(field.$container) &&
  field.$container.kind === FORM_PROPERTIES_WORD;

const DECLARATION_FIELD_SNIPPETS: Readonly<Record<string, string>> = {
  [EVENT_CODE_FIELD]: `${EVENT_CODE_FIELD}: "\${1:code}"`,
  [EVENT_MESSAGE_FIELD]: `${EVENT_MESSAGE_FIELD}: "\${1:message}"`,
};

const settingForms = (
  keys: readonly string[],
  snippets: Readonly<Record<string, string>> = SETTING_SNIPPETS,
): StructureForm[] =>
  keys.map((key) => ({ label: key, insertText: snippets[key] }));

const SETTING_VALUE_CHOICES: Readonly<Record<string, readonly string[]>> = {
  [TYPE_BINDING_KEY]: TYPE_BINDING_VALUES.map((value) => `"${value}"`),
  binding: CALL_BINDING_VALUES,
  historyTimeToLive: [HISTORY_TIME_TO_LIVE_NONE],
  mapDecisionResult: DECISION_RESULT_MAPPINGS,
};

const LITERAL_WORDS: ReadonlySet<string> = new Set(JUEL_LITERAL_WORDS);

/** `null` has a rule of its own. */
const BOOLEAN_LITERAL_RULE = LiteralBool.$type;

/** A duration is the bare payload, so only the date and cycle keys are offered. */
const TIMER_KEY_SNIPPETS: Readonly<Record<string, string>> = {
  [TIMER_PARTICLE_BY_KIND.date]: `${TIMER_PARTICLE_BY_KIND.date}: "\${1:2026-08-01T09:00:00}"`,
  [TIMER_PARTICLE_BY_KIND.cycle]: `${TIMER_PARTICLE_BY_KIND.cycle}: "\${1:R/PT10M}"`,
};

const timerKeyForms = (node: AstNode): StructureForm[] =>
  triggerWordOf(node) === 'timer'
    ? settingForms(Object.keys(TIMER_KEY_SNIPPETS), TIMER_KEY_SNIPPETS)
    : [];

function catchBindingForms(node: AstNode): StructureForm[] {
  if (
    !isOnHandler(node) ||
    TRIGGER_PAYLOAD[node.trigger]?.parens !== 'bindings'
  )
    return [];
  return settingForms(
    eventBindingFieldsFor(node.trigger),
    CATCH_BINDING_SNIPPETS,
  );
}

const itemsOf = (owner: AstNode): ParenItem[] =>
  (owner as { items?: ParenItem[] }).items ?? [];

/** A throw or emit must name its code even where a handler of that trigger may catch every code; a message needs no name. */
function payloadRequired(owner: AstNode): boolean {
  const trigger = triggerWordOf(owner);
  if (trigger === undefined) return false;
  const rule = TRIGGER_PAYLOAD[trigger];
  if (
    (isThrowStatement(owner) || isEmitStatement(owner)) &&
    NAMELESS_RAISE_TRIGGERS.has(trigger)
  ) {
    return false;
  }
  return (
    rule !== undefined &&
    (rule.code === 'required' ||
      rule.timer ||
      rule.parens === 'condition' ||
      ((isThrowStatement(owner) || isEmitStatement(owner)) &&
        namesACode(trigger)))
  );
}

/**
 * Compared with the caret's token, not the caret, so a word being typed at the
 * slot is that slot.
 */
function payloadWritten(owner: AstNode, context: CompletionContext): boolean {
  const items = itemsOf(owner);
  const payload =
    payloadItemOf(items) ??
    conditionPayloadOf(items) ??
    timerParticleOf(items)?.node;
  return (
    payload?.$cstNode !== undefined &&
    payload.$cstNode.end <= context.tokenOffset
  );
}

const payloadOpen = (owner: AstNode, context: CompletionContext): boolean =>
  payloadRequired(owner) && !payloadWritten(owner, context);

function conditionSlotOpen(context: CompletionContext): boolean {
  const owner = owningElement(context);
  if (owner === undefined) return false;
  const trigger = triggerWordOf(owner);
  return (
    trigger !== undefined &&
    TRIGGER_PAYLOAD[trigger]?.parens === 'condition' &&
    !payloadWritten(owner, context)
  );
}

/**
 * The items written inside the parentheses that hold a condition when the
 * caret is there, where the validator accepts the condition's documentation
 * alone.
 */
function conditionItemsAt(context: CompletionContext): ParenItem[] | undefined {
  for (
    let node: AstNode | undefined = context.node;
    node;
    node = node.$container
  ) {
    const owner = node as {
      condition?: AstNode;
      conditionItems?: ParenItem[];
      completion?: AstNode;
      completionItems?: ParenItem[];
    };
    for (const [value, items] of [
      [owner.condition, owner.conditionItems],
      [owner.completion, owner.completionItems],
    ] as const) {
      const start = value?.$cstNode?.end;
      if (items === undefined || start === undefined) continue;
      const close = GrammarUtils.findNodesForKeyword(node.$cstNode, ')').find(
        (paren) => paren.offset >= start,
      );
      if (
        close !== undefined &&
        context.offset > start &&
        context.offset <= close.offset
      ) {
        return items;
      }
    }
  }
  return undefined;
}

function conditionItemForms(items: ParenItem[]): StructureForm[] {
  const key = VALUE_DOCUMENTATION_KEYS.condition;
  return settingsOf(items).some((setting) => setting.key === key)
    ? []
    : settingForms([key]);
}

/** The only flag any rule lists is the handler's `alongside`. */
function flagWordsFor(node: AstNode): readonly string[] {
  const trigger = triggerWordOf(node);
  return trigger !== undefined && TRIGGER_PAYLOAD[trigger]?.alongside
    ? (attributeBlockRuleOf(node)?.flags ?? [])
    : [];
}

/** `undefined` where `node` has no parens of its own, which `owningElement` keys on. */
/** Every declaration setting is text, a quoted string scaffolded with its own name. */
const DECLARATION_SNIPPETS: Readonly<Record<string, string>> =
  Object.fromEntries(
    VARIABLE_DECLARATION_KEYS.map((key) => [key, `${key}: "\${1:${key}}"`]),
  );

function settingFormsFor(node: AstNode): StructureForm[] | undefined {
  if (isProcess(node)) {
    return settingForms(PROCESS_HEADER_KEYS);
  }
  // A process variable takes no settings.
  if (isVarDecl(node)) {
    return isProcess(node.$container)
      ? []
      : settingForms(VARIABLE_DECLARATION_KEYS, DECLARATION_SNIPPETS);
  }
  if (isListener(node)) {
    return settingForms([
      ...LISTENER_BINDING_KEYS,
      ...(node.event === 'timeout' ? [VALUE_DOCUMENTATION_KEYS.timer] : []),
    ]);
  }
  if (isFormField(node)) {
    return inFormProperties(node)
      ? settingForms(FORM_PROPERTY_SETTING_KEYS, FORM_PROPERTY_SNIPPETS)
      : settingForms(FORM_FIELD_SETTING_KEYS, FORM_FIELD_SNIPPETS);
  }
  if (isCodeDecl(node)) {
    return settingForms(
      eventBindingFieldsFor(node.kind),
      DECLARATION_FIELD_SNIPPETS,
    );
  }
  const gateway = gatewayStatementRuleOf(node);
  if (gateway) {
    return settingForms([
      ...GATEWAY_HEAD_KEYS.filter((key) => !gateway.refuses.includes(key)),
      ...(gateway.join ? GATEWAY_JOIN_KEYS : []),
    ]);
  }
  const rule = attributeBlockRuleOf(node);
  if (!rule) return undefined;
  // The implementation bindings belong to a thrown or emitted message alone,
  // the payload settings to a thrown or emitted signal.
  const own =
    isThrowStatement(node) || isEmitStatement(node)
      ? node.trigger === THROW_BINDING_TRIGGER
        ? THROW_BINDING_KEYS
        : node.trigger === SIGNAL_THROW_TRIGGER
          ? SIGNAL_THROW_KEYS
          : []
      : rule.own;
  return [
    ...catchBindingForms(node),
    ...settingForms([
      ...own,
      ...ENGINE_KEYS,
      ...(rule.repeats && isRepeated(node) ? RUN_ENGINE_KEYS : []),
      ...valueDocumentationKeysOf(node),
    ]),
  ];
}

/** Offered only beside the value each documents. */
function valueDocumentationKeysOf(node: AstNode): string[] {
  const trigger = triggerWordOf(node);
  const payloadKey =
    trigger === undefined ? undefined : payloadDocumentationKeyOf(trigger);
  const clause = node as { cardinality?: unknown; element?: string };
  return [
    ...(payloadKey === undefined ? [] : [payloadKey]),
    ...(trigger === 'condition' ? CONDITION_TRIGGER_KEYS : []),
    ...(clause.cardinality === undefined
      ? []
      : [VALUE_DOCUMENTATION_KEYS.count]),
    ...(clause.element === undefined ? [] : [VALUE_DOCUMENTATION_KEYS.each]),
  ];
}

const writtenKeysOf = (owner: AstNode): ReadonlySet<string> =>
  new Set(settingsOf(itemsOf(owner)).map((setting) => setting.key));

function bindsAField(owner: AstNode): boolean {
  if (isListener(owner) && owner.body !== undefined) return false;
  const keys = writtenKeysOf(owner);
  return FIELD_BINDING_KEYS.some((key) => keys.has(key));
}

/** Its worker reads property lines and mappings. */
const bindsATopic = (owner: AstNode): boolean =>
  writtenKeysOf(owner).has(EXTERNAL_BINDING_KEY);

/** The Connect plug-in reads request and response lines off it. */
const bindsAConnector = (owner: AstNode): boolean =>
  writtenKeysOf(owner).has(CONNECTOR_BINDING_KEY);

const mappingOffered = (owner: AstNode): boolean =>
  (attributeBlockRuleOf(owner)?.externalExtras ?? false) && bindsATopic(owner);

/**
 * A listener's block holds fields and a form field's properties alone, so
 * neither has a rule row.
 */
function parameterDirectionsOf(owner: AstNode): readonly string[] {
  if (isListener(owner)) {
    return bindsAField(owner) ? [FIELD_DIRECTION] : [];
  }
  if (isFormField(owner)) {
    return inFormProperties(owner) ? [] : [PROPERTY_DIRECTION];
  }
  const rule = attributeBlockRuleOf(owner);
  if (!rule) return [];
  return parameterDirectionsFor(rule).filter((direction) =>
    direction === FIELD_DIRECTION
      ? bindsAField(owner)
      : direction === PROPERTY_DIRECTION
        ? bindsATopic(owner)
        : CONNECTOR_DIRECTIONS.includes(direction)
          ? bindsAConnector(owner)
          : true,
  );
}

/** `Block` parses a parameter as readily as a member block, but in a body it belongs to nothing. */
const inBodyOf = (owner: AstNode, context: CompletionContext): boolean =>
  AstUtils.getContainerOfType(context.node, isBlock)?.$container === owner;

/** Not `isVariableUse`: with nothing after the colon the recovered tree has no `Setting`. */
function valueSlotReadsVariable(owner: AstNode, key: string): boolean {
  return (
    !NON_VARIABLE_ATTR_KEYS.has(key) &&
    !BOOLEAN_SETTING_KEYS.has(key) &&
    !isFormField(owner) &&
    !isStructuralParenKey(owner, key) &&
    !isCodeDecl(owner)
  );
}

/** Mirrors the stand-in Langium's default builds for an untyped reference. */
const referenceStandInAt = (node: AstNode): VarRef => ({
  $type: 'VarRef',
  $container: node as VarRef['$container'],
  $containerProperty: 'ref',
  ref: { $refText: '', ref: undefined },
  accessors: [],
});

/** A mapping with nothing after its head word leaves no node. */
const wordBefore = (context: CompletionContext): string | undefined =>
  /(\w+)\s*$/.exec(
    context.textDocument.getText().slice(0, context.tokenOffset),
  )?.[1];

/** A brace the recovery inserted leaves no leaf. */
function closesWithBrace(cst: CstNode): boolean {
  const last = isCompositeCstNode(cst) ? cst.content.at(-1) : undefined;
  return last !== undefined && isLeafCstNode(last) && last.text === '}';
}

/**
 * At `on |` the recovery closes the enclosing block early and hangs the
 * handler on the process, so the block is read off the CST and counts as open
 * past its end.
 */
function innermostOpenBlockAt(context: CompletionContext): Block | undefined {
  return AstUtils.streamAst(context.document.parseResult.value)
    .filter(isBlock)
    .filter((block) => {
      const cst = block.$cstNode;
      return (
        cst !== undefined &&
        cst.offset < context.offset &&
        (cst.end > context.offset || !closesWithBrace(cst))
      );
    })
    .toArray()
    .at(-1);
}

/**
 * The gateway statement whose listener lines the caret stands among: before
 * the first branch in `parallel` and race braces, in the member block of an
 * `if`, `while` or `do`. Read off the whole document, since the caret's tokens
 * alone cannot tell a member block from the body; the innermost statement
 * wins.
 */
function gatewayListenerPositionAt(
  context: CompletionContext,
): AstNode | undefined {
  const offset = context.offset;
  return AstUtils.streamAst(context.document.parseResult.value)
    .filter((node) => {
      if (gatewayStatementRuleOf(node) === undefined) return false;
      const braces = ownBraces(node);
      const open = braces.find((brace) => brace.text === '{');
      if (open === undefined || open.offset >= offset) return false;
      const end =
        isParallelStatement(node) || isRaceStatement(node)
          ? node.branches[0]?.$cstNode?.offset
          : braces.find((brace) => brace.text === '}')?.offset;
      return end === undefined || offset <= end;
    })
    .toArray()
    .at(-1);
}

/**
 * At `on |` in the first block after an `if`, `while` or `do` head the
 * recovery ends that block before the handler and hangs the handler after the
 * statement. The block may still be the member block or the body, unless it
 * already holds a listener, which no body takes.
 */
function gatewayOpeningBefore(
  handler: OnHandler,
): { gateway: AstNode; certain: boolean } | undefined {
  const previous = previousSibling(handler);
  const block = isIfStatement(previous)
    ? previous.then
    : isWhileStatement(previous) || isDoWhileStatement(previous)
      ? previous.body
      : undefined;
  return block?.$cstNode !== undefined &&
    !closesWithBrace(block.$cstNode) &&
    block.statements.length === 0
    ? { gateway: previous as AstNode, certain: block.listeners.length > 0 }
    : undefined;
}

function previousSibling(handler: OnHandler): unknown {
  const siblings = (handler.$container as unknown as Record<string, unknown>)[
    handler.$containerProperty!
  ];
  return Array.isArray(siblings)
    ? (siblings[siblings.indexOf(handler) - 1] as unknown)
    : undefined;
}

/** The braces among a node's own tokens, not those of a node inside it. */
const ownBraces = (node: AstNode): CstNode[] =>
  node.$cstNode === undefined
    ? []
    : CstUtils.streamCst(node.$cstNode)
        .filter(
          (cst) =>
            isLeafCstNode(cst) &&
            cst.astNode === node &&
            (cst.text === '{' || cst.text === '}'),
        )
        .toArray();

/**
 * With only `on` typed the parser has no second token to tell a process
 * listener from a handler and reads a handler, so the listener events are
 * offered where a listener may stand: ahead of the process's first statement.
 */
function opensProcessBody(handler: OnHandler): boolean {
  const process = handler.$container;
  return isProcess(process) && process.body[0] === handler;
}

/**
 * As at the process head, a take listener may stand here, on the flow into the
 * branch. In an unclosed branch the recovery ends the block before the handler
 * and hangs the handler after the statement, as {@link gatewayOpeningBefore}
 * describes, so an empty unclosed last block before it counts too.
 */
function opensBranchBlock(handler: OnHandler): boolean {
  const container = handler.$container;
  if (isBlock(container)) {
    return (
      isGatewayBranchBlock(container) && container.statements[0] === handler
    );
  }
  const block = lastBranchBlockOf(previousSibling(handler));
  return (
    block?.$cstNode !== undefined &&
    !closesWithBrace(block.$cstNode) &&
    block.statements.length === 0
  );
}

function lastBranchBlockOf(stmt: unknown): Block | undefined {
  if (isIfStatement(stmt)) {
    return stmt.elseBlock ?? stmt.elseIfs.at(-1)?.body ?? stmt.then;
  }
  if (isWhileStatement(stmt) || isDoWhileStatement(stmt)) return stmt.body;
  return isParallelStatement(stmt) ? stmt.branches.at(-1)?.body : undefined;
}

/**
 * Host-less, `compensation` belongs in a subprocess; hosted, `cancel` only on a
 * transaction and no undo block on an undo step. An unresolved host keeps the
 * whole list.
 */
function handlerTriggerWords(
  handler: OnHandler,
  words: readonly string[],
  context: CompletionContext,
): readonly string[] {
  if (handler.host === undefined) {
    const inSubProcess = isSubProcess(
      innermostOpenBlockAt(context)?.$container,
    );
    return HANDLER_START_TRIGGERS.filter(
      (word) => word !== 'compensation' || inSubProcess,
    );
  }
  const host = handler.host.ref;
  if (host === undefined) return words;
  return BOUNDARY_TRIGGERS.filter(
    (word) =>
      (word !== 'compensation' || !(isUndoStep(host) || isOnHandler(host))) &&
      (word !== 'cancel' || isAttemptBlock(host)) &&
      (word !== 'escalation' || isEscalationLegalHost(host)),
  );
}

/**
 * Tells apart two rules writing one word, which the caret's node cannot after a
 * finished construct.
 */
function ruleNameOf(node: AstNode): string | undefined {
  return AstUtils.getContainerOfType(node, GrammarAST.isParserRule)?.name;
}

const opensAHandler = (context: CompletionContext): boolean =>
  context.features.some(
    ({ feature }) =>
      GrammarAST.isKeyword(feature) &&
      feature.value === 'on' &&
      ruleNameOf(feature) === OnHandler.$type,
  );

/** Named by rule, since a datatype rule has no `$type` and `MapKey` assigns `key` too. */
export const SETTING_KEY_RULE = 'ParenKey';

export const FLAG_WORD_RULE = 'FlagWord';

const atParenItemStart = (context: CompletionContext): boolean =>
  context.features.some(
    (next) => ruleNameOf(next.feature) === SETTING_KEY_RULE,
  );

/**
 * At `key: |` the parser recovers the key as a bare value and drops the colon,
 * so the colon is read off the text.
 */
function settingKeyAt(context: CompletionContext): string | undefined {
  const node = context.node;
  const setting = AstUtils.getContainerOfType(node, isSetting);
  if (setting !== undefined) return setting.key;
  if (
    !isVarRef(node) ||
    !isParenValue(node.$container) ||
    node.$cstNode === undefined
  ) {
    return undefined;
  }
  const between = context.textDocument
    .getText()
    .slice(node.$cstNode.end, context.offset);
  return between.trim() === ':' ? node.ref.$refText : undefined;
}

/**
 * The caret's node is the element only while its parens are empty, so the walk
 * climbs to the first element enclosing the caret; unclosed parens enclose
 * nothing, so the innermost stands in.
 */
function owningElement(context: CompletionContext): AstNode | undefined {
  let innermost: AstNode | undefined;
  for (
    let node: AstNode | undefined = context.node;
    node;
    node = node.$container
  ) {
    if (settingFormsFor(node) === undefined) {
      continue;
    }
    if ((node.$cstNode?.end ?? 0) > context.offset) {
      return node;
    }
    innermost ??= node;
  }
  return innermost;
}

const TRIGGER_PAYLOAD_SNIPPETS: Readonly<
  Record<string, { insertText: string; detail: string }>
> = {
  timer: {
    insertText: 'timer("${1:PT1H}")',
    detail: 'a scheduled or relative deadline',
  },
  condition: {
    insertText: 'condition(${1:amount > 100})',
    detail: 'a data-change watchdog',
  },
};

const STATEMENT_TRIGGERS: Readonly<
  Record<
    string,
    {
      words: readonly string[];
      details?: Readonly<Record<string, string>>;
    }
  >
> = {
  OnHandler: {
    words: ON_TRIGGERS,
    details: { compensation: 'the undo block of this subprocess or step' },
  },
  ThrowStatement: {
    words: THROW_TRIGGERS,
    details: {
      compensation: "undo this scope's completed work, then end this path",
    },
  },
  EmitStatement: {
    words: EMIT_TRIGGERS,
    details: {
      compensation: "undo this scope's completed work, then continue",
      link: "jump to the 'await link' of the same name",
    },
  },
  IntermediateCatchEvent: {
    words: CATCH_TRIGGERS,
    details: { link: "the target of an 'emit link' of the same name" },
  },
  RaceBranch: { words: RACE_TRIGGERS },
  StartEvent: { words: START_TRIGGERS },
  EndEvent: {
    words: END_TRIGGERS,
    details: {
      terminate: 'stop every running path in this scope',
      cancel: 'give up the surrounding attempt block',
    },
  },
};

/** The header declarations open with a soft word, so no keyword path offers them. */
const CODE_DECLARATION_FORMS: readonly (StructureForm & { detail: string })[] =
  [...DECLARED_CODE_TRIGGERS].map((kind) => ({
    label: kind,
    detail: `declare an ${kind} code`,
    insertText:
      `${kind} \${1:NAME}` +
      (TRIGGER_PAYLOAD[kind]?.message ? '(message: "${2:message}")' : ''),
  }));

const STRUCTURE_DETAILS: Readonly<Record<string, string>> = {
  call: 'call another process like a function',
  for: 'how often the preceding step runs',
};

const DIRECTION_DETAILS: Readonly<Record<string, string>> = {
  [INPUT_DIRECTION]: 'a value handed to this step',
  [OUTPUT_DIRECTION]: 'a value this step hands back',
  [FIELD_DIRECTION]:
    'a value injected into the class, delegate, or built-in behaviour this step names',
  [PROPERTY_DIRECTION]:
    'a value Tasklist or a worker reads off the step, never a variable',
  [REQUEST_DIRECTION]:
    "a value sent with the connector's request, never a variable",
  [RESPONSE_DIRECTION]: "a variable set from the connector's response",
};

/**
 * A field lowers to `stringValue` or an expression and a property to `value`,
 * so both are quoted.
 */
const DIRECTION_VALUES: Readonly<Record<string, string>> = {
  [FIELD_DIRECTION]: '"${2:value}"',
  [PROPERTY_DIRECTION]: '"${2:value}"',
};

export class BpmnScriptCompletionProvider extends DefaultCompletionProvider {
  private readonly variables: VariableSymbolProvider;

  constructor(services: BpmnScriptServices) {
    super(services);
    this.variables = services.references.VariableSymbolProvider;
  }

  protected override completionFor(
    context: CompletionContext,
    next: NextFeature,
    acceptor: CompletionAcceptor,
  ): MaybePromise<void> {
    const owner = owningElement(context);
    if (
      next.property === 'key' &&
      ruleNameOf(next.feature) === SETTING_KEY_RULE &&
      owner
    ) {
      // Until a required payload is written only it is offered; a timer's date
      // and cycle keys are that payload.
      const conditionItems = conditionItemsAt(context);
      const forms =
        conditionItems !== undefined
          ? conditionItemForms(conditionItems)
          : payloadOpen(owner, context)
            ? timerKeyForms(owner)
            : (settingFormsFor(owner) ?? []);
      for (const form of forms) {
        this.acceptSnippet(context, acceptor, {
          ...form,
          detail: 'BPMNscript setting',
        });
      }
      return;
    }
    // A form field's type admits any word; offer the form types instead of the grammar's var types.
    const typedField = AstUtils.getContainerOfType(context.node, isFormField);
    if (next.property === 'type' && typedField) {
      if (!GrammarAST.isKeyword(next.feature)) {
        this.acceptWords(
          context,
          acceptor,
          inFormProperties(typedField)
            ? [...FORM_FIELD_TYPES, FORM_PROPERTY_UNTYPED]
            : FORM_FIELD_TYPES,
          'BPMNscript form type',
        );
      }
      return;
    }
    if (next.property === 'kind' && isFormBlock(context.node)) {
      this.acceptWords(
        context,
        acceptor,
        [FORM_PROPERTIES_WORD],
        'BPMNscript form kind',
      );
      return;
    }
    if (GrammarAST.isCrossReference(next.feature)) {
      if (atParenItemStart(context)) {
        // A second unkeyed value is refused.
        if (owner && payloadWritten(owner, context)) return;
      } else {
        const key = settingKeyAt(context);
        const choices =
          key === undefined ? undefined : SETTING_VALUE_CHOICES[key];
        if (choices) {
          this.acceptWords(
            context,
            acceptor,
            choices,
            'BPMNscript setting value',
          );
          return;
        }
      }
    }
    if (
      next.property === 'direction' &&
      !GrammarAST.isKeyword(next.feature) &&
      owner
    ) {
      const directions = inBodyOf(owner, context)
        ? []
        : parameterDirectionsOf(owner);
      if (directions.length > 0) {
        this.acceptParameterDirections(context, acceptor, directions);
        return;
      }
    }
    if (next.property === 'event' && owner) {
      this.acceptListenerEvents(
        context,
        acceptor,
        gatewayListenerPositionAt(context) ?? owner,
      );
      return;
    }
    if (next.property === 'fail') {
      this.acceptWords(
        context,
        acceptor,
        [ELSE_FAIL_WORD],
        'stop the run with an error when no condition holds',
      );
      return;
    }
    if (next.property === 'kind' && next.type === CodeDecl.$type) {
      for (const form of CODE_DECLARATION_FORMS) {
        this.acceptSnippet(context, acceptor, form);
      }
      return;
    }
    if (next.property === 'trigger' && next.type === ErrorMapping.$type) {
      if (owner && mappingOffered(owner)) {
        this.acceptSnippet(context, acceptor, {
          label: ERROR_MAPPING_HEAD,
          detail: 'raise a declared error when a reported failure matches',
          insertText: `${ERROR_MAPPING_HEAD} \${1:CODE} ${ERROR_MAPPING_WHEN} \${2:condition}`,
        });
      }
      return;
    }
    // While a keyword still opens several shapes the caret's node is the shared
    // rule, so the next feature decides.
    const nodeType = next.type ?? context.node?.$type;
    if (next.property === 'trigger' && nodeType) {
      const triggers = STATEMENT_TRIGGERS[nodeType];
      if (triggers) {
        if (isOnHandler(context.node)) {
          const gateway = gatewayListenerPositionAt(context);
          // No handler stands among a gateway's listener lines.
          if (gateway) {
            this.acceptListenerEvents(context, acceptor, gateway);
            return;
          }
          const opening = gatewayOpeningBefore(context.node);
          if (opening) {
            this.acceptListenerEvents(context, acceptor, opening.gateway);
            if (opening.certain) return;
          }
          if (opensBranchBlock(context.node)) {
            this.acceptListenerEventWords(context, acceptor, [
              FLOW_LISTENER_EVENT,
            ]);
          } else if (opensProcessBody(context.node)) {
            this.acceptListenerEvents(
              context,
              acceptor,
              context.node.$container,
            );
          }
        }
        const words = isOnHandler(context.node)
          ? handlerTriggerWords(context.node, triggers.words, context)
          : triggers.words;
        this.acceptEventWords(context, acceptor, words, triggers.details);
        return;
      }
    }
    return super.completionFor(context, next, acceptor);
  }

  /**
   * A host resolves against every named statement so the validator can explain
   * a bad one; only activities and named event handlers are offered.
   */
  protected override getReferenceCandidates(
    refInfo: ReferenceInfo,
    context: CompletionContext,
  ): Stream<AstNodeDescription> {
    // In a block body a bare `on Ins` parses as a `Listener`, so key on the property.
    if (refInfo.property !== 'host') {
      return super.getReferenceCandidates(refInfo, context);
    }
    // The recovery hangs a trigger-less handler on the process, so read the
    // scope where it was typed.
    const placed: ReferenceInfo = {
      ...refInfo,
      container: {
        $type: OnHandler.$type,
        $container:
          innermostOpenBlockAt(context) ?? refInfo.container.$container,
      },
    };
    return super
      .getReferenceCandidates(placed, context)
      .filter(
        (candidate) =>
          isStatement(candidate.node) && isBoundaryHost(candidate.node),
      );
  }

  /** A name the plain form cannot spell is offered as written, in backticks. */
  protected override createReferenceCompletionItem(
    nodeDescription: AstNodeDescription,
    refInfo: ReferenceInfo,
    context: CompletionContext,
  ): CompletionValueItem {
    return {
      ...super.createReferenceCompletionItem(nodeDescription, refInfo, context),
      label: printName(nodeDescription.name),
    };
  }

  protected override completionForCrossReference(
    context: CompletionContext,
    next: NextFeature<GrammarAST.CrossReference>,
    acceptor: CompletionAcceptor,
  ): MaybePromise<void> {
    if (next.type === ErrorMapping.$type && next.property === 'code') {
      // Not `owningElement`: with only the head word written the member block
      // is dropped from the CST.
      let owner = context.node;
      while (owner !== undefined && attributeBlockRuleOf(owner) === undefined) {
        owner = owner.$container;
      }
      if (
        owner !== undefined &&
        mappingOffered(owner) &&
        wordBefore(context) === ERROR_MAPPING_HEAD
      ) {
        this.acceptMappingCodes(context, acceptor);
      }
      return;
    }
    if (
      next.type === VarRef.$type &&
      next.property === 'ref' &&
      this.variablesOffered(context)
    ) {
      this.acceptVariables(context, acceptor);
      return;
    }
    return super.completionForCrossReference(context, next, acceptor);
  }

  /**
   * Neither the default's stand-in nor the parsed mapping holds the head word
   * yet, so it is supplied.
   */
  private acceptMappingCodes(
    context: CompletionContext,
    acceptor: CompletionAcceptor,
  ): void {
    const standIn: AstNode & { trigger: string } = {
      $type: ErrorMapping.$type,
      $container: context.node,
      $containerProperty: 'code',
      trigger: ERROR_MAPPING_HEAD,
    };
    const refInfo: ReferenceInfo = {
      reference: { $refText: '', ref: undefined },
      container: standIn,
      property: 'code',
    };
    for (const candidate of this.getReferenceCandidates(refInfo, context)) {
      acceptor(
        context,
        this.createReferenceCompletionItem(candidate, refInfo, context),
      );
    }
  }

  private variablesOffered(context: CompletionContext): boolean {
    if (atParenItemStart(context)) return conditionSlotOpen(context);
    const key = settingKeyAt(context);
    if (key !== undefined) {
      const owner = owningElement(context);
      return owner !== undefined && valueSlotReadsVariable(owner, key);
    }
    return (
      context.node !== undefined &&
      isVariableUse(referenceStandInAt(context.node))
    );
  }

  private acceptVariables(
    context: CompletionContext,
    acceptor: CompletionAcceptor,
  ): void {
    const process = AstUtils.getContainerOfType(context.node, isProcess);
    if (process === undefined) return;
    for (const { name, type } of this.variables.collect(process).values()) {
      // An expression reads a variable by its plain name; backticks do not.
      if (!isPlainName(name)) continue;
      acceptor(context, {
        label: name,
        kind: CompletionItemKind.Variable,
        detail: type,
        sortText: '0',
      });
    }
  }

  private acceptWords(
    context: CompletionContext,
    acceptor: CompletionAcceptor,
    words: readonly string[],
    detail: string,
  ): void {
    for (const word of words) {
      acceptor(context, {
        label: word,
        kind: CompletionItemKind.Keyword,
        detail,
        sortText: '1',
      });
    }
  }

  private acceptSnippet(
    context: CompletionContext,
    acceptor: CompletionAcceptor,
    item: StructureForm & { detail: string },
  ): void {
    acceptor(context, {
      ...item,
      kind: CompletionItemKind.Snippet,
      insertTextFormat: InsertTextFormat.Snippet,
      sortText: '1',
    });
  }

  private literalWordOffered(
    context: CompletionContext,
    boolean: boolean,
  ): boolean {
    if (atParenItemStart(context)) {
      return boolean && conditionSlotOpen(context);
    }
    const key = settingKeyAt(context);
    return key === undefined || (boolean && BOOLEAN_SETTING_KEYS.has(key));
  }

  private acceptEventWords(
    context: CompletionContext,
    acceptor: CompletionAcceptor,
    words: readonly string[],
    detailOverrides?: Readonly<Record<string, string>>,
  ): void {
    for (const word of words) {
      const payload = TRIGGER_PAYLOAD_SNIPPETS[word];
      acceptor(context, {
        label: word,
        kind: payload ? CompletionItemKind.Snippet : CompletionItemKind.Keyword,
        detail:
          detailOverrides?.[word] ?? payload?.detail ?? 'BPMNscript event word',
        ...(payload && {
          insertText: payload.insertText,
          insertTextFormat: InsertTextFormat.Snippet,
        }),
        sortText: '1',
      });
    }
  }

  private acceptParameterDirections(
    context: CompletionContext,
    acceptor: CompletionAcceptor,
    directions: readonly string[],
  ): void {
    for (const direction of directions) {
      const value = DIRECTION_VALUES[direction] ?? '${2:value}';
      this.acceptSnippet(context, acceptor, {
        label: direction,
        detail: DIRECTION_DETAILS[direction],
        insertText: `${direction} \${1:name} = ${value}`,
      });
    }
  }

  private acceptListenerEvents(
    context: CompletionContext,
    acceptor: CompletionAcceptor,
    owner: AstNode,
  ): void {
    const host = isListener(owner) ? owner.$container : owner;
    const gateway = host && gatewayStatementRuleOf(host);
    const rule = isProcess(host)
      ? PROCESS_BLOCK_RULE
      : host && attributeBlockRuleOf(host);
    const events = gateway
      ? gatewayListenerEventsFor(gateway)
      : rule && [
          ...listenerEventsFor(rule),
          ...(!isProcess(host) && hasLeavingFlow(host as AttributeOwner)
            ? [FLOW_LISTENER_EVENT]
            : []),
        ];
    this.acceptListenerEventWords(context, acceptor, events ?? []);
  }

  private acceptListenerEventWords(
    context: CompletionContext,
    acceptor: CompletionAcceptor,
    events: readonly string[],
  ): void {
    for (const event of events) {
      // A listener's timer clause precedes its settings, so the tab stops swap on `timeout`.
      const timer = event === 'timeout' ? ' after "${1:PT1H}"' : '';
      const binding = event === 'timeout' ? '${2:' : '${1:';
      this.acceptSnippet(context, acceptor, {
        label: event,
        detail: 'BPMNscript listener event',
        insertText: `${event}${timer}(class: "${binding}com.example.Listener}")`,
      });
    }
  }

  private acceptGatewayListenerKeyword(
    context: CompletionContext,
    acceptor: CompletionAcceptor,
    gateway: AstNode,
  ): void {
    this.acceptListenerKeyword(
      context,
      acceptor,
      "run code when this statement's gateway starts or ends",
      gatewayListenerEventsFor(gatewayStatementRuleOf(gateway)!),
    );
  }

  private acceptListenerKeyword(
    context: CompletionContext,
    acceptor: CompletionAcceptor,
    detail: string,
    events: readonly string[],
  ): void {
    this.acceptSnippet(context, acceptor, {
      label: 'on',
      detail,
      insertText:
        'on ${1|' + events.join(',') + '|}(class: "${2:com.example.Listener}")',
    });
  }

  protected override completionForKeyword(
    context: CompletionContext,
    keyword: GrammarAST.Keyword,
    acceptor: CompletionAcceptor,
  ): void {
    if (keyword.value === 'on') {
      const gateway = gatewayListenerPositionAt(context);
      if (gateway)
        this.acceptGatewayListenerKeyword(context, acceptor, gateway);
      // At the head of a block a listener's `on` comes before a handler's and
      // Langium completes one keyword once, so there the handler forms stand in.
      if (ruleNameOf(keyword) === Listener.$type && !opensAHandler(context)) {
        if (!gateway) {
          this.acceptListenerKeyword(
            context,
            acceptor,
            'run code when this step reaches a lifecycle point',
            EXECUTION_LISTENER_EVENTS,
          );
        }
        return;
      }
    }
    // The grammar admits a form block on every member block; the rule says which take one.
    if (keyword.value === 'form') {
      const owner = owningElement(context);
      if (owner && attributeBlockRuleOf(owner)?.forms) {
        void super.completionForKeyword(context, keyword, acceptor);
      }
      return;
    }
    // Every member block admits a `var` line; only the process and a user task offer one.
    if (keyword.value === 'var') {
      const owner = owningElement(context);
      const rule = owner && attributeBlockRuleOf(owner);
      if (rule && !rule.variableDeclarations) return;
    }
    // Every member block admits a mapping; the rule, and on a throw the
    // trigger, say which take one.
    if (ruleNameOf(keyword) === VariableMapping.$type) {
      const owner = owningElement(context);
      if (owner && mappingDirectionsOf(owner).includes(keyword.value)) {
        void super.completionForKeyword(context, keyword, acceptor);
      }
      return;
    }
    const rule = ruleNameOf(keyword);
    // The element's vocabulary answers which keys and flags it takes, not the grammar.
    if (rule === FLAG_WORD_RULE) {
      const owner = owningElement(context);
      if (
        owner &&
        !payloadOpen(owner, context) &&
        flagWordsFor(owner).includes(keyword.value)
      ) {
        this.acceptWords(context, acceptor, [keyword.value], 'BPMNscript flag');
      }
      return;
    }
    if (rule === SETTING_KEY_RULE) {
      return;
    }
    if (
      LITERAL_WORDS.has(keyword.value) &&
      !this.literalWordOffered(context, rule === BOOLEAN_LITERAL_RULE)
    ) {
      return;
    }
    const snippet = STRUCTURE_SNIPPETS[keyword.value];
    if (snippet === undefined) {
      void super.completionForKeyword(context, keyword, acceptor);
      return;
    }
    const forms =
      typeof snippet === 'string'
        ? [{ label: keyword.value, insertText: snippet }]
        : snippet;
    for (const form of forms) {
      this.acceptSnippet(context, acceptor, {
        ...form,
        detail: STRUCTURE_DETAILS[keyword.value] ?? 'BPMNscript construct',
      });
    }
  }
}
