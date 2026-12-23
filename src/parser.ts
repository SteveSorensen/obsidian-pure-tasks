import { App, TFile, TFolder } from "obsidian";
import {
  CompletionLogEntry,
  PRIORITY_YAML_LABELS,
  PriorityLevel,
  PureActiveChecklist,
  PureProject,
  PureSubtask,
  PureTask,
  PureTasksSettings,
  PureTemplate,
  TaskStatus,
} from "./types";
import { computeNextOccurrence, todayISO } from "./recurrence";

const PROJECT_COLORS = [
  "#007AFF", // Apple Blue
  "#34C759", // Apple Green
  "#FF9500", // Apple Orange
  "#AF52DE", // Apple Purple
  "#FF3B30", // Apple Red
  "#5AC8FA", // Apple Teal
];

const CHECKBOX_RE = /^(\s*)-\s+\[([ xX])\]\s+(.*)$/;

export function normalizeStatusValue(val: unknown): TaskStatus {
  const s = String(val ?? "Todo").trim().toLowerCase();
  if (s === "in progress" || s === "in-progress" || s === "doing") return "In Progress";
  if (s === "done" || s === "completed") return "Done";
  if (s === "canceled" || s === "cancelled") return "Canceled";
  return "Todo";
}

export function parsePriorityValue(val: unknown): PriorityLevel {
  if (val === null || val === undefined) return 0;
  const s = String(val).trim().toLowerCase();
  if (!s) return 0;
  if (s.includes("critical") || s.startsWith("4")) return 4;
  if (s.includes("high") || s.startsWith("3")) return 3;
  if (s.includes("medium") || s.startsWith("2")) return 2;
  if (s.includes("low") || s.startsWith("1")) return 1;
  return 0;
}

export function formatPriorityValue(priority: PriorityLevel): string {
  return PRIORITY_YAML_LABELS[priority] ?? "0 - Someday";
}

export function sanitizeFilename(name: string): string {
  return name
    .replace(/[\\/:*?"<>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120) || "Untitled Task";
}

const MINOR_TITLE_WORDS = new Set([
  "a", "an", "the", "and", "but", "or", "nor", "for", "yet", "so",
  "in", "of", "on", "at", "to", "by", "with", "from", "as", "into", "per", "via",
]);

export function toSmartTitleCase(raw: string): string {
  const trimmed = raw.trim().replace(/\s+/g, " ");
  if (!trimmed) return "";
  const words = trimmed.split(" ");
  return words
    .map((word, idx) => {
      const isFirst = idx === 0;
      const isLast = idx === words.length - 1;
      const prevEndsBoundary = idx > 0 && /[:—–-]$/.test(words[idx - 1]);
      const core = word.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, "");
      if (core.length >= 2 && core === core.toUpperCase() && /[A-Z]/.test(core)) {
        return word;
      }
      if (/[a-z][A-Z]/.test(core)) {
        return word;
      }
      const lower = word.toLowerCase();
      const coreLower = core.toLowerCase();
      if (!isFirst && !isLast && !prevEndsBoundary && MINOR_TITLE_WORDS.has(coreLower)) {
        return lower;
      }
      return lower.replace(/[a-z]/, (c) => c.toUpperCase());
    })
    .join(" ");
}

const HISTORY_FILENAME = ".puretasks-history.json";

export async function readCompletionHistory(
  app: App,
  tasksFolder: string
): Promise<CompletionLogEntry[]> {
  const histPath = `${tasksFolder.replace(/\/+$/, "")}/${HISTORY_FILENAME}`;
  try {
    if (await app.vault.adapter.exists(histPath)) {
      const raw = await app.vault.adapter.read(histPath);
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as CompletionLogEntry[];
    }
  } catch {
    // ignore malformed history
  }
  return [];
}

export async function recordCompletionHistory(
  app: App,
  tasksFolder: string,
  entry: CompletionLogEntry
): Promise<void> {
  const cleanRoot = tasksFolder.replace(/\/+$/, "");
  const histPath = `${cleanRoot}/${HISTORY_FILENAME}`;
  try {
    const entries = await readCompletionHistory(app, cleanRoot);
    entries.push(entry);
    await app.vault.adapter.write(histPath, JSON.stringify(entries, null, 2) + "\n");
  } catch {
    // ignore write failures
  }
}

/**
 * Extracts clean Markdown checkboxes (`- [ ]` / `- [x]`) from a note's body as subtasks.
 */
export function parseBodySubtasks(content: string): PureSubtask[] {
  const lines = content.split(/\r?\n/);
  const subtasks: PureSubtask[] = [];
  let inFrontmatter = false;
  let currentHeading: string | undefined = undefined;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (i === 0 && line.trim() === "---") {
      inFrontmatter = true;
      continue;
    }
    if (inFrontmatter) {
      if (line.trim() === "---") inFrontmatter = false;
      continue;
    }
    const h2 = line.match(/^##\s+(.+)$/);
    if (h2) {
      currentHeading = h2[1].trim();
      continue;
    }
    if (/^#\s+/.test(line)) {
      currentHeading = undefined;
      continue;
    }
    const m = line.match(CHECKBOX_RE);
    if (!m) continue;
    subtasks.push({
      lineNumber: i,
      completed: m[2].toLowerCase() === "x",
      title: m[3].trim(),
      heading: currentHeading,
    });
  }
  return subtasks;
}

/**
 * Extracts non-empty body summary lines (e.g., URLs or short notes) outside headings & checkboxes.
 */
function parseBodyNotes(content: string): string[] {
  const lines = content.split(/\r?\n/);
  const notes: string[] = [];
  let inFrontmatter = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (i === 0 && line.trim() === "---") {
      inFrontmatter = true;
      continue;
    }
    if (inFrontmatter) {
      if (line.trim() === "---") inFrontmatter = false;
      continue;
    }
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("#")) continue;
    if (CHECKBOX_RE.test(line)) continue;
    notes.push(trimmed);
    if (notes.length >= 2) break;
  }
  return notes;
}

