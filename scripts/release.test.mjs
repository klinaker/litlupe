import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

import { checkProvenance } from './provenance.mjs';
import { checkPlan, verifyPublication, versions } from './release-plan.mjs';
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

const full = { plan, evidence: summary, commit };
const pending = summary.publishedPackages.map(({ name, version, stageId }) => ({
	id: stageId,
	packageName: name,
	version,
	tag: 'latest',
	status: 'staged',
	actor: 'GitHub Actions',
	actorType: 'automation',
}));

test('checks every staged archive independently of summary order', (t) => {
	const { run, downloads } = fakeNpm(t, pending.toReversed());
	review(full, run, 'darwin');
	assert.deepEqual(
		downloads.sort(),
		packages.map((pkg) => pkg.name),
	);
});

test('rejects a manifest from another commit', (t) => {
	assert.throws(
		() =>
			review({ ...full, plan: { ...plan, commit: 'other' } }, fakeNpm(t, pending).run, 'darwin'),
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
		const { run, commands } = fakeNpm(t, pending);
		const evidence = { publishedPackages: entries };
		assert.throws(() => review({ ...full, evidence }, run, 'darwin'), message);
		assert.deepEqual(commands, ['whoami']);
	});
}

test('rejects altered bytes even with a matching summary', (t) => {
	const { run, archives } = fakeNpm(t, pending);
	archives.set(first.stageId, second.name);
	assert.throws(() => review(full, run, 'darwin'), /staged bytes differ/);
});

