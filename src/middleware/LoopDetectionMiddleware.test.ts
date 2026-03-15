import { describe, it, expect, beforeEach, vi } from 'vitest';
import { LoopDetectionMiddleware } from './LoopDetectionMiddleware.js';
import { AgentContext, HookPayloads } from './types.js';

describe('LoopDetectionMiddleware', () => {
  let middleware: LoopDetectionMiddleware;
  let mockContext: AgentContext;
  const sessionId = 'test-session';

  beforeEach(() => {
    middleware = new LoopDetectionMiddleware({
      warningThreshold: 3,
      criticalThreshold: 5,
      timeWindow: 60000,
      injectWarnings: true,
    });

    mockContext = {
      sessionId,
      task: 'Test task',
      phase: 'build',
      startTime: Date.now(),
      toolCalls: [],
      modelCalls: [],
      data: new Map(),
    };

    // Initialize the session
    middleware.onAgentStart?.({ context: mockContext });
  });

  describe('File Edit Tracking', () => {
    it('should track file edits', () => {
      // Simulate 3 edits to the same file
      for (let i = 0; i < 3; i++) {
        middleware.beforeToolCall?.({
          context: mockContext,
          toolName: 'editFile',
          args: { path: '/test/file.ts' },
        });
      }

      const stats = middleware.getFileStats(sessionId);
      expect(stats?.get('/test/file.ts')?.editCount).toBe(3);
    });

    it('should detect different file edit tools', () => {
      const editTools = ['editFile', 'writeFile', 'updateFile', 'applyDiff'];

      for (const tool of editTools) {
        middleware.beforeToolCall?.({
          context: mockContext,
          toolName: tool,
          args: { path: `/test/${tool}.ts` },
        });

        const stats = middleware.getFileStats(sessionId);
        expect(stats?.get(`/test/${tool}.ts`)).toBeDefined();
      }
    });

    it('should track consecutive edits', () => {
      // Simulate edits within time window
      for (let i = 0; i < 4; i++) {
        middleware.beforeToolCall?.({
          context: mockContext,
          toolName: 'editFile',
          args: { path: '/test/file.ts' },
        });
      }

      const stats = middleware.getFileStats(sessionId);
      expect(stats?.get('/test/file.ts')?.consecutiveEdits).toBe(4);
    });
  });

  describe('Warning Threshold', () => {
    it('should issue warning at threshold', () => {
      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      // Simulate 3 edits (threshold)
      for (let i = 0; i < 3; i++) {
        middleware.beforeToolCall?.({
          context: mockContext,
          toolName: 'editFile',
          args: { path: '/test/file.ts' },
        });
      }

      expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('LOOP DETECTION'));
      consoleSpy.mockRestore();
    });

    it('should not issue warning before threshold', () => {
      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      // Simulate 2 edits (below threshold)
      for (let i = 0; i < 2; i++) {
        middleware.beforeToolCall?.({
          context: mockContext,
          toolName: 'editFile',
          args: { path: '/test/file.ts' },
        });
      }

      expect(consoleSpy).not.toHaveBeenCalledWith(expect.stringContaining('LOOP DETECTION'));
      consoleSpy.mockRestore();
    });
  });

  describe('Critical Threshold', () => {
    it('should issue critical warning at critical threshold', () => {
      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      // Simulate 5 edits (critical threshold)
      for (let i = 0; i < 5; i++) {
        middleware.beforeToolCall?.({
          context: mockContext,
          toolName: 'editFile',
          args: { path: '/test/file.ts' },
        });
      }

      expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('CRITICAL'));
      consoleSpy.mockRestore();
    });
  });

  describe('Context Injection', () => {
    it('should inject warnings into context', () => {
      // Simulate 3 edits
      for (let i = 0; i < 3; i++) {
        middleware.beforeToolCall?.({
          context: mockContext,
          toolName: 'editFile',
          args: { path: '/test/file.ts' },
        });
      }

      const warnings = mockContext.data.get('loopWarnings') as string[];
      expect(warnings).toBeDefined();
      expect(warnings.length).toBeGreaterThan(0);
      expect(warnings[0]).toContain('Loop Detected');
    });
  });

  describe('Loop Detections Tracking', () => {
    it('should track loop detections', () => {
      // Simulate 3 edits
      for (let i = 0; i < 3; i++) {
        middleware.beforeToolCall?.({
          context: mockContext,
          toolName: 'editFile',
          args: { path: '/test/file.ts' },
        });
      }

      const detections = middleware.getLoopDetections(sessionId);
      expect(detections).toHaveLength(1);
      expect(detections[0].file).toBe('/test/file.ts');
      expect(detections[0].editCount).toBe(3);
      expect(detections[0].type).toBe('warning');
    });
  });

  describe('Configuration', () => {
    it('should allow updating configuration', () => {
      middleware.updateConfig({ warningThreshold: 2 });
      const config = middleware.getConfig();
      expect(config.warningThreshold).toBe(2);
      expect(config.criticalThreshold).toBe(5); // Unchanged
    });
  });

  describe('File Path Extraction', () => {
    it('should extract file path from various argument names', () => {
      const pathArgs = [
        { path: '/test/path.ts' },
        { filePath: '/test/filePath.ts' },
        { file: '/test/file.ts' },
        { target: '/test/target.ts' },
        { source: '/test/source.ts' },
      ];

      for (const args of pathArgs) {
        const key = Object.keys(args)[0] as keyof typeof args;
        const pathValue = args[key] as string;
        middleware.beforeToolCall?.({
          context: mockContext,
          toolName: 'editFile',
          args,
        });

        const stats = middleware.getFileStats(sessionId);
        expect(stats?.get(pathValue)).toBeDefined();
      }
    });
  });
});
