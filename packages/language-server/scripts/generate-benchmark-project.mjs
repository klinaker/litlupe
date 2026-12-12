import { mkdirSync, readdirSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [outArg, ...args] = process.argv.slice(2);
const components =
	args.length === 0
		? 1800
		: args[0] === '--components' && args.length === 2
			? Number(args[1])
			: NaN;
if (!outArg || !Number.isInteger(components) || components < 2) {
	throw new Error(
		'Usage: node scripts/generate-benchmark-project.mjs OUT_DIR [--components N (>=2)]',
	);
}
const out = path.resolve(outArg);
if (existsSync(out) && readdirSync(out).length) {
	throw new Error('Output directory must be empty');
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'package.json'));
mkdirSync(path.join(out, 'node_modules'), { recursive: true });
symlinkSync(path.dirname(require.resolve('lit')), path.join(out, 'node_modules/lit'), 'dir');
symlinkSync(
	path.dirname(require.resolve('typescript/package.json')),
	path.join(out, 'node_modules/typescript'),
	'dir',
);
const write = (file, text) => writeFileSync(path.join(out, file), text);
write(
	'package.json',
	JSON.stringify({ name: 'lit-synthetic-benchmark', private: true, type: 'module' }, null, 2),
);
write(
	'tsconfig.json',
	JSON.stringify(
		{
			compilerOptions: {
				target: 'ES2022',
				module: 'ESNext',
				moduleResolution: 'Bundler',
				strict: true,
				experimentalDecorators: true,
				useDefineForClassFields: false,
				skipLibCheck: true,
				noEmit: true,
			},
			include: ['**/*.ts'],
		},
		null,
		2,
	),
);
const groups = Math.ceil(components / 9);
mkdirSync(path.join(out, 'types'));
mkdirSync(path.join(out, 'components'));
for (let i = 0; i < groups; i++) {
	write(
		`types/model-${i}.ts`,
		`export interface Model${i} { id: string; label: string; count: number; active: boolean; }
export type Mode${i} = 'compact' | 'expanded';
export const model${i}: Model${i} = { id: '${i}', label: 'Item ${i}', count: ${i}, active: true };
`,
	);
}
for (let i = 0; i < components; i++) {
	const group = Math.floor(i / 9),
		peer = i > 0 ? i - 1 : 1;
	write(
		`components/element-${i}.ts`,
		`import { LitElement, html, css } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { repeat } from 'lit/directives/repeat.js';
import { classMap } from 'lit/directives/class-map.js';
import { model${group}, type Model${group}, type Mode${group} } from '../types/model-${group}.js';
${i % 30 !== 0 ? `import './element-${peer}.js';` : ''}
/** A synthetic item editor. @fires {CustomEvent<string>} item-change */
@customElement('bench-element-${i}')
export class Element${i} extends LitElement {
  static styles = css\`:host { display: block; } .active { font-weight: bold; }\`;
  @property({ type: String }) label = 'Item ${i}';
  @property({ type: Number }) count = ${i};
  @property({ type: Boolean }) active = false;
  @property({ attribute: false }) model: Model${group} = model${group};
  @property() mode: Mode${group} = 'compact';
  @state() private selected = false;
  private onChange = () => { this.selected = !this.selected; this.dispatchEvent(new CustomEvent('item-change', { detail: this.label })); };
  render() { return html\`<section class=\${classMap({ active: this.active })}>
    <button @click=\${this.onChange} ?disabled=\${!this.active}>\${this.model.label}</button>
    ${i % 30 !== 0 ? `<bench-element-${peer} .label=\${this.label} .count=\${this.count} mode="compact" @item-change=\${this.onChange}></bench-element-${peer}>` : ''}
    \${repeat([this.model], item => item.id, item => html\`<span title=\${item.label}>\${item.count}</span>\`)}
  </section>\`; }
}
`,
	);
}
write(
	'app.ts',
	`import { html } from 'lit';
${Array.from({ length: Math.ceil(components / 30) }, (_, group) => `import './components/element-${Math.min(components - 1, group * 30 + 29)}.js';`).join('\n')}
export const view = html\`<bench-element-1 .label=\${'hello'} .count=\${42} mode="compact" @item-change=\${() => {}}></bench-element-1>\`;
`,
);
console.log(
	`Generated ${components} components, ${groups} shared type modules and app.ts in ${out}`,
);
console.log(
	`node scripts/benchmark-server.mjs --backend automatic ${out} ${path.join(out, 'app.ts')}`,
);
