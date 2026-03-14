# Ralph-Opencode

Ralph-Loop + Opencode Integration CLI with harness engineering principles.

## Features

- 🤖 **Kimi Model Integration** - Uses opencode's default Kimi model
- 🔄 **Self-Verification Loop** - Build → Test → Verify → Fix cycle
- 🎯 **Loop Detection** - Prevents "doom loops" with smart heuristics
- 📊 **SQLite Trace Storage** - Local trace analysis and debugging
- 🖥️ **Ink-based UI** - Rich interactive CLI interface
- 🌉 **Bi-directional Opencode** - Two-way communication with opencode

## Installation

### Via npm

```bash
npm install -g ralph-opencode
```

### Via Binary

Download the latest binary from the releases page.

## Usage

```bash
# Basic usage
ralph-opencode "Create a React button component"

# With options
ralph-opencode "Create API endpoint" --interactive --verbose

# Get help
ralph-opencode --help
```

## Development

```bash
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
```

## License

MIT
