import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

import { ir as parseIr } from './helpers/parse.js';
import {
  createModdle,
  irToXml,
  HISTORY_TIME_TO_LIVE,
  SERVICE_TASK_LIKE_TAG,
} from '../src/ir-to-xml.js';
import {
  around,
  boundaryEvent,
  builtinBinding,
  callActivity,
  chained,
  chainedSub,
  classBinding,
  conditionDef,
  delegateBinding,
  edge,
  errorDef,
  escalationDef,
  eventHandler,
  exprBinding,
  externalBinding,
  flowChain,
  ioParam,
  linkDef,
  mapEntry,
  mapValue,
  messageDef,
  minimalProcess,
  processIr,
  scriptTask,
  serviceTask,
  signalDef,
  textValue,
  timerDef,
  triggeredSub,
  typedEvent,
} from './helpers/ir-fixtures.js';
import type {
  BpmnProcess,
  CallActivity,
  CatchEventDefinition,
  FlowElement,
  FormField,
  FormProperty,
  FormReference,
  Gateway,
  IoMapped,
  LoopCharacteristics,
  ScriptSource,
  ServiceTask,
  ServiceTaskBinding,
  VariableDeclaration,
} from '../src/ir/types.js';
import { xmlToIr } from '../src/xml-to-ir.js';

/**
 * Every event identity at once: an error handler and a compensation handler
 * inside a sub-process, alongside escalation and signal handlers, a message
 * handler, and the matching throws.
 */
const eventIr: BpmnProcess = {
  ...chained(
    [
      { kind: 'startEvent', id: 'PStart' },
      chainedSub(
        'OuterSub',
        [
          { kind: 'startEvent', id: 'OSubStart' },
          { kind: 'userTask', id: 'OWork' },
          { kind: 'endEvent', id: 'OSubEnd' },
        ],
        {
          unwired: [
            eventHandler(
              'ErrHandler',
              'ErrStart',
              errorDef('PF', { codeVariable: 'c', messageVariable: 'm' }),
            ),
            eventHandler('CompHandler', 'CompStart', { kind: 'compensation' }),
          ],
        },
      ),
      typedEvent('intermediateThrowEvent', 'EmitEsc', escalationDef('LS')),
      typedEvent('intermediateThrowEvent', 'EmitSig', signalDef('Cancelled')),
      typedEvent('intermediateThrowEvent', 'EmitComp', {
        kind: 'compensation',
      }),
      typedEvent('endEvent', 'ThrowPF', errorDef('PF')),
    ],
    {
      unwired: [
        eventHandler('EscHandler', 'EscStart', escalationDef('LS', 'v'), false),
        eventHandler('MsgHandler', 'MsgStart', messageDef('PaymentReceived')),
        eventHandler('SigHandler', 'SigStart', signalDef('Cancelled'), false),
      ],
    },
  ),
  errorDecls: [{ name: 'PF', code: 'PF', message: 'boom' }],
};

/** A transaction whose body holds a sub-process, so the expansion hint has to descend. */
const transactionIr: BpmnProcess = chained([
  { kind: 'startEvent', id: 'PStart' },
  {
    ...chainedSub('Book', [
      { kind: 'startEvent', id: 'TxStart' },
      chainedSub('Settle', [
        { kind: 'startEvent', id: 'SStart' },
        { kind: 'userTask', id: 'Ledger' },
        { kind: 'endEvent', id: 'SEnd' },
      ]),
      typedEvent('endEvent', 'GiveUp', { kind: 'cancel' }),
    ]),
    element: 'transaction',
  },
  { kind: 'endEvent', id: 'PEnd' },
]);

describe('irToXml: document', () => {
  // The golden is what the engine E2E deploys. The example holds no
  // sub-process, so this also pins that the expansion hint is only added for one.
  it('serializes the invoice example byte-for-byte as the generated golden', async () => {
    const source = readFileSync(
      new URL(
        '../../../examples/spring-boot/processes/invoice-approval.bpmnscript',
        import.meta.url,
      ),
      'utf-8',
    );
    expect(await irToXml([await parseIr(source)])).toBe(
      readFileSync(
        new URL(
          '../../../tests/golden/invoice-approval-generated.bpmn',
          import.meta.url,
        ),
        'utf-8',
      ),
    );
  });

  // The second host exists one container down, which is why the message names
  // the container rule rather than an unknown id.
  it.each<[string, BpmnProcess, string | RegExp]>([
    [
      'two elements sharing an id, naming the moddle warning',
      minimalProcess([
        { kind: 'task', id: 'X' },
        { kind: 'task', id: 'X' },
      ]),
      /duplicate ID/,
    ],
    [
      'a default flow that does not exist, naming the gateway kind',
      minimalProcess([
        { kind: 'inclusiveGateway', id: 'Fork', defaultFlowId: 'F_absent' },
      ]),
      'inclusiveGateway "Fork" declares default flow "F_absent"',
    ],
    [
      'a default flow on a repeated step, which the engine can never take',
      minimalProcess([
        {
          kind: 'userTask',
          id: 'T',
          loop: { cardinality: '2' },
          defaultFlowId: 'F',
        },
      ]),
      'userTask "T" is repeated and declares default flow "F", which the engine can never take.',
    ],
    [
      'a boundary event whose host sits inside a sub-process',
      minimalProcess([
        chainedSub('Sub', [{ kind: 'userTask', id: 'Host' }]),
        boundaryEvent('Boundary_Host_x', 'Host', messageDef('Ping')),
      ]),
      'BoundaryEvent "Boundary_Host_x" is attached to "Host", which is not a flow element of this container.',
    ],
    [
      'a compensation handler with a sequence flow',
      minimalProcess(
        [
          { kind: 'userTask', id: 'Host' },
          { kind: 'userTask', id: 'Undo' },
          {
            ...boundaryEvent('B', 'Host', { kind: 'compensation' }),
            compensationHandler: 'Undo',
          },
          { kind: 'endEvent', id: 'E' },
        ],
        [edge('Undo', 'E', { id: 'F_undo' })],
      ),
      'Compensation handler "Undo" has sequence flow "F_undo", which the engine refuses.',
    ],
    [
      "a compensation handler outside the boundary's container",
      minimalProcess([
        { kind: 'userTask', id: 'Host' },
        chainedSub('Sub', [{ kind: 'userTask', id: 'Undo' }]),
        {
          ...boundaryEvent('B', 'Host', { kind: 'compensation' }),
          compensationHandler: 'Undo',
        },
      ]),
      'BoundaryEvent "B" refers to compensation handler "Undo", which is not an activity of this container.',
    ],
    [
      'a compensation handler that is an event',
      minimalProcess([
        { kind: 'userTask', id: 'Host' },
        { kind: 'endEvent', id: 'Undo' },
        {
          ...boundaryEvent('B', 'Host', { kind: 'compensation' }),
          compensationHandler: 'Undo',
        },
      ]),
      'BoundaryEvent "B" refers to compensation handler "Undo", which is not an activity of this container.',
    ],
    [
      'a compensation throw targeting nothing in its process',
      minimalProcess([
        typedEvent('intermediateThrowEvent', 'Undo', {
          kind: 'compensation',
          activityRef: 'Absent',
        }),
      ]),
      'A compensation throw in process "p" targets "Absent", which that process does not hold.',
    ],
  ])('refuses %s', async (_title, ir, message) => {
    await expect(irToXml([ir])).rejects.toThrow(message);
  });
});

/** moddle writes the `$type` name with its first letter lowered. */
function serviceTaskLikeXmlTag(element: ServiceTask['element']): string {
  return SERVICE_TASK_LIKE_TAG[element ?? 'service'].replace(
    /:[A-Z]/,
    (prefixed) => prefixed.toLowerCase(),
  );
}

describe('irToXml: service-task-like tags and their bindings', () => {
  it.each<[string, Omit<ServiceTask, 'kind' | 'id'>, string, string?]>([
    [
      'a class binding writes operaton:class',
      { binding: classBinding('com.example.Run') },
      'operaton:class="com.example.Run"',
    ],
    [
      'a builtin shell binding writes operaton:type and its fields as extension children',
      {
        element: 'businessRule',
        binding: builtinBinding('shell', [
          { name: 'command', value: 'echo hi' },
          { name: 'arg1', value: '${input}' },
        ]),
      },
      'operaton:type="shell"',
      '<bpmn:extensionElements>\n' +
        '        <operaton:field name="command" stringValue="echo hi" />\n' +
        '        <operaton:field name="arg1">\n' +
        '          <operaton:expression>${input}</operaton:expression>\n' +
        '        </operaton:field>\n' +
        '      </bpmn:extensionElements>',
    ],
    [
      'a decision binding with no modifier writes decisionRef alone',
      {
        element: 'businessRule',
        binding: { kind: 'decision', decisionRef: 'riskRating' },
      },
      'operaton:decisionRef="riskRating"',
    ],
    [
      'a decision binding with a pinned version and a result mapping writes all four DMN attributes beside resultVariable',
      {
        element: 'businessRule',
        binding: {
          kind: 'decision',
          decisionRef: 'riskRating',
          binding: { kind: 'version', version: '3' },
          mapDecisionResult: 'singleEntry',
        },
        resultVariable: 'risk',
      },
      'operaton:resultVariable="risk" operaton:decisionRef="riskRating" operaton:decisionRefBinding="version" operaton:decisionRefVersion="3" operaton:mapDecisionResult="singleEntry"',
    ],
  ])('%s', async (_title, task, attributes, extension) => {
    const xml = await irToXml([
      around({ kind: 'serviceTask', id: 'T', ...task }),
    ]);
    expect([
      openingTag(xml, 'T'),
      xml.includes('<bpmn:extensionElements>')
        ? extensionBlock(xml)
        : undefined,
    ]).toEqual([
      `<${serviceTaskLikeXmlTag(task.element)} id="T" name="T" ${attributes}>`,
      extension,
    ]);
  });

  // `properties` before the mappings, `name` (not `id`) on a task's property,
  // and `errorRef` resolving to a synthesized root for a code nothing declares.
  it("writes an external task's priority, properties and one error root plus mapping per code", async () => {
    const xml = await irToXml([
      around({
        kind: 'serviceTask',
        id: 'T',
        element: 'businessRule',
        binding: {
          kind: 'external',
          topic: 'charge-card',
          taskPriority: '42',
          properties: [
            { key: 'gateway', value: 'stripe' },
            { key: 'currency', value: 'USD' },
          ],
          errorMappings: [
            {
              errorCode: 'DECLINED',
              condition: '${externalTask.errorMessage == "declined"}',
            },
            { errorCode: 'TIMEOUT', condition: '${retries == 0}' },
          ],
        },
      }),
    ]);
    expect(openingTag(xml, 'T')).toBe(
      '<bpmn:businessRuleTask id="T" name="T" operaton:type="external" operaton:topic="charge-card" operaton:taskPriority="42">',
    );
    expect(extensionBlock(xml)).toBe(`<bpmn:extensionElements>
        <operaton:properties>
          <operaton:property name="gateway" value="stripe" />
          <operaton:property name="currency" value="USD" />
        </operaton:properties>
        <operaton:errorEventDefinition errorRef="Error_DECLINED" expression="\${externalTask.errorMessage == &#34;declined&#34;}" />
        <operaton:errorEventDefinition errorRef="Error_TIMEOUT" expression="\${retries == 0}" />
      </bpmn:extensionElements>`);
    expect(
      rootsOfType(await parseDefs(xml), 'bpmn:Error').map((r) => r.errorCode),
    ).toEqual(['DECLINED', 'TIMEOUT']);
  });
});

describe('irToXml: connector bindings', () => {
  it.each<[string, Omit<ServiceTask, 'kind' | 'id'>, string]>([
    [
      "a connector with parameters writes them inside it, before the step's own mapping",
      {
        binding: {
          kind: 'connector',
          connectorId: 'http-connector',
          inputParameters: [
            ioParam('url', textValue('${base}/version')),
            ioParam(
              'headers',
              mapValue([mapEntry('Accept', textValue('application/json'))]),
            ),
          ],
          outputParameters: [ioParam('status', textValue('${statusCode}'))],
        },
        inputParameters: [ioParam('base', textValue('http://localhost'))],
        outputParameters: [ioParam('reachable', textValue('${status == 200}'))],
      },
      `<bpmn:extensionElements>
        <operaton:connector>
          <operaton:connectorId>http-connector</operaton:connectorId>
          <operaton:inputOutput>
            <operaton:inputParameter name="url">\${base}/version</operaton:inputParameter>
            <operaton:inputParameter name="headers">
              <operaton:map>
                <operaton:entry key="Accept">application/json</operaton:entry>
              </operaton:map>
            </operaton:inputParameter>
            <operaton:outputParameter name="status">\${statusCode}</operaton:outputParameter>
          </operaton:inputOutput>
        </operaton:connector>
        <operaton:inputOutput>
          <operaton:inputParameter name="base">http://localhost</operaton:inputParameter>
          <operaton:outputParameter name="reachable">\${status == 200}</operaton:outputParameter>
        </operaton:inputOutput>
      </bpmn:extensionElements>`,
    ],
    [
      'a connector with an id alone writes no inputOutput',
      {
        element: 'send',
        binding: { kind: 'connector', connectorId: 'mail-send' },
      },
      `<bpmn:extensionElements>
        <operaton:connector>
          <operaton:connectorId>mail-send</operaton:connectorId>
        </operaton:connector>
      </bpmn:extensionElements>`,
    ],
  ])('%s', async (_title, task, extension) => {
    const xml = await irToXml([
      around({ kind: 'serviceTask', id: 'T', ...task }),
    ]);
    expect([openingTag(xml, 'T'), extensionBlock(xml)]).toEqual([
      `<${serviceTaskLikeXmlTag(task.element)} id="T" name="T">`,
      extension,
    ]);
  });
});

describe('irToXml: documentation', () => {
  it("writes a bpmn:documentation child with the exact text and no textFormat, before the node's other children, on the process and every carrying node", async () => {
    const xml = await irToXml([
      {
        ...chained([
          { kind: 'startEvent', id: 'Start' },
          {
            kind: 'userTask',
            id: 'Review',
            documentation: 'Review the order.',
          },
          { kind: 'endEvent', id: 'End', documentation: 'Order handled.' },
        ]),
        documentation: 'Process notes.',
      },
    ]);
    const proc = await parseProc(xml);
    expect(
      [
        proc,
        ...['Start', 'Review', 'End'].map((id) => childById(proc, id)),
      ].map((node) => (node.documentation ?? []).map((doc) => doc.text)),
    ).toEqual([
      ['Process notes.'],
      [],
      ['Review the order.'],
      ['Order handled.'],
    ]);
    expect(xml.match(/<bpmn:documentation[^>]*>/g)).toEqual([
      '<bpmn:documentation>',
      '<bpmn:documentation>',
      '<bpmn:documentation>',
    ]);
    expect(extractNodeBlock(xml, 'Review').split('\n')[1]!.trim()).toBe(
      '<bpmn:documentation>Review the order.</bpmn:documentation>',
    );
  });
});

