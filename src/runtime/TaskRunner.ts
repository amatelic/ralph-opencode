import { EventEmitter } from 'events';
import { randomUUID } from 'crypto';
import { resolveProjectPath } from '../config/index.js';
import {
  LocalContextMiddleware,
  LoopDetectionMiddleware,
  MiddlewarePipeline,
  PreCompletionMiddleware,
  TimeBudgetMiddleware,
  TraceCaptureMiddleware,
  type AgentContext,
} from '../middleware/index.js';
import {
  OpencodeRunWrapper,
  type OpencodeJsonEvent,
  type OpencodeRunOptions,
  type OpencodeRunResult,
} from '../bridge/index.js';
import { TraceStorage } from '../storage/index.js';
import type {
  AppViewModel,
  TaskRunResult,
  TaskRunnerLike,
  TaskRunnerOptions,
} from './types.js';

interface RuntimeSignal {
  source: 'stdout' | 'stderr' | 'event';
  text: string;
  isError?: boolean;
  eventType?: string;
  toolName?: string;
  toolArgs?: unknown;
}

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
      executor: 'opencode',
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
        progress: this.phaseProgress('planning'),
      });
      this.log(`Starting task session ${this.context.sessionId}`);
      if (this.options.configPath) {
        this.log(`Using config: ${this.options.configPath}`);
      }

      await this.pipeline.execute('onAgentStart', { context: this.context });

      if (!this.options.config.opencode.enabled) {
        const result = await this.finishRun({
          success: false,
          exitCode: 1,
          error: 'Opencode integration is disabled in configuration. Set `opencode.enabled` to true to use `run`.',
          failureReason: 'spawn_failed',
          executor: 'opencode',
        });
        completed = true;
        return result;
      }

      const createExecutor =
        this.options.createExecutor ??
        ((options: OpencodeRunOptions): OpencodeRunWrapper => new OpencodeRunWrapper(options));
      const executorOptions = this.buildExecutorOptions();
      const executor = createExecutor(executorOptions);
      const pendingTasks: Promise<void>[] = [];

      const schedule = (work: Promise<void>): void => {
        pendingTasks.push(
          work.catch((error) => {
            const failure = error instanceof Error ? error : new Error(String(error));
            this.log(failure.message, true);
          })
        );
      };

      executor.on('stdout', (line: string) => {
        this.log(line);
        schedule(this.handleRuntimeSignal({ source: 'stdout', text: line }));
      });

      executor.on('stderr', (line: string) => {
        this.log(line, true);
        schedule(this.handleRuntimeSignal({ source: 'stderr', text: line, isError: true }));
      });

      executor.on('event', (event: OpencodeJsonEvent) => {
        schedule(this.handleOpencodeEvent(event));
      });

      executor.on('spawnError', (error: Error) => {
        this.log(error.message, true);
      });

      await this.pipeline.execute('beforeToolCall', {
        context: this.context,
        toolName: 'opencode.run',
        args: {
          task: this.options.task,
          cwd: executorOptions.cwd,
          agent: executorOptions.agent,
          model: executorOptions.model,
          variant: executorOptions.variant,
          configPath: this.options.configPath,
        },
      });

      const result = await executor.execute();
      await Promise.allSettled(pendingTasks);

      await this.pipeline.execute('afterToolCall', {
        context: this.context,
        toolName: 'opencode.run',
        response: result,
      });

      if (result.success) {
        await this.transitionPhase('complete');
        this.log('Opencode execution completed successfully.');
      } else {
        if (result.failureReason === 'missing_binary') {
          this.log(
            [
              '`opencode` is required for `run` but was not found.',
              `Resolved command: ${result.command ?? 'opencode'}.`,
              'Install it and make sure it is on PATH, or place it in a supported local location.',
            ].join(' '),
            true
          );
        }
        this.log(result.error ?? 'Task execution failed.', true);
      }

      const finalResult = await this.finishRun(result);
      completed = true;
      return finalResult;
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
        executor: 'opencode',
        executorSessionId: this.state.executorSessionId,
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

  private async finishRun(result: OpencodeRunResult): Promise<TaskRunResult> {
    await this.pipeline.execute('beforeExit', {
      context: this.context,
      reason: result.success ? 'task_complete' : 'task_failed',
    });
    await this.pipeline.execute('onAgentComplete', {
      context: this.context,
      success: result.success,
    });

    this.result = {
      success: result.success,
      exitCode: result.exitCode,
      error: result.error,
      failureReason: result.failureReason,
      executor: result.executor,
      executorSessionId: result.sessionId ?? this.state.executorSessionId,
    };

    this.updateState({
      status: result.success ? 'success' : 'error',
      progress: result.success ? 100 : this.state.progress,
      error: result.error,
      executorSessionId: result.sessionId ?? this.state.executorSessionId,
      phase: result.success ? 'complete' : this.state.phase,
    });

    this.emit('done', this.result);
    return this.result;
  }

  private buildExecutorOptions(): OpencodeRunOptions {
    return {
      task: this.options.task,
      cwd: process.cwd(),
      binaryPath: this.options.config.opencode.binaryPath,
      agent: this.options.config.opencode.agent,
      model: this.options.config.opencode.model,
      variant:
        this.options.config.opencode.variant ??
        this.options.reasoning ??
        this.options.config.model.defaultReasoning,
    };
  }

  private async handleOpencodeEvent(event: OpencodeJsonEvent): Promise<void> {
    if (event.sessionID) {
      this.updateState({ executorSessionId: event.sessionID });
    }

    const eventType = typeof event.type === 'string' ? event.type : 'event';
    const signal: RuntimeSignal = {
      source: 'event',
      text: this.stringifyEvent(event),
      eventType,
      toolName: this.getToolName(event),
      toolArgs: this.getToolArgs(event),
      isError: eventType === 'error',
    };

    if (eventType === 'tool.execute.before' && signal.toolName) {
      await this.pipeline.execute('beforeToolCall', {
        context: this.context,
        toolName: signal.toolName,
        args: (signal.toolArgs as Record<string, unknown>) ?? {},
      });
    }

    if (eventType === 'tool.execute.after' && signal.toolName) {
      await this.pipeline.execute('afterToolCall', {
        context: this.context,
        toolName: signal.toolName,
        response: {
          output: this.extractOutput(event),
          metadata: typeof event.metadata === 'object' ? event.metadata : undefined,
        },
      });
    }

    if (signal.text) {
      this.log(signal.text, signal.isError);
    }

    await this.handleRuntimeSignal(signal);
  }

  private async handleRuntimeSignal(signal: RuntimeSignal): Promise<void> {
    const nextPhase = this.inferPhase(signal);
    if (nextPhase) {
      await this.transitionPhase(nextPhase);
    }
  }

  private inferPhase(signal: RuntimeSignal): AgentContext['phase'] | undefined {
    if (signal.eventType === 'error') {
      if (this.context.phase === 'verify') {
        this.context.data.set('verificationFailed', true);
      }
      return undefined;
    }

    if (this.isVerificationSignal(signal)) {
      this.context.data.set('testsRun', true);
      this.context.data.set('lastVerificationTime', Date.now());
      if (this.isVerificationFailure(signal)) {
        this.context.data.set('verificationFailed', true);
      }
      return this.context.phase === 'complete' ? undefined : 'verify';
    }

    if (this.isBuildSignal(signal)) {
      if (this.context.phase === 'verify' && this.context.data.get('verificationFailed')) {
        return 'fix';
      }
      if (this.context.phase === 'planning') {
        return 'build';
      }
      if (this.context.phase === 'verify') {
        return undefined;
      }
      if (this.context.phase === 'complete') {
        return undefined;
      }
      return this.context.phase === 'fix' ? undefined : 'build';
    }

    return undefined;
  }

  private isBuildSignal(signal: RuntimeSignal): boolean {
    const haystack = `${signal.eventType ?? ''} ${signal.toolName ?? ''} ${this.stringifyUnknown(signal.toolArgs)} ${signal.text}`.toLowerCase();

    return [
      'tool.execute.before',
      'tool.execute.after',
      'command.execute.before',
      'chat.message',
      'apply_patch',
      'read',
      'write',
      'edit',
      'command',
      'shell',
      'file',
      'search',
      'open',
    ].some((token) => haystack.includes(token));
  }

  private isVerificationSignal(signal: RuntimeSignal): boolean {
    const configuredCommand = this.options.config.verification.testCommand.toLowerCase();
    const haystack = `${signal.eventType ?? ''} ${signal.toolName ?? ''} ${this.stringifyUnknown(signal.toolArgs)} ${signal.text}`.toLowerCase();

    return [
      configuredCommand,
      'npm test',
      'pnpm test',
      'vitest',
      'jest',
      'playwright',
      'cypress',
      'coverage',
      'verify',
      'verification',
      'lint',
      'typecheck',
    ].some((token) => token && haystack.includes(token));
  }

  private isVerificationFailure(signal: RuntimeSignal): boolean {
    const haystack = `${signal.eventType ?? ''} ${this.stringifyUnknown(signal.toolArgs)} ${signal.text}`.toLowerCase();
    return ['failed', 'failing', 'error', 'errors', 'exit code 1', 'non-zero'].some((token) => haystack.includes(token));
  }

  private stringifyEvent(event: OpencodeJsonEvent): string {
    if (typeof event.message === 'string') {
      return event.message;
    }

    if (typeof event.error === 'object' && event.error !== null) {
      const data = event.error as { name?: string; data?: { message?: string } };
      return data.data?.message ?? data.name ?? event.type;
    }

    if (typeof event.title === 'string') {
      return event.title;
    }

    const toolName = this.getToolName(event);
    if (toolName && event.type === 'tool.execute.before') {
      return `Tool started: ${toolName}`;
    }
    if (toolName && event.type === 'tool.execute.after') {
      const output = this.extractOutput(event);
      return typeof output === 'string' && output ? `Tool finished: ${toolName} - ${output}` : `Tool finished: ${toolName}`;
    }

    const command = typeof event.command === 'string' ? event.command : undefined;
    if (command) {
      return `Command: ${command}`;
    }

    return '';
  }

  private getToolName(event: OpencodeJsonEvent): string | undefined {
    if (typeof event.tool === 'string') {
      return event.tool;
    }
    return undefined;
  }

  private getToolArgs(event: OpencodeJsonEvent): unknown {
    if (typeof event.args === 'object' && event.args !== null) {
      return event.args;
    }

    if (typeof event.output === 'object' && event.output !== null && 'args' in event.output) {
      return (event.output as { args?: unknown }).args;
    }

    return {};
  }

  private extractOutput(event: OpencodeJsonEvent): unknown {
    if (typeof event.output === 'string') {
      return event.output;
    }

    if (typeof event.output === 'object' && event.output !== null && 'output' in event.output) {
      return (event.output as { output?: unknown }).output;
    }

    return undefined;
  }

  private stringifyUnknown(value: unknown): string {
    if (typeof value === 'string') {
      return value;
    }

    if (value === null || value === undefined) {
      return '';
    }

    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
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
    this.updateState({
      phase: nextPhase,
      progress: Math.max(this.state.progress, this.phaseProgress(nextPhase)),
    });
    await this.pipeline.execute('onPhaseChange', {
      context: this.context,
      from: previous,
      to: nextPhase,
    });
  }

  private phaseProgress(phase: AgentContext['phase']): number {
    switch (phase) {
      case 'planning':
        return 5;
      case 'build':
        return 45;
      case 'verify':
        return 80;
      case 'fix':
        return 85;
      case 'complete':
        return 100;
    }
  }

  private updateState(updates: Partial<AppViewModel>): void {
    Object.assign(this.state, updates);
    this.emit('state', this.getState());
  }
}
