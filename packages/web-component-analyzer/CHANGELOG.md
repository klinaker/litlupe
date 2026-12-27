# @litlupe/web-component-analyzer

## 1.1.0

### Patch Changes

- Expose `hasUnresolvedDefinitions` on analysis results so callers can retry component discovery when a registration or base class becomes available after an edit.

## 1.0.4

- Align the package version with the rest of LitLupe. No changes to component analysis.

## 1.0.3

- Install an internal TypeScript 6 compiler so standalone text analysis works in TypeScript 7 projects without TypeScript peer warnings.

## 1.0.2 — Skipped

The changes prepared for 1.0.2 are included in 1.0.3.

## 1.0.0

- Discover custom elements and extract their attributes, properties, events, slots, CSS parts, and CSS properties from source code.
- Read inherited writable properties and accessors, `observedAttributes` and JSDoc annotations on native custom elements.
- Analyze source text or files through the ESM API with TypeScript 6.
