export type {
  FlowContainer,
  BpmnDocument,
  BpmnProcess,
  FlowElement,
  StartEvent,
  EndEvent,
  UserTask,
  ServiceTask,
  ScriptTask,
  ScriptSource,
  ScriptValue,
  ConditionValue,
  Task,
  ReceiveTask,
  ExclusiveGateway,
  ParallelGateway,
  InclusiveGateway,
  EventBasedGateway,
  Gateway,
  SubProcess,
  CallActivity,
  VersionBinding,
  CallableBinding,
  CallVariableMapping,
  CallVariableMapper,
  SequenceFlow,
  EventDefinition,
  IntermediateThrowEvent,
  IntermediateCatchEvent,
  BoundaryEvent,
  Named,
  JobSettings,
  EngineAttributes,
  IoMapped,
  LoopCharacteristics,
  Repeatable,
  Activity,
  IoParameter,
  IoValue,
  FieldInjection,
  ListenerBinding,
  ExecutionListener,
  TaskListener,
  FormField,
  FormFieldType,
  FormFieldValue,
  FormFieldConstraint,
  FormConstraintName,
  ExtensionProperty,
  VariableDeclaration,
  FormProperty,
  ErrorMapping,
  ServiceTaskBinding,
} from './ir/types.js';
export type { BuiltinTaskType } from '@bpmn-script/language';
export { javaTrim } from '@bpmn-script/language';

export {
  isGateway,
  gatewayDefaultFlowId,
  conditionSource,
  eventIdentities,
  repeats,
} from './ir/types.js';

export {
  makeGatewaySplitId,
  makeGatewayJoinId,
  makeGatewayForkId,
  makeGatewayRaceId,
  makeGatewayLoopId,
  makeDefaultFlowId,
  makeSequenceFlowId,
  makeStartEventId,
  makeEndEventId,
  makeBoundaryEventId,
  resolveCollision,
} from './synthesize-ids.js';

export {
  changesAJoin,
  isAlwaysTaken,
  isConstantTrueBody,
  isDisjointChoice,
} from './route-semantics.js';
export { conditionsAreDisjoint } from './disjoint-conditions.js';

export { parseJuel, renderRawFallback } from './juel.js';
export type { JuelNode } from './juel.js';

export { derivedName, HISTORY_TIME_TO_LIVE, irToXml } from './ir-to-xml.js';
export {
  dataConstructDropMessage,
  loopDroppedMessage,
  manualTaskMessage,
  xmlToIr,
} from './xml-to-ir.js';
export type { ImportWarning, ImportWarningCategory } from './xml-to-ir.js';
export {
  UnsupportedConstructError,
  UnsupportedElementError,
  UnsupportedServiceTaskFormError,
  UnsupportedFormFieldTypeError,
  UnsupportedEventDefinitionError,
  UnsupportedEventFeatureError,
  UnsupportedLoopCharacteristicsError,
  UnsupportedDocumentError,
  UnsupportedCallActivityError,
  UnsupportedVariableNameError,
  UnsupportedExtensionFormError,
  UnsupportedFormReferenceError,
  UnsupportedConditionExpressionError,
  UnsupportedGatewayShapeError,
  UnsupportedFormFieldConstraintError,
  UnsupportedErrorMappingError,
  UnsupportedAssignmentError,
  ElementFailsEveryRunError,
  ALWAYS_FAILING_SHAPES,
  LayoutError,
  MalformedDocumentError,
  SERVICE_TASK_FORM_ATTRIBUTES,
} from './errors.js';
export type { AlwaysFailingShape } from './errors.js';

export { astToIr } from './ast-to-ir.js';
export {
  irToDsl,
  isSynthesizedTerminalId,
  UNSTRUCTURED_MARKER,
} from './ir-to-dsl.js';
export type { PrintWarning, PrintWarningCategory } from './ir-to-dsl.js';
export {
  EMPTY_INPUT_MESSAGE,
  NO_PROCESS_MESSAGE,
  readableParseError,
  xmlInputProblem,
} from './host-messages.js';