/**
 * Parses a plain `- [ ]` Markdown checklist file (used for Templates & Active Checklists).
 */
export function parseChecklistFile(
  content: string,
  filePath: string,
  projectName: string,
  projectFolder: string
): PureTask[] {
  const lines = content.split(/\r?\n/);
  const tasks: PureTask[] = [];
  let currentSection = "";
  let inFrontmatter = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (i === 0 && line.trim() === "---") {
      inFrontmatter = true;
      continue;
    }
    if (inFrontmatter) {
      if (line.trim() === "---") inFrontmatter = false;
      continue;
    }
    const secMatch = line.match(/^##\s+(.+)$/);
    if (secMatch) {
      currentSection = secMatch[1].trim();
      continue;
    }
    const m = line.match(CHECKBOX_RE);
    if (!m) continue;

    const indent = m[1];
    const isChecked = m[2].toLowerCase() === "x";
    if (indent.length > 0 && tasks.length > 0 && tasks[tasks.length - 1].section === currentSection) {
      tasks[tasks.length - 1].subtasks.push({
        lineNumber: i,
        completed: isChecked,
        title: m[3].trim(),
      });
      continue;
    }

    tasks.push({
      id: `${filePath}::${i}`,
      filePath,
      lineNumber: i,
      projectName,
      projectFolder,
      section: currentSection,
      title: m[3].trim(),
      status: isChecked ? "Done" : "Todo",
      completed: isChecked,
      dueDate: null,
      dueTime: null,
      recurrence: null,
      priority: 0,
      tags: [],
      notes: [],
      subtasks: [],
      isActiveChecklist: true,
      isYamlNote: false,
    });
  }
  return tasks;
}

