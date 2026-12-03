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
A field with `businessKey: true` is the one the form's `businessKey` attribute refers to, and a form holds at most one ([ADR-0018](../../docs/decisions/0018-forms-and-field-injection.md)).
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
A call activity's `variableMappingClass` and `variableMappingDelegateExpression` import into its `mapper` field, since Operaton runs a mapping delegate after the declared `in` and `out` mappings ([ADR-0019](../../docs/decisions/0019-a-call-activitys-variable-mapping.md)).
`calls: 'case'` on a `CallActivity` makes `calledElement` a case key, written as `operaton:caseRef`, with the binding attributes under their `case` names, while the version tag keeps the attribute `calledElementVersionTag` ([ADR-0043](../../docs/decisions/0043-what-a-call-or-decision-step-pins.md)).
The external variant alone carries `taskPriority` (`operaton:taskPriority`, an integer or an expression), `properties` (an `operaton:properties` block keyed by `name`), and `errorMappings`, each an `ErrorMapping` of the `errorCode` a `bpmn:error` root is derived for and the `condition` an `operaton:errorEventDefinition` evaluates, since `BpmnParse.parseExternalServiceTask` reads the three and no other binding reaches it ([ADR-0017](../../docs/decisions/0017-service-task-bindings.md)).
`element` picks which of the three tags this node serializes to: absent for `bpmn:serviceTask`, `'send'` for `bpmn:sendTask`, `'businessRule'` for `bpmn:businessRuleTask`.
The tagged union makes "more than one binding" unrepresentable at the type level and keeps every `switch (binding.kind)` exhaustive.
A document with more than one is resolved the way Operaton resolves it: `operaton:type` outranks the code attributes, then `class`, then `delegateExpression`, then `expression`, and on a business rule task an `operaton:decisionRef` outranks all of them.
A `type` this surface cannot carry therefore refuses the document rather than falling back to a code attribute the engine would never reach, and whatever the winner shadows is dropped with a warning that reports it.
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

Every BPMN element and every extension element `xmlToIr` cannot carry is reported by the tag the document spells and by its own id, and attributed to the element it sat on.
A construct is reported whole, so a dropped `bpmn:ioSpecification` draws one warning rather than one per data input inside it.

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
Each carries the fields in parentheses for a tailored message, and `src/xml-to-ir.ts` holds the exact conditions.
The conditions on a BPMN element, or on an Operaton setting with an import rule of its own, are in the [coverage table](../../docs/bpmn-coverage.md).
The conditions on other Operaton extension content follow.

`UnsupportedDocumentError` (`detail`) covers a document Operaton refuses to deploy whole, or one this tool cannot read as a document of processes:

- a `<!DOCTYPE>` declaration, which `Parser.setXxeProcessing` disallows
- an entity reference XML does not predefine, which the engine's parse fails on
- an `isSequential` or `triggeredByEvent` value outside `true` and `false`, which `Parse.execute`, the validating parse against `BPMN20.xsd`, refuses
- an id written on two elements, which the same validation refuses as a duplicate `xs:ID`, or an id outside the ASCII letters, digits, `_`, `-`, and `.` this tool reads, where the schema admits any letter
- a `bpmn:import`, which `BpmnParse.parseImports` fails on for every type but WSDL
- a process without an id, or a start event, a timer event, an event-based gateway, or a message or signal boundary event without one, which Operaton fails the deployment on
- an error, escalation, cancel or conditional boundary event without an id, which Operaton deploys and then fails the run on, and the message says when the run fails, since an id minted for it would make the rebuilt document run where the source does not
- no `bpmn:process` at all, or several processes of which none is marked `isExecutable="true"`, which `parseProcessDefinitions` deploys none of

Any other flow element without an id imports under a minted one ([ADR-0010](../../docs/decisions/0010-deterministic-synthesized-ids.md)), and a refusal refers to such an element by its tag and container, as in `(a 'bpmn:userTask' without an id in 'p')`, since the minted id appears nowhere in the file.
`refuseDocumentShapes` checks the first three on the raw document text before it is parsed, on a copy with the comments and CDATA sections cut out, so a `<!DOCTYPE` or an `&name;` inside a script body does not refuse the file.

`UnsupportedElementError` (`qname`, `elementId`) covers an element kind outside the supported subset, such as `bpmn:adHocSubProcess` or `bpmn:complexGateway`.

