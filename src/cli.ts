import { Command } from 'commander';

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
      if (!task) {
        console.log('🤖 Ralph-Opencode CLI');
        console.log('Usage: ralph-opencode "<your task>" [options]');
        console.log('');
        console.log('Run with --help for more information');
        return;
      }

      console.log(`🚀 Starting task: ${task}`);
      if (options.interactive) {
        console.log('💬 Interactive mode enabled');
      }
      if (options.verbose) {
        console.log('📝 Verbose logging enabled');
      }
      
      // TODO: Implement actual task execution
      console.log('✅ Task framework initialized (Phase 1 in progress)');
    });

  await program.parseAsync(process.argv);
}
