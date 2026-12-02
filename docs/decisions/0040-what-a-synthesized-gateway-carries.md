---
status: accepted
date: 2026-12-02
decision-makers: Marlon Kranz
---

# What a synthesized gateway carries

## Context and Problem Statement

`if`, `while`, `do ... while`, `parallel` and a multi-branch `await` synthesize every gateway from block structure (ADR-0011), under positional ids (ADR-0010), and the printer elides every gateway it matches back to a statement (ADR-0014).
A gateway's job settings ride the statement head, the join's under a `join` prefix (ADR-0021).
A modeler puts two more things on a gateway.
Its `name` is the label the diagram shows and the `activityName` history reports for the gateway's activity instances.
Its execution listeners run: `BpmnParse.parseExecutionListenersOnScope` reads `start` and `end` listeners on every activity, gateways included, and refuses any other event there.
Most named gateways in the evaluation corpus are a split or a join that a statement prints, so a rebuild keeps their label only if the statement has a slot for it, and a rebuild without a gateway's listeners runs differently from its original.

A label slot raises two concerns (ADR-0031).
A labeled gateway could turn into an authored gateway.
And since one statement lowers to two gateways, a single slot carries half of what a document may hold.

Where does a script put a gateway's label and listeners without authoring the gateway?

## Decision Drivers

- The gateway stays synthesized: it keeps its positional id, and the printer elides it.
- One statement lowers to a split and a join, and each has its own label and listeners.
- A label changes the diagram and history alone, while a listener runs, so losing a listener changes what the process does.
- The rebuild deploys where the original deploys, so the surface accepts exactly the events Operaton accepts on a gateway.
- A new reserved word costs authors a name.

## Considered Options

- `label` and `joinLabel` in the head parens beside the job settings, and listener lines in the statement's braces or in a member block between head and body.
- A label inside the condition's own parens.
- A `gateway` keyword that writes the gateway as an element of its own.
- A second parens for the join.
- Listeners as keyed items in the head parens.

## Decision Outcome

Chosen option: `label` and `joinLabel` in the head parens with listener lines in the braces or a member block, because both reuse the split and `join` spelling of the job settings and leave every gateway synthesized.

```bpmnscript
process order-check {
  var amount: number

  if (amount > 100) (label: "Large amount?", asyncBefore: true, joinLabel: "Checked") {
    on start(class: "com.acme.Audit")
    on joinEnd(expression: "${audit.done()}")
  } {
    user Approve
  } else {
    user AutoApprove
  }

  parallel (label: "Pack and bill", joinLabel: "Ready") {
    on start(class: "com.acme.Fork")
    {
      user Pack
    }
    {
      user Bill
    }
  }
}
```

The head parens take `label` for the gateway the statement opens with: the split of `if` and `parallel`, the loop gateway of `while` and `do ... while`, and the event-based gateway of `await { }`.
`joinLabel` labels the join of `if`, `parallel` and `await { }`.
A label's value follows the rule a step's `label` follows.
A loop has one gateway, so `joinLabel` there draws the error a `join` job key draws, and on a statement whose branches all end their own path it draws the warning that the join is never reached.
A `label` inside the condition's own parens is refused with help that points to the parens after the condition.

A gateway's listeners are `on start` and `on end` lines for the split and `on joinStart` and `on joinEnd` for the join, spelled with the prefix `joinSettingKey` gives the join's settings.
`parallel` and `await { }` hold them inside their braces before the first branch.
`if`, `while` and `do` hold them in a member block between the head and the body, the shape a `subprocess` uses, and the parser tells the member block from the body by the brace that follows it.
After the last listener of a `parallel`, a brace is read as that listener's own block whenever it can be one, so the printer writes `on start(class: "x") {}` before an empty bare first branch.
The member block holds listeners alone, and a form, a parameter, an error mapping or a variable mapping there is an error.
The validator accepts the two events Operaton accepts on a gateway, refuses a `join` event on a loop as it refuses a `join` key, and gives each listener every check a step's listener gets.
The compiler sets the gateway's `name` and lowers its listeners with the event spelled `start` or `end`, and a pruned join takes its label and listeners with it.
The importer reads a gateway's listeners as it reads an activity's and refuses one with any other event, such as `take`, since Operaton refuses to deploy it.

