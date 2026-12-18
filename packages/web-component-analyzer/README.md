# @litlupe/web-component-analyzer

Analysis engine for web components: given a TypeScript program (via `CompilerOperation`), it finds component declarations (custom elements, LitElement, LWC, JSDoc-annotated classes, JSX) and extracts their members, events, slots, CSS parts, and CSS properties.

Requires Node.js `^24 || ^26` on Linux or macOS (Apple Silicon). The analyzer installs its own TypeScript 6 compiler for standalone text analysis. Your project can keep its own TypeScript version.

This package is a **maintained fork of the abandoned [`runem/web-component-analyzer`](https://github.com/runem/web-component-analyzer)**, maintained in the [klinaker/litlupe](https://github.com/klinaker/litlupe) monorepo and published as an ESM-only package on npm.

Scope: the analyze API (`analyzeHTMLElement`, `analyzeSourceFile`, `analyzeText`, compiler operation interfaces, and `TypeScript6Compiler`) and its types.

## Usage

```ts
import { analyzeText, createTypeScript6TextOperation } from '@litlupe/web-component-analyzer';

const text =
	'class MyElement extends HTMLElement {} customElements.define("my-element", MyElement);';
const operation = createTypeScript6TextOperation(text);
try {
	const result = analyzeText(text, operation);
	console.log(result.results);
} finally {
	operation.close();
}
```

### Custom-element metadata contract

For native custom elements, `customElements.define()` supplies the tag name, public writable properties and accessors are collected across the inheritance chain, and static `observedAttributes` getters or constant arrays declare public attributes. Calls to `getAttribute()` or `setAttribute()` alone do not publish attributes; use JSDoc `@attr` / `@prop` tags when metadata cannot be inferred. See [docs/jsdoc.md](https://github.com/klinaker/litlupe/blob/main/docs/jsdoc.md) for the full JSDoc reference.

## License

MIT. The MIT license text and the original upstream copyright line are retained; see [LICENSE.md](https://github.com/klinaker/litlupe/blob/main/packages/web-component-analyzer/LICENSE.md).
