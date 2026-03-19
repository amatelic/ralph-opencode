/**
 * Trace event types for execution logging
 */
export type TraceEventType =
  | 'task_start'
  | 'task_complete'
  | 'model_call'
  | 'model_response'
  | 'tool_call'
  | 'tool_response'
  | 'error'
  | 'verification'
  | 'phase_change';

/**
 * Base trace event structure
 */
export interface TraceEvent {
  id?: number;
  sessionId: string;
  timestamp: number;
  type: TraceEventType;
  data: unknown;
  metadata?: Record<string, unknown>;
}

/**
 * Model call event data
 */
export interface ModelCallData {
  prompt: string;
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  reasoningLevel?: 'low' | 'medium' | 'high' | 'xhigh';
}

/**
 * Model response event data
 */
export interface ModelResponseData {
  response: string;
  tokensUsed: number;
  tokensPrompt: number;
  tokensCompletion: number;
  latency: number;
  cost?: number;
}

/**
 * Tool call event data
 */
export interface ToolCallData {
  toolName: string;
  arguments: Record<string, unknown>;
}

/**
 * Tool response event data
 */
export interface ToolResponseData {
  toolName: string;
  response: unknown;
  success: boolean;
  error?: string;
}

/**
 * Verification event data
 */
export interface VerificationData {
  phase: 'planning' | 'build' | 'verify' | 'fix';
  testsRun: number;
  testsPassed: number;
  testsFailed: number;
  coverage?: number;
}

/**
 * Session metadata
 */
export interface SessionMetadata {
  id: string;
  task: string;
  startTime: number;
  endTime?: number;
  status: 'running' | 'completed' | 'failed';
  model: string;
  totalTokens?: number;
  totalCost?: number;
}

export type SessionRuntimeState =
  | 'running'
  | 'stopped'
  | 'failed'
  | 'completed';

export type SessionVerificationState =
  | 'idle'
  | 'pending'
  | 'running'
  | 'passed'
  | 'failed'
  | 'skipped';

export interface SessionRuntimeSnapshot {
  sessionId: string;
  backendSessionId?: string;
  task: string;
  phase: string;
  currentSubtask: string;
  verificationLabel?: string;
  verificationState: SessionVerificationState;
  verificationDetail?: string;
  activeProjectDir?: string;
  workspaceViolation?: string;
  status: SessionRuntimeState;
  nextAction?: string;
  error?: string;
  failureReason?: string;
  resumable: boolean;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
}
