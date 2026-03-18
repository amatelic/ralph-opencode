# Ralph-Opencode

Ralph-Loop + Opencode Integration CLI with harness engineering principles.

## Features

- 🤖 **Task Execution Harness** - Runs `opencode run --format json` through a middleware-driven CLI session
- 🔄 **Execution Middleware** - Local context, loop detection, time budget, pre-completion, and trace capture hooks
- 📊 **SQLite Trace Storage** - Local trace analysis and debugging with full persistence
- 🖥️ **Ink-based UI** - Real-time task status, progress, and log streaming
- 🌉 **Bridge Adapters** - Opencode and Ralph-task wrappers with ESM-safe process handling
- 🔧 **Local Context Discovery** - Automatic environment detection for middleware context
- ⚙️ **Configuration System** - JSON-based config with CLI management commands
- 📈 **Trace Analysis Command** - Inspect recent sessions or drill into one stored run

## Installation

### Via npm

```bash
npm install -g ralph-opencode
```

`run` requires the external `opencode` executable to be installed and available before task execution can start.

### Via Binary

Download the latest binary from the releases page for your platform:
- Linux x64
- macOS x64
- Windows x64

## Usage

### Basic Usage

```bash
# Run a task
ralph-opencode "Create a React button component"

# With options
ralph-opencode "Create API endpoint" --interactive --verbose

# Get help
ralph-opencode --help
```

### Commands

```bash
# Run a task
ralph-opencode run "Your task description"

# Analyze execution traces
ralph-opencode analyze --runs 5
ralph-opencode analyze --session <session-id>

# Configuration management
ralph-opencode config init                    # Create config file
ralph-opencode config get model.name          # Get config value
ralph-opencode config set model.maxTokens 50000  # Set config value
ralph-opencode config list                    # List all config

# Use a custom config file
ralph-opencode --config ./configs/ralph.json run "Ship the fix"
```

`resume` remains a placeholder command in this MVP and exits with a clear non-zero error until replay support is implemented.
`run` fails fast with a friendly error if `opencode` cannot be found.

You do not define the planning, build, or verify phases manually. The runtime infers them from actual opencode output:
- `planning` covers setup and early context gathering before substantive execution starts
- `build` begins when opencode starts real tool/file/command activity
- `verify` begins when the run emits verification signals such as tests, lint, or explicit verification output
- `fix` is entered when work resumes after a failed verification pass

### Configuration

Create a `.ralph-opencode.json` file in your project root:

```json
{
  "model": {
    "name": "kimi-k2.5",
    "maxTokens": 20000,
    "temperature": 0.7
  },
  "reasoning": {
    "planning": "xhigh",
    "build": "high",
    "verify": "xhigh"
  },
  "middleware": {
    "localContext": true,
    "loopDetection": {
      "enabled": true,
      "threshold": 5
    },
    "timeBudget": {
      "enabled": true,
      "totalMinutes": 10
    }
  },
  "verification": {
    "testCommand": "npm test",
    "maxAttempts": 3
  },
  "opencode": {
    "enabled": true,
    "binaryPath": "/Users/you/.opencode/bin/opencode",
    "agent": "codex",
    "model": "openai/gpt-5",
    "variant": "high"
  }
}
```

## Development

```bash
# Clone repository
git clone https://github.com/yourusername/ralph-opencode.git
cd ralph-opencode

# Install dependencies
npm install

# Build
npm run build

# Run in development mode
npm run dev

# Run tests
npm test

# Validate (typecheck + lint + test + knip)
npm run validate

# Build binaries
npm run build:binary
```

## Architecture

This CLI implements a lightweight **harness engineering** runtime:

1. **Context Engineering** - `LocalContextMiddleware` discovers environment
2. **Middleware Pipeline** - Cross-cutting checks and trace capture wrap task execution
3. **Trace Analysis** - SQLite storage persists sessions and recent events
4. **Bridge Adapters** - External process wrappers isolate opencode integration and compatibility helpers
5. **Adaptive UI** - Ink renders live session state and logs

## Project Structure

```
src/
├── bridge/         # External tool integrations
├── config/         # Configuration management
├── middleware/     # Harness middleware system
├── models/         # AI model providers
├── runtime/        # Task orchestration and state
├── storage/        # SQLite trace storage
└── ui/             # Ink UI components
```

## Current MVP

- ✅ Typed CLI and config management
- ✅ Middleware pipeline with trace capture
- ✅ SQLite-backed session storage
- ✅ Ink run view with live logs/progress
- ✅ Trace analysis for stored sessions
- ✅ Opencode-backed `run` execution with structured event parsing

For `run`, the CLI looks for `opencode` in this order:
- an explicit internal path when provided by the runtime
- `./opencode`
- `./node_modules/.bin/opencode`
- `~/.opencode/bin/opencode`
- `/usr/local/bin/opencode`
- `opencode` on `PATH`

See [PROGRESS.md](./PROGRESS.md) for detailed implementation notes.

## Known Gaps

- `resume` is intentionally not implemented yet
- The Kimi provider remains a mock
- Production packaging still needs end-to-end verification
- There is no fallback local execution mode when `opencode` is missing

## License

MIT

## Contributing

Contributions welcome! Please read our contributing guidelines and submit PRs.

## Acknowledgments

- Built with [Ink](https://github.com/vadimdemedes/ink) for interactive CLI
- Inspired by [Repomirror](https://github.com/repomirrorhq/repomirror) and harness engineering principles
- Integrates with [Ralph-Loop](https://github.com/geoffhuntley/ralph-loop) task orchestrator
