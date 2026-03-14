import React from 'react';
import { Box, Text } from 'ink';

interface ProgressBarProps {
  percent: number;
  width?: number;
  color?: string;
  label?: string;
}

export function ProgressBar({
  percent,
  width = 40,
  color = 'green',
  label,
}: ProgressBarProps): React.ReactElement {
  const filled = Math.round((percent / 100) * width);
  const empty = width - filled;

  return (
    <Box flexDirection="column">
      {label && (
        <Text>
          {label}: {percent.toFixed(1)}%
        </Text>
      )}
      <Box>
        <Text color={color}>{'█'.repeat(filled)}</Text>
        <Text dimColor>{'░'.repeat(empty)}</Text>
      </Box>
    </Box>
  );
}
