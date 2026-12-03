// A case pins a program's whole diagnostic list in report order; a warning
// carries a `warning:` prefix.

import { beforeAll, describe, expect, test } from 'vitest';
import { EmptyFileSystem } from 'langium';
import { DiagnosticSeverity } from 'vscode-languageserver-types';
import { validationHelper, type ValidationResult } from 'langium/test';
import type { FormField, Model } from '@bpmn-script/language';
import {
  AFTER_SHAPE_MESSAGE,
  alongsideMessage,
  AT_SHAPE_MESSAGE,
  BLOCK_TAKE_MESSAGE,
  blockMemberMessage,
  booleanDefaultMessage,
  BUILTIN_REQUIRED_FIELDS,
  CANCEL_ALONGSIDE_MESSAGE,
  CANCEL_END_PLACEMENT_MESSAGE,
  CANCEL_HOSTLESS_MESSAGE,
  CANCEL_NO_CODE_MESSAGE,
  CANCEL_NOT_AWAITED_MESSAGE,
  CANCEL_NOT_RAISED_MESSAGE,
  cancelEndWithoutHandlerMessage,
  cancelHandlerWithoutEndMessage,
  candidateStarterMessage,
  CALL_TARGET_BOTH_MESSAGE,
  CALL_TARGET_MISSING_MESSAGE,
  CASE_VERSION_TAG_MESSAGE,
  caseCallMapperMessage,
  catchTriggerMessage,
  COMPENSATE_TYPO_MESSAGE,
  compensationOnHandlerMessage,
  COMPENSATION_ALONGSIDE_MESSAGE,
  COMPENSATION_BINDINGS_MESSAGE,
  COMPENSATION_NO_CODE_MESSAGE,
  COMPENSATION_PLACEMENT_MESSAGE,
  COMPENSATION_TARGET_MESSAGE,
  COMPOSITE_OPERAND_MESSAGE,
  conditionSettingShapeMessage,
  CONDITIONAL_TYPO_MESSAGE,
  CONNECTOR_ID_TEMPLATE_MESSAGE,
  connectorBindingMessage,
  connectorHostMessage,
  compositeDelegateMessage,
  constraintMisfitMessage,
  createBpmnScriptServices,
  DEAD_LOOP_MESSAGE,
  decisionModifierMessage,
  diagnosticText,
  DECLARATION_SETTINGS_ONLY_MESSAGE,
  declarationTemplateMessage,
  declarationWithoutDstMessage,
  declarationLinkWithoutSrcMessage,
  dueDateShapeMessage,
  duplicateConditionStartMessage,
  duplicateNamedStartMessage,
  duplicateValueMessage,
  ELEMENT_FIELD_BINDINGS,
  emitTriggerMessage,
  EMPTY_CODE_MESSAGE,
  EMPTY_CONNECTOR_ID_MESSAGE,
  EMPTY_STRING_VALUE_MESSAGE,
  emptyEnumMessage,
  emptyFieldMessage,
  emptyLoopBodyMessage,
  END_CONDITION_MESSAGE,
  END_TIMER_MESSAGE,
  END_TRIGGER_NO_CODE_MESSAGES,
  endTriggerMessage,
  ENGINE_KEYS,
  GOTO_UNDO_STEP_MESSAGE,
  gotoHandlerMessage,
  enumDefaultMessage,
  ESCALATION_NO_MESSAGE_MESSAGE,
  EVERY_SHAPE_MESSAGE,
  fieldBindingMessage,
  fieldValueMessage,
  flagFalseMessage,
  flagNotTrueMessage,
  formKeyAndRefMessage,
  formatPlainWordList,
  FORM_NEVER_OFFERED_MESSAGE,
  FORM_REF_BINDING_MESSAGE,
  FORM_REF_MISSING_MESSAGE,
  formFieldDirectionMessage,
  formFieldSettingsOnlyMessage,
  gatewayTakeMessage,
  handlerAsListenerMessage,
  HANDLER_DUPLICATE_RULE,
  headerLiteralMessage,
  HISTORY_TIME_TO_LIVE_MESSAGE,
  HISTORY_TIME_TO_LIVE_NONE,
  booleanShapeMessage,
  hostedHandlerStartMessage,
  hyphenNameMessage,
  INITIATOR_SHADOWED_MESSAGE,
  integerBoundMessage,
  intoBranchMessage,
  isoDateDefaultMessage,
  joinSettingKey,
  JUEL_RESERVED_WORDS,
  juelKeywordMessage,
  LINK_CATCH_FLOW_MESSAGE,
  LINK_IN_RACE_MESSAGE,
  linkThrowNeverRunsMessage,
  LINK_AWAIT_PARAMETERS_MESSAGE,
  LINK_EMIT_PARAMETERS_MESSAGE,
  LISTENER_FIELD_BINDINGS,
  LISTENER_TIMER_PAYLOAD_MESSAGE,
  literalElBindingMessage,
  loopJoinKeyMessage,
  MAP_DECISION_RESULT_UNREAD_MESSAGE,
  MAPPING_HEAD_MESSAGE,
  MAPPING_PLACEMENT_MESSAGE,
  MAPPING_WHEN_MESSAGE,
  missingBuiltinFieldMessage,
  NAMED_BOUNDARY_MESSAGE,
  NESTED_START_FORM_MESSAGE,
  NESTED_START_INITIATOR_MESSAGE,
  NESTED_TEMPLATE_MESSAGE,
  noDefaultStartMessage,
  noFieldHostMessage,
  noFlowToObserveMessage,
  noJobMessage,
  noMappingHostMessage,
  nonBooleanConditionMessage,
  noPerRunJobMessage,
  noPropertyHostMessage,
  noVarHostMessage,
  numberDefaultMessage,
  onTriggerMessage,
  processListenerEventMessage,
  PROCESS_VAR_SETTINGS_MESSAGE,
  outputParameterRefusedMessage,
  ELSE_FAIL_BESIDE_ELSE_MESSAGE,
  ELSE_FAIL_BESIDE_UNCONDITIONED_MESSAGE,
  ELSE_FAIL_WITHOUT_CONDITION_MESSAGE,
  elseFailWordMessage,
  PARALLEL_ELSE_BESIDE_UNCONDITIONED_MESSAGE,
  PARALLEL_ELSE_WITHOUT_CONDITION_MESSAGE,
  PARALLEL_ROUTE_TAIL_MESSAGE,
  PARALLEL_SECOND_ELSE_MESSAGE,
  PARAMETER_HOSTS_MESSAGE,
  PATTERN_LETTERS_MESSAGE,
  PATTERN_VALUE_MESSAGE,
  patternMisfitMessage,
  priorityShapeMessage,
  propertyValueMessage,
  prunedJoinMessage,
  quotedCodeMessage,
  raceDuplicateMessage,
  refusedHeadKeyMessage,
  REPEAT_COUNT_MESSAGE,
  REPEATED_OUTPUT_MESSAGE,
  resultVariableBindingMessage,
  resultVariableUnreadMessage,
  RETRY_CYCLE_SHAPE_MESSAGE,
  ROUTES_ELSE_BESIDE_UNCONDITIONED_MESSAGE,
  ROUTES_ELSE_LAST_MESSAGE,
  ROUTES_ELSE_ON_REPEATED_MESSAGE,
  ROUTES_NO_CONDITION_MESSAGE,
  ROUTES_SECOND_ELSE_MESSAGE,
  RUN_JOB_PRIORITY_MESSAGE,
  runWithoutClauseMessage,
  scriptListenerFieldMessage,
  SECOND_BUSINESS_KEY_FIELD_MESSAGE,
  SECOND_DEFAULT_START_MESSAGE,
  SECOND_PAREN_VALUE_MESSAGE,
  SIGNAL_IN_ONLY_MESSAGE,
  STOP_AFTER_ROUTES_MESSAGE,
  STOP_FIRST_MESSAGE,
  stopAfterCompoundMessage,
  THROW_FIELD_BINDINGS,
  selfAttachedHostMessage,
  settingsOnlyMessage,
  shellFieldExpressionMessage,
  shellFlagValueMessage,
  START_AFTER_IMPLICIT_START_MESSAGE,
  START_TRIGGER_IN_HANDLER_MESSAGE,
  startMessageExpressionMessage,
  startTriggerMessage,
  templateAsClassMessage,
  TENANT_BESIDE_DEPLOYMENT_MESSAGE,
  throwTriggerMessage,
  TIMER_PAYLOAD_MESSAGE,
  timerJobKeyTwiceMessage,
  topicBindingMessage,
  twoUndoBlocksMessage,
  UNDO_BLOCK_ONE_STEP_MESSAGE,
  UNDO_STEP_HOST_MESSAGE,
  REPEATED_UNDO_TARGET_MESSAGE,
  TYPE_VALUE_MESSAGE,
  unknownBuiltinFieldMessage,
  unknownDeclarationKindMessage,
  unknownDirectionMessage,
  unknownFormFieldSettingMessage,
  VALIDATOR_EMPTY_MESSAGE,
  valuesOnNonEnumMessage,
  VERSION_SHAPE_MESSAGE,
  START_FORM_VERSION_EXPRESSION_MESSAGE,
  VERSION_TAG_LENGTH_MESSAGE,
  VERSION_TAG_LITERAL_MESSAGE,
  versionTagClashMessage,
} from '@bpmn-script/language';
import {
  BLOCK_HOSTS,
  ENGINE_SETTINGS,
  engineItems,
  EXTERNAL_HOSTS,
  FENCE,
  FORM_HOSTS,
  LABEL_HOSTS,
  PARAMETER_HOSTS,
} from './helpers/block-hosts.js';
import {
  type TextDiagnostic,
  UNREACHABLE,
  undeclaredVariable as undeclared,
  withTextMessages,
} from './helpers/diagnostics.js';

let validate: (input: string) => Promise<ValidationResult<Model>>;

beforeAll(() => {
  const services = createBpmnScriptServices(EmptyFileSystem);
  validate = validationHelper<Model>(services.BpmnScript);
});

const textOf = (d: TextDiagnostic): string =>
  d.severity === DiagnosticSeverity.Warning
    ? `warning: ${d.message}`
    : d.message;

async function diagnosticsOf(source: string): Promise<string[]> {
  const { diagnostics } = await validate(source);
  return withTextMessages(diagnostics).map(textOf);
}

async function placedDiagnosticsOf(source: string): Promise<unknown[]> {
  const { diagnostics } = await validate(source);
  return withTextMessages(diagnostics).map((d) => [d.range, textOf(d)]);
}

const rangeOf = (source: string, text: string) => ({
  start: { line: 0, character: source.indexOf(text) },
  end: { line: 0, character: source.indexOf(text) + text.length },
});

const warn = (message: string) => `warning: ${message}`;
const unboundSend = (statement: string) =>
  warn(
    `'${statement}' sends nothing without a 'class', 'expression', 'delegate', 'topic', or 'connector'`,
  );

type Case = [title: string, source: string, expected: string[]];

/** End events in BPMN: Operaton refuses to deploy an output parameter on one. */
const INPUT_ONLY_PARAMETER_HOSTS = new Set(['end', 'throw']);

function checks(concern: string, cases: Case[]): void {
  describe(concern, () => {
    test.each(cases)('%s', async (_title, source, expected) => {
      expect(await diagnosticsOf(source)).toEqual(expected);
    });
  });
}

/** One form, a field `f<i>` per row; an enum gets a value to keep its empty-values warning out. */
function formFieldRows(
  concern: string,
  rows: Array<
    [setting: string, type: string, expected: (id: string) => string[]]
  >,
): Case {
  const fields = rows.map(
    ([setting, type], i) =>
      `f${i}: ${type} (${setting})${type === 'enum' ? ' { a }' : ''}`,
  );
  return [
    concern,
    `process p { start S { form { ${fields.join(' ')} } } }`,
    rows.flatMap(([, , expected], i) => expected(`f${i}`)),
  ];
}

const nonBooleanCondition = (shape: string) =>
  nonBooleanConditionMessage(shape, 'condition');
const fieldBinding = (subject: string, written?: string) =>
  fieldBindingMessage(
    subject,
    written === undefined ? [] : [written],
    ELEMENT_FIELD_BINDINGS,
  );
const formField = (id: string, type: string) => ({ id, type }) as FormField;
const constraintMisfit = (
  name: string,
  id: string,
  type: string,
  fits: string,
) => constraintMisfitMessage(name, formField(id, type), [fits]);
const patternMisfit = (id: string, type: string) =>
  patternMisfitMessage(formField(id, type));
const valuesOnNonEnum = (id: string, type: string) =>
  valuesOnNonEnumMessage(type, id);

const typeMismatch = (
  name: string,
  type: string,
  context: string,
  op: string,
) =>
  `variable '${name}' of type '${type}' cannot be used in ${context} with '${op}'`;
const stringAgainstNumber = (name: string, op: string) =>
  warn(
    `variable '${name}' of type 'string' is compared with a number using '${op}'\n` +
      'note: the engine converts the text to a number and fails when it holds none',
  );
const messageStartTwice = (name: string) =>
  `another process in this file starts on message "${name}"\n` +
  'note: Operaton refuses to deploy two message starts of one name';
const SHARED_ID_NOTE =
  'note: the compiled file can hold only one element with that id';
const noFlowSteps = (name: string) =>
  `process '${name}' has no flow steps\n` +
  'note: a process needs at least one step on its main flow, and handlers alone do not start it';
const blockNoFlowSteps = (kind: string, name: string) =>
  `${kind} named '${name}' has no flow steps\n` +
  `note: ${kind} needs at least one step on its main flow, and handlers alone do not start it`;
const RESERVED_SHAPES =
  `'Gateway_..._(split|join|fork|loop|race)', 'Flow_..._...', 'Throw_', ` +
  `'EventSubProcess_', 'Boundary_', 'Catch_', 'EndEvent_Boundary_', ` +
  `'StartEvent_EventSubProcess_', 'EndEvent_EventSubProcess_', '_di', ` +
  `'BPMNDiagram_', and 'BPMNPlane_'`;
const reservedName = (name: string, subject = 'statement') =>
  `${subject} name '${name}' matches a reserved id pattern\n` +
  `note: the shapes ${RESERVED_SHAPES} are reserved for ids the compiler generates`;
const mintedTerminal = (
  name: string,
  role: string,
  container: string,
  subject = 'statement',
) =>
  `${subject} name '${name}' is the id generated for the implicit ${role} event of '${container}'\n` +
  'help: choose another name';
const duplicateVariable = (name: string, process: string) =>
  `variable '${name}' is already declared in process '${process}'`;
const duplicateStepName = (name: string, process: string) =>
  `step name '${name}' is already used by another step in process '${process}'\n` +
  `note: 'goto ${name}' would be ambiguous`;
const duplicateHandlerName = (name: string, process: string) =>
  `name '${name}' is already used in process '${process}'\n` +
  'note: the compiled file can hold only one element with that id';
const stepNameEqualsProcess = (name: string) =>
  `step name '${name}' equals the process id\n` +
  'note: the compiled document can hold only one element with that id';
const TYPE_CLASH_NOTE =
  'note: the engine converts each value on its own and keeps no per-process variable type';
const catchBindingTypeClash = (name: string, prior: string) =>
  warn(
    `catch-binding variable '${name}' is typed 'string', but '${name}' is already declared as '${prior}'\n${TYPE_CLASH_NOTE}`,
  );
const formFieldTypeClash = (id: string, type: string, prior: string) =>
  warn(
    `form field '${id}' is typed '${type}', but '${id}' is already declared as '${prior}'\n${TYPE_CLASH_NOTE}`,
  );

const duplicateSetting = (key: string) => `duplicate setting '${key}'`;
const notValidOn = (key: string, description: string) =>
  `setting '${key}' is not valid on ${description}`;
const flagNotValidOn = (flag: string, description: string) =>
  `flag '${flag}' is not valid on ${description}`;
const bindingNotAName = (field: string) =>
  'this catch binding names a value instead of a variable\n' +
  `note: a catch binding names the variable the caught ${field} lands in\n` +
  `help: write '${field}: <name>'`;
const barewordName = (trigger: string, text: string) =>
  `a ${trigger} name is the text the engine matches by name, not a declared name\n` +
  `help: write '${trigger}("${text}")'`;
const quotedBoolean = (key: string) => booleanShapeMessage(key);
const unquotedText = (key: string) =>
  `setting '${key}' is not a quoted string or a "\${...}" expression\n` +
  'help: put the value in quotes';
const SERVICE_BINDINGS = `'class', 'expression', 'delegate', 'topic', 'type', or 'connector'`;
const DECISION_BINDINGS = `'class', 'expression', 'delegate', 'topic', 'type', 'connector', or 'decision'`;
/** No `type`: a thrown message has no member block for a built-in behaviour's fields. */
const THROW_BINDINGS = `'class', 'expression', 'delegate', 'topic', or 'connector'`;
const LISTENER_BINDINGS = `'class', 'expression', or 'delegate'`;
const scriptListenerBindingConflict = (subject: string) =>
  `${subject} declares more than one binding: 'class' and a fenced script body\n` +
  `note: exactly one of ${LISTENER_BINDINGS}, or a fenced script body, is allowed`;
const emptyListenerExpression =
  "setting 'expression' is empty\nnote: the engine evaluates the empty text and does nothing";
const emptyBinding = (key: string, noun: string) =>
  `setting '${key}' is empty\nhelp: name the ${noun}`;
const bindingRequired = (subject: string, keys: string, alternative = '') =>
  `${subject} has no ${keys} setting${alternative}`;
const bindingConflict = (subject: string, written: string, keys: string) =>
  `${subject} declares more than one binding: ${formatPlainWordList(
    written.split(', ').map((key) => `'${key}'`),
    'and',
  )}\n` + `note: exactly one of ${keys} is allowed`;
const MAP_DECISION_RESULT =
  "setting 'mapDecisionResult' must be 'singleEntry', 'singleResult', 'collectEntries', or 'resultList'";

const noFormBlock = (description: string) =>
  `${description} cannot declare a 'form' block\n` +
  'note: forms belong on start events and user tasks';
const oneFormBlock = (description: string) =>
  `${description} has a second 'form' block\n` +
  "note: it may declare one 'form' block at most";
const duplicateFormField = (id: string) => `duplicate form field '${id}'`;
const formFieldType = (id: string, type: string) =>
  `form field '${id}' has type '${type}', which a form cannot use\n` +
  'help: use string, number, boolean, date, or enum';

const noParameters = (description: string) =>
  `${description} cannot declare an 'input' or 'output' parameter\n${PARAMETER_HOSTS_MESSAGE}`;
const duplicateParameter = (direction: string, name: string) =>
  `duplicate '${direction}' parameter '${name}'`;
const EMPTY_MAP_KEY =
  'this map entry has an empty key\n' +
  'help: name the key its value is looked up by';
const taskListenerOnly = (event: string, description: string) =>
  `'on ${event}' is a task listener, which only a user task has\n` +
  `note: ${description} takes 'start' or 'end'`;
const unknownListenerEvent = (event: string, events: string) =>
  `unknown listener event '${event}'\nhelp: write ${events}`;
const USER_LISTENER_EVENTS = `'start', 'end', 'create', 'assignment', 'complete', 'update', 'delete', or 'timeout'`;
const LISTENER_PARTICLE_ONLY = "only 'on timeout' takes a particle";

const codeNotDeclared = (trigger: string, name: string) =>
  `'${name}' is not declared\nhelp: add '${trigger} ${name}' to the process`;

const unsupportedScriptTag = (subject: string, tag: string) =>
  warn(
    `${subject} has an unsupported language tag '${tag}'\n` +
      'note: the engine looks the language up when the script first runs and fails there unless a JSR-223 engine registers that name\n' +
      "help: use 'juel', 'js', 'javascript', 'ecmascript', 'groovy', 'py', 'python', " +
      "'rb', 'ruby', 'feel', or 'freemarker'",
  );
const emptyScript = (subject: string) =>
  warn(
    `${subject} has an empty script body\nnote: the engine runs it and it does nothing`,
  );
const unterminatedScript = (name: string) =>
  `script task '${name}' has a malformed or unterminated fenced script body\n` +
  'note: a script is a closed ```<lang> ... ``` block';

/** `ScriptingEngines.getScriptEngineForLanguage` lowercases the tag, so a mixed-case alias resolves. */
const SCRIPT_TAG_MATRIX: ReadonlyArray<
  readonly [tag: string, warned: boolean]
> = [
  ['juel', false],
  ['JavaScript', false],
  ['ecmascript', false],
  ['freemarker', false],
  ['cobol', true],
];

function scriptTagCases(
  buildSource: (tag: string) => string,
  subject: string,
): Case[] {
  return SCRIPT_TAG_MATRIX.map(([tag, warned]) => [
    `${subject} ${warned ? 'warns on' : 'accepts'} the '${tag}' tag`,
    buildSource(tag),
    warned ? [unsupportedScriptTag(subject, tag)] : [],
  ]);
}

const emptyBranch = (what: string) => `the ${what} has no steps`;
const emptyNumberedBranch = (index: number, keyword: string) =>
  `branch ${index} of the '${keyword}' statement has no steps`;
const blockParameter = (direction: string) =>
  blockMemberMessage(`an '${direction}' parameter`, 'configures');
const BLOCK_LISTENER = blockMemberMessage('a listener', 'observes');
const gotoIntoBranch = (target: string, keyword: 'parallel' | 'await') =>
  intoBranchMessage(`goto ${target}`, 'goto', keyword);
const unresolvedStatement = (name: string) =>
  `nothing named '${name}' is in reach here`;
const missingStep = (name: string) => `no step named '${name}' in this process`;
const missingHost = (name: string) =>
  `no step named '${name}' in this process to attach to`;
const reservedWordAsName = (word: string) =>
  `'${word}' is a reserved word and cannot be a plain name here\n` +
  `help: to use '${word}' as the name, write it in backticks as '\`${word}\`'`;
const reservedWord = (word: string) =>
  `'${word}' is a reserved word and cannot be a plain name here\n` +
  `help: to refer to a variable named '${word}', write the quoted raw expression "\${${word}}"`;

const BINDING_VALUE = "setting 'binding' must be 'latest' or 'deployment'";
const BINDING_IS_VERSION =
  "'binding: version' is not a binding mode\n" +
  "help: write 'version: <number>'";
const bindingVersionClash = (subject: string) =>
  `${subject} combines 'binding' and 'version'\n` +
  "help: write 'version: <number>' to pin a specific version, or 'binding: latest' or 'binding: deployment' for the other modes";
const MAPPING_ORDER_NOTE =
  'note: the engine applies each mapping in order, so the later one wins';
const duplicateMapping = (direction: string, target: string) =>
  warn(
    `duplicate '${direction}' mapping target '${target}'\n${MAPPING_ORDER_NOTE}`,
  );
const duplicateAllMapping = (direction: string) =>
  warn(`duplicate '${direction} *' mapping\n${MAPPING_ORDER_NOTE}`);

const startNotFirst = (name: string) =>
  `'start ${name}' is neither a top-level statement nor the first statement of its block\n` +
  'note: a start event cannot have incoming flows\n' +
  'help: put the start at the top level of its process, or first in its subprocess, attempt block, or event-handler body';
const startAfterLiveChain = (name: string) =>
  `the statement before 'start ${name}' still flows on to it\n` +
  'note: a start opens an entry of its own and takes no incoming flow\n' +
  "help: close that flow first with 'end', 'throw', or 'goto', or move the start ahead of that step";
const NESTED_START_CONTAINERS: ReadonlyArray<
  [kind: string, wrap: (body: string) => string]
> = [
  ['a subprocess', (body) => `process p { subprocess S { ${body} } }`],
  ['an attempt block', (body) => `process p { attempt S { ${body} } }`],
  [
    'a handler body',
    (body) => `process p { error X user T on error(X) { ${body} } }`,
  ],
];
const startTriggerInBlock = (kind: string) =>
  `the start of ${kind} cannot carry a trigger\n` +
  `note: only the process's own start carries a trigger, and ${kind} is entered from the step before it\n` +
  "help: put the trigger on an 'on' handler inside the block if it should react to an event";
const START_CONDITION_REQUIRED =
  'a condition start has no condition\n' +
  "help: write 'start S condition(amount > 100)'";
const START_CONDITION_NO_CODE =
  'a condition start holds a quoted string instead of a condition\n' +
  "help: write the condition itself: 'start S condition(amount > 100)'";
const START_CONDITION_ONLY =
  'only a condition start takes a condition expression';
const startNameRequired = (trigger: string) =>
  `a ${trigger} start has no ${trigger} name\n` +
  `note: the engine matches ${trigger}s by name`;
const START_PARTICLE_ONLY = 'only a timer start takes a particle';

const unknownParticle = (word: string) =>
  `unknown timer particle '${word}'\nhelp: write 'after', 'at', or 'every'`;
const REPEATING_INTERRUPTS =
  'a repeating timer that interrupts its scope fires at most once\n' +
  "help: add 'alongside' to let it repeat, or give it a duration instead";

const HANDLER_PLACEMENT =
  'this event handler sits inside a branch or loop body\n' +
  'note: a handler handles events for a whole scope\n' +
  'help: move it directly into the body of a process, a subprocess, an attempt block, or another event handler';
const HANDLER_TRAILING =
  'this event handler comes before a step of its body\n' +
  'note: event handlers read like catch blocks\n' +
  'help: move it after the last step of this body';
const nameless = (trigger: string) =>
  `a ${trigger} handler has no ${trigger} name\n` +
  `note: the engine matches ${trigger}s by name`;
const CONDITION_REQUIRED =
  'a condition handler has no condition\n' +
  "help: write 'on condition(amount > 100)'";
const CONDITION_NO_CODE =
  'a condition handler holds a quoted string instead of a condition\n' +
  "help: write the condition itself: 'on condition(amount > 100)'";
const CONDITION_ONLY = "only 'on condition' takes a condition expression";
const PARTICLE_ONLY = "only 'on timer' takes a particle";
const noBindings = (trigger: string) =>
  `a ${trigger} carries no code to bind\n` +
  "note: '(code: c)' bindings belong to error and escalation handlers";
const handlerDuplicate = (trigger: string, caught: string, scope: string) => {
  const text =
    `another 'on ${trigger}' handler already catches ${caught} on scope '${scope}'\n` +
    `note: ${HANDLER_DUPLICATE_RULE[trigger]}`;
  return trigger === 'error' ? warn(text) : text;
};
const everyEvent = 'every event of this kind';
const code = (value: string) => `code '${value}'`;
const eventName = (value: string) => `name '${value}'`;
const escalationCatchAllBesideCoded = (scope: string) =>
  `an 'on escalation' handler with no code sits beside one with a code on scope '${scope}'\n` +
  'note: the code-less one would catch every escalation, and Operaton refuses the pair\n' +
  'help: give both a code, or keep one';

const illegalHost = (name: string, kind: string) =>
  `this boundary event attaches to '${name}', which is ${kind}\n` +
  'note: a boundary event can only attach to an activity: a user, service, script, ' +
  'send, or receive task, a step, a decision step, a subprocess, an attempt block, or a call';
const escalationHost = (name: string, kind: string) =>
  `this escalation boundary attaches to '${name}', which is ${kind}\n` +
  'note: an escalation boundary can only attach to a subprocess, an attempt block, a call, or a user task';

const cancelHost = (name: string, kind: string) =>
  `this cancel handler attaches to '${name}', which is ${kind}\n` +
  "note: a cancel handler can only attach to an 'attempt' block, since it catches that block being given up";

const codeRequired = (
  subject: 'a thrown' | 'an emitted',
  trigger: string,
  keyword: 'throw' | 'emit',
) =>
  `${subject} ${trigger} names no code\n` +
  `help: write '${keyword} ${trigger}(<CODE>)'`;
const emptyThrownMessage =
  "the thrown message's name is empty\n" +
  'help: remove the empty name, or write one';
const noImplementation = (key: string, subject: string) =>
  `setting '${key}' is not valid on ${subject}\n` +
  'note: an implementation is what makes the engine send a message, so only a message carries one';
const nameRequired = (subject: string, kind = 'message') =>
  `${subject} has no ${kind} name\n` +
  `note: the engine matches ${kind}s by name`;
const awaitNameRequired = (kind: string) =>
  nameRequired(`an awaited ${kind}`, kind);
const AWAIT_CONDITION_REQUIRED =
  'an awaited condition has no condition\n' +
  "help: write 'await condition(amount > 100)'";
const AWAIT_CONDITION_NO_CODE =
  'an awaited condition holds a quoted string instead of a condition\n' +
  "help: write the condition itself: 'await condition(amount > 100)'";
const AWAIT_CONDITION_ONLY =
  "only 'await condition' takes a condition expression";
const AWAIT_PARTICLE_ONLY = "only 'await timer' takes a particle";

const linkNoCatch = (name: string) =>
  `no 'await link("${name}")' catches this link\n` +
  'note: the engine refuses to deploy an emitted link with no catch of its name\n' +
  'help: write one where the flow should continue';
const linkOtherContainer = (name: string) =>
  `'emit link("${name}")' and its 'await link' sit in different scopes\n` +
  "note: a link cannot cross a subprocess or handler boundary, the same way a 'goto' cannot\n" +
  'help: put both in the same process, subprocess, or handler body';
const linkIntoBranch = (name: string, keyword: 'parallel' | 'await') =>
  intoBranchMessage(`emit link("${name}")`, 'emit link', keyword);
const linkNameTaken = (name: string) =>
  `another 'await link("${name}")' already catches this link\n` +
  'note: the engine keeps one catch per link name in the whole file, even across subprocesses';
const linkUnused = (name: string) =>
  `no 'emit link("${name}")' names this catch\n` +
  'note: the catch and the steps after it never run';
const gotoToLink = (target: string) =>
  `'goto ${target}' targets an awaited link\n` +
  "note: a link catch is entered by 'emit link' of the same name, not by a sequence flow";

const declarationNotAString = (kind: string, key: string) =>
  `the ${key} of an ${kind} declaration is not a quoted string`;
const declarationEmpty = (kind: string, key: string) =>
  `the ${key} of an ${kind} declaration is empty`;
const alreadyDeclared = (kind: string, name: string) =>
  `'${name}' is already declared in this process\n` +
  `note: '${kind}(${name})' would be ambiguous`;
const duplicateDeclaredCode = (kind: string, code: string, owner: string) =>
  `${kind} code '${code}' is already declared by '${owner}'\n` +
  'note: two declarations cannot share a code';

const notAnEngineId = (name: string) =>
  `'${name}' is not an id Operaton deploys\n` +
  "note: the name becomes the element's id, and Operaton validates every id against 'BPMN20.xsd' as an 'xs:ID', which is ASCII letters, digits, '_', '-' and '.', starting with a letter or '_'";

checks('Validation - names in backticks', [
  [
    'a keyword, a dot and a trailing hyphen in backticks are ids Operaton deploys',
    'process `process` { start `start` user `Task.1` user `Review-` goto `end` end `end` }',
    [],
  ],
  [
    'text no id may hold is refused at the name',
    'process p { start S user `a b` step `1st` end E }',
    [notAnEngineId('a b'), notAnEngineId('1st')],
  ],
  [
    'a name in backticks and its twin collide, and the note spells the goto in backticks',
    'process p { start S user `Task.1` step `Task.1` end E }',
    [
      "step name 'Task.1' is already used by another step in process 'p'\n" +
        "note: 'goto `Task.1`' would be ambiguous",
    ],
  ],
  [
    'backticks do not free a shape kept for generated ids',
    'process p { start S user `Flow_A.B_C` end E }',
    [reservedName('Flow_A.B_C')],
  ],
  [
    'a code in backticks is read where a code is read',
    'process p { error `Payment failed`(code: "PF") start S throw error(`Payment failed`) }',
    [],
  ],
  [
    'a variable in backticks is refused',
    'process p { var x: number start S if (`x` > 1) { end A } end E }',
    [
      "'x' in backticks is not a variable\n" +
        'note: backticks spell a declared name; an expression reads a variable by its plain name\n' +
        `help: to refer to a variable named 'x', write the quoted raw expression "\${x}"`,
    ],
  ],
  [
    'a variable no JUEL identifier spells is reached through a string key in the help',
    'process p { var `a b`: number var `my-var`: number start S if (`a b` > 1 || `my-var` > 1) { end A } end E }',
    ['a b', 'my-var'].map(
      (name) =>
        `'${name}' in backticks is not a variable\n` +
        'note: backticks spell a declared name; an expression reads a variable by its plain name\n' +
        `help: to refer to a variable named '${name}', write the quoted raw expression "\${execution.getVariable('${name}')}"`,
    ),
  ],
]);

checks('Validation - variables in expressions', [
  [
    'expressions type-check variables against their declared types',
    `process p {
  var name: string
  var flag: boolean
  var x: any
  if (amount > 1000) { user A }
  user T(formKey: forms.review)
  service S(expression: someBareword)
  service S2(class: com.example.X)
  if (name > 1000) { user A2 }
  if (flag + 1 > 0) { user A3 }
  if (x > 1000) { user A4 }
}`,
    [
      warn(undeclared('amount')),
      stringAgainstNumber('name', '>'),
      typeMismatch('flag', 'boolean', 'an arithmetic expression', '+'),
    ],
  ],
  [
    "a variable's declared type gates which operators accept it",
    `process p {
  var amount: number
  if (amount > 1000) { user A }
  if (amount >= 1000) { user A2 }
  if (amount && true) { user A3 }
}`,
    [typeMismatch('amount', 'number', 'a logical expression', '&&')],
  ],
  [
    "an undeclared variable in an 'on condition' expression warns the same way",
    `process p { on condition(amount > 100) { user A } }`,
    [noFlowSteps('p'), warn(undeclared('amount'))],
  ],
  [
    "a declared variable in an 'on condition' expression is clean",
    `process p { var amount: number on condition(amount > 100) { user A } }`,
    [noFlowSteps('p')],
  ],
  [
    "a string-typed variable in an 'on condition' comparison with a number warns",
    `process p { var amount: string on condition(amount > 100) { user A } }`,
    [noFlowSteps('p'), stringAgainstNumber('amount', '>')],
  ],
]);

checks('Validation - barewords in engine-side attribute values', [
  [
    'each engine-side attribute treats a bareword as text, a variable, or a bad date consistently',
    `process p {
  user U(candidateGroups: approvers)
  user U2(candidateUsers: approvers)
  user U3(assignee: demo, candidateUsers: demo)
  user U4(assignee: john-doe)
  service V(expression: "\${bean.run()}", resultVariable: approvers)
  user U5(dueDate: approvers)
  user U6(followUpDate: approvers)
  user U7(asyncBefore: true, retryCycle: approvers)
  user U8(priority: deadline)
  user U9(asyncBefore: true, jobPriority: deadline)
  call C(process: "q", businessKey: deadline)
}`,
    [
      warn(undeclared('deadline')),
      warn(undeclared('deadline')),
      warn(undeclared('deadline')),
      unquotedText('dueDate'),
      unquotedText('followUpDate'),
      unquotedText('retryCycle'),
    ],
  ],
]);

