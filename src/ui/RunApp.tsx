import React, { useEffect, useState } from 'react';
import { useApp } from 'ink';
import { App } from './App.js';
import type { AppViewModel, TaskRunnerLike } from '../runtime/types.js';

interface RunAppProps {
  runner: TaskRunnerLike;
}

export function RunApp({ runner }: RunAppProps): React.ReactElement {
  const { exit } = useApp();
  const [view, setView] = useState<AppViewModel>(runner.getState());

  useEffect(() => {
    const handleState = (nextView: AppViewModel): void => {
      setView(nextView);
    };
    const handleDone = (): void => {
      exit();
    };

    runner.on('state', handleState);
    runner.on('done', handleDone);
    void runner.start();

    return (): void => {
      runner.off('state', handleState);
      runner.off('done', handleDone);
    };
  }, [exit, runner]);

  return <App view={view} />;
}
