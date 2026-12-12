import { watchFile, unwatchFile, watch } from 'node:fs';
import path from 'node:path';
import { expect, it, vi } from 'vitest';

import { ProjectWatch } from '../lib/project-watch.js';

vi.mock('node:fs', async (importOriginal) => ({
	...(await importOriginal<typeof import('node:fs')>()),
	watch: vi.fn(() => {
		throw new Error('EMFILE');
	}),
	watchFile: vi.fn(),
	unwatchFile: vi.fn(),
}));

it('shares polling fallback and tracks added and removed external declarations', () => {
	const root = path.resolve('app');
	const local = path.join(root, 'index.ts');
	const a = path.resolve('shared/a.d.ts');
	const b = path.resolve('shared/b.d.ts');
	const notify = vi.fn();
	const watchers = new ProjectWatch(notify, vi.fn());
	watchers.update('one', [local, a], root);
	watchers.update('two', [a, b], root);
	expect(watch).toHaveBeenCalledTimes(1);
	expect(vi.mocked(watchFile).mock.calls.map(([file]) => file)).toEqual([a, b]);
	const refresh = vi.mocked(watchFile).mock.calls[0][2] as () => void;
	refresh();
	expect(notify.mock.calls.map(([project]) => project)).toEqual(['one', 'two']);
	watchers.update('two', [], root);
	expect(unwatchFile).toHaveBeenCalledWith(b, expect.any(Function));
	watchers.close();
	expect(unwatchFile).toHaveBeenCalledWith(a, refresh);
});
