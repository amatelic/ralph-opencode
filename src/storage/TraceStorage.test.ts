import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { TraceStorage } from '../storage/TraceStorage.js';
import type { TraceEvent, SessionMetadata } from '../storage/types.js';
import { join } from 'path';
import { tmpdir } from 'os';
import { unlinkSync } from 'fs';

describe('TraceStorage', () => {
  let storage: TraceStorage;
  let dbPath: string;
  let sessionId: string;

  beforeEach(() => {
    // Create temporary database for each test
    dbPath = join(tmpdir(), `test-${Date.now()}.db`);
    storage = new TraceStorage(dbPath);
    sessionId = `test-session-${Date.now()}`;
  });

  afterEach(() => {
    storage.close();
    // Clean up temporary database
    try {
      unlinkSync(dbPath);
    } catch {
      // Ignore cleanup errors
    }
  });

  describe('Session Management', () => {
    it('should create a new session', () => {
      const metadata: SessionMetadata = {
        id: sessionId,
        task: 'Test task',
        startTime: Date.now(),
        status: 'running',
        model: 'kimi-k2.5',
      };

      storage.createSession(metadata);
      const retrieved = storage.getSession(sessionId);

      expect(retrieved).toBeDefined();
      expect(retrieved?.id).toBe(sessionId);
      expect(retrieved?.task).toBe('Test task');
      expect(retrieved?.status).toBe('running');
    });

    it('should complete a session', () => {
      const metadata: SessionMetadata = {
        id: sessionId,
        task: 'Test task',
        startTime: Date.now(),
        status: 'running',
        model: 'kimi-k2.5',
      };

      storage.createSession(metadata);
      storage.completeSession(sessionId, 'completed', 1000, 0.002);

      const retrieved = storage.getSession(sessionId);
      expect(retrieved?.status).toBe('completed');
      expect(retrieved?.totalTokens).toBe(1000);
      expect(retrieved?.totalCost).toBe(0.002);
      expect(retrieved?.endTime).toBeDefined();
    });

    it('should return undefined for non-existent session', () => {
      const retrieved = storage.getSession('non-existent');
      expect(retrieved).toBeUndefined();
    });
  });

  describe('Event Storage', () => {
    beforeEach(() => {
      // Create session before storing events (required for foreign key)
      storage.createSession({
        id: sessionId,
        task: 'Test task',
        startTime: Date.now(),
        status: 'running',
        model: 'test',
      });
    });

    it('should store and retrieve events', () => {
      const event: TraceEvent = {
        sessionId,
        timestamp: Date.now(),
        type: 'model_call',
        data: { prompt: 'Hello' },
      };

      const id = storage.storeEvent(event);
      expect(id).toBeGreaterThan(0);

      const events = storage.getSessionEvents(sessionId);
      expect(events).toHaveLength(1);
      expect(events[0].type).toBe('model_call');
      expect(events[0].data).toEqual({ prompt: 'Hello' });
    });

    it('should filter events by type', () => {
      storage.storeEvent({
        sessionId,
        timestamp: Date.now(),
        type: 'model_call',
        data: {},
      });

      storage.storeEvent({
        sessionId,
        timestamp: Date.now(),
        type: 'tool_call',
        data: {},
      });

      const modelEvents = storage.getSessionEvents(sessionId, 'model_call');
      expect(modelEvents).toHaveLength(1);
      expect(modelEvents[0].type).toBe('model_call');
    });

    it('should retrieve events in chronological order', () => {
      const now = Date.now();
      
      storage.storeEvent({
        sessionId,
        timestamp: now + 100,
        type: 'model_call',
        data: { order: 2 },
      });

      storage.storeEvent({
        sessionId,
        timestamp: now,
        type: 'model_call',
        data: { order: 1 },
      });

      const events = storage.getSessionEvents(sessionId);
      expect(events).toHaveLength(2);
      expect((events[0].data as { order: number }).order).toBe(1);
      expect((events[1].data as { order: number }).order).toBe(2);
    });
  });

  describe('Session Statistics', () => {
    it('should calculate session statistics', () => {
      // Create session
      storage.createSession({
        id: sessionId,
        task: 'Test',
        startTime: Date.now(),
        status: 'running',
        model: 'test',
      });

      // Add events
      storage.storeEvent({
        sessionId,
        timestamp: Date.now(),
        type: 'model_call',
        data: {},
      });

      storage.storeEvent({
        sessionId,
        timestamp: Date.now(),
        type: 'tool_call',
        data: {},
      });

      storage.storeEvent({
        sessionId,
        timestamp: Date.now(),
        type: 'error',
        data: {},
      });

      const stats = storage.getSessionStats(sessionId);
      expect(stats.totalEvents).toBe(3);
      expect(stats.modelCalls).toBe(1);
      expect(stats.toolCalls).toBe(1);
      expect(stats.errors).toBe(1);
      expect(stats.duration).toBeGreaterThanOrEqual(0);
    });
  });

  describe('Session Runtime', () => {
    it('stores and resolves resumable runtime snapshots by Ralph and backend session IDs', () => {
      storage.createSession({
        id: sessionId,
        task: 'Resume me',
        startTime: Date.now(),
        status: 'running',
        model: 'test',
      });

      storage.upsertSessionRuntime({
        sessionId,
        backendSessionId: 'ses_runtime',
        task: 'Resume me',
        phase: 'fix',
        currentSubtask: 'Repair failing test',
        verificationLabel: 'npm test',
        verificationState: 'failed',
        verificationDetail: 'npm test failed',
        activeProjectDir: 'globe-app',
        status: 'failed',
        nextAction: 'Continue session',
        resumable: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });

      expect(storage.getSessionRuntime(sessionId)?.backendSessionId).toBe('ses_runtime');
      expect(storage.getSessionRuntimeByBackendSessionId('ses_runtime')?.sessionId).toBe(sessionId);
      expect(storage.resolveSessionRuntime('ses_runtime')?.activeProjectDir).toBe('globe-app');
      expect(storage.getLatestResumableSession()?.sessionId).toBe(sessionId);
    });
  });

  describe('Multiple Sessions', () => {
    it('should handle multiple sessions independently', () => {
      const session1 = 'session-1';
      const session2 = 'session-2';

      storage.createSession({
        id: session1,
        task: 'Task 1',
        startTime: Date.now(),
        status: 'running',
        model: 'test',
      });

      storage.createSession({
        id: session2,
        task: 'Task 2',
        startTime: Date.now(),
        status: 'running',
        model: 'test',
      });

      storage.storeEvent({
        sessionId: session1,
        timestamp: Date.now(),
        type: 'model_call',
        data: {},
      });

      const events1 = storage.getSessionEvents(session1);
      const events2 = storage.getSessionEvents(session2);

      expect(events1).toHaveLength(1);
      expect(events2).toHaveLength(0);
    });
  });
});