function normalizeTagsField(val: unknown): string[] {
  if (!val) return [];
  const arr = Array.isArray(val) ? val : typeof val === "string" ? val.split(/[\s,]+/) : [];
  const seen = new Set<string>();
  for (const raw of arr) {
    const clean = String(raw).trim().replace(/^#/, "");
    if (clean) seen.add(clean);
  }
  return Array.from(seen);
}

function normalizeDateField(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  if (val instanceof Date && !isNaN(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  const s = String(val).trim();
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

export async function loadVaultData(
  app: App,
  settings: PureTasksSettings
): Promise<{
  tasks: PureTask[];
  projects: PureProject[];
  templates: PureTemplate[];
  activeChecklists: PureActiveChecklist[];
}> {
  const tasks: PureTask[] = [];
  const projectMap = new Map<string, PureProject>();
  const templates: PureTemplate[] = [];
  const activeChecklists: PureActiveChecklist[] = [];

  const tasksRoot = settings.tasksFolder.replace(/\/+$/, "");
  const templatesRoot = settings.templatesFolder.replace(/\/+$/, "");
  const activeRoot = settings.activeFolder.replace(/\/+$/, "");
  const shoppingRoot = settings.enableShoppingModule
    ? (settings.shoppingFolder || `${tasksRoot}/Shopping`).replace(/\/+$/, "")
    : "";

  let colorIdx = 0;
  const ensureProject = (name: string, folderPath: string, isInbox = false): PureProject => {
    let proj = projectMap.get(folderPath);
    if (!proj) {
      const custom = settings.projectStyles?.[folderPath];
      proj = {
        name,
        folderPath,
        icon: custom?.icon || (isInbox ? "inbox" : "hash"),
        color: custom?.color || (isInbox ? "#246fe0" : PROJECT_COLORS[colorIdx++ % PROJECT_COLORS.length]),
        sections: [],
        openCount: 0,
        isInbox,
      };
      projectMap.set(folderPath, proj);
    }
    return proj;
  };

  // Discover all immediate subfolders under Pure Tasks as Projects (even if empty)
  const rootAbstract = app.vault.getAbstractFileByPath(tasksRoot);
  if (rootAbstract instanceof TFolder) {
    const childFolders = rootAbstract.children
      .filter((c): c is TFolder => c instanceof TFolder)
      .sort((a, b) => a.name.localeCompare(b.name));

    for (const folder of childFolders) {
      if (folder.path === templatesRoot || folder.path === activeRoot || (shoppingRoot && folder.path === shoppingRoot)) continue;
      const isInbox = folder.name.toLowerCase() === "inbox";
      ensureProject(folder.name, folder.path, isInbox);
    }
  }

  const allFiles = app.vault.getMarkdownFiles().sort((a, b) => a.path.localeCompare(b.path));

  for (const file of allFiles) {
    const parentPath = file.parent?.path ?? "";

    // 1. Templates folder -> plain checklist templates
    if (parentPath === templatesRoot) {
      const content = await app.vault.cachedRead(file);
      const tplItems = parseChecklistFile(content, file.path, file.basename, parentPath);
      const totalTplCount = tplItems.reduce((sum, t) => sum + 1 + t.subtasks.length, 0);
      const sections = new Set(tplItems.map((t) => t.section).filter(Boolean));
      templates.push({
        name: file.basename,
        filePath: file.path,
        itemCount: totalTplCount,
        sectionCount: sections.size,
      });
      continue;
    }

    // 2. Active throwaway checklists folder -> plain checklist items
    if (parentPath === activeRoot) {
      const content = await app.vault.cachedRead(file);
      const chkItems = parseChecklistFile(content, file.path, file.basename, parentPath);
      tasks.push(...chkItems);
      const totalCount = chkItems.reduce((sum, t) => sum + 1 + t.subtasks.length, 0);
      const openCount = chkItems.reduce(
        (sum, t) => sum + (t.completed ? 0 : 1) + t.subtasks.filter((s) => !s.completed).length,
        0
      );
      activeChecklists.push({
        name: file.basename,
        filePath: file.path,
        openCount,
        totalCount,
      });
      continue;
    }

    // 3. Any folder inside Pure Tasks/ -> Folder = Project, .md = YAML Task Note
    if (file.path.startsWith(`${tasksRoot}/`)) {
      const rel = file.path.slice(tasksRoot.length + 1);
      const segments = rel.split("/");
      if (segments.length < 2) {
        // Skip loose files directly in Pure Tasks/ root
        continue;
      }
      const projectName = segments[0];
      const projectFolder = `${tasksRoot}/${projectName}`;
      if (projectFolder === templatesRoot || projectFolder === activeRoot || (shoppingRoot && projectFolder === shoppingRoot)) continue;

      const isInbox = projectName.toLowerCase() === "inbox";
      const proj = ensureProject(projectName, projectFolder, isInbox);

      const cache = app.metadataCache.getFileCache(file);
      const fm = cache?.frontmatter ?? {};
      const statusRaw = String(fm.status ?? "Todo").trim().toLowerCase();
      if (statusRaw === "archived") continue;

      const status = normalizeStatusValue(fm.status);
      const completed = status === "Done" || status === "Canceled";
      const subfolderSection = segments.length > 2 ? segments[1] : "";
      const section = String(fm.type ?? fm.section ?? subfolderSection ?? "").trim();
      if (section && !proj.sections.includes(section)) proj.sections.push(section);

      const content = await app.vault.cachedRead(file);
      const subtasks = parseBodySubtasks(content);
      const notes = parseBodyNotes(content);

      const dueDate = normalizeDateField(fm.due);
      const dueTime = fm.due_time ? String(fm.due_time).trim() : null;
      const recurrence = fm.recurrence ? String(fm.recurrence).trim() : null;
      const priority = parsePriorityValue(fm.priority);
      const hasPriority = fm.priority !== undefined && fm.priority !== null && String(fm.priority).trim() !== "";
      const tags = normalizeTagsField(fm.tags);
      const title = fm.title ? String(fm.title).trim() : file.basename;

      tasks.push({
        id: file.path,
        filePath: file.path,
        lineNumber: -1,
        projectName,
        projectFolder,
        section,
        title,
        status,
        completed,
        dueDate,
        dueTime,
        recurrence,
        priority,
        hasPriority,
        tags,
        notes,
        subtasks,
        completedDate: normalizeDateField(fm.completed_date),
        mtime: file.stat?.mtime,
        rawFrontmatter: { ...fm },
        isActiveChecklist: false,
        isYamlNote: true,
      });

      if (!completed) proj.openCount++;
      continue;
    }

    // 4. External Todo/ folders elsewhere in the vault (e.g., Phoenix/Todo/)
    if (settings.includeProjectTodoFolders && /(^|\/)Todo$/i.test(parentPath)) {
      const cache = app.metadataCache.getFileCache(file);
      const fm = cache?.frontmatter;
      if (!fm) continue;
      const statusRaw = String(fm.status ?? "Todo").trim().toLowerCase();
      if (statusRaw === "archived") continue;

      const folderParts = parentPath.split("/");
      const projectName = folderParts.length >= 2 ? `${folderParts[folderParts.length - 2]} Todo` : "Todo";
      const proj = ensureProject(projectName, parentPath, false);

      const status = normalizeStatusValue(fm.status);
      const completed = status === "Done" || status === "Canceled";
      const section = String(fm.type ?? fm.section ?? fm.task_type ?? "General").trim();
      if (section && !proj.sections.includes(section)) proj.sections.push(section);

      const content = await app.vault.cachedRead(file);
      const subtasks = parseBodySubtasks(content);

      tasks.push({
        id: file.path,
        filePath: file.path,
        lineNumber: -1,
        projectName,
        projectFolder: parentPath,
        section,
        title: fm.title ? String(fm.title).trim() : file.basename,
        status,
        completed,
        dueDate: normalizeDateField(fm.due),
        dueTime: fm.due_time ? String(fm.due_time).trim() : null,
        recurrence: fm.recurrence ? String(fm.recurrence).trim() : null,
        priority: parsePriorityValue(fm.priority),
        hasPriority: fm.priority !== undefined && fm.priority !== null && String(fm.priority).trim() !== "",
        tags: normalizeTagsField(fm.tags),
        notes: [],
        subtasks,
        completedDate: normalizeDateField(fm.completed_date),
        mtime: file.stat?.mtime,
        rawFrontmatter: { ...fm },
        isActiveChecklist: false,
        isYamlNote: true,
      });

      if (!completed) proj.openCount++;
    }
  }

  const projects = Array.from(projectMap.values()).sort((a, b) => {
    if (a.isInbox !== b.isInbox) return a.isInbox ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return { tasks, projects, templates, activeChecklists };
}

export async function toggleTaskComplete(
  app: App,
  task: PureTask,
  tasksFolder = "Pure Tasks"
): Promise<void> {
  const file = app.vault.getAbstractFileByPath(task.filePath);
  if (!(file instanceof TFile)) return;

  if (task.isYamlNote) {
    const today = todayISO();
    const completingNow = !task.completed;
    await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      if (completingNow && task.recurrence) {
        const nextDue = computeNextOccurrence(task.dueDate, task.recurrence);
        if (nextDue) {
          fm.due = nextDue;
          fm.status = "Todo";
          fm.completed_date = today;
        } else {
          fm.status = "Done";
          fm.completed_date = today;
        }
      } else if (completingNow) {
        fm.status = "Done";
        fm.completed_date = today;
      } else {
        fm.status = "Todo";
        delete fm.completed_date;
      }
    });
    if (completingNow) {
      await recordCompletionHistory(app, tasksFolder, {
        date: today,
        title: task.title,
        project: task.projectName,
        section: task.section,
        priority: task.priority,
        filePath: task.filePath,
        recurring: Boolean(task.recurrence),
      });
    }
    return;
  }

  // Active checklist line item (cascade to indented subtasks)
  const content = await app.vault.read(file);
  const lines = content.split(/\r?\n/);
  if (task.lineNumber < 0 || task.lineNumber >= lines.length) return;
  const nextBox = task.completed ? " " : "x";
  lines[task.lineNumber] = lines[task.lineNumber].replace(/^(\s*-\s+\[)[ xX](\])/, `$1${nextBox}$2`);
  for (const sub of task.subtasks) {
    if (sub.lineNumber >= 0 && sub.lineNumber < lines.length) {
      lines[sub.lineNumber] = lines[sub.lineNumber].replace(/^(\s*-\s+\[)[ xX](\])/, `$1${nextBox}$2`);
    }
  }
  await app.vault.modify(file, lines.join("\n"));
}

export async function toggleSubtask(app: App, task: PureTask, subtask: PureSubtask): Promise<void> {
  const file = app.vault.getAbstractFileByPath(task.filePath);
  if (!(file instanceof TFile)) return;

  const content = await app.vault.read(file);
  const lines = content.split(/\r?\n/);
  if (subtask.lineNumber < 0 || subtask.lineNumber >= lines.length) return;
  const nextBox = subtask.completed ? " " : "x";
  lines[subtask.lineNumber] = lines[subtask.lineNumber].replace(/^(\s*-\s+\[)[ xX](\])/, `$1${nextBox}$2`);
  await app.vault.modify(file, lines.join("\n"));
}

export async function updateTaskDue(app: App, task: PureTask, newDueDate: string | null): Promise<void> {
  const file = app.vault.getAbstractFileByPath(task.filePath);
  if (!(file instanceof TFile) || !task.isYamlNote) return;

  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    if (newDueDate) {
      fm.due = newDueDate;
    } else {
      delete fm.due;
    }
  });
}

export async function updateTaskStatus(app: App, task: PureTask, status: TaskStatus): Promise<void> {
  const file = app.vault.getAbstractFileByPath(task.filePath);
  if (!(file instanceof TFile) || !task.isYamlNote) return;

  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    fm.status = status;
  });
}

