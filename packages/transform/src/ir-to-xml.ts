/**
 * IR to BPMN~2.0 XML Operaton can deploy. `operaton:` attributes come from the
 * vendor-free IR names (ADR 0007); `bpmn-auto-layout` regenerates `bpmndi:`
 * on every export (ADR 0009).
 */

import {
  ENGINE_KEYS,
  EXPRESSION_ANYWHERE,
  FLOW_LISTENER_EVENT,
  type TimerKind,
  USER_TASK_VERBATIM_KEYS,
  VARIABLE_DECLARATION_ATTRIBUTE_KEYS,
  VARIABLE_EVENTS_KEY,
  VARIABLE_NAME_KEY,
} from '@bpmn-script/language';
import {
  BpmnModdle,
  type BpmnModdleInstance,
  type ModdleElement,
} from 'bpmn-moddle';
// Pinned to 1.x: 0.3.x pulls `bpmn-moddle@^8`, colliding with our `^10`.
import { layoutProcess } from 'bpmn-auto-layout';

import { humanize } from './humanize.js';
import { LayoutError } from './errors.js';
import {
  holdsAssociations,
  layoutInputXml,
  processDiagram,
} from './compensation-layout.js';
import {
  orderOutgoingForLayout,
  reverseSplitsForLayout,
} from './layout-order.js';
import { composePools } from './pool-layout.js';
import { claimId, resolveCollision } from './synthesize-ids.js';
import type {
  BpmnDocument,
  BpmnProcess,
  CallableBinding,
  CallActivity,
  CallVariableMapper,
  CallVariableMapping,
  CodeBinding,
  ConditionValue,
  ConnectorBinding,
  ErrorMapping,
  EventDefinition,
  ExecutionListener,
  ExtensionProperty,
  FieldInjection,
  FlowContainer,
  FlowElement,
  FormField,
  FormReference,
  FormFieldConstraint,
  FormFieldType,
  FormProperty,
  IoParameter,
  IoValue,
  JobSettings,
  ListenerBinding,
  ScriptSource,
  ScriptValue,
  SequenceFlow,
  ServiceTaskBinding,
  TaskListener,
  VariableDeclaration,
} from './ir/types.js';
import {
  carriesFields,
  conditionSource,
  eachElement,
  eventIdentities,
  isGateway,
  repeats,
} from './ir/types.js';

/**
 * The engine prefixes message and signal ids with this and stores it as the
 * definition's category; it never fetches it as a URI.
 */
const TARGET_NAMESPACE = 'http://bpmnscript.io/processes';

/**
 * The compiler writes it for a script without the setting, and the printer
 * omits exactly this value.
 */
export const HISTORY_TIME_TO_LIVE = 'P30D';

// Imported statically so the transform has no Node-only code and bundles for
// the browser as is.
import operatonModdleExtension from './operaton-moddle.json' with { type: 'json' };

export const OPERATON_NS = operatonModdleExtension.uri;

/**
 * Shared by both directions. `camunda:` stays unregistered: `xmlToIr` rewrites
 * its namespace URI to operaton's, and registering both collides on `class`,
 * `assignee`, `formKey` and `historyTimeToLive` (moddle refuses a property
 * defined twice without `redefines`).
 */
export function createModdle(): BpmnModdleInstance {
  return new BpmnModdle({
    operaton: operatonModdleExtension,
  });
}

interface IrToXmlOptions {
  exporterVersion?: string;
}

/**
 * One process lays out alone and keeps a diagram on its process. Several share
 * one collaboration with a pool each, because a viewer opens only a document's
 * first diagram.
 */
export async function irToXml(
  document: BpmnDocument,
  options?: IrToXmlOptions,
): Promise<string> {
  const [first] = document;
  const moddle = createModdle();

  // Before the processes, so each catch and throw can wire its ref as it is created.
  const roots = synthesizeRootElements(moddle, document);
  const processElements = document.map((process) =>
    buildProcess(moddle, process, roots),
  );
  const collaboration =
    processElements.length > 1
      ? buildCollaboration(moddle, processElements, roots.taken)
      : undefined;

  const diagrams =
    collaboration === undefined
      ? buildSubProcessExpansionHint(moddle, processElements[0]!)
      : [];
  const sharedRoots = [
    ...roots.errorByCode.values(),
    ...roots.escalationByCode.values(),
    ...roots.messageByName.values(),
    ...roots.signalByName.values(),
  ];
  const definitions = moddle.create('bpmn:Definitions', {
    id: resolveCollision(`Definitions_${first.id}`, roots.taken),
    targetNamespace: TARGET_NAMESPACE,
    exporter: 'BPMNscript',
    exporterVersion: options?.exporterVersion ?? '0.0.0',
    rootElements: [
      ...(collaboration !== undefined ? [collaboration] : []),
      ...processElements,
      ...sharedRoots,
    ],
    ...(diagrams.length > 0 ? { diagrams } : {}),
  });

  const { xml } = await moddle.toXML(definitions, { format: true });

  // `bpmn-auto-layout` re-parses and drops whatever draws a warning (illegal or
  // duplicate id) without error, so warnings are surfaced here first.
  const { warnings } = await createModdle().fromXML(xml);
  if (warnings.length > 0) {
    throw new Error(
      `IR to XML produced a document bpmn-moddle cannot re-read: ${warnings[0]!.message}`,
    );
  }

  // The expansion hint has no `dc:Bounds`, and `BpmnParse.parseDIBounds` fails
  // deployment on a bounds-less shape, so the fallback drops the diagram.
  const failed = async (cause: unknown): Promise<never> => {
    definitions.diagrams = undefined;
    const { xml: xmlWithoutDiagram } = await moddle.toXML(definitions, {
      format: true,
    });
    throw new LayoutError(writtenXml(xmlWithoutDiagram), cause);
  };

  if (collaboration === undefined && !holdsAssociations(processElements[0]!)) {
    try {
      return writtenXml(
        await layOutWithRetry(processElements, async (reversed) =>
          layoutProcess(
            reversed
              ? (await moddle.toXML(definitions, { format: true })).xml
              : xml,
          ),
        ),
      );
    } catch (cause) {
      return failed(cause);
    }
  }

  let laidOut: string[];
  try {
    laidOut = await layOutWithRetry(processElements, () =>
      Promise.all(
        processElements.map((processElement) =>
          layoutAlone(moddle, processElement, sharedRoots),
        ),
      ),
    );
  } catch (cause) {
    return failed(cause);
  }
  definitions.diagrams = [
    collaboration === undefined
      ? await processDiagram(moddle, processElements[0]!, laidOut[0]!)
      : await composePools(moddle, collaboration, laidOut),
  ];
  const { xml: laidOutXml } = await moddle.toXML(definitions, { format: true });
  return writtenXml(laidOutXml);
}

/**
 * `attempt(false)` lays out the processes as built. When the library cannot,
 * `attempt(true)` runs once more with every split's flows listed the other
 * way round, which the library places differently (see `layout-order.ts`).
 * The first failure is the one reported.
 */
async function layOutWithRetry<T>(
  processElements: readonly ModdleElement[],
  attempt: (reversed: boolean) => Promise<T>,
): Promise<T> {
  try {
    return await attempt(false);
  } catch (first) {
    for (const processElement of processElements) {
      reverseSplitsForLayout(processElement);
    }
    try {
      return await attempt(true);
    } catch {
      throw first;
    }
  }
}

/**
 * `bpmn-auto-layout` lays out only a document's first process, so each one is
 * laid out from a document of its own. The shared roots come along, or the
 * library's re-parse leaves the process's event references unresolved. Only
 * the diagram of the result is used, so the layout input may differ from the
 * written process.
 */
async function layoutAlone(
  moddle: BpmnModdleInstance,
  processElement: ModdleElement,
  sharedRoots: readonly ModdleElement[],
): Promise<string> {
  const diagrams = buildSubProcessExpansionHint(moddle, processElement);
  const alone = moddle.create('bpmn:Definitions', {
    targetNamespace: TARGET_NAMESPACE,
    rootElements: [processElement, ...sharedRoots],
    ...(diagrams.length > 0 ? { diagrams } : {}),
  });
  return layoutProcess(await layoutInputXml(moddle, alone, processElement));
}

