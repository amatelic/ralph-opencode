import { EventEmitter } from 'events';
import { randomUUID } from 'crypto';
import { existsSync, readdirSync, statSync } from 'fs';
import { join, relative, resolve } from 'path';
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
  type OpencodeRunWrapperLike,
} from '../bridge/index.js';
import {
  TraceStorage,
} from '../storage/index.js';
import type {
  AppViewModel,
  SessionControl,
  SessionState,
  TaskRunResult,
  TaskRunnerLike,
  TaskRunnerOptions,
  VerificationState,
} from './types.js';

interface RuntimeSignal {
  source: 'stdout' | 'stderr' | 'event';
  text: string;
  isError?: boolean;
  eventType?: string;
  toolName?: string;
  toolArgs?: unknown;
  command?: string;
  output?: unknown;
}

interface ChildProject {
  dir: string;
  packageJsonPath: string;
  mtimeMs: number;
}

type RunKind = 'start' | 'resume' | 'verify';

interface RunRequest {
  kind: RunKind;
  message?: string;
  fork?: boolean;
}

export class TaskRunner extends EventEmitter implements TaskRunnerLike {
  private readonly options: TaskRunnerOptions;
  private readonly context: AgentContext;
  private readonly pipeline: MiddlewarePipeline;
  private readonly storage: TraceStorage;
  private readonly rootDir: string;
  private readonly state: AppViewModel;
  private readonly createdAt: number;
  private initialChildProjectDirs = new Set<string>();
  private currentExecutor?: OpencodeRunWrapper | OpencodeRunWrapperLike;
  private workspaceViolationMessage?: string;
  private result?: TaskRunResult;
  private running?: Promise<TaskRunResult>;
  private currentRequest: RunRequest;
  private stopRequested = false;
  private disposed = false;

