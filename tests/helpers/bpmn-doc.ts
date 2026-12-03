/** One `<bpmn:definitions>` document: `roots` sit before the process, `body` inside it. */
export function bpmnDoc(body: string, roots = '', key = 'p'): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" ' +
    'xmlns:operaton="http://operaton.org/schema/1.0/bpmn" targetNamespace="http://test">\n' +
    roots +
    `  <bpmn:process id="${key}" isExecutable="true" operaton:historyTimeToLive="P30D">\n${body}\n  </bpmn:process>\n` +
    '</bpmn:definitions>'
  );
}

/** A sequence flow; a condition needs the `xsi` prefix of `modelerDoc`. */
export const flow = (from: string, to: string, condition?: string): string =>
  condition === undefined
    ? `    <bpmn:sequenceFlow id="Flow_${from}_${to}" sourceRef="${from}" targetRef="${to}" />`
    : `    <bpmn:sequenceFlow id="Flow_${from}_${to}" sourceRef="${from}" targetRef="${to}">
      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">${condition}</bpmn:conditionExpression>
    </bpmn:sequenceFlow>`;

// The flows carry modeler-style ids, which the rebuild replaces with its own.
const modelerFlow = (id: string, source: string, target: string): string =>
  `    <bpmn:sequenceFlow id="${id}" sourceRef="${source}" targetRef="${target}" />`;

const idOf = (element: string): string => {
  const id = /\sid="([^"]+)"/.exec(element)?.[1];
  if (id === undefined) throw new Error(`no id on ${element}`);
  return id;
};

/** `S -> element -> E`, for an intermediate throw. */
export const midThrow = (element: string, roots = ''): string =>
  bpmnDoc(
    '    <bpmn:startEvent id="S" />\n' +
      `    ${element}\n` +
      '    <bpmn:endEvent id="E" />\n' +
      `${modelerFlow('F1', 'S', idOf(element))}\n${modelerFlow('F2', idOf(element), 'E')}`,
    roots,
  );

/** `S -> element`, for an end event. */
export const endThrow = (element: string, roots = ''): string =>
  bpmnDoc(
    '    <bpmn:startEvent id="S" />\n' +
      `    ${element}\n` +
      modelerFlow('F1', 'S', idOf(element)),
    roots,
  );
