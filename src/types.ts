import type { PureAiSkill } from "./aiKit/pureAiTypes";

export type PriorityLevel = 0 | 1 | 2 | 3 | 4;

export const PRIORITY_LABELS: Record<PriorityLevel, string> = {
  4: "Critical",
  3: "High",
  2: "Medium",
  1: "Low",
  0: "Someday",
};

export const PRIORITY_YAML_LABELS: Record<PriorityLevel, string> = {
  4: "4 - Critical",
  3: "3 - High",
  2: "2 - Medium",
  1: "1 - Low",
  0: "0 - Someday",
};

export const DEFAULT_PRIORITY_COLORS: Record<PriorityLevel, string> = {
  4: "#d1453b",
  3: "#eb8909",
  2: "#246fe0",
  1: "#808080",
  0: "#b5b5b5",
};

export type TaskStatus = "Todo" | "In Progress" | "Done" | "Canceled";

export const TASK_STATUSES: TaskStatus[] = ["Todo", "In Progress", "Done", "Canceled"];

export const STATUS_COLORS: Record<TaskStatus, string> = {
  "Todo": "#eb8909",
  "In Progress": "#299438",
  "Done": "#808080",
  "Canceled": "#7b8494",
};

export interface DateColors {
  overdue: string;
  today: string;
  upcoming: string;
}

export const DEFAULT_DATE_COLORS: DateColors = {
  overdue: "#d1453b",
  today: "#299438",
  upcoming: "#692fc2",
};

export type ModuleColorKey =
  | "search"
  | "inbox"
  | "today"
  | "scheduled"
  | "all"
  | "shopping"
  | "filtersHome"
  | "dashboard"
  | "templates";

export type ModuleColors = Record<ModuleColorKey, string>;

export const DEFAULT_MODULE_COLORS: ModuleColors = {
  search: "#64748b",
  inbox: "#246fe0",
  today: "#299438",
  scheduled: "#692fc2",
  all: "#0ea5e9",
  shopping: "#e07a16",
  filtersHome: "#14b8a6",
  dashboard: "#d946ef",
  templates: "#8b5cf6",
};

export interface SurfaceSettings {
  trayColor: string;
  trayFrameless: boolean;
  sidebarColor: string;
  sidebarFrameless: boolean;
  calRailColor?: string;
}

export const DEFAULT_SURFACES: SurfaceSettings = {
  trayColor: "",
  trayFrameless: false,
  sidebarColor: "",
  sidebarFrameless: false,
  calRailColor: "",
};

export type WheelPaletteId = "decide" | "pastel" | "ocean" | "sunset" | "accent" | "mono";

export const WHEEL_PALETTES: Record<Exclude<WheelPaletteId, "accent">, { label: string; colors: string[] }> = {
  decide: {
    label: "Decide Now",
    colors: ["#0086c9", "#0055d4", "#7c2ae8", "#c400b8", "#e6175c", "#e6192e", "#f26419", "#65a30d"],
  },
  pastel: {
    label: "Pastel",
    colors: ["#5b7cfa", "#3aa675", "#e08a3c", "#8b6ce8", "#d95d67", "#3898b8", "#c4932b", "#6b7a90"],
  },
  ocean: {
    label: "Ocean",
    colors: ["#0972c8", "#0914c8", "#5f09c8", "#0284c7", "#0d9488", "#2563eb", "#0891b2", "#4f46e5"],
  },
  sunset: {
    label: "Sunset",
    colors: ["#dc2626", "#ea580c", "#d97706", "#e11d48", "#c2410c", "#f59e0b", "#be123c", "#f97316"],
  },
  mono: {
    label: "Monochrome",
    colors: ["#1e293b", "#334155", "#475569", "#64748b", "#27272a", "#3f3f46", "#52525b", "#71717a"],
  },
};

export const DEFAULT_WHEEL_COLORS: string[] = [...WHEEL_PALETTES.decide.colors];

export interface PureSubtask {
  lineNumber: number;
  title: string;
  completed: boolean;
  heading?: string;
}

export interface PureTask {
  id: string;
  filePath: string;
  lineNumber: number; // -1 for YAML task notes, >=0 for checklist line items
  projectName: string;
  projectFolder: string;
  section: string;
  title: string;
  status: TaskStatus;
  completed: boolean;
  dueDate: string | null; // YYYY-MM-DD
  dueTime: string | null; // HH:MM
  recurrence: string | null; // e.g., "every day", "every 6 months"
  priority: PriorityLevel;
  hasPriority?: boolean; // 4 = Critical, 3 = High, 2 = Medium, 1 = Low, 0 = Someday
  tags: string[];
  notes: string[];
  subtasks: PureSubtask[];
  completedDate?: string | null; // YYYY-MM-DD
  mtime?: number;
  rawFrontmatter?: Record<string, unknown>;
  hasPureNode?: boolean;
  isActiveChecklist?: boolean;
  isYamlNote?: boolean;
}

