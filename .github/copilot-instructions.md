# Copilot Instructions

This is a C++17 loan-calculator repository with browser and Cloudflare
WebAssembly interfaces.

## Required behavior

- Treat C++ as the source of truth for all financial calculations.
- Do not implement or duplicate loan formulas in JavaScript.
- Preserve C++17 and existing public interfaces.
- Preserve the separate browser Embind WASM interface and standalone Worker WASM ABI.
- Protect Cloudflare webhook verification, Instagram conversation state, D1
  consistency, sender leases, retries, and outbound delivery semantics.
- Do not change deployment behavior, runtime configuration, migrations, or
  GitHub Actions unless the task explicitly requires it.
- Make no unrelated refactoring or dependency changes.

## Task-based context retrieval

Before reading or searching:

1. Classify the task: C++ engine, browser UI, browser WASM, Cloudflare Worker,
   Worker WASM, tests, or build/deployment.
2. Identify the relevant entry point, direct dependencies, interfaces, and
   affected tests.
3. Read only the needed sections; expand context only for an actual dependency.
4. Do not scan the repository, read all documentation, or load other subsystem
   architecture for routine changes.
5. Do not reread files already understood during the current task.

Prefer targeted filename and symbol searches over broad repository searches.
Do not read generated files, build directories, dependencies, or compiled WASM
unless a binding or generated-artifact workflow is directly relevant. Keep build
log excerpts concise.

## Validation

- Run the smallest relevant test target first.
- Add or update the regression tests for behavior that changes.
- Do not rerun unchanged failing commands without a reason.
- Escalate to the native C++ suite, WASM/browser suite, or pre-push suite only
  when the task or changed interface warrants it.

Use `docs/AI_CONTEXT.md` for the subsystem map and the detailed architecture
documents only when the task crosses their subsystem.
