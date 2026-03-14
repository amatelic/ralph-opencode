import { ModelProvider } from './types.js';
import { KimiProvider } from './KimiProvider.js';

/**
 * Factory for creating model providers
 */
export class ModelFactory {
  private static providers: Map<string, ModelProvider> = new Map();

  /**
   * Get or create a model provider
   */
  static getProvider(name: string): ModelProvider {
    if (!this.providers.has(name)) {
      const provider = this.createProvider(name);
      this.providers.set(name, provider);
    }
    return this.providers.get(name)!;
  }

  /**
   * Create a new provider instance
   */
  private static createProvider(name: string): ModelProvider {
    switch (name) {
      case 'kimi-k2.5':
      case 'kimi':
        return new KimiProvider();
      default:
        throw new Error(`Unknown model provider: ${name}`);
    }
  }

  /**
   * Register a custom provider
   */
  static registerProvider(name: string, provider: ModelProvider): void {
    this.providers.set(name, provider);
  }

  /**
   * Clear all cached providers
   */
  static clear(): void {
    this.providers.clear();
  }
}
