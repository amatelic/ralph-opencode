import { BaseMiddleware } from './base.js';
import { HookPayloads, AgentContext } from './types.js';

/**
 * Time budget configuration
 */
interface TimeBudgetConfig {
  /** Total time budget in milliseconds (default: 10 minutes) */
  totalBudget: number;
  /** Warning thresholds as ratios (default: [0.5, 0.75, 0.9]) */
  warningThresholds: number[];
  /** Whether to inject time warnings */
  injectWarnings: boolean;
  /** Minimum time between warnings in ms (default: 60000) */
  minWarningInterval: number;
}

/**
 * Time warning that was issued
 */
interface TimeWarning {
  threshold: number;
  timestamp: number;
  remainingTime: number;
  message: string;
}

/**
 * Time budget tracking for a session
 */
interface SessionTimeBudget {
  startTime: number;
  lastWarningTime: number;
  warningsIssued: TimeWarning[];
  phases: Map<string, number>; // phase -> start time
}

/**
 * TimeBudgetMiddleware injects time budget warnings to help agents
 * work within time constraints.
 * 
 * Agents are famously bad at time estimation, so this heuristic helps
 * nudge them to finish work and shift to verification.
 * 
 * Based on harness engineering principles:
 * - Real world coding usually doesn't have strict time limits
 * - But without time awareness, agents won't work within bounds
 * - Time warnings nudge agents to shift from build to verify phase
 * - Prevents last-minute rushes and incomplete work
 */
export class TimeBudgetMiddleware extends BaseMiddleware {
  private sessionBudgets: Map<string, SessionTimeBudget> = new Map();
  private config: TimeBudgetConfig;

  constructor(config?: Partial<TimeBudgetConfig>) {
    super('TimeBudget', 40); // Run after LoopDetection (30)

    this.config = {
      totalBudget: 10 * 60 * 1000, // 10 minutes
      warningThresholds: [0.5, 0.75, 0.9],
      injectWarnings: true,
      minWarningInterval: 60000, // 1 minute
      ...config,
    };
  }

  async onAgentStart(payload: HookPayloads['onAgentStart']): Promise<void> {
    const sessionId = payload.context.sessionId;
    const now = Date.now();

    // Initialize time budget tracking
    this.sessionBudgets.set(sessionId, {
      startTime: now,
      lastWarningTime: 0,
      warningsIssued: [],
      phases: new Map(),
    });

    // Record start of planning phase
    this.recordPhaseStart(sessionId, 'planning', now);

    console.log(`⏱️  Time budget: ${this.formatDuration(this.config.totalBudget)}`);
  }

  async onPhaseChange(payload: HookPayloads['onPhaseChange']): Promise<void> {
    const sessionId = payload.context.sessionId;
    const budget = this.sessionBudgets.get(sessionId);
    
    if (!budget) return;

    const now = Date.now();

    // Record end of previous phase
    if (budget.phases.has(payload.from)) {
      const phaseStart = budget.phases.get(payload.from)!;
      const phaseDuration = now - phaseStart;
      console.log(`📊 Phase "${payload.from}" completed in ${this.formatDuration(phaseDuration)}`);
    }

    // Record start of new phase
    this.recordPhaseStart(sessionId, payload.to, now);

    // Check time budget on phase changes
    this.checkTimeBudget(sessionId, payload.context, now);
  }

  async beforeToolCall(payload: HookPayloads['beforeToolCall']): Promise<void> {
    // Periodically check time budget (every tool call)
    const sessionId = payload.context.sessionId;
    this.checkTimeBudget(sessionId, payload.context, Date.now());
  }

  async beforeExit(payload: HookPayloads['beforeExit']): Promise<void> {
    const sessionId = payload.context.sessionId;
    const budget = this.sessionBudgets.get(sessionId);
    
    if (!budget) return;

    const now = Date.now();
    const elapsed = now - budget.startTime;
    const remaining = this.config.totalBudget - elapsed;

    console.log(`\n⏱️  SESSION TIME SUMMARY`);
    console.log(`   Total time: ${this.formatDuration(elapsed)}`);
    console.log(`   Budget: ${this.formatDuration(this.config.totalBudget)}`);
    console.log(`   Remaining: ${this.formatDuration(Math.max(0, remaining))}`);
    console.log(`   Warnings issued: ${budget.warningsIssued.length}`);

    // Report phase timings
    console.log(`\n   Phase breakdown:`);
    budget.phases.forEach((startTime, phase) => {
      console.log(`     ${phase}: ${this.formatDuration(now - startTime)}`);
    });
  }

  async onAgentComplete(payload: HookPayloads['onAgentComplete']): Promise<void> {
    // Cleanup
    this.sessionBudgets.delete(payload.context.sessionId);
  }

  /**
   * Record the start of a phase
   */
  private recordPhaseStart(sessionId: string, phase: string, timestamp: number): void {
    const budget = this.sessionBudgets.get(sessionId);
    if (budget) {
      budget.phases.set(phase, timestamp);
    }
  }

