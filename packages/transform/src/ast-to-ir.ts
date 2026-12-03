/**
 * Synthesized ids are seeded by a structural coordinate `<X>` (the statement's
 * static position in the block tree, never a traversal counter), so lowering
 * `irToDsl` output again yields identical ids. A sub-process body is rooted at
 * its coordinate, not its name: gateway ids skip `resolveCollision`, so a
 * sub-process named like a coordinate could otherwise duplicate one. The
 * validator's reserved `Gateway_..._split` pattern relies on that too: it is
 * end-anchored, so a `_2` collision suffix would slip past it.
 *
 * Throws only on a program the validator rejects.
 */

import { AstUtils } from 'langium';
import {
  isStartEvent,
  isEndEvent,
  isUserTask,
  isServiceTask,
  isScriptTask,
  isGenericTask,
  isSendTask,
  isReceiveTask,
  isBusinessRuleTask,
  isIfStatement,
  isWhileStatement,
  isDoWhileStatement,
  isParallelStatement,
  isRaceStatement,
  isGotoStatement,
  isStopStatement,
  isSubProcess,
  isCallActivity,
  isOnHandler,
  isThrowStatement,
  isEmitStatement,
  isIntermediateCatchEvent,
  isCodeDecl,
  isLiteralString,
  isRawExpr,
  isLiteralBool,
  isLiteralNull,
  isLiteralInt,
  isLiteralDecimal,
  isVarRef,
  isListLiteral,
  isMapLiteral,
  isScriptLiteral,
  integerLiteralText,
  renderExpression,
  formatPlainWordList,
  splitFencedScript,
  CALL_BINDING_VALUES,
  CALL_MAPPER_KEY_BY_KIND,
  BUSINESS_KEY_FIELD_KEY,
  CATCH_TRIGGERS,
  CONNECTOR_BINDING_KEY,
  DATE_PATTERN_KEY,
  DECISION_RESULT_MAPPINGS,
  EMIT_TRIGGERS,
  END_TRIGGERS,
  ERROR_MAPPING_HEAD,
  EXECUTION_LISTENER_EVENTS,
  EXPRESSION_OPEN,
  FLOW_LISTENER_EVENT,
  gatewayStatementRuleOf,
  headListenersOf,
  FIELD_DIRECTION,
  FORM_FIELD_TYPES,
  FORM_PROPERTIES_WORD,
  FORM_PROPERTY_UNTYPED,
  INPUT_DIRECTION,
  isFormConstraintName,
  ON_TRIGGERS,
  OUTPUT_DIRECTION,
  PROPERTY_DIRECTION,
  REQUEST_DIRECTION,
  RESPONSE_DIRECTION,
  START_TRIGGERS,
  STARTABLE_KEY,
  TASK_PRIORITY_KEY,
  TENANT_KEY,
  TYPE_BINDING_KEY,
  TYPE_BINDING_VALUES,
  VERSION_TAG_KEY,
  CALL_TARGET_KEYS,
  caughtBindingsOf,
  declaredCodeOf,
  settingsOf,
  hasFlag,
  payloadTextOf,
  timerPayloadOf,
  conditionPayloadOf,
  payloadItemOf,
  joinSettingKey,
  runSettingKey,
  TASK_LISTENER_EVENTS,
  THROW_TRIGGERS,
  TIMER_PARTICLE_BY_KIND,
  type TimerKind,
  isNamedStatement,
  DOCUMENTATION_KEY,
  VALUE_DOCUMENTATION_KEYS,
  EXPRESSION_ANYWHERE,
  HISTORY_TIME_TO_LIVE,
  HISTORY_TIME_TO_LIVE_NONE,
  LABEL_KEY,
  VARIABLE_DECLARATION_KEYS,
  VARIABLE_EVENTS_KEY,
  VARIABLE_NAME_KEY,
  VAR_TYPES,
} from '@bpmn-script/language';
import type {
  Model,
  Process,
  Statement,
  Block,
  Expr,
  ConditionValue as AstConditionValue,
  StartEvent as AstStartEvent,
  EndEvent as AstEndEvent,
  UserTask as AstUserTask,
  ServiceTask as AstServiceTask,
  ScriptSourceNode,
  ScriptTask as AstScriptTask,
  GenericTask as AstGenericTask,
  SendTask as AstSendTask,
  ReceiveTask as AstReceiveTask,
  BusinessRuleTask as AstBusinessRuleTask,
  IfStatement,
  WhileStatement,
  DoWhileStatement,
  ParallelStatement,
  RaceStatement,
  RaceBranch,
  StepRoutes,
  GotoStatement,
  SubProcess as AstSubProcess,
  CallActivity as AstCallActivity,
  OnHandler,
  ThrowStatement,
  EmitStatement,
  IntermediateCatchEvent,
  VariableMapping,
  ParenItem,
  Setting,
  IoParameter as AstIoParameter,
  IoValue as AstIoValue,
  Listener as AstListener,
  FormField as AstFormField,
  ErrorMapping as AstErrorMapping,
  VarDecl,
  VarType,
} from '@bpmn-script/language';
import type {
  BpmnDocument,
  BpmnProcess,
  Activity,
  CallableBinding,
  CallVariableMapper,
  CallVariableMapping,
  CatchEventDefinition,
  CodeBinding,
  ConnectorBinding,
  EmitEventDefinition,
  EndEventDefinition,
  ConditionValue,
  EngineAttributes,
  ErrorMapping as IrErrorMapping,
  EventDefinition,
  ExecutionListener,
  ExtensionProperty,
  FieldInjection,
  FlowContainer,
  FlowElement,
  FormConstraintName,
  FormField,
  FormFieldConstraint,
  FormFieldType,
  FormFieldValue,
  FormProperty,
  FormReference,
  IoMapped,
  IoParameter,
  IoValue,
  JobSettings,
  Named,
  Repeatable,
  SequenceFlow as IrSequenceFlow,
  ListenerBinding,
  ServiceTask as IrServiceTask,
  ScriptSource,
  ServiceTaskBinding,
  StartEvent as IrStartEvent,
  BoundaryEvent as IrBoundaryEvent,
  TaskListener,
  VariableDeclaration,
  VersionBinding,
} from './ir/types.js';
import {
  carriesFields,
  eventIdentities,
  ioMapped,
  jobSettings,
  splitTimerJobSettings,
} from './ir/types.js';
import {
  makeGatewaySplitId,
  makeGatewayJoinId,
  makeGatewayForkId,
  makeGatewayRaceId,
  makeGatewayLoopId,
  makeDefaultFlowId,
  makeSequenceFlowId,
  makeStartEventId,
  makeEndEventId,
  makeThrowEventId,
  makeEventSubProcessId,
  makeBoundaryEventId,
  makeIntermediateCatchEventId,
  claimDeclarationName,
  claimId,
} from './synthesize-ids.js';

/**
 * A flow still waiting for its target: its source and the properties it was
 * given. Its id is minted once the target is known, unless it is a gateway's
 * reserved default.
 */
interface OpenEnd {
  source: string;
  flowId?: string;
  attrs?: Partial<FlowCondition> & Pick<IrSequenceFlow, 'takeListeners'>;
  /** The branch of a step's routes it leaves through, which fixes its place among them. */
  rank?: number;
}

/**
 * A `null` `exit` with no `open` ends suppresses both the implicit flow to the
 * next sibling and the join/end continuation.
 */
interface Frontier {
  /** `null` for an empty block, whose caller routes to the join. */
  entry: string | null;
  exit: string | null;
  /**
   * A gateway's reserved default flow id for the fall-through out of `exit`;
   * only set beside a non-null `exit`.
   */
  exitFlowId?: string;
  /**
   * Flows beyond `exit` that continue into whatever follows: the routes on a
   * step, and the one flow left into a join that was not drawn.
   */
  open?: OpenEnd[];
  /**
   * Starts beyond `exit` still waiting for a step; a container body routes them
   * to its end.
   */
  waitingStarts?: string[];
}

/**
 * `taken` is shared document-wide and seeded with every authored name.
 * `takeBySource` holds a member block's take lines under the element whose
 * outgoing flow runs them; it is shared per process, since an event
 * sub-process's start sits in a nested container. `stops` counts the `stop`
 * statements lowered in this container. `routeRank` holds the branch index of
 * each flow of a step's routes, by flow id.
 */
interface Builder {
  readonly flowElements: FlowElement[];
  readonly sequenceFlows: IrSequenceFlow[];
  readonly taken: Set<string>;
  readonly takeBySource: Map<string, ListenerBinding[]>;
  readonly routeRank: Map<string, number>;
  /** The parallel forks of this container, which take one incoming flow each. */
  readonly parallelForks: FlowElement[];
  stops: number;
}

function nestedBuilder(parent: Builder): Builder {
  return {
    flowElements: [],
    sequenceFlows: [],
    taken: parent.taken,
    takeBySource: parent.takeBySource,
    routeRank: parent.routeRank,
    parallelForks: [],
    stops: 0,
  };
}

/**
 * Lowers every `process` block in order. Ids claimed beside the authored
 * names (flows, implicit starts and ends, boundaries) share one set across
 * the file, since `Flow_a_b_c` can join `a_b` to `c` in one process and `a`
 * to `b_c` in another. The process names seed it as well, so source the
 * validator refuses for a reserved process name still lowers to unique ids.
 */
export function astToIr(model: Model): BpmnDocument {
  const [first, ...rest] = model.processes;
  if (!first) {
    throw new Error('astToIr: the model contains no process definitions.');
  }
  const taken = new Set([
    ...model.processes.flatMap((process) => process.name ?? []),
    ...model.processes.flatMap(collectNamedIds),
  ]);
  return [
    lowerProcess(first, taken),
    ...rest.map((process) => lowerProcess(process, taken)),
  ];
}

function lowerProcess(process: Process, taken: Set<string>): BpmnProcess {
  const builder: Builder = {
    flowElements: [],
    sequenceFlows: [],
    taken,
    takeBySource: new Map(),
    routeRank: new Map(),
    parallelForks: [],
    stops: 0,
  };

  lowerContainerBody(builder, process.body, process.name, process.name);
  attachTakeListeners(builder, builder.takeBySource);

  const settings = settingsOf(process.items);
  const { errorCodes, escalationCodes } = eventIdentities({
    id: process.name,
    flowElements: builder.flowElements,
    sequenceFlows: builder.sequenceFlows,
  });
  const { errorDecls, escalationDecls } = collectCodeDecls(
    process,
    errorCodes,
    escalationCodes,
  );

  return {
    id: process.name,
    ...namedAttrs(process),
    isExecutable: true,
    ...defined({ versionTag: attrValue(settings, VERSION_TAG_KEY) }),
    ...defined({
      historyTimeToLive: historyTimeToLive(settings),
      candidateStarterUsers: attrValue(settings, 'candidateStarterUsers'),
      candidateStarterGroups: attrValue(settings, 'candidateStarterGroups'),
      isStartableInTasklist: boolAttrValue(settings, STARTABLE_KEY),
      jobPriority: numericOrElAttrValue(settings, 'jobPriority'),
      taskPriority: numericOrElAttrValue(settings, TASK_PRIORITY_KEY),
      executionListeners: readExecutionListeners(process.listeners),
    }),
    flowElements: builder.flowElements,
    sequenceFlows: builder.sequenceFlows,
    ...(errorDecls.length > 0 ? { errorDecls } : {}),
    ...(escalationDecls.length > 0 ? { escalationDecls } : {}),
  };
}

