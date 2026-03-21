import { EventEmitter } from 'events';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { cli } from './cli.js';
import { saveConfig } from './config/index.js';
import { TraceStorage } from './storage/index.js';
import { DEFAULT_CONFIG } from './config/types.js';
import type { AppViewModel, TaskRunResult, TaskRunnerLike, TaskRunnerOptions } from './runtime/index.js';

class FakeRunner extends EventEmitter implements TaskRunnerLike {
  private result?: TaskRunResult;
  private readonly state: AppViewModel;
  private readonly nextResult: TaskRunResult;

  constructor(nextResult: Partial<TaskRunResult> = {}) {
    super();
    this.nextResult = {
      success: true,
      exitCode: 0,
      sessionId: 'fake-session',
      resumable: false,
      ...nextResult,
    };
    this.state = {
      task: 'fake',
      interactive: false,
      verbose: false,
      sessionId: 'fake-session',
      phase: 'planning',
      sessionState: 'running',
      status: 'pending',
      progress: 0,
      logs: [],
      activeProjectDir: undefined,
      workspaceViolation: undefined,
      currentSubtask: 'Scanning project context and waiting for a generated app',
      verificationStatus: {
        label: 'Not started',
        state: 'idle',
      },
      nextAction: 'Continue session',
      controls: [],
    };
  }

  stop(): void {}

  async continue(): Promise<TaskRunResult> {
    return this.start();
  }

  async fork(): Promise<TaskRunResult> {
    return this.start();
  }

  async rerunVerification(): Promise<TaskRunResult> {
    return this.start();
  }

  dispose(): void {}

  getState(): AppViewModel {
    return this.state;
  }

  getResult(): TaskRunResult | undefined {
    return this.result;
  }

  async start(): Promise<TaskRunResult> {
    this.result = this.nextResult;
    this.emit('done', this.result);
    return this.result;
  }
}

describe('cli', () => {
  let tempDir: string;
  let configPath: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'cli-test-'));
    configPath = join(tempDir, 'custom-config.json');
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('honors explicit config paths for init, set, get, and list', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    await cli(['node', 'ralph-opencode', '--config', configPath, 'config', 'init']);
    await cli(['node', 'ralph-opencode', '--config', configPath, 'config', 'set', 'model.name', '"cli-model"']);
    await cli(['node', 'ralph-opencode', '--config', configPath, 'config', 'get', 'model.name']);
    await cli(['node', 'ralph-opencode', '--config', configPath, 'config', 'list']);

    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining(configPath));
    expect(logSpy).toHaveBeenCalledWith('"cli-model"');
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('"model"'));
  });

  it('passes the loaded config into the run path', async () => {
    const captured: TaskRunnerOptions[] = [];
    saveConfig(
      {
        ...DEFAULT_CONFIG,
        model: {
          ...DEFAULT_CONFIG.model,
          maxTokens: 777,
        },
      },
      { configPath }
    );

    const exitCode = await cli(
      ['node', 'ralph-opencode', '--config', configPath, 'run', 'Use the configured model'],
      {
        createTaskRunner: (options) => {
          captured.push(options);
          return new FakeRunner();
        },
        renderRunApp: async (runner) => {
          await runner.start();
        },
      }
    );

    expect(exitCode).toBe(0);
    expect(captured[0]?.config.model.maxTokens).toBe(777);
    expect(captured[0]?.configPath).toBe(configPath);
  });

  it('returns a non-zero exit code when no resumable session exists', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const exitCode = await cli(['node', 'ralph-opencode', 'resume']);

    expect(exitCode).toBe(1);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('No resumable session found'));
  });

  it('reads persisted traces for analyze', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    saveConfig(DEFAULT_CONFIG, { configPath });

    const storage = new TraceStorage(join(tempDir, '.ralph-opencode', 'traces.db'));
    storage.createSession({
      id: 'session-1',
      task: 'Analyze me',
      startTime: Date.now(),
      status: 'running',
      model: 'kimi-k2.5',
    });
    storage.storeEvent({
      sessionId: 'session-1',
      timestamp: Date.now(),
      type: 'tool_call',
      data: { toolName: 'test' },
    });
    storage.close();

    const exitCode = await cli(['node', 'ralph-opencode', '--config', configPath, 'analyze', '--session', 'session-1']);

    expect(exitCode).toBe(0);
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('"session-1"'));
  });

  it('resolves a resumable session and passes it into the runner', async () => {
    const captured: TaskRunnerOptions[] = [];
    const storage = new TraceStorage(join(tempDir, '.ralph-opencode', 'traces.db'));
    storage.createSession({
      id: 'session-2',
      task: 'Resume me',
      startTime: Date.now(),
      status: 'failed',
      model: 'kimi-k2.5',
    });
    storage.upsertSessionRuntime({
      sessionId: 'session-2',
      backendSessionId: 'ses_resume_me',
      task: 'Resume me',
      phase: 'fix',
      currentSubtask: 'Repair failing verification',
      verificationLabel: 'npm test',
      verificationState: 'failed',
      verificationDetail: 'npm test failed',
      status: 'failed',
      resumable: true,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    storage.close();

    const exitCode = await cli(
      ['node', 'ralph-opencode', '--config', configPath, 'resume', 'ses_resume_me', '--fork'],
      {
        createTaskRunner: (options) => {
          captured.push(options);
          return new FakeRunner();
        },
        renderRunApp: async (runner) => {
          await runner.start();
        },
      }
    );

    expect(exitCode).toBe(0);
    expect(captured[0]?.resumeSession?.sessionId).toBe('session-2');
    expect(captured[0]?.resumeSession?.backendSessionId).toBe('ses_resume_me');
    expect(captured[0]?.forkSession).toBe(true);
  });

  it('prints the final task error after the run view exits', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const exitCode = await cli(
      ['node', 'ralph-opencode', 'run', 'Build a globe'],
      {
        createTaskRunner: () => new FakeRunner({
          success: false,
          exitCode: 1,
          error: 'Required dependency "opencode" was not found.',
          failureReason: 'missing_binary',
          executor: 'opencode',
        }),
        renderRunApp: async (runner) => {
          await runner.start();
        },
      }
    );

    expect(exitCode).toBe(1);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Required dependency'));
  });
});
