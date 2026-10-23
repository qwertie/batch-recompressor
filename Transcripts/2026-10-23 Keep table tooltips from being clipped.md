# Keep table tooltips from being clipped

## Planning phase

**User:** (screenshot of the file table: the "Planned FFmpeg command" tooltip on a density cell is cut off at the bottom of the table) ok thanks. I'm unsure what to do with that stuff, but can you fix this bug? Tooltips on tables are clipped by the bottom of the table

No questions were asked. Cause: `TableBoundary` in DetailPage (`contain: layout paint`, the Edge whole-system-stall workaround) clips every descendant, including the tooltip bubble that `Tip` switched to `position: absolute` inside `[data-paint-boundary]`. Plan: keep the containment and portal the bubble to `document.body` while it is shown.

## Assumptions made without asking

- Tooltip bubbles are now created only while hovered or focused, so tests that read tooltip text hover first.
- No ticket number (the same answer as for the previous commit).

## End phase

- TDD: `Bug_2026_10_TableTooltipClippedByPaintBoundary` failed before the fix and passes after it.
- Second pass (subagent): changed my plain-span/`css` approach back to styled components using `styled('span', forwardRef)` (goober does forward refs that way), and dropped the now-unneeded `position: relative`. Not fixed: an open bubble doesn't follow scrolling or resizing, the same as before.
- Manual check in a browser with a 1,088-file state copy: the bubble sits under its density cell and overlaps the rows below it. One preview-browser hang happened during a real-mouse hover after `scrollIntoView` on that page. Synthetic-hover reruns didn't hang, so I couldn't attribute it to this change.
- Tests: 104/104 pass on the staged snapshot by itself; typecheck passes.
- Polluted working tree: uncommitted changes I didn't make were left out of the commit: the path cell, status and progress slot layout in `DetailPage.tsx`, the matching tests in `tests/app.test.tsx`, `scripts/repro-edge-compositor-stall.md` and `run-desktop-app.bat`.
