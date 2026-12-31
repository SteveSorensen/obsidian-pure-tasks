# Pure Tasks — Agent Guidelines

Obsidian community plugin (`pure-tasks`) built on clean, plain-text Markdown notes with YAML frontmatter. Supports Desktop, iPad, and Mobile (`isDesktopOnly: false`), with optional desktop-only AI tools and an optional Shopping module.

## Code & Obsidian Review Standards

- **Clean Build & Strict Typing Required**: `npm run build` (`tsc -noEmit -skipLibCheck && node esbuild.config.mjs production`) must pass with zero errors. Avoid unsafe `any` assignments (`@typescript-eslint/no-unsafe-assignment`), unnecessary `as` casts (`@typescript-eslint/no-unnecessary-type-assertion` — use type annotations like `const fm: Record<string, unknown> | undefined = cache.frontmatter;` instead of `as`), ASCII control characters (`\x00`–`\x1F`, `\u0000`–`\u001F`) in regular expressions (`no-control-regex` — use `codePointAt(0) > 0x7f` instead), and remove any unused classes, helpers, or imports.
- **Zero `!important`, `:has()`, Duplicate Properties, or Unsupported CSS & Valid Syntax in `styles.css`**: Never use `!important`, `:has()`, duplicate CSS properties within the same declaration block (CSS Lint `Unexpected duplicate "<prop>"`), or CSS Text Decoration Level 3 sub-properties (`text-decoration-color`, `text-decoration-thickness`, `text-decoration-style`), and always parse-check `styles.css` with `./node_modules/.bin/esbuild styles.css --log-level=warning >/dev/null` to catch stray braces (`Unexpected }`) or syntax errors before publishing. Scope overrides cleanly under `.pure-tasks-root` (e.g., `.pure-tasks-root button.pt-my-btn`) and use explicit state classes instead of `:has()`.
- **Explicit CSS Transitions**: Never use `transition: all`. Always name explicit properties and respect `@media (prefers-reduced-motion: reduce)`.
- **Obsidian DOM, Settings & Command Compliance**:
  - Never use direct `.style.*` assignments (`obsidianmd/no-static-styles-assignment` even flags literal assignments on data objects named `.style` or non-custom-property static assignments); use CSS classes or `setCssProps` with CSS custom properties (`--*`), `setCssStyles`, or alias non-DOM style objects.
  - Use Obsidian's `createEl(...)` / `createDiv(...)` / `createSpan(...)` / `createFragment()` instead of `document.createElement(...)`, `document.createDocumentFragment()`, or `createEl("div" | "span")` (`obsidianmd/prefer-create-el`).
  - For cross-window / popout compatibility, use `.instanceOf(HTMLInputElement)` / `.instanceOf(HTMLTextAreaElement)` / `.instanceOf(HTMLSelectElement)` instead of `instanceof HTML*Element` on `Node`/`Element` targets, and use `window.requestAnimationFrame(...)` instead of bare `requestAnimationFrame(...)`.
  - Inside `PluginSettingTab`, adopt Obsidian 1.13+'s declarative `getSettingDefinitions()` + `setControlValue()` API (never include the plugin name in settings headings, never use `createEl("h2" | "h3")` for settings headings, remove any deprecated `display()` method, and set `minAppVersion` to at least `"1.13.0"` in `manifest.json` so `obsidianmd/no-unsupported-api` passes for 1.7+/1.13+ APIs like `revealLeaf()` and `getSettingDefinitions()`).
  - Never include the plugin ID in command `id`s or the plugin name in command `name`s.
  - Never use deprecated `workspace.activeLeaf` — use `workspace.getActiveViewOfType(...)` or `workspace.getLeaf(...)`.
- **Async Event Handlers & Floating Promises**: Wrap async DOM event listeners in `() => { void (async () => { ... })(); }` and always `await` or explicitly `void` every Promise-returning Obsidian API call (e.g., `await this.app.workspace.revealLeaf(leaf)`) to prevent `@typescript-eslint/no-floating-promises` warnings.
- **Modal Popover Focus Trap**: Any popover opened from inside an Obsidian `Modal` must mount inside `triggerEl.closest(".modal-container") ?? document.body` with `mousedown`/`click` `stopPropagation()` so inputs remain typeable.
- **UI Consistency & Copy**:
  - Use **Title Case** for custom menus, popovers, and context actions.
  - Keep controls consistent across views (unified top-right toolbar `+`, `View`, `Multi-Select`, `Sparkles`; sticky Add Drawer; Frameless & Surface CSS variables `--pt-surface-tray`, `--pt-surface-sidebar`).
  - Always verify desktop and iPad (`body.is-mobile`) alignment and touch targets.
