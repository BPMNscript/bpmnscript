/**
 * Refusals raised by `xmlToIr` (content the IR cannot express; lossless drops
 * warn instead), plus {@link LayoutError} from `irToXml`.
 */

import {
  BOUNDARY_TRIGGERS,
  diagnosticText,
  EMIT_TRIGGERS,
  END_TRIGGERS,
  FORM_CONSTRAINT_NAMES,
  formatPlainWordList,
  HANDLER_START_TRIGGERS,
  START_TRIGGERS,
  THROW_TRIGGERS,
} from '@bpmn-script/language';

/**
 * A message is a headline naming what is wrong and where, then at most one
 * `note: ...` line and at most one `help: ...` line, which state the engine
 * behaviour in plain words. `detail` fields hold only the short cause the
 * headline quotes, so they stay stable keys to group by.
 *
 * Subclasses `declare` their fields so class field initializers cannot
 * overwrite what `Object.assign` wrote after `super()`.
 */
export abstract class UnsupportedConstructError extends Error {
  constructor(
    headline: string,
    lines: readonly string[],
    detail: Record<string, unknown>,
  ) {
    super(diagnosticText(headline, ...lines));
    this.name = new.target.name;
    Object.assign(this, detail);
  }
}

/**
 * Input that cannot be read as a BPMN document at all, such as XML that does
 * not parse or a flow whose end names nothing: a host reports it as bad input,
 * while any other exception from `xmlToIr` is a bug.
 */
export class MalformedDocumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MalformedDocumentError';
  }
}

/**
 * Keeps a quoted value on its headline or note line, and its whitespace
 * visible: it is often why the value is reported.
 */
export function oneLine(text: string): string {
  return text.replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t');
}

function quotedList(words: readonly string[], conjunction: 'and' | 'or') {
  return formatPlainWordList(
    words.map((word) => `'${word}'`),
    conjunction,
  );
}

const SERVICE_TASK_FORMS = [
  ['a Java class', "'operaton:class', or its deprecated alias 'camunda:class'"],
  ['an expression', "'operaton:expression'"],
  ['a delegate expression', "'operaton:delegateExpression'"],
  [
    'an external task topic',
    `'operaton:type="external"' with 'operaton:topic'`,
  ],
  [
    'a built-in mail or shell task with its fields',
    `'operaton:type="mail"' or 'operaton:type="shell"' with their 'operaton:field' children`,
  ],
  ['a decision reference on a business rule task', "'operaton:decisionRef'"],
  ['a connector', "'operaton:connector' with its 'operaton:connectorId'"],
] as const;

export const SERVICE_TASK_FORM_ATTRIBUTES = formatPlainWordList(
  SERVICE_TASK_FORMS.map(([, attributes]) => attributes),
  'and',
);

function formLines(
  forms: readonly (readonly [prose: string, attributes: string])[],
): readonly string[] {
  return [
    `help: the supported forms are ${formatPlainWordList(
      forms.map(([prose, attributes]) => `${prose} (${attributes})`),
    )}`,
  ];
}

/** Closes a refusal of the execution form itself, not of a setting beside it. */
export const SERVICE_TASK_FORM_LINES = formLines(SERVICE_TASK_FORMS);

/** A thrown message takes the code and external forms, the first four rows. */
export const THROWN_MESSAGE_FORM_LINES = formLines(
  SERVICE_TASK_FORMS.slice(0, 4),
);

/**
 * Operaton applies the same mandatory-discriminator rule to every tag its
 * service-task factory runs, so `subject` names which one refused.
 */
export class UnsupportedServiceTaskFormError extends UnsupportedConstructError {
  declare readonly serviceTaskId: string;
  declare readonly construct: string;
  declare readonly subject: string;

  constructor(
    serviceTaskId: string,
    construct: string,
    subject = 'Service task',
    ...notes: string[]
  ) {
    super(
      `${subject.toLowerCase()} '${serviceTaskId}' uses an unsupported execution form: ${construct}`,
      notes,
      { serviceTaskId, construct, subject },
    );
  }
}

