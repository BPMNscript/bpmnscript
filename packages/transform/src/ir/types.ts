/**
 * The graph shared by all four transforms. Field names carry no vendor
 * prefix; the IR -> XML transform applies `operaton:`.
 */

import type {
  BuiltinTaskType,
  CallBindingValue,
  DECISION_RESULT_MAPPINGS,
  EMIT_TRIGGERS,
  END_TRIGGERS,
  EngineKey,
  EXECUTION_LISTENER_EVENTS,
  FORM_CONSTRAINT_NAMES,
  FORM_FIELD_TYPES,
  TASK_LISTENER_EVENTS,
  THROW_TRIGGERS,
  TimerJobKey,
  TimerKind,
  VarType,
} from '@bpmn-script/language';
import { TIMER_JOB_KEYS } from '@bpmn-script/language';

/** Sequence flows never cross a container boundary. */
export interface FlowContainer {
  /** Unique across the whole definitions document, as an XML ID must be. */
  id: string;
  flowElements: FlowElement[];
  sequenceFlows: SequenceFlow[];
}

/** The executable processes of one file, in document order. */
export type BpmnDocument = readonly [BpmnProcess, ...BpmnProcess[]];

export interface BpmnProcess extends FlowContainer, Named {
  /** Operaton runs only executable processes. */
  isExecutable: true;
  /** Distinct from the engine's deployment version. */
  versionTag?: string;
  /**
   * Absent when the process sets none; the compiler writes
   * `HISTORY_TIME_TO_LIVE` for a script without the setting.
   */
  historyTimeToLive?: string;
  /**
   * Comma-separated; stored as written and not checked when an instance starts.
   */
  candidateStarterUsers?: string;
  candidateStarterGroups?: string;
  /** `operaton:isStartableInTasklist`; absent means the engine's default, `true`. */
  isStartableInTasklist?: boolean;
  /**
   * `operaton:jobPriority` and `operaton:taskPriority`, an integer or EL
   * verbatim: the priority of every job and external task in the process
   * that sets none of its own.
   */
  jobPriority?: string;
  taskPriority?: string;
  /** In the process's own `extensionElements`, run on the instance's start and end. */
  executionListeners?: ExecutionListener[];
  /**
   * Codes in use in first-use order, then unused declared ones. Stored, not
   * derived, because a declared code emits its root even when unused and usage
   * cannot recover the message. `name` is the identifier a use site refers to.
   */
  errorDecls?: { name: string; code: string; message?: string }[];
  /** As {@link BpmnProcess.errorDecls}; BPMN gives an escalation no message. */
  escalationDecls?: { name: string; code: string }[];
}

export type FlowElement =
  | StartEvent
  | EndEvent
  | UserTask
  | ServiceTask
  | ScriptTask
  | Task
  | ReceiveTask
  | ExclusiveGateway
  | ParallelGateway
  | InclusiveGateway
  | EventBasedGateway
  | SubProcess
  | CallActivity
  | IntermediateThrowEvent
  | IntermediateCatchEvent
  | BoundaryEvent;

/** Every element of the container, nested subprocess contents included. */
export function* eachElement(container: FlowContainer): Generator<FlowElement> {
  for (const el of container.flowElements) {
    yield el;
    if (el.kind === 'subProcess') yield* eachElement(el);
  }
}

/**
 * Every position counts, so a message caught by an `await` and by a handler
 * share a root.
 */
function collectEventDefinitions(container: FlowContainer): EventDefinition[] {
  const defs: EventDefinition[] = [];
  for (const el of eachElement(container)) {
    switch (el.kind) {
      case 'startEvent':
      case 'endEvent':
        if (el.eventDefinition !== undefined) defs.push(el.eventDefinition);
        break;
      case 'intermediateThrowEvent':
      case 'intermediateCatchEvent':
      case 'boundaryEvent':
        defs.push(el.eventDefinition);
        break;
      case 'receiveTask':
        if (el.messageName !== undefined) {
          defs.push({ kind: 'message', messageName: el.messageName });
        }
        break;
      case 'serviceTask':
        // The engine raises an external task's mapped code like a throw
        // (`ExternalTaskEntity.evaluateThrowBpmnError`).
        if (el.binding.kind === 'external' && el.binding.errorMappings) {
          for (const mapping of el.binding.errorMappings) {
            defs.push({ kind: 'error', errorCode: mapping.errorCode });
          }
        }
        break;
      default:
        break;
    }
  }
  return defs;
}

