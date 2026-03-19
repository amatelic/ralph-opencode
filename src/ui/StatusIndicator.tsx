import React, { useState, useEffect } from 'react';
import { Text } from 'ink';

interface StatusIndicatorProps {
  status: 'pending' | 'running' | 'success' | 'error' | 'warning' | 'stopped';
  text?: string;
}

const statusConfig = {
  pending: { icon: '○', color: 'gray' },
  running: { icon: '◐', color: 'yellow' },
  success: { icon: '✓', color: 'green' },
  error: { icon: '✗', color: 'red' },
  warning: { icon: '⚠', color: 'yellow' },
  stopped: { icon: '■', color: 'yellow' },
};

export function StatusIndicator({
  status,
  text,
}: StatusIndicatorProps): React.ReactElement {
  const [frame, setFrame] = useState(0);
  const spinnerFrames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

  useEffect(() => {
    if (status !== 'running') return;

    const timer = setInterval(() => {
      setFrame((prev) => (prev + 1) % spinnerFrames.length);
    }, 100);

    return (): void => clearInterval(timer);
  }, [status]);

  const config = statusConfig[status];
  const icon = status === 'running' ? spinnerFrames[frame] : config.icon;

  return (
    <Text color={config.color}>
      {icon} {text || status}
    </Text>
  );
}
