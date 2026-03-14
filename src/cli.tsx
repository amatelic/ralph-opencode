import { Command } from 'commander';
import { render } from 'ink';
import React from 'react';
import { App } from './ui/App.js';

export async function cli(): Promise<void> {
  const program = new Command();

  program
    .name('ralph-opencode')
    .description('Ralph-Loop + Opencode Integration CLI with harness engineering')
    .version('0.1.0');

  program
    .argument('[task]', 'Task description to execute')
    .option('-i, --interactive', 'Enable interactive mode')
    .option('-v, --verbose', 'Enable verbose logging')
    .action(async (task: string | undefined, options: { interactive?: boolean; verbose?: boolean }) => {
      const { waitUntilExit } = render(
        <App 
          task={task} 
          interactive={options.interactive} 
          verbose={options.verbose} 
        />
      );

      await waitUntilExit();
    });

  await program.parseAsync(process.argv);
}