interface EventIdentities {
  errorCodes: Set<string>;
  escalationCodes: Set<string>;
  messageNames: Set<string>;
  signalNames: Set<string>;
}

/**
 * Read by both XML directions, so the roots one synthesizes are exactly the
 * roots the other counts as referenced. A catch-all contributes none.
 */
export function eventIdentities(container: FlowContainer): EventIdentities {
  const identities: EventIdentities = {
    errorCodes: new Set(),
    escalationCodes: new Set(),
    messageNames: new Set(),
    signalNames: new Set(),
  };
  for (const def of collectEventDefinitions(container)) {
    switch (def.kind) {
      case 'error':
        if (def.errorCode !== undefined) {
          identities.errorCodes.add(def.errorCode);
        }
        break;
      case 'escalation':
        if (def.escalationCode !== undefined) {
          identities.escalationCodes.add(def.escalationCode);
        }
        break;
      case 'message':
        if (def.messageName !== undefined) {
          identities.messageNames.add(def.messageName);
        }
        break;
      case 'signal':
        identities.signalNames.add(def.signalName);
        break;
      default:
        break;
    }
  }
  return identities;
}

export type FormFieldType = (typeof FORM_FIELD_TYPES)[number];

/** The Operaton form type each field type writes. */
export const FORM_FIELD_TYPE_TO_OPERATON: Record<FormFieldType, string> = {
  string: 'string',
  number: 'long',
  boolean: 'boolean',
  date: 'date',
  enum: 'enum',
};

export type FormConstraintName = (typeof FORM_CONSTRAINT_NAMES)[number];

/** `label` is the `operaton:value`'s `name` attribute. */
export interface FormFieldValue {
  id: string;
  label?: string;
}

/**
 * `config` is absent on `required`/`readonly` (their validators never read
 * it), a bound on the numeric/length names, and a class or `${...}` on
 * `validator`.
 */
export interface FormFieldConstraint {
  name: FormConstraintName;
  config?: string;
}

/**
 * `key` is written as `id` on a form field and as `name` on an external task.
 */
export interface ExtensionProperty {
  key: string;
  /** Absent when the document writes none; the engine stores `null` for it. */
  value?: string;
}

/**
 * A `bpmn:property` on a user task: the engine makes the task a scope and,
 * when it starts, writes the variable named by `dst` from `src`, `srcExpr`,
 * `link` or `linkExpr`; nothing reads the type or copies back. The write lands
 * on the nearest scope that already holds that variable, else on the process
 * instance, never on the task alone. `link` copies `src` once more and fails
 * without it.
 */
export interface VariableDeclaration {
  /** The property's `name` attribute. */
  name: string;
  /** Written as `operaton:type`; `string` writes none, the engine's default. */
  type: VarType;
  /** The property's `id`, when the document has one. */
  id?: string;
  /** Outer variable copied when the task starts. */
  src?: string;
  /** Expression evaluated against the outer scope for the starting value. */
  srcExpr?: string;
  /** Variable the starting value is written to. */
  dst?: string;
  /** Expression naming that variable. */
  dstExpr?: string;
  /** Outer variable the task's variable is linked to. */
  link?: string;
  /** Expression naming the linked variable. */
  linkExpr?: string;
}

/**
 * An `operaton:formProperty`, read from a user task's and the process's own
 * start event's form handler beside `operaton:formData`.
 */
export interface FormProperty {
  id: string;
  /** Written as `name`, the label shown for the property. */
  name?: string;
  /** Absent for a property without a type, which the engine allows. */
  type?: FormFieldType;
  /** Read by the engine on a `date` property only. */
  datePattern?: string;
  /** The `operaton:value` entries of an `enum`, in document order. */
  values?: FormFieldValue[];
  /** Absent means the engine's default, `false`. */
  required?: boolean;
  /** Absent means the engine's default, `true`; false leaves it out of the form data. */
  readable?: boolean;
  /** Absent means the engine's default, `true`; false refuses a submitted value. */
  writable?: boolean;
  /** The process variable read and written; the property's id when absent. */
  variable?: string;
  /** Read and written instead of the variable when set alone. */
  expression?: string;
  /** Written as `default`, an expression. */
  defaultValue?: string;
}

