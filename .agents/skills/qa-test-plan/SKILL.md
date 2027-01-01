---
name: qa-test-plan
description: Run a comprehensive live Obsidian UI QA test pass for Pure Tasks inside the Sandbox vault, verifying core views, layouts, sections, shopping, AI skills, dark/light contrast, and reload persistence.
---

# Pure Tasks — Live UI QA Test Plan

Use this skill whenever asked to QA, smoke-test, or verify **Pure Tasks** before a release or after significant UI/feature changes.

## Non-Negotiable Rules

1. **Test ONLY in `/Users/Steve/GitHub/Sandbox`** — never run automated QA mutations against `/Users/Steve/GitHub/Phoenix`.
2. **Build & deploy fresh first:**
   ```bash
   cd /Users/Steve/GitHub/PureTasks && npx tsc --noEmit --skipLibCheck --noUnusedLocals && npm run build && cp main.js manifest.json styles.css /Users/Steve/GitHub/Sandbox/.obsidian/plugins/pure-tasks/
   ```
   Then reload Obsidian (or disable/re-enable `pure-tasks`) so the live test runs the exact built bundle.
3. **Zero Console Errors:** Monitor Obsidian's DevTools console throughout the run; any uncaught exception or rejected promise is a failure.
4. **Always Clean Up:** Delete every temporary QA task, section, project, or shopping item created during testing, and restore any modified view/theme settings before finishing.

## Automated Static & Obsidian Scanner Checks (Run First)

```bash
cd /Users/Steve/GitHub/PureTasks \
  && npx tsc --noEmit --skipLibCheck --noUnusedLocals \
  && npm run build \
  && ./node_modules/.bin/esbuild styles.css --log-level=warning >/dev/null \
  && ! rg -n "!important|transition: all|:has\(|text-decoration-(color|thickness|style)" styles.css \
  && node -e 'const fs=require("fs");const lines=fs.readFileSync("styles.css","utf8").split("\n");const stack=[];let c=false;for(let i=0;i<lines.length;i++){let l=lines[i];if(c){const e=l.indexOf("*/");if(e!==-1){l=l.slice(e+2);c=false;}else continue;}l=l.replace(/\/\*[\s\S]*?\*\//g,"");const s=l.indexOf("/*");if(s!==-1){l=l.slice(0,s);c=true;}for(const ch of l){if(ch==="{")stack.push(new Set());else if(ch==="}")stack.pop();}const cur=stack[stack.length-1];if(cur&&!l.includes("{")&&!l.includes("}")){const m=l.match(/^\s*([a-zA-Z-]+)\s*:/);if(m){const p=m[1].toLowerCase();if(cur.has(p)){console.error(`styles.css:${i+1} duplicate ${p}`);process.exit(1);}cur.add(p);}}}' \
  && ! rg -n "innerHTML|outerHTML|document\.createElement\(|document\.createDocumentFragment\(|activeLeaf" src/ \
  && ! rg -n 'createEl\(["'\''](div|span)["'\'']' src/ \
  && ! rg -n "instanceof HTML(Input|TextArea|Select)Element" src/ \
  && ! rg -P -n "(?<!\.)\brequestAnimationFrame\(" src/ \
  && ! rg -n "\.style\.[a-zA-Z]+\s*=\s*(\"|'|true|false)" src/ \
  && ! rg -n '(\\x[01][0-9a-fA-F]|\\u00[01][0-9a-fA-F]|\\u\{0?[01][0-9a-fA-F]\})' src/ \
  && ! rg -n '^\s*display\(\)\s*:\s*void|\bthis\.display\(\)' src/ \
  && ! rg -P -n '^\s*(?!await\s+|void\s+|return\s+)[a-zA-Z0-9_.]*workspace\.revealLeaf\(' src/ \
  && ! rg -n "\.\./" package-lock.json \
  && node -e 'const m=require("./manifest.json"); const [maj,min]=m.minAppVersion.split(".").map(Number); if(m.description.length>250 || /obsidian/i.test(m.description) || maj<1 || (maj===1 && min<13)) process.exit(1);'
```