describe('irToXml: call activities', () => {
  it('emits a bpmn:CallActivity carrying its name, calledElement, business key, then in-mappings, then out-mappings, re-read clean', async () => {
    const xml = await irToXml([
      minimalCallIr({
        kind: 'callActivity',
        id: 'CallSub',
        name: 'Call sub',
        calledElement: 'sub-process',
        businessKey: '${execution.processBusinessKey}',
        inMappings: [
          { kind: 'all' },
          { kind: 'variable', source: 'amount', target: 'amount' },
          {
            kind: 'expression',
            sourceExpression: '${total * 2}',
            target: 'doubled',
            local: true,
          },
        ],
        outMappings: [
          { kind: 'variable', source: 'result', target: 'outcome' },
          {
            kind: 'expression',
            sourceExpression: '${status}',
            target: 'final',
          },
        ],
      }),
    ]);
    await expectNoModdleWarnings(xml);
    const call = childById(await parseProc(xml), 'CallSub');
    expect(pick(call, ['$type', 'name', 'calledElement'])).toEqual({
      $type: 'bpmn:CallActivity',
      name: 'Call sub',
      calledElement: 'sub-process',
    });
    expect(
      (call.extensionElements?.values ?? []).map((v) => [
        v.$type,
        pick(v, [
          'businessKey',
          'variables',
          'source',
          'sourceExpression',
          'target',
          'local',
        ]),
      ]),
    ).toEqual([
      ['operaton:In', { businessKey: '${execution.processBusinessKey}' }],
      ['operaton:In', { variables: 'all' }],
      ['operaton:In', { source: 'amount', target: 'amount' }],
      [
        'operaton:In',
        { sourceExpression: '${total * 2}', target: 'doubled', local: true },
      ],
      ['operaton:Out', { source: 'result', target: 'outcome' }],
      ['operaton:Out', { sourceExpression: '${status}', target: 'final' }],
    ]);
  });

  it.each<[string, Partial<FlowElement>, Record<string, string>]>([
    [
      'a version binding writes calledElementBinding and calledElementVersion',
      { binding: { kind: 'version', version: '7' } },
      { calledElementBinding: 'version', calledElementVersion: '7' },
    ],
    [
      'a class mapper writes operaton:variableMappingClass alone',
      { mapper: { kind: 'class', className: 'com.acme.Mapper' } },
      { variableMappingClass: 'com.acme.Mapper' },
    ],
    [
      'a delegate mapper writes operaton:variableMappingDelegateExpression alone',
      { mapper: { kind: 'delegateExpression', expression: '${mapperBean}' } },
      { variableMappingDelegateExpression: '${mapperBean}' },
    ],
  ])('%s', async (_title, extra, expected) => {
    const ir = minimalCallIr({
      ...callActivity('ProcessPayment', 'sub'),
      ...extra,
    } as FlowElement);
    expect(
      pick(childById(await parseProc(await irToXml([ir])), 'ProcessPayment'), [
        'name',
        'calledElementBinding',
        'calledElementVersion',
        'variableMappingClass',
        'variableMappingDelegateExpression',
        'extensionElements',
      ]),
    ).toEqual({ name: 'Process Payment', ...expected });
  });
});

describe('irToXml: pins on a call or decision', () => {
  /** The attributes the engine reads off the element, without the namespace. */
  function engineAttrs(xml: string, id: string): Record<string, string> {
    const tag = openingTag(xml, id);
    return Object.fromEntries(
      [...tag.matchAll(/\s((?:operaton:)?[A-Za-z]+)="([^"]*)"/g)]
        .map(([, name, value]) => [name!.replace('operaton:', ''), value!])
        .filter(([name]) => name !== 'id' && name !== 'name'),
    );
  }

  const call = (extra: Partial<CallActivity>): FlowElement => ({
    kind: 'callActivity',
    id: 'C',
    calledElement: 'target',
    ...extra,
  });
  const decision = (
    extra: Partial<Extract<ServiceTaskBinding, { kind: 'decision' }>>,
  ): FlowElement => ({
    kind: 'serviceTask',
    id: 'C',
    element: 'businessRule',
    binding: { kind: 'decision', decisionRef: 'target', ...extra },
  });

  it.each<[title: string, node: FlowElement, written: Record<string, string>]>([
    [
      'a process call pinned to a version tag writes the binding and the tag',
      call({ binding: { kind: 'versionTag', versionTag: 'v3' } }),
      {
        calledElement: 'target',
        calledElementBinding: 'versionTag',
        calledElementVersionTag: 'v3',
      },
    ],
    [
      'a process call with a tenant and a deployment binding writes both',
      call({ binding: { kind: 'deployment' }, tenantId: '${tenantId}' }),
      {
        calledElement: 'target',
        calledElementBinding: 'deployment',
        calledElementTenantId: '${tenantId}',
      },
    ],
    [
      'a case call writes caseRef in place of calledElement, with its binding, version and tenant',
      call({
        calls: 'case',
        binding: { kind: 'version', version: '2' },
        tenantId: 'acme',
      }),
      {
        caseRef: 'target',
        caseBinding: 'version',
        caseVersion: '2',
        caseTenantId: 'acme',
      },
    ],
    [
      'a case call with no pin writes caseRef alone',
      call({ calls: 'case' }),
      { caseRef: 'target' },
    ],
    [
      'a case call never writes a version tag',
      call({
        calls: 'case',
        binding: { kind: 'versionTag', versionTag: 'v3' },
      }),
      { caseRef: 'target' },
    ],
    [
      'a decision with a tenant and a version tag writes both beside its binding',
      decision({
        binding: { kind: 'versionTag', versionTag: 'v3' },
        tenantId: 'acme',
      }),
      {
        decisionRef: 'target',
        decisionRefBinding: 'versionTag',
        decisionRefVersionTag: 'v3',
        decisionRefTenantId: 'acme',
      },
    ],
    [
      'a decision with a tenant alone writes no binding',
      decision({ tenantId: 'acme' }),
      { decisionRef: 'target', decisionRefTenantId: 'acme' },
    ],
  ])('%s', async (_title, node, written) => {
    const xml = await irToXml([minimalCallIr(node)]);
    await expectNoModdleWarnings(xml);
    expect(engineAttrs(xml, 'C')).toEqual(written);
  });
});

describe('irToXml: event layer', () => {
  it('synthesizes one root per error, escalation, message and signal identity, in that order, shared by every referrer, none for compensation', async () => {
    const xml = await irToXml([eventIr]);
    const defs = await parseDefs(xml);
    expect(
      defs.rootElements.map((r) =>
        pick(r, [
          '$type',
          'id',
          'name',
          'errorCode',
          'errorMessage',
          'escalationCode',
        ]),
      ),
    ).toEqual([
      { $type: 'bpmn:Process', id: 'proc', name: 'Proc' },
      {
        $type: 'bpmn:Error',
        id: 'Error_PF',
        name: 'PF',
        errorCode: 'PF',
        errorMessage: 'boom',
      },
      {
        $type: 'bpmn:Escalation',
        id: 'Escalation_LS',
        name: 'LS',
        escalationCode: 'LS',
      },
      {
        $type: 'bpmn:Message',
        id: 'Message_PaymentReceived',
        name: 'PaymentReceived',
      },
      { $type: 'bpmn:Signal', id: 'Signal_Cancelled', name: 'Cancelled' },
    ]);

    const referrers = [
      'ErrStart',
      'ThrowPF',
      'EscStart',
      'EmitEsc',
      'MsgStart',
      'SigStart',
      'EmitSig',
      'CompStart',
      'EmitComp',
    ];
    expect(
      referrers.map((id) => {
        const def = soleDef(requireDeep(defs, id));
        const ref =
          def.errorRef ?? def.escalationRef ?? def.messageRef ?? def.signalRef;
        return `${id} ${def.$type} ${ref?.id ?? '-'}`;
      }),
    ).toEqual([
      'ErrStart bpmn:ErrorEventDefinition Error_PF',
      'ThrowPF bpmn:ErrorEventDefinition Error_PF',
      'EscStart bpmn:EscalationEventDefinition Escalation_LS',
      'EmitEsc bpmn:EscalationEventDefinition Escalation_LS',
      'MsgStart bpmn:MessageEventDefinition Message_PaymentReceived',
      'SigStart bpmn:SignalEventDefinition Signal_Cancelled',
      'EmitSig bpmn:SignalEventDefinition Signal_Cancelled',
      'CompStart bpmn:CompensateEventDefinition -',
      'EmitComp bpmn:CompensateEventDefinition -',
    ]);

    expect(
      ['ErrHandler', 'EscHandler', 'MsgHandler', 'SigHandler'].map((id) => {
        const handler = requireDeep(defs, id);
        return [
          handler.triggeredByEvent,
          handler.flowElements![0]!.isInterrupting,
        ];
      }),
    ).toEqual([
      [true, true],
      [true, false],
      [true, true],
      [true, false],
    ]);
    expect([
      pick(soleDef(requireDeep(defs, 'ErrStart')), [
        'errorCodeVariable',
        'errorMessageVariable',
      ]),
      soleDef(requireDeep(defs, 'EscStart')).escalationCodeVariable,
    ]).toEqual([{ errorCodeVariable: 'c', errorMessageVariable: 'm' }, 'v']);
    expect(extractNodeBlock(xml, 'CompStart')).toBe(
      '<bpmn:startEvent id="CompStart">\n' +
        '          <bpmn:outgoing>SF_CompStart_CompHandler_Work</bpmn:outgoing>\n' +
        '          <bpmn:compensateEventDefinition />\n' +
        '        </bpmn:startEvent>',
    );
  });

  it('emits a root per declaration nothing raises, named by the declaration and keyed by its code, and none for a catch-all handler', async () => {
    const defs = await xmlDefs({
      ...chained(
        [
          { kind: 'startEvent', id: 'S' },
          { kind: 'endEvent', id: 'E' },
        ],
        { unwired: [eventHandler('AnyErr', 'AnyStart', errorDef())] },
      ),
      errorDecls: [
        { name: 'OrderFailed', code: 'order.failed', message: 'gone' },
      ],
      escalationDecls: [{ name: 'ManualReview', code: 'MANUAL_REVIEW' }],
    });
    expect(
      defs.rootElements
        .slice(1)
        .map((r) =>
          pick(r, [
            'id',
            'name',
            'errorCode',
            'errorMessage',
            'escalationCode',
          ]),
        ),
    ).toEqual([
      {
        id: 'Error_order.failed',
        name: 'OrderFailed',
        errorCode: 'order.failed',
        errorMessage: 'gone',
      },
      {
        id: 'Escalation_MANUAL_REVIEW',
        name: 'ManualReview',
        escalationCode: 'MANUAL_REVIEW',
      },
    ]);
    expect(soleDef(requireDeep(defs, 'AnyStart')).errorRef).toBeUndefined();
  });

  // The engine reads a thrown message's implementation off the definition and
  // ignores the same attribute on the event.
  it('writes an emitted message binding onto the message definition, nothing on the event', async () => {
    const xml = await irToXml([
      around({
        ...typedEvent('intermediateThrowEvent', 'Sent', messageDef('Ack')),
        binding: delegateBinding('${senderBean}'),
      }),
    ]);
    expect([
      openingTag(xml, 'Sent'),
      childBlock(xml, 'Sent', 'bpmn:messageEventDefinition'),
    ]).toEqual([
      '<bpmn:intermediateThrowEvent id="Sent">',
      '<bpmn:messageEventDefinition messageRef="Message_Ack" operaton:delegateExpression="${senderBean}" />',
    ]);
  });
});

describe('irToXml: thrown message without a name', () => {
  const nameless = { kind: 'message' } as const;
  const rows: ReadonlyArray<
    readonly [string, FlowElement[], string[], string[]]
  > = [
    [
      'a message end with a class writes the binding and no reference',
      [
        {
          kind: 'endEvent',
          id: 'T',
          eventDefinition: nameless,
          binding: classBinding('com.example.Done'),
        },
      ],
      [],
      ['<bpmn:messageEventDefinition operaton:class="com.example.Done" />'],
    ],
    [
      'an intermediate throw with an expression writes the binding and no reference',
      [
        {
          kind: 'intermediateThrowEvent',
          id: 'T',
          eventDefinition: nameless,
          binding: exprBinding('${notify}'),
        },
      ],
      [],
      ['<bpmn:messageEventDefinition operaton:expression="${notify}" />'],
    ],
    [
      'an intermediate throw without a binding writes an empty definition',
      [{ kind: 'intermediateThrowEvent', id: 'T', eventDefinition: nameless }],
      [],
      ['<bpmn:messageEventDefinition />'],
    ],
    [
      'a message end with an external binding writes the type and topic',
      [
        {
          kind: 'endEvent',
          id: 'T',
          eventDefinition: nameless,
          binding: externalBinding('queue'),
        },
      ],
      [],
      [
        '<bpmn:messageEventDefinition operaton:type="external" operaton:topic="queue" />',
      ],
    ],
    [
      'a nameless and a named throw in one process share only the named root',
      [
        { kind: 'intermediateThrowEvent', id: 'A', eventDefinition: nameless },
        {
          kind: 'intermediateThrowEvent',
          id: 'B',
          eventDefinition: messageDef('Ping'),
        },
      ],
      ['Ping'],
      [
        '<bpmn:messageEventDefinition />',
        '<bpmn:messageEventDefinition messageRef="Message_Ping" />',
      ],
    ],
    [
      'a nameless throw beside a named catch adds only the catch root',
      [
        { kind: 'intermediateThrowEvent', id: 'A', eventDefinition: nameless },
        typedEvent('intermediateCatchEvent', 'C', messageDef('Wait')),
      ],
      ['Wait'],
      [
        '<bpmn:messageEventDefinition />',
        '<bpmn:messageEventDefinition messageRef="Message_Wait" />',
      ],
    ],
  ];

  it.each(rows)('%s', async (_title, elements, roots, definitions) => {
    const xml = await irToXml([minimalProcess(elements)]);
    const defs = await parseDefs(xml);
    expect(rootsOfType(defs, 'bpmn:Message').map((r) => r.name)).toEqual(roots);
    expect(
      xml
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.startsWith('<bpmn:messageEventDefinition')),
    ).toEqual(definitions);
  });
});