export interface CompletionLogEntry {
  date: string; // YYYY-MM-DD
  title: string;
  project: string;
  section?: string;
  priority?: PriorityLevel;
  filePath?: string;
  recurring?: boolean;
}

export interface ProjectStyle {
  icon?: string;
  color?: string;
}

export interface PureProject {
  name: string;
  folderPath: string;
  icon: string;
  color: string;
  sections: string[];
  openCount: number;
  isInbox: boolean;
}

export interface PureTemplate {
  name: string;
  filePath: string;
  itemCount: number;
  sectionCount?: number;
}

export interface PureActiveChecklist {
  name: string;
  filePath: string;
  openCount: number;
  totalCount: number;
}

export type PureThemeId =
  | "moonstone"
  | "indigo"
  | "todoist"
  | "tangerine"
  | "kale"
  | "blueberry"
  | "lavender"
  | "raspberry"
  | "gold";

export const ACCENT_PRESETS: Array<{ name: string; hex: string }> = [
  { name: "Slate", hex: "#3f4a5a" },
  { name: "Indigo", hex: "#2c2299" },
  { name: "Red", hex: "#d1453b" },
  { name: "Orange", hex: "#c96f00" },
  { name: "Green", hex: "#297a36" },
  { name: "Blue", hex: "#246fe0" },
  { name: "Purple", hex: "#7856c2" },
];

export type SmartViewType = "today" | "scheduled" | "all" | "inbox";
export type LayoutMode = "list" | "board" | "calendar" | "table";
export type CalendarSubView = "day" | "week" | "month" | "agenda" | "year";
export type SortMode =
  | "default"
  | "priority"
  | "dueDate"
  | "title"
  | "status"
  | "project"
  | "section"
  | "tags"
  | "recurrence"
  | "subtasks";

export const SORT_MODE_OPTIONS: Array<{ val: Exclude<SortMode, "default">; label: string }> = [
  { val: "priority", label: "Priority" },
  { val: "dueDate", label: "Due Date" },
  { val: "title", label: "Name (A–Z)" },
  { val: "status", label: "Status" },
  { val: "project", label: "Project" },
  { val: "section", label: "Section" },
  { val: "tags", label: "Tags" },
  { val: "recurrence", label: "Recurrence" },
  { val: "subtasks", label: "Subtasks" },
];
export type GroupMode = "default" | "none" | "project" | "priority" | "dueDate" | "tag" | "status" | "recurrence";
export type SwimlaneMode = "none" | "section" | "project" | "priority" | "tag";
export type DateFilterMode = "all" | "overdue" | "today" | "week" | "nodate";
export type PriorityFilterMode = "all" | "4" | "3" | "2" | "1" | "0";

export interface ViewDisplaySettings {
  layout?: LayoutMode;
  groupMode?: GroupMode;
  swimlaneMode?: SwimlaneMode;
  sortMode?: SortMode;
  sortAsc?: boolean;
  secondarySortMode?: SortMode;
  secondarySortAsc?: boolean;
  dateFilter?: DateFilterMode;
  priorityFilter?: PriorityFilterMode;
  calSubView?: CalendarSubView;
  visibleProperties?: string[];
  showCompleted?: boolean;
  showUnassignedColumn?: boolean;
  showFutureRecurrences?: boolean;
  calCompactEmptyDays?: boolean;
}

export const BUILTIN_VISIBLE_PROPERTIES: Array<{ key: string; label: string }> = [
  { key: "date", label: "Date" },
  { key: "recurrence", label: "Recurrence" },
  { key: "priority", label: "Priority" },
  { key: "status", label: "Status" },
  { key: "project", label: "Project" },
  { key: "section", label: "Section" },
  { key: "tags", label: "Tags" },
  { key: "subtasks", label: "Subtasks" },
];

export type FilterField =
  | "title"
  | "status"
  | "project"
  | "type"
  | "priority"
  | "dueDate"
  | "recurrence"
  | "tags"
  | "subtasks"
  | "yaml";

export type FilterOperator =
  | "is"
  | "is_not"
  | "contains"
  | "not_contains"
  | "starts_with"
  | "ends_with"
  | "gte"
  | "lte"
  | "gt"
  | "lt"
  | "has_priority"
  | "no_priority"
  | "overdue"
  | "today"
  | "next_7_days"
  | "has_date"
  | "no_date"
  | "before"
  | "after"
  | "on_or_before"
  | "on_or_after"
  | "within_days"
  | "is_recurring"
  | "not_recurring"
  | "includes"
  | "excludes"
  | "contains_any"
  | "contains_all"
  | "has_any"
  | "has_none"
  | "has_open"
  | "exists"
  | "not_exists";

