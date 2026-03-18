import { EventEmitter } from 'events';
import { randomUUID } from 'crypto';
import {
  resolveProjectPath,
} from '../config/index.js';
import {
  LocalContextMiddleware,
  LoopDetectionMiddleware,
  MiddlewarePipeline,
  PreCompletionMiddleware,
  TimeBudgetMiddleware,
  TraceCaptureMiddleware,
  type AgentContext,
} from '../middleware/index.js';
import { RalphTaskWrapper } from '../bridge/index.js';
import { TraceStorage } from '../storage/index.js';
import type {
  AppViewModel,
  TaskRunResult,
  TaskRunnerLike,
  TaskRunnerOptions,
} from './types.js';

export class TaskRunner extends EventEmitter implements TaskRunnerLike {
  private readonly options: TaskRunnerOptions;
  private readonly context: AgentContext;
  private readonly pipeline: MiddlewarePipeline;
  private readonly storage: TraceStorage;
  private readonly state: AppViewModel;
  private result?: TaskRunResult;
  private running?: Promise<TaskRunResult>;

  constructor(options: TaskRunnerOptions) {
    super();
    this.options = {
      ...options,
      interactive: options.interactive ?? false,
      verbose: options.verbose ?? false,
    };

    const sessionId = randomUUID();
    this.context = {
      sessionId,
      task: options.task,
      phase: 'planning',
      startTime: Date.now(),
      toolCalls: [],
      modelCalls: [],
      data: new Map(),
    };

    this.pipeline = new MiddlewarePipeline(this.context);
    this.storage = new TraceStorage(
      resolveProjectPath(options.config.storage.dbPath, {
        configPath: options.configPath,
      })
    );

    this.state = {
      task: options.task,
      interactive: this.options.interactive ?? false,
      verbose: this.options.verbose ?? false,
      sessionId,
      phase: this.context.phase,
      status: 'pending',
      progress: 0,
      logs: [],
      configPath: options.configPath,
    };

    this.registerMiddlewares();
  }

  getState(): AppViewModel {
    return {
      ...this.state,
      logs: [...this.state.logs],
    };
  }

  getResult(): TaskRunResult | undefined {
    return this.result;
  }

  async start(): Promise<TaskRunResult> {
    if (!this.running) {
      this.running = this.run();
    }

    return this.running;
  }

  private registerMiddlewares(): void {
    const config = this.options.config.middleware;

    if (config.traceCapture) {
      this.pipeline.use(new TraceCaptureMiddleware(this.storage));
    }
    if (config.localContext) {
      this.pipeline.use(new LocalContextMiddleware());
    }
    if (config.preCompletion) {
      this.pipeline.use(new PreCompletionMiddleware());
    }
    if (config.loopDetection.enabled) {
      this.pipeline.use(
        new LoopDetectionMiddleware({
          warningThreshold: config.loopDetection.threshold,
          criticalThreshold: config.loopDetection.threshold * 2,
        })
      );
    }
    if (config.timeBudget.enabled) {
      this.pipeline.use(
        new TimeBudgetMiddleware({
          totalBudget: config.timeBudget.totalMinutes * 60 * 1000,
          warningThresholds: config.timeBudget.warnings,
        })
      );
    }
  }

  private async run(): Promise<TaskRunResult> {
    let completed = false;

    try {
      this.updateState({
        status: 'running',
        progress: 5,
      });
      this.log(`Starting task session ${this.context.sessionId}`);
      if (this.options.configPath) {
        this.log(`Using config: ${this.options.configPath}`);
      }

      await this.pipeline.execute('onAgentStart', { context: this.context });
      await this.transitionPhase('build');

      const wrapper = new RalphTaskWrapper({
        task: this.options.task,
        interactive: this.options.interactive,
        maxAttempts: this.options.config.verification.maxAttempts,
        maxTokens: this.options.maxTokens ?? this.options.config.model.maxTokens,
      });

      wrapper.on('stdout', (line: string) => {
        this.log(line);
      });
      wrapper.on('stderr', (line: string) => {
        this.log(line, true);
      });
      wrapper.on('progress', (progress: { phase?: string; progress?: number; message?: string }) => {
        if (progress.phase) {
          const nextPhase = this.normalizePhase(progress.phase);
          void this.transitionPhase(nextPhase);
        }
        if (typeof progress.progress === 'number') {
          this.updateState({
            progress: Math.max(this.state.progress, Math.min(progress.progress, 95)),
          });
        }
        if (progress.message) {
          this.log(progress.message);
        }
      });

      await this.pipeline.execute('beforeToolCall', {
        context: this.context,
        toolName: 'ralph-task',
        args: {
          task: this.options.task,
          interactive: this.options.interactive,
          maxTokens: this.options.maxTokens ?? this.options.config.model.maxTokens,
          configPath: this.options.configPath,
        },
      });

      const result = await wrapper.execute();

      await this.pipeline.execute('afterToolCall', {
        context: this.context,
        toolName: 'ralph-task',
        response: result,
      });

      if (result.success) {
        await this.transitionPhase('verify');
        this.log('Task execution completed successfully.');
      } else {
        this.log(result.error ?? 'Task execution failed.', true);
      }

      await this.pipeline.execute('beforeExit', {
        context: this.context,
        reason: result.success ? 'task_complete' : 'task_failed',
      });

      completed = true;
      await this.pipeline.execute('onAgentComplete', {
        context: this.context,
        success: result.success,
      });

      this.result = {
        success: result.success,
        exitCode: result.exitCode,
        error: result.error,
      };
      this.updateState({
        status: result.success ? 'success' : 'error',
        progress: result.success ? 100 : this.state.progress,
        error: result.error,
        phase: result.success ? 'complete' : this.state.phase,
      });

      this.emit('done', this.result);
      return this.result;
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
      this.log(failure.message, true);
      await this.pipeline.execute('onError', {
        context: this.context,
        error: failure,
      });
      await this.pipeline.execute('beforeExit', {
        context: this.context,
        reason: 'error',
      });
      if (!completed) {
        await this.pipeline.execute('onAgentComplete', {
          context: this.context,
          success: false,
        });
      }

      this.result = {
        success: false,
        exitCode: 1,
        error: failure.message,
      };
      this.updateState({
        status: 'error',
        error: failure.message,
      });
      this.emit('done', this.result);
      return this.result;
    } finally {
      this.storage.close();
    }
  }

  private log(message: string, isError = false): void {
    const prefix = isError ? '[error]' : '[info]';
    const logs = [...this.state.logs, `${prefix} ${message}`].slice(-200);
    this.updateState({ logs });
  }

  private async transitionPhase(nextPhase: AgentContext['phase']): Promise<void> {
    if (this.context.phase === nextPhase) {
      return;
    }

    const previous = this.context.phase;
    this.context.phase = nextPhase;
    this.updateState({ phase: nextPhase });
    await this.pipeline.execute('onPhaseChange', {
      context: this.context,
      from: previous,
      to: nextPhase,
    });
  }

  private normalizePhase(phase: string): AgentContext['phase'] {
    const value = phase.toLowerCase();
    if (value.includes('plan')) {
      return 'planning';
    }
    if (value.includes('verify') || value.includes('test')) {
      return 'verify';
    }
    if (value.includes('fix')) {
      return 'fix';
    }
    if (value.includes('complete') || value.includes('done')) {
      return 'complete';
    }
    return 'build';
  }

  private updateState(updates: Partial<AppViewModel>): void {
    Object.assign(this.state, updates);
    this.emit('state', this.getState());
  }
}