describe('irToXml: several processes', () => {
  const order = `process order {
    error DECLINED(message: "declined")
    escalation LATE
    start Placed
    emit message("Shipped", class: "com.example.Send")
    emit escalation(LATE)
    throw error(DECLINED)
  }`;
  const billing = `process billing {
    error DECLINED(message: "declined")
    error UNUSED(message: "unused")
    start Begin message("Shipped")
    user Participant_order
    throw error(DECLINED)
  }`;

  // Only the collaboration's own ids are listed: the processes' contents are
  // pinned by the single-process tests, and a duplicate id draws a moddle warning.
  it('compiles several processes into one deployable file with shared roots', async () => {
    const xml = await irToXml([await parseIr(order), await parseIr(billing)]);
    await expectNoModdleWarnings(xml);
    const defs = await parseDefs(xml);

    expect(defs.id).toBe('Definitions_order');
    expect(
      defs.rootElements.map((r) =>
        pick(r, [
          '$type',
          'id',
          'name',
          'isExecutable',
          'errorCode',
          'errorMessage',
          'escalationCode',
        ]),
      ),
    ).toEqual([
      { $type: 'bpmn:Collaboration', id: 'Collaboration_order' },
      { $type: 'bpmn:Process', id: 'order', name: 'Order', isExecutable: true },
      {
        $type: 'bpmn:Process',
        id: 'billing',
        name: 'Billing',
        isExecutable: true,
      },
      {
        $type: 'bpmn:Error',
        id: 'Error_DECLINED',
        name: 'DECLINED',
        errorCode: 'DECLINED',
        errorMessage: 'declined',
      },
      {
        $type: 'bpmn:Error',
        id: 'Error_UNUSED',
        name: 'UNUSED',
        errorCode: 'UNUSED',
        errorMessage: 'unused',
      },
      {
        $type: 'bpmn:Escalation',
        id: 'Escalation_LATE',
        name: 'LATE',
        escalationCode: 'LATE',
      },
      { $type: 'bpmn:Message', id: 'Message_Shipped', name: 'Shipped' },
    ]);
    expect(
      rootsOfType(defs, 'bpmn:Collaboration')[0]!.participants!.map((p) => ({
        id: p.id,
        name: p.name,
        processRef: p.processRef!.id,
      })),
    ).toEqual([
      { id: 'Participant_order_2', name: 'Order', processRef: 'order' },
      { id: 'Participant_billing', name: 'Billing', processRef: 'billing' },
    ]);
  });

  it.each([
    ['another message', '(message: "refused")', '"refused" and "declined"'],
    ['no message', '', 'no message and "declined"'],
  ])(
    'refuses one error code declared with %s in another process',
    async (_title, declaration, messages) => {
      const other = order.replace(
        'error DECLINED(message: "declined")',
        `error DECLINED${declaration}`,
      );
      await expect(
        irToXml([await parseIr(other), await parseIr(billing)]),
      ).rejects.toThrow(
        `Error code "DECLINED" is declared with different messages: ${messages}.`,
      );
    },
  );

  // A catch reads only the code, so the message of the root changes nothing there.
  it.each([
    ['before', true],
    ['after', false],
  ])(
    'keeps the thrown message when a process that only catches the code declares it without one, %s the thrower',
    async (_title, catcherFirst) => {
      const audit = `process audit {
        error DECLINED
        start A
        service Check(class: "com.example.Check") on error(DECLINED) {
          service Recover(class: "com.example.Recover")
        }
      }`;
      const [catcher, thrower] = [await parseIr(audit), await parseIr(billing)];
      const xml = await irToXml(
        catcherFirst ? [catcher, thrower] : [thrower, catcher],
      );
      expect(
        rootsOfType(await parseDefs(xml), 'bpmn:Error').map((r) =>
          pick(r, ['errorCode', 'errorMessage']),
        ),
      ).toEqual([
        { errorCode: 'DECLINED', errorMessage: 'declined' },
        { errorCode: 'UNUSED', errorMessage: 'unused' },
      ]);
    },
  );
});

describe('irToXml: intermediate and boundary events', () => {
  it.each<[string, CatchEventDefinition, Record<string, string>]>([
    [
      'a date timer',
      timerDef('date', '${dueDate}'),
      { $type: 'bpmn:TimerEventDefinition', timeDate: '${dueDate}' },
    ],
    [
      'a cycle timer',
      timerDef('cycle', 'R/PT10M'),
      { $type: 'bpmn:TimerEventDefinition', timeCycle: 'R/PT10M' },
    ],
    [
      'a condition, its body the raw expression',
      conditionDef('${amount > 100}'),
      {
        $type: 'bpmn:ConditionalEventDefinition',
        condition: '${amount > 100}',
      },
    ],
  ])(
    'an await on %s writes that definition alone',
    async (_t, def, expected) => {
      const d = soleDef(
        requireDeep(
          await xmlDefs(
            around(typedEvent('intermediateCatchEvent', 'Wait', def)),
          ),
          'Wait',
        ),
      );
      expect(
        Object.fromEntries(
          Object.entries({
            $type: d.$type,
            timeDuration: d.timeDuration?.body,
            timeDate: d.timeDate?.body,
            timeCycle: d.timeCycle?.body,
            condition: d.condition?.body,
          }).filter(([, v]) => v !== undefined),
        ),
      ).toEqual(expected);
    },
  );

  it("writes a non-exclusive timer job's lock on the definition as well as the tag, where BpmnParse.parseTimer reads it", async () => {
    const xml = await irToXml([
      around({
        ...typedEvent(
          'intermediateCatchEvent',
          'Wait',
          timerDef('duration', 'PT1H'),
        ),
        exclusive: false,
      }),
    ]);
    expect([
      openingTag(xml, 'Wait'),
      openingTag(xml, 'Wait', 'bpmn:timerEventDefinition'),
    ]).toEqual([
      '<bpmn:intermediateCatchEvent id="Wait" operaton:exclusive="false">',
      '<bpmn:timerEventDefinition operaton:exclusive="false">',
    ]);
  });

  it.each<[string, CatchEventDefinition, string]>([
    [
      'with a variable name and events carries both on the definition',
      {
        ...conditionDef('${amount > 100}'),
        variableName: 'amount',
        variableEvents: 'create, update',
      },
      '<bpmn:conditionalEventDefinition operaton:variableName="amount" operaton:variableEvents="create, update">',
    ],
    [
      'without them writes neither',
      conditionDef('${amount > 100}'),
      '<bpmn:conditionalEventDefinition>',
    ],
  ])(
    'a conditional boundary %s, where Operaton reads them',
    async (_title, def, expected) => {
      const xml = await irToXml([
        minimalProcess(
          [
            { kind: 'startEvent', id: 'S' },
            { kind: 'userTask', id: 'Host' },
            boundaryEvent('B', 'Host', def),
            { kind: 'endEvent', id: 'E' },
            { kind: 'endEvent', id: 'E2' },
          ],
          [edge('S', 'Host'), edge('Host', 'E'), edge('B', 'E2')],
        ),
      ]);
      const start = xml.indexOf('<bpmn:conditionalEventDefinition');
      const end = xml.indexOf('</bpmn:conditionalEventDefinition>') + 34;
      expect(xml.slice(start, end).replace(/\n\s*/g, '')).toEqual(
        `${expected}<bpmn:condition xsi:type="bpmn:tFormalExpression">\${amount &gt; 100}</bpmn:condition></bpmn:conditionalEventDefinition>`,
      );
    },
  );

  it('emits a link pair as two events named by the link, nothing leaving the throw, nothing entering the catch, both laid out, no root', async () => {
    const xml = await irToXml([
      minimalProcess(
        [
          { kind: 'startEvent', id: 'PStart' },
          typedEvent('intermediateThrowEvent', 'ToRetry', linkDef('Retry')),
          typedEvent('intermediateCatchEvent', 'AtRetry', linkDef('Retry')),
          { kind: 'endEvent', id: 'PEnd' },
        ],
        [edge('PStart', 'ToRetry'), edge('AtRetry', 'PEnd')],
      ),
    ]);
    const defs = await parseDefs(xml);
    expect(
      ['ToRetry', 'AtRetry'].map((id) => {
        const node = requireDeep(defs, id);
        const def = soleDef(node);
        return [
          node.$type,
          node.name,
          def.$type,
          def.name,
          node.incoming?.length ?? 0,
          node.outgoing?.length ?? 0,
        ];
      }),
    ).toEqual([
      [
        'bpmn:IntermediateThrowEvent',
        'Retry',
        'bpmn:LinkEventDefinition',
        'Retry',
        1,
        0,
      ],
      [
        'bpmn:IntermediateCatchEvent',
        'Retry',
        'bpmn:LinkEventDefinition',
        'Retry',
        0,
        1,
      ],
    ]);
    expect(defs.rootElements).toHaveLength(1);
    expect([...(await diShapes(xml)).keys()].sort()).toEqual([
      'AtRetry',
      'PEnd',
      'PStart',
      'ToRetry',
    ]);
  });

  it('writes a non-interrupting boundary attached to its host, with no name, no incoming and its definition', async () => {
    const xml = await irToXml([
      minimalProcess(
        [
          { kind: 'startEvent', id: 'PStart' },
          { kind: 'userTask', id: 'Host' },
          { kind: 'endEvent', id: 'PEnd' },
          boundaryEvent('Boundary_Host_x', 'Host', messageDef('Ping'), false),
          { kind: 'endEvent', id: 'BoundaryEnd' },
        ],
        [
          edge('PStart', 'Host'),
          edge('Host', 'PEnd'),
          edge('Boundary_Host_x', 'BoundaryEnd', { id: 'SF_Boundary' }),
        ],
      ),
    ]);
    expect(extractNodeBlock(xml, 'Boundary_Host_x')).toBe(
      '<bpmn:boundaryEvent id="Boundary_Host_x" cancelActivity="false" attachedToRef="Host">\n' +
        '      <bpmn:outgoing>SF_Boundary</bpmn:outgoing>\n' +
        '      <bpmn:messageEventDefinition messageRef="Message_Ping" />\n' +
        '    </bpmn:boundaryEvent>',
    );
  });
});

/** A compensation boundary on `host`, paired with `handler` when given. */
const undoBoundary = (host: string, handler?: string): FlowElement => ({
  ...boundaryEvent(`Boundary_${host}_compensation`, host, {
    kind: 'compensation',
  }),
  ...(handler === undefined ? {} : { compensationHandler: handler }),
});

/**
 * Car and hotel each get an undo step (the hotel's a sub-process), the flight
 * an empty undo block, then the whole scope is compensated.
 */
const sagaIr: BpmnProcess = chained(
  [
    { kind: 'startEvent', id: 'PStart' },
    { kind: 'userTask', id: 'BookCar' },
    { kind: 'userTask', id: 'BookHotel' },
    { kind: 'userTask', id: 'BookFlight' },
    typedEvent('intermediateThrowEvent', 'UndoAll', { kind: 'compensation' }),
    { kind: 'endEvent', id: 'PEnd' },
  ],
  {
    unwired: [
      undoBoundary('BookCar', 'CancelCar'),
      undoBoundary('BookHotel', 'CancelHotel'),
      undoBoundary('BookFlight'),
      { kind: 'userTask', id: 'CancelCar' },
      chainedSub('CancelHotel', [
        { kind: 'startEvent', id: 'CHStart' },
        { kind: 'userTask', id: 'CallHotel' },
        { kind: 'endEvent', id: 'CHEnd' },
      ]),
    ],
  },
);

/** The undo pair one block down, inside `Trip`. */
const nestedSagaIr: BpmnProcess = chained([
  { kind: 'startEvent', id: 'PStart' },
  chainedSub(
    'Trip',
    [
      { kind: 'startEvent', id: 'TStart' },
      { kind: 'userTask', id: 'BookCar' },
      typedEvent('endEvent', 'TEnd', { kind: 'compensation' }),
    ],
    {
      unwired: [
        undoBoundary('BookCar', 'CancelCar'),
        { kind: 'userTask', id: 'CancelCar' },
      ],
    },
  ),
  { kind: 'endEvent', id: 'PEnd' },
]);

/** A host repeated three times; its undo step runs once per repetition. */
const repeatedSagaIr: BpmnProcess = chained(
  [
    { kind: 'startEvent', id: 'PStart' },
    { kind: 'userTask', id: 'BookCar', loop: { cardinality: '3' } },
    typedEvent('endEvent', 'PEnd', { kind: 'compensation' }),
  ],
  {
    unwired: [
      undoBoundary('BookCar', 'CancelCar'),
      { kind: 'userTask', id: 'CancelCar' },
    ],
  },
);

/** `ir` with the compensation throw `throwId`, at any depth, targeting `target`. */
function withThrowTarget(
  ir: BpmnProcess,
  throwId: string,
  target: string,
): BpmnProcess {
  const retarget = <C extends { flowElements: FlowElement[] }>(
    container: C,
  ): C => ({
    ...container,
    flowElements: container.flowElements.map((el): FlowElement => {
      if (el.kind === 'subProcess') return retarget(el);
      if (
        el.id === throwId &&
        (el.kind === 'intermediateThrowEvent' || el.kind === 'endEvent')
      ) {
        return {
          ...el,
          eventDefinition: { kind: 'compensation', activityRef: target },
        };
      }
      return el;
    }),
  });
  return retarget(ir);
}

/** Every activity under `container` with its parent, depth first. */
function activitiesWithParent(container: Moddle): [Moddle, Moddle][] {
  return (container.flowElements ?? []).flatMap((el): [Moddle, Moddle][] => [
    [el, container],
    ...activitiesWithParent(el),
  ]);
}

/** The engine-facing structure of every compensation pairing in a document. */
async function compensationStructure(xml: string) {
  const defs = await parseDefs(xml);
  const processes = rootsOfType(defs, 'bpmn:Process');
  const containers = [
    ...processes,
    ...processes.flatMap((p) =>
      activitiesWithParent(p)
        .map(([el]) => el)
        .filter((el) => el.flowElements !== undefined),
    ),
  ];
  const all = processes.flatMap(activitiesWithParent);
  const handlers = all.filter(([el]) => el.isForCompensation === true);
  const handlerIds = new Set(handlers.map(([el]) => el.id));
  return {
    associations: containers.flatMap((container) =>
      (container.artifacts ?? []).map((a) => ({
        container: container.id,
        id: a.id,
        direction: a.associationDirection,
        source: a.sourceRef!.id,
        target: a.targetRef!.id,
      })),
    ),
    handlers: handlers.map(([el, parent]) => ({
      id: el.id,
      container: parent.id,
      flows: (el.incoming?.length ?? 0) + (el.outgoing?.length ?? 0),
    })),
    flowsIntoHandlers: all
      .filter(([el]) => el.$type === 'bpmn:SequenceFlow')
      .filter(
        ([flow]) =>
          handlerIds.has(flow.targetRef!.id) ||
          handlerIds.has(flow.sourceRef!.id),
      )
      .map(([flow]) => flow.id),
  };
}

