import Database from 'better-sqlite3';
import {
  TraceEvent,
  SessionMetadata,
  SessionRuntimeSnapshot,
  TraceEventType,
} from './types.js';
import { initializeDatabase } from './schema.js';

/**
 * Trace storage for persisting execution events
 */
export class TraceStorage {
  private db: Database.Database;
  private insertEventStmt: Database.Statement;
  private insertSessionStmt: Database.Statement;
  private updateSessionStmt: Database.Statement;
  private upsertSessionRuntimeStmt: Database.Statement;

  constructor(dbPath: string) {
    this.db = initializeDatabase(dbPath);
    
    // Prepare statements for better performance
    this.insertEventStmt = this.db.prepare(`
      INSERT INTO trace_events (session_id, timestamp, type, data, metadata)
      VALUES (?, ?, ?, ?, ?)
    `);
    
    this.insertSessionStmt = this.db.prepare(`
      INSERT OR IGNORE INTO sessions (id, task, start_time, status, model)
      VALUES (?, ?, ?, ?, ?)
    `);
    
    this.updateSessionStmt = this.db.prepare(`
      UPDATE sessions 
      SET end_time = ?, status = ?, total_tokens = ?, total_cost = ?
      WHERE id = ?
    `);

    this.upsertSessionRuntimeStmt = this.db.prepare(`
      INSERT INTO session_runtime (
        session_id,
        backend_session_id,
        task,
        phase,
        current_subtask,
        verification_label,
        verification_state,
        verification_detail,
        active_project_dir,
        workspace_violation,
        status,
        next_action,
        error,
        failure_reason,
        resumable,
        created_at,
        updated_at,
        completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET
        backend_session_id = excluded.backend_session_id,
        task = excluded.task,
        phase = excluded.phase,
        current_subtask = excluded.current_subtask,
        verification_label = excluded.verification_label,
        verification_state = excluded.verification_state,
        verification_detail = excluded.verification_detail,
        active_project_dir = excluded.active_project_dir,
        workspace_violation = excluded.workspace_violation,
        status = excluded.status,
        next_action = excluded.next_action,
        error = excluded.error,
        failure_reason = excluded.failure_reason,
        resumable = excluded.resumable,
        created_at = MIN(session_runtime.created_at, excluded.created_at),
        updated_at = excluded.updated_at,
        completed_at = excluded.completed_at
    `);
  }

  /**
   * Create a new session
   */
  createSession(metadata: SessionMetadata): void {
    this.insertSessionStmt.run(
      metadata.id,
      metadata.task,
      metadata.startTime,
      metadata.status,
      metadata.model
    );
  }

  /**
   * Update session with completion data
   */
  completeSession(
    sessionId: string,
    status: 'completed' | 'failed',
    totalTokens?: number,
    totalCost?: number
  ): void {
    this.updateSessionStmt.run(
      Date.now(),
      status,
      totalTokens ?? null,
      totalCost ?? null,
      sessionId
    );
  }

  /**
   * Store a trace event
   */
  storeEvent(event: TraceEvent): number {
    const result = this.insertEventStmt.run(
      event.sessionId,
      event.timestamp,
      event.type,
      JSON.stringify(event.data),
      event.metadata ? JSON.stringify(event.metadata) : null
    );
    return result.lastInsertRowid as number;
  }

  /**
   * Get events for a session
   */
  getSessionEvents(sessionId: string, type?: string): TraceEvent[] {
    let sql = 'SELECT * FROM trace_events WHERE session_id = ?';
    const params: (string | number)[] = [sessionId];
    
    if (type) {
      sql += ' AND type = ?';
      params.push(type);
    }
    
    sql += ' ORDER BY timestamp ASC';
    
    const rows = this.db.prepare(sql).all(...params) as Array<{
      id: number;
      session_id: string;
      timestamp: number;
      type: string;
      data: string;
      metadata: string | null;
    }>;
    
    return rows.map(row => ({
      id: row.id,
      sessionId: row.session_id,
      timestamp: row.timestamp,
      type: row.type as TraceEventType,
      data: JSON.parse(row.data),
      metadata: row.metadata ? JSON.parse(row.metadata) : undefined,
    }));
  }

  /**
   * Get session metadata
   */
  getSession(sessionId: string): SessionMetadata | undefined {
    const row = this.db
      .prepare('SELECT * FROM sessions WHERE id = ?')
      .get(sessionId) as {
      id: string;
      task: string;
      start_time: number;
      end_time: number | null;
      status: string;
      model: string;
      total_tokens: number | null;
      total_cost: number | null;
    } | undefined;
    
    if (!row) return undefined;
    
    return {
      id: row.id,
      task: row.task,
      startTime: row.start_time,
      endTime: row.end_time ?? undefined,
      status: row.status as 'running' | 'completed' | 'failed',
      model: row.model,
      totalTokens: row.total_tokens ?? undefined,
      totalCost: row.total_cost ?? undefined,
    };
  }

