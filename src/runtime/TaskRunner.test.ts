import { EventEmitter } from 'events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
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
      | { type: 'callback'; run: () => void }
      | { type: 'stdout'; value: string }
      | { type: 'stderr'; value: string }
      | { type: 'event'; value: OpencodeJsonEvent }
    > = []
  ) {
    super();
  }

  async execute(): Promise<OpencodeRunResult> {
    for (const item of this.events) {
      if (item.type === 'callback') {
        item.run();
        continue;
      }
      this.emit(item.type, item.value);
    }
    return this.result;
  }

  kill(): void {
    // No-op for tests
  }
}

class StoppableExecutor extends EventEmitter implements OpencodeRunWrapperLike {
  private resolve?: (result: OpencodeRunResult) => void;
  private stopped = false;

  async execute(): Promise<OpencodeRunResult> {
    this.emit('event', {
      type: 'chat.message',
      sessionID: 'ses_stop',
      message: 'starting long-running work',
    } satisfies OpencodeJsonEvent);

    return new Promise((resolve) => {
      this.resolve = resolve;
    });
  }

  kill(): void {
    this.stopped = true;
    this.resolve?.({
      success: false,
      exitCode: 1,
      error: 'terminated',
      failureReason: 'process_exit',
      executor: 'opencode',
      sessionId: 'ses_stop',
    });
  }

  wasStopped(): boolean {
    return this.stopped;
  }
}

describe('TaskRunner', () => {
  let tempDir: string;
  let configPath: string;
  let config: Config;
  let originalCwd: string;

  beforeEach(() => {
    originalCwd = process.cwd();
    tempDir = mkdtempSync(join(tmpdir(), 'task-runner-'));
    process.chdir(tempDir);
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
    process.chdir(originalCwd);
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
    expect(runner.getState().currentSubtask).toBe('Running npm test');
    expect(runner.getState().verificationStatus).toMatchObject({
      label: 'npm test',
      state: 'passed',
    });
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
    expect(state.currentSubtask).toBe('Applying patch');
    expect(state.verificationStatus).toMatchObject({
      label: 'npm test',
      state: 'failed',
    });
    expect(state.logs.join('\n')).toContain('npm test failed');
  });

  it('uses action summaries for non-verification subtasks', async () => {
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
            sessionId: 'ses_edit',
          },
          [
            {
              type: 'event',
              value: {
                type: 'tool.execute.before',
                sessionID: 'ses_edit',
                tool: 'write_file',
                args: { path: 'src/app.ts' },
              },
            },
          ]
        ),
    });

    await runner.start();

    expect(runner.getState().currentSubtask).toBe('Editing src/app.ts');
    expect(runner.getState().verificationStatus).toMatchObject({
      label: 'Not started',
      state: 'pending',
    });
  });

  it('detects a generated child app and marks it as the active project', async () => {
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
            sessionId: 'ses_project',
          },
          [
            {
              type: 'callback',
              run: (): void => {
                mkdirSync(join(tempDir, 'globe-website'), { recursive: true });
                writeFileSync(
                  join(tempDir, 'globe-website', 'package.json'),
                  JSON.stringify({ name: 'globe-website' }),
                  'utf-8'
                );
              },
            },
            {
              type: 'event',
              value: {
                type: 'tool.execute.before',
                sessionID: 'ses_project',
                tool: 'shell',
                args: { command: 'cd globe-website && npm install three' },
              },
            },
          ]
        ),
    });

    await runner.start();

    expect(runner.getState().activeProjectDir).toBe('globe-website');
  });

  it('fails fast when package work still targets the repo root after app generation', async () => {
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
            sessionId: 'ses_root_install',
          },
          [
            {
              type: 'callback',
              run: (): void => {
                mkdirSync(join(tempDir, 'globe-website'), { recursive: true });
                writeFileSync(
                  join(tempDir, 'globe-website', 'package.json'),
                  JSON.stringify({ name: 'globe-website' }),
                  'utf-8'
                );
              },
            },
            {
              type: 'event',
              value: {
                type: 'tool.execute.before',
                sessionID: 'ses_root_install',
                tool: 'shell',
                args: { command: 'npm install three' },
              },
            },
          ]
        ),
    });

    const result = await runner.start();

    expect(result.success).toBe(false);
    expect(result.failureReason).toBe('workspace_boundary_violation');
    expect(result.error).toContain('globe-website');
    expect(runner.getState().workspaceViolation).toContain('globe-website');
  });

  it('fails fast when root package metadata is edited after app generation', async () => {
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
            sessionId: 'ses_root_package',
          },
          [
            {
              type: 'callback',
              run: (): void => {
                mkdirSync(join(tempDir, 'globe-website'), { recursive: true });
                writeFileSync(
                  join(tempDir, 'globe-website', 'package.json'),
                  JSON.stringify({ name: 'globe-website' }),
                  'utf-8'
                );
              },
            },
            {
              type: 'event',
              value: {
                type: 'tool.execute.before',
                sessionID: 'ses_root_package',
                tool: 'write_file',
                args: { path: 'package.json' },
              },
            },
          ]
        ),
    });

    const result = await runner.start();

    expect(result.success).toBe(false);
    expect(result.failureReason).toBe('workspace_boundary_violation');
    expect(result.error).toContain('root package metadata');
  });

  it('marks stopped runs as resumable and preserves the backend session id', async () => {
    const executor = new StoppableExecutor();
    const runner = new TaskRunner({
      task: 'Build a globe',
      config,
      configPath,
      createExecutor: (): OpencodeRunWrapperLike => executor,
    });

    const running = runner.start();
    await new Promise((resolve) => setTimeout(resolve, 0));
    runner.stop();
    const result = await running;
    const state = runner.getState();

    expect(executor.wasStopped()).toBe(true);
    expect(result.stoppedByUser).toBe(true);
    expect(result.resumable).toBe(true);
    expect(result.backendSessionId).toBe('ses_stop');
    expect(state.sessionState).toBe('stopped');
    expect(state.nextAction).toContain('Continue session');
  });
});
