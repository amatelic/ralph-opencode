import React, { useEffect, useState } from 'react';
import { useApp, useInput } from 'ink';
import { App } from './App.js';
import type { AppViewModel, TaskRunnerLike } from '../runtime/types.js';

interface RunAppProps {
  runner: TaskRunnerLike;
}

export function RunApp({ runner }: RunAppProps): React.ReactElement {
  const { exit } = useApp();
  const [view, setView] = useState<AppViewModel>(runner.getState());
  const [expandedLogs, setExpandedLogs] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [showProjectHint, setShowProjectHint] = useState(false);

  useInput((input) => {
    if (input === 'q') {
      exit();
      return;
    }

    if (input === '?') {
      setShowHelp((current) => !current);
      return;
    }

    if (input === 'l') {
      setExpandedLogs((current) => !current);
      return;
    }

    if (input === 'o') {
      setShowProjectHint((current) => !current);
      return;
    }

    if (input === 'x' && view.sessionState === 'running') {
      runner.stop();
      return;
    }

    if (input === 'c' && (view.sessionState === 'failed' || view.sessionState === 'stopped')) {
      void runner.continue();
      return;
    }

    if (input === 'f' && (view.sessionState === 'failed' || view.sessionState === 'stopped')) {
      void runner.fork();
      return;
    }

    if (input === 'v' && view.sessionState !== 'running') {
      void runner.rerunVerification();
    }
  });

  useEffect(() => {
    const handleState = (nextView: AppViewModel): void => {
      setView(nextView);
    };
    const handleDone = (): void => {
      if (!runner.getState().interactive) {
        exit();
      }
    };

    runner.on('state', handleState);
    runner.on('done', handleDone);
    void runner.start();

    return (): void => {
      runner.off('state', handleState);
      runner.off('done', handleDone);
    };
  }, [exit, runner]);

  return (
    <App
      view={view}
      expandedLogs={expandedLogs}
      showHelp={showHelp}
      showProjectHint={showProjectHint}
    />
  );
}
