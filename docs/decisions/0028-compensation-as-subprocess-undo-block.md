---
status: accepted
date: 2026-07-18
decision-makers: Marlon Kranz
---

# Compensation as undo blocks

## Context and Problem Statement

BPMN gives a compensation handler two attachment points.
One is a boundary event on the activity being compensated, connected by a `bpmn:association` to a separate activity marked `isForCompensation`, an activity that never runs in the normal flow and only executes when compensation reaches it.
The other is a compensation event sub-process, a `bpmn:subProcess` with `triggeredByEvent="true"` whose start event carries a `compensateEventDefinition`, nested directly inside the embedded sub-process it compensates.
The engine runs both for the same intent, reversing the completed work of an activity.
It restricts the event-sub-process form to embedded sub-processes, so a separate process instance a call activity spawns has none, and caps it at one per sub-process level.
It also ignores `waitForCompletion="false"` on a compensation throw: the throw always blocks until the triggered compensation finishes.
A throw may carry an `activityRef`, which limits it to the compensation of one activity.
The question this decision settles is how the DSL exposes both attachment shapes, and how throwing compensation, for a whole scope or for one step, fits the `on`/`throw`/`emit` vocabulary the rest of the event layer already uses.

## Decision Drivers

- A shape the engine deploys and runs needs a spelling in the surface, or the import refuses it for a reason that has nothing to do with the engine (ADR-0012).
- The round trip compares the engine structure, so a surface form that maps one to one onto BPMN's elements keeps the comparison an identity and needs no tolerance.
- The audience writes processes without BPMN vocabulary already established for `on`/`throw`/`emit`, so a handler for one step reads like every other catch block.
- The engine's own rules for compensation, one handler per step, no flow into or out of a handler, no boundary event on a handler, are deployment failures, so a script that validates clean should never meet them (ADR-0013).
- A throw's target has to resolve like the other names in a script, with Go to Definition, rename and an unresolved-name error.

## Considered Options

- Two forms: the host-less `on compensation` block inside a `subprocess` or `attempt`, and a hosted form `on <step>: compensation { <one step> }` that lowers to the boundary event, the association and the handler activity.
- A wrapper rewrite, where a step that needs a handler is imported as a `subprocess` holding the step and an inner `on compensation` block, which keeps one form but adds a scope and an id Operaton shows in the activity tree and the history, needs a tolerance in the round-trip relation, and cannot be written back as the original.
- A new keyword for the per-step form, such as `undo X { }`, which gives a second word to what `on` already reads as.
- Targeted throws spelled `throw compensation(BookCar)` and `emit compensation Undo(BookCar)`, with the target as a cross-reference to a step of the block the engine searches.
- A target in the name slot or a keyed `(of: BookCar)`, where the name slot is the throw's own `goto` id and every other code is positional.
- A dedicated `compensate` verb, kept separate from `emit`, which reads unambiguously as compensation but grows the continuing-throw vocabulary to two words for one behavior and would have to be a reserved keyword.

## Decision Outcome

Chosen options: both undo-block forms, and targeted throws as a cross-reference in the paren slot.

The host-less `on compensation` block is the undo block of the `subprocess` or `attempt` it sits in.
It lowers to a `bpmn:subProcess triggeredByEvent="true"` nested inside the sub-process it undoes, whose start event carries a `compensateEventDefinition`.
The at-most-one rule and the container rule are the engine's own restriction.
A process has no completed enclosing scope to reverse, which is why `on compensation` at process level is rejected.

The hosted form `on BookCar: compensation { service CancelCar(...) }` follows the boundary-event syntax of ADR-0027.
It lowers to a compensation boundary event on the host, a handler activity marked `isForCompensation="true"` beside the host, and a `bpmn:association` from the boundary to the handler.
The association is `Association_<boundary id>` with `associationDirection="One"`, in the container of the boundary, where the engine parses the handler of a repeated host into its repetition.
The handler is an ordinary flow element of the host's container that has no sequence flow, no implicit start and no implicit end.
The body holds one step, a `subprocess` when the undo takes several, or nothing.
An empty body is a boundary without an association, which Operaton deploys and which gives the step no handler.
Any activity hosts the form, an `attempt` block included.

Compensation reaches an undo block by two routes: `throw compensation` or `emit compensation` in an enclosing scope, and a cancel end that gives up an enclosing `attempt` block, where Operaton's `CancelEndEventActivityBehavior` throws the compensation itself before handing the run to that block's cancel handler.
Without a target, a throw undoes the completed work of its scope, newest first.
With a target, `throw compensation(BookCar)` and `emit compensation Undo(BookCar)` lower to a compensation event definition with an `activityRef`, and the engine compensates the subscriptions of that one step: its handler, its multi-instance body, or a sub-process without a handler.
The target is a cross-reference resolved by the scope provider, so Go to Definition, rename and the unresolved-name error work as they do for `goto`.
Its scope is the engine's lookup, which `BpmnParse` fixes at the throw's own block, and, for a throw inside a host-less undo block, also the block around it.
A hosted handler's body is transparent to this lookup, as it is to `goto` (ADR-0027).
The target is a bare step name, and a name in any other form is an error.

Compensation joins `throw`/`emit` on the same terms every other trigger kind already established (ADR-0023).
It carries no code, because compensation has no name to correlate against, so the paren slot holds the target and nothing else.
`emit compensation` always waits for the triggered undo to finish before falling through, matching the engine, so the surface has no attribute for `waitForCompletion`.
An import drops `waitForCompletion="false"` on a throw with a warning, since the run is the same.

The validator mirrors the engine rules the two forms share:

- An undo block on a step holds zero or one activity.
- A `goto` cannot enter an undo step, because Operaton refuses a flow into a handler.
- An undo step cannot host a handler, because the engine cannot attach a boundary event to one.
- A step or sub-process has one undo block, because Operaton allows one per step.
  An empty hosted block on a sub-process that holds its own undo block is the exception, since it lowers to a boundary without an association, which Operaton deploys beside the sub-process's block.
- A compensation target is a step of the block the engine searches.
- The undo step of a repeated step is no compensation target, because the engine parses it inside the repetition.

On import, a compensation boundary pairs with its handler through the associations of its own block or of any block around it, since the engine resolves both ends of an association with a search through nested scopes.
The pairing has one exception.
A boundary on a repeated host pairs only through an association in its own block, because the engine otherwise runs the handler outside the repetition, where the rebuild would run it inside.
A boundary without an association imports as an empty undo block.
A boundary without an association on a sub-process holding its own undo block imports as an empty undo block beside that block, the one pair the validator allows.
`cancelActivity="false"` on a compensation boundary and an `activityRef` or `waitForCompletion="false"` on a compensation catch are dropped with a warning, since the engine ignores each.
An `isForCompensation="true"` on a compensation event sub-process imports without a warning, because the engine sets the same flag itself.

The import refuses the shapes with no faithful form in the script, each with a diagnostic that says what the document holds:

- a handler without a boundary event
- a boundary with two handlers
- a handler for two boundaries
- a handler in another block than its step
- an association in an outer block on a repeated host
- a flow into or out of a handler
- a boundary event attached to a handler
- an outgoing flow from a compensation boundary
- an association to an activity without `isForCompensation`
- two undo blocks on one step
- `isForCompensation` on an event sub-process without a compensation start
- a throw whose `activityRef` refers to no activity
- a throw whose `activityRef` refers to an activity outside the block the engine searches
- a throw whose `activityRef` refers to an element the script writes no step for, such as a gateway
- a throw whose `activityRef` refers to the undo step of a repeated step
- an intermediate throw, or an event sub-process holding a throw, written before the repeated step it targets
- two compensation boundaries on one step

The export writes a repeated step before every intermediate throw and event sub-process that targets it.
`BpmnParse` reads those in document order and queues a target it has not met yet.
A repeated step then creates only its multi-instance body in the block, which never clears the queued target.
The export lays the handler out below and right of its host and draws the association as an edge.
`bpmn-auto-layout` draws no association and puts a node without flows into the start column, so the layout runs with each association written as a sequence flow of the same id and binds the resulting edge back as the association's.
The `isForCompensation` mark is derived from the boundaries that refer to a handler, so the IR holds it once, as `compensationHandler` on the boundary event.

### Consequences

- Good, because a saga, several steps, each undoable, unwound in reverse when a later step fails, round-trips through the DSL and executes on the engine, whether the undo sits in a sub-process or beside a single step.
- Good, because the hosted form maps one to one onto the boundary event, the association and the handler, so the rebuilt document deploys the same structure and the comparison needs no tolerance.
- Good, because a step needs no wrapping `subprocess` to be undoable, and the activity tree and the history of an imported model keep the scopes of the original.
- Good, because a targeted throw resolves like `goto`, and a mistyped target is an error in the editor instead of a deployment failure.
- Good, because compensation reuses the same verb pair, the same catch-block reading, and the same container rule every other trigger kind already follows.
- Bad, because the surface has two spellings for undoing work, and an author chooses between a sub-process's host-less block and a hosted block on a step.
- Bad, because an association in an outer block on a repeated host refuses the import, since neither a faithful nor a behavior-preserving form exists.
- Neutral, because compensation's ordering, reverse of execution, invocation count, and the variable snapshot an undo block sees are entirely engine behavior, outside anything this surface models.

### Confirmation

`packages/transform/test` pins the lowering of both forms: `ast-to-ir.test.ts` pins the boundary event, the handler without flows and the `activityRef` of a targeted throw, `ir-to-xml.test.ts` pins `isForCompensation`, `Association_<boundary id>` in the boundary's container, and the association's edge in the diagram, and `ir-to-dsl.test.ts` pins both printed forms and re-parses them.
`xml-to-ir.test.ts` pins the pairing through enclosing associations, the repeated-host exception, the empty undo block, each refusal as a distinct message, and the dropped attributes with their warnings.
`packages/language/test` pins the validator rules with exact messages in `validating.test.ts`, and the target's resolution, completion and rename in `scoping.test.ts`, `completion.test.ts` and `navigation.test.ts`.
`tests/import-contract.round-trip.test.ts` pins the import contract for the shapes above, and `tests/compensation-steps.round-trip.test.ts` with the golden pair `tests/golden/compensation-steps.{bpmnscript,bpmn}` pins the DSL -> XML -> IR -> DSL cycle of a saga with hosted undo steps and targeted throws.
Three suites under `tests/e2e/` deploy to a real Operaton and run the undo on a running engine: an `emit compensation` raised by a process-level error handler reaching the undo block of a subprocess that had already completed, a completed subprocess's undo steps running once the `attempt` block around it is given up, and `compensation-steps.test.ts`, which runs a saga with hosted undo steps and targeted throws, and a sub-process whose own undo block runs beside a compensation boundary without a handler.

## More Information

Related decisions: ADR-0027 (the hosted `on` form and its trigger scope), ADR-0029 (work that can be given up, whose cancel end reaches these same undo blocks with no `throw compensation` written anywhere in the source), ADR-0010 (the association id) and ADR-0012 (the import contract).