export async function updateTaskPriority(app: App, task: PureTask, priority: PriorityLevel | null): Promise<void> {
  const file = app.vault.getAbstractFileByPath(task.filePath);
  if (!(file instanceof TFile) || !task.isYamlNote) return;

  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    if (priority === null) {
      delete fm.priority;
    } else {
      fm.priority = formatPriorityValue(priority);
    }
  });
}

export async function updateTaskSchedule(
  app: App,
  task: PureTask,
  opts: { dueDate?: string | null; dueTime?: string | null; recurrence?: string | null }
): Promise<void> {
  const file = app.vault.getAbstractFileByPath(task.filePath);
  if (!(file instanceof TFile) || !task.isYamlNote) return;

  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    if (opts.dueDate !== undefined) {
      if (opts.dueDate) fm.due = opts.dueDate;
      else delete fm.due;
    }
    if (opts.dueTime !== undefined) {
      if (opts.dueTime) fm.due_time = opts.dueTime;
      else delete fm.due_time;
    }
    if (opts.recurrence !== undefined) {
      if (opts.recurrence && opts.recurrence.trim()) fm.recurrence = opts.recurrence.trim();
      else delete fm.recurrence;
    }
  });
}

export async function updateTaskTags(app: App, task: PureTask, tags: string[]): Promise<void> {
  const file = app.vault.getAbstractFileByPath(task.filePath);
  if (!(file instanceof TFile) || !task.isYamlNote) return;
  const clean = Array.from(new Set(tags.map((t) => t.trim().replace(/^#/, "")).filter(Boolean)));

  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    if (clean.length > 0) {
      fm.tags = clean;
    } else {
      delete fm.tags;
    }
  });
}

export async function renameTask(app: App, task: PureTask, newTitle: string): Promise<string> {
  const file = app.vault.getAbstractFileByPath(task.filePath);
  if (!(file instanceof TFile) || !task.isYamlNote) return task.filePath;
  const trimmed = newTitle.trim();
  if (!trimmed || trimmed === task.title) return task.filePath;

  const parent = file.parent?.path ?? "";
  const safe = sanitizeFilename(trimmed);
  let newPath = parent ? `${parent}/${safe}.md` : `${safe}.md`;
  if (newPath !== file.path) {
    let counter = 2;
    while (app.vault.getAbstractFileByPath(newPath)) {
      newPath = parent ? `${parent}/${safe} ${counter++}.md` : `${safe} ${counter++}.md`;
    }
    await app.fileManager.renameFile(file, newPath);
  }
  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    if (fm.title !== undefined) fm.title = trimmed;
  });
  return file.path;
}

