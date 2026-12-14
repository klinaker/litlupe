import { html } from 'lit';

export const nested = html`<template
	><template><save-confirm></save-confirm></template
></template>`;

export const suppressed = html`<!-- @ts-ignore --><save-confirm
	></save-confirm>`;

export const table = html`<table>
	<tr>
		<td><save-confirm></save-confirm></td>
	</tr>
</table>`;

export const comment = html`<!-- <save-button></save-button> -->`;
// html`<save-button></save-button>`;
/* html`<save-button></save-button>`; */
