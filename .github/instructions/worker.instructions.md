---
applyTo: "cloudflare/worker/**,cloudflare/migrations/**,cloudflare/wrangler.toml"
---

# Cloudflare Worker

- Preserve webhook signature verification, sender allow-list behavior,
  conversation state, D1 inbox/outbound consistency, sender leases, ordering,
  retry semantics, and at-least-once delivery behavior.
- Keep existing state and migration compatibility; inspect the direct store,
  processor, parser, or conversation module before changing shared behavior.
- Do not modify production/staging configuration or deployment behavior unless
  explicitly requested.
- Do not load browser-only architecture for Worker-only changes.
- Treat `cloudflare/worker/loan_worker.wasm` as generated; change the C++ WASM
  source and build pipeline for engine changes.
- Use the local D1 test substitute and local simulation; do not contact Meta or
  Cloudflare as part of ordinary tests.

Read `docs/instagram-instabot-architecture.md` for webhook, D1, lease, retry,
or conversation architecture. Relevant tests are in `tests/cloudflare/` and
`tests/wasm/loan_worker.test.cjs`.
