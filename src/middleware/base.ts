import { Middleware, MiddlewareOptions } from './types.js';

/**
 * Base middleware class with common functionality
 */
export abstract class BaseMiddleware implements Middleware {
  readonly name: string;
  readonly priority: number;
  protected options: MiddlewareOptions;
  protected enabled: boolean;

  constructor(
    name: string,
    priority: number = 100,
    options: MiddlewareOptions = {}
  ) {
    this.name = name;
    this.priority = priority;
    this.options = options;
    this.enabled = options.enabled !== false;
  }

  /**
   * Check if middleware is enabled
   */
  isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * Enable middleware
   */
  enable(): void {
    this.enabled = true;
  }

  /**
   * Disable middleware
   */
  disable(): void {
    this.enabled = false;
  }

  /**
   * Get option value
   */
  protected getOption<T>(key: string, defaultValue: T): T {
    return (this.options[key] as T) ?? defaultValue;
  }

  /**
   * Set option value
   */
  protected setOption<T>(key: string, value: T): void {
    this.options[key] = value;
  }

  /**
   * Helper to get current timestamp
   */
  protected now(): number {
    return Date.now();
  }

  /**
   * Helper to format duration
   */
  protected formatDuration(ms: number): string {
    if (ms < 1000) return `${ms}ms`;
    if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
    return `${(ms / 60000).toFixed(1)}m`;
  }
}
