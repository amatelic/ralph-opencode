import { BaseMiddleware } from './base.js';
import { HookPayloads } from './types.js';
import { TraceStorage, TraceEvent, SessionMetadata } from '../storage/index.js';

/**
 * Trace capture configuration
 */
interface TraceCaptureConfig {
  /** Storage instance */
  storage: TraceStorage;
  /** Whether to capture stdout/stderr */
  captureOutput: boolean;
  /** Whether to generate summary on complete */
  generateSummary: boolean;
  /** Minimum event level to capture */
  minLevel: 'debug' | 'info' | 'warn' | 'error';
}

/**
 * TraceCaptureMiddleware captures all execution events
 * and stores them in SQLite for later analysis.
 * 
 * This enables:
 * - Post-hoc debugging of agent behavior
 * - Performance analysis (tokens, latency, cost)
 * - Pattern identification across runs
 * - LangSmith-compatible export
 * - Automated harness improvement
 * 
 * Based on harness engineering principles:
 * - Traces allow self-evaluation and debugging
 * - Important to debug tooling and reasoning together
 * - Aggregate feedback for harness improvements
 */
export class TraceCaptureMiddleware extends BaseMiddleware {
  private config: TraceCaptureConfig;
  private sessionMetadata: Map<string, SessionMetadata> = new Map();
  private tokenUsage: Map<string, { prompt: number; completion: number; total: number }> = new Map();

  constructor(storage: TraceStorage, config?: Partial<Omit<TraceCaptureConfig, 'storage'>>) {
    super('TraceCapture', 5); // Run early (low priority) to capture everything

    this.config = {
      storage,
      captureOutput: true,
      generateSummary: true,
      minLevel: 'info',
      ...config,
    };
  }

  async onAgentStart(payload: HookPayloads['onAgentStart']): Promise<void> {
    const sessionId = payload.context.sessionId;
    const now = Date.now();

    // Create session metadata
    const metadata: SessionMetadata = {
      id: sessionId,
      task: payload.context.task,
      startTime: now,
      status: 'running',
      model: 'kimi-k2.5', // TODO: Get from config
    };

    this.sessionMetadata.set(sessionId, metadata);
    this.tokenUsage.set(sessionId, { prompt: 0, completion: 0, total: 0 });

    // Store session in database
    this.config.storage.createSession(metadata);

    // Log session start event
    this.logEvent(sessionId, 'task_start', {
      task: payload.context.task,
      phase: payload.context.phase,
      timestamp: now,
    });

    console.log(`📊 Trace capture started for session: ${sessionId}`);
  }

  async beforeModelCall(payload: HookPayloads['beforeModelCall']): Promise<void> {
    this.logEvent(payload.context.sessionId, 'model_call', {
      prompt: payload.prompt,
      timestamp: Date.now(),
    });
  }

  async afterModelCall(payload: HookPayloads['afterModelCall']): Promise<void> {
    const sessionId = payload.context.sessionId;
    
    // Update token usage
    const usage = this.tokenUsage.get(sessionId);
    if (usage) {
      // Estimate tokens if not provided
      const promptTokens = payload.tokens || Math.ceil(payload.response.length / 4);
      const completionTokens = Math.ceil(payload.response.length / 4);
      
      usage.prompt += promptTokens;
      usage.completion += completionTokens;
      usage.total += promptTokens + completionTokens;
    }

    this.logEvent(sessionId, 'model_response', {
      response: payload.response.substring(0, 1000), // Truncate for storage
      tokens: payload.tokens,
      latency: payload.context.data.get('modelLatency'),
      timestamp: Date.now(),
    });
  }

  async beforeToolCall(payload: HookPayloads['beforeToolCall']): Promise<void> {
    this.logEvent(payload.context.sessionId, 'tool_call', {
      toolName: payload.toolName,
      arguments: payload.args,
      timestamp: Date.now(),
    });
  }

  async afterToolCall(payload: HookPayloads['afterToolCall']): Promise<void> {
    const responseSummary = this.summarizeResponse(payload.response);
    
    this.logEvent(payload.context.sessionId, 'tool_response', {
      toolName: payload.toolName,
      response: responseSummary,
      success: !this.isErrorResponse(payload.response),
      timestamp: Date.now(),
    });
  }

  async onPhaseChange(payload: HookPayloads['onPhaseChange']): Promise<void> {
    this.logEvent(payload.context.sessionId, 'phase_change', {
      from: payload.from,
      to: payload.to,
      timestamp: Date.now(),
    });
  }

  async onError(payload: HookPayloads['onError']): Promise<void> {
    this.logEvent(payload.context.sessionId, 'error', {
      error: payload.error.message,
      stack: payload.error.stack,
      timestamp: Date.now(),
    });
  }

  async beforeExit(payload: HookPayloads['beforeExit']): Promise<void> {
    this.logEvent(payload.context.sessionId, 'task_complete', {
      reason: payload.reason,
      timestamp: Date.now(),
    });
  }

