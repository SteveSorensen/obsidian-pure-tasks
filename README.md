# Pure Tasks

A calm, plain-text YAML task manager for Obsidian. Organize Markdown task notes into projects, types, recurring schedules, reusable saved filters, and multiple layouts, with optional desktop-only AI tools and macOS Apple Reminders sync.

<!-- Demo walkthrough video/GIF goes here -->

## Installation

1. Open Obsidian and go to **Settings > Community plugins** (enable Community plugins if needed).
2. Click **Browse**, search for **Pure Tasks**, and click **Install**.
3. Click **Enable**, then click the checkmark icon in the left ribbon (or run **Pure Tasks: Open view** from the Command Palette).

> **Manual install:** Copy `main.js`, `manifest.json`, and `styles.css` into `<your-vault>/.obsidian/plugins/pure-tasks/`, then reload Obsidian and enable **Pure Tasks**.

## Built on Plain-Text YAML Notes

Every task is a standard Markdown note with clean YAML frontmatter inside your vault (`Pure Tasks/<Project>/<Task>.md`). There is no proprietary database and no lock-in. Your tasks stay searchable, linkable, and compatible with Obsidian Properties, Bases, and Dataview.

- **Folders are Projects:** Create a folder under `Pure Tasks/` to add a project. Rename projects, customize icons and colors from nearly 2,000 searchable Obsidian icons, pin favorites, or move a project into another project as a `type` group.
- **Types organize every project:** Standardize task grouping with the `type` YAML property (`section` is still read as a legacy fallback), with collapsible group trays in List view and matching columns in Board view.
- **Inline task creation:** Add tasks directly inside any List group or Board column using `+ Add task`, with quick-pick popovers for Date, Priority, Tags, and a searchable Project/Type picker, plus optional smart **Title Case** formatting and automatic **duplicate merging**.
- **Interactive task cards & rows:** Click Priority, Status, or the coupled Project/Type capsule directly on any task card or row to update it in place through a popover, or click a date to reschedule.

## Global Spotlight Search

Open **Search** from the left sidebar, press `/` anywhere inside Pure Tasks, or bind a custom hotkey to **Pure Tasks: Search & jump**.

- **Zero-state navigation:** Jump straight to **Recently viewed** projects and views, core **Navigation** (`Inbox`, `Today`, `Upcoming`, `All Tasks`, `Filters & Tags`, `Dashboard`, `Templates`), or **Quick actions** (`Add new task`, switch layouts).
- **Full-vault matching:** Search across task titles, types, projects, tags, sub-tasks, note bodies, saved filters, and templates with matched-term highlights and inline snippets.
- **Smart query tokens:** Combine multi-word search with `p0` through `p4`, `today`, `overdue`, `nodate`, `is:done`, `#Project`, `/Type`, and `@tag`, plus a one-click **Done** toggle in the search bar.
- **Act without leaving search:** Check off a task directly from its search result row, or press `Enter` to open the **Task Detail Modal**.

## Layouts, Grouping & Views

Open the **View & Layout** popover in the top-right toolbar to switch between **List**, **Board**, **Calendar**, and **Table** layouts.

- **Unified List & Board design:** Both layouts share soft tonal group trays, borderless floating task cards, color-coded circular priority checkboxes, and a `···` group action menu (**Convert to Project**, **Convert to Template**, or **Move to project**).
- **Flexible grouping & Board swimlanes:** Group by **Type**, **Status** (`Todo`, `In Progress`, `Done`, `Canceled`), **Project**, **Priority**, **Due Date**, or **Tag** with drag-and-drop updates. In **Board** layout, add horizontal swimlanes across columns and customize column width or stretch-to-fill.
- **Calendar sub-views:** Switch between **Month**, **Week**, **Agenda**, and **Year** views with drag-and-drop rescheduling.
- **Compact Visible Properties:** Toggle **Priority**, **Status**, **Type**, **Project**, or **Tags** on cards and rows. Priority (`Critical`, `High`, `Medium`, `Low`, `Someday` in the UI; `4 - Critical` through `0 - Someday` in YAML for sorting) and Status render as clean color-coded text, with Project and Type paired in a light capsule.
- **Multi-level sorting:** Pair primary **Sorting** with a **Then by** tie-breaker (`Priority`, `Due Date`, `Name A-Z`, or `Default`).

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

## Themes, Dark Mode & Mobile

- **Obsidian-native light & dark themes:** Adapts to your active Obsidian theme with dedicated dark-mode surface elevation, plus 9 accent presets, custom accent color, **Monochrome sidebar**, and customizable **Priority** and **Date** colors.
- **Desktop, iPad & Mobile ready:** Collapsible sidebar with a circular edge toggle, responsive touch targets, iOS-style swipe-left quick actions (**Date**, **Priority**, **Delete**) on List rows, and `prefers-reduced-motion` support.

## Desktop-Only AI Tools (BYO API Key)

Configure your own API key in **Settings > Pure Tasks > AI Power Features** (**Google Gemini**, **OpenAI**, or **Anthropic**, with live model discovery and a **Test API Key** button). AI settings and buttons stay hidden on mobile.

- **AI Quick Tasks:** Paste unstructured notes and split them into YAML tasks mapped to your vault's real projects, types, priorities, dates, and recurrences.
- **Ask AI (Task Detail Modal):** Context-aware assistant with one-click chips (**Fill in description**, **Suggest sub-tasks**, **Suggest tags**) plus a free-text prompt box.
- **AI Tag Suggestions & AI Filter:** Suggest relevant existing vault tags or generate a saved YAML filter from plain English.

## Two-Way Apple Reminders Sync (macOS)

Sync Pure Tasks two-way with Apple Reminders using the included macOS EventKit companion script (`sync/sync_today_to_reminders.py`), defaulting to a dedicated `Pure Tasks` Reminders list with automatic vault Git sync support.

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
