/**
 * Draws the processes of a multi-process file as pools of one collaboration.
 * `bpmn-auto-layout` places everything inside a pool (ADR 0009); this module
 * only moves each process's layout into its pool and draws the pool around it.
 */

import type { BpmnModdleInstance, ModdleElement } from 'bpmn-moddle';

/** bpmn-js writes a horizontal pool's name into a band this wide at its left edge. */
const LABEL_BAND = 30;
/** Leaves room for the external labels of events and gateways at the edges. */
const PADDING = 40;
const GAP = 40;

interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * `laidOut` holds one `bpmn-auto-layout` result per participant, in order,
 * each a document whose only diagram lays out that participant's process.
 * Its DI elements are moved onto the elements of `collaboration`'s document.
 */
export async function composePools(
  moddle: BpmnModdleInstance,
  collaboration: ModdleElement,
  laidOut: readonly string[],
): Promise<ModdleElement> {
  const participants: ModdleElement[] = collaboration.participants;
  const planes = await Promise.all(
    participants.map(async (participant, i) => {
      const elements = await adoptLayout(
        moddle,
        participant.processRef,
        laidOut[i]!,
      );
      return { participant, elements, box: extent(elements) };
    }),
  );

  const width =
    Math.max(...planes.map(({ box }) => box.maxX - box.minX)) +
    LABEL_BAND +
    2 * PADDING;
  const planeElement: ModdleElement[] = [];
  let top = 0;
  for (const { participant, elements, box } of planes) {
    const height = box.maxY - box.minY + 2 * PADDING;
    planeElement.push(
      moddle.create('bpmndi:BPMNShape', {
        id: `${participant.id}_di`,
        bpmnElement: participant,
        isHorizontal: true,
        bounds: moddle.create('dc:Bounds', { x: 0, y: top, width, height }),
      }),
    );
    translate(
      elements,
      LABEL_BAND + PADDING - box.minX,
      top + PADDING - box.minY,
    );
    planeElement.push(...elements);
    top += height + GAP;
  }

  return diagramOf(moddle, collaboration, planeElement);
}

/** The single-process diagram, under the ids `bpmn-auto-layout` gives it. */
export async function processDiagram(
  moddle: BpmnModdleInstance,
  processElement: ModdleElement,
  laidOut: string,
): Promise<ModdleElement> {
  return diagramOf(
    moddle,
    processElement,
    await adoptLayout(moddle, processElement, laidOut),
  );
}

function diagramOf(
  moddle: BpmnModdleInstance,
  bpmnElement: ModdleElement,
  planeElement: ModdleElement[],
): ModdleElement {
  return moddle.create('bpmndi:BPMNDiagram', {
    id: `BPMNDiagram_${bpmnElement.id}`,
    plane: moddle.create('bpmndi:BPMNPlane', {
      id: `BPMNPlane_${bpmnElement.id}`,
      bpmnElement,
      planeElement,
    }),
  });
}

/**
 * The DI elements of `laidOut`, a document whose first diagram lays out a copy
 * of `processElement`, rebound by id onto `processElement`'s own elements.
 */
async function adoptLayout(
  moddle: BpmnModdleInstance,
  processElement: ModdleElement,
  laidOut: string,
): Promise<ModdleElement[]> {
  const { rootElement } = await moddle.fromXML(laidOut);
  const elements: ModdleElement[] =
    rootElement.diagrams?.[0]?.plane?.planeElement ?? [];
  const byId = drawnElementsById(processElement);
  for (const di of elements) {
    const target = byId.get(di.bpmnElement?.id);
    if (target === undefined) {
      throw new Error(
        `The layout of process "${processElement.id}" draws "${di.bpmnElement?.id}", which the process does not hold.`,
      );
    }
    di.bpmnElement = target;
  }
  return elements;
}

function drawnElementsById(
  container: ModdleElement,
): Map<string, ModdleElement> {
  const byId = new Map<string, ModdleElement>();
  const visit = (parent: ModdleElement): void => {
    for (const artifact of parent.artifacts ?? []) {
      byId.set(artifact.id, artifact);
    }
    for (const element of parent.flowElements ?? []) {
      byId.set(element.id, element);
      visit(element);
    }
  };
  visit(container);
  return byId;
}

/** A process without elements gets an empty box at the origin. */
function extent(elements: readonly ModdleElement[]): Box {
  const points = elements.flatMap((di): { x: number; y: number }[] =>
    di.bounds !== undefined
      ? [
          di.bounds,
          {
            x: di.bounds.x + di.bounds.width,
            y: di.bounds.y + di.bounds.height,
          },
        ]
      : (di.waypoint ?? []),
  );
  if (points.length === 0) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  return {
    minX: Math.min(...points.map((p) => p.x)),
    minY: Math.min(...points.map((p) => p.y)),
    maxX: Math.max(...points.map((p) => p.x)),
    maxY: Math.max(...points.map((p) => p.y)),
  };
}

function translate(
  elements: readonly ModdleElement[],
  dx: number,
  dy: number,
): void {
  for (const di of elements) {
    for (const point of [di.bounds, di.label?.bounds, ...(di.waypoint ?? [])]) {
      if (point === undefined) continue;
      point.x += dx;
      point.y += dy;
    }
  }
}