/** A participant shows its process under the name the process carries. */
function buildCollaboration(
  moddle: BpmnModdleInstance,
  processElements: readonly ModdleElement[],
  taken: Set<string>,
): ModdleElement {
  return moddle.create('bpmn:Collaboration', {
    id: claimId(`Collaboration_${processElements[0].id}`, taken),
    participants: processElements.map((processElement) =>
      moddle.create('bpmn:Participant', {
        id: claimId(`Participant_${processElement.id}`, taken),
        name: processElement.name,
        processRef: processElement,
      }),
    ),
  });
}

function buildProcess(
  moddle: BpmnModdleInstance,
  process: BpmnProcess,
  documentRoots: RootElementIndex,
): ModdleElement {
  const roots = { ...documentRoots, activityRefs: new Map() };
  const processElement = moddle.create('bpmn:Process', {
    id: process.id,
    name: process.name ?? derivedName(process),
    ...documentationChild(moddle, process.documentation),
    isExecutable: process.isExecutable,
    ...(process.historyTimeToLive !== undefined
      ? { 'operaton:historyTimeToLive': process.historyTimeToLive }
      : {}),
    ...(process.versionTag !== undefined
      ? { 'operaton:versionTag': process.versionTag }
      : {}),
    ...(process.candidateStarterUsers !== undefined
      ? { 'operaton:candidateStarterUsers': process.candidateStarterUsers }
      : {}),
    ...(process.candidateStarterGroups !== undefined
      ? { 'operaton:candidateStarterGroups': process.candidateStarterGroups }
      : {}),
    ...(process.isStartableInTasklist !== undefined
      ? {
          'operaton:isStartableInTasklist': String(
            process.isStartableInTasklist,
          ),
        }
      : {}),
    ...(process.jobPriority !== undefined
      ? { 'operaton:jobPriority': process.jobPriority }
      : {}),
    ...(process.taskPriority !== undefined
      ? { 'operaton:taskPriority': process.taskPriority }
      : {}),
    ...(process.executionListeners !== undefined
      ? {
          extensionElements: moddle.create('bpmn:ExtensionElements', {
            values: buildExecutionListeners(
              moddle,
              process.executionListeners,
              roots,
            ),
          }),
        }
      : {}),
    ...buildContainerChildren(moddle, process, roots),
  });
  resolveActivityRefs(processElement, roots.activityRefs);
  return processElement;
}

/** The validator refuses a target outside the throw's process, so a miss is an internal bug. */
function resolveActivityRefs(
  processElement: ModdleElement,
  activityRefs: Map<ModdleElement, string>,
): void {
  const byId = new Map<string, ModdleElement>();
  const visit = (container: ModdleElement): void => {
    for (const element of container.flowElements ?? []) {
      byId.set(element.id, element);
      visit(element);
    }
  };
  visit(processElement);
  for (const [definition, activityRef] of activityRefs) {
    const target = byId.get(activityRef);
    if (target === undefined) {
      throw new Error(
        `A compensation throw in process "${processElement.id}" targets "${activityRef}", which that process does not hold.`,
      );
    }
    definition.activityRef = target;
  }
}

function writtenXml(xml: string): string {
  return tightenDocumentedExpressions(escapeAttributeWhitespace(xml));
}

/**
 * The formatter indents a documentation child, and the indentation lands in
 * the expression's text. `BpmnParse` reads a loop count and a completion
 * condition untrimmed, so that whitespace turns either into text the engine
 * fails on; the child and the body are written flush instead.
 */
function tightenDocumentedExpressions(xml: string): string {
  const tags = [
    'conditionExpression',
    'condition',
    'loopCardinality',
    'completionCondition',
    ...Object.values(TIMER_KIND_TO_CHILD),
  ].join('|');
  const documented = new RegExp(
    `(<bpmn:(${tags})\\b[^>]*>)\\s*([^<]*?)\\s*(<bpmn:documentation>[^<]*</bpmn:documentation>)\\s*([^<]*?)\\s*(</bpmn:\\2>)`,
    'g',
  );
  // The body sits on either side of the child, depending on the writer path.
  return xml.replace(documented, '$1$4$3$5$6');
}

/**
 * moddle-xml escapes a line feed in an attribute value but writes a tab or a
 * carriage return raw, and XML attribute-value normalization turns either into
 * a space in the engine's parser. The writer escapes `<` and `>` everywhere
 * and emits no CDATA or comment, so every `<...>` span is a tag.
 */
function escapeAttributeWhitespace(xml: string): string {
  return xml.replace(/<[^>]*>/g, (tag) =>
    tag.replace(/\t/g, '&#9;').replace(/\r/g, '&#13;'),
  );
}

type CodeDeclaration = { name: string; code: string; message?: string };

/** `taken` holds every id in the document, the `bpmn:Definitions` id included. */
interface RootElementIndex {
  errorByCode: Map<string, ModdleElement>;
  escalationByCode: Map<string, ModdleElement>;
  messageByName: Map<string, ModdleElement>;
  signalByName: Map<string, ModdleElement>;
  taken: Set<string>;
  /**
   * Compensation definitions of the process being built, with the id of the
   * activity each targets, fresh per process. A target can sit in the block
   * around the throw, which is created after it, so references resolve once
   * the process is complete.
   */
  activityRefs: Map<ModdleElement, string>;
}

/**
 * Roots come from usage plus declarations: an unraised declaration and an
 * undeclared code both still emit one, so a hand-built IR deploys. Every
 * process of the file shares them, as `BpmnParse` parses roots once per file.
 */
function synthesizeRootElements(
  moddle: BpmnModdleInstance,
  document: BpmnDocument,
): RootElementIndex {
  const errorCodes = new Set<string>();
  const escalationCodes = new Set<string>();
  const messageNames = new Set<string>();
  const signalNames = new Set<string>();
  const errorDecls = new Map<string, MergedDeclaration>();
  const escalationDecls = new Map<string, MergedDeclaration>();
  const taken = new Set<string>();
  for (const process of document) {
    const identities = eventIdentities(process);
    for (const code of identities.errorCodes) errorCodes.add(code);
    for (const code of identities.escalationCodes) escalationCodes.add(code);
    for (const name of identities.messageNames) messageNames.add(name);
    for (const name of identities.signalNames) signalNames.add(name);
    const thrown = thrownErrorCodes(process);
    for (const decl of process.errorDecls ?? []) {
      errorCodes.add(decl.code);
      mergeDeclaration(errorDecls, decl, thrown.has(decl.code));
    }
    for (const decl of process.escalationDecls ?? []) {
      escalationCodes.add(decl.code);
      mergeDeclaration(escalationDecls, decl, false);
    }
    collectElementIds(process, taken);
  }

  const errorByCode = new Map<string, ModdleElement>();
  for (const code of errorCodes) {
    const decl = errorDecls.get(code)?.decl;
    const attrs: Record<string, unknown> = {
      id: claimRootId('Error_', code, taken),
      name: decl?.name ?? code,
      errorCode: code,
    };
    if (decl?.message !== undefined) {
      attrs['operaton:errorMessage'] = decl.message;
    }
    errorByCode.set(code, moddle.create('bpmn:Error', attrs));
  }

  const escalationByCode = new Map<string, ModdleElement>();
  for (const code of escalationCodes) {
    escalationByCode.set(
      code,
      moddle.create('bpmn:Escalation', {
        id: claimRootId('Escalation_', code, taken),
        name: escalationDecls.get(code)?.decl.name ?? code,
        escalationCode: code,
      }),
    );
  }

  // `taken` is threaded, so this order decides id collisions.
  const messageByName = synthesizeNamedRoots(
    moddle,
    'bpmn:Message',
    'Message_',
    messageNames,
    taken,
  );
  const signalByName = synthesizeNamedRoots(
    moddle,
    'bpmn:Signal',
    'Signal_',
    signalNames,
    taken,
  );

  return {
    errorByCode,
    escalationByCode,
    messageByName,
    signalByName,
    taken,
    activityRefs: new Map(),
  };
}

