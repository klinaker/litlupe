import assert from 'node:assert/strict';

import { checkoutCommit, read } from './release-plan.mjs';
import { review } from './stage-review.mjs';

const args = process.argv.slice(2);
const login = args[0] === '--npm-login';
if (login) {
	args.shift();
}
const [planFile, ...files] = args;
const partial = files[0] === '--partial';
if (partial) {
	files.shift();
}
const usage =
	'Usage: node scripts/verify-staged.mjs [--npm-login] (--preflight | --list | --view ID | PLAN.json [--partial] SUMMARY.json)';

function request() {
	if (planFile === '--list' && args.length === 1) {
		return { login, list: true };
	}
	if (planFile === '--preflight' && args.length === 1) {
		return { login };
	}
	if (planFile === '--view' && args.length === 2) {
		return { login, stageId: args[1] };
	}
	assert(planFile && !planFile.startsWith('-') && files.length === 1, usage);
	return {
		login,
		plan: read(planFile),
		evidence: read(files[0]),
		commit: checkoutCommit(),
		partial,
	};
}

process.stdout.write(review(request()));
