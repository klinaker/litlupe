#!/usr/bin/env node

import { cli } from './lib/lib/cli/cli.js';

cli().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
