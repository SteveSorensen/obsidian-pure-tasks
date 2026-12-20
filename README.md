# Pure Tasks

A clean, Todoist-inspired YAML task manager for Obsidian — organize plain-text Markdown task notes into projects, sections, recurring schedules, reusable YAML filters, and custom views with optional desktop-only AI power features.

![Pure Tasks main workspace showing collapsible sidebar, Projects, Quick Add bar, and grouped recurring tasks](assets/project-list-view.png)

## 1. Installation

1. Open Obsidian and go to **Settings → Community plugins** (turn on Community plugins if needed).
2. Click **Browse**, search for **Pure Tasks**, and click **Install**.
3. Click **Enable** and click the checkmark icon in the left ribbon (or run **Open Pure Tasks** from the Command Palette).

> **Manual / Beta Install:** Copy `main.js`, `manifest.json`, and `styles.css` into `<your-vault>/.obsidian/plugins/pure-tasks/`, then reload Obsidian and enable **Pure Tasks** in Community plugins.

## 2. Built for Plain-Text YAML Tasks in Obsidian

Every task in Pure Tasks is a standard Markdown note with clean YAML frontmatter inside your vault (`Pure Tasks/<Project>/<Task>.md`). There is no proprietary database and no lock-in — your tasks remain searchable, linkable, and fully compatible with Obsidian Properties, Bases, and Dataview:

- **Folders are Projects:** Drop folders under `Pure Tasks/` to create projects automatically, with `type` or `section` YAML properties organizing tasks into collapsible sections.
- **Rich Task Detail Modal:** Click any task to edit its title, sub-tasks, **rendered Markdown notes** (with one-click edit mode), **multi-stage status** (`Todo`, `In Progress`, `Done`, `Canceled`), project, type, priority (`0 - Someday` through `4 - Critical`), tags, and Todoist-style date & recurrence picker — or jump straight to the underlying Markdown file.
- **Checklists, Templates & One-Click Convert:** Keep reusable checklist templates (packing lists, trip prep, routines), spawn throwaway active checklists whenever you need them, and convert any Project or Board column into a reusable template in one click.
- **Smart Task Creation:** Pick Date, Priority, Tags, and Project/Section directly from quick-pick pills inside **Add Task**, with optional automatic smart **Title Case** formatting and automatic **duplicate merging** within the same project.

![Task Detail Modal with editable Notes box, Ask AI assistant, and expandable Date & Recurrence picker](assets/task-detail-modal.png)

## 3. Highlights

### Layouts, Board Swimlanes, Calendar Sub-Views & Multi-Level Sorting
Open the **View & Layout** popover in the top bar to switch seamlessly between **List**, **Board**, **Calendar**, and **Table** layouts, with a live **result count** next to every view title:

- **Flexible Grouping:** Group by **Section**, **Status** (`Todo`, `In Progress`, `Done`, `Canceled` with colored status dots), **Project**, **Priority**, **Due Date**, or **Tag** — with drag-and-drop updates across groups.
- **Board Swimlanes (Columns × Rows):** In **Board** layout, split columns across horizontal rows by **Type / Section**, **Project**, **Priority**, or **Tag**. Dragging a card into a cell updates both its column and swimlane properties, and each cell has its own inline **+ Add task**.
- **Calendar Sub-Views:** Switch between **Month**, **Week**, **Agenda**, and **Year** views with drag-and-drop rescheduling and clean title truncation.
- **Visible Properties Picker:** Toggle **Priority**, **Status**, **Type**, **Project**, or **Tags** to display Bases-style `key  value` metadata directly on cards and rows.
- **Multi-Level Sorting:** Combine primary **Sorting** with a **Then by** tie-breaker (`Priority`, `Due Date`, `Name A–Z`, or `Default`).
- **Clean Search & Filtering:** Done and Canceled tasks stay hidden by default with a quick **Done & Canceled** toggle during search and an `×` clear button.

![View and layout options popover showing List, Board, Calendar, and Table layouts](assets/view-layout-options.png)

### Multi-Select & Bulk Edit
Toggle **Select Mode** from the checkbox button in the header (or use `Cmd/Ctrl+Click` and `Shift+Click` range selection on desktop) to select multiple task rows and batch-edit **Due Date**, **Priority**, **Project / Section**, **Status**, **Complete**, or **Delete** from a sticky bulk action bar. Works seamlessly on both desktop and touch devices.

### Dashboard & Productivity Insights
Track daily, weekly, monthly, and yearly completions, active and best streaks, a 52-week activity heatmap, and project and priority breakdowns in the built-in **Dashboard** view.

