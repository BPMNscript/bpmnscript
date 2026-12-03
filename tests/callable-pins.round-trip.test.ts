// A call or a decision reference pins its callee by version, version tag and
// tenant, and a call may name a case instead of a process. Each pin survives
// the import, the print and the compile, and an attribute the engine does not
// read on the kind of call at hand is reported rather than carried.

import { expect, it } from 'vitest';

import {
  MINTED,
  modelerDoc,
  rebuild,
  summaryOf,
  validationOf,
} from './helpers/modeler-rebuild.js';
import { attributesOf } from './helpers/xml-query.js';

const around = (element: string): string =>
  [
    '    <bpmn:startEvent id="S" />',
    `    ${element}`,
    '    <bpmn:endEvent id="E" />',
    '    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Step" />',
    '    <bpmn:sequenceFlow id="F2" sourceRef="Step" targetRef="E" />',
  ].join('\n');

const call = (attributes: string): string =>
  `<bpmn:callActivity id="Step" ${attributes} />`;
const decision = (attributes: string): string =>
  `<bpmn:businessRuleTask id="Step" ${attributes} />`;

const cross = (attribute: string, kind: 'case' | 'process'): string =>
  `setting '${attribute}' on 'Step' was not imported\nnote: Operaton does not read it on a ${kind} call`;

// Red when the importer drops or refuses a pin, the printer leaves a setting
// out of the call or decide line, or the compiler stops writing the attribute.
it.each<
  [
    title: string,
    element: string,
    printed: string,
    attributes: Record<string, string>,
    importWarnings?: string[],
  ]
>([
  [
    'a case call pinned to a version in a tenant',
    call(
      'operaton:caseRef="claim-review" operaton:caseBinding="version" operaton:caseVersion="2" operaton:caseTenantId="acme"',
    ),
    '  call Step(case: "claim-review", version: 2, tenant: "acme")',
    {
      id: 'Step',
      'operaton:caseRef': 'claim-review',
      'operaton:caseBinding': 'version',
      'operaton:caseVersion': '2',
      'operaton:caseTenantId': 'acme',
    },
  ],
  [
    'a case call with no pin',
    call('operaton:caseRef="claim-review"'),
    '  call Step(case: "claim-review")',
    { id: 'Step', 'operaton:caseRef': 'claim-review' },
  ],
  [
    'a case call bound to the deployment, with no tenant',
    call('operaton:caseRef="claim-review" operaton:caseBinding="deployment"'),
    '  call Step(case: "claim-review", binding: deployment)',
    {
      id: 'Step',
      'operaton:caseRef': 'claim-review',
      'operaton:caseBinding': 'deployment',
    },
  ],
  [
    'a process call pinned to a version tag in a tenant',
    call(
      'calledElement="billing" operaton:calledElementBinding="versionTag" operaton:calledElementVersionTag="2024.1" operaton:calledElementTenantId="acme"',
    ),
    '  call Step(process: "billing", versionTag: "2024.1", tenant: "acme")',
    {
      id: 'Step',
      calledElement: 'billing',
      'operaton:calledElementBinding': 'versionTag',
      'operaton:calledElementVersionTag': '2024.1',
      'operaton:calledElementTenantId': 'acme',
    },
  ],
  [
    'a process call with a tenant that holds an expression',
    call(
      'calledElement="billing" operaton:calledElementTenantId="${tenantId}"',
    ),
    '  call Step(process: "billing", tenant: "${tenantId}")',
    {
      id: 'Step',
      calledElement: 'billing',
      'operaton:calledElementTenantId': '${tenantId}',
    },
  ],
  [
    'a decision pinned to a version tag in a tenant',
    decision(
      'operaton:decisionRef="risk-score" operaton:decisionRefBinding="versionTag" operaton:decisionRefVersionTag="v3" operaton:decisionRefTenantId="acme" operaton:resultVariable="score"',
    ),
    '  decide Step(decision: "risk-score", versionTag: "v3", tenant: "acme", resultVariable: "score")',
    {
      id: 'Step',
      'operaton:decisionRef': 'risk-score',
      'operaton:decisionRefBinding': 'versionTag',
      'operaton:decisionRefVersionTag': 'v3',
      'operaton:decisionRefTenantId': 'acme',
      'operaton:resultVariable': 'score',
    },
  ],
  [
    'a decision bound to its latest version',
    decision(
      'operaton:decisionRef="risk-score" operaton:decisionRefBinding="latest" operaton:resultVariable="score"',
    ),
    '  decide Step(decision: "risk-score", binding: latest, resultVariable: "score")',
    {
      id: 'Step',
      'operaton:decisionRef': 'risk-score',
      'operaton:decisionRefBinding': 'latest',
      'operaton:resultVariable': 'score',
    },
  ],
  [
    'a case call that carries a tenant meant for a process call',
    call(
      'operaton:caseRef="claim-review" operaton:calledElementTenantId="acme"',
    ),
    '  call Step(case: "claim-review")',
    { id: 'Step', 'operaton:caseRef': 'claim-review' },
    [cross('calledElementTenantId', 'case')],
  ],
  [
    'a process call that carries a binding meant for a case call',
    call('calledElement="billing" operaton:caseBinding="deployment"'),
    '  call Step(process: "billing")',
    { id: 'Step', calledElement: 'billing' },
    [cross('caseBinding', 'process')],
  ],
])(
  '%s round trips as the same model',
  async (_title, element, printed, attributes, importWarnings = []) => {
    const run = await rebuild(modelerDoc(around(element)));

    expect({
      importWarnings: run.importWarnings.map((w) => w.message),
      printed: run.source
        .split('\n')
        .filter((l) => /^ {2}(call|decide) /.test(l)),
      printWarnings: run.printWarnings,
      validation: await validationOf(run.source),
      rebuilt: attributesOf(run.rebuiltXml, 'Step'),
      comparison: summaryOf(run),
    }).toEqual({
      importWarnings,
      printed: [printed],
      printWarnings: [],
      validation: [],
      rebuilt: { name: 'Step', ...attributes },
      comparison: ['same', MINTED, []],
    });
  },
);
