# Golden BPMN fixtures

Known-good files checked into the repo, so a test can compare its output against a fixed reference instead of recomputing the expected result every run.

Most fixtures here come in pairs: a `.bpmnscript` source and the `.bpmn` the full pipeline produces from it, frozen.
A few stand alone as inputs for one direction only.

| Fixture                                | Covers                                                                                   |
| -------------------------------------- | ---------------------------------------------------------------------------------------- |
| `invoice-approval-handwritten.bpmn`    | Import of a realistic modeler file                                                       |
| `invoice-approval-generated.bpmn`      | The full compile pipeline, frozen                                                        |
| `bad-service-task-no-binding.bpmn`     | The import refusal path                                                                  |
| `structured-control-flow.bpmnscript`   | Round-trip idempotence for `if`, `while`, and `parallel`                                 |
| `nested-subprocess.{bpmnscript,bpmn}`  | Embedded sub-process round trip                                                          |
| `event-handlers.{bpmnscript,bpmn}`     | The error and escalation layer, with a named handler and a boundary on it                |
| `event-triggers.{bpmnscript,bpmn}`     | The message, signal, timer, and conditional triggers, with a narrowed conditional        |
| `compensation.{bpmnscript,bpmn}`       | The compensation (undo-block) layer                                                      |
| `compensation-steps.{bpmnscript,bpmn}` | Per-step undo blocks, with a targeted and an untargeted compensation throw               |
| `boundary-events.{bpmnscript,bpmn}`    | Host-attached handlers, every boundary trigger but `cancel`                              |
| `intermediate-catch.{bpmnscript,bpmn}` | `await` on the four triggers a token blocks on and continues past                        |
| `engine-attributes.{bpmnscript,bpmn}`  | The flat engine settings, and both ways of referring to a form                           |
| `input-output.{bpmnscript,bpmn}`       | `operaton:inputOutput` in all four value forms                                           |
| `listeners.{bpmnscript,bpmn}`          | Both listener kinds, take listeners on a step and a parallel branch, and field injection |
| `event-positions.{bpmnscript,bpmn}`    | A message start, `emit`/`throw message`, and a terminate end                             |
| `task-kinds.{bpmnscript,bpmn}`         | The generic, send, receive, and decision task kinds                                      |
| `repetition.{bpmnscript,bpmn}`         | Every form of the repeat clause                                                          |
| `transactions.{bpmnscript,bpmn}`       | A block of work that can be given up, and the cancel pair                                |
| `branch-and-race.{bpmnscript,bpmn}`    | The splits that weigh their branches, and the race of waits                              |
| `documentation.{bpmnscript,bpmn}`      | Human-facing text, on the header and on every carrying kind                              |
| `multiple-starts.{bpmnscript,bpmn}`    | Four starts on one process, across two chains                                            |
| `link-events.{bpmnscript,bpmn}`        | The link pair, in the process and in a sub-process, with two throws to one catch         |
| `forms.{bpmnscript,bpmn}`              | Form field extensions, a valueless property, `form properties` and a task `var` line     |
| `external-task.{bpmnscript,bpmn}`      | The extras a topic-bound task carries: priority, properties, error mappings              |
| `script-resources.{bpmnscript,bpmn}`   | Scripts loaded from a file, on a task, both listener kinds, an input and an output map   |
| `gateway-settings.{bpmnscript,bpmn}`   | Job settings, labels and listeners on the five gateway statements, split and join        |
| `process-settings.{bpmnscript,bpmn}`   | Process priorities and listeners, a start form key, business key fields, event mappings  |
| `mail-and-shell.{bpmnscript,bpmn}`     | The mail and shell behaviours, with their fields, on the three tags that take `type`     |
| `connector.{bpmnscript,bpmn}`          | Connector bindings: request and response lines on service, send and decision steps       |
| `review-loop.{bpmnscript,bpmn}`        | The approve-review loop, a split inside a loop body with a condition on every route      |
| `script-conditions.{bpmnscript,bpmn}`  | Script conditions inline, in a block and loaded, on a split, a loop and a catch          |
| `unstructured-goto.bpmn`               | The `goto` degradation path on import                                                    |

The three invoice-approval files all describe the same process (review, then a gateway on `amount > 1000`, then senior approval or auto-approve) but come from different sources and pull the tests in different directions.

## Regenerating a frozen output

Change the parser, the desugarer, or `irToXml` in a way that should alter the output (a new attribute, different formatting, a layout-library upgrade, an id-scheme change) and the frozen `.bpmn` has to be regenerated:

1. Run the full pipeline on the source: `irToXml(astToIr(parse(source)))`, wiring the Langium services as `tests/helpers/pipeline.ts` does, with `createBpmnScriptServices(EmptyFileSystem)` and `parseHelper`.
   `bpmns build` is not a substitute.
   It passes its own version into `irToXml`, so what it writes carries the real `exporterVersion`, where a frozen file carries `0.0.0`.
   The `bpmn:Definitions` id is `Definitions_<process id>` either way.
2. Write the returned string over the frozen `.bpmn`.
3. Read the diff and confirm every change is intended.

Step 3 is the one that matters.
Synthesized gateway, flow, handler, boundary, and catch ids may move, and so may layout coordinates.
Everything each section below calls a contract must stay exactly as it is.

## What the pair tests do