checks('Validation - a JUEL keyword or a hyphen in a rendered name', [
  ...JUEL_RESERVED_WORDS.map((word): Case => [
    `'${word}' is an operator to the engine as a variable and as a property, in and outside a raw template`,
    `process p { var ${word}: boolean var order: json if (${word}) { user A } if (order.${word}) { user B } if ("\${order.${word}}") { user C } }`,
    [
      juelKeywordMessage(word, `execution.getVariable('${word}')`),
      juelKeywordMessage(word, `execution.getVariable('${word}')`),
      juelKeywordMessage(word, `order['${word}']`),
      juelKeywordMessage(word, `order['${word}']`),
    ],
  ]),
  [
    'a JUEL keyword or hyphen inside a template scans the same way everywhere',
    `process p {
  var order: json
  if ("\${order.true}") { user A }
  if ("\${items[0].and}") { user A2 }
  user A3(assignee: "\${map['x.and'] == 'a.or'} or.and \${b}")
  if (order.line.is-paid) { user A5 }
  if (my-flag) { user A6 }
  user U for each x in order.line-items
  service S(class: com.example.mod) service T(topic: order-events)
  user A4 { on timeout after "\${order.and}"(class: "c.X") }
}`,
    [
      juelKeywordMessage('true', "order['true']"),
      juelKeywordMessage('and', "items[0]['and']"),
      hyphenNameMessage('is-paid', "order.line['is-paid']"),
      hyphenNameMessage('my-flag', "execution.getVariable('my-flag')"),
      warn(undeclared('my-flag')),
      hyphenNameMessage('line-items', "order['line-items']"),
      juelKeywordMessage('and', "order['and']"),
    ],
  ],
  [
    'a hyphenated variable scans as a subtraction',
    `process p { var my-flag: boolean if (my-flag) { user A } }`,
    [hyphenNameMessage('my-flag', "execution.getVariable('my-flag')")],
  ],
  [
    'a bare collection name is looked up as a variable, not evaluated',
    `process p { var check-close: json user U for each x in check-close }`,
    [],
  ],
  [
    'a bare in-mapping source is copied by name, not evaluated',
    `process p { var check-close: json call C(process: "q") { in y = check-close } }`,
    [],
  ],
]);

const CONDITION_POSITIONS: Array<[title: string, at: (c: string) => string]> = [
  ['if', (c) => `process p { var n: number if (${c}) { user A } }`],
  [
    'else if',
    (c) =>
      `process p { var n: number var f: boolean if (f) { user A } else if (${c}) { user B } }`,
  ],
  ['while', (c) => `process p { var n: number while (${c}) { user A } }`],
  [
    'do ... while',
    (c) => `process p { var n: number do { user A } while (${c}) }`,
  ],
  [
    'a parallel branch head',
    (c) =>
      `process p { var n: number parallel { if (${c}) { user A } { user B } } }`,
  ],
  [
    "a step's route",
    (c) =>
      `process p { var n: number service S(class: "a.B") then { if (${c}) { user A } } }`,
  ],
  [
    'a condition handler',
    (c) => `process p { var n: number user A on condition(${c}) { user B } }`,
  ],
  [
    'a condition start',
    (c) => `process p { var n: number start S condition(${c}) user A }`,
  ],
  [
    'an awaited condition',
    (c) => `process p { var n: number await condition(${c}) user A }`,
  ],
  [
    'a race branch',
    (c) =>
      `process p { var n: number await { condition(${c}) { user A } timer("PT1H") { user B } } }`,
  ],
];

checks('Validation - a condition must be boolean', [
  ...CONDITION_POSITIONS.map(([title, at]): Case => [
    `${title} refuses a number variable`,
    at('n'),
    [nonBooleanCondition("a variable of type 'number'")],
  ]),
  [
    'a condition accepts only boolean-shaped expressions, whatever the syntax',
    `process p {
  var order: json
  var n: number
  var flag: boolean
  var f: boolean
  user U for 3 until (nrOfCompletedInstances)
  if ("yes") { user A }
  if (order) { user A2 }
  if (null) { user A3 }
  if (1) { user A4 }
  if (n + 1) { user A5 }
  if (-n) { user A6 }
  if (n > 1 ? "a" : 2) { user A7 }
  if ("\${a} and \${b}") { user A8 }
  if (("yes")) { user A9 }
  if (flag) { user A10 } if (flag && "\${a.b}") { user B } user U2 for 3 until (nrOfCompletedInstances > 1)
  if (x) { user A11 }
  if (order.paid) { user A12 } if (f ? f : 1) { user B2 }
}`,
    [
      nonBooleanConditionMessage("a variable of type 'number'", 'until'),
      nonBooleanCondition('a string'),
      nonBooleanCondition("a variable of type 'json'"),
      'the condition must be boolean, but it is null\n' +
        "note: the engine throws 'condition expression returns null' when it evaluates it",
      nonBooleanCondition('a number'),
      nonBooleanCondition('an arithmetic expression'),
      nonBooleanCondition('an arithmetic expression'),
      nonBooleanCondition('a ternary with no boolean arm'),
      nonBooleanCondition(
        'text around a template, which evaluates to a string',
      ),
      nonBooleanCondition('a string'),
      warn(undeclared('x')),
    ],
  ],
]);

checks('Validation - a composite raw template cannot be an operand', [
  [
    'a composite raw template is refused as an operand in every position',
    `process p {
  var m: json
  var f: boolean
  if (!"\${a} and \${b}") { user A }
  if ("\${a} b" == "x") { user A2 }
  if (m["\${a} \${b}"]) { user A3 }
  if (f ? "\${a} \${b}" : true) { user A4 }
  if (!"\${a.b}") { user A5 }
  if (!"\${map['}']}" && !"\${fn('\${')}") { user A6 }
  service S(class: "com.acme.D") { field subject = "\${a} and \${b}" }
}`,
    [
      COMPOSITE_OPERAND_MESSAGE,
      COMPOSITE_OPERAND_MESSAGE,
      COMPOSITE_OPERAND_MESSAGE,
      COMPOSITE_OPERAND_MESSAGE,
    ],
  ],
]);

checks('Validation - a template cannot nest another', [
  [
    "a '${' inside a template is refused wherever a raw template stands",
    `process p {
  var c: number
  service A(expression: "\${a\${b}}")
  user B for "\${1\${c}}"
  service S(class: "com.acme.D") { field subject = "\${a} and \${b}" }
  if ("\${fn('\${')}") { user C }
}`,
    [NESTED_TEMPLATE_MESSAGE, NESTED_TEMPLATE_MESSAGE],
  ],
]);

checks('Validation - variable names in backticks', [
  [
    'a parameter, a mapping and a catch binding take a name no plain form spells',
    `process p {
  var \`c d\`: any
  start S
  call C(process: "q") {
    in \`a b\` = \`c d\`
    in \`true\` = \`c d\`
    out \`inputs.b\` = \`e f\`
  }
  user U {
    input \`a b\` = 1
    output \`true\` = 2
  }
  service V(connector: "x") { response \`r.s\` = "x" }
  end E
  on U: error(code: \`x y\`, message: \`"1"\`) { goto E }
}`,
    [],
  ],
  [
    'a mapping source in backticks that no variable declares is declared with backticks in the help',
    `process p {
  start S
  call C(process: "q") { in t = \`c d\` }
  end E
}`,
    [
      warn(
        "variable 'c d' is not declared\n" +
          "help: add 'var `c d`: <type>' to the process",
      ),
    ],
  ],
  [
    'a mapping source in backticks with an accessor is an expression, which reads no such name',
    `process p {
  var \`c d\`: any
  start S
  call C(process: "q") { in t = \`c d\`.e }
  end E
}`,
    [
      "'c d' in backticks is not a variable\n" +
        'note: backticks spell a declared name; an expression reads a variable by its plain name\n' +
        `help: to refer to a variable named 'c d', write the quoted raw expression "\${execution.getVariable('c d')}"`,
    ],
  ],
]);

checks('Validation - binding values', [
  [
    "a binding value's shape decides whether it resolves as a class, name, or text",
    `process p {
  service S(delegate: "bean")
  call C(process: "q", mapperDelegate: "bean")
  service S2(class: "\${cls}")
  call C2(process: "q", mapper: "\${cls}")
  decide D(decision: "")
  call C3(process: "q", mapper: "") call D2(process: "q", mapperDelegate: "")
  service S3(delegate: bean) service T(expression: bean.method) service U3(class: "com.acme.D3") call C4(process: "q", mapper: com.acme.M)
  user U { on start(expression: "bean.run()") }
  user U2 { on start(class: "\${cls}") }
  service S4(class: "com.\${pkg}.X") call C5(process: "q", mapper: "com.\${pkg}.M")
  service S5(delegate: "\${a}x") call C6(process: "q", mapperDelegate: "\${a}\${b}")
  service S6(delegate: "\${bean}") service S7(expression: "\${a}x")
}`,
    [
      literalElBindingMessage('delegate'),
      literalElBindingMessage('mapperDelegate'),
      templateAsClassMessage('class', 'delegate'),
      templateAsClassMessage('mapper', 'mapperDelegate'),
      emptyBinding('decision', 'decision table to evaluate'),
      emptyBinding('mapper', 'mapping class to load'),
      emptyBinding('mapperDelegate', 'mapping delegate to resolve'),
      warn(literalElBindingMessage('expression')),
      templateAsClassMessage('class', 'delegate'),
      templateAsClassMessage('class', 'delegate'),
      templateAsClassMessage('mapper', 'mapperDelegate'),
      compositeDelegateMessage('delegate'),
      compositeDelegateMessage('mapperDelegate'),
    ],
  ],
  [
    'a quoted expression on a thrown message evaluates to its own text',
    `process p { start S throw message("Ack", expression: "b") }`,
    [warn(literalElBindingMessage('expression'))],
  ],
  ...(
    [
      ['class', 'class to load'],
      ['expression', 'expression to evaluate'],
      ['delegate', 'delegate to resolve'],
      ['topic', 'topic a worker subscribes to'],
    ] as const
  ).map(([key, noun]): Case => [
    `an empty ${key} on a service task`,
    `process p { service S(${key}: "") }`,
    [emptyBinding(key, noun)],
  ]),
  ...(
    [
      ['class', 'class to load'],
      ['expression', 'expression to evaluate'],
      ['delegate', 'delegate to resolve'],
    ] as const
  ).map(([key, noun]): Case => [
    `a blank ${key} on a listener`,
    `process p { user U { on start(${key}: " ") } }`,
    [
      key === 'expression'
        ? warn(emptyListenerExpression)
        : emptyBinding(key, noun),
    ],
  ]),
]);

checks('Validation - an escaped literal as a field value', [
  [
    'an escaped template in a field value is literal text in every host, and only an empty value is refused',
    `process p {
  service S(class: "com.acme.D") { field x = "\\\${y" }
  service S2(class: "com.acme.D2") { field x = "\\#{y}" field z = " \\\${y}" }
  service S3(class: "com.acme.D3") { field x = "cost: \\\${y}" }
  service S4(class: "com.acme.D4") { field x = "" }
  user U { on start(class: "com.acme.L") { field x = "\\\${y" } }
  user U2 { on start(class: "com.acme.L2") { field x = "" } }
}`,
    [emptyFieldMessage('x'), emptyFieldMessage('x')],
  ],
]);

checks('Validation - attribute keys and value shapes', [
  [
    "an attribute's declared value shape is enforced regardless of element kind",
    `process p {
  var x: number
  start S await message("M", x > 1)
  user T(assignee: "a", assignee: "b")
  user U(assignee: "demo", formKey: "f", candidateGroups: "approvers", candidateUsers: "ada", dueDate: "2026-09-01T09:00:00", followUpDate: "2026-08-30T09:00:00", priority: 10)
  script T2(resultVariable: "total") ${FENCE}js\n1 + 1\n${FENCE}
  user U2(asyncBefore: true, exclusive: "true")
  user U3(asyncBefore: 1)
  user U4(asyncBefore: flag)
  user U5(asyncBefore: "\${flag}")
  user U6(asyncBefore: true, retryCycle: "R3/PT10M", dueDate: "\${due}", followUpDate: "\${due}")
  user U7(asyncBefore: true, retryCycle: 3)
  user U8(asyncBefore: true, jobPriority: "\${weight}")
}`,
    [
      warn(undeclared('flag')),
      SECOND_PAREN_VALUE_MESSAGE,
      duplicateSetting('assignee'),
      quotedBoolean('exclusive'),
      quotedBoolean('asyncBefore'),
      quotedBoolean('asyncBefore'),
      quotedBoolean('asyncBefore'),
      unquotedText('retryCycle'),
    ],
  ],
  [
    'the refusal counts one per extra value, whatever the element',
    `process p { start S user T("a", "b", "c") }`,
    [
      settingsOnlyMessage('a user task'),
      SECOND_PAREN_VALUE_MESSAGE,
      SECOND_PAREN_VALUE_MESSAGE,
    ],
  ],
  ...(
    [
      [
        'a start with no trigger',
        'start S("PT30M") user T',
        'a start event with no trigger',
      ],
      [
        'an end with no trigger',
        'user T end E(false)',
        'an end event with no trigger',
      ],
      ['a user task', 'user T("a")', 'a user task'],
      ['a subprocess', 'subprocess S("a") { user T }', 'a subprocess'],
      ['a listener', 'user T { on start("a", class: "c.X") }', 'a listener'],
    ] as const
  ).map(([title, body, description]): Case => [
    `an unkeyed value on ${title} is nothing the lowering reads, so it is refused`,
    `process p { ${body} }`,
    [settingsOnlyMessage(description)],
  ]),
  [
    'an unkeyed value on the process header is refused the same way',
    `process p("a") { user T }`,
    [settingsOnlyMessage('a process header')],
  ],
  [
    'assignee and initiator are each valid only on their own element kind',
    `process p {
  start S2(initiator: claimant)
  service S(assignee: "x")
}`,
    [
      notValidOn('assignee', 'a service task'),
      bindingRequired(`service task 'S'`, SERVICE_BINDINGS),
    ],
  ],
  ...(
    [
      ['class', 'user T(class: com.example.X)', 'a user task'],
      [
        'formKey',
        'service S(class: com.example.X, formKey: "f")',
        'a service task',
      ],
      ['assignee', 'call X(process: "p", assignee: "x")', 'a call'],
      ['process', 'user T(process: "p")', 'a user task'],
      ['resultVariable', 'user U(resultVariable: "r")', 'a user task'],
      ['businessKey', 'user U(businessKey: "k")', 'a user task'],
      ['assignee', 'subprocess S(assignee: "a") { user U }', 'a subprocess'],
      ['topic', 'start S end E(topic: "t")', 'an end event'],
      ['class', 'step T(class: "com.example.X")', 'a step'],
      ['decision', 'receive R(decision: "d")', 'a receive task'],
      [
        'message',
        'send N(class: "com.example.Send", message: "M")',
        'a send task',
      ],
    ] as const
  ).map(([key, body, description]): Case => [
    `${key} on ${description} is not valid there`,
    `process p { ${body} }`,
    [notValidOn(key, description)],
  ]),
  [
    'a bareword starter list names a principal, not a variable',
    `process p(candidateStarterUsers: demo, candidateStarterGroups: adjusters) { start S }`,
    [],
  ],
  [
    'a key the element does not own is reported once, not once per rule',
    `process p { start S(dueDate: 3) }`,
    [notValidOn('dueDate', 'a start event')],
  ],
]);

checks('Validation - service, send, and decision bindings', [
  [
    "a service, send, or decision task's binding decides which keys it may carry",
    `process p {
  service S { }
  service S2(expression: "\${bean.method(execution)}") service T(delegate: "\${beanName}") service U(topic: "shipping")
  service V(resultVariable: "r", asyncBefore: true)
  service V2(class: com.example.X, resultVariable: "outcome")
  service V3(delegate: "\${bean}", resultVariable: "outcome")
  send N(class: com.example.X2, resultVariable: "outcome")
  decide D(delegate: "\${bean}", resultVariable: "outcome")
  service V4(expression: "\${bean.method(execution)}", resultVariable: "outcome")
  decide D2(decision: riskRating)
  decide D3(decision: "riskRating", binding: latest, version: 3)
  decide D4(decision: "riskRating", binding: version)
  decide D5(decision: "riskRating", mapDecisionResult: nonsense)
  receive R(message: "OrderPaid")
}`,
    [
      bindingRequired(`service task 'S'`, SERVICE_BINDINGS),
      bindingRequired(`service task 'V'`, SERVICE_BINDINGS),
      resultVariableBindingMessage('a service task', 'class', 'serviceTask'),
      resultVariableBindingMessage('a service task', 'delegate', 'serviceTask'),
      resultVariableBindingMessage('a send task', 'class', 'sendTask'),
      resultVariableBindingMessage(
        'a decision step',
        'delegate',
        'businessRuleTask',
      ),
      bindingVersionClash('a decision step'),
      BINDING_IS_VERSION,
      MAP_DECISION_RESULT,
    ],
  ],
  [
    'a doubled or missing binding on a service, send, or decision task is fully named',
    `process p {
  service S(class: com.example.X, expression: "\${bean.method(execution)}")
  send N { }
  decide D { }
}`,
    [
      bindingConflict(
        `service task 'S'`,
        'class, expression',
        SERVICE_BINDINGS,
      ),
      bindingRequired(`send task 'N'`, SERVICE_BINDINGS),
      bindingRequired(`decision step 'D'`, DECISION_BINDINGS),
    ],
  ],
  [
    'a send task or a decision step names both bindings when it carries two',
    `process p {
  send N(class: "com.example.Send", topic: "t")
  decide D(decision: "riskRating", class: "com.example.Rate")
}`,
    [
      bindingConflict(`send task 'N'`, 'class, topic', SERVICE_BINDINGS),
      bindingConflict(
        `decision step 'D'`,
        'decision, class',
        DECISION_BINDINGS,
      ),
    ],
  ],
]);

checks('Validation - settings the engine reads under one binding alone', [
  [
    'resultVariable and mapDecisionResult beside a topic binding are each refused once',
    `process p {
  service V(topic: "t", resultVariable: "r")
  decide D(topic: "t", resultVariable: "r")
  decide D2(decision: "riskRating", mapDecisionResult: singleEntry)
  decide D3(topic: "t", binding: latest, mapDecisionResult: singleEntry)
}`,
    [
      warn(resultVariableUnreadMessage('topic')),
      warn(resultVariableUnreadMessage('topic')),
      warn(MAP_DECISION_RESULT_UNREAD_MESSAGE),
      decisionModifierMessage('binding'),
      decisionModifierMessage('mapDecisionResult'),
    ],
  ],
  ...['singleEntry', 'singleResult', 'collectEntries', 'resultList'].map(
    (mapping): Case => [
      `mapDecisionResult ${mapping} with resultVariable is applied when the result is stored, and names no variable`,
      `process p { decide D(decision: "riskRating", mapDecisionResult: ${mapping}, resultVariable: "r") }`,
      [],
    ],
  ),
  ...[
    ['binding', 'binding: latest'],
    ['version', 'version: 2'],
    ['mapDecisionResult', 'mapDecisionResult: singleEntry'],
  ].map(([key, setting]): Case => [
    `${key} on a decision step bound by code is read by nothing, so it is refused`,
    `process p { decide D(class: "com.example.Rate", ${setting}) }`,
    [decisionModifierMessage(key!)],
  ]),
]);

const userWith = (setting: string) => `process p { user U(${setting}) }`;

type ValueShape = [
  key: string,
  program: (value: string) => string,
  parsed: string[],
  refused: string[],
  message: string,
];

const VALUE_SHAPES: ValueShape[] = [
  [
    'priority',
    (v) => `process p { var weight: number user U(priority: ${v}) }`,
    ['7', '"7"', '"+7"', '"${p}"', 'weight'],
    ['1.5', '"high"'],
    priorityShapeMessage('priority'),
  ],
  ...Object.entries({
    'a call': (v: string) =>
      `process p { call C(process: "q", version: ${v}) }`,
    'a decision step': (v: string) =>
      `process p { decide D(decision: "riskRating", version: ${v}) }`,
    'a form reference': (v: string) =>
      userWith(`formRef: "review-form", version: ${v}`),
  }).map(([carrier, at]): ValueShape => [
    `version on ${carrier}`,
    at,
    ['2', '"2"', '"+2"', '"007"', '"${v}"', '"0${v}"'],
    ['1.5', '"abc"', '-1', '0', 'v', '" 3"', '"2147483648"'],
    VERSION_SHAPE_MESSAGE,
  ]),
  [
    'dueDate',
    (v) => userWith(`dueDate: ${v}`),
    [
      '"P2D"',
      '"P-1D"',
      '"PT1,5S"',
      '"P"',
      '"2026-01-01T00:00:00"',
      '"${d}"',
      '"2020-12-3"',
      '"2020-12"',
      '"2020"',
      '"2020-${m}-01"',
      '"20-12-01"',
      '"+2020-12-03"',
      '"12020-01-01"',
      '"20201203"',
      '"2020-123"',
      '"2020-w05-1"',
      '"2020-12-03t10:00"',
      '"2020-12-03T10:00:00z"',
      '"2020-12-03T10.5+0100"',
      '"2020-12-03T"',
      '"T10:00"',
    ],
    [
      '"tomorrow"',
      '"Pfoo"',
      '"2020-12-03Z"',
      '"T"',
      '"2020-1234"',
      '"2020-12-03T10+1"',
      '"2020-12-03T10+24"',
      '"1234567890"',
    ],
    dueDateShapeMessage('dueDate'),
  ],
  [
    'followUpDate',
    (v) => userWith(`followUpDate: ${v}`),
    ['"P2D"'],
    ['"next week"'],
    dueDateShapeMessage('followUpDate'),
  ],
  [
    'retryCycle',
    (v) => userWith(`asyncBefore: true, retryCycle: ${v}`),
    ['"PT10M"', '"R3/PT10M"', '"PT5M,PT10M"', '"${r}"'],
    ['"bogus"'],
    warn(RETRY_CYCLE_SHAPE_MESSAGE),
  ],
];

describe('Validation - values the engine parses when the step runs', () => {
  test.each(VALUE_SHAPES)(
    '%s is refused exactly when the engine cannot parse it',
    async (_key, program, parsed, refused, message) => {
      const values = [...parsed, ...refused];
      expect(
        await Promise.all(values.map((v) => diagnosticsOf(program(v)))),
      ).toEqual(values.map((v) => (refused.includes(v) ? [message] : [])));
    },
  );
});

checks('Validation - the mail and shell bindings', [
  [
    "mail and shell task fields validate against each behaviour's own declared shape",
    `process p {
  start S2 emit message("Ack", type: "shell")
  service N(type: "mail") { field to = "a@b" field text = "t" }
  send S(type: "shell") { field command = "echo" field arg1 = "x" field outputVariable = "o" field wait = "true" }
  decide D(type: "shell") { field command = "true" }
  service N2(type: mail) { field to = "a@b" field text = "t" }
  service N3(type: "MAIL")
  service N4(type: "ftp")
  service N5(type: "mail") { field to = "a@b" field text = "t" field html = "<p>t</p>" }
  service R(type: "shell") { field command = "\${cmd}" }
  service R2(type: "shell") { field command = "ls" field wait = "True" }
  service N6(type: "mail") { field to = "a@b" field text = "t" field recipient = "x" }
  service R3(type: "shell") { field command = "ls" field args = "x" }
  service R4(type: "shell") { field command = ["ls"] }
  user U(type: "mail")
  service R5(type: "shell", resultVariable: "r") { field command = "ls" }
}`,
    [
      notValidOn('type', 'an emit statement'),
      unboundSend('emit message'),
      TYPE_VALUE_MESSAGE,
      TYPE_VALUE_MESSAGE,
      shellFieldExpressionMessage('command'),
      warn(shellFlagValueMessage('wait')),
      unknownBuiltinFieldMessage('recipient', 'mail'),
      unknownBuiltinFieldMessage('args', 'shell'),
      fieldValueMessage('command'),
      notValidOn('type', 'a user task'),
      warn(resultVariableUnreadMessage('type')),
    ],
  ],
  [
    'a mail cc is not a recipient, and a shell command is required',
    `process p {
  service N(type: "mail") { field cc = "c@d" field text = "t" }
  send S(type: "shell") { field wait = "true" }
}`,
    [
      missingBuiltinFieldMessage(
        `service task 'N'`,
        'mail',
        BUILTIN_REQUIRED_FIELDS.mail[0]!,
      ),
      missingBuiltinFieldMessage(
        `send task 'S'`,
        'shell',
        BUILTIN_REQUIRED_FIELDS.shell[0]!,
      ),
    ],
  ],
  [
    'a subject does not stand in for the body',
    `process p { send N(type: "mail") { field to = "a@b" field subject = "s" } }`,
    [
      missingBuiltinFieldMessage(
        `send task 'N'`,
        'mail',
        BUILTIN_REQUIRED_FIELDS.mail[1]!,
      ),
    ],
  ],
  [
    'a mail task with no field at all draws one refusal per requirement',
    `process p { service N(type: "mail") }`,
    [
      missingBuiltinFieldMessage(
        `service task 'N'`,
        'mail',
        BUILTIN_REQUIRED_FIELDS.mail[0]!,
      ),
      missingBuiltinFieldMessage(
        `service task 'N'`,
        'mail',
        BUILTIN_REQUIRED_FIELDS.mail[1]!,
      ),
    ],
  ],
  [
    'a type beside a code binding is the one-binding conflict and nothing more',
    `process p { service N(class: "com.example.X", type: "mail") }`,
    [bindingConflict(`service task 'N'`, 'class, type', SERVICE_BINDINGS)],
  ],
  [
    'a thrown message has no block for the fields, so it takes no type',
    `process p { start S throw message("Ack", type: "mail") }`,
    [notValidOn('type', 'a throw statement'), unboundSend('throw message')],
  ],
]);

checks('Validation - script tasks and fenced scripts', [
  [
    'the tag runs to the first whitespace, so a tag glued to its code is one unsupported tag',
    `process p { script total ${FENCE}groovy1 + 1${FENCE} }`,
    [unsupportedScriptTag(`script task 'total'`, 'groovy1')],
  ],
  [
    'an empty script body is one warning naming the task',
    `process p { script total ${FENCE}js\n${FENCE} }`,
    [emptyScript(`script task 'total'`)],
  ],
  [
    'a supported tag with a body is clean',
    `process p { script total ${FENCE}js\nx = 1\n${FENCE} }`,
    [],
  ],
  ...scriptTagCases(
    (tag) => `process p { script total ${FENCE}${tag}\nx = 1\n${FENCE} }`,
    `script task 'total'`,
  ),
]);

const LOAD_WORD =
  "expected 'from' between the script and its path\n" +
  'help: write ' +
  FENCE +
  'groovy' +
  FENCE +
  ' from "classpath://script.groovy"';
const PATH_EMPTY =
  'script path is empty\n' +
  'help: write a classpath:// or deployment:// path, or put the script in the fence';
const unknownScheme = (scheme: string) =>
  `unknown script path scheme '${scheme}://'\n` +
  'note: Operaton loads only classpath:// and deployment:// paths';
const BODY_BESIDE_PATH =
  'script body never runs beside a path\n' +
  'note: Operaton runs the file in its place';
const JUEL_PATH =
  'a juel script never evaluates its path\n' +
  'note: Operaton loads the file named exactly this text';

/** One row per script owner, each holding the fence and path under test. */
const LOAD_HOSTS: ReadonlyArray<readonly [string, (script: string) => string]> =
  [
    ['a script task', (s) => `process p { script T ${s} }`],
    ['an execution listener', (s) => `process p { user U { on start ${s} } }`],
    [
      'an input value',
      (s) => `process p { service V(topic: "t") { input x = ${s} } }`,
    ],
    [
      'a list item',
      (s) => `process p { service V(topic: "t") { input x = [${s}] } }`,
    ],
  ];

type LoadRow = readonly [
  title: string,
  script: string,
  expected: ReadonlyArray<
    readonly [severity: string, message: string, at: string]
  >,
];

const LOAD_ROWS: readonly LoadRow[] = [
  [
    'a classpath path is clean',
    `${FENCE}groovy${FENCE} from "classpath://a.groovy"`,
    [],
  ],
  [
    'a deployment path is clean',
    `${FENCE}groovy${FENCE} from "deployment://a.groovy"`,
    [],
  ],
  ['a plain path is clean', `${FENCE}groovy${FENCE} from "a.groovy"`, []],
  [
    'a dynamic path with a scheme-like prefix in groovy is clean',
    `${FENCE}groovy${FENCE} from "\${base}://a.groovy"`,
    [],
  ],
  [
    'a dynamic path in groovy is clean',
    `${FENCE}groovy${FENCE} from "\${p}"`,
    [],
  ],
  [
    'another word than from is refused',
    `${FENCE}groovy${FENCE} loads "a.groovy"`,
    [['error', LOAD_WORD, 'loads']],
  ],
  [
    'an empty path is refused',
    `${FENCE}groovy${FENCE} from ""`,
    [['error', PATH_EMPTY, '""']],
  ],
  [
    'a blank path is refused',
    `${FENCE}groovy${FENCE} from "  "`,
    [['error', PATH_EMPTY, '"  "']],
  ],
  [
    'an unknown scheme is refused',
    `${FENCE}groovy${FENCE} from "http://a.groovy"`,
    [['error', unknownScheme('http'), '"http://a.groovy"']],
  ],
  [
    'a scheme in another case is unknown',
    `${FENCE}groovy${FENCE} from "Deployment://a.groovy"`,
    [['error', unknownScheme('Deployment'), '"Deployment://a.groovy"']],
  ],
  [
    'a body beside a path never runs',
    `${FENCE}groovy\nx = 1\n${FENCE} from "a.groovy"`,
    [['warning', BODY_BESIDE_PATH, `${FENCE}groovy\nx = 1\n${FENCE}`]],
  ],
  [
    'a dynamic path in juel is never evaluated',
    `${FENCE}juel${FENCE} from "\${p}"`,
    [['warning', JUEL_PATH, '"${p}"']],
  ],
  [
    'a juel path beside a body draws both warnings',
    `${FENCE}JUEL\n\${x}\n${FENCE} from "#{p}"`,
    [
      ['warning', BODY_BESIDE_PATH, `${FENCE}JUEL\n\${x}\n${FENCE}`],
      ['warning', JUEL_PATH, '"#{p}"'],
    ],
  ],
];

describe('Validation - scripts loaded from a file', () => {
  test.each(
    LOAD_HOSTS.flatMap(([host, wrap]) =>
      LOAD_ROWS.map(([title, script, expected]) => ({
        name: `${host}: ${title}`,
        source: wrap(script),
        expected,
      })),
    ),
  )('$name', async ({ source, expected }) => {
    const { diagnostics, document } = await validate(source);
    expect(
      withTextMessages(diagnostics).map((d) => [
        d.severity === DiagnosticSeverity.Warning ? 'warning' : 'error',
        d.message,
        document.textDocument.getText(d.range),
      ]),
    ).toEqual(expected);
  });

  test('a loaded script listener is bound by its script like an inline one', async () => {
    const loaded = `${FENCE}groovy${FENCE} from "a.groovy"`;
    expect(
      await diagnosticsOf(
        `process p { user U { on start(class: "com.example.L") ${loaded} } }`,
      ),
    ).toEqual([scriptListenerBindingConflict(`the 'on start' listener`)]);
    expect(
      await diagnosticsOf(
        `process p { user U { on start ${loaded} { field greeting = "hello" } } }`,
      ),
    ).toEqual([scriptListenerFieldMessage(`the 'on start' listener`)]);
  });
});

const EMPTY_CONDITION_SCRIPT =
  "this condition's script is empty\n" +
  'note: Operaton fails the run whenever it evaluates it';
const SCRIPT_OUTSIDE_CONDITION = "only 'condition(...)' takes a script";
const SCRIPT_OUT_OF_PLACE =
  'a script cannot stand here\n' +
  "note: only a flow condition, 'condition(...)' and a parameter value take a script in place of an expression";

describe('Validation - a script after a colon', () => {
  const fence = `${FENCE}groovy x${FENCE}`;
  test.each([
    {
      title: 'as the value of a setting it is one error on the fence',
      source: `process p { user T(assignee: ${fence}) }`,
      named: [],
    },
    {
      title: 'after a step name it keeps the errors on the name',
      source: `process p { user A user A: ${fence} }`,
      named: [['A: ', duplicateStepName('A', 'p')]],
    },
  ])('$title', async ({ source, named }) => {
    expect(await placedDiagnosticsOf(source)).toEqual([
      [rangeOf(source, fence), SCRIPT_OUT_OF_PLACE],
      ...named.map(([before, message]) => [
        {
          start: { line: 0, character: source.indexOf(before) },
          end: { line: 0, character: source.indexOf(before) + 1 },
        },
        message,
      ]),
    ]);
  });
});

