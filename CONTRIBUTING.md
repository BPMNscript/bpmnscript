# Contributing to BPMNscript

## Development setup

### Prerequisites

- [Node.js](https://nodejs.org/) 24 or newer (`.nvmrc` pins it, and `nvm use` reads it)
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

### Trying it out in VS Code

After building, press <kbd>F5</kbd> in VS Code.
A second window opens with the extension loaded, where you can open `.bpmnscript` files and convert them from the command palette or the Convert panel in the BPMNscript sidebar.
[packages/extension/README.md](packages/extension/README.md) describes what the extension does and how to install it.

### Editing the grammar

The Langium grammar is `packages/language/src/bpmn-script.langium`.
After editing it, regenerate the AST types from the repo root so TypeScript sees the change:

```sh
npm run langium:generate   # once
npm run langium:watch      # on every save
```

The generated code lands in `src/generated/`, which is git-ignored, so there is nothing to commit.
CI runs `git diff --exit-code` after `npm run build` and fails if the build changed any tracked file.

### Running tests

```sh
npm test                                                                     # Full suite (all packages + e2e)
npm test --workspace packages/language                                       # Language package only
npm test --workspace packages/transform                                      # Transform package only
npm test --workspace packages/cli                                            # CLI package only
npm test --workspace packages/extension                                      # Extension package only
npm test --workspace packages/web                                            # Browser worker bundle only
npm test --workspace packages/editor                                         # Browser editor core only
FUZZ_N=2000 FUZZ_OUT=/tmp/fuzz npm test --workspace tests -- fuzz.test.ts    # Round-trip fuzz over 2000 generated programs
```

`npm test` includes the round-trip fuzz over the first 200 generated programs.
The extension tests use the compiled `out/` directories of `@bpmn-script/language` and `@bpmn-script/transform`, so run `npm run build` before running that suite on its own.
The web tests load the built `packages/web/out/server-worker.js`, so they need `npm run build` (or `npm run build:web`) first as well.

### Code style

[Prettier](https://prettier.io/) formats and [ESLint](https://eslint.org/) lints, both run from the repo root:

```sh
npm run format                    # Format all source files
npm run format:check              # Check formatting without writing (CI)
npm run lint                      # Run ESLint (does not check formatting)
npm run typecheck --workspaces    # Typecheck the test files, which vitest does not (CI)
```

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

## Guidelines

### Reporting bugs

Use the [bug report template](https://github.com/BPMNscript/bpmnscript/issues/new?template=bug_report.yml).

### Suggesting features

Use the [feature request template](https://github.com/BPMNscript/bpmnscript/issues/new?template=feature_request.yml).

### Pull requests

- Reference the related issue with `Closes #...`.
- Describe what changed and why.
- Make sure `npm test`, `npm run lint`, `npm run format:check`, and `npm run typecheck --workspaces` all pass.

### Architectural decisions

Technical decisions are recorded as [Markdown ADRs](docs/decisions/) using [MADR 4.0.0](https://adr.github.io/madr/).
If your change makes an architectural decision, add an ADR for it.