export async function addSubtask(app: App, task: PureTask, subtaskTitle: string): Promise<void> {
  const file = app.vault.getAbstractFileByPath(task.filePath);
  if (!(file instanceof TFile)) return;
  const trimmed = subtaskTitle.trim();
  if (!trimmed) return;
  const content = await app.vault.read(file);
  const base = content.replace(/\s+$/, "");
  await app.vault.modify(file, `${base}\n- [ ] ${trimmed}\n`);
}

function splitFrontmatter(content: string): { frontmatter: string; body: string } {
  const match = content.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/);
  if (!match) return { frontmatter: "", body: content };
  return { frontmatter: match[0], body: content.slice(match[0].length) };
}

/**
 * Reads the note body prose (excluding YAML frontmatter and checkbox sub-task lines).
 */
/**
 * Reads the full Markdown note body below YAML frontmatter as it really is (including headers and checkboxes).
 */
export async function readTaskNoteBody(app: App, task: PureTask): Promise<string> {
  const file = app.vault.getAbstractFileByPath(task.filePath);
  if (!(file instanceof TFile)) return "";
  const content = await app.vault.cachedRead(file);
  const { body } = splitFrontmatter(content);
  return body.trim();
}

/**
 * Updates the full Markdown note body below YAML frontmatter verbatim, preserving headers and checkbox positions.
 */
export async function writeTaskNoteBody(app: App, task: PureTask, newBody: string): Promise<void> {
  const file = app.vault.getAbstractFileByPath(task.filePath);
  if (!(file instanceof TFile)) return;
  const content = await app.vault.read(file);
  const { frontmatter } = splitFrontmatter(content);
  const cleanBody = newBody.trim();

  const prefix = frontmatter
    ? frontmatter.endsWith("\n")
      ? frontmatter
      : `${frontmatter}\n`
    : "";
  const bodyBlock = cleanBody ? `\n${cleanBody}\n` : "\n";
  await app.vault.modify(file, `${prefix}${bodyBlock}`);
}

export async function updateTaskType(app: App, task: PureTask, newType: string | null): Promise<void> {
  const file = app.vault.getAbstractFileByPath(task.filePath);
  if (!(file instanceof TFile) || !task.isYamlNote) return;

  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    if (newType && newType.trim()) {
      fm.type = newType.trim();
      delete fm.section;
    } else {
      delete fm.type;
      delete fm.section;
    }
  });
}

export async function deleteTask(app: App, task: PureTask): Promise<void> {
  const file = app.vault.getAbstractFileByPath(task.filePath);
  if (!(file instanceof TFile)) return;

  if (task.isYamlNote) {
    await app.fileManager.trashFile(file);
    return;
  }

  // Active checklist line item (remove indented subtasks too)
  const content = await app.vault.read(file);
  const lines = content.split(/\r?\n/);
  if (task.lineNumber < 0 || task.lineNumber >= lines.length) return;
  const toDelete = [task.lineNumber, ...task.subtasks.map((s) => s.lineNumber)]
    .filter((ln) => ln >= 0 && ln < lines.length)
    .sort((a, b) => b - a);
  for (const ln of toDelete) {
    lines.splice(ln, 1);
  }
  await app.vault.modify(file, lines.join("\n"));
}

