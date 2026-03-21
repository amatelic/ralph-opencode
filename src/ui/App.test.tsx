import React from 'react';
import { describe, expect, it } from 'vitest';
import type { AppViewModel } from '../runtime/types.js';
import { App } from './App.js';

function collectStrings(node: unknown): string[] {
  if (typeof node === 'string') {
    return [node];
  }

  if (Array.isArray(node)) {
    return node.flatMap((child) => collectStrings(child));
  }

  if (React.isValidElement(node)) {
    const props = node.props as { children?: unknown; text?: string };
    return [
      ...(typeof props.text === 'string' ? [props.text] : []),
      ...collectStrings(props.children),
    ];
  }

  return [];
}

describe('App', () => {
  it('renders subtask and verification status in the header area', () => {
    const view: AppViewModel = {
      task: 'Build a globe',
      interactive: false,
      verbose: false,
      sessionId: 'session-1',
      executor: 'opencode',
      executorSessionId: 'ses_123',
      activeProjectDir: 'globe-website',
      phase: 'build',
      sessionState: 'running',
      status: 'running',
      progress: 45,
      logs: [],
      workspaceViolation: undefined,
      currentSubtask: 'Editing src/app.ts',
      verificationStatus: {
        label: 'npm test',
        state: 'running',
        detail: 'Command: npm test',
      },
      nextAction: 'Continue work in globe-website/',
      controls: [{ key: 'x', label: 'Stop run', enabled: true }],
    };

    const strings = collectStrings(App({ view }));

    expect(strings).toContain('Subtask: ');
    expect(strings).toContain('Editing src/app.ts');
    expect(strings).toContain('Project: Active project locked -> globe-website/');
    expect(strings).toContain('Workspace guard: installs and app work should stay inside globe-website/');
    expect(strings).toContain('Verification: Running npm test');
    expect(strings).toContain('Command: npm test');
    expect(strings).toContain('Next action: ');
    expect(strings).toContain('Continue work in globe-website/');
  });
});
