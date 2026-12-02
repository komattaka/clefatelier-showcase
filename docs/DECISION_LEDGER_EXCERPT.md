# ClefAtelier — Curated Decision Trace Ledger Excerpt

> **Engineering Principle**: Human architectural & evaluation decisions live in an append-only ledger that outranks agent heuristics. Agents may extend capability, never silently contradict recorded ledger constraints.

---

| ID | Summary | Key Constraint / Outcome |
|---|---|---|
| **D-005** | **Conditional Separation Instead of Mandatory Demucs** | Never force heavy stem separation blindly on solo instruments; invoke only when measurement proves F1 gain, and fail loudly if enabled when unavailable. |
| **D-009** | **Standardize on Objective `mir_eval` Metrics** | Replaced legacy ad-hoc evaluation scores with strict `mir_eval` note onset (`50 ms`, `±50 cent`), on+off, TAB F1, and Beat F1 metrics. |
| **D-010** | **Strict License-Boundary Hygiene** | Segregates non-commercial research weights from MIT/OSS redistributable components; the public `clefatelier-showcase` snapshot enforces zero research priors/copyrighted audio via `audit_public_release.py`. |
| **D-013** | **Local Clean Architecture Adoption** | Replaced complex cloud emulator queues with non-blocking `asyncio.to_thread` FastAPI + Next.js Atelier UI, cutting cold-start latency while keeping genuine end-to-end execution. |
| **D-016** | **Automated 5-Axis Quality Gate + Anti-Weakening** | Automated pre-push gates block commits that weaken test thresholds, bypass hooks, or drop baseline scores. |
| **D-017 / D-018** | **88-Key Piano (`AR-6`) & Rebrand (`ClefAtelier`)** | Unfroze 88-key polyphonic grand-staff transcription on a zero-regression guarantee (`0.00 pt` guitar drop) and unified the product identity as **ClefAtelier**. |
