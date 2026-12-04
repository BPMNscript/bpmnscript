<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/BPMNscript/.github/main/assets/logo-lockup-on-dark.svg">
    <img alt="BPMNscript" src="https://raw.githubusercontent.com/BPMNscript/.github/main/assets/logo-lockup-on-light.svg" height="64">
  </picture>
</h1>

A programming language for executable BPMN 2.0 processes.

BPMN processes are usually drawn in a modeler and stored as XML that is hard to read and to review.
BPMNscript lets you write them as code instead, with tasks, `if`, `while` and `parallel` in the order they run.
The compiler turns that into standard BPMN 2.0 XML with a generated diagram, ready to deploy on [Operaton](https://operaton.org/) or to open in any BPMN modeler.
Because the process is plain text, it lives in git next to its Java delegates and shows up in code review as an ordinary diff.
`bpmns parse` converts an existing `.bpmn` file into BPMNscript.

## Example: invoice approval

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/invoice-approval-dark.svg">
  <img alt="BPMN diagram compiled from the example: a start event, the user task Review Invoice, an exclusive split where amount > 1000 leads to the user task Senior Approval and the default flow to the service task Auto Approve, a join, and an end event" src="docs/images/invoice-approval-light.svg">
</picture>

<details>
<summary>BPMN 2.0 XML (102 lines)</summary>

```xml
<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" xmlns:operaton="http://operaton.org/schema/1.0/bpmn" id="Definitions_invoice-approval" targetNamespace="http://bpmnscript.io/processes" exporter="BPMNscript" exporterVersion="0.3.0">
  <bpmn:process id="invoice-approval" name="Invoice Approval" isExecutable="true" operaton:historyTimeToLive="P30D">
    <bpmn:startEvent id="ReviewStart">
      <bpmn:extensionElements>
        <operaton:formData>
          <operaton:formField id="amount" label="Invoice amount" type="long" />
        </operaton:formData>
      </bpmn:extensionElements>
      <bpmn:outgoing>Flow_ReviewStart_ReviewInvoice</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:userTask id="ReviewInvoice" name="Review Invoice" operaton:assignee="demo">
      <bpmn:incoming>Flow_ReviewStart_ReviewInvoice</bpmn:incoming>
      <bpmn:outgoing>Flow_ReviewInvoice_Gateway_invoice-approval_2_split</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:exclusiveGateway id="Gateway_invoice-approval_2_split" default="Flow_Gateway_invoice-approval_2_split_default">
      <bpmn:incoming>Flow_ReviewInvoice_Gateway_invoice-approval_2_split</bpmn:incoming>
      <bpmn:outgoing>Flow_Gateway_invoice-approval_2_split_SeniorApproval</bpmn:outgoing>
      <bpmn:outgoing>Flow_Gateway_invoice-approval_2_split_default</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:exclusiveGateway id="Gateway_invoice-approval_2_join">
      <bpmn:incoming>Flow_SeniorApproval_Gateway_invoice-approval_2_join</bpmn:incoming>
      <bpmn:incoming>Flow_AutoApprove_Gateway_invoice-approval_2_join</bpmn:incoming>
      <bpmn:outgoing>Flow_Gateway_invoice-approval_2_join_Done</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:userTask id="SeniorApproval" name="Senior Approval" operaton:assignee="manager">
      <bpmn:incoming>Flow_Gateway_invoice-approval_2_split_SeniorApproval</bpmn:incoming>
      <bpmn:outgoing>Flow_SeniorApproval_Gateway_invoice-approval_2_join</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:serviceTask id="AutoApprove" name="Auto Approve" operaton:class="com.example.invoice.AutoApproveDelegate">
      <bpmn:incoming>Flow_Gateway_invoice-approval_2_split_default</bpmn:incoming>
      <bpmn:outgoing>Flow_AutoApprove_Gateway_invoice-approval_2_join</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:endEvent id="Done">
      <bpmn:incoming>Flow_Gateway_invoice-approval_2_join_Done</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_ReviewStart_ReviewInvoice" sourceRef="ReviewStart" targetRef="ReviewInvoice" />
    <bpmn:sequenceFlow id="Flow_Gateway_invoice-approval_2_split_SeniorApproval" name="amount &#62; 1000" sourceRef="Gateway_invoice-approval_2_split" targetRef="SeniorApproval">
      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">${amount &gt; 1000}</bpmn:conditionExpression>
    </bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="Flow_SeniorApproval_Gateway_invoice-approval_2_join" sourceRef="SeniorApproval" targetRef="Gateway_invoice-approval_2_join" />
    <bpmn:sequenceFlow id="Flow_Gateway_invoice-approval_2_split_default" sourceRef="Gateway_invoice-approval_2_split" targetRef="AutoApprove" />
    <bpmn:sequenceFlow id="Flow_AutoApprove_Gateway_invoice-approval_2_join" sourceRef="AutoApprove" targetRef="Gateway_invoice-approval_2_join" />
    <bpmn:sequenceFlow id="Flow_ReviewInvoice_Gateway_invoice-approval_2_split" sourceRef="ReviewInvoice" targetRef="Gateway_invoice-approval_2_split" />
    <bpmn:sequenceFlow id="Flow_Gateway_invoice-approval_2_join_Done" sourceRef="Gateway_invoice-approval_2_join" targetRef="Done" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_invoice-approval">
    <bpmndi:BPMNPlane id="BPMNPlane_invoice-approval" bpmnElement="invoice-approval">
      <bpmndi:BPMNShape id="ReviewStart_di" bpmnElement="ReviewStart">
        <dc:Bounds x="57" y="52" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="ReviewInvoice_di" bpmnElement="ReviewInvoice">
        <dc:Bounds x="175" y="30" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_invoice-approval_2_split_di" bpmnElement="Gateway_invoice-approval_2_split" isMarkerVisible="true">
        <dc:Bounds x="350" y="45" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="SeniorApproval_di" bpmnElement="SeniorApproval">
        <dc:Bounds x="475" y="30" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_invoice-approval_2_join_di" bpmnElement="Gateway_invoice-approval_2_join" isMarkerVisible="true">
        <dc:Bounds x="650" y="45" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Done_di" bpmnElement="Done">
        <dc:Bounds x="807" y="52" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="AutoApprove_di" bpmnElement="AutoApprove">
        <dc:Bounds x="475" y="170" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_ReviewStart_ReviewInvoice_di" bpmnElement="Flow_ReviewStart_ReviewInvoice">
        <di:waypoint x="93" y="70" />
        <di:waypoint x="175" y="70" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_ReviewInvoice_Gateway_invoice-approval_2_split_di" bpmnElement="Flow_ReviewInvoice_Gateway_invoice-approval_2_split">
        <di:waypoint x="275" y="70" />
        <di:waypoint x="350" y="70" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Gateway_invoice-approval_2_split_SeniorApproval_di" bpmnElement="Flow_Gateway_invoice-approval_2_split_SeniorApproval">
        <di:waypoint x="400" y="70" />
        <di:waypoint x="475" y="70" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Gateway_invoice-approval_2_split_default_di" bpmnElement="Flow_Gateway_invoice-approval_2_split_default">
        <di:waypoint x="375" y="95" />
        <di:waypoint x="375" y="210" />
        <di:waypoint x="475" y="210" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_SeniorApproval_Gateway_invoice-approval_2_join_di" bpmnElement="Flow_SeniorApproval_Gateway_invoice-approval_2_join">
        <di:waypoint x="575" y="70" />
        <di:waypoint x="650" y="70" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Gateway_invoice-approval_2_join_Done_di" bpmnElement="Flow_Gateway_invoice-approval_2_join_Done">
        <di:waypoint x="700" y="70" />
        <di:waypoint x="807" y="70" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_AutoApprove_Gateway_invoice-approval_2_join_di" bpmnElement="Flow_AutoApprove_Gateway_invoice-approval_2_join">
        <di:waypoint x="575" y="210" />
        <di:waypoint x="675" y="210" />
        <di:waypoint x="675" y="95" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
```

</details>

```bpmnscript
process invoice-approval {
  start ReviewStart {
    form {
      amount: number "Invoice amount"
    }
  }
  user ReviewInvoice(assignee: "demo")
  if (amount > 1000) {
    user SeniorApproval(assignee: "manager")
  } else {
    service AutoApprove(class: "com.example.invoice.AutoApproveDelegate")
  }
  end Done
}
```

Without the diagram, the XML is a median 6.68 times as long as its source across the 35 example programs ([notation report](https://github.com/BPMNscript/validation/blob/main/results/notation/report.md)).

## Compatibility with existing diagrams

BPMNscript v0.3.0 imported 5,946 executable models from GitHub and 2,475 from the Operaton and Camunda 7 repositories and its own examples, compiled each one back and compared the result with the original.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/BPMNscript/validation/main/docs/images/compatibility-dark.svg">
  <img alt="Compatibility at BPMNscript v0.3.0. Real-world GitHub models, 5,946: 1,819 work as is, 3,811 work after small automatic changes, 263 need manual changes, 53 are not supported. Engine repositories and examples, 2,475: 371 work as is, 2,049 work after small automatic changes, 49 need manual changes, 6 are not supported" src="https://raw.githubusercontent.com/BPMNscript/validation/main/docs/images/compatibility-light.svg">
</picture>

| Result                              | What happens                                                                                                            |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Works as is                         | The rebuilt model equals the original.                                                                                  |
| Works after small automatic changes | The import derives missing names, drops pass-through gateways or adds the gateways and end events the original implied. |
| Needs manual changes                | The import changes something Operaton reads and warns about most of it.                                                 |
| Not supported                       | The import refuses a construct BPMNscript can't express, or the rebuild fails.                                          |

The [validation](https://github.com/BPMNscript/validation) repository holds the compatibility tests and the reports for the [GitHub models](https://github.com/BPMNscript/validation/blob/main/results/corpus/report.md) and the [engine repositories and examples](https://github.com/BPMNscript/validation/blob/main/results/purposive/report.md).

## Install

For the VS Code extension (VS Code 1.134 or newer), download `vscode-bpmnscript-0.3.0.vsix` from the [v0.3.0 release](https://github.com/BPMNscript/bpmnscript/releases/tag/v0.3.0) and install it:

```sh
code --install-extension vscode-bpmnscript-0.3.0.vsix
```

The CLI builds from source with Git and Node.js 24.15 or newer, except 25:

```sh
git clone --branch v0.3.0 https://github.com/BPMNscript/bpmnscript.git
cd bpmnscript
npm ci
npm run build
npx bpmns build examples/spring-boot/processes/invoice-approval.bpmnscript
```

The last command writes `invoice-approval.bpmn` next to the source, and `npx bpmns parse` turns a `.bpmn` file back into BPMNscript.
To work on BPMNscript itself, follow [Getting started](CONTRIBUTING.md#getting-started).

## Learn more

- [Language reference](packages/language/README.md): every statement, the BPMN element it compiles to, and its settings.
- [Examples](examples/README.md): one construct or combination each.
- [Spring Boot example](examples/spring-boot/README.md): a Spring Boot app on Operaton 2.1.0 with Java delegates, stepped through in Cockpit and Tasklist.
- [CLI](packages/cli/README.md): `bpmns build` and `bpmns parse`, exit codes and overwriting.
- [VS Code extension](packages/extension/README.md): completion, hover, rename, inline errors and a Convert panel.
- [Import contract](packages/transform/README.md#the-import-contract) and [BPMN coverage](docs/bpmn-coverage.md): the import refuses what the language can't express and warns about everything it drops or changes.
- [Transform package](packages/transform/README.md): the architecture, with the shared IR and its four transforms.
- [Design decisions](docs/decisions/) and the [glossary](docs/glossary.md).

Built on [Langium](https://langium.org/), [bpmn-moddle](https://github.com/bpmn-io/bpmn-moddle) and [bpmn-auto-layout](https://github.com/bpmn-io/bpmn-auto-layout) around a shared IR.
Pools, lanes and data objects have no textual form ([BPMN coverage](docs/bpmn-coverage.md)).

## Contributing

To contribute, start with the [organization contributing guide](https://github.com/BPMNscript/.github/blob/main/CONTRIBUTING.md).
[CONTRIBUTING.md](CONTRIBUTING.md) covers setup, tests and code style for this repository.
Report bugs and request features in [issues](https://github.com/BPMNscript/bpmnscript/issues), and ask questions in [Discussions](https://github.com/BPMNscript/bpmnscript/discussions).
Pull requests are welcome.

## Origin

BPMNscript started as the bachelor thesis "A Domain-Specific Language for Business Process Model and Notation" at the University of Hamburg, supervised by Dr. Oliver Kopp.

## License

[Apache-2.0](LICENSE)
