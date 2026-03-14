import { spawn, ChildProcess } from 'child_process';
import { EventEmitter } from 'events';
import { join } from 'path';

/**
 * Ralph task options
 */
export interface RalphTaskOptions {
  /** Task description */
  task: string;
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
  error: (error: Error) => void;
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
    return new Promise((resolve, reject) => {
      const args = this.buildArguments();
      
      // Find ralph-task.js path
      // Try common locations
      const possiblePaths = [
        join(process.cwd(), 'ralph-task.js'),
        join(process.cwd(), 'node_modules', '.bin', 'ralph-task'),
        '/usr/local/bin/ralph-task',
        'ralph-task',
      ];

      let ralphPath = 'ralph-task';
      for (const path of possiblePaths) {
        try {
          // Simple check if file exists
          const { existsSync } = require('fs');
          if (existsSync(path)) {
            ralphPath = path;
            break;
          }
        } catch {
          // Continue to next path
        }
      }

      console.log(`🚀 Executing: ${ralphPath} ${args.join(' ')}`);

      this.process = spawn('node', [ralphPath, ...args], {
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
        };

        this.emit('complete', result.exitCode);
        resolve(result);
      });

      // Handle errors
      this.process.on('error', (error) => {
        this.emit('error', error);
        reject(error);
      });
    });
  }

  /**
   * Build command line arguments
   */
  private buildArguments(): string[] {
    const args: string[] = [`"${this.options.task}"`];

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
}

/**
 * Check if ralph-task is available
 */
export function isRalphTaskAvailable(): boolean {
  try {
    const { execSync } = require('child_process');
    execSync('which ralph-task || which ralph-task.js || ls ralph-task.js 2>/dev/null', {
      stdio: 'ignore',
    });
    return true;
  } catch {
    return false;
  }
}