The printer writes a label and listeners on the statement it prints for the gateway, with the parens ordered label, job settings, `joinLabel`, join job settings.
A label never changes which structure the printer chooses.
A listener counts as a job setting does when the printer asks whether a gateway can be elided, since a listener runs.

The gateway keeps its synthesized id and its elision.
A label and a listener sit in the slots a job setting uses, so a statement creates the same gateways at the same coordinates with or without them, and the printer matches them back the same way.
A gateway turns into an authored one through a keyword or an id, and this slot adds neither.
The `join` prefix answers the second concern, since the split and the join each get their own label.

A gateway without a statement carries neither.
A pass-through gateway, an implicit merge or split of uncontrolled flow, and an inner fork merged into the outer one have no statement in the printed script.
The printer reports a label on such a gateway with the `label` warning and its listeners with the `droppedSetting` warning, which says the process runs without them.

### Consequences

- Good, because a gateway's label reaches the diagram and the history after a decompile and rebuild, and its listeners run.
- Good, because idempotence, the id scheme and elision need no new rule.
- Good, because the printer places a label and a listener where it places a job setting, with one bookkeeping for all three.
- Bad, because the head parens of an `if` can hold twelve keys, and a reader tells the split's from the join's by the prefix alone.
- Bad, because the listeners of an `if`, a `while` or a `do` sit in a block before the body, which a reader tells from the body by the brace that follows.
- Bad, because a gateway without a statement loses its label and listeners on print, with a warning.
- Bad, because a gateway's documentation has no slot and drops on print with a warning.

### Confirmation

`packages/language/test/parsing.test.ts` pins each statement holding its listeners beside its branches or body, and the validator table in `packages/language/test/validating.test.ts` the labels and the four events on the five statements, the loop and pruned-join diagnostics, `take`, and a parameter in a member block.
`packages/language/test/completion.test.ts` pins the offered label keys and listener events.
`packages/transform/test/ast-to-ir.test.ts` pins each statement's gateway names and listeners in the IR, `packages/transform/test/ir-to-xml.test.ts` the exported gateway XML, and `packages/transform/test/xml-to-ir.test.ts` the imported gateway listeners.
`packages/transform/test/ir-to-dsl.test.ts` pins the printed form for each statement, re-parsed and validated, and the warnings for a gateway without a statement.
`tests/gateway-labels-and-listeners.round-trip.test.ts` takes modeler-style XML through the round trip, and `tests/e2e/time-to-live-and-gateways.test.ts` compares gateway names in the history and the variables gateway listeners set for an original and its rebuild on Operaton.

## Pros and Cons of the Options

### `label` and `joinLabel` in the head parens, listener lines in the braces or a member block

- Good, because the label sits where the job settings sit and takes the same `join` prefix.
- Good, because a listener line reads as on a step and takes the same bindings, fields and script.
- Bad, because `if`, `while` and `do` gain a second block before the body.

### A label inside the condition's own parens

- Bad, because those parens document the condition (`conditionDocumentation`, ADR-0012), and `parallel` and `await { }` have no condition.

### A `gateway` keyword

- Good, because it would express every gateway shape, a pass-through included.
- Bad, because an authored gateway gains an id, stops eliding, and breaks the restructurer's round trip, and the keyword costs a reserved word.

### A second parens for the join

- Good, because the join's keys would need no prefix.
- Bad, because two adjacent parens on a head are a shape the grammar has nowhere else, and the second stays empty on a loop.

### Listeners as keyed items in the head parens

- Bad, because a listener carries a binding, fields and a script, which a parens item cannot hold.

## More Information

`GATEWAY_HEAD_KEYS`, `GATEWAY_JOIN_KEYS`, `GATEWAY_LISTENER_EVENTS` and `GATEWAY_JOIN_LISTENER_EVENTS` live in `packages/language/src/vocabulary.ts`, and the grammar slots on `IfStatement`, `WhileStatement`, `DoWhileStatement`, `ParallelStatement` and `AwaitStatement` in `packages/language/src/bpmn-script.langium`.
The checks are `checkGatewaySettings` and `checkGatewayMembers` in `packages/language/src/bpmn-script-validator.ts`, the lowering `readGatewayAttributes` in `packages/transform/src/ast-to-ir.ts`, and the printer's placement `takeHeadSettings` and `takeJoinSettings` in `packages/transform/src/ir-to-dsl.ts`.