`UnsupportedServiceTaskFormError` (`serviceTaskId`, `construct`, `subject`) covers a service, send or business rule task, or a thrown message, whose binding the engine cannot reach or refuses to deploy, or that the script cannot write ([ADR-0017](../../docs/decisions/0017-service-task-bindings.md)).
A thrown message refuses on a `mail` or `shell` type too, since BPMNscript carries a built-in type on a task alone.

`UnsupportedCallActivityError` (`elementId`, `detail`) covers a call activity whose callee or variable mapping the engine refuses or fails on whenever the call runs, or whose `in`/`out` mapping the script cannot write.

`UnsupportedEventDefinitionError` (`elementId`, `eventKind`, `definitionType`) covers an event definition of the wrong kind for its position.

`UnsupportedEventFeatureError` (`elementId`, `detail`) covers an event of the right kind in a shape the script cannot express or the engine refuses to deploy: a start trigger Operaton ignores, a second start, a reference that leads to no root, a link, cancel or compensation pairing the engine refuses, and a conflict between the error, escalation, message and signal roots the events share.
A compensation boundary pairs with its handler through the associations of its own block or of a block around it, and imports as `on <step>: compensation { }` ([ADR-0028](../../docs/decisions/0028-compensation-as-subprocess-undo-block.md)).

