import type { Config } from '../config/types.js';
import type {
  OpencodeFailureReason,
  OpencodeRunOptions,
  OpencodeRunWrapperLike,
} from '../bridge/OpencodeRunWrapper.js';
import type { SessionRuntimeSnapshot } from '../storage/index.js';

export type RunStatus = 'pending' | 'running' | 'success' | 'error' | 'stopped';
export type VerificationState =
  | 'idle'
  | 'pending'
  | 'running'
  | 'passed'
  | 'failed'
  | 'skipped';
export type SessionState = 'running' | 'stopped' | 'failed' | 'completed';

export interface SessionControl {
  key: string;
  label: string;
  enabled: boolean;
}

export interface VerificationStatus {
  label: string;
  state: VerificationState;
  detail?: string;
}

export interface AppViewModel {
  task: string;
  interactive: boolean;
  verbose: boolean;
  sessionId: string;
  executor?: 'opencode';
  executorSessionId?: string;
  activeProjectDir?: string;
  workspaceViolation?: string;
  phase: string;
  sessionState: SessionState;
  status: RunStatus;
  progress: number;
  logs: string[];
  currentSubtask: string;
  verificationStatus: VerificationStatus;
  nextAction?: string;
  controls: SessionControl[];
  configPath?: string;
  error?: string;
}

export interface TaskRunResult {
  success: boolean;
  exitCode: number;
  error?: string;
  failureReason?: OpencodeFailureReason;
  executor?: 'opencode';
  executorSessionId?: string;
  sessionId: string;
  backendSessionId?: string;
  resumable: boolean;
  stoppedByUser?: boolean;
}

export interface TaskRunnerOptions {
  task: string;
  interactive?: boolean;
  verbose?: boolean;
  maxTokens?: number;
  reasoning?: string;
  config: Config;
  configPath?: string;
  resumeSession?: SessionRuntimeSnapshot;
  resumeMessage?: string;
  forkSession?: boolean;
  createExecutor?: (options: OpencodeRunOptions) => OpencodeRunWrapperLike;
}

export interface TaskRunnerLike {
  start(): Promise<TaskRunResult>;
  stop(): void;
  continue(message?: string): Promise<TaskRunResult>;
  fork(message?: string): Promise<TaskRunResult>;
  rerunVerification(): Promise<TaskRunResult>;
  dispose(): void;
  getState(): AppViewModel;
  getResult(): TaskRunResult | undefined;
  on(event: 'state', listener: (state: AppViewModel) => void): this;
  on(event: 'done', listener: (result: TaskRunResult) => void): this;
  off(event: 'state', listener: (state: AppViewModel) => void): this;
  off(event: 'done', listener: (result: TaskRunResult) => void): this;
}