export interface FilterRule {
  field: FilterField;
  operator: FilterOperator;
  value?: string;
  yamlKey?: string;
}

export interface SavedFilter {
  id: string;
  name: string;
  matchMode: "all" | "any";
  rules: FilterRule[];
  favorite?: boolean;
  icon?: string;
  color?: string;
  defaultLayout?: LayoutMode;
  defaultGroupMode?: GroupMode;
  defaultSwimlaneMode?: SwimlaneMode;
  defaultSortMode?: SortMode;
  defaultSecondarySortMode?: SortMode;
}

export const DEFAULT_SAVED_FILTERS: SavedFilter[] = [
  {
    id: "flt-all-projects",
    name: "All Projects",
    matchMode: "all",
    rules: [{ field: "project", operator: "is_not", value: "Inbox" }],
    favorite: false,
    defaultGroupMode: "project",
  },
  {
    id: "flt-no-date",
    name: "No Date",
    matchMode: "all",
    rules: [{ field: "dueDate", operator: "no_date" }],
    favorite: false,
  },
  {
    id: "flt-no-date-or-prio",
    name: "No Date or Priority",
    matchMode: "all",
    rules: [
      { field: "dueDate", operator: "no_date" },
      { field: "priority", operator: "no_priority" },
    ],
    favorite: false,
  },
  {
    id: "flt-prio-and-date",
    name: "Priority & Date",
    matchMode: "all",
    rules: [
      { field: "priority", operator: "has_priority" },
      { field: "dueDate", operator: "has_date" },
    ],
    favorite: false,
    defaultGroupMode: "priority",
  },
  {
    id: "flt-prio-no-date",
    name: "Priority & No Date",
    matchMode: "all",
    rules: [
      { field: "priority", operator: "has_priority" },
      { field: "dueDate", operator: "no_date" },
    ],
    favorite: false,
    defaultGroupMode: "priority",
  },
  {
    id: "flt-date-no-prio",
    name: "Date No Priority",
    matchMode: "all",
    rules: [
      { field: "dueDate", operator: "has_date" },
      { field: "priority", operator: "no_priority" },
    ],
    favorite: false,
  },
  {
    id: "flt-recurring",
    name: "Recurring",
    matchMode: "all",
    rules: [{ field: "recurrence", operator: "is_recurring" }],
    favorite: false,
    defaultSortMode: "dueDate",
  },
];

export type AiProvider = "gemini" | "openai" | "anthropic";

export const DEFAULT_AI_MODELS: Record<AiProvider, string> = {
  gemini: "gemini-2.5-flash",
  openai: "gpt-4o-mini",
  anthropic: "claude-3-5-haiku-latest",
};

export interface PickerPreferences {
  priorities: PriorityLevel[];
  excludedProjects: string[];
  todayOnly: boolean;
  excludeRecurring: boolean;
}

export type PomodoroPhase = "work" | "shortBreak" | "longBreak";

export type PomodoroFaceId = "concentric" | "chronograph" | "compass" | "orbital" | "halo";

export const POMODORO_FACE_OPTIONS: Array<{ id: PomodoroFaceId; label: string }> = [
  { id: "concentric", label: "Concentric Rings" },
  { id: "chronograph", label: "Radial Chronograph" },
  { id: "compass", label: "Dual-Arc Compass" },
  { id: "orbital", label: "Minimal Orbital" },
  { id: "halo", label: "Halo Ring" },
];

export interface PomodoroSettings {
  workMinutes: number;
  shortBreakMinutes: number;
  longBreakMinutes: number;
  intervalsBeforeLongBreak: number;
  dailyGoal: number;
  autoStartBreak: boolean;
  autoStartWork: boolean;
  soundEnabled: boolean;
  soundVolume: number;
  timerFace: PomodoroFaceId;
  focusColor: string;
  breakColor: string;
  longBreakColor: string;
}

export const DEFAULT_POMODORO_SETTINGS: PomodoroSettings = {
  workMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  intervalsBeforeLongBreak: 4,
  dailyGoal: 10,
  autoStartBreak: false,
  autoStartWork: false,
  soundEnabled: true,
  soundVolume: 0.6,
  timerFace: "concentric",
  focusColor: "#f43f5e",
  breakColor: "#10b981",
  longBreakColor: "#3b82f6",
};

export interface PomodoroSessionEntry {
  id: string;
  date: string; // YYYY-MM-DD
  startedAt: number; // epoch ms
  durationSec: number;
  phase: "work" | "break";
  skipped: boolean;
  taskTitle?: string;
  projectName?: string;
  tags?: string[];
}