export async function createOrMergeTaskNote(
  app: App,
  folderPath: string,
  section: string,
  task: Pick<PureTask, "title" | "dueDate" | "dueTime" | "recurrence" | "priority"> & { tags?: string[]; status?: TaskStatus },
  bodyNotes: string[] = [],
  options: { autoTitleCase?: boolean; mergeDuplicates?: boolean } = {}
): Promise<{ path: string; merged: boolean; title: string }> {
  const autoTitleCase = options.autoTitleCase !== false;
  const mergeDuplicates = options.mergeDuplicates !== false;
  const finalTitle = autoTitleCase ? toSmartTitleCase(task.title) : task.title.trim();

  const cleanFolder = folderPath.replace(/\/+$/, "");
  if (!(app.vault.getAbstractFileByPath(cleanFolder) instanceof TFolder)) {
    await app.vault.createFolder(cleanFolder);
  }

  const cleanTags = Array.from(
    new Set((task.tags ?? []).map((t) => t.trim().replace(/^#/, "")).filter(Boolean))
  );

  // Check for an existing active task with the same title in the same project folder
  if (mergeDuplicates) {
    const normTarget = finalTitle.toLowerCase();
    const existing = app.vault.getMarkdownFiles().find((file) => {
      if (!file.path.startsWith(`${cleanFolder}/`)) return false;
      const cache = app.metadataCache.getFileCache(file);
      const fm = cache?.frontmatter ?? {};
      const statusRaw = String(fm.status ?? "Todo").trim().toLowerCase();
      if (
        statusRaw === "done" ||
        statusRaw === "completed" ||
        statusRaw === "canceled" ||
        statusRaw === "cancelled" ||
        statusRaw === "archived"
      ) {
        return false;
      }
      const fileTitle = String(fm.title ?? file.basename).trim().toLowerCase();
      return fileTitle === normTarget;
    });

    if (existing) {
      await app.fileManager.processFrontMatter(existing, (fm: Record<string, unknown>) => {
        if (section) {
          fm.type = section;
          delete fm.section;
        }
        if (task.dueDate) fm.due = task.dueDate;
        if (task.dueTime) fm.due_time = task.dueTime;
        if (task.recurrence) fm.recurrence = task.recurrence;
        if (task.priority > 0) fm.priority = formatPriorityValue(task.priority);
        if (cleanTags.length > 0) {
          const prev = normalizeTagsField(fm.tags);
          fm.tags = Array.from(new Set([...prev, ...cleanTags]));
        }
      });
      if (bodyNotes.length > 0) {
        const existingContent = await app.vault.read(existing);
        const addition = bodyNotes.join("\n").trim();
        if (addition && !existingContent.includes(addition)) {
          await app.vault.modify(existing, `${existingContent.replace(/\s+$/, "")}\n\n${addition}\n`);
        }
      }
      const cache = app.metadataCache.getFileCache(existing);
      const existingTitle = String(cache?.frontmatter?.title ?? existing.basename).trim();
      return { path: existing.path, merged: true, title: existingTitle };
    }
  }

  const baseName = sanitizeFilename(finalTitle);
  let targetPath = `${cleanFolder}/${baseName}.md`;
  let counter = 2;
  while (app.vault.getAbstractFileByPath(targetPath)) {
    targetPath = `${cleanFolder}/${baseName} ${counter++}.md`;
  }

  const fmLines: string[] = ["---", `status: ${task.status || "Todo"}`];
  if (baseName !== finalTitle) {
    fmLines.push(`title: "${finalTitle.replace(/"/g, '\\"')}"`);
  }
  if (section) fmLines.push(`type: ${section}`);
  if (task.dueDate) fmLines.push(`due: ${task.dueDate}`);
  if (task.dueTime) fmLines.push(`due_time: "${task.dueTime}"`);
  if (task.recurrence) fmLines.push(`recurrence: ${task.recurrence}`);
  if (task.priority > 0) fmLines.push(`priority: ${formatPriorityValue(task.priority)}`);
  if (cleanTags.length > 0) {
    fmLines.push("tags:");
    for (const tag of cleanTags) {
      fmLines.push(`  - ${tag}`);
    }
  }
  fmLines.push("---", "");

  if (bodyNotes.length > 0) {
    fmLines.push(...bodyNotes, "");
  }

  await app.vault.create(targetPath, fmLines.join("\n"));
  return { path: targetPath, merged: false, title: finalTitle };
}

export async function createTaskNote(
  app: App,
  folderPath: string,
  section: string,
  task: Pick<PureTask, "title" | "dueDate" | "dueTime" | "recurrence" | "priority"> & { tags?: string[]; status?: TaskStatus },
  bodyNotes: string[] = []
): Promise<string> {
  const res = await createOrMergeTaskNote(app, folderPath, section, task, bodyNotes);
  return res.path;
}

export async function addChecklistItem(app: App, filePath: string, title: string): Promise<void> {
  const file = app.vault.getAbstractFileByPath(filePath);
  if (!(file instanceof TFile)) return;
  const content = await app.vault.read(file);
  const trimmed = content.replace(/\s+$/, "");
  await app.vault.modify(file, `${trimmed}\n- [ ] ${title.trim()}\n`);
}

/**
 * Moves a YAML task note to a target project folder and/or updates its YAML section.
 */
export async function moveTask(
  app: App,
  task: PureTask,
  targetProjectFolder: string,
  targetSection: string
): Promise<string> {
  if (!task.isYamlNote) return task.filePath;
  const file = app.vault.getAbstractFileByPath(task.filePath);
  if (!(file instanceof TFile)) return task.filePath;

  const cleanTargetFolder = targetProjectFolder.replace(/\/+$/, "");
  const currentParent = file.parent?.path ?? "";

  if (currentParent !== cleanTargetFolder) {
    if (!(app.vault.getAbstractFileByPath(cleanTargetFolder) instanceof TFolder)) {
      await app.vault.createFolder(cleanTargetFolder);
    }
    let newPath = `${cleanTargetFolder}/${file.name}`;
    let counter = 2;
    while (app.vault.getAbstractFileByPath(newPath)) {
      newPath = `${cleanTargetFolder}/${file.basename} ${counter++}.md`;
    }
    await app.fileManager.renameFile(file, newPath);
  }

  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    if (targetSection && targetSection !== "General") {
      fm.type = targetSection;
      delete fm.section;
    } else {
      delete fm.section;
      delete fm.type;
    }
  });
  return file.path;
}

async function moveFileToFolder(app: App, file: TFile, targetFolder: string): Promise<void> {
  const cleanTarget = targetFolder.replace(/\/+$/, "");
  if ((file.parent?.path ?? "") === cleanTarget) return;
  if (!(app.vault.getAbstractFileByPath(cleanTarget) instanceof TFolder)) {
    await app.vault.createFolder(cleanTarget);
  }
  let newPath = `${cleanTarget}/${file.name}`;
  let counter = 2;
  while (app.vault.getAbstractFileByPath(newPath)) {
    newPath = `${cleanTarget}/${file.basename} ${counter++}.md`;
  }
  await app.fileManager.renameFile(file, newPath);
}

/**
 * Promotes a section/column inside a project into its own top-level project folder.
 */
export async function convertSectionToProject(
  app: App,
  tasksRoot: string,
  sourceProjectFolder: string,
  sectionName: string
): Promise<{ targetFolder: string; projectName: string; movedCount: number }> {
  const cleanRoot = tasksRoot.replace(/\/+$/, "");
  const cleanSource = sourceProjectFolder.replace(/\/+$/, "");
  const projectName = sanitizeFilename(sectionName);
  const targetFolder = `${cleanRoot}/${projectName}`;
  const targetLower = sectionName.trim().toLowerCase();

  if (!(app.vault.getAbstractFileByPath(targetFolder) instanceof TFolder)) {
    await app.vault.createFolder(targetFolder);
  }

  const matchingFiles = app.vault.getMarkdownFiles().filter((file) => {
    if (!file.path.startsWith(`${cleanSource}/`)) return false;
    const cache = app.metadataCache.getFileCache(file);
    const fm = cache?.frontmatter ?? {};
    const rel = file.path.slice(cleanSource.length + 1);
    const segments = rel.split("/");
    const subSec = segments.length > 1 ? segments[0] : "";
    const sec = String(fm.type ?? fm.section ?? subSec ?? "").trim().toLowerCase();
    return sec === targetLower;
  });

  for (const file of matchingFiles) {
    await moveFileToFolder(app, file, targetFolder);
    await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      delete fm.section;
      delete fm.type;
    });
  }

  return { targetFolder, projectName, movedCount: matchingFiles.length };
}