/** The name is the engine-side identity, so every use shares one root. */
function synthesizeNamedRoots(
  moddle: BpmnModdleInstance,
  type: 'bpmn:Message' | 'bpmn:Signal',
  prefix: string,
  names: Iterable<string>,
  taken: Set<string>,
): Map<string, ModdleElement> {
  const byName = new Map<string, ModdleElement>();
  for (const name of names) {
    const id = claimRootId(prefix, name, taken);
    byName.set(name, moddle.create(type, { id, name }));
  }
  return byName;
}

interface MergedDeclaration {
  decl: CodeDeclaration;
  /** A declaration without a message whose process throws the code. */
  thrownWithout: boolean;
}

/** Only an error end event carries its root's message; a catch reads the code alone. */
function thrownErrorCodes(process: BpmnProcess): Set<string> {
  const codes = new Set<string>();
  for (const el of eachElement(process)) {
    if (
      el.kind === 'endEvent' &&
      el.eventDefinition?.kind === 'error' &&
      el.eventDefinition.errorCode !== undefined
    ) {
      codes.add(el.eventDefinition.errorCode);
    }
  }
  return codes;
}

/**
 * One root per code, named by the first declaration. Its message is what every
 * error end event of the code throws, so declarations that differ in it are
 * refused, except a declaration without one whose process never throws it.
 */
function mergeDeclaration(
  byCode: Map<string, MergedDeclaration>,
  decl: CodeDeclaration,
  throws: boolean,
): void {
  const thrownWithout = decl.message === undefined && throws;
  const known = byCode.get(decl.code);
  if (known === undefined) {
    byCode.set(decl.code, { decl, thrownWithout });
    return;
  }
  const message = known.decl.message ?? decl.message;
  if (
    (known.decl.message !== undefined &&
      decl.message !== undefined &&
      known.decl.message !== decl.message) ||
    (message !== undefined && (known.thrownWithout || thrownWithout))
  ) {
    const shown = (text: string | undefined): string =>
      text === undefined ? 'no message' : `"${text}"`;
    throw new Error(
      `Error code "${decl.code}" is declared with different messages: ${shown(known.decl.message)} and ${shown(decl.message)}.`,
    );
  }
  byCode.set(decl.code, {
    decl: message === undefined ? known.decl : { ...known.decl, message },
    thrownWithout: known.thrownWithout || thrownWithout,
  });
}

function claimRootId(prefix: string, code: string, taken: Set<string>): string {
  return claimId(prefix + code.replace(/[^A-Za-z0-9_.-]/g, '_'), taken);
}

function collectElementIds(container: FlowContainer, into: Set<string>): void {
  into.add(container.id);
  for (const el of container.flowElements) {
    into.add(el.id);
    if (el.kind === 'subProcess') collectElementIds(el, into);
  }
  for (const flow of container.sequenceFlows) into.add(flow.id);
}

/** The `operaton:` attributes `parseServiceTaskLike` resolves an implementation from. */
export const IMPLEMENTATION_ATTRS = [
  'class',
  'expression',
  'delegateExpression',
  'type',
  'topic',
] as const satisfies readonly (CodeBinding['kind'] | 'type' | 'topic')[];

function serviceTaskBindingAttrs(
  binding: ServiceTaskBinding,
): Record<string, unknown> {
  switch (binding.kind) {
    case 'class':
      return { [`operaton:${binding.kind}`]: binding.className };
    case 'expression':
    case 'delegateExpression':
      return { [`operaton:${binding.kind}`]: binding.expression };
    case 'external':
      return {
        'operaton:type': 'external',
        'operaton:topic': binding.topic,
        ...(binding.taskPriority !== undefined
          ? { 'operaton:taskPriority': binding.taskPriority }
          : {}),
      };
    case 'decision':
      return {
        'operaton:decisionRef': binding.decisionRef,
        ...(binding.binding === undefined
          ? {}
          : versionBindingAttrs('operaton:decisionRef', binding.binding)),
        ...tenantAttr('operaton:decisionRef', binding.tenantId),
        ...(binding.mapDecisionResult === undefined
          ? {}
          : { 'operaton:mapDecisionResult': binding.mapDecisionResult }),
      };
    case 'builtin':
      return { 'operaton:type': binding.type };
    // The Connect plug-in reads the connector off the extension elements.
    case 'connector':
      return {};
  }
}

/** Settings Operaton reads off the event definition rather than the event. */
interface DefinitionOwner {
  binding?: ServiceTaskBinding;
  /**
   * `BpmnParse.parseTimer` takes the timer job's lock from the definition; on
   * the event tag it reaches only the async continuation job.
   */
  exclusive?: false;
}

export const EVENT_DEFINITION_TAG = {
  error: 'bpmn:ErrorEventDefinition',
  escalation: 'bpmn:EscalationEventDefinition',
  message: 'bpmn:MessageEventDefinition',
  signal: 'bpmn:SignalEventDefinition',
  compensation: 'bpmn:CompensateEventDefinition',
  timer: 'bpmn:TimerEventDefinition',
  conditional: 'bpmn:ConditionalEventDefinition',
  terminate: 'bpmn:TerminateEventDefinition',
  cancel: 'bpmn:CancelEventDefinition',
  link: 'bpmn:LinkEventDefinition',
} as const satisfies Record<EventDefinition['kind'], string>;

function buildEventDefinition(
  moddle: BpmnModdleInstance,
  def: EventDefinition,
  roots: RootElementIndex,
  owner: DefinitionOwner = {},
): ModdleElement {
  const definition = moddle.create(
    EVENT_DEFINITION_TAG[def.kind],
    definitionAttrs(moddle, def, roots, owner),
  );
  if (def.kind === 'compensation' && def.activityRef !== undefined) {
    roots.activityRefs.set(definition, def.activityRef);
  }
  return definition;
}

/** No code means no `errorRef`/`escalationRef`: a ref-less definition catches any. */
function definitionAttrs(
  moddle: BpmnModdleInstance,
  def: EventDefinition,
  roots: RootElementIndex,
  owner: DefinitionOwner,
): Record<string, unknown> {
  switch (def.kind) {
    case 'error': {
      const attrs: Record<string, unknown> = {};
      if (def.errorCode !== undefined) {
        attrs.errorRef = roots.errorByCode.get(def.errorCode);
      }
      if (def.codeVariable !== undefined) {
        attrs['operaton:errorCodeVariable'] = def.codeVariable;
      }
      if (def.messageVariable !== undefined) {
        attrs['operaton:errorMessageVariable'] = def.messageVariable;
      }
      return attrs;
    }
    case 'escalation': {
      const attrs: Record<string, unknown> = {};
      if (def.escalationCode !== undefined) {
        attrs.escalationRef = roots.escalationByCode.get(def.escalationCode);
      }
      if (def.codeVariable !== undefined) {
        attrs['operaton:escalationCodeVariable'] = def.codeVariable;
      }
      return attrs;
    }
    // Operaton reads a thrown message's binding, its fields and its connector,
    // and a thrown signal's payload, off the definition element.
    case 'message':
      return {
        ...(def.messageName === undefined
          ? {}
          : { messageRef: roots.messageByName.get(def.messageName) }),
        ...(owner.binding === undefined
          ? {}
          : serviceTaskBindingAttrs(owner.binding)),
        ...definitionExtensions(
          moddle,
          owner.binding === undefined
            ? []
            : [
                ...codeBindingFields(owner.binding).map((field) =>
                  buildField(moddle, field),
                ),
                ...(owner.binding.kind === 'connector'
                  ? [buildConnector(moddle, owner.binding)]
                  : []),
              ],
        ),
      };
    case 'signal':
      return {
        signalRef: roots.signalByName.get(def.signalName),
        ...(def.async === true ? { 'operaton:async': true } : {}),
        ...definitionExtensions(moddle, buildCallExtensionValues(moddle, def)),
      };
    case 'timer':
      return {
        [TIMER_KIND_TO_CHILD[def.timerKind]]: formalExpression(
          moddle,
          def.expression,
          def.expressionDocumentation,
        ),
        ...(owner.exclusive === false ? { 'operaton:exclusive': false } : {}),
      };
    case 'conditional':
      return {
        condition: conditionExpression(
          moddle,
          def.condition,
          def.conditionDocumentation,
        ),
        ...(def.variableName === undefined
          ? {}
          : { [`operaton:${VARIABLE_NAME_KEY}`]: def.variableName }),
        ...(def.variableEvents === undefined
          ? {}
          : { [`operaton:${VARIABLE_EVENTS_KEY}`]: def.variableEvents }),
      };
    case 'link':
      // The engine correlates link throw and catch by `name` alone; `source`/`target` go unread.
      return { name: def.linkName };
    case 'compensation':
    case 'terminate':
    case 'cancel':
      return {};
  }
}

