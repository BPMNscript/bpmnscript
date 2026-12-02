/**
 * Lays out the associations from compensation boundaries to their handlers.
 * `bpmn-auto-layout` draws no association and puts a node without flows into
 * the start column. Serialized for the layout only, each association becomes a
 * sequence flow of the same id, so the library places the handler below and
 * right of its host like any boundary target, and its edge for that flow
 * becomes the association's edge when the layout is bound back by id.
 */

import type { BpmnModdleInstance, ModdleElement } from 'bpmn-moddle';

import { adoptLayout } from './pool-layout.js';

export function holdsAssociations(container: ModdleElement): boolean {
  return containersOf(container).some(
    (each) => (each.artifacts ?? []).length > 0,
  );
}

/**
 * The XML of `definitions` with every association under `processElement`
 * written as a sequence flow. The moddle tree is restored before this returns.
 */
export async function layoutInputXml(
  moddle: BpmnModdleInstance,
  definitions: ModdleElement,
  processElement: ModdleElement,
): Promise<string> {
  const restore: (() => void)[] = [];
  const replace = (owner: ModdleElement, key: string, value: unknown): void => {
    const original = owner[key];
    owner[key] = value;
    restore.push(() => {
      owner[key] = original;
    });
  };
  for (const container of containersOf(processElement)) {
    const associations: ModdleElement[] = container.artifacts ?? [];
    if (associations.length === 0) continue;
    const flows = associations.map((association) => {
      const flow = moddle.create('bpmn:SequenceFlow', {
        id: association.id,
        sourceRef: association.sourceRef,
        targetRef: association.targetRef,
      });
      replace(association.sourceRef, 'outgoing', [
        ...association.sourceRef.outgoing,
        flow,
      ]);
      replace(association.targetRef, 'incoming', [
        ...association.targetRef.incoming,
        flow,
      ]);
      return flow;
    });
    replace(container, 'artifacts', undefined);
    replace(container, 'flowElements', [...container.flowElements, ...flows]);
  }
  try {
    return (await moddle.toXML(definitions, { format: true })).xml;
  } finally {
    for (const undo of restore.reverse()) undo();
  }
}

/** The single-process diagram, under the ids `bpmn-auto-layout` gives it. */
export async function processDiagram(
  moddle: BpmnModdleInstance,
  processElement: ModdleElement,
  laidOut: string,
): Promise<ModdleElement> {
  return moddle.create('bpmndi:BPMNDiagram', {
    id: `BPMNDiagram_${processElement.id}`,
    plane: moddle.create('bpmndi:BPMNPlane', {
      id: `BPMNPlane_${processElement.id}`,
      bpmnElement: processElement,
      planeElement: await adoptLayout(moddle, processElement, laidOut),
    }),
  });
}

function containersOf(container: ModdleElement): ModdleElement[] {
  return [
    container,
    ...(container.flowElements ?? []).flatMap((element: ModdleElement) =>
      element.flowElements === undefined ? [] : containersOf(element),
    ),
  ];
}
