#!/usr/bin/env node
import { enableCompileCache } from 'node:module';

import manifest from '../package.json' with { type: 'json' };

if (process.argv.includes('--version')) {
	console.log(manifest.version);
} else if (process.argv.includes('--help')) {
	console.log(
		'LitLupe — Language intelligence for Lit templates and Web Components.\nUsage: litlupe-lsp --stdio',
	);
} else {
	// Reuse compiled TypeScript across server processes. This has no effect if the cache is unavailable.
	enableCompileCache();
	const { createConnection, ProposedFeatures } = await import('vscode-languageserver/node');
	const { startLitLanguageServer } = await import('./server.js');
	const connection = createConnection(ProposedFeatures.all);
	connection.onExit(() => process.exit(0));
	startLitLanguageServer(connection);
}
