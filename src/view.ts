import { ItemView, Menu, Modal, Notice, Platform, TFile, WorkspaceLeaf, setIcon } from "obsidian";
import type PureTasksPlugin from "./main";
import {
  BUILTIN_VISIBLE_PROPERTIES,
  CalendarSubView,
  CompletionLogEntry,
  DEFAULT_DATE_COLORS,
  DEFAULT_MODULE_COLORS,
  DEFAULT_PRIORITY_COLORS,
  DEFAULT_SURFACES,
  DateFilterMode,
  GroupMode,
  LayoutMode,
  ModuleColorKey,
  PRIORITY_LABELS,
  PriorityFilterMode,
  PriorityLevel,
  PureActiveChecklist,
  PureProject,
  PureTask,
  PureTemplate,
  STATUS_COLORS,
  SavedFilter,
  SORT_MODE_OPTIONS,
  SortMode,
  SwimlaneMode,
  TASK_STATUSES,
  TaskStatus,
  ViewDisplaySettings,
  ViewFilter,
} from "./types";
import { TODAY_EMPTY_ART_DATA_URL } from "./todayEmptyArt";
import {
  addChecklistItem,
  clearSectionInProject,
  cloneTaskNote,
  convertProjectToTemplate,
  convertSectionToProject,
  convertSectionToTemplate,
  createOrMergeTaskNote,
  createProjectFolder,
  createTemplateFile,
  deleteTask,
  discardActiveChecklist,
  loadVaultData,
  moveProjectToColumn,
  moveSectionToProject,
  moveTask,
  readCompletionHistory,
  renameProjectFolder,
  renameSectionInProject,
  reopenTaskNote,
  runTemplate,
  toggleSubtask,
  toggleTaskComplete,
  updateTaskDue,
  updateTaskPriority,
  updateTaskSchedule,
  updateTaskStatus,
  updateTaskTags,
  updateTaskType,
} from "./parser";
import { attachTaskSuggest } from "./taskSuggest";
import { addDays, formatDateISO, normalizeRecurrenceLabel, parseDateISO, parseQuickAdd, projectFutureOccurrences, QuickAddTokenKind, todayISO } from "./recurrence";
import { isAiEnabled } from "./ai";
import { AiFilterPromptModal, BrainDumpModal } from "./aiModals";
import { describeFilter, evaluateFilter } from "./filters";
import { FilterEditorModal } from "./filterModal";
import { ProjectStyleModal } from "./projectStyleModal";
import {
  createProjectEntry,
  getAllVaultTags,
  openProjectTypePopover,
  openTagsPopover,
} from "./quickAddModal";
import { RandomTaskPickerModal } from "./randomPickerModal";
import { PureSearchModal, RecentViewEntry } from "./searchModal";
import { openDatePopover, TaskDetailModal } from "./taskDetailModal";
import { ShoppingData, clearCompletedInStore, loadShoppingData } from "./shopping";
import { ShoppingAiModal } from "./shoppingAiModal";
import {
  DEFAULT_STORE_COLOR_PALETTE,
  ShoppingGroupMode,
  ShoppingLayoutMode,
  ShoppingPropKey,
  ShoppingSortMode,
  ShoppingViewState,
  createInitialShoppingState,
  openShoppingManagerModal,
  renderShoppingWorkspace,
} from "./shoppingView";
import { formatPomodoroTime } from "./pomodoroEngine";
import {
  createInitialPomodoroDashboardState,
  PomodoroDashboardState,
  renderDashboardPomodoroTiles,
} from "./pomodoroView";

export const VIEW_TYPE_PURE_TASKS = "pure-tasks-view";

type TableSortKey = "title" | "project" | "section" | "status" | "dueDate" | "priority";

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

interface CapacitorStatusBarPlugin {
  hide?: () => Promise<void> | void;
  show?: () => Promise<void> | void;
}

interface CapacitorWindow extends Window {
  Capacitor?: {
    Plugins?: {
      StatusBar?: CapacitorStatusBarPlugin;
    };
  };
}

export function setNativeStatusBarHidden(hidden: boolean): void {
  const capWin: CapacitorWindow = window;
  const statusBar = capWin.Capacitor?.Plugins?.StatusBar;
  if (!statusBar) return;
  try {
    const result = hidden ? statusBar.hide?.() : statusBar.show?.();
    if (result && typeof result.catch === "function") {
      void result.catch(() => {});
    }
  } catch {
    // Ignore when native StatusBar control is unavailable on this platform
  }
}

export class PureTasksView extends ItemView {
  plugin: PureTasksPlugin;
  private tasks: PureTask[] = [];
  private projects: PureProject[] = [];
  private templates: PureTemplate[] = [];
  private activeChecklists: PureActiveChecklist[] = [];
  private completionHistory: CompletionLogEntry[] = [];
  private shoppingData: ShoppingData = {
    stores: [],
    catalog: [],
    departments: [],
    excludedUsuals: [],
    dismissedRestock: [],
    history: [],
    dueSuggestions: [],
    totalOpen: 0,
    totalCompleted: 0,
  };
  private shoppingState: ShoppingViewState = createInitialShoppingState();
  private pomodoroDashState: PomodoroDashboardState = createInitialPomodoroDashboardState();
  private pomodoroChromeUnsub: (() => void) | null = null;
  private pendingScrollToFocus = false;

  private filter: ViewFilter = { kind: "smart", smart: "today" };
  private layout: LayoutMode = "list";
  private sortMode: SortMode = "default";
  private sortAsc = true;
  private secondarySortMode: SortMode = "default";
  private secondarySortAsc = true;
  private groupMode: GroupMode = "default";
  private swimlaneMode: SwimlaneMode = "none";
  private dateFilter: DateFilterMode = "all";
  private priorityFilter: PriorityFilterMode = "all";
  private visibleProperties: string[] = ["date", "subtasks"];
  private showCompleted = false;
  private showUnassignedColumn = true;
  private showFutureRecurrences = false;
  private calCompactEmptyDays = false;
  private calExpandedEmptyDates = new Set<string>();
  private projectedParentMap = new WeakMap<PureTask, PureTask>();
  private viewMenuOpen = false;
  private viewAdvancedOpen = false;
  private propsDropdownOpen = false;
  private immersiveMode = false;
  private viewAdvancedTab: "appearance" | "colors" | "modules" = "appearance";
  private searchQuery = "";
  private searchShowCompleted = false;
  private recentViews: RecentViewEntry[] = [];
  private keydownHandler: ((e: KeyboardEvent) => void) | null = null;
  private bodyThemeObserver: MutationObserver | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private isCompactViewport = false;
  private isCalRailOverlay = false;
  private sidebarOpenMobile = false;
  private calRailOpenOverlay = false;
  private projectsCollapsed = false;
  private checklistsCollapsed = false;
  private resultCountEl: HTMLElement | null = null;
  private activeSwipeClose: (() => void) | null = null;

  // Multi-select & bulk edit state
  private selectMode = false;
  private shiftSelectHeld = false;
  private selectedTaskIds = new Set<string>();
  private lastSelectedTaskId: string | null = null;
  private lastRenderedTaskIds: string[] = [];

  // Subtask expand/collapse state keyed by task.id
  private expandedSubtasks = new Set<string>();
  // Collapsible section state keyed by view + section label
  private collapsedSections = new Set<string>();

  // Brief completion grace period so checked tasks show feedback and don't shift rows mid-click
  private static readonly COMPLETION_FADE_DELAY_MS = 520;
  private static readonly COMPLETION_COMMIT_DELAY_MS = 700;
  private pendingCompletions = new Map<
    string,
    { task: PureTask; rowEl: HTMLElement; checkEl: HTMLButtonElement; showCheckIcon: boolean }
  >();
  private pendingFadeTimer: number | null = null;
  private pendingCommitTimer: number | null = null;
  private pendingFadeActive = false;

  // Unified sticky top Add Drawer state (rapid entry for Task / Project / Template)
  private addDrawerOpen = false;
  private addDrawerMode: "task" | "project" | "template" = "task";
  private addDrawerProjectFolder = "";
  private addDrawerSection = "";
  private addDrawerDueDate: string | null = null;
  private addDrawerDueTime: string | null = null;
  private addDrawerRecurrence: string | null = null;
  private addDrawerPriority: PriorityLevel | null = null;
  private addDrawerStatus: TaskStatus | null = null;
  private addDrawerTags: string[] = [];
  private addDrawerNotesOpen = false;
  private addDrawerStatusMsg = "";
  private addDrawerFocusRequested = false;

  // Calendar state
  private calSubView: CalendarSubView = "month";
  private calYear = new Date().getFullYear();
  private calMonth = new Date().getMonth();
  private calAnchorDate = todayISO();
  private calSelectedDate = todayISO();
  private calMiniYear = new Date().getFullYear();
  private calMiniMonth = new Date().getMonth();
  private calUnscheduledOpen = false;
  private calMonthScrollAnchorISO: string | null = null;
  private calRailSlotEl: HTMLElement | null = null;

  // Dashboard state
  private dashPeriod: "day" | "week" | "month" | "year" = "week";

  // Table sort state
  private tableSortKey: TableSortKey = "dueDate";
  private tableSortAsc = true;

  constructor(leaf: WorkspaceLeaf, plugin: PureTasksPlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return VIEW_TYPE_PURE_TASKS;
  }

  getDisplayText(): string {
    return "Pure Tasks";
  }

  getIcon(): string {
    return "check-circle-2";
  }

  async onOpen(): Promise<void> {
    this.keydownHandler = (e: KeyboardEvent) => {
      if (e.key === "Escape" && this.calRailOpenOverlay) {
        this.calRailOpenOverlay = false;
        this.render();
        return;
      }
      if (e.key === "Escape" && this.sidebarOpenMobile) {
        this.sidebarOpenMobile = false;
        this.render();
        return;
      }
      if (e.key === "Escape" && this.viewMenuOpen) {
        this.viewMenuOpen = false;
        this.render();
        return;
      }
      if (e.key === "Escape" && this.addDrawerOpen) {
        this.closeAddDrawer();
        return;
      }
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (this.app.workspace.getActiveViewOfType(PureTasksView) !== this) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      this.openSearchModal();
    };
    document.addEventListener("keydown", this.keydownHandler);
    this.registerDomEvent(document, "pointerdown", (e: PointerEvent) => {
      if (!this.viewMenuOpen) return;
      const target = e.target as HTMLElement | null;
      if (target && target.closest(".pt-view-wrap")) return;
      this.viewMenuOpen = false;
      this.render();
    });
    const finishShiftHoldSelect = () => {
      if (!this.shiftSelectHeld) return;
      this.shiftSelectHeld = false;
      if (this.filter.kind === "shopping") {
        if (
          this.shoppingState.selectedIds.size > 0 ||
          this.shoppingState.selectedPantryTitles.size > 0
        ) {
          this.shoppingState.selectMode = true;
          this.render();
        }
      } else if (this.selectedTaskIds.size > 0) {
        this.selectMode = true;
        this.render();
      }
    };
    this.registerDomEvent(window, "keyup", (e: KeyboardEvent) => {
      if (e.key === "Shift") finishShiftHoldSelect();
    });
    this.registerDomEvent(window, "blur", finishShiftHoldSelect);
    // Prevent Obsidian Mobile's workspace horizontal swipe gesture from opening
    // the left/right sidebars while swiping task rows or scrolling boards in Pure Tasks.
    const stopMobileDrawerSwipe = (e: TouchEvent) => {
      if (!Platform.isMobile && !document.body.classList.contains("is-mobile")) return;
      e.stopPropagation();
    };
    this.registerDomEvent(this.contentEl, "touchstart", stopMobileDrawerSwipe, { passive: true });
    this.registerDomEvent(this.contentEl, "touchmove", stopMobileDrawerSwipe, { passive: true });
    this.registerDomEvent(this.contentEl, "touchend", stopMobileDrawerSwipe, { passive: true });
    this.registerDomEvent(this.contentEl, "touchcancel", stopMobileDrawerSwipe, { passive: true });
    let lastBodyDark = document.body.classList.contains("theme-dark");
    this.bodyThemeObserver = new MutationObserver(() => {
      const nowDark = document.body.classList.contains("theme-dark");
      if (nowDark !== lastBodyDark) {
        lastBodyDark = nowDark;
        this.render();
      }
    });
    this.bodyThemeObserver.observe(document.body, {
      attributes: true,
      attributeFilter: ["class"],
    });
    this.isCompactViewport = this.computeIsCompact();
    this.isCalRailOverlay = this.computeIsCalRailOverlay();
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver((entries) => {
        const width = entries[0]?.contentRect?.width ?? this.contentEl.clientWidth;
        if (!width) return;
        const nextCompact = width <= 780;
        const nextCalOverlay = width <= 1040;
        if (nextCompact !== this.isCompactViewport || nextCalOverlay !== this.isCalRailOverlay) {
          this.isCompactViewport = nextCompact;
          this.isCalRailOverlay = nextCalOverlay;
          this.sidebarOpenMobile = false;
          this.calRailOpenOverlay = false;
          this.render();
        }
      });
      this.resizeObserver.observe(this.contentEl);
    }
    this.applyViewSettingsForCurrentFilter();
    await this.refresh();
  }

  private computeIsCompact(): boolean {
    const w = this.contentEl.clientWidth;
    return w > 0 ? w <= 780 : window.innerWidth <= 780;
  }

  private computeIsCalRailOverlay(): boolean {
    const w = this.contentEl.clientWidth;
    return w > 0 ? w <= 1040 : window.innerWidth <= 1040;
  }

  public setImmersiveMode(enabled: boolean): void {
    const changed = this.immersiveMode !== enabled;
    this.immersiveMode = enabled;
    document.body.toggleClass("pt-immersive-mode", enabled);
    this.contentEl.toggleClass("is-immersive", enabled);
    if (changed) {
      setNativeStatusBarHidden(enabled);
    }
  }

  public toggleImmersiveMode(): void {
    this.setImmersiveMode(!this.immersiveMode);
    this.render();
  }

  onClose(): Promise<void> {
    this.setImmersiveMode(false);
    void this.flushPendingCompletions(false);
    this.closeColumnMenu();
    this.pomodoroChromeUnsub?.();
    this.pomodoroChromeUnsub = null;
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    if (this.bodyThemeObserver) {
      this.bodyThemeObserver.disconnect();
      this.bodyThemeObserver = null;
    }
    if (this.keydownHandler) {
      document.removeEventListener("keydown", this.keydownHandler);
      this.keydownHandler = null;
    }
    return Promise.resolve();
  }

  getLoadedTasks(): PureTask[] {
    return this.tasks;
  }

  getLoadedProjects(): PureProject[] {
    return this.projects;
  }

  openTaskFromPopover(task: PureTask): void {
    this.openTaskEditor(task);
  }

  private getViewSettingsKey(filter: ViewFilter = this.filter): string | null {
    if (filter.kind === "smart") return `smart:${filter.smart}`;
    if (filter.kind === "project") return `project:${filter.folderPath}`;
    if (filter.kind === "savedFilter") return `savedFilter:${filter.filterId}`;
    if (filter.kind === "tag") return `tag:${filter.tag.toLowerCase()}`;
    if (filter.kind === "active") return `active:${filter.filePath}`;
    if (filter.kind === "completedDrilldown") return `completedDrilldown:${filter.scope}`;
    return null;
  }

  private isUpcomingFilter(filter: ViewFilter = this.filter): boolean {
    return filter.kind === "smart" && filter.smart === "scheduled";
  }

  private getDefaultViewSettings(filter: ViewFilter = this.filter): Required<ViewDisplaySettings> {
    const base: Required<ViewDisplaySettings> = {
      layout: "list",
      groupMode: "default",
      swimlaneMode: "none",
      sortMode: "default",
      sortAsc: true,
      secondarySortMode: "default",
      secondarySortAsc: true,
      dateFilter: "all",
      priorityFilter: "all",
      calSubView: "month",
      visibleProperties: [...(this.plugin.settings.visibleProperties || ["date", "subtasks"])],
      showCompleted: Boolean(this.plugin.settings.showCompleted),
      showUnassignedColumn: this.plugin.settings.showUnassignedColumn !== false,
      showFutureRecurrences: false,
      calCompactEmptyDays: false,
    };
    if (this.isUpcomingFilter(filter)) {
      base.groupMode = "dueDate";
      base.sortMode = "dueDate";
      base.sortAsc = true;
      return base;
    }
    if (filter.kind === "savedFilter") {
      const sf = (this.plugin.settings.savedFilters || []).find((f) => f.id === filter.filterId);
      if (sf) {
        if (sf.defaultLayout) base.layout = sf.defaultLayout;
        if (sf.defaultGroupMode) base.groupMode = sf.defaultGroupMode;
        if (sf.defaultSwimlaneMode) base.swimlaneMode = sf.defaultSwimlaneMode;
        if (sf.defaultSortMode) base.sortMode = sf.defaultSortMode;
        if (sf.defaultSecondarySortMode) base.secondarySortMode = sf.defaultSecondarySortMode;
      }
    }
    return base;
  }

  private applyViewSettingsForCurrentFilter(): void {
    const defaults = this.getDefaultViewSettings(this.filter);
    const key = this.getViewSettingsKey(this.filter);
    const saved = key ? this.plugin.settings.viewSettings?.[key] : undefined;

    this.layout = saved?.layout ?? defaults.layout;
    this.swimlaneMode = saved?.swimlaneMode ?? defaults.swimlaneMode;
    this.dateFilter = saved?.dateFilter ?? defaults.dateFilter;
    this.priorityFilter = saved?.priorityFilter ?? defaults.priorityFilter;
    this.calSubView = saved?.calSubView ?? defaults.calSubView;
    this.visibleProperties = Array.isArray(saved?.visibleProperties)
      ? [...saved.visibleProperties]
      : [...defaults.visibleProperties];
    this.showCompleted = saved?.showCompleted ?? defaults.showCompleted;
    this.showUnassignedColumn = saved?.showUnassignedColumn ?? defaults.showUnassignedColumn;
    this.showFutureRecurrences = saved?.showFutureRecurrences ?? defaults.showFutureRecurrences;
    this.calCompactEmptyDays = saved?.calCompactEmptyDays ?? defaults.calCompactEmptyDays;
    this.calExpandedEmptyDates.clear();

    this.groupMode = saved?.groupMode ?? defaults.groupMode;
    this.sortMode = saved?.sortMode ?? defaults.sortMode;
    this.sortAsc = saved?.sortAsc ?? defaults.sortAsc;
    this.secondarySortMode = saved?.secondarySortMode ?? defaults.secondarySortMode;
    this.secondarySortAsc = saved?.secondarySortAsc ?? defaults.secondarySortAsc;
  }

  private persistCurrentViewSettings(): void {
    const key = this.getViewSettingsKey(this.filter);
    if (!key) return;
    if (!this.plugin.settings.viewSettings) {
      this.plugin.settings.viewSettings = {};
    }
    this.plugin.settings.viewSettings[key] = {
      layout: this.layout,
      groupMode: this.groupMode,
      swimlaneMode: this.swimlaneMode,
      sortMode: this.sortMode,
      sortAsc: this.sortAsc,
      secondarySortMode: this.secondarySortMode,
      secondarySortAsc: this.secondarySortAsc,
      dateFilter: this.dateFilter,
      priorityFilter: this.priorityFilter,
      calSubView: this.calSubView,
      visibleProperties: [...this.visibleProperties],
      showCompleted: this.showCompleted,
      showUnassignedColumn: this.showUnassignedColumn,
      showFutureRecurrences: this.showFutureRecurrences,
      calCompactEmptyDays: this.calCompactEmptyDays,
    };
    void this.plugin.saveSettingsQuiet();
  }

  private setFilter(nextFilter: ViewFilter): void {
    if (this.pendingCompletions.size > 0) {
      void this.flushPendingCompletions(true);
    }
    this.filter = nextFilter;
    this.applyViewSettingsForCurrentFilter();
  }

  private clearPendingCompletionTimers(): void {
    if (this.pendingFadeTimer !== null) {
      window.clearTimeout(this.pendingFadeTimer);
      this.pendingFadeTimer = null;
    }
    if (this.pendingCommitTimer !== null) {
      window.clearTimeout(this.pendingCommitTimer);
      this.pendingCommitTimer = null;
    }
    this.pendingFadeActive = false;
  }

  private schedulePendingCompletionCommit(): void {
    this.clearPendingCompletionTimers();
    this.pendingFadeTimer = window.setTimeout(() => {
      this.pendingFadeTimer = null;
      this.pendingFadeActive = true;
      for (const entry of this.pendingCompletions.values()) {
        if (!this.showCompleted || Boolean(entry.task.recurrence)) {
          entry.rowEl.addClass("is-completing-out");
        }
      }
    }, PureTasksView.COMPLETION_FADE_DELAY_MS);

    this.pendingCommitTimer = window.setTimeout(() => {
      this.pendingCommitTimer = null;
      void this.flushPendingCompletions(true);
    }, PureTasksView.COMPLETION_COMMIT_DELAY_MS);
  }

  private async flushPendingCompletions(shouldRefresh: boolean): Promise<void> {
    this.clearPendingCompletionTimers();
    if (this.pendingCompletions.size === 0) return;
    const entries = Array.from(this.pendingCompletions.values());
    this.pendingCompletions.clear();
    for (const entry of entries) {
      await toggleTaskComplete(this.app, entry.task, this.plugin.settings.tasksFolder);
    }
    if (shouldRefresh) {
      await this.refresh();
    }
  }

  private async handleTaskCheckClick(
    task: PureTask,
    rowEl: HTMLElement,
    checkEl: HTMLButtonElement,
    showCheckIcon: boolean
  ): Promise<void> {
    // Unchecking an already-completed task or prompting for open subtasks executes immediately
    const needsSubtaskPrompt =
      task.isYamlNote &&
      !task.completed &&
      !task.recurrence &&
      task.subtasks.some((s) => !s.completed);
    if (task.completed || needsSubtaskPrompt) {
      await toggleTaskComplete(this.app, task, this.plugin.settings.tasksFolder);
      await this.refresh();
      return;
    }

    // Clicking again during the brief grace period cancels the completion (accidental-click undo)
    if (this.pendingCompletions.has(task.id)) {
      this.pendingCompletions.delete(task.id);
      checkEl.removeClass("is-checked");
      checkEl.removeClass("is-popping");
      if (showCheckIcon) checkEl.empty();
      rowEl.removeClass("is-done");
      rowEl.removeClass("is-completing");
      rowEl.removeClass("is-completing-out");
      if (this.pendingCompletions.size === 0) {
        this.clearPendingCompletionTimers();
      }
      return;
    }

    // If a fade-out was already underway, keep existing checked rows steady while the user clicks more
    if (this.pendingFadeActive) {
      this.pendingFadeActive = false;
      for (const entry of this.pendingCompletions.values()) {
        entry.rowEl.removeClass("is-completing-out");
      }
    }

    this.pendingCompletions.set(task.id, { task, rowEl, checkEl, showCheckIcon });
    checkEl.addClass("is-checked");
    checkEl.addClass("is-popping");
    if (showCheckIcon) {
      checkEl.empty();
      setIcon(checkEl, "check");
    }
    rowEl.addClass("is-done");
    rowEl.addClass("is-completing");
    this.schedulePendingCompletionCommit();
  }

  openDashboardView(scrollToFocus = false): void {
    this.setFilter({ kind: "dashboard" });
    this.pendingScrollToFocus = scrollToFocus;
    this.sidebarOpenMobile = false;
    this.render();
  }

  openSearchModal(): void {
    new PureSearchModal(this.app, this.plugin, {
      tasks: this.tasks,
      projects: this.projects,
      templates: this.templates,
      savedFilters: this.plugin.settings.savedFilters || [],
      recentViews: this.recentViews,
      onNavigate: (nextFilter) => {
        this.setFilter(nextFilter);
        this.sidebarOpenMobile = false;
        this.render();
      },
      onSetLayout: (nextLayout) => {
        this.layout = nextLayout;
        this.persistCurrentViewSettings();
        this.render();
      },
      onOpenTask: (task) => {
        this.openTaskEditor(task);
      },
      onQuickAdd: () => {
        this.openAddDrawer("task");
      },
      onOpenRandomPicker: () => {
        this.openRandomPickerModal();
      },
      onRefresh: async () => {
        await this.refresh();
      },
    }).open();
  }

  openRandomPickerModal(): void {
    new RandomTaskPickerModal(this.app, this.plugin, {
      tasks: this.tasks,
      projects: this.projects,
      onOpenTask: (task) => {
        this.openTaskEditor(task);
      },
      onRefresh: async () => {
        await this.refresh();
      },
    }).open();
  }

  private recordRecentView(): void {
    let entry: RecentViewEntry | null = null;
    if (this.filter.kind === "smart") {
      const meta: Record<string, { label: string; icon: string }> = {
        inbox: { label: "Inbox", icon: "inbox" },
        today: { label: "Today", icon: "calendar-check-2" },
        scheduled: { label: "Upcoming", icon: "calendar-days" },
        all: { label: "All Tasks", icon: "layers" },
      };
      const m = meta[this.filter.smart];
      if (m) {
        entry = {
          key: `smart::${this.filter.smart}`,
          label: m.label,
          icon: m.icon,
          category: "Smart View",
          filter: { ...this.filter },
        };
      }
    } else if (this.filter.kind === "project") {
      const p = this.projects.find((x) => x.folderPath === (this.filter as { folderPath: string }).folderPath);
      entry = {
        key: `project::${this.filter.folderPath}`,
        label: this.filter.name,
        icon: p?.icon || "hash",
        category: "Projects",
        filter: { ...this.filter },
      };
    } else if (this.filter.kind === "savedFilter") {
      const f = (this.plugin.settings.savedFilters || []).find(
        (x) => x.id === (this.filter as { filterId: string }).filterId
      );
      if (f) {
        entry = {
          key: `filter::${f.id}`,
          label: f.name,
          icon: f.icon || "droplet",
          category: "Saved Filter",
          filter: { ...this.filter },
        };
      }
    } else if (this.filter.kind === "tag") {
      entry = {
        key: `tag::${this.filter.tag}`,
        label: this.filter.tag,
        icon: "tag",
        category: "Tag",
        filter: { ...this.filter },
      };
    } else if (this.filter.kind === "dashboard") {
      entry = {
        key: "dashboard",
        label: "Dashboard",
        icon: "bar-chart-2",
        category: "View",
        filter: { kind: "dashboard" },
      };
    }
    if (!entry) return;
    const entryKey = entry.key;
    this.recentViews = [entry, ...this.recentViews.filter((x) => x.key !== entryKey)].slice(0, 6);
  }

  public remapActiveFilterFolder(oldFolderPath: string, newFolderPath: string): void {
    if (this.filter.kind !== "project") return;
    const clean = (p: string) => p.trim().replace(/^\/+|\/+$/g, "");
    const cur = clean(this.filter.folderPath);
    const oldP = clean(oldFolderPath);
    const newP = clean(newFolderPath);
    if (!cur || !oldP) return;
    if (cur.toLowerCase() === oldP.toLowerCase()) {
      const nextName = newP.split("/").pop() || this.filter.name;
      this.filter = { kind: "project", folderPath: newP, name: nextName };
    } else if (cur.toLowerCase().startsWith(`${oldP.toLowerCase()}/`)) {
      this.filter = {
        kind: "project",
        folderPath: `${newP}${cur.slice(oldP.length)}`,
        name: this.filter.name,
      };
    }
  }

  public async openTaskByPath(filePath: string): Promise<void> {
    await this.refresh();
    const task = this.tasks.find((t) => t.filePath === filePath);
    if (!task) return;
    if (task.projectName.toLowerCase() === "inbox") {
      this.setFilter({ kind: "smart", smart: "inbox" });
    } else {
      this.setFilter({ kind: "project", folderPath: task.projectFolder, name: task.projectName });
    }
    this.render();
    this.openTaskEditor(task);
  }

  async refresh(): Promise<void> {
    const data = await loadVaultData(this.app, this.plugin.settings);
    this.tasks = data.tasks;
    this.projects = data.projects;
    this.templates = data.templates;
    this.activeChecklists = data.activeChecklists;
    this.completionHistory = await readCompletionHistory(this.app, this.plugin.settings.tasksFolder);
    if (this.plugin.settings.enableShoppingModule) {
      this.shoppingData = await loadShoppingData(
        this.app,
        this.plugin.settings.tasksFolder,
        this.plugin.settings.shoppingFolder || `${this.plugin.settings.tasksFolder}/Shopping`
      );
    } else {
      this.shoppingData = {
        stores: [],
        catalog: [],
        departments: [],
        excludedUsuals: [],
        dismissedRestock: [],
        history: [],
        dueSuggestions: [],
        totalOpen: 0,
        totalCompleted: 0,
      };
      if (this.filter.kind === "shopping") {
        this.setFilter({ kind: "smart", smart: "today" });
      }
    }
    const validIds = new Set(this.tasks.map((t) => t.id));
    for (const id of Array.from(this.selectedTaskIds)) {
      if (!validIds.has(id)) this.selectedTaskIds.delete(id);
    }
    this.render();
  }

  private getTodayCount(): number {
    const today = todayISO();
    return this.tasks.filter(
      (t) => !t.completed && !t.isActiveChecklist && t.dueDate !== null && t.dueDate <= today
    ).length;
  }

  private getScheduledCount(): number {
    return this.tasks.filter((t) => !t.completed && !t.isActiveChecklist && t.dueDate !== null).length;
  }

  private getAllOpenCount(): number {
    return this.tasks.filter((t) => !t.completed && !t.isActiveChecklist).length;
  }

  private getInboxCount(): number {
    return this.tasks.filter((t) => !t.completed && t.projectName.toLowerCase() === "inbox").length;
  }

  private compareTasksBySort(a: PureTask, b: PureTask, mode: SortMode, asc = true): number {
    const dir = asc ? 1 : -1;
    if (mode === "priority") return (b.priority - a.priority) * dir;
    if (mode === "dueDate") {
      if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate) * dir;
      if (a.dueDate && !b.dueDate) return -1;
      if (!a.dueDate && b.dueDate) return 1;
      return 0;
    }
    if (mode === "title") return a.title.localeCompare(b.title, undefined, { sensitivity: "base" }) * dir;
    if (mode === "status") {
      const ia = TASK_STATUSES.indexOf(a.status);
      const ib = TASK_STATUSES.indexOf(b.status);
      return ((ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib)) * dir;
    }
    if (mode === "project") {
      return a.projectName.localeCompare(b.projectName, undefined, { sensitivity: "base" }) * dir;
    }
    if (mode === "section") {
      if (a.section && b.section) return a.section.localeCompare(b.section, undefined, { sensitivity: "base" }) * dir;
      if (a.section && !b.section) return -1;
      if (!a.section && b.section) return 1;
      return 0;
    }
    if (mode === "tags") {
      const aKey = a.tags.slice().sort((x, y) => x.localeCompare(y)).join(", ");
      const bKey = b.tags.slice().sort((x, y) => x.localeCompare(y)).join(", ");
      if (aKey && bKey) return aKey.localeCompare(bKey, undefined, { sensitivity: "base" }) * dir;
      if (aKey && !bKey) return -1;
      if (!aKey && bKey) return 1;
      return 0;
    }
    if (mode === "recurrence") {
      if (a.recurrence && b.recurrence) {
        return a.recurrence.localeCompare(b.recurrence, undefined, { sensitivity: "base" }) * dir;
      }
      if (a.recurrence && !b.recurrence) return -1;
      if (!a.recurrence && b.recurrence) return 1;
      return 0;
    }
    if (mode === "subtasks") {
      return (b.subtasks.length - a.subtasks.length) * dir;
    }
    if (a.priority !== b.priority) return b.priority - a.priority;
    if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
    if (a.dueDate && !b.dueDate) return -1;
    if (!a.dueDate && b.dueDate) return 1;
    return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
  }

  private getFilteredTasks(): PureTask[] {
    const today = todayISO();
    const weekEnd = formatDateISO(addDays(parseDateISO(today), 7));
    const q = this.searchQuery.trim().toLowerCase();
    const activeSavedFilter =
      this.filter.kind === "savedFilter"
        ? (this.plugin.settings.savedFilters || []).find(
            (f) => f.id === (this.filter as { filterId: string }).filterId
          ) ?? null
        : null;
    const filterHasStatusRule = Boolean(activeSavedFilter?.rules.some((r) => r.field === "status"));
    const showComp =
      this.showCompleted ||
      (Boolean(q) && this.searchShowCompleted) ||
      filterHasStatusRule;

    const list = this.tasks.filter((t) => {
      const isClosed = t.completed || t.status === "Done" || t.status === "Canceled";
      if (!showComp && isClosed && this.filter.kind !== "active") return false;
      if (
        q &&
        !t.title.toLowerCase().includes(q) &&
        !t.section.toLowerCase().includes(q) &&
        !t.projectName.toLowerCase().includes(q) &&
        !t.status.toLowerCase().includes(q) &&
        !t.tags.some((tg) => tg.toLowerCase().includes(q)) &&
        !t.subtasks.some((s) => s.title.toLowerCase().includes(q))
      ) {
        return false;
      }

      // View scope filter
      if (this.filter.kind === "smart") {
        if (t.isActiveChecklist) return false;
        if (this.filter.smart === "today" && !(t.dueDate !== null && t.dueDate <= today)) return false;
        if (this.filter.smart === "scheduled" && t.dueDate === null) return false;
        if (this.filter.smart === "inbox" && t.projectName.toLowerCase() !== "inbox") return false;
      } else if (this.filter.kind === "project") {
        if (t.projectFolder !== this.filter.folderPath) return false;
      } else if (this.filter.kind === "savedFilter") {
        if (!activeSavedFilter || !evaluateFilter(t, activeSavedFilter)) return false;
      } else if (this.filter.kind === "tag") {
        if (t.isActiveChecklist) return false;
        const targetTag = this.filter.tag.toLowerCase();
        if (!t.tags.some((x) => x.toLowerCase() === targetTag)) return false;
      } else if (this.filter.kind === "active") {
        if (t.filePath !== this.filter.filePath) return false;
      } else {
        return false;
      }

      // Popover Date filter
      if (this.dateFilter !== "all" && this.filter.kind !== "active") {
        if (this.dateFilter === "overdue" && !(t.dueDate && t.dueDate < today)) return false;
        if (this.dateFilter === "today" && t.dueDate !== today) return false;
        if (this.dateFilter === "week" && !(t.dueDate && t.dueDate >= today && t.dueDate <= weekEnd)) return false;
        if (this.dateFilter === "nodate" && t.dueDate !== null) return false;
      }

      // Popover Priority filter
      if (this.priorityFilter !== "all" && this.filter.kind !== "active") {
        if (String(t.priority) !== this.priorityFilter) return false;
      }

      return true;
    });

    list.sort((a, b) => {
      if (this.groupMode !== "status" && a.completed !== b.completed) return a.completed ? 1 : -1;
      if (this.filter.kind === "active") return a.lineNumber - b.lineNumber;

      const primary = this.compareTasksBySort(a, b, this.sortMode, this.sortAsc);
      if (primary !== 0) return primary;
      if (this.secondarySortMode !== "default") {
        const sec = this.compareTasksBySort(a, b, this.secondarySortMode, this.secondarySortAsc);
        if (sec !== 0) return sec;
      }
      return this.compareTasksBySort(a, b, "default", true);
    });

    return list;
  }

  private openTaskEditor(task: PureTask, openDatePicker = false): void {
    if (task.isYamlNote) {
      new TaskDetailModal(this.app, this.plugin, task, this.tasks, this.projects, async () => {
        await this.refresh();
      }, openDatePicker).open();
    } else {
      void this.app.workspace.openLinkText(task.filePath, "", false);
    }
  }

  private showPriorityMenu(e: MouseEvent, task: PureTask): void {
    e.stopPropagation();
    if (!task.isYamlNote) return;
    this.closeColumnMenu();

    const trigger = e.currentTarget as HTMLElement | null;
    const isContext = e.type === "contextmenu";
    const rect = !isContext ? trigger?.getBoundingClientRect() : null;
    const pop = document.body.createDiv({ cls: "pt-col-popover pt-prop-popover" });
    const accent = this.plugin.settings.accentColor || "#3f4a5a";
    const pColors = this.plugin.settings.priorityColors || DEFAULT_PRIORITY_COLORS;
    pop.setCssProps({
      "--pt-accent": accent,
      "--pt-col-pop-left": `${Math.round(rect ? rect.left : e.clientX)}px`,
      "--pt-col-pop-top": `${Math.round(rect ? rect.bottom + 6 : e.clientY + 6)}px`,
    });

    const levels: PriorityLevel[] = [4, 3, 2, 1, 0];
    for (const p of levels) {
      const isSelected = task.priority === p;
      const btn = pop.createEl("button", {
        cls: `pt-col-pop-item ${isSelected ? "is-selected" : ""}`,
        attr: { type: "button" },
      });
      const lbl = btn.createSpan({ cls: "pt-col-pop-lbl pt-pop-colored-lbl", text: PRIORITY_LABELS[p] });
      lbl.setCssProps({ "--pt-pop-lbl-color": pColors[p] || DEFAULT_PRIORITY_COLORS[p] });
      if (isSelected) {
        const chk = btn.createSpan({ cls: "pt-pp-check" });
        setIcon(chk, "check");
      }
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.closeColumnMenu();
        void (async () => {
          await updateTaskPriority(this.app, task, p);
          await this.refresh();
        })();
      });
    }

    const popRect = pop.getBoundingClientRect();
    const clampedLeft = Math.max(12, Math.min(popRect.left, window.innerWidth - popRect.width - 12));
    const clampedTop = Math.max(12, Math.min(popRect.top, window.innerHeight - popRect.height - 12));
    pop.setCssProps({
      "--pt-col-pop-left": `${Math.round(clampedLeft)}px`,
      "--pt-col-pop-top": `${Math.round(clampedTop)}px`,
    });

    const onOutside = (ev: MouseEvent) => {
      if (!pop.contains(ev.target as Node)) this.closeColumnMenu();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") this.closeColumnMenu();
    };
    window.setTimeout(() => {
      document.addEventListener("mousedown", onOutside);
      document.addEventListener("keydown", onKey);
    }, 0);

    this.activeColumnMenuCleanup = () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
      pop.remove();
    };
  }

  private showStatusMenu(e: MouseEvent, task: PureTask): void {
    e.stopPropagation();
    if (!task.isYamlNote) return;
    this.closeColumnMenu();

    const trigger = e.currentTarget as HTMLElement | null;
    const rect = trigger?.getBoundingClientRect();
    const pop = document.body.createDiv({ cls: "pt-col-popover pt-prop-popover" });
    const accent = this.plugin.settings.accentColor || "#3f4a5a";
    pop.setCssProps({
      "--pt-accent": accent,
      "--pt-col-pop-left": `${Math.round(rect ? rect.left : e.clientX)}px`,
      "--pt-col-pop-top": `${Math.round(rect ? rect.bottom + 6 : e.clientY + 6)}px`,
    });

    for (const st of TASK_STATUSES) {
      const isSelected = task.status === st;
      const btn = pop.createEl("button", {
        cls: `pt-col-pop-item ${isSelected ? "is-selected" : ""}`,
        attr: { type: "button" },
      });
      const lbl = btn.createSpan({ cls: "pt-col-pop-lbl pt-pop-colored-lbl", text: st });
      lbl.setCssProps({ "--pt-pop-lbl-color": STATUS_COLORS[st] });
      if (isSelected) {
        const chk = btn.createSpan({ cls: "pt-pp-check" });
        setIcon(chk, "check");
      }
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.closeColumnMenu();
        void (async () => {
          await updateTaskStatus(this.app, task, st);
          await this.refresh();
        })();
      });
    }

    const popRect = pop.getBoundingClientRect();
    const clampedLeft = Math.max(12, Math.min(popRect.left, window.innerWidth - popRect.width - 12));
    const clampedTop = Math.max(12, Math.min(popRect.top, window.innerHeight - popRect.height - 12));
    pop.setCssProps({
      "--pt-col-pop-left": `${Math.round(clampedLeft)}px`,
      "--pt-col-pop-top": `${Math.round(clampedTop)}px`,
    });

    const onOutside = (ev: MouseEvent) => {
      if (!pop.contains(ev.target as Node)) this.closeColumnMenu();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") this.closeColumnMenu();
    };
    window.setTimeout(() => {
      document.addEventListener("mousedown", onOutside);
      document.addEventListener("keydown", onKey);
    }, 0);

    this.activeColumnMenuCleanup = () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
      pop.remove();
    };
  }

  private showTagsMenu(e: MouseEvent, task: PureTask): void {
    e.stopPropagation();
    if (!task.isYamlNote) return;
    this.closeColumnMenu();
    const triggerEl = e.currentTarget as HTMLElement | null;
    const pureTasksTags = Array.from(new Set(this.tasks.flatMap((t) => t.tags))).sort((a, b) => a.localeCompare(b));
    let currentTags = [...task.tags];

    this.activeColumnMenuCleanup = openTagsPopover({
      triggerEl,
      clientX: e.clientX,
      clientY: e.clientY,
      accentColor: this.plugin.settings.accentColor || "#3f4a5a",
      pureTasksTags,
      getVaultTags: () => getAllVaultTags(this.app),
      includeFullVault: Boolean(this.plugin.settings.includeVaultTags),
      onToggleIncludeFullVault: (val) => {
        this.plugin.settings.includeVaultTags = val;
        void this.plugin.saveSettings();
      },
      selectedTags: currentTags,
      onToggleTag: (tg, nextChecked) => {
        currentTags = nextChecked
          ? Array.from(new Set([...currentTags, tg]))
          : currentTags.filter((x) => x !== tg);
        void (async () => {
          await updateTaskTags(this.app, task, currentTags);
          await this.refresh();
        })();
      },
      onClearTags: () => {
        currentTags = [];
        void (async () => {
          await updateTaskTags(this.app, task, []);
          await this.refresh();
        })();
      },
    });
  }

  private showDateMenu(e: MouseEvent, task: PureTask): void {
    e.stopPropagation();
    if (!task.isYamlNote) return;
    this.openTaskEditor(task, true);
  }

  private isPureNodeInstalled(): boolean {
    const pluginsApi = (
      this.app as unknown as {
        plugins?: { enabledPlugins?: Set<string>; getPlugin?: (id: string) => unknown };
      }
    ).plugins;
    return Boolean(
      pluginsApi?.enabledPlugins?.has("pure-node") || pluginsApi?.getPlugin?.("pure-node")
    );
  }

  private async openTaskInPureNode(task: PureTask): Promise<void> {
    await this.plugin.openFileInPureNode(task.filePath);
  }

  private getTaskPomodoroState(task: PureTask): {
    isActive: boolean;
    status: "idle" | "running" | "paused";
    phase: "work" | "shortBreak" | "longBreak";
    remainingSec: number;
    pastCount: number;
    totalMinutes: number;
  } {
    const snap = this.plugin.pomodoro.getSnapshot();
    const isActive =
      snap.target.kind === "task" &&
      (snap.target.taskId === task.id || snap.target.filePath === task.filePath);
    const log = this.plugin.settings.pomodoroLog || [];
    let pastCount = 0;
    let totalSec = 0;
    for (const entry of log) {
      if (
        entry.phase === "work" &&
        !entry.skipped &&
        entry.taskTitle === task.title &&
        (!entry.projectName || entry.projectName === task.projectName)
      ) {
        pastCount++;
        totalSec += entry.durationSec || 0;
      }
    }
    return {
      isActive,
      status: snap.status,
      phase: snap.phase,
      remainingSec: snap.remainingSec,
      pastCount,
      totalMinutes: Math.round(totalSec / 60),
    };
  }

  private startPomodoroForTask(
    task: PureTask,
    triggerEl: HTMLElement | null,
    clientX: number,
    clientY: number,
    autoStart = false
  ): void {
    const snap = this.plugin.pomodoro.getSnapshot();
    const alreadyActive =
      snap.target.kind === "task" &&
      (snap.target.taskId === task.id || snap.target.filePath === task.filePath);
    if (!alreadyActive) {
      this.plugin.pomodoro.setTargetTask(task);
    }
    if (autoStart) {
      if (this.plugin.pomodoro.getSnapshot().status === "idle") {
        this.plugin.pomodoro.setPhase("work");
      }
      this.plugin.pomodoro.start();
    } else if (triggerEl) {
      this.plugin.togglePomodoroPopover(triggerEl, clientX, clientY, { initialMode: "timer" });
    }
  }

  private renderPomodoroBadgeButton(
    parent: HTMLElement,
    task: PureTask,
    inlineMode: boolean
  ): boolean {
    if (this.plugin.settings.enablePomodoroModule === false || !task.isYamlNote) return false;
    const state = this.getTaskPomodoroState(task);
    if (!state.isActive && state.pastCount === 0) return false;

    const snap = this.plugin.pomodoro.getSnapshot();
    const alwaysShow = this.visibleProperties.includes("pomodoro");
    const hoverCls = inlineMode && !state.isActive && !alwaysShow ? "is-hover-only" : "";
    const statusCls = state.isActive
      ? state.status === "running"
        ? "is-active is-running"
        : state.status === "paused"
          ? "is-active is-paused"
          : "is-active"
      : "is-past";

    const tooltipParts: string[] = [];
    if (state.isActive) {
      const stateWord =
        state.status === "running"
          ? `Running (${formatPomodoroTime(state.remainingSec)})`
          : state.status === "paused"
            ? `Paused (${formatPomodoroTime(state.remainingSec)})`
            : "Selected for Pomodoro";
      tooltipParts.push(stateWord);
    }
    if (state.pastCount > 0) {
      tooltipParts.push(
        `${state.pastCount} ${state.pastCount === 1 ? "session" : "sessions"} (${state.totalMinutes}m)`
      );
    }
    const tooltip = `${tooltipParts.join(" · ")} — Click to open Pomodoro`;

    const btn = parent.createEl("button", {
      cls: `pt-pomo-task-btn ${statusCls} ${hoverCls}`,
      attr: {
        type: "button",
        "aria-label": tooltip,
        "data-tooltip-position": "top",
      },
    });
    const phaseColor =
      state.phase === "shortBreak"
        ? snap.settings.breakColor
        : state.phase === "longBreak"
          ? snap.settings.longBreakColor
          : snap.settings.focusColor;
    btn.setCssProps({ "--pt-pomo-badge-color": phaseColor });
    const ico = btn.createSpan({ cls: "pt-pomo-task-ico" });
    setIcon(ico, "timer");
    if (state.pastCount > 0) {
      btn.createSpan({ cls: "pt-pomo-task-count", text: String(state.pastCount) });
    }
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.startPomodoroForTask(task, btn, e.clientX, e.clientY, false);
    });
    return true;
  }

  private showNativePomodoroMenu(e: MouseEvent, task: PureTask): void {
    e.preventDefault();
    e.stopPropagation();
    if (!task.isYamlNote || this.plugin.settings.enablePomodoroModule === false) return;
    const state = this.getTaskPomodoroState(task);
    const trigger = e.currentTarget as HTMLElement | null;
    const menu = new Menu();
    if (state.isActive && state.status === "running") {
      menu.addItem((item) =>
        item
          .setTitle("Pause Pomodoro")
          .setIcon("pause")
          .onClick(() => this.plugin.pomodoro.pause())
      );
    } else {
      menu.addItem((item) =>
        item
          .setTitle(state.isActive ? "Resume Pomodoro" : "Start Pomodoro")
          .setIcon("play")
          .onClick(() => this.startPomodoroForTask(task, trigger, e.clientX, e.clientY, true))
      );
    }
    menu.addItem((item) =>
      item
        .setTitle("Open Pomodoro Timer")
        .setIcon("timer")
        .onClick(() => this.startPomodoroForTask(task, trigger, e.clientX, e.clientY, false))
    );
    menu.showAtMouseEvent(e);
  }

  private showTaskProjectMenu(
    e: MouseEvent,
    task: PureTask,
    triggerEl: HTMLElement | null = null
  ): void {
    e.stopPropagation();
    if (!task.isYamlNote) return;
    this.closeColumnMenu();
    this.activeColumnMenuCleanup = openProjectTypePopover({
      triggerEl,
      clientX: e.clientX,
      clientY: e.clientY,
      accentColor: this.plugin.settings.accentColor || "#3f4a5a",
      projects: this.projects,
      selectedFolder: task.projectFolder,
      selectedType: task.section,
      onSelect: (p, sec) => {
        void (async () => {
          await moveTask(this.app, task, p.folderPath, sec);
          await this.refresh();
        })();
      },
      onCreateProject: async (name) =>
        createProjectEntry(this.app, this.plugin.settings.tasksFolder, this.projects, name),
      onCreateSection: async (proj, secName) => {
        await this.addSectionToProject(proj.folderPath, secName);
      },
    });
  }

  private showTaskContextMenu(e: MouseEvent, task: PureTask): void {
    const menu = new Menu();
    menu.addItem((item) =>
      item
        .setTitle("Open Details…")
        .setIcon("pencil")
        .onClick(() => this.openTaskEditor(task))
    );
    menu.addSeparator();
    if (task.isYamlNote) {
      menu.addItem((item) =>
        item
          .setTitle("Project")
          .setIcon("folder")
          .onClick(() => this.showTaskProjectMenu(e, task, null))
      );
      menu.addItem((item) =>
        item
          .setTitle("Status")
          .setIcon("circle-dot")
          .onClick(() => this.showStatusMenu(e, task))
      );
      menu.addItem((item) =>
        item
          .setTitle("Priority")
          .setIcon("flag")
          .onClick(() => this.showPriorityMenu(e, task))
      );
      menu.addItem((item) =>
        item
          .setTitle("Tags")
          .setIcon("tag")
          .onClick(() => this.showTagsMenu(e, task))
      );
      menu.addItem((item) =>
        item
          .setTitle("Date")
          .setIcon("calendar")
          .onClick(() => this.showDateMenu(e, task))
      );
      menu.addSeparator();
    }
    menu.addItem((item) =>
      item
        .setTitle("Open in Markdown")
        .setIcon("file-text")
        .onClick(() => {
          void this.app.workspace.openLinkText(task.filePath, "", false);
        })
    );
    if (this.isPureNodeInstalled()) {
      menu.addItem((item) =>
        item
          .setTitle("Open in Pure Node")
          .setIcon("git-fork")
          .onClick(() => {
            void this.openTaskInPureNode(task);
          })
      );
    }
    if (this.plugin.settings.enablePomodoroModule !== false && task.isYamlNote) {
      const pomoState = this.getTaskPomodoroState(task);
      menu.addItem((item) =>
        item
          .setTitle(
            pomoState.isActive && pomoState.status === "running"
              ? "Pause Pomodoro"
              : "Start Pomodoro"
          )
          .setIcon(pomoState.isActive && pomoState.status === "running" ? "pause" : "timer")
          .onClick(() => {
            if (pomoState.isActive && pomoState.status === "running") {
              this.plugin.pomodoro.pause();
            } else {
              this.startPomodoroForTask(task, null, e.clientX, e.clientY, true);
            }
          })
      );
    }
    menu.addSeparator();
    menu.addItem((item) =>
      item
        .setTitle("Delete Task")
        .setIcon("trash-2")
        .onClick(() => {
          void (async () => {
            await deleteTask(this.app, task);
            await this.refresh();
          })();
        })
    );
    menu.showAtMouseEvent(e);
  }

  private resetAddDrawerToContext(presetDueDate?: string | null): void {
    const ctx = this.getDefaultAddContext();
    this.addDrawerProjectFolder = ctx.projectFolder;
    this.addDrawerSection = ctx.section;
    this.addDrawerDueDate = presetDueDate !== undefined ? presetDueDate : ctx.dueDate;
    this.addDrawerDueTime = null;
    this.addDrawerRecurrence = ctx.recurrence;
    this.addDrawerPriority = ctx.priority;
    this.addDrawerStatus = ctx.status;
    this.addDrawerTags = [...ctx.tags];
    this.addDrawerNotesOpen = false;
  }

  private openAddDrawer(mode?: "task" | "project" | "template", presetDueDate?: string | null): void {
    this.addDrawerMode = mode ?? (this.filter.kind === "templates" ? "template" : "task");
    this.resetAddDrawerToContext(presetDueDate);
    this.addDrawerStatusMsg = "";
    this.addDrawerOpen = true;
    this.addDrawerFocusRequested = true;
    this.viewMenuOpen = false;
    this.render();
  }

  private closeAddDrawer(): void {
    this.addDrawerOpen = false;
    this.addDrawerStatusMsg = "";
    this.addDrawerFocusRequested = false;
    this.render();
  }

  private openRenameProjectModal(proj: PureProject): void {
    const modal = new Modal(this.app);
    modal.modalEl.addClass("pt-modal");
    const { contentEl } = modal;
    contentEl.empty();

    contentEl.createEl("h3", { cls: "pt-modal-title", text: "Rename Project" });
    const input = contentEl.createEl("input", {
      cls: "pt-modal-input pt-quick-input",
      attr: { type: "text", value: proj.name, placeholder: "Project name..." },
    });
    input.setCssStyles({ marginTop: "12px" });

    const footer = contentEl.createDiv({ cls: "pt-modal-footer" });
    const cancelBtn = footer.createEl("button", { cls: "pt-btn", text: "Cancel" });
    const saveBtn = footer.createEl("button", { cls: "pt-btn pt-btn-primary", text: "Rename" });

    const submit = async () => {
      const nextName = input.value.trim();
      if (!nextName || nextName === proj.name) {
        modal.close();
        return;
      }
      try {
        const renamed = await renameProjectFolder(this.app, proj.folderPath, nextName);
        if (!renamed) {
          modal.close();
          return;
        }
        // Migrate saved style, sections & favorite pin to the new folderPath
        if (this.plugin.settings.projectStyles?.[proj.folderPath]) {
          this.plugin.settings.projectStyles[renamed.folderPath] =
            this.plugin.settings.projectStyles[proj.folderPath];
          delete this.plugin.settings.projectStyles[proj.folderPath];
        }
        if (this.plugin.settings.projectSections?.[proj.folderPath]) {
          this.plugin.settings.projectSections[renamed.folderPath] =
            this.plugin.settings.projectSections[proj.folderPath];
          delete this.plugin.settings.projectSections[proj.folderPath];
        }
        const oldViewKey = `project:${proj.folderPath}`;
        const newViewKey = `project:${renamed.folderPath}`;
        if (this.plugin.settings.viewSettings?.[oldViewKey]) {
          this.plugin.settings.viewSettings[newViewKey] =
            this.plugin.settings.viewSettings[oldViewKey];
          delete this.plugin.settings.viewSettings[oldViewKey];
        }
        if (Array.isArray(this.plugin.settings.favoriteProjects)) {
          this.plugin.settings.favoriteProjects = this.plugin.settings.favoriteProjects.map((fp) =>
            fp === proj.folderPath ? renamed.folderPath : fp
          );
        }
        if (this.filter.kind === "project" && this.filter.folderPath === proj.folderPath) {
          this.filter = { kind: "project", folderPath: renamed.folderPath, name: renamed.name };
        }
        await this.plugin.saveSettings();
        modal.close();
        await this.refresh();
      } catch (err) {
        new Notice(err instanceof Error ? err.message : String(err), 0);
      }
    };

    cancelBtn.addEventListener("click", () => modal.close());
    saveBtn.addEventListener("click", () => { void submit(); });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        void submit();
      }
    });

    modal.open();
    window.setTimeout(() => {
      input.focus();
      input.select();
    }, 20);
  }

  private openDeleteProjectModal(proj: PureProject): void {
    const modal = new Modal(this.app);
    modal.modalEl.addClass("pt-modal");
    const { contentEl } = modal;
    contentEl.empty();

    const fileCount = this.app.vault
      .getFiles()
      .filter((f) => f.path.startsWith(`${proj.folderPath}/`)).length;

    contentEl.createEl("h3", { cls: "pt-modal-title", text: `Delete Project "${proj.name}"?` });
    contentEl.createEl("p", {
      text:
        fileCount > 0
          ? `This will delete the "${proj.name}" folder and all ${fileCount} ${fileCount === 1 ? "file" : "files"} inside it. All files in this project will be lost.`
          : `This will delete the "${proj.name}" folder. All files in this project will be lost.`,
    });

    const footer = contentEl.createDiv({ cls: "pt-modal-footer" });
    const cancelBtn = footer.createEl("button", { cls: "pt-btn", text: "Cancel", attr: { type: "button" } });
    const deleteBtn = footer.createEl("button", { cls: "pt-btn mod-warning", text: "Delete Project", attr: { type: "button" } });

    cancelBtn.addEventListener("click", () => modal.close());
    deleteBtn.addEventListener("click", () => {
      void (async () => {
        modal.close();
        try {
          const abstract = this.app.vault.getAbstractFileByPath(proj.folderPath);
          if (abstract) {
            await this.app.fileManager.trashFile(abstract);
          }
          if (this.plugin.settings.favoriteProjects?.includes(proj.folderPath)) {
            this.plugin.settings.favoriteProjects = this.plugin.settings.favoriteProjects.filter(
              (fp) => fp !== proj.folderPath
            );
          }
          if (this.plugin.settings.projectStyles?.[proj.folderPath]) {
            delete this.plugin.settings.projectStyles[proj.folderPath];
          }
          const delViewKey = `project:${proj.folderPath}`;
          if (this.plugin.settings.viewSettings?.[delViewKey]) {
            delete this.plugin.settings.viewSettings[delViewKey];
          }
          if (this.filter.kind === "project" && this.filter.folderPath === proj.folderPath) {
            this.setFilter({ kind: "smart", smart: "inbox" });
          }
          await this.plugin.saveSettings();
          await this.refresh();
        } catch (err) {
          new Notice(`Could not delete project: ${err instanceof Error ? err.message : String(err)}`, 0);
        }
      })();
    });

    modal.open();
  }

  private showProjectMenu(e: MouseEvent, proj: PureProject): void {
    e.stopPropagation();
    this.closeColumnMenu();

    const menu = new Menu();

    if (!proj.isInbox) {
      menu.addItem((item) =>
        item
          .setTitle("Rename Project")
          .setIcon("pencil")
          .onClick(() => {
            this.openRenameProjectModal(proj);
          })
      );
    }

    menu.addItem((item) =>
      item
        .setTitle("Customize Icon & Color")
        .setIcon("palette")
        .onClick(() => {
          new ProjectStyleModal(this.app, this.plugin, proj).open();
        })
    );

    const isFav = (this.plugin.settings.favoriteProjects || []).includes(proj.folderPath);
    menu.addItem((item) =>
      item
        .setTitle(isFav ? "Remove from Favorites" : "Add to Favorites")
        .setIcon("star")
        .onClick(() => {
          void this.toggleProjectFavorite(proj.folderPath);
        })
    );

    if (!proj.isInbox) {
      menu.addItem((item) =>
        item
          .setTitle("Convert to Template")
          .setIcon("copy")
          .onClick(() => {
            void (async () => {
              await convertProjectToTemplate(
                this.app,
                this.plugin.settings.templatesFolder,
                proj.folderPath,
                proj.name
              );
              this.setFilter({ kind: "templates" });
              await this.refresh();
            })();
          })
      );
    }

    const otherProjects = this.projects.filter(
      (p) => !p.isInbox && p.folderPath !== proj.folderPath
    );
    if (!proj.isInbox && otherProjects.length > 0) {
      menu.addSeparator();
      menu.addItem((item) => {
        item.setTitle("Move as Type Into").setIcon("folder-input");
        const sub = (item as unknown as { setSubmenu?: () => Menu }).setSubmenu?.();
        if (sub) {
          for (const target of otherProjects) {
            sub.addItem((subItem) =>
              subItem
                .setTitle(target.name)
                .setIcon(target.icon || "hash")
                .onClick(() => {
                  void (async () => {
                    await moveProjectToColumn(
                      this.app,
                      proj.folderPath,
                      proj.name,
                      target.folderPath
                    );
                    this.setFilter({
                      kind: "project",
                      folderPath: target.folderPath,
                      name: target.name,
                    });
                    await this.refresh();
                  })();
                })
            );
          }
        }
      });
    }

    if (!proj.isInbox) {
      menu.addSeparator();
      menu.addItem((item) =>
        item
          .setTitle("Delete Project")
          .setIcon("trash-2")
          .onClick(() => {
            this.openDeleteProjectModal(proj);
          })
      );
    }

    const isContext = e.type === "contextmenu";
    if (isContext) {
      menu.showAtMouseEvent(e);
    } else {
      const trigger = e.currentTarget as HTMLElement | null;
      const rect = trigger?.getBoundingClientRect();
      if (rect) {
        menu.showAtPosition({ x: rect.left, y: rect.bottom + 6 });
      } else {
        menu.showAtMouseEvent(e);
      }
    }
  }

  private activeColumnMenuCleanup: (() => void) | null = null;
  private draggingTaskId: string | null = null;
  private draggingSectionName: string | null = null;

  private closeColumnMenu(): void {
    if (this.activeColumnMenuCleanup) {
      this.activeColumnMenuCleanup();
      this.activeColumnMenuCleanup = null;
    }
  }

  private async addSectionToProject(projectFolder: string, rawName: string): Promise<string | null> {
    const clean = rawName.trim();
    if (!clean || clean.toLowerCase() === "general") return null;
    const map = this.plugin.settings.projectSections ?? {};
    const proj = this.projects.find((p) => p.folderPath === projectFolder);
    const baseList: string[] = [...(map[projectFolder] ?? [])];
    if (proj) {
      for (const s of proj.sections) {
        const trimmed = s.trim();
        if (
          trimmed &&
          trimmed.toLowerCase() !== "general" &&
          !baseList.some((x) => x.toLowerCase() === trimmed.toLowerCase())
        ) {
          baseList.push(trimmed);
        }
      }
    }
    if (!baseList.some((s) => s.toLowerCase() === clean.toLowerCase())) {
      map[projectFolder] = [...baseList, clean];
      this.plugin.settings.projectSections = map;
      await this.plugin.saveSettings();
    }
    if (proj && !proj.sections.some((s) => s.toLowerCase() === clean.toLowerCase())) {
      proj.sections.push(clean);
    }
    return clean;
  }

  private async removeSectionFromSettings(projectFolder: string, sectionName: string): Promise<void> {
    const map = this.plugin.settings.projectSections;
    if (!map || !map[projectFolder]) return;
    const lower = sectionName.trim().toLowerCase();
    const next = map[projectFolder].filter((s) => s.trim().toLowerCase() !== lower);
    if (next.length === 0) delete map[projectFolder];
    else map[projectFolder] = next;
    await this.plugin.saveSettings();
  }

  private async renameSectionInSettings(
    projectFolder: string,
    oldName: string,
    newName: string
  ): Promise<void> {
    const map = this.plugin.settings.projectSections ?? {};
    const oldLower = oldName.trim().toLowerCase();
    const nextList = (map[projectFolder] ?? []).map((s) =>
      s.trim().toLowerCase() === oldLower ? newName.trim() : s
    );
    if (!nextList.some((s) => s.trim().toLowerCase() === newName.trim().toLowerCase())) {
      nextList.push(newName.trim());
    }
    map[projectFolder] = nextList;
    this.plugin.settings.projectSections = map;
    await this.plugin.saveSettings();
  }

  private openRenameSectionModal(projectFolder: string, sectionName: string): void {
    const modal = new Modal(this.app);
    modal.modalEl.addClass("pt-modal");
    const { contentEl } = modal;
    contentEl.empty();

    contentEl.createEl("h3", { cls: "pt-modal-title", text: "Rename Section" });
    const input = contentEl.createEl("input", {
      cls: "pt-modal-input pt-quick-input",
      attr: { type: "text", value: sectionName, placeholder: "Section name..." },
    });
    input.setCssStyles({ marginTop: "12px" });

    const footer = contentEl.createDiv({ cls: "pt-modal-footer" });
    const cancelBtn = footer.createEl("button", { cls: "pt-btn", text: "Cancel", attr: { type: "button" } });
    const saveBtn = footer.createEl("button", { cls: "pt-btn pt-btn-primary", text: "Rename", attr: { type: "button" } });

    const submit = async () => {
      const nextName = input.value.trim();
      if (!nextName || nextName.toLowerCase() === sectionName.trim().toLowerCase()) {
        modal.close();
        return;
      }
      await renameSectionInProject(this.app, projectFolder, sectionName, nextName);
      await this.renameSectionInSettings(projectFolder, sectionName, nextName);
      modal.close();
      await this.refresh();
    };

    cancelBtn.addEventListener("click", () => modal.close());
    saveBtn.addEventListener("click", () => { void submit(); });
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        void submit();
      }
    });
    modal.open();
    window.setTimeout(() => {
      input.focus();
      input.select();
    }, 10);
  }

  private async reorderProjectSection(
    projectFolder: string,
    visibleNamedSections: string[],
    sourceSection: string,
    targetIndex: number
  ): Promise<void> {
    const map = this.plugin.settings.projectSections ?? {};
    const existingSaved = map[projectFolder] ?? [];
    // Start with the current visible named sections, then append any extra saved sections not currently visible
    const combined: string[] = [...visibleNamedSections];
    for (const s of existingSaved) {
      const clean = s.trim();
      if (clean && !combined.some((x) => x.toLowerCase() === clean.toLowerCase())) {
        combined.push(clean);
      }
    }
    const fromIdx = combined.findIndex(
      (s) => s.toLowerCase() === sourceSection.trim().toLowerCase()
    );
    if (fromIdx === -1) return;
    const [moved] = combined.splice(fromIdx, 1);
    const clampedTarget = Math.max(0, Math.min(targetIndex, combined.length));
    combined.splice(clampedTarget, 0, moved);

    map[projectFolder] = combined;
    this.plugin.settings.projectSections = map;
    await this.plugin.saveSettings();

    const proj = this.projects.find((p) => p.folderPath === projectFolder);
    if (proj) {
      proj.sections = [...combined];
    }
    this.render();
  }

  private showColumnMenu(
    e: MouseEvent,
    sourceProjectFolder: string,
    sectionName: string,
    orderedNamedSections: string[] = []
  ): void {
    e.stopPropagation();
    this.closeColumnMenu();

    const trigger = e.currentTarget as HTMLElement | null;
    const rect = trigger?.getBoundingClientRect();
    const pop = document.body.createDiv({ cls: "pt-col-popover" });
    const accent = this.plugin.settings.accentColor || "#3f4a5a";
    pop.setCssProps({
      "--pt-accent": accent,
      "--pt-col-pop-left": `${Math.round(rect ? rect.right - 224 : e.clientX)}px`,
      "--pt-col-pop-top": `${Math.round(rect ? rect.bottom + 6 : e.clientY + 6)}px`,
    });

    const addAction = (
      iconName: string,
      label: string,
      onRun: () => Promise<void>,
      danger = false
    ) => {
      const btn = pop.createEl("button", {
        cls: `pt-col-pop-item ${danger ? "is-danger" : ""}`,
        attr: { type: "button" },
      });
      const ico = btn.createSpan({ cls: "pt-col-pop-ico" });
      setIcon(ico, iconName);
      btn.createSpan({ cls: "pt-col-pop-lbl", text: label });
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.closeColumnMenu();
        void onRun();
      });
    };

    const secIdx = orderedNamedSections.findIndex(
      (s) => s.toLowerCase() === sectionName.trim().toLowerCase()
    );
    const isBoard = this.layout === "board";
    if (secIdx > 0) {
      addAction(isBoard ? "arrow-left" : "arrow-up", isBoard ? "Move Left" : "Move Up", async () => {
        await this.reorderProjectSection(
          sourceProjectFolder,
          orderedNamedSections,
          sectionName,
          secIdx - 1
        );
      });
    }
    if (secIdx >= 0 && secIdx < orderedNamedSections.length - 1) {
      addAction(isBoard ? "arrow-right" : "arrow-down", isBoard ? "Move Right" : "Move Down", async () => {
        await this.reorderProjectSection(
          sourceProjectFolder,
          orderedNamedSections,
          sectionName,
          secIdx + 1
        );
      });
    }
    if (secIdx >= 0 && orderedNamedSections.length > 1) {
      pop.createDiv({ cls: "pt-col-pop-sep" });
    }

    addAction("pencil", "Rename Section", async () => {
      this.openRenameSectionModal(sourceProjectFolder, sectionName);
    });

    addAction("arrow-up-right", "Convert to Project", async () => {
      const res = await convertSectionToProject(
        this.app,
        this.plugin.settings.tasksFolder,
        sourceProjectFolder,
        sectionName
      );
      await this.removeSectionFromSettings(sourceProjectFolder, sectionName);
      this.setFilter({ kind: "project", folderPath: res.targetFolder, name: res.projectName });
      await this.refresh();
    });

    addAction("copy", "Convert to Template", async () => {
      await convertSectionToTemplate(
        this.app,
        this.plugin.settings.templatesFolder,
        sourceProjectFolder,
        sectionName
      );
      this.setFilter({ kind: "templates" });
      await this.refresh();
    });

    const otherProjects = this.projects.filter(
      (p) => !p.isInbox && p.folderPath !== sourceProjectFolder
    );
    if (otherProjects.length > 0) {
      pop.createDiv({ cls: "pt-col-pop-sep" });
      pop.createDiv({ cls: "pt-col-pop-heading", text: "Move to Project" });
      for (const target of otherProjects) {
        addAction(target.icon || "hash", target.name, async () => {
          await moveSectionToProject(
            this.app,
            sourceProjectFolder,
            sectionName,
            target.folderPath
          );
          await this.removeSectionFromSettings(sourceProjectFolder, sectionName);
          await this.addSectionToProject(target.folderPath, sectionName);
          await this.refresh();
        });
      }
    }

    pop.createDiv({ cls: "pt-col-pop-sep" });
    addAction(
      "trash-2",
      "Delete Section",
      async () => {
        await clearSectionInProject(this.app, sourceProjectFolder, sectionName);
        await this.removeSectionFromSettings(sourceProjectFolder, sectionName);
        await this.refresh();
      },
      true
    );

    // Clamp popover inside viewport bounds
    const popRect = pop.getBoundingClientRect();
    const clampedLeft = Math.max(12, Math.min(popRect.left, window.innerWidth - popRect.width - 12));
    const clampedTop = Math.max(12, Math.min(popRect.top, window.innerHeight - popRect.height - 12));
    pop.setCssProps({
      "--pt-col-pop-left": `${Math.round(clampedLeft)}px`,
      "--pt-col-pop-top": `${Math.round(clampedTop)}px`,
    });

    const onOutside = (ev: MouseEvent) => {
      if (!pop.contains(ev.target as Node)) {
        this.closeColumnMenu();
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") this.closeColumnMenu();
    };
    window.setTimeout(() => {
      document.addEventListener("mousedown", onOutside);
      document.addEventListener("keydown", onKey);
    }, 0);

    this.activeColumnMenuCleanup = () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
      pop.remove();
    };
  }

  private render(): void {
    this.recordRecentView();
    const root = this.contentEl;
    const prevBodyScroll = root.querySelector<HTMLElement>(".pt-body")?.scrollTop ?? 0;
    const prevSidebarScroll = root.querySelector<HTMLElement>(".pt-sidebar")?.scrollTop ?? 0;
    const prevBoardScrollLeft = root.querySelector<HTMLElement>(".pt-board, .pt-shop-board")?.scrollLeft ?? 0;
    const prevDrawerInput = root.querySelector<HTMLInputElement>(".pt-add-drawer-input");
    const wasDrawerInputFocused = Boolean(prevDrawerInput && document.activeElement === prevDrawerInput);
    const prevDrawerValue = prevDrawerInput ? prevDrawerInput.value : "";
    const prevDrawerSelStart = prevDrawerInput?.selectionStart ?? null;
    const prevDrawerSelEnd = prevDrawerInput?.selectionEnd ?? null;
    const prevDrawerNotes = root.querySelector<HTMLTextAreaElement>(".pt-add-drawer-notes");
    const wasDrawerNotesFocused = Boolean(prevDrawerNotes && document.activeElement === prevDrawerNotes);
    const prevDrawerNotesValue = prevDrawerNotes ? prevDrawerNotes.value : "";
    const prevDrawerNotesSelStart = prevDrawerNotes?.selectionStart ?? null;
    const prevDrawerNotesSelEnd = prevDrawerNotes?.selectionEnd ?? null;
    root.empty();
    root.addClass("pure-tasks-root", "brazzai-scope");
    root.toggleClass("is-immersive", this.immersiveMode);
    let effectiveAccent = "var(--interactive-accent)";
    let effectiveAccentSoft = "color-mix(in srgb, var(--interactive-accent) 12%, transparent)";
    let effectiveAccentOn = "#ffffff";
    if (document.body.classList.contains("theme-dark")) {
      const probe = root.createSpan();
      probe.setCssStyles({ color: "var(--interactive-accent)" });
      const rgbStr = window.getComputedStyle(probe).color;
      probe.remove();
      const m = rgbStr.match(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)/);
      if (m) {
        const lum = 0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3]);
        if (lum < 105) {
          effectiveAccent = "#e2e8f0";
          effectiveAccentSoft = "rgba(255, 255, 255, 0.12)";
          effectiveAccentOn = "#0f172a";
        }
      }
    }
    root.setCssProps({
      "--pt-accent": effectiveAccent,
      "--pt-accent-soft": effectiveAccentSoft,
      "--pt-accent-on": effectiveAccentOn,
    });
    root.toggleClass("pt-monochrome-sidebar", Boolean(this.plugin.settings.monochromeSidebar));
    const pColors = this.plugin.settings.priorityColors || DEFAULT_PRIORITY_COLORS;
    for (const lvl of [0, 1, 2, 3, 4] as PriorityLevel[]) {
      root.style.setProperty(`--pt-prio-${lvl}`, pColors[lvl] || DEFAULT_PRIORITY_COLORS[lvl]);
    }
    const dColors = this.plugin.settings.dateColors || DEFAULT_DATE_COLORS;
    root.style.setProperty("--pt-date-overdue", dColors.overdue || DEFAULT_DATE_COLORS.overdue);
    root.style.setProperty("--pt-date-today", dColors.today || DEFAULT_DATE_COLORS.today);
    root.style.setProperty("--pt-date-upcoming", dColors.upcoming || DEFAULT_DATE_COLORS.upcoming);

    const mColors = { ...DEFAULT_MODULE_COLORS, ...(this.plugin.settings.moduleColors || {}) };
    const modCssProps: Record<string, string> = {};
    for (const k of Object.keys(DEFAULT_MODULE_COLORS) as ModuleColorKey[]) {
      modCssProps[`--pt-mod-${k}`] = mColors[k] || DEFAULT_MODULE_COLORS[k];
    }
    root.setCssProps(modCssProps);

    const surfaces = this.plugin.settings.surfaces || DEFAULT_SURFACES;
    root.toggleClass("pt-tray-frameless", Boolean(surfaces.trayFrameless));
    root.toggleClass("pt-sidebar-frameless", Boolean(surfaces.sidebarFrameless));
    if (!surfaces.trayFrameless && surfaces.trayColor) {
      root.style.setProperty("--pt-surface-tray", surfaces.trayColor);
    } else {
      root.style.removeProperty("--pt-surface-tray");
    }
    if (!surfaces.sidebarFrameless && surfaces.sidebarColor) {
      root.style.setProperty("--pt-surface-sidebar", surfaces.sidebarColor);
      const hex = surfaces.sidebarColor.trim().replace(/^#/, "");
      const fullHex =
        hex.length === 3
          ? hex
              .split("")
              .map((c) => c + c)
              .join("")
          : hex;
      if (/^[0-9a-f]{6}$/i.test(fullHex)) {
        const r = parseInt(fullHex.slice(0, 2), 16) / 255;
        const g = parseInt(fullHex.slice(2, 4), 16) / 255;
        const b = parseInt(fullHex.slice(4, 6), 16) / 255;
        const toLin = (c: number) =>
          c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
        const lum = 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
        root.toggleClass("pt-sidebar-dark", lum < 0.36);
        root.toggleClass("pt-sidebar-light", lum >= 0.36);
      } else {
        root.removeClass("pt-sidebar-dark");
        root.removeClass("pt-sidebar-light");
      }
    } else {
      root.style.removeProperty("--pt-surface-sidebar");
      root.removeClass("pt-sidebar-dark");
      root.removeClass("pt-sidebar-light");
    }

    const computeHexLum = (rawHex: string): number | null => {
      const hex = rawHex.trim().replace(/^#/, "");
      const fullHex =
        hex.length === 3
          ? hex
              .split("")
              .map((c) => c + c)
              .join("")
          : hex;
      if (!/^[0-9a-f]{6}$/i.test(fullHex)) return null;
      const r = parseInt(fullHex.slice(0, 2), 16) / 255;
      const g = parseInt(fullHex.slice(2, 4), 16) / 255;
      const b = parseInt(fullHex.slice(4, 6), 16) / 255;
      const toLin = (c: number) =>
        c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
      return 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
    };

    if (!surfaces.sidebarFrameless && surfaces.calRailColor) {
      root.setCssProps({ "--pt-surface-cal-rail": surfaces.calRailColor });
      const lum = computeHexLum(surfaces.calRailColor);
      if (lum !== null) {
        root.toggleClass("pt-cal-rail-dark", lum < 0.36);
        root.toggleClass("pt-cal-rail-light", lum >= 0.36);
      } else {
        root.removeClass("pt-cal-rail-dark");
        root.removeClass("pt-cal-rail-light");
      }
    } else {
      root.setCssProps({ "--pt-surface-cal-rail": "" });
      root.removeClass("pt-cal-rail-dark");
      root.removeClass("pt-cal-rail-light");
    }

    const compact = this.computeIsCompact();
    const calOverlay = this.computeIsCalRailOverlay();
    this.isCompactViewport = compact;
    this.isCalRailOverlay = calOverlay;
    const collapsed = this.plugin.settings.sidebarCollapsed ? "is-sidebar-collapsed" : "";
    const iconOnly =
      !compact && !this.plugin.settings.sidebarCollapsed && Boolean(this.plugin.settings.sidebarIconOnly);
    const ICON_ONLY_WIDTH = 52;
    const shell = root.createDiv({
      cls: `pt-shell ${collapsed} ${iconOnly ? "is-sidebar-icon-only" : ""} ${compact ? "is-compact" : ""} ${this.sidebarOpenMobile ? "pt-sidebar-open" : ""} ${calOverlay ? "is-cal-rail-overlay" : ""} ${this.calRailOpenOverlay ? "pt-cal-rail-open" : ""}`,
    });
    if (iconOnly) {
      shell.setCssProps({ "--pt-sidebar-w": `${ICON_ONLY_WIDTH}px` });
    } else if (this.plugin.settings.sidebarWidth) {
      shell.setCssProps({ "--pt-sidebar-w": `${this.plugin.settings.sidebarWidth}px` });
    }

    // --- SIDEBAR (Todoist-style) ---
    const sidebar = shell.createDiv({ cls: "pt-sidebar" });
    this.renderSidebar(sidebar, iconOnly);

    // Backdrop scrim for compact/windowed slide-over navigation drawer
    const backdrop = shell.createDiv({ cls: "pt-sidebar-backdrop" });
    backdrop.addEventListener("click", () => {
      if (!this.sidebarOpenMobile) return;
      this.sidebarOpenMobile = false;
      this.render();
    });

    // Drag handle along the sidebar seam to resize, snap to icon-only rail, or drag left to hide
    const sidebarResizer = shell.createDiv({
      cls: "pt-sidebar-resizer",
      attr: {
        title: iconOnly
          ? "Drag right to expand, drag left to hide, or double-click to expand"
          : "Drag to resize (drag left for icon-only rail or to hide, double-click to reset)",
      },
    });
    const snapBadge = sidebarResizer.createDiv({ cls: "pt-sidebar-snap-badge" });
    const snapBadgeIco = snapBadge.createSpan({ cls: "pt-sidebar-snap-ico" });
    const snapBadgeText = snapBadge.createSpan({ cls: "pt-sidebar-snap-text" });

    sidebarResizer.addEventListener("pointerdown", (e) => {
      if ((e.pointerType !== "touch" && e.button !== 0) || this.plugin.settings.sidebarCollapsed) return;
      e.preventDefault();
      e.stopPropagation();
      try {
        sidebarResizer.setPointerCapture(e.pointerId);
      } catch {
        // ignore if unsupported
      }
      const startX = e.clientX;
      const startedIconOnly = Boolean(this.plugin.settings.sidebarIconOnly);
      const startW =
        sidebar.getBoundingClientRect().width ||
        (startedIconOnly ? ICON_ONLY_WIDTH : this.plugin.settings.sidebarWidth || 248);
      const expandedFallbackW = this.plugin.settings.sidebarWidth || 248;
      let latestExpandedW = startedIconOnly ? expandedFallbackW : Math.round(startW);
      let snapMode: "expanded" | "icon-only" | "collapse" = startedIconOnly ? "icon-only" : "expanded";
      let lastBadgeMode: "expanded" | "icon-only" | "collapse" = snapMode;
      const iconOnlyEnterThreshold = startedIconOnly ? 116 : 148;
      const collapseThreshold = 34;

      shell.addClass("is-resizing-sidebar");
      sidebarResizer.addClass("is-resizing");

      const updateSnapBadge = (mode: "expanded" | "icon-only" | "collapse", clientY: number) => {
        const shellRect = shell.getBoundingClientRect();
        const relY = Math.max(28, Math.min(shellRect.height - 28, Math.round(clientY - shellRect.top)));
        snapBadge.setCssProps({ "--pt-snap-y": `${relY}px` });
        if (mode === lastBadgeMode && sidebarResizer.hasClass("is-showing-snap") === (mode !== "expanded")) {
          return;
        }
        lastBadgeMode = mode;
        sidebarResizer.toggleClass("is-showing-snap", mode !== "expanded");
        sidebarResizer.toggleClass("is-snap-icon-only", mode === "icon-only");
        sidebarResizer.toggleClass("is-snap-collapse", mode === "collapse");
        if (mode === "icon-only") {
          snapBadgeIco.empty();
          setIcon(snapBadgeIco, "panel-left");
          snapBadgeText.setText("Icons Only");
        } else if (mode === "collapse") {
          snapBadgeIco.empty();
          setIcon(snapBadgeIco, "panel-left");
          snapBadgeText.setText("Hide Sidebar");
        }
      };

      const onMove = (ev: PointerEvent) => {
        const rawW = Math.round(startW + (ev.clientX - startX));
        if (rawW < collapseThreshold) {
          snapMode = "collapse";
          shell.addClass("is-sidebar-icon-only");
          sidebar.addClass("is-collapsing");
          shell.setCssProps({ "--pt-sidebar-w": `${Math.max(28, rawW)}px` });
        } else if (rawW < iconOnlyEnterThreshold) {
          snapMode = "icon-only";
          shell.addClass("is-sidebar-icon-only");
          sidebar.removeClass("is-collapsing");
          shell.setCssProps({ "--pt-sidebar-w": `${ICON_ONLY_WIDTH}px` });
        } else {
          snapMode = "expanded";
          shell.removeClass("is-sidebar-icon-only");
          sidebar.removeClass("is-collapsing");
          const clampedW = Math.max(160, Math.min(480, rawW));
          latestExpandedW = clampedW;
          shell.setCssProps({ "--pt-sidebar-w": `${clampedW}px` });
        }
        updateSnapBadge(snapMode, ev.clientY);
      };

      const onUp = (upEvt: PointerEvent) => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        shell.removeClass("is-resizing-sidebar");
        sidebarResizer.removeClass("is-resizing");
        sidebarResizer.removeClass("is-showing-snap");
        sidebarResizer.removeClass("is-snap-icon-only");
        sidebarResizer.removeClass("is-snap-collapse");
        sidebar.removeClass("is-collapsing");

        const movedPx = Math.abs(upEvt.clientX - startX);
        if (startedIconOnly && movedPx < 6) {
          this.plugin.settings.sidebarIconOnly = false;
          this.plugin.settings.sidebarCollapsed = false;
          this.plugin.settings.sidebarWidth = latestExpandedW;
          void this.plugin.saveSettings();
          return;
        }

        if (snapMode === "collapse") {
          this.plugin.settings.sidebarWidth = latestExpandedW;
          this.plugin.settings.sidebarCollapsed = true;
          void this.plugin.saveSettings();
          return;
        }
        if (snapMode === "icon-only") {
          this.plugin.settings.sidebarWidth = latestExpandedW;
          this.plugin.settings.sidebarIconOnly = true;
          this.plugin.settings.sidebarCollapsed = false;
          void this.plugin.saveSettings();
          return;
        }
        this.plugin.settings.sidebarIconOnly = false;
        this.plugin.settings.sidebarCollapsed = false;
        this.plugin.settings.sidebarWidth = latestExpandedW;
        void this.plugin.saveSettings();
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });
    sidebarResizer.addEventListener("dblclick", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.plugin.settings.sidebarIconOnly) {
        this.plugin.settings.sidebarIconOnly = false;
      } else {
        this.plugin.settings.sidebarWidth = undefined;
      }
      shell.setCssProps({
        "--pt-sidebar-w": `${this.plugin.settings.sidebarWidth || 248}px`,
      });
      void this.plugin.saveSettings();
    });

    // --- MAIN PANE ---
    const main = shell.createDiv({ cls: "pt-main" });
    // --- RIGHT CALENDAR RAIL BACKDROP (overlay mode on narrow/medium screens) ---
    const calRailBackdrop = shell.createDiv({ cls: "pt-cal-rail-backdrop" });
    calRailBackdrop.addEventListener("click", () => {
      this.calRailOpenOverlay = false;
      this.render();
    });
    // --- RIGHT CALENDAR RAIL SLOT (full height matching left Navigation) ---
    this.calRailSlotEl = shell.createDiv({ cls: "pt-cal-rail-slot" });
    this.renderMain(main);

    // Restore scroll positions so adding/completing tasks never jumps back to top
    const nextBody = main.querySelector<HTMLElement>(".pt-body");
    if (nextBody && prevBodyScroll > 0) nextBody.scrollTop = prevBodyScroll;
    if (prevSidebarScroll > 0) sidebar.scrollTop = prevSidebarScroll;
    const nextBoard = main.querySelector<HTMLElement>(".pt-board, .pt-shop-board");
    if (nextBoard && prevBoardScrollLeft > 0) nextBoard.scrollLeft = prevBoardScrollLeft;

    // Preserve rapid-entry drawer input focus and in-progress draft across vault re-renders
    const nextDrawerInput = main.querySelector<HTMLInputElement>(".pt-add-drawer-input");
    const nextDrawerNotes = main.querySelector<HTMLTextAreaElement>(".pt-add-drawer-notes");
    if (nextDrawerNotes && prevDrawerNotesValue && !this.addDrawerFocusRequested) {
      nextDrawerNotes.value = prevDrawerNotesValue;
      nextDrawerNotes.dispatchEvent(new Event("input"));
    }
    if (nextDrawerInput) {
      const keepDraft = Boolean(prevDrawerValue) && !this.addDrawerFocusRequested;
      if (keepDraft) {
        nextDrawerInput.value = prevDrawerValue;
        nextDrawerInput.dispatchEvent(new Event("input"));
      }
      if (wasDrawerNotesFocused && nextDrawerNotes && !this.addDrawerFocusRequested) {
        nextDrawerNotes.focus({ preventScroll: true });
        if (prevDrawerNotesValue && prevDrawerNotesSelStart !== null && prevDrawerNotesSelEnd !== null) {
          try {
            nextDrawerNotes.setSelectionRange(prevDrawerNotesSelStart, prevDrawerNotesSelEnd);
          } catch {
            // ignore unsupported selection range
          }
        }
      } else if (wasDrawerInputFocused || this.addDrawerFocusRequested) {
        this.addDrawerFocusRequested = false;
        nextDrawerInput.focus({ preventScroll: true });
        if (keepDraft && prevDrawerSelStart !== null && prevDrawerSelEnd !== null) {
          try {
            nextDrawerInput.setSelectionRange(prevDrawerSelStart, prevDrawerSelEnd);
          } catch {
            // ignore unsupported selection range
          }
        }
        window.requestAnimationFrame(() => {
          if (nextDrawerInput.isConnected && document.activeElement !== nextDrawerInput) {
            nextDrawerInput.focus({ preventScroll: true });
          }
        });
      }
    }
  }

  private renderSidebar(sidebar: HTMLElement, iconOnly = false): void {
    const applyIconTooltip = (el: HTMLElement, label: string, count?: number | string) => {
      if (!iconOnly) return;
      const suffix =
        typeof count === "number"
          ? count > 0
            ? ` (${count})`
            : ""
          : count
            ? ` (${count})`
            : "";
      el.setAttr("aria-label", `${label}${suffix}`);
      el.setAttr("data-tooltip-position", "right");
    };

    const attachNavDrop = (
      el: HTMLElement,
      onDropTasks: (dropped: PureTask[]) => Promise<void>
    ) => {
      el.addEventListener("dragover", (e) => {
        if (this.draggingSectionName) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        el.addClass("is-drag-over");
      });
      el.addEventListener("dragleave", (e) => {
        if (!el.contains(e.relatedTarget as Node | null)) {
          el.removeClass("is-drag-over");
        }
      });
      el.addEventListener("drop", (e) => {
        void (async () => {
          e.preventDefault();
          e.stopPropagation();
          el.removeClass("is-drag-over");
          if (this.draggingSectionName) return;
          const taskId = e.dataTransfer?.getData("text/plain") || this.draggingTaskId;
          this.draggingTaskId = null;
          if (!taskId || taskId.startsWith("section:")) return;
          const dragged = this.tasks.find((x) => x.id === taskId && x.isYamlNote);
          if (!dragged) return;
          const targets =
            this.selectedTaskIds.size > 1 && this.selectedTaskIds.has(dragged.id)
              ? this.tasks.filter((x) => x.isYamlNote && this.selectedTaskIds.has(x.id))
              : [dragged];
          await onDropTasks(targets);
        })();
      });
    };

    // Todoist-style vertical Smart Views (Search blends seamlessly at top)
    const smartList = sidebar.createDiv({ cls: "pt-nav-list pt-smart-list" });
    const searchRow = smartList.createDiv({
      cls: "pt-nav-item",
      attr: iconOnly
        ? { "aria-label": "Search Pure Tasks (/)", "data-tooltip-position": "right" }
        : { title: "Search Pure Tasks (/)", "aria-label": "Search Pure Tasks" },
    });
    const applyModuleIconColor = (ico: HTMLElement, key: ModuleColorKey, isActive: boolean) => {
      if (!isActive && !this.plugin.settings.monochromeSidebar) {
        ico.setCssStyles({ color: `var(--pt-mod-${key}, ${DEFAULT_MODULE_COLORS[key]})` });
      }
    };

    const searchIco = searchRow.createSpan({ cls: "pt-nav-ico" });
    setIcon(searchIco, "search");
    applyModuleIconColor(searchIco, "search", false);
    searchRow.createSpan({ cls: "pt-nav-name", text: "Search" });
    searchRow.addEventListener("click", () => {
      this.sidebarOpenMobile = false;
      this.openSearchModal();
    });
    const smartItems: Array<{
      key: "inbox" | "today" | "scheduled" | "all";
      label: string;
      icon: string;
      count: number;
    }> = [
      { key: "inbox", label: "Inbox", icon: "inbox", count: this.getInboxCount() },
      { key: "today", label: "Today", icon: "star", count: this.getTodayCount() },
      { key: "scheduled", label: "Upcoming", icon: "calendar-days", count: this.getScheduledCount() },
      { key: "all", label: "All Tasks", icon: "layers", count: this.getAllOpenCount() },
    ];

    for (const s of smartItems) {
      const active = this.filter.kind === "smart" && this.filter.smart === s.key;
      const row = smartList.createDiv({ cls: `pt-nav-item ${active ? "is-active" : ""}` });
      applyIconTooltip(row, s.label, s.count);
      const ico = row.createSpan({ cls: "pt-nav-ico" });
      setIcon(ico, s.icon);
      applyModuleIconColor(ico, s.key, active);
      row.createSpan({ cls: "pt-nav-name", text: s.label });
      if (s.count > 0) {
        row.createSpan({ cls: "pt-nav-count", text: String(s.count) });
      }
      row.addEventListener("click", () => {
        this.setFilter({ kind: "smart", smart: s.key });
        this.sidebarOpenMobile = false;
        this.render();
      });

      if (s.key === "today") {
        attachNavDrop(row, async (dropped) => {
          const today = todayISO();
          for (const t of dropped) {
            await updateTaskDue(this.app, t, today);
          }
          await this.refresh();
        });
      } else if (s.key === "scheduled") {
        attachNavDrop(row, async (dropped) => {
          this.openDropScheduleModal(dropped);
        });
      } else if (s.key === "inbox") {
        const inboxProj = this.projects.find((p) => p.isInbox);
        if (inboxProj) {
          attachNavDrop(row, async (dropped) => {
            for (const t of dropped) {
              await moveTask(this.app, t, inboxProj.folderPath, "");
            }
            await this.refresh();
          });
        }
      }
    }

    // Shopping nav item (optional module controlled in plugin settings)
    if (this.plugin.settings.enableShoppingModule) {
      const shopActive = this.filter.kind === "shopping";
      const shopRow = smartList.createDiv({ cls: `pt-nav-item ${shopActive ? "is-active" : ""}` });
      applyIconTooltip(shopRow, "Shopping", this.shoppingData.totalOpen);
      const shopIco = shopRow.createSpan({ cls: "pt-nav-ico" });
      setIcon(shopIco, "shopping-cart");
      applyModuleIconColor(shopIco, "shopping", shopActive);
      shopRow.createSpan({ cls: "pt-nav-name", text: "Shopping" });
      if (this.shoppingData.totalOpen > 0) {
        shopRow.createSpan({ cls: "pt-nav-count", text: String(this.shoppingData.totalOpen) });
      }
      shopRow.addEventListener("click", () => {
        this.setFilter({ kind: "shopping" });
        this.sidebarOpenMobile = false;
        this.render();
      });
    }

    // Filters nav item
    const fltHomeActive = this.filter.kind === "filtersHome";
    const fltHomeRow = smartList.createDiv({ cls: `pt-nav-item ${fltHomeActive ? "is-active" : ""}` });
    applyIconTooltip(fltHomeRow, "Filters");
    const fltHomeIco = fltHomeRow.createSpan({ cls: "pt-nav-ico" });
    setIcon(fltHomeIco, "layout-grid");
    applyModuleIconColor(fltHomeIco, "filtersHome", fltHomeActive);
    fltHomeRow.createSpan({ cls: "pt-nav-name", text: "Filters" });
    fltHomeRow.addEventListener("click", () => {
      this.setFilter({ kind: "filtersHome" });
      this.sidebarOpenMobile = false;
      this.render();
    });

    // Dashboard nav item
    const dashActive = this.filter.kind === "dashboard";
    const dashRow = smartList.createDiv({ cls: `pt-nav-item ${dashActive ? "is-active" : ""}` });
    applyIconTooltip(dashRow, "Dashboard");
    const dashIco = dashRow.createSpan({ cls: "pt-nav-ico" });
    setIcon(dashIco, "bar-chart-2");
    applyModuleIconColor(dashIco, "dashboard", dashActive);
    dashRow.createSpan({ cls: "pt-nav-name", text: "Dashboard" });
    dashRow.addEventListener("click", () => {
      this.setFilter({ kind: "dashboard" });
      this.sidebarOpenMobile = false;
      this.render();
    });



    // Favorites section (pinned filters, tags, and projects)
    const favFilters = (this.plugin.settings.savedFilters || []).filter((f) => f.favorite);
    const favTagNames = this.plugin.settings.favoriteTags || [];
    const favProjPaths = new Set(this.plugin.settings.favoriteProjects || []);
    const favProjects = this.projects.filter((p) => !p.isInbox && favProjPaths.has(p.folderPath));

    if (favFilters.length > 0 || favTagNames.length > 0 || favProjects.length > 0) {
      sidebar.createDiv({ cls: "pt-nav-heading", text: "Favorites" });
      const favList = sidebar.createDiv({ cls: "pt-nav-list" });

      for (const sf of favFilters) {
        const active = this.filter.kind === "savedFilter" && this.filter.filterId === sf.id;
        const count = this.tasks.filter((t) => !t.completed && evaluateFilter(t, sf)).length;
        const row = favList.createDiv({ cls: `pt-nav-item ${active ? "is-active" : ""}` });
        applyIconTooltip(row, sf.name, count);
        const ico = row.createSpan({ cls: "pt-nav-ico" });
        setIcon(ico, sf.icon || "droplet");
        if (sf.color && !this.plugin.settings.monochromeSidebar) {
          ico.setCssStyles({ color: sf.color });
        }
        row.createSpan({ cls: "pt-nav-name", text: sf.name });
        if (count > 0) row.createSpan({ cls: "pt-nav-count", text: String(count) });
        this.attachFilterRowMenu(row, sf, () => this.openSavedFilter(sf));
      }

      for (const tag of favTagNames) {
        const active = this.filter.kind === "tag" && this.filter.tag.toLowerCase() === tag.toLowerCase();
        const count = this.tasks.filter(
          (t) => !t.completed && !t.isActiveChecklist && t.tags.some((x) => x.toLowerCase() === tag.toLowerCase())
        ).length;
        const row = favList.createDiv({ cls: `pt-nav-item ${active ? "is-active" : ""}` });
        applyIconTooltip(row, `#${tag}`, count);
        const ico = row.createSpan({ cls: "pt-nav-ico" });
        setIcon(ico, "tag");
        row.createSpan({ cls: "pt-nav-name", text: tag });
        if (count > 0) row.createSpan({ cls: "pt-nav-count", text: String(count) });
        row.addEventListener("click", () => {
          this.setFilter({ kind: "tag", tag });
          this.sidebarOpenMobile = false;
          this.render();
        });
      }

      for (const p of favProjects) {
        const active = this.filter.kind === "project" && this.filter.folderPath === p.folderPath;
        const row = favList.createDiv({ cls: `pt-nav-item ${active ? "is-active" : ""}` });
        applyIconTooltip(row, p.name, p.openCount);
        const ico = row.createSpan({ cls: "pt-nav-ico" });
        setIcon(ico, p.icon || "hash");
        if (!active && !this.plugin.settings.monochromeSidebar) ico.style.color = p.color;
        row.createSpan({ cls: "pt-nav-name", text: p.name });
        if (p.openCount > 0) row.createSpan({ cls: "pt-nav-count", text: String(p.openCount) });
        row.addEventListener("click", () => {
          this.setFilter({ kind: "project", folderPath: p.folderPath, name: p.name });
          this.sidebarOpenMobile = false;
          this.render();
        });
        attachNavDrop(row, async (dropped) => {
          for (const t of dropped) {
            await moveTask(this.app, t, p.folderPath, t.projectFolder === p.folderPath ? t.section : "");
          }
          await this.refresh();
        });
      }
    }

    // My Projects section (collapsible)
    const nonInboxProjects = this.projects.filter((p) => !p.isInbox);
    const projHeadRow = sidebar.createDiv({
      cls: "pt-nav-heading pt-nav-heading-row is-collapsible",
      attr: { title: this.projectsCollapsed ? "Expand Projects" : "Collapse Projects" },
    });
    const projHeadLeft = projHeadRow.createSpan({ cls: "pt-nav-heading-label" });
    projHeadLeft.createSpan({ text: "Projects" });
    const projChev = projHeadRow.createSpan({ cls: "pt-nav-heading-chev" });
    setIcon(projChev, this.projectsCollapsed ? "chevron-right" : "chevron-down");
    projHeadRow.addEventListener("click", () => {
      this.projectsCollapsed = !this.projectsCollapsed;
      this.render();
    });

    if (!this.projectsCollapsed) {
      const projList = sidebar.createDiv({ cls: "pt-nav-list" });

      for (const p of nonInboxProjects) {
        const active = this.filter.kind === "project" && this.filter.folderPath === p.folderPath;
        const row = projList.createDiv({ cls: `pt-nav-item pt-proj-row ${active ? "is-active" : ""}` });
        applyIconTooltip(row, p.name, p.openCount);

        const ico = row.createSpan({ cls: "pt-nav-ico" });
        setIcon(ico, p.icon || "hash");
        if (!active && !this.plugin.settings.monochromeSidebar) ico.style.color = p.color;

        row.createSpan({ cls: "pt-nav-name", text: p.name });

        if (p.openCount > 0) {
          row.createSpan({ cls: "pt-nav-count", text: String(p.openCount) });
        }

        row.addEventListener("click", () => {
          this.setFilter({ kind: "project", folderPath: p.folderPath, name: p.name });
          this.sidebarOpenMobile = false;
          this.render();
        });
        row.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          this.showProjectMenu(e, p);
        });
        attachNavDrop(row, async (dropped) => {
          for (const t of dropped) {
            await moveTask(this.app, t, p.folderPath, t.projectFolder === p.folderPath ? t.section : "");
          }
          await this.refresh();
        });
      }
    }

    // Unified Checklists section (collapsible): Templates, subtle hairline if active checklists exist, then running checklists
    const chkHeadRow = sidebar.createDiv({
      cls: "pt-nav-heading pt-nav-heading-row is-collapsible",
      attr: { title: this.checklistsCollapsed ? "Expand Checklists" : "Collapse Checklists" },
    });
    const chkHeadLeft = chkHeadRow.createSpan({ cls: "pt-nav-heading-label" });
    chkHeadLeft.createSpan({ text: "Checklists" });
    const chkChev = chkHeadRow.createSpan({ cls: "pt-nav-heading-chev" });
    setIcon(chkChev, this.checklistsCollapsed ? "chevron-right" : "chevron-down");
    chkHeadRow.addEventListener("click", () => {
      this.checklistsCollapsed = !this.checklistsCollapsed;
      this.render();
    });

    if (!this.checklistsCollapsed) {
      const chkNav = sidebar.createDiv({ cls: "pt-nav-list" });
      const tplActive = this.filter.kind === "templates";
      const tplRow = chkNav.createDiv({
        cls: `pt-nav-item ${tplActive ? "is-active" : ""}`,
      });
      applyIconTooltip(tplRow, "Templates", this.templates.length);
      const tplIco = tplRow.createSpan({ cls: "pt-nav-ico" });
      setIcon(tplIco, "copy");
      applyModuleIconColor(tplIco, "templates", tplActive);
      tplRow.createSpan({ cls: "pt-nav-name", text: "Templates" });
      tplRow.createSpan({ cls: "pt-nav-count", text: String(this.templates.length) });
      tplRow.addEventListener("click", () => {
        this.setFilter({ kind: "templates" });
        this.sidebarOpenMobile = false;
        this.render();
      });

      if (this.activeChecklists.length > 0) {
        chkNav.createDiv({ cls: "pt-nav-divider" });
        for (const a of this.activeChecklists) {
          const active = this.filter.kind === "active" && this.filter.filePath === a.filePath;
          const row = chkNav.createDiv({ cls: `pt-nav-item ${active ? "is-active" : ""}` });
          applyIconTooltip(row, a.name, `${a.totalCount - a.openCount}/${a.totalCount}`);
          const ico = row.createSpan({ cls: "pt-nav-ico" });
          setIcon(ico, "list-checks");
          row.createSpan({ cls: "pt-nav-name", text: a.name });
          row.createSpan({ cls: "pt-nav-count", text: `${a.totalCount - a.openCount}/${a.totalCount}` });
          row.addEventListener("click", () => {
            this.setFilter({ kind: "active", filePath: a.filePath, name: a.name });
            this.sidebarOpenMobile = false;
            this.render();
          });
        }
      }
    }
  }

  private showRescheduleOverdueMenu(e: MouseEvent, overdueTasks: PureTask[]): void {
    e.stopPropagation();
    if (overdueTasks.length === 0) return;
    this.closeColumnMenu();

    const trigger = e.currentTarget as HTMLElement | null;
    const rect = trigger?.getBoundingClientRect();
    const pop = document.body.createDiv({ cls: "pt-col-popover pt-resched-popover" });
    pop.setCssProps({
      "--pt-accent": "var(--interactive-accent)",
      "--pt-col-pop-left": `${Math.round(rect ? rect.right - 220 : e.clientX)}px`,
      "--pt-col-pop-top": `${Math.round(rect ? rect.bottom + 6 : e.clientY + 6)}px`,
    });

    const today = todayISO();
    const todayDate = parseDateISO(today);
    const tomorrow = formatDateISO(addDays(todayDate, 1));
    const nextMonDelta = (8 - todayDate.getDay()) % 7 || 7;
    const nextMon = formatDateISO(addDays(todayDate, nextMonDelta));
    const nextSatDelta = (6 - todayDate.getDay() + 7) % 7 || 7;
    const nextSat = formatDateISO(addDays(todayDate, nextSatDelta));

    const applyBulkDue = async (targetDate: string | null) => {
      for (const t of overdueTasks) {
        await updateTaskDue(this.app, t, targetDate);
      }
      await this.refresh();
    };

    const addOption = (iconName: string, label: string, rightText: string, targetDate: string | null) => {
      const btn = pop.createEl("button", {
        cls: "pt-col-pop-item",
        attr: { type: "button" },
      });
      const ico = btn.createSpan({ cls: "pt-col-pop-ico" });
      setIcon(ico, iconName);
      btn.createSpan({ cls: "pt-col-pop-lbl", text: label });
      if (rightText) {
        btn.createSpan({ cls: "pt-resched-sub", text: rightText });
      }
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.closeColumnMenu();
        void applyBulkDue(targetDate);
      });
    };

    addOption("calendar-check-2", "Today", formatHumanDate(today), today);
    addOption("sun", "Tomorrow", formatHumanDate(tomorrow), tomorrow);
    addOption("calendar-days", "Next Week", formatHumanDate(nextMon), nextMon);
    addOption("sofa", "Next Weekend", formatHumanDate(nextSat), nextSat);

    pop.createDiv({ cls: "pt-col-pop-sep" });
    const pickRow = pop.createDiv({ cls: "pt-resched-pick-row" });
    const pickLbl = pickRow.createSpan({ cls: "pt-resched-pick-lbl", text: "Pick Date" });
    pickLbl.setAttr("aria-hidden", "true");
    const dateInput = pickRow.createEl("input", {
      cls: "pt-resched-date-input",
      attr: { type: "date", value: today, "aria-label": "Pick reschedule date" },
    });
    dateInput.addEventListener("change", () => {
      if (!dateInput.value) return;
      const chosen = dateInput.value;
      this.closeColumnMenu();
      void applyBulkDue(chosen);
    });

    pop.createDiv({ cls: "pt-col-pop-sep" });
    addOption("x", "Clear Due Dates", "", null);

    const popRect = pop.getBoundingClientRect();
    const clampedLeft = Math.max(12, Math.min(popRect.left, window.innerWidth - popRect.width - 12));
    const clampedTop = Math.max(12, Math.min(popRect.top, window.innerHeight - popRect.height - 12));
    pop.setCssProps({
      "--pt-col-pop-left": `${Math.round(clampedLeft)}px`,
      "--pt-col-pop-top": `${Math.round(clampedTop)}px`,
    });

    const onOutside = (ev: MouseEvent) => {
      if (!pop.contains(ev.target as Node)) this.closeColumnMenu();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") this.closeColumnMenu();
    };
    window.setTimeout(() => {
      document.addEventListener("mousedown", onOutside);
      document.addEventListener("keydown", onKey);
    }, 0);

    this.activeColumnMenuCleanup = () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
      pop.remove();
    };
  }

  private renderMain(main: HTMLElement): void {
    // Header bar
    const header = main.createDiv({ cls: "pt-header" });
    const left = header.createDiv({ cls: "pt-header-left" });

    const menuBtn = left.createEl("button", {
      cls: "pt-icon-btn pt-header-icon-btn pt-hamburger-btn",
      attr: {
        type: "button",
        title: "Navigation Menu",
        "aria-label": "Toggle navigation menu",
        "aria-expanded": this.sidebarOpenMobile ? "true" : "false",
      },
    });
    setIcon(menuBtn, "menu");
    menuBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.sidebarOpenMobile = !this.sidebarOpenMobile;
      this.render();
    });

    if (this.filter.kind === "completedDrilldown") {
      const backBtn = left.createEl("button", {
        cls: "pt-dash-back-btn",
        attr: { title: "Back to Dashboard", "aria-label": "Back to Dashboard" },
      });
      const backIco = backBtn.createSpan({ cls: "pt-pill-ico" });
      setIcon(backIco, "arrow-left");
      backBtn.createSpan({ text: "Dashboard" });
      backBtn.addEventListener("click", () => {
        this.setFilter({ kind: "dashboard" });
        this.render();
      });
    }

    if (this.filter.kind === "project") {
      const currentProj = this.projects.find((p) => p.folderPath === (this.filter as { folderPath: string }).folderPath);
      if (currentProj) {
        const titleIco = left.createSpan({ cls: "pt-title-ico" });
        setIcon(titleIco, currentProj.icon || "hash");
        titleIco.style.color = currentProj.color;
        titleIco.addEventListener("click", () => new ProjectStyleModal(this.app, this.plugin, currentProj).open());
      }
    }

    const activeSavedFilter =
      this.filter.kind === "savedFilter"
        ? (this.plugin.settings.savedFilters || []).find((f) => f.id === (this.filter as { filterId: string }).filterId) ?? null
        : null;

    if (activeSavedFilter) {
      const titleIco = left.createSpan({
        cls: "pt-title-ico",
        attr: { title: "Customize Icon & Color", "aria-label": "Customize Icon & Color" },
      });
      setIcon(titleIco, activeSavedFilter.icon || "droplet");
      if (activeSavedFilter.color) {
        titleIco.setCssStyles({ color: activeSavedFilter.color });
      }
      titleIco.addEventListener("click", () => this.openFilterStyleModal(activeSavedFilter));
    }

    const titleText =
      this.filter.kind === "smart"
        ? { today: "Today", scheduled: "Upcoming", all: "All Tasks", inbox: "Inbox" }[this.filter.smart]
        : this.filter.kind === "templates"
        ? "Templates"
        : this.filter.kind === "filtersHome"
        ? "Filters"
        : this.filter.kind === "dashboard"
        ? "Dashboard"
        : this.filter.kind === "shopping"
        ? "Shopping"
        : this.filter.kind === "savedFilter"
        ? activeSavedFilter?.name || "Filter"
        : this.filter.kind === "tag"
        ? this.filter.tag
        : this.filter.kind === "completedDrilldown"
        ? this.filter.label
        : this.filter.name;

    left.createEl("h1", { cls: "pt-title", text: titleText });
    const isTaskView =
      this.filter.kind !== "templates" &&
      this.filter.kind !== "filtersHome" &&
      this.filter.kind !== "dashboard" &&
      this.filter.kind !== "shopping" &&
      this.filter.kind !== "completedDrilldown";
    this.resultCountEl =
      isTaskView || this.filter.kind === "completedDrilldown"
        ? left.createSpan({ cls: "pt-result-count" })
        : null;

    const actions = header.createDiv({ cls: "pt-header-actions" });

    // Bulk "Reschedule overdue" action in Today view when overdue tasks exist
    if (this.filter.kind === "smart" && this.filter.smart === "today") {
      const today = todayISO();
      const overdueTasks = this.tasks.filter(
        (t) =>
          t.isYamlNote &&
          !t.completed &&
          t.status !== "Done" &&
          t.status !== "Canceled" &&
          t.dueDate !== null &&
          t.dueDate < today
      );
      if (overdueTasks.length > 0) {
        const reschedBtn = actions.createEl("button", {
          cls: "pt-resched-btn",
          attr: {
            type: "button",
            title: `Reschedule ${overdueTasks.length} overdue ${overdueTasks.length === 1 ? "task" : "tasks"}`,
            "aria-label": `Reschedule ${overdueTasks.length} overdue tasks`,
          },
        });
        const rIco = reschedBtn.createSpan({ cls: "pt-resched-ico" });
        setIcon(rIco, "calendar-clock");
        reschedBtn.createSpan({ text: `Reschedule (${overdueTasks.length})` });
        reschedBtn.addEventListener("click", (e) => {
          this.showRescheduleOverdueMenu(e, overdueTasks);
        });
      }
    }

    // Shopping view header controls (Active List | Plan Trip segmented toggle, Clear Bought)
    if (this.filter.kind === "shopping") {
      if (this.shoppingData.totalOpen > 0) {
        left.createSpan({
          cls: "pt-result-count",
          text: `${this.shoppingData.totalOpen} ${this.shoppingData.totalOpen === 1 ? "item" : "items"}`,
        });
      }
      const seg = actions.createDiv({ cls: "pt-add-drawer-seg pt-shop-header-seg" });
      const activeBtn = seg.createEl("button", {
        cls: `pt-add-drawer-tab ${this.shoppingState.mode === "active" ? "is-active" : ""}`,
        text: "Active List",
        attr: { type: "button" },
      });
      activeBtn.addEventListener("click", () => {
        this.shoppingState.mode = "active";
        this.render();
      });
      const pantryBtn = seg.createEl("button", {
        cls: `pt-add-drawer-tab ${this.shoppingState.mode === "pantry" ? "is-active" : ""}`,
        text: "Plan Trip",
        attr: { type: "button" },
      });
      pantryBtn.addEventListener("click", () => {
        this.shoppingState.mode = "pantry";
        this.render();
      });

      if (this.shoppingState.mode === "active" && this.shoppingData.totalCompleted > 0) {
        const clrAll = actions.createEl("button", {
          cls: "pt-shop-header-action",
          text: "Clear Bought",
          attr: { type: "button" },
        });
        clrAll.addEventListener("click", () => {
          void (async () => {
            for (const s of this.shoppingData.stores) {
              if (s.completedCount > 0) await clearCompletedInStore(this.app, s.filePath);
            }
            await this.refresh();
          })();
        });
      }
    }

    // Unified Rapid-Add button (Task / Project / Template, or Item / Store in Shopping)
    const isAddOpen =
      this.filter.kind === "shopping" ? this.shoppingState.addDrawerOpen : this.addDrawerOpen;
    const addBtn = actions.createEl("button", {
      cls: `pt-icon-btn pt-header-icon-btn pt-add-drawer-btn ${isAddOpen ? "is-open" : ""}`,
      attr: {
        type: "button",
        title:
          this.filter.kind === "shopping"
            ? isAddOpen
              ? "Close quick add"
              : "Add Shopping Item or Store"
            : isAddOpen
            ? "Close quick add"
            : "Add Task, Project, or Template",
        "aria-label":
          this.filter.kind === "shopping"
            ? isAddOpen
              ? "Close quick add"
              : "Add Shopping Item or Store"
            : isAddOpen
            ? "Close quick add"
            : "Add Task, Project, or Template",
      },
    });
    setIcon(addBtn, "plus-circle");
    addBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (this.filter.kind === "shopping") {
        this.shoppingState.addDrawerOpen = !this.shoppingState.addDrawerOpen;
        if (this.shoppingState.addDrawerOpen) {
          this.shoppingState.mode = "active";
          this.shoppingState.addDrawerStatusMsg = "";
          this.shoppingState.focusQuickAdd = true;
        }
        this.render();
      } else if (this.addDrawerOpen) {
        this.closeAddDrawer();
      } else {
        this.openAddDrawer();
      }
    });

    if (activeSavedFilter) {
      const editFltBtn = actions.createEl("button", {
        cls: "pt-icon-btn pt-header-icon-btn",
        attr: { title: "Edit filter rules", "aria-label": "Edit filter rules" },
      });
      setIcon(editFltBtn, "pencil");
      editFltBtn.addEventListener("click", () => this.openFilterEditor(activeSavedFilter));
    }

    const hasViewPopover = isTaskView || this.filter.kind === "shopping";

    // Pomodoro quick-launch mini timer button: keep in header when running/paused
    // or on views without the ≡ View popover; otherwise lives in the ≡ popover tool strip.
    let pomoHdrBtn: HTMLButtonElement | null = null;
    if (this.plugin.settings.enablePomodoroModule !== false && this.filter.kind !== "shopping") {
      const snap = this.plugin.pomodoro.getSnapshot();
      if (!hasViewPopover || snap.status !== "idle") {
        pomoHdrBtn = actions.createEl("button", {
          cls: `pt-icon-btn pt-header-icon-btn pt-pomo-hdr-btn ${snap.status === "running" ? "is-running" : ""} ${snap.phase === "shortBreak" ? "is-break" : ""} ${snap.phase === "longBreak" ? "is-long-break" : ""}`,
          attr: {
            title:
              snap.status !== "idle"
                ? `Pomodoro (${formatPomodoroTime(snap.remainingSec)})`
                : "Pomodoro Timer",
            "aria-label": "Pomodoro Timer",
          },
        });
        pomoHdrBtn.setCssProps({
          "--pt-pomo-focus": snap.settings.focusColor,
          "--pt-pomo-break": snap.settings.breakColor,
          "--pt-pomo-long-break": snap.settings.longBreakColor,
        });
        setIcon(pomoHdrBtn, "timer");
        pomoHdrBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          this.plugin.togglePomodoroPopover(pomoHdrBtn, e.clientX, e.clientY, {
            initialMode: "timer",
          });
        });
      }
    }

    this.pomodoroChromeUnsub?.();
    this.pomodoroChromeUnsub = null;
    if (this.plugin.settings.enablePomodoroModule !== false) {
      const hdrBtn = pomoHdrBtn;
      const initSnap = this.plugin.pomodoro.getSnapshot();
      let lastPomoSig = `${initSnap.target.kind === "task" ? initSnap.target.taskId : ""}|${initSnap.status}|${initSnap.phase}|${initSnap.todayWorkCount}`;
      this.pomodoroChromeUnsub = this.plugin.pomodoro.subscribe((snap) => {
        if (hdrBtn) {
          hdrBtn.toggleClass("is-running", snap.status === "running");
          hdrBtn.toggleClass("is-break", snap.phase === "shortBreak");
          hdrBtn.toggleClass("is-long-break", snap.phase === "longBreak");
          hdrBtn.setCssProps({
            "--pt-pomo-focus": snap.settings.focusColor,
            "--pt-pomo-break": snap.settings.breakColor,
            "--pt-pomo-long-break": snap.settings.longBreakColor,
          });
          hdrBtn.setAttr(
            "title",
            snap.status !== "idle"
              ? `Pomodoro (${formatPomodoroTime(snap.remainingSec)})`
              : "Pomodoro Timer"
          );
        }
        const nextSig = `${snap.target.kind === "task" ? snap.target.taskId : ""}|${snap.status}|${snap.phase}|${snap.todayWorkCount}`;
        if (nextSig !== lastPomoSig) {
          lastPomoSig = nextSig;
          this.render();
        }
      });
    }

    // Compact Done pill in header only while Multi-Select is actively on
    if ((isTaskView && this.filter.kind !== "active") || this.filter.kind === "shopping") {
      const isShop = this.filter.kind === "shopping";
      const selActive = isShop
        ? this.shoppingState.selectMode ||
          this.shoppingState.selectedIds.size > 0 ||
          this.shoppingState.selectedPantryTitles.size > 0
        : this.selectMode || this.selectedTaskIds.size > 0;
      if (selActive) {
        const exitSelBtn = actions.createEl("button", {
          cls: "pt-header-mode-pill",
          attr: { type: "button", title: "Exit multi-select", "aria-label": "Exit multi-select" },
        });
        const ico = exitSelBtn.createSpan({ cls: "pt-shop-mini-ico" });
        setIcon(ico, "check-square");
        exitSelBtn.createSpan({ text: "Done" });
        exitSelBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          if (isShop) {
            this.shoppingState.selectMode = false;
            this.shoppingState.selectedIds.clear();
            this.shoppingState.selectedPantryTitles.clear();
          } else {
            this.selectMode = false;
            this.selectedTaskIds.clear();
            this.lastSelectedTaskId = null;
          }
          this.render();
        });
      }
    }

    // Project actions menu (customize, move project into another project as a column)
    if (this.filter.kind === "project") {
      const currentProj = this.projects.find(
        (p) => p.folderPath === (this.filter as { folderPath: string }).folderPath
      );
      if (currentProj && !currentProj.isInbox) {
        const projMenuBtn = actions.createEl("button", {
          cls: "pt-icon-btn pt-header-icon-btn",
          attr: { title: "Project options", "aria-label": "Project options" },
        });
        setIcon(projMenuBtn, "more-horizontal");
        projMenuBtn.addEventListener("click", (e) => this.showProjectMenu(e, currentProj));
      }
    }

    // Active checklist Discard button
    if (this.filter.kind === "active") {
      const filePath = this.filter.filePath;
      const discardBtn = actions.createEl("button", { cls: "pt-btn pt-btn-primary", text: "Finish & Discard" });
      discardBtn.addEventListener("click", () => { void (async () => {
        await discardActiveChecklist(this.app, filePath);
        this.setFilter({ kind: "smart", smart: "today" });
        await this.refresh();
      })(); });
    }

    if (hasViewPopover) {
      // Streamlined 3-line menu button housing View, Layout, Properties & Quick Tools
      const viewWrap = actions.createDiv({ cls: "pt-view-wrap" });
      const viewBtn = viewWrap.createEl("button", {
        cls: `pt-icon-btn pt-header-icon-btn pt-view-btn ${this.viewMenuOpen ? "is-open" : ""}`,
        attr: { title: "View & tools", "aria-label": "View and tools menu" },
      });
      setIcon(viewBtn, "menu");

      viewBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.viewMenuOpen = !this.viewMenuOpen;
        if (!this.viewMenuOpen) this.propsDropdownOpen = false;
        this.render();
      });

      if (this.viewMenuOpen) {
        this.renderViewPopover(viewWrap);
      }
    }

    // AI icon button stays in header only on views without the ≡ popover (Dashboard, Templates, etc.)
    if (isAiEnabled(this.plugin.settings) && !hasViewPopover) {
      const aiDumpBtn = actions.createEl("button", {
        cls: "pt-icon-btn pt-header-icon-btn",
        attr: { title: "AI Quick Tasks — split notes into tasks", "aria-label": "AI Quick Tasks" },
      });
      setIcon(aiDumpBtn, "sparkles");
      aiDumpBtn.addEventListener("click", () => {
        new BrainDumpModal(this.app, this.plugin, this.projects, this.tasks, async () => {
          await this.refresh();
        }).open();
      });
    }

    // Close popovers when clicking main area
    main.addEventListener("click", () => {
      if (this.viewMenuOpen) {
        this.viewMenuOpen = false;
        this.render();
      }
    });

    // Sticky Rapid-Entry Add Drawer (directly below header, stays open across rapid entries)
    if (this.addDrawerOpen) {
      this.renderAddDrawer(main);
    }

    // Body area
    const bodyEl = main.createDiv({ cls: "pt-body" });
    this.attachShiftDragMarquee(bodyEl);
    if (this.filter.kind === "templates") {
      this.renderTemplatesView(bodyEl);
    } else if (this.filter.kind === "filtersHome") {
      this.renderFiltersHomeView(bodyEl);
    } else if (this.filter.kind === "dashboard") {
      this.renderDashboardView(bodyEl);
    } else if (this.filter.kind === "shopping") {
      renderShoppingWorkspace(
        bodyEl,
        this.app,
        this.plugin,
        this.shoppingData,
        this.shoppingState,
        () => this.render(),
        async () => {
          await this.refresh();
        }
      );
    } else if (this.filter.kind === "completedDrilldown") {
      this.renderCompletedDrilldownView(bodyEl);
    } else {
      this.renderTaskArea(bodyEl);
    }
  }

  private attachShiftDragMarquee(bodyEl: HTMLElement): void {
    bodyEl.addEventListener("pointerdown", (e) => {
      if (!e.shiftKey || e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (target && target.closest("input, textarea, select, button, .pt-add-drawer-card, .pt-view-popover, .pt-shop-aisle-pop")) {
        return;
      }

      const isShop = this.filter.kind === "shopping";
      const isTaskSelectable =
        this.filter.kind !== "templates" &&
        this.filter.kind !== "filtersHome" &&
        this.filter.kind !== "dashboard" &&
        this.filter.kind !== "completedDrilldown" &&
        this.filter.kind !== "active" &&
        !isShop;
      if (!isShop && !isTaskSelectable) return;

      const startX = e.clientX;
      const startY = e.clientY;
      let active = false;
      let box: HTMLDivElement | null = null;
      const hitEls = new Set<HTMLElement>();

      const getTargets = (): HTMLElement[] => {
        if (isShop) {
          if (this.shoppingState.mode === "pantry") {
            return Array.from(bodyEl.querySelectorAll<HTMLElement>(".pt-shop-pantry-tile[data-pantry-title]"));
          }
          return Array.from(
            bodyEl.querySelectorAll<HTMLElement>(".pt-shop-item[data-shop-id], .pt-shop-card[data-shop-id]")
          );
        }
        return Array.from(bodyEl.querySelectorAll<HTMLElement>(".pt-row[data-task-id]"));
      };

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!active) {
          if (Math.hypot(dx, dy) < 6) return;
          active = true;
          box = document.body.createDiv({ cls: "pt-marquee-box" });
          document.body.addClass("pt-is-marquee-selecting");
        }
        if (!box) return;
        const left = Math.min(startX, ev.clientX);
        const top = Math.min(startY, ev.clientY);
        const width = Math.abs(dx);
        const height = Math.abs(dy);
        box.setCssStyles({
          left: `${left}px`,
          top: `${top}px`,
          width: `${width}px`,
          height: `${height}px`,
        });

        const right = left + width;
        const bottom = top + height;
        for (const el of getTargets()) {
          const r = el.getBoundingClientRect();
          const overlaps = !(r.right < left || r.left > right || r.bottom < top || r.top > bottom);
          if (overlaps) {
            hitEls.add(el);
            el.addClass("is-marquee-hit");
          } else {
            hitEls.delete(el);
            el.removeClass("is-marquee-hit");
          }
        }
      };

      const onEnd = (endEv: PointerEvent) => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onEnd);
        window.removeEventListener("pointercancel", onEnd);
        document.body.removeClass("pt-is-marquee-selecting");
        box?.remove();

        if (!active) return;
        for (const el of hitEls) el.removeClass("is-marquee-hit");

        if (hitEls.size > 0) {
          const deferBulkBar = endEv.shiftKey && !this.selectMode && !this.shoppingState.selectMode;
          if (deferBulkBar) {
            this.shiftSelectHeld = true;
          }
          if (isShop) {
            if (!deferBulkBar) this.shoppingState.selectMode = true;
            if (this.shoppingState.mode === "pantry") {
              for (const el of hitEls) {
                const title = el.getAttribute("data-pantry-title");
                if (title) this.shoppingState.selectedPantryTitles.add(title);
              }
            } else {
              for (const el of hitEls) {
                const sid = el.getAttribute("data-shop-id");
                if (sid) this.shoppingState.selectedIds.add(sid);
              }
            }
          } else {
            if (!deferBulkBar) this.selectMode = true;
            for (const el of hitEls) {
              const tid = el.getAttribute("data-task-id");
              if (tid) this.selectedTaskIds.add(tid);
            }
          }
          this.render();
        }
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onEnd);
      window.addEventListener("pointercancel", onEnd);
    });
  }

  private attachBoardColumnResizer(col: HTMLElement, board: HTMLElement): void {
    const handle = col.createDiv({
      cls: "pt-board-col-resizer",
      attr: {
        title: "Drag to resize all columns • Double-click to reset",
        "aria-label": "Resize board columns",
      },
    });

    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      const startX = e.clientX;
      const startW = this.plugin.settings.boardColWidth ?? 280;
      let latestW = startW;

      handle.addClass("is-resizing");
      board.addClass("is-col-resizing");

      const onMove = (ev: PointerEvent) => {
        const delta = ev.clientX - startX;
        latestW = Math.round(Math.max(200, Math.min(520, startW + delta)));
        board.setCssProps({ "--pt-board-col-w": `${latestW}px` });
      };

      const onEnd = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onEnd);
        window.removeEventListener("pointercancel", onEnd);
        handle.removeClass("is-resizing");
        board.removeClass("is-col-resizing");
        if (latestW !== startW) {
          this.plugin.settings.boardColWidth = latestW;
          void this.plugin.saveData(this.plugin.settings);
        }
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onEnd);
      window.addEventListener("pointercancel", onEnd);
    });

    handle.addEventListener("dblclick", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.plugin.settings.boardColWidth = 280;
      board.setCssProps({ "--pt-board-col-w": "280px" });
      void this.plugin.saveData(this.plugin.settings);
    });
  }

  private renderViewPopover(anchor: HTMLElement): void {
    const pop = anchor.createDiv({ cls: "pt-view-popover" });
    pop.addEventListener("click", (e) => e.stopPropagation());

    const isShoppingView = this.filter.kind === "shopping";

    // Top-level 2-tab bar (View | Theme or View | Store Colors) — no hidden "..." drawer
    const topTabs = pop.createDiv({ cls: "pt-pop-tabs" });
    const viewTabBtn = topTabs.createEl("button", {
      cls: `pt-pop-tab ${!this.viewAdvancedOpen ? "is-active" : ""}`,
      text: "View",
      attr: { type: "button" },
    });
    viewTabBtn.addEventListener("click", () => {
      if (!this.viewAdvancedOpen) return;
      this.viewAdvancedOpen = false;
      this.render();
    });
    const styleTabBtn = topTabs.createEl("button", {
      cls: `pt-pop-tab ${this.viewAdvancedOpen ? "is-active" : ""}`,
      text: isShoppingView ? "Store Colors" : "Theme",
      attr: { type: "button" },
    });
    styleTabBtn.addEventListener("click", () => {
      if (this.viewAdvancedOpen) return;
      this.viewAdvancedOpen = true;
      this.render();
    });

    const renderAdvancedDrawer = () => {
      const drawer = pop.createDiv({ cls: "pt-pop-tab-body" });

      if (isShoppingView) {
        const namedStores = this.shoppingData.stores.filter((s) => !s.isUnassigned);
        const storeColors = this.plugin.settings.storeColors || {};
        const stHead = drawer.createDiv({ cls: "pt-pop-row" });
        stHead.createSpan({ cls: "pt-pop-heading", text: "Store Colors" });
        const stHeadActs = stHead.createDiv({ cls: "pt-shop-pop-head-acts" });
        const autoColorsBtn = stHeadActs.createEl("button", { cls: "pt-link-btn", text: "Auto" });
        autoColorsBtn.addEventListener("click", () => { void (async () => {
          const next: Record<string, string> = {};
          namedStores.forEach((s, i) => {
            next[s.name] = DEFAULT_STORE_COLOR_PALETTE[i % DEFAULT_STORE_COLOR_PALETTE.length];
          });
          this.plugin.settings.storeColors = next;
          await this.plugin.saveSettings();
        })(); });
        const resetStBtn = stHeadActs.createEl("button", { cls: "pt-link-btn", text: "Reset" });
        resetStBtn.addEventListener("click", () => { void (async () => {
          this.plugin.settings.storeColors = {};
          await this.plugin.saveSettings();
        })(); });

        const stList = drawer.createDiv({ cls: "pt-pop-prio-list" });
        if (namedStores.length === 0) {
          stList.createDiv({ cls: "pt-shop-pop-sub", text: "Add stores to assign colors." });
        }
        namedStores.forEach((store, idx) => {
          const row = stList.createDiv({ cls: "pt-pop-row" });
          row.createSpan({ cls: "pt-pop-label", text: store.name });
          const assigned = storeColors[store.name] || "";
          const fallback = DEFAULT_STORE_COLOR_PALETTE[idx % DEFAULT_STORE_COLOR_PALETTE.length];
          const swatch = row.createEl("label", {
            cls: `pt-prio-color-btn ${assigned ? "" : "is-dimmed"}`,
            attr: { title: assigned ? `Change color for ${store.name}` : `Assign color to ${store.name}` },
          });
          swatch.setCssStyles({ backgroundColor: assigned || "var(--background-modifier-border)" });
          const picker = swatch.createEl("input", {
            cls: "pt-color-overlay-input",
            attr: {
              type: "color",
              value: /^#[0-9a-f]{6}$/i.test(assigned) ? assigned : fallback,
              "aria-label": `Change color for ${store.name}`,
            },
          });
          picker.addEventListener("input", () => {
            swatch.setCssStyles({ backgroundColor: picker.value });
            swatch.removeClass("is-dimmed");
          });
          picker.addEventListener("change", () => { void (async () => {
            this.plugin.settings.storeColors = {
              ...(this.plugin.settings.storeColors || {}),
              [store.name]: picker.value,
            };
            await this.plugin.saveSettings();
          })(); });
        });

        // Aisle Column surface color (mirrors Navigation Bar color picker)
        const railHead = drawer.createDiv({ cls: "pt-pop-row pt-pop-divider" });
        railHead.createSpan({ cls: "pt-pop-heading", text: "Aisle Column" });
        const resetRailBtn = railHead.createEl("button", { cls: "pt-link-btn", text: "Reset" });
        resetRailBtn.addEventListener("click", () => { void (async () => {
          this.plugin.settings.pantryRailColor = "";
          await this.plugin.saveSettings();
        })(); });

        const railRow = drawer.createDiv({ cls: "pt-pop-row" });
        railRow.createSpan({ cls: "pt-pop-label", text: "Column Color" });
        const railCol = this.plugin.settings.pantryRailColor || "";
        const railFallback = "#f4f4f5";
        const railSwatch = railRow.createEl("label", {
          cls: `pt-prio-color-btn pt-surface-swatch ${railCol ? "" : "is-dimmed"}`,
          attr: { title: "Change color for Aisle Column" },
        });
        railSwatch.setCssStyles({ backgroundColor: railCol || "var(--background-secondary)" });
        const railPicker = railSwatch.createEl("input", {
          cls: "pt-color-overlay-input",
          attr: {
            type: "color",
            value: /^#[0-9a-f]{6}$/i.test(railCol) ? railCol : railFallback,
            "aria-label": "Change color for Aisle Column",
          },
        });
        railPicker.addEventListener("input", () => {
          railSwatch.setCssStyles({ backgroundColor: railPicker.value });
          railSwatch.removeClass("is-dimmed");
          this.contentEl.setCssProps({ "--pt-pantry-rail-bg": railPicker.value });
        });
        railPicker.addEventListener("change", () => { void (async () => {
          this.plugin.settings.pantryRailColor = railPicker.value;
          await this.plugin.saveSettings();
        })(); });
        return;
      }

      // Segmented sub-tabs inside drawer (Theme | Colors | Modules)
      const drawerTabs = drawer.createDiv({ cls: "pt-pop-tabs pt-pop-drawer-tabs is-three-tabs" });
      const drawerTabDefs: Array<{ key: "appearance" | "colors" | "modules"; label: string }> = [
        { key: "appearance", label: "Theme" },
        { key: "colors", label: "Colors" },
        { key: "modules", label: "Modules" },
      ];
      for (const tab of drawerTabDefs) {
        const tabBtn = drawerTabs.createEl("button", {
          cls: `pt-pop-tab ${this.viewAdvancedTab === tab.key ? "is-active" : ""}`,
          text: tab.label,
          attr: { type: "button" },
        });
        tabBtn.addEventListener("click", () => {
          this.viewAdvancedTab = tab.key;
          this.render();
        });
      }

      if (this.viewAdvancedTab === "modules") {
        const modHead = drawer.createDiv({ cls: "pt-pop-row" });
        modHead.createSpan({ cls: "pt-pop-heading", text: "Module Icons" });
        const resetModBtn = modHead.createEl("button", { cls: "pt-link-btn", text: "Reset" });
        resetModBtn.addEventListener("click", () => { void (async () => {
          this.plugin.settings.moduleColors = { ...DEFAULT_MODULE_COLORS };
          await this.plugin.saveSettings();
        })(); });

        if (this.plugin.settings.monochromeSidebar) {
          const hint = drawer.createDiv({ cls: "pt-pop-mono-hint" });
          hint.createSpan({ text: "Monochrome sidebars are on." });
          const offBtn = hint.createEl("button", {
            cls: "pt-link-btn",
            text: "Show colors",
            attr: { type: "button" },
          });
          offBtn.addEventListener("click", () => { void (async () => {
            this.plugin.settings.monochromeSidebar = false;
            await this.plugin.saveSettings();
          })(); });
        }

        const modList = drawer.createDiv({ cls: "pt-pop-prio-list" });
        const mColors = { ...DEFAULT_MODULE_COLORS, ...(this.plugin.settings.moduleColors || {}) };
        const modItems: Array<{ key: ModuleColorKey; label: string; icon: string }> = [
          { key: "search", label: "Search", icon: "search" },
          { key: "inbox", label: "Inbox", icon: "inbox" },
          { key: "today", label: "Today", icon: "star" },
          { key: "scheduled", label: "Upcoming", icon: "calendar-days" },
          { key: "all", label: "All Tasks", icon: "layers" },
          ...(this.plugin.settings.enableShoppingModule
            ? [{ key: "shopping" as ModuleColorKey, label: "Shopping", icon: "shopping-cart" }]
            : []),
          { key: "filtersHome", label: "Filters", icon: "layout-grid" },
          { key: "dashboard", label: "Dashboard", icon: "bar-chart-2" },
          { key: "templates", label: "Templates", icon: "copy" },
        ];

        for (const item of modItems) {
          const row = modList.createDiv({ cls: "pt-pop-row" });
          const left = row.createDiv({ cls: "pt-pop-mod-left" });
          const ico = left.createSpan({ cls: "pt-pop-mod-ico" });
          setIcon(ico, item.icon);
          const col = mColors[item.key] || DEFAULT_MODULE_COLORS[item.key];
          ico.setCssStyles({ color: col });
          left.createSpan({ cls: "pt-pop-label", text: item.label });

          const swatch = row.createEl("label", {
            cls: `pt-prio-color-btn ${this.plugin.settings.monochromeSidebar ? "is-dimmed" : ""}`,
            attr: { title: `Change icon color for ${item.label}` },
          });
          swatch.setCssStyles({ backgroundColor: col });
          const picker = swatch.createEl("input", {
            cls: "pt-color-overlay-input",
            attr: {
              type: "color",
              value: /^#[0-9a-f]{6}$/i.test(col) ? col : DEFAULT_MODULE_COLORS[item.key],
              "aria-label": `Change icon color for ${item.label}`,
            },
          });
          picker.addEventListener("input", () => {
            swatch.setCssStyles({ backgroundColor: picker.value });
            swatch.removeClass("is-dimmed");
            ico.setCssStyles({ color: picker.value });
            this.contentEl.removeClass("pt-monochrome-sidebar");
            this.contentEl.setCssProps({ [`--pt-mod-${item.key}`]: picker.value });
          });
          picker.addEventListener("change", () => { void (async () => {
            this.plugin.settings.monochromeSidebar = false;
            this.plugin.settings.moduleColors = {
              ...DEFAULT_MODULE_COLORS,
              ...(this.plugin.settings.moduleColors || {}),
              [item.key]: picker.value,
            };
            await this.plugin.saveSettings();
          })(); });
        }
        return;
      }

      if (this.viewAdvancedTab === "appearance") {
        const monoRow = drawer.createDiv({ cls: "pt-pop-row" });
        monoRow.createSpan({ cls: "pt-pop-label", text: "Monochrome Sidebars" });
        const monoToggle = monoRow.createEl("input", { cls: "pt-switch", attr: { type: "checkbox" } });
        monoToggle.checked = Boolean(this.plugin.settings.monochromeSidebar);
        monoToggle.addEventListener("change", () => { void (async () => {
          this.plugin.settings.monochromeSidebar = monoToggle.checked;
          await this.plugin.saveSettings();
        })(); });

        const surf = { ...DEFAULT_SURFACES, ...(this.plugin.settings.surfaces || {}) };

        const framelessTasksRow = drawer.createDiv({ cls: "pt-pop-row" });
        framelessTasksRow.createSpan({ cls: "pt-pop-label", text: "Frameless Tasks" });
        const framelessTasksToggle = framelessTasksRow.createEl("input", { cls: "pt-switch", attr: { type: "checkbox" } });
        framelessTasksToggle.checked = Boolean(surf.trayFrameless);
        framelessTasksToggle.addEventListener("change", () => { void (async () => {
          this.plugin.settings.surfaces = {
            ...DEFAULT_SURFACES,
            ...this.plugin.settings.surfaces,
            trayFrameless: framelessTasksToggle.checked,
          };
          await this.plugin.saveSettings();
        })(); });

        const framelessSidebarRow = drawer.createDiv({ cls: "pt-pop-row" });
        framelessSidebarRow.createSpan({ cls: "pt-pop-label", text: "Frameless Sidebars" });
        const framelessSidebarToggle = framelessSidebarRow.createEl("input", { cls: "pt-switch", attr: { type: "checkbox" } });
        framelessSidebarToggle.checked = Boolean(surf.sidebarFrameless);
        framelessSidebarToggle.addEventListener("change", () => { void (async () => {
          this.plugin.settings.surfaces = {
            ...DEFAULT_SURFACES,
            ...this.plugin.settings.surfaces,
            sidebarFrameless: framelessSidebarToggle.checked,
          };
          await this.plugin.saveSettings();
        })(); });

        const surfHead = drawer.createDiv({ cls: "pt-pop-row pt-pop-divider" });
        surfHead.createSpan({ cls: "pt-pop-heading", text: "Surfaces" });
        const resetSurfBtn = surfHead.createEl("button", { cls: "pt-link-btn", text: "Reset" });
        resetSurfBtn.addEventListener("click", () => { void (async () => {
          this.plugin.settings.surfaces = { ...DEFAULT_SURFACES };
          await this.plugin.saveSettings();
        })(); });

        const surfList = drawer.createDiv({ cls: "pt-pop-prio-list" });
        const surfItems: Array<{
          label: string;
          colorKey: "trayColor" | "sidebarColor" | "calRailColor";
          framelessKey?: "trayFrameless" | "sidebarFrameless";
          cssVar: string;
          fallbackHex: string;
        }> = [
          {
            label: "Task Frames",
            colorKey: "trayColor",
            framelessKey: "trayFrameless",
            cssVar: "--pt-surface-tray",
            fallbackHex: "#f4f4f5",
          },
          {
            label: "Navigation",
            colorKey: "sidebarColor",
            framelessKey: "sidebarFrameless",
            cssVar: "--pt-surface-sidebar",
            fallbackHex: "#ececee",
          },
          {
            label: "Calendar",
            colorKey: "calRailColor",
            framelessKey: "sidebarFrameless",
            cssVar: "--pt-surface-cal-rail",
            fallbackHex: "#f4f5f7",
          },
        ];

        for (const item of surfItems) {
          const row = surfList.createDiv({ cls: "pt-pop-row" });
          row.createSpan({ cls: "pt-pop-label", text: item.label });
          const isFrameless = item.framelessKey ? Boolean(surf[item.framelessKey]) : false;
          const col = surf[item.colorKey] || item.fallbackHex;
          const swatch = row.createEl("label", {
            cls: `pt-prio-color-btn pt-surface-swatch ${isFrameless ? "is-dimmed" : ""}`,
            attr: { title: `Change color for ${item.label}` },
          });
          swatch.setCssStyles({ backgroundColor: surf[item.colorKey] || `var(${item.cssVar})` });
          const picker = swatch.createEl("input", {
            cls: "pt-color-overlay-input",
            attr: {
              type: "color",
              value: /^#[0-9a-f]{6}$/i.test(col) ? col : item.fallbackHex,
              "aria-label": `Change color for ${item.label}`,
            },
          });
          picker.addEventListener("input", () => {
            swatch.setCssStyles({ backgroundColor: picker.value });
            swatch.removeClass("is-dimmed");
            if (item.framelessKey) {
              this.contentEl.removeClass(item.framelessKey === "trayFrameless" ? "pt-tray-frameless" : "pt-sidebar-frameless");
            }
            this.contentEl.setCssProps({ [item.cssVar]: picker.value });
            if (item.colorKey === "calRailColor") {
              const hex = picker.value.trim().replace(/^#/, "");
              if (/^[0-9a-f]{6}$/i.test(hex)) {
                const r = parseInt(hex.slice(0, 2), 16) / 255;
                const g = parseInt(hex.slice(2, 4), 16) / 255;
                const b = parseInt(hex.slice(4, 6), 16) / 255;
                const toLin = (c: number) =>
                  c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
                const lum = 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
                this.contentEl.toggleClass("pt-cal-rail-dark", lum < 0.36);
                this.contentEl.toggleClass("pt-cal-rail-light", lum >= 0.36);
              }
            }
          });
          picker.addEventListener("change", () => { void (async () => {
            const nextSurfaces = {
              ...DEFAULT_SURFACES,
              ...this.plugin.settings.surfaces,
              [item.colorKey]: picker.value,
            };
            if (item.framelessKey) {
              nextSurfaces[item.framelessKey] = false;
            }
            this.plugin.settings.surfaces = nextSurfaces;
            await this.plugin.saveSettings();
          })(); });
        }
        return;
      }

      // Colors sub-tab (Priority Colors + Date Colors)
      const prioHead = drawer.createDiv({ cls: "pt-pop-row" });
      prioHead.createSpan({ cls: "pt-pop-heading", text: "Priority Colors" });
      const resetColorsBtn = prioHead.createEl("button", { cls: "pt-link-btn", text: "Reset" });
      resetColorsBtn.addEventListener("click", () => { void (async () => {
        this.plugin.settings.priorityColors = { ...DEFAULT_PRIORITY_COLORS };
        await this.plugin.saveSettings();
      })(); });

      const prioList = drawer.createDiv({ cls: "pt-pop-prio-list" });
      const pColors = this.plugin.settings.priorityColors || DEFAULT_PRIORITY_COLORS;
      for (const lvl of [4, 3, 2, 1, 0] as PriorityLevel[]) {
        const row = prioList.createDiv({ cls: "pt-pop-row" });
        row.createSpan({ cls: "pt-pop-label", text: PRIORITY_LABELS[lvl] });
        const col = pColors[lvl] || DEFAULT_PRIORITY_COLORS[lvl];
        const swatch = row.createEl("label", {
          cls: "pt-prio-color-btn",
          attr: { title: `Change color for ${PRIORITY_LABELS[lvl]}` },
        });
        swatch.setCssStyles({ backgroundColor: col });
        const picker = swatch.createEl("input", {
          cls: "pt-color-overlay-input",
          attr: {
            type: "color",
            value: /^#[0-9a-f]{6}$/i.test(col) ? col : DEFAULT_PRIORITY_COLORS[lvl],
            "aria-label": `Change color for ${PRIORITY_LABELS[lvl]}`,
          },
        });
        picker.addEventListener("input", () => {
          swatch.setCssStyles({ backgroundColor: picker.value });
          this.contentEl.setCssProps({ [`--pt-prio-${lvl}`]: picker.value });
        });
        picker.addEventListener("change", () => { void (async () => {
          this.plugin.settings.priorityColors = {
            ...DEFAULT_PRIORITY_COLORS,
            ...this.plugin.settings.priorityColors,
            [lvl]: picker.value,
          };
          await this.plugin.saveSettings();
        })(); });
      }

      const dateHead = drawer.createDiv({ cls: "pt-pop-row pt-pop-divider" });
      dateHead.createSpan({ cls: "pt-pop-heading", text: "Date Colors" });
      const resetDatesBtn = dateHead.createEl("button", { cls: "pt-link-btn", text: "Reset" });
      resetDatesBtn.addEventListener("click", () => { void (async () => {
        this.plugin.settings.dateColors = { ...DEFAULT_DATE_COLORS };
        await this.plugin.saveSettings();
      })(); });

      const dateList = drawer.createDiv({ cls: "pt-pop-prio-list" });
      const dColors = this.plugin.settings.dateColors || DEFAULT_DATE_COLORS;
      const dateItems: Array<{ key: "overdue" | "today" | "upcoming"; label: string }> = [
        { key: "overdue", label: "Overdue" },
        { key: "today", label: "Today" },
        { key: "upcoming", label: "Upcoming" },
      ];
      for (const item of dateItems) {
        const row = dateList.createDiv({ cls: "pt-pop-row" });
        row.createSpan({ cls: "pt-pop-label", text: item.label });
        const col = dColors[item.key] || DEFAULT_DATE_COLORS[item.key];
        const swatch = row.createEl("label", {
          cls: "pt-prio-color-btn",
          attr: { title: `Change color for ${item.label}` },
        });
        swatch.setCssStyles({ backgroundColor: col });
        const picker = swatch.createEl("input", {
          cls: "pt-color-overlay-input",
          attr: {
            type: "color",
            value: /^#[0-9a-f]{6}$/i.test(col) ? col : DEFAULT_DATE_COLORS[item.key],
            "aria-label": `Change color for ${item.label}`,
          },
        });
        picker.addEventListener("input", () => {
          swatch.setCssStyles({ backgroundColor: picker.value });
          this.contentEl.setCssProps({ [`--pt-date-${item.key}`]: picker.value });
        });
        picker.addEventListener("change", () => { void (async () => {
          this.plugin.settings.dateColors = {
            ...DEFAULT_DATE_COLORS,
            ...this.plugin.settings.dateColors,
            [item.key]: picker.value,
          };
          await this.plugin.saveSettings();
        })(); });
      }
    };

    const appendPropertiesDropdown = <K extends string>(
      items: Array<{ key: K; label: string }>,
      activeKeys: Set<K>,
      onToggle: (key: K) => void
    ) => {
      const activeLabels = items.filter((p) => activeKeys.has(p.key)).map((p) => p.label);
      const summary =
        activeLabels.length === 0
          ? "None"
          : activeLabels.length === items.length
            ? "All"
            : activeLabels.length <= 2
              ? activeLabels.join(", ")
              : `${activeLabels.length} selected`;

      const row = pop.createDiv({ cls: "pt-pop-row pt-pop-divider" });
      row.createSpan({ cls: "pt-pop-label", text: "Properties" });
      const trigger = row.createEl("button", {
        cls: `pt-pop-prop-trigger ${this.propsDropdownOpen ? "is-open" : ""}`,
        attr: {
          type: "button",
          "aria-expanded": String(this.propsDropdownOpen),
        },
      });
      trigger.createSpan({ cls: "pt-pop-prop-summary", text: summary });
      const chev = trigger.createSpan({ cls: "pt-pop-prop-chev" });
      setIcon(chev, "chevron-down");
      trigger.addEventListener("click", () => {
        this.propsDropdownOpen = !this.propsDropdownOpen;
        this.render();
      });

      if (this.propsDropdownOpen) {
        const list = pop.createDiv({ cls: "pt-pop-prop-list" });
        for (const prop of items) {
          const isOn = activeKeys.has(prop.key);
          const itemBtn = list.createEl("button", {
            cls: `pt-pop-prop-item ${isOn ? "is-active" : ""}`,
            attr: { type: "button", "aria-pressed": String(isOn) },
          });
          itemBtn.createSpan({ text: prop.label });
          const chk = itemBtn.createSpan({ cls: "pt-pop-prop-item-check" });
          setIcon(chk, "check");
          itemBtn.addEventListener("click", () => onToggle(prop.key));
        }
      }
    };

    if (this.viewAdvancedOpen) {
      renderAdvancedDrawer();
      return;
    }

    const appendFooterBar = (renderLeft?: (leftEl: HTMLElement) => void) => {
      // Quick tools icon strip (Pomodoro, Multi-Select, Focus Mode, AI) moved cleanly out of header
      const showPomo = this.plugin.settings.enablePomodoroModule !== false && !isShoppingView;
      const showSelect = this.filter.kind !== "active";
      const showAi = isAiEnabled(this.plugin.settings);
      {
        const strip = pop.createDiv({ cls: "pt-pop-tool-strip pt-pop-divider" });
        if (showPomo) {
          const snap = this.plugin.pomodoro.getSnapshot();
          const pomoBtn = strip.createEl("button", {
            cls: `pt-pop-tool-btn ${snap.status === "running" ? "is-active" : ""}`,
            attr: {
              type: "button",
              title:
                snap.status !== "idle"
                  ? `Pomodoro (${formatPomodoroTime(snap.remainingSec)})`
                  : "Pomodoro Timer",
              "aria-label": "Pomodoro Timer",
            },
          });
          setIcon(pomoBtn, "timer");
          pomoBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            this.viewMenuOpen = false;
            this.render();
            const anchorBtn =
              this.containerEl.querySelector<HTMLElement>(".pt-view-btn") ?? null;
            this.plugin.togglePomodoroPopover(anchorBtn, e.clientX, e.clientY, {
              initialMode: "timer",
            });
          });
        }
        if (showSelect) {
          const selActive = isShoppingView
            ? this.shoppingState.selectMode ||
              this.shoppingState.selectedIds.size > 0 ||
              this.shoppingState.selectedPantryTitles.size > 0
            : this.selectMode || this.selectedTaskIds.size > 0;
          const selBtn = strip.createEl("button", {
            cls: `pt-pop-tool-btn ${selActive ? "is-active" : ""}`,
            attr: {
              type: "button",
              title: selActive
                ? "Exit multi-select"
                : "Select multiple items (or Shift+Drag / Cmd+Click)",
              "aria-label": selActive ? "Exit multi-select" : "Select multiple items",
            },
          });
          setIcon(selBtn, "check-square");
          selBtn.addEventListener("click", () => {
            if (isShoppingView) {
              if (selActive) {
                this.shoppingState.selectMode = false;
                this.shoppingState.selectedIds.clear();
                this.shoppingState.selectedPantryTitles.clear();
              } else {
                this.shoppingState.selectMode = true;
              }
            } else if (selActive) {
              this.selectMode = false;
              this.selectedTaskIds.clear();
              this.lastSelectedTaskId = null;
            } else {
              this.selectMode = true;
            }
            this.viewMenuOpen = false;
            this.render();
          });
        }
        const isSidebarExpanded = this.isCompactViewport
          ? this.sidebarOpenMobile
          : !this.plugin.settings.sidebarCollapsed && !this.plugin.settings.sidebarIconOnly;
        const sidebarBtnTitle = this.isCompactViewport
          ? isSidebarExpanded
            ? "Hide Sidebar"
            : "Show Sidebar"
          : this.plugin.settings.sidebarCollapsed
          ? "Show Sidebar"
          : this.plugin.settings.sidebarIconOnly
          ? "Expand Sidebar"
          : "Hide Sidebar";
        const sidebarBtn = strip.createEl("button", {
          cls: `pt-pop-tool-btn ${isSidebarExpanded ? "is-active" : ""}`,
          attr: {
            type: "button",
            title: sidebarBtnTitle,
            "aria-label": sidebarBtnTitle,
          },
        });
        setIcon(sidebarBtn, "panel-left");
        sidebarBtn.addEventListener("click", () => {
          void (async () => {
            if (this.isCompactViewport) {
              this.sidebarOpenMobile = !this.sidebarOpenMobile;
              this.viewMenuOpen = false;
              this.render();
            } else if (this.plugin.settings.sidebarCollapsed || this.plugin.settings.sidebarIconOnly) {
              this.plugin.settings.sidebarCollapsed = false;
              this.plugin.settings.sidebarIconOnly = false;
              await this.plugin.saveSettings();
            } else {
              this.plugin.settings.sidebarCollapsed = true;
              await this.plugin.saveSettings();
            }
          })();
        });
        if (!isShoppingView && this.layout === "calendar") {
          const isCalRailVisible = this.isCalRailOverlay
            ? this.calRailOpenOverlay
            : !this.plugin.settings.calRailCollapsed;
          const calRailBtn = strip.createEl("button", {
            cls: `pt-pop-tool-btn ${isCalRailVisible ? "is-active" : ""}`,
            attr: {
              type: "button",
              title: isCalRailVisible ? "Hide Calendar" : "Show Calendar",
              "aria-label": isCalRailVisible ? "Hide Calendar" : "Show Calendar",
            },
          });
          setIcon(calRailBtn, "calendar-days");
          calRailBtn.addEventListener("click", () => {
            if (this.isCalRailOverlay) {
              this.calRailOpenOverlay = !this.calRailOpenOverlay;
              this.viewMenuOpen = false;
              this.render();
            } else {
              this.plugin.settings.calRailCollapsed = !this.plugin.settings.calRailCollapsed;
              void this.plugin.saveSettings();
              this.render();
            }
          });
        }
        if (isShoppingView && this.shoppingState.mode === "pantry") {
          const isRailVisible = !this.plugin.settings.pantryRailCollapsed;
          const railBtn = strip.createEl("button", {
            cls: `pt-pop-tool-btn ${isRailVisible ? "is-active" : ""}`,
            attr: {
              type: "button",
              title: isRailVisible ? "Hide aisle column (or drag seam left)" : "Show aisle column",
              "aria-label": isRailVisible ? "Hide aisle column" : "Show aisle column",
            },
          });
          setIcon(railBtn, "list-tree");
          railBtn.addEventListener("click", () => {
            this.plugin.settings.pantryRailCollapsed = !this.plugin.settings.pantryRailCollapsed;
            void this.plugin.saveSettings();
            this.render();
          });
        }
        const focusBtn = strip.createEl("button", {
          cls: `pt-pop-tool-btn ${this.immersiveMode ? "is-active" : ""}`,
          attr: {
            type: "button",
            title: this.immersiveMode ? "Exit focus mode" : "Focus mode (hide tab bar)",
            "aria-label": this.immersiveMode ? "Exit focus mode" : "Focus mode",
          },
        });
        setIcon(focusBtn, this.immersiveMode ? "minimize" : "maximize");
        focusBtn.addEventListener("click", () => {
          this.viewMenuOpen = false;
          this.toggleImmersiveMode();
        });
        if (showAi) {
          const aiBtn = strip.createEl("button", {
            cls: "pt-pop-tool-btn",
            attr: {
              type: "button",
              title: isShoppingView ? "AI Shopping Planner" : "AI Quick Tasks",
              "aria-label": isShoppingView ? "AI Shopping Planner" : "AI Quick Tasks",
            },
          });
          setIcon(aiBtn, "sparkles");
          aiBtn.addEventListener("click", () => {
            this.viewMenuOpen = false;
            this.render();
            if (isShoppingView) {
              new ShoppingAiModal(this.app, this.plugin, this.shoppingData, async () => {
                await this.refresh();
              }).open();
            } else {
              new BrainDumpModal(this.app, this.plugin, this.projects, this.tasks, async () => {
                await this.refresh();
              }).open();
            }
          });
        }
      }

      if (renderLeft) {
        const footer = pop.createDiv({ cls: "pt-pop-footer-bar pt-pop-divider" });
        const leftEl = footer.createDiv({ cls: "pt-pop-footer-left" });
        renderLeft(leftEl);
      }
    };

    // Shopping-specific View options (List | Board | Card + Grouping + Sorting + Properties)
    if (this.filter.kind === "shopping") {
      const isPantry = this.shoppingState.mode === "pantry";
      const curLayout = isPantry ? this.shoppingState.pantryLayout : this.shoppingState.layout;

      pop.createDiv({ cls: "pt-pop-heading", text: "Layout" });
      const shopLayoutGrid = pop.createDiv({ cls: "pt-layout-grid pt-shop-layout-grid" });
      const shopModes: Array<{ key: ShoppingLayoutMode; label: string; icon: string }> = [
        { key: "list", label: "List", icon: "list" },
        { key: "board", label: "Board", icon: "columns-3" },
        { key: "card", label: "Card", icon: "layout-grid" },
      ];
      for (const m of shopModes) {
        const tile = shopLayoutGrid.createEl("button", {
          cls: `pt-layout-tile ${curLayout === m.key ? "is-active" : ""}`,
        });
        const ico = tile.createSpan({ cls: "pt-layout-tile-ico" });
        setIcon(ico, m.icon);
        tile.createSpan({ text: m.label });
        tile.addEventListener("click", () => {
          if (isPantry) this.shoppingState.pantryLayout = m.key;
          else this.shoppingState.layout = m.key;
          this.render();
        });
      }

      if (!isPantry) {
        const boughtRow = pop.createDiv({ cls: "pt-pop-row pt-pop-divider" });
        boughtRow.createSpan({ cls: "pt-pop-label", text: "Show Bought Items" });
        const boughtToggle = boughtRow.createEl("input", { cls: "pt-switch", attr: { type: "checkbox" } });
        boughtToggle.checked = this.shoppingState.showBought;
        boughtToggle.addEventListener("change", () => {
          this.shoppingState.showBought = boughtToggle.checked;
          this.render();
        });
      }

      const shopProps: Array<{ key: ShoppingPropKey; label: string }> = [
        { key: "store", label: "Store" },
        { key: "aisle", label: "Aisle" },
        { key: "recurring", label: "Recurring" },
      ];
      appendPropertiesDropdown(shopProps, this.shoppingState.visibleProps, (key) => {
        if (this.shoppingState.visibleProps.has(key)) {
          this.shoppingState.visibleProps.delete(key);
        } else {
          this.shoppingState.visibleProps.add(key);
        }
        this.render();
      });

      pop.createDiv({ cls: "pt-pop-heading pt-pop-divider", text: "Sort" });

      const groupRow = pop.createDiv({ cls: "pt-pop-row" });
      groupRow.createSpan({ cls: "pt-pop-label", text: "Grouping" });
      const groupSel = groupRow.createEl("select", { cls: "pt-pop-select" });
      const groupOpts: Array<{ val: ShoppingGroupMode; text: string }> = [
        { val: "default", text: isPantry ? "Aisle (Default)" : "Store (Default)" },
        { val: "aisle", text: "Aisle" },
        { val: "store", text: "Store" },
        { val: "recurring", text: "Recurring" },
        { val: "none", text: "None" },
      ];
      for (const o of groupOpts) {
        const opt = groupSel.createEl("option", { value: o.val, text: o.text });
        if (this.shoppingState.groupBy === o.val) opt.selected = true;
      }
      groupSel.addEventListener("change", () => {
        this.shoppingState.groupBy = groupSel.value as ShoppingGroupMode;
        this.render();
      });

      const sortRow = pop.createDiv({ cls: "pt-pop-row" });
      sortRow.createSpan({ cls: "pt-pop-label", text: "Sorting" });
      const sortCtrl = sortRow.createDiv({ cls: "pt-pop-sort-ctrl" });
      const sortSel = sortCtrl.createEl("select", { cls: "pt-pop-select" });
      const sortOpts: Array<{ val: ShoppingSortMode; text: string }> = [
        { val: "default", text: "Default" },
        { val: "alpha", text: "Name" },
        { val: "store", text: "Store" },
        { val: "aisle", text: "Aisle" },
        { val: "status", text: isPantry ? "On List" : "Bought" },
      ];
      for (const o of sortOpts) {
        const opt = sortSel.createEl("option", { value: o.val, text: o.text });
        if (this.shoppingState.sort === o.val) opt.selected = true;
      }
      sortSel.addEventListener("change", () => {
        this.shoppingState.sort = sortSel.value as ShoppingSortMode;
        this.shoppingState.sortAsc = true;
        this.render();
      });
      if (this.shoppingState.sort !== "default") {
        const dirBtn = sortCtrl.createEl("button", {
          cls: "pt-pop-dir-btn",
          attr: {
            type: "button",
            title: this.shoppingState.sortAsc ? "Ascending — click to reverse" : "Descending — click to reverse",
            "aria-label": this.shoppingState.sortAsc ? "Sort descending" : "Sort ascending",
          },
        });
        setIcon(dirBtn, this.shoppingState.sortAsc ? "arrow-up" : "arrow-down");
        dirBtn.addEventListener("click", () => {
          this.shoppingState.sortAsc = !this.shoppingState.sortAsc;
          this.render();
        });
      }

      if (!isPantry) {
        const storeRow = pop.createDiv({ cls: "pt-pop-row" });
        storeRow.createSpan({ cls: "pt-pop-label", text: "Store" });
        const storeSel = storeRow.createEl("select", { cls: "pt-pop-select" });
        const allOpt = storeSel.createEl("option", { value: "ALL", text: "All Stores" });
        if (this.shoppingState.selectedStore === "ALL") allOpt.selected = true;
        for (const s of this.shoppingData.stores) {
          if (s.isUnassigned && s.openCount === 0 && s.completedCount === 0) continue;
          const opt = storeSel.createEl("option", {
            value: s.name,
            text: s.openCount > 0 ? `${s.name} (${s.openCount})` : s.name,
          });
          if (this.shoppingState.selectedStore === s.name) opt.selected = true;
        }
        storeSel.addEventListener("change", () => {
          const val = storeSel.value;
          this.shoppingState.selectedStore = val;
          this.shoppingState.quickAddStore = val !== "ALL" ? val : "AUTO";
          this.render();
        });
      }

      appendFooterBar((leftEl) => {
        const mgrBtn = leftEl.createEl("button", {
          cls: "pt-pop-footer-pill-btn",
          attr: { type: "button" },
        });
        const mIco = mgrBtn.createSpan({ cls: "pt-shop-mini-ico" });
        setIcon(mIco, "sliders-horizontal");
        mgrBtn.createSpan({ text: "Manage Stores" });
        mgrBtn.addEventListener("click", () => {
          const shoppingFolder = this.plugin.settings.shoppingFolder || "Pure Tasks/Shopping";
          this.viewMenuOpen = false;
          this.render();
          openShoppingManagerModal(
            this.app,
            "stores",
            () => this.shoppingData,
            shoppingFolder,
            this.plugin.settings.storeColors,
            async () => {
              await this.refresh();
            }
          );
        });
      });
      return;
    }

    // Layout 4-tile switcher
    pop.createDiv({ cls: "pt-pop-heading", text: "Layout" });
    const layoutGrid = pop.createDiv({ cls: "pt-layout-grid" });
    const modes: Array<{ key: LayoutMode; label: string; icon: string }> = [
      { key: "list", label: "List", icon: "list" },
      { key: "board", label: "Board", icon: "columns-3" },
      { key: "calendar", label: "Calendar", icon: "calendar" },
      { key: "table", label: "Table", icon: "table" },
    ];
    for (const m of modes) {
      const tile = layoutGrid.createEl("button", {
        cls: `pt-layout-tile ${this.layout === m.key ? "is-active" : ""}`,
      });
      const ico = tile.createSpan({ cls: "pt-layout-tile-ico" });
      setIcon(ico, m.icon);
      tile.createSpan({ text: m.label });
      tile.addEventListener("click", () => {
        this.layout = m.key;
        this.persistCurrentViewSettings();
        this.render();
      });
    }

    // Completed tasks toggle
    const compRow = pop.createDiv({ cls: "pt-pop-row pt-pop-divider" });
    compRow.createSpan({ cls: "pt-pop-label", text: "Completed Tasks" });
    const toggle = compRow.createEl("input", { cls: "pt-switch", attr: { type: "checkbox" } });
    toggle.checked = this.showCompleted;
    toggle.addEventListener("change", () => {
      this.showCompleted = toggle.checked;
      this.persistCurrentViewSettings();
      this.render();
    });

    if (this.layout === "calendar" || this.isUpcomingFilter(this.filter)) {
      const futureRow = pop.createDiv({ cls: "pt-pop-row" });
      futureRow.createSpan({ cls: "pt-pop-label", text: "Future Recurrences" });
      const futureToggle = futureRow.createEl("input", { cls: "pt-switch", attr: { type: "checkbox" } });
      futureToggle.checked = this.showFutureRecurrences;
      futureToggle.addEventListener("change", () => {
        this.showFutureRecurrences = futureToggle.checked;
        this.persistCurrentViewSettings();
        this.render();
      });
    }

    if (this.layout === "calendar" && this.calSubView === "week") {
      const compactRow = pop.createDiv({ cls: "pt-pop-row" });
      compactRow.createSpan({ cls: "pt-pop-label", text: "Compact Empty Days" });
      const compactToggle = compactRow.createEl("input", { cls: "pt-switch", attr: { type: "checkbox" } });
      compactToggle.checked = this.calCompactEmptyDays;
      compactToggle.addEventListener("change", () => {
        this.calCompactEmptyDays = compactToggle.checked;
        this.calExpandedEmptyDates.clear();
        this.persistCurrentViewSettings();
        this.render();
      });
    }

    if (this.layout === "calendar") {
      const railRow = pop.createDiv({ cls: "pt-pop-row" });
      railRow.createSpan({ cls: "pt-pop-label", text: "Calendar" });
      const railToggle = railRow.createEl("input", { cls: "pt-switch", attr: { type: "checkbox" } });
      railToggle.checked = this.isCalRailOverlay
        ? this.calRailOpenOverlay
        : !this.plugin.settings.calRailCollapsed;
      railToggle.addEventListener("change", () => {
        if (this.isCalRailOverlay) {
          this.calRailOpenOverlay = railToggle.checked;
          if (railToggle.checked) this.viewMenuOpen = false;
          this.render();
        } else {
          this.plugin.settings.calRailCollapsed = !railToggle.checked;
          void this.plugin.saveSettings();
          this.render();
        }
      });
    }

    // Visible Properties dropdown with checkmarks (under Layout / Display)
    const propOptions = [...BUILTIN_VISIBLE_PROPERTIES];
    if (this.isPureNodeInstalled()) {
      propOptions.push({ key: "pureNode", label: "Pure Node" });
    }
    if (this.plugin.settings.enablePomodoroModule !== false) {
      propOptions.push({ key: "pomodoro", label: "Pomodoro" });
    }
    const allowedPropKeys = new Set(propOptions.map((o) => o.key));
    const activeProps = new Set(
      this.visibleProperties.filter((k) => allowedPropKeys.has(k))
    );
    appendPropertiesDropdown(propOptions, activeProps, (key) => {
      const next = new Set(this.visibleProperties);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      this.visibleProperties = Array.from(next);
      this.persistCurrentViewSettings();
      this.render();
    });

    // Sort section
    pop.createDiv({ cls: "pt-pop-heading pt-pop-divider", text: "Sort" });

    const addSelectRow = (
      label: string,
      value: string,
      options: Array<{ val: string; text: string }>,
      onChange: (val: string) => void
    ) => {
      const r = pop.createDiv({ cls: "pt-pop-row" });
      r.createSpan({ cls: "pt-pop-label", text: label });
      const sel = r.createEl("select", { cls: "pt-pop-select" });
      for (const o of options) {
        const opt = sel.createEl("option", { text: o.text, attr: { value: o.val } });
        if (o.val === value) opt.selected = true;
      }
      sel.addEventListener("change", () => {
        onChange(sel.value);
        this.persistCurrentViewSettings();
        this.render();
      });
    };

    addSelectRow(
      "Grouping",
      this.groupMode,
      [
        { val: "default", text: "Section" },
        { val: "none", text: "None" },
        { val: "status", text: "Status" },
        { val: "project", text: "Project" },
        { val: "priority", text: "Priority" },
        { val: "dueDate", text: "Due Date" },
        { val: "recurrence", text: "Recurrence" },
        { val: "tag", text: "Tag" },
      ],
      (v) => (this.groupMode = v as GroupMode)
    );

    if (this.layout === "board") {
      addSelectRow(
        "Swimlanes",
        this.swimlaneMode,
        [
          { val: "none", text: "None" },
          { val: "section", text: "Section" },
          { val: "project", text: "Project" },
          { val: "priority", text: "Priority" },
          { val: "tag", text: "Tag" },
        ],
        (v) => (this.swimlaneMode = v as SwimlaneMode)
      );

      const unassRow = pop.createDiv({ cls: "pt-pop-row" });
      unassRow.createSpan({ cls: "pt-pop-label", text: "Show Unassigned Column" });
      const unassToggle = unassRow.createEl("input", { cls: "pt-switch", attr: { type: "checkbox" } });
      unassToggle.checked = this.showUnassignedColumn;
      unassToggle.addEventListener("change", () => {
        this.showUnassignedColumn = unassToggle.checked;
        this.persistCurrentViewSettings();
        this.render();
      });
    }

    const addSortRow = (
      label: string,
      value: SortMode,
      asc: boolean,
      defaultText: string,
      onChange: (val: SortMode) => void,
      onToggleDir: () => void
    ) => {
      const r = pop.createDiv({ cls: "pt-pop-row" });
      r.createSpan({ cls: "pt-pop-label", text: label });
      const ctrl = r.createDiv({ cls: "pt-pop-sort-ctrl" });
      const sel = ctrl.createEl("select", { cls: "pt-pop-select" });
      const opts: Array<{ val: SortMode; text: string }> = [
        { val: "default", text: defaultText },
        ...SORT_MODE_OPTIONS.map((o) => ({
          val: o.val,
          text: o.val === "title" ? (asc ? "Name (A–Z)" : "Name (Z–A)") : o.label,
        })),
      ];
      for (const o of opts) {
        const opt = sel.createEl("option", { text: o.text, attr: { value: o.val } });
        if (o.val === value) opt.selected = true;
      }
      sel.addEventListener("change", () => {
        onChange(sel.value as SortMode);
        this.persistCurrentViewSettings();
        this.render();
      });
      if (value !== "default") {
        const dirBtn = ctrl.createEl("button", {
          cls: "pt-sort-dir-btn",
          attr: {
            title: asc ? "Ascending — click to reverse" : "Descending — click to reverse",
            "aria-label": asc ? "Sort descending" : "Sort ascending",
          },
        });
        setIcon(dirBtn, asc ? "arrow-up" : "arrow-down");
        dirBtn.addEventListener("click", () => {
          onToggleDir();
          this.persistCurrentViewSettings();
          this.render();
        });
      }
    };

    addSortRow(
      "Sorting",
      this.sortMode,
      this.sortAsc,
      "Default",
      (v) => {
        this.sortMode = v;
        this.sortAsc = true;
      },
      () => {
        this.sortAsc = !this.sortAsc;
      }
    );

    addSortRow(
      "Then by",
      this.secondarySortMode,
      this.secondarySortAsc,
      "None",
      (v) => {
        this.secondarySortMode = v;
        this.secondarySortAsc = true;
      },
      () => {
        this.secondarySortAsc = !this.secondarySortAsc;
      }
    );

    // Filter section
    pop.createDiv({ cls: "pt-pop-heading pt-pop-divider", text: "Filter" });

    addSelectRow(
      "Date",
      this.dateFilter,
      [
        { val: "all", text: "All" },
        { val: "overdue", text: "Overdue" },
        { val: "today", text: "Today" },
        { val: "week", text: "Next 7 Days" },
        { val: "nodate", text: "No Date" },
      ],
      (v) => (this.dateFilter = v as DateFilterMode)
    );

    addSelectRow(
      "Priority",
      this.priorityFilter,
      [
        { val: "all", text: "All" },
        { val: "4", text: "Critical" },
        { val: "3", text: "High" },
        { val: "2", text: "Medium" },
        { val: "1", text: "Low" },
        { val: "0", text: "Someday" },
      ],
      (v) => (this.priorityFilter = v as PriorityFilterMode)
    );

    const viewDefaults = this.getDefaultViewSettings(this.filter);
    const propsChanged =
      this.visibleProperties.length !== viewDefaults.visibleProperties.length ||
      this.visibleProperties.some((p) => !viewDefaults.visibleProperties.includes(p));
    const isModified =
      this.sortMode !== viewDefaults.sortMode ||
      this.sortAsc !== viewDefaults.sortAsc ||
      this.secondarySortMode !== viewDefaults.secondarySortMode ||
      this.secondarySortAsc !== viewDefaults.secondarySortAsc ||
      this.groupMode !== viewDefaults.groupMode ||
      this.swimlaneMode !== viewDefaults.swimlaneMode ||
      this.dateFilter !== viewDefaults.dateFilter ||
      this.priorityFilter !== viewDefaults.priorityFilter ||
      this.showCompleted !== viewDefaults.showCompleted ||
      this.showUnassignedColumn !== viewDefaults.showUnassignedColumn ||
      this.showFutureRecurrences !== viewDefaults.showFutureRecurrences ||
      this.calCompactEmptyDays !== viewDefaults.calCompactEmptyDays ||
      propsChanged;

    appendFooterBar(
      isModified
        ? (leftEl) => {
            const resetBtn = leftEl.createEl("button", {
              cls: "pt-pop-footer-pill-btn",
              attr: { type: "button" },
            });
            const rIco = resetBtn.createSpan({ cls: "pt-shop-mini-ico" });
            setIcon(rIco, "rotate-ccw");
            resetBtn.createSpan({ text: "Reset View" });
            resetBtn.addEventListener("click", () => {
              this.sortMode = viewDefaults.sortMode;
              this.sortAsc = viewDefaults.sortAsc;
              this.secondarySortMode = viewDefaults.secondarySortMode;
              this.secondarySortAsc = viewDefaults.secondarySortAsc;
              this.groupMode = viewDefaults.groupMode;
              this.swimlaneMode = viewDefaults.swimlaneMode;
              this.dateFilter = viewDefaults.dateFilter;
              this.priorityFilter = viewDefaults.priorityFilter;
              this.showCompleted = viewDefaults.showCompleted;
              this.showUnassignedColumn = viewDefaults.showUnassignedColumn;
              this.showFutureRecurrences = viewDefaults.showFutureRecurrences;
              this.calCompactEmptyDays = viewDefaults.calCompactEmptyDays;
              this.calExpandedEmptyDates.clear();
              this.visibleProperties = [...viewDefaults.visibleProperties];
              this.persistCurrentViewSettings();
              this.render();
            });
          }
        : undefined
    );
  }

  private renderAddDrawer(container: HTMLElement): void {
    const wrap = container.createDiv({ cls: "pt-add-drawer-wrap" });
    const card = wrap.createDiv({ cls: "pt-add-drawer-card" });
    card.addEventListener("click", (e) => e.stopPropagation());

    const isActiveChecklist = this.filter.kind === "active";

    // Top row: segmented mode bar (Task | Project | Template) + status flash
    const topRow = card.createDiv({ cls: "pt-add-drawer-top" });
    if (isActiveChecklist) {
      topRow.createSpan({ cls: "pt-add-drawer-mode-lbl", text: "Add Checklist Item" });
    } else {
      const seg = topRow.createDiv({ cls: "pt-add-drawer-seg" });
      const modes: Array<{ id: "task" | "project" | "template"; label: string }> = [
        { id: "task", label: "Task" },
        { id: "project", label: "Project" },
        { id: "template", label: "Template" },
      ];
      for (const m of modes) {
        const btn = seg.createEl("button", {
          cls: `pt-add-drawer-tab ${this.addDrawerMode === m.id ? "is-active" : ""}`,
          text: m.label,
          attr: { type: "button" },
        });
        btn.addEventListener("click", () => {
          if (this.addDrawerMode === m.id) return;
          this.addDrawerMode = m.id;
          this.addDrawerStatusMsg = "";
          this.addDrawerFocusRequested = true;
          this.render();
        });
      }
    }

    const topRight = topRow.createDiv({ cls: "pt-add-drawer-top-right" });
    if (this.addDrawerStatusMsg) {
      topRight.createSpan({ cls: "pt-add-drawer-status", text: this.addDrawerStatusMsg });
    }
    const closeBtn = topRight.createEl("button", {
      cls: "pt-add-drawer-close",
      attr: { type: "button", "aria-label": "Close (Esc)" },
    });
    setIcon(closeBtn, "x");
    closeBtn.addEventListener("click", () => this.closeAddDrawer());

    // --- ACTIVE CHECKLIST RAPID ENTRY ---
    if (isActiveChecklist) {
      const activeFilePath = (this.filter as { kind: "active"; filePath: string }).filePath;
      const input = card.createEl("input", {
        cls: "pt-add-drawer-input",
        attr: {
          type: "text",
          enterkeyhint: "done",
          placeholder: "Add Checklist Item...",
          "aria-label": "Add Checklist Item",
        },
      });

      const submit = async () => {
        const raw = input.value.trim();
        if (!raw) return;
        input.value = "";
        await addChecklistItem(this.app, activeFilePath, raw);
        this.addDrawerStatusMsg = "Added ✓";
        this.addDrawerFocusRequested = true;
        await this.refresh();
      };
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          void submit();
        } else if (e.key === "Escape") {
          e.preventDefault();
          this.closeAddDrawer();
        }
      });
      return;
    }

    // --- MODE: PROJECT ---
    if (this.addDrawerMode === "project") {
      const input = card.createEl("input", {
        cls: "pt-add-drawer-input",
        attr: {
          type: "text",
          enterkeyhint: "done",
          placeholder: "Add a Project...",
          "aria-label": "Add a Project",
        },
      });

      const submit = async () => {
        const name = input.value.trim();
        if (!name) return;
        input.value = "";
        const created = await createProjectFolder(this.app, this.plugin.settings.tasksFolder, name);
        this.addDrawerProjectFolder = created.folderPath;
        this.addDrawerSection = "";
        this.addDrawerStatusMsg = `Created "${created.name}" ✓`;
        this.addDrawerFocusRequested = true;
        await this.refresh();
      };
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          void submit();
        } else if (e.key === "Escape") {
          e.preventDefault();
          this.closeAddDrawer();
        }
      });
      return;
    }

    // --- MODE: TEMPLATE ---
    if (this.addDrawerMode === "template") {
      const input = card.createEl("input", {
        cls: "pt-add-drawer-input",
        attr: {
          type: "text",
          enterkeyhint: "done",
          placeholder: "Add a Template...",
          "aria-label": "Add a Template",
        },
      });
      const itemsArea = card.createEl("textarea", {
        cls: "pt-add-drawer-textarea",
        attr: {
          rows: "3",
          placeholder: "Optional checklist items (one per line)...",
          "aria-label": "Template checklist items",
        },
      });
      const foot = card.createDiv({ cls: "pt-add-drawer-foot" });
      const submitBtn = foot.createEl("button", { cls: "pt-btn pt-btn-primary", text: "Add", attr: { type: "button" } });

      const submit = async () => {
        const name = input.value.trim();
        if (!name) return;
        const rawText = itemsArea.value;
        input.value = "";
        itemsArea.value = "";
        const newPath = await createTemplateFile(this.app, this.plugin.settings.templatesFolder, name);
        const rawLines = rawText
          .split("\n")
          .map((l) => l.trim().replace(/^[-*]\s*(\[[ xX]\]\s*)?/, ""))
          .filter(Boolean);
        if (rawLines.length > 0) {
          const tplFile = this.app.vault.getAbstractFileByPath(newPath);
          if (tplFile instanceof TFile) {
            const body = `# ${name}\n\n` + rawLines.map((l) => `- [ ] ${l}`).join("\n") + "\n";
            await this.app.vault.modify(tplFile, body);
          }
        }
        this.addDrawerStatusMsg = `Created "${name}" ✓`;
        this.addDrawerFocusRequested = true;
        await this.refresh();
      };
      submitBtn.addEventListener("click", () => { void submit(); });
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          void submit();
        } else if (e.key === "Escape") {
          e.preventDefault();
          this.closeAddDrawer();
        }
      });
      itemsArea.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          void submit();
        } else if (e.key === "Escape") {
          e.preventDefault();
          this.closeAddDrawer();
        }
      });
      return;
    }

    // --- MODE: TASK (plain-language intelligence + sticky pills + rapid entry) ---
    const input = card.createEl("input", {
      cls: "pt-add-drawer-input",
      attr: {
        type: "text",
        enterkeyhint: "done",
        placeholder: "Add a Task...",
        "aria-label": "Add a Task",
      },
    });

    const preview = card.createDiv({ cls: "pt-qa-preview pt-add-drawer-preview" });
    const suggestListEl = card.createDiv({
      cls: "pt-task-suggest-list is-empty",
      attr: { role: "listbox", "aria-label": "Matching existing tasks" },
    });
    const pillRow = card.createDiv({ cls: "pt-add-drawer-pills" });
    const notesSlot = card.createDiv({ cls: "pt-add-drawer-notes-slot" });
    let notesArea: HTMLTextAreaElement | null = null;

    const autoGrowNotes = (ta: HTMLTextAreaElement) => {
      ta.setCssStyles({ height: "auto" });
      const nextH = Math.min(260, Math.max(84, ta.scrollHeight));
      ta.setCssStyles({ height: `${nextH}px` });
    };

    const renderNotesSlot = () => {
      const prevVal = notesArea ? notesArea.value : "";
      notesSlot.empty();
      notesArea = null;
      if (!this.addDrawerNotesOpen) {
        notesSlot.setCssStyles({ display: "none" });
        return;
      }
      notesSlot.setCssStyles({ display: "flex" });
      const ta = notesSlot.createEl("textarea", {
        cls: "pt-add-drawer-textarea pt-add-drawer-notes",
        attr: {
          rows: "3",
          placeholder: "Notes (plain text), # Headers, or - / - [ ] for subtasks...",
          "aria-label": "Task notes (Markdown)",
        },
      });
      if (prevVal) {
        ta.value = prevVal;
        autoGrowNotes(ta);
      }
      ta.addEventListener("input", () => autoGrowNotes(ta));
      ta.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          void submit();
        } else if (e.key === "Escape") {
          e.preventDefault();
          this.closeAddDrawer();
        } else if (e.key === "Tab") {
          e.preventDefault();
          const start = ta.selectionStart;
          const end = ta.selectionEnd;
          ta.value = `${ta.value.slice(0, start)}  ${ta.value.slice(end)}`;
          ta.selectionStart = ta.selectionEnd = start + 2;
          autoGrowNotes(ta);
        }
      });
      notesArea = ta;

      const foot = notesSlot.createDiv({ cls: "pt-add-drawer-foot" });
      const submitBtn = foot.createEl("button", {
        cls: "pt-btn pt-btn-primary",
        text: "Add",
        attr: { type: "button" },
      });
      submitBtn.addEventListener("click", () => {
        void submit();
      });
    };

    const renderPills = () => {
      pillRow.empty();

      // 1. Unified Date + Time + Repeat pill
      const scheduleParts: string[] = [];
      if (this.addDrawerDueDate) scheduleParts.push(formatHumanDate(this.addDrawerDueDate));
      if (this.addDrawerDueTime) scheduleParts.push(this.addDrawerDueTime);
      if (this.addDrawerRecurrence) {
        scheduleParts.push(normalizeRecurrenceLabel(this.addDrawerRecurrence));
      }
      const hasSchedule = scheduleParts.length > 0;
      const dateBtn = pillRow.createEl("button", {
        cls: `pt-add-drawer-pill ${hasSchedule ? "has-val" : ""}`,
        text: hasSchedule ? scheduleParts.join(" · ") : "Date",
        attr: { type: "button" },
      });
      dateBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.activeColumnMenuCleanup?.();
        this.activeColumnMenuCleanup = openDatePopover({
          app: this.app,
          triggerEl: dateBtn,
          clientX: e.clientX,
          clientY: e.clientY,
          accentColor: this.plugin.settings.accentColor || "#3f4a5a",
          dueDate: this.addDrawerDueDate,
          dueTime: this.addDrawerDueTime,
          recurrence: this.addDrawerRecurrence,
          onChange: (next) => {
            this.addDrawerDueDate = next.dueDate;
            this.addDrawerDueTime = next.dueTime;
            this.addDrawerRecurrence = next.recurrence;
            renderPills();
          },
          onClose: () => {
            input.focus();
          },
        });
      });

      // 3. Priority pill
      const prioBtn = pillRow.createEl("button", {
        cls: `pt-add-drawer-pill ${this.addDrawerPriority !== null ? `has-val pt-prio-${this.addDrawerPriority}` : ""}`,
        text: this.addDrawerPriority !== null ? PRIORITY_LABELS[this.addDrawerPriority] : "Priority",
        attr: { type: "button" },
      });
      prioBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const menu = new Menu();
        for (const lvl of [4, 3, 2, 1, 0] as PriorityLevel[]) {
          menu.addItem((item) =>
            item
              .setTitle(PRIORITY_LABELS[lvl])
              .setIcon("flag")
              .setChecked(this.addDrawerPriority === lvl)
              .onClick(() => {
                this.addDrawerPriority = lvl;
                renderPills();
                input.focus();
              })
          );
        }
        if (this.addDrawerPriority !== null) {
          menu.addSeparator();
          menu.addItem((item) =>
            item.setTitle("Clear Priority").setIcon("x").onClick(() => {
              this.addDrawerPriority = null;
              renderPills();
              input.focus();
            })
          );
        }
        menu.showAtMouseEvent(e);
      });

      // 4. Status pill
      const stBtn = pillRow.createEl("button", {
        cls: `pt-add-drawer-pill ${this.addDrawerStatus ? "has-val pt-status-val" : ""}`,
        text: this.addDrawerStatus ?? "Status",
        attr: { type: "button" },
      });
      if (this.addDrawerStatus) {
        stBtn.setCssProps({ "--pt-prop-color": STATUS_COLORS[this.addDrawerStatus] });
      }
      stBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const menu = new Menu();
        for (const st of TASK_STATUSES) {
          menu.addItem((item) =>
            item
              .setTitle(st)
              .setIcon("circle-dot")
              .setChecked(this.addDrawerStatus === st)
              .onClick(() => {
                this.addDrawerStatus = st;
                renderPills();
                input.focus();
              })
          );
        }
        if (this.addDrawerStatus) {
          menu.addSeparator();
          menu.addItem((item) =>
            item.setTitle("Default Status").setIcon("x").onClick(() => {
              this.addDrawerStatus = null;
              renderPills();
              input.focus();
            })
          );
        }
        menu.showAtMouseEvent(e);
      });

      // 5. Tags pill
      const tagBtn = pillRow.createEl("button", {
        cls: `pt-add-drawer-pill ${this.addDrawerTags.length > 0 ? "has-val" : ""}`,
        text: this.addDrawerTags.length > 0 ? this.addDrawerTags.join(", ") : "Tags",
        attr: { type: "button" },
      });
      tagBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.closeColumnMenu();
        const pureTasksTags = Array.from(new Set(this.tasks.flatMap((t) => t.tags))).sort((a, b) => a.localeCompare(b));
        this.activeColumnMenuCleanup = openTagsPopover({
          triggerEl: tagBtn,
          clientX: e.clientX,
          clientY: e.clientY,
          accentColor: this.plugin.settings.accentColor || "#3f4a5a",
          pureTasksTags,
          getVaultTags: () => getAllVaultTags(this.app),
          includeFullVault: Boolean(this.plugin.settings.includeVaultTags),
          onToggleIncludeFullVault: (val) => {
            this.plugin.settings.includeVaultTags = val;
            void this.plugin.saveSettings();
          },
          selectedTags: this.addDrawerTags,
          onToggleTag: (tg, nextChecked) => {
            this.addDrawerTags = nextChecked
              ? Array.from(new Set([...this.addDrawerTags, tg]))
              : this.addDrawerTags.filter((x) => x !== tg);
            renderPills();
          },
          onClearTags: () => {
            this.addDrawerTags = [];
            renderPills();
          },
          onClose: () => {
            if (input.isConnected) input.focus();
          },
        });
      });

      // 6. Project / Type searchable picker pill
      const projObj = this.projects.find((p) => p.folderPath === this.addDrawerProjectFolder);
      const projLabel = projObj ? projObj.name : "Inbox";
      const projBtn = pillRow.createEl("button", {
        cls: "pt-add-drawer-pill has-val",
        text: this.addDrawerSection ? `${projLabel} / ${this.addDrawerSection}` : projLabel,
        attr: { type: "button", "aria-label": "Choose project and section" },
      });
      projBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.closeColumnMenu();
        this.activeColumnMenuCleanup = openProjectTypePopover({
          triggerEl: projBtn,
          clientX: e.clientX,
          clientY: e.clientY,
          accentColor: this.plugin.settings.accentColor || "#3f4a5a",
          projects: this.projects,
          selectedFolder: this.addDrawerProjectFolder,
          selectedType: this.addDrawerSection,
          onSelect: (p, sec) => {
            this.addDrawerProjectFolder = p.folderPath;
            this.addDrawerSection = sec;
            renderPills();
            input.focus();
          },
          onCreateProject: async (name) => {
            const created = await createProjectEntry(
              this.app,
              this.plugin.settings.tasksFolder,
              this.projects,
              name
            );
            if (created) {
              this.addDrawerProjectFolder = created.folderPath;
              this.addDrawerSection = "";
              this.addDrawerFocusRequested = true;
              await this.refresh();
            }
            return created;
          },
          onCreateSection: async (proj, secName) => {
            await this.addSectionToProject(proj.folderPath, secName);
          },
        });
      });

      // 7. Notes toggle pill (expands Markdown body editor below)
      const notesBtn = pillRow.createEl("button", {
        cls: `pt-add-drawer-pill ${this.addDrawerNotesOpen ? "has-val" : ""}`,
        text: "Notes",
        attr: { type: "button", "aria-pressed": String(this.addDrawerNotesOpen) },
      });
      notesBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.addDrawerNotesOpen = !this.addDrawerNotesOpen;
        renderPills();
        renderNotesSlot();
        if (this.addDrawerNotesOpen && notesArea && input.value.trim()) {
          notesArea.focus();
        } else {
          input.focus();
        }
      });

      // 8. Reset button (far right bottom — restores current view context defaults)
      const resetBtn = pillRow.createEl("button", {
        cls: "pt-add-drawer-reset",
        text: "Reset",
        attr: { type: "button", "aria-label": "Reset options to current view defaults" },
      });
      resetBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.resetAddDrawerToContext();
        if (notesArea) notesArea.value = "";
        renderPills();
        renderNotesSlot();
        input.focus();
      });
    };

    const ignoredTokens = new Set<QuickAddTokenKind>();

    const updatePreview = () => {
      preview.empty();
      const raw = input.value.trim();
      if (!raw) {
        ignoredTokens.clear();
        preview.setCssStyles({ display: "none" });
        return;
      }
      const p = parseQuickAdd(raw);
      const hasTokens = Boolean(p.dueDate || p.recurrence || p.priority > 0 || p.projectHint || p.sectionHint);
      if (!hasTokens) {
        preview.setCssStyles({ display: "none" });
        return;
      }
      preview.setCssStyles({ display: "flex" });

      const addTogglePill = (
        kind: QuickAddTokenKind,
        baseCls: string,
        iconName: string | null,
        labelText: string
      ) => {
        const isIgnored = ignoredTokens.has(kind);
        const pill = preview.createEl("button", {
          cls: `pt-pill pt-qa-toggle-pill ${baseCls} ${isIgnored ? "is-ignored" : ""}`,
          attr: {
            type: "button",
            "aria-pressed": String(!isIgnored),
            title: isIgnored
              ? "Ignored — click to re-enable smart parsing"
              : "Click to keep as plain text instead of parsing",
          },
        });
        if (iconName) {
          const ico = pill.createSpan({ cls: "pt-pill-ico" });
          setIcon(ico, iconName);
        }
        pill.createSpan({ text: labelText });
        pill.addEventListener("click", (ev) => {
          ev.stopPropagation();
          if (ignoredTokens.has(kind)) ignoredTokens.delete(kind);
          else ignoredTokens.add(kind);
          updatePreview();
          input.focus();
        });
      };

      if (p.dueDate) {
        const lbl = p.dueTime ? `${formatHumanDate(p.dueDate)} · ${p.dueTime}` : formatHumanDate(p.dueDate);
        addTogglePill("date", "pt-pill-today", "calendar", lbl);
      }
      if (p.recurrence) {
        addTogglePill("recurrence", "pt-pill-rec", "repeat", p.recurrence);
      }
      if (p.priority > 0) {
        addTogglePill("priority", `pt-prio-${p.priority}`, null, PRIORITY_LABELS[p.priority]);
      }
      if (p.projectHint || p.sectionHint) {
        const label = [p.projectHint ? `#${p.projectHint}` : "", p.sectionHint ? `/${p.sectionHint}` : ""]
          .filter(Boolean)
          .join(" ");
        addTogglePill("project", "pt-pill-proj", null, label);
      }
    };

    const submit = async () => {
      const raw = input.value.trim();
      if (!raw) return;

      const parsed = parseQuickAdd(raw, ignoredTokens);
      ignoredTokens.clear();
      if (!parsed.title) return;
      const notesRaw = notesArea ? notesArea.value.trim() : "";
      const bodyNotes = notesRaw ? notesRaw.split("\n") : [];
      input.value = "";
      if (notesArea) {
        notesArea.value = "";
        autoGrowNotes(notesArea);
      }

      let targetFolder = this.addDrawerProjectFolder || `${this.plugin.settings.tasksFolder}/Inbox`;
      const targetSection = parsed.sectionHint || this.addDrawerSection;
      if (parsed.projectHint) {
        const match = this.projects.find((pr) => pr.name.toLowerCase() === parsed.projectHint!.toLowerCase());
        targetFolder = match ? match.folderPath : `${this.plugin.settings.tasksFolder}/${parsed.projectHint}`;
      }

      const finalPriority: PriorityLevel =
        parsed.priority > 0 ? parsed.priority : (this.addDrawerPriority ?? 0);

      const res = await createOrMergeTaskNote(
        this.app,
        targetFolder,
        targetSection,
        {
          title: parsed.title,
          dueDate: parsed.dueDate ?? this.addDrawerDueDate,
          dueTime: parsed.dueTime ?? this.addDrawerDueTime,
          recurrence: parsed.recurrence ?? this.addDrawerRecurrence,
          priority: finalPriority,
          tags: this.addDrawerTags,
          status: this.addDrawerStatus ?? undefined,
        },
        bodyNotes,
        { autoTitleCase: this.plugin.settings.autoTitleCase ?? true, mergeDuplicates: true }
      );
      this.addDrawerStatusMsg = res.merged ? "Merged ✓" : "Added ✓";
      this.addDrawerFocusRequested = true;
      await this.refresh();
    };

    const suggest = attachTaskSuggest({
      inputEl: input,
      listEl: suggestListEl,
      getTasks: () => this.tasks,
      onReopen: async (task) => {
        input.value = "";
        suggest.clear();
        const ok = await reopenTaskNote(this.app, task, {
          dueDate: this.addDrawerDueDate,
          dueTime: this.addDrawerDueTime,
          recurrence: this.addDrawerRecurrence,
        });
        if (ok) {
          this.addDrawerStatusMsg = "Reopened ✓";
          this.addDrawerFocusRequested = true;
          await this.refresh();
        }
      },
      onClone: async (task) => {
        input.value = "";
        suggest.clear();
        const cloned = await cloneTaskNote(
          this.app,
          task,
          {
            dueDate: this.addDrawerDueDate,
            dueTime: this.addDrawerDueTime,
            recurrence: this.addDrawerRecurrence,
          },
          `${this.plugin.settings.tasksFolder}/Inbox`
        );
        if (cloned) {
          this.addDrawerStatusMsg = "Cloned ✓";
          this.addDrawerFocusRequested = true;
          await this.refresh();
        }
      },
      onOpenExisting: (task) => {
        input.value = "";
        suggest.clear();
        this.openTaskEditor(task);
      },
    });

    renderPills();
    renderNotesSlot();
    updatePreview();
    input.addEventListener("input", () => {
      updatePreview();
      suggest.update();
    });

    input.addEventListener("keydown", (e) => {
      if (suggest.handleKeyDown(e)) return;
      if (e.key === "Enter") {
        e.preventDefault();
        void submit();
      } else if (e.key === "Escape") {
        e.preventDefault();
        this.closeAddDrawer();
      }
    });
  }

  private renderTemplatesView(bodyEl: HTMLElement): void {
    bodyEl.empty();

    if (this.templates.length === 0) {
      bodyEl.createDiv({
        cls: "pt-empty",
        text: `No templates found in ${this.plugin.settings.templatesFolder}.`,
      });
      return;
    }

    const grid = bodyEl.createDiv({ cls: "pt-template-grid" });
    for (const tpl of this.templates) {
      const card = grid.createDiv({ cls: "pt-template-card" });

      const top = card.createDiv({ cls: "pt-template-top" });
      const titleWrap = top.createDiv({ cls: "pt-template-title-wrap" });
      const ico = titleWrap.createSpan({ cls: "pt-template-ico" });
      setIcon(ico, "list-checks");
      titleWrap.createDiv({ cls: "pt-template-title", text: tpl.name });

      const editBtn = top.createEl("button", {
        cls: "pt-header-icon-btn pt-template-edit",
        attr: { title: "Edit template", "aria-label": `Edit ${tpl.name}` },
      });
      setIcon(editBtn, "pencil");
      editBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void this.app.workspace.openLinkText(tpl.filePath, "", false);
      });

      const foot = card.createDiv({ cls: "pt-template-foot" });
      const itemLabel = `${tpl.itemCount} ${tpl.itemCount === 1 ? "item" : "items"}`;
      const secLabel =
        tpl.sectionCount && tpl.sectionCount > 0
          ? ` · ${tpl.sectionCount} ${tpl.sectionCount === 1 ? "section" : "sections"}`
          : "";
      foot.createDiv({ cls: "pt-template-meta", text: `${itemLabel}${secLabel}` });

      const runBtn = foot.createEl("button", {
        cls: "pt-template-run",
        attr: { title: `Start a new ${tpl.name} checklist` },
      });
      const playIco = runBtn.createSpan({ cls: "pt-template-run-ico" });
      setIcon(playIco, "play");
      runBtn.createSpan({ text: "Run" });
      runBtn.addEventListener("click", (e) => { void (async () => {
        e.stopPropagation();
        const newPath = await runTemplate(this.app, tpl, this.plugin.settings.activeFolder);
        await this.refresh();
        const spawned = this.activeChecklists.find((a) => a.filePath === newPath);
        if (spawned) {
          this.setFilter({ kind: "active", filePath: spawned.filePath, name: spawned.name });
          this.render();
        }
      })(); });
    }
  }

  private openSavedFilter(sf: SavedFilter): void {
    this.setFilter({ kind: "savedFilter", filterId: sf.id });
    this.sidebarOpenMobile = false;
    this.render();
  }

  private openFilterEditor(existing: SavedFilter | null): void {
    new FilterEditorModal(
      this.app,
      this.plugin,
      this.tasks,
      this.projects,
      existing,
      async (updated) => {
        const list = [...(this.plugin.settings.savedFilters || [])];
        const idx = list.findIndex((f) => f.id === updated.id);
        if (idx >= 0) list[idx] = updated;
        else list.push(updated);
        this.plugin.settings.savedFilters = list;
        await this.plugin.saveSettings();
      },
      async (deleteId) => {
        this.plugin.settings.savedFilters = (this.plugin.settings.savedFilters || []).filter(
          (f) => f.id !== deleteId
        );
        const delFltKey = `savedFilter:${deleteId}`;
        if (this.plugin.settings.viewSettings?.[delFltKey]) {
          delete this.plugin.settings.viewSettings[delFltKey];
        }
        if (this.filter.kind === "savedFilter" && this.filter.filterId === deleteId) {
          this.setFilter({ kind: "filtersHome" });
        }
        await this.plugin.saveSettings();
      }
    ).open();
  }

  private async toggleFilterFavorite(sf: SavedFilter): Promise<void> {
    const list = (this.plugin.settings.savedFilters || []).map((f) =>
      f.id === sf.id ? { ...f, favorite: !f.favorite } : f
    );
    this.plugin.settings.savedFilters = list;
    await this.plugin.saveSettings();
  }

  private async toggleTagFavorite(tag: string): Promise<void> {
    const favs = new Set(this.plugin.settings.favoriteTags || []);
    if (favs.has(tag)) favs.delete(tag);
    else favs.add(tag);
    this.plugin.settings.favoriteTags = Array.from(favs);
    await this.plugin.saveSettings();
  }

  private async toggleProjectFavorite(folderPath: string): Promise<void> {
    const favs = new Set(this.plugin.settings.favoriteProjects || []);
    if (favs.has(folderPath)) favs.delete(folderPath);
    else favs.add(folderPath);
    this.plugin.settings.favoriteProjects = Array.from(favs);
    await this.plugin.saveSettings();
  }

  private getAllTagCounts(): Array<{ tag: string; count: number }> {
    const map = new Map<string, number>();
    for (const t of this.tasks) {
      if (t.isActiveChecklist) continue;
      for (const tag of t.tags) {
        if (!map.has(tag)) map.set(tag, 0);
        if (!t.completed) map.set(tag, (map.get(tag) || 0) + 1);
      }
    }
    return Array.from(map.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => a.tag.localeCompare(b.tag));
  }

  private openFilterStyleModal(sf: SavedFilter): void {
    new ProjectStyleModal(this.app, this.plugin, {
      name: sf.name,
      icon: sf.icon,
      color: sf.color,
      defaultIcon: "droplet",
      onSave: async (icon, color) => {
        const list = (this.plugin.settings.savedFilters || []).map((f) =>
          f.id === sf.id ? { ...f, icon, color } : f
        );
        this.plugin.settings.savedFilters = list;
        await this.plugin.saveSettings();
      },
      onReset: async () => {
        const list = (this.plugin.settings.savedFilters || []).map((f) => {
          if (f.id !== sf.id) return f;
          const { icon: _icon, color: _color, ...rest } = f;
          return rest;
        });
        this.plugin.settings.savedFilters = list;
        await this.plugin.saveSettings();
      },
    }).open();
  }

  private renderFiltersHomeView(bodyEl: HTMLElement): void {
    bodyEl.empty();

    // --- Filters ---
    const fltSec = bodyEl.createDiv({ cls: "pt-fl-section" });
    const fltHead = fltSec.createDiv({ cls: "pt-fl-head" });
    fltHead.createSpan({ cls: "pt-fl-title", text: "Filters" });
    const fltHeadActs = fltHead.createDiv({ cls: "pt-fl-head-acts" });
    if (isAiEnabled(this.plugin.settings)) {
      const aiFltBtn = fltHeadActs.createEl("button", {
        cls: "pt-icon-btn pt-header-icon-btn",
        attr: { title: "AI Filter — generate a filter from plain English", "aria-label": "AI Filter" },
      });
      setIcon(aiFltBtn, "sparkles");
      aiFltBtn.addEventListener("click", () => {
        new AiFilterPromptModal(this.app, this.plugin, this.projects, this.tasks, (draft) => {
          this.openFilterEditor(draft);
        }).open();
      });
    }
    const addFltBtn = fltHeadActs.createEl("button", {
      cls: "pt-icon-btn pt-header-icon-btn",
      attr: { title: "New filter", "aria-label": "New filter" },
    });
    setIcon(addFltBtn, "plus");
    addFltBtn.addEventListener("click", () => this.openFilterEditor(null));

    const savedFilters = this.plugin.settings.savedFilters || [];
    const fltList = fltSec.createDiv({ cls: "pt-fl-list" });
    let draggingFilterId: string | null = null;

    const clearFilterDropMarks = () => {
      fltList
        .querySelectorAll(".is-fl-drop-before, .is-fl-drop-after")
        .forEach((el) => el.removeClass("is-fl-drop-before", "is-fl-drop-after"));
    };

    if (savedFilters.length === 0) {
      fltList.createDiv({ cls: "pt-fl-empty", text: "No saved filters yet. Create one to query any YAML property." });
    } else {
      for (const sf of savedFilters) {
        const count = this.tasks.filter((t) => !t.completed && evaluateFilter(t, sf)).length;
        const row = this.createSwipeableFilterListRow(
          fltList,
          [
            {
              cls: `is-star ${sf.favorite ? "is-fav" : ""}`,
              icon: "star",
              label: sf.favorite ? "Remove from Favorites" : "Add to Favorites",
              onTap: () => {
                void this.toggleFilterFavorite(sf);
              },
            },
            {
              cls: "is-edit",
              icon: "pencil",
              label: "Edit Filter",
              onTap: () => this.openFilterEditor(sf),
            },
            {
              cls: "is-del",
              icon: "trash-2",
              label: "Delete Filter",
              onTap: () => {
                void this.deleteSavedFilter(sf.id);
              },
            },
          ]
        );

        // Drag-to-sort saved filters
        row.setAttr("draggable", "true");
        row.addEventListener("dragstart", (e) => {
          draggingFilterId = sf.id;
          if (e.dataTransfer) {
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", sf.id);
          }
          row.addClass("is-dragging");
        });
        row.addEventListener("dragend", () => {
          draggingFilterId = null;
          row.removeClass("is-dragging");
          clearFilterDropMarks();
        });
        row.addEventListener("dragover", (e) => {
          if (!draggingFilterId || draggingFilterId === sf.id) return;
          e.preventDefault();
          if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
          const rect = row.getBoundingClientRect();
          const isBefore = e.clientY < rect.top + rect.height / 2;
          row.toggleClass("is-fl-drop-before", isBefore);
          row.toggleClass("is-fl-drop-after", !isBefore);
        });
        row.addEventListener("dragleave", () => {
          row.removeClass("is-fl-drop-before", "is-fl-drop-after");
        });
        row.addEventListener("drop", (e) => {
          if (!draggingFilterId || draggingFilterId === sf.id) return;
          e.preventDefault();
          const sourceId = draggingFilterId;
          const dropBefore = row.hasClass("is-fl-drop-before");
          clearFilterDropMarks();
          draggingFilterId = null;
          void (async () => {
            const current = [...(this.plugin.settings.savedFilters || [])];
            const fromIdx = current.findIndex((x) => x.id === sourceId);
            if (fromIdx < 0) return;
            const [moved] = current.splice(fromIdx, 1);
            const targetIdx = current.findIndex((x) => x.id === sf.id);
            if (targetIdx < 0) return;
            const insertIdx = dropBefore ? targetIdx : targetIdx + 1;
            current.splice(insertIdx, 0, moved);
            this.plugin.settings.savedFilters = current;
            await this.plugin.saveSettings();
          })();
        });

        const ico = row.createSpan({
          cls: "pt-fl-ico is-clickable",
          attr: { title: "Customize Icon & Color", "aria-label": "Customize Icon & Color" },
        });
        setIcon(ico, sf.icon || "droplet");
        if (sf.color) {
          ico.setCssStyles({ color: sf.color });
        }
        ico.addEventListener("click", (e) => {
          e.stopPropagation();
          this.openFilterStyleModal(sf);
        });

        const info = row.createDiv({ cls: "pt-fl-info" });
        info.createDiv({ cls: "pt-fl-name", text: sf.name });
        info.createDiv({ cls: "pt-fl-desc", text: describeFilter(sf) });

        row.createSpan({ cls: "pt-fl-count", text: count > 0 ? String(count) : "" });
        this.attachFilterRowMenu(row, sf, () => this.openSavedFilter(sf));
      }
    }

    // --- Tags (from YAML tags: property) ---
    const tagSec = bodyEl.createDiv({ cls: "pt-fl-section" });
    const tagHead = tagSec.createDiv({ cls: "pt-fl-head" });
    tagHead.createSpan({ cls: "pt-fl-title", text: "Tags" });

    const tagCounts = this.getAllTagCounts();
    const favTags = new Set(this.plugin.settings.favoriteTags || []);
    const tagList = tagSec.createDiv({ cls: "pt-fl-list" });

    if (tagCounts.length === 0) {
      tagList.createDiv({
        cls: "pt-fl-empty",
        text: "No YAML tags found yet. Add tags to any task in its editor modal.",
      });
    } else {
      for (const item of tagCounts) {
        const isFav = favTags.has(item.tag);
        const row = this.createSwipeableFilterListRow(
          tagList,
          [
            {
              cls: `is-star ${isFav ? "is-fav" : ""}`,
              icon: "star",
              label: isFav ? "Remove from Favorites" : "Add to Favorites",
              onTap: () => {
                void this.toggleTagFavorite(item.tag);
              },
            },
          ]
        );
        const ico = row.createSpan({ cls: "pt-fl-ico" });
        setIcon(ico, "tag");

        const info = row.createDiv({ cls: "pt-fl-info" });
        info.createDiv({ cls: "pt-fl-name", text: item.tag });

        row.createSpan({ cls: "pt-fl-count", text: item.count > 0 ? String(item.count) : "" });
        this.attachTagRowMenu(row, item.tag, isFav, () => {
          this.setFilter({ kind: "tag", tag: item.tag });
          this.sidebarOpenMobile = false;
          this.render();
        });
      }
    }
  }

  private async deleteSavedFilter(filterId: string): Promise<void> {
    this.plugin.settings.savedFilters = (this.plugin.settings.savedFilters || []).filter(
      (x) => x.id !== filterId
    );
    const delFltKey = `savedFilter:${filterId}`;
    if (this.plugin.settings.viewSettings?.[delFltKey]) {
      delete this.plugin.settings.viewSettings[delFltKey];
    }
    if (this.filter.kind === "savedFilter" && this.filter.filterId === filterId) {
      this.setFilter({ kind: "filtersHome" });
    }
    await this.plugin.saveSettings();
  }

  private createSwipeableFilterListRow(
    parent: HTMLElement,
    actions: Array<{ cls: string; icon: string; label: string; onTap: () => void }>
  ): HTMLElement {
    const enableSwipe = Platform.isMobile && actions.length > 0;
    if (!enableSwipe) {
      return parent.createDiv({ cls: "pt-fl-row" });
    }

    const rowHost = parent.createDiv({ cls: "pt-swipe-wrap" });
    const tray = rowHost.createDiv({ cls: "pt-swipe-actions" });

    let closeSwipe: (() => void) | null = null;
    let swipeOpen = false;
    let justSwiped = false;

    for (const act of actions) {
      const btn = tray.createEl("button", {
        cls: `pt-swipe-act ${act.cls}`,
        attr: { type: "button", title: act.label, "aria-label": act.label },
      });
      setIcon(btn, act.icon);
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        closeSwipe?.();
        act.onTap();
      });
    }

    const row = rowHost.createDiv({ cls: "pt-fl-row is-swipeable" });

    const getActionWidth = (): number => {
      const fallback = tray.childElementCount * 44 + 16;
      const measured = tray.scrollWidth > 0 ? tray.scrollWidth : fallback;
      const maxWidth = rowHost.clientWidth > 160 ? rowHost.clientWidth - 48 : measured;
      return Math.min(measured, maxWidth);
    };

    let startX = 0;
    let startY = 0;
    let baseOffset = 0;
    let currentX = 0;
    let direction: "none" | "h" | "v" = "none";

    const applyOffset = (x: number) => {
      currentX = x;
      rowHost.toggleClass("is-swipe-active", x < 0);
      row.setCssStyles({ transform: x === 0 ? "" : `translateX(${x}px)` });
    };

    closeSwipe = () => {
      swipeOpen = false;
      row.removeClass("is-swiping");
      applyOffset(0);
      if (this.activeSwipeClose === closeSwipe) {
        this.activeSwipeClose = null;
      }
    };

    const openSwipe = () => {
      if (this.activeSwipeClose && this.activeSwipeClose !== closeSwipe) {
        this.activeSwipeClose();
      }
      swipeOpen = true;
      row.removeClass("is-swiping");
      applyOffset(-getActionWidth());
      this.activeSwipeClose = closeSwipe;
    };

    row.addEventListener(
      "touchstart",
      (e: TouchEvent) => {
        if (e.touches.length !== 1) return;
        if (this.activeSwipeClose && this.activeSwipeClose !== closeSwipe) {
          this.activeSwipeClose();
        }
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
        baseOffset = swipeOpen ? -getActionWidth() : 0;
        currentX = baseOffset;
        direction = "none";
      },
      { passive: true }
    );

    row.addEventListener(
      "touchmove",
      (e: TouchEvent) => {
        if (e.touches.length !== 1) return;
        const dx = e.touches[0].clientX - startX;
        const dy = e.touches[0].clientY - startY;
        if (direction === "none") {
          if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
            direction = "v";
            return;
          }
          if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
            direction = "h";
            row.addClass("is-swiping");
          } else {
            return;
          }
        }
        if (direction === "h") {
          e.stopPropagation();
          e.preventDefault();
          const actionWidth = getActionWidth();
          const raw = baseOffset + dx;
          const clamped = Math.max(-actionWidth - 22, Math.min(0, raw));
          applyOffset(clamped);
        }
      },
      { passive: false }
    );

    const finishSwipe = () => {
      if (direction !== "h") return;
      justSwiped = true;
      window.setTimeout(() => {
        justSwiped = false;
      }, 260);
      const actionWidth = getActionWidth();
      if (currentX < -Math.min(actionWidth * 0.35, 72)) {
        openSwipe();
      } else {
        closeSwipe?.();
      }
      direction = "none";
    };

    row.addEventListener("touchend", finishSwipe, { passive: true });
    row.addEventListener("touchcancel", finishSwipe, { passive: true });
    row.addEventListener(
      "click",
      (e) => {
        if (justSwiped) {
          e.stopPropagation();
          e.preventDefault();
          return;
        }
        if (swipeOpen) {
          e.stopPropagation();
          e.preventDefault();
          closeSwipe?.();
        }
      },
      true
    );

    return row;
  }

  private showSavedFilterMenu(pos: MouseEvent | { x: number; y: number }, sf: SavedFilter): void {
    const menu = new Menu();
    menu.addItem((item) =>
      item
        .setTitle("Edit Filter")
        .setIcon("pencil")
        .onClick(() => this.openFilterEditor(sf))
    );
    menu.addItem((item) =>
      item
        .setTitle("Customize Icon & Color")
        .setIcon("palette")
        .onClick(() => this.openFilterStyleModal(sf))
    );
    menu.addItem((item) =>
      item
        .setTitle(sf.favorite ? "Remove from Favorites" : "Add to Favorites")
        .setIcon("star")
        .onClick(() => {
          void this.toggleFilterFavorite(sf);
        })
    );
    menu.addSeparator();
    menu.addItem((item) =>
      item
        .setTitle("Delete Filter")
        .setIcon("trash-2")
        .onClick(() => {
          void this.deleteSavedFilter(sf.id);
        })
    );
    if (pos instanceof MouseEvent) {
      menu.showAtMouseEvent(pos);
    } else {
      menu.showAtPosition(pos);
    }
  }

  private attachRowLongPressAndContext(
    row: HTMLElement,
    onOpenMenu: (pos: MouseEvent | { x: number; y: number }) => void,
    onClick: () => void
  ): void {
    let pressTimer: number | null = null;
    let longPressed = false;
    let startX = 0;
    let startY = 0;
    let lastMenuAt = 0;

    const clearTimer = () => {
      if (pressTimer !== null) {
        window.clearTimeout(pressTimer);
        pressTimer = null;
      }
    };

    row.addEventListener("contextmenu", (e) => {
      if ((e.target as HTMLElement | null)?.closest("button")) return;
      e.preventDefault();
      if (Date.now() - lastMenuAt < 650) return;
      lastMenuAt = Date.now();
      onOpenMenu(e);
    });

    row.addEventListener(
      "touchstart",
      (e: TouchEvent) => {
        if ((e.target as HTMLElement | null)?.closest("button")) return;
        if (e.touches.length !== 1) {
          clearTimer();
          return;
        }
        const t = e.touches[0];
        startX = t.clientX;
        startY = t.clientY;
        longPressed = false;
        clearTimer();
        pressTimer = window.setTimeout(() => {
          pressTimer = null;
          longPressed = true;
          lastMenuAt = Date.now();
          onOpenMenu({ x: startX, y: startY });
        }, 500);
      },
      { passive: true }
    );

    row.addEventListener(
      "touchmove",
      (e: TouchEvent) => {
        if (pressTimer === null) return;
        const t = e.touches[0];
        if (!t || Math.hypot(t.clientX - startX, t.clientY - startY) > 8) {
          clearTimer();
        }
      },
      { passive: true }
    );

    row.addEventListener("touchend", clearTimer, { passive: true });
    row.addEventListener("touchcancel", clearTimer, { passive: true });

    row.addEventListener("click", (e) => {
      if (longPressed) {
        longPressed = false;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      onClick();
    });
  }

  private attachFilterRowMenu(row: HTMLElement, sf: SavedFilter, onClick: () => void): void {
    this.attachRowLongPressAndContext(row, (pos) => this.showSavedFilterMenu(pos, sf), onClick);
  }

  private attachTagRowMenu(
    row: HTMLElement,
    tag: string,
    isFav: boolean,
    onClick: () => void
  ): void {
    this.attachRowLongPressAndContext(
      row,
      (pos) => {
        const menu = new Menu();
        menu.addItem((item) =>
          item
            .setTitle(isFav ? "Remove from Favorites" : "Add to Favorites")
            .setIcon("star")
            .onClick(() => {
              void this.toggleTagFavorite(tag);
            })
        );
        if (pos instanceof MouseEvent) {
          menu.showAtMouseEvent(pos);
        } else {
          menu.showAtPosition(pos);
        }
      },
      onClick
    );
  }

  private renderCompletedDrilldownView(bodyEl: HTMLElement): void {
    bodyEl.empty();
    if (this.filter.kind !== "completedDrilldown") return;
    const scope = this.filter.scope;

    const today = todayISO();
    const todayDate = parseDateISO(today);

    // Combine persisted history + backfill from existing Done tasks not yet in history
    const loggedPaths = new Set(this.completionHistory.map((e) => e.filePath).filter(Boolean));
    const allEntries: CompletionLogEntry[] = [...this.completionHistory];
    for (const t of this.tasks) {
      if (t.isActiveChecklist || t.status !== "Done") continue;
      if (loggedPaths.has(t.filePath)) continue;
      const d = t.completedDate;
      if (!d) continue;
      allEntries.push({
        date: d,
        title: t.title,
        project: t.projectName,
        section: t.section,
        priority: t.priority,
        filePath: t.filePath,
        recurring: Boolean(t.recurrence),
      });
    }

    const weekStartIso = formatDateISO(addDays(todayDate, -todayDate.getDay()));
    const monthPrefix = today.slice(0, 7);
    const yearPrefix = today.slice(0, 4);

    // Build streak date set
    const streakDates = new Set<string>();
    if (scope === "streak") {
      const byDay = new Map<string, number>();
      for (const e of allEntries) byDay.set(e.date, (byDay.get(e.date) || 0) + 1);
      let cursor = new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate());
      if (!byDay.get(formatDateISO(cursor))) cursor = addDays(cursor, -1);
      while ((byDay.get(formatDateISO(cursor)) || 0) > 0) {
        streakDates.add(formatDateISO(cursor));
        cursor = addDays(cursor, -1);
      }
    }

    const filtered = allEntries
      .filter((e) => {
        if (scope === "today") return e.date === today;
        if (scope === "week") return e.date >= weekStartIso && e.date <= today;
        if (scope === "month") return e.date.startsWith(monthPrefix);
        if (scope === "year") return e.date.startsWith(yearPrefix);
        return streakDates.has(e.date);
      })
      .sort((a, b) => b.date.localeCompare(a.date));

    if (this.resultCountEl) {
      this.resultCountEl.setText(`${filtered.length} completed`);
    }

    if (filtered.length === 0) {
      bodyEl.createDiv({ cls: "pt-empty", text: "No completed tasks for this period." });
      return;
    }

    const taskByPath = new Map<string, PureTask>();
    for (const t of this.tasks) {
      if (t.filePath) taskByPath.set(t.filePath, t);
    }

    // Group by completion date (newest first)
    const grouped = new Map<string, CompletionLogEntry[]>();
    for (const e of filtered) {
      const arr = grouped.get(e.date) || [];
      arr.push(e);
      grouped.set(e.date, arr);
    }

    for (const [dateIso, entries] of grouped.entries()) {
      const sec = bodyEl.createDiv({ cls: "pt-section" });
      const head = sec.createDiv({ cls: "pt-section-head" });
      head.createSpan({ cls: "pt-section-title", text: formatHumanDate(dateIso) });
      head.createSpan({ cls: "pt-section-count", text: String(entries.length) });
      const ul = sec.createEl("ul", { cls: "pt-list" });

      for (const entry of entries) {
        const matched = entry.filePath ? taskByPath.get(entry.filePath) : undefined;
        if (matched) {
          const displayTask: PureTask = matched.completed
            ? matched
            : { ...matched, completed: true, status: "Done" };
          this.renderTaskRow(ul, displayTask, false, bodyEl);
        } else {
          // Read-only fallback row for historical entries whose note no longer exists
          const li = ul.createEl("li", { cls: "pt-row is-completed pt-drilldown-archived" });
          const cb = li.createEl("button", {
            cls: `pt-check p-${entry.priority ?? 0} is-checked`,
            attr: { disabled: "true", "aria-label": "Completed task" },
          });
          setIcon(cb, "check");
          const content = li.createDiv({ cls: "pt-row-content" });
          content.createDiv({ cls: "pt-row-title", text: entry.title });
          if (entry.project || entry.section) {
            const meta = content.createDiv({ cls: "pt-row-meta" });
            const label = entry.section ? `${entry.project} / ${entry.section}` : entry.project;
            meta.createSpan({ cls: "pt-meta-chip pt-meta-date", text: label });
          }
        }
      }
    }
  }

  private renderDashboardView(bodyEl: HTMLElement): void {
    bodyEl.empty();
    const today = todayISO();
    const todayDate = parseDateISO(today);

    // Combine persisted history + backfill from existing Done tasks not yet in history
    const loggedPaths = new Set(this.completionHistory.map((e) => e.filePath).filter(Boolean));
    const allEntries: CompletionLogEntry[] = [...this.completionHistory];
    for (const t of this.tasks) {
      if (t.isActiveChecklist || t.status !== "Done") continue;
      if (loggedPaths.has(t.filePath)) continue;
      const d = t.completedDate;
      if (!d) continue;
      allEntries.push({
        date: d,
        title: t.title,
        project: t.projectName,
        section: t.section,
        priority: t.priority,
        filePath: t.filePath,
        recurring: Boolean(t.recurrence),
      });
    }

    const byDay = new Map<string, number>();
    for (const e of allEntries) {
      byDay.set(e.date, (byDay.get(e.date) || 0) + 1);
    }

    const weekStartIso = formatDateISO(addDays(todayDate, -todayDate.getDay()));
    const monthPrefix = today.slice(0, 7);
    const yearPrefix = today.slice(0, 4);

    let countToday = 0;
    let countWeek = 0;
    let countMonth = 0;
    let countYear = 0;
    for (const e of allEntries) {
      if (e.date === today) countToday++;
      if (e.date >= weekStartIso && e.date <= today) countWeek++;
      if (e.date.startsWith(monthPrefix)) countMonth++;
      if (e.date.startsWith(yearPrefix)) countYear++;
    }

    // Current completion streak (consecutive days ending today or yesterday)
    let streak = 0;
    let cursor = new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate());
    if (!byDay.get(formatDateISO(cursor))) {
      cursor = addDays(cursor, -1);
    }
    while ((byDay.get(formatDateISO(cursor)) || 0) > 0) {
      streak++;
      cursor = addDays(cursor, -1);
    }

    const openTasks = this.getAllOpenCount();

    const dash = bodyEl.createDiv({ cls: "pt-dash" });

    // KPI Cards (clickable drill-downs)
    const kpiGrid = dash.createDiv({ cls: "pt-dash-kpis" });
    const kpis: Array<{ label: string; value: string; target: ViewFilter }> = [
      {
        label: "Today",
        value: String(countToday),
        target: { kind: "completedDrilldown", scope: "today", label: "Completed Today" },
      },
      {
        label: "This Week",
        value: String(countWeek),
        target: { kind: "completedDrilldown", scope: "week", label: "Completed This Week" },
      },
      {
        label: "This Month",
        value: String(countMonth),
        target: { kind: "completedDrilldown", scope: "month", label: "Completed This Month" },
      },
      {
        label: "This Year",
        value: String(countYear),
        target: { kind: "completedDrilldown", scope: "year", label: "Completed This Year" },
      },
      {
        label: "Streak",
        value: `${streak}d`,
        target: { kind: "completedDrilldown", scope: "streak", label: "Completed (Current Streak)" },
      },
      {
        label: "Open Tasks",
        value: String(openTasks),
        target: { kind: "smart", smart: "all" },
      },
    ];
    for (const k of kpis) {
      const card = kpiGrid.createDiv({
        cls: "pt-dash-kpi is-clickable",
        attr: { role: "button", tabindex: "0", title: `View ${k.label}` },
      });
      card.createDiv({ cls: "pt-dash-kpi-val", text: k.value });
      card.createDiv({ cls: "pt-dash-kpi-lbl", text: k.label });
      const activate = () => {
        this.setFilter(k.target);
        this.render();
      };
      card.addEventListener("click", activate);
      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          activate();
        }
      });
    }

    // 52-Week Activity Heatmap (full-width fluid grid + month labels)
    const heatSec = dash.createDiv({ cls: "pt-dash-card" });
    const heatHead = heatSec.createDiv({ cls: "pt-dash-card-head" });
    heatHead.createSpan({ cls: "pt-dash-card-title", text: "52-Week Activity" });
    heatHead.createSpan({ cls: "pt-dash-card-sub", text: `${allEntries.length} total completed` });

    const heatWrap = heatSec.createDiv({ cls: "pt-dash-heat-wrap" });
    const endDay = todayDate;
    const startSunday = addDays(endDay, -endDay.getDay() - 51 * 7);
    const totalHeatDays = Math.round((endDay.getTime() - startSunday.getTime()) / 86400000) + 1;
    const totalWeeks = Math.ceil(totalHeatDays / 7);
    heatWrap.setCssProps({ "--pt-heat-weeks": String(totalWeeks) });

    // Month labels aligned above the first week column of each month
    const heatShortMonths = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const monthsRow = heatWrap.createDiv({ cls: "pt-dash-heat-months" });
    let lastLabeledMonth = -1;
    for (let w = 0; w < totalWeeks; w++) {
      const weekStart = addDays(startSunday, w * 7);
      const m = weekStart.getMonth();
      const nextWeekM = w + 1 < totalWeeks ? addDays(startSunday, (w + 1) * 7).getMonth() : m;
      const showLabel = m !== lastLabeledMonth && !(w === 0 && nextWeekM !== m);
      if (showLabel) lastLabeledMonth = m;
      monthsRow.createSpan({
        cls: "pt-dash-heat-month",
        text: showLabel ? heatShortMonths[m] : "",
      });
    }

    const heatGrid = heatWrap.createDiv({ cls: "pt-dash-heatmap" });
    for (let i = 0; i < totalHeatDays; i++) {
      const d = addDays(startSunday, i);
      const iso = formatDateISO(d);
      const c = byDay.get(iso) || 0;
      const lvl = c === 0 ? 0 : c === 1 ? 1 : c <= 3 ? 2 : c <= 5 ? 3 : 4;
      heatGrid.createDiv({
        cls: `pt-heat-cell lvl-${lvl}`,
        attr: { title: `${iso}: ${c} completed` },
      });
    }

    // Period Bar Chart (Day / Week / Month / Year)
    const chartSec = dash.createDiv({ cls: "pt-dash-card" });
    const chartHead = chartSec.createDiv({ cls: "pt-dash-card-head" });
    chartHead.createSpan({ cls: "pt-dash-card-title", text: "Completions Over Time" });
    const periodTabs = chartHead.createDiv({ cls: "pt-cal-subtabs" });
    const periods: Array<{ key: "day" | "week" | "month" | "year"; label: string }> = [
      { key: "day", label: "Day" },
      { key: "week", label: "Week" },
      { key: "month", label: "Month" },
      { key: "year", label: "Year" },
    ];
    for (const p of periods) {
      const btn = periodTabs.createEl("button", {
        cls: `pt-cal-subtab ${this.dashPeriod === p.key ? "is-active" : ""}`,
        text: p.label,
      });
      btn.addEventListener("click", () => {
        this.dashPeriod = p.key;
        this.renderDashboardView(bodyEl);
      });
    }

    const bars: Array<{ label: string; count: number; title: string }> = [];
    const shortMonths = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    if (this.dashPeriod === "day") {
      for (let i = 13; i >= 0; i--) {
        const d = addDays(todayDate, -i);
        const iso = formatDateISO(d);
        const c = byDay.get(iso) || 0;
        bars.push({ label: `${d.getMonth() + 1}/${d.getDate()}`, count: c, title: `${iso}: ${c}` });
      }
    } else if (this.dashPeriod === "week") {
      const thisSun = addDays(todayDate, -todayDate.getDay());
      for (let w = 11; w >= 0; w--) {
        const ws = addDays(thisSun, -w * 7);
        let c = 0;
        for (let k = 0; k < 7; k++) {
          c += byDay.get(formatDateISO(addDays(ws, k))) || 0;
        }
        bars.push({
          label: `${ws.getMonth() + 1}/${ws.getDate()}`,
          count: c,
          title: `Week of ${formatDateISO(ws)}: ${c}`,
        });
      }
    } else if (this.dashPeriod === "month") {
      for (let m = 11; m >= 0; m--) {
        const dt = new Date(todayDate.getFullYear(), todayDate.getMonth() - m, 1);
        const pref = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
        const c = allEntries.filter((e) => e.date.startsWith(pref)).length;
        bars.push({ label: shortMonths[dt.getMonth()], count: c, title: `${pref}: ${c}` });
      }
    } else {
      const curY = todayDate.getFullYear();
      for (let y = curY - 4; y <= curY; y++) {
        const pref = String(y);
        const c = allEntries.filter((e) => e.date.startsWith(pref)).length;
        bars.push({ label: pref, count: c, title: `${pref}: ${c}` });
      }
    }

    const maxBar = Math.max(1, ...bars.map((b) => b.count));
    const barChart = chartSec.createDiv({ cls: "pt-dash-bars" });
    for (const b of bars) {
      const col = barChart.createDiv({ cls: "pt-dash-bar-col", attr: { title: b.title } });
      col.createDiv({ cls: "pt-dash-bar-num", text: b.count > 0 ? String(b.count) : "" });
      const track = col.createDiv({ cls: "pt-dash-bar-track" });
      const fill = track.createDiv({ cls: "pt-dash-bar-fill" });
      fill.style.height = `${Math.round((b.count / maxBar) * 100)}%`;
      col.createDiv({ cls: "pt-dash-bar-lbl", text: b.label });
    }

    // Breakdowns: Completed by Project & Completed by Priority
    const split = dash.createDiv({ cls: "pt-dash-split" });

    const projCard = split.createDiv({ cls: "pt-dash-card" });
    projCard.createDiv({ cls: "pt-dash-card-title", text: "Completed by Project" });
    const projCounts = new Map<string, number>();
    for (const e of allEntries) {
      const key = e.project || "Inbox";
      projCounts.set(key, (projCounts.get(key) || 0) + 1);
    }
    const sortedProjs = Array.from(projCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8);
    if (sortedProjs.length === 0) {
      projCard.createDiv({ cls: "pt-fl-empty", text: "Complete tasks to see project breakdown." });
    } else {
      const maxP = Math.max(1, sortedProjs[0][1]);
      const listEl = projCard.createDiv({ cls: "pt-dash-break-list" });
      for (const [name, cnt] of sortedProjs) {
        const row = listEl.createDiv({ cls: "pt-dash-break-row" });
        const top = row.createDiv({ cls: "pt-dash-break-top" });
        top.createSpan({ text: name });
        top.createSpan({ cls: "pt-dash-break-cnt", text: String(cnt) });
        const bar = row.createDiv({ cls: "pt-dash-break-track" });
        const fill = bar.createDiv({ cls: "pt-dash-break-fill" });
        fill.style.width = `${Math.round((cnt / maxP) * 100)}%`;
      }
    }

    const prioCard = split.createDiv({ cls: "pt-dash-card" });
    prioCard.createDiv({ cls: "pt-dash-card-title", text: "Completed by Priority" });
    const prioCounts = new Map<PriorityLevel, number>([
      [4, 0],
      [3, 0],
      [2, 0],
      [1, 0],
      [0, 0],
    ]);
    for (const e of allEntries) {
      const p: PriorityLevel = e.priority ?? 0;
      prioCounts.set(p, (prioCounts.get(p) || 0) + 1);
    }
    const maxPr = Math.max(1, ...Array.from(prioCounts.values()));
    const prioList = prioCard.createDiv({ cls: "pt-dash-break-list" });
    for (const lvl of [4, 3, 2, 1, 0] as PriorityLevel[]) {
      const cnt = prioCounts.get(lvl) || 0;
      const row = prioList.createDiv({ cls: "pt-dash-break-row" });
      const top = row.createDiv({ cls: "pt-dash-break-top" });
      top.createSpan({ text: PRIORITY_LABELS[lvl] });
      top.createSpan({ cls: "pt-dash-break-cnt", text: String(cnt) });
      const bar = row.createDiv({ cls: "pt-dash-break-track" });
      const fill = bar.createDiv({ cls: `pt-dash-break-fill pt-dash-prio-${lvl}` });
      fill.setCssProps({ width: `${Math.round((cnt / maxPr) * 100)}%` });
    }

    // Focus & Pomodoro analytics tiles (matching Dashboard tile styling)
    if (this.plugin.settings.enablePomodoroModule !== false) {
      const focusSec = renderDashboardPomodoroTiles({
        parent: dash,
        log: this.plugin.settings.pomodoroLog || [],
        engine: this.plugin.pomodoro,
        state: this.pomodoroDashState,
        onRerender: () => this.renderDashboardView(bodyEl),
        onOpenTimer: (triggerEl, clientX, clientY) => {
          this.plugin.togglePomodoroPopover(triggerEl, clientX, clientY);
        },
      });
      if (this.pendingScrollToFocus) {
        this.pendingScrollToFocus = false;
        window.requestAnimationFrame(() => {
          focusSec.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      }
    }
  }

  private toggleTaskSelection(taskId: string, shiftKey: boolean, bodyEl: HTMLElement): void {
    // Hold-Shift multi-select gesture (when not already in Select mode):
    // Toggle individual clicked tasks cleanly while Shift is held, then pop the Select bar on Shift keyup.
    if (shiftKey && !this.selectMode) {
      this.shiftSelectHeld = true;
      if (this.selectedTaskIds.has(taskId)) {
        this.selectedTaskIds.delete(taskId);
      } else {
        this.selectedTaskIds.add(taskId);
        this.lastSelectedTaskId = taskId;
      }
      this.renderTaskArea(bodyEl);
      return;
    }
    if (shiftKey && this.lastSelectedTaskId && this.lastRenderedTaskIds.length > 0) {
      const start = this.lastRenderedTaskIds.indexOf(this.lastSelectedTaskId);
      const end = this.lastRenderedTaskIds.indexOf(taskId);
      if (start !== -1 && end !== -1) {
        const lo = Math.min(start, end);
        const hi = Math.max(start, end);
        for (let i = lo; i <= hi; i++) {
          this.selectedTaskIds.add(this.lastRenderedTaskIds[i]);
        }
        this.lastSelectedTaskId = taskId;
        this.selectMode = true;
        this.renderTaskArea(bodyEl);
        return;
      }
    }
    if (this.selectedTaskIds.has(taskId)) {
      this.selectedTaskIds.delete(taskId);
    } else {
      this.selectedTaskIds.add(taskId);
      this.lastSelectedTaskId = taskId;
    }
    this.renderTaskArea(bodyEl);
  }

  private openDropScheduleModal(targets: PureTask[]): void {
    const modal = new Modal(this.app);
    modal.modalEl.addClass("pt-modal");
    const label =
      targets.length === 1 ? `Schedule "${targets[0].title}"` : `Schedule ${targets.length} tasks`;
    modal.titleEl.setText(label);
    const body = modal.contentEl;
    body.addClass("pt-bulk-modal");

    const applyDate = async (val: string | null) => {
      modal.close();
      for (const t of targets) {
        await updateTaskDue(this.app, t, val);
      }
      await this.refresh();
    };

    const today = todayISO();
    const tomorrow = formatDateISO(addDays(parseDateISO(today), 1));
    const dow = parseDateISO(today).getDay();
    const daysToSat = dow === 6 ? 7 : 6 - dow;
    const weekend = formatDateISO(addDays(parseDateISO(today), daysToSat));
    const nextWeek = formatDateISO(addDays(parseDateISO(today), 7));

    const quickRow = body.createDiv({ cls: "pt-drop-sched-pills" });
    for (const [text, iso] of [
      ["Tomorrow", tomorrow],
      ["This Weekend", weekend],
      ["Next Week", nextWeek],
      ["No Date", null],
    ] as Array<[string, string | null]>) {
      const btn = quickRow.createEl("button", {
        cls: "pt-btn",
        text,
        attr: { type: "button" },
      });
      btn.addEventListener("click", () => {
        void applyDate(iso);
      });
    }

    const row = body.createDiv({ cls: "pt-bulk-modal-row" });
    const input = row.createEl("input", {
      type: "date",
      cls: "pt-bulk-date-input",
      value: targets.length === 1 && targets[0].dueDate ? targets[0].dueDate : tomorrow,
    });
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        void applyDate(input.value || null);
      }
    });

    const footer = body.createDiv({ cls: "pt-bulk-modal-footer" });
    const cancelBtn = footer.createEl("button", {
      cls: "pt-btn",
      text: "Cancel",
      attr: { type: "button" },
    });
    cancelBtn.addEventListener("click", () => modal.close());

    const applyBtn = footer.createEl("button", {
      cls: "mod-cta",
      text: "Schedule",
      attr: { type: "button" },
    });
    applyBtn.addEventListener("click", () => {
      void applyDate(input.value || null);
    });

    modal.open();
    window.setTimeout(() => input.focus(), 10);
  }

  private openBulkDateModal(selected: PureTask[]): void {
    const modal = new Modal(this.app);
    modal.titleEl.setText(`Set due date (${selected.length} ${selected.length === 1 ? "task" : "tasks"})`);
    const body = modal.contentEl;
    body.addClass("pt-bulk-modal");

    const row = body.createDiv({ cls: "pt-bulk-modal-row" });
    const input = row.createEl("input", {
      type: "date",
      cls: "pt-bulk-date-input",
      value: todayISO(),
    });

    const footer = body.createDiv({ cls: "pt-bulk-modal-footer" });
    const cancelBtn = footer.createEl("button", { text: "Cancel" });
    cancelBtn.addEventListener("click", () => modal.close());

    const applyBtn = footer.createEl("button", { cls: "mod-cta", text: "Apply" });
    applyBtn.addEventListener("click", () => { void (async () => {
      const val = input.value || null;
      modal.close();
      for (const t of selected) {
        await updateTaskDue(this.app, t, val);
      }
      await this.refresh();
    })(); });

    modal.open();
    input.focus();
  }

  private openBulkDeleteModal(selected: PureTask[]): void {
    const modal = new Modal(this.app);
    modal.titleEl.setText(`Delete ${selected.length} ${selected.length === 1 ? "task" : "tasks"}?`);
    const body = modal.contentEl;
    body.createEl("p", {
      text: `Move ${selected.length} selected ${selected.length === 1 ? "task" : "tasks"} to Trash?`,
    });
    const footer = body.createDiv({ cls: "pt-bulk-modal-footer" });
    const cancelBtn = footer.createEl("button", { text: "Cancel" });
    cancelBtn.addEventListener("click", () => modal.close());

    const delBtn = footer.createEl("button", { cls: "mod-warning", text: "Delete" });
    delBtn.addEventListener("click", () => { void (async () => {
      modal.close();
      for (const t of selected) {
        await deleteTask(this.app, t);
      }
      this.selectedTaskIds.clear();
      this.lastSelectedTaskId = null;
      this.selectMode = false;
      await this.refresh();
    })(); });
    modal.open();
  }

  private renderBulkActionBar(bodyEl: HTMLElement, visibleList: PureTask[]): void {
    const selectableVisible = visibleList.filter((t) => t.isYamlNote);
    const selected = this.tasks.filter((t) => t.isYamlNote && this.selectedTaskIds.has(t.id));
    const count = selected.length;
    const allVisibleSelected =
      selectableVisible.length > 0 &&
      selectableVisible.every((t) => this.selectedTaskIds.has(t.id));

    const bar = bodyEl.createDiv({ cls: "pt-bulk-bar" });
    const left = bar.createDiv({ cls: "pt-bulk-left" });
    left.createSpan({
      cls: "pt-bulk-count",
      text: count > 0 ? `${count} selected` : "Select tasks",
    });

    const toggleAllBtn = left.createEl("button", {
      cls: "pt-bulk-btn pt-bulk-link",
      text: allVisibleSelected ? "Deselect all" : `Select all (${selectableVisible.length})`,
    });
    toggleAllBtn.addEventListener("click", () => {
      if (allVisibleSelected) {
        for (const t of selectableVisible) this.selectedTaskIds.delete(t.id);
      } else {
        for (const t of selectableVisible) this.selectedTaskIds.add(t.id);
      }
      this.renderTaskArea(bodyEl);
    });

    const acts = bar.createDiv({ cls: "pt-bulk-actions" });

    // Date
    const dateBtn = acts.createEl("button", {
      cls: "pt-bulk-btn",
      attr: { "aria-label": "Set due date", title: "Set due date" },
    });
    dateBtn.disabled = count === 0;
    const dateIco = dateBtn.createSpan({ cls: "pt-bulk-ico" });
    setIcon(dateIco, "calendar");
    dateBtn.createSpan({ cls: "pt-bulk-lbl", text: "Date" });
    dateBtn.addEventListener("click", (e) => {
      if (count === 0) return;
      const menu = new Menu();
      const today = todayISO();
      const tomorrow = formatDateISO(addDays(parseDateISO(today), 1));
      const nextWeek = formatDateISO(addDays(parseDateISO(today), 7));
      const applyDate = async (val: string | null, label: string) => {
        for (const t of selected) {
          await updateTaskDue(this.app, t, val);
        }
        await this.refresh();
      };
      menu.addItem((item) => item.setTitle("Today").setIcon("calendar-check").onClick(() => { void applyDate(today, "Today"); }));
      menu.addItem((item) => item.setTitle("Tomorrow").setIcon("sun").onClick(() => { void applyDate(tomorrow, "Tomorrow"); }));
      menu.addItem((item) => item.setTitle("Next week").setIcon("calendar-plus").onClick(() => { void applyDate(nextWeek, "Next week"); }));
      menu.addItem((item) => item.setTitle("Pick date...").setIcon("calendar").onClick(() => this.openBulkDateModal(selected)));
      menu.addSeparator();
      menu.addItem((item) => item.setTitle("No date").setIcon("x").onClick(() => { void applyDate(null, "No date"); }));
      menu.showAtMouseEvent(e);
    });

    // Priority
    const prioBtn = acts.createEl("button", {
      cls: "pt-bulk-btn",
      attr: { "aria-label": "Set priority", title: "Set priority" },
    });
    prioBtn.disabled = count === 0;
    const prioIco = prioBtn.createSpan({ cls: "pt-bulk-ico" });
    setIcon(prioIco, "flag");
    prioBtn.createSpan({ cls: "pt-bulk-lbl", text: "Priority" });
    prioBtn.addEventListener("click", (e) => {
      if (count === 0) return;
      const menu = new Menu();
      const levels: PriorityLevel[] = [4, 3, 2, 1, 0];
      for (const lvl of levels) {
        menu.addItem((item) =>
          item.setTitle(PRIORITY_LABELS[lvl]).setIcon("flag").onClick(() => { void (async () => {
            for (const t of selected) {
              await updateTaskPriority(this.app, t, lvl);
            }
            await this.refresh();
          })(); })
        );
      }
      menu.showAtMouseEvent(e);
    });

    // Move (Project / Section)
    const moveBtn = acts.createEl("button", {
      cls: "pt-bulk-btn",
      attr: { "aria-label": "Move to project", title: "Move to project or section" },
    });
    moveBtn.disabled = count === 0;
    const moveIco = moveBtn.createSpan({ cls: "pt-bulk-ico" });
    setIcon(moveIco, "folder-input");
    moveBtn.createSpan({ cls: "pt-bulk-lbl", text: "Move" });
    moveBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (count === 0) return;
      this.closeColumnMenu();
      this.activeColumnMenuCleanup = openProjectTypePopover({
        triggerEl: moveBtn,
        clientX: e.clientX,
        clientY: e.clientY,
        accentColor: this.plugin.settings.accentColor || "#3f4a5a",
        projects: this.projects,
        selectedFolder: "",
        selectedType: "",
        onSelect: (proj, sec) => {
          void (async () => {
            for (const t of selected) {
              await moveTask(this.app, t, proj.folderPath, sec);
            }
            await this.refresh();
          })();
        },
        onCreateProject: async (name) =>
          createProjectEntry(this.app, this.plugin.settings.tasksFolder, this.projects, name),
        onCreateSection: async (proj, secName) => {
          await this.addSectionToProject(proj.folderPath, secName);
        },
      });
    });

    // Status
    const statusBtn = acts.createEl("button", {
      cls: "pt-bulk-btn",
      attr: { "aria-label": "Set status", title: "Set status" },
    });
    statusBtn.disabled = count === 0;
    const statusIco = statusBtn.createSpan({ cls: "pt-bulk-ico" });
    setIcon(statusIco, "circle-dot");
    statusBtn.createSpan({ cls: "pt-bulk-lbl", text: "Status" });
    statusBtn.addEventListener("click", (e) => {
      if (count === 0) return;
      const menu = new Menu();
      for (const st of TASK_STATUSES) {
        menu.addItem((item) =>
          item.setTitle(st).setIcon("circle-dot").onClick(() => { void (async () => {
            for (const t of selected) {
              await updateTaskStatus(this.app, t, st);
            }
            await this.refresh();
          })(); })
        );
      }
      menu.showAtMouseEvent(e);
    });

    // Tags
    const tagsBtn = acts.createEl("button", {
      cls: "pt-bulk-btn",
      attr: { "aria-label": "Add or toggle tags", title: "Add or toggle tags" },
    });
    tagsBtn.disabled = count === 0;
    const tagsIco = tagsBtn.createSpan({ cls: "pt-bulk-ico" });
    setIcon(tagsIco, "tag");
    tagsBtn.createSpan({ cls: "pt-bulk-lbl", text: "Tags" });
    tagsBtn.addEventListener("click", (e) => {
      if (count === 0) return;
      e.stopPropagation();
      this.closeColumnMenu();
      const pureTasksTags = Array.from(new Set(this.tasks.flatMap((t) => t.tags))).sort((a, b) => a.localeCompare(b));
      const commonTags = pureTasksTags.filter((tg) => selected.every((t) => t.tags.includes(tg)));

      this.activeColumnMenuCleanup = openTagsPopover({
        triggerEl: tagsBtn,
        clientX: e.clientX,
        clientY: e.clientY,
        accentColor: this.plugin.settings.accentColor || "#3f4a5a",
        pureTasksTags,
        getVaultTags: () => getAllVaultTags(this.app),
        includeFullVault: Boolean(this.plugin.settings.includeVaultTags),
        onToggleIncludeFullVault: (val) => {
          this.plugin.settings.includeVaultTags = val;
          void this.plugin.saveSettings();
        },
        selectedTags: commonTags,
        onToggleTag: (tg, nextChecked) => {
          void (async () => {
            for (const t of selected) {
              const next = nextChecked
                ? Array.from(new Set([...t.tags, tg]))
                : t.tags.filter((x) => x !== tg);
              t.tags = next;
              await updateTaskTags(this.app, t, next);
            }
            await this.refresh();
          })();
        },
        onClearTags: () => {
          void (async () => {
            for (const t of selected) {
              if (t.tags.length > 0) {
                t.tags = [];
                await updateTaskTags(this.app, t, []);
              }
            }
            await this.refresh();
          })();
        },
      });
    });

    // Complete
    const compBtn = acts.createEl("button", {
      cls: "pt-bulk-btn",
      attr: { "aria-label": "Complete selected", title: "Complete selected tasks" },
    });
    compBtn.disabled = count === 0;
    const compIco = compBtn.createSpan({ cls: "pt-bulk-ico" });
    setIcon(compIco, "check-circle-2");
    compBtn.createSpan({ cls: "pt-bulk-lbl", text: "Complete" });
    compBtn.addEventListener("click", () => { void (async () => {
      if (count === 0) return;
      for (const t of selected) {
        if (!t.completed) {
          await toggleTaskComplete(this.app, t, this.plugin.settings.tasksFolder, {
            skipSubtaskPrompt: true,
            completeSubtasks: true,
          });
        }
      }
      this.selectedTaskIds.clear();
      this.lastSelectedTaskId = null;
      await this.refresh();
    })(); });

    // Delete
    const delBtn = acts.createEl("button", {
      cls: "pt-bulk-btn is-danger",
      attr: { "aria-label": "Delete selected", title: "Delete selected tasks" },
    });
    delBtn.disabled = count === 0;
    const delIco = delBtn.createSpan({ cls: "pt-bulk-ico" });
    setIcon(delIco, "trash-2");
    delBtn.createSpan({ cls: "pt-bulk-lbl", text: "Delete" });
    delBtn.addEventListener("click", () => {
      if (count === 0) return;
      this.openBulkDeleteModal(selected);
    });

    // Done (exit select mode)
    const doneBtn = acts.createEl("button", {
      cls: "pt-bulk-btn is-done-btn",
      text: "Done",
    });
    doneBtn.addEventListener("click", () => {
      this.selectMode = false;
      this.selectedTaskIds.clear();
      this.lastSelectedTaskId = null;
      this.render();
    });
  }

  private renderTaskArea(bodyEl: HTMLElement): void {
    bodyEl.empty();
    this.calRailSlotEl?.empty();
    bodyEl.removeClass("is-cal-view");
    bodyEl.removeClass("is-board-view");
    const list = this.getFilteredTasks();
    this.lastRenderedTaskIds = list.filter((t) => t.isYamlNote).map((t) => t.id);

    if ((this.selectMode || this.selectedTaskIds.size > 0) && !this.shiftSelectHeld && this.filter.kind !== "active") {
      this.renderBulkActionBar(bodyEl, list);
    }

    if (this.resultCountEl) {
      this.resultCountEl.setText(`${list.length} ${list.length === 1 ? "result" : "results"}`);
    }

    if (this.layout === "calendar") {
      this.renderCalendarView(bodyEl, list);
      return;
    }

    if (this.layout === "table") {
      this.renderTableView(bodyEl, list);
      return;
    }

    const projectFilterFolder =
      this.filter.kind === "project" ? this.filter.folderPath : null;
    const activeProject = projectFilterFolder
      ? this.projects.find((p) => p.folderPath === projectFilterFolder) ?? null
      : null;
    const isProjectSectionView =
      this.filter.kind === "project" &&
      this.groupMode === "default" &&
      this.filter.folderPath !== "__external__";
    const hasDefinedEmptySections = Boolean(
      isProjectSectionView && activeProject && activeProject.sections.length > 0
    );

    if (
      list.length === 0 &&
      !(this.layout === "board" && (this.groupMode === "status" || isProjectSectionView)) &&
      !hasDefinedEmptySections
    ) {
      this.renderEmptyState(bodyEl);
      return;
    }

    interface GroupBucket {
      label: string;
      targetProjectFolder: string;
      targetSection: string;
      targetDueDate?: string | null;
      targetPriority?: PriorityLevel;
      targetTag?: string | null;
      targetStatus?: TaskStatus;
      targetRecurrence?: string | null;
      items: PureTask[];
    }
    const groups = new Map<string, GroupBucket>();

    if (this.groupMode === "status") {
      const defCtx = this.getDefaultAddContext();
      const showClosedCols =
        this.showCompleted ||
        (Boolean(this.searchQuery.trim()) && this.searchShowCompleted);
      const visibleStatuses = showClosedCols
        ? TASK_STATUSES
        : TASK_STATUSES.filter((st) => st !== "Done" && st !== "Canceled");
      for (const st of visibleStatuses) {
        groups.set(st, {
          label: st,
          targetProjectFolder: defCtx.projectFolder,
          targetSection: "",
          targetStatus: st,
          items: [],
        });
      }
    }

    let displayList: PureTask[] = list;
    if (this.isUpcomingFilter(this.filter) && this.showFutureRecurrences && this.groupMode === "dueDate") {
      const today = todayISO();
      const horizonISO = formatDateISO(addDays(parseDateISO(today), 30));
      const projectedItems: PureTask[] = [];
      for (const t of list) {
        if (t.completed || !t.dueDate || !t.recurrence) continue;
        const dates = projectFutureOccurrences(t.dueDate, t.recurrence, today, horizonISO);
        for (const projISO of dates) {
          const clone: PureTask = {
            ...t,
            id: `${t.id}::proj::${projISO}`,
            dueDate: projISO,
          };
          this.projectedParentMap.set(clone, t);
          projectedItems.push(clone);
        }
      }
      if (projectedItems.length > 0) {
        const dateDir = this.sortMode === "dueDate" && !this.sortAsc ? -1 : 1;
        displayList = [...list, ...projectedItems].sort((a, b) => {
          const da = a.dueDate || "9999-99-99";
          const db = b.dueDate || "9999-99-99";
          if (da !== db) return da.localeCompare(db) * dateDir;
          const aProj = this.projectedParentMap.has(a) ? 1 : 0;
          const bProj = this.projectedParentMap.has(b) ? 1 : 0;
          if (aProj !== bProj) return aProj - bProj;
          const primary = this.compareTasksBySort(a, b, this.sortMode, this.sortAsc);
          if (primary !== 0) return primary;
          if (this.secondarySortMode !== "default") {
            const sec = this.compareTasksBySort(a, b, this.secondarySortMode, this.secondarySortAsc);
            if (sec !== 0) return sec;
          }
          return this.compareTasksBySort(a, b, "default", true);
        });
      }
    }

    for (const t of displayList) {
      if (this.groupMode === "status") {
        const stKey = groups.has(t.status) ? t.status : "Todo";
        groups.get(stKey)!.items.push(t);
        continue;
      }

      if (this.groupMode === "tag") {
        if (t.tags.length === 0) {
          const key = "__untagged__";
          if (!groups.has(key)) {
            groups.set(key, {
              label: "Untagged",
              targetProjectFolder: t.projectFolder,
              targetSection: "",
              targetTag: null,
              items: [],
            });
          }
          groups.get(key)!.items.push(t);
        } else {
          for (const tag of t.tags) {
            const key = tag.toLowerCase();
            if (!groups.has(key)) {
              groups.set(key, {
                label: tag,
                targetProjectFolder: t.projectFolder,
                targetSection: "",
                targetTag: tag,
                items: [],
              });
            }
            groups.get(key)!.items.push(t);
          }
        }
        continue;
      }

      let groupKey = "";
      if (this.groupMode === "none") {
        groupKey = "All";
      } else if (this.groupMode === "project") {
        groupKey = t.projectName;
      } else if (this.groupMode === "priority") {
        groupKey = t.hasPriority ? PRIORITY_LABELS[t.priority] : "No Priority";
      } else if (this.groupMode === "dueDate") {
        groupKey = t.dueDate ? formatHumanDate(t.dueDate) : "No Date";
      } else if (this.groupMode === "recurrence") {
        const normRec = normalizeRecurrenceLabel(t.recurrence);
        groupKey = normRec || "Non-Recurring";
      } else {
        // Default grouping
        if (this.filter.kind === "project") {
          groupKey = t.section || "General";
        } else if (this.filter.kind === "smart") {
          groupKey = t.section ? `${t.projectName} · ${t.section}` : t.projectName;
        } else {
          groupKey = t.section || "Checklist";
        }
      }

      if (!groups.has(groupKey)) {
        groups.set(groupKey, {
          label: groupKey,
          targetProjectFolder: t.projectFolder,
          targetSection: this.groupMode === "project" ? "" : t.section,
          targetDueDate: this.groupMode === "dueDate" ? t.dueDate : undefined,
          targetPriority: this.groupMode === "priority" ? t.priority : undefined,
          targetRecurrence:
            this.groupMode === "recurrence"
              ? (normalizeRecurrenceLabel(t.recurrence) || null)
              : undefined,
          items: [],
        });
      }
      groups.get(groupKey)!.items.push(t);
    }

    // Seed any empty saved sections for this project so they appear as droppable columns/groups
    if (isProjectSectionView && activeProject && !this.searchQuery.trim()) {
      for (const secName of activeProject.sections) {
        if (!secName || secName === "General") continue;
        const alreadyExists = Array.from(groups.keys()).some(
          (k) => k.toLowerCase() === secName.toLowerCase()
        );
        if (!alreadyExists) {
          groups.set(secName, {
            label: secName,
            targetProjectFolder: activeProject.folderPath,
            targetSection: secName,
            items: [],
          });
        }
      }
    }

    const recurrenceRank = (rec: string | null | undefined): number => {
      if (!rec) return 999;
      const r = rec.toLowerCase().trim();
      if (r === "daily" || r === "every day") return 1;
      if (r === "weekdays" || r === "every weekday") return 2;
      if (r === "weekly" || r === "every week") return 3;
      if (r === "biweekly" || r === "every 2 weeks") return 4;
      if (r === "monthly" || r === "every month") return 5;
      if (r === "quarterly" || r === "every 3 months") return 6;
      if (r === "yearly" || r === "annually" || r === "every year") return 7;
      return 50;
    };

    const savedSecOrder =
      isProjectSectionView && projectFilterFolder
        ? (this.plugin.settings.projectSections?.[projectFilterFolder] ?? [])
        : [];
    const savedSecOrderMap = new Map<string, number>();
    savedSecOrder.forEach((s, idx) => savedSecOrderMap.set(s.trim().toLowerCase(), idx));

    const orderedBuckets =
      this.groupMode === "dueDate"
        ? Array.from(groups.values()).sort((a, b) => {
            if (!a.targetDueDate && !b.targetDueDate) return 0;
            if (!a.targetDueDate) return 1;
            if (!b.targetDueDate) return -1;
            const dateDir = this.sortMode === "dueDate" && !this.sortAsc ? -1 : 1;
            return a.targetDueDate.localeCompare(b.targetDueDate) * dateDir;
          })
        : this.groupMode === "tag"
        ? Array.from(groups.values()).sort((a, b) => {
            if (a.targetTag === null) return 1;
            if (b.targetTag === null) return -1;
            return a.label.localeCompare(b.label, undefined, { sensitivity: "base" });
          })
        : this.groupMode === "recurrence"
          ? Array.from(groups.values()).sort((a, b) => {
              const ra = recurrenceRank(a.targetRecurrence);
              const rb = recurrenceRank(b.targetRecurrence);
              if (ra !== rb) return ra - rb;
              return a.label.localeCompare(b.label, undefined, { sensitivity: "base" });
            })
          : isProjectSectionView && savedSecOrderMap.size > 0
            ? Array.from(groups.values()).sort((a, b) => {
                const aGen = !a.targetSection || a.targetSection === "General";
                const bGen = !b.targetSection || b.targetSection === "General";
                if (aGen !== bGen) return aGen ? -1 : 1;
                const ia = savedSecOrderMap.has(a.targetSection.toLowerCase())
                  ? savedSecOrderMap.get(a.targetSection.toLowerCase())!
                  : 9999;
                const ib = savedSecOrderMap.has(b.targetSection.toLowerCase())
                  ? savedSecOrderMap.get(b.targetSection.toLowerCase())!
                  : 9999;
                if (ia !== ib) return ia - ib;
                return 0;
              })
            : Array.from(groups.values());

    const orderedNamedSections = isProjectSectionView
      ? orderedBuckets
          .map((b) => b.targetSection)
          .filter((s) => Boolean(s) && s !== "General")
      : [];

    const attachDropTarget = (el: HTMLElement, bucket: GroupBucket) => {
      if (this.groupMode === "none") return;
      el.addEventListener("dragover", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        if (this.draggingSectionName && isProjectSectionView && bucket.targetSection && bucket.targetSection !== "General") {
          const rect = el.getBoundingClientRect();
          const isBefore =
            this.layout === "board"
              ? e.clientX < rect.left + rect.width / 2
              : e.clientY < rect.top + rect.height / 2;
          el.toggleClass("is-sec-drop-before", isBefore);
          el.toggleClass("is-sec-drop-after", !isBefore);
          el.removeClass("is-drag-over");
          return;
        }
        el.addClass("is-drag-over");
      });
      el.addEventListener("dragleave", (e) => {
        if (!el.contains(e.relatedTarget as Node | null)) {
          el.removeClass("is-drag-over");
          el.removeClass("is-sec-drop-before");
          el.removeClass("is-sec-drop-after");
        }
      });
      el.addEventListener("drop", (e) => { void (async () => {
        e.preventDefault();
        e.stopPropagation();
        const dropBefore = el.hasClass("is-sec-drop-before");
        el.removeClass("is-drag-over");
        el.removeClass("is-sec-drop-before");
        el.removeClass("is-sec-drop-after");

        // Handle Section column/group reordering
        if (this.draggingSectionName && isProjectSectionView && projectFilterFolder) {
          const srcSec = this.draggingSectionName;
          this.draggingSectionName = null;
          if (!bucket.targetSection || bucket.targetSection === "General") return;
          if (srcSec.toLowerCase() === bucket.targetSection.toLowerCase()) return;
          const fromIdx = orderedNamedSections.findIndex(
            (s) => s.toLowerCase() === srcSec.toLowerCase()
          );
          const toIdx = orderedNamedSections.findIndex(
            (s) => s.toLowerCase() === bucket.targetSection.toLowerCase()
          );
          if (fromIdx === -1 || toIdx === -1) return;
          let insertIdx = dropBefore ? toIdx : toIdx + 1;
          if (fromIdx < insertIdx) insertIdx -= 1;
          await this.reorderProjectSection(
            projectFilterFolder,
            orderedNamedSections,
            srcSec,
            insertIdx
          );
          return;
        }

        const taskId = e.dataTransfer?.getData("text/plain") || this.draggingTaskId;
        this.draggingTaskId = null;
        if (!taskId) return;
        const dragged = this.tasks.find((x) => x.id === taskId);
        if (!dragged || !dragged.isYamlNote) return;

        if (this.groupMode === "status") {
          if (bucket.targetStatus && dragged.status !== bucket.targetStatus) {
            await updateTaskStatus(this.app, dragged, bucket.targetStatus);
            await this.refresh();
          }
          return;
        }

        if (this.groupMode === "tag") {
          if (bucket.targetTag === null) {
            if (dragged.tags.length > 0) {
              await updateTaskTags(this.app, dragged, []);
              await this.refresh();
            }
          } else if (bucket.targetTag) {
            const alreadyHas = dragged.tags.some(
              (x) => x.toLowerCase() === bucket.targetTag!.toLowerCase()
            );
            if (!alreadyHas) {
              const nextTags =
                dragged.tags.length <= 1
                  ? [bucket.targetTag]
                  : [...dragged.tags, bucket.targetTag];
              await updateTaskTags(this.app, dragged, nextTags);
              await this.refresh();
            }
          }
          return;
        }

        if (this.groupMode === "priority") {
          if (bucket.targetPriority !== undefined && dragged.priority !== bucket.targetPriority) {
            await updateTaskPriority(this.app, dragged, bucket.targetPriority);
            await this.refresh();
          }
          return;
        }

        if (this.groupMode === "dueDate") {
          const nextDue = bucket.targetDueDate ?? null;
          if (dragged.dueDate !== nextDue) {
            await updateTaskDue(this.app, dragged, nextDue);
            await this.refresh();
          }
          return;
        }

        if (this.groupMode === "recurrence") {
          const nextRec = bucket.targetRecurrence ?? null;
          if (normalizeRecurrenceLabel(dragged.recurrence) !== (nextRec ?? "")) {
            dragged.recurrence = nextRec;
            await updateTaskSchedule(this.app, dragged, { recurrence: nextRec });
            await this.refresh();
          }
          return;
        }

        if (this.groupMode === "project") {
          if (dragged.projectFolder === bucket.targetProjectFolder) return;
          await moveTask(this.app, dragged, bucket.targetProjectFolder, dragged.section);
          await this.refresh();
          return;
        }

        if (
          dragged.projectFolder === bucket.targetProjectFolder &&
          dragged.section === bucket.targetSection
        ) {
          return;
        }
        await moveTask(this.app, dragged, bucket.targetProjectFolder, bucket.targetSection);
        await this.refresh();
      })(); });
    };

    if (this.layout === "board") {
      const showUnassigned = this.showUnassignedColumn;
      const boardBuckets = showUnassigned
        ? orderedBuckets
        : orderedBuckets.filter((b) => {
            if (this.groupMode === "default" && (b.label === "General" || b.label === "No Section")) return false;
            if (this.groupMode === "tag" && b.targetTag === null) return false;
            if (this.groupMode === "dueDate" && !b.targetDueDate) return false;
            if (this.groupMode === "recurrence" && !b.targetRecurrence) return false;
            if (this.groupMode === "priority" && b.targetPriority === 0) return false;
            return true;
          });
      if (this.swimlaneMode !== "none") {
        this.renderSwimlaneBoard(bodyEl, boardBuckets);
        return;
      }
      bodyEl.addClass("is-board-view");
      const board = bodyEl.createDiv({ cls: "pt-board" });
      board.setCssProps({ "--pt-board-col-w": `${this.plugin.settings.boardColWidth ?? 280}px` });
      for (const bucket of boardBuckets) {
        const col = board.createDiv({ cls: "pt-board-col" });
        this.attachBoardColumnResizer(col, board);
        const colHead = col.createDiv({ cls: "pt-board-head" });
        const headLeft = colHead.createSpan({ cls: "pt-board-head-left" });
        if (bucket.targetStatus) {
          const dot = headLeft.createSpan({ cls: "pt-status-dot" });
          dot.style.backgroundColor = STATUS_COLORS[bucket.targetStatus];
        }
        headLeft.createSpan({ text: bucket.label });
        headLeft.createSpan({ cls: "pt-board-count", text: String(bucket.items.length) });

        const headRight = colHead.createSpan({ cls: "pt-board-head-right" });

        if (
          this.filter.kind === "project" &&
          this.groupMode === "default" &&
          bucket.targetSection &&
          bucket.targetSection !== "General"
        ) {
          colHead.addClass("is-draggable-sec");
          colHead.setAttr("draggable", "true");
          colHead.addEventListener("dragstart", (ev) => {
            this.draggingSectionName = bucket.targetSection;
            this.draggingTaskId = null;
            ev.dataTransfer?.setData("text/plain", `section:${bucket.targetSection}`);
            col.addClass("is-sec-dragging");
          });
          colHead.addEventListener("dragend", () => {
            this.draggingSectionName = null;
            col.removeClass("is-sec-dragging");
          });

          const colMenuBtn = headRight.createEl("button", {
            cls: "pt-col-menu-btn",
            attr: { title: "Section actions", "aria-label": `${bucket.label} section actions` },
          });
          setIcon(colMenuBtn, "more-horizontal");
          colMenuBtn.addEventListener("click", (e) => {
            this.showColumnMenu(e, bucket.targetProjectFolder, bucket.targetSection, orderedNamedSections);
          });
        }

        attachDropTarget(col, bucket);

        const colList = col.createDiv({ cls: "pt-board-cards" });
        for (const t of bucket.items) {
          this.renderTaskRow(colList, t, true, bodyEl);
        }
      }

      // Kanban "+ Add Section" column when viewing a project grouped by Section
      if (isProjectSectionView && this.filter.kind === "project") {
        const projFolder = this.filter.folderPath;
        const addCol = board.createDiv({ cls: "pt-board-add-col" });
        const renderAddColTrigger = () => {
          addCol.empty();
          const btn = addCol.createEl("button", {
            cls: "pt-board-add-col-btn",
            attr: { type: "button" },
          });
          const ico = btn.createSpan({ cls: "pt-board-add-col-ico" });
          setIcon(ico, "plus");
          btn.createSpan({ text: "Add Section" });
          btn.addEventListener("click", () => {
            addCol.empty();
            const form = addCol.createDiv({ cls: "pt-board-add-col-form" });
            const inp = form.createEl("input", {
              cls: "pt-board-add-col-input",
              attr: { type: "text", placeholder: "Section name…", "aria-label": "New section name" },
            });
            const actions = form.createDiv({ cls: "pt-board-add-col-actions" });
            const addBtn = actions.createEl("button", {
              cls: "pt-btn pt-btn-primary pt-board-add-col-save",
              text: "Add",
              attr: { type: "button" },
            });
            const cancelBtn = actions.createEl("button", {
              cls: "pt-btn pt-board-add-col-cancel",
              text: "Cancel",
              attr: { type: "button" },
            });
            const submit = async () => {
              const name = inp.value.trim();
              if (!name) return;
              const added = await this.addSectionToProject(projFolder, name);
              if (added) {
                await this.refresh();
              }
            };
            addBtn.addEventListener("click", () => { void submit(); });
            cancelBtn.addEventListener("click", () => renderAddColTrigger());
            inp.addEventListener("keydown", (ev) => {
              if (ev.key === "Enter") {
                ev.preventDefault();
                void submit();
              } else if (ev.key === "Escape") {
                ev.preventDefault();
                renderAddColTrigger();
              }
            });
            window.setTimeout(() => inp.focus(), 0);
          });
        };
        renderAddColTrigger();
      }
      return;
    }

    // List view
    const viewScopeKey =
      this.filter.kind === "active"
        ? this.filter.filePath
        : this.filter.kind === "project"
        ? this.filter.folderPath
        : this.filter.kind === "savedFilter"
        ? this.filter.filterId
        : this.filter.kind === "tag"
        ? this.filter.tag
        : this.filter.kind === "smart"
        ? this.filter.smart
        : this.filter.kind;

    for (const bucket of orderedBuckets) {
      const showHeader =
        this.groupMode !== "none" &&
        (orderedBuckets.length > 1 ||
          this.filter.kind === "project" ||
          this.filter.kind === "active" ||
          this.groupMode === "tag" ||
          this.groupMode === "status");
      const secKey = `${viewScopeKey}::${this.groupMode}::${bucket.label}`;
      const isCollapsed = showHeader && this.collapsedSections.has(secKey);

      const sec = bodyEl.createDiv({ cls: `pt-section ${isCollapsed ? "is-collapsed" : ""}` });
      attachDropTarget(sec, bucket);
      if (showHeader) {
        const secHead = sec.createDiv({ cls: "pt-section-head is-collapsible" });
        const chev = secHead.createSpan({ cls: "pt-section-chev" });
        setIcon(chev, isCollapsed ? "chevron-right" : "chevron-down");
        if (bucket.targetStatus) {
          const dot = secHead.createSpan({ cls: "pt-status-dot" });
          dot.style.backgroundColor = STATUS_COLORS[bucket.targetStatus];
        }
        secHead.createSpan({ text: bucket.label });
        secHead.createSpan({ cls: "pt-section-count", text: String(bucket.items.length) });
        if (
          this.filter.kind === "project" &&
          this.groupMode === "default" &&
          bucket.targetSection &&
          bucket.targetSection !== "General"
        ) {
          secHead.addClass("is-draggable-sec");
          secHead.setAttr("draggable", "true");
          secHead.addEventListener("dragstart", (ev) => {
            this.draggingSectionName = bucket.targetSection;
            this.draggingTaskId = null;
            ev.dataTransfer?.setData("text/plain", `section:${bucket.targetSection}`);
            sec.addClass("is-sec-dragging");
          });
          secHead.addEventListener("dragend", () => {
            this.draggingSectionName = null;
            sec.removeClass("is-sec-dragging");
          });

          const secMenuBtn = secHead.createEl("button", {
            cls: "pt-col-menu-btn pt-sec-menu-btn",
            attr: {
              type: "button",
              title: "Section actions",
              "aria-label": `${bucket.label} section actions`,
            },
          });
          setIcon(secMenuBtn, "more-horizontal");
          secMenuBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            this.showColumnMenu(e, bucket.targetProjectFolder, bucket.targetSection, orderedNamedSections);
          });
        }
        secHead.addEventListener("click", () => {
          if (this.collapsedSections.has(secKey)) this.collapsedSections.delete(secKey);
          else this.collapsedSections.add(secKey);
          this.renderTaskArea(bodyEl);
        });
      }
      if (!isCollapsed) {
        const ul = sec.createDiv({ cls: "pt-list" });
        if (bucket.items.length === 0) {
          ul.createDiv({ cls: "pt-section-empty-hint", text: "No tasks yet — drag a task here or add one." });
        } else {
          for (const t of bucket.items) {
            this.renderTaskRow(ul, t, false, bodyEl);
          }
        }
      }
    }

    // List view "+ Add Section" button when viewing a project grouped by Section
    if (isProjectSectionView && this.filter.kind === "project") {
      const projFolder = this.filter.folderPath;
      const addWrap = bodyEl.createDiv({ cls: "pt-list-add-sec-wrap" });
      const renderListAddTrigger = () => {
        addWrap.empty();
        const btn = addWrap.createEl("button", {
          cls: "pt-list-add-sec-btn",
          attr: { type: "button" },
        });
        const ico = btn.createSpan({ cls: "pt-list-add-sec-ico" });
        setIcon(ico, "plus");
        btn.createSpan({ text: "Add Section" });
        btn.addEventListener("click", () => {
          addWrap.empty();
          const form = addWrap.createDiv({ cls: "pt-list-add-sec-form" });
          const inp = form.createEl("input", {
            cls: "pt-list-add-sec-input",
            attr: { type: "text", placeholder: "Section name…", "aria-label": "New section name" },
          });
          const saveBtn = form.createEl("button", {
            cls: "pt-btn pt-btn-primary",
            text: "Add",
            attr: { type: "button" },
          });
          const cancelBtn = form.createEl("button", {
            cls: "pt-btn",
            text: "Cancel",
            attr: { type: "button" },
          });
          const submit = async () => {
            const name = inp.value.trim();
            if (!name) return;
            const added = await this.addSectionToProject(projFolder, name);
            if (added) {
              await this.refresh();
            }
          };
          saveBtn.addEventListener("click", () => { void submit(); });
          cancelBtn.addEventListener("click", () => renderListAddTrigger());
          inp.addEventListener("keydown", (ev) => {
            if (ev.key === "Enter") {
              ev.preventDefault();
              void submit();
            } else if (ev.key === "Escape") {
              ev.preventDefault();
              renderListAddTrigger();
            }
          });
          window.setTimeout(() => inp.focus(), 0);
        });
      };
      renderListAddTrigger();
    }
  }

  private renderSwimlaneBoard(
    bodyEl: HTMLElement,
    orderedBuckets: Array<{
      label: string;
      targetProjectFolder: string;
      targetSection: string;
      targetDueDate?: string | null;
      targetPriority?: PriorityLevel;
      targetTag?: string | null;
      targetStatus?: TaskStatus;
      targetRecurrence?: string | null;
      items: PureTask[];
    }>
  ): void {
    const board = bodyEl.createDiv({ cls: "pt-swim-board" });
    const colW = this.plugin.settings.boardColWidth ?? 280;
    const colTemplate = `repeat(${orderedBuckets.length}, ${colW}px)`;

    // Sticky column header pills
    const headerRow = board.createDiv({ cls: "pt-swim-col-headers" });
    headerRow.style.gridTemplateColumns = colTemplate;
    for (const bucket of orderedBuckets) {
      const pill = headerRow.createDiv({ cls: "pt-swim-col-pill" });
      if (bucket.targetStatus) {
        const dot = pill.createSpan({ cls: "pt-status-dot" });
        dot.style.backgroundColor = STATUS_COLORS[bucket.targetStatus];
      }
      pill.createSpan({ text: bucket.label });
      pill.createSpan({ cls: "pt-swim-col-count", text: String(bucket.items.length) });
    }

    // Collect horizontal swimlanes across all buckets
    interface SwimlaneDef {
      key: string;
      label: string;
      targetSection?: string;
      targetProjectFolder?: string;
      targetPriority?: PriorityLevel;
      targetTag?: string | null;
    }
    const laneMap = new Map<string, SwimlaneDef>();
    const allTasks = orderedBuckets.flatMap((b) => b.items);

    for (const t of allTasks) {
      if (this.swimlaneMode === "section") {
        const secName = t.section || "General";
        const k = secName.toLowerCase();
        if (!laneMap.has(k)) {
          laneMap.set(k, { key: k, label: secName, targetSection: t.section || "" });
        }
      } else if (this.swimlaneMode === "project") {
        const k = t.projectFolder;
        if (!laneMap.has(k)) {
          laneMap.set(k, { key: k, label: t.projectName, targetProjectFolder: t.projectFolder });
        }
      } else if (this.swimlaneMode === "priority") {
        const k = String(t.priority);
        if (!laneMap.has(k)) {
          laneMap.set(k, {
            key: k,
            label: t.hasPriority ? PRIORITY_LABELS[t.priority] : "No Priority",
            targetPriority: t.priority,
          });
        }
      } else if (this.swimlaneMode === "tag") {
        if (t.tags.length === 0) {
          if (!laneMap.has("__untagged__")) {
            laneMap.set("__untagged__", { key: "__untagged__", label: "Untagged", targetTag: null });
          }
        } else {
          for (const tag of t.tags) {
            const k = tag.toLowerCase();
            if (!laneMap.has(k)) {
              laneMap.set(k, { key: k, label: tag, targetTag: tag });
            }
          }
        }
      }
    }

    const lanes = Array.from(laneMap.values()).sort((a, b) => {
      if (this.swimlaneMode === "priority") {
        return (b.targetPriority ?? 0) - (a.targetPriority ?? 0);
      }
      if (this.swimlaneMode === "tag") {
        if (a.targetTag === null) return 1;
        if (b.targetTag === null) return -1;
      }
      if (this.swimlaneMode === "section") {
        if (a.label === "General") return 1;
        if (b.label === "General") return -1;
      }
      return a.label.localeCompare(b.label, undefined, { sensitivity: "base" });
    });

    const matchesLane = (t: PureTask, lane: SwimlaneDef): boolean => {
      if (this.swimlaneMode === "section") return (t.section || "General").toLowerCase() === lane.key;
      if (this.swimlaneMode === "project") return t.projectFolder === lane.key;
      if (this.swimlaneMode === "priority") return t.priority === lane.targetPriority;
      if (this.swimlaneMode === "tag") {
        if (lane.targetTag === null) return t.tags.length === 0;
        return t.tags.some((x) => x.toLowerCase() === lane.key);
      }
      return true;
    };

    for (const lane of lanes) {
      const laneWrap = board.createDiv({ cls: "pt-swim-lane" });
      const laneTotal = orderedBuckets.reduce(
        (acc, b) => acc + b.items.filter((t) => matchesLane(t, lane)).length,
        0
      );
      const laneHead = laneWrap.createDiv({ cls: "pt-swim-lane-head" });
      laneHead.createSpan({ text: lane.label });
      laneHead.createSpan({ cls: "pt-section-count", text: String(laneTotal) });

      const grid = laneWrap.createDiv({ cls: "pt-swim-lane-grid" });
      grid.style.gridTemplateColumns = colTemplate;

      for (const bucket of orderedBuckets) {
        const cell = grid.createDiv({ cls: "pt-swim-cell" });
        const cellTasks = bucket.items.filter((t) => matchesLane(t, lane));

        cell.addEventListener("dragover", (e) => {
          e.preventDefault();
          if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
          cell.addClass("is-drag-over");
        });
        cell.addEventListener("dragleave", (e) => {
          if (!cell.contains(e.relatedTarget as Node | null)) {
            cell.removeClass("is-drag-over");
          }
        });
        cell.addEventListener("drop", (e) => { void (async () => {
          e.preventDefault();
          cell.removeClass("is-drag-over");
          const taskId = e.dataTransfer?.getData("text/plain");
          if (!taskId) return;
          const dragged = this.tasks.find((x) => x.id === taskId);
          if (!dragged || !dragged.isYamlNote) return;

          let changed = false;
          if (this.groupMode === "status" && bucket.targetStatus && dragged.status !== bucket.targetStatus) {
            await updateTaskStatus(this.app, dragged, bucket.targetStatus);
            changed = true;
          } else if (this.groupMode === "priority" && bucket.targetPriority !== undefined && dragged.priority !== bucket.targetPriority) {
            await updateTaskPriority(this.app, dragged, bucket.targetPriority);
            changed = true;
          } else if (this.groupMode === "dueDate" && dragged.dueDate !== (bucket.targetDueDate ?? null)) {
            await updateTaskDue(this.app, dragged, bucket.targetDueDate ?? null);
            changed = true;
          } else if (this.groupMode === "recurrence" && (dragged.recurrence ?? null) !== (bucket.targetRecurrence ?? null)) {
            await updateTaskSchedule(this.app, dragged, { recurrence: bucket.targetRecurrence ?? null });
            changed = true;
          } else if (this.groupMode === "tag") {
            if (bucket.targetTag === null && dragged.tags.length > 0) {
              await updateTaskTags(this.app, dragged, []);
              changed = true;
            } else if (bucket.targetTag && !dragged.tags.some((x) => x.toLowerCase() === bucket.targetTag!.toLowerCase())) {
              const nextTags = dragged.tags.length <= 1 ? [bucket.targetTag] : [...dragged.tags, bucket.targetTag];
              await updateTaskTags(this.app, dragged, nextTags);
              changed = true;
            }
          } else if (this.groupMode === "project" && dragged.projectFolder !== bucket.targetProjectFolder) {
            await moveTask(this.app, dragged, bucket.targetProjectFolder, dragged.section);
            changed = true;
          } else if (this.groupMode === "default" && (dragged.projectFolder !== bucket.targetProjectFolder || dragged.section !== bucket.targetSection)) {
            await moveTask(this.app, dragged, bucket.targetProjectFolder, bucket.targetSection);
            changed = true;
          }

          if (this.swimlaneMode === "section" && lane.targetSection !== undefined && dragged.section !== lane.targetSection) {
            await updateTaskType(this.app, dragged, lane.targetSection);
            changed = true;
          } else if (this.swimlaneMode === "project" && lane.targetProjectFolder && dragged.projectFolder !== lane.targetProjectFolder) {
            await moveTask(this.app, dragged, lane.targetProjectFolder, dragged.section);
            changed = true;
          } else if (this.swimlaneMode === "priority" && lane.targetPriority !== undefined && dragged.priority !== lane.targetPriority) {
            await updateTaskPriority(this.app, dragged, lane.targetPriority);
            changed = true;
          } else if (this.swimlaneMode === "tag") {
            if (lane.targetTag === null && dragged.tags.length > 0) {
              await updateTaskTags(this.app, dragged, []);
              changed = true;
            } else if (lane.targetTag && !dragged.tags.some((x) => x.toLowerCase() === lane.targetTag!.toLowerCase())) {
              const nextTags = dragged.tags.length <= 1 ? [lane.targetTag] : [...dragged.tags, lane.targetTag];
              await updateTaskTags(this.app, dragged, nextTags);
              changed = true;
            }
          }

          if (changed) {
            await this.refresh();
          }
        })(); });

        for (const t of cellTasks) {
          this.renderTaskRow(cell, t, true, bodyEl);
        }
      }
    }
  }

  private getDefaultAddContext(): {
    projectFolder: string;
    section: string;
    dueDate: string | null;
    recurrence: string | null;
    priority: PriorityLevel | null;
    tags: string[];
    status: TaskStatus | null;
  } {
    let projectFolder = `${this.plugin.settings.tasksFolder}/Inbox`;
    let section = "";
    let dueDate: string | null = null;
    let recurrence: string | null = null;
    let priority: PriorityLevel | null = null;
    let status: TaskStatus | null = null;
    const tags: string[] = [];
    const addTag = (raw: string) => {
      const clean = raw.trim().replace(/^#+/, "");
      if (clean && !tags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
        tags.push(clean);
      }
    };

    if (this.filter.kind === "project") {
      projectFolder = this.filter.folderPath;
    } else if (this.filter.kind === "smart" && this.filter.smart === "today") {
      dueDate = todayISO();
    } else if (this.filter.kind === "tag") {
      addTag(this.filter.tag);
    } else if (this.filter.kind === "savedFilter") {
      const sfId = this.filter.filterId;
      const sf = (this.plugin.settings.savedFilters || []).find((f) => f.id === sfId);
      if (sf) {
        for (const rule of sf.rules) {
          const val = (rule.value ?? "").trim();
          if (rule.field === "tags" && (rule.operator === "includes" || rule.operator === "is") && val) {
            for (const part of val.split(",")) addTag(part);
          } else if (rule.field === "project" && rule.operator === "is" && val) {
            const firstProj = val.split(",")[0].trim().toLowerCase();
            const matched = this.projects.find((p) => p.name.toLowerCase() === firstProj);
            if (matched) projectFolder = matched.folderPath;
          } else if (rule.field === "type" && rule.operator === "is" && val) {
            const firstSec = val.split(",")[0].trim();
            if (firstSec) section = firstSec;
          } else if (
            rule.field === "priority" &&
            (rule.operator === "is" || rule.operator === "gte") &&
            val !== ""
          ) {
            const n = Number(val);
            if (Number.isInteger(n) && n >= 0 && n <= 4) {
              priority = n as PriorityLevel;
            }
          } else if (rule.field === "status" && rule.operator === "is" && val) {
            const matchedSt = TASK_STATUSES.find((s) => s.toLowerCase() === val.toLowerCase());
            if (matchedSt) status = matchedSt;
          } else if (rule.field === "dueDate") {
            if (rule.operator === "today") dueDate = todayISO();
            else if (rule.operator === "is" && val) dueDate = val;
          } else if (
            rule.field === "recurrence" &&
            (rule.operator === "is" || rule.operator === "contains") &&
            val
          ) {
            const firstRec = val.split(",")[0].trim();
            if (firstRec) recurrence = firstRec;
          }
        }
      }
    }

    // Also reflect active View-popover Date / Priority filters when not already set
    if (!dueDate && this.layout === "calendar" && this.calSelectedDate) {
      dueDate = this.calSelectedDate;
    } else if (!dueDate && this.dateFilter === "today") {
      dueDate = todayISO();
    }
    if (priority === null && this.priorityFilter !== "all") {
      const n = Number(this.priorityFilter);
      if (Number.isInteger(n) && n >= 0 && n <= 4) {
        priority = n as PriorityLevel;
      }
    }

    return { projectFolder, section, dueDate, recurrence, priority, tags, status };
  }

  private renderSubtaskToggle(
    container: HTMLElement,
    task: PureTask,
    bodyEl: HTMLElement
  ): void {
    if (task.subtasks.length === 0) return;
    const doneCount = task.subtasks.filter((s) => s.completed).length;
    const expanded = this.expandedSubtasks.has(task.id);
    const btn = container.createEl("button", {
      cls: `pt-subtask-toggle ${expanded ? "is-open" : ""}`,
      attr: { title: expanded ? "Hide subtasks" : "Show subtasks" },
    });
    const subIco = btn.createSpan({ cls: "pt-pill-ico" });
    setIcon(subIco, "list-checks");
    btn.createSpan({ text: `${doneCount}/${task.subtasks.length}` });
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (expanded) this.expandedSubtasks.delete(task.id);
      else this.expandedSubtasks.add(task.id);
      if (this.filter.kind === "completedDrilldown") {
        this.renderCompletedDrilldownView(bodyEl);
      } else {
        this.renderTaskArea(bodyEl);
      }
    });
  }

  private renderSubtaskList(parent: HTMLElement, task: PureTask): void {
    if (task.subtasks.length === 0 || !this.expandedSubtasks.has(task.id)) return;
    const box = parent.createDiv({ cls: "pt-subtasks" });
    let lastHeading: string | undefined = undefined;
    for (const sub of task.subtasks) {
      if (sub.heading && sub.heading !== lastHeading) {
        box.createDiv({ cls: "pt-subtask-heading", text: sub.heading });
        lastHeading = sub.heading;
      }
      const item = box.createDiv({ cls: `pt-subtask-row ${sub.completed ? "is-done" : ""}` });
      const cb = item.createEl("button", {
        cls: `pt-subtask-check ${sub.completed ? "is-checked" : ""}`,
        attr: { "aria-label": `Toggle subtask ${sub.title}` },
      });
      cb.addEventListener("click", (e) => { void (async () => {
        e.stopPropagation();
        await toggleSubtask(this.app, task, sub);
        await this.refresh();
      })(); });
      item.createSpan({ cls: "pt-subtask-text", text: sub.title });
    }
  }

  private renderCalendarView(bodyEl: HTMLElement, list: PureTask[]): void {
    bodyEl.addClass("is-cal-view");
    const today = todayISO();
    const monthNames = [
      "January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December",
    ];
    const shortMonths = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const fullWeekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

    interface CalendarEntry {
      task: PureTask;
      projected: boolean;
      projectedDate: string;
    }

    const anchorDate = parseDateISO(this.calAnchorDate);
    const selectedDateObj = parseDateISO(this.calSelectedDate);
    const weekStart = addDays(anchorDate, -anchorDate.getDay());
    const weekEnd = addDays(weekStart, 6);

    // Initial 7-month continuous scroll window around (calYear, calMonth): -2 months to +4 months
    const contStartFirst = new Date(this.calYear, this.calMonth - 2, 1);
    const monthGridStart = addDays(contStartFirst, -contStartFirst.getDay());
    const contEndLast = new Date(this.calYear, this.calMonth + 5, 0);
    const monthGridEnd = addDays(contEndLast, 6 - contEndLast.getDay());

    // Mini calendar 42-day grid range
    const miniFirst = new Date(this.calMiniYear, this.calMiniMonth, 1);
    const miniGridStart = addDays(miniFirst, -miniFirst.getDay());
    const miniGridEnd = addDays(miniGridStart, 41);

    const baseStartISO =
      this.calSubView === "year"
        ? `${this.calYear}-01-01`
        : this.calSubView === "week" || this.calSubView === "day"
        ? formatDateISO(weekStart)
        : this.calSubView === "agenda"
        ? today
        : formatDateISO(monthGridStart);
    const baseEndISO =
      this.calSubView === "year"
        ? `${this.calYear}-12-31`
        : this.calSubView === "week"
        ? formatDateISO(weekEnd)
        : this.calSubView === "day"
        ? [formatDateISO(weekEnd), formatDateISO(addDays(selectedDateObj, 3))].sort().reverse()[0]
        : this.calSubView === "agenda"
        ? formatDateISO(addDays(parseDateISO(today), 45))
        : formatDateISO(monthGridEnd);

    const miniStartISO = formatDateISO(miniGridStart);
    const miniEndISO = formatDateISO(miniGridEnd);
    const lookaheadEndISO = formatDateISO(addDays(selectedDateObj, 3));
    const rangeStartISO = [baseStartISO, miniStartISO, this.calSelectedDate].sort()[0];
    const rangeEndISO = [baseEndISO, miniEndISO, lookaheadEndISO].sort().reverse()[0];

    const byDate = new Map<string, CalendarEntry[]>();
    const unscheduled: PureTask[] = [];
    for (const t of list) {
      if (t.dueDate) {
        if (!byDate.has(t.dueDate)) byDate.set(t.dueDate, []);
        byDate.get(t.dueDate)!.push({ task: t, projected: false, projectedDate: t.dueDate });
      } else {
        unscheduled.push(t);
      }
    }

    const sortDayEntries = (entries: CalendarEntry[]) => {
      entries.sort((a, b) => {
        if (a.task.completed !== b.task.completed) return a.task.completed ? 1 : -1;
        if (a.projected !== b.projected) return a.projected ? 1 : -1;
        return b.task.priority - a.task.priority;
      });
    };

    const projectedSeen = new Set<string>();
    const ensureProjectedRange = (startISO: string, endISO: string) => {
      if (!this.showFutureRecurrences) return;
      const touched = new Set<string>();
      for (const t of list) {
        if (t.completed || !t.dueDate || !t.recurrence) continue;
        const projectedDates = projectFutureOccurrences(t.dueDate, t.recurrence, startISO, endISO);
        for (const projISO of projectedDates) {
          const key = `${t.id}|${projISO}`;
          if (projectedSeen.has(key)) continue;
          projectedSeen.add(key);
          if (!byDate.has(projISO)) byDate.set(projISO, []);
          byDate.get(projISO)!.push({ task: t, projected: true, projectedDate: projISO });
          touched.add(projISO);
        }
      }
      for (const iso of touched) {
        const entries = byDate.get(iso);
        if (entries) sortDayEntries(entries);
      }
    };

    ensureProjectedRange(rangeStartISO, rangeEndISO);

    for (const [, entries] of byDate) {
      sortDayEntries(entries);
    }

    const formatHumanDay = (iso: string): string => {
      if (iso === today) return "Today";
      if (iso === formatDateISO(addDays(parseDateISO(today), 1))) return "Tomorrow";
      const d = parseDateISO(iso);
      return `${weekdays[d.getDay()]}, ${shortMonths[d.getMonth()]} ${d.getDate()}`;
    };

    const railVisible = this.isCalRailOverlay
      ? this.calRailOpenOverlay
      : !this.plugin.settings.calRailCollapsed;
    const miniMonthLabel = `${monthNames[this.calMiniMonth]} ${this.calMiniYear}`;
    const currentMonthLabel = `${monthNames[this.calMonth]} ${this.calYear}`;
    const headerTitle =
      this.calSubView === "year"
        ? `${this.calYear}`
        : this.calSubView === "week"
        ? `${shortMonths[weekStart.getMonth()]} ${weekStart.getDate()} - ${shortMonths[weekEnd.getMonth()]} ${weekEnd.getDate()}, ${weekEnd.getFullYear()}`
        : this.calSubView === "month"
        ? railVisible && currentMonthLabel === miniMonthLabel
          ? ""
          : currentMonthLabel
        : "";

    const header = bodyEl.createDiv({ cls: "pt-cal-header" });
    const headerLeft = header.createDiv({ cls: "pt-cal-header-left" });
    const titleEl = headerLeft.createDiv({ cls: "pt-cal-title", text: headerTitle });

    const subTabs = header.createDiv({ cls: "pt-cal-subtabs" });
    const subModes: Array<{ key: CalendarSubView; label: string }> = [
      { key: "day", label: "Day" },
      { key: "week", label: "Week" },
      { key: "month", label: "Month" },
      { key: "agenda", label: "Agenda" },
      { key: "year", label: "Year" },
    ];
    for (const sm of subModes) {
      const btn = subTabs.createEl("button", {
        cls: `pt-cal-subtab ${this.calSubView === sm.key ? "is-active" : ""}`,
        text: sm.label,
        attr: { type: "button" },
      });
      btn.addEventListener("click", () => {
        this.calSubView = sm.key;
        this.persistCurrentViewSettings();
        this.renderTaskArea(bodyEl);
      });
    }

    const controls = header.createDiv({ cls: "pt-cal-controls" });

    if (this.calSubView === "week") {
      const compactBtn = controls.createEl("button", {
        cls: `pt-cal-future-toggle ${this.calCompactEmptyDays ? "is-active" : ""}`,
        attr: {
          type: "button",
          title: this.calCompactEmptyDays
            ? "Show All Days Full Width"
            : "Compact Empty Days",
          "aria-label": this.calCompactEmptyDays
            ? "Show All Days Full Width"
            : "Compact Empty Days",
          "aria-pressed": this.calCompactEmptyDays ? "true" : "false",
        },
      });
      const compactIco = compactBtn.createSpan({ cls: "pt-cal-future-ico" });
      setIcon(compactIco, this.calCompactEmptyDays ? "unfold-horizontal" : "fold-horizontal");
      compactBtn.addEventListener("click", () => {
        this.calCompactEmptyDays = !this.calCompactEmptyDays;
        this.calExpandedEmptyDates.clear();
        this.persistCurrentViewSettings();
        this.renderTaskArea(bodyEl);
      });
    }

    const futureBtn = controls.createEl("button", {
      cls: `pt-cal-future-toggle ${this.showFutureRecurrences ? "is-active" : ""}`,
      attr: {
        type: "button",
        title: this.showFutureRecurrences
          ? "Hide Projected Future Recurrences"
          : "Show Projected Future Recurrences",
        "aria-label": this.showFutureRecurrences
          ? "Hide Projected Future Recurrences"
          : "Show Projected Future Recurrences",
        "aria-pressed": this.showFutureRecurrences ? "true" : "false",
      },
    });
    const futureIco = futureBtn.createSpan({ cls: "pt-cal-future-ico" });
    setIcon(futureIco, "repeat");
    futureBtn.addEventListener("click", () => {
      this.showFutureRecurrences = !this.showFutureRecurrences;
      this.persistCurrentViewSettings();
      this.renderTaskArea(bodyEl);
    });

    if (unscheduled.length > 0) {
      const unschedBtn = controls.createEl("button", {
        cls: `pt-cal-unsched-toggle ${this.calUnscheduledOpen ? "is-active" : ""}`,
        text: `Unscheduled (${unscheduled.length})`,
        attr: {
          type: "button",
          "aria-expanded": this.calUnscheduledOpen ? "true" : "false",
        },
      });
      unschedBtn.addEventListener("click", () => {
        this.calUnscheduledOpen = !this.calUnscheduledOpen;
        this.renderTaskArea(bodyEl);
      });
    }

    const nav = controls.createDiv({ cls: "pt-cal-nav" });
    const prevBtn = nav.createEl("button", {
      cls: "pt-cal-nav-btn is-icon",
      attr: { type: "button", title: "Previous", "aria-label": "Previous" },
    });
    setIcon(prevBtn, "chevron-left");
    const todayBtn = nav.createEl("button", {
      cls: "pt-cal-nav-btn is-today-btn",
      text: "Today",
      attr: { type: "button" },
    });
    const nextBtn = nav.createEl("button", {
      cls: "pt-cal-nav-btn is-icon",
      attr: { type: "button", title: "Next", "aria-label": "Next" },
    });
    setIcon(nextBtn, "chevron-right");

    prevBtn.addEventListener("click", () => {
      if (this.calSubView === "year") {
        this.calYear--;
      } else if (this.calSubView === "week") {
        this.calAnchorDate = formatDateISO(addDays(anchorDate, -7));
        this.calSelectedDate = this.calAnchorDate;
      } else if (this.calSubView === "day") {
        this.calSelectedDate = formatDateISO(addDays(selectedDateObj, -1));
        this.calAnchorDate = this.calSelectedDate;
      } else if (this.calSubView === "agenda") {
        this.calAnchorDate = formatDateISO(addDays(anchorDate, -14));
      } else {
        this.calMonth--;
        if (this.calMonth < 0) {
          this.calMonth = 11;
          this.calYear--;
        }
        this.calMiniYear = this.calYear;
        this.calMiniMonth = this.calMonth;
        this.calMonthScrollAnchorISO = null;
      }
      this.renderTaskArea(bodyEl);
    });

    todayBtn.addEventListener("click", () => {
      const now = new Date();
      this.calYear = now.getFullYear();
      this.calMonth = now.getMonth();
      this.calMiniYear = this.calYear;
      this.calMiniMonth = this.calMonth;
      this.calAnchorDate = today;
      this.calSelectedDate = today;
      this.calMonthScrollAnchorISO = null;
      this.renderTaskArea(bodyEl);
    });

    nextBtn.addEventListener("click", () => {
      if (this.calSubView === "year") {
        this.calYear++;
      } else if (this.calSubView === "week") {
        this.calAnchorDate = formatDateISO(addDays(anchorDate, 7));
        this.calSelectedDate = this.calAnchorDate;
      } else if (this.calSubView === "day") {
        this.calSelectedDate = formatDateISO(addDays(selectedDateObj, 1));
        this.calAnchorDate = this.calSelectedDate;
      } else if (this.calSubView === "agenda") {
        this.calAnchorDate = formatDateISO(addDays(anchorDate, 14));
      } else {
        this.calMonth++;
        if (this.calMonth > 11) {
          this.calMonth = 0;
          this.calYear++;
        }
        this.calMiniYear = this.calYear;
        this.calMiniMonth = this.calMonth;
        this.calMonthScrollAnchorISO = null;
      }
      this.renderTaskArea(bodyEl);
    });

    const workspace = bodyEl.createDiv({ cls: "pt-cal-workspace" });
    const mainPane = workspace.createDiv({ cls: "pt-cal-main" });

    const attachDropHandlers = (el: HTMLElement, targetISO: string) => {
      el.addEventListener("dragover", (e) => {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        el.addClass("is-drag-over");
      });
      el.addEventListener("dragleave", (e) => {
        if (!el.contains(e.relatedTarget as Node | null)) {
          el.removeClass("is-drag-over");
        }
      });
      el.addEventListener("drop", (e) => { void (async () => {
        e.preventDefault();
        el.removeClass("is-drag-over");
        const taskId = e.dataTransfer?.getData("text/plain");
        if (!taskId) return;
        const dragged = this.tasks.find((x) => x.id === taskId);
        if (!dragged || !dragged.isYamlNote) return;
        if (dragged.dueDate === targetISO) return;
        await updateTaskDue(this.app, dragged, targetISO);
        await this.refresh();
      })(); });
    };

    const renderChip = (container: HTMLElement, entry: CalendarEntry) => {
      const t = entry.task;
      if (entry.projected) {
        const recLabel = normalizeRecurrenceLabel(t.recurrence);
        const chip = container.createDiv({
          cls: "pt-cal-chip is-projected",
          attr: { title: `${t.title} · Projected (${recLabel || "Recurring"})` },
        });
        const repIco = chip.createSpan({ cls: `pt-cal-repeat-ico pt-check-p${t.priority}` });
        setIcon(repIco, "repeat");
        chip.createSpan({ cls: "pt-cal-chip-text", text: t.title });
        chip.addEventListener("click", (e) => {
          e.stopPropagation();
          this.openTaskEditor(t);
        });
        return;
      }

      const pendingEntry = this.pendingCompletions.get(t.id);
      const isVisuallyDone = t.completed || Boolean(pendingEntry);
      const isFadingOut = Boolean(pendingEntry) && this.pendingFadeActive && (!this.showCompleted || Boolean(t.recurrence));
      const isOverdue = !t.completed && t.dueDate !== null && t.dueDate < today;
      const chip = container.createDiv({
        cls: `pt-cal-chip ${isVisuallyDone ? "is-done" : ""} ${pendingEntry ? "is-completing" : ""} ${isFadingOut ? "is-completing-out" : ""} ${isOverdue ? "is-overdue" : ""}`,
        attr: { title: `${t.title} (${t.projectName}${t.section ? " · " + t.section : ""})` },
      });
      if (t.isYamlNote) {
        chip.setAttr("draggable", "true");
        chip.addEventListener("dragstart", (e) => {
          e.dataTransfer?.setData("text/plain", t.id);
          chip.addClass("is-dragging");
        });
        chip.addEventListener("dragend", () => chip.removeClass("is-dragging"));
      }

      const cb = chip.createEl("button", {
        cls: `pt-cal-check pt-check-p${t.priority} ${isVisuallyDone ? "is-checked" : ""}`,
        attr: { type: "button", "aria-label": `Complete ${t.title}` },
      });
      if (isVisuallyDone) {
        setIcon(cb, "check");
      }
      if (pendingEntry) {
        pendingEntry.rowEl = chip;
        pendingEntry.checkEl = cb;
      }
      cb.addEventListener("click", (e) => { void (async () => {
        e.stopPropagation();
        await this.handleTaskCheckClick(t, chip, cb, true);
      })(); });

      const textSpan = chip.createSpan({ cls: "pt-cal-chip-text", text: t.title });
      textSpan.addEventListener("click", (e) => {
        e.stopPropagation();
        this.openTaskEditor(t);
      });
    };

    const renderRailTaskRow = (container: HTMLElement, entry: CalendarEntry, showDue = false) => {
      const t = entry.task;
      const pendingEntry = this.pendingCompletions.get(t.id);
      const isVisuallyDone = !entry.projected && (t.completed || Boolean(pendingEntry));
      const row = container.createDiv({
        cls: `pt-cal-rail-task ${isVisuallyDone ? "is-done" : ""} ${entry.projected ? "is-projected" : ""}`,
      });

      if (!entry.projected) {
        const cb = row.createEl("button", {
          cls: `pt-cal-check pt-check-p${t.priority} ${isVisuallyDone ? "is-checked" : ""}`,
          attr: { type: "button", "aria-label": `Complete ${t.title}` },
        });
        if (isVisuallyDone) {
          setIcon(cb, "check");
        }
        if (pendingEntry) {
          pendingEntry.rowEl = row;
          pendingEntry.checkEl = cb;
        }
        cb.addEventListener("click", (e) => { void (async () => {
          e.stopPropagation();
          await this.handleTaskCheckClick(t, row, cb, true);
        })(); });
      } else {
        const repIco = row.createSpan({ cls: `pt-cal-repeat-ico pt-check-p${t.priority}` });
        setIcon(repIco, "repeat");
      }

      const info = row.createDiv({ cls: "pt-cal-rail-task-body" });
      const titleSpan = info.createDiv({ cls: "pt-cal-rail-task-title", text: t.title });
      titleSpan.addEventListener("click", () => {
        this.openTaskEditor(t);
      });
      const metaParts = [t.projectName];
      if (showDue && t.dueDate) metaParts.push(t.dueDate);
      info.createDiv({ cls: "pt-cal-rail-task-meta", text: metaParts.join(" · ") });
    };

    const selectDate = (iso: string) => {
      const picked = parseDateISO(iso);
      this.calSelectedDate = iso;
      this.calAnchorDate = iso;
      this.calMiniYear = picked.getFullYear();
      this.calMiniMonth = picked.getMonth();
      if (this.calSubView === "month") {
        this.calYear = picked.getFullYear();
        this.calMonth = picked.getMonth();
        this.calMonthScrollAnchorISO = null;
      }
      if (this.isCalRailOverlay && this.calRailOpenOverlay) {
        this.calRailOpenOverlay = false;
        this.render();
        return;
      }
      this.renderTaskArea(bodyEl);
      if (this.calSubView === "agenda") {
        window.requestAnimationFrame(() => {
          const target = mainPane.querySelector<HTMLElement>(`.pt-cal-agenda-day[data-iso="${iso}"]`);
          if (target) target.scrollIntoView({ block: "start", behavior: "smooth" });
        });
      }
    };

    // Right Full-Height Calendar Rail (same height as left Navigation, resizable & drag-to-collapse)
    if (railVisible && this.calRailSlotEl) {
      const railSlot = this.calRailSlotEl;
      railSlot.empty();
      const DEFAULT_CAL_RAIL_W = 268;
      const MIN_CAL_RAIL_W = 210;
      const COLLAPSE_CAL_RAIL_THRESHOLD = 148;
      railSlot.setCssProps({
        "--pt-cal-rail-w": `${this.plugin.settings.calRailWidth || DEFAULT_CAL_RAIL_W}px`,
      });

      const calResizer = railSlot.createDiv({
        cls: "pt-cal-rail-resizer",
        attr: { title: "Drag to resize (drag right to hide, double-click to reset)" },
      });
      const rail = railSlot.createDiv({ cls: "pt-cal-rail" });

      calResizer.addEventListener("pointerdown", (e) => {
        if (e.pointerType !== "touch" && e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        try {
          calResizer.setPointerCapture(e.pointerId);
        } catch {
          // ignore if unsupported
        }
        const startX = e.clientX;
        const startW = rail.getBoundingClientRect().width || this.plugin.settings.calRailWidth || DEFAULT_CAL_RAIL_W;
        let latestW = Math.round(startW);
        let willCollapse = false;

        calResizer.addClass("is-resizing");
        railSlot.addClass("is-resizing-cal-rail");

        const onMove = (moveEvt: PointerEvent) => {
          const shellEl = railSlot.closest<HTMLElement>(".pt-shell");
          const shellW = shellEl ? shellEl.getBoundingClientRect().width : window.innerWidth;
          const maxW = Math.max(MIN_CAL_RAIL_W, Math.min(460, Math.round(shellW - 360)));
          const rawW = startW + (startX - moveEvt.clientX);
          if (rawW < COLLAPSE_CAL_RAIL_THRESHOLD) {
            willCollapse = true;
            rail.addClass("is-collapsing");
            railSlot.setCssProps({ "--pt-cal-rail-w": `${Math.max(120, Math.round(rawW))}px` });
          } else {
            willCollapse = false;
            rail.removeClass("is-collapsing");
            latestW = Math.round(Math.max(MIN_CAL_RAIL_W, Math.min(maxW, rawW)));
            railSlot.setCssProps({ "--pt-cal-rail-w": `${latestW}px` });
          }
        };

        const onUp = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onUp);
          calResizer.removeClass("is-resizing");
          railSlot.removeClass("is-resizing-cal-rail");
          rail.removeClass("is-collapsing");

          if (willCollapse) {
            this.plugin.settings.calRailWidth = latestW;
            this.plugin.settings.calRailCollapsed = true;
            void this.plugin.saveSettings();
          } else {
            this.plugin.settings.calRailWidth = latestW;
            void this.plugin.saveSettingsQuiet();
          }
        };

        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
      });

      calResizer.addEventListener("dblclick", (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.plugin.settings.calRailWidth = undefined;
        railSlot.setCssProps({ "--pt-cal-rail-w": `${DEFAULT_CAL_RAIL_W}px` });
        void this.plugin.saveSettingsQuiet();
      });

      // Upper-left Mini Month Calendar
      const miniWrap = rail.createDiv({ cls: "pt-cal-rail-mini" });
      const miniHead = miniWrap.createDiv({ cls: "pt-cal-rail-mini-head" });
      miniHead.createSpan({
        cls: "pt-cal-rail-mini-title",
        text: `${monthNames[this.calMiniMonth]} ${this.calMiniYear}`,
      });
      const miniNav = miniHead.createDiv({ cls: "pt-cal-rail-mini-nav" });
      const miniPrev = miniNav.createEl("button", {
        cls: "pt-cal-rail-mini-btn",
        text: "‹",
        attr: { type: "button", "aria-label": "Previous month" },
      });
      miniPrev.addEventListener("click", () => {
        this.calMiniMonth--;
        if (this.calMiniMonth < 0) {
          this.calMiniMonth = 11;
          this.calMiniYear--;
        }
        this.renderTaskArea(bodyEl);
      });
      const miniNext = miniNav.createEl("button", {
        cls: "pt-cal-rail-mini-btn",
        text: "›",
        attr: { type: "button", "aria-label": "Next month" },
      });
      miniNext.addEventListener("click", () => {
        this.calMiniMonth++;
        if (this.calMiniMonth > 11) {
          this.calMiniMonth = 0;
          this.calMiniYear++;
        }
        this.renderTaskArea(bodyEl);
      });
      if (this.isCalRailOverlay) {
        const closeRailBtn = miniNav.createEl("button", {
          cls: "pt-cal-rail-mini-btn pt-cal-rail-close-btn",
          attr: { type: "button", title: "Close Calendar", "aria-label": "Close Calendar" },
        });
        setIcon(closeRailBtn, "x");
        closeRailBtn.addEventListener("click", () => {
          this.calRailOpenOverlay = false;
          this.render();
        });
      }

      const miniDow = miniWrap.createDiv({ cls: "pt-cal-rail-mini-dow" });
      for (const l of ["S", "M", "T", "W", "T", "F", "S"]) {
        miniDow.createSpan({ text: l });
      }

      const miniGrid = miniWrap.createDiv({ cls: "pt-cal-rail-mini-grid" });
      for (let i = 0; i < 42; i++) {
        const d = addDays(miniGridStart, i);
        const iso = formatDateISO(d);
        const isOutside = d.getMonth() !== this.calMiniMonth;
        const isToday = iso === today;
        const isSelected = iso === this.calSelectedDate;

        const dayBtn = miniGrid.createEl("button", {
          cls: `pt-cal-rail-mini-day ${isOutside ? "is-outside" : ""} ${isToday ? "is-today" : ""} ${isSelected ? "is-selected" : ""}`,
          attr: { type: "button", title: iso },
        });
        dayBtn.createSpan({ cls: "pt-cal-rail-mini-num", text: String(d.getDate()) });

        dayBtn.addEventListener("click", () => {
          selectDate(iso);
        });
      }

      rail.createDiv({ cls: "pt-cal-rail-divider" });

      // Selected Day & Upcoming Feed
      const feed = rail.createDiv({ cls: "pt-cal-rail-feed" });

      const overdueTasks = list
        .filter((t) => !t.completed && t.dueDate !== null && t.dueDate < today)
        .sort((a, b) => (a.dueDate || "").localeCompare(b.dueDate || ""));
      if (overdueTasks.length > 0) {
        const ovSec = feed.createDiv({ cls: "pt-cal-rail-sec" });
        const ovHead = ovSec.createDiv({ cls: "pt-cal-rail-sec-head is-overdue" });
        ovHead.createSpan({ text: "Overdue" });
        ovHead.createSpan({ cls: "pt-cal-rail-sec-count", text: String(overdueTasks.length) });
        const ovList = ovSec.createDiv({ cls: "pt-cal-rail-list" });
        for (const t of overdueTasks) {
          renderRailTaskRow(ovList, { task: t, projected: false, projectedDate: t.dueDate || today }, true);
        }
      }

      const selSec = feed.createDiv({ cls: "pt-cal-rail-sec" });
      const selHead = selSec.createDiv({ cls: "pt-cal-rail-sec-head is-accent" });
      selHead.createSpan({ text: formatHumanDay(this.calSelectedDate) });
      const selEntries = byDate.get(this.calSelectedDate) || [];
      selHead.createSpan({ cls: "pt-cal-rail-sec-count", text: String(selEntries.length) });
      const selList = selSec.createDiv({ cls: "pt-cal-rail-list" });
      if (selEntries.length === 0) {
        selList.createDiv({ cls: "pt-cal-rail-empty", text: "No tasks scheduled." });
      } else {
        for (const e of selEntries) {
          renderRailTaskRow(selList, e);
        }
      }

      // Next 2 Days lookahead
      for (let offset = 1; offset <= 2; offset++) {
        const nextISO = formatDateISO(addDays(selectedDateObj, offset));
        const nextEntries = byDate.get(nextISO) || [];
        const nSec = feed.createDiv({ cls: "pt-cal-rail-sec" });
        const nHead = nSec.createDiv({ cls: "pt-cal-rail-sec-head is-clickable" });
        nHead.createSpan({ text: formatHumanDay(nextISO) });
        nHead.createSpan({ cls: "pt-cal-rail-sec-count", text: String(nextEntries.length) });
        nHead.addEventListener("click", () => selectDate(nextISO));

        const nList = nSec.createDiv({ cls: "pt-cal-rail-list" });
        if (nextEntries.length === 0) {
          nList.createDiv({ cls: "pt-cal-rail-empty", text: "Clear" });
        } else {
          for (const e of nextEntries) {
            renderRailTaskRow(nList, e);
          }
        }
      }
    }

    // Main Canvas Sub-Views
    if (this.calSubView === "year") {
      const yearGrid = mainPane.createDiv({ cls: "pt-cal-year-grid" });
      for (let m = 0; m < 12; m++) {
        const mCard = yearGrid.createDiv({ cls: "pt-cal-mini-month" });
        const mHead = mCard.createEl("button", {
          cls: "pt-cal-mini-head",
          text: monthNames[m],
          attr: { type: "button", title: `Jump to ${monthNames[m]} ${this.calYear}` },
        });
        mHead.addEventListener("click", () => {
          this.calMonth = m;
          this.calMiniMonth = m;
          this.calMiniYear = this.calYear;
          this.calMonthScrollAnchorISO = null;
          this.calSubView = "month";
          this.persistCurrentViewSettings();
          this.renderTaskArea(bodyEl);
        });

        const dow = mCard.createDiv({ cls: "pt-cal-mini-dow" });
        for (const d of ["S", "M", "T", "W", "T", "F", "S"]) {
          dow.createSpan({ text: d });
        }

        const mDays = mCard.createDiv({ cls: "pt-cal-mini-days" });
        const firstDay = new Date(this.calYear, m, 1).getDay();
        const numDays = new Date(this.calYear, m + 1, 0).getDate();
        for (let pad = 0; pad < firstDay; pad++) {
          mDays.createSpan({ cls: "pt-cal-mini-day is-empty" });
        }
        for (let day = 1; day <= numDays; day++) {
          const iso = formatDateISO(new Date(this.calYear, m, day));
          const dayEntries = byDate.get(iso) || [];
          const count = dayEntries.length;
          const projectedCount = dayEntries.filter((e) => e.projected).length;
          const level = count === 0 ? 0 : count === 1 ? 1 : count <= 3 ? 2 : 3;
          const allProjected = count > 0 && projectedCount === count;
          const countLabel =
            count === 0
              ? iso
              : allProjected
              ? `${iso}: ${count} projected`
              : projectedCount > 0
              ? `${iso}: ${count} ${count === 1 ? "task" : "tasks"} (${projectedCount} projected)`
              : `${iso}: ${count} ${count === 1 ? "task" : "tasks"}`;
          const dEl = mDays.createSpan({
            cls: `pt-cal-mini-day ${iso === today ? "is-today" : ""} ${level > 0 ? `has-tasks lvl-${level}` : ""} ${allProjected ? "is-projected-only" : ""}`,
            text: String(day),
            attr: { title: countLabel },
          });
          dEl.addEventListener("click", () => {
            this.calSelectedDate = iso;
            this.calAnchorDate = iso;
            this.calMiniYear = this.calYear;
            this.calMiniMonth = m;
            this.calSubView = "day";
            this.persistCurrentViewSettings();
            this.renderTaskArea(bodyEl);
          });
        }
      }
    } else if (this.calSubView === "day") {
      const dayShell = mainPane.createDiv({ cls: "pt-cal-dayview" });

      // Compact 7-day interactive week strip (replaces redundant date header)
      const strip = dayShell.createDiv({ cls: "pt-cal-day-strip" });
      for (let i = 0; i < 7; i++) {
        const d = addDays(weekStart, i);
        const iso = formatDateISO(d);
        const isToday = iso === today;
        const isSelected = iso === this.calSelectedDate;
        const openEntries = (byDate.get(iso) || []).filter((e) => !e.task.completed);

        const pill = strip.createEl("button", {
          cls: `pt-cal-day-strip-item ${isToday ? "is-today" : ""} ${isSelected ? "is-selected" : ""}`,
          attr: { type: "button", title: `${fullWeekdays[d.getDay()]}, ${monthNames[d.getMonth()]} ${d.getDate()}` },
        });
        pill.createSpan({ cls: "pt-cal-day-strip-dow", text: weekdays[i] });
        pill.createSpan({ cls: "pt-cal-day-strip-num", text: String(d.getDate()) });
        const dots = pill.createSpan({ cls: "pt-cal-day-strip-dots" });
        if (openEntries.length > 0) {
          dots.createSpan({ cls: "pt-cal-mini-dot" });
        }
        pill.addEventListener("click", () => selectDate(iso));
      }

      const dayScroll = dayShell.createDiv({ cls: "pt-cal-dayview-scroll" });
      const dayBody = dayScroll.createDiv({ cls: "pt-cal-dayview-body" });

      // Primary Focus: Overdue (when on Today) + Selected Day Tasks
      const dayMain = dayBody.createDiv({ cls: "pt-cal-dayview-main" });

      if (this.calSelectedDate === today) {
        const overdueTasks = list.filter((t) => !t.completed && t.dueDate !== null && t.dueDate < today);
        if (overdueTasks.length > 0) {
          const ovSec = dayMain.createDiv({ cls: "pt-section pt-cal-agenda-day is-overdue" });
          ovSec.createDiv({ cls: "pt-cal-agenda-head", text: `Overdue · ${overdueTasks.length}` });
          const ovUl = ovSec.createDiv({ cls: "pt-list" });
          for (const t of overdueTasks) {
            this.renderTaskRow(ovUl, t, false, bodyEl);
          }
        }
      }

      const dayEntries = byDate.get(this.calSelectedDate) || [];
      if (dayEntries.length === 0) {
        dayMain.createDiv({ cls: "pt-cal-dayview-empty", text: "All clear for this day." });
      } else {
        const daySec = dayMain.createDiv({ cls: "pt-section pt-cal-day-section" });
        const ul = daySec.createDiv({ cls: "pt-list" });
        for (const entry of dayEntries) {
          if (entry.projected) {
            this.renderProjectedTaskRow(ul, entry.task, entry.projectedDate, false);
          } else {
            this.renderTaskRow(ul, entry.task, false, bodyEl);
          }
        }
      }
    } else if (this.calSubView === "agenda") {
      const agendaWrap = mainPane.createDiv({ cls: "pt-cal-agenda" });
      const overdueTasks = list.filter((t) => !t.completed && t.dueDate !== null && t.dueDate < today);
      if (overdueTasks.length > 0) {
        const sec = agendaWrap.createDiv({ cls: "pt-section pt-cal-agenda-day is-overdue" });
        sec.createDiv({ cls: "pt-cal-agenda-head", text: `Overdue · ${overdueTasks.length}` });
        const ul = sec.createDiv({ cls: "pt-list" });
        for (const t of overdueTasks) {
          this.renderTaskRow(ul, t, false, bodyEl);
        }
      }
      let renderedDays = 0;
      const agendaStart = parseDateISO(today);
      const tomorrowISO = formatDateISO(addDays(agendaStart, 1));
      for (let i = 0; i < 45; i++) {
        const d = addDays(agendaStart, i);
        const iso = formatDateISO(d);
        const dayEntries = byDate.get(iso) || [];
        if (dayEntries.length === 0) continue;
        renderedDays++;
        const sec = agendaWrap.createDiv({
          cls: `pt-section pt-cal-agenda-day ${iso === today ? "is-today" : ""}`,
          attr: { "data-iso": iso },
        });
        const dayLabel =
          iso === today
            ? "Today"
            : iso === tomorrowISO
            ? "Tomorrow"
            : `${weekdays[d.getDay()]}, ${shortMonths[d.getMonth()]} ${d.getDate()}`;
        sec.createDiv({
          cls: "pt-cal-agenda-head",
          text: dayLabel,
        });
        const ul = sec.createDiv({ cls: "pt-list" });
        for (const entry of dayEntries) {
          if (entry.projected) {
            this.renderProjectedTaskRow(ul, entry.task, entry.projectedDate, false);
          } else {
            this.renderTaskRow(ul, entry.task, false, bodyEl);
          }
        }
      }
      if (renderedDays === 0 && overdueTasks.length === 0) {
        agendaWrap.createDiv({ cls: "pt-empty", text: "No scheduled tasks in the next 45 days." });
      }
    } else if (this.calSubView === "week") {
      const weekGrid = mainPane.createDiv({ cls: "pt-cal-week-grid" });
      const weekDaysMeta = Array.from({ length: 7 }, (_, i) => {
        const d = addDays(weekStart, i);
        const iso = formatDateISO(d);
        const entries = byDate.get(iso) || [];
        const hasOpenEntry = entries.some(
          (entry) => entry.projected || !entry.task.completed
        );
        const isAllDone = entries.length > 0 && !hasOpenEntry;
        const isEmptyOrDone = !hasOpenEntry;
        return { i, d, iso, entries, isAllDone, isEmptyOrDone };
      });
      const hasAnyActiveDay = weekDaysMeta.some((m) => !m.isEmptyOrDone);
      const colTracks = weekDaysMeta.map((m) => {
        const isSlim =
          this.calCompactEmptyDays &&
          hasAnyActiveDay &&
          m.isEmptyOrDone &&
          !this.calExpandedEmptyDates.has(m.iso);
        return isSlim ? "var(--pt-week-slim-w, 42px)" : "minmax(0, 1fr)";
      });
      weekGrid.setCssProps({ "--pt-week-cols": colTracks.join(" ") });

      for (const m of weekDaysMeta) {
        const { i, d, iso, entries: dayEntries, isAllDone, isEmptyOrDone } = m;
        const isWeekend = d.getDay() === 0 || d.getDay() === 6;
        const isToday = iso === today;
        const isSelected = iso === this.calSelectedDate;
        const isSlim =
          this.calCompactEmptyDays &&
          hasAnyActiveDay &&
          isEmptyOrDone &&
          !this.calExpandedEmptyDates.has(iso);
        const isManuallyExpanded =
          this.calCompactEmptyDays &&
          hasAnyActiveDay &&
          isEmptyOrDone &&
          this.calExpandedEmptyDates.has(iso);

        const col = weekGrid.createDiv({
          cls: `pt-cal-week-col ${isWeekend ? "is-weekend" : ""} ${isToday ? "is-today" : ""} ${isSelected ? "is-selected" : ""} ${isSlim ? "is-slim" : ""} ${isAllDone ? "is-all-done" : ""}`,
          attr: isSlim
            ? {
                title: `${weekdays[i]} ${d.getDate()} — Tap to expand or drop a task here`,
              }
            : {},
        });
        attachDropHandlers(col, iso);

        const colHead = col.createDiv({ cls: "pt-cal-week-col-head" });
        colHead.createSpan({ cls: "pt-cal-week-col-dow", text: weekdays[i] });
        colHead.createSpan({ cls: "pt-cal-week-col-num", text: String(d.getDate()) });
        if (isSlim && isAllDone) {
          const doneIco = colHead.createSpan({
            cls: "pt-cal-week-slim-done",
            attr: { title: "All tasks completed" },
          });
          setIcon(doneIco, "check");
        }
        colHead.addEventListener("click", () => {
          if (isSlim) {
            this.calExpandedEmptyDates.add(iso);
          } else if (isManuallyExpanded) {
            this.calExpandedEmptyDates.delete(iso);
          }
          selectDate(iso);
        });

        const colBody = col.createDiv({ cls: "pt-cal-week-col-body" });
        colBody.addEventListener("click", (e) => {
          if (isSlim) {
            this.calExpandedEmptyDates.add(iso);
            selectDate(iso);
            return;
          }
          if (e.target === colBody) selectDate(iso);
        });
        colBody.addEventListener("dblclick", (e) => {
          if (e.target === colBody) this.openAddDrawer("task", iso);
        });
        if (!isSlim) {
          for (const entry of dayEntries) {
            renderChip(colBody, entry);
          }
        }
      }
    } else {
      // Month View: Perpetual Continuous Vertical Scroll Hairline Grid
      const monthShell = mainPane.createDiv({ cls: "pt-cal-month-shell" });
      const dowRow = monthShell.createDiv({ cls: "pt-cal-dow" });
      for (const d of weekdays) {
        dowRow.createDiv({ cls: "pt-cal-dow-cell", text: d });
      }

      const scrollEl = monthShell.createDiv({ cls: "pt-cal-month-scroll" });
      let renderedStart = new Date(monthGridStart.getFullYear(), monthGridStart.getMonth(), monthGridStart.getDate());
      let renderedEnd = new Date(monthGridEnd.getFullYear(), monthGridEnd.getMonth(), monthGridEnd.getDate());
      let targetWeekEl: HTMLElement | null = null;
      let anchorWeekEl: HTMLElement | null = null;

      const targetAnchorISO =
        this.calSelectedDate >= formatDateISO(renderedStart) &&
        this.calSelectedDate <= formatDateISO(renderedEnd) &&
        parseDateISO(this.calSelectedDate).getFullYear() === this.calYear &&
        parseDateISO(this.calSelectedDate).getMonth() === this.calMonth
          ? this.calSelectedDate
          : formatDateISO(new Date(this.calYear, this.calMonth, 1));

      const buildWeekRow = (weekSunday: Date, host: HTMLElement | DocumentFragment): HTMLElement => {
        const weekRow = createDiv({ cls: "pt-cal-month-week" });
        const weekStartISO = formatDateISO(weekSunday);
        const midWeek = addDays(weekSunday, 3);
        weekRow.setAttr("data-week-start", weekStartISO);
        weekRow.setAttr("data-month-label", `${monthNames[midWeek.getMonth()]} ${midWeek.getFullYear()}`);
        weekRow.setAttr("data-year", String(midWeek.getFullYear()));
        weekRow.setAttr("data-month", String(midWeek.getMonth()));

        if (this.calMonthScrollAnchorISO && weekStartISO === this.calMonthScrollAnchorISO) {
          anchorWeekEl = weekRow;
        }

        for (let i = 0; i < 7; i++) {
          const cellDate = addDays(weekSunday, i);
          const cellISO = formatDateISO(cellDate);
          const isToday = cellISO === today;
          const isSelected = cellISO === this.calSelectedDate;
          const isWeekend = cellDate.getDay() === 0 || cellDate.getDay() === 6;
          const isMonthStart = cellDate.getDate() === 1;

          if (cellISO === targetAnchorISO) {
            targetWeekEl = weekRow;
          }

          const cell = weekRow.createDiv({
            cls: `pt-cal-cell ${isWeekend ? "is-weekend" : ""} ${isToday ? "is-today" : ""} ${isSelected ? "is-selected" : ""} ${isMonthStart ? "is-month-start" : ""}`,
            attr: { "data-iso": cellISO },
          });
          attachDropHandlers(cell, cellISO);

          cell.addEventListener("click", () => {
            this.calSelectedDate = cellISO;
            this.calAnchorDate = cellISO;
            this.calMiniYear = cellDate.getFullYear();
            this.calMiniMonth = cellDate.getMonth();
            this.renderTaskArea(bodyEl);
          });
          cell.addEventListener("dblclick", (e) => {
            const target = e.target as HTMLElement | null;
            if (target?.closest(".pt-cal-chip")) return;
            this.openAddDrawer("task", cellISO);
          });

          const cellTop = cell.createDiv({ cls: "pt-cal-cell-top" });
          const numWrap = cellTop.createSpan({ cls: "pt-cal-day-num-wrap" });
          if (isMonthStart || isToday) {
            numWrap.createSpan({ cls: "pt-cal-day-month-tag", text: shortMonths[cellDate.getMonth()] });
          }
          numWrap.createSpan({ cls: "pt-cal-day-num", text: String(cellDate.getDate()) });

          const dayEntries = byDate.get(cellISO) || [];
          const chipWrap = cell.createDiv({ cls: "pt-cal-chips" });
          for (const entry of dayEntries) {
            renderChip(chipWrap, entry);
          }
        }

        host.appendChild(weekRow);
        return weekRow;
      };

      const initFrag = createFragment();
      let cur = new Date(renderedStart.getFullYear(), renderedStart.getMonth(), renderedStart.getDate());
      while (cur <= renderedEnd) {
        buildWeekRow(cur, initFrag);
        cur = addDays(cur, 7);
      }
      scrollEl.appendChild(initFrag);

      const syncHeaderFromScroll = () => {
        const threshold = scrollEl.scrollTop + 48;
        const rows = scrollEl.children;
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i] as HTMLElement;
          if (row.offsetTop + row.offsetHeight > threshold) {
            const label = row.getAttribute("data-month-label");
            const yr = Number(row.getAttribute("data-year"));
            const mo = Number(row.getAttribute("data-month"));
            const wk = row.getAttribute("data-week-start");
            if (label && titleEl) {
              titleEl.textContent = railVisible && label === miniMonthLabel ? "" : label;
            }
            if (!Number.isNaN(yr)) this.calYear = yr;
            if (!Number.isNaN(mo)) this.calMonth = mo;
            if (wk) this.calMonthScrollAnchorISO = wk;
            break;
          }
        }
      };

      const EXTEND_PX = 900;
      const CHUNK_WEEKS = 12;
      let scrollRafId = 0;
      let isExtending = false;

      const handleMonthScroll = () => {
        scrollRafId = 0;
        if (!scrollEl.isConnected || isExtending) return;

        const distBottom = scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight;
        if (distBottom < EXTEND_PX) {
          isExtending = true;
          const nextStart = addDays(renderedEnd, 1);
          const nextEnd = addDays(nextStart, CHUNK_WEEKS * 7 - 1);
          ensureProjectedRange(formatDateISO(nextStart), formatDateISO(nextEnd));
          const frag = createFragment();
          let c = new Date(nextStart.getFullYear(), nextStart.getMonth(), nextStart.getDate());
          for (let w = 0; w < CHUNK_WEEKS; w++) {
            buildWeekRow(c, frag);
            c = addDays(c, 7);
          }
          scrollEl.appendChild(frag);
          renderedEnd = nextEnd;
          isExtending = false;
        } else if (scrollEl.scrollTop < EXTEND_PX) {
          isExtending = true;
          const prevEnd = addDays(renderedStart, -1);
          const prevStart = addDays(renderedStart, -CHUNK_WEEKS * 7);
          ensureProjectedRange(formatDateISO(prevStart), formatDateISO(prevEnd));
          const prevScrollHeight = scrollEl.scrollHeight;
          const prevScrollTop = scrollEl.scrollTop;
          const frag = createFragment();
          let c = new Date(prevStart.getFullYear(), prevStart.getMonth(), prevStart.getDate());
          for (let w = 0; w < CHUNK_WEEKS; w++) {
            buildWeekRow(c, frag);
            c = addDays(c, 7);
          }
          scrollEl.insertBefore(frag, scrollEl.firstChild);
          scrollEl.scrollTop = prevScrollTop + (scrollEl.scrollHeight - prevScrollHeight);
          renderedStart = prevStart;
          isExtending = false;
        }

        syncHeaderFromScroll();
      };

      scrollEl.addEventListener(
        "scroll",
        () => {
          if (!scrollRafId) {
            scrollRafId = window.requestAnimationFrame(handleMonthScroll);
          }
        },
        { passive: true }
      );

      window.requestAnimationFrame(() => {
        const scrollTarget = anchorWeekEl ?? targetWeekEl;
        if (scrollTarget) {
          scrollEl.scrollTop = scrollTarget.offsetTop;
        }
        syncHeaderFromScroll();
      });
    }

    if (this.calUnscheduledOpen && unscheduled.length > 0) {
      const tray = mainPane.createDiv({ cls: "pt-cal-unscheduled" });
      const trayHead = tray.createDiv({ cls: "pt-cal-unsched-head" });
      trayHead.createSpan({
        text: `Unscheduled (${unscheduled.length}) · drag onto any day to schedule`,
      });
      const trayChips = tray.createDiv({ cls: "pt-cal-unsched-list" });
      for (const t of unscheduled) {
        const chip = trayChips.createDiv({ cls: "pt-cal-chip pt-cal-chip-unsched" });
        if (t.isYamlNote) {
          chip.setAttr("draggable", "true");
          chip.addEventListener("dragstart", (e) => {
            e.dataTransfer?.setData("text/plain", t.id);
            chip.addClass("is-dragging");
          });
          chip.addEventListener("dragend", () => chip.removeClass("is-dragging"));
        }
        chip.createSpan({ cls: `pt-cal-check-static pt-check-p${t.priority}`, attr: { "aria-hidden": "true" } });
        chip.createSpan({ cls: "pt-cal-chip-text", text: `${t.title} (${t.projectName})` });
      }
    }
  }

  private renderEmptyState(bodyEl: HTMLElement): void {
    if (
      this.filter.kind === "smart" &&
      (this.filter.smart === "today" || this.filter.smart === "inbox") &&
      this.plugin.settings.showTodayEmptyArt !== false
    ) {
      const wrap = bodyEl.createDiv({ cls: "pt-empty pt-empty-today" });
      const artWrap = wrap.createDiv({ cls: "pt-empty-today-art-wrap" });
      const artBlend = artWrap.createDiv({ cls: "pt-empty-today-art-blend" });
      artBlend.createEl("img", {
        cls: "pt-empty-today-art",
        attr: {
          src: TODAY_EMPTY_ART_DATA_URL,
          alt: "All Clear for Today",
          draggable: "false",
        },
      });
      wrap.createDiv({ cls: "pt-empty-today-title", text: "All Clear for Today" });
      return;
    }
    bodyEl.createDiv({ cls: "pt-empty", text: "All clear here." });
  }

  private showNativeProjectMenu(e: MouseEvent, task: PureTask): void {
    e.preventDefault();
    e.stopPropagation();
    if (!task.isYamlNote) return;
    const menu = new Menu();
    for (const p of this.projects) {
      menu.addItem((item) => {
        item
          .setTitle(p.name)
          .setIcon(p.icon || "folder")
          .setChecked(p.folderPath === task.projectFolder)
          .onClick(() => {
            void (async () => {
              const nextSec = p.folderPath === task.projectFolder ? task.section : "";
              await moveTask(this.app, task, p.folderPath, nextSec);
              await this.refresh();
            })();
          });
      });
    }
    menu.showAtMouseEvent(e);
  }

  private showNativeSectionMenu(e: MouseEvent, task: PureTask): void {
    e.preventDefault();
    e.stopPropagation();
    if (!task.isYamlNote) return;
    const proj = this.projects.find((p) => p.folderPath === task.projectFolder);
    const sections = proj?.sections ?? [];
    const menu = new Menu();
    menu.addItem((item) => {
      item
        .setTitle("None")
        .setIcon("minus")
        .setChecked(!task.section)
        .onClick(() => {
          void (async () => {
            await updateTaskType(this.app, task, "");
            await this.refresh();
          })();
        });
    });
    if (sections.length > 0) menu.addSeparator();
    for (const sec of sections) {
      menu.addItem((item) => {
        item
          .setTitle(sec)
          .setIcon("layers")
          .setChecked(task.section === sec)
          .onClick(() => {
            void (async () => {
              await updateTaskType(this.app, task, sec);
              await this.refresh();
            })();
          });
      });
    }
    menu.showAtMouseEvent(e);
  }

  private showNativeStatusMenu(e: MouseEvent, task: PureTask): void {
    e.preventDefault();
    e.stopPropagation();
    if (!task.isYamlNote) return;
    const menu = new Menu();
    for (const st of TASK_STATUSES) {
      menu.addItem((item) => {
        item
          .setTitle(st)
          .setIcon(st === "Done" ? "check-circle-2" : st === "In Progress" ? "clock" : st === "Canceled" ? "x-circle" : "circle")
          .setChecked(task.status === st)
          .onClick(() => {
            void (async () => {
              await updateTaskStatus(this.app, task, st);
              await this.refresh();
            })();
          });
      });
    }
    menu.showAtMouseEvent(e);
  }

  private showNativeDateMenu(e: MouseEvent, task: PureTask): void {
    e.preventDefault();
    e.stopPropagation();
    if (!task.isYamlNote) return;
    const now = new Date();
    const today = todayISO();
    const tomorrow = formatDateISO(addDays(now, 1));
    const nextWeek = formatDateISO(addDays(now, 7));
    const options: Array<{ label: string; icon: string; val: string | null }> = [
      { label: "Today", icon: "calendar-check", val: today },
      { label: "Tomorrow", icon: "sunrise", val: tomorrow },
      { label: "Next Week", icon: "calendar-range", val: nextWeek },
      { label: "No Date", icon: "calendar-off", val: null },
    ];
    const menu = new Menu();
    for (const opt of options) {
      menu.addItem((item) => {
        item
          .setTitle(opt.label)
          .setIcon(opt.icon)
          .setChecked((task.dueDate || null) === opt.val)
          .onClick(() => {
            void (async () => {
              await updateTaskDue(this.app, task, opt.val);
              await this.refresh();
            })();
          });
      });
    }
    menu.addSeparator();
    menu.addItem((item) => {
      item
        .setTitle("Pick Custom Date…")
        .setIcon("calendar")
        .onClick(() => this.openTaskEditor(task, true));
    });
    menu.showAtMouseEvent(e);
  }

  private showNativeRecurrenceMenu(e: MouseEvent, task: PureTask): void {
    e.preventDefault();
    e.stopPropagation();
    if (!task.isYamlNote) return;
    const current = normalizeRecurrenceLabel(task.recurrence);
    const presets: Array<{ label: string; val: string | null }> = [
      { label: "Daily", val: "every day" },
      { label: "Weekdays", val: "every weekday" },
      { label: "Weekly", val: "every week" },
      { label: "Every 2 Weeks", val: "every 2 weeks" },
      { label: "Monthly", val: "every month" },
      { label: "Yearly", val: "every year" },
      { label: "No Repeat", val: null },
    ];
    const menu = new Menu();
    for (const preset of presets) {
      const presetNorm = preset.val ? normalizeRecurrenceLabel(preset.val) : "";
      menu.addItem((item) => {
        item
          .setTitle(preset.label)
          .setIcon(preset.val ? "repeat" : "x")
          .setChecked(preset.val ? current === presetNorm : !current)
          .onClick(() => {
            void (async () => {
              await updateTaskSchedule(this.app, task, { recurrence: preset.val });
              await this.refresh();
            })();
          });
      });
    }
    menu.addSeparator();
    menu.addItem((item) => {
      item
        .setTitle("Custom Recurrence…")
        .setIcon("sliders-horizontal")
        .onClick(() => this.openTaskEditor(task, true));
    });
    menu.showAtMouseEvent(e);
  }

  private showNativePriorityMenu(e: MouseEvent, task: PureTask): void {
    e.preventDefault();
    e.stopPropagation();
    if (!task.isYamlNote) return;
    const menu = new Menu();
    for (const lvl of [4, 3, 2, 1, 0] as PriorityLevel[]) {
      menu.addItem((item) => {
        item
          .setTitle(PRIORITY_LABELS[lvl])
          .setIcon("flag")
          .setChecked(Boolean(task.hasPriority && task.priority === lvl))
          .onClick(() => {
            void (async () => {
              await updateTaskPriority(this.app, task, lvl);
              await this.refresh();
            })();
          });
      });
    }
    menu.addSeparator();
    menu.addItem((item) => {
      item
        .setTitle("Clear Priority")
        .setIcon("x")
        .setChecked(!task.hasPriority)
        .onClick(() => {
          void (async () => {
            await updateTaskPriority(this.app, task, null);
            await this.refresh();
          })();
        });
    });
    menu.showAtMouseEvent(e);
  }

  private showNativeTagsMenu(e: MouseEvent, task: PureTask): void {
    e.preventDefault();
    e.stopPropagation();
    if (!task.isYamlNote) return;
    const allTags = Array.from(new Set(this.tasks.flatMap((t) => t.tags))).sort((a, b) =>
      a.localeCompare(b)
    );
    const menu = new Menu();
    for (const tg of allTags) {
      const hasTag = task.tags.includes(tg);
      menu.addItem((item) => {
        item
          .setTitle(`#${tg}`)
          .setIcon("tag")
          .setChecked(hasTag)
          .onClick(() => {
            void (async () => {
              const next = hasTag
                ? task.tags.filter((x) => x !== tg)
                : [...task.tags, tg];
              await updateTaskTags(this.app, task, next);
              await this.refresh();
            })();
          });
      });
    }
    if (allTags.length > 0) menu.addSeparator();
    menu.addItem((item) => {
      item
        .setTitle("Search / Add Tags…")
        .setIcon("plus")
        .onClick(() => this.showTagsMenu(e, task));
    });
    if (task.tags.length > 0) {
      menu.addItem((item) => {
        item
          .setTitle("Clear Tags")
          .setIcon("x")
          .onClick(() => {
            void (async () => {
              await updateTaskTags(this.app, task, []);
              await this.refresh();
            })();
          });
      });
    }
    menu.showAtMouseEvent(e);
  }

  private renderTableView(bodyEl: HTMLElement, list: PureTask[]): void {
    if (list.length === 0) {
      this.renderEmptyState(bodyEl);
      return;
    }

    const visibleProps = new Set(this.visibleProperties);
    const showProject = visibleProps.has("project");
    const showSection = visibleProps.has("section");
    const showStatus = visibleProps.has("status");
    const showDate = visibleProps.has("date");
    const showRecurrence = visibleProps.has("recurrence");
    const showPriority = visibleProps.has("priority");
    const showTags = visibleProps.has("tags");
    const showSubtasks = visibleProps.has("subtasks");
    const showPureNode = visibleProps.has("pureNode") && this.isPureNodeInstalled();
    const showPomodoro =
      visibleProps.has("pomodoro") && this.plugin.settings.enablePomodoroModule !== false;

    const sorted = [...list].sort((a, b) => {
      if (a.completed !== b.completed) return a.completed ? 1 : -1;
      let cmp = 0;
      if (this.tableSortKey === "title") {
        cmp = a.title.localeCompare(b.title);
      } else if (this.tableSortKey === "project") {
        cmp = a.projectName.localeCompare(b.projectName);
      } else if (this.tableSortKey === "section") {
        cmp = (a.section || "").localeCompare(b.section || "");
      } else if (this.tableSortKey === "status") {
        cmp = (a.status || "").localeCompare(b.status || "");
      } else if (this.tableSortKey === "priority") {
        cmp = b.priority - a.priority;
      } else {
        cmp = (a.dueDate || "9999-99-99").localeCompare(b.dueDate || "9999-99-99");
      }
      return this.tableSortAsc ? cmp : -cmp;
    });

    const wrap = bodyEl.createDiv({ cls: "pt-table-wrap" });
    const table = wrap.createEl("table", { cls: "pt-table" });
    const thead = table.createEl("thead");
    const hrow = thead.createEl("tr");

    const addHeader = (label: string, sortKey?: TableSortKey, cls = "") => {
      const th = hrow.createEl("th", { cls: `${cls} ${sortKey ? "is-sortable" : ""}` });
      const arrow = sortKey && this.tableSortKey === sortKey ? (this.tableSortAsc ? " ▲" : " ▼") : "";
      th.setText(`${label}${arrow}`);
      if (sortKey) {
        th.addEventListener("click", () => {
          if (this.tableSortKey === sortKey) {
            this.tableSortAsc = !this.tableSortAsc;
          } else {
            this.tableSortKey = sortKey;
            this.tableSortAsc = true;
          }
          this.renderTaskArea(bodyEl);
        });
      }
    };

    addHeader("", undefined, "pt-col-done");
    addHeader("Task", "title");
    if (showProject) addHeader("Project", "project");
    if (showSection) addHeader("Section", "section");
    if (showStatus) addHeader("Status", "status");
    if (showDate) addHeader("Due Date", "dueDate");
    if (showRecurrence) addHeader("Recurrence");
    if (showPriority) addHeader("Priority", "priority");
    if (showTags) addHeader("Tags");
    if (showPureNode) addHeader("Pure Node", undefined, "pt-col-node");
    if (showPomodoro) addHeader("Pomodoro", undefined, "pt-col-pomo");

    const tbody = table.createEl("tbody");
    const today = todayISO();

    for (const task of sorted) {
      const pendingEntry = this.pendingCompletions.get(task.id);
      const isVisuallyDone = task.completed || Boolean(pendingEntry);
      const isFadingOut = Boolean(pendingEntry) && this.pendingFadeActive && (!this.showCompleted || Boolean(task.recurrence));
      const isOverdue = !task.completed && task.dueDate !== null && task.dueDate < today;
      const tr = tbody.createEl("tr", {
        cls: `${isVisuallyDone ? "is-done" : ""} ${pendingEntry ? "is-completing" : ""} ${isFadingOut ? "is-completing-out" : ""} ${isOverdue ? "is-overdue" : ""}`,
      });
      tr.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        this.showTaskContextMenu(e, task);
      });

      const tdDone = tr.createEl("td", { cls: "pt-col-done" });
      const cb = tdDone.createEl("button", {
        cls: `pt-check pt-check-p${task.priority} ${isVisuallyDone ? "is-checked" : ""}`,
        attr: { "aria-label": `Complete ${task.title}` },
      });
      if (isVisuallyDone) {
        setIcon(cb, "check");
      }
      if (pendingEntry) {
        pendingEntry.rowEl = tr;
        pendingEntry.checkEl = cb;
      }
      cb.addEventListener("click", (e) => { void (async () => {
        e.stopPropagation();
        await this.handleTaskCheckClick(task, tr, cb, true);
      })(); });
      cb.addEventListener("contextmenu", (e) => this.showNativePriorityMenu(e, task));

      const tdTitle = tr.createEl("td", { cls: "pt-col-title" });
      const titleLine = tdTitle.createDiv({ cls: "pt-table-title-row" });
      const titleEl = titleLine.createSpan({ cls: "pt-table-title is-clickable", text: task.title });
      titleEl.addEventListener("click", () => {
        this.openTaskEditor(task);
      });
      if (showSubtasks) {
        this.renderSubtaskToggle(titleLine, task, bodyEl);
        this.renderSubtaskList(tdTitle, task);
      }

      if (showProject) {
        const tdProj = tr.createEl("td", {
          cls: `pt-col-proj ${task.isYamlNote ? "pt-table-cell-interactive" : ""}`,
        });
        tdProj.setText(task.projectName || "—");
        if (task.isYamlNote) {
          tdProj.addEventListener("click", (e) => this.showNativeProjectMenu(e, task));
          tdProj.addEventListener("contextmenu", (e) => this.showNativeProjectMenu(e, task));
        }
      }

      if (showSection) {
        const tdSec = tr.createEl("td", {
          cls: `pt-col-sec ${task.isYamlNote ? "pt-table-cell-interactive" : ""}`,
        });
        tdSec.setText(task.section || "—");
        if (task.isYamlNote) {
          tdSec.addEventListener("click", (e) => this.showNativeSectionMenu(e, task));
          tdSec.addEventListener("contextmenu", (e) => this.showNativeSectionMenu(e, task));
        }
      }

      if (showStatus) {
        const tdStatus = tr.createEl("td", {
          cls: `pt-col-status ${task.isYamlNote ? "pt-table-cell-interactive" : ""}`,
        });
        if (task.status) {
          tdStatus.createSpan({ cls: "pt-pill pt-pill-status", text: task.status });
        } else {
          tdStatus.setText("—");
        }
        if (task.isYamlNote) {
          tdStatus.addEventListener("click", (e) => this.showNativeStatusMenu(e, task));
          tdStatus.addEventListener("contextmenu", (e) => this.showNativeStatusMenu(e, task));
        }
      }

      if (showDate) {
        const isToday = !task.completed && task.dueDate === today;
        const tdDue = tr.createEl("td", {
          cls: `pt-col-due ${task.isYamlNote ? "pt-table-cell-interactive" : ""}`,
        });
        if (task.dueDate) {
          const dateCls = isOverdue ? "is-overdue" : isToday ? "is-today" : "";
          const label = formatHumanDate(task.dueDate);
          tdDue.createSpan({
            cls: `pt-table-date-text ${dateCls}`,
            text: task.dueTime ? `${label} · ${task.dueTime}` : label,
          });
        } else {
          tdDue.setText("—");
        }
        if (task.isYamlNote) {
          tdDue.addEventListener("click", (e) => this.showNativeDateMenu(e, task));
          tdDue.addEventListener("contextmenu", (e) => this.showNativeDateMenu(e, task));
        }
      }

      if (showRecurrence) {
        const tdRec = tr.createEl("td", {
          cls: `pt-col-rec ${task.isYamlNote ? "pt-table-cell-interactive" : ""}`,
        });
        if (task.recurrence) {
          const pill = tdRec.createSpan({ cls: "pt-pill pt-pill-rec" });
          const ico = pill.createSpan({ cls: "pt-pill-ico" });
          setIcon(ico, "repeat");
          pill.createSpan({ text: task.recurrence });
        } else {
          tdRec.setText("—");
        }
        if (task.isYamlNote) {
          tdRec.addEventListener("click", (e) => this.showNativeRecurrenceMenu(e, task));
          tdRec.addEventListener("contextmenu", (e) => this.showNativeRecurrenceMenu(e, task));
        }
      }

      if (showPriority) {
        const tdPrio = tr.createEl("td", {
          cls: `pt-col-prio ${task.isYamlNote ? "pt-table-cell-interactive" : ""}`,
        });
        if (task.hasPriority) {
          tdPrio.createSpan({
            cls: `pt-table-prio-text pt-prio-sel-${task.priority}`,
            text: PRIORITY_LABELS[task.priority],
          });
        } else {
          tdPrio.setText("—");
        }
        if (task.isYamlNote) {
          tdPrio.addEventListener("click", (e) => this.showNativePriorityMenu(e, task));
          tdPrio.addEventListener("contextmenu", (e) => this.showNativePriorityMenu(e, task));
        }
      }

      if (showTags) {
        const tdTags = tr.createEl("td", {
          cls: `pt-col-tags ${task.isYamlNote ? "pt-table-cell-interactive" : ""}`,
        });
        if (task.tags && task.tags.length > 0) {
          const tagWrap = tdTags.createDiv({ cls: "pt-table-tags pt-board-tag-pills" });
          for (const t of task.tags) {
            tagWrap.createSpan({ cls: "pt-board-tag-pill", text: t });
          }
        } else {
          tdTags.setText("—");
        }
        if (task.isYamlNote) {
          tdTags.addEventListener("click", (e) => this.showTagsMenu(e, task));
          tdTags.addEventListener("contextmenu", (e) => this.showNativeTagsMenu(e, task));
        }
      }

      if (showPureNode) {
        const tdNode = tr.createEl("td", { cls: "pt-col-node" });
        if (task.isYamlNote && task.hasPureNode) {
          const nodeJumpBtn = tdNode.createEl("button", {
            cls: "pt-node-jump-btn",
            attr: {
              type: "button",
              "aria-label": "Open in Pure Node",
              "data-tooltip-position": "top",
            },
          });
          setIcon(nodeJumpBtn, "git-fork");
          nodeJumpBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            void this.openTaskInPureNode(task);
          });
        } else {
          tdNode.setText("—");
        }
      }

      if (showPomodoro) {
        const tdPomo = tr.createEl("td", {
          cls: `pt-col-pomo ${task.isYamlNote ? "pt-table-cell-interactive" : ""}`,
        });
        const rendered = this.renderPomodoroBadgeButton(tdPomo, task, false);
        if (!rendered) {
          tdPomo.setText("—");
        }
        if (task.isYamlNote) {
          tdPomo.addEventListener("click", (e) => {
            if (!rendered) this.showNativePomodoroMenu(e, task);
          });
          tdPomo.addEventListener("contextmenu", (e) => this.showNativePomodoroMenu(e, task));
        }
      }
    }
  }

  private renderProjectedTaskRow(
    parent: HTMLElement,
    task: PureTask,
    projectedDate: string,
    compact: boolean
  ): void {
    const recLabel = normalizeRecurrenceLabel(task.recurrence);
    const row = parent.createDiv({
      cls: `pt-row is-projected ${compact ? "is-card" : ""}`,
      attr: {
        title: `${task.title} · Projected on ${projectedDate} (${recLabel || "Recurring"})`,
      },
    });
    row.addEventListener("click", () => {
      this.openTaskEditor(task);
    });

    const iconEl = row.createSpan({
      cls: `pt-check-projected pt-check-p${task.priority}`,
      attr: { "aria-hidden": "true" },
    });
    setIcon(iconEl, "repeat");

    const content = row.createDiv({ cls: "pt-row-content" });
    const rowMain = content.createDiv({ cls: "pt-row-main" });
    rowMain.createDiv({ cls: "pt-row-title is-clickable", text: task.title });

    const visibleProps = this.visibleProperties;
    const wantSubtasks = visibleProps.includes("subtasks");
    const wantTags = visibleProps.includes("tags");
    const wantProject = visibleProps.includes("project");
    const wantType = visibleProps.includes("section");
    const wantStatus = visibleProps.includes("status");
    const wantPriority = visibleProps.includes("priority");
    const wantDate = visibleProps.includes("date");

    const showSubtasks = wantSubtasks && task.subtasks.length > 0;
    const showTags = wantTags && task.tags.length > 0;
    const locParts: string[] = [];
    if (wantProject && task.projectName) locParts.push(task.projectName);
    if (wantType && task.section) locParts.push(task.section);
    const showLoc = locParts.length > 0;
    const showStatus = wantStatus && Boolean(task.status);
    const showPriority = wantPriority && Boolean(task.hasPriority);
    const dateLabel = recLabel || (projectedDate ? formatHumanDate(projectedDate) : "");
    const showDate = wantDate && Boolean(dateLabel);

    if (showSubtasks || showTags || showLoc || showStatus || showPriority || showDate) {
      const meta = rowMain.createDiv({ cls: "pt-row-projected-meta" });
      if (showSubtasks) {
        const subEl = meta.createSpan({ cls: "pt-row-projected-subtasks" });
        const subIco = subEl.createSpan({ cls: "pt-pill-ico" });
        setIcon(subIco, "list-checks");
        subEl.createSpan({ text: `0/${task.subtasks.length}` });
      }
      if (showTags) {
        const tagsWrap = meta.createSpan({ cls: "pt-row-projected-tags" });
        for (const tg of task.tags) {
          tagsWrap.createSpan({ cls: "pt-board-tag-pill", text: tg });
        }
      }
      if (showLoc) {
        meta.createSpan({ cls: "pt-row-projected-loc", text: locParts.join(" · ") });
      }
      if (showStatus) {
        const stEl = meta.createSpan({ cls: "pt-row-projected-status", text: task.status });
        stEl.setCssProps({ "--pt-prop-color": STATUS_COLORS[task.status] });
      }
      if (showPriority) {
        meta.createSpan({
          cls: `pt-row-projected-prio is-prio-${task.priority}`,
          text: PRIORITY_LABELS[task.priority],
        });
      }
      if (showDate) {
        meta.createSpan({ cls: "pt-row-projected-rec", text: dateLabel });
      }
    }
  }

  private renderTaskRow(
    parent: HTMLElement,
    task: PureTask,
    compact: boolean,
    bodyEl: HTMLElement
  ): void {
    const projectedParent = this.projectedParentMap.get(task);
    if (projectedParent) {
      this.renderProjectedTaskRow(parent, projectedParent, task.dueDate || "", compact);
      return;
    }

    const today = todayISO();
    const isOverdue = !task.completed && task.dueDate !== null && task.dueDate < today;
    const isToday = !task.completed && task.dueDate === today;

    const isExpanded = task.subtasks.length > 0 && this.expandedSubtasks.has(task.id);
    const isSelected = this.selectedTaskIds.has(task.id);
    const showSelectBox =
      (this.selectMode || this.selectedTaskIds.size > 0) &&
      task.isYamlNote &&
      this.filter.kind !== "active";
    const enableSwipe = !compact && Platform.isMobile && !showSelectBox;
    const rowHost = enableSwipe ? parent.createDiv({ cls: "pt-swipe-wrap" }) : parent;

    let closeSwipe: (() => void) | null = null;
    let swipeOpen = false;
    let justSwiped = false;
    let swipeTray: HTMLElement | null = null;

    if (enableSwipe) {
      const tray = rowHost.createDiv({ cls: "pt-swipe-actions" });
      swipeTray = tray;
      const addSwipeAct = (
        cls: string,
        icon: string,
        label: string,
        onTap: (e: MouseEvent, btn: HTMLButtonElement) => void
      ) => {
        const btn = tray.createEl("button", {
          cls: `pt-swipe-act ${cls}`,
          attr: { type: "button", title: label, "aria-label": label },
        });
        setIcon(btn, icon);
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          closeSwipe?.();
          onTap(e, btn);
        });
        return btn;
      };

      if (task.isYamlNote) {
        addSwipeAct("is-project", "folder", "Project", (e, btn) =>
          this.showTaskProjectMenu(e, task, btn)
        );
        addSwipeAct("is-status", "circle-dot", "Status", (e) => this.showStatusMenu(e, task));
        addSwipeAct("is-prio", "flag", "Priority", (e) => this.showPriorityMenu(e, task));
        addSwipeAct("is-tags", "tag", "Tags", (e) => this.showTagsMenu(e, task));
        addSwipeAct("is-date", "calendar", "Date", (e) => this.showDateMenu(e, task));
      }

      addSwipeAct("is-markdown", "file-text", "Open in Markdown", () => {
        void this.app.workspace.openLinkText(task.filePath, "", false);
      });

      if (this.isPureNodeInstalled()) {
        addSwipeAct("is-pure-node", "git-fork", "Open in Pure Node", () => {
          void this.openTaskInPureNode(task);
        });
      }

      addSwipeAct("is-del", "trash-2", "Delete Task", () => {
        void (async () => {
          await deleteTask(this.app, task);
          await this.refresh();
        })();
      });
    }

    const pendingEntry = this.pendingCompletions.get(task.id);
    const isVisuallyDone = task.completed || Boolean(pendingEntry);
    const isFadingOut = Boolean(pendingEntry) && this.pendingFadeActive && (!this.showCompleted || Boolean(task.recurrence));

    const row = rowHost.createDiv({
      cls: `pt-row ${isVisuallyDone ? "is-done" : ""} ${pendingEntry ? "is-completing" : ""} ${isFadingOut ? "is-completing-out" : ""} ${compact ? "is-card" : ""} ${isExpanded ? "is-expanded" : ""} ${enableSwipe ? "is-swipeable" : ""} ${isSelected ? "is-selected" : ""}`,
      attr: task.isYamlNote ? { "data-task-id": task.id } : undefined,
    });

    if (!Platform.isMobile) {
      row.addEventListener("contextmenu", (e) => {
        if (e.defaultPrevented) return;
        const target = e.target as HTMLElement | null;
        if (target?.closest("input, textarea, .pt-check")) return;
        e.preventDefault();
        e.stopPropagation();
        this.showTaskContextMenu(e, task);
      });
    }

    if (task.isYamlNote && this.filter.kind !== "active") {
      row.addEventListener("click", (e) => {
        if (
          e.metaKey ||
          e.ctrlKey ||
          e.shiftKey ||
          this.selectMode ||
          this.selectedTaskIds.size > 0
        ) {
          e.preventDefault();
          e.stopPropagation();
          this.toggleTaskSelection(task.id, e.shiftKey, bodyEl);
        }
      });
    }

    if (enableSwipe) {
      const getActionWidth = (): number => {
        const fallback = swipeTray ? swipeTray.childElementCount * 44 + 16 : 96;
        const measured = swipeTray && swipeTray.scrollWidth > 0 ? swipeTray.scrollWidth : fallback;
        const maxWidth = rowHost.clientWidth > 160 ? rowHost.clientWidth - 48 : measured;
        return Math.min(measured, maxWidth);
      };
      let startX = 0;
      let startY = 0;
      let baseOffset = 0;
      let currentX = 0;
      let direction: "none" | "h" | "v" = "none";

      const applyOffset = (x: number) => {
        currentX = x;
        rowHost.toggleClass("is-swipe-active", x < 0);
        row.setCssStyles({ transform: x === 0 ? "" : `translateX(${x}px)` });
      };

      closeSwipe = () => {
        swipeOpen = false;
        row.removeClass("is-swiping");
        applyOffset(0);
        if (this.activeSwipeClose === closeSwipe) {
          this.activeSwipeClose = null;
        }
      };

      const openSwipe = () => {
        if (this.activeSwipeClose && this.activeSwipeClose !== closeSwipe) {
          this.activeSwipeClose();
        }
        swipeOpen = true;
        row.removeClass("is-swiping");
        applyOffset(-getActionWidth());
        this.activeSwipeClose = closeSwipe;
      };

      row.addEventListener(
        "touchstart",
        (e: TouchEvent) => {
          if (e.touches.length !== 1) return;
          if (this.activeSwipeClose && this.activeSwipeClose !== closeSwipe) {
            this.activeSwipeClose();
          }
          startX = e.touches[0].clientX;
          startY = e.touches[0].clientY;
          baseOffset = swipeOpen ? -getActionWidth() : 0;
          currentX = baseOffset;
          direction = "none";
        },
        { passive: true }
      );

      row.addEventListener(
        "touchmove",
        (e: TouchEvent) => {
          if (e.touches.length !== 1) return;
          const dx = e.touches[0].clientX - startX;
          const dy = e.touches[0].clientY - startY;
          if (direction === "none") {
            if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
              direction = "v";
              return;
            }
            if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
              direction = "h";
              row.addClass("is-swiping");
            } else {
              return;
            }
          }
          if (direction === "h") {
            e.stopPropagation();
            e.preventDefault();
            const actionWidth = getActionWidth();
            const raw = baseOffset + dx;
            const clamped = Math.max(-actionWidth - 22, Math.min(0, raw));
            applyOffset(clamped);
          }
        },
        { passive: false }
      );

      const finishSwipe = () => {
        if (direction !== "h") return;
        justSwiped = true;
        window.setTimeout(() => {
          justSwiped = false;
        }, 260);
        const actionWidth = getActionWidth();
        if (currentX < -Math.min(actionWidth * 0.35, 72)) {
          openSwipe();
        } else {
          closeSwipe?.();
        }
        direction = "none";
      };

      row.addEventListener("touchend", finishSwipe, { passive: true });
      row.addEventListener("touchcancel", finishSwipe, { passive: true });
      row.addEventListener(
        "click",
        (e) => {
          if (justSwiped) {
            e.stopPropagation();
            e.preventDefault();
            return;
          }
          if (swipeOpen) {
            e.stopPropagation();
            e.preventDefault();
            closeSwipe?.();
          }
        },
        true
      );
    }

    if (task.isYamlNote) {
      row.setAttr("draggable", "true");
      row.addEventListener("dragstart", (e) => {
        this.draggingTaskId = task.id;
        e.dataTransfer?.setData("text/plain", task.id);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
        row.addClass("is-dragging");
      });
      row.addEventListener("dragend", () => {
        this.draggingTaskId = null;
        row.removeClass("is-dragging");
      });
    }

    if (showSelectBox) {
      const selCb = row.createEl("button", {
        cls: `pt-row-sel-cb ${isSelected ? "is-checked" : ""}`,
        attr: {
          "aria-label": isSelected ? `Deselect ${task.title}` : `Select ${task.title}`,
          title: isSelected ? "Deselect" : "Select",
        },
      });
      if (isSelected) {
        setIcon(selCb, "check");
      }
      selCb.addEventListener("click", (e) => {
        e.stopPropagation();
        this.toggleTaskSelection(task.id, e.shiftKey, bodyEl);
      });
    }

    const cb = row.createEl("button", {
      cls: `pt-check pt-check-p${task.priority} ${isVisuallyDone ? "is-checked" : ""}`,
      attr: {
        "aria-label": `Complete ${task.title}`,
        title: task.hasPriority
          ? `${PRIORITY_LABELS[task.priority]} (right-click to change)`
          : "No priority (right-click to set)",
      },
    });
    if (isVisuallyDone) {
      setIcon(cb, "check");
    }
    if (pendingEntry) {
      pendingEntry.rowEl = row;
      pendingEntry.checkEl = cb;
    }
    cb.addEventListener("click", (e) => { void (async () => {
      e.stopPropagation();
      await this.handleTaskCheckClick(task, row, cb, true);
    })(); });
    cb.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      this.showPriorityMenu(e, task);
    });

    const content = row.createDiv({ cls: "pt-row-content" });
    const rowMain = content.createDiv({ cls: "pt-row-main" });
    const titleEl = rowMain.createDiv({ cls: "pt-row-title is-clickable" });
    titleEl.createSpan({ text: task.title });
    if (task.isYamlNote && task.hasPureNode && this.isPureNodeInstalled()) {
      const alwaysShowNode = this.visibleProperties.includes("pureNode");
      const nodeJumpBtn = titleEl.createEl("button", {
        cls: `pt-node-jump-btn ${alwaysShowNode ? "" : "is-hover-only"}`,
        attr: {
          type: "button",
          "aria-label": "Open in Pure Node",
          "data-tooltip-position": "top",
        },
      });
      setIcon(nodeJumpBtn, "git-fork");
      nodeJumpBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void this.openTaskInPureNode(task);
      });
    }
    this.renderPomodoroBadgeButton(titleEl, task, true);
    titleEl.addEventListener("click", (e) => {
      if (
        task.isYamlNote &&
        this.filter.kind !== "active" &&
        (e.metaKey ||
          e.ctrlKey ||
          e.shiftKey ||
          this.selectMode ||
          this.selectedTaskIds.size > 0)
      ) {
        e.preventDefault();
        e.stopPropagation();
        this.toggleTaskSelection(task.id, e.shiftKey, bodyEl);
        return;
      }
      if (!task.isYamlNote && task.subtasks.length > 0) {
        if (this.expandedSubtasks.has(task.id)) this.expandedSubtasks.delete(task.id);
        else this.expandedSubtasks.add(task.id);
        this.renderTaskArea(bodyEl);
        return;
      }
      this.openTaskEditor(task);
    });

    const visibleProps = this.visibleProperties;
    const wantDate = visibleProps.includes("date");
    const wantSubtasks = visibleProps.includes("subtasks");
    const wantTags = visibleProps.includes("tags") || (task.isActiveChecklist && task.tags.length > 0);
    const wantProject = visibleProps.includes("project");
    const wantType = visibleProps.includes("section");
    const wantStatus = visibleProps.includes("status");
    const wantPriority = visibleProps.includes("priority");

    const openLocPicker = (e: MouseEvent, triggerEl: HTMLElement) => {
      e.stopPropagation();
      if (!task.isYamlNote) return;
      this.closeColumnMenu();
      this.activeColumnMenuCleanup = openProjectTypePopover({
        triggerEl,
        clientX: e.clientX,
        clientY: e.clientY,
        accentColor: this.plugin.settings.accentColor || "#3f4a5a",
        projects: this.projects,
        selectedFolder: task.projectFolder,
        selectedType: task.section,
        onSelect: (p, sec) => {
          void (async () => {
            await moveTask(this.app, task, p.folderPath, sec);
            await this.refresh();
          })();
        },
        onCreateProject: async (name) =>
          createProjectEntry(this.app, this.plugin.settings.tasksFolder, this.projects, name),
        onCreateSection: async (proj, secName) => {
          await this.addSectionToProject(proj.folderPath, secName);
        },
      });
    };

    const renderDateChip = (target: HTMLElement, allowEmptySlot: boolean) => {
      if (task.dueDate) {
        const dateCls = isOverdue ? "pt-meta-overdue" : isToday ? "pt-meta-today" : "pt-meta-date";
        const dateBtn = target.createEl("button", {
          cls: `pt-meta-chip ${dateCls}`,
          attr: { type: "button", title: "Click to reschedule" },
        });
        if (task.recurrence) {
          const recIco = dateBtn.createSpan({ cls: "pt-pill-ico pt-rec-ico" });
          setIcon(recIco, "repeat");
          dateBtn.setAttr("title", `Repeats ${task.recurrence} — click to reschedule`);
        }
        const label = formatHumanDate(task.dueDate);
        dateBtn.createSpan({ text: task.dueTime ? `${label} · ${task.dueTime}` : label });
        dateBtn.addEventListener("click", (e) => this.showDateMenu(e, task));
      } else if (task.recurrence) {
        const recBtn = target.createEl("button", {
          cls: "pt-meta-chip pt-meta-date",
          attr: { type: "button", title: `Repeats ${task.recurrence} — click to set date` },
        });
        const recIco = recBtn.createSpan({ cls: "pt-pill-ico" });
        setIcon(recIco, "repeat");
        recBtn.createSpan({ text: task.recurrence });
        recBtn.addEventListener("click", (e) => this.showDateMenu(e, task));
      } else if (allowEmptySlot && task.isYamlNote) {
        const emptyDateBtn = target.createEl("button", {
          cls: "pt-meta-chip pt-prop-empty",
          attr: { type: "button", title: "Set due date", "data-placeholder": "+ Date" },
        });
        emptyDateBtn.addEventListener("click", (e) => this.showDateMenu(e, task));
      }
    };

    if (compact) {
      // Board / Calendar card layout (stacked properties below title)
      const showSubCount = wantSubtasks && task.subtasks.length > 0;
      const showDateMeta = wantDate && Boolean(task.dueDate || task.recurrence);
      if (showSubCount || showDateMeta) {
        const meta = rowMain.createDiv({ cls: "pt-row-meta" });
        if (showSubCount) {
          this.renderSubtaskToggle(meta, task, bodyEl);
        }
        if (showDateMeta) {
          renderDateChip(meta, false);
        }
      }

      const showPriority = wantPriority && Boolean(task.hasPriority);
      const showStatus = wantStatus;
      const showProject = wantProject;
      const showType = wantType && Boolean(task.section);
      const showTags = wantTags && task.tags.length > 0;

      if (showPriority || showStatus || showProject || showType || showTags) {
        const propsEl = content.createDiv({ cls: "pt-row-props" });

        if (showPriority) {
          const prioBtn = propsEl.createEl("button", {
            cls: `pt-card-prop pt-prop-priority is-prio-${task.priority} is-clickable`,
            attr: { type: "button", title: "Change priority" },
          });
          prioBtn.createSpan({ cls: "pt-card-prop-val", text: PRIORITY_LABELS[task.priority] });
          prioBtn.addEventListener("click", (e) => this.showPriorityMenu(e, task));
        }

        if (showStatus) {
          const stBtn = propsEl.createEl("button", {
            cls: "pt-card-prop pt-prop-status is-clickable",
            attr: { type: "button", title: "Change status" },
          });
          stBtn.setCssProps({ "--pt-prop-color": STATUS_COLORS[task.status] });
          stBtn.createSpan({ cls: "pt-card-prop-val", text: task.status });
          stBtn.addEventListener("click", (e) => this.showStatusMenu(e, task));
        }

        if (showProject || showType) {
          const locBtn = propsEl.createEl("button", {
            cls: "pt-prop-location-group",
            attr: { type: "button", title: "Change project or section" },
          });
          if (showProject) {
            const proj = this.projects.find((p) => p.folderPath === task.projectFolder);
            const pPart = locBtn.createSpan({ cls: "pt-card-prop pt-prop-project" });
            const pIco = pPart.createSpan({ cls: "pt-card-prop-ico" });
            setIcon(pIco, proj?.icon || (proj?.isInbox ? "inbox" : "hash"));
            pPart.createSpan({ cls: "pt-card-prop-val", text: task.projectName });
          }
          if (showProject && showType) {
            locBtn.createSpan({ cls: "pt-prop-loc-sep", text: "/" });
          }
          if (showType) {
            const tPart = locBtn.createSpan({ cls: "pt-card-prop pt-prop-type" });
            if (!showProject) {
              const tIco = tPart.createSpan({ cls: "pt-card-prop-ico" });
              setIcon(tIco, "layers");
            }
            tPart.createSpan({ cls: "pt-card-prop-val", text: task.section });
          }
          locBtn.addEventListener("click", (e) => openLocPicker(e, locBtn));
        }

        if (showTags) {
          const tagBtn = propsEl.createEl("button", {
            cls: "pt-card-prop pt-prop-tags pt-board-tag-pills is-clickable",
            attr: { type: "button", title: `Tags: ${task.tags.join(", ")}` },
          });
          for (const tg of task.tags) {
            tagBtn.createSpan({ cls: "pt-board-tag-pill", text: tg });
          }
          tagBtn.addEventListener("click", (e) => this.showTagsMenu(e, task));
        }
      }
    } else {
      // List view: borderless aligned columns (Subtasks | Tags | Project/Type | Status | Priority | Date flush-right)
      const showSubCount = wantSubtasks && task.subtasks.length > 0;
      const hasRightRail =
        showSubCount || wantTags || wantProject || wantType || wantStatus || wantPriority || wantDate;
      if (hasRightRail) {
        const rail = rowMain.createDiv({ cls: "pt-row-rail" });

        if (showSubCount) {
          const subWrap = rail.createDiv({ cls: "pt-row-sub-wrap" });
          this.renderSubtaskToggle(subWrap, task, bodyEl);
        }

        if (wantTags || wantProject || wantType || wantStatus || wantPriority) {
          const propsEl = rail.createDiv({ cls: "pt-row-props" });

          // 1. Tags column
          if (wantTags) {
            const hasTags = task.tags.length > 0;
            if (hasTags || !task.isActiveChecklist) {
              const tagText = hasTags ? task.tags.join(", ") : "";
              const tagBtn = propsEl.createEl("button", {
                cls: `pt-card-prop pt-prop-tags pt-prop-col pt-prop-col-tags ${task.isActiveChecklist ? "is-static" : "is-clickable"} ${hasTags ? "pt-list-tag-pills" : "pt-prop-empty"}`,
                attr: {
                  type: "button",
                  title: hasTags ? `Tags: ${tagText}` : "Add tags",
                  "data-placeholder": "+ Tag",
                },
              });
              if (hasTags) {
                for (const tg of task.tags) {
                  tagBtn.createSpan({ cls: "pt-board-tag-pill", text: tg });
                }
              }
              if (!task.isActiveChecklist) {
                tagBtn.addEventListener("click", (e) => this.showTagsMenu(e, task));
              }
            }
          }

          // 2. Project / Type column
          if (wantProject || wantType) {
            const hasType = Boolean(task.section);
            const isEmptyLoc = !wantProject && wantType && !hasType;
            const isWideLoc = wantProject && wantType;
            const locBtn = propsEl.createEl("button", {
              cls: `pt-prop-location-group pt-prop-col pt-prop-col-loc ${isWideLoc ? "is-wide" : ""} ${isEmptyLoc ? "pt-prop-empty" : ""}`,
              attr: {
                type: "button",
                title: isEmptyLoc ? "Set type" : "Change project or type",
                "data-placeholder": "+ Type",
              },
            });
            if (!isEmptyLoc) {
              if (wantProject) {
                const proj = this.projects.find((p) => p.folderPath === task.projectFolder);
                const pPart = locBtn.createSpan({ cls: "pt-card-prop pt-prop-project" });
                const pIco = pPart.createSpan({ cls: "pt-card-prop-ico" });
                setIcon(pIco, proj?.icon || (proj?.isInbox ? "inbox" : "hash"));
                pPart.createSpan({ cls: "pt-card-prop-val", text: task.projectName });
              }
              if (wantProject && wantType && hasType) {
                locBtn.createSpan({ cls: "pt-prop-loc-sep", text: "/" });
              }
              if (wantType && hasType) {
                const tPart = locBtn.createSpan({ cls: "pt-card-prop pt-prop-type" });
                if (!wantProject) {
                  const tIco = tPart.createSpan({ cls: "pt-card-prop-ico" });
                  setIcon(tIco, "layers");
                }
                tPart.createSpan({ cls: "pt-card-prop-val", text: task.section });
              }
            }
            locBtn.addEventListener("click", (e) => openLocPicker(e, locBtn));
          }

          // 3. Status column
          if (wantStatus) {
            const stBtn = propsEl.createEl("button", {
              cls: "pt-card-prop pt-prop-status pt-prop-col pt-prop-col-status is-clickable",
              attr: { type: "button", title: "Change status" },
            });
            stBtn.setCssProps({ "--pt-prop-color": STATUS_COLORS[task.status] });
            stBtn.createSpan({ cls: "pt-card-prop-val", text: task.status });
            stBtn.addEventListener("click", (e) => this.showStatusMenu(e, task));
          }

          // 4. Priority column
          if (wantPriority) {
            const hasPrio = Boolean(task.hasPriority);
            const prioBtn = propsEl.createEl("button", {
              cls: `pt-card-prop pt-prop-priority pt-prop-col pt-prop-col-priority is-clickable ${hasPrio ? `is-prio-${task.priority}` : "pt-prop-empty"}`,
              attr: {
                type: "button",
                title: hasPrio ? "Change priority" : "Set priority",
                "data-placeholder": "+ Priority",
              },
            });
            if (hasPrio) {
              prioBtn.createSpan({ cls: "pt-card-prop-val", text: PRIORITY_LABELS[task.priority] });
            }
            prioBtn.addEventListener("click", (e) => this.showPriorityMenu(e, task));
          }
        }

        // 5. Date column (always flush-right when enabled)
        if (wantDate) {
          const meta = rail.createDiv({ cls: "pt-row-meta pt-prop-col-date" });
          renderDateChip(meta, true);
        }
      }
    }

    // Collapsible inline subtasks
    this.renderSubtaskList(content, task);
  }
}
