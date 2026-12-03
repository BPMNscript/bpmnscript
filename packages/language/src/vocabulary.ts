/**
 * The words BPMNscript accepts and where each is legal; the grammar takes any
 * word, the validator and the completion read these tables in list order.
 */

import type { AstNode, Grammar } from 'langium';
import { AstUtils, GrammarAST, GrammarUtils } from 'langium';
import {
  isDoWhileStatement,
  isElseIf,
  isIfStatement,
  isParallelBranch,
  isSubProcess,
  isWhileStatement,
} from './generated/ast.js';
import { BpmnScriptGrammar } from './generated/grammar.js';
import type {
  Block,
  BusinessRuleTask,
  CallActivity,
  EmitStatement,
  EndEvent,
  GenericTask,
  IntermediateCatchEvent,
  Listener,
  OnHandler,
  RaceBranch,
  ReceiveTask,
  ScriptLiteral,
  ScriptTask,
  SendTask,
  ServiceTask,
  StartEvent,
  SubProcess,
  ThrowStatement,
  UserTask,
  VarType,
} from './generated/ast.js';

const RESERVED_WORDS_BY_GRAMMAR = new WeakMap<Grammar, ReadonlySet<string>>();

/** Keyword token types are named after their text; operators are left out. */
export function reservedWordsOf(grammar: Grammar): ReadonlySet<string> {
  let words = RESERVED_WORDS_BY_GRAMMAR.get(grammar);
  if (!words) {
    words = new Set(
      AstUtils.streamAllContents(grammar)
        .filter(GrammarAST.isKeyword)
        .map((keyword) => keyword.value)
        .filter((value) => /^[A-Za-z_]/.test(value)),
    );
    RESERVED_WORDS_BY_GRAMMAR.set(grammar, words);
  }
  return words;
}

export function formatPlainWordList(
  words: readonly string[],
  conjunction: 'or' | 'and' = 'or',
): string {
  if (words.length === 1) return words[0]!;
  if (words.length === 2) return `${words[0]} ${conjunction} ${words[1]}`;
  return `${words.slice(0, -1).join(', ')}, ${conjunction} ${words[words.length - 1]}`;
}

export function formatWordList(
  words: readonly string[],
  conjunction: 'or' | 'and' = 'or',
): string {
  return formatPlainWordList(
    words.map((w) => `'${w}'`),
    conjunction,
  );
}

/**
 * A diagnostic: a headline, then `note: ...` and `help: ...` lines, one fact
 * each. The wording rules are in CONTRIBUTING.md under "Diagnostic messages".
 */
export function diagnosticText(
  headline: string,
  ...details: ReadonlyArray<string | false | undefined>
): string {
  return [headline, ...details.filter((line) => !!line)].join('\n');
}

/** `u` opens only `user task`, which takes `a`. */
export const withArticle = (noun: string): string =>
  `${/^'?[aeio]/i.test(noun) ? 'an' : 'a'} ${noun}`;

/**
 * Where `BpmnParse.parseThrowCompensateEventDefinition` looks a compensation
 * target up, shared by the linker and the importer.
 */
export const COMPENSATION_REACH_NOTE =
  'note: a compensation throw reaches the steps of its own block, and from an event handler also the block around it';

/** Engine facts both the validator and the importer state. */
export const CASE_CALL_MAPPER_NOTE =
  'note: Operaton runs no mapper on a case call';
export const ONE_UNDO_BLOCK_NOTE =
  'note: Operaton allows one undo block per step';
export const COMPENSATION_HANDLER_BOUNDARY_NOTE =
  'note: Operaton cannot attach a boundary event to a compensation handler';
export const FAILS_EVERY_RUN_NOTE =
  'note: Operaton fails the run whenever it evaluates it';

/** The flags that create a continuation job. */
export const ASYNC_FLAG_KEYS = ['asyncBefore', 'asyncAfter'] as const;

/**
 * Settings that configure a job something else declares; a timer job takes
 * them off the element declaring the timer (`BpmnParse.parseTimer`).
 */
export const TIMER_JOB_KEYS = [
  'exclusive',
  'jobPriority',
  'retryCycle',
] as const;
export type TimerJobKey = (typeof TIMER_JOB_KEYS)[number];

export type EngineKey = (typeof ASYNC_FLAG_KEYS)[number] | TimerJobKey;

/** Read with a case-sensitive `"true"` comparison; any other text deploys as off. */
const BOOLEAN_ENGINE_KEYS: readonly EngineKey[] = [
  ...ASYNC_FLAG_KEYS,
  'exclusive',
];

/** Operaton reads these off any flow node, gateways included. */
export const ENGINE_KEYS: readonly EngineKey[] = [
  ...ASYNC_FLAG_KEYS,
  ...TIMER_JOB_KEYS,
];

/** Set by `MultiInstanceActivityBehavior`, so in scope undeclared wherever something repeats. */
export const LOOP_VARIABLES = [
  'nrOfInstances',
  'nrOfActiveInstances',
  'nrOfCompletedInstances',
  'loopCounter',
] as const;

function prefixedSettingKey(prefix: string, key: string): string {
  return prefix + key.charAt(0).toUpperCase() + key.slice(1);
}

export function joinSettingKey(key: string): string {
  return prefixedSettingKey('join', key);
}

export function runSettingKey(key: string): string {
  return prefixedSettingKey('run', key);
}

export const engineSpellings = (key: string): string[] => [
  key,
  joinSettingKey(key),
  runSettingKey(key),
];

/**
 * The payload settings of a thrown signal. Operaton reads `async` off a thrown
 * `signalEventDefinition` and the business key with the call activity's own
 * reader, so `businessKey` takes what it takes on a call.
 */
export const SIGNAL_THROW_KEYS = ['async', 'businessKey'] as const;

/**
 * The settings a `condition(...)` trigger takes beside its documentation key.
 * Operaton reads both on every conditional position: boundary, intermediate
 * catch, race branch, event sub-process start and process start.
 */
export const VARIABLE_NAME_KEY = 'variableName';
export const VARIABLE_EVENTS_KEY = 'variableEvents';
export const CONDITION_TRIGGER_KEYS = [
  VARIABLE_NAME_KEY,
  VARIABLE_EVENTS_KEY,
] as const;

/** The variable events a conditional event definition can listen for. */
export const CONDITIONAL_VARIABLE_EVENTS = [
  'create',
  'update',
  'delete',
] as const;

/** The variable events as a sentence list: `create, update and delete`. */
export const CONDITIONAL_VARIABLE_EVENTS_LIST = `${CONDITIONAL_VARIABLE_EVENTS.slice(0, -1).join(', ')} and ${CONDITIONAL_VARIABLE_EVENTS.at(-1)}`;

/**
 * A quoted entry for a message: a character that would show as blank (a
 * control character or the no-break space) shows as its `\uXXXX` escape. An
 * entry never starts or ends with a plain space, so those stay as they are.
 */
export function visibleEntry(entry: string): string {
  return [...entry]
    .map((character) => {
      const code = character.charCodeAt(0);
      return code < 0x20 || code === 0xa0
        ? `\\u${code.toString(16).toUpperCase().padStart(4, '0')}`
        : character;
    })
    .join('');
}

/**
 * The entries Operaton reads from a `variableEvents` text, in order and with
 * duplicates. Commas separate, except between a `$` or `{` and the next `}`.
 * Entries are trimmed of characters up to U+0020 only, which is narrower than
 * JavaScript's `trim()` (it keeps U+00A0). A final empty remainder adds no
 * entry, so `""` and `"a,"` give `[]` and `['a']`.
 */
