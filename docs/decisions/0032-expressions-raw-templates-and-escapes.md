---
status: accepted
date: 2026-09-14
decision-makers: Marlon Kranz
---

# Expressions: raw templates, escapes, and what is lowered as EL

## Context and Problem Statement

A quoted string whose body opens with `${` or `#{` is a raw template, the escape hatch for an expression outside the JUEL subset the grammar spells bare.
Its body reaches the engine as expression text, so the reader that unquotes the token and the printer that quotes it back have to be exact inverses, or a compile and a decompile change what the engine evaluates.
Imported documents carry both openers, and a quoted body may hold a quote, a backslash or a line break.
How is a raw template read, printed and nested, and how does a structured slot print a body that opens with either opener?

## Decision Drivers

- The printer's quoting and the reader's unquoting have to be exact inverses, or every round trip changes the text.
- Operaton reads `${` and `#{` the same way, in `Scanner.isEvalStart` and everywhere above it, so a raw template keeps either opener and a structured slot may spell the body with the one the grammar writes bare.
- A condition, a count or an error mapping that stays in the JUEL subset should read as DSL in the editor, with type checks and hover, whichever opener the source used.
- A backslash has no meaning outside a string literal in JUEL, where `Scanner.nextEval` refuses one as an invalid character.
- A message name the engine evaluates is a shape [ADR-0012](0012-honest-bpmn-import.md) carries rather than refuses.

## Considered Options

- Read a raw template with the string escapes, accept either opener, print a raw template back as written and print a structured slot bare whenever its body is one template inside the JUEL subset, which makes one escaper the inverse of one reader and gives the editor DSL wherever it can check it.
- Print every structured slot body as a quoted raw template with its opener: the text comes back as it was, but the editor gives a `#{` condition or cardinality no type checks and no hover, and the validator reads it as an opaque string.
- Read the token verbatim, unescape at each consumption point, and rewrite `#{` to `${` in every quoted body, which spreads the inverse over every consumption point and changes the text of a raw template the engine evaluates identically either way.
- Read the token verbatim and stop the printer from escaping, which loses a quote, a backslash or a line break inside a body on the way back out.
- Lex a quoted string with an opener anywhere as a raw template in every slot, which would make `"Hello ${name}"` mean what an author of Camunda models expects, but turns a process label or a version tag holding `${` into an error and adds a backslash to printed text that never needed one.
- A marker for a field value with text around a template, `field subject = template "Hello ${name}"`, which needs no lexer rule but adds a second value form for what the engine evaluates the same way.

## Decision Outcome

Chosen option: read a raw template with the string escapes, accept either opener, print a raw template back as written and print a structured slot bare whenever its body is one template inside the JUEL subset, because it makes one escaper the inverse of one reader and gives the editor DSL wherever it can check it.

