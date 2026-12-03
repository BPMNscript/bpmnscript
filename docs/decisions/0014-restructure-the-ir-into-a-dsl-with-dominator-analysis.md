---
status: accepted
date: 2026-06-12
decision-makers: Marlon Kranz
---

# Restructure the IR into a DSL with dominator analysis

## Context and Problem Statement

The decompile direction (`irToDsl`) must turn a flat BPMN graph (the IR) back into structured BPMNscript source.
The graph may have come from a graphical modeler and may be structured, partially structured, or entirely unstructured (irreducible).

How should `irToDsl` decide which subgraphs can be phrased as `if`, `while`, `parallel` or `await` blocks, what form the routes it cannot fold take, and what happens to a region it cannot phrase at all?

## Decision Drivers

- The reconstruction must be total: every valid IR must produce a valid DSL string and never throw, because the CLI `parse` command must always produce output.
- Structured constructs should be recovered wherever the graph allows it, so the decompiled output is readable and round-trips without information loss.
- The analysis must handle AND fork and join pairs (parallel gateways), not just XOR.
- Unstructured graphs (irreducible control flow, cross-branch jumps) must degrade to `goto` statements instead of crashing the decompiler.
- A jump is the fallback for what the catalog cannot fold, never the first answer for a shape it can fold.
- A report describes what runs differently and nothing else, so a print that routes the way the model routes draws none, and what the marker line and the warnings channel say has to be enough to start a hand repair, so a lost split shows up in the source.
- The page says what the graph does.
  Statements run top to bottom and the flow between them is never written out, so a statement missing from the page is a flow the reader cannot see.
- The honest import contract ([ADR-0012](0012-honest-bpmn-import.md)): what the round trip cannot carry is reported, never dropped without a word.
- The logic must be isolated and separately testable, not entangled with IR types or the grammar.

## Considered Options

- Dominator and post-dominator analysis with a fixed pattern catalog and a `goto` fallback: each construct gets a criterion that reads the graph rather than a heuristic, and the fallback is a form the language has, so totality costs no new syntax.
- RPST (Refined Process Structure Tree) decomposition: a region tree would recover more structured patterns and would answer the continuation question for every construct at once, but the catalog with a `goto` fallback covers the supported subset.
- Ad-hoc recursive pattern matching without formal control-flow analysis: there is no criterion to check a match against, so an unstructured graph has no defined outcome and the decompiler is free to loop or to throw.
- An `if` chain for a step with more than one route out, and jumps carrying no conditions where a split degrades: the print of a common modeler shape, a task with two plain flows, then runs one route where the model runs both, and a degraded split's conditions are discarded with no marker for the reader to find.
- Refusing a step with more than one outgoing flow on import: the printer never sees the shape, but the engine deploys and runs it, and the import contract refuses only what the engine refuses or what changes a stored value.
- Keeping a split whose every route is conditioned as jumps wherever it sits: the print reports the drop and no rule is added, but a condition on every route with no default named is the common modeler shape, and the Operaton invoice example would come back running differently.
- Dropping the condition of a step's only route or a loop's exit and warning: the page reads as plain flow, but the original stops the run when the condition is false and the rebuild never does, so the report would describe a difference the print created.
- Deferring the chain that holds an elided synthesized end to the last position in its block: it conflicts with the elided-start-first rule whenever one chain holds both, only one chain can be last where there are several elided ends, and printing the end in place covers every shape it would.

## Decision Outcome

Chosen option: dominator and post-dominator analysis with a fixed pattern catalog and a `goto` fallback, because dominator analysis gives a mechanically checkable criterion for each structured construct, and the edges the catalog cannot fold degrade to `goto` instead of to a failure.

The analysis is `analyzeCfg(container): CfgAnalysis`, a pure function over one process or sub-process with `immediateDominator`, `immediatePostDominator`, `dominates`, `postDominates`, `backEdges`, `outgoing` and `incoming` queries.
`VIRTUAL_ENTRY` and `VIRTUAL_EXIT` give the dominator algorithm a unique single entry and exit.

The pattern catalog:

