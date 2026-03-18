import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'fs';
import { join, dirname, resolve, isAbsolute } from 'path';
import { homedir } from 'os';
import { Config, DEFAULT_CONFIG } from './types.js';

/**
 * Configuration file name
 */
const CONFIG_FILENAME = '.ralph-opencode.json';

export interface ConfigLocationOptions {
  cwd?: string;
  configPath?: string;
}

function normalizeOptions(options: ConfigLocationOptions = {}): Required<Pick<ConfigLocationOptions, 'cwd'>> &
  Pick<ConfigLocationOptions, 'configPath'> {
  return {
    cwd: options.cwd ?? process.cwd(),
    configPath: options.configPath,
  };
}

export function resolveConfigPath(options: ConfigLocationOptions = {}): string {
  const normalized = normalizeOptions(options);
  if (!normalized.configPath) {
    return join(normalized.cwd, CONFIG_FILENAME);
  }

  return isAbsolute(normalized.configPath)
    ? normalized.configPath
    : resolve(normalized.cwd, normalized.configPath);
}

export function resolveProjectPath(targetPath: string, options: ConfigLocationOptions = {}): string {
  if (isAbsolute(targetPath)) {
    return targetPath;
  }

  const normalized = normalizeOptions(options);
  const baseDir = normalized.configPath
    ? dirname(resolveConfigPath(normalized))
    : normalized.cwd;

  return resolve(baseDir, targetPath);
}

/**
 * Load configuration from file or return defaults
 */
export function loadConfig(options: ConfigLocationOptions = {}): Config {
  const normalized = normalizeOptions(options);

  if (normalized.configPath) {
    const explicitPath = resolveConfigPath(normalized);
    if (existsSync(explicitPath)) {
      return mergeConfig(DEFAULT_CONFIG, parseConfigFile(explicitPath));
    }
    return mergeConfig(DEFAULT_CONFIG, {});
  }

  // Try to load from current directory
  const localPath = join(normalized.cwd, CONFIG_FILENAME);
  if (existsSync(localPath)) {
    return mergeConfig(DEFAULT_CONFIG, parseConfigFile(localPath));
  }

  // Try to load from home directory
  const homePath = join(homedir(), CONFIG_FILENAME);
  if (existsSync(homePath)) {
    return mergeConfig(DEFAULT_CONFIG, parseConfigFile(homePath));
  }

  // Return default config
  return DEFAULT_CONFIG;
}

/**
 * Parse configuration file
 */
function parseConfigFile(path: string): Partial<Config> {
  try {
    const content = readFileSync(path, 'utf-8');
    return JSON.parse(content) as Partial<Config>;
  } catch (error) {
    console.warn(`Warning: Failed to parse config file at ${path}:`, error);
    return {};
  }
}

/**
 * Merge user config with defaults
 */
function mergeConfig(defaults: Config, user: Partial<Config>): Config {
  return {
    model: { ...defaults.model, ...user.model },
    reasoning: { ...defaults.reasoning, ...user.reasoning },
    middleware: {
      ...defaults.middleware,
      ...user.middleware,
      loopDetection: {
        ...defaults.middleware.loopDetection,
        ...user.middleware?.loopDetection,
      },
      timeBudget: {
        ...defaults.middleware.timeBudget,
        ...user.middleware?.timeBudget,
      },
    },
    verification: { ...defaults.verification, ...user.verification },
    opencode: { ...defaults.opencode, ...user.opencode },
    storage: { ...defaults.storage, ...user.storage },
  };
}

/**
 * Save configuration to file
 */
export function saveConfig(config: Config, options: ConfigLocationOptions = {}): void {
  const configPath = resolveConfigPath(options);
  const configDir = dirname(configPath);
  
  // Ensure directory exists
  if (!existsSync(configDir)) {
    mkdirSync(configDir, { recursive: true });
  }
  
  writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf-8');
}

/**
 * Initialize default configuration file
 */
export function initConfig(options: ConfigLocationOptions = {}): void {
  const configPath = resolveConfigPath(options);
  
  if (existsSync(configPath)) {
    console.log(`Configuration file already exists at ${configPath}`);
    return;
  }
  
  saveConfig(DEFAULT_CONFIG, options);
  console.log(`Created configuration file at ${configPath}`);
}

/**
 * Get configuration value with dot notation
 */
export function getConfigValue<T>(config: Config, path: string): T | undefined {
  const keys = path.split('.');
  let value: unknown = config;
  
  for (const key of keys) {
    if (value === null || typeof value !== 'object') {
      return undefined;
    }
    value = (value as Record<string, unknown>)[key];
  }
  
  return value as T | undefined;
}

/**
 * Set configuration value with dot notation
 */
export function setConfigValue<T>(
  config: Config,
  path: string,
  value: T
): Config {
  const keys = path.split('.');
  const newConfig = { ...config };
  let current: Record<string, unknown> = newConfig;
  
  for (let i = 0; i < keys.length - 1; i++) {
    const key = keys[i];
    if (!(key in current) || typeof current[key] !== 'object') {
      current[key] = {};
    }
    current = current[key] as Record<string, unknown>;
  }
  
  current[keys[keys.length - 1]] = value;
  return newConfig as Config;
}
