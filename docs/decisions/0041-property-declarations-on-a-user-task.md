---
status: accepted
date: 2026-12-02
decision-makers: Marlon Kranz
---

# Property declarations on a user task

## Context and Problem Statement

A `bpmn:property` declares a data item on an activity, and Operaton reads it on a user task alone.
`BpmnParse.parseUserTask` is the only caller of `parseProperties`, since the process-level call in `parseScope` is commented out.
`parseProperty` takes the property's `name`, or its `id` when the name is absent, and fails the deployment when both are absent.
`parsePropertyCustomExtensions` reads `operaton:type`, defaulting to `string`, and the six settings `src`, `srcExpr`, `dst`, `dstExpr`, `link` and `linkExpr`, adds a `VariableDeclaration` to the task, and marks the task a scope.
The task then runs in a child execution of its own.

`ExecutionEntity.initialize` runs each declaration when that scope execution starts.
`src` copies the variable it refers to from the enclosing scope and fails the start when that variable is absent, and `srcExpr` is evaluated against the enclosing scope.
`link` repeats the copy of the variable `src` refers to, and `linkExpr` is evaluated against the enclosing scope as `srcExpr` is.
Each sets the variable `dst` refers to through the task's scope execution.
Like any variable write, that updates an existing variable of the name where it lives and otherwise creates it on the outermost scope, usually the process instance, so the value outlives the task although the task runs in a scope execution of its own.
A declaration that sets a value without a `dst` fails when the task starts.
Nothing calls `VariableDeclaration.destroy`, so `dstExpr` is never read and no value is copied back, and nothing reads the declared type.
A declaration with a name and a type alone makes the task a scope and sets no variable.

The Modeler writes a property named `__targetRef_placeholder` on a task a data input association targets, so a drawn file holds one on most such user tasks, and the engine makes each of those tasks a scope.
How does the script write a property declaration, and what does the validator make of it?

## Decision Drivers

- A document that deploys must import, and the rebuilt document must run as the source does (ADR-0012).
- Every reserved keyword is a name an author permanently loses.
- The validator's variable table holds the process variables a run can read, since an undeclared read is a warning.
- XML ids are unique per file, so the compiler cannot mint an id from a name that two tasks share.

## Considered Options

- A `var x: type (settings)` line in the user task's member block, with the id and the six engine settings as text in its parens.
- A `property` line: the word means an `operaton:property` key on a form field or an external task, so one word would stand for two elements.
- Declarations on every activity: the engine reads none off any other activity, so a declaration there would compile to something nothing reads.
- Count a user task's `var` line as a process variable: an undeclared read of the same name would then pass, though the engine never sets a variable under the declared name and writes its value under the name `dst` refers to.
- Mint the property's `id` from its name on export: two tasks declaring the same name would write the same id.
- Drop a property that carries any of the six settings: four corpus files use them, and a separate drop path for the same element costs more than carrying them as text.
- Carry the declared type as any text: no slot in the script spells an arbitrary type, and the engine never reads it.

## Decision Outcome

Chosen option: a `var` line in the user task's member block, because it reuses the declaration word with parens the engine's settings fit in, and the engine reads the element on a user task alone.

```bpmnscript
process claim-review {
  var total: number

  start Received
  user Review(assignee: "demo") {
    var amount: number (id: "Property_1", src: "total", dst: "amount")
    var limit: number (srcExpr: "${total * 2}", dst: "limit")
  }
  end Done
}
```

The name is the property's `name`, in backticks when the plain form cannot spell it, such as a keyword or a name with a space, and `(id: "...")` carries its `id` when the document has one, since the compiler mints none.
The type is a script variable type, and `string`, the engine's default, writes no `operaton:type`.
Every setting takes a quoted string or a bare word.
`srcExpr`, `dstExpr` and `linkExpr` take a `"${...}"` template as well, which the engine evaluates, and `src`, `dst`, `link` and `id` refuse one, since the engine reads them as text.
A property id is unique among the ids of the file, misses the shapes the compiler generates, and is one Operaton deploys.
A line that sets `src`, `srcExpr`, `link` or `linkExpr` without a `dst` or `dstExpr` is an error, since the engine fails it when the task starts, and the importer refuses that shape too.
A `link` with no `src` is an error and a refusal for the same reason, since `link` copies the variable `src` refers to.
A `var` line on any element other than a user task is an error, and a process-level `var` line takes no parens.

The line declares no process variable.
The validator leaves it out of the variable table, so a property and a process variable may share a name whatever their types, and a read of a name only a property declares still draws the undeclared-variable warning.

The IR holds the declarations as `UserTask.variableDeclarations`, each a `VariableDeclaration` of `name`, `type`, an optional `id` and the six settings as the text written.
The importer reads `name`, or `id` when the name is absent, and refuses a property with neither, which the engine refuses to deploy, and one whose name holds a line break, which backticks cannot carry.
An absent type or `string` imports as `string`, a script type word as itself, and any other text as `any` with a `rewritten` warning, since the engine stores the type and never reads it.
An `itemSubjectRef`, a `bpmn:documentation` and any other part of the property the engine never reads drop with a warning.
A `bpmn:property` on any other element drops with the `unmappedConstruct` warning, since the engine never reads it there.
The printer writes one `var` line per declaration in document order, ahead of the task's forms, with the settings in a fixed order.

### Consequences

- Good, because a user task carrying a property imports, prints and rebuilds with the same declaration, so the rebuilt task runs in its own scope as the source's does.
  The Modeler's placeholder property imports without a warning.
- Good, because `var` is a reserved word of the language, so the line costs no new keyword.
- Bad, because `var` means a process variable at the top of a process body and an engine property inside a user task's braces, so a reader has to check where the line stands.
- Bad, because the validator checks no variable `src` refers to, so a start that fails on a missing source variable shows up at run time.
- Bad, because a declared type outside the script's types is written back as `any`, which the engine stores and never reads.

### Confirmation

The validator table `Validation - a user task declares engine properties with var lines and nothing else does` in `packages/language/test/validating.test.ts` pins each accepted setting, the template rule per setting, the id rules and the refusal on every other host.
`packages/transform/test/xml-to-ir.test.ts`, `ast-to-ir.test.ts`, `ir-to-xml.test.ts` and `ir-to-dsl.test.ts` pin the import with its refusals and warnings, the compiled declarations, the written `bpmn:property`, and the printed `var` lines.
`tests/user-task-properties.round-trip.test.ts` takes the placeholder, an id-only property and each engine setting through every hop, and `tests/e2e/flow-listeners-and-forms.test.ts` shows the task's own scope execution and the values its properties set on a real engine for the original and the rebuild.

## More Information

Operaton behaviour was read from `BpmnParse.parseUserTask`, `BpmnParse.parseScope`, `BpmnParse.parseProperty`, `BpmnParse.parsePropertyCustomExtensions`, `VariableDeclaration.initialize` and `ExecutionEntity.initialize`.

Related decisions: ADR-0012 (the import contract), ADR-0015 (the variables a printed script declares), ADR-0018 (the `property` line on a form field and an external task), ADR-0021 (engine attributes as named IR fields).
