---
applyTo: "web/**"
---

# Browser UI

- Keep financial formulas in C++/WASM; JavaScript may validate inputs, call the
  interface, format display values, and manage browser interactions.
- Preserve responsive layouts, accessible labels/live regions, keyboard
  behavior, and existing view/control boundaries.
- Inspect only the relevant HTML, CSS, module, and browser test.
- Do not load C++ implementation or Cloudflare architecture unless the task
  changes a shared WASM interface or an underlying calculation.
- Read `docs/web-architecture.md` only for browser startup, interface, or
  scenario behavior that needs architectural context.

Targeted browser validation:

```powershell
node tests/browser/loan-calculator.browser.test.cjs
```
