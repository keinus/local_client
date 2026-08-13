# Knowledge Source CSS Consistency Design

## Goal

Fix the Knowledge screen without a repository-wide CSS rewrite. The Source editor must keep readable foreground/background contrast, and the Knowledge command bar must remain ordered and non-overlapping at desktop, intermediate, and narrow widths.

## Scope

- Make `renderer/styles-v3/60-knowledge.css` the final owner of Source editor surfaces that still inherit light legacy backgrounds.
- Replace the command bar's offset-based positioning with intrinsic grid/flex placement.
- Make the `<= 760px` rules at least as specific as the intermediate Knowledge overrides so the narrow layout can take effect.
- Verify final computed styles and element rectangles in the real Electron renderer.
- Preserve renderer markup, application state, IPC, and generated build artifacts.

## Design

The desktop command bar keeps three semantic regions: tab switch, centered search, and actions. Search participates in the grid instead of using absolute positioning. Actions use the shared spacing scale and no translation. At narrow widths, the three regions become rows; search and actions take the available width and buttons remain usable without horizontal overflow.

Source-specific legacy light backgrounds are overridden in the V3 Knowledge stylesheet with slate theme tokens. This includes the source tree surface, body textarea, and body-size meter states. Text, border, success, and danger colors continue to come from the existing V3 token bridge.

## Verification

The Knowledge fidelity smoke will exercise real DOM and computed CSS. It will fail if Source foreground/background contrast drops below 4.5:1, a Source surface resolves to a near-white background, command-bar controls overlap, or the page horizontally overflows at the tested widths. Captures at `1586x992`, `1024x800`, and `760x900` will be inspected after each CSS stage.

## Non-goals

- Removing `renderer/styles.css` globally.
- Introducing cascade layers across the application.
- Redesigning Knowledge markup or behavior.
- Editing generated `build/` or `dist/` files directly.