/** Only the bare word `none` sets none; a quoted "none" is text the validator refuses. */
function historyTimeToLive(settings: Setting[]): string | undefined {
  const attr = settings.find((a) => a.key === 'historyTimeToLive');
  if (attr === undefined) return HISTORY_TIME_TO_LIVE;
  return bareWord(attr.value) === HISTORY_TIME_TO_LIVE_NONE
    ? undefined
    : exprText(attr.value);
}

type CodeDecls = Required<Pick<BpmnProcess, 'errorDecls' | 'escalationDecls'>>;

interface DeclaredCode {
  name?: string;
  code: string;
  message?: string;
}

/**
 * Every used code in first-use order, then unused declarations in source
 * order: the order `irToXml` writes roots and `xmlToIr` reads them back. An
 * undeclared code still gets a declaration, since a use site refers to one by
 * name.
 */
function collectCodeDecls(
  process: Process,
  usedErrorCodes: ReadonlySet<string>,
  usedEscalationCodes: ReadonlySet<string>,
): CodeDecls {
  const errors = new Map<string, DeclaredCode>();
  const escalations = new Map<string, DeclaredCode>();
  for (const decl of process.decls) {
    if (!isCodeDecl(decl)) continue;
    const into =
      decl.kind === 'error'
        ? errors
        : decl.kind === 'escalation'
          ? escalations
          : undefined;
    const code = declaredCodeOf(decl);
    if (into === undefined || code === undefined || into.has(code)) continue;
    into.set(code, {
      name: decl.name,
      code,
      message: declaredMessage(decl.items),
    });
  }

  const canonical = (
    used: ReadonlySet<string>,
    from: Map<string, DeclaredCode>,
  ): DeclaredCode[] => [
    ...[...used].map((code) => from.get(code) ?? { code }),
    ...[...from.values()].filter((d) => !used.has(d.code)),
  ];

  // A use site resolves error and escalation names in one scope.
  const taken = new Set<string>();
  const errorDecls = canonical(usedErrorCodes, errors).map((d) => ({
    name: claimDeclarationName(d.code, taken, d.name),
    code: d.code,
    ...defined({ message: d.message }),
  }));
  const escalationDecls = canonical(usedEscalationCodes, escalations).map(
    (d) => ({
      name: claimDeclarationName(d.code, taken, d.name),
      code: d.code,
    }),
  );
  return { errorDecls, escalationDecls };
}

function lowerContainerBody(
  builder: Builder,
  statements: Statement[],
  coord: string,
  containerId: string,
): void {
  const body = lowerBlock(builder, statements, coord);

  if (body.entry !== null) {
    const firstIsExplicitStart =
      statements.length > 0 && isStartEvent(statements[0]!);
    if (!firstIsExplicitStart) {
      const startId = makeStartEventId(containerId, builder.taken);
      builder.flowElements.unshift({ kind: 'startEvent', id: startId });
      addFlow(builder, startId, body.entry);
    }
  }

  if (fallsThrough(body)) {
    // Never an authored `end` or `stop`: those report no exit.
    const endId = makeEndEventId(containerId, builder.taken);
    builder.flowElements.push({ kind: 'endEvent', id: endId });
    connectExits(builder, body, endId);
    for (const start of body.waitingStarts ?? []) {
      addFlow(builder, start, endId);
    }
  } else if (body.entry === null) {
    // Empty, or only `on` handlers.
    const startId = makeStartEventId(containerId, builder.taken);
    const endId = makeEndEventId(containerId, builder.taken);
    builder.flowElements.unshift({ kind: 'startEvent', id: startId });
    builder.flowElements.push({ kind: 'endEvent', id: endId });
    addFlow(builder, startId, endId);
  }
  mergeBeforeParallelForks(builder);
}

/**
 * After a `null` exit later statements are still lowered (they may be jump
 * targets), but no implicit flow bridges the gap. A `start` takes no incoming
 * flow and does not consume the waiting exit, so back-to-back starts all enter
 * the next step. A `stop` writes no element: the step before it keeps no
 * outgoing flow, which the engine ends like a path at an end event. A branch's
 * `coord` carries its segment (`<X>_t`, `<X>_e`, `<X>_b<i>`); each statement's
 * coordinate appends its index.
 */
function lowerBlock(
  builder: Builder,
  statements: Statement[],
  coord: string,
): Frontier {
  let entry: string | null = null;
  let exit: string | null = null;
  let exitFlowId: string | undefined;
  let open: OpenEnd[] = [];
  let waitingStarts: string[] = [];

  statements.forEach((stmt, index) => {
    const x = `${coord}_${index}`;
    if (isOnHandler(stmt)) {
      if (stmt.host !== undefined) {
        // As in `lowerGoto`, `$refText` survives an unresolved host. A named
        // handler hosts through its own id.
        const target = stmt.host.ref;
        const hostId =
          target !== undefined && isOnHandler(target) && target.name
            ? target.name
            : stmt.host.$refText;
        lowerBoundaryHandler(builder, stmt, hostId, x);
      } else {
        lowerOnHandler(builder, stmt, x);
      }
      return;
    }
    if (isStopStatement(stmt)) {
      builder.stops += 1;
      exit = null;
      exitFlowId = undefined;
      open = [];
      waitingStarts = [];
      return;
    }

    const frontier = lowerStatement(builder, stmt, x);
    const stmtEntry = frontier.entry!;
    // A gateway statement's member block holds its gateways' listeners.
    if (gatewayStatementRuleOf(stmt) === undefined && 'listeners' in stmt) {
      registerTake(builder, stmtEntry, stmt.listeners);
    }

    if (entry === null) {
      entry = stmtEntry;
    }
    if (isStartEvent(stmt)) {
      if (exit === null) {
        exit = stmtEntry;
      } else {
        waitingStarts.push(stmtEntry);
      }
      return;
    }
    connectExits(builder, { exit, exitFlowId, open }, stmtEntry);
    for (const start of waitingStarts) {
      addFlow(builder, start, stmtEntry);
    }
    exit = frontier.exit;
    exitFlowId = frontier.exitFlowId;
    open = frontier.open ?? [];
    waitingStarts = [];
  });

  return {
    entry,
    exit,
    ...defined({ exitFlowId }),
    ...(open.length > 0 ? { open } : {}),
    ...(waitingStarts.length > 0 ? { waitingStarts } : {}),
  };
}

/** Whether the path continues past a frontier, through `exit` or an open flow. */
function fallsThrough(frontier: Pick<Frontier, 'exit' | 'open'>): boolean {
  return frontier.exit !== null || (frontier.open?.length ?? 0) > 0;
}

/** Draws every flow that leaves a frontier into `target`. */
function connectExits(
  builder: Builder,
  frontier: Pick<Frontier, 'exit' | 'exitFlowId' | 'open'>,
  target: string,
): void {
  if (frontier.exit !== null) {
    addFlow(builder, frontier.exit, target, undefined, frontier.exitFlowId);
  }
  for (const end of frontier.open ?? []) {
    addFlow(builder, end.source, target, end.attrs, end.flowId, end.rank);
  }
}

function lowerStatement(
  builder: Builder,
  stmt: Statement,
  x: string,
): Frontier {
  const frontier = lowerElement(builder, stmt, x);
  return 'routes' in stmt && stmt.routes !== undefined
    ? lowerRoutes(builder, stmt.routes, frontier, x)
    : frontier;
}

/**
 * The routes of a step are flows of the step itself, taken as the engine
 * takes any activity's flows: every one whose condition holds (or that has
 * none), and the default only when none did. Each branch tail continues
 * straight into the next statement, with no gateway between.
 */
function lowerRoutes(
  builder: Builder,
  routes: StepRoutes,
  step: Frontier,
  x: string,
): Frontier {
  const stepId = step.exit!;
  // Only the first `else`, so an invalid second one lowers deterministically.
  const defaultIndex = routes.branches.findIndex((b) => b.otherwise);
  const open: OpenEnd[] = [];

  routes.branches.forEach((branch, i) => {
    const flowId =
      i === defaultIndex ? reserveDefaultFlowId(builder, stepId) : undefined;
    if (flowId !== undefined) {
      // `Activity` is the shape every step element shares.
      (
        builder.flowElements.find((fe) => fe.id === stepId) as Activity
      ).defaultFlowId = flowId;
    }
    const attrs = {
      ...(branch.condition !== undefined
        ? flowCondition({ ...branch, condition: branch.condition })
        : {}),
      ...headTake(branch.body),
    };
    const lowered = lowerBlock(builder, branch.body.statements, `${x}_b${i}`);
    if (lowered.entry === null) {
      open.push({ source: stepId, ...defined({ flowId }), attrs, rank: i });
      return;
    }
    addFlow(builder, stepId, lowered.entry, attrs, flowId, i);
    if (lowered.exit !== null) {
      open.push({
        source: lowered.exit,
        ...defined({ flowId: lowered.exitFlowId }),
      });
    }
    open.push(...(lowered.open ?? []));
  });

  return {
    entry: step.entry,
    exit: null,
    ...(open.length > 0 ? { open } : {}),
  };
}

