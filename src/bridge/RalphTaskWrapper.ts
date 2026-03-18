import { spawn, spawnSync, ChildProcess } from 'child_process';
import { EventEmitter } from 'events';
import { join } from 'path';
import { existsSync } from 'fs';

/**
 * Ralph task options
 */
export interface RalphTaskOptions {
  /** Task description */
  task: string;
  /** Explicit binary or script path */
  binaryPath?: string;
  /** Enable interactive mode */
  interactive?: boolean;
  /** Maximum validation attempts */
  maxAttempts?: number;
  /** Maximum tokens */
  maxTokens?: number;
  /** Enable auto-fix */
  autoFix?: boolean;
  /** Custom output directory */
  outputDir?: string;
  /** Resume from directory */
  resumeDir?: string;
  /** Resume from subtask */
  resumeFrom?: number;
  /** Enable dry run */
  dryRun?: boolean;
  /** Don't save output */
  noSave?: boolean;
  /** Additional arguments */
  additionalArgs?: string[];
}

/**
 * Ralph task events
 */
export interface RalphTaskEvents {
  stdout: (data: string) => void;
  stderr: (data: string) => void;
  progress: (data: ProgressData) => void;
  complete: (exitCode: number) => void;
  spawnError: (error: Error) => void;
}

/**
 * Progress data from ralph-task
 */
export interface ProgressData {
  phase?: string;
  subtask?: string;
  progress?: number;
  message?: string;
}

/**
 * Ralph task execution result
 */
export interface RalphTaskResult {
  exitCode: number;
  outputDir?: string;
  success: boolean;
  error?: string;
  command?: string;
  failureReason?: 'missing_binary' | 'spawn_failed' | 'process_exit';
}

interface ResolvedCommand {
  command: string;
  prefixArgs: string[];
}

/**
 * Wrapper for ralph-task.js execution
 */
export class RalphTaskWrapper extends EventEmitter {
  private process?: ChildProcess;
  private options: RalphTaskOptions;
  private outputBuffer: string[] = [];

  constructor(options: RalphTaskOptions) {
    super();
    this.options = options;
  }

  /**
   * Execute the ralph task
   */
  async execute(): Promise<RalphTaskResult> {
    return new Promise((resolve) => {
      const args = this.buildArguments();
      const resolved = RalphTaskWrapper.resolveCommand(this.options.binaryPath);
      const commandArgs = [...resolved.prefixArgs, ...args];

      if (!RalphTaskWrapper.isAvailable(this.options.binaryPath)) {
        const message = [
          `Required dependency "${resolved.command}" was not found.`,
          'Install `ralph-task` and ensure it is available on PATH,',
          'or place it in a supported local location before running `run`.',
        ].join(' ');

        resolve({
          exitCode: 1,
          success: false,
          outputDir: this.options.outputDir,
          error: message,
          command: resolved.command,
          failureReason: 'missing_binary',
        });
        return;
      }

      console.log(`🚀 Executing: ${resolved.command} ${commandArgs.join(' ')}`);

      this.process = spawn(resolved.command, commandArgs, {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: process.env,
      });

      // Handle stdout
      this.process.stdout?.on('data', (data: Buffer) => {
        const lines = data.toString().split('\n');
        for (const line of lines) {
          if (line.trim()) {
            this.outputBuffer.push(line);
            this.parseProgress(line);
            this.emit('stdout', line);
          }
        }
      });

      // Handle stderr
      this.process.stderr?.on('data', (data: Buffer) => {
        const line = data.toString().trim();
        if (line) {
          this.emit('stderr', line);
        }
      });

      // Handle completion
      this.process.on('close', (code) => {
        const result: RalphTaskResult = {
          exitCode: code ?? -1,
          success: code === 0,
          outputDir: this.options.outputDir,
          error: code === 0 ? undefined : `ralph-task exited with code ${code ?? -1}`,
          command: resolved.command,
          failureReason: code === 0 ? undefined : 'process_exit',
        };

        this.emit('complete', result.exitCode);
        resolve(result);
      });

      // Handle errors
      this.process.on('error', (error) => {
        this.emit('spawnError', error);
        resolve({
          exitCode: 1,
          success: false,
          outputDir: this.options.outputDir,
          error: `Failed to start "${resolved.command}": ${error.message}`,
          command: resolved.command,
          failureReason: 'spawn_failed',
        });
      });
    });
  }

