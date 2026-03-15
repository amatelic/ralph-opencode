import { describe, it, expect, beforeEach, vi } from 'vitest';
import { MiddlewarePipeline } from './pipeline.js';
import { BaseMiddleware } from './base.js';
import { AgentContext, HookPayloads, Middleware } from './types.js';

// Concrete implementation for testing
class TestMiddleware extends BaseMiddleware implements Middleware {
  constructor(name: string, priority: number = 100) {
    super(name, priority);
  }
}

describe('MiddlewarePipeline', () => {
  let pipeline: MiddlewarePipeline;
  let context: AgentContext;
  const sessionId = 'test-session';

  beforeEach(() => {
    context = {
      sessionId,
      task: 'Test task',
      phase: 'planning',
      startTime: Date.now(),
      toolCalls: [],
      modelCalls: [],
      data: new Map(),
    };
    pipeline = new MiddlewarePipeline(context);
  });

  describe('Middleware Registration', () => {
    it('should register a middleware', () => {
      const middleware = new TestMiddleware('TestMiddleware', 100);
      pipeline.use(middleware);

      const middlewares = pipeline.getMiddlewares();
      expect(middlewares).toHaveLength(1);
      expect(middlewares[0].name).toBe('TestMiddleware');
    });

    it('should register multiple middlewares', () => {
      const m1 = new TestMiddleware('Middleware1', 100);
      const m2 = new TestMiddleware('Middleware2', 50);
      
      pipeline.useMany(m1, m2);

      const middlewares = pipeline.getMiddlewares();
      expect(middlewares).toHaveLength(2);
    });

    it('should sort middlewares by priority', () => {
      const highPriority = new TestMiddleware('High', 10);
      const lowPriority = new TestMiddleware('Low', 100);
      const midPriority = new TestMiddleware('Mid', 50);

      pipeline.useMany(lowPriority, highPriority, midPriority);

      const middlewares = pipeline.getMiddlewares();
      expect(middlewares[0].name).toBe('High');
      expect(middlewares[1].name).toBe('Mid');
      expect(middlewares[2].name).toBe('Low');
    });
  });

  describe('Hook Execution', () => {
    it('should execute onAgentStart hooks', async () => {
      const mockStart = vi.fn();
      
      class TestMiddleware extends BaseMiddleware {
        constructor() {
          super('Test', 100);
        }
        
        async onAgentStart(payload: HookPayloads['onAgentStart']): Promise<void> {
          mockStart(payload);
        }
      }

      pipeline.use(new TestMiddleware());
      await pipeline.execute('onAgentStart', { context });

      expect(mockStart).toHaveBeenCalledTimes(1);
      expect(mockStart).toHaveBeenCalledWith({ context });
    });

    it('should execute multiple middleware hooks', async () => {
      const calls: string[] = [];
      
      class Middleware1 extends BaseMiddleware {
        constructor() {
          super('M1', 100);
        }
        
        async onAgentStart(): Promise<void> {
          calls.push('M1');
        }
      }

      class Middleware2 extends BaseMiddleware {
        constructor() {
          super('M2', 100);
        }
        
        async onAgentStart(): Promise<void> {
          calls.push('M2');
        }
      }

      pipeline.useMany(new Middleware1(), new Middleware2());
      await pipeline.execute('onAgentStart', { context });

      expect(calls).toEqual(['M1', 'M2']);
    });

    it('should continue execution even if one middleware fails', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const calls: string[] = [];
      
      class FailingMiddleware extends BaseMiddleware {
        constructor() {
          super('Failing', 100);
        }
        
        async onAgentStart(): Promise<void> {
          throw new Error('Test error');
        }
      }

      class SuccessMiddleware extends BaseMiddleware {
        constructor() {
          super('Success', 100);
        }
        
        async onAgentStart(): Promise<void> {
          calls.push('Success');
        }
      }

      pipeline.useMany(new FailingMiddleware(), new SuccessMiddleware());
      await pipeline.execute('onAgentStart', { context });

      expect(calls).toEqual(['Success']); // Should still execute Success
      expect(consoleSpy).toHaveBeenCalled();
      consoleSpy.mockRestore();
    });

    it('should execute different hook types', async () => {
      const hooks: string[] = [];
      
      class TestMiddleware extends BaseMiddleware {
        constructor() {
          super('Test', 100);
        }
        
        async onAgentStart(): Promise<void> {
          hooks.push('onAgentStart');
        }
        
        async beforeModelCall(): Promise<void> {
          hooks.push('beforeModelCall');
        }
        
        async onAgentComplete(): Promise<void> {
          hooks.push('onAgentComplete');
        }
      }

      pipeline.use(new TestMiddleware());
      
      await pipeline.execute('onAgentStart', { context });
      await pipeline.execute('beforeModelCall', { context, prompt: 'test' });
      await pipeline.execute('onAgentComplete', { context, success: true });

      expect(hooks).toEqual(['onAgentStart', 'beforeModelCall', 'onAgentComplete']);
    });
  });

  describe('Context Management', () => {
    it('should return current context', () => {
      const ctx = pipeline.getContext();
      expect(ctx.sessionId).toBe(sessionId);
      expect(ctx.task).toBe('Test task');
    });

    it('should update context', () => {
      pipeline.updateContext({ phase: 'build' });
      
      const ctx = pipeline.getContext();
      expect(ctx.phase).toBe('build');
    });
  });

  describe('Clear', () => {
    it('should clear all middlewares', () => {
      pipeline.use(new TestMiddleware('Test', 100));
      expect(pipeline.getMiddlewares()).toHaveLength(1);

      pipeline.clear();
      expect(pipeline.getMiddlewares()).toHaveLength(0);
    });
  });
});
