import { describe, it, expect, beforeEach } from 'vitest';
import { ModelFactory } from './ModelFactory.js';
import { KimiProvider } from './KimiProvider.js';

describe('ModelFactory', () => {
  beforeEach(() => {
    // Clear factory before each test
    ModelFactory.clear();
  });

  describe('getProvider', () => {
    it('should create Kimi provider', () => {
      const provider = ModelFactory.getProvider('kimi-k2.5');
      expect(provider).toBeDefined();
      expect(provider.name).toBe('kimi-k2.5');
    });

    it('should create Kimi provider with alias', () => {
      const provider = ModelFactory.getProvider('kimi');
      expect(provider).toBeDefined();
      expect(provider.name).toBe('kimi-k2.5');
    });

    it('should return cached provider on subsequent calls', () => {
      const provider1 = ModelFactory.getProvider('kimi-k2.5');
      const provider2 = ModelFactory.getProvider('kimi-k2.5');
      expect(provider1).toBe(provider2);
    });

    it('should throw error for unknown provider', () => {
      expect(() => ModelFactory.getProvider('unknown-model')).toThrow(
        'Unknown model provider: unknown-model'
      );
    });
  });

  describe('registerProvider', () => {
    it('should allow registering custom provider', () => {
      const customProvider = new KimiProvider();
      ModelFactory.registerProvider('custom', customProvider);

      const provider = ModelFactory.getProvider('custom');
      expect(provider).toBe(customProvider);
    });

    it('should override existing provider', () => {
      const provider1 = ModelFactory.getProvider('kimi-k2.5');
      const provider2 = new KimiProvider();
      
      ModelFactory.registerProvider('kimi-k2.5', provider2);
      
      const retrieved = ModelFactory.getProvider('kimi-k2.5');
      expect(retrieved).toBe(provider2);
      expect(retrieved).not.toBe(provider1);
    });
  });

  describe('clear', () => {
    it('should clear all cached providers', () => {
      const provider1 = ModelFactory.getProvider('kimi-k2.5');
      ModelFactory.clear();
      const provider2 = ModelFactory.getProvider('kimi-k2.5');
      
      expect(provider1).not.toBe(provider2);
    });
  });
});