  /**
   * Build command line arguments
   */
  private buildArguments(): string[] {
    const args: string[] = [this.options.task];

    if (this.options.interactive) {
      args.push('--interactive');
    }

    if (this.options.maxAttempts) {
      args.push('--max-attempts', this.options.maxAttempts.toString());
    }

    if (this.options.maxTokens) {
      args.push('--max-tokens', this.options.maxTokens.toString());
    }

    if (this.options.autoFix !== false) {
      args.push('--auto-fix');
    }

    if (this.options.outputDir) {
      args.push('--output-dir', this.options.outputDir);
    }

    if (this.options.resumeDir) {
      args.push('--resume-dir', this.options.resumeDir);
    }

    if (this.options.resumeFrom) {
      args.push('--resume-from', this.options.resumeFrom.toString());
    }

    if (this.options.dryRun) {
      args.push('--dry-run');
    }

    if (this.options.noSave) {
      args.push('--no-save');
    }

    if (this.options.additionalArgs) {
      args.push(...this.options.additionalArgs);
    }

    return args;
  }

  /**
   * Parse progress information from output
   */
  private parseProgress(line: string): void {
    // Try to parse progress indicators
    // Example patterns:
    // "Phase: Build (2/4)"
    // "Progress: 50%"
    // "Subtask: Implementing..."

    const progressData: ProgressData = {};

    if (line.includes('Phase:')) {
      const match = line.match(/Phase:\s*(.+?)(?:\s*\((\d+)\/(\d+)\))?/i);
      if (match) {
        progressData.phase = match[1].trim();
        if (match[2] && match[3]) {
          progressData.progress = (parseInt(match[2]) / parseInt(match[3])) * 100;
        }
      }
    }

    if (line.includes('Progress:')) {
      const match = line.match(/Progress:\s*(\d+)%/i);
      if (match) {
        progressData.progress = parseInt(match[1]);
      }
    }

    if (line.includes('Subtask:')) {
      const match = line.match(/Subtask:\s*(.+)/i);
      if (match) {
        progressData.subtask = match[1].trim();
      }
    }

    if (Object.keys(progressData).length > 0) {
      progressData.message = line;
      this.emit('progress', progressData);
    }
  }

  /**
   * Kill the running process
   */
  kill(signal: NodeJS.Signals = 'SIGTERM'): void {
    if (this.process && !this.process.killed) {
      this.process.kill(signal);
    }
  }

  /**
   * Get output buffer
   */
  getOutput(): string[] {
    return [...this.outputBuffer];
  }

  static resolveCommand(binaryPath?: string): ResolvedCommand {
    const explicitPath = binaryPath?.trim();
    const possiblePaths = explicitPath
      ? [explicitPath]
      : [
          join(process.cwd(), 'ralph-task.js'),
          join(process.cwd(), 'node_modules', '.bin', 'ralph-task'),
          '/usr/local/bin/ralph-task',
          'ralph-task',
        ];

    for (const candidate of possiblePaths) {
      if (existsSync(candidate)) {
        if (candidate.endsWith('.js') || candidate.endsWith('.mjs') || candidate.endsWith('.cjs')) {
          return {
            command: process.execPath,
            prefixArgs: [candidate],
          };
        }

        return {
          command: candidate,
          prefixArgs: [],
        };
      }
    }

    if (explicitPath) {
      return {
        command: explicitPath,
        prefixArgs: [],
      };
    }

    return {
      command: 'ralph-task',
      prefixArgs: [],
    };
  }

  static isAvailable(binaryPath?: string): boolean {
    const resolved = this.resolveCommand(binaryPath);
    const probeArgs = [...resolved.prefixArgs, '--version'];
    const result = spawnSync(resolved.command, probeArgs, {
      stdio: 'ignore',
    });
    return !result.error && result.status === 0;
  }
}

/**
 * Check if ralph-task is available
 */
export function isRalphTaskAvailable(): boolean {
  return RalphTaskWrapper.isAvailable();
}
