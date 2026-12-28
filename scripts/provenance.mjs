import assert from 'node:assert/strict';

const repository = 'https://github.com/klinaker/litlupe';
const ref = 'refs/heads/main';
const predicateType = 'https://slsa.dev/provenance/v1';

export function checkProvenance({ attestations }, { name, version, integrity }, commit, attempt) {
	assert.match(attempt, /^[1-9]\d*\/[1-9]\d*$/);
	const matches = attestations.filter((a) => a.predicateType === predicateType);
	assert.equal(matches.length, 1, 'Expected one SLSA attestation');
	const envelope = matches[0].bundle.dsseEnvelope;
	assert.equal(envelope.payloadType, 'application/vnd.in-toto+json');
	const statement = JSON.parse(Buffer.from(envelope.payload, 'base64'));
	assert.equal(statement._type, 'https://in-toto.io/Statement/v1');
	assert.equal(statement.predicateType, predicateType);
	assert.deepEqual(statement.subject, [
		{
			name: `pkg:npm/${name.replace('@', '%40')}@${version}`,
			digest: { sha512: Buffer.from(integrity.slice(7), 'base64').toString('hex') },
		},
	]);
	const { buildDefinition: build, runDetails: run } = statement.predicate;
	assert.equal(
		build.buildType,
		'https://slsa-framework.github.io/github-actions-buildtypes/workflow/v1',
	);
	assert.deepEqual(build.externalParameters.workflow, {
		repository,
		ref,
		path: '.github/workflows/release_npm.yml',
	});
	assert.equal(build.internalParameters.github.event_name, 'workflow_dispatch');
	assert.deepEqual(build.resolvedDependencies, [
		{ uri: `git+${repository}@${ref}`, digest: { gitCommit: commit } },
	]);
	assert.equal(run.builder.id, 'https://github.com/actions/runner/github-hosted');
	assert.equal(
		run.metadata.invocationId,
		`${repository}/actions/runs/${attempt.replace('/', '/attempts/')}`,
	);
}
