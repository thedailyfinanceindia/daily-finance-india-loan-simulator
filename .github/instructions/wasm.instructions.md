---
applyTo: "src/wasm/**,CMakeLists.txt"
---

# WebAssembly Interfaces

- Keep the browser and Worker bindings separate.
- Browser changes use the Embind interface in `src/wasm/loan_wasm.cpp`;
  preserve exported method names and result/data contracts.
- Worker changes use the standalone C ABI in `src/wasm/loan_worker.cpp`;
  preserve exported functions and return-buffer ownership.
- Inspect the direct browser caller or `cloudflare/worker/loan_engine.mjs`
  when changing an interface.
- Preserve CMake target names, exported symbols, memory settings, and
  `-sENVIRONMENT=web` behavior unless the task explicitly requires a change.
- Run the browser or Worker WASM integration test affected by the interface,
  and build with Emscripten when a binding or ABI changes.

Read `docs/web-architecture.md` for browser bindings and
`docs/instagram-instabot-architecture.md` for Worker bindings only when relevant.