export function variableEventEntries(text: string): string[] {
  const entries: string[] = [];
  let current = '';
  let insideExpression = false;
  for (const character of text) {
    if (character === '{' || character === '$') {
      insideExpression = true;
    } else if (character === '}') {
      insideExpression = false;
    } else if (character === ',' && !insideExpression) {
      entries.push(javaTrim(current));
      current = '';
      continue;
    }
    current += character;
  }
  if (current !== '') entries.push(javaTrim(current));
  return entries;
}

/**
 * `String.trim` as Java defines it: characters up to U+0020 are stripped from
 * both ends and nothing above, so U+00A0 and U+FEFF stay (JavaScript's
 * `trim()` strips them). Operaton trims condition and documentation text this
 * way.
 */
export function javaTrim(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && text.charCodeAt(start) <= 0x20) start++;
  while (end > start && text.charCodeAt(end - 1) <= 0x20) end--;
  return text.slice(start, end);
}

const SIGNAL_ASYNC_KEY: (typeof SIGNAL_THROW_KEYS)[number] = 'async';

export const BOOLEAN_SETTING_KEYS: ReadonlySet<string> = new Set([
  ...BOOLEAN_ENGINE_KEYS.flatMap(engineSpellings),
  SIGNAL_ASYNC_KEY,
]);

/**
 * Written on `multiInstanceLoopCharacteristics` and read onto each run. No
 * `runJobPriority`: the multi-instance body is the scope, so plain `jobPriority`
 * already prices each run.
 */
export const RUN_ENGINE_KEYS: readonly string[] = ENGINE_KEYS.filter(
  (key) => key !== 'jobPriority',
).map(runSettingKey);

/** `parseServiceTaskLike` dispatches on this before any code attribute. */
export const TYPE_BINDING_KEY = 'type';

export const EXTERNAL_BINDING_KEY = 'topic';

/**
 * Operaton's Connect plug-in replaces whatever behaviour the step's other
 * attributes built with a call to the connector registered under this id.
 */
export const CONNECTOR_BINDING_KEY = 'connector';

/**
 * Exactly one binds a service task. A business rule task without a decision
 * reaches the same `parseServiceTaskLike`, hence {@link BUSINESS_RULE_BINDING_KEYS}.
 */
export const SERVICE_TASK_BINDING_KEYS: readonly string[] = [
  'class',
  'expression',
  'delegate',
  EXTERNAL_BINDING_KEY,
  TYPE_BINDING_KEY,
  CONNECTOR_BINDING_KEY,
];

/**
 * A thrown message takes a service task's bindings and its connector, with the
 * request and response lines, which the Connect plug-in reads off the message
 * definition. It takes no built-in `type`: the plug-in never reads one there.
 */
export const THROW_BINDING_KEYS: readonly string[] =
  SERVICE_TASK_BINDING_KEYS.filter((key) => key !== TYPE_BINDING_KEY);

export const THROW_BINDING_TRIGGER = 'message';

/** The trigger whose throw takes {@link SIGNAL_THROW_KEYS} and mappings. */
export const SIGNAL_THROW_TRIGGER = 'signal';

/** The keywords opening a `VariableMapping` line. */
export const MAPPING_DIRECTIONS: readonly string[] = ['in', 'out'];

/**
 * Operaton reads a thrown signal's payload with the call activity's reader for
 * `operaton:in` and reads nothing back.
 */
export const SIGNAL_MAPPING_DIRECTIONS: readonly string[] = ['in'];

export const TYPE_BINDING_VALUES = ['mail', 'shell'] as const;

export type BuiltinTaskType = (typeof TYPE_BINDING_VALUES)[number];

/** In declaration order; `ClassDelegateUtil.applyFieldDeclaration` throws on any other name. */
export const BUILTIN_FIELD_NAMES: Readonly<
  Record<BuiltinTaskType, readonly string[]>
> = {
  mail: ['to', 'from', 'cc', 'bcc', 'subject', 'text', 'html', 'charset'],
  shell: [
    'command',
    'wait',
    'arg1',
    'arg2',
    'arg3',
    'arg4',
    'arg5',
    'outputVariable',
    'errorCodeVariable',
    'redirectError',
    'cleanEnv',
    'directory',
  ],
};

export interface RequiredFieldGroup {
  readonly names: readonly string[];
  readonly error: string;
}

/**
 * In the order `BpmnParse.validateFieldDeclarationsForEmail` and
 * `validateFieldDeclarationsForShell` check them; `cc`/`bcc` satisfy neither
 * mail group.
 */
export const BUILTIN_REQUIRED_FIELDS: Readonly<
  Record<BuiltinTaskType, readonly RequiredFieldGroup[]>
> = {
  mail: [
    { names: ['to'], error: 'No recipient is defined on the mail activity' },
    { names: ['text', 'html'], error: 'Text or html field should be provided' },
  ],
  shell: [
    {
      names: ['command'],
      error: 'No shell command is defined on the shell activity',
    },
  ],
};

/**
 * Parsing accepts `true`/`false` in any case, but `ShellActivityBehavior`
 * compares with `"true".equals`, so `"True"` deploys and runs as `false`.
 */
export const SHELL_FLAG_FIELDS: readonly string[] = [
  'wait',
  'redirectError',
  'cleanEnv',
];

export const SHELL_FLAG_LITERALS: readonly string[] = ['true', 'false'];

/** One is required; `decision` wins when both are written. */
export const BUSINESS_RULE_BINDING_KEYS: readonly string[] = [
  ...SERVICE_TASK_BINDING_KEYS,
  'decision',
];

/**
 * A process's own version tag in its header, and on a call or a decision step
 * the version tag of the definition it pins (`calledElementVersionTag`,
 * `decisionRefVersionTag`), which selects the version-tag binding by itself.
 */
export const VERSION_TAG_KEY = 'versionTag';

/**
 * The tenant of the definition a call or a decision step pins. The engine
 * reads it as text or an expression, and uses it for every binding but
 * `deployment`.
 */
export const TENANT_KEY = 'tenant';

/** The keys that choose which version of a definition a call or a decision step runs. */
export const CALLABLE_VERSION_KEYS: readonly string[] = [
  'binding',
  'version',
  VERSION_TAG_KEY,
];

/** What a call or a decision step pins about the definition it runs, in print order. */
const CALLABLE_PIN_KEYS: readonly string[] = [
  ...CALLABLE_VERSION_KEYS,
  TENANT_KEY,
];

export const DECISION_MODIFIER_KEYS: readonly string[] = [
  ...CALLABLE_PIN_KEYS,
  'mapDecisionResult',
];

export const DECISION_RESULT_MAPPINGS = [
  'singleEntry',
  'singleResult',
  'collectEntries',
  'resultList',
] as const;

/** A fenced script body binds a listener too. */
export const LISTENER_BINDING_KEYS: readonly string[] =
  SERVICE_TASK_BINDING_KEYS.filter(
    (key) =>
      key !== EXTERNAL_BINDING_KEY &&
      key !== TYPE_BINDING_KEY &&
      key !== CONNECTOR_BINDING_KEY,
  );

/**
 * The bindings Operaton injects a field list into; an `expression`, a `topic`
 * and a `decision` take none.
 */
export const FIELD_BINDING_KEYS: readonly string[] = [
  'class',
  'delegate',
  TYPE_BINDING_KEY,
];

