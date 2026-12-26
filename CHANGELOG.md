# Changelog

All notable changes to **Pure Tasks** are documented here.

## 2.1.2 — 2026-12-25

### Improved
- **Task Completion Feedback & Misclick Guard:** Added a crisp ~0.7s completion grace period across List, Board, Table, and Calendar views—tasks show immediate green check + strikethrough feedback, stay in place while checking off multiple items in a row, allow clicking again to cancel before fading out, and flush cleanly on view switch or close.

## 2.1.0 — 2026-12-24

### Fixed
- **Scanner & TypeScript Cleanliness:** Removed unnecessary type assertions (`pomodoroView.ts`, `shoppingView.ts`) and unused local counters (`settings.ts`, `shoppingAiModal.ts`, `shoppingView.ts`) for zero Obsidian community scanner warnings and recommendations.

## 2.0.10 — 2026-12-24

### Added
- **Pomodoro Focus Timer & Embedded Task Picker:** Added the integrated Focus Session timer popover (accessible from the top-right toolbar and live bottom-right status bar) with 5 customizable timer faces, expandable Timers/Theme settings, Focus & Pomodoro Dashboard analytics, and an embedded Task Picker (`Today`, `All Open`, and `Random` 6-slice wheel with collapsible Filters and Wheel Themes).
- **QA & Documentation:** Updated README with Pomodoro screenshots and search keywords, removed standalone random wheel references, and expanded the live QA test plan.

### Fixed
- **Pomodoro Short Break Cycle Label:** Fixed `Short Break` displaying `4 of 4` instead of `1 of 4` when zero focus intervals have been completed in the current cycle.
- **Recurrence & Section Ordering:** Fixed `Quarterly`, `Biweekly`, and `Annually` recurrence advancement, `+ Add Section` ordering, and local-date handling when running checklist templates.

## 2.0.9 — 2026-12-23

### Fixed
- **Dashboard & Completed Today accuracy:** Removed the `file.stat.mtime` fallback when computing completion dates for `status: Done` tasks. Only tasks with an explicit `completed_date` (or recorded in `completionHistory`) count toward date-based Dashboard metrics, preventing bulk property edits, sync refreshes, or note edits on previously completed tasks from falsely appearing under **Completed Today**.

## 2.0.6 — 2026-12-23

### Breaking / Migration Notes
- **Renamed Task "Types" to "Sections":** Existing `type:` YAML frontmatter inside your Pure Tasks folder is automatically migrated to `section:` on first launch (external vault notes outside Pure Tasks are untouched, and legacy `type:` remains supported as a read fallback for multi-device sync and external scripts).

### Added
- **Kanban & List Section Management:** Add new empty sections directly from the far-right `+ Add Section` column in Board view or the `+ Add Section` button in List view, reorder sections by dragging column/section headers (or **Move Left / Right** and **Move Up / Down** in the `…` menu), and **Rename** or **Delete** sections.
- **Inline Project & Section Creation:** Create new projects and project sections directly inside the Project Picker popover (Add Drawer, Quick Add, Task Detail, Bulk Move, and inline column pickers).
- **Drag-to-Sidebar Scheduling & Hold-Shift Multi-Select:** Drag tasks from List or Board views onto **Today** (reschedules to today), **Upcoming** (opens quick Schedule modal), **Inbox**, or any **Project**. Hold **Shift** on desktop to multi-select tasks and pop the bulk action bar on release.
- **Unified AI Modal & Editable Skills:** Upgraded Task Detail **Ask AI** (now placed inline with the task title) and **Shopping AI** to the shared Pure AI modal with a live **Model** selector and an inline **Edit Skills** manager (rename, edit prompts, add custom skills, or reset defaults).
- **Subtask Completion Guard & Recurring Reset:** Completing a parent task with open subtasks now prompts to complete all subtasks, complete parent only, or cancel; recurring tasks automatically reset completed subtasks (`- [x]` → `- [ ]`) for the next occurrence.
- **Pure Node Integration & External Task Tracking:** Added an **Open in Pure Node** button in Task Detail when Pure Node is installed, and an **Open in Pure Tasks** header button on Markdown notes (Track in Place under `External` or Move to a project).
- **Layout, Dark Mode & iPad Polish:** Resizable navigation sidebar, custom navigation bar color with automatic contrast, Dark Mode auto-lifted accents and high-contrast popovers, independently scrollable Board columns with pinned headers, responsive full-height Calendar unscheduled tray, Swimlane alignment and Frameless task support, symmetrical full-height Task Detail Notes & Date Picker alignment, and immediate Today visibility for newly created tasks.
