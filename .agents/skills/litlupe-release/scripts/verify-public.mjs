import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

import { smoke } from './smoke.mjs';

const registry = 'https://registry.npmjs.org';
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const [planFile, evidence, ...extra] = process.argv.slice(2);
assert(
	planFile && evidence && !extra.length,
	'Usage: node verify-public.mjs PLAN.json SUMMARY.json|--actions',
);
const { commit, packages } = read(planFile);
assert.equal(
	commit,
	execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
	'Run from the approved release commit',
);
const versions = new Map(
	['web-component-analyzer', 'analyzer', 'ts-plugin', 'language-server'].map((dir) => {
		const { name, version } = read(`packages/${dir}/package.json`);
		assert.equal(name, `@litlupe/${dir}`);
		return [name, version];
	}),
);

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

const approved = fingerprints(packages);
if (evidence === '--actions') {
	process.stdout.write(
		'No pnpm summary supplied. Verify Actions logs, run SHA and provenance separately.\n',
	);
} else {
	assert.deepEqual(
		fingerprints(read(evidence).publishedPackages),
		approved,
		'Publication differs from plan',
	);
	process.stdout.write('Publication summary matches the approved plan\n');
}

async function request(url, readBody) {
	const signal = AbortSignal.timeout(30000);
	try {
		const res = await fetch(url, { redirect: 'error', signal });
		if (res.status === 404 || res.status === 429 || res.status >= 500) {
			await res.body?.cancel();
			return null;
		}
		assert(res.ok, `${url} returned ${res.status}`);
		return await readBody(res);
	} catch (error) {
		if (signal.aborted || error.name === 'TimeoutError') {
			return null;
		}
		throw error;
	}
}

async function pending({ name, version, integrity }) {
	const metadata = await request(`${registry}/${name.replace('/', '%2f')}`, (res) => res.json());
	const entry = metadata?.versions?.[version];
	if (!entry) {
		return 'metadata';
	}
	assert.equal(entry.name, name);
	assert.equal(entry.version, version);
	assert.match(entry.repository.url, /^(git\+)?https:\/\/github\.com\/klinaker\/litlupe(\.git)?$/);
	assert.equal(entry.dist.integrity, integrity, `${name} metadata integrity mismatch`);
	if (metadata['dist-tags']?.latest !== version) {
		return 'latest';
	}
	const url = new URL(entry.dist.tarball);
	assert.equal(url.origin, registry);
	const archive = await request(url, (res) => res.arrayBuffer());
	if (!archive) {
		return 'tarball';
	}
	const hash = createHash('sha512').update(new Uint8Array(archive)).digest('base64');
	assert.equal(`sha512-${hash}`, integrity, `${name} downloaded bytes differ from plan`);
	process.stdout.write(`${name}@${version} latest and download verified ${integrity}\n`);
}

async function verify(pkg) {
	const deadline = Date.now() + 15 * 60_000;
	for (let delay = 5000; ; delay = Math.min(delay * 2, 60000)) {
		const waiting = await pending(pkg);
		if (!waiting) {
			return;
		}
		assert(
			Date.now() + delay <= deadline,
			`${pkg.name} still waiting for ${waiting}. Reconcile before retrying.`,
		);
		process.stdout.write(
			`${pkg.name} waiting for ${waiting}, checking again in ${delay / 1000}s\n`,
		);
		await sleep(delay);
	}
}

await Promise.all(packages.map(verify));
smoke(versions);
