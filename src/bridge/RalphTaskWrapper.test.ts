import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { RalphTaskWrapper } from './RalphTaskWrapper.js';

describe('RalphTaskWrapper', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'ralph-wrapper-'));
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('passes task arguments without adding extra quotes for script execution', async () => {
    const outputPath = join(tempDir, 'args.json');
    const scriptPath = join(tempDir, 'fake-ralph.js');

    writeFileSync(
      scriptPath,
      `
        import { writeFileSync } from 'fs';
        writeFileSync(${JSON.stringify(outputPath)}, JSON.stringify(process.argv.slice(2)));
      `,
      'utf-8'
    );

    const wrapper = new RalphTaskWrapper({
      binaryPath: scriptPath,
      task: 'build spaced task',
      maxTokens: 321,
    });

    const result = await wrapper.execute();
    const argv = JSON.parse(readFileSync(outputPath, 'utf-8')) as string[];

    expect(result.success).toBe(true);
    expect(argv[0]).toBe('build spaced task');
    expect(argv).toContain('--max-tokens');
    expect(argv).not.toContain('"build spaced task"');
  });

  it('executes direct binaries without forcing node as the command', async () => {
    const scriptPath = join(tempDir, 'fake-ralph');
    writeFileSync(
      scriptPath,
      '#!/bin/sh\nexit 0\n',
      'utf-8'
    );
    chmodSync(scriptPath, 0o755);

    const wrapper = new RalphTaskWrapper({
      binaryPath: scriptPath,
      task: 'ship-it',
    });

    const result = await wrapper.execute();

    expect(result.success).toBe(true);
    expect(result.command).toBe(scriptPath);
  });

  it('reports availability without using CommonJS require semantics', () => {
    const scriptPath = join(tempDir, 'versioned.js');
    writeFileSync(
      scriptPath,
      'process.exit(process.argv.includes("--version") ? 0 : 1);',
      'utf-8'
    );

    expect(RalphTaskWrapper.isAvailable(scriptPath)).toBe(true);
  });

  it('returns a structured missing-binary failure without throwing', async () => {
    const wrapper = new RalphTaskWrapper({
      binaryPath: join(tempDir, 'does-not-exist', 'ralph-task'),
      task: 'ship-it',
    });

    const result = await wrapper.execute();

    expect(result.success).toBe(false);
    expect(result.exitCode).toBe(1);
    expect(result.failureReason).toBe('missing_binary');
    expect(result.error).toContain('Required dependency');
  });
});
