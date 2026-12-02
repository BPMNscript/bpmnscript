---
status: accepted
date: 2026-09-10
decision-makers: Marlon Kranz
---

# Forms and field injection

## Context and Problem Statement

Three Operaton surfaces attach to an element this language already models rather than to a new BPMN construct.
A service task, a send task, a business rule task, and both listener kinds can carry Operaton fields: name and value pairs injected into the Java bean the class or delegate binding instantiates.
A user task and a start event can each carry a form key or a form reference by id and version.
A form field carries four things beyond its id, type, label and default: a validation list, an enum's values, a date pattern, and a property list, read by `DefaultFormHandler.parseValidation`, `DefaultFormHandler.parseProperties`, and `FormTypes.parseFormPropertyType`.
One field of a form can also be the one that holds the business key, which `DefaultFormHandler` reads off the `businessKey` attribute of the `formData` element.
None of the three needs a new flow node or a new statement keyword.
Each needs a place inside a member block or a settings list an element already has.

What is open for a field is where that place is, since Operaton's moddle schema admits one almost anywhere `extensionElements` can appear while its parser reads one off only a narrow set of bindings.
`IoParameter` already spells `input greeting = "hello"` and `output result = "${x}"` inside the brace block a service-task-like statement opens, and a field is the same shape: a name, an `=`, and a value that is either a literal or a raw expression.
A field also has two XML slots for the same runtime value, `stringValue` as an attribute and `<operaton:expression>` as a child, and the surface has to pick one spelling rather than grow a second vocabulary for a distinction no author can act on.

What is open for a form reference is which elements get it and what has to go with it: the parser refuses to deploy a form reference with no binding or one beside a form key, and it reads a start form off the process's default start alone.
What is open for a form field is where its four parts and the business key mark go, and what the import does with a shape the engine deploys but this surface cannot check.

## Decision Drivers

- Every reserved keyword is a name an author permanently loses.
- Operaton's own parser decides what is legal, not what its schema merely allows to be written.
- The one bracket shape of ADR-0011: scalar settings in the parens, structured members in the braces.
- An illegal combination should be unrepresentable in the IR's type rather than merely checked for, continuing the convention ADR-0021 set for engine attributes generally.
- A closed set of constraint names the validator can check.
- The import contract commits this tool to refusing what the engine refuses and warning on what changes, never dropping in silence something that would change what the engine does (ADR-0012).

## Considered Options

- Reuse `IoParameter` as a third direction, `field`: it already parses any identifier in the direction position, so a direction costs no grammar rule and no reserved word and inherits the duplicate-key check, the highlighting, and the completion, at the price of one rule carrying two kinds of member.
- A dedicated `FieldInjection` rule: the rule name alone would say what a member is, but `field` becomes a word an author permanently loses, and the placement and value rules are the same whichever rule carries them.
- A nested `fields { }` sub-block: it collects an element's fields under one head, but nests a second member-block shape inside the first, where `input` and `output` already repeat with none.
- Two DSL spellings, one for `stringValue` and one for `<operaton:expression>`: the slot the exporter writes would be visible in the source, but the two slots behave identically until the value reads `${...}`, which the single spelling already tells apart, and choosing between them requires knowing Operaton's XML.
- `formKey` and `formRef` on a user task and on every start of the process body, from one key list: both ways of naming a form are written the same way wherever a form is read, and the validator, printer, compiler and importer share one set of rules for the pair, at the price of a start form on a start the engine never opens.
- Both keys on a user task and on the process's default start only: every form reference written would be shown, but a document with a form reference on a second start would refuse or lose it, and the default start is a fact the engine decides from the other starts.
- Both keys on a user task only: the two ways of naming a form sit in one place, at the price of a start form that a Modeler-drawn process carries and this surface cannot express.
- The business key as a `businessKey: true` setting in the field's parens, like `required: true`: it reads as a flag on the field that holds the key and follows the one bracket shape, at the price of a rule that at most one field of a form carries it.
- The business key as a key on the form block, naming the field: the form would hold the one fact, but a name that matches no field would be a second reference to check, where a flag on the field cannot dangle.
- Constraints as settings in the field's parens, values and properties as members of its braces: it is the one bracket shape, so a reader derives a field's spelling from any other element, at the price of two member shapes under one block.
- Constraints as member lines beside the values: a field would have one member list and no parens, but `required` on its own line reads as a part the field is built from rather than a rule it is checked under.
- A nested `validation { }` block inside the field: it mirrors the XML, and nests a second block shape inside a field, the cost a `fields { }` block was already refused for.
- `enum` and `property` as soft words rather than keywords: `var enum: string`, a step named `property`, and every existing file stay legal, and an enum value cannot be named by a reserved word, the limit a field id and a parameter name already have.
- Constraints in the IR as an ordered list rather than flat named fields: the engine's validation order survives the round trip with one map per direction, where flat fields lose the XML order and need a plumbing site per name per direction.
- A fixed `validator:` key rather than an open key set: an unknown name is a diagnostic here instead of a failed deployment there, and a validator registered under its own engine name is written `validator: "<class>"` instead.

