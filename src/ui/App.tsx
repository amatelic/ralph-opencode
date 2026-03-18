import React from 'react';
import { Box, Text } from 'ink';
import { LogViewer } from './LogViewer.js';
import { ProgressBar } from './ProgressBar.js';
import { StatusIndicator } from './StatusIndicator.js';
import type { AppViewModel } from '../runtime/types.js';

interface AppProps {
  view: AppViewModel;
}

export function App({ view }: AppProps): React.ReactElement {
  return (
    <Box flexDirection="column" padding={1}>
      <Text bold color="cyan">
        🤖 Ralph-Opencode
      </Text>
      <Text dimColor>Ralph-Loop + Opencode Integration CLI</Text>
      <Box marginTop={1} flexDirection="column">
        <Text>
          Task: <Text bold>{view.task}</Text>
        </Text>
        <Text dimColor>Session: {view.sessionId}</Text>
        {view.executor && <Text dimColor>Executor: {view.executor}</Text>}
        {view.executorSessionId && <Text dimColor>Backend session: {view.executorSessionId}</Text>}
        {view.configPath && <Text dimColor>Config: {view.configPath}</Text>}
        <StatusIndicator status={view.status} text={`Phase: ${view.phase}`} />
        <Box marginTop={1}>
          <ProgressBar percent={view.progress} label="Progress" />
        </Box>
        {view.interactive && <Text color="yellow">Interactive mode enabled</Text>}
        {view.verbose && <Text color="gray">Verbose logging enabled</Text>}
        {view.error && (
          <Box marginTop={1}>
            <Text color="red">Error: {view.error}</Text>
          </Box>
        )}
        <Box marginTop={1}>
          <LogViewer logs={view.logs} maxLines={12} />
        </Box>
      </Box>
    </Box>
  );
}
