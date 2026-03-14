#!/usr/bin/env node

import { cli } from './cli.js';

cli().catch((error: unknown) => {
  console.error('Fatal error:', error);
  process.exit(1);
});
