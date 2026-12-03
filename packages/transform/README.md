# @bpmn-script/transform

The conversion layer: the IR type definitions and the four transforms that move the processes of a file between formats.

Everything pivots on the IR, a small set of plain TypeScript objects in `src/ir/types.ts` that describe a process without committing to any one file format ([ADR-0007](../../docs/decisions/0007-intermediate-representation-ast-bpmn.md)).
Each transform converts between the IR and one neighboring format, so none of them has to know about any of the others.

```mermaid
flowchart LR
    DSL[".bpmnscript text"]
    AST["AST"]
    IR{{"IR"}}
    XML["BPMN 2.0 XML"]

    DSL -. "Langium parse" .-> AST
    AST -- astToIr --> IR
    IR -- irToDsl --> DSL
    IR -- irToXml --> XML
    XML -- xmlToIr --> IR
```

The four solid arrows are this package, and the dotted one is the parser from `@bpmn-script/language`.
`astToIr` turns the parsed DSL into IR, `irToXml` writes deployable BPMN XML and runs auto-layout for the diagram coordinates, `xmlToIr` reads an existing BPMN file back into IR, and `irToDsl` prints IR as `.bpmnscript` text.
Compiling is `astToIr` then `irToXml`, and decompiling is `xmlToIr` then `irToDsl`.

The IR names the engine settings it carries without a vendor prefix, and the `operaton:` prefix itself is applied inside `irToXml` alone.
Details the IR does not model at all, such as the process's `targetNamespace`, are attached there too.

## IR shape

The unit of the IR is a document: `type BpmnDocument = readonly [BpmnProcess, ...BpmnProcess[]]`, the executable processes of one file in document order ([ADR-0036](../../docs/decisions/0036-several-processes-in-one-file.md)).
A `BpmnProcess` represents one executable BPMN process, and a file with one process is a document of one.
All types live in `src/ir/types.ts` and are re-exported from the package root.

```ts
interface BpmnProcess {
  id: string;
  name?: string;
  documentation?: string; // bpmn:documentation, carried verbatim from a single plaintext child
  isExecutable: true; // always true (executable process)
  versionTag?: string; // operaton:versionTag, an author-supplied version label
  historyTimeToLive?: string; // operaton:historyTimeToLive, absent when the process sets none; the compiler writes P30D for a script without the setting
  candidateStarterUsers?: string; // operaton:candidateStarterUsers, comma-separated user ids stored as written
  candidateStarterGroups?: string; // operaton:candidateStarterGroups, comma-separated group ids
  isStartableInTasklist?: boolean; // operaton:isStartableInTasklist, absent means the engine default (true)
  jobPriority?: string; // operaton:jobPriority, an integer or an expression: the default for every job the process creates
  taskPriority?: string; // operaton:taskPriority, the same for every external task
  executionListeners?: ExecutionListener[]; // in the process's extensionElements, run when an instance starts and ends
  flowElements: FlowElement[];
  sequenceFlows: SequenceFlow[];
  errorDecls?: { name: string; code: string; message?: string }[]; // every error code the process raises, catches, or declares
  escalationDecls?: { name: string; code: string }[]; // the same for escalation codes; BPMN gives an escalation no message
}

type FlowElement =
  | StartEvent // kind: 'startEvent'  (+eventDefinition?, +initiator?, +formKey?, +formRef?, +formFields?, +formProperties?)
  | EndEvent // kind: 'endEvent'  (+eventDefinition?: a typed throw, a terminate, or a cancel; +inputParameters?)
  | UserTask // kind: 'userTask'  (+assignee?, +formKey?, +formRef?, +formFields?, +formProperties?, +variableDeclarations?, +candidateGroups?/candidateUsers?/dueDate?/followUpDate?/priority?, +loop?)
  | ServiceTask // kind: 'serviceTask'  (+binding: class | expression | delegateExpression | external | decision | builtin | connector, +resultVariable?, +element?: send | businessRule, +loop?)
  | ScriptTask // kind: 'scriptTask'  (+format, +code, +resource?, +resultVariable?, +loop?)
  | Task // kind: 'task'  (no binding; the engine passes straight through; +loop?)
  | ReceiveTask // kind: 'receiveTask'  (+messageName?, absent waits for the engine's own signal API; +loop?)
  | ExclusiveGateway // kind: 'exclusiveGateway'  (+defaultFlowId?)
  | ParallelGateway // kind: 'parallelGateway'
  | InclusiveGateway // kind: 'inclusiveGateway'  (+defaultFlowId?)
  | EventBasedGateway // kind: 'eventBasedGateway'
  | SubProcess // kind: 'subProcess'  (a nested FlowContainer; +element?: 'transaction'; +loop?)
  | CallActivity // kind: 'callActivity'  (+calledElement, +calls?: 'case', +binding?, +tenantId?, +businessKey?, +mapper?, +inMappings?/outMappings?, +loop?)
  | IntermediateThrowEvent // kind: 'intermediateThrowEvent'  (an emit; +binding? on a message; +inputParameters?/outputParameters?)
  | IntermediateCatchEvent // kind: 'intermediateCatchEvent'  (an await; +inputParameters?/outputParameters?)
  | BoundaryEvent; // kind: 'boundaryEvent'  (attached to an activity in the same container; +cancelActivity?: false)

interface SequenceFlow {
  id: string;
  sourceRef: string; // id of source FlowElement
  targetRef: string; // id of target FlowElement
  conditionExpression?: ConditionValue; // "${amount > 1000}", or a ScriptValue
  conditionDocumentation?: string; // the bpmn:documentation inside the condition
  takeListeners?: ListenerBinding[]; // run in order each time a token takes the flow, written with event="take"
}
```

Every event and activity kind above also carries the flat engine settings Operaton reads off a flow node: `asyncBefore`, `asyncAfter`, `exclusive`, `jobPriority`, and `retryCycle` (the `operaton:failedJobRetryTimeCycle` element body), plus `executionListeners`.
Only non-default values are stored, so `asyncBefore` and `asyncAfter` are `true` or absent and `exclusive` is `false` or absent.
On a node that carries a timer, `exclusive` is written on the `bpmn:timerEventDefinition` as well as on the event tag, since `BpmnParse.parseTimer` locks the timer job from the definition and the tag's copy reaches only the async continuation job.
The importer takes the definition's value, falls back to the tag's, and warns once when the two are written apart ([ADR-0021](../../docs/decisions/0021-operaton-engine-attributes-as-named-ir-fields.md)).
Every gateway kind carries the five settings and `executionListeners` too, written on the statement that synthesizes it, together with its `name`, the split's under plain keys and the join's under `join`-prefixed ones ([ADR-0040](../../docs/decisions/0040-what-a-synthesized-gateway-carries.md)).
A `StartEvent` and a `UserTask` share the form reference, `formKey` or `formRef` with its binding, so a start carries it on every start of the process scope and the import refuses an invalid pair only on the default start, whose form the engine parses.
They also carry `formFields`, the `operaton:formData` block: a `FormField` has a type (`string`, `number`, `boolean`, `date`, or `enum`), a label, a default, the `datePattern` a date is parsed with, an enum's `values`, its `constraints` in the order the engine validates them, each a name from the closed `FormConstraintName` union and a `config`, and its `properties`, the `operaton:property` entries.
A field with `businessKey: true` is the one the form's `businessKey` attribute names, and a form holds at most one ([ADR-0018](../../docs/decisions/0018-forms-and-field-injection.md)).
An `ExtensionProperty`, the entry of a field's and an external task's `operaton:property` list, has a `key` and an optional `value`, absent when the document writes none, which the engine stores as a `null` entry.
A `StartEvent` and a `UserTask` also carry `formProperties`, the `operaton:formProperty` list the engine reads beside the form data: a `FormProperty` has an `id`, a `name`, an optional type (absent when the document writes none), a `datePattern`, an enum's `values`, the `required`, `readable` and `writable` flags as booleans, a `variable`, an `expression`, and a `defaultValue` written as `default`, each absent when the document leaves it out.
A `UserTask` alone carries `variableDeclarations`, its `bpmn:property` children, each a `VariableDeclaration` of a `name`, a script variable `type`, an optional `id`, and `src`, `srcExpr`, `dst`, `dstExpr`, `link` and `linkExpr` as the text written ([ADR-0041](../../docs/decisions/0041-property-declarations-on-a-user-task.md)).

The seven activity kinds additionally carry `inputParameters` and `outputParameters`, the `operaton:inputOutput` block in declaration order.
An `IoParameter` is a name and one `IoValue`, tagged `text`, `script`, `list`, or `map`, so a value carrying two forms at once is unrepresentable rather than checked at runtime.
`IntermediateThrowEvent` and `IntermediateCatchEvent` carry both lists as well, and an `EndEvent` carries `inputParameters` alone, since the engine refuses an output parameter on an end event ([ADR-0021](../../docs/decisions/0021-operaton-engine-attributes-as-named-ir-fields.md)).
The same seven carry an optional `loop`, a `LoopCharacteristics` holding the `cardinality`, the `collection` and the `elementVariable` each run binds from it, a `completionCondition`, and `sequential`, which is `true` or absent because the engine runs the instances at once by default.
The count, the element variable and the completion condition each carry an optional `...Documentation` beside them, as a timer definition does for its `expression` and a conditional one for its `condition`: the `bpmn:documentation` inside that value's own element, with a documented element variable written as a named `bpmn:inputDataItem`.
`LoopCharacteristics` also extends `JobSettings` minus `jobPriority`: the four settings a repeated statement writes onto the `multiInstanceLoopCharacteristics` element itself, read by the engine onto each run rather than around the whole repetition ([ADR-0022](../../docs/decisions/0022-repetition-the-for-clause-and-its-per-run-job-settings.md)).
A conditional definition also carries `variableName` and `variableEvents`, each the text of the `operaton:` attribute as written and absent when the document leaves it out.
The import reads both spellings, `operaton:` and `camunda:`, and refuses an empty `variableName` and a `variableEvents` entry outside `create`, `update` and `delete` or empty, judged on the entries the engine's split yields.
A `variableEvents=""` imports absent with a `rewritten` warning, since the engine reads an empty list as every kind of change.
The singular `camunda:variableEvent` is an attribute Operaton never reads and keeps its not-imported warning.
A flow's `conditionExpression` and a conditional definition's `condition` are a `ConditionValue`: the UEL body with its wrapper, or, for a condition with a `language`, the `ScriptValue` a listener or a parameter carries, its code trimmed as the engine trims it and its `format` as the source spells it ([ADR-0038](../../docs/decisions/0038-script-conditions.md)).
`conditionSource` returns the text either form holds.
A `UserTask` also carries `taskListeners`, whose events are the six points of a task's human lifecycle, and `timeout` is the one that carries a timer.
An `ExecutionListener` and a `TaskListener` carry exactly one binding, tagged `class`, `expression`, `delegateExpression`, or `script`, the first three being three of the forms a service task binds by and the fourth an inline script, which no service task takes.
A flow's `takeListeners` are those bindings with no event, since the engine runs every listener on a flow when the flow is taken ([ADR-0020](../../docs/decisions/0020-listeners-reuse-on-inside-the-attribute-block.md)).