checks('Validation - a script condition', [
  ...CONDITION_POSITIONS.flatMap(([title, at]): Case[] => [
    [`${title} takes an inline script`, at(`${FENCE}groovy n > 1${FENCE}`), []],
    [
      `${title} takes a loaded script`,
      at(`${FENCE}groovy${FENCE} from "deployment://c.groovy"`),
      [],
    ],
  ]),
  [
    'a scripted parallel branch keeps the inclusive-fork rules',
    `process p { parallel { if (${FENCE}groovy a${FENCE}) { user A } else { user B } } }`,
    [],
  ],
  [
    'an empty script in an if is refused',
    `process p { if (${FENCE}groovy${FENCE}) { user A } }`,
    [EMPTY_CONDITION_SCRIPT],
  ],
  [
    'a whitespace-only script in an awaited condition is refused',
    `process p { await condition(${FENCE}groovy   ${FENCE}) user A }`,
    [EMPTY_CONDITION_SCRIPT],
  ],
  [
    'a script with an unknown tag draws the unsupported-tag warning alone',
    `process p { if (${FENCE}lxs x${FENCE}) { user A } }`,
    [unsupportedScriptTag('this condition', 'lxs')],
  ],
  [
    'a loaded script condition with an unknown scheme is refused',
    `process p { if (${FENCE}groovy${FENCE} from "ftp://c") { user A } }`,
    [unknownScheme('ftp')],
  ],
  [
    'a script as a step setting is refused',
    `process p { user T(${FENCE}groovy x${FENCE}) }`,
    [SCRIPT_OUTSIDE_CONDITION],
  ],
  [
    'a script as a message payload is refused',
    `process p { await message(${FENCE}groovy x${FENCE}) user A }`,
    [
      'an awaited message has no message name\n' +
        'note: the engine matches messages by name',
      SCRIPT_OUTSIDE_CONDITION,
    ],
  ],
  [
    'a script as the second item of a condition trigger is refused',
    `process p { var n: number await condition(n > 1, ${FENCE}groovy x${FENCE}) user A }`,
    [SCRIPT_OUTSIDE_CONDITION],
  ],
  [
    'a value after a script payload is a second unkeyed value',
    `process p { await condition(${FENCE}groovy x${FENCE}, "q") user A }`,
    [SECOND_PAREN_VALUE_MESSAGE],
  ],
  [
    'a script after a flow condition is the condition-item error alone',
    `process p { var n: number if (n > 1, ${FENCE}groovy x${FENCE}) { user A } }`,
    [
      "only 'conditionDocumentation' can follow a condition inside its parentheses",
    ],
  ],
  [
    'two conditional starts with one script code collide, whatever the language and whitespace',
    `process p { start A condition(${FENCE}groovy  a ${FENCE}) start B condition(${FENCE}javascript a${FENCE}) user T }`,
    [warn(noDefaultStartMessage('p')), duplicateConditionStartMessage('a')],
  ],
  [
    'a script and an expression of identical text collide',
    `process p { var x: number start A condition(x > 1) start B condition(${FENCE}groovy \${x > 1}${FENCE}) user T }`,
    [
      warn(noDefaultStartMessage('p')),
      duplicateConditionStartMessage('${x > 1}'),
    ],
  ],
  [
    'two conditional starts loading different files collide, as Operaton keys both by their empty text',
    `process p { start A condition(${FENCE}groovy${FENCE} from "deployment://a.groovy") start B condition(${FENCE}groovy${FENCE} from "deployment://b.groovy") user T }`,
    [warn(noDefaultStartMessage('p')), duplicateConditionStartMessage('')],
  ],
  [
    'conditional starts with different script codes coexist',
    `process p { start A condition(${FENCE}groovy a${FENCE}) start B condition(${FENCE}groovy b${FENCE}) user T }`,
    [warn(noDefaultStartMessage('p'))],
  ],
]);

checks('Validation - goto', [
  [
    'a goto resolves to any flow step kind, or is an unresolved linker error alone',
    `process p {
  var c: boolean
  user Foo goto Missing
  user Foo2 service Ship(topic: "shipping") script Compute ${FENCE}js\nx = 1\n${FENCE} call F(process: "p") if (c) { goto Foo2 } if (c) { goto Ship } if (c) { goto Compute } goto F
}`,
    [missingStep('Missing')],
  ],
  [
    'a goto from outside into a parallel branch is one error',
    `process p { parallel { { user A } { user B } } goto A }`,
    [gotoIntoBranch('A', 'parallel')],
  ],
  [
    'a goto stays clean within its own branch but not across parallel siblings',
    `process p {
  parallel { { user A goto B } { user B } }
  parallel { { user A2 goto A2 } { user B2 } }
  await { message("M") { user A3 goto A3 } signal("S") { user B3 } }
}`,
    [gotoIntoBranch('B', 'parallel')],
  ],
  [
    'a goto from outside into a race branch names the await statement',
    `process p { await { message("M") { user A } signal("S") { user B } } goto A }`,
    [gotoIntoBranch('A', 'await')],
  ],
]);

checks('Validation - a body with no flow steps', [
  [
    'an empty process body is one error',
    `process empty { }`,
    [noFlowSteps('empty')],
  ],
  [
    'a handler-only process body is one error',
    `process p { error Boom on error(Boom) { end H } }`,
    [noFlowSteps('p')],
  ],
  [
    'an empty body is refused by naming the step that would need one',
    `process p {
  start S
  attempt A { }
}`,
    [blockNoFlowSteps('an attempt block', 'A')],
  ],
  [
    'an empty subprocess body names the subprocess head',
    `process p { subprocess S { } }`,
    [blockNoFlowSteps('a subprocess', 'S')],
  ],
  [
    'a handler-only subprocess body is one error',
    `process p { error Boom subprocess S { on error(Boom) { end H } } }`,
    [blockNoFlowSteps('a subprocess', 'S')],
  ],
]);

checks('Validation - empty branches and bodies', [
  [
    'an empty branch or body is warned about, naming what it would lose',
    `process p {
  var flag: boolean
  var c: boolean
  if (flag == true) { }
  if (flag == true) { user A } else if (flag == false) { }
  if (flag == true) { user A2 } else { }
  while (flag == true) { }
  do { } while (flag == true)
  while (c) { user A3 output y = 1 }
  parallel { { user A4 } { } }
  await { message("M") { } signal("S") { user B } }
  user T on message("Late") { input who = "x" end LateEnd }
}`,
    [
      warn(emptyBranch(`'if' branch`)),
      warn(emptyBranch(`'else if' branch`)),
      warn(emptyBranch(`'else' branch`)),
      emptyLoopBodyMessage('while'),
      emptyLoopBodyMessage('do'),
      blockParameter('output'),
      warn(emptyNumberedBranch(2, 'parallel')),
      warn(emptyNumberedBranch(1, 'await')),
      blockParameter('input'),
    ],
  ],
  [
    'a listener written first in a subprocess body observes nothing',
    `process p { subprocess S { on start(class: "x.L") user A } }`,
    [BLOCK_LISTENER],
  ],
  [
    'an empty handler body is one warning',
    `process p { error X on error(X) { } }`,
    [noFlowSteps('p'), warn(emptyBranch('event handler'))],
  ],
]);

checks('Validation - reserved synthesized-id names', [
  [
    'synthesized ids the desugarer or layouter would generate are reserved names',
    `process p {
  start Gateway_foo_split
  user Gateway_invoice-approval_2_join
  service Gateway_p_0_fork(class: com.example.X)
  user Gateway_p_1_loop
  user Gateway_p_1_race
  user EndEvent_Boundary_T_error
  user StartEvent_EventSubProcess_p_1
  user EndEvent_EventSubProcess_p_1
  subprocess Gateway_x_split { user A }
  subprocess Throw_foo { user B }
  call Catch_x(process: "p")
  user EndEvent_p
  subprocess S { user EndEvent_S }  attempt T { user StartEvent_T }
  user EndEvent_S2  subprocess S2 { user A2 }
  user S_di
  user BPMNDiagram_p
  user BPMNPlane_p
  user GatewayCheck
  user MyFlow_Thing
  user Flow_Control
  user Flow_State
  user StartEventHandler
  user EndEventHandler
  user Gateway_split
}`,
    [
      reservedName('Gateway_foo_split'),
      reservedName('Gateway_invoice-approval_2_join'),
      reservedName('Gateway_p_0_fork'),
      reservedName('Gateway_p_1_loop'),
      reservedName('Gateway_p_1_race'),
      reservedName('EndEvent_Boundary_T_error'),
      reservedName('StartEvent_EventSubProcess_p_1'),
      reservedName('EndEvent_EventSubProcess_p_1'),
      reservedName('Gateway_x_split'),
      reservedName('Throw_foo'),
      reservedName('Catch_x'),
      mintedTerminal('EndEvent_p', 'end', 'p'),
      mintedTerminal('EndEvent_S', 'end', 'S'),
      mintedTerminal('StartEvent_T', 'start', 'T'),
      reservedName('S_di'),
      reservedName('BPMNDiagram_p'),
      reservedName('BPMNPlane_p'),
    ],
  ],
  [
    'a Gateway_ name from an underscore-prefixed process id is caught too',
    `process _p { user Gateway__p_split }`,
    [reservedName('Gateway__p_split')],
  ],
  [
    'every reserved id prefix and shape is rejected, wherever it is written',
    `process p {
  start Flow_A_B
  user Boundary_X_error
  user Throw_p_1
  user EventSubProcess_x
  user Catch_p_1
  subprocess EndEvent_p { user A }
}`,
    [
      reservedName('Flow_A_B'),
      reservedName('Boundary_X_error'),
      reservedName('Throw_p_1'),
      reservedName('EventSubProcess_x'),
      reservedName('Catch_p_1'),
      mintedTerminal('EndEvent_p', 'end', 'p'),
    ],
  ],
  [
    'an authored end may carry the end name, since a body that never falls off its end mints none',
    'process P { user A end EndEvent_P }',
    [],
  ],
  [
    'a step may carry the end name once every branch of the last statement ends',
    'process P { var x: boolean user A if (x) { end F } else { user EndEvent_P end G } }',
    [],
  ],
  [
    'a step carries the end name while the body falls off its end',
    'process P { user EndEvent_P }',
    [mintedTerminal('EndEvent_P', 'end', 'P')],
  ],
  [
    'a step inside a handler carries the end name only where the process mints it',
    'process P { error X user A end F on error(X) { user EndEvent_P } }',
    [],
  ],
  [
    'a handler step takes the end name the process falls off its end into',
    'process P { error X user A on error(X) { user EndEvent_P } }',
    [mintedTerminal('EndEvent_P', 'end', 'P')],
  ],
  [
    'an authored start may carry the start name, since the body mints none',
    'process P { start StartEvent_P user A end F }',
    [],
  ],
  [
    'a step carries the start name while the body opens with a step',
    'process P { user StartEvent_P end F }',
    [mintedTerminal('StartEvent_P', 'start', 'P')],
  ],
  [
    'a subprocess ending in an authored end mints no end',
    'process P { subprocess S { user A end EndEvent_S } end F }',
    [],
  ],
  [
    'a subprocess falling off its end mints one',
    'process P { subprocess S { user EndEvent_S } end F }',
    [mintedTerminal('EndEvent_S', 'end', 'S')],
  ],

  [
    "a modelling tool's default start id is an ordinary name",
    `process p { start StartEvent_1  user EndEvent_1 }`,
    [],
  ],
]);

const errorMessageClash = (other: string): string =>
  `error code 'X' has ${other} in process 'a'\nnote: BPMNscript writes one error per code, so both processes would throw one message`;

checks('Validation - several processes per file', [
  [
    'processes that share nothing validate clean, a call and a shared message name included',
    `process Order {
  start S message("Paid")
  call Bill(process: "Billing")
  emit message("Shipped", topic: "ship")
  end E
}
process Billing {
  start B
  await message("Shipped")
  end F
}`,
    [],
  ],
  [
    'processes named order_billing, order_t and order_e_1 are not a generated-id shape, since those start with a statement index',
    `process order { start S end E }\nprocess order_billing { start S2 end E2 }\nprocess order_t { start S3 end E3 }\nprocess order_e_1 { start S4 end E4 }`,
    [],
  ],
  [
    'a process that only catches an error code may declare it without the message another process throws, in either order',
    `process a { error X start S service A(class: "x.A") on error(X) { service R(class: "x.R") } }\nprocess b { error X(message: "m") start T throw error(X) }\nprocess c { error X start U service B(class: "x.B") on error(X) { service Q(class: "x.Q") } }`,
    [],
  ],
  [
    'two processes declare one error with one message, or both without',
    `process a { error X(message: "m") error Y start S end E }\nprocess b { error X(message: "m") error Y start T end F }`,
    [],
  ],
  [
    'a link catch of one name in two subprocesses stays the existing error',
    `process p { subprocess A { emit link("L") await link("L") user U } subprocess B { emit link("L") await link("L") user V } }`,
    [linkNameTaken('L')],
  ],
  [
    'a goto to a step of another process stays the existing unresolved error',
    `process a { start S goto Other }\nprocess b { user Other }`,
    [`no step named 'Other' in this process`],
  ],
]);

describe('Validation - what the processes of one file share', () => {
  test.each<Case>([
    [
      'a second process of one name is refused on its name',
      `process P { start S end E }\nprocess P { start T end F }`,
      [`another process in this file is named 'P'\n${SHARED_ID_NOTE}`],
    ],
    [
      'a step name used in an earlier process is refused on the later step',
      `process a { start S end E }\nprocess b { start S end F }`,
      [`step name 'S' is already used in process 'a'\n${SHARED_ID_NOTE}`],
    ],
    [
      'a step named like another process is refused',
      `process a { start S end E }\nprocess b { user a end F }`,
      [`step name 'a' equals the id of process 'a'\n${SHARED_ID_NOTE}`],
    ],
    [
      'a step named like the implicit start of another process is refused',
      `process a { user U }\nprocess b { user StartEvent_a end F }`,
      [mintedTerminal('StartEvent_a', 'start', 'a')],
    ],
    [
      'a link catch of a name another process catches is refused',
      `process a { emit link("L") await link("L") user U }\nprocess b { emit link("L") await link("L") user V }`,
      [linkNameTaken('L')],
    ],
    [
      'a message start of a name another process starts on is refused',
      `process a { start S message("M") end E }\nprocess b { start T message("M") end F }`,
      [messageStartTwice('M')],
    ],
    [
      'one error code with two messages is refused on the second message',
      `process a { error X(message: "one") start S end E }\nprocess b { error X(message: "two") start T end F }`,
      [errorMessageClash('another message')],
    ],
    [
      'one error code with a message, and without one in a process that throws it, is refused on the second declaration',
      `process a { error X(message: "one") start S end E }\nprocess b { error X start T throw error(X) }`,
      [errorMessageClash('a message')],
    ],
    [
      'one error code without a message in a process that throws it, and with one, is refused on the second declaration',
      `process a { error X start S throw error(X) }\nprocess b { error X(message: "two") start T end F }`,
      [errorMessageClash('no message')],
    ],
    [
      'a process named in a reserved id shape is refused beside another process',
      `process Flow_S_E { start S end E }\nprocess q { start T end F }`,
      [reservedName('Flow_S_E', 'process')],
    ],
    ...['Catch_up', 'Flow_Model_Empty', 'BPMNPlane_x'].map((name): Case => [
      `a lone process may take the reserved shape of ${name}, since the lowering claims every id around its name`,
      `process ${name} { start S end E }`,
      [],
    ]),
    [
      'a lone process named like a diagram id is refused',
      `process Pay_di { start S end E }`,
      [reservedName('Pay_di', 'process')],
    ],
    [
      'a process named like the implicit start of another is refused, in either order',
      `process q { start S end E }\nprocess StartEvent_x { user U }\nprocess x { user V }\nprocess EndEvent_q { user W }`,
      [
        mintedTerminal('StartEvent_x', 'start', 'x', 'process'),
        mintedTerminal('EndEvent_q', 'end', 'q', 'process'),
      ],
    ],
    [
      'a process named like an id generated inside another is refused, in either order',
      `process order_2 { start S end E }\nprocess order { start T end F }`,
      [
        `process name 'order_2' has the shape of an id generated inside process 'order'\nhelp: choose another name`,
      ],
    ],
  ])('%s', async (_title, source, expected) => {
    expect(await diagnosticsOf(source)).toEqual(expected);
  });
});

checks('Validation - where a start may sit', [
  [
    'a start after a chain that still flows on interrupts it, and is a second plain start beside the minted one',
    `process p { user A start S end E }`,
    [startAfterLiveChain('S'), START_AFTER_IMPLICIT_START_MESSAGE],
  ],
  [
    'starts written back to back open one chain',
    `process p { start A start B message("M") user T end E }`,
    [],
  ],
  [
    'a start may follow any statement that always ends or redirects the flow',
    `process p { var c: boolean start A if (c) { end E1 } else { end E2 } start B message("M") user T goto U start C signal("S") user U end E3 }`,
    [],
  ],
  [
    'a start after an end is a fresh root, and so is the chain it opens',
    `process p { start A user T end E start B message("M") goto T }`,
    [],
  ],
  [
    'a start nested in a branch is not first in its container',
    `process p { start S if (true) { start Nested } end E }`,
    [startNotFirst('Nested')],
  ],
  [
    'a start event is clean when it opens a handler or subprocess body',
    `process p {
  error PF
  subprocess S2 { start In user A2 end Out }
  service A(class: "x.A") on error(PF) { start S service R(class: "x.R") }
}`,
    [],
  ],
  [
    'a start out of place in a hosted handler or subprocess body is one error',
    `process p {
  error PF
  subprocess S2 { user A2 start In }
  service A(class: "x.A") on A: error(PF) { start S service R(class: "x.R") }
}`,
    [startNotFirst('In'), hostedHandlerStartMessage('S')],
  ],
]);

checks('Validation - the default start among several', [
  [
    'message and signal starts alone leave no default start',
    `process p { start A message("M") start B signal("S") user T end E }`,
    [warn(noDefaultStartMessage('p'))],
  ],
  [
    'the default start among several is picked by trigger kind, or by being alone',
    `process p {
  start A timer(every: "R/PT1H") start B message("M") user T end E
  start A2 message("M2") user T2 end E2
}`,
    [],
  ],
  [
    'a form on a start that is not the default is never offered',
    `process p { start A start B message("M") { form { x: number "X" } } user T end E }`,
    [warn(FORM_NEVER_OFFERED_MESSAGE)],
  ],
  [
    'a form on the default start beside a message start is offered',
    `process p { start A { form { x: number "X" } } start B message("M") user T end E }`,
    [],
  ],
  [
    'with no default start every form is dead',
    `process p { start A message("M") { form { x: number "X" } } start B signal("S") user T end E }`,
    [warn(noDefaultStartMessage('p')), warn(FORM_NEVER_OFFERED_MESSAGE)],
  ],
  [
    'initiator on more than one start warns on every start but the last',
    `process p { start A(initiator: "a") start B message("M", initiator: "b") start C signal("S", initiator: "c") user T end E }`,
    [warn(INITIATOR_SHADOWED_MESSAGE), warn(INITIATOR_SHADOWED_MESSAGE)],
  ],
  [
    'initiator on one start beside a start with none shadows nothing',
    `process p { start A(initiator: "a") start B message("M") user T end E }`,
    [],
  ],
  ...(
    [
      ['two plain starts', 'start A start B'],
      ['a plain start beside a timer start', 'start A start B timer("PT1H")'],
      [
        'two timer starts',
        'start A timer(every: "R/PT1H") start B timer("PT1H")',
      ],
    ] as const
  ).map(([title, starts]): Case => [
    `${title} is a second default start the engine refuses`,
    `process p { ${starts} user T end E }`,
    [SECOND_DEFAULT_START_MESSAGE],
  ]),
  ...(
    [
      ['a plain start', 'start S'],
      ['a timer start', 'start S timer(every: "R/PT1H")'],
    ] as const
  ).map(([title, start]): Case => [
    `${title} after a body that does not open with a start is the second default start`,
    `process invoice_batch { end Done ${start} }`,
    [START_AFTER_IMPLICIT_START_MESSAGE],
  ]),
  [
    'a message start after such a body leaves the compiler-minted start the default, so its form is never offered',
    `process p { user T end Done start S message("M") { form { x: number "X" } } }`,
    [warn(FORM_NEVER_OFFERED_MESSAGE)],
  ],
  [
    'two message starts of one name are one subscription too many',
    `process p { start A message("M") start B message("M") user T end E }`,
    [
      warn(noDefaultStartMessage('p')),
      duplicateNamedStartMessage('message', 'M'),
    ],
  ],
  [
    'two signal starts of one name are one subscription too many',
    `process p { start A signal("S") start B signal("S") user T end E }`,
    [
      warn(noDefaultStartMessage('p')),
      duplicateNamedStartMessage('signal', 'S'),
    ],
  ],
  [
    'two condition starts on one condition are one subscription too many',
    `process p { var x: number start A condition(x > 1) start B condition(x > 1) user T end E }`,
    [
      warn(noDefaultStartMessage('p')),
      duplicateConditionStartMessage('${x > 1}'),
    ],
  ],
  [
    'starts of one kind with different payloads coexist',
    `process p { var x: number start A message("M") start B message("N") start C signal("M") start D condition(x > 1) start E condition(x > 2) user T end F }`,
    [warn(noDefaultStartMessage('p'))],
  ],
]);

checks('Validation - duplicate declarations', [
  [
    'two vars with one name is one error naming the process',
    `process p { var total: number var total: string start S end E }`,
    [duplicateVariable('total', 'p')],
  ],
  [
    'two labels on one process is one error',
    `process p(label: "First", label: "Second") { start S end E }`,
    [duplicateSetting('label')],
  ],
  [
    'a duplicate name collides across element kinds, the process id, and goto targets',
    `process p {
  error X
  escalation Y
  user Review user Review
  user p
  service A(topic: "shipping") script A ${FENCE}js\nx = 1\n${FENCE}
  subprocess S { user A2 } subprocess S { user B }
  throw error Same(X) throw escalation Same(Y)
}`,
    [
      duplicateStepName('Review', 'p'),
      duplicateStepName('A', 'p'),
      duplicateStepName('S', 'p'),
      duplicateStepName('Same', 'p'),
      stepNameEqualsProcess('p'),
      UNREACHABLE,
    ],
  ],
  [
    'a subprocess step name collides with its parent, and an await shares that namespace',
    `process p {
  user A subprocess S { user A }
  user Wait await message Wait("M")
}`,
    [duplicateStepName('A', 'p'), duplicateStepName('Wait', 'p')],
  ],
  [
    'a call sharing a name with a task is one error',
    `process p { user A call A(process: "p") }`,
    [duplicateStepName('A', 'p')],
  ],
]);

const STOP_ENDS_AFTER: Array<[title: string, before: string]> = [
  ['a service task', 'service A(class: "a.B")'],
  ['a user task, a wait state', 'user A(assignee: "demo")'],
  ['a receive task, a wait state', 'receive A(message: "M")'],
  ['a subprocess', 'subprocess A { user In }'],
  ['an awaited message', 'await message("M")'],
  ['an emitted signal', 'emit signal("S")'],
  ['a start', 'start A'],
];

const STOP_AFTER_COMPOUND: Array<[keyword: string, before: string]> = [
  ['if', 'if (c) { user A } else { user B }'],
  ['if', 'if (c) { user A }'],
  ['parallel', 'parallel { { user A } { user B } }'],
  ['while', 'while (c) { user A }'],
  ['do', 'do { user A } while (c)'],
  ['await', 'await { message("M") { user A } signal("S") { user B } }'],
];

checks("Validation - 'stop'", [
  ...STOP_ENDS_AFTER.map(([title, before]): Case => [
    `a path may stop right after ${title}`,
    `process p { ${before} stop }`,
    [],
  ]),
  [
    'a branch of a parallel may stop after its step while the other runs on to the join',
    `process p {
  parallel { { service A(class: "a.B") stop } { user R } }
  user Archive
}`,
    [],
  ],
  [
    'a path may stop in a subprocess, a handler, a hosted handler and a route',
    `process p {
  error E
  var c: boolean
  subprocess Sub { service A(class: "a.B") stop }
  user W
  service C(class: "a.B") then { if (c) { user X stop } else { user Y } }
  on error(E) { service N(class: "a.B") stop }
  on W: timer("PT1H") { service M(class: "a.B") stop }
}`,
    [],
  ],
  [
    'a stop as the first statement of a branch has no step to end',
    `process p { parallel { { stop } { user R } } }`,
    [STOP_FIRST_MESSAGE],
  ],
  ...STOP_AFTER_COMPOUND.map(([keyword, before]): Case => [
    `a stop after ${before} would end on a join with no way out`,
    `process p { var c: boolean ${before} stop }`,
    [stopAfterCompoundMessage(keyword)],
  ]),
  ...(
    [
      ['a route with a body', 'then { if (c) { user X } }'],
      ['an empty route', 'then { if (c) { } if (d) { user X } }'],
      ['routes with an else', 'then { if (c) { user X } else { user Y } }'],
      [
        'a route that stops beside one that goes on',
        'then { if (c) { user X stop } else { user Y } }',
      ],
    ] as const
  ).map(([title, routes]): Case => [
    `a stop after a step with ${title} has no path of its own to end`,
    `process p { var c: boolean var d: boolean service C(class: "a.B") ${routes} stop }`,
    [STOP_AFTER_ROUTES_MESSAGE],
  ]),
  ...(
    [
      ['an end', 'end Done'],
      ['a goto', 'user A goto A'],
      ['another stop', 'user A stop'],
    ] as const
  ).map(([title, before]): Case => [
    `a stop after ${title} is only unreachable`,
    `process p { ${before} stop }`,
    [UNREACHABLE],
  ]),
  [
    'a stop may end a while body, while a do body that always stops can never repeat',
    `process p {
  var c: boolean
  while (c) { user A stop }
  do { user B stop } while (c)
}`,
    [DEAD_LOOP_MESSAGE],
  ],
  [
    'a stop at the end of a branch inside a loop is not the loop tail',
    `process p { var c: boolean while (c) { if (c) { user A stop } user B } }`,
    [],
  ],
]);

const ROUTES_STEP = 'service C(class: "a.B")';

checks("Validation - 'stop' decides what stays reachable", [
  ...(
    [
      [
        'every branch of an if with else',
        'if (c) { user A stop } else { user B stop }',
      ],
      [
        'every branch of a parallel',
        'parallel { { user A stop } { user B stop } }',
      ],
      [
        'every branch of a race',
        'await { message("M") { user A stop } signal("S") { user B stop } }',
      ],
      [
        'every route of a step with an else',
        `${ROUTES_STEP} then { if (c) { user X stop } else { user Y stop } }`,
      ],
    ] as const
  ).map(([title, construct]): Case => [
    `a step after ${title} stopping can never run`,
    `process p { var c: boolean ${construct} user Dead }`,
    [UNREACHABLE],
  ]),
  ...(
    [
      [
        'one branch of an if falls through',
        'if (c) { user A stop } else { user B }',
      ],
      ['an if has no else', 'if (c) { user A stop }'],
      [
        'one route falls through',
        `${ROUTES_STEP} then { if (c) { user X stop } else { user Y } }`,
      ],
      [
        'a step has routes and no else',
        `${ROUTES_STEP} then { if (c) { user X stop } }`,
      ],
    ] as const
  ).map(([title, construct]): Case => [
    `a step after a construct stays reachable when ${title}`,
    `process p { var c: boolean ${construct} user Alive }`,
    [],
  ]),
]);

const REPEATED_STEPS = [
  ['for each', 'service C for each x in xs (class: "a.B")'],
  ['for a count', 'service C for 3 (class: "a.B")'],
] as const;

checks('Validation - routes on a step', [
  [
    'routes with a condition and an else, and statements after them, are clean',
    `process p {
  var c: boolean
  var d: boolean
  ${ROUTES_STEP} then {
    if (c) { user X }
    if (d) { service N(class: "a.B") }
    else { user Y }
  }
  user Z
}`,
    [],
  ],
  [
    'every step kind takes routes',
    `process p {
  var c: boolean
  user A(assignee: "demo") then { if (c) { user A1 } }
  step B then { if (c) { user B1 } }
  send C(class: "a.B") then { if (c) { user C1 } }
  receive D(message: "M") then { if (c) { user D1 } }
  decide E(decision: "d") then { if (c) { user E1 } }
  call F(process: "q") then { if (c) { user F1 } }
  subprocess G { user G0 } then { if (c) { user G1 } }
}`,
    [],
  ],
  [
    'routes with no condition are a parallel block',
    `process p { ${ROUTES_STEP} then { { user X } } }`,
    [ROUTES_NO_CONDITION_MESSAGE],
  ],
  [
    'an else beside no condition is the same one error',
    `process p { ${ROUTES_STEP} then { { user X } else { user Y } } }`,
    [ROUTES_NO_CONDITION_MESSAGE],
  ],
  [
    'a second else is refused',
    `process p { var c: boolean ${ROUTES_STEP} then { if (c) { user X } else { user Y } else { user Z } } }`,
    [ROUTES_SECOND_ELSE_MESSAGE],
  ],
  [
    'an else that is not last is refused',
    `process p { var c: boolean ${ROUTES_STEP} then { else { user Y } if (c) { user X } } }`,
    [ROUTES_ELSE_LAST_MESSAGE],
  ],
  [
    'an else beside an unconditioned route could never run',
    `process p { var c: boolean ${ROUTES_STEP} then { if (c) { user X } { user W } else { user Y } } }`,
    [ROUTES_ELSE_BESIDE_UNCONDITIONED_MESSAGE],
  ],
  ...REPEATED_STEPS.map(([title, step]): Case => [
    `a repeated step (${title}) takes no else route`,
    `process p { var c: boolean var xs: json ${step} then { if (c) { user X } else { user Y } } }`,
    [ROUTES_ELSE_ON_REPEATED_MESSAGE],
  ]),
  [
    'a goto may enter a route, which has no join behind it',
    `process p { var c: boolean ${ROUTES_STEP} then { if (c) { user X } else { user Y } } goto X }`,
    [],
  ],
  [
    'a repeated step takes conditioned routes with no else',
    `process p { var c: boolean var xs: json service C for each x in xs (class: "a.B") then { if (c) { user X } } }`,
    [],
  ],
]);

const ROUTES_PREFIX = 'process p { var c: boolean ';

checks('Validation - routes that end a parallel branch', [
  ...(
    [
      [
        'two routes that carry on',
        `parallel { { ${ROUTES_STEP} then { if (c) { user X } else { user Y } } } { user D } } user W`,
      ],
      [
        'an empty route beside one that carries on',
        `parallel { { ${ROUTES_STEP} then { if (c) { user X } else { } } } { user D } }`,
      ],
      [
        'two routes beside a sibling branch that stops',
        `parallel { { ${ROUTES_STEP} then { if (c) { user X } else { user Y } } } { user D stop } }`,
      ],
      [
        'routes that end in routes of their own',
        `parallel { { ${ROUTES_STEP} then { if (c) { service E(class: "a.B") then { if (c) { user X } else { user Y } } } else { user Z stop } } } { user D } }`,
      ],
    ] as const
  ).map(([title, construct]): Case => [
    `${title} at the end of a branch of an unconditioned parallel can deadlock its join`,
    `${ROUTES_PREFIX}${construct} }`,
    [PARALLEL_ROUTE_TAIL_MESSAGE],
  ]),
  ...(
    [
      [
        'one route carries on and the others stop',
        `parallel { { ${ROUTES_STEP} then { if (c) { user X } else { user Y stop } } } { user D } } user W`,
      ],
      [
        'a statement follows the routes',
        `parallel { { ${ROUTES_STEP} then { if (c) { user X } else { user Y } } user W } { user D } }`,
      ],
      [
        'the branches of the parallel carry conditions',
        `parallel { if (c) { ${ROUTES_STEP} then { if (c) { user X } else { user Y } } } if (c) { user D } }`,
      ],
      [
        'the routes sit in a branch of an if inside the branch',
        `parallel { { if (c) { ${ROUTES_STEP} then { if (c) { user X } else { user Y } } } else { user Q } } { user D } }`,
      ],
    ] as const
  ).map(([title, construct]): Case => [
    `routes at the end of a parallel branch are clean when ${title}`,
    `${ROUTES_PREFIX}${construct} }`,
    [],
  ]),
]);

// The compiler puts an exclusive merge in front of a fork entered more than
// once, so each route reaching it starts the branches once.
checks(
  'Validation - routes directly before a parallel',
  (
    [
      [
        'two routes carry on',
        `${ROUTES_STEP} then { if (c) { user X } else { user Y } } parallel { { user D } { user F } }`,
      ],
      [
        'an empty route sits beside one that carries on',
        `${ROUTES_STEP} then { if (c) { } else { user Y } } parallel { { user D } { user F } }`,
      ],
      [
        'the routes and the parallel sit in an if branch',
        `if (c) { ${ROUTES_STEP} then { if (c) { user X } else { user Y } } parallel { { user D } { user F } } } else { user Q }`,
      ],
      [
        'nested routes and the parallel sit in a subprocess body',
        `subprocess Sub { ${ROUTES_STEP} then { if (c) { service E(class: "a.B") then { if (c) { user X } else { user Y } } } else { user Z stop } } parallel { { user D } { user F } } }`,
      ],
    ] as const
  ).map(([title, construct]): Case => [
    `routes directly before an unconditioned parallel are clean when ${title}`,
    `${ROUTES_PREFIX}${construct} }`,
    [],
  ]),
);

checks('Validation - parallel branch heads', [
  [
    'an else branch needs a conditioned sibling to fall back from',
    `process p {
  var amount: number
  parallel {
    if (amount > 10000) { user Audit }
    if (amount > 0) { service RecordReceipt(topic: "receipts") }
    else { user ManualTriage }
  }
  parallel { { user A } else { user B } }
}`,
    [PARALLEL_ELSE_WITHOUT_CONDITION_MESSAGE],
  ],
  [
    "an 'else' branch beside an unconditioned one could never run",
    `process p {
  var amount: number
  parallel {
    if (amount > 10000) { user Audit }
    { service RecordReceipt(topic: "receipts") }
    else { user ManualTriage }
  }
}`,
    [PARALLEL_ELSE_BESIDE_UNCONDITIONED_MESSAGE],
  ],
]);

checks("Validation - 'else fail'", [
  [
    "an 'if' chain and an all-conditioned 'parallel' closed by 'else fail' are clean, and 'fail' stays a variable name",
    `process p {
  var fail: boolean
  if (fail) { user A } else if (!fail) { user B } else fail
  parallel { if (fail) { user C } if (!fail) { user D } else fail }
  user E
}`,
    [],
  ],
  [
    "an empty conditioned branch beside 'else fail' carries that case on, so it draws no warning",
    `process p {
  var a: boolean
  if (a) { } else if (!a) { end Stop } else fail
  parallel { if (a) { } if (!a) { user B } else fail }
  user C
}`,
    [],
  ],
  [
    "a split closed by 'else fail' with every branch ending lets nothing after it run",
    `process p {
  var a: boolean
  if (a) { end X } else fail
  user C
}`,
    [UNREACHABLE],
  ],
  [
    "a word other than 'fail' after 'else' is refused on both heads",
    `process p {
  var a: boolean
  if (a) { user A } else halt
  parallel { if (a) { user B } if (!a) { user C } else halt }
}`,
    [elseFailWordMessage('halt'), elseFailWordMessage('halt')],
  ],
  [
    "'else fail' needs a conditioned branch to fail from",
    `process p { parallel { { user A } { user B } else fail } }`,
    [ELSE_FAIL_WITHOUT_CONDITION_MESSAGE],
  ],
  [
    "'else fail' beside an unconditioned branch could never happen",
    `process p {
  var a: boolean
  parallel { if (a) { user A } { user B } else fail }
}`,
    [ELSE_FAIL_BESIDE_UNCONDITIONED_MESSAGE],
  ],
  [
    "'else fail' beside an 'else' branch could never happen",
    `process p {
  var a: boolean
  parallel { if (a) { user A } else { user B } else fail }
}`,
    [ELSE_FAIL_BESIDE_ELSE_MESSAGE],
  ],
]);

