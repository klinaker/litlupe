/** A button for saving changes. */
export class SaveButton extends HTMLElement {
	/** Block repeated saves. */
	busy = false;
}

customElements.define('save\u002Dbutton', SaveButton);
