---
status: accepted
date: 2026-12-02
decision-makers: Marlon Kranz
---

# Listeners reuse `on` inside the attribute block

## Context and Problem Statement

Operaton runs user code at points in an element's lifecycle that never appear as flow nodes.
An execution listener fires when a node starts or ends.
A task listener fires on one of several user task lifecycle events, and one of them, `timeout`, carries its own timer.
Each listener states its event and exactly one binding, a class, an expression, a delegate, or a script, which is the same exactly-one rule a service task binding carries.

BPMNscript uses `on` to catch a BPMN event: `on error(E409) { ... }` guards a block, and a boundary form docks that catch onto one activity.
A listener is not a caught event: it never appears in the diagram, and it fires on the element's own lifecycle rather than on something the process throws.
Writing it as `on create(class: "...")` spells that lifecycle callback with the same word a catch uses, so one word covers two ideas.
Whether the listener surface earns its own keyword or reuses `on` and accepts that ambiguity is the first question here.

Three more are settled by the engine rather than by taste, because a shape the surface calls legal has to deploy.
`BpmnParse.parseTaskListeners` accepts six event words, so a surface word for the assignment event that is not the engine's writes an `event` attribute the deployment refuses and cannot read a real file back.
`BpmnParse.parseTimeoutTaskListener` reads the listener's `id` and adds an error when it is null, since the id is baked into the timer job's handler configuration and keys `TaskDefinition.addTimeoutTaskListener`, so a timeout listener needs an id even though no author writes one.
`BpmnParse.checkActivityInputOutputSupported` adds an error for an `operaton:inputOutput` on a `bpmn:subProcess` whose `triggeredByEvent` is `true`, which is exactly where a host-less `on` handler's `input` and `output` lines would lower.
A host-less handler also lowers to two BPMN elements, so a further question follows: which of the two carries the engine attributes written on the statement?
The last is where a process registers its own execution listeners, since the engine runs them on the process's start and end as it runs a step's, and the process has a settings parens in its header and a body that holds declarations and statements.

A sequence flow runs listeners as well.
`BpmnParse.parseExecutionListenersOnTransition` reads every `operaton:executionListener` on a flow with the activity listener parser and registers it for the flow's one event, `take`, without reading its `event` attribute.
`BpmnParse.isValidEventNameForScope` refuses `take` on an activity, so the event exists on flows alone.
The script writes no sequence flow, so a flow's listeners need a place on something the script does write.

## Decision Drivers

- Every reserved keyword is a name an author permanently loses for a variable or a step, and `listener` is a name a real process might want.
- A listener's shape is fixed by the engine and checkable while typing: one event from a finite set, exactly one binding, a timer only when the event is `timeout`.
- A program the validator accepts must deploy, and a document that deploys must import and rebuild to one that still deploys ([ADR-0012](0012-honest-bpmn-import.md)).
- One fact about the language lives once: the event words, the parameter hosts and the id scheme are read off one table each.
- The timer clause, the fenced script block, and the `class`, `expression`, and `delegate` keys exist, so reusing them costs less than specifying new forms for listeners.
- No new key on the surface for something the engine derives, and no second spelling to document.

## Considered Options

- Reuse `on` inside the attribute block, letting position decide whether it is a listener or a caught event: the language spells one idea once, the timer clause and the bindings carry over unchanged, and nothing is reserved, at the price of a meaning that is positional, so a reader must check what encloses the line.
- Add a distinct `listener <event> { ... }` keyword: the word alone would say the block is an engine callback rather than a flow node, keeping apart two things BPMN itself keeps apart, but it spends a reserved word on an idea the language has a word for, and every file pays that cost whether or not it registers a listener.
- Spell every event as the engine does, mint the timeout listener's id on export, and refuse parameters on a host-less handler: one spelling per fact, the wire carries it as written, and the id needs no key the author never reads.
- Keep a shorter `assign` on the surface and map it to `assignment` on the wire: one event word would then have two spellings, one in the language and one in every diagram and engine log, and the mapping would be the one place the event table is not the whole truth.
- Register a process's listeners as `on start` and `on end` lines at the top of its body, before the first statement: the body is the process's member block, so the listener reads as it does on a step and inherits the bindings, the script block and the fields, at the price of two event words, since no other event exists on a process.
- A process's listeners in the header parens: the header would hold every process setting, but a listener is a structured member that [ADR-0011](0011-structured-grammar-one-bracket-shape.md) keeps out of the scalar bracket.
- A process's listeners anywhere among the body's statements: a listener could sit next to the step it concerns, but it would read as a handler statement of the same word, and an `on start` between two steps would not run when that step starts.
- Give the timeout listener an `id` key, keep the parameter grant, and move the mapping onto the trigger start event: an authored id would survive a round trip, but `BpmnParse.parseStartEvents` calls `ensureNoIoMappingDefined` on every start event, so the nested start cannot take the mapping either, and the key would be the only listener setting the engine derives rather than reads.
- Write a flow's listeners as `on take` lines where the flow starts, in the member block of the element it leaves and first in the branch block a gateway's flow enters, and carry the listeners of every other flow in the IR with a print warning: each listener reads beside the element or branch it belongs to, at the price of four positions with no slot.
- A take line before the flow's target: a target with several incoming flows would leave the line unclear about which flow it observes.
- A take line in a gateway's member block that refers to its branch by index: the gateway's listeners would stay together, but the line would depend on the order of the branches.
- A `joinTake` event on the statement that creates a join, for the join's out-flow: one more position covered, at the price of an event word the engine does not have.
- Refuse a document whose flow listener has no slot: the printed script would lose nothing, but files the engine deploys would refuse.
- `take` as a reserved word in a head rule of its own: the parser would need no preference among a block's members, at the price of a reserved word.

