# Persistent Global Navigation Design

## Status

Approved through the 2026-08-10 navigation review and the user's follow-up request to implement the recommended fix.

## Problem

The primary navigation is owned by the Shell, but Chat applies active-view CSS that changes the global rail from the normal 246px layout to a 92px compact layout. The same view switch also rebuilds the menu DOM and renders every feature, including hidden features. The result feels like an application-level layout replacement instead of a module switch.

## Goals

- Keep the desktop primary navigation at the same 246px width in Chat, Agentic, Knowledge, and Admin.
- Keep brand copy, menu descriptions, and the Shell status overview visible in every desktop view.
- Mount the menu DOM once and update only active-state attributes during navigation.
- Render only the newly active feature when the selected top-level view changes.
- Preserve each feature's internal layout, state model, preload/IPC contracts, and responsive drawer behavior.

## Design

### Shell navigation

`renderMenu()` creates menu buttons only when the menu host is empty. Every call then synchronizes `active` and `aria-current` on the existing buttons. Event listeners therefore remain attached to stable button nodes.

`render()` continues to publish `body.dataset.activeView` and toggle the four view hosts. It then synchronizes the menu and dispatches rendering only to the active feature:

- `workspace`: Chat sidebar, workspace chrome, conversation, and conversation-find highlights;
- `agentic`: Agentic view and conversation-find highlights;
- `knowledge`: Knowledge view;
- `admin`: Admin view.

All feature hosts are still mounted during bootstrap, so switching visibility never depends on creating a missing host.

### Styling

Remove the Chat-only global-rail rules from `styles-v3/30-shell.css` and the Chat-only 84px intermediate breakpoint override from `styles-v3/90-responsive.css`. The existing Shell token remains the single desktop navigation width. At 1080px and below, the existing overlay drawer behavior remains unchanged.

## Error and state behavior

- Knowledge dirty-navigation confirmation remains before any view state change.
- Selecting an unknown view still falls back to Chat.
- Selecting the current view may refresh that active feature but must not rebuild the menu or render hidden features.
- Background services continue updating shared state; entering a feature renders that feature from current state.

## Verification

- A Shell smoke test must prove menu button identity survives view changes.
- A Shell smoke test must prove only the active feature renderer is called.
- A rendered Electron check at 1440x900 must show the same 246px primary navigation and visible brand/menu details/overview in all four views.
- Existing renderer Shell, Chat, Agentic, Knowledge, Admin, architecture, and workspace UI smoke tests must pass after their obsolete compact-rail assertions are updated.

## Out of scope

- Redesigning feature-local rails, headers, or tabs.
- Changing mobile drawer dimensions.
- Adding a user-selectable collapsed-navigation preference.
- Changing application routes, persisted data, preload APIs, or IPC.
