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
- **Rich Task Detail Modal:** Click any task to edit its title, sub-tasks, notes, project, type, priority (`0 - Someday` through `4 - Critical`), tags, and Todoist-style date & recurrence picker — or jump straight to the underlying Markdown file.
- **Checklists & Templates:** Keep reusable checklist templates (packing lists, trip prep, routines) and spawn throwaway active checklists whenever you need them.

![Task Detail Modal with editable Notes box, Ask AI assistant, and expandable Date & Recurrence picker](assets/task-detail-modal.png)

## 3. Highlights

### Multiple Layouts, Grouping & Sorting
Open the **View & Layout** popover in the top bar to switch seamlessly between **List**, **Board**, **Calendar**, and **Table** layouts. Group tasks by **Section**, **Project**, **Priority**, or **Due Date**, sort by default order, priority, due date, or name, and toggle completed tasks on or off.

![View and layout options popover showing List, Board, Calendar, and Table layouts](assets/view-layout-options.png)

### Themes, Priority Colors & Date Colors
Switch to the **Theme & Colors** tab in the same popover to pick an accent theme (or custom color), toggle **Monochrome sidebar**, and customize individual **Priority Colors** and **Date Colors** (`Overdue`, `Today`, `Upcoming`) with one-click reset.

![Theme and Colors popover showing accent swatches, Monochrome sidebar, Priority Colors, and Date Colors](assets/theme-and-colors.png)

### Customizable Projects & 1,900+ Icons
Hover any project in the sidebar to customize its color and pick from nearly **2,000 searchable Obsidian icons** so every area of your life is instantly recognizable at a glance.

![Project customization modal with color swatches and searchable Obsidian icon picker](assets/project-customization.png)

### Reusable YAML Filters & Tags
Build powerful, reusable saved filters in **Filters & Tags** using standard task fields (`Due Date`, `Priority`, `Project`, `Type`, `Recurrence`, `Tags`, `Sub-tasks`) as well as **any custom YAML frontmatter key** in your vault. Save optional default layout, grouping, and sorting per filter, star favorites into the sidebar, and see live open-task match counts as you build.

![Filters & Tags view listing saved YAML filters with live open task counts and AI Filter button](assets/filters-and-tags.png)

![New Filter rule builder modal with live match count badge and Default View Settings](assets/filter-builder.png)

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
| Recurrence (scheduled) | `every day`, `every weekday`, `every 2 weeks on mon, thu` | Reschedules from scheduled due date on completion |
| Recurrence (completed) | `every! 3 months`, `every! 2 weeks until 2027-06-01` | Reschedules from completion date, with optional end date |

## 5. Feedback, Support & Contributing

Have an idea for a new feature or found a bug? Open an issue in this repository's **Issues** tab with details (and if possible, a screenshot or sample task frontmatter).

**Pull requests are not accepted.** To keep the codebase consistent and maintainable, outside pull requests are closed automatically. Please share ideas and improvements as feature requests in **Issues** instead.

If Pure Tasks makes your workflow better, you can support ongoing development:

[![Buy me a coffee](assets/buy-me-a-coffee.svg)](https://buymeacoffee.com/stevesorensen)
