import {
  Middleware,
  AgentContext,
  HookPayloads,
  MiddlewareHook,
} from './types.js';

/**
 * Pipeline for executing middleware
 */
export class MiddlewarePipeline {
  private middlewares: Middleware[] = [];
  private context: AgentContext;

  constructor(context: AgentContext) {
    this.context = context;
  }

  /**
   * Register a middleware
   */
  use(middleware: Middleware): void {
    this.middlewares.push(middleware);
    // Sort by priority
    this.middlewares.sort((a, b) => a.priority - b.priority);
  }

  /**
   * Register multiple middlewares
   */
  useMany(...middlewares: Middleware[]): void {
    middlewares.forEach(m => this.use(m));
  }

  /**
   * Execute a hook on all registered middlewares
   */
  async execute<K extends MiddlewareHook>(
    hook: K,
    payload: HookPayloads[K]
  ): Promise<void> {
    for (const middleware of this.middlewares) {
      const handler = middleware[hook] as
        | ((p: HookPayloads[K]) => Promise<void> | void)
        | undefined;
      
      if (handler) {
        try {
          await handler.call(middleware, payload);
        } catch (error) {
          console.error(`Error in middleware ${middleware.name}.${hook}:`, error);
          // Continue to next middleware even if one fails
        }
      }
    }
  }

  /**
   * Get current context
   */
  getContext(): AgentContext {
    return this.context;
  }

  /**
   * Update context
   */
  updateContext(updates: Partial<AgentContext>): void {
    Object.assign(this.context, updates);
  }

  /**
   * Get registered middlewares
   */
  getMiddlewares(): Middleware[] {
    return [...this.middlewares];
  }

  /**
   * Clear all middlewares
   */
  clear(): void {
    this.middlewares = [];
  }
}
