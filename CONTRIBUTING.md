# Contributing to BPMNscript

The [organization contributing guide](https://github.com/BPMNscript/.github/blob/main/CONTRIBUTING.md) covers reporting a bug, suggesting a feature and opening a pull request, and everyone taking part follows the [code of conduct](https://github.com/BPMNscript/.github/blob/main/CODE_OF_CONDUCT.md).

## Development setup

### Prerequisites

- [Node.js](https://nodejs.org/) 24.15 or newer, except 25 (`nvm use` reads `.nvmrc`, which selects Node 24)
- [VS Code](https://code.visualstudio.com/) with the recommended extensions, which VS Code offers on first open
- [Docker](https://www.docker.com/) for the end-to-end tests ([Podman](https://podman.io/) or [Rancher Desktop](https://rancherdesktop.io/) work too)

### Getting started

```sh
git clone https://github.com/BPMNscript/bpmnscript.git
cd bpmnscript
npm install
npm run build
npm test
```

`npm run build` runs the Langium code generator, compiles TypeScript across all packages, and bundles the extension.
`npm test` runs the full suite, including end-to-end tests that deploy to an Operaton engine in Docker.
To skip those, for example without Docker or while iterating on unit tests:

```sh
SKIP_DOCKER_TESTS=true npm test
```

### Repository layout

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

### Trying it out in VS Code

After building, press <kbd>F5</kbd> in VS Code.
A second window opens with the extension loaded, where `.bpmnscript` files get highlighting, completion and inline errors, and the BPMNscript sidebar has the Convert panel.

### Editing the grammar

The Langium grammar is `packages/language/src/bpmn-script.langium`.
After editing it, regenerate the AST types from the repo root so TypeScript sees the change:

```sh
npm run langium:generate   # once
npm run langium:watch      # on every save
```

The generated code in `src/generated/` is git-ignored, and CI fails if `npm run build` changes any tracked file.

### Running tests

```sh
npm test                                                 # Full suite, round-trip fuzz over 200 programs
npm test --workspace packages/language                   # One package
FUZZ_N=2000 npm test --workspace tests -- fuzz.test.ts   # Fuzz over 2000 programs
```

The extension and web tests load build output, so run `npm run build` before running either on its own.

### Code style

[Prettier](https://prettier.io/) formats and [ESLint](https://eslint.org/) lints, both run from the repo root:

```sh
npm run format                    # Format all source files
npm run format:check              # Check formatting without writing (CI)
npm run lint                      # Run ESLint (does not check formatting)
npm run typecheck --workspaces    # Typecheck the test files, which vitest does not (CI)
```

A pull request passes `npm test`, `npm run lint`, `npm run format:check` and `npm run typecheck --workspaces`.
VS Code with the recommended Prettier extension formats on save, and `.editorconfig` covers indentation and line endings for other editors.

### Diagnostic messages

Every message a user sees from the compiler, the editor, or the CLI has the same shape, modelled on rustc and tsc.

- The first line is a headline of at most 100 characters that says what is wrong and where, and stands on its own.
  It states one fact and never says how to fix it.
- The headline starts in lowercase, unless it opens with a quoted name, and has no final period.
- At most one `note: ` line follows for the cause, and at most one `help: ` line for a concrete fix.
  Leave the note out when the headline makes the cause obvious.
- A note or help line holds one clause of at most 120 characters, in lowercase after the prefix and without a final period.
  A help line offers one fix, two at most, and never lists every alternative.
- No semicolons, no "would", no "the following", and no questions.
- The engine is always "Operaton", and a message never names an engine class or method.
  A refusal at deployment reads "Operaton refuses to deploy it".
  Operaton's own error text may follow it verbatim as `("...")`, and that quote counts toward neither the length limits nor the punctuation rules.
- Put code and names in single quotes, and write "such as" for an example.

```
'emit message Notify' sends nothing without a 'class', 'expression', 'delegate', or 'topic'
```

```
the condition must be boolean, but it is a string
note: Operaton throws 'condition expression returns non-Boolean' when it evaluates it
```

The CLI prints each diagnostic with its location first, a form that terminals and editors turn into a link:

```
order.bpmnscript:4:7: error: an ordered comparison with '>' cannot use boolean variable 'amount'
```

The language package builds these with `diagnosticText` in `packages/language/src/vocabulary.ts`.
`tests/diagnostic-shape.test.ts` checks these rules over every message the sources spell, every message the test corpus draws, and the messages that fill in a list or a value.

## Architectural decisions

Technical decisions are recorded as [Markdown ADRs](docs/decisions/) using [MADR 4.0.0](https://adr.github.io/madr/), and the [glossary](docs/glossary.md) collects the project's terms.
If your change makes an architectural decision, add an ADR for it.
