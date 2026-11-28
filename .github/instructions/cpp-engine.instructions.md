---
applyTo: "src/loan/**/*.cpp,include/**/*.hpp,src/main.cpp"
---

# C++ Loan Engine

- Keep financial calculations and numerical assumptions in C++.
- Preserve C++17 and existing public types and methods.
- Preserve rounding, iteration limits, balance caps, and EMI/recalculation
  behavior unless the task explicitly changes a specification.
- Treat headers as public interfaces and update direct callers when signatures
  or result types change.
- Add or update unit coverage in `tests/loan_calculator_tests.cpp`,
  `tests/loan_comparison_tests.cpp`, or `tests/amortization_simulator_tests.cpp`.

For native changes, configure and test with CMake:

```powershell
cmake -S . -B build -G Ninja
cmake --build build
ctest --test-dir build --output-on-failure
```