  async onAgentComplete(payload: HookPayloads['onAgentComplete']): Promise<void> {
    const sessionId = payload.context.sessionId;
    const metadata = this.sessionMetadata.get(sessionId);
    const usage = this.tokenUsage.get(sessionId);

    if (metadata) {
      // Update session status
      metadata.status = payload.success ? 'completed' : 'failed';
      metadata.endTime = Date.now();
      
      if (usage) {
        metadata.totalTokens = usage.total;
        // Rough cost estimate: $0.002 per 1K tokens
        metadata.totalCost = (usage.total / 1000) * 0.002;
      }

      // Update in database
      this.config.storage.completeSession(
        sessionId,
        metadata.status,
        metadata.totalTokens,
        metadata.totalCost
      );

      if (this.config.generateSummary) {
        this.generateSummary(sessionId);
      }
    }

    // Cleanup
    this.sessionMetadata.delete(sessionId);
    this.tokenUsage.delete(sessionId);

    console.log(`📊 Trace capture complete for session: ${sessionId}`);
  }

  /**
   * Log an event to storage
   */
  private logEvent(
    sessionId: string,
    type: TraceEvent['type'],
    data: TraceEvent['data']
  ): void {
    const event: TraceEvent = {
      sessionId,
      timestamp: Date.now(),
      type,
      data,
    };

    this.config.storage.storeEvent(event);
  }

  /**
   * Summarize a response for storage (to avoid storing huge objects)
   */
  private summarizeResponse(response: unknown): unknown {
    if (response === null || response === undefined) {
      return response;
    }

    if (typeof response === 'string') {
      // Truncate long strings
      if (response.length > 1000) {
        return response.substring(0, 1000) + '... [truncated]';
      }
      return response;
    }

    if (typeof response === 'object') {
      // Summarize objects
      const summary: Record<string, unknown> = {};
      
      for (const [key, value] of Object.entries(response as Record<string, unknown>)) {
        if (typeof value === 'string' && value.length > 500) {
          summary[key] = value.substring(0, 500) + '... [truncated]';
        } else if (Array.isArray(value) && value.length > 10) {
          summary[key] = value.slice(0, 10);
          summary[`${key}_count`] = value.length;
        } else {
          summary[key] = value;
        }
      }
      
      return summary;
    }

    return response;
  }

  /**
   * Check if a response indicates an error
   */
  private isErrorResponse(response: unknown): boolean {
    if (response === null || response === undefined) {
      return false;
    }

    if (typeof response === 'object') {
      const obj = response as Record<string, unknown>;
      return !!(
        obj.error ||
        obj.success === false ||
        (typeof obj.status === 'number' && obj.status >= 400)
      );
    }

    return false;
  }

  /**
   * Generate execution summary
   */
  private generateSummary(sessionId: string): void {
    const stats = this.config.storage.getSessionStats(sessionId);
    const metadata = this.sessionMetadata.get(sessionId);

    if (!metadata) return;

    console.log(`\n📊 EXECUTION SUMMARY`);
    console.log(`   Session: ${sessionId}`);
    console.log(`   Task: ${metadata.task}`);
    console.log(`   Status: ${metadata.status}`);
    console.log(`   Duration: ${this.formatDuration(
      (metadata.endTime || Date.now()) - metadata.startTime
    )}`);
    
    if (stats) {
      console.log(`   Events: ${stats.totalEvents}`);
      console.log(`   Model calls: ${stats.modelCalls}`);
      console.log(`   Tool calls: ${stats.toolCalls}`);
      console.log(`   Errors: ${stats.errors}`);
    }

    if (metadata.totalTokens) {
      console.log(`   Tokens: ${metadata.totalTokens}`);
      console.log(`   Cost: $${metadata.totalCost?.toFixed(4)}`);
    }
  }

  /**
   * Export traces in LangSmith-compatible format
   */
  exportToLangSmith(sessionId: string): object {
    const events = this.config.storage.getSessionEvents(sessionId);
    const metadata = this.sessionMetadata.get(sessionId);

    // Group events into runs
    const runs: object[] = [];
    let currentRun: {
      id: string;
      start_time: number;
      end_time?: number;
      inputs: Record<string, unknown>;
      outputs?: Record<string, unknown>;
      error?: string;
      events: object[];
    } | null = null;

    for (const event of events) {
      if (event.type === 'model_call') {
        // Start new run
        if (currentRun) {
          currentRun.end_time = event.timestamp;
          runs.push(currentRun);
        }
        
        currentRun = {
          id: `${sessionId}-${event.timestamp}`,
          start_time: event.timestamp,
          inputs: event.data as Record<string, unknown>,
          events: [],
        };
      } else if (currentRun) {
        currentRun.events.push({
          type: event.type,
          timestamp: event.timestamp,
          data: event.data,
        });

        if (event.type === 'model_response') {
          currentRun.outputs = event.data as Record<string, unknown>;
        } else if (event.type === 'error') {
          currentRun.error = (event.data as { error?: string }).error;
        }
      }
    }

    // Close last run
    if (currentRun) {
      currentRun.end_time = Date.now();
      runs.push(currentRun);
    }

    return {
      project_name: 'ralph-opencode',
      session_id: sessionId,
      start_time: metadata?.startTime,
      end_time: metadata?.endTime,
      runs,
    };
  }

  /**
   * Get session metadata
   */
  getSessionMetadata(sessionId: string): SessionMetadata | undefined {
    const metadata = this.sessionMetadata.get(sessionId);
    return metadata ? { ...metadata } : undefined;
  }

  /**
   * Get token usage for a session
   */
  getTokenUsage(sessionId: string): { prompt: number; completion: number; total: number } | undefined {
    const usage = this.tokenUsage.get(sessionId);
    return usage ? { ...usage } : undefined;
  }
}