/**
 * Moves all tasks in a section/column from one project into another existing project, keeping the section name.
 */
export async function moveSectionToProject(
  app: App,
  sourceProjectFolder: string,
  sectionName: string,
  targetProjectFolder: string
): Promise<number> {
  const cleanSource = sourceProjectFolder.replace(/\/+$/, "");
  const cleanTarget = targetProjectFolder.replace(/\/+$/, "");
  const targetLower = sectionName.trim().toLowerCase();

  const matchingFiles = app.vault.getMarkdownFiles().filter((file) => {
    if (!file.path.startsWith(`${cleanSource}/`)) return false;
    const cache = app.metadataCache.getFileCache(file);
    const fm = cache?.frontmatter ?? {};
    const rel = file.path.slice(cleanSource.length + 1);
    const segments = rel.split("/");
    const subSec = segments.length > 1 ? segments[0] : "";
    const sec = String(fm.type ?? fm.section ?? subSec ?? "").trim().toLowerCase();
    return sec === targetLower;
  });

  for (const file of matchingFiles) {
    await moveFileToFolder(app, file, cleanTarget);
    await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      fm.type = sectionName;
      delete fm.section;
    });
  }

  return matchingFiles.length;
}

/**
 * Moves an entire project into another existing project as a section/column, removing the empty source folder.
 */
export async function moveProjectToColumn(
  app: App,
  sourceProjectFolder: string,
  sourceProjectName: string,
  targetProjectFolder: string
): Promise<number> {
  const cleanSource = sourceProjectFolder.replace(/\/+$/, "");
  const cleanTarget = targetProjectFolder.replace(/\/+$/, "");

  const files = app.vault
    .getMarkdownFiles()
    .filter((file) => file.path.startsWith(`${cleanSource}/`));

  for (const file of files) {
    await moveFileToFolder(app, file, cleanTarget);
    await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      fm.type = sourceProjectName;
      delete fm.section;
    });
  }

  const srcFolder = app.vault.getAbstractFileByPath(cleanSource);
  if (srcFolder instanceof TFolder && srcFolder.children.length === 0) {
    await app.fileManager.trashFile(srcFolder);
  }

  return files.length;
}

export async function runTemplate(app: App, template: PureTemplate, activeFolder: string): Promise<string> {
  const src = app.vault.getAbstractFileByPath(template.filePath);
  if (!(src instanceof TFile)) throw new Error("Template not found");

  const folder = activeFolder.replace(/\/+$/, "");
  if (!(app.vault.getAbstractFileByPath(folder) instanceof TFolder)) {
    await app.vault.createFolder(folder);
  }

  const today = new Date().toISOString().slice(0, 10);
  let targetPath = `${folder}/${template.name} (${today}).md`;
  let counter = 2;
  while (app.vault.getAbstractFileByPath(targetPath)) {
    targetPath = `${folder}/${template.name} (${today} #${counter++}).md`;
  }

  const content = await app.vault.read(src);
  await app.vault.create(targetPath, content);
  return targetPath;
}

export async function createProjectFolder(
  app: App,
  tasksRoot: string,
  name: string
): Promise<{ folderPath: string; name: string }> {
  const cleanRoot = tasksRoot.replace(/\/+$/, "");
  const safeName = sanitizeFilename(name);
  const folderPath = `${cleanRoot}/${safeName}`;
  if (!(app.vault.getAbstractFileByPath(folderPath) instanceof TFolder)) {
    await app.vault.createFolder(folderPath);
  }
  return { folderPath, name: safeName };
}

export async function renameProjectFolder(
  app: App,
  sourceFolderPath: string,
  newName: string
): Promise<{ folderPath: string; name: string } | null> {
  const cleanSource = sourceFolderPath.replace(/\/+$/, "");
  const folder = app.vault.getAbstractFileByPath(cleanSource);
  if (!(folder instanceof TFolder)) return null;

  const safeName = sanitizeFilename(newName);
  if (!safeName || safeName === folder.name) return null;

  const parentPath = folder.parent?.path ?? "";
  const targetPath = parentPath ? `${parentPath}/${safeName}` : safeName;
  if (app.vault.getAbstractFileByPath(targetPath)) {
    throw new Error(`A project named "${safeName}" already exists.`);
  }

  await app.fileManager.renameFile(folder, targetPath);
  return { folderPath: targetPath, name: safeName };
}

export async function createTemplateFile(
  app: App,
  templatesFolder: string,
  name: string
): Promise<string> {
  const folder = templatesFolder.replace(/\/+$/, "");
  if (!(app.vault.getAbstractFileByPath(folder) instanceof TFolder)) {
    await app.vault.createFolder(folder);
  }
  const safe = sanitizeFilename(name);
  let targetPath = `${folder}/${safe}.md`;
  let counter = 2;
  while (app.vault.getAbstractFileByPath(targetPath)) {
    targetPath = `${folder}/${safe} ${counter++}.md`;
  }
  const content = `# ${name.trim()}\n\n## Section 1\n\n- [ ] First item\n`;
  await app.vault.create(targetPath, content);
  return targetPath;
}

