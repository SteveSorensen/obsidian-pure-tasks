# Pure Tasks — Agent Guidelines

Obsidian community plugin (`pure-tasks`) built on clean, plain-text Markdown notes with YAML frontmatter. Supports Desktop, iPad, and Mobile (`isDesktopOnly: false`), with optional desktop-only AI tools and an optional Shopping module.

## Code & Obsidian Review Standards

- **Clean Build & Strict Typing Required**: `npm run build` (`tsc -noEmit -skipLibCheck && node esbuild.config.mjs production`) must pass with zero errors. Avoid unsafe `any` assignments (`@typescript-eslint/no-unsafe-assignment`), unnecessary `as` casts (`@typescript-eslint/no-unnecessary-type-assertion` — use type annotations like `const fm: Record<string, unknown> | undefined = cache.frontmatter;` instead of `as`), and remove any unused classes, helpers, or imports.
- **Zero `!important` or `:has()` in `styles.css`**: Never use `!important` or `:has()` (causes Obsidian CSS lint warnings for broad selector invalidation). Scope overrides cleanly under `.pure-tasks-root` (e.g., `.pure-tasks-root button.pt-my-btn`) and use explicit state classes instead of `:has()`.
- **Explicit CSS Transitions**: Never use `transition: all`. Always name explicit properties and respect `@media (prefers-reduced-motion: reduce)`.
- **Obsidian DOM Helpers**: Avoid direct `.style.*` assignments in new TypeScript code; prefer `setCssProps`, `setCssStyles`, and CSS classes.
- **Async Event Handlers**: Wrap async DOM event listeners in `() => { void (async () => { ... })(); }` to prevent unhandled promise lint warnings.
- **Modal Popover Focus Trap**: Any popover opened from inside an Obsidian `Modal` must mount inside `triggerEl.closest(".modal-container") ?? document.body` with `mousedown`/`click` `stopPropagation()` so inputs remain typeable.
- **UI Consistency & Copy**:
  - Use **Title Case** for custom menus, popovers, and context actions.
  - Keep controls consistent across views (unified top-right toolbar `+`, `View`, `Multi-Select`, `Sparkles`; sticky Add Drawer; Frameless & Surface CSS variables `--pt-surface-tray`, `--pt-surface-sidebar`).
  - Always verify desktop and iPad (`body.is-mobile`) alignment and touch targets.
- **Manifest Compliance**: Keep `manifest.json` `description` under 250 characters and never include the word `"Obsidian"`.

## README & Assets Standards

- Lead with a clear, concrete architectural intro paragraph (one note per task with YAML frontmatter, named views, and core workflow tools — no vague filler).
- Place the **Buy Me a Coffee** badge (`https://buymeacoffee.com/stevesorensen`) immediately below the opening intro paragraph.
- Keep screenshots in `assets/` cleanly cropped with no stray desktop window borders or OS chrome edges.
- Do not advertise external local automation scripts (such as `sync/sync_today_to_reminders.py` or `launchd` agents) as built-in community plugin features in `README.md`.

## Local Iteration & iPad Testing Flow

- After every change, build, verify CSS compliance, and deploy locally to both vaults:
  ```bash
  npm run build
  grep -c '!important' styles.css || true
  grep -c 'transition: all' styles.css || true
  grep -c ':has(' styles.css || true
  npm run deploy /Users/Steve/GitHub/Sandbox
  npm run deploy /Users/Steve/GitHub/Phoenix
  ```
- **Git Workflow (Non-Negotiable)**: Never run `git add`, `git commit`, or `git push` in `PureTasks` or `Phoenix` unless Steve explicitly asks.
- **iPad Test Cycle**: When Steve asks to test on iPad, deploy to `Phoenix`, then commit and push **Phoenix only** (leaving `PureTasks` uncommitted until testing finishes).

## Release Checklist (Only When Explicitly Approved)

1. Run `npm run build` and verify `0` `!important`, `0` `transition: all`, `0` `:has()`, no unused symbols or unsafe `any` assignments, and `manifest.json` description compliance.
2. Bump version `X.Y.Z` in `manifest.json`, `package.json`, `package-lock.json` (root and `packages[""]` if present), and `versions.json` (`"X.Y.Z": "<minAppVersion>"`).
3. Re-run `npm run build` and deploy to `Sandbox` and `Phoenix`.
4. Commit, tag `X.Y.Z` (exact SemVer, no `v` prefix), and push `origin main` and `origin X.Y.Z`.
