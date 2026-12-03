/**
 * BPMN 2.0 XML to IR, the inverse of `irToXml`. Diagram interchange is dropped
 * (ADR 0009); ADR 0012 sets what refuses and what warns.
 */

import {
  BUILTIN_FIELD_NAMES,
  BUILTIN_REQUIRED_FIELDS,
  CATCH_TRIGGERS,
  COMPENSATION_REACH_NOTE,
  CONDITION_TRIGGER_KEYS,
  CONDITIONAL_VARIABLE_EVENTS,
  CONDITIONAL_VARIABLE_EVENTS_LIST,
  VARIABLE_EVENTS_KEY,
  VARIABLE_NAME_KEY,
  visibleEntry,
  DECISION_RESULT_MAPPINGS,
  DUE_DATE_TEXT,
  EMIT_TRIGGERS,
  END_TRIGGERS,
  ENGINE_ID_TEXT,
  EXECUTION_LISTENER_EVENTS,
  FLOW_LISTENER_EVENT,
  EXPRESSION_ANYWHERE,
  EXPRESSION_OPEN,
  FORM_BOUND_TEXT,
  isJavaInt,
  javaTrim,
  FORM_CONSTRAINT_TYPES,
  formatPlainWordList,
  formatWordList,
  isFormConstraintName,
  ISO_DATE_ONLY_TEXT,
  isDynamicScriptPath,
  isSpellableName,
  VAR_TYPES,
  VARIABLE_DECLARATION_ATTRIBUTE_KEYS,
  declarationSourceWithoutDst,
  DECLARATION_WITHOUT_DST_NOTE,
  declarationLinkWithoutSrc,
  DECLARATION_LINK_WITHOUT_SRC_NOTE,
  isVersionNumber,
  isVersionText,
  ON_TRIGGERS,
  SCRIPT_RESOURCE_SCHEMES,
  formPropertyBoolean,
  FORM_PROPERTY_FALSE,
  FORM_PROPERTY_TRUE,
  isFenceTag,
  scriptFormatOf,
  scriptResourceScheme,
  SHELL_FLAG_FIELDS,
  SHELL_FLAG_LITERALS,
  singleTemplateBody,
  START_TRIGGERS,
  TASK_LISTENER_EVENTS,
  TEMPLATE_BODIES,
  TEMPLATE_START,
  THROW_TRIGGERS,
  TYPE_BINDING_VALUES,
  USER_TASK_VERBATIM_KEYS,
  variableEventEntries,
  withoutStringLiterals,
} from '@bpmn-script/language';
import type { BuiltinTaskType, TimerJobKey } from '@bpmn-script/language';
import { Parser } from 'saxen';
import { bareExpression, writtenBackBody } from './juel.js';
import { closure } from './cfg-analysis.js';
import { isConstantTrueBody, tokenSourcesOf } from './route-semantics.js';
import type { ParseContext } from 'saxen';
import type {
  BoundaryEvent,
  BpmnDocument,
  BpmnProcess,
  CallableBinding,
  CallActivity,
  CallVariableMapper,
  CallVariableMapping,
  EmitEventDefinition,
  EndEvent,
  EndEventDefinition,
  EngineAttributes,
  ErrorMapping,
  EventBasedGateway,
  EventDefinition,
  ExclusiveGateway,
  ExecutionListener,
  ExtensionProperty,
  FieldInjection,
  FlowContainer,
  FlowElement,
  FormField,
  FormFieldConstraint,
  FormFieldType,
  FormFieldValue,
  FormProperty,
  FormReference,
  FormRef,
  InclusiveGateway,
  IntermediateCatchEvent,
  IntermediateThrowEvent,
  IoMapped,
  IoParameter,
  IoValue,
  JobSettings,
  ListenerBinding,
  LoopCharacteristics,
  Named,
  ParallelGateway,
  ReceiveTask,
  ScriptTask,
  ScriptSource,
  ScriptValue,
  SequenceFlow,
  ServiceTask,
  ServiceTaskBinding,
  StartEvent,
  SubProcess,
  Task,
  TaskListener,
  UserTask,
  VariableDeclaration,
  VersionBinding,
} from './ir/types.js';
import {
  carriesFields,
  eachElement,
  eventIdentities,
  ioMapped,
  jobSettings,
  splitTimerJobSettings,
} from './ir/types.js';

import {
  ElementFailsEveryRunError,
  FORM_CONSTRAINT_NAME_LINES,
  HANDLER_TRIGGER_NOTE,
  MalformedDocumentError,
  oneLine,
  SERVICE_TASK_FORM_LINES,
  THROW_CODE_HELP,
  THROWN_MESSAGE_FORM_LINES,
  UnsupportedAssignmentError,
  UnsupportedCallActivityError,
  UnsupportedConditionExpressionError,
  UnsupportedConstructError,
  UnsupportedDocumentError,
  UnsupportedElementError,
  UnsupportedErrorMappingError,
  UnsupportedEventDefinitionError,
  UnsupportedEventFeatureError,
  UnsupportedExtensionFormError,
  UnsupportedFormFieldConstraintError,
  UnsupportedFormFieldTypeError,
  UnsupportedFormReferenceError,
  UnsupportedGatewayShapeError,
  UnsupportedLoopCharacteristicsError,
  UnsupportedVariableNameError,
  UnsupportedServiceTaskFormError,
  VARIABLE_NAME_RULE,
} from './errors.js';
import { humanize } from './humanize.js';
import {
  BARE_CARDINALITY,
  isElidedOnPrint,
  type PrintContainer,
  unreachableIds,
} from './ir-to-dsl.js';
import {
  conditionLabel,
  createModdle,
  EVENT_DEFINITION_TAG,
  FORM_FIELD_TYPE_TO_OPERATON,
  IMPLEMENTATION_ATTRS,
  OPERATON_NS,
  SERVICE_TASK_LIKE_TAG,
  SUB_PROCESS_LIKE_TAG,
  TIMER_KIND_TO_CHILD,
  VARIABLE_MAPPING_ATTR_BY_KIND,
} from './ir-to-xml.js';
import {
  claimDeclarationName,
  endIdOf,
  makeEndEventId,
  makeSequenceFlowId,
  claimId,
} from './synthesize-ids.js';

export type ImportWarningCategory =
  | 'extensionAttribute'
  | 'lane'
  | 'label'
  | 'unreferencedRoot'
  | 'documentation'
  | 'unmappedConstruct'
  | 'rewritten'
  | 'behaviourChanged'
  | 'carriedAsWritten';

/** Content the import dropped, rewrote, or carried as written; refusals throw instead. */
export interface ImportWarning {
  elementId: string;
  category: ImportWarningCategory;
  message: string;
  /**
   * Present, and true, when the warning reports a drop of content Operaton
   * reads when it deploys or runs the original. Independent of the category.
   */
  engineReads?: true;
}

/** Spread into a warning that reports a drop Operaton reads. */
const ENGINE_READS = { engineReads: true } as const;

const SERVICE_TASK_LIKE_OWNERS: readonly string[] = Object.values(
  SERVICE_TASK_LIKE_TAG,
);

const ACTIVITY_TAGS: readonly string[] = [
  'bpmn:Task',
  'bpmn:ManualTask',
  'bpmn:UserTask',
  ...SERVICE_TASK_LIKE_OWNERS,
  'bpmn:ReceiveTask',
  'bpmn:ScriptTask',
  ...Object.values(SUB_PROCESS_LIKE_TAG),
  'bpmn:CallActivity',
];

const GATEWAY_TAGS: readonly string[] = [
  'bpmn:ExclusiveGateway',
  'bpmn:InclusiveGateway',
  'bpmn:ParallelGateway',
  'bpmn:EventBasedGateway',
];

/**
 * Every flow node takes the job settings and `start`/`end` execution
 * listeners; `BpmnParse.parseExecutionListenersOnScope` reads them on gateways
 * too.
 */
const ENGINE_ATTRIBUTE_OWNERS: readonly string[] = [
  'bpmn:StartEvent',
  'bpmn:EndEvent',
  'bpmn:IntermediateThrowEvent',
  'bpmn:IntermediateCatchEvent',
  'bpmn:BoundaryEvent',
  ...ACTIVITY_TAGS,
  ...GATEWAY_TAGS,
];

const MULTI_INSTANCE = 'bpmn:MultiInstanceLoopCharacteristics';

/** No engine method reads a priority off the repetition element. */
const JOB_SETTING_OWNERS: readonly string[] = [
  ...ENGINE_ATTRIBUTE_OWNERS,
  MULTI_INSTANCE,
];

/**
 * A thrown message's definition goes through `parseServiceTaskLike`, so it
 * carries every implementation attribute; a catch honors none.
 */
const IMPLEMENTATION_OWNERS = [
  ...SERVICE_TASK_LIKE_OWNERS,
  'bpmn:MessageEventDefinition',
] as const;

/** Read by `parseServiceTaskLike` beside the implementation. */
const IMPLEMENTATION_EXTRA_ATTRS = [
  'taskPriority',
  'resultVariable',
  'resultVariableName',
] as const;

const IMPLEMENTATION_EXTRA_CHILDREN: readonly string[] = [
  'operaton:Field',
  'operaton:ErrorEventDefinition',
  'operaton:Connector',
];

/**
 * `parseExternalServiceTask` reads `operaton:properties` off a thrown message's
 * event element too.
 */
const THROW_EVENT_TAGS: readonly string[] = [
  'bpmn:IntermediateThrowEvent',
  'bpmn:EndEvent',
];

/**
 * Meaningful only beside a named decision, yet marked read on every business
 * rule task.
 */
const DECISION_MODIFIER_ATTRS = [
  'decisionRefBinding',
  'decisionRefVersion',
  'decisionRefVersionTag',
  'decisionRefTenantId',
  'mapDecisionResult',
] as const;

const FORM_REF_MODIFIER_ATTRS = ['formRefBinding', 'formRefVersion'] as const;

const FORM_REFERENCE_ATTRS = [
  'formKey',
  'formRef',
  ...FORM_REF_MODIFIER_ATTRS,
] as const;

type ConsumptionRow = readonly [string, readonly string[]];

/** Rows naming the same attribute add up their owners. */
function consumptionTable(
  entries: readonly ConsumptionRow[],
): ReadonlyMap<string, ReadonlySet<string>> {
  const table = new Map<string, Set<string>>();
  for (const [name, owners] of entries) {
    const set = table.get(name) ?? new Set<string>();
    owners.forEach((owner) => set.add(owner));
    table.set(name, set);
  }
  return table;
}

function ownedRows(
  names: readonly string[],
  owners: readonly string[],
): ConsumptionRow[] {
  return names.map((name): ConsumptionRow => [name, owners]);
}

/**
 * A row silences the sweep for every shape of its owner, so a name read on one
 * shape only is reported by hand. A `throw:` owner silences it on a throw
 * alone.
 */
const CONSUMED_EXTENSION_ATTRS = consumptionTable([
  ...ownedRows(
    ['asyncBefore', 'async', 'asyncAfter', 'jobPriority'],
    JOB_SETTING_OWNERS,
  ),
  ['exclusive', [...JOB_SETTING_OWNERS, 'bpmn:TimerEventDefinition']],
  ...ownedRows(
    [...USER_TASK_VERBATIM_KEYS, ...FORM_REFERENCE_ATTRS],
    ['bpmn:UserTask'],
  ),
  ...ownedRows(FORM_REFERENCE_ATTRS, ['bpmn:StartEvent']),
  ...ownedRows(IMPLEMENTATION_ATTRS, IMPLEMENTATION_OWNERS),
  ...ownedRows(
    ['type', ...VARIABLE_DECLARATION_ATTRIBUTE_KEYS],
    ['bpmn:Property'],
  ),
  ['taskPriority', IMPLEMENTATION_OWNERS],
  ['resultVariable', [...IMPLEMENTATION_OWNERS, 'bpmn:ScriptTask']],
  ['resultVariableName', [...IMPLEMENTATION_OWNERS, 'bpmn:ScriptTask']],
  ['resource', ['bpmn:ScriptTask', 'bpmn:FormalExpression']],
  ...ownedRows(
    ['decisionRef', ...DECISION_MODIFIER_ATTRS],
    ['bpmn:BusinessRuleTask'],
  ),
  ...ownedRows(
    [
      'calledElementBinding',
      'calledElementVersion',
      'calledElementVersionTag',
      'calledElementTenantId',
      'caseRef',
      'caseBinding',
      'caseVersion',
      'caseTenantId',
      ...Object.values(VARIABLE_MAPPING_ATTR_BY_KIND),
    ],
    ['bpmn:CallActivity'],
  ),
  ...ownedRows(['collection', 'elementVariable'], [MULTI_INSTANCE]),
  ...ownedRows(
    [
      'versionTag',
      'historyTimeToLive',
      'candidateStarterUsers',
      'candidateStarterGroups',
      'isStartableInTasklist',
      'jobPriority',
      'taskPriority',
    ],
    ['bpmn:Process'],
  ),
  ['initiator', ['bpmn:StartEvent']],
  ...ownedRows(CONDITION_TRIGGER_KEYS, ['bpmn:ConditionalEventDefinition']),
  ['errorCodeVariable', ['bpmn:ErrorEventDefinition']],
  ['errorMessageVariable', ['bpmn:ErrorEventDefinition']],
  ['escalationCodeVariable', ['bpmn:EscalationEventDefinition']],
  ['errorMessage', ['bpmn:Error']],
  ['async', ['throw:bpmn:SignalEventDefinition']],
]);

const CONSUMED_EXTENSION_ELEMENTS = consumptionTable([
  ['operaton:FormData', ['bpmn:StartEvent', 'bpmn:UserTask']],
  ['operaton:FormProperty', ['initial:bpmn:StartEvent', 'bpmn:UserTask']],
  ['operaton:FailedJobRetryTimeCycle', JOB_SETTING_OWNERS],
  ['operaton:In', ['bpmn:CallActivity', 'throw:bpmn:SignalEventDefinition']],
  ['operaton:Out', ['bpmn:CallActivity']],
  // A link throw and a link catch report theirs by hand.
  [
    'operaton:InputOutput',
    [
      ...ACTIVITY_TAGS,
      'bpmn:IntermediateThrowEvent',
      'bpmn:IntermediateCatchEvent',
      'bpmn:EndEvent',
    ],
  ],
  [
    'operaton:ExecutionListener',
    [...ENGINE_ATTRIBUTE_OWNERS, 'bpmn:Process', 'bpmn:SequenceFlow'],
  ],
  ['operaton:TaskListener', ['bpmn:UserTask']],
  ['operaton:Field', IMPLEMENTATION_OWNERS],
  ['operaton:Properties', [...SERVICE_TASK_LIKE_OWNERS, ...THROW_EVENT_TAGS]],
  ['operaton:ErrorEventDefinition', IMPLEMENTATION_OWNERS],
  ['operaton:PotentialStarter', ['bpmn:Process']],
  ['operaton:Connector', IMPLEMENTATION_OWNERS],
]);

/**
 * A `$type` missing here is reported whole. Keys are paths from
 * `bpmn:ExtensionElements`; a qualified row beats the bare `$type` (a task's
 * `operaton:property` is keyed by `name`, a form field's by `id`).
 */
const CONSUMED_CHILD_ATTRS = consumptionTable([
  // Read when it names a field; a dangling one is reported by hand.
  ['operaton:FormData', ['businessKey']],
  ['operaton:PotentialStarter', []],
  [
    'operaton:FormField',
    ['id', 'label', 'type', 'defaultValue', 'datePattern'],
  ],
  ['operaton:FormField/operaton:Value', ['id', 'name']],
  [
    'operaton:FormProperty',
    [
      'id',
      'name',
      'type',
      'required',
      'readable',
      'writable',
      'variable',
      'expression',
      'datePattern',
      'default',
    ],
  ],
  ['operaton:FormProperty/operaton:Value', ['id', 'name']],
  ['operaton:Properties', []],
  ['operaton:Property', ['id', 'value']],
  ['bpmn:ExtensionElements/operaton:Properties', []],
  [
    'bpmn:ExtensionElements/operaton:Properties/operaton:Property',
    ['name', 'value'],
  ],
  [
    'operaton:ErrorEventDefinition',
    [
      'id',
      'errorRef',
      'expression',
      'errorCodeVariable',
      'errorMessageVariable',
    ],
  ],
  ['operaton:Validation', []],
  ['operaton:Constraint', ['name', 'config']],
  ['operaton:FailedJobRetryTimeCycle', []],
  [
    'operaton:In',
    [
      'source',
      'sourceExpression',
      'variables',
      'target',
      'businessKey',
      'local',
    ],
  ],
  [
    'operaton:Out',
    ['source', 'sourceExpression', 'variables', 'target', 'local'],
  ],
  ['operaton:Connector', []],
  ['operaton:InputOutput', []],
  ['operaton:InputParameter', ['name']],
  ['operaton:OutputParameter', ['name']],
  ['operaton:List', []],
  ['operaton:Map', []],
  ['operaton:Entry', ['key']],
  ['operaton:Value', []],
  ['operaton:Script', ['scriptFormat', 'resource']],
  [
    'operaton:ExecutionListener',
    ['event', 'class', 'expression', 'delegateExpression'],
  ],
  // `id` keys a timeout listener's timer job and the export mints one, so it
  // drops without a warning.
  [
    'operaton:TaskListener',
    ['id', 'event', 'class', 'expression', 'delegateExpression'],
  ],
  ['operaton:Field', ['name', 'stringValue']],
]);

/** Tried in order; the first one read names the child in a warning. */
const CHILD_IDENTITY_ATTRS = [
  'name',
  'key',
  'event',
  'id',
  'source',
  'sourceExpression',
] as const;

function isConsumedHere(
  table: ReadonlyMap<string, ReadonlySet<string>>,
  ownerType: string,
  name: string,
  qualifier?: string,
): boolean {
  const owners = table.get(name);
  return (
    owners !== undefined &&
    (owners.has(ownerType) ||
      (qualifier !== undefined && owners.has(`${qualifier}:${ownerType}`)))
  );
}

/** Leaves out every undefined value, so an absent setting writes no key. */
function defined<T extends object>(
  props: T,
): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(
    Object.entries(props).filter(([, value]) => value !== undefined),
  ) as { [K in keyof T]?: Exclude<T[K], undefined> };
}

function invert<K extends string, V extends string>(
  map: Readonly<Record<K, V>>,
): Readonly<Record<V, K>> {
  return Object.fromEntries(
    Object.entries(map).map(([key, value]) => [value, key]),
  ) as Record<V, K>;
}

const OPERATON_TO_FORM_FIELD_TYPE: Readonly<Record<string, FormFieldType>> =
  invert(FORM_FIELD_TYPE_TO_OPERATON);

/**
 * What Operaton reads off an owner whose IR node has no slot for it, with the
 * reader. A `throw:`/`initial:` prefix limits a key to a throw or the process's
 * own start. A key is the owner's type and the path of child types down to the
 * setting, so one child type can read differently under each owner.
 */
const ENGINE_READS_ELSEWHERE: ReadonlyMap<string, string> = new Map<
  string,
  string
>([
  [
    'initial:bpmn:StartEvent/formHandlerClass',
    "reads it on the process's own start",
  ],
  [
    'bpmn:UserTask/formHandlerClass',
    'reads it as the class that handles the task form',
  ],
]);

const IMPORTED_FLOW_NOTE =
  'note: BPMNscript imports the executable flow and the engine settings on ' +
  'its steps, and nothing declared or drawn beside it';

interface ModdleElement {
  readonly $type: string;
  readonly id?: string;
  readonly $attrs: Record<string, string | undefined>;
  readonly $parent?: ModdleElement;
  readonly $descriptor?: {
    readonly properties?: readonly ModdlePropertyDescriptor[];
  };
  get(name: string): unknown;
  set(name: string, value: unknown): void;
  $instanceOf(type: string): boolean;
}

/** `name` is the storage key, `ns.name` the form `get()` accepts. */
interface ModdlePropertyDescriptor {
  readonly name: string;
  readonly isAttr?: boolean;
  readonly isBody?: boolean;
  /** Filled in from the other end, not content of its own. */
  readonly isReference?: boolean;
  readonly ns?: {
    readonly name: string;
    readonly prefix?: string;
    readonly localName: string;
  };
}

/**
 * Reference text moddle dropped for naming no element; Operaton may read it as
 * a variable name.
 */
const UNRESOLVED_REFS = new WeakMap<ModdleElement, Map<string, string>>();

/** The unresolved references whose prefix no `xmlns:` declaration binds. */
const UNDECLARED_PREFIX_REFS = new WeakMap<
  ModdleElement,
  Map<string, string>
>();

/**
 * A prefix counts as declared when any element declares it, so a declaration
 * scoped elsewhere in the document leaves the reference a warning.
 */
function recordUnresolvedRefs(
  moddleWarnings: readonly ModdleWarning[],
  xml: string,
  root: ModdleElement,
): void {
  const declared = new Set(
    Array.from(xml.matchAll(/\sxmlns:([^\s=]+)\s*=/g), (m) => m[1]),
  );
  const resolveQname = qnameResolver(root);
  for (const warning of moddleWarnings) {
    const { message, element, property, value } = warning;
    if (message?.startsWith('unresolved reference') !== true) continue;
    if (element === undefined || property === undefined) continue;
    if (value === undefined) continue;
    if (resolveQname(element, property, value)) continue;
    const byProperty =
      UNRESOLVED_REFS.get(element) ?? new Map<string, string>();
    byProperty.set(property, value);
    UNRESOLVED_REFS.set(element, byProperty);

    const colon = value.indexOf(':');
    if (colon <= 0 || declared.has(value.slice(0, colon))) continue;
    const undeclared =
      UNDECLARED_PREFIX_REFS.get(element) ?? new Map<string, string>();
    undeclared.set(property, value);
    UNDECLARED_PREFIX_REFS.set(element, undeclared);
  }
}

/** The references the engine resolves as qualified names, and where it reads them. */
const QNAME_REFS: ReadonlyMap<
  string,
  { rootType: string; owners: readonly string[] }
> = new Map([
  [
    'bpmn:messageRef',
    {
      rootType: 'bpmn:Message',
      owners: ['bpmn:MessageEventDefinition', 'bpmn:ReceiveTask'],
    },
  ],
  [
    'bpmn:signalRef',
    { rootType: 'bpmn:Signal', owners: ['bpmn:SignalEventDefinition'] },
  ],
]);

/**
 * The engine keys each message and signal by `targetNamespace:id` and swaps
 * the prefix of a qualified reference for the namespace the definitions
 * element binds it to, `null` for none. moddle matches a reference by its
 * whole text, so `tns:Msg` stays unresolved until it is pointed at the root
 * the engine would find.
 */
function qnameResolver(root: ModdleElement): QnameResolver {
  const targetNamespace = (root.get('targetNamespace') as string) ?? 'null';
  const prefixes = new Map<string, string>();
  for (const [attr, uri] of Object.entries(root.$attrs)) {
    if (attr.startsWith('xmlns:') && uri !== undefined) {
      prefixes.set(attr.slice(6), uri);
    }
  }
  const byKey = new Map<string, ModdleElement>();
  for (const rootEl of root.get('rootElements') as ModdleElement[]) {
    byKey.set(`${rootEl.$type}|${targetNamespace}:${rootEl.id}`, rootEl);
  }
  return (element, property, value) => {
    const colon = value.indexOf(':');
    const target = QNAME_REFS.get(property);
    if (colon < 0 || target === undefined) return false;
    if (!target.owners.includes(element.$type)) return false;
    const namespace = prefixes.get(value.slice(0, colon)) ?? 'null';
    const found = byKey.get(
      `${target.rootType}|${namespace}:${value.slice(colon + 1)}`,
    );
    if (found === undefined) return false;
    element.set(property.slice(property.indexOf(':') + 1), found);
    return true;
  };
}

type QnameResolver = (
  element: ModdleElement,
  property: string,
  value: string,
) => boolean;

function unresolvedRef(el: ModdleElement, name: string): string | undefined {
  return UNRESOLVED_REFS.get(el)?.get(`bpmn:${name}`);
}

const CAMUNDA_NS = 'http://camunda.org/schema/1.0/bpmn';
/** The same URI inside a documentation body or a script is text. */
const CAMUNDA_XMLNS = new RegExp(
  `(xmlns(?::[\\w.-]+)?\\s*=\\s*)(["'])${CAMUNDA_NS.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}\\2`,
  'g',
);

export const CAMUNDA_ALIAS_MESSAGE =
  "the file's 'camunda' namespace was read as the 'operaton' namespace\n" +
  "note: Operaton falls back to the 'camunda' URI wherever the 'operaton' " +
  "spelling is absent, and the rebuilt document carries 'operaton:' alone";

export const shadowedSpellingMessage = (
  ownerId: string,
  names: readonly string[],
): string =>
  `${formatPlainWordList(
    names.map((name) => `'${name}'`),
    'and',
  )} on '${ownerId}' ${names.length === 1 ? 'was' : 'were'} not imported\n` +
  "note: the engine reads the 'operaton:' spelling beside " +
  `${names.length === 1 ? 'it' : 'them'} and ignores the 'camunda:' one`;

/**
 * Children `BpmnParse` reads by tag alone, whatever their namespace, so both
 * spellings run: every child of a list, a map entry or a parameter
 * (`BpmnParseUtil.parseNestedParamValueProvider`), a map's `entry`, and an
 * external task's `errorEventDefinition`.
 */
const ANY_NAMESPACE_PARENTS = new Set([
  'list',
  'entry',
  'inputParameter',
  'outputParameter',
]);
const ANY_NAMESPACE_CHILD: Readonly<Record<string, string>> = {
  map: 'entry',
  extensionElements: 'errorEventDefinition',
};

interface ShadowedSpelling {
  start: number;
  end: number;
  ownerId: string | undefined;
  name: string;
}

interface OpenElement {
  readonly ns: ReadonlyMap<string, string>;
  readonly uri: string | undefined;
  readonly local: string;
  readonly ownerId: string | undefined;
  readonly start?: number;
  readonly children: {
    uri?: string;
    local: string;
    range?: ShadowedSpelling;
  }[];
}

/**
 * `Element.attributeNS`, `elementNS` and `elementsNS` look under the operaton
 * URI first and under the camunda URI only when that finds nothing, per
 * attribute name on one element and per child tag name under one parent. The
 * camunda spellings they never reach are cut from the text before the URI
 * swap merges the two namespaces, so the import reads what the engine runs.
 */
function cutShadowedCamundaSpellings(xml: string): {
  xml: string;
  shadowed: readonly ShadowedSpelling[];
} {
  if (!xml.includes(CAMUNDA_NS) || !xml.includes(OPERATON_NS)) {
    return { xml, shadowed: [] };
  }
  let lineStarts: number[] | undefined;
  // saxen's getContext rescans from the start of the text, so this
  // is quadratic in the camunda: elements of a document declaring both URIs.
  const offsetOf = (getContext: () => ParseContext): number => {
    lineStarts ??= [
      0,
      ...Array.from(xml.matchAll(/\r\n|\r|\n/g), (m) => m.index + m[0].length),
    ];
    const { line, column } = getContext();
    return lineStarts[line]! + column;
  };

  const shadowed: ShadowedSpelling[] = [];
  const stack: OpenElement[] = [];
  const parser = new Parser();
  parser.on(
    'openTag',
    (elementName, getAttrs, _decodeEntities, _selfClosing, getContext) => {
      const parent = stack.at(-1);
      const attrs = getAttrs();
      const ns = new Map(parent?.ns);
      for (const [key, value] of Object.entries(attrs)) {
        if (key === 'xmlns') ns.set('', value);
        else if (key.startsWith('xmlns:')) ns.set(key.slice(6), value);
      }
      const colon = elementName.indexOf(':');
      const uri = ns.get(colon < 0 ? '' : elementName.slice(0, colon));
      const ownerId = attrs['id'] ?? parent?.ownerId;

      const byUri = (wanted: string): Map<string, string> =>
        new Map(
          Object.keys(attrs)
            .filter((key) => !key.startsWith('xmlns') && key.includes(':'))
            .filter((key) => ns.get(key.slice(0, key.indexOf(':'))) === wanted)
            .map((key) => [localNameOf(key), key]),
        );
      const operatonAttrs = byUri(OPERATON_NS);
      const ignoredAttrs = [...byUri(CAMUNDA_NS)]
        .filter(([local]) => operatonAttrs.has(local))
        .map(([, key]) => key);
      const start =
        uri === CAMUNDA_NS || ignoredAttrs.length > 0
          ? offsetOf(getContext)
          : undefined;
      if (ignoredAttrs.length > 0) {
        const attribute = /\s+([^\s=]+)\s*=\s*(?:"[^"]*"|'[^']*')/y;
        const text = getContext().data;
        attribute.lastIndex = text.search(/[\s/>]/);
        for (let m; (m = attribute.exec(text)) !== null;) {
          if (!ignoredAttrs.includes(m[1]!)) continue;
          shadowed.push({
            start: start! + m.index,
            end: start! + attribute.lastIndex,
            ownerId,
            name: m[1]!,
          });
        }
      }
      stack.push({
        ns,
        uri,
        local: localNameOf(elementName),
        ownerId,
        start,
        children: [],
      });
    },
  );
  parser.on(
    'closeTag',
    (elementName, _decodeEntities, selfClosing, getContext) => {
      const el = stack.pop()!;
      const parent = stack.at(-1);
      parent?.children.push({
        uri: el.uri,
        local: el.local,
        range:
          el.start === undefined
            ? undefined
            : {
                start: el.start,
                end: selfClosing
                  ? el.start + getContext().data.length
                  : offsetOf(getContext) + getContext().data.length,
                ownerId: parent.ownerId,
                name: `<${elementName}>`,
              },
      });
      if (ANY_NAMESPACE_PARENTS.has(el.local)) return;
      const operatonTags = new Set(
        el.children.filter((c) => c.uri === OPERATON_NS).map((c) => c.local),
      );
      for (const child of el.children) {
        if (child.uri !== CAMUNDA_NS || !operatonTags.has(child.local))
          continue;
        if (ANY_NAMESPACE_CHILD[el.local] === child.local) continue;
        shadowed.push(child.range!);
      }
    },
  );
  try {
    parser.parse(xml);
  } catch {
    // Malformed XML: cut nothing, so moddle reports the parse error as it
    // does for a document declaring one URI.
    return { xml, shadowed: [] };
  }

  // A spelling inside one already cut goes with it and needs no warning.
  const cut: ShadowedSpelling[] = [];
  let kept = '';
  let from = 0;
  for (const s of shadowed.sort((a, b) => a.start - b.start)) {
    if (s.start < from) continue;
    cut.push(s);
    kept += xml.slice(from, s.start);
    from = s.end;
  }
  return { xml: kept + xml.slice(from), shadowed: cut };
}

function warnShadowedSpellings(
  shadowed: readonly ShadowedSpelling[],
  processId: string,
  warnings: ImportWarning[],
): void {
  const byOwner = Map.groupBy(shadowed, (s) => s.ownerId ?? processId);
  for (const [ownerId, spellings] of byOwner) {
    const names = [...new Set(spellings.map((s) => s.name))];
    warnings.push({
      elementId: ownerId,
      category: 'extensionAttribute',
      message: shadowedSpellingMessage(ownerId, names),
    });
  }
}

export async function xmlToIr(
  xml: string,
): Promise<{ processes: BpmnDocument; warnings: ImportWarning[] }> {
  const minted = new Map<string, string>();
  try {
    return await importDocument(xml, minted);
  } catch (e) {
    throw e instanceof UnsupportedConstructError
      ? withoutMintedIds(e, minted)
      : e;
  }
}

/**
 * A refusal leaves no script behind, so an id the import minted names nothing
 * the author can find: every field and message naming one describes the
 * element instead.
 */
function withoutMintedIds(
  error: UnsupportedConstructError,
  minted: ReadonlyMap<string, string>,
): UnsupportedConstructError {
  const fields = error as unknown as Record<string, unknown>;
  for (const key of Object.getOwnPropertyNames(error)) {
    const value = fields[key];
    if (typeof value !== 'string') continue;
    fields[key] = minted.has(value)
      ? undefined
      : [...minted].reduce(
          (text, [id, element]) => text.replaceAll(`'${id}'`, `(${element})`),
          value,
        );
  }
  return error;
}

async function importDocument(
  xml: string,
  minted: Map<string, string>,
): Promise<{ processes: BpmnDocument; warnings: ImportWarning[] }> {
  const moddle = createModdle();
  // XML 1.0 section 2.11: a processor turns CRLF and a lone CR into LF before
  // parsing, and Operaton's SAX parser does, so script code, text and
  // documentation reach the engine without a literal CR. A `&#13;` reference
  // is not a line end and stays.
  xml = xml.replace(/\r\n?/g, '\n');
  refuseDocumentShapes(xml);

  // Operaton reads `camunda:` as `operaton:`. moddle binds prefixes by URI, so
  // rewriting the declared URI (never the prefix, which can recur in attribute
  // values) retypes every node.
  const { xml: engineRead, shadowed } = cutShadowedCamundaSpellings(xml);
  const normalizedXml = engineRead.replace(
    CAMUNDA_XMLNS,
    `$1$2${OPERATON_NS}$2`,
  );
  const camundaRead = normalizedXml !== engineRead;

  // moddle reports "unparsable content" only for undeclared `operaton:`
  // elements.
  const parsed = await moddle.fromXML(normalizedXml).catch((err: Error) => {
    throw new MalformedDocumentError(err.message);
  });
  const { rootElement, elementsById } = parsed;
  const moddleWarnings = (parsed.warnings ?? []) as ModdleWarning[];

  const root = rootElement as ModdleElement;
  if (root.$type !== 'bpmn:Definitions') {
    throw new MalformedDocumentError(
      `expected the root element 'bpmn:Definitions', got '${root.$type}'`,
    );
  }

  refuseDroppedIds(moddleWarnings);
  refuseUndeployableIds(Object.keys(elementsById));
  refuseImports(root);
  nameAnonymousElements(root, new Set(Object.keys(elementsById)), minted);

  const rootElements = root.get('rootElements') as ModdleElement[];
  const warnings: ImportWarning[] = [];
  const processEls = selectProcesses(rootElements, warnings);

  recordUnresolvedRefs(moddleWarnings, normalizedXml, root);
  const recoveredPositions = recordDroppedConditions(root, normalizedXml);

  const [firstEl, ...laterEls] = processEls;
  const mapped: BpmnDocument = [
    mapProcess(firstEl, warnings),
    ...laterEls.map((el) => mapProcess(el, warnings)),
  ];
  // Warnings about the document as a whole fall back to the first process.
  const fallbackId = mapped[0].id;

  if (camundaRead) {
    warnings.push({
      elementId: fallbackId,
      category: 'rewritten',
      message: CAMUNDA_ALIAS_MESSAGE,
    });
  }
  warnShadowedSpellings(shadowed, fallbackId, warnings);

  // An error and an escalation declaration share one name scope.
  const declaredNames = new Set<string>();
  const thrown = thrownErrorRoots(parsed.references);
  const errorDecls = readCodeDecls(
    rootElements.filter((e) => e.$type === 'bpmn:Error'),
    'error',
    declaredNames,
    thrown,
    warnings,
  );
  const escalationDecls = readCodeDecls(
    rootElements.filter((e) => e.$type === 'bpmn:Escalation'),
    'escalation',
    declaredNames,
    thrown,
    warnings,
  );
  const processes = withCodeDecls(mapped, errorDecls, escalationDecls);
  warnCollaborationDrops(rootElements, processEls, warnings);
  const signalRoots = rootElements.filter((e) => e.$type === 'bpmn:Signal');
  refuseDuplicateSignalNames(signalRoots);
  refuseSharedMessageStarts(processes);
  refuseDuplicateLinkCatches(processes);
  warnUnreferencedRoots(
    rootElements.filter((e) => e.$type === 'bpmn:Message'),
    signalRoots,
    processes,
    warnings,
  );

  const documentId = root.id ?? fallbackId;
  collectExtensionDrops(root, documentId, warnings);
  collectUnmappedBpmnDrops(root, documentId, warnings);
  warnDocumentationDrop(root, documentId, 'the definitions root', warnings);
  const reportedRootIds = collectRootDrops(rootElements, fallbackId, warnings);

  collectUnparsableResidualDrops(
    moddleWarnings,
    normalizedXml,
    fallbackId,
    warnings,
    reportedRootIds,
    recoveredPositions,
  );
  return { processes, warnings };
}

/** Every other entity needs a DOCTYPE. */
const UNDEFINED_ENTITY = /&(?!(?:amp|lt|gt|quot|apos);)[A-Za-z][\w.-]*;/;

/**
 * What the engine's XML parse refuses before `BpmnParse` runs. Comments and
 * CDATA go first: a script body may hold `&name;` or `<!DOCTYPE`. Booleans are
 * checked on raw text because moddle coerces them.
 */
function refuseDocumentShapes(xml: string): void {
  const text = xml.replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  if (/<!DOCTYPE/i.test(text)) {
    throw new UnsupportedDocumentError(
      "it carries a '<!DOCTYPE>' declaration",
      'note: Operaton refuses to deploy a document with a DOCTYPE unless XXE ' +
        'processing is enabled, and BPMNscript does not expand its entities',
    );
  }
  const entity = UNDEFINED_ENTITY.exec(text);
  if (entity !== null) {
    throw new UnsupportedDocumentError(
      `it references the entity '${entity[0]}'`,
      "note: XML does not predefine it and no DOCTYPE declares it, so Operaton's parse fails on it, where BPMNscript would keep it as literal text",
    );
  }
  for (const [, name, , value] of text.matchAll(
    /<[^<>]*?\s(isSequential|triggeredByEvent)\s*=\s*(["'])(.*?)\2/g,
  )) {
    if (value === 'true' || value === 'false') continue;
    throw new UnsupportedDocumentError(
      `${name} is '${value}', which is neither 'true' nor 'false'`,
      `note: BPMNscript reads the schema's boolean, and Operaton validates every file against 'BPMN20.xsd', which types '${name}' as 'xsd:boolean', so it refuses the deployment`,
    );
  }
}

/**
 * moddle drops an element with a repeated or non-ASCII id. The engine refuses a
 * duplicate `xs:ID` but deploys a non-ASCII NCName this tool cannot read.
 */
function refuseDroppedIds(moddleWarnings: readonly ModdleWarning[]): void {
  for (const warning of moddleWarnings) {
    const match = /nested error: (duplicate|illegal) ID <([^>]+)>/.exec(
      String(warning.message ?? ''),
    );
    if (match === null) continue;
    const [, kind, id] = match;
    throw kind === 'duplicate'
      ? new UnsupportedDocumentError(
          `the id '${id}' is written on two elements`,
          "note: Operaton validates every file against 'BPMN20.xsd' and refuses a duplicate 'xs:ID'",
        )
      : new UnsupportedDocumentError(
          `the id '${id}' is outside what BPMNscript reads`,
          "note: the schema admits any letter, and BPMNscript reads ASCII letters, digits, '_', '-' and '.', starting with a letter or '_'",
          'help: rename it',
        );
  }
}

/** moddle reads a `prefix:` id as a QName, which `xsd:ID` refuses. */
function refuseUndeployableIds(ids: readonly string[]): void {
  const id = ids.find((candidate) => !ENGINE_ID_TEXT.test(candidate));
  if (id === undefined) return;
  throw new UnsupportedDocumentError(
    `the id '${id}' is not an id Operaton deploys`,
    "note: Operaton validates every file against 'BPMN20.xsd', which types an id as 'xs:ID', and an 'xs:ID' holds no ':'",
    'help: rename it',
  );
}

/**
 * `BpmnParse.parseImports` fails on every `importType` but WSDL, and on WSDL
 * without `CxfWSDLImporter`.
 */
function refuseImports(root: ModdleElement): void {
  const [theImport] = root.get('imports') as ModdleElement[];
  if (theImport === undefined) return;
  throw new UnsupportedDocumentError(
    `it declares a 'bpmn:import' of type '${readString(theImport, 'importType') ?? ''}'`,
    'note: Operaton fails the deployment on every import type but WSDL, and ' +
      "on WSDL unless the engine's WSDL importer is on the classpath",
  );
}

type ProcessElements = readonly [ModdleElement, ...ModdleElement[]];

/**
 * `BpmnParse.parseProcessDefinitions` deploys every process marked
 * `isExecutable="true"`, each as its own definition. A lone process without
 * the mark imports too, and `mapProcess` says what that changes.
 */
function selectProcesses(
  rootElements: ModdleElement[],
  warnings: ImportWarning[],
): ProcessElements {
  const processes = rootElements.filter((e) => e.$type === 'bpmn:Process');
  const [firstProcess] = processes;
  if (firstProcess === undefined) {
    throw new UnsupportedDocumentError("it holds no 'bpmn:process'");
  }
  const [first, ...later] = processes.filter(
    (p) => p.get('isExecutable') === true,
  );
  if (first === undefined) {
    if (processes.length > 1) {
      throw new UnsupportedDocumentError(
        `none of its ${processes.length} processes is marked 'isExecutable="true"'`,
        'note: Operaton deploys none of them in a new deployment',
      );
    }
    return [firstProcess];
  }
  const selected: ProcessElements = [first, ...later];
  for (const skipped of processes) {
    if (selected.includes(skipped)) continue;
    warnings.push({
      elementId: skipped.id ?? first.id ?? '',
      category: 'unmappedConstruct',
      message:
        `process '${skipped.id}' is not marked executable and was not imported\n` +
        'note: Operaton does not deploy it either',
    });
  }
  return selected;
}

/**
 * No engine method reads a participant or a message flow, so a collaboration is
 * diagram data. A rebuild of several processes draws one pool per process,
 * named like the process or, for a nameless one, after its id, so a pool it
 * redraws as written needs no warning.
 */
function warnCollaborationDrops(
  rootElements: ModdleElement[],
  processEls: ProcessElements,
  warnings: ImportWarning[],
): void {
  const pooled = processEls.length > 1;
  for (const collab of rootElements) {
    if (collab.$type !== 'bpmn:Collaboration') continue;
    const collabId = collab.id ?? processEls[0].id ?? '';
    for (const p of collab.get('participants') as ModdleElement[]) {
      const id = p.id ?? collabId;
      const ref = getEl(p, 'processRef');
      const poolName = readString(p, 'name');
      const imported =
        ref !== undefined && processEls.includes(ref) ? ref : undefined;
      if (
        pooled &&
        imported !== undefined &&
        (poolName === undefined ||
          poolName ===
            (readString(imported, 'name') ?? humanize(requireId(imported))))
      ) {
        continue;
      }
      const rebuilt =
        imported === undefined
          ? ref === undefined
            ? 'it refers to no process this document holds'
            : `it refers to process '${ref.id}', which was not imported`
          : pooled
            ? `the rebuilt pool around process '${imported.id}' is named after the process`
            : `the rebuilt document draws process '${imported.id}' without a pool`;
      warnings.push({
        elementId: id,
        category: 'unmappedConstruct',
        message:
          `pool ${poolName === undefined ? '' : `'${poolName}' `}(${id}) was not imported\n` +
          `note: Operaton reads a pool for the diagram alone, and ${rebuilt}`,
      });
    }
    for (const flow of collab.get('messageFlows') as ModdleElement[]) {
      const id = flow.id ?? collabId;
      const end = (name: string): string =>
        getEl(flow, name)?.id ?? unresolvedRef(flow, name) ?? '?';
      warnings.push({
        elementId: id,
        category: 'unmappedConstruct',
        message:
          `message flow '${id}' from '${end('sourceRef')}' to ` +
          `'${end('targetRef')}' was not imported\n` +
          'note: Operaton reads no message flow, so the process runs the same without it',
      });
    }
    collectUnmappedBpmnDrops(collab, collabId, warnings);
  }
}

function refuseDuplicateSignalNames(signalRoots: ModdleElement[]): void {
  const byName = new Map<string, string>();
  for (const root of signalRoots) {
    const name = readString(root, 'name');
    if (name === undefined) continue;
    const rootId = requireId(root);
    const prior = byName.get(name);
    if (prior !== undefined) {
      throw new UnsupportedEventFeatureError(
        rootId,
        `signal roots '${prior}' and '${rootId}' both declare the name '${name}'`,
        'note: Operaton fails the deployment on a duplicate signal name',
        'help: leave one root per signal name',
      );
    }
    byName.set(name, rootId);
  }
}

/**
 * Each process deploys its message starts as subscriptions, and
 * `BpmnDeployer.addMessageStartEventSubscription` fails on one whose name an
 * earlier definition of the same deployment holds. Inside one process the
 * parse already fails on the second.
 */
function refuseSharedMessageStarts(processes: BpmnDocument): void {
  const starters = new Map<string, string>();
  for (const process of processes) {
    const names = new Map<string, string>();
    for (const el of process.flowElements) {
      if (el.kind !== 'startEvent' || el.eventDefinition?.kind !== 'message') {
        continue;
      }
      const name = el.eventDefinition.messageName;
      if (name === undefined) continue;
      const prior = names.get(name);
      if (prior !== undefined) {
        throw new UnsupportedEventFeatureError(
          el.id,
          `starts '${prior}' and '${el.id}' of process '${process.id}' both start on message '${name}'`,
          'note: Operaton fails the deployment on a second message subscription of one name in one scope',
        );
      }
      names.set(name, el.id);
    }
    for (const [name, startId] of names) {
      const prior = starters.get(name);
      if (prior !== undefined) {
        throw new UnsupportedEventFeatureError(
          startId,
          `processes '${prior}' and '${process.id}' both start on message '${name}'`,
          'note: Operaton fails the deployment on a second message start of one name',
        );
      }
    }
    for (const name of names.keys()) starters.set(name, process.id);
  }
}

/** `BpmnParse` keeps its link targets for the whole file, every process included. */
function refuseDuplicateLinkCatches(processes: BpmnDocument): void {
  const catches = new Map<string, string>();
  for (const el of processes.flatMap((process) => [...eachElement(process)])) {
    if (
      el.kind !== 'intermediateCatchEvent' ||
      el.eventDefinition.kind !== 'link'
    ) {
      continue;
    }
    const name = el.eventDefinition.linkName;
    const prior = catches.get(name);
    if (prior !== undefined) {
      throw new UnsupportedEventFeatureError(
        el.id,
        `link catches '${prior}' and '${el.id}' both catch link '${name}'`,
        'note: Operaton fails the deployment on a second catch of one link name in a file',
      );
    }
    catches.set(name, el.id);
  }
}

type CodeDecl = NonNullable<BpmnProcess['errorDecls']>[number];

/**
 * The ids of the error roots an error end event refers to, the one place the
 * engine reads a root's message (`ErrorEndEventActivityBehavior`); a catch
 * keeps the code alone. moddle records every `errorRef` it resolves.
 */
function thrownErrorRoots(references: readonly unknown[]): Set<string> {
  return new Set(
    (
      references as ReadonlyArray<{
        element: ModdleElement;
        property: string;
        id: string;
      }>
    )
      .filter(
        (ref) =>
          ref.property === 'bpmn:errorRef' &&
          ref.element.$type === 'bpmn:ErrorEventDefinition' &&
          ref.element.$parent?.$type === 'bpmn:EndEvent',
      )
      .map((ref) => ref.id),
  );
}

/**
 * Deduped by code. The engine gives each error end event its own root's
 * `operaton:errorMessage`, and one declaration holds one, so roots that
 * disagree refuse, unless no end event throws the one without a message.
 */
function readCodeDecls(
  roots: ModdleElement[],
  label: 'error' | 'escalation',
  takenNames: Set<string>,
  thrown: ReadonlySet<string>,
  warnings: ImportWarning[],
): CodeDecl[] {
  const seen = new Map<
    string,
    { decl: CodeDecl; rootId: string; messageless: string[] }
  >();
  const decls: CodeDecl[] = [];

  for (const root of roots) {
    const rootId = requireId(root);
    const message =
      label === 'error' ? readNamespacedAttr(root, 'errorMessage') : undefined;
    const code = readString(root, `${label}Code`);

    if (code === undefined) {
      if (message !== undefined) {
        throw new UnsupportedEventFeatureError(
          rootId,
          "this error root declares an error message but no 'errorCode'",
          'note: a declared error message needs a code to be keyed by',
        );
      }
      warnings.push({
        elementId: rootId,
        category: 'unreferencedRoot',
        message:
          `${label} root '${rootId}' has no code and was not imported\n` +
          'note: without a code it cannot be keyed or represented in the script',
      });
      continue;
    }

    const prior = seen.get(code);
    if (prior !== undefined) {
      const disagree = (): never => {
        throw new UnsupportedEventFeatureError(
          rootId,
          `error roots '${prior.rootId}' and '${rootId}' both declare code ` +
            `'${code}' but disagree about the thrown message`,
        );
      };
      if (message === undefined) prior.messageless.push(rootId);
      else if (prior.decl.message === undefined) prior.decl.message = message;
      else if (prior.decl.message !== message) disagree();
      if (
        prior.decl.message !== undefined &&
        prior.messageless.some((id) => thrown.has(id))
      ) {
        disagree();
      }
      continue;
    }

    const decl = {
      name: claimDeclarationName(code, takenNames, readString(root, 'name')),
      code,
      ...(message !== undefined ? { message } : {}),
    };
    seen.set(code, {
      decl,
      rootId,
      messageless: message === undefined ? [rootId] : [],
    });
    decls.push(decl);
  }

  return decls;
}

/**
 * The roots are parsed once for the whole file (`BpmnParse.parseRootElement`),
 * so each process carries the declarations of the codes it uses. Nothing says
 * which process an unused one belonged to, so it goes to the first.
 */
function withCodeDecls(
  processes: BpmnDocument,
  errorDecls: readonly CodeDecl[],
  escalationDecls: readonly CodeDecl[],
): BpmnDocument {
  const used = processes.map((process) => eventIdentities(process));
  const usedAnywhere = (
    decl: CodeDecl,
    kind: 'errorCodes' | 'escalationCodes',
  ): boolean => used.some((identities) => identities[kind].has(decl.code));
  const [first, ...later] = processes.map((process, i) => {
    const pick = (
      decls: readonly CodeDecl[],
      kind: 'errorCodes' | 'escalationCodes',
    ): CodeDecl[] =>
      decls.filter(
        (decl) =>
          used[i]![kind].has(decl.code) ||
          (i === 0 && !usedAnywhere(decl, kind)),
      );
    const errors = pick(errorDecls, 'errorCodes');
    const escalations = pick(escalationDecls, 'escalationCodes');
    return {
      ...process,
      ...(errors.length > 0 ? { errorDecls: errors } : {}),
      ...(escalations.length > 0 ? { escalationDecls: escalations } : {}),
    };
  });
  return [first!, ...later];
}

/** An error or escalation root imports as a declaration regardless. */
function warnUnreferencedRoots(
  messageRoots: ModdleElement[],
  signalRoots: ModdleElement[],
  processes: BpmnDocument,
  warnings: ImportWarning[],
): void {
  const used = processes.map((process) => eventIdentities(process));
  const messageNames = new Set(used.flatMap((u) => [...u.messageNames]));
  const signalNames = new Set(used.flatMap((u) => [...u.signalNames]));

  for (const root of messageRoots) {
    warnUnreferencedNamedRoot(
      root,
      messageNames,
      'message',
      'itemRef',
      warnings,
    );
  }
  for (const root of signalRoots) {
    warnUnreferencedNamedRoot(
      root,
      signalNames,
      'signal',
      'structureRef',
      warnings,
    );
  }
}

function warnUnreferencedNamedRoot(
  root: ModdleElement,
  referencedNames: ReadonlySet<string>,
  label: 'message' | 'signal',
  dataRefProperty: 'itemRef' | 'structureRef',
  warnings: ImportWarning[],
): void {
  const rootId = requireId(root);
  const name = readString(root, 'name');

  if (name !== undefined && referencedNames.has(name)) {
    if (getEl(root, dataRefProperty) !== undefined) {
      warnings.push({
        elementId: rootId,
        category: 'extensionAttribute',
        message:
          `setting '${dataRefProperty}' on ${label} root '${rootId}' was not imported\n` +
          'note: it names a data structure Operaton does not execute',
      });
    }
    return;
  }

  warnings.push({
    elementId: rootId,
    category: 'unreferencedRoot',
    message:
      name !== undefined
        ? `${label} '${name}' declared by root '${rootId}' was not imported\n` +
          "note: no 'on', 'throw' or 'emit' uses it"
        : `${label} root '${rootId}' has no name and was not imported\n` +
          'note: without a name it cannot be keyed or represented in the script',
  });
}

interface ModdleWarning {
  readonly message?: string;
  readonly element?: ModdleElement;
  readonly property?: string;
  readonly value?: string;
}

/** The only handle an "unparsable content" warning gives on its element. */
function positionKey(line: number, column: number): string {
  return `${line}:${column}`;
}

function positionsUnderRoots(
  xml: string,
  rootIds: ReadonlySet<string>,
): ReadonlySet<string> {
  const positions = new Set<string>();
  if (rootIds.size === 0) return positions;

  const parser = new Parser();
  let depth = 0;
  let insideRoot = false;
  parser.on(
    'openTag',
    (_elementName, getAttrs, _decodeEntities, selfClosing, getContext) => {
      if (insideRoot) {
        const { line, column } = getContext();
        positions.add(positionKey(line, column));
      } else if (depth === 1 && rootIds.has(getAttrs()['id'])) {
        insideRoot = !selfClosing;
      }
      if (!selfClosing) depth += 1;
    },
  );
  // saxen raises `closeTag` for `<a/>` too, so the decrement needs the same
  // gate.
  parser.on('closeTag', (_elementName, _decodeEntities, selfClosing) => {
    if (selfClosing) return;
    depth -= 1;
    if (depth === 1) insideRoot = false;
  });
  parser.parse(xml);
  return positions;
}

interface DroppedCondition {
  xsiType: string;
  body: string;
  documentation: DocumentationText[];
  position: string;
  language?: string;
  resource?: string;
}

const DROPPED_CONDITIONS = new WeakMap<ModdleElement, DroppedCondition>();

/**
 * moddle resolves an unprefixed `xsi:type` against the default namespace, the
 * engine against `BPMN20_NS`, so moddle drops a condition the engine runs. It
 * is read back from source.
 */
function recordDroppedConditions(
  root: ModdleElement,
  xml: string,
): ReadonlySet<string> {
  const positions = new Set<string>();
  const byFlowId = scanUnprefixedConditions(xml);
  if (byFlowId.size === 0) return positions;
  for (const flow of flowElementsDeep(root)) {
    if (flow.$type !== 'bpmn:SequenceFlow') continue;
    if (getEl(flow, 'conditionExpression') !== undefined) continue;
    const dropped = flow.id === undefined ? undefined : byFlowId.get(flow.id);
    if (dropped === undefined) continue;
    DROPPED_CONDITIONS.set(flow, dropped);
    positions.add(dropped.position);
  }
  return positions;
}

const MINTED_IDS = new WeakSet<ModdleElement>();

/** An unsupported element's refusal names no id the document does not carry. */
function authoredId(el: ModdleElement): string | undefined {
  return MINTED_IDS.has(el) ? undefined : el.id;
}

/**
 * The DSL names every element, so one without an id gets a minted one before
 * anything keys it. `BpmnParse` deploys a flow without an id as an unnamed
 * transition and most nodes without one as an activity nothing can flow into;
 * the events it cannot run without an id are refused in
 * `refuseAnonymousEvents`.
 */
function nameAnonymousElements(
  root: ModdleElement,
  taken: Set<string>,
  minted: Map<string, string>,
): void {
  // The printer leaves an end out of the script when its id is the one the
  // compiler gives the implicit end of a container or a boundary escape, so a
  // minted end claims past `EndEvent_<id>` for every id in the document.
  const endTaken = new Set([...taken].flatMap((id) => [id, endIdOf(id)]));
  for (const el of flowElementsDeep(root)) {
    if (!el.$instanceOf('bpmn:FlowElement') || (el.id ?? '') !== '') continue;
    const parent = el.$parent as ModdleElement;
    const end = (name: string): string =>
      (el.get(name) as ModdleElement | undefined)?.id ?? '';
    MINTED_IDS.add(el);
    const id =
      el.$type === 'bpmn:SequenceFlow'
        ? makeSequenceFlowId(end('sourceRef'), end('targetRef'), taken)
        : el.$type === 'bpmn:EndEvent'
          ? makeEndEventId(parent.id ?? '', endTaken)
          : claimId(
              `${el.$type.slice('bpmn:'.length)}_${parent.id ?? ''}`,
              taken,
            );
    // The end-event branch claims in `endTaken` alone.
    taken.add(id);
    endTaken.add(id).add(endIdOf(id));
    const parentId = authoredId(parent);
    minted.set(
      id,
      `a '${xmlTagOf(el.$type)}' without an id` +
        (parentId === undefined ? '' : ` in '${parentId}'`),
    );
    (el as { id?: string }).id = id;
  }
}

function* flowElementsDeep(container: ModdleElement): Generator<ModdleElement> {
  const children = [
    ...((container.get('rootElements') as ModdleElement[] | undefined) ?? []),
    ...((container.get('flowElements') as ModdleElement[] | undefined) ?? []),
  ];
  for (const child of children) {
    yield child;
    yield* flowElementsDeep(child);
  }
}

function scanUnprefixedConditions(xml: string): Map<string, DroppedCondition> {
  const found = new Map<string, DroppedCondition>();
  const parser = new Parser();
  let flowId: string | undefined;
  let open: (DroppedCondition & { flowId: string }) | undefined;
  // Elements opened inside `open`; text belongs to the body only at depth 0.
  let depth = 0;
  parser.on(
    'openTag',
    (elementName, getAttrs, _decodeEntities, selfClosing, getContext) => {
      const local = localNameOf(elementName);
      if (local === 'sequenceFlow') {
        flowId = selfClosing ? undefined : getAttrs()['id'];
        return;
      }
      if (open !== undefined) {
        if (depth === 0 && local === 'documentation') {
          const textFormat = getAttrs()['textFormat'];
          open.documentation.push({
            text: '',
            textFormat: textFormat ?? PLAIN_TEXT,
          });
        }
        if (!selfClosing) depth++;
        return;
      }
      if (local !== 'conditionExpression' || flowId === undefined) return;
      const attrs = getAttrs();
      const xsiType = attrs['xsi:type'];
      if (xsiType === undefined || xsiType.includes(':')) return;
      const { line, column } = getContext();
      open = {
        flowId,
        xsiType,
        body: '',
        documentation: [],
        position: positionKey(line, column),
        language: attrByLocalName(attrs, 'language'),
        resource: nonEmptyAttr(attrs, 'resource'),
      };
      if (selfClosing) {
        found.set(flowId, open);
        open = undefined;
      }
    },
  );
  const appendText = (text: string): void => {
    if (open === undefined) return;
    if (depth === 0) open.body += text;
    else if (depth === 1 && open.documentation.length > 0) {
      open.documentation.at(-1)!.text += text;
    }
  };
  parser.on('text', (value, decodeEntities) => {
    appendText(decodeEntities(value));
  });
  parser.on('cdata', appendText);
  parser.on('closeTag', (elementName) => {
    const local = localNameOf(elementName);
    if (open !== undefined && depth > 0) {
      depth--;
    } else if (local === 'conditionExpression' && open !== undefined) {
      found.set(open.flowId, open);
      open = undefined;
    } else if (local === 'sequenceFlow') {
      flowId = undefined;
    }
  });
  parser.parse(xml);
  return found;
}

function localNameOf(qualifiedName: string): string {
  return qualifiedName.slice(qualifiedName.indexOf(':') + 1);
}

/**
 * The namespace swap rewrites `xmlns:*` values only, so the source prefix
 * survives here.
 */
function attrByLocalName(
  attrs: Record<string, string>,
  localName: string,
): string | undefined {
  for (const [key, value] of Object.entries(attrs)) {
    if (localNameOf(key) === localName) return value;
  }
  return undefined;
}

function nonEmptyAttr(
  attrs: Record<string, string>,
  localName: string,
): string | undefined {
  const value = attrByLocalName(attrs, localName);
  return value === '' ? undefined : value;
}

/**
 * Attributed to the process: moddle cannot tie an unparsable element to a step.
 */
function collectUnparsableResidualDrops(
  moddleWarnings: readonly ModdleWarning[],
  xml: string,
  processId: string,
  warnings: ImportWarning[],
  reportedRootIds: ReadonlySet<string>,
  recoveredPositions: ReadonlySet<string>,
): void {
  const underReportedRoot = new Set([
    ...positionsUnderRoots(xml, reportedRootIds),
    ...recoveredPositions,
  ]);
  for (const warning of moddleWarnings) {
    const message = String(warning.message ?? '');
    const match = /unparsable content <([^>]+)>/i.exec(message);
    if (match === null) continue;
    const construct = match[1];
    const lineMatch = /line:\s*(\d+)/i.exec(message);
    const columnMatch = /column:\s*(\d+)/i.exec(message);
    const at =
      lineMatch !== null && columnMatch !== null
        ? positionKey(+lineMatch[1], +columnMatch[1])
        : undefined;
    if (at !== undefined && underReportedRoot.has(at)) continue;
    const location = lineMatch ? ` at line ${lineMatch[1]}` : '';
    warnings.push({
      elementId: processId,
      category: 'extensionAttribute',
      message:
        `engine-specific configuration (${construct}${location}) was not imported\n` +
        'note: it could not be attributed to a specific step',
    });
  }
}

/** DI sits outside `flowElements`, so it drops for free. */
function mapProcess(
  processEl: ModdleElement,
  warnings: ImportWarning[],
): BpmnProcess {
  const id = processEl.id;
  if (id === undefined) {
    throw new UnsupportedDocumentError(
      'its process has no id',
      'note: Operaton deploys a process under its id as the definition key, and the deployment fails without one',
    );
  }
  const named = readNamed(processEl, id, warnings);

  // The one place import changes what the document says (an absent attribute
  // defaults to `!deployment.isNew()`).
  const isExecutable = processEl.get('isExecutable');
  if (isExecutable === false) {
    warnings.push({
      elementId: id,
      category: 'behaviourChanged',
      message:
        `process '${id}' was imported as executable although it is marked 'isExecutable="false"'\n` +
        'note: BPMNscript cannot express a process that is not executable, so it is written back as executable, and an engine deploys and runs what the original document held back',
    });
  } else if (isExecutable !== true) {
    warnings.push({
      elementId: id,
      category: 'behaviourChanged',
      message:
        `process '${id}' was imported as executable although it is not marked 'isExecutable="true"'\n` +
        'note: Operaton skips such a process in a new deployment, and it is written back as executable',
    });
  }

  // Before the sweeps, which skip the associations that carry a pairing.
  pairCompensationHandlers(processEl);
  collectLaneDrops(processEl, id, warnings);
  collectExtensionDrops(processEl, id, warnings);
  collectUnmappedBpmnDrops(processEl, id, warnings);
  const starters = readPotentialStarters(processEl, id, warnings);
  const executionListeners = readExecutionListeners(processEl, id, warnings);

  const { flowElements, sequenceFlows } = mapContainer(
    processEl,
    warnings,
    'process',
  );
  checkCompensationTargets({ id, flowElements, sequenceFlows });
  checkStarvedJoins({ flowElements, sequenceFlows });
  const versionTag = readNamespacedAttr(processEl, 'versionTag');
  const historyTimeToLive = readNamespacedAttr(processEl, 'historyTimeToLive');
  if (readNamespacedText(processEl, 'historyTimeToLive') === '') {
    warnings.push({
      elementId: id,
      category: 'rewritten',
      message:
        `setting 'historyTimeToLive' on process '${id}' is empty and is written back absent\n` +
        'note: Operaton falls back to its configured default only for an absent one, so the two differ only on an engine that sets a default',
    });
  }
  // `BpmnParse.isStartable` compares ignoring case, and anything else is false.
  const startable = processEl.get('operaton:isStartableInTasklist');
  const isStartableInTasklist =
    typeof startable === 'string'
      ? startable.toLowerCase() === 'true'
      : undefined;
  const candidateStarterUsers = mergeCandidates(
    starters.users,
    readNamespacedAttr(processEl, 'candidateStarterUsers'),
  );
  const candidateStarterGroups = mergeCandidates(
    starters.groups,
    readNamespacedAttr(processEl, 'candidateStarterGroups'),
  );
  const [jobPriority, taskPriority] = (
    ['jobPriority', 'taskPriority'] as const
  ).map((attr) =>
    requireIntegerOrExpression(readNamespacedText(processEl, attr), id, attr),
  );

  return {
    id,
    ...named,
    isExecutable: true,
    ...defined({
      versionTag,
      historyTimeToLive,
      candidateStarterUsers,
      candidateStarterGroups,
      isStartableInTasklist,
      jobPriority,
      taskPriority,
      executionListeners,
    }),
    flowElements,
    sequenceFlows,
  };
}

/**
 * Starters first, then the two attributes, as `parseStartAuthorization` builds
 * the list.
 */
function readPotentialStarters(
  processEl: ModdleElement,
  id: string,
  warnings: ImportWarning[],
): { users: string[]; groups: string[] } {
  const users: string[] = [];
  const groups: string[] = [];
  const report = (
    message: string,
    category: ImportWarningCategory = 'unmappedConstruct',
  ): void => {
    warnings.push({ elementId: id, category, message });
  };
  for (const starter of extensionsOf(processEl, 'operaton:PotentialStarter')) {
    const text = formalExpressionTextOf(starter);
    if (text === undefined) {
      report(
        `'operaton:potentialStarter' on '${id}' was not imported\n` +
          'note: it carries no formal expression, and Operaton reads nothing ' +
          'else off it',
      );
      continue;
    }
    const split = splitCandidates(text);
    users.push(...split.users);
    groups.push(...split.groups);
    const became: [key: string, value: string[]][] = [
      ['candidateStarterUsers', split.users],
      ['candidateStarterGroups', split.groups],
    ].filter((entry): entry is [string, string[]] => entry[1].length > 0);
    report(
      `'operaton:potentialStarter' on '${id}' imports as ` +
        `${became.map(([key, value]) => `'${key}: "${value.join(',')}"'`).join(' and ')}\n` +
        'note: Operaton reads its formal expression that way, and BPMNscript ' +
        `writes it back as ${became.map(([key]) => `'operaton:${key}'`).join(' and ')}, ` +
        'which the engine reads the same',
      'rewritten',
    );
  }
  return { users, groups };
}

type ContainerHostKind =
  'process' | 'subProcess' | 'transaction' | 'eventSubProcess';

function mapContainer(
  el: ModdleElement,
  warnings: ImportWarning[],
  hostKind: ContainerHostKind,
): { flowElements: FlowElement[]; sequenceFlows: SequenceFlow[] } {
  checkStartEventCount(el, hostKind);
  return mapContainerChildren(
    el,
    warnings,
    (startEl) => mapStartEvent(startEl, warnings, hostKind),
    hostKind,
  );
}

/**
 * Operaton keys these events by id, and `anonymousFailure` says how a
 * missing one fails. Every other element imports under a minted id. A
 * compensation boundary without an id cannot be an association's end, so it
 * imports without a handler.
 */
function refuseAnonymousEvents(container: ModdleElement): void {
  for (const child of container.get('flowElements') as ModdleElement[]) {
    if (!MINTED_IDS.has(child)) continue;
    const failure = anonymousFailure(child);
    if (failure === undefined) continue;
    throw new UnsupportedDocumentError(
      `a '${xmlTagOf(child.$type)}' in '${container.id}' has no id`,
      failure,
      'help: give it an id',
    );
  }
}

function anonymousFailure(el: ModdleElement): string | undefined {
  const defs = eventDefinitionsOf(el).map((def) => def.$type);
  if (defs.includes('bpmn:TimerEventDefinition')) {
    return `note: Operaton fails the deployment on it ('Attribute "id" is required!')`;
  }
  switch (el.$type) {
    // `BpmnParse.parseStartFormHandlers` fails on a process's start,
    // `HistoryParseListener.parseStartEvent` on any other, and
    // `parseEventBasedGateway` on a gateway.
    case 'bpmn:StartEvent':
    case 'bpmn:EventBasedGateway':
      return 'note: Operaton fails the deployment on it';
    case 'bpmn:BoundaryEvent':
      return defs.length === 1
        ? ANONYMOUS_BOUNDARY_FAILURES.get(defs[0])
        : undefined;
    default:
      return undefined;
  }
}

const ANONYMOUS_BOUNDARY_FAILURES: ReadonlyMap<string, string> = new Map([
  [
    'bpmn:MessageEventDefinition',
    'note: Operaton fails the deployment on it ("boundary event has no id")',
  ],
  [
    'bpmn:SignalEventDefinition',
    'note: Operaton fails the deployment on it ("boundary event has no id")',
  ],
  [
    'bpmn:ErrorEventDefinition',
    'note: Operaton deploys it, and fails the run when an error is thrown ' +
      'inside its step',
  ],
  [
    'bpmn:EscalationEventDefinition',
    'note: Operaton deploys it, and fails the run when an escalation reaches it',
  ],
  [
    'bpmn:CancelEventDefinition',
    'note: Operaton deploys it, and fails the run when the transaction is ' +
      'cancelled',
  ],
  [
    'bpmn:ConditionalEventDefinition',
    'note: Operaton deploys it, and fails the run of its step',
  ],
]);

/**
 * `selectInitial` refuses a second plain or timer start in a process. A
 * transaction with no start deploys and fails on entry.
 */
function checkStartEventCount(
  el: ModdleElement,
  hostKind: ContainerHostKind,
): void {
  const id = requireId(el);
  const children = el.get('flowElements') as ModdleElement[];
  const starts = children.filter((c) => c.$type === 'bpmn:StartEvent');
  if (starts.length === 0 && hostKind === 'transaction') {
    throw new ElementFailsEveryRunError(
      id,
      'transaction-without-start',
      `transaction '${id}'`,
      'note: it has no start event, so the engine finds no first step to run on entering it',
    );
  }
  if (starts.length === 0) {
    throw new UnsupportedEventFeatureError(
      id,
      'it has no start event',
      'note: Operaton fails the deployment on it ' +
        `("${hostKind} must define a startEvent element")`,
      'help: add a start event and lead it to the first step',
    );
  }
  if (hostKind === 'process') {
    const initialCandidates = starts.filter(isPlainOrTimerStart);
    if (initialCandidates.length > 1) {
      throw new UnsupportedEventFeatureError(
        requireId(initialCandidates[1]),
        `the process '${id}' has ${initialCandidates.length} plain or timer starts`,
        'note: Operaton fails the deployment on it ' +
          '("multiple none start events or timer start events not ' +
          'supported on process definition")',
        'help: leave one plain or timer start, and give the others a message, signal or condition trigger',
      );
    }
    return;
  }
  if (starts.length > 1) {
    throw new UnsupportedEventFeatureError(
      id,
      `it has ${starts.length} start events`,
      'note: BPMNscript writes one entry point per subprocess or transaction, so a second start has nowhere to go',
      'help: leave one start and connect the steps that followed the others onto it',
    );
  }
}

/** An error start counts too: the engine types it as a plain start. */
function isPlainOrTimerStart(start: ModdleElement): boolean {
  return eventDefinitionsOf(start).every(
    (def) =>
      def.$type === 'bpmn:TimerEventDefinition' ||
      def.$type === 'bpmn:ErrorEventDefinition',
  );
}

/**
 * The start `BpmnParse.selectInitial` picks, the only one whose form
 * `parseStartFormHandlers` parses: the plain or timer start, otherwise the
 * process's only start.
 */
function isInitialStart(start: ModdleElement): boolean {
  const siblings = (start.$parent?.get('flowElements') ??
    []) as ModdleElement[];
  const starts = siblings.filter((el) => el.$type === 'bpmn:StartEvent');
  const plainOrTimer = starts.find(isPlainOrTimerStart);
  return plainOrTimer === undefined
    ? starts.length === 1
    : plainOrTimer === start;
}

const ACTIVITY_TYPES: ReadonlySet<string> = new Set(ACTIVITY_TAGS);

/**
 * Compensation pairing, filled per process by {@link pairCompensationHandlers}
 * before the containers map: each paired boundary's handler id, the paired
 * handlers, and the associations that carry the pairing.
 */
const HANDLER_OF_BOUNDARY = new WeakMap<ModdleElement, string>();
const PAIRED_HANDLERS = new WeakSet<ModdleElement>();
const PAIRING_ASSOCIATIONS = new WeakSet<ModdleElement>();

function isCompensationBoundary(el: ModdleElement): boolean {
  if (el.$type !== 'bpmn:BoundaryEvent') return false;
  const defs = eventDefinitionsOf(el);
  return (
    defs.length === 1 && defs[0].$type === 'bpmn:CompensateEventDefinition'
  );
}

function startsOnCompensation(el: ModdleElement): boolean {
  const children = (el.get('flowElements') ?? []) as ModdleElement[];
  return children.some(
    (child) =>
      child.$type === 'bpmn:StartEvent' &&
      eventDefinitionsOf(child).some(
        (def) => def.$type === 'bpmn:CompensateEventDefinition',
      ),
  );
}

function isWithin(el: ModdleElement, container: ModdleElement): boolean {
  for (let at = el.$parent; at !== undefined; at = at.$parent) {
    if (at === container) return true;
  }
  return false;
}

function* containersDeep(container: ModdleElement): Generator<ModdleElement> {
  yield container;
  for (const child of (container.get('flowElements') ??
    []) as ModdleElement[]) {
    if (child.get('flowElements') !== undefined) yield* containersDeep(child);
  }
}

function addTo<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const values = map.get(key) ?? [];
  if (!values.includes(value)) map.set(key, [...values, value]);
}

/**
 * `BpmnParse.parseAssociations` runs per block and resolves both ends with
 * `findActivity`, which also searches nested blocks. So an association pairs
 * a compensation boundary of its own block or of any block inside it, and an
 * association elsewhere pairs nothing.
 */
function pairCompensationHandlers(processEl: ModdleElement): void {
  refuseSecondCompensationBoundary(processEl);
  refuseSecondCompensationEventSubProcess(processEl);
  const handlersOf = new Map<ModdleElement, ModdleElement[]>();
  const boundariesOf = new Map<ModdleElement, ModdleElement[]>();
  for (const container of containersDeep(processEl)) {
    const artifacts = (container.get('artifacts') ?? []) as ModdleElement[];
    for (const association of artifacts) {
      if (association.$type !== 'bpmn:Association') continue;
      const boundary = getEl(association, 'sourceRef');
      const target = getEl(association, 'targetRef');
      if (boundary === undefined || target === undefined) continue;
      if (!isCompensationBoundary(boundary)) continue;
      if (!isWithin(boundary, container) || !isWithin(target, container)) {
        continue;
      }
      if (!target.$instanceOf('bpmn:FlowNode')) continue;
      const boundaryId = requireId(boundary);
      if (target.get('isForCompensation') !== true) {
        throw new UnsupportedEventFeatureError(
          boundaryId,
          `its association targets '${requireId(target)}', which lacks 'isForCompensation="true"'`,
          'note: Operaton refuses to deploy it ("compensation boundary catch ' +
            'must be connected to element with isForCompensation=true")',
        );
      }
      // `parseCompensationHandlerForCompensationBoundaryEvent` moves the
      // handler into a repeated host's repetition only when it pairs at the
      // boundary's own level.
      const host = getEl(boundary, 'attachedToRef');
      if (
        container !== boundary.$parent &&
        host !== undefined &&
        getEl(host, 'loopCharacteristics')?.$type === MULTI_INSTANCE
      ) {
        throw new UnsupportedEventFeatureError(
          boundaryId,
          `its association sits outside the block of the repeated step '${requireId(host)}'`,
          'note: Operaton then runs the handler outside the repetition',
        );
      }
      addTo(handlersOf, boundary, target);
      addTo(boundariesOf, target, boundary);
      PAIRING_ASSOCIATIONS.add(association);
    }
  }

  for (const [boundary, handlers] of handlersOf) {
    if (handlers.length > 1) {
      throw new UnsupportedEventFeatureError(
        requireId(boundary),
        `the compensation boundary has two handlers, '${requireId(handlers[0])}' and '${requireId(handlers[1])}'`,
        'note: Operaton runs only the last one',
      );
    }
  }
  for (const [handler, boundaries] of boundariesOf) {
    const hosts = boundaries.map(
      (boundary) => getEl(boundary, 'attachedToRef')?.id ?? requireId(boundary),
    );
    if (boundaries.length > 1) {
      throw new UnsupportedEventFeatureError(
        requireId(handler),
        `the handler undoes two steps, '${hosts[0]}' and '${hosts[1]}'`,
        'help: give each step its own undo step',
      );
    }
    const [boundary] = boundaries;
    if (handler.$parent !== boundary.$parent) {
      throw new UnsupportedEventFeatureError(
        requireId(handler),
        `the handler sits in another block than its step '${hosts[0]}'`,
        'note: an undo step sits beside the step it undoes',
      );
    }
    checkHandlerIsolated(handler);
    const host = getEl(boundary, 'attachedToRef');
    if (host !== undefined && holdsUndoBlock(host)) {
      throw new UnsupportedEventFeatureError(
        requireId(boundary),
        `'${requireId(host)}' has two undo blocks`,
        'note: Operaton allows one undo block per step',
      );
    }
    HANDLER_OF_BOUNDARY.set(boundary, requireId(handler));
    PAIRED_HANDLERS.add(handler);
  }

  for (const el of flowElementsDeep(processEl)) {
    if (!ACTIVITY_TYPES.has(el.$type)) continue;
    if (el.get('isForCompensation') !== true || PAIRED_HANDLERS.has(el)) {
      continue;
    }
    if (el.get('triggeredByEvent') === true) {
      // The engine sets the flag on a compensation event sub-process itself.
      if (startsOnCompensation(el)) continue;
      throw new UnsupportedEventFeatureError(
        requireId(el),
        '\'isForCompensation="true"\' marks an event handler without a compensation start',
        'note: the script gives that mark only to an undo block',
      );
    }
    throw new UnsupportedEventFeatureError(
      requireId(el),
      'the compensation handler has no boundary event',
      'note: Operaton never runs it',
      "help: attach it with 'on <step>: compensation { ... }'",
    );
  }

  for (const el of flowElementsDeep(processEl)) {
    if (!isCompensationBoundary(el)) continue;
    const siblings = (el.$parent?.get('flowElements') ?? []) as ModdleElement[];
    const outgoing = siblings.find(
      (sibling) =>
        sibling.$type === 'bpmn:SequenceFlow' &&
        getEl(sibling, 'sourceRef') === el,
    );
    if (outgoing !== undefined) {
      throw new UnsupportedEventFeatureError(
        requireId(el),
        `the compensation boundary has an outgoing flow, '${requireId(outgoing)}'`,
        'note: a compensation boundary only starts its handler',
      );
    }
  }
}

type ReachContainer = PrintContainer & Pick<FlowContainer, 'sequenceFlows'>;

/**
 * `BpmnParse.parseThrowCompensateEventDefinition` looks an `activityRef` up
 * among the activities of the throw's own block, and from an event
 * sub-process also among those of the block around it. Nested blocks are
 * outside its reach.
 */
function checkCompensationTargets(
  container: ReachContainer & { triggeredByEvent?: true },
  outer?: ReachContainer,
): void {
  const scopes =
    container.triggeredByEvent === true && outer !== undefined
      ? [container, outer]
      : [container];
  for (const el of container.flowElements) {
    if (el.kind === 'subProcess') checkCompensationTargets(el, container);
    if (el.kind !== 'intermediateThrowEvent' && el.kind !== 'endEvent') {
      continue;
    }
    const def = el.eventDefinition;
    if (def?.kind !== 'compensation' || def.activityRef === undefined) continue;
    const target = def.activityRef;
    const scope = scopes.find((s) =>
      s.flowElements.some((child) => child.id === target),
    );
    if (scope === undefined) {
      throw new UnsupportedEventFeatureError(
        el.id,
        `its compensation target '${target}' sits in another block`,
        activityRefRefusalNote(
          COMPENSATION_REACH_NOTE.slice('note: '.length),
          target,
          scopes.at(-1)!,
        ),
      );
    }
    const targetEl = scope.flowElements.find((child) => child.id === target)!;
    if (
      isElidedOnPrint(
        targetEl,
        scope,
        scope === container && container.triggeredByEvent === true,
      )
    ) {
      throw new UnsupportedEventFeatureError(
        el.id,
        `its compensation target '${target}' is no step the script can refer to`,
        'note: the script writes no statement under that name',
      );
    }
    // The print leaves an unreachable target out, and a throw without its
    // target would compensate every step instead.
    if (
      unreachableIds(scope).has(target) &&
      !unreachableIds(container).has(el.id)
    ) {
      throw new UnsupportedEventFeatureError(
        el.id,
        `its compensation target '${target}' is unreachable`,
        'note: the script leaves out an unreachable step, so the throw would refer to a step it does not hold',
      );
    }
    const refused = (detail: string, reason: string): never => {
      throw new UnsupportedEventFeatureError(
        el.id,
        detail,
        activityRefRefusalNote(reason, target, scope),
      );
    };
    const undone = undoneStepOf(targetEl, scope);
    if (undone !== undefined && isRepeatedElement(undone)) {
      refused(
        `its compensation target '${target}' is the undo step of the repeated step '${undone.id}'`,
        'Operaton parses it inside the repetition',
      );
    }
    // The lookup fails whatever the document order and the throw kind.
    if (undone !== undefined && isRepeatedElement(targetEl)) {
      refused(
        `its compensation target '${target}' is a repeated undo step`,
        'Operaton parses a repeated undo step inside its own repetition',
      );
    }
    // A repeated step creates only its multi-instance body in the block, so a
    // lookup queued before it never resolves. End events are parsed after the
    // activities of their own block.
    const reader = scope === container ? el : container;
    const order = scope.flowElements;
    if (
      isRepeatedElement(targetEl) &&
      (reader !== el || el.kind === 'intermediateThrowEvent') &&
      order.findIndex((child) => child.id === reader.id) <
        order.indexOf(targetEl)
    ) {
      refused(
        `its compensation target '${target}' is a repeated step written after it`,
        `Operaton reads the throw first and then finds only the repetition of '${target}'`,
      );
    }
  }
}

/**
 * `ParallelGatewayActivityBehavior` fires only once a token waits on every
 * incoming flow. Behind nothing that splits a token, one token at most reaches
 * the join, and the run waits there forever; the script has no form for that
 * join, since each of its joins closes a block its fork opened, so the print
 * would complete where the original never does.
 */
function checkStarvedJoins(
  container: Pick<FlowContainer, 'flowElements' | 'sequenceFlows'>,
): void {
  const { flowElements, sequenceFlows } = container;
  const out = Map.groupBy(sequenceFlows, (f) => f.sourceRef);
  const splits = (el: FlowElement): boolean =>
    (el.kind === 'boundaryEvent' && el.cancelActivity === false) ||
    (el.kind !== 'exclusiveGateway' &&
      el.kind !== 'eventBasedGateway' &&
      (out.get(el.id)?.length ?? 0) > 1);
  const sources = tokenSourcesOf(container, sequenceFlows);
  const byId = new Map(flowElements.map((el) => [el.id, el]));
  for (const el of flowElements) {
    if (el.kind === 'subProcess') checkStarvedJoins(el);
    const incoming = sources(el.id).length;
    // A starved fork can come from the script itself, which then prints it
    // back as it reads: starts or a `do` loop leading into a `parallel`.
    if (
      el.kind !== 'parallelGateway' ||
      incoming < 2 ||
      (out.get(el.id)?.length ?? 0) > 1
    ) {
      continue;
    }
    const ahead = closure(sources(el.id), sources);
    if (
      [...ahead].some((n) => n !== el.id && splits(byId.get(n)!)) ||
      unreachableIds(container).has(el.id)
    ) {
      continue;
    }
    throw new UnsupportedGatewayShapeError(
      el.id,
      `it waits for a token on each of its ${incoming} incoming flows`,
      'parallel',
      [
        `note: it waits for a token on each of its ${incoming} incoming flows, and at most one reaches it, so Operaton keeps the run waiting there forever`,
        'help: join the routes with an exclusive gateway if the run is meant to go on',
      ],
    );
  }
}

/**
 * The engine assigns a process definition its id only at deployment, so its
 * message reports a process-level scope as 'null'.
 */
function activityRefRefusalNote(
  reason: string,
  target: string,
  scope: PrintContainer,
): string {
  const scopeId = 'kind' in scope ? scope.id : 'null';
  return (
    `note: ${reason}, so Operaton refuses to deploy it ("Invalid attribute value for ` +
    `'activityRef': no activity with id '${target}' in scope '${scopeId}'")`
  );
}

function isRepeatedElement(el: FlowElement): boolean {
  return 'loop' in el && el.loop !== undefined;
}

/** The step whose undo step `el` is, if any. */
function undoneStepOf(
  el: FlowElement,
  container: PrintContainer,
): FlowElement | undefined {
  for (const boundary of container.flowElements) {
    if (
      boundary.kind !== 'boundaryEvent' ||
      boundary.compensationHandler !== el.id
    ) {
      continue;
    }
    return container.flowElements.find(
      (child) => child.id === boundary.attachedToRef,
    );
  }
  return undefined;
}

/** A process-level one is refused by its host check. */
function refuseSecondCompensationEventSubProcess(
  processEl: ModdleElement,
): void {
  for (const container of containersDeep(processEl)) {
    if (container === processEl) continue;
    const handlers = (
      (container.get('flowElements') ?? []) as ModdleElement[]
    ).filter(
      (child) =>
        child.$type === 'bpmn:SubProcess' &&
        child.get('triggeredByEvent') === true &&
        startsOnCompensation(child),
    );
    if (handlers.length < 2) continue;
    throw new UnsupportedEventFeatureError(
      requireId(handlers[1]),
      `'${requireId(container)}' has two compensation event sub-processes, '${requireId(handlers[0])}' and '${requireId(handlers[1])}'`,
      'note: Operaton refuses to deploy it ("multiple event subprocesses with ' +
        'compensation start event are not supported on the same scope")',
    );
  }
}

function refuseSecondCompensationBoundary(processEl: ModdleElement): void {
  const firstOn = new Map<ModdleElement, ModdleElement>();
  for (const el of flowElementsDeep(processEl)) {
    if (!isCompensationBoundary(el)) continue;
    const host = getEl(el, 'attachedToRef');
    if (host === undefined) continue;
    const first = firstOn.get(host);
    if (first === undefined) {
      firstOn.set(host, el);
      continue;
    }
    throw new UnsupportedEventFeatureError(
      requireId(el),
      `'${requireId(host)}' has two compensation boundaries, '${requireId(first)}' and '${requireId(el)}'`,
      'note: Operaton refuses to deploy it ("multiple boundary events with ' +
        'compensateEventDefinition not supported on same activity")',
    );
  }
}

function holdsUndoBlock(host: ModdleElement): boolean {
  const children = (host.get('flowElements') ?? []) as ModdleElement[];
  return children.some(
    (child) =>
      child.$type === 'bpmn:SubProcess' &&
      child.get('triggeredByEvent') === true &&
      startsOnCompensation(child),
  );
}

/**
 * `BpmnParse.parseScope` parses handlers after the boundary events and the
 * flows of their block, so a flow to or from one and a boundary on one fail
 * the deployment.
 */
function checkHandlerIsolated(handler: ModdleElement): void {
  const id = requireId(handler);
  const siblings = (handler.$parent?.get('flowElements') ??
    []) as ModdleElement[];
  for (const sibling of siblings) {
    if (sibling.$type === 'bpmn:SequenceFlow') {
      const entering = getEl(sibling, 'targetRef') === handler;
      if (!entering && getEl(sibling, 'sourceRef') !== handler) continue;
      throw new UnsupportedEventFeatureError(
        id,
        `the flow '${requireId(sibling)}' ${entering ? 'enters' : 'leaves'} the compensation handler`,
        'note: Operaton refuses a flow into or out of a compensation handler',
      );
    }
    if (
      sibling.$type === 'bpmn:BoundaryEvent' &&
      getEl(sibling, 'attachedToRef') === handler
    ) {
      throw new UnsupportedEventFeatureError(
        requireId(sibling),
        `a boundary event attaches to the compensation handler '${id}'`,
        'note: Operaton cannot attach a boundary event to a compensation handler',
      );
    }
  }
}

const SERVICE_TASK_ELEMENT_BY_TAG: Readonly<
  Record<string, keyof typeof SERVICE_TASK_LIKE_TAG | undefined>
> = invert(SERVICE_TASK_LIKE_TAG);

/**
 * `bpmn:SubProcess` is dispatched by each caller: the container by
 * `triggeredByEvent`, standalone as plain.
 */
function mapActivityByTag(
  el: ModdleElement,
  warnings: ImportWarning[],
): FlowElement {
  const serviceLike = SERVICE_TASK_ELEMENT_BY_TAG[el.$type];
  if (serviceLike !== undefined) {
    return mapServiceTask(
      el,
      warnings,
      serviceLike === 'service' ? undefined : serviceLike,
    );
  }
  switch (el.$type) {
    case 'bpmn:Task':
      return mapTask(el, warnings);
    case 'bpmn:ManualTask':
      return mapManualTask(el, warnings);
    case 'bpmn:UserTask':
      return mapUserTask(el, warnings);
    case 'bpmn:ReceiveTask':
      return mapReceiveTask(el, warnings);
    case 'bpmn:ScriptTask':
      return mapScriptTask(el, warnings);
    case SUB_PROCESS_LIKE_TAG.transaction:
      return mapSubProcess(el, warnings, 'transaction');
    case 'bpmn:CallActivity':
      return mapCallActivity(el, warnings);
    default:
      throw new UnsupportedElementError(el.$type, authoredId(el));
  }
}

/**
 * `BpmnParse` reads neither. A BPMN-declared attribute escapes both generic
 * sweeps, so it is reported by hand.
 */
function warnIgnoredQuantityAttrs(
  el: ModdleElement,
  id: string,
  warnings: ImportWarning[],
): void {
  if (!ACTIVITY_TYPES.has(el.$type)) return;
  for (const name of ['startQuantity', 'completionQuantity']) {
    // Absent reads back as moddle's default, 1.
    const value: unknown = el.get(name);
    if (value === 1) continue;
    warnings.push({
      elementId: id,
      category: 'unmappedConstruct',
      message:
        `attribute '${name}' on '${id}' was not imported\n` +
        'note: Operaton never reads it, so the step runs as if ' +
        'it read 1, as the original document does',
    });
  }
}

/** Flow and host rules run after the loop: a boundary may precede its host. */
function mapContainerChildren(
  el: ModdleElement,
  warnings: ImportWarning[],
  mapStart: (startEl: ModdleElement) => StartEvent,
  hostKind: ContainerHostKind,
): { flowElements: FlowElement[]; sequenceFlows: SequenceFlow[] } {
  const flowElements: FlowElement[] = [];
  const sequenceFlows: SequenceFlow[] = [];
  const container = { id: requireId(el), flowElements };
  refuseAnonymousEvents(el);

  const children = el.get('flowElements') as ModdleElement[];
  const unevaluated = unevaluatedFlows(children);
  for (const child of children) {
    if (child.$type === 'bpmn:SequenceFlow') {
      sequenceFlows.push(
        mapSequenceFlow(child, warnings, !unevaluated.has(child)),
      );
    } else if (DATA_CONSTRUCT_TAGS.has(child.$type)) {
      // Skips the sweeps below, which would warn again for `bpmn:dataState`.
      warnDataConstructDrop(child, el.id, warnings);
      continue;
    } else {
      flowElements.push(
        withRepetition(
          mapFlowNode(child, el, warnings, mapStart, hostKind),
          child,
          warnings,
        ),
      );
    }
    if (child.id !== undefined) {
      warnIgnoredQuantityAttrs(child, child.id, warnings);
      collectExtensionDrops(
        child,
        child.id,
        warnings,
        hostKind === 'process' &&
          child.$type === 'bpmn:StartEvent' &&
          isInitialStart(child)
          ? 'initial'
          : undefined,
      );
      collectUnmappedBpmnDrops(child, child.id, warnings);
    }
  }

  // Whether an end prints depends on boundaries written after it, so the list
  // is completed first.
  for (const mapped of flowElements) {
    if (mapped.kind === 'startEvent') {
      warnElidedNamedDrop(
        mapped,
        container,
        hostKind === 'eventSubProcess',
        warnings,
      );
    } else if (mapped.kind === 'endEvent') {
      warnElidedNamedDrop(mapped, container, false, warnings);
    }
  }
  attachDefaultFlows(children, flowElements, sequenceFlows, warnings);
  checkExclusiveGateways(children);
  checkHandlerFlows(flowElements, sequenceFlows);
  checkBoundaryEventHosts(flowElements, sequenceFlows, warnings);
  checkLinkFlows(flowElements, sequenceFlows);
  checkWaitBranches(flowElements, sequenceFlows);
  return { flowElements, sequenceFlows };
}

const DATA_CONSTRUCT_TAGS: ReadonlySet<string> = new Set([
  'bpmn:DataObject',
  'bpmn:DataObjectReference',
  'bpmn:DataStoreReference',
]);

function mapFlowNode(
  child: ModdleElement,
  containerEl: ModdleElement,
  warnings: ImportWarning[],
  mapStart: (startEl: ModdleElement) => StartEvent,
  hostKind: ContainerHostKind,
): FlowElement {
  switch (child.$type) {
    case 'bpmn:StartEvent':
      return mapStart(child);
    case 'bpmn:EndEvent':
      return mapEndEvent(child, warnings, hostKind);
    case 'bpmn:IntermediateThrowEvent':
      return mapIntermediateThrowEvent(child, warnings);
    case 'bpmn:IntermediateCatchEvent':
      return mapIntermediateCatchEvent(child, warnings);
    case 'bpmn:BoundaryEvent':
      return mapBoundaryEvent(child, warnings, containerEl);
    case 'bpmn:ExclusiveGateway':
      return mapGateway(child, 'exclusiveGateway', warnings);
    case 'bpmn:InclusiveGateway':
      return mapGateway(child, 'inclusiveGateway', warnings);
    case 'bpmn:ParallelGateway':
      return mapGateway(child, 'parallelGateway', warnings);
    case 'bpmn:EventBasedGateway':
      return mapEventBasedGateway(child, warnings);
    case 'bpmn:SubProcess':
      return child.get('triggeredByEvent') === true
        ? mapEventSubProcess(child, warnings, hostKind)
        : mapSubProcess(child, warnings);
    // Operaton ignores `triggeredByEvent` on a transaction, so it maps like a
    // task.
    default:
      return mapActivityByTag(child, warnings);
  }
}

/**
 * The engine throws `missingDefaultFlowException` on a `default` that does not
 * leave the step; a dangling one is read back from moddle.
 */
function attachDefaultFlows(
  children: ModdleElement[],
  flowElements: FlowElement[],
  sequenceFlows: SequenceFlow[],
  warnings: ImportWarning[],
): void {
  for (const child of children) {
    if (!ACTIVITY_TYPES.has(child.$type)) continue;
    const defaultFlowId =
      getEl(child, 'default')?.id ?? unresolvedRef(child, 'default');
    if (defaultFlowId === undefined) continue;
    const index = flowElements.findIndex((fe) => fe.id === child.id);
    const mapped = flowElements[index];
    if (mapped === undefined || !isActivity(mapped)) continue;
    const routes = sequenceFlows.some(
      (sf) => sf.id === defaultFlowId && sf.sourceRef === mapped.id,
    );
    if (mapped.loop !== undefined) {
      warnings.push(repeatedDefaultWarning(mapped.id, defaultFlowId, routes));
    }
    if (routes) {
      flowElements[index] = { ...mapped, defaultFlowId };
      continue;
    }
    if (mapped.loop !== undefined) continue;
    warnings.push({
      elementId: mapped.id,
      category: 'unmappedConstruct',
      message:
        `attribute 'default' on '${mapped.id}' was not imported\n` +
        `note: it names '${defaultFlowId}', which is not a route out of the step, ` +
        'so Operaton fails the step whenever no other route holds, and the ' +
        'imported step names no fallback',
    });
  }
}

/**
 * `BpmnParse.parseSequenceFlow` moves a repeated step's routes onto its
 * multi-instance body, while `createActivityOnScope` leaves `default` on the
 * step inside it.
 */
function repeatedDefaultWarning(
  id: string,
  defaultFlowId: string,
  routes: boolean,
): ImportWarning {
  return {
    elementId: id,
    category: 'behaviourChanged',
    message:
      `repeated step '${id}' names default flow '${defaultFlowId}' and can never complete\n` +
      'note: the engine fails each run on completion, since the routes belong to the repetition, ' +
      (routes
        ? `while the rebuilt process takes '${defaultFlowId}' as the fallback of a split after the step`
        : 'while the imported step names no fallback and completes'),
  };
}

/** Gateways whose outgoing flows the engine takes without reading a condition. */
const CONDITIONS_NEVER_READ: ReadonlySet<string> = new Set([
  'bpmn:ParallelGateway',
  'bpmn:EventBasedGateway',
]);

/** Every flow node type that carries a `default` attribute. */
const CARRIES_DEFAULT: ReadonlySet<string> = new Set([
  ...ACTIVITY_TAGS,
  'bpmn:ExclusiveGateway',
  'bpmn:InclusiveGateway',
]);

/** A route that is taken whenever the engine gets to it. */
function alwaysTaken(flow: ModdleElement): boolean {
  const condition = getEl(flow, 'conditionExpression');
  if (condition === undefined) return !DROPPED_CONDITIONS.has(flow);
  return (
    readText(condition, 'language') === undefined &&
    isConstantTrueBody(readText(condition, 'body') ?? '')
  );
}

/**
 * The flows whose condition the engine never evaluates: out of a parallel or
 * event-based gateway, a default, and a route of an exclusive gateway after one
 * that is always taken, since the gateway stops at the first route that holds.
 * Flows are read in document order, which is the order the engine tries them.
 */
function unevaluatedFlows(
  children: readonly ModdleElement[],
): ReadonlySet<ModdleElement> {
  const unevaluated = new Set<ModdleElement>();
  const settled = new Set<ModdleElement>();
  for (const flow of children) {
    if (flow.$type !== 'bpmn:SequenceFlow') continue;
    const source = getEl(flow, 'sourceRef');
    if (source === undefined) continue;
    const defaultId = CARRIES_DEFAULT.has(source.$type)
      ? (getEl(source, 'default')?.id ?? unresolvedRef(source, 'default'))
      : undefined;
    if (
      CONDITIONS_NEVER_READ.has(source.$type) ||
      (defaultId !== undefined && flow.id === defaultId)
    ) {
      unevaluated.add(flow);
    } else if (source.$type === 'bpmn:ExclusiveGateway') {
      if (settled.has(source)) unevaluated.add(flow);
      else if (alwaysTaken(flow)) settled.add(source);
    }
  }
  return unevaluated;
}

/**
 * Asked of the document: the engine counts an empty condition and a dangling
 * `default`, which the IR drops.
 */
function checkExclusiveGateways(children: ModdleElement[]): void {
  const flows = children.filter((c) => c.$type === 'bpmn:SequenceFlow');
  for (const gateway of children) {
    if (gateway.$type !== 'bpmn:ExclusiveGateway') continue;
    const id = requireId(gateway);
    const refuse = (detail: string): never => {
      throw new UnsupportedGatewayShapeError(id, detail);
    };
    const outgoing = flows.filter((f) => getEl(f, 'sourceRef')?.id === id);
    const conditioned = (flow: ModdleElement): boolean =>
      getEl(flow, 'conditionExpression') !== undefined ||
      DROPPED_CONDITIONS.has(flow);
    if (outgoing.length === 0) {
      refuse(`Exclusive Gateway '${id}' has no outgoing sequence flows.`);
    }
    if (outgoing.length === 1) {
      if (conditioned(outgoing[0])) {
        refuse(
          `Exclusive Gateway '${id}' has only one outgoing sequence flow ` +
            `('${outgoing[0].id}'). This is not allowed to have a condition.`,
        );
      }
      continue;
    }
    // `validateExclusiveGateway` reads `default=""` as none.
    const defaultFlowId =
      getEl(gateway, 'default')?.id ??
      (unresolvedRef(gateway, 'default') || undefined);
    const plain = outgoing.filter(
      (flow) => !conditioned(flow) && flow.id !== defaultFlowId,
    );
    const conditionedDefault = outgoing.find(
      (flow) => conditioned(flow) && flow.id === defaultFlowId,
    );
    if (conditionedDefault !== undefined) {
      refuse(
        `Exclusive Gateway '${id}' has outgoing sequence flow ` +
          `'${conditionedDefault.id}' which is the default flow but has a ` +
          'condition too.',
      );
    }
    if (plain.length > 0 && (defaultFlowId !== undefined || plain.length > 1)) {
      refuse(
        `Exclusive Gateway '${id}' has outgoing sequence flow '${plain[0].id}' ` +
          'without condition which is not the default flow.',
      );
    }
  }
}

/**
 * Reads flows, not `incoming`/`outgoing`, which a hand-written file may omit.
 */
function checkHandlerFlows(
  flowElements: FlowElement[],
  sequenceFlows: SequenceFlow[],
): void {
  const handlers = new Set(
    flowElements
      .filter((fe) => fe.kind === 'subProcess' && fe.triggeredByEvent === true)
      .map((fe) => fe.id),
  );
  if (handlers.size === 0) return;
  for (const sf of sequenceFlows) {
    const entering = handlers.has(sf.targetRef);
    if (!entering && !handlers.has(sf.sourceRef)) continue;
    const handlerId = entering ? sf.targetRef : sf.sourceRef;
    throw new UnsupportedEventFeatureError(
      handlerId,
      entering
        ? `the flow '${sf.id}' enters the event handler '${handlerId}'`
        : `the flow '${sf.id}' leaves the event handler '${handlerId}'`,
      'note: Operaton fails the deployment on it ' +
        `("Invalid ${entering ? 'incoming' : 'outgoing'} sequence flow of event subprocess"), ` +
        (entering
          ? 'since a handler is entered by its trigger'
          : 'since a handler ends where its body ends'),
      `help: take the flow '${sf.id}' off, since the handler runs when its trigger fires`,
    );
  }
}

/**
 * The engine runs a flow into a link catch, but `await link` takes none. Runs
 * before {@link checkWaitBranches} so this message wins.
 */
function checkLinkFlows(
  flowElements: FlowElement[],
  sequenceFlows: SequenceFlow[],
): void {
  const linkEnds = (
    kind: 'intermediateThrowEvent' | 'intermediateCatchEvent',
  ): Set<string> =>
    new Set(
      flowElements
        .filter((el) => el.kind === kind && el.eventDefinition.kind === 'link')
        .map((el) => el.id),
    );
  const throws = linkEnds('intermediateThrowEvent');
  const catches = linkEnds('intermediateCatchEvent');
  if (throws.size === 0 && catches.size === 0) return;

  const refuse = (
    id: string,
    detail: string,
    note: string,
    flowId: string,
  ): never => {
    throw new UnsupportedEventFeatureError(
      id,
      detail,
      note,
      `help: take the flow '${flowId}' off, and lead it from or to a step instead`,
    );
  };
  for (const sf of sequenceFlows) {
    if (throws.has(sf.sourceRef)) {
      refuse(
        sf.sourceRef,
        `the flow '${sf.id}' leaves the link throw '${sf.sourceRef}'`,
        'note: a link throw ends its path, and the token continues at the ' +
          'catch of the same name rather than along a flow',
        sf.id,
      );
    }
    if (catches.has(sf.targetRef)) {
      refuse(
        sf.targetRef,
        `the flow '${sf.id}' enters the link catch '${sf.targetRef}'`,
        'note: a link catch is entered by the throw of the same name rather ' +
          'than along a flow',
        sf.id,
      );
    }
  }
}

/**
 * Operaton wraps whatever the tag dispatch produces, so one reader serves every
 * tag.
 */
function withRepetition(
  mapped: FlowElement,
  child: ModdleElement,
  warnings: ImportWarning[],
): FlowElement {
  if (!isActivity(mapped)) return mapped;
  const loop = readLoopCharacteristics(child, mapped.id, warnings);
  return loop === undefined ? mapped : { ...mapped, loop };
}

/** Every activity, and only an activity, hosts a boundary event. */
const ACTIVITY_NOUNS = {
  task: 'plain task',
  userTask: 'user task',
  serviceTask: 'service task',
  receiveTask: 'receive task',
  scriptTask: 'script task',
  subProcess: 'subprocess',
  callActivity: 'call activity',
} as const satisfies Partial<Record<FlowElement['kind'], string>>;

type ActivityKind = keyof typeof ACTIVITY_NOUNS;
type ActivityElement = Extract<FlowElement, { kind: ActivityKind }>;

const isActivity = (el: FlowElement): el is ActivityElement =>
  Object.hasOwn(ACTIVITY_NOUNS, el.kind);

/** One IR kind covers three tags. */
const SERVICE_TASK_LIKE_NOUNS = {
  send: 'send task',
  businessRule: 'business rule task',
} as const;

/** The surface writes a transaction as `attempt`. */
const SUB_PROCESS_NOUNS = {
  transaction: 'attempt block',
} as const;

function activityNoun(host: ActivityElement): string {
  if (host.kind === 'subProcess' && host.triggeredByEvent === true) {
    return 'event sub-process';
  }
  if (host.kind === 'serviceTask' && host.element !== undefined) {
    return SERVICE_TASK_LIKE_NOUNS[host.element];
  }
  if (host.kind === 'subProcess' && host.element !== undefined) {
    return SUB_PROCESS_NOUNS[host.element];
  }
  return ACTIVITY_NOUNS[host.kind];
}

/** The `satisfies` makes a new kind stop the build here. */
const OTHER_FLOW_ELEMENT_NOUNS = {
  startEvent: 'start',
  endEvent: 'end',
  intermediateThrowEvent: 'emit',
  intermediateCatchEvent: 'wait',
  boundaryEvent: 'handler on a step',
  exclusiveGateway: 'branch point',
  parallelGateway: 'split',
  inclusiveGateway: 'split',
  eventBasedGateway: 'wait with several branches',
} as const satisfies Record<Exclude<FlowElement['kind'], ActivityKind>, string>;

const flowElementNoun = (el: FlowElement): string =>
  isActivity(el) ? activityNoun(el) : OTHER_FLOW_ELEMENT_NOUNS[el.kind];

/** `u` opens only `user task`. */
const withArticle = (noun: string): string =>
  `${/^[aeio]/i.test(noun) ? 'an' : 'a'} ${noun}`;

const ACTIVITY_NOUN_LIST = Object.entries(ACTIVITY_NOUNS).flatMap(
  ([kind, noun]) => {
    if (kind === 'serviceTask') {
      return [noun, ...Object.values(SERVICE_TASK_LIKE_NOUNS)];
    }
    if (kind === 'subProcess') {
      return [noun, ...Object.values(SUB_PROCESS_NOUNS)];
    }
    return [noun];
  },
);

/**
 * The hosts `BpmnParse.parseBoundaryEvents` allows an escalation boundary on.
 */
const ESCALATION_BOUNDARY_HOST_KINDS: ReadonlySet<ActivityKind> =
  new Set<ActivityKind>(['subProcess', 'callActivity', 'userTask']);

/** The only cancel host. */
const givesUpItsWork = (el: FlowElement): el is SubProcess =>
  el.kind === 'subProcess' && el.element === 'transaction';

/**
 * Also catches an inbound flow written only as `targetRef`, which Operaton
 * reads and moddle leaves out of `incoming`.
 */
function checkBoundaryEventHosts(
  flowElements: FlowElement[],
  sequenceFlows: SequenceFlow[],
  warnings: ImportWarning[],
): void {
  const activityById = new Map<string, ActivityElement>();
  for (const el of flowElements) {
    if (isActivity(el)) {
      activityById.set(el.id, el);
    }
  }

  const boundaryIds = new Set(
    flowElements.filter((el) => el.kind === 'boundaryEvent').map((el) => el.id),
  );
  for (const sf of sequenceFlows) {
    if (!boundaryIds.has(sf.targetRef)) continue;
    throw incomingBoundaryFlowRefusal(sf.targetRef);
  }

  for (const el of flowElements) {
    if (el.kind !== 'boundaryEvent') continue;

    const host = activityById.get(el.attachedToRef);
    if (host === undefined) {
      throw new UnsupportedEventFeatureError(
        el.id,
        `'attachedToRef="${el.attachedToRef}"' does not name ` +
          `${withArticle(formatPlainWordList(ACTIVITY_NOUN_LIST))} that is ` +
          'itself a flow element of this same container',
        'note: a boundary event can only attach to an activity alongside it',
      );
    }
    if (
      el.eventDefinition.kind === 'escalation' &&
      !ESCALATION_BOUNDARY_HOST_KINDS.has(host.kind)
    ) {
      throw new UnsupportedEventFeatureError(
        el.id,
        `an escalation boundary event attaches to '${el.attachedToRef}', ` +
          `${withArticle(activityNoun(host))}`,
        'note: Operaton only allows an escalation boundary on ' +
          formatPlainWordList(
            [...ESCALATION_BOUNDARY_HOST_KINDS].map((kind) =>
              withArticle(ACTIVITY_NOUNS[kind]),
            ),
          ),
      );
    }
    if (
      el.eventDefinition.kind === 'compensation' &&
      host.kind === 'subProcess' &&
      host.triggeredByEvent === true
    ) {
      throw new UnsupportedEventFeatureError(
        el.id,
        `a compensation boundary event attaches to '${el.attachedToRef}', an event sub-process`,
        'note: BPMNscript attaches a compensation handler to a step or a sub-process',
      );
    }
    if (el.eventDefinition.kind === 'cancel' && !givesUpItsWork(host)) {
      throw new UnsupportedEventFeatureError(
        el.id,
        `a cancel boundary event attaches to '${el.attachedToRef}', ` +
          `${withArticle(activityNoun(host))}`,
        "note: Operaton only allows a cancel boundary on a 'bpmn:transaction', " +
          'and refuses to deploy the file otherwise',
        "help: attach it to a 'bpmn:transaction', or take the cancel definition off it",
      );
    }
  }

  checkCancelPairing(flowElements, warnings);
}

/**
 * Operaton refuses two cancel handlers per block; a lone half deploys and
 * misbehaves at run time, so it warns.
 */
function checkCancelPairing(
  flowElements: FlowElement[],
  warnings: ImportWarning[],
): void {
  const boundaryByHost = new Map<string, string>();
  for (const el of flowElements) {
    if (el.kind !== 'boundaryEvent') continue;
    if (el.eventDefinition.kind !== 'cancel') continue;
    if (boundaryByHost.has(el.attachedToRef)) {
      throw new UnsupportedEventFeatureError(
        el.id,
        `a second cancel boundary event attaches to '${el.attachedToRef}'`,
        'note: Operaton allows one cancel boundary per block and refuses to ' +
          'deploy a file with two',
        'help: leave one cancel boundary event on the block',
      );
    }
    boundaryByHost.set(el.attachedToRef, el.id);
  }

  for (const el of flowElements) {
    if (!givesUpItsWork(el)) continue;
    const boundaryId = boundaryByHost.get(el.id);
    const givenUp = el.flowElements.some(
      (child) =>
        child.kind === 'endEvent' && child.eventDefinition?.kind === 'cancel',
    );
    if (givenUp && boundaryId === undefined) {
      warnings.push({
        elementId: el.id,
        category: 'carriedAsWritten',
        message:
          `block '${el.id}' has an end event that gives it up, but no cancel boundary event\n` +
          'note: Operaton deploys the file, then stops with an error the ' +
          'first time that end is reached\n' +
          `help: write 'on ${el.id}: cancel { ... }' beside the block to catch it`,
      });
    }
    if (!givenUp && boundaryId !== undefined) {
      warnings.push({
        elementId: boundaryId,
        category: 'carriedAsWritten',
        message:
          `cancel boundary event on '${el.id}' can never fire\n` +
          'note: it was imported, but nothing inside the block gives it up, ' +
          'so what follows the boundary can never run',
      });
    }
  }
}

/**
 * The engine misses the case where every path into a catch comes from
 * event-based gateways, so the paths are counted.
 */
function checkWaitBranches(
  flowElements: FlowElement[],
  sequenceFlows: SequenceFlow[],
): void {
  const waitIds = new Set(
    flowElements
      .filter((el) => el.kind === 'eventBasedGateway')
      .map((el) => el.id),
  );
  if (waitIds.size === 0) return;

  const byId = new Map(flowElements.map((el) => [el.id, el]));
  const incoming = new Map<string, number>();
  for (const sf of sequenceFlows) {
    incoming.set(sf.targetRef, (incoming.get(sf.targetRef) ?? 0) + 1);
  }

  for (const sf of sequenceFlows) {
    if (!waitIds.has(sf.sourceRef)) continue;

    const target = byId.get(sf.targetRef);
    if (target?.kind !== 'intermediateCatchEvent') {
      const named =
        target === undefined
          ? 'which names nothing beside it'
          : withArticle(flowElementNoun(target));
      throw new UnsupportedEventFeatureError(
        sf.targetRef,
        `a branch of the wait '${sf.sourceRef}' leads to ` +
          `'${sf.targetRef}', ${named}`,
        'note: every branch of a wait with several branches has to begin ' +
          'with something to wait for, and only a message, a timer, a signal ' +
          'or a condition counts as one here',
        'help: begin each branch with a message, timer, signal or condition ' +
          'to wait for, and put the steps that follow it inside that branch',
      );
    }

    // Unwritable in a script: the printer reaches a branch only through the
    // wait that opens it.
    if ((incoming.get(target.id) ?? 0) > 1) {
      throw new UnsupportedEventFeatureError(
        target.id,
        `'${target.id}' is reached by more than one path`,
        'note: a step inside a wait with several branches can only be ' +
          'reached through the wait that opens it',
        `help: leave '${target.id}' with the one path into it that starts at ` +
          `'${sf.sourceRef}', and lead the rest elsewhere`,
      );
    }
  }
}

function mapSubProcess(
  el: ModdleElement,
  warnings: ImportWarning[],
  element?: 'transaction',
): SubProcess {
  const id = requireId(el);
  collectLaneDrops(el, id, warnings);
  if (element === 'transaction') warnIgnoredTransactionAttrs(el, id, warnings);
  const named = readNamed(el, id, warnings);
  const { flowElements, sequenceFlows } = mapContainer(
    el,
    warnings,
    element ?? 'subProcess',
  );

  return {
    kind: 'subProcess',
    id,
    ...named,
    ...defined({ element }),
    ...readEngineAttributes(el, id, warnings),
    ...readIoMapping(el, id, warnings),
    flowElements,
    sequenceFlows,
  };
}

/** `parseTransaction` ignores these. */
const IGNORED_TRANSACTION_ATTRS: ReadonlyMap<string, string> = new Map([
  ['method', "Operaton does not read it on a 'bpmn:transaction'"],
  ['protocol', "Operaton does not read it on a 'bpmn:transaction'"],
  [
    'triggeredByEvent',
    "Operaton ignores it on a 'bpmn:transaction' and runs the block as an " +
      'ordinary step of the surrounding flow',
  ],
]);

function warnIgnoredTransactionAttrs(
  el: ModdleElement,
  id: string,
  warnings: ImportWarning[],
): void {
  for (const [name, reason] of IGNORED_TRANSACTION_ATTRS) {
    // An absent attribute reads back as undefined or as the moddle default
    // false.
    const value: unknown = el.get(name);
    if (value === undefined || value === false) continue;
    warnings.push({
      elementId: id,
      category: 'unmappedConstruct',
      message:
        `attribute '${name}' on '${id}' was not imported\n` +
        `note: ${reason}, so the imported block runs exactly as the original document does`,
    });
  }
}

function mapEventSubProcess(
  el: ModdleElement,
  warnings: ImportWarning[],
  hostKind: ContainerHostKind,
): SubProcess {
  const id = requireId(el);
  refuseLoopCharacteristics(el, id);
  refuseIoMapping(el, id);

  collectLaneDrops(el, id, warnings);
  warnNamedDrop(el, id, 'an event handler', warnings);

  const children = el.get('flowElements') as ModdleElement[];
  const startEvents = children.filter((c) => c.$type === 'bpmn:StartEvent');
  if (startEvents.length !== 1) {
    throw new UnsupportedEventFeatureError(
      id,
      'an event handler must have exactly one start event carrying its ' +
        `trigger (found ${startEvents.length})`,
      HANDLER_TRIGGER_NOTE,
    );
  }

  const { flowElements, sequenceFlows } = mapContainerChildren(
    el,
    warnings,
    (startEl) => mapEventSubProcessStart(startEl, id, warnings, hostKind),
    'eventSubProcess',
  );

  const settings = readEngineAttributes(el, id, warnings);
  const timerStarted = eventDefinitionsOf(startEvents[0]).some(
    (def) => def.$type === 'bpmn:TimerEventDefinition',
  );
  return {
    kind: 'subProcess',
    id,
    triggeredByEvent: true,
    ...(timerStarted
      ? dropContinuationCopyOfTimerJobSettings(settings, id, warnings)
      : settings),
    flowElements,
    sequenceFlows,
  };
}

/**
 * The sub-process's own copy reaches only its async job, has no spelling, and
 * would print beside the start's. It matters only when the sub-process has an
 * async continuation.
 */
function dropContinuationCopyOfTimerJobSettings(
  settings: EngineAttributes,
  id: string,
  warnings: ImportWarning[],
): Omit<EngineAttributes, TimerJobKey> {
  const { timer, continuation } = splitTimerJobSettings(settings);
  const continues =
    continuation.asyncBefore === true || continuation.asyncAfter === true;
  for (const key of Object.keys(timer)) {
    warnings.push({
      elementId: id,
      category: 'extensionAttribute',
      message:
        `setting '${key}' on '${id}' was not imported\n` +
        `note: the 'on timer' head's '${key}' configures the timer job its start event creates, ` +
        "while the event sub-process's own copy, which only its async " +
        'continuation job takes, has no spelling in the script',
      ...(continues ? ENGINE_READS : {}),
    });
  }
  return continuation;
}

function mapEventSubProcessStart(
  startEl: ModdleElement,
  handlerId: string,
  warnings: ImportWarning[],
  hostKind: ContainerHostKind,
): StartEvent {
  const id = requireId(startEl);
  refuseIoMapping(startEl, id);
  const defs = eventDefinitionsOf(startEl);
  if (defs.length !== 1) {
    throw new UnsupportedEventFeatureError(
      handlerId,
      'its start event must carry exactly one trigger definition ' +
        `(found ${defs.length})`,
      HANDLER_TRIGGER_NOTE,
    );
  }

  const eventDefinition = readCatchEventDefinition(
    defs[0],
    id,
    warnings,
    'start',
    true,
  );

  // The engine's compensation-handler lookup ignores the tag, so a transaction
  // hosts one as a subprocess does.
  if (
    eventDefinition.kind === 'compensation' &&
    hostKind !== 'subProcess' &&
    hostKind !== 'transaction'
  ) {
    throw new UnsupportedEventFeatureError(
      handlerId,
      'a compensation handler is hosted by ' +
        (hostKind === 'process' ? 'the process' : 'another event subprocess'),
      'note: a compensation handler must be hosted directly by the block ' +
        'whose completed work it undoes',
      'help: move it inside that block',
    );
  }

  const isInterrupting =
    startEl.get('isInterrupting') === false ? false : undefined;
  if (
    isInterrupting === false &&
    (eventDefinition.kind === 'error' ||
      eventDefinition.kind === 'compensation')
  ) {
    const trigger = withArticle(eventDefinition.kind);
    throw new UnsupportedEventFeatureError(
      handlerId,
      `${trigger} handler cannot be non-interrupting ('isInterrupting="false"')`,
      `note: BPMN requires ${trigger} trigger to interrupt its scope`,
    );
  }

  // Unlike a boundary, the start under `on` has a label slot;
  // warnElidedNamedDrop reports it if unprinted.
  const named = readNamed(startEl, id, warnings);
  return {
    kind: 'startEvent',
    id,
    ...named,
    eventDefinition,
    ...(isInterrupting === false ? { isInterrupting: false } : {}),
    ...readStartAttributes(startEl, id, 'eventSubProcess', warnings),
    ...readEngineAttributes(startEl, id, warnings),
  };
}

const NON_INTERRUPTING_REFUSALS: Partial<
  Record<EventDefinition['kind'], [detail: string, note: string]>
> = {
  error: [
    `an error boundary event cannot be non-interrupting ('cancelActivity="false"')`,
    'note: BPMN gives an error boundary no non-interrupting form',
  ],
  cancel: [
    `a cancel boundary event cannot be non-interrupting ('cancelActivity="false"')`,
    'note: Operaton deploys it and lets what follows the boundary run ' +
      'beside the block instead of taking over from it, which BPMNscript ' +
      'cannot write back',
  ],
};

function incomingBoundaryFlowRefusal(id: string): UnsupportedEventFeatureError {
  return new UnsupportedEventFeatureError(
    id,
    'a boundary event carries an incoming sequence flow',
    'note: it is triggered by its own event, not by an incoming flow',
  );
}

/** Validated later by {@link checkBoundaryEventHosts}. */
function mapBoundaryEvent(
  el: ModdleElement,
  warnings: ImportWarning[],
  containerEl: ModdleElement,
): BoundaryEvent {
  const id = requireId(el);

  const hostEl = getEl(el, 'attachedToRef');
  if (hostEl === undefined) {
    throw new UnsupportedEventFeatureError(
      id,
      "a boundary event has no 'attachedToRef'",
      'note: BPMN requires every boundary event to attach to an activity in its own container',
    );
  }

  const incoming = el.get('incoming') as ModdleElement[];
  if (incoming.length > 0) throw incomingBoundaryFlowRefusal(id);

  refuseIoMapping(el, id);

  const defs = eventDefinitionsOf(el);
  if (defs.length !== 1) {
    throw new UnsupportedEventFeatureError(
      id,
      `a boundary event must carry exactly one trigger definition (found ${defs.length})`,
    );
  }
  const [defEl] = defs;

  const eventDefinition = readCatchEventDefinition(
    defEl,
    id,
    warnings,
    'boundary',
    true,
  );
  warnNamedDrop(el, id, 'a boundary event', warnings);

  if (eventDefinition.kind === 'compensation') {
    return mapCompensationBoundary(el, id, requireId(hostEl), warnings);
  }

  const cancelActivity = el.get('cancelActivity') === false ? false : undefined;
  const nonInterrupting = NON_INTERRUPTING_REFUSALS[eventDefinition.kind];
  if (cancelActivity === false && nonInterrupting !== undefined) {
    throw new UnsupportedEventFeatureError(id, ...nonInterrupting);
  }

  return {
    kind: 'boundaryEvent',
    id,
    attachedToRef: requireId(hostEl),
    eventDefinition,
    ...(cancelActivity === false ? { cancelActivity: false } : {}),
    ...readEngineAttributes(el, id, warnings),
  };
}

/**
 * The engine starts a compensation boundary's handler only through
 * compensation, so the boundary never interrupts its step. Its flows are
 * checked in {@link pairCompensationHandlers}.
 */
function mapCompensationBoundary(
  el: ModdleElement,
  id: string,
  attachedToRef: string,
  warnings: ImportWarning[],
): BoundaryEvent {
  if (el.get('cancelActivity') === false) {
    warnings.push({
      elementId: id,
      category: 'unmappedConstruct',
      message:
        `'cancelActivity' on '${id}' was not imported\n` +
        'note: a compensation boundary never cancels its step',
    });
  }
  const compensationHandler = HANDLER_OF_BOUNDARY.get(el);
  return {
    kind: 'boundaryEvent',
    id,
    attachedToRef,
    eventDefinition: { kind: 'compensation' },
    ...defined({ compensationHandler }),
    ...readEngineAttributes(el, id, warnings),
  };
}

/**
 * `ensureNoIoMappingDefined` (start, boundary) and
 * `checkActivityInputOutputSupported` (gateway, event sub-process) refuse an
 * `operaton:inputOutput` here, with the same text.
 */
function refuseIoMapping(el: ModdleElement, id: string): void {
  if (extensionsOf(el, 'operaton:InputOutput').length === 0) return;
  const tag = xmlTagOf(el.$type);
  const triggered =
    el.get('triggeredByEvent') === true
      ? " with attribute 'triggeredByEvent = true'"
      : '';
  throw new UnsupportedExtensionFormError(
    id,
    `an 'operaton:inputOutput' mapping on a '${tag}'`,
    `note: Operaton fails the deployment on it ("operaton:inputOutput mapping unsupported ` +
      `for element type '${localNameOf(tag)}'${triggered}")`,
  );
}

/**
 * An error or escalation with no ref, or a codeless root, is catch-all; a
 * dangling ref is not. `conditionRunsOnEntry` is set where the engine
 * evaluates a conditional definition as soon as its element or scope is
 * entered; see {@link readConditionalBody}.
 */
function readCatchEventDefinition(
  defEl: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
  position: 'start' | 'boundary' | 'intermediate catch',
  conditionRunsOnEntry = false,
): EventDefinition {
  sweepEventDefinition(defEl, ownerId, warnings);
  warnCatchSideImplementationAttrs(defEl, ownerId, warnings);

  if (defEl.$type === 'bpmn:ErrorEventDefinition') {
    const ref = getEl(defEl, 'errorRef');
    const errorCode = ref
      ? readText(ref, 'errorCode')
      : readDanglingErrorCode(defEl, ownerId, warnings);
    // `ErrorEventDefinition.catchesError` takes only a null code for all.
    if (errorCode === '') {
      throw new UnsupportedEventFeatureError(
        ownerId,
        ref
          ? `its error '${ref.id}' has the empty error code`
          : `its error reference ('errorRef=""') stands for the empty error code`,
        'note: Operaton catches only an error thrown with that code, and the script cannot write it',
      );
    }
    const codeVariable = readCatchVariable(
      defEl,
      ownerId,
      'errorCodeVariable',
      'code',
      warnings,
    );
    const messageVariable = readCatchVariable(
      defEl,
      ownerId,
      'errorMessageVariable',
      'message',
      warnings,
    );
    return {
      kind: 'error',
      ...defined({ errorCode, codeVariable, messageVariable }),
    };
  }

  if (defEl.$type === 'bpmn:EscalationEventDefinition') {
    const ref = getEl(defEl, 'escalationRef');
    const written = unresolvedRef(defEl, 'escalationRef');
    if (ref === undefined && written !== undefined) {
      throw new UnsupportedEventFeatureError(
        ownerId,
        ...danglingEscalationDetail(written),
      );
    }
    const escalationCode = ref ? readString(ref, 'escalationCode') : undefined;
    const codeVariable = readCatchVariable(
      defEl,
      ownerId,
      'escalationCodeVariable',
      'code',
      warnings,
    );
    return {
      kind: 'escalation',
      ...defined({ escalationCode, codeVariable }),
    };
  }

  if (defEl.$type === 'bpmn:CompensateEventDefinition') {
    warnCatchCompensateFeatures(defEl, ownerId, warnings);
    return { kind: 'compensation' };
  }
  const shared = readSharedEventDefinition(defEl, ownerId);
  if (shared !== undefined) return shared;

  if (defEl.$type === 'bpmn:TimerEventDefinition') {
    return {
      kind: 'timer',
      ...readTimerDefinition(defEl, ownerId, warnings),
    };
  }

  if (defEl.$type === 'bpmn:ConditionalEventDefinition') {
    return {
      kind: 'conditional',
      ...readConditionalDefinition(
        defEl,
        ownerId,
        warnings,
        conditionRunsOnEntry,
      ),
    };
  }

  // BPMN has no cancel start, and Operaton refuses a cancel intermediate catch.
  if (defEl.$type === 'bpmn:CancelEventDefinition' && position === 'boundary') {
    return { kind: 'cancel' };
  }

  // Only `parseIntermediateCatchEvent` reads a link on the catch side: a start
  // ignores it, a boundary refuses it.
  if (
    defEl.$type === 'bpmn:LinkEventDefinition' &&
    position === 'intermediate catch'
  ) {
    return readLinkDefinition(defEl, ownerId);
  }

  // The await site admits no tag the arms above leave unread, so only a start
  // or boundary gets here.
  throw new UnsupportedEventDefinitionError(
    ownerId,
    position as 'start' | 'boundary',
    defEl.$type,
  );
}

function sweepEventDefinition(
  defEl: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
  qualifier?: string,
): void {
  collectExtensionDrops(defEl, ownerId, warnings, qualifier);
  collectUnmappedBpmnDrops(defEl, ownerId, warnings);
  warnDocumentationDrop(defEl, ownerId, 'an event definition', warnings);
}

/** The engine takes a dangling `errorRef`'s text as the code. */
function readDanglingErrorCode(
  defEl: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
): string | undefined {
  const written = unresolvedRef(defEl, 'errorRef');
  if (written === undefined || written === '') return written;
  warnings.push({
    elementId: ownerId,
    category: 'rewritten',
    message:
      `unresolved errorRef '${written}'\n` +
      `note: Operaton uses it as the error code, and the rebuild adds a bpmn:error with code '${written}'`,
  });
  return written;
}

/**
 * Unlike an error, an escalation reference the engine cannot resolve fails the
 * deployment.
 */
function danglingEscalationDetail(
  written: string,
): [detail: string, note: string] {
  return [
    `its escalation reference ('escalationRef="${written}"') names no 'bpmn:escalation' root`,
    'note: Operaton refuses to deploy it ("could not find escalation with id ' +
      `'${written}'")`,
  ];
}

/**
 * `parseIntermediateLinkEventCatchBehavior` throws on a nameless catch, and
 * `parseSequenceFlow` fails every flow into a nameless throw.
 */
function readLinkDefinition(
  defEl: ModdleElement,
  ownerId: string,
): EventDefinition {
  const linkName = readString(defEl, 'name');
  if (linkName === undefined) {
    throw new UnsupportedEventFeatureError(
      ownerId,
      'a link definition carries no name',
      'note: the name is what a link throw and its catch match on, so one ' +
        'without it has nothing to match',
      'help: give the link definition a name, and the same name to the ' +
        'throw and the catch it joins',
    );
  }
  return { kind: 'link', linkName };
}

function readSharedEventDefinition(
  defEl: ModdleElement,
  ownerId: string,
): EventDefinition | undefined {
  if (defEl.$type === 'bpmn:MessageEventDefinition') {
    return {
      kind: 'message',
      messageName: resolveNamedRootRef(defEl, 'messageRef', ownerId, 'message'),
    };
  }
  if (defEl.$type === 'bpmn:SignalEventDefinition') {
    return {
      kind: 'signal',
      signalName: resolveNamedRootRef(defEl, 'signalRef', ownerId, 'signal'),
    };
  }
  return undefined;
}

/**
 * moddle reads an absent `waitForCompletion` back as its default `true`, so
 * only an explicit `false` counts. The engine waits either way
 * (`BpmnParse.parseThrowCompensateEventDefinition` only warns).
 */
function readThrowCompensation(
  defEl: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
): EventDefinition {
  if (defEl.get('waitForCompletion') === false) {
    warnings.push({
      elementId: ownerId,
      category: 'unmappedConstruct',
      message:
        `'waitForCompletion="false"' on '${ownerId}' was not imported\n` +
        'note: Operaton always waits for the compensation to finish',
    });
  }
  const target = getEl(defEl, 'activityRef');
  const dangling =
    target === undefined ? unresolvedRef(defEl, 'activityRef') : undefined;
  if (dangling !== undefined) {
    throw new UnsupportedEventFeatureError(
      ownerId,
      `its compensation target ('activityRef="${dangling}"') names no activity`,
      'note: Operaton refuses to deploy it ("Invalid attribute value for \'activityRef\'")',
    );
  }
  return {
    kind: 'compensation',
    ...(target === undefined ? {} : { activityRef: requireId(target) }),
  };
}

/**
 * `BpmnParse.validateCatchCompensateEventDefinition` only warns about both and
 * ignores them. As on a throw, only an explicit `waitForCompletion="false"`
 * counts.
 */
function warnCatchCompensateFeatures(
  defEl: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
): void {
  const written = [
    ...(getEl(defEl, 'activityRef') !== undefined ||
    unresolvedRef(defEl, 'activityRef') !== undefined
      ? ["'activityRef'"]
      : []),
    ...(defEl.get('waitForCompletion') === false
      ? ['\'waitForCompletion="false"\'']
      : []),
  ];
  for (const attr of written) {
    warnings.push({
      elementId: ownerId,
      category: 'unmappedConstruct',
      message:
        `${attr} on '${ownerId}' was not imported\n` +
        'note: Operaton ignores it on a compensation catch',
    });
  }
}

/**
 * `BpmnParse` never reads the `messageRef` of a thrown message: an
 * implementation sends it, and without one the event passes the token on. The
 * schema check at deployment still reads the attribute as a QName, so a prefix
 * without a declaration fails it.
 */
function readThrownMessage(
  defEl: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
): EventDefinition {
  const ref = getEl(defEl, 'messageRef');
  const written =
    ref === undefined ? unresolvedRef(defEl, 'messageRef') : undefined;
  const undeclared = UNDECLARED_PREFIX_REFS.get(defEl)?.get('bpmn:messageRef');
  if (undeclared !== undefined) {
    throw new UnsupportedEventFeatureError(
      ownerId,
      `the thrown message's reference ('messageRef="${undeclared}"') uses the undeclared prefix '${undeclared.slice(0, undeclared.indexOf(':'))}'`,
      "note: Operaton validates the reference as a QName and refuses to deploy one whose prefix has no 'xmlns' declaration",
    );
  }
  if (written !== undefined) {
    warnings.push({
      elementId: ownerId,
      category: 'unmappedConstruct',
      message:
        `the thrown message's reference '${written}' was not imported\n` +
        'note: Operaton never reads the reference of a thrown message',
    });
  }
  const messageName = ref ? readString(ref, 'name') : undefined;
  return { kind: 'message', ...defined({ messageName }) };
}

/**
 * `parseSignalEventDefinition` reads the payload with the call activity's own
 * `operaton:in` reader, and `async` only as the exact text `true`. Only a
 * throw uses either.
 */
function readThrownSignal(
  defEl: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
): EventDefinition {
  const signalName = resolveNamedRootRef(defEl, 'signalRef', ownerId, 'signal');
  const { businessKey, inMappings } = readCallMappings(
    extensionsOf(defEl, 'operaton:In'),
    ownerId,
    (detail, ...notes) =>
      new UnsupportedEventFeatureError(ownerId, detail, ...notes),
    warnings,
  );
  return {
    kind: 'signal',
    signalName,
    ...(defEl.get('operaton:async') === true ? { async: true } : {}),
    ...defined({ businessKey, inMappings }),
  };
}

/**
 * A catch position: the engine evaluates every message and signal name as an
 * expression, so it is carried as written, and refuses to deploy a catch whose
 * reference is missing, dangling, or points at a root without a name.
 */
function resolveNamedRootRef(
  defEl: ModdleElement,
  refProperty: 'messageRef' | 'signalRef',
  ownerId: string,
  label: 'message' | 'signal',
): string {
  const rootKind = label === 'message' ? 'bpmn:Message' : 'bpmn:Signal';
  const ref = getEl(defEl, refProperty);
  const written =
    ref === undefined ? unresolvedRef(defEl, refProperty) : undefined;
  if (written !== undefined) {
    throw new UnsupportedEventFeatureError(
      ownerId,
      `its ${label} reference ('${refProperty}="${written}"') names no '${rootKind}' root`,
      'note: BPMNscript matches it to a root id as written, and Operaton refuses ' +
        "a reference it cannot resolve through the document's namespace declarations",
    );
  }
  const name = ref ? readString(ref, 'name') : undefined;
  // `EventSubscriptionDeclaration.hasEventName` trims the name before it checks.
  if (label === 'message' && (name === undefined || name.trim() === '')) {
    throw new UnsupportedEventFeatureError(
      ownerId,
      'the caught message has no name',
      'note: Operaton refuses to deploy a message catch without one',
    );
  }
  if (name === undefined) {
    throw new UnsupportedEventFeatureError(
      ownerId,
      `a ${label} definition must reference a '${rootKind}' root with a non-empty name`,
    );
  }
  return name;
}

const TIMER_CHILD_TO_KIND = invert(TIMER_KIND_TO_CHILD);

function readTimerDefinition(
  defEl: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
): Omit<Extract<EventDefinition, { kind: 'timer' }>, 'kind'> {
  const childNames = Object.keys(
    TIMER_CHILD_TO_KIND,
  ) as (keyof typeof TIMER_CHILD_TO_KIND)[];
  const present = childNames.filter(
    (childName) => getEl(defEl, childName) !== undefined,
  );

  if (present.length !== 1) {
    throw new UnsupportedEventFeatureError(
      ownerId,
      "a timer definition must carry exactly one of 'timeDuration', 'timeDate' " +
        `and 'timeCycle' (found ${present.length})`,
    );
  }

  const [childName] = present;
  const expressionEl = defEl.get(childName) as ModdleElement;
  // 'BpmnParse.parseExpression' trims the text of every timer kind at
  // deployment, so the padding never reaches the engine.
  const expression = readString(expressionEl, 'body')?.trim();
  if (!expression) {
    throw new UnsupportedEventFeatureError(
      ownerId,
      `the '${childName}' of a timer definition has an empty body`,
    );
  }
  const expressionDocumentation = readDocumentation(
    expressionEl,
    ownerId,
    warnings,
  );
  return {
    timerKind: TIMER_CHILD_TO_KIND[childName],
    expression,
    ...defined({ expressionDocumentation }),
  };
}

function readConditionalDefinition(
  defEl: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
  runsOnEntry: boolean,
): Omit<Extract<EventDefinition, { kind: 'conditional' }>, 'kind'> {
  const narrowing = readConditionalNarrowing(defEl, ownerId, warnings);
  return {
    ...readConditionalBody(defEl, ownerId, warnings, runsOnEntry),
    ...narrowing,
  };
}

/**
 * Operaton re-evaluates the condition only on a change of the named variable
 * and of a listed kind. Both texts are carried exactly; only shapes the script
 * cannot write are refused.
 */
function readConditionalNarrowing(
  defEl: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
): { variableName?: string; variableEvents?: string } {
  const variableName = readText(defEl, `operaton:${VARIABLE_NAME_KEY}`);
  if (variableName === '') {
    throw new UnsupportedEventFeatureError(
      ownerId,
      `a conditional definition's 'operaton:${VARIABLE_NAME_KEY}' is empty`,
      'note: Operaton then evaluates the condition again only when a variable with the empty name changes, which the script cannot write',
    );
  }
  const written = readText(defEl, `operaton:${VARIABLE_EVENTS_KEY}`);
  if (written === '') {
    warnings.push({
      elementId: ownerId,
      category: 'rewritten',
      message:
        `setting '${VARIABLE_EVENTS_KEY}' on '${ownerId}' is empty and is written back absent\n` +
        'note: Operaton reads an empty list as every kind of change, as it reads an absent one',
    });
  }
  const variableEvents = written === '' ? undefined : written;
  const invalid =
    variableEvents === undefined
      ? undefined
      : variableEventEntries(variableEvents).find(
          (entry) =>
            !(CONDITIONAL_VARIABLE_EVENTS as readonly string[]).includes(entry),
        );
  if (invalid !== undefined) {
    throw new UnsupportedEventFeatureError(
      ownerId,
      `a conditional definition's 'operaton:${VARIABLE_EVENTS_KEY}' lists ${invalid === '' ? 'an empty entry' : `'${visibleEntry(invalid)}'`}`,
      `note: Operaton listens only for ${CONDITIONAL_VARIABLE_EVENTS_LIST}, so that entry never matches`,
    );
  }
  return defined({ variableName, variableEvents });
}

/**
 * An intermediate catch, a boundary event and an event sub-process start are
 * evaluated with no variable event when the engine enters their element or
 * scope, so a text condition there fails every run. The branches of an
 * event-based gateway are evaluated in an order the document does not fix and
 * stop at the first that holds, and a start event of the process is never
 * evaluated when the process starts by key, so text there may not fail.
 */
function readConditionalBody(
  defEl: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
  runsOnEntry: boolean,
): Omit<Extract<EventDefinition, { kind: 'conditional' }>, 'kind'> {
  const conditionEl = getEl(defEl, 'condition');
  if (conditionEl !== undefined) {
    refuseConditionType(conditionEl, ownerId);
    const language = readText(conditionEl, 'language');
    const resource = readNamespacedAttr(conditionEl, 'resource');
    if (language !== undefined) {
      const condition = readScriptCondition(
        language,
        readText(conditionEl, 'body') ?? '',
        resource,
        ownerId,
        (detail, ...notes) =>
          new UnsupportedEventFeatureError(ownerId, detail, ...notes),
        warnings,
      );
      const conditionDocumentation = readDocumentation(
        conditionEl,
        ownerId,
        warnings,
      );
      return { condition, ...defined({ conditionDocumentation }) };
    }
    warnLoneConditionResource(resource, ownerId, warnings);
  }
  if (conditionEl === undefined) {
    throw new UnsupportedEventFeatureError(
      ownerId,
      'a conditional definition must carry a condition with a non-empty body',
    );
  }
  const condition = readText(conditionEl, 'body') ?? '';
  const refuse: Refusal = (detail, ...notes) =>
    new UnsupportedEventFeatureError(ownerId, detail, ...notes);
  if (runsOnEntry) {
    refuseConditionText(
      'conditional-event',
      condition,
      ownerId,
      `conditional event '${ownerId}'`,
    );
  } else if (condition === '') {
    throw refuse(
      'a conditional definition must carry a condition with a non-empty body',
    );
  } else {
    carryUnreadConditionText(
      condition.trim(),
      'uel',
      `'bpmn:condition' on '${ownerId}'`,
      ownerId,
      refuse,
      warnings,
    );
  }
  const rewritten = openerRewriteWarning(condition, ownerId);
  if (rewritten !== undefined) warnings.push(rewritten);
  const conditionDocumentation = readDocumentation(
    conditionEl!,
    ownerId,
    warnings,
  );
  return {
    condition,
    ...defined({ conditionDocumentation }),
  };
}

/**
 * {@link mapEndEvent} refuses a link end first; Operaton runs one as a none
 * end.
 */
function readThrowEventDefinition(
  defEl: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
): EventDefinition {
  sweepEventDefinition(defEl, ownerId, warnings, 'throw');
  warnThrowSideBindingAttrs(defEl, ownerId, warnings);

  if (defEl.$type === 'bpmn:ErrorEventDefinition') {
    const ref = getEl(defEl, 'errorRef');
    if (ref === undefined) {
      const errorCode = readDanglingErrorCode(defEl, ownerId, warnings);
      if (errorCode !== undefined) return { kind: 'error', errorCode };
      throw new UnsupportedEventFeatureError(
        ownerId,
        "its error definition carries no 'errorRef'",
        "note: Operaton refuses to deploy it (\"'errorRef' attribute is mandatory on error end " +
          'event")',
        THROW_CODE_HELP,
      );
    }
    const errorCode = readString(ref, 'errorCode');
    if (errorCode === undefined) {
      throw new UnsupportedEventFeatureError(
        ownerId,
        `its error reference names a root that carries no code ('${ref.id}')`,
        "note: Operaton refuses to deploy the throw (\"'errorCode' is " +
          'mandatory on errors referenced by throwing error event ' +
          'definitions")',
        THROW_CODE_HELP,
      );
    }
    return { kind: 'error', errorCode };
  }

  if (defEl.$type === 'bpmn:CompensateEventDefinition') {
    return readThrowCompensation(defEl, ownerId, warnings);
  }
  if (defEl.$type === 'bpmn:MessageEventDefinition') {
    return readThrownMessage(defEl, ownerId, warnings);
  }
  if (defEl.$type === 'bpmn:SignalEventDefinition') {
    return readThrownSignal(defEl, ownerId, warnings);
  }

  if (defEl.$type === 'bpmn:LinkEventDefinition') {
    return readLinkDefinition(defEl, ownerId);
  }

  const ref = getEl(defEl, 'escalationRef');
  if (ref === undefined) {
    const written = unresolvedRef(defEl, 'escalationRef');
    const [detail, note] =
      written === undefined
        ? [
            "its escalation definition carries no 'escalationRef'",
            'note: Operaton refuses to deploy it ("escalationEventDefinition does ' +
              "not have required attribute 'escalationRef'\")",
          ]
        : danglingEscalationDetail(written);
    throw new UnsupportedEventFeatureError(
      ownerId,
      detail,
      note,
      THROW_CODE_HELP,
    );
  }
  const escalationCode = readString(ref, 'escalationCode');
  if (escalationCode === undefined) {
    throw new UnsupportedEventFeatureError(
      ownerId,
      `its escalation reference names a root that carries no code ('${ref.id}')`,
      'note: Operaton refuses to deploy a throw of one ' +
        '("throwing escalation event must have an \'escalationCode\'", and ' +
        '"escalation end event must have an \'escalationCode\'")',
      THROW_CODE_HELP,
    );
  }
  return { kind: 'escalation', escalationCode };
}

/**
 * Throw and catch carry the same definition `$type`, and the catch side reads
 * these names, so the sweep cannot report them.
 */
function warnThrowSideBindingAttrs(
  defEl: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
): void {
  const names =
    defEl.$type === 'bpmn:ErrorEventDefinition' ||
    defEl.$type === 'operaton:ErrorEventDefinition'
      ? ['errorCodeVariable', 'errorMessageVariable']
      : defEl.$type === 'bpmn:EscalationEventDefinition'
        ? ['escalationCodeVariable']
        : [];
  for (const name of names) {
    if (readNamespacedAttr(defEl, name) === undefined) continue;
    warnings.push({
      elementId: ownerId,
      category: 'extensionAttribute',
      message:
        `setting '${name}' on '${ownerId}' was not imported\n` +
        "note: it only takes effect on a catch (an 'on' handler), and has no effect on a throw",
    });
  }
}

/**
 * `parseIntermediateThrowEvent` returns before reading these off a link throw.
 */
function warnLinkThrowEngineSettings(
  el: ModdleElement,
  id: string,
  warnings: ImportWarning[],
): void {
  const { executionListeners, ...settings } = readEngineAttributes(
    el,
    id,
    warnings,
  );
  const report = (what: string, does: string): void => {
    warnings.push({
      elementId: id,
      category: 'extensionAttribute',
      message:
        `${what} on '${id}' was not imported\n` +
        `note: Operaton creates no activity for a link throw, so it never ${does} one`,
    });
  };
  for (const key of Object.keys(settings)) {
    report(`setting '${key}'`, 'reads a setting on');
  }
  for (const listener of executionListeners ?? []) {
    report(`execution listener '${listener.event}'`, 'runs a listener on');
  }
  for (const block of extensionValues(el)) {
    if (block.$type === 'operaton:Properties') {
      report("'operaton:properties' block", 'reads a property list on');
    }
    if (block.$type === 'operaton:InputOutput') {
      report("'operaton:inputOutput' block", 'reads a mapping on');
    }
  }
}

/** Only a throw sends the message, so a catch reads no implementation. */
function warnCatchSideImplementationAttrs(
  defEl: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
): void {
  if (defEl.$type !== 'bpmn:MessageEventDefinition') return;
  const report = (what: string): void => {
    warnings.push({
      elementId: ownerId,
      category: 'extensionAttribute',
      message:
        `${what} on '${ownerId}' was not imported\n` +
        "note: it only takes effect on a throw ('throw message' or 'emit message'), and has no effect on a catch",
    });
  };
  for (const name of [...IMPLEMENTATION_ATTRS, ...IMPLEMENTATION_EXTRA_ATTRS]) {
    if (readNamespacedAttr(defEl, name) !== undefined) {
      report(`setting '${name}'`);
    }
  }
  for (const child of extensionValues(defEl)) {
    if (IMPLEMENTATION_EXTRA_CHILDREN.includes(child.$type)) {
      report(childSubject(child));
    }
  }
}

function childSubject(child: ModdleElement): string {
  return describeChild(child, child.$type).replace(/^an /, '');
}

/**
 * An end's fate depends on print position, unknown here, so its message covers
 * both outcomes.
 */
function warnElidedNamedDrop(
  el: StartEvent | EndEvent,
  container: PrintContainer,
  startTriggerSuppressed: boolean,
  warnings: ImportWarning[],
): void {
  if (!isElidedOnPrint(el, container, startTriggerSuppressed)) return;
  const isStart = el.kind === 'startEvent';
  const report = (
    category: ImportWarningCategory,
    subject: string,
    noun: string = category,
    engineReads = false,
  ): void => {
    const reserved =
      `note: '${el.id}' is the kind of name BPMNscript generates for ` +
      'itself, which a script cannot repeat';
    const help = `help: rename it in the diagram to keep the ${noun}`;
    const message = (
      isStart
        ? [
            `${subject} on '${el.id}' was not written to the script`,
            `${reserved}, so this start is left out entirely, and its ${noun} with it`,
            help,
          ]
        : [
            `${subject} on '${el.id}' cannot be kept as written`,
            `${reserved}, so where the script can do without this end, it is ` +
              `left out with its ${noun}, and anywhere else it prints under that name and is refused when read back`,
            help,
          ]
    ).join('\n');
    warnings.push({
      elementId: el.id,
      category,
      message,
      ...(engineReads ? ENGINE_READS : {}),
    });
  };
  if (el.name !== undefined) report('label', `label '${oneLine(el.name)}'`);
  if (el.documentation !== undefined) report('documentation', 'documentation');
  if (el.kind === 'startEvent' && el.initiator !== undefined) {
    report(
      'extensionAttribute',
      "'operaton:initiator' setting",
      'initiator',
      true,
    );
  }
}

function warnNamedDrop(
  el: ModdleElement,
  id: string,
  surface: string,
  warnings: ImportWarning[],
  linkName?: string,
): void {
  // The export writes no label here except a link's name, so any other name,
  // even one equal to the id in words, is lost.
  const label = readText(el, 'name');
  if (label !== undefined && label !== linkName) {
    warnings.push({
      elementId: id,
      category: 'label',
      message:
        `label '${oneLine(label)}' on '${id}' was not imported\n` +
        `note: ${surface} has no label in BPMNscript`,
    });
  }
  warnDocumentationDrop(el, id, surface, warnings);
}

function warnDocumentationDrop(
  el: ModdleElement,
  id: string,
  surface: string,
  warnings: ImportWarning[],
): void {
  if (documentationChildren(el).length === 0) return;
  warnings.push({
    elementId: id,
    category: 'documentation',
    message:
      `documentation on '${id}' was not imported\n` +
      `note: ${surface} has no documentation in BPMNscript`,
  });
}

function mapCallActivity(
  el: ModdleElement,
  warnings: ImportWarning[],
): CallActivity {
  const id = requireId(el);
  const named = readNamed(el, id, warnings);

  const processKey = readString(el, 'calledElement');
  // `parseCallActivity` refuses neither and both, and runs a `caseRef` alone as
  // a case call.
  const caseKey = readNamespacedAttr(el, 'caseRef');
  if (processKey !== undefined && caseKey !== undefined) {
    throw new UnsupportedCallActivityError(
      id,
      `it names a 'calledElement' beside 'operaton:caseRef="${caseKey}"'`,
      'note: Operaton refuses to deploy it ("The attributes ' +
        "'calledElement' or 'caseRef' cannot be used together\")",
    );
  }
  const calledElement = processKey ?? caseKey;
  if (calledElement === undefined) {
    throw new UnsupportedCallActivityError(
      id,
      "it names neither a 'calledElement' nor an 'operaton:caseRef'",
      'note: Operaton refuses to deploy it ("Missing ' +
        "attribute 'calledElement' or 'caseRef'\")",
    );
  }
  const callee = caseKey === undefined ? 'process' : 'case';

  const pinPrefix = callee === 'case' ? 'case' : 'calledElement';
  for (const attr of OTHER_CALLEE_PIN_ATTRS[callee]) {
    if (readNamespacedAttr(el, attr) === undefined) continue;
    warnings.push({
      elementId: id,
      category: 'extensionAttribute',
      message:
        `setting '${attr}' on '${id}' was not imported\n` +
        `note: Operaton does not read it on a ${callee} call`,
    });
  }
  const binding = readVersionBinding(
    el,
    id,
    pinPrefix,
    (detail, ...notes) =>
      new UnsupportedCallActivityError(id, detail, ...notes),
    warnings,
  );
  const tenantId = readTenantId(el, id, `${pinPrefix}TenantId`, warnings);
  const { businessKey, inMappings, outMappings } = readCallMappings(
    extensionValues(el),
    id,
    (detail, ...notes) =>
      new UnsupportedCallActivityError(id, detail, ...notes),
    warnings,
  );
  if (callee === 'case') warnCaseCallMapper(el, id, warnings);
  const mapper =
    callee === 'case' ? undefined : readCallVariableMapper(el, id, warnings);

  return {
    kind: 'callActivity',
    id,
    ...named,
    calledElement,
    ...(callee === 'case' ? { calls: 'case' as const } : {}),
    ...defined({
      binding,
      tenantId,
      businessKey,
      mapper,
      inMappings,
      outMappings,
    }),
    ...readEngineAttributes(el, id, warnings),
    ...readIoMapping(el, id, warnings),
  };
}

/**
 * `parseCallActivity` reads the version tag under one name for both callees and
 * every other pin under the callee's own.
 */
const OTHER_CALLEE_PIN_ATTRS = {
  process: ['caseBinding', 'caseVersion', 'caseTenantId'],
  case: [
    'calledElementBinding',
    'calledElementVersion',
    'calledElementTenantId',
  ],
} as const;

/** `parseTenantId` ignores an empty tenant and keeps any other text. */
function readTenantId(
  el: ModdleElement,
  id: string,
  attr: string,
  warnings: ImportWarning[],
): string | undefined {
  const tenantId = readNamespacedText(el, attr);
  if (tenantId !== '') return tenantId;
  warnings.push({
    elementId: id,
    category: 'extensionAttribute',
    message:
      `setting '${attr}' on '${id}' was not imported\n` +
      'note: Operaton ignores an empty tenant',
  });
  return undefined;
}

/** `parseCallActivity` builds a mapper for a process call alone. */
function warnCaseCallMapper(
  el: ModdleElement,
  id: string,
  warnings: ImportWarning[],
): void {
  for (const attr of Object.values(VARIABLE_MAPPING_ATTR_BY_KIND)) {
    if (readNamespacedText(el, attr) === undefined) continue;
    warnings.push({
      elementId: id,
      category: 'extensionAttribute',
      message:
        `setting '${attr}' on '${id}' was not imported\n` +
        'note: Operaton runs no mapper on a case call',
    });
  }
}

/**
 * `parseCallActivity` takes the variable-mapping class and drops the delegate
 * expression beside it, so the loser warns.
 */
function readCallVariableMapper(
  el: ModdleElement,
  id: string,
  warnings: ImportWarning[],
): CallVariableMapper | undefined {
  const classAttr = VARIABLE_MAPPING_ATTR_BY_KIND.class;
  const delegateAttr = VARIABLE_MAPPING_ATTR_BY_KIND.delegateExpression;
  // An empty attribute still selects its branch in `parseCallActivity`.
  const className = readText(el, `operaton:${classAttr}`);
  const expression = readText(el, `operaton:${delegateAttr}`);

  if (className !== undefined && expression !== undefined) {
    warnings.push(
      buildShadowedImplementationWarning(
        id,
        delegateAttr,
        `'operaton:${classAttr}'`,
      ),
    );
  }

  const mapper: CallVariableMapper | undefined =
    className !== undefined
      ? { kind: 'class', className }
      : expression !== undefined
        ? { kind: 'delegateExpression', expression }
        : undefined;
  if (mapper === undefined) return undefined;
  refuseTextDelegate(
    mapper,
    id,
    `call activity '${id}'`,
    'variable mapping delegate expression',
  );
  refuseClassHoldingExpression(mapper, id, `call activity '${id}'`);
  const unrunnable = unrunnableCodeBinding(
    mapper,
    `operaton:${VARIABLE_MAPPING_ATTR_BY_KIND[mapper.kind]}`,
  );
  if (unrunnable !== undefined) {
    throw new UnsupportedCallActivityError(id, ...unrunnable);
  }
  return mapper;
}

/** Builds a refusal from a short cause and the `note:`/`help:` lines after it. */
type Refusal = (detail: string, ...notes: string[]) => Error;

/**
 * Where the engine parses a pinned version, failing on text that is no number,
 * and the attribute it reads a version tag from: a case call reads the
 * process call's.
 */
const PIN_READ_POINT = {
  calledElement: 'the call is reached',
  case: 'the call is reached',
  decisionRef: 'the decision is evaluated',
  formRef: 'a form is looked up',
} as const;

const VERSION_TAG_ATTR = {
  calledElement: 'calledElementVersionTag',
  case: 'calledElementVersionTag',
  decisionRef: 'decisionRefVersionTag',
} as const;

/**
 * A word outside `parseBinding`'s four runs as latest; `parseFormDefinition`
 * refuses it on a form reference, which has no version tag either.
 */
function readVersionBinding<P extends keyof typeof PIN_READ_POINT>(
  el: ModdleElement,
  id: string,
  prefix: P,
  refusal: Refusal,
  warnings: ImportWarning[],
): (P extends 'formRef' ? VersionBinding : CallableBinding) | undefined {
  const bindingValue = readNamespacedAttr(el, `${prefix}Binding`);
  const version = readNamespacedAttr(el, `${prefix}Version`);
  const tagAttr =
    prefix === 'formRef'
      ? undefined
      : VERSION_TAG_ATTR[prefix as Exclude<P, 'formRef'>];
  const versionTag =
    tagAttr === undefined ? undefined : readNamespacedText(el, tagAttr);

  let binding: CallableBinding | undefined;
  switch (bindingValue) {
    case undefined:
      binding = undefined;
      break;
    case 'latest':
    case 'deployment':
      binding = { kind: bindingValue };
      break;
    case 'version':
      if (version === undefined) {
        throw refusal(
          `'${prefix}Binding="version"' is set without a '${prefix}Version'`,
          prefix === 'formRef'
            ? 'note: Operaton deploys it, but looks the form up by an absent version, so rendering it fails with ' +
                '"No Operaton Form Definition was found"'
            : 'note: the engine cannot resolve which version to use',
        );
      }
      if (!isVersionText(version)) {
        throw refusal(
          `'${prefix}Version="${version}"' is not a version number the engine can read, or an expression`,
          isJavaInt(version)
            ? `note: the engine looks the version up each time ${PIN_READ_POINT[prefix]}, and no deployed version matches it, since versions start at 1`
            : `note: the engine parses the version as an integer each time ${PIN_READ_POINT[prefix]}, and this text fails to parse`,
        );
      }
      binding = { kind: 'version', version };
      break;
    case 'versionTag':
      if (tagAttr === undefined) {
        throw refusal(...formRefBindingRefusal(bindingValue));
      }
      if (prefix === 'case') {
        throw refusal(
          `'${prefix}Binding="versionTag"' pins a version tag`,
          'note: Operaton finds no case by a version tag, so the call fails whenever it runs',
        );
      }
      if (versionTag === undefined) {
        throw refusal(
          `'${prefix}Binding="versionTag"' is set without a '${tagAttr}'`,
          `note: Operaton refuses to deploy it ("Missing attribute '${tagAttr}' when '${prefix}Binding' has value 'versionTag'")`,
        );
      }
      if (versionTag === '') {
        throw refusal(
          `'${tagAttr}' is empty beside '${prefix}Binding="versionTag"'`,
          'note: Operaton finds no definition with an empty tag, so the call fails whenever it runs',
        );
      }
      binding = { kind: 'versionTag', versionTag };
      break;
    default:
      if (prefix === 'formRef')
        throw refusal(...formRefBindingRefusal(bindingValue));
      binding = { kind: 'latest' };
      warnings.push({
        elementId: id,
        category: 'rewritten',
        message:
          `'${prefix}Binding="${bindingValue}"' on '${id}' imports as 'binding: latest'\n` +
          'note: Operaton reads an unknown binding word as latest, and BPMNscript ' +
          `writes it back as '${prefix}Binding="latest"', ` +
          'which the engine reads the same',
      });
      break;
  }

  if (version !== undefined && binding?.kind !== 'version') {
    warnings.push({
      elementId: id,
      category: 'extensionAttribute',
      message:
        `setting '${prefix}Version' on '${id}' was not imported\n` +
        `note: it has no effect without '${prefix}Binding="version"'`,
    });
  }
  if (
    tagAttr !== undefined &&
    versionTag !== undefined &&
    binding?.kind !== 'versionTag'
  ) {
    warnings.push({
      elementId: id,
      category: 'extensionAttribute',
      message:
        `setting '${tagAttr}' on '${id}' was not imported\n` +
        `note: it has no effect without '${prefix}Binding="versionTag"'`,
    });
  }

  // A form reference refuses a version tag above, so it never reaches here.
  return binding as
    (P extends 'formRef' ? VersionBinding : CallableBinding) | undefined;
}

function formRefBindingRefusal(word: string): [string, string] {
  return [
    `'formRefBinding="${word}"' is outside the bindings Operaton resolves for a form`,
    "note: Operaton resolves 'deployment', 'latest' and 'version', and refuses to deploy any other",
  ];
}

interface CallMappings {
  businessKey?: string;
  inMappings?: CallVariableMapping[];
  outMappings?: CallVariableMapping[];
}

function warnMappingAttrIgnored(
  warnings: ImportWarning[],
  ownerId: string,
  tag: string,
  attr: string,
  winner: string,
  why: string,
): void {
  warnings.push({
    elementId: ownerId,
    category: 'extensionAttribute',
    message:
      `'${attr}' on an '${tag}' of '${ownerId}' was not imported\n` +
      `note: it has no effect alongside ${winner}, since ${why}`,
  });
}

/**
 * `parseInputParameter` reads only a non-empty `businessKey` off that
 * `operaton:in`; the last wins.
 */
function readCallMappings(
  values: readonly ModdleElement[],
  id: string,
  refusal: Refusal,
  warnings: ImportWarning[],
): CallMappings {
  let businessKey: string | undefined;
  const inMappings: CallVariableMapping[] = [];
  const outMappings: CallVariableMapping[] = [];

  for (const value of values) {
    if (value.$type === 'operaton:In') {
      const candidateBusinessKey = readString(value, 'businessKey');
      if (candidateBusinessKey !== undefined) {
        if (businessKey !== undefined) {
          warnings.push({
            elementId: id,
            category: 'extensionAttribute',
            message:
              `'operaton:in businessKey="${businessKey}"' on '${id}' was not imported\n` +
              'note: it has no effect alongside a later one, since Operaton ' +
              'reads each in turn and the last stands',
          });
        }
        const ignored = [
          ...['source', 'sourceExpression', 'target', 'variables'].filter(
            (attr) => readString(value, attr) !== undefined,
          ),
          ...(value.get('local') === true ? ['local'] : []),
        ];
        for (const attr of ignored) {
          warnMappingAttrIgnored(
            warnings,
            id,
            'operaton:in',
            attr,
            "'businessKey'",
            'Operaton reads the business key alone off that element',
          );
        }
        businessKey = candidateBusinessKey;
        continue;
      }
      inMappings.push(
        readCallVariableMapping(value, id, 'operaton:in', refusal, warnings),
      );
    } else if (value.$type === 'operaton:Out') {
      outMappings.push(
        readCallVariableMapping(value, id, 'operaton:out', refusal, warnings),
      );
    }
  }

  return {
    ...defined({ businessKey }),
    ...(inMappings.length > 0 ? { inMappings } : {}),
    ...(outMappings.length > 0 ? { outMappings } : {}),
  };
}

/**
 * `variables="all"` returns before any source is read, and a non-empty `source`
 * beats `sourceExpression`.
 */
function readCallVariableMapping(
  value: ModdleElement,
  ownerId: string,
  tag: 'operaton:in' | 'operaton:out',
  refusal: Refusal,
  warnings: ImportWarning[],
): CallVariableMapping {
  const source = readString(value, 'source');
  const sourceExpression = readString(value, 'sourceExpression');
  const variables = readString(value, 'variables');
  const target = readString(value, 'target');
  const local = value.get('local') === true ? { local: true as const } : {};
  const ignored = (attr: string, winner: string, why: string): void =>
    warnMappingAttrIgnored(warnings, ownerId, tag, attr, winner, why);

  if (variables !== undefined) {
    if (variables !== 'all') {
      throw refusal(
        `an '${tag}' carries a variables value other than all ('variables="${variables}"')`,
      );
    }
    for (const attr of ['source', 'sourceExpression', 'target']) {
      if (readString(value, attr) === undefined) continue;
      ignored(
        attr,
        `'variables="all"'`,
        'Operaton passes every variable and reads nothing else',
      );
    }
    return { kind: 'all', ...local };
  }

  if (value.get('source') === '') {
    throw refusal(
      `an '${tag}' carries an empty source ('source=""')`,
      'note: Operaton refuses to deploy it ("Empty ' +
        "attribute 'source' when passing variables\")",
    );
  }

  if (source !== undefined) {
    if (sourceExpression !== undefined) {
      ignored('sourceExpression', "'source'", "Operaton reads 'source' first");
    }
    if (target === undefined) {
      throw refusal(`an '${tag}' carries 'source' without a 'target'`);
    }
    refuseUnspellableMappingName(ownerId, tag, 'source', source);
    refuseUnspellableMappingName(ownerId, tag, 'target', target);
    return { kind: 'variable', source, target, ...local };
  }

  if (sourceExpression !== undefined) {
    if (target === undefined) {
      throw refusal(
        `an '${tag}' carries 'sourceExpression' without a 'target'`,
      );
    }
    refuseUnspellableMappingName(ownerId, tag, 'target', target);
    return { kind: 'expression', sourceExpression, target, ...local };
  }

  throw refusal(`an '${tag}' carries none of the recognized shapes`);
}

function refuseUnspellableMappingName(
  ownerId: string,
  tag: 'operaton:in' | 'operaton:out',
  attr: 'source' | 'target',
  name: string,
): void {
  if (isSpellableName(name)) return;
  throw new UnsupportedVariableNameError(ownerId, `its '${tag}' ${attr}`, name);
}

function collectLaneDrops(
  processEl: ModdleElement,
  processId: string,
  warnings: ImportWarning[],
): void {
  for (const laneSet of processEl.get('laneSets') as ModdleElement[]) {
    warnLaneSetDrops(laneSet, processId, warnings);
  }
}

function warnLaneSetDrops(
  laneSet: ModdleElement,
  fallbackId: string,
  warnings: ImportWarning[],
): void {
  for (const lane of laneSet.get('lanes') as ModdleElement[]) {
    const laneId = lane.id ?? laneSet.id ?? fallbackId;
    const laneName = readString(lane, 'name');
    warnings.push({
      elementId: laneId,
      category: 'lane',
      message:
        `lane ${laneName ? `'${laneName}' ` : ''}(${laneId}) was not imported\n` +
        'note: every step is placed in a single flat process',
    });
    const childLaneSet = getEl(lane, 'childLaneSet');
    if (childLaneSet !== undefined) {
      warnLaneSetDrops(childLaneSet, fallbackId, warnings);
    }
  }
}

/** A warning sweep counts as a reader. */
const READ_BPMN_CHILDREN: ReadonlySet<string> = new Set([
  'completionCondition',
  'condition',
  'conditionExpression',
  'diagrams',
  'documentation',
  'eventDefinitions',
  'extensionElements',
  'flowElements',
  'inputDataItem',
  'laneSets',
  'loopCardinality',
  'loopCharacteristics',
  'loopDataInputRef',
  'messageFlows',
  'participants',
  'rootElements',
  'script',
  ...Object.values(TIMER_KIND_TO_CHILD),
]);

/** A foreign-namespace attribute is editor bookkeeping and stays silent. */
function collectUnmappedBpmnDrops(
  el: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
): void {
  for (const key of Object.keys(el.$attrs)) {
    if (key.includes(':') || key === 'xmlns') continue;
    warnings.push({
      elementId: ownerId,
      category: 'unmappedConstruct',
      message:
        `attribute '${key}' on '${ownerId}' was not imported\n` +
        'note: BPMN does not declare it, and BPMNscript imports the executable ' +
        'flow and the engine settings on its steps, and nothing declared or ' +
        'drawn beside it',
    });
  }

  for (const prop of el.$descriptor?.properties ?? []) {
    if (prop.isAttr === true || prop.isBody === true) continue;
    if (prop.name === 'eventDefinitionRef') {
      for (const ref of el.get(prop.name) as ModdleElement[]) {
        warnings.push({
          elementId: ownerId,
          category: 'unmappedConstruct',
          message:
            `'eventDefinitionRef' '${ref.id}' on '${ownerId}' was not imported\n` +
            'note: Operaton reads only the event definitions nested in ' +
            'the event, so the rebuilt document runs the same',
        });
      }
      continue;
    }
    if (prop.isReference === true) continue;
    if (READ_BPMN_CHILDREN.has(prop.name)) continue;
    // `readAssignment` reads a user task's roles; no other activity's are read.
    if (prop.name === 'resources' && el.$type === 'bpmn:UserTask') continue;
    // `readVariableDeclarations` carries them.
    if (prop.name === 'properties' && el.$type === 'bpmn:UserTask') continue;
    const value = el.get(prop.name);
    // A single element is spelled as its property, a list item as its own type.
    const items = Array.isArray(value) ? value : [value];
    const tag = Array.isArray(value) ? undefined : prop.ns?.name;
    for (const item of items) {
      const child = item as ModdleElement | undefined;
      if (typeof child?.$type !== 'string') continue;
      if (PAIRING_ASSOCIATIONS.has(child)) continue;
      warnings.push({
        elementId: ownerId,
        category: 'unmappedConstruct',
        message:
          `${describeUnmapped(child, tag)} on '${ownerId}' was not imported\n` +
          IMPORTED_FLOW_NOTE,
      });
    }
  }
}

const HANDLED_ROOT_KINDS: ReadonlySet<string> = new Set([
  'bpmn:Process',
  'bpmn:Collaboration',
  'bpmn:Error',
  'bpmn:Escalation',
  'bpmn:Message',
  'bpmn:Signal',
]);

/** Returns the ids of the roots reported whole. */
function collectRootDrops(
  rootElements: ModdleElement[],
  processId: string,
  warnings: ImportWarning[],
): ReadonlySet<string> {
  const reportedRootIds = new Set<string>();
  for (const root of rootElements) {
    if (HANDLED_ROOT_KINDS.has(root.$type)) {
      if (root.$type !== 'bpmn:Process') {
        const rootId = root.id ?? processId;
        collectExtensionDrops(root, rootId, warnings);
        warnDocumentationDrop(
          root,
          rootId,
          `a '${xmlTagOf(root.$type)}' root`,
          warnings,
        );
      }
      continue;
    }
    warnings.push({
      elementId: root.id ?? processId,
      category: 'unmappedConstruct',
      message:
        `root ${describeUnmapped(root)} was not imported\n` +
        IMPORTED_FLOW_NOTE,
    });
    if (root.id !== undefined) reportedRootIds.add(root.id);
  }
  return reportedRootIds;
}

function describeUnmapped(el: ModdleElement, tag?: string): string {
  const identity = el.id ?? readString(el, 'name');
  const name = tag ?? xmlTagOf(el.$type);
  return identity === undefined
    ? `element '${name}'`
    : `'${name}' element '${identity}'`;
}

export function dataConstructDropMessage(subject: string): string {
  return (
    `${subject} was not imported\n` +
    'note: Operaton keeps process variables in its own store and never ' +
    'dispatches on it, so the imported process runs the same'
  );
}

/** No flow ends at a data object, so nothing downstream needs it mapped. */
function warnDataConstructDrop(
  child: ModdleElement,
  hostId: string | undefined,
  warnings: ImportWarning[],
): void {
  warnings.push({
    elementId: child.id ?? hostId ?? '(unknown)',
    category: 'unmappedConstruct',
    message: dataConstructDropMessage(describeUnmapped(child)),
  });
}

function collectExtensionDrops(
  el: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
  qualifier?: string,
): void {
  warnUnreadPrefixedAttrs(el, ownerId, warnings, qualifier);
  warnUnreadExtensionElements(el, ownerId, warnings, qualifier);
  warnUnreadDeclaredAttrs(el, ownerId, warnings, qualifier);
}

/**
 * Other namespaces hold editor bookkeeping; reporting them would bury real
 * drops.
 */
function warnUnreadPrefixedAttrs(
  el: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
  qualifier?: string,
): void {
  for (const key of Object.keys(el.$attrs)) {
    const colon = key.indexOf(':');
    if (colon === -1) continue;
    const prefix = key.slice(0, colon);
    const localName = key.slice(colon + 1);
    if (prefix !== 'operaton') continue;
    if (
      isConsumedHere(CONSUMED_EXTENSION_ATTRS, el.$type, localName, qualifier)
    ) {
      continue;
    }
    if (localName === 'failedJobRetryTimeCycle') {
      warnings.push({
        elementId: ownerId,
        category: 'extensionAttribute',
        message:
          `setting '${key}' on '${ownerId}' was not imported\n` +
          "note: Operaton reads a retry cycle as an 'operaton:failedJobRetryTimeCycle' " +
          'element and never as an attribute, so the rebuilt document runs the same',
      });
      continue;
    }
    warnUnimportedSetting(
      warnings,
      ownerId,
      `setting '${key}'`,
      el.$type,
      localName,
      qualifier,
    );
  }
}

const FIELD_HAS_NO_HOME =
  'BPMNscript carries an injected field on the step, the listener or the ' +
  'thrown message whose ' +
  'class or delegate binding receives it, on the step whose built-in mail ' +
  'or shell behaviour does, and on no other position';

/**
 * An undeclared `operaton:` element leaves no value; the residual sweep reports
 * it.
 */
function warnUnreadExtensionElements(
  el: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
  qualifier?: string,
): void {
  for (const value of extensionValues(el)) {
    if (
      isConsumedHere(
        CONSUMED_EXTENSION_ELEMENTS,
        el.$type,
        value.$type,
        qualifier,
      )
    ) {
      const key = consumedKeyOf(value.$type, 'bpmn:ExtensionElements');
      warnUnreadChildAttrs(
        value,
        ownerId,
        describeChild(value, key),
        warnings,
        key,
        { path: `${el.$type}/${value.$type}`, qualifier },
      );
      continue;
    }
    if (value.$type === 'operaton:Field') {
      warnFieldDrop(
        value,
        ownerId,
        `'${ownerId}'`,
        FIELD_HAS_NO_HOME,
        warnings,
      );
      continue;
    }
    warnUnimportedSetting(
      warnings,
      ownerId,
      childSubject(value),
      el.$type,
      value.$type,
      qualifier,
    );
  }
}

/**
 * A declared attribute parses into a typed property, never `$attrs`, so the
 * prefixed sweep cannot see it.
 */
function warnUnreadDeclaredAttrs(
  el: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
  qualifier?: string,
): void {
  for (const prop of el.$descriptor?.properties ?? []) {
    if (prop.ns === undefined || prop.ns.prefix !== 'operaton') continue;
    if (prop.isAttr !== true) continue;
    if (
      isConsumedHere(
        CONSUMED_EXTENSION_ATTRS,
        el.$type,
        prop.ns.localName,
        qualifier,
      )
    ) {
      continue;
    }
    if (!isAuthored(el, prop.name)) continue;
    warnUnimportedSetting(
      warnings,
      ownerId,
      `setting '${prop.ns.name}'`,
      el.$type,
      prop.ns.localName,
      qualifier,
    );
  }
}

export function unimportedSettingMessage(
  subject: string,
  ownerId: string,
  tag: string,
  reads?: string,
): string {
  return (
    `${subject} on '${ownerId}' was not imported\n` +
    `note: BPMNscript reads no such setting on ${tag}, ` +
    (reads === undefined
      ? 'so the rebuilt document carries none'
      : `and Operaton ${reads}, so the rebuilt document runs without it`)
  );
}

/**
 * `readerPath` is the table key's type part when it differs from `ownerType`,
 * which only names the tag in the message.
 */
function warnUnimportedSetting(
  warnings: ImportWarning[],
  ownerId: string,
  subject: string,
  ownerType: string,
  name: string,
  qualifier?: string,
  readerPath: string = ownerType,
): void {
  const reads = ENGINE_READS_ELSEWHERE.get(
    `${qualifier === undefined ? '' : `${qualifier}:`}${readerPath}/${name}`,
  );
  warnings.push({
    elementId: ownerId,
    category: 'extensionAttribute',
    message: unimportedSettingMessage(
      subject,
      ownerId,
      describeTag(ownerType),
      reads,
    ),
    ...(reads === undefined ? {} : ENGINE_READS),
  });
}

function describeTag(type: string): string {
  return `${type.startsWith('operaton:') ? 'an' : 'a'} '${xmlTagOf(type)}'`;
}

/**
 * Declared and undeclared attributes live apart in moddle, so they are swept
 * apart.
 */
function warnUnreadChildAttrs(
  el: ModdleElement,
  ownerId: string,
  where: string,
  warnings: ImportWarning[],
  key: string,
  reader: { path: string; qualifier?: string },
): void {
  const consumed = CONSUMED_CHILD_ATTRS.get(key);
  if (consumed === undefined) return;

  const report = (name: string): void =>
    warnUnimportedSetting(
      warnings,
      ownerId,
      `'${name}' on ${where}`,
      el.$type,
      name,
      reader.qualifier,
      reader.path,
    );

  for (const prop of el.$descriptor?.properties ?? []) {
    if (prop.isAttr !== true) continue;
    const localName = prop.ns?.localName ?? prop.name;
    if (consumed.has(localName)) continue;
    if (!isAuthored(el, prop.name)) continue;
    report(localName);
  }
  for (const key of Object.keys(el.$attrs)) {
    if (key === 'xmlns' || key.startsWith('xmlns:')) continue;
    report(key);
  }
  for (const child of childElements(el)) {
    const childKey = consumedKeyOf(child.$type, key);
    warnUnreadChildAttrs(
      child,
      ownerId,
      `${describeChild(child, childKey)} in ${where}`,
      warnings,
      childKey,
      { ...reader, path: `${reader.path}/${child.$type}` },
    );
  }
}

function consumedKeyOf(type: string, parentKey: string): string {
  const qualified = `${parentKey}/${type}`;
  return CONSUMED_CHILD_ATTRS.has(qualified) ? qualified : type;
}

function describeChild(el: ModdleElement, key: string): string {
  const consumed = CONSUMED_CHILD_ATTRS.get(key);
  const identity = CHILD_IDENTITY_ATTRS.filter(
    (attr) => consumed?.has(attr) === true,
  )
    .map((attr) => readString(el, attr))
    .find((value) => value !== undefined);
  const tag = xmlTagOf(el.$type);
  return identity === undefined
    ? `an '${tag}'`
    : `an '${tag}' named '${identity}'`;
}

function xmlTagOf(type: string): string {
  const local = type.indexOf(':') + 1;
  return (
    type.slice(0, local) +
    type.charAt(local).toLowerCase() +
    type.slice(local + 1)
  );
}

/** A string-typed element property (an `operaton:field` body) holds none. */
function childElements(el: ModdleElement): ModdleElement[] {
  const children: ModdleElement[] = [];
  for (const prop of el.$descriptor?.properties ?? []) {
    if (prop.isAttr === true || prop.isBody === true) continue;
    if (prop.isReference === true) continue;
    const value = el.get(prop.name);
    for (const item of Array.isArray(value) ? value : [value]) {
      if (typeof (item as ModdleElement | undefined)?.$type === 'string') {
        children.push(item as ModdleElement);
      }
    }
  }
  return children;
}

function mapStartEvent(
  el: ModdleElement,
  warnings: ImportWarning[],
  hostKind: ContainerHostKind,
): StartEvent {
  const id = requireId(el);
  refuseIoMapping(el, id);
  const eventDefinition = readStartTrigger(el, id, warnings, hostKind);
  const named = readNamed(el, id, warnings);
  return {
    kind: 'startEvent',
    id,
    ...named,
    ...defined({ eventDefinition }),
    ...readStartAttributes(el, id, hostKind, warnings),
    ...readEngineAttributes(el, id, warnings),
  };
}

/**
 * Only the process's own start reads these, yet `bpmn:StartEvent` marks them
 * read, so a nested start reports by hand.
 */
function readStartAttributes(
  el: ModdleElement,
  id: string,
  hostKind: ContainerHostKind,
  warnings: ImportWarning[],
): Pick<
  StartEvent,
  'initiator' | 'formFields' | 'formProperties' | keyof FormReference
> {
  const initiator = readNamespacedText(el, 'initiator');
  if (hostKind === 'process') {
    const formReference = readStartFormReference(el, id, warnings);
    const formFields = readFormFields(el, id, warnings);
    const formProperties = isInitialStart(el)
      ? readFormProperties(el, id, warnings)
      : undefined;
    return {
      ...formReference,
      ...defined({ formFields, formProperties, initiator }),
    };
  }
  if (
    FORM_REFERENCE_ATTRS.some(
      (attr) => readNamespacedText(el, attr) !== undefined,
    )
  ) {
    warnStartFormReferenceDrop(id, warnings);
  }
  if (initiator !== undefined) {
    warnings.push({
      elementId: id,
      category: 'extensionAttribute',
      message:
        `setting 'operaton:initiator' on '${id}' was not imported\n` +
        "note: Operaton reads it on the process's own start alone, so the " +
        'rebuilt document runs the same',
    });
  }
  const [formData] = extensionsOf(el, 'operaton:FormData');
  if (formData !== undefined) {
    warnings.push({
      elementId: id,
      category: 'extensionAttribute',
      message:
        `'operaton:formData' block on '${id}' was not imported\n` +
        "note: Operaton reads a form on the process's own start alone, so " +
        'the rebuilt document runs the same',
    });
    if (readText(formData, 'businessKey') !== undefined) {
      warnUnimportedSetting(
        warnings,
        id,
        "'businessKey' on an 'operaton:formData'",
        'operaton:FormData',
        'businessKey',
      );
    }
  }
  return {};
}

/**
 * Carried on every start of the process, and refused only where the engine
 * refuses it: on the initial start, whose form alone it parses.
 */
function readStartFormReference(
  el: ModdleElement,
  id: string,
  warnings: ImportWarning[],
): FormReference {
  const formKey = readNamespacedText(el, 'formKey');
  if (isInitialStart(el)) {
    return defined({
      formKey,
      formRef: readFormRef(el, id, START_FORM_OWNER, warnings),
    });
  }
  const formRef = readIgnoredFormRef(el, id, warnings);
  if (formRef === null) {
    warnStartFormReferenceDrop(id, warnings);
    return {};
  }
  return defined({ formKey, formRef });
}

/**
 * Operaton ignores a form reference on a start other than the initial one, so
 * it is read as written, whatever the engine would refuse on the initial
 * start. `null` is a shape the script cannot write (a version tag or unknown
 * binding, a version binding without a version, a version the validator
 * refuses).
 */
function readIgnoredFormRef(
  el: ModdleElement,
  id: string,
  warnings: ImportWarning[],
): FormRef | undefined | null {
  const key = readNamespacedText(el, 'formRef');
  if (key === undefined) {
    warnDanglingModifiers(
      el,
      id,
      FORM_REF_MODIFIER_ATTRS,
      'operaton:formRef',
      warnings,
    );
    return undefined;
  }
  const word = readNamespacedText(el, 'formRefBinding');
  const version = readNamespacedText(el, 'formRefVersion');
  if (version !== undefined && !isVersionText(version)) return null;
  switch (word) {
    case undefined:
      if (version === undefined) return { key };
      // The script spells a bare version as a version binding.
      warnings.push({
        elementId: id,
        category: 'rewritten',
        message:
          `'operaton:formRefVersion' on '${id}' is written back with 'operaton:formRefBinding="version"'\n` +
          "note: Operaton ignores a form reference on a start other than the process's default start",
      });
      return { key, binding: { kind: 'version', version } };
    case 'latest':
    case 'deployment':
      return { key, binding: { kind: word }, ...defined({ version }) };
    case 'version':
      return version === undefined
        ? null
        : { key, binding: { kind: 'version', version } };
    default:
      return null;
  }
}

function warnStartFormReferenceDrop(
  id: string,
  warnings: ImportWarning[],
): void {
  warnings.push({
    elementId: id,
    category: 'extensionAttribute',
    message:
      `form reference on start '${id}' was not imported\n` +
      "note: Operaton opens a start form only on the process's default start",
  });
}

const IGNORED_START_SUBJECTS: ReadonlyMap<
  string,
  { subject: string; remedy: string }
> = new Map([
  [
    'bpmn:EscalationEventDefinition',
    {
      subject: 'an escalation',
      remedy:
        "help: catch it with 'on escalation' inside the scope that raises it",
    },
  ],
  [
    'bpmn:CompensateEventDefinition',
    {
      subject: 'compensation',
      remedy: "help: undo a step with 'on <step>: compensation { ... }'",
    },
  ],
]);

/** `condition` is the one word the IR spells differently. */
function definitionTagsOf(
  triggers: readonly ((typeof ON_TRIGGERS)[number] | 'link')[],
): readonly string[] {
  return triggers.map(
    (trigger) =>
      EVENT_DEFINITION_TAG[trigger === 'condition' ? 'conditional' : trigger],
  );
}

const START_CARRIED_TAGS = definitionTagsOf(START_TRIGGERS);
const THROW_CARRIED_TAGS = definitionTagsOf(THROW_TRIGGERS);
const EMIT_CARRIED_TAGS = definitionTagsOf(EMIT_TRIGGERS);
const AWAIT_CARRIED_TAGS = definitionTagsOf(CATCH_TRIGGERS);

function readStartTrigger(
  el: ModdleElement,
  id: string,
  warnings: ImportWarning[],
  hostKind: ContainerHostKind,
): EventDefinition | undefined {
  const defs = eventDefinitionsOf(el);
  if (defs.length === 0) return undefined;
  if (hostKind !== 'process') {
    throw new UnsupportedEventFeatureError(
      id,
      'a subprocess cannot start on a trigger',
      'note: Operaton rejects one there when it parses the file, since a subprocess is entered from the surrounding process',
      "help: put the trigger on an 'on' handler inside the subprocess if it should " +
        'react to an event',
    );
  }
  refuseMultipleEventDefinitions(
    id,
    defs,
    'a start',
    `${formatWordList(START_TRIGGERS)} trigger is supported`,
  );

  const [defEl] = defs;
  // `parseProcessDefinitionStartEvent` reads no error trigger, so the engine
  // runs the start as a plain one.
  if (defEl.$type === 'bpmn:ErrorEventDefinition') {
    warnings.push({
      elementId: id,
      category: 'unmappedConstruct',
      message:
        `the error trigger on start '${id}' was not imported\n` +
        'note: Operaton ignores it and starts the process as if none were written',
    });
    return undefined;
  }
  const ignored = IGNORED_START_SUBJECTS.get(defEl.$type);
  if (ignored !== undefined) {
    throw new UnsupportedEventFeatureError(
      id,
      `a process cannot start on ${ignored.subject}`,
      'note: Operaton ignores the trigger and starts the process as if none were written, so importing it would write back a document the engine runs differently from what it says',
      ignored.remedy,
    );
  }
  if (!START_CARRIED_TAGS.includes(defEl.$type)) {
    throw new UnsupportedEventDefinitionError(id, 'start', defEl.$type);
  }

  const definition = readCatchEventDefinition(defEl, id, warnings, 'start');
  if (
    definition.kind === 'message' &&
    definition.messageName !== undefined &&
    EXPRESSION_ANYWHERE.test(definition.messageName)
  ) {
    throw new UnsupportedEventFeatureError(
      id,
      `the message name '${definition.messageName}' of a message start event is an expression`,
      'note: Operaton rejects an expression there, because a process that ' +
        'has not started yet has no variables to evaluate it against',
      'help: give the message a fixed name',
    );
  }
  return definition;
}

/** A terminate and a cancel print on the end statement itself. */
function endCarriedKind(
  tag: string,
): (typeof END_TRIGGERS)[number] | undefined {
  return END_TRIGGERS.find((kind) => EVENT_DEFINITION_TAG[kind] === tag);
}

function mapEndEvent(
  el: ModdleElement,
  warnings: ImportWarning[],
  hostKind: ContainerHostKind,
): EndEvent {
  const id = requireId(el);
  const io = readEndInputParameters(el, id, warnings);
  const defs = eventDefinitionsOf(el);

  if (defs.length === 0) {
    const named = readNamed(el, id, warnings);
    return {
      kind: 'endEvent',
      id,
      ...named,
      ...readThrowEventAttributes(el, id, undefined, warnings),
      ...io,
    };
  }
  refuseMultipleEventDefinitions(
    id,
    defs,
    'a throw',
    "'terminate', 'cancel', 'error', 'escalation', 'message', 'signal', or " +
      "'compensation' is supported",
  );

  const [defEl] = defs;
  const carried = endCarriedKind(defEl.$type);
  if (carried !== undefined) {
    if (carried === 'cancel' && hostKind !== 'transaction') {
      throw new UnsupportedEventFeatureError(
        id,
        'an end event carries a cancel definition outside a block that can be given up',
        "note: Operaton only accepts one directly inside a 'bpmn:transaction', " +
          'and refuses to deploy the file otherwise',
        "help: move the end inside a 'bpmn:transaction', or take the cancel " +
          'definition off it',
      );
    }
    sweepEventDefinition(defEl, id, warnings);
    const named = readNamed(el, id, warnings);
    return {
      kind: 'endEvent',
      id,
      ...named,
      eventDefinition: { kind: carried },
      ...readThrowEventAttributes(el, id, undefined, warnings),
      ...io,
    };
  }
  if (!THROW_CARRIED_TAGS.includes(defEl.$type)) {
    throw new UnsupportedEventDefinitionError(id, 'end', defEl.$type);
  }

  // The tag check admits only the five thrown kinds, so the cast holds.
  const eventDefinition = readThrowEventDefinition(
    defEl,
    id,
    warnings,
  ) as EndEventDefinition;
  warnNamedDrop(el, id, 'a throw', warnings);

  const binding = readThrownMessageBinding(
    defEl,
    id,
    'messageEndEvent',
    warnings,
  );
  return {
    kind: 'endEvent',
    id,
    eventDefinition,
    ...defined({ binding }),
    ...readThrowEventAttributes(el, id, binding, warnings),
    ...io,
  };
}

/** `parseEndEvents` refuses an output mapping here. */
function readEndInputParameters(
  el: ModdleElement,
  id: string,
  warnings: ImportWarning[],
): Pick<EndEvent, 'inputParameters'> {
  const io = onlyIoMapping(el, id);
  if (io === undefined) return {};
  if ((io.get('outputParameters') as ModdleElement[]).length > 0) {
    throw new UnsupportedExtensionFormError(
      id,
      "an 'operaton:outputParameter' on a 'bpmn:endEvent'",
      'note: Operaton fails the deployment on it ' +
        '("operaton:outputParameter not allowed for element type ' +
        "'endEvent'\")",
    );
  }
  const inputParameters = readIoParameters(io, 'input', id, warnings);
  return inputParameters.length > 0 ? { inputParameters } : {};
}

/**
 * A definition-less throw runs as a bare `leave`, like a task, so it imports as
 * a step.
 */
function mapIntermediateThrowEvent(
  el: ModdleElement,
  warnings: ImportWarning[],
): IntermediateThrowEvent | Task {
  const id = requireId(el);
  const defs = eventDefinitionsOf(el);

  if (defs.length === 0) {
    const named = readNamed(el, id, warnings);
    warnings.push({
      elementId: id,
      category: 'rewritten',
      message:
        `intermediate throw event '${id}' carries no event definition and imports as a plain step\n` +
        "note: Operaton runs both alike, but history reports the activity type 'task' instead of 'intermediateNoneThrowEvent'",
    });
    return {
      kind: 'task',
      id,
      ...named,
      ...readThrowEventAttributes(el, id, undefined, warnings),
      ...readIoMapping(el, id, warnings),
    };
  }
  refuseMultipleEventDefinitions(
    id,
    defs,
    'an emit',
    `${formatWordList(EMIT_TRIGGERS)} is supported`,
  );

  const [defEl] = defs;
  if (defEl.$type === 'bpmn:ErrorEventDefinition') {
    throw new UnsupportedEventFeatureError(
      id,
      'an emit cannot carry an error',
      'note: BPMN has no intermediate error throw',
      "help: write 'throw error' to end the path instead",
    );
  }
  if (!EMIT_CARRIED_TAGS.includes(defEl.$type)) {
    throw new UnsupportedEventDefinitionError(
      id,
      'intermediate throw',
      defEl.$type,
    );
  }

  // The checks above admit only emittable kinds, so the cast holds.
  const eventDefinition = readThrowEventDefinition(
    defEl,
    id,
    warnings,
  ) as EmitEventDefinition;
  if (eventDefinition.kind === 'link') {
    warnNamedDrop(el, id, 'an emit link', warnings, eventDefinition.linkName);
    warnLinkThrowEngineSettings(el, id, warnings);
    return { kind: 'intermediateThrowEvent', id, eventDefinition };
  }
  warnNamedDrop(el, id, 'an emit', warnings);

  const binding = readThrownMessageBinding(
    defEl,
    id,
    'intermediateMessageThrowEvent',
    warnings,
  );
  return {
    kind: 'intermediateThrowEvent',
    id,
    eventDefinition,
    ...defined({ binding }),
    ...readThrowEventAttributes(el, id, binding, warnings),
    ...readIoMapping(el, id, warnings),
  };
}

/**
 * Only an external-bound thrown message reaches the `operaton:properties`
 * reader.
 */
function readThrowEventAttributes(
  el: ModdleElement,
  id: string,
  binding: ServiceTaskBinding | undefined,
  warnings: ImportWarning[],
): EngineAttributes {
  extensionsOf(el, 'operaton:Properties').forEach(() =>
    warnThrownMessageExtraDrop(
      id,
      "'operaton:properties' block",
      binding?.kind === 'external' ? 'the event element' : undefined,
      warnings,
    ),
  );
  return readEngineAttributes(el, id, warnings);
}

function warnThrownMessageExtraDrop(
  id: string,
  what: string,
  readOff: 'the message definition' | 'the event element' | undefined,
  warnings: ImportWarning[],
): void {
  warnings.push({
    elementId: id,
    category: 'extensionAttribute',
    message:
      `${what} on '${id}' was not imported\n` +
      (readOff === undefined
        ? 'note: Operaton reads it on a thrown message bound with ' +
          `'operaton:type="external"' alone, so the event runs as written without it`
        : `note: Operaton reads it off ${readOff} of a thrown message bound ` +
          `with 'operaton:type="external"', and the throw in BPMNscript has no position for it, so the rebuilt document runs without it`),
    ...(readOff === undefined ? {} : ENGINE_READS),
  });
}

/**
 * A thrown message without an implementation records and continues. The
 * Connect plugin reads a connector off the message definition and replaces
 * whatever the attributes built, so the connector is the binding and the
 * attributes beside it are dropped, though their deploy refusals still apply.
 */
function readThrownMessageBinding(
  defEl: ModdleElement,
  id: string,
  elementName: 'intermediateMessageThrowEvent' | 'messageEndEvent',
  warnings: ImportWarning[],
): ServiceTaskBinding | undefined {
  if (defEl.$type !== 'bpmn:MessageEventDefinition') return undefined;

  const connectorEl = onlyExtensionElement(
    defEl,
    'operaton:Connector',
    id,
    ' when the Connect plugin reads them',
  );
  if (connectorEl !== undefined) {
    warnShadowedByConnector(defEl, id, undefined, warnings);
  }

  let binding = readCodeOrExternalBinding(defEl, id, warnings, 'thrownMessage');
  // `isServiceTaskLike` makes the definition a service task once any class
  // attribute is present, even a blank one `parseServiceTaskLike` then skips,
  // and the validator refuses to deploy one left without a binding.
  if (
    binding === undefined &&
    (readNamespacedAttr(defEl, 'type') !== undefined ||
      readNamespacedText(defEl, 'class') !== undefined)
  ) {
    const [construct, ...notes] = detectUnsupportedServiceTaskForm(
      defEl,
      'thrownMessage',
    );
    throw new UnsupportedServiceTaskFormError(
      id,
      construct,
      'Thrown message',
      ...notes,
      ...THROWN_MESSAGE_FORM_LINES,
    );
  }
  if (
    binding === undefined &&
    connectorEl === undefined &&
    readNamespacedAttr(defEl, 'topic') !== undefined
  ) {
    warnings.push({
      elementId: id,
      category: 'extensionAttribute',
      message:
        `setting 'topic' on '${id}' was not imported\n` +
        `note: it only takes effect alongside 'operaton:type="external"', and on its own names no external worker`,
    });
  }

  const refusal: Refusal = (construct, ...notes) =>
    new UnsupportedEventFeatureError(
      id,
      `its message definition binds ${construct}`,
      ...notes,
    );
  if (binding !== undefined) {
    refuseResultVariableBeside(binding, defEl, elementName, refusal);
    refuseTextDelegate(binding, id, `thrown message '${id}'`);
    refuseClassHoldingExpression(binding, id, `thrown message '${id}'`);
    const unrunnable = unrunnableCodeBinding(
      binding,
      `operaton:${binding.kind}`,
    );
    if (unrunnable !== undefined) throw refusal(...unrunnable);
  }
  const resultVariableAttr = writtenResultVariableAttr(defEl);
  if (resultVariableAttr !== undefined) {
    if (binding?.kind === 'expression') {
      throw refusal(
        "an expression with a result variable ('operaton:expression', " +
          `'operaton:${resultVariableAttr}="${readNamespacedAttr(defEl, resultVariableAttr)}"')`,
        "note: Operaton stores the expression's value under it, and a thrown " +
          'message in BPMNscript takes no result variable, so dropping it would change what runs',
      );
    }
    warnings.push({
      elementId: id,
      category: 'extensionAttribute',
      message:
        `setting '${resultVariableAttr}' on '${id}' was not imported\n` +
        'note: Operaton hands it to an expression binding ' +
        `alone, so ${
          binding === undefined
            ? 'a definition naming no implementation'
            : `an 'operaton:type="external"' binding`
        } never writes it`,
    });
  }

  if (connectorEl !== undefined) {
    binding = readConnectorBinding(connectorEl, id, refusal, warnings);
  }

  // `parseServiceTaskLike` injects the definition's fields into its class or
  // delegate.
  const where = `the message definition of '${id}'`;
  if (binding !== undefined && carriesFields(binding)) {
    binding = withInjectedFields(binding, defEl, id, where, warnings);
  } else {
    for (const field of fieldChildren(defEl)) {
      warnFieldDrop(
        field,
        id,
        where,
        `${FIELD_HAS_NO_HOME}, and Operaton injects a field into a class or ` +
          'a delegate binding and into no other',
        warnings,
      );
    }
  }

  const external = binding?.kind === 'external';
  const readOff = external ? 'the message definition' : undefined;
  const taskPriority = readNamespacedText(defEl, 'taskPriority');
  if (taskPriority !== undefined) {
    if (external) requireIntegerOrExpression(taskPriority, id, 'taskPriority');
    warnThrownMessageExtraDrop(id, "setting 'taskPriority'", readOff, warnings);
  }
  for (const mapping of extensionsOf(defEl, 'operaton:ErrorEventDefinition')) {
    warnThrownMessageExtraDrop(id, childSubject(mapping), readOff, warnings);
  }
  return binding;
}

const AWAITABLE_TRIGGERS = formatWordList(CATCH_TRIGGERS);

/**
 * The engine takes the sequence flows, not the `incoming` children, which
 * hand-written documents leave out.
 */
function isEventBasedGatewayBranch(el: ModdleElement): boolean {
  const siblings = (el.$parent?.get('flowElements') ?? []) as ModdleElement[];
  return siblings.some(
    (flow) =>
      flow.$type === 'bpmn:SequenceFlow' &&
      getEl(flow, 'targetRef') === el &&
      getEl(flow, 'sourceRef')?.$type === 'bpmn:EventBasedGateway',
  );
}

function mapIntermediateCatchEvent(
  el: ModdleElement,
  warnings: ImportWarning[],
): IntermediateCatchEvent {
  const id = requireId(el);
  const io = onlyIoMapping(el, id);

  if (el.get('parallelMultiple') === true) {
    throw new UnsupportedEventFeatureError(
      id,
      `an await with 'parallelMultiple="true"' waits for several triggers together`,
      `note: only a single ${AWAITABLE_TRIGGERS} trigger can be awaited`,
    );
  }

  const defs = eventDefinitionsOf(el);

  if (defs.length === 0) {
    throw new UnsupportedEventFeatureError(
      id,
      'an await has no event definition',
      'note: a "none" intermediate catch waits for nothing BPMNscript can represent',
    );
  }
  refuseMultipleEventDefinitions(
    id,
    defs,
    'an await',
    `${AWAITABLE_TRIGGERS} trigger can be awaited`,
  );

  const [defEl] = defs;
  if (!AWAIT_CARRIED_TAGS.includes(defEl.$type)) {
    throw new UnsupportedEventFeatureError(
      id,
      `an await cannot carry a '${defEl.$type}'`,
      `note: only ${AWAITABLE_TRIGGERS} triggers can be awaited inline`,
      "help: catch an error or an escalation with an event handler and raise it with 'throw' or 'emit', undo steps with an undo block, and write a cancel on the end that gives up an attempt block",
    );
  }

  // The tag check above admits only kinds the reader maps, so the cast holds.
  const eventDefinition = readCatchEventDefinition(
    defEl,
    id,
    warnings,
    'intermediate catch',
    !isEventBasedGatewayBranch(el),
  ) as IntermediateCatchEvent['eventDefinition'];
  if (eventDefinition.kind === 'link') {
    warnNamedDrop(el, id, 'an await link', warnings, eventDefinition.linkName);
    // A link catch is an activity, so the engine runs its mapping; an await
    // link has no member block to carry it.
    if (io !== undefined) {
      warnings.push({
        elementId: id,
        category: 'extensionAttribute',
        message:
          `mapping on link catch '${id}' was not imported\n` +
          'note: Operaton runs it, so the rebuilt process runs without it',
        ...ENGINE_READS,
      });
    }
  } else {
    warnNamedDrop(el, id, 'an await', warnings);
  }

  return {
    kind: 'intermediateCatchEvent',
    id,
    eventDefinition,
    ...readEngineAttributes(el, id, warnings),
    ...(eventDefinition.kind === 'link' ? {} : readIoMapping(el, id, warnings)),
  };
}

/** A standard loop warns in {@link readLoopCharacteristics} instead. */
function refuseLoopCharacteristics(el: ModdleElement, id: string): void {
  const loop = getEl(el, 'loopCharacteristics');
  if (loop !== undefined && loop.$type === MULTI_INSTANCE) {
    throw new UnsupportedLoopCharacteristicsError(
      id,
      loop.$type,
      'an event handler cannot be repeated',
      'note: an event handler is entered by its trigger',
    );
  }
}

export function loopDroppedMessage(tag: string, id: string): string {
  return (
    `'${tag}' on '${id}' was not imported\n` +
    'note: Operaton deploys the step and runs it once, and the imported step runs once too'
  );
}

/**
 * The engine reads only the multi-instance child, so a standard loop runs once.
 * A `completionCondition` without `${`/`#{` is a literal, its `language`
 * unread.
 */
function readLoopCharacteristics(
  el: ModdleElement,
  id: string,
  warnings: ImportWarning[],
): LoopCharacteristics | undefined {
  const loopEl = getEl(el, 'loopCharacteristics');
  if (loopEl === undefined) return undefined;
  if (loopEl.$type !== MULTI_INSTANCE) {
    warnings.push({
      elementId: id,
      category: 'unmappedConstruct',
      message: loopDroppedMessage(xmlTagOf(loopEl.$type), id),
    });
    return undefined;
  }
  refuseOutputParameters(el, id);

  const cardinality = readCardinality(loopEl, id, warnings);
  const collection = readCollection(loopEl, id, warnings);
  const elementVariable = readElementVariable(loopEl, id, warnings);
  if (cardinality === undefined && collection === undefined) {
    throw new UnsupportedLoopCharacteristicsError(
      id,
      MULTI_INSTANCE,
      'it sets neither a number of runs nor a collection to run over',
      'note: Operaton refuses to deploy that',
    );
  }
  if (elementVariable !== undefined && collection === undefined) {
    throw new UnsupportedLoopCharacteristicsError(
      id,
      MULTI_INSTANCE,
      `it names '${elementVariable}' for each run to see but no collection to take it from`,
      'note: Operaton refuses to deploy that',
    );
  }
  if (elementVariable === '') {
    warnings.push(
      emptyNameDrop(
        getEl(loopEl, 'inputDataItem') === undefined
          ? `'operaton:elementVariable=""' on '${id}'`
          : `'name=""' on the 'bpmn:inputDataItem' of '${id}'`,
        id,
        'element of each run',
      ),
    );
  }
  sweepRepetition(loopEl, id, warnings);

  const conditionEl = getEl(loopEl, 'completionCondition');
  const completionCondition =
    conditionEl === undefined
      ? undefined
      : (readText(conditionEl, 'body') ?? '');
  if (completionCondition !== undefined) {
    if (readsCompletionConditionEveryRun(loopEl, cardinality)) {
      refuseConditionText(
        'completion',
        completionCondition,
        id,
        `the repetition of '${id}'`,
      );
    } else {
      const refuse: Refusal = (detail, ...notes) =>
        new UnsupportedLoopCharacteristicsError(
          id,
          MULTI_INSTANCE,
          detail,
          ...notes,
        );
      if (completionCondition === '') {
        throw refuse(
          "its 'bpmn:completionCondition' is empty",
          'note: Operaton reads the empty text as a string, not a boolean, and fails whenever it evaluates it',
        );
      }
      carryUnreadConditionText(
        completionCondition,
        'completion',
        `'bpmn:completionCondition' on '${id}'`,
        id,
        refuse,
        warnings,
      );
    }
  }
  const rewritten =
    completionCondition === undefined
      ? undefined
      : openerRewriteWarning(completionCondition, id);
  if (rewritten !== undefined) warnings.push(rewritten);
  const conditionLanguage =
    conditionEl === undefined ? undefined : readString(conditionEl, 'language');
  if (conditionLanguage !== undefined) {
    warnings.push({
      elementId: id,
      category: 'unmappedConstruct',
      message:
        `'language="${conditionLanguage}"' on the 'bpmn:completionCondition' of '${id}' was not imported\n` +
        'note: Operaton evaluates the text alone as an expression and reads ' +
        'no language, so the imported step runs the same',
    });
  }
  const childDocumentation = (
    child: 'loopCardinality' | 'completionCondition',
    value: string | undefined,
  ): string | undefined => {
    const childEl = getEl(loopEl, child);
    return value === undefined || childEl === undefined
      ? undefined
      : readDocumentation(childEl, id, warnings);
  };
  const cardinalityDocumentation = childDocumentation(
    'loopCardinality',
    cardinality,
  );
  const completionConditionDocumentation = childDocumentation(
    'completionCondition',
    completionCondition,
  );
  const elementVariableDocumentation = readDataItemDocumentation(
    loopEl,
    id,
    warnings,
  );
  return {
    ...defined({
      cardinality,
      cardinalityDocumentation,
      collection,
      elementVariable: elementVariable || undefined,
      elementVariableDocumentation,
      completionCondition,
      completionConditionDocumentation,
    }),
    ...(loopEl.get('isSequential') === true ? { sequential: true } : {}),
    ...jobSettings({
      ...readRunSettings(loopEl, id, warnings),
      jobPriority: undefined,
    }),
  };
}

/**
 * A body holding a template and a character that no whole number has outside
 * it: the engine joins the parts into a string that `Integer.parseInt` refuses.
 * `${a}${b}` and `1${n}` may still give digits.
 */
function hasNoNumberAroundTemplate(text: string): boolean {
  return (
    EXPRESSION_ANYWHERE.test(text) &&
    /[^\p{Nd}+-]/u.test(text.replace(TEMPLATE_BODIES, ''))
  );
}

function readCardinality(
  loopEl: ModdleElement,
  id: string,
  warnings: ImportWarning[],
): string | undefined {
  const cardinalityEl = getEl(loopEl, 'loopCardinality');
  if (cardinalityEl === undefined) return undefined;
  const cardinality = readString(cardinalityEl, 'body');
  if (cardinality === undefined) {
    throw new UnsupportedLoopCharacteristicsError(
      id,
      MULTI_INSTANCE,
      "its 'bpmn:loopCardinality' is empty",
      'note: Operaton has no number of runs to read',
    );
  }
  // Unlike a flow condition this body is not trimmed, and text around a
  // template makes the engine read a string that it parses as a whole number.
  // Only text that no whole number holds fails every run: `${a}${b}` may still
  // give digits.
  if (hasNoNumberAroundTemplate(cardinality)) {
    throw new ElementFailsEveryRunError(
      id,
      'loop-cardinality-text-around-template',
      `the repetition of '${id}'`,
      `note: its number of runs '${oneLine(cardinality)}' has text around a template, so the engine reads it as a string that is not a whole number`,
    );
  }
  // The printer has no bare form for this literal; it would come back as an
  // expression.
  if (
    !BARE_CARDINALITY.test(cardinality) &&
    !EXPRESSION_ANYWHERE.test(cardinality)
  ) {
    throw new UnsupportedLoopCharacteristicsError(
      id,
      MULTI_INSTANCE,
      `its 'bpmn:loopCardinality' is '${oneLine(cardinality)}', which BPMNscript cannot write back unchanged`,
      'note: BPMNscript writes a count as a plain whole number or as an expression, and this body is neither',
    );
  }
  const rewritten = openerRewriteWarning(cardinality, id);
  if (rewritten !== undefined) warnings.push(rewritten);
  return cardinality;
}

/**
 * Operaton reads `loopDataInputRef` as a variable name; moddle drops a dangling
 * one, so its text comes from the parse warning. Of one shape the reference
 * wins, of two the expression.
 */
function readCollection(
  loopEl: ModdleElement,
  id: string,
  warnings: ImportWarning[],
): string | undefined {
  const setting = readNamespacedAttr(loopEl, 'collection');
  const referenced =
    getEl(loopEl, 'loopDataInputRef')?.id ??
    unresolvedRef(loopEl, 'loopDataInputRef');
  if (setting === undefined || referenced === undefined) {
    return referenced ?? setting;
  }
  const isExpression = (text: string): boolean => text.includes('{');
  const sameShape = isExpression(setting) === isExpression(referenced);
  const kept = sameShape || isExpression(referenced) ? referenced : setting;
  warnShadowedRepetitionField(warnings, id, {
    first: "'operaton:collection'",
    second: "'bpmn:loopDataInputRef'",
    names: 'the collection',
    rule: sameShape
      ? "Operaton writes both into the same field, and 'bpmn:loopDataInputRef' second"
      : "Operaton keeps an expression (a value containing '{') and a " +
        'variable name apart and reads the expression first',
    kept,
    dropped: kept === referenced ? setting : referenced,
  });
  return kept;
}

/** Kept only beside the name it documents, which is the element variable. */
function readDataItemDocumentation(
  loopEl: ModdleElement,
  id: string,
  warnings: ImportWarning[],
): string | undefined {
  const dataItem = getEl(loopEl, 'inputDataItem');
  if (dataItem === undefined) return undefined;
  if (readString(dataItem, 'name') === undefined) {
    warnDocumentationDrop(
      dataItem,
      id,
      "a 'bpmn:inputDataItem' without a name",
      warnings,
    );
    return undefined;
  }
  return readDocumentation(dataItem, id, warnings);
}

function readElementVariable(
  loopEl: ModdleElement,
  id: string,
  warnings: ImportWarning[],
): string | undefined {
  const setting = readNamespacedText(loopEl, 'elementVariable');
  const dataItem = getEl(loopEl, 'inputDataItem');
  const itemName =
    dataItem === undefined ? undefined : readText(dataItem, 'name');
  // One field in the engine (`setCollectionElementVariable`), written twice,
  // and a nameless data item writes null over the setting.
  if (setting !== undefined && dataItem !== undefined) {
    if (itemName === undefined) {
      warnings.push({
        elementId: id,
        category: 'extensionAttribute',
        message:
          `'operaton:elementVariable="${setting}"' on '${id}' was not imported\n` +
          "note: Operaton reads the nameless 'bpmn:inputDataItem' after it, so no run sees a variable",
      });
    } else {
      warnShadowedRepetitionField(warnings, id, {
        first: "'bpmn:inputDataItem'",
        second: "'operaton:elementVariable'",
        names: 'what each run sees',
        rule: "Operaton writes both into the same field, and 'bpmn:inputDataItem' second",
        kept: itemName,
        dropped: setting,
      });
    }
  }
  const elementVariable = dataItem === undefined ? setting : itemName;
  // An empty name is reported by the caller.
  if (
    elementVariable !== undefined &&
    elementVariable !== '' &&
    !isSpellableName(elementVariable)
  ) {
    throw new UnsupportedVariableNameError(
      id,
      'its element variable',
      elementVariable,
    );
  }
  return elementVariable;
}

function warnShadowedRepetitionField(
  warnings: ImportWarning[],
  id: string,
  shadow: {
    first: string;
    second: string;
    names: string;
    rule: string;
    kept: string;
    dropped: string;
  },
): void {
  warnings.push({
    elementId: id,
    category: 'extensionAttribute',
    message:
      `${shadow.first} and ${shadow.second} on '${id}' both name ${shadow.names}, and '${shadow.dropped}' was dropped\n` +
      `note: ${shadow.rule}, so '${shadow.kept}' was imported`,
  });
}

/** The engine refuses an output mapping on a repeating step. */
function refuseOutputParameters(el: ModdleElement, id: string): void {
  const [io] = extensionsOf(el, 'operaton:InputOutput');
  const outputs =
    (io?.get('outputParameters') as ModdleElement[] | undefined) ?? [];
  if (outputs.length > 0) {
    throw new UnsupportedLoopCharacteristicsError(
      id,
      MULTI_INSTANCE,
      "it maps an 'operaton:outputParameter'",
      'note: Operaton fails the deployment on it ("operaton:outputParameter not allowed for ' +
        'multi-instance constructs")',
    );
  }
}

const IGNORED_REPETITION_REFS = [
  'loopDataOutputRef',
  'oneBehaviorEventRef',
  'noneBehaviorEventRef',
] as const;

/**
 * References, `behavior` and `jobPriority` are reported by hand: the sweeps
 * skip them, and generic wording would blame this tool rather than the engine.
 */
function sweepRepetition(
  loopEl: ModdleElement,
  id: string,
  warnings: ImportWarning[],
): void {
  collectUnmappedBpmnDrops(loopEl, id, warnings);
  collectExtensionDrops(loopEl, id, warnings);
  warnDocumentationDrop(loopEl, id, 'a repetition', warnings);
  for (const name of IGNORED_REPETITION_REFS) {
    if (
      getEl(loopEl, name) !== undefined ||
      unresolvedRef(loopEl, name) !== undefined
    ) {
      warnRepetitionContentIgnored(warnings, id, `'bpmn:${name}'`);
    }
  }
  const behavior = readString(loopEl, 'behavior');
  if (behavior !== undefined && behavior !== 'All') {
    warnRepetitionContentIgnored(warnings, id, `'behavior="${behavior}"'`);
  }
  // `createActivityOnScope` reads a job priority off the step alone.
  if (readNamespacedAttr(loopEl, 'jobPriority') !== undefined) {
    warnRepetitionContentIgnored(warnings, id, "'operaton:jobPriority'");
  }
}

function warnRepetitionContentIgnored(
  warnings: ImportWarning[],
  id: string,
  construct: string,
): void {
  warnings.push({
    elementId: id,
    category: 'unmappedConstruct',
    message:
      `${construct} on the repetition of '${id}' was not imported\n` +
      'note: Operaton does not read it, so the imported process runs the same',
  });
}

function mapUserTask(el: ModdleElement, warnings: ImportWarning[]): UserTask {
  const id = requireId(el);
  const named = readNamed(el, id, warnings);
  const assignment = readAssignment(el, id, warnings);
  const formKey = readNamespacedText(el, 'formKey');
  const formRef = readFormRef(el, id, USER_TASK_FORM_OWNER, warnings);
  const formFields = readFormFields(el, id, warnings);
  const formProperties = readFormProperties(el, id, warnings);
  const taskListeners = readTaskListeners(
    el,
    id,
    warnings,
    assignment.assignee,
  );
  const dueDate = readTaskDate(el, id, 'dueDate');
  const followUpDate = readTaskDate(el, id, 'followUpDate');
  const priority = readTaskPriority(el, id);
  const variableDeclarations = readVariableDeclarations(el, id, warnings);

  return {
    kind: 'userTask',
    id,
    ...named,
    ...assignment,
    ...defined({
      formKey,
      formRef,
      formFields,
      formProperties,
      variableDeclarations,
      dueDate,
      followUpDate,
      priority,
      taskListeners,
    }),
    ...readEngineAttributes(el, id, warnings),
    ...readIoMapping(el, id, warnings),
  };
}

/**
 * `BpmnParse.parseProperty` names a property by `name`, else by `id`, and
 * `parsePropertyCustomExtensions` reads the type and the six copy settings.
 * It stores the type and never reads it, so a word outside the script types
 * is written back as `any`.
 */
function readVariableDeclarations(
  el: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
): VariableDeclaration[] | undefined {
  const properties = el.get('properties') as ModdleElement[];
  if (properties.length === 0) return undefined;

  return properties.map((property) => {
    const id = readText(property, 'id');
    const name = readText(property, 'name') ?? id;
    if (name === undefined) {
      throw new UnsupportedExtensionFormError(
        ownerId,
        "a 'bpmn:property' carries neither a 'name' nor an 'id'",
        'note: Operaton refuses to deploy it',
      );
    }
    if (!isSpellableName(name)) {
      throw new UnsupportedVariableNameError(
        ownerId,
        "its 'bpmn:property' name",
        name,
      );
    }

    const written = readNamespacedText(property, 'type');
    const known = VAR_TYPES.find((type) => type === written);
    if (written !== undefined && known === undefined) {
      warnings.push({
        elementId: ownerId,
        category: 'rewritten',
        message:
          `the type '${oneLine(written)}' of property '${name}' on '${ownerId}' is written back as 'any'\n` +
          'note: Operaton stores the type and never reads it',
      });
    }

    warnUnreadPropertyParts(property, ownerId, warnings);
    const settings = Object.fromEntries(
      VARIABLE_DECLARATION_ATTRIBUTE_KEYS.flatMap((key) => {
        const value = readNamespacedText(property, key);
        return value === undefined ? [] : [[key, value]];
      }),
    );
    if (declarationSourceWithoutDst((key) => key in settings) !== undefined) {
      throw new ElementFailsEveryRunError(
        ownerId,
        'task-property-without-dst',
        `property '${name}' on '${ownerId}'`,
        DECLARATION_WITHOUT_DST_NOTE,
      );
    }
    if (declarationLinkWithoutSrc((key) => key in settings)) {
      throw new ElementFailsEveryRunError(
        ownerId,
        'task-property-link-without-src',
        `property '${name}' on '${ownerId}'`,
        DECLARATION_LINK_WITHOUT_SRC_NOTE,
      );
    }
    return {
      name,
      type: known ?? (written === undefined ? 'string' : 'any'),
      ...defined({ id }),
      ...settings,
    };
  });
}

/** A property's `itemSubjectRef`, documentation, data state and foreign parts have no slot. */
function warnUnreadPropertyParts(
  property: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
): void {
  const at = property.id ?? ownerId;
  if (property.get('itemSubjectRef') !== undefined) {
    warnings.push({
      elementId: at,
      category: 'unmappedConstruct',
      message:
        `attribute 'itemSubjectRef' on '${at}' was not imported\n` +
        'note: Operaton never reads it, so the rebuilt document runs the same',
    });
  }
  warnDocumentationDrop(property, at, 'a property', warnings);
  collectUnmappedBpmnDrops(property, at, warnings);
  collectExtensionDrops(property, at, warnings);
}

/**
 * The engine parses a constant priority when it creates the task, so text
 * other than a whole number, the empty text included, fails every run.
 */
function readTaskPriority(el: ModdleElement, id: string): string | undefined {
  const value = readNamespacedText(el, 'priority');
  if (value === undefined || isJavaInt(value) || EXPRESSION_OPEN.test(value)) {
    return value;
  }
  if (!EXPRESSION_ANYWHERE.test(value)) {
    throw new ElementFailsEveryRunError(
      id,
      'task-priority-not-a-number',
      `user task '${id}'`,
      `note: 'operaton:priority="${oneLine(value)}"' is not a whole number or an expression, so the engine cannot read it when it creates the task`,
    );
  }
  if (hasNoNumberAroundTemplate(value)) {
    throw new ElementFailsEveryRunError(
      id,
      'task-priority-not-a-number',
      `user task '${id}'`,
      `note: 'operaton:priority="${oneLine(value)}"' has text around a template, so the engine reads it as a string that is not a whole number`,
    );
  }
  throw new UnsupportedExtensionFormError(
    id,
    `'operaton:priority="${oneLine(value)}"' is not a whole number or an expression`,
    'note: the engine may read it as a whole number, but the script writes a priority only as a whole number or as an expression that opens with a template',
  );
}

/** The engine resolves the date when it creates the task, so a misfit fails every run. */
function readTaskDate(
  el: ModdleElement,
  id: string,
  attr: 'dueDate' | 'followUpDate',
): string | undefined {
  // `BpmnParse` turns an empty attribute into an expression as well.
  const value = readText(el, `operaton:${attr}`);
  if (value === undefined || DUE_DATE_TEXT.test(value)) {
    return value;
  }
  throw new ElementFailsEveryRunError(
    id,
    'task-date-unreadable',
    `user task '${id}'`,
    `note: 'operaton:${attr}="${oneLine(value)}"' is not a period, an ISO date-time, or an expression, so the engine cannot read it when it creates the task`,
  );
}

/**
 * The roles Operaton reads (`parseHumanPerformerResourceAssignment`,
 * `parsePotentialOwnerResourceAssignment`).
 */
const READ_ROLES: ReadonlySet<string> = new Set([
  'bpmn:HumanPerformer',
  'bpmn:PotentialOwner',
]);

const USER_PREFIX = 'user(';
const GROUP_PREFIX = 'group(';

/**
 * `BpmnParse.parseCommaSeparatedList`: only a comma outside a `${...}` splits,
 * so `${groupOf(a, b)}` stays one entry.
 */
function splitAsEngine(text: string): string[] {
  const entries: string[] = [];
  let current = '';
  let insideExpression = false;
  for (const char of text) {
    if (char === '{' || char === '$') {
      insideExpression = true;
    } else if (char === '}') {
      insideExpression = false;
    } else if (char === ',' && !insideExpression) {
      entries.push(current.trim());
      current = '';
      continue;
    }
    current += char;
  }
  if (current.length > 0) entries.push(current.trim());
  return entries;
}

/** `BpmnParse.getAssignmentId`. */
function assignmentId(entry: string, prefix: string): string {
  return entry.slice(prefix.length, -1).trim();
}

/**
 * As `parsePotentialOwnerResourceAssignment` sorts them: `user(...)` to the
 * users, `group(...)` and a bare entry to the groups.
 */
function splitCandidates(text: string): { users: string[]; groups: string[] } {
  const users: string[] = [];
  const groups: string[] = [];
  for (const entry of splitAsEngine(text)) {
    if (entry.startsWith(USER_PREFIX)) {
      users.push(assignmentId(entry, USER_PREFIX));
    } else if (entry.startsWith(GROUP_PREFIX)) {
      groups.push(assignmentId(entry, GROUP_PREFIX));
    } else {
      groups.push(entry);
    }
  }
  return { users, groups };
}

function mergeCandidates(
  fromRoles: string[],
  fromAttr: string | undefined,
): string | undefined {
  const all = fromAttr === undefined ? fromRoles : [...fromRoles, fromAttr];
  return all.length === 0 ? undefined : all.join(',');
}

/**
 * moddle gives `<bpmn:expression xsi:type="bpmn:tFormalExpression">` the same
 * `$type`, but the engine reads the tag.
 */
function formalExpressionTextOf(role: ModdleElement): string | undefined {
  const rae = getEl(role, 'resourceAssignmentExpression');
  const expression = rae === undefined ? undefined : getEl(rae, 'expression');
  return expression?.$type === 'bpmn:FormalExpression' &&
    expression.$attrs['xsi:type'] === undefined
    ? readString(expression, 'body')
    : undefined;
}

/**
 * Roles match on exact `$type`: bpmn-moddle derives `PotentialOwner` from
 * `HumanPerformer`.
 */
function readAssignment(
  el: ModdleElement,
  id: string,
  warnings: ImportWarning[],
): Pick<UserTask, 'assignee' | 'candidateUsers' | 'candidateGroups'> {
  const roles = el.get('resources') as ModdleElement[];
  const attrAssignee = readText(el, 'operaton:assignee');
  const performers = roles.filter((r) => r.$type === 'bpmn:HumanPerformer');
  if (performers.length > 1) {
    throw new UnsupportedAssignmentError(
      id,
      `it carries ${performers.length} 'bpmn:humanPerformer' elements`,
      'note: Operaton refuses to deploy more than one',
    );
  }

  let assignee = attrAssignee;
  const users: string[] = [];
  const groups: string[] = [];
  for (const role of roles) {
    const tag = describeUnmapped(role);
    const drop = (reason: string): void => {
      warnings.push({
        elementId: id,
        category: 'unmappedConstruct',
        message: `${tag} on '${id}' was not imported\nnote: ${reason}`,
      });
    };
    if (!READ_ROLES.has(role.$type)) {
      drop(
        "Operaton reads a 'bpmn:humanPerformer' and a 'bpmn:potentialOwner' by " +
          'tag and no other resource role',
      );
      continue;
    }
    const text = formalExpressionTextOf(role);
    if (text === undefined) {
      drop(
        'it carries no formal expression, and Operaton reads nothing else ' +
          'off it',
      );
      continue;
    }

    const became: [key: string, value: string][] = [];
    if (role.$type === 'bpmn:HumanPerformer') {
      if (attrAssignee !== undefined) {
        throw new UnsupportedAssignmentError(
          id,
          `its ${tag} names an assignee ('${text}') beside ` +
            `'operaton:assignee="${attrAssignee}"'`,
          'note: Operaton refuses to deploy it as a duplicate assignee ' +
            'declaration',
        );
      }
      assignee = text;
      became.push(['assignee', text]);
    } else {
      const { users: roleUsers, groups: roleGroups } = splitCandidates(text);
      users.push(...roleUsers);
      groups.push(...roleGroups);
      if (roleUsers.length > 0)
        became.push(['candidateUsers', roleUsers.join(',')]);
      if (roleGroups.length > 0)
        became.push(['candidateGroups', roleGroups.join(',')]);
    }
    warnings.push({
      elementId: id,
      category: 'rewritten',
      message:
        `${tag} on '${id}' imports as ` +
        `${became.map(([key, value]) => `'${key}: "${value}"'`).join(' and ')}\n` +
        'note: Operaton reads its formal expression that way, and BPMNscript ' +
        'writes it back as ' +
        `${became.map(([key]) => `'operaton:${key}'`).join(' and ')}, which ` +
        'the engine reads the same',
    });

    const unread = [
      ...(getEl(role, 'resourceRef') !== undefined ||
      unresolvedRef(role, 'resourceRef') !== undefined
        ? ['resourceRef']
        : []),
      ...((role.get('resourceParameterBindings') as ModdleElement[]).length > 0
        ? ['resourceParameterBindings']
        : []),
    ];
    if (unread.length > 0) {
      warnings.push({
        elementId: id,
        category: 'unmappedConstruct',
        message:
          `${unread.map((name) => `'${name}'`).join(' and ')} on the ${tag} on '${id}' was not imported\n` +
          "note: Operaton reads the role's formal expression alone",
      });
    }
  }

  const candidateUsers = mergeCandidates(
    users,
    readNamespacedAttr(el, 'candidateUsers'),
  );
  const candidateGroups = mergeCandidates(
    groups,
    readNamespacedAttr(el, 'candidateGroups'),
  );
  return {
    ...defined({ assignee, candidateUsers, candidateGroups }),
  };
}

interface FormOwner {
  /** The owner in a sentence about the form it renders. */
  short: string;
  /** The element Operaton refuses to deploy. */
  element: string;
}

const USER_TASK_FORM_OWNER: FormOwner = { short: 'task', element: 'user task' };
const START_FORM_OWNER: FormOwner = { short: 'start', element: 'start event' };

/**
 * `parseFormDefinition` refuses a key beside a reference, and a reference with
 * no resolvable binding.
 */
function readFormRef(
  el: ModdleElement,
  id: string,
  owner: FormOwner,
  warnings: ImportWarning[],
): FormReference['formRef'] {
  const key = readNamespacedText(el, 'formRef');
  if (key === undefined) {
    warnDanglingModifiers(
      el,
      id,
      FORM_REF_MODIFIER_ATTRS,
      'operaton:formRef',
      warnings,
    );
    return undefined;
  }

  const refusal: Refusal = (detail, ...notes) =>
    new UnsupportedFormReferenceError(id, detail, ...notes);
  if (readNamespacedText(el, 'formKey') !== undefined) {
    throw refusal(
      "it names an 'operaton:formKey' beside the 'operaton:formRef'",
      `note: a ${owner.short} renders one form, so Operaton refuses to deploy a ` +
        `${owner.element} with both a form key and a form reference`,
    );
  }

  const binding = readVersionBinding(el, id, 'formRef', refusal, warnings);
  if (binding === undefined) {
    throw refusal(
      "its 'operaton:formRef' carries no 'operaton:formRefBinding'",
      `note: Operaton refuses to deploy a ${owner.element} whose form reference has no binding, ` +
        'since it cannot resolve which deployed form to render',
    );
  }
  // A task form's version is evaluated, the start form's parsed as written.
  if (
    owner === START_FORM_OWNER &&
    binding.kind === 'version' &&
    !isVersionNumber(binding.version)
  ) {
    throw refusal(
      `'formRefVersion="${binding.version}"' on the default start is an expression`,
      "note: the engine reads a start form's version as written, without evaluating it, so looking the form up fails",
    );
  }
  return { key, binding };
}

function mapTask(el: ModdleElement, warnings: ImportWarning[]): Task {
  const id = requireId(el);
  const named = readNamed(el, id, warnings);
  return {
    kind: 'task',
    id,
    ...named,
    ...readEngineAttributes(el, id, warnings),
    ...readIoMapping(el, id, warnings),
  };
}

export function manualTaskMessage(id: string): string {
  return (
    `manual task '${id}' imports as a plain step\n` +
    'note: token flow, waiting, listeners, async and job configuration are ' +
    "all unchanged, while history and Cockpit report its activity type as 'task' rather than 'manualTask'"
  );
}

/**
 * A manual task runs as a plain task; only the history activity type differs.
 */
function mapManualTask(el: ModdleElement, warnings: ImportWarning[]): Task {
  const task = mapTask(el, warnings);
  warnings.push({
    elementId: task.id,
    category: 'rewritten',
    message: manualTaskMessage(task.id),
  });
  return task;
}

function mapReceiveTask(
  el: ModdleElement,
  warnings: ImportWarning[],
): ReceiveTask {
  const id = requireId(el);
  const named = readNamed(el, id, warnings);
  // A missing messageRef is a legitimate wait state, a dangling one is refused
  // like on a catch event.
  const messageName =
    getEl(el, 'messageRef') === undefined &&
    unresolvedRef(el, 'messageRef') === undefined
      ? undefined
      : resolveNamedRootRef(el, 'messageRef', id, 'message');
  return {
    kind: 'receiveTask',
    id,
    ...named,
    ...defined({ messageName }),
    ...readEngineAttributes(el, id, warnings),
    ...readIoMapping(el, id, warnings),
  };
}

const TYPE_WRITES_NO_RESULT =
  "Operaton hands it to an expression binding alone, so an 'operaton:type' " +
  'binding never writes it';

/** The bindings beside which the engine ignores a result variable. */
const UNWRITTEN_RESULT_VARIABLE: Partial<
  Record<ServiceTaskBinding['kind'], string>
> = {
  external: TYPE_WRITES_NO_RESULT,
  builtin: TYPE_WRITES_NO_RESULT,
  connector: 'the connector writes no result variable',
};

function mapServiceTask(
  el: ModdleElement,
  warnings: ImportWarning[],
  element?: ServiceTask['element'],
): ServiceTask {
  const id = requireId(el);
  const named = readNamed(el, id, warnings);
  const binding = readServiceTaskBinding(el, id, element, warnings);
  const resultVariable = readResultVariable(el, id, warnings);
  const unwritten = UNWRITTEN_RESULT_VARIABLE[binding.kind];
  if (resultVariable !== undefined && unwritten !== undefined) {
    warnings.push({
      elementId: id,
      category: 'carriedAsWritten',
      message:
        `result variable '${resultVariable}' on '${id}' is never written\n` +
        `note: ${unwritten}, and it was imported as written, so the printed script draws a warning at the step`,
    });
  }
  return {
    kind: 'serviceTask',
    id,
    ...named,
    binding,
    ...defined({ resultVariable, element }),
    ...readEngineAttributes(el, id, warnings),
    ...readIoMapping(el, id, warnings),
  };
}

/**
 * `BpmnParse.parseResultVariable` reads `resultVariable` and falls back to
 * `resultVariableName`.
 */
function readResultVariable(
  el: ModdleElement,
  id: string,
  warnings: ImportWarning[],
): string | undefined {
  const current = readNamespacedText(el, 'resultVariable');
  const older = readNamespacedText(el, 'resultVariableName');
  if (older === undefined) return current;
  if (current !== undefined) {
    warnings.push(
      buildShadowedImplementationWarning(
        id,
        'resultVariableName',
        "'operaton:resultVariable'",
      ),
    );
    return current;
  }
  warnings.push({
    elementId: id,
    category: 'rewritten',
    message:
      `'operaton:resultVariableName="${older}"' on '${id}' imports as ` +
      `'resultVariable: "${older}"'\n` +
      "note: Operaton reads the two spellings as one, and BPMNscript writes it back as 'operaton:resultVariable', which the engine reads the same",
  });
  return older;
}

const SERVICE_TASK_LIKE_SUBJECT = {
  service: 'Service task',
  send: 'Send task',
  businessRule: 'Business rule task',
} as const;

const DEPLOY_REFUSED = 'note: Operaton refuses to deploy it';

/**
 * The Connect plugin reads a connector on every service, send and business
 * rule task and replaces whatever behaviour the step's attributes built, so
 * the connector is the binding and an attribute binding beside it is dropped.
 */
function readServiceTaskBinding(
  el: ModdleElement,
  id: string,
  element: ServiceTask['element'],
  warnings: ImportWarning[],
): ServiceTaskBinding {
  const subject = SERVICE_TASK_LIKE_SUBJECT[element ?? 'service'];
  const refusal: Refusal = (construct, ...notes) =>
    new UnsupportedServiceTaskFormError(id, construct, subject, ...notes);

  const connectorEl = onlyExtensionElement(
    el,
    'operaton:Connector',
    id,
    ' when the Connect plugin reads them',
  );
  if (connectorEl !== undefined) {
    refuseShadowedBinding(el, id, element, refusal);
    warnShadowedByConnector(el, id, element, warnings);
    const connector = readConnectorBinding(connectorEl, id, refusal, warnings);
    return withExternalExtras(
      withInjectedFields(connector, el, id, `'${id}'`, warnings),
      el,
      id,
      warnings,
    );
  }

  // The decision reference is the engine's discriminator, read before any code
  // fallback.
  const binding =
    (element === 'businessRule'
      ? readDecisionBinding(el, id, refusal, warnings)
      : undefined) ?? readCodeOrExternalBinding(el, id, warnings, 'task');
  if (binding === undefined) {
    throw refusal(
      ...detectUnsupportedServiceTaskForm(el, 'task'),
      ...SERVICE_TASK_FORM_LINES,
    );
  }
  refuseResultVariableBeside(
    binding,
    el,
    `${element ?? 'service'}Task`,
    refusal,
  );
  refuseTextDelegate(binding, id, `${subject.toLowerCase()} '${id}'`);
  refuseClassHoldingExpression(binding, id, `${subject.toLowerCase()} '${id}'`);
  const unrunnable = unrunnableCodeBinding(binding, `operaton:${binding.kind}`);
  if (unrunnable !== undefined) throw refusal(...unrunnable);

  const bound = withInjectedFields(binding, el, id, `'${id}'`, warnings);
  if (bound.kind === 'builtin') {
    refuseBuiltinShapes(bound, id, refusal, warnings);
  }
  return withExternalExtras(bound, el, id, warnings);
}

/**
 * The engine parses the step's attributes before the Connect plugin replaces
 * what they built, so the deploy refusals of that parse still apply. A
 * business rule task with a decision reference never parses the code
 * attributes. Warnings of the dropped binding are discarded with it.
 */
function refuseShadowedBinding(
  el: ModdleElement,
  id: string,
  element: ServiceTask['element'],
  refusal: Refusal,
): void {
  if (
    element === 'businessRule' &&
    readNamespacedAttr(el, 'decisionRef') !== undefined
  ) {
    refuseShadowedDecision(el, refusal);
    return;
  }
  const discarded: ImportWarning[] = [];
  const binding = readCodeOrExternalBinding(el, id, discarded, 'task');
  if (binding === undefined) {
    if (readNamespacedAttr(el, 'type') === undefined) return;
    throw refusal(
      ...detectUnsupportedServiceTaskForm(el, 'task'),
      ...SERVICE_TASK_FORM_LINES,
    );
  }
  refuseResultVariableBeside(
    binding,
    el,
    `${element ?? 'service'}Task`,
    refusal,
  );
  const bound = withInjectedFields(binding, el, id, `'${id}'`, discarded);
  if (bound.kind === 'builtin') {
    refuseBuiltinShapes(bound, id, refusal, discarded);
  }
  withExternalExtras(bound, el, id, discarded);
}

/** The attribute each pinning binding needs beside it. */
const DECISION_PIN_ATTRS: ReadonlyMap<string, string> = new Map([
  ['version', 'decisionRefVersion'],
  ['versionTag', 'decisionRefVersionTag'],
]);

/**
 * Only what the decision parse refuses to deploy; a tenant or version tag
 * the dropped decision would have pinned changes nothing.
 */
function refuseShadowedDecision(el: ModdleElement, refusal: Refusal): void {
  const mapping = readNamespacedAttr(el, 'mapDecisionResult');
  if (
    mapping !== undefined &&
    !DECISION_RESULT_MAPPINGS.some((known) => known === mapping)
  ) {
    throw refusal(`'operaton:mapDecisionResult="${mapping}"'`, DEPLOY_REFUSED);
  }
  const pin = readNamespacedAttr(el, 'decisionRefBinding');
  const pinned = pin === undefined ? undefined : DECISION_PIN_ATTRS.get(pin);
  if (pinned !== undefined && readNamespacedAttr(el, pinned) === undefined) {
    throw refusal(
      `'decisionRefBinding="${pin}"' is set without a '${pinned}'`,
      DEPLOY_REFUSED,
    );
  }
}

function warnShadowedByConnector(
  el: ModdleElement,
  id: string,
  element: ServiceTask['element'],
  warnings: ImportWarning[],
): void {
  const attrs = [
    ...IMPLEMENTATION_ATTRS,
    ...(element === 'businessRule'
      ? ['decisionRef', ...DECISION_MODIFIER_ATTRS]
      : []),
  ];
  for (const attr of attrs) {
    if (readNamespacedAttr(el, attr) === undefined) continue;
    warnings.push(
      attr === 'decisionRef' && decisionAloneScopesStep(el)
        ? {
            elementId: id,
            category: 'extensionAttribute',
            message:
              `setting 'decisionRef' on '${id}' was not imported\n` +
              "note: 'operaton:connector' runs in its place, though Operaton still runs " +
              'the step as its own scope and the rebuilt step runs without one',
            ...ENGINE_READS,
          }
        : buildShadowedImplementationWarning(id, attr, "'operaton:connector'"),
    );
  }
}

/**
 * `parseActivityInputOutput` makes a step with its own mapping a scope too, and
 * so does a boundary event other than compensation, except on a repeated step,
 * whose repetition takes both instead.
 */
function decisionAloneScopesStep(el: ModdleElement): boolean {
  if (getEl(el, 'loopCharacteristics')?.$type === MULTI_INSTANCE) return true;
  const siblings = (el.$parent?.get('flowElements') ?? []) as ModdleElement[];
  const scopedByBoundary = siblings.some(
    (sibling) =>
      sibling.$type === 'bpmn:BoundaryEvent' &&
      !isCompensationBoundary(sibling) &&
      getEl(sibling, 'attachedToRef') === el,
  );
  return (
    !scopedByBoundary && extensionsOf(el, 'operaton:InputOutput').length === 0
  );
}

/**
 * The plugin trims the id and refuses an empty one. Request names are keys of
 * the connector's request and set no variable; response names do.
 */
function readConnectorBinding(
  connectorEl: ModdleElement,
  id: string,
  refusal: Refusal,
  warnings: ImportWarning[],
): ServiceTaskBinding {
  const connectorId = (readText(connectorEl, 'connectorId') ?? '').trim();
  if (connectorId === '') {
    throw refusal(
      "an 'operaton:connector' without a 'connectorId'",
      DEPLOY_REFUSED,
    );
  }
  const io = connectorEl.get('inputOutput') as ModdleElement | undefined;
  return {
    kind: 'connector',
    connectorId,
    ...(io === undefined
      ? {}
      : ioMapped(
          readIoParameters(io, 'input', id, warnings, 'keys'),
          readIoParameters(io, 'output', id, warnings),
        )),
  };
}

function refuseResultVariableBeside(
  binding: ServiceTaskBinding,
  el: ModdleElement,
  elementName: string,
  refusal: Refusal,
): void {
  if (binding.kind !== 'class' && binding.kind !== 'delegateExpression') return;
  const written = writtenResultVariableAttr(el);
  if (written === undefined) return;
  throw refusal(
    `${binding.kind === 'class' ? 'a Java class' : 'a delegate expression'} with a result variable ` +
      `('operaton:${binding.kind}', 'operaton:${written}')`,
    `note: Operaton refuses to deploy it with "'resultVariableName' not supported for ` +
      `${elementName} elements using '${binding.kind}'"`,
  );
}

function writtenResultVariableAttr(
  el: ModdleElement,
): 'resultVariable' | 'resultVariableName' | undefined {
  return (['resultVariable', 'resultVariableName'] as const).find(
    (attr) => readNamespacedText(el, attr) !== undefined,
  );
}

/**
 * In the engine's order; the flag check is case-insensitive like the engine's.
 */
function refuseBuiltinShapes(
  binding: Extract<ServiceTaskBinding, { kind: 'builtin' }>,
  id: string,
  refusal: Refusal,
  warnings: ImportWarning[],
): void {
  const { type } = binding;
  const fields = binding.fields ?? [];
  const named = `'operaton:type="${type}"'`;
  if (type === 'shell') {
    const evaluated = fields.find(
      (field) =>
        field.literal !== true && EXPRESSION_ANYWHERE.test(field.value),
    );
    if (evaluated !== undefined) {
      throw refusal(
        `${named} with the field '${evaluated.name}' written as an 'operaton:expression'`,
        'note: Operaton fails to deploy it, since it reads every shell field ' +
          'as a fixed value, and an expression is not one',
      );
    }
    const flag = fields.find(
      (field) =>
        SHELL_FLAG_FIELDS.includes(field.name) &&
        !SHELL_FLAG_LITERALS.includes(field.value.toLowerCase()),
    );
    if (flag !== undefined) {
      throw refusal(
        `${named} with the field '${flag.name}' set to '${flag.value}'`,
        'note: Operaton refuses to deploy it with "undefined value for shell ' +
          `${flag.name} parameter :${flag.value}"`,
      );
    }
    for (const field of fields) {
      if (
        !SHELL_FLAG_FIELDS.includes(field.name) ||
        SHELL_FLAG_LITERALS.includes(field.value)
      ) {
        continue;
      }
      warnings.push({
        elementId: id,
        category: 'carriedAsWritten',
        message:
          `shell field '${field.name}' on '${id}' is '${field.value}', which the engine reads as false\n` +
          "note: Operaton compares it with 'true' case-sensitively, and the printed " +
          'script draws a warning at the field',
      });
    }
  }

  const names = fields.map((field) => field.name);
  for (const group of BUILTIN_REQUIRED_FIELDS[type]) {
    if (group.names.some((name) => names.includes(name))) continue;
    throw refusal(
      `${named} without a ${formatWordList(group.names)} field`,
      `note: Operaton refuses to deploy it with "${group.error}"`,
    );
  }

  const unknown = names.find(
    (name) => !BUILTIN_FIELD_NAMES[type].includes(name),
  );
  if (unknown !== undefined) {
    throw refusal(
      `${named} with a field '${unknown}', which the ${type} behaviour does not declare`,
      'note: Operaton refuses to deploy it with "Field definition uses ' +
        `unexisting field '${unknown}'"`,
    );
  }
}

function withExternalExtras(
  binding: ServiceTaskBinding,
  el: ModdleElement,
  id: string,
  warnings: ImportWarning[],
): ServiceTaskBinding {
  const taskPriority = readNamespacedText(el, 'taskPriority');
  const definitions = extensionsOf(el, 'operaton:ErrorEventDefinition');

  if (binding.kind !== 'external') {
    const present = [
      ...(taskPriority === undefined ? [] : ["setting 'taskPriority'"]),
      ...extensionsOf(el, 'operaton:Properties').map(
        () => "'operaton:properties' block",
      ),
      ...definitions.map(
        (defEl) =>
          "'operaton:errorEventDefinition'" +
          (defEl.id === undefined ? '' : ` '${defEl.id}'`),
      ),
    ];
    const reader =
      binding.kind === 'connector' &&
      readNamespacedAttr(el, 'type') === 'external'
        ? 'the connector runs in place of the external task that reads it'
        : `Operaton reads it only on a step with 'operaton:type="external"'`;
    for (const what of present) {
      warnings.push({
        elementId: id,
        category: 'extensionAttribute',
        message:
          `${what} on '${id}' was not imported\n` +
          `note: ${reader}, so the step runs as written without it`,
      });
    }
    return binding;
  }

  const propertiesEl = onlyExtensionElement(el, 'operaton:Properties', id);
  const properties =
    propertiesEl === undefined
      ? []
      : readPropertyEntries(
          propertiesEl,
          'name',
          `'${id}'`,
          reporter(warnings, id),
        );
  const errorMappings = definitions.flatMap(
    (defEl) => readErrorMapping(defEl, id, warnings) ?? [],
  );
  requireIntegerOrExpression(taskPriority, id, 'taskPriority');
  return {
    ...binding,
    ...defined({ taskPriority }),
    ...(properties.length === 0 ? {} : { properties }),
    ...(errorMappings.length === 0 ? {} : { errorMappings }),
  };
}

/**
 * No `errorRef` skips the definition; a ref without `expression` refuses.
 * An empty `expression` deploys and never matches, so it is carried.
 */
function readErrorMapping(
  defEl: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
): ErrorMapping | undefined {
  warnThrowSideBindingAttrs(defEl, ownerId, warnings);
  warnDocumentationDrop(defEl, ownerId, 'an error mapping', warnings);
  const ref = getEl(defEl, 'errorRef');
  const errorCode = ref
    ? readString(ref, 'errorCode')
    : readDanglingErrorCode(defEl, ownerId, warnings);
  if (ref === undefined && errorCode === undefined) {
    warnings.push({
      elementId: ownerId,
      category: 'unmappedConstruct',
      message:
        `'operaton:errorEventDefinition' on '${ownerId}' was not imported\n` +
        "note: it carries no 'errorRef', and Operaton skips one without it, so the rebuilt document runs the same",
    });
    return undefined;
  }
  const condition = readText(defEl, 'expression');
  if (condition === undefined) {
    throw new UnsupportedErrorMappingError(
      ownerId,
      "the 'operaton:errorEventDefinition' carries no expression",
      'note: Operaton fails the deployment on an ' +
        "'operaton:errorEventDefinition' that carries no expression",
    );
  }
  const refused = textCondition(condition, 'errorMapping');
  if (refused !== undefined) {
    throw new UnsupportedErrorMappingError(ownerId, ...refused);
  }
  const rewritten = openerRewriteWarning(condition, ownerId);
  if (rewritten !== undefined) warnings.push(rewritten);
  if (errorCode === undefined) {
    throw new UnsupportedErrorMappingError(
      ownerId,
      `its 'errorRef' names the error root '${ref?.id}', which carries no code`,
      "note: BPMNscript needs its 'errorRef' to name an error root that carries a code",
    );
  }
  return { errorCode, condition };
}

/** A throw has no place for the built-in forms' fields. */
type BindingHost = 'task' | 'thrownMessage';

/**
 * A class binding the engine deploys and fails on whenever it runs: it loads
 * the class by the name as written. Returns the refusal's detail and note.
 */
function unrunnableCodeBinding(
  binding: { kind: string; className?: string },
  attr: string,
): [string, string] | undefined {
  if (binding.kind !== 'class') return undefined;
  const name = binding.className ?? '';
  if (name === '') {
    return [
      `'${attr}=""', an empty class name`,
      'note: Operaton loads the class by name every time it runs and fails on an empty one',
    ];
  }
  if (!EXPRESSION_ANYWHERE.test(name)) return undefined;
  return [
    `'${attr}="${oneLine(name)}"', a class name holding an expression`,
    "note: Operaton loads the class by that literal name every time it runs and fails, since no class name contains '{'",
  ];
}

/**
 * Where the engine instantiates the class each time the element runs, a name
 * holding an expression fails every run: it is loaded as written, and no Java
 * class name contains a brace.
 */
function refuseClassHoldingExpression(
  binding: { kind: string; className?: string },
  elementId: string,
  subject: string,
): void {
  if (binding.kind !== 'class') return;
  const name = binding.className ?? '';
  if (!EXPRESSION_ANYWHERE.test(name)) return;
  throw new ElementFailsEveryRunError(
    elementId,
    'class-name-holding-expression',
    subject,
    `note: its class name '${oneLine(name)}' holds an expression, and the engine loads the class by that literal name, so it finds none`,
  );
}

/** A delegate expression that is not one template evaluates to text. */
function textDelegateOf(binding: {
  kind: string;
  expression?: string;
}): string | undefined {
  if (binding.kind !== 'delegateExpression') return undefined;
  const text = binding.expression ?? '';
  return singleTemplateBody(text) === undefined ? text : undefined;
}

/**
 * The engine refuses text as a delegate whenever the element runs.
 */
function refuseTextDelegate(
  binding: { kind: string; expression?: string },
  elementId: string,
  subject: string,
  what = 'delegate expression',
): void {
  const text = textDelegateOf(binding);
  if (text === undefined) return;
  throw new ElementFailsEveryRunError(
    elementId,
    'delegate-expression-not-one-template',
    subject,
    `note: its ${what} '${oneLine(text)}' is not one template, so the engine evaluates it to text, and text cannot run as a delegate`,
  );
}

/**
 * A `type` this position cannot carry returns `undefined`, not a code attribute
 * the engine never reaches.
 */
function readCodeOrExternalBinding(
  el: ModdleElement,
  id: string,
  warnings: ImportWarning[],
  host: BindingHost,
): ServiceTaskBinding | undefined {
  const resolve = (
    winner: string,
    consumed: readonly string[],
    binding: ServiceTaskBinding,
  ): ServiceTaskBinding => {
    warnShadowedImplementation(
      el,
      id,
      `'operaton:${winner}'`,
      consumed,
      warnings,
    );
    return binding;
  };

  const type = readNamespacedText(el, 'type');
  const topic = readNamespacedAttr(el, 'topic');
  if (type !== undefined) {
    const builtin = builtinTypeOf(type);
    if (builtin !== undefined && host === 'task') {
      return resolve(`type="${type}"`, ['type'], {
        kind: 'builtin',
        type: builtin,
      });
    }
    if (!isExternalType(type) || topic === undefined) return undefined;
    return resolve(`type="${type}"`, ['type', 'topic'], {
      kind: 'external',
      topic,
    });
  }

  // parseServiceTaskLike binds a class only when its trimmed text is non-empty,
  // so an empty attribute is present here but absent for the engine.
  const className = readNamespacedText(el, 'class');
  const blankClass = className !== undefined && className.trim() === '';
  if (className !== undefined && !blankClass) {
    return resolve('class', ['class'], { kind: 'class', className });
  }
  if (blankClass) {
    warnings.push({
      elementId: id,
      category: 'extensionAttribute',
      message:
        `setting 'operaton:class' on '${id}' was not imported\n` +
        'note: it is blank, and Operaton binds a class only when it holds a name',
    });
  }

  const delegate = readNamespacedText(el, 'delegateExpression');
  if (delegate !== undefined) {
    return resolve('delegateExpression', ['delegateExpression', 'class'], {
      kind: 'delegateExpression',
      expression: delegate,
    });
  }

  const expression = readNamespacedAttr(el, 'expression');
  if (expression !== undefined) {
    return resolve('expression', ['expression', 'class'], {
      kind: 'expression',
      expression,
    });
  }

  return undefined;
}

function readDecisionBinding(
  el: ModdleElement,
  id: string,
  refusal: Refusal,
  warnings: ImportWarning[],
): Extract<ServiceTaskBinding, { kind: 'decision' }> | undefined {
  const decisionRef = readNamespacedText(el, 'decisionRef');
  if (decisionRef === undefined) {
    warnDanglingModifiers(
      el,
      id,
      DECISION_MODIFIER_ATTRS,
      'operaton:decisionRef',
      warnings,
    );
    return undefined;
  }
  if (decisionRef === '') {
    throw refusal(
      `'operaton:decisionRef=""', an empty decision key`,
      'note: Operaton looks the decision up by that key whenever the step runs and fails',
    );
  }
  warnShadowedImplementation(el, id, "an 'operaton:decisionRef'", [], warnings);

  const mapping = readNamespacedText(el, 'mapDecisionResult');
  const mapDecisionResult = DECISION_RESULT_MAPPINGS.find((m) => m === mapping);
  if (mapping !== undefined && mapDecisionResult === undefined) {
    throw refusal(
      `'operaton:mapDecisionResult="${mapping}"'`,
      `note: Operaton refuses to deploy it ("No decision result mapper found for name '${mapping}'")`,
    );
  }

  const binding = readVersionBinding(el, id, 'decisionRef', refusal, warnings);
  const tenantId = readTenantId(el, id, 'decisionRefTenantId', warnings);
  return {
    kind: 'decision',
    decisionRef,
    ...defined({ binding, tenantId, mapDecisionResult }),
  };
}

function warnDanglingModifiers(
  el: ModdleElement,
  id: string,
  attrs: readonly string[],
  ref: string,
  warnings: ImportWarning[],
): void {
  for (const attr of attrs) {
    if (readNamespacedAttr(el, attr) === undefined) continue;
    warnings.push({
      elementId: id,
      category: 'extensionAttribute',
      message:
        `setting '${attr}' on '${id}' was not imported\n` +
        `note: it has no effect without an '${ref}'`,
    });
  }
}

function buildShadowedImplementationWarning(
  id: string,
  attr: string,
  winner: string,
  subject = `'${id}'`,
): ImportWarning {
  return {
    elementId: id,
    category: 'extensionAttribute',
    message:
      `setting '${attr}' on ${subject} was not imported\n` +
      `note: it has no effect alongside ${winner}`,
  };
}

/**
 * `parseServiceTaskLike` stops at the first implementation, and a named
 * decision runs none.
 */
function warnShadowedImplementation(
  el: ModdleElement,
  id: string,
  winner: string,
  consumed: readonly string[],
  warnings: ImportWarning[],
): void {
  for (const attr of IMPLEMENTATION_ATTRS) {
    if (consumed.includes(attr)) continue;
    if (readNamespacedAttr(el, attr) === undefined) continue;
    warnings.push(buildShadowedImplementationWarning(id, attr, winner));
  }
}

/** `parseServiceTaskLike` compares the type with `equalsIgnoreCase`. */
function isExternalType(type: string): boolean {
  return type.toLowerCase() === 'external';
}

function builtinTypeOf(type: string): BuiltinTaskType | undefined {
  const lower = type.toLowerCase();
  return TYPE_BINDING_VALUES.find((value) => value === lower);
}

const CODE_ATTRS = [
  'class',
  'delegateExpression',
  'expression',
] as const satisfies readonly (typeof IMPLEMENTATION_ATTRS)[number][];

/**
 * A code attribute beside `operaton:type` is named too, or the refusal would
 * read as if the document had none.
 */
function detectUnsupportedServiceTaskForm(
  el: ModdleElement,
  host: BindingHost,
): [construct: string, ...notes: string[]] {
  const type = readNamespacedText(el, 'type');
  if (type === undefined) return ['no execution discriminator'];

  const named = isExternalType(type)
    ? `'operaton:type="${type}"' without an 'operaton:topic'`
    : `'operaton:type="${type}"'`;
  const shadowed = CODE_ATTRS.filter(
    (attr) => readNamespacedAttr(el, attr) !== undefined,
  ).map((attr) => `'operaton:${attr}'`);
  return [
    named,
    ...(host === 'thrownMessage' && builtinTypeOf(type) !== undefined
      ? [
          'note: BPMNscript carries it on a service, send or business rule task alone',
        ]
      : []),
    ...(shadowed.length === 0
      ? []
      : [
          `note: Operaton resolves it ahead of the ${formatPlainWordList(shadowed, 'and')} alongside it`,
        ]),
  ];
}

function mapScriptTask(
  el: ModdleElement,
  warnings: ImportWarning[],
): ScriptTask {
  const id = requireId(el);
  const resource = readNamespacedAttr(el, 'resource');
  const named = readNamed(el, id, warnings);
  // The engine defaults an absent format but refuses an empty one.
  const rawFormat = el.get('scriptFormat') as string | undefined;
  if (rawFormat === '') {
    throw new UnsupportedExtensionFormError(
      id,
      `the script on '${id}' has an empty 'scriptFormat'`,
      'note: Operaton refuses to deploy it',
    );
  }
  const body = el.get('script');
  if (typeof body !== 'string' && resource === undefined) {
    throw new UnsupportedExtensionFormError(
      id,
      `the script on '${id}' has neither a script body nor a resource`,
      'note: Operaton refuses to deploy it with neither',
    );
  }
  if (rawFormat === undefined) {
    warnings.push({
      elementId: id,
      category: 'rewritten',
      message:
        `script on '${id}' has no 'scriptFormat' and imports as 'juel'\n` +
        "note: Operaton substitutes its default script language, which is 'juel'",
    });
  } else {
    checkScriptLanguage(
      rawFormat,
      id,
      `the script on '${id}'`,
      extensionRefusal(id),
      warnings,
    );
  }
  const format = rawFormat ?? 'juel';
  const source = readScriptSource(
    format,
    typeof body === 'string' ? body : '',
    resource,
    id,
    `the script on '${id}'`,
    warnings,
  );
  const resultVariable = readResultVariable(el, id, warnings);
  return {
    kind: 'scriptTask',
    id,
    ...named,
    format,
    ...source,
    ...defined({ resultVariable }),
    ...readEngineAttributes(el, id, warnings),
    ...readIoMapping(el, id, warnings),
  };
}

function mapGateway(
  el: ModdleElement,
  kind: 'exclusiveGateway' | 'inclusiveGateway' | 'parallelGateway',
  warnings: ImportWarning[],
): ExclusiveGateway | InclusiveGateway | ParallelGateway {
  const id = requireId(el);
  refuseIoMapping(el, id);
  const named = readNamed(el, id, warnings, readString(el, 'name'));
  const defaultFlowId =
    kind === 'parallelGateway' ? undefined : getEl(el, 'default')?.id;

  return {
    kind,
    id,
    ...named,
    ...defined({ defaultFlowId }),
    ...readEngineAttributes(el, id, warnings),
  };
}

function mapEventBasedGateway(
  el: ModdleElement,
  warnings: ImportWarning[],
): EventBasedGateway {
  const id = requireId(el);
  refuseIoMapping(el, id);
  if (readNamespacedFlag(el, 'asyncAfter') === true) {
    throw new UnsupportedEventFeatureError(
      id,
      `'${id}' is marked 'asyncAfter'`,
      'note: Operaton refuses to deploy it on a wait with several branches, and reads its other job settings as written',
      `help: drop the 'asyncAfter' setting from '${id}'`,
    );
  }
  warnIgnoredWaitAttrs(el, id, warnings);
  const named = readNamed(el, id, warnings, readString(el, 'name'));
  return {
    kind: 'eventBasedGateway',
    id,
    ...named,
    ...readEngineAttributes(el, id, warnings),
  };
}

/**
 * The engine reads neither. `gatewayDirection` is skipped: it restates the
 * flows and most exporters stamp it.
 */
function warnIgnoredWaitAttrs(
  el: ModdleElement,
  id: string,
  warnings: ImportWarning[],
): void {
  const report = (attr: string): void => {
    warnings.push({
      elementId: id,
      category: 'unmappedConstruct',
      message:
        `attribute '${attr}' on '${id}' was not imported\n` +
        'note: Operaton does not read it on a wait with several branches, so ' +
        'the imported process runs exactly as the original document does',
    });
  };

  if (el.get('instantiate') === true) report('instantiate');
  const gatewayType = readString(el, 'eventGatewayType');
  if (gatewayType !== undefined && gatewayType !== 'Exclusive') {
    report('eventGatewayType');
  }
}

/** `evaluated` is false where the engine never reads the flow's condition. */
function mapSequenceFlow(
  el: ModdleElement,
  warnings: ImportWarning[],
  evaluated: boolean,
): SequenceFlow {
  const id = requireId(el);
  warnDocumentationDrop(el, id, 'a sequence flow', warnings);

  const sourceRef = requireFlowEndpoint(el, 'sourceRef', id);
  const targetRef = requireFlowEndpoint(el, 'targetRef', id);

  const expressionEl = getEl(el, 'conditionExpression');
  const dropped =
    expressionEl === undefined ? DROPPED_CONDITIONS.get(el) : undefined;
  if (expressionEl !== undefined) refuseConditionType(expressionEl, id);
  if (dropped !== undefined && dropped.xsiType !== 'tFormalExpression') {
    throw conditionTypeRefusal(dropped.xsiType, id);
  }
  // The engine reads `language` and `resource` off the dropped element alike.
  const language =
    expressionEl !== undefined
      ? readText(expressionEl, 'language')
      : dropped?.language;
  const resource =
    expressionEl !== undefined
      ? readNamespacedAttr(expressionEl, 'resource')
      : dropped?.resource;
  const conditionExpression =
    language !== undefined
      ? readScriptCondition(
          language,
          expressionEl !== undefined
            ? (readText(expressionEl, 'body') ?? '')
            : dropped!.body,
          resource,
          id,
          (detail, ...notes) =>
            new UnsupportedConditionExpressionError(id, detail, ...notes),
          warnings,
        )
      : readUelFlowCondition(
          expressionEl,
          dropped,
          resource,
          id,
          warnings,
          evaluated,
        );

  // The exporter names a conditioned flow by the label of the text it writes
  // back, so a name equal to that label is regenerated and any other is lost.
  const name = readString(el, 'name');
  const derived =
    conditionExpression === undefined
      ? undefined
      : conditionLabel(
          typeof conditionExpression === 'string'
            ? writtenBackBody(conditionExpression)
            : conditionExpression,
        );
  if (name !== undefined && name !== derived) {
    warnings.push({
      elementId: id,
      category: 'label',
      message:
        `name '${oneLine(name)}' on the flow '${id}' was not imported\n` +
        'note: the script has no label for a flow, and the rebuilt document ' +
        (derived === undefined
          ? 'leaves it unnamed'
          : `names it by its condition ('${oneLine(derived)}')`),
    });
  }

  const conditionDocumentation =
    conditionExpression === undefined
      ? undefined
      : expressionEl !== undefined
        ? readDocumentation(expressionEl, id, warnings)
        : pickDocumentation(dropped!.documentation, id, warnings);

  return {
    id,
    sourceRef,
    targetRef,
    ...defined({
      conditionExpression,
      conditionDocumentation,
      takeListeners: readTakeListeners(el, id, warnings),
    }),
  };
}

/**
 * Where the engine evaluates the flow, a body that is not one template fails
 * every run and is refused. Elsewhere the engine never reads it: a body
 * without `${`/`#{` is imported wrapped, as the script can only spell it so,
 * and the rewrap is reported.
 */
function readUelFlowCondition(
  expressionEl: ModdleElement | undefined,
  dropped: DroppedCondition | undefined,
  resource: string | undefined,
  id: string,
  warnings: ImportWarning[],
  evaluated: boolean,
): string | undefined {
  warnLoneConditionResource(resource, id, warnings);
  if (evaluated && (expressionEl !== undefined || dropped !== undefined)) {
    const body =
      expressionEl !== undefined
        ? (readText(expressionEl, 'body') ?? '')
        : dropped!.body;
    refuseConditionText('flow', body, id, `flow '${id}'`);
  }
  const conditionExpression =
    expressionEl !== undefined
      ? readString(expressionEl, 'body')
      : dropped === undefined || dropped.body.trim().length === 0
        ? undefined
        : dropped.body;
  if (conditionExpression !== undefined) {
    const refused = textCondition(conditionExpression.trim(), 'uel');
    if (refused !== undefined) {
      throw new UnsupportedConditionExpressionError(id, ...refused);
    }
  }
  const written = expressionEl !== undefined || dropped !== undefined;
  if (written && conditionExpression === undefined) {
    warnings.push({
      elementId: id,
      category: 'behaviourChanged',
      message:
        `condition on '${id}' has an empty body and was dropped\n` +
        'note: Operaton reads it as a string and fails the flow on every run ' +
        '("condition expression returns non-Boolean"), and the flow was imported with no condition',
      ...ENGINE_READS,
    });
  } else if (conditionExpression !== undefined) {
    const bare = bareConditionWarning(
      conditionExpression,
      'uel',
      `condition on '${id}'`,
      id,
    );
    if (bare !== undefined) warnings.push(bare);
    const rewritten = openerRewriteWarning(conditionExpression, id);
    if (rewritten !== undefined) warnings.push(rewritten);
  }
  return conditionExpression;
}

/** What the engine does with a condition that is a string, per slot. */
const CONDITION_AS_TEXT = {
  uel: 'Operaton fails with "condition expression returns non-Boolean" whenever it runs',
  completion: 'Operaton fails whenever it evaluates it',
} as const;

type ConditionSlot = keyof typeof CONDITION_AS_TEXT | 'errorMapping';

type TextShape = 'without-opener' | 'text-around-template' | 'empty';

/** How the engine reads a body it evaluates to text; `undefined` for one template. */
function textShapeOf(text: string): TextShape | undefined {
  if (text === '') return 'empty';
  if (!EXPRESSION_ANYWHERE.test(text)) return 'without-opener';
  return singleTemplateBody(text) === undefined
    ? 'text-around-template'
    : undefined;
}

/**
 * Refuses a condition body that is not one template where the engine
 * evaluates it: it reads the body as text, and a condition must give true or
 * false. The engine trims a flow or event condition the way Java does (up to
 * U+0020) and reads a completion condition as written.
 */
function refuseConditionText(
  kind: 'flow' | 'conditional-event' | 'completion',
  body: string,
  elementId: string,
  subject: string,
): void {
  const shape = textShapeOf(kind === 'completion' ? body : javaTrim(body));
  if (shape === undefined) return;
  const what = kind === 'completion' ? 'completion condition' : 'condition';
  const cause = {
    'without-opener': `'${oneLine(body)}' has no '\${' or '#{' opener`,
    'text-around-template': `'${oneLine(body)}' has text around a template`,
    empty: 'is empty',
  }[shape];
  throw new ElementFailsEveryRunError(
    elementId,
    `${kind}-condition-${shape}`,
    subject,
    `note: its ${what} ${cause}, so the engine reads it as a string, and a condition must give true or false`,
  );
}

/**
 * Where the engine may never evaluate the condition, text there does not fail
 * every run: the script refuses a body it cannot write back as one template
 * and reports the rewrap of a bare one. `text` is the body as the engine reads
 * it.
 */
function carryUnreadConditionText(
  text: string,
  slot: Exclude<ConditionSlot, 'errorMapping'>,
  subject: string,
  elementId: string,
  refuse: Refusal,
  warnings: ImportWarning[],
): void {
  const refused = textCondition(text, slot);
  if (refused !== undefined) throw refuse(...refused);
  const bare = bareConditionWarning(text, slot, subject, elementId);
  if (bare !== undefined) warnings.push(bare);
}

/**
 * A sequential repetition asks its completion condition after every instance
 * but the last, so a count of one never reads it. A parallel one asks after
 * each instance. Only a constant count says how many instances run: a count
 * that is an expression or a collection may give none, and none leaves at once.
 * The count wins over a collection when both are written.
 */
function readsCompletionConditionEveryRun(
  loopEl: ModdleElement,
  cardinality: string | undefined,
): boolean {
  if (cardinality === undefined || !BARE_CARDINALITY.test(cardinality)) {
    return false;
  }
  return Number(cardinality) >= (loopEl.get('isSequential') === true ? 2 : 1);
}

/**
 * Refuses a condition body the engine evaluates to text, or the script cannot
 * write back as the same expression. `text` is the body as the engine reads
 * it. A body with an opener must be one template, so any text around it makes
 * a string. A body without one is wrapped into `${...}` on printing, which must
 * then be one template. An error mapping without an opener is a literal string
 * that prints as a quoted string, so it needs no wrapping. One that opens with
 * a template and holds no other inside it prints as written.
 * Returns the refusal's detail and notes.
 */
function textCondition(
  text: string,
  slot: ConditionSlot,
): [string, ...string[]] | undefined {
  const shown = oneLine(text);
  if (EXPRESSION_ANYWHERE.test(text)) {
    if (singleTemplateBody(text) !== undefined) return undefined;
    const keptAsWritten = slot === 'errorMapping';
    if (
      keptAsWritten &&
      text === text.trim() &&
      TEMPLATE_START.test(text) &&
      !nestsTemplate(text)
    ) {
      return undefined;
    }
    return [
      `its body '${shown}' has text around a template`,
      keptAsWritten
        ? 'note: the script writes a quoted body back as the same expression only when it opens with a template that holds no other, and the engine evaluates this one to a string, so the mapping never matches'
        : `note: the engine evaluates it to a string, and ${CONDITION_AS_TEXT[slot]}`,
    ];
  }
  if (slot === 'errorMapping') return undefined;
  if (singleTemplateBody('${' + text + '}') === undefined) {
    return [
      `its body '${shown}' cannot be wrapped as an expression`,
      `note: the engine reads a body without an opener as a literal string, so ${CONDITION_AS_TEXT[slot]}, and the script cannot wrap this one in '\${...}' as one template`,
    ];
  }
  return undefined;
}

/**
 * The script writes a body without an opener inside `${...}`, which the engine
 * evaluates, so the rebuild runs a condition the source only read as text.
 * `subject` opens the message, such as "condition on 'F1'". An error mapping
 * stays a literal and draws none.
 */
function bareConditionWarning(
  text: string,
  slot: Exclude<ConditionSlot, 'errorMapping'>,
  subject: string,
  elementId: string,
): ImportWarning | undefined {
  if (EXPRESSION_ANYWHERE.test(text)) return undefined;
  return {
    elementId,
    category: 'behaviourChanged',
    message:
      `${subject} is the bare text '${oneLine(text)}' and is rewritten as an expression\n` +
      `note: it has no '\${...}' or '#{...}' opener, so the engine reads it as a literal string, and ${CONDITION_AS_TEXT[slot]}, ` +
      "while the script writes it inside '${...}', which evaluates it",
  };
}

/**
 * A `#{...}` template that prints as DSL compiles to `${...}`, which the
 * engine reads the same way.
 */
function openerRewriteWarning(
  text: string,
  elementId: string,
): ImportWarning | undefined {
  if (!text.trim().startsWith('#{') || bareExpression(text) === undefined) {
    return undefined;
  }
  return {
    elementId,
    category: 'rewritten',
    message:
      `'#{' on '${elementId}' is written back as '\${'\n` +
      'note: Operaton evaluates both openers the same way',
  };
}

/** A second opener before the first template closes, outside any string literal. */
function nestsTemplate(text: string): boolean {
  return /[$#]\{[^}]*[$#]\{/.test(withoutStringLiterals(text));
}

function conditionTypeRefusal(
  xsiType: string,
  id: string,
): UnsupportedConditionExpressionError {
  return new UnsupportedConditionExpressionError(
    id,
    `it is typed 'xsi:type="${xsiType}"'`,
    'note: Operaton fails the deployment on it ' +
      '("Invalid type, only tFormalExpression is currently supported")',
  );
}

/** moddle resolves `xsi:type` as the engine does, so `bpmn:FormalExpression` means accepted. */
function refuseConditionType(expressionEl: ModdleElement, id: string): void {
  const xsiType = expressionEl.$attrs['xsi:type'];
  if (xsiType !== undefined && expressionEl.$type !== 'bpmn:FormalExpression') {
    throw conditionTypeRefusal(xsiType, id);
  }
}

/**
 * `BpmnParse.parseConditionExpression` hands a condition with a `language` to
 * `ScriptUtil.getScript` with its text trimmed, so the code is stored trimmed.
 */
function readScriptCondition(
  language: string,
  body: string,
  resource: string | undefined,
  ownerId: string,
  refuse: Refusal,
  warnings: ImportWarning[],
): ScriptValue {
  if (language === '') {
    throw refuse(
      "it declares an empty 'language'",
      'note: Operaton refuses to deploy it',
    );
  }
  checkScriptLanguage(language, ownerId, 'its script', refuse, warnings);
  const code = body.trim();
  // `ScriptCondition.evaluate` refuses the null an empty script returns.
  if (code === '' && resource === undefined) {
    throw refuse(
      'its script is empty',
      'note: Operaton fails the run whenever it evaluates it',
    );
  }
  return {
    kind: 'script',
    format: language,
    ...readScriptSource(
      language,
      code,
      resource,
      ownerId,
      'its script',
      warnings,
      refuse,
    ),
  };
}

function warnLoneConditionResource(
  resource: string | undefined,
  id: string,
  warnings: ImportWarning[],
): void {
  if (resource === undefined) return;
  warnings.push({
    elementId: id,
    category: 'extensionAttribute',
    message:
      `setting 'operaton:resource' on '${id}' was not imported\n` +
      "note: it only takes effect alongside a 'language' attribute, and on " +
      'its own the condition runs as the expression written in the body',
  });
}

function requireFlowEndpoint(
  el: ModdleElement,
  property: 'sourceRef' | 'targetRef',
  id: string,
): string {
  const endpoint = el.get(property) as ModdleElement | undefined;
  if (endpoint === undefined || endpoint.id === undefined) {
    throw new MalformedDocumentError(
      `sequence flow '${id}' has no resolvable '${property}'`,
    );
  }
  return endpoint.id;
}

function refuseMultipleEventDefinitions(
  id: string,
  defs: ModdleElement[],
  subject: string,
  allowed: string,
): void {
  if (defs.length > 1) {
    throw new UnsupportedEventFeatureError(
      id,
      `${subject} carries ${defs.length} event definitions`,
      `note: only a single ${allowed}`,
    );
  }
}

function eventDefinitionsOf(el: ModdleElement): ModdleElement[] {
  return (el.get('eventDefinitions') as ModdleElement[] | undefined) ?? [];
}

function requireId(el: ModdleElement): string {
  if (el.id === undefined || el.id === '') {
    throw new MalformedDocumentError(
      `'${el.$type}' is missing its required 'id' attribute`,
    );
  }
  return el.id;
}

/** moddle reports an absent one as `null`. */
function getEl(el: ModdleElement, name: string): ModdleElement | undefined {
  return (el.get(name) as ModdleElement | null | undefined) ?? undefined;
}

function readString(el: ModdleElement, name: string): string | undefined {
  const value = el.get(name);
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** For texts the engine stores verbatim, where `""` differs from absent. */
function readText(el: ModdleElement, name: string): string | undefined {
  const value = el.get(name);
  return typeof value === 'string' ? value : undefined;
}

/** Gateways pass `name` themselves, read with `""` as absent. */
function readNamed(
  el: ModdleElement,
  id: string,
  warnings: ImportWarning[],
  name = readText(el, 'name'),
): Named {
  const documentation = readDocumentation(el, id, warnings);
  return {
    ...defined({ name, documentation }),
  };
}

const PLAIN_TEXT = 'text/plain';

interface DocumentationText {
  text: string;
  textFormat: string;
}

/**
 * moddle answers `text/plain` for an absent `textFormat`. Operaton makes a
 * user task's documentation the description of each task it creates.
 */
function readDocumentation(
  el: ModdleElement,
  id: string,
  warnings: ImportWarning[],
): string | undefined {
  return pickDocumentation(
    documentationChildren(el).map((child) => {
      const text = child.get('text');
      return {
        text: typeof text === 'string' ? text : '',
        textFormat: String(child.get('textFormat')),
      };
    }),
    id,
    warnings,
    el.$type === 'bpmn:UserTask',
  );
}

function pickDocumentation(
  children: readonly DocumentationText[],
  id: string,
  warnings: ImportWarning[],
  engineReads = false,
): string | undefined {
  const [first] = children;
  if (first === undefined) return undefined;
  const report = (detail: string): undefined => {
    warnings.push({
      elementId: id,
      category: 'documentation',
      message: `documentation on '${id}' was not imported\nnote: ${detail}`,
      ...(engineReads ? ENGINE_READS : {}),
    });
    return undefined;
  };
  if (children.length > 1) {
    return report(
      `BPMNscript holds one 'bpmn:documentation' and '${id}' carries ` +
        String(children.length),
    );
  }
  if (first.textFormat !== PLAIN_TEXT) {
    return report(
      "BPMNscript holds plain text and its 'textFormat' is " +
        `'${first.textFormat}'`,
    );
  }
  return first.text;
}

function documentationChildren(el: ModdleElement): ModdleElement[] {
  return el.get('documentation') as ModdleElement[];
}

/** A catch binding prints in backticks when needed, so only a name with a line break would not parse back. */
function readCatchVariable(
  defEl: ModdleElement,
  ownerId: string,
  attr: string,
  caught: 'code' | 'message',
  warnings: ImportWarning[],
): string | undefined {
  const name = readNamespacedText(defEl, attr);
  if (name === '') {
    warnings.push(
      emptyNameDrop(`'operaton:${attr}=""' on '${ownerId}'`, ownerId, caught),
    );
    return undefined;
  }
  if (name !== undefined && !isSpellableName(name)) {
    throw new UnsupportedEventFeatureError(
      ownerId,
      `it stores the caught ${caught} in '${oneLine(name)}', which BPMNscript cannot write back unchanged`,
      `note: 'operaton:${attr}' holds a variable name, and ${VARIABLE_NAME_RULE}`,
    );
  }
  return name;
}

/** The engine stores the value under the empty name, which a script cannot spell. */
function emptyNameDrop(
  subject: string,
  ownerId: string,
  stored: string,
): ImportWarning {
  return {
    elementId: ownerId,
    category: 'extensionAttribute',
    message:
      `${subject} was not imported\n` +
      `note: Operaton stores the ${stored} in a variable with the empty name, which the script cannot write`,
    ...ENGINE_READS,
  };
}

/** `get` falls back to `$attrs` for an undeclared property. */
function readNamespacedAttr(
  el: ModdleElement,
  localName: string,
): string | undefined {
  return readString(el, `operaton:${localName}`);
}

/**
 * For attributes the engine reads whenever present: `attributeNS` returns `""`
 * for an empty one, never null.
 */
function readNamespacedText(
  el: ModdleElement,
  localName: string,
): string | undefined {
  return readText(el, `operaton:${localName}`);
}

function extensionValues(el: ModdleElement): ModdleElement[] {
  const extensionElements = el.get('extensionElements') as
    ModdleElement | undefined;
  if (extensionElements === undefined) return [];
  return extensionElements.get('values') as ModdleElement[];
}

function extensionsOf(el: ModdleElement, type: string): ModdleElement[] {
  return extensionValues(el).filter((value) => value.$type === type);
}

/** `parseInputOutput` refuses a second block. */
function onlyIoMapping(
  el: ModdleElement,
  ownerId: string,
): ModdleElement | undefined {
  return onlyExtensionElement(el, 'operaton:InputOutput', ownerId);
}

function readRunSettings(
  el: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
): Omit<Parameters<typeof jobSettings>[0], 'jobPriority'> {
  // The engine reads the cycle only on an async step, a timer-driven event and
  // a typed throw.
  const retryCycleEl = onlyExtensionElement(
    el,
    'operaton:FailedJobRetryTimeCycle',
    ownerId,
    ' when it reads them on an async step, a timer-driven event or a typed throw',
  );
  return {
    asyncBefore: readAsyncBefore(el, ownerId, warnings),
    asyncAfter: readNamespacedFlag(el, 'asyncAfter'),
    exclusive: readNamespacedFlag(el, 'exclusive'),
    retryCycle:
      retryCycleEl === undefined ? undefined : readString(retryCycleEl, 'body'),
  };
}

export function asyncRespellingMessage(subject: string): string {
  return (
    `'operaton:async="true"' on ${subject} imports as 'asyncBefore: true'\n` +
    'note: Operaton reads the two spellings as one, and BPMNscript writes it ' +
    "back as 'operaton:asyncBefore', which the engine reads the same"
  );
}

/**
 * The engine reads `operaton:async="true"` as `asyncBefore`, but moddle
 * declares only the latter, so it is read raw.
 */
function readAsyncBefore(
  el: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
): boolean | undefined {
  const declared = readNamespacedFlag(el, 'asyncBefore');
  if (readNamespacedAttr(el, 'async') !== 'true') return declared;
  const subject =
    el.$type === MULTI_INSTANCE
      ? `the repetition of '${ownerId}'`
      : `'${ownerId}'`;
  warnings.push({
    elementId: ownerId,
    category: 'rewritten',
    message: asyncRespellingMessage(subject),
  });
  return true;
}

/** `parsePriority` refuses a non-integer constant. */
function requireIntegerOrExpression(
  value: string | undefined,
  ownerId: string,
  attr: string,
): string | undefined {
  if (value === undefined || isJavaInt(value) || EXPRESSION_OPEN.test(value)) {
    return value;
  }
  throw new UnsupportedExtensionFormError(
    ownerId,
    `'operaton:${attr}="${value}"' is not a whole number or an expression`,
    'note: Operaton refuses to deploy it ' +
      `("Value '${value}' for attribute '${attr}' is not a valid number")`,
  );
}

function readJobSettings(
  el: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
): JobSettings {
  const run = readRunSettings(el, ownerId, warnings);
  const timer = eventDefinitionsOf(el).find(
    (def) => def.$type === 'bpmn:TimerEventDefinition',
  );
  return jobSettings({
    ...run,
    ...(timer === undefined
      ? {}
      : {
          exclusive: timerJobExclusive(
            timer,
            run.exclusive,
            run.asyncBefore === true || run.asyncAfter === true,
            ownerId,
            warnings,
          ),
        }),
    jobPriority: requireIntegerOrExpression(
      readNamespacedText(el, 'jobPriority'),
      ownerId,
      'jobPriority',
    ),
  });
}

/**
 * The definition's `operaton:exclusive` locks the timer job, the tag's only the
 * async job, and each is true when absent. The surface spells one value for
 * both, so the definition's wins. The tag's value only matters when the event
 * has an async continuation (`continues`).
 */
function timerJobExclusive(
  defEl: ModdleElement,
  tagValue: boolean | undefined,
  continues: boolean,
  ownerId: string,
  warnings: ImportWarning[],
): false | undefined {
  const value = readNamespacedFlag(defEl, 'exclusive');
  const timerJob = value ?? true;
  if ((tagValue ?? true) !== timerJob) {
    const warning = (message: string, engineReads: boolean): void => {
      warnings.push({
        elementId: ownerId,
        category: 'extensionAttribute',
        message,
        ...(engineReads ? ENGINE_READS : {}),
      });
    };
    if (tagValue !== undefined) {
      warning(
        `'operaton:exclusive="${tagValue}"' on the event '${ownerId}' was dropped\n` +
          `note: it governs the async job, and BPMNscript keeps one value for both jobs, the timer job's ${timerJob}`,
        continues,
      );
    } else if (continues) {
      warning(
        `'operaton:exclusive="false"' on the timer of '${ownerId}' also governs its async job in the rebuilt process\n` +
          'note: BPMNscript keeps one value for both jobs, and Operaton reads the absent setting on the event as true',
        true,
      );
    }
  }
  return timerJob ? undefined : false;
}

function readEngineAttributes(
  el: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
): EngineAttributes {
  const settings = readJobSettings(el, ownerId, warnings);
  const executionListeners = readExecutionListeners(el, ownerId, warnings);
  return {
    ...settings,
    ...defined({ executionListeners }),
  };
}

/**
 * moddle answers a schema default through `get` but stores only parsed values
 * as own properties.
 */
function isAuthored(el: ModdleElement, name: string): boolean {
  return Object.hasOwn(el, name);
}

function readNamespacedFlag(
  el: ModdleElement,
  localName: string,
): boolean | undefined {
  if (!isAuthored(el, localName)) return undefined;
  const value = el.get(`operaton:${localName}`);
  return typeof value === 'boolean' ? value : undefined;
}

function readFormFields(
  el: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
): FormField[] | undefined {
  const formData = onlyExtensionElement(el, 'operaton:FormData', ownerId);
  if (formData === undefined) {
    return undefined;
  }
  const fields = (formData.get('fields') as ModdleElement[]).map((field) =>
    readFormField(field, ownerId, warnings),
  );
  const businessKey = readText(formData, 'businessKey');
  if (
    businessKey !== undefined &&
    !fields.some((field) => field.id === businessKey)
  ) {
    warnBusinessKeyDrop(ownerId, warnings);
  }
  if (fields.length === 0) {
    return undefined;
  }
  return fields.map((field) =>
    field.id === businessKey ? { ...field, businessKey: true } : field,
  );
}

/**
 * `DefaultFormHandler` stores the key and only compares it with each field id,
 * and no engine code or API reads the stored key back.
 */
function warnBusinessKeyDrop(ownerId: string, warnings: ImportWarning[]): void {
  warnings.push({
    elementId: ownerId,
    category: 'extensionAttribute',
    message:
      `'businessKey' on an 'operaton:formData' on '${ownerId}' was not imported\n` +
      'note: it refers to no form field, and Operaton marks only a field with that id, so the rebuilt document runs the same',
  });
}

type Report = (
  message: string,
  category?: ImportWarningCategory,
  engineReads?: boolean,
) => void;

function reporter(warnings: ImportWarning[], ownerId: string): Report {
  return (message, category = 'extensionAttribute', engineReads = false) => {
    warnings.push({
      elementId: ownerId,
      category,
      message,
      ...(engineReads ? ENGINE_READS : {}),
    });
  };
}

interface FieldContext {
  fieldId: string;
  ownerId: string;
  type: FormFieldType;
  /** `form field 'x' of 'T'`. */
  subject: string;
  report: Report;
}

/**
 * The id or name is the variable the engine sets, so a minted one would change
 * it.
 */
function refuseUnspellableVariable(
  name: string,
  what: string,
  ownerId: string,
): void {
  if (isSpellableName(name)) return;
  throw new UnsupportedExtensionFormError(
    ownerId,
    `${what} '${oneLine(name)}' names a variable the script cannot spell`,
    `note: the engine sets the variable under that name, so writing another would change what runs, and ${VARIABLE_NAME_RULE}`,
  );
}

/**
 * Backticks carry any name but the empty one and one with a line break; the
 * engine accepts any non-empty form field or form property id.
 */
function refuseUnquotableName(
  name: string,
  what: string,
  ownerId: string,
  why: string,
): void {
  if (isSpellableName(name)) return;
  throw new UnsupportedExtensionFormError(
    ownerId,
    `${what} is one the script cannot spell`,
    `note: ${why}, so writing another would change what runs, and a line break cannot be written even in backticks`,
  );
}

function readFormField(
  field: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
): FormField {
  const fieldId = requireId(field);
  refuseUnquotableName(
    fieldId,
    `the form field id '${oneLine(fieldId)}'`,
    ownerId,
    'the id is the variable the engine sets',
  );
  const type = importFormFieldType(readString(field, 'type'), fieldId, ownerId);
  const ctx: FieldContext = {
    fieldId,
    ownerId,
    type,
    subject: `form field '${fieldId}' of '${ownerId}'`,
    report: reporter(warnings, ownerId),
  };

  const label = readText(field, 'label');
  const defaultValue = readText(field, 'defaultValue');
  let datePattern = readString(field, 'datePattern');
  if (datePattern !== undefined && type !== 'date') {
    ctx.report(
      `'datePattern' on ${ctx.subject} was not imported\n` +
        'note: Operaton reads it on a date field alone',
    );
    datePattern = undefined;
  }
  const values = readEnumValues(field, ctx);
  const constraints = readConstraints(field, ctx);
  const propertiesEl = getEl(field, 'properties');
  const properties =
    propertiesEl === undefined
      ? []
      : readPropertyEntries(propertiesEl, 'id', ctx.subject, ctx.report);

  // The engine converts the default on every render; a literal is checked here.
  if (defaultValue !== undefined && !EXPRESSION_ANYWHERE.test(defaultValue)) {
    const misfit = literalDefaultMisfit(
      defaultValue,
      type,
      datePattern,
      values,
    );
    if (misfit?.refused === true) {
      throw new UnsupportedExtensionFormError(
        ownerId,
        `form field '${fieldId}' has the default '${oneLine(defaultValue)}', which the engine cannot use`,
        `note: ${misfit.reason}`,
      );
    }
    if (misfit !== undefined) {
      ctx.report(
        `the engine cannot use default '${defaultValue}' on ${ctx.subject} as written\n` +
          `note: ${misfit.reason}, so the printed script draws a warning at the field`,
        'carriedAsWritten',
      );
    }
  }

  return {
    id: fieldId,
    type,
    ...defined({ label, defaultValue, datePattern }),
    ...(values.length === 0 ? {} : { values }),
    ...(constraints.length === 0 ? {} : { constraints }),
    ...(properties.length === 0 ? {} : { properties }),
  };
}

/**
 * Read by `DefaultFormHandler.parseFormProperties` from a user task and from
 * the process's own start, beside any `operaton:formData`. An absent type is
 * allowed here.
 */
function readFormProperties(
  el: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
): FormProperty[] | undefined {
  const report = reporter(warnings, ownerId);
  const properties = extensionsOf(el, 'operaton:FormProperty').map((property) =>
    readFormProperty(property, ownerId, report),
  );
  return properties.length === 0 ? undefined : properties;
}

function readFormProperty(
  property: ModdleElement,
  ownerId: string,
  report: Report,
): FormProperty {
  const id = requireId(property);
  refuseUnquotableName(
    id,
    `the form property id '${oneLine(id)}'`,
    ownerId,
    'the id keys the property in the form data',
  );
  const operatonType = readText(property, 'type');
  const type =
    operatonType === undefined
      ? undefined
      : importFormFieldType(operatonType, id, ownerId, 'form property');
  const subject = `form property '${id}' of '${ownerId}'`;
  let datePattern = readString(property, 'datePattern');
  if (datePattern !== undefined && type !== 'date') {
    report(
      `'datePattern' on ${subject} was not imported\n` +
        'note: Operaton reads it on a date property alone',
    );
    datePattern = undefined;
  }
  const values = readEnumValues(
    property,
    { type, subject, report },
    'property',
  );
  const flag = (attribute: 'required' | 'readable' | 'writable') =>
    readFormPropertyFlag(property, attribute, subject, ownerId, report);
  return {
    id,
    ...defined({
      name: readText(property, 'name'),
      type,
      datePattern,
      required: flag('required'),
      readable: flag('readable'),
      writable: flag('writable'),
      variable: readText(property, 'variable'),
      expression: readText(property, 'expression'),
      defaultValue: readText(property, 'default'),
    }),
    ...(values.length === 0 ? {} : { values }),
  };
}

/** The engine reads ten spellings and fails the deployment on any other text. */
function readFormPropertyFlag(
  property: ModdleElement,
  attribute: 'required' | 'readable' | 'writable',
  subject: string,
  ownerId: string,
  report: Report,
): boolean | undefined {
  const written = readText(property, attribute);
  if (written === undefined) return undefined;
  const flag = formPropertyBoolean(written);
  if (flag === undefined) {
    throw new UnsupportedExtensionFormError(
      ownerId,
      `${attribute}="${written}" on ${subject} is not a boolean`,
      `note: Operaton fails the deployment on a flag that is not ${formatPlainWordList([...FORM_PROPERTY_TRUE, ...FORM_PROPERTY_FALSE])}`,
    );
  }
  if (written !== String(flag)) {
    report(
      `'${attribute}="${written}"' on ${subject} was imported as ${flag}\n` +
        `note: Operaton reads "${written}" as ${flag}, and the rebuilt document writes it as "${flag}"`,
      'rewritten',
    );
  }
  return flag;
}

interface DefaultMisfit {
  reason: string;
  /** Refused where the printed script draws an error, carried where it warns. */
  refused: boolean;
}

function literalDefaultMisfit(
  value: string,
  type: FormFieldType,
  datePattern: string | undefined,
  values: FormFieldValue[],
): DefaultMisfit | undefined {
  switch (type) {
    case 'number':
      return FORM_BOUND_TEXT.test(value)
        ? undefined
        : {
            reason:
              'Operaton parses it as an integer on every render of the form, ' +
              'and it is not one',
            refused: true,
          };
    case 'boolean': {
      // `Boolean.valueOf` reads any other text as false, so the form opens.
      const lower = value.toLowerCase();
      return lower === 'true' || lower === 'false'
        ? undefined
        : {
            reason:
              'Operaton reads this text as false on every render of the form',
            refused: false,
          };
    }
    case 'date':
      return datePattern === undefined && ISO_DATE_ONLY_TEXT.test(value)
        ? {
            reason:
              "Operaton parses it under its own 'dd/MM/yyyy' on every render " +
              'of the form, since the field has no pattern, and an ISO date ' +
              'does not fit it',
            refused: true,
          }
        : undefined;
    case 'enum':
      // With no values the script reports the empty field, as a warning.
      return values.some((entry) => entry.id === value)
        ? undefined
        : {
            reason:
              "it is none of the field's values, and Operaton refuses it on " +
              'every render of the form',
            refused: values.length > 0,
          };
    case 'string':
      return undefined;
    default: {
      const exhaustive: never = type;
      throw new Error(`unhandled form field type ${String(exhaustive)}`);
    }
  }
}

/**
 * The engine reads enum values into a `LinkedHashMap`: a repeated id keeps its
 * first position and its last `name`. A form property and a form field read
 * them the same way; `noun` names the owner in the warnings.
 */
function readEnumValues(
  field: ModdleElement,
  {
    type,
    subject,
    report,
  }: Pick<FieldContext, 'subject' | 'report'> & {
    type: FormFieldType | undefined;
  },
  noun: 'field' | 'property' = 'field',
): FormFieldValue[] {
  const valueEls = field.get('values') as ModdleElement[];
  if (valueEls.length === 0) return [];
  if (type !== 'enum') {
    const n = valueEls.length;
    report(
      `${n} 'operaton:value' ${n === 1 ? 'child' : 'children'} of ` +
        `${subject} ${n === 1 ? 'was' : 'were'} not imported\n` +
        `note: Operaton reads them on an enum ${noun} alone`,
    );
    return [];
  }
  const byId = new Map<string, FormFieldValue>();
  valueEls.forEach((valueEl, i) => {
    const id = readString(valueEl, 'id');
    if (id === undefined) {
      report(
        `'operaton:value' #${i + 1} of ${subject} has no id and was not imported`,
        'extensionAttribute',
        true,
      );
      return;
    }
    if (byId.has(id)) {
      report(
        `'operaton:value' '${id}' of ${subject} is written twice and was imported once\n` +
          'note: it keeps its first position and its last name, as Operaton ' +
          'keeps it',
        'rewritten',
      );
    }
    const label = readString(valueEl, 'name');
    byId.set(id, { id, ...defined({ label }) });
  });
  return [...byId.values()];
}

/** Each validator parses `config` as an integer on every submission. */
const BOUND_VALIDATORS: ReadonlySet<string> = new Set([
  'min',
  'max',
  'minlength',
  'maxlength',
]);

/** The engine never reads these constraints' `config`. */
const FLAG_VALIDATORS: ReadonlySet<string> = new Set(['required', 'readonly']);

/** Document order is the engine's validation order. */
function readConstraints(
  field: ModdleElement,
  ctx: FieldContext,
): FormFieldConstraint[] {
  const { fieldId, ownerId, type, subject, report } = ctx;
  const constraintEls =
    (getEl(field, 'validation')?.get('constraints') as
      ModdleElement[] | undefined) ?? [];
  const read: FormFieldConstraint[] = [];
  for (const constraintEl of constraintEls) {
    const name = readString(constraintEl, 'name');
    const config = readString(constraintEl, 'config');
    const refuse = (
      detail: string,
      ...notes: string[]
    ): UnsupportedFormFieldConstraintError =>
      new UnsupportedFormFieldConstraintError(
        ownerId,
        fieldId,
        name ?? '(none)',
        detail,
        ...notes,
      );
    if (name === undefined) {
      throw refuse('it has no name', ...FORM_CONSTRAINT_NAME_LINES);
    }
    if (!isFormConstraintName(name)) {
      throw refuse(
        'no validator is registered under that name',
        ...FORM_CONSTRAINT_NAME_LINES,
      );
    }
    if (read.some((constraint) => constraint.name === name)) {
      throw refuse(
        'the field carries it twice',
        'note: Operaton deploys both, and BPMNscript holds each constraint once per field',
      );
    }
    if (FLAG_VALIDATORS.has(name)) {
      if (config !== undefined) {
        report(
          `config '${config}' on the '${name}' constraint of ${subject} was not imported\n` +
            'note: Operaton never reads it',
        );
      }
      read.push({ name });
      continue;
    }
    const bound = BOUND_VALIDATORS.has(name);
    if (config === undefined) {
      throw refuse(
        'it has no config',
        bound
          ? 'note: Operaton parses its config on every submission'
          : 'note: Operaton needs a class name or an expression in its config',
      );
    }
    if (bound) {
      const fits = FORM_CONSTRAINT_TYPES[name];
      if (!fits.includes(type)) {
        throw refuse(
          `it does not fit a ${type} field`,
          `note: '${name}' fits a ${formatPlainWordList(fits)} field alone, ` +
            `and Operaton refuses every value submitted to a ${type} field`,
        );
      }
      if (!FORM_BOUND_TEXT.test(config)) {
        throw refuse(
          `its config '${oneLine(config)}' is not an integer`,
          'note: Operaton parses its config as an integer on every submission',
        );
      }
    }
    read.push({ name, config });
  }
  return read;
}

/**
 * A form field's properties go by `id` into a `LinkedHashMap`, an external
 * task's by `name` into a `HashMap`, which keeps no position.
 */
const PROPERTY_REWRITE_BY_KEY = {
  id: 'it keeps its first position and its last value, as Operaton keeps it',
  name: 'it keeps its last value, as Operaton keeps it, at its first position',
} as const;

function readPropertyEntries(
  properties: ModdleElement,
  keyAttr: keyof typeof PROPERTY_REWRITE_BY_KEY,
  subject: string,
  report: Report,
): ExtensionProperty[] {
  const entries = properties.get('values') as ModdleElement[];
  const byKey = new Map<string, ExtensionProperty>();
  entries.forEach((entry, i) => {
    const key = readString(entry, keyAttr);
    // Both readers `put` the attribute as written: `value=""` is an entry, and
    // so is an absent value, as a `null` one.
    const raw = entry.get('value');
    const value = typeof raw === 'string' ? raw : undefined;
    if (key === undefined) {
      report(
        `'operaton:property' #${i + 1} of ${subject} has no '${keyAttr}' and ` +
          'was not imported',
        'extensionAttribute',
        true,
      );
      return;
    }
    if (byKey.has(key)) {
      report(
        `'operaton:property' '${key}' of ${subject} is written twice and was imported once\n` +
          `note: ${PROPERTY_REWRITE_BY_KEY[keyAttr]}`,
        'rewritten',
      );
    }
    byKey.set(key, value === undefined ? { key } : { key, value });
  });
  return [...byKey.values()];
}

function importFormFieldType(
  operatonType: string | undefined,
  fieldId: string,
  ownerId: string,
  noun?: 'form property',
): FormFieldType {
  const mapped =
    operatonType === undefined
      ? undefined
      : OPERATON_TO_FORM_FIELD_TYPE[operatonType];
  if (mapped === undefined) {
    throw new UnsupportedFormFieldTypeError(
      ownerId,
      fieldId,
      operatonType ?? '(none)',
      noun,
    );
  }
  return mapped;
}

/**
 * `Element.elementNS` throws on a second child wherever the engine reads one
 * (`findOperatonExtensionElement`, `parseOperatonExtensionProperties`,
 * `parseInputOutput`, `setFailedJobRetryTimeCycleValue`, `parseFormData`), and
 * `BpmnParse.execute` lets that fail the deployment.
 */
function onlyExtensionElement(
  el: ModdleElement,
  type: string,
  ownerId: string,
  when = '',
): ModdleElement | undefined {
  const matches = extensionsOf(el, type);
  if (matches.length > 1) {
    const tag = xmlTagOf(type);
    throw new UnsupportedExtensionFormError(
      ownerId,
      `${matches.length} '${tag}' blocks`,
      `note: Operaton fails the deployment on them${when} ("Parsing exception: multiple ` +
        `elements with tag name '${localNameOf(tag)}' found")`,
    );
  }
  return matches[0];
}

/** Declaration order is Operaton's evaluation order. */
function readIoMapping(
  el: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
): IoMapped {
  const io = onlyIoMapping(el, ownerId);
  if (io === undefined) return {};

  return ioMapped(
    readIoParameters(io, 'input', ownerId, warnings),
    readIoParameters(io, 'output', ownerId, warnings),
  );
}

/** `keys` reads a connector's request parameters, whose names set no variable. */
function readIoParameters(
  io: ModdleElement,
  direction: 'input' | 'output',
  ownerId: string,
  warnings: ImportWarning[],
  names: 'variables' | 'keys' = 'variables',
): IoParameter[] {
  const tag = `operaton:${direction}Parameter`;
  const params = io.get(`${direction}Parameters`) as ModdleElement[];
  const read = params.map((param) => {
    const name = readString(param, 'name');
    if (name === undefined) {
      throw new UnsupportedExtensionFormError(
        ownerId,
        `an '${tag}' has no name`,
        'note: without a name there is nothing to bind its value to',
      );
    }
    if (names === 'variables') {
      refuseUnspellableVariable(name, `'${tag}'`, ownerId);
    }
    return {
      name,
      value: readParameterValue(param, ownerId, `'${tag}' '${name}'`, warnings),
    };
  });
  refuseRepeatedExtensionKey(
    read.map((param) => param.name),
    ownerId,
    (name) => [
      `two '${tag}' children share 'name="${name}"'`,
      'note: Operaton runs both, the last write winning, and BPMNscript ' +
        'binds each parameter name once per direction',
    ],
  );
  return read;
}

/**
 * The engine reads the nested child and never the body text beside it, so both
 * together warn.
 */
function readParameterValue(
  holder: ModdleElement,
  ownerId: string,
  where: string,
  warnings: ImportWarning[],
): IoValue {
  const text = readString(holder, 'value');
  const nested = holder.get('definitions') as ModdleElement[];

  if (nested.length > 1) {
    throw new UnsupportedExtensionFormError(
      ownerId,
      `${where} carries ${nested.length} nested values ` +
        `(${nested.map((value) => `'${value.$type}'`).join(', ')})`,
      'note: a value is one',
    );
  }
  if (nested.length === 1) {
    if (text !== undefined) {
      warnings.push({
        elementId: ownerId,
        category: 'extensionAttribute',
        message:
          `body text of ${where} was not imported\n` +
          `note: it carries a nested '${nested[0].$type}' value beside it, ` +
          'and Operaton reads the nested value and never the text, so the rebuilt document carries the nested value alone',
      });
    }
    return readNestedValue(nested[0], ownerId, where, 'value', warnings);
  }
  return { kind: 'text', text: text ?? '' };
}

/**
 * The descriptor types both positions as one supertype; `position` tells them
 * apart.
 */
function readNestedValue(
  def: ModdleElement,
  ownerId: string,
  where: string,
  position: 'value' | 'item',
  warnings: ImportWarning[],
): IoValue {
  switch (def.$type) {
    case 'operaton:List':
      return {
        kind: 'list',
        items: (def.get('items') as ModdleElement[]).map((item) =>
          readNestedValue(item, ownerId, where, 'item', warnings),
        ),
      };
    case 'operaton:Map':
      return {
        kind: 'map',
        entries: (def.get('entries') as ModdleElement[]).map((entry) =>
          readMapEntry(entry, ownerId, where, warnings),
        ),
      };
    case 'operaton:Script':
      return readScriptValue(
        def,
        ownerId,
        `the 'operaton:script' in ${where}`,
        warnings,
      );
    case 'operaton:Value':
      if (position === 'item') {
        return { kind: 'text', text: readString(def, 'value') ?? '' };
      }
      break;
    default:
      break;
  }
  const entryNote = "note: an entry belongs in an 'operaton:map'";
  throw position === 'item'
    ? new UnsupportedExtensionFormError(
        ownerId,
        `an 'operaton:list' in ${where} carries a '${def.$type}'`,
        "note: a list holds values, and an entry belongs in an 'operaton:map'",
      )
    : new UnsupportedExtensionFormError(
        ownerId,
        `${where} carries a '${def.$type}' where a value belongs`,
        entryNote,
      );
}

function readMapEntry(
  entry: ModdleElement,
  ownerId: string,
  where: string,
  warnings: ImportWarning[],
): { key: string; value: IoValue } {
  const key = readString(entry, 'key');
  if (key === undefined) {
    throw new UnsupportedExtensionFormError(
      ownerId,
      `an 'operaton:entry' in ${where} has no key`,
      'note: without a key there is nothing to look its value up by',
    );
  }
  return {
    key,
    value: readParameterValue(
      entry,
      ownerId,
      `'operaton:entry' '${key}' in ${where}`,
      warnings,
    ),
  };
}

function readScriptValue(
  script: ModdleElement,
  ownerId: string,
  where: string,
  warnings: ImportWarning[],
): ScriptValue {
  const format = readString(script, 'scriptFormat');
  if (format === undefined) {
    throw new UnsupportedExtensionFormError(
      ownerId,
      `${where} has no 'scriptFormat'`,
      'note: without it there is no language to evaluate its body in',
    );
  }
  checkScriptLanguage(
    format,
    ownerId,
    where,
    extensionRefusal(ownerId),
    warnings,
  );
  return {
    kind: 'script',
    format,
    ...readScriptSource(
      format,
      readString(script, 'value') ?? '',
      readString(script, 'resource'),
      ownerId,
      where,
      warnings,
    ),
  };
}

/**
 * Every script position goes through `ScriptUtil.getScript`, which runs the
 * file at a non-empty path and ignores the body beside it. A static path is
 * read the first time the script runs, never at deployment.
 */
function readScriptSource(
  format: string,
  body: string,
  resource: string | undefined,
  ownerId: string,
  where: string,
  warnings: ImportWarning[],
  refuse: Refusal = extensionRefusal(ownerId),
): Pick<ScriptSource, 'code' | 'resource'> {
  if (resource === undefined) {
    checkScriptBody(body, where, refuse);
    return { code: body };
  }
  if (resource.trim() === '') {
    throw refuse(
      `${where} loads from a blank path`,
      'note: Operaton finds no file under a blank path',
    );
  }
  const dynamic = isDynamicScriptPath(format, resource);
  const scheme = scriptResourceScheme(resource);
  if (
    !dynamic &&
    scheme !== undefined &&
    !(SCRIPT_RESOURCE_SCHEMES as readonly string[]).includes(scheme)
  ) {
    throw refuse(
      `${where} loads from unknown scheme '${scheme}://'`,
      'note: Operaton loads only classpath:// and deployment:// paths',
    );
  }
  // The engine never reads it, and a printed whitespace fence would only draw
  // the body warning.
  const code = body.trim() === '' ? '' : body;
  if (code !== '') {
    checkScriptBody(code, where, refuse);
    warnings.push({
      elementId: ownerId,
      category: 'carriedAsWritten',
      message:
        `script body on '${ownerId}' never runs\n` +
        `note: Operaton runs the file from '${resource}' in its place`,
    });
  }
  if (!dynamic && EXPRESSION_OPEN.test(resource)) {
    warnings.push({
      elementId: ownerId,
      category: 'carriedAsWritten',
      message:
        `script path on '${ownerId}' is never evaluated\n` +
        `note: a juel script loads the file named exactly '${resource}'`,
    });
  }
  return { code, resource };
}

/**
 * A fence closes at its own count of backticks, so a longer fence encloses any
 * run in the body; a backtick at the end of the body would join the closing
 * fence, whatever its length.
 */
function checkScriptBody(code: string, where: string, refuse: Refusal): void {
  if (code.endsWith('`')) {
    throw refuse(
      `${where} ends with a backtick`,
      'note: no fence can close right after a backtick',
    );
  }
}

function extensionRefusal(ownerId: string): Refusal {
  return (detail, ...notes) =>
    new UnsupportedExtensionFormError(ownerId, detail, ...notes);
}

/**
 * Deployment checks only that a script language is not empty, and the engine
 * is looked up when the script first runs, so a language no fence tag can
 * spell deploys and fails every run.
 *
 * Every slot keeps the language exactly as written. Operaton sends only
 * `javascript` and `ecmascript` to its configured JavaScript engine and looks
 * any other lowercased name up with `ScriptEngineManager.getEngineByName`, and
 * Jython and JRuby register `py` and `rb` as file extensions only, so writing
 * an alias back under another name could change which engine runs it.
 */
function checkScriptLanguage(
  language: string,
  ownerId: string,
  where: string,
  refuse: Refusal,
  warnings: ImportWarning[],
): void {
  if (!isFenceTag(language)) {
    throw refuse(
      `the language '${language}' of ${where} is no script language name`,
      'note: no known script engine has that name, so Operaton fails the script whenever it runs',
    );
  }
  if (scriptFormatOf(language) !== undefined) return;
  warnings.push({
    elementId: ownerId,
    category: 'carriedAsWritten',
    message:
      `script on '${ownerId}' names the language '${language}', which BPMNscript has no fence alias for\n` +
      'note: it was imported as written, and the printed script draws a warning there',
  });
}

interface ListenerSpec<E extends string> {
  type: string;
  tag: string;
  events: readonly E[];
  ownerId: string;
  warnings: ImportWarning[];
  /**
   * Whether a listener on this event runs on every run of its owner. Absent
   * means it does, as for an execution listener.
   */
  runsEveryTime?: (event: string) => boolean;
}

/**
 * Document order is run order; a `timeout` listener is keyed by its own id
 * instead.
 */
function readListeners<E extends string, X extends object>(
  el: ModdleElement,
  spec: ListenerSpec<E>,
  extra: (listener: ModdleElement, event: E) => X,
): ({ event: E; binding: ListenerBinding } & X)[] | undefined {
  const found = extensionsOf(el, spec.type);
  if (found.length === 0) return undefined;

  return found.map((listener) => {
    const event = readListenerEvent(listener, spec);
    const rest = extra(listener, event);
    return { event, binding: readListenerBinding(listener, spec), ...rest };
  });
}

function readExecutionListeners(
  el: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
): ExecutionListener[] | undefined {
  return readListeners(
    el,
    {
      type: 'operaton:ExecutionListener',
      tag: "'operaton:executionListener'",
      events: EXECUTION_LISTENER_EVENTS,
      ownerId,
      warnings,
    },
    () => ({}),
  );
}

/**
 * `BpmnParse.parseExecutionListenersOnTransition` never reads `event` and runs
 * every listener on a flow when the flow is taken, so any event imports and is
 * written back as `take`.
 */
function readTakeListeners(
  el: ModdleElement,
  flowId: string,
  warnings: ImportWarning[],
): ListenerBinding[] | undefined {
  const spec: ListenerSpec<string> = {
    type: 'operaton:ExecutionListener',
    tag: "'operaton:executionListener'",
    events: [FLOW_LISTENER_EVENT],
    ownerId: flowId,
    warnings,
  };
  const found = extensionsOf(el, spec.type);
  if (found.length === 0) return undefined;

  const bindings = found.map((listener) => readListenerBinding(listener, spec));
  if (
    found.some(
      (listener) => readString(listener, 'event') !== FLOW_LISTENER_EVENT,
    )
  ) {
    warnings.push({
      elementId: flowId,
      category: 'rewritten',
      message:
        `listener on flow '${flowId}' is written back with the event '${FLOW_LISTENER_EVENT}'\n` +
        "note: Operaton runs a flow's listener when the flow is taken, whatever its event says",
    });
  }
  return bindings;
}

/**
 * `create` and `complete` listeners run for every task that is created and
 * completed. An `assignment` listener runs after `create` only when a fixed
 * assignee was set at creation and no `create` listener may have cleared it
 * again. An `update`, `delete` or `timeout` listener runs only on a change
 * through the API, a cancel or a timer.
 */
function taskListenerRunsEveryTime(
  el: ModdleElement,
  assignee: string | undefined,
): (event: string) => boolean {
  const fixedAssignee =
    assignee !== undefined &&
    assignee !== '' &&
    !EXPRESSION_ANYWHERE.test(assignee);
  const createListeners = extensionsOf(el, 'operaton:TaskListener').some(
    (listener) => readString(listener, 'event') === 'create',
  );
  return (event) =>
    event === 'create' ||
    event === 'complete' ||
    (event === 'assignment' && fixedAssignee && !createListeners);
}

function readTaskListeners(
  el: ModdleElement,
  ownerId: string,
  warnings: ImportWarning[],
  assignee: string | undefined,
): TaskListener[] | undefined {
  return readListeners(
    el,
    {
      type: 'operaton:TaskListener',
      tag: "'operaton:taskListener'",
      events: TASK_LISTENER_EVENTS,
      ownerId,
      warnings,
      runsEveryTime: taskListenerRunsEveryTime(el, assignee),
    },
    (listener, event) => {
      const timer = readListenerTimer(listener, ownerId, event, warnings);
      return defined({ timer });
    },
  );
}

function readListenerEvent<E extends string>(
  listener: ModdleElement,
  spec: ListenerSpec<E>,
): E {
  const event = readString(listener, 'event');
  if (event === undefined) {
    throw new UnsupportedExtensionFormError(
      spec.ownerId,
      `an ${spec.tag} has no event`,
      'note: without an event there is no point in the lifecycle for it to fire at',
    );
  }
  if (!(spec.events as readonly string[]).includes(event)) {
    throw new UnsupportedExtensionFormError(
      spec.ownerId,
      `an ${spec.tag} has an event its position does not accept ('event="${event}"')`,
      `note: the events it accepts are ${formatPlainWordList(
        spec.events.map((name) => `'${name}'`),
      )}`,
    );
  }
  return event as E;
}

function readListenerBinding(
  listener: ModdleElement,
  spec: ListenerSpec<string>,
): ListenerBinding {
  const { ownerId, tag, warnings } = spec;
  return withInjectedFields(
    resolveListenerBinding(listener, spec),
    listener,
    ownerId,
    `an ${tag} on '${ownerId}'`,
    warnings,
  );
}

/**
 * `class`, `expression`, `delegateExpression`, then `operaton:script`; the
 * first wins and losers warn.
 */
function resolveListenerBinding(
  listener: ModdleElement,
  spec: ListenerSpec<string>,
): ListenerBinding {
  const { ownerId, tag, warnings } = spec;
  const isExecutionListener = spec.type === 'operaton:ExecutionListener';
  const className = readText(listener, 'class');
  const expression = readText(listener, 'expression');
  const delegate = readText(listener, 'delegateExpression');
  const script = getEl(listener, 'script');

  const present: ('class' | 'expression' | 'delegateExpression' | 'script')[] =
    [];
  if (className !== undefined) present.push('class');
  if (expression !== undefined) present.push('expression');
  if (delegate !== undefined) present.push('delegateExpression');
  if (script !== undefined) present.push('script');

  if (present.length === 0) {
    throw new UnsupportedExtensionFormError(
      ownerId,
      `an ${tag} carries no binding`,
      "note: it runs one of 'class', 'expression', 'delegateExpression', or an 'operaton:script' child",
    );
  }
  const runsEveryTime =
    spec.runsEveryTime?.(readString(listener, 'event') ?? '') ?? true;
  const refuseUnrunnableListener = (binding: ListenerBinding) => {
    const text = textDelegateOf(binding);
    if (text !== undefined && !runsEveryTime) {
      throw new UnsupportedExtensionFormError(
        ownerId,
        `an ${tag} has 'delegateExpression="${oneLine(text)}"', which is not one expression`,
        'note: the engine evaluates it to text every time it runs and refuses text as a delegate',
      );
    }
    refuseTextDelegate(
      binding,
      ownerId,
      `the ${isExecutionListener ? 'execution' : 'task'} listener on '${ownerId}'`,
    );
    // A flow's `take` listener runs only when the flow is taken, so it keeps
    // its ordinary refusal.
    const onFlow = (spec.events as readonly string[]).includes(
      FLOW_LISTENER_EVENT,
    );
    if (runsEveryTime && !onFlow) {
      refuseClassHoldingExpression(
        binding,
        ownerId,
        `the ${isExecutionListener ? 'execution' : 'task'} listener on '${ownerId}'`,
      );
    }
    const unrunnable = unrunnableCodeBinding(binding, binding.kind);
    if (unrunnable === undefined) return binding;
    const [detail, note] = unrunnable;
    throw new UnsupportedExtensionFormError(
      ownerId,
      `an ${tag} has ${detail}`,
      note,
    );
  };
  const [winner, ...losers] = present;
  // Named against the listener: "on 'Svc'" would read as the step's own
  // binding.
  for (const loser of losers) {
    warnings.push(
      buildShadowedImplementationWarning(
        ownerId,
        loser,
        `'${winner}'`,
        `an ${tag} on '${ownerId}'`,
      ),
    );
  }

  switch (winner) {
    case 'class':
      if (isExecutionListener && className === '') {
        throw new UnsupportedExtensionFormError(
          ownerId,
          `an ${tag} has an empty class ('class=""')`,
          'note: Operaton refuses to deploy it ' +
            `("Attribute 'class' cannot be empty")`,
        );
      }
      if (!isExecutionListener && javaTrim(className!) === '') {
        if (runsEveryTime) {
          throw new ElementFailsEveryRunError(
            ownerId,
            'task-listener-blank-class',
            `the task listener on '${ownerId}'`,
            'note: its class is blank, so the engine cannot load it',
          );
        }
        const blank = className === '' ? 'an empty' : 'a blank';
        throw new UnsupportedExtensionFormError(
          ownerId,
          `an ${tag} has 'class="${oneLine(className!)}"', ${blank} class name`,
          `note: Operaton loads the class by name every time it runs and fails on ${blank} one`,
        );
      }
      return refuseUnrunnableListener({ kind: 'class', className: className! });
    case 'expression':
      // Both listener kinds call `expression.getValue`, and JUEL reads `""` as
      // the empty string.
      if (expression === '') {
        warnings.push({
          elementId: ownerId,
          category: 'carriedAsWritten',
          message:
            `an ${tag} on '${ownerId}' has 'expression=""'\n` +
            'note: Operaton evaluates the empty text rather than refusing it, ' +
            'and the rebuilt document carries it',
        });
      }
      return { kind: 'expression', expression: expression! };
    case 'delegateExpression':
      if (delegate === '') {
        if (isExecutionListener) {
          throw new UnsupportedExtensionFormError(
            ownerId,
            `an ${tag} has an empty delegate expression ('delegateExpression=""')`,
            'note: Operaton refuses to deploy it ("Attribute ' +
              "'delegateExpression' cannot be empty\")",
          );
        }
      }
      return refuseUnrunnableListener({
        kind: 'delegateExpression',
        expression: delegate!,
      });
    case 'script':
      return readScriptValue(
        script!,
        ownerId,
        `the 'operaton:script' in an ${tag}`,
        warnings,
      );
  }
}

function readListenerTimer(
  listener: ModdleElement,
  ownerId: string,
  event: (typeof TASK_LISTENER_EVENTS)[number],
  warnings: ImportWarning[],
): Extract<EventDefinition, { kind: 'timer' }> | undefined {
  const defs = eventDefinitionsOf(listener);

  if (event !== 'timeout') {
    if (defs.length > 0) {
      warnings.push({
        elementId: ownerId,
        category: 'extensionAttribute',
        message:
          `'${defs[0].$type}' on an 'operaton:taskListener' with ` +
          `'event="${event}"' was not imported\n` +
          'note: Operaton reads no event definition off a listener that is not a timeout, so the rebuilt document carries none',
      });
    }
    return undefined;
  }
  if (defs.length === 0) {
    throw new UnsupportedExtensionFormError(
      ownerId,
      `an 'operaton:taskListener' with 'event="timeout"' carries no 'bpmn:timerEventDefinition'`,
      'note: without one nothing would ever fire it',
    );
  }
  if (defs.length > 1) {
    throw new UnsupportedExtensionFormError(
      ownerId,
      `an 'operaton:taskListener' with 'event="timeout"' carries ${defs.length} ` +
        "'bpmn:timerEventDefinition' children",
      'note: a timeout has one due time',
    );
  }
  // A timeout listener has no job settings on the surface.
  const exclusive = readNamespacedFlag(defs[0], 'exclusive');
  if (exclusive !== undefined) {
    warnings.push({
      elementId: ownerId,
      category: 'extensionAttribute',
      message:
        `'operaton:exclusive="${exclusive}"' on the timer of an ` +
        `'operaton:taskListener' with 'event="timeout"' on '${ownerId}' was not imported\n` +
        'note: Operaton locks the timeout job by it, and BPMNscript has no ' +
        'setting for it there, so the rebuilt document runs without it',
      ...ENGINE_READS,
    });
  }
  return { kind: 'timer', ...readTimerDefinition(defs[0], ownerId, warnings) };
}

function refuseRepeatedExtensionKey(
  keys: readonly string[],
  ownerId: string,
  detail: (key: string) => [detail: string, ...notes: string[]],
): void {
  const seen = new Set<string>();
  for (const key of keys) {
    if (seen.has(key)) {
      throw new UnsupportedExtensionFormError(ownerId, ...detail(key));
    }
    seen.add(key);
  }
}

/**
 * moddle materializes a listener's `fields` property; a step carries them
 * loose.
 */
function fieldChildren(carrier: ModdleElement): ModdleElement[] {
  const declared = carrier.get('fields') as ModdleElement[] | undefined;
  return declared ?? extensionsOf(carrier, 'operaton:Field');
}

const FIELDLESS_BINDING: Readonly<
  Record<
    'expression' | 'external' | 'decision' | 'connector' | 'script',
    string
  >
> = {
  expression: "'operaton:expression'",
  external: `'operaton:type="external"'`,
  decision: "an 'operaton:decisionRef'",
  connector: "an 'operaton:connector'",
  script: "an 'operaton:script' child",
};

/**
 * Operaton injects fields only into class, delegate-expression and
 * built-in-type behaviours.
 */
function withInjectedFields<B extends ServiceTaskBinding | ListenerBinding>(
  binding: B,
  carrier: ModdleElement,
  ownerId: string,
  where: string,
  warnings: ImportWarning[],
): B {
  const children = fieldChildren(carrier);
  if (children.length === 0) return binding;

  if (!carriesFields(binding)) {
    const reason =
      'Operaton injects a field into a class, a delegate or a built-in mail ' +
      'or shell binding and into no other, and this one is bound by ' +
      FIELDLESS_BINDING[binding.kind];
    for (const field of children) {
      warnFieldDrop(field, ownerId, where, reason, warnings);
    }
    return binding;
  }

  // The shell behaviour casts every field to a fixed value, so a plain-text
  // expression there fails the deployment rather than read as text.
  const plainExpressionAsText =
    binding.kind !== 'builtin' || binding.type !== 'shell';
  const fields = children.flatMap(
    (field) =>
      readField(field, ownerId, where, warnings, plainExpressionAsText) ?? [],
  );
  return fields.length === 0 ? binding : { ...binding, fields };
}

/**
 * The IR picks the slot from an opener anywhere in the text, so a slot
 * disagreeing with its text is reported. The engine reads an `expression` attribute and an
 * `operaton:expression` child alike, and moddle stores both in one property,
 * so the subject covers both forms.
 */
const FIELD_VALUE_SLOTS = [
  {
    property: 'stringValue',
    subject: "a 'stringValue' attribute",
    evaluated: false,
  },
  {
    property: 'string',
    subject: "an 'operaton:string' child",
    evaluated: false,
  },
  {
    property: 'expression',
    subject: "an 'expression' attribute or child",
    evaluated: true,
  },
] as const;

function readField(
  field: ModdleElement,
  ownerId: string,
  where: string,
  warnings: ImportWarning[],
  plainExpressionAsText = true,
): FieldInjection | undefined {
  const drop = (reason: string, engineReads = false): undefined => {
    warnFieldDrop(field, ownerId, where, reason, warnings, engineReads);
    return undefined;
  };

  const name = readString(field, 'name');
  if (name === undefined) {
    return drop(
      'a field is injected under the name it declares, and this one declares none',
      true,
    );
  }

  // Every slot is read verbatim: the engine trims nothing, so an indented
  // body's whitespace is evaluated.
  const written = FIELD_VALUE_SLOTS.map((slot) => ({
    slot,
    value: readString(field, slot.property),
  })).filter(
    (slot): slot is { slot: FieldValueSlot; value: string } =>
      slot.value !== undefined,
  );

  // `parseFieldDeclaration` never reaches the expression child once a literal
  // slot answers.
  const literals = written.filter((slot) => !slot.slot.evaluated);
  const evaluated = written.find((slot) => slot.slot.evaluated);
  const chosen = literals[0] ?? evaluated;
  // The engine refuses a field naming no slot, and one naming both literal
  // slots.
  if (chosen === undefined || literals.length > 1) {
    throw new UnsupportedExtensionFormError(
      ownerId,
      `the injected field '${name}' on ${where} names ` +
        (chosen === undefined
          ? 'no value'
          : literals.map((w) => w.slot.subject).join(' and ')),
      'note: an injected field names exactly one value slot, and Operaton ' +
        'refuses to deploy one that names none or both of its literal slots',
    );
  }

  // A value the round trip would move to the other slot, or cannot spell, is
  // reported. A literal holding an opener keeps its slot through the
  // `literal` flag.
  const holdsOpener = EXPRESSION_ANYWHERE.test(chosen.value);
  if (
    chosen.slot.evaluated &&
    plainExpressionAsText &&
    isPlainJuelText(chosen.value)
  ) {
    warnings.push({
      elementId: ownerId,
      category: 'rewritten',
      message:
        `injected field '${name}' on ${where} is rewritten from ${chosen.slot.subject} to a 'stringValue' attribute\n` +
        'note: its text holds no expression, so the delegate reads the same value',
    });
    return { name, value: chosen.value };
  }
  if (chosen.slot.evaluated && !holdsOpener) {
    return drop(
      `${chosen.slot.subject} holding '${oneLine(chosen.value)}' would be ` +
        "written back as a 'stringValue' attribute, and the engine would " +
        'inject that text rather than evaluate it',
      true,
    );
  }

  if (chosen.slot.property === 'string') {
    warnings.push({
      elementId: ownerId,
      category: 'rewritten',
      message:
        `injected field '${name}' on ${where} is rewritten from an 'operaton:string' child to a 'stringValue' attribute\n` +
        'note: the engine injects the same text either way',
    });
  }

  if (chosen !== evaluated && evaluated !== undefined) {
    warnings.push({
      elementId: ownerId,
      category: 'extensionAttribute',
      message:
        `'expression' attribute or child of the injected field '${name}' on ${where} was not imported\n` +
        `note: it has no effect alongside ${chosen.slot.subject}`,
    });
  }

  return {
    name,
    value: chosen.value,
    ...(!chosen.slot.evaluated && holdsOpener
      ? { literal: true as const }
      : {}),
  };
}

/**
 * JUEL's scanner returns text holding no `${`, no `#{` and no backslash
 * unchanged, so such an expression evaluates to its own text.
 */
function isPlainJuelText(value: string): boolean {
  return !EXPRESSION_ANYWHERE.test(value) && !value.includes('\\');
}

type FieldValueSlot = (typeof FIELD_VALUE_SLOTS)[number];

function warnFieldDrop(
  field: ModdleElement,
  ownerId: string,
  where: string,
  reason: string,
  warnings: ImportWarning[],
  engineReads = false,
): void {
  const name = readString(field, 'name');
  warnings.push({
    elementId: ownerId,
    category: 'extensionAttribute',
    message:
      `injected field ${name === undefined ? '(unnamed)' : `'${name}'`} on ${where} was not imported\n` +
      `note: ${reason}`,
    ...(engineReads ? ENGINE_READS : {}),
  });
}
