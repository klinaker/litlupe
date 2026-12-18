---
'@litlupe/analyzer': patch
'@litlupe/language-server': patch
---

Use the IntelliJ bundle’s native compiler even when Node runs under Rosetta. Fall back to TypeScript 6 if the compiler is missing or lacks execute permission.