`UnsupportedGatewayShapeError` (`elementId`, `detail`) covers an exclusive gateway whose outgoing flows the engine fails the deployment on (quoting the engine's own sentence) and a parallel join only one token can reach, where Operaton keeps the run waiting forever.

`UnsupportedLoopCharacteristicsError` (`elementId`, `loopType`, `detail`) covers a multi-instance repetition on an event handler, which its trigger enters rather than repeats, and one in a shape the engine refuses or the script cannot write back.

`UnsupportedAssignmentError` (`elementId`, `detail`) covers a user task whose BPMN performer duplicates its assignee.

`UnsupportedConditionExpressionError` (`elementId`, `detail`) covers a condition the engine refuses to deploy or the script cannot write back as the same expression, the shapes of a script condition on a sequence flow the engine cannot run included ([ADR-0038](../../docs/decisions/0038-script-conditions.md)).

`UnsupportedFormReferenceError` (`elementId`, `detail`) covers a form key beside a form reference, and a form reference the engine cannot resolve, on a user task or the process's default start.

`UnsupportedErrorMappingError` (`elementId`, `detail`) covers an external task's `operaton:errorEventDefinition` the engine refuses to deploy or never matches.

`UnsupportedVariableNameError` (`elementId`, `attribute`, `variableName`, `detail`) covers a variable name holding a line break, which backticks cannot carry.
Any other name imports and prints in backticks where the plain form cannot spell it, so `<operaton:in source="1610" .../>` prints as ``in t = `1610` ``.

`UnsupportedFormFieldTypeError` (`elementId`, `fieldId`, `fieldType`) covers a form field or a form property typed outside `string`/`long`/`boolean`/`date`/`enum`.
A form property without a type imports, since `FormTypes.parseFormPropertyType` allows one.

`UnsupportedFormFieldConstraintError` (`elementId`, `fieldId`, `constraintName`, `detail`) covers a form field constraint the engine refuses to deploy, fails every submission on, or the script cannot spell:

- a constraint with no name, or a name outside the seven the script takes, since `FormValidators.createValidator` fails the deployment on any name it has not registered
- a `validator` or a bound with no `config`
- a bound on a type its validator refuses (`min` or `max` on a string field, `minlength` or `maxlength` on a number field), or a bound whose `config` is not an integer
- a name repeated on one field, which the engine deploys and the script holds once per field

`UnsupportedExtensionFormError` (`elementId`, `detail`) covers other extension content in a shape the script cannot write or the engine refuses:

- an input/output value form the script cannot write, a parameter `name` holding a line break, or two input or two output parameters sharing a name, which the engine runs both of with the last write winning
- a listener with no binding, or an event outside its position's (such as `take` on a gateway, which the engine refuses to deploy as well), a `timeout` listener with no timer or two, and an injected field with no value slot or both literal ones
- a script language outside the shape of a fence tag (a letter followed by characters other than whitespace and backticks), such as `my lang` or `${day<3}`, which the engine deploys and fails on whenever the script runs
- a script loaded from a static path whose scheme is neither `classpath` nor `deployment`, which `ResourceUtil.loadResourceContent` throws on whenever the script runs, and a script body ending in a backtick, which the closing run of any fence would join
- a form field or form property whose `id` holds a line break, and a form property `required`, `readable` or `writable` flag outside the ten spellings `BpmnParse.parseBooleanAttribute` reads
- an `operaton:inputOutput` on a start event or a boundary event (`ensureNoIoMappingDefined`), on any gateway or on an event handler (`checkActivityInputOutputSupported`), and an `operaton:outputParameter` on an end event (`checkActivityOutputParameterSupported`)
- a second `operaton:inputOutput`, `operaton:formData`, `operaton:properties`, or `operaton:failedJobRetryTimeCycle` on one element, which `Element.elementNS` throws on.
  The retry cycle's reader runs on an async step, a timer-driven event or a typed throw alone, and the refusal says so
- an execution listener with `class=""` or `delegateExpression=""` (`parseExecutionListener`), and a `jobPriority` or `taskPriority` that is neither an integer nor an expression (`parsePriority`)
- a form field default the engine cannot use: a `number` default that is not an integer, an ISO date default on a `date` field with no `pattern` (the engine reads `dd/MM/yyyy`), and a literal default on an `enum` field outside its values.
  A quoted default holding a template is evaluated first and passes

A listener whose `class` is empty or holds an expression, or whose `delegateExpression` is not exactly one template, binds code the engine fails on every time the event fires.
A task listener in that shape refuses as `ElementFailsEveryRunError` where the engine runs it for every task: on `create` and `complete`, and on `assignment` when the task has a fixed `operaton:assignee` and no `create` listener, since a `create` listener may clear the assignee again.
On `update`, `delete`, `timeout` and any other `assignment` the listener runs only on an API call, a cancel or a timer, so it refuses as `UnsupportedExtensionFormError`.

`ElementFailsEveryRunError` (`elementId`, `shape`) covers a model Operaton deploys that holds an element failing every time it runs: its message reads "the model deploys, but `<element>` fails every time it runs" and one note states the cause.
It extends `UnsupportedConstructError`, so the CLI refuses it as any other construct, and its `shape` key comes from the exported `ALWAYS_FAILING_SHAPES`, which a harness groups on instead of the message.
A shape is listed only where the engine source shows the failure on every run of the element, whatever the variables hold, so a failure that depends on data, the classpath, an installed script engine or a form API call is refused under its own class.
Refusals fire in document order, and a model refused first for another construct keeps that refusal.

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

### Import warnings

`xmlToIr` returns `{ processes, warnings }`, and each `ImportWarning` refers to one construct the import dropped or changed, or one it carried whole that the engine will not run as written.
`warnings` is `[]` for input that round-trips cleanly.
The warnings on a BPMN element, or on an Operaton setting with an import rule of its own, are in the [coverage table](../../docs/bpmn-coverage.md).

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
  message: string; // refers to the concrete construct
  engineReads?: true; // present when the drop is of content Operaton reads; never false
}
```

`engineReads` is independent of the category.
It is present and true on a warning that reports a drop of content Operaton reads when it deploys or runs the original, and absent on every other warning.
A caller can pick out the drops that change what runs without parsing the message.

`extensionAttribute` covers Operaton extension content the IR does not read off the element carrying it: an `operaton:` element the moddle extension does not declare, a foreign vendor namespace, and an attribute with no IR field.
The question is asked per owner kind, so an `operaton:formData` on a service task is reported, since no IR node reads it there.
Where the engine reads the setting on that owner, the warning says what the engine does with it and that the document written back runs without it.
It is asked again of every extension child the IR does read, so an undeclared `operaton:` or foreign-namespace attribute on a listener or an input/output parameter is reported, and so is the `id`/`name` decoration on an `operaton:value` list item (the same tag on a form field is an enum value, `id` and `name` included).
An `operaton:taskListener`'s `id` is consumed without a warning: on a `timeout` listener the export mints one from the task id, and on every other event the engine never reads it.
A `failedJobRetryTimeCycle` written as an attribute is reported with its own sentence, since the engine reads the element form alone.
An injected field rides on `class`, `delegate` or a built-in `type` alone, since Operaton hands no field list to any other binding, so a field under another binding or without a name is reported, with `engineReads`.
A form field drops three things the engine never reads: a `datePattern` off a `date` field, `operaton:value` children off an `enum` field, and a `config` on a `required` or `readonly` constraint.
A task's `operaton:property` is keyed by `name` and a form field's by `id`, as the engine reads each, so each side reports the other attribute as unread.
An entry with no key is skipped with a warning, and one with no value imports without one.
Listeners repeat freely and import in document order, which is the order the engine runs them in.
A listener with two or more bindings keeps the first the engine reads (`class`, `expression`, `delegateExpression`, then an `operaton:script` child) and reports each loser, and a timer under a task listener that is not a `timeout` is reported.
An input/output parameter carrying body text beside one nested value keeps the nested value and reports the text.
An empty `name`, `label`, `defaultValue`, `operaton:assignee`, `operaton:initiator`, or `operaton:resultVariable` is carried as `""`, so the document written back spells the attribute as the source did.
An empty variable name the engine stores a value under, such as an empty `elementVariable`, is reported with `engineReads`, since the script cannot write it, and every other empty attribute reads as absent unless it is refused.
Attribution is exact wherever moddle ties the content to its owning element, and the few undeclared `operaton:` elements it cannot pin down are reported once against the process id.

`lane` covers a `bpmn:Lane`, one warning per lane, since the flat IR has no lane concept.

`label` covers a `name` with nowhere to render, and `documentation` a `bpmn:documentation` in the same positions and on a position that reads no `name` at all.
Everywhere else the documentation text is carried onto the IR node beside its `name` ([ADR-0012](../../docs/decisions/0012-honest-bpmn-import.md)).

`unreferencedRoot` covers a message or signal root nothing in the file references, and an error or escalation root with no code, which nothing can key it by.

`unmappedConstruct` covers BPMN content no reader on this transform reads, one warning per construct, and an attribute written without a namespace that BPMN does not declare.

`rewritten` covers content imported in a changed form that the engine reads as the source, where nothing is dropped.
The `camunda` namespace, when the document declares it, is reported once against the process (see [the import contract](#the-import-contract)).
`operaton:async="true"` on a flow node imports as `asyncBefore` and `operaton:resultVariableName` as `resultVariable`, the spellings this tool writes, with a warning stating the rewrite.
A repeated enum value id on a form field is kept once at its first position with its last `name`, and a repeated `operaton:property` key once at its first position with its last value, as the engine keeps them.
A `#{` body that prints as DSL is rebuilt with `${`, which the engine evaluates the same way, while a raw-template slot keeps either opener verbatim and a body that does not print as DSL stays a quoted raw template with its opener ([ADR-0032](../../docs/decisions/0032-expressions-raw-templates-and-escapes.md)).

