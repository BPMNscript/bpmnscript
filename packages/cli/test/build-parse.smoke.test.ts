import { describe, test, expect, beforeAll } from 'vitest';
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

import { EmptyFileSystem } from 'langium';
import { parseHelper } from 'langium/test';
import { createBpmnScriptServices } from '@bpmn-script/language';
import type { Model } from '@bpmn-script/language';
import { xmlToIr } from '@bpmn-script/transform';

import {
  runActionAt,
  runBuild,
  runParse,
  type Input,
} from './helpers/actions.js';
import type { CommandOptions } from '../src/util.js';

const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));

// Read here rather than imported: util.ts's export is what this pins.
const PACKAGE_VERSION = (
  JSON.parse(
    fs.readFileSync(
      path.resolve(REPO_ROOT, 'packages/cli/package.json'),
      'utf-8',
    ),
  ) as { version: string }
).version;

const INVOICE_APPROVAL_SRC = path.resolve(
  REPO_ROOT,
  'examples/spring-boot/processes/invoice-approval.bpmnscript',
);

const TWO_POOLS_BPMN = path.resolve(REPO_ROOT, 'tests/fixtures/two-pools.bpmn');

const GOLDEN_GENERATED_BPMN = path.resolve(
  REPO_ROOT,
  'tests/golden/invoice-approval-generated.bpmn',
);

const LANGUAGE_TMLANGUAGE = path.resolve(
  REPO_ROOT,
  'packages/language/syntaxes/bpmn-script.tmLanguage.json',
);

const EXTENSION_TMLANGUAGE = path.resolve(
  REPO_ROOT,
  'packages/extension/syntaxes/bpmn-script.tmLanguage.json',
);

let parse: ReturnType<typeof parseHelper<Model>>;

beforeAll(() => {
  const services = createBpmnScriptServices(EmptyFileSystem);
  parse = parseHelper<Model>(services.BpmnScript);
});

// A back-edge into an inclusive fork (`B -> Fork`), which the decompiler cannot
// phrase as a `goto`; only hand-built BPMN gets here. Into a parallel fork the
// same edge is refused, since the fork would wait for it forever.
const UNSTRUCTURED_FORK_BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  targetNamespace="http://test">
  <bpmn:process id="unstructured" isExecutable="true" xmlns:operaton="http://operaton.org/schema/1.0/bpmn" operaton:historyTimeToLive="P30D">
    <bpmn:startEvent id="S" />
    <bpmn:inclusiveGateway id="Fork" />
    <bpmn:userTask id="A" name="A" />
    <bpmn:userTask id="B" name="B" />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F0" sourceRef="S" targetRef="Fork" />
    <bpmn:sequenceFlow id="F1" sourceRef="Fork" targetRef="A" />
    <bpmn:sequenceFlow id="F2" sourceRef="Fork" targetRef="B" />
    <bpmn:sequenceFlow id="F3" sourceRef="A" targetRef="E" />
    <bpmn:sequenceFlow id="F4" sourceRef="B" targetRef="Fork" />
  </bpmn:process>
</bpmn:definitions>`;

// Two steps with one conditioned outgoing flow each, carrying a take listener
// the step would run whatever the condition says, so both keep the same
// dropped-condition warning.
const TWO_DROPPED_CONDITIONS_BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
                  targetNamespace="http://test">
  <bpmn:process id="two-conditions" isExecutable="true" xmlns:operaton="http://operaton.org/schema/1.0/bpmn" operaton:historyTimeToLive="P30D">
    <bpmn:startEvent id="Start" />
    <bpmn:intermediateCatchEvent id="CheckStock"><bpmn:timerEventDefinition><bpmn:timeDuration>PT1H</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:intermediateCatchEvent>
    <bpmn:intermediateCatchEvent id="ReserveGoods"><bpmn:timerEventDefinition><bpmn:timeDuration>PT2H</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:intermediateCatchEvent>
    <bpmn:userTask id="ShipOrder" name="Ship order" />
    <bpmn:endEvent id="Done" />
    <bpmn:sequenceFlow id="F0" sourceRef="Start" targetRef="CheckStock" />
    <bpmn:sequenceFlow id="F1" sourceRef="CheckStock" targetRef="ReserveGoods">
      <bpmn:extensionElements>
        <operaton:executionListener class="com.acme.Take" event="take" />
      </bpmn:extensionElements>
      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">\${inStock}</bpmn:conditionExpression>
    </bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="F2" sourceRef="ReserveGoods" targetRef="ShipOrder">
      <bpmn:extensionElements>
        <operaton:executionListener class="com.acme.Take" event="take" />
      </bpmn:extensionElements>
      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">\${paid}</bpmn:conditionExpression>
    </bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="F3" sourceRef="ShipOrder" targetRef="Done" />
  </bpmn:process>
</bpmn:definitions>`;

