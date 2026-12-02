---
status: accepted
date: 2026-07-18
decision-makers: Marlon Kranz
---

# Event trigger payloads in one paren slot

## Context and Problem Statement

The event layer's `on` handler already hosts two trigger kinds, error and escalation, sharing one payload shape: an optional code string and an optional parenthesized binding list.
Four more trigger kinds join the same `on` surface, message, signal, timer, and conditional, and between them they need three payload shapes the existing rule does not have.
Message and signal carry a name string, structurally identical to error/escalation's code.
Timer carries something different: a word choosing which of BPMN's three timer forms applies, followed by a time expression.
Conditional carries a boolean expression, which wants the same parenthesized slot error/escalation already use for bindings, but for an unrelated purpose: a condition, not a catch parameter.

Fitting three payload shapes into one handler surface, without forking `on` into a separate grammar rule per trigger kind and without reserving a new keyword for each shape, is the central question this decision resolves.
Two narrower questions ride along with it: how a timer's payload text becomes one of BPMN's three timer definition kinds without picking the wrong one unnoticed, and how much of BPMN's conditional-evaluation narrowing the surface should expose given that the DSL's audience has no reason to know it exists.

## Decision Drivers

- One `on` handler surface has to host all six trigger kinds without forking into six grammar rules or growing a reserved word for every new payload shape, and the soft-word design already in place for trigger names should not be reopened to make room for new payloads.
- A condition is a real expression, not a string.
  It needs the same round-trip and variable-participation guarantees the language's `if` conditions already have, not a demotion to opaque text that a validator, a symbol table, or a highlighter cannot see inside.
- A timer's payload must resolve to exactly one of BPMN's three time-definition kinds.
  Because a wrong resolution changes what the engine schedules, not just how the text reads, guessing the kind from the value's shape is a real correctness risk, not a cosmetic one.
- Message and signal need something for the engine to key its subscriptions on, and BPMN keeps that identity in root elements the same way it already does for error and escalation codes, so whatever the surface settles on must not reintroduce the declare-before-use boilerplate the language otherwise avoids.
- Camunda's conditional-evaluation narrowing attributes change when a condition is checked, so a surface that cannot express them would turn a silent drop on import into a behavior change.

## Considered Options

- One paren slot holding either a binding list or a condition, disambiguated structurally, which needs no new word and keeps the parameter-list reading the binding shape was built for.
- A binding-marker keyword freeing the parens for bindings only, writing them after a marker such as `as (...)`, which spends a new reserved word on a collision structural lookahead already dissolves for free and breaks the parameter-list reading (`on error(X, code: c, message: m)`, read like `catch (Exception e)`) that motivated the binding shape in the first place.
- A string-wrapped condition, written as a quoted literal instead of a real expression, which reads worse than the language's own `if (...)` and throws away everything a real expression AST buys, including undeclared-variable checking, type checking, symbol participation, and precise highlighting.
- Reserving `condition` as a keyword to dispatch the parens, which would be a lexer-global reservation, unusable as an ordinary variable name anywhere in a file, for exactly the reason the trigger and binding words already stay soft identifiers.
- Timer particles, a bare string for a duration and the keys `at` and `every` for a date and a cycle, as validated identifiers mapping one-to-one to BPMN's three timer forms, which read as the English they mean and cannot resolve to the wrong form unnoticed.
- A single particle with the timer form inferred from the value's shape, where an ISO date looks like a date and a duration string looks like a duration, which shifts a scheduling decision onto pattern-matching the value's text: a mistyped ISO string, or an expression the engine evaluates at runtime rather than a literal the compiler can inspect, becomes a different timer kind than the one the author meant, with no diagnostic pointing at the mismatch.
- The conditional narrowing attributes as two settings in the condition trigger's parens, `variableName` and `variableEvents`, which keep the engine's names like every other engine setting and need no grammar.
- A list literal for `variableEvents`, which needs a grammar change in the paren items, and whose bare words read as references.
- A member line in the handler's block, which holds what the element is built from, while these two settings change when the engine checks the trigger.
- DSL-only names such as `on:` and `when:`, which add a second vocabulary to learn and map.
- A fourth payload shape for the narrowing, which spends new grammar on two values.
- Deferring the attributes and refusing them on import, which turns every document that carries them into one the language cannot read.
- Dropping them on import without a word, which leaves the imported process re-checking its condition on every variable change instead of the one the original author scoped it to.
- Message and signal roots derived from usage, keyed by name, with no declaration form, since the name is both the root's only data and its key.
- An explicit root declaration mirroring the error message declaration, which generalizes a mechanism that exists only because the error message text has no other source to two triggers for which usage already supplies every property in full.
- A thrown signal's payload in the call step's forms, `in` mappings in the braces and `businessKey` and `async` in the parens, since Operaton reads the payload with the reader it uses for a call activity.
- A payload map in the signal's parens, which gives the language a second syntax for the mappings a `call` already writes.

