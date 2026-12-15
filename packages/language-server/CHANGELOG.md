# @litlupe/language-server

## 1.0.2

- Install the matching `@litlupe/analyzer` so the missing-import fix from 1.0.1 reaches editors when you upgrade the server.

## 1.0.0

- Run `litlupe-lsp --stdio` in JavaScript and TypeScript projects for template diagnostics, completions, hover information and quick fixes.
- Jump from an opening or closing tag to the component declaration and rename tags across the project.
- Fix unknown bindings by adding a JSDoc declaration to a custom element or a decorated property to a Lit component when the target is unambiguous.
- Use the bundled TypeScript 7.1 backend by default. The server falls back to TypeScript 6 per project on startup failure, unsupported compiler options or repeated compiler crashes.