const dropped = (condition: string, step: string): string =>
  `<dir>/input.bpmn: warning: condition '\${${condition}}' on the route out of '${step}' was dropped\n` +
  `  note: it is the only route out of '${step}', so where Operaton stops with an error when it is false, the rebuilt process continues`;

// A second incoming route into a branch of a parallel block, from outside it:
// the decompiler prints it as a jump, which the validator refuses.
const JUMP_INTO_BRANCH_BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:operaton="http://operaton.org/schema/1.0/bpmn"
                  targetNamespace="http://test">
  <bpmn:process id="jump-into-branch" isExecutable="true" operaton:historyTimeToLive="P30D">
    <bpmn:startEvent id="S" />
    <bpmn:parallelGateway id="Fk" />
    <bpmn:parallelGateway id="P" />
    <bpmn:parallelGateway id="J" />
    <bpmn:userTask id="A" name="A" />
    <bpmn:userTask id="B" name="B" />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F0" sourceRef="S" targetRef="Fk" />
    <bpmn:sequenceFlow id="F1" sourceRef="Fk" targetRef="P" />
    <bpmn:sequenceFlow id="F2" sourceRef="Fk" targetRef="A" />
    <bpmn:sequenceFlow id="F3" sourceRef="P" targetRef="A" />
    <bpmn:sequenceFlow id="F4" sourceRef="P" targetRef="B" />
    <bpmn:sequenceFlow id="F5" sourceRef="A" targetRef="J" />
    <bpmn:sequenceFlow id="F6" sourceRef="B" targetRef="J" />
    <bpmn:sequenceFlow id="F7" sourceRef="J" targetRef="E" />
  </bpmn:process>
