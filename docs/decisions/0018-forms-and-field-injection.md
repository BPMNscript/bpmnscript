---
status: accepted
date: 2026-12-02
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

The form of a user task and of the process's initial start reads a second shape beside `operaton:formData`: `DefaultFormHandler.parseFormProperties` parses each `operaton:formProperty` into a list of its own.
A form property has a required `id`, a `name` read as plain text, and an optional type, since `FormTypes.parseFormPropertyType` allows a form property without one.
It carries the flags `required`, `readable` and `writable`, a `variable` read as text, and an `expression` and a `default` read as expressions.
An `enum` property lists its values as `operaton:value` children, and a `date` property takes a `datePattern`.
`FormPropertyHandler` leaves an unreadable property out of the form data, refuses a submitted value for an unwritable one, and refuses a submission without a required one that has no default.
On a submission that leaves a property out, it writes the property's default to its variable, even when the property is not writable.
It reads and writes the value through the variable `variable` refers to, or the one its id refers to, unless only `expression` is set, and then through that expression.
`BpmnParse.parseBooleanAttribute` reads a flag as one of `true`, `enabled`, `on`, `active`, `yes`, `false`, `disabled`, `off`, `inactive` and `no`, case-sensitively, and fails the deployment on any other text.
What is open for a form property is how the script writes it beside a form field, and what the import does with the engine's other flag spellings.

An `operaton:property` on a form field or an external task may also carry no `value`.
`DefaultFormHandler` and `BpmnParseUtil.parseOperatonExtensionProperties` store that entry with a `null` value, which differs from an entry holding the empty text.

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
- Form properties in a `form properties { }` block beside `form { }`, each written in the form field shape with the engine's keys in its parens: a reader who knows a form field reads a form property, at the price of a second form block on one element.
- Convert each `operaton:formProperty` to an `operaton:formField` on import: one form shape would remain, but the rebuilt form would run differently, since form data has no `readable`, `writable`, `variable` or `expression` and a field reads and writes the variable its id refers to.
- Carry a flag's spelling as written: the engine reads the ten spellings as two values, so a carried spelling would be a second form for one value.
- `datePattern:` as a form property's key: `pattern` is the key a form field uses for the same attribute.
- `property k = ""` for an entry without a value: the engine stores the empty text as a different entry.

## Decision Outcome

The three rest on the same kind of evidence: what Operaton's own parser reads off an element, not what its schema merely permits to be written there.
Field injection reuses `IoParameter` as a direction, `formKey` and `formRef` sit on a user task and on every start of the process body with a binding required for a reference, and a form field takes constraints and the business key mark in its parens and members in its braces with every word soft, an ordered constraint list, and a closed key set.
Form properties take a `form properties` block of their own in the form field shape, and a `property` line takes `null` for an entry without a value.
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
A `stringValue` or an `operaton:string` that holds `${` or `#{` anywhere is text Operaton injects as written, so the IR marks the field `literal`, the printer writes it with a backslash before every opener (ADR-0032), `field template = "\${orderId}"` or `field note = "Total \${x} due"`, and the compiler reads that back as the same literal.
A field value with an unescaped opener anywhere, `field subject = "Hello ${name}"`, is the other slot: the compiler writes it as an `operaton:expression`, which `BpmnParse.parseFieldDeclaration` hands to `createExpression`, and Operaton evaluates the composite to one string on each invocation, leading whitespace included.
A value that mixes escaped and unescaped openers, `"\${a} and ${b}"`, is that same expression, written with the backslash kept, since the engine reads the whole text as one template and only the backslash keeps the first opener as text.
The compiler writes `literal` only when every opener of the value is escaped.
The shell exception below applies to it as well.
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

A `property` line takes `null` as its value, on a form field and on an external task alike, for an entry the document writes without a `value`.
The IR's `ExtensionProperty.value` is absent for it, the export writes no `value`, and an entry without a key drops with a warning that the engine reads it.

