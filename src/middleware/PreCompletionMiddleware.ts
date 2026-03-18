import { BaseMiddleware } from './base.js';
import { HookPayloads, AgentContext } from './types.js';

/**
 * Tracks verification status for a session
 */
interface VerificationStatus {
  planningDone: boolean;
  buildDone: boolean;
  verifyDone: boolean;
  testsRun: boolean;
  lastVerificationTime?: number;
}

/**
 * PreCompletionMiddleware forces agents to verify their work before exiting.
 * 
 * This implements the "Ralph Wiggum Loop" pattern where the middleware
 * intercepts exit attempts and reminds the agent to verify against the
 * task specification, not just their own code.
 * 
 * Based on harness engineering principles:
 * - Agents often write code and immediately think it's correct
 * - Testing provides objective signal to hill-climb against
 * - Verification should compare against task spec, not just re-read code
 */
export class PreCompletionMiddleware extends BaseMiddleware {
  private verificationStatus: Map<string, VerificationStatus> = new Map();
  
  constructor() {
    super('PreCompletion', 20); // Run after LocalContext (10) but before others
  }

  async onAgentStart(payload: HookPayloads['onAgentStart']): Promise<void> {
    // Initialize verification tracking for this session
    const sessionId = payload.context.sessionId;
    this.verificationStatus.set(sessionId, {
      planningDone: false,
      buildDone: false,
      verifyDone: false,
      testsRun: false,
    });

    // Inject verification guidance into system context
    const guidance = this.generateVerificationGuidance();
    payload.context.data.set('verificationGuidance', guidance);
  }

  async beforeToolCall(payload: HookPayloads['beforeToolCall']): Promise<void> {
    // Track when tests are run
    if (payload.toolName === 'runTests' || payload.toolName === 'test') {
      const sessionId = payload.context.sessionId;
      const status = this.verificationStatus.get(sessionId);
      if (status) {
        status.testsRun = true;
        status.lastVerificationTime = Date.now();
      }
    }
  }

  async onPhaseChange(payload: HookPayloads['onPhaseChange']): Promise<void> {
    // Track phase completions
    const sessionId = payload.context.sessionId;
    const status = this.verificationStatus.get(sessionId);
    
    if (!status) return;

    switch (payload.from) {
      case 'planning':
        status.planningDone = true;
        break;
      case 'build':
      case 'fix':
        status.buildDone = true;
        break;
      case 'verify':
        status.verifyDone = true;
        status.lastVerificationTime = Date.now();
        break;
    }

    switch (payload.to) {
      case 'build':
      case 'fix':
        status.buildDone = true;
        break;
      case 'verify':
        status.verifyDone = true;
        status.lastVerificationTime = Date.now();
        break;
      case 'complete':
        status.planningDone = true;
        status.buildDone = true;
        status.verifyDone = status.verifyDone || !!payload.context.data.get('testsRun');
        break;
    }
  }

  async beforeExit(payload: HookPayloads['beforeExit']): Promise<void> {
    const sessionId = payload.context.sessionId;
    const status = this.verificationStatus.get(sessionId);
    
    if (!status) return;

    const testsRun = payload.context.data.get('testsRun');
    if (typeof testsRun === 'boolean') {
      status.testsRun = status.testsRun || testsRun;
    }

    const lastVerificationTime = payload.context.data.get('lastVerificationTime');
    if (typeof lastVerificationTime === 'number') {
      status.lastVerificationTime = lastVerificationTime;
    }

    if (payload.context.phase !== 'planning') {
      status.planningDone = true;
    }

    if (['build', 'fix', 'verify', 'complete'].includes(payload.context.phase)) {
      status.buildDone = true;
    }

    if (['verify', 'complete'].includes(payload.context.phase) && status.testsRun) {
      status.verifyDone = true;
    }

    // Check if verification was completed
    if (!this.isVerificationComplete(status)) {
      console.log('\n⚠️  VERIFICATION CHECKLIST NOT COMPLETE');
      console.log(this.generateChecklist(status));
      console.log('\n📝 INJECTION: Reminding agent to verify...\n');

      // Inject reminder into context
      const reminder = this.generateVerificationReminder(payload.context);
      payload.context.data.set('verificationReminder', reminder);

      // Log the intervention
      payload.context.data.set('preCompletionIntervention', {
        timestamp: Date.now(),
        reason: 'incomplete_verification',
        status: { ...status },
      });

      // Note: In a real implementation, we might:
      // 1. Extend the session timeout
      // 2. Force a model call with the reminder
      // 3. Prevent exit until verification is complete
      // For now, we log the intervention and inject the reminder
    } else {
      console.log('✅ Verification checklist complete - allowing exit');
    }
  }

