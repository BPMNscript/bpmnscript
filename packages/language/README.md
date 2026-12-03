# @bpmn-script/language

The language reference for BPMNscript, and the Langium package that implements it: grammar, parser, AST, validator, and language server.

The grammar in [`src/bpmn-script.langium`](src/bpmn-script.langium) decides what parses.
[Langium](https://langium.org/) generates the parser, the AST types, and a language server (highlighting, completion, hover, navigation, rename, inline diagnostics) from it.
`npm run build` regenerates that code, and none of it is checked in.
The validator, [`src/bpmn-script-validator.ts`](src/bpmn-script-validator.ts), adds the rules a grammar can't express, such as "a service task needs exactly one binding" or "a variable must be used as its declared type".

The rest of this page teaches the language from the first process to the event layer, then lists the diagnostics and the package's own API and layout.

## A first process

```bpmnscript
process invoice-approval {
  var amount: number

  start ReviewStart
  user ReviewInvoice(assignee: "demo")
  if (amount > 1000) {
    user SeniorApproval(assignee: "manager")
  } else {
    service AutoApprove(class: "com.example.AutoApproveDelegate")
  }
  end Done
}
```

Each `process` block compiles to one `bpmn:process`, and a file holds one or several ([Several processes in one file](#several-processes-in-one-file)).
Steps run top to bottom, so sequence flow is never written: control flow comes from structured statements such as `if`, `while` and `parallel`.
Declarations (`var` and the event codes) go at the top of the body, before the first statement.
`//` starts a line comment and `/* ... */` a block comment.

Every element has the same shape ([ADR-0011](../../docs/decisions/0011-structured-grammar-one-bracket-shape.md)): a keyword, a name, then optional parens holding its settings, then optional braces holding what it is built from.
`user ReviewInvoice(assignee: "demo")` has settings and no braces, and a form, parameters and listeners go in the braces.

## Several processes in one file

A file can hold several `process` blocks, which compile to the executable processes of one `bpmn:definitions`, in file order.
The engine deploys each of them as a definition of its own ([ADR-0036](../../docs/decisions/0036-several-processes-in-one-file.md)).

```bpmnscript
process order {
  start OrderReceived
  call Bill(process: "billing", binding: deployment)
  end OrderDone
}

process billing {
  start InvoiceNeeded
  service SendInvoice(class: "com.example.billing.InvoiceDelegate")
  end InvoiceSent
}
```

A `call` refers to its callee by key and the engine resolves it at run time, so the callee can be a process of this file or of another file of the same deployment.
[Call activities](#call-activities) describes Go to Definition on the key.

Error and escalation declarations belong to the process that writes them, while the compiled file shares the roots: a code two processes use becomes one `bpmn:error`, and a message or signal name two processes use becomes one root.
When the file holds two or more processes, the compiled diagram draws each as a pool of one collaboration, named after the process.
A file of one process has no pool.

The validator refuses what the engine or the schema refuses across the file:

- a process name used twice,
- a step name used in two processes, or equal to a process name, because the compiled file holds one element per id,
- a step or a process named like the generated start or end of another process,
- a process named like an id generated inside another, such as `order_2` beside `order`, or in a reserved id shape, such as `Flow_S_E`, beside another process,
- an `await link` name used twice anywhere in the file,
- two processes that start on one message name.

It also refuses one error code declared with two messages in two processes, or with a message in one and without one in another that throws it, since BPMNscript writes one error root per code.
A process that only catches the code may leave the message out.

## Names and labels

A name is ASCII: a letter or `_`, then letters, digits and `_`, with single hyphens allowed between such runs (`invoice-approval`, never `Review-`).
A name that form cannot spell, such as a keyword or `Task.1`, is written in backticks: `` user `Task.1` ``, `` goto `end` ``.
The backticks are not part of the name, so `` `Review` `` and `Review` are one name, and a backslash takes the next character literally, so `` `a\`b` `` spells ``a`b``.
A step's name becomes its BPMN id, so even in backticks it holds only letters, digits, `_`, `-` and `.`, starting with a letter or `_`.
An event code's name is no id and takes any text on one line: ``error `Payment failed`(code: "PF")``, thrown as ``throw error(`Payment failed`)``.
A `field` or `property` key takes any text in backticks as well: ``property `true` = "yes"``.
So does the variable name in an `input`, `output` or `response` line, in either side of an `in` or `out` mapping, and in a catch binding: ``input `a b` = 1``, ``in `Content-Type` = `a.b` ``, ``on error(code: `a b`)``.
A repetition's element takes backticks too: ``user Approve for each `user` in users``.
An expression has no backtick form to read a variable with ([Variables](#variables)).
A step name is unique within the process, a step can't share the process's id, and a name can't match a pattern the compiler synthesizes ids from, its own or the diagram's `_di`, `BPMNDiagram_`, and `BPMNPlane_` ids ([ADR-0010](../../docs/decisions/0010-deterministic-synthesized-ids.md)).

A step, a call and a sub-process take their diagram name from their id, so `ReviewInvoice` shows as "Review Invoice".
A `label` setting replaces it: `user ReviewInvoice(label: "Review invoice")`.
A `start` and an `end` show a name only when they carry a `label`, and `on`, `throw`, `emit` and `await` take no `label` and show none, except a link event, which shows its link name.
A handler takes a name when a boundary attaches to it: `on error ErrorHandler { }` has the id `ErrorHandler`, and `on ErrorHandler: error { }` attaches to it ([Attaching a handler to one step](#attaching-a-handler-to-one-step)).

`documentation` attaches free-form text to the element, spelled like `label`: `user ReviewInvoice(documentation: "Escalate above 1000.")`.
A value inside an element is documented by a key named for the word that introduces it:

- `conditionDocumentation` on any condition: `if (amount > 1000, conditionDocumentation: "Large amounts need a second look.")`, and the same after `else if`, `while`, `do ... while`, a `parallel` branch's `if`, an `until (...)`, and `start S condition(...)`.
  A condition trigger also takes `variableName` and `variableEvents` ([Narrowing a condition](#narrowing-a-condition)).
- `timerDocumentation` on a timer: `await timer("PT1H", timerDocumentation: "...")`, `on timeout after "PT8H"(class: "a.B", timerDocumentation: "...")`.
- `countDocumentation` and `eachDocumentation` on a repetition: `user R for 3 each line in lines(countDocumentation: "...", eachDocumentation: "...")`.

## Variables

`var <name>: <type>` declares a process variable so its uses get type-checked.
The types are `string`, `number`, `boolean`, `date`, `json`, and `any`.
Reading a variable nothing declares draws a warning, and declaring one twice is an error.
Using a declared variable where its type cannot fit, as a condition or an operand of `<`, `<=`, `>`, `>=`, arithmetic, `&&` or `||`, is an error.
`==` and `!=` are not checked.
A `string` variable in an ordered comparison is fine beside another string, which JUEL compares lexically, and draws a warning beside a number, since the engine converts the text and fails when it holds none.
A form field or a catch binding that types a variable already declared with another type draws a warning, since the engine keeps no type per process variable.
A form field, a catch binding, a parameter and a repetition's element declare a variable as well, and the repetition variables listed under [Repetition](#repetition) need no declaration.
A declaration takes a name in backticks when the plain form cannot spell it, such as ``var `a b`: string`` at the process level or in a user task.
The engine holds a variable of any name, but an expression cannot read one that is no plain name, so the process reaches it with `"${execution.getVariable('a b')}"`.
The importer declares `var x: any` for every variable a printed script reads and nothing else declares ([ADR-0015](../../docs/decisions/0015-the-print-declares-every-variable-it-reads.md)).

A variable named like a reserved word, such as `process`, is written as the raw expression `"${process}"`.
A name that ends up in an engine expression can't be a JUEL reserved word or contain a hyphen.
The reserved words are `empty`, `div`, `mod`, `not`, `and`, `or`, `le`, `lt`, `eq`, `ne`, `ge`, `gt`, and `instanceof`, plus the literals `true`, `false`, and `null`.
A catch binding's variable and a mapping's bare source are the exception to both rules: the engine receives each by name and never renders it into an expression, so a hyphenated or reserved name is accepted there, and one in backticks reads the name as written.
The same words are refused as a property read inside a `"${...}"` template, such as `"${order.and}"`.

## Expressions

Conditions are parsed into a real expression tree over a subset of JUEL, the engine's expression language:

- integer, decimal, string, boolean, and `null` literals,
- variable references with `.property` and `[index]` accessors,
- unary `!` and `-`, arithmetic, comparison, `&&` and `||`, the ternary `? :`, and parentheses.

Anything outside that subset is written as a quoted raw template, `"${...}"` or `"#{...}"`, passed to the engine as written.
A raw template uses the escapes of a string literal, so `"${fn(\"a\")}"` is the expression `${fn("a")}` ([ADR-0032](../../docs/decisions/0032-expressions-raw-templates-and-escapes.md)).
A slot the engine reads as text, such as the process header's `label`, keeps `${` as text wherever it stands and draws no diagnostic.
A [field value](#field-injection) reads a string with text around a template, such as `"Hello ${name}"`, as an expression.
A condition whose static type is not boolean is an error, and so is a template with two `${...}` parts, such as `"${a} ${b}"`, used as an operand.
`on condition(...)` and `await condition(...)` use the same grammar and the same checks as `if`, and take the settings `variableName` and `variableEvents` ([Narrowing a condition](#narrowing-a-condition)).
A condition can also be a fenced script ([Conditions that run a script](#conditions-that-run-a-script)).

## Statements

| Statement                                                                                 | What it does                                                       | BPMN element                                                 |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------ |
| [`process X(...) { }`](#the-process-header)                                               | the process                                                        | `bpmn:process`                                               |
| [`var x: number`](#variables)                                                             | declares a variable for type checking                              | none                                                         |
| `start X` / `end X`                                                                       | where the flow begins and ends                                     | start event / end event                                      |
| [`start X <trigger>(...)`](#starting-on-an-event)                                         | starts the process when an event arrives                           | start event with a trigger                                   |
| [`end X terminate`](#ending-every-path)                                                   | stops every running path                                           | terminate end event                                          |
| [`end X cancel`](#giving-a-block-of-work-up)                                              | gives up the `attempt` block around it                             | cancel end event                                             |
| [`user X(...)`](#user-tasks)                                                              | a step a person performs                                           | user task                                                    |
| [`service X(...)`](#service-tasks)                                                        | a step the system performs                                         | service task                                                 |
| [`script X` + a fenced body](#script-tasks)                                               | an inline script                                                   | script task                                                  |
| `step X(...)`                                                                             | a step nothing in the engine automates                             | task                                                         |
| [`send X(...)`](#send-receive-and-decision-tasks)                                         | a step that sends something out                                    | send task                                                    |
| [`receive X(...)`](#send-receive-and-decision-tasks)                                      | waits for a message                                                | receive task                                                 |
| [`decide X(...)`](#send-receive-and-decision-tasks)                                       | a step a decision table answers                                    | business rule task                                           |
| [`if (c) { } else if (c) { } else { }`](#decisions-and-loops)                             | runs one branch                                                    | exclusive gateway                                            |
| [`else fail`](#stopping-when-no-condition-holds)                                          | stops the run with an error when no condition holds                | no default flow                                              |
| [`while (c) { }`](#decisions-and-loops)                                                   | checks before each pass                                            | exclusive gateway loop                                       |
| [`do { } while (c)`](#decisions-and-loops)                                                | runs the body once before the first check                          | exclusive gateway loop                                       |
| [`parallel { { } { } }`](#conditioning-a-parallel-branch)                                 | runs branches at the same time, optionally conditioned             | parallel gateways, or inclusive when a branch is conditioned |
| [`goto X`](#what-goto-can-reach)                                                          | jumps to a named step in the same container                        | sequence flow                                                |
| [`stop`](#ending-every-path)                                                              | ends the path at the step before it                                | none: the step has no outgoing flow                          |
| [`user X then { if (c) { } }`](#routes-on-a-step)                                         | conditions on the step's own outgoing flows                        | conditioned sequence flows, no gateway                       |
| [`subprocess X(...) { }`](#sub-processes)                                                 | groups steps into one unit                                         | embedded sub-process                                         |
| [`attempt X(...) { }`](#giving-a-block-of-work-up)                                        | a group of steps that can be given up as one                       | transaction sub-process                                      |
| [`call X(...) { }`](#call-activities)                                                     | starts another process and waits for it                            | call activity                                                |
| [`on <trigger> { }`](#the-event-layer)                                                    | catches an event anywhere in the surrounding body                  | event sub-process                                            |
| [`on <trigger> Name { }`](#attaching-a-handler-to-one-step)                               | the same, with a name a boundary can attach to                     | event sub-process with that id                               |
| [`on Host: <trigger> { }`](#attaching-a-handler-to-one-step)                              | catches an event while `Host` runs                                 | boundary event                                               |
| [`await <trigger>(...)`](#awaiting-an-event-inline)                                       | waits here until the event arrives                                 | intermediate catch event                                     |
| [`await { <trigger>(...) { } <trigger>(...) { } }`](#waiting-on-several-triggers-at-once) | waits on several triggers and continues down whichever fires first | event-based gateway                                          |
| [`throw <trigger>(...)` / `emit <trigger>(...)`](#the-event-layer)                        | raises an event and ends the path, or raises it and continues      | throw event                                                  |
| [`emit link(...)` / `await link(...)`](#link-events)                                      | jumps to the catch of the same name                                | link throw and catch events                                  |

An element also carries members, which are not statements:

| Member                                                            | What it does                                         | BPMN                         |
| ----------------------------------------------------------------- | ---------------------------------------------------- | ---------------------------- |
| [`for each x in c`](#repetition)                                  | runs a step once per item, or a set number of times  | multi-instance marker        |
| [`asyncBefore: true`](#engine-settings)                           | an engine setting, in the parens                     | `operaton:` attribute        |
| [`form { ... }`](#forms)                                          | a form on a `start` or a `user` step                 | `operaton:formData`          |
| [`form properties { ... }`](#form-properties)                     | the engine's other form shape, on the same steps     | `operaton:formProperty`      |
| [`var x: number (...)`](#task-properties)                         | an engine property declared on a `user` step         | `bpmn:property`              |
| [`input x = ...`, `output x = ...`](#input-and-output-parameters) | data into and out of a step                          | `operaton:inputOutput`       |
| [`field x = ...`](#field-injection)                               | a value injected into the step's Java implementation | `operaton:field`             |
| [`property x = ...`](#external-task-extras)                       | a key and text on a form field or an external task   | `operaton:property`          |
| [`on create(class: "...")`](#listeners)                           | code run on a step's lifecycle                       | execution or task listener   |
| [`on take(class: "...")`](#flow-listeners)                        | code run when the flow leaving the step is taken     | execution listener on a flow |

Every step, event, and handler takes the [engine settings](#engine-settings) and an execution listener, except an `emit link`, and most take input and output parameters.
The gateway statements take both for the gateways they create, together with a label, and the process header takes neither.
The ten activities (`user`, `service`, `script`, `step`, `send`, `receive`, `decide`, `subprocess`, `attempt`, and `call`) also take a repetition clause between the name and the parens.
Inside an element's braces, `on` declares a listener, and at statement position it declares an event handler, which always carries a body of statements ([ADR-0020](../../docs/decisions/0020-listeners-reuse-on-inside-the-attribute-block.md)).

A few rules hold for every body:

- A process, subprocess, attempt block, or loop body can't be empty, and an empty handler body or an empty `if`, `parallel`, or `await { }` branch draws a warning.
- A step after an `end`, a `throw`, a `goto`, a `stop`, an `emit link`, or a block whose every branch ends that way can never run, which is an error, unless a `goto` targets it.
  A `start`, an `await link`, or a handler can follow such a statement.
- A `do` body that always ends or redirects the flow is an error, since nothing would reach the loop's check.
- A parameter or listener written in a body rather than in an element's braces is an error, except an `on take` line opening a branch block ([Flow listeners](#flow-listeners)).

## The process header

The parens after `process X` hold settings the engine stores as written, so a text setting takes no `"${...}"` template, and only `jobPriority` and `taskPriority` take an expression:

```bpmnscript
process invoice-approval(label: "Invoice approval", versionTag: "1.2", historyTimeToLive: "P90D", candidateStarterGroups: "accounting, management", isStartableInTasklist: false, jobPriority: 10, taskPriority: 5) {
  start Received
  end Done
}
```

| Setting                                           | Value                                                                                          |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `label`, `documentation`                          | a quoted string                                                                                |
| `versionTag`                                      | a quoted string of at most 64 characters, labeling the deployed process definition             |
| `historyTimeToLive`                               | days the engine keeps a finished instance's history, quoted as `"P<n>D"` or `"<n>"`, or `none` |
| `candidateStarterUsers`, `candidateStarterGroups` | quoted, comma-separated ids allowed to start the process from Tasklist                         |
| `isStartableInTasklist`                           | an unquoted boolean, and `false` hides the process from Tasklist's start list                  |
| `jobPriority`, `taskPriority`                     | the default priority of the process's jobs and external tasks, valued as on a step             |

A `"${...}"` template in either candidate starter key draws a warning, since the engine stores each entry as an id as written.

A process without the setting compiles to `"P30D"`, because Operaton refuses to deploy a process without a time to live while `enforceHistoryTimeToLive` is on, which is its default.
`historyTimeToLive: none` leaves the attribute out, and an imported process that sets none prints it.
Such a process takes the engine's configured `historyTimeToLive`, so it deploys only on an engine that configures one or turns enforcement off, and `none` draws a warning saying so.
With no default configured, its instances get no removal time, so history cleanup by removal time never removes them ([ADR-0039](../../docs/decisions/0039-a-process-without-a-history-time-to-live.md)).
History cleanup itself runs only once its batch window is configured in the engine.
`jobPriority` and `taskPriority` apply to every job and external task of the process that sets none of its own, and take an integer, a quoted integer, a bare variable name, or a `"${...}"` expression, as they do on a step.
The async flags, `exclusive` and `retryCycle` are not header settings.

### Process listeners

A process registers execution listeners with `on start` and `on end` lines at the top of its body, ahead of the `var`, `error` and `escalation` declarations and the statements.
They run when an instance starts and when it ends, and take the same bindings, fenced script and [fields](#field-injection) as a step's listener.

```bpmnscript
process claim-intake {
  on start(class: "com.example.claims.AuditStart")
  on end(expression: "${auditLog.close(execution)}")

  var amount: number
  user Review(assignee: "demo")
}
```

Only `start` and `end` exist at this position.
An `on start` or `on end` line after the first step is an error.
A gateway takes its listeners on the statement that creates it, see [Gateway labels, listeners and settings](#gateway-labels-listeners-and-settings), and a sequence flow takes them where it starts, see [Flow listeners](#flow-listeners).

## Tasks

### User tasks

A `user` task is a step a person performs in Tasklist.

- `assignee`, `candidateUsers` and `candidateGroups` take user or group ids: a bare word or a quoted string is passed as written, and `"${who}"` reads a variable.
- `dueDate` and `followUpDate` take a period starting with `P`, an ISO date-time such as `"2026-01-01T09:00:00"` in any spelling the engine's Joda parser reads (`"2026-1-5"`, `"+2026-01-05"`, a time alone such as `"T09:00"`), or an expression.
  Text holding a `"${...}"` template is evaluated before it is read, so `"2026-${month}-01"` is accepted.
- `priority` is an integer or an expression yielding one.
  `"high"` would deploy and then fail every instance.
- `formKey` or `formRef` refers to a form deployed elsewhere, never both.
  `formRef` also needs `binding: latest`, `binding: deployment`, or `version: <n>` beside it, since the engine refuses a form reference it cannot resolve a version for, and `binding` or `version` without a `formRef` is an error.
  A `start` takes the same four keys, see [Forms](#forms).

`version` is a positive whole number, quoted or not, or an expression yielding one, here and on a `call` or a `decide` step.
`1.5` would deploy and fail when the step runs.
On a `start` it is the number itself, since the engine reads a start form's version without evaluating it.
`binding` and `version` are mutually exclusive in all three places.

#### Task properties

A `var` line in a `user` task's braces declares one of the engine's task properties, a `bpmn:property` ([ADR-0041](../../docs/decisions/0041-property-declarations-on-a-user-task.md)):

```bpmnscript
process claim-review {
  var total: number

  user Review(assignee: "demo") {
    var amount: number (id: "Property_1", src: "total", dst: "amount")
    var limit: number (srcExpr: "${total * 2}", dst: "limit")
  }
}
```

A task with such a line runs in a scope execution of its own, and each line sets the variable `dst` refers to when the task starts.
`src` copies the process variable it refers to, and fails the start when that variable is absent.
`srcExpr` writes the value of its expression instead, `link` repeats the copy `src` makes, and `linkExpr` evaluates as `srcExpr` does.
The write goes where any variable write goes: to an existing variable of that name, and otherwise to the outermost scope, usually the process instance, so the value outlives the task.
A line that sets `src`, `srcExpr`, `link` or `linkExpr` without a `dst` is an error, since the engine fails it when the task starts.
A `link` with no `src` is an error as well, since it copies the variable `src` refers to.
A name goes in backticks when the plain form cannot spell it, such as a keyword or a name with a space.
The engine copies nothing back when the task ends, so `dstExpr` has no effect, and it never reads the type.
A line with no parens makes the task a scope and sets nothing.

`id` is the property's BPMN id, unique in the file.
Every setting takes a quoted string or a bare word, and `srcExpr`, `dstExpr` and `linkExpr` take a `"${...}"` template as well.
The line declares no process variable, so it has no part in the type checks, and a `var` line in the braces of any other element is an error.

### Forms

A process's own `start` and a `user` task each take one `form` block, which Tasklist renders as one input per field.
Each field fills the process variable of its name when the form is submitted, so a `var` of the same name has to declare the same type.

```bpmnscript
process gym-membership {
  start Applied {
    form {
      fullName: string "Full name" (required: true, minlength: 2, maxlength: 80)
      birthDate: date "Date of birth" (pattern: "dd/MM/yyyy", required: true)
      plan: enum "Plan" = "basic" (required: true) {
        basic "Basic"
        plus "Plus"
        family
        property description = "The plan sets the monthly fee"
      }
      newsletter: boolean "Send the newsletter?" = false
    }
  }
  user ConfirmPayment(assignee: "demo") {
    form {
      amount: number "Amount in euros" = 0 (min: 0, max: 5000)
      iban: string "IBAN" (validator: "com.example.gym.IbanValidator")
      reference: string "Payment reference" (readonly: true) {
        property placeholder = "Filled in by accounting"
      }
    }
  }
  end Done
}
```

A `start` also refers to a form deployed elsewhere with `formKey` or `formRef`, with the keys and rules a `user` task has.
The engine opens a start form on the process's default start only, its plain or timer start, so the same keys on another start of the process body draw a warning, and on a start inside a subprocess an error.
On those other starts the binding rule and the rule against referring to a form both ways give way to that warning, and the compiler writes the reference as authored.

```bpmnscript
process claim-intake {
  start Received(formRef: "claim-form", binding: latest)
  user Review(assignee: "demo")
  end Done
}
```

A field is `id: type "label" = default (settings) { members }`, with the label, default, settings and members optional.
The type is `string`, `number`, `boolean`, `date`, or `enum`.
`number` is the engine's `long`, and an `enum` field stores the id of the chosen value, so its variable is a string.
Field ids are unique within a form.

The parens take the engine's form constraints, checked in the order written, plus `pattern` and `businessKey`, and nothing else:

| Setting                            | What the engine checks                                                                                       | Fits     | Value                                                                    |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------ | -------- | ------------------------------------------------------------------------ |
| `required: true`                   | a value was submitted, or the variable or default holds one, and empty text fails                            | any type | the literal `true`                                                       |
| `readonly: true`                   | no value was submitted for the field                                                                         | any type | the literal `true`                                                       |
| `min: <n>`, `max: <n>`             | the number is at least `n`, or below `n` (`max` is exclusive)                                                | `number` | an integer, or a quoted integer such as `"-5"`                           |
| `minlength: <n>`, `maxlength: <n>` | the text has at least, or at most, `n` characters                                                            | `string` | an integer, or a quoted integer                                          |
| `validator: "..."`                 | whatever the named class or expression decides                                                               | any type | a non-empty class name or a `"${...}"` expression                        |
| `pattern: "..."`                   | nothing, since it is the format a submitted date is parsed with                                              | `date`   | `SimpleDateFormat` letters, quoted runs, and non-letters: `"dd/MM/yyyy"` |
| `businessKey: true`                | skips the field's type conversion, validation and default on submit and still stores the value as a variable | any type | the literal `true`                                                       |

A flag is on when written and off otherwise, so `required: false` is an error telling you to leave it out.
At most one field of a form carries `businessKey: true`.

```bpmnscript
process claim-intake {
  start Received {
    form {
      claimNumber: string "Claim number" (required: true, businessKey: true)
      description: string "What happened"
    }
  }
  end Done
}
```

A bound on the wrong type would deploy and then fail every submission, so it's an error.

A literal default is converted through the field's type every time the form renders.
A `number` default has to be an integer.
A `boolean` default other than `true` or `false` draws a warning, since the engine reads it as `false`.
A quoted default holding a template is evaluated first and not checked.
A `date` default is read against the field's `pattern`, or against the engine's default `dd/MM/yyyy` when there is none, so `"2026-01-01"` needs a matching `pattern`.
A bare name or a `"${...}"` default is evaluated by the engine at each render and not checked.

An `enum` field lists its values in the braces, one `id "Label"` line each in the order the form offers them, the label optional.
Value ids are unique, a literal default has to name one of them, and a value line on a field that is not an `enum` is an error.
An `enum` with no values draws a warning, since the engine deploys it and then rejects every submission.

A `property <key> = "<value>"` line in a field's braces attaches a key and text that a custom form can read, and the engine itself never acts on it.
It fits any field type, its value is a quoted string, a `"${...}"` expression, or `null` for a key without a value, and it is the only other member a field's braces take.
`property k = null` writes no `value`, which the engine stores as a `null` entry, here and on an [external task](#external-task-extras).

A `form` block on any element other than a process's own `start` or a `user` task is an error.

#### Form properties

A `form properties` block holds the engine's other form shape, `operaton:formProperty`, which a `start` and a `user` task take beside or instead of `form`, one block of each at most:

```bpmnscript
process leave-request {
  start Requested {
    form properties {
      days: number "Days" = 1 (required: true)
      kind: enum "Kind" {
        vacation "Vacation"
        sick "Sick leave"
      }
    }
  }
  user Approve(assignee: "demo") {
    form properties {
      days: number "Days" (writable: false)
      approved: boolean "Approved?" (required: true, variable: leaveApproved)
      audit: any (readable: false)
      from: date "From" (pattern: "dd/MM/yyyy")
    }
  }
  end Done
}
```

A form property reads as a field does, `id: type "name" = default (settings) { values }`.
The type is a field type or `any`, which leaves the type out and declares the variable as `any`, since the engine writes the submitted value whatever the type.
An id the plain name cannot spell, such as a keyword or one holding a space, goes in backticks, as `` `start`: string `` does.
The default is an expression the engine evaluates when the property holds no value, and on a submission that leaves the property out it writes the default to the variable, even when the property is not writable.
The parens take these settings, and an `enum` property lists its values in the braces as a field does:

| Setting                 | What the engine does                                                           | Value                                         |
| ----------------------- | ------------------------------------------------------------------------------ | --------------------------------------------- |
| `required: true`        | refuses a submission without the property, unless it has a default             | `true` or `false`, `false` when left out      |
| `readable: false`       | leaves the property out of the form data                                       | `true` or `false`, `true` when left out       |
| `writable: false`       | refuses a submission that holds the property                                   | `true` or `false`, `true` when left out       |
| `variable: "<name>"`    | reads and writes that variable instead of the one the id refers to             | a quoted name or a bare word, never evaluated |
| `expression: "${...}"`  | reads and writes the value through the expression, when `variable` is left out | a quoted string or a `"${...}"` expression    |
| `pattern: "dd/MM/yyyy"` | parses a submitted `date` with that format                                     | on a `date` property, as on a field           |

Form property ids are unique within the block.
The block is checked on its own, so a field and a form property may share an id.
A start takes it under the start rules of a `form` block, and a word other than `properties` after `form` is an error.

### Service tasks

A `service` task takes exactly one of six bindings, which say what runs it ([ADR-0017](../../docs/decisions/0017-service-task-bindings.md)):

| Binding      | Value                                | What runs                                                                                 |
| ------------ | ------------------------------------ | ----------------------------------------------------------------------------------------- |
| `class`      | a Java class name, loaded as written | that `JavaDelegate`                                                                       |
| `expression` | a `"${...}"` template or a bare name | the expression itself                                                                     |
| `delegate`   | a `"${...}"` template or a bare name | the delegate object the expression resolves to                                            |
| `topic`      | a topic name                         | an external worker fetching that topic, see [External task extras](#external-task-extras) |
| `type`       | `"mail"` or `"shell"`                | a behaviour built into the engine, see [Mail and shell tasks](#mail-and-shell-tasks)      |
| `connector`  | a connector id                       | the connector registered under that id, see [Connector tasks](#connector-tasks)           |

Quoted text under `delegate` is an error, since it resolves to no delegate, quoted text under `expression` draws a warning, since it evaluates to itself and runs nothing, and a template under `class` is an error, since a class name is never evaluated.
An empty binding value is an error.

`resultVariable` is the variable the return value is stored in, and only an `expression` binding writes it.
Beside `class` or `delegate` it is an error, since the engine refuses to deploy the combination.
Beside `topic` or `type` it deploys and is never written, so it draws a warning.

### Send, receive, and decision tasks

A `send` task binds exactly like a `service` task, with the same six bindings and the same `resultVariable` rules.
The engine runs both the same way, so the keyword changes how the diagram draws the step, not what it does.
It carries no message name of its own, unlike `receive` or `await message`.

A `receive` task with `message: "Name"` waits for a message of that name, correlated the same way as an `await message`.
Without `message` it still waits, but only the engine's signal API can move it on.

A `decide` task with `decision: "<key>"` evaluates that decision table.
`binding: latest`, `binding: deployment`, `version: <n>`, or `versionTag: "<tag>"` pins the deployed table version, as on a `call`, and `tenant: "<id>"` looks the table up in that tenant ([ADR-0043](../../docs/decisions/0043-what-a-call-or-decision-step-pins.md)).
`mapDecisionResult` picks what lands in `resultVariable`: `singleEntry`, `singleResult`, `collectEntries`, or `resultList`.
Without a `resultVariable` it is never applied and draws a warning.
Without `decision`, a `decide` task binds like a `service` task, and `binding`, `version`, `versionTag`, `tenant` and `mapDecisionResult` are errors there.

### Mail and shell tasks

`type: "mail"` and `type: "shell"` select a behaviour the engine builds itself, on a `service`, `send`, or `decide` task.
Each input is a `field <name> = <value>` line in the braces, like [field injection](#field-injection) into a class.

```bpmnscript
process notify-ops {
  service SendAlert(type: "mail") {
    field to = "ops@example.com"
    field subject = "Disk usage high"
    field text = "Disk usage crossed the threshold on host-1."
  }
  send RunCheck(type: "shell") {
    field command = "df"
    field arg1 = "-h"
    field wait = "true"
    field outputVariable = "diskReport"
  }
}
```

A mail task needs `to` and one of `text` or `html`, and `cc` and `bcc` satisfy neither.
`from` sets the sender, falling back to the engine's configured default, `subject` the subject line, and `charset` the encoding.

A shell task needs `command`.
`arg1` to `arg5` are positional arguments appended after it in order, unset ones skipped, and `directory` sets the working directory, which defaults to the engine process's own.
`outputVariable` is the variable that receives the command's stdout and `errorCodeVariable` the one that receives its exit code.
Every shell field is a quoted literal, never an expression, and the flags `wait`, `redirectError`, and `cleanEnv` are `"true"` or `"false"`.
Any other value is an error, since Operaton refuses to deploy it.
`"TRUE"` and other cases of the same words deploy, but Operaton reads only a lowercase `"true"` as true, so they draw a warning.

A missing required field is an error, and so is a field name the behaviour does not know.
`resultVariable` beside `type` draws the same warning as beside `topic`.

### Connector tasks

`connector: "<id>"` hands a `service`, `send`, or `decide` step to the connector registered under that id, such as `http-connector`.
`request <name> = <value>` lines in the braces set what the connector receives, and `response <name> = <value>` lines set process variables from what it returns ([ADR-0035](../../docs/decisions/0035-connector-bindings.md)).

```bpmnscript
process check-status {
  service FetchVersion(connector: "http-connector") {
    request url = "http://localhost:8080/engine-rest/version"
    request method = "GET"
    request headers = { Accept: "application/json" }
    response status = "${statusCode}"
  }
  end Done
}
```

The engine deploys a connector step only with its Connect plug-in registered: Operaton Run has it, and a Spring Boot application has it once `operaton-engine-plugin-connect` is on the classpath.
Running the step needs a connector implementation on the classpath, such as `operaton-connect-connectors-all` for HTTP.
The id is looked up as written, so an id holding `${` draws a warning, and an empty id is an error.
The editor does not know which connectors an engine has, so it checks no id.
A response value may read the connector's own response values, such as `statusCode`, and the validator does not check them as variables.
The connector replaces any implementation the step's other attributes would build, so a `class` or `expression` binding on an imported step beside a connector is dropped with a warning.

A `throw message` and an `emit message` take a connector as well, with the same `request` and `response` lines, since the plug-in reads the connector off the message definition:

```bpmnscript
process notify-shipped {
  start Packed
  emit message("Shipped", connector: "http-connector") {
    request url = "https://example.com/hooks/shipped"
    request method = "POST"
    response status = "${statusCode}"
  }
  end Done
}
```

The connector is the message's one binding, so it excludes `class`, `expression`, `delegate` and `topic`, and a `type` binding is an error there.

### Script tasks

A `script` task's body is a fenced block after the settings, tagged with the language:

````bpmnscript
process tally {
  script Count(resultVariable: "total") ```groovy
  return 40 + 2
  ```
}
````

The tags are `juel`, `freemarker`, `javascript`, `js` or `ecmascript`, `groovy`, `python` or `py`, `ruby` or `rb`, and `feel`, in any case.
The tag runs to the first whitespace, so on a one-line fence a space separates it from the code.
A tag is compiled and decompiled exactly as written, so `JavaScript` stays `JavaScript` and `py` stays `py`, since Operaton may resolve an alias and its full name to different script engines.
`juel` ships inside the engine.
Every other tag needs a JSR-223 script engine on the engine's classpath, which is looked up the first time the script runs and not at deployment.
For `freemarker` that engine is Operaton's template-engine module, which the Tomcat and WildFly distributions bundle and Operaton Run leaves out.
An unknown tag draws a warning and is carried as written, since any JSR-223 engine registered under that name resolves it.
An unterminated fence is an error, and an empty body draws a warning, here and on every other fenced script (a listener, a parameter value).

A fence opens with three or more backticks and closes at the first run of exactly as many.
A script ending in a backtick fits no fence, since the closing run would join it, and a script holding a run of three goes in a fence of four:

`````bpmnscript
process quote {
  script Note ````groovy
  println "```"
  ````
}
`````

A script can load its source from a file instead.
An empty fence tagged with the language, followed by `from` and a quoted path, runs the file at that path:

````bpmnscript
process quote {
  script Price(resultVariable: "price") ```groovy``` from "classpath://scripts/price.groovy"
  script Tax ```groovy``` from "deployment://tax.groovy"
}
````

The same form is legal wherever a fence is, in a listener and in a parameter value or a list or map entry of one, and on a connector's `request` and `response` lines.
The path starts with `classpath://` or `deployment://`, or has no scheme and then reads as classpath.
Any other scheme is an error, since the engine throws whenever the script runs.
The scheme is matched case-sensitively, as the engine does.
A path that opens with `${` or `#{` is evaluated when the script runs and is not checked, except in a `juel` script, which loads a file named exactly that text and warns.
The engine reads the file the first time the script runs, so a missing file fails the instance when the script first runs, and no check here looks for it.
A `deployment://` file has to ship in the same deployment as the process.
A body written inside the fence beside a path never runs and draws a warning, and an empty path is an error ([ADR-0037](../../docs/decisions/0037-scripts-loaded-from-a-file.md)).

## What an element carries

### Engine settings

Five engine settings are legal on every element that takes settings:

- `asyncBefore` and `asyncAfter` put a transaction boundary before or after the step, so the engine continues it in a job.
- `exclusive` says whether that job may run beside other jobs of the same instance.
- `jobPriority` orders the job in the queue.
- `retryCycle` is the ISO cycle a failed job is retried on, such as `"R3/PT10M"`.

`asyncBefore`, `asyncAfter` and `exclusive` are unquoted booleans, and `retryCycle` is quoted.
A `retryCycle` the engine cannot read is dropped at deployment rather than refused, so it draws a warning.
`jobPriority` is an integer, a quoted integer, a bare variable name, or a `"${...}"` expression.

The job exists only when `asyncBefore` or `asyncAfter` is set, so `exclusive`, `jobPriority`, or `retryCycle` without one of them configures nothing and draws a warning.
Two cases are exempt.
A timer catch creates its own job, so the three settings apply to it directly.
A process's signal start, an `await signal`, and a signal branch of an `await { }` take `jobPriority` alone without an async flag, since the engine prices their subscription job with it.
A signal handler or boundary keeps the warning.

Each element owns further keys on top, and any other key is an error that states the element:

| Element                                | Keys it owns                                                                                                                                                                                  |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `start`                                | `label`, `documentation`, `formKey`, `formRef`, `binding`, `version`, `initiator` (process start only)                                                                                        |
| `end`, `step`, `subprocess`, `attempt` | `label`, `documentation`                                                                                                                                                                      |
| `user`                                 | `label`, `documentation`, `assignee`, `formKey`, `formRef`, `binding`, `version`, `candidateGroups`, `candidateUsers`, `dueDate`, `followUpDate`, `priority`                                  |
| `service`, `send`                      | `label`, `documentation`, `class`, `expression`, `delegate`, `topic`, `type`, `resultVariable`, `taskPriority`                                                                                |
| `script`                               | `label`, `documentation`, `resultVariable`                                                                                                                                                    |
| `receive`                              | `label`, `documentation`, `message`                                                                                                                                                           |
| `decide`                               | `label`, `documentation`, `class`, `expression`, `delegate`, `topic`, `type`, `decision`, `binding`, `version`, `versionTag`, `tenant`, `mapDecisionResult`, `resultVariable`, `taskPriority` |
| `call`                                 | `label`, `documentation`, `process`, `case`, `binding`, `version`, `versionTag`, `tenant`, `businessKey`, `mapper`, `mapperDelegate`                                                          |
| `throw`, `emit`                        | `class`, `expression`, `delegate`, `topic`, on a `message` trigger only, and `async`, `businessKey`, on a `signal` trigger only                                                               |
| `on`                                   | the flag `alongside`                                                                                                                                                                          |
| `await`, a branch of `await { }`       | none                                                                                                                                                                                          |

A repeated step also takes the `run*` settings described under [Repetition](#repetition), and the gateway statements take settings on their head, see [Gateway labels, listeners and settings](#gateway-labels-listeners-and-settings).
The same key twice in one element is an error, and so is a value in a shape the element cannot read, such as a quoted `asyncBefore` or an unquoted `retryCycle`.

The parens hold at most one unkeyed value, the payload of a trigger such as `message("Name")`.
An unkeyed value where nothing reads one is an error (on a task, a call, a subprocess, a listener, the process header, or a `start` or `end` without a trigger, where `start S("PT30M")` is a timer missing its `timer` word), and so is a second unkeyed value.
A setting written in the braces, such as `user T { assignee = "demo" }`, is a parse error that says the word opens no block member and suggests the parens.

### Input and output parameters

`input <name> = <value>` and `output <name> = <value>` in an element's braces map data into and out of the step.
`request` and `response` lines on a [connector](#connector-tasks) step map the connector's own request and response and sit beside the step's `input` and `output` lines.
A `request` name is a key of the request and declares no variable, and a `response` name sets a process variable, as an `output` name does.
Each takes backticks when the plain form cannot spell the name, and an expression reaches such a variable with `"${execution.getVariable('a b')}"`.
They are legal on every activity: a `user`, `service`, `script`, `step`, `send`, `receive`, or `decide` task, a `subprocess`, an `attempt` block, and a `call`.
They are legal on events too, where the engine runs the mapping as it does on a step:

| Statement                                    | Lines it takes       |
| -------------------------------------------- | -------------------- |
| `emit`, `await`, and a branch of `await { }` | `input` and `output` |
| `end`, `throw`                               | `input` only         |

An `output` on `end` or `throw` is an error, since the engine refuses to deploy an end event with an output parameter.
A branch's lines sit between its trigger and its body: `signal("Go") { input seed = "1" } { user Left }`.
A line on `emit link` has no effect and draws a warning, since the engine creates no activity for a link throw, and the compiler leaves it out.
A line on `await link` is an error, since a link catch carries no mapping in BPMNscript.
An `on` handler takes none, since the engine refuses to deploy a boundary event or an event sub-process with one.

```bpmnscript
process order-shipping {
  service Ship(topic: "shipping") {
    input address = { street: "${street}", city: "${city}" }
    input labels = ["express", "fragile"]
    output tracking = "${trackingId}"
  }
  emit signal("Shipped") {
    input orderId = "${orderId}"
  }
  await signal("Delivered") {
    output receipt = "${receiptNumber}"
  }
  end Done {
    input reason = "delivered"
  }
}
```

A value is an expression, a `[ ... ]` list, a `{ key: value }` map, or a fenced script that computes it, written inline or [loaded from a file](#script-tasks), and lists and maps nest.
A map key is a name or a quoted string.
Entries keep their written order, and a name may repeat across the two directions but not within one.
An empty or blank string as a value, a list item, or a map value draws a warning, because the engine trims it and reads it as absent.
A repeated step can't map an `output`, since the engine refuses that combination.
An `input` is fine.

### Field injection

`field <name> = <value>` sets a property on the Java object a step's binding refers to: the `class`, the object a `delegate` resolves to, or the mail or shell behaviour of a `type` ([ADR-0018](../../docs/decisions/0018-forms-and-field-injection.md)).
The value is a quoted string, injected as is, or a `"${...}"` expression, evaluated on each invocation.
A string with an opener anywhere is an expression, so `field subject = "Hello ${name}"` hands the class the text with the variable filled in, as Operaton evaluates text around a template.
A string whose every opener is escaped, `\${` or `\#{`, is injected as is, so `field template = "\${orderId}"` hands the class the characters `${orderId}`.
A string that mixes escaped and unescaped openers is one expression and keeps the backslash, so `"\${a} and ${b}"` evaluates `${b}` and leaves the first opener as text.
A shell task reads every field as fixed text, as the section on [mail and shell tasks](#mail-and-shell-tasks) says.
A list, a map, a script, and an empty value are errors.

A field is legal on a `service`, `send`, or `decide` task bound with `class`, `delegate`, or `type`, on a `throw message` or `emit message` bound with `class` or `delegate`, and in a listener bound with `class` or `delegate`.
On any other binding, `expression`, `topic`, or `decision`, the engine would never inject it, so it is an error.

```bpmnscript
process claim-intake {
  service NotifyAdjuster(class: "com.example.claims.NotifyAdjusterDelegate") {
    field team = "east-coast"
    field escalationThreshold = "${priorityScore}"

    on start(delegate: "${auditListener}") {
      field auditTag = "claim-intake"
    }
  }
}
```

### External task extras

A `service`, `send`, or `decide` task bound with `topic` hands its work to an external worker, and three members exist for that binding alone:

- `taskPriority: <n>` in the parens is the priority a worker's fetch can order by: an integer, a quoted integer such as `"-5"`, a bare variable name, or a `"${...}"` expression.
- `property <key> = "<value>"` in the braces is a key and text the worker receives when it fetches with `includeExtensionProperties`, the same line a form field takes, `null` included.
- `error <Code> when <condition>` in the braces raises a declared [error code](#the-event-layer) when the condition holds, checked when the worker reports a failure and again on completion.
  Mappings run in the written order and the first true one wins.
  Beside the process variables, the condition can read `externalTask.errorMessage`, `externalTask.errorDetails`, and `externalTask.retries`.

```bpmnscript
process card-payment {
  error PAYMENT_DECLINED(message: "The card issuer declined the charge")
  error GATEWAY_DOWN

  service ChargeCard(label: "Charge the card", topic: "charge-card", taskPriority: 42) {
    property gateway = "stripe"
    property attempts = "3"
    error PAYMENT_DECLINED when externalTask.errorMessage == "declined"
    error GATEWAY_DOWN when externalTask.retries == 0
  }
}
```

Each of the three is an error on any other binding, and on a `throw message` or `emit message` bound with `topic`.
A mapping headed by a word other than `error`, missing its `when`, or referring to an undeclared code is an error.
A quoted string as the condition, such as `error GATEWAY_DOWN when "true"`, draws a warning, since the engine matches a mapping only when its condition evaluates to true and a string never does.

### Listeners

A listener runs code on a step's lifecycle and goes in the element's braces as `on <event>` plus what to run.
A process takes execution listeners at the top of its body, see [Process listeners](#process-listeners).

| Listener  | Legal on                                          | Events                                                            |
| --------- | ------------------------------------------------- | ----------------------------------------------------------------- |
| execution | every step, event, and handler except `emit link` | `start`, `end`                                                    |
| execution | the process, at the top of its body               | `start`, `end`                                                    |
| execution | a gateway, on the statement that creates it       | `start`, `end`, and `joinStart`, `joinEnd` for the join           |
| task      | a `user` task                                     | `create`, `assignment`, `complete`, `update`, `delete`, `timeout` |
| execution | the flow where it starts, see below               | `take`                                                            |

A listener runs exactly one thing: a `class`, `expression`, or `delegate` in its parens, valued as on a service task, or a fenced script, which may be [loaded from a file](#script-tasks).
A listener with both a fenced script and a `class`, `expression`, or `delegate` is an error.
An empty `expression` on a listener draws a warning, since the engine evaluates the empty text and does nothing.
A `class` or `delegate` listener may open braces holding [fields](#field-injection).
`on timeout` carries the timer saying when it fires, an `after`, `at`, or `every` particle and a time, and no other event takes one.
The same event may carry several listeners on one element, and each compiles to its own listener in the order written.

````bpmnscript
process claim-review {
  user Review(assignee: "demo") {
    on start(class: "com.example.AuditListener")
    on complete ```groovy
    log.info(task.id)
    ```
    on timeout after "PT8H"(delegate: "${escalationHandler}")
  }
}
````

#### Flow listeners

`on take` is an execution listener on a sequence flow, which runs each time a token takes the flow.
A flow has no statement of its own, so the line goes where the flow starts ([ADR-0020](../../docs/decisions/0020-listeners-reuse-on-inside-the-attribute-block.md)).
In the braces of a step, a `start`, an `await`, an `emit`, a sub-process or a call, it observes the one flow leaving that element.
A handler and a race branch's catch take it in the member block between head and body, for the flow their trigger starts: `on Review: timer("PT1H") { on take(class: "com.example.Late") } { user Remind }`.
A flow a gateway takes into a branch is observed by a line opening the branch block: an `if`, `else if` or `else` block, a `parallel` branch, or the body of `while` or `do`, where it is the flow from the loop's test into the body.
On a step with [routes](#routes-on-a-step), a take line in the step's braces applies to every route flow, and it runs ahead of the take lines opening that route's branch.

```bpmnscript
process order-check {
  var big: boolean

  start Received
  user Review(assignee: "demo") {
    on take(class: "com.example.AuditReview")
  }
  if (big) {
    on take(expression: "${audit.big(execution)}")
    user Approve(assignee: "manager")
  } else {
    on take(class: "com.example.AuditSmall")
    user Check(assignee: "clerk")
  }
  end Done
}
```

Several lines run in the order written, and a take listener takes the bindings, script and fields of any other listener.
A take line is an error on `end`, `throw`, and an undo block or step, which no flow leaves, in a gateway's member block or the braces of `parallel` and `await { }`, after a statement, and at the head of a sub-process, handler or race branch body.
Four flows have no place for one: the flow out of a join, a loop's exit, the flow from `await { }` into a catch, and any flow of a step with several outgoing flows.
A script printed from a file with a listener on such a flow leaves it out with a warning.

## Control flow

### Decisions and loops

`if (condition) { } else if (condition) { } else { }` runs the first branch whose condition holds.
Without an `else`, the flow carries on after the chain when no condition holds.
`while (condition) { }` checks before each pass, and `do { } while (condition)` runs the body once before the first check.
Each compiles to exclusive gateways, a loop with a back edge.
Conditions on a step's own outgoing flows, with no gateway, are written as [routes on a step](#routes-on-a-step).

### Routes on a step

A step can carry conditions on its own outgoing flows with a `then { }` block after it, with no gateway behind the step ([ADR-0044](../../docs/decisions/0044-printing-the-original-flows-of-a-step.md)).
The block holds the branches of a `parallel` statement: a branch with `if (condition)`, a bare branch, and a last `else` branch.

```bpmnscript
process check-and-book {
  var amount: number
  var vip: boolean

  start Received
  service Check(class: "com.example.Check") then {
    if (amount > 1000) {
      user Approve
    }
    if (vip) {
      service NotifyManager(class: "com.example.Notify")
    }
    else {
      service Book(class: "com.example.Book")
    }
  }
  service Archive(class: "com.example.Archive")
  end Done
}
```

The engine leaves an activity through every flow whose condition holds, so both `Approve` and `NotifyManager` run for a large amount and a vip.
A branch with no condition always runs, and `else` runs only when no condition held.
When no condition holds and there is no `else`, the engine stops the run with an error.
A branch that does not end its path carries on at the statement after the step, with no join gateway, so that statement runs once for each route taken: `Archive` runs twice for a large amount and a vip.
Inside a loop, each taken route runs on to the loop's check and re-enters the loop.
The routes of a `subprocess` leave the sub-process, so they belong to the flow around it, and a name written inside a branch is scoped to that enclosing flow rather than to the sub-process.
Routes that end an unconditioned `parallel` branch are an error, see [Conditioning a parallel branch](#conditioning-a-parallel-branch).
`then` is a reserved word.

Any activity takes the block: `user`, `service`, `script`, `step`, `send`, `receive`, `decide`, `call`, `subprocess` and `attempt`, after its parens and braces, and after its body for the last two.
These are errors:

- a block where no branch has a condition, since every route would run,
- a second `else`, an `else` that is not last, and an `else` beside a branch with no condition, which always runs and leaves the `else` nothing to take,
- an `else` on a repeated step, since the engine looks for the default when the repetition ends and fails every run.

### Stopping when no condition holds

Ending an `if` chain with `else fail` stops the run with an error when no condition holds, instead of carrying on.

```bpmnscript
process claim-routing {
  var amount: number

  start ClaimReceived
  if (amount <= 1000) {
    user QuickReview
  } else if (amount <= 50000) {
    user FullReview
  } else fail
  end ClaimRouted
}
```

The gateway gets no default flow, so the engine fails with `ENGINE-02004 No outgoing sequence flow ... could be selected` when nothing matches.
That is an engine exception, not a BPMN error, so no `on error` handler catches it.
The transaction that reached the gateway rolls back: a start request fails and leaves no instance, a task completion fails and leaves the task open, and behind an `asyncBefore` the job fails and raises an incident once its retries run out.
An empty branch beside `else fail` is how a case carries on rather than failing, so it draws no warning.
A branch of an `if` or `parallel` that holds only an `on take` listener draws none either, since the listener runs when that route is taken.

An `if` with a single branch and `else fail` compiles to an inclusive gateway, since an exclusive gateway whose only flow is conditioned does not deploy, and the run stops the same way.

A `parallel` block whose every branch is conditioned takes the same closing `else fail`, see the next section.
A loop takes none, and a word other than `fail` after `else` is an error.
`fail` is special only in this position, so `var fail: boolean` is legal.

### Conditioning a parallel branch

`parallel { { } { } }` runs two or more branches at the same time and continues when all have finished.
A branch may open with `if (condition)`, which runs it only when the condition holds, or with `else`, which runs it only when no sibling's condition held.
A branch with neither always runs.

```bpmnscript
process expense-approval {
  var amount: number

  start ExpenseSubmitted

  parallel {
    if (amount > 10000) {
      user AuditReview(assignee: "auditor")
    }
    else {
      user SkipAudit(assignee: "clerk")
    }
  }

  end ExpenseProcessed
}
```

With no condition anywhere, the statement compiles to a parallel gateway pair.
A condition on any branch turns both the fork and the join into inclusive gateways, and every unconditioned branch still runs beside whichever conditioned ones matched ([ADR-0031](../../docs/decisions/0031-inclusive-and-event-based-gateways.md)).
When every branch is conditioned and none matches, the run continues past the join, through the `else` branch if there is one.
A closing `else fail` stops the run instead.

These combinations are errors:

- an `else` branch beside a branch with no condition, since that branch always runs and the `else` never would,
- a second `else` branch, or an `else` on a statement with no conditioned branch,
- `else fail` on a statement with no conditioned branch, beside an unconditioned branch, or beside an `else` branch,
- in a statement with no condition on any branch, a branch whose last step has [routes](#routes-on-a-step) that send more than one flow into the join, since the join waits for an arrival on each incoming flow, and a route not taken never arrives.
  End each route with `stop` or `end`, put a step after the routes, or give a branch a condition, which makes the join inclusive.

### Conditions that run a script

Where a condition stands, a fenced script can take the place of the expression, and the engine runs it in the script engine of its tag.
That holds for `if`, `else if`, `while`, `do ... while`, a `parallel` branch's `if`, and the payload of `condition(...)` after `await`, `on` and `start`.
A one-line script sits inline after its tag, and a longer one is a block fence:

````bpmnscript
process order-routing {
  var amount: number

  if (```groovy amount > 100```) {
    user Review
  } else {
    user Approve
  }
  while (```groovy
  def open = execution.getVariable("open")
  open > 0
  ```) {
    service Close(topic: "close")
  }
  await condition(```groovy ready == true```)
}
````

The engine trims the code and fails the run when the script returns anything but a boolean, so an empty script is an error.
The tags, the aliases and the unknown-tag warning are those of [script tasks](#script-tasks), and the loaded form works here too: `if (```groovy``` from "deployment://route.groovy")`.
A fence takes no operator, so a script is always the whole condition, and the boolean and variable checks of an expression skip it.
Two conditional starts with the same script code collide whatever their languages, as two with the same expression do.
`until (...)` and an error mapping's `when` take an expression alone, since Operaton reads both as UEL, and a fence there is a parse error.
A fence in any other parentheses, such as a step's settings or a message payload, is an error ([ADR-0038](../../docs/decisions/0038-script-conditions.md)).

### What `goto` can reach

`goto X` jumps to the step named `X` in the same container: the process, a `subprocess` or `attempt` body, or a host-less handler's body, at any nesting depth of `if`, loop and `parallel` blocks within it.
It never reaches into another process, into or out of a sub-process, or into or out of a host-less handler, which mirrors BPMN's rule that a sequence flow cannot cross a sub-process boundary.
A `subprocess` is a target from its own container, and so is an `await` that carries a name, unless its trigger is `link`.
An `on` handler has no name and is never a target.

A hosted handler (`on Host: ...`) is the exception: its body shares the host's container, so a `goto` crosses freely between it and the main flow in both directions.
A host-less handler written inside a hosted handler's body therefore guards the whole surrounding container, not just that body.

A `goto` into a `parallel` or `await { }` branch from outside it is an error, since the token would leave the join waiting for branches the run never entered.
A `goto` target or a hosted handler's host across a boundary fails to resolve, and the message explains the boundary when the name exists elsewhere in the process:

```text
'X' is inside subprocess 'Y'
  note: a goto cannot cross a subprocess boundary
'X' is inside the 'on error(PAYMENT_FAILED)' handler
  note: a goto cannot cross an event handler boundary, since an event handler's steps run only when its event fires
'X' is outside subprocess 'Y'
  note: a boundary event attaches to an activity in its own scope
```

### Gateway labels, listeners and settings

`if`, `while`, `do ... while`, `parallel`, and `await { }` each create a gateway, which has no statement of its own.
Its `label` and its [engine settings](#engine-settings) go in parens on the statement head, after the condition for `if` and the loops.
`if`, `parallel`, and `await { }` also create a join, whose label and settings share the same parens with a `join` prefix: `joinLabel`, `joinAsyncBefore`, `joinAsyncAfter`, `joinExclusive`, `joinJobPriority`, `joinRetryCycle`.
An `if` chain is one gateway however many `else if` branches it has, so an `else if` takes no parens of its own.
A `join` job key without `joinAsyncBefore` or `joinAsyncAfter` beside it configures nothing and draws a warning, as on any element.

A gateway's execution listeners are `on start` and `on end` lines, and the join's are `on joinStart` and `on joinEnd`.
`parallel` and `await { }` take them inside their braces before the first branch.
`if`, `while`, and `do` take them in a block of their own between the head and the body, as a `subprocess` takes its members.
That block holds listeners alone, since the engine reads nothing else on a gateway, and a listener takes the same bindings, script and fields as on a step.

```bpmnscript
process order-fulfillment {
  var amount: number

  start OrderPlaced

  if (amount > 10000) (label: "Large order?", asyncBefore: true, joinLabel: "Audited", joinAsyncBefore: true, joinJobPriority: 5) {
    on start(class: "com.example.orders.AuditStart")
    on joinEnd(expression: "${auditLog.close(execution)}")
  } {
    user AuditReview(assignee: "auditor")
  } else {
    user SkipAudit(assignee: "clerk")
  }

  parallel (label: "Pack and label", asyncBefore: true, exclusive: true, joinAsyncAfter: true) {
    on start(class: "com.example.orders.ForkStart")
    {
      user PackItems
    }
    {
      user PrintLabel
    }
  }

  end OrderShipped
}
```

A bare value in these parens is an error, and so is a `join` key or a `join` listener on a loop, which has one gateway.
The message states the plain spelling.
`await { }` refuses `asyncAfter`, which the engine refuses on that gateway, so it goes on a branch's trigger instead.
A `join` key or listener on a statement whose branches all end their own path draws a warning, since the join is never reached.
A brace right after a `parallel` listener belongs to that listener whenever it can, so an empty bare first branch follows a listener written with `{}`: `on start(class: "x") {}`.
A gateway the printer cannot place on a statement, such as a pass-through, keeps neither its label nor its listeners in the printed script, and the printer warns about each ([ADR-0040](../../docs/decisions/0040-what-a-synthesized-gateway-carries.md)).

## Sub-processes, calls, and repetition

### Sub-processes

`subprocess X { }` groups steps into an embedded sub-process.
Its body uses the same statements as a process body, including another `subprocess`, and a diagram shows it expanded with its steps inside.
`attempt X { }` is the same container for work that can be given up, see [Giving a block of work up](#giving-a-block-of-work-up).

### Call activities

`call X(process: "<id>") { }` starts another process and waits for it to finish ([ADR-0019](../../docs/decisions/0019-a-call-activitys-variable-mapping.md)).
In the braces, `in target = source` passes a value into it and `out target = source` reads one back, the left side being the variable in the receiving process.
`in x` and `out x` copy a variable under its own name, and `in *` and `out *` copy every variable.
A name the plain form cannot spell goes in backticks on either side, as in ``in `Content-Type` = `a.b` ``, and the compiled attribute holds the bare text.
`in local x = y` reads from or writes to variables of the call step itself rather than the whole process, which is mostly useful for imported diagrams.
A mapping repeated within one direction draws a warning, since the engine applies each in order and the later one wins.
A mapping stands only on a `call` and on a thrown signal, see [The event layer](#the-event-layer), and anywhere else it is an error.

`version: <n>`, `versionTag: "<tag>"`, `binding: latest`, or `binding: deployment` picks the deployed version of the called process, never more than one: `versionTag` selects the version-tag binding by itself, and writing it beside `binding` or `version` is an error.
`tenant: "<id>"` looks the called process up in that tenant, as text or a `"${...}"` template, and an empty value is an error.
Without it the call uses the caller's own tenant, and beside `binding: deployment` it draws a warning, since the engine looks a deployment-bound process up in the caller's deployment and ignores the tenant.
`businessKey: "<value>"` sets the started instance's business key.

`case: "<key>"` in place of `process` starts a case and waits for it ([ADR-0043](../../docs/decisions/0043-what-a-call-or-decision-step-pins.md)).
A call sets exactly one of `process` and `case`.
`binding`, `version`, `tenant`, `businessKey` and the `in` and `out` lines work as on a process call.
A case call with a `mapper` or `mapperDelegate` is an error, since the engine runs no mapper there, and so is `versionTag`, since the engine finds no case by a version tag.

```bpmnscript
process claim-handling {
  start Received
  call ReviewClaim(case: "claim-review", binding: deployment) {
    in claimId
    out verdict
  }
  call Bill(process: "billing", versionTag: "2024.1", tenant: "acme")
  end Done
}
```

`mapper: "<class>"` or `mapperDelegate: "${bean}"` refers to an implementation of Operaton's `DelegateVariableMapping`, valued like `class` and `delegate` on a service task.
It runs after the declared `in` and `out` mappings and adds to them.
Writing both is an error, and a `call` carries no `field`, since the engine injects none into a mapper.

```bpmnscript
process order-handling {
  var orderTotal: number
  var approved: boolean

  call ApproveInvoice(process: "invoice-approval", mapper: "com.example.invoice.ApprovalMapper") {
    in amount = orderTotal
    out approved
  }
}
```

A call with neither `process` nor `case`, and an unknown `binding` value, are errors.
In the editor, Go to Definition on the `process` string jumps to the `process` block of that name in the same file ([Several processes in one file](#several-processes-in-one-file)), and a key with no such block has no link and no diagnostic.

### Repetition

A `for` clause between an activity's name and its parens runs it several times, as a multi-instance activity ([ADR-0022](../../docs/decisions/0022-repetition-the-for-clause-and-its-per-run-job-settings.md)).

| Clause                     | Runs                                                               |
| -------------------------- | ------------------------------------------------------------------ |
| `for each line in lines`   | once per element of `lines`, each run seeing its element as `line` |
| `for each in lines`        | once per element of `lines`, binding no element                    |
| `for 3`                    | three times                                                        |
| `for 3 each line in lines` | three times, run `n` seeing element `n` of `lines`                 |

A literal count is a non-negative whole number, quoted or not, and a bare name or a `"${...}"` expression is left to the engine.
A collection written as a plain name is the process variable of that name.
Anything else is a quoted expression, so `for each line in "${order.lines}"` reads a property.
The element is a variable name, so one the plain form cannot spell goes in backticks: ``user Approve for each `user` in users`` or ``for each `${invoice}` in invoices``.

The runs happen at once unless `sequentially` orders them one after another.
`until (condition)` cancels the runs still outstanding once the condition holds.
The condition can read `nrOfInstances`, `nrOfActiveInstances`, and `nrOfCompletedInstances`, kept for the repetition as a whole, and `loopCounter`, the index of the current run, which the run's body and its `input` parameters can read too.
A sequential repetition checks the condition after each run.
A parallel one checks it whenever any run ends, with `loopCounter` identifying that run.
These four and the element name need no `var`.

```bpmnscript
process invoice-batch {
  var invoices: any

  start BatchOpened
  user ApproveInvoice for each invoice in invoices sequentially until (nrOfCompletedInstances >= 3)(label: "Approve the invoice", assignee: "demo") {
    input reference = "${loopCounter}"
  }
  service ArchiveBatch for 3(label: "Archive the batch", class: "com.example.invoices.ArchiveDelegate")
  end BatchClosed
}
```

On a repeated step, `asyncBefore`, `asyncAfter`, `exclusive`, and `retryCycle` configure one job around the whole repetition.
`runAsyncBefore`, `runAsyncAfter`, `runExclusive`, and `runRetryCycle`, in the same parens, configure a job for each run instead.
There is no `runJobPriority`: `jobPriority` prices each run's job, and the whole-repetition job takes the process's priority.
`runExclusive` and `runRetryCycle` need `runAsyncBefore` or `runAsyncAfter` beside them, and so does `jobPriority` on a repeated step, or they configure nothing and draw a warning.
A `run*` key on a step without a `for` clause is an error.

```bpmnscript
process order-notifications {
  var orders: any

  service NotifyCustomer for each order in orders(class: "com.example.orders.NotifyCustomer", runAsyncBefore: true, runRetryCycle: "R3/PT10M")
}
```

## Events

### The event layer

The event layer catches and raises BPMN events.
An `on <trigger> { }` handler is a catch block: it sits at the end of the body it guards, after the last statement, the way `catch` follows `try`, and it guards the process, a `subprocess` or `attempt` body, or another handler's body.
A handler anywhere else, or before a statement of its body, is an error.

```bpmnscript
process payment {
  error PAYMENT_FAILED(message: "The payment failed")
  var reason: string

  start Ordered
  service Pay(class: "com.example.Pay")
  end Paid

  on error(PAYMENT_FAILED, message: reason) {
    user HandleFailure(assignee: "demo")
    end Failed
  }
}
```

A catch binding pairs a field of the event (`code`, and for `error` also `message`) with the variable that receives it, like the `e` in `catch (Exception e)`.
The variable goes in backticks when the plain form cannot spell it: ``on error(code: `a b`)``.
Leaving the code out, as in `on error { }`, catches any event of that kind.
A second `on error` handler for one code draws a warning, since the engine sorts its error handlers and runs the first match, so the later one never runs.
`alongside`, written as a bare word in the trigger's parens as in `on Review: timer("PT1H", alongside) { ... }`, makes a handler non-interrupting, so the guarded body keeps running beside it.

`throw <trigger>` raises an event and ends the current path, and `emit <trigger>` raises it and continues.
`emit link` is the one emit that ends its path, see [Link events](#link-events).

An error or escalation code is declared at the top of the process body, beside the `var` declarations, as `error CODE(message: "text")` or `escalation CODE`, and every throw, catch, and [error mapping](#external-task-extras) refers to it ([ADR-0023](../../docs/decisions/0023-event-roots-from-usage-and-declared-codes.md)).
`message` is the text a thrown error carries.
An escalation has none.
The engine evaluates it when the error is thrown, so `message: "Declined: ${reason}"` carries the variable's value, and a `\${` keeps an opener as text ([ADR-0032](../../docs/decisions/0032-expressions-raw-templates-and-escapes.md)).
A code that isn't name-shaped goes on the declaration as `code: "..."`, so every use site is a plain name.

| Trigger        | Payload                                                       | `alongside`?                   | `throw` (ends the path)    | `emit` (continues)                   |
| -------------- | ------------------------------------------------------------- | ------------------------------ | -------------------------- | ------------------------------------ |
| `error`        | a declared code, optional `code: c` and `message: m` bindings | no, an error always interrupts | `throw error(CODE)`        | none                                 |
| `escalation`   | a declared code, optional `code: c` binding                   | yes                            | `throw escalation(CODE)`   | `emit escalation(CODE)`              |
| `message`      | a name, optional on `throw` and `emit`                        | yes                            | `throw message("Name")`    | `emit message("Name")`               |
| `signal`       | a name                                                        | yes                            | `throw signal("Name")`     | `emit signal("Name")`                |
| `timer`        | a duration, or an `at` or `every` key and a time              | yes                            | none                       | none                                 |
| `condition`    | a condition                                                   | yes                            | none                       | none                                 |
| `compensation` | none                                                          | no, its scope already finished | `throw compensation(Step)` | `emit compensation(Step)`            |
| `cancel`       | none                                                          | no, the block stops either way | none, `end X cancel`       | none                                 |
| `link`         | a name                                                        | no handler, only `await link`  | none                       | `emit link("Name")`, ending the path |

What each trigger means:

- `error` and `escalation` are plain catch blocks.
  An escalation only travels up within its own guarded scope.
- `message` is received by correlation on its name, by a handler, a message start, an `await`, or a `receive` task.
  `throw message` and `emit message` send one only when they carry a `class`, `expression`, `delegate`, `topic`, or `connector` binding.
  Without one the event only shows in the diagram, which draws a warning.
  Their name is optional, as in `throw message Done(class: "com.example.Send")`, because the engine reads only the implementation of a thrown message.
  An empty name `""` is an error, so a missing name has one spelling.
  Every position that catches a message needs its name: a handler, a message start, an `await`, and a boundary.
  More than one binding is an error, and so is a binding on any other trigger.
  A `class` or `delegate` binding takes [`field`](#field-injection) lines in the braces, which the engine injects as it does into a service task's class, and a `connector` binding takes `request` and `response` lines ([Connector tasks](#connector-tasks)).
- `signal` is a broadcast: `emit signal("Name")` notifies every catch anywhere waiting on that name.
  A thrown signal can carry a payload, written as below.
- `timer` reads its form from the parens: `"PT1H"` is a duration, `at: "2026-08-01T09:00:00"` a fixed moment, `every: "R/PT10M"` a cycle, see [Timers](#timers).
  The clock starts when the guarded scope starts, and an interrupting `every` fires once, since firing ends the scope, so it draws a warning.
  `alongside` keeps it firing.
- `condition` is checked when the guarded scope starts, and again whenever a variable it reads changes.
- `compensation` is the undo block of a subprocess or of one step, see [Undoing finished work](#undoing-finished-work).
- `cancel` gives up an `attempt` block, see [Giving a block of work up](#giving-a-block-of-work-up).
- `link` is a jump drawn as two events, see [Link events](#link-events).

A thrown signal's payload takes the forms a [call](#call-activities) writes, since the engine reads it with the call activity's reader ([ADR-0024](../../docs/decisions/0024-event-trigger-payloads-paren-slot.md)).
`in` mappings in the braces pass variables to the catching side, and `businessKey:` in the parens passes a business key, which a signal start gives the instance it creates.
`async: true` lets the throwing path continue and delivers the signal to each catch in a job of its own.
An `out` mapping on a thrown signal is an error, since the engine reads nothing back, and `async` or `businessKey` on any other trigger is an error too.

```bpmnscript
process order-shipping {
  var orderId: string
  var carrier: string

  emit signal("Shipped", async: true, businessKey: "${orderId}") {
    in orderId
    in shippedBy = carrier
  }
  throw message("Shipped", class: "com.example.NotifyCustomer") {
    field channel = "email"
  }
}
```

Two handlers that register the same catch on one scope are an error.
For a message or a signal, a handler inside a block and one attached to that block share the scope.
So is an escalation catch-all beside a coded escalation catch on the same scope.

### Timers

A timer value has to fit its particle:

- a duration (a bare value, or `after` on an `on timeout` listener) is an ISO 8601 duration such as `"PT8H"`, alone or beside a start or end date-time,
- `at` is an ISO date-time or a period,
- `every` is a repeat such as `"R3/PT10M"`, a six-field cron expression, or a nickname such as `"@daily"`.

A value that doesn't fit is an error on a timer start, which the engine parses at deployment, and a warning everywhere else, since the engine reads it only once the scope is entered.
An unknown particle is an error.
A timer job setting written both on an `on timer` head and on its body's `start` is an error.

### Narrowing a condition

A condition trigger takes two settings in its parens, after the condition, that limit which variable changes make the engine evaluate it ([ADR-0024](../../docs/decisions/0024-event-trigger-payloads-paren-slot.md)).

```bpmnscript
process approval {
  var amount: number
  var ready: boolean

  user Approve

  await condition(ready, variableName: "ready")

  on Approve: condition(amount > 100, variableName: "amount", variableEvents: "create, update") {
    end Escalated
  }
}
```

- `variableName` is a variable's name, and the condition is evaluated only when that variable changes.
  Without it, any variable's change evaluates the condition.
- `variableEvents` is a comma-separated string of `create`, `update` and `delete`, and the condition is evaluated only on those kinds of change.
  Without it, every kind does.
- Both values are text, quoted or a bare word, and neither is a variable use, so they need no `var`.
- Both stand on every condition trigger: a handler, an `on Host:` boundary, an `await`, a race branch and `start S condition(...)`.
- An evaluation without a variable change ignores both, as an `await condition(...)` does on arrival.
- A process start evaluates its condition only when the evaluation's variables contain `variableName`, and `variableEvents` has no effect there, which is a warning.
- An empty `variableName` or `variableEvents`, a `"${...}"` template as the name, an entry outside `create`, `update` and `delete`, an empty entry from a stray comma, and either key on another trigger are errors.
  The entries are split the way the engine splits them, so `"create, update,"` is valid and `"Create"` is not.

### Attaching a handler to one step

`on <Host>: <trigger>(...) { }` attaches a handler to one step as a boundary event, catching only while that step runs ([ADR-0027](../../docs/decisions/0027-boundary-events-attached-to-an-activity.md)).
`on ReviewInvoice: timer("PT2H") { ... }` reads "if reviewing the invoice takes longer than two hours, do this instead".
The colon tells a host from a trigger.

```bpmnscript
process invoice-review {
  start Received
  user ReviewInvoice(assignee: "demo")
  end Done

  on ReviewInvoice: timer("PT2H") {
    user Escalate(assignee: "manager")
    goto Done
  }
}
```

The host is an activity: a `user`, `service`, `script`, `step`, `send`, `receive`, or `decide` task, a `subprocess`, an `attempt` block, a `call`, or a named handler.
Anything else, an `await` included, is an error.
An escalation attaches only to a `subprocess`, an `attempt`, a `call`, or a `user` task, and a cancel only to an `attempt`.
Every trigger but `link` can attach, and `cancel` has to.
`alongside` lets the host run on beside the handler.
Without it the host is cancelled when the trigger fires.

A hosted body ends where its last statement ends and never falls through to what follows the host, since a non-interrupting boundary would otherwise run the rest of the process twice.
Rejoin the main flow with a `goto`, as above.
A hosted body can't open with a `start`.

A handler takes a name between its trigger and its payload, the spot `await` and `throw` give theirs, and a boundary attaches to the handler by that name:

```bpmnscript
process rollback {
  start Received
  service Pay(class: "org.example.Pay")
  end Paid

  on error ErrorHandler {
    service Rollback(class: "org.example.Rollback")
    end RolledBack
  }
  on ErrorHandler: error {
    end RollbackFailed
  }
}
```

The handler's name becomes its id, replacing the one the compiler would mint, and follows the rules of a step's name.
It shares the file's id space with the step names, and a clash is reported as an id clash.
It is no `goto` target, since the engine refuses a flow into an event sub-process.
A boundary attaches to a handler of the same body, and a name on a handler that has a host is an error.
The triggers that attach are `error`, `escalation`, `message`, `signal`, `timer`, and `condition`, and `cancel` and `compensation` stay refused there.
A boundary on a handler catches while the handler runs, so a message or signal of the same name inside the handler's body collides with it.
The printer writes a name only on a handler something attaches to.

### Undoing finished work

An undo block holds the steps that reverse what finished work did ([ADR-0028](../../docs/decisions/0028-compensation-as-subprocess-undo-block.md)).
It has two forms.
`on compensation { }` inside a `subprocess` or `attempt` body is that sub-process's undo block.
`on <step>: compensation { <one step> }` is the undo block of one step.

```bpmnscript
process trip {
  error BOOKING_FAILED

  start Requested
  service BookCar(class: "com.example.trip.BookCar")
  service BookHotel(class: "com.example.trip.BookHotel")
  service Charge(class: "com.example.trip.Charge")
  end Done

  on BookCar: compensation {
    service CancelCar(class: "com.example.trip.CancelCar")
  }

  on BookHotel: compensation {
    subprocess UndoHotel {
      service ReleaseRoom(class: "com.example.trip.ReleaseRoom")
      service RefundDeposit(class: "com.example.trip.RefundDeposit")
    }
  }

  on error(BOOKING_FAILED) {
    throw compensation(BookCar)
  }
}
```

An undo block runs only for a step or sub-process that completed, in two cases: a `throw compensation` or `emit compensation` in an enclosing scope, or a cancel end giving up an `attempt` block the step sits in.
Without a target, `throw compensation` undoes the enclosing scope's completed work newest first and ends the path, and `emit compensation` waits for the undo and continues.
`throw compensation(BookCar)` and `emit compensation(BookCar)` undo that one step.
A named emit writes the name first: `emit compensation Undo(BookCar)`.
The target is a step of the block holding the throw, or, for a throw inside a host-less handler, also of the block around it, and resolves like a `goto` target.
The undo step of a repeated step can't be a target, since Operaton parses it inside the repetition.

A step or sub-process has one undo block.
An empty hosted block on a sub-process with its own undo block is allowed beside it, since Operaton deploys it and runs only the sub-process's block.
A hosted block holds one step, or nothing, which gives the step no undo, and a `subprocess` in the block holds several.
No `goto` can enter the step of a hosted block, and the step cannot host a handler.
The undo block carries no payload, and `on compensation` at process level is an error, since a process has no completed scope to reverse.
The undo block of a sub-process sees that sub-process's variables as they were when it completed.
The undo step of a step that is neither a sub-process nor repeated sees the variables as they are when the compensation runs.
Operaton doesn't carry compensation into the process a `call` starts, so a called process compensates its own work.

### Awaiting an event inline

`await <trigger>(<payload>)` is a step on the main flow: the path stops until the event arrives, then continues with the next statement.

```bpmnscript
process invoice-intake {
  var amount: number

  await message("Invoice Received")
  await timer("PT1H")
  await signal("Ready")
  await condition(amount > 100)
}
```

The awaitable triggers are `message`, `timer`, `signal`, `condition`, and [`link`](#link-events), with the same payloads as on `on`.
`await error`, `await escalation`, and `await compensation` are errors listing the legal words, and `await cancel` points at `end X cancel` and `on X: cancel` instead.
An `await` takes no host, binding, `alongside`, or body.
An optional name between the trigger and the payload, `await message Paid("Paid")`, makes it a `goto` target ([ADR-0026](../../docs/decisions/0026-intermediate-catch-events.md)).

### Link events

A link is a jump drawn as two events with no flow between them, a diagram's off-page connector.
`emit link` throws, `await link` catches, and the quoted link name, also their diagram label, pairs them.

```bpmnscript
process invoice-rework {
  var approved: boolean

  start InvoiceReceived
  user ReviewInvoice(assignee: "demo")
  if (!approved) {
    emit link ToRework("Rework")
  }
  end Approved

  await link AtRework("Rework")
  user ReworkInvoice(assignee: "demo")
  goto ReviewInvoice
}
```

`emit link` ends its path like a `goto`, so nothing written after it runs.
Nothing flows into a link catch, so the statement before an `await link` has to end the path: an `end`, a `throw`, a `goto`, an `emit link`, or a block whose every branch does.
A name has one `await link` in the whole file and any number of `emit link`.
Both ends sit in one container, as with `goto`, and an `emit link` can't reach into a `parallel` or `await { }` branch from outside it.

These are errors: an `emit link` with no catch, a `throw link`, a `goto` onto a link catch, `link` heading a branch of `await { }`, and an engine setting or listener on `emit link`, where the engine creates nothing to run it.
An `await link` that nothing emits is a warning, since an imported diagram may carry one.
Write `goto` to jump in your own source.
`link` exists so that a diagram carrying one imports and compiles back to the same two events ([ADR-0030](../../docs/decisions/0030-link-events-for-import-round-trip-symmetry.md)).

### Waiting on several triggers at once

`await { }` with two or more branches waits on every trigger at once and continues down whichever fires first, as an event-based gateway.
Each branch is a trigger, its payload and settings, and a body.
It carries no name, and `link` can't head one.
For a single trigger, write a plain `await`.

```bpmnscript
process order-fulfillment {
  await {
    message("PaymentReceived") {
      service ShipOrder(class: "com.example.orders.ShipOrder")
    }
    timer("P3D") {
      user ChaseCustomer(assignee: "collections")
    }
  }
}
```

Exactly one branch runs: when one trigger fires, the engine cancels the others.
A `condition` branch is checked as soon as the statement is reached, so a condition that already holds wins at once.
Two branches waiting on the same message or signal name are an error.

### Starting on an event

A process's own `start` can carry a trigger: `message`, `signal`, `timer`, or `condition`, with the payload it takes elsewhere.

```bpmnscript
process order-intake {
  start OrderReceived message("OrderReceived", label: "An order arrives")

  user ConfirmOrder(label: "Confirm the order", assignee: "demo")

  emit message NotifyWarehouse("WarehouseNotified", class: "com.example.demo.LogDelegate")

  throw message OrderAcknowledged("OrderAcknowledged", class: "com.example.demo.LogDelegate")
}
```

A message start's name has to be fixed text, since a process that hasn't started has no variables to evaluate an expression against.
`error`, `escalation`, and `compensation` on a process start are errors, because the engine would ignore them and start the process as if no trigger were written.
A start inside a subprocess, an attempt block, or a handler body takes no trigger, `initiator`, or `form`, since its container enters it.

A process can have several starts, so one process is started by hand and by a message alike:

```bpmnscript
process support-ticket {
  start ByAgent(label: "An agent opens a ticket")
  start ByEmail message("TicketEmailed", label: "A ticket arrives by email")

  user Triage(label: "Triage the ticket", assignee: "demo")

  end Resolved(label: "Ticket resolved")
}
```

A `start` takes no incoming flow, so it sits first, after another `start`, or after a statement that ends or redirects the flow, such as an `end`, a `throw`, or a `goto`.
Starts written back to back share the chain that follows, and a start after an `end` opens its own chain, which reaches shared steps by `goto`.
A start after a step whose flow still runs on is an error.

The engine limits how many starts a scope has, and each limit is an error:

- A subprocess, attempt block, or handler body has exactly one start, written first.
- A process has one plain or timer start, one message or signal start per name, and one condition start per condition.
- A body that doesn't open with a `start` gets a plain one from the compiler, which counts, so a plain or timer start further down is a second one.

A process with two or more starts that all carry a message, signal, or condition trigger can't be started by key, so it draws a warning.
The engine shows a start form only on the plain or timer start, so a `form` on any other start draws a warning too.

### Ending every path

`end X terminate` stops every running path in its scope at once ([ADR-0025](../../docs/decisions/0025-events-at-the-process-boundary.md)).

```bpmnscript
process stock-alert {
  start StockRunningLow signal("StockRunningLow", label: "Stock is running low")

  parallel {
    {
      user ReorderStock(label: "Reorder the stock", assignee: "demo")
    }
    {
      user EscalateToBuyer(label: "Escalate to the buyer", assignee: "demo")
      end OrderAbandoned terminate(label: "Abandon every path")
    }
  }

  end Restocked(label: "Stock restored")
}
```

A branch ending in `terminate` never reaches the join, so the join waits only for the branches that do.
`terminate` and `cancel` are the two triggers an `end` carries.
Any other is an error, since every other kind is raised with `throw`.

`stop` ends one path where it stands and writes no element ([ADR-0044](../../docs/decisions/0044-printing-the-original-flows-of-a-step.md)).
The step before it has no outgoing flow, which the engine ends exactly as it ends a path at an `end`, and the history records no end event.

```bpmnscript
process notify-and-review {
  start Received
  parallel {
    {
      service Notify(class: "com.example.Notify")
      stop
    }
    {
      user Review
    }
  }
  user Archive
  end Done
}
```

A branch that stops draws no flow to the join.
A join that fewer than two branches reach is not drawn, which leaves `Archive` here following `Review` alone.
A join that one flow still reaches is kept when it carries a label, job settings or listeners, since the author wrote those for it.
A wait state before `stop`, a user task, a receive task or an `await`, is fine: the path ends once the wait completes.
`stop` needs a step, an `await`, an `emit` or a `start` directly before it in its block, which makes these errors:

- `stop` as the first statement of a branch, since the gateway's flow would have no target,
- `stop` after an `if`, a `parallel`, a loop or another compound statement, since a join with no outgoing flow fails when it is stuck,
- `stop` right after a step with [routes](#routes-on-a-step), since the routes leave the step itself and an empty route has no step of its own to end,
- `stop` at the end of a `do` body, since the loop could never repeat it.

A statement after `stop` in its block can never run, which is an error as it is after `end`.
A variable named `stop` is written as the raw expression `"${stop}"`.

### Giving a block of work up

`attempt X { }` is a block of work that can be given up as a unit ([ADR-0029](../../docs/decisions/0029-work-that-can-be-given-up.md)).
It is a `subprocess` under another keyword, so it nests and takes a label, a repetition, settings, and handlers.
Inside it, `end X cancel` gives the block up, and beside it, `on X: cancel { }` says what happens next.

```bpmnscript
process seat-booking {
  var chargeDeclined: boolean

  start BookingRequested

  attempt BookAndPay(label: "Try to book and pay for the seat") {
    subprocess HoldSeat(label: "Hold the seat") {
      service HoldSeatTask(class: "com.example.booking.HoldSeat")

      on compensation {
        service ReleaseSeat(class: "com.example.booking.ReleaseSeat")
      }
    }

    service ChargeCard(class: "com.example.booking.ChargeCard")

    if (chargeDeclined) {
      end BookingAbandoned cancel(label: "Give up the booking")
    }

    service IssueTicket(class: "com.example.booking.IssueTicket")
  }

  user ConfirmBooking(label: "Confirm the booking", assignee: "demo")
  end BookingComplete

  on BookAndPay: cancel {
    user ApologizeToCustomer(label: "Apologize to the customer", assignee: "demo")
    end BookingCancelled
  }
}
```

Giving the block up runs the undo blocks of the steps inside it that had finished, newest first, then the handler.
Here `HoldSeat` has an undo block, so the seat is released before the apology.
`ChargeCard` has none, so nothing reverses it.
An enclosing scope keeps whatever it finished before the block started.
An `attempt` is not a database transaction: a charge taken or a message sent is reversed only by the undo blocks you write.

A cancel end gives up the block whose container it is in.
An `if`, a loop, a `parallel` or `await` branch inside the block, and a handler attached to one of its steps are still the block.
A nested `subprocess`, a host-less handler, and the process are not, so a cancel end there is an error.
A host-less `on cancel` is an error, and so is a cancel handler on anything but an `attempt`.

A cancel end in a block with no cancel handler deploys and then fails when a run reaches it, and a cancel handler on a block nothing gives up can never run, so either half without the other draws a warning.
An `attempt` with neither is an ordinary block of work.

## Reserved words

These words are keywords and can't be used as a plain name.
Write a step's name in backticks and a variable as `"${...}"`:

`alongside` `any` `attempt` `await` `boolean` `call` `date` `decide` `do` `each` `else` `emit` `end` `false` `for` `form` `goto` `if` `in` `json` `local` `null` `number` `on` `out` `parallel` `process` `receive` `script` `send` `sequentially` `service` `start` `step` `stop` `string` `subprocess` `then` `throw` `true` `until` `user` `var` `while`

Everything else is an ordinary name that has a special meaning only in position: the trigger words, `terminate`, `fail`, the timer particles `after`, `at`, and `every`, the binding fields `code` and `message`, the form type `enum`, the member words `input`, `output`, `field`, and `property`, `when`, `from` after a script fence, `properties` after `form`, every setting key, and every listener event but `start` and `end`.
So `var message: string`, `var timer: number`, and a step named `every` are all legal, and the editor highlights and completes these words only where they carry meaning.
Using a reserved word as a name, as in `if (date > deadline)`, is an error that states the word and suggests the `"${...}"` form.

## Diagnostics

The validator reports errors, which stop `build`, and warnings, which don't.
A message states the problem and, where it can, the fix: `emit error` points at `throw error`, and an unknown key states the element it is not valid on.
Most rules mirror a check Operaton makes when it deploys or runs a process, so the mistake shows in the editor instead of in the engine ([ADR-0013](../../docs/decisions/0013-validator-mirrors-parse-time-rules.md)). [`src/bpmn-script-validator.ts`](src/bpmn-script-validator.ts) holds the exact rules and wording.

Each rule is described with the construct it governs:

| Area                                                      | Where                                                                            |
| --------------------------------------------------------- | -------------------------------------------------------------------------------- |
| names and labels                                          | [Names and labels](#names-and-labels)                                            |
| variables, JUEL words, and condition types                | [Variables](#variables), [Expressions](#expressions)                             |
| empty bodies, unreachable steps                           | [Statements](#statements)                                                        |
| header values                                             | [The process header](#the-process-header)                                        |
| tasks, bindings, and forms                                | [Tasks](#tasks)                                                                  |
| keys, engine settings, and unkeyed values                 | [Engine settings](#engine-settings)                                              |
| parameters, fields, properties, listeners                 | [What an element carries](#what-an-element-carries)                              |
| `else fail`, parallel branches, script conditions, `goto` | [Control flow](#control-flow)                                                    |
| gateway labels, listeners and settings                    | [Gateway labels, listeners and settings](#gateway-labels-listeners-and-settings) |
| calls and repetition                                      | [Call activities](#call-activities), [Repetition](#repetition)                   |
| names, links, and starts across processes                 | [Several processes in one file](#several-processes-in-one-file)                  |
| triggers, handlers, timers, starts, links                 | [Events](#events)                                                                |
| reserved words                                            | [Reserved words](#reserved-words)                                                |

A trigger word outside the set its verb accepts, or a payload that doesn't fit its trigger, is an error listing the legal choices.

## Public API

```ts
import {
  createBpmnScriptServices, // factory: returns a fully wired Langium service container
  BpmnScriptLanguageMetaData, // file-extension constants (e.g. fileExtensions: ['.bpmnscript'])
  renderExpression, // serialize a parsed expression AST node to a "${...}" string
} from '@bpmn-script/language';
```

The AST types Langium generates from the grammar are re-exported from the package root, and `@bpmn-script/transform`'s `astToIr` consumes them.
They track the grammar, so `src/generated/ast.ts` after a build is the current list.

## Build and test

```bash
# From repo root
npm run build --workspace packages/language
npm test --workspace packages/language

# From this directory
npm run build    # runs langium generate + tsc
npm test
```

`langium:generate` and `langium:watch` are also available for IDE use.

## Source layout

| Path                                               | Purpose                                                                                                                                                                                                |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/bpmn-script.langium`                          | Grammar definition                                                                                                                                                                                     |
| `src/vocabulary.ts`                                | The trigger words, listener events, and attribute keys each element owns                                                                                                                               |
| `src/bpmn-script-validator.ts`                     | AST-level validator. Source of truth for the diagnostics                                                                                                                                               |
| `src/bpmn-script-document-validator.ts`            | Drops the link failure of a variable reference, since only a code position has a scope to resolve in                                                                                                   |
| `src/paren-items.ts`                               | Readers over an element's parens: the payload, the keyed settings, and the flags                                                                                                                       |
| `src/bpmn-script-scope-provider.ts`                | Resolves `goto` targets and a hosted handler's `host` within the enclosing container only                                                                                                              |
| `src/bpmn-script-linker.ts`                        | Replaces an unresolved `goto` or `host` message with a boundary explanation                                                                                                                            |
| `src/bpmn-script-parser-error-message-provider.ts` | Guidance for a reserved word used as an identifier                                                                                                                                                     |
| `src/bpmn-script-definition.ts`                    | Go to Definition from a call's `process` key to the `process` block of that name in the same file                                                                                                      |
| `src/bpmn-script-completion.ts`                    | Snippet completions for the structural keywords and for the settings an element holds                                                                                                                  |
| `src/bpmn-script-semantic-tokens.ts`               | Highlights the soft words (trigger, attribute key, parameter direction, listener event)                                                                                                                |
| `src/bpmn-script-hover.ts`                         | Hover content for a named statement, a code declaration and a variable, merged with Langium's own doc-comment hover                                                                                    |
| `src/bpmn-script-symbols.ts`                       | Outline symbol kinds per AST type, and the header text an `on` handler shows since it carries no `name`                                                                                                |
| `src/bpmn-script-value-converter.ts`               | Reads a raw template, `"${...}"` or `"#{...}"`, with the string escapes a literal gets                                                                                                                 |
| `src/bpmn-script-module.ts`                        | Langium dependency injection wiring                                                                                                                                                                    |
| `src/expression-render.ts`                         | `renderExpression(astNode): string`, serializing a parsed expression AST to `${...}` text                                                                                                              |
| `src/variable-symbol-provider.ts`                  | `VariableSymbolProvider`, collecting the declaring sites (a header `var`, a form field, a catch binding, an `input`/`output` parameter, a repetition's element) that `bpmn-script-references.ts` reads |
| `src/bpmn-script-references.ts`                    | Definition, references, rename and highlight for a variable, resolved through those declaring sites since no single AST node stands for one                                                            |
| `src/index.ts`                                     | Package re-exports                                                                                                                                                                                     |
| `src/generated/`                                   | Langium-generated files (git-ignored, rebuilt by `npm run build`)                                                                                                                                      |
| `textmate-postprocess.mjs`                         | Runs after `langium generate`: gives a hyphenated name its color back and adds a scope for numbers and operators                                                                                       |
| `syntaxes/`                                        | TextMate grammar (git-ignored, generated by `langium generate` and adjusted by `textmate-postprocess.mjs`). `packages/extension` layers an injection grammar over it for code inside a fenced script   |
