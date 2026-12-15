import type ts from 'typescript';

import { DefaultLitLupeLogger, LitLupeLoggerLevel } from '@litlupe/analyzer';
import { appendFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { inspect } from 'util';

const LOG_FILE_NAME = 'litlupe.log';

/**
 * This class takes care of logging while fixing issues regarding the TypeScript service logger.
 * It logs to a file called "litlupe.log" in the workspace directory.
 */
export class Logger extends DefaultLitLupeLogger {
	private tsLogger?: ts.server.Logger;

	/**
	 * Call this with the TS Server's logger so that we can log to the TS server logs.
	 *
	 * Access in VS Code via > TypeScript: Open TS Server log
	 */
	setTsServerLogging(tsLogger: ts.server.Logger | undefined): void {
		this.tsLogger = tsLogger;
	}

	private logPath = join(process.cwd(), LOG_FILE_NAME);

	set cwd(cwd: string) {
		this.logPath = join(cwd, LOG_FILE_NAME);
	}

	/**
	 * Resets the log file.
	 */
	resetLogs(): void {
		if (this.level > LitLupeLoggerLevel.OFF) {
			try {
				writeFileSync(this.logPath, '');
			} catch (error) {
				this.tsLogger?.info?.(String(error));
			}
		}
	}

	protected override log(level: LitLupeLoggerLevel, ...args: unknown[]): void {
		if (level > this.level) {
			return;
		}
		const prefix = this.getLogLevelPrefix(level);
		const message = inspect(args, {
			colors: true,
			depth: 6,
			breakLength: 50,
			maxArrayLength: 10,
		});
		try {
			appendFileSync(this.logPath, `${prefix}${message}\n`);
		} catch {
			// ignore
		}
		this.tsLogger?.msg(
			`[@litlupe/ts-plugin] ${message}`,
			(level === LitLupeLoggerLevel.ERROR ? 'Err' : 'Info') as ts.server.Msg,
		);
	}

	private getLogLevelPrefix(level: LitLupeLoggerLevel) {
		return `[${new Date().toLocaleString()}] [${this.severityPrefix(level)}] `;
	}
}
