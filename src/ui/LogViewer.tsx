import React, { useState, useEffect } from 'react';
import { Box, Text, useInput } from 'ink';

interface LogViewerProps {
  logs: string[];
  maxLines?: number;
  showTimestamps?: boolean;
  follow?: boolean;
}

export function LogViewer({
  logs,
  maxLines = 20,
  showTimestamps = false,
  follow = true,
}: LogViewerProps): React.ReactElement {
  const [scrollOffset, setScrollOffset] = useState(0);
  const [isFollowing, setIsFollowing] = useState(follow);

  useInput((input, key) => {
    if (key.upArrow) {
      setScrollOffset((prev) => Math.max(0, prev - 1));
      setIsFollowing(false);
    } else if (key.downArrow) {
      setScrollOffset((prev) => {
        const newOffset = Math.min(logs.length - maxLines, prev + 1);
        if (newOffset === logs.length - maxLines) {
          setIsFollowing(true);
        }
        return newOffset;
      });
    } else if (input === 'f') {
      setIsFollowing(true);
      setScrollOffset(Math.max(0, logs.length - maxLines));
    }
  });

  useEffect(() => {
    if (isFollowing) {
      setScrollOffset(Math.max(0, logs.length - maxLines));
    }
  }, [logs.length, isFollowing, maxLines]);

  const visibleLogs = logs.slice(scrollOffset, scrollOffset + maxLines);

  return (
    <Box flexDirection="column" borderStyle="single" padding={1}>
      <Box marginBottom={1}>
        <Text dimColor>
          Logs ({logs.length} total) {isFollowing ? '[Following]' : `[Scroll: ${scrollOffset}]`}
          {' '}
          Press ↑/↓ to scroll, 'f' to follow
        </Text>
      </Box>
      
      {visibleLogs.map((log, index) => (
        <Text key={scrollOffset + index} dimColor={log.startsWith('[debug]')}>
          {showTimestamps &&
            `[${new Date().toISOString().split('T')[1].split('.')[0]}] `}
          {log}
        </Text>
      ))}
    </Box>
  );
}
