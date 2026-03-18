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

  constructor(nextResult: TaskRunResult = { success: true, exitCode: 0 }) {
    super();
    this.nextResult = nextResult;
    this.state = {
      task: 'fake',
      interactive: false,
      verbose: false,
      sessionId: 'fake-session',
      phase: 'planning',
      status: 'pending',
      progress: 0,
      logs: [],
    };
  }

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

  it('returns a non-zero exit code for the placeholder resume command', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const exitCode = await cli(['node', 'ralph-opencode', 'resume', './outputs/demo', '--from', '2']);

    expect(exitCode).toBe(1);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Resume is not implemented yet'));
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
