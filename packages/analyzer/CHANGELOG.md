# @litlupe/analyzer

## 1.0.2

- Install `@litlupe/web-component-analyzer` at the exact same version as the analyzer.

## 1.0.1

- Place missing imports on their own lines after shebangs and directive prologues such as `"use client"`.

## 1.0.0

- Check Lit template bindings with the `litlupe` CLI or the JavaScript API. The CLI prefers the optional TypeScript 7.1 backend when installed and falls back to TypeScript 6.
- Share rules with the language server and TypeScript plugin through `.litluperc.json`. Use the exported JSON schema to validate settings.
- Check bindings against indexed access types and inherited setters, and distinguish serialized attributes from JavaScript property values.
