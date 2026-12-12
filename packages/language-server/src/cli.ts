#!/usr/bin/env node
import manifest from '../package.json' with { type: 'json' };

if (process.argv.includes('--version')) {
	console.log(manifest.version);
} else if (process.argv.includes('--help')) {
	console.log(
		'LitLupe — Language intelligence for Lit templates and Web Components.\nUsage: litlupe-lsp --stdio',
	);
} else {
	const { createConnection, ProposedFeatures } = await import('vscode-languageserver/node.js');
	const { startLitLanguageServer } = await import('./server.js');
	const connection = createConnection(ProposedFeatures.all);
	connection.onExit(() => process.exit(0));
	startLitLanguageServer(connection);
}
