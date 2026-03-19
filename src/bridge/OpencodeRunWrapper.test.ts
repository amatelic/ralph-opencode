import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OpencodeRunWrapper } from './OpencodeRunWrapper.js';

describe('OpencodeRunWrapper', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'opencode-wrapper-'));
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('returns a structured missing-binary failure without throwing', async () => {
    const wrapper = new OpencodeRunWrapper({
      binaryPath: join(tempDir, 'missing-opencode'),
      task: 'Build a globe',
    });

    const result = await wrapper.execute();

    expect(result.success).toBe(false);
    expect(result.exitCode).toBe(1);
    expect(result.failureReason).toBe('missing_binary');
    expect(result.error).toContain('Required dependency');
  });

  it('parses json events and captures the backend session id', async () => {
    const scriptPath = join(tempDir, 'fake-opencode.js');
    writeFileSync(
      scriptPath,
      `
        if (process.argv.includes('--version')) {
          process.exit(0);
        }
        console.log(JSON.stringify({ type: 'chat.message', sessionID: 'ses_test', message: 'planning done' }));
        console.log(JSON.stringify({ type: 'tool.execute.before', sessionID: 'ses_test', tool: 'shell', args: { command: 'npm test' } }));
        console.log(JSON.stringify({ type: 'tool.execute.after', sessionID: 'ses_test', tool: 'shell', output: { output: 'ok' } }));
      `,
      'utf-8'
    );

    const wrapper = new OpencodeRunWrapper({
      binaryPath: scriptPath,
      task: 'Build a globe',
      cwd: tempDir,
    });
    const events: string[] = [];

    wrapper.on('event', (event) => {
      events.push(event.type);
    });

    const result = await wrapper.execute();

    expect(result.success).toBe(true);
    expect(result.executor).toBe('opencode');
    expect(result.sessionId).toBe('ses_test');
    expect(events).toEqual([
      'chat.message',
      'tool.execute.before',
      'tool.execute.after',
    ]);
  });

  it('fails cleanly on malformed json output', async () => {
    const scriptPath = join(tempDir, 'bad-opencode.js');
    writeFileSync(
      scriptPath,
      `
        if (process.argv.includes('--version')) {
          process.exit(0);
        }
        console.log('{ definitely-not-json');
        setTimeout(() => process.exit(0), 25);
      `,
      'utf-8'
    );

    const wrapper = new OpencodeRunWrapper({
      binaryPath: scriptPath,
      task: 'Build a globe',
      cwd: tempDir,
    });

    const result = await wrapper.execute();

    expect(result.success).toBe(false);
    expect(result.exitCode).toBe(1);
    expect(result.failureReason).toBe('parse_failed');
    expect(result.error).toContain('Failed to parse opencode JSON output');
  });

  it('reports non-zero process exits as process_exit', async () => {
    const scriptPath = join(tempDir, 'fake-opencode');
    writeFileSync(
      scriptPath,
      '#!/bin/sh\nif [ "$1" = "--version" ]; then exit 0; fi\nexit 7\n',
      'utf-8'
    );
    chmodSync(scriptPath, 0o755);

    const wrapper = new OpencodeRunWrapper({
      binaryPath: scriptPath,
      task: 'Build a globe',
      cwd: tempDir,
    });

    const result = await wrapper.execute();

    expect(result.success).toBe(false);
    expect(result.exitCode).toBe(7);
    expect(result.failureReason).toBe('process_exit');
  });

  it('passes session continuation and fork flags through to opencode', async () => {
    const scriptPath = join(tempDir, 'argv-opencode.js');
    writeFileSync(
      scriptPath,
      `
        if (process.argv.includes('--version')) {
          process.exit(0);
        }
        console.log(process.argv.slice(2).join(' '));
      `,
      'utf-8'
    );

    const wrapper = new OpencodeRunWrapper({
      binaryPath: scriptPath,
      task: 'Continue the task',
      cwd: tempDir,
      sessionId: 'ses_continue',
      fork: true,
    });
    const stdout: string[] = [];

    wrapper.on('stdout', (line) => {
      stdout.push(line);
    });

    const result = await wrapper.execute();

    expect(result.success).toBe(true);
    expect(stdout.join('\n')).toContain('--session ses_continue');
    expect(stdout.join('\n')).toContain('--fork');
    expect(stdout.join('\n')).toContain('Continue the task');
  });

  it('treats opencode error events as failed runs even when the process exits zero', async () => {
    const scriptPath = join(tempDir, 'error-opencode.js');
    writeFileSync(
      scriptPath,
      `
        if (process.argv.includes('--version')) {
          process.exit(0);
        }
        console.log(JSON.stringify({
          type: 'error',
          sessionID: 'ses_error',
          error: {
            name: 'UnknownError',
            data: { message: 'Error: Unable to connect. Is the computer able to access the url?' }
          }
        }));
      `,
      'utf-8'
    );

    const wrapper = new OpencodeRunWrapper({
      binaryPath: scriptPath,
      task: 'Build a globe',
      cwd: tempDir,
    });

    const result = await wrapper.execute();

    expect(result.success).toBe(false);
    expect(result.exitCode).toBe(1);
    expect(result.failureReason).toBe('process_exit');
    expect(result.error).toContain('Unable to connect');
  });
});
