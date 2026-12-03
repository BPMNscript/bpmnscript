<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/BPMNscript/.github/main/assets/logo-lockup-on-dark.svg">
    <img alt="BPMNscript" src="https://raw.githubusercontent.com/BPMNscript/.github/main/assets/logo-lockup-on-light.svg" height="64">
  </picture>
</h1>

Write executable business processes as text, compile them to BPMN 2.0 XML, and read existing BPMN files back as text.

BPMNscript is a textual language for executable BPMN 2.0 processes.
Its compiler writes standard BPMN 2.0 XML with a generated diagram, which [Operaton](https://operaton.org/) deploys and any BPMN modeler opens.
Steps run in the order you write them, so there are no sequence flows to draw, and a process lives in git next to the code it calls.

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

`bpmns build` compiles it to:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/invoice-approval-dark.svg">
  <img alt="BPMN diagram compiled from the example: a start event, the user task Review Invoice, an exclusive split where amount > 1000 leads to the user task Senior Approval and the default flow to the service task Auto Approve, a join, and an end event" src="docs/images/invoice-approval-light.svg">
</picture>

Without the diagram, that XML is a median 6.68 times as long as its source across the 35 example programs ([notation report](https://github.com/BPMNscript/validation/blob/main/results/notation/report.md)).

## Round-trip results

The [validation](https://github.com/BPMNscript/validation) repository imports each model as BPMNscript, compiles it back and compares the two:

```mermaid
flowchart LR
    ORIG["original .bpmn"] -- bpmns parse --> SRC[".bpmnscript"]
    SRC -- bpmns build --> REB["rebuilt .bpmn"]
    ORIG --> CMP["compare models (documented tolerances)"]
    REB --> CMP
    ORIG --> DEP["Operaton deploys both"]
    REB --> DEP
```

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/BPMNscript/validation/main/docs/images/pass-rates-dark.svg">
  <img alt="Pass rates at BPMNscript v0.3.0: real-world corpus 5,630 of 5,946 (94.7 %), engine repositories and examples 2,420 of 2,475 (97.8 %), generated programs 5,985 of 5,988 (99.9 %)" src="https://raw.githubusercontent.com/BPMNscript/validation/main/docs/images/pass-rates-light.svg">
</picture>

A pass is a model comparison up to documented tolerances.
For the corpus and the engine repositories, Operaton 2.1.0 also deploys both models and never runs them.
The reports break each rate down: [real-world corpus](https://github.com/BPMNscript/validation/blob/main/results/corpus/report.md), [engine repositories and examples](https://github.com/BPMNscript/validation/blob/main/results/purposive/report.md), [generated programs](https://github.com/BPMNscript/validation/blob/main/results/generated/report.md).
The corpus holds the executable Camunda and Operaton models of the [GitHub BPMN Artifacts Dataset](https://doi.org/10.5281/zenodo.5903352) by Türker, Völske and Heinze that are still on GitHub and deploy on Operaton.

## Install

For the VS Code extension (VS Code 1.134 or newer), download `vscode-bpmnscript-0.3.0.vsix` from the [v0.3.0 release](https://github.com/BPMNscript/bpmnscript/releases/tag/v0.3.0) and install it:

```sh
code --install-extension vscode-bpmnscript-0.3.0.vsix
```

The CLI builds from source with Git and Node.js 24.15 or newer, except 25:

```sh
git clone --branch v0.3.0 https://github.com/BPMNscript/bpmnscript.git
cd bpmnscript
npm ci
npm run build
npx bpmns build examples/spring-boot/processes/invoice-approval.bpmnscript
```

The last command writes `invoice-approval.bpmn` next to the source, and `npx bpmns parse` turns a `.bpmn` file back into BPMNscript.
To work on BPMNscript itself, follow [Getting started](CONTRIBUTING.md#getting-started).

## Learn more

- [Language reference](packages/language/README.md): every statement, the BPMN element it compiles to, and its settings.
- [Examples](examples/README.md): one construct or combination each.
- [Spring Boot example](examples/spring-boot/README.md): a Spring Boot app on Operaton 2.1.0 with Java delegates, stepped through in Cockpit and Tasklist.
- [CLI](packages/cli/README.md): `bpmns build` and `bpmns parse`, exit codes and overwriting.
- [VS Code extension](packages/extension/README.md): completion, hover, rename, inline errors and a Convert panel.
- [Import contract](packages/transform/README.md#the-import-contract) and [BPMN coverage](docs/bpmn-coverage.md): the import refuses what the language can't express and warns about everything it drops or changes.
- [Transform package](packages/transform/README.md): the architecture, with the shared IR and its four transforms.
- [Design decisions](docs/decisions/) and the [glossary](docs/glossary.md).

Built on [Langium](https://langium.org/), [bpmn-moddle](https://github.com/bpmn-io/bpmn-moddle) and [bpmn-auto-layout](https://github.com/bpmn-io/bpmn-auto-layout) around a shared IR.
Pools, lanes and data objects have no textual form ([BPMN coverage](docs/bpmn-coverage.md)).

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) covers setup, tests and code style, and the [organization contributing guide](https://github.com/BPMNscript/.github/blob/main/CONTRIBUTING.md) covers issues and pull requests.
Everyone taking part follows the [code of conduct](https://github.com/BPMNscript/.github/blob/main/CODE_OF_CONDUCT.md), and questions go to [Discussions](https://github.com/BPMNscript/bpmnscript/discussions).

## Origin

BPMNscript started as the bachelor thesis "A Domain-Specific Language for Business Process Model and Notation" at the University of Hamburg, supervised by Dr. Oliver Kopp.

## License

[Apache-2.0](LICENSE)