- XOR split with a post-dominating join -> `if`/`else if`/`else`
- Activity with a conditioned route out -> `then` routes on the step, which draw the step's own flows and no gateway ([ADR-0044](0044-printing-the-original-flows-of-a-step.md))
- Step with no route out -> `stop` after it, which writes no element ([ADR-0044](0044-printing-the-original-flows-of-a-step.md))
- Statement with more than one route out and no routes of its own -> the fork block the engine runs it as, inclusive or parallel
- Unconditioned back-edge from a body exit to the XOR head dominating it -> `while`, the loop condition read from the head's edge into the body, when that edge is the head's first route other than its default
  Operaton tests the routes in document order, so an exit listed before the body route is tested first, which `while` cannot say, and the head then prints as an `if` chain with the back edge as a dropped-edge marker.
  The body's end is where a split's other routes fall through, so a back edge that leaves an exclusive split ahead of another route other than the default would print with that route tested first, and it prints as a dropped-edge marker instead.
- Conditioned back-edge from an XOR head to the body entry dominating it -> `do...while`, the loop condition read from the back-edge itself, when that back-edge is the head's first route other than its default
  A route listed before it keeps its place as the head of an `if` chain, with the back-edge as a `goto` into the body.
- AND fork with a matching AND join -> `parallel { { } { } }`
- OR fork with a matching OR join -> the same `parallel` block with each conditioned branch headed by its condition, and the fallback flow heading a branch as `else`.
  A fallback that runs straight into the join is left out where enough branches remain to fill the block, and prints as an empty `else` where dropping it would leave too few.
- Event-based gateway whose every outgoing flow reaches an intermediate catch event -> `await { ... }` with one branch per catch, continuing at the exclusive merge the branches share when they have one
- Every other edge -> `goto <targetId>`, or a dropped-edge marker where the edge has no name to jump to

A gateway a pattern folds is never printed, which is what keeps the round trip idempotent.

`emitRoutes` asks where a split's routes come back together in six steps.
The split's own merge comes first: `pairMerges` walks up the dominator tree from each merge, a split passed on the way being closed by a merge passed before it, and the first split left open owns the merge.
`ownJoin` takes that merge while it is unprinted, at least one route reaches it before the stop node, and no route runs through a gateway the split does not dominate on the way.
The clean join is the post-dominator the split dominates, refused when the enclosing construct's stop node does not post-dominate it, since inside a `do` body the body dominates every node behind the loop, so a join behind the loop would otherwise pass the dominance checks whenever a leaving route and the loop exit share an end.
`convergence` reads where the split's live routes come back together off the model's routes by forward reachability bounded by the stop node, and so answers a split whose branch can end and whose post-dominator therefore lies at the exit.
The guard clause answers when exactly one route is unconditioned, that route being the continuation.
It admits a bare authored terminal as a branch entry when the split's route is the terminal's only incoming flow, so the terminal prints inside the `if` rather than as a `goto` with a trailing statement, and it admits a gateway the split dominates, which a jump could not name anyway.
Operaton takes the first route in document order that carries no condition or one that holds, so the chain keeps that order: a route without a condition listed before a conditioned one, the guard clause's continuation included, heads its branch as `true` in its place.
The routes after it are left out with a warning, since the engine never takes them: those after the first unconditioned route of an exclusive gateway, and the fallback of an inclusive gateway that has an unconditioned route beside it.
A route stays when a step behind it is reached by no other way, since leaving it out would drop that step from the page.
The enclosing continuation is the stop node the enclosing construct handed down, and answers only while that node is defined, no route is unconditioned, and at least one route's target is dominated by the split and post-dominated by the stop node.
The chain then walks that route inline, prints the routes that leave the region as jumps, and stops at the stop node where the enclosing construct carries on.
The same rule serves a split inside a `while` body, a `do` body and a branch, including a split inside a guarded branch.
Outside any enclosing construct, a split whose every route is conditioned and that has no default continues at a route whose target has no other incoming flow or is already printed: its last route in document order when that one qualifies, else its first that does.
That route keeps its condition over an empty branch, the walk carries on at its target after the `if`, and a second print reads the same.
Such a split stops the run when no condition holds, so its chain closes with `else fail` ([ADR-0031](0031-inclusive-and-event-based-gateways.md)) and the rebuilt split stops where the model stops.
With no such route the jumps stay, under the same `else fail`.
A loop gateway's exit that carries a condition prints as a guard after the `} while (...)` line, `if (c) { } else fail` with an empty branch, and so does the only route out of a step when it is conditioned.
The engine stops the run when that condition is false, which the guard says and a plain fall-through would not, so the print reports no dropped condition.
Every route of a folded exclusive split gets a form: a condition heads its branch, and a route carrying none heads a branch as `true`, takes the chain's `else`, or runs straight into the join as the chain's fall-through, since heading that last route instead would put a `true` over an empty branch and leave the rest of the chain unreachable.