function lowerElement(builder: Builder, stmt: Statement, x: string): Frontier {
  if (isStartEvent(stmt)) {
    return lowerStartEvent(builder, stmt);
  }
  if (isEndEvent(stmt)) {
    return lowerEndEvent(builder, stmt);
  }
  if (isUserTask(stmt)) {
    return lowerUserTask(builder, stmt);
  }
  if (isServiceTask(stmt)) {
    return lowerServiceTaskLike(builder, stmt);
  }
  if (isGenericTask(stmt)) {
    return lowerGenericTask(builder, stmt);
  }
  if (isSendTask(stmt)) {
    return lowerServiceTaskLike(builder, stmt, 'send');
  }
  if (isReceiveTask(stmt)) {
    return lowerReceiveTask(builder, stmt);
  }
  if (isBusinessRuleTask(stmt)) {
    return lowerServiceTaskLike(builder, stmt, 'businessRule');
  }
  if (isScriptTask(stmt)) {
    return lowerScriptTask(builder, stmt);
  }
  if (isIfStatement(stmt)) {
    return lowerIf(builder, stmt, x);
  }
  if (isWhileStatement(stmt)) {
    return lowerWhile(builder, stmt, x);
  }
  if (isDoWhileStatement(stmt)) {
    return lowerDoWhile(builder, stmt, x);
  }
  if (isParallelStatement(stmt)) {
    return lowerParallel(builder, stmt, x);
  }
  if (isRaceStatement(stmt)) {
    return lowerRace(builder, stmt, x);
  }
  if (isGotoStatement(stmt)) {
    return lowerGoto(stmt);
  }
  if (isSubProcess(stmt)) {
    return lowerSubProcess(builder, stmt, x);
  }
  if (isCallActivity(stmt)) {
    return lowerCallActivity(builder, stmt);
  }
  if (isThrowStatement(stmt)) {
    return lowerThrow(builder, stmt, x);
  }
  if (isEmitStatement(stmt)) {
    return lowerEmit(builder, stmt, x);
  }
  if (isIntermediateCatchEvent(stmt)) {
    return lowerIntermediateCatch(builder, stmt, x);
  }
  throw new Error(
    `astToIr: unexpected statement type '${(stmt as { $type: string }).$type}'.`,
  );
}

function lowerStartEvent(builder: Builder, stmt: AstStartEvent): Frontier {
  builder.flowElements.push({
    kind: 'startEvent',
    id: stmt.name,
    ...namedAttrs(stmt),
    ...readFormReference(settingsOf(stmt.items)),
    ...defined({
      formFields: lowerFormFields(stmt),
      formProperties: lowerFormProperties(stmt),
      eventDefinition: startEventDefinition(stmt),
      initiator: attrValue(settingsOf(stmt.items), 'initiator'),
    }),
    ...readEngineAttributes(stmt),
  });
  return { entry: stmt.name, exit: stmt.name };
}

/**
 * The literal return type forces every dispatch to carry an arm per admitted
 * word.
 */
function admittedTrigger<W extends string>(
  vocabulary: readonly W[],
  written: string | undefined,
): W | undefined {
  return written === undefined
    ? undefined
    : vocabulary.find((word) => word === written);
}

function startEventDefinition(
  stmt: AstStartEvent,
): EventDefinition | undefined {
  const trigger = admittedTrigger(START_TRIGGERS, stmt.trigger);
  return trigger === undefined
    ? undefined
    : namedTriggerDefinition(trigger, stmt);
}

function endEventDefinition(
  trigger: string | undefined,
): EndEventDefinition | undefined {
  const kind = admittedTrigger(END_TRIGGERS, trigger);
  return kind === undefined ? undefined : { kind };
}

function lowerEndEvent(builder: Builder, stmt: AstEndEvent): Frontier {
  builder.flowElements.push({
    kind: 'endEvent',
    id: stmt.name,
    ...namedAttrs(stmt),
    ...defined({ eventDefinition: endEventDefinition(stmt.trigger) }),
    ...readInputParameters(stmt.params),
    ...readEngineAttributes(stmt),
  });
  return { entry: stmt.name, exit: null };
}

function lowerUserTask(builder: Builder, stmt: AstUserTask): Frontier {
  const settings = settingsOf(stmt.items);
  builder.flowElements.push({
    kind: 'userTask',
    id: stmt.name,
    ...namedAttrs(stmt),
    ...readFormReference(settings),
    ...defined({
      assignee: attrValue(settings, 'assignee'),
      formFields: lowerFormFields(stmt),
      formProperties: lowerFormProperties(stmt),
      candidateGroups: attrValue(settings, 'candidateGroups'),
      candidateUsers: attrValue(settings, 'candidateUsers'),
      dueDate: attrValue(settings, 'dueDate'),
      followUpDate: attrValue(settings, 'followUpDate'),
      priority: numericOrElAttrValue(settings, 'priority'),
      taskListeners: readTaskListeners(stmt.listeners),
      variableDeclarations: readVariableDeclarations(stmt.vars),
    }),
    ...readLoop(stmt),
    ...readIoParameters(stmt.params),
    ...readEngineAttributes(stmt),
  });
  return { entry: stmt.name, exit: stmt.name };
}

function readVariableDeclarations(
  vars: VarDecl[],
): VariableDeclaration[] | undefined {
  if (vars.length === 0) {
    return undefined;
  }
  return vars.map((decl) => {
    const settings = settingsOf(decl.items);
    return {
      name: decl.name,
      type: toVarType(decl.type),
      ...defined(
        Object.fromEntries(
          VARIABLE_DECLARATION_KEYS.map((key) => [
            key,
            attrValue(settings, key),
          ]),
        ),
      ),
    };
  });
}

function toVarType(type: string): VarType {
  const mapped = VAR_TYPES.find((t) => t === type);
  if (mapped === undefined) {
    throw new Error(
      `astToIr: unsupported var type '${type}' (expected ${formatPlainWordList(VAR_TYPES)}).`,
    );
  }
  return mapped;
}

/**
 * Written as authored. Where Operaton parses the form, the validator refuses
 * a reference without a binding or with both a binding and a version; on
 * another start the engine ignores the reference whatever its shape.
 */
function readFormReference(attrs: KeyValueAttr[]): FormReference {
  const key = attrValue(attrs, 'formRef');
  const mode = bindingMode(attrs);
  const versionAttr = attrs.find((a) => a.key === 'version');
  const version =
    versionAttr === undefined ? undefined : numericOrElValue(versionAttr.value);
  const binding: VersionBinding | undefined =
    mode ?? (version === undefined ? undefined : { kind: 'version', version });
  return defined({
    formKey: attrValue(attrs, 'formKey'),
    formRef:
      key === undefined
        ? undefined
        : {
            key,
            ...defined({
              binding,
              version: mode === undefined ? undefined : version,
            }),
          },
  });
}

function lowerFormFields(
  node: AstStartEvent | AstUserTask,
): FormField[] | undefined {
  const fields = node.forms
    .filter((form) => form.kind === undefined)
    .flatMap((form) => form.fields);
  if (fields.length === 0) {
    return undefined;
  }
  return fields.map(lowerFormField);
}

function lowerFormProperties(
  node: AstStartEvent | AstUserTask,
): FormProperty[] | undefined {
  const fields = node.forms
    .filter((form) => form.kind === FORM_PROPERTIES_WORD)
    .flatMap((form) => form.fields);
  if (fields.length === 0) {
    return undefined;
  }
  return fields.map(lowerFormProperty);
}

function lowerFormProperty(f: AstFormField): FormProperty {
  const settings = settingsOf(f.items);
  const values = lowerEnumValues(f);
  return {
    id: f.id,
    ...defined({
      name: f.label,
      type:
        f.type === FORM_PROPERTY_UNTYPED ? undefined : toFormFieldType(f.type),
      datePattern: attrValue(settings, DATE_PATTERN_KEY),
      required: boolAttrValue(settings, 'required'),
      readable: boolAttrValue(settings, 'readable'),
      writable: boolAttrValue(settings, 'writable'),
      variable: attrValue(settings, 'variable'),
      expression: attrValue(settings, 'expression'),
      defaultValue:
        f.defaultValue === undefined
          ? undefined
          : renderFormDefault(f.defaultValue),
    }),
    ...(values.length > 0 ? { values } : {}),
  };
}

function lowerEnumValues(f: AstFormField): FormFieldValue[] {
  return f.values.map((v) => ({ id: v.id, ...defined({ label: v.label }) }));
}

function lowerFormField(f: AstFormField): FormField {
  const settings = settingsOf(f.items);
  const constraints = readFormFieldConstraints(settings);
  const values = lowerEnumValues(f);
  return {
    id: f.id,
    type: toFormFieldType(f.type),
    ...defined({
      label: f.label,
      defaultValue:
        f.defaultValue === undefined
          ? undefined
          : renderFormDefault(f.defaultValue),
      datePattern: attrValue(settings, DATE_PATTERN_KEY),
    }),
    ...(values.length > 0 ? { values } : {}),
    ...(constraints.length > 0 ? { constraints } : {}),
    ...defined({ properties: readExtensionProperties(f.params) }),
    ...(boolAttrValue(settings, BUSINESS_KEY_FIELD_KEY) === true
      ? { businessKey: true as const }
      : {}),
  };
}

function toFormFieldType(type: string): FormFieldType {
  const mapped = FORM_FIELD_TYPES.find((t) => t === type);
  if (mapped === undefined) {
    throw new Error(
      `astToIr: unsupported form field type '${type}' (expected ${formatPlainWordList(FORM_FIELD_TYPES)}).`,
    );
  }
  return mapped;
}

/**
 * Source order, which the engine validates in. Other keys (`pattern` included)
 * are left to the validator.
 */
function readFormFieldConstraints(
  settings: KeyValueAttr[],
): FormFieldConstraint[] {
  return settings
    .filter((setting): setting is KeyValueAttr & { key: FormConstraintName } =>
      isFormConstraintName(setting.key),
    )
    .map((setting) => formFieldConstraint(setting.key, setting.value));
}

/** `validator` reads the shape a `class:` binding takes. */
function formFieldConstraint(
  name: FormConstraintName,
  value: Expr,
): FormFieldConstraint {
  switch (name) {
    case 'required':
    case 'readonly':
      return { name };
    case 'validator':
      return { name, config: exprText(value) };
    case 'min':
    case 'max':
    case 'minlength':
    case 'maxlength':
      return { name, config: numericOrElValue(value) };
  }
}

function renderFormDefault(expr: Expr): string {
  if (isLiteralString(expr)) {
    return expr.value;
  }
  if (isLiteralBool(expr)) {
    return expr.value;
  }
  if (isLiteralInt(expr) || isLiteralDecimal(expr)) {
    return String(expr.value);
  }
  return renderExpression(expr);
}

function lowerServiceTaskLike(
  builder: Builder,
  stmt: AstServiceTask | AstSendTask | AstBusinessRuleTask,
  element?: IrServiceTask['element'],
): Frontier {
  const settings = settingsOf(stmt.items);
  const binding =
    element === 'businessRule'
      ? businessRuleBinding(settings, stmt.params)
      : serviceTaskBinding(settings, stmt.params);
  builder.flowElements.push({
    kind: 'serviceTask',
    id: stmt.name,
    ...namedAttrs(stmt),
    binding: withBindingExtras(binding, stmt),
    ...defined({
      resultVariable: attrValue(settings, 'resultVariable'),
      element,
    }),
    ...readLoop(stmt),
    ...readIoParameters(stmt.params),
    ...readEngineAttributes(stmt),
  });
  return { entry: stmt.name, exit: stmt.name };
}

