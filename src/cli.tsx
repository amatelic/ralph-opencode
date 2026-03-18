import { Command } from 'commander';
import { render } from 'ink';
import React from 'react';
import { RunApp } from './ui/RunApp.js';
import {
  getConfigValue,
  initConfig,
  loadConfig,
  resolveProjectPath,
  saveConfig,
  setConfigValue,
  type ConfigLocationOptions,
} from './config/index.js';
import { TaskRunner, type TaskRunnerLike, type TaskRunnerOptions } from './runtime/index.js';
import { TraceStorage } from './storage/index.js';

interface CliDependencies {
  createTaskRunner?: (options: TaskRunnerOptions) => TaskRunnerLike;
  renderRunApp?: (runner: TaskRunnerLike) => Promise<void>;
}

async function runTaskCommand(
  runner: TaskRunnerLike,
  renderRunApp: (runner: TaskRunnerLike) => Promise<void>
): Promise<number> {
  await renderRunApp(runner);
  const result = runner.getResult();
  if (!result) {
    return 1;
  }

  if (!result.success && result.error) {
    console.error(result.error);
  }

  return result.exitCode;
}

function getGlobalCliOptions(argv: string[]): { configPath?: string; verbose: boolean } {
  const args = argv.slice(2);
  let configPath: string | undefined;
  let verbose = false;

  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--config' || arg === '-c') {
      configPath = args[index + 1];
      index++;
      continue;
    }

    if (arg === '--verbose' || arg === '-v') {
      verbose = true;
    }
  }

  return { configPath, verbose };
}

function defaultRenderRunApp(runner: TaskRunnerLike): Promise<void> {
  const { waitUntilExit } = render(<RunApp runner={runner} />);
  return waitUntilExit().then(() => undefined);
}

export async function cli(
  argv: string[] = process.argv,
  dependencies: CliDependencies = {}
): Promise<number> {
  const program = new Command();
  const globalOptions = getGlobalCliOptions(argv);
  const locationOptions: ConfigLocationOptions = {
    cwd: process.cwd(),
    configPath: globalOptions.configPath,
  };
  const config = loadConfig(locationOptions);
  const createTaskRunner = dependencies.createTaskRunner ?? ((options: TaskRunnerOptions): TaskRunnerLike => new TaskRunner(options));
  const renderRunApp = dependencies.renderRunApp ?? defaultRenderRunApp;
  let exitCode = 0;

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
      const runner = createTaskRunner({
        task,
        interactive: options.interactive,
        verbose: globalOptions.verbose,
        reasoning: options.reasoning,
        maxTokens: options.maxTokens,
        config,
        configPath: globalOptions.configPath,
      });

      exitCode = await runTaskCommand(runner, renderRunApp);
    });

  // Resume command - resume from previous run
  program
    .command('resume')
    .alias('res')
    .description('Resume a task from a previous run')
    .argument('<path>', 'Path to previous output directory')
    .option('--from <n>', 'Resume from subtask number', parseInt)
    .action(async (path: string, options: { from?: number }) => {
      console.error(`Resume is not implemented yet for ${path}${options.from ? ` (from subtask ${options.from})` : ''}.`);
      exitCode = 1;
    });

  // Analyze command - analyze traces
  program
    .command('analyze')
    .alias('a')
    .description('Analyze execution traces')
    .option('--runs <n>', 'Number of recent runs to analyze', parseInt, 5)
    .option('--session <id>', 'Analyze specific session ID')
    .action(async (options: { runs: number; session?: string }) => {
      const storage = new TraceStorage(resolveProjectPath(config.storage.dbPath, locationOptions));

      try {
        if (options.session) {
          const session = storage.getSession(options.session);
          if (!session) {
            console.log(`No session found for ${options.session}`);
            exitCode = 1;
            return;
          }

          console.log(JSON.stringify({
            session,
            stats: storage.getSessionStats(options.session),
            events: storage.getSessionEvents(options.session).slice(-10),
          }, null, 2));
          return;
        }

        const sessions = storage.getAllSessions(options.runs).map((session) => ({
          session,
          stats: storage.getSessionStats(session.id),
        }));
        console.log(JSON.stringify(sessions, null, 2));
      } finally {
        storage.close();
      }
    });

  // Config command - manage configuration
  const configCmd = program
    .command('config')
    .description('Manage configuration');

  configCmd
    .command('init')
    .description('Initialize configuration file')
    .action(() => {
      initConfig(locationOptions);
    });

  configCmd
    .command('get')
    .description('Get configuration value')
    .argument('<path>', 'Configuration path (dot notation)')
    .action((path: string) => {
      const value = getConfigValue(config, path);
      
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
      saveConfig(newConfig, locationOptions);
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

      const runner = createTaskRunner({
        task,
        interactive: options.interactive,
        verbose: globalOptions.verbose,
        config,
        configPath: globalOptions.configPath,
      });
      exitCode = await runTaskCommand(runner, renderRunApp);
    });

  await program.parseAsync(argv);
  return exitCode;
}
