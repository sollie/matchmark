# Design guidelines

See ADR 0028 (which supersedes 0027) for the reasoning.

## Stack

Tailwind v4, Bits UI primitives, svelte-sonner, NumberFlow, `@lucide/svelte` icons. Shared components are owned in `source/web/src/lib/ui/`; compose them rather than hand-building dialogs, popovers, menus, selects, tooltips, toasts or drawers. Style with Tailwind utilities only; `src/app.css` keeps a minimal base layer and no component CSS.

| Task | Use |
| --- | --- |
| Button | `ui/Button.svelte` (`variant`: primary, secondary, danger, ghost; `size`: sm, md, lg, icon) |
| Text input, labelled field | `ui/Input.svelte`, `ui/Field.svelte` |
| Date picker | `ui/DatePicker.svelte` (Bits UI DatePicker; ISO `YYYY-MM-DD` via `locale="en-SE"`, Monday-first English calendar; wrap in `<Field ... group>` so `<label>` does not hijack segment clicks) |
| Select | `ui/Select.svelte` (Bits UI Select; `label` is the accessible name; use for short, fixed option lists that benefit from a styled popup) |
| Native select | `ui/NativeSelect.svelte` (wraps `<select>`; prefer it over `Select` for long or dynamic lists, numeric `bind:value`, and where the platform picker is better, e.g. the Spectator match picker) |
| Modal dialog | `ui/Dialog.svelte` |
| Confirm a destructive or irreversible action (replaces `window.confirm`) | `ui/ConfirmDialog.svelte` |
| Bottom or side sheet | `ui/Drawer.svelte` (Bits UI Dialog; `vaul-svelte` is unmaintained) |
| Table | `ui/Table.svelte` (scrolling region with a required `label`) |
| Status badge | `ui/Badge.svelte` (`tone`: success, warning, danger, info, neutral) |
| Toasts | `ui/toast.ts` (`toast.success()`, `toast.error()`); one `ui/Toaster.svelte` in `App.svelte` |
| Empty, loading, error | `ui/EmptyState.svelte`, `ui/LoadingState.svelte` (`role="status"`), `ui/ErrorState.svelte` (`role="alert"`) |
| Menu or popover | Bits UI `Popover`, see `lib/MenuShell.svelte` |
| Public top bar | `lib/SiteHeader.svelte` |
| Animated numbers | `@number-flow/svelte` |
| Class merging | `cn()` from `ui/utils.ts` |

Locate controls in e2e tests by accessible name; Bits UI parts keep correct roles. Bits UI portals content to `<body>`.

## Tokens

All colours, radii, type sizes and shadows are defined once in `src/tokens.css`. The palette uses `light-dark()` (supported by the Baseline 2024 / Safari 17.5+ browser support policy), so no `dark:` variants or `@media (prefers-color-scheme: dark)` token fallbacks are needed; Mode (`data-theme` on `<html>` and `<meta name="color-scheme">`, set from `matchmark-theme`) only switches `color-scheme`.

- Colour utilities: `bg-bg`, `bg-surface`, `bg-surface-alt`, `border-border`, `text-fg`, `text-muted`, `text-link`, `bg-brand`, `text-on-brand`, `bg-brand-tint`, `bg-danger`, `text-on-danger`, `bg-header` with `text-header-fg` (also `outline-header-fg`, `bg-header-fg/10`) on the dark header, `bg-overlay` for modal backdrops, status pairs `bg-success-bg text-success-fg` (also `warning`, `danger`, `neutral`), and `outline-focus`. The default Tailwind palette is removed; use only these.
- Literal `bg-white` is allowed only where a white surface is functional in both modes: the pairing QR code card (scanners need dark modules on white) and the Scorecard image and print view (the image is rendered on white). Everything else uses tokens.
- Radius: `rounded-sm` 4px, `rounded-md` 8px, `rounded-lg` 12px, `rounded-xl` 16px.
- Type: `text-sm` 0.85rem, `text-base` 1rem, `text-lg` 1.25rem, `text-xl` 1.6rem; headings use a tighter weight and tracking from the base layer. Numbers are tabular.
- Shadows: `shadow-card`, `shadow-overlay`.
- Touch targets are at least 44px (`min-h-11`) for primary controls.
- `src/lib/tokens.test.ts` enforces WCAG contrast for the foreground and background pairs in both modes; add a pair when adding a token pair.

