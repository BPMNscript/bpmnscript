---
status: accepted
date: 2026-07-04
decision-makers: Marlon Kranz
---

# Honest BPMN import: refusals, warnings, and the parse tiers

## Context and Problem Statement

An importer that promises no silent semantic loss has to say what happens to every piece of content the IR cannot carry: event definitions on start and end events, loop characteristics on tasks, whole collaborations, Operaton and camunda extension content, and lanes among them.
Some of those drops change what the imported process executes.
Others do not.
What should happen when `xmlToIr` meets content the IR cannot carry, and should every such case be treated the same way?

A surface that answers from its own reading of the IR disagrees with `BpmnParse` in both directions, refusing files the engine deploys while carrying files it refuses, and it says nothing about what the engine does with what it drops.
Camunda Modeler's default export is the case that costs most: it writes a `bpmn:collaboration` with one participant for any diagram with a pool or a lane, an `isExecutable="false"` process for every empty pool, and `xmlns:camunda` on every file, and the Operaton invoice example and four MIWG reference files carry the same one-participant collaboration.
Document shapes the engine rejects before `BpmnParse` sees an element pass through instead, since moddle-xml and saxen read them where a validating parse does not.
`bpmn:documentation` has no place at all, which keeps the letter of the contract while working against everything the contract exists for.

## Decision Drivers

- The no-silent-semantic-loss claim must hold for content whose absence changes execution semantics: a dropped timer or a dropped loop is not a cosmetic loss.
- Not every unrepresentable construct is equally severe, and refusing content that causes no semantic loss, an extension attribute or a lane, would make the importer unusable on any file a real modeler exports, the Modeler's default output and the Operaton invoice example included.
- The engine's parser is the one reader whose verdict decides whether a document runs, so it is the one reference for where a tier sits, and a warning that names what the engine does with a dropped setting is the only form under which a reader can tell a cosmetic drop from one that changes a run.
- Whatever channel reports non-fatal drops must be impossible to ignore by accident, since a warning nobody reads is a silent drop.
- Consumers, the CLI and the VS Code extension, need one classification check for "is this an unsupported-construct refusal?" that does not enumerate every subclass by hand.
- One fact about the engine lives in one place, in the message or the comment beside the check.
  A message states the engine behaviour in plain words and without engine method names, and the comment beside the check refers to the method that reads it.

## Considered Options

- Two tiers drawn where `BpmnParse` draws them: refuse what the engine fails the deployment on, warn on what it deploys and this surface cannot spell.
- Refuse everything the IR cannot express, with no warning tier: nothing the engine runs is ever dropped and a start's `formHandlerClass` could not slip through, but it refuses every file a real modeler exports over content that costs the reader a warning rather than a run.
- Drop what the IR cannot carry in silence and document that the importer does so.
- Draw the tiers from the surface's own reading of the IR and correct the wording of the drops alone.
- Refuse every setting the engine reads that this surface cannot spell.
- Carry an element that fails every time it runs with a warning, or refuse it like any other unsupported construct: the first leaves a row whose comparison cannot judge the rebuild, the second counts a defect of the original as a gap in the tool ([ADR-0042](0042-originals-that-fail-every-run.md)).
- Refuse every collaboration and every multi-process document, on the reading that a pool means several linked processes: nothing is dropped, but the refusal blocks most real input on a shape the engine ignores, and its message would call a lone pool "multiple linked processes".
- For a file of one process, write the pool back on export rather than warn that the round trip loses it: the frame would survive, but it needs a `bpmn:collaboration`, a participant shape whose bounds enclose every laid-out element, and a plane over the collaboration, none of which `bpmn-auto-layout` produces, for a frame the engine never reads.
  A file of several processes does draw one pool per process, since a viewer opens the first diagram only and the pools are how one diagram shows every process ([ADR-0036](0036-several-processes-in-one-file.md)).
