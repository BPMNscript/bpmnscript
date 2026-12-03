---
status: accepted
date: 2026-12-03
decision-makers: Marlon Kranz
---

# Printing the original flows of a step: paths that stop and routes on a step

## Context and Problem Statement

The printer rebuilds a model from block structure, so a path that ends at a step with no outgoing flow got an end event the model does not have, and a step that leaves through conditioned flows got a gateway behind it.
Both additions change what the engine does or what a comparison sees, and neither is needed.

`BpmnActivityBehavior.performOutgoingBehavior`, which every activity and catch event leaves through, calls `execution.end(true)` when no outgoing flow exists, and `NoneEndEventActivityBehavior` makes the same call.
A path that ends at a step with no outgoing flow therefore ends and completes its scope when it was the last, exactly as one that ends at a none end event, and only the history lacks the end event.
`ExclusiveGatewayActivityBehavior` throws when no flow leaves it.
`ParallelGatewayActivityBehavior` waits for as many tokens as it has incoming flows, so a join behind a branch that never arrives waits for ever.

The same method takes every flow that is unconditioned or whose condition holds, several at once, and takes the default flow only when none was taken.
With conditioned flows, none holding and no default, it throws `missingConditionalFlowException` and the run stops.
A service task bound to a class that implements `ActivityBehavior` decides itself how it leaves, so a gateway the rebuild inserts behind the step can change which flows run, and only the original's flows written on the step itself are equal for every class.

How does the script say that a path ends where it stands, and how does it say that a step leaves through conditions, without writing an element the model lacks?

## Decision Drivers

- A rebuild should draw the flows of the original, so a comparison has no inserted gateway or end event to explain.
- The language reads top to bottom with no sequence flow written, so a path that ends has to be a statement.
- The engine's rule for an activity is the rule of a `parallel` fork with conditions: every flow whose condition holds, the default only when none does.
- A word the language reserves is a name an author loses, so the new forms should reserve as little as possible.
- A step that repeats looks for its default behind the whole repetition, where the engine fails every run, so no spelling may suggest one there.

## Considered Options

- `stop`, a statement keyword with no name, no settings and no member block, which reads as an action beside `start`, `end` and `goto` and differs plainly from `end`, which writes an element, at the price of one reserved word.
- `done`, which reads as a state rather than an action and is likelier to clash with a boolean variable of that name.
- A tolerance in the comparison for a trailing join, which would treat a rebuild's join as the original's missing one and leave the print as it was, but keeps the invented elements in every printed script.
- `then { }` after the step, holding branches shaped like those of `parallel` (a condition, a bare block, a last `else`), which reuses the branch rule and the reading of the OR fork, minus the gateway and the join.
- `when (c) { }` clauses chained after the step with `otherwise { }` last, which is lighter for one condition and a default but is a new branch shape and a new word.
- A tolerance that compares a delegate host with its gateway as equal, which hides the case an `ActivityBehavior` class decides for itself.
- An `if` chain behind the step, which reads as a choice of one branch where the engine takes every true one.

## Decision Outcome

Chosen options: `stop`, and `then { }` routes on a step.

`stop` ends the path at the statement before it and writes no element.

```bpmnscript
process notify-and-review {
  start Received
  parallel {
    {
      service Notify(class: "com.example.Notify")
      stop
    }
    {
      user Review
    }
  }
  user Archive
  end Done
}
```

The step before `stop` has no outgoing flow.
A `parallel` branch that stops draws no flow to the join, and a join, or an `if` merge, that a stop leaves with fewer than two branches is not drawn, unless the author configured it with a label, job settings or listeners, which keep a one-in join in the model.
The compiler mints no implicit end for a block whose last statement is `stop`.
A wait state before it, a user task, a receive task or an `await`, is allowed: the path ends once the wait completes.
`stop` is a hard keyword, so a variable named `stop` is written as `"${stop}"`.

The validator refuses `stop` where no step precedes it to end and where it would leave a gateway stuck.
It needs a step, an `await`, an `emit` or a `start` directly before it in its block, so it is an error as the first statement of a branch, where the gateway's flow would have no target.
It is an error after a compound statement, since a join with no outgoing flow fails when it is stuck, and right after a step with routes, whose empty routes have no step of their own to end, and at the tail of a `do` body, since the loop could never repeat.
A statement after `stop` in its block can never run, which is an error as it is after `end`, `throw` and `goto`.

