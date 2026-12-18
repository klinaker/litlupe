import type { LitLupeRuleId, LitLupeRules } from '../analyze/litlupe-config.js';
import type { LitLupeCliConfig } from './litlupe-cli-config.js';

import { ALL_RULE_IDS } from '../analyze/litlupe-config.js';
import { analyzeCommand } from './analyze-command.js';
import { parseCliArguments } from './parse-cli-arguments.js';
import { camelToDashCase } from './util.js';

const DEFAULT_GLOB = 'src/**/*.{js,jsx,ts,tsx}';

const DEFAULT_CONFIG: LitLupeCliConfig = {
	noColor: false,
	quiet: false,
	maxWarnings: -1,
	//debug: false,
	help: false,
	failFast: false,
	format: 'code',
	//strict: false,
	rules: {},
};

/**
 * The main function of the cli.
 */
export async function cli(): Promise<void> {
	const { _: args, ...rest } = parseCliArguments(process.argv.slice(2));
	const globs = args.length > 0 ? args : [DEFAULT_GLOB];

	const config: LitLupeCliConfig = { ...DEFAULT_CONFIG, ...rest };

	if (config.debug) {
		console.log('CLI Config', config);
	}

	// Always convert "rules" to "dash case" because "rules" expects it.
	config.rules = Object.entries(config.rules || {}).reduce((acc, [k, v]) => {
		acc[camelToDashCase(k) as LitLupeRuleId] = v;
		return acc;
	}, {} as LitLupeRules);

	if (config.help) {
		const activeRules = ALL_RULE_IDS.filter((id) => id !== 'no-invalid-boolean-binding');
		console.log(`

  Usage
    litlupe [<file|directory|glob>]

  Options
    --help                Print this message.
    --format FORMAT       Specify output format. The possible options are:
                            o code                Highlight problems in the code (default)
                            o list                Short and precise list of problems
                            o markdown            Markdown format
    --noColor             Print results without color
    --outFile FILE        Emit all output to a single file
    --maxWarnings NUMBER  Fail only when the number of warnings is larger than this number
    --quiet               Report only errors and not warnings
    --failFast            Exit the process right after the first problem has been found
    --strict              Enable strict mode. This changes the default ruleset.
    --rules.___ SEVERITY  Enable or disable a rule (example: --rules.no-unknown-tag-name off).
                          Severity can be: "off" | "warn" | "error". The possible rules are:
                          ${activeRules.map((ruleName) => `o  ${ruleName}`).join('\n                          ')}

  Examples
    litlupe src
    litlupe "src/**/*.{js,ts}"
    litlupe my-element.js
		`);
		return;
	}

	const success = await analyzeCommand(globs, config);
	process.exitCode = success ? 0 : 1;
}