- Read the camunda namespace through a second moddle package, or by rewriting the prefix in the document text: a second package would key every consumption table twice, and a prefix rewrite could hit a prefix spelled inside attribute text, where the URI cannot appear.
- Carry documentation as a list of `{ text, textFormat }` members per node, or rework the printer to give a setting a multi-line entry: nothing in the corpus writes two children on one element, so neither buys anything the single escaped string does not.
- Carry documentation on every element the transform touches rather than on every element that already carries a name.
- For BPMN's own resource roles, refuse the spelling, or carry both spellings in the IR and the script: the round trip would be byte-stable on the roles, but the language then has two spellings for one assignment and the IR two fields the engine merges into one.

## Decision Outcome

Chosen option: two tiers, drawn where `BpmnParse` draws them, because it is the only option consistent with the no-silent-semantic-loss claim that accepts what the engine deploys, within the scope bounds below (no event without an id that the engine deploys but cannot run, and no construct this surface cannot spell), and says what the engine does with what it drops.

The rule has four clauses.
A shape `BpmnParse` fails the deployment on refuses, and the message says that the engine refuses it, since there is nothing that runs to write back.
A shape the engine deploys and then fails on whenever it is evaluated refuses when the printed script would draw an error, and is carried with a warning when it would draw a warning.
A shape the engine deploys and this surface can spell is carried, with a warning where the spelling changes.
A shape the engine deploys and this surface cannot spell either drops with a warning that says the engine reads it and the document written back runs without it, or is refused with its reason.
`packages/transform/README.md` lists the refused ones, among them a `bpmn:complexGateway`, a compensation handler without a boundary event, two input parameters sharing a name, a script body no fence can enclose, a script language no fence tag can spell, a script path with a scheme the engine cannot load, a code binding the engine loads by its literal name or evaluates to text, a condition that evaluates to text, a script condition with an empty language or an empty script and no path, and a thrown message's result variable beside an `expression` binding, where the engine stores a value the throw has no slot for.

A refusal throws a subclass of `UnsupportedConstructError` before any IR is produced, so there is never a partial IR, and a consumer classifies the whole family with a single `instanceof` check while each subclass still carries construct-specific metadata for a tailored message.
A refusal of an element that fails every time it runs shares one class, `ElementFailsEveryRunError`, with the element id and a `shape` key from an exported list ([ADR-0042](0042-originals-that-fail-every-run.md)).
A shape qualifies when the engine source shows the failure on every run of the element: a condition that evaluates to a string, a delegate expression that is not one template, a task listener with a blank class, a class name holding an expression on a task, a thrown message or a task listener, a task property without a destination, an unreadable due date, a transaction without a start event.
The element has to be one the engine runs the shape on every time: a conditional start of the process, a branch of an event-based gateway, a completion condition on a sequential repetition of one instance, and a task listener on `update`, `delete` or `timeout` refuse under their own classes ([ADR-0042](0042-originals-that-fail-every-run.md)).
A shape whose failure depends on data, the classpath, an installed script engine or a form API call does not qualify, and refuses under its own class as before: an unknown script language, an empty script condition, a form field default, bound or version.
The message reads "the model deploys, but `<element>` fails every time it runs", so a consumer that tests for the class counts these originals apart from the unsupported constructs.

