import { execFileSync } from 'node:child_process';

import { checkoutCommit, checkPlan, checkRelease } from './release-plan.mjs';

const dryRun = execFileSync('pnpm', [
	'stage',
	'publish',
	'-r',
	'--dry-run',
	'--json',
	'--tag',
	'latest',
	'--access',
	'public',
	'--registry=https://registry.npmjs.org/',
]);
const packages = Object.values(JSON.parse(dryRun)).map(({ name, version, integrity }) => ({
	name,
	version,
	integrity,
}));
checkRelease(packages);
const commit = checkoutCommit();
const candidate = { commit, packages };
checkPlan(process.argv.length > 2 ? JSON.parse(process.argv[2]) : candidate, packages, commit);
process.stdout.write(JSON.stringify(candidate) + '\n');
