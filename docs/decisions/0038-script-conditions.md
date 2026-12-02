---
status: accepted
date: 2026-12-02
decision-makers: Marlon Kranz
---

# Conditions that run a script

## Context and Problem Statement

A condition in BPMN can carry a `language` attribute beside its body.
`BpmnParse.parseConditionExpression` builds a `ScriptCondition` from such an element, which runs the body in the script engine registered for that language, and a `UelExpressionCondition` from an element without one.
A sequence flow and a conditional event definition both go through that method, on a start, an intermediate catch, a boundary event and an event sub-process start alike.
A repetition's completion condition takes another path: `parseMultiInstanceLoopCharacteristics` reads its text alone, so a `language` there has no effect.
`ScriptUtil.getScript` refuses an empty language at deployment, runs a non-empty `operaton:resource` in place of the body, and evaluates a body that opens with `${` or `#{` to obtain the script source.
The engine trims the text before it builds the script, looks the script engine up by the lowercased language when the condition is first evaluated, and fails the run when the script returns anything but a boolean.
The evaluation corpus is a set of public BPMN models collected from GitHub and run through the round trip on Operaton 2.1.0.
Models in the corpus route their flows with groovy and JavaScript conditions.

How should a condition that runs a script be written, how does the IR hold it, and what does the importer do with the shapes around it?

## Decision Drivers

- The fence is the language's one carrier for a script body and its language, in a script task, a listener and a parameter value alike (ADR-0037).
- A condition head stays on one line wherever its script is one line.
- Type checks, variable declarations, hover and the printer's bare form all read the JUEL expression tree, and a script body is foreign text to each of them.
- A document that deploys must import, and a shape the engine fails on whenever it is evaluated is refused (ADR-0012).
- The rebuild hands the engine the language exactly as the source does.

## Considered Options

- A fence in the position of the condition: `if (```groovy amount > 100```)`.
- A keyword form, `if script groovy "amount > 100"`: a second spelling of a script body.
- A setting beside the condition, `if (amount > 100, language: groovy)`: the body would parse as JUEL and draw its checks.
- A fence as an expression primary: a script could stand under `&&`, and every JUEL consumer would need a case for it.
- A separate IR field `conditionScript` beside `conditionExpression`: two fields, of which exactly one may be set.
- A wrapper object around every UEL body in the IR: churn in every consumer for no gain.
- A fence that closes on any run at least as long as its opening, as in CommonMark: a longer run in the body would close a shorter fence, so the printer would need a fence longer than every run in the body.

## Decision Outcome

Chosen option: a fence in the position of the condition, because it reuses the one spelling of a script body and keeps every JUEL reader on the expression tree.

````bpmnscript
process route {
  var amount: number

  if (```groovy amount > 100```) {
    user Review
  } else {
    user Approve
  }
  await condition(```groovy ready == true```)
}
````

The grammar rule `ConditionValue: Expr | ScriptLiteral` stands in the heads of `if`, `else if`, `while`, `do ... while` and a `parallel` branch's `if`.
A `condition(...)` trigger on `await`, `on` and `start` takes a `ScriptLiteral` as its first item.
The grammar admits a fence as an item of any parentheses, and the validator refuses it in every other place (`only 'condition(...)' takes a script`).
`until (...)` and an error mapping's `when` keep `Expr`, since Operaton reads both as UEL alone, and a fence there is a parse error (`a script cannot stand here`).
A fence takes no operator, so a script is always the whole condition.
A script loaded from a file uses the form of ADR-0037, an empty fence followed by `from` and the path, in a condition position as well.

`SequenceFlow.conditionExpression` and a conditional definition's `condition` hold a `ConditionValue`, which is a UEL string or the `ScriptValue` a listener or a parameter carries (`packages/transform/src/ir/types.ts`).
The code is stored trimmed, as the engine trims it, so the comparison needs no whitespace rule.
The import, the printer and the compiler keep the language exactly as the source spells it, in every script slot.
Operaton sends only `javascript` and `ecmascript`, in any case, to its configured JavaScript engine, and looks every other lowercased name up with `ScriptEngineManager.getEngineByName`.
Jython and JRuby register `python` and `ruby` as names and `py` and `rb` as file extensions only, so writing `py` back as `python` would turn a script that always fails into one that runs, and writing `js` as `javascript` may switch engines.
The engine lowercases the name before the lookup, so case changes nothing there, and the tag keeps its case as written as well.
A one-line script prints inline after its tag, and a multi-line one as a block fence.
Only a condition prints inline, since the engine trims its text, and a listener's or a parameter's script runs as written and would gain the leading space.
Export writes `language` and the code on the `bpmn:conditionExpression` or `bpmn:condition`, plus `operaton:resource` for a loaded script.
A scripted flow takes its trimmed code, or the path of a loaded script, as its `name`, as a UEL flow takes its body, and the importer compares a flow's `name` with the same label.

