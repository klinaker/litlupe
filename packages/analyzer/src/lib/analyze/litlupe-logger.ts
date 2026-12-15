export interface LitLupeLogger {
	level: LitLupeLoggerLevel;
	debug(...args: any[]): void;
	error(...args: any[]): void;
	warn(...args: any[]): void;
	verbose(...args: any[]): void;
}

export enum LitLupeLoggerLevel {
	OFF = 0,
	ERROR = 1,
	WARN = 2,
	DEBUG = 3,
	VERBOSE = 4,
}

export class DefaultLitLupeLogger implements LitLupeLogger {
	level = LitLupeLoggerLevel.OFF;

	/**
	 * Logs if this.level >= DEBUG
	 * @param args
	 */
	debug(...args: any[]): void {
		this.log(LitLupeLoggerLevel.DEBUG, ...args);
	}

	/**
	 * Logs if this.level >= ERROR
	 * @param args
	 */
	error(...args: any[]): void {
		this.log(LitLupeLoggerLevel.ERROR, ...args);
	}

	/**
	 * Logs if level >= WARN
	 * @param args
	 */
	warn(...args: any[]): void {
		this.log(LitLupeLoggerLevel.WARN, ...args);
	}

	/**
	 * Logs if level >= VERBOSE
	 * @param args
	 */
	verbose(...args: any[]): void {
		this.log(LitLupeLoggerLevel.VERBOSE, ...args);
	}

	protected log(level: LitLupeLoggerLevel, ...args: unknown[]): void {
		// Only log for the set level
		if (level > this.level) {
			return;
		}

		const prefix = `[${this.severityPrefix(level)}]`;

		switch (level) {
			case LitLupeLoggerLevel.VERBOSE:
				console.log(prefix, ...args);
				return;
			case LitLupeLoggerLevel.DEBUG:
				console.debug(prefix, ...args);
				return;
			case LitLupeLoggerLevel.WARN:
				console.warn(prefix, ...args);
				return;
			case LitLupeLoggerLevel.ERROR:
				console.error(prefix, ...args);
				return;
			case LitLupeLoggerLevel.OFF:
				return;
		}
	}

	protected severityPrefix(level: LitLupeLoggerLevel): string {
		switch (level) {
			case LitLupeLoggerLevel.VERBOSE:
				return '\x1b[36mVERBOSE\x1b[0m'; // CYAN
			case LitLupeLoggerLevel.DEBUG:
				return '\x1b[33mDEBUG\x1b[0m'; // YELLOW
			case LitLupeLoggerLevel.WARN:
				return '\x1b[35mWARN\x1b[0m'; // PURPLE
			case LitLupeLoggerLevel.ERROR:
				return '\x1b[31mERROR\x1b[0m'; // RED
			case LitLupeLoggerLevel.OFF:
				return '';
		}
	}
}