describe('Validation - parallel branch heads, reported in place', () => {
  test("a second 'else' is one error on that 'else', so the first is left alone", async () => {
    const { diagnostics } = await validate(`
process p {
  var amount: number
  parallel {
    if (amount > 10000) { user Audit }
    else { user A }
    else { user B }
  }
}
`);
    expect(
      withTextMessages(diagnostics).map((d) => [d.range.start.line, textOf(d)]),
    ).toEqual([[6, PARALLEL_SECOND_ELSE_MESSAGE]]);
  });
});

/** The `if` carries an `else if`, pinning that the chain's one head takes the settings. */
const GATEWAY_HOSTS: ReadonlyArray<
  [kind: string, description: string, head: (items: string) => string]
> = [
  [
    'if',
    'an if statement',
    (i) =>
      `process p { var a: boolean if (a) (${i}) { user A } else if (a) { user B } else { user C } }`,
  ],
  [
    'while',
    'a while loop',
    (i) => `process p { var a: boolean while (a) (${i}) { user A } }`,
  ],
  [
    'do-while',
    'a do-while loop',
    (i) => `process p { var a: boolean do { user A } while (a) (${i}) }`,
  ],
  [
    'parallel',
    'a parallel statement',
    (i) => `process p { parallel (${i}) { { user A } { user B } } }`,
  ],
  [
    'await',
    'an await block',
    (i) =>
      `process p { await (${i}) { message("M") { user A } signal("S") { user B } } }`,
  ],
];
const LOOP_HOSTS = GATEWAY_HOSTS.filter(([kind]) => kind.includes('while'));
const JOIN_HOSTS = GATEWAY_HOSTS.filter(([kind]) => !kind.includes('while'));
const hostOf = (kind: string) => GATEWAY_HOSTS.find(([k]) => k === kind)![2];
const ifHead = hostOf('if');
const awaitHead = hostOf('await');

checks('Validation - gateway settings', [
  ...GATEWAY_HOSTS.map(([kind, , head]): Case => [
    `${kind} takes every head key`,
    head(
      engineItems(
        kind === 'await'
          ? ENGINE_KEYS.filter((key) => key !== 'asyncAfter')
          : ENGINE_KEYS,
      ),
    ),
    [],
  ]),
  ...JOIN_HOSTS.map(([kind, , head]): Case => [
    `${kind} takes every join key`,
    head(engineItems(ENGINE_KEYS, joinSettingKey)),
    [],
  ]),
  ...LOOP_HOSTS.map(([kind, description, head]): Case => [
    `a join key on ${kind} names the unprefixed key, a loop having one gateway`,
    head('joinAsyncBefore: true'),
    [loopJoinKeyMessage('joinAsyncBefore', description)],
  ]),
  [
    'a key no gateway takes is not valid on an if statement',
    ifHead('wibble: 1'),
    [notValidOn('wibble', 'an if statement')],
  ],
  [
    'a flag is not valid on an if statement',
    ifHead('alongside'),
    [flagNotValidOn('alongside', 'an if statement')],
  ],
  [
    'a bare word is refused, the parens taking settings alone, and names no variable',
    ifHead('wibble'),
    [settingsOnlyMessage('an if statement')],
  ],
  [
    'a repeated key is one duplicate',
    hostOf('parallel')('asyncBefore: true, asyncBefore: true'),
    [duplicateSetting('asyncBefore')],
  ],
  [
    'asyncAfter on an await block is what the engine refuses on an event-based gateway',
    awaitHead('asyncAfter: true'),
    [refusedHeadKeyMessage('asyncAfter', 'an await block')],
  ],
  [
    'a quoted boolean in a join key names the unquoted form',
    ifHead('joinAsyncBefore: true, joinExclusive: "false"'),
    [quotedBoolean('joinExclusive')],
  ],
  [
    'a decimal in joinJobPriority is refused as on an element',
    ifHead('joinAsyncBefore: true, joinJobPriority: 1.5'),
    [priorityShapeMessage('joinJobPriority')],
  ],
  [
    'a number in joinRetryCycle asks for quotes',
    ifHead('joinAsyncBefore: true, joinRetryCycle: 3'),
    [unquotedText('joinRetryCycle')],
  ],
  [
    'a bareword in joinRetryCycle asks for quotes and names no variable',
    ifHead('joinAsyncBefore: true, joinRetryCycle: R3'),
    [unquotedText('joinRetryCycle')],
  ],
  [
    'a bareword jobPriority on a head lowers to an expression, so it warns when undeclared',
    ifHead('asyncBefore: true, jobPriority: prio'),
    [warn(undeclared('prio'))],
  ],
  [
    'a join key on an if whose every branch ends has no join to set',
    `process p { var a: boolean if (a) (joinAsyncBefore: true) { end A } else { end B } }`,
    [
      warn(
        "setting 'joinAsyncBefore' has no effect\n" +
          'note: every branch of this if statement ends its path, so there is no join for it to set',
      ),
    ],
  ],
  [
    'a join key on a parallel whose every branch ends has no join to set, and draws no pairing warning on top',
    `process p { parallel (asyncBefore: true, joinJobPriority: 5) { { end A } { end B } } }`,
    [warn(prunedJoinMessage('parallel statement', 'joinJobPriority'))],
  ],
  [
    'the same if without an else keeps its join, so the join key is clean',
    `process p { var a: boolean if (a) (joinAsyncBefore: true) { end A } }`,
    [],
  ],
]);

const LOOP_NOTE = 'note: a loop has one gateway';

checks(
  'Validation - a gateway takes a label for its split and, where it has one, for its join',
  [
    ...GATEWAY_HOSTS.flatMap(([kind, , head]): Case[] => [
      [
        `${kind} takes a label beside its job settings`,
        head('label: "Split", asyncBefore: true, retryCycle: "R3/PT1M"'),
        [],
      ],
      [
        `${kind} takes a bare label, which asks for no async flag and refers to no variable`,
        head('label: Split'),
        [],
      ],
    ]),
    ...JOIN_HOSTS.flatMap(([kind, , head]): Case[] => [
      [
        `${kind} takes a join label beside the join's job settings`,
        head('label: "Split", joinLabel: "Merged", joinAsyncBefore: true'),
        [],
      ],
      [
        `${kind} takes a bare join label, which refers to no variable`,
        head('joinLabel: Merged'),
        [],
      ],
    ]),
    ...LOOP_HOSTS.map(([kind, description, head]): Case => [
      `a join label on ${kind} is the loop-join error, which offers the label`,
      head('joinLabel: "J"'),
      [
        `setting 'joinLabel' is not valid on ${description}\n${LOOP_NOTE}\nhelp: write 'label'`,
      ],
    ]),
    [
      'a join label on an if whose every branch ends has no join to name',
      `process p { var a: boolean if (a) (label: "S", joinLabel: "J") { end A } else { end B } }`,
      [warn(prunedJoinMessage('if statement', 'joinLabel'))],
    ],
    [
      "a label in the condition's own parens is pointed to the gateway's parens",
      `process p { var a: boolean if (a, label: "L") { user A } while (a, label: "L") { user B } }`,
      Array<string>(2).fill(
        "only 'conditionDocumentation' can follow a condition inside its parentheses\n" +
          "help: a gateway's label goes in the parens after the condition",
      ),
    ],
  ],
);

/** Each statement with the given listener lines where it holds them. */
const GATEWAY_LISTENER_HOSTS: ReadonlyArray<
  [kind: string, description: string, host: (lines: string) => string]
> = [
  [
    'if',
    'an if statement',
    (l) =>
      `process p { var a: boolean if (a) { ${l} } { user A } else { user C } }`,
  ],
  [
    'while',
    'a while loop',
    (l) => `process p { var a: boolean while (a) { ${l} } { user A } }`,
  ],
  [
    'do-while',
    'a do-while loop',
    (l) => `process p { var a: boolean do { ${l} } { user A } while (a) }`,
  ],
  [
    'parallel',
    'a parallel statement',
    (l) => `process p { parallel { ${l} { user A } { user B } } }`,
  ],
  [
    'await',
    'an await block',
    (l) =>
      `process p { await { ${l} message("M") { user A } signal("S") { user B } } }`,
  ],
];
const isLoop = (kind: string) => kind.includes('while');
const listenerHostOf = (kind: string) =>
  GATEWAY_LISTENER_HOSTS.find(([k]) => k === kind)![2];

checks(
  'Validation - a gateway takes start and end listeners for its split and, where it has one, for its join',
  [
    ...GATEWAY_LISTENER_HOSTS.map(([kind, , host]): Case => [
      `${kind} takes start and end listeners, with fields and a script body`,
      host(
        `on start(class: "a.S") { field f = "v" } on end ${FENCE}js\nwork()\n${FENCE} on start(expression: "\${true}")`,
      ),
      [],
    ]),
    ...GATEWAY_LISTENER_HOSTS.filter(([kind]) => !isLoop(kind)).map(
      ([kind, , host]): Case => [
        `${kind} takes joinStart and joinEnd listeners for its join`,
        host('on joinStart(class: "a.J") on joinEnd(delegate: "${j}")'),
        [],
      ],
    ),
    ...GATEWAY_LISTENER_HOSTS.filter(([kind]) => isLoop(kind)).map(
      ([kind, description, host]): Case => [
        `a join listener on ${kind} is the loop-join error, which offers the plain event`,
        host('on joinStart(class: "a.J") on joinEnd(class: "a.J")'),
        ['start', 'end'].map(
          (event) =>
            `listener event 'join${event[0]!.toUpperCase()}${event.slice(1)}' is not valid on ${description}\n${LOOP_NOTE}\nhelp: write 'on ${event}'`,
        ),
      ],
    ),
    [
      "a task listener on a gateway is the user-task error, noting the gateway's events",
      listenerHostOf('parallel')('on create(class: "a.C")'),
      [
        "'on create' is a task listener, which only a user task has\n" +
          "note: a parallel statement takes 'start', 'end', 'joinStart', or 'joinEnd'",
      ],
    ],
    [
      'a gateway listener gets the binding check every listener gets',
      listenerHostOf('while')('on start'),
      [
        "the 'on start' listener has no 'class', 'expression', or 'delegate' setting, nor a fenced script body",
      ],
    ],
    [
      'a join listener on an if whose every branch ends has no join to observe',
      `process p { var a: boolean if (a) { on start(class: "a.S") on joinEnd(class: "a.J") } { end A } else { end B } }`,
      [
        warn(
          "listener 'on joinEnd' has no effect\n" +
            'note: every branch of this if statement ends its path, so there is no join for it to run on',
        ),
      ],
    ],
    ...(
      [
        ['a parameter', 'if', 'input x = "v"', []],
        [
          'an error mapping',
          'while',
          'error E when "${x}"',
          ["'E' is not declared\nhelp: add 'error E' to the process"],
        ],
        ['a variable mapping', 'do-while', 'in y = "v"', []],
        ['a form', 'if', 'form { f: string }', []],
        ['a var line', 'while', 'var x: string (id: "P")', []],
      ] as const
    ).map(([member, kind, line, others]): Case => [
      `${member} in the member block of ${kind} is refused, the block holding listeners only`,
      listenerHostOf(kind)(`on start(class: "a.S") ${line}`),
      [...others, "a gateway's member block holds listeners only"],
    ]),
  ],
);

const TAKE = 'on take(class: "a.T")';
/** Flowless kinds by the subject their diagnostic names. */
const FLOWLESS_HOSTS: Readonly<Record<string, string>> = {
  end: "'end'",
  throw: "'throw'",
};
const branchHead = (body: string) => `process p { var a: boolean ${body} }`;

checks('Validation - a take listener is valid exactly where a flow starts', [
  ...BLOCK_HOSTS.map(([kind, , members]): Case => {
    const flowless = FLOWLESS_HOSTS[kind];
    return [
      flowless === undefined
        ? `the member block of ${kind} takes take listeners, with fields and a script body`
        : `the member block of ${kind} has no flow leaving it for a take listener`,
      members(`${TAKE} { field f = "v" } on take ${FENCE}js\nwork()\n${FENCE}`),
      flowless === undefined
        ? []
        : [noFlowToObserveMessage(flowless), noFlowToObserveMessage(flowless)],
    ];
  }),
  [
    'the member block of a race branch observes the flow leaving its catch',
    `process p { await { message("M") { ${TAKE} } { user A } signal("S") { user B } } }`,
    [],
  ],
  [
    'an undo step has no flow leaving it',
    `process p { user A on A: compensation { user U { ${TAKE} } } }`,
    [noFlowToObserveMessage('an undo step')],
  ],
  [
    "an undo block's own member block has no flow leaving it",
    `process p { user A on A: compensation { ${TAKE} } { user U } }`,
    [noFlowToObserveMessage('an undo block')],
  ],
  ...(
    [
      [
        'an if branch',
        `if (a) { ${TAKE} { field f = "v" } on take(class: "a.U") user A }`,
      ],
      [
        'an else if branch',
        `if (a) { user A } else if (a == false) { ${TAKE} user B }`,
      ],
      ['an else branch', `if (a) { user A } else { ${TAKE} user B }`],
      ['a parallel branch', `parallel { { ${TAKE} user A } { user B } }`],
      ['a while body', `while (a) { ${TAKE} user A }`],
      ['a do body', `do { ${TAKE} user A } while (a)`],
      [
        'a parallel branch after the fork listeners',
        `parallel { on start(class: "g.S") { ${TAKE} user A } { user B } }`,
      ],
    ] as const
  ).map(([branch, body]): Case => [
    `the head of ${branch} takes take listeners`,
    branchHead(body),
    [],
  ]),
  [
    'an if branch holding only a take listener draws no empty-branch warning',
    branchHead(`if (a) { ${TAKE} } else { user B }`),
    [],
  ],
  [
    'an else if branch holding only a take listener draws no empty-branch warning',
    branchHead(`if (a) { user A } else if (a == false) { ${TAKE} }`),
    [],
  ],
  [
    'an else branch holding only a take listener draws no empty-branch warning',
    branchHead(`if (a) { user A } else { ${TAKE} }`),
    [],
  ],
  [
    'a parallel branch holding only a take listener draws no empty-branch warning',
    branchHead(`parallel { { user A } { ${TAKE} } }`),
    [],
  ],
  [
    'a truly empty branch beside take-only ones still warns',
    branchHead(
      `if (a) { ${TAKE} } else if (a == false) { } else { ${TAKE} }
       parallel { { ${TAKE} } { } }`,
    ),
    [
      warn(emptyBranch(`'else if' branch`)),
      warn(emptyNumberedBranch(2, 'parallel')),
    ],
  ],
  [
    'a take listener at a branch head gets the checks every listener gets',
    branchHead(`if (a) { on take after "PT1H"(class: "a.T") on take user A }`),
    [
      LISTENER_PARTICLE_ONLY,
      bindingRequired(
        "the 'on take' listener",
        LISTENER_BINDINGS,
        ', nor a fenced script body',
      ),
    ],
  ],
  ...GATEWAY_LISTENER_HOSTS.map(([kind, description, host]): Case => [
    `the member block of ${kind} refuses a take listener`,
    host(TAKE),
    [gatewayTakeMessage(description, kind !== 'await')],
  ]),
  ...(
    [
      ['after the first step of a branch', `if (a) { user A ${TAKE} }`],
      ['at the head of a subprocess body', `subprocess S { ${TAKE} user A }`],
      [
        'at the head of a handler body',
        `user A on A: message("M") { ${TAKE} user B }`,
      ],
      [
        'at the head of a race branch body',
        `await { message("M") { ${TAKE} user A } signal("S") { user B } }`,
      ],
    ] as const
  ).map(([where, body]): Case => [
    `a take listener ${where} belongs to nothing`,
    branchHead(body),
    [BLOCK_TAKE_MESSAGE],
  ]),
  [
    'a take listener at the top of a process is a misplaced process listener',
    `process p { ${TAKE} { } user A }`,
    [
      notValidOn('class', 'an event handler'),
      processListenerEventMessage('take'),
    ],
  ],
  [
    'an empty host-less handler at a branch head reads as a listener and says so',
    branchHead(`if (a) { on error { } on message("M") { } user A }`),
    [handlerAsListenerMessage('error'), handlerAsListenerMessage('message')],
  ],
]);

const declared = (settings: string, rest = '') =>
  `process p { user U { var x: string (${settings}) } ${rest} }`;
const DECLARATION = 'a property declaration';
const idUsed = (id: string) =>
  `property id '${id}' is already used in this file\n${SHARED_ID_NOTE}`;

checks(
  'Validation - a user task declares engine properties with var lines and nothing else does',
  [
    [
      'a user task takes a var line with every setting',
      declared(
        `id: "Property_1", src: "a", srcExpr: "\${a}", dst: b, dstExpr: "#{b}", link: "c", linkExpr: '\${c}'`,
      ),
      [],
    ],
    [
      "a data input association's placeholder property is clean",
      `process p { user A { var __targetRef_placeholder: string (id: "Property_0u5gswi") } }`,
      [],
    ],
    [
      'a var line with no settings declares a property by name alone',
      `process p { user U { var x: json var y: any } }`,
      [],
    ],
    [
      'a property is no process variable: it declares nothing and clashes with nothing',
      `process p { var x: number user U { var x: string var y: string } if (y == "a" && x > 1) { user B } }`,
      [warn(undeclared('y'))],
    ],
    // A call's member block admits no var line in the grammar.
    ...BLOCK_HOSTS.filter(([kind]) => kind !== 'user' && kind !== 'call').map(
      ([kind, description, members]): Case => [
        `${kind} refuses a var line`,
        members('var x: string'),
        [noVarHostMessage(description)],
      ],
    ),
    [
      'a process-level var line takes no parens',
      `process p { var x: string (id: "P") user A }`,
      [PROCESS_VAR_SETTINGS_MESSAGE],
    ],
    [
      'a declaration refuses an unknown key, a repeated key, a value and a flag',
      declared('foo: "a", src: "a", src: "b", dst: d, "c", local'),
      [
        duplicateSetting('src'),
        notValidOn('foo', DECLARATION),
        flagNotValidOn('local', DECLARATION),
        settingsOnlyMessage(DECLARATION),
      ],
    ],
    ...(
      [
        ['src', 'a', '"a"', false],
        ['dst', 'a', '"a"', false],
        ['link', 'a', '"a"', false],
        ['id', 'Property_1', '"Property_1"', false],
        ['srcExpr', 'a', '"a"', true],
        ['dstExpr', 'a', '"a"', true],
        ['linkExpr', 'a', '"a"', true],
      ] as const
    ).flatMap(([key, bare, quoted, template]): Case[] => {
      const dst =
        (key === 'dst' ? '' : ', dst: d') + (key === 'link' ? ', src: s' : '');
      return [
        [
          `${key} takes a bare word and a quoted string`,
          `process p { user U { var x: string (${key}: ${bare}${dst}) var y: string (${key === 'id' ? 'id: "Property_2"' : `${key}: ${quoted}`}${dst}) } }`,
          [],
        ],
        [
          `${key} ${template ? 'takes' : 'refuses'} a template and refuses a number`,
          `process p { user U { var x: string (${key}: "\${t}"${dst}) var y: string (${key}: 1${dst}) } }`,
          [
            ...(template ? [] : [declarationTemplateMessage(key)]),
            conditionSettingShapeMessage(key),
          ],
        ],
      ];
    }),
    [
      'each setting that gives a starting value needs a dst, which a dstExpr does not stand in for, and a dst alone is clean',
      `process p { user U {
        var a: string (src: s)
        var b: string (srcExpr: "\${s}", dstExpr: "\${t}")
        var c: string (src: s, link: l)
        var d: string (linkExpr: "\${l}")
        var e: string (dst: t)
        var f: string (src: s, dst: t)
      } }`,
      [
        declarationWithoutDstMessage('src'),
        declarationWithoutDstMessage('srcExpr'),
        declarationWithoutDstMessage('src'),
        declarationWithoutDstMessage('linkExpr'),
      ],
    ],
    [
      'a link needs the src it copies, a linkExpr and a link beside a src do not',
      `process p { user U {
        var a: string (link: l, dst: t)
        var b: string (linkExpr: "\${l}", dst: t)
        var c: string (src: s, link: l, dst: t)
      } }`,
      [declarationLinkWithoutSrcMessage()],
    ],
    [
      'a property name and a form field or property id that is a keyword or holds a space go in backticks',
      `process p { user U {
        var \`end\`: string (dst: t)
        var \`my prop\`: any
        form { \`start\`: string \`a b\`: number }
        form properties { \`on\`: any \`x y\`: string "L" }
      } }`,
      [],
    ],
    [
      'a property id is unique among the ids of the file',
      `process p { user U { var x: string (id: "P") var y: string (id: "P") var z: string (id: "U") var w: string (id: "p") var v: string (id: "Q") } }
process q { user Q }`,
      [idUsed('P'), idUsed('U'), idUsed('p'), idUsed('Q')],
    ],
    [
      'a property id misses the shapes the compiler generates',
      declared('id: "Flow_a_b"') +
        `\nprocess q { user Q { var y: string (id: "StartEvent_q") } }`,
      [
        `property id 'Flow_a_b' matches a reserved id pattern\n` +
          `note: the shapes ${RESERVED_SHAPES} are reserved for ids the compiler generates`,
        `property id 'StartEvent_q' is the id generated for the implicit start event of 'q'\n` +
          'help: choose another name',
      ],
    ],
    [
      'a property id is one Operaton deploys',
      declared('id: "1-a"'),
      [
        "'1-a' is not an id Operaton deploys\n" +
          "note: Operaton validates every id against 'BPMN20.xsd' as an 'xs:ID', which is ASCII letters, digits, '_', '-' and '.', starting with a letter or '_'",
      ],
    ],
  ],
);

checks(
  'Validation - a property line takes null on a form field and an external task',
  [
    [
      'a form field property takes null',
      `process p { start S { form { f: string { property k = null property j = "v" } } } user A }`,
      [],
    ],
    [
      'an external task property takes null',
      `process p { service A(topic: "t") { property k = null property j = "v" } }`,
      [],
    ],
  ],
);

checks('Validation - job-setting pairing', [
  [
    "a task's and a handler's retryCycle, exclusive and jobPriority need their own async flag",
    `process p {
  service A(class: "x", retryCycle: "PT1M", exclusive: false, jobPriority: 5)
  on message("M", retryCycle: "PT1M") { user B }
}`,
    [
      warn(
        noJobMessage(
          'retryCycle',
          ['asyncBefore', 'asyncAfter'],
          'a service task',
        ),
      ),
      warn(
        noJobMessage(
          'exclusive',
          ['asyncBefore', 'asyncAfter'],
          'a service task',
        ),
      ),
      warn(
        noJobMessage(
          'jobPriority',
          ['asyncBefore', 'asyncAfter'],
          'a service task',
        ),
      ),
      warn(
        noJobMessage(
          'retryCycle',
          ['asyncBefore', 'asyncAfter'],
          'an event handler',
        ),
      ),
    ],
  ],
  [
    'the same settings beside their async flag configure a job cleanly',
    `process p {
  service A(class: "x", asyncBefore: true, retryCycle: "PT1M", exclusive: false, jobPriority: 5)
  on message("M", asyncAfter: true, retryCycle: "PT1M") { user B }
}`,
    [],
  ],
  [
    "each of the five gateway statements' bare and join families need their own async flag",
    `process p {
  var flag: boolean
  if (flag) (retryCycle: "PT1M", joinJobPriority: 5) { user A } else { user B }
  while (flag) (exclusive: false) { user C }
  do { user D } while (flag) (jobPriority: 5)
  parallel (retryCycle: "PT1M", joinExclusive: false) { { user E } { user F } }
  await (jobPriority: 5, joinRetryCycle: "PT1M") { message("M") { user G } signal("S") { user H } }
}`,
    [
      warn(
        noJobMessage(
          'retryCycle',
          ['asyncBefore', 'asyncAfter'],
          'an if statement',
        ),
      ),
      warn(
        noJobMessage(
          'joinJobPriority',
          ['joinAsyncBefore', 'joinAsyncAfter'],
          'an if statement',
        ),
      ),
      warn(
        noJobMessage(
          'exclusive',
          ['asyncBefore', 'asyncAfter'],
          'a while loop',
        ),
      ),
      warn(
        noJobMessage(
          'jobPriority',
          ['asyncBefore', 'asyncAfter'],
          'a do-while loop',
        ),
      ),
      warn(
        noJobMessage(
          'retryCycle',
          ['asyncBefore', 'asyncAfter'],
          'a parallel statement',
        ),
      ),
      warn(
        noJobMessage(
          'joinExclusive',
          ['joinAsyncBefore', 'joinAsyncAfter'],
          'a parallel statement',
        ),
      ),
      warn(
        noJobMessage(
          'jobPriority',
          ['asyncBefore', 'asyncAfter'],
          'an await block',
        ),
      ),
      warn(
        noJobMessage(
          'joinRetryCycle',
          ['joinAsyncBefore', 'joinAsyncAfter'],
          'an await block',
        ),
      ),
    ],
  ],
  [
    'paired with their async flags, every gateway statement configures its jobs cleanly',
    `process p {
  var flag: boolean
  if (flag) (asyncBefore: true, retryCycle: "PT1M", joinAsyncBefore: true, joinJobPriority: 5) { user A } else { user B }
  while (flag) (asyncBefore: true, exclusive: false) { user C }
  do { user D } while (flag) (asyncAfter: true, jobPriority: 5)
  parallel (asyncBefore: true, retryCycle: "PT1M", joinAsyncAfter: true, joinExclusive: false) { { user E } { user F } }
  await (asyncBefore: true, jobPriority: 5, joinAsyncBefore: true, joinRetryCycle: "PT1M") { message("M") { user G } signal("S") { user H } }
}`,
    [],
  ],
  [
    "a repeated step's plain retryCycle/exclusive price the whole loop and jobPriority/run keys price each run, both needing their own async flag",
    `process p { step T for 3(retryCycle: "PT1M", exclusive: false, jobPriority: 5, runRetryCycle: "PT2M", runExclusive: false) }`,
    [
      warn(noJobMessage('retryCycle', ['asyncBefore', 'asyncAfter'], 'a step')),
      warn(noJobMessage('exclusive', ['asyncBefore', 'asyncAfter'], 'a step')),
      warn(
        noPerRunJobMessage(
          'jobPriority',
          ['runAsyncBefore', 'runAsyncAfter'],
          'a repeated step',
        ),
      ),
      warn(
        noPerRunJobMessage(
          'runRetryCycle',
          ['runAsyncBefore', 'runAsyncAfter'],
          'a repeated step',
        ),
      ),
      warn(
        noPerRunJobMessage(
          'runExclusive',
          ['runAsyncBefore', 'runAsyncAfter'],
          'a repeated step',
        ),
      ),
    ],
  ],
  [
    'paired with their own async flags, both the whole-loop and the per-run settings configure a job',
    `process p { step T for 3(asyncBefore: true, retryCycle: "PT1M", exclusive: false, jobPriority: 5, runAsyncBefore: true, runRetryCycle: "PT2M", runExclusive: false) }`,
    [],
  ],
  [
    'a timer start, an awaited timer, a timer race branch, and a host-less timer handler need no async flag for any of the three',
    `process p {
  start Applied timer(every: "R/PT1H", jobPriority: 5, exclusive: false, retryCycle: "R1/PT1M")
  await timer("PT1H", jobPriority: 5)
  await { timer("PT1H", jobPriority: 5) { user A } message("M") { user B } }
  on timer("PT2H", jobPriority: 7) { start ES(exclusive: false, retryCycle: "PT1M") user C }
}`,
    [],
  ],
  [
    'jobPriority alone prices a signal subscription, other settings still need their flag',
    `process p {
  start Begin signal("S1", jobPriority: 5, exclusive: false, retryCycle: "PT1M")
  await signal("S2", jobPriority: 5)
  await { signal("S3", jobPriority: 5) { user A } message("M") { user B } }
  on signal("S4", jobPriority: 5) { user C }
}`,
    [
      warn(
        noJobMessage(
          'exclusive',
          ['asyncBefore', 'asyncAfter'],
          'a start event',
        ),
      ),
      warn(
        noJobMessage(
          'retryCycle',
          ['asyncBefore', 'asyncAfter'],
          'a start event',
        ),
      ),
      warn(
        noJobMessage(
          'jobPriority',
          ['asyncBefore', 'asyncAfter'],
          'an event handler',
        ),
      ),
    ],
  ],
]);

checks('Validation - form fields', [
  [
    'a form field belongs only on a start event or a user task',
    `process p {
  start Begin { form { amount: number "Amount" } }
  user Approve(assignee: "demo") { form { approved: boolean "OK?" = false } }
  service S(class: "com.x.Y") { form { a: number } }
}`,
    [noFormBlock('a service task')],
  ],
  [
    'a form field declares the variable it binds',
    `process p { start Begin { form { amount: number "Amount" } } if (amount > 1000) { user A } }`,
    [],
  ],
  [
    'a field type outside string/number/boolean/date is rejected',
    `process p { start Begin { form { blob: json "Blob" } } }`,
    [formFieldType('blob', 'json')],
  ],
  [
    'an unrecognized field type beside a constraint draws only the type error, the fit check never runs',
    `process p { start Begin { form { blob: json "Blob" (minlength: 2) } } }`,
    [formFieldType('blob', 'json')],
  ],
  [
    'a bare attribute on a start event is not valid there',
    `process p { start Begin(assignee: "demo") }`,
    [notValidOn('assignee', 'a start event')],
  ],
  [
    'two fields with one id is one error',
    `process p { start Begin { form { a: number a: string } } }`,
    [formFieldTypeClash('a', 'string', 'number'), duplicateFormField('a')],
  ],
  [
    'a second form block on one element is one error',
    `process p { start Begin { form { a: number } form { b: string } } }`,
    [oneFormBlock('a start event')],
  ],
  [
    'a field agreeing with the var is clean',
    `process p { var amount: number start Begin { form { amount: number "Amount" } } }`,
    [],
  ],
  [
    'an enum field agrees with a string var, since it binds the chosen id as a string',
    `process p { var plan: string start Begin { form { plan: enum { a } } } }`,
    [],
  ],
  ...NESTED_START_CONTAINERS.flatMap(([kind, wrap]): Case[] => [
    [
      `a form on the start of ${kind} is never shown`,
      wrap('start In { form { a: string } } user A'),
      [NESTED_START_FORM_MESSAGE],
    ],
    [
      `an initiator on the start of ${kind} is never written`,
      wrap('start In(initiator: "who") user A'),
      [NESTED_START_INITIATOR_MESSAGE],
    ],
  ]),
  [
    'a constraint name outside the six and validator names the eight settings',
    `process p { start S { form { amount: number (minimum: 0) } } }`,
    [unknownFormFieldSettingMessage('amount', 'minimum')],
  ],
  formFieldRows('a constraint fits the type its validator checks', [
    [
      'min: 0',
      'string',
      (f) => [constraintMisfit('min', f, 'string', 'number')],
    ],
    [
      'maxlength: 2',
      'number',
      (f) => [constraintMisfit('maxlength', f, 'number', 'string')],
    ],
    [
      'minlength: 2',
      'date',
      (f) => [constraintMisfit('minlength', f, 'date', 'string')],
    ],
    ['pattern: "dd/MM/yyyy"', 'string', (f) => [patternMisfit(f, 'string')]],
    ['pattern: "dd/MM/yyyy"', 'enum', (f) => [patternMisfit(f, 'enum')]],
    ['min: 0', 'number', () => []],
    ['minlength: 2', 'string', () => []],
    ['required: true', 'boolean', () => []],
    ['pattern: "dd/MM/yyyy"', 'date', () => []],
  ]),
  formFieldRows('a constraint takes one value shape', [
    ['required: false', 'string', () => [flagFalseMessage('required')]],
    ['required: "true"', 'string', () => [flagNotTrueMessage('required')]],
    ['min: "abc"', 'number', () => [integerBoundMessage('min')]],
    ['max: 1.5', 'number', () => [integerBoundMessage('max')]],
    ['minlength: 2.5', 'string', () => [integerBoundMessage('minlength')]],
    ['pattern: ""', 'date', () => [PATTERN_VALUE_MESSAGE]],
    ['min: -5', 'number', () => []],
    ['min: "-5"', 'number', () => []],
    ['maxlength: "80"', 'string', () => []],
    ['validator: com.example.Check', 'string', () => []],
    ['validator: ""', 'string', () => [VALIDATOR_EMPTY_MESSAGE]],
    ['pattern: "dd-xx-yyyy"', 'date', () => [PATTERN_LETTERS_MESSAGE]],
    [`pattern: "'T'HH:mm"`, 'date', () => []],
  ]),
  [
    "a bare word in a field's parens is not a setting",
    `process p { start S { form { amount: number (required) } } }`,
    [
      warn(undeclared('required')),
      formFieldSettingsOnlyMessage('amount', 'required'),
    ],
  ],
  [
    'an enum with no values is a warning',
    `process p { start S { form { plan: enum } } }`,
    [warn(emptyEnumMessage('plan'))],
  ],
  [
    'a repeated value id is one error on the repeat',
    `process p { start S { form { plan: enum { a "A" a "B" } } } }`,
    [duplicateValueMessage('a')],
  ],
  [
    'a literal default outside the values names the ids it can take',
    `process p { start S { form { plan: enum = "zzz" { a "A" b } } } }`,
    [enumDefaultMessage('plan', 'zzz', ['a', 'b'])],
  ],
  [
    'a default with text before its template is evaluated, so it is not checked against the ids',
    `process p { start S { form { plan: enum = "a\${x}" { a "A" } } } }`,
    [],
  ],
  [
    'an expression default is left to the engine',
    `process p { start S { form { plan: enum = "\${plan}" { a } } } }`,
    [],
  ],
  [
    'value lines belong on an enum',
    `process p { start S { form { plan: string { a "A" } } } }`,
    [valuesOnNonEnum('plan', 'string')],
  ],
  [
    'a property is text',
    `process p { start S { form { p: string { property hint = ["a"] } } } }`,
    [propertyValueMessage('hint')],
  ],
  [
    'a repeated property key is a duplicate',
    `process p { start S { form { p: string { property hint = "1" property hint = "2" } } } }`,
    [duplicateParameter('property', 'hint')],
  ],
  [
    "an io direction in a field's block is not a member",
    `process p { start S { form { p: enum { a input x = "1" } } } }`,
    [formFieldDirectionMessage('p', 'input', true)],
  ],
  [
    "an io direction in a non-enum field's block names no value lines",
    `process p { start S { form { p: string { input x = "1" } } } }`,
    [formFieldDirectionMessage('p', 'input', false)],
  ],
]);

const PROPERTY_TYPES = 'string, number, boolean, date, enum, or any';
const PROPERTY_KEYS =
  "'required', 'readable', 'writable', 'variable', 'expression', or 'pattern'";
