---
applyTo: "tests/**"
---

# Tests

- Follow the existing C++, Node, Playwright, esbuild, and in-memory D1 patterns.
- Prefer the smallest relevant test file or CTest target.
- Add a focused regression test for changed behavior; avoid broad rewrites of
  fixture or test infrastructure.
- Native C++ unit tests: `ctest --test-dir build --output-on-failure`.
- Browser tests: `node tests/browser/loan-calculator.browser.test.cjs`.
- Worker WASM: `node tests/wasm/loan_worker.test.cjs`.
- Parser/quality: `node tests/cloudflare/input_parser.test.cjs` or
  `node tests/cloudflare/message_quality.test.cjs`.
- Worker concurrency: `node tests/cloudflare/worker_concurrency.test.cjs <bundle>`.
- Use the repository pre-push script for an end-to-end Windows validation.