/** Not spelled `class`/`delegate`: Operaton hands a call mapper no field list. */
export const CALL_MAPPER_KEY_BY_KIND = {
  class: 'mapper',
  delegateExpression: 'mapperDelegate',
} as const;

/**
 * Exactly one names what a call starts: a process (`calledElement`) or a case
 * (`caseRef`).
 */
export const CALL_TARGET_KEYS = ['process', 'case'] as const;

export const CALL_BINDING_VALUES = ['latest', 'deployment'] as const;

export type CallBindingValue = (typeof CALL_BINDING_VALUES)[number];

/** Always the element's own documentation, never a value's. */
export const DOCUMENTATION_KEY = 'documentation';

/**
 * Documents a value, wherever it is written. Each key is named for the word
 * that introduces the value: a timer, any condition (`if`, `while`, `until`,
 * the `condition` trigger), the count and the `each` variable of a `for`
 * clause.
 */
export const VALUE_DOCUMENTATION_KEYS = {
  timer: 'timerDocumentation',
  condition: 'conditionDocumentation',
  count: 'countDocumentation',
  each: 'eachDocumentation',
} as const;

export const LABEL_KEY = 'label';

const LABEL_KEYS = [LABEL_KEY, DOCUMENTATION_KEY] as const;

/**
 * The keys of a gateway statement's head parens: the split's (or the loop
 * gateway's) label and job settings.
 */
export const GATEWAY_HEAD_KEYS: readonly string[] = [LABEL_KEY, ...ENGINE_KEYS];

/** The same keys for the join, on the statements that synthesize one. */
export const GATEWAY_JOIN_KEYS: readonly string[] =
  GATEWAY_HEAD_KEYS.map(joinSettingKey);

export const PROCESS_ENGINE_HEADER_KEYS = [
  VERSION_TAG_KEY,
  'historyTimeToLive',
  'candidateStarterUsers',
  'candidateStarterGroups',
] as const;

/**
 * The unquoted `historyTimeToLive` value of a process that sets none. Operaton
 * gives such a process the engine's configured default and, while
 * `enforceHistoryTimeToLive` is on and no default is configured, refuses to
 * deploy it.
 */
export const HISTORY_TIME_TO_LIVE_NONE = 'none';

/**
 * The compiler writes it for a script without the setting, and the printer
 * omits exactly this value.
 */
export const HISTORY_TIME_TO_LIVE = 'P30D';

/** The one header setting that takes a boolean rather than text. */
export const STARTABLE_KEY = 'isStartableInTasklist';

/**
 * On a service task, decision step or send task bound to a topic, the
 * worker's fetch order; on a process, the default for its external tasks.
 * An integer or an expression.
 */
export const TASK_PRIORITY_KEY = 'taskPriority';

/**
 * The defaults Operaton falls back to for a job or an external task that sets
 * no priority of its own, written as on a step.
 */
export const PROCESS_PRIORITY_KEYS = [
  'jobPriority',
  TASK_PRIORITY_KEY,
] as const;

/** The header keys besides the priorities, whose barewords name no variable. */
export const PROCESS_NON_PRIORITY_HEADER_KEYS: readonly string[] = [
  ...LABEL_KEYS,
  ...PROCESS_ENGINE_HEADER_KEYS,
  STARTABLE_KEY,
];

/**
 * In offer and print order. The process's listeners go in its body; the
 * `potentialStarter` Operaton also reads off a process is left out on purpose.
 */
export const PROCESS_HEADER_KEYS: readonly string[] = [
  ...PROCESS_NON_PRIORITY_HEADER_KEYS,
  ...PROCESS_PRIORITY_KEYS,
];

export const INPUT_DIRECTION = 'input';
export const OUTPUT_DIRECTION = 'output';

export const IO_DIRECTIONS: readonly string[] = [
  INPUT_DIRECTION,
  OUTPUT_DIRECTION,
];

export const USER_TASK_DUE_DATE_KEYS = ['dueDate', 'followUpDate'] as const;
export const USER_TASK_PRIORITY_KEY = 'priority';

/**
 * A user task's or a start's form, by key or by deployed form reference, in
 * print order. `binding` and `version` qualify `formRef` alone.
 */
const FORM_REFERENCE_KEYS = [
  'formKey',
  'formRef',
  'binding',
  'version',
] as const;

const USER_TASK_ASSIGNEE_KEY = 'assignee';
const USER_TASK_KEYS_AFTER_FORM = [
  'candidateGroups',
  'candidateUsers',
  ...USER_TASK_DUE_DATE_KEYS,
  USER_TASK_PRIORITY_KEY,
] as const;

/** Written verbatim as the `operaton:` attribute of the same name, in print order. */
export const USER_TASK_VERBATIM_KEYS = [
  USER_TASK_ASSIGNEE_KEY,
  ...USER_TASK_KEYS_AFTER_FORM,
] as const;

/** A user task's own settings in print order, the form reference after `assignee`. */
export const USER_TASK_SETTING_KEYS = [
  USER_TASK_ASSIGNEE_KEY,
  ...FORM_REFERENCE_KEYS,
  ...USER_TASK_KEYS_AFTER_FORM,
] as const;

/** Set once on the bound implementation; reads and writes no process variable. */
export const FIELD_DIRECTION = 'field';

/**
 * Written to `operaton:properties` as text, declaring no variable; Tasklist
 * reads a form field's, the worker an external task's.
 */
export const PROPERTY_DIRECTION = 'property';

/** A value the connector sends with its request; it sets no process variable. */
export const REQUEST_DIRECTION = 'request';

/** A process variable set from the connector's response. */
export const RESPONSE_DIRECTION = 'response';

/** A connector's own parameters, in print order. */
export const CONNECTOR_DIRECTIONS: readonly string[] = [
  REQUEST_DIRECTION,
  RESPONSE_DIRECTION,
];

/**
 * Resolves to the external task entity only where a mapping's condition runs
 * (`ExternalTaskEntity.evaluateThrowBpmnError`), so it is legal there alone.
 */
export const EXTERNAL_TASK_EL_NAME = 'externalTask';

export const ERROR_MAPPING_HEAD = 'error';
export const ERROR_MAPPING_WHEN = 'when';

/**
 * `else fail` closes a split whose every branch is conditioned with no
 * fallback; the TextMate grammar spells it too (`textmate-postprocess.mjs`).
 */
export const ELSE_FAIL_WORD = 'fail';

/**
 * Opens the routes on a step: conditions written on the step's own outgoing
 * flows, with no gateway. A keyword of the grammar, so the table of reserved
 * words reads it back.
 */
export const STEP_ROUTES_WORD = 'then';

/** Ends the path of the step before it and writes no element. */
export const STOP_WORD = 'stop';

export type TimerKind = 'duration' | 'date' | 'cycle';

/** Keyed by the timer definition each selects (`timeDuration`, `timeDate`, `timeCycle`). */
export const TIMER_PARTICLE_BY_KIND = {
  duration: 'after',
  date: 'at',
  cycle: 'every',
} as const satisfies Record<TimerKind, string>;

export type TimerParticle = (typeof TIMER_PARTICLE_BY_KIND)[TimerKind];

export const TIMER_PARTICLES: readonly TimerParticle[] = Object.values(
  TIMER_PARTICLE_BY_KIND,
);

export const EVENT_CODE_FIELD = 'code';
export const EVENT_MESSAGE_FIELD = 'message';

export const EVENT_BINDING_FIELDS: readonly string[] = [
  EVENT_CODE_FIELD,
  EVENT_MESSAGE_FIELD,
];