export async function convertSectionToTemplate(
  app: App,
  templatesFolder: string,
  sourceProjectFolder: string,
  sectionName: string
): Promise<{ templatePath: string; itemCount: number }> {
  const cleanTemplates = templatesFolder.replace(/\/+$/, "");
  const cleanSource = sourceProjectFolder.replace(/\/+$/, "");
  const targetLower = sectionName.trim().toLowerCase();
  if (!(app.vault.getAbstractFileByPath(cleanTemplates) instanceof TFolder)) {
    await app.vault.createFolder(cleanTemplates);
  }

  const matchingFiles = app.vault.getMarkdownFiles().filter((file) => {
    if (!file.path.startsWith(`${cleanSource}/`)) return false;
    const cache = app.metadataCache.getFileCache(file);
    const fm = cache?.frontmatter ?? {};
    const statusRaw = String(fm.status ?? "Todo").trim().toLowerCase();
    if (statusRaw === "archived") return false;
    const rel = file.path.slice(cleanSource.length + 1);
    const segments = rel.split("/");
    const subSec = segments.length > 1 ? segments[0] : "";
    const sec = String(fm.type ?? fm.section ?? subSec ?? "").trim().toLowerCase();
    return sec === targetLower;
  });

  const lines: string[] = [`# ${sectionName.trim()}`, ""];
  for (const file of matchingFiles) {
    const cache = app.metadataCache.getFileCache(file);
    const fm = cache?.frontmatter ?? {};
    const title = String(fm.title ?? file.basename).trim();
    lines.push(`- [ ] ${title}`);
    const content = await app.vault.cachedRead(file);
    const subtasks = parseBodySubtasks(content);
    for (const sub of subtasks) {
      lines.push(`  - [ ] ${sub.title}`);
    }
  }
  lines.push("");

  const safe = sanitizeFilename(sectionName);
  let targetPath = `${cleanTemplates}/${safe}.md`;
  let counter = 2;
  while (app.vault.getAbstractFileByPath(targetPath)) {
    targetPath = `${cleanTemplates}/${safe} ${counter++}.md`;
  }
  await app.vault.create(targetPath, lines.join("\n"));

  // True convert: trash original task notes so there are no duplicates
  for (const file of matchingFiles) {
    await app.fileManager.trashFile(file);
  }
  return { templatePath: targetPath, itemCount: matchingFiles.length };
}

export async function convertProjectToTemplate(
  app: App,
  templatesFolder: string,
  sourceProjectFolder: string,
  projectName: string
): Promise<{ templatePath: string; itemCount: number }> {
  const cleanTemplates = templatesFolder.replace(/\/+$/, "");
  const cleanSource = sourceProjectFolder.replace(/\/+$/, "");
  if (!(app.vault.getAbstractFileByPath(cleanTemplates) instanceof TFolder)) {
    await app.vault.createFolder(cleanTemplates);
  }

  const files = app.vault
    .getMarkdownFiles()
    .filter((file) => file.path.startsWith(`${cleanSource}/`))
    .sort((a, b) => a.basename.localeCompare(b.basename));

  const grouped = new Map<string, Array<{ title: string; subtasks: PureSubtask[] }>>();
  for (const file of files) {
    const cache = app.metadataCache.getFileCache(file);
    const fm = cache?.frontmatter ?? {};
    const statusRaw = String(fm.status ?? "Todo").trim().toLowerCase();
    if (statusRaw === "archived") continue;
    const rel = file.path.slice(cleanSource.length + 1);
    const segments = rel.split("/");
    const subSec = segments.length > 1 ? segments[0] : "";
    const sec = String(fm.type ?? fm.section ?? subSec ?? "").trim();
    const title = String(fm.title ?? file.basename).trim();
    const content = await app.vault.cachedRead(file);
    const subtasks = parseBodySubtasks(content);
    if (!grouped.has(sec)) grouped.set(sec, []);
    grouped.get(sec)!.push({ title, subtasks });
  }

  const lines: string[] = [`# ${projectName.trim()}`, ""];
  const sectionKeys = Array.from(grouped.keys()).sort((a, b) => {
    if (!a) return -1;
    if (!b) return 1;
    return a.localeCompare(b);
  });
  let itemCount = 0;
  for (const sec of sectionKeys) {
    if (sec) lines.push(`## ${sec}`, "");
    for (const item of grouped.get(sec) || []) {
      lines.push(`- [ ] ${item.title}`);
      itemCount++;
      for (const sub of item.subtasks) {
        lines.push(`  - [ ] ${sub.title}`);
      }
    }
    lines.push("");
  }

  const safe = sanitizeFilename(projectName);
  let targetPath = `${cleanTemplates}/${safe}.md`;
  let counter = 2;
  while (app.vault.getAbstractFileByPath(targetPath)) {
    targetPath = `${cleanTemplates}/${safe} ${counter++}.md`;
  }
  await app.vault.create(targetPath, lines.join("\n"));

  // True convert: trash original task notes and empty project folder
  for (const file of files) {
    await app.fileManager.trashFile(file);
  }
  const srcFolder = app.vault.getAbstractFileByPath(cleanSource);
  if (srcFolder instanceof TFolder && srcFolder.children.length === 0) {
    await app.fileManager.trashFile(srcFolder);
  }
  return { templatePath: targetPath, itemCount };
}

export async function discardActiveChecklist(app: App, filePath: string): Promise<void> {
  const file = app.vault.getAbstractFileByPath(filePath);
  if (file instanceof TFile) {
    await app.fileManager.trashFile(file);
  }
}
