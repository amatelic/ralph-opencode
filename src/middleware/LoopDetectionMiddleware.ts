import { BaseMiddleware } from './base.js';
import { HookPayloads } from './types.js';

/**
 * Tracks file edit statistics
 */
interface FileEditStats {
  editCount: number;
  lastEditTime: number;
  consecutiveEdits: number;
  warningIssued: boolean;
}

/**
 * Loop detection configuration
 */
interface LoopDetectionConfig {
  /** Threshold for warning (default: 5) */
  warningThreshold: number;
  /** Threshold for critical warning (default: 10) */
  criticalThreshold: number;
  /** Time window for consecutive edits in ms (default: 60000 = 1 min) */
  timeWindow: number;
  /** Whether to inject warnings */
  injectWarnings: boolean;
}

/**
 * LoopDetectionMiddleware prevents "doom loops" where agents get stuck
 * making small variations to the same broken approach.
 * 
 * This is a heuristic for current model limitations. Future models
 * may not need this guardrail, but today it helps agents recover
 * from myopic behavior.
 * 
 * Based on harness engineering principles:
 * - Agents can be myopic once they've decided on a plan
 * - Small variations on broken approaches don't help
 * - After N edits to same file, suggest reconsidering approach
 * - Track consecutive edits within time window
 */
export class LoopDetectionMiddleware extends BaseMiddleware {
  private fileEditStats: Map<string, Map<string, FileEditStats>> = new Map();
  private config: LoopDetectionConfig;
  private loopDetections: Array<{
    sessionId: string;
    file: string;
    editCount: number;
    timestamp: number;
    type: 'warning' | 'critical';
  }> = [];

  constructor(config?: Partial<LoopDetectionConfig>) {
    super('LoopDetection', 30); // Run after PreCompletion (20)
    
    this.config = {
      warningThreshold: 5,
      criticalThreshold: 10,
      timeWindow: 60000, // 1 minute
      injectWarnings: true,
      ...config,
    };
  }

  async onAgentStart(payload: HookPayloads['onAgentStart']): Promise<void> {
    // Initialize tracking for this session
    this.fileEditStats.set(payload.context.sessionId, new Map());
  }

  async beforeToolCall(payload: HookPayloads['beforeToolCall']): Promise<void> {
    // Track file edits
    if (this.isFileEditTool(payload.toolName)) {
      const filePath = this.extractFilePath(payload.toolName, payload.args);
      
      if (filePath) {
        this.trackFileEdit(payload.context.sessionId, filePath);
        this.checkForLoop(payload.context.sessionId, filePath, payload.context);
      }
    }
  }

  async onAgentComplete(payload: HookPayloads['onAgentComplete']): Promise<void> {
    // Cleanup tracking for this session
    this.fileEditStats.delete(payload.context.sessionId);
  }

  /**
   * Check if a tool is a file editing tool
   */
  private isFileEditTool(toolName: string): boolean {
    const editTools = [
      'editFile',
      'writeFile',
      'updateFile',
      'replaceInFile',
      'appendFile',
      'applyDiff',
      'Edits',
    ];
    
    return editTools.some(tool => 
      toolName.toLowerCase().includes(tool.toLowerCase())
    );
  }

  /**
   * Extract file path from tool arguments
   */
  private extractFilePath(
    _toolName: string,
    args: Record<string, unknown>
  ): string | null {
    // Common argument names for file paths
    const pathKeys = ['path', 'filePath', 'file', 'target', 'source'];
    
    for (const key of pathKeys) {
      if (typeof args[key] === 'string') {
        return args[key] as string;
      }
    }
    
    // Try to find any string that looks like a file path
    for (const [, value] of Object.entries(args)) {
      if (typeof value === 'string' && (value.includes('/') || value.includes('\\'))) {
        return value;
      }
    }
    
    return null;
  }

  /**
   * Track a file edit
   */
  private trackFileEdit(sessionId: string, filePath: string): void {
    const sessionStats = this.fileEditStats.get(sessionId);
    if (!sessionStats) return;

    const now = Date.now();
    let stats = sessionStats.get(filePath);

    if (!stats) {
      stats = {
        editCount: 0,
        lastEditTime: 0,
        consecutiveEdits: 0,
        warningIssued: false,
      };
      sessionStats.set(filePath, stats);
    }

    // Check if this is a consecutive edit (within time window)
    if (now - stats.lastEditTime < this.config.timeWindow) {
      stats.consecutiveEdits++;
    } else {
      // Reset consecutive counter if outside time window
      stats.consecutiveEdits = 1;
      stats.warningIssued = false; // Reset warning flag
    }

    stats.editCount++;
    stats.lastEditTime = now;
  }

