import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  loadConfig,
  saveConfig,
  initConfig,
  setConfigValue,
  resolveConfigPath,
} from './loader.js';
import { DEFAULT_CONFIG, type Config } from './types.js';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

describe('Config Loader', () => {
  let tempDir: string;
  let configPath: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'config-test-'));
    configPath = join(tempDir, '.ralph-opencode.json');
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  describe('loadConfig', () => {
    it('should return default config when no config file exists', () => {
      const config = loadConfig({ cwd: tempDir });
      
      expect(config.model.name).toBe(DEFAULT_CONFIG.model.name);
      expect(config.model.maxTokens).toBe(DEFAULT_CONFIG.model.maxTokens);
      expect(config.reasoning.planning).toBe(DEFAULT_CONFIG.reasoning.planning);
    });

    it('should merge user config with defaults', () => {
      // Create a config file with custom values
      const userConfig = {
        model: {
          name: 'custom-model',
          maxTokens: 50000,
        },
      };
      
      saveConfig(userConfig as Config, { cwd: tempDir });
      
      const config = loadConfig({ cwd: tempDir });
      
      // Custom values should override defaults
      expect(config.model.name).toBe('custom-model');
      expect(config.model.maxTokens).toBe(50000);
      
      // Default values should be preserved
      expect(config.model.temperature).toBe(DEFAULT_CONFIG.model.temperature);
      expect(config.reasoning.planning).toBe(DEFAULT_CONFIG.reasoning.planning);
    });
  });

  describe('saveConfig', () => {
    it('should save config to file', () => {
      const config: Config = {
        ...DEFAULT_CONFIG,
        model: {
          ...DEFAULT_CONFIG.model,
          name: 'test-model',
        },
      };

      saveConfig(config, { cwd: tempDir });

      expect(existsSync(configPath)).toBe(true);

      const saved = JSON.parse(readFileSync(configPath, 'utf-8'));
      expect(saved.model.name).toBe('test-model');
    });
  });

  describe('initConfig', () => {
    it('should create default config file', () => {
      initConfig({ cwd: tempDir });

      expect(existsSync(configPath)).toBe(true);

      const saved = JSON.parse(readFileSync(configPath, 'utf-8'));
      expect(saved.model.name).toBe(DEFAULT_CONFIG.model.name);
    });

    it('should not overwrite existing config', () => {
      // Create a custom config first
      const customConfig = { ...DEFAULT_CONFIG, model: { ...DEFAULT_CONFIG.model, name: 'custom' } };
      saveConfig(customConfig, { cwd: tempDir });

      // Try to init again
      initConfig({ cwd: tempDir });

      // Should preserve custom config
      const config = loadConfig({ cwd: tempDir });
      expect(config.model.name).toBe('custom');
    });
  });

  describe('explicit config paths', () => {
    it('should save and load configuration from an explicit file path', () => {
      const explicitPath = join(tempDir, 'configs', 'custom.json');
      const config = {
        ...DEFAULT_CONFIG,
        model: {
          ...DEFAULT_CONFIG.model,
          name: 'explicit-model',
        },
      };

      saveConfig(config, { configPath: explicitPath });
      const loaded = loadConfig({ configPath: explicitPath });

      expect(existsSync(explicitPath)).toBe(true);
      expect(loaded.model.name).toBe('explicit-model');
      expect(resolveConfigPath({ configPath: explicitPath })).toBe(explicitPath);
    });
  });

  describe('setConfigValue', () => {
    it('should set nested config values', () => {
      // Use a deep clone to avoid mutating the original DEFAULT_CONFIG
      const baseConfig = JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as Config;
      const config = setConfigValue(baseConfig, 'model.name', 'new-model');
      
      expect(config.model.name).toBe('new-model');
      expect(config.model.maxTokens).toBe(DEFAULT_CONFIG.model.maxTokens); // Unchanged
    });

    it('should create nested objects if they do not exist', () => {
      // Use a deep clone to avoid mutating the original DEFAULT_CONFIG
      const baseConfig = JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as Config;
      const config = setConfigValue(baseConfig, 'custom.nested.value', 123);
      
      expect((config as unknown as { custom: { nested: { value: number } } }).custom.nested.value).toBe(123);
    });
  });

  describe('DEFAULT_CONFIG', () => {
    it('should have all required sections', () => {
      // Clone DEFAULT_CONFIG to avoid modifying the original
      const config = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
      expect(config.model).toBeDefined();
      expect(config.reasoning).toBeDefined();
      expect(config.middleware).toBeDefined();
      expect(config.verification).toBeDefined();
      expect(config.opencode).toBeDefined();
      expect(config.storage).toBeDefined();
    });

    it('should have valid model configuration', () => {
      // Clone DEFAULT_CONFIG to avoid modifying the original  
      const config = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
      expect(config.model.name).toBe('kimi-k2.5');
      expect(config.model.maxTokens).toBeGreaterThan(0);
      expect(config.model.temperature).toBeGreaterThanOrEqual(0);
      expect(config.model.temperature).toBeLessThanOrEqual(1);
    });

    it('should have valid reasoning levels', () => {
      const validLevels = ['low', 'medium', 'high', 'xhigh'];
      expect(validLevels).toContain(DEFAULT_CONFIG.reasoning.planning);
      expect(validLevels).toContain(DEFAULT_CONFIG.reasoning.build);
      expect(validLevels).toContain(DEFAULT_CONFIG.reasoning.verify);
    });

    it('should have valid middleware configuration', () => {
      expect(DEFAULT_CONFIG.middleware.localContext).toBe(true);
      expect(DEFAULT_CONFIG.middleware.loopDetection.enabled).toBe(true);
      expect(DEFAULT_CONFIG.middleware.loopDetection.threshold).toBeGreaterThan(0);
      expect(DEFAULT_CONFIG.middleware.timeBudget.enabled).toBe(true);
      expect(DEFAULT_CONFIG.middleware.timeBudget.totalMinutes).toBeGreaterThan(0);
      expect(DEFAULT_CONFIG.middleware.preCompletion).toBe(true);
      expect(DEFAULT_CONFIG.middleware.traceCapture).toBe(true);
    });
  });
});