export const EVENT_BINDING_FIELD_SET: ReadonlySet<string> = new Set(
  EVENT_BINDING_FIELDS,
);

export function eventBindingFieldsFor(trigger: string): readonly string[] {
  return EVENT_BINDING_FIELDS.filter(
    (field) =>
      field !== EVENT_MESSAGE_FIELD || TRIGGER_PAYLOAD[trigger]?.message,
  );
}

export const EXECUTION_LISTENER_EVENTS = ['start', 'end'] as const;

/**
 * Operaton reads execution listeners on every activity, gateways included,
 * and refuses any other event there.
 */
export const GATEWAY_LISTENER_EVENTS: readonly string[] =
  EXECUTION_LISTENER_EVENTS;

/** The join's listeners, on the statements that synthesize one. */
export const GATEWAY_JOIN_LISTENER_EVENTS: readonly string[] =
  GATEWAY_LISTENER_EVENTS.map(joinSettingKey);

/**
 * Operaton's event for a sequence-flow listener, the only one it runs there.
 * The line stands in the member block of the element the flow leaves, or at
 * the head of the branch block a gateway's flow enters (the body of a loop for
 * the loop's flow into it).
 */
export const FLOW_LISTENER_EVENT = 'take';

/**
 * The listener lines before a block's first statement, every one when it has
 * none. A head listener of a gateway's branch block observes the flow the
 * gateway takes into it; any other listener in a body observes nothing.
 */
export function headListenersOf(block: Block): Listener[] {
  const first = block.statements[0]?.$cstNode?.offset;
  return first === undefined
    ? block.listeners
    : block.listeners.filter(
        (listener) => (listener.$cstNode?.offset ?? first) < first,
      );
}

/** The blocks a gateway's flow enters: an `if` chain's, a loop's body and a parallel branch. */
export function isGatewayBranchBlock(block: Block): boolean {
  const container = block.$container;
  return (
    isIfStatement(container) ||
    isElseIf(container) ||
    isWhileStatement(container) ||
    isDoWhileStatement(container) ||
    isParallelBranch(container)
  );
}

/** User tasks alone, spelled as `BpmnParse.parseTaskListeners` accepts them. */
export const TASK_LISTENER_EVENTS = [
  'create',
  'assignment',
  'complete',
  'update',
  'delete',
  'timeout',
] as const;

/**
 * The settings of a `var` line in a user task, an engine property declaration.
 * `id` is the element's id; the others are the `operaton:` attributes
 * `BpmnParse.parsePropertyCustomExtensions` reads: `src`/`srcExpr` and
 * `link`/`linkExpr` set the variable named by `dst` when the task starts, and
 * nothing copies back through `dst`/`dstExpr`.
 */
export const VARIABLE_DECLARATION_ID_KEY = 'id';

/** The declaration settings written as `operaton:` attributes, every one but `id`. */
export const VARIABLE_DECLARATION_ATTRIBUTE_KEYS = [
  'src',
  'srcExpr',
  'dst',
  'dstExpr',
  'link',
  'linkExpr',
] as const;

export const VARIABLE_DECLARATION_KEYS = [
  VARIABLE_DECLARATION_ID_KEY,
  ...VARIABLE_DECLARATION_ATTRIBUTE_KEYS,
] as const;

/** The settings that start the variable, each of which writes the variable `dst` names. */
const VARIABLE_DECLARATION_SOURCE_KEYS = [
  'src',
  'srcExpr',
  'link',
  'linkExpr',
] as const satisfies ReadonlyArray<
  (typeof VARIABLE_DECLARATION_ATTRIBUTE_KEYS)[number]
>;

/**
 * The first setting that gives a starting value when `dst` is missing. The
 * engine writes that value under `dst` alone, a null variable name without
 * it, and the insert fails each time the task starts; `dstExpr` is read only
 * when a scope is torn down, which never happens to these declarations.
 */
export function declarationSourceWithoutDst(
  has: (key: (typeof VARIABLE_DECLARATION_ATTRIBUTE_KEYS)[number]) => boolean,
): string | undefined {
  return has('dst') ? undefined : VARIABLE_DECLARATION_SOURCE_KEYS.find(has);
}

export const DECLARATION_WITHOUT_DST_NOTE =
  "note: Operaton writes the starting value only under the name in 'dst', so the task fails whenever it starts";

/**
 * `link` copies the variable `src` names and looks up a null name when `src`
 * is missing, so it finds no variable and the task fails each time it starts.
 */
export function declarationLinkWithoutSrc(
  has: (key: (typeof VARIABLE_DECLARATION_ATTRIBUTE_KEYS)[number]) => boolean,
): boolean {
  return has('link') && !has('src');
}

export const DECLARATION_LINK_WITHOUT_SRC_NOTE =
  "note: 'link' copies the variable named in 'src', so without it the task fails whenever it starts";

/** The declaration settings the engine evaluates as an expression; the rest it reads as text. */
export const VARIABLE_DECLARATION_EXPRESSION_KEYS = [
  'srcExpr',
  'dstExpr',
  'linkExpr',
] as const satisfies ReadonlyArray<(typeof VARIABLE_DECLARATION_KEYS)[number]>;

/** In completion order; the keys keep the list in step with the grammar's `VarType`. */
export const VAR_TYPES = Object.keys({
  string: true,
  number: true,
  boolean: true,
  date: true,
  json: true,
  any: true,
} satisfies Record<VarType, true>) as VarType[];

/**
 * `number` exports as Operaton's `long`; `json`/`any` have no form field type.
 * `enum` is no `var` type, so the grammar admits any word and the validator
 * holds it to this list.
 */
export const FORM_FIELD_TYPES = [
  'string',
  'number',
  'boolean',
  'date',
  'enum',
] as const;

/** An `enum` stores the chosen id as a string (`EnumFormType.convertValue`). */
export function formFieldVariableType(type: string): VarType | undefined {
  const found = FORM_FIELD_TYPES.find((t) => t === type);
  return found === 'enum' ? 'string' : found;
}

/**
 * The first six are Operaton's registered validators; `validator` takes a
 * class name or an expression, and any other name fails the deployment.
 */
export const FORM_CONSTRAINT_NAMES = [
  'required',
  'readonly',
  'min',
  'max',
  'minlength',
  'maxlength',
  'validator',
] as const;

export function isFormConstraintName(
  name: string,
): name is (typeof FORM_CONSTRAINT_NAMES)[number] {
  return (FORM_CONSTRAINT_NAMES as readonly string[]).includes(name);
}

/** The bounds throw on a submitted value of another type; the rest ignore the type. */
export const FORM_CONSTRAINT_TYPES: Readonly<
  Record<string, readonly (typeof FORM_FIELD_TYPES)[number][]>
> = {
  required: FORM_FIELD_TYPES,
  readonly: FORM_FIELD_TYPES,
  min: ['number'],
  max: ['number'],
  minlength: ['string'],
  maxlength: ['string'],
  validator: FORM_FIELD_TYPES,
} satisfies Record<
  (typeof FORM_CONSTRAINT_NAMES)[number],
  readonly (typeof FORM_FIELD_TYPES)[number][]
>;

/**
 * Parsed with `Long.parseLong`/`Integer.parseInt`, never as an expression; a
 * decimal bound deploys and then fails every submission. Both take a leading
 * `-` or `+`.
 */
export const FORM_BOUND_TEXT = /^[-+]?\d+$/;