/**
 * List fields keep document order (constraints validate in it) and are absent
 * rather than empty.
 */
export interface FormField {
  /** Also the process variable the field binds. */
  id: string;
  type: FormFieldType;
  label?: string;
  defaultValue?: string;
  /** Read by the engine on a `date` field only. */
  datePattern?: string;
  values?: FormFieldValue[];
  constraints?: FormFieldConstraint[];
  properties?: ExtensionProperty[];
  /**
   * Serialized as the owning `operaton:formData`'s `businessKey`, naming this
   * field's id; on submit the engine skips that field's conversion and
   * validation and still stores the value.
   */
  businessKey?: true;
}

/**
 * Mirrors what BPMN can represent; the validator and importer enforce that
 * bindings appear only on a catch and that a throw has a non-empty code.
 */
export type EventDefinition =
  | {
      kind: 'error';
      /** Absent on a catch means catch-all. */
      errorCode?: string;
      codeVariable?: string;
      messageVariable?: string;
    }
  | {
      kind: 'escalation';
      /** Absent on a catch means catch-all. */
      escalationCode?: string;
      /** BPMN has no escalation message, hence no message variable. */
      codeVariable?: string;
    }
  | {
      /**
       * `waitForCompletion` is unmodeled: moddle defaults it to `true` and the
       * engine warns on any other value.
       */
      kind: 'compensation';
      /**
       * Only on a throw: compensates this activity of the throw's level
       * instead of the whole scope.
       */
      activityRef?: string;
    }
  | {
      kind: 'terminate';
    }
  | {
      kind: 'cancel';
    }
  | {
      kind: 'message';
      /**
       * Keys one root element per name. Absent only on an intermediate throw
       * or end event, because the engine never reads a thrown message's
       * reference. A catch, start or boundary always carries one.
       */
      messageName?: string;
    }
  | {
      kind: 'signal';
      signalName: string;
      /**
       * The payload settings exist only on a throw, where the engine reads
       * them off the definition element; a catch never carries them.
       */
      async?: true;
      businessKey?: string;
      inMappings?: CallVariableMapping[];
    }
  | {
      kind: 'timer';
      timerKind: TimerKind;
      /** ISO-8601 or EL, verbatim. */
      expression: string;
      /** The `<bpmn:documentation>` inside the time element. */
      expressionDocumentation?: string;
    }
  | {
      kind: 'conditional';
      condition: ConditionValue;
      conditionDocumentation?: string;
      /** Re-evaluate only on a change of this variable; compared as written. */
      variableName?: string;
      /** Kinds of change (create, update, delete) that re-evaluate; comma-separated as written. */
      variableEvents?: string;
    }
  | {
      kind: 'link';
      /**
       * The engine pairs throw and catch by name; the IR holds no reference
       * between them.
       */
      linkName: string;
    };

export type CatchEventDefinition = Extract<
  EventDefinition,
  { kind: 'message' | 'signal' | 'timer' | 'conditional' | 'link' }
>;

/**
 * Link, timer, and conditional stay out: BPMN gives none of them an end form.
 */
export type EndEventDefinition = Extract<
  EventDefinition,
  { kind: (typeof THROW_TRIGGERS | typeof END_TRIGGERS)[number] }
>;

export type EmitEventDefinition = Extract<
  EventDefinition,
  { kind: (typeof EMIT_TRIGGERS)[number] }
>;

/** The three intermediate events have no label slot and hold neither. */
export interface Named {
  name?: string;
  documentation?: string;
}

/**
 * Stored only in the non-default direction, so defaults reproduce by omission.
 */
export type JobSettings = { [K in EngineKey]?: StoredJobSetting[K] };

interface StoredJobSetting {
  asyncBefore: true;
  asyncAfter: true;
  exclusive: false;
  /** An integer or EL, verbatim. */
  jobPriority: string;
  /** The `operaton:failedJobRetryTimeCycle` body, verbatim. */
  retryCycle: string;
}

type FoundJobSettings = {
  [K in EngineKey]:
    | (StoredJobSetting[K] extends boolean ? boolean : StoredJobSetting[K])
    | undefined;
};