`BpmnScriptValueConverter` converts a `RAW_TEMPLATE` token with `ValueConverter.convertString`, the routine `STRING` goes through, so `RawExpr.raw` holds the unquoted body with `\"`, `\\`, `\n`, `\r` and `\t` resolved.
One escaper in `packages/transform/src/juel.ts` maps those five back, and both `quote()` and `renderRawFallback` print through it.
Moving a slot from `quote()` to `quoteLiteral()` is a behaviour change rather than a refactor, and needs a decision of its own: settings still on `quote()`, such as a topic or a decision reference, can legitimately hold an expression in Operaton, so reclassifying one changes what a recompiled document runs.
The terminal opens on `${` or `#{`.
`renderExpression` returns a top-level raw template verbatim, and `renderRawFallback` prints a raw body with the opener it was read with.
A raw template nested under an operator splices its body in parentheses, `!"${x}"` rendering `${!(x)}`, since JUEL has no `${` token inside an expression and `JuelExpressionManager.createValueExpression` rejects `${${x}}` at deployment.
A composite raw template such as `"${a} and ${b}"` has no one body to splice, and the validator refuses it under an operator.
A structured slot (a flow or event condition, a loop count or completion condition, an error mapping) prints bare when its body is one `${...}` or `#{...}` template inside the JUEL subset.
A flow condition and a conditional event's condition take a fence in place of the expression as well, which the engine runs in the script engine of its tag and never reads as EL ([ADR-0038](0038-script-conditions.md)).
The import rebuilds a `#{` body with `${` and says so with a `rewritten` warning, since the engine reads both openers the same way.
A raw-template slot keeps either opener verbatim.
A body with an opener anywhere else prints as a quoted raw template, so the rebuilt document holds the text the source held.
A composite condition such as `${a}=="ok"` prints verbatim for the same reason, since wrapping it again would change what the engine evaluates.
Only a body with no opener at all is wrapped in `${...}`.
A variable read only inside a quoted body is not declared, since the printer does not parse it.
A prose value that happens to open with either opener, a label, a map key, a form value, goes through `quoteLiteral()`, which puts a backslash before it, `"\${..."`, so the value lexes as `STRING` and reads back byte for byte.
A slot the engine reads as plain text, such as the process header's label, documentation and version tag or an error or escalation code, keeps an opener as text wherever it stands, a leading one included, and draws no diagnostic.
An error declaration's `message` is a slot the engine evaluates: `ErrorEndEventActivityBehavior` resolves it against the throwing execution, so a `${reason}` in it reads a variable.
The compiler writes it as the source holds it, and a `\${` stays in the written text as the engine's escape for an opener that is text.
The printer writes an imported message unescaped, so a `${reason}` in the original comes back as `message: "${reason}"` and still evaluates.
The terminal opens only on a leading opener, so a string with an opener further in lexes as `STRING`, and each slot decides whether it is text or the composite template the engine evaluates.
A field value, which the engine evaluates, reads a string with an unescaped opener anywhere as the template (`"Hello ${name}"`), the rule Operaton applies to every attribute it evaluates, and reads a string whose every opener is escaped, `\${`, as text.
A value that mixes the two is one expression, so `"\${a} and ${b}"` reaches the engine with the backslash kept, where it keeps the first opener as text.
The printer writes a field it must keep as text with a backslash before every opener, since `quoteAsText` is the inverse of that read.
An injected field Operaton reads as text prints the same way, so `field template = "\${orderId}"` and `field note = "Total \${x} due"` compile to a `stringValue` the engine injects as written ([ADR-0018](0018-forms-and-field-injection.md)).
The importer carries a message or signal name opening with `${` as written, since `BpmnParse.parseMessages` and `BpmnParse.parseSignals` evaluate every name through `createExpression` and the shape deploys.
A message start keeps its refusal, since the engine rejects an expression there.

### Consequences

- Good, because printing and re-parsing a raw template gives back the same text, with a quote, a backslash or a line break inside.
- Good, because a Camunda-authored `#{...}` expression imports, compiles and deploys in every position the surface has, and in a structured slot it reads as DSL with type checks and hover.
- Good, because an expression name on a message end, emit, handler start or signal imports instead of refusing a document the engine deploys.
- Bad, because a backslash inside a raw template is an escape, so `\"` reaches the engine as one character.
  An author who wants the engine to see a backslash writes two.
- Bad, because a `#{...}` body in a structured slot is rebuilt with `${`, so the rebuilt document differs from the source in the opener, which the `rewritten` warning reports.
- Good, because a field value with text around a template, such as `"Hello ${name}"`, compiles to the expression the engine evaluates, and a process label that holds `${` stays text with no escape.
- Bad, because the same quoted string means text in one slot and a template in another, so an author has to know which kind a slot is.
- Bad, because a composite body or one outside the JUEL subset still prints as a quoted raw template, which the editor gives no type checks and no hover, and the validator reads as an opaque string.

### Confirmation

The `renderExpression` table in `packages/language/test/parsing.test.ts` pins the converter's read, both openers and the nested splice, and `packages/transform/test/juel.test.ts` re-parses every printed raw fallback through the grammar and asserts the body it reads back.
`packages/transform/test/ir-to-dsl.test.ts` pins the escaped enum value, the `#{` priority and form default, the table of structured slots that print bare or keep the text, the composite conditions that rebuild unchanged, and the absence of a declaration for a variable read only inside a printed `#{...}` body.
`packages/transform/test/named-handlers-and-field-templates.test.ts` pins a field value with text around a template, both openers, the escaped opener and the print of each, and `tests/template-fields.round-trip.test.ts` round-trips them.
`packages/transform/test/xml-to-ir.test.ts` pins the refused expression name on a message start, and its table of condition bodies across the four slots pins which composites import and which are refused.
