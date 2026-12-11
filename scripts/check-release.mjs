import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const plan = execFileSync('pnpm', [
	'publish',
	'-r',
	'--dry-run',
	'--ignore-scripts',
	'--no-git-checks',
	'--json',
	'--tag',
	'latest',
]);
const packages = JSON.parse(plan.toString());
assert.ok(Array.isArray(packages) && packages.length, 'No packages to publish');
for (const { name, version } of packages) {
	assert.match(
		version,
		/^\d+\.\d+\.\d+(?:\+|$)/,
		`Refusing to publish ${name}@${version} under latest`,
	);
	process.stdout.write(`${name}@${version} → latest\n`);
}