function codeBinding(attrs: KeyValueAttr[]): CodeBinding | undefined {
  const className = attrValue(attrs, 'class');
  if (className !== undefined) {
    return { kind: 'class', className };
  }
  const expression = elAttrValue(attrs, 'expression');
  if (expression !== undefined) {
    return { kind: 'expression', expression };
  }
  const delegate = elAttrValue(attrs, 'delegate');
  if (delegate !== undefined) {
    return { kind: 'delegateExpression', expression: delegate };
  }
  return undefined;
}

/** A binding block with no key; the validator reports it. */
const NO_BINDING: CodeBinding = { kind: 'class', className: '' };

function serviceTaskBinding(
  attrs: KeyValueAttr[],
  params: AstIoParameter[],
): ServiceTaskBinding {
  return writtenBinding(attrs) ?? connectorBinding(attrs, params) ?? NO_BINDING;
}

function connectorBinding(
  attrs: KeyValueAttr[],
  params: AstIoParameter[],
): ConnectorBinding | undefined {
  const connectorId = attrValue(attrs, CONNECTOR_BINDING_KEY);
  if (connectorId === undefined) return undefined;
  return {
    kind: 'connector',
    connectorId,
    ...ioMapped(
      lowerIoParameters(params, REQUEST_DIRECTION),
      lowerIoParameters(params, RESPONSE_DIRECTION),
    ),
  };
}

/** Fields, worker extras and connector parameters each ride their own binding. */
function withBindingExtras(
  binding: ServiceTaskBinding,
  stmt: AstServiceTask | AstSendTask | AstBusinessRuleTask,
): ServiceTaskBinding {
  switch (binding.kind) {
    case 'external':
      return withExternalExtras(binding, stmt);
    case 'decision':
    case 'connector':
      return binding;
    default:
      return withDeclaredFields(binding, stmt.params);
  }
}

function writtenBinding(attrs: KeyValueAttr[]): ServiceTaskBinding | undefined {
  const code = codeBinding(attrs);
  if (code !== undefined) {
    return code;
  }
  const builtin = builtinBinding(attrs);
  if (builtin !== undefined) {
    return builtin;
  }
  const topic = attrValue(attrs, 'topic');
  return topic === undefined ? undefined : { kind: 'external', topic };
}

/**
 * Lower-cased: `BpmnParse.parseServiceTaskLike` compares the attribute
 * case-insensitively.
 */
function builtinBinding(attrs: KeyValueAttr[]): ServiceTaskBinding | undefined {
  const written = attrValue(attrs, TYPE_BINDING_KEY)?.toLowerCase();
  const type = TYPE_BINDING_VALUES.find((value) => value === written);
  return type === undefined ? undefined : { kind: 'builtin', type };
}

function lowerGenericTask(builder: Builder, stmt: AstGenericTask): Frontier {
  builder.flowElements.push({
    kind: 'task',
    id: stmt.name,
    ...namedAttrs(stmt),
    ...readLoop(stmt),
    ...readIoParameters(stmt.params),
    ...readEngineAttributes(stmt),
  });
  return { entry: stmt.name, exit: stmt.name };
}

function lowerReceiveTask(builder: Builder, stmt: AstReceiveTask): Frontier {
  builder.flowElements.push({
    kind: 'receiveTask',
    id: stmt.name,
    ...namedAttrs(stmt),
    ...defined({ messageName: attrValue(settingsOf(stmt.items), 'message') }),
    ...readLoop(stmt),
    ...readIoParameters(stmt.params),
    ...readEngineAttributes(stmt),
  });
  return { entry: stmt.name, exit: stmt.name };
}

/** Without `decision` the block reads as a service task's. */
function businessRuleBinding(
  attrs: KeyValueAttr[],
  params: AstIoParameter[],
): ServiceTaskBinding {
  const decisionRef = attrValue(attrs, 'decision');
  if (decisionRef === undefined) {
    return serviceTaskBinding(attrs, params);
  }
  const mapping = attrValue(attrs, 'mapDecisionResult');
  return {
    kind: 'decision',
    decisionRef,
    ...defined({
      binding: callableBinding(attrs),
      tenantId: elAttrValue(attrs, TENANT_KEY),
      mapDecisionResult:
        mapping === undefined ? undefined : toDecisionResultMapping(mapping),
    }),
  };
}

function toDecisionResultMapping(mapping: string) {
  const mapped = DECISION_RESULT_MAPPINGS.find((m) => m === mapping);
  if (mapped === undefined) {
    throw new Error(
      `astToIr: unsupported decision result mapping '${mapping}' (expected ${formatPlainWordList(DECISION_RESULT_MAPPINGS)}).`,
    );
  }
  return mapped;
}

/** A listener holds a fence only when it is a script, so callers check `body` first. */
function scriptSourceOf(
  node: ScriptSourceNode & { body: string },
): ScriptSource {
  const { tag, code } = splitFencedScript(node.body);
  return {
    format: tag,
    code,
    ...defined({ resource: node.resource }),
  };
}

function lowerScriptTask(builder: Builder, stmt: AstScriptTask): Frontier {
  builder.flowElements.push({
    kind: 'scriptTask',
    id: stmt.name,
    ...namedAttrs(stmt),
    ...scriptSourceOf(stmt),
    ...defined({
      resultVariable: attrValue(settingsOf(stmt.items), 'resultVariable'),
    }),
    ...readLoop(stmt),
    ...readIoParameters(stmt.params),
    ...readEngineAttributes(stmt),
  });
  return { entry: stmt.name, exit: stmt.name };
}

/**
 * One split for the whole chain, so an `else if` head takes no settings. The
 * `else` (or the fall-through standing in for it) is the default flow and
 * never conditioned: Operaton rejects a conditioned default. `else fail` has
 * none, so `ExclusiveGatewayActivityBehavior.doLeave` throws when no condition
 * holds.
 */
function lowerIf(builder: Builder, stmt: IfStatement, x: string): Frontier {
  const stopsBefore = builder.stops;
  const splitId = makeGatewaySplitId(x);
  const joinId = makeGatewayJoinId(x);
  const defaultFlowId =
    stmt.fail === undefined
      ? reserveDefaultFlowId(builder, splitId)
      : undefined;

  // An exclusive gateway whose only flow is conditioned does not deploy. An
  // inclusive one does, and stops the run the same way when the condition fails.
  const soleGuard =
    stmt.fail !== undefined &&
    stmt.elseIfs.length === 0 &&
    stmt.elseBlock === undefined;

  builder.flowElements.push({
    kind: soleGuard ? 'inclusiveGateway' : 'exclusiveGateway',
    id: splitId,
    ...defined({ defaultFlowId }),
    ...readGatewayAttributes(stmt),
  });
  builder.flowElements.push({
    kind: 'exclusiveGateway',
    id: joinId,
    ...readGatewayAttributes(stmt, joinSettingKey),
  });

  lowerForkBranches(
    builder,
    [
      {
        block: stmt.then,
        coord: `${x}_t`,
        condition: flowCondition(stmt),
      },
      ...stmt.elseIfs.map((ei, i) => ({
        block: ei.body,
        coord: `${x}_e${i}`,
        condition: flowCondition(ei),
      })),
      ...(stmt.elseBlock !== undefined
        ? [{ block: stmt.elseBlock, coord: `${x}_e`, flowId: defaultFlowId }]
        : []),
    ],
    splitId,
    joinId,
    defaultFlowId,
  );

  return { entry: splitId, ...closeJoin(builder, joinId, stopsBefore) };
}

interface ForkBranch {
  block: Block;
  coord: string;
  condition?: FlowCondition;
  /** Forces the flow's id, marking this branch as the gateway's default. */
  flowId?: string;
}

/**
 * An unclaimed `defaultFlowId` runs fork -> join, so an all-conditioned fork
 * has somewhere to go when none holds.
 */
function lowerForkBranches(
  builder: Builder,
  branches: ForkBranch[],
  sourceId: string,
  joinId: string,
  defaultFlowId?: string,
): void {
  for (const branch of branches) {
    const lowered = lowerBlock(builder, branch.block.statements, branch.coord);
    addFlow(
      builder,
      sourceId,
      lowered.entry ?? joinId,
      { ...branch.condition, ...headTake(branch.block) },
      branch.flowId,
    );
    connectExits(builder, lowered, joinId);
  }

  if (
    defaultFlowId !== undefined &&
    !branches.some((branch) => branch.flowId === defaultFlowId)
  ) {
    addFlow(builder, sourceId, joinId, undefined, defaultFlowId);
  }
}

function lowerWhile(
  builder: Builder,
  stmt: WhileStatement,
  x: string,
): Frontier {
  const loopId = makeGatewayLoopId(x);
  const defaultFlowId = reserveDefaultFlowId(builder, loopId);

  builder.flowElements.push({
    kind: 'exclusiveGateway',
    id: loopId,
    defaultFlowId,
    ...readGatewayAttributes(stmt),
  });

  const condition = flowCondition(stmt);
  const body = lowerBlock(builder, stmt.body.statements, x);

  if (body.entry !== null) {
    addFlow(builder, loopId, body.entry, {
      ...condition,
      ...headTake(stmt.body),
    });
  }
  connectExits(builder, body, loopId);

  return { entry: loopId, exit: loopId, exitFlowId: defaultFlowId };
}

function lowerDoWhile(
  builder: Builder,
  stmt: DoWhileStatement,
  x: string,
): Frontier {
  const loopId = makeGatewayLoopId(x);
  const defaultFlowId = reserveDefaultFlowId(builder, loopId);

  const condition = flowCondition(stmt);
  const body = lowerBlock(builder, stmt.body.statements, x);

  builder.flowElements.push({
    kind: 'exclusiveGateway',
    id: loopId,
    defaultFlowId,
    ...readGatewayAttributes(stmt),
  });

  connectExits(builder, body, loopId);
  if (body.entry !== null) {
    addFlow(builder, loopId, body.entry, {
      ...condition,
      ...headTake(stmt.body),
    });
  }

  return {
    entry: body.entry ?? loopId,
    exit: loopId,
    exitFlowId: defaultFlowId,
  };
}

/**
 * A parallel gateway fires only once an execution has arrived on every
 * incoming flow, so a fork entered along several flows (a `do` loop's entry
 * and its repeat, several `start`s, the tails of a step's routes) would wait
 * for all of them and never fire. An exclusive merge in front takes each
 * arrival on its own.
 */
