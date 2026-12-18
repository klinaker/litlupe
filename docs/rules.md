# Rules

The default severity of each rule depends on the `strict` configuration option. Strict mode is disabled by default.

Each rule can have severity of `off`, `warning` or `error`. You can toggle rules as you like.

## Validating custom elements

| Rule                                                                      | Description                                                                                                                | Severity normal | Severity strict |
| :------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- | --------------- | --------------- |
| [no-unknown-tag-name](#no-unknown-tag-name)                               | The existence of tag names are checked. Be aware that not all custom elements from libraries will be found out of the box. | off             | warning         |
| [no-missing-import](#no-missing-import)                                   | When using custom elements in HTML it is checked if the element has been imported and is available in the current context. | off             | warning         |
| [no-unclosed-tag](#no-unclosed-tag)                                       | Unclosed tags, and invalid self closing tags like custom elements tags, are checked.                                       | warning         | error           |
| [no-missing-element-type-definition](#no-missing-element-type-definition) | This rule will ensure that custom elements are registered on the `HTMLElementTagNameMap` Typescript interface.             | off             | off             |

## Validating binding names

| Rule                                                              | Description                                                                                                               | Severity normal | Severity strict |
| :---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------- | --------------- |
| [no-unknown-attribute](#no-unknown-attribute-no-unknown-property) | You will get a warning whenever you use an unknown attribute or property within your `lit-html` template.                 | off             | warning         |
| [no-unknown-property](#no-unknown-attribute-no-unknown-property)  | You will get a warning whenever you use an unknown attribute or property within your `lit-html` template.                 | off             | warning         |
| [no-unknown-event](#no-unknown-event)                             | Report unknown event names in listener bindings on known elements.                                                        | off             | off             |
| [no-unknown-slot](#no-unknown-slot)                               | Using the "@slot" jsdoc tag on your custom element class, you can tell which slots are accepted for a particular element. | off             | warning         |
| [no-legacy-attribute](#no-legacy-attribute)                       | Disallows use of legacy Polymer binding syntax (e.g. `foo$=`).                                                            | off             | warning         |

## Validating binding types

| Rule                                                                      | Description                                                                                                                                                                                                                                        | Severity normal | Severity strict |
| :------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | --------------- |
| [no-expressionless-property-binding](#no-expressionless-property-binding) | Disallow property bindings without an expression.                                                                                                                                                                                                  | error           | error           |
| [no-noncallable-event-binding](#no-noncallable-event-binding)             | Disallow event listener bindings with a noncallable type.                                                                                                                                                                                          | error           | error           |
| [no-boolean-in-attribute-binding](#no-boolean-in-attribute-binding)       | Disallow attribute bindings with a boolean type.                                                                                                                                                                                                   | error           | error           |
| [no-complex-attribute-binding](#no-complex-attribute-binding)             | Disallow attribute bindings with a complex type.                                                                                                                                                                                                   | error           | error           |
| [no-nullable-attribute-binding](#no-nullable-attribute-binding)           | Disallow attribute bindings with nullable types such as "null" or "undefined". This rule is off by default in both normal and strict configurations. It is not needed in newer versions of Lit, but can still be configured explicitly if desired. | off             | off             |
| [no-incompatible-type-binding](#no-incompatible-type-binding)             | Check binding types, including boolean bindings on non-boolean attributes.                                                                                                                                                                         | error           | error           |
| [no-invalid-directive-binding](#no-invalid-directive-binding)             | Disallow using built-in directives in unsupported bindings.                                                                                                                                                                                        | error           | error           |
| [no-unintended-mixed-binding](#no-unintended-mixed-binding)               | Disallow mixed value bindings where a character `'`, `"`, `}` or `/` is unintentionally included in the binding.                                                                                                                                   | warning         | warning         |

## Validating LitElement

| Rule                                                                | Description                                                                                                                                           | Severity normal | Severity strict |
| :------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | --------------- |
| [no-incompatible-property-type](#no-incompatible-property-type)     | When using the @property decorator in Typescript, the property option `type` is checked against the declared property Typescript type                 | warn            | error           |
| [no-invalid-attribute-name](#no-invalid-attribute-name)             | When using the property option `attribute`, the value is checked to make sure it's a valid attribute name.                                            | error           | error           |
| [no-invalid-tag-name](#no-invalid-tag-name)                         | When defining a custom element the tag name is checked to make sure it's valid.                                                                       | error           | error           |
| [no-property-visibility-mismatch](#no-property-visibility-mismatch) | This rule will ensure public properties use `@property` and non-public properties use `@state`, `@internalProperty`, or `@property({ state: true })`. | off             | warn            |

## Validating CSS

| Rule                              | Description                                                     | Severity normal | Severity strict |
| :-------------------------------- | --------------------------------------------------------------- | --------------- | --------------- |
| [no-invalid-css](#no-invalid-css) | CSS within the tagged template literal `css` will be validated. | warning         | error           |

---

## Rule Details

### Validating custom elements

All web components in your code are analyzed using [web-component-analyzer](https://github.com/klinaker/litlupe/tree/main/packages/web-component-analyzer) which supports native custom elements and web components built with LitElement.

#### no-unknown-tag-name

If LitLupe recognizes the component, you can [navigate to its declaration or rename its tag across the project](../README.md#navigate-and-rename-custom-elements) without enabling this rule.

Web components defined in libraries need to either extend the global `HTMLElementTagNameMap` (typescript definition file) or include the "@customElement tag-name" jsdoc on the custom element class.

Below you will see an example of what to add to your library typescript definition files if you want type checking support for a given html tag name.

```typescript
declare global {
	interface HTMLElementTagNameMap {
		'my-element': MyElement;
	}
}
```

#### no-missing-import

This rule warns when a custom element's registration is missing from the file's direct or indirect imports. The **Import** quick fix prefers public package exports across packages and checks package-local `imports` and TypeScript `paths` before falling back to a relative path. If TypeScript cannot resolve a candidate to the registration file from the importing file, LitLupe keeps the warning and offers no edit.

```js
import './my-element.js';
html`<my-element></my-element>`;
```

#### no-unclosed-tag

LitLupe expects explicit end tags even when HTML allows them to be omitted. When the parser identifies the tag that implicitly closed an element, the diagnostic names both tags and highlights the opening tag name. For example, in `<ul><li>One<li>Two</ul>`, the second `<li>` closes the first item and `</ul>` closes the second.

For compatibility with clone-template helpers, a template used directly as an argument of a call whose callee text is exactly `createElement` can recover an explicit matching custom-element end tag when an attributed opening tag is missing `>`. For example, ``createElement(html`<my-element value="x" </my-element>`)`` recovers the end-tag location and suppresses attributes created by parse5 from that closing tag.

This is recovery for malformed input; it does not make the HTML valid. It preserves useful analysis for existing helper templates and avoids cascading diagnostics from the consumed closing tag. Plain templates, parenthesized template arguments, qualified calls such as `document.createElement(...)`, aliases of the helper, missing or mismatched end tags, and genuinely self-closing custom elements do not receive this recovery. Matching tag names are case-insensitive. HTML whitespace is allowed before the closing `>`, but not between `</` and the tag name. Real attributes preceding the closing tag remain available for analysis, even when their name matches the element.

Unclosed tags, and invalid self closing tags like custom elements tags, are checked.

The following examples are considered warnings:

```js
html`<div>`;
html`<video />`;
html`<custom-element />`;
```

The following examples are not considered warnings:

```js
html`<div></div>`;
html`<custom-element></custom-element>`;
html`<video></video>`;
html`<input />`;
```

#### no-missing-element-type-definition

This rule is only applicable to Typescript files.

When sharing custom elements it's a good practice to add custom elements to the global interface `HTMLElementTagNameMap`. This rule will ensure that custom elements are registered on this interface.

The following example is considered a warning:

```ts
export class MyElement extends HTMLElement {}

customElements.define('my-element', MyElement);
```

The following example is not considered a warning:

```ts
export class MyElement extends HTMLElement {}

customElements.define('my-element', MyElement);

declare global {
	interface HTMLElementTagNameMap {
		'my-element': MyElement;
	}
}
```

### Validating binding names

Attributes, properties and events are picked up on custom elements using [web-component-analyzer](https://github.com/klinaker/litlupe/tree/main/packages/web-component-analyzer) which supports native custom elements and web components built with LitElement.

#### no-unknown-attribute, no-unknown-property

Static `observedAttributes` getters and array properties declare known attributes. Resolvable constant arrays and spreads are supported; dynamic values are ignored. Reading an attribute with `getAttribute()` does not declare it.

You will get a warning whenever you use an unknown attribute or property. This check is made on both custom elements and built in elements.

For a plain `HTMLElement` registered in your project, the [quick fixes for unknown bindings](jsdoc.md#quick-fixes-for-unknown-bindings) can add a getter and setter for a new property or document an existing API. For a decorated `LitElement`, they can add a reactive property. Choose a spelling correction if the binding was a typo.

**The following example is considered a warning:**

```js
html`<input .valuuue="${value}" unknownattribute="button" />`;
```

**The following example is not considered a warning:**

```js
html`<input .value="${value}" type="button" />`;
```

#### no-unknown-event

Set `"no-unknown-event": "warn"` under `rules` in `.litluperc.json` to check listener names on known elements. LitLupe recognizes DOM events, component events declared with JSDoc such as `@fires item-saved`, events discovered in component code such as `this.dispatchEvent(new CustomEvent("item-saved"))`, and names listed in `globalEvents`.

The quick fix can correct a typo such as `@iinput` to `@input`.

The analyzer matches the exact template tag text. It checks `html` and `raw` by default. If you also use `html as view` or `import * as Lit from 'lit'`, set `"htmlTemplateTags": ["html", "raw", "view", "Lit.html"]` in `.litluperc.json`. IntelliJ's warning suppression follows the Lit import independently, so it can also recognize aliases and `svg` where the default analyzer settings skip the template.

Because listeners can receive events that bubble from descendants, LitLupe accepts discovered names across elements. A recognized name does not guarantee that a particular element will dispatch the event at runtime. The separate [no-noncallable-event-binding](#no-noncallable-event-binding) rule checks the handler by default.

The following example is considered a warning:

```js
html`<input @iinput="${console.log}" />`;
```

The following example is not considered a warning:

```js
html`<input @input="${console.log}" />`;
```

#### no-unknown-slot

Using the "@slot" jsdoc tag on your custom element class, you can tell which slots are accepted for a particular element. Then you will get warnings for invalid slot names and if you forget to add the slot attribute on elements without an unnamed slot.

```js
/**
 * @slot - This is a comment for the unnamed slot
 * @slot right - Right content
 * @slot left
 */
class MyElement extends HTMLElement {}
customElements.define('my-element', MyElement);
```

The following example is considered a warning:

```js
html`
	<my-element>
		<div slot="not a slot name"></div>
	</my-element>
`;
```

The following example is not considered a warning:

```js
html`
	<my-element>
		<div></div>
		<div slot="right"></div>
		<div slot="left"></div>
	</my-element>
`;
```

#### no-legacy-attribute

A common mistake when dealing with Lit in particular is to use the legacy Polymer syntax as seen in earlier versions of Polymer (the predecessor of Lit).

The following examples are considered warnings:

```js
html`<input name$=${val} />`;
html`<input disabled?=${val} />`;
html`<input name="val" />`;
```

The following examples are not considered warnings:

```js
html`<input name=${val} />`;
html`<input ?disabled=${val} />`;
html`<input name=${val} />`;
```

### Validating binding types

Be aware that many checks involving analyzing bindings will work better in Typescript files because we have more information about the values being bound.

#### no-expressionless-property-binding

Because of how `lit-html` [parses bindings internally](https://github.com/lit/lit/issues/843) you cannot use the property binding without an expression.

The following example is considered a warning:

```js
html`<input .value="text" />`;
```

The following example is not considered a warning:

```js
html`<input .value="${text}" />`;
```

#### no-noncallable-event-binding

Callable aliases and intersections are accepted, including functions with control methods. A union may include `null` or `undefined` if it also contains a listener and every concrete alternative is a listener. For example, `(() => void) | undefined` is accepted, while `(() => void) | string` and standalone nullish values are rejected.

Listener objects must have a required callable `handleEvent` member. Optional or nullable `handleEvent` members are rejected. Existing `any` and `unknown` bindings remain accepted.

Generic handlers are accepted when their constraints establish callability. Instantiated generic listener members retain their argument types, including when returned by `guard` or exposed through a generic `DirectiveFn` alias or callable interface.

It's a common mistake to incorrectly call the function when setting up an event handler binding instead of passing a reference to the function. This makes the function call whenever the code evaluates.

The following examples are considered warnings:

```js
html`<button @click="${myEventHandler()}">Click</button>`;
html`<button @click="${{ handleEvent: console.log() }}">Click</button>`;
```

The following examples are not considered warnings:

```js
html`<button @click="${myEventHandler}">Click</button>`;
html`<button @click="${{ handleEvent: console.log }}">Click</button>`;
```

#### no-boolean-in-attribute-binding

You should not be binding to a boolean type using an attribute binding because it could result in binding the string "true" or "false". Instead you should be using a **boolean** attribute binding.

This error is particularly tricky, because the string "false" is truthy when evaluated in a conditional.

The following example is considered a warning:

```js
html`<input disabled="${isDisabled}" />`;
```

The following example is not considered a warning:

```js
html`<input ?disabled="${isDisabled}" />`;
```

#### no-complex-attribute-binding

Branded primitive values remain primitive attribute values. A property with a custom converter can receive primitive attribute input even when its property type is non-primitive. This does not permit arbitrary objects in attributes or suppress an explicitly enabled `no-nullable-attribute-binding` rule.

Binding an object using an attribute binding would result in binding the string "[object Object]" to the attribute. In this case it's probably better to use a property binding instead.

The following example is considered a warning:

```js
html`<my-list listitems="${listItems}"></my-list>`;
```

The following example is not considered a warning:

```js
html`<my-list .listItems="${listItems}"></my-list>`;
```

#### no-nullable-attribute-binding

This is not needed in newer versions of Lit, but can still be configured if desired.

Binding `undefined` or `null` in an attribute binding will result in binding the string "undefined" or "null". Here you should probably wrap your expression in the "ifDefined" directive.

The following examples are considered warnings:

```js
html`<input value="${maybeUndefined}" />`;
html`<input value="${maybeNull}" />`;
```

The following examples are not considered warnings:

```js
html`<input value="${ifDefined(maybeUndefined)}" />`;
html`<input value="${ifDefined(maybeNull === null ? undefined : maybeNull)}" />`;
```

#### no-incompatible-type-binding

A boolean binding (`?`) toggles an attribute's presence. Use it for boolean attributes such as `disabled`. For attributes such as `type`, supply a value with a regular binding.

```js
html`<input ?type="${true}" />`; // Error. The type attribute expects an input type.
html`<input type="${'button'}" ?disabled="${isDisabled}" />`;
```

Generic custom-element parameters are inferred from bindings on each tag and reused for related members, including setter write types and callbacks. Native TypeScript types preserve branded and structural compatibility, including merged declarations. Shared and recursive type graphs terminate during inference, and nullable source unions retain all alternatives.

The native `step` attribute accepts `"any"`. Lit's `nothing` sentinel removes the part in supported attribute and property bindings. Checker-dependent types and binding results refresh after language-service edits, including quick info and completions.

Assignments in your HTML are type checked just like they would be in Typescript.

The following examples are considered warnings:

```js
html`<input type="wrongvalue" />`;
html`<input placeholder />`;
html`<input max="${'hello'}" />`;
html`<my-list .listItems="${123}"></my-list>`;
```

The following examples are not considered warnings:

```js
html`<input type="button" />`;
html`<input placeholder="a placeholder" />`;
html`<input max="${123}" />`;
html`<my-list .listItems="${listItems}"></my-list>`;
```

#### no-invalid-directive-binding

Directives are checked to make sure that the following rules are met:

- `ifDefined` is only used in an attribute binding.
- `class` is only used in an attribute binding on the 'class' attribute.
- `style` is only used in an attribute binding on the 'style' attribute.
- `unsafeHTML`, `cache`, `repeat`, `asyncReplace` and `asyncAppend` are only used within a text binding.

The directives already make these checks on runtime, so this will help you catch errors before runtime.

The following examples are considered warnings:

```js
html`<input value="${unsafeHTML(html)}" />`
html`<input .value="${ifDefined(myValue)}" />`
html`<div role="${class(classMap)}"></div>`
```

The following examples are not considered warnings:

```js
html`<button>${unsafeHTML(html)}</button>`
html`<input .value="${myValue}" />`
html`<input value="${myValue}" />`
html`<div class="${class(classMap)}"></div>`
```

#### no-unintended-mixed-binding

Sometimes unintended characters sneak into bindings. This often indicates a typo such as `<input value=${"foo"}} />` where the expression is directly followed by a "}" which will be included in the value being bound, resulting in "foo}". Another example is self-closing tags without a space between the binding and "/" like `<input value=${"foo"}/>` which will result in binding the string "myvalue/".

This rule disallows mixed value bindings where a character `'`, `"`, `}` or `/` is unintentionally included in the binding.

The following examples are considered warnings:

```js
html`<input .value='${'myvalue'}"' />`;
html`<input value="${'myvalue'}}" />`;
html`<input value=${'myvalue'} />`;
html`<input ?required=${true} />`;
```

The following examples are not considered warnings:

```js
html`<input .value=${'myvalue'} />`;
html`<input value="${'myvalue'}" />`;
html`<input ?required=${true} />`;
html`<input @input="${console.log}" />`;
```

### Validating LitElement

#### no-incompatible-property-type

This rule checks that LitElement-controlled properties are correctly configured in accordance with the default value converter.

The following is a summary of what this rule does:

1. The `type` given to the LitElement property configuration is checked against the actual Typescript type of the property.
2. The default converter only accepts the types `String`, `Boolean`, `Number`, `Array` and `Object`, so all other values for `type` are considered warnings.
3. The absence of a `type` is only considered a warning if the property is not assignable to the `string` type.

This rule will not check for a given LitElement-controlled property if the property has custom converter configured.

The following examples are considered warnings:

```js
class MyElement extends LitElement {
  @property({type: Number}) text: string;
  @property({type: Boolean}) count: number;
  @property({type: String}) disabled: boolean;
  @property({type: Object}) list: ListItem[];

  static get properties () {
    return {
      callback: {
        type: Function
      },
      text: {
        type: MyElement
      }
    }
  }
}
```

The following examples are not considered warnings:

```js
class MyElement extends LitElement {
  @property({type: String}) text: string;
  @property({type: Number}) count: number;
  @property({type: Boolean}) disabled: boolean;
  @property({type: Array}) list: ListItem[];

  static get properties () {
    return {
      callback: {
        type: Function,
        converter: myCustomConverter
      },
      text: {
        type: String
      }
    }
  }
}
```

#### no-invalid-attribute-name

When using the property option `attribute`, the value is checked to make sure it's a valid attribute name.

The following example is considered a warning:

```js
class MyElement extends LitElement {
	static get properties() {
		return {
			text: {
				attribute: 'invalid=name',
			},
		};
	}
}
```

#### no-invalid-tag-name

When defining a custom element, the tag name is checked to make sure it's a valid custom element name.

The following example is considered a warning:

```js
@customElement('wrongElementName')
class MyElement extends LitElement {}

customElements.define('alsoWrongName', MyElement);
```

The following example is not considered a warning:

```js
@customElement('my-element')
class MyElement extends LitElement {}

customElements.define('correct-element-name', MyElement);
```

#### no-property-visibility-mismatch

When using the `@property` decorator, your property should be publicly visible, expected to be exposed to consumers of the element. Private and protected properties however, should make use of the `@state` decorator instead.

This rule will ensure public properties use `@property` and non-public properties use `@state`.

The following example is considered a warning:

```ts
class MyElement extends LitElement {
	@property() private myProperty: string;
}
```

### Validating CSS

`litlupe` uses [vscode-css-languageservice](https://github.com/microsoft/vscode-css-languageservice) to validate CSS.

#### no-invalid-css

CSS within the tagged template literal `css` will be validated.

The following example is considered a warning:

```js
css`
  button
    background: red;
  }
`;
```

The following example is not considered a warning:

```js
css`
	button {
		background: red;
	}
`;
```

### Deprecated settings

#### no-invalid-boolean-binding

LitLupe accepts this setting for compatibility and ignores its value. You can remove it without changing diagnostics. [no-incompatible-type-binding](#no-incompatible-type-binding) controls boolean binding checks along with other binding type checks. Disabling it turns off all of those checks.