describe('irToXml: compensation handlers', () => {
  it.each<
    [string, BpmnProcess, Awaited<ReturnType<typeof compensationStructure>>]
  >([
    [
      'two undo steps at process level, one a sub-process, and an empty undo block',
      sagaIr,
      {
        associations: [
          {
            container: 'proc',
            id: 'Association_Boundary_BookCar_compensation',
            direction: 'One',
            source: 'Boundary_BookCar_compensation',
            target: 'CancelCar',
          },
          {
            container: 'proc',
            id: 'Association_Boundary_BookHotel_compensation',
            direction: 'One',
            source: 'Boundary_BookHotel_compensation',
            target: 'CancelHotel',
          },
        ],
        handlers: [
          { id: 'CancelCar', container: 'proc', flows: 0 },
          { id: 'CancelHotel', container: 'proc', flows: 0 },
        ],
        flowsIntoHandlers: [],
      },
    ],
    [
      'an undo step inside a sub-process',
      nestedSagaIr,
      {
        associations: [
          {
            container: 'Trip',
            id: 'Association_Boundary_BookCar_compensation',
            direction: 'One',
            source: 'Boundary_BookCar_compensation',
            target: 'CancelCar',
          },
        ],
        handlers: [{ id: 'CancelCar', container: 'Trip', flows: 0 }],
        flowsIntoHandlers: [],
      },
    ],
    [
      'the undo step of a repeated host',
      repeatedSagaIr,
      {
        associations: [
          {
            container: 'proc',
            id: 'Association_Boundary_BookCar_compensation',
            direction: 'One',
            source: 'Boundary_BookCar_compensation',
            target: 'CancelCar',
          },
        ],
        handlers: [{ id: 'CancelCar', container: 'proc', flows: 0 }],
        flowsIntoHandlers: [],
      },
    ],
  ])(
    "a step's undo step exports as boundary, association and compensation handler: %s",
    async (_title, ir, expected) => {
      const xml = await irToXml([ir]);
      await expectNoModdleWarnings(xml);
      expect(await compensationStructure(xml)).toEqual(expected);
      expect(openingTag(xml, 'Boundary_BookCar_compensation')).toBe(
        '<bpmn:boundaryEvent id="Boundary_BookCar_compensation" attachedToRef="BookCar">',
      );
    },
  );

  // The event sub-process row resolves a target one block out, where
  // `BpmnParse` looks when the throw sits in an event sub-process.
  it.each<[string, BpmnProcess, string, string | undefined, string]>([
    [
      'a throw targeting one step writes activityRef',
      sagaIr,
      'UndoAll',
      'BookCar',
      '<bpmn:compensateEventDefinition activityRef="BookCar" />',
    ],
    [
      'an end targeting one step writes activityRef',
      nestedSagaIr,
      'TEnd',
      'BookCar',
      '<bpmn:compensateEventDefinition activityRef="BookCar" />',
    ],
    [
      'an untargeted throw writes no activityRef',
      sagaIr,
      'UndoAll',
      undefined,
      '<bpmn:compensateEventDefinition />',
    ],
    [
      'a throw in an event sub-process targeting a step around it writes activityRef',
      {
        ...sagaIr,
        flowElements: [
          ...sagaIr.flowElements,
          triggeredSub('OnLate', [
            {
              kind: 'startEvent',
              id: 'LateStart',
              eventDefinition: messageDef('Late'),
            },
            typedEvent('endEvent', 'LateUndo', { kind: 'compensation' }),
          ]),
        ],
      },
      'LateUndo',
      'BookCar',
      '<bpmn:compensateEventDefinition activityRef="BookCar" />',
    ],
  ])('%s', async (_title, ir, throwId, target, expected) => {
    const xml = await irToXml([
      target === undefined ? ir : withThrowTarget(ir, throwId, target),
    ]);
    await expectNoModdleWarnings(xml);
    expect(childBlock(xml, throwId, 'bpmn:compensateEventDefinition')).toBe(
      expected,
    );
  });

  const billingIr = processIr(
    'billing',
    [
      { kind: 'startEvent', id: 'Begin' },
      { kind: 'endEvent', id: 'Done' },
    ],
    [edge('Begin', 'Done')],
  );

  const book = (loop?: { cardinality: string }): FlowElement => ({
    kind: 'userTask',
    id: 'Book',
    ...(loop === undefined ? {} : { loop }),
  });
  const throwBook = typedEvent('intermediateThrowEvent', 'Undo', {
    kind: 'compensation',
    activityRef: 'Book',
  });
  const lateUndo = triggeredSub('OnLate', [
    {
      kind: 'startEvent',
      id: 'LateStart',
      eventDefinition: messageDef('Late'),
    },
    typedEvent('endEvent', 'LateUndo', {
      kind: 'compensation',
      activityRef: 'Book',
    }),
  ]);
  const START = { kind: 'startEvent', id: 'PStart' } as const;
  const END = { kind: 'endEvent', id: 'PEnd' } as const;

  // `BpmnParse` reads intermediate throws and event sub-processes in document
  // order, and a repeated step queued for later creates only its
  // multi-instance body in the block, so the target has to come first.
  it.each<[string, BpmnProcess, string[]]>([
    [
      'an intermediate throw is written after the repeated step it targets',
      chained([START, throwBook, book({ cardinality: '3' }), END]),
      ['PStart', 'Book', 'Undo', 'PEnd'],
    ],
    [
      'an event sub-process whose throw targets a repeated step around it is written after that step',
      {
        ...chained([START, book({ cardinality: '3' }), END]),
        flowElements: [START, lateUndo, book({ cardinality: '3' }), END],
      },
      ['PStart', 'Book', 'OnLate', 'PEnd'],
    ],
    [
      'a throw keeps its place before a plain target',
      chained([START, throwBook, book(), END]),
      ['PStart', 'Undo', 'Book', 'PEnd'],
    ],
  ])('%s', async (_title, ir, order) => {
    const [process] = rootsOfType(
      await parseDefs(await irToXml([ir])),
      'bpmn:Process',
    );
    expect(
      (process!.flowElements ?? [])
        .filter((el) => el.$type !== 'bpmn:SequenceFlow')
        .map((el) => el.id),
    ).toEqual(order);
  });

  it('a process after one with a targeted throw resolves only its own targets', async () => {
    const xml = await irToXml([
      withThrowTarget(sagaIr, 'UndoAll', 'BookCar'),
      billingIr,
    ]);
    expect(childBlock(xml, 'UndoAll', 'bpmn:compensateEventDefinition')).toBe(
      '<bpmn:compensateEventDefinition activityRef="BookCar" />',
    );
  });

  it.each<[string, BpmnProcess[], [host: string, handler: string][]]>([
    [
      'two hosts in sequence, one undo step a sub-process',
      [sagaIr],
      [
        ['BookCar', 'CancelCar'],
        ['BookHotel', 'CancelHotel'],
      ],
    ],
    [
      'an undo step inside a sub-process',
      [nestedSagaIr],
      [['BookCar', 'CancelCar']],
    ],
    ['a repeated host', [repeatedSagaIr], [['BookCar', 'CancelCar']]],
    [
      'a process laid out in its pool',
      [sagaIr, billingIr],
      [
        ['BookCar', 'CancelCar'],
        ['BookHotel', 'CancelHotel'],
      ],
    ],
  ])(
    'the diagram draws the undo step under its host and the association as an edge: %s',
    async (_title, document, pairs) => {
      const xml = await irToXml(document as [BpmnProcess, ...BpmnProcess[]]);
      const defs = await parseDefs(xml);
      const di = diagramElements(defs);
      const processes = rootsOfType(defs, 'bpmn:Process');
      const drawable = [
        ...rootsOfType(defs, 'bpmn:Collaboration').flatMap(
          (c) => c.participants ?? [],
        ),
        ...processes.flatMap((p) => [
          ...activitiesWithParent(p).map(([el]) => el),
          ...[p, ...activitiesWithParent(p).map(([el]) => el)].flatMap(
            (c) => c.artifacts ?? [],
          ),
        ]),
      ];
      expect(di.map((d) => d.bpmnElement!.id).sort()).toEqual(
        drawable.map((el) => el.id!).sort(),
      );

      const boundsOf = (id: string): DiBounds =>
        di.find((d) => d.bpmnElement!.id === id)!.bounds!;
      const within = (point: { x: number; y: number }, box: DiBounds) =>
        point.x >= box.x &&
        point.x <= box.x + box.width &&
        point.y >= box.y &&
        point.y <= box.y + box.height;
      expect(
        pairs.map(([host, handler]) => {
          const hostBox = boundsOf(host);
          const handlerBox = boundsOf(handler);
          const boundary = `Boundary_${host}_compensation`;
          const waypoints = di.find(
            (d) => d.bpmnElement!.id === `Association_${boundary}`,
          )!.waypoint!;
          return {
            handler,
            below: handlerBox.y > hostBox.y + hostBox.height,
            right: handlerBox.x > hostBox.x,
            fromBoundary: within(waypoints[0]!, boundsOf(boundary)),
            toHandler: within(waypoints.at(-1)!, handlerBox),
          };
        }),
      ).toEqual(
        pairs.map(([, handler]) => ({
          handler,
          below: true,
          right: true,
          fromBoundary: true,
          toHandler: true,
        })),
      );
    },
  );
});

describe('irToXml: engine settings', () => {
  it('writes the whole set of Operaton attributes the process IR carries', async () => {
    const proc = await parseProc(
      await irToXml([
        {
          ...minimalProcess([{ kind: 'startEvent', id: 'S' }]),
          versionTag: '1.4.2',
          historyTimeToLive: 'P90D',
          candidateStarterUsers: 'demo,manager',
          candidateStarterGroups: 'adjusters',
        },
      ]),
    );
    expect(
      pick(proc, [
        'versionTag',
        'historyTimeToLive',
        'candidateStarterUsers',
        'candidateStarterGroups',
      ]),
    ).toEqual({
      versionTag: '1.4.2',
      historyTimeToLive: 'P90D',
      candidateStarterUsers: 'demo,manager',
      candidateStarterGroups: 'adjusters',
    });
    // The projection covers every process property the descriptor declares,
    // so an empty `$attrs` closes the undeclared case.
    expect(proc.$attrs).toEqual({});
  });

  it("writes each node's settings as its own operaton: attributes and extension children, the retry cycle as a child, and nothing on a node carrying none", async () => {
    const xml = await irToXml([
      minimalProcess(
        [
          {
            kind: 'startEvent',
            id: 'Start',
            asyncAfter: true,
            jobPriority: '50',
            initiator: 'claimant',
          },
          {
            kind: 'userTask',
            id: 'Review',
            assignee: 'demo',
            formKey: 'embedded:app:forms/review.html',
            candidateUsers: 'ann,bob',
            candidateGroups: 'approvers',
            dueDate: '${dateTime().plusDays(2)}',
            followUpDate: '2026-01-31T12:00:00',
            priority: '75',
            asyncBefore: true,
            exclusive: false,
            formFields: [{ id: 'amount', type: 'number', label: 'Amount' }],
            retryCycle: 'R3/PT5M',
          },
          {
            kind: 'serviceTask',
            id: 'Auto',
            binding: exprBinding('${auto.run(execution)}'),
            resultVariable: 'outcome',
          },
          {
            kind: 'scriptTask',
            id: 'Calc',
            format: 'javascript',
            code: 'total = 1;',
            resultVariable: 'total',
            retryCycle: 'R3/PT10M',
          },
          { kind: 'endEvent', id: 'End' },
        ],
        flowChain('Start', 'Review', 'Auto', 'Calc', 'End'),
      ),
    ]);
    expect(
      ['Start', 'Review', 'Auto', 'Calc', 'End'].map((id) =>
        openingTag(xml, id),
      ),
    ).toEqual([
      '<bpmn:startEvent id="Start" operaton:asyncAfter="true" operaton:jobPriority="50" operaton:initiator="claimant">',
      '<bpmn:userTask id="Review" name="Review" operaton:asyncBefore="true" operaton:exclusive="false" operaton:assignee="demo" operaton:candidateUsers="ann,bob" operaton:candidateGroups="approvers" operaton:dueDate="${dateTime().plusDays(2)}" operaton:followUpDate="2026-01-31T12:00:00" operaton:priority="75" operaton:formKey="embedded:app:forms/review.html">',
      '<bpmn:serviceTask id="Auto" name="Auto" operaton:expression="${auto.run(execution)}" operaton:resultVariable="outcome">',
      '<bpmn:scriptTask id="Calc" name="Calc" scriptFormat="javascript" operaton:resultVariable="total">',
      '<bpmn:endEvent id="End">',
    ]);
    expect(
      ['Start', 'Review', 'Auto', 'Calc', 'End'].map((id) =>
        childBlock(xml, id, 'bpmn:extensionElements'),
      ),
    ).toEqual([
      undefined,
      '<bpmn:extensionElements>\n' +
        '        <operaton:formData>\n' +
        '          <operaton:formField id="amount" label="Amount" type="long" />\n' +
        '        </operaton:formData>\n' +
        '        <operaton:failedJobRetryTimeCycle>R3/PT5M</operaton:failedJobRetryTimeCycle>\n' +
        '      </bpmn:extensionElements>',
      undefined,
      '<bpmn:extensionElements>\n' +
        '        <operaton:failedJobRetryTimeCycle>R3/PT10M</operaton:failedJobRetryTimeCycle>\n' +
        '      </bpmn:extensionElements>',
      undefined,
    ]);
  });

  it.each<[Gateway['kind'], string]>([
    ['parallelGateway', 'bpmn:parallelGateway'],
    ['eventBasedGateway', 'bpmn:eventBasedGateway'],
  ])(
    'a %s serializes its job settings and listeners like an activity',
    async (kind, tag) => {
      const xml = await irToXml([
        around({
          kind,
          id: 'G',
          asyncBefore: true,
          asyncAfter: true,
          exclusive: false,
          jobPriority: '30',
          retryCycle: 'R3/PT1M',
          executionListeners: [
            { event: 'start', binding: classBinding('x.L') },
          ],
        }),
      ]);
      expect([
        openingTag(xml, 'G'),
        childBlock(xml, 'G', 'bpmn:extensionElements'),
      ]).toEqual([
        `<${tag} id="G" operaton:asyncBefore="true" operaton:asyncAfter="true" operaton:exclusive="false" operaton:jobPriority="30">`,
        '<bpmn:extensionElements>\n' +
          '        <operaton:executionListener event="start" class="x.L" />\n' +
          '        <operaton:failedJobRetryTimeCycle>R3/PT1M</operaton:failedJobRetryTimeCycle>\n' +
          '      </bpmn:extensionElements>',
      ]);
    },
  );
});

