# UI: simplify queue timing implementation

## Planning

User (verbatim): that's an awful lot of new code, can you make the net increase a lot smaller?

Assistant: inspected the last change (net 116 runtime lines, 246 test lines, and 113 transcript lines). Proposed reusing existing queue state, consolidating event payloads, and sharing test setup while preserving behavior and coverage. Explained AGENTS.md's requirement to â€œAsk user to confirm or refineâ€.

Question: Confirm this simplification plan: reuse queue state, consolidate event handling and test setup, while preserving behavior and coverage?

User (verbatim):
> Confirm this simplification plan: reuse queue state, consolidate event handling and test setup, while preserving behavior and coverage?
> do it any way you see fit

Assumptions: the server's event format is internal to this application's coordinated client/server; retain the prior explicit â€œCommit without itâ€ preference. No unanswered questions or diagrams. Existing timing, session, concurrency, retry, skip, refresh, and tooltip behavior is retained.

## End phase

Task list reviewed: implementation, consolidation, required second pass, and checks complete. Reviewer found no correctness issues and shortened one comment. Existing process slots and progress replace duplicate tracking; one batched SSE payload replaces two event paths. Both new test files were merged into existing suites using shared setup; all cases/assertions remain.

Validation: 117/117 tests across 13 files pass; typecheck, production build, and diff whitespace checks pass. Existing app-test React act warnings remain. No engines or GPU work ran.

Assistant: All 117 tests, typecheck, and the build pass. Iâ€™m committing the simplification now. The code-and-test reduction is 127 lines; Iâ€™ll count the required transcript separately in the final total.

Commit: `UI: simplify queue timing implementation` â€” Reuse existing process slots and file progress for timing; combine job and measurement events, use MobX structural comparison, and share queue test setup to remove duplicate bookkeeping and harnesses while preserving behavior and coverage. Commit without a ticket under the earlier user choice.

Completion: Removed 127 net code/test lines, cutting the timing featureâ€™s increase by 35% (362 â†’ 235). Including the required transcript, the net reduction is 96 lines. Committed; all 117 tests, typecheck, and build pass. I can push it when youâ€™re ready.

### Polluted working tree

Existing `scripts/repro-edge-compositor-stall.md` changes remain excluded.
