---
status: accepted
date: 2026-08-27
decision-makers: Marlon Kranz
---

# Listeners reuse `on` inside the attribute block

## Context and Problem Statement

Operaton runs user code at points in an element's lifecycle that never appear as flow nodes.
An execution listener fires when a node starts or ends.
A task listener fires on one of several user task lifecycle events, and one of them, `timeout`, carries its own timer.
Each listener names its event and exactly one binding, a class, an expression, a delegate, or a script, which is the same exactly-one rule a service task binding already carries.

BPMNscript already uses `on` to catch a BPMN event: `on error(E409) { ... }` guards a block, and a boundary form docks that catch onto one activity.
A listener is not a caught event: it never appears in the diagram, and it fires on the element's own lifecycle rather than on something the process throws.
Writing it as `on create(class: "...")` spells that lifecycle callback with the same word a catch uses, so one word covers two ideas.
Whether the listener surface earns its own keyword or reuses `on` and accepts that ambiguity is the first question here.

Three more are settled by the engine rather than by taste, because a shape the surface calls legal has to deploy.
`BpmnParse.parseTaskListeners` accepts six event words, so a surface word for the assignment event that is not the engine's writes an `event` attribute the deployment refuses and cannot read a real file back.
`BpmnParse.parseTimeoutTaskListener` reads the listener's `id` and adds an error when it is null, since the id is baked into the timer job's handler configuration and keys `TaskDefinition.addTimeoutTaskListener`, so a timeout listener needs an id even though no author writes one.
`BpmnParse.checkActivityInputOutputSupported` adds an error for an `operaton:inputOutput` on a `bpmn:subProcess` whose `triggeredByEvent` is `true`, which is exactly where a host-less `on` handler's `input` and `output` lines would lower.
A host-less handler also lowers to two BPMN elements, so a further question follows: which of the two carries the engine attributes written on the statement?
The last is where a process registers its own execution listeners, since the engine runs them on the process's start and end as it runs a step's, and the process has a settings parens in its header and a body that holds declarations and statements.

## Decision Drivers

- Every reserved keyword is a name an author permanently loses for a variable or a step, and `listener` is a name a real process might want.
- A listener's shape is fixed by the engine and checkable while typing: one event from a finite set, exactly one binding, a timer only when the event is `timeout`.
- A program the validator accepts must deploy, and a document that deploys must import and rebuild to one that still deploys (ADR-0012).
- One fact about the language lives once: the event words, the parameter hosts and the id scheme are read off one table each.
- The timer clause, the fenced script block, and the `class`, `expression`, and `delegate` keys exist, so reusing them costs less than specifying new forms for listeners.
- No new key on the surface for something the engine derives, and no second spelling to document.

## Considered Options

- Reuse `on` inside the attribute block, letting position decide whether it is a listener or a caught event: the language names one idea once, the timer clause and the bindings carry over unchanged, and nothing is reserved, at the price of a meaning that is positional, so a reader must check what encloses the line.
- Add a distinct `listener <event> { ... }` keyword: the word alone would say the block is an engine callback rather than a flow node, keeping apart two things BPMN itself keeps apart, but it spends a reserved word on an idea the language already has a word for, and every file pays that cost whether or not it registers a listener.
- Spell every event as the engine does, mint the timeout listener's id on export, and refuse parameters on a host-less handler: one spelling per fact, the wire carries it as written, and the id needs no key the author never reads.
- Keep a shorter `assign` on the surface and map it to `assignment` on the wire: one event word would then have two spellings, one in the language and one in every diagram and engine log, and the mapping would be the one place the event table is not the whole truth.
- Register a process's listeners as `on start` and `on end` lines at the top of its body, before the first statement: the body is the process's member block, so the listener reads as it does on a step and inherits the bindings, the script block and the fields, at the price of two event words, since no other event exists on a process.
- A process's listeners in the header parens: the header would hold every process setting, but a listener is a structured member that ADR-0011 keeps out of the scalar bracket.
- A process's listeners anywhere among the body's statements: a listener could sit next to the step it concerns, but it would read as a handler statement of the same word, and an `on start` between two steps would not run when that step starts.
- Give the timeout listener an `id` key, keep the parameter grant, and move the mapping onto the trigger start event: an authored id would survive a round trip, but `BpmnParse.parseStartEvents` calls `ensureNoIoMappingDefined` on every start event, so the nested start cannot take the mapping either, and the key would be the only listener setting the engine derives rather than reads.

## Decision Outcome