An activity with a conditioned route prints its routes on the step itself, except where its routes meet again at a parallel or inclusive gateway, where it is a repeated step with a default, and where an enclosing loop prints one of its flows.
A step the routes do not cover is read by `followLinear`, which reads its routes off the model, and two or more hand the step to the fork printer as its split, since `BpmnActivityBehavior.performOutgoingBehavior` leaves a step by every flow whose condition holds or that carries none, and by the flow the step marks as `default` only when none was taken.
The block is inclusive when any route carries a condition or the step has a `default`, the rule `InclusiveGatewayActivityBehavior.execute` applies to a gateway of that kind, and parallel otherwise, with the `default` as the block's `else`.
The one shape a choice routes the same way, exactly one weighed route beside the `default`, keeps the `if`/`else` the choice prints, which reads better and lowers to the same routing.
The fork printer is keyed on a split's id and kind rather than on a gateway, so a step's block takes the merge's `join` settings and no head settings of its own.

A fork with no merge gateway of its kind still prints as a `parallel` block when its routes share no step and each ends or jumps to a step already printed, or when its routes meet at a step that only they enter, the fork's immediate post-dominator (`routesEndApart`, `unsyncedMeet`).
Each branch then ends in a `goto` to that step, which prints after the block, and the compiler leaves out the join no route reaches, so the step runs once per route, as in the model.

A fork or race the catalog cannot fold prints one marker line stating the split and its kind, `split 'G' printed as jumps, was inclusive`, and then an `if` chain of jumps with each route's condition on its own jump and the split's fallback as the `else`, each jump taking a branch of that chain since a jump ends its block and a second one beside it could never run.
The report says the rebuilt process runs at most one branch, and only the marker keeps the split's kind, whether it opened one branch, every branch whose condition held, or the first to resolve.
An exclusive split with no clean join prints its jumps with no marker: an `if` chain of jumps is a choice, and an exclusive split takes the first route whose condition holds (`ExclusiveGatewayActivityBehavior.doLeave`), so nothing of it is lost.

A gateway with no route out prints nothing and is reported by kind, the report stating what the model does there: a parallel gateway ends the run as the script's block end does (`ParallelGatewayActivityBehavior.execute` leaves by no route and `PvmExecutionImpl.leaveActivityViaTransitions` ends the execution), an inclusive gateway stops with an error (`InclusiveGatewayActivityBehavior.execute` throws `stuckExecutionException`), an event-based gateway waits forever with nothing to wait for, and an exclusive gateway keeps the model from deploying (`BpmnParse.validateExclusiveGateway`), which the import refuses ahead of the printer, so that last report covers hand-built IR alone.
The loop patterns ignore a back edge whose source is its target, so such a gateway prints as a choice whose route back into itself has no name and takes the dropped-edge marker, while its exit route keeps its condition.
An event sub-process a flow edge leads into is malformed IR and the printer throws, as it does on a duplicate id.
The import refuses the flow ahead of it.