Routes on a step are conditions written on the step's own outgoing flows, compiled with no gateway.

```bpmnscript
process check-and-book {
  var amount: number
  var vip: boolean
  start Received
  service Check(class: "com.example.Check") then {
    if (amount > 1000) {
      user Approve
    }
    if (vip) {
      service NotifyManager(class: "com.example.Notify")
    }
    else {
      service Book(class: "com.example.Book")
    }
  }
  service Archive(class: "com.example.Archive")
  end Done
}
```

Every branch with no condition and every branch whose condition holds is taken, `else` is taken only when none was, and with no `else` and no condition holding the engine stops the run, as it does for the original.
Each branch is one flow from the step, `else` is the step's default, and a branch that does not end its path runs on into the statement after the step with direct flows and no join.
`then` is a keyword of the grammar.
The block follows any activity: `user`, `service`, `script`, `step`, `send`, `receive`, `decide`, `call`, `subprocess` and `attempt`.
At least one branch has a condition, and the validator refuses a block where none does, since every route would be taken.
An `else` is allowed once and last, is refused beside a branch with no condition, which always runs and leaves the `else` nothing to take, and is refused on a repeated step.
The routes of a `subprocess` leave the sub-process, so they belong to the flow around it, and the names inside them are scoped there.
A member-block `on take` on a routed step goes on every route flow, ahead of the take lines that open each branch.
In a `parallel` statement with no condition, routes that end a branch are refused when they send more than one flow into the join, since a parallel join waits for an arrival on each incoming flow and a route not taken never arrives.
A conditioned `parallel` has an inclusive join that copes with several, so it accepts them.

The printer writes `stop` after every activity and intermediate event of the original that has no outgoing flow, a link throw excepted, so trailing branches need no join and two or more dead ends need no fall-through, and the paths that compared through the `implicit-end` tolerance with a minted end compare as the same model.
It writes routes on every activity with a conditioned outgoing flow, whether the conditions are disjoint or not.
That replaces the `if` chain that printed a step with disjoint conditions and the gateway the print inserted behind a step.
Three shapes keep the gateway print, since `then` has no way to say them: routes that meet again at a parallel or inclusive gateway, a repeated step with a default, and a flow that an enclosing loop prints.
A conditioned flow leaving an event, and several unconditioned flows leaving a step, keep their print as well.

### Consequences

- Good, because the rebuild's flows are the original's, so a step whose class decides its own route runs as the original does.
- Good, because a path that ends where the original ends needs no end event, join or fall-through the model lacks, and the history of the rebuild matches the original's.
- Good, because both forms reuse the shapes a reader knows: a statement keyword like `end`, and the branches of `parallel`.
- Bad, because `stop` becomes a reserved word, and a variable of that name is written as a raw expression.
- Bad, because a step with routes that rejoin at a parallel or inclusive gateway has no spelling for the join and prints with the inserted gateway.
- Bad, because `then` branches read like an `if` chain and run like a `parallel` block, so a reader has to know that every true branch runs.

### Confirmation

The `'stop'` tables in `packages/language/test/validating.test.ts` pin where `stop` is accepted and each refusal with its message, and the routes tables pin the condition, `else` and repetition rules.
`packages/transform/test/stop-and-routes.test.ts` pins the flows the compiler draws for a stopped path and for routes, and the exported XML.
`tests/step-routes.round-trip.test.ts` and `tests/stopped-paths.round-trip.test.ts` import a hand-written model, print it, re-parse and validate the printed source, and compare it with the original.
`tests/e2e/disjoint-routes.test.ts` and `tests/e2e/guard-routes.test.ts` run an original and its rebuild on a real Operaton engine and compare the routes taken.

## More Information

The word is `STEP_ROUTES_WORD` in `packages/language/src/vocabulary.ts`, the grammar rules are `StopStatement` and `StepRoutes` in `packages/language/src/bpmn-script.langium`, the print is `planRoutes` and `emitStepRoutes` in `packages/transform/src/ir-to-dsl.ts`, and the compile is in `packages/transform/src/ast-to-ir.ts`.
The sections on [stopping a path](../../packages/language/README.md#ending-every-path) and [routes on a step](../../packages/language/README.md#routes-on-a-step) in the language reference show the syntax.

Related decisions: ADR-0014 (the restructuring this record changes for steps).
ADR-0031 (the inclusive fork whose rule a step's routes follow).
ADR-0010 (the ids of the gateways a step's routes leave out).
