---
name: release-plugin
description: >-
  Run the end-to-end production release workflow for Pure* Obsidian plugins
  (PureEPUB, PureNode, PureTasks) — Pre-Publish Gate checks, SemVer bump,
  build, deploy to Sandbox and Phoenix, git tag/push, and the standardized
  Release Report. Use whenever Steve says "publish", "release", or "push to
  production" for one or more Pure* plugins.
---

# Pure Plugin Release Workflow & Report

Use this skill whenever releasing one or more `Pure*` plugins (`PureEPUB`, `PureNode`, `PureTasks`) to production.

## Steps

1. **Pre-Publish Gate**: Run the automated static & Obsidian scanner checks from `.agents/skills/qa-test-plan/SKILL.md` (`tsc --noUnusedLocals`, `npm run build`, `esbuild` CSS syntax check, zero `!important`/`transition: all`/`:has()`/unsupported text-decoration/duplicate CSS properties, DOM/control-regex/`createFragment`/`createDiv`/`createSpan`/`.instanceOf(...)`/`window.requestAnimationFrame(...)` checks, zero deprecated `display()` methods, zero un-awaited/un-voided `revealLeaf()` calls, `minAppVersion >= 1.13.0`, clean `package-lock.json`, and valid `manifest.json`). If shared design tokens/components or `src/aiKit/` changed, ensure `/Users/Steve/GitHub/StyleGuide` (including `StyleGuide/kits/ai/`) is synced via `scripts/sync.mjs` / `scripts/sync-ai-kit.mjs`. Stop and report any gaps before bumping or tagging.
2. **Version Bump**: Check the latest git tag (`git tag --sort=-v:refname | head -n 5`) and increment `X.Y.Z` (patch by default unless Steve specifies minor/major) across `manifest.json`, `package.json`, `package-lock.json` (root and `packages[""]`), and `versions.json`.
3. **Build & Deploy**: Run `npm run build`, then `npm run deploy /Users/Steve/GitHub/Sandbox` and `npm run deploy /Users/Steve/GitHub/Phoenix`.
4. **Commit, Tag & Push Plugin Repo(s)**: Commit all release changes, create an exact SemVer tag `X.Y.Z` (no `v` prefix), and push `origin main` and `origin X.Y.Z` to GitHub.
5. **Commit & Push Vaults**: In both `/Users/Steve/GitHub/Phoenix` and `/Users/Steve/GitHub/Sandbox`, stage **only** `.obsidian/plugins/<plugin-id>/{main.js,manifest.json,styles.css}`, commit, and push `origin main`.
6. **Emit the Standardized Release Report** (required format below).

## Standardized Release Report Format

Always conclude a release with this exact structure (works for both single-plugin and multi-plugin releases):

```markdown
<1-sentence lead confirming Pre-Publish Gate passed, builds/tags pushed to GitHub, and deployed & pushed to Phoenix and Sandbox>:

| Plugin | Version | Commit | Tag Pushed |
| :--- | :--- | :--- | :--- |
| **<Plugin Name>** ([manifest.json](file:///Users/Steve/GitHub/<Repo>/manifest.json)) | `<old>` → `<new>` | `<short-sha>` | `<new>` |

### Vaults Updated & Pushed
- **Phoenix** (`<short-sha>`): Updated `.obsidian/plugins/<plugin-id>` and pushed `origin main`.
- **Sandbox** (`<short-sha>`): Updated `.obsidian/plugins/<plugin-id>` and pushed `origin main`.

*(Static & scanner checks passed: `tsc --noUnusedLocals`, `npm run build`, `esbuild` CSS syntax check, zero `!important`/`transition: all`/`:has()`/unsupported text-decoration/duplicate CSS properties, no control-character regexes, no `document.createDocumentFragment()`/`createEl("div"|"span")`/`instanceof HTML*Element`/bare `requestAnimationFrame()`, no deprecated `display()` or floating `revealLeaf()` calls, `minAppVersion >= 1.13.0`, clean `package-lock.json`, and valid `manifest.json` descriptions.)*
```
