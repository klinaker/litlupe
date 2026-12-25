import { availableParallelism } from 'node:os';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		include: ['src/test/**/*.ts'],
		exclude: ['src/test/helpers/**', 'src/test/**/*.fixture.ts'],
		testTimeout: 60_000,
		// Each worker loads a TypeScript copy, so stay well below the CPU count to avoid running out of memory.
		maxWorkers: Math.min(8, Math.max(4, Math.floor(availableParallelism() / 2))),
	},
});
