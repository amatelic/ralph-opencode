import Database from 'better-sqlite3';
import { TraceEvent, SessionMetadata, TraceEventType } from './types.js';
import { initializeDatabase } from './schema.js';

/**
 * Trace storage for persisting execution events
 */
export class TraceStorage {
  private db: Database.Database;
  private insertEventStmt: Database.Statement;
  private insertSessionStmt: Database.Statement;
  private updateSessionStmt: Database.Statement;

  constructor(dbPath: string) {
    this.db = initializeDatabase(dbPath);
    
    // Prepare statements for better performance
    this.insertEventStmt = this.db.prepare(`
      INSERT INTO trace_events (session_id, timestamp, type, data, metadata)
      VALUES (?, ?, ?, ?, ?)
    `);
    
    this.insertSessionStmt = this.db.prepare(`
      INSERT INTO sessions (id, task, start_time, status, model)
      VALUES (?, ?, ?, ?, ?)
    `);
    
    this.updateSessionStmt = this.db.prepare(`
      UPDATE sessions 
      SET end_time = ?, status = ?, total_tokens = ?, total_cost = ?
      WHERE id = ?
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

  /**
   * Close database connection
   */
  close(): void {
    this.db.close();
  }
}
