---
status: accepted
date: 2026-12-02
decision-makers: Marlon Kranz
---

# A process without a history time to live

## Context and Problem Statement

Operaton reads a process's `operaton:historyTimeToLive` when it deploys the definition.
`BpmnParse.validateAndSetHTTL` hands the process element to `HistoryTimeToLiveParser.parse`, which reads the attribute through `Element.attributeNS` under the Operaton and the Camunda namespace and gets null when it is absent.
An absent attribute takes the engine's configured `historyTimeToLive` (`HTTLParsedResult`, `systemDefaultConfigWillBeUsed`), and that configuration field defaults to null.
With `enforceHistoryTimeToLive` on, which is its default, a null result throws `ENGINE-12018 History Time To Live (TTL) cannot be null` and the deployment fails.
The engine skips the check for a deployment that is not new (`skipEnforceTtl = !deployment.isNew()`), such as one it parses again from its database.
So a process without a time to live deploys only on an engine that configures a default or turns enforcement off, and its definition then holds that default or null.
A null time to live gives the process's instances no removal time (`DefaultHistoryRemovalTimeProvider.calculateRemovalTime`), so history cleanup by removal time never removes them.
An empty attribute behaves differently from an absent one: `""` takes no fallback to the configured default, parses to null, and is refused under enforcement.

Thousands of models in the evaluation corpus set no time to live.
A rebuild that writes `P30D` into such a model deploys on a stock engine, but its definition holds 30 days where the original took the engine's default or none, so history cleanup removes instances the original kept.

How does a script state that its process sets no time to live, and what does the IR hold for it?

## Decision Drivers

- The rebuild of an imported process deploys on the engines the original deploys on, and keeps its history as long (ADR-0012).
- A script without the setting deploys on a stock engine.
- The IR mirrors the document, so a comparison of original and rebuilt IR sees an absent time to live as absent.
- The surface has unquoted keyword values, such as `binding: latest`, and a bare word under a header key refers to no variable.
- The validator mirrors what the engine refuses at deployment (ADR-0013), but whether this process deploys depends on engine configuration outside the script.

## Considered Options

- `historyTimeToLive: none`, an unquoted keyword value.
- `historyTimeToLive: null`.
- `historyTimeToLive: ""`.
- `historyTimeToLive: engineDefault`.
- Always `P30D`, with no way to write the absence.

## Decision Outcome

Chosen option: `historyTimeToLive: none`, because it states what the model holds in the shape keyword values have, and the absence survives the round trip.

A script without the setting compiles to `P30D` (`HISTORY_TIME_TO_LIVE`), so it deploys on a stock engine.
`historyTimeToLive: none` leaves the attribute out of the compiled process.
A quoted `"P<n>D"` or `"<n>"` is written as given.
A quoted `"none"` draws the shape error, whose help offers `none`, since the engine would try to read the text as a number and refuse it.

The IR mirrors the document.
An absent `historyTimeToLive` is absent in the IR whether it comes from an import or from `none`, the compiler alone writes `P30D`, and the exporter writes the attribute only when the IR holds it.
The printer writes `historyTimeToLive: none` for an absent one and leaves `P30D` out, so a process with `P30D` prints as a script without the setting, and both compile to the same IR.
The importer carries an absent attribute without a warning, since it drops and rewrites nothing.
An empty `historyTimeToLive=""` imports absent with a `rewritten` warning, since Operaton falls back to its configured default only for an absent attribute, so the two differ only on an engine that sets a default.

`none` draws a warning: `this process deploys only on an engine that sets a default time to live or does not enforce one`.
Its help suggests a duration such as `"P30D"` unless the target engine sets a default or does not enforce one.
It is a warning because a stock engine refuses the process while the engine its model came from may deploy it, and an error would refuse that script.

### Consequences

- Good, because a rebuilt process without a time to live deploys on the same engines as the original and keeps its history as long.
- Good, because the comparison of original and rebuilt IR needs no rule that equates an absent time to live with `P30D`.
- Good, because a script without the setting deploys on a stock engine.
- Bad, because a script with `none` fails on a stock engine with `ENGINE-12018`, and the validator can only warn, since the configuration that decides it lives in the engine.
- Bad, because every imported process without a time to live prints a script that draws this warning.

### Confirmation

The validator table in `packages/language/test/validating.test.ts` pins `none` with its warning and a quoted `"none"`, a bare `P90D` and the other refused values with the shape error, and `packages/language/test/completion.test.ts` the `none` value offered after the key.
`packages/transform/test/ast-to-ir.test.ts` and `packages/transform/test/ir-to-xml.test.ts` pin the compiled IR field and the exported attribute for `none`, an absent setting and a quoted value.
`packages/transform/test/xml-to-ir.test.ts` pins the absent attribute imported without a warning and the empty one imported absent with its `rewritten` warning, and `packages/transform/test/ir-to-dsl.test.ts` the printed header, re-parsed and compiled.
`tests/process-settings.round-trip.test.ts` takes a process without a time to live through the round trip, and `tests/e2e/time-to-live-and-gateways.test.ts` deploys the original and the rebuild on an engine with enforcement off, where both definitions hold no time to live, and on a stock engine, which refuses both.

## Pros and Cons of the Options

### `historyTimeToLive: none`

- Good, because it reads as what the model holds and follows the shape of `binding: latest`.
- Bad, because `none` is one more keyword value to learn.

### `historyTimeToLive: null`

- Good, because it is the word a programmer expects for an absent value.
- Bad, because it reads as a literal value standing in the setting, where the setting means the absence of a value.

### `historyTimeToLive: ""`

- Bad, because Operaton reads an empty attribute differently from an absent one: it takes no fallback to the configured default and is refused under enforcement.

### `historyTimeToLive: engineDefault`

- Bad, because it is a new and longer word, and it describes what one engine does with the absence.

### Always `P30D`

- Good, because every rebuild deploys on a stock engine.
- Bad, because a rebuild of a process without a time to live keeps its history for 30 days where the original kept it for the engine's default or indefinitely.

## More Information

`HISTORY_TIME_TO_LIVE_NONE` and the header keys live in `packages/language/src/vocabulary.ts`, and `HISTORY_TIME_TO_LIVE` in `packages/transform/src/ir-to-xml.ts`.
The lowering is `historyTimeToLive` in `packages/transform/src/ast-to-ir.ts`, the printer `buildProcessHeader` in `packages/transform/src/ir-to-dsl.ts`, and the warning `NO_HISTORY_TIME_TO_LIVE_MESSAGE` in `packages/language/src/bpmn-script-validator.ts`.
The engine behaviour was read from `BpmnParse.java`, `HistoryTimeToLiveParser.java`, `ProcessEngineConfigurationImpl.java`, `ConfigurationLogger.java` and `DefaultHistoryRemovalTimeProvider.java` in Operaton 2.1.0.