function mergeBeforeParallelForks(builder: Builder): void {
  for (const fork of builder.parallelForks) {
    const incoming = builder.sequenceFlows.filter(
      (f) => f.targetRef === fork.id,
    );
    if (incoming.length < 2) continue;
    const mergeId = claimId(`${fork.id}_merge`, builder.taken);
    builder.flowElements.splice(builder.flowElements.indexOf(fork), 0, {
      kind: 'exclusiveGateway',
      id: mergeId,
    });
    for (const flow of incoming) flow.targetRef = mergeId;
    addFlow(builder, mergeId, fork.id);
  }
}

/**
 * Inclusive when any branch is conditioned; Operaton ignores conditions on a
 * parallel gateway. The engine takes an inclusive default only when no other
 * flow was, and an unconditioned flow always is, so the fork gets a default
 * only onto an `else` or, when every branch is conditioned, to the join
 * (without it the first time no condition holds is a stuck execution, which is
 * what `else fail` asks for). For the same reason an `else` alone does not make
 * the fork inclusive.
 */
function lowerParallel(
  builder: Builder,
  stmt: ParallelStatement,
  x: string,
): Frontier {
  const stopsBefore = builder.stops;
  const forkId = makeGatewayForkId(x);
  const joinId = makeGatewayJoinId(x);
  const inclusive = stmt.branches.some((b) => b.condition !== undefined);
  const fork = readGatewayAttributes(stmt);
  const join = readGatewayAttributes(stmt, joinSettingKey);

  const fallback =
    inclusive &&
    (stmt.branches.some((b) => b.otherwise) ||
      (stmt.fail === undefined &&
        stmt.branches.every((b) => b.condition !== undefined)));

  // An idle claim would rename an authored collider for nothing.
  const defaultFlowId = fallback
    ? reserveDefaultFlowId(builder, forkId)
    : undefined;
  if (inclusive) {
    builder.flowElements.push({
      kind: 'inclusiveGateway',
      id: forkId,
      ...defined({ defaultFlowId }),
      ...fork,
    });
    builder.flowElements.push({
      kind: 'inclusiveGateway',
      id: joinId,
      ...join,
    });
  } else {
    const parallelFork: FlowElement = {
      kind: 'parallelGateway',
      id: forkId,
      ...fork,
    };
    builder.flowElements.push(parallelFork);
    builder.parallelForks.push(parallelFork);
    builder.flowElements.push({ kind: 'parallelGateway', id: joinId, ...join });
  }

  // Only the first `else`, so an invalid second one lowers deterministically.
  const defaultIndex = inclusive
    ? stmt.branches.findIndex((b) => b.otherwise)
    : -1;

  const branches = stmt.branches.map((branch, i): ForkBranch => ({
    block: branch.body,
    coord: `${x}_b${i}`,
    ...(branch.condition !== undefined
      ? { condition: flowCondition({ ...branch, condition: branch.condition }) }
      : {}),
    ...(i === defaultIndex ? { flowId: defaultFlowId } : {}),
  }));

  lowerForkBranches(builder, branches, forkId, joinId, defaultFlowId);

  return { entry: forkId, ...closeJoin(builder, joinId, stopsBefore) };
}

/**
 * The first branch to fire cancels the rest, so the merge is a plain XOR join.
 * Flows out of an event-based gateway carry no condition (Operaton routes
 * through the event scope); a branch's settings land on its catch event, where
 * the wait state is.
 */
function lowerRace(builder: Builder, stmt: RaceStatement, x: string): Frontier {
  const stopsBefore = builder.stops;
  const raceId = makeGatewayRaceId(x);
  const joinId = makeGatewayJoinId(x);

  builder.flowElements.push({
    kind: 'eventBasedGateway',
    id: raceId,
    ...readGatewayAttributes(stmt),
  });
  builder.flowElements.push({
    kind: 'exclusiveGateway',
    id: joinId,
    ...readGatewayAttributes(stmt, joinSettingKey),
  });

  stmt.branches.forEach((branch, i) => {
    const coord = `${x}_b${i}`;
    const catchId = makeIntermediateCatchEventId(coord);
    builder.flowElements.push({
      kind: 'intermediateCatchEvent',
      id: catchId,
      eventDefinition: catchEventDefinition(branch),
      ...readIoParameters(branch.params),
      ...readEngineAttributes(branch),
    });
    addFlow(builder, raceId, catchId);
    registerTake(builder, catchId, branch.listeners);

    const lowered = lowerBlock(builder, branch.body.statements, coord);
    addFlow(builder, catchId, lowered.entry ?? joinId);
    connectExits(builder, lowered, joinId);
  });

  return { entry: raceId, ...closeJoin(builder, joinId, stopsBefore) };
}

function lowerSubProcess(
  builder: Builder,
  stmt: AstSubProcess,
  x: string,
): Frontier {
  const nested = nestedBuilder(builder);
  lowerContainerBody(nested, stmt.body.statements, x, stmt.name);

  builder.flowElements.push({
    kind: 'subProcess',
    id: stmt.name,
    ...namedAttrs(stmt),
    ...(stmt.transactional ? { element: 'transaction' as const } : {}),
    flowElements: nested.flowElements,
    sequenceFlows: nested.sequenceFlows,
    ...readLoop(stmt),
    ...readIoParameters(stmt.params),
    ...readEngineAttributes(stmt),
  });
  return { entry: stmt.name, exit: stmt.name };
}

/**
 * Settings land on the sub-process, except the timer-job ones, which the
 * engine reads only off the start event that declares the timer.
 */
function lowerOnHandler(builder: Builder, stmt: OnHandler, x: string): void {
  const id = stmt.name ?? makeEventSubProcessId(x);

  const nested = nestedBuilder(builder);
  lowerContainerBody(nested, stmt.body.statements, x, id);

  const start = ensureHandlerStart(nested, id);
  registerTake(builder, start.id, stmt.listeners);
  start.eventDefinition = handlerEventDefinition(stmt);
  if (hasFlag(stmt.items, 'alongside')) {
    start.isInterrupting = false;
  }

  let settings = readEngineAttributes(stmt);
  if (start.eventDefinition.kind === 'timer') {
    const { timer, continuation } = splitTimerJobSettings(settings);
    Object.assign(start, timer);
    settings = continuation;
  }

  builder.flowElements.push({
    kind: 'subProcess',
    id,
    triggeredByEvent: true,
    flowElements: nested.flowElements,
    sequenceFlows: nested.sequenceFlows,
    ...settings,
  });
}

/**
 * The body lowers inline as siblings of the main flow, so a `goto` can cross
 * between the two, the only way an escape chain can rejoin. Its end id is
 * seeded from the boundary id so the main flow's end keeps its number.
 * The host must precede the boundary event: `bpmn-auto-layout` positions it
 * from the host's bounds.
 */
function lowerBoundaryHandler(
  builder: Builder,
  stmt: OnHandler,
  hostId: string,
  x: string,
): void {
  const id = makeBoundaryEventId(hostId, stmt.trigger, builder.taken);
  const eventDefinition = handlerEventDefinition(stmt);
  const boundary: IrBoundaryEvent = {
    kind: 'boundaryEvent',
    id,
    attachedToRef: hostId,
    eventDefinition,
    ...(hasFlag(stmt.items, 'alongside') ? { cancelActivity: false } : {}),
    ...readEngineAttributes(stmt),
  };
  builder.flowElements.push(boundary);
  registerTake(builder, id, stmt.listeners);

  const body = lowerBlock(builder, stmt.body.statements, x);
  if (eventDefinition.kind === 'compensation') {
    // Operaton refuses any flow into or out of a compensation handler.
    if (body.entry !== null) {
      boundary.compensationHandler = body.entry;
    }
    return;
  }
  if (body.entry !== null) {
    addFlow(builder, id, body.entry);
  }

  // An empty body has no entry, so the boundary event itself falls through.
  const tail = body.entry === null ? { exit: id } : body;
  if (fallsThrough(tail)) {
    const endId = makeEndEventId(id, builder.taken);
    builder.flowElements.push({ kind: 'endEvent', id: endId });
    connectExits(builder, tail, endId);
  }
}

/**
 * Missing only when `pruneUnreachableJoin` spliced out an authored start named
 * like a later join (a name the validator refuses).
 */
function ensureHandlerStart(nested: Builder, id: string): IrStartEvent {
  const existing = nested.flowElements.find(
    (fe): fe is IrStartEvent => fe.kind === 'startEvent',
  );
  if (existing !== undefined) {
    return existing;
  }
  const startId = makeStartEventId(id, nested.taken);
  const endId = makeEndEventId(id, nested.taken);
  const start: IrStartEvent = { kind: 'startEvent', id: startId };
  nested.flowElements.push(start, { kind: 'endEvent', id: endId });
  addFlow(nested, startId, endId);
  return start;
}

/**
 * An unadmitted word falls back to error, the kind its validator message speaks
 * of.
 */
function handlerEventDefinition(stmt: OnHandler): EventDefinition {
  const trigger = admittedTrigger(ON_TRIGGERS, stmt.trigger);
  switch (trigger) {
    case 'message':
    case 'signal':
    case 'timer':
    case 'condition':
      return namedTriggerDefinition(trigger, stmt);
    case 'escalation':
      return {
        kind: 'escalation',
        ...defined({
          escalationCode: raisedCodeOf(stmt.items),
          codeVariable: bindingVariable(stmt, 'code'),
        }),
      };
    case 'compensation':
      return { kind: 'compensation' };
    case 'cancel':
      return { kind: 'cancel' };
    case 'error':
    case undefined:
      return {
        kind: 'error',
        ...defined({
          errorCode: raisedCodeOf(stmt.items),
          codeVariable: bindingVariable(stmt, 'code'),
          messageVariable: bindingVariable(stmt, 'message'),
        }),
      };
  }
}

function timerParticleKind(particle: string | undefined): TimerKind {
  for (const [kind, word] of Object.entries(TIMER_PARTICLE_BY_KIND)) {
    if (word === particle) {
      return kind as TimerKind;
    }
  }
  return 'duration';
}

function bindingVariable(stmt: OnHandler, field: string): string | undefined {
  return caughtBindingsOf(stmt.items).find((b) => b.field === field)?.variable;
}

function lowerThrow(
  builder: Builder,
  stmt: ThrowStatement,
  x: string,
): Frontier {
  const id = stmt.name ?? makeThrowEventId(x);
  const eventDefinition = throwEventDefinition(stmt);
  builder.flowElements.push({
    kind: 'endEvent',
    id,
    eventDefinition,
    ...thrownMessageBinding(eventDefinition, stmt),
    ...readInputParameters(stmt.params),
    ...readEngineAttributes(stmt),
  });
  return { entry: id, exit: null };
}

