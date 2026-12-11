import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		include: ['src/test/**/*.ts'],
		exclude: ['src/test/helpers/**', 'src/test/flavors/lwc/comp/**'],
		testTimeout: 60_000,
		// Modest cap: each worker loads a TypeScript copy; uncapped CPU-count parallelism can OOM.
		maxWorkers: 4,
	},
});
