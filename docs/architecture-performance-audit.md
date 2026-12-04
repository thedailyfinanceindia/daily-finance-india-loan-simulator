# Architecture and Performance Audit

**Repository:** `thedailyfinanceindia/daily-finance-india-loan-simulator`  
**Branch and revision:** `develop`, `d1ed2ce` (`update AI usage (#16)`)  
**Audit date:** 2026-11-28  
**Scope:** source, public headers, tests, migrations, build/deployment workflows, local architecture documentation, and read-only GitHub metadata.

This is a code and configuration review, not a runtime assessment. I did not edit application code, run tests, build artifacts, access Cloudflare production/staging, or deploy. No calculator, WASM, browser, or Worker benchmark was run. The checkout was clean at the start of the audit. Where a conclusion depends on live repository settings or production telemetry, it is marked unverified.

## 1. Executive assessment

The project is a small, understandable monolith with a well-chosen core boundary: financial formulas and amortisation live in the shared C++ library, while browser and Worker JavaScript handle input, orchestration, persistence, and presentation. The browser Embind API and Worker C ABI are intentionally different adapters around that same library. The dependency graph is acyclic, and the current code does not justify microservices, caching, multithreading, or another runtime framework.

The strongest existing reliability design is the Instagram inbox/outbox flow: webhook messages are signature-checked and persisted, a D1 lease serializes each sender, state and intended reply are batched, retries resume from the saved reply, and lock tokens fence stale workers. D1 batches are transactional, consistent with the intended state/outbound atomicity contract. Outbound Instagram delivery is correctly described as at-least-once.

Four actionable findings deserve early attention:

1. **P1 — Browser prepayment validation differs from Instagram.** Browser validation checks each event but not the sum of events (or each event against the outstanding balance); Instagram checks both. The C++ engine caps what can be applied, so this is primarily a cross-channel input/expectation mismatch, not evidence of an incorrect amortisation formula.
2. **P1 — The browser can show stale loan figures.** Clearing or invalidating the new-loan form resets some text but leaves the cost-bar widths/label and what-if cards/basis visible. Editing prepayment inputs or rows after a successful run also leaves old prepayment cards and the savings meter on screen.
3. **P1 — Dormant conversation records are not expired from D1.** The code enforces a 30-minute logical timeout, but the Cron cleanup deletes inbox/outbound and old locks, not expired conversation rows. These rows can retain sender IDs and loan inputs indefinitely.
4. **P1 — Baseline documentation is inconsistent with the engine.** The README says the current-loan baseline is limited to the entered remaining term. Rate-revision code actually projects that baseline for up to 600 installments; the no-prepayment/current-position baseline is limited to the entered term.

No verified P0 calculation defect was found in the reviewed code. That is not a numerical certification: tests were inspected but not executed, and there is no cross-target benchmark or independent accuracy run in this audit.

## 2. Current architecture

```mermaid
flowchart LR
  subgraph Browser[Static browser site]
    HTML[index.html and styles.css]
    App[app.js and app_controls.js]
    Planner[scenario_planner.js]
    Views[loan_view.js and scenario_view.js]
    HTML --> App
    App --> Planner
    App --> Views
    Planner --> Views
  end

  subgraph Core[Shared financial domain]
    Calc[LoanCalculator]
    Amort[LoanAmortizationSimulator]
    Compare[LoanComparisonEngine]
    Amort --> Calc
    Compare --> Calc
  end

  App -->|Embind / JS objects| BrowserWasm[src/wasm/loan_wasm.cpp]
  BrowserWasm --> Core

  Meta[Instagram webhook] --> Ingress[Worker index.js: signature and allow-list]
  Ingress --> Inbox[(D1 inbox)]
  Inbox --> Processor[message_processor.mjs: sender lease and queue]
  Processor --> Conversation[conversation.mjs and input_parser.mjs]
  Conversation --> EngineJS[loan_engine.mjs]
  EngineJS -->|C ABI / fixed numeric buffers| WorkerWasm[src/wasm/loan_worker.cpp]
  WorkerWasm --> Core
  Processor --> Store[d1_store.mjs]
  Store <--> D1[(D1 conversations, inbox, outbox, sender leases)]
  Processor --> Send[instagram_client.mjs]
  Send --> MetaAPI[Instagram Send API]
  Cron[One-minute Cron] --> Processor

  CI[GitHub Actions] --> Native[Native C++ build and tests]
  CI --> Wasm[WASM, browser, Worker, parser and migration checks]
  Wasm --> Stage[Cloudflare staging]
  Wasm --> Pages[GitHub Pages on main]
```

The native executable in `src/main.cpp` is only a placeholder. The product capabilities are delivered through the static browser app and Cloudflare Worker.

## 3. Proposed target architecture

Keep the current deployment topology and shared C++ engine. The target below clarifies contracts and ownership; it does not propose new services or frameworks.

