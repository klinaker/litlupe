import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

import {
	checkoutCommit,
	checkRelease,
	read,
	verifyPublication,
} from '../../../../scripts/release-plan.mjs';
import { smoke } from './smoke.mjs';

const registry = 'https://registry.npmjs.org';
const [planFile, ...files] = process.argv.slice(2);
const partial = files[0] === '--partial';
if (partial) {
	files.shift();
}
const actions = !partial && files.length === 1 && files[0] === '--actions';
assert(
	planFile && files.length && (actions || files.every((file) => !file.startsWith('--'))),
	'Usage: node verify-public.mjs PLAN.json [--partial] SUMMARY.json ... | PLAN.json --actions',
);
const plan = read(planFile);
checkRelease(plan.packages);
if (actions) {
	process.stdout.write(
		'No pnpm summary supplied. Verify Actions logs, run SHA and provenance separately.\n',
	);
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

await verifyPublication({
	plan,
	commit: checkoutCommit(),
	summaries: actions ? [{ publishedPackages: plan.packages }] : files.map(read),
	partial,
	verify,
	smoke,
});
if (partial) {
	process.stdout.write(
		'Partial recovery only. Full verification and consumer tests still required.\n',
	);
}
