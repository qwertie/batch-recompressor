# UI: estimate current queue conversion time

## Planning phase conversation

**User:**

Hmm I'd like measurements added to the tooltip: how much time has been spent converting so far and how much longer it'll take to finish the conversion. Let's measure that based on how much time has been spent converting so far and how many bytes of input files have been processed so far. Remember that the progress bar can include files that have not been processed In the current session, so we can't count those

**Assistant:**

I’ll check how conversion progress reaches the UI and what timing information the queue retains. Then I’ll propose a plan for measuring elapsed time and estimating what remains using only work observed in the current session.

**Assistant:**

The queue can mark files finished simply because their output already exists, so those files must contribute no bytes to the speed calculation.

I propose:

- Define a session as one continuous queue run, ending when the queue drains. Keep measurements on the server so refreshing the UI preserves them.
- Measure elapsed wall-clock time spent converting, counting overlapping conversions once.
- Estimate processed input bytes as each file’s source size × its progress, plus files actually converted during this run. Exclude earlier completions and skipped outputs.
- Estimate time remaining for queued and active files as `remaining input bytes × elapsed time ÷ processed input bytes`. Show “Estimating…” until enough progress exists.
- Add elapsed and estimated remaining time to the tooltip. Test historical completions, skipped outputs, concurrent jobs, retries, and session resets; then run the required review and checks.

AGENTS.md requires: “Ask user to confirm or refine.” The session definition and queue-only estimate also need confirmation before implementation.

**Assistant question:** Confirm this plan, with measurements resetting after the queue drains and time remaining covering queued/active files?

Options: Confirm plan; Refine plan.

**Assistant:** Please confirm or refine the plan above—particularly resetting measurements when the queue drains and estimating time remaining only for queued/active files.

**User:**

Confirm this plan, with measurements resetting after the queue drains and time remaining covering queued/active files?
Confirm plan

**Assistant:**

I’ll implement the measurements on the queue server, starting with tests that verify earlier completions and skipped outputs contribute no bytes to the estimate.

**User:**

in addition to elapsed and estimated remaining time to the tooltip, express the combo as a percent

**Assistant:**

I’ll also show a time-based completion percentage: `elapsed ÷ (elapsed + estimated remaining) × 100`. It will use the same current-run byte measurements, so earlier completions won’t inflate it.

**User:**

labeling the combo as "Percentage of current queue done: P%"

**Assistant:** I’ll use the label “Percentage of current queue done: P%”.

## Questions, answers, and assumptions

- Plan confirmation: the user confirmed the proposed continuous-run session boundary and queued/active-only remaining estimate.
- Percentage: the user requested the combined percentage and specified its exact label. The stated formula is elapsed / (elapsed + estimated remaining) × 100.
- Unasked assumption: source size × reported conversion progress estimates processed input bytes; this is not a direct count of filesystem reads.
- Unasked assumption: work spent on failed or cancelled attempts remains part of this run’s measured effort and throughput. Retrying a file records additional work; cancelling removes its unfinished bytes from the remaining workload. Clearing an old record does not erase effort already measured.
- Unasked assumption: timing begins when FFmpeg starts, continues through finalization, and excludes gaps with no actual conversion active. A monotonic server clock avoids system-clock adjustments affecting durations.
- Unasked assumption: send a named queue-progress event once per second while the UI is connected, alongside immediate job updates, to refresh elapsed time even when file progress stalls. Stop its timer when the connection closes.
- Unasked assumption: display compact hour/minute/second durations and whole percentages, with “Estimating…” for the remaining time and percentage before a positive elapsed-time/byte sample exists.
- The earlier explicit commit preference, “Commit without it”, remains in effect; no ticket number was supplied for this extension. No repeated commit authorization is needed.
- No timed-out questions or Mermaid diagrams.

## End phase

Task list reviewed: implementation, tests, and required second pass are complete. Transcript and commit preparation are complete; the task changes will be committed without a ticket number under the user’s earlier choice.

Second pass: an independent subagent reviewed the original prompt, confirmed plan, percentage additions, and current changes under AGENTS.md. It found no correctness issues. It expanded a one-line loop, documented the injectable monotonic clock, wrapped a comment, and improved test names.

Validation: the new queue-measurement, synchronization, and tooltip checks failed before their implementations, then passed. The full suite passes (15 files, 117 tests), `npm.cmd run typecheck` passes, `npm.cmd run build` passes, and `git diff --check` passes. The real loopback integration test confirms the state snapshot’s measurements plus immediate and periodic named SSE events. New tests use controllable unspawned child-process objects; no encodes, GPU tests, or benchmarks ran. Existing app tests still emit React `act` warnings; the new measurement tests are clean.

**Assistant:**

The second-pass review found no correctness issues; it made small style and documentation edits. The focused tests and event-stream check pass. I’m running the full suite and production build, then I’ll commit using your earlier “Commit without it” choice.

**Assistant:**

All 117 tests, typecheck, and the production build pass. I’m committing the tooltip measurements and transcript now; the existing script edit will remain excluded.

**Commit message:**

```text
UI: estimate current queue conversion time

Report elapsed conversion time, estimated time remaining, and Percentage of
current queue done in the All files progress tooltip. Estimate remaining time
from input bytes converted per elapsed wall-clock time in the current run,
excluding earlier completions and skipped existing outputs. Reset samples
for a new run after the queue drains, and only include queued or active files
in the remaining workload.

EncodeQueue.getProgress accumulates actual-run byte progress and overlapping
conversion time. State snapshots and named queue-progress SSE heartbeats keep
ViewModel measurements current across page reloads and between file progress
reports. Preserve measured work across failures, cancellation, and retries.

Cover queue accounting, refresh synchronization, tooltip values and labels,
and immediate and periodic SSE delivery with tests.
```

**Completion message:**

Added elapsed time, estimated time remaining, and “Percentage of current queue done: P%”, using only work from the current queue run.

Committed; all 117 tests, typecheck, and build pass. I can push it when you’re ready.

### Polluted working tree

Existing `scripts/repro-edge-compositor-stall.md` changes remain excluded.
