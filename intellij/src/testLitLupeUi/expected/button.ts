/** A button for saving changes. */
export class SaveButton extends HTMLElement {
	/** Block repeated saves. */
	busy = false;
}

customElements.define('save-confirm', SaveButton);

class ResetControl extends HTMLElement {}

customElements.define('reset-control', ResetControl);