## Decision Outcome

The three rest on the same kind of evidence: what Operaton's own parser reads off an element, not what its schema merely permits to be written there.
Field injection reuses `IoParameter` as a direction, `formKey` and `formRef` sit on a user task and on every start of the process body with a binding required for a reference, and a form field takes constraints and the business key mark in its parens and members in its braces with every word soft, an ordered constraint list, and a closed key set.
On the process's other starts the binding and single-form rules give way to the warning that the form is never shown, and the compiler writes the reference as authored, since Operaton parses a form on the initial start alone.

`field greeting = "hello"` sits beside `input` and `output` inside the same member block a service task, a send task, and a business rule task open, and inside a listener's own block too.
`IoParameter` already parses `direction=ID name=ID '=' value=IoValue` for any identifier in the direction position, so the grammar accepts `field` with no new rule at all, and it is the validator, not the parser, that checks which directions a given owner allows.
A fourth direction, `property`, joins the three the same way.
The one grammar edit this decision needs is the brace block a listener gains.

That brace block is forced, not chosen, once a field needs to repeat.
Spelling it as a setting instead, `service S(field: "greeting=hello")`, hits two limits the settings surface already has: `checkDuplicateKeys` rejects a repeated setting key, and a setting's value is typed as an expression, which admits no map literal that could hold several named fields at once.
A member block, where `params+=IoParameter*` already repeats freely, is the only surface with room for more than one.
Operaton hands a field list to a class-bound and a delegate-expression-bound listener of either kind exactly as it does to a service task, so `on <event>(...) { }` takes the same rule the task's own block uses.
A field is none of the three things a listener's block still refuses to nest: it is not a form, not an input or output parameter, and not a nested listener (ADR-0020).

A field's value has one DSL spelling regardless of which of Operaton's two XML slots it lowers to: a quoted string lowers to the `stringValue` attribute and a `"${...}"` raw expression to an `<operaton:expression>` child.
The moddle already normalizes an `expression` attribute into a child element on its own, so a normalizing round trip is not new here.
A field keeps its slot through the round trip.
A `stringValue` or an `operaton:string` that opens with `${` or `#{` is text Operaton injects as written, so the IR marks the field `literal`, the printer writes it with the escape of ADR-0032, `field template = "\${orderId}"`, and the compiler reads that back as the same literal.
An `operaton:expression` child whose text holds no `${`, no `#{` and no backslash evaluates to that text, since JUEL returns such text unchanged, so the import carries it as a literal with a `rewritten` warning, and the delegate reads the same value.
A shell task is the exception: its behaviour casts every field to a fixed value, so Operaton fails the deployment on an expression field there, and the import refuses it.
An evaluated field without a DSL spelling stays a drop with a warning that the engine reads it.
That is text opening with neither opener and holding a template later, such as `Hello ${name}`, or holding a backslash, and a template with whitespace before its opener, as a pretty-printer indents it.

Where a field is legal follows the engine, not the schema.
`BpmnParse.parseServiceTaskLike` hands `parseFieldDeclarations` to `ClassDelegateActivityBehavior`, to `ServiceTaskDelegateExpressionActivityBehavior`, and to the mail and shell behaviours it instantiates itself.
Nothing else takes one.
`ServiceTaskExpressionActivityBehavior` is built from an expression and a result variable with no field list, and `parseExternalServiceTask` is never handed one either.
`parseExecutionListener` and `parseTaskListener` repeat the identical split for both listener kinds, neither of which binds a built-in type.
`parseIntermediateThrowEvent` and `parseEndEvents` hand a thrown message's definition to `parseServiceTaskLike` as well, so `throw message` and `emit message` bound with `class` or `delegate` take `field` lines in their braces, and the compiler writes them on the message event definition.

