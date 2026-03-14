# Ralph-Opencode

Ralph-Loop + Opencode Integration CLI with harness engineering principles.

## Features

- 🤖 **Kimi Model Integration** - Uses opencode's default Kimi model with streaming support
- 🔄 **Self-Verification Loop** - Build → Test → Verify → Fix cycle (middleware ready)
- 🎯 **Loop Detection** - Prevents "doom loops" with smart heuristics (architecture ready)
- 📊 **SQLite Trace Storage** - Local trace analysis and debugging with full persistence
- 🖥️ **Ink-based UI** - Rich interactive CLI interface with progress bars and logs
- 🌉 **Bi-directional Opencode** - Two-way communication with opencode for annotations
- 🔧 **Local Context Discovery** - Automatic environment detection (tools, directories, files)
- ⚙️ **Configuration System** - JSON-based config with CLI management commands
- 📦 **Dual Distribution** - Available via npm and standalone binaries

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

# Resume from previous run
ralph-opencode resume ./outputs/2026-03-14-task --from 3

# Analyze execution traces
ralph-opencode analyze --runs 5

# Configuration management
ralph-opencode config init                    # Create config file
ralph-opencode config get model.name          # Get config value
ralph-opencode config set model.maxTokens 50000  # Set config value
ralph-opencode config list                    # List all config
```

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

This CLI implements **harness engineering** principles to improve AI agent performance:

1. **Context Engineering** - `LocalContextMiddleware` discovers environment
2. **Middleware Pipeline** - Pluggable architecture for cross-cutting concerns
3. **Trace Analysis** - SQLite storage for execution debugging
4. **Bi-directional Integration** - Communication with ralph-task and opencode
5. **Adaptive UI** - Ink-based interface for real-time feedback

## Project Structure

```
src/
├── bridge/         # External tool integrations
├── commands/       # CLI command implementations
├── config/         # Configuration management
├── middleware/     # Harness middleware system
├── models/         # AI model providers
├── storage/        # SQLite trace storage
├── ui/            # Ink UI components
└── utils/         # Utility functions
```

## Phase 1 Complete ✓

- ✅ TypeScript + tooling setup
- ✅ Ink UI framework
- ✅ SQLite storage
- ✅ Configuration system
- ✅ Middleware pipeline
- ✅ Local context discovery
- ✅ Kimi model integration
- ✅ Ralph-task wrapper
- ✅ Opencode bridge
- ✅ UI components

See [PROGRESS.md](./PROGRESS.md) for detailed implementation notes.

## Phase 2 Roadmap

- [ ] PreCompletionMiddleware (verification reminder)
- [ ] LoopDetectionMiddleware (doom loop prevention)
- [ ] TimeBudgetMiddleware (time warnings)
- [ ] TraceCaptureMiddleware (execution logging)
- [ ] Full test coverage
- [ ] Documentation site
- [ ] Production binaries

## License

MIT

## Contributing

Contributions welcome! Please read our contributing guidelines and submit PRs.

## Acknowledgments

- Built with [Ink](https://github.com/vadimdemedes/ink) for interactive CLI
- Inspired by [Repomirror](https://github.com/repomirrorhq/repomirror) and harness engineering principles
- Integrates with [Ralph-Loop](https://github.com/geoffhuntley/ralph-loop) task orchestrator