## Visual direction

- One standout moment per page; keep the rest restrained. No gradients, glows or constant motion everywhere.
- Customize through tokens rather than per-component colour overrides.
- Motion is CSS only, gated per component with `motion-safe:` (`prefers-reduced-motion: no-preference`); non-motion color transitions remain enabled without a global `0.01ms` reduced-motion override.
- The Scorer has no theme switch (it has no chrome by design); it follows the system theme, or the Mode already stored in the browser. Do not add chrome to it for this.
- Status is never colour only: pair a badge or state with text.

## Overlays, touch and scroll

- Scrollable overlays (`ui/Dialog.svelte`, `ui/Drawer.svelte`, `ui/Select.svelte`, `admin/ShooterPicker.svelte`) set `overscroll-behavior: contain` (`overscroll-contain`) so reaching the end of an overlay list does not scroll the page behind it.
- The root `html` element disables rubber-band overscroll (`overscroll-behavior: none`) only inside `@media (pointer: fine)` so native touch pull-to-refresh keeps working on phones and tablets.
- Fixed edge surfaces (navigation drawer, Scorer review footer) pad for `env(safe-area-inset-*)`, and the Scorer scroll area reserves matching bottom scroll padding so the sticky bar never obscures the last target row.
- Interactive controls use `touch-action: manipulation` and clear tap-highlight flashes; headings set `scroll-margin-top` to clear sticky headers.
- Modal autofocus is gated behind `isFinePointer()` (`matchMedia('(pointer: fine)')`) so opening a dialog on a touch device does not pop up the virtual keyboard unexpectedly.

## Destructive confirmations

- Gate destructive or high-impact actions without an immediate undo behind `ui/ConfirmDialog.svelte`: deleting a match, competition, range or shooter; finishing a match or returning it to draft; unpairing a scoring device (with an explicit warning when unsaved counts exist); revoking a pairing; removing a screen; and removing the club logo.
- Keep reversible actions with an immediate inline undo single-click (for example, deactivating a user account, where Reactivate immediately reverses it).
- Protect unsaved Scorer counts with a `beforeunload` handler that is attached only while counts are unsaved.

## URL state

- Synchronise bookmarkable view state through `lib/router.svelte.ts` (`router.search`, `queryParams()`, `updateQuery()`), which keeps `popstate` in sync for browser Back/Forward.
- `updateQuery()` defaults to `replaceState`; pass `{ push: true }` for user-initiated filter, pagination or match-selection commits so Back steps through prior views.
- Current query conventions:
  - Unmanaged Spectator screen: `?match=<id>` (managed screens obey their Control room assignment and ignore `?match=`).
  - Audit log: `page`, `user`, `action`, `from`, `to`.
  - Shooters directory: `q`.
  - Dispute history: `scorer`, `shooter`, `segment`.

## Image dimensions and priority

- Always set explicit `width` and `height` attributes on rendered images so layout space is reserved before the image loads (avoiding CLS).
- Club logo images read `logo_width` and `logo_height` from `/api/club` (stored on upload and lazily decoded for legacy rows); Scorecard copy images read `image_width` and `image_height` from the scorecard summary API.
- Mark the above-the-fold header club logo with `fetchpriority="high"`.

## Typography, i18n and list performance

- Format clock times with `Intl.DateTimeFormat` via `lib/datetime.ts` (`clockTime`) rather than hand-formatting `HH:MM:SS`; keep `localDate` for ISO `YYYY-MM-DD` date-input values.
- Mark the MatchMark brand name, remote-control pairing codes, pairing links and IP addresses with `translate="no"` so browser auto-translation does not corrupt identifiers or codes.
- Use Unicode ellipses (`…`) on loading states and placeholders, curly quotation marks (`“` `”`) for quoted labels in UI copy, and non-breaking spaces before file-size units (`512&nbsp;KB` / `512\u00a0KB`).
- Apply `content-visibility: auto` paired with `contain-intrinsic-size` (including the `auto` keyword so rendered height is remembered) to long list rows such as the Shooters table.

## Adding a dependency

Confirm recent releases, Svelte 5 support and licence before installing; reuse what the project already has.
