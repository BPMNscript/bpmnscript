---
status: accepted
date: 2026-12-03
decision-makers: Marlon Kranz
---

# What a call or decision step pins: a case, a tenant and a version tag

## Context and Problem Statement

A call activity and a business rule task name another definition and say which deployed version of it to run.
Operaton reads three more facts off the element that the script had no spelling for.
A call activity starts a case instead of a process when it carries `operaton:caseRef` in place of `calledElement`.
The definition is looked up in a tenant, and it can be selected by the version tag it carries.
The importer refused each of them, and the evaluation corpus holds many models that carry one.

`BpmnParse.parseCallActivity` accepts exactly one of `calledElement` and `caseRef`, and a document with both or neither fails the deployment.
With `caseRef` the behaviour is `CaseCallActivityBehavior`, and the binding, version and tenant are read from `caseBinding`, `caseVersion` and `caseTenantId`, where a process call reads `calledElementBinding`, `calledElementVersion` and `calledElementTenantId`.
The version tag keeps the attribute name `calledElementVersionTag` on both.
`variableMappingClass` and `variableMappingDelegateExpression` are read on the `calledElement` branch only, so a case call runs no mapper, while `in`, `out` and the business key are read the same way for both.
A business rule task with a `decisionRef` reads `decisionRefBinding`, `decisionRefVersion`, `decisionRefVersionTag` and `decisionRefTenantId` through the same four parsers.

`parseBinding` knows `deployment`, `latest`, `version` and `versionTag`, and any other word leaves the binding null, which is read as latest.
The `version` and `versionTag` bindings without their attribute fail the deployment, and the attribute without its binding is read and never used.
`parseTenantId` ignores an empty tenant and turns any other text into a value provider, so an expression is allowed.
`CallableElementUtil` resolves latest, version and version tag in the resolved tenant, and a deployment binding looks the key up in the caller's deployment and ignores the tenant.
Without a tenant, `BaseCallableElement` uses the tenant of the caller.
The case lookup has no version-tag branch, so a case call bound by tag finds no definition and `CaseCallActivityBehavior.startInstance` fails on every run.
`cmmnEnabled` is true by default, so a case call runs on a default engine.

Which spelling carries these facts without a new statement, which combinations does the validator refuse, and what does the import do with a shape the script cannot say?

## Decision Drivers

- A step carries its settings in the parens, and a new statement keyword reserves a word (ADR-0011).
- A document the validator passes should deploy and run (ADR-0013), and the importer refuses what the engine refuses and warns on what it never reads (ADR-0012).
- An illegal combination should be unrepresentable in the IR where the type can say so, as ADR-0021 sets for engine attributes.
- No existing reader of `calledElement` should change type, since the call target of a process call is read in many places.
- A form reference takes a version binding and the engine refuses a version tag there, so the type that admits a tag must not reach a form reference.

## Considered Options

- A `case` statement beside `call`, which reads well for a case but reserves a word and repeats every setting and member rule of `call` for a step that differs in one attribute.
- `case:` beside `process:` on the call statement, exactly one of the two, which adds one setting key and keeps `binding`, `version`, `tenant`, `businessKey`, `in` and `out` as they are.
- `binding: versionTag` with the tag in a second setting, which mirrors the XML but allows a binding without its tag and a tag without its binding, the two shapes the engine refuses or ignores.
- `versionTag:` alone selecting the version-tag binding, as `version:` selects the version binding, which leaves no way to write either mismatch.
- A tenant on `call` only, which would leave a decision step with a tenant the document carries and the script drops.
- `tenant:` on `call` and on `decide` with a `decision`, which covers both elements that read one.

## Decision Outcome

Chosen options: `case:` beside `process:`, `versionTag:` as a binding of its own, and `tenant:` on `call` and on `decide`.

```bpmnscript
process claim-handling {
  start Received
  call ReviewClaim(case: "claim-review", binding: deployment) {
    in claimId
    out verdict
  }
  call Bill(process: "billing", versionTag: "2024.1", tenant: "acme")
  decide Score(decision: "risk-score", versionTag: "v3", tenant: "${tenantId}", resultVariable: "score")
  end Done
}
```

