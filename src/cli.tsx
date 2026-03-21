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
import {
  TaskRunner,
  type AppViewModel,
  type TaskRunnerLike,
  type TaskRunnerOptions,
} from './runtime/index.js';
import { TraceStorage, type SessionRuntimeSnapshot } from './storage/index.js';

interface CliDependencies {
  createTaskRunner?: (options: TaskRunnerOptions) => TaskRunnerLike;
  renderRunApp?: (runner: TaskRunnerLike) => Promise<void>;
}

async function runTaskCommand(
  runner: TaskRunnerLike,
  renderRunApp: (runner: TaskRunnerLike) => Promise<void>
): Promise<number> {
  try {
    await renderRunApp(runner);
    const result = runner.getResult();
    if (!result) {
      return 1;
    }

    const state = runner.getState();
    if (!result.success && result.error) {
      console.error(result.error);
    }

    if (!state.interactive) {
      printFollowUp(state);
    }

    return result.exitCode;
  } finally {
    runner.dispose();
  }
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

function printFollowUp(snapshot: AppViewModel): void {
  if (!snapshot.nextAction) {
    return;
  }

  console.log(`Next action: ${snapshot.nextAction}`);
  if (snapshot.activeProjectDir) {
    console.log(`Project command: cd ${snapshot.activeProjectDir}`);
  }
}

function resolveResumeTarget(
  storage: TraceStorage,
  identifier?: string
): SessionRuntimeSnapshot | undefined {
  return storage.resolveSessionRuntime(identifier);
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
    .description('Resume a task from a previous or interrupted session')
    .argument('[session]', 'Ralph session ID or backend session ID')
    .option('-i, --interactive', 'Enable interactive mode')
    .option('--fork', 'Fork the backend session before continuing')
    .option('--message <text>', 'Optional instruction to append while resuming')
    .action(async (session: string | undefined, options: { interactive?: boolean; fork?: boolean; message?: string }) => {
      const storage = new TraceStorage(resolveProjectPath(config.storage.dbPath, locationOptions));

      try {
        const resumeSession = resolveResumeTarget(storage, session);
        if (!resumeSession) {
          console.error(
            session
              ? `No resumable session found for "${session}".`
              : 'No resumable session found.'
          );
          exitCode = 1;
          return;
        }

        if (!resumeSession.backendSessionId) {
          console.error(`Session ${resumeSession.sessionId} cannot be resumed because it has no backend session ID.`);
          exitCode = 1;
          return;
        }

        const runner = createTaskRunner({
          task: resumeSession.task,
          interactive: options.interactive,
          verbose: globalOptions.verbose,
          config,
          configPath: globalOptions.configPath,
          resumeSession,
          resumeMessage: options.message,
          forkSession: options.fork,
        });

        exitCode = await runTaskCommand(runner, renderRunApp);
      } finally {
        storage.close();
      }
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
          const runtime = storage.getSessionRuntime(options.session);
          if (!session) {
            console.log(`No session found for ${options.session}`);
            exitCode = 1;
            return;
          }

          console.log(JSON.stringify({
            session,
            runtime,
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