function definitionExtensions(
  moddle: BpmnModdleInstance,
  values: ModdleElement[],
): { extensionElements?: ModdleElement } {
  return values.length === 0
    ? {}
    : {
        extensionElements: moddle.create('bpmn:ExtensionElements', { values }),
      };
}

function eventDefinitionAttrs(
  moddle: BpmnModdleInstance,
  def: EventDefinition | undefined,
  roots: RootElementIndex,
  owner: DefinitionOwner,
): Record<string, unknown> {
  return def === undefined
    ? {}
    : { eventDefinitions: [buildEventDefinition(moddle, def, roots, owner)] };
}

function formalExpression(
  moddle: BpmnModdleInstance,
  body: string,
  documentation?: string,
): ModdleElement {
  return moddle.create('bpmn:FormalExpression', {
    body,
    ...documentationChild(moddle, documentation),
  });
}

/**
 * `BpmnParse` runs a condition with a `language` attribute as a script and
 * reads its path from `operaton:resource` on the same element.
 */
function conditionExpression(
  moddle: BpmnModdleInstance,
  condition: ConditionValue,
  documentation?: string,
): ModdleElement {
  if (typeof condition === 'string') {
    return formalExpression(moddle, condition, documentation);
  }
  return moddle.create('bpmn:FormalExpression', {
    language: condition.format,
    body: condition.code,
    'operaton:resource': condition.resource,
    ...documentationChild(moddle, documentation),
  });
}

export const TIMER_KIND_TO_CHILD: Record<
  TimerKind,
  'timeDuration' | 'timeDate' | 'timeCycle'
> = {
  duration: 'timeDuration',
  date: 'timeDate',
  cycle: 'timeCycle',
};

/**
 * Without this `bpmn-auto-layout` draws a sub-process (or transaction)
 * collapsed and scatters its children. It finds the shape by id, so it needs
 * one; bounds are recomputed (ADR 0009).
 */
function buildSubProcessExpansionHint(
  moddle: BpmnModdleInstance,
  processElement: ModdleElement,
): ModdleElement[] {
  const subProcessElements = collectSubProcessElements(processElement);
  if (subProcessElements.length === 0) {
    return [];
  }

  const shapes = subProcessElements.map((subProcessElement) =>
    moddle.create('bpmndi:BPMNShape', {
      id: `${subProcessElement.id}_di`,
      bpmnElement: subProcessElement,
      isExpanded: true,
    }),
  );
  const plane = moddle.create('bpmndi:BPMNPlane', {
    id: `BPMNPlane_${processElement.id}`,
    bpmnElement: processElement,
    planeElement: shapes,
  });
  return [
    moddle.create('bpmndi:BPMNDiagram', {
      id: `BPMNDiagram_${processElement.id}`,
      plane,
    }),
  ];
}

function collectSubProcessElements(container: ModdleElement): ModdleElement[] {
  const result: ModdleElement[] = [];
  for (const element of container.flowElements) {
    if (SUB_PROCESS_LIKE_TAGS.has(element.$type)) {
      result.push(element);
      result.push(...collectSubProcessElements(element));
    }
  }
  return result;
}

interface ContainerChildren {
  flowElements: ModdleElement[];
  artifacts?: ModdleElement[];
}

/** Every node and flow is created before the attach passes, which need moddle objects. */
function buildContainerChildren(
  moddle: BpmnModdleInstance,
  container: FlowContainer,
  roots: RootElementIndex,
): ContainerChildren {
  const flowNodeById = new Map<string, ModdleElement>();
  const sequenceFlowById = new Map<string, ModdleElement>();

  for (const node of container.flowElements) {
    flowNodeById.set(node.id, createFlowNode(moddle, node, roots));
  }

  for (const flow of container.sequenceFlows) {
    sequenceFlowById.set(
      flow.id,
      createSequenceFlow(moddle, flow, flowNodeById, roots),
    );
  }

  attachIncomingOutgoing(container, flowNodeById, sequenceFlowById);
  attachDefaultFlows(container, flowNodeById, sequenceFlowById);
  attachBoundaryHosts(container, flowNodeById);
  const associations = pairCompensationHandlers(
    moddle,
    container,
    flowNodeById,
    roots.taken,
  );
  const nodesInOrder = inEngineParseOrder(container.flowElements).map((n) =>
    requireById(flowNodeById, n.id),
  );
  orderOutgoingForLayout(nodesInOrder);

  return {
    flowElements: [
      ...nodesInOrder,
      ...container.sequenceFlows.map((f) =>
        requireById(sequenceFlowById, f.id),
      ),
    ],
    ...(associations.length > 0 ? { artifacts: associations } : {}),
  };
}

/**
 * `BpmnParse` reads intermediate throws and event sub-processes in document
 * order and resolves an `activityRef` it has not met yet only through a later
 * activity of that id in the block. A repeated step creates just its
 * multi-instance body there, so it is written before everything that targets
 * it. End events are read after the activities of their block.
 */
function inEngineParseOrder(elements: readonly FlowElement[]): FlowElement[] {
  const repeated = new Map(
    elements.flatMap((el) =>
      'loop' in el && el.loop !== undefined ? [[el.id, el] as const] : [],
    ),
  );
  const written = new Set<FlowElement>();
  const write = (el: FlowElement | undefined): void => {
    if (el !== undefined) written.add(el);
  };
  for (const el of elements) {
    for (const target of earlyTargetsOf(el)) write(repeated.get(target));
    write(el);
  }
  return [...written];
}

function earlyTargetsOf(el: FlowElement): string[] {
  const targetOf = (node: FlowElement): string[] =>
    (node.kind === 'intermediateThrowEvent' || node.kind === 'endEvent') &&
    node.eventDefinition?.kind === 'compensation' &&
    node.eventDefinition.activityRef !== undefined
      ? [node.eventDefinition.activityRef]
      : [];
  if (el.kind === 'intermediateThrowEvent') return targetOf(el);
  if (el.kind === 'subProcess' && el.triggeredByEvent === true) {
    return el.flowElements.flatMap(targetOf);
  }
  return [];
}