describe('irToXml: extension elements', () => {
  it('writes every group a user task carries under one wrapper in canonical order, parameters in IR order, listeners unprefixed', async () => {
    const xml = await irToXml([
      around({
        kind: 'userTask',
        id: 'Review',
        formFields: [{ id: 'amount', type: 'number' }],
        inputParameters: [
          { name: 'plain', value: { kind: 'text', text: 'hello' } },
          {
            name: 'scripted',
            value: { kind: 'script', format: 'groovy', code: 'a + b' },
          },
          {
            name: 'nested',
            value: {
              kind: 'list',
              items: [
                { kind: 'text', text: 'first' },
                {
                  kind: 'map',
                  entries: [
                    { key: 'inner', value: { kind: 'text', text: 'x' } },
                    {
                      key: 'deeper',
                      value: {
                        kind: 'list',
                        items: [{ kind: 'text', text: 'z' }],
                      },
                    },
                  ],
                },
              ],
            },
          },
        ],
        outputParameters: [
          {
            name: 'result',
            value: {
              kind: 'map',
              entries: [{ key: 'code', value: { kind: 'text', text: '200' } }],
            },
          },
        ],
        executionListeners: [
          { event: 'start', binding: classBinding('com.example.Enter') },
          {
            event: 'end',
            binding: { kind: 'script', format: 'javascript', code: 'log(1);' },
          },
        ],
        taskListeners: [
          { event: 'create', binding: exprBinding('${audit.log()}') },
          {
            event: 'timeout',
            binding: delegateBinding('${escalate}'),
            timer: timerDef('duration', 'PT2H'),
          },
        ],
        retryCycle: 'R3/PT5M',
      }),
    ]);
    expect(xml.match(/<bpmn:extensionElements/g)).toHaveLength(1);
    const review = childById(await parseProc(xml), 'Review');
    expect(review.extensionElements?.values.map((v) => v.$type)).toEqual([
      'operaton:InputOutput',
      'operaton:FormData',
      'operaton:ExecutionListener',
      'operaton:ExecutionListener',
      'operaton:TaskListener',
      'operaton:TaskListener',
      'operaton:FailedJobRetryTimeCycle',
    ]);

    const block = extensionBlock(xml);
    expect(
      [
        ...block.matchAll(/<operaton:(?:in|out)putParameter name="([^"]+)"/g),
      ].map((m) => m[1]),
    ).toEqual(['plain', 'scripted', 'nested', 'result']);
    expect(
      ['plain', 'scripted', 'nested', 'result'].map((name) =>
        parameterContent(block, name).replace(/\s*\n\s*/g, ''),
      ),
    ).toEqual([
      'hello',
      '<operaton:script scriptFormat="groovy">a + b</operaton:script>',
      '<operaton:list><operaton:value>first</operaton:value><operaton:map><operaton:entry key="inner">x</operaton:entry><operaton:entry key="deeper"><operaton:list><operaton:value>z</operaton:value></operaton:list></operaton:entry></operaton:map></operaton:list>',
      '<operaton:map><operaton:entry key="code">200</operaton:entry></operaton:map>',
    ]);

    // A prefixed attribute here would be one the engine ignores, and the
    // parsed tree reports the property either way, so this reads the text.
    expect(listenerTags(block)).toEqual([
      '<operaton:executionListener event="start" class="com.example.Enter" />',
      '<operaton:executionListener event="end">',
      '<operaton:taskListener event="create" expression="${audit.log()}" />',
      '<operaton:taskListener id="Review_timeout_1" event="timeout" delegateExpression="${escalate}">',
    ]);
    expect(block).toMatch(
      /<operaton:executionListener event="end">\s*<operaton:script scriptFormat="javascript">log\(1\);<\/operaton:script>\s*<\/operaton:executionListener>/,
    );
    expect(block).toMatch(
      /event="timeout"[^>]*>\s*<bpmn:timerEventDefinition>\s*<bpmn:timeDuration[^>]*>PT2H<\/bpmn:timeDuration>\s*<\/bpmn:timerEventDefinition>\s*<\/operaton:taskListener>/,
    );
  });

  it('a class-bound task listener writes a literal field as stringValue and a ${...} or #{...} one as an expression child', async () => {
    const xml = await irToXml([
      around({
        kind: 'userTask',
        id: 'Task',
        taskListeners: [
          {
            event: 'create',
            binding: {
              ...classBinding('com.example.Impl'),
              fields: [
                { name: 'literal', value: 'hello' },
                { name: 'raw', value: '${x}' },
                { name: 'deferred', value: '#{x}' },
              ],
            },
          },
        ],
      }),
    ]);
    expect(
      [
        ...xml.matchAll(/<operaton:field [\s\S]*?(?:\/>|<\/operaton:field>)/g),
      ].map((m) => m[0].replace(/\s*\n\s*/g, '')),
    ).toEqual([
      '<operaton:field name="literal" stringValue="hello" />',
      '<operaton:field name="raw"><operaton:expression>${x}</operaton:expression></operaton:field>',
      '<operaton:field name="deferred"><operaton:expression>#{x}</operaton:expression></operaton:field>',
    ]);
  });

  it("places a call activity's io block before its mappings and its retry cycle last", async () => {
    const xml = await irToXml([
      minimalCallIr({
        ...callActivity('CallSub', 'sub-process'),
        inputParameters: [ioParam('amount', textValue('${total}'))],
        inMappings: [{ kind: 'all' }],
        executionListeners: [
          { event: 'start', binding: classBinding('com.example.Enter') },
        ],
        retryCycle: 'R5/PT1M',
      }),
    ]);
    const call = childById(await parseProc(xml), 'CallSub');
    expect(call.extensionElements?.values.map((v) => v.$type)).toEqual([
      'operaton:InputOutput',
      'operaton:In',
      'operaton:ExecutionListener',
      'operaton:FailedJobRetryTimeCycle',
    ]);
  });

  it('emits nothing but the io block for a node carrying only parameters', async () => {
    const xml = await irToXml([
      around({
        kind: 'serviceTask',
        id: 'Fetch',
        binding: externalBinding('fetch'),
        outputParameters: [ioParam('body', textValue('${response}'))],
      }),
    ]);
    expect(xml.match(/<bpmn:extensionElements/g)).toHaveLength(1);
    expect(extensionBlock(xml)).toBe(`<bpmn:extensionElements>
        <operaton:inputOutput>
          <operaton:outputParameter name="body">\${response}</operaton:outputParameter>
        </operaton:inputOutput>
      </bpmn:extensionElements>`);
  });
});

describe('irToXml: user task forms', () => {
  it('writes a latest formRef with no version, and every extra a form field carries in descriptor order, datePattern and constraints in IR order, no empty group for a field with none', async () => {
    const fields: FormField[] = [
      {
        id: 'plan',
        type: 'enum',
        label: 'Plan',
        defaultValue: 'basic',
        properties: [{ key: 'description', value: 'Sets the fee' }],
        constraints: [
          { name: 'required' },
          { name: 'validator', config: 'com.example.Check' },
        ],
        values: [{ id: 'basic', label: 'Basic' }, { id: 'plus' }],
      },
      { id: 'birthDate', type: 'date', datePattern: 'dd/MM/yyyy' },
      {
        id: 'amount',
        type: 'number',
        constraints: [
          { name: 'min', config: '0' },
          { name: 'max', config: '5000' },
        ],
      },
      { id: 'note', type: 'string' },
    ];
    const xml = await irToXml([
      around({
        kind: 'userTask',
        id: 'Task',
        formRef: { key: 'review-form', binding: { kind: 'latest' } },
        formFields: fields,
      }),
    ]);
    expect(
      pick(childById(await parseProc(xml), 'Task'), [
        'formRef',
        'formRefBinding',
        'formRefVersion',
      ]),
    ).toEqual({ formRef: 'review-form', formRefBinding: 'latest' });
    expect(extensionBlock(xml)).toBe(`<bpmn:extensionElements>
        <operaton:formData>
          <operaton:formField id="plan" label="Plan" type="enum" defaultValue="basic">
            <operaton:properties>
              <operaton:property id="description" value="Sets the fee" />
            </operaton:properties>
            <operaton:validation>
              <operaton:constraint name="required" />
              <operaton:constraint name="validator" config="com.example.Check" />
            </operaton:validation>
            <operaton:value id="basic" name="Basic" />
            <operaton:value id="plus" />
          </operaton:formField>
          <operaton:formField id="birthDate" type="date" datePattern="dd/MM/yyyy" />
          <operaton:formField id="amount" type="long">
            <operaton:validation>
              <operaton:constraint name="min" config="0" />
              <operaton:constraint name="max" config="5000" />
            </operaton:validation>
          </operaton:formField>
          <operaton:formField id="note" type="string" />
        </operaton:formData>
      </bpmn:extensionElements>`);
  });
});

describe('irToXml: form properties', () => {
  // Dropping the builder call or an attribute in it turns the matching line red.
  it('writes each form property where Operaton reads it, beside the form data, on a user task and on the start, with only the attributes the IR carries', async () => {
    const formProperties: FormProperty[] = [
      {
        id: 'amount',
        name: 'Amount',
        type: 'number',
        required: true,
        readable: false,
        writable: false,
        variable: 'total',
        expression: '#{bean.x}',
        defaultValue: '5',
      },
      { id: 'memo' },
      {
        id: 'kind',
        type: 'enum',
        values: [{ id: 'a', label: 'Alpha' }, { id: 'b' }],
      },
      { id: 'due', type: 'date', datePattern: 'yyyy-MM-dd' },
    ];
    const xml = await irToXml([
      chained([
        { kind: 'startEvent', id: 'Start', formProperties },
        {
          kind: 'userTask',
          id: 'Task',
          formFields: [{ id: 'note', type: 'string' }],
          formProperties,
        },
      ]),
    ]);
    const block = `<bpmn:extensionElements>
        <operaton:formProperty id="amount" name="Amount" type="long" required="true" readable="false" writable="false" variable="total" expression="#{bean.x}" default="5" />
        <operaton:formProperty id="memo" />
        <operaton:formProperty id="kind" type="enum">
          <operaton:value id="a" name="Alpha" />
          <operaton:value id="b" />
        </operaton:formProperty>
        <operaton:formProperty id="due" type="date" datePattern="yyyy-MM-dd" />
      </bpmn:extensionElements>`;
    expect(
      xml.match(/<bpmn:extensionElements>[\s\S]*?<\/bpmn:extensionElements>/g),
    ).toEqual([
      block,
      block.replace(
        '<bpmn:extensionElements>\n',
        '<bpmn:extensionElements>\n        <operaton:formData>\n          <operaton:formField id="note" type="string" />\n        </operaton:formData>\n',
      ),
    ]);
    const { processes } = await xmlToIr(xml);
    expect(
      processes[0].flowElements.map((el) =>
        'formProperties' in el ? el.formProperties : undefined,
      ),
    ).toEqual([formProperties, formProperties]);
  });
});

describe('irToXml: user task property declarations', () => {
  it('writes each declaration as a bpmn:property where Operaton reads it, name always, id and settings only when present, string writing no type, and the import reads it back unchanged', async () => {
    const variableDeclarations: VariableDeclaration[] = [
      { name: 'a', type: 'string' },
      { name: 'amount', type: 'number', id: 'Property_1' },
      {
        name: 'b',
        type: 'any',
        src: 'orders',
        srcExpr: '${order.address}',
        dst: 'x',
        dstExpr: '${y}',
        link: 'z',
        linkExpr: '${w}',
      },
    ];
    const xml = await irToXml([
      around({ kind: 'userTask', id: 'Task', variableDeclarations }),
    ]);
    const task = xml.slice(
      xml.indexOf('<bpmn:userTask id="Task"'),
      xml.indexOf('</bpmn:userTask>'),
    );
    expect(task.match(/<bpmn:property [^>]*\/>/g)).toEqual([
      '<bpmn:property name="a" />',
      '<bpmn:property id="Property_1" name="amount" operaton:type="number" />',
      '<bpmn:property name="b" operaton:type="any" operaton:src="orders" operaton:srcExpr="${order.address}" operaton:dst="x" operaton:dstExpr="${y}" operaton:link="z" operaton:linkExpr="${w}" />',
    ]);
    const { processes } = await xmlToIr(xml);
    expect(
      processes[0].flowElements.find((fe) => fe.kind === 'userTask'),
    ).toMatchObject({ variableDeclarations });
  });
});

describe('irToXml: a single-branch else fail', () => {
  // Goes red when the split is lowered as an exclusive gateway: the written
  // tag changes and the importer refuses the file.
  it('writes an inclusive gateway with one conditioned flow and no default, and the import reads it back', async () => {
    const compiled = await parseIr(
      'process P { var x: boolean start S if (x) { } else fail end E }',
    );
    const xml = await irToXml([compiled]);
    expect(
      extractNodeBlock(xml, 'Gateway_P_1_split').replace(/>\s+</g, '><'),
    ).toBe(
      '<bpmn:inclusiveGateway id="Gateway_P_1_split"><bpmn:incoming>Flow_S_Gateway_P_1_split</bpmn:incoming><bpmn:outgoing>Flow_Gateway_P_1_split_Gateway_P_1_join</bpmn:outgoing></bpmn:inclusiveGateway>',
    );
    const { processes } = await xmlToIr(xml);
    expect(
      processes[0].flowElements.find((fe) => fe.id === 'Gateway_P_1_split'),
    ).toEqual({ kind: 'inclusiveGateway', id: 'Gateway_P_1_split' });
  });
});