  /**
   * Check if time budget warnings should be issued
   */
  private checkTimeBudget(
    sessionId: string,
    context: AgentContext,
    now: number
  ): void {
    const budget = this.sessionBudgets.get(sessionId);
    if (!budget) return;

    // Don't check too frequently
    if (now - budget.lastWarningTime < this.config.minWarningInterval) {
      return;
    }

    const elapsed = now - budget.startTime;
    const remaining = this.config.totalBudget - elapsed;
    const ratio = elapsed / this.config.totalBudget;

    // Find the highest threshold we've crossed that we haven't warned about
    for (const threshold of this.config.warningThresholds) {
      if (ratio >= threshold && !this.hasWarningForThreshold(budget, threshold)) {
        this.issueWarning(sessionId, context, threshold, elapsed, remaining, now);
        budget.lastWarningTime = now;
        break; // Only issue one warning at a time
      }
    }
  }

  /**
   * Check if a warning has already been issued for a threshold
   */
  private hasWarningForThreshold(budget: SessionTimeBudget, threshold: number): boolean {
    return budget.warningsIssued.some(w => w.threshold === threshold);
  }

  /**
   * Issue a time budget warning
   */
  private issueWarning(
    sessionId: string,
    context: AgentContext,
    threshold: number,
    elapsed: number,
    remaining: number,
    now: number
  ): void {
    const budget = this.sessionBudgets.get(sessionId);
    if (!budget) return;

    const message = this.generateWarningMessage(threshold, elapsed, remaining, context);
    
    const warning: TimeWarning = {
      threshold,
      timestamp: now,
      remainingTime: remaining,
      message,
    };

    budget.warningsIssued.push(warning);

    console.log(`\n⚠️  TIME BUDGET WARNING: ${Math.round(threshold * 100)}% elapsed`);
    console.log(`   Elapsed: ${this.formatDuration(elapsed)}`);
    console.log(`   Remaining: ${this.formatDuration(remaining)}`);
    
    if (this.config.injectWarnings) {
      // Inject warning into context
      const existingWarnings = context.data.get('timeWarnings') as string[] || [];
      existingWarnings.push(message);
      context.data.set('timeWarnings', existingWarnings);
      
      console.log(`📝 Time warning injected into context`);
    }
  }

  /**
   * Generate warning message based on threshold
   */
  private generateWarningMessage(
    threshold: number,
    elapsed: number,
    remaining: number,
    context: AgentContext
  ): string {
    const currentPhase = context.phase || 'unknown';

    if (threshold >= 0.9) {
      return `
🚨 CRITICAL TIME WARNING

You have used ${Math.round(threshold * 100)}% of your time budget!
Elapsed: ${this.formatDuration(elapsed)}
Remaining: ${this.formatDuration(remaining)}
Current phase: ${currentPhase}

URGENT: You should be in verification phase by now!

If you're still building:
1. Wrap up your current changes quickly
2. Shift immediately to verification
3. Run tests to check what works
4. Submit what you have if tests pass

Don't try to implement new features now - focus on making
what you have work correctly.
`;
    }

    if (threshold >= 0.75) {
      return `
⚠️  TIME WARNING: 75% elapsed

Elapsed: ${this.formatDuration(elapsed)}
Remaining: ${this.formatDuration(remaining)}
Current phase: ${currentPhase}

You should be transitioning to verification soon.

Recommended:
- Finish current implementation task
- Begin writing/running tests
- Verify against specification
- Plan for submission

Avoid starting major new work at this point.
`;
    }

    // 50% warning
    return `
⏱️  Time Check: 50% elapsed

Elapsed: ${this.formatDuration(elapsed)}
Remaining: ${this.formatDuration(remaining)}
Current phase: ${currentPhase}

Halfway through your time budget.

Consider:
- Are you on track to finish on time?
- Should you simplify your approach?
- Have you left enough time for verification?

Good time to verify you're solving the right problem.
`;
  }



  /**
   * Get time budget statistics for a session
   */
  getSessionStats(sessionId: string): {
    elapsed: number;
    remaining: number;
    ratio: number;
    warningsIssued: number;
    phaseBreakdown: Record<string, number>;
  } | undefined {
    const budget = this.sessionBudgets.get(sessionId);
    if (!budget) return undefined;

    const now = Date.now();
    const elapsed = now - budget.startTime;
    const remaining = Math.max(0, this.config.totalBudget - elapsed);
    const ratio = elapsed / this.config.totalBudget;

    const phaseBreakdown: Record<string, number> = {};
    budget.phases.forEach((startTime, phase) => {
      phaseBreakdown[phase] = now - startTime;
    });

    return {
      elapsed,
      remaining,
      ratio,
      warningsIssued: budget.warningsIssued.length,
      phaseBreakdown,
    };
  }

  /**
   * Update configuration
   */
  updateConfig(config: Partial<TimeBudgetConfig>): void {
    this.config = { ...this.config, ...config };
  }

  /**
   * Get current configuration
   */
  getConfig(): TimeBudgetConfig {
    return { ...this.config };
  }
}