A call names what it starts with exactly one of `process` and `case`, and the validator refuses a call with both or neither.
The IR keeps the key in `calledElement` and adds `calls?: 'case'` to a `CallActivity`, so a process call is unchanged and no reader of `calledElement` changes type.
`binding`, `version`, `tenant`, `businessKey`, `in` and `out` work on a case call as on a process call, and the compiler writes the binding attributes under their `case` names.
A case call with a `mapper` or `mapperDelegate` is an error, since the engine never reads one there, and so is a case call with `versionTag`, since the engine has no lookup of a case by tag.
On import a mapper beside `caseRef` is dropped with a warning, and `caseBinding="versionTag"` is refused as an unsupported call activity, since the call fails whenever it runs.

`versionTag: "<tag>"` selects the version-tag binding by itself, so it excludes `binding` and `version`, and the validator reports the combination with a help that lists the three ways to pin a version.
The IR type is `CallableBinding`, a `VersionBinding` or `{ kind: 'versionTag'; versionTag: string }`, on a `CallActivity` and on the decision binding only.
A form reference keeps `VersionBinding`.
On import a tag without its binding is dropped with a warning, as a `version` without its binding is, and the binding without a tag is refused, since the engine fails the deployment.
An empty tag beside the binding is refused as well, since no definition carries an empty tag and the step fails whenever it runs.

`tenant: "<id>"` takes text or a template, and an empty value is an error.
Beside `binding: deployment` it draws a warning, since the engine ignores the tenant there.
The IR field is `tenantId?: string` on `CallActivity` and on the decision binding, and absent means the tenant of the caller.
On import an empty tenant attribute is dropped with a warning, and an attribute of the other callee kind, such as `calledElementTenantId` on a case call or `caseBinding` on a process call, is dropped with a warning too, since the engine never reads it.
The exporter and the printer write `binding`, `version`, `versionTag` and `tenant` in that order.

`decide` takes the same four keys only with a `decision`, since the engine reads them only on a step that evaluates a decision table.

### Consequences

- Good, because a case call, a tenant and a version tag round-trip through the script with the settings the engine reads, and a model that carries one imports instead of refusing.
- Good, because the version-tag spelling has no mismatch to refuse in the script, and the IR cannot carry a tag on a form reference.
- Good, because a process call keeps its IR, so every reader of `calledElement` stays as it was.
- Bad, because `case` and `process` are two spellings of one slot, and a reader who sees `call X(case: "k")` has to know the call starts a case.
- Bad, because a case call bound by tag, which the engine deploys and fails on every run, is refused on import and cannot be carried.
- Bad, because the version-tag attribute keeps its process name `calledElementVersionTag` on a case call, an irregularity the exporter has to know.

### Confirmation

`packages/language/test/validating.test.ts` pins the target rule, the case-call refusals, the version-tag exclusion, the empty values and the tenant warning, each with its exact message.
`packages/transform/test/ast-to-ir.test.ts` and `packages/transform/test/ir-to-xml.test.ts` pin the IR and the attributes per callee kind, and `packages/transform/test/xml-to-ir.test.ts` pins each drop and refusal.
`packages/transform/test/ir-to-dsl.test.ts` re-parses every printed pin through the compiler.

## More Information

The keys are declared in `packages/language/src/vocabulary.ts` (`CALL_TARGET_KEYS`, `CALLABLE_PIN_KEYS`), the IR types in `packages/transform/src/ir/types.ts`, and the import in `packages/transform/src/xml-to-ir.ts`.
The call and decision sections of the [language reference](../../packages/language/README.md#call-activities) show the syntax.

Related decisions: ADR-0019 (the call's variable mapping, which a case call shares except for the mapper).
ADR-0012 and ADR-0013 (the import contract and the validator rules this record follows).
ADR-0021 (engine attributes as named IR fields).
