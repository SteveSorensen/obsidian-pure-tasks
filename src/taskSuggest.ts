import { setIcon } from "obsidian";
import { parseDateISO, todayISO } from "./recurrence";
import { PureTask } from "./types";

export interface TaskSuggestOptions {
  inputEl: HTMLInputElement;
  listEl: HTMLElement;
  getTasks: () => PureTask[];
  onReopen: (task: PureTask) => void | Promise<void>;
  onClone: (task: PureTask) => void | Promise<void>;
  onOpenExisting: (task: PureTask) => void | Promise<void>;
}

export interface TaskSuggestController {
  update: () => void;
  clear: () => void;
  handleKeyDown: (e: KeyboardEvent) => boolean;
  isOpen: () => boolean;
}

interface ScoredMatch {
  task: PureTask;
  score: number;
  noteSnippet: string;
  matchedInNote: boolean;
  recencyKey: number;
}

const MAX_RESULTS = 8;
const MIN_QUERY_LEN = 2;

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatShortCompletedDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = parseDateISO(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = parseDateISO(todayISO());
  const base = `${SHORT_MONTHS[d.getMonth()]} ${d.getDate()}`;
  return d.getFullYear() === now.getFullYear() ? base : `${base}, ${d.getFullYear()}`;
}

function cleanNoteLine(line: string): string {
  return line
    .replace(/^#{1,6}\s+/, "")
    .replace(/^[-*+]\s+/, "")
    .replace(/^>\s+/, "")
    .trim();
}

function scoreField(text: string, tok: string): number {
  const lower = text.toLowerCase();
  if (lower === tok) return 0;
  if (lower.startsWith(tok)) return 1;
  const words = lower.split(/[\s\-/&]+/);
  if (words.some((w) => w.startsWith(tok))) return 2;
  if (lower.includes(tok)) return 3;
  return -1;
}

function evaluateTaskMatch(task: PureTask, tokens: string[]): ScoredMatch | null {
  const titleLower = task.title.toLowerCase();
  const titleWords = titleLower.split(/[\s\-/&]+/);
  const cleanedNotes = task.notes.map(cleanNoteLine).filter(Boolean);
  const notesJoined = cleanedNotes.join(" ").toLowerCase();
  const location = task.section ? `${task.projectName} ${task.section}` : task.projectName;
  const locationLower = location.toLowerCase();

  let worstScore = 0;
  let matchedInNote = false;

  for (const tok of tokens) {
    let s = -1;
    if (titleLower === tok) s = 0;
    else if (titleLower.startsWith(tok)) s = 1;
    else if (titleWords.some((w) => w.startsWith(tok))) s = 2;
    else if (titleLower.includes(tok)) s = 3;
    else if (notesJoined.includes(tok)) {
      s = 4;
      matchedInNote = true;
    } else if (locationLower.includes(tok)) {
      s = 5;
    } else {
      return null;
    }
    if (s > worstScore) worstScore = s;
  }

  // Pick the most relevant note line to display in the preview snippet
  let noteSnippet = "";
  if (cleanedNotes.length > 0) {
    const matchingLine = cleanedNotes.find((line) => {
      const lc = line.toLowerCase();
      return tokens.some((tok) => lc.includes(tok));
    });
    noteSnippet = matchingLine ?? cleanedNotes[0];
  }

  // Boost exact full-title prefix match when multi-word
  const fullQ = tokens.join(" ");
  if (tokens.length > 1) {
    const phraseScore = scoreField(task.title, fullQ);
    if (phraseScore >= 0 && phraseScore < worstScore) {
      worstScore = phraseScore;
    }
  }

  const completedTs = task.completedDate ? parseDateISO(task.completedDate).getTime() : 0;
  const recencyKey = Number.isNaN(completedTs) || completedTs === 0 ? (task.mtime ?? 0) : completedTs;

  return {
    task,
    score: worstScore,
    noteSnippet,
    matchedInNote,
    recencyKey,
  };
}

function renderHighlightedText(container: HTMLElement, text: string, tokens: string[]): void {
  if (tokens.length === 0) {
    container.setText(text);
    return;
  }
  const lower = text.toLowerCase();
  const ranges: Array<[number, number]> = [];
  for (const tok of tokens) {
    if (!tok) continue;
    let start = 0;
    while (start < lower.length) {
      const idx = lower.indexOf(tok, start);
      if (idx === -1) break;
      ranges.push([idx, idx + tok.length]);
      start = idx + tok.length;
    }
  }
  if (ranges.length === 0) {
    container.setText(text);
    return;
  }
  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged: Array<[number, number]> = [];
  for (const [s, e] of ranges) {
    const prev = merged[merged.length - 1];
    if (prev && s <= prev[1]) {
      prev[1] = Math.max(prev[1], e);
    } else {
      merged.push([s, e]);
    }
  }
  let cursor = 0;
  for (const [s, e] of merged) {
    if (s > cursor) container.createSpan({ text: text.slice(cursor, s) });
    container.createEl("strong", { text: text.slice(s, e) });
    cursor = e;
  }
  if (cursor < text.length) {
    container.createSpan({ text: text.slice(cursor) });
  }
}

export function attachTaskSuggest(opts: TaskSuggestOptions): TaskSuggestController {
  const { inputEl, listEl, getTasks, onReopen, onClone, onOpenExisting } = opts;

  let results: ScoredMatch[] = [];
  let activeIdx = -1;
  let dismissedQuery: string | null = null;
  let currentTokens: string[] = [];

  const runPrimaryAction = (task: PureTask) => {
    if (task.completed) {
      void onReopen(task);
    } else {
      void onOpenExisting(task);
    }
  };

  const renderList = () => {
    listEl.empty();
    listEl.toggleClass("is-empty", results.length === 0);
    if (results.length === 0) return;

    results.forEach((match, idx) => {
      const { task, noteSnippet } = match;
      const isCompleted = task.completed;

      const row = listEl.createDiv({
        cls: `pt-task-suggest-row ${idx === activeIdx ? "is-active" : ""} ${isCompleted ? "is-completed" : "is-open"}`,
        attr: {
          role: "option",
          "aria-selected": String(idx === activeIdx),
          title: isCompleted
            ? `Reopen "${task.title}"`
            : `Open existing task "${task.title}"`,
        },
      });

      const icoWrap = row.createSpan({ cls: "pt-task-suggest-ico" });
      setIcon(icoWrap, isCompleted ? "rotate-ccw" : "circle");

      const mainCol = row.createDiv({ cls: "pt-task-suggest-main" });

      const titleEl = mainCol.createDiv({ cls: "pt-task-suggest-title" });
      renderHighlightedText(titleEl, task.title, currentTokens);

      const subRow = mainCol.createDiv({ cls: "pt-task-suggest-sub" });
      const locText = task.section ? `${task.projectName} / ${task.section}` : task.projectName;
      subRow.createSpan({ cls: "pt-task-suggest-loc", text: locText });

      if (noteSnippet) {
        const noteWrap = subRow.createSpan({ cls: "pt-task-suggest-note" });
        const noteIco = noteWrap.createSpan({ cls: "pt-task-suggest-note-ico" });
        setIcon(noteIco, "file-text");
        const noteText = noteWrap.createSpan({ cls: "pt-task-suggest-note-text" });
        renderHighlightedText(noteText, noteSnippet, currentTokens);
      }

      const rightCol = row.createDiv({ cls: "pt-task-suggest-right" });

      if (isCompleted) {
        const dateStr = formatShortCompletedDate(task.completedDate);
        const statusWord = task.status === "Canceled" ? "Canceled" : "Done";
        rightCol.createSpan({
          cls: "pt-task-suggest-status",
          text: dateStr ? `${statusWord} · ${dateStr}` : statusWord,
        });
      } else {
        rightCol.createSpan({
          cls: "pt-task-suggest-badge",
          text: "Open",
        });
      }

      const cloneBtn = rightCol.createEl("button", {
        cls: "pt-task-suggest-clone",
        attr: {
          type: "button",
          title: "Clone as New Task",
          "aria-label": `Clone "${task.title}" as new task`,
        },
      });
      setIcon(cloneBtn, "copy");
      cloneBtn.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      cloneBtn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      cloneBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        void onClone(task);
      });

      // Keep focus (and the iPad keyboard) in the input while picking.
      row.addEventListener("pointerdown", (e) => e.preventDefault());
      row.addEventListener("mousedown", (e) => e.preventDefault());
      row.addEventListener("click", (e) => {
        e.preventDefault();
        runPrimaryAction(task);
      });
    });

    const act = listEl.querySelector(".is-active");
    if (act instanceof HTMLElement) act.scrollIntoView({ block: "nearest" });
  };

  const update = () => {
    const raw = inputEl.value;
    const trimmed = raw.trim();
    if (dismissedQuery !== null && raw === dismissedQuery) {
      results = [];
      activeIdx = -1;
      renderList();
      return;
    }
    dismissedQuery = null;

    if (trimmed.length < MIN_QUERY_LEN) {
      results = [];
      activeIdx = -1;
      currentTokens = [];
      renderList();
      return;
    }

    const tokens = trimmed.toLowerCase().split(/\s+/).filter(Boolean);
    currentTokens = tokens;

    const pool = getTasks().filter((t) => t.isYamlNote);
    const scored: ScoredMatch[] = [];
    for (const task of pool) {
      const m = evaluateTaskMatch(task, tokens);
      if (m) scored.push(m);
    }

    scored.sort((a, b) => {
      if (a.score !== b.score) return a.score - b.score;
      // Prefer completed tasks over open tasks within the same match quality
      if (a.task.completed !== b.task.completed) return a.task.completed ? -1 : 1;
      // Most recently completed/modified first
      if (a.recencyKey !== b.recencyKey) return b.recencyKey - a.recencyKey;
      return a.task.title.localeCompare(b.task.title);
    });

    results = scored.slice(0, MAX_RESULTS);
    activeIdx = -1;
    renderList();
  };

  const clear = () => {
    results = [];
    activeIdx = -1;
    currentTokens = [];
    dismissedQuery = null;
    renderList();
  };

  const handleKeyDown = (e: KeyboardEvent): boolean => {
    if (results.length === 0) return false;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      activeIdx = activeIdx < results.length - 1 ? activeIdx + 1 : -1;
      renderList();
      return true;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      activeIdx = activeIdx <= -1 ? results.length - 1 : activeIdx - 1;
      renderList();
      return true;
    }
    if (e.key === "Enter" && activeIdx >= 0 && results[activeIdx]) {
      e.preventDefault();
      runPrimaryAction(results[activeIdx].task);
      return true;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      dismissedQuery = inputEl.value;
      results = [];
      activeIdx = -1;
      renderList();
      return true;
    }
    return false;
  };

  return {
    update,
    clear,
    handleKeyDown,
    isOpen: () => results.length > 0,
  };
}
