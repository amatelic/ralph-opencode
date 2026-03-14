import { Command } from 'commander';
import { render } from 'ink';
import React from 'react';
import { App } from './ui/App.js';
import { loadConfig, initConfig, saveConfig, setConfigValue } from './config/index.js';

export async function cli(): Promise<void> {
  const program = new Command();
  const config = loadConfig();

  program
    .name('ralph-opencode')
    .description('Ralph-Loop + Opencode Integration CLI with harness engineering')
    .version('0.1.0')
    .option('-c, --config <path>', 'Path to config file')
    .option('-v, --verbose', 'Enable verbose logging');

  // Run command - main task execution
  program
    .command('run')
    .alias('r')
    .description('Run a task with Ralph-Opencode')
    .argument('<task>', 'Task description to execute')
    .option('-i, --interactive', 'Enable interactive mode')
    .option('--reasoning <level>', 'Reasoning level (low|medium|high|xhigh)')
    .option('--max-tokens <n>', 'Maximum tokens', parseInt)
    .action(async (task: string, options: { interactive?: boolean; reasoning?: string; maxTokens?: number }) => {
      const { waitUntilExit } = render(
        <App 
          task={task} 
          interactive={options.interactive} 
          verbose={program.opts().verbose}
        />
      );

      await waitUntilExit();
    });

  // Resume command - resume from previous run
  program
    .command('resume')
    .alias('res')
    .description('Resume a task from a previous run')
    .argument('<path>', 'Path to previous output directory')
    .option('--from <n>', 'Resume from subtask number', parseInt)
    .action(async (path: string, options: { from?: number }) => {
      console.log(`Resuming from: ${path}`);
      if (options.from) {
        console.log(`Starting from subtask: ${options.from}`);
      }
      // TODO: Implement resume logic
    });

  // Analyze command - analyze traces
  program
    .command('analyze')
    .alias('a')
    .description('Analyze execution traces')
    .option('--runs <n>', 'Number of recent runs to analyze', parseInt, 5)
    .option('--session <id>', 'Analyze specific session ID')
    .action(async (options: { runs: number; session?: string }) => {
      console.log('Analyzing traces...');
      if (options.session) {
        console.log(`Session: ${options.session}`);
      } else {
        console.log(`Recent runs: ${options.runs}`);
      }
      // TODO: Implement trace analysis
    });

  // Config command - manage configuration
  const configCmd = program
    .command('config')
    .description('Manage configuration');

  configCmd
    .command('init')
    .description('Initialize configuration file')
    .action(() => {
      initConfig();
    });

  configCmd
    .command('get')
    .description('Get configuration value')
    .argument('<path>', 'Configuration path (dot notation)')
    .action((path: string) => {
      const value = path.split('.').reduce((obj: unknown, key: string) => {
        if (obj && typeof obj === 'object') {
          return (obj as Record<string, unknown>)[key];
        }
        return undefined;
      }, config as unknown);
      
      console.log(value !== undefined ? JSON.stringify(value, null, 2) : 'undefined');
    });

  configCmd
    .command('set')
    .description('Set configuration value')
    .argument('<path>', 'Configuration path (dot notation)')
    .argument('<value>', 'Value to set')
    .action((path: string, value: string) => {
      let parsedValue: unknown = value;
      
      // Try to parse as JSON
      try {
        parsedValue = JSON.parse(value);
      } catch {
        // Keep as string if not valid JSON
      }
      
      const newConfig = setConfigValue(config, path, parsedValue);
      saveConfig(newConfig);
      console.log(`Set ${path} = ${value}`);
    });

  configCmd
    .command('list')
    .alias('ls')
    .description('List all configuration values')
    .action(() => {
      console.log(JSON.stringify(config, null, 2));
    });

  // Default command (when no subcommand is provided)
  program
    .argument('[task]', 'Task description to execute')
    .option('-i, --interactive', 'Enable interactive mode')
    .action(async (task: string | undefined, options: { interactive?: boolean }) => {
      if (!task) {
        program.help();
        return;
      }

      const { waitUntilExit } = render(
        <App 
          task={task} 
          interactive={options.interactive} 
          verbose={program.opts().verbose}
        />
      );

      await waitUntilExit();
    });

  await program.parseAsync(process.argv);
}
