---
status: accepted
date: 2026-12-02
decision-makers: Marlon Kranz
---

# Connector bindings on service, send and decide steps

## Context and Problem Statement

Operaton's Connect plug-in lets a `bpmn:serviceTask`, `bpmn:sendTask` or `bpmn:businessRuleTask` call a connector through an `<operaton:connector>` extension element.
The element holds a `connectorId` and an optional `operaton:inputOutput` block.
Input parameters become the connector's request, and output parameters are evaluated against the connector's response and set process variables.
`ConnectProcessEnginePlugin` adds a pre-parse listener that reads the element after `BpmnParse.parseServiceTaskLike` has built its behaviour, and it replaces that behaviour with `ServiceTaskConnectorActivityBehavior`.
A step with a connector and no other binding therefore deploys only while the plug-in is registered.
Without the plug-in, `validateServiceTaskLike` refuses the step and tells the author to register it.
Operaton Run registers the plug-in, and a Spring Boot application registers it once `operaton-engine-plugin-connect` is on the classpath.
A connector implementation such as the HTTP client is needed only to run the step, because the connector is looked up by id on first execution.
The same listener reads a connector on the message definition of a thrown message, and it ignores a connector on every other element.

The evaluation corpus is a set of public BPMN models collected from GitHub and run through the round trip on Operaton 2.1.0.
The corpus holds 754 connectors in 375 rows that Operaton deploys as written, 696 of them on service tasks and 46 on send tasks.
The importer refused all of them, and the language had no spelling for one.
Which key does a step write, where do the request and response values go, what happens to a binding written beside a connector, and which documents does the import still refuse?

## Decision Drivers

- A step carries exactly one binding key in its parens, and a binding the IR keeps beside another breaks that invariant (ADR-0017).
- The keyword surface stays small (ADR-0006).
- Scalar settings go in the parens and structured members in the braces (ADR-0011).
- The importer refuses what the engine refuses to deploy and warns on every drop of a setting the engine reads (ADR-0012).
- The editor reports a deployment refusal before the engine raises it (ADR-0013).
- A step's braces hold no second level of nesting (ADR-0018).
- The Connect plug-in is the binding the engine runs, and the attribute binding beside it never runs.
- Which connectors exist depends on the engine's classpath, so the editor cannot know a valid id.

## Considered Options

- A nested `connector { input ... output ... }` block, which needs a grammar rule and the nesting ADR-0018 refused for fields.
- The existing `input` and `output` words under a connector binding, which cannot tell the connector's parameters from the step's own mapping, and 44 corpus connectors sit beside such a mapping.
- Keep refusing connectors, which rejects 375 corpus rows the engine deploys.
- A `connector` statement keyword, which reserves a word for a distinction that is still a `bpmn:serviceTask`.
- Leave a thrown message without a connector, which adds no export path but refuses the corpus rows whose thrown message carries one, though the plug-in reads it there.
- Keep an implementation binding beside the connector in the IR, which breaks the one-binding invariant.
- Refuse an implementation binding beside a connector, which rejects 21 corpus connectors the engine deploys.
- Check connector ids against a table of known connectors, which is wrong on any engine with community connectors, such as `mail-send` with 78 corpus uses.

## Decision Outcome

Chosen option: a sixth binding key `connector: "<id>"` with `request` and `response` member lines, because it adds no grammar rule and no reserved word and keeps the step's own `input` and `output` lines apart from the connector's.

A step's settings carry exactly one of six binding keys: `class`, `expression`, `delegate`, `topic`, `type` and `connector`.
The key sits last in `SERVICE_TASK_BINDING_KEYS` in `packages/language/src/vocabulary.ts`, and the validator's zero-binding and more-than-one-binding messages list all six.
`LISTENER_BINDING_KEYS` leaves it out, and `THROW_BINDING_KEYS` leaves out `type` alone.
`ConnectorParseListener` reads a connector from the `messageEventDefinition` of an end event and of an intermediate throw event, so a `throw message` and an `emit message` take `connector: "<id>"` and the request and response lines the way a step does.
The exporter writes the `operaton:connector` element into the extension elements of the message definition, where the plug-in reads it, and the importer reads it back from there.
The same rules apply as on a step: one binding, an id that is neither empty nor blank, a `request` name that is a key and a `response` name that sets a variable.

`request <name> = <value>` and `response <name> = <value>` are member lines of the step, written in the same value forms as `input` and `output`.
Both words are ordinary identifiers parsed from the `IoParameter` direction slot, so no keyword is reserved.
They are legal on a `service`, `send` or `decide` step bound with `connector`, and a validator error reports one on any other step or on a step with another binding.
A request name is a key of the connector's request, printed in backticks when it is not a plain name, and it declares no variable.
A response name sets a process variable like an `output` name, so it must be a plain variable name, and it joins the variables a print declares.
A response value is evaluated in a scope that holds the connector's response values beside every process variable.
Those names vary by connector, and the validator reports no undeclared variable in the value.
A response on a repeated step is legal, because the multi-instance refusal belongs to the step's own `output`.

The IR variant is `{ kind: 'connector'; connectorId: string; inputParameters?: IoParameter[]; outputParameters?: IoParameter[] }` on `ServiceTaskBinding`, with both lists absent when empty.
An empty `inputOutput` element is not represented, since the plug-in treats it like an absent one.
The exporter writes `operaton:connector` with its `connectorId` child and a nested `inputOutput`, after any injected fields and before the step's own `inputOutput`, and writes no implementation attribute on the task.
The printer writes the request lines, then the response lines, after the error mappings and before the step's own parameters.