Chosen: reuse `on` inside the attribute block, spell every event as the engine does, mint the timeout listener's id on export, refuse an io mapping on a handler, and register a process's listeners as `on` lines at the top of its body.
`on` already reads as "when this happens, run that" everywhere it appears, and a keyword buys its clarity with a permanently reserved word.
Each of the other three rules follows from one engine method and adds nothing to the surface.

The event word is a soft word, like a trigger word: every task listener event lexes as an identifier, and the validator checks each against the element kind it was written on.
`start` and `end` lex as statement keywords instead, so the grammar names those two as the listener event position's exceptions.
An `on` clause becomes an execution listener or a task listener by its event word alone, since the two event sets never overlap, so the surface never has to spell the distinction the XML draws between `operaton:executionListener` and `operaton:taskListener`.

A fenced script counts as a listener's binding, so a listener that also sets `class`, `expression`, or `delegate` is refused.
A listener's script binding may be loaded from a file, written as the fence followed by `from` and a path, as on a script task ([ADR-0037](0037-scripts-loaded-from-a-file.md)).

Every `timeout` task listener is written with the id `<task id>_timeout_<n>`, `n` counting the task's timeout listeners from one in document order.
An id the document already holds is stepped past, the way a synthesized element's id is (ADR-0010).

A process registers its execution listeners with `on start` and `on end` lines at the top of its body, which is its member block, ahead of the declarations and statements, and the printer writes them under the header before the `var` and `error` declarations.
Only those two events exist there, so the grammar names them as keywords in that position, and a handler such as `on error { }` opening the body still parses as a handler.
The listener takes the same bindings, script block and fields as a step's, and the process's execution listeners lower to the `extensionElements` of the `bpmn:process`.
A gateway takes its listeners on the statement that creates it, as `on start` and `on end` lines for the split and `on joinStart` and `on joinEnd` for the join, inside the braces of `parallel` and `await { }` before the first branch and in a member block between head and body on `if`, `while` and `do` ([ADR-0040](0040-what-a-synthesized-gateway-carries.md)).
A sequence flow has no statement of its own in the script, so there is no block to hold a listener on it, and the importer drops one with a warning.

An `on` handler takes no `input` or `output` line in either form, since the engine refuses a mapping on a boundary event and on an event sub-process alike.
The attribute block rule for a handler therefore grants no parameters, and the validator's existing parameter-host message names the kinds that take one.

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
  The one member it holds beside its bindings is an injected field (ADR-0018).
- Good, because a process's start and end listeners read as a step's do, and a Modeler-drawn process carrying one imports and prints without a warning.
- Bad, because a reader must check the enclosing context to know which `on` they are looking at: inside a task's braces it is a callback, at statement position it is a catch, and at the top of a process body it is a process listener.
- Bad, because a timeout listener's authored id is replaced by the minted one on a round trip, so a document that names its timeout listeners rebuilds under the tool's names.
- Bad, because a value a host-less handler's body needs has to be mapped on a step inside the body rather than on the handler.

### Confirmation

`packages/language/test/validating.test.ts` pins `on assignment` accepted and `on assign` refused with the list, and a parameter on either handler form refused with the parameter-host message.
`packages/transform/test/ir-to-xml.test.ts` pins a timeout listener written as `<task id>_timeout_1`.
`packages/transform/test/xml-to-ir.test.ts` pins `event="assignment"` imported and an event a listener's position does not accept refused, and the listeners golden pins a listener id consumed without a warning.
The frozen pairs `tests/golden/listeners.{bpmnscript,bpmn}` and `tests/golden/input-output.{bpmnscript,bpmn}` carry the three shapes and import without a warning.
The process listener tests in `packages/language/test/validating.test.ts` pin `on start` and `on end` accepted at the top of a body and a take or task event refused there.

## More Information

The intermediate representation carries a listener as an event plus a four-way tagged binding mirroring `ServiceTaskBinding`, and a `timeout` task listener also carries the timer the event layer already models.
Operaton behaviour was read from `BpmnParse.parseTaskListeners`, `BpmnParse.parseTaskListener`, `BpmnParse.parseTimeoutTaskListener`, `BpmnParse.checkActivityInputOutputSupported`, `BpmnParse.ensureNoIoMappingDefined` and `TaskListener`.

Related decisions: ADR-0010 (deterministic structural ids), ADR-0012 (the import contract this surface honors), ADR-0018 (the field a listener's block holds), ADR-0021 (engine attributes as named IR fields).
