import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, vi } from 'vitest';

import { fileIdentity } from '../lib/project-config.js';
import { compilerInputs, ProjectDocuments } from '../lib/project-documents.js';
import { ProjectScheduler } from '../lib/project-scheduler.js';

test('same-project aliases share one buffer without overwriting directly opened paths', async (t) => {
	const root = mkdtempSync(join(tmpdir(), 'lit-documents-'));
	const project = join(root, 'tsconfig.json');
	const file = join(root, 'widget.ts');
	const alias = join(root, 'linked.ts');
	const other = join(root, 'second.ts');
	writeFileSync(project, '{}');
	writeFileSync(file, 'export {};');
	symlinkSync(file, alias);
	symlinkSync(file, other);
	const session = new ProjectScheduler(() => assert.fail('unexpected worker'), {
		diagnostics: vi.fn(),
		log: vi.fn(),
		error: assert.fail,
		idle: vi.fn(),
	});
	session.configure({ disable: true });
	const discovered = vi.spyOn(session, 'discoveredImport');
	const state = { session, inputs: compilerInputs() };
	const buffers = new ProjectDocuments(
		new Map([[project, state]]),
		() => session,
		vi.fn(),
		vi.fn(),
		assert.fail,
	);
	buffers.setClientWatches(true);
	t.onTestFinished(async () => {
		buffers.dispose();
		await session.dispose();
		rmSync(root, { recursive: true, force: true });
	});
	const snapshot = {
		uri: pathToFileURL(file).href,
		languageId: 'typescript',
		version: 7,
		text: '// unsaved',
	};
	buffers.update(snapshot);
	assert.equal(buffers.owner(snapshot.uri), project);
	const publish = (...files: string[]) =>
		buffers.replaceInputs(project, state, Map.groupBy(files, fileIdentity));
	publish(file);
	assert.equal(discovered.mock.calls.length, 0);
	publish(alias, other, file);
	assert.equal(discovered.mock.calls.length, 1);
	const overlays = [alias, other].map((path) => ({
		...snapshot,
		inputUri: pathToFileURL(path).href,
	}));
	assert.deepEqual(buffers.imports(project), overlays);
	publish(alias, other, file);
	assert.equal(discovered.mock.calls.length, 1);
	const uri = pathToFileURL(alias).href;
	buffers.update({ ...snapshot, uri, text: '// separately edited' });
	assert.deepEqual(buffers.imports(project), []);
	buffers.close(uri);
	assert.deepEqual(buffers.imports(project), overlays);
	publish(file);
	assert.equal(discovered.mock.calls.length, 2);
	assert.deepEqual(buffers.imports(project), []);
});

test('editing a retargeted link moves the overlay and invalidates both consumers', async (t) => {
	const root = mkdtempSync(join(tmpdir(), 'lit-retarget-'));
	const alias = join(root, 'linked.ts');
	const files = ['first.ts', 'second.ts'].map((name) => join(root, name));
	const projects = new Map(
		files.map((file) => {
			writeFileSync(file, 'export {};');
			const session = new ProjectScheduler(() => assert.fail('unexpected worker'), {
				diagnostics: vi.fn(),
				log: vi.fn(),
				error: assert.fail,
				idle: vi.fn(),
			});
			vi.spyOn(session, 'importChanged');
			return [file, { session, inputs: compilerInputs(Map.groupBy([file], fileIdentity)) }];
		}),
	);
	const buffers = new ProjectDocuments(projects, assert.fail, vi.fn(), vi.fn(), assert.fail);
	buffers.setClientWatches(true);
	t.onTestFinished(async () => {
		buffers.dispose();
		for (const { session } of projects.values()) {
			await session.dispose();
		}
		rmSync(root, { recursive: true, force: true });
	});
	const uri = pathToFileURL(alias).href;
	const snapshot = { uri, languageId: 'typescript', version: 1, text: '// unsaved' };
	symlinkSync(files[0], alias);
	buffers.update(snapshot);
	assert.equal(buffers.imports(files[0]).length, 1);
	assert.deepEqual(buffers.imports(files[1]), []);
	rmSync(alias);
	symlinkSync(files[1], alias);
	const edited = { ...snapshot, version: 2, text: '// edited' };
	buffers.update(edited);
	assert.deepEqual(buffers.imports(files[0]), []);
	assert.deepEqual(buffers.imports(files[1]), [
		{ ...edited, inputUri: pathToFileURL(files[1]).href },
	]);
	assert.equal(vi.mocked(projects.get(files[0])!.session.importChanged).mock.calls.length, 2);
	assert.equal(vi.mocked(projects.get(files[1])!.session.importChanged).mock.calls.length, 1);
});
