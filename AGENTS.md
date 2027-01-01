# Pure Tasks — Agent Guidelines

Obsidian community plugin (`pure-tasks`) built on plain-text Markdown notes with YAML frontmatter, optional desktop AI tools, and Shopping module (`isDesktopOnly: false`).

## Code & Obsidian Compliance
- **Build & Typing:** `npx tsc --noEmit --skipLibCheck --noUnusedLocals && npm run build` must pass with 0 errors. Avoid unsafe `any`, unnecessary `as` casts, control-char regexes (`\x00`–`\x1F`), and unused symbols.
- **CSS (`styles.css`):** Zero `!important`, `:has()`, `transition: all`, duplicate properties in a block, or `text-decoration-{color,thickness,style}`. Parse-check with `./node_modules/.bin/esbuild styles.css --log-level=warning >/dev/null`. Scope under `.pure-tasks-root` / `.brazzai-scope`; honor `prefers-reduced-motion` and `body.is-mobile` touch targets.
- **Obsidian API & DOM:** No direct `.style.*` (use CSS classes, `setCssProps`, `setCssStyles`); use `createEl`/`createDiv`/`createSpan`/`createFragment` (never `document.createElement` or `createEl("div"|"span")`); use `.instanceOf(HTML*Element)` and `window.requestAnimationFrame(...)`; wrap async DOM listeners in `() => { void (async () => { ... })(); }` and `await`/`void` Promise APIs (`revealLeaf`); mount modal popovers under `triggerEl.closest(".modal-container") ?? document.body` with `stopPropagation()`.
- **Settings, Commands & Manifest:** Use Obsidian 1.13+ `getSettingDefinitions()` + `setControlValue()` (no `display()`, no plugin name in headings/commands, no plugin ID in command IDs, no `workspace.activeLeaf`). `manifest.json`: `minAppVersion >= "1.13.0"`, description `<= 250` chars, no `"Obsidian"`.
- **UI Copy:** Title Case for custom menus, popovers, and context actions.
- **Shared StyleGuide & Pure AI Kit:** Edit shared tokens/components in `/Users/Steve/GitHub/StyleGuide` (`scripts/sync.mjs --apply --repo PureTasks`) and shared `src/aiKit/` in `/Users/Steve/GitHub/StyleGuide/kits/ai/` (`scripts/sync-ai-kit.mjs --apply --repo PureTasks`) — never hand-diverge synced blocks.

## Local Iteration, Mac/iPad Test Cycles & Bug Fixes
- **Verify & Deploy:**
  ```bash
  npm run build && ./node_modules/.bin/esbuild styles.css --log-level=warning >/dev/null
  npm run deploy /Users/Steve/GitHub/Sandbox && npm run deploy /Users/Steve/GitHub/Phoenix
  ```
- **Git (Non-Negotiable):** Never `git add`/`commit`/`push` in `PureTasks` or `Phoenix` unless explicitly asked or under iPad Test Cycle below.
- **Mac Test Cycle (Sticky):** Deploy locally to `Sandbox` + `Phoenix`; no git commit/push in either repo.
- **iPad Test Cycle (Sticky):** Deploy to `Sandbox` + `Phoenix`, then `git add`, `git commit`, and `git push` **only** `.obsidian/plugins/pure-tasks/{main.js,manifest.json,styles.css}` in **Phoenix** (leave `PureTasks` uncommitted).
- **Bug Fix Mode:** Fix in `/Users/Steve/GitHub/PureTasks` only (never edit vault copies), keep minimal/scoped, build + CSS check + deploy, report root cause / files / re-test steps, no version bump or tag.

## QA, Release & Scanner Fixes
- **Live QA & Static Checks:** Follow `.agents/skills/qa-test-plan/SKILL.md` (test only in `Sandbox`).
- **Publish / Release:** Follow `.agents/skills/release-plugin/SKILL.md` (and `Phoenix/Vault/Nexus/Skills/obsidian-plugin-dev/SKILL.md` for repo/README/assets standards).
- **Scanner Fixes:** Fix all warnings, codify new checks in `AGENTS.md` + `qa-test-plan/SKILL.md` across `PureTasks`, `PureNode`, and `PureEPUB`, then release next patch tag.
