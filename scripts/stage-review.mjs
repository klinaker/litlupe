import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { debuglog } from 'node:util';

import { stageIdPattern, verifyStages } from './release-plan.mjs';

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
			{ cwd, env, encoding: 'utf8' },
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
		inspect({ stageId, name, version }) {
			const metadata = view(stageId);
			read('stage', 'download', stageId, '--json');
			const filename = `${name.slice(1).replace('/', '-')}-${version}-${stageId}.tgz`;
			return { metadata, archive: readFileSync(join(cwd, filename)) };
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

export function review(
	{ login, stageId, plan, evidence, commit, partial },
	run = spawnSync,
	platform = process.platform,
) {
	assert(!debuglog('child_process').enabled, 'Unset NODE_DEBUG before reading credentials.');
	const cwd = mkdtempSync(join(tmpdir(), 'litlupe-stage-'));
	try {
		const npm = reader(cwd, login, run, platform);
		const account = npm.whoami();
		assert.equal(account, 'klinaker', 'Unexpected npm verification account');
		if (stageId !== undefined) {
			return describe(npm.view(stageId)) + '\n';
		}
		if (plan === undefined) {
			checkInventory(npm.list(), []);
			return `Authenticated as ${account}. No pending LitLupe stages.\n`;
		}
		const verified = verifyStages(plan, evidence, commit, npm.inspect, partial);
		checkInventory(npm.list(), evidence.publishedPackages);
		return verified
			.map(({ metadata, integrity }) => `Verified ${describe(metadata)} ${integrity}\n`)
			.join('');
	} finally {
		rmSync(cwd, { recursive: true, force: true });
	}
}
