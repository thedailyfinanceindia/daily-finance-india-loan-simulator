# AI Context Index

This is a navigation index, not a replacement for subsystem documentation.

## Subsystems

| Subsystem | Entry points | Responsibilities | Tests |
|---|---|---|---|
| C++ engine | `include/dfi/loan/`, `src/loan/` | EMI, comparison, amortization, prepayment, and rate calculations | `tests/loan_*_tests.cpp`, `tests/amortization_simulator_tests.cpp` |
| Browser UI | `web/index.html`, `web/app.js`, `web/app_controls.js`, `web/loan_view.js`, `web/scenario_planner.js`, `web/scenario_view.js`, `web/styles.css` | Browser inputs, WASM calls, rendering, validation, responsive UI | `tests/browser/loan-calculator.browser.test.cjs` |
| Browser WASM | `src/wasm/loan_wasm.cpp` | Embind bridge for `createLoanCalculator` | Browser test plus CMake Emscripten build |
| Cloudflare Worker | `cloudflare/worker/` | Webhooks, Instagram access/delivery, state machine, D1, leases, retries | `tests/cloudflare/` |
| Worker WASM | `src/wasm/loan_worker.cpp`, `cloudflare/worker/loan_engine.mjs` | Standalone C ABI and JavaScript wrapper | `tests/wasm/loan_worker.test.cjs`, Worker concurrency test |
| D1 schema | `cloudflare/migrations/` | Conversation, inbox, outbound, lease, and migration state | Local Wrangler migration application |

## Interfaces

- Browser: `index.html`/ES modules -> `src/wasm/loan_wasm.cpp` -> C++ engine.
- Worker: `cloudflare/worker/index.js` -> processor/conversation -> `loan_engine.mjs`
  -> `src/wasm/loan_worker.cpp` -> C++ engine.
- Native: CMake `dfi_loan_engine` library -> `src/main.cpp` and C++ tests.
- Production behavior and deployment are summarized by `README.md`;
  do not alter `.github/workflows/` or Cloudflare Wrangler configuration unless
  explicitly requested.

## Authoritative references

- Project overview and commands: `README.md`
- Native build targets: `CMakeLists.txt`
- Browser architecture: `docs/web-architecture.md`
- Instagram/Worker architecture: `docs/instagram-instabot-architecture.md`
- AI instructions: `.github/copilot-instructions.md` and
  `.github/instructions/*.instructions.md`

## Targeted build/test map

- C++: `cmake -S . -B build -G Ninja && cmake --build build && ctest --test-dir build --output-on-failure`
- Browser: build Emscripten artifacts, then
  `node tests/browser/loan-calculator.browser.test.cjs`
- Worker WASM: build artifacts, then
  `node tests/wasm/loan_worker.test.cjs`
- Worker/parser: `node tests/cloudflare/input_parser.test.cjs`,
  `node tests/cloudflare/message_quality.test.cjs`
- Full local Windows validation:
  `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\prepush-windows.ps1`

Generated WASM, loaders, build directories, dependencies, and complete build
logs are not source context unless the task directly concerns an artifact or build.