function thrownMessageBinding(
  def: EventDefinition,
  stmt: ThrowStatement | EmitStatement,
): { binding?: ServiceTaskBinding } {
  if (def.kind !== 'message') {
    return {};
  }
  const attrs = settingsOf(stmt.items);
  const binding = writtenBinding(attrs) ?? connectorBinding(attrs, stmt.params);
  return binding === undefined
    ? {}
    : { binding: withDeclaredFields(binding, stmt.params) };
}

/**
 * A link ends the chain: `BpmnParse.parseSequenceFlow` refuses a flow out of a
 * link throw. Operaton creates no activity for a link throw, so its mapping
 * never runs and is not written.
 */
function lowerEmit(builder: Builder, stmt: EmitStatement, x: string): Frontier {
  const id = stmt.name ?? makeThrowEventId(x);
  const eventDefinition = emitEventDefinition(stmt);
  builder.flowElements.push({
    kind: 'intermediateThrowEvent',
    id,
    eventDefinition,
    ...thrownMessageBinding(eventDefinition, stmt),
    ...(eventDefinition.kind === 'link' ? {} : readIoParameters(stmt.params)),
    ...readEngineAttributes(stmt),
  });
  return eventDefinition.kind === 'link'
    ? { entry: id, exit: null }
    : { entry: id, exit: id };
}

/**
 * An unadmitted word lowers as an escalation, since BPMN has no intermediate
 * error throw.
 */
function emitEventDefinition(stmt: EmitStatement): EmitEventDefinition {
  const trigger = admittedTrigger(EMIT_TRIGGERS, stmt.trigger);
  const code = raisedCodeOf(stmt.items);
  switch (trigger) {
    case 'message':
      return { kind: 'message', ...defined({ messageName: code }) };
    case 'signal':
      return { kind: 'signal', signalName: code ?? '', ...signalPayload(stmt) };
    case 'compensation':
      return compensationThrow(stmt.items);
    case 'link':
      return { kind: 'link', linkName: code ?? '' };
    case 'escalation':
    case undefined:
      return { kind: 'escalation', escalationCode: code };
  }
}

function lowerIntermediateCatch(
  builder: Builder,
  stmt: IntermediateCatchEvent,
  x: string,
): Frontier {
  const id = stmt.name ?? makeIntermediateCatchEventId(x);
  builder.flowElements.push({
    kind: 'intermediateCatchEvent',
    id,
    eventDefinition: catchEventDefinition(stmt),
    ...readIoParameters(stmt.params),
    ...readEngineAttributes(stmt),
  });
  return { entry: id, exit: id };
}

function throwEventDefinition(stmt: ThrowStatement): EndEventDefinition {
  const trigger = admittedTrigger(THROW_TRIGGERS, stmt.trigger);
  const code = raisedCodeOf(stmt.items);
  switch (trigger) {
    case 'escalation':
      return { kind: 'escalation', escalationCode: code };
    case 'compensation':
      return compensationThrow(stmt.items);
    case 'signal':
      return { kind: 'signal', signalName: code ?? '', ...signalPayload(stmt) };
    case 'message':
      return { kind: 'message', ...defined({ messageName: code }) };
    case 'error':
    case undefined:
      return { kind: 'error', errorCode: code };
  }
}

/**
 * The call step's forms: Operaton reads a thrown signal's payload with the call
 * activity's own reader. An `out` mapping is a validator error and is skipped.
 */
function signalPayload(stmt: ThrowStatement | EmitStatement): {
  async?: true;
  businessKey?: string;
  inMappings?: CallVariableMapping[];
} {
  const settings = settingsOf(stmt.items);
  const { inMappings } = lowerCallMappings(stmt.mappings);
  return {
    ...(boolAttrValue(settings, 'async') === true ? { async: true } : {}),
    ...defined({ businessKey: elAttrValue(settings, 'businessKey') }),
    ...(inMappings.length > 0 ? { inMappings } : {}),
  };
}

/**
 * The target is read from the reference text, which survives an unresolved
 * step; a step name is its id.
 */
function compensationThrow(items: ParenItem[]): {
  kind: 'compensation';
  activityRef?: string;
} {
  const payload = payloadItemOf(items)?.value;
  return payload !== undefined && isVarRef(payload)
    ? { kind: 'compensation', activityRef: payload.ref.$refText }
    : { kind: 'compensation' };
}

const ALWAYS_TRUE = '${true}';

function catchEventDefinition(
  stmt: IntermediateCatchEvent | RaceBranch,
): CatchEventDefinition {
  const trigger = admittedTrigger(CATCH_TRIGGERS, stmt.trigger);
  return trigger === undefined
    ? { kind: 'conditional', condition: ALWAYS_TRUE }
    : namedTriggerDefinition(trigger, stmt);
}

/**
 * A bare word naming a declaration resolves to that declaration's `code`
 * setting.
 */
function raisedCodeOf(items: ParenItem[]): string | undefined {
  const payload = payloadItemOf(items)?.value;
  const target =
    payload !== undefined && isVarRef(payload) ? payload.ref.ref : undefined;
  return isCodeDecl(target) ? declaredCodeOf(target) : payloadTextOf(items);
}

type NamedTrigger = (typeof CATCH_TRIGGERS)[number];

function namedTriggerDefinition(
  trigger: NamedTrigger,
  stmt: { items: ParenItem[] },
): CatchEventDefinition {
  switch (trigger) {
    case 'message':
      return { kind: 'message', messageName: raisedCodeOf(stmt.items) ?? '' };
    case 'signal':
      return { kind: 'signal', signalName: raisedCodeOf(stmt.items) ?? '' };
    case 'timer': {
      const timer = timerPayloadOf(stmt.items);
      return timerDefinition(timer?.particle, timer?.time, stmt.items);
    }
    case 'condition': {
      const head = conditionPayloadOf(stmt.items);
      const expr = isScriptLiteral(head)
        ? head
        : payloadItemOf(stmt.items)?.value;
      const settings = settingsOf(stmt.items);
      return {
        kind: 'conditional',
        condition: expr !== undefined ? conditionValueOf(expr) : ALWAYS_TRUE,
        ...defined({
          conditionDocumentation: valueDocumentation(stmt.items, 'condition'),
          variableName: attrValue(settings, VARIABLE_NAME_KEY),
          variableEvents: attrValue(settings, VARIABLE_EVENTS_KEY),
        }),
      };
    }
    case 'link':
      return { kind: 'link', linkName: raisedCodeOf(stmt.items) ?? '' };
  }
}

function lowerCallActivity(builder: Builder, stmt: AstCallActivity): Frontier {
  const settings = settingsOf(stmt.items);
  const [processKey, caseKey] = CALL_TARGET_KEYS.map((key) =>
    attrValue(settings, key),
  );
  const { inMappings, outMappings } = lowerCallMappings(stmt.mappings);

  builder.flowElements.push({
    kind: 'callActivity',
    id: stmt.name,
    ...namedAttrs(stmt),
    calledElement: processKey ?? caseKey ?? '',
    ...(processKey === undefined && caseKey !== undefined
      ? { calls: 'case' as const }
      : {}),
    ...defined({
      binding: callableBinding(settings),
      tenantId: elAttrValue(settings, TENANT_KEY),
      businessKey: elAttrValue(settings, 'businessKey'),
      mapper: callVariableMapper(settings),
    }),
    ...(inMappings.length > 0 ? { inMappings } : {}),
    ...(outMappings.length > 0 ? { outMappings } : {}),
    ...readLoop(stmt),
    ...readIoParameters(stmt.params),
    ...readEngineAttributes(stmt),
  });
  return { entry: stmt.name, exit: stmt.name };
}

/** Class first, the order Operaton resolves them in. */
function callVariableMapper(
  attrs: KeyValueAttr[],
): CallVariableMapper | undefined {
  const className = attrValue(attrs, CALL_MAPPER_KEY_BY_KIND.class);
  if (className !== undefined) {
    return { kind: 'class', className };
  }
  const expression = elAttrValue(
    attrs,
    CALL_MAPPER_KEY_BY_KIND.delegateExpression,
  );
  if (expression !== undefined) {
    return { kind: 'delegateExpression', expression };
  }
  return undefined;
}

/**
 * `version` and `versionTag` each select their own binding, and win over a
 * stray `binding` (the combination is a validator error).
 */
function callableBinding(attrs: KeyValueAttr[]): CallableBinding | undefined {
  const versionAttr = attrs.find((a) => a.key === 'version');
  if (versionAttr !== undefined) {
    return { kind: 'version', version: numericOrElValue(versionAttr.value) };
  }
  const versionTag = elAttrValue(attrs, VERSION_TAG_KEY);
  if (versionTag !== undefined) {
    return { kind: 'versionTag', versionTag };
  }
  return bindingMode(attrs);
}

/** The `binding: latest` or `binding: deployment` word, if written. */
function bindingMode(
  attrs: KeyValueAttr[],
): { kind: (typeof CALL_BINDING_VALUES)[number] } | undefined {
  const bindingAttr = attrs.find((a) => a.key === 'binding');
  const word = bindingAttr && bareWord(bindingAttr.value);
  const kind = CALL_BINDING_VALUES.find((value) => value === word);
  return kind === undefined ? undefined : { kind };
}

/** A keyword value such as `latest` or `none` parses as a plain variable reference. */
function bareWord(value: Expr): string | undefined {
  return isVarRef(value) && value.accessors.length === 0
    ? value.ref.$refText
    : undefined;
}

function numericOrElValue(expr: Expr): string {
  const integer = integerLiteralText(expr);
  if (integer !== undefined) {
    return integer;
  }
  if (isLiteralDecimal(expr)) {
    return String(expr.value);
  }
  return elText(expr);
}

function numericOrElAttrValue(
  attrs: KeyValueAttr[],
  key: string,
): string | undefined {
  const attr = attrs.find((a) => a.key === key);
  return attr === undefined ? undefined : numericOrElValue(attr.value);
}

function lowerCallMappings(mappings: VariableMapping[]): {
  inMappings: CallVariableMapping[];
  outMappings: CallVariableMapping[];
} {
  const inMappings: CallVariableMapping[] = [];
  const outMappings: CallVariableMapping[] = [];
  for (const mapping of mappings) {
    const lowered = lowerCallMapping(mapping);
    (mapping.direction === 'in' ? inMappings : outMappings).push(lowered);
  }
  return { inMappings, outMappings };
}