A warning is returned in a `warnings: ImportWarning[]` array alongside the IR, each holding the `elementId`, a `category`, a `message` and, when the drop is of content the engine reads, an `engineReads` flag that is present and true whatever the category.
`xmlToIr` therefore returns `{ processes, warnings }`, which hands every caller the warnings in the same value as the IR, with no collector parameter or second function to remember.
The run-time clause follows the validator's severity for the printed script: an error refuses and a warning carries.
A code binding refuses when its class name holds an expression, since the engine loads the class by the literal name, or when its delegate expression is not exactly one template, since the engine evaluates it to text.
A blank class name on a task or a thrown message counts as absent, since `parseServiceTaskLike` binds a class only when its trimmed text is non-empty, so the next binding wins and a warning without `engineReads` reports the class.
With no other binding, the task or thrown message refuses as one without a binding, since Operaton treats any class attribute as a binding and refuses to deploy the element once the blank one is skipped.
An empty class on a listener refuses, since the engine refuses to deploy it on an execution listener and fails on it whenever a task listener fires.
A form field default the engine cannot convert, a bound on a type its validator refuses and a bound whose config is not an integer refuse because the engine fails whenever the form is rendered or submitted.
A due date outside a period, an ISO date-time or an expression refuses in the same way, since the engine fails when the task is created.
A condition on a sequence flow, a conditional event or a repetition's completion condition refuses when the engine evaluates it to a string: text around a template, or a body with no opener that `${` and `}` cannot wrap as one template.
A body with no opener that can be wrapped is written inside `${...}` as the single template the engine then evaluates, with a `behaviourChanged` warning, since the rebuild evaluates what the source only read as text.
A condition with a `language` runs as a script and imports as one ([ADR-0038](0038-script-conditions.md)).
It refuses on an empty language, which the engine refuses to deploy, and on an empty script without a path, which the engine fails on whenever it evaluates the condition.
A language outside the shape of a fence tag, such as `${day<3}`, refuses in every script slot, since the engine deploys it and fails whenever the script runs.
A path with a scheme the engine cannot load refuses as in every script slot.
An external task's error mapping refuses on text around a template as well.
An error mapping body with no opener is carried as the literal string it is and printed quoted, and the validator warns that it never matches, since the engine compares the mapping's result with true alone.
An error mapping that opens with a template and holds no other template is carried as written, and the printer rebuilds it unchanged.
A `#{` body that prints as DSL is rebuilt with `${`, which the engine reads the same way, and a `rewritten` warning says so.
A script language imports exactly as written in every script slot, an alias such as `py` included, since Operaton may resolve an alias and its full name to different script engines ([ADR-0038](0038-script-conditions.md)).
A form's `businessKey` naming no field of the form warns without `engineReads`, since the engine only compares it with each field id and the rebuild runs the same.
A thrown signal's `async` and `operaton:in` payload and the injected fields of a thrown message's class or delegate are carried, since the script spells them ([ADR-0024](0024-event-trigger-payloads-paren-slot.md), [ADR-0018](0018-forms-and-field-injection.md)).
What the printed script warns on is carried with a `carriedAsWritten` warning: a boolean default outside `true` and `false`, a shell flag field outside `true` and `false`, a default on an enum field with no values, an empty listener `expression`, a script language outside the known tags in any script slot, a condition included, a script body beside a path to load it from, and a `${...}` path in a `juel` script ([ADR-0037](0037-scripts-loaded-from-a-file.md)).
The exception is an event without an id that the engine deploys and cannot run, which is an error, escalation, cancel or conditional boundary event.
The IR names every node, so such an event cannot be carried as written, and an id minted for it would make the handler run where the source fails, so the import refuses it ([ADR-0010](0010-deterministic-synthesized-ids.md)).
The import contract is therefore that a document the engine deploys imports, unless it holds an event without an id that the engine deploys but cannot run, or uses a construct this surface cannot spell.
A shape the engine fails on whenever it is evaluated and the printed script flags as an error is refused too, each with its reason, and nothing the engine runs is dropped without a warning.

No element leaves the transform unreported: whatever it cannot carry is named by the tag the document spells and by its own id, and attributed to the element it sat on, a construct being reported whole so that a dropped `bpmn:ioSpecification` names itself rather than each data input inside it.
What is dropped without a warning is the diagram interchange data ADR-0009 settles, a BPMN attribute the transform neither reads nor reports, such as a process's `processType` or `isClosed`, and an attribute in a foreign namespace written directly on a mapped BPMN element, which is where an editor parks its own bookkeeping.
The same foreign attribute on an extension child the IR reads is reported.
`packages/transform/README.md` names every refusal class and every warning category with the conditions that reach it, and `docs/bpmn-coverage.md` places each BPMN element on one side of the boundary or the other.