const VARIABLE_SHAPE =
  "setting 'variable' is not a quoted name or a bare word\nnote: the engine reads it as text and never evaluates it\nhelp: write 'variable: \"name\"'";
const EXPRESSION_SHAPE = `setting 'expression' is not a quoted string or a "\${...}" expression\nhelp: put the value in quotes`;
const formPropertiesIn = (fields: string) =>
  `process p { user T { form properties { ${fields} } } }`;
const unknownFormProperty = (id: string, key: string) =>
  `unknown form property setting '${key}' on '${id}'\nhelp: write ${PROPERTY_KEYS}`;
const propertyPatternMisfit = (id: string, type: string) =>
  `setting 'pattern' does not fit the ${type} form property '${id}'\n` +
  "note: 'pattern' is the date pattern a 'date' form property is parsed with, and the engine reads no pattern off any other type";
const propertyValueLines = (id: string, type: string) =>
  `the ${type} form property '${id}' cannot take value lines\n` +
  "note: value lines belong on an 'enum' form property";
const propertyMember = (id: string, direction: string) =>
  `form property '${id}' cannot take '${direction}' lines\n` +
  (direction === 'property'
    ? 'note: a form property has no properties'
    : "note: its block takes value lines on an 'enum' form property alone");

checks('Validation - form properties', [
  [
    'a form properties block takes every engine setting, an untyped property, enum values and a bare variable word',
    formPropertiesIn(
      `amount: number "Amount" = 5 (required: true, readable: false, writable: false, variable: "v", expression: "#{bean.x}")
       plan: enum "Plan" (variable: other) { a "A" b }
       day: date (pattern: "dd/MM/yyyy", expression: "x")
       free: any`,
    ),
    [],
  ],
  [
    'a form properties block stands beside a form block, and their fields never disagree on a type',
    `process p { user T { form { a: number } form properties { a: string } } }`,
    [],
  ],
  [
    'a form properties block stands on the default start',
    `process p { start S { form properties { a: string } } user T }`,
    [],
  ],
  [
    'a form word other than properties is refused',
    `process p { user T { form fields { a: string } } }`,
    [
      "unknown form block 'fields'\nhelp: write 'form { }' or 'form properties { }'",
    ],
  ],
  [
    'a second form properties block is one error, and the form block is counted apart',
    `process p { user T { form { a: string } form properties { b: string } form properties { c: string } } }`,
    [
      "a user task has a second 'form properties' block\nnote: it may declare one 'form properties' block at most",
    ],
  ],
  [
    'a form properties block on a service task is refused like a form block',
    `process p { service S(class: "com.x.Y") { form properties { a: string } } }`,
    [
      "a service task cannot declare a 'form properties' block\nnote: forms belong on start events and user tasks",
    ],
  ],
  [
    'a form property type outside the form types and any is refused',
    formPropertiesIn(`a: json (required: true)`),
    [
      `form property 'a' has type 'json', which a form cannot use\nhelp: use ${PROPERTY_TYPES}`,
    ],
  ],
  [
    'a form field constraint is an unknown key on a form property',
    formPropertiesIn(
      `a: number (minlength: 2, readonly: true, businessKey: true)`,
    ),
    [
      unknownFormProperty('a', 'minlength'),
      unknownFormProperty('a', 'readonly'),
      unknownFormProperty('a', 'businessKey'),
    ],
  ],
  [
    'a bare word in a form property parens is not a setting',
    formPropertiesIn(`a: string (required)`),
    [
      warn(undeclared('required')),
      "'required' in form property 'a' is not a 'key: value' setting",
    ],
  ],
  [
    'a date pattern fits a date form property alone',
    formPropertiesIn(
      `a: string (pattern: "dd/MM/yyyy") b: any (pattern: "dd/MM/yyyy") c: date (pattern: "Q")`,
    ),
    [
      propertyPatternMisfit('a', 'string'),
      propertyPatternMisfit('b', 'any'),
      PATTERN_LETTERS_MESSAGE,
    ],
  ],
  [
    'a flag, a variable and an expression each take their one value shape',
    formPropertiesIn(
      `a: string (required: "yes", variable: 1, expression: other) b: string (expression: 1, variable: "${'${x}'}")`,
    ),
    [
      booleanShapeMessage('required'),
      VARIABLE_SHAPE,
      EXPRESSION_SHAPE,
      EXPRESSION_SHAPE,
      VARIABLE_SHAPE,
    ],
  ],
  [
    'value lines and member lines are refused off an enum form property',
    formPropertiesIn(
      `a: string { x } b: enum { y property k = "v" } c: any { z input i = "1" }`,
    ),
    [
      propertyValueLines('a', 'string'),
      propertyMember('b', 'property'),
      propertyValueLines('c', 'any'),
      propertyMember('c', 'input'),
    ],
  ],
  [
    'two form properties of one id are one error, whatever their types',
    formPropertiesIn(`a: string a: number`),
    ["duplicate form property 'a'"],
  ],
  [
    "a form property, typed or not, declares the variable its 'variable' names, else its id, and nothing when an expression takes the value",
    `process p {
      user T { form properties {
        a: number (variable: total)
        b: number (variable: "sum")
        c: number (expression: "\${order.count}")
        d: number (variable: count, expression: "\${order.count}")
        e: number
        f: any
        g: any (variable: shown)
      } }
      if (a > 1 || b > 1 || c > 1 || d > 1 || total > 1 || sum > 1 || count > 1 || e > 1 || f > 1 || shown > 1) { user B }
    }`,
    [
      warn(undeclared('a')),
      warn(undeclared('b')),
      warn(undeclared('c')),
      warn(undeclared('d')),
    ],
  ],
]);

checks('Validation - form field defaults', [
  [
    'a decimal default on a number field is not an integer',
    `process p { start S { form { n: number = 1.5 } } }`,
    [numberDefaultMessage('n', '1.5')],
  ],
  [
    'a quoted non-digit default on a number field is not an integer',
    `process p { start S { form { n: number = "high" } } }`,
    [numberDefaultMessage('n', '"high"')],
  ],
  [
    'an ISO default on a date field with no pattern reads against the engine default instead',
    `process p { start S { form { d: date = "2026-01-01" } } }`,
    [isoDateDefaultMessage('d', '2026-01-01')],
  ],
  [
    'an integer, a literal or quoted boolean, and a date fit to its pattern are clean',
    `process p { start S { form { n: number = 5 b: boolean = true c: boolean = "false" d: date = "2026-01-01" (pattern: "yyyy-MM-dd") e: date = "01/01/2026" } } }`,
    [],
  ],
  [
    'a default with text before its template is evaluated, so a number field takes it',
    `process p { start S { form { n: number = "1\${days}" } } }`,
    [],
  ],
  [
    'a raw expression or a variable default passes on every type, since it is evaluated at render',
    `process p { var x: any var y: number start S { form { n: number = "\${x}" m: number = y } } }`,
    [],
  ],
]);

checks('Validation - unreachable statements', [
  [
    'a step after an end or a goto is reported as unreachable everywhere',
    `process p {
  start S end Done user A user B
  user A2 goto A2 user Dead
  await { message("M") { end A3 user DeadInside } signal("S2") { end B2 } } user DeadAfter
  subprocess S3 { start In end Out user Dead2 }
}`,
    [
      UNREACHABLE,
      UNREACHABLE,
      UNREACHABLE,
      UNREACHABLE,
      UNREACHABLE,
      UNREACHABLE,
    ],
  ],
  [
    'a goto target survives past an end, but a step after total termination does not',
    `process p {
  start S if (cond) { goto Retry } end Done user Retry
  if (cond) { end A } else { end B } user Dead
}`,
    [warn(undeclared('cond')), warn(undeclared('cond')), UNREACHABLE],
  ],
  [
    'an unreachable compound is reported once, not once per nested step',
    `process p { start S end Done if (cond) { user A user B } }`,
    [warn(undeclared('cond')), UNREACHABLE],
  ],
  [
    'reachability after a parallel or a loop follows whether every branch ends',
    `process p {
  var c: boolean
  start S do { if (c) { end X } else { user A2 } } while (c)
  parallel { { end A } { end B } } user Dead
}`,
    [UNREACHABLE],
  ],
  [
    "a parallel's fallback to its join depends on whether every branch is conditioned",
    `process p {
  var c: boolean
  parallel { if (c) { end A } if (!c) { end B } } user Alive
  parallel { if (c) { end A2 } { end B2 } } user Dead
}`,
    [UNREACHABLE],
  ],
  [
    'a conditioned parallel with an else terminates once every branch does',
    `process p { var c: boolean parallel { if (c) { end A } else { end B } } user Dead }`,
    [UNREACHABLE],
  ],
  [
    'a step after a loop or a conditionless if stays reachable unless the loop always ends',
    `process p {
  var c: boolean
  if (cond) { end A } user Alive
  while (cond) { end A2 } user Alive2
  do { end X } while (c) user Dead
}`,
    [
      warn(undeclared('cond')),
      warn(undeclared('cond')),
      UNREACHABLE,
      DEAD_LOOP_MESSAGE,
    ],
  ],
  [
    'a link hop to a catch later in the same block leaves the block open',
    `process p {
  var c: boolean
  start S do { user X emit link("R") await link("R") user Y } while (c)
  if (c) { emit link("T") await link("T") user A } else { end B } user Alive
}`,
    [],
  ],
  [
    'a last do-while whose body always ends leaves its gateway with no incoming flow',
    `process p { var c: boolean start S do { end X } while (c) }`,
    [DEAD_LOOP_MESSAGE],
  ],
  [
    'an unreachable subprocess is reported once, not once per nested step',
    `process p { start S end Done subprocess Sub { user A user B } }`,
    [UNREACHABLE],
  ],
  [
    'a handler after an end is not part of the sequence',
    `process p { error X start S end Done on error(X) { user A } }`,
    [],
  ],
  [
    'a goto target reopens reachability that a throw or an end had closed',
    `process p {
  error X
  start S if (c) { goto Wait } end Done await message Wait("M")
  throw error(X) user Dead
}`,
    [warn(undeclared('c')), UNREACHABLE],
  ],
  [
    'a goto to any step in a loop body enters the loop after an end',
    `process p {
  var c: boolean
  user A if (c) { goto B } end E do { user B } while (c)
  if (c) { goto D } end E2 do { do { user D } while (c) } while (c)
  if (c) { goto G } end E3 do { user F user G } while (c)
  if (c) { goto Work } end E4 while (c) { user Work }
  if (c) { goto Nested } end E5 do { if (c) { user Nested } user M } while (c)
  end E6 user Dead
}`,
    [UNREACHABLE],
  ],
  [
    'a goto-targeted step after a throw stays reachable',
    `process p { error X var cond: boolean if (cond) { goto Retry } throw error(X) user Retry }`,
    [],
  ],
  [
    'a step after an emit runs, since an emit continues',
    `process p { escalation X emit escalation(X) user Alive }`,
    [],
  ],
]);

checks('Validation - call activities', [
  [
    "a call activity's binding, mappings, and mapper together follow one exclusion rule set",
    `process p {
  var a: number
  var b: number
  var calleeVar: string
  var amount: number
  var tax: number
  var vipFlag: boolean

  call Fulfilment(
    label: "Fulfil order",
    process: "fulfilment-process",
    binding: deployment,
    businessKey: "\${execution.processBusinessKey}"
  ) {
    in *
    in orderId
    in total = amount + tax
    in local vip = vipFlag
    out shipmentId
    out shipped = confirmed
  }
  call X(process: "p", binding: latest)
  call X2 { }
  call X3(process: "")
  call X4(process: "p", binding: version)
  call X5(process: "p", binding: weekly)
  call X6(process: "p", binding: deployment, version: 2)
  call X7(process: "p", version: 2)
  call X8(process: "p") { in x = a in x = b }
  call X9(process: "p") { in x out x }
  call X10(process: "p") { in * in * }
  call X11(process: "p") { in * in x }
  call X12(process: "p") { out y = calleeVar }
  call X13(process: "p") { out y = calleeVar > 5 && true }
  call X14(process: "p") { in y = callerVar }
  call X15(process: some-id)
  call X16(process: "p", mapper: "com.acme.Mapper") { in * out result } call Y(process: "p", mapperDelegate: "\${mapperBean}")
  call X17(process: "p", mapper: "com.acme.Mapper2", mapperDelegate: "\${mapperBean}")
}`,
    [
      warn(undeclared('callerVar')),
      CALL_TARGET_MISSING_MESSAGE,
      emptyBinding('process', 'process to start'),
      BINDING_IS_VERSION,
      BINDING_VALUE,
      bindingVersionClash('a call'),
      duplicateMapping('in', 'x'),
      duplicateAllMapping('in'),
      bindingConflict(
        'a call',
        'mapper, mapperDelegate',
        `'mapper' or 'mapperDelegate'`,
      ),
    ],
  ],
]);

checks('Validation - event handlers', [
  [
    'coded and bound handlers with an alongside escalation are clean',
    `process p {
  error PAYMENT_FAILED escalation LOW_STOCK
  var c: string
  var m: string
  var v: string

  start S
  user A
  end E

  on error(PAYMENT_FAILED, code: c, message: m) { user R }
  on escalation(LOW_STOCK, code: v, alongside) { user Q }
}`,
    [],
  ],
  [
    'an event handler scopes to its nearest container and names unknown triggers',
    `process p {
  error X
  start S2 on erorr("X2") { }
  subprocess S { user A on error(X) { user B } }
  if (true) { on error(X) { user A2 } }
  user T on timer("PT1H", jobPriority: 5) { start ES(jobPriority: 7, exclusive: false) user A3 }
}`,
    [
      onTriggerMessage('erorr'),
      HANDLER_PLACEMENT,
      timerJobKeyTwiceMessage('jobPriority'),
    ],
  ],
  [
    'a handler nested inside another handler is clean',
    `process p { error X escalation Y start S on error(X) { on escalation(Y) { user A } } }`,
    [],
  ],
  [
    'a coded handler and a catch-all of one trigger coexist',
    `process p { error X start S on error(X) { user A } on error { user B } }`,
    [],
  ],
  [
    'an explicit start opening a handler body is clean',
    `process p { error X start S on error(X) { start In user A end Out } }`,
    [],
  ],
  [
    'a misspelled trigger is a did-you-mean, and a timer job key is written once',
    `process p {
  error X
  start S2 on conditional { user A2 }
  on error(X) { user A } service S(class: "x.Y")
  user T on timer("PT1H", jobPriority: 5) { start ES(exclusive: false) user A3 } on timer("PT2H") { start ES2(retryCycle: "R3/PT1M") user B }
}`,
    [CONDITIONAL_TYPO_MESSAGE, HANDLER_TRAILING],
  ],
  [
    'an error handler cannot run alongside the scope it takes over',
    `process p { error X on error(X, alongside) { user A } }`,
    [noFlowSteps('p'), alongsideMessage('error')],
  ],
  [
    'an empty code string is not a catch-all',
    `process p { on error("") { user A } }`,
    [noFlowSteps('p'), EMPTY_CODE_MESSAGE],
  ],
  [
    'alongside does not separate two handlers catching one code',
    `process p { escalation X on escalation(X) { user A } on escalation(X, alongside) { user B } }`,
    [noFlowSteps('p'), handlerDuplicate('escalation', code('X'), 'p')],
  ],
  [
    'two bindings with one field is one error',
    `process p { error X on error(X, code: c, code: d) { user A } }`,
    [noFlowSteps('p'), duplicateSetting('code')],
  ],
  [
    'an escalation carries a code but no message',
    `process p { escalation X on escalation(X, message: m) { user A } }`,
    [noFlowSteps('p'), ESCALATION_NO_MESSAGE_MESSAGE],
  ],
  [
    'a binding key filled with a value binds nothing, so both are refused',
    `process p { error X on error(X, code: "C", message: 1) { user A } }`,
    [noFlowSteps('p'), bindingNotAName('code'), bindingNotAName('message')],
  ],
  [
    'a binding key filled with a name is the keyed spelling of a binding',
    `process p { error X var c: string on error(X, code: c) { user A } }`,
    [noFlowSteps('p')],
  ],
  [
    'a handler body reading a binding variable is clean',
    `process p { error X on error(X, code: c, message: m) { if (c == "y") { user A } } }`,
    [noFlowSteps('p')],
  ],
  [
    'a misspelled binding field is an unknown setting on the handler',
    `process p { error X start S on error(X, coed: c) { user A } }`,
    [warn(undeclared('c')), notValidOn('coed', 'an event handler')],
  ],
  [
    "'compensate' is a did-you-mean, and a variable can share a binding field's name",
    `process p {
  error X
  var message: string
  start S on compensate { user A }
  if (message == "x") { user A2 } on error(X, message: m) { user B }
}`,
    [COMPENSATE_TYPO_MESSAGE],
  ],
  [
    'two message handlers sharing one name are ambiguous',
    `process p { on message("X") { user A } on message("X") { user B } }`,
    [noFlowSteps('p'), handlerDuplicate('message', eventName('X'), 'p')],
  ],
  [
    'two message handlers with different names coexist',
    `process p { on message("X") { user A } on message("Y") { user B } }`,
    [noFlowSteps('p')],
  ],
  ...(['message', 'signal'] as const).map((trigger): Case => [
    `a ${trigger} start beside a process-level ${trigger} handler of one name is keyed apart by the start flag`,
    `process p { start S ${trigger}("M") user A on ${trigger}("M") { user B } }`,
    [],
  ]),
  [
    'an escalation catch-all beside a coded catch at process level is refused',
    `process p { escalation X on escalation(X) { user A } on escalation { user B } }`,
    [noFlowSteps('p'), escalationCatchAllBesideCoded('p')],
  ],
  [
    'one signal name in two containers is no duplicate',
    `process p { subprocess S { user T on signal("X") { user B } } on signal("X") { user A } }`,
    [],
  ],
  [
    'two timers in one container are legal: neither keys a subscription',
    `process p { on timer("PT1H") { user A } on timer("PT1H") { user B } }`,
    [noFlowSteps('p')],
  ],
  [
    "a message, an alongside signal, an 'after', 'at', and alongside 'every' timer, and a condition handler are clean",
    `process p { var amount: number start S on message("PaymentReceived") { user A } on signal("Cancelled", alongside) { user B } on timer("PT1H") { user C } on timer(at: "2026-08-01T09:00:00") { user D } on timer(every: "R/PT10M", alongside) { user E } on condition(amount > 100) { user F } }`,
    [],
  ],
  ...(['message', 'signal'] as const).map((trigger): Case => [
    `a name-less ${trigger} handler asks for the name`,
    `process p { on ${trigger} { user A } }`,
    [noFlowSteps('p'), nameless(trigger)],
  ]),
  [
    'a payload-less timer handler asks how to read the time',
    `process p { on timer { user A } }`,
    [noFlowSteps('p'), TIMER_PAYLOAD_MESSAGE],
  ],
  [
    'a condition-less condition handler asks for the condition',
    `process p { on condition { user A } }`,
    [noFlowSteps('p'), CONDITION_REQUIRED],
  ],
  [
    'bindings on a message handler carry no code to bind',
    `process p { on message("X", code: c) { user A } }`,
    [noFlowSteps('p'), noBindings('message')],
  ],
  [
    'a condition on an error handler belongs to a condition handler',
    `process p { var amount: number start S on error(amount > 100) { user A } }`,
    [CONDITION_ONLY],
  ],
  [
    'a timer key on a signal handler belongs to a timer',
    `process p { on signal(at: "PT1H") { user A } }`,
    [noFlowSteps('p'), nameless('signal'), PARTICLE_ONLY],
  ],
  [
    'a code string on a condition handler is not the condition',
    `process p { on condition("X") { user A } }`,
    [noFlowSteps('p'), CONDITION_NO_CODE],
  ],
  [
    'a condition handler carrying both mistakes reports them left to right',
    `process p { on condition("X", at: "2026-01-01") { user A } }`,
    [noFlowSteps('p'), CONDITION_NO_CODE, PARTICLE_ONLY],
  ],
  [
    "'after' with an expression passes through",
    `process p { start S on timer("\${dueDate}") { user A } }`,
    [],
  ],
  [
    "an interrupting 'every' timer fires at most once",
    `process p { on timer(every: "R/PT10M") { user A } }`,
    [noFlowSteps('p'), warn(REPEATING_INTERRUPTS)],
  ],
]);

// A timer start's expression is read at deployment
// (`BpmnDeployer.adjustStartEventSubscriptions`), so its bad shape is an error;
// every other carrier reads it on entering its scope, so it only warns.
const TIMER_CARRIERS: ReadonlyArray<{
  name: string;
  severity: 'error' | 'warning';
  source: (particle: string, value: string) => string;
}> = [
  {
    name: 'a timer start',
    severity: 'error',
    source: (particle, value) =>
      `process p { start S timer(${timerClause(particle, value)}) user A }`,
  },
  {
    name: 'an awaited timer',
    severity: 'warning',
    source: (particle, value) =>
      `process p { await timer(${timerClause(particle, value)}) }`,
  },
  {
    name: 'a race branch timer',
    severity: 'warning',
    source: (particle, value) =>
      `process p { await { message("M") { user A } timer(${timerClause(particle, value)}) { user B } } }`,
  },
  {
    name: 'an on-handler timer',
    severity: 'warning',
    source: (particle, value) =>
      `process p { start S on timer(${timerClause(particle, value)}${particle === 'every' ? ', alongside' : ''}) { user A } }`,
  },
  {
    name: 'a timeout listener',
    severity: 'warning',
    source: (particle, value) =>
      `process p { user U { on timeout ${particle} "${value}"(class: "com.example.T") } }`,
  },
];

function timerClause(particle: string, value: string): string {
  return particle === 'after' ? `"${value}"` : `${particle}: "${value}"`;
}

const TIMER_PARTICLE_SHAPES: ReadonlyArray<{
  particle: string;
  bad: readonly string[];
  good: readonly string[];
  message: string;
}> = [
  {
    particle: 'after',
    bad: ['Pbogus', 'P1W2D'],
    good: [
      'PT1H',
      'P1W',
      'PT1H/2026-12-31T00:00:00',
      '2026-01-01T00:00:00/PT1H',
      'R3/PT1H',
    ],
    message: AFTER_SHAPE_MESSAGE,
  },
  {
    particle: 'at',
    bad: ['tomorrow', '2026-12-01Z', '2026-12-01T10+1', '2020-123-4'],
    good: [
      '2026-08-01T09:00:00',
      '2026-08-01T09:00:00Z',
      '2026-08-01T09:00+02:00',
      '2026-12',
      '2027-12-01T10:00+01',
      '2026-100',
      '2026-W10-1T10:00Z',
      '2026-12-01T',
      'P1W2D',
      '2020-12-3',
      '2020-1-2T4:5:6Z',
      '20-12-3',
      't10:00z',
    ],
    message: AT_SHAPE_MESSAGE,
  },
  {
    particle: 'every',
    bad: ['bogus', '0 0 12 * * ? 2026', '@reboot'],
    good: [
      'R/PT10M',
      '0 0 12 * * ?',
      '@daily',
      'R3/2026-01-01T00:00:00/PT1H',
      'R/PT1H/2026-12-31T00:00:00',
      'R2/2026-01-01T00:00:00/2026-01-02T00:00:00',
      'R/2019-05-05T4:30:00Z/PT12H',
    ],
    message: EVERY_SHAPE_MESSAGE,
  },
];

describe("Validation - the timer clause's shape", () => {
  test.each(TIMER_PARTICLE_SHAPES)(
    "every '$particle' value is checked against its shape",
    async ({ particle, bad, good, message }) => {
      const awaits = [...bad, ...good]
        .map((value) => `await timer(${timerClause(particle, value)})`)
        .join(' ');
      expect(await diagnosticsOf(`process p { ${awaits} }`)).toEqual(
        bad.map(() => warn(message)),
      );
    },
  );

  test.each(
    TIMER_CARRIERS.flatMap(({ name, severity, source }) =>
      TIMER_PARTICLE_SHAPES.map(
        ({ particle, bad, good, message }) =>
          [
            name,
            particle,
            severity,
            source,
            bad[0]!,
            good[0]!,
            message,
          ] as const,
      ),
    ),
  )(
    "%s checks its '%s' value",
    async (_name, particle, severity, source, bad, good, message) => {
      expect(await diagnosticsOf(source(particle, bad))).toEqual([
        severity === 'error' ? message : warn(message),
      ]);
      expect(await diagnosticsOf(source(particle, good))).toEqual([]);
    },
  );
});

checks('Validation - boundary hosts', [
  [
    'a boundary host is required only where the trigger kind actually needs one',
    `process p {
  error X
  subprocess S { user A on A: compensation { user Undo } }
  subprocess S2 { user A2 on compensation { user Undo2 } }
  user A3 emit signal Sig("S3") on Sig: error(X) { user B }
}`,
    [illegalHost('Sig', 'an emit statement')],
  ],
  ...(
    [
      ['a start event', 'S', 'start S on S: error(X)'],
      ['an end event', 'E', 'start S end E on E: error(X)'],
      ['a throw statement', 'Foo', 'throw error Foo(X) on Foo: escalation'],
      ['an awaited event', 'Wait', 'await message Wait("M") on Wait: error(X)'],
    ] as const
  ).map(([kind, name, body]): Case => [
    `${kind} is no activity to attach to`,
    `process p { error X ${body} { user A } }`,
    [illegalHost(name, kind)],
  ]),
  [
    'every activity kind hosts a boundary event',
    `process p {
  error X
  user U
  service Svc(class: "x.Y")
  service Ext(topic: "t")
  script Scr ${FENCE}js
x = 1
${FENCE}
  subprocess Sub { user X }
  attempt Try { user Y }
  call C(process: "p")
  on U: error(X) { user R1 }
  on Svc: error(X) { user R2 }
  on Ext: error(X) { user R3 }
  on Scr: error(X) { user R4 }
  on Sub: error(X) { user R5 }
  on Try: error(X) { user R6 }
  on C: error(X) { user R7 }
}`,
    [],
  ],
  [
    'an escalation boundary refuses a service task',
    `process p { service Pack(class: "x.Y") on Pack: escalation { user A } }`,
    [escalationHost('Pack', 'a service task')],
  ],
  [
    'an escalation boundary refuses a script task',
    `process p { script Pack ${FENCE}js\nx = 1\n${FENCE} on Pack: escalation { user A } }`,
    [escalationHost('Pack', 'a script task')],
  ],
  [
    'an escalation boundary takes a subprocess, an attempt block, a call, and a user task',
    `process p {
  subprocess Sub { user X }
  attempt Try { user Y }
  call C(process: "p")
  user U
  on Sub: escalation { user A }
  on Try: escalation { user B }
  on C: escalation { user D }
  on U: escalation { user E }
}`,
    [],
  ],
  [
    'a host inside the handler own body could never run first',
    `process p { error X user A on Self: error(X) { user Self } }`,
    [selfAttachedHostMessage('Self')],
  ],
  [
    "a host on a different handler's escape path is legal",
    `process p { error X escalation Y user A on A: error(X) { user Relay } on Relay: escalation(Y) { user B } }`,
    [],
  ],
  [
    'two handlers on one host with one code name the host',
    `process p { error X user Pack on Pack: error(X) { user A } on Pack: error(X) { user B } }`,
    [handlerDuplicate('error', code('X'), 'Pack')],
  ],
  [
    'one trigger and code on two hosts is no duplicate',
    `process p { error X user Pack1 user Pack2 on Pack1: error(X) { user A } on Pack2: error(X) { user B } }`,
    [],
  ],
  [
    'a hosted and a host-less handler of one code is no duplicate',
    `process p { error X user Pack on error(X) { user A } on Pack: error(X) { user B } }`,
    [],
  ],
  ...(['message', 'signal'] as const).map((trigger): Case => [
    `a ${trigger} handler inside a block and one attached to that block subscribe on one scope`,
    `process p { subprocess Sub { user A on ${trigger}("M") { user B } } on Sub: ${trigger}("M") { user C } }`,
    [handlerDuplicate(trigger, eventName('M'), 'Sub')],
  ]),
  [
    'a message handler inside a repeated block subscribes one scope below the boundary on it',
    `process p { var xs: json subprocess Sub for each x in xs { user A on message("M") { user B } } on Sub: message("M") { user C } }`,
    [],
  ],
  [
    'an error handler inside a block and one attached to that block catch on their own kinds',
    `process p { error X subprocess Sub { user A on error(X) { user B } } on Sub: error(X) { user C } }`,
    [],
  ],
  [
    'an escalation catch-all beside a coded catch, both attached to one host, is refused',
    `process p { escalation X subprocess Sub { user A } on Sub: escalation(X) { user B } on Sub: escalation { user C } }`,
    [escalationCatchAllBesideCoded('Sub')],
  ],
  [
    'a catch-all and a coded catch conflict inside one container, but not across it',
    `process p {
  escalation X
  subprocess Sub { user A on escalation { user B } on escalation(X) { user C } }
  subprocess Sub2 { user A2 on escalation { user B2 } } on Sub2: escalation(X) { user C2 }
}`,
    [escalationCatchAllBesideCoded('Sub')],
  ],
  [
    'two escalation catch-alls attached to one host are refused',
    `process p { subprocess Sub { user A } on Sub: escalation { user B } on Sub: escalation { user C } }`,
    [handlerDuplicate('escalation', everyEvent, 'Sub')],
  ],
  [
    'two hosted timers on one host are legal',
    `process p { user Pack on Pack: timer("PT1H") { user A } on Pack: timer("PT2H") { user B } }`,
    [],
  ],
  [
    'a handler nested in a hosted body still lands in the host container',
    `process p { user A on A: message("M") { user B on A: message("M") { user C } } }`,
    [handlerDuplicate('message', eventName('M'), 'A')],
  ],
  [
    'an unresolved host reports only the resolution error',
    `process p { start S on message("M") { user A } on Missing: message("M") { user B } }`,
    [missingHost('Missing')],
  ],
  [
    'two same-trigger handlers on one host conflict, whether hosted or not',
    `process p {
  error X
  user T on foo { user A } on foo { user B }
  user Pack on Pack: error(X, alongside) { user A2 }
}`,
    [
      onTriggerMessage('foo'),
      onTriggerMessage('foo'),
      alongsideMessage('error'),
    ],
  ],
  [
    'a fully host-less program fires no boundary machinery',
    `process p {
  error X escalation Y
  var c: string
  start S
  user A
  end E
  on error(X, code: c) { user R }
  on escalation(Y, alongside) { user Q }
}`,
    [],
  ],
]);

checks('Validation - compensation', [
  [
    'compensation as a trigger word coexists with a variable of the same name',
    `process p {
  error X
  var compensation: number
  if (compensation > 1) { user A3 }
  subprocess S { user A on compensation { user Undo } }
  user A2 on error(X) { emit compensation throw compensation Undo2 }
}`,
    [],
  ],
  [
    'an undo block inherits the placement and setting rules of its container',
    `process p {
  var amount: number
  subprocess S { on compensation("X") { user A } }
  subprocess S2 { start In on compensation(at: "PT1H") { user A2 } }
  subprocess S3 { start In2 on compensation(amount > 100) { user A3 } }
  subprocess S4 { if (true) { on compensation { user A4 } } }
  subprocess S1 { user A5 on compensation { user U1 } }
  subprocess S22 { user B on compensation { user U2 } }
}`,
    [
      blockNoFlowSteps('a subprocess', 'S'),
      COMPENSATION_NO_CODE_MESSAGE,
      PARTICLE_ONLY,
      CONDITION_ONLY,
      HANDLER_PLACEMENT,
    ],
  ],
  [
    'an undo block carries no values, so bindings are dropped',
    `process p { subprocess S { on compensation(code: c) { user A } } }`,
    [blockNoFlowSteps('a subprocess', 'S'), COMPENSATION_BINDINGS_MESSAGE],
  ],
  [
    'the work an undo block reverses has finished, so alongside is dropped',
    `process p { subprocess S { on compensation(alongside) { user A } } }`,
    [blockNoFlowSteps('a subprocess', 'S'), COMPENSATION_ALONGSIDE_MESSAGE],
  ],
  [
    'a process cannot undo itself',
    `process p { on compensation { user A } }`,
    [noFlowSteps('p'), COMPENSATION_PLACEMENT_MESSAGE],
  ],
  [
    'a handler body is no subprocess to undo either',
    `process p { error X on error(X) { on compensation { user A } } }`,
    [noFlowSteps('p'), COMPENSATION_PLACEMENT_MESSAGE],
  ],
  [
    'two undo blocks in a handler body are refused for their placement alone',
    `process p { error X on error(X) { on compensation { user A } on compensation { user B } } }`,
    [
      noFlowSteps('p'),
      COMPENSATION_PLACEMENT_MESSAGE,
      COMPENSATION_PLACEMENT_MESSAGE,
    ],
  ],
  [
    'two undo blocks in one subprocess merge into one',
    `process p { subprocess S { on compensation { user A } on compensation { user B } } }`,
    [twoUndoBlocksMessage('S'), blockNoFlowSteps('a subprocess', 'S')],
  ],
  [
    'two undo blocks in one attempt block merge the same way',
    `process p { attempt A { on compensation { user U1 } on compensation { user U2 } } }`,
    [twoUndoBlocksMessage('A'), blockNoFlowSteps('an attempt block', 'A')],
  ],
  ...(['throw', 'emit', 'await'] as const).map((keyword): Case => [
    `'${keyword} compensate' is a did-you-mean`,
    `process p { ${keyword} compensate }`,
    [COMPENSATE_TYPO_MESSAGE],
  ]),
]);

checks("Validation - a step's undo block and a compensation target", [
  [
    'a step at process level takes an undo step',
    `process p {
  start S
  service BookCar(topic: "car")
  end Done
  on BookCar: compensation { service CancelCar(topic: "cancel-car") }
}`,
    [],
  ],
  [
    'an empty undo block gives its step nothing to undo',
    `process p { user BookCar on BookCar: compensation { } }`,
    [],
  ],
  [
    'an undo step that is a subprocess holds anything a subprocess holds',
    `process p {
  user BookCar
  on BookCar: compensation {
    subprocess Undo { user U1 user U2 on compensation { user U3 } }
  }
}`,
    [],
  ],
  [
    'a repeated step takes an undo step',
    `process p {
  var items: json
  user BookCar for each item in items
  on BookCar: compensation { user CancelCar }
}`,
    [],
  ],
  [
    'a step inside an attempt block takes an undo step',
    `process p { attempt A { user BookCar on BookCar: compensation { user CancelCar } } }`,
    [],
  ],
  [
    'a step inside a subprocess or a handler body takes an undo step',
    `process p {
  error X
  subprocess S { user B1 on B1: compensation { user C1 } }
  user B2
  on error(X) { user B3 on B3: compensation { user C3 } }
}`,
    [],
  ],
  [
    'a compensation target refers to a step, so no variable is read',
    `process p {
  user BookCar
  emit compensation Undo(BookCar)
  throw compensation(\`BookCar\`)
  on BookCar: compensation { user CancelCar }
}`,
    [],
  ],
]);

