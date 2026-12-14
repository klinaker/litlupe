import { html } from 'lit';

export const nested = html`<template
	><template><save-button></save-button></template
></template>`;

export const suppressed = html`<!-- @ts-ignore --><save-button
	></save-button>`;

export const table = html`<table>
	<tr>
		<td><save-button></save-button></td>
	</tr>
</table>`;

export const comment = html`<!-- <save-button></save-button> -->`;
// html`<save-button></save-button>`;
/* html`<save-button></save-button>`; */
