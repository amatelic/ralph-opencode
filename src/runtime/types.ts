import type { Config } from '../config/types.js';

export type RunStatus = 'pending' | 'running' | 'success' | 'error';

export interface AppViewModel {
  task: string;
  interactive: boolean;
  verbose: boolean;
  sessionId: string;
  phase: string;
  status: RunStatus;
  progress: number;
  logs: string[];
  configPath?: string;
  error?: string;
}

export interface TaskRunResult {
  success: boolean;
  exitCode: number;
  error?: string;
}

export interface TaskRunnerOptions {
  task: string;
  interactive?: boolean;
  verbose?: boolean;
  maxTokens?: number;
  reasoning?: string;
  config: Config;
  configPath?: string;
}

export interface TaskRunnerLike {
  start(): Promise<TaskRunResult>;
  getState(): AppViewModel;
  getResult(): TaskRunResult | undefined;
  on(event: 'state', listener: (state: AppViewModel) => void): this;
  on(event: 'done', listener: (result: TaskRunResult) => void): this;
  off(event: 'state', listener: (state: AppViewModel) => void): this;
  off(event: 'done', listener: (result: TaskRunResult) => void): this;
}