checks('Validation - an undo block refuses what Operaton refuses', [
  [
    'an undo block holds one step',
    `process p { user A on A: compensation { user U1 user U2 } }`,
    [UNDO_BLOCK_ONE_STEP_MESSAGE],
  ],
  [
    'an undo block holds a step, never a branch',
    `process p { var ok: boolean user A on A: compensation { if (ok) { user U } } }`,
    [UNDO_BLOCK_ONE_STEP_MESSAGE],
  ],
  [
    'a goto cannot enter an undo step',
    `process p { user A goto Refund on A: compensation { user Refund } }`,
    [GOTO_UNDO_STEP_MESSAGE],
  ],
  [
    'an undo step cannot host a handler of any kind',
    `process p {
  error X
  user A
  on A: compensation { user Refund }
  on Refund: error(X) { user F }
  on Refund: compensation { user G }
}`,
    [UNDO_STEP_HOST_MESSAGE, UNDO_STEP_HOST_MESSAGE],
  ],
  [
    'a subprocess with a host-less undo block takes no second one beside it',
    `process p {
  subprocess S { user A on compensation { user U1 } }
  on S: compensation { user U2 }
}`,
    [twoUndoBlocksMessage('S')],
  ],
  [
    'an empty undo block on a subprocess beside its host-less one is a bare boundary Operaton deploys',
    `process p {
  subprocess S { user A on compensation { user U1 } }
  on S: compensation { }
}`,
    [],
  ],
  [
    'two undo blocks on one step collide even when one is empty',
    `process p { user A on A: compensation { } on A: compensation { user U } }`,
    [twoUndoBlocksMessage('A')],
  ],
  [
    'the undo step of a repeated step cannot be a target, that of a plain step can',
    `process p {
  var items: json
  user Book for each item in items
  user Rent
  emit compensation(UndoBook)
  throw compensation(UndoRent)
  on Book: compensation { user UndoBook }
  on Rent: compensation { user UndoRent }
}`,
    [REPEATED_UNDO_TARGET_MESSAGE],
  ],
  [
    'a repeated undo step of a plain step cannot be a target either',
    `process p {
  user Book
  emit compensation(Undo)
  on Book: compensation { service Undo for 2(topic: "t") }
}`,
    [REPEATED_UNDO_TARGET_MESSAGE],
  ],
  [
    'a step takes one undo block, repeated or not',
    `process p {
  var items: json
  user A
  user B for each item in items
  on A: compensation { user U1 } on A: compensation { user U2 }
  on B: compensation { user U3 } on B: compensation { user U4 }
}`,
    [twoUndoBlocksMessage('A'), twoUndoBlocksMessage('B')],
  ],
  [
    'an undo step takes part in the file-wide name check',
    `process p { user A user B on A: compensation { user B } }`,
    [duplicateStepName('B', 'p')],
  ],
  [
    "an undo block on a step cannot run 'alongside' either",
    `process p { user A on A: compensation(alongside) { user U } }`,
    [COMPENSATION_ALONGSIDE_MESSAGE],
  ],
  [
    'a compensation target is a bare step name',
    `process p {
  var order: json
  user BookCar
  emit compensation("BookCar")
  throw compensation(order.id)
}`,
    [COMPENSATION_TARGET_MESSAGE, COMPENSATION_TARGET_MESSAGE],
  ],
  [
    'an undo block takes no target, the throw picks what to undo',
    `process p { user A user BookCar on A: compensation(BookCar) { user U } }`,
    [COMPENSATION_NO_CODE_MESSAGE],
  ],
]);

const NAMED_HANDLER_BOUNDARY_TRIGGERS = [
  'error',
  'escalation',
  'message("M")',
  'signal("S")',
  'timer("PT1H")',
  'condition(x > 1)',
];

const handlerOutsideBody = (name: string) =>
  `'${name}' is inside an 'on error' handler\n` +
  'note: a boundary event attaches to an activity in its own scope';

checks('Validation - named event handlers', [
  [
    'a host-less handler takes a name and a boundary attaches to it, in a process and in a subprocess',
    `process p {
  user A
  subprocess S { user B on error Inner { user C } on Inner: error { user D } }
  on error H { user E }
  on H: error { user F }
}`,
    [],
  ],
  ...NAMED_HANDLER_BOUNDARY_TRIGGERS.map((trigger): Case => [
    `an 'on H: ${trigger.split('(')[0]}' boundary attaches to a named handler`,
    `process p { var x: number user A on error H { user B } on H: ${trigger} { user C } }`,
    [],
  ]),
  [
    'a cancel boundary keeps its attempt-only rule on a handler',
    `process p { user A on error H { user B } on H: cancel { user C } }`,
    [cancelHost('H', 'an event handler')],
  ],
  [
    'a compensation boundary cannot attach to a handler',
    `process p { user A on error H { user B } on H: compensation { user C } }`,
    [compensationOnHandlerMessage('H')],
  ],
  [
    'a goto cannot enter a handler',
    `process p { user A goto H on error H { user B } }`,
    [gotoHandlerMessage('H')],
  ],
  [
    'a handler name shares the id space of steps: unique in the file, an engine id, and not a minted form',
    `process p {
  user Dup
  subprocess S { user X on error Early { user G } }
  user Early
  on error Dup { user B }
  on message Twice("M") { user C }
  on signal Twice("S") { user D }
  on timer EventSubProcess_1("PT1H") { user E }
  on condition \`a b\`(true) { user F }
}`,
    [
      reservedName('EventSubProcess_1'),
      notAnEngineId('a b'),
      duplicateHandlerName('Early', 'p'),
      duplicateHandlerName('Dup', 'p'),
      duplicateHandlerName('Twice', 'p'),
    ],
  ],
  [
    'a handler that attaches to a step takes no name',
    `process p { user Review on Review: error H { user B } }`,
    [NAMED_BOUNDARY_MESSAGE],
  ],
  [
    'a host in another handler body is out of reach',
    `process p { user A on error Outer { user B on error H { user C } } on H: error { user D } }`,
    [handlerOutsideBody('H')],
  ],
  [
    'a known trigger after an unknown word says to attach with a colon',
    `process p { user Pack on Pack error { user B } }`,
    [
      "unknown event kind 'Pack'\nhelp: write 'on Pack: error' to attach to a step",
    ],
  ],
  ...(['message', 'signal'] as const).flatMap((trigger): Case[] => [
    [
      `a ${trigger} boundary on a handler shares the subscription scope of a ${trigger} handler inside it`,
      `process p { user A on error H { user B on ${trigger}("M") { user C } } on H: ${trigger}("M") { user D } }`,
      [handlerDuplicate(trigger, eventName('M'), 'H')],
    ],
    [
      `two ${trigger} boundaries on one handler collide, a same-name handler of the outer scope does not`,
      `process p { user A on error H { user B } on ${trigger}("M") { user X } on H: ${trigger}("M") { user C } on H: ${trigger}("M") { user D } }`,
      [handlerDuplicate(trigger, eventName('M'), 'H')],
    ],
  ]),
]);

checks('Validation - the cancel end and its handler', [
  [
    'a cancel end in an attempt block with its handler beside it is clean',
    `process p {
  var declined: boolean
  start S
  attempt A {
    service Charge(topic: "charge")
    if (declined) { end GaveUp cancel(label: "Give up the booking") }
    service Issue(topic: "issue")
  }
  end Done
  on A: cancel { user Apologize end Cancelled }
}`,
    [],
  ],
  [
    'a cancel end in a handler hosted on a step of the block gives up that block',
    `process p {
  error X
  start S
  attempt A { user U on U: error(X) { user V end GaveUp cancel } }
  end Done
  on A: cancel { user W end Cancelled }
}`,
    [],
  ],
  [
    'a cancel end in a process body has no block to give up',
    `process p { start S end E cancel }`,
    [CANCEL_END_PLACEMENT_MESSAGE],
  ],
  [
    'a cancel end in a plain subprocess body has none either',
    `process p { start S subprocess Sub { user A end E cancel } end Done }`,
    [CANCEL_END_PLACEMENT_MESSAGE],
  ],
  [
    'a cancel end in a subprocess nested in an attempt gives up the subprocess',
    `process p { start S attempt A { subprocess Sub { user T end E cancel } } end Done }`,
    [CANCEL_END_PLACEMENT_MESSAGE],
  ],
  [
    'a cancel end in a handler body inside an attempt is not directly in the block',
    `process p { error X start S attempt A { user B on error(X) { user C end E cancel } } end Done }`,
    [CANCEL_END_PLACEMENT_MESSAGE],
  ],
  [
    'a code string after cancel names cancel, not terminate',
    `process p { start S attempt A { user B end E cancel("X") } end Done on A: cancel { user C end F } }`,
    [END_TRIGGER_NO_CODE_MESSAGES.cancel],
  ],
  [
    'a cancel handler on a plain subprocess names what the host is',
    `process p { start S subprocess Sub { user A } end Done on Sub: cancel { user B end E } }`,
    [cancelHost('Sub', 'a subprocess')],
  ],
  [
    'a host-less cancel handler points at the hosted spelling',
    `process p { start S user A on cancel { user B end E } }`,
    [CANCEL_HOSTLESS_MESSAGE],
  ],
  [
    'a cancel handler cannot run alongside the block it drains',
    `process p { start S attempt A { user B end G cancel } end Done on A: cancel(alongside) { user C end E } }`,
    [CANCEL_ALONGSIDE_MESSAGE],
  ],
  [
    'a cancel handler catches nothing by name',
    `process p { start S attempt A { user B end G cancel } end Done on A: cancel("X") { user C end E } }`,
    [CANCEL_NO_CODE_MESSAGE],
  ],
  [
    'two cancel handlers on one block are the generic duplicate',
    `process p {
  start S
  attempt A { user B end G cancel }
  end Done
  on A: cancel { user C end E1 }
  on A: cancel { user D end E2 }
}`,
    [handlerDuplicate('cancel', everyEvent, 'A')],
  ],
  [
    'an undo block directly inside an attempt block is clean',
    `process p { start S attempt A { user B on compensation { user Undo } } end Done }`,
    [],
  ],
  [
    'a cancel end with no handler stops the run',
    `process p { start S attempt A { user B end G cancel } end Done }`,
    [warn(cancelEndWithoutHandlerMessage('A'))],
  ],
  [
    'a cancel handler on a block that never gives itself up never runs',
    `process p { start S attempt A { user B } end Done on A: cancel { user C end E } }`,
    [warn(cancelHandlerWithoutEndMessage('A'))],
  ],
  [
    "a nested block's cancel end does not pair with the outer handler",
    `process p {
  start S
  attempt A {
    attempt B { user C end G cancel }
    on B: cancel { user D end E }
  }
  end Done
  on A: cancel { user F end H }
}`,
    [warn(cancelHandlerWithoutEndMessage('A'))],
  ],
  ...(['throw', 'emit'] as const).map((keyword): Case => [
    `'${keyword} cancel' points at the end that gives the block up`,
    `process p { start S ${keyword} cancel }`,
    [CANCEL_NOT_RAISED_MESSAGE],
  ]),
  [
    "'await cancel' points at the end and at the handler that catches it",
    `process p { start S await cancel }`,
    [CANCEL_NOT_AWAITED_MESSAGE],
  ],
]);

const signalOnly = (key: string, subject: string) =>
  `setting '${key}' is not valid on ${subject}\n` +
  'note: Operaton reads it only off a thrown signal';

checks('Validation - signal payloads and thrown-message fields', [
  ...(
    [
      [
        'an emitted signal with async, a business key and every mapping form',
        'emit signal("S", async: true, businessKey: "${bk}") { in b = a  in local *  in c  in local d = a }',
      ],
      [
        'a thrown signal with async and a copy of every variable',
        'throw signal("S", async: true) { in * }',
      ],
      [
        'a thrown signal with a bareword business key and a named mapping',
        'throw signal("S", businessKey: bk) { in b = a }',
      ],
      [
        'an emitted message bound to a class with a field',
        'emit message("M", class: "a.B") { field f = "x" }',
      ],
      [
        'a thrown message bound to a delegate with a literal field holding an opener',
        'throw message("M", delegate: "${sender}") { field f = "\\${x}" }',
      ],
    ] as const
  ).map(([title, statement]): Case => [
    `${title} is clean`,
    `process p { var a: string var bk: string start S ${statement} }`,
    [],
  ]),
  ...(
    [
      [
        'a mapping on a user task is refused',
        'user U { in a } end E',
        [MAPPING_PLACEMENT_MESSAGE],
      ],
      [
        'a mapping on an awaited signal is refused',
        'await signal("S") { in a } end E',
        [MAPPING_PLACEMENT_MESSAGE],
      ],
      [
        'a mapping on an emitted message is refused',
        'emit message("M", class: "a.B") { in a } end E',
        [MAPPING_PLACEMENT_MESSAGE],
      ],
      [
        "an 'out' mapping on a thrown signal is refused",
        'emit signal("S") { in a  out b }',
        [SIGNAL_IN_ONLY_MESSAGE],
      ],
      [
        "'async' on an emitted message is refused",
        'emit message("M", async: true, class: "a.B") end E',
        [signalOnly('async', 'an emitted message')],
      ],
      [
        "'businessKey' on a thrown error is refused",
        'throw error(X, businessKey: "k")',
        [signalOnly('businessKey', 'a thrown error')],
      ],
      [
        'a field on an expression-bound thrown message is refused',
        'throw message("M", expression: "${b}") { field f = "x" }',
        [
          fieldBindingMessage(
            'a throw statement',
            ['expression'],
            THROW_FIELD_BINDINGS,
          ),
        ],
      ],
      [
        'a repeated signal mapping target warns as on a call',
        'emit signal("S") { in x  in x  in *  in * }',
        [duplicateMapping('in', 'x'), duplicateAllMapping('in')],
      ],
    ] as const
  ).map(([title, statement, expected]): Case => [
    title,
    `process p { error X start S ${statement} }`,
    [...expected],
  ]),
  [
    'a variable read only in a signal mapping or business key must be declared',
    'process p { start S emit signal("S", businessKey: bk) { in b = a } }',
    [warn(undeclared('bk')), warn(undeclared('a'))],
  ],
  [
    'a variable read only in a signal mapping or business key counts as a read once declared',
    'process p { var a: string var bk: string start S emit signal("S", businessKey: bk) { in b = a } }',
    [],
  ],
]);

checks('Validation - throw and emit', [
  [
    "'emit error' redirects to 'throw error', and an emitted signal carries no code",
    `process p {
  error X
  start S emit signal("Ready", class: "c")
  emit error(X)
  throw banana("X2")
}`,
    [
      noImplementation('class', 'an emitted signal'),
      emitTriggerMessage('error'),
      throwTriggerMessage('banana'),
    ],
  ],
  [
    'an unknown emit kind excludes error, and a codeless thrown error names its shape',
    `process p {
  emit banana("X")
  throw error
}`,
    [emitTriggerMessage('banana'), codeRequired('a thrown', 'error', 'throw')],
  ],
  [
    'an empty code is the same mistake as leaving it out entirely',
    `process p {
  emit signal
  throw escalation("")
}`,
    [
      codeRequired('an emitted', 'signal', 'emit'),
      codeRequired('a thrown', 'escalation', 'throw'),
    ],
  ],
  [
    'a thrown compensation targets a step, never a quoted name',
    `process p { throw compensation("X") }`,
    [COMPENSATION_TARGET_MESSAGE],
  ],
  ...(
    [
      ['throw message Done(class: "a.B")', []],
      ['emit message Notify(expression: "${x}")', []],
      ['throw message Done', [unboundSend('throw message Done')]],
      ['throw message', [unboundSend('throw message')]],
      ['throw message("")', [emptyThrownMessage, unboundSend('throw message')]],
      ['emit message("", class: "a.B")', [emptyThrownMessage]],
      ['throw signal', [codeRequired('a thrown', 'signal', 'throw')]],
      ['emit escalation', [codeRequired('an emitted', 'escalation', 'emit')]],
      ['await message', [awaitNameRequired('message')]],
      ['on message { end E }', [nameRequired('a message handler')]],
    ] satisfies Array<[string, string[]]>
  ).map(([statement, expected]): Case => [
    `'${statement}' ${expected.length === 0 ? 'is clean' : 'draws exactly its own diagnostics'}`,
    `process p { start S ${statement} }`,
    expected,
  ]),
  [
    'a message start without a name draws the same error as before',
    'process p { start S message end E }',
    [nameRequired('a message start')],
  ],
  [
    'a message emitted or thrown without an implementation warns that it sends nothing',
    `process p { start S emit message Notify("N") emit message("M") throw message Done("D") }`,
    [
      unboundSend('emit message Notify'),
      unboundSend('emit message'),
      unboundSend('throw message Done'),
    ],
  ],
  [
    'a thrown signal is clean',
    `process p { start S throw signal("Alert") }`,
    [],
  ],
  ...(
    [
      ['throw', 'class: "com.example.Send"'],
      ['throw', 'expression: "${sender.send(order)}"'],
      ['throw', 'delegate: "${senderBean}"'],
      ['throw', 'topic: "send-ack"'],
      ['emit', 'class: "com.example.Send"'],
      ['emit', 'topic: "send-ack"'],
    ] as const
  ).map(([keyword, binding]): Case => [
    `a message ${keyword} carries a ${binding.split(':')[0]} implementation`,
    `process p { start S ${keyword} message("Ack", ${binding}) }`,
    [],
  ]),
  [
    'only a message really sends, so a thrown error carries no implementation',
    `process p { error X start S throw error(X, class: "c") }`,
    [noImplementation('class', 'a thrown error')],
  ],
  [
    'a binding key beside an engine setting on a thrown error still draws only the binding error',
    `process p { error X start S throw error(X, class: "c", asyncBefore: true) }`,
    [noImplementation('class', 'a thrown error')],
  ],
  [
    'a thrown message with two implementations names both',
    `process p { start S throw message("Ack", class: "a", expression: "\${b}") }`,
    [bindingConflict('a thrown message', 'class, expression', THROW_BINDINGS)],
  ],
  [
    'a goto targeting a named throw resolves',
    `process p { error X var cond: boolean start S if (cond) { goto Failed } throw error Failed(X) }`,
    [],
  ],
]);

checks('Validation - awaited events', [
  [
    "an awaited event's payload and settings are validated per trigger kind",
    `process p {
  var x: number
  error E
  start S2 await nonsense
  await message("M") await timer("PT1H") await signal("S") await condition(x > 1)
  await error(E)
  await compensation
  await message
  await signal
  await timer
  await condition
  await message(at: "PT1H2")
  await message(x > 1)
  await condition("X")
  await condition("X2", at: "2026-01-01")
  await { message("M2", assignee: "u") { user A } signal("S3") { user B } }
  await { message("Dup") { user A2 } signal("Dup") { user B2 } }
}`,
    [
      catchTriggerMessage('nonsense'),
      catchTriggerMessage('error'),
      catchTriggerMessage('compensation'),
      awaitNameRequired('message'),
      awaitNameRequired('signal'),
      TIMER_PAYLOAD_MESSAGE,
      AWAIT_CONDITION_REQUIRED,
      awaitNameRequired('message'),
      AWAIT_PARTICLE_ONLY,
      awaitNameRequired('message'),
      AWAIT_CONDITION_ONLY,
      AWAIT_CONDITION_NO_CODE,
      AWAIT_CONDITION_NO_CODE,
      AWAIT_PARTICLE_ONLY,
      notValidOn('assignee', 'a branch of an await block'),
    ],
  ],
  [
    'an escalation cannot be awaited either',
    `process p { escalation E await escalation(E) }`,
    [catchTriggerMessage('escalation')],
  ],
  ...(['message', 'signal'] as const).map((trigger): Case => [
    `two ${trigger} branches of one race on one name subscribe twice on the gateway`,
    `process p { await { ${trigger}("Dup") { user A } timer("PT1H") { user T } ${trigger}("Dup") { user B } } }`,
    [raceDuplicateMessage(trigger, 'Dup')],
  ]),
  [
    'a race branch a parse error leaves without a trigger draws no phantom trigger error',
    `process p { start S  await { (label: "x") message M } }`,
    [
      "expected a name after '{'",
      "expected '{' after ')'",
      "expected '=' after 'M'\n" +
        "note: inside a block, two plain words start a parameter such as 'input name = value', and every step starts with a keyword such as 'start', 'user', 'service', 'if', 'on', 'throw', or 'emit'",
      "expected a name after '}'",
      notValidOn('label', 'a branch of an await block'),
      warn(emptyNumberedBranch(1, 'await')),
      blockParameter('message'),
    ],
  ],
]);

describe('Validation - a race branch runs the plain await rules', () => {
  test('a branch headed by each trigger an await takes validates clean', async () => {
    expect(
      await diagnosticsOf(`
process p {
  var amount: number
  await {
    message("M") { user A }
    timer("PT1H") { user B }
    signal("S") { user C }
    condition(amount > 100) { user D }
  }
}
`),
    ).toEqual([]);
  });

  test.each(['error(E)', 'message', 'timer', 'condition("X")', 'condition'])(
    'a branch headed `%s` gets the diagnostics a plain await gives',
    async (head) => {
      const inRace = await diagnosticsOf(`
process p {
  error E
  var amount: number
  await {
    ${head} { user A }
    signal("S") { user B }
  }
}
`);
      const alone = await diagnosticsOf(`
process p {
  error E
  var amount: number
  await ${head}
}
`);
      expect(alone).not.toHaveLength(0);
      expect(inRace).toEqual(alone);
    },
  );
});

checks('Validation - link events', [
  [
    'a link pair in one container is clean, and the catch opens a new chain after the throw',
    `process p { start S step Try emit link ToRetry("Retry") await link AtRetry("Retry") step Fix goto Try }`,
    [],
  ],
  [
    'reachability across a link follows the emit and catch on either end',
    `process p {
  step A emit link T("L") step Dead await link C("L")
  step A2 await link C2("L2") step B emit link T2("L2")
}`,
    [UNREACHABLE, LINK_CATCH_FLOW_MESSAGE],
  ],
  [
    'a link needs a name and cannot head a race branch',
    `process p {
  await { link("L") { user A } message("M") { user B } }
  step A2 end E await link C
  step A3 emit link
}`,
    [
      LINK_IN_RACE_MESSAGE,
      awaitNameRequired('link'),
      codeRequired('an emitted', 'link', 'emit'),
    ],
  ],
  [
    'an emit link refuses engine settings and listeners without duplicating the never-runs error',
    `process p {
  step A emit link T(Retry) await link C(Retry)
  step A3 emit link T3("L2", topic: "shipping") await link C3("L2")
  step A2 emit link T2("L", asyncBefore: true, jobPriority: 5) { on end(class: "x.L") } await link C2("L")
}`,
    [
      barewordName('link', 'Retry'),
      barewordName('link', 'Retry'),
      noImplementation('topic', 'an emitted link'),
      linkThrowNeverRunsMessage("setting 'asyncBefore'"),
      linkThrowNeverRunsMessage("setting 'jobPriority'"),
      linkThrowNeverRunsMessage("the 'on end' listener"),
    ],
  ],
  [
    'an emit link with no catch is refused',
    `process p { step A emit link T("L") }`,
    [linkNoCatch('L')],
  ],
  [
    "a link catch reaches only its own container, and 'throw link' redirects to 'emit link'",
    `process p {
  subprocess S { step A emit link T("L") } end E await link C("L") step B
  step A2 throw link("L2")
}`,
    [linkOtherContainer('L'), throwTriggerMessage('link')],
  ],
  [
    'an emit link cannot enter a parallel branch from outside it',
    `process p { parallel { { user P if (c) { emit link T("L") } } { end X await link C("L") user B } } }`,
    [warn(undeclared('c')), linkIntoBranch('L', 'parallel')],
  ],
  [
    "a link name's catches are unique across subprocesses, and goto cannot target one",
    `process p {
  step A emit link T("L") await link C1("L") subprocess S { step B emit link T2("L") await link C2("L") step D }
  step A2 if (c) { goto C } emit link T3("L2") await link C("L2") step B2
}`,
    [warn(undeclared('c')), linkNameTaken('L'), gotoToLink('C')],
  ],
  [
    'a link catch nothing emits is a warning, not an error',
    `process p { step A end E await link C("L") step B }`,
    [warn(linkUnused('L'))],
  ],
]);

checks('Validation - start triggers', [
  [
    "a start event's trigger decides which payload it requires or ignores",
    `process p {
  error X
  var amount: number
  start A message("OrderReceived") start B signal("Ready") start C timer(every: "R/PT10M", label: "Scheduled") user T end E
  start S message
  start S2 signal
  start S3 message(at: "PT1H")
  start S4 error(X)
  start S5 compensation
  start S6 condition(amount > 100) user A2
}`,
    [
      startNameRequired('message'),
      startNameRequired('signal'),
      startNameRequired('message'),
      START_PARTICLE_ONLY,
      startTriggerMessage('error'),
      startTriggerMessage('compensation'),
    ],
  ],
  [
    "a start event's missing payload, wrong setting, or bad spelling is named precisely",
    `process p {
  escalation X
  var amount: number
  start S timer
  start S2 escalation(X)
  start S3 condition
  start S4 condition("X2")
  start S5 condition("X3", at: "2026-01-01")
  start S6 message(amount > 100)
  start S7 conditional
  start S8 nonsense("X4")
  start S9 message("Order\${x}")
  start S10 message("#{orderType}")
}`,
    [
      TIMER_PAYLOAD_MESSAGE,
      startTriggerMessage('escalation'),
      START_CONDITION_REQUIRED,
      START_CONDITION_NO_CODE,
      START_CONDITION_NO_CODE,
      START_PARTICLE_ONLY,
      startNameRequired('message'),
      START_CONDITION_ONLY,
      CONDITIONAL_TYPO_MESSAGE,
      startTriggerMessage('nonsense'),
      startMessageExpressionMessage('Order${x}'),
      startMessageExpressionMessage('#{orderType}'),
    ],
  ],
  [
    'a message or signal name accepts either expression spelling, consistently',
    `process p {
  start S message("Order#{x}")
  start P start S2 signal("Order2\${x}") start T signal("#{orderType}") await message("Order2\${x}") await message("#{orderType}") user A on message("Order2\${x}") { user B }
}`,
    [startMessageExpressionMessage('Order#{x}')],
  ],
  [
    'only the process own start carries a trigger, not a subprocess start',
    `process p { start S subprocess Sub { start In message("M") user A } end E }`,
    [startTriggerInBlock('a subprocess')],
  ],
  [
    'an attempt block start is named for its head',
    `process p { start S attempt A { start In message("M") user B } end E }`,
    [startTriggerInBlock('an attempt block')],
  ],
  [
    "a handler body's start catches what the handler catches",
    `process p { error X start S on error(X) { start In message("M") user A end Out } }`,
    [START_TRIGGER_IN_HANDLER_MESSAGE],
  ],
  [
    'a triggered start nested in a plain branch draws no block-specific message, just the ordinary positional one',
    `process p { start S if (true) { start In message("M") } end E }`,
    [startNotFirst('In')],
  ],
]);

checks('Validation - end triggers', [
  [
    'a terminate end is clean in a process body, a subprocess body, and a handler body, with or without a label',
    `process p { error X start S subprocess Sub { user A end E terminate } user B end G terminate(label: "All stop") on error(X) { user C end F terminate } }`,
    [],
  ],
  [
    'terminate names nothing',
    `process p { start S end E terminate("X") }`,
    [END_TRIGGER_NO_CODE_MESSAGES.terminate],
  ],
  ...(
    [
      ['error', 'error Ack', 'Ack'],
      ['escalation', 'escalation Ack', 'Ack'],
      ['message', '', '"Ack"'],
      ['signal', '', '"Ack"'],
      ['compensation', '', '"Ack"'],
    ] as const
  ).map(([trigger, decl, payload]): Case => [
    `${trigger} is raised with throw, not on an end`,
    `process p { ${decl} start S end E ${trigger}(${payload}) }`,
    [endTriggerMessage(trigger)],
  ]),
  [
    'a timer end names the places a timer belongs',
    `process p { start S end E timer("PT1H") }`,
    [END_TIMER_MESSAGE],
  ],
  [
    'a condition end names the places a condition belongs',
    `process p { start S end E condition }`,
    [END_CONDITION_MESSAGE],
  ],
  [
    'the near-miss spelling gets the same answer',
    `process p { start S end E conditional }`,
    [END_CONDITION_MESSAGE],
  ],
  [
    'an unknown end kind names both end words and the throw alternative',
    `process p { start S end E nonsense }`,
    [endTriggerMessage('nonsense')],
  ],
  [
    'the three timer placements the advice names validate',
    `process p {
  start S
  await timer("PT1H")
  user R
  on timer("PT1H") { user B end H }
  on R: timer("PT1H") { user C end I }
}`,
    [],
  ],
  [
    'the three condition placements the advice names validate',
    `process p {
  var amount: number
  start S
  await condition(amount > 100)
  user R
  on condition(amount > 100) { user B end H }
  on R: condition(amount > 100) { user C end I }
}`,
    [],
  ],
  [
    'a variable named terminate coexists with a terminating end',
    `process p { var terminate: string start S if (terminate == "x") { user A } end Done terminate }`,
    [],
  ],
]);

checks('Validation - a message or signal name is text, not a reference', [
  [
    'a message start names its subscription',
    `process p { start S message(OrderReceived) user U }`,
    [barewordName('message', 'OrderReceived')],
  ],
  [
    'a signal start and an awaited message both refuse a bareword name',
    `process p {
  start S signal(Ready) user U
  await message(OrderReceived)
}`,
    [barewordName('signal', 'Ready'), barewordName('message', 'OrderReceived')],
  ],
  [
    'a message handler names its subscription',
    `process p { start S on message(OrderReceived) { user A } }`,
    [barewordName('message', 'OrderReceived')],
  ],
  [
    'a thrown message names its subscription',
    `process p { start S throw message(OrderReceived, topic: "t") }`,
    [barewordName('message', 'OrderReceived')],
  ],
  [
    'an emitted signal and a race branch head both refuse a bareword name',
    `process p {
  start S emit signal(Ready) user U
  await { message(OrderReceived) { user A } timer("PT1H") { user B } }
}`,
    [barewordName('signal', 'Ready'), barewordName('message', 'OrderReceived')],
  ],
  [
    'an error code is a declared name and stays one',
    `process p { error E start S throw error(E) }`,
    [],
  ],
]);

/** Each source writes the offending paren item second, so a diagnostic on the whole list would miss it. */
describe('Validation - paren items, reported in place', () => {
  test.each([
    [
      "a flag carries the error about the flag, not the handler's code",
      `process p { error E start S on error(E, alongside) { end F } }`,
      'alongside',
      alongsideMessage('error'),
    ],
    [
      'a terminate end carries it on the payload it must not name',
      `process p { start S end T terminate(asyncBefore: true, "X") }`,
      '"X"',
      END_TRIGGER_NO_CODE_MESSAGES.terminate,
    ],
    [
      'a message start carries it on the name holding the expression',
      `process p { start S message(asyncBefore: true, "\${x}") }`,
      '"${x}"',
      startMessageExpressionMessage('${x}'),
    ],
    [
      'an awaited condition carries it on the code string',
      `process p { await condition(asyncBefore: true, "X") }`,
      '"X"',
      AWAIT_CONDITION_NO_CODE,
    ],
    [
      'a condition handler carries it on the code string',
      `process p { start S on condition(asyncBefore: true, "X") { end F } }`,
      '"X"',
      CONDITION_NO_CODE,
    ],
    [
      'a compensation handler carries it on the payload it must not name',
      `process p { subprocess S { user U on compensation(asyncBefore: true, "X") { user C } } }`,
      '"X"',
      COMPENSATION_NO_CODE_MESSAGE,
    ],
    [
      'a cancel handler carries it on the payload it must not name',
      `process p { attempt A { user U end G cancel } on A: cancel(asyncBefore: true, "X") { end F } }`,
      '"X"',
      CANCEL_NO_CODE_MESSAGE,
    ],
    [
      'an error handler carries it on the empty code',
      `process p { start S on error(asyncBefore: true, "") { end F } }`,
      '""',
      EMPTY_CODE_MESSAGE,
    ],
    [
      'a thrown error carries it on the empty code',
      `process p { start S throw error(asyncBefore: true, "") }`,
      '""',
      codeRequired('a thrown', 'error', 'throw'),
    ],
    [
      'a thrown compensation carries it on the quoted target',
      `process p { start S throw compensation(asyncBefore: true, "X") }`,
      '"X"',
      COMPENSATION_TARGET_MESSAGE,
    ],
  ])('%s', async (_title, source, item, message) => {
    expect(await placedDiagnosticsOf(source)).toEqual([
      [rangeOf(source, item), message],
    ]);
  });
});

checks('Validation - code declarations', [
  [
    'a code declaration is unique per name and per code, across every declaring kind',
    `process p {
  error OUT_OF_STOCK(code: "order.failed", message: "Out of stock")
  escalation MANUAL_REVIEW
  error A
  escalation A
  error B(code: "A")
  error X
  escalation Y(code: "X")
  escalation E(message: "m", wibble: "x")
  error Pack
  start S emit escalation("review.manual")
  user A
  user U
  user U2
  user U3
  user A2
  user Pack
}`,
    [
      quotedCodeMessage('escalation', 'review.manual'),
      alreadyDeclared('escalation', 'A'),
      duplicateDeclaredCode('error', 'A', 'A'),
      notValidOn('wibble', 'an escalation declaration'),
      ESCALATION_NO_MESSAGE_MESSAGE,
    ],
  ],
  [
    'an unknown declaration kind, a shared code, and a repeated key are each named',
    `process p {
  error A(code: "PA")
  error A(code: "PB")
  error C(code: "PB")
  error E(code: "a", code: "b")
  usr Review user A
  user U
  user U2
}`,
    [
      alreadyDeclared('error', 'A'),
      duplicateDeclaredCode('error', 'PB', 'A'),
      duplicateSetting('code'),
      unknownDeclarationKindMessage('usr'),
    ],
  ],
  [
    'a mistyped step keyword is named rather than blamed on the brace after it',
    `process p { usr Review { } }`,
    [
      "expected '}' after 'Review'",
      "unexpected '}' outside any process",
      noFlowSteps('p'),
      unknownDeclarationKindMessage('usr'),
    ],
  ],
  [
    'a repeated name reports the name alone, since it repeats the code it stands for',
    `process p { error A error A user U }`,
    [alreadyDeclared('error', 'A')],
  ],
  [
    'two empty codes never collide, but an unquoted code is a missing pair of quotes',
    `process p {
  error A(code: "")
  error B(code: "")
  error E(code: FOO)
  user U
  user A2
}`,
    [
      declarationEmpty('error', 'code'),
      declarationEmpty('error', 'code'),
      declarationNotAString('error', 'code'),
    ],
  ],
  [
    'an empty code and an empty message name nothing',
    `process p { error E(code: "", message: "") user U }`,
    [declarationEmpty('error', 'code'), declarationEmpty('error', 'message')],
  ],
  [
    'a declaration writes its message by key rather than as a bare value',
    `process p { error E("Out of stock") user A }`,
    [DECLARATION_SETTINGS_ONLY_MESSAGE],
  ],
  [
    'a bare word in a declaration is refused, and is no undeclared variable',
    `process p { error E(SOMETHING) user A }`,
    [DECLARATION_SETTINGS_ONLY_MESSAGE],
  ],
  [
    'a thrown code is a declared name, not quoted text',
    `process p { start S throw error("PAYMENT_DECLINED") }`,
    [quotedCodeMessage('error', 'PAYMENT_DECLINED')],
  ],
  [
    'a caught code is a declared name too',
    `process p { start S user T on error("X") { user U } }`,
    [quotedCodeMessage('error', 'X')],
  ],
  [
    'a message name stays quoted text, since it declares nothing',
    `process p { start S await message("OrderReceived") end E }`,
    [],
  ],
]);