```mermaid
flowchart LR
  subgraph Interfaces[Channel adapters]
    BrowserUI[Browser forms and views]
  end

  MetaIngress[Instagram webhook]
  MetaSend[Instagram Send API]

  subgraph Contracts[Shared behavioral contract]
    Inputs[Input limits and scenario semantics]
    Fixtures[Golden calculation and status fixtures]
  end

  subgraph Domain[Financial domain: C++]
    EMI[EMI calculation]
    Proj[Amortisation, rate changes and prepayments]
    EMI --> Proj
  end

  BrowserUI --> BrowserAdapter[Embind adapter]
  BrowserAdapter --> Domain
  Inputs --> BrowserUI
  Fixtures --> BrowserAdapter
  Fixtures --> Domain

  subgraph Reliability[Worker persistence and delivery]
    Verify[Verify and authorize]
    Queue[Durable D1 inbox/outbox]
    Lease[Per-sender lease and ordering]
    Conversation[Conversation state and parsing]
    WorkerAdapter[Worker C ABI adapter]
    Retry[Scheduled retry and cleanup]
    Verify --> Queue --> Lease
    Lease --> Conversation --> WorkerAdapter --> Domain
    Lease --> Retry --> MetaSend
  end
  MetaIngress --> Verify
  Inputs --> Conversation
  Fixtures --> WorkerAdapter

  CI[CI quality gates] --> NativeTests[Native financial tests]
  CI --> CrossTarget[Cross-target contract tests]
  CI --> WebTests[Browser and Worker integration tests]
  CI --> Protected[Protected develop/main promotion]
```

This architecture adds explicit parity fixtures, input/semantic contracts, and cleanup guarantees. It keeps JavaScript out of calculation formulas and preserves per-sender queue ordering and lease fencing.

## 4. Module dependency and responsibility analysis

| Layer | Main modules | Dependencies and finding |
|---|---|---|
| Financial domain | `src/loan/*.cpp`, `include/dfi/loan/*.hpp` | No UI, network, or persistence dependencies. `LoanAmortizationSimulator` depends on `LoanCalculator` for recalculated EMI; `LoanComparisonEngine` delegates each option to `LoanCalculator`. No circular dependency. |
| Browser bridge | `src/wasm/loan_wasm.cpp` | Embind translates JS values to domain inputs and domain outputs to JS objects. It currently serializes every monthly schedule. |
| Browser UI | `web/app.js`, `app_controls.js`, `loan_view.js`, `scenario_planner.js`, `scenario_view.js` | Acyclic ES-module graph. `scenario_planner.js` combines validation, event wiring, WASM calls, and scenario rendering orchestration; reasonable at current scale but the largest browser responsibility cluster. |
| Worker transport | `cloudflare/worker/index.js`, `webhook_protocol.mjs`, `instagram_client.mjs` | Signature checking, routing, filtering, and external send are separated. The account ID and Graph API version are constants in the send module. |
| Worker application | `message_processor.mjs`, `conversation.mjs`, `input_parser.mjs`, `loan_engine.mjs` | Queue processing is separate from conversation state and parsing. `conversation.mjs` owns state transitions, validation coordination, and reply formatting; it is a growing module but not yet evidence for a framework. |
| Worker persistence | `d1_store.mjs`, `cloudflare/migrations/*.sql` | D1 statements, locks, queue statuses, and cleanup live in one store module. `d1_store.mjs` imports protocol helpers only for event timestamp and body hashing; no dependency cycle. |
| Build and tests | `CMakeLists.txt`, `.github/workflows/*.yml`, `tests/**` | Native and Emscripten targets share the same library sources. Worker/browser test environments are separate, with an in-memory D1 test double and local migration application. |

No duplicate EMI/amortisation implementation was found in JavaScript. Browser percentage bars and text ratios are derived presentation math, not loan formulas. Validation policy is repeated across the C++ library, browser, and Worker parser/flow; this has already produced the prepayment difference described below. There is no package manifest or lockfile; CI installs temporary Node packages directly.

## 5. C++ engine assessment

### Verified implementation

- `LoanCalculator::calculate` validates finite positive principal, rate in `[0,100]`, and tenure in `[1,600]`. It uses `log1p` and `expm1` for the annuity denominator, avoiding cancellation in the small-rate case (`src/loan/loan_calculator.cpp:7-42`).
- Amortisation advances one month per loop, applies regular payment before a scheduled prepayment, caps a prepayment at the remaining balance, and reports explicit completion/non-amortisation/term-limit statuses (`src/loan/amortization_simulator.cpp:89-195`).
- Each projection is bounded to at most 600 months. Rate revision performs three projections; prepayment performs three projections and first groups events in a `std::map` (`src/loan/amortization_simulator.cpp:13,215-341`). For `E` input events and `U` distinct installment numbers (`U ≤ 600`), grouping/lookups are `O(E log(U+1) + H(1 + log(U+1)))` across the projections; the product WASM adapters cap `E` at 600. The public native `simulatePrepayments` API has no event-count cap, so CPU work grows with a caller-supplied vector, although the internal event map remains limited to at most 600 installment keys. There is no unbounded iterative solver in months.
- Results and temporary data are local to each call. The C++ domain has no mutable global state. Independent calls to the domain layer are safe to run concurrently, subject to ordinary library/runtime constraints.
- The native tests contain independent numeric reference values and exercise zero rate, non-amortising loans, final-payment capping, prepayment order/capping, invalid input, and term exhaustion (`tests/amortization_simulator_tests.cpp`, `tests/loan_calculator_tests.cpp`). The tests were inspected, not run.