The connector id is trimmed on import, as the plug-in trims it.
An empty or blank id is an import refusal, and a validator error, because the plug-in refuses to deploy it.
An id holding `${` draws a warning in the editor, because the plug-in looks the id up by its literal text and a reader used to expressions in a `topic` expects an evaluation.
The validator and importer accept any other id and leave unknown ids to the engine.

An implementation attribute beside a connector is dropped on import with one warning per attribute, in the shape every shadowed binding gets: `setting 'class' on '<id>' was not imported`, with the note that it has no effect alongside `operaton:connector`.
The plug-in replaces the behaviour the attribute built on every engine that reads the connector at all, so the warning carries no flag for a setting the engine reads.
A decision reference is the one exception, because `parseDmnBusinessRuleTask` makes the step its own scope and the plug-in keeps that scope.
Its warning carries the flag unless the step's own mapping makes the step a scope as well, which holds on a step that is not repeated.
Settings of an external task beside a connector, such as `operaton:taskPriority`, are dropped with a note that the connector runs in place of the external task that reads them.
The refusals `parseServiceTaskLike` raises before the listener runs still apply to the shadowed binding: a result variable beside a class or delegate, an invalid `type`, and the field refusals of a mail or shell task.
The run-time refusals of an unrunnable code binding are skipped, since the shadowed binding never runs.
A connector on a host the plug-in never reads, a user task or an end event element, stays an unread extension element and a drop without a flag.
Two connectors on one step are refused where the plug-in reads one, on a service, send or business rule task.

The end-to-end engine in `examples/spring-boot` declares `operaton-engine-plugin-connect` and `operaton-connect-connectors-all` 2.1.0.
The starter registers the plug-in when its class is present.
The `connectors-all` artifact shades its own HTTP client and avoids a version coupling to the HTTP client of the Spring Boot BOM.
The fuzz generator keeps its binding list without `connector`, which keeps the generated stage comparable with earlier measurements.

### Consequences

- Good, because the 375 corpus rows that deploy as written become importable, a connector on a thrown message included, and a connector step round-trips through the DSL with its request and response values, a script loaded from a file among them (ADR-0037).
- Good, because no word is reserved and no grammar rule is added: `request` and `response` stay free as names, and the one-binding invariant of ADR-0017 holds.
- Good, because the connector's parameters and the step's own mapping have separate words, so both survive on the 44 corpus connectors that carry both.
- Bad, because a document with a connector-only step deploys only on an engine with the plug-in registered, and the source gives no hint of it.
- Bad, because an implementation binding dropped beside a connector is lost, and an engine without the plug-in would have run it, which makes the document written back differ there.
- Bad, because ids are unchecked: a mistyped id deploys and fails on first execution with "No connector found for connector id".
- Bad, because response values are unchecked: a misspelled `statusCode` evaluates to nothing without a warning.
- Good, because a connector on a thrown message imports and prints instead of refusing a document the plug-in runs.

### Confirmation

The `connector` golden pair under `tests/golden` compiles to the shape `ConnectorParseListener` reads and imports back with its request and response lines.
`tests/connector.round-trip.test.ts` pins that pair in both directions and round-trips hand-written connector documents, including the camunda prefix and bindings written beside the connector.
`tests/engine-faithful.round-trip.test.ts` round-trips connector steps with a script, a map, a template id and a binding written beside the connector.
The binding tables in `packages/language/test/validating.test.ts` pin the host, binding and id diagnostics, and the import tables in `packages/transform/test/xml-to-ir.test.ts` pin the refusals and the shadowed-binding warnings.
The table in `packages/language/test/validating.test.ts` for a thrown message bound with a connector pins its lines, `packages/transform/test/ir-to-xml.test.ts` pins the connector written into the message definition, and `packages/transform/test/xml-to-ir.test.ts` pins the refusal of an empty id there.
`tests/e2e/connectors.test.ts` runs a real HTTP connector against the engine's own REST API, once as written and once after the round trip, and checks that a class written beside the connector never loads.

## Pros and Cons of the Options

### A nested connector block

- Good, because it mirrors the XML, where the connector owns its own `inputOutput`.
- Bad, because it needs a grammar rule and a nesting level inside a step's braces that ADR-0018 refused for fields.

### Reuse `input` and `output` under a connector binding

- Good, because it adds no word.
- Bad, because a connector step that also maps its own variables needs a second spelling for one of the two mappings.

### Keep refusing connectors

- Good, because it needs no change.
- Bad, because it refuses 375 corpus rows the engine deploys, against ADR-0012.

### Leave a thrown message without a connector

- Good, because it adds no export path on the message definition.
- Bad, because it refuses every document whose thrown message carries a connector, which the plug-in runs.

### Keep or refuse an implementation binding beside the connector

- Good, because a kept binding preserves what the document spells.
- Bad, because a kept binding breaks the one-binding invariant, and a refusal rejects 21 corpus connectors the engine deploys.

## More Information

The binding key and the member words are declared in `packages/language/src/vocabulary.ts`, the diagnostics in `packages/language/src/bpmn-script-validator.ts`, the IR variant in `packages/transform/src/ir/types.ts`, and the import in `readServiceTaskBinding` in `packages/transform/src/xml-to-ir.ts`.
The connector section of the [language reference](../../packages/language/README.md#connector-tasks) shows the syntax.

Related decisions: ADR-0017 (the binding keys this record extends to six).
ADR-0007 (the tagged union that gains the connector variant).
ADR-0008 (the moddle fork that keeps the `operaton:connector` type).
ADR-0012 and ADR-0013 (the import contract and the editor-first reporting the connector rules follow).
ADR-0018 (the nesting rule behind the choice of member lines).
