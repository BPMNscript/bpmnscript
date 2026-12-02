import { describe, expect, it } from 'vitest';

import { createModdle, irToXml } from '../src/ir-to-xml.js';
import { ir as parseIr } from './helpers/parse.js';

interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Point {
  x: number;
  y: number;
}

/** The parsed nodes this file reads, typed loosely. */
interface Node {
  $type: string;
  id: string;
  flowElements?: Node[];
  participants?: Node[];
  processRef?: Node;
  rootElements?: Node[];
  diagrams?: {
    plane: { bpmnElement: Node; planeElement: DiElement[] };
  }[];
}

interface DiElement {
  $type: string;
  bpmnElement: Node;
  bounds?: Bounds;
  waypoint?: Point[];
  isHorizontal?: boolean;
}

const SOURCES = [
  `process order {
    start Placed
    user Review
    subprocess Pay {
      service Charge(class: "com.example.Charge")
    }
    end Done
    on Review: timer("PT1H", alongside) {
      service Remind(class: "com.example.Remind")
    }
  }`,
  `process billing {
    start Begin
    service Invoice(class: "com.example.Invoice")
    end Billed
  }`,
  `process archive {
    start Received
    end Archived
  }`,
];

// bpmn-js writes a horizontal pool's name into a band this wide at its left edge.
const LABEL_BAND = 30;

const inside = (box: Bounds, outer: Bounds): boolean =>
  box.x > outer.x &&
  box.y > outer.y &&
  box.x + box.width < outer.x + outer.width &&
  box.y + box.height < outer.y + outer.height;

const pointInside = (p: Point, outer: Bounds): boolean =>
  p.x > outer.x &&
  p.y > outer.y &&
  p.x < outer.x + outer.width &&
  p.y < outer.y + outer.height;

describe('irToXml: pools for several processes', () => {
  it('draws each process inside its own pool, the pools stacked in document order', async () => {
    const document = await Promise.all(SOURCES.map((s) => parseIr(s)));
    const xml = await irToXml([document[0]!, ...document.slice(1)]);

    const { rootElement, warnings } = await createModdle().fromXML(xml);
    expect(warnings).toEqual([]);
    const defs = rootElement as unknown as Node;
    expect(defs.diagrams).toHaveLength(1);
    const { plane } = defs.diagrams![0]!;
    const collaboration = defs.rootElements!.find(
      (r) => r.$type === 'bpmn:Collaboration',
    )!;
    expect(plane.bpmnElement).toBe(collaboration);

    const participants = collaboration.participants!;
    expect(participants.map((p) => p.processRef!.id)).toEqual([
      'order',
      'billing',
      'archive',
    ]);

    const shapes = new Map<string, DiElement>();
    const edges = new Map<string, DiElement>();
    for (const di of plane.planeElement) {
      (di.$type === 'bpmndi:BPMNEdge' ? edges : shapes).set(
        di.bpmnElement.id,
        di,
      );
    }
    const boundsOf = (id: string): Bounds => shapes.get(id)!.bounds!;

    // Every node and flow has exactly one DI element, and nothing else does.
    const nodeIds: string[] = participants.map((p) => p.id);
    const flowIds: string[] = [];
    const outside: string[] = [];
    const visit = (container: Node, frame: Bounds, pool: Bounds): void => {
      for (const el of container.flowElements ?? []) {
        if (el.$type === 'bpmn:SequenceFlow') {
          flowIds.push(el.id);
          const points = edges.get(el.id)?.waypoint ?? [];
          if (!points.every((p) => pointInside(p, pool))) outside.push(el.id);
          continue;
        }
        nodeIds.push(el.id);
        const box = boundsOf(el.id);
        if (!inside(box, frame) || box.x < pool.x + LABEL_BAND) {
          outside.push(el.id);
        }
        if (el.flowElements !== undefined) visit(el, box, pool);
      }
    };
    for (const participant of participants) {
      const pool = boundsOf(participant.id);
      expect(shapes.get(participant.id)!.isHorizontal).toBe(true);
      visit(participant.processRef!, pool, pool);
    }
    expect(outside).toEqual([]);
    expect([...shapes.keys()].sort()).toEqual(nodeIds.sort());
    expect([...edges.keys()].sort()).toEqual(flowIds.sort());

    const pools = participants.map((p) => boundsOf(p.id));
    expect(new Set(pools.map((b) => `${b.x}/${b.width}`)).size).toBe(1);
    const stacked = pools
      .slice(1)
      .every((b, i) => pools[i]!.y + pools[i]!.height < b.y);
    expect(stacked).toBe(true);
  });
});