`formKey` and `formRef` are one key list, `FORM_REFERENCE_KEYS` in `vocabulary.ts`, that a user task and a start event both take.
`start Received(formKey: "embedded:app:forms/start.html")` and `start Received(formRef: "claim", binding: latest)` are written as a user task writes them, and a start's form reference prints after its label keys and before its initiator.
A start that carries one is never elided on print, since the reference is content.
The engine reads a start form through `BpmnParse.parseStartFormHandlers`, and only for the start that `selectInitial` picks, the plain or timer start, or the process's only start.
A form reference or a `form` block on another start of the process body is therefore legal and draws the existing warning that the start form is never shown, a start nested in a sub-process draws an error as its `form` block does, and the import keeps the rule at the same place.
It carries the form reference of every start of the process scope, refuses an invalid pair only on the initial start, and drops an invalid pair on any other start, and any form reference on a nested start, with a warning, since the engine never parses it there.
A `formRef` requires a binding because `BpmnParse.parseFormDefinition` calls `addError` when `formKey` and `formRef` are both present on one element, and again when `formRef` carries a binding that is absent or outside `latest`, `deployment`, and `version`.
The IR carries a form reference as a key and a binding with the binding required, which is what makes the invalid state unrepresentable rather than merely refused later, and both hops report it: when Operaton itself refuses to deploy a shape, the importer refuses it too rather than carrying something that would never run.

The business key is a flag on the field that holds it, `businessKey: true` in the field's parens beside the constraints, and it lowers to the `businessKey` attribute of the `operaton:formData` element, which names that field's id.
The value is the literal `true`, as `required: true` is, and at most one field of a form carries it, since the attribute holds one id.
The importer sets the flag on the field the attribute names.
An attribute naming no field of the form is dropped with a warning that carries no `engineReads`, since `DefaultFormHandler` only compares the stored key with each field id and no engine code or API reads it back, so the rebuilt document runs the same.

A form field reads `id: type "label" = default (settings) { members }`, which is the bracket shape of ADR-0011 applied at no grammar cost.
The grammar's type rule is `VarType | ID`, so `enum` costs no keyword, and the validator holds the word to the five types the engine registers.
Constraints are written in the order the engine validates them, and the IR keeps that order as a list keyed by a closed name union rather than as flat named fields.
That key set stays closed even though `customFormTypes` and `customFormFieldValidators` can register more: engine configuration is something this surface cannot see, so a name registered there is indistinguishable from a typo, and `validator` with a class name reaches a custom validator anyway.

### Consequences

- Good, because no word is reserved by any of the three.
  `field`, `property`, `enum` and the form-field setting keys stay ordinary identifiers, and `formRef` is one more setting key rather than a keyword.
  A start event takes the keys a user task takes, so one list and one set of checks serve both.
- Good, because a field and a property reuse the io-parameter machinery already built for `input` and `output`: the duplicate-key check, the highlighting, and the completion all extend to them for free.
- Good, because the illegal states are unrepresentable rather than merely checked.
  A field has no binding-key slot to sit in on an expression, a topic, or a decision binding, a form reference with no binding cannot be constructed in the IR at all, and an illegal constraint name is a type error.
- Good, because a document Operaton itself refuses to deploy is refused on import, and a field the engine would deploy and then fail on every submission or render is a diagnostic naming the fix.
  A Modeler-drawn form carrying any of the four parts imports, prints, and recompiles to the same IR.
- Bad, because a listener's brace block now holds two kinds of member under the same grammar rule, an io parameter and a field, so a reader has to check the direction word rather than the rule name to know which one they are looking at.
  A form field's braces hold two member shapes told apart at the third token for the same reason.
- Bad, because the field-placement rule and the default-start rule are facts about what Operaton's parser reads, so they have to be documented rather than discovered from the moddle alone.
- Bad, because a start form reference on a start other than the default is legal and has no effect, so the validator warns instead of refusing it, and a form reference of such a start that fails the engine's pair rule is dropped on import.
- Bad, because a constraint the engine deploys on the wrong type is carried on import with a warning, so the printed script does not compile until the author moves it.

### Confirmation

The `forms` golden pair under `tests/golden` compiles to the exact `operaton:formField` shape, imports back with no warning, and prints to source that re-desugars to the same IR, and its suite asserts the complete `FormField[]` of both forms at every hop.
The validator table in `packages/language/test/validating.test.ts` pins each diagnostic, including the start form reference rules and the one-business-key-per-form rule, and the import tables in `packages/transform/test/xml-to-ir.test.ts` pin each refusal, drop, carry, and rewrite, including the start form reference on the initial and on a later start and the `businessKey` flag.

## More Information

Related decisions: ADR-0008 (the Operaton moddle extension fork, which carries the `Properties`, `Property`, `Validation`, and `Constraint` types).
ADR-0012 (the honest import contract behind every refusal and warning here).
ADR-0017 (the binding keys a field rides, and the `property` direction shared with an external task).
ADR-0020 (the listener surface whose brace block holds a field beside its bindings).
ADR-0021 (engine attributes as named IR fields, the typing rule a field, a form reference, and the constraint name union all follow).
