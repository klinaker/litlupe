import chalk from 'chalk';

import type { CompilerFileInfo as SourceFile } from '../../analyze/compiler-interface.js';
import type { LitDiagnostic } from '../../analyze/types/lit-diagnostic.js';
import type { AnalysisStats, DiagnosticFormatter } from './diagnostic-formatter.js';

import { lineAndCharacter } from './util.js';
import { generalReport, markText, relativeFileName } from './util.js';

export class CodeDiagnosticFormatter implements DiagnosticFormatter {
	report(stats: AnalysisStats): string | undefined {
		return generalReport(stats);
	}

	diagnosticTextForFile(file: SourceFile, diagnostics: LitDiagnostic[]): string | undefined {
		if (diagnostics.length === 0) {
			return undefined;
		}

		const diagnosticText = diagnostics
			.map((diagnostic) => diagnosticTextForFile(file, diagnostic))
			.join('\n');

		return `
${chalk.underline(`${relativeFileName(file.fileName)}`)}
${diagnosticText}`;
	}
}

function diagnosticTextForFile(file: SourceFile, diagnostic: LitDiagnostic) {
	const MAX_LINE_WIDTH = 50;
	const MIN_MESSAGE_PADDING = 10;

	// Get line and character of start position
	const lineContext = lineAndCharacter(file.text, diagnostic.location.start);

	// Get start and end position of the line
	let linePositionRange = {
		start: file.text.lastIndexOf('\n', diagnostic.location.start - 1) + 1,
		end:
			file.text.slice(diagnostic.location.start).search(/[\r\n]/) < 0
				? file.text.length
				: diagnostic.location.start + file.text.slice(diagnostic.location.start).search(/[\r\n]/),
	};

	// Modify the line position range if the width of the line exceeds MAX_LINE_WIDTH
	if (linePositionRange.end - linePositionRange.start > MAX_LINE_WIDTH) {
		// Calculate even padding to both sides
		const padding = Math.max(
			MIN_MESSAGE_PADDING,
			Math.round((MAX_LINE_WIDTH - (diagnostic.location.end - diagnostic.location.start)) / 2),
		);

		// Calculate new start and end position without exceeding the line position range
		const start = Math.max(linePositionRange.start, diagnostic.location.start - padding);
		const end = Math.min(linePositionRange.end, diagnostic.location.end + padding);

		linePositionRange = { start, end };
	}

	// Get the source file text on the position range
	const lineText = file.text.substring(linePositionRange.start, linePositionRange.end);

	// Highlight the error in the text
	// The highlighting range is offsetted by subtracting the line start position
	const highlightingColorFunction = (str: string) =>
		chalk.black(diagnostic.severity === 'error' ? chalk.bgRedBright(str) : chalk.bgYellow(str));

	const markedLine = markText(
		lineText,
		{
			start: diagnostic.location.start - linePositionRange.start,
			length: diagnostic.location.end - diagnostic.location.start,
		},
		highlightingColorFunction,
	).replace(/^\s*/, ' ');

	const block = [
		chalk.bold(`${diagnostic.message}${diagnostic.fixMessage ? ` ${diagnostic.fixMessage}` : ''}`),
		`${chalk.gray(`${lineContext.line + 1}:`)} ${markedLine}`,
		diagnostic.source == null ? undefined : chalk.gray(`${diagnostic.source}`),
	]
		.filter((line) => line != null)
		.map((line) => `    ${line}`)
		.join('\n');

	return `\n${block}\n`;
}
