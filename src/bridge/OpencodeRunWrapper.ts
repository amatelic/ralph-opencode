import { spawn, spawnSync, type ChildProcess } from 'child_process';
import { EventEmitter } from 'events';
import { existsSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';

export type OpencodeFailureReason =
  | 'missing_binary'
  | 'spawn_failed'
  | 'process_exit'
  | 'parse_failed'
  | 'workspace_boundary_violation';

export interface OpencodeJsonEvent {
  type: string;
  timestamp?: number;
  sessionID?: string;
  [key: string]: unknown;
}

export interface OpencodeRunOptions {
  task: string;
  cwd?: string;
  binaryPath?: string;
  agent?: string;
  model?: string;
  variant?: string;
  sessionId?: string;
  fork?: boolean;
}

export interface OpencodeRunResult {
  success: boolean;
  exitCode: number;
  error?: string;
  failureReason?: OpencodeFailureReason;
  command?: string;
  sessionId?: string;
  executor: 'opencode';
}

export interface OpencodeRunWrapperLike {
  execute(): Promise<OpencodeRunResult>;
  kill(signal?: NodeJS.Signals): void;
  on(event: 'stdout', listener: (line: string) => void): this;
  on(event: 'stderr', listener: (line: string) => void): this;
  on(event: 'event', listener: (event: OpencodeJsonEvent) => void): this;
  on(event: 'spawnError', listener: (error: Error) => void): this;
  on(event: 'complete', listener: (result: OpencodeRunResult) => void): this;
}

interface ResolvedCommand {
  command: string;
  prefixArgs: string[];
}

export class OpencodeRunWrapper extends EventEmitter implements OpencodeRunWrapperLike {
  private readonly options: OpencodeRunOptions;
  private process?: ChildProcess;
  private stdoutBuffer = '';
  private stderrBuffer = '';

  constructor(options: OpencodeRunOptions) {
    super();
    this.options = {
      cwd: process.cwd(),
      ...options,
    };
  }

  async execute(): Promise<OpencodeRunResult> {
    return new Promise((resolve) => {
      const resolved = OpencodeRunWrapper.resolveCommand(this.options.binaryPath);

      if (!OpencodeRunWrapper.isAvailable(this.options.binaryPath)) {
        const message = [
          `Required dependency "${resolved.command}" was not found.`,
          'Install `opencode` and ensure it is available on PATH,',
          'or place it in a supported local location before running `run`.',
        ].join(' ');

        const result: OpencodeRunResult = {
          success: false,
          exitCode: 1,
          error: message,
          command: resolved.command,
          failureReason: 'missing_binary',
          executor: 'opencode',
        };

        this.emit('complete', result);
        resolve(result);
        return;
      }

      const args = [...resolved.prefixArgs, ...this.buildArguments()];
      this.process = spawn(resolved.command, args, {
        cwd: this.options.cwd,
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      let settled = false;
      let sessionId: string | undefined;
      let parseFailure: string | undefined;
      let eventFailure: string | undefined;
      const handleStdoutLine = (line: string): void => {
        if (!line.trim()) {
          return;
        }

        const trimmed = line.trim();

        if (trimmed.startsWith('{')) {
          try {
            const event = JSON.parse(trimmed) as OpencodeJsonEvent;
            sessionId = event.sessionID ?? sessionId;
            if (event.type === 'error') {
              eventFailure = this.extractEventError(event) ?? 'opencode reported an error';
            }
            this.emit('event', event);
          } catch (error) {
            const failure = error instanceof Error ? error : new Error(String(error));
            parseFailure = `Failed to parse opencode JSON output: ${failure.message}`;
            this.emit('spawnError', failure);
            this.kill();
          }
          return;
        }

        this.emit('stdout', line);
      };
      const handleStderrLine = (line: string): void => {
        if (line.trim()) {
          this.emit('stderr', line);
        }
      };

      const resolveOnce = (result: OpencodeRunResult): void => {
        if (settled) {
          return;
        }
        settled = true;
        this.emit('complete', result);
        resolve(result);
      };

      this.process.stdout?.on('data', (chunk: Buffer) => {
        this.stdoutBuffer += chunk.toString();
        const lines = this.drainLines('stdout');

        for (const line of lines) {
          handleStdoutLine(line);
        }
      });

      this.process.stderr?.on('data', (chunk: Buffer) => {
        this.stderrBuffer += chunk.toString();
        const lines = this.drainLines('stderr');

        for (const line of lines) {
          handleStderrLine(line);
        }
      });

      this.process.on('close', (code) => {
        this.flushRemainder('stdout', handleStdoutLine);
        this.flushRemainder('stderr', handleStderrLine);

        const exitCode = eventFailure && (code ?? 0) === 0 ? 1 : (code ?? 1);
        resolveOnce({
          success: exitCode === 0 && !parseFailure && !eventFailure,
          exitCode,
          error: parseFailure ?? eventFailure ?? (exitCode === 0 ? undefined : `opencode exited with code ${exitCode}`),
          command: resolved.command,
          sessionId,
          failureReason: parseFailure ? 'parse_failed' : exitCode === 0 ? undefined : 'process_exit',
          executor: 'opencode',
        });
      });

      this.process.on('error', (error) => {
        this.emit('spawnError', error);
        resolveOnce({
          success: false,
          exitCode: 1,
          error: `Failed to start "${resolved.command}": ${error.message}`,
          command: resolved.command,
          sessionId,
          failureReason: 'spawn_failed',
          executor: 'opencode',
        });
      });
    });
  }

  kill(signal: NodeJS.Signals = 'SIGTERM'): void {
    if (this.process && !this.process.killed) {
      this.process.kill(signal);
    }
  }

  private buildArguments(): string[] {
    const args = ['run', '--format', 'json', '--dir', this.options.cwd ?? process.cwd()];

    if (this.options.sessionId) {
      args.push('--session', this.options.sessionId);
    }

    if (this.options.fork) {
      args.push('--fork');
    }

    if (this.options.agent) {
      args.push('--agent', this.options.agent);
    }

    if (this.options.model) {
      args.push('--model', this.options.model);
    }

    if (this.options.variant) {
      args.push('--variant', this.options.variant);
    }

    if (this.options.task.trim()) {
      args.push(this.options.task);
    }
    return args;
  }

  private drainLines(stream: 'stdout' | 'stderr'): string[] {
    const buffer = stream === 'stdout' ? this.stdoutBuffer : this.stderrBuffer;
    const parts = buffer.split(/\r?\n/);
    const remainder = parts.pop() ?? '';

    if (stream === 'stdout') {
      this.stdoutBuffer = remainder;
    } else {
      this.stderrBuffer = remainder;
    }

    return parts;
  }

  private flushRemainder(stream: 'stdout' | 'stderr', emit: (line: string) => void): void {
    const remainder = stream === 'stdout' ? this.stdoutBuffer : this.stderrBuffer;
    if (!remainder.trim()) {
      return;
    }

    if (stream === 'stdout') {
      this.stdoutBuffer = '';
    } else {
      this.stderrBuffer = '';
    }

    emit(remainder);
  }

  private extractEventError(event: OpencodeJsonEvent): string | undefined {
    if (typeof event.message === 'string' && event.message) {
      return event.message;
    }

    if (typeof event.error === 'object' && event.error !== null) {
      const error = event.error as { data?: { message?: string }; name?: string };
      return error.data?.message ?? error.name;
    }

    return undefined;
  }

  static resolveCommand(binaryPath?: string): ResolvedCommand {
    const explicitPath = binaryPath?.trim();
    const possiblePaths = explicitPath
      ? [explicitPath]
      : [
          join(process.cwd(), 'opencode'),
          join(process.cwd(), 'node_modules', '.bin', 'opencode'),
          join(homedir(), '.opencode', 'bin', 'opencode'),
          '/usr/local/bin/opencode',
          'opencode',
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
      command: 'opencode',
      prefixArgs: [],
    };
  }

  static isAvailable(binaryPath?: string): boolean {
    const resolved = this.resolveCommand(binaryPath);
    const result = spawnSync(resolved.command, [...resolved.prefixArgs, '--version'], {
      stdio: 'ignore',
    });
    return !result.error && result.status === 0;
  }
}