## Decision Outcome

Chosen: one paren slot disambiguated structurally, timer particles mapping one-to-one with no inference, the conditional narrowing attributes as two settings in the condition trigger's parens, message and signal roots derived from usage, and a thrown signal's payload in the call step's forms.
Each keeps the same principle: spend a new payload shape or a new reserved word only where the alternative loses something the surface cannot get back, whether round-trip fidelity, execution-accurate scheduling, or truthful runtime semantics, and nowhere else.

The parentheses after a trigger word are the settings parens every statement carries, and the code or name, the catch bindings, a condition and the engine settings all sit in them.
Which one an item is gets decided structurally, not by which trigger word precedes it.
An item written `key: value` is a setting, and a catch binding is one, the binding field as its key and the variable as its value: `on error(PAYMENT_FAILED, code: c, message: m)`.
An item with no key is the payload, a code, a quoted name or a condition expression such as `condition(ready)`.
No expression opens with an identifier followed by `:`, since the expression sub-language uses `:` only after the `?` of a conditional, so the parser settles the item's kind before any per-trigger legality is considered, and whether a given trigger may use bindings, a condition, or neither is the kind of position rule the validator already owns for every other soft word.

A timer's payload picks one of BPMN's timer forms, a duration, a fixed date, or a repeating cycle, by how the time string is written: bare it is a duration, `timer("PT1H")`, and under the keys `at` and `every` a date or a cycle, `timer(at: "2026-08-01T09:00:00")`.
The two keys are plain identifiers, checked in position by the validator like every other soft trigger word, not keywords.
A task listener's `timeout` writes the same choice as a word before the string, `after`, `at` or `every`, as in `on timeout after "PT8H"`.

BPMN's conditional event definition can additionally narrow when a condition is re-evaluated, to a named variable or a specific kind of variable change, rather than re-checking on every change.
The narrowing changes when a handler fires, so the surface writes it as two settings in the parens of the condition trigger, after the condition and its documentation: `on Approve: condition(amount > 100, variableName: "amount", variableEvents: "create, update") { ... }`.
The settings stand on every condition trigger, a handler, an `on Host:` boundary, an `await`, a race branch and `start S condition(...)`, and compile to `operaton:variableName` and `operaton:variableEvents` on the conditional event definition.
Operaton evaluates the condition on a variable change only when the variable's name equals `variableName` exactly, untrimmed, and the kind of change (`create`, `update` or `delete`) is in the `variableEvents` set.
An absent name or an absent or empty set matches everything.
An evaluation without a variable change, such as an intermediate catch on arrival or an event-based gateway on entry, ignores both.
A process start evaluates its condition only when the evaluation's variables contain `variableName`, and `variableEvents` plays no part there.