export function jobSettings(found: FoundJobSettings): JobSettings {
  return {
    ...(found.asyncBefore === true ? { asyncBefore: true } : {}),
    ...(found.asyncAfter === true ? { asyncAfter: true } : {}),
    ...(found.exclusive === false ? { exclusive: false } : {}),
    ...(found.jobPriority === undefined
      ? {}
      : { jobPriority: found.jobPriority }),
    ...(found.retryCycle === undefined ? {} : { retryCycle: found.retryCycle }),
  };
}

/**
 * A timer element creates two jobs: the {@link TIMER_JOB_KEYS} configure the
 * timer job, the async flags create the continuation job and stay with it.
 */
export function splitTimerJobSettings<T extends JobSettings>(
  settings: T,
): { timer: JobSettings; continuation: Omit<T, TimerJobKey> } {
  const continuation = { ...settings } as Omit<T, TimerJobKey>;
  for (const key of TIMER_JOB_KEYS) delete (continuation as JobSettings)[key];
  return {
    timer: jobSettings({
      asyncBefore: undefined,
      asyncAfter: undefined,
      exclusive: settings.exclusive,
      jobPriority: settings.jobPriority,
      retryCycle: settings.retryCycle,
    }),
    continuation,
  };
}

/**
 * Every flow node's job settings and execution listeners, gateways included.
 * The process carries its own listeners in
 * {@link BpmnProcess.executionListeners}.
 */
export interface EngineAttributes extends JobSettings {
  executionListeners?: ExecutionListener[];
}

export interface IoMapped {
  inputParameters?: IoParameter[];
  outputParameters?: IoParameter[];
}

export function ioMapped(
  inputParameters: IoParameter[],
  outputParameters: IoParameter[],
): IoMapped {
  return {
    ...(inputParameters.length > 0 ? { inputParameters } : {}),
    ...(outputParameters.length > 0 ? { outputParameters } : {}),
  };
}

/**
 * At least one of `cardinality` and `collection` is present; with both, the
 * count drives the runs. No `jobPriority`: the activity's own already prices
 * each run's job.
 */
export interface LoopCharacteristics extends Omit<JobSettings, 'jobPriority'> {
  cardinality?: string;
  cardinalityDocumentation?: string;
  /** A variable name, or an expression when it carries `${`. */
  collection?: string;
  elementVariable?: string;
  /** Written on a `bpmn:inputDataItem` named after `elementVariable`. */
  elementVariableDocumentation?: string;
  completionCondition?: string;
  completionConditionDocumentation?: string;
  /**
   * Serialized as `isSequential`; absent means parallel, the engine default.
   */
  sequential?: true;
}

export interface Repeatable {
  loop?: LoopCharacteristics;
}

export interface Activity extends Repeatable {
  /**
   * BPMN `default` on a step: the engine takes it when no other outgoing
   * route was taken, as on an inclusive gateway. On a repeated step the routes
   * leave its multi-instance body instead, and the engine fails every run with
   * `missingDefaultFlowException`, so the export refuses one there and the
   * import keeps it only for the printer, which moves it onto a fork.
   */
  defaultFlowId?: string;
}

/**
 * Shared by both write-out directions so they agree on a loop with nothing to
 * repeat over.
 */
export function repeats(
  loop: LoopCharacteristics | undefined,
): loop is LoopCharacteristics {
  return loop?.cardinality !== undefined || loop?.collection !== undefined;
}

export type SettingsCarrier = EngineAttributes &
  IoMapped & { taskListeners?: TaskListener[] };

export interface IoParameter {
  name: string;
  value: IoValue;
}

/**
 * Tagged so a value carrying two forms is unrepresentable; import refuses one.
 */
export type IoValue =
  | {
      kind: 'text';
      text: string;
    }
  | ScriptValue
  | {
      kind: 'list';
      items: IoValue[];
    }
  | {
      kind: 'map';
      entries: { key: string; value: IoValue }[];
    };

/** Operaton runs the file at `resource` in place of `code` whenever it is set. */
export interface ScriptSource {
  format: string;
  code: string;
  resource?: string;
}

export type ScriptValue = { kind: 'script' } & ScriptSource;

/**
 * A UEL body with its wrapper (`"${amount > 1000}"`), or the script Operaton
 * runs for a condition that declares a `language`. The engine trims a
 * condition's text before running it, so a script's `code` is stored trimmed.
 */
export type ConditionValue = string | ScriptValue;

