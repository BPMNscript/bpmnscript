---
status: accepted
date: 2026-12-02
decision-makers: Marlon Kranz
---

# Several processes in one file

## Context and Problem Statement

`BpmnParse.parseProcessDefinitions` deploys every `bpmn:process` marked `isExecutable="true"` as a definition of its own, so one `bpmn:definitions` can hold several executable processes.
The evaluation corpus is a set of public BPMN models collected from GitHub and run through the round trip on Operaton 2.1.0.
Of the 144 corpus models that mark more than one process executable, 134 are Camunda Modeler collaborations with one pool per process.
98 of them draw message flows between the pools, 29 start a sibling process through a call activity, and 34 share one message root between two processes.
The grammar (`Model: processes+=Process*`) parses several `process` blocks.

The engine treats the processes of a file as a unit in a few places and as separate in the rest.
`parseMessages`, `parseSignals`, `parseErrors` and `parseEscalations` run once per file before any process, so the roots are shared by every process of it.
`eventLinkTargets` and `eventLinkSources` are fields of the `BpmnParse` instance and are never reset per process, so a second link catch of one name anywhere in the file is a parse error.
`BpmnDeployer.isSameMessageStartEventSubscriptionAlreadyPresent` also checks the subscriptions cached in the same deployment, so two processes of one file that start on one message name fail the deployment.
`parseCollaboration` records a participant only for rendering, and no method reads a `bpmn:messageFlow`.
A call activity resolves its callee by key at run time, in the latest version or in the same deployment, and the callee may live in another file.

What should the unit of the IR and of a script be, how do declarations and ids behave across processes, and what does the rebuild of a several-process document look like?

## Decision Drivers

- A document that deploys should import, and one `.bpmn` file should map to one `.bpmnscript` file in both directions.
- The documents in the corpus draw one pool per process.
  A viewer opens the first diagram of a document only, so a rebuild needs one diagram that shows every process.
- A script that validates clean should deploy, so the rules the engine applies across a file belong in the validator (ADR-0013).
- Message flows and pool names are diagram data, and a language feature for them would carry no engine behaviour (ADR-0012).
- A script of one process keeps its output unchanged, since the goldens and the deployed examples depend on it (ADR-0009).
- The comparison relation has one home, shared by the tests and the validation harness.

## Considered Options

- Several `process` blocks per file, each compiling to its own `bpmn:process` of one `bpmn:definitions`, with a document of processes as the unit of all four transforms.
- One file per process with an import mechanism or a manifest: the file-to-file round trip breaks, and the language gains a module system.
- A `collaboration { }` block with pools and message flows: syntax for diagram data the engine ignores.
- A wrapper object `{ processes }` as the IR root: an extra level with nothing else in it, since roots stay per process and pools are not carried.
- The single-process functions kept beside document-taking ones: two APIs for one behaviour.
- The first process in the IR and a side list for the rest: a partial IR that drops content without saying so.
- Declarations at file level, outside the process blocks: a grammar change and a second scope level for a rare case.
- A cross-reference grammar for call targets: a bare word in that position is a variable reference in an expression, so the parser cannot tell the two apart (ADR-0023).
- A validator error on a call key without a process of that name in the file: the callee may be deployed from another file, so the error would refuse scripts the engine runs.
- One `BPMNDiagram` per process without pools: viewers open the first diagram only.
- Pools for single-process files too: every golden changes for a frame the engine ignores.
- Copying the pool label into an absent process name: it changes the name of the deployed definition.
- Leaving the cross-process rules to deployment: a script validates clean and never deploys.

## Decision Outcome

Chosen option: several `process` blocks per file, with a document of processes as the unit of the IR and of all four transforms, because it follows the file structure the engine deploys and keeps the one-file-to-one-file round trip.

The IR type is `BpmnDocument = readonly [BpmnProcess, ...BpmnProcess[]]`, the executable processes of one file in document order.
`BpmnProcess` keeps its shape.
`xmlToIr` returns `{ processes, warnings }`, `irToXml(document, options?)` and `irToDsl(document)` take the document, and `astToIr(model)` returns it.
The tuple makes "at least one process" a compile-time fact, and the transforms take no process out of a document to stand for the file.

Import selects every process marked executable and warns once for each that is not.
The error and escalation roots are read once, and each process receives the declarations of the codes it uses.
Unused declarations go to the first process, since nothing says which process owned them.
Error roots of one code that disagree on their message are refused, unless no error end event throws the one without a message, since an error end event is the one place the engine reads a root's message.
Two message starts of one name, in one process or in two, and a link name caught twice in the file, are refused, since the engine fails such a deployment.
An unreferenced message or signal root is reported against the whole document, with the first process as the fallback element.

Export merges the roots of all processes.
Errors and escalations merge by code, and the first declaration names the root.
BPMNscript writes one error root per code, so declarations of one code that differ in their message throw.
Messages and signals merge by name, so a name two processes use is one root, as it is in the engine.
Every id, root ids included, is claimed from one set across the document.
A document of two or more processes gets a `bpmn:collaboration` (`Collaboration_<first process id>`) with one participant (`Participant_<process id>`) per process, named after the process, or after the humanized id where the process has no name.
`bpmn-auto-layout` lays out each process from a document of its own, and `composePools` in `packages/transform/src/pool-layout.ts` moves each result into a pool and draws the pools stacked top to bottom in one diagram on the collaboration (`BPMNDiagram_<collaboration id>`, `BPMNPlane_<collaboration id>`, `<participant id>_di`).
The library computes everything inside a pool, so the only arithmetic of this package is a translation and an enclosing box.
A document of one process takes the path it always took and has no pool.