</bpmn:definitions>`;

type ParseRow = readonly [
  title: string,
  input: Input,
  /** Every stderr entry, whole. */
  stderr: string[],
  script: string,
];

describe('bpmns parse', () => {
  test.each<ParseRow>([
    [
      'a BPMN this tool generated decompiles with nothing to report',
      { file: GOLDEN_GENERATED_BPMN },
      [],
      `process invoice-approval {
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
`,
    ],
    [
      'a region the decompiler cannot phrase is written with a hand-repair marker, and both warnings name the split it starts at',
      { text: UNSTRUCTURED_FORK_BPMN },
      [
        "<dir>/input.bpmn: warning: gateway 'Fork' was printed as jumps and its split was lost\n" +
          '  note: each branch leaves as a jump that ends its path, so the rebuilt process runs at most one branch\n' +
          '  help: start hand-repair at the marker line above the jumps',
        "<dir>/input.bpmn: warning: a route into 'Fork' was left out of the script\n" +
          '  note: the route has no form in the script, so this part of the script is unstructured\n' +
          "  help: start hand-repair at the marker comment where it belonged, which refers to 'Fork'",
      ],
      `process unstructured {
  start S
  // unstructured region: hand-repair required (split Fork degraded to jumps; was inclusive)
  if (true) {
    goto A
  } else {
    goto B
  }
  user A
  end E
  user B
  // unstructured region: hand-repair required (dropped edge into Fork)
}
`,
    ],
    [
      'two steps that lost the same thing are told apart by the step each headline names',
      { text: TWO_DROPPED_CONDITIONS_BPMN },
      [dropped('inStock', 'CheckStock'), dropped('paid', 'ReserveGoods')],
      `process two-conditions {
  var inStock: any
  var paid: any
  start Start
  await timer CheckStock("PT1H") {
    on take(class: "com.acme.Take")
  }
  await timer ReserveGoods("PT2H") {
    on take(class: "com.acme.Take")
  }
  user ShipOrder(label: "Ship order")
  end Done
}
`,
    ],
    [
      'an error the printed script draws is reported by re-validating it, and the script is still written',
      { text: JUMP_INTO_BRANCH_BPMN },
      [
        "<dir>/input.bpmn: warning: the jump into 'A' crosses the border of a branch of an 'await' or 'parallel' block\n" +
          '  note: the steps of a branch run only when the whole block is reached, so the printed script draws an error there when it is read back\n' +
          '  help: redraw the route in the model, or move the step out of the branch',
        'warning: the printed script has 1 error and needs hand-repair',
        "<dir>/output.bpmnscript:7:16: error: 'goto A' jumps into a branch of a 'parallel' statement from outside that branch\n" +
          "  note: a branch's steps run only when the whole 'parallel' statement is reached, not through an outside 'goto'",
      ],
      `process jump-into-branch {
  start S
  parallel {
    {
      parallel {
        {
          goto A
        }
        {
          user B
        }
      }
    }
    {
      user A
    }
  }
  end E
}
`,
    ],
  ])('%s', async (_title, input, stderr, script) => {
    const run = await runParse(input);

    expect(run).toEqual({ exit: undefined, stderr, output: script });
    const document = await parse(script);
    expect(document.parseResult.parserErrors).toHaveLength(0);
  });
});

// Uses `amount` without declaring it: severity 2.
const WARNING_ONLY_SOURCE = `process warning-only {
  start S
  if (amount > 1000) {
    service DoSomething(class: "com.example.Delegate")
  } else {
    end A
  }
  end Done
}
`;

// Yields zero Process nodes, as an empty file does.
const KEYWORD_TYPO_SOURCE = 'proces p { user A }\n';

// Declares `amount` as string, then compares it numerically: severity 1.
const TYPE_MISMATCH_SOURCE = `process type-mismatch {
  var amount: boolean
  start S
  if (amount > 1000) {
    end A
  } else {
    end B
  }
}
`;

type BuildRow = readonly [
  title: string,
  input: Input,
  exit: number | undefined,
  /** Every stderr entry, whole. */
  stderr: string[],
  /** The process id the written BPMN imports back as; undefined where nothing is written. */
  reimportsAs: string | undefined,
];

describe('bpmns build', () => {
  test.each<BuildRow>([
    [
      'the invoice-approval example builds to BPMN that imports back under its own id',
      { file: INVOICE_APPROVAL_SRC },
      undefined,
      [],
      'invoice-approval',
    ],
    [
      'an undeclared variable is only a warning, so the build still writes its output',
      { text: WARNING_ONLY_SOURCE },
      undefined,
      [
        "<dir>/input.bpmnscript:3:7: warning: variable 'amount' is not declared\n" +
          "  help: add 'var amount: <type>' to the process",
      ],
      'warning-only',
    ],
    [
      'a type mismatch fails the build with exit code 1 and writes nothing',
      { text: TYPE_MISMATCH_SOURCE },
      1,
      [
        "<dir>/input.bpmnscript:4:7: error: variable 'amount' of type 'boolean' cannot be used in an ordered comparison with '>'",
      ],
      undefined,
    ],
    [
      'a keyword typo lists the parser error instead of the no-process message',
      { text: KEYWORD_TYPO_SOURCE },
      1,
      [
        "<dir>/input.bpmnscript:1:1: error: unexpected 'proces' outside any process",
      ],
      undefined,
    ],
  ])('%s', async (_title, input, exit, stderr, reimportsAs) => {
    const run = await runBuild(input);

    expect([run.exit, run.stderr]).toEqual([exit, stderr]);
    if (reimportsAs === undefined) {
      expect(run.output).toBeUndefined();
      return;
    }
    expect((await xmlToIr(run.output!)).processes.map((p) => p.id)).toEqual([
      reimportsAs,
    ]);
    expect(run.output!.match(/exporterVersion="[^"]*"/g)).toEqual([
      `exporterVersion="${PACKAGE_VERSION}"`,
    ]);
  });
});

describe('bpmns parse then bpmns build on a file of several processes', () => {
  test('one script holds every process, and the build writes them back into one file', async () => {
    const parsed = await runParse({ file: TWO_POOLS_BPMN });
    expect(parsed.exit).toBeUndefined();
    expect(parsed.output!.match(/^process [\w-]+/gm)).toEqual([
      'process order-fulfilment',
      'process billing',
    ]);

    const built = await runBuild({ text: parsed.output! });
    expect([built.exit, built.stderr]).toEqual([undefined, []]);
    const { processes } = await xmlToIr(built.output!);
    expect(processes.map((p) => p.id)).toEqual(['order-fulfilment', 'billing']);
    expect(built.output!.match(/<bpmn:collaboration /g)).toHaveLength(1);
  });
});

const VALID_DSL = 'process guard { start S end E }';

const VALID_BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  targetNamespace="http://test">
  <bpmn:process id="guard" isExecutable="true">
    <bpmn:startEvent id="S" />
    <bpmn:endEvent id="E" />
    <bpmn:sequenceFlow id="F" sourceRef="S" targetRef="E" />
  </bpmn:process>
</bpmn:definitions>`;

// Over 40 characters, so the preview's cutoff shows, and accented, which the
// preview keeps.
const SWAPPED_DSL =
  'process rechnung_prüfen { start S user Prüfung(assignee: "demo") end E }';

const NOT_XML = (preview: string) =>
  `error: not an XML document (starts with '${preview}')\n` +
  "  help: build a .bpmnscript file with 'bpmns build'";

type GuardCase = {
  inputPath: string;
  opts: CommandOptions;
  exit: number | undefined;
  /** The one stderr entry, where the row expects one. */
  line?: string;
  check?: () => void;
};

type Action = 'build' | 'parse';

type GuardRow = readonly [
  title: string,
  action: Action,
  make: (dir: string) => GuardCase,
];

const COMMAND_FILES = {
  build: { inExt: '.bpmnscript', outExt: '.bpmn', source: VALID_DSL },
  parse: { inExt: '.bpmn', outExt: '.bpmnscript', source: VALID_BPMN },
};

const WRITTEN: Record<Action, string> = {
  build: '<?xml',
  parse: 'process guard',
};

function writeInput(dir: string, action: Action, preExisting = false) {
  const { inExt, outExt, source } = COMMAND_FILES[action];
  const inputPath = path.join(dir, `order${inExt}`);
  fs.writeFileSync(inputPath, source);
  const outputPath = path.join(dir, `order${outExt}`);
  if (preExisting) fs.writeFileSync(outputPath, 'PRE-EXISTING');
  return { inputPath, outputPath, source };
}

const refusesExisting =
  (action: Action) =>
  (dir: string): GuardCase => {
    const { inputPath, outputPath } = writeInput(dir, action, true);
    return {
      inputPath,
      opts: {},
      exit: 2,
      line:
        `error: ${outputPath} exists\n` +
        "  help: pass '--force' to overwrite it, or '-o' for another path",
      check: () =>
        expect(fs.readFileSync(outputPath, 'utf-8')).toBe('PRE-EXISTING'),
    };
  };

/** One input file written fresh and run with no options. */
const refusedFile = (
  title: string,
  action: Action,
  name: string,
  content: string | Buffer,
  exit: number,
  line: string | ((inputPath: string) => string),
): GuardRow => [
  title,
  action,
  (dir) => {
    const inputPath = path.join(dir, name);
    fs.writeFileSync(inputPath, content);
    return {
      inputPath,
      opts: {},
      exit,
      line: typeof line === 'string' ? line : line(inputPath),
    };
  },
];

const BINARY = Buffer.from([0x00, 0x01, 0x02, 0xff, 0xfe, 0x00]);

// `saxen` echoes the whole unparsed remainder, the NUL included, into one
// line, then appends `\n\tline: ...`, which the cutoff must never reach.
const UNCLOSED_TAG = '<bad\0tag' + 'z'.repeat(300);

// The path guards are one mechanism in `util.ts`: build runs them all, parse
// runs one to pin that it calls them too.
describe('bpmns build / bpmns parse: guards against destructive or unclear failures', () => {
  test.each<GuardRow>([
    [
      'build: an existing output is refused without --force, and is left untouched',
      'build',
      refusesExisting('build'),
    ],
    [
      'parse: an existing output is refused without --force, and is left untouched',
      'parse',
      refusesExisting('parse'),
    ],
    [
      'build: --force overwrites an existing output',
      'build',
      (dir) => {
        const { inputPath, outputPath } = writeInput(dir, 'build', true);
        return {
          inputPath,
          opts: { force: true },
          exit: undefined,
          check: () =>
            expect(fs.readFileSync(outputPath, 'utf-8')).toContain(
              WRITTEN.build,
            ),
        };
      },
    ],
    [
      'build: an -o equal to the input path is refused, and the source is left untouched',
      'build',
      (dir) => {
        const { inputPath, source } = writeInput(dir, 'build');
        return {
          inputPath,
          opts: { output: inputPath },
          exit: 2,
          line: 'error: the input and the output are the same file',
          check: () => expect(fs.readFileSync(inputPath, 'utf-8')).toBe(source),
        };
      },
    ],
    [
      'build: a directory input is refused',
      'build',
      (dir) => ({
        inputPath: dir,
        opts: {},
        exit: 2,
        line: `error: ${dir} is a directory`,
      }),
    ],
    [
      'build: a missing input is refused',
      'build',
      (dir) => {
        const inputPath = path.join(dir, 'missing.bpmnscript');
        return {
          inputPath,
          opts: {},
          exit: 2,
          line: `error: file not found: ${inputPath}`,
        };
      },
    ],
    [
      'parse: an unreadable input is refused',
      'parse',
      (dir) => {
        const { inputPath } = writeInput(dir, 'parse');
        fs.chmodSync(inputPath, 0o000);
        return {
          inputPath,
          opts: {},
          exit: 2,
          line: `error: could not read ${inputPath}: EACCES: permission denied, open '${inputPath}'`,
        };
      },
    ],
    [
      'build: an unwritable output is refused',
      'build',
      (dir) => {
        const { inputPath } = writeInput(dir, 'build');
        const readOnly = path.join(dir, 'read-only');
        fs.mkdirSync(readOnly, 0o555);
        const outputPath = path.join(readOnly, 'order.bpmn');
        return {
          inputPath,
          opts: { output: outputPath },
          exit: 2,
          line: `error: could not write output to ${outputPath}: EACCES: permission denied, open '${outputPath}'`,
        };
      },
    ],
    [
      'build: an -o naming a directory writes inside it under the default basename',
      'build',
      (dir) => {
        const { inputPath } = writeInput(dir, 'build');
        const outDir = path.join(dir, 'out');
        fs.mkdirSync(outDir);
        return {
          inputPath,
          opts: { output: outDir },
          exit: undefined,
          check: () =>
            expect(
              fs.readFileSync(path.join(outDir, 'order.bpmn'), 'utf-8'),
            ).toContain(WRITTEN.build),
        };
      },
    ],
    refusedFile(
      'build: a wrong extension is refused outright, not warned about then crashed on',
      'build',
      'order.txt',
      VALID_DSL,
      2,
      'error: expected a file with one of these extensions: .bpmnscript\n' +
        "  help: decompile a .bpmn file with 'bpmns parse'",
    ),
    refusedFile(
      'build: an empty source is reported plainly, without a pipeline stage name',
      'build',
      'empty.bpmnscript',
      '   \n  \n',
      1,
      'error: the file has no process',
    ),
    refusedFile(
      'build: a comment-only source is reported the same way, not as an astToIr internal error',
      'build',
      'comment-only.bpmnscript',
      '// nothing but a comment here\n',
      1,
      'error: the file has no process',
    ),
    refusedFile(
      'parse: an empty file is reported plainly, not as an XML parse failure',
      'parse',
      'empty.bpmn',
      '',
      2,
      'error: the file is empty',
    ),
    refusedFile(
      'parse: binary input is reported, not dumped onto stderr',
      'parse',
      'binary.bpmn',
      BINARY,
      2,
      // 0xff/0xfe decode to U+FFFD, which is not a control character.
      NOT_XML(BINARY.toString('utf-8').replace(/\p{C}/gu, '')),
    ),
    refusedFile(
      'parse: DSL text given by mistake is reported by a preview that keeps its accented characters, not echoed back whole',
      'parse',
      'swapped.bpmn',
      SWAPPED_DSL,
      2,
      NOT_XML(SWAPPED_DSL.slice(0, 40)),
    ),
    refusedFile(
      'parse: a non-BPMN root names the tag and namespace it expected',
      'parse',
      'not-definitions.bpmn',
      '<html><body>hi</body></html>',
      2,
      (inputPath) =>
        `${inputPath}: error: failed to parse: failed to parse document as <bpmn:Definitions>\n` +
        "  note: the root element is '<html>', where BPMN expects '<bpmn:definitions>' in the namespace " +
        "'http://www.omg.org/spec/BPMN/20100524/MODEL'",
    ),
    refusedFile(
      'parse: a sequence flow whose target names no element exits 2 as unreadable input',
      'parse',
      'dangling-flow.bpmn',
      '<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d">' +
        '<bpmn:process id="p" isExecutable="true"><bpmn:startEvent id="S"/>' +
        '<bpmn:sequenceFlow id="f" sourceRef="S" targetRef="Nowhere"/>' +
        '</bpmn:process></bpmn:definitions>',
      2,
      (inputPath) =>
        `${inputPath}: error: failed to parse: sequence flow 'f' has no resolvable 'targetRef'`,
    ),
    refusedFile(
      'parse: a wrong bpmn namespace names the namespace it found',
      'parse',
      'wrong-ns.bpmn',
      '<bpmn:definitions xmlns:bpmn="http://example.com/wrong" ' +
        'xmlns:operaton="http://operaton.org/schema/1.0/bpmn" id="d">' +
        '<bpmn:process id="p"/></bpmn:definitions>',
      2,
      (inputPath) =>
        `${inputPath}: error: failed to parse: failed to parse document as <bpmn:Definitions>\n` +
        "  note: the root element is '<bpmn:definitions>', and the file declares 'xmlns:bpmn=http://example.com/wrong', " +
        "where BPMN expects '<bpmn:definitions>' in the namespace 'http://www.omg.org/spec/BPMN/20100524/MODEL'",
    ),
    refusedFile(
      'parse: an unclosed tag with no closing bracket anywhere is cut to its first line, capped at 200 characters, with any control byte stripped',
      'parse',
      'unclosed.bpmn',
      UNCLOSED_TAG,
      2,
      (inputPath) =>
        `${inputPath}: error: failed to parse: ` +
        (
          `unparsable content ${UNCLOSED_TAG} detected`.slice(0, 200) + '...'
        ).replace(/\p{C}/gu, ''),
    ),
  ])('%s', async (_title, action, make) => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bpmns-guard-'));
    try {
      const { inputPath, opts, exit, line, check } = make(dir);
      const run = await runActionAt(action, inputPath, opts);
      expect(run.exit).toBe(exit);
      expect(run.stderr).toEqual(line === undefined ? [] : [line]);
      check?.();
    } finally {
      await fsp.rm(dir, { recursive: true, force: true });
    }
  });
});

describe('tmLanguage extension sync', () => {
  test('the extension ships the current grammar', () => {
    expect(fs.readFileSync(EXTENSION_TMLANGUAGE, 'utf-8')).toBe(
      fs.readFileSync(LANGUAGE_TMLANGUAGE, 'utf-8'),
    );
  });
});
