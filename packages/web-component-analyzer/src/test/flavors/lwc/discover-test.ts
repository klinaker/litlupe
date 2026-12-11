import fs from 'fs';
import path from 'path';
import { expect } from 'vitest';

import { analyzeTextWithCurrentTsModule } from '../../helpers/analyze-text-with-current-ts-module.js';
import { tsTest } from '../../helpers/ts-test.js';

tsTest('LWC: Simple c-my-element ', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule({
		fileName: 'modules/c/myElement/myElement.js',
		text: `
        import { api, LightningElement } from 'lwc';
        class MyElement extends LightningElement {}`,
	});

	const { componentDefinitions } = result;

	expect(componentDefinitions.length).toBe(1);
	expect(componentDefinitions[0].tagName).toBe('c-my-element');
});

tsTest('LWC: Simple custom-my-element ', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule({
		fileName: 'modules/custom/myElement/myElement.js',
		text: `
        import { api, LightningElement } from 'lwc';
        class MyElement extends LightningElement {}`,
	});

	const { componentDefinitions } = result;

	expect(componentDefinitions.length).toBe(1);
	expect(componentDefinitions[0].tagName).toBe('custom-my-element');
});

tsTest('LWC: c-my-element ignores classname', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule({
		fileName: 'modules/c/myElement/myElement.js',
		text: `
        import { api, LightningElement } from 'lwc';
        class CustomElement extends LightningElement {}`,
	});

	const { componentDefinitions } = result;

	expect(componentDefinitions.length).toBe(1);
	expect(componentDefinitions[0].tagName).toBe('c-my-element');
});

tsTest('LWC: From file convention', () => {
	const fileName = path.join(__dirname, 'comp/c0/c0.js');
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule({
		fileName: fileName,
		text: fs.readFileSync(fileName, 'utf8'),
	});

	const componentDefinitions = result.componentDefinitions || [];

	expect(componentDefinitions.length).toBe(1);
	expect(componentDefinitions[0].tagName).toBe('comp-c0');
});

tsTest('LWC: Invalid template but Lighting Element inheritance', () => {
	const fileName = path.join(__dirname, 'comp/c1/c1.js');
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule({
		fileName: fileName,
		text: fs.readFileSync(fileName, 'utf8'),
	});

	const componentDefinitions = result.componentDefinitions || [];

	expect(componentDefinitions.length).toBe(1);
	expect(componentDefinitions[0].tagName).toBe('comp-c1');
});

tsTest('LWC: Invalid template No Lighting Element inheritance', () => {
	const fileName = path.join(__dirname, 'comp/c2/c2.js');
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule({
		fileName: fileName,
		text: fs.readFileSync(fileName, 'utf8'),
	});

	const componentDefinitions = result.componentDefinitions || [];

	expect(componentDefinitions.length).toBe(0);
});

// PHIL: does not work reliably
//
tsTest('LWC: discover with JS tag ', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule({
		fileName: 'modules/c/your/anElement.js',
		text: `
		import { BaseComponent } from 'lwc';
		/**
		 * @lwcelement
		 */
        class MyElement extends BaseComponent {}`,
	});

	const { componentDefinitions } = result;

	expect(componentDefinitions.length).toBe(1);
	expect(componentDefinitions[0].tagName).toBe('c-your');
});
tsTest('LWC: discover with JS tag with tag name', () => {
	const {
		results: [result],
	} = analyzeTextWithCurrentTsModule({
		fileName: 'modules/c/your/anElement.js',
		text: `
		import { BaseComponent } from 'lwc';
		/**
		 * @lwcelement my-element
		 */
        class MyElement extends BaseComponent {}`,
	});

	const { componentDefinitions } = result;

	expect(componentDefinitions.length).toBe(1);
	expect(componentDefinitions[0].tagName).toBe('my-element');
});