/**
 * A `value` holding `${` or `#{` anywhere is written as an
 * `operaton:expression` child (the engine evaluates text around a template as
 * one string) unless `literal` is set, anything else as a `stringValue`
 * attribute.
 */
export interface FieldInjection {
  name: string;
  value: string;
  /**
   * Set only when `value` holds `${` or `#{` and the engine injects it as text
   * (a `stringValue` attribute or an `operaton:string` child).
   */
  literal?: true;
}

/**
 * `fields` exists only on the kinds whose behaviours Operaton injects fields
 * into.
 */
export type CodeBinding =
  | {
      kind: 'class';
      className: string;
      fields?: FieldInjection[];
    }
  | {
      kind: 'expression';
      expression: string;
    }
  | {
      kind: 'delegateExpression';
      expression: string;
      fields?: FieldInjection[];
    };

export type ListenerBinding = CodeBinding | ScriptValue;

export interface ExecutionListener {
  event: (typeof EXECUTION_LISTENER_EVENTS)[number];
  binding: ListenerBinding;
}

export interface TaskListener {
  event: (typeof TASK_LISTENER_EVENTS)[number];
  binding: ListenerBinding;
  /** Required when `event` is `'timeout'`, absent otherwise. */
  timer?: Extract<EventDefinition, { kind: 'timer' }>;
}

/** Shared by a user task and a start, the two owners Operaton opens a form on. */
export interface FormReference {
  formKey?: string;
  formRef?: FormRef;
}

/**
 * Operaton refuses a reference without a binding where it parses the form, on
 * a user task and the initial start. On another start it ignores the
 * reference, so the authored shape is kept: `binding` may be absent, and
 * `version` holds a version written beside a `latest` or `deployment` binding.
 */
export interface FormRef {
  key: string;
  binding?: VersionBinding;
  version?: string;
}

/**
 * A form reference opens only on the process's default start; the engine
 * ignores one anywhere else.
 */
export interface StartEvent extends EngineAttributes, FormReference, Named {
  kind: 'startEvent';
  id: string;
  formFields?: FormField[];
  /** Read only on the process's own start, never on a sub-process's. */
  formProperties?: FormProperty[];
  eventDefinition?: EventDefinition;
  /** The variable the engine writes the starting user's id into. */
  initiator?: string;
  /**
   * Stored only for a non-interrupting start; BPMN defaults to interrupting.
   */
  isInterrupting?: false;
}

export interface EndEvent extends EngineAttributes, Named {
  kind: 'endEvent';
  id: string;
  eventDefinition?: EndEventDefinition;
  /** In the event's own `operaton:inputOutput`. */
  inputParameters?: IoParameter[];
  /**
   * Always absent: Operaton refuses to deploy an end event with an output
   * parameter. Declared so code reading both lists off any mapped element
   * still compiles.
   */
  outputParameters?: never;
  /**
   * What actually sends a thrown message; without it the throw only records.
   * Serializes onto the message definition, not the event.
   */
  binding?: ServiceTaskBinding;
}

/**
 * An error has no emit form: raising one always ends its path. The parameters
 * serialize onto the event, a thrown message's binding onto its definition.
 */
export interface IntermediateThrowEvent extends EngineAttributes, IoMapped {
  kind: 'intermediateThrowEvent';
  id: string;
  eventDefinition: EmitEventDefinition;
  binding?: ServiceTaskBinding;
}

export interface IntermediateCatchEvent extends EngineAttributes, IoMapped {
  kind: 'intermediateCatchEvent';
  id: string;
  eventDefinition: CatchEventDefinition;
}

export interface UserTask
  extends EngineAttributes, IoMapped, FormReference, Activity, Named {
  kind: 'userTask';
  id: string;
  assignee?: string;
  formFields?: FormField[];
  formProperties?: FormProperty[];
  /** The engine's `operaton:property` entries, which put the task in a scope of its own. */
  variableDeclarations?: VariableDeclaration[];
  candidateGroups?: string;
  candidateUsers?: string;
  dueDate?: string;
  followUpDate?: string;
  priority?: string;
  taskListeners?: TaskListener[];
}

type DecisionResultMapping = (typeof DECISION_RESULT_MAPPINGS)[number];