Three document-level shapes follow from the same rule rather than from any one element.
`selectProcesses` imports every process marked `isExecutable="true"`, since `parseProcessDefinitions` deploys each of them as a definition of its own, and pushes one warning per other process, since it does not deploy those ([ADR-0036](0036-several-processes-in-one-file.md)).
A collaboration is diagram data to the engine, since `parseCollaboration` records a participant's `processRef` only so that `parseBPMNShape` can attach the pool's bounds and no method in `BpmnParse` reads a `bpmn:messageFlow`, so a pool warns rather than refuses.
When the file holds several processes the rebuild draws one pool per process, named after the process, so a pool without a name, or with the name of its imported process, draws no warning, a pool with another name warns that the rebuilt pool takes the process name, and a pool of a process that was not imported warns that the rebuild has no pool for it.
A file of one process rebuilds without a pool, so its pool warns.
The camunda namespace is read as the operaton one by replacing the URI in the document text before `moddle.fromXML`, with one warning per document: `BpmnParse.OPERATON_BPMN_EXTENSIONS_NS` falls back to the camunda URI only when the operaton lookup finds nothing, and moddle-xml binds a prefix to a package by URI rather than by spelling, so after the swap every `camunda:` element arrives typed `operaton:*` and every `camunda:` attribute reads through the one `operaton:` reader.
That fallback runs per attribute name on one element and per child tag name under one parent (`Element.attributeNS`, `elementNS`, and `elementsNS`), so a file declaring both URIs would merge two spellings the engine keeps apart.
Before the swap, the camunda spellings the engine never reaches are cut from the text, and one `extensionAttribute` warning per element names them.
Children `BpmnParse` fetches by tag alone, such as list items, map entries, and an external task's `errorEventDefinition`, run under both spellings and import under both.

BPMN's own resource roles on a user task import onto the Operaton assignment attributes, with one warning per role naming the rewrite, since `BpmnParse.parseTaskDefinition` reads both into the same assignee and candidate lists that `operaton:assignee`, `operaton:candidateUsers`, and `operaton:candidateGroups` fill.
The exported document carries the Operaton attributes alone, and the engine builds the same identity links from them.

A single plaintext `bpmn:documentation` child imports onto one optional `documentation?: string`, carried wherever an IR node already carries a `name`, with its newline escaped so the printer's `Lines = string[]` model is untouched and Langium's default `convertString` is the exact inverse.
The body is carried verbatim, so a modeler's pretty-printed whitespace inside the element comes back as it was written rather than trimmed.
Tying documentation to the name means the positions that report it instead are already the positions a label is reported at: an element with no slot for a name has no slot for documentation either, so there is one rule rather than two.

A documentation child inside a value the engine reads is carried as well, since BPMN gives every expression the base element's `documentation`.
The values are a condition on a sequence flow or a conditional event, a timer's time, a repetition's count and completion condition, and the `bpmn:inputDataItem` naming the variable each run sees.
`documentation` always documents the element, and a value always takes a key named for the word that introduces it: `conditionDocumentation`, `timerDocumentation`, `countDocumentation` or `eachDocumentation`.
So `if (amount > 1000, conditionDocumentation: "...")` documents the condition and leaves the parentheses after it to the gateway, and `user R for 3 until (done, conditionDocumentation: "...")` documents the completion condition.
A `documentation` inside a condition's own parentheses is refused, since it would document a value under the element's key.
The writer puts a documented expression's text flush against its documentation child, because `BpmnParse` reads a loop count and a completion condition untrimmed and the formatter's indentation would otherwise become part of them.
A documented element variable is written as a named `bpmn:inputDataItem` instead of `operaton:elementVariable`, which `parseMultiInstanceLoopCharacteristics` reads into the same field, and a `bpmn:inputDataItem` without a name has no variable to hold the text, so its documentation is reported.

The contract covers two hops.
`irToDsl` reports in the same shape, returning `{ source, warnings }` for the reason `xmlToIr` returns `{ processes, warnings }`: a channel a caller can skip is a silent drop.
Some of what its warnings name merely drops, such as a gateway's documentation, which no statement form can hold.
Some changes what a recompiled document runs, such as an inclusive split degraded to jumps, whose recompiled form takes one route where the model takes every route whose condition holds.
And some is printed as the model spells it and draws an error when the source is read back, such as an `else` beside a branch that runs whatever the conditions do.
Every one of them is warned rather than refused, because a refusal has no meaning on this hop: the restructurer is total and always produces source.

### Consequences