### Precision and costs

The core stores values as `long double` and does not round monthly interest or payments to paise. This is explicit in the README and is materially different from a bank statement that rounds each instalment. The browser Embind and Worker ABI accept and return `double`; the C++ bridges cast those values at entry/exit. The WebAssembly tool-conventions description documents Emscripten `long double` as binary128 implemented through compiler runtime helpers, but the JS boundary still begins and ends at binary64. This is a reason to benchmark both targets and compare against approved references, not to replace `long double` by assumption. [WebAssembly tool conventions: C ABI](https://github.com/WebAssembly/tool-conventions/blob/main/BasicCABI.md#floating-point)

Each call to `project()` reserves a full schedule capacity even if payoff occurs early. All three projections retain month records. The browser bridge then creates JS objects for each record (`src/wasm/loan_wasm.cpp:45-91`), while `scenario_view.js` uses summary fields, not the monthly schedule. The Worker bridge also constructs the schedules but exports only 19 summary values (`src/wasm/loan_worker.cpp:11-14,177`). This is bounded by 600 months per projection, not a demonstrated bottleneck, but it is the clearest allocation/serialization candidate to measure.

Prepayment EMI recalculation calls `LoanCalculator::calculate` after every event that occurs before the term ends (`amortization_simulator.cpp:165-179`). This is at most 600 extra constant-time EMI calculations through the WASM adapters. Those adapters cap event count at 600, but the public native API does not; the `std::map` may be more general than needed for the product adapters’ 600-month horizon, but changing it without a benchmark would be premature.

`BALANCE_EPSILON` is a fixed `1e-7` rupees (`amortization_simulator.cpp:11,132`). It prevents tiny residual balances from producing another installment. Preserve and test this financial tolerance explicitly; do not alter it as a generic numeric cleanup. Public headers are aggregate data structures and static functions, with exceptions as native error handling. The Worker C ABI maps failures to integer status codes.

## 6. WebAssembly assessment

The build produces two separate targets from the shared `dfi_loan_engine` library. Browser WASM uses modularized Embind, browser-only environment, and memory growth (`CMakeLists.txt:71-92`). Worker WASM is standalone, has no JS imports, exports a small C ABI, uses 16 MiB initial memory, and disables memory growth (`CMakeLists.txt:99-134`).

The Worker ABI owns static result/event buffers (`loan_worker.cpp:11-14`). `loan_engine.mjs` calls the C function and copies returned values immediately with `Array.from`; the pointer does not escape the synchronous wrapper. The fixed-memory setting avoids pointer invalidation through growth. The browser bridge uses value objects and arrays and does not expose raw pointers.

The Worker adapter's static buffers make the ABI non-reentrant and unsafe for parallel calls against one shared instance. In the current JavaScript flow, all calls into WASM and the following buffer copy are synchronous with no `await` between them, so asynchronous webhook requests do not interleave inside a calculation. Separate isolates have separate instances. If future code introduces WASM threads, callbacks, async suspension inside the bridge, or overlapping calls, use per-call buffers/results or explicit serialization before claiming same-instance concurrency safety.

There is also an upstream event-count mismatch: both WASM adapters reject more than 600 prepayment events, but the browser Add button and Instagram conversation state do not cap how many rows/events can be collected (`scenario_planner.js:441-447`, `conversation.mjs:588-599`). The Worker wrapper passes the accumulated count into an ABI that returns invalid-input above 600 (`loan_engine.mjs`, `loan_worker.cpp:132-139`), yielding only a generic calculation failure after the user has entered an oversized plan. Enforce the limit before appending/storing an event and explain it at both interfaces.

No measured cold-start, call-overhead, peak memory, or binary-size result is available. The Worker module instantiates WASM once at module load using top-level `await` (`loan_engine.mjs`); measure cold isolate startup separately from warm calculations. No change to memory growth, exception handling, exports, or `long double` is recommended before those measurements.

## 7. Browser application assessment

`app.js` coordinates WASM startup and new-loan calculations; `app_controls.js` owns field/range/reset/share/help handlers; `loan_view.js` renders base-loan outputs; `scenario_planner.js` owns existing-loan validation and invocation; `scenario_view.js` formats and presents projections. The DOM is the form state; no server call or browser persistence is present. Accessible labels, error live regions, result live regions, reduced-motion handling, and responsive styling exist. The Playwright test checks key workflows, responsive widths, and uncaught page errors; no dedicated accessibility audit is configured.

For valid new-loan input, one keystroke can invoke one EMI calculation, up to three tenure comparisons, and two what-if comparisons (`app.js`, `loan_view.js`). The work is bounded and likely small, but there is no debounce or recalculation counter. Measure before adding debounce or caching; those changes can make slider feedback less immediate or create invalidation bugs.

### F01 — Cumulative prepayment validation differs by channel (verified)

`readPrepaymentEvents()` checks each browser event for a valid installment and positive amount, then returns the rows. It does not check an event against the outstanding balance or sum all events (`web/scenario_planner.js:177-211`). Instagram sums saved events and rejects both an individual amount and cumulative total above the outstanding balance (`cloudflare/worker/conversation.mjs:588-599`). The C++ engine caps the applied amount at each event month’s remaining balance, so the two channels can accept/reject the same plan differently and the browser can display a requested total much larger than the balance.

### F02 — Stale browser visuals remain after edits (verified)

`calculateLoan()` hides only `#results` before clearing calculated output (`web/app.js:19-24`). `clearCalculatedOutput()` resets text and tenure cards but not the CSS widths or ARIA label of the cost bar, and it does not clear the what-if cards or basis (`web/loan_view.js:141-181`). The chart and what-if panel are outside the hidden `#results` node (`web/index.html:130-205`), so they remain visible after an invalid/empty form edit. Separately, prepayment result cards and the savings meter are not invalidated when the prepayment inputs or dynamic rows change; recalculation only happens on the Compare button (`scenario_planner.js:322-410,428-479`).

### Additional display concern

`renderSavingsMeter()` converts missing optional interest-saved values to zero and displays the meter even when the engine did not produce a completed comparison (`scenario_planner.js:322-349`). The scenario cards can correctly report an incomplete status while the meter displays `₹0.00` as though zero were a measured saving. Show “Unavailable” or hide the meter unless the comparison inputs are valid and the relevant projection is completed.

## 8. Cloudflare Worker, D1, and concurrency assessment

### Verified reliability properties

- POST bodies are HMAC-verified before parsing; the allow-list is the default mode and `PUBLIC` must be configured explicitly (`index.js:14-47,57-77`; `webhook_protocol.mjs:27-55`). Secrets are read from Worker environment bindings, not hard-coded. The API account ID is a source constant.
- Message IDs are unique in the D1 inbox; insertion uses `INSERT OR IGNORE`. Same-sender work is ordered by provider timestamp and then inbox sequence (`d1_store.mjs:51-85,232-250`). Older late events receive a resend prompt rather than changing newer conversation state (`message_processor.mjs:30-52`). The 250 ms buffer helps batch near-simultaneous deliveries but cannot guarantee order for an old event arriving after a newer event has been processed; the architecture docs state this limitation.
- Each sender has a two-minute lease. Lease renewal and token checks fence conversation writes, outbox creation, send status changes, and event timestamp updates (`d1_store.mjs:7-16,88-95,98-189,191-230,253-291`).
- The state transition, outbound row, and inbox status are committed in a D1 batch before sending. A send retry reuses saved reply text and does not re-run the conversation transition (`message_processor.mjs:85-110`). D1 documents `batch()` as sequential and transactional, rolling the sequence back if a statement fails. [Cloudflare D1 `batch()`](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch)
- The send API has a 10-second timeout and transient/permanent classification; retries are capped at eight attempts. Cron processes up to 25 senders per run, and each sender drain is capped at 10 messages. Webhook-triggered drains process at most two messages per sender before returning. Outbound delivery is at-least-once, which is correctly documented.

### D1 round trips and scale limits

For a newly queued message, `message_processor.mjs` performs a lock renewal, reads the next message, reads the conversation, batches preparation writes, reads the next message again to confirm persistence, renews the lock before sending, and batches sent-state updates. Webhook persistence itself batches one insert per parsed message; acquire/release are per sender drain. The prepare batch has three statements without a conversation mutation and four when it writes/deletes conversation state; the success batch has four. Batching reduces round trips but each constituent statement remains a distinct query for D1 analytics.

Cron fans out with `Promise.all` to as many as 25 sender drains (`message_processor.mjs:170-179`). This is intentional cross-sender concurrency; same-sender serialization remains in D1. Current D1 docs state a maximum of six simultaneous D1 connections per Worker invocation. It is not established from code alone whether the current binding/query pattern consumes one connection per concurrent drain, so treat 25-way fan-out as a capacity question to measure, not a demonstrated incident. [Cloudflare D1 limits](https://developers.cloudflare.com/d1/platform/limits/)

The scheduled sender query orders by sender ID and takes the first 25 (`d1_store.mjs:425-443`). Under a sustained backlog, this can favor a stable low-ID set; normal HTTP drains and terminal retries reduce that risk, so do not change ordering without measuring queue age by sender. The existing inbox index begins with `(sender_id,status,event_timestamp,sequence)`; the cron query filters statuses globally and joins outbound retry state. Its real row-read behavior needs D1 Insights/query-plan data before recommending another index. Cloudflare exposes query counts, duration, rows read/written, and errors through D1 observability. [D1 query insights](https://developers.cloudflare.com/d1/observability/find-expensive-queries/)

### Verified retention gap

`getConversation()` treats a row as expired after 30 minutes (`d1_store.mjs:3,18-49`). `cleanupExpiredData()` deletes completed/failed inbox data after seven days, idle sender locks after 30 days, and compatibility `processed_messages` rows after 24 hours—but has no `DELETE FROM conversations` statement (`d1_store.mjs:388-423`). A sender who never returns therefore leaves conversation state, including `state_data`, retained indefinitely. The cleanup must protect active leases and senders with queued/reply-pending messages; otherwise it could erase data needed by in-flight processing.

`processed_messages` is created and periodically cleaned, but the current Worker code does not write to it; active deduplication is through `webhook_inbox`. This is a legacy table rather than a current delivery dependency.

## 9. Security and reliability

Signature verification, fail-closed tester allow-listing, server-side secrets, prepared D1 statements, lease fencing, retry caps, and restricted logging are all present. Logs include sender and message IDs and truncated API errors, but do not log raw webhook bodies or message text in the normal request path. Secrets do not appear in the tracked Worker source or Wrangler variables.

Two release risks are conditional but worth controlling:

- The staging deploy job runs on same-repository pull requests targeting `develop`, applies remote D1 migrations, and uses Cloudflare secrets (`.github/workflows/wasm-build.yml:125-188`). This changes a shared Worker and D1 before merge; the README warns about shared staging. The job is limited to same-repository PRs, but the workflow should still treat PR code as trusted before exposing deployment credentials. Consider restricting remote migrations/deploys to a protected branch or a protected environment with approval.
- Both current workflows use mutable major action tags; Node packages are installed ad hoc without a lockfile, and the Emscripten action does not pin an SDK version in workflow configuration. This creates build drift risk. Pin toolchain/dependency versions or use a reviewed lockfile when reproducibility becomes a release requirement.

The Worker buffers the entire signed body before signature verification and has no explicit request-size/message-count cap (`index.js:57-61,88-115`). Since valid signatures are required and the upstream is Meta, this is a low-confidence abuse concern rather than a proven exploitable issue. Record realistic payload size and D1 batch limits before adding caps.

## 10. CI/CD and production readiness

`.github/workflows/cpp-build.yml` runs the native build/tests for `develop` pushes and PRs targeting `develop`; `.github/workflows/wasm-build.yml` builds and runs Worker WASM, parser, message-quality, Worker simulation, local migrations, and browser tests on branch pushes and PRs targeting `develop` or `main`. Production Pages deployment is on successful `main` pushes. Staging deployment is on `develop` pushes and same-repository PRs to `develop`.

The latest `develop` commit’s GitHub checks were successful on 2026-11-28: `build-and-test` took about 17 seconds, `Build and Test WebAssembly` about 72 seconds, and staging deploy about 21 seconds; production deploy was skipped. This is one sampled Actions run, not a duration baseline or a benchmark. No workflow cache is configured. The workflow installs Emscripten and Chromium and downloads Node packages on each run.

Native C++ unit tests do not run for PRs targeting `main`; the WASM workflow compiles the shared engine but configures `BUILD_TESTING=OFF`. This is a verified gap in workflow coverage. The GitHub integration could read the public repository metadata and current check runs, but the develop branch-protection endpoint returned 403 (“Resource not accessible by integration”). Therefore the presence of required checks, review rules, bypass allowances, and branch restrictions remains unverified. Passing checks on one commit do not prove they are required.

No static analyzer, sanitizer, dependency audit, cross-target golden fixture, or D1 query-plan/latency gate is present in the inspected workflow files. These are candidate gates; add only those that map to a concrete regression or release risk.

## 11. F01–F06 verification

| Finding | Result on `develop` | Evidence and conclusion |
|---|---|---|
| **F01. Browser cumulative prepayment validation differs from Instagram.** | **Still valid.** | Browser validates positive event amount and installment only (`web/scenario_planner.js:177-211`). Instagram rejects an event above outstanding and cumulative total above outstanding (`cloudflare/worker/conversation.mjs:592-599`). |
| **F02. Browser calculated output clearing may leave stale visualisations.** | **Still valid.** | New-loan clearing omits cost bar reset and what-if output reset (`web/loan_view.js:172-181`); those panels are outside `#results` (`web/index.html:130-205`). Prepayment cards/meter also remain visible while inputs/rows change (`web/scenario_planner.js:322-410,428-479`). |
| **F03. Baseline projection semantics need clearer documentation.** | **Still valid; documentation is also contradictory.** | README says current baseline is limited to remaining term (`README.md:41-45`), but rate-revision baseline passes `MAX_TENURE_MONTHS` (`src/loan/amortization_simulator.cpp:225-239`). The no-prepayment baseline in `simulatePrepayments` uses remaining tenure (`:304-322`). Browser architecture lists baseline strategies but omits the different cap. |
| **F04. Copilot optimisation PR mixed application changes with instruction optimisation.** | **Historically verified.** | Merged PR [#16](https://github.com/thedailyfinanceindia/daily-finance-india-loan-simulator/pull/16), branch `chore/copilot-context-optimization`, changed 13 files: Copilot/instruction/context documentation plus `web/app.js`, `web/app_controls.js`, `web/index.html`, `web/styles.css`, and the browser test. It mixed workstreams; it is a process finding, not a current runtime bug. |
| **F05. Develop branch protection and required CI checks need verification.** | **Partially verified; settings remain unknown.** | Workflows and one successful current-commit run are visible. The GitHub branch-protection endpoint was inaccessible to the read-only integration (403), so required contexts/reviews/bypass rules cannot be confirmed here. |
| **F06. Copilot token and premium-request savings have not been demonstrated.** | **No evidence of demonstrated savings found; actual account usage is unverified.** | PR #16 has no description with before/after metrics, and repository/workflow files contain no Copilot request/token or cost telemetry. The linked account’s usage/billing data is outside repository access. Do not claim savings or infer zero savings. |

## 12. Benchmarking strategy

No measurements are reported here. The following runs should record revision, hardware/runtime versions, build flags, warm/cold state, input data, sample count, median, p95, and any errors. Keep numeric correctness checks separate from timing.

| Area | Reproducible method | Metrics and controls |
|---|---|---|
| C++ EMI | Add a small opt-in benchmark executable without a third-party harness. Build the library in Release. Use representative 1M/5M/1B INR principals, 0%, ordinary, and 100% rates, and 1/240/600 months. Warm up, then run enough iterations per sample to exceed timer granularity. | ns/call, calls/sec, median/p95; consume results so the compiler cannot remove calls. Compare with an independently approved reference. |
| C++ amortisation | Benchmark baseline, rate revision, and prepayment cases for early payoff, 600-month payoff, non-amortising loan, and event counts 0/1/12/600. Use events spread across the term and concentrated in one month. | us/call, projections/sec, allocation count/bytes, peak resident memory. Instrument allocations only in the benchmark executable. Record status and money-result error with each case. |
| WASM | In Chromium and Node, measure module instantiation separately from warm calculation calls. Compare direct exported Worker C ABI calls with `loan_engine.mjs`; compare browser Embind calls with the browser UI call path. Copy/read buffers exactly as production does. | Cold initialization ms, warm p50/p95 call latency, JS/bridge overhead, memory buffer bytes before/after, `.wasm` bytes and compressed bytes. Run on the exact CI Emscripten version. |
| Browser | In a Playwright page, mark input event, calculation start/end, and next paint. Instrument the calculator wrapper to count engine calls while editing each field and moving each slider. Exercise the existing loan and 600-row stress case separately. | Input-to-paint p50/p95, WASM call count per edit, DOM nodes created, long tasks, and memory. Repeat on desktop and a constrained device profile; avoid treating headless CI timing as user-device latency. |
| Worker and D1 | Use the existing signed webhook simulator for correctness/fault cases. Do not load-test the public production Worker. The former development Worker/D1 are retained temporarily but are not deployed or used by the application workflow; any future remote test environment needs separate approval and an explicitly isolated database. Measure retry windows with injected transient/permanent API responses. | Webhook ack and completion p50/p95/p99, D1 queries and rows read/written per inbound, queue age/depth, lease contention/wait, sends per message, retry attempts, invocation errors, and different-sender concurrency. Query analytics can be sampled; account for sampling. |
| CI/CD | Export at least 20 recent comparable Actions runs by workflow/job. Separate install, compile, test, artifact, and deploy phases. Compare cold and cache-hit runs only after introducing a cache. | Median and p95 per job and whole pipeline, queue time vs execution time, cache hit rate, flaky/retry count. Current single run is only a reference sample, not a baseline. |

Use the benchmark results to decide whether to remove schedule serialization, replace the event map, add a debounce, reduce scheduled fan-out, or add caches. Do not make those changes solely from code inspection.

## 13. Prioritised engineering backlog

Each item includes implementation evidence and a reviewable finish condition. Complexity is relative to this repository.

### P1 — Align browser and Instagram prepayment validation (F01)

- **Problem/evidence:** browser accepts per-event amounts above the starting balance and cumulative event totals above it; Instagram rejects them. See `scenario_planner.js:177-211` and `conversation.mjs:592-599`.
- **Improvement:** agree one product rule and implement it in both channels. The current Worker rule is positive events and total requested amount no greater than starting outstanding. Keep the C++ month-by-month cap as a separate protection for balance-at-event behavior.
- **Benefit:** same plan is accepted or rejected consistently; users do not receive different channel behavior.
- **Complexity/risk:** low; avoid changing the C++ cap or the order of EMI/prepayment application.
- **Tests:** browser and Worker cases for one amount over balance, cumulative over balance, exact-balance total, duplicate installment, and a later event after payoff; retain C++ cap tests.
- **Acceptance:** browser and Instagram apply the same validation outcomes for the same event list; existing projection totals/statuses remain unchanged for accepted plans.

### P1 — Invalidate stale browser results on input changes (F02)

- **Problem/evidence:** chart and what-if content remain after new-loan input becomes invalid; prepayment results and savings remain after fields or rows change. See `loan_view.js:141-181`, `scenario_planner.js:322-410,428-479`, and `index.html:130-205`.
- **Improvement:** centralize per-panel invalidation for the new-loan chart/what-if and prepayment result/meter. Clear or mark stale outputs as soon as their input set changes; reset bar widths and ARIA text as well as numbers.
- **Benefit:** visible results always correspond to visible inputs.
- **Complexity/risk:** low to medium; ensure rate-revision live re-render behavior and result announcements remain intact.
- **Tests:** calculate, edit one input to an invalid value, clear inputs, edit prepayment amount/tenure/installment, add/remove a row, and assert no stale result or meter remains.
- **Acceptance:** after any relevant input changes, old projections are hidden or explicitly marked stale; all visual and screen-reader summary values reset together.

### P1 — Fix baseline semantics in docs and user labels (F03)

- **Problem/evidence:** README’s remaining-term statement conflicts with rate-revision code. Rate-revision baseline uses up to 600 months while `simulatePrepayments` baseline uses the entered remaining term.
- **Improvement:** define names and limits separately: “current-rate/current-EMI payoff projection (max 600 months)” for rate revision; “remaining-term baseline” for current position and prepayment comparison. Align README, both architecture docs, browser cards, and Instagram wording.
- **Benefit:** users understand why the same current loan may have different projection status/interest across capabilities.
- **Complexity/risk:** low; documentation and labels only, no financial behavior change.
- **Tests:** documentation review plus browser/Worker message assertions for labels and stated limits; engine golden checks preserve existing semantics.
- **Acceptance:** every surface states the relevant cap and all docs match `simulateRateRevision` and `simulatePrepayments` behavior.

### P1 — Expire inactive D1 conversation state safely

- **Problem/evidence:** logical expiry is 30 minutes, but Cron cleanup never deletes `conversations` (`d1_store.mjs:18-49,388-423`). `state_data` includes loan inputs.
- **Improvement:** add a bounded cleanup for expired conversations, with predicates excluding active sender leases and any queued/reply-pending inbox rows. Decide the retention period and add an index only if query-plan/row-read evidence supports it.
- **Benefit:** enforce stated retention and bound accumulated personal financial data/database growth.
- **Complexity/risk:** medium; unsafe deletion can discard state needed by a pending reply or a live session. Preserve migration order and lease semantics.
- **Tests:** local D1 migration plus Worker tests for expiry, pending reply, queued message, active lease, and inactive conversation cleanup; verify boundary timestamps.
- **Acceptance:** inactive rows are deleted after the documented period; active/pending rows survive; cleanup is idempotent and has bounded work per Cron run.

### P1 — Verify branch protection and make production checks enforceable

- **Problem/evidence:** native workflow targets only `develop`; main PRs run WASM checks but not native C++ tests. Current branch-protection settings are not readable via this audit connection.
- **Improvement:** configure required CI contexts and review rules on `develop` and `main`; include native C++ tests for `main` PRs or share them in the main validation workflow. Limit staging migration/deploy credentials to trusted code/environment.
- **Benefit:** prevent merges/releases that have not passed the same native financial tests and reduce accidental shared-staging changes.
- **Complexity/risk:** low for workflow; repository settings require an owner/admin. A deployment approval gate can slow staging feedback.
- **Tests:** open a test PR to each target branch and verify required status checks block merge when failing; verify forks cannot access Cloudflare credentials and staging deploy conditions behave as intended.
- **Acceptance:** required contexts are visible in branch rules; failing native or WASM CI blocks merge; production deploy can only follow the protected `main` path.

### P2 — Add cross-target financial contract fixtures

- **Problem/evidence:** native, browser, and Worker suites use overlapping hand-coded examples, but no shared fixture proves same inputs/statuses/results at all adapters. Boundary validation is already divergent.
- **Improvement:** maintain a small fixture set for new-loan and existing-loan cases and feed it to native tests, Embind/browser, and Worker ABI tests. Include status, installments, optional deltas, and validation outcomes.
- **Benefit:** detect adapter, compiler, or channel drift without duplicating formulas.
- **Complexity/risk:** medium; numeric comparisons need an agreed tolerance and should reflect the UI’s paise formatting and approved financial reference.
- **Tests:** zero/ordinary/high rate, shortest/longest term, non-amortising, early payoff, prepayment at payoff, duplicate month, exact cumulative cap, and invalid boundary cases.
- **Acceptance:** each adapter produces identical statuses/month counts and amount results within the approved tolerance; failures identify the target and input fixture.

### P2 — Enforce the prepayment-event count at the input boundary

- **Problem/evidence:** browser rows and Instagram `state_data.prepayments` can grow beyond 600, while Embind and the Worker C ABI reject more than 600 events (`src/wasm/loan_wasm.cpp`, `src/wasm/loan_worker.cpp:132-139`). The Instagram flow can therefore collect an unprocessable plan and only fail after `DONE`.
- **Improvement:** prevent adding/storing event 601, state the supported maximum in the UI and conversation prompt, and validate defensively in `loan_engine.mjs` before writing the fixed ABI buffer.
- **Benefit:** fail early with a recoverable explanation and bounded conversation state.
- **Complexity/risk:** low; choose whether existing 600-entry scenarios remain supported and do not silently truncate.
- **Tests:** 600 events accepted and calculated; event 601 rejected without being persisted; Worker user receives an actionable message; browser Add control is disabled or explains the cap.
- **Acceptance:** no caller can reach the C ABI with more than 600 events through either product channel, and no accepted plan is truncated.

### P2 — Measure Worker throughput and query plan before scaling changes

- **Problem/evidence:** up to 25 concurrent Cron sender drains, repeated per-message read/lease checks, a stable sender-ID selection order, and no production latency/query telemetry in the repo. D1 supports query analytics; current query cost is unknown.
- **Improvement:** capture queue age/depth and safe counters, inspect D1 Insights and query plans, and run isolated same-sender/different-sender load tests. Only then adjust concurrency/order/indexing or batching.
- **Benefit:** scale based on actual row reads, lock contention, and send latency while preserving ordering and idempotency.
- **Complexity/risk:** medium; metrics must not log message text or secrets. Do not remove sender locks.
- **Tests:** simulator reliability suite, local D1 query/transaction checks, and staged low-volume test with allow-listed senders.
- **Acceptance:** p95/p99 latency, query count/rows, queue age, and retry behavior meet explicitly chosen throughput targets with no stale state, duplicates beyond documented at-least-once sends, or sender-order violations.

### P2 — Improve build reproducibility and collect CI baselines

- **Problem/evidence:** no dependency lockfile or explicit Node manifest; `npm install --no-save` resolves unpinned esbuild/Playwright, and Emscripten setup is not version-pinned in the workflow. No cache is configured. Latest single sample is 17s native and 72s WASM.
- **Improvement:** pin the compiler/SDK and Node tool versions, record a lockfile or use exact package versions, then gather at least 20 run samples. Add compiler/package caches only if install/build time dominates and cache keys include toolchain versions.
- **Benefit:** reproducible builds and data-backed CI time reduction.
- **Complexity/risk:** low to medium; pin changes need periodic security/toolchain updates. Cache invalidation errors must not reuse incompatible artifacts.
- **Tests:** clean runner build and cache-miss/cache-hit builds produce equivalent test outputs and artifacts.
- **Acceptance:** CI can be reproduced from pinned inputs; report median/p95 before/after and cache hit rate without attributing savings from a single run.

### P2 — Benchmark schedule payload and unavailable savings display

- **Problem/evidence:** browser serializes full monthly schedules that current views do not use; Worker computes schedules but discards them. The savings meter turns missing optional deltas into zero (`scenario_planner.js:322-349`).
- **Improvement:** first benchmark realistic and maximum cases. If serialization/allocation is measurable, add a summary-only projection path while preserving the detailed public API; show unavailable savings when engine deltas are null.
- **Benefit:** reduce avoidable JS object allocations and prevent “zero” from disguising an unavailable comparison.
- **Complexity/risk:** low for the display fix; medium for a summary path because it touches public WASM result shape and memory behavior.
- **Tests:** benchmark before/after plus browser/Worker status cases for completed and non-completed projections.
- **Acceptance:** no visible savings amount is shown when the engine returns no savings delta; summary-only mode preserves all current summary values and status codes; measurable latency/allocation reduction is recorded before adopting it.

### P3 — Remove or formally retire the unused `processed_messages` table

- **Problem/evidence:** current deduplication uses `webhook_inbox`; `processed_messages` is only created and cleaned, with no writes in current source.
- **Improvement:** verify no deployed legacy version still depends on it, then document retirement and use a forward-only migration if deletion is approved.
- **Benefit:** smaller schema/cleanup surface.
- **Complexity/risk:** low code, medium operational risk if an older deployment still uses the table.
- **Tests:** migration sequence on a fresh local D1 and upgrade from a representative prior schema; grep/CI guard against unexpected use.
- **Acceptance:** deployed versions no longer read/write the table and all migration upgrade paths remain valid.

## 14. Migration strategy

1. **Agree contracts first:** confirm the cumulative cap rule and precise baseline wording. Keep formulas, monthly payment order, rate conversion, caps, and `long double` unchanged.
2. **Add regression coverage:** encode F01–F03 and current projection statuses before altering UI or docs. Add cross-target fixtures as a separate task.
3. **Fix browser lifecycle:** invalidate each result panel on its own input changes; preserve existing rate-revision live update after the first explicit run.
4. **Fix retention:** introduce a bounded conversation cleanup with in-flight exclusions; test with local D1 migrations and memory D1 reliability tests before staging.
5. **Harden gates:** verify repository branch rules with an admin-capable account; require both native and WASM checks where appropriate; gate remote migration/deployment credentials.
6. **Measure, then tune:** gather native/WASM/browser/Worker/CI baselines. Change allocation strategy, scheduled fan-out, indexing, or event handlers only when a measured target is missed.

Keep each phase in a scoped change set. Instruction/context changes should not be mixed with product behavior or styling work, consistent with the PR #16 lesson.

## 15. Testing and regression strategy

- **Native C++:** run all three CTest targets for changes to the engine; use high-precision/independent reference values for sensitive rate and balance boundaries; keep tests for zero rate, non-amortising EMI, epsilon payoff, final-payment capping, event ordering, and max tenure.
- **WASM:** run both browser and Worker target builds. Assert exported symbols, status/error mappings, exact result-buffer layout, event-count boundaries, and immediate result copying. Include a call after a failed call to prove stale static result buffers are never consumed.
- **Cross-channel finance:** run the same fixtures through native, Embind, and C ABI. Compare status and month count exactly; compare monetary values to a reviewed paise-level tolerance.
- **Browser:** cover invalid/cleared base inputs, chart/what-if reset, rate comparison live updates, prepayment input/row invalidation, cumulative caps, unavailable savings, keyboard behavior, reduced motion, and responsive breakpoints.
- **Worker/D1:** keep signed request, duplicate MID, same-sender order, stale timestamp, lock takeover/fencing, D1 batch rollback, pending reply retry without state reapplication, permanent/transient/exhausted send, and allow-list tests. Add migration-backed local D1 tests for cleanup and transaction constraints; the current in-memory D1 double alone cannot prove Cloudflare runtime behavior.
- **CI/release:** exercise PRs to both develop and main, verify required checks, run migrations against a fresh local D1, and ensure remote staging migrations/deploys only run under the approved trust/approval path.

