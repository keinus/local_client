# Wiki Reader-First Explorer Design QA

## Evidence

- Source visual truth: `C:\Users\keinu\.codex\generated_images\019fe690-3ad5-7ad0-b002-ef1375bbd5e4\exec-dc9729b6-0aa2-43db-b4c8-e2d05222ea9a.png`
- Implementation: `D:\study\local_client\.worktrees\wiki-reader-first-explorer\output\wiki-reader-expanded.png`
- Full-view comparison: `D:\study\local_client\.worktrees\wiki-reader-first-explorer\output\design-qa-comparison.png`
- Focused interaction evidence:
  - collapsed reader: `D:\study\local_client\.worktrees\wiki-reader-first-explorer\output\wiki-reader-collapsed.png`
  - Source drawer: `D:\study\local_client\.worktrees\wiki-reader-first-explorer\output\wiki-reader-source-drawer.png`
  - portrait reader: `D:\study\local_client\.worktrees\wiki-reader-first-explorer\output\wiki-reader-portrait.png`
- Source pixels: 1487 × 1058.
- Implementation pixels and CSS viewport: 1440 × 1024 at deviceScaleFactor 1.
- Normalization: the source was downsampled to 1440 × 1024 before the side-by-side comparison. Both halves therefore use the same pixel dimensions and density.
- State: Knowledge → Wiki, one Wiki selected, linked Source changed after the Wiki was created, explorer expanded at 260px, stale banner visible.
- Primary interactions tested: single-click document open, Enter search, explorer collapse/restore, pointer-width state, 16px keyboard resize step, Source drawer open, Escape close, focus restoration, long-document scrolling, and portrait list/detail navigation.
- Runtime evidence: Electron Chromium rendered the implementation; the lifecycle smoke reported no renderer runtime errors and no horizontal overflow.

## Findings

No actionable P0, P1, or P2 differences remain.

- Fonts and typography: the implementation retains the product's existing Korean/Latin font stack and matches the source's strong document-title hierarchy, compact UI labels, and readable long-form body sizing. The test document is English, so line wrapping differs from the Korean mock content without changing the hierarchy.
- Spacing and layout rhythm: the 260px explorer closely matches the source rail, while the open reader owns 78.2% of the Knowledge stage and uses an 836px reading surface. Borders, radii, vertical section spacing, and the amber freshness banner follow the selected visual direction.
- Colors and visual tokens: the existing dark navigation, teal primary actions, pale teal selection, neutral surfaces, and amber stale state remain consistent with the source and the application's V3 tokens.
- Image and asset fidelity: the source contains no content imagery requiring new raster assets. Existing brand marks and product icons were retained; no placeholder illustration or custom replacement asset was introduced.
- Copy and content: Wiki/Source labels, `갱신 필요`, the manual-review explanation, linked Source count, `변경 검토`, and explicit `갱신안 만들기` action communicate the approved current-only Source/Wiki model. Test document content intentionally differs from the mock.

## Comparison History

1. Initial implementation — blocked.
   - P1: the active V3 rail rule ignored the layout preference, producing a 310px explorer and a 714px reader.
   - Fix: routed the active grid through `--wiki-explorer-width`, retained the 220–420px clamp, and reduced the reader's outer padding.
   - Post-fix evidence: lifecycle measurements report a 260px explorer, 836px reader, and 78.2% detail-width ratio.
2. First visual comparison — blocked.
   - P2: the primary search was constrained inside the explorer and the reader exposed too many peer-level management controls.
   - Fix: moved Wiki search to the wide top toolbar and grouped AI edit, new page, move, and delete under `관리` while retaining `Wiki 편집`, linked Sources, and outline as direct actions.
   - Post-fix evidence: `wiki-reader-expanded.png` and the normalized side-by-side comparison.
3. Second visual comparison — blocked.
   - P2: the refresh notice consumed a persistent row above the reader and shifted above-the-fold content.
   - Fix: changed the notice to a non-blocking overlay so it does not reduce reader height.
   - Post-fix evidence: the final expanded screenshot starts the document at the top of the detail surface while keeping the transient notice visible.

## Open Questions

- None blocking. The explorer keeps compact `유지보수` and KB portability utilities at the bottom to preserve existing functionality; this is an intentional product constraint not shown in the visual mock.

## Follow-up Polish

- P3: when there are many Wiki folders, validate the final density with production-sized Korean data; the current visual smoke intentionally uses one Source and one Wiki.

## Implementation Checklist

- [x] Folder/document explorer and single-click open
- [x] Wide, collapsible, keyboard-resizable reader layout
- [x] Top-level Wiki search
- [x] Stale Source banner without automatic Wiki overwrite
- [x] Source and outline overlay drawers
- [x] Drawer Escape close and focus restoration
- [x] Responsive long-document reader
- [x] Current-only persistence and removed revision restore UI

final result: passed
