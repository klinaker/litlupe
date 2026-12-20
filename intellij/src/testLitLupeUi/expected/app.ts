import { html } from 'lit';

import './button.js';

const demo = html`<save-confirm .busy=${true} unknown-attr></save-confirm>`;
const before = 'prefix';

export const afterInterpolation = html`${before}<save-confirm .busy=${true}></save-confirm>`;