function lowerCallMapping(mapping: VariableMapping): CallVariableMapping {
  const local = mapping.local ? ({ local: true } as const) : {};
  if (mapping.all) {
    return { kind: 'all', ...local };
  }
  const target = mapping.target ?? '';
  if (mapping.source === undefined) {
    return { kind: 'variable', source: target, target, ...local };
  }
  const source = bareWord(mapping.source);
  if (source !== undefined) {
    return { kind: 'variable', source, target, ...local };
  }
  return {
    kind: 'expression',
    sourceExpression: elText(mapping.source),
    target,
    ...local,
  };
}

/** No node: `entry` is the target. `$refText` survives an unresolved link. */
function lowerGoto(stmt: GotoStatement): Frontier {
  return { entry: stmt.target.$refText, exit: null };
}

interface RepeatOwner {
  cardinality?: Expr;
  collection?: Expr;
  element?: string;
  completion?: Expr;
  completionItems: ParenItem[];
  sequential: boolean;
  items: ParenItem[];
}

/**
 * A clause is present iff it sets a count or collection (`sequential` is
 * `false` either way); without one even stray `run*` settings are dropped.
 * The engine reads no priority off the loop, so `runJobPriority` is dropped.
 */
function readLoop(stmt: RepeatOwner): Repeatable {
  if (stmt.cardinality === undefined && stmt.collection === undefined) {
    return {};
  }
  const { jobPriority, ...runSettings } = readJobSettings(
    settingsOf(stmt.items),
    runSettingKey,
  );
  const { cardinality, collection, element, completion } = stmt;
  return {
    loop: {
      ...(cardinality !== undefined
        ? defined({
            cardinality: loopCardinality(cardinality),
            cardinalityDocumentation: valueDocumentation(stmt.items, 'count'),
          })
        : {}),
      ...defined({
        collection:
          collection === undefined ? undefined : loopCollection(collection),
      }),
      ...(element !== undefined
        ? defined({
            elementVariable: element,
            elementVariableDocumentation: valueDocumentation(
              stmt.items,
              'each',
            ),
          })
        : {}),
      ...(completion !== undefined
        ? defined({
            completionCondition: renderExpression(completion),
            completionConditionDocumentation: valueDocumentation(
              stmt.completionItems,
              'condition',
            ),
          })
        : {}),
      ...(stmt.sequential ? { sequential: true as const } : {}),
      ...runSettings,
    },
  };
}

/**
 * The engine `Integer.parseInt`s a body without `${`, so only a plain integer
 * goes in bare.
 */
function loopCardinality(expr: Expr): string {
  if (isLiteralInt(expr)) {
    return String(expr.value);
  }
  // Text around a template is already the composite expression the engine evaluates.
  if (isLiteralString(expr) && EXPRESSION_ANYWHERE.test(expr.value)) {
    return expr.value;
  }
  return renderExpression(expr);
}

/**
 * Operaton reads `operaton:collection` as a variable name unless it carries
 * `${`, so an accessor such as `order.lines` must become an expression.
 */
function loopCollection(expr: Expr): string {
  const word = bareWord(expr);
  if (word !== undefined) {
    return word;
  }
  if (isLiteralString(expr)) {
    return expr.value;
  }
  return renderExpression(expr);
}

interface EngineAttributeOwner {
  items: ParenItem[];
  listeners: AstListener[];
}

function readEngineAttributes(owner: EngineAttributeOwner): EngineAttributes {
  return {
    ...readJobSettings(settingsOf(owner.items)),
    ...defined({ executionListeners: readExecutionListeners(owner.listeners) }),
  };
}

/**
 * A gateway statement's head parens and listeners carry the split (or loop or
 * event-based gateway) and, respelled by `keyOf`, the join.
 */
function readGatewayAttributes(
  owner: EngineAttributeOwner,
  keyOf: (key: string) => string = (key) => key,
): EngineAttributes & Named {
  const settings = settingsOf(owner.items);
  return {
    ...defined({ name: attrValue(settings, keyOf(LABEL_KEY)) }),
    ...readJobSettings(settings, keyOf),
    ...defined({
      executionListeners: readExecutionListeners(owner.listeners, keyOf),
    }),
  };
}

/**
 * `keyOf` respells the keys for a second carrier sharing the parens (join, loop
 * run).
 */
function readJobSettings(
  attrs: Setting[],
  keyOf: (key: string) => string = (key) => key,
): JobSettings {
  return jobSettings({
    asyncBefore: boolAttrValue(attrs, keyOf('asyncBefore')),
    asyncAfter: boolAttrValue(attrs, keyOf('asyncAfter')),
    exclusive: boolAttrValue(attrs, keyOf('exclusive')),
    jobPriority: numericOrElAttrValue(attrs, keyOf('jobPriority')),
    retryCycle: attrValue(attrs, keyOf('retryCycle')),
  });
}

/**
 * A task event on an element without a task lifecycle is dropped; the validator
 * reports it. A join passes its `keyOf`, so its `joinStart` lowers to `start`.
 */
function readExecutionListeners(
  listeners: AstListener[],
  keyOf: (event: string) => string = (event) => event,
): ExecutionListener[] | undefined {
  const lowered = listenersFor(listeners, EXECUTION_LISTENER_EVENTS, keyOf).map(
    ({ event, listener }) => ({ event, binding: listenerBinding(listener) }),
  );
  return lowered.length > 0 ? lowered : undefined;
}

function readTaskListeners(
  listeners: AstListener[],
): TaskListener[] | undefined {
  const lowered = listenersFor(listeners, TASK_LISTENER_EVENTS).map(
    ({ event, listener }) => ({
      event,
      binding: listenerBinding(listener),
      ...(event === 'timeout'
        ? {
            timer: timerDefinition(
              listener.particle,
              listener.time,
              listener.items,
            ),
          }
        : {}),
    }),
  );
  return lowered.length > 0 ? lowered : undefined;
}

function timerDefinition(
  particle: string | undefined,
  time: string | undefined,
  items: ParenItem[],
): Extract<EventDefinition, { kind: 'timer' }> {
  return {
    kind: 'timer',
    timerKind: timerParticleKind(particle),
    expression: time ?? '',
    ...defined({ expressionDocumentation: valueDocumentation(items, 'timer') }),
  };
}

/** Each listener on one of `events`, paired with that event; `keyOf` gives an event's spelling in the source. */
function listenersFor<E extends string>(
  listeners: AstListener[],
  events: readonly E[],
  keyOf: (event: E) => string = (event) => event,
): { event: E; listener: AstListener }[] {
  return listeners.flatMap((listener) => {
    const event = events.find(
      (candidate) => keyOf(candidate) === listener.event,
    );
    return event === undefined ? [] : [{ event, listener }];
  });
}

function isScriptListener(
  listener: AstListener,
): listener is AstListener & { body: string } {
  return listener.body !== undefined;
}

function listenerBinding(listener: AstListener): ListenerBinding {
  if (isScriptListener(listener)) {
    return { kind: 'script', ...scriptSourceOf(listener) };
  }
  return withDeclaredFields(
    codeBinding(settingsOf(listener.items)) ?? NO_BINDING,
    listener.params,
  );
}

function withDeclaredFields<B extends ServiceTaskBinding>(
  binding: B,
  params: AstIoParameter[],
): B {
  if (!carriesFields(binding)) return binding;
  const fields = readFieldInjections(params);
  return fields.length === 0 ? binding : { ...binding, fields };
}

/**
 * A list, map, or script has no `operaton:field` or `operaton:property` form;
 * the validator reports it.
 */
function textParams(
  params: AstIoParameter[],
  direction: string,
): { name: string; text: string; written: AstIoValue }[] {
  return params
    .filter((param) => param.direction === direction)
    .flatMap((param) => {
      const value = lowerIoValue(param.value);
      return value.kind === 'text'
        ? [{ name: param.name, text: value.text, written: param.value }]
        : [];
    });
}

/**
 * The engine evaluates a field holding an opener anywhere, so a quoted string
 * with one is an expression too. It stays text only where the source escaped
 * every opener (`"Hello \${x}"`); the parsed value has lost that backslash, so
 * the source text decides.
 */
function readFieldInjections(params: AstIoParameter[]): FieldInjection[] {
  return textParams(params, FIELD_DIRECTION).map(
    ({ name, text, written }): FieldInjection => {
      if (
        !(isLiteralString(written) || isRawExpr(written)) ||
        !EXPRESSION_ANYWHERE.test(text)
      ) {
        return { name, value: text };
      }
      const escapes = openerEscapes(written, text);
      if (escapes.length > 0 && escapes.every(Boolean)) {
        return { name, value: text, literal: true };
      }
      return {
        name,
        value: escapes.some(Boolean) ? withEscapes(text, escapes) : text,
      };
    },
  );
}

/**
 * Per opener of the value in order, whether the source escaped it. A value
 * with no source is taken as written: an opener at its start is an expression.
 */
