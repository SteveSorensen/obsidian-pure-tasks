# Changelog

All notable changes to **Pure Tasks** are documented here.

## Unreleased

### Breaking / Migration Notes
- **Renamed Task "Types" to "Sections":** Existing `type:` YAML frontmatter inside your Pure Tasks folder is automatically migrated to `section:` on first launch (external vault notes outside Pure Tasks are untouched, and legacy `type:` remains supported as a read fallback for multi-device sync and external scripts).

### Added
- **Kanban & List Section Management:** Add new empty sections directly from the far-right `+ Add Section` column in Board view or the `+ Add Section` button in List view, reorder sections by dragging column/section headers (or **Move Left / Right** and **Move Up / Down** in the `…` menu), and **Rename** or **Delete** sections.
- **Inline Project & Section Creation:** Create new projects and project sections directly inside the Project Picker popover (Add Drawer, Quick Add, Task Detail, Bulk Move, and inline column pickers).
- **Unified AI Modal & Editable Skills:** Upgraded Task Detail **Ask AI** and **Shopping AI** to the shared Pure AI modal with a live **Model** selector and an inline **Edit Skills** manager (rename, edit prompts, add custom skills, or reset defaults).
- **Subtask Completion Guard & Recurring Reset:** Completing a parent task with open subtasks now prompts to complete all subtasks, complete parent only, or cancel; recurring tasks automatically reset completed subtasks (`- [x]` → `- [ ]`) for the next occurrence.
- **Pure Node Integration & External Task Tracking:** Added an **Open in Pure Node** button in Task Detail when Pure Node is installed, and an **Open in Pure Tasks** header button on Markdown notes (Track in Place under `External` or Move to a project).
- **Sidebar & Picker Polish:** Collapsible **Projects** and unified **Checklists** sections, tighter iPad sidebar spacing, and persistent Pick a Task preferences.
