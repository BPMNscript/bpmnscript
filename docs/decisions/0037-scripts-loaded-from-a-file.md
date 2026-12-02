---
status: accepted
date: 2026-12-02
decision-makers: Marlon Kranz
---

# Scripts loaded from a file

## Context and Problem Statement

A script in BPMN can carry its source in the file it is loaded from instead of in its body: `scriptFormat` plus `operaton:resource` on a script task, and the same two attributes on an `operaton:script` inside an execution or task listener, an input or output parameter (also inside a list or a map), and a connector's request or response value.
The evaluation corpus is a set of public BPMN models collected from GitHub and run through the round trip on Operaton 2.1.0.
Models in the corpus load their scripts this way.
`ScriptUtil.getScript` runs the file at a non-empty `resource` and ignores any body beside it.
`ResourceUtil.loadResourceContent` reads the file the first time the script runs and never at deployment, so a deployment with a missing or misspelled file succeeds and the instance fails later.
It reads two schemes, `classpath://` and `deployment://`, and a path with no scheme counts as classpath.
Any other scheme throws whenever the script runs.
A path that opens with `${` or `#{` is evaluated at run time, except in a `juel` script, where the engine loads a file named exactly that text.

The language has one carrier for a script's source, the fence, and its opening tag decides the language.
How should a script that is loaded from a file be written, in every position a fence is legal, and what does the importer do with the shapes around it?

## Decision Drivers

- A document that deploys must import, and a shape the engine fails on whenever it is evaluated is refused (ADR-0012).
- The fence keeps carrying the language of a script, so the tags, the aliases, the case rule and the unknown-tag warning apply unchanged.
- One token after a fence decides the parse in every slot that takes a script, a value position included, where a member line follows.
- A reserved word is a name an author loses for a variable or a step (ADR-0011).
- The editor and the command line do not know the classpath or the contents of a deployment, so no check of a file can be exact.
- The printer needs one form for every shape the importer carries, so the loaded form must also hold a body beside a path and a path with no scheme.

## Considered Options

- An empty fence tagged with the language, followed by `from "<path>"`.
- A `resource` setting in the parens of the step: a parameter value has no parens, and the language would need a `format` key beside the fence tag.
- A marker inside the fence: the fence text is opaque, and `juel` and `freemarker` read any text as code.
- The language word first, `groovy from "<path>"`: in a value or a condition it reads as a variable reference, and it needs three tokens of lookahead and collides with the listener timer clause.
- A hard keyword, `load groovy "<path>"`: it reserves a word.
- `in`, `at` or `loaded from` for the word: `in` reads wrongly, and `loaded from` takes two words.
- Refuse a body beside a path: it refuses what the engine deploys and runs.
- Drop the body beside a path: it edits the source without a word.
- Rewrite a path with no scheme to `classpath://`: it changes the text without need.
- Resolve a relative path against the source file: it guesses a layout of the deployment.
- Warn on an unknown scheme: the engine never runs such a script.

## Decision Outcome

Chosen option: an empty fence tagged with the language, followed by the soft word `from` and the path, because it leaves the fence as the one carrier of a script's language and costs no reserved word.

````bpmnscript
process quote {
  script Quote ```groovy``` from "classpath://scripts/quote.groovy"
}
````

The grammar has one fragment, `ScriptSource`, that holds the fence and an optional `from <path>`, and a script task, a listener (its script binding) and a script value use it.
A value that is a fence takes `from` the same way, in a parameter, a list item, a map value and a connector's request or response line.
The word is an `ID`, checked by the validator against `SCRIPT_RESOURCE_WORD` (`vocabulary.ts`), the way `when` is in an error mapping.
After a fence, the next token decides: `from "x"` is a path, and a member line starts with a name.
The path is a `STRING` or a `RAW_TEMPLATE`, and its text is kept verbatim.
The IR holds `ScriptSource { format, code, resource? }`, a script value is `{ kind: 'script' } & ScriptSource`, and a script task extends `ScriptSource`.
The field `code` stays a string, so a body can sit beside a path.

A path is read by its text.
A path with `classpath://` or `deployment://` in front, or with no scheme, is carried as written, with no diagnostic.
A static path with any other scheme is an error in the validator and a refusal on import, since the engine throws whenever the script runs.
The scheme is matched case-sensitively, as the engine does.
A dynamic path is carried as written and checked for nothing.
An empty or blank path is a validator error, since an empty one makes the engine use the body or refuse the deployment and a blank one is a classpath lookup that fails.
A body beside a path warns (`script body never runs beside a path`), and the importer carries it with a `carriedAsWritten` warning, since the engine deploys it.
A blank body beside a path imports as an empty body, which the engine never reads, so the printer writes no whitespace fence that would draw the warning.
A `${...}` path in a `juel` script warns (`a juel script never evaluates its path`) and imports with a `carriedAsWritten` warning, since the engine loads a file with that exact name, and such a file can exist.

Export writes `operaton:resource` on the script task through the descriptor (ADR-0008) and writes no `<bpmn:script>` child and no `operaton:script` text for an empty body beside a path.
The printer prints a path-only script as the empty fence followed by `from`.
The editor gives `from` the keyword semantic token and offers a second `script` completion that writes the loaded form.

### Consequences

- Good, because a model that loads its scripts from files imports, rebuilds and deploys.
- Good, because the form is legal wherever a fence is, so a later position that takes a script takes the loaded form with no new rule, and a script condition on a flow or an event can use the same fragment.
- Good, because the language tag, the aliases and the unknown-tag warning apply to a loaded script unchanged.
- Good, because a path with no scheme and a dynamic path survive the round trip as written.
- Neutral, because the deploy-only harness needs no script files: the engine reads a file when the script first runs, so the original and the rebuild deploy alike.
- Bad, because no tool checks that a file exists, so a misspelled path shows up when the script first runs.
- Bad, because a script with a `deployment://` path deploys only when the deployment carries the file, and the source holds no list of the files.
- Bad, because a body beside a path is carried into a script that draws a warning, which the reader repairs by hand.

### Confirmation

`tests/golden/script-resources.bpmnscript` and `tests/golden/script-resources.bpmn` freeze the loaded form in every position.
`tests/script-resources.round-trip.test.ts` round-trips each position through every hop, and `tests/e2e/script-resources.test.ts` deploys a script that loads from a file to a real engine and runs it.
The validator table in `packages/language/test/validating.test.ts` holds a row per diagnostic, and the importer table in `packages/transform/test/xml-to-ir.test.ts` a row per refusal and warning.

## More Information

The grammar is `ScriptSource` in `packages/language/src/bpmn-script.langium`, the vocabulary is `SCRIPT_RESOURCE_WORD`, `SCRIPT_RESOURCE_SCHEMES`, `scriptResourceScheme` and `isDynamicScriptPath` in `packages/language/src/vocabulary.ts`, and the checks are `checkFencedScript` and `checkScriptPath` in `packages/language/src/bpmn-script-validator.ts`.
The import is `readScriptSource` in `packages/transform/src/xml-to-ir.ts`, the lowering `scriptSourceOf` in `packages/transform/src/ast-to-ir.ts`, and the printer `renderScript` in `packages/transform/src/ir-to-dsl.ts`.
The parts of ADR-0008, ADR-0012 and ADR-0020 that this design changes are updated in place.