  /**
   * Check if verification is complete
   */
  private isVerificationComplete(status: VerificationStatus): boolean {
    // Must have completed all phases
    if (!status.planningDone || !status.buildDone || !status.verifyDone) {
      return false;
    }

    // Must have run tests
    if (!status.testsRun) {
      return false;
    }

    // Verification should be recent (within last 5 minutes)
    if (status.lastVerificationTime) {
      const fiveMinutes = 5 * 60 * 1000;
      if (Date.now() - status.lastVerificationTime > fiveMinutes) {
        return false;
      }
    }

    return true;
  }

  /**
   * Generate verification guidance for system prompt
   */
  private generateVerificationGuidance(): string {
    return `
## VERIFICATION PROTOCOL

Before completing any task, you MUST follow the Build-Verify-Fix cycle:

1. **PLANNING**: Read task, scan codebase, build plan
   - Understand the task specification completely
   - Identify verification criteria
   
2. **BUILD**: Implement with verification in mind
   - Write tests if they don't exist
   - Test happy paths AND edge cases
   - Ensure code is testable
   
3. **VERIFY**: Run tests, read output, compare to spec
   - Run: npm test (or equivalent)
   - Read the FULL test output
   - Compare against what was asked (not your code)
   - Check file paths match specification exactly
   
4. **FIX**: Analyze errors, revisit spec, fix issues
   - If tests fail, analyze the errors
   - Go back to the original specification
   - Make targeted fixes
   - Re-run tests
   - Repeat until tests pass

**CRITICAL**: Do not declare a task complete without running verification tests.
Your work will be measured against programmatic tests similar to code review.
`;
  }

  /**
   * Generate checklist for display
   */
  private generateChecklist(status: VerificationStatus): string {
    const items = [
      `Planning phase: ${status.planningDone ? '✅' : '❌'}`,
      `Build phase: ${status.buildDone ? '✅' : '❌'}`,
      `Verify phase: ${status.verifyDone ? '✅' : '❌'}`,
      `Tests run: ${status.testsRun ? '✅' : '❌'}`,
    ];

    if (status.lastVerificationTime) {
      const minutesAgo = Math.round((Date.now() - status.lastVerificationTime) / 60000);
      items.push(`Last verification: ${minutesAgo} minutes ago`);
    } else {
      items.push(`Last verification: Never`);
    }

    return items.map(item => `  ${item}`).join('\n');
  }

  /**
   * Generate verification reminder message
   */
  private generateVerificationReminder(context: AgentContext): string {
    const task = context.task;
    
    return `
⚠️ WAIT! You are attempting to exit but verification is incomplete.

Task: "${task}"

Before completing, you MUST:
1. Run the test suite: npm test
2. Read the FULL output carefully
3. Compare results against the task specification
4. Fix any failures
5. Verify edge cases are handled

Remember:
- Test against the spec, not your assumptions
- Check file paths match exactly
- Verify both happy paths and edge cases
- Don't just re-read your code - run the tests

The test results are your objective signal. Use them to hill-climb to a correct solution.

Press Enter to continue with verification, or Ctrl+C to force exit (not recommended).
`;
  }

  async onAgentComplete(payload: HookPayloads['onAgentComplete']): Promise<void> {
    // Cleanup verification status
    this.verificationStatus.delete(payload.context.sessionId);
  }
}
