# Use datatable-tree for file table and sidebar tree

## Planning phase

**User:** update the UI to use the new DataTable-tree npm package for tables. Let me know how easy/hard it is (in terms of lines you have to read and tool calls) to locate detailed documentation

**Assistant:** Reported doc-lookup metrics (~4–6 calls / ~473 lines for npm metadata, README, and `manual.html`; +9 calls / ~1,240–2,379 lines for `.d.ts`, CSS, theme, and reactivity internals) and proposed a plan to install `datatable-tree`, register a `mobx-react-lite` reactivity adapter + dark theme, and convert `DetailPage.tsx`'s file table. Asked two clarifying questions:
1. Scope: convert only `DetailPage.tsx`'s file table, or also switch the sidebar `Tree.tsx` to `TreeList`?
2. Selection & virtualization: keep `selMode="noSelect"` and virtualization off, or enable row selection / table virtualization?

*(Interlude: user asked follow-up questions about optimizing `D:\datatable-tree` docs, npmjs search ranking, `llms.txt`, and bumping `datatable-tree` to `0.1.2`.)*

**User:** now install DataTable into batch-recompressor including sidebar (TreeList) and enable virtualization on the potentially bigger main table of files

## Questions and answers

- **Q:** Convert only `DetailPage.tsx`'s file table, or also switch sidebar `Tree.tsx` to `TreeList`?
  **A:** Include the sidebar (`TreeList`).
- **Q:** Keep virtualization off or enable it on the file table?
  **A:** Enable virtualization on the main file table.

## Assumptions made without asking

- Kept `selMode="noSelect"` on the file table (clicking a file path still opens the file directly).
- Implemented a custom `ReactivityAdapter` with the existing `mobx` + `mobx-react-lite` dependencies instead of adding `mobx-react`.
- Kept `Page` as the scroll container (passing its DOM element via `virtualize.containerRef`) to avoid nested scrollbars above the settings panel.
- Left `Tip.tsx`'s small 3-row static legend table unchanged.

## End phase

- Second pass (subagent): fixed `virtualize.containerRef` initial-mount bug by switching from `useRef` to a callback ref state (`[pageEl, setPageEl]`); replaced `getValue` with `getSortableValue` on `density`/`target`/`status` columns so `DefaultDataTableRow` avoids redundant MobX reads/computations when unsorted; separated bitrate vs quality rows in `Target` sorting; omitted the empty trailing Exclude column on single-file views; disabled `highlightChildrenOfSelectedParents` in `TreeList` so child groups don't wash out hover styles when `All files` is selected; made clicking directory rows toggle expansion; fixed POSIX `/` root path slicing and root/subdir key separation in `buildDirTree`; cleaned up test helpers and added mixed-target sorting, directory toggle, and single-file column tests.
- Tradeoffs left as-is: `src/tableConfig.ts` keeps a commented `as unknown as ReactivityAdapter['observer']` cast because `mobx-react-lite` excludes class components; `ListVirtualizer.markVisibleRange()` assumes row 0 starts near `scrollTop = 0`, while `IntersectionObserver` (`margin: 400`) handles scrolling past the settings panel.
- Verification: `npm run typecheck` passes; `npm test` passes (12/12 files, 108/108 tests); `npm run build` succeeds.
- Polluted working tree: uncommitted changes in `scripts/repro-edge-compositor-stall.md` (not made by us) are left unstaged and excluded from the commit.