describe('irToXml: task kinds', () => {
  it('emits a bare bpmn:task, and one bpmn:Message root shared by a receive task and an await of its name, re-read clean', async () => {
    const xml = await irToXml([
      chained([
        { kind: 'startEvent', id: 'Start' },
        { kind: 'task', id: 'Step' },
        { kind: 'receiveTask', id: 'Wait', messageName: 'OrderPaid' },
        typedEvent('intermediateCatchEvent', 'Again', messageDef('OrderPaid')),
        {
          kind: 'serviceTask',
          id: 'Notify',
          element: 'send',
          binding: classBinding('com.example.Notify'),
        },
        {
          kind: 'serviceTask',
          id: 'Rate',
          element: 'businessRule',
          binding: {
            kind: 'decision',
            decisionRef: 'riskRating',
            binding: { kind: 'version', version: '3' },
            mapDecisionResult: 'singleEntry',
          },
          resultVariable: 'risk',
        },
        { kind: 'endEvent', id: 'End' },
      ]),
    ]);
    await expectNoModdleWarnings(xml);
    expect(openingTag(xml, 'Step')).toBe('<bpmn:task id="Step" name="Step">');
    const defs = await parseDefs(xml);
    expect(
      rootsOfType(defs, 'bpmn:Message').map((r) => pick(r, ['id', 'name'])),
    ).toEqual([{ id: 'Message_OrderPaid', name: 'OrderPaid' }]);
    const wait = requireDeep(defs, 'Wait');
    expect([
      wait.$type,
      wait.messageRef?.id,
      soleDef(requireDeep(defs, 'Again')).messageRef?.id,
    ]).toEqual(['bpmn:ReceiveTask', 'Message_OrderPaid', 'Message_OrderPaid']);
  });
});

const OVER_LINES: LoopCharacteristics = {
  collection: 'lines',
  elementVariable: 'line',
};
const OVER_LINES_TAG =
  '<bpmn:multiInstanceLoopCharacteristics operaton:collection="lines" operaton:elementVariable="line" />';

describe('irToXml: multi-instance loop characteristics', () => {
  it('writes the loop child under the own tag of every kind that can carry one, re-read clean', async () => {
    const xml = await irToXml([
      chained([
        { kind: 'startEvent', id: 'Start' },
        { kind: 'task', id: 'Step', loop: OVER_LINES },
        { kind: 'userTask', id: 'Approve', loop: OVER_LINES },
        {
          kind: 'serviceTask',
          id: 'Notify',
          element: 'send',
          binding: classBinding('com.example.Notify'),
          loop: OVER_LINES,
        },
        {
          ...scriptTask('Compute', 'javascript', 'var x = 1;'),
          loop: OVER_LINES,
        },
        { kind: 'receiveTask', id: 'Wait', loop: OVER_LINES },
        {
          ...chainedSub(
            'Fulfil',
            [
              { kind: 'startEvent', id: 'SubStart' },
              { kind: 'endEvent', id: 'SubEnd' },
            ],
            { prefix: 'SubFlow' },
          ),
          loop: OVER_LINES,
        },
        { ...callActivity('Regional', 'regional-report'), loop: OVER_LINES },
        { kind: 'endEvent', id: 'End' },
      ]),
    ]);
    await expectNoModdleWarnings(xml);
    expect(
      [
        'Step',
        'Approve',
        'Notify',
        'Compute',
        'Wait',
        'Fulfil',
        'Regional',
      ].map(
        (id) =>
          `${extractNodeBlock(xml, id).split(' ')[0]} ${childBlock(xml, id, 'bpmn:multiInstanceLoopCharacteristics')}`,
      ),
    ).toEqual(
      [
        '<bpmn:task',
        '<bpmn:userTask',
        '<bpmn:sendTask',
        '<bpmn:scriptTask',
        '<bpmn:receiveTask',
        '<bpmn:subProcess',
        '<bpmn:callActivity',
      ].map((tag) => `${tag} ${OVER_LINES_TAG}`),
    );
  });

  it.each<[string, LoopCharacteristics, string | undefined]>([
    [
      'a sequential loop writes isSequential before the collection',
      { ...OVER_LINES, sequential: true },
      '<bpmn:multiInstanceLoopCharacteristics isSequential="true" operaton:collection="lines" operaton:elementVariable="line" />',
    ],
    [
      'a count is the loopCardinality body',
      { cardinality: '${n}' },
      '<bpmn:multiInstanceLoopCharacteristics>\n' +
        '        <bpmn:loopCardinality xsi:type="bpmn:tFormalExpression">${n}</bpmn:loopCardinality>\n' +
        '      </bpmn:multiInstanceLoopCharacteristics>',
    ],
    [
      'a completion condition is the completionCondition body, escaped by the writer',
      { ...OVER_LINES, completionCondition: '${nrOfCompletedInstances >= 2}' },
      '<bpmn:multiInstanceLoopCharacteristics operaton:collection="lines" operaton:elementVariable="line">\n' +
        '        <bpmn:completionCondition xsi:type="bpmn:tFormalExpression">${nrOfCompletedInstances &gt;= 2}</bpmn:completionCondition>\n' +
        '      </bpmn:multiInstanceLoopCharacteristics>',
    ],
  ])('%s', async (_title, loop, expected) => {
    const xml = await irToXml([
      around({ kind: 'userTask', id: 'Approve', loop }),
    ]);
    expect(
      childBlock(xml, 'Approve', 'bpmn:multiInstanceLoopCharacteristics'),
    ).toBe(expected);
  });
});

describe('irToXml: sub-process layout', () => {
  it.each<[string, BpmnProcess, Record<string, string[]>]>([
    [
      'event sub-processes, nested and top-level',
      eventIr,
      {
        OuterSub: [
          'OSubStart',
          'OWork',
          'OSubEnd',
          'ErrHandler',
          'CompHandler',
        ],
        ErrHandler: ['ErrStart', 'ErrHandler_Work', 'ErrHandler_End'],
        CompHandler: ['CompStart', 'CompHandler_Work', 'CompHandler_End'],
        EscHandler: ['EscStart', 'EscHandler_Work', 'EscHandler_End'],
        MsgHandler: ['MsgStart', 'MsgHandler_Work', 'MsgHandler_End'],
        SigHandler: ['SigStart', 'SigHandler_Work', 'SigHandler_End'],
      },
    ],
    [
      'a transaction holding a sub-process',
      transactionIr,
      {
        Book: ['TxStart', 'Settle', 'GiveUp'],
        Settle: ['SStart', 'Ledger', 'SEnd'],
      },
    ],
  ])(
    'lays every child strictly inside its parent, under one diagram: %s',
    async (_title, ir, containment) => {
      const xml = await irToXml([ir]);
      expect(xml.match(/<bpmndi:BPMNDiagram\b/g)).toHaveLength(1);
      const shapes = await diShapes(xml);
      for (const [parentId, childIds] of Object.entries(containment)) {
        const outer = requireShape(shapes, parentId);
        const outside = childIds.filter((id) => {
          const inner = requireShape(shapes, id);
          return !(
            inner.x > outer.x &&
            inner.y > outer.y &&
            inner.x + inner.width < outer.x + outer.width &&
            inner.y + inner.height < outer.y + outer.height
          );
        });
        expect(outside, parentId).toEqual([]);
      }
    },
  );
});

describe('irToXml: branch layout', () => {
  it('lays out the branch after an empty one below the branch before it', async () => {
    const source = `process P {
      var x: any
      start S
      if (x == 1) {
        user A
      } else if (x == 2) {
      } else {
        user B
        user C
      }
      end E
    }`;
    const shapes = await diShapes(await irToXml([await parseIr(source)]));
    const a = requireShape(shapes, 'A');
    const b = requireShape(shapes, 'B');
    const c = requireShape(shapes, 'C');
    expect({ bx: b.x, below: b.y > a.y, cy: c.y }).toEqual({
      bx: a.x,
      below: true,
      cy: b.y,
    });
  });
});

async function expectNoModdleWarnings(xml: string): Promise<void> {
  const { warnings } = await createModdle().fromXML(xml);
  expect(warnings).toEqual([]);
}

/** The listed properties of a parsed node, the `undefined` ones left out. */
function pick(
  node: Moddle,
  keys: readonly (keyof Moddle)[],
): Record<string, unknown> {
  return Object.fromEntries(
    keys.filter((k) => node[k] !== undefined).map((k) => [k, node[k]]),
  );
}

/**
 * The first `<bpmn:extensionElements>` block, as raw text: the parsed tree
 * reports a property whether or not its prefix was written the way the engine
 * expects.
 */
function extensionBlock(xml: string): string {
  const closeTag = '</bpmn:extensionElements>';
  const open = xml.indexOf('<bpmn:extensionElements>');
  const close = xml.indexOf(closeTag);
  if (open === -1 || close === -1) {
    throw new Error('No <bpmn:extensionElements> block in the output.');
  }
  return xml.slice(open, close + closeTag.length);
}

function parameterContent(block: string, name: string): string {
  const match = block.match(
    new RegExp(
      `<operaton:(in|out)putParameter name="${name}">([\\s\\S]*?)</operaton:\\1putParameter>`,
    ),
  );
  if (match === null) throw new Error(`No parameter named "${name}".`);
  return match[2]!;
}

function listenerTags(block: string): string[] {
  return [...block.matchAll(/<operaton:(?:execution|task)Listener[^>]*>/g)].map(
    (m) => m[0],
  );
}

/** Parsed with the Operaton extension, so an undeclared `operaton:` name draws a warning. */
async function parseDefs(xml: string): Promise<Moddle> {
  const { rootElement } = await createModdle().fromXML(xml);
  return rootElement as unknown as Moddle;
}

const xmlDefs = async (ir: BpmnProcess): Promise<Moddle> =>
  parseDefs(await irToXml([ir]));

const parseProc = async (xml: string): Promise<Moddle> =>
  processOf(await parseDefs(xml));

function processOf(defs: Moddle): Moddle {
  const proc = defs.rootElements.find((e) => e.$type === 'bpmn:Process');
  if (proc === undefined) throw new Error('No bpmn:Process in the output.');
  return proc;
}

function rootsOfType(defs: Moddle, $type: string): Moddle[] {
  return defs.rootElements.filter((r) => r.$type === $type);
}

function requireDeep(defs: Moddle, id: string): Moddle {
  const find = (container: Moddle): Moddle | undefined => {
    for (const el of container.flowElements ?? []) {
      if (el.id === id) return el;
      const nested = find(el);
      if (nested !== undefined) return nested;
    }
    return undefined;
  };
  const found = find(processOf(defs));
  if (found === undefined) throw new Error(`Flow node id="${id}" not found.`);
  return found;
}

function childById(container: Moddle, id: string): Moddle {
  const found = (container.flowElements ?? []).find((e) => e.id === id);
  if (found === undefined) throw new Error(`Child id="${id}" not found.`);
  return found;
}

function soleDef(node: Moddle): Moddle {
  const def = node.eventDefinitions?.[0];
  if (def === undefined)
    throw new Error(`Node id="${node.id}" has no event definition.`);
  return def;
}

function minimalCallIr(call: FlowElement): BpmnProcess {
  return minimalProcess(
    [
      { kind: 'startEvent', id: 'Start' },
      call,
      { kind: 'endEvent', id: 'End' },
    ],
    [edge('Start', call.id), edge(call.id, 'End')],
  );
}

interface DiBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Every `bpmndi:BPMNShape` bounds, keyed by the id of the element it lays out. */
async function diShapes(xml: string): Promise<Map<string, DiBounds>> {
  const defs = (await createModdle().fromXML(xml)).rootElement as unknown as {
    diagrams?: {
      plane?: {
        planeElement?: {
          $type: string;
          bpmnElement?: { id: string };
          bounds?: DiBounds;
        }[];
      };
    }[];
  };
  const shapes = new Map<string, DiBounds>();
  for (const el of defs.diagrams?.[0]?.plane?.planeElement ?? []) {
    if (el.$type === 'bpmndi:BPMNShape' && el.bpmnElement && el.bounds) {
      shapes.set(el.bpmnElement.id, el.bounds);
    }
  }
  return shapes;
}

function requireShape(shapes: Map<string, DiBounds>, id: string): DiBounds {
  const shape = shapes.get(id);
  if (shape === undefined) throw new Error(`No BPMNShape for "${id}".`);
  return shape;
}

/** Every DI element of the document's one diagram. */
function diagramElements(defs: Moddle): Moddle[] {
  return defs.diagrams?.[0]?.plane?.planeElement ?? [];
}

/** One loose type over every parsed moddle node. */
interface Moddle {
  $type: string;
  /** Attributes the descriptor does not declare for this type land here. */
  $attrs: Record<string, string>;
  id?: string;
  name?: string;
  body?: string;
  text?: string;
  documentation?: Moddle[];
  rootElements: Moddle[];
  participants?: Moddle[];
  processRef?: Moddle;
  diagrams?: { plane?: { planeElement?: Moddle[] } }[];
  bpmnElement?: Moddle;
  bounds?: DiBounds;
  waypoint?: { x: number; y: number }[];
  isExecutable?: boolean;
  isForCompensation?: boolean;
  flowElements?: Moddle[];
  artifacts?: Moddle[];
  associationDirection?: string;
  sourceRef?: Moddle;
  targetRef?: Moddle;
  activityRef?: Moddle;
  eventDefinitions?: Moddle[];
  extensionElements?: { values: Moddle[] };
  incoming?: Moddle[];
  outgoing?: Moddle[];
  errorRef?: Moddle;
  escalationRef?: Moddle;
  messageRef?: Moddle;
  signalRef?: Moddle;
  condition?: Moddle;
  timeDuration?: Moddle;
  timeDate?: Moddle;
  timeCycle?: Moddle;
  errorCode?: string;
  errorMessage?: string;
  errorCodeVariable?: string;
  errorMessageVariable?: string;
  escalationCode?: string;
  escalationCodeVariable?: string;
  isInterrupting?: boolean;
  triggeredByEvent?: boolean;
  versionTag?: string;
  historyTimeToLive?: string;
  candidateStarterUsers?: string;
  candidateStarterGroups?: string;
  formRef?: string;
  formRefBinding?: string;
  formRefVersion?: string;
  calledElement?: string;
  calledElementBinding?: string;
  calledElementVersion?: string;
  variableMappingClass?: string;
  variableMappingDelegateExpression?: string;
  source?: string;
  sourceExpression?: string;
  variables?: string;
  target?: string;
  businessKey?: string;
  local?: boolean;
}

/** The opening tag of a node, or of its first `tag` child. */
function openingTag(xml: string, id: string, tag?: string): string {
  const block =
    tag === undefined ? extractNodeBlock(xml, id) : childBlock(xml, id, tag)!;
  return block.split('\n')[0]!;
}

/**
 * The serialized text of one flow node. Reading the text is how a test sees an
 * absent attribute: on read, moddle fills the schema default either way.
 */