Each pair has a round-trip test at `tests/<name>.round-trip.test.ts`, and `tests/helpers/round-trip-fixture.ts` registers what they share: reproduce the pipeline and compare byte-for-byte against the frozen `.bpmn`, check its layout (one diagram, no two sibling shapes overlapping except a boundary on its host's edge, every nested shape strictly inside its sub-process), round-trip the source through XML and back asserting IR equivalence through `tests/helpers/normalize-ir.ts`, re-parse and re-validate the restructured DSL, and open the authored fixture validator-clean.
Every pair but `intermediate-catch` also asserts that the frozen `.bpmn` imports without a single warning and re-desugars back to the IR the fixture compiled to.
Nested shapes stay inside their parent only through the `isExpanded` hint from `irToXml`, without which a disconnected event sub-process leaks into the root plane.
Per-fixture extras, such as which root elements must be shared or how strictly the restructured DSL is validated, live in the test file.
`tests/e2e/deploy-sweep.test.ts` deploys every frozen `.bpmn` here, every fixture under `tests/fixtures/`, and every example, on the engine, both as written and rebuilt from its own print, except that the engine is expected to refuse `bad-service-task-no-binding` and the two files the importer refuses deploy only as written.
That suite lives outside the pair suites and runs once per file rather than once per pair.

Run the pair tests with `npm test --workspace tests`, or one pair with `npm test --workspace tests -- forms.round-trip.test.ts`.

## Authoring rules

Three rules keep a pair comparable across the round trip.

- Unless a pair says otherwise, a variable read by a condition or an expression is declared as a form field rather than a `var`, so the declaration comes back out of the XML on import.
  The IR carries no `var` line.
- Every `throw`, `emit` and link catch is named, so its printed id re-parses unchanged.
  An unnamed one re-derives a coordinate id that moves when the restructured DSL reorders statements.
- No process or activity label equals the name humanized from its id, because the printer leaves such a label out and the printed source would lose it.

## `invoice-approval-handwritten.bpmn`

A BPMN file written by hand to look like real Operaton Modeler output.
It uses the `operaton:` namespace (`http://operaton.org/schema/1.0/bpmn`) for extension attributes, carries `<bpmn:incoming>` and `<bpmn:outgoing>` children on every flow node in the MIWG style, sets `operaton:historyTimeToLive="P30D"` on the process, and includes a `<bpmndi:BPMNDiagram>` block with hand-picked coordinates.

This is the input for the XML to IR direction.
`packages/transform/test/xml-to-ir.test.ts` parses it and asserts the resulting IR matches the expected invoice-approval IR, covering both the import of a realistic file and the discarding of its diagram data.

## `invoice-approval-generated.bpmn`

The frozen output of the full pipeline, checked in: `irToXml(astToIr(parse(examples/spring-boot/processes/invoice-approval.bpmnscript)))`.
The `irToXml` test (`packages/transform/test/ir-to-xml.test.ts`, "serializes the invoice example byte-for-byte as the generated golden" under "irToXml: document") reproduces that pipeline and compares byte-for-byte, so any accidental change to the parser, the desugarer, or the serializer shows up as a failed diff.
`tests/e2e/deploy-sweep.test.ts` deploys this frozen file as written, while `tests/e2e/invoice-approval.test.ts` deploys the same source compiled fresh through the CLI.
The two documents differ in `exporterVersion` alone (see "Regenerating a frozen output" above).

Contract: the process id `invoice-approval`, the userTask ids `ReviewInvoice` and `SeniorApproval`, `operaton:class="com.example.invoice.AutoApproveDelegate"`, the `demo` and `manager` assignees, and the condition `${amount > 1000}`.

## `bad-service-task-no-binding.bpmn`

A minimal one-process file whose single `<bpmn:serviceTask>` carries no execution binding: no `operaton:class`, `operaton:expression`, `operaton:delegateExpression`, and no external `operaton:type` and `operaton:topic` pair.
A service task with no execution form cannot be represented, so this is the negative-path fixture: `xmlToIr` must reject it with `UnsupportedServiceTaskFormError`, and `bpmns parse` must exit `1`.

## `structured-control-flow.bpmnscript`

A BPMNscript source, not BPMN XML, exercising every structured control-flow construct in one process.
It's the input for the construct round-trip idempotence check (BPMNscript to IR to XML to IR to DSL to IR), where each construct desugars to a clean, restructurable gateway shape and survives the full trip:

- `if (priority > 5) { ... } else { ... }` becomes an exclusive-gateway split and join pair (`Gateway_structured-control-flow_2_split` and `..._2_join`).
- `while (retries < 3) { ... }` becomes an exclusive loop gateway (`Gateway_structured-control-flow_3_loop`) whose condition sits on the flow into the body and whose back-edge carries none, never `standardLoopCharacteristics`.
- `parallel { { ... } { ... } }` becomes a parallel-gateway fork and join pair (`Gateway_structured-control-flow_4_fork` and `..._4_join`).

Every flow node carries an explicit id so the round trip can assert authored ids survive, and synthesized ids follow the frozen scheme (`Gateway_<coord>_split|join|loop|fork`, `Flow_<gateway>_default`).

## `nested-subprocess.{bpmnscript,bpmn}`

An order-fulfillment process grouping its stages into `subprocess` blocks: one with an implicit start and end wrapping an `if`/`else`, a labeled one with an explicit start and end wrapping a `while`, and a two-level nested one.
Every named node carries an explicit id so the round trip can assert authored ids survive at their correct container depth.

Contract: `isExpanded="true"` on each sub-process, nested children inside their parent's bounds, and the authored ids.

## `event-handlers.{bpmnscript,bpmn}`

An order-processing narrative exercising the whole try/catch surface in one program:

- an `error` declaration carrying a message
- a second whose code is not a word a name can spell, so the code sits on the declaration as a setting and the handler still refers to it by name
- a third nothing raises or catches, which reaches the `.bpmn` as a root of its own
- a payment `subprocess` that throws inside an `if`, escalates mid-chain with `emit escalation`, and owns an interrupting `on error` handler with both catch bindings
- a process-level non-interrupting `on escalation ... alongside` handler
- a catch-all `on error` handler
- a terminal `throw escalation`
- explicit ids on a throw and an emit with a `goto` targeting the named emit
- a process variable called `message` used in a condition, so the contextual event words coexist with same-named variables
- a named `on error` handler (`TimeoutRecovery`) that an `on TimeoutRecovery: escalation` boundary attaches to

Each event sub-process handler opens with an explicit trigger `start` and closes with an explicit `end`.
The boundary handler has no `start`, because it takes its start from the boundary event.

Contract: the deduped roots (one per declared code, each carrying its declared name and each error root its message), the shared `errorRef` and `escalationRef`, `isInterrupting="false"` on the `alongside` handler, each handler shape inside its parent's bounds, and every authored id.

## `event-triggers.{bpmnscript,bpmn}`

An order-fulfilment narrative exercising the remaining trigger set in one program:

- a process-level `on message("OrderCancelled")` handler
- a `subprocess` owning a non-interrupting `on timer("PT2H", alongside)` reminder and a non-interrupting `on condition(stockLevel < 5, variableName: "stockLevel", variableEvents: "create, update", alongside)` watchdog reading a declared form variable and re-evaluating only on its creation and update
- an `on signal("OrderFulfilled", alongside)` handler together with a continuing `emit signal Notify("OrderFulfilled")` and a terminal `throw signal Announce("OrderFulfilled")` of the same name
- an `on timer(at: "...")` purge on the same sub-process, so one container carries three handlers
- a `var timer: string` read in a service expression, pinning that the timer trigger word coexists with a same-named variable

Contract: the deduped name-keyed roots and their order, the shared `signalRef`, `operaton:variableName` and `operaton:variableEvents` on the watchdog's `conditionalEventDefinition`, `isInterrupting="false"` on the `alongside` handlers, the single time-child per timer, each handler shape inside its parent's bounds, and every authored id.

## `compensation.{bpmnscript,bpmn}`

A trip-booking saga exercising the whole undo surface in one program:

- two sub-processes each owning an `on compensation` undo block (the flight reverses in one step, the hotel through an `if` reading a declared form variable, so the undo logic is more than a single step)
- an `error` declaration carrying a message and a process-level `on error` handler whose body raises a named `emit compensation Undo` and then continues to notify the traveler
- a matching `emit escalation Overspend` in the main flow and a process-level `on escalation` handler that gives up, recording the abandonment and ending its path with a named `throw compensation CancelAll`, for the cross-kind interplay
- a `var compensation: number` read in a service expression, pinning that the compensation word coexists with a same-named variable

Contract: the absence of any compensation root, the bare compensate definitions, the `triggeredByEvent` undo blocks with interrupting starts, each undo-block shape inside its host's bounds, and every authored id.

## `compensation-steps.{bpmnscript,bpmn}`

A car, hotel and flight booking saga where each step carries its own undo step.
`BookCar` and a step inside `attempt BookFlight` each hang a one-step `on <step>: compensation` block.
`BookHotel` repeats once per guest, `ReserveRoom` holds a `subprocess` as its undo step, and `SendReceipt` carries an empty undo block, which marks the step compensable without saying how to reverse it.
A guard on the declined card ends the `attempt` with a cancel end, and `on BookFlight: cancel` catches it.
The process-level `on error` handler raises `emit compensation Undo(BookHotel)` to undo the hotel alone, continues, and ends with an untargeted `throw compensation CancelAll`.
The suite also imports a hand-written modeler-shaped file with the same constructs (association direction `One` kept in the process artifacts for handlers inside a sub-process and a transaction, a repeated host, a targeted throw inside an event sub-process) and rebuilds it.

Contract:

- each undo step is a flow-less `isForCompensation="true"` element beside its step, joined to that step's compensation boundary by exactly one `bpmn:association` with `associationDirection="One"` in the container artifacts, and the empty undo block is a boundary with no association
- the targeted throw carries `activityRef="BookHotel"` and the untargeted one carries none
- every authored id

## `boundary-events.{bpmnscript,bpmn}`

A parcel-dispatch narrative exercising the whole attached-handler surface in one program:

- six of the seven boundary triggers, all but `cancel`, which attaches to an `attempt` block alone and is frozen in the `transactions` pair
- interrupting and non-interrupting attachment wherever Operaton permits both
- five host kinds, a `user` task, a `class`-bound and a `topic`-bound `service` task, a `script` task, a `subprocess` whose escalation is raised by an `emit escalation` one container down, and a `call`
- two hosts carrying two boundaries each, so the layout library has to distribute the attachers along the host's lower edge
- an escape chain that rejoins the main flow through `goto`
- an escape chain containing an `if`
- a host-less signal handler coexisting with all of them in the same container

Contract: every `attachedToRef`, `cancelActivity="false"` on each `alongside` boundary, the shared `signalRef` and `escalationRef`, each boundary shape centered on its host's bottom edge, and every authored id.

## `intermediate-catch.{bpmnscript,bpmn}`

A single main flow awaiting, back to back, the four triggers a token blocks on and continues past, between a review task and a dispatch task, so the golden covers every payload shape (a message name, a timer duration, a signal name, and a rendered boolean expression) in one artifact.
The stretch that does it, with the declaration its condition reads:

```bpmnscript
process order-processing {
  var amount: number

  await message("PaymentConfirmed")
  await timer("PT1H")
  await signal("StockReplenished")
  await condition(amount > 100)
}
```

Contract: the four event definitions, their order, and the absence of any `name` attribute on a catch.

## `engine-attributes.{bpmnscript,bpmn}`

A motor-claim settlement narrative carrying the flat engine settings, the ones whose value is a single scalar.
`versionTag`, `historyTimeToLive`, `candidateStarterUsers`, `candidateStarterGroups`, and `isStartableInTasklist` sit on the process header, `initiator` on the start, and `asyncBefore`, `asyncAfter`, `exclusive`, `jobPriority`, and `retryCycle` are spread across a start, an end, a user task, a service task, a script task, a subprocess, a call, an `await`, an `emit`, and both handler forms.
Five of the seven keys a user task owns (`assignee`, `formKey`, `candidateGroups`, `candidateUsers`, `priority`) sit together on one task, and `resultVariable` on both a service and a script task.
`TriageClaim` refers to its form with `formKey` and `ApprovePayout` with a `formRef` pinned to a version, so both ways of referring to a form sit in one artifact on separate tasks, which is the only way they can appear together: Operaton refuses to deploy a user task carrying both.
The mechanics branch of the inspection `parallel` ends at a `stop`, so only the bodywork branch reaches `InspectionReported` and no join is drawn.
The header's `historyTimeToLive` is `P90D` rather than the `P30D` the compiler writes for a script that sets none, because the printer leaves that value out of the script and the fixture would otherwise pin nothing.

Both handler forms are here so the placement rule is pinned in the artifact rather than only in prose.
A hosted `on ApprovePayout: timer` writes its settings on the boundary event it lowers to, and its `exclusive` on the timer definition as well, since `BpmnParse.parseTimer` locks the timer job from there and the tag's copy reaches only the `asyncAfter` job.
A host-less `on escalation` writes them on the event sub-process rather than on the trigger start event nested inside it.
That start event's own block belongs to the `start` statement written inside the handler body, and a synthesized start prints no statement at all, so a setting stored there could have nowhere to go.
A host-less `on timer` is the one exception: its `jobPriority`, `retryCycle` and `exclusive` go on the trigger start event, whose job they configure, and the printer lifts them back into the head as long as that start prints no statement ([ADR-0021](../../docs/decisions/0021-operaton-engine-attributes-as-named-ir-fields.md)).
A `while`, an `if`, and a `parallel` put five synthesized gateways in the same artifact, none of which is written with a setting, so the pair pins that no direction invents one on a gateway.
The `gateway-settings` pair pins what a gateway written with settings carries.
Every named node carries an explicit id, and the frozen artifact imports without a single warning.

Contract: the `(node id, attribute, value)` table in `tests/engine-attributes.round-trip.test.ts`, the five engine settings on the header (`3.1.0`, `P90D`, `demo,manager`, `adjusters`, `false`) asserted as one record, the three `operaton:formRef*` attributes on `ApprovePayout`, and the absence of any engine setting on the gateways, which are written without one, and on the event sub-process's trigger start event.

## `input-output.{bpmnscript,bpmn}`

A process exercising the `operaton:inputOutput` block in all four value forms, a scalar, an inline script, a list, and a map, on a user task, a service task, a script task, a subprocess, and a call.
The scalar and the inline script each appear in both directions.
As a parameter's own value the list is only ever an input and the map only ever an output, and each of the two structured forms nests inside the other.
The call carries its own `in`/`out` variable mappings beside its parameters, so one artifact pins the two mechanisms as distinct: a variable mapping crosses the process boundary into the callee, a parameter binds a value into the activity's own execution scope.
A second call refers to a case (`case:`) pinned to a version in a tenant, so a case call and its tenant sit beside the process call.
The `on message` handler at the end carries no parameter: it lowers to an event sub-process, which `BpmnParse.checkActivityInputOutputSupported` refuses a mapping on ([ADR-0020](../../docs/decisions/0020-listeners-reuse-on-inside-the-attribute-block.md)).

Contract: the parameter names and their declaration order per direction, each value's form, the `scriptFormat` on each inline script, and the call's variable mappings serialized beside the `operaton:inputOutput` block rather than inside it.

## `listeners.{bpmnscript,bpmn}`

A process registering execution listeners on a service task, a subprocess, an end event, and an `on message` handler, and all six task-listener events, `create`, `assignment`, `complete`, `update`, `delete`, and `timeout`, on one user task.
The service task carries both execution events, `start` and `end`, and the other three carry one of the two each.
All four bindings appear, a Java class, a JUEL expression, a delegate expression, and an inline fenced script, and the `timeout` listener carries the timer clause a caught timer event spells the same way.
The `timeout` listener is written with the id `InspectVehicle_timeout_1`, which `BpmnParse.parseTimeoutTaskListener` requires and the export mints from the task id, and the `on message` handler carries no parameter, since the engine refuses a mapping on the event sub-process it lowers to ([ADR-0020](../../docs/decisions/0020-listeners-reuse-on-inside-the-attribute-block.md)).

Three bindings in the artifact also carry an injected field, every carrier one rides but the built-in `type` binding the `mail-and-shell` pair pins: the service task's own class binding takes two, a literal and a `${...}` expression, its `on start` execution listener takes one, and the delegate-bound `on complete` task listener takes one.
The expression-bound `on assignment` listener carries none, because Operaton hands a field list to a class binding, a delegate binding, and a built-in `type` binding, and to no other.

Contract: the `operaton:executionListener` and `operaton:taskListener` children in their authored order, the event word on each, the single binding each carries, the `scriptFormat` on the inline script, the id and the timer child under the `timeout` listener, and every `operaton:field` under the binding that receives it, a literal in the `stringValue` attribute and an expression in an `operaton:expression` child.

## `event-positions.{bpmnscript,bpmn}`

An order-dispatch narrative carrying a trigger in the three positions outside a handler in one program:

- a `start OrderReceived message("OrderReceived", ...)`, so the process is entered by a correlated message rather than by a caller while its start form still renders
- an `emit message NotifyWarehouse("WarehouseNotified", ...)` and a terminal `throw message OrderAcknowledged("OrderAcknowledged", ...)`, the continuing and the terminal form of one verb pair
- an `end OrderAbandoned terminate(label: "Abandon every path")` in one branch of an `if`, beside the message end the other branch falls through to

The three message names are all distinct, so this artifact pins one derived root per name, where `event-triggers` pins the opposite case of several references collapsing onto one root.
A terminate ends its branch, so the restructured DSL prints that branch as a `goto` onto the named service task instead of as an `if`/`else`.
The IR is the same either way, which is what the idempotence block asserts.

Contract: one `bpmn:Message` root per distinct name in first-appearance order (`OrderReceived`, `WarehouseNotified`, `OrderAcknowledged`), the `messageRef` on the start event beside its `operaton:formData`, the `messageRef` on `NotifyWarehouse` and `OrderAcknowledged` beside the `operaton:class` each sends through, the bare `bpmn:terminateEventDefinition` on `OrderAbandoned` with its `name` attribute kept, an import of the frozen artifact that reports no warning at all and so none about that end event's label, and every authored id.

## `task-kinds.{bpmnscript,bpmn}`

An order-settlement narrative carrying the four activity statements the engine routes through a tag of their own.
A `step` the engine records and passes straight through, a `send` bound to a Java class, a `receive` that refers to the message it waits for beside a second that refers to none, and four `decide` steps covering the bindings a decision step takes.
`RateRisk` pins a decision table with `binding = latest` and maps its result into a `resultVariable`, `ChooseCarrier` falls through to a code binding, `PriceShipping` pins `version = 3`, and `CheckCustoms` pins a version tag in a tenant, so the version forms and the result mapping sit in one artifact.
`ChooseCarrier` also leaves through two routes written on the step itself (`then`), a condition and an `else`, with no gateway behind them.
An `emit message` carrying a class sits mid-flow, so a message throw the path continues past is frozen beside the one that ends the path.
The closing `throw message` carries a class, so the message end refers to the code that publishes it instead of parsing as a none end.
That message end and the receive task refer to the same message, which is what makes the derived root one shared root rather than one per kind.
The emit refers to a second and derives a root of its own.

Contract:

- a `bpmn:task`, a `bpmn:sendTask`, two `bpmn:receiveTask`, three `bpmn:businessRuleTask`, and one `bpmn:intermediateThrowEvent` element
- two `bpmn:Message` roots, `PaymentSettled` ahead of `PickingSlotReady`, the first referenced by both the receive task's `messageRef` and the message end's, with no `messageRef` at all on the receive task that refers to no message
- the four DMN attributes `operaton:decisionRef`, `operaton:decisionRefBinding`, `operaton:decisionRefVersion`, and `operaton:mapDecisionResult`
- the `operaton:class` on the intermediate throw's and on the message end's `bpmn:messageEventDefinition`
- every authored id

## `repetition.{bpmnscript,bpmn}`

An order-fulfilment narrative whose stages each run once per item they are handed, so one artifact carries every form of the repeat clause on seven of the ten activity tags that take one.
The repeated statements are:

- a user task over a bound collection
- a service task over a collection expression, sequentially, stopped early by an `until` condition
- a second service task over a bare count, carrying a job around the repetition and one per run
- a step over a count and a collection together
- a receive over a collection it binds no element of
- a call over a bound collection
- a script task whose clause is written ahead of both its settings and its fenced body
- a sub-process that repeats sequentially, sets `asyncBefore`, and wraps one ordinary service task

A repeated statement takes its job settings in two positions: its own `asyncBefore` and `retryCycle` make one job around the repetition as a whole, and the `run*` keys make one job per run, because `BpmnParse.parseAsynchronousContinuationForActivity` reads the loop element's own async settings onto each run.
`WarmPricing` carries both, so the pair pins the step's settings on the task tag beside the run settings on the loop element, and `DispatchParcels` carries the step's alone.
Every collection variable is declared in the process header, and the decompiler writes a declaration back for each collection a clause reads bare, since a bare `operaton:collection` is the name of a process variable the engine requires to exist.

Contract:

- one `bpmn:multiInstanceLoopCharacteristics` under each of `bpmn:userTask`, both `bpmn:serviceTask`, `bpmn:task`, `bpmn:receiveTask`, `bpmn:callActivity`, `bpmn:scriptTask`, and `bpmn:subProcess`, written ahead of the script body and of a sub-process's own children
- `isSequential="true"` on the two statements that wrote `sequentially` and the attribute absent everywhere else, because the engine runs the instances at once unless told otherwise
- one `bpmn:loopCardinality` carrying a count alone and one carrying a count beside a collection, which the engine accepts together
- one `bpmn:completionCondition`
- `operaton:elementVariable` absent on the one collection that binds no element
- `operaton:collection="${order.lines}"` keeping its `${}` where the author wrote an expression while `operaton:collection="approvers"` stays bare where the author named a variable, since Operaton reads a bare value as a variable name and only a `${...}` body as an expression
- on `WarmPricing`, `operaton:asyncBefore` and an `operaton:failedJobRetryTimeCycle` child on the task tag, with `operaton:asyncBefore`, `operaton:asyncAfter`, `operaton:exclusive` and a second retry child on its loop element alone, while no other loop element carries an `operaton:` async or exclusive attribute

## `transactions.{bpmnscript,bpmn}`

A seat-booking narrative whose holding and paying are one block of work that can be given up as a unit.
`attempt BookAndPay` holds the seats through an ordinary `subprocess` owning an `on compensation` undo block, charges the card, and issues the tickets.
A guard on the declined charge ends that path with `end BookingAbandoned cancel(label: "Give up the booking")`, and `on BookAndPay: cancel` catches it.
An `on BookAndPay: error` handler sits on the same block, so the artifact pins that a block taking a cancel handler still takes the handlers it always took.
A second `attempt` block repeats over the seat rows, sets `asyncBefore`, and mentions cancel nowhere, so a block nothing gives up is frozen beside the one that is.
It sits inside an ordinary `subprocess`, which nests the two heads inside one another both ways round.
The collection the repeat clause reads bare is declared in the header.

Contract:

- the `attempt` blocks on `bpmn:transaction` and the ordinary ones on `bpmn:subProcess`
- the `bpmn:cancelEventDefinition` on an end event inside the transaction and on a boundary event whose `attachedToRef` refers to that transaction, both of them bare
- the error boundary on the same host
- the `triggeredByEvent` undo block nested inside the block a cancel end gives up
- `bpmn:multiInstanceLoopCharacteristics` and `operaton:asyncBefore` written on the second transaction tag
- every nested shape inside its parent's bounds with both boundary shapes centered on the host's lower edge
- every authored id

## `branch-and-race.{bpmnscript,bpmn}`

An order-handling narrative carrying every shape a `parallel` block takes and both forms of `await`.
The first `parallel` closes with an `else`, and every sibling of that `else` carries a condition, because a branch carrying none always runs and would leave the fallback nothing to pick up.
The second drops the `else` and leaves a branch unheaded, and the third heads nothing at all.
A condition on any branch makes the fork and the join `bpmn:inclusiveGateway`, so the first two blocks freeze one such pair each, while the third stays the `bpmn:parallelGateway` pair a `parallel` has always produced.
An inclusive fork has a default flow only where the engine can take it.
With an `else` the default points at that branch, and with every branch conditioned it runs straight to the join, because a gateway whose every branch is conditioned and which has none deploys, runs, and then throws a stuck execution the first time no condition holds.
The second block leaves a branch unheaded, and that branch runs every time, so its fork has no default at all.
Both races open on `await {`: the first weighs a settled payment against a three-day timer whose branch carries `asyncBefore`, the second the restocking signal against a condition on the order, so all four triggers a branch can wait on sit in one artifact.
A plain `await` follows the two, so both forms of the keyword are frozen side by side.

A race lowers to a `bpmn:eventBasedGateway`, one `bpmn:intermediateCatchEvent` per branch, and a `bpmn:exclusiveGateway` merge, since the first branch to fire cancels the rest and exactly one of them ever runs.
No flow out of that gateway carries a condition: Operaton builds no transition for one and routes through the event scope instead, so a condition there would be content nothing reads.
The gateway, its catch events, and the merge are all elided on print, each of them recovered from the `await` block the branches spell out, and a branch's settings are written back on the catch event the engine waits at.

Contract:

- two `bpmn:inclusiveGateway` pairs and one `bpmn:parallelGateway` pair, each a `_fork` and a `_join`
- exactly one `default` attribute, referring to the flow into the `else` branch
- one `bpmn:eventBasedGateway` per race, each with one unconditioned flow per catch event and an exclusive merge
- every authored id

## `documentation.{bpmnscript,bpmn}`

A supplier-onboarding narrative carrying a `documentation` setting on the process header and on one statement of every kind that takes one: a start, a step, a user task, a service task, a script task, a send, a receive, a decision step, a call, a sub-process, and an end.
Three of the strings are picked for what they put the printer through rather than for how they read.
One spans two lines, one holds a quote and a backslash, and one opens with `${`, which reads as an expression rather than as a string and is written back escaped, so the fixture pins that both spellings land on the same text.
The recording step carries documentation and no label while the header and every other carrier hold both, so the order the two settings print in is frozen either way.

Contract:

- the `bpmn:documentation` child on the process element and on each carrying node, written ahead of that element's other children, with its text verbatim and no `textFormat` attribute
- the printed spelling of every setting, `label` ahead of `documentation` wherever a node holds both
- every authored id

## `multiple-starts.{bpmnscript,bpmn}`

An order-entry narrative carrying four start events on one process, across two chains.
`FromDesk` is the only plain start, so it is the process's default and the only one whose `form` is ever offered.
`FromShop` (message) and `FromWarehouse` (signal) sit right after it with no step of their own, so all three enter `CheckOrder` directly.
`FromPartner` (message) opens a second chain after the first chain's `end`, runs a service task of its own, and rejoins `CheckOrder` by `goto`.
Every start enters an authored step, so none of the four opens on a synthesized branch gateway.
The restructured DSL prints the file as authored: the three starts sharing `CheckOrder` print back to back above it, and `FromPartner`'s chain after `end Accepted` with its `goto`.
The idempotence block asserts the graph.

Contract:

- four `bpmn:startEvent` elements, none carrying a `bpmn:incoming`
- the four `bpmn:incoming` children of `CheckOrder` in the order their flows are met in the source, the three starts ahead of `ImportPartnerOrder`
- one `bpmn:Message` root per distinct name in first-appearance order (`OrderPlaced`, `PartnerOrderReceived`) and one `bpmn:Signal` root
- `operaton:formData` on `FromDesk` and on no other start
- an import of the frozen artifact that reports no warning at all
- every authored id

## `link-events.{bpmnscript,bpmn}`

A claim-review narrative carrying a link pair at the process level and a second pair inside a sub-process, in one program:

- `ReworkMissingReceipts` and `ReworkRejected`, two `emit link` throws raised from an `if`/`else if` chain onto the one catch `AtRework`
- `asyncBefore` on `AtRework`, legal on a catch because the engine runs it as an activity while a throw has none
- `ToAudit` and `AtAudit` sitting together inside `Settlement`, both ends in one scope as the engine requires
- a catch chain holding an `if`/`else` that rejoins before its `goto` back into the main flow

Every chain that precedes a catch ends on an authored `end`, a `goto`, or an `emit link`, because a link catch takes no incoming flow and such an end prints under its reserved id and is refused when read back.
The label rule applies to the header too, so it reads `process claim-review {` with no label, since a `label: "Claim Review"` would come back missing.
An `emit link` inside a guard ends its branch, so the restructured DSL prints the guard as a `goto` onto the throw and the throw itself as a top-level statement after `end Closed`, because an intermediate throw has a chain the printer keeps at its authored scope, where a bare end has none.
The IR is the same either way, which is what the idempotence block asserts.
That order is pinned: `end Closed`, the two `emit link` throws, then `await link AtRework("Rework", asyncBefore: true)` and the rework chain with its `if`/`else` intact, ending in `goto AssessClaim`.
Inside the sub-process the order is `end Settled`, `emit link ToAudit("Audit")`, `await link AtAudit("Audit")`, the audit task, and `end Audited`.

Contract:

- five `bpmn:linkEventDefinition` elements, three named `Rework` and two `Audit`
- the element `name` equal to the link name on each of the five ends
- `bpmn:incoming` on a throw alone and `bpmn:outgoing` on a catch alone
- `operaton:asyncBefore` on `AtRework` and nowhere else
- no derived root of any kind
- the `ToAudit` and `AtAudit` shapes inside the `Settlement` shape
- an import of the frozen artifact that reports no warning at all
- the restructured DSL order above
- every authored id

## `forms.{bpmnscript,bpmn}`

A gym-membership narrative carrying every extension a form field takes, spread over a start form and a task form so one artifact exercises both carriers.
`Applied`'s form covers a string field with three built-in constraints (`required`, `minlength`, `maxlength`), a date field pinning its `pattern`, an `enum` field with two labelled values and one bare value beside a `property` line, and a plain boolean default.
`ConfirmPayment`'s form covers a number field bounded by `min`/`max`, a string field with a custom `validator` class, a `readonly` string field carrying two `property` lines, and a required boolean field the `if` below reads.
Every constraint sits on the type its validator accepts, the bounds on a `number` or a `string` field alone and the flags and `validator` on any type, because the engine deploys a mismatch and fails every submission rather than refusing the deployment.

Contract:

- the `(element id, FormField[])` table in `tests/forms.round-trip.test.ts`, asserting `Applied` and `ConfirmPayment` keep every value, constraint, pattern and property at each hop and through import
- the frozen `plan` and `fullName` elements, pinning the child order (properties, validation, values) and that `required` writes with no `config`

## `process-settings.{bpmnscript,bpmn}`

An order-intake process carrying the settings that sit on the process, on a start, on a form and on an event, one of each in a single artifact.
The header sets a numeric `jobPriority` and an expression `taskPriority`, and two process listeners register on `start` and `end`, the first a class binding with an injected field and the second an inline script.
The start sets a `formKey` beside a form whose `customerNumber` field is the business key, and the user task's form marks `orderNumber` the same way.
An `emit signal` maps one input and one output, a plain `await message` maps an output, the first branch of the `await` race maps an input, and the closing end maps an input.
The second branch of the race stays plain, so a race with and without a mapping is pinned in one place.

Contract:

- the `jobPriority` and `taskPriority` attributes on the process
- the two `operaton:executionListener` children of the process's `extensionElements`, in authored order, with the field and the script verbatim
- `formKey` on the start
- `businessKey` on each `operaton:formData`, referring to the field the flag sits on
- the `operaton:inputOutput` element on the throw, the catch and the race branch's catch event, and on the end

`tests/process-settings.round-trip.test.ts` also round-trips each setting from hand-written XML and a start form reference by version, which the artifact leaves out because a start takes either a key or a reference.

## `external-task.{bpmnscript,bpmn}`

A card-payment narrative carrying every extra a step handed to an external worker takes, spread over the three task kinds that bind to a topic.
`ChargeCard` is a `service` task with a numeric `taskPriority`, two `property` lines the worker fetches with the task, and two `error ... when` mappings in the order they raise.
`SendReceipt` is a `send` task with an expression `taskPriority` and one `property` line.
`RateFraud` is a `decide` task with one mapping, so a mapping outside the service tag is pinned too.
`PAYMENT_DECLINED` is caught by a handler attached to `ChargeCard` and `GATEWAY_DOWN` by a process-wide one, so the artifact carries a code a handler uses beside one only the mappings raise.
Every mapping condition is written structured rather than as a raw `"${...}"` string, since a raw string prints back structured and the IR compared after the round trip would differ.

Contract:

- the `EXTERNAL_BINDINGS` record in `tests/external-task.round-trip.test.ts`, asserting `ChargeCard`, `SendReceipt` and `RateFraud` keep their priority, properties and error mappings at each hop and through import
- the frozen artifact's `operaton:taskPriority`, `operaton:properties` and `operaton:errorEventDefinition` children, and the two `bpmn:error` roots in first-use order

## `script-resources.{bpmnscript,bpmn}`

A price-quote narrative in which every position that takes a script loaded from a file holds one, beside one script written inline.
`ComputeQuote` is a script task with an empty `groovy` fence and `from "deployment://scripts/compute-quote.groovy"`.
`ReviewQuote` loads an input value from the expression path `"${rulesPath}"`, an output map entry from the deployment, and a task listener from a path without a scheme.
`SendQuote` loads an execution listener from the classpath, and `StampQuote` keeps its script inline, so both script sources sit in one artifact.

Contract:

- the five paths in source order, as `operaton:resource` on the `bpmn:scriptTask` and as `resource` on each `operaton:script`
- the inline script body written verbatim
- the printed source equal to the authored one byte for byte

## `gateway-settings.{bpmnscript,bpmn}`

A loan-application narrative in which each of the five gateway statements carries a parens of its own, so one artifact freezes all ten spellings a gateway head takes: the five engine keys for the split, the loop gateway, the fork or the race, and the five `join*` keys for the join synthesized beside it.
Four of the statements also label their gateways with `label` and `joinLabel` and hang execution listeners on them: the `if` and the `while` in a member block between head and body, the first `parallel` and the `await` as listener lines before the first branch, with `on joinEnd` reaching the parallel join.
The `if` chain carries three head keys and two join keys and its `else if` head none, because the chain lowers to one split and one join and the head parens governs both.
The `while` carries `asyncAfter` and a retry cycle, and its body holds a plain `if` whose two gateways carry nothing, so a gateway written bare is frozen beside the ones written with settings.
The `do ... while` sits inside a sub-process, the one nesting the artifact has, and carries `asyncBefore`, `exclusive: false`, and a priority, since a bare priority or `exclusive` needs the async flag beside it to configure a job at all.
The first `parallel` weighs nothing, so the pair stays `bpmn:parallelGateway`, and it puts `asyncBefore` on the fork and the other three `join*` keys on the join.
The second weighs one branch, so the pair is `bpmn:inclusiveGateway`, and it puts `asyncBefore` and an expression priority on the fork and one key on the join.
The `await` carries `asyncBefore` and a priority on the head and one `join*` key on the exclusive merge behind it, and never `asyncAfter`, which `BpmnParse.parseEventBasedGateway` refuses to deploy.

Every job setting in the artifact sits on a gateway, so a direction that moved one onto a neighbouring node would put an attribute where the contract allows none.
The comparison at each hop keeps a join that carries a setting or a listener rather than inlining it as a pass-through the way `tests/helpers/normalize-ir.ts` treats every other synthesized join, because an inlined join takes its settings out of both sides of the comparison at once and a `join*` key one direction dropped would go unseen.

Contract:

- the per-gateway record in `tests/gateway-settings.round-trip.test.ts`, asserting each of the twelve gateways carries exactly its settings, label and listeners at each hop, the bare ones included
- the `name`, `operaton:asyncBefore`, `operaton:asyncAfter`, `operaton:exclusive` and `operaton:jobPriority` attributes and the `operaton:executionListener` and `operaton:failedJobRetryTimeCycle` children on the gateway elements, listeners before the retry cycle
- the printed head of every gateway statement, with its parens or without, and every listener line printed for a gateway
- an import of the frozen artifact that reports no warning at all
- every authored id

## `mail-and-shell.{bpmnscript,bpmn}`

An incident-report narrative binding the two behaviours Operaton builds itself, `type: "mail"` and `type: "shell"`, spread over the three tags that take the binding.
`RateSeverity` is a `decide` step running a shell command and nothing else, the one field `BpmnParse.validateFieldDeclarationsForShell` requires.
`PageOnCall` is a `send` task running a shell command with an argument, the variables its output and exit code land in, and `wait = "true"`, spelled the one way `ShellActivityBehavior.readFields` reads as true.
`MailOnCall` is a `service` task setting `to`, `cc`, a `subject` expression, a `text` literal and an `html` expression, so both value slots a field takes sit on one task.

Contract:

- the `BUILTIN_BINDINGS` record in `tests/mail-and-shell.round-trip.test.ts`, asserting the three tasks keep their type and every field, in order and in its value slot, at each hop and through import
- `operaton:type="shell"` on the `bpmn:businessRuleTask` and the `bpmn:sendTask` and `operaton:type="mail"` on the `bpmn:serviceTask`, each with its `operaton:field` children written as a `stringValue` attribute or an `operaton:expression` child
- the printed head of each task with its `type` and the field lines beneath it
- an import of the frozen artifact that reports no warning at all
- every authored id

## `connector.{bpmnscript,bpmn}`

An order-notification narrative whose steps call external systems through the Connect plug-in.
`PostOrder` is a `service` step whose `request` lines cover every value form a request takes, a text, a map and an expression, and whose `response` lines set two variables, one through a JavaScript fence.
`MailCustomer` is a `send` step with text requests, and `RateAddress` is a `decide` step with a connector and no parameters.
`ReportDelivery` carries `request` and `response` lines beside the step's own `input` and `output`, so both mappings sit side by side.
`AnnounceShipment` is an `emit message` with a connector, so the connector sits on a message definition as well as on a task.

Contract:

- the `CONNECTOR_BINDINGS` record in `tests/connector.round-trip.test.ts`, asserting every step keeps its whole connector binding at each hop and through import
- the `operaton:connector` element of `ReportDelivery`, its `operaton:connectorId` and its own `operaton:inputOutput`, written ahead of the step's `operaton:inputOutput`

## `review-loop.{bpmnscript,bpmn}`

The approve-review loop of an invoice process, the shape every approve-or-rework loop drawn by hand takes and the one the Operaton invoice example is built around.
An invoice is approved or sent back for review, and a review that clarifies it goes round again, so the loop is a `do ... while` whose head is the "clarified" decision.
The split inside the loop body carries a condition on both routes, `approved` leaving the loop by `goto` for the bank transfer and `!approved` staying in it for the review call, and the chain has no `else`.
The route leaving the loop puts that split's immediate post-dominator outside the loop, so the split has no join of its own, and with no unconditioned route it has no guard clause either.
The printer continues it at the loop gateway instead, so the review call prints inside the loop and only the leaving route is a jump.
The two condition variables are declared as `var` lines, an exception to the form-field rule: the IR does not carry them, so the restructured DSL declares them again as `var x: any`, the type a read alone can say.

The frozen file's split carries a default flow to the join, which the compiled else-less chain gives it and which a hand-drawn original lacks.
That is why the import-first pin of the modeler's shape, with a condition on every route and no default anywhere, lives in `tests/goto-fallback.round-trip.test.ts` rather than here.

Contract:

- one `bpmn:exclusiveGateway` split carrying `${approved}`, `${!approved}` and a `default` into the join, that join with two incoming flows, the loop gateway carrying the `${clarified}` back edge into `ApproveInvoice` and a default exit into `InvoiceNotProcessed`
- the restructured DSL printing the `if`/`else if` chain inside the `do` body with the review call inline
- an import of the frozen artifact that reports no warning at all
- every authored id

## `script-conditions.{bpmnscript,bpmn}`

A parcel-routing narrative in which every condition is a script the engine runs.
The `if` chain weighs the parcel with a one-line groovy fence, picks the European route with a multi-line groovy fence that defines a local, takes the courier route on a condition loaded from `deployment://scripts/express.groovy`, and falls back to the overseas route.
The `while` repeats the reprint as long as a one-line JavaScript condition ending in `;` holds, and `await condition(...)` waits on a one-line groovy fence.
The source carries no `var` line: the scripts read their variables through `execution.getVariable`, and the printer infers no declaration from code inside a fence.

Contract:

- the `language` attribute on every `bpmn:conditionExpression` and on the catch's `bpmn:condition`, spelled as the fence tag
- `operaton:resource` beside `language` and an empty body on the loaded route
- each conditioned flow's `name` equal to its trimmed code, or to the path on the loaded route
- the printed source equal to the authored one byte for byte
- an import of the frozen artifact that reports no warning at all
- every authored id

## `unstructured-goto.bpmn`

A deliberately unstructured BPMN file.
Two exclusive gateways, `RouteA` and `RouteB`, cross-branch so that neither post-dominates the other and there is no single join where all branches reconverge: `RouteB` jumps into `Beta`, which is also a direct branch target of `RouteA`, so `Beta` has two predecessors from different gateway regions.
That's the classic irreducible shape no structured `if` or `while` can express, and it ends in two distinct end events, `Done` and `DoneBeta`.

This is the input for the goto-degradation import path.
`xmlToIr` must read it without throwing, since every element kind is supported and every sequence flow resolves, and the restructuring `irToDsl` must fall back to `goto` for the edges it cannot fold into a structured block.
The file is a realistic modeler artifact, with MIWG `<bpmn:incoming>` and `<bpmn:outgoing>` children, `operaton:` extensions, and a `<bpmndi:BPMNDiagram>` block with hand-picked coordinates.
`xmlToIr` discards all DI data, so only the semantic graph reaches the IR.