Some edges have no `goto` form at all.
An edge arriving at a gateway that still chooses between branches cannot be named, because a `goto` targets a statement and a gateway has none, so the jump is only expressible through the gateway's successor and only while the routing has a single outcome.
An edge whose target the printer elides cannot be named either, the elided element leaving no statement behind for a jump to spell.
Such an edge is dropped, a marker comment is printed where it would have gone, referring to the element it led into, and `irToDsl` reports the drop on a warnings channel of its own.
The marker comment stays in the printed source, where it is the reader's pointer to the place needing repair.
The branch walk records the `await` or `parallel` branch each statement is printed in, as the path of branch ids from the outermost block down, and every jump records the path it was printed under.
Once the walk is done, a jump whose target sits in a branch the jump's path does not begin with is reported, since the validator refuses a `goto` into a branch from outside it: a branch's steps run only when the whole block is reached.
The jump is written all the same, since the model is where the route comes from.

An activity or an intermediate event with no route out, a link throw excepted, ends its path where it stands, and the print writes `stop` after it instead of an end event the model does not have.
A step where the token ends inside a block prints last in its container, because the compiler refuses a statement after one that never falls through.
When what precedes it would run into it, the body prints again with each step where it stands.
A `goto` that would follow such a statement is left out, since it could never run.
A condition the validator would refuse as non-Boolean, a string or a variable of another type, prints as the raw template, which carries the same text and is not type-checked.
A gateway with one branch toward a wait prints as a plain `await`, with a warning that an instance waiting there shows the event as its current step where the original shows the gateway.

A plain end event whose id carries a synthesized prefix and holds nothing printable is left out only where it is its block's tail, at its block's own depth with no flow statement of the same block printed after it.
The compiler mints such an end in `lowerContainerBody` and `lowerBoundaryHandler`, both at the tail of a block, and never inside a branch or loop body, whose exit it wires to the join or the loop head instead, so only at a tail does reading the source back re-derive the same terminal.
A block whose last statement is a `stop` gets no such end, since the path ended without one.
`isElidedOnPrint` stays the model-level predicate and keeps answering "the printer may drop this end", which `warnRefusedStatements`, `forwardToRealTarget` and the importer's `warnElidedNamedDrop` read.
Whether the printer does drop the end is a fact about print order, known only once every chain of the block is on the page, so that half of the decision sits in the emitter: `emitNode` records the end with the position it would have printed at, and `Emitter.emit` then leaves out an end nothing followed and splices any other back at its position, with one report per printed end, in page order.
The printed source draws exactly one validator error, on the printed `end` line, and renaming the id in the model makes the source clean and round-trips the document structurally unchanged.
The import warning on a plain end carrying documentation describes both outcomes, since the importer cannot know which position the printer will give an end: where the script can do without the end it is left out and its documentation with it, and anywhere else it prints under a name the script refuses.
Either way the fix it states is a rename in the diagram.

### Consequences

- Good, because the algorithm terminates and produces parseable DSL for every IR, total over the supported scope, and the fallback costs the language no new syntax.
- Good, because AND fork and join pairs are recovered as `parallel` blocks without special-casing the decompiler.
- Good, because a step with two plain routes or with a weighed route beside a plain one round-trips to the routing the engine runs, with no report.
- Good, because the conditions of a degraded split survive on its jumps, and the marker line puts the reader at the split rather than leaving the jumps to explain themselves.
- Good, because the fork printer, the `else fail` test and the fallback-condition report each have one home, and a gateway and a step share it.
- Good, because the CFG analysis is a pure, stateless utility with its own test suite, auditable independently of the emitter, and the same dominator queries answer the own merge, the clean join and the enclosing continuation, while `convergence` reads forward reachability and the guard clause only which routes carry a condition.
- Good, because a split whose every route is conditioned inside a loop body prints its staying routes inline, so the Operaton invoice example prints its review call inside the loop and the rebuilt process keeps the loop.
  A cascade of such splits inside one body prints as nested chains, each continuing at the same stop node, and the rule adds no state to the walk.
- Good, because the restructurer reports what it drops instead of leaving the caller to find it, including where the drop changes what a recompiled document runs, such as a degraded split whose kind is written nowhere.
- Good, because a synthesized plain end that is not its block's tail is refused with an error instead of rewiring its chain into whatever the printer appended next: the reader finds a reserved id on the page, a print warning, and a validator error that refers to the element to rename.
- Neutral, because a route running straight into an enclosing construct's stop node prints as an empty branch, which the validator warns about.
  The condition on it survives, where a jump would have lost the branch.
