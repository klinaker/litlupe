import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

import { checkPlan, verifyPublication, verifyStages, versions } from './release-plan.mjs';
import { review } from './stage-review.mjs';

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

const credential = 'npm_' + randomUUID().replaceAll('-', '');
const full = { plan, evidence: summary, commit };
const pending = summary.publishedPackages.map((pkg) => ({
	...staged(pkg).metadata,
	actor: 'GitHub Actions',
	actorType: 'automation',
}));
const experiment = {
	...pending[0],
	version: '1.0.1-token-test',
	tag: 'token-test',
	id: randomUUID(),
};

function fakeNpm(t, inventory = [], login = false) {
	const commands = [];
	const run = (file, args, { cwd, env }) => {
		t.after(() => assert(!existsSync(cwd)));
		assert(!args.join(' ').includes(credential));
		if (file === '/usr/bin/security') {
			assert(!login);
			assert.deepEqual(args, [
				'find-generic-password',
				'-s',
				'litlupe.npm.verify',
				'-a',
				'klinaker',
				'-w',
			]);
			assert.deepEqual(env, {});
			return { status: 0, stdout: credential + '\n' };
		}
		assert(args.includes('--registry=https://registry.npmjs.org/'));
		assert(args.includes('--logs-max=0'));
		assert(args.includes(`--cache=${join(cwd, 'cache')}`));
		if (login) {
			assert(env === process.env);
		} else {
			assert.equal(file, join(dirname(process.execPath), 'npm'));
			assert.equal(env.HOME, cwd);
			assert.equal(env.NPM_CONFIG_GLOBALCONFIG, '/dev/null');
			assert.equal(env.LITLUPE_NPM_TOKEN, credential);
			assert.equal(env.NODE_OPTIONS, undefined);
			assert.equal(env.NPM_TOKEN, undefined);
			assert.equal(dirname(env.NPM_CONFIG_USERCONFIG), cwd);
			assert.equal(statSync(env.NPM_CONFIG_USERCONFIG).mode & 0o777, 0o600);
			assert.equal(
				readFileSync(env.NPM_CONFIG_USERCONFIG, 'utf8'),
				'//registry.npmjs.org/:_authToken=${LITLUPE_NPM_TOKEN}\n',
			);
		}
		const [command, subcommand, id] = args;
		commands.push(command === 'whoami' ? command : `${command} ${subcommand}`);
		if (command === 'whoami') {
			return { status: 0, stdout: 'klinaker\n' };
		}
		assert.equal(command, 'stage');
		if (subcommand === 'list') {
			return { status: 0, stdout: JSON.stringify(inventory) };
		}
		const item = pending.find((stage) => stage.id === id);
		if (subcommand === 'view') {
			return { status: 0, stdout: JSON.stringify(item) };
		}
		assert.equal(subcommand, 'download');
		const name = item.packageName;
		writeFileSync(join(cwd, `${name.slice(1).replace('/', '-')}-${item.version}-${id}.tgz`), name);
		return { status: 0, stdout: '' };
	};
	return { run, commands };
}

test('preflight isolates npm authentication and refuses any pending LitLupe version', (t) => {
	const { run, commands } = fakeNpm(t, [{ packageName: '@other/package' }]);
	assert.match(review({}, run, 'darwin'), /klinaker/);
	assert.deepEqual(commands, ['whoami', 'stage list']);
	assert.throws(() => review({}, fakeNpm(t, [experiment]).run, 'darwin'), /Unexpected or missing/);
});

test('only an explicit login fallback uses existing npm configuration', (t) => {
	const { run } = fakeNpm(t, [], true);
	assert.throws(() => review({}, run, 'linux'), /--npm-login/);
	assert.match(review({ login: true }, run, 'linux'), /klinaker/);
});

test('failed Keychain and npm reads never print credentials or retry with other access', () => {
	for (const failAt of [1, 2, 3]) {
		let calls = 0;
		const run = () => {
			if (++calls === failAt) {
				return { status: 1, stderr: credential, stdout: '' };
			}
			return { status: 0, stdout: calls === 1 ? credential : 'klinaker' };
		};
		assert.throws(
			() => review({}, run, 'darwin'),
			(error) => {
				assert.match(error.message, /--npm-login/);
				assert(!error.stack.includes(credential));
				return true;
			},
		);
		assert.equal(calls, failAt);
	}
});

test('rejects a malformed Keychain entry and suppresses unexpected token output', () => {
	for (const secret of [credential + '\nregistry=other', credential]) {
		let calls = 0;
		const run = () => {
			calls++;
			return { status: 0, stdout: secret };
		};
		assert.throws(
			() => review({}, run, 'darwin'),
			(error) => error.message.includes('--npm-login') && !error.stack.includes(credential),
		);
		assert.equal(calls, secret === credential ? 2 : 1);
	}
});

test('checks the verification account before listing stages', () => {
	const run = (file) => ({
		status: 0,
		stdout: file === '/usr/bin/security' ? credential : 'other',
	});
	assert.throws(() => review({}, run, 'darwin'), /Unexpected npm verification account/);
});

test('handoff reports every verified identity, publisher and independent digest together', (t) => {
	const { run, commands } = fakeNpm(t, pending.toReversed());
	const result = review(full, run, 'darwin');
	assert(!result.includes(credential));
	assert.equal(result.trim().split('\n').length, 4);
	for (const { name, version, stageId, integrity } of summary.publishedPackages) {
		const line = result.split('\n').find((row) => row.includes(stageId));
		assert(line.includes(`${name}@${version} latest`));
		assert(line.includes(integrity));
		assert(line.includes('GitHub Actions'));
	}
	assert.equal(commands.filter((c) => c === 'stage download').length, 4);
});

test('additional, missing or substituted stages block handoff even if all four downloads match', (t) => {
	for (const stages of [[...pending, experiment], pending.slice(1), pending.with(0, experiment)]) {
		assert.throws(() => review(full, fakeNpm(t, stages).run, 'darwin'), /Unexpected or missing/);
	}
});

test('partial review hands off only the verified pending IDs', (t) => {
	const remaining = pending.filter((stage) => stage.id !== first.stageId);
	const request = { ...full, evidence: retry, partial: true };
	const result = review(request, fakeNpm(t, remaining).run, 'darwin');
	assert(!result.includes(first.stageId));
	assert(remaining.every(({ id }) => result.includes(id)));
	assert.throws(() => review(request, fakeNpm(t, pending).run, 'darwin'), /Unexpected or missing/);
});

test('recovery view accepts only a stage ID and never reports verification', (t) => {
	const { run, commands } = fakeNpm(t);
	const result = review({ stageId: first.stageId }, run, 'darwin');
	assert(result.includes(first.stageId));
	assert(!result.includes('Verified'));
	assert.throws(() => review({ stageId: '--registry=other' }, run, 'darwin'));
	assert.deepEqual(commands, ['whoami', 'stage view', 'whoami']);
});
