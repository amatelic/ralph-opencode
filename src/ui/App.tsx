import React from 'react';
import { Box, Text } from 'ink';
import { LogViewer } from './LogViewer.js';
import { ProgressBar } from './ProgressBar.js';
import { StatusIndicator } from './StatusIndicator.js';
import type { AppViewModel } from '../runtime/types.js';

interface AppProps {
  view: AppViewModel;
  expandedLogs?: boolean;
  showHelp?: boolean;
  showProjectHint?: boolean;
}

function verificationIndicatorStatus(
  state: AppViewModel['verificationStatus']['state']
): 'pending' | 'running' | 'success' | 'error' {
  switch (state) {
    case 'pending':
    case 'running':
      return 'running';
    case 'passed':
      return 'success';
    case 'failed':
      return 'error';
    case 'idle':
    case 'skipped':
      return 'pending';
  }
}

function verificationLabel(view: AppViewModel): string {
  switch (view.verificationStatus.state) {
    case 'pending':
      return `Verification: Pending ${view.verificationStatus.label}`;
    case 'running':
      return `Verification: Running ${view.verificationStatus.label}`;
    case 'passed':
      return `Verification: Passed ${view.verificationStatus.label}`;
    case 'failed':
      return `Verification: Failed ${view.verificationStatus.label}`;
    case 'skipped':
      return `Verification: Skipped ${view.verificationStatus.label}`;
    case 'idle':
      return 'Verification: Not started';
  }
}

function phaseStatus(view: AppViewModel): 'pending' | 'running' | 'success' | 'error' | 'stopped' {
  switch (view.sessionState) {
    case 'completed':
      return 'success';
    case 'failed':
      return 'error';
    case 'stopped':
      return 'stopped';
    case 'running':
      return view.status === 'running' ? 'running' : 'pending';
  }
}

function projectLabel(view: AppViewModel): string {
  if (view.activeProjectDir) {
    return `Project: Active project locked -> ${view.activeProjectDir}/`;
  }

  return 'Project: Waiting for generated app; root is temporary workspace';
}

function workspaceGuardLabel(view: AppViewModel): string {
  if (view.workspaceViolation) {
    return 'Workspace guard: root package changes were blocked after generated-app detection';
  }

  if (view.activeProjectDir) {
    return `Workspace guard: installs and app work should stay inside ${view.activeProjectDir}/`;
  }

  return 'Workspace guard: the first generated child app will become the active project';
}

function sessionLine(view: AppViewModel): string {
  switch (view.sessionState) {
    case 'completed':
      return 'Session state: completed';
    case 'failed':
      return 'Session state: failed';
    case 'stopped':
      return 'Session state: stopped by user';
    case 'running':
      return 'Session state: running';
  }
}

function controlsLine(view: AppViewModel): string {
  return (view.controls ?? [])
    .filter((control) => control.enabled)
    .map((control) => `${control.key} ${control.label}`)
    .join('  •  ');
}

function projectCommand(view: AppViewModel): string {
  return view.activeProjectDir ? `cd ${view.activeProjectDir}` : 'cd .';
}

export function App({
  view,
  expandedLogs = false,
  showHelp = false,
  showProjectHint = false,
}: AppProps): React.ReactElement {
  return (
    <Box flexDirection="column" padding={1}>
      <Text bold color="cyan">
        Ralph-Opencode
      </Text>
      <Text dimColor>Ralph-Loop session console</Text>
      <Box marginTop={1} flexDirection="column">
        <Text>
          Task: <Text bold>{view.task}</Text>
        </Text>
        <Text dimColor>Session: {view.sessionId}</Text>
        {view.executor && <Text dimColor>Executor: {view.executor}</Text>}
        {view.executorSessionId && <Text dimColor>Backend session: {view.executorSessionId}</Text>}
        <Text dimColor>{sessionLine(view)}</Text>
        <Text color={view.activeProjectDir ? 'green' : 'yellow'}>{projectLabel(view)}</Text>
        <Text color={view.workspaceViolation ? 'red' : view.activeProjectDir ? 'green' : 'yellow'}>
          {workspaceGuardLabel(view)}
        </Text>
        {view.configPath && <Text dimColor>Config: {view.configPath}</Text>}
        <StatusIndicator status={phaseStatus(view)} text={`Phase: ${view.phase}`} />
        <Box marginTop={1}>
          <ProgressBar percent={view.progress} label="Progress" />
        </Box>
        <Box marginTop={1} flexDirection="column">
          <Text>
            Subtask: <Text color="cyan">{view.currentSubtask}</Text>
          </Text>
          <StatusIndicator
            status={verificationIndicatorStatus(view.verificationStatus.state)}
            text={verificationLabel(view)}
          />
          {view.nextAction && <Text color="yellow">Next action: {view.nextAction}</Text>}
          {view.verificationStatus.detail && <Text dimColor>{view.verificationStatus.detail}</Text>}
          {showProjectHint && <Text color="green">Project command: {projectCommand(view)}</Text>}
          {view.workspaceViolation && <Text color="red">{view.workspaceViolation}</Text>}
        </Box>
        {showHelp && (
          <Box marginTop={1} flexDirection="column">
            <Text dimColor>Hotkeys:</Text>
            <Text dimColor>{controlsLine(view) || 'No controls available'}</Text>
          </Box>
        )}
        {!showHelp && (
          <Text dimColor>
            Controls: {controlsLine(view) || 'No controls available'}
          </Text>
        )}
        {view.interactive && <Text color="yellow">Interactive mode enabled</Text>}
        {view.verbose && <Text color="gray">Verbose logging enabled</Text>}
        {view.error && (
          <Box marginTop={1}>
            <Text color="red">Error: {view.error}</Text>
          </Box>
        )}
        <Box marginTop={1}>
          <LogViewer logs={view.logs} maxLines={expandedLogs ? 24 : 10} />
        </Box>
      </Box>
    </Box>
  );
}