export interface ErrorMapping {
  /** Resolved to a declaration name on print. */
  errorCode: string;
  /** Raw JUEL, evaluated on failure and on completion. */
  condition: string;
}

export type ServiceTaskBinding =
  | CodeBinding
  | {
      kind: 'external';
      topic: string;
      /** `operaton:taskPriority`, the worker's fetch order. */
      taskPriority?: string;
      /** Both lists keep document order and are absent rather than empty. */
      properties?: ExtensionProperty[];
      errorMappings?: ErrorMapping[];
    }
  | {
      kind: 'decision';
      decisionRef: string;
      binding?: CallableBinding;
      /** Absent means the caller's own tenant. Text or an expression. */
      tenantId?: string;
      mapDecisionResult?: DecisionResultMapping;
    }
  | {
      kind: 'builtin';
      type: BuiltinTaskType;
      fields?: FieldInjection[];
    }
  | ConnectorBinding;

/**
 * Input parameters are written into the connector's request and set no
 * variable; output parameters read its response and set process variables.
 * Both lists keep document order and are absent rather than empty.
 */
export interface ConnectorBinding {
  kind: 'connector';
  connectorId: string;
  inputParameters?: IoParameter[];
  outputParameters?: IoParameter[];
}

/**
 * The text a condition holds: the UEL body, a script's code, or the path of a
 * loaded script.
 */
export function conditionSource(condition: ConditionValue): string {
  if (typeof condition === 'string') return condition;
  return condition.code === '' && condition.resource !== undefined
    ? condition.resource
    : condition.code;
}

/** The IR side of `FIELD_BINDING_KEYS` in the language package. */
export function carriesFields(
  binding: ServiceTaskBinding | ListenerBinding,
): binding is Extract<
  ServiceTaskBinding | ListenerBinding,
  { fields?: FieldInjection[] }
> {
  return (
    binding.kind === 'class' ||
    binding.kind === 'delegateExpression' ||
    binding.kind === 'builtin'
  );
}

export interface ServiceTask
  extends EngineAttributes, IoMapped, Activity, Named {
  kind: 'serviceTask';
  id: string;
  binding: ServiceTaskBinding;
  resultVariable?: string;
  /**
   * Absent is a service task. Operaton parses all three via
   * `parseServiceTaskLike`, except a business rule task with a decision
   * binding, which only that tag may carry.
   */
  element?: 'send' | 'businessRule';
}

export interface ScriptTask
  extends EngineAttributes, IoMapped, Activity, Named, ScriptSource {
  kind: 'scriptTask';
  id: string;
  /** Canonical Operaton `scriptFormat`. */
  format: string;
  resultVariable?: string;
}

export interface Task extends EngineAttributes, IoMapped, Activity, Named {
  kind: 'task';
  id: string;
}

/**
 * Without `messageName` the engine continues it through its API, not
 * correlation.
 */
export interface ReceiveTask
  extends EngineAttributes, IoMapped, Activity, Named {
  kind: 'receiveTask';
  id: string;
  messageName?: string;
}

export interface ExclusiveGateway extends EngineAttributes, Named {
  kind: 'exclusiveGateway';
  id: string;
  defaultFlowId?: string;
}

export interface ParallelGateway extends EngineAttributes, Named {
  kind: 'parallelGateway';
  id: string;
}

export interface InclusiveGateway extends EngineAttributes, Named {
  kind: 'inclusiveGateway';
  id: string;
  defaultFlowId?: string;
}

export interface EventBasedGateway extends EngineAttributes, Named {
  kind: 'eventBasedGateway';
  id: string;
}

/**
 * Membership is the `Gateway` kind suffix; a kind spelled without it drops out
 * without a compile error.
 */
export type Gateway = Extract<FlowElement, { kind: `${string}Gateway` }>;

/** A `Record`, so a new gateway kind breaks the build here. */
const GATEWAY_KINDS: Record<Gateway['kind'], true> = {
  exclusiveGateway: true,
  parallelGateway: true,
  inclusiveGateway: true,
  eventBasedGateway: true,
};

export function isGateway(el: FlowElement): el is Gateway {
  return el.kind in GATEWAY_KINDS;
}

/** The event sub-process an `on` handler lowers to. */
export function isHandler(el: FlowElement): el is SubProcess {
  return el.kind === 'subProcess' && el.triggeredByEvent === true;
}

