import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { test } from 'node:test';

import { checkPlan, verifyPublication, verifyStages, versions } from './release-plan.mjs';

const commit = 'a'.repeat(40);

function entry(name) {
	const version = versions.get(name);
	const integrity = 'sha512-' + createHash('sha512').update(name).digest('base64');
	return { name, version, integrity };
}

const packages = [...versions.keys()].sort().map(entry);
const plan = { commit, packages };
const [first, second, ...rest] = packages.map((pkg) => ({ ...pkg, stageId: randomUUID() }));
const summary = { publishedPackages: [second, first, ...rest] };

function staged({ name, version, stageId }) {
	return {
		metadata: {
			id: stageId,
			packageName: name,
			version,
			tag: 'latest',
			status: 'staged',
		},
		archive: Buffer.from(name),
	};
}

test('checks every staged archive independently of summary order', () => {
	const inspected = [];
	verifyStages(plan, summary, commit, (pkg) => {
		inspected.push(pkg.name);
		return staged(pkg);
	});
	assert.deepEqual(
		inspected.sort(),
		packages.map((pkg) => pkg.name),
	);
});

test('rejects a manifest from another commit', () => {
	assert.throws(
		() => verifyStages({ ...plan, commit: 'other' }, summary, commit, staged),
		/approved release commit/,
	);
});

for (const [reason, entries, message] of [
	['partial upload', [first], /differ from plan/],
	['unexpected package', [first, { ...second, name: '@litlupe/other' }, ...rest], /Unexpected/],
	['wrong version', [first, { ...second, version: '0.0.0-test' }, ...rest], /Unexpected/],
	[
		'wrong summary hash',
		[first, { ...second, integrity: first.integrity }, ...rest],
		/differ from plan/,
	],
	['duplicate package', [first, first], /Duplicate package/],
	['missing ID', [first, packages[1], ...rest], /string/],
	['duplicate ID', [first, { ...second, stageId: first.stageId }, ...rest], /Duplicate stage ID/],
]) {
	test(`rejects ${reason} before downloading`, (t) => {
		const inspect = t.mock.fn(staged);
		assert.throws(
			() => verifyStages(plan, { publishedPackages: entries }, commit, inspect),
			message,
		);
		assert.equal(inspect.mock.callCount(), 0);
	});
}

test('rejects altered bytes even with a matching summary', () => {
	assert.throws(
		() =>
			verifyStages(plan, summary, commit, (pkg) => ({
				...staged(pkg),
				archive: Buffer.from(second.name),
			})),
		/staged bytes differ/,
	);
});

for (const field of ['id', 'packageName', 'version', 'tag']) {
	test(`rejects mismatched npm ${field}`, () => {
		assert.throws(
			() =>
				verifyStages(plan, summary, commit, (pkg) => {
					const result = staged(pkg);
					result.metadata[field] = 'other';
					return result;
				}),
			/Wrong/,
		);
	});
}

test('staging CLI fails on invalid arguments without a Git checkout', () => {
	const result = spawnSync(process.execPath, ['scripts/verify-staged.mjs'], {
		encoding: 'utf8',
		env: { ...process.env, GIT_DIR: 'missing-git-directory' },
	});
	assert.equal(result.status, 1);
	assert.match(result.stderr, /Usage: node scripts\/verify-staged/);
});

for (const status of [undefined, 'validating', 'pending', 'approved', 'rejected', 'expired']) {
	test(`rejects npm status ${status}`, () => {
		assert.throws(
			() =>
				verifyStages(plan, summary, commit, (pkg) => {
					const result = staged(pkg);
					result.metadata.status = status;
					return result;
				}),
			/awaiting approval/,
		);
	});
}

const accepted = { publishedPackages: [first] };
const retry = { publishedPackages: [second, ...rest] };

test('partial recovery verifies only the public archive and defers consumer installs', async () => {
	const checked = [];
	await verifyPublication({
		plan,
		commit,
		summaries: [accepted],
		partial: true,
		verify: (pkg) => checked.push(pkg),
		smoke: () => assert.fail('Cannot install pending packages'),
	});
	assert.deepEqual(checked, [packages[0]]);
});

test('full verification reconciles disjoint attempts before consumer installs', async () => {
	const checked = [];
	await verifyPublication({
		plan,
		commit,
		summaries: [retry, accepted],
		verify: async ({ name }) => {
			await Promise.resolve();
			checked.push(name);
		},
		smoke: () => checked.push('installed'),
	});
	assert.deepEqual(checked, [...packages.map((pkg) => pkg.name), 'installed']);
});

for (const [reason, summaries, partial, message] of [
	['incomplete final evidence', [accepted], false, /differ from plan/],
	['overlapping attempts', [accepted, summary], false, /Duplicate package/],
	[
		'altered partial hash',
		[{ publishedPackages: [{ ...first, integrity: second.integrity }] }],
		true,
		/differ from plan/,
	],
	['partial mode for complete release', [summary], true, /full verification/],
]) {
	test(`rejects ${reason} before querying npm`, async () => {
		const unexpected = () => assert.fail('Unexpected registry operation');
		await assert.rejects(
			verifyPublication({
				plan,
				commit,
				summaries,
				partial,
				verify: unexpected,
				smoke: unexpected,
			}),
			message,
		);
	});
}

test('the release manifest must cover all four npm packages at one version', () => {
	const check = (entries) => checkPlan({ commit, packages: entries }, entries, commit);
	check(packages.toReversed());
	assert.throws(() => check(packages.slice(1)), /all LitLupe packages/);
	assert.throws(() => check(packages.with(0, packages[1])), /all LitLupe packages/);
	assert.throws(
		() => check(packages.with(0, { ...packages[0], version: '0.0.0' })),
		/shared version/,
	);
});

test('pending stages are checked against the original plan after partial approval', () => {
	verifyStages(plan, retry, commit, staged, true);
	assert.throws(() => verifyStages(plan, summary, commit, staged, true), /full verification/);
	assert.throws(
		() =>
			verifyStages(
				plan,
				{ publishedPackages: [{ ...second, integrity: first.integrity }] },
				commit,
				staged,
				true,
			),
		/differ from plan/,
	);
});
