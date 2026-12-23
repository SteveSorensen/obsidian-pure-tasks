# Pure Tasks

Pure Tasks is a clean, plain-text task manager for Obsidian that stores each task as its own Markdown note with YAML frontmatter. Organize work by project, task type, recurring schedule, and saved filters across list, board, calendar, and table views. Built-in workflow tools—including Global Spotlight search, bulk overdue rescheduling, a random task picker wheel, and optional desktop-only AI tools for natural-language task capture, subtask suggestions, and filter generation—help you manage backlogs without leaving your vault.

[![Buy me a coffee](assets/buy-me-a-coffee.svg)](https://buymeacoffee.com/stevesorensen)

![Pure Tasks Upcoming List View](assets/upcoming-list-view.png)

## Installation

1. Open Obsidian and go to **Settings > Community plugins** (enable Community plugins if needed).
2. Click **Browse**, search for **Pure Tasks**, and click **Install**.
3. Click **Enable**, then click the checkmark icon in the left ribbon (or run **Pure Tasks: Open view** from the Command Palette).

> **Manual install:** Copy `main.js`, `manifest.json`, and `styles.css` into `<your-vault>/.obsidian/plugins/pure-tasks/`, then reload Obsidian and enable **Pure Tasks**.

## Built on Plain-Text YAML Notes

Every task is a standard Markdown note with clean YAML frontmatter inside your vault (`Pure Tasks/<Project>/<Task>.md`). There is no proprietary database and no lock-in—your tasks stay searchable, linkable, and compatible with Obsidian Properties, Bases, and Dataview.

- **Folders are Projects:** Create a folder under `Pure Tasks/` to add a project. Right-click (or use `···`) on any project in the sidebar to **Rename**, customize its icon and color from nearly 2,000 searchable Obsidian icons, pin favorites, or convert/move it into another project as a `type` group.
- **Types organize every project:** Standardize task grouping with the `type` YAML property (`section` is still read as a legacy fallback), with collapsible group trays in List view and matching columns in Board view.
- **Inline task creation:** Add tasks directly inside any List group or Board column using `+ Add task`, with quick-pick popovers for Date, Priority, Tags, and a searchable Project/Type picker, plus optional smart **Title Case** formatting and automatic **duplicate merging**.
- **Interactive task cards & rows:** Click Priority, Status, or the coupled Project/Type capsule directly on any task card or row to update it in place through a popover, or click a date to reschedule.

## Today View & Bulk Reschedule Overdue

- **Overdue & Today at a glance:** See overdue items alongside tasks due today, with color-coded dates, recurrence indicators, and sub-task progress.
- **One-click Bulk Reschedule:** Whenever open overdue tasks are present in **Today**, a **Reschedule (N)** button appears in the top-right toolbar. Click it to move all overdue tasks at once to **Today**, **Tomorrow**, **Next week**, **Next weekend**, any **custom date**, or **Clear due dates**.

## Pick a Task (Random Task Wheel)

Stuck choosing between equal-priority tasks? Click **Pick a Task** under **Dashboard** in the sidebar (or run **Pure Tasks: Pick a random task** from the Command Palette or Spotlight Search).

- **Clean geometric wheel:** Tap the center **Spin** hub to spin a vibrant 6-color wheel and reveal your selected task in a clickable result card at the bottom.
- **Collapsible filter drawer:** Click the sliders icon in the top-right corner of the modal to filter the pool by **Priority** (`All`, `Critical`, `High`, `Medium`, `Low`, `Someday`), **Projects** (multi-select dropdown with circular checkboxes), and **Schedule** (`Any date`, `Today & Overdue`, plus an **Exclude recurring** toggle).
- **Act immediately:** Click the winning task card to open it directly in the **Task Detail Modal**, or spin again.

![Pick a Task Random Wheel](assets/pick-a-task-wheel.png)

## Global Spotlight Search

Open **Search** from the left sidebar, press `/` anywhere inside Pure Tasks, or bind a custom hotkey to **Pure Tasks: Search & jump**.

- **Zero-state navigation:** Jump straight to **Recently viewed** projects and views, core **Navigation** (`Inbox`, `Today`, `Upcoming`, `All Tasks`, `Filters & Tags`, `Dashboard`, `Templates`), or **Quick actions** (`Add new task`, `Pick a random task`, switch layouts).
- **Full-vault matching:** Search across task titles, types, projects, tags, sub-tasks, note bodies, saved filters, and templates with matched-term highlights and inline snippets.
- **Smart query tokens:** Combine multi-word search with `p0` through `p4`, `today`, `overdue`, `nodate`, `is:done`, `#Project`, `/Type`, and `@tag`, plus a one-click **Done** toggle in the search bar.
- **Act without leaving search:** Check off a task directly from its search result row, or press `Enter` to open the **Task Detail Modal**.

<img src="assets/spotlight-search.png" alt="Global Spotlight Search" width="540" />

## Layouts, Grouping & Views

Open the **View & Layout** popover in the top-right toolbar to switch between **List**, **Board**, **Calendar**, and **Table** layouts.

- **Unified List & Board design:** Both layouts share borderless tonal group trays, floating task cards, color-coded circular priority checkboxes, and a `···` group action menu (**Convert to Project**, **Convert to Template**, or **Move to project**). On wide screens, List rows align metadata cleanly on a single line.
- **Flexible grouping & Board swimlanes:** Group by **Type**, **Status** (`Todo`, `In Progress`, `Done`, `Canceled`), **Project**, **Priority**, **Due Date**, or **Tag** with drag-and-drop updates. In **Board** layout, add horizontal swimlanes across columns, drag any column's right edge to resize all columns in sync, or double-click an edge to reset.
- **Calendar sub-views:** Switch between **Month**, **Week**, **Agenda**, and **Year** views with drag-and-drop rescheduling.
- **Compact Visible Properties:** Toggle **Priority**, **Status**, **Type**, **Project**, or **Tags** on cards and rows. Priority (`Critical`, `High`, `Medium`, `Low`, `Someday` in the UI; `4 - Critical` through `0 - Someday` in YAML for sorting) and Status render as clean color-coded text, with Project and Type paired in a soft capsule.
- **Multi-level sorting:** Pair primary **Sorting** with a **Then by** tie-breaker (`Priority`, `Due Date`, `Name A-Z`, or `Default`).

![Today View and Layout Options](assets/today-view-options.png)

![Board View](assets/board-view.png)

![Calendar View](assets/calendar-view.png)

## Rich Task Detail Modal

Click any task to open the two-column **Task Detail Modal**:

- Edit the task title, check off or add Markdown sub-tasks, and read or edit **rendered Markdown notes** with one-click edit mode.
- Update **Project**, **Type**, **Date & Recurrence** (natural-language repeat rules plus a full Custom Repeat builder), **Status**, **Priority**, and **Tags**, or jump straight to the underlying Markdown file.

## Multi-Select & Bulk Edit

Toggle **Select Mode** from the checkbox icon in the header (or use `Cmd/Ctrl+Click` and `Shift+Click` range selection on desktop) to select multiple tasks and batch-edit **Due Date**, **Priority**, **Project / Type**, **Status**, **Complete**, or **Delete** from a sticky bulk action bar.

## Filters, Tags, Templates & Dashboard

- **Saved YAML Filters & Tags:** Build reusable filters across `Title`, `Status`, `Due Date`, `Priority`, `Project`, `Type`, `Recurrence`, `Tags`, `Sub-tasks`, and any custom YAML frontmatter key, with optional saved layout, grouping, swimlane, and sort defaults.
- **Checklists & Templates:** Maintain reusable checklist templates (packing lists, trip prep, routines), spawn throwaway active checklists when needed, and convert any Project or Type group into a template in one click.
- **Productivity Dashboard:** Review daily, weekly, monthly, and yearly completions, active and best streaks, a 52-week activity heatmap, and project/priority breakdowns with drill-down views.

![Filters and Tags](assets/filters-and-tags.png)

![Productivity Dashboard](assets/dashboard.png)

![Checklist Templates](assets/templates.png)

## Themes, Dark Mode & Mobile

- **Obsidian-native light & dark themes:** Automatically follows your active Obsidian theme and accent color with calibrated light and dark surface depth (sidebar, group trays, and floating cards), plus a **Monochrome sidebar** toggle and customizable **Priority** and **Date** colors.
- **Desktop, iPad & Mobile ready:** Collapsible sidebar with a circular edge toggle, responsive touch targets, iOS-style swipe-left quick actions (**Date**, **Priority**, **Delete**) on List rows, and `prefers-reduced-motion` support.

## Desktop-Only AI Tools (BYO API Key)

Configure your own API key in **Settings > Pure Tasks > AI Power Features** (**Google Gemini**, **OpenAI**, or **Anthropic**, with live model discovery and a **Test API Key** button). AI settings and buttons stay hidden on mobile.

- **AI Quick Tasks:** Paste unstructured notes and split them into YAML tasks mapped to your vault's real projects, types, priorities, dates, and recurrences.
- **Ask AI (Task Detail Modal):** Context-aware assistant with one-click chips (**Fill in description**, **Suggest sub-tasks**, **Suggest tags**) plus a free-text prompt box.
- **AI Tag Suggestions & AI Filter:** Suggest relevant existing vault tags or generate a saved YAML filter from plain English.

## Quick Add & Recurrence Syntax

| Token | Example | Result |
| :--- | :--- | :--- |
| Project & Type | `#Home / Cleaning` | Files task under `Home` project, `Cleaning` type |
| Priority | `p4`, `p3`, `p2`, `p1`, `p0` | Sets `4 - Critical` down to `0 - Someday` in YAML |
| Date & Time | `today`, `tomorrow`, `next fri`, `8:30am`, `at 2pm` | Sets `due` and `due_time` YAML fields |
| Recurrence (scheduled) | `every day`, `every weekday`, `every 2 weeks on mon, thu`, `every last day of the month` | Reschedules from scheduled due date on completion |
| Recurrence (completed) | `every! 3 months`, `every! 2 weeks until 2027-06-01` | Reschedules from completion date, with optional end date |

## Feedback & Issues

Have an idea or found a bug? Open an issue in this repository's **Issues** tab with details (and a screenshot or sample task frontmatter if relevant).
