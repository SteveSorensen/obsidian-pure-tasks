# Pure Tasks

Pure Tasks is a clean, plain-text task manager and daily planner for Obsidian—inspired by Todoist, TickTick, and Things 3—that stores each task as its own Markdown note with YAML frontmatter. Organize work by project, section, recurring schedule, and saved filters across **List**, **Kanban Board**, **Swimlanes**, **Calendar**, and **Table** views. Built-in workflow tools—including a **Pomodoro focus timer** (with an embedded task picker and random wheel), **Global Spotlight search**, **Smart Task Suggest** duplicate/past-task detection, bulk overdue rescheduling, a **Shopping & Grocery List** module with Pantry Catalog and restock intelligence, reusable checklist templates, **Immersive Focus Mode**, and optional desktop-only AI tools with editable skills—help you manage tasks and GTD backlogs without leaving your vault. Pure Tasks works completely standalone and integrates seamlessly with **Pure Node** and **Pure EPUB**.

[![Buy me a coffee](assets/buy-me-a-coffee.svg)](https://buymeacoffee.com/stevesorensen)

![Pure Tasks Projects List View with dark navigation sidebar, color-coded priority circles, and subtask progress](assets/projects-list-view.png)

## Quick Navigation

- [Installation](#installation)
- [Built on Plain-Text YAML Notes](#built-on-plain-text-yaml-notes)
- [Today View, Completion Artwork & Bulk Reschedule Overdue](#today-view-completion-artwork--bulk-reschedule-overdue)
- [Layouts, Grouping & Views](#layouts-grouping--views)
- [Rich Task Detail Modal](#rich-task-detail-modal)
- [Shopping & Grocery List Module](#shopping--grocery-list-module)
- [Pomodoro Focus Timer & Embedded Task Picker](#pomodoro-focus-timer--embedded-task-picker)
- [Global Spotlight Search](#global-spotlight-search)
- [Multi-Select & Bulk Edit](#multi-select--bulk-edit)
- [Filters, Tags, Templates & Productivity Dashboard](#filters-tags-templates--productivity-dashboard)
- [Themes, Dark Mode & Mobile](#themes-dark-mode--mobile)
- [Works Standalone or with the Pure Plugin Suite](#works-standalone-or-with-the-pure-plugin-suite)
- [Desktop-Only AI Tools (BYO API Key)](#desktop-only-ai-tools-byo-api-key)
- [Quick Add & Recurrence Syntax](#quick-add--recurrence-syntax)
- [Command Palette Reference](#command-palette-reference)
- [Settings Reference](#settings-reference)
- [Feedback & Issues](#feedback--issues)

## Installation

1. Open Obsidian and go to **Settings → Community plugins** (enable Community plugins if needed).
2. Click **Browse**, search for **Pure Tasks**, and click **Install**.
3. Click **Enable**, then click the checkmark icon in the left ribbon (or run **Pure Tasks: Open view** from the Command Palette).

> **Manual install:** Copy `main.js`, `manifest.json`, and `styles.css` into `<your-vault>/.obsidian/plugins/pure-tasks/`, then reload Obsidian and enable **Pure Tasks**.

## Built on Plain-Text YAML Notes

Every task is a standard Markdown note with clean YAML frontmatter inside your vault (`Pure Tasks/<Project>/<Task>.md`). There is no proprietary database and no lock-in—your tasks stay searchable, linkable, and compatible with Obsidian Properties, Bases, and Dataview.

- **Folders are Projects (plus optional Project `Todo` folders):** Create a folder under `Pure Tasks/` to add a project, create new projects and sections inline from any Project Picker popover, or enable **Include project Todo folders** in settings to pull in tasks from `Todo/` subfolders across your vault. Right-click (or use `···`) on any project in the sidebar to **Rename**, customize its icon and color from nearly 2,000 searchable Obsidian icons, pin favorites, or convert/move it into another project as a `section` group.
- **Sections organize every project:** Standardize task grouping with the `section` YAML property (existing `type:` frontmatter is automatically migrated and remains supported as a fallback). Add new sections directly from `+ Add Section` in List or Board view, reorder sections by dragging column/section headers (or via **Move** in the `···` menu), and **Rename** or **Delete** sections in place.
- **Inline task creation & Smart Task Suggest:** Add tasks directly inside any List group or Board column using `+ Add task` (or Quick Add), with quick-pick popovers for Date, Priority, Tags, and a searchable Project/Section picker, optional **Auto Title Case** for tasks, subtasks, and headings, and **Smart Task Suggest** that surfaces matching existing or completed tasks as you type so you can **Reopen**, **Clone**, or **Open Existing** instead of creating duplicates.
- **Interactive task cards & drag-to-sidebar:** Click Priority, Status, or the coupled Project/Section capsule directly on any task card or row to update it in place through a popover. Drag tasks from List or Board views directly onto **Today** (reschedules to today), **Upcoming** (opens a quick date picker), **Inbox**, or any **Project** in the sidebar.

## Today View, Completion Artwork & Bulk Reschedule Overdue

- **Overdue & Today at a glance:** See overdue items alongside tasks due today, with color-coded dates, recurrence indicators, and sub-task progress.
- **One-click Bulk Reschedule:** Whenever open overdue tasks are present in **Today**, a **Reschedule (N)** button appears in the top-right toolbar. Click it to move all overdue tasks at once to **Today**, **Tomorrow**, **Next week**, **Next weekend**, any **custom date**, or **Clear due dates**.
- **Today Completion Artwork:** Clear your Today list to reveal optional celebratory empty-state artwork (toggleable in settings).

![Pure Tasks Upcoming List View](assets/upcoming-list-view.png)

## Layouts, Grouping & Views

Open the **View / Theme** menu (`☰`) in the top-right toolbar to switch between **List**, **Board**, **Calendar**, and **Table** layouts, configure grouping and sorting, or launch quick actions (Pomodoro, Select Mode, Sidebar toggle, **Immersive Focus Mode**, and AI).

- **Unified List & Board design:** Both layouts share borderless tonal group trays (or optional frameless mode), floating task cards, color-coded circular priority checkboxes, independently scrollable Board columns with pinned headers, and a `···` group action menu (**Rename**, **Move**, **Convert to Project**, **Convert to Template**, or **Delete**). On wide screens, List rows align metadata cleanly on a single line.
- **Flexible grouping & Board swimlanes:** Group by **Section**, **Status** (`Todo`, `In Progress`, `Done`, `Canceled`), **Project**, **Priority**, **Due Date**, or **Tag** with drag-and-drop updates. In **Board** layout, add horizontal swimlanes across columns, drag any column's right edge to resize all columns in sync, or double-click an edge to reset.
- **Calendar sub-views:** Switch between **Month**, **Week**, **Agenda**, and **Year** views with drag-and-drop rescheduling and a responsive full-height **Unscheduled** tray.
- **Compact Visible Properties:** Toggle **Priority**, **Status**, **Section**, **Project**, or **Tags** on cards and rows. Priority (`Critical`, `High`, `Medium`, `Low`, `Someday` in the UI; `4 - Critical` through `0 - Someday` in YAML for sorting) and Status render as clean color-coded text, with Project and Section paired in a soft capsule.
- **Multi-level sorting:** Pair primary **Sorting** with a **Then by** tie-breaker (`Priority`, `Due Date`, `Name A-Z`, or `Default`).

![Pure Tasks View and Layout Options Menu](assets/today-view-options.png)

![Pure Tasks Section-Based Kanban Board View](assets/board-view.png)

![Pure Tasks Calendar View](assets/calendar-view.png)

## Rich Task Detail Modal

Click any task to open the two-column **Task Detail Modal**:

- Edit the task title, invoke **Ask AI** directly from the title row, check off or add Markdown sub-tasks, and read or edit **rendered Markdown notes** with one-click edit mode.
- **Smart subtask completion:** Completing a parent task with open sub-tasks prompts to complete all sub-tasks, complete the parent only, or cancel; recurring tasks automatically reset completed sub-tasks (`- [x]` → `- [ ]`) for the next occurrence.
- Update **Project**, **Section**, **Date & Recurrence** (natural-language repeat rules plus a full Custom Repeat builder), **Status**, **Priority**, and **Tags**, or jump straight to the underlying Markdown file or open the task directly in **Pure Node** from the modal header.

![Pure Tasks Two-Column Task Detail Modal with Ask AI, Sub-tasks, Rendered Markdown Notes, Recurrence, and Pure Node Integration](assets/task-detail-modal.png)

## Shopping & Grocery List Module

Enable **Shopping** in **Settings → Pure Tasks** to manage groceries and errands right inside Pure Tasks using plain Markdown files in your configured **Shopping folder**:

- **Active List by Store:** Maintain per-store lists (e.g., grocery, hardware, warehouse club), check off items while shopping, move items between stores, and clear completed items per store.
- **Plan Trip & Pantry Catalog:** Switch to **Plan Trip** to browse and filter your reusable **Pantry Catalog** of staples with default store assignments, adding items to your active trip in one click.
- **Purchase History & Auto-Restock Suggestions:** Pure Tasks tracks purchase cadence in plain text and surfaces smart restock suggestions when staples are likely running low.
- **Shopping AI (Desktop-Only):** Generate a shopping list from presets like **Usual Weekly Restock**, **Costco Bulk Run**, **Healthy Weeknight Dinners**, **Weekend Hosting / BBQ**, or a custom prompt.

## Pomodoro Focus Timer & Embedded Task Picker

Stay in flow without leaving Obsidian. Open **Focus Session** from the timer icon in the View menu or the live countdown in the bottom-right status bar (`⏱ 25:00`).

- **Focus, Short Break & Long Break:** Track sessions against a customizable daily goal (`Today 0/10`) with live header and status-bar sync, one-click pause/reset/skip, and an expandable **Timers** drawer for interval lengths, long-break cadence, auto-start toggles, and completion chimes.
- **5 Timer Faces & Custom Themes:** Switch between **Concentric Rings**, **Radial Chronograph**, **Dual-Arc Compass**, **Minimal Orbital**, and **Halo Ring** dials with customizable accent themes.
- **Built-in Task Picker & Random Wheel:** Switch between **Today**, **All Open**, and **Random** right inside the popover—link any task to a focus session, or spin the embedded 6-slice **Random** wheel with collapsible **Filters** (`Priority`, `Schedule`, `Exclude Recurring`, `Projects`) and **Wheel Themes** (`Color Wheel`, `Monochrome`, `Pastel`, `Ocean`, `Sunset`).
- **Focus Analytics:** Completed Pomodoro intervals automatically roll into the **Focus & Pomodoro** section of the **Productivity Dashboard**.

<p>
  <img src="assets/pomodoro-timer.png" alt="Pomodoro Focus Session Timer" width="260" />
  <img src="assets/pomodoro-settings.png" alt="Pomodoro Timer Settings" width="260" />
  <img src="assets/pomodoro-task-picker.png" alt="Pomodoro Task Picker" width="260" />
</p>
<p>
  <img src="assets/pomodoro-random-wheel.png" alt="Pomodoro Embedded Random Wheel" width="260" />
  <img src="assets/pomodoro-random-filters.png" alt="Random Wheel Filters" width="260" />
  <img src="assets/pomodoro-random-theme.png" alt="Random Wheel Themes" width="260" />
</p>

## Global Spotlight Search

Open **Search** from the left sidebar, press `/` anywhere inside Pure Tasks, or bind a custom hotkey to **Pure Tasks: Search & jump**.

- **Zero-state navigation:** Jump straight to **Recently viewed** projects and views, core **Navigation** (`Inbox`, `Today`, `Upcoming`, `All Tasks`, `Shopping`, `Filters & Tags`, `Dashboard`, `Templates`), or **Quick actions** (`Add new task`, switch layouts).
- **Full-vault matching:** Search across task titles, sections, projects, tags, sub-tasks, note bodies, saved filters, and templates with matched-term highlights and inline snippets.
- **Smart query tokens:** Combine multi-word search with `p0` through `p4`, `today`, `overdue`, `nodate`, `is:done`, `#Project`, `/Section`, and `@tag`, plus a one-click **Done** toggle in the search bar.
- **Act without leaving search:** Check off a task directly from its search result row, or press `Enter` to open the **Task Detail Modal**.

<img src="assets/spotlight-search.png" alt="Global Spotlight Search" width="540" />

## Multi-Select & Bulk Edit

Toggle **Select Mode** from the View menu, use `Cmd/Ctrl+Click` and `Shift+Click` range selection, or **hold `Shift`** while clicking/dragging on desktop (the bulk action bar pops automatically when you release `Shift`) to batch-edit **Due Date**, **Priority**, **Project / Section**, **Status**, **Complete**, or **Delete**.

## Filters, Tags, Templates & Productivity Dashboard

- **Saved YAML Filters & Tags:** Build reusable filters across `Title`, `Status`, `Due Date`, `Priority`, `Project`, `Section`, `Recurrence`, `Tags`, `Sub-tasks`, and any custom YAML frontmatter key, with optional saved layout, grouping, swimlane, and sort defaults.
- **Checklists & Templates:** Maintain reusable checklist templates (packing lists, trip prep, routines), spawn throwaway active checklists when needed, and convert any Project or Section group into a template in one click.
- **Productivity Dashboard:** Review daily, weekly, monthly, and yearly completions, active and best streaks, a 52-week activity heatmap, and project/priority breakdowns with drill-down views.

![Filters and Tags](assets/filters-and-tags.png)

![Productivity Dashboard](assets/dashboard.png)

![Checklist Templates](assets/templates.png)

## Themes, Dark Mode & Mobile

- **Obsidian-native light & dark themes:** Automatically follows your active Obsidian theme and accent color with calibrated light and dark surface depth (sidebar, group trays, and floating cards), auto-contrast dark mode accents, a **Monochrome sidebar** toggle, custom **Navigation Bar** color with automatic text contrast, and customizable **Priority** and **Date** colors.
- **Desktop, iPad & Mobile ready:** Resizable & collapsible sidebar (drag the edge or double-click to reset), responsive touch targets, iOS-style swipe-left quick actions (**Date**, **Priority**, **Delete**) on List rows, and `prefers-reduced-motion` support.

## Works Standalone or with the Pure Plugin Suite

All **Pure** plugins are built on plain Markdown and work completely standalone—or connect automatically when installed together in the same vault:

- **Pure Tasks + Pure Node:** When **Pure Node** is installed, a mind-map button appears in the Task Detail header to open any task note directly in Pure Node's visual map/outline view, and any Markdown note can be opened in Pure Tasks (**Track in Place** under `External` or move into a project).
- **Pure Tasks + Pure EPUB:** Track reading tasks or book notes alongside your **Pure EPUB** library while keeping every note in standard Markdown.

## Desktop-Only AI Tools (BYO API Key)

Configure your own API key in **Settings → Pure Tasks → AI Power Features** (**Google Gemini**, **OpenAI**, or **Anthropic**, with live model discovery and a **Test connection** button). AI settings and buttons stay hidden on mobile.

- **Unified Pure AI Modal & Editable Skills:** Switch models on the fly and customize built-in or custom **AI Skills** (rename, edit prompts, add new skills, or reset defaults) directly inside the modal.
- **AI Quick Tasks:** Paste unstructured notes and split them into YAML tasks mapped to your vault's real projects, sections, priorities, dates, and recurrences.
- **Ask AI (Task Detail Modal):** Context-aware assistant launched right from the task title row, with editable skills plus a free-text prompt box for descriptions, sub-tasks, and tags.
- **AI Tag Suggestions, AI Filter & Shopping AI:** Suggest relevant existing vault tags, generate a saved YAML filter from plain English, or draft a grocery list from your pantry and meal ideas.

## Quick Add & Recurrence Syntax

| Token | Example | Result |
| :--- | :--- | :--- |
| Project & Section | `#Home / Cleaning` | Files task under `Home` project, `Cleaning` section |
| Priority | `p4`, `p3`, `p2`, `p1`, `p0` | Sets `4 - Critical` down to `0 - Someday` in YAML |
| Date & Time | `today`, `tomorrow`, `next fri`, `8:30am`, `at 2pm` | Sets `due` and `due_time` YAML fields |
| Recurrence (scheduled) | `every day`, `every weekday`, `every 2 weeks on mon, thu`, `every last day of the month` | Reschedules from scheduled due date on completion |
| Recurrence (completed) | `every! 3 months`, `every! 2 weeks until 2027-06-01` | Reschedules from completion date, with optional end date |

## Command Palette Reference

| Command | Description |
| :--- | :--- |
| **Pure Tasks: Open view** | Opens or focuses the Pure Tasks workspace view |
| **Pure Tasks: Quick add task** | Opens the Quick Add modal with natural-language syntax and Smart Task Suggest |
| **Pure Tasks: Search & jump** | Opens Global Spotlight Search from anywhere in Obsidian |
| **Pure Tasks: Pick a random task** | Launches the Random Task Picker wheel |
| **Pure Tasks: Toggle immersive focus mode** | Hides or restores surrounding Obsidian workspace chrome |
| **Pure Tasks: Toggle Pomodoro timer** | Starts or pauses the active Pomodoro focus session |
| **Pure Tasks: Open Pomodoro timer** | Opens the Pomodoro Focus Session popover |

## Settings Reference

| Category | Key Settings |
| :--- | :--- |
| **Folders & Organization** | `Tasks folder`, `Templates folder`, `Active checklists folder`, `Include project Todo folders` |
| **Formatting & Experience** | `Auto Title Case tasks, subtasks & headings`, `Show Today completion artwork` |
| **Modules** | `Enable Pomodoro module`, `Enable Shopping module`, `Shopping folder`, `Pantry catalog` |
| **AI Power Features (Desktop-Only)** | `AI Provider` (Gemini / OpenAI / Anthropic), `API Key`, `Model`, `Test connection` |

## Feedback & Issues

Have an idea or found a bug? Open an issue in this repository's **Issues** tab with details (and a screenshot or sample task frontmatter if relevant).

---

**More from the Pure suite:** Pair Pure Tasks with [**Pure Node**](https://github.com/SteveSorensen/obsidian-pure-node) (MindNode-style visual mind mapping on plain Markdown) and [**Pure EPUB**](https://github.com/SteveSorensen/obsidian-pure-epub) (distraction-free EPUB reader with reading goals).
All three plugins work standalone in any Obsidian vault and connect automatically when installed together.

**Search keywords:** Obsidian task manager, to-do list, Todoist alternative, TickTick, Things 3, Kanban board, swimlanes, Pomodoro timer, focus timer, random task picker, GTD, daily planner, recurring tasks, calendar view, table view, YAML frontmatter tasks, plain text tasks, shopping list, grocery list, checklist templates, productivity dashboard.