function openerEscapes(written: AstIoValue, text: string): boolean[] {
  const source = written.$cstNode?.text;
  if (source === undefined) {
    return [isLiteralString(written) && EXPRESSION_OPEN.test(text)];
  }
  return [...source.matchAll(/(\\*)[$#]\{/g)].map(
    ([, slashes]) => slashes!.length % 2 === 1,
  );
}

/**
 * The parsed value has lost the backslash of an escaped opener. In a field
 * that also holds a real template the engine reads the text as one expression,
 * where only a backslash keeps the escaped opener as text, so it goes back.
 */
function withEscapes(text: string, escapes: boolean[]): string {
  let opener = 0;
  return text.replace(/[$#]\{/g, (match) =>
    escapes[opener++] ? `\\${match}` : match,
  );
}

/**
 * The engine evaluates an error's message, so it keeps the text as written
 * and a `\${` stays the engine's escape for an opener that is text.
 */
function declaredMessage(items: ParenItem[]): string | undefined {
  const value = settingsOf(items).find((s) => s.key === 'message')?.value;
  if (value === undefined) return undefined;
  const text = exprText(value);
  return (isLiteralString(value) || isRawExpr(value)) &&
    value.$cstNode !== undefined
    ? withEscapes(text, openerEscapes(value, text))
    : text;
}

function readExtensionProperties(
  params: AstIoParameter[],
): ExtensionProperty[] | undefined {
  const properties = textParams(params, PROPERTY_DIRECTION).map(
    ({ name, text, written }) =>
      isLiteralNull(written) ? { key: name } : { key: name, value: text },
  );
  return properties.length === 0 ? undefined : properties;
}

function withExternalExtras(
  binding: Extract<ServiceTaskBinding, { kind: 'external' }>,
  stmt: AstServiceTask | AstSendTask | AstBusinessRuleTask,
): Extract<ServiceTaskBinding, { kind: 'external' }> {
  return {
    ...binding,
    ...defined({
      taskPriority: numericOrElAttrValue(
        settingsOf(stmt.items),
        TASK_PRIORITY_KEY,
      ),
      properties: readExtensionProperties(stmt.params),
      errorMappings: lowerErrorMappings(stmt.errorMappings),
    }),
  };
}

function lowerErrorMappings(
  mappings: AstErrorMapping[],
): IrErrorMapping[] | undefined {
  const lowered = mappings
    .filter((mapping) => mapping.trigger === ERROR_MAPPING_HEAD)
    // A string is the literal expression text: wrapping it as `${"x"}` would change what the engine evaluates.
    .map((mapping) => ({
      errorCode: loweredErrorCode(mapping),
      condition: isLiteralString(mapping.condition)
        ? mapping.condition.value
        : renderExpression(mapping.condition),
    }));
  return lowered.length === 0 ? undefined : lowered;
}

function loweredErrorCode(mapping: AstErrorMapping): string {
  const declaration = mapping.code.ref;
  const code =
    declaration !== undefined ? declaredCodeOf(declaration) : undefined;
  return code ?? mapping.code.$refText;
}

function readIoParameters(params: AstIoParameter[]): IoMapped {
  return ioMapped(
    lowerIoParameters(params, INPUT_DIRECTION),
    lowerIoParameters(params, OUTPUT_DIRECTION),
  );
}

/** An end event takes no output: Operaton refuses to deploy one, and the validator reports it. */
function readInputParameters(
  params: AstIoParameter[],
): Pick<IoMapped, 'inputParameters'> {
  const { inputParameters } = readIoParameters(params);
  return inputParameters === undefined ? {} : { inputParameters };
}

function lowerIoParameters(
  params: AstIoParameter[],
  direction: string,
): IoParameter[] {
  return params
    .filter((param) => param.direction === direction)
    .map((param) => ({ name: param.name, value: lowerIoValue(param.value) }));
}

function lowerIoValue(value: AstIoValue): IoValue {
  if (isListLiteral(value)) {
    return { kind: 'list', items: value.items.map(lowerIoValue) };
  }
  if (isMapLiteral(value)) {
    return {
      kind: 'map',
      entries: value.entries.map((entry) => ({
        key: entry.key,
        value: lowerIoValue(entry.value),
      })),
    };
  }
  if (isScriptLiteral(value)) {
    return { kind: 'script', ...scriptSourceOf(value) };
  }
  return { kind: 'text', text: elText(value) };
}

function boolAttrValue(
  attrs: KeyValueAttr[],
  key: string,
): boolean | undefined {
  const attr = attrs.find((a) => a.key === key);
  if (attr === undefined || !isLiteralBool(attr.value)) {
    return undefined;
  }
  return attr.value.value === 'true';
}

/**
 * Claimed before branches lower, or a statement named `default` could take the
 * same flow id.
 */
function reserveDefaultFlowId(builder: Builder, gatewayId: string): string {
  return claimId(makeDefaultFlowId(gatewayId), builder.taken);
}

/** `BpmnParse` trims a condition's text before the script factory sees it. */
function conditionValueOf(condition: AstConditionValue): ConditionValue {
  if (!isScriptLiteral(condition)) return renderExpression(condition);
  const source = scriptSourceOf(condition);
  return { kind: 'script', ...source, code: source.code.trim() };
}

type FlowCondition = Pick<
  IrSequenceFlow,
  'conditionExpression' | 'conditionDocumentation'
>;

function flowCondition(head: {
  condition: AstConditionValue;
  conditionItems: ParenItem[];
}): FlowCondition {
  return {
    conditionExpression: conditionValueOf(head.condition),
    ...defined({
      conditionDocumentation: valueDocumentation(
        head.conditionItems,
        'condition',
      ),
    }),
  };
}

/**
 * A flow of a step's routes (`rank` is its branch index) goes before the
 * step's flows of later branches, since an empty branch is drawn only once
 * the statement after the step is known and the engine takes a step's flows
 * in document order.
 */
function addFlow(
  builder: Builder,
  sourceRef: string,
  targetRef: string,
  attrs?: Partial<FlowCondition> & Pick<IrSequenceFlow, 'takeListeners'>,
  forcedId?: string,
  rank?: number,
): void {
  const id =
    forcedId ?? makeSequenceFlowId(sourceRef, targetRef, builder.taken);

  const flow = { id, ...attrs, sourceRef, targetRef };
  if (rank === undefined) {
    builder.sequenceFlows.push(flow);
    return;
  }
  builder.routeRank.set(id, rank);
  const later = builder.sequenceFlows.findIndex(
    (f) =>
      f.sourceRef === sourceRef && (builder.routeRank.get(f.id) ?? -1) > rank,
  );
  builder.sequenceFlows.splice(
    later < 0 ? builder.sequenceFlows.length : later,
    0,
    flow,
  );
}

function takeLines(listeners: AstListener[]): ListenerBinding[] {
  return listeners
    .filter((listener) => listener.event === FLOW_LISTENER_EVENT)
    .map(listenerBinding);
}

/**
 * An event sub-process's header lines and those of the start written in its
 * body both land on the start's flow; the header's are registered last but
 * run first, as written.
 */
function registerTake(
  builder: Builder,
  sourceId: string,
  listeners: AstListener[],
): void {
  const take = takeLines(listeners);
  if (take.length === 0) return;
  const after = builder.takeBySource.get(sourceId) ?? [];
  builder.takeBySource.set(sourceId, [...take, ...after]);
}

/**
 * The take lines before a branch block's first statement, for the flow the
 * gateway takes into the branch. A take line after a statement is in no slot.
 */
function headTake(block: Block): Pick<IrSequenceFlow, 'takeListeners'> {
  const take = takeLines(headListenersOf(block));
  return take.length > 0 ? { takeListeners: take } : {};
}

/**
 * A member block's take lines go on every flow leaving their element, ahead of
 * the take lines the flow carries already (the head of a route's branch). Most
 * of those flows are created after the element is lowered, and an event
 * sub-process's start is minted inside its body, so they are attached once
 * the whole process is built.
 */
function attachTakeListeners(
  container: Pick<FlowContainer, 'flowElements' | 'sequenceFlows'>,
  bySource: ReadonlyMap<string, ListenerBinding[]>,
): void {
  for (const flow of container.sequenceFlows) {
    const take = bySource.get(flow.sourceRef);
    if (take !== undefined) {
      flow.takeListeners = [...take, ...(flow.takeListeners ?? [])];
    }
  }
  for (const element of container.flowElements) {
    if (element.kind === 'subProcess') attachTakeListeners(element, bySource);
  }
}

/**
 * A join with no incoming flow (every branch terminated) is invalid BPMN, so
 * it is not drawn. A join left with one flow after a branch stopped is not
 * drawn either: that flow stays open and continues straight into whatever
 * follows, as the original has no pass-through there. A one-in join with no
 * `stop` inside is kept, so a branch that ends at an `end` compiles as before,
 * and so is one that carries a label, job settings or listeners, which the
 * author wrote for it.
 */
function closeJoin(
  builder: Builder,
  joinId: string,
  stopsBefore: number,
): Pick<Frontier, 'exit' | 'open'> {
  const incoming = builder.sequenceFlows.filter(
    (flow) => flow.targetRef === joinId,
  );
  const join = builder.flowElements.find((fe) => fe.id === joinId);
  const configured = Object.keys(join ?? {}).some(
    (key) => key !== 'kind' && key !== 'id',
  );
  const keep =
    incoming.length > 1 ||
    (incoming.length === 1 && (builder.stops === stopsBefore || configured));
  if (keep) return { exit: joinId };

  builder.flowElements.splice(
    builder.flowElements.findIndex((fe) => fe.id === joinId),
    1,
  );
  const [flow] = incoming;
  if (flow === undefined) return { exit: null };

  builder.sequenceFlows.splice(builder.sequenceFlows.indexOf(flow), 1);
  const { id, sourceRef, targetRef: _target, ...attrs } = flow;
  const source = builder.flowElements.find((fe) => fe.id === sourceRef);
  // A gateway's default flow keeps the id its `default` attribute names.
  const isDefault =
    source !== undefined &&
    'defaultFlowId' in source &&
    source.defaultFlowId === id;
  return {
    exit: null,
    open: [{ source: sourceRef, ...(isDefault ? { flowId: id } : {}), attrs }],
  };
}

function collectNamedIds(process: Process): string[] {
  return AstUtils.streamAst(process)
    .filter(isNamedStatement)
    .map((stmt) => stmt.name)
    .toArray();
}

type KeyValueAttr = { key: string; value: Expr };

/** The IR leaves an unset field out rather than holding `undefined`. */
function defined<T extends Record<string, unknown>>(
  fields: T,
): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as { [K in keyof T]?: Exclude<T[K], undefined> };
}

function namedAttrs(stmt: { items: ParenItem[] }): Named {
  const attrs = settingsOf(stmt.items);
  return defined({
    name: attrValue(attrs, LABEL_KEY),
    documentation: attrValue(attrs, DOCUMENTATION_KEY),
  });
}

function valueDocumentation(
  items: ParenItem[],
  value: keyof typeof VALUE_DOCUMENTATION_KEYS,
): string | undefined {
  return attrValue(settingsOf(items), VALUE_DOCUMENTATION_KEYS[value]);
}

function attrValue(attrs: KeyValueAttr[], key: string): string | undefined {
  const attr = attrs.find((a) => a.key === key);
  return attr === undefined ? undefined : exprText(attr.value);
}

/**
 * For text the engine takes as written (`label`, `class`): a bareword or dotted
 * path stays verbatim. Keys the engine evaluates as EL use {@link elText},
 * which keeps a bareword wrapped so it stays a variable lookup.
 */
function exprText(value: Expr): string {
  if (isLiteralString(value)) {
    return value.value;
  }
  const word = bareWord(value);
  if (word !== undefined) {
    return word;
  }
  // A dotted VarRef renders as `${com.example.X}`; BPMN wants the bare path.
  const rendered = renderExpression(value);
  if (isVarRef(value)) {
    return stripExpressionWrapper(rendered);
  }
  return rendered;
}

function elText(value: Expr): string {
  if (isLiteralString(value)) {
    return value.value;
  }
  return renderExpression(value);
}

function elAttrValue(attrs: KeyValueAttr[], key: string): string | undefined {
  const attr = attrs.find((a) => a.key === key);
  return attr === undefined ? undefined : elText(attr.value);
}

function stripExpressionWrapper(rendered: string): string {
  if (rendered.startsWith('${') && rendered.endsWith('}')) {
    return rendered.slice(2, -1);
  }
  return rendered;
}
