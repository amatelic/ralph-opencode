import { EventEmitter } from 'events';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG, type Config } from '../config/index.js';
import type {
  OpencodeJsonEvent,
  OpencodeRunResult,
  OpencodeRunWrapperLike,
} from '../bridge/index.js';
import { TaskRunner } from './TaskRunner.js';

class FakeExecutor extends EventEmitter implements OpencodeRunWrapperLike {
  constructor(
    private readonly result: OpencodeRunResult,
    private readonly events: Array<
      | { type: 'stdout'; value: string }
      | { type: 'stderr'; value: string }
      | { type: 'event'; value: OpencodeJsonEvent }
    > = []
  ) {
    super();
  }

  async execute(): Promise<OpencodeRunResult> {
    for (const item of this.events) {
      this.emit(item.type, item.value);
    }
    return this.result;
  }

  kill(): void {
    // No-op for tests
  }
}

describe('TaskRunner', () => {
  let tempDir: string;
  let configPath: string;
  let config: Config;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'task-runner-'));
    configPath = join(tempDir, 'config.json');
    config = {
      ...DEFAULT_CONFIG,
      storage: {
        ...DEFAULT_CONFIG.storage,
        dbPath: './traces.db',
      },
      middleware: {
        ...DEFAULT_CONFIG.middleware,
        localContext: false,
        loopDetection: {
          ...DEFAULT_CONFIG.middleware.loopDetection,
          enabled: false,
        },
        timeBudget: {
          ...DEFAULT_CONFIG.middleware.timeBudget,
          enabled: false,
        },
        traceCapture: false,
      },
    };
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('marks planning complete once runtime activity moves into build and verify', async () => {
    const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const runner = new TaskRunner({
      task: 'Build a globe',
      config,
      configPath,
      createExecutor: (): OpencodeRunWrapperLike =>
        new FakeExecutor(
          {
            success: true,
            exitCode: 0,
            executor: 'opencode',
            sessionId: 'ses_build_verify',
          },
          [
            { type: 'event', value: { type: 'chat.message', sessionID: 'ses_build_verify', message: 'starting work' } },
            { type: 'event', value: { type: 'tool.execute.before', sessionID: 'ses_build_verify', tool: 'shell', args: { command: 'npm test' } } },
            { type: 'event', value: { type: 'tool.execute.after', sessionID: 'ses_build_verify', tool: 'shell', output: { output: 'tests passed' } } },
          ]
        ),
    });

    const result = await runner.start();

    expect(result.success).toBe(true);
    expect(runner.getState().phase).toBe('complete');
    expect(consoleSpy).toHaveBeenCalledWith('✅ Verification checklist complete - allowing exit');
    consoleSpy.mockRestore();
  });

  it('moves into fix when build activity resumes after a failed verification signal', async () => {
    const runner = new TaskRunner({
      task: 'Build a globe',
      config,
      configPath,
      createExecutor: (): OpencodeRunWrapperLike =>
        new FakeExecutor(
          {
            success: false,
            exitCode: 1,
            error: 'opencode exited with code 1',
            failureReason: 'process_exit',
            executor: 'opencode',
            sessionId: 'ses_fix',
          },
          [
            { type: 'event', value: { type: 'chat.message', sessionID: 'ses_fix', message: 'editing files' } },
            { type: 'event', value: { type: 'tool.execute.before', sessionID: 'ses_fix', tool: 'shell', args: { command: 'npm test' } } },
            { type: 'stderr', value: 'npm test failed with exit code 1' },
            { type: 'event', value: { type: 'tool.execute.before', sessionID: 'ses_fix', tool: 'apply_patch', args: { path: 'src/app.ts' } } },
          ]
        ),
    });

    const result = await runner.start();
    const state = runner.getState();

    expect(result.success).toBe(false);
    expect(state.phase).toBe('fix');
    expect(state.logs.join('\n')).toContain('npm test failed');
  });
});
