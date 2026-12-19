# obsidian-pure-tasks

A Todoist-inspired YAML task manager plugin for Obsidian with reusable filters, recurring tasks, customizable themes, checklists/templates, and desktop-only AI power features.

## Features
- **YAML Task Notes & Projects:** Folder-based projects with custom icons/colors, sections/types, priorities (`0 - Someday` through `4 - Critical`), tags, and sub-tasks.
- **Natural-Language Quick Add & Recurrence:** Supports `#Project`, `/Section`, `p0`–`p4`, dates/times (`tomorrow 8:30am`, `at 2pm`), and Todoist-style recurrence (`every day`, `every! 2 weeks`, `every weekday`, `until YYYY-MM-DD`).
- **Reusable YAML Filters:** Visual rule builder supporting standard fields plus custom YAML frontmatter keys, saved view defaults, and favorite filters.
- **Multiple Views & Themes:** List, Board, Calendar, and Table layouts with customizable accent themes, monochrome sidebar, priority colors, and date colors.
- **Desktop-Only AI Power Features:** Bring your own API key (Gemini, OpenAI, or Anthropic) with live model discovery for **AI Quick Tasks**, **AI Filter**, **Ask AI** inside tasks (note descriptions, sub-tasks, tags), and one-click **AI Tag Suggestions**.

## Build & Deploy
```bash
npm install
npm run build
npm run deploy /path/to/your/vault
```
