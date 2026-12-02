// Checks that the transform works once esbuild flattens it into a single
// CommonJS file with nothing beside it: the moddle JSON must be inlined.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import * as esbuild from 'esbuild';

// @ts-ignore esbuild.mjs is a plain JS module with no type declarations.
import { sharedBuildOptions } from '../esbuild.mjs';

const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));

const GOLDEN_GENERATED_BPMN = path.resolve(
  REPO_ROOT,
  'tests/golden/invoice-approval-generated.bpmn',
);

describe('bundled transform with no asset beside the bundle', () => {
  // Unique per run so parallel suites do not collide.
  const runId = `${process.pid}-${Date.now()}`;
  const verifyEntryFile = path.join(os.tmpdir(), `verify-entry-${runId}.js`);
  const verifyDir = path.join(os.tmpdir(), `verify-bundle-${runId}`);
  const verifyOutfile = path.join(verifyDir, 'verify.cjs');

  beforeAll(async () => {
    // The async IIFE keeps top-level await out of the CJS output.
    const entrySource = [
      "import { xmlToIr, irToXml } from '@bpmn-script/transform';",
      "import { readFileSync } from 'node:fs';",
      '(async () => {',
      '  const bpmnPath = process.argv[2];',
      "  const xml = readFileSync(bpmnPath, 'utf-8');",
      '  const { processes } = await xmlToIr(xml);',
      "  const bpmnOut = await irToXml(processes, { exporterVersion: '0.0.1' });",
      "  const ids = processes.map((p) => p.id).join(',');",
      "  process.stdout.write('PROCESS_ID:' + ids + '\\n');",
      '  process.stdout.write(bpmnOut);',
      '})().catch(err => { console.error(err); process.exit(1); });',
    ].join('\n');

    fs.writeFileSync(verifyEntryFile, entrySource, 'utf-8');

    // The entry lives in /tmp/, where esbuild's node_modules walk finds nothing.
    await esbuild.build({
      ...sharedBuildOptions,
      entryPoints: [verifyEntryFile],
      outfile: verifyOutfile,
      nodePaths: [path.resolve(REPO_ROOT, 'node_modules')],
    });
  }, 60_000);

  afterAll(() => {
    if (fs.existsSync(verifyEntryFile)) fs.unlinkSync(verifyEntryFile);
    fs.rmSync(verifyDir, { recursive: true, force: true });
  });

  it(
    'the bundle runs under plain Node and produces the expected process id and BPMN XML',
    { timeout: 35_000 },
    () => {
      expect(
        fs.existsSync(verifyOutfile),
        `verify bundle missing at ${verifyOutfile}: esbuild step failed`,
      ).toBe(true);

      expect(fs.readdirSync(verifyDir)).not.toContain('operaton-moddle.json');

      const result = spawnSync(
        process.execPath,
        [verifyOutfile, GOLDEN_GENERATED_BPMN],
        { encoding: 'utf-8', timeout: 30_000 },
      );

      expect(
        result.status,
        `node exited with code ${result.status}:\nstderr: ${result.stderr}`,
      ).toBe(0);

      const { stdout } = result;

      const [idLine, ...xml] = stdout.split('\n');
      expect(idLine).toBe('PROCESS_ID:invoice-approval');
      expect(xml.join('\n')).toContain('<bpmn:definitions');
    },
  );
});