function extractNodeBlock(xml: string, nodeId: string): string {
  const idPos = xml.indexOf(`id="${nodeId}"`);
  if (idPos === -1) throw new Error(`Node id="${nodeId}" not in the output.`);
  return elementAt(xml, xml.lastIndexOf('<', idPos));
}

function childBlock(
  xml: string,
  nodeId: string,
  tag: string,
): string | undefined {
  const node = extractNodeBlock(xml, nodeId);
  const start = node.indexOf(`<${tag}`);
  return start === -1 ? undefined : elementAt(node, start);
}

function elementAt(xml: string, tagStart: number): string {
  const tagName = /^<([^\s/>]+)/.exec(xml.slice(tagStart))?.[1];
  const openTagEnd = xml.indexOf('>', tagStart);
  if (tagName === undefined || openTagEnd === -1) {
    throw new Error(`No element opens at position ${tagStart}.`);
  }
  // Decided from the opening tag alone: scanning ahead for the first `/>`
  // would stop at a self-closing child, such as a repeated activity's loop.
  if (xml[openTagEnd - 1] === '/') return xml.slice(tagStart, openTagEnd + 1);
  const closeTag = `</${tagName}>`;
  const closeTagPos = xml.indexOf(closeTag, openTagEnd);
  if (closeTagPos === -1) throw new Error(`Unterminated <${tagName}>.`);
  return xml.slice(tagStart, closeTagPos + closeTag.length);
}

const tagBlock = (xml: string, tag: string): string => {
  const open = xml.indexOf(`<${tag}`);
  if (open === -1) throw new Error(`No <${tag}> in the output.`);
  return elementAt(xml, open).replace(/>\s+</g, '><');
};

const firstOfKind = (process: BpmnProcess, kind: FlowElement['kind']) =>
  process.flowElements.find((fe) => fe.kind === kind);

describe('irToXml: settings compiled from a script', () => {
  // Reverting the matching lowering in astToIr or writer in irToXml turns its row red.
  it.each<
    readonly [
      title: string,
      source: string,
      read: (process: BpmnProcess) => unknown,
      expectedIr: unknown,
      written: (xml: string) => unknown,
      expectedXml: unknown,
    ]
  >([
    ...[
      [
        'a process without the setting gets the default history time to live',
        '',
        HISTORY_TIME_TO_LIVE,
        [`operaton:historyTimeToLive="${HISTORY_TIME_TO_LIVE}"`],
      ] as const,
      [
        'a process stating none sets no history time to live',
        '(historyTimeToLive: none)',
        undefined,
        null,
      ] as const,
      [
        'a process stating its history time to live keeps it',
        '(historyTimeToLive: "P7D")',
        'P7D',
        ['operaton:historyTimeToLive="P7D"'],
      ] as const,
    ].map(
      ([title, header, expectedIr, expectedXml]) =>
        [
          title,
          `process P${header} { start S end E }`,
          (p: BpmnProcess) => p.historyTimeToLive,
          expectedIr,
          (xml: string) =>
            /<bpmn:process [^>]*>/
              .exec(xml)![0]
              .match(/operaton:historyTimeToLive="[^"]*"/g),
          expectedXml,
        ] as const,
    ),
    [
      'a gateway statement writes its labels and listeners onto the split and join it creates',
      `process P {
  var amount: number
  start S
  if (amount > 100) (label: "Large amount?", joinLabel: "Merged", retryCycle: "R3/PT1M", joinAsyncBefore: true) {
    on start(class: "com.acme.Audit") { field level = "high" }
    on joinEnd(expression: "\${audit.done()}")
  } { user Approve } else { user AutoApprove }
  end E
}`,
      (p) =>
        p.flowElements
          .filter((fe) => fe.kind === 'exclusiveGateway')
          .map((fe) => [fe.name, fe.executionListeners]),
      [
        [
          'Large amount?',
          [
            {
              event: 'start',
              binding: {
                ...classBinding('com.acme.Audit'),
                fields: [{ name: 'level', value: 'high' }],
              },
            },
          ],
        ],
        [
          'Merged',
          [
            {
              event: 'end',
              binding: classBindingExpression('${audit.done()}'),
            },
          ],
        ],
      ],
      (xml) =>
        ['Gateway_P_1_split', 'Gateway_P_1_join'].map((id) =>
          extractNodeBlock(xml, id).replace(/>\s+</g, '><'),
        ),
      [
        '<bpmn:exclusiveGateway id="Gateway_P_1_split" name="Large amount?" default="Flow_Gateway_P_1_split_default"><bpmn:extensionElements><operaton:executionListener event="start" class="com.acme.Audit"><operaton:field name="level" stringValue="high" /></operaton:executionListener><operaton:failedJobRetryTimeCycle>R3/PT1M</operaton:failedJobRetryTimeCycle></bpmn:extensionElements><bpmn:incoming>Flow_S_Gateway_P_1_split</bpmn:incoming><bpmn:outgoing>Flow_Gateway_P_1_split_Approve</bpmn:outgoing><bpmn:outgoing>Flow_Gateway_P_1_split_default</bpmn:outgoing></bpmn:exclusiveGateway>',
        '<bpmn:exclusiveGateway id="Gateway_P_1_join" name="Merged" operaton:asyncBefore="true"><bpmn:extensionElements><operaton:executionListener event="end" expression="${audit.done()}" /></bpmn:extensionElements><bpmn:incoming>Flow_Approve_Gateway_P_1_join</bpmn:incoming><bpmn:incoming>Flow_AutoApprove_Gateway_P_1_join</bpmn:incoming><bpmn:outgoing>Flow_Gateway_P_1_join_E</bpmn:outgoing></bpmn:exclusiveGateway>',
      ],
    ],
    [
      'take lines are written in order as take listeners on the flow they observe, where Operaton reads them',
      `process P {
  var x: boolean
  start S
  if (x) {
    on take(class: "com.acme.Audit") { field level = "high" }
    on take(expression: "\${audit.took()}")
    user A
  } else { user B }
  end E
}`,
      (p) =>
        p.sequenceFlows.flatMap(({ id, takeListeners }) =>
          takeListeners === undefined ? [] : [[id, takeListeners]],
        ),
      [
        [
          'Flow_Gateway_P_1_split_A',
          [
            {
              ...classBinding('com.acme.Audit'),
              fields: [{ name: 'level', value: 'high' }],
            },
            classBindingExpression('${audit.took()}'),
          ],
        ],
      ],
      (xml) =>
        extractNodeBlock(xml, 'Flow_Gateway_P_1_split_A').replace(
          />\s+</g,
          '><',
        ),
      '<bpmn:sequenceFlow id="Flow_Gateway_P_1_split_A" name="x" sourceRef="Gateway_P_1_split" targetRef="A"><bpmn:extensionElements><operaton:executionListener event="take" class="com.acme.Audit"><operaton:field name="level" stringValue="high" /></operaton:executionListener><operaton:executionListener event="take" expression="${audit.took()}" /></bpmn:extensionElements><bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">${x}</bpmn:conditionExpression></bpmn:sequenceFlow>',
    ],
    [
      'process priorities become attributes of the process, verbatim',
      'process P(jobPriority: 5, taskPriority: "${prio}") { start S end E }',
      (p) => [p.jobPriority, p.taskPriority],
      ['5', '${prio}'],
      (xml) =>
        /<bpmn:process [^>]*>/
          .exec(xml)![0]
          .match(/operaton:\w*Priority="[^"]*"/g),
      ['operaton:jobPriority="5"', 'operaton:taskPriority="${prio}"'],
    ],
    [
      'process listeners sit in the process extension elements in source order, after the documentation',
      `process P(documentation: "Audited") {
  on start(class: "com.example.Started") { field greeting = "hi" }
  on end(expression: "\${audit.done()}")
  start S end E
}`,
      (p) => p.executionListeners,
      [
        {
          event: 'start',
          binding: {
            kind: 'class',
            className: 'com.example.Started',
            fields: [{ name: 'greeting', value: 'hi' }],
          },
        },
        { event: 'end', binding: classBindingExpression('${audit.done()}') },
      ],
      (xml) =>
        /<bpmn:process [\s\S]*?<\/bpmn:extensionElements>/
          .exec(xml)![0]
          .replace(/>\s+</g, '><'),
      '<bpmn:process id="P" name="P" isExecutable="true" operaton:historyTimeToLive="P30D"><bpmn:documentation>Audited</bpmn:documentation><bpmn:extensionElements><operaton:executionListener event="start" class="com.example.Started"><operaton:field name="greeting" stringValue="hi" /></operaton:executionListener><operaton:executionListener event="end" expression="${audit.done()}" /></bpmn:extensionElements>',
    ],
    [
      'a start formKey is an attribute of the start event',
      'process P { start S(formKey: "app:start.html") end E }',
      (p) => firstOfKind(p, 'startEvent'),
      { kind: 'startEvent', id: 'S', formKey: 'app:start.html' },
      (xml) =>
        tagBlock(xml, 'bpmn:startEvent').match(/operaton:formKey="[^"]*"/)![0],
      'operaton:formKey="app:start.html"',
    ],
    [
      'a start formRef with a version binding writes the key, the binding and the version',
      'process P { start S(formRef: "review", binding: version, version: 3) end E }',
      (p) => (firstOfKind(p, 'startEvent') as { formRef: unknown }).formRef,
      { key: 'review', binding: { kind: 'version', version: '3' } },
      (xml) =>
        tagBlock(xml, 'bpmn:startEvent').match(/operaton:formRef\w*="[^"]*"/g),
      [
        'operaton:formRef="review"',
        'operaton:formRefBinding="version"',
        'operaton:formRefVersion="3"',
      ],
    ],
    [
      'a form reference on a start whose form Operaton never parses is written as authored',
      `process P {
  start S
  start A message("MA", formRef: "a")
  start B message("MB", formRef: "b", binding: latest, version: 2)
  start C message("MC", formKey: "k", formRef: "c", binding: deployment)
  end E
}`,
      (p) =>
        p.flowElements
          .filter((fe) => fe.kind === 'startEvent')
          .map((fe) => {
            const { formKey, formRef } = fe as FormReference;
            return Object.fromEntries(
              Object.entries({ formKey, formRef }).filter(
                ([, value]) => value !== undefined,
              ),
            );
          }),
      [
        {},
        { formRef: { key: 'a' } },
        { formRef: { key: 'b', binding: { kind: 'latest' }, version: '2' } },
        {
          formKey: 'k',
          formRef: { key: 'c', binding: { kind: 'deployment' } },
        },
      ],
      (xml) =>
        [...xml.matchAll(/<bpmn:startEvent [^>]*>/g)].map((m) =>
          m[0].match(/operaton:form\w*="[^"]*"/g),
        ),
      [
        null,
        ['operaton:formRef="a"'],
        [
          'operaton:formRef="b"',
          'operaton:formRefBinding="latest"',
          'operaton:formRefVersion="2"',
        ],
        [
          'operaton:formKey="k"',
          'operaton:formRef="c"',
          'operaton:formRefBinding="deployment"',
        ],
      ],
    ],
    [
      'a start with a formKey, a business key field and another field writes both attributes and the form data',
      `process P {
  start S(formKey: "app:f") {
    form {
      orderNo: string "Order" (businessKey: true)
      note: string
    }
  }
  end E
}`,
      (p) => [
        (firstOfKind(p, 'startEvent') as { formKey: string }).formKey,
        (firstOfKind(p, 'startEvent') as { formFields: FormField[] })
          .formFields,
      ],
      [
        'app:f',
        [
          { id: 'orderNo', type: 'string', label: 'Order', businessKey: true },
          { id: 'note', type: 'string' },
        ],
      ],
      (xml) => [
        tagBlock(xml, 'bpmn:startEvent').match(/operaton:formKey="[^"]*"/)![0],
        tagBlock(xml, 'operaton:formData'),
      ],
      [
        'operaton:formKey="app:f"',
        '<operaton:formData businessKey="orderNo"><operaton:formField id="orderNo" label="Order" type="string" /><operaton:formField id="note" type="string" /></operaton:formData>',
      ],
    ],
    [
      'an end event input parameter sits in the end event extension elements',
      'process P { start S end E { input reason = "done" } }',
      (p) =>
        (firstOfKind(p, 'endEvent') as { inputParameters: unknown })
          .inputParameters,
      [{ name: 'reason', value: { kind: 'text', text: 'done' } }],
      (xml) => tagBlock(xml, 'bpmn:extensionElements'),
      '<bpmn:extensionElements><operaton:inputOutput><operaton:inputParameter name="reason">done</operaton:inputParameter></operaton:inputOutput></bpmn:extensionElements>',
    ],
    ...(
      [
        ['an end event', 'end E', 'endEvent'],
        ['a throw', 'throw signal Sent("S")', 'endEvent'],
        ['an emitted link', 'emit link ToL("L")', 'intermediateThrowEvent'],
      ] as const
    ).map(
      ([owner, head, kind]): [
        string,
        string,
        (process: BpmnProcess) => unknown,
        unknown,
        (xml: string) => unknown,
        unknown,
      ] => [
        `${owner} writes ${kind === 'endEvent' ? 'its input and no output' : 'no mapping'}, whatever the validator lets through`,
        `process P { start S ${head} { input a = "1" output b = "2" } }`,
        (p) => {
          const event = firstOfKind(p, kind) as IoMapped;
          return [event.inputParameters, event.outputParameters];
        },
        [
          kind === 'endEvent'
            ? [{ name: 'a', value: { kind: 'text', text: '1' } }]
            : undefined,
          undefined,
        ],
        (xml) =>
          [...xml.matchAll(/<operaton:(\w+Parameter) name="(\w+)"/g)].map(
            (m) => [m[1], m[2]],
          ),
        kind === 'endEvent' ? [['inputParameter', 'a']] : [],
      ],
    ),
    [
      'an emitted message keeps its binding on the definition and its output mapping on the event',
      'process P { start S emit message("Ping", class: "com.example.Send") { output sent = "yes" } end E }',
      (p) => {
        const event = firstOfKind(p, 'intermediateThrowEvent') as {
          binding: unknown;
          outputParameters: unknown;
        };
        return [event.binding, event.outputParameters];
      },
      [
        { kind: 'class', className: 'com.example.Send' },
        [{ name: 'sent', value: { kind: 'text', text: 'yes' } }],
      ],
      (xml) => {
        const event = tagBlock(xml, 'bpmn:intermediateThrowEvent');
        return [
          event.match(/<bpmn:messageEventDefinition[^>]*>/)![0],
          tagBlock(event, 'bpmn:extensionElements'),
        ];
      },
      [
        '<bpmn:messageEventDefinition messageRef="Message_Ping" operaton:class="com.example.Send" />',
        '<bpmn:extensionElements><operaton:inputOutput><operaton:outputParameter name="sent">yes</operaton:outputParameter></operaton:inputOutput></bpmn:extensionElements>',
      ],
    ],
    [
      'an await output parameter sits in the catch event extension elements',
      'process P { start S await signal("Go") { output got = "${payload}" } end E }',
      (p) =>
        (
          firstOfKind(p, 'intermediateCatchEvent') as {
            outputParameters: unknown;
          }
        ).outputParameters,
      [{ name: 'got', value: { kind: 'text', text: '${payload}' } }],
      (xml) =>
        tagBlock(
          tagBlock(xml, 'bpmn:intermediateCatchEvent'),
          'bpmn:extensionElements',
        ),
      '<bpmn:extensionElements><operaton:inputOutput><operaton:outputParameter name="got">${payload}</operaton:outputParameter></operaton:inputOutput></bpmn:extensionElements>',
    ],
    [
      'a race branch input parameter sits on the branch catch event',
      'process P { start S await { signal("L") { input seed = "1" } { user LeftTask } timer("PT1H") { user RightTask } } end E }',
      (p) =>
        p.flowElements
          .filter((fe) => fe.kind === 'intermediateCatchEvent')
          .map((fe) => (fe as { inputParameters?: unknown }).inputParameters),
      [[{ name: 'seed', value: { kind: 'text', text: '1' } }], undefined],
      (xml) =>
        [
          ...xml.matchAll(/<operaton:inputParameter name="(\w+)">([^<]*)</g),
        ].map((m) => [m[1], m[2]]),
      [['seed', '1']],
    ],
  ])('%s', async (_title, source, read, expectedIr, written, expectedXml) => {
    const process = await parseIr(source);
    expect(read(process)).toEqual(expectedIr);
    expect(written(await irToXml([process]))).toEqual(expectedXml);
  });

  it.each([
    [
      'a flagged field names itself on the form data',
      true,
      ' businessKey="note"',
    ],
    ['no flagged field writes no attribute', false, ''],
  ])('%s', async (_title, flagged, attribute) => {
    const xml = await irToXml([
      around({
        kind: 'userTask',
        id: 'Task',
        formFields: [
          { id: 'other', type: 'string' },
          {
            id: 'note',
            type: 'string',
            ...(flagged ? { businessKey: true } : {}),
          },
        ],
      }),
    ]);
    expect(tagBlock(xml, 'operaton:formData').split('>')[0]).toBe(
      `<operaton:formData${attribute}`,
    );
  });
});