  /**
   * Get all sessions
   */
  getAllSessions(limit = 100): SessionMetadata[] {
    const rows = this.db
      .prepare('SELECT * FROM sessions ORDER BY start_time DESC LIMIT ?')
      .all(limit) as Array<{
      id: string;
      task: string;
      start_time: number;
      end_time: number | null;
      status: string;
      model: string;
      total_tokens: number | null;
      total_cost: number | null;
    }>;
    
    return rows.map(row => ({
      id: row.id,
      task: row.task,
      startTime: row.start_time,
      endTime: row.end_time ?? undefined,
      status: row.status as 'running' | 'completed' | 'failed',
      model: row.model,
      totalTokens: row.total_tokens ?? undefined,
      totalCost: row.total_cost ?? undefined,
    }));
  }

  /**
   * Get statistics for a session
   */
  getSessionStats(sessionId: string): {
    totalEvents: number;
    modelCalls: number;
    toolCalls: number;
    errors: number;
    duration: number;
  } {
    const stats = this.db
      .prepare(`
        SELECT 
          COUNT(*) as total_events,
          SUM(CASE WHEN type = 'model_call' THEN 1 ELSE 0 END) as model_calls,
          SUM(CASE WHEN type = 'tool_call' THEN 1 ELSE 0 END) as tool_calls,
          SUM(CASE WHEN type = 'error' THEN 1 ELSE 0 END) as errors
        FROM trace_events
        WHERE session_id = ?
      `)
      .get(sessionId) as {
      total_events: number;
      model_calls: number;
      tool_calls: number;
      errors: number;
    };
    
    const session = this.getSession(sessionId);
    const duration = session?.endTime
      ? session.endTime - session.startTime
      : Date.now() - (session?.startTime ?? Date.now());
    
    return {
      totalEvents: stats.total_events,
      modelCalls: stats.model_calls,
      toolCalls: stats.tool_calls,
      errors: stats.errors,
      duration,
    };
  }

  upsertSessionRuntime(snapshot: SessionRuntimeSnapshot): void {
    this.upsertSessionRuntimeStmt.run(
      snapshot.sessionId,
      snapshot.backendSessionId ?? null,
      snapshot.task,
      snapshot.phase,
      snapshot.currentSubtask,
      snapshot.verificationLabel ?? null,
      snapshot.verificationState,
      snapshot.verificationDetail ?? null,
      snapshot.activeProjectDir ?? null,
      snapshot.workspaceViolation ?? null,
      snapshot.status,
      snapshot.nextAction ?? null,
      snapshot.error ?? null,
      snapshot.failureReason ?? null,
      snapshot.resumable ? 1 : 0,
      snapshot.createdAt,
      snapshot.updatedAt,
      snapshot.completedAt ?? null
    );
  }

  getSessionRuntime(sessionId: string): SessionRuntimeSnapshot | undefined {
    const row = this.db
      .prepare('SELECT * FROM session_runtime WHERE session_id = ?')
      .get(sessionId) as SessionRuntimeRow | undefined;

    return row ? this.mapRuntimeRow(row) : undefined;
  }

  getSessionRuntimeByBackendSessionId(
    backendSessionId: string
  ): SessionRuntimeSnapshot | undefined {
    const row = this.db
      .prepare('SELECT * FROM session_runtime WHERE backend_session_id = ? ORDER BY updated_at DESC LIMIT 1')
      .get(backendSessionId) as SessionRuntimeRow | undefined;

    return row ? this.mapRuntimeRow(row) : undefined;
  }

  getLatestResumableSession(): SessionRuntimeSnapshot | undefined {
    const row = this.db
      .prepare(`
        SELECT *
        FROM session_runtime
        WHERE resumable = 1
        ORDER BY updated_at DESC
        LIMIT 1
      `)
      .get() as SessionRuntimeRow | undefined;

    return row ? this.mapRuntimeRow(row) : undefined;
  }

  resolveSessionRuntime(identifier?: string): SessionRuntimeSnapshot | undefined {
    if (!identifier) {
      return this.getLatestResumableSession();
    }

    return (
      this.getSessionRuntime(identifier) ??
      this.getSessionRuntimeByBackendSessionId(identifier)
    );
  }

  /**
   * Close database connection
   */
  close(): void {
    this.db.close();
  }

  private mapRuntimeRow(row: SessionRuntimeRow): SessionRuntimeSnapshot {
    return {
      sessionId: row.session_id,
      backendSessionId: row.backend_session_id ?? undefined,
      task: row.task,
      phase: row.phase,
      currentSubtask: row.current_subtask,
      verificationLabel: row.verification_label ?? undefined,
      verificationState: row.verification_state as SessionRuntimeSnapshot['verificationState'],
      verificationDetail: row.verification_detail ?? undefined,
      activeProjectDir: row.active_project_dir ?? undefined,
      workspaceViolation: row.workspace_violation ?? undefined,
      status: row.status as SessionRuntimeSnapshot['status'],
      nextAction: row.next_action ?? undefined,
      error: row.error ?? undefined,
      failureReason: row.failure_reason ?? undefined,
      resumable: row.resumable === 1,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      completedAt: row.completed_at ?? undefined,
    };
  }
}

interface SessionRuntimeRow {
  session_id: string;
  backend_session_id: string | null;
  task: string;
  phase: string;
  current_subtask: string;
  verification_label: string | null;
  verification_state: string;
  verification_detail: string | null;
  active_project_dir: string | null;
  workspace_violation: string | null;
  status: string;
  next_action: string | null;
  error: string | null;
  failure_reason: string | null;
  resumable: number;
  created_at: number;
  updated_at: number;
  completed_at: number | null;
}
