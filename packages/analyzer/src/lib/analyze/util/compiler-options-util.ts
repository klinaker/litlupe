export function decoratorSettings(
	options: { experimentalDecorators?: boolean; useDefineForClassFields?: boolean; target?: number },
	es2022: number,
) {
	return {
		experimentalDecorators: options.experimentalDecorators === true,
		useDefineForClassFields:
			options.useDefineForClassFields ?? (options.target == null || options.target >= es2022),
	};
}

/**
 * Determines whether a TypeScript program requires explicit JS extensions on relative ESM imports.
 */
export function usesExplicitImportExtensions(
	options: { module?: number; moduleResolution?: number },
	enums: {
		ModuleResolutionKind: { Unknown?: number; Node16: number; NodeNext: number };
		ModuleKind: { Node16: number; Node18: number; Node20: number; NodeNext: number };
	},
): boolean {
	const { ModuleResolutionKind, ModuleKind } = enums;
	const resolution = options.moduleResolution;
	if (resolution != null && resolution !== ModuleResolutionKind.Unknown) {
		return (
			resolution === ModuleResolutionKind.Node16 || resolution === ModuleResolutionKind.NodeNext
		);
	}
	return (
		options.module === ModuleKind.Node16 ||
		options.module === ModuleKind.Node18 ||
		options.module === ModuleKind.Node20 ||
		options.module === ModuleKind.NodeNext
	);
}
