import React from 'react';
import { Box, Text } from 'ink';

interface AppProps {
  task?: string;
  interactive?: boolean;
  verbose?: boolean;
}

export function App({ task, interactive, verbose }: AppProps): React.ReactElement {
  return (
    <Box flexDirection="column" padding={1}>
      <Text bold color="cyan">
        🤖 Ralph-Opencode
      </Text>
      <Text dimColor>Ralph-Loop + Opencode Integration CLI</Text>
      <Box marginTop={1}>
        {task ? (
          <Box flexDirection="column">
            <Text>
              Task: <Text bold>{task}</Text>
            </Text>
            {interactive && <Text color="yellow">💬 Interactive mode</Text>}
            {verbose && <Text color="gray">📝 Verbose logging</Text>}
            <Box marginTop={1}>
              <Text color="green">✅ Ink UI initialized successfully!</Text>
            </Box>
          </Box>
        ) : (
          <Text>Run with a task: ralph-opencode "&lt;your task&gt;"</Text>
        )}
      </Box>
    </Box>
  );
}