export class UnsupportedFormFieldTypeError extends UnsupportedConstructError {
  declare readonly elementId: string;
  declare readonly fieldId: string;
  declare readonly fieldType: string;

  constructor(
    elementId: string,
    fieldId: string,
    fieldType: string,
    noun: 'form field' | 'form property' = 'form field',
  ) {
    super(
      `${noun} '${fieldId}' on '${elementId}' has the unsupported type '${fieldType}'`,
      [
        `note: the supported ${noun} types are ${quotedList(['string', 'long', 'boolean', 'date', 'enum'], 'and')}`,
      ],
      { elementId, fieldId, fieldType },
    );
  }
}

const REGISTERED_VALIDATOR_NAMES = quotedList(
  FORM_CONSTRAINT_NAMES.filter((name) => name !== 'validator'),
  'and',
);

/** Closes a refusal of the constraint's name, not of its config or count. */
export const FORM_CONSTRAINT_NAME_LINES: readonly string[] = [
  `note: Operaton registers ${REGISTERED_VALIDATOR_NAMES}, reads a custom validator class or expression off 'validator', and fails the deployment on any other name`,
];

export class UnsupportedFormFieldConstraintError extends UnsupportedConstructError {
  declare readonly elementId: string;
  declare readonly fieldId: string;
  declare readonly constraintName: string;
  declare readonly detail: string;

  constructor(
    elementId: string,
    fieldId: string,
    constraintName: string,
    detail: string,
    ...notes: string[]
  ) {
    super(
      `constraint '${constraintName}' on form field '${fieldId}' of '${elementId}' cannot be imported: ${detail}`,
      notes,
      { elementId, fieldId, constraintName, detail },
    );
  }
}

export const SUPPORTED_KINDS_MESSAGE =
  'note: BPMNscript imports events, tasks, exclusive, parallel, inclusive and event-based gateways, ' +
  'embedded subprocesses, attempt blocks, call activities and sequence flows';

export class UnsupportedElementError extends UnsupportedConstructError {
  declare readonly qname: string;
  declare readonly elementId?: string;

  constructor(qname: string, elementId?: string) {
    super(
      (elementId ? `element '${elementId}' ` : 'an element ') +
        `of the kind '${qname}' cannot be imported`,
      [SUPPORTED_KINDS_MESSAGE],
      { qname, elementId },
    );
  }
}

export const VARIABLE_NAME_RULE =
  'BPMNscript writes a variable name in backticks when the plain form cannot spell it, and a name with a line break has no spelling';

/**
 * The engine reads and writes a variable under its exact name, and the script
 * writes any name in backticks except an empty one or one with a line break.
 */
export class UnsupportedVariableNameError extends UnsupportedConstructError {
  declare readonly elementId: string;
  declare readonly attribute: string;
  declare readonly variableName: string;
  declare readonly detail: string;

  constructor(elementId: string, attribute: string, variableName: string) {
    const detail = `${attribute} names the variable '${oneLine(variableName)}', which BPMNscript cannot write back unchanged`;
    super(
      `element '${elementId}' cannot be imported: ${detail}`,
      [`note: ${VARIABLE_NAME_RULE}`],
      { elementId, attribute, variableName, detail },
    );
  }
}

export class UnsupportedCallActivityError extends UnsupportedConstructError {
  declare readonly elementId: string;
  declare readonly detail: string;

  constructor(elementId: string, detail: string, ...notes: string[]) {
    super(
      `call activity '${elementId}' cannot be imported: ${detail}`,
      [
        ...notes,
        "help: name a 'calledElement', and map variables with 'source' or 'sourceExpression' and 'target', or 'variables=\"all\"'",
      ],
      { elementId, detail },
    );
  }
}

type EventPosition = 'start' | 'end' | 'intermediate throw' | 'boundary';

export class UnsupportedEventDefinitionError extends UnsupportedConstructError {
  declare readonly elementId: string;
  declare readonly eventKind: EventPosition;
  declare readonly definitionType: string;

