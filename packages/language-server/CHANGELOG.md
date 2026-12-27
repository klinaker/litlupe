# @litlupe/language-server

## 1.1.0

### Minor Changes

- Record opt-in performance traces with `LITLUPE_TRACE` to investigate slow analysis in large projects.

### Patch Changes

- Use unsaved changes across projects for definitions, renames and quick fixes. Validate edit targets against the current document, including files opened through symbolic links.

- Reload inherited settings, recover from worker startup failures and send only changed documents to workers when project inputs stay the same.

- Let IntelliJ keep the original completion item when the document changes during completion.

- Updated dependencies:
  - @litlupe/analyzer@1.1.0

## 1.0.4

### Patch Changes

- Use the native compiler bundled for the IDE architecture. Fall back to TypeScript 6 if the compiler is missing or lacks execute permission.

- Update the optional analyzer compiler and the bundled language server compiler to stable TypeScript 7.1.2.

- Updated dependencies:
  - @litlupe/analyzer@1.0.4

## 1.0.3

- Check tag rename targets against the current source and send versioned edits to clients that support them.
- Install `@litlupe/analyzer` 1.0.3 for improved import fixes, ARIA completions and unclosed-tag diagnostics.

## 1.0.2 — Skipped

The changes prepared for 1.0.2 are included in 1.0.3.

## 1.0.0

- Run `litlupe-lsp --stdio` in JavaScript and TypeScript projects for template diagnostics, completions, hover information and quick fixes.
- Jump from an opening or closing tag to the component declaration and rename tags across the project.
- Fix unknown bindings by adding a JSDoc declaration to a custom element or a decorated property to a Lit component when the target is unambiguous.
- Use the bundled TypeScript 7.1 backend by default. The server falls back to TypeScript 6 per project on startup failure, unsupported compiler options or repeated compiler crashes.
