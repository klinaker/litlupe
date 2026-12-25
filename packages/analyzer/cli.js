#!/usr/bin/env node

import { enableCompileCache } from 'node:module';

// Reuse compiled TypeScript across runs. Import the CLI afterwards so its modules are cached.
enableCompileCache();
const { cli } = await import('./lib/lib/cli/cli.js');

cli().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