Both values are text, a quoted string or a bare word, and neither is a variable use, so they need no `var` and draw no undeclared-variable warning.
`variableEvents` is one comma-separated string carried as written, in the form `candidateUsers` takes.
The engine splits it at commas except between a `$` or `{` and the next `}`, trims each entry of characters up to U+0020, and adds no entry for a trailing comma.
A leading or doubled comma adds an empty entry.
An entry outside `create`, `update` and `delete`, compared case-sensitively, deploys but never matches.
A list of only such entries leaves no variable change that re-evaluates the condition.
The validator reports such an entry as an error, and so an empty entry, `variableEvents: ""`, `variableName: ""` and a `"${...}"` template as the name.
The validator warns that `variableEvents` has no effect on a process start, and refuses either key on a trigger other than a condition.
A trailing comma and duplicate entries are accepted, since the engine reads them the same way.

The import carries both attributes exactly, under the `operaton:` and the `camunda:` spelling.
It refuses an empty name and an invalid or empty entry, since the script cannot write either, and imports `variableEvents=""` as absent with a `rewritten` warning, since the engine reads the two the same.
The singular `camunda:variableEvent` is an attribute Operaton never reads, so it keeps its not-imported warning.

A message or signal root carries exactly one piece of information the engine cares about: its name, which is also the identity the engine keys its subscriptions and correlations on.
Because the name is both the only data and the natural key, the root is fully derivable from wherever the name is used, whether a handler, a throw, or an emit, with no separate declaration form and no new field on the process's structure, and every use of the same name anywhere in the document resolves to the same root.
This differs from the error and escalation declarations ADR-0023 settles: a code is declared in the process header and named at each of its sites, which gives it a cross-reference and gives its thrown message one place to live, since two throw sites sharing a code might disagree on wording.
A message or signal name has neither need, so no declaration form is introduced for one, and ADR-0023's tooling argument would apply to a message and a signal name too, which is a decision of its own and is not taken here.

A throw of a message may leave the name out, since the engine never reads the reference of a thrown message, and a throw without a name derives no root.
On import, the reference of a thrown message to a nameless root or to no root is not carried and is reported with a warning.

A thrown signal carries a payload, which `BpmnParse.parseSignalEventDefinition` reads off the signal event definition with `parseInputParameter`, the reader of a call activity's `operaton:in`.
The payload therefore takes the call step's forms: `in` mappings in the braces pass variables to the catching side, and `businessKey:` in the parens passes a business key, which a signal start gives the instance it creates.
`async: true` in the parens lets the throwing path continue and delivers the signal to each catch in a job of its own, and leaving it out keeps the delivery synchronous.
`emit signal("Shipped", async: true, businessKey: "${orderId}") { in orderId }` compiles to `operaton:async="true"` and two `operaton:in` children on the definition, and the import reads them back into the same script.
The engine reads nothing back from the catching side, so an `out` mapping on a thrown signal is an error, and so is a mapping on any element other than a `call` and a thrown signal.
`async` and `businessKey` on any other throw are errors, and a catch never carries them, since Operaton reads both only off a thrown signal.

### Consequences

- Good, because none of the four decisions spends a new reserved word: message, signal, timer, and conditional slot into the existing soft-word and paren machinery at zero reservation cost, the same guarantee the error/escalation design already made for the trigger set as a whole.
- Good, because one verb pair, `throw` and `emit`, continues to span every trigger kind that has a throw form at all.
  Signal joins error and escalation under the same rule instead of growing its own vocabulary, so the reader who has learned the rule once for error and escalation does not have to relearn it for signal.
- Good, because the condition payload stays a real, checkable expression rather than an opaque string, so a condition handler gets the same variable checking, symbol participation, and highlighting an `if` statement already gets.
- Good, because a thrown signal's payload is written as a `call` writes its mappings and business key, so the language gains no second mapping syntax.
- Good, because an imported conditional handler fires on exactly the variable changes its original did.
- Bad, because timer's three particles are one more small vocabulary to learn than a single particle would have been, paid once in exchange for a scheduling decision that cannot resolve to the wrong timer kind unnoticed.