  constructor(
    elementId: string,
    eventKind: EventPosition,
    definitionType: string,
  ) {
    super(
      `${eventKind} event '${elementId}' carries an unsupported ` +
        `${friendlyEventDefinition(definitionType)} definition '${definitionType}'`,
      supportedKindsLines(eventKind),
      { elementId, eventKind, definitionType },
    );
  }
}

/**
 * Cancel is named apart since the trigger table does not record that it needs
 * a cancellable host.
 */
const BOUNDARY_TRIGGERS_BUT_CANCEL = BOUNDARY_TRIGGERS.filter(
  (word) => word !== 'cancel',
);

const END_EVENT_TRIGGERS = [
  ...END_TRIGGERS.filter((word) => word !== 'cancel'),
  ...THROW_TRIGGERS,
];

export const HANDLER_TRIGGER_NOTE = `note: an event handler catches one ${quotedList(HANDLER_START_TRIGGERS, 'or')} trigger on its single start event`;

export const THROW_CODE_HELP =
  'help: give a throw or emit the code or name its kind requires, and a compensation at most the step it undoes';

export class UnsupportedEventFeatureError extends UnsupportedConstructError {
  declare readonly elementId: string;
  declare readonly detail: string;

  constructor(elementId: string, detail: string, ...lines: string[]) {
    super(`element '${elementId}' cannot be imported: ${detail}`, lines, {
      elementId,
      detail,
    });
  }
}

export class UnsupportedLoopCharacteristicsError extends UnsupportedConstructError {
  declare readonly elementId: string;
  declare readonly loopType: string;
  declare readonly detail: string;

  constructor(
    elementId: string,
    loopType: string,
    detail: string,
    ...notes: string[]
  ) {
    super(`repetition on '${elementId}' cannot be imported: ${detail}`, notes, {
      elementId,
      loopType,
      detail,
    });
  }
}

export class UnsupportedDocumentError extends UnsupportedConstructError {
  declare readonly detail: string;

  constructor(detail: string, ...notes: string[]) {
    super(`the document cannot be imported: ${detail}`, notes, { detail });
  }
}

export class UnsupportedExtensionFormError extends UnsupportedConstructError {
  declare readonly elementId: string;
  declare readonly detail: string;

  constructor(elementId: string, detail: string, ...notes: string[]) {
    super(
      `the Operaton extension content on '${elementId}' cannot be imported: ${detail}`,
      notes,
      { elementId, detail },
    );
  }
}

export class UnsupportedFormReferenceError extends UnsupportedConstructError {
  declare readonly elementId: string;
  declare readonly detail: string;

  constructor(elementId: string, detail: string, ...notes: string[]) {
    super(
      `form reference on '${elementId}' cannot be imported: ${detail}`,
      notes,
      { elementId, detail },
    );
  }
}

/**
 * A sequence-flow condition the engine refuses (`xsi:type` other than
 * `tFormalExpression`), runs as a script (`language`), or evaluates to text.
 */
export class UnsupportedConditionExpressionError extends UnsupportedConstructError {
  declare readonly elementId: string;
  declare readonly detail: string;

  constructor(elementId: string, detail: string, ...notes: string[]) {
    super(`condition on '${elementId}' cannot be imported: ${detail}`, notes, {
      elementId,
      detail,
    });
  }
}

/**
 * The shapes the engine source shows failing on every run of an element
 * (never on some data, a classpath or an API call). A harness groups on this
 * key, so a key never changes its meaning and a new one needs a refusal site.
 */
export const ALWAYS_FAILING_SHAPES = [
  'flow-condition-without-opener',
  'flow-condition-text-around-template',
  'flow-condition-empty',
  'conditional-event-condition-without-opener',
  'conditional-event-condition-text-around-template',
  'conditional-event-condition-empty',
  'completion-condition-without-opener',
  'completion-condition-text-around-template',
  'completion-condition-empty',
  'delegate-expression-not-one-template',
  'task-listener-blank-class',
  'task-property-without-dst',
  'task-property-link-without-src',
  'task-date-unreadable',
  'task-priority-not-a-number',
  'loop-cardinality-text-around-template',
  'transaction-without-start',
  'class-name-holding-expression',
] as const;

