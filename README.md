<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/BPMNscript/.github/main/assets/logo-lockup-on-dark.svg">
    <img alt="BPMNscript" src="https://raw.githubusercontent.com/BPMNscript/.github/main/assets/logo-lockup-on-light.svg" height="64">
  </picture>
</h1>

Write executable business processes as text, compile them to BPMN 2.0 XML, and read existing BPMN files back as text.

BPMNscript is a textual language for executable BPMN 2.0 processes.
Its compiler writes standard BPMN 2.0 XML with a generated diagram, which [Operaton](https://operaton.org/) deploys and any BPMN modeler opens.
It also reads an existing `.bpmn` file back into a script, and the [round-trip results](#round-trip-results) show how often the rebuild is equivalent to the original up to a documented set of tolerances.
Steps run in the order you write them, so there are no sequence flows to draw and no layout to maintain.
A process lives in git next to the code it calls, with diffs, completion and compile-time checks.

An invoice over 1,000 needs a senior approval, and a Java delegate approves the rest:

```bpmnscript
process invoice-approval {
  start ReviewStart {
    form {
      amount: number "Invoice amount"
    }
  }
  user ReviewInvoice(assignee: "demo")
  if (amount > 1000) {
    user SeniorApproval(assignee: "manager")
  } else {
    service AutoApprove(class: "com.example.invoice.AutoApproveDelegate")
  }
  end Done
}
```

`bpmns build` compiles it to an executable process with a start form, two user tasks, a service task, and an exclusive split and join with the condition and a default flow, laid out as a diagram.
Across the 35 example programs, counted in non-whitespace characters, the XML without its diagram and collaboration is a median 6.68 times as long as the source ([notation report](https://github.com/BPMNscript/validation/blob/main/results/notation/report.md)).

## Round-trip results

The [validation](https://github.com/BPMNscript/validation) repository measures v0.3.0 on three sets.
Each model is imported, printed as BPMNscript, compiled back to XML and compared with the original (a generated program is compiled first), and the models of the first two sets are deployed to Operaton 2.1.0 on both sides.
A model passes when the comparison finds the rebuild equivalent to the original up to the tolerances the validation repository documents, and the import dropped nothing Operaton reads.
Every refusal, divergence and crash counts against the rate.

| Set                                                                                                                | Models |         Passed |
| ------------------------------------------------------------------------------------------------------------------ | -----: | -------------: |
| [Real-world corpus](https://github.com/BPMNscript/validation/blob/main/results/corpus/report.md)                   |  5,946 | 5,630 (94.7 %) |
| [Engine repositories and examples](https://github.com/BPMNscript/validation/blob/main/results/purposive/report.md) |  2,475 | 2,420 (97.8 %) |
| [Generated programs](https://github.com/BPMNscript/validation/blob/main/results/generated/report.md)               |  5,988 | 5,985 (99.9 %) |

The corpus holds the distinct files of the [GitHub BPMN Artifacts Dataset](https://doi.org/10.5281/zenodo.5903352) by Türker, Völske and Heinze that are still on GitHub unchanged, hold an executable process with Camunda or Operaton attributes, and deploy on Operaton.
The second set is the Operaton repository and the Camunda 7 examples repository plus BPMNscript's own examples and golden files, summed over the six sets its report lists separately.
The generated programs come from the BPMNscript fuzz generator, 2,000 seeds in three statement orderings.
Inputs that fail before the round trip, such as a model Operaton refuses to deploy, are outside every rate.

## Install

### VS Code extension

Download `vscode-bpmnscript-0.3.0.vsix` from the [v0.3.0 release](https://github.com/BPMNscript/bpmnscript/releases/tag/v0.3.0) and install it (VS Code 1.134 or newer):

```sh
code --install-extension vscode-bpmnscript-0.3.0.vsix
```

### CLI from source

You need Git and Node.js 24.15 or newer, except 25.
The packages are not published to npm, so build them from the release tag:

```sh
git clone --branch v0.3.0 https://github.com/BPMNscript/bpmnscript.git
cd bpmnscript
npm ci
npm run build
npx bpmns build examples/spring-boot/processes/invoice-approval.bpmnscript
```

The last command writes `invoice-approval.bpmn` next to the source.
To work on BPMNscript itself, follow [Getting started](CONTRIBUTING.md#getting-started) instead.

## Using the CLI

`bpmns build` compiles BPMNscript to BPMN 2.0 XML, and `bpmns parse` decompiles BPMN XML to BPMNscript:

```sh
npx bpmns build examples/spring-boot/processes/invoice-approval.bpmnscript -o out/invoice-approval.bpmn
npx bpmns parse out/invoice-approval.bpmn -o out/invoice-approval.bpmnscript
```

Warnings go to stderr and still produce a file.
A validation error on `build`, or a BPMN construct the language can't express on `parse`, exits `1` and writes nothing.
The [CLI README](packages/cli/README.md) has the exit codes and the rules for overwriting files.

## The VS Code extension

In VS Code, a `.bpmnscript` file gets highlighting, completion, hover, go to definition, find all references, rename, an outline, and inline errors from the same validator `bpmns build` runs.
A Convert panel in the sidebar compiles the open file or decompiles a `.bpmn` file, and both commands are in the command palette under "BPMNscript".
The [extension README](packages/extension/README.md) describes it and how to build it from source.

## The language

A file holds one or several `process` blocks, and each compiles to its own executable process in one BPMN file.
Control flow uses structured statements (`if`, `while`, `parallel`, `goto`), and events read like try/catch with `on`, `throw` and `emit`.
The [language reference](packages/language/README.md) lists every statement, the BPMN element it compiles to, and the settings it takes.
The [examples](examples/README.md) cover one construct or combination each.

## Importing BPMN

BPMN can express more than BPMNscript has a form for, and a decompile is designed to warn or refuse whenever that would change what a process runs ([ADR-0012](docs/decisions/0012-honest-bpmn-import.md)).
The import refuses a construct the language can't express or Operaton can't run, drops content BPMNscript doesn't carry (such as a lane or a text annotation) with a warning per item, and warns about every construct it imports in a changed form.
Engine settings a modeler tunes on a step, such as async continuations, listeners, input/output parameters and forms, import without a warning.
Diagram coordinates are discarded, since every compile generates the layout again.
The [import contract](packages/transform/README.md#the-import-contract) lists every refusal and warning, and [BPMN coverage](docs/bpmn-coverage.md) shows what happens to each BPMN element.
The [corpus report](https://github.com/BPMNscript/validation/blob/main/results/corpus/report.md) counts the divergences that slipped through without a warning.

## Running on a real engine

[examples/spring-boot/](examples/spring-boot/) is an Operaton 2.1.0 and Spring Boot deployment with Java delegates for the service tasks.
Its [README](examples/spring-boot/README.md) walks through compiling the processes, starting the engine, and stepping through a loan approval in Cockpit and Tasklist.

## Architecture and repository structure

Both directions go through a shared intermediate representation (IR), so each transform converts to or from the IR and never directly between file formats ([ADR-0007](docs/decisions/0007-intermediate-representation-ast-bpmn.md)).
[packages/transform/README.md](packages/transform/README.md) describes the IR and the four transforms.

```mermaid
flowchart LR
    SRC[".bpmnscript"]
    AST["AST"]
    IR{{"IR"}}
    BPMN[".bpmn (BPMN XML)"]

    SRC -- parse --> AST
    AST -- astToIr --> IR
    IR -- irToXml --> BPMN
    BPMN -- xmlToIr --> IR
    IR -- irToDsl --> SRC
```

| Library                                                         | Role                                    |
| --------------------------------------------------------------- | --------------------------------------- |
| [Langium](https://langium.org/)                                 | Grammar, parser, AST, LSP server        |
| [bpmn-moddle](https://github.com/bpmn-io/bpmn-moddle)           | BPMN 2.0 XML reading and writing        |
| [bpmn-auto-layout](https://github.com/bpmn-io/bpmn-auto-layout) | Generates diagram layout data on export |

```text
packages/
  language/      Langium grammar, AST, validator, language server
  transform/     IR types and the four transforms (AST/IR/XML/DSL)
  conversion/    In-memory compile and decompile, shared by the extension and the browser worker
  cli/           bpmns build / parse commands
  extension/     VS Code extension: language server, conversion commands, sidebar
  web/           Browser web worker: language server plus compile and decompile requests
  editor/        Browser editor core on the worker: Monaco setup, language client, theme, diagram helpers
tests/           Round-trip, fixture, and end-to-end tests
examples/
  spring-boot/   Operaton + Spring Boot deployment, also the e2e fixture
docs/
  decisions/        Architectural decision records
  bpmn-coverage.md  BPMN elements and what happens to each
  glossary.md       Shared vocabulary
```

Design decisions are recorded as [ADRs](docs/decisions/) in [MADR 4.0.0](https://adr.github.io/madr/) format, and the [glossary](docs/glossary.md) collects the project's terms.

## Limitations

- Pools, message flows, lanes, data objects, data stores, text annotations and groups have no textual form.
  A collaboration imports as its executable processes, and the rest is dropped with a warning.
- An ad hoc sub-process and a complex gateway refuse the import.
- A standard loop is dropped with a warning, so the activity runs once.
- A `decide` step refers to a deployed decision table, which is written outside BPMNscript.

[BPMN coverage](docs/bpmn-coverage.md) has the full list.

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) covers setup, tests and code style in this repository.
Bug reports, feature requests and pull requests follow the [organization contributing guide](https://github.com/BPMNscript/.github/blob/main/CONTRIBUTING.md), everyone taking part follows the [code of conduct](https://github.com/BPMNscript/.github/blob/main/CODE_OF_CONDUCT.md), and questions go to [Discussions](https://github.com/BPMNscript/bpmnscript/discussions).

## Origin

BPMNscript started as the bachelor thesis "A Domain-Specific Language for Business Process Model and Notation" at the University of Hamburg, supervised by Dr. Oliver Kopp.

## License

[Apache-2.0](LICENSE)
