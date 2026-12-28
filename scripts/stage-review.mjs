import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { debuglog } from 'node:util';

import { checkArchive, checkStage, checkSummary, stageIdPattern } from './release-plan.mjs';

const fallback =
	'Set up or rotate the LitLupe read-only token, or use --npm-login with an authenticated npm CLI.';

function keychainEnv(cwd, run, platform) {
	assert(platform === 'darwin', `Keychain requires macOS. ${fallback}`);
	const result = run(
		'/usr/bin/security',
		['find-generic-password', '-s', 'litlupe.npm.verify', '-a', 'klinaker', '-w'],
		{ encoding: 'utf8', env: {}, cwd },
	);
	const token = result.stdout?.trim();
	assert(
		result.status === 0 && /^npm_[a-zA-Z0-9_-]+$/.test(token),
		`Keychain unavailable. ${fallback}`,
	);
	const userconfig = join(cwd, 'npmrc');
	writeFileSync(userconfig, '//registry.npmjs.org/:_authToken=${LITLUPE_NPM_TOKEN}\n', {
		mode: 0o600,
	});
	return {
		HOME: cwd,
		PATH: `${dirname(process.execPath)}:/usr/bin:/bin`,
		NPM_CONFIG_GLOBALCONFIG: '/dev/null',
		NPM_CONFIG_USERCONFIG: userconfig,
		LITLUPE_NPM_TOKEN: token,
	};
}

function reader(cwd, login, run, platform) {
	const env = login ? process.env : keychainEnv(cwd, run, platform);
	const npm = login ? 'npm' : join(dirname(process.execPath), 'npm');

	function read(...args) {
		const { status, stdout } = run(
			npm,
			[
				...args,
				'--registry=https://registry.npmjs.org/',
				'--logs-max=0',
				'--no-update-notifier',
				`--cache=${join(cwd, 'cache')}`,
			],
			{ cwd, env, timeout: 30000, encoding: 'utf8' },
		);
		if (status !== 0 || (!login && stdout.includes(env.LITLUPE_NPM_TOKEN))) {
			throw new Error(
				`npm ${args.join(' ')} failed. Check npm 11.15+, registry access and authentication. ${fallback}`,
			);
		}
		return stdout;
	}

	function view(id) {
		assert.match(id, stageIdPattern);
		return JSON.parse(read('stage', 'view', id, '--json'));
	}

	return {
		whoami: () => read('whoami').trim(),
		list: () => JSON.parse(read('stage', 'list', '--json')),
		view,
		download({ stageId, name, version }) {
			read('stage', 'download', stageId, '--json');
			const filename = `${name.slice(1).replace('/', '-')}-${version}-${stageId}.tgz`;
			return readFileSync(join(cwd, filename));
		},
	};
}

function checkInventory(stages, expected) {
	const actual = stages
		.filter(({ packageName }) => packageName.startsWith('@litlupe/'))
		.map(({ packageName, version, tag, id }) => `${packageName}@${version} ${tag} ${id}`)
		.sort();
	const planned = expected
		.map(({ name, version, stageId }) => `${name}@${version} latest ${stageId}`)
		.sort();
	assert.deepEqual(
		actual,
		planned,
		'Unexpected or missing LitLupe stages. Reconcile before continuing.',
	);
}

function describe({ packageName, version, tag, id, status, actor, actorType, shasum }) {
	return `${packageName}@${version} ${tag} ${id} ${status} ${JSON.stringify({ actor, actorType, shasum })}`;
}

function waitForStages(npm, entries, clock) {
	const deadline = clock.now() + 10 * 60_000;
	for (let delay = 2000; ; delay = Math.min(30000, delay * 2)) {
		const stages = entries.map((pkg) => {
			const metadata = npm.view(pkg.stageId);
			checkStage(pkg, metadata);
			assert(
				['staged', 'validating'].includes(metadata.status),
				`${pkg.name} is ${metadata.status}, not awaiting approval. Reconcile partial approvals or validation errors.`,
			);
			return { pkg, metadata };
		});
		const waiting = stages.filter(({ metadata }) => metadata.status === 'validating');
		if (!waiting.length) {
			return stages;
		}
		const status = `${stages.length - waiting.length}/${stages.length} staged, validating ${waiting.map(({ metadata }) => metadata.id).join(', ')}`;
		assert(
			clock.now() + delay <= deadline,
			`Validation timed out. ${status}. Retry verification only.`,
		);
		process.stderr.write(`${status}. Checking again in ${delay / 1000}s.\n`);
		clock.sleep(delay);
	}
}

function inventory(npm) {
	return JSON.stringify(
		npm
			.list()
			.filter((s) => s.packageName.startsWith('@litlupe/'))
			.map(({ id, packageName, version, tag, status }) => ({
				id,
				packageName,
				version,
				tag,
				status,
			})),
	);
}

export function review(
	{ login, stageId, plan, evidence, commit, partial, list },
	run = spawnSync,
	platform = process.platform,
	clock = {
		now: Date.now,
		sleep: (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
	},
) {
	assert(!debuglog('child_process').enabled, 'Unset NODE_DEBUG before reading credentials.');
	const cwd = mkdtempSync(join(tmpdir(), 'litlupe-stage-'));
	try {
		const npm = reader(cwd, login, run, platform);
		const account = npm.whoami();
		assert.equal(account, 'klinaker', 'Unexpected npm verification account');
		if (list) {
			return inventory(npm);
		}
		if (stageId !== undefined) {
			return describe(npm.view(stageId)) + '\n';
		}
		if (plan === undefined) {
			checkInventory(npm.list(), []);
			return `Authenticated as ${account}. No pending LitLupe stages.\n`;
		}
		checkSummary(plan, evidence, commit, partial);
		const entries = evidence.publishedPackages;
		checkInventory(npm.list(), entries);
		const stages = waitForStages(npm, entries, clock);
		for (const { pkg } of stages) {
			checkArchive(pkg, npm.download(pkg));
		}
		checkInventory(npm.list(), entries);
		return stages
			.map(({ metadata, pkg }) => `Verified ${describe(metadata)} ${pkg.integrity}\n`)
			.join('');
	} finally {
		rmSync(cwd, { recursive: true, force: true });
	}
}