/**
 * What `Integer.parseInt` accepts: a sign, digits, and a value inside the
 * 32-bit range, which a digits-only pattern lets overflow.
 */
export function isJavaInt(text: string): boolean {
  if (!FORM_BOUND_TEXT.test(text)) return false;
  const value = BigInt(text);
  return value >= -2147483648n && value <= 2147483647n;
}

function terminalNamed(name: string): RegExp {
  return GrammarUtils.terminalRegex(
    BpmnScriptGrammar().rules.find(
      (rule): rule is GrammarAST.TerminalRule =>
        GrammarAST.isTerminalRule(rule) && rule.name === name,
    )!,
  );
}

export const ID_TERMINAL: RegExp = terminalNamed('ID');

export const QUOTED_NAME_TERMINAL: RegExp = terminalNamed('QUOTED_NAME');

const ID_TEXT = new RegExp(`^${ID_TERMINAL.source}$`, ID_TERMINAL.flags);

/** Lexes as `ID` rather than a keyword, so a `Name` needs no backticks. */
export function isPlainName(text: string): boolean {
  return ID_TEXT.test(text) && !reservedWordsOf(BpmnScriptGrammar()).has(text);
}

/** The `QUOTED_NAME` escape: a backslash takes the next character literally. */
export function printName(text: string): string {
  return isPlainName(text) ? text : `\`${text.replace(/[`\\]/g, '\\$&')}\``;
}

const QUOTED_NAME_TEXT = new RegExp(
  `^(?:${QUOTED_NAME_TERMINAL.source})$`,
  QUOTED_NAME_TERMINAL.flags,
);

/** Whether `printName` writes the text back to the same text: any but the empty one and one with a line break. */
export function isSpellableName(text: string): boolean {
  return isPlainName(text) || QUOTED_NAME_TEXT.test(printName(text));
}

export function unquoteName(quoted: string): string {
  return quoted.slice(1, -1).replace(/\\(.)/g, '$1');
}

/**
 * An id both ends accept: moddle drops an element whose id is not ASCII
 * letters, digits, `_`, `-` and `.` after a letter or `_`, and Operaton
 * validates against `BPMN20.xsd`, whose `xsd:ID` admits no `:`.
 */
export const ENGINE_ID_TEXT = /^[A-Za-z_][\w.-]*$/;

export const ENGINE_ID_NOTE =
  "note: an id starts with a letter or '_' and holds only ASCII letters, digits, '_', '-', and '.'";

/**
 * `StringUtil.isExpression`: an opening at the start only. An opening further
 * in is a constant, which `BpmnParse.parsePriority` refuses.
 */
