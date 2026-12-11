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