## Decision Outcome

Chosen: reuse `on` inside the attribute block, spell every event as the engine does, mint the timeout listener's id on export, refuse an io mapping on a handler, register a process's listeners as `on` lines at the top of its body, and write a flow's listeners as `on take` lines where the flow starts.
`on` reads as "when this happens, run that" everywhere it appears, and a keyword buys its clarity with a permanently reserved word.
The id, the io mapping and the flow listener rules each follow from one engine method and add nothing to the surface beyond the engine's own event word.

The event word is a soft word, like a trigger word: every task listener event lexes as an identifier, and the validator checks each against the element kind it was written on.
`start` and `end` lex as statement keywords instead, so the grammar lists those two as the listener event position's exceptions.
An `on` clause becomes an execution listener or a task listener by its event word alone, since the two event sets never overlap, so the surface never has to spell the distinction the XML draws between `operaton:executionListener` and `operaton:taskListener`.

A fenced script counts as a listener's binding, so a listener that also sets `class`, `expression`, or `delegate` is refused.
A listener's script binding may be loaded from a file, written as the fence followed by `from` and a path, as on a script task ([ADR-0037](0037-scripts-loaded-from-a-file.md)).

Every `timeout` task listener is written with the id `<task id>_timeout_<n>`, `n` counting the task's timeout listeners from one in document order.
An id the document holds is stepped past, the way a synthesized element's id is ([ADR-0010](0010-deterministic-synthesized-ids.md)).

A process registers its execution listeners with `on start` and `on end` lines at the top of its body, which is its member block, ahead of the declarations and statements, and the printer writes them under the header before the `var` and `error` declarations.
Only those two events exist there, so the grammar lists them as keywords in that position, and a handler such as `on error { }` opening the body still parses as a handler.
The listener takes the same bindings, script block and fields as a step's, and the process's execution listeners lower to the `extensionElements` of the `bpmn:process`.
A gateway takes its listeners on the statement that creates it, as `on start` and `on end` lines for the split and `on joinStart` and `on joinEnd` for the join, inside the braces of `parallel` and `await { }` before the first branch and in a member block between head and body on `if`, `while` and `do` ([ADR-0040](0040-what-a-synthesized-gateway-carries.md)).

A sequence flow has no statement of its own, so its listeners are `on take` lines in the block of the element the flow starts at.
A step, a `start`, an `await`, an `emit`, a sub-process, a call, a handler and a race branch's catch each draw one flow out, and a take line in the member block lands on that flow.
For a handler that is the flow leaving its boundary event or its event sub-process start, and the line goes in the member block between the handler's head and its body: `on A: timer("PT1H") { on take(class: "com.example.Late") } { user Escalate }`.
A flow out of a gateway starts at no element the script writes, so its take lines open the branch block it enters.
That is the block of an `if`, `else if` or `else`, a `parallel` branch, and the body of `while` and `do`, where the line observes the flow the loop's test takes into the body (for `do`, the back edge).
The validator refuses a take line on `end`, `throw` and an undo block or step, which no flow leaves, in a gateway's member block and in the braces of `parallel` and `await { }`, after a statement, and at the head of a sub-process, handler or race branch body.
A branch holding take lines and no step still draws the empty-branch warning, and `else { on take(...) }` is how the printer writes a listener on a default route that runs straight to the join.

The grammar reads a block's leading listener lines before its statements, so `on take(class: "x") { field f = "v" }` at a branch head is a listener with a field.
The same text after a statement parses as a host-less handler, as it does at every other statement position.

The IR holds a flow's listeners as an ordered list of bindings, `SequenceFlow.takeListeners`, with no event, since the engine reads none.
The export writes each with `event="take"`, and the importer reads one with any or no `event` and reports a `rewritten` warning for each flow whose listeners state anything but `take`.
Four positions have no take slot: a join's out-flow, a loop's exit, an event-based gateway's flow to a catch, and a flow of a step with several outgoing flows.
Their listeners stay in the IR, where the comparison of the two documents still sees them, and the printer leaves them out of the script with one `droppedSetting` warning per flow.
Where the printer elides a merge that lets each arriving token through on its own, the merge's out-flow listeners print after the take lines of each route into it, since a token on that route runs the two lists in that order.