`behaviourChanged` covers content imported in a changed form that the engine deploys or runs differently from the source, where the warning states the difference.

`carriedAsWritten` covers a construct that arrived half-written and imports unchanged, with a warning that the engine deploys it and then fails or misreads it, and that the printed script draws a warning there.
A shape that fails whenever it is evaluated and that the printed script draws an error on is refused instead.
On a form field it covers a `boolean` default outside `true`/`false`, which the engine reads as false, and a literal default on an `enum` field with no values.
An execution or task listener with `expression=""` carries the empty text, which the engine evaluates to the empty string.
A script language outside the known fence tags is carried in a listener and a parameter value as in a script task, since the engine resolves the language when the script first runs.

A `bpmn:script` or `operaton:script` with an empty body imports empty and without a warning, since the engine checks the source for null and not for emptiness, and the printed script draws the validator's empty-body warning.

### Print warnings

`irToDsl` returns `{ source, warnings }`, and each `PrintWarning` refers to one thing the script could not carry from the IR, or one it wrote that draws an error when the source is read back.
`warnings` is `[]` for an IR that prints cleanly.
Every message refers to the element it is about, and `elementId` carries its id.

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
  message: string; // states what was left out or changed and whether the process runs the same
}
```

`label` covers a `name` on a gateway left without a statement by the end of the walk, such as a pass-through, an implicit merge or split, or an inner fork merged into the outer one, and `documentation` a `bpmn:documentation` on any gateway, since the gateway statements have no slot for it.
The process runs the same without either.
Every other elided label and documentation is reported by `xmlToIr`, so a caller printing both channels sees each drop once.

`droppedEdge` covers a route the emitter can neither name nor place: a jump into a gateway that still has a choice of its own, into a gateway the walk has already crossed, or into a step the print leaves out.
The edge is left out, and the `// unstructured region: hand-repair required` marker written where it belonged refers to the step it led to.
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
`irToXml` calls the flat `layoutProcess(xml)` export of `bpmn-auto-layout`.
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