export type AlwaysFailingShape = (typeof ALWAYS_FAILING_SHAPES)[number];

/**
 * A model Operaton deploys, with an element that fails every time it runs. A
 * host tells it from every other refusal by this class and its `shape`; the
 * message names the element and, in its note, the cause.
 */
export class ElementFailsEveryRunError extends UnsupportedConstructError {
  declare readonly elementId: string;
  declare readonly shape: AlwaysFailingShape;

  constructor(
    elementId: string,
    shape: AlwaysFailingShape,
    subject: string,
    ...notes: string[]
  ) {
    super(`the model deploys, but ${subject} fails every time it runs`, notes, {
      elementId,
      shape,
    });
  }
}

/**
 * A gateway shape without a faithful form. For a deployment failure `detail`
 * is the engine's own wording, so the refusal reads as that error would.
 */
export class UnsupportedGatewayShapeError extends UnsupportedConstructError {
  declare readonly elementId: string;
  declare readonly detail: string;

  constructor(
    elementId: string,
    detail: string,
    kind: 'exclusive' | 'parallel' = 'exclusive',
    lines: readonly string[] = [
      `note: Operaton fails the deployment with "${detail}", so no running process exists to write back`,
      'help: give every route but the fallback a condition, and name the ' +
        "fallback in the gateway's 'default'",
    ],
  ) {
    super(`${kind} gateway '${elementId}' cannot be imported`, lines, {
      elementId,
      detail,
    });
  }
}

export class UnsupportedErrorMappingError extends UnsupportedConstructError {
  declare readonly elementId: string;
  declare readonly detail: string;

  constructor(elementId: string, detail: string, ...notes: string[]) {
    super(
      `error mapping on '${elementId}' cannot be imported: ${detail}`,
      notes,
      { elementId, detail },
    );
  }
}

export class UnsupportedAssignmentError extends UnsupportedConstructError {
  declare readonly elementId: string;
  declare readonly detail: string;

  constructor(elementId: string, detail: string, ...notes: string[]) {
    super(`assignment on '${elementId}' cannot be imported: ${detail}`, notes, {
      elementId,
      detail,
    });
  }
}

function friendlyEventDefinition(definitionType: string): string {
  const local = definitionType.replace(/^.*:/, '');
  return local.replace(/EventDefinition$/, '').toLowerCase() || 'special';
}

function supportedKindsLines(eventKind: EventPosition): string[] {
  switch (eventKind) {
    case 'start':
      return [
        `note: a plain start event carries no definition, a process's start supports ${quotedList(START_TRIGGERS, 'or')}, ` +
          `and an event handler's start supports ${quotedList(HANDLER_START_TRIGGERS, 'or')}`,
      ];
    case 'end':
      return [
        `note: a typed end event supports ${quotedList(END_EVENT_TRIGGERS, 'or')}, ` +
          "plus 'cancel' inside a block that can be given up",
      ];
    case 'intermediate throw':
      return [`note: an emit supports ${quotedList(EMIT_TRIGGERS, 'or')}`];
    case 'boundary':
      return [
        `note: a boundary event supports ${quotedList(BOUNDARY_TRIGGERS_BUT_CANCEL, 'or')}, ` +
          "plus 'cancel' on a block that can be given up",
      ];
  }
}

/**
 * `bpmn-auto-layout` throws on some valid flow shapes. `xml` is the document
 * without `bpmndi:`, which Operaton deploys the same, as a fallback.
 */
export class LayoutError extends Error {
  readonly xml: string;

  constructor(xml: string, cause: unknown) {
    const causeMessage = cause instanceof Error ? cause.message : String(cause);
    super(`'bpmn-auto-layout' failed to lay out the process: ${causeMessage}`);
    this.name = 'LayoutError';
    this.xml = xml;
  }
}