function createFlowNode(
  moddle: BpmnModdleInstance,
  node: FlowElement,
  roots: RootElementIndex,
): ModdleElement {
  const name = flowNodeName(node);
  const baseAttrs: Record<string, unknown> = {
    id: node.id,
    ...(name === undefined ? {} : { name }),
    ...flowNodeDocumentation(moddle, node),
    ...engineSettingAttrs(moddle, node, roots),
    ...loopCharacteristicsAttrs(moddle, node),
  };

  switch (node.kind) {
    case 'startEvent': {
      const attrs: Record<string, unknown> = {
        ...baseAttrs,
        ...formReferenceAttrs(node),
        ...eventDefinitionAttrs(moddle, node.eventDefinition, roots, node),
        ...(node.initiator !== undefined
          ? { 'operaton:initiator': node.initiator }
          : {}),
      };
      // BPMN defaults to interrupting, and the serializer drops a default.
      if (node.isInterrupting === false) {
        attrs.isInterrupting = false;
      }
      return moddle.create('bpmn:StartEvent', attrs);
    }

    case 'endEvent':
      return moddle.create('bpmn:EndEvent', {
        ...baseAttrs,
        ...eventDefinitionAttrs(moddle, node.eventDefinition, roots, node),
      });

    case 'intermediateThrowEvent':
      return moddle.create('bpmn:IntermediateThrowEvent', {
        ...baseAttrs,
        ...eventDefinitionAttrs(moddle, node.eventDefinition, roots, node),
      });

    case 'intermediateCatchEvent':
      return moddle.create('bpmn:IntermediateCatchEvent', {
        ...baseAttrs,
        ...eventDefinitionAttrs(moddle, node.eventDefinition, roots, node),
      });

    case 'boundaryEvent': {
      const attrs: Record<string, unknown> = {
        ...baseAttrs,
        ...eventDefinitionAttrs(moddle, node.eventDefinition, roots, node),
      };
      if (node.cancelActivity === false) {
        attrs.cancelActivity = false;
      }
      return moddle.create('bpmn:BoundaryEvent', attrs);
    }

    case 'userTask': {
      const attrs: Record<string, unknown> = {
        ...baseAttrs,
        ...formReferenceAttrs(node),
      };
      for (const key of USER_TASK_VERBATIM_KEYS) {
        const value = node[key];
        if (value !== undefined) {
          attrs[`operaton:${key}`] = value;
        }
      }
      if (node.variableDeclarations !== undefined) {
        attrs.properties = node.variableDeclarations.map((declaration) =>
          buildPropertyDeclaration(moddle, declaration),
        );
      }
      return moddle.create('bpmn:UserTask', attrs);
    }

    case 'task':
      return moddle.create('bpmn:Task', baseAttrs);

    case 'receiveTask':
      return moddle.create('bpmn:ReceiveTask', {
        ...baseAttrs,
        ...(node.messageName === undefined
          ? {}
          : { messageRef: roots.messageByName.get(node.messageName) }),
      });

    case 'serviceTask': {
      const attrs: Record<string, unknown> = {
        ...baseAttrs,
        ...serviceTaskBindingAttrs(node.binding),
      };
      if (node.resultVariable !== undefined) {
        attrs['operaton:resultVariable'] = node.resultVariable;
      }
      return moddle.create(
        SERVICE_TASK_LIKE_TAG[node.element ?? 'service'],
        attrs,
      );
    }

    case 'scriptTask': {
      const attrs: Record<string, unknown> = {
        ...baseAttrs,
        scriptFormat: node.format,
        script: scriptBody(node),
      };
      if (node.resource !== undefined) {
        attrs['operaton:resource'] = node.resource;
      }
      if (node.resultVariable !== undefined) {
        attrs['operaton:resultVariable'] = node.resultVariable;
      }
      return moddle.create('bpmn:ScriptTask', attrs);
    }

    case 'exclusiveGateway':
      return moddle.create('bpmn:ExclusiveGateway', baseAttrs);

    case 'parallelGateway':
      return moddle.create('bpmn:ParallelGateway', baseAttrs);

    case 'inclusiveGateway':
      return moddle.create('bpmn:InclusiveGateway', baseAttrs);

    case 'eventBasedGateway':
      return moddle.create('bpmn:EventBasedGateway', baseAttrs);

    case 'subProcess': {
      const attrs: Record<string, unknown> = {
        ...baseAttrs,
        ...buildContainerChildren(moddle, node, roots),
      };
      if (node.triggeredByEvent === true) {
        attrs.triggeredByEvent = true;
      }
      return moddle.create(
        SUB_PROCESS_LIKE_TAG[node.element ?? 'embedded'],
        attrs,
      );
    }

    case 'callActivity': {
      const isCase = node.calls === 'case';
      const prefix = isCase ? 'operaton:case' : 'operaton:calledElement';
      const attrs: Record<string, unknown> = {
        ...baseAttrs,
        ...(isCase
          ? { 'operaton:caseRef': node.calledElement }
          : { calledElement: node.calledElement }),
        ...tenantAttr(prefix, node.tenantId),
      };
      // The engine has no version-tag lookup for a case, so the call would
      // fail on every run.
      if (
        node.binding !== undefined &&
        !(isCase && node.binding.kind === 'versionTag')
      ) {
        Object.assign(attrs, versionBindingAttrs(prefix, node.binding));
      }
      if (node.mapper !== undefined) {
        attrs[`operaton:${VARIABLE_MAPPING_ATTR_BY_KIND[node.mapper.kind]}`] =
          node.mapper.kind === 'class'
            ? node.mapper.className
            : node.mapper.expression;
      }
      return moddle.create('bpmn:CallActivity', attrs);
    }

    default: {
      const exhaustive: never = node;
      throw new Error(
        `Unhandled FlowElement kind: ${JSON.stringify(exhaustive)}`,
      );
    }
  }
}

export const SERVICE_TASK_LIKE_TAG = {
  service: 'bpmn:ServiceTask',
  send: 'bpmn:SendTask',
  businessRule: 'bpmn:BusinessRuleTask',
} as const;

export const SUB_PROCESS_LIKE_TAG = {
  embedded: 'bpmn:SubProcess',
  transaction: 'bpmn:Transaction',
} as const;

const SUB_PROCESS_LIKE_TAGS = new Set<string>(
  Object.values(SUB_PROCESS_LIKE_TAG),
);

/**
 * `CallActivityLike` in `operaton-moddle.json` must declare both, or
 * `moddle.create` drops the undeclared one without error.
 */
export const VARIABLE_MAPPING_ATTR_BY_KIND: Record<
  CallVariableMapper['kind'],
  string
> = {
  class: 'variableMappingClass',
  delegateExpression: 'variableMappingDelegateExpression',
};

function versionBindingAttrs(
  prefix: string,
  binding: CallableBinding,
): Record<string, unknown> {
  return {
    [`${prefix}Binding`]: binding.kind,
    ...(binding.kind === 'version'
      ? { [`${prefix}Version`]: binding.version }
      : {}),
    ...(binding.kind === 'versionTag'
      ? { [`${prefix}VersionTag`]: binding.versionTag }
      : {}),
  };
}

function tenantAttr(
  prefix: string,
  tenantId: string | undefined,
): Record<string, unknown> {
  return tenantId === undefined ? {} : { [`${prefix}TenantId`]: tenantId };
}

/**
 * `textFormat` stays unset: absent means `text/plain`. moddle orders
 * properties by descriptor, not by spread position.
 */
function documentationChild(
  moddle: BpmnModdleInstance,
  text: string | undefined,
): { documentation?: ModdleElement[] } {
  return text === undefined
    ? {}
    : { documentation: [moddle.create('bpmn:Documentation', { text })] };
}

function flowNodeDocumentation(
  moddle: BpmnModdleInstance,
  node: FlowElement,
): { documentation?: ModdleElement[] } {
  return documentationChild(
    moddle,
    'documentation' in node ? node.documentation : undefined,
  );
}

/**
 * The `name` the export writes on a process or an activity whose IR has none.
 * Events, gateways and handlers get none: their ids are often synthesized
 * and humanize to noise. The printer leaves out a label equal to it, so
 * Operaton stores this name for an original that had none.
 */
export function derivedName(
  node: FlowElement | BpmnProcess,
): string | undefined {
  if (!('kind' in node)) return humanize(node.id);
  if (isGateway(node)) return undefined;
  switch (node.kind) {
    case 'intermediateThrowEvent':
    case 'intermediateCatchEvent':
    case 'boundaryEvent':
    case 'startEvent':
    case 'endEvent':
      return undefined;
    case 'subProcess':
      return node.triggeredByEvent === true ? undefined : humanize(node.id);
    default:
      return humanize(node.id);
  }
}

/** Surfaces without a label slot (`emit`, `await`, `on`) write none. */
function flowNodeName(node: FlowElement): string | undefined {
  switch (node.kind) {
    case 'intermediateThrowEvent':
    case 'intermediateCatchEvent':
      // `BpmnParse` warns when a link catch's name differs from its link name, so
      // both ends carry it.
      return node.eventDefinition.kind === 'link'
        ? node.eventDefinition.linkName
        : undefined;
    case 'boundaryEvent':
      return undefined;
    default:
      return node.name ?? derivedName(node);
  }
}

