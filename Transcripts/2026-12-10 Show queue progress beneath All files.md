# UI: show queue progress beneath All files

## Planning phase conversation

**User:**

On the "All files" row of the left tree, under "All files", add a pair of thin progress bars when a queue is running, the first for how many finished files out of all files there are, and a second for the progress of the current file. Don't increase height of the row by more than 80%, and add a tooltip on the progress bars showing like "3/5 files converted\nCurrent file: 35% of \<filename> (\<size>)"

**Assistant:**

I’ll check how the tree row and queue progress are wired up, then propose a brief implementation and test plan for confirmation, as required by your AGENTS.md.

**Assistant:**

The queue supports concurrent conversions. I propose:

- Add two 4px bars beneath “All files,” adding about 12px to the row—within your 80% limit.
- Count successfully finished files against all files shown in the tree. Show the bars while files are queued or processing.
- Show the first active file’s progress; when several run concurrently, list each in the tooltip with its percentage, filename, and source size.
- Test visibility, counts, live progress updates, tooltip text, and concurrent files, then run the required second-pass review and checks.

The working tree also has an existing edit to `scripts/repro-edge-compositor-stall.md`; I’ll leave it untouched.

AGENTS.md requires: “Ask user to confirm or refine.” That’s why I’m pausing before implementation.

**Assistant question:** Confirm this plan, including using all tree files as the total and the first active file for the second bar?

Options: Confirm plan; Refine plan.

**Assistant:** Please confirm or refine the plan above. Your AGENTS.md requires plan confirmation before implementation.

**User:**

Confirm this plan, including using all tree files as the total and the first active file for the second bar?
Refine plan

**Assistant question:** What would you like changed in the plan—file total, concurrent-file behavior, bar layout, or something else?

**Assistant:** What would you like changed in the plan: file total, concurrent-file behavior, bar layout, or something else?

**User:**

What would you like changed in the plan—file total, concurrent-file behavior, bar layout, or something else?
use 7px per bar, 1px between the two

**Assistant:**

I’ll use two 7px bars with a 1px gap, keeping the rest of the plan as proposed. I’ll fit the 15px stack beneath the label within the row-height limit, then test the behavior and run the required review.

## Questions, answers, and assumptions

- Plan confirmation: user requested refinement, then specified 7px bars with a 1px gap.
- Unasked assumption: that refinement leaves the other proposed behavior in effect, as stated before implementation.
- Unasked assumption: the total includes all visible tree files, including unqueued and failed files. Only successfully finished files count as converted. Excluded files and stale jobs outside the tree do not count.
- Unasked assumption: the first active file is the first processing entry in visible-file order. Other concurrent files appear on additional tooltip lines.
- Unasked assumption: use a native multiline `title` tooltip, source basename and size, and the existing MB/GB formatting shared with the details view.
- Unasked assumption: when work is queued but no file is processing, the second bar is empty and its tooltip says “Current file: waiting to start”. Both bars disappear when no visible work remains queued or processing.
- Ticket-number question and answer are recorded below. No timed-out questions or Mermaid diagrams.

## End phase

Task list reviewed: implementation, tests, and second pass complete; transcript and commit preparation follow.

Second pass: an independent subagent reviewed the original request, planning Q&A, refined plan, and task changes under AGENTS.md. It found no correctness issues and removed an extra trailing blank line in `DetailPage.tsx`.

Validation: the three new tests failed before implementation because no progress bars existed, then passed. The full suite passes (13 files, 111 tests), `npm.cmd run typecheck` passes, `npm.cmd run build` passes, and `git diff --check` passes. Existing app tests emit React `act` warnings; the new progress tests pass without warnings. Checks run from the physical `D:\batch-recompressor` path because Vitest cannot load the new test through the `C:\Dev\batch-recompressor` alias. The UI stylesheet gives a minimum normal row height of 24.3px; the bars add 16px including the top margin (about 66%, under the 80% limit). Actual browser geometry was not measured.

**Assistant:**

The implementation and second-pass review are complete. All 111 tests, TypeScript checking, and the production build pass. I’m preparing the required transcript and commit; the existing script edit will stay excluded.

AGENTS.md requires the ticket-number question before committing: “To include a ticket number in the commit message, enter it now.”

**Assistant question:** To include a ticket number in the commit message, enter it now.

Options: Don't commit yet; Commit without it.

**User:**

To include a ticket number in the commit message, enter it now.
Commit without it

**Answer:** Commit without a ticket number.

**Proposed commit message:**

```text
UI: show queue progress beneath All files

Show overall conversion completion and current-file progress in two 7px bars
beneath the sidebar's All files label while visible work is queued or running.
Separate the bars by 1px and keep row-height growth below 80%. A multiline
tooltip reports finished/total files and each active file's percentage, name,
and source size. AllFilesTreeLabel observes queue updates independently, and
both file views reuse fmtSize for consistent size labels.

Cover live updates, completion, waiting, cancellation, visible-file counts,
selection, and concurrent conversions with component tests.
```

### Polluted working tree

The pre-existing changes in `scripts/repro-edge-compositor-stall.md` are left untouched and excluded from the task commit.

**Assistant final while awaiting the ticket/commit choice:**

Implemented two 7px bars with a 1px gap and the requested tooltip. All 111 tests, typecheck, and build pass. Awaiting your commit choice.

### Polluted working tree

Existing `scripts/repro-edge-compositor-stall.md` changes remain untouched.

**Assistant:**

I’ll commit the progress-bar changes and transcript without a ticket number, leaving the existing script edit out.

**Completion message:**

Committed: `UI: show queue progress beneath All files`.

All 111 tests, typecheck, and build pass. I can push it when you’re ready.

### Polluted working tree

Existing `scripts/repro-edge-compositor-stall.md` changes were excluded.