const TASK_KINDS: Array<
  [kind: string, description: string, statement: string]
> = [
  ['step', 'a step', 'step X'],
  ['send', 'a send task', 'send X(class: "com.example.Send")'],
  ['receive', 'a receive task', 'receive X'],
  ['decide', 'a decision step', 'decide X(decision: "riskRating")'],
];

describe('Validation - the task kinds', () => {
  test.each(TASK_KINDS)(
    'a %s is clean in every body, takes a goto and a timer boundary, but no escalation boundary and no repeated name',
    async (_kind, description, statement) => {
      const programs = [
        `process p { user A goto X ${statement} on X: timer("PT1H") { user B } on X: escalation { user C } }`,
        `process p { subprocess S { ${statement} } }`,
        `process p { start S on error { ${statement} } }`,
        `process p { user X ${statement} }`,
      ];
      expect(await Promise.all(programs.map(diagnosticsOf))).toEqual([
        [escalationHost('X', description)],
        [],
        [],
        [duplicateStepName('X', 'p')],
      ]);
    },
  );
});

describe('Validation - every element with settings and a member block', () => {
  // A flag word lexes as a flag inside any parens, so a stray one reaches the
  // validator. A form or mapping in a `call` block is a parse error, and an
  // external host takes property and mapping lines only under `topic` (below).
  test.each(BLOCK_HOSTS)(
    'the settings and members of %s draw exactly the misfit diagnostics',
    async (kind, description, members, settings) => {
      const labelled = LABEL_HOSTS.has(kind);
      expect(
        await diagnosticsOf(
          settings(
            `${ENGINE_SETTINGS}, wibble: 1, sequentially, label: "L", documentation: "L"`,
          ),
        ),
      ).toEqual([
        notValidOn('wibble', description),
        ...(labelled
          ? []
          : [
              notValidOn('label', description),
              notValidOn('documentation', description),
            ]),
        flagNotValidOn('sequentially', description),
      ]);

      const task = TASK_KINDS.some(([taskKind]) => taskKind === kind);
      const external = EXTERNAL_HOSTS.has(kind);
      const block = [
        'on start(class: "com.example.L")',
        task ? 'on create(class: "com.example.L")' : '',
        kind === 'call' ? '' : 'form { a: number }',
        'input a = 1 output b = "two"',
        external ? '' : 'property k = "v"',
        external || kind === 'call' ? '' : 'error E when "${x}"',
      ].join(' ');
      expect(
        await diagnosticsOf(
          members(block).replace('process p {', 'process p { error E '),
        ),
      ).toEqual([
        ...(kind === 'call' || FORM_HOSTS.has(kind)
          ? []
          : [noFormBlock(description)]),
        ...(!PARAMETER_HOSTS.has(kind)
          ? [noParameters(description), noParameters(description)]
          : INPUT_ONLY_PARAMETER_HOSTS.has(kind)
            ? [outputParameterRefusedMessage(description)]
            : []),
        ...(external ? [] : [noPropertyHostMessage(description)]),
        ...(external || kind === 'call'
          ? []
          : [noMappingHostMessage(description)]),
        ...(task ? [taskListenerOnly('create', description)] : []),
      ]);
    },
  );

  test('a topic-bound service, send or decision task takes a property line and an error mapping', async () => {
    const members = '{ property k = "v" error E when "${x}" }';
    expect(
      await diagnosticsOf(
        `process p { error E service V(topic: "t") ${members} send N(topic: "t") ${members} decide D(topic: "t") ${members} }`,
      ),
    ).toEqual([]);
  });
});

checks('Validation - input and output parameters', [
  [
    'input and output parameters validate their direction, name, and value the same way',
    `process p {
  var count: string
  user U { inp a = 1 }
  user U2 { input a = 1 input a = 2 }
  user U3 { input a = 1 output a = 2 }
  service V(topic: "t") { input items = [1, 2] input rows = { k: "v" } input computed = ${FENCE}groovy\n1 + 1\n${FENCE} }
  user U4 { input xs = [${FENCE}cobol\n1\n${FENCE}] }
  user U5 { input m = { "": "empty" } }
  user U6 { input m = { rows: [{ cells: { "": 1 } }] } }
  user U7 { input a = "" input b = "  " }
  user U8 { input a = ["x", ""] input b = { k: "" } }
  user U9 { input count = 1 } step T for 3 until (count >= 2)
  user U10 { input m = { "say \\"hi\\"": 1, "{ braces }": 2, "two
lines": 3, "Grüße 日本": 4 } }
}`,
    [
      stringAgainstNumber('count', '>='),
      unknownDirectionMessage('inp', ['input', 'output']),
      duplicateParameter('input', 'a'),
      unsupportedScriptTag(`input 'xs'`, 'cobol'),
      EMPTY_MAP_KEY,
      EMPTY_MAP_KEY,
      warn(EMPTY_STRING_VALUE_MESSAGE),
      warn(EMPTY_STRING_VALUE_MESSAGE),
      warn(EMPTY_STRING_VALUE_MESSAGE),
      warn(EMPTY_STRING_VALUE_MESSAGE),
    ],
  ],
  ...scriptTagCases(
    (tag) => `process p { user U { input x = ${FENCE}${tag}\n1\n${FENCE} } }`,
    `input 'x'`,
  ),
  [
    'a parameter name is in scope for the collection it feeds',
    `process p { start S subprocess B { input lines = ["a", "b"] } { user U for each line in lines } end E }`,
    [],
  ],
  [
    'an output parameter name is in scope for a later step',
    `process p { start S user U { output total = 1 } step T { input seen = total } end E }`,
    [],
  ],
]);

checks('Validation - injected fields', [
  [
    "a field value's binding rules apply the same way across tasks and listeners",
    `process p {
  var salutation: string
  start S { field greeting = "hello" }
  service V(class: "com.acme.D") { field greeting = "hello" } send N(delegate: "\${sender}") { field subject = "\${topic}" } decide D(class: "com.acme.R") { input amount = 1 field greeting = "hello" output risk = 2 }
  service V2(expression: "\${bean.run(execution)}") { field greeting = "hello" }
  service V3(topic: "t") { field greeting = "hello" }
  decide D2(decision: "riskRating") { field greeting = "hello" }
  service V4(class: "com.acme.D3") { field greeting = 3 fld x = 1 }
  user U { field greeting = "hello" }
  service V5(class: "com.acme.D4") { field retries = 3 field greeting = salutation field greetings = ["a", "b"] field text = { text: "hi" } field body = ${FENCE}groovy\n"hi"\n${FENCE} }
  service V6(class: "com.acme.D5") { field greeting = "hi" field greeting = "ho" }
  service V7(class: "com.acme.D6") { input greeting = 1 field greeting = "hi" }
  service V8(class: "com.acme.D7") { fld greeting = "hi" }
  user U2 { on start(class: "com.acme.L") { field greeting = "hello" } on complete(delegate: "\${listenerBean}") { field greeting = "hello" } }
  user U3 { on start(expression: "\${bean.run(task)}") { field greeting = "hello" } }
  user U4 { on start ${FENCE}groovy\nlog(task)\n${FENCE} { field greeting = "hello" } }
  user U5 { on start(class: "com.acme.L2") ${FENCE}groovy\nlog(task)\n${FENCE} { field greeting = "hello" } }
  user U6 { on start(class: "com.acme.L3") { input x = 1 } }
}`,
    [
      noFieldHostMessage('a start event'),
      fieldBinding('a service task', 'expression'),
      fieldBinding('a service task', 'topic'),
      fieldBinding('a decision step', 'decision'),
      fieldValueMessage('greeting'),
      unknownDirectionMessage('fld', ['input', 'output', 'field', 'property']),
      noFieldHostMessage('a user task'),
      fieldValueMessage('retries'),
      fieldValueMessage('greeting'),
      fieldValueMessage('greetings'),
      fieldValueMessage('text'),
      fieldValueMessage('body'),
      duplicateParameter('field', 'greeting'),
      unknownDirectionMessage('fld', ['input', 'output', 'field', 'property']),
      fieldBindingMessage(
        `the 'on start' listener`,
        ['expression'],
        LISTENER_FIELD_BINDINGS,
      ),
      scriptListenerFieldMessage(`the 'on start' listener`),
      scriptListenerBindingConflict(`the 'on start' listener`),
      scriptListenerFieldMessage(`the 'on start' listener`),
      unknownDirectionMessage('input', ['field']),
    ],
  ],
  [
    'a service task binding nothing at all has no binding to name in the refusal',
    `process p { service V { field greeting = "hello" } }`,
    [
      fieldBinding('a service task'),
      bindingRequired(`service task 'V'`, SERVICE_BINDINGS),
    ],
  ],
]);

/** `BpmnParse.parseExternalServiceTask` reads these extras and nothing else does. */
checks('Validation - external task extras', [
  [
    'external task priority, properties, and mappings each name the binding they belong to',
    `process p {
  error E
  escalation S
  start S emit message M("X", topic: "t", taskPriority: 5)
  service V(class: "c.D", taskPriority: 5)
  decide D2(decision: "k", taskPriority: 5)
  service V2(class: "c.D3") { property k = "v" }
  service V3(topic: "t") { property k = ["a"] }
  service V4(topic: "t") { property k = "1" property k = "2" }
  service V5(topic: "t") { property k = "v" } if (k) { step A }
  service V6(class: "c.D4") { error E when "\${x}" }
  service V7(topic: "t") { escalation S when "\${x}" }
  service V8(topic: "t") { error E wenn "\${x}" }
  service V9(topic: "t") { error NOPE when "\${x}" }
  service V10(topic: "t") { error E when externalTask.errorMessage == "x" }
  if (externalTask.retries == 0) { step A2 }
}`,
    [
      codeNotDeclared('error', 'NOPE'),
      warn(undeclared('k')),
      warn(undeclared('externalTask')),
      notValidOn('taskPriority', 'an emit statement'),
      topicBindingMessage('a service task', "'taskPriority'", ['class']),
      topicBindingMessage('a decision step', "'taskPriority'", ['decision']),
      topicBindingMessage('a service task', 'a property line', ['class']),
      propertyValueMessage('k'),
      duplicateParameter('property', 'k'),
      topicBindingMessage('a service task', 'an error mapping', ['class']),
      MAPPING_HEAD_MESSAGE,
      MAPPING_WHEN_MESSAGE,
    ],
  ],
]);

checks('Validation - connector bindings', [
  ...(
    [
      [
        'a connector-bound service step with request and response lines',
        `service S(connector: "http-connector") { input base = "http://x" request url = "\${base}/v" request method = "GET" request headers = { Accept: "application/json" } response status = statusCode response body = "\${response}" output ok = "\${status == 200}" }`,
      ],
      [
        'a connector-bound send step',
        'send N(connector: "mail-send") { request to = "a@b.c" response sent = "${response}" }',
      ],
      [
        'a connector-bound decision step',
        'decide D(connector: "http-connector") { request url = "http://x" response risk = response }',
      ],
      [
        'a repeated connector step with a response line',
        'service S for 3 (connector: "http-connector") { response status = statusCode }',
      ],
      [
        'a request name in backticks',
        'service S(connector: "http-connector") { request `in` = "x" request `Content-Type` = "text/plain" }',
      ],
    ] as Array<[title: string, steps: string]>
  ).map(([title, steps]): Case => [
    `${title} validates clean`,
    `process p { ${steps} }`,
    [],
  ]),
  ...(
    [
      [
        'a request line on a user task is refused for its host',
        'user U { request url = "x" }',
        [connectorHostMessage('a user task', 'request')],
      ],
      [
        'a response line on a script task is refused for its host',
        `script T { response r = "x" } ${FENCE}js\nx = 1\n${FENCE}`,
        [connectorHostMessage('a script task', 'response')],
      ],
      [
        'a request line beside a class binding names that binding',
        'service S(class: "com.acme.D") { request url = "x" }',
        [connectorBindingMessage('a service task', 'request', ['class'])],
      ],
      [
        'a response line on an unbound step has no binding to name',
        'send N { response r = "x" }',
        [
          connectorBindingMessage('a send task', 'response', []),
          bindingRequired(`send task 'N'`, SERVICE_BINDINGS),
        ],
      ],
      [
        'an empty connector id is refused',
        'service S(connector: "")',
        [EMPTY_CONNECTOR_ID_MESSAGE],
      ],
      [
        'a blank connector id is refused',
        'service S(connector: "  ")',
        [EMPTY_CONNECTOR_ID_MESSAGE],
      ],
      [
        'a template connector id is looked up as written',
        'service S(connector: "${name}")',
        [warn(CONNECTOR_ID_TEMPLATE_MESSAGE)],
      ],
      [
        'text around a template in a connector id is looked up as written',
        'service S(connector: "http-${name}")',
        [warn(CONNECTOR_ID_TEMPLATE_MESSAGE)],
      ],
      [
        'a connector on an emit is a key there and binds the message',
        'start S emit message M("X", connector: "x")',
        [],
      ],
      [
        'a connector on a listener is not a key there',
        'service S(class: "c.D") { on start(class: "c.L", connector: "x") }',
        [notValidOn('connector', 'a listener')],
      ],
      [
        'a class beside a connector is two bindings and nothing else',
        'service S(class: "c.D", connector: "x") { request url = "x" }',
        [
          bindingConflict(
            `service task 'S'`,
            'class, connector',
            SERVICE_BINDINGS,
          ),
        ],
      ],
      [
        'a field beside a connector names the connector',
        'service S(connector: "x") { field f = "v" }',
        [fieldBinding('a service task', 'connector')],
      ],
      [
        'a property beside a connector names the connector',
        'service S(connector: "x") { property k = "v" }',
        [
          topicBindingMessage('a service task', 'a property line', [
            'connector',
          ]),
        ],
      ],
      [
        'a task priority beside a connector names the connector',
        'service S(connector: "x", taskPriority: 5)',
        [
          topicBindingMessage('a service task', "'taskPriority'", [
            'connector',
          ]),
        ],
      ],
      [
        'a result variable beside a connector is never written',
        'service S(connector: "x", resultVariable: "r")',
        [warn(resultVariableUnreadMessage('connector'))],
      ],
      [
        "a connector line's value is shape-checked like an input",
        'service S(connector: "x") { request q = { "": 1 } response r = "  " }',
        [EMPTY_MAP_KEY, warn(EMPTY_STRING_VALUE_MESSAGE)],
      ],
      [
        'a request name written twice is a duplicate',
        'service S(connector: "x") { request url = "a" request url = "b" }',
        [duplicateParameter('request', 'url')],
      ],
      [
        'an unknown direction on a step without a connector suggests no connector line',
        'service S(class: "c.D") { reqest url = "x" }',
        [
          unknownDirectionMessage('reqest', [
            'input',
            'output',
            'field',
            'property',
          ]),
        ],
      ],
      [
        'an unknown direction on a connector step suggests the connector lines',
        'service S(connector: "x") { reqest url = "x" }',
        [
          unknownDirectionMessage('reqest', [
            'input',
            'output',
            'field',
            'property',
            'request',
            'response',
          ]),
        ],
      ],
    ] as Array<[title: string, steps: string, expected: string[]]>
  ).map(([title, steps, expected]): Case => [
    title,
    `process p { ${steps} }`,
    expected,
  ]),
]);

checks(
  'Validation - a priority is an integer or an expression',
  (
    [
      ['taskPriority', '1.5', [priorityShapeMessage('taskPriority')]],
      ['taskPriority', '"high"', [priorityShapeMessage('taskPriority')]],
      ['jobPriority', '2.5', [priorityShapeMessage('jobPriority')]],
      ['jobPriority', 'true', [priorityShapeMessage('jobPriority')]],
      ['taskPriority', '42', []],
      ['taskPriority', '-5', []],
      ['taskPriority', '"42"', []],
      ['taskPriority', '"${p}"', []],
      ['jobPriority', '"7"', []],
      ['taskPriority', 'prio', [warn(undeclared('prio'))]],
      ['taskPriority', '2147483647', []],
      ['taskPriority', '-2147483648', []],
      ['taskPriority', '"+2147483647"', []],
      ['jobPriority', '"-2147483648"', []],
      ['taskPriority', '2147483648', [priorityShapeMessage('taskPriority')]],
      ['taskPriority', '-2147483649', [priorityShapeMessage('taskPriority')]],
      ['jobPriority', '"2147483648"', [priorityShapeMessage('jobPriority')]],
      ['jobPriority', '"+-1"', [priorityShapeMessage('jobPriority')]],
    ] as Array<[key: string, value: string, expected: string[]]>
  ).map(([key, value, expected]) => [
    `${key}: ${value}`,
    key === 'jobPriority'
      ? `process p { user U(asyncBefore: true, ${key}: ${value}) }`
      : `process p { service V(topic: "t", ${key}: ${value}) }`,
    expected,
  ]),
);

checks('Validation - form references', [
  [
    'a form reference and a form key each validate their own binding and version rules',
    `process p {
  user T(formRef: "review-form", binding: latest) user U(formRef: "review-form", version: 2) user V(formRef: reviewForm, binding: latest) user W(formKey: "review-form")
  user T2(formKey: "k", formRef: "review-form", binding: latest)
  user T3(formRef: "review-form")
  user T4(binding: latest)
  user T5(version: 2)
  user T6(formRef: "review-form", binding: latest, version: 2)
  user T7(formRef: "review-form", binding: version)
  user T8(formRef: "review-form", binding: newest)
}`,
    [
      formKeyAndRefMessage('a user task'),
      FORM_REF_BINDING_MESSAGE,
      FORM_REF_MISSING_MESSAGE,
      FORM_REF_MISSING_MESSAGE,
      bindingVersionClash('a user task'),
      BINDING_IS_VERSION,
      BINDING_VALUE,
    ],
  ],
  ...(
    [
      [
        'a form key on the process start is clean',
        'formKey: "embedded:app:forms/start.html"',
        [],
      ],
      [
        'a form reference with a binding on the process start is clean',
        'formRef: "start-form", binding: deployment',
        [],
      ],
      [
        'a start naming its form both ways is refused',
        'formKey: "k", formRef: "start-form", binding: latest',
        [formKeyAndRefMessage('a start event')],
      ],
      [
        'a start form reference without a binding is refused',
        'formRef: "start-form"',
        [FORM_REF_BINDING_MESSAGE],
      ],
      [
        "a binding on a start without 'formRef' is refused",
        'binding: latest',
        [FORM_REF_MISSING_MESSAGE],
      ],
      [
        'a start form reference pinned by binding and version is refused',
        'formRef: "start-form", binding: latest, version: 2',
        [bindingVersionClash('a start event')],
      ],
      [
        'a start form reference pinned to a version number is clean',
        'formRef: "start-form", version: "007"',
        [],
      ],
      ...['"${v}"', '"0${v}"'].map((version): [string, string, string[]] => [
        `a start form reference pinned to the expression ${version} is refused, since the engine never evaluates it`,
        `formRef: "start-form", version: ${version}`,
        [START_FORM_VERSION_EXPRESSION_MESSAGE],
      ]),
    ] as Array<[title: string, settings: string, expected: string[]]>
  ).map(([title, settings, expected]): Case => [
    title,
    `process p { start S(${settings}) user T end E }`,
    expected,
  ]),
  ...NESTED_START_CONTAINERS.map(([kind, wrap]): Case => [
    `a form reference on the start of ${kind} is never shown`,
    wrap('start In(formRef: "f", binding: latest) user A'),
    [NESTED_START_FORM_MESSAGE],
  ]),
  [
    'a form key on a start other than the default one is never shown',
    `process p { start A start B message("M", formKey: "k") user T end E }`,
    [warn(FORM_NEVER_OFFERED_MESSAGE)],
  ],
  // Operaton parses a form on the initial start alone, so a reference it never
  // reads draws only the never-shown diagnostic.
  ...(
    [
      ['both ways', 'formKey: "k", formRef: "f", binding: latest', 2],
      ['without a binding', 'formRef: "f"', 1],
      [
        'pinned by binding and version',
        'formRef: "f", binding: latest, version: 2',
        1,
      ],
    ] as const
  ).flatMap(([shape, settings, references]): Case[] => [
    [
      `a start form named ${shape} on a start other than the default one draws only the never-shown warning`,
      `process p { start A start B message("M", ${settings}) user T end E }`,
      Array.from({ length: references }, () =>
        warn(FORM_NEVER_OFFERED_MESSAGE),
      ),
    ],
    [
      `a start form named ${shape} on a nested start draws only the never-shown error`,
      `process p { subprocess S { start In(${settings}) user A } }`,
      Array.from({ length: references }, () => NESTED_START_FORM_MESSAGE),
    ],
  ]),
  [
    'on a start other than the default one, a binding with no formRef and a binding word outside the modes stay errors',
    `process p { start A start B message("M", binding: latest) start C message("N", formRef: "f", binding: newest) user T end E }`,
    [warn(FORM_NEVER_OFFERED_MESSAGE), FORM_REF_MISSING_MESSAGE, BINDING_VALUE],
  ],
  [
    'after a body not opening with a start, an authored start never shows its form reference',
    `process p { user T end Done start S message("M", formRef: "f", binding: latest) }`,
    [warn(FORM_NEVER_OFFERED_MESSAGE)],
  ],
]);

/** `on take` and task events cannot open a process listener, so `on` is read as a handler. */
const handlerParsedFromListener = (event: string) => [
  "expected '{' after ')'",
  "expected '}' before the end of the file\nnote: a block is still open",
  "process 'p' has no flow steps\nnote: a process needs at least one step on its main flow, and handlers alone do not start it",
  notValidOn('class', 'an event handler'),
  processListenerEventMessage(event),
];

const listenerPlacement = (event: string) =>
  `a process listener 'on ${event}' comes after the first step\n` +
  'help: move it above the first step';

checks(
  'Validation - a process listener after the first step',
  (
    [
      ['end', 'with parens', '(class: "x.L")'],
      ['end', 'with nothing after it', ''],
      ['start', 'with parens', '(class: "x.L")'],
      ['start', 'with a script', ` ${FENCE}groovy x${FENCE}`],
      ['end', 'with a parameter block', '(class: "x.L") { field a = "1" }'],
      [
        'start',
        'with parens and a block of steps',
        '(class: "x.L") { user Q }',
      ],
      ['end', 'with a block of steps', ' { user Q }'],
      [
        'end',
        'with a script and a block of steps',
        ` ${FENCE}groovy x${FENCE} { user Q }`,
      ],
    ] as const
  ).map(([event, title, rest]): Case => [
    `'on ${event}' ${title} after the first step draws only the placement error`,
    `process p {\n  start S\n  on ${event}${rest}\n  user A\n  end E\n}`,
    [listenerPlacement(event)],
  ]),
);

test('a misplaced process listener whose parameter block fails inside keeps the errors that follow', async () => {
  expect(
    await diagnosticsOf(
      'process p {\n  user A\n  on end(class: "x.L") { field a = }\n  user B\n}\nproces q {\n}',
    ),
  ).toEqual([
    listenerPlacement('end'),
    "expected a value after '='",
    "unexpected 'proces' outside any process",
  ]);
});

describe('Validation - process listeners', () => {
  test.each<Case>([
    [
      'a class listener with an injected field is clean',
      `on start(class: "com.example.Audit") { field target = "orders" }`,
      [],
    ],
    [
      'an expression listener is clean',
      `on end(expression: "\${audit.log(execution)}")`,
      [],
    ],
    [
      'a script listener is clean',
      `on start ${FENCE}groovy\nexecution.setVariable("x", 1)\n${FENCE}`,
      [],
    ],
    [
      'a take listener is not a process listener',
      `on take(class: "com.example.L")`,
      handlerParsedFromListener('take'),
    ],
    [
      'a task listener event is not a process listener',
      `on create(class: "com.example.L")`,
      handlerParsedFromListener('create'),
    ],
    [
      'a listener with no binding is refused',
      `on start`,
      [
        bindingRequired(
          `the 'on start' listener`,
          LISTENER_BINDINGS,
          ', nor a fenced script body',
        ),
      ],
    ],
    [
      'a class listener with a script body has two bindings',
      `on start(class: "com.example.L") ${FENCE}groovy\nx = 1\n${FENCE}`,
      [scriptListenerBindingConflict(`the 'on start' listener`)],
    ],
    [
      'an expression listener cannot take an injected field',
      `on end(expression: "\${audit.log(execution)}") { field target = "orders" }`,
      [
        fieldBindingMessage(
          `the 'on end' listener`,
          ['expression'],
          LISTENER_FIELD_BINDINGS,
        ),
      ],
    ],
    [
      'a timer clause belongs to a timeout listener alone',
      `on start after "PT1H"(class: "com.example.L")`,
      [LISTENER_PARTICLE_ONLY],
    ],
  ])('%s', async (_title, listener, expected) => {
    expect(
      await diagnosticsOf(`process p {\n  ${listener}\n  user T\n}`),
    ).toEqual(expected);
  });
});

describe('Validation - business key fields', () => {
  test.each<[title: string, fields: string, expected: string[]]>([
    [
      'one business key field is clean',
      'k: string (businessKey: true) a: string',
      [],
    ],
    [
      'every business key field after the first is refused',
      'k: string (businessKey: true) a: string (businessKey: true) b: string (businessKey: true)',
      [SECOND_BUSINESS_KEY_FIELD_MESSAGE, SECOND_BUSINESS_KEY_FIELD_MESSAGE],
    ],
    [
      "'businessKey: false' says nothing and marks no field",
      'k: string (businessKey: false) a: string (businessKey: true)',
      [flagFalseMessage('businessKey')],
    ],
    [
      'a quoted business key flag is refused',
      'k: string (businessKey: "true")',
      [flagNotTrueMessage('businessKey')],
    ],
  ])('%s', async (_title, fields, expected) => {
    expect(
      await diagnosticsOf(
        `process p { start S { form { ${fields} } } user T }`,
      ),
    ).toEqual(expected);
  });

  test('two forms each take their own business key field', async () => {
    expect(
      await diagnosticsOf(`process p {
  start S { form { k: string (businessKey: true) } }
  user T { form { k2: string (businessKey: true) } }
}`),
    ).toEqual([]);
  });
});

checks('Validation - event parameters', [
  [
    'an end event maps an input',
    `process p { user T end E { input x = 1 } }`,
    [],
  ],
  [
    'an end event cannot map an output',
    `process p { user T end E { output y = 1 } }`,
    [outputParameterRefusedMessage('an end event')],
  ],
  [
    'a throw cannot map an output',
    `process p { error X user T throw error(X) { output y = 1 } }`,
    [outputParameterRefusedMessage('a throw statement')],
  ],
  [
    'an emit maps an input and an output',
    `process p { user T emit signal("S") { input a = 1 output b = 2 } end E }`,
    [],
  ],
  [
    'an await maps an output',
    `process p { user T await message("M") { output b = 1 } end E }`,
    [],
  ],
  [
    'a branch of an await block maps an input',
    `process p { user T await { message("M") { input a = 1 } { user A } timer("PT1H") { user B } } end E }`,
    [],
  ],
  [
    "an 'emit link' parameter has no effect",
    `process p { user T emit link("L") { input a = 1 output b = 2 } await link("L") user U }`,
    [warn(LINK_EMIT_PARAMETERS_MESSAGE), warn(LINK_EMIT_PARAMETERS_MESSAGE)],
  ],
  [
    "an 'await link' takes no parameters",
    `process p { user T emit link("L") await link("L") { output b = 1 } user U }`,
    [LINK_AWAIT_PARAMETERS_MESSAGE],
  ],
  [
    'an unknown direction on an end event offers the input direction alone',
    `process p { user T end E { fld x = 1 } }`,
    [unknownDirectionMessage('fld', ['input'])],
  ],
]);

checks('Validation - listeners', [
  [
    'a task listener validates its event, binding, and timer the same way a task does',
    `process p {
  user U {
    on create(class: "com.example.A")
    on assignment(expression: "\${bean.assign(task)}")
    on complete(delegate: "\${listenerBean}")
    on update ${FENCE}groovy
    log(task)
    ${FENCE}
    on delete(class: "com.example.D")
    on timeout after "PT8H"(class: "com.example.T")
  }
  service V(topic: "t") { on create(class: "com.example.C") }
  user U2 { on start(class: "com.example.L", alongside) }
  user U3 { on assign(class: "com.example.C2") }
  subprocess S { on wibble(class: "com.example.C3") } { user U4 }
  user U5 { on start }
  user U6 { on start(class: "com.example.C4", delegate: "\${bean}") }
  user U7 { on start(topic: "t") }
  user U8 { on timeout(class: "com.example.T2") }
  user U9 { on create after "PT1H" (class: "com.example.C5") }
  user U10 { on timeout whenever "PT1H2" (class: "com.example.T3") }
  user U11 { on start ${FENCE}php\necho 1;\n${FENCE} }
  user U12 { on start ${FENCE}groovy\n${FENCE} }
  user U13 { on start(class: "com.example.C6") ${FENCE}groovy\nx = 1\n${FENCE} }
  user U14 { on end(wibble: "w") ${FENCE}groovy\nx = 1\n${FENCE} }
}`,
    [
      taskListenerOnly('create', 'a service task'),
      flagNotValidOn('alongside', 'a listener'),
      unknownListenerEvent('assign', USER_LISTENER_EVENTS),
      unknownListenerEvent('wibble', `'start' or 'end'`),
      bindingRequired(
        `the 'on start' listener`,
        LISTENER_BINDINGS,
        ', nor a fenced script body',
      ),
      bindingConflict(
        `the 'on start' listener`,
        'class, delegate',
        LISTENER_BINDINGS,
      ),
      notValidOn('topic', 'a listener'),
      bindingRequired(
        `the 'on start' listener`,
        LISTENER_BINDINGS,
        ', nor a fenced script body',
      ),
      LISTENER_TIMER_PAYLOAD_MESSAGE,
      LISTENER_PARTICLE_ONLY,
      unknownParticle('whenever'),
      unsupportedScriptTag(`the 'on start' listener`, 'php'),
      emptyScript(`the 'on start' listener`),
      scriptListenerBindingConflict(`the 'on start' listener`),
      notValidOn('wibble', 'a listener'),
    ],
  ],
  [
    'listeners repeat freely and fire in written order (CoreModelElement.addListenerToMap appends)',
    `process p { user U { on start(class: "a.B") on start(class: "c.D") on timeout after "PT1H"(class: "x.Y") on timeout after "P1D"(class: "x.Z") } }`,
    [],
  ],
  ...scriptTagCases(
    (tag) =>
      `process p { user U { on start ${FENCE}${tag}\nx = 1\n${FENCE} } }`,
    `the 'on start' listener`,
  ),
]);

describe('Validation - the timer clause, reported in place', () => {
  // The squiggle covers the word the author wrote, not the whole listener.
  test.each([
    [
      'a listener is marked on its event word',
      `process p { user U { on timeout(class: "com.example.T") } }`,
      'timeout',
      LISTENER_TIMER_PAYLOAD_MESSAGE,
    ],
    [
      'a nested start marks its form key',
      `process p { subprocess S { start In(formKey: "k") user A } }`,
      'formKey',
      NESTED_START_FORM_MESSAGE,
    ],
    [
      'a start other than the default marks its form key',
      `process p { start A start B message("M", formKey: "k") user T end E }`,
      'formKey',
      warn(FORM_NEVER_OFFERED_MESSAGE),
    ],
    [
      'a catch is marked on its trigger word',
      `process p { await timer }`,
      'timer',
      TIMER_PAYLOAD_MESSAGE,
    ],
  ])('%s', async (_title, source, word, message) => {
    expect(await placedDiagnosticsOf(source)).toEqual([
      [rangeOf(source, word), message],
    ]);
  });
});

checks('Validation - process header attributes', [
  [
    'any other key in the header is one error',
    `process p(wibble: "x") { start S }`,
    [notValidOn('wibble', 'a process header')],
  ],
  [
    'an engine setting has no process-wide form',
    `process p(asyncBefore: true) { start S }`,
    [notValidOn('asyncBefore', 'a process header')],
  ],
  ...(
    [
      ['an integer job priority is clean', 'jobPriority: 10', []],
      ['an expression task priority is clean', 'taskPriority: "${p}"', []],
      [
        'a quoted word as job priority is refused',
        'jobPriority: "high"',
        [priorityShapeMessage('jobPriority')],
      ],
      [
        'a fraction as job priority is refused',
        'jobPriority: 1.5',
        [priorityShapeMessage('jobPriority')],
      ],
      [
        'a bare word as task priority reads a variable, as on a step',
        'taskPriority: prio',
        [warn(undeclared('prio'))],
      ],
    ] as Array<[title: string, settings: string, expected: string[]]>
  ).map(([title, settings, expected]): Case => [
    `process header priorities: ${title}`,
    `process p(${settings}) { start S }`,
    expected,
  ]),
  [
    'a repeated header key is one error',
    `process p(versionTag: "1.0.0", versionTag: "2.0.0") { start S }`,
    [duplicateSetting('versionTag')],
  ],
  [
    'a header takes the label every element takes, and no bare flag',
    `process p(label: "P", alongside) { start S }`,
    [flagNotValidOn('alongside', 'a process header')],
  ],
  [
    'the header and the start take every key their own element carries',
    `process p(label: "P", documentation: "D", versionTag: "1.0.0", historyTimeToLive: "P90D", candidateStarterUsers: "demo,manager", candidateStarterGroups: "adjusters", isStartableInTasklist: false) {
  start S(initiator: "claimant")
}`,
    [],
  ],
]);