### Themes, Priority Colors & Date Colors
Switch to the **Theme & Colors** tab in the View popover to pick an accent theme (or custom color), toggle **Monochrome sidebar**, and customize individual **Priority Colors** and **Date Colors** (`Overdue`, `Today`, `Upcoming`) with one-click reset.

![Theme and Colors popover showing accent swatches, Monochrome sidebar, Priority Colors, and Date Colors](assets/theme-and-colors.png)

### Customizable Projects & 1,900+ Icons
Hover any project in the sidebar to customize its color and pick from nearly **2,000 searchable Obsidian icons** so every area of your life is instantly recognizable at a glance.

![Project customization modal with color swatches and searchable Obsidian icon picker](assets/project-customization.png)

### Bases-Style YAML Filters & Tags
Build reusable saved filters in **Filters & Tags** across `Title`, `Status`, `Due Date`, `Priority`, `Project`, `Type / Section`, `Recurrence`, `Tags`, `Sub-tasks`, and **any custom YAML frontmatter key** in your vault:

- **Rich Operators:** `is`, `is not`, `contains`, `does not contain`, `starts with`, `ends with`, `before` / `after` / `on or before` / `on or after` / `is within next N days`, `>=` / `<=` / `>` / `<`, `contains any of` / `contains all of`, and `is set` / `is empty`.
- **Saved View Defaults:** Save optional default layout, grouping, Board swimlanes, and sorting per filter, star favorites into the sidebar, and see live match counts as you build.

![Filters & Tags view listing saved YAML filters with live open task counts and AI Filter button](assets/filters-and-tags.png)

![New Filter rule builder modal with live match count badge and Default View Settings](assets/filter-builder.png)

### Desktop, iPad & Mobile Ready
Pure Tasks respects Obsidian's configured font size, automatically switches to compact icon-only header controls on iPad mini and narrow screens, scales touch targets and Add Task inputs for comfortable mobile entry, keeps rows clutter-free without persistent hover icons, and supports iOS-style **swipe-left quick actions** (**Date**, **Priority**, **Delete**) on List rows.

### Two-Way Apple Reminders Sync (macOS)
Optionally sync Pure Tasks two-way with Apple Reminders via the included macOS EventKit companion script (`scripts/sync_apple_reminders.py`), defaulting to a dedicated `Pure Tasks` Reminders list with clean, note-free reminders and automatic vault Git sync support.

### Desktop-Only AI Power Features (BYO API Key)
Add your own API key in **Settings → Pure Tasks → AI Power Features** (supports **Google Gemini**, **OpenAI**, and **Anthropic** with automatic live model discovery and a **Test API Key** button). AI settings and buttons are strictly desktop-only and stay hidden on mobile:

- **AI Quick Tasks:** Paste messy notes or thoughts and split them into structured YAML tasks mapped to your vault's real projects, sections, priorities, dates, and recurrences.
- **Ask AI (Task Detail Modal):** Context-aware assistant inside any task note with one-click chips (**Fill in description**, **Suggest sub-tasks**, **Suggest tags**) plus a free-text prompt box to draft descriptions, break down steps, or organize notes.
- **AI Tag Suggestions:** Click the sparkle button in any task's **Tags** section to suggest relevant tags, preferring your existing vault tags.
- **AI Filter:** Describe the view you want in plain English and generate a pre-filled YAML filter rule set automatically.

![AI Quick Tasks modal for turning unstructured notes into YAML tasks](assets/ai-quick-tasks.png)

## 4. Quick Add & Recurrence Syntax

| Token | Example | Result |
| :--- | :--- | :--- |
| Project & Section | `#Home / Cleaning` | Files task under `Home` project, `Cleaning` section |
| Priority | `p4`, `p3`, `p2`, `p1`, `p0` | Sets `4 - Critical` down to `0 - Someday` |
| Date & Time | `today`, `tomorrow`, `next fri`, `8:30am`, `at 2pm` | Sets `due` and `due_time` YAML fields |
| Recurrence (scheduled) | `every day`, `every weekday`, `every 2 weeks on mon, thu`, `every last day of the month`, `every first workday of the month` | Reschedules from scheduled due date on completion |
| Recurrence (completed) | `every! 3 months`, `every! 2 weeks until 2027-06-01` | Reschedules from completion date, with optional end date |

## 5. Feedback, Support & Contributing

Have an idea for a new feature or found a bug? Open an issue in this repository's **Issues** tab with details (and if possible, a screenshot or sample task frontmatter).

**Pull requests are not accepted.** To keep the codebase consistent and maintainable, outside pull requests are closed automatically. Please share ideas and improvements as feature requests in **Issues** instead.

If Pure Tasks makes your workflow better, you can support ongoing development:

[![Buy me a coffee](assets/buy-me-a-coffee.svg)](https://buymeacoffee.com/stevesorensen)
