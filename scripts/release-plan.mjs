import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const read = (file) => JSON.parse(readFileSync(file, 'utf8'));

export const checkoutCommit = () =>
	execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

export const versions = new Map(
	['web-component-analyzer', 'analyzer', 'ts-plugin', 'language-server'].map((dir) => {
		const { name, version } = read(`packages/${dir}/package.json`);
		assert.equal(name, `@litlupe/${dir}`);
		return [name, version];
	}),
);

function checkRelease(packages) {
	assert.deepEqual(
		packages.map(({ name }) => name).sort(),
		[...versions.keys()].sort(),
		'Release must include all LitLupe packages exactly once',
	);
	assert.equal(
		new Set(packages.map(({ version }) => version)).size,
		1,
		'Expected one shared version',
	);
}

function fingerprints(entries) {
	assert(Array.isArray(entries) && entries.length, 'Empty package plan or summary');
	assert.equal(new Set(entries.map((p) => p.name)).size, entries.length, 'Duplicate package');
	return entries
		.map(({ name, version, integrity }) => {
			assert(versions.has(name) && versions.get(name) === version, `Unexpected ${name}@${version}`);
			assert.match(version, /^\d+\.\d+\.\d+$/);
			assert.match(integrity, /^sha512-[A-Za-z0-9+/]{86}==$/);
			return `${name}@${version} ${integrity}`;
		})
		.sort();
}

export function checkPlan(plan, entries, commit, partial = false) {
	assert.equal(plan.commit, commit, 'Run from the approved release commit');
	checkRelease(plan.packages);
	let packages = plan.packages;
	if (partial) {
		// Select only from the original manifest. Never use summary hashes as the baseline.
		fingerprints(plan.packages);
		const names = new Set(entries.map(({ name }) => name));
		packages = plan.packages.filter(({ name }) => names.has(name));
		assert(packages.length < plan.packages.length, 'Use full verification for a complete release');
	}
	const approved = fingerprints(packages);
	assert.deepEqual(fingerprints(entries), approved, 'Packages differ from plan');
	return packages;
}

export const stageIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function verifyStages(plan, { publishedPackages }, commit, inspectStage, partial = false) {
	// pnpm uses publishedPackages for both staged and public uploads.
	checkPlan(plan, publishedPackages, commit, partial);
	const ids = new Set();
	for (const { stageId } of publishedPackages) {
		assert.match(stageId, stageIdPattern);
		assert(!ids.has(stageId), 'Duplicate stage ID');
		ids.add(stageId);
	}
	return publishedPackages.map((pkg) => {
		const { name, version, stageId, integrity } = pkg;
		const { metadata, archive } = inspectStage(pkg);
		assert.equal(metadata.status, 'staged', `${name} is not awaiting approval`);
		assert.equal(metadata.id, stageId, 'Wrong stage ID');
		assert.equal(metadata.packageName, name, 'Wrong staged package');
		assert.equal(metadata.version, version, 'Wrong staged version');
		assert.equal(metadata.tag, 'latest', 'Wrong staged tag');
		const hash = createHash('sha512').update(archive).digest('base64');
		assert.equal(`sha512-${hash}`, integrity, `${name} staged bytes differ from plan`);
		return { metadata, integrity };
	});
}

export async function verifyPublication({ plan, commit, summaries, partial, verify, smoke }) {
	const entries = summaries.flatMap(({ publishedPackages }) => {
		assert(Array.isArray(publishedPackages) && publishedPackages.length, 'Empty package summary');
		return publishedPackages;
	});
	const packages = checkPlan(plan, entries, commit, partial);
	await Promise.all(packages.map(verify));
	if (!partial) {
		smoke(versions);
	}
}