/**
 * Tasks, calls and embedded sub-processes: the kinds `BpmnParse` can mark
 * `isForCompensation`, and the ones that carry routes and a derived name.
 */
export function isActivity(el: FlowElement): el is Extract<
  FlowElement,
  {
    kind:
      | 'userTask'
      | 'serviceTask'
      | 'scriptTask'
      | 'task'
      | 'receiveTask'
      | 'callActivity'
      | 'subProcess';
  }
> {
  switch (el.kind) {
    case 'userTask':
    case 'serviceTask':
    case 'scriptTask':
    case 'task':
    case 'receiveTask':
    case 'callActivity':
      return true;
    case 'subProcess':
      return !isHandler(el);
    default:
      return false;
  }
}

export function gatewayDefaultFlowId(gateway: Gateway): string | undefined {
  switch (gateway.kind) {
    case 'exclusiveGateway':
    case 'inclusiveGateway':
      return gateway.defaultFlowId;
    case 'parallelGateway':
    case 'eventBasedGateway':
      return undefined;
  }
}

export interface SubProcess
  extends FlowContainer, EngineAttributes, IoMapped, Activity, Named {
  kind: 'subProcess';
  /** Set on the event sub-process an `on` lowers to. */
  triggeredByEvent?: true;
  /**
   * Absent is an embedded sub-process. Operaton runs a transaction like a
   * plain sub-process (nothing atomic, no rollback); the tag only makes the
   * engine accept a cancel end inside and a cancel boundary on it.
   */
  element?: 'transaction';
}

export type VersionBinding =
  { kind: CallBindingValue } | { kind: 'version'; version: string };

/**
 * What a call or decision step resolves its callee by: a {@link VersionBinding}
 * or the version tag the callee carries. Operaton has no tag lookup for a
 * case, and refuses it on a form reference, so those keep `VersionBinding`.
 */
export type CallableBinding =
  VersionBinding | { kind: 'versionTag'; versionTag: string };

/**
 * `target` is the receiving side: the callee for an in-mapping, the caller for
 * an out-mapping.
 */
export type CallVariableMapping =
  | { kind: 'all'; local?: true }
  | { kind: 'variable'; source: string; target: string; local?: true }
  | {
      kind: 'expression';
      sourceExpression: string;
      target: string;
      local?: true;
    };

/**
 * Runs after the declared `in`/`out` mappings, not instead of them. Not a
 * {@link CodeBinding}: no expression form and no field injection.
 */
export type CallVariableMapper =
  | { kind: 'class'; className: string }
  | { kind: 'delegateExpression'; expression: string };

/**
 * Extension children serialize as `businessKey`, `inMappings`, `outMappings` so
 * the round trip is stable.
 */
export interface CallActivity
  extends EngineAttributes, IoMapped, Activity, Named {
  kind: 'callActivity';
  id: string;
  /** The process key, or the case key when {@link calls} is `'case'`. */
  calledElement: string;
  /** Absent calls a process. */
  calls?: 'case';
  /** Absent means the engine default, latest. */
  binding?: CallableBinding;
  /** Absent means the caller's own tenant. Text or an expression. */
  tenantId?: string;
  businessKey?: string;
  mapper?: CallVariableMapper;
  inMappings?: CallVariableMapping[];
  outMappings?: CallVariableMapping[];
}

/**
 * Outgoing flow but no incoming, so `cfg-analysis.ts` wires it to the
 * container's virtual entry. A compensation boundary has no flow at all.
 */
export interface BoundaryEvent extends EngineAttributes {
  kind: 'boundaryEvent';
  id: string;
  /** BPMN requires the host in this same container. */
  attachedToRef: string;
  eventDefinition: EventDefinition;
  /**
   * Id of the activity in the same container the boundary's
   * `bpmn:association` targets; only with a compensation definition. The
   * activity has no sequence flow.
   */
  compensationHandler?: string;
  /** Stored only when non-interrupting; never with an `error` definition. */
  cancelActivity?: false;
}

export interface SequenceFlow {
  id: string;
  sourceRef: string;
  targetRef: string;
  conditionExpression?: ConditionValue;
  conditionDocumentation?: string;
  /**
   * Run in order when a token takes the flow, written as `take` listeners;
   * the engine never reads an `event` on them.
   */
  takeListeners?: ListenerBinding[];
}
