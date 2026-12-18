# @litlupe/ts-plugin

TypeScript 6 language service (`tsserver`) plugin that adds type checking and code completion to lit-html templates.

Requires **TypeScript 6.x** (`peerDependencies`: `>=6.0.0 <7`) and Node.js `^24 || ^26` on Linux or macOS (Apple Silicon).

For LSP editors (including IntelliJ IDEA / WebStorm) or TypeScript 7 projects, use [`@litlupe/language-server`](https://github.com/klinaker/litlupe/tree/main/packages/language-server). For CLI / CI checks, use [`@litlupe/analyzer`](https://github.com/klinaker/litlupe/tree/main/packages/analyzer). Use one Lit editor provider per session.

## Installation

```sh
npm install -D @litlupe/ts-plugin
```

Register the plugin in your [`tsconfig.json`](https://www.typescriptlang.org/docs/handbook/tsconfig-json.html) (the `name` must match `@litlupe/ts-plugin`), then restart the TypeScript language server:

```json
{
	"compilerOptions": {
		"plugins": [
			{
				"name": "@litlupe/ts-plugin"
			}
		]
	}
}
```

## Configuration

The recommended way to configure rules across `@litlupe/ts-plugin`, the CLI, and `@litlupe/language-server` is a shared [`.litluperc.json`](https://github.com/klinaker/litlupe#shared-configuration). The nearest `.litluperc.json` overrides `tsconfig.json` plugin options; explicit host options take priority.

You can also pass options directly inside the `tsconfig.json` plugin entry (for example, `"strict": true` and `"rules": { "no-unknown-event": "warn" }`).

See [config.schema.json](https://github.com/klinaker/litlupe/blob/main/packages/analyzer/src/config.schema.json) for all supported options (`strict`, `rules`, `disable`, `logging`, `securitySystem`, `cwd`, `format`, `dontShowSuggestions`, `dontSuggestConfigChanges`, `htmlTemplateTags`, `cssTemplateTags`, `globalTags`, `globalAttributes`, `globalEvents`, `customHtmlData`, `maxProjectImportDepth`, `maxNodeModuleImportDepth`).

## Documentation

- [Rules reference](https://github.com/klinaker/litlupe/blob/main/docs/rules.md)
- [Documenting components with JSDoc](https://github.com/klinaker/litlupe/blob/main/docs/jsdoc.md)

## License

Licensed under [MIT](https://opensource.org/licenses/MIT).