  constructor(options: TaskRunnerOptions) {
    super();
    this.options = {
      ...options,
      interactive: options.interactive ?? false,
      verbose: options.verbose ?? false,
    };

    this.createdAt = Date.now();
    const sessionId = options.resumeSession?.sessionId ?? randomUUID();
    const initialTask = options.resumeSession?.task ?? options.task;
    const initialPhase = options.resumeSession?.phase ?? 'planning';
    const initialVerification = options.resumeSession
      ? {
          label: options.resumeSession.verificationLabel ?? 'Not started',
          state: this.normalizeVerificationState(options.resumeSession.verificationState),
          detail: options.resumeSession.verificationDetail,
        }
      : {
          label: 'Not started',
          state: 'idle' as const,
        };
    this.rootDir = process.cwd();
    this.context = {
      sessionId,
      task: initialTask,
      phase: initialPhase as AgentContext['phase'],
      startTime: this.createdAt,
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
    this.storage.createSession({
      id: sessionId,
      task: initialTask,
      startTime: this.createdAt,
      status: 'running',
      model: options.config.opencode.model ?? options.config.model.name,
    });

    this.state = {
      task: initialTask,
      interactive: this.options.interactive ?? false,
      verbose: this.options.verbose ?? false,
      sessionId,
      executor: 'opencode',
      executorSessionId: options.resumeSession?.backendSessionId,
      activeProjectDir: options.resumeSession?.activeProjectDir,
      workspaceViolation: options.resumeSession?.workspaceViolation,
      phase: this.context.phase,
      status: 'pending',
      sessionState: options.resumeSession
        ? this.normalizeSessionState(options.resumeSession.status)
        : 'running',
      progress: 0,
      logs: [],
      currentSubtask:
        options.resumeSession?.currentSubtask ??
        'Scanning project context and waiting for a generated app',
      verificationStatus: initialVerification,
      nextAction: options.resumeSession?.nextAction,
      controls: [],
      configPath: options.configPath,
      error: options.resumeSession?.error,
    };
    this.currentRequest = options.resumeSession
      ? {
          kind: 'resume',
          message: options.resumeMessage,
          fork: options.forkSession ?? false,
        }
      : { kind: 'start' };
    this.updateControls();
    this.persistSessionRuntime();

    this.registerMiddlewares();
  }

  getState(): AppViewModel {
    return {
      ...this.state,
      logs: [...this.state.logs],
      controls: [...this.state.controls],
    };
  }

  getResult(): TaskRunResult | undefined {
    return this.result;
  }

  async start(): Promise<TaskRunResult> {
    return this.enqueueRun(this.currentRequest);
  }

  stop(): void {
    if (!this.currentExecutor || this.stopRequested || this.state.sessionState !== 'running') {
      return;
    }

    this.stopRequested = true;
    this.log('Stop requested. Waiting for opencode to exit cleanly...');
    this.updateState({
      currentSubtask: 'Stopping current run',
      nextAction: 'Continue session or fork after stop completes',
    });
    this.currentExecutor.kill();
  }

  async continue(message?: string): Promise<TaskRunResult> {
    const nextRequest: RunRequest = {
      kind: 'resume',
      message,
      fork: false,
    };
    return this.enqueueRun(nextRequest);
  }

  async fork(message?: string): Promise<TaskRunResult> {
    const nextRequest: RunRequest = {
      kind: 'resume',
      message,
      fork: true,
    };
    return this.enqueueRun(nextRequest);
  }

  async rerunVerification(): Promise<TaskRunResult> {
    return this.enqueueRun({ kind: 'verify' });
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }

    this.disposed = true;
    this.currentExecutor?.kill();
    this.storage.close();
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

  private enqueueRun(request: RunRequest): Promise<TaskRunResult> {
    if (this.running) {
      return this.running;
    }

    this.currentRequest = request;
    this.running = this.run(request).finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  private async run(request: RunRequest): Promise<TaskRunResult> {
    let completed = false;

    try {
      this.stopRequested = false;
      this.workspaceViolationMessage = undefined;
      this.result = undefined;
      this.updateState({
        status: 'running',
        sessionState: 'running',
        progress:
          request.kind === 'start'
            ? this.phaseProgress('planning')
            : Math.max(this.state.progress, this.phaseProgress(this.context.phase)),
        error: undefined,
        workspaceViolation: undefined,
        verificationStatus:
          request.kind === 'verify'
            ? {
                label: this.getVerificationCommand(),
                state: 'pending',
                detail: `Queued verification command: ${this.getVerificationCommand()}`,
              }
            : this.state.verificationStatus,
        nextAction:
          request.kind === 'verify'
            ? 'Wait for verification to finish, or stop the run'
            : 'Stop the run, or watch for the generated app handoff',
      });
      this.log(
        request.kind === 'resume'
          ? `Resuming task session ${this.context.sessionId}${request.fork ? ' in fork mode' : ''}`
          : request.kind === 'verify'
            ? `Starting verification rerun for session ${this.context.sessionId}`
            : `Starting task session ${this.context.sessionId}`
      );
      if (this.options.configPath) {
        this.log(`Using config: ${this.options.configPath}`);
      }
      this.log(
        'Workspace guard enabled: waiting for a generated child app; root package changes will be blocked once one is detected.'
      );

      await this.ensurePipelineStarted();
      this.initialChildProjectDirs = new Set(
        this.scanChildProjects().map((project) => project.dir)
      );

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
      const executorOptions = this.buildExecutorOptions(request);
      const executor = createExecutor(executorOptions);
      this.currentExecutor = executor;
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
          task: this.state.task,
          cwd: executorOptions.cwd,
          agent: executorOptions.agent,
          model: executorOptions.model,
          variant: executorOptions.variant,
          sessionId: executorOptions.sessionId,
          fork: executorOptions.fork,
          configPath: this.options.configPath,
        },
      });

      const result = await executor.execute();
      await Promise.allSettled(pendingTasks);
      this.currentExecutor = undefined;

      const finalExecutorResult = this.workspaceViolationMessage
        ? {
            ...result,
            success: false,
            exitCode: 1,
            error: this.workspaceViolationMessage,
            failureReason: 'workspace_boundary_violation' as const,
            sessionId: result.sessionId ?? this.state.executorSessionId,
            executor: 'opencode' as const,
          }
        : result;

      await this.pipeline.execute('afterToolCall', {
        context: this.context,
        toolName: 'opencode.run',
        response: finalExecutorResult,
      });

      if (this.stopRequested) {
        this.log('Run stopped by user.');
      } else if (finalExecutorResult.success) {
        await this.transitionPhase('complete');
        this.log('Opencode execution completed successfully.');
      } else {
        if (finalExecutorResult.failureReason === 'missing_binary') {
          this.log(
            [
              '`opencode` is required for `run` but was not found.',
              `Resolved command: ${finalExecutorResult.command ?? 'opencode'}.`,
              'Install it and make sure it is on PATH, or place it in a supported local location.',
            ].join(' '),
            true
          );
        }
        this.log(finalExecutorResult.error ?? 'Task execution failed.', true);
      }

      const finalResult = await this.finishRun(finalExecutorResult);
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
        failureReason: this.workspaceViolationMessage ? 'workspace_boundary_violation' : undefined,
        executor: 'opencode',
        executorSessionId: this.state.executorSessionId,
        sessionId: this.context.sessionId,
        backendSessionId: this.state.executorSessionId,
        resumable: this.isResumableState('failed'),
      };
      this.updateState({
        status: 'error',
        sessionState: 'failed',
        error: failure.message,
      });
      this.emit('done', this.result);
      return this.result;
    } finally {
      this.currentExecutor = undefined;
    }
  }

  private async finishRun(result: OpencodeRunResult): Promise<TaskRunResult> {
    const stoppedByUser = this.stopRequested;
    const sessionState: SessionState = stoppedByUser
      ? 'stopped'
      : result.success
        ? 'completed'
        : 'failed';
    const error = stoppedByUser ? 'Stopped by user.' : result.error;
    const backendSessionId = result.sessionId ?? this.state.executorSessionId;
    const resumable = this.isResumableState(sessionState, backendSessionId);

    await this.pipeline.execute('beforeExit', {
      context: this.context,
      reason: stoppedByUser
        ? 'user_stop'
        : result.success
          ? 'task_complete'
          : 'task_failed',
    });
    await this.pipeline.execute('onAgentComplete', {
      context: this.context,
      success: result.success && !stoppedByUser,
    });

    this.result = {
      success: result.success && !stoppedByUser,
      exitCode: stoppedByUser ? 130 : result.exitCode,
      error,
      failureReason: stoppedByUser ? undefined : result.failureReason,
      executor: result.executor,
      executorSessionId: backendSessionId,
      sessionId: this.context.sessionId,
      backendSessionId,
      resumable,
      stoppedByUser,
    };

    this.updateState({
      status: stoppedByUser ? 'stopped' : result.success ? 'success' : 'error',
      sessionState,
      progress: result.success && !stoppedByUser ? 100 : this.state.progress,
      error,
      executorSessionId: backendSessionId,
      verificationStatus: this.finalizeVerificationStatus(result, stoppedByUser),
      phase: result.success && !stoppedByUser ? 'complete' : this.state.phase,
      nextAction: this.getNextAction(sessionState),
    });

    this.emit('done', this.result);
    return this.result;
  }

  private buildExecutorOptions(request: RunRequest): OpencodeRunOptions {
    return {
      task: this.buildEffectiveTask(request),
      cwd: this.rootDir,
      binaryPath: this.options.config.opencode.binaryPath,
      agent: this.options.config.opencode.agent,
      model: this.options.config.opencode.model,
      variant:
        this.options.config.opencode.variant ??
        this.options.reasoning ??
        this.options.config.model.defaultReasoning,
      sessionId: request.kind === 'resume' || request.kind === 'verify'
        ? this.requireBackendSessionId()
        : undefined,
      fork: request.kind === 'resume' ? request.fork : false,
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
      command: typeof event.command === 'string' ? event.command : undefined,
      output: this.extractOutput(event),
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
          output: signal.output,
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
    this.refreshGeneratedProject(signal);
    this.enforceWorkspaceBoundary(signal);
    this.updateSubtask(signal);
    this.updateVerification(signal);

    if (this.workspaceViolationMessage) {
      return;
    }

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

  private updateSubtask(signal: RuntimeSignal): void {
    const subtask = this.inferSubtask(signal);
    if (!subtask || subtask === this.state.currentSubtask) {
      return;
    }

    this.updateState({ currentSubtask: subtask });
  }

  private inferSubtask(signal: RuntimeSignal): string | undefined {
    const command = this.getCommandFromSignal(signal);

    if (signal.eventType === 'command.execute.before' && command) {
      return `Running ${command}`;
    }

    if (signal.eventType === 'tool.execute.before') {
      if (command) {
        return `Running ${command}`;
      }

      const toolName = signal.toolName?.toLowerCase() ?? '';
      const path = this.extractPathFromArgs(signal.toolArgs);

      if (this.isEditingTool(toolName)) {
        return path ? `Editing ${path}` : 'Editing files';
      }

      if (this.isReadingTool(toolName)) {
        return path ? `Reading ${path}` : 'Reading files';
      }

      if (toolName.includes('apply_patch')) {
        return 'Applying patch';
      }

      if (toolName) {
        return `Using ${toolName}`;
      }
    }

    if (signal.eventType === 'chat.message' && signal.text) {
      return this.truncate(signal.text, 96);
    }

    return undefined;
  }

  private updateVerification(signal: RuntimeSignal): void {
    const current = this.state.verificationStatus;
    const nextLabel = this.getVerificationLabel(signal);
    const nextDetail = this.getVerificationDetail(signal);

    if (nextLabel) {
      const nextState = this.resolveVerificationState(signal);
      this.updateState({
        verificationStatus: {
          label: nextLabel,
          state: nextState,
          detail: nextDetail,
        },
      });
      return;
    }

    if (current.state !== 'running') {
      return;
    }

    if (this.isVerificationFailure(signal)) {
      this.updateState({
        verificationStatus: {
          ...current,
          state: 'failed',
          detail: nextDetail ?? current.detail,
        },
      });
      return;
    }

    if (this.isVerificationSuccess(signal)) {
      this.updateState({
        verificationStatus: {
          ...current,
          state: 'passed',
          detail: nextDetail ?? current.detail,
        },
      });
    }
  }

  private getVerificationLabel(signal: RuntimeSignal): string | undefined {
    if (!this.isVerificationSignal(signal)) {
      return undefined;
    }

    const command = this.getCommandFromSignal(signal);
    if (command) {
      return command;
    }

    const haystack = `${signal.eventType ?? ''} ${signal.toolName ?? ''} ${signal.text}`.toLowerCase();
    if (haystack.includes('typecheck')) {
      return 'typecheck';
    }
    if (haystack.includes('lint')) {
      return 'lint';
    }
    if (haystack.includes('coverage')) {
      return 'coverage';
    }
    if (haystack.includes('playwright')) {
      return 'playwright';
    }
    if (haystack.includes('vitest')) {
      return 'vitest';
    }
    if (haystack.includes('jest')) {
      return 'jest';
    }

    return 'verification';
  }

  private getVerificationDetail(signal: RuntimeSignal): string | undefined {
    if (!signal.text) {
      return undefined;
    }

    const detail = this.truncate(signal.text, 120);
    return detail === signal.command ? undefined : detail;
  }

  private resolveVerificationState(signal: RuntimeSignal): 'running' | 'passed' | 'failed' {
    if (this.isVerificationFailure(signal)) {
      return 'failed';
    }

    if (signal.eventType === 'tool.execute.after' || this.isVerificationSuccess(signal)) {
      return 'passed';
    }

    return 'running';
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

  private getCommandFromSignal(signal: RuntimeSignal): string | undefined {
    if (signal.command) {
      return signal.command.trim();
    }

    if (typeof signal.toolArgs === 'object' && signal.toolArgs !== null) {
      const args = signal.toolArgs as Record<string, unknown>;
      if (typeof args.command === 'string') {
        return args.command.trim();
      }
      if (Array.isArray(args.argv)) {
        return args.argv.filter((value): value is string => typeof value === 'string').join(' ').trim();
      }
    }

    return undefined;
  }

  private extractPathFromArgs(args: unknown): string | undefined {
    if (typeof args !== 'object' || args === null) {
      return undefined;
    }

    const record = args as Record<string, unknown>;
    const candidate = ['path', 'file', 'filePath', 'target', 'source']
      .map((key) => record[key])
      .find((value): value is string => typeof value === 'string' && value.length > 0);

    return candidate;
  }

  private isEditingTool(toolName: string): boolean {
    return ['write', 'edit', 'update', 'create'].some((token) => toolName.includes(token));
  }

  private isReadingTool(toolName: string): boolean {
    return ['read', 'open', 'search', 'find', 'grep', 'list', 'glob'].some((token) => toolName.includes(token));
  }

  private isVerificationSuccess(signal: RuntimeSignal): boolean {
    const haystack = `${signal.eventType ?? ''} ${this.stringifyUnknown(signal.output)} ${signal.text}`.toLowerCase();
    return [
      'passed',
      'all tests passed',
      'completed successfully',
      'no issues found',
      '0 errors',
      'ok',
    ].some((token) => haystack.includes(token));
  }

  private finalizeVerificationStatus(
    result: OpencodeRunResult,
    stoppedByUser: boolean
  ): AppViewModel['verificationStatus'] {
    const current = this.state.verificationStatus;
    if (current.state === 'idle') {
      return stoppedByUser ? current : { ...current, state: 'pending' };
    }

    if (current.state === 'running') {
      return {
        ...current,
        state: stoppedByUser ? 'pending' : result.success ? 'passed' : 'failed',
        detail: stoppedByUser ? current.detail : result.error ?? current.detail,
      };
    }

    if (!result.success && !stoppedByUser && current.state === 'passed') {
      return {
        ...current,
        state: 'failed',
        detail: result.error ?? current.detail,
      };
    }

    return current;
  }

  private buildEffectiveTask(request: RunRequest): string {
    const workspaceGuardrails = [
      'Workspace guardrails:',
      '- You are running from the Ralph-Loop repository root.',
      '- If you scaffold a child application with its own package.json, that child directory becomes the active project for generated-app work.',
      '- After that, install dependencies and run app-specific build, lint, dev, and test commands inside that child project, not in the Ralph-Loop root.',
      '- Do not modify the Ralph-Loop root package.json or root lockfiles unless the task is explicitly about Ralph-Loop itself.',
      '- Ignore pre-existing child apps unless you create or choose one during this run.',
    ];
    const activeProjectReminder = this.state.activeProjectDir
      ? [
          '',
          `Active generated project: ${this.state.activeProjectDir}/`,
          `Keep app work inside ${this.state.activeProjectDir}/ unless explicitly told otherwise.`,
        ]
      : [];

    if (request.kind === 'verify') {
      return [
        'Verification-only task.',
        `Run the verification command "${this.getVerificationCommand()}"${this.state.activeProjectDir ? ` inside ${this.state.activeProjectDir}/` : ''}.`,
        'Do not make code changes. Report whether verification passed or failed, plus the first actionable failure if it did not pass.',
        ...activeProjectReminder,
        '',
        ...workspaceGuardrails,
      ].join('\n');
    }

    if (request.kind === 'resume') {
      return [
        'Continue the existing task from the current session state.',
        `Original task: ${this.state.task}`,
        request.message?.trim() ? `Resume note: ${request.message.trim()}` : 'Resume note: continue from the latest state without starting over.',
        ...activeProjectReminder,
        '',
        ...workspaceGuardrails,
      ].join('\n');
    }

    return [
      this.state.task,
      '',
      ...workspaceGuardrails,
    ].join('\n');
  }

  private refreshGeneratedProject(signal: RuntimeSignal): void {
    if (this.state.activeProjectDir || !this.shouldInspectWorkspace(signal)) {
      return;
    }

    const childProjects = this.scanChildProjects();
    const newProjects = childProjects
      .filter((project) => !this.initialChildProjectDirs.has(project.dir))
      .sort((left, right) => right.mtimeMs - left.mtimeMs || left.dir.localeCompare(right.dir));

    if (newProjects.length === 0) {
      return;
    }

    const activeProject = newProjects[0];
    this.updateState({
      activeProjectDir: activeProject.dir,
      nextAction: `Continue work in ${activeProject.dir}/`,
    });
    this.context.data.set('activeProjectDir', activeProject.dir);
    this.log(
      `Generated project detected: ${activeProject.dir}/. Package installs and app work should now stay inside this directory.`
    );
  }

  private enforceWorkspaceBoundary(signal: RuntimeSignal): void {
    if (!this.state.activeProjectDir || this.workspaceViolationMessage) {
      return;
    }

    const violation = this.getWorkspaceViolation(signal);
    if (!violation) {
      return;
    }

    this.workspaceViolationMessage = violation;
    this.context.data.set('workspaceViolation', violation);
    this.updateState({
      status: 'error',
      sessionState: 'failed',
      error: violation,
      workspaceViolation: violation,
      currentSubtask: 'Workspace boundary violation',
      nextAction: this.getNextAction('failed'),
    });
    this.log(violation, true);
    this.currentExecutor?.kill();
  }

  private getWorkspaceViolation(signal: RuntimeSignal): string | undefined {
    const activeProjectDir = this.state.activeProjectDir;
    if (!activeProjectDir) {
      return undefined;
    }

    if (this.isRootPackageMetadataEdit(signal)) {
      return `Workspace boundary violation: root package metadata must not be edited after generating "${activeProjectDir}/". Move dependency and lockfile changes into "${activeProjectDir}/".`;
    }

    if (this.isPackageManagerCommand(signal) && !this.targetsActiveProject(signal, activeProjectDir)) {
      const command = this.getCommandFromSignal(signal) ?? 'package manager command';
      return `Workspace boundary violation: run "${command}" inside "${activeProjectDir}/" instead of the Ralph-Loop root.`;
    }

    return undefined;
  }

  private shouldInspectWorkspace(signal: RuntimeSignal): boolean {
    return ['tool.execute.before', 'tool.execute.after', 'command.execute.before'].includes(
      signal.eventType ?? ''
    );
  }

  private scanChildProjects(): ChildProject[] {
    return this.scanDirectoryForChildProjects(this.rootDir, 3);
  }

  private scanDirectoryForChildProjects(root: string, depth: number): ChildProject[] {
    if (depth < 0) {
      return [];
    }

    const projects: ChildProject[] = [];
    const ignoredDirs = new Set(['node_modules', 'dist', '.git', '.ralph-opencode', 'coverage']);
    let entries;

    try {
      entries = readdirSync(root, { withFileTypes: true });
    } catch {
      return projects;
    }

    for (const entry of entries) {
      if (!entry.isDirectory() || ignoredDirs.has(entry.name)) {
        continue;
      }

      const childDir = join(root, entry.name);
      const packageJsonPath = join(childDir, 'package.json');
      if (existsSync(packageJsonPath)) {
        const relativeDir = relative(this.rootDir, childDir).replace(/\\/g, '/');
        const stats = statSync(packageJsonPath);
        projects.push({
          dir: relativeDir,
          packageJsonPath,
          mtimeMs: stats.mtimeMs,
        });
      }

      if (depth > 0) {
        projects.push(...this.scanDirectoryForChildProjects(childDir, depth - 1));
      }
    }

    return projects;
  }

  private truncate(value: string, maxLength: number): string {
    return value.length > maxLength ? `${value.slice(0, maxLength - 3)}...` : value;
  }

  private isPackageManagerCommand(signal: RuntimeSignal): boolean {
    const command = this.getCommandFromSignal(signal)?.toLowerCase();
    if (!command) {
      return false;
    }

    return (
      /\b(npm|pnpm|yarn|bun)\s+(install|add|i)\b/.test(command) ||
      /\bnpm\s+install\b/.test(command)
    );
  }

  private targetsActiveProject(signal: RuntimeSignal, activeProjectDir: string): boolean {
    if (this.isToolArgCwdWithinProject(signal.toolArgs, activeProjectDir)) {
      return true;
    }

    const command = this.getCommandFromSignal(signal);
    if (!command) {
      return false;
    }

    const normalizedCommand = command.replace(/\\/g, '/');
    const normalizedProjectDir = activeProjectDir.replace(/\\/g, '/');

    const targetPatterns = [
      `cd ${normalizedProjectDir}`,
      `cd ./${normalizedProjectDir}`,
      `cd "${normalizedProjectDir}"`,
      `cd './${normalizedProjectDir}'`,
      `cd '${normalizedProjectDir}'`,
      `--prefix ${normalizedProjectDir}`,
      `--prefix ./${normalizedProjectDir}`,
      `--dir ${normalizedProjectDir}`,
      `--dir ./${normalizedProjectDir}`,
      `--cwd ${normalizedProjectDir}`,
      `--cwd ./${normalizedProjectDir}`,
      `-C ${normalizedProjectDir}`,
      `-C ./${normalizedProjectDir}`,
    ];

    return targetPatterns.some((pattern) => normalizedCommand.includes(pattern));
  }

  private isToolArgCwdWithinProject(args: unknown, activeProjectDir: string): boolean {
    if (typeof args !== 'object' || args === null) {
      return false;
    }

    const cwd = (args as Record<string, unknown>).cwd;
    if (typeof cwd !== 'string') {
      return false;
    }

    const resolvedCwd = resolve(this.rootDir, cwd);
    const resolvedProjectDir = resolve(this.rootDir, activeProjectDir);
    return resolvedCwd === resolvedProjectDir || resolvedCwd.startsWith(`${resolvedProjectDir}/`);
  }

  private isRootPackageMetadataEdit(signal: RuntimeSignal): boolean {
    const path = this.extractPathFromArgs(signal.toolArgs);
    if (!path) {
      return false;
    }

    const resolvedPath = resolve(this.rootDir, path);
    const forbiddenRootFiles = new Set([
      'package.json',
      'package-lock.json',
      'pnpm-lock.yaml',
      'yarn.lock',
      'bun.lockb',
    ]);
    const relativePath = relative(this.rootDir, resolvedPath).replace(/\\/g, '/');

    return forbiddenRootFiles.has(relativePath);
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

  private ensurePipelineStarted(): Promise<void> {
    return this.pipeline.execute('onAgentStart', { context: this.context });
  }

  private normalizeVerificationState(state?: string): VerificationState {
    switch (state) {
      case 'pending':
      case 'running':
      case 'passed':
      case 'failed':
      case 'skipped':
      case 'idle':
        return state;
      default:
        return 'idle';
    }
  }

  private normalizeSessionState(state?: string): SessionState {
    switch (state) {
      case 'running':
      case 'stopped':
      case 'failed':
      case 'completed':
        return state;
      default:
        return 'running';
    }
  }

  private requireBackendSessionId(): string {
    const backendSessionId =
      this.state.executorSessionId ??
      this.options.resumeSession?.backendSessionId;
    if (!backendSessionId) {
      throw new Error('No backend session is available to continue or verify.');
    }
    return backendSessionId;
  }

  private getVerificationCommand(): string {
    const configured = this.options.config.verification.testCommand.trim();
    if (configured) {
      return configured;
    }

    return this.state.activeProjectDir ? 'npm test' : 'npm run lint';
  }

  private getNextAction(sessionState: SessionState): string {
    if (sessionState === 'running') {
      return this.state.activeProjectDir
        ? `Watch work in ${this.state.activeProjectDir}/ or stop the run`
        : 'Wait for the generated app handoff or stop the run';
    }

    if (sessionState === 'stopped') {
      return 'Continue session or fork from the current backend session';
    }

    if (sessionState === 'failed') {
      if (this.state.workspaceViolation) {
        return this.state.activeProjectDir
          ? `Move installs and app work into ${this.state.activeProjectDir}/, then continue or fork`
          : 'Review the workspace guard failure, then continue or fork';
      }

      if (this.state.verificationStatus.state === 'failed') {
        return this.state.activeProjectDir
          ? `Rerun verification in ${this.state.activeProjectDir}/ or continue the session`
          : 'Rerun verification or continue the session';
      }

      return this.state.activeProjectDir
        ? `Continue work in ${this.state.activeProjectDir}/ or fork the session`
        : 'Continue the session or fork from the last backend state';
    }

    if (this.state.verificationStatus.state === 'idle' || this.state.verificationStatus.state === 'pending') {
      return this.state.activeProjectDir
        ? `Run verification in ${this.state.activeProjectDir}/`
        : 'Run verification before considering the task done';
    }

    return this.state.activeProjectDir
      ? `Open ${this.state.activeProjectDir}/ or rerun verification if needed`
      : 'Review the completed session or rerun verification if needed';
  }

  private isResumableState(
    sessionState: SessionState,
    backendSessionId = this.state.executorSessionId
  ): boolean {
    return Boolean(backendSessionId) && sessionState !== 'completed';
  }

  private getControls(): SessionControl[] {
    const isRunning = this.state.sessionState === 'running';
    const canResume =
      this.state.sessionState === 'stopped' || this.state.sessionState === 'failed';
    const canVerify = this.state.sessionState !== 'running';
    const canReveal = Boolean(this.state.activeProjectDir) || this.state.sessionState !== 'running';

    return [
      { key: 'x', label: 'Stop run', enabled: isRunning },
      { key: 'c', label: 'Continue session', enabled: canResume },
      { key: 'f', label: 'Fork session', enabled: canResume },
      { key: 'v', label: 'Rerun verification', enabled: canVerify },
      { key: 'o', label: 'Reveal project command', enabled: canReveal },
      { key: 'l', label: 'Toggle log density', enabled: true },
      { key: '?', label: 'Toggle help', enabled: true },
      { key: 'q', label: 'Quit view', enabled: true },
    ];
  }

  private persistSessionRuntime(): void {
    if (this.disposed) {
      return;
    }

    this.storage.upsertSessionRuntime({
      sessionId: this.context.sessionId,
      backendSessionId: this.state.executorSessionId,
      task: this.state.task,
      phase: this.state.phase,
      currentSubtask: this.state.currentSubtask,
      verificationLabel:
        this.state.verificationStatus.label === 'Not started'
          ? undefined
          : this.state.verificationStatus.label,
      verificationState: this.state.verificationStatus.state,
      verificationDetail: this.state.verificationStatus.detail,
      activeProjectDir: this.state.activeProjectDir,
      workspaceViolation: this.state.workspaceViolation,
      status: this.state.sessionState,
      nextAction: this.state.nextAction,
      error: this.state.error,
      failureReason: this.result?.failureReason,
      resumable: this.isResumableState(this.state.sessionState),
      createdAt: this.createdAt,
      updatedAt: Date.now(),
      completedAt: this.state.sessionState === 'completed' ? Date.now() : undefined,
    });
  }

  private updateControls(): void {
    this.state.controls = this.getControls();
  }

  private updateState(updates: Partial<AppViewModel>): void {
    Object.assign(this.state, updates);
    if (!updates.nextAction) {
      this.state.nextAction = this.getNextAction(this.state.sessionState);
    }
    this.updateControls();
    this.persistSessionRuntime();
    this.emit('state', this.getState());
  }
}