*(Whenever Obsidian's community scanner or review bot flags a new warning/error, add a matching automated check here and in `AGENTS.md` across `PureTasks`, `PureNode`, and `PureEPUB`. For shared design tokens/components or `src/aiKit/` fixes, edit in `/Users/Steve/GitHub/StyleGuide` — including `StyleGuide/kits/ai/` — and sync via `scripts/sync.mjs` or `scripts/sync-ai-kit.mjs`.)*

---

## Test Matrix

### 1. Navigation & Core Views
- Open **Today**, **Upcoming**, **Inbox**, **All Tasks**, **Templates**, **Dashboard**, and at least one **Project** view.
- Verify the **Navigation Sidebar** collapses/expands via `<` / `>` and resizes smoothly by dragging its right seam (double-click resets).
- Verify **Projects** and **Checklists** sidebar headings collapse and expand cleanly.

### 2. Task Creation, Immediate Visibility, Recurring Tasks & Editing
- From **Today**, click `+` (Add Drawer), enter a task with a title (e.g. `QA Smoke Task today`), press **Enter**:
  - Verify focus stays in the Add input for rapid-fire entry.
  - Verify **Today** immediately increments and displays the new task without needing a tab switch (tests `metadataCache` fallback).
- Click the task to open **Task Detail**:
  - Verify **Project** and **Section** pickers open the shared `openProjectTypePopover` with search, inline `+` Section creation, and `+ New Project` footer.
  - Verify **Tags** picker filters as you type, hides `#`, and toggles cleanly.
  - Verify **Subtasks** under `##` headers render grouped by heading and **Notes** preserves the full Markdown body.
  - Complete a parent task with open subtasks → verify the **Subtask Completion** guard (`Cancel / Parent Only / Complete All`) appears.
- **Recurring Tasks:**
  - Create or edit a task with a recurrence rule (e.g., `every week` or `every month`) due today, and add at least one checked subtask.
  - Complete the recurring task → verify it **does not** mark `status: Done`, instead advances `due:` to the next occurrence, resets its subtasks back to unchecked `- [ ]`, logs the completion to `.puretasks-history.json`, and updates the **Today** / **Upcoming** counts immediately.

### 3. Layouts, Sections, Templates & Drag-and-Drop
- Inside a Project, switch across **List**, **Board**, **Swimlanes**, **Calendar**, and **Table**:
  - **Board:** Verify `+ Add Section` column at far right creates an empty column immediately, accepts a dragged card (and updates `section:` in YAML), supports **Rename Section**, **Move Left / Right** (and drag-header reorder), and **Delete Section**.
  - **List:** Verify `+ Add Section` at bottom works and empty sections accept dropped tasks.
  - **Calendar:** Drag a task onto a different date cell → verify `due:` updates cleanly in YAML and the task moves to the target day.
  - **Swimlanes:** Verify every swimlane row aligns pixel-for-pixel with the sticky column headers (using `boardColWidth`), and respects both **Framed** and **Frameless Tasks** modes.
  - **Hold-Shift Multi-Select (Mac):** Hold `Shift`, click 2+ tasks (or Shift+Drag marquee), verify selection highlights without jumping layout, release `Shift`, and verify the Bulk Action bar pops up immediately with **Move** (using `openProjectTypePopover`), **Date**, **Tags**, **Priority**, **Status**, and **Delete**.
- **Templates & Active Checklists:** Run a template from **Templates**, verify it creates an active checklist in `Pure Tasks/Active/`, toggle a checklist item, and discard the active checklist cleanly.

### 4. Shopping Module
- Open **Shopping** → test **Active List** (rounded store tabs, List/Board/Card layouts, column resize) and **Plan Trip** (filter staples, multi-select **Aisles** dropdown, `+` add tile contrast, **Edit Item & Aisle**, **Edit File**).
- Verify checking off a shopping item does **not** increment **Dashboard** completed task stats.

### 5. Unified AI Kit & Editable Skills
- Open **Ask AI** inside Task Detail and **Shopping AI** inside Shopping:
  - Verify both share the `PureAiModal` layout, live **Model** dropdown, and **Edit Skills** panel.
  - Verify `[[wikilinks]]` in the context header render cleanly without raw brackets.
  - Rename or add a test skill, save, reload Obsidian, verify persistence, then restore defaults / remove test skill.

### 6. Pomodoro Timer, Embedded Random Picker & Focus Analytics
- Open **Pomodoro** from both the header timer icon and the bottom-right status bar (`⏱ 25:00`), and verify the popover opens cleanly without clipping.
- **Countdown, Controls & Sync:** Start `Focus`, confirm live countdown (`25:00` → ticking), `Pause`, and `Skip`, and verify the header timer icon and status bar stay live-synced.
- **Cycle Labels & Phases:** Switch across `Focus`, `Short Break`, and `Long Break`; verify `Short Break` displays `1 of 4` at 0 completed intervals (not `4 of 4`) and `Long Break` displays `4 of 4`.
- **Task Picker & Embedded Random Wheel:** Open the Task Picker (`Today | All Open | Random`), test the embedded `Random` wheel spin → `Focus` linking → reset back to `General Focus Session`.
- **Settings Drawer & Timer Faces:** Cycle all 5 Timer Faces (`Concentric Rings`, `Radial Chronograph`, `Dual-Arc Compass`, `Minimal Orbital`, `Halo Ring`), adjust `Timers` steppers and verify live dial + status bar sync, test `Theme` color swatches, then restore defaults (`25/5/15`, `Concentric Rings`).
- **Dashboard Analytics:** Open **Dashboard** and verify the **Focus & Pomodoro** analytics section renders cleanly in both Light and Dark Mode.

### 7. Dark Mode, Light Mode & Custom Surfaces
- Toggle macOS/Obsidian **Dark Mode ↔ Light Mode**:
  - Verify **View Options** checkboxes, active **Properties** pills, open sliders icon, **Templates** nav item & `Run` buttons, **Pomodoro** popover, and **Shopping** `+` buttons all maintain crisp contrast (even with a dark/black Obsidian accent color).
- Pick a custom dark **Navigation Bar** color in Light Mode (and light in Dark Mode) → verify sidebar text/icons auto-contrast cleanly, then click **Reset**.

### 8. Reload Persistence & Cleanup
- Reload Obsidian and confirm persisted preferences (sidebar width, custom section order, AI skills) survive restart.
- Remove all temporary QA tasks/projects/sections created in `Sandbox`, restore default view settings (Light Mode, `Today` view, Pomodoro reset to `Focus` `25:00`), and report a concise **Pass / Fail / Fixed** summary.