describe('irToXml: signal payloads and injected fields compiled from a script', () => {
  it('a thrown signal exports the async flag and the in children Operaton reads off its definition', async () => {
    const xml = await irToXml([
      await parseIr(
        'process P { user A emit signal Sent("S", async: true, businessKey: "${bk}") { in b = a  in total = amount + tax  in local * } }',
      ),
    ]);
    expect(tagBlock(xml, 'bpmn:signalEventDefinition')).toBe(
      '<bpmn:signalEventDefinition signalRef="Signal_S" operaton:async="true"><bpmn:extensionElements><operaton:in businessKey="${bk}" /><operaton:in source="a" target="b" /><operaton:in sourceExpression="${amount + tax}" target="total" /><operaton:in variables="all" local="true" /></bpmn:extensionElements></bpmn:signalEventDefinition>',
    );
  });

  it.each<readonly [title: string, source: string, tag: string, xml: string]>([
    [
      'an escaped opener is injected as text',
      'process P { service S(class: "a.B") { field f = "\\${x}" } }',
      'operaton:field',
      '<operaton:field name="f" stringValue="${x}" />',
    ],
    [
      'a raw template is evaluated',
      'process P { service S(class: "a.B") { field f = "${x}" } }',
      'operaton:field',
      '<operaton:field name="f"><operaton:expression>${x}</operaton:expression></operaton:field>',
    ],
    [
      "a field on an emitted message sits on the message's definition",
      'process P { user A emit message Sent("M", class: "a.B") { field f = "x" } }',
      'bpmn:messageEventDefinition',
      '<bpmn:messageEventDefinition messageRef="Message_M" operaton:class="a.B"><bpmn:extensionElements><operaton:field name="f" stringValue="x" /></bpmn:extensionElements></bpmn:messageEventDefinition>',
    ],
    [
      "a field on a thrown message sits on the message's definition",
      'process P { user A throw message Sent("M", delegate: "${d}") { field f = "x" } }',
      'bpmn:messageEventDefinition',
      '<bpmn:messageEventDefinition messageRef="Message_M" operaton:delegateExpression="${d}"><bpmn:extensionElements><operaton:field name="f" stringValue="x" /></bpmn:extensionElements></bpmn:messageEventDefinition>',
    ],
    [
      "a connector on an emitted message sits on the message's definition with its request and response",
      'process P { user A emit message Sent("M", connector: "http-connector") { request url = "u" response status = "${s}" } }',
      'bpmn:messageEventDefinition',
      '<bpmn:messageEventDefinition messageRef="Message_M"><bpmn:extensionElements><operaton:connector><operaton:connectorId>http-connector</operaton:connectorId><operaton:inputOutput><operaton:inputParameter name="url">u</operaton:inputParameter><operaton:outputParameter name="status">${s}</operaton:outputParameter></operaton:inputOutput></operaton:connector></bpmn:extensionElements></bpmn:messageEventDefinition>',
    ],
    [
      'a connector on a message end writes the id alone',
      'process P { user A throw message Sent("M", connector: "http-connector") }',
      'bpmn:messageEventDefinition',
      '<bpmn:messageEventDefinition messageRef="Message_M"><bpmn:extensionElements><operaton:connector><operaton:connectorId>http-connector</operaton:connectorId></operaton:connector></bpmn:extensionElements></bpmn:messageEventDefinition>',
    ],
  ])('%s', async (_title, source, tag, expected) => {
    const xml = await irToXml([await parseIr(source)]);
    expect(tagBlock(xml, tag)).toBe(expected);
  });
});

describe('irToXml: a leading opener in a plain-text slot is literal text', () => {
  it.each<readonly [slot: string, header: string, decl: string, xml: RegExp]>([
    [
      'the process label',
      'label: "${x}"',
      '',
      /<bpmn:process [^>]*name="\$\{x\}"/,
    ],
    [
      'the process documentation',
      'documentation: "${d}"',
      '',
      /<bpmn:documentation>\$\{d\}<\/bpmn:documentation>/,
    ],
    [
      'the process version tag',
      'versionTag: "${v}"',
      '',
      /<bpmn:process [^>]*operaton:versionTag="\$\{v\}"/,
    ],
    [
      'an error declaration code',
      '',
      'error E(code: "${c}") throw error(E)',
      /<bpmn:error [^>]*errorCode="\$\{c\}"/,
    ],
    [
      'an error declaration message',
      '',
      'error E(message: "${m}") throw error(E)',
      /<bpmn:error [^>]*operaton:errorMessage="\$\{m\}"/,
    ],
  ])(
    '%s carries the text as written',
    async (_slot, header, decl, expected) => {
      const xml = await irToXml([
        await parseIr(
          `process P${header === '' ? '' : `(${header})`} { ${decl} user A }`,
        ),
      ]);
      expect(xml.match(expected)).not.toBeNull();
    },
  );
});

describe('irToXml: scripts loaded from a file', () => {
  // Reverting the resource attribute or the empty-body omission in the
  // task case or in buildScript turns the matching rows red.
  it.each<
    [title: string, source: ScriptSource, tag: string, body: string | undefined]
  >([
    [
      'a script task with a path only writes operaton:resource and no body',
      { format: 'groovy', code: '', resource: 'deployment://calc.groovy' },
      '<bpmn:scriptTask id="Calc" name="Calc" scriptFormat="groovy" operaton:resource="deployment://calc.groovy">',
      undefined,
    ],
    [
      'a script task with a body beside the path writes both',
      { format: 'groovy', code: 'x = 1', resource: 'calc.groovy' },
      '<bpmn:scriptTask id="Calc" name="Calc" scriptFormat="groovy" operaton:resource="calc.groovy">',
      '<bpmn:script>x = 1</bpmn:script>',
    ],
    [
      'a script task with a body only is unchanged',
      { format: 'groovy', code: 'x = 1' },
      '<bpmn:scriptTask id="Calc" name="Calc" scriptFormat="groovy">',
      '<bpmn:script>x = 1</bpmn:script>',
    ],
  ])('%s', async (_title, source, tag, body) => {
    const xml = await irToXml([
      around({ kind: 'scriptTask', id: 'Calc', ...source }),
    ]);
    const block = extractNodeBlock(xml, 'Calc');
    expect(openingTag(xml, 'Calc')).toBe(tag);
    expect(block.match(/<bpmn:script[ >][^]*<\/bpmn:script>/)?.[0]).toBe(body);
  });

  it.each([
    [
      'a parameter with a path only writes the resource attribute and no text',
      { kind: 'script', format: 'groovy', code: '', resource: 'a.groovy' },
      '<operaton:script scriptFormat="groovy" resource="a.groovy" />',
    ],
    [
      'a parameter with a body beside the path writes both',
      { kind: 'script', format: 'groovy', code: 'x', resource: 'a.groovy' },
      '<operaton:script scriptFormat="groovy" resource="a.groovy">x</operaton:script>',
    ],
    [
      'a parameter with a body only is unchanged',
      { kind: 'script', format: 'groovy', code: 'x' },
      '<operaton:script scriptFormat="groovy">x</operaton:script>',
    ],
  ] as const)('%s', async (_title, value, expected) => {
    const xml = await irToXml([
      around({
        ...serviceTask('Svc', classBinding('com.example.C')),
        inputParameters: [ioParam('p', value)],
        executionListeners: [{ event: 'end', binding: value }],
      }),
    ]);
    const block = extensionBlock(xml);
    expect(parameterContent(block, 'p').trim()).toBe(expected);
    expect(
      block.match(
        /<operaton:executionListener event="end">\s*(<operaton:script[\s\S]*?(?:\/>|<\/operaton:script>))/,
      )?.[1],
    ).toBe(expected);
  });
});

describe('irToXml: script conditions', () => {
  const conditionsOf = (xml: string): string[] =>
    xml.match(
      /<bpmn:(conditionExpression|condition)\b[^>]*?(?:\/>|>[\s\S]*?<\/bpmn:\1>)/g,
    ) ?? [];
  const flowNamesOf = (xml: string): string[] =>
    [...xml.matchAll(/<bpmn:sequenceFlow [^>]*?name="([^"]*)"/g)].map(
      (m) => m[1]!,
    );
  const written = async (statements: string) => {
    const xml = await irToXml([await parseIr(`process P { ${statements} }`)]);
    return { conditions: conditionsOf(xml), names: flowNamesOf(xml) };
  };

  // Dropping the language attribute, the resource attribute or the script
  // label in irToXml turns the matching rows red.
  it.each<
    [title: string, statements: string, conditions: string[], names: string[]]
  >([
    [
      'a flow condition writes its language as written and trimmed code, and the code labels the flow',
      'if (```Groovy  amount > 100 ```) { user A }',
      [
        '<bpmn:conditionExpression xsi:type="bpmn:tFormalExpression" language="Groovy">amount &gt; 100</bpmn:conditionExpression>',
      ],
      ['amount &#62; 100'],
    ],
    [
      'a conditional boundary writes its language and code on the condition',
      'user Check on Check: condition(```groovy ready```) { user B }',
      [
        '<bpmn:condition xsi:type="bpmn:tFormalExpression" language="groovy">ready</bpmn:condition>',
      ],
      [],
    ],
    [
      'a juel fence is a juel script, not a UEL condition',
      'if (```juel ${a}```) { user A }',
      [
        '<bpmn:conditionExpression xsi:type="bpmn:tFormalExpression" language="juel">${a}</bpmn:conditionExpression>',
      ],
      ['${a}'],
    ],
    [
      'a documented multi-line script stays flush around its documentation',
      'if (```groovy\n  a &&\n  b\n```, conditionDocumentation: "why") { user A }',
      [
        '<bpmn:conditionExpression xsi:type="bpmn:tFormalExpression" language="groovy"><bpmn:documentation>why</bpmn:documentation>a &amp;&amp;\n  b</bpmn:conditionExpression>',
      ],
      ['a &#38;&#38;&#10;  b'],
    ],
    [
      'a loaded flow condition writes the language and the path Operaton reads, and no body',
      'if (```groovy``` from "deployment://c.groovy") { user A }',
      [
        '<bpmn:conditionExpression xsi:type="bpmn:tFormalExpression" language="groovy" operaton:resource="deployment://c.groovy" />',
      ],
      ['deployment://c.groovy'],
    ],
    [
      'a loaded conditional boundary writes the same attributes on the condition',
      'user Check on Check: condition(```groovy``` from "deployment://c.groovy") { user B }',
      [
        '<bpmn:condition xsi:type="bpmn:tFormalExpression" language="groovy" operaton:resource="deployment://c.groovy" />',
      ],
      [],
    ],
    [
      'a body carried beside the path is written with it',
      'if (```groovy\nx\n``` from "c.groovy") { user A }',
      [
        '<bpmn:conditionExpression xsi:type="bpmn:tFormalExpression" language="groovy" operaton:resource="c.groovy">x</bpmn:conditionExpression>',
      ],
      ['x'],
    ],
  ])('%s', async (_title, statements, conditions, names) => {
    expect(await written(statements)).toEqual({ conditions, names });
  });

  it('the inline and the block fence of one script write byte-identical XML', async () => {
    const inline = await irToXml([
      await parseIr('process P { if (```groovy a < 1```) { user A } }'),
    ]);
    const block = await irToXml([
      await parseIr('process P { if (```groovy\n  a < 1\n```) { user A } }'),
    ]);
    expect(block).toBe(inline);
  });

  it('code with markup characters and a line break reads back as the same text', async () => {
    const code = 'if (a < b && c) {\n  true\n}';
    const xml = await irToXml([
      await parseIr(
        `process P { if (\`\`\`groovy\n${code}\n\`\`\`) { user A } }`,
      ),
    ]);
    const { rootElement } = await createModdle().fromXML(xml);
    const flow = rootElement.rootElements[0].flowElements.find(
      (fe: { $type: string; conditionExpression?: unknown }) =>
        fe.$type === 'bpmn:SequenceFlow' && fe.conditionExpression,
    );
    expect([flow.name, flow.conditionExpression.body]).toEqual([code, code]);
  });
});

function classBindingExpression(expression: string) {
  return { kind: 'expression', expression };
}
