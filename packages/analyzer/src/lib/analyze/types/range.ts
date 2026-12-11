export interface Range {
	start: number;
	end: number;
}

// Offsets and positions
export type DocumentOffset = number;

export type SourceFilePosition = number;

// Ranges
export type DocumentRange = { start: DocumentOffset; end: DocumentOffset } & { _brand: 'document' };

export type SourceFileRange = { start: SourceFilePosition; end: SourceFilePosition } & {
	_brand: 'sourcefile';
};
