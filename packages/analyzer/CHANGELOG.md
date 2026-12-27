# @litlupe/analyzer

## 1.1.0

### Minor Changes

- Record opt-in performance traces with `LITLUPE_TRACE` to investigate slow analysis in large projects.

### Patch Changes

- Correct a misspelled attribute and its binding modifier in a single edit so editors keep the modifier and replace the entire name.

- Name the attribute in invalid boolean binding diagnostics and suggest a regular binding. Deprecate the unused `no-invalid-boolean-binding` setting. The existing `no-incompatible-type-binding` rule controls these diagnostics.

- Check imported and inherited property types and generic callbacks with optional, rest and tuple parameters. Keep component declarations up to date across edits.

- Avoid a crash when a binding name is incomplete. Read inherited plugin settings in the CLI.

- Remove duplicate quotes from the quick fix for a missing `slot` attribute. Only suggest slot names that can be inserted safely into the template.

- Reduce startup time and memory use with TypeScript 7.1 by walking its syntax trees directly.

- Updated dependencies:
  - @litlupe/web-component-analyzer@1.1.0

## 1.0.4

### Patch Changes

- Use the nearest tsconfig's declaration files in focused CLI checks so bindings keep their project types when checking only changed files.

- Use the native compiler bundled for the IDE architecture. Fall back to TypeScript 6 if the compiler is missing or lacks execute permission.

- Allow `null` and `undefined` in native `slot` attribute bindings when the parent accepts the default slot or has no declared slots.

- Offer a quick fix that adds a getter, setter and private field for an unknown property binding on a plain HTMLElement.

- Update the optional analyzer compiler and the bundled language server compiler to stable TypeScript 7.1.2.

- Updated dependencies:
  - @litlupe/web-component-analyzer@1.0.4

## 1.0.3

- Prefer public package exports and project aliases in missing-import quick fixes. Offer an edit only when TypeScript resolves the import to the file that registers the custom element.
- Explain which start or end tag implicitly closed an element in `no-unclosed-tag` diagnostics.
- Recognize and complete `aria-description`, `aria-braillelabel`, `aria-brailleroledescription`, `aria-colindextext`, and `aria-rowindextext` in Lit templates.
- Reject tag renames when a target no longer matches the source.
- Install an internal TypeScript 6 compiler for CLI fallback in TypeScript 7 projects and pin `@litlupe/web-component-analyzer` to 1.0.3.

## 1.0.2 — Skipped

The changes prepared for 1.0.2 are included in 1.0.3.

## 1.0.1

- Place missing imports on their own lines after shebangs and directive prologues such as `"use client"`.

## 1.0.0

- Check Lit template bindings with the `litlupe` CLI or the JavaScript API. The CLI prefers the optional TypeScript 7.1 backend when installed and falls back to TypeScript 6.
- Share rules with the language server and TypeScript plugin through `.litluperc.json`. Use the exported JSON schema to validate settings.
- Check bindings against indexed access types and inherited setters, and distinguish serialized attributes from JavaScript property values.
