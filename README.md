# Ralph-Opencode

Ralph-Loop + Opencode Integration CLI with harness engineering principles.

## Features

- 🤖 **Task Execution Harness** - Runs `ralph-task` through a middleware-driven CLI session
- 🔄 **Execution Middleware** - Local context, loop detection, time budget, pre-completion, and trace capture hooks
- 📊 **SQLite Trace Storage** - Local trace analysis and debugging with full persistence
- 🖥️ **Ink-based UI** - Real-time task status, progress, and log streaming
- 🌉 **Bridge Adapters** - Ralph-task and opencode wrappers with ESM-safe process handling
- 🔧 **Local Context Discovery** - Automatic environment detection for middleware context
- ⚙️ **Configuration System** - JSON-based config with CLI management commands
- 📈 **Trace Analysis Command** - Inspect recent sessions or drill into one stored run

## Installation

### Via npm

```bash
npm install -g ralph-opencode
```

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
4. **Bridge Adapters** - External process wrappers isolate `ralph-task` and opencode integration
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
- ✅ Ralph-task and opencode bridge adapters

See [PROGRESS.md](./PROGRESS.md) for detailed implementation notes.

## Known Gaps

- `resume` is intentionally not implemented yet
- The Kimi provider remains a mock
- Production packaging still needs end-to-end verification

## License

MIT

## Contributing

Contributions welcome! Please read our contributing guidelines and submit PRs.

## Acknowledgments

- Built with [Ink](https://github.com/vadimdemedes/ink) for interactive CLI
- Inspired by [Repomirror](https://github.com/repomirrorhq/repomirror) and harness engineering principles
- Integrates with [Ralph-Loop](https://github.com/geoffhuntley/ralph-loop) task orchestrator
