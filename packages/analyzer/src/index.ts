export { readLitLupeConfigFromCompilerOptions } from './lib/analyze/litlupe-config.js';

export {
	TypeScript6Compiler,
	TypeScript6CompilerOperation,
} from './lib/analyze/typescript6-compiler.js';

export type {
	FormatCodeSettings,
	NativeHostHandler,
	NativeProject,
	Program,
	SourceFile,
	TypeChecker,
} from './lib/analyze/typescript6-compiler.js';

export * from './lib/analyze/litlupe.js';

export {
	DIAGNOSTIC_SOURCE,
	LIT_HTML_BOOLEAN_ATTRIBUTE_MODIFIER,
	LIT_HTML_EVENT_LISTENER_ATTRIBUTE_MODIFIER,
	LIT_HTML_PROP_ATTRIBUTE_MODIFIER,
	VERSION,
} from './lib/analyze/constants.js';

export type { LitHtmlAttributeModifier } from './lib/analyze/constants.js';

export * from './lib/analyze/litlupe-config.js';

export * from './lib/analyze/litlupe-context.js';

export * from './lib/analyze/litlupe-logger.js';

export * from './lib/analyze/default-litlupe-context.js';

export * from './lib/analyze/types/range.js';

export * from './lib/analyze/types/lit-closing-tag-info.js';

export * from './lib/analyze/types/lit-code-fix.js';

export * from './lib/analyze/types/lit-code-fix-action.js';

export * from './lib/analyze/types/lit-completion.js';

export * from './lib/analyze/types/lit-completion-details.js';

export * from './lib/analyze/types/lit-definition.js';

export * from './lib/analyze/types/lit-diagnostic.js';

export * from './lib/analyze/types/lit-format-edit.js';

export * from './lib/analyze/types/lit-quick-info.js';

export * from './lib/analyze/types/lit-rename-info.js';

export * from './lib/analyze/types/lit-rename-location.js';

export * from './lib/analyze/types/lit-target-kind.js';

export * from './lib/analyze/compiler-interface.js';

export * from './lib/analyze/perf-tracer.js';