- Good, because a document the engine deploys imports, provided it holds no event without an id that the engine cannot run, and uses no construct this surface cannot spell, among them the Modeler's default collaboration file, the Operaton invoice example, and the MIWG files, and one the engine refuses is refused with the name of the engine method that refuses it rather than imported into a script that cannot deploy.
- Good, because every caller, the CLI, the VS Code extension, and the round-trip suite, surfaces both the refusal and the warning channel instead of only one or neither, and the shared `UnsupportedConstructError` base keeps classification to one `instanceof` check as new refusal categories are added.
- Good, because every warning on a setting the engine reads says which method reads it and carries `engineReads`, so the reader knows whether the drop changes a run and a caller can pick those warnings out without parsing the message.
- Bad, because the engine's sentences are quoted in the importer and drift with the engine's wording.
- Bad, because a shape the engine deploys and then fails on whenever it is evaluated, such as an empty task listener `class`, is refused although the engine deploys the document, so the document imports only after the setting is repaired in the source.
- Bad, because a shape the printed script only warns on, such as a boolean default the engine reads as false, is carried into a script that draws a warning at the field, which the reader has to repair by hand.
- Bad, because some warned items do bear on what runs, against the boundary this decision draws, among them a dropped `operaton:field` whose evaluated text has no DSL spelling, which leaves the bound class without a value it was injected with, and `isExecutable="false"`, which imports as an executable process.
  Refusing either would reject files that otherwise import cleanly, and carrying `isExecutable` through would mean an IR field, a serializer path, and a DSL surface for a flag this tool has no use for.
- Bad, because the round trip rewrites a document in places: the pool of a one-process file is gone, so a pooled diagram opens as a plain process, a pool of several processes comes back named after its process, and a `bpmn:potentialOwner` comes back as `operaton:candidateGroups`.
- Bad, because an id the schema admits and the engine deploys, such as one with an umlaut, is refused until renamed, since moddle-xml cannot read it.
- Bad, because a handful of undeclared `operaton:` extension elements cannot be tied by `bpmn-moddle` to a specific owning element, so their warnings are attributed to the process id rather than the precise element.

### Confirmation

The refusal and warning tables in `packages/transform/test/xml-to-ir.test.ts` pin every documented row with the whole warning list or the refusal class and detail, including the table of shapes the engine deploys and fails on whenever they are evaluated, the table of conditions that evaluate to text across the four slots, the tables of script conditions per slot, refusal and alias, and the document level, the `camunda:` file and the setting spelled under both prefixes, the resource-role merge, and the quantity warning.
`tests/invoice-receipt.import.test.ts` pins the Modeler-shaped Operaton invoice example end to end and `tests/review-loop.round-trip.test.ts` its approve and review loop, and `tests/e2e/forms-and-external-tasks.test.ts` deploys the re-export of a task assigned in BPMN's own words to a real engine and reads the identity links back.
The frozen `documentation` golden pair and a parameterized sweep per hop name every position that carries documentation and every position that reports it instead, so a position wired to neither branch fails the sweep rather than passing in silence.
`tests/value-documentation.round-trip.test.ts` takes every value position through one table, from script to XML and back and from that XML to a rebuild with no model difference.
`tests/e2e/honest-round-trip.test.ts` deploys an original and its rebuild to a real engine and compares what they do: a `#{` flow condition routes the same way, a `#{externalTask.priority == 0}` error mapping catches the failure at the boundary in both, a literal `expression="true"` never matches and raises a failedExternalTask incident in both, and a dangling `errorRef` is caught by the boundary in both.

## More Information

The refuse and warn boundary and the `ImportWarning` shape (`elementId`, `category`, `message`, `engineReads`) live in `packages/transform/src/errors.ts` and `packages/transform/src/xml-to-ir.ts`, where the checks are `refuseDocumentShapes`, `refuseDroppedIds`, `refuseImports`, `selectProcesses`, `warnCollaborationDrops`, `checkExclusiveGateways`, `checkStartEventCount`, `checkHandlerFlows`, `attachDefaultFlows`, `refuseIoMapping`, `onlyExtensionElement`, `resolveListenerBinding`, `readThrownMessageBinding`, and the `ENGINE_READS_ELSEWHERE` table behind `warnUnimportedSetting`.
The namespace swap sits at the top of `importDocument`, which `xmlToIr` calls.
`PrintWarningCategory` and the warnings built beside it in `packages/transform/src/ir-to-dsl.ts` settle which reports the print hop makes and what each one costs.
The consumer-facing summary is the import contract section of `packages/transform/README.md`.