Pool names and message flows of an imported collaboration stay dropped with the existing warnings, and the warning says what the rebuild draws.
A pool without a name, or with the name of its imported process (the humanized id where the process has no name), draws no warning when the file holds several processes, since the rebuild draws the same pool.
A pool with another name warns that the rebuilt pool takes the process name, and a pool of a process that was not imported warns that the rebuild has no pool for it.
A process name is never filled from a pool label.

Lowering shares one set of taken ids across the file, seeded with every process name and every authored name of every process, so `Flow_a_b_c` between `a_b` and `c` in one process and between `a` and `b_c` in another does not collide.
The printer joins the blocks of a document with one blank line and concatenates the warnings.

The validator accepts several processes.
Each rule across processes mirrors a schema or engine rule, and each diagnostic is written in the compiler's style.
Process names are unique.
A step name is unique across the file, since the compiled file holds one `xs:ID` per id, and differs from every process name.
A step name that equals the generated implicit start or end of another process is refused, as it is in its own process.
A link catch name occurs once per file.
A message start name occurs once per file.
An error code carries one message in every process that declares it, and a declaration without a message is refused beside one with a message when its process throws the code.
This is a BPMNscript limit: the engine gives each error end event the message of the root it refers to, and BPMNscript writes one error root per code.
A process that only catches the code may leave the message out, since a catch reads the code alone, and export then writes the thrown message on the shared root.
A process name shaped like an id generated inside another process (`order_2` beside `order`, whose structural coordinates would give both processes the same gateway ids) is refused.
Beside another process, a process name in a reserved id shape (`Flow_S_E`), or equal to the implicit start or end of another process, is refused, as it is for a step.
A lone process keeps any name but a diagram shape id (`Pay_di`), since lowering claims every generated id around the process name.
The validator does not check a call key against the processes of the file.

A call activity refers to its callee by key, as BPMN does.
Go to Definition on the `process: "key"` string of a call jumps to the `process` block of that name in the same file (`BpmnScriptDefinitionProvider`), and a key with no such process has no link.

The comparison helper gains `compareDocuments(a, b)`.
It pairs processes by id and runs each pair through `compareModels`, and the worst level of a pair is the level of the document.
A process present on one side only is a difference of kind `process`.
For one pair it equals `compareModels`, so the relation has one home for both repositories.

### Consequences

- Good, because a collaboration whose processes are all executable imports, rebuilds as one file, and deploys, where it was refused before.
- Good, because a script of several processes validates against the rules the engine applies across the file, so a duplicate link catch or a second message start fails in the editor and not at deployment.
- Good, because a viewer opens one diagram that shows every process, and a script of one process produces the output it produced before.
- Good, because the shared roots of a file match the engine's own sharing of them.
- Bad, because unused declarations land in the first process after a round trip, whichever process held them in the original.
- Bad, because pool names and message flows stay dropped, so a rebuilt collaboration has pools named after their processes and no flows between them.
- Bad, because the rebuild of a collaboration lays out every pool afresh, so the original coordinates are gone.
- Bad, because a call key that matches no process is silent, so a typo in a key shows up at run time.
- Neutral, because the fuzz generator stays single-process, which keeps its programs comparable across measurements.

### Confirmation

`packages/transform/test/xml-to-ir.test.ts` pins the import of several executable processes, the distribution of declarations and the pool warnings.
`packages/transform/test/ir-to-xml.test.ts` and `packages/transform/test/pool-layout.test.ts` pin the merged roots, the document-wide ids, the collaboration and the stacked pools, and that a single process has no pool.
`packages/transform/test/ast-to-ir.test.ts` and `packages/transform/test/ir-to-dsl.test.ts` pin the shared taken set and the printed blocks.
`packages/language/test/validating.test.ts` holds a row per cross-process rule, `packages/language/test/scoping.test.ts` the declarations resolving per process, and `packages/language/test/navigation.test.ts` Go to Definition on a call key.
`tests/helpers/model-equivalence.test.ts` pins `compareDocuments`.
`tests/multi-process.round-trip.test.ts` round-trips hand-written collaborations through every hop, and `tests/e2e/multi-process.test.ts` deploys a several-process file to a real engine and starts a process through the call activity of another.

## More Information

The import lives in `selectProcesses`, `withCodeDecls` and `warnCollaborationDrops` in `packages/transform/src/xml-to-ir.ts`, the export in `irToXml` and `synthesizeRootElements` in `packages/transform/src/ir-to-xml.ts`, and the pool layout in `packages/transform/src/pool-layout.ts`.
The cross-process rules live in `checkModel` in `packages/language/src/bpmn-script-validator.ts`.
ADR-0007, ADR-0009, ADR-0010, ADR-0012, ADR-0013 and ADR-0023 carry the parts of this design that change what they decided.