/**
 * Operaton reads the multi-instance child before the tag dispatch, so one child
 * serves every activity kind.
 */
function loopCharacteristicsAttrs(
  moddle: BpmnModdleInstance,
  node: FlowElement,
): Record<string, unknown> {
  if (!('loop' in node) || !repeats(node.loop)) {
    return {};
  }
  const loop = node.loop;
  const attrs: Record<string, unknown> = {};
  if (loop.sequential === true) {
    attrs.isSequential = true;
  }
  if (loop.collection !== undefined) {
    attrs['operaton:collection'] = loop.collection;
  }
  // The engine reads both into one field; only the data item has room for
  // documentation.
  if (
    loop.elementVariable !== undefined &&
    loop.elementVariableDocumentation !== undefined
  ) {
    attrs.inputDataItem = moddle.create('bpmn:DataInput', {
      name: loop.elementVariable,
      ...documentationChild(moddle, loop.elementVariableDocumentation),
    });
  } else if (loop.elementVariable !== undefined) {
    attrs['operaton:elementVariable'] = loop.elementVariable;
  }
  Object.assign(attrs, bareJobSettingAttrs(moddle, loop));
  if (loop.cardinality !== undefined) {
    attrs.loopCardinality = formalExpression(
      moddle,
      loop.cardinality,
      loop.cardinalityDocumentation,
    );
  }
  if (loop.completionCondition !== undefined) {
    attrs.completionCondition = formalExpression(
      moddle,
      loop.completionCondition,
      loop.completionConditionDocumentation,
    );
  }
  return {
    loopCharacteristics: moddle.create(
      'bpmn:MultiInstanceLoopCharacteristics',
      attrs,
    ),
  };
}

/** One writer for the two owners Operaton opens a form on. */
function formReferenceAttrs(node: FormReference): Record<string, unknown> {
  return {
    ...(node.formKey !== undefined ? { 'operaton:formKey': node.formKey } : {}),
    ...(node.formRef !== undefined
      ? {
          'operaton:formRef': node.formRef.key,
          ...(node.formRef.binding === undefined
            ? {}
            : versionBindingAttrs('operaton:formRef', node.formRef.binding)),
          ...(node.formRef.version === undefined
            ? {}
            : { 'operaton:formRefVersion': node.formRef.version }),
        }
      : {}),
  };
}

function jobSettingAttrs(node: JobSettings): Record<string, unknown> {
  const attrs: Record<string, unknown> = {};
  for (const key of ENGINE_KEYS) {
    if (key === 'retryCycle' || node[key] === undefined) continue;
    attrs[`operaton:${key}`] = node[key];
  }
  return attrs;
}

function retryCycleElement(
  moddle: BpmnModdleInstance,
  node: JobSettings,
): ModdleElement | undefined {
  return node.retryCycle === undefined
    ? undefined
    : moddle.create('operaton:FailedJobRetryTimeCycle', {
        body: node.retryCycle,
      });
}

/** For a loop element, which carries no other extension group. */
function bareJobSettingAttrs(
  moddle: BpmnModdleInstance,
  node: JobSettings,
): Record<string, unknown> {
  const attrs = jobSettingAttrs(node);
  const retryCycle = retryCycleElement(moddle, node);
  if (retryCycle !== undefined) {
    attrs.extensionElements = moddle.create('bpmn:ExtensionElements', {
      values: [retryCycle],
    });
  }
  return attrs;
}

function engineSettingAttrs(
  moddle: BpmnModdleInstance,
  node: FlowElement,
  roots: RootElementIndex,
): Record<string, unknown> {
  const attrs = jobSettingAttrs(node);
  const extensionElements = buildExtensionElements(moddle, node, roots);
  if (extensionElements !== undefined) {
    attrs.extensionElements = extensionElements;
  }
  return attrs;
}

/**
 * One assembler, so a node with two groups cannot have one overwrite the
 * other. Fixed order keeps output byte-stable; nothing contributed writes no
 * empty wrapper.
 */
function buildExtensionElements(
  moddle: BpmnModdleInstance,
  node: FlowElement,
  roots: RootElementIndex,
): ModdleElement | undefined {
  const values: ModdleElement[] = [];
  // Fields and a connector configure the implementation, so they precede the
  // io block. A thrown message's fields sit on its definition instead.
  if (node.kind === 'serviceTask') {
    for (const field of codeBindingFields(node.binding)) {
      values.push(buildField(moddle, field));
    }
    if (node.binding.kind === 'connector') {
      values.push(buildConnector(moddle, node.binding));
    }
  }
  const inputOutput = buildInputOutput(moddle, node);
  if (inputOutput !== undefined) {
    values.push(inputOutput);
  }
  if (node.kind === 'serviceTask' && node.binding.kind === 'external') {
    if (node.binding.properties !== undefined) {
      values.push(buildProperties(moddle, node.binding.properties, 'name'));
    }
    for (const mapping of node.binding.errorMappings ?? []) {
      values.push(buildErrorMappingDefinition(moddle, mapping, roots));
    }
  }
  if ('formFields' in node && node.formFields !== undefined) {
    values.push(buildFormData(moddle, node.formFields));
  }
  if ('formProperties' in node) {
    values.push(...buildFormProperties(moddle, node.formProperties ?? []));
  }
  if (node.kind === 'callActivity') {
    values.push(...buildCallExtensionValues(moddle, node));
  }
  values.push(
    ...buildExecutionListeners(moddle, node.executionListeners ?? [], roots),
  );
  if (node.kind === 'userTask') {
    // `BpmnParse.parseTimeoutTaskListener` refuses a timeout listener without an
    // id, so each gets one minted; the importer drops it again.
    let timeouts = 0;
    for (const listener of node.taskListeners ?? []) {
      let id: string | undefined;
      if (listener.event === 'timeout') {
        timeouts += 1;
        id = claimId(`${node.id}_timeout_${timeouts}`, roots.taken);
      }
      values.push(
        buildListener(moddle, 'operaton:TaskListener', listener, roots, id),
      );
    }
  }
  const retryCycle = retryCycleElement(moddle, node);
  if (retryCycle !== undefined) {
    values.push(retryCycle);
  }
  return values.length > 0
    ? moddle.create('bpmn:ExtensionElements', { values })
    : undefined;
}

function buildExecutionListeners(
  moddle: BpmnModdleInstance,
  listeners: ExecutionListener[],
  roots: RootElementIndex,
): ModdleElement[] {
  return listeners.map((listener) =>
    buildListener(moddle, 'operaton:ExecutionListener', listener, roots),
  );
}

function buildConnector(
  moddle: BpmnModdleInstance,
  binding: ConnectorBinding,
): ModdleElement {
  const inputOutput = buildInputOutput(moddle, binding);
  return moddle.create('operaton:Connector', {
    connectorId: binding.connectorId,
    ...(inputOutput === undefined ? {} : { inputOutput }),
  });
}

/** An empty direction still writes its list; only both absent drops the block. */
function buildInputOutput(
  moddle: BpmnModdleInstance,
  node: FlowElement | ConnectorBinding,
): ModdleElement | undefined {
  const inputs = 'inputParameters' in node ? node.inputParameters : undefined;
  const outputs =
    'outputParameters' in node ? node.outputParameters : undefined;
  if (inputs === undefined && outputs === undefined) {
    return undefined;
  }
  const attrs: Record<string, unknown> = {};
  if (inputs !== undefined) {
    attrs.inputParameters = inputs.map((parameter) =>
      buildIoParameter(moddle, 'operaton:InputParameter', parameter),
    );
  }
  if (outputs !== undefined) {
    attrs.outputParameters = outputs.map((parameter) =>
      buildIoParameter(moddle, 'operaton:OutputParameter', parameter),
    );
  }
  return moddle.create('operaton:InputOutput', attrs);
}