export const EXPRESSION_OPEN = /^\s*[$#]\{/;

/** JUEL evaluates a composite such as `a-${b}`, so an opening anywhere counts. */
export const EXPRESSION_ANYWHERE = /[$#]\{/;

/** A `}` inside a JUEL string literal is string text. */
export const TEMPLATE_BODIES =
  /[$#]\{((?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|[^'"}])*)\}/g;

/** A JUEL string literal inside a body may spell '${' as text. */
export const nestsTemplate = (text: string): boolean =>
  [...text.matchAll(TEMPLATE_BODIES)].some(([, body]) =>
    EXPRESSION_ANYWHERE.test(
      body!.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, ''),
    ),
  );

/**
 * A version number as the engine parses it, a sign and leading zeros
 * included, that can belong to a deployed definition: versions start at 1.
 */
export const isVersionNumber = (text: string): boolean =>
  isJavaInt(text) && !text.startsWith('-') && /[1-9]/.test(text);

/**
 * Text a `version` setting may hold: a version number, or a template the
 * engine evaluates and reads a version from, so "0${v}" counts. The validator
 * checks a written version with it, and the importer refuses or drops a
 * version that fails it.
 */
export const isVersionText = (text: string): boolean =>
  isVersionNumber(text) ||
  (EXPRESSION_ANYWHERE.test(text) && !nestsTemplate(text));

/**
 * The script lexes a quoted value as an expression only when it opens with
 * the template (the `RAW_TEMPLATE` terminal), so anything else prints as text.
 */
export const TEMPLATE_START = /^[$#]\{/;

const JODA_TIME = String.raw`\d{1,2}(?:[.,]\d{1,9}|:\d{1,2}(?:[.,]\d{1,9}|:\d{1,2}(?:[.,]\d{1,9})?)?)?`;

/** Unlike the other fields, the offset's hours and minutes are range-checked while parsing. */
const JODA_OFFSET = String.raw`[Zz]|[+-](?:[01]\d|2[0-3])(?::[0-5]\d(?::[0-5]\d(?:[.,]\d{1,3})?)?|[0-5]\d(?:[0-5]\d\d{0,3})?)?`;

/**
 * Joda's `ISODateTimeFormat.dateTimeParser`, which `DateTimeUtil.parseDateTime`
 * uses for a due date, a `timeDate` timer and both ends of a timer interval.
 * The zone sits inside the `T` group, so `2026-12-01T` parses and
 * `2026-12-01Z` does not, and a time may stand alone after its `T`. The year
 * takes a sign and up to nine digits, so `20261201` is a year. Every other
 * number takes up to its width; the last field of the time takes a fraction.
 * Letters match in either case. Field ranges (month 13, hour 24) are not
 * modelled.
 */
export const ISO_DATE_TIME_BODY = String.raw`(?:[Tt]${JODA_TIME}(?:${JODA_OFFSET})?|[+-]?\d{1,9}(?:-\d{1,3}|-\d{1,2}-\d{1,2}|-[Ww]\d{1,2}(?:-\d)?)?(?:[Tt](?:${JODA_TIME})?(?:${JODA_OFFSET})?)?)`;

/**
 * Joda's `ISOPeriodFormat.standard`, which `DueDateBusinessCalendar` reads for
 * any value starting with `P` (a `timeDate` timer takes the same path). Each
 * field takes an optional sign and may be absent, so a bare `P` parses and
 * `PT` does not. Designators are case-insensitive after the leading `P`.
 * Seconds alone take a fraction: `.` or `,`, with either digit run optional,
 * except that a signed value needs digits before the separator. Joda also
 * overflows on numbers past `int`, which this does not model.
 */
export const JODA_PERIOD_BODY = String.raw`P(?:[-+]?\d+[Yy])?(?:[-+]?\d+[Mm])?(?:[-+]?\d+[Ww])?(?:[-+]?\d+[Dd])?(?:[Tt](?=[-+.,\d])(?:[-+]?\d+[Hh])?(?:[-+]?\d+[Mm])?(?:(?:[-+]?\d+(?:[.,]\d*)?|[.,]\d+)[Ss])?)?`;

/**
 * A due or follow-up date. `DueDateBusinessCalendar` takes a `P` period
 * (see `JODA_PERIOD_BODY`) or anything Joda reads, and the task decorator evaluates a value holding a
 * template first, so a composite such as `2020-${m}-01` runs.
 */
export const DUE_DATE_TEXT = new RegExp(
  `^(${JODA_PERIOD_BODY}|${ISO_DATE_TIME_BODY})$|${EXPRESSION_ANYWHERE.source}`,
);

/** Refused as a date default unless `pattern` overrides the engine's "dd/MM/yyyy". */
export const ISO_DATE_ONLY_TEXT = /^\d{4}-\d{2}-\d{2}$/;

/**
 * JUEL operator words besides the literals; a variable of one of these names
 * renders as `${mod > 1}`, which JUEL refuses at deployment.
 */
export const JUEL_RESERVED_WORDS = [
  'empty',
  'div',
  'mod',
  'not',
  'and',
  'or',
  'le',
  'lt',
  'eq',
  'ne',
  'ge',
  'gt',
  'instanceof',
] as const;

/** Keyword tokens to JUEL, so `${order.true}` fails to parse. */
export const JUEL_LITERAL_WORDS = ['true', 'false', 'null'] as const;

/** Written to `datePattern`, read on a `date` field alone; a type parameter, not a constraint. */
export const DATE_PATTERN_KEY = 'pattern';

/**
 * Marks the field named by the form's businessKey attribute, at most one per
 * form. On submit the engine skips that field's type conversion, validation
 * and default but still stores the value as a variable.
 */
export const BUSINESS_KEY_FIELD_KEY = 'businessKey';

export const FORM_FIELD_SETTING_KEYS: readonly string[] = [
  ...FORM_CONSTRAINT_NAMES,
  DATE_PATTERN_KEY,
  BUSINESS_KEY_FIELD_KEY,
];

/**
 * `form properties { }` holds `operaton:formProperty` entries, which Operaton
 * reads beside `formData` on the same user tasks and initial start.
 */
export const FORM_PROPERTIES_WORD = 'properties';

/** Names the process variable a form property reads and writes, as text: a bare word there is no variable use. */
export const FORM_PROPERTY_VARIABLE_KEY = 'variable';

/** Where a form property's value is written instead, when `variable` is absent. */
export const FORM_PROPERTY_EXPRESSION_KEY = 'expression';

/**
 * Which variable a submitted form property declares: the one `variable` names,
 * none when only `expression` is set (it writes no variable of its own), else
 * the one its id names.
 */
export function formPropertyVariableSource(
  hasVariable: boolean,
  hasExpression: boolean,
): 'variable' | 'id' | undefined {
  if (hasVariable) return 'variable';
  return hasExpression ? undefined : 'id';
}

/**
 * A form property's settings, named as `DefaultFormHandler.parseFormProperties`
 * reads them, `pattern` standing for `datePattern` as on a form field. The
 * label is its `name` and `= value` its `default`.
 */
export const FORM_PROPERTY_SETTING_KEYS: readonly string[] = [
  'required',
  'readable',
  'writable',
  FORM_PROPERTY_VARIABLE_KEY,
  FORM_PROPERTY_EXPRESSION_KEY,
  DATE_PATTERN_KEY,
];

/** The type of a form property that writes no `type`, which the engine allows there alone. */
export const FORM_PROPERTY_UNTYPED: VarType = 'any';

export const FORM_PROPERTY_TYPES: readonly string[] = [
  ...FORM_FIELD_TYPES,
  FORM_PROPERTY_UNTYPED,
];

export const FORM_PROPERTY_TRUE: readonly string[] = [
  'true',
  'enabled',
  'on',
  'active',
  'yes',
];
export const FORM_PROPERTY_FALSE: readonly string[] = [
  'false',
  'disabled',
  'off',
  'inactive',
  'no',
];

/**
 * The value of a form property's `required`, `readable` or `writable` as
 * `BpmnParse.parseBooleanAttribute` reads it, case-sensitively; any other text
 * fails the deployment.
 */
export function formPropertyBoolean(text: string): boolean | undefined {
  if (FORM_PROPERTY_TRUE.includes(text)) return true;
  if (FORM_PROPERTY_FALSE.includes(text)) return false;
  return undefined;
}

/** Soft words: an unknown one is a validator diagnostic, not a parse error. */
export const ON_TRIGGERS = [
  'error',
  'escalation',
  'message',
  'signal',
  'timer',
  'condition',
  'compensation',
  'cancel',
] as const;

/** A timer or condition has nothing to throw; a cancel is written on an `end`. */
export const THROW_TRIGGERS = [
  'error',
  'escalation',
  'message',
  'signal',
  'compensation',
] as const;

/** An error always ends its path; a link throw is intermediate, so `throw` has no link. */
export const EMIT_TRIGGERS = [
  'escalation',
  'message',
  'signal',
  'compensation',
  'link',
] as const;

/** No `link`: Operaton refuses a link catch behind an event-based gateway. */
export const RACE_TRIGGERS = [
  'message',
  'timer',
  'signal',
  'condition',
] as const;

/** Error, escalation, compensation and cancel are caught by an `on` handler alone. */
export const CATCH_TRIGGERS = [...RACE_TRIGGERS, 'link'] as const;

/**
 * The process-level start parser inspects only timer, message, signal and
 * conditional definitions; any other would start as if none were written.
 */
export const START_TRIGGERS = [
  'message',
  'signal',
  'timer',
  'condition',
] as const;

export const END_TRIGGERS = ['terminate', 'cancel'] as const;

export interface TriggerPayloadRule {
  readonly code: 'required' | 'optional' | 'forbidden';
  readonly timer: boolean;
  readonly parens: 'bindings' | 'condition' | 'forbidden';
  /** Whether the event carries a message text beside its code. */
  readonly message: boolean;
  readonly alongside: boolean;
  /** Whether the trigger may open a hosted handler (a `bpmn:boundaryEvent`). */
  readonly boundary: boolean;
  /** Whether the trigger may open a host-less handler (an event sub-process). */
  readonly hostless: boolean;
  /**
   * Whether a `throw` or `emit` takes a step as its positional value, raising
   * the event for that step alone (`activityRef`). A catch never takes one.
   */
  readonly stepTarget: boolean;
}

export const TRIGGER_PAYLOAD: Readonly<Record<string, TriggerPayloadRule>> = {
  error: {
    code: 'optional',
    timer: false,
    parens: 'bindings',
    message: true,
    alongside: false,
    boundary: true,
    hostless: true,
    stepTarget: false,
  },
  escalation: {
    code: 'optional',
    timer: false,
    parens: 'bindings',
    message: false,
    alongside: true,
    boundary: true,
    hostless: true,
    stepTarget: false,
  },
  message: {
    code: 'required',
    timer: false,
    parens: 'forbidden',
    message: false,
    alongside: true,
    boundary: true,
    hostless: true,
    stepTarget: false,
  },
  signal: {
    code: 'required',
    timer: false,
    parens: 'forbidden',
    message: false,
    alongside: true,
    boundary: true,
    hostless: true,
    stepTarget: false,
  },
  timer: {
    code: 'forbidden',
    timer: true,
    parens: 'forbidden',
    message: false,
    alongside: true,
    boundary: true,
    hostless: true,
    stepTarget: false,
  },
  condition: {
    code: 'forbidden',
    timer: false,
    parens: 'condition',
    message: false,
    alongside: true,
    boundary: true,
    hostless: true,
    stepTarget: false,
  },
  compensation: {
    code: 'forbidden',
    timer: false,
    parens: 'forbidden',
    message: false,
    alongside: false,
    boundary: true,
    hostless: true,
    stepTarget: true,
  },
  cancel: {
    code: 'forbidden',
    timer: false,
    parens: 'forbidden',
    message: false,
    alongside: false,
    boundary: true,
    hostless: false,
    stepTarget: false,
  },
  // The engine's link table is keyed by name alone, so a link opens no handler.
  link: {
    code: 'required',
    timer: false,
    parens: 'forbidden',
    message: false,
    alongside: false,
    boundary: false,
    hostless: false,
    stepTarget: false,
  },
} satisfies Record<(typeof ON_TRIGGERS)[number] | 'link', TriggerPayloadRule>;

export const HANDLER_START_TRIGGERS = ON_TRIGGERS.filter(
  (word) => TRIGGER_PAYLOAD[word].hostless,
);

export const BOUNDARY_TRIGGERS = ON_TRIGGERS.filter(
  (word) => TRIGGER_PAYLOAD[word].boundary,
);

/** A declared code is a cross-reference; a message or signal names its subscription. */
export const DECLARED_CODE_TRIGGERS: ReadonlySet<string> = new Set([
  'error',
  'escalation',
]);

/** Operaton never reads the reference of a thrown message, so its name is optional. */
export const NAMELESS_RAISE_TRIGGERS: ReadonlySet<string> = new Set([
  'message',
]);

export function namesACode(trigger: string): boolean {
  const code = TRIGGER_PAYLOAD[trigger]?.code;
  return code === 'required' || code === 'optional';
}

/**
 * Fence tag -> the language it stands for, which picks the highlighting and
 * the completion entry. The compiler writes the tag itself as `scriptFormat`,
 * since Operaton may resolve an alias and the full name to different script
 * engines. Only `juel` ships inside the engine.
 * Every other tag resolves a JSR-223 engine on the classpath when the script
 * first runs; for `freemarker` that is Operaton's template-engine module,
 * which the Tomcat and WildFly distributions bundle and Operaton Run leaves
 * out. A tag outside this table compiles too, with a warning.
 */
export const SCRIPT_FORMAT_ALIASES: Readonly<Record<string, string>> = {
  juel: 'juel',
  js: 'javascript',
  javascript: 'javascript',
  ecmascript: 'javascript',
  groovy: 'groovy',
  py: 'python',
  python: 'python',
  rb: 'ruby',
  ruby: 'ruby',
  feel: 'feel',
  freemarker: 'freemarker',
};

/**
 * Recognises a fence tag, case-insensitively, as Operaton lowercases the
 * language before the engine lookup.
 */
export function scriptFormatOf(tag: string): string | undefined {
  return SCRIPT_FORMAT_ALIASES[tag.toLowerCase()];
}

/**
 * Whether a language can be written as a fence tag: the fence lexes a tag that
 * starts with a letter, and the split below ends it at the first whitespace.
 * No known script engine registers a name outside this shape either.
 */
export function isFenceTag(language: string): boolean {
  return /^[A-Za-z][^\s`]*$/.test(language);
}

/**
 * A fence opens with this many backticks or more and closes at the first run
 * of exactly as many, one rule for the lexer, the Monarch and TextMate
 * grammars and the split below.
 */
const FENCE_MIN_LENGTH = 3;

/**
 * The shortest fence no run of backticks in the code would close. A body
 * ending in a backtick fits no fence, since the closing run would join it, so
 * callers refuse that body first.
 */
export function fenceFor(code: string): string {
  const runs = new Set(code.match(/`+/g)?.map((run) => run.length));
  let length = FENCE_MIN_LENGTH;
  while (runs.has(length)) length++;
  return '`'.repeat(length);
}

/**
 * The fence is as long as its opening run of backticks. The tag runs to the
 * first whitespace, so a scriptFormat such as
 * `http://www.java.com/java` reads whole. One line terminator after the tag is
 * dropped and `\r\n` becomes `\n`, so a CRLF checkout writes the same
 * `<bpmn:script>` as an LF one.
 */
export function splitFencedScript(raw: string): { tag: string; code: string } {
  const fence = /^`*/.exec(raw)![0].length;
  const inner = raw.slice(fence, -fence);
  const tag = /^\S*/.exec(inner)?.[0] ?? '';
  const rest = inner.slice(tag.length);
  const afterOpeningLine = rest.startsWith('\r\n')
    ? rest.slice(2)
    : rest.startsWith('\n')
      ? rest.slice(1)
      : rest;
  return { tag, code: afterOpeningLine.replace(/\r\n/g, '\n') };
}

/** The soft word between an empty fence and the path of the file it loads. */
export const SCRIPT_RESOURCE_WORD = 'from';

/** `ResourceUtil.loadResourceContent` reads these two and throws for any other scheme. */
export const SCRIPT_RESOURCE_SCHEMES = ['classpath', 'deployment'] as const;

/** The text before the first `://`; Operaton reads a path without one as `classpath`. */
export function scriptResourceScheme(path: string): string | undefined {
  const end = path.indexOf('://');
  return end === -1 ? undefined : path.slice(0, end);
}

/** Operaton evaluates a path opening with `${` or `#{` at run time, except in a `juel` script. */
export function isDynamicScriptPath(format: string, path: string): boolean {
  return EXPRESSION_OPEN.test(path) && format.toLowerCase() !== 'juel';
}

/** The nodes that hold a script: a fence, optionally followed by the path it loads. */
export type ScriptSourceNode = ScriptTask | Listener | ScriptLiteral;

export type AttributeOwner =
  | StartEvent
  | EndEvent
  | UserTask
  | ServiceTask
  | ScriptTask
  | GenericTask
  | SendTask
  | ReceiveTask
  | BusinessRuleTask
  | SubProcess
  | CallActivity
  | OnHandler
  | ThrowStatement
  | EmitStatement
  | IntermediateCatchEvent
  | RaceBranch;

export interface AttributeBlockRule {
  /** With article, for diagnostics. */
  readonly description: string;
  /**
   * `label` and `documentation` only where the element has a diagram name; a
   * handler, `throw`, `emit`, `await` or race branch refuses them as unknown.
   */
  readonly own: readonly string[];
  readonly keys: ReadonlySet<string>;
  /** Flag words lex everywhere, so a kind taking none needs the empty list to refuse them. */
  readonly flags: readonly string[];
  readonly forms: boolean;
  readonly repeats: boolean;
  /** `input` alone where Operaton refuses to deploy an output parameter. */
  readonly parameters: boolean | typeof INPUT_DIRECTION;
  /** A listener's block follows its own binding, not this. */
  readonly fields: boolean;
  /** `in` and `out` lines, the variables handed to the receiving side. */
  readonly mappings: boolean;
  readonly taskListeners: boolean;
  /** `var` lines: Operaton reads `bpmn:property` on a user task alone. */
  readonly variableDeclarations: boolean;
  /**
   * `taskPriority`, `property` and `error ... when` lines, each checked against
   * the binding. A thrown message could bind a topic, but none is written for it.
   */
  readonly externalExtras: boolean;
  /** `request` and `response` lines, read by the Connect plug-in. */
  readonly connector: boolean;
}

type BlockRuleSpec = Pick<AttributeBlockRule, 'description'> &
  Partial<Omit<AttributeBlockRule, 'keys'>>;

/** An omitted list is empty and an omitted switch is off. */
function withDefaults(spec: BlockRuleSpec): Omit<AttributeBlockRule, 'keys'> {
  return {
    own: [],
    flags: [],
    forms: false,
    repeats: false,
    parameters: false,
    fields: false,
    mappings: false,
    taskListeners: false,
    variableDeclarations: false,
    externalExtras: false,
    connector: false,
    ...spec,
  };
}

function withKeys(spec: BlockRuleSpec): AttributeBlockRule {
  const rule = withDefaults(spec);
  return {
    ...rule,
    keys: new Set([
      ...ENGINE_KEYS,
      ...rule.own,
      ...(rule.repeats
        ? [
            ...RUN_ENGINE_KEYS,
            VALUE_DOCUMENTATION_KEYS.count,
            VALUE_DOCUMENTATION_KEYS.each,
          ]
        : []),
    ]),
  };
}

const SERVICE_TASK_LIKE = {
  own: [
    ...LABEL_KEYS,
    ...SERVICE_TASK_BINDING_KEYS,
    'resultVariable',
    TASK_PRIORITY_KEY,
  ],
  repeats: true,
  parameters: true,
  fields: true,
  externalExtras: true,
  connector: true,
};

/** Legal keys only; required keys and pairings are checked separately. */
export const ATTRIBUTE_BLOCK_RULES: Readonly<
  Record<AttributeOwner['$type'], AttributeBlockRule>
> = {
  StartEvent: withKeys({
    description: 'a start event',
    // In print order.
    own: [...LABEL_KEYS, ...FORM_REFERENCE_KEYS, 'initiator'],
    forms: true,
  }),
  EndEvent: withKeys({
    description: 'an end event',
    own: LABEL_KEYS,
    parameters: INPUT_DIRECTION,
  }),
  UserTask: withKeys({
    description: 'a user task',
    own: [...LABEL_KEYS, ...USER_TASK_SETTING_KEYS],
    forms: true,
    repeats: true,
    parameters: true,
    taskListeners: true,
    variableDeclarations: true,
  }),
  ServiceTask: withKeys({
    description: 'a service task',
    ...SERVICE_TASK_LIKE,
  }),
  ScriptTask: withKeys({
    description: 'a script task',
    own: [...LABEL_KEYS, 'resultVariable'],
    repeats: true,
    parameters: true,
  }),
  GenericTask: withKeys({
    description: 'a step',
    own: LABEL_KEYS,
    repeats: true,
    parameters: true,
  }),
  SendTask: withKeys({
    description: 'a send task',
    ...SERVICE_TASK_LIKE,
  }),
  ReceiveTask: withKeys({
    description: 'a receive task',
    own: [...LABEL_KEYS, 'message'],
    repeats: true,
    parameters: true,
  }),
  BusinessRuleTask: withKeys({
    description: 'a decision step',
    ...SERVICE_TASK_LIKE,
    own: [
      ...LABEL_KEYS,
      ...BUSINESS_RULE_BINDING_KEYS,
      ...DECISION_MODIFIER_KEYS,
      'resultVariable',
      TASK_PRIORITY_KEY,
    ],
  }),
  SubProcess: withKeys({
    description: 'a subprocess',
    own: LABEL_KEYS,
    repeats: true,
    parameters: true,
  }),
  CallActivity: withKeys({
    description: 'a call',
    own: [
      ...LABEL_KEYS,
      ...CALL_TARGET_KEYS,
      ...CALLABLE_PIN_KEYS,
      'businessKey',
      'mapper',
      'mapperDelegate',
    ],
    repeats: true,
    parameters: true,
    mappings: true,
  }),
  // A boundary event and an event sub-process both refuse a mapping in Operaton.
  OnHandler: withKeys({
    description: 'an event handler',
    flags: ['alongside'],
  }),
  // The binding keys make the engine really send a thrown message, and fields
  // reach that message's class or delegate binding. The signal keys and the
  // mappings are a thrown signal's payload. Each holds for one trigger alone,
  // which the validator checks, since the table cannot see the trigger. A
  // throw writes an end event, hence `input` alone.
  ThrowStatement: withKeys({
    description: 'a throw statement',
    own: [...THROW_BINDING_KEYS, ...SIGNAL_THROW_KEYS],
    parameters: INPUT_DIRECTION,
    fields: true,
    mappings: true,
    connector: true,
  }),
  // As a throw. Operaton also never runs a link throw's mapping, and
  // BPMNscript writes a link catch without one; the validator refuses both.
  EmitStatement: withKeys({
    description: 'an emit statement',
    own: [...THROW_BINDING_KEYS, ...SIGNAL_THROW_KEYS],
    parameters: true,
    fields: true,
    mappings: true,
    connector: true,
  }),
  IntermediateCatchEvent: withKeys({
    description: 'an awaited event',
    parameters: true,
  }),
  RaceBranch: withKeys({
    description: 'a branch of an await block',
    parameters: true,
  }),
};

/**
 * The process body is the process's member block. Its keys are the header's
 * and its listeners take the execution events alone.
 */
export const PROCESS_BLOCK_RULE: AttributeBlockRule = {
  ...withDefaults({ description: 'a process', own: PROCESS_HEADER_KEYS }),
  keys: new Set(PROCESS_HEADER_KEYS),
};

interface GatewayStatementRule {
  readonly description: string;
  /** A synthesized join gateway beside the split; a loop is one gateway with a back-edge. */
  readonly join: boolean;
  readonly refuses: readonly string[];
}

const GATEWAY_STATEMENT_RULES: Readonly<
  Record<
    | 'IfStatement'
    | 'WhileStatement'
    | 'DoWhileStatement'
    | 'ParallelStatement'
    | 'RaceStatement',
    GatewayStatementRule
  >
> = {
  IfStatement: { description: 'an if statement', join: true, refuses: [] },
  WhileStatement: { description: 'a while loop', join: false, refuses: [] },
  DoWhileStatement: {
    description: 'a do-while loop',
    join: false,
    refuses: [],
  },
  ParallelStatement: {
    description: 'a parallel statement',
    join: true,
    refuses: [],
  },
  // `BpmnParse.parseEventBasedGateway` refuses `asyncAfter`.
  RaceStatement: {
    description: 'an await block',
    join: true,
    refuses: ['asyncAfter'],
  },
};

export function gatewayStatementRuleOf(
  node: AstNode,
): GatewayStatementRule | undefined {
  const rules: Readonly<Record<string, GatewayStatementRule>> =
    GATEWAY_STATEMENT_RULES;
  return rules[node.$type];
}

export function gatewayListenerEventsFor(
  rule: GatewayStatementRule,
): readonly string[] {
  return rule.join
    ? [...GATEWAY_LISTENER_EVENTS, ...GATEWAY_JOIN_LISTENER_EVENTS]
    : GATEWAY_LISTENER_EVENTS;
}

export function listenerEventsFor(rule: AttributeBlockRule): readonly string[] {
  return rule.taskListeners
    ? [...EXECUTION_LISTENER_EVENTS, ...TASK_LISTENER_EVENTS]
    : EXECUTION_LISTENER_EVENTS;
}

export function parameterDirectionsFor(
  rule: AttributeBlockRule,
): readonly string[] {
  return [
    ...(rule.parameters === true
      ? IO_DIRECTIONS
      : rule.parameters === INPUT_DIRECTION
        ? [INPUT_DIRECTION]
        : []),
    ...(rule.fields ? [FIELD_DIRECTION] : []),
    ...(rule.externalExtras ? [PROPERTY_DIRECTION] : []),
    ...(rule.connector ? CONNECTOR_DIRECTIONS : []),
  ];
}

/** Apart because `attempt` shares the `SubProcess` AST type the rules are keyed by. */
export const ATTEMPT_BLOCK_RULE: AttributeBlockRule = {
  ...ATTRIBUTE_BLOCK_RULES.SubProcess,
  description: "an 'attempt' block",
};

export function attributeBlockRuleOf(
  node: AstNode,
): AttributeBlockRule | undefined {
  const rules: Readonly<Record<string, AttributeBlockRule>> =
    ATTRIBUTE_BLOCK_RULES;
  const rule = rules[node.$type];
  if (rule && isSubProcess(node) && node.transactional) {
    return ATTEMPT_BLOCK_RULE;
  }
  return rule;
}