  /**
   * Check if a loop is detected
   */
  private checkForLoop(
    sessionId: string,
    filePath: string,
    context: HookPayloads['beforeToolCall']['context']
  ): void {
    const sessionStats = this.fileEditStats.get(sessionId);
    if (!sessionStats) return;

    const stats = sessionStats.get(filePath);
    if (!stats) return;

    // Check for warning threshold
    if (stats.consecutiveEdits >= this.config.warningThreshold && !stats.warningIssued) {
      this.issueWarning(sessionId, filePath, stats, context, 'warning');
      stats.warningIssued = true;
    }

    // Check for critical threshold
    if (stats.consecutiveEdits >= this.config.criticalThreshold) {
      this.issueWarning(sessionId, filePath, stats, context, 'critical');
    }
  }

  /**
   * Issue a loop warning
   */
  private issueWarning(
    sessionId: string,
    filePath: string,
    stats: FileEditStats,
    context: HookPayloads['beforeToolCall']['context'],
    type: 'warning' | 'critical'
  ): void {
    // Log the detection
    this.loopDetections.push({
      sessionId,
      file: filePath,
      editCount: stats.consecutiveEdits,
      timestamp: Date.now(),
      type,
    });

    console.log(`\n${type === 'critical' ? '🚨' : '⚠️'}  LOOP DETECTION: ${type.toUpperCase()}`);
    console.log(`   File: ${filePath}`);
    console.log(`   Consecutive edits: ${stats.consecutiveEdits}`);
    
    if (this.config.injectWarnings) {
      const message = this.generateWarningMessage(filePath, stats, type);
      
      // Inject warning into context
      const existingWarnings = context.data.get('loopWarnings') as string[] || [];
      existingWarnings.push(message);
      context.data.set('loopWarnings', existingWarnings);
      
      console.log(`\n📝 INJECTION: ${type === 'critical' ? 'Strong' : 'Gentle'} warning added to context\n`);
    }
  }

  /**
   * Generate warning message
   */
  private generateWarningMessage(
    filePath: string,
    stats: FileEditStats,
    type: 'warning' | 'critical'
  ): string {
    if (type === 'critical') {
      return `
🚨 CRITICAL LOOP DETECTED!

You have made ${stats.consecutiveEdits} consecutive edits to: ${filePath}

This strongly suggests you are stuck in a "doom loop" - making small variations
on an approach that isn't working.

STOP AND RECONSIDER:
1. Step back from the current file
2. Re-read the original task specification
3. Check if you're solving the right problem
4. Consider a completely different approach
5. Look at error messages objectively - what are they really telling you?

Possible causes:
- Misunderstanding the requirements
- Fundamental design flaw
- Chasing a red herring error
- Not seeing the forest for the trees

Take a deep breath and reconsider your entire approach.
`;
    }

    return `
⚠️  Potential Loop Detected

You have edited ${filePath} ${stats.consecutiveEdits} times in quick succession.

Consider:
- Are these edits actually fixing the issue?
- Could there be a different root cause?
- Should you verify your understanding of the task?
- Might a different approach work better?

Small variations on the same broken approach rarely succeed.
`;
  }

  /**
   * Get loop detection statistics
   */
  getLoopDetections(sessionId?: string): typeof this.loopDetections {
    if (sessionId) {
      return this.loopDetections.filter(d => d.sessionId === sessionId);
    }
    return [...this.loopDetections];
  }

  /**
   * Get file edit statistics for a session
   */
  getFileStats(sessionId: string): Map<string, FileEditStats> | undefined {
    const stats = this.fileEditStats.get(sessionId);
    if (!stats) return undefined;
    
    // Return a copy to prevent external mutation
    const copy = new Map<string, FileEditStats>();
    stats.forEach((value, key) => {
      copy.set(key, { ...value });
    });
    return copy;
  }

  /**
   * Update configuration
   */
  updateConfig(config: Partial<LoopDetectionConfig>): void {
    this.config = { ...this.config, ...config };
  }

  /**
   * Get current configuration
   */
  getConfig(): LoopDetectionConfig {
    return { ...this.config };
  }
}
