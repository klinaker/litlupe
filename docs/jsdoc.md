## Documenting slots, events, attributes and properties

Code is analyzed using [web-component-analyzer](/packages/web-component-analyzer) in order to find properties, attributes and events. Unfortunately, sometimes it's not possible to analyze these things by looking at the code, and you will have to document how your component looks using `jsdoc`like this:

For native custom elements, `customElements.define("my-element", MyElement)` supplies the tag name. Public writable properties and accessors are collected from `MyElement` and its complete inheritance chain. A static `observedAttributes` getter or constant array property declares public attributes, including reflected or internal-state attributes that are intentionally part of the element contract. A `getAttribute()` or `setAttribute()` call alone does not publish an attribute because it may describe private implementation state. Use `@attr` when an attribute cannot be inferred from the class or `observedAttributes`; use `@prop` for a property that is not visible to the analyzer's normal TypeScript discovery.

```js
/**
 * This is my element
 * @attr size
 * @attr {red|blue} color - The color of my element
 * @prop {String} value
 * @prop {Boolean} myProp - This is my property
 * @fires change
 * @fires my-event - This is my own event
 * @slot - This is a comment for the unnamed slot
 * @slot right - Right content
 * @slot left
 * @cssprop {Color} --border-color
 * @csspart header
 */
class MyElement extends HTMLElement {}

customElements.define('my-element', MyElement);
```

## Quick fixes for unknown bindings

Enable LitLupe's `strict` option or turn on [`no-unknown-attribute` and `no-unknown-property`](rules.md#no-unknown-attribute-no-unknown-property). Open the quick fixes for an unknown name in a template. In IntelliJ IDEA and WebStorm, use **Context Actions**. Check any spelling suggestions first. If you intend to use a new name, the declaration action shows the inferred type and target class.

For example, consider these three bindings.

```ts
const count = 3;
html`<my-element label="Hello" ?is-busy=${true} .numItems=${count}></my-element>`;
```

### Plain HTMLElement

For a new `.numItems` binding, choose **Add getter and setter 'numItems: number' to MyElement**. Lit assigns the value through the setter. The getter returns `undefined` until the first assignment. In TypeScript the action adds these members.

```ts
class MyElement extends HTMLElement {
	#numItems: number | undefined;

	get numItems() {
		return this.#numItems;
	}

	set numItems(value: number | undefined) {
		this.#numItems = value;
	}
}
```

In JavaScript, the private field gets a JSDoc `@type` annotation. The setter only stores the value. Add any rendering or other side effects your component needs.

LitLupe inserts the private field first so existing field initializers can use the property. It skips accessor generation for custom element lifecycle callbacks, matching instance fields in project subclasses, and components whose base class uses `this` in a constructor or instance field initializer.

Choose **Document property 'numItems: number' on MyElement** when the component already implements that property. Each documentation action adds one tag to the class comment in JavaScript or TypeScript. Applying all three documentation actions gives the following result.

```js
/**
 * @attr {String} label
 * @attr {Boolean} is-busy
 * @prop {Number} numItems
 */
class MyElement extends HTMLElement {}

customElements.define('my-element', MyElement);
```

The tags tell LitLupe how to check the bindings. They leave the class implementation, TypeScript members and `observedAttributes` unchanged.

### Decorated LitElement

For a TypeScript class using Lit decorators, **Add reactive property 'numItems: number' to MyElement** implements a reactive property. LitLupe reuses an existing `property` import or adds it with the first member. With standard decorators the three actions produce auto-accessors.

```ts
import { LitElement } from 'lit';
import { property, customElement } from 'lit/decorators.js';

@customElement('my-element')
export class MyElement extends LitElement {
	@property({ type: String })
	accessor label: string | undefined;

	@property({ type: Boolean, attribute: 'is-busy' })
	accessor isBusy = false;

	@property({ attribute: false })
	accessor numItems: number | undefined;
}
```

With experimental decorators and assignment-based class fields (`useDefineForClassFields: false`), LitLupe generates fields such as `label?: string;` and `numItems?: number;`. Boolean presence attributes start at `false`. A property-only binding keeps its original spelling and creates no observed attribute.

### When the action appears

LitLupe needs a unique registration pointing to a class in the project. It checks other uses, inherited members and existing declarations before offering an edit. It leaves the template untouched, even when the class is in another file.

IntelliJ IDEA may ask for confirmation when you undo or redo a change in another file. One Undo restores the previous class and removes any import added by the same action.

Ordinary attributes use strings, including values such as `count="42"`. A `?` binding expects a boolean expression. A direct `.` binding can infer a string, number or boolean, including unions of literals of the same kind. Bare attributes, directives, nullable or mixed types, complex values and conflicting uses do not establish a safe declaration. The action also stays hidden for dependencies, ambiguous imports, incompatible decorator settings and classes with static `properties` metadata.
