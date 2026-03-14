import { spawn, ChildProcess } from 'child_process';
import { EventEmitter } from 'events';

/**
 * Opencode annotation/feedback
 */
export interface OpencodeAnnotation {
  id: string;
  file?: string;
  line?: number;
  message: string;
  type: 'suggestion' | 'warning' | 'error' | 'question';
  timestamp: number;
}

/**
 * Opencode bridge options
 */
export interface OpencodeBridgeOptions {
  /** Binary path (optional, defaults to 'opencode') */
  binaryPath?: string;
  /** Enable annotation handling */
  enableAnnotations?: boolean;
  /** Working directory */
  cwd?: string;
}

/**
 * Opencode bridge events
 */
export interface OpencodeBridgeEvents {
  stdout: (data: string) => void;
  stderr: (data: string) => void;
  annotation: (annotation: OpencodeAnnotation) => void;
  connected: () => void;
  disconnected: (code: number) => void;
  error: (error: Error) => void;
}

/**
 * Bi-directional bridge to opencode
 */
export class OpencodeBridge extends EventEmitter {
  private process?: ChildProcess;
  private options: OpencodeBridgeOptions;
  private annotations: OpencodeAnnotation[] = [];
  private connected = false;

  constructor(options: OpencodeBridgeOptions = {}) {
    super();
    this.options = {
      binaryPath: 'opencode',
      enableAnnotations: true,
      cwd: process.cwd(),
      ...options,
    };
  }

  /**
   * Connect to opencode
   */
  connect(args: string[] = []): void {
    if (this.process) {
      throw new Error('Already connected to opencode');
    }

    const binary = this.options.binaryPath || 'opencode';

    this.process = spawn(binary, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      cwd: this.options.cwd,
      env: {
        ...process.env,
        // Enable machine-readable output if supported
        OPCODE_JSON: '1',
      },
    });

    this.connected = true;
    this.emit('connected');

    // Handle stdout
    this.process.stdout?.on('data', (data: Buffer) => {
      const lines = data.toString().split('\n');
      for (const line of lines) {
        if (line.trim()) {
          this.parseOutput(line);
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

    // Handle disconnection
    this.process.on('close', (code) => {
      this.connected = false;
      this.emit('disconnected', code ?? 0);
    });

    // Handle errors
    this.process.on('error', (error) => {
      this.emit('error', error);
    });
  }

  /**
   * Send feedback/response to opencode
   */
  sendFeedback(message: string): void {
    if (!this.process?.stdin?.writable) {
      throw new Error('Not connected to opencode');
    }

    this.process.stdin.write(message + '\n');
  }

  /**
   * Open a file in opencode
   */
  openFile(filePath: string, line?: number): void {
    const args = line !== undefined ? [`${filePath}:${line}`] : [filePath];
    this.connect(args);
  }

  /**
   * Parse output for annotations and events
   */
  private parseOutput(line: string): void {
    // Try to parse JSON output (if OPCODE_JSON is supported)
    if (line.startsWith('{')) {
      try {
        const data = JSON.parse(line);
        
        if (data.type === 'annotation' && this.options.enableAnnotations) {
          const annotation: OpencodeAnnotation = {
            id: data.id || `ann-${Date.now()}`,
            file: data.file,
            line: data.line,
            message: data.message,
            type: data.annotationType || 'suggestion',
            timestamp: Date.now(),
          };
          
          this.annotations.push(annotation);
          this.emit('annotation', annotation);
        }
      } catch {
        // Not valid JSON, treat as regular output
      }
    }

    // Parse text-based annotations (fallback)
    if (this.options.enableAnnotations) {
      // Look for patterns like:
      // [ANNOTATION] file.ts:10 suggestion: Consider using const
      const match = line.match(/\[ANNOTATION\]\s*(.+?):(\d+)\s+(\w+):\s*(.+)/i);
      if (match) {
        const annotation: OpencodeAnnotation = {
          id: `ann-${Date.now()}`,
          file: match[1],
          line: parseInt(match[2]),
          type: match[3] as OpencodeAnnotation['type'],
          message: match[4],
          timestamp: Date.now(),
        };
        
        this.annotations.push(annotation);
        this.emit('annotation', annotation);
      }
    }
  }

  /**
   * Get all annotations
   */
  getAnnotations(): OpencodeAnnotation[] {
    return [...this.annotations];
  }

  /**
   * Get annotations for a file
   */
  getAnnotationsForFile(file: string): OpencodeAnnotation[] {
    return this.annotations.filter(ann => ann.file === file);
  }

  /**
   * Check if connected
   */
  isConnected(): boolean {
    return this.connected;
  }

  /**
   * Disconnect from opencode
   */
  disconnect(): void {
    if (this.process && !this.process.killed) {
      this.process.kill('SIGTERM');
    }
  }

  /**
   * Check if opencode is available
   */
  static isAvailable(binaryPath = 'opencode'): boolean {
    try {
      const { execSync } = require('child_process');
      execSync(`${binaryPath} --version`, { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  }
}
