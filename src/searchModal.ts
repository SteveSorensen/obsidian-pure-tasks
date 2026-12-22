import { App, Modal, Notice, setIcon } from "obsidian";
import type PureTasksPlugin from "./main";
import {
  DEFAULT_DATE_COLORS,
  DEFAULT_PRIORITY_COLORS,
  LayoutMode,
  PRIORITY_LABELS,
  PriorityLevel,
  PureProject,
  PureTask,
  PureTemplate,
  SavedFilter,
  ViewFilter,
} from "./types";
import { toggleTaskComplete } from "./parser";
import { parseDateISO, todayISO } from "./recurrence";

function formatHumanDate(iso: string): string {
  const today = todayISO();
  if (iso === today) return "Today";
  const tDate = parseDateISO(today);
  const d = parseDateISO(iso);
  const diffDays = Math.round((d.getTime() - tDate.getTime()) / 86400000);
  if (diffDays === 1) return "Tomorrow";
  if (diffDays === -1) return "Yesterday";
  if (diffDays > 1 && diffDays <= 6) {
    return ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][d.getDay()];
  }
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const sameYear = d.getFullYear() === tDate.getFullYear();
  return sameYear ? `${months[d.getMonth()]} ${d.getDate()}` : `${months[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

export interface RecentViewEntry {
  key: string;
  label: string;
  icon: string;
  category: string;
  filter: ViewFilter;
}

export interface SearchModalCallbacks {
  tasks: PureTask[];
  projects: PureProject[];
  templates: PureTemplate[];
  savedFilters: SavedFilter[];
  recentViews: RecentViewEntry[];
  onNavigate: (filter: ViewFilter) => void;
  onSetLayout: (layout: LayoutMode) => void;
  onOpenTask: (task: PureTask) => void;
  onQuickAdd: () => void;
  onOpenRandomPicker?: () => void;
  onRefresh: () => Promise<void>;
}

interface ParsedSearchQuery {
  words: string[];
  priority: PriorityLevel | null;
  project: string | null;
  type: string | null;
  tag: string | null;
  dateFilter: "overdue" | "today" | "nodate" | null;
  includeDoneToken: boolean;
}

interface SearchResultItem {
  id: string;
  kind: "task" | "project" | "filter" | "tag" | "template" | "nav" | "action";
  section: string;
  label: string;
  sublabel?: string;
  rightLabel?: string;
  icon?: string;
  task?: PureTask;
  matchSnippet?: string;
  onSelect: () => void;
}

function parseSearchQuery(raw: string): ParsedSearchQuery {
  const tokens = raw.trim().split(/\s+/).filter(Boolean);
  const words: string[] = [];
  let priority: PriorityLevel | null = null;
  let project: string | null = null;
  let type: string | null = null;
  let tag: string | null = null;
  let dateFilter: "overdue" | "today" | "nodate" | null = null;
  let includeDoneToken = false;

  for (const tok of tokens) {
    const low = tok.toLowerCase();
    if (/^p[0-4]$/.test(low)) {
      priority = Number(low[1]) as PriorityLevel;
    } else if (low === "overdue") {
      dateFilter = "overdue";
    } else if (low === "today") {
      dateFilter = "today";
    } else if (low === "nodate" || low === "no:date") {
      dateFilter = "nodate";
    } else if (low === "is:done" || low === "is:completed") {
      includeDoneToken = true;
    } else if (low.startsWith("#") && tok.length > 1) {
      project = low.slice(1);
    } else if (low.startsWith("/") && tok.length > 1) {
      type = low.slice(1);
    } else if (low.startsWith("@") && tok.length > 1) {
      tag = low.slice(1);
    } else {
      words.push(low);
    }
  }

  return { words, priority, project, type, tag, dateFilter, includeDoneToken };
}

function appendHighlightedText(container: HTMLElement, text: string, words: string[]): void {
  if (!words.length) {
    container.setText(text);
    return;
  }
  const escaped = words
    .filter((w) => w.length > 0)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!escaped.length) {
    container.setText(text);
    return;
  }
  const re = new RegExp(`(${escaped.join("|")})`, "gi");
  const parts = text.split(re);
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part) continue;
    if (i % 2 === 1) {
      container.createEl("mark", { cls: "pt-spotlight-mark", text: part });
    } else {
      container.appendText(part);
    }
  }
}

export class PureSearchModal extends Modal {
  private plugin: PureTasksPlugin;
  private cb: SearchModalCallbacks;
  private query = "";
  private includeCompleted = false;
  private selectedIndex = 0;
  private flatItems: SearchResultItem[] = [];
  private rowEls: HTMLElement[] = [];
  private listEl!: HTMLElement;
  private inputEl!: HTMLInputElement;
  private doneToggleBtn!: HTMLButtonElement;
  private footerCountEl!: HTMLElement;

  constructor(app: App, plugin: PureTasksPlugin, cb: SearchModalCallbacks) {
    super(app);
    this.plugin = plugin;
    this.cb = cb;
  }

  onOpen(): void {
    const { contentEl, modalEl } = this;
    modalEl.addClass("pt-search-modal-shell");
    const pColors = this.plugin.settings.priorityColors || DEFAULT_PRIORITY_COLORS;
    const dColors = this.plugin.settings.dateColors || DEFAULT_DATE_COLORS;
    modalEl.setCssProps({
      "--pt-accent": "var(--interactive-accent)",
      "--pt-accent-soft": "color-mix(in srgb, var(--interactive-accent) 12%, transparent)",
      "--pt-prio-0": pColors[0] || DEFAULT_PRIORITY_COLORS[0],
      "--pt-prio-1": pColors[1] || DEFAULT_PRIORITY_COLORS[1],
      "--pt-prio-2": pColors[2] || DEFAULT_PRIORITY_COLORS[2],
      "--pt-prio-3": pColors[3] || DEFAULT_PRIORITY_COLORS[3],
      "--pt-prio-4": pColors[4] || DEFAULT_PRIORITY_COLORS[4],
      "--pt-date-overdue": dColors.overdue || DEFAULT_DATE_COLORS.overdue,
      "--pt-date-today": dColors.today || DEFAULT_DATE_COLORS.today,
      "--pt-date-upcoming": dColors.upcoming || DEFAULT_DATE_COLORS.upcoming,
    });

    contentEl.empty();
    const shell = contentEl.createDiv({ cls: "pt-spotlight" });

    // Top search bar
    const top = shell.createDiv({ cls: "pt-spotlight-top" });
    const searchIco = top.createSpan({ cls: "pt-spotlight-ico" });
    setIcon(searchIco, "search");

    this.inputEl = top.createEl("input", {
      cls: "pt-spotlight-input",
      attr: {
        type: "text",
        placeholder: "Search tasks, projects, tags, or type a command…",
        "aria-label": "Search Pure Tasks",
        spellcheck: "false",
      },
    });

    this.doneToggleBtn = top.createEl("button", {
      cls: "pt-spotlight-done-btn",
      text: "Done",
      attr: {
        type: "button",
        title: "Include Done & Canceled tasks",
        "aria-label": "Include Done and Canceled tasks",
      },
    });
    this.doneToggleBtn.addEventListener("click", () => {
      this.includeCompleted = !this.includeCompleted;
      this.doneToggleBtn.toggleClass("is-active", this.includeCompleted);
      this.renderResults();
      this.inputEl.focus();
    });

    top.createSpan({ cls: "pt-spotlight-kbd", text: "ESC" });

    // Results body
    this.listEl = shell.createDiv({ cls: "pt-spotlight-list" });

    // Quiet footer with keyboard & token hints
    const footer = shell.createDiv({ cls: "pt-spotlight-footer" });
    this.footerCountEl = footer.createSpan({ cls: "pt-spotlight-footer-left" });
    const hints = footer.createSpan({ cls: "pt-spotlight-footer-hints" });
    hints.setText("Tokens: p4 · today · overdue · #Project · /Type · @tag");

    this.inputEl.addEventListener("input", () => {
      this.query = this.inputEl.value;
      this.selectedIndex = 0;
      this.renderResults();
    });

    this.inputEl.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (this.flatItems.length > 0) {
          this.selectedIndex = (this.selectedIndex + 1) % this.flatItems.length;
          this.syncSelection();
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (this.flatItems.length > 0) {
          this.selectedIndex = (this.selectedIndex - 1 + this.flatItems.length) % this.flatItems.length;
          this.syncSelection();
        }
      } else if (e.key === "Enter") {
        e.preventDefault();
        const item = this.flatItems[this.selectedIndex];
        if (item) item.onSelect();
      } else if (e.key === "Escape") {
        if (this.query.trim()) {
          e.preventDefault();
          e.stopPropagation();
          this.query = "";
          this.inputEl.value = "";
          this.selectedIndex = 0;
          this.renderResults();
        }
      }
    });

    this.renderResults();
    window.setTimeout(() => this.inputEl.focus(), 20);
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private buildZeroStateItems(): SearchResultItem[] {
    const items: SearchResultItem[] = [];

    // 1. Recently viewed
    for (const rv of this.cb.recentViews.slice(0, 4)) {
      items.push({
        id: `recent::${rv.key}`,
        kind: "nav",
        section: "Recently Viewed",
        label: rv.label,
        icon: rv.icon,
        rightLabel: rv.category,
        onSelect: () => {
          this.close();
          this.cb.onNavigate(rv.filter);
        },
      });
    }

    // 2. Navigation
    const navItems: Array<{ id: string; label: string; icon: string; filter: ViewFilter }> = [
      { id: "nav-inbox", label: "Go to Inbox", icon: "inbox", filter: { kind: "smart", smart: "inbox" } },
      { id: "nav-today", label: "Go to Today", icon: "calendar-check-2", filter: { kind: "smart", smart: "today" } },
      { id: "nav-upcoming", label: "Go to Upcoming", icon: "calendar-days", filter: { kind: "smart", smart: "scheduled" } },
      { id: "nav-all", label: "Go to All Tasks", icon: "layers", filter: { kind: "smart", smart: "all" } },
      { id: "nav-filters", label: "Go to Filters & Tags", icon: "layout-grid", filter: { kind: "filtersHome" } },
      { id: "nav-dashboard", label: "Go to Dashboard", icon: "bar-chart-2", filter: { kind: "dashboard" } },
      { id: "nav-templates", label: "Go to Templates", icon: "copy", filter: { kind: "templates" } },
    ];
    for (const n of navItems) {
      items.push({
        id: n.id,
        kind: "nav",
        section: "Navigation",
        label: n.label,
        icon: n.icon,
        onSelect: () => {
          this.close();
          this.cb.onNavigate(n.filter);
        },
      });
    }

    // 3. Quick Actions
    items.push({
      id: "act-add",
      kind: "action",
      section: "Quick Actions",
      label: "Add New Task",
      icon: "plus",
      onSelect: () => {
        this.close();
        this.cb.onQuickAdd();
      },
    });
    if (this.cb.onOpenRandomPicker) {
      items.push({
        id: "act-random-picker",
        kind: "action",
        section: "Quick Actions",
        label: "Pick a Random Task",
        icon: "dices",
        onSelect: () => {
          this.close();
          this.cb.onOpenRandomPicker?.();
        },
      });
    }
    const layouts: Array<{ mode: LayoutMode; label: string; icon: string }> = [
      { mode: "list", label: "Switch to List Layout", icon: "list" },
      { mode: "board", label: "Switch to Board Layout", icon: "columns-3" },
      { mode: "calendar", label: "Switch to Calendar Layout", icon: "calendar" },
      { mode: "table", label: "Switch to Table Layout", icon: "table-2" },
    ];
    for (const l of layouts) {
      items.push({
        id: `act-layout-${l.mode}`,
        kind: "action",
        section: "Quick Actions",
        label: l.label,
        icon: l.icon,
        onSelect: () => {
          this.close();
          this.cb.onSetLayout(l.mode);
        },
      });
    }

    return items;
  }

  private buildQueryItems(raw: string): { items: SearchResultItem[]; words: string[] } {
    const parsed = parseSearchQuery(raw);
    const today = todayISO();
    const showDone = this.includeCompleted || parsed.includeDoneToken;
    const items: SearchResultItem[] = [];

    // 1. Tasks
    const scoredTasks: Array<{ task: PureTask; score: number; snippet?: string }> = [];
    for (const t of this.cb.tasks) {
      if (t.isActiveChecklist) continue;
      const isClosed = t.completed || t.status === "Done" || t.status === "Canceled";
      if (!showDone && isClosed) continue;

      if (parsed.priority !== null && t.priority !== parsed.priority) continue;
      if (parsed.project && !t.projectName.toLowerCase().includes(parsed.project)) continue;
      if (parsed.type && !t.section.toLowerCase().includes(parsed.type)) continue;
      if (parsed.tag && !t.tags.some((tg) => tg.toLowerCase().includes(parsed.tag!))) continue;
      if (parsed.dateFilter === "overdue" && !(t.dueDate && t.dueDate < today && !isClosed)) continue;
      if (parsed.dateFilter === "today" && t.dueDate !== today) continue;
      if (parsed.dateFilter === "nodate" && t.dueDate !== null) continue;

      const titleLow = t.title.toLowerCase();
      const projLow = t.projectName.toLowerCase();
      const typeLow = t.section.toLowerCase();
      const statusLow = t.status.toLowerCase();
      const tagsLow = t.tags.map((tg) => tg.toLowerCase());
      const subsLow = t.subtasks.map((s) => s.title.toLowerCase());
      const notesLow = t.notes.map((n) => n.toLowerCase());

      let matchedAll = true;
      let score = 0;
      let snippet: string | undefined;

      for (const w of parsed.words) {
        if (titleLow.includes(w)) {
          score += titleLow.startsWith(w) ? 30 : 20;
        } else if (typeLow.includes(w) || projLow.includes(w)) {
          score += 10;
        } else if (tagsLow.some((tg) => tg.includes(w)) || statusLow.includes(w)) {
          score += 8;
        } else {
          const subHit = t.subtasks.find((_, idx) => subsLow[idx].includes(w));
          const noteHit = t.notes.find((_, idx) => notesLow[idx].includes(w));
          if (subHit) {
            score += 6;
            if (!snippet) snippet = `Sub-task: ${subHit.title}`;
          } else if (noteHit) {
            score += 4;
            if (!snippet) snippet = noteHit;
          } else {
            matchedAll = false;
            break;
          }
        }
      }

      if (!matchedAll) continue;
      if (t.priority > 0) score += t.priority;
      if (!isClosed) score += 5;
      scoredTasks.push({ task: t, score, snippet });
    }

    scoredTasks.sort((a, b) => b.score - a.score || a.task.title.localeCompare(b.task.title));
    for (const hit of scoredTasks.slice(0, 25)) {
      const t = hit.task;
      items.push({
        id: `task::${t.id}`,
        kind: "task",
        section: "Tasks",
        label: t.title,
        rightLabel: t.section ? `${t.projectName} / ${t.section}` : t.projectName,
        task: t,
        matchSnippet: hit.snippet,
        onSelect: () => {
          this.close();
          this.cb.onOpenTask(t);
        },
      });
    }

    // Only match navigation/projects/tags/filters when there are plain words (or #/@)
    const plainQuery = parsed.words.join(" ");

    // 2. Projects
    if (plainQuery || parsed.project) {
      const pTerm = parsed.project || plainQuery;
      for (const p of this.cb.projects) {
        if (p.name.toLowerCase().includes(pTerm)) {
          items.push({
            id: `proj::${p.folderPath}`,
            kind: "project",
            section: "Projects",
            label: p.name,
            icon: p.icon || "hash",
            rightLabel: `${p.openCount} open`,
            onSelect: () => {
              this.close();
              this.cb.onNavigate({ kind: "project", folderPath: p.folderPath, name: p.name });
            },
          });
        }
      }
    }

    // 3. Saved Filters & Tags
    if (plainQuery) {
      for (const f of this.cb.savedFilters) {
        if (f.name.toLowerCase().includes(plainQuery)) {
          items.push({
            id: `flt::${f.id}`,
            kind: "filter",
            section: "Filters & Tags",
            label: f.name,
            icon: "droplet",
            rightLabel: "Filter",
            onSelect: () => {
              this.close();
              this.cb.onNavigate({ kind: "savedFilter", filterId: f.id });
            },
          });
        }
      }
    }

    if (plainQuery || parsed.tag) {
      const tagTerm = parsed.tag || plainQuery;
      const tagCounts = new Map<string, number>();
      for (const t of this.cb.tasks) {
        if (t.completed || t.isActiveChecklist) continue;
        for (const tg of t.tags) {
          tagCounts.set(tg, (tagCounts.get(tg) || 0) + 1);
        }
      }
      for (const [tg, count] of Array.from(tagCounts.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
        if (tg.toLowerCase().includes(tagTerm)) {
          items.push({
            id: `tag::${tg}`,
            kind: "tag",
            section: "Filters & Tags",
            label: `#${tg}`,
            icon: "tag",
            rightLabel: `${count} open`,
            onSelect: () => {
              this.close();
              this.cb.onNavigate({ kind: "tag", tag: tg });
            },
          });
        }
      }
    }

    // 4. Templates & Commands
    if (plainQuery) {
      for (const tpl of this.cb.templates) {
        if (tpl.name.toLowerCase().includes(plainQuery)) {
          items.push({
            id: `tpl::${tpl.filePath}`,
            kind: "template",
            section: "Templates & Commands",
            label: tpl.name,
            icon: "copy",
            rightLabel: `${tpl.itemCount} items`,
            onSelect: () => {
              this.close();
              this.cb.onNavigate({ kind: "templates" });
            },
          });
        }
      }

      for (const nav of this.buildZeroStateItems().filter((x) => x.section !== "Recently Viewed")) {
        if (nav.label.toLowerCase().includes(plainQuery)) {
          items.push({ ...nav, section: "Templates & Commands" });
        }
      }
    }

    return { items, words: parsed.words };
  }

  private renderResults(): void {
    this.listEl.empty();
    this.rowEls = [];

    const trimmed = this.query.trim();
    let highlightWords: string[] = [];
    if (!trimmed) {
      this.flatItems = this.buildZeroStateItems();
    } else {
      const res = this.buildQueryItems(trimmed);
      this.flatItems = res.items;
      highlightWords = res.words;
    }

    if (this.selectedIndex >= this.flatItems.length) {
      this.selectedIndex = Math.max(0, this.flatItems.length - 1);
    }

    if (this.flatItems.length === 0) {
      const empty = this.listEl.createDiv({ cls: "pt-spotlight-empty" });
      empty.setText(`No matches for "${trimmed}"`);
      this.footerCountEl.setText("0 results");
      return;
    }

    this.footerCountEl.setText(
      trimmed
        ? `${this.flatItems.length} ${this.flatItems.length === 1 ? "result" : "results"}`
        : "↑↓ navigate · ↵ open"
    );

    const today = todayISO();
    let currentSection = "";

    this.flatItems.forEach((item, idx) => {
      if (item.section !== currentSection) {
        currentSection = item.section;
        this.listEl.createDiv({ cls: "pt-spotlight-sec", text: currentSection });
      }

      const row = this.listEl.createDiv({
        cls: `pt-spotlight-row ${idx === this.selectedIndex ? "is-selected" : ""}`,
      });
      this.rowEls.push(row);

      if (item.kind === "task" && item.task) {
        const task = item.task;
        const cb = row.createEl("button", {
          cls: `pt-check pt-check-p${task.priority} ${task.completed ? "is-checked" : ""}`,
          attr: {
            type: "button",
            "aria-label": `Complete ${task.title}`,
            title: task.hasPriority ? PRIORITY_LABELS[task.priority] : "No priority",
          },
        });
        cb.addEventListener("click", (e) => {
          e.stopPropagation();
          void (async () => {
            await toggleTaskComplete(this.app, task, this.plugin.settings.tasksFolder);
            if (!task.completed && task.recurrence) {
              new Notice(`Rescheduled "${task.title}" (${task.recurrence})`);
            }
            task.completed = !task.completed;
            task.status = task.completed ? "Done" : "Todo";
            await this.cb.onRefresh();
            this.renderResults();
          })();
        });

        const mid = row.createDiv({ cls: "pt-spotlight-mid" });
        const titleEl = mid.createDiv({
          cls: `pt-spotlight-title ${task.completed ? "is-done" : ""}`,
        });
        appendHighlightedText(titleEl, task.title, highlightWords);

        if (item.matchSnippet) {
          const snip = mid.createDiv({ cls: "pt-spotlight-snippet" });
          appendHighlightedText(snip, item.matchSnippet, highlightWords);
        }

        const right = row.createDiv({ cls: "pt-spotlight-right" });
        if (task.dueDate) {
          const isOverdue = !task.completed && task.dueDate < today;
          const isToday = task.dueDate === today;
          const dateCls = isOverdue ? "pt-meta-overdue" : isToday ? "pt-meta-today" : "pt-meta-date";
          right.createSpan({ cls: `pt-spotlight-date ${dateCls}`, text: formatHumanDate(task.dueDate) });
        }
        if (item.rightLabel) {
          right.createSpan({ cls: "pt-spotlight-meta", text: item.rightLabel });
        }
      } else {
        const ico = row.createSpan({ cls: "pt-spotlight-row-ico" });
        setIcon(ico, item.icon || "arrow-right");
        const mid = row.createDiv({ cls: "pt-spotlight-mid" });
        const titleEl = mid.createDiv({ cls: "pt-spotlight-title" });
        appendHighlightedText(titleEl, item.label, highlightWords);
        if (item.rightLabel) {
          const right = row.createDiv({ cls: "pt-spotlight-right" });
          right.createSpan({ cls: "pt-spotlight-meta", text: item.rightLabel });
        }
      }

      row.addEventListener("mouseenter", () => {
        if (this.selectedIndex !== idx) {
          this.selectedIndex = idx;
          this.syncSelection(false);
        }
      });

      row.addEventListener("click", () => {
        item.onSelect();
      });
    });
  }

  private syncSelection(scroll = true): void {
    this.rowEls.forEach((el, i) => {
      el.toggleClass("is-selected", i === this.selectedIndex);
    });
    if (scroll && this.rowEls[this.selectedIndex]) {
      this.rowEls[this.selectedIndex].scrollIntoView({ block: "nearest" });
    }
  }
}
