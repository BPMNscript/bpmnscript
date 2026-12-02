// An XML parser turns every CRLF and lone CR into LF before reading the
// document, and so does Operaton. A document saved with CRLF line ends
// therefore holds LF in its script, text parameter and documentation, and the
// rebuilt document must hold the same text.

import { describe, expect, it } from 'vitest';

import { xmlToIr } from '@bpmn-script/transform';

import { bpmnDoc } from './helpers/bpmn-doc.js';
import { rebuild, summaryOf, validationOf } from './helpers/modeler-rebuild.js';

const body = [
  '    <bpmn:startEvent id="S" />',
  '    <bpmn:scriptTask id="Calc" scriptFormat="javascript">',
  '      <bpmn:documentation>First line',
  'second line</bpmn:documentation>',
  '      <bpmn:extensionElements>',
  '        <operaton:inputOutput>',
  '          <operaton:inputParameter name="greeting">Dear customer,',
  'thank you.</operaton:inputParameter>',
  '        </operaton:inputOutput>',
  '      </bpmn:extensionElements>',
  '      <bpmn:script>var total = 1;',
  'execution.setVariable("total", total);</bpmn:script>',
  '    </bpmn:scriptTask>',
  '    <bpmn:endEvent id="E" />',
  '    <bpmn:sequenceFlow id="F0" sourceRef="S" targetRef="Calc" />',
  '    <bpmn:sequenceFlow id="F1" sourceRef="Calc" targetRef="E" />',
];

const withLineEnds = (ending: string) => bpmnDoc(body.join(ending));

describe('a document written with CRLF line ends', () => {
  it('round-trips as the engine reads it, and the rebuild carries LF', async () => {
    const crlf = withLineEnds('\r\n');
    const run = await rebuild(crlf);
    const { processes } = await xmlToIr(crlf);

    expect(JSON.stringify(processes)).not.toContain('\\r');
    expect(run.importWarnings).toEqual([]);
    expect(run.source).toBe(
      [
        'process p {',
        '  start S',
        '  script Calc(documentation: "First line\\nsecond line") {',
        '    input greeting = "Dear customer,\\nthank you."',
        '  } ```javascript',
        'var total = 1;',
        'execution.setVariable("total", total);```',
        '  end E',
        '}',
        '',
      ].join('\n'),
    );
    expect(await validationOf(run.source)).toEqual([]);
    expect(run.rebuiltXml).not.toContain('\r');
    expect(summaryOf(run)).toEqual([
      'same',
      [['synthesized-ids'], ['derived-name']],
      [],
    ]);
  });
});
