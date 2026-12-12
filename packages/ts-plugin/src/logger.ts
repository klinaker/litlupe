import type * as tsServer from 'typescript/lib/tsserverlibrary.js';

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
	override level = LitLupeLoggerLevel.OFF;

	private tsLogger: tsServer.server.Logger | undefined = undefined;

	/**
	 * Call this with the TS Server's logger so that we can log to the TS server logs.
	 *
	 * Access in VS Code via > TypeScript: Open TS Server log
	 */
	setTsServerLogging(tsLogger: tsServer.server.Logger | undefined): void {
		this.tsLogger = tsLogger;
	}

	/**
	 * Logs if this.level >= DEBUG
	 * @param args
	 */
	override debug(...args: any[]): void {
		this.appendLogWithLevel(LitLupeLoggerLevel.DEBUG, ...args);
	}

	/**
	 * Logs if this.level >= ERROR
	 * @param args
	 */
	override error(...args: any[]): void {
		this.appendLogWithLevel(LitLupeLoggerLevel.ERROR, ...args);
	}

	/**
	 * Logs if level >= WARN
	 * @param args
	 */
	override warn(...args: any[]): void {
		this.appendLogWithLevel(LitLupeLoggerLevel.WARN, ...args);
	}

	/**
	 * Logs if level >= VERBOSE
	 * @param args
	 */
	override verbose(...args: any[]): void {
		this.appendLogWithLevel(LitLupeLoggerLevel.VERBOSE, ...args);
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

	/**
	 * Appends a log if this.level >= level
	 * @param level
	 * @param args
	 */
	private appendLogWithLevel(level: LitLupeLoggerLevel, ...args: any[]) {
		if (this.level >= level) {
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
				(level === LitLupeLoggerLevel.ERROR ? 'Err' : 'Info') as tsServer.server.Msg,
			);
		}
	}

	private getLogLevelPrefix(level: LitLupeLoggerLevel) {
		return `[${new Date().toLocaleString()}] [${this.severityPrefix(level)}] `;
	}
}
