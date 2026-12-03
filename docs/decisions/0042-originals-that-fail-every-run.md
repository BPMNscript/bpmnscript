---
status: accepted
date: 2026-12-02
decision-makers: Marlon Kranz
---

# Originals that deploy but hold an element that fails every run

## Context and Problem Statement

Operaton deploys some models whose element can never complete.
A sequence flow condition without a `${` opener evaluates to a string, and `UelExpressionCondition` refuses a string on every evaluation.
A delegate expression that is not one template evaluates to a string as well, and the behaviour that runs it refuses anything but a delegate.
The model deploys, a token reaches the element, and the run fails there each time, whatever the variables hold.

The evaluation of the import and print round trip compares what an original and its rebuild do on the engine.
When the original fails at one element on every run, the comparison has nothing to judge: a rebuild that fails at the same element matches, one that fails differently or runs on differs, and neither says anything about whether the tool carries the model.
Such originals sat among the rows that compared as different and among the rows the import refused as out of scope, and in both places they moved the rates without measuring the tool.

How should the import treat an original that deploys but holds an element that fails every time it runs, so that a harness can count these originals on their own?

## Decision Drivers

- [ADR-0012](0012-honest-bpmn-import.md) refuses what the engine fails the deployment on and what the printed script would refuse, and a model that deploys but fails on every run belongs to neither group.
- A shape qualifies only when the engine source shows the failure on every run of the element, never on some data, classpath, script engine or API call.
- A harness has to classify on something that does not change when a message is reworded.
- Refusals fire in document order, and a model refused first for an unsupported construct keeps that reason.
- The refusal has to say what is true of the model and nothing beyond it, since the rest of the model may run.

## Considered Options

- Keep the original, carry it with a warning, and let the comparison report it as different, which loses no input, but leaves a row whose outcome says nothing about the tool and keeps it in the rate.
- Refuse it as an unsupported construct like any other, which needs no new class, but then it counts as out of scope beside constructs the tool cannot spell, and a reader cannot tell a gap in the tool from a defect in the original.
- A pre-pass over the whole document that finds every such element before any other refusal, so that every such original counts here, which would rank this refusal above the others, but it repeats each detection in a second place and changes which reason a model with several problems reports.
- A refusal class of its own under `UnsupportedConstructError`, with a stable key per shape, which the harness groups on, and which leaves the CLI refusing as it does for any other unsupported construct.

## Decision Outcome

Chosen option: a refusal class of its own.

`ElementFailsEveryRunError` extends `UnsupportedConstructError`, so the CLI and the extension refuse it as they refuse every other construct and a consumer that classifies the whole family keeps one `instanceof` check.
It carries the id of the element and a `shape` key drawn from `ALWAYS_FAILING_SHAPES`, an exported list of eighteen keys.
A harness tests for the class before the base class and groups on `shape`, so the category never depends on message text.
A key keeps its meaning, and a new shape needs a refusal site that raises it.

The message reads "the model deploys, but `<element>` fails every time it runs" and adds one note that states the cause.
It says nothing about the rest of the model, which may run.

The shapes are the ones where the engine source shows the failure on every run of the element: a flow condition, a conditional event's condition or a repetition's completion condition with no opener, with text around a template or empty, a delegate expression that is not one template, a task listener with a blank `class`, a class name holding an expression on a task, a thrown message or such a task listener, a task property with no `dst` or with `link` and no `src`, a user task date neither engine parser reads, a task priority that is not a number, a loop cardinality with text around a template, and a transaction without a start event.
Only a condition the engine evaluates on every run counts: a flow out of a parallel or event-based gateway, a default flow and a flow behind an unconditioned route of an exclusive gateway are never read.
A conditional event's condition counts on an intermediate catch outside an event-based gateway, on a boundary event and on an event sub-process start, which the engine evaluates when it enters them, and not on the start of the process or on a branch of an event-based gateway, whose conditional branches are evaluated in an order the document does not fix.
A completion condition counts on a repetition whose count is a constant whole number of two or more when sequential and of one or more when parallel, since a sequential repetition of one instance never reads it and a count from an expression or a collection may give no instance.
A task listener counts on `create` and `complete`, and on `assignment` when the task has a fixed assignee and no `create` listener, and not on `update`, `delete` or `timeout`, which fire only on an API call, a cancel or a timer.
A task priority with a template counts when the text around the templates has a character no whole number holds, and `1${n}` may read as one.
A shape whose failure depends on data, the classpath, an installed script engine or a form API call is left to the refusals [ADR-0012](0012-honest-bpmn-import.md) describes, each under its own class.

Refusals keep firing in document order.
A model refused first for an unsupported construct stays refused for it, so the class counts the originals whose first problem is an element that fails every time.

### Consequences

- Good, because a harness counts these originals as a category of their own and can leave them out of a pass rate that is meant to measure the tool.
- Good, because the scattered refusals that said "fails every time" collapse onto one class and one key list, and the sentence is the same for every shape.
- Good, because a reader can tell a defect in the original from a gap in the tool.
- Bad, because the import refuses a model the engine deploys, so it is imported only after the element is repaired in the source.
- Bad, because a model with an unsupported construct earlier in the document and an element that fails every time reports the first, so the count is a lower bound.
- Bad, because the engine's behaviour is read from its source, and each key needs its evidence rechecked when the engine version changes.

### Confirmation

`packages/transform/test/xml-to-ir.test.ts` pins the refusal per shape with its class, key and message.
`tests/e2e/always-fails.test.ts` deploys one original per shape on a real Operaton engine and shows that it deploys and that a started instance fails at the element.

## More Information

The decision extends the refusals of [ADR-0012](0012-honest-bpmn-import.md).
The classes and the key list are in `packages/transform/src/errors.ts`, and each shape's check sits beside the element it concerns in `packages/transform/src/xml-to-ir.ts`.