Form properties go in a `form properties { }` block, which a user task and a start take beside or instead of a `form { }` block, one of each at most.
`properties` is a soft word after `form`, and any other word there is an error.
The block takes the hosts and the start rules of a `form` block, so it draws the never-shown warning on a start other than the default one.
A form property reads as a form field does, `id: type "name" = default (settings) { values }`, where the label is the property's `name` and the default its `default` expression.
The type is a form field type or `any`, which writes no `type`, since `any` is the script's word for a value of no fixed type.
The parens take `required`, `readable` and `writable` as `true` or `false`, `variable` as a quoted name or a bare word, `expression` as a quoted string or a template, and `pattern` on a `date` property.
The braces take value lines on an `enum` property and nothing else, and form property ids are unique within the block.
The validator checks each block on its own, so a form field and a form property may share an id.
A form property declares the variable its `variable` setting refers to, else the one its id does, and an untyped one declares it as `any`, since `FormPropertyHandler.submitFormProperty` writes the submitted value whatever the type.

The IR carries the list as `formProperties` on a `UserTask` and a `StartEvent`, each a `FormProperty` whose absent fields are the attributes the document leaves out.
The importer reads `operaton:formProperty` on a user task and on the process's initial start, where the engine parses it, and drops it with a warning on any other element.
It writes an id the plain form cannot spell, such as a keyword, in backticks.
It refuses an id with a line break, which backticks cannot carry, since the id keys the value in the form data.
It also refuses a type the engine does not register, and a flag outside the ten spellings, which the engine refuses to deploy.
A flag in one of the other eight spellings, such as `yes` or `off`, imports as `true` or `false` with a `rewritten` warning per attribute.
A `datePattern` on a property of another type than `date`, and values on a property of another type than `enum`, drop with a warning, since the engine reads neither there.
The export writes the form properties after the `operaton:formData` block, each flag as `true` or `false`.

### Consequences

- Good, because no word is reserved by any of the three.
  `field`, `property`, `properties`, `enum` and the form-field setting keys stay ordinary identifiers, and `formRef` is one more setting key rather than a keyword.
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
- Good, because a form built from form properties imports, prints and rebuilds to the same `operaton:formProperty` list, so the rebuilt form reads, refuses, requires and defaults the same values.
- Bad, because one element can carry two form blocks, and a reader has to check the word after `form` to know which element a field compiles to.

### Confirmation

The `forms` golden pair under `tests/golden` compiles to the exact `operaton:formField` shape, imports back with no warning, and prints to source that re-desugars to the same IR, and its suite asserts the complete `FormField[]` of both forms at every hop.
The validator table in `packages/language/test/validating.test.ts` pins each diagnostic, including the start form reference rules and the one-business-key-per-form rule, and the import tables in `packages/transform/test/xml-to-ir.test.ts` pin each refusal, drop, carry, and rewrite, including the start form reference on the initial and on a later start and the `businessKey` flag.
The form properties table in `packages/language/test/validating.test.ts` pins each setting rule, the host and block-count rules and the unknown form word, and its `null` rows pin the value on a form field and an external task.
`packages/transform/test/xml-to-ir.test.ts`, `ast-to-ir.test.ts`, `ir-to-xml.test.ts` and `ir-to-dsl.test.ts` pin the import with its flag rewrites, the compiled list, the written `operaton:formProperty` after the form data, and the printed block.
`tests/form-properties.round-trip.test.ts` takes form properties on a user task and on the initial start through every hop, and `tests/e2e/flow-listeners-and-forms.test.ts` submits the original's and the rebuild's forms on a real engine and compares the writable, required, default, enum and variable rules.

## More Information

Operaton behaviour for form properties was read from `DefaultFormHandler.parseFormProperties`, `FormTypes.parseFormPropertyType`, `FormPropertyHandler` and `BpmnParse.parseBooleanAttribute`.

Related decisions: ADR-0008 (the Operaton moddle extension fork, which carries the `Properties`, `Property`, `Validation`, and `Constraint` types).
ADR-0012 (the honest import contract behind every refusal and warning here).
ADR-0017 (the binding keys a field rides, and the `property` direction shared with an external task).
ADR-0020 (the listener surface whose brace block holds a field beside its bindings).
ADR-0021 (engine attributes as named IR fields, the typing rule a field, a form reference, and the constraint name union all follow).