A `ServiceTask` binds to exactly one execution form, tagged by `binding.kind`: `class` (a Java delegate class, `operaton:class`), `expression`, `delegateExpression` (the DSL spells this one `delegate`), `external` (`operaton:type="external"` plus `operaton:topic`, written `service X(topic: "...")`), `decision` (`operaton:decisionRef` plus the shared version pinning, the optional `tenantId`, and `mapDecisionResult`, legal only when `element` is `businessRule`), `builtin` (`operaton:type="mail"`/`"shell"`, written `service X(type: "mail")`, a behaviour Operaton builds itself from the `fields` beside it), or `connector` (an `operaton:connector` extension element, written `service X(connector: "<id>")`).
The connector variant carries a `connectorId` and, when present, `inputParameters` (the connector's request) and `outputParameters` (variables set from its response), both absent rather than empty ([ADR-0035](../../docs/decisions/0035-connector-bindings.md)).
On a thrown message the exporter writes the connector into the message definition's extension elements, where the Connect plug-in reads it.

A `CallActivity` and a decision binding pin their callee with a `CallableBinding`, a `VersionBinding` or `{ kind: 'versionTag'; versionTag }`, and an optional `tenantId` (text or an expression, absent for the caller's own tenant).
A form reference keeps `VersionBinding`, since the engine refuses a version tag there.
`calls: 'case'` on a `CallActivity` makes `calledElement` a case key, written as `operaton:caseRef`, with the binding attributes under their `case` names, while the version tag keeps the attribute `calledElementVersionTag` ([ADR-0043](../../docs/decisions/0043-what-a-call-or-decision-step-pins.md)).
The external variant alone carries `taskPriority` (`operaton:taskPriority`, an integer or an expression), `properties` (an `operaton:properties` block keyed by `name`), and `errorMappings`, each an `ErrorMapping` of the `errorCode` a `bpmn:error` root is derived for and the `condition` an `operaton:errorEventDefinition` evaluates, since `BpmnParse.parseExternalServiceTask` reads the three and no other binding reaches it ([ADR-0017](../../docs/decisions/0017-service-task-bindings.md)).
`element` picks which of the three tags this node serializes to: absent for `bpmn:serviceTask`, `'send'` for `bpmn:sendTask`, `'businessRule'` for `bpmn:businessRuleTask`.
The tagged union makes "more than one binding" unrepresentable at the type level and keeps every `switch (binding.kind)` exhaustive.
A document naming more than one is resolved the way Operaton resolves it: `operaton:type` outranks the code attributes, then `class`, then `delegateExpression`, then `expression`, and on a business rule task an `operaton:decisionRef` outranks all of them.
A `type` this surface cannot carry therefore refuses the document rather than falling back to a code attribute the engine would never reach, and whatever the winner shadows is dropped with a warning naming it.
The `class`, `delegateExpression`, and `builtin` variants carry `fields`, a list of `FieldInjection` entries of a `name` and a `value`, and the first two carry them on a listener and a thrown message as well.
A value holding `${` or `#{` anywhere is exported as an `operaton:expression` child, which the engine evaluates as a composite, unless `literal` is set, which marks text the engine injects as written and exports as a `stringValue` ([ADR-0018](../../docs/decisions/0018-forms-and-field-injection.md)).

`SubProcess` is itself a `FlowContainer`, so the IR is recursive: a sub-process nests its own `flowElements` and `sequenceFlows` at any depth, and no sequence flow crosses a container boundary.
`element` picks which of the two tags it serializes to, absent for `bpmn:subProcess` and `'transaction'` for `bpmn:transaction`, which the DSL writes with the `attempt` head.
Operaton runs both tags through the same behavior class, so the tag changes nothing about how the block executes.
What it changes is that the engine accepts a cancel end inside the block and a cancel boundary on it, and refuses to deploy either anywhere else.

Event semantics ride on an `eventDefinition` field, optional on a start or end event and required on an intermediate throw, an intermediate catch, and a boundary event.
`terminate` and `cancel` join the union on an end event, `cancel` also on a boundary event, and both are payload-free: one stops every running path of its scope at once and the other gives up the block the end sits in.
Neither raises anything for a handler to catch by name, which is why the surface spells both on `end` instead of `throw`.
A compensation definition may sit on a start, an end, an intermediate throw, or a `BoundaryEvent`, but not on an intermediate catch.
On a throw or an end, an optional `activityRef` limits the compensation to one activity.
On a boundary event, `compensationHandler` holds the id of the handler activity, an ordinary flow element of the same container without sequence flows, and the export writes `isForCompensation="true"` on it and a `bpmn:association` with the id `Association_<boundary id>` beside the boundary.
`IntermediateCatchEvent` is restricted to message, signal, timer, condition, or link: the first four are the triggers a linear flow can block on and then continue past ([ADR-0026](../../docs/decisions/0026-intermediate-catch-events.md)), and link is the catching end of a pair added for the import direction ([ADR-0030](../../docs/decisions/0030-link-events-for-import-round-trip-symmetry.md)).
The document-level `bpmn:Error`, `bpmn:Escalation`, `bpmn:Message`, and `bpmn:Signal` roots are synthesized rather than modeled ([ADR-0023](../../docs/decisions/0023-event-roots-from-usage-and-declared-codes.md), [ADR-0024](../../docs/decisions/0024-event-trigger-payloads-paren-slot.md)).
A message or signal root comes from the names in use, an error or escalation root from the codes in use together with `errorDecls` and `escalationDecls`, which is where a declared root's `name` and message text live.
The message is an expression the engine evaluates when an error end event throws, so `astToIr` keeps its text as written, a `\${` included.
`irToDsl` prints an imported `${reason}` unescaped, which keeps it an expression ([ADR-0032](../../docs/decisions/0032-expressions-raw-templates-and-escapes.md)).
On a throw, the `signal` definition also carries `async`, `businessKey`, and `inMappings`, the payload the engine reads off the definition with the call activity's `operaton:in` reader, and a catch never carries them ([ADR-0024](../../docs/decisions/0024-event-trigger-payloads-paren-slot.md)).

`IntermediateCatchEvent` is a one-in, one-out node on the main flow, the topological twin of `IntermediateThrowEvent` and differing only in whether the token fires forward immediately or waits.
A link pair is the one exception: no flow leaves a link throw and none enters a link catch, and both carry `linkName`, the one fact that pairs them, since the engine matches the two ends by name in a table it keeps per deployed file.
The catch's id is the synthesized `Catch_<coord>` unless the `await` carries a name, which is what lets an imported catch keep the id it came with.

A token appears at a `BoundaryEvent` while its host activity (named by `attachedToRef`, a flow element of the same container) is running, entering from the host when the trigger fires rather than by traversing a sequence flow into it.
The host may be an event sub-process, whose id is the handler's name when the script gives it one ([ADR-0027](../../docs/decisions/0027-boundary-events-attached-to-an-activity.md)).
The import takes an error, escalation, message, signal, timer or conditional boundary there and refuses a cancel or compensation one, and the printer names the handler only when a boundary attaches to it, picking a free name when its id is a minted form or clashes.

An element with no outgoing flow is how the IR says a path stops: the engine ends the path there as it does at a none end event, and the compiler draws no end event for a `stop` ([ADR-0044](../../docs/decisions/0044-printing-the-original-flows-of-a-step.md)).
Routes on a step are the step's own flows with a `conditionExpression` each and the activity's `defaultFlowId` for `else`, with no gateway and no join.
The routes of a sub-process are the flows leaving it, so they belong to the container around it.
A member-block `on take` on a routed step goes on every route flow, ahead of the take lines opening that route's branch.
A join that a `stop` leaves with one flow is not drawn, unless it carries a label, job settings or listeners, which keep it.
[ADR-0014](../../docs/decisions/0014-restructure-the-ir-into-a-dsl-with-dominator-analysis.md) covers how the restructuring analysis treats that second control-flow entry, and [ADR-0027](../../docs/decisions/0027-boundary-events-attached-to-an-activity.md) the rest of the construct.
`cancelActivity` mirrors `StartEvent.isInterrupting` in storing only the non-default `false`, an `alongside` boundary.

## Public API

```ts
import { astToIr, irToXml, xmlToIr, irToDsl } from '@bpmn-script/transform';

const document: BpmnDocument = astToIr(langiumAstModel); // sync; every process block, in order
const xml: string = await irToXml(document, { exporterVersion: '0.1.0' }); // async; adds bpmndi: layout data
const { processes, warnings } = await xmlToIr(xmlString); // async; every executable process, discards DI, may throw
const { source, warnings: printWarnings } = irToDsl(processes); // sync; warns for what it cannot carry into the script
```

`exporterVersion` is written on `bpmn:definitions` and defaults to `0.0.0`.
`irToXml` of one process lays it out alone and writes no pool.
Two or more processes get a `bpmn:collaboration` with one participant per process, laid out one pool at a time and stacked top to bottom in one diagram (`src/pool-layout.ts`, [ADR-0009](../../docs/decisions/0009-auto-layout-and-expansion-hint.md)).
`irToDsl` prints each process as a block and joins the blocks with one blank line.
It writes a one-line script condition inline after its tag, and every script in the shortest fence of three or more backticks whose length occurs as no run of backticks in the script.
Import, print, compile and export keep every script language exactly as written, so `py` and `JavaScript` reach the engine unchanged, since Operaton may resolve an alias and its full name to different script engines ([ADR-0038](../../docs/decisions/0038-script-conditions.md)).
`src/index.ts` also exports the IR types, `isGateway`, `gatewayDefaultFlowId` and `conditionSource` for reading them at runtime, the deterministic id helpers, the JUEL parser (`parseJuel`, `renderRawFallback`), the `Unsupported*Error` classes, `LayoutError`, `MalformedDocumentError`, the `ImportWarning` and `PrintWarning` types, and the input checks the CLI and the extension share (`xmlInputProblem`, `readableParseError`).

## The import contract

Apart from the diagram interchange data ([ADR-0009](../../docs/decisions/0009-auto-layout-and-expansion-hint.md)), `xmlToIr` never drops an element without saying so.
What it cannot represent falls into two buckets, split where the engine's own parse splits them ([ADR-0012](../../docs/decisions/0012-honest-bpmn-import.md)).

Content the IR cannot express at all is refused: `xmlToIr` throws a subclass of `UnsupportedConstructError` before producing any IR, so there is no partial output.
Content Operaton refuses to deploy is refused the same way, since there is nothing that runs to write back, and the message says in plain words that the engine fails the deployment.
A shape the engine deploys and then fails on whenever it is evaluated is refused when the printed script would draw an error.
A form constraint or default the engine cannot use is in that group, since the engine fails whenever the form is rendered or submitted.
Where the printed script would draw a warning, the shape is carried with a `carriedAsWritten` warning instead.
A document that is malformed rather than unsupported, such as one moddle cannot read, one whose root is not `bpmn:definitions`, or one with a sequence flow whose `sourceRef` or `targetRef` resolves to nothing, throws a `MalformedDocumentError`, which the CLI reports as a parse failure and exits `2`.
Any other exception from `xmlToIr` is a bug, and the CLI exits `3`.
Content the IR does not carry (an extra Operaton extension attribute, a lane, a text annotation) comes back through the `warnings` array instead.
Every drop of a setting the engine reads says in plain words what the engine does with it and that the document written back runs without it, so a reader can tell a cosmetic drop from one that changes what runs.

Every BPMN element and every extension element `xmlToIr` cannot carry is reported, named by the tag the document spells and by its own id, and attributed to the element it sat on.
A construct is reported whole, so a dropped `bpmn:ioSpecification` names itself rather than each data input inside it.
The lane structure goes the same way, reported lane by lane, with anything hung on a lane or a lane set leaving with it.

The `camunda` namespace is read as the `operaton` namespace, attributes and elements alike, since `BpmnParse.OPERATON_BPMN_EXTENSIONS_NS` falls back to the camunda URI wherever the operaton spelling is absent.
The namespace URI is swapped in the document's `xmlns` declarations before it is parsed (the same URI inside a documentation body is text and stays), one warning per document says so, and the document written back carries `operaton:` alone.
A file declaring both prefixes keeps what the engine runs: `Element.attributeNS`, `elementNS`, and `elementsNS` look under the camunda URI only when the operaton one finds nothing, per attribute name on one element and per child tag name under one parent.
A `camunda:` attribute beside its `operaton:` twin, and every `camunda:` child sharing a tag name with an `operaton:` sibling, is left out with one `extensionAttribute` warning per element, so an `operaton:executionListener` beside a `camunda:executionListener` imports alone.
Children the engine fetches by tag alone import under both spellings: list items, map entries, and an external task's `errorEventDefinition`.
A connector is read under either prefix, and two on one service, send, or business rule task are refused.

`xmlToIr` turns CRLF and a lone CR into LF before it parses, as an XML parser does (XML 1.0 section 2.11) and Operaton's does, so script code, expression text and documentation reach the engine without a carriage return.
A `&#13;` character reference is not a line end and stays.

What is dropped without a warning is an attribute `xmlToIr` does not read, and it comes in two shapes.
One is an attribute in a foreign namespace written directly on a mapped BPMN element, which is where an editor parks its own bookkeeping.
The same attribute on an Operaton extension element the IR reads is reported, a whole foreign-namespace extension element is reported too, and an attribute written in no namespace at all that BPMN does not declare is reported as well, since no editor writes there.
The other is a BPMN attribute neither Operaton nor this surface reads, such as a process's `processType` or `isClosed`, or a send task's `messageRef`.
Each of those is content left out.
A lone `operaton:resource` on a sequence flow's condition expression or a conditional event definition's condition is the one exception that is reported rather than dropped: Operaton reads it only alongside a `language`, so on its own it reaches nothing, and the condition imports as the expression its body writes.

### Several processes

`xmlToIr` imports every process marked `isExecutable="true"`, since `parseProcessDefinitions` deploys each as a definition of its own, and reports one warning per process that is not marked.
The document keeps the order of the file.
The engine parses the error, escalation, message and signal roots once per file, so every process of the file shares them.
Each process receives the error and escalation declarations of the codes it uses, and an unused declaration goes to the first process.
Warnings about the document as a whole, such as the `camunda` namespace, fall back to the first process as their element.
`irToXml` merges the roots again: errors and escalations by code, messages and signals by name, and every id is unique across the file.
One error code declared with two messages, or with a message in one process and without one in another process that throws it, makes `irToXml` throw, since BPMNscript writes one error root per code.
A pool of the original and a message flow are diagram data to the engine and stay dropped with a warning each, and the rebuild of several processes draws one pool per process, named after the process.

### Refusals

Every class below extends `UnsupportedConstructError`, so catching that one classifies any refusal.
`src/errors.ts` carries the per-class detail and `src/xml-to-ir.ts` the exact conditions.

`UnsupportedDocumentError` covers a document Operaton refuses to deploy whole, or one this tool cannot read as a document of processes.
That is a `<!DOCTYPE>` declaration, which `Parser.setXxeProcessing` disallows, and an entity reference XML does not predefine, which the engine's parse fails on.
It is an `isSequential` or `triggeredByEvent` value outside `true` and `false`, which `Parse.execute`, the validating parse against `BPMN20.xsd`, refuses.
It is an id written on two elements, which the same validation refuses as a duplicate `xs:ID`, and an id outside the ASCII letters, digits, `_`, `-`, and `.` this tool reads, where the schema admits any letter.
It is a `bpmn:import`, which `BpmnParse.parseImports` fails on for every type but WSDL.
It is a process without an id, and a start event, a timer event, an event-based gateway, or a message or signal boundary event without one, which Operaton fails the deployment on.
It is also an error, escalation, cancel or conditional boundary event without an id, which Operaton deploys and then fails the run on, and the message says when the run fails.
An id minted for it would make the rebuilt document run where the source does not.
Any other flow element without an id imports under a minted one ([ADR-0010](../../docs/decisions/0010-deterministic-synthesized-ids.md)).
A refusal names such an element by its tag and container, as in `(a 'bpmn:userTask' without an id in 'p')`, since the minted id appears nowhere in the file.
And it is no `bpmn:process` at all, or several processes of which none is marked `isExecutable="true"`, which `parseProcessDefinitions` deploys none of.
The first three of those are refused by `refuseDocumentShapes` on the raw document text, before it is parsed, on a copy with the comments and CDATA sections cut out, so a `<!DOCTYPE` or an `&name;` inside a script body does not refuse the file.

`UnsupportedElementError` covers an element kind outside the supported subset, such as `bpmn:adHocSubProcess` or `bpmn:complexGateway`.

`UnsupportedServiceTaskFormError` covers a service, send, or business rule task that carries no execution binding the engine would reach, that carries an `operaton:type` outside `external`, `mail`, and `shell`, that carries two `<operaton:connector>` elements, or that carries an `<operaton:connector>` without a `connectorId` or with a blank one, which the Connect plugin refuses to deploy.
A mail or shell task refuses when it misses a field its behaviour's parse requires, names a field its behaviour class does not declare, or carries a shell field as an expression or a flag outside `true`/`false`.
A task also refuses on a class name that holds a `${` or `#{` expression, which `ClassDelegateUtil.instantiateDelegate` loads by the literal name, and on a delegate expression that is not exactly one template, which the engine evaluates to text and `ServiceTaskDelegateExpressionActivityBehavior.performExecution` refuses as a delegate.
A delegate expression or a class name holding an expression on a task or a thrown message refuses as `ElementFailsEveryRunError` instead, since the engine instantiates the binding each time the element runs.
A thrown message refuses on a binding shape this tool cannot read, a `mail`/`shell` type included, since BPMNscript carries a built-in type on a service, send, or business rule task alone ([ADR-0017](../../docs/decisions/0017-service-task-bindings.md)).
A service, send, or business rule task without a decision reference refuses when it carries `operaton:resultVariable`, or the older `operaton:resultVariableName`, beside `operaton:class` or `operaton:delegateExpression`, which `BpmnParse.parseServiceTaskLike` refuses to deploy ([ADR-0017](../../docs/decisions/0017-service-task-bindings.md)).
A business rule task refuses on an `operaton:mapDecisionResult` outside the four words the engine maps, empty included, on a `decisionRefBinding` of `version` without a version, and on one of `versionTag` without a `decisionRefVersionTag` or with an empty one.
The tenant and the version tag import as `tenantId` and a `versionTag` binding.
An empty `operaton:decisionRef` refuses as well: the engine still takes the decision path and fails to find a decision with the empty key whenever the step runs.
An empty `operaton:type` is a type outside the three, and an empty `operaton:delegateExpression` is not one template.
A blank `operaton:class` on a task or a thrown message counts as absent, since `parseServiceTaskLike` binds a class only when its trimmed text is non-empty: the next binding wins, the class is reported with an `extensionAttribute` warning, and a task or a thrown message with a blank class and no other binding refuses as one with no binding, since Operaton refuses to deploy either.

`UnsupportedFormFieldTypeError` covers a form field or a form property typed outside `string`/`long`/`boolean`/`date`/`enum`.
A form property without a type imports, since `FormTypes.parseFormPropertyType` allows one.

`UnsupportedFormFieldConstraintError` covers a form field constraint the engine refuses to deploy or the script cannot spell.
It also covers a bound on a type its validator refuses (`min` or `max` on a string field, `minlength` or `maxlength` on a number field) and a bound whose `config` is not an integer, since each fails every submission.
That is a constraint with no name, or a name outside the seven the surface takes, since `FormValidators.createValidator` fails the deployment on any name it has not registered.
It is also a `validator` or a bound with no `config`, and a name repeated on one field, which `DefaultFormHandler.parseValidation` deploys and this script holds once per field.

`UnsupportedFormReferenceError` covers a user task or the process's default start naming both a form key and a form reference, and a form reference with no binding, one outside `latest`, `deployment`, and `version`, or a `version` binding naming no version.

`UnsupportedVariableNameError` covers a call activity's `operaton:in` or `operaton:out` whose `source` or `target` holds a line break, which backticks cannot carry.
Any other name imports and prints in backticks where the plain form cannot spell it, so `<operaton:in source="1610" .../>` prints as ``in t = `1610` ``.
It also covers a user task's `bpmn:property` whose name, or id when it has no name, holds a line break.

`UnsupportedCallActivityError` covers a call activity naming neither a `calledElement` nor an `operaton:caseRef`, or both, which `BpmnParse.parseCallActivity` refuses to deploy.
A call naming a `caseRef` alone imports as a case call, and one with `caseBinding="versionTag"` is refused, since the engine looks a case up by key, deployment or version and the call fails whenever it runs.
It covers `calledElementBinding="version"` without a version, and a `versionTag` binding, on a process call, a case call or a decision, without its tag or with an empty one.
It covers a `variableMappingClass` that is empty or holds an expression and a `variableMappingDelegateExpression` that is not exactly one template, which `CallableElementActivityBehavior.getDelegateVariableMapping` fails on whenever the call runs.
And it covers an `operaton:in`/`out` carrying a `variables` other than `all`, a `source=""`, which `parseCallableElementProvider` refuses, a `source` or `sourceExpression` with no `target`, or none of the recognized shapes.

`UnsupportedEventDefinitionError` covers an event definition of the wrong kind for its position.

`UnsupportedEventFeatureError` covers an event of the right kind in a shape the surface cannot express or the engine refuses to deploy.
The conditions below are the ones a reader meets most, and `src/xml-to-ir.ts` holds the full list.
Among them, on the surface's side, is a process start carrying an escalation or compensation trigger, which Operaton ignores, a message start whose name is an expression, a sub-process start carrying a trigger, and a second start event in a sub-process or transaction.
A process start carrying an error trigger imports as a plain start with an `unmappedConstruct` warning, since `parseProcessDefinitionStartEvent` reads no error trigger and `selectInitial` counts the start as a plain one: a second plain or timer start beside it still refuses.
A thrown message refuses when its connector id is blank, and when its `resultVariable` sits beside `operaton:expression`, under which `parseServiceTaskLike` stores the expression's value and the script's throw has no slot for it.
A thrown signal's `operaton:in` refuses in the shapes a call activity's does, since the engine reads both with one reader.
A caught error or escalation variable (`operaton:errorCodeVariable` and its two siblings) holding a line break refuses, since backticks cannot carry it; any other name prints in backticks where the plain form cannot spell it.
A link definition naming no link refuses, and so does a sequence flow leaving a link throw or entering a link catch.
An error catch whose code is empty (`errorRef=""`, or an error root with `errorCode=""`) refuses: `ErrorEventDefinition.catchesError` treats only a missing code as catch-all, so the original catches an error thrown with the empty code alone.
A branch of a wait with several branches that leads to anything other than another wait refuses, and so does a branch-opening wait that another path also flows into.
A compensation boundary event pairs with its handler through the associations of its own block or of a block around it, and imports as `on <step>: compensation { }` ([ADR-0028](../../docs/decisions/0028-compensation-as-subprocess-undo-block.md)).
Without an association it imports as an empty undo block.
The import refuses a handler without a boundary event, a boundary with two handlers, a handler for two boundaries, a handler in another block than its step, an association outside the block of a repeated step, a flow into or out of a handler, a boundary event on a handler, an outgoing flow from a compensation boundary, two undo blocks on one step, and a throw whose `activityRef` refers to no activity.
`waitForCompletion="false"` on a throw and `cancelActivity="false"` on a compensation boundary drop with a warning.
A cancel boundary carrying `cancelActivity="false"` refuses.
An error root carrying an `operaton:errorMessage` and no code refuses, since nothing can key the message, and so do two error roots declaring one code with two different messages, since usage cannot recover which text was meant.
Two roots of one code where only one carries a message refuse too, when an error end event throws the one without it, since the engine throws that end event without the message and one declaration holds one.
A catch reads the code alone, so a root without a message merges into the declaration when only catches refer to it.
A `messageRef` or `signalRef` written as a qualified name resolves as `BpmnParse.resolveName` does: the prefix stands for the namespace the definitions element binds it to, and the root is found when that is the `targetNamespace` and the local part is its id.
One naming no root refuses on every position that catches or starts, a qualified one whose prefix is unbound or bound to another namespace included.
A catch whose `messageRef` is missing or leads to a root without a name or with a blank one refuses too, since the engine refuses to deploy it.
A thrown message (a message end or an intermediate throw) is the exception, because `BpmnParse` never reads its reference: a missing reference imports without a name, and a reference to no root or to a nameless root is dropped and warned, unless its prefix has no `xmlns` declaration, which refuses because the schema check at deployment reads the attribute as a QName.
On the engine's side, each naming the method: two or more plain or timer starts on the process (`selectInitial`), and a process or a sub-process with no start (`parseStartEvents`).
A sequence flow into or out of an event handler refuses (`parseSequenceFlow`), and so does a thrown message's `resultVariable` beside `operaton:class` or `operaton:delegateExpression` (`parseServiceTaskLike`).
A second catch of one link name anywhere in the file refuses (`parseIntermediateLinkEventCatchBehavior`), and so do two message starts of one name, in one process (`addEventSubscriptionDeclaration`) or in two (`BpmnDeployer.addMessageStartEventSubscription`).
An error end with no `errorRef` refuses, and so does an error or escalation throw whose root carries no code (`parseEndEvents`, `parseIntermediateThrowEvent`).
An escalation throw with no `escalationRef` or one naming no root refuses, and so does an escalation catch naming no root (`findEscalationForEscalationEventDefinition`, `createEscalationEventDefinitionForEscalationHandler`).
Two `bpmn:signal` roots sharing a name refuse (`parseSignals`).
A cancel definition refuses on an end outside a `bpmn:transaction`, on a boundary whose host is not one, and on a second cancel boundary of one block.
A wait with several branches carrying `operaton:asyncAfter` refuses (`parseEventBasedGateway`, [ADR-0021](../../docs/decisions/0021-operaton-engine-attributes-as-named-ir-fields.md)).

`UnsupportedGatewayShapeError` covers an exclusive gateway whose outgoing flows `BpmnParse.validateExclusiveGateway` fails the deployment on, quoting the engine's own sentence: no outgoing flow, one outgoing flow carrying a condition, a default flow carrying a condition, or a flow without a condition that is not the default, beside a default or beside another unconditioned flow.
One conditioned flow beside one plain flow with no default imports, since the engine deploys it and takes the plain flow as the default.

`UnsupportedLoopCharacteristicsError` covers a multi-instance repetition on an event handler, which its trigger enters rather than repeats, and a multi-instance repetition anywhere in a shape this surface cannot write back.
That is an `operaton:outputParameter` beside it, which `BpmnParse.checkActivityOutputParameterSupported` fails the deployment on, a `bpmn:loopCardinality` body or an element name it cannot spell, or a combination Operaton refuses to deploy.
A `bpmn:completionCondition` that is empty or not one template refuses too, since the engine reads it as a string and fails whenever it evaluates it.
That is `ElementFailsEveryRunError` only on a repetition whose count is a constant whole number the engine evaluates the condition after: two or more when sequential, one or more when parallel.
A sequential repetition of one instance never reads it, and a count that is an expression or a collection may give no instance.
Those keep this refusal, and a bare body there imports with a `behaviourChanged` warning.
A `bpmn:loopCardinality` template with a space or a line break before or after it refuses as well: the engine does not trim that body, so it evaluates to text with the padding, which `MultiInstanceActivityBehavior.resolveLoopCardinality` cannot read as a number.

`UnsupportedExtensionFormError` covers extension content in a shape this surface cannot write or the engine refuses.
On the surface's side, that is an input/output value form it cannot write, a listener naming no binding or an event outside its position's (such as `take` on a gateway, which `parseExecutionListenersOnScope` refuses to deploy as well), a `timeout` listener with no timer or two, and an injected field naming no value slot or both of its literal ones.
It is an input/output parameter `name` holding a line break, which backticks cannot carry, since the engine sets the variable under that name.
It is two input or two output parameters sharing a name, which `IoMapping.executeInputParameters` runs both of with the last write winning.
It is a script language outside the shape of a fence tag (a letter followed by characters other than whitespace and backticks), such as `my lang` or `${day<3}`, which no known script engine has, so the engine deploys it and fails whenever the script runs.
It is a script loaded from a static path whose scheme is neither `classpath` nor `deployment`, which `ResourceUtil.loadResourceContent` throws on whenever the script runs, and a script body ending in a backtick, which the closing run of any fence would join.
It is a form field or a form property whose `id` holds a line break, which backticks cannot carry, since the id is the variable the engine sets or keys the value in the form data, and a form property `required`, `readable` or `writable` flag outside the ten spellings `BpmnParse.parseBooleanAttribute` reads, which fails the deployment.
It is a `bpmn:property` on a user task with neither a `name` nor an `id`, which `parseProperty` fails the deployment on.
On the engine's side, each naming the method: an `operaton:inputOutput` on a start event or a boundary event (`ensureNoIoMappingDefined`), on any gateway or on an event handler (`checkActivityInputOutputSupported`), and an `operaton:outputParameter` on an end event (`checkActivityOutputParameterSupported`).
A second `operaton:inputOutput`, `operaton:formData`, `operaton:properties`, or `operaton:failedJobRetryTimeCycle` on one element refuses, since `Element.elementNS` throws on it.
The retry cycle's reader runs on an async step, a timer-driven event or a typed throw alone, and the refusal says so rather than gating on it.
An execution listener with `class=""` or `delegateExpression=""` refuses (`parseExecutionListener`), and so does a `jobPriority` or `taskPriority` that is neither an integer nor an expression (`parsePriority`).
A script task with an empty `scriptFormat` or with neither a body nor a resource refuses (`ScriptUtil.getScript`).
A user task's `bpmn:property` with `src`, `srcExpr`, `link` or `linkExpr` and no `dst` refuses as `ElementFailsEveryRunError`, since `VariableDeclaration.initialize` writes the starting value under `dst` alone and fails each time the task starts; a `dstExpr` does not stand in for it.
A `link` with no `src` refuses as well, since `initialize` copies the variable `src` refers to and finds none.
An execution or task listener binds code the engine fails on every time the event fires when its `class` is empty or holds an expression, or its `delegateExpression` is not exactly one template (`ClassDelegateUtil.instantiateDelegate`, `DelegateExpressionExecutionListener.notify`, `DelegateExpressionTaskListener.notify`).
A task listener with a blank `class` or a `class` holding an expression, or a `delegateExpression` that is not one template, refuses as `ElementFailsEveryRunError` where the engine runs it for every task: on `create` and `complete`, and on `assignment` when the task has a fixed `operaton:assignee` and no `create` listener, since the engine fires `assignment` right after `create` only when the assignee was set and a `create` listener may clear it again.
On `update`, `delete`, `timeout` and any other `assignment` the listener runs only on an API call, a cancel or a timer, so it keeps the refusal as `UnsupportedExtensionFormError`.
A form field default the engine cannot use refuses: a `number` default that is not an integer (`LongFormType.convertValue`), an ISO date default on a `date` field with no `pattern`, which `DateFormType` reads under `dd/MM/yyyy`, and a literal default on an `enum` field that names none of its values (`EnumFormType.validateValue`).
A quoted default holding a template is evaluated first and passes.
A user task's `dueDate` or `followUpDate` that is not a period, an ISO date-time, or a text holding an expression refuses as `ElementFailsEveryRunError`, empty included, since `DueDateBusinessCalendar.resolveDuedate` fails when the task is created.
An ISO date-time is anything Joda's `ISODateTimeFormat.dateTimeParser` reads, such as `2020-12-3`, `+2020-12-03`, or a time alone after its `T`.

`UnsupportedErrorMappingError` covers an `operaton:errorEventDefinition` on an external task carrying an `errorRef` and no `expression`, which `parseOperatonErrorEventDefinitions` fails the deployment on, and an `errorRef` naming an error root with no code.
It also covers an `expression` with text around a template, which the engine evaluates to text and `ExternalTaskEntity.errorEventDefinitionMatches` never matches against the `true` it needs.
A body with no opener is not refused: it is the literal string the engine compares with `true`, so it is carried as that string, printed quoted (`error PAYMENT_DECLINED when "true"`) and compiled verbatim, and the validator warns that it never matches.
A body that opens with a template and holds no other template, such as `${a}=="ok"`, is carried and printed as written, so it rebuilds unchanged.
A padded body or one nesting a second template is refused, since the printer would write a different expression.

`UnsupportedAssignmentError` covers a user task carrying a `bpmn:humanPerformer` beside `operaton:assignee`, which `parseUserTaskCustomExtensions` refuses as a duplicate assignee, and more than one `bpmn:humanPerformer`, which `parseHumanPerformer` refuses.

`UnsupportedConditionExpressionError` covers a sequence flow's condition typed through `xsi:type` as anything but `tFormalExpression`, which `parseConditionExpression` fails the deployment on.
A condition with a `language` imports as a script condition ([ADR-0038](../../docs/decisions/0038-script-conditions.md)), and the error covers the shapes of it the engine cannot run.
That is an empty `language`, which `ScriptUtil.getScript` refuses to deploy, and an empty script without an `operaton:resource`, which `ScriptCondition.evaluate` fails on whenever it evaluates the condition.
A language outside the shape of a fence tag, a script path with a scheme the engine cannot load, and a body ending in a backtick refuse as in every other script slot.
A condition the engine evaluates to text on a flow it reaches refuses as `ElementFailsEveryRunError` instead, see below.
On a flow the engine never evaluates, a body with text around a template (`${a} == "true"`, `${a}&&${b}`) or with no opener that cannot be wrapped as one template (`{a < 4}`) still refuses here, since the script cannot write it back as the same expression.
A repetition's `bpmn:completionCondition` with a padded body refuses as `UnsupportedLoopCharacteristicsError`, since `MultiInstanceActivityBehavior.completionConditionSatisfied` reads it untrimmed.
The body of a flow or a conditional event is trimmed first, as `BpmnParse` trims it, and a script condition keeps its code trimmed.
A composite loop count prints quoted and is carried.

`ElementFailsEveryRunError` covers a model Operaton deploys that holds an element failing every time it runs: its message reads "the model deploys, but `<element>` fails every time it runs" and one note names the cause.
It extends `UnsupportedConstructError`, so the CLI refuses it as any other construct, and it carries the `elementId` and a `shape` key from the exported `ALWAYS_FAILING_SHAPES`, which a harness groups on instead of the message.
A shape is listed only where the engine source shows the failure on every run of the element, whatever the variables hold, so a failure that depends on data, the classpath, an installed script engine or a form API call is refused under its own class.
Refusals fire in document order, and a model refused earlier for another construct keeps that refusal.

| Shape key                                                                                                                             | The element                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `flow-condition-without-opener`, `flow-condition-text-around-template`, `flow-condition-empty`                                        | a sequence flow condition, where the engine evaluates the flow                                                      |
| `conditional-event-condition-without-opener`, `conditional-event-condition-text-around-template`, `conditional-event-condition-empty` | a condition on an intermediate catch outside an event-based gateway, a boundary event or an event sub-process start |
| `completion-condition-without-opener`, `completion-condition-text-around-template`, `completion-condition-empty`                      | a completion condition on a repetition with a constant count the engine asks it after                               |
| `delegate-expression-not-one-template`                                                                                                | a delegate expression the engine runs that is not one template                                                      |
| `task-listener-blank-class`                                                                                                           | a task listener with a blank `class` on `create`, `complete`, or `assignment` of a task with a fixed assignee       |
| `task-property-without-dst`, `task-property-link-without-src`                                                                         | a user task's `bpmn:property` that reads a source with nowhere to write it, or a `link` with no `src`               |
| `task-date-unreadable`                                                                                                                | a user task's due or follow-up date that neither engine parser reads                                                |
| `task-priority-not-a-number`                                                                                                          | a user task's priority that is no whole number, or has text around a template that no whole number holds            |
| `loop-cardinality-text-around-template`                                                                                               | a repetition count with text around a template that no whole number holds                                           |
| `transaction-without-start`                                                                                                           | a `bpmn:transaction` with no start event                                                                            |
| `class-name-holding-expression`                                                                                                       | a `class` holding an expression on a task, a thrown message, or a task listener the engine runs for every task      |

A flow condition counts only where the engine evaluates the flow.
A flow out of a parallel or event-based gateway, a default flow and a flow behind an unconditioned route of an exclusive gateway are never read, and a body without an opener on one of them is wrapped and reported as a `behaviourChanged` warning instead.

A conditional event's condition counts where the engine evaluates it with no variable change: an intermediate catch, a boundary event and an event sub-process start, each when its element or scope is entered.
A conditional start of the process is never evaluated when the process starts by key.
The branches of an event-based gateway are evaluated in an order the document does not fix and stop at the first that holds.
Text on either is refused as an unsupported event feature.
A user task's priority holding a template after other text counts when the text outside the templates has a character no whole number has, as `n${a}` does.
`1${n}` may still read as a whole number, so it refuses as `UnsupportedExtensionFormError` only because the script writes a priority as a whole number or an expression that opens with a template.

### Import warnings

`xmlToIr` returns `{ processes, warnings }`, and each `ImportWarning` names one construct the import dropped or changed, or one it carried whole that the engine will not run as written.
`warnings` is `[]` for input that round-trips cleanly.

```ts
interface ImportWarning {
  elementId: string; // BPMN id of the element the dropped content was attached to
  category:
    | 'extensionAttribute'
    | 'lane'
    | 'label'
    | 'unreferencedRoot'
    | 'documentation'
    | 'unmappedConstruct'
    | 'rewritten'
    | 'behaviourChanged'
    | 'carriedAsWritten';
  message: string; // names the concrete construct
  engineReads?: true; // present when the drop is of content Operaton reads; never false
}
```

`engineReads` is independent of the category.
It is present and true on a warning that reports a drop of content Operaton reads when it deploys or runs the original, and absent on every other warning.
A caller can pick out the drops that change what runs without parsing the message.

`extensionAttribute` covers an Operaton extension the IR does not read off the element carrying it: an `operaton:` element the moddle extension does not declare, a foreign vendor namespace, and an attribute with no IR field at all such as `operaton:formHandlerClass`.
The question is asked per owner kind, so an `operaton:formData` on a service task is reported: no IR node reads it there.
Where the owner is one the engine does read the setting on, the warning says what the engine does with it and that the document written back runs without it.
The importer carries a process's and a gateway's execution listeners, a process's `jobPriority` and `taskPriority`, `formKey` and `formRef` on a start, a form field's `businessKey`, `operaton:inputOutput` on an end, throw or catch event, `async` and the `operaton:in` payload on a thrown signal, the injected fields of a thrown message bound by class or delegate, a sequence flow's execution listeners, and the form properties of a user task and of the process's initial start.
The drop that remains is `formHandlerClass` on the process's own start (`parseStartFormHandlers`).
A mapping on a link catch is dropped with the note that Operaton runs it, since an `await link` has no block to hold one, and a mapping on a link throw is dropped with the note that the engine creates no activity for it.
Each of these carries `engineReads`.
A `formProperty` on any other element, a start nested in a sub-process or a later start of the process included, is dropped as one the engine never reads there, since `DefaultFormHandler` parses it for a user task and the initial start alone.
A `formData` `businessKey` that names no field of its form is dropped without it, with the note that Operaton marks only a field with that id, so the rebuilt document runs the same.
A form reference on a start nested in a sub-process is dropped with the note that Operaton opens a start form on the default start alone, as is an invalid form key and form reference pair on a start of the process scope that is not the default start.
An injected field dropped because its evaluated text has no spelling the round trip keeps, or because it declares no name, carries `engineReads` too.
A `failedJobRetryTimeCycle` written as an attribute is reported with its own sentence: the engine reads the element form alone.
A timer event's `exclusive` that differs from its timer definition's (each true when absent) is reported, since the IR keeps one value for both jobs and takes the definition's; the warning carries `engineReads` when the event has an async continuation.
A timer-started event sub-process's own `exclusive`, `jobPriority`, or `retryCycle` is dropped with a warning: that copy reaches only the sub-process's async continuation job, and the `on timer` head the handler prints as spells those keys for the timer job its start event creates.
An `operaton:initiator` or an `operaton:formData` on a start nested in a sub-process is reported the same way: `parseScopeStartEvent` reads no `operaton:` attribute there and `parseStartFormHandlers` runs for a process start alone.
It is asked again of every extension child the IR does read, so an unread attribute there is reported rather than leaving with the element that imports: an undeclared `operaton:` or foreign-namespace attribute on a listener or an input/output parameter, and the `id`/`name` decoration on an `operaton:value` list item.
An `operaton:taskListener`'s `id` is consumed without a word: on a `timeout` listener it is the key `BpmnParse.parseTimeoutTaskListener` requires and the export mints one per timeout listener from the task id, and on every other event `parseTaskListener` never reads it.
The same `operaton:value` tag on a form field is an enum value the IR reads, `id` and `name` included.
An injected field drops in two shapes.
The first rides a binding other than `class`, `delegate`, or a built-in `type`, since Operaton hands no field list to any other.
The second has an `operaton:expression` child that holds no `${` or `#{` and a backslash, which written back as a `stringValue` would be injected as text instead of evaluated.
An `operaton:expression` child that holds an opener anywhere, `Hello ${name}` and an indented `  ${name}` included, imports as an expression field and prints as a plain quoted string with its whitespace kept.
A `stringValue` or `operaton:string` whose text holds `${` or `#{` anywhere is carried with `literal` set, and the printer writes it with a backslash before every opener, `"Total \${x} due"`.
A form field drops three things the engine never reads, each warning naming the method that ignores it: a `datePattern` off a `date` field, `operaton:value` children off an `enum` field, and a `config` on a `required` or `readonly` constraint.
An external task's `operaton:taskPriority`, `operaton:properties`, or `operaton:errorEventDefinition` on a service, send, or business rule task bound by class, expression, delegate expression, decision, or a built-in mail or shell type is reported here too, one warning per item, since `parseExternalServiceTask` alone reads them and the step runs without them either way.
On a thrown message the same three are reported by their reader, and so is an injected field unless the binding is a class or a delegate, which carries it: with `operaton:type="external"` the sentence says `parseExternalServiceTask` reads it off the message definition (or off the event, for `operaton:properties`) and this surface's throw has no position for it, so the document written back runs without it.
With any other binding, the sentence says the engine never reads it there.
A thrown message is a service task to the engine: `parseIntermediateThrowEvent` and `parseEndEvents` hand its message definition to `parseServiceTaskLike`, so every binding word, the injected fields, the result variable, the priority, and the error mappings are read off it, and a throw carrying the binding and the fields of a class or a delegate drops or refuses each of the rest.
A `resultVariable` beside `external` or no binding on a thrown message is dropped with a warning that `parseServiceTaskLike` hands it to an expression binding alone.
The `errorCodeVariable` and `errorMessageVariable` on such a definition warn as they do on a thrown error: the engine stores them and reads them off the catching definition alone.
A task's `operaton:property` is keyed by `name`, as `BpmnParseUtil.parseOperatonExtensionProperties` reads it, and a form field's by `id`, as `DefaultFormHandler.parseProperties` reads it, so each side reports the other attribute as unread.
An entry missing its key is skipped with a warning, and one missing its value imports without one, the `null` entry both readers store.
A repetition naming its collection in both the BPMN and the `operaton:` spelling keeps the one `MultiInstanceActivityBehavior.resolveNrOfInstances` reads and reports the other: when exactly one of the two is an expression (a value containing `{`), that one, since `parseMultiInstanceLoopCharacteristics` stores an expression and a variable name in two fields and the expression field is read first.
Otherwise it keeps the `bpmn:loopDataInputRef`, which the engine writes into the one field second.
An element variable named in both spellings keeps the `bpmn:inputDataItem`, written second into the engine's one field.
A connector on a service, send, or business rule task is read as the binding, since the Connect plugin replaces whatever behaviour the step's other attributes built.
The plugin trims the id, so the importer does too.
Each implementation or decision attribute beside the connector is dropped with a warning that it has no effect alongside `operaton:connector`.
The refusals `parseServiceTaskLike` raises for that attribute still apply.
The connector's `operaton:inputOutput` becomes `request` and `response` parameters: input names are keys of the request and output names are variables.
A connector on an element the plugin never reads, such as a user task or an end event element, is dropped with the other extension content the engine ignores.
An implementation attribute that a higher-ranked one shadows is reported here too, on a service, send, or business rule task, on a thrown message, and on a call activity naming both of its variable-mapping attributes, since Operaton never reads past the binding it resolves.
An `operaton:in`/`out` on a call activity naming more than one shape keeps the one `parseCallableElementProvider` reads first and reports the rest: `variables="all"` ahead of a `source`, `sourceExpression`, or `target`, a `source` ahead of a `sourceExpression`, and a `businessKey` ahead of them all, which `parseInputParameter` takes while reading nothing else off that element.
A second `businessKey` keeps the last, as `setBusinessKeyValueProvider` overwrites.
Listeners repeat freely: several on one event import in document order, which is the order `CoreModelElement.addListenerToMap` and `TaskDefinition.addTaskListener` run them in.
A listener naming two or more bindings keeps the first in the order `parseExecutionListener` and `parseTaskListener` read them (`class`, `expression`, `delegateExpression`, then an `operaton:script` child) and reports each loser.
An empty `name`, `label`, `defaultValue`, `operaton:assignee`, `operaton:initiator`, or `operaton:resultVariable` is read as the empty text in the same way and carried as `""`, so the document written back spells the attribute as the source did.
An empty `operaton:errorCodeVariable`, `errorMessageVariable`, `escalationCodeVariable`, or `elementVariable`, and an empty `bpmn:inputDataItem` name, are dropped with `engineReads`: the engine stores a value under the empty name, which the script cannot write.
An empty attribute the engine refuses to deploy or fails on every run is refused ([Refusals](#refusals)).
Every other reader folds an empty attribute into an absent one.
A timer under a task listener that is not a `timeout` is dropped with a warning, since `parseTaskListener` reads no event definition there.
An input/output parameter carrying body text beside one nested value keeps the nested value and reports the text, as `BpmnParseUtil.parseNestedParamValueProvider` reads it.
An engine setting or a listener on a link throw is reported here as well, one warning per item: Operaton creates no activity for a link throw and so never reads them, and the re-exported document runs the same without them.
Attribution is exact wherever moddle ties the content to its owning element.
The few undeclared `operaton:` elements it cannot pin down are reported once against the process id instead, coarser but still reported.
A call activity's `variableMappingClass` and `variableMappingDelegateExpression` import into the IR's `mapper` field, since Operaton runs a mapping delegate after the declared `in` and `out` mappings rather than in place of them ([ADR-0019](../../docs/decisions/0019-a-call-activitys-variable-mapping.md)).

`lane` covers a `bpmn:Lane`, one warning per lane, a lane nested in a `bpmn:childLaneSet` included.
The flat IR has no lane concept, so every step lands in one process and the assignment goes.

`label` covers a `name` on an event handler, a throw end event, an intermediate throw, an intermediate catch, or a boundary event.
Those read from their trigger and code, so a label has nowhere to render.
A link event's `name` is written from its link name on export, so a `name` equal to the link name is derived and a differing one alone is reported.
A sequence flow's `name` is reported here when it differs from the label the rebuilt document derives, which is the condition's body inside its `${...}` on a UEL condition, the trimmed code on a script condition (or its path, for a loaded one), and nothing on a plain flow.
`name=""`, which the Modeler writes on every unconditioned flow, counts as no label.
It also covers a label on a start whose id is the one the compiler mints for its container (`StartEvent_<container>`), since a script cannot spell that id back and the statement that would have carried the label is left out whole.
A label on an end under such an id (`EndEvent_<container>`, or `EndEvent_<boundary>` for a boundary escape) makes the end print under its reserved id, and the print reports it.
Any other id prints as written, in backticks where the `ID` terminal cannot spell it ([ADR-0010](../../docs/decisions/0010-deterministic-synthesized-ids.md)).

`unreferencedRoot` covers a `bpmn:Message` or `bpmn:Signal` root that nothing in the file references, a receive task's `messageRef` included.
It also covers an error or escalation root carrying no code, which nothing can key it by, unless it is an error root carrying an `operaton:errorMessage`, which refuses.
One carrying a code imports as a declaration whether or not anything raises it.

`documentation` covers `bpmn:documentation` at every position where `label` above is warned, for the same reason: an event handler, a throw end event, an intermediate throw, an intermediate catch, a boundary event, and a start or an end whose id is the one the compiler mints for its container.
It also covers a `bpmn:documentation` on a position that reads no `name` at all: the definitions root, an event definition, an external task's `operaton:errorEventDefinition`, an Error/Escalation/Message/Signal root, a multi-instance loop characteristics element, a `bpmn:inputDataItem` without a name, and a sequence flow.
A second `bpmn:documentation` child on one element, or one whose `textFormat` is set to anything but plaintext, falls under the category regardless of position.
On a user task that drop carries `engineReads`, since Operaton makes the documentation the description of each task.
Everywhere else the text is carried onto the IR node alongside its `name` ([ADR-0012](../../docs/decisions/0012-honest-bpmn-import.md)).

`unmappedConstruct` covers BPMN content no reader on this transform reads, one warning per construct.
It includes the `messageRef` of a thrown message that leads to no root, which the engine never reads.
Beside the process, it covers a `bpmn:collaboration`'s participants and message flows, which `BpmnParse.parseCollaboration` records for the diagram alone, with one warning per pool naming the process it wraps and one per message flow naming its ends.
A pool the rebuild of several processes draws again (it wraps an imported process and is unnamed, named like the process, or named after the humanized id of a nameless one) draws none.
It also covers a process not marked `isExecutable="true"` beside an executable one, which `parseProcessDefinitions` does not deploy either, and a root element other than the error, escalation, message, and signal roots the events resolve against, such as a `bpmn:category`, a `bpmn:dataStore`, a `bpmn:itemDefinition`, or a `bpmn:interface`.
On an element it touches: an artifact on a process or sub-process (a `bpmn:textAnnotation`, its `bpmn:association`, a `bpmn:group`), a `bpmn:ioSpecification`, a `bpmn:property` on anything but a user task, a data association, a `bpmn:auditing` or `bpmn:monitoring` block, and a resource role the engine reads nothing of.
A user task's `bpmn:property` imports, and its `itemSubjectRef` and a `bpmn:dataState` inside it drop under this category, its documentation and any other extension content under their own.
On a user task a `bpmn:humanPerformer` and a `bpmn:potentialOwner` are read instead, the way `BpmnParse.parseTaskDefinition` reads them: the performer's formal expression is the assignee, each owner's is split as `parseCommaSeparatedList` splits it into `user(x)` candidate users and `group(x)` or bare candidate groups, and the role-derived entries come before the `operaton:` attribute's own, in the engine's order.
That split runs on the commas outside an expression alone, so a list written as one `${...}` or `#{...}` body stays a single entry.
One `rewritten` warning per role names the rewrite, since the script writes `assignee`, `candidateUsers`, and `candidateGroups` and the exported document carries the Operaton attributes alone.
The engine builds the same identity links from either spelling ([ADR-0012](../../docs/decisions/0012-honest-bpmn-import.md)).
An `operaton:potentialStarter` on the process is read the same way, as `parseStartAuthorization` reads it: its formal expression is split onto `candidateStarterUsers` and `candidateStarterGroups` after the attributes' own, with one `rewritten` warning per element naming the rewrite.
One carrying no formal expression is dropped, since the engine reads nothing else off it.
What the engine reads nothing of stays a drop: a `bpmn:performer` or a bare `bpmn:resourceRole`, a role with no `bpmn:formalExpression` child (a `bpmn:expression` typed `tFormalExpression` through `xsi:type` included, since the engine fetches the child by tag), a role's `resourceRef` or parameter binding, and any role on an activity other than a user task.
A `startQuantity` or `completionQuantity` other than `1` on an activity is reported here too: BPMN declares both with a default of `1` and `BpmnParse` never reads either, so the step runs as if it read `1`, which is what the source document runs.
On a repetition: the `bpmn:loopDataOutputRef`, `bpmn:oneBehaviorEventRef`, and `bpmn:noneBehaviorEventRef` references and a `behavior` other than `All`, all of which Operaton parses and then never reads, and a `language` on a `bpmn:completionCondition`, which `parseMultiInstanceLoopCharacteristics` hands to `createExpression` as bare text.
An `operaton:jobPriority` there joins them, since Operaton reads a job priority off the step and never off the repetition element.
A `bpmn:standardLoopCharacteristics`, with its `bpmn:loopCondition` child, drops whole rather than importing as a repetition: Operaton's own parser looks only for a multi-instance child there, so the activity deploys through its ordinary path and runs once regardless of what the source declared.
As a flow element in its own right: a `bpmn:dataObject` (with anything nested under it, such as a `bpmn:dataState`), a `bpmn:dataObjectReference`, or a `bpmn:dataStoreReference`, at process level and inside a sub-process alike.
None of the three is something a `bpmn:sequenceFlow` can point at, so dropping it leaves no hole in the graph, and Operaton keeps process variables in its own store regardless.
On a `bpmn:transaction`: the `method` and `protocol` attributes, which Operaton never reads, and `triggeredByEvent="true"`, which it ignores on that tag and runs the block as an ordinary step of the surrounding flow.
On a wait with several branches: an `instantiate="true"`, and an `eventGatewayType` other than `Exclusive`, neither of which Operaton's own parser ever reads.
On any step: a `default` naming one of the step's own outgoing flows is carried, since `BpmnActivityBehavior.handleNoTransitions` takes it when no other route holds, and the printed script writes it as the fallback of the block the step's routes print as.
A `default` naming any other flow is dropped with a warning, since `handleNoTransitions` finds no flow to take and fails the step.
An `operaton:errorEventDefinition` on an external task written with no `errorRef` is skipped with a warning, as `parseOperatonErrorEventDefinitions` skips it.
The category also covers an attribute written without a namespace that BPMN does not declare, attributed to the element carrying it.

`rewritten` covers content imported in a changed form that the engine reads as the source, where nothing is dropped.
A `#{...}` body in a flow condition, a conditional event, a completion condition, a cardinality or an error mapping that prints as DSL is written back as `${...}`, with one warning per body (`'#{' on 'Flow_1' is written back as '${'`, with the note that Operaton evaluates both openers the same way).
A raw-template slot keeps either opener verbatim, and a body that does not print as DSL stays a quoted raw template with its opener ([ADR-0032](../../docs/decisions/0032-expressions-raw-templates-and-escapes.md)).
The `camunda` namespace, when the document declares it, is reported once against the process: it was read as the `operaton` namespace and the document written back carries `operaton:` alone.
A `bpmn:manualTask` is imported through the same mapper as `bpmn:task`: `ManualTaskActivityBehavior` and `TaskActivityBehavior` differ in nothing Operaton reads, so token flow, waiting, listeners, async, and job configuration are unchanged, but `HistoricActivityInstance.getActivityType()` reports `task` where the source wrote `manualTask`, and the warning names that rewrite.
A `bpmn:intermediateThrowEvent` carrying no event definition, the Modeler's milestone marker, imports as a plain step the same way: `parseIntermediateThrowEvent` gives it `IntermediateThrowNoneEventActivityBehavior`, which only leaves, and history reports `task` where the source reports `intermediateNoneThrowEvent`.
A spelling the engine reads as one of its own is imported under the spelling this tool writes, with a warning naming the rewrite.
`operaton:async="true"` on a flow node imports as `asyncBefore` (`BpmnParse.isAsyncBefore`), and `operaton:resultVariableName` as `resultVariable` (`parseResultVariable`).
A form property flag spelt `yes`, `on`, `enabled` or `active`, or `no`, `off`, `disabled` or `inactive`, imports as `true` or `false` with one warning per attribute, as `BpmnParse.parseBooleanAttribute` reads it.
A sequence flow's listener with no `event`, or one other than `take`, is written back with `event="take"`, one warning per flow, since `parseExecutionListenersOnTransition` never reads the attribute.
A user task property's `operaton:type` outside the script's variable types imports as `any`, since the engine stores the type and never reads it.
A `calledElementBinding` or `decisionRefBinding` word outside the four `parseBinding` matches imports as `latest`, since `BaseCallableElement.isLatestBinding` reads no binding as latest.
An `errorRef` naming no `bpmn:error` root imports as the error code spelled by its text, on a catch, a throw, and an external task's mapping alike: `parseBoundaryErrorEventDefinition`, `parseErrorStartEventDefinition`, `parseEndEvents`, and `parseOperatonErrorEventDefinitions` each take a dangling reference's text as the code, and the rebuilt document declares an error root carrying it.
The warning reads `unresolved errorRef 'Declined'`, with the notes that Operaton uses it as the error code and that the rebuild adds a `bpmn:error` with that code.
An empty `operaton:historyTimeToLive=""` imports absent, since Operaton falls back to its configured default only for an absent attribute, so the two differ only on an engine that sets a default.
An absent one imports absent without a warning and prints as `historyTimeToLive: none` ([ADR-0039](../../docs/decisions/0039-a-process-without-a-history-time-to-live.md)).
A script task with no `scriptFormat` is imported as `juel`, the `ScriptingEngines.DEFAULT_SCRIPTING_LANGUAGE` that `BpmnParse.parseScriptTaskElement` substitutes.
An injected field's `operaton:string` child is written back as a `stringValue` attribute, whose text the engine injects the same way.
An injected field's `operaton:expression` child whose text holds no `${`, no `#{` and no backslash is written back as a `stringValue` attribute too, since JUEL evaluates such text to itself and the delegate reads the same value.
A repeated enum value id on a form field is kept the way `FormTypes.parseFormPropertyType` keeps it, once at its first position with its last `name`, and a repeated `operaton:property` key once at its first position with its last value, as `DefaultFormHandler.parseProperties` and `BpmnParseUtil.parseOperatonExtensionProperties` keep it.

`behaviourChanged` covers content imported in a changed form that the engine deploys or runs differently from the source, where the warning names the difference.
`isExecutable="false"` on a lone process: the IR holds executable processes and nothing else, so the import and the file written back from it are both executable and an engine will run what the source document held back.
An absent `isExecutable` on a lone process is reported the same way, since `BpmnParse.parseProcessDefinitions` defaults it to `!deployment.isNew()` and so skips the process in every deployment of a new resource.
A `bpmn:conditionExpression` body with no `${` or `#{` opener at all, or an empty one, on a flow the engine never evaluates is written inside `${...}`, or dropped when empty.
Such a flow leaves a parallel or event-based gateway, is a default, or follows an unconditioned route of an exclusive gateway.
The engine reads the bare text as a string, which `UelExpressionCondition.evaluate` refuses whenever the condition is evaluated, so on every other flow, and on every conditional event and repetition completion condition the engine evaluates on every run, the body is refused as `ElementFailsEveryRunError` ([Refusals](#refusals)).
A bare body on a conditional event or completion condition the engine may never evaluate imports with the same warning.
An error mapping `expression` with no opener is not rewrapped: it stays the literal string the engine reads.
An empty condition body that is dropped is reported with `engineReads`: the flow imports with no condition and the rebuild routes along it.

`carriedAsWritten` covers a construct that arrived half-written and imports unchanged, with a warning that the engine deploys it and then fails or misreads it, and that the printed script draws a warning there.
A shape that fails whenever it is evaluated and that the printed script draws an error on is refused instead ([Refusals](#refusals)).
On a form field, it covers a `boolean` default outside `true`/`false`, which `BooleanFormType.convertValue` reads as false, and a literal default on an `enum` field with no values.
A shell task's `wait`, `redirectError`, or `cleanEnv` flag spelled in any case but lowercase, such as `wait="TRUE"`, deploys, and `ShellActivityBehavior.readFields` compares it with `"true"` case-sensitively, so the engine reads it as false.
A `resultVariable` beside an `external` or a built-in `type` binding on a task deploys and is never written, since `parseServiceTaskLike` hands it to an expression binding alone.
A script whose language lies outside the fence tags this surface knows imports under that tag, in a script task, a listener, a parameter value and a condition alike, and the printed script warns that the engine resolves the language when the script first runs.
An execution listener or a task listener with `expression=""` carries the empty text: `ExpressionExecutionListener` and `ExpressionTaskListener` evaluate it to the empty string.
A script body beside a path to load it from is carried, since `ScriptUtil.getScript` runs the file and ignores the body, and the printed script warns that the body never runs.
A `${...}` or `#{...}` path in a `juel` script is carried as well, since `ScriptUtil.getScript` evaluates a path as an expression in other languages alone and the engine loads a file named exactly that text.
A cancel end and the cancel boundary event that catches it are wired together when Operaton parses the boundary, and nothing but such an end ever reaches such a boundary, so either half alone deploys and then goes wrong at run time.
A block holding a cancel end with no cancel boundary attached imports whole, and the warning names the error the engine stops with the first time that end is reached.
A cancel boundary on a block nothing inside gives up imports whole too, and the warning names the path that can never run.
Refusing either would reject a file the engine deploys although the rebuilt document fails the same way the source does.
A boundary event without an id is refused even where it deploys, because the id minted for it would change what runs.

A `bpmn:script` or `operaton:script` with an empty body imports empty and without a warning, since `ScriptUtil.getScript` checks the source for null and not for emptiness, and the printed script draws the validator's empty-body warning when it is built.

### Print warnings

`irToDsl` returns `{ source, warnings }`, and each `PrintWarning` names one thing the script could not carry from the IR, or one it wrote that draws an error when the source is read back.
`warnings` is `[]` for an IR that prints cleanly.
Every message names the element it is about, and `elementId` carries its id.

```ts
interface PrintWarning {
  elementId: string; // id of the element the notice is about
  category:
    | 'label'
    | 'documentation'
    | 'droppedEdge'
    | 'defaultFlow'
    | 'degradedSplit'
    | 'droppedCondition'
    | 'refusedStatement'
    | 'droppedSetting'
    | 'skippedJoin'
    | 'changedJoin'
    | 'nestedFork'
    | 'foldedGateway'
    | 'unreachable';
  message: string; // names what was left out or changed and whether the process runs the same
}
```

`label` covers a `name` on a gateway left without a statement by the end of the walk, such as a pass-through, an implicit merge or split, or an inner fork merged into the outer one, and `documentation` a `bpmn:documentation` on any gateway, since the gateway statements have no slot for it.
The process runs the same without either.
Every other elided label and documentation is reported by `xmlToIr`, so a caller printing both channels sees each drop once.

`droppedEdge` covers a route the emitter can neither name nor place: a jump into a gateway that still has a choice of its own, into a gateway the walk has already crossed, or into a step the print leaves out.
The edge is left out, and the `// unstructured region: hand-repair required` marker written where it belonged names the step it led to.
It also covers the routes after the first unconditioned route of an exclusive gateway, which the engine never takes.
Those are left out with no marker, unless a step behind them is reached by no other route.

`defaultFlow` covers a fallback the script cannot write as the model has it.
It is a fallback carrying a condition, which a fork or a step skips while weighing, so the run is the same without it, and which the engine refuses to deploy on a choice, so the script without it runs where the model as drawn does not.
It is also the fallback of an inclusive gateway that has an unconditioned route beside it, which nothing is ever left over for.
The print leaves that fallback out, and the process runs the same without it.
Where a step behind it is reached by no other route the fallback stays, written as an `else`, which draws an error when the source is read back.

`degradedSplit` covers a split whose branches reach no merge the block form can close, so each branch leaves as a jump under a marker line and the split's own kind is written nowhere, and a wait with several branches of which one opens on something other than a wait the block can hold: a step of another kind, a wait already printed, or one that splits.
It also covers a gateway with no route out, which the script leaves out where the engine ends the run, stops it with an error, waits forever, or refuses to deploy, depending on the gateway's kind.

`droppedCondition` covers a condition on a route the script has no place for: a route out of a wait or out of a split that takes every route, which the engine weighs nowhere, and a route from one step straight to the next whose own take listeners would run whatever the condition says.
On a route beside an unconditioned fallback the model diverts the run rather than failing it, and the warning says which.

A conditioned route that is the only one out of a loop, or the exit of a loop, is not dropped but written as a guard, `if (c) { } else fail` over an empty branch, since the engine stops the run when the condition is false.
The compiler turns the guard back into an inclusive split with one conditioned flow and no default, which Operaton deploys.
A route that follows an `if` chain closes it as `else if (c) { } else fail`.
A step that ends the token inside a block prints last in its container, a `goto` that would follow such a step is left out, and a condition the validator would refuse as non-Boolean is written as a raw template.
The conditioned flows of an activity are written as `then` routes on the step, with no gateway.
An element with no outgoing flow is followed by `stop`, with no end event the model lacks ([ADR-0044](../../docs/decisions/0044-printing-the-original-flows-of-a-step.md)).

`foldedGateway` covers an event-based gateway with one branch, written as a plain `await`.
The process runs the same, but an instance waiting there shows the event as its current step where the original shows the gateway.

`refusedStatement` covers a step written under a name the script keeps for the ids it mints itself, a plain synthesized end printed anywhere but at the tail of the block the compiler mints it for, and a jump into a branch of an `await` or `parallel` block from outside that branch.
Each prints as the model has it and draws an error when the source is read back.

`droppedSetting` covers job settings and execution listeners on a gateway left without a statement by the end of the walk, an elided pass-through or a gateway a jump was forwarded through among them.
It also covers a sequence flow's listeners where the script has no `on take` slot: a join's out-flow, a loop's exit, an event-based gateway's flow to a catch, and a flow of a step with several outgoing flows.
A merge the print elides hands its out-flow's listeners to each route into it, unless a route reaches it by a jump with no statement to carry them, and that flow is reported too.
The process runs without them.

`skippedJoin` covers a jump printed past a join: a route that takes it goes on at once instead of waiting for the others, so the steps after the join run once per such route.

`changedJoin` covers an inclusive join printed as the join of a `parallel` block none of whose branches carries a condition, which reads back as a parallel join.
A parallel join waits for a route from every branch, so a route led away from its branch before the join, by an interrupting boundary event for one, leaves the rebuilt process waiting there forever.

`nestedFork` covers a parallel fork some of whose routes meet at a join of their own before the fork's join.
The script prints them as nested `parallel` blocks, adding a fork ahead of those routes, and the process runs the same.

`unreachable` covers a step that no start event, boundary event or event handler leads to.
The engine never runs it, so the script leaves it out.

## Build and test

```bash
# From repo root
npm run build --workspace packages/transform
npm test --workspace packages/transform

# From this directory
npm run build
npm test
```

## Source layout

| Path                         | Purpose                                                                                                                                                                          |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/ir/types.ts`            | IR type definitions (`BpmnDocument`, `BpmnProcess`, `FlowElement`, ...)                                                                                                          |
| `src/synthesize-ids.ts`      | Deterministic structural id generators, under a frozen contract ([ADR-0010](../../docs/decisions/0010-deterministic-synthesized-ids.md))                                         |
| `src/ast-to-ir.ts`           | `astToIr`: desugar the structured AST into flat IR (gateway synthesis, implicit start and end)                                                                                   |
| `src/ir-to-xml.ts`           | `irToXml`: IR to BPMN 2.0 XML with Operaton extensions and auto-layout                                                                                                           |
| `src/xml-to-ir.ts`           | `xmlToIr`: BPMN 2.0 XML to `{ processes, warnings }`                                                                                                                             |
| `src/pool-layout.ts`         | `composePools`: stacks the laid-out processes of a file as the pools of one collaboration                                                                                        |
| `src/layout-order.ts`        | Orders each node's outgoing flows for `bpmn-auto-layout`, and lists them the other way round for the retry                                                                       |
| `src/compensation-layout.ts` | Lays out the association from each compensation boundary to its handler, which `bpmn-auto-layout` does not draw                                                                  |
| `src/cfg-analysis.ts`        | `analyzeCfg`: dominator, post-dominator, and back-edge analysis for `irToDsl`                                                                                                    |
| `src/ir-to-dsl.ts`           | `irToDsl`: restructure flat IR into `{ source, warnings }`, degrading to `goto` ([ADR-0014](../../docs/decisions/0014-restructure-the-ir-into-a-dsl-with-dominator-analysis.md)) |
| `src/juel.ts`                | `parseJuel`, `renderRawFallback`: the JUEL-subset parser and serializer for the import path                                                                                      |
| `src/errors.ts`              | `UnsupportedConstructError` and its refusal subclasses, and `MalformedDocumentError`                                                                                             |
| `src/humanize.ts`            | `humanize`: the label the export derives from a process or activity id                                                                                                           |
| `src/host-messages.ts`       | Messages for files that cannot be converted, shared by the CLI and the extension                                                                                                 |
| `src/bpmn-moddle.d.ts`       | Type declarations for `bpmn-moddle`, `bpmn-auto-layout` and `saxen`, which ship none                                                                                             |
| `src/index.ts`               | Package barrel export                                                                                                                                                            |
| `src/operaton-moddle.json`   | Trimmed Operaton moddle extension descriptor ([ADR-0008](../../docs/decisions/0008-fork-camunda-moddle-extension.md))                                                            |

## Implementation notes

`irToXml` uses `bpmn-moddle@^10` and `bpmn-auto-layout@^1.3.0`.
The layout library injects the `<bpmndi:BPMNDiagram>` data, so the IR needs no coordinate fields.
Before it runs, `src/layout-order.ts` orders each node's outgoing flows so the library places every branch of a split where it belongs, which the engine does not mind, since it follows the flows' document order.
When the library still throws, `irToXml` lists every split's flows the other way round and lays out once more, and the first failure is the one reported.
When `bpmn-auto-layout` throws on a validator-clean shape (a `goto` restructuring among them), `irToXml` raises `LayoutError` rather than an `Unsupported*Error`, and its `xml` field carries the document with no `bpmndi:` element, for any process.
Operaton deploys it the same, since `BpmnParse.parseDiagramInterchangeElements` reads a diagram only when one is present.
The CLI and the extension write that document either way and report the layout failure as a warning.
Version 1.x exposes `layoutProcess(xml)` as a flat named export, and the `new BpmnAutoLayout()` constructor belongs to the 0.x series and is not used here.
The Operaton namespace comes from `src/operaton-moddle.json`, a trimmed fork of the MIT-licensed camunda-bpmn-moddle descriptor ([ADR-0008](../../docs/decisions/0008-fork-camunda-moddle-extension.md)), whose license notice ships beside it in `src/operaton-moddle.LICENSE`.

`irToDsl` recognizes structured patterns through the dominator analysis in `cfg-analysis.ts`, and edges that match nothing become `goto` ([ADR-0014](../../docs/decisions/0014-restructure-the-ir-into-a-dsl-with-dominator-analysis.md)).

Every synthesized gateway, flow, and boundary-event id comes from `synthesize-ids.ts`.
Gateway and flow ids are positional, derived from the element's structural coordinate.
An unnamed throw or catch is minted a positional id the same way (`Throw_<coord>`, `Catch_<coord>`).
Compiling the same unnamed statement again after the printer reordered it (a multi-start chain, a hoisted branch) renumbers the id, which is cosmetic and does not change what the process runs.
A boundary event's id is host-derived instead (`Boundary_<hostId>_<trigger>`), so it survives a round trip unmoved no matter where the decompiler places the handler.
The templates are frozen: changing one means updating the round-trip normalizer and regenerating `tests/golden/invoice-approval-generated.bpmn` ([ADR-0010](../../docs/decisions/0010-deterministic-synthesized-ids.md), [ADR-0027](../../docs/decisions/0027-boundary-events-attached-to-an-activity.md)).

`juel.ts` is a hand-rolled recursive-descent parser mirroring the Langium expression sub-grammar in `bpmn-script.langium`.
It runs on the import path: `xmlToIr` reads raw `${...}` bodies, and `irToDsl` decides between native syntax and the quoted fallback.
A JUEL string literal always prints double-quoted, whichever quote character the source used, and the two are equivalent to the engine (`Scanner.nextString` accepts either).

## Dependencies on other packages

- `@bpmn-script/language` (workspace) for the Langium-generated AST types `astToIr` consumes, the `renderExpression` helper, and the shared DSL vocabulary in `packages/language/src/vocabulary.ts`, so the two packages cannot drift on a word.