const header = (setting: string) => `process p(${setting}) { start S }`;

checks('Validation - process header value shapes', [
  ...['"30"', '"P0D"', '"P30D"'].map((value): Case => [
    `historyTimeToLive ${value} is a day count the engine parses`,
    header(`historyTimeToLive: ${value}`),
    [],
  ]),
  ...['"PT8H"', '"P1M"', '"-5"', '""', '"P30d"', '" P30D"', '"${ttl}"'].map(
    (value): Case => [
      `historyTimeToLive ${value} fails the deployment, so it is refused`,
      header(`historyTimeToLive: ${value}`),
      [HISTORY_TIME_TO_LIVE_MESSAGE],
    ],
  ),
  [
    'a bareword historyTimeToLive is refused the same way and names no variable',
    header('historyTimeToLive: P90D'),
    [HISTORY_TIME_TO_LIVE_MESSAGE],
  ],
  [
    'a quoted "none" is text the engine cannot parse, and the refusal offers the bare word',
    header('historyTimeToLive: "none"'),
    [
      "setting 'historyTimeToLive' is not a quoted number of days\n" +
        'note: the engine reads the attribute as text, never as an expression, and refuses to deploy anything else\n' +
        'help: write "P<n>D", "<n>", or none',
    ],
  ],
  ...[
    ['alone', header(`historyTimeToLive: ${HISTORY_TIME_TO_LIVE_NONE}`)],
    [
      'beside a variable of that name, which it does not refer to',
      `process p(historyTimeToLive: none) { var none: string start S end E }`,
    ],
  ].map(([title, source]): Case => [
    `a process may set no history time to live, ${title}, and is warned that the engine must supply one or not enforce one`,
    source!,
    [
      warn(
        'this process deploys only on an engine that sets a default time to live or does not enforce one\n' +
          "note: Operaton refuses a process without one while 'enforceHistoryTimeToLive' is on, which is its default\n" +
          `help: write a duration such as 'historyTimeToLive: "P30D"' unless the target engine sets a default or does not enforce one`,
      ),
    ],
  ]),
  [
    'none with an accessor is no keyword value',
    header('historyTimeToLive: none.days'),
    [HISTORY_TIME_TO_LIVE_MESSAGE],
  ],
  [
    'a number in versionTag asks for quotes',
    header('versionTag: 3'),
    [VERSION_TAG_LITERAL_MESSAGE],
  ],
  [
    'a bareword in versionTag asks for quotes and names no variable',
    header('versionTag: deadline'),
    [VERSION_TAG_LITERAL_MESSAGE],
  ],
  [
    'a 64-character versionTag fits its column',
    header(`versionTag: "${'v'.repeat(64)}"`),
    [],
  ],
  [
    'a 65-character versionTag overflows its column',
    header(`versionTag: "${'v'.repeat(65)}"`),
    [VERSION_TAG_LENGTH_MESSAGE],
  ],
  [
    'a quoted isStartableInTasklist is refused, since it would lower to nothing',
    header('isStartableInTasklist: "false"'),
    [booleanShapeMessage('isStartableInTasklist')],
  ],
  [
    'a header label or documentation is a quoted string, never a number or a bare word',
    header('label: 3, documentation: foo'),
    [headerLiteralMessage('label'), headerLiteralMessage('documentation')],
  ],
  [
    'a bareword header label names no variable',
    header('label: foo'),
    [headerLiteralMessage('label')],
  ],
  [
    'a label on a step still takes the expression a task name evaluates',
    `process p { user U(label: "\${who}") }`,
    [],
  ],
]);

const DECORATED_CLAUSE =
  'for each line in lines sequentially until (nrOfCompletedInstances >= 2)';

const REPEAT_HOSTS: Array<
  [
    kind: string,
    description: string,
    statement: (clause: string, items: string, members: string) => string,
  ]
> = [
  ['user', 'a user task', repeatHost('user U')],
  ['service', 'a service task', repeatHost('service V', 'topic: "t"')],
  ['step', 'a step', repeatHost('step T')],
  ['send', 'a send task', repeatHost('send N', 'class: "com.example.Send"')],
  ['receive', 'a receive task', repeatHost('receive R')],
  [
    'decide',
    'a decision step',
    repeatHost('decide D', 'decision: "riskRating"'),
  ],
  [
    'script',
    'a script task',
    repeatHost('script K', '', `${FENCE}js\nwork()\n${FENCE}`),
  ],
  ['subprocess', 'a subprocess', repeatHost('subprocess B', '', '{ user W }')],
  ['call', 'a call', repeatHost('call C', 'process: "q"')],
];

function repeatHost(head: string, own = '', tail = '') {
  return (clause: string, items: string, members: string) => {
    const all = [own, items].filter(Boolean).join(', ');
    const parens = all ? `(${all})` : '';
    const block = members ? ` { ${members} }` : '';
    return `${head} ${clause}${parens}${block} ${tail}`;
  };
}

describe('Validation - the repeat clause', () => {
  // Nothing in the clause's validation branches on the statement kind or on how
  // deeply it nests, so one host carries the forms.
  test('every clause form validates, and only a count that is no integer or expression is refused', async () => {
    const clauses = [
      'for 3',
      'for each line in lines',
      'for each in lines',
      'for 2 each line in lines',
      DECORATED_CLAUSE,
      'for "3"',
      'for count',
      `for "\${count}"`,
      `for "1\${count}"`,
      'for (count - 2) * 2',
      ...[
        'nrOfInstances',
        'nrOfActiveInstances',
        'nrOfCompletedInstances',
        'loopCounter',
      ].map((variable) => `for 3 until (${variable} >= 2)`),
      'for 1.5',
      'for -3',
      'for "high"',
      `for "1\${a\${count}}"`,
    ];
    expect(
      await diagnosticsOf(
        `process p { var lines: json var count: number ${clauses.map((c, i) => `user U${i} ${c}`).join(' ')} subprocess Outer { user V ${DECORATED_CLAUSE} } on error { user W ${DECORATED_CLAUSE} } }`,
      ),
    ).toEqual([
      REPEAT_COUNT_MESSAGE,
      REPEAT_COUNT_MESSAGE,
      REPEAT_COUNT_MESSAGE,
      REPEAT_COUNT_MESSAGE,
    ]);
  });

  test.each(REPEAT_HOSTS)(
    "only an 'output' parameter on a repeated %s is refused",
    async (_kind, _description, statement) => {
      expect(
        await Promise.all(
          [
            statement('for 3', '', 'input a = 1 output b = 1'),
            statement('', '', 'output b = 1'),
          ].map((body) => diagnosticsOf(`process p { ${body} }`)),
        ),
      ).toEqual([[REPEATED_OUTPUT_MESSAGE], []]);
    },
  );
});

checks('Validation - the repeat clause in scope', [
  [
    "the repeat clause's element variable is in scope, and an author's own declaration wins",
    `process p {
  var lines: json
  var loopCounter: string
  user U for each line in lines { input x = line }
  user U2 for 3 until (loopCounter >= 2)
  subprocess B for each line in lines { user U3 for 2 }
}`,
    [stringAgainstNumber('loopCounter', '>=')],
  ],
  [
    'a process with no clause still warns about a loop variable',
    `process p { user U { input x = loopCounter } }`,
    [warn(undeclared('loopCounter'))],
  ],
]);

/** The four per-run keys with a value each takes, spelled out so a drift in the derivation shows. */
const RUN_SETTINGS =
  'runAsyncBefore: true, runAsyncAfter: true, runExclusive: false, runRetryCycle: "R3/PT10M"';

checks('Validation - per-run job settings', [
  ...REPEAT_HOSTS.map(([kind, , statement]): Case => [
    `${kind} with a clause takes every run key`,
    `process p { ${statement('for 3', RUN_SETTINGS, '')} }`,
    [],
  ]),
  ...REPEAT_HOSTS.map(([kind, description, statement]): Case => [
    `${kind} without a clause refuses every run key, one refusal per key`,
    `process p { ${statement('', RUN_SETTINGS, '')} }`,
    [
      runWithoutClauseMessage('runAsyncBefore', description),
      runWithoutClauseMessage('runAsyncAfter', description),
      runWithoutClauseMessage('runExclusive', description),
      runWithoutClauseMessage('runRetryCycle', description),
    ],
  ]),
  [
    'a per-run job key is legal only on a step that actually repeats',
    `process p {
  var a: boolean
  start S(runAsyncBefore: true)
  if (a) (runAsyncBefore: true) { user A }
  step X for 2(runJobPriority: 5)
  service V for 3(topic: "t", runAsyncBefore: true, runExclusive: "false")
  service V2 for 3(topic: "t", runAsyncBefore: true, runRetryCycle: 3)
  service V3 for 3(topic: "t", runAsyncBefore: true, runRetryCycle: R2)
  step X2 for 2(asyncBefore: true, runAsyncBefore: true)
}`,
    [
      notValidOn('runAsyncBefore', 'a start event'),
      notValidOn('runAsyncBefore', 'an if statement'),
      RUN_JOB_PRIORITY_MESSAGE,
      quotedBoolean('runExclusive'),
      unquotedText('runRetryCycle'),
      unquotedText('runRetryCycle'),
    ],
  ],
  [
    'runJobPriority on a kind that never repeats is an unknown key there',
    `process p { start S(runJobPriority: 5) }`,
    [notValidOn('runJobPriority', 'a start event')],
  ],
]);

/**
 * A hard keyword in a slot makes the parser recover with the slot empty; a row
 * without a word empties its slot another way, by omitting it.
 */
const UNPARSED_SLOT: Array<
  [where: string, program: string, expected?: string]
> = [
  [
    'a `var` name',
    `process p { var while: number start S end E }`,
    reservedWordAsName('while'),
  ],
  [
    'a `goto` target',
    `process p { start S goto while }`,
    reservedWordAsName('while'),
  ],
  [
    'a step name',
    `process p { start S user while end E }`,
    reservedWordAsName('while'),
  ],
  [
    'a start name',
    `process p { start while end E }`,
    reservedWordAsName('while'),
  ],
  [
    'a subprocess name',
    `process p { start S subprocess while { user U } end E }`,
    reservedWordAsName('while'),
  ],
  // A container name is only read back when a goto crosses it.
  // With no container name to cite, the boundary explanation stands down.
  [
    'a subprocess name a goto reaches into',
    `process p { start S subprocess { user U } goto U end E }`,
    unresolvedStatement('U'),
  ],
  [
    'a subprocess name a goto reaches out of',
    `process p { start S subprocess { goto Fin } user U end Fin }`,
    unresolvedStatement('Fin'),
  ],
  [
    'a process name',
    `process while { start S end E }`,
    reservedWordAsName('while'),
  ],
  // A duplicate walk is what reads the process name back.
  [
    'a process name a duplicate step name reports',
    `process { start S user U user U end E }`,
  ],
  [
    'a process name a duplicate var reports',
    `process { var a: number var a: number start S end E }`,
  ],
  [
    'a call name',
    `process p { start S call while(process: "q") end E }`,
    reservedWordAsName('while'),
  ],
  [
    'a handler binding',
    `process p { start S on error(while) { start A end B } end E }`,
    reservedWord('while'),
  ],
  [
    'a service task name',
    `process p { start S service while(class: "C") end E }`,
    reservedWordAsName('while'),
  ],
  [
    'a send task name',
    `process p { start S send while(class: "C") end E }`,
    reservedWordAsName('while'),
  ],
  [
    'a decision step name',
    `process p { start S decide while(decision: "d") end E }`,
    reservedWordAsName('while'),
  ],
  [
    'a decision step name left out, beside the checks that do not name it',
    `process p { start S decide(binding: "latest", version: 2, decision: "d") end E }`,
    bindingVersionClash('a decision step'),
  ],
  [
    'a script task name',
    `process p { start S script while ${FENCE}js\nx()\n${FENCE} end E }`,
    reservedWordAsName('while'),
  ],
  [
    'a handler trigger',
    `process p { start S on while { step T } end E }`,
    reservedWord('while'),
  ],
  [
    'a handler trigger a goto reaches into',
    `process p { start S on { step T } goto T end E }`,
    unresolvedStatement('T'),
  ],
  [
    'a handler trigger a goto reaches out of',
    `process p { start S on { goto T } step T end E }`,
    unresolvedStatement('T'),
  ],
  [
    'a throw trigger',
    `process p { start S throw while }`,
    reservedWord('while'),
  ],
  [
    'an emit trigger',
    `process p { start S emit while end E }`,
    reservedWord('while'),
  ],
  [
    'an await trigger',
    `process p { start S await while end E }`,
    reservedWord('while'),
  ],
  [
    'a listener event',
    `process p { start S user U { on while(class: "C") } end E }`,
    reservedWord('while'),
  ],
  [
    // The colliding `var` makes the agreement check read the type.
    'a form field type',
    `process p { var a: number start S user U { form { a: while } } end E }`,
  ],
  [
    'a code declaration name',
    `process p { error while start S end E }`,
    reservedWordAsName('while'),
  ],
  [
    'a code declaration setting value',
    `process p { error C(message:) start S end E }`,
  ],
  ['an io parameter value', `process p { start S user U { input a } end E }`],
  // Duplicate keys built from two slots, where a missing half would stringify.
  [
    'a call mapping target',
    `process p { start S call C(process: "q") { in in } end E }`,
    reservedWord('in'),
  ],
  [
    'a handler trigger compared for duplicates',
    `process p { start S on on { step T } end E }`,
    reservedWord('on'),
  ],
  [
    'a script task body left unterminated',
    `process p { start S script total ${FENCE}js\nx = 1\n }`,
    unterminatedScript('total'),
  ],
];

checks('Validation - shapes the engine deploys and runs are warnings', [
  [
    'a form field typed against a var of the same name',
    `process p { var amount: string start Begin { form { amount: number } } }`,
    [formFieldTypeClash('amount', 'number', 'string')],
  ],
  [
    'a catch binding typed against a var of the same name',
    `process p { error X var c: number on error(X, code: c) { user A } }`,
    [noFlowSteps('p'), catchBindingTypeClash('c', 'number')],
  ],
  [
    'a repeated in target and a repeated in *',
    `process p { call C(process: "q") { in x in x in * in * } }`,
    [duplicateMapping('in', 'x'), duplicateAllMapping('in')],
  ],
  [
    'a repeated out target',
    `process p { call C(process: "q") { out y out y } }`,
    [duplicateMapping('out', 'y')],
  ],
  [
    'a boolean form default other than true or false',
    `process p { start S { form { b: boolean = "yes" } } }`,
    [warn(booleanDefaultMessage('b', '"yes"'))],
  ],
  [
    'a shell flag field other than true or false',
    `process p { service R(type: "shell") { field command = "ls" field wait = "True" } }`,
    [warn(shellFlagValueMessage('wait'))],
  ],
  [
    'two catch-all error handlers in one scope',
    `process p { on error { user A } on error { user B } }`,
    [noFlowSteps('p'), handlerDuplicate('error', everyEvent, 'p')],
  ],
  [
    'two error handlers with one code in one scope',
    `process p { error X on error(X) { user A } on error(X) { user B } }`,
    [noFlowSteps('p'), handlerDuplicate('error', code('X'), 'p')],
  ],
  [
    'a template in the starter lists',
    header(
      'candidateStarterUsers: "demo, ${starter}", candidateStarterGroups: "#{g}"',
    ),
    [
      warn(candidateStarterMessage('candidateStarterUsers')),
      warn(candidateStarterMessage('candidateStarterGroups')),
    ],
  ],
  [
    'an empty expression on a service task stays an error, since the engine reads it as absent',
    `process p { service S(expression: "") }`,
    [emptyBinding('expression', 'expression to evaluate')],
  ],
  [
    'a duplicate message handler stays an error, since the engine refuses it',
    `process p { on message("X") { user A } on message("X") { user B } }`,
    [noFlowSteps('p'), handlerDuplicate('message', eventName('X'), 'p')],
  ],
]);

checks('Validation - rules aligned with what the engine evaluates', [
  [
    'a string variable in an ordered comparison with a string literal is clean',
    `process p { var s: string if (s < "b") { user A } }`,
    [],
  ],
  [
    'a string variable in an ordered comparison with another string variable is clean',
    `process p { var s: string var t: string if (s < t) { user A } }`,
    [],
  ],
  [
    'a string variable in an ordered comparison with a number literal warns',
    `process p { var s: string if (s < 3) { user A } }`,
    [stringAgainstNumber('s', '<')],
  ],
  [
    'a number variable on the left of a string variable warns on the string side',
    `process p { var s: string var n: number if (n < s) { user A } }`,
    [stringAgainstNumber('s', '<')],
  ],
  [
    'a boolean variable in an ordered comparison stays an error',
    `process p { var b: boolean if (b < 3) { user A } }`,
    [typeMismatch('b', 'boolean', 'an ordered comparison', '<')],
  ],
  [
    'a string variable in an ordered comparison with a date variable stays an error',
    `process p { var s: string var d: date if (s < d) { user A } }`,
    [typeMismatch('s', 'string', 'an ordered comparison', '<')],
  ],
  [
    'a hyphenated name in a catch binding is a variable name, never rendered into an expression',
    `process p { error X var ERROR-CODE: string user M on error(X, code: ERROR-CODE) { user A } }`,
    [],
  ],
  [
    'reading a hyphenated variable in a condition keeps the hyphen error',
    `process p { var ERROR-CODE: string if (ERROR-CODE == "X") { user A } }`,
    [hyphenNameMessage('ERROR-CODE', "execution.getVariable('ERROR-CODE')")],
  ],
]);

describe('Validation - an unparsed slot', () => {
  test('no unparsed slot crashes a check or draws a diagnostic naming what it cannot name, and the expected one is drawn once', async () => {
    const problems: string[][] = [];
    for (const [where, program, expected] of UNPARSED_SLOT) {
      const messages = await diagnosticsOf(program);
      const wrong = messages.filter(
        (m) =>
          m.includes('An error occurred during validation') ||
          m.includes('undefined'),
      );
      const drawn = messages.filter((m) => m === expected).length;
      if (expected !== undefined && drawn !== 1) {
        wrong.push(`drawn ${drawn} times: ${expected}`);
      }
      if (wrong.length > 0) problems.push([where, ...wrong]);
    }
    expect(problems).toEqual([]);
  });

  test('two reserved words as `var` names report both and nothing else', async () => {
    expect(
      await diagnosticsOf(
        `process p { var until: number var each: number start S end E }`,
      ),
    ).toEqual([reservedWordAsName('until'), reservedWordAsName('each')]);
  });
});

const STRING_MAPPING_WARNING = warn(
  'string in error mapping never matches\nhelp: write an expression, e.g. `when code == "DECLINED"`',
);

describe('Validation - error mapping conditions', () => {
  test.each([
    ['a quoted string', '"true"', [STRING_MAPPING_WARNING]],
    ['an empty string', '""', [STRING_MAPPING_WARNING]],
    ['an expression', 'code == "DECLINED"', []],
    ['a raw template', '"${x}"', []],
  ])(
    '%s as the condition: the exact diagnostics',
    async (_title, condition, expected) => {
      expect(
        await diagnosticsOf(
          `process p { var code: string error E service V(topic: "t") { error E when ${condition} } }`,
        ),
      ).toEqual(expected);
    },
  );
});

const NARROWING_NOTE = 'note: only a condition trigger takes it';

/** Every position that takes a condition trigger, with the settings written beside the condition. */
const conditionHosts: Array<[host: string, program: (s: string) => string]> = [
  [
    'an event handler',
    (s) =>
      `process p { var amount: number on condition(amount > 100, ${s}) { user A } }`,
  ],
  [
    'an awaited condition',
    (s) =>
      `process p { var amount: number await condition(amount > 100, ${s}) user A }`,
  ],
  [
    'a race branch',
    (s) =>
      `process p { var amount: number await { condition(amount > 100, ${s}) { user A } timer("PT1H") { user B } } }`,
  ],
  [
    'a process start',
    (s) =>
      `process p { var amount: number start Go condition(amount > 100, ${s}) user A }`,
  ],
];

const BOTH_SETTINGS =
  'variableName: "amount", variableEvents: "create, update"';
const NO_EFFECT_ON_START = warn(
  "setting 'variableEvents' has no effect on a process start\n" +
    "note: the start condition is evaluated without a variable change, so only 'variableName' applies",
);

const refusedNarrowing = (description: string): string[] =>
  ['variableName', 'variableEvents'].map(
    (key) =>
      `setting '${key}' is not valid on ${description}\n${NARROWING_NOTE}`,
  );

checks(
  'Validation - a condition trigger takes variableName and variableEvents on every position and no other trigger does',
  [
    ...conditionHosts.map(([host, program]): Case => [
      `${host} with a condition trigger takes both settings`,
      program(BOTH_SETTINGS),
      host === 'a process start'
        ? [NO_EFFECT_ON_START]
        : host === 'an event handler'
          ? [noFlowSteps('p')]
          : [],
    ]),
    [
      'a timer handler refuses both with the note',
      `process p { on timer("PT1H", ${BOTH_SETTINGS}) { user A } }`,
      [noFlowSteps('p'), ...refusedNarrowing('an event handler')],
    ],
    [
      'an awaited timer refuses both with the note',
      `process p { await timer("PT1H", ${BOTH_SETTINGS}) user A }`,
      refusedNarrowing('an awaited event'),
    ],
    [
      'a message race branch refuses both with the note',
      `process p { await { message("M", ${BOTH_SETTINGS}) { user A } timer("PT1H") { user B } } }`,
      refusedNarrowing('a branch of an await block'),
    ],
    [
      'a message start refuses both with the note',
      `process p { start Go message("M", ${BOTH_SETTINGS}) user A }`,
      refusedNarrowing('a start event'),
    ],
    [
      'a repeated key is the duplicate-setting error',
      `process p { var amount: number await condition(amount > 100, variableName: "a", variableName: "b") user A }`,
      ["duplicate setting 'variableName'"],
    ],
    [
      'a name used only as a setting value declares nothing and warns of nothing',
      `process p { await condition(true, variableName: amount) user A }`,
      [],
    ],
    [
      'the condition item of an if stays refused',
      `process p { var x: boolean if (x, variableName: "x") { user A } }`,
      [
        "only 'conditionDocumentation' can follow a condition inside its parentheses",
      ],
    ],
  ],
);

const EVENT_LIST_REFUSAL =
  "variable event '%s' is not one of create, update and delete";
const eventRefusal = (entry: string) => EVENT_LIST_REFUSAL.replace('%s', entry);
const EMPTY_ENTRY =
  'the variable event list has an empty entry from a stray comma';
const EMPTY_EVENTS = [
  "setting 'variableEvents' is empty",
  'help: leave it out to evaluate on every kind of change',
].join('\n');

checks(
  'Validation - a variable event list holds only create, update and delete',
  [
    ...(
      [
        ['two kinds with a space after the comma', '"create, update"'],
        ['a trailing comma, which adds no entry', '"create,"'],
        ['a repeated kind, which the engine merges', '"create, create"'],
        ['a bare word', 'update'],
        ['all three kinds', '"create,update,delete"'],
      ] as const
    ).map(([title, value]): Case => [
      `${title} is clean`,
      `process p { await condition(true, variableEvents: ${value}) user A }`,
      [],
    ]),
    ...(
      [
        [
          'the empty string is the same as leaving it out',
          '""',
          [EMPTY_EVENTS],
        ],
        [
          'a capitalised kind is not a kind',
          '"Create"',
          [eventRefusal('Create')],
        ],
        [
          'an unknown kind is refused by name',
          '"created"',
          [eventRefusal('created')],
        ],
        ['a leading comma adds an empty entry', '",create"', [EMPTY_ENTRY]],
        ['a blank list is one empty entry', '" "', [EMPTY_ENTRY]],
        [
          'a template entry is never a kind',
          '"${kind}"',
          [eventRefusal('${kind}')],
        ],
        [
          'a no-break space is not trimmed by the engine',
          '"create\u00A0"',
          [eventRefusal('create\\u00A0')],
        ],
        [
          'a lone no-break space is shown by its code, not as a blank',
          '"\u00A0"',
          [eventRefusal('\\u00A0')],
        ],
        [
          'a control character inside an entry is shown by its code',
          '"a\tb"',
          [eventRefusal('a\\u0009b')],
        ],
        [
          'every bad entry is reported, in order',
          '"create, Update, , remove"',
          [eventRefusal('Update'), EMPTY_ENTRY, eventRefusal('remove')],
        ],
        [
          'a value that is no text at all',
          '5',
          [
            "setting 'variableEvents' is not a quoted string or a bare word\nhelp: put the value in quotes",
          ],
        ],
      ] as const
    ).map(([title, value, expected]): Case => [
      title,
      `process p { await condition(true, variableEvents: ${value}) user A }`,
      [...expected],
    ]),
  ],
);

checks('Validation - a variable name is text the engine compares as written', [
  ...(
    [
      ['a quoted name', '"amount"'],
      ['a bare word', 'amount'],
      ['an escaped template, which reads back as that text', '"\\${x}"'],
      ['a template further in', '"a${x}"'],
    ] as const
  ).map(([title, value]): Case => [
    `${title} is clean`,
    `process p { await condition(true, variableName: ${value}) user A }`,
    [],
  ]),
  ...(
    [
      [
        'the empty string would match no variable',
        '""',
        [
          "setting 'variableName' is empty\nhelp: leave it out to evaluate on every variable's change",
        ],
      ],
      [
        'a raw template is never evaluated',
        '"${x}"',
        [
          'setting \'variableName\' holds a "${...}" template, which the engine never evaluates\n' +
            'note: the engine compares the name as written, so the template text itself is the name\n' +
            'help: write "\\${...}" for that text',
        ],
      ],
      [
        'a hash template is named by its own prefix',
        '"#{x}"',
        [
          'setting \'variableName\' holds a "#{...}" template, which the engine never evaluates\n' +
            'note: the engine compares the name as written, so the template text itself is the name\n' +
            'help: write "\\#{...}" for that text',
        ],
      ],
      [
        'a number is no name',
        '5',
        [
          "setting 'variableName' is not a quoted string or a bare word\nhelp: put the value in quotes",
        ],
      ],
    ] as const
  ).map(([title, value, expected]): Case => [
    title,
    `process p { await condition(true, variableName: ${value}) user A }`,
    [...expected],
  ]),
]);

checks('Validation - variableEvents on a process start has no effect', [
  [
    'a start condition with both settings warns once, on variableEvents',
    `process p { start Go condition(true, variableName: "go", variableEvents: "update") user A }`,
    [NO_EFFECT_ON_START],
  ],
  [
    'a start condition with variableName alone is clean',
    `process p { start Go condition(true, variableName: "go") user A }`,
    [],
  ],
]);

const inProcess = (steps: string) => `process p { var tag: string ${steps} }`;

checks(
  'Validation - a call names one callee and pins it as the engine can resolve',
  [
    ...(
      [
        [
          'a case call pinned by version with a tenant is clean',
          'call C(case: "k", version: 2, tenant: "t")',
          [],
        ],
        [
          'a process call pinned by a version tag template is clean',
          'call C(process: "p", versionTag: "${tag}")',
          [],
        ],
        [
          'a call pinned by latest with a tenant is clean',
          'call C(process: "p", binding: latest, tenant: "${tag}")',
          [],
        ],
        [
          'a call naming neither a process nor a case is refused',
          'call C(binding: latest)',
          [CALL_TARGET_MISSING_MESSAGE],
        ],
        [
          'a call naming both a process and a case is refused',
          'call C(process: "p", case: "k")',
          [CALL_TARGET_BOTH_MESSAGE],
        ],
        [
          'an empty case key is refused as an empty process is',
          'call C(case: "")',
          [emptyBinding('case', 'case to start')],
        ],
        [
          'a mapper class beside a case is refused',
          'call C(case: "k", mapper: "a.B")',
          [caseCallMapperMessage('mapper')],
        ],
        [
          'a mapper delegate beside a case is refused',
          'call C(case: "k", mapperDelegate: "${tag}")',
          [caseCallMapperMessage('mapperDelegate')],
        ],
        [
          'a version tag beside a case is refused',
          'call C(case: "k", versionTag: "v")',
          [CASE_VERSION_TAG_MESSAGE],
        ],
        [
          'a version tag beside a binding is refused',
          'call C(process: "p", binding: latest, versionTag: "v")',
          [versionTagClashMessage('a call', ['binding', 'versionTag'])],
        ],
        [
          'a version tag beside a version is refused',
          'call C(process: "p", version: 2, versionTag: "v")',
          [versionTagClashMessage('a call', ['version', 'versionTag'])],
        ],
        [
          'a tenant beside a deployment binding is dropped with a warning',
          'call C(process: "p", binding: deployment, tenant: "t")',
          [warn(TENANT_BESIDE_DEPLOYMENT_MESSAGE)],
        ],
        [
          'an empty tenant is refused',
          'call C(process: "p", tenant: "")',
          [emptyBinding('tenant', 'tenant that owns the definition')],
        ],
        [
          'a blank version tag is refused',
          'call C(process: "p", versionTag: " ")',
          [emptyBinding('versionTag', 'version tag to pin')],
        ],
        [
          'a bare word tenant and version tag are refused',
          'call C(process: "p", tenant: acme, versionTag: stable)',
          [unquotedText('tenant'), unquotedText('versionTag')],
        ],
      ] as Array<[title: string, steps: string, expected: string[]]>
    ).map(([title, steps, expected]): Case => [
      title,
      inProcess(steps),
      expected,
    ]),
    [
      'a decision pinned by version tag and tenant is clean',
      inProcess('decide D(decision: "r", versionTag: "v", tenant: "t")'),
      [],
    ],
    ...(
      [
        [
          'a decision version tag beside a binding is refused',
          'decide D(decision: "r", binding: latest, versionTag: "v")',
          [
            versionTagClashMessage('a decision step', [
              'binding',
              'versionTag',
            ]),
          ],
        ],
        [
          'a decision tenant beside a deployment binding is dropped with a warning',
          'decide D(decision: "r", binding: deployment, tenant: "t")',
          [warn(TENANT_BESIDE_DEPLOYMENT_MESSAGE)],
        ],
        [
          'an empty decision tenant is refused',
          'decide D(decision: "r", tenant: "")',
          [emptyBinding('tenant', 'tenant that owns the definition')],
        ],
        [
          'a tenant on a decision bound by code is read by nothing',
          'decide D(class: "a.B", tenant: "t")',
          [decisionModifierMessage('tenant')],
        ],
        [
          'a version tag on a decision bound by code is read by nothing',
          'decide D(class: "a.B", versionTag: "v")',
          [decisionModifierMessage('versionTag')],
        ],
      ] as Array<[title: string, steps: string, expected: string[]]>
    ).map(([title, steps, expected]): Case => [
      title,
      inProcess(steps),
      expected,
    ]),
  ],
);

checks(
  'Validation - a thrown message bound with a connector takes request and response lines',
  [
    ...(
      [
        ['throw', 'a throw statement'],
        ['emit', 'an emit statement'],
      ] as const
    ).flatMap(([keyword, subject]): Case[] => [
      [
        `${keyword} message with a connector and its lines is clean`,
        `process p { ${keyword} message("M", connector: "c") { request a = 1 response r = "\${response}" } }`,
        [],
      ],
      [
        `${keyword} message bound to a class refuses a request line`,
        `process p { ${keyword} message("M", class: "a.B") { request a = 1 } }`,
        [connectorBindingMessage(subject, 'request', ['class'])],
      ],
      [
        `${keyword} message bound to a topic refuses a response line`,
        `process p { ${keyword} message("M", topic: "t") { response r = "x" } }`,
        [connectorBindingMessage(subject, 'response', ['topic'])],
      ],
      [
        `${keyword} message with a connector and a class declares two bindings`,
        `process p { ${keyword} message("M", connector: "c", class: "a.B") }`,
        [
          bindingConflict(
            keyword === 'throw' ? 'a thrown message' : 'an emitted message',
            'connector, class',
            THROW_BINDINGS,
          ),
        ],
      ],
      [
        `${keyword} message with a connector refuses a field line`,
        `process p { ${keyword} message("M", connector: "c") { field f = "x" } }`,
        [fieldBindingMessage(subject, ['connector'], THROW_FIELD_BINDINGS)],
      ],
      [
        `${keyword} message with an empty connector id is refused`,
        `process p { ${keyword} message("M", connector: "") }`,
        [EMPTY_CONNECTOR_ID_MESSAGE],
      ],
      [
        `${keyword} signal does not take a connector`,
        `process p { ${keyword} signal("S", connector: "c") }`,
        [
          diagnosticText(
            `setting 'connector' is not valid on ${keyword === 'throw' ? 'a thrown' : 'an emitted'} signal`,
            'note: an implementation is what makes the engine send a message, so only a message carries one',
          ),
        ],
      ],
    ]),
  ],
);

checks('Validation - a repetition element in backticks declares its variable', [
  [
    'the body reads an element written in backticks by its plain name',
    'process p { var lines: json user U for each `line` in lines { input x = line } }',
    [],
  ],
  [
    'a body reads no element name when the clause declares none',
    'process p { var lines: json user U for each in lines { input x = line } }',
    [warn(undeclared('line'))],
  ],
  [
    'a reserved word is a legal element name, documented like any other',
    'process p { var users: json user R for each `user` in users (eachDocumentation: "d") }',
    [],
  ],
]);

checks(
  'Validation - a plain-text slot keeps a leading opener as literal text',
  [
    ...(
      [
        [
          'a process header label and documentation holding an opener',
          'process p(label: "${x}", documentation: "${d}") { start S }',
          [],
        ],
        [
          'a process header version tag holding an opener',
          'process p(versionTag: "${x}") { start S }',
          [],
        ],
        [
          'a process header version tag holding an opener still has the column length',
          `process p(versionTag: "\${${'v'.repeat(63)}") { start S }`,
          [VERSION_TAG_LENGTH_MESSAGE],
        ],
        [
          'a process header label that is a number stays refused',
          'process p(label: 3) { start S }',
          [headerLiteralMessage('label')],
        ],
        [
          'an error declaration code and message holding an opener',
          'process p { error E(code: "${x}", message: "${m}") start S }',
          [],
        ],
        [
          'an escalation declaration code holding an opener',
          'process p { escalation E(code: "${x}") start S }',
          [],
        ],
        [
          'an error declaration code that is a bare word stays refused',
          'process p { error E(code: FOO) start S }',
          [declarationNotAString('error', 'code')],
        ],
      ] as Array<[title: string, source: string, expected: string[]]>
    ).map(([title, source, expected]): Case => [title, source, expected]),
  ],
);