- **Shared Pure AI Kit (`src/aiKit/`)**: Canonical shared AI core, modal UI, editable Skills manager, and CSS live in `/Users/Steve/GitHub/StyleGuide/kits/ai/`. Edit there and run `node /Users/Steve/GitHub/StyleGuide/scripts/sync-ai-kit.mjs --apply --repo PureTasks` (or omit `--repo` to sync all plugins; never hand-diverge `src/aiKit/`).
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
- **Mac Test Cycle (Sticky Session Mode)**: Whenever Steve mentions testing on Mac (e.g., "testing on Mac", "I'm on Mac"), treat it as active for **all subsequent turns in that session**: after every build, deploy locally to **both** `Sandbox` and `Phoenix` (`npm run deploy /Users/Steve/GitHub/Sandbox` and `npm run deploy /Users/Steve/GitHub/Phoenix`), and do **not** `git add`, `git commit`, or `git push` in `Phoenix` or `PureTasks` (no pull needed on Mac).
- **iPad Test Cycle (Sticky Session Mode)**: Whenever Steve mentions testing on iPad (e.g., "testing on iPad", "I'm on iPad"), treat it as active for **all subsequent turns in that session**: after every build, deploy to **both** `Sandbox` and `Phoenix`, then `git add`, `git commit`, and `git push` **only** `.obsidian/plugins/pure-tasks/{main.js,manifest.json,styles.css}` in **Phoenix** (never unrelated vault changes, and leave `PureTasks` uncommitted until testing finishes).

## Bug Fix Mode (When Steve Reports a Bug)

When Steve describes a bug or issue in `PureTasks`:
1. **Fix in the plugin repo only** (`/Users/Steve/GitHub/PureTasks`), never by editing copies inside `Sandbox` or `Phoenix` `.obsidian/plugins/`. Find the root cause and keep the change minimal and scoped to the bug (no unrelated refactors).
2. Follow all **Code & Obsidian Review Standards** (and run `node /Users/Steve/GitHub/StyleGuide/scripts/sync-ai-kit.mjs --apply --repo PureTasks` if the fix is in the shared `src/aiKit/`).
3. Run `npm run build` and the CSS compliance greps from **Local Iteration**; both must be clean.
4. Deploy to both vaults: `npm run deploy /Users/Steve/GitHub/Sandbox` and `npm run deploy /Users/Steve/GitHub/Phoenix`.
5. Reply with a short summary: root cause, files changed, and what Steve should re-test (remind him to reload the plugin in Obsidian).
6. **No version bump, release, or tag**, and never run `git add`/`git commit`/`git push` unless Steve explicitly asks. Log meaningful fixes in `Progress Log.md` if the repo has one.

## Publish-Ready Repo Standard

Every `Pure*` plugin repo must include these required artifacts before its first public release:
- **`.github/workflows/release.yml`**: Triggered on SemVer tags (`[0-9]+.[0-9]+.[0-9]+`, no `v` prefix), Node 22, `npm ci`, `npm run build`, `actions/attest-build-provenance@v2` (`main.js`, `styles.css`), and `softprops/action-gh-release@v2` attaching `main.js`, `manifest.json`, and `styles.css` with `generate_release_notes: true`.
- **`package-lock.json`**: Committed with clean local `node_modules/` paths (zero `../` symlink paths) so GitHub Actions `npm ci` reproduces `main.js` byte-for-byte for Obsidian Build Verification.
- **`manifest.json`**: Includes `id`, `name`, `version`, `minAppVersion`, `description` (≤ 250 chars, never containing `"Obsidian"`), `author: "Steve Sorensen"`, `authorUrl: "https://github.com/SteveSorensen"`, `fundingUrl: "https://buymeacoffee.com/stevesorensen"`, and `isDesktopOnly: false`.
- **`versions.json` & `LICENSE`**: Every released `X.Y.Z` mapped to `minAppVersion` in `versions.json`, plus MIT `LICENSE`.
- **`README.md` & `assets/`**: Clear architectural intro paragraph, **Buy Me a Coffee** badge (`https://buymeacoffee.com/stevesorensen`) immediately below the intro, cleanly cropped screenshots in `assets/` (no OS/desktop edges), and concise feature + installation sections.
- **`scripts/deploy.mjs`**: Copies `main.js`, `manifest.json`, and `styles.css` into `<vault>/.obsidian/plugins/<id>/` (defaulting to `/Users/Steve/GitHub/Sandbox`).

