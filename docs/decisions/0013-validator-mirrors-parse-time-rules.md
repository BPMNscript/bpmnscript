---
status: accepted
date: 2026-09-14
decision-makers: Marlon Kranz
---

# The validator mirrors the engine's parse-time rules

## Context and Problem Statement

`BpmnParse` refuses a set of documents at deployment that a validator blind to the engine compiles without a word.
`addEventSubscriptionDeclaration` keeps one message or signal subscription per name on one scope, and one conditional start per condition text on the process.
A handler written inside a block subscribes on that block, since the event sub-process it lowers to takes the block as its event scope (`parseEventDefinitionForSubprocess`), and a handler attached to the block subscribes on the block too (`parseBoundaryEvents`), so the two collide on one name.
Every branch of an `await` block subscribes on the gateway (`parseIntermediateCatchEvent`), so two branches on one name collide as well.
`addEscalationEventDefinition` refuses an escalation catch without a code beside one with a code when both are boundary events on one host or both event sub-processes in one scope.
`selectInitial` refuses a second plain or timer start on a process.
A validator that keys a handler by its host name and groups handlers by syntactic container draws no diagnostic for any of these collisions, and the deployment fails with an engine message naming a generated id.

Three more facts sit beside those, silent rather than refused.
`parseScopeStartEvent` reads neither `operaton:initiator` nor a start form off a start that is not the process's own, so both compile onto a nested start and do nothing.
`DefaultFailedJobParseListener.parseActivity` stores a retry cycle only for an activity with an async flag, and `parseAsynchronousContinuation` folds `exclusive` into the async flags it sets.
`createActivityOnScope` stores a job priority that only a job declaration reads.
Each of the three keys therefore configures nothing without the job its async flag creates.
`parseServiceTaskLike` hands `resultVariable` to an `expression` binding alone, so the setting beside `topic` or `type` writes no variable.

Which of the engine's parse-time rules should the validator repeat, and how should a setting the engine never reads be reported?

## Decision Drivers

- A document the validator passes should deploy, and a refusal should reach the author on the line that caused it rather than as an engine message naming a generated id.
- A setting that configures nothing is a mistake the author cannot see on the page, since the document deploys and runs.
- Every mirrored rule states in its message what the engine does, and this record names the method behind it, so a reader can check the rule against the engine's source when the engine moves.

## Considered Options

- Mirror each parse-time refusal in the validator and warn on each setting the engine never reads.
- Leave the refusals to the engine and document them: nothing in this tool then restates a rule that can move, but the author meets the rule as a failed deployment rather than on the line that caused it.
- Mirror the refusals and refuse the unread settings too: an unread setting would be impossible to miss, but the document deploys and runs, so the refusal would reject a script the engine accepts.

## Decision Outcome

Chosen option: mirror each parse-time refusal in the validator and warn on each setting the engine never reads.
A refusal the engine makes is a fact the page can state on the right line, and a setting that does nothing leaves the process running, which is a warning's severity.

The validator groups handlers by the scope the engine subscribes them on: the host of a boundary event, or the container an event sub-process sits in.
Within one scope a message or signal name is refused twice among boundary and event sub-process catches, so a handler inside `Sub` and one attached to `Sub` collide.
A process start of the same name is keyed apart (`hasMultipleEventDefinitionsWithSameName` compares the start flag too) and sits beside either.
A boundary on a repeated host subscribes on the multi-instance body, one scope above the host's own (`getMultiInstanceScope`), so a name inside such a host stays free.
A boundary on a named handler subscribes on that handler, so it collides with a catch of the same kind and name inside the handler's body and with a second boundary on the same handler, and a handler of the same name in the outer scope stays free.
An escalation, error, or cancel catch is compared against catches of its own kind alone, and an escalation catch-all beside a coded catch of its kind is refused.
A second `on error` handler for one code draws a warning, since `addErrorEventDefinition` sorts the definitions and the runtime takes the first match, so the later handler never runs.
The engine deploys the document, which keeps this one out of the refusals above.
Two branches of one `await` block on one message or signal name are refused.
On a process, a second plain or timer start, a second message or signal start of one name, and a second condition start of one rendered condition text are refused.
A start inside a subprocess, an attempt block, or a handler body refuses `initiator` and a `form` block.

A file of several processes adds the rules the engine and the schema apply across the file, each checked in `checkModel` against the earlier processes, so a clash inside one process keeps the per-process message ([ADR-0036](0036-several-processes-in-one-file.md)).
Two processes of one name are refused, and so is a step name that another process already uses or that equals a process name, because the compiled file holds one `xs:ID` per id.
A step named like another process's generated implicit start or end is refused as it is in its own process.
A second `await link` of one name anywhere in the file is refused, since `eventLinkTargets` lives as long as the `BpmnParse` instance.
Two processes that start on one message name are refused, since `isSameMessageStartEventSubscriptionAlreadyPresent` also checks the subscriptions cached in the deployment.
One error code with two messages in two processes is refused, since the compiled file holds one `bpmn:error` per code.
A process named like an id generated inside another process (`order_2` beside `order`) is refused, since both would mint the same gateway ids.
A call key that matches no process of the file draws nothing, because the callee may be deployed from another file.

`retryCycle`, `exclusive`, or `jobPriority` written without `asyncBefore` or `asyncAfter` of the same spelling family draws a warning saying it configures no job.
`join*` pairs with `join*` and `run*` with `run*`.
On a repeated step the step's own `retryCycle` and `exclusive` pair with `asyncBefore` and `asyncAfter`, the whole-loop job, while `runRetryCycle`, `runExclusive`, and `jobPriority` pair with `runAsyncBefore` and `runAsyncAfter`, the per-run jobs.
`jobPriority` sits with the per-run keys because `parseActivity` swaps the scope to the multi-instance body before `createActivityOnScope` stores the priority, so it lands on the inner activity and prices each run's job.
The body itself is created without one, and its job takes the process's priority.
A timer carrier is exempt for all three, since the timer job reads them off the event element.
`resultVariable` beside `topic` or `type` draws the same kind of warning, since nothing writes the variable.

### Consequences

- Good, because a script that compiles also deploys where these rules are concerned, and the message says where the rule applies and that the engine refuses the shape, naming an engine method in a note only where that explains the cause.
- Good, because a setting that configures nothing is reported at the key that carries it.
- Bad, because the validator restates engine rules that can move under a new engine version.
  This record names the method behind each rule so the drift can be checked.
- Neutral, because a script with a nested start form, an unpaired job setting, or a `resultVariable` beside `topic` draws a diagnostic although it deploys.

### Confirmation

`packages/language/test/validating.test.ts` holds a row per mirrored rule, among them each cross-process rule with the diagnostic on the later process: a handler inside a block beside a boundary on it per trigger, the repeated-host exemption, the escalation pairs both ways and the legal mix, two race branches on one name, each duplicate start kind, `initiator` and a form on a start in each of the three containers, each job setting key with and without its flag on each carrier, and `resultVariable` beside each binding.
