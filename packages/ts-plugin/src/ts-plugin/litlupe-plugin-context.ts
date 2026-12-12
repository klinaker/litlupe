import type { LitLupeConfig } from '@litlupe/analyzer';
import type ts from 'typescript';
import type * as tsServer from 'typescript/lib/tsserverlibrary.js';

import { DefaultLitLupeContext } from '@litlupe/analyzer';

import { Logger } from '../logger.js';

export class LitLupePluginContext extends DefaultLitLupeContext {
	override logger = new Logger();

	get ts(): typeof ts {
		return this.handler.ts!;
	}

	get project(): tsServer.server.Project | undefined {
		return this.handler.getProject?.();
	}

	public override updateConfig(config: LitLupeConfig): void {
		const hasChangedLogging =
			config.logging !== 'off' &&
			(this.config.logging !== config.logging || this.config.cwd !== config.cwd);

		// Setup logging
		this.logger.cwd = config.cwd;

		super.updateConfig(config);

		if (hasChangedLogging) {
			this.logger.resetLogs();
		}

		this.logger.debug('Updating the config', config);
	}
}