- Neutral, because a step whose routes reconverge at a merge gateway of another kind degrades to jumps under the marker: the block form synchronizes at a merge of its own kind, which the model does not have there.
- Neutral, because a jump into an elided end is still dropped and marked.
  `forwardToRealTarget` reads the model-level answer, and at the top level the jump is printed before the end's position is known.
  For a plain end in the same container the re-derived tail end is the same terminal, so the process runs the same and the marker is the only cost.
- Neutral, because RPST would recover more structured patterns, for example nested switch-like gotos, but is left for later, once the scope justifies the added machinery.
- Bad, because topology-based back-edge disambiguation, `while` against `do...while`, requires checking the `conditionExpression` field, not just graph shape.
- Bad, because a target the stop node post-dominates but the split does not dominate is walked inline by the chain all the same, the way the guard clause walks it, so a target reached from elsewhere leaves its other edges as jumps.
- Bad, because "tail" for a synthesized end is decidable only after the block's passes, so the emitter carries a deferred list and a resolve step that a reader has to find.
- Bad, because the decompiler always produces parseable source but not always source that validates, and not every edge survives.
- Bad, because a modeller's document with a default-named plain end that is not last, or that carries a label, prints a reserved id and is refused until renamed, and the import-side documentation warning can only name the two outcomes rather than the one that will happen.
- Bad, because a step whose routes meet at a merge gateway of another kind prints jumps under a marker where an `if` chain would read better, that chain being a choice the model is not.
- Bad, because a loop gateway without an incoming flow, the shape `do { end } while` would lower to and the validator refuses in source, has no structured print: in an imported document its unreachable loop test and what only it reaches are left out with a warning, pinned as they are in `tests/goto-fallback.round-trip.test.ts`.

### Confirmation

`irToDsl` is verified total by the unit test suite (`packages/transform/test/`): every test input produces source and its warnings, and never throws.
The goto-degradation path is confirmed by `tests/golden/unstructured-goto.bpmn` in `tests/round-trip-constructs.test.ts`.
`packages/transform/test/ir-to-dsl.test.ts` and `tests/step-routes.round-trip.test.ts` pin the `then` routes and the `stop` print, and which shapes keep the gateway print.
The tables in `packages/transform/test/ir-to-dsl.test.ts` pin the printed source, the whole warning list, the re-parse and the real-node reachability for each shape above: a step whose own routes split, the degraded marker with its weighed jumps, the empty-split report per gateway kind, the self-looping gateway, the jump across a branch border, the guard clause, a split inside a loop body whose every route is conditioned, and a synthesized plain end that is not its block's tail.
The same file pins the guard print, the routes left out and the step they keep, a dead end printed last, and the raw template for a non-Boolean condition, and `tests/dead-routes.round-trip.test.ts` takes the left-out routes through the round trip.
`tests/goto-fallback.round-trip.test.ts` runs the composite shapes a fuzz run drew through compile, export, import and print, pinning each print's warning categories and whether it validates, and pins the modeler's shape of a conditioned split in a loop through the XML hop.
The `review-loop` round-trip suite pins the frozen artifact byte for byte, its import without a warning, and the chain inside the `do` body, and every round-trip suite under `tests/` validates the source printed from its golden with zero error diagnostics, which is the proof that no golden's printed form moved.

## More Information

The CFG analysis lives at `packages/transform/src/cfg-analysis.ts`.
In `packages/transform/src/ir-to-dsl.ts`, `emitRoutes` chooses the continuation, `cleanJoin` holds the containment check, `convergence` and `enclosingContinuation` sit beside it, `branchStaysInRegion` decides a guard clause's branch entry, `followLinear` reads a step's routes, `emitFork` prints a fork block, `emitJumps` the degraded chain, `emptySplitWarning` the report for a gateway with no route out, and `emitBranch` with the check at the end of `Emitter.emit` does the branch bookkeeping for a jump across a branch border.
Each print warning category and what it costs is listed in `packages/transform/README.md`.