## Publish / Release Workflow (When Steve Says "Publish" or "Release")

> **Pre-Publish Gate (Mandatory)**: Before tagging or pushing a release, verify every item in **Publish-Ready Repo Standard** and **Code & Obsidian Review Standards** (`0` `!important`, `0` `transition: all`, `0` `:has()`, `0` duplicate CSS properties in any rule block, `0` `innerHTML`/`outerHTML`, `0` `document.createElement`/`document.createDocumentFragment`/`createEl("div"|"span")`, `0` `instanceof HTML(Input|TextArea|Select)Element`, `0` bare `requestAnimationFrame(`, `0` control-character regexes (`no-control-regex`), `0` unnecessary `as` type assertions where the expression or receiver already has/accepts the type, `0` unused/unread local variables via `tsc --noUnusedLocals`, `.github/workflows/release.yml`, `package-lock.json`, complete `manifest.json`, `README.md` with Buy Me a Coffee, and cropped screenshots in `assets/`), and run the repo's live UI QA checklist (`.agents/skills/qa-test-plan/SKILL.md`) against `/Users/Steve/GitHub/Sandbox` when browser/UI verification is available. **If anything is missing or failing, stop and caution Steve with the exact gap list before publishing.**

1. Check the latest git tag (`git tag --sort=-v:refname | head -n 5`) and increment the version (`X.Y.Z`, patch increment by default unless Steve specifies minor/major).
2. Run pre-release compliance checks: `npm run build` (`tsc -noEmit` + `esbuild`), `0` `!important`, `0` `transition: all`, `0` `:has()`, no unused symbols, no unsafe `any` assignments or unnecessary `as` casts, and `manifest.json` description ≤ 250 chars without `"Obsidian"`.
3. Bump `X.Y.Z` across `manifest.json`, `package.json`, `package-lock.json` (root and `packages[""]` if present), and `versions.json` (`"X.Y.Z": "<minAppVersion>"`).
4. Re-run `npm run build` and deploy locally to `/Users/Steve/GitHub/Sandbox` and `/Users/Steve/GitHub/Phoenix`.
5. Commit, create an exact SemVer tag `X.Y.Z` (no `v` prefix), and push `origin main` and `origin X.Y.Z` to GitHub.
6. Commit and push the deployed plugin files (`.obsidian/plugins/pure-tasks/{main.js,manifest.json,styles.css}` only — never unrelated vault changes) in both `/Users/Steve/GitHub/Phoenix` and `/Users/Steve/GitHub/Sandbox`.
7. Finish with the standardized **Release Report** defined in `.agents/skills/release-plugin/SKILL.md` (version/commit/tag table with clickable `manifest.json` links, **Vaults Updated & Pushed** section with Phoenix & Sandbox commit hashes, and a concise static/scanner verification summary).

## Fix Scanner Issues & Re-Publish Workflow

When Steve shares Obsidian community scanner or reviewer warnings/errors and asks to fix and re-publish:
1. Fix every reported warning, error, and recommendation cleanly.
2. Codify every newly discovered rule, check, or pitfall across **all `Pure*` plugin repos** (`PureTasks`, `PureNode`, `PureEPUB`) in **three places**:
   - `AGENTS.md` (**Code & Obsidian Review Standards** + **Pre-Publish Gate**),
   - `.agents/skills/qa-test-plan/SKILL.md` (**Automated Static & Scanner Checks** + **Test Matrix**), and
   - any other relevant project skills so future releases and automated tests catch it automatically.
3. Increment to the next patch tag (`X.Y.(Z+1)`), run the full **Publish / Release Workflow** above, and push the updated `AGENTS.md` and skill files.