The importer refuses an empty `language`, which `ScriptUtil.getScript` refuses to deploy.
A language outside the shape of a fence tag (a letter followed by characters other than whitespace and backticks), such as `${day<3}`, is refused in every script slot, since no known script engine has such a name.
It refuses an empty script without a path, since `ScriptCondition.evaluate` fails on the null it returns.
A fence opens with three or more backticks and closes at the first run of exactly that many, so a body holding a run of any other length fits inside it.
The printer writes each script in the shortest fence of three or more backticks whose length occurs as no run in the body, in every script slot.
A body ending in a backtick is refused in every script slot, since the closing run would join it whatever the fence's length.
A path with a scheme the engine cannot load is refused as in every script slot.
A language outside the known tags is carried with the `carriedAsWritten` warning in every script slot, and the printed fence draws the unsupported-tag warning.
A body that opens with `${` is carried verbatim inside the fence, since the engine evaluates it to the script source in both documents alike.
A `language` on a completion condition drops with a warning, since the engine evaluates that text as an expression alone.

An empty script condition is a validator error (`this condition's script is empty`), since Operaton fails the run whenever it evaluates it.
The boolean and variable checks skip a script.
Two conditional starts collide when their trimmed texts match, a script's code included and whatever its language, since the engine keys a conditional start's subscription by that text.
The editor highlights the code of an inline fence in its language and matches the tag in any case.

### Consequences

- Good, because a model that routes by groovy or JavaScript conditions imports, rebuilds and deploys, in a flow and in every conditional event.
- Good, because a script condition shares the fence and the loaded form of every other script, so the tags, the aliases, the case rule and the unknown-tag warning apply unchanged.
- Good, because the expression tree holds JUEL alone, so its checks, its hover and its printer stay as they are.
- Good, because the rebuild resolves the same script engine as the source in every script slot.
- Bad, because a script is always the whole condition, so a test that mixes a script with an expression is written inside the script.
- Bad, because the editor and the validator check a script for emptiness alone.
  A script error or a missing script engine shows up when the engine first evaluates the condition.

### Confirmation

`tests/golden/script-conditions.bpmnscript` and `tests/golden/script-conditions.bpmn` freeze a one-line and a multi-line script condition, a `while` with a script exit and an awaited script condition.
`tests/script-conditions.round-trip.test.ts` takes the corpus shapes through every hop, and `tests/e2e/script-conditions.test.ts` deploys originals and rebuilds to a real engine and compares the routes they take.
The parsing table in `packages/language/test/parsing.test.ts` holds a row per condition position and form, and the validator table in `packages/language/test/validating.test.ts` a row per diagnostic.
The importer tables in `packages/transform/test/xml-to-ir.test.ts` hold a row per slot, per refusal and per alias.
`packages/transform/test/ir-to-dsl.test.ts`, `packages/transform/test/ast-to-ir.test.ts` and `packages/transform/test/ir-to-xml.test.ts` pin the printed, compiled and exported forms, and `packages/extension/test/injection-grammar.test.ts` the highlighting of an inline fence.
The fence length tests in `packages/language/test/vocabulary-sync.test.ts` hold the lexer, the Monarch grammar and `splitFencedScript` to one closing rule, `injection-grammar.test.ts` holds the highlighting to it, the shortest-fence table in `ir-to-dsl.test.ts` pins the fence the printer picks, and `tests/script-fences.round-trip.test.ts` takes bodies holding runs of three, four and five backticks through every hop.

## More Information

The grammar is `ConditionValue` in `packages/language/src/bpmn-script.langium`, the payload reader `conditionPayloadOf` in `packages/language/src/paren-items.ts`, and the check `checkScriptLiteral` in `packages/language/src/bpmn-script-validator.ts`.
The import is `readScriptCondition` and `checkScriptLanguage` in `packages/transform/src/xml-to-ir.ts`, the lowering `conditionValueOf` in `packages/transform/src/ast-to-ir.ts`, the printer `renderConditionValue` in `packages/transform/src/ir-to-dsl.ts`, and the export `conditionExpression` and `conditionLabel` in `packages/transform/src/ir-to-xml.ts`.
The comparison keys a condition through `conditionKey` in `tests/helpers/normalize-ir.ts`.
The parts of ADR-0012 and ADR-0032 that this design changes are updated in place.
