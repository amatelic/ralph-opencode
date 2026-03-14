/**
 * Agent context passed through middleware
 */
export interface AgentContext {
  /** Session ID */
  sessionId: string;
  /** Task description */
  task: string;
  /** Current phase */
  phase: 'planning' | 'build' | 'verify' | 'fix' | 'complete';
  /** Start time */
  startTime: number;
  /** Tool call history */
  toolCalls: ToolCallRecord[];
  /** Model call history */
  modelCalls: ModelCallRecord[];
  /** Custom data storage */
  data: Map<string, unknown>;
}

/**
 * Tool call record
 */
export interface ToolCallRecord {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  timestamp: number;
  response?: unknown;
  error?: string;
}

/**
 * Model call record
 */
export interface ModelCallRecord {
  id: string;
  prompt: string;
  response?: string;
  timestamp: number;
  tokens?: number;
  latency?: number;
}

/**
 * Middleware hook types
 */
export type MiddlewareHook =
  | 'onAgentStart'
  | 'onAgentComplete'
  | 'beforeModelCall'
  | 'afterModelCall'
  | 'beforeToolCall'
  | 'afterToolCall'
  | 'beforeExit'
  | 'onError'
  | 'onPhaseChange';

/**
 * Hook payload types
 */
export interface HookPayloads {
  onAgentStart: { context: AgentContext };
  onAgentComplete: { context: AgentContext; success: boolean };
  beforeModelCall: { context: AgentContext; prompt: string };
  afterModelCall: { context: AgentContext; response: string; tokens: number };
  beforeToolCall: { context: AgentContext; toolName: string; args: Record<string, unknown> };
  afterToolCall: { context: AgentContext; toolName: string; response: unknown };
  beforeExit: { context: AgentContext; reason: string };
  onError: { context: AgentContext; error: Error };
  onPhaseChange: { context: AgentContext; from: string; to: string };
}

/**
 * Middleware interface
 */
export interface Middleware {
  /** Middleware name */
  readonly name: string;
  /** Middleware priority (lower = earlier) */
  readonly priority: number;
  
  onAgentStart?(payload: HookPayloads['onAgentStart']): Promise<void> | void;
  onAgentComplete?(payload: HookPayloads['onAgentComplete']): Promise<void> | void;
  beforeModelCall?(payload: HookPayloads['beforeModelCall']): Promise<void> | void;
  afterModelCall?(payload: HookPayloads['afterModelCall']): Promise<void> | void;
  beforeToolCall?(payload: HookPayloads['beforeToolCall']): Promise<void> | void;
  afterToolCall?(payload: HookPayloads['afterToolCall']): Promise<void> | void;
  beforeExit?(payload: HookPayloads['beforeExit']): Promise<void> | void;
  onError?(payload: HookPayloads['onError']): Promise<void> | void;
  onPhaseChange?(payload: HookPayloads['onPhaseChange']): Promise<void> | void;
}

/**
 * Middleware constructor options
 */
export interface MiddlewareOptions {
  enabled?: boolean;
  [key: string]: unknown;
}
