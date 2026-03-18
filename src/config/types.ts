/**
 * Ralph-Opencode configuration schema
 */
export interface Config {
  /** Model configuration */
  model: ModelConfig;
  /** Reasoning budget configuration */
  reasoning: ReasoningConfig;
  /** Middleware configuration */
  middleware: MiddlewareConfig;
  /** Verification settings */
  verification: VerificationConfig;
  /** Opencode integration settings */
  opencode: OpencodeConfig;
  /** Storage settings */
  storage: StorageConfig;
}

/**
 * Model configuration
 */
export interface ModelConfig {
  /** Model name/identifier */
  name: string;
  /** Maximum tokens per request */
  maxTokens: number;
  /** Temperature for generation */
  temperature: number;
  /** Default reasoning level */
  defaultReasoning: 'low' | 'medium' | 'high' | 'xhigh';
}

/**
 * Reasoning budget configuration
 */
export interface ReasoningConfig {
  /** Reasoning level for planning phase */
  planning: 'low' | 'medium' | 'high' | 'xhigh';
  /** Reasoning level for build phase */
  build: 'low' | 'medium' | 'high' | 'xhigh';
  /** Reasoning level for verification phase */
  verify: 'low' | 'medium' | 'high' | 'xhigh';
}

/**
 * Middleware configuration
 */
export interface MiddlewareConfig {
  /** Local context discovery */
  localContext: boolean;
  /** Loop detection settings */
  loopDetection: {
    enabled: boolean;
    threshold: number;
  };
  /** Time budget settings */
  timeBudget: {
    enabled: boolean;
    totalMinutes: number;
    warnings: number[];
  };
  /** Pre-completion verification */
  preCompletion: boolean;
  /** Trace capture */
  traceCapture: boolean;
}

/**
 * Verification configuration
 */
export interface VerificationConfig {
  /** Auto-run tests after build */
  autoRunTests: boolean;
  /** Test command to run */
  testCommand: string;
  /** Coverage threshold percentage */
  coverageThreshold: number;
  /** Maximum verification attempts */
  maxAttempts: number;
}

/**
 * Opencode integration configuration
 */
export interface OpencodeConfig {
  /** Enable opencode integration */
  enabled: boolean;
  /** Enable annotation handling */
  annotations: boolean;
  /** Opencode binary path (optional) */
  binaryPath?: string;
  /** Optional agent name */
  agent?: string;
  /** Optional model identifier */
  model?: string;
  /** Optional model variant/reasoning effort */
  variant?: string;
}

/**
 * Storage configuration
 */
export interface StorageConfig {
  /** Database file path */
  dbPath: string;
  /** Maximum trace retention days */
  retentionDays: number;
}

/**
 * Default configuration values
 */
export const DEFAULT_CONFIG: Config = {
  model: {
    name: 'kimi-k2.5',
    maxTokens: 20000,
    temperature: 0.7,
    defaultReasoning: 'high',
  },
  reasoning: {
    planning: 'xhigh',
    build: 'high',
    verify: 'xhigh',
  },
  middleware: {
    localContext: true,
    loopDetection: {
      enabled: true,
      threshold: 5,
    },
    timeBudget: {
      enabled: true,
      totalMinutes: 10,
      warnings: [0.5, 0.75, 0.9],
    },
    preCompletion: true,
    traceCapture: true,
  },
  verification: {
    autoRunTests: true,
    testCommand: 'npm test',
    coverageThreshold: 80,
    maxAttempts: 3,
  },
  opencode: {
    enabled: true,
    annotations: true,
  },
  storage: {
    dbPath: './.ralph-opencode/traces.db',
    retentionDays: 30,
  },
};