An `on` handler takes no `input` or `output` line in either form, since the engine refuses a mapping on a boundary event and on an event sub-process alike.
The attribute block rule for a handler therefore grants no parameters, and the validator's existing parameter-host message lists the kinds that take one.

Engine attributes on a handler statement land on the element that survives printing.
A hosted handler lowers to one `bpmn:boundaryEvent`, so there is no choice.
A host-less handler lowers to two elements instead, a `bpmn:subProcess` and a nested trigger `bpmn:startEvent`, and its attributes go on the sub-process because the synthesized start event is elided on print.
The timer job's own settings, `jobPriority`, `retryCycle` and `exclusive`, go on that trigger start event instead, since the timer job is the start's, and the printer lifts them back into the head.

### Consequences

- Good, because no word is reserved.
  `listener`, `create`, and `timeout` stay free for a step or a variable name.
- Good, because the timer clause, the script block, and the three binding keys are reused as they stand.
  Highlighting, completion, and the binding diagnostic extend to listeners for free.
- Good, because every program the validator accepts deploys, and a Modeler-authored file with an assignment listener or an id-carrying timeout listener imports without a refusal or a warning.
- Good, because a listener's binding is a list of its own rather than the members every other element carries.
  A listener's block nests no form, no input or output parameter, and no other listener.
  The one member it holds beside its bindings is an injected field ([ADR-0018](0018-forms-and-field-injection.md)).
- Good, because a process's start and end listeners read as a step's do, and a Modeler-drawn process carrying one imports and prints without a warning.
- Good, because a flow listener on the flow out of a step, an event, a handler or into a branch imports, prints beside that element or branch, and rebuilds onto the same flow.
  `take` is the engine's own event word and stays a soft word, so flow listeners reserve nothing.
- Bad, because a reader must check the enclosing context to know which `on` they are looking at: inside a task's braces it is a callback, at statement position it is a catch, at the top of a process body it is a process listener, and at the head of a branch block it is a flow listener.
- Bad, because a listener on a join's out-flow, a loop's exit, an event-based gateway's flow to a catch or a flow of a step with several outgoing flows is left out of the printed script, and the rebuilt process runs without it.
- Bad, because a timeout listener's authored id is replaced by the minted one on a round trip, so a document that names its timeout listeners rebuilds under the tool's names.
- Bad, because a value a host-less handler's body needs has to be mapped on a step inside the body rather than on the handler.

### Confirmation

`packages/language/test/validating.test.ts` pins `on assignment` accepted and `on assign` refused with the list, and a parameter on either handler form refused with the parameter-host message.
`packages/transform/test/ir-to-xml.test.ts` pins a timeout listener written as `<task id>_timeout_1`.
`packages/transform/test/xml-to-ir.test.ts` pins `event="assignment"` imported and an event a listener's position does not accept refused, and the listeners golden pins a listener id consumed without a warning.
The frozen pairs `tests/golden/listeners.{bpmnscript,bpmn}` and `tests/golden/input-output.{bpmnscript,bpmn}` carry the three shapes and import without a warning.
The process listener tests in `packages/language/test/validating.test.ts` pin `on start` and `on end` accepted at the top of a body and a take or task event refused there.
The take listener table in the same file pins every slot accepted and every refused position with its message.
`packages/transform/test/ir-to-dsl.test.ts` prints each slot, the lines an elided merge hands on, and the warning for a flow with no slot, and `packages/transform/test/xml-to-ir.test.ts`, `ast-to-ir.test.ts` and `ir-to-xml.test.ts` pin the import with its `rewritten` warning, the flow each slot compiles onto, and the written `event="take"`.
`tests/flow-listeners.round-trip.test.ts` takes each slot through every hop, and `tests/e2e/flow-listeners-and-forms.test.ts` deploys originals and rebuilds to a real engine and compares the listeners that run.

## More Information

The intermediate representation carries a listener as an event plus a four-way tagged binding mirroring `ServiceTaskBinding`, and a `timeout` task listener also carries the timer the event layer models.
Operaton behaviour was read from `BpmnParse.parseTaskListeners`, `BpmnParse.parseTaskListener`, `BpmnParse.parseTimeoutTaskListener`, `BpmnParse.checkActivityInputOutputSupported`, `BpmnParse.ensureNoIoMappingDefined`, `BpmnParse.parseExecutionListenersOnTransition`, `BpmnParse.isValidEventNameForScope` and `TaskListener`.

Related decisions: [ADR-0010](0010-deterministic-synthesized-ids.md) (deterministic structural ids), [ADR-0012](0012-honest-bpmn-import.md) (the import contract this surface honors), [ADR-0018](0018-forms-and-field-injection.md) (the field a listener's block holds), [ADR-0021](0021-operaton-engine-attributes-as-named-ir-fields.md) (engine attributes as named IR fields).