function buildIoParameter(
  moddle: BpmnModdleInstance,
  type: 'operaton:InputParameter' | 'operaton:OutputParameter',
  parameter: IoParameter,
): ModdleElement {
  return moddle.create(type, {
    name: parameter.name,
    ...ioValueAttrs(moddle, parameter.value),
  });
}

function ioValueAttrs(
  moddle: BpmnModdleInstance,
  value: IoValue,
): Record<string, unknown> {
  return value.kind === 'text'
    ? { value: value.text }
    : { definitions: [buildIoValueElement(moddle, value)] };
}

function buildIoValueElement(
  moddle: BpmnModdleInstance,
  value: IoValue,
): ModdleElement {
  switch (value.kind) {
    case 'text':
      return moddle.create('operaton:Value', { value: value.text });
    case 'script':
      return buildScript(moddle, value);
    case 'list':
      return moddle.create('operaton:List', {
        items: value.items.map((item) => buildIoValueElement(moddle, item)),
      });
    case 'map':
      return moddle.create('operaton:Map', {
        entries: value.entries.map((entry) =>
          moddle.create('operaton:Entry', {
            key: entry.key,
            ...ioValueAttrs(moddle, entry.value),
          }),
        ),
      });
    default: {
      const exhaustive: never = value;
      throw new Error(`Unhandled IoValue kind: ${JSON.stringify(exhaustive)}`);
    }
  }
}

function codeBindingFields(
  binding: ServiceTaskBinding | ListenerBinding,
): FieldInjection[] {
  return carriesFields(binding) ? (binding.fields ?? []) : [];
}

/**
 * `stringValue` is injected verbatim; `expression` (a value holding `${` or
 * `#{` without `literal`) is evaluated per instantiation, text around the
 * template included, and serializes as a child.
 */
function buildField(
  moddle: BpmnModdleInstance,
  field: FieldInjection,
): ModdleElement {
  return moddle.create('operaton:Field', {
    name: field.name,
    ...(field.literal !== true && EXPRESSION_ANYWHERE.test(field.value)
      ? { expression: field.value }
      : { stringValue: field.value }),
  });
}

function buildListener(
  moddle: BpmnModdleInstance,
  type: 'operaton:ExecutionListener' | 'operaton:TaskListener',
  listener: { event: string; binding: ListenerBinding } | TaskListener,
  roots: RootElementIndex,
  id?: string,
): ModdleElement {
  const fields = codeBindingFields(listener.binding);
  const attrs: Record<string, unknown> = {
    ...(id !== undefined ? { id } : {}),
    event: listener.event,
    ...listenerBindingAttrs(moddle, listener.binding),
    ...(fields.length > 0
      ? { fields: fields.map((field) => buildField(moddle, field)) }
      : {}),
  };
  if ('timer' in listener && listener.timer !== undefined) {
    attrs.eventDefinitions = [
      buildEventDefinition(moddle, listener.timer, roots),
    ];
  }
  return moddle.create(type, attrs);
}

/**
 * Unprefixed: the listener element is already `operaton:`-qualified, unlike
 * the same names on `bpmn:serviceTask`.
 */
function listenerBindingAttrs(
  moddle: BpmnModdleInstance,
  binding: ListenerBinding,
): Record<string, unknown> {
  switch (binding.kind) {
    case 'class':
      return { class: binding.className };
    case 'expression':
      return { expression: binding.expression };
    case 'delegateExpression':
      return { delegateExpression: binding.expression };
    case 'script':
      return { script: buildScript(moddle, binding) };
  }
}

function buildScript(
  moddle: BpmnModdleInstance,
  value: ScriptValue,
): ModdleElement {
  return moddle.create('operaton:Script', {
    scriptFormat: value.format,
    resource: value.resource,
    value: scriptBody(value),
  });
}

/** A path makes the engine ignore the body, so an empty one beside it is left out. */
function scriptBody(source: ScriptSource): string | undefined {
  return source.code === '' && source.resource !== undefined
    ? undefined
    : source.code;
}

export const FORM_FIELD_TYPE_TO_OPERATON: Record<FormFieldType, string> = {
  string: 'string',
  number: 'long',
  boolean: 'boolean',
  date: 'date',
  enum: 'enum',
};

function buildFormData(
  moddle: BpmnModdleInstance,
  formFields: FormField[],
): ModdleElement {
  const fields = formFields.map((field) =>
    moddle.create('operaton:FormField', {
      id: field.id,
      type: FORM_FIELD_TYPE_TO_OPERATON[field.type],
      ...(field.label !== undefined ? { label: field.label } : {}),
      ...(field.defaultValue !== undefined
        ? { defaultValue: field.defaultValue }
        : {}),
      ...(field.datePattern !== undefined
        ? { datePattern: field.datePattern }
        : {}),
      ...(field.properties !== undefined
        ? { properties: buildProperties(moddle, field.properties, 'id') }
        : {}),
      ...(field.constraints !== undefined
        ? {
            validation: moddle.create('operaton:Validation', {
              constraints: field.constraints.map((constraint) =>
                buildConstraint(moddle, constraint),
              ),
            }),
          }
        : {}),
      ...(field.values !== undefined
        ? {
            values: field.values.map((value) =>
              moddle.create('operaton:Value', {
                id: value.id,
                ...(value.label !== undefined ? { name: value.label } : {}),
              }),
            ),
          }
        : {}),
    }),
  );
  const businessKey = formFields.find((field) => field.businessKey === true);
  return moddle.create('operaton:FormData', {
    ...(businessKey !== undefined ? { businessKey: businessKey.id } : {}),
    fields,
  });
}

/** Each flag is written as `true` or `false`, the one spelling of the engine's ten. */
function buildFormProperties(
  moddle: BpmnModdleInstance,
  formProperties: readonly FormProperty[],
): ModdleElement[] {
  const text = (value: string | boolean | undefined): string | undefined =>
    value === undefined ? undefined : String(value);
  return formProperties.map((property) =>
    moddle.create('operaton:FormProperty', {
      id: property.id,
      name: property.name,
      type:
        property.type === undefined
          ? undefined
          : FORM_FIELD_TYPE_TO_OPERATON[property.type],
      required: text(property.required),
      readable: text(property.readable),
      writable: text(property.writable),
      variable: property.variable,
      expression: property.expression,
      datePattern: property.datePattern,
      default: property.defaultValue,
      values: (property.values ?? []).map((value) =>
        moddle.create('operaton:Value', { id: value.id, name: value.label }),
      ),
    }),
  );
}

/** `BpmnParse.parseProperty` reads `name`; `string` is the engine's default type, so it writes none. */
function buildPropertyDeclaration(
  moddle: BpmnModdleInstance,
  declaration: VariableDeclaration,
): ModdleElement {
  const settings = Object.fromEntries(
    VARIABLE_DECLARATION_ATTRIBUTE_KEYS.filter(
      (key) => declaration[key] !== undefined,
    ).map((key) => [`operaton:${key}`, declaration[key]]),
  );
  return moddle.create('bpmn:Property', {
    ...(declaration.id === undefined ? {} : { id: declaration.id }),
    name: declaration.name,
    ...(declaration.type === 'string'
      ? {}
      : { 'operaton:type': declaration.type }),
    ...settings,
  });
}

/**
 * Form field properties are keyed by `id`, task properties by `name`
 * (`DefaultFormHandler` vs `BpmnParseUtil`).
 */
function buildProperties(
  moddle: BpmnModdleInstance,
  properties: ExtensionProperty[],
  keyAttr: 'id' | 'name',
): ModdleElement {
  return moddle.create('operaton:Properties', {
    values: properties.map((property) =>
      moddle.create('operaton:Property', {
        [keyAttr]: property.key,
        value: property.value,
      }),
    ),
  });
}

/**
 * Read only by `ExternalTaskEntity.evaluateThrowBpmnError`, which raises the
 * code when `expression` holds on a reported failure or on completion.
 */