for (const field of ['id', 'packageName', 'version', 'tag']) {
	test(`rejects mismatched npm ${field}`, (t) => {
		const { run, views, downloads } = fakeNpm(t, pending);
		views.get(first.stageId)[field] = 'other';
		assert.throws(() => review(full, run, 'darwin'), /Wrong/);
		assert.deepEqual(downloads, []);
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
	test(`rejects npm status ${status}`, (t) => {
		const { run, views, downloads } = fakeNpm(t, pending);
		for (const stage of views.values()) {
			stage.status = status;
		}
		let elapsed = 0;
		const clock = {
			now: () => elapsed,
			sleep: (ms) => {
				elapsed += ms;
			},
		};
		assert.throws(
			() => review(full, run, 'darwin', clock),
			status === 'validating' ? /timed out.*0\/4 staged/ : /awaiting approval/,
		);
		assert.deepEqual(downloads, []);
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

test('pending stages are checked against the original plan after partial approval', (t) => {
	const { run } = fakeNpm(
		t,
		pending.filter((s) => s.id !== first.stageId),
	);
	const request = { ...full, partial: true };
	review({ ...request, evidence: retry }, run, 'darwin');
	assert.throws(() => review(request, run, 'darwin'), /full verification/);
	const evidence = { publishedPackages: [{ ...second, integrity: first.integrity }] };
	assert.throws(() => review({ ...request, evidence }, run, 'darwin'), /differ from plan/);
});

const credential = 'npm_' + randomUUID().replaceAll('-', '');
const experiment = {
	...pending[0],
	version: '1.0.1-token-test',
	tag: 'token-test',
	id: randomUUID(),
};

function fakeNpm(t, inventory = [], login = false) {
	const commands = [];
	const downloads = [];
	const views = new Map(pending.map((item) => [item.id, { ...item }]));
	const archives = new Map(pending.map((item) => [item.id, item.packageName]));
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
		const item = views.get(id);
		if (subcommand === 'view') {
			return { status: 0, stdout: JSON.stringify(item) };
		}
		assert.equal(subcommand, 'download');
		const name = item.packageName;
		downloads.push(name);
		writeFileSync(
			join(cwd, `${name.slice(1).replace('/', '-')}-${item.version}-${id}.tgz`),
			archives.get(id),
		);
		return { status: 0, stdout: '' };
	};
	return { run, commands, views, archives, downloads };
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
		const { run, downloads } = fakeNpm(t, stages);
		assert.throws(() => review(full, run, 'darwin'), /Unexpected or missing/);
		assert.deepEqual(downloads, []);
	}
});

test('a stage appearing during download blocks the handoff', (t) => {
	const inventory = [...pending];
	const { run } = fakeNpm(t, inventory);
	const changing = (file, args, opts) => {
		if (args[1] === 'download' && inventory.length === pending.length) {
			inventory.push(experiment);
		}
		return run(file, args, opts);
	};
	assert.throws(() => review(full, changing, 'darwin'), /Unexpected or missing/);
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

test('polls the same IDs with capped backoff and downloads only once after validation', (t) => {
	const { run, commands, views } = fakeNpm(t, pending);
	const delays = [];
	const viewed = [];
	const stage = views.get(first.stageId);
	stage.status = 'validating';
	const poll = (file, args, opts) => {
		if (args[1] === 'view') {
			viewed.push(args[2]);
		}
		return run(file, args, opts);
	};
	const clock = {
		now: () => 0,
		sleep: (ms) => {
			assert(!commands.includes('stage download'));
			delays.push(ms);
			if (delays.length === 6) {
				stage.status = 'staged';
			}
		},
	};
	assert.match(review(full, poll, 'darwin', clock), /Verified/);
	assert.deepEqual(delays, [2000, 4000, 8000, 16000, 30000, 30000]);
	assert.deepEqual(viewed, Array.from({ length: 7 }, () => pending.map((s) => s.id)).flat());
	assert.equal(commands.filter((c) => c === 'stage download').length, 4);
});

for (const status of ['validating', 'rejected', 'approved', 'failed']) {
	test(`partial staging with one ${status} ID never yields a handoff`, (t) => {
		const { run, commands, views } = fakeNpm(t, pending);
		views.get(first.stageId).status = status;
		let elapsed = 0;
		const clock = {
			now: () => elapsed,
			sleep: (ms) => {
				elapsed += ms;
				assert(elapsed <= 600000);
			},
		};
		assert.throws(
			() => review(full, run, 'darwin', clock),
			status === 'validating' ? /timed out.*3\/4 staged/ : /partial approvals/,
		);
		assert.equal(elapsed > 0, status === 'validating');
		assert(!commands.includes('stage download'));
	});
}

test('SLSA binds the exact package bytes, checkout, trusted workflow and accepted run attempt', () => {
	const repository = 'https://github.com/klinaker/litlupe';
	const ref = 'refs/heads/main';
	const predicateType = 'https://slsa.dev/provenance/v1';
	const statement = {
		_type: 'https://in-toto.io/Statement/v1',
		predicateType,
		subject: [
			{
				name: `pkg:npm/%40litlupe/analyzer@${first.version}`,
				digest: { sha512: createHash('sha512').update(first.name).digest('hex') },
			},
		],
		predicate: {
			buildDefinition: {
				buildType: 'https://slsa-framework.github.io/github-actions-buildtypes/workflow/v1',
				externalParameters: {
					workflow: { ref, repository, path: '.github/workflows/release_npm.yml' },
				},
				internalParameters: { github: { event_name: 'workflow_dispatch' } },
				resolvedDependencies: [{ uri: `git+${repository}@${ref}`, digest: { gitCommit: commit } }],
			},
			runDetails: {
				builder: { id: 'https://github.com/actions/runner/github-hosted' },
				metadata: { invocationId: `${repository}/actions/runs/123/attempts/2` },
			},
		},
	};
	const check = (value) => {
		const dsseEnvelope = {
			payloadType: 'application/vnd.in-toto+json',
			payload: Buffer.from(JSON.stringify(value)).toString('base64'),
		};
		checkProvenance(
			{ attestations: [{ predicateType, bundle: { dsseEnvelope } }] },
			first,
			commit,
			'123/2',
		);
	};
	check(statement);
	for (const mutate of [
		(s) => s.subject.push(s.subject[0]),
		(s) => {
			s.subject[0].digest.sha512 = 'abc';
		},
		(s) => {
			s.subject[0].name = 'other';
		},
		(s) => {
			s.predicate.buildDefinition.resolvedDependencies[0].digest.gitCommit = 'b'.repeat(40);
		},
		(s) => {
			s.predicate.runDetails.metadata.invocationId = `${repository}/actions/runs/124/attempts/2`;
		},
		(s) => {
			s.predicate.runDetails.metadata.invocationId = `${repository}/actions/runs/123/attempts/1`;
		},
		...['ref', 'path', 'repository'].map((key) => (s) => {
			s.predicate.buildDefinition.externalParameters.workflow[key] = 'other';
		}),
	]) {
		const changed = structuredClone(statement);
		mutate(changed);
		assert.throws(() => check(changed));
	}
});
