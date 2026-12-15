import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { checkoutCommit, read, verifyStages } from './release-plan.mjs';

function inspect({ stageId, name, version }) {
	const cwd = mkdtempSync(join(tmpdir(), 'litlupe-stage-'));
	const stage = (command) =>
		execFileSync(
			'npm',
			['stage', command, stageId, '--json', '--registry=https://registry.npmjs.org/'],
			{ cwd },
		);
	try {
		const metadata = JSON.parse(stage('view'));
		stage('download');
		const filename = `${name.slice(1).replace('/', '-')}-${version}-${stageId}.tgz`;
		return { metadata, archive: readFileSync(join(cwd, filename)) };
	} finally {
		rmSync(cwd, { recursive: true, force: true });
	}
}

const [plan, summary, ...extra] = process.argv.slice(2);
assert(
	plan && summary && !extra.length,
	'Usage: node scripts/verify-staged.mjs PLAN.json SUMMARY.json',
);
const evidence = read(summary);
verifyStages(read(plan), evidence, checkoutCommit(), inspect);
for (const { name, version, stageId } of evidence.publishedPackages) {
	process.stdout.write(`Verified ${name}@${version} latest ${stageId}\n`);
}