function buildErrorMappingDefinition(
  moddle: BpmnModdleInstance,
  mapping: ErrorMapping,
  roots: RootElementIndex,
): ModdleElement {
  return moddle.create('operaton:ErrorEventDefinition', {
    errorRef: roots.errorByCode.get(mapping.errorCode),
    expression: mapping.condition,
  });
}

function buildConstraint(
  moddle: BpmnModdleInstance,
  constraint: FormFieldConstraint,
): ModdleElement {
  return moddle.create('operaton:Constraint', {
    name: constraint.name,
    ...(constraint.config !== undefined ? { config: constraint.config } : {}),
  });
}

/** A thrown signal's payload takes the call activity's `in` forms and order. */
function buildCallExtensionValues(
  moddle: BpmnModdleInstance,
  node: Pick<CallActivity, 'businessKey' | 'inMappings' | 'outMappings'>,
): ModdleElement[] {
  const values: ModdleElement[] = [];
  if (node.businessKey !== undefined) {
    values.push(
      moddle.create('operaton:In', { businessKey: node.businessKey }),
    );
  }
  for (const mapping of node.inMappings ?? []) {
    values.push(moddle.create('operaton:In', callMappingAttrs(mapping)));
  }
  for (const mapping of node.outMappings ?? []) {
    values.push(moddle.create('operaton:Out', callMappingAttrs(mapping)));
  }
  return values;
}

function callMappingAttrs(
  mapping: CallVariableMapping,
): Record<string, unknown> {
  const local = mapping.local === true ? { local: true } : {};
  switch (mapping.kind) {
    case 'all':
      return { variables: 'all', ...local };
    case 'variable':
      return { source: mapping.source, target: mapping.target, ...local };
    case 'expression':
      return {
        sourceExpression: mapping.sourceExpression,
        target: mapping.target,
        ...local,
      };
  }
}

/**
 * `${amount > 1000}` -> `amount > 1000`; a script's code, or the path it is
 * loaded from. The importer applies the same rule to a flow's `name`.
 */
export function conditionLabel(condition: ConditionValue): string {
  return typeof condition === 'string'
    ? condition.replace(/^\$\{([\s\S]*)\}$/, '$1')
    : conditionSource(condition).trim();
}

/** bpmn-moddle escapes the condition body itself. */
function createSequenceFlow(
  moddle: BpmnModdleInstance,
  flow: SequenceFlow,
  flowNodeById: Map<string, ModdleElement>,
  roots: RootElementIndex,
): ModdleElement {
  const attrs: Record<string, unknown> = {
    id: flow.id,
    sourceRef: requireById(flowNodeById, flow.sourceRef),
    targetRef: requireById(flowNodeById, flow.targetRef),
  };
  if (flow.takeListeners !== undefined) {
    attrs.extensionElements = moddle.create('bpmn:ExtensionElements', {
      values: flow.takeListeners.map((binding) =>
        buildListener(
          moddle,
          'operaton:ExecutionListener',
          { event: FLOW_LISTENER_EVENT, binding },
          roots,
        ),
      ),
    });
  }
  if (flow.conditionExpression !== undefined) {
    // Viewers render `name`, not the condition, so the label makes routing readable.
    attrs.name = conditionLabel(flow.conditionExpression);
    attrs.conditionExpression = conditionExpression(
      moddle,
      flow.conditionExpression,
      flow.conditionDocumentation,
    );
  }
  return moddle.create('bpmn:SequenceFlow', attrs);
}

/** MIWG requires these children and bpmn-moddle does not derive them. */
function attachIncomingOutgoing(
  container: FlowContainer,
  flowNodeById: Map<string, ModdleElement>,
  sequenceFlowById: Map<string, ModdleElement>,
): void {
  for (const node of flowNodeById.values()) {
    node.incoming = [];
    node.outgoing = [];
  }

  for (const flow of container.sequenceFlows) {
    const flowModdle = requireById(sequenceFlowById, flow.id);
    requireById(flowNodeById, flow.sourceRef).outgoing.push(flowModdle);
    requireById(flowNodeById, flow.targetRef).incoming.push(flowModdle);
  }
}

/** `bpmn:default` holds a moddle reference, not the raw id. */
function attachDefaultFlows(
  container: FlowContainer,
  flowNodeById: Map<string, ModdleElement>,
  sequenceFlowById: Map<string, ModdleElement>,
): void {
  for (const node of container.flowElements) {
    const defaultFlowId =
      'defaultFlowId' in node ? node.defaultFlowId : undefined;
    if (defaultFlowId === undefined) continue;
    if ('loop' in node && repeats(node.loop)) {
      throw new Error(
        `${node.kind} "${node.id}" is repeated and declares default flow "${defaultFlowId}", which the engine can never take.`,
      );
    }
    const owner = requireById(flowNodeById, node.id);
    const defaultFlow = sequenceFlowById.get(defaultFlowId);
    if (defaultFlow === undefined) {
      throw new Error(
        `${node.kind} "${node.id}" declares default flow "${defaultFlowId}" that does not exist.`,
      );
    }
    owner.default = defaultFlow;
  }
}

/** `attachedToRef` holds a moddle reference; a missing host is an internal bug. */
function attachBoundaryHosts(
  container: FlowContainer,
  flowNodeById: Map<string, ModdleElement>,
): void {
  for (const node of container.flowElements) {
    if (node.kind !== 'boundaryEvent') continue;
    const boundaryElement = requireById(flowNodeById, node.id);
    const host = flowNodeById.get(node.attachedToRef);
    if (host === undefined) {
      throw new Error(
        `BoundaryEvent "${node.id}" is attached to "${node.attachedToRef}", which is not a flow element of this container.`,
      );
    }
    boundaryElement.attachedToRef = host;
  }
}

/**
 * Operaton pairs a compensation boundary with its handler only through an
 * association, and parses `isForCompensation` activities after every flow, so
 * a handler with a sequence flow fails deployment. The association sits beside
 * the boundary: for a repeated host, only there does the engine parse the
 * handler into the repetition.
 */
function pairCompensationHandlers(
  moddle: BpmnModdleInstance,
  container: FlowContainer,
  flowNodeById: Map<string, ModdleElement>,
  taken: Set<string>,
): ModdleElement[] {
  const associations: ModdleElement[] = [];
  for (const node of container.flowElements) {
    if (node.kind !== 'boundaryEvent' || node.compensationHandler === undefined)
      continue;
    const handlerId = node.compensationHandler;
    const handler = container.flowElements.find((el) => el.id === handlerId);
    if (handler === undefined || !isActivity(handler)) {
      throw new Error(
        `BoundaryEvent "${node.id}" refers to compensation handler "${handlerId}", which is not an activity of this container.`,
      );
    }
    const flow = container.sequenceFlows.find(
      (f) => f.sourceRef === handlerId || f.targetRef === handlerId,
    );
    if (flow !== undefined) {
      throw new Error(
        `Compensation handler "${handlerId}" has sequence flow "${flow.id}", which the engine refuses.`,
      );
    }
    const handlerElement = requireById(flowNodeById, handlerId);
    handlerElement.isForCompensation = true;
    associations.push(
      moddle.create('bpmn:Association', {
        id: claimId(`Association_${node.id}`, taken),
        associationDirection: 'One',
        sourceRef: requireById(flowNodeById, node.id),
        targetRef: handlerElement,
      }),
    );
  }
  return associations;
}

/** The kinds `BpmnParse` can mark `isForCompensation`: tasks, sub-processes and calls. */
function isActivity(node: FlowElement): boolean {
  if (isGateway(node)) return false;
  switch (node.kind) {
    case 'startEvent':
    case 'endEvent':
    case 'intermediateThrowEvent':
    case 'intermediateCatchEvent':
    case 'boundaryEvent':
      return false;
    case 'subProcess':
      return node.triggeredByEvent !== true;
    default:
      return true;
  }
}

function requireById<T>(map: Map<string, T>, id: string): T {
  const value = map.get(id);
  if (value === undefined) {
    throw new Error(
      `Internal error: no moddle element registered for id "${id}".`,
    );
  }
  return value;
}