export interface PureTasksSettings {
  tasksFolder: string;
  templatesFolder: string;
  activeFolder: string;
  enableShoppingModule: boolean;
  shoppingFolder: string;
  shoppingRemindersListName: string;
  enablePomodoroModule: boolean;
  pomodoro: PomodoroSettings;
  pomodoroLog: PomodoroSessionEntry[];
  includeProjectTodoFolders: boolean;
  remindersSyncScript: string;
  remindersListName: string;
  showCompleted: boolean;
  showUnassignedColumn: boolean;
  autoTitleCase: boolean;
  showTodayEmptyArt: boolean;
  includeVaultTags?: boolean;
  theme: PureThemeId;
  accentColor: string;
  monochromeSidebar: boolean;
  sidebarCollapsed: boolean;
  sidebarIconOnly?: boolean;
  sidebarWidth?: number;
  projectStyles: Record<string, ProjectStyle>;
  projectSections?: Record<string, string[]>;
  migratedTypeToSection?: boolean;
  priorityColors: Record<PriorityLevel, string>;
  dateColors: DateColors;
  moduleColors?: Partial<ModuleColors>;
  storeColors?: Record<string, string>;
  pantryRailWidth?: number;
  pantryRailCollapsed?: boolean;
  calRailWidth?: number;
  calRailCollapsed?: boolean;
  pantryRailColor?: string;
  surfaces: SurfaceSettings;
  wheelPalette: WheelPaletteId;
  pickerPrefs?: PickerPreferences;
  visibleProperties: string[];
  visiblePropertiesMigrated?: boolean;
  boardColWidth?: number;
  boardStretchToFill?: boolean;
  viewSettings?: Record<string, ViewDisplaySettings>;
  savedFilters: SavedFilter[];
  favoriteTags: string[];
  favoriteProjects: string[];
  aiProvider: AiProvider;
  aiApiKey: string;
  aiModel: string;
  aiSkills?: PureAiSkill[];
}

export const DEFAULT_SETTINGS: PureTasksSettings = {
  tasksFolder: "Pure Tasks",
  templatesFolder: "Pure Tasks/Templates",
  activeFolder: "Pure Tasks/Active",
  enableShoppingModule: true,
  shoppingFolder: "Pure Tasks/Shopping",
  shoppingRemindersListName: "Shopping",
  enablePomodoroModule: true,
  pomodoro: { ...DEFAULT_POMODORO_SETTINGS },
  pomodoroLog: [],
  includeProjectTodoFolders: true,
  remindersSyncScript: "/Users/Steve/GitHub/PureTasks/sync/sync_today_to_reminders.py",
  remindersListName: "Pure Tasks",
  showCompleted: false,
  showUnassignedColumn: true,
  autoTitleCase: true,
  showTodayEmptyArt: true,
  includeVaultTags: false,
  theme: "moonstone",
  accentColor: "#3f4a5a",
  monochromeSidebar: true,
  sidebarCollapsed: false,
  sidebarIconOnly: false,
  projectStyles: {},
  projectSections: {},
  migratedTypeToSection: false,
  priorityColors: { ...DEFAULT_PRIORITY_COLORS },
  dateColors: { ...DEFAULT_DATE_COLORS },
  moduleColors: { ...DEFAULT_MODULE_COLORS },
  storeColors: {},
  pantryRailCollapsed: false,
  calRailCollapsed: false,
  pantryRailColor: "",
  surfaces: { ...DEFAULT_SURFACES },
  wheelPalette: "decide",
  visibleProperties: ["date", "subtasks"],
  visiblePropertiesMigrated: true,
  boardColWidth: 280,
  boardStretchToFill: false,
  viewSettings: {},
  savedFilters: DEFAULT_SAVED_FILTERS.map((f) => ({ ...f, rules: f.rules.map((r) => ({ ...r })) })),
  favoriteTags: [],
  favoriteProjects: [],
  aiProvider: "gemini",
  aiApiKey: "",
  aiModel: DEFAULT_AI_MODELS.gemini,
};

export type ViewFilter =
  | { kind: "smart"; smart: SmartViewType }
  | { kind: "project"; folderPath: string; name: string }
  | { kind: "filtersHome" }
  | { kind: "savedFilter"; filterId: string }
  | { kind: "tag"; tag: string }
  | { kind: "templates" }
  | { kind: "dashboard" }
  | { kind: "completedDrilldown"; scope: "today" | "week" | "month" | "year" | "streak"; label: string }
  | { kind: "shopping" }
  | { kind: "active"; filePath: string; name: string };
