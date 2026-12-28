import { MarkdownView, Menu, Plugin, TFile, TFolder, WorkspaceLeaf, setIcon } from "obsidian";
import { DEFAULT_POMODORO_SETTINGS, DEFAULT_SETTINGS, PickerPreferences, PomodoroFaceId, PomodoroSettings, PureTasksSettings, WheelPaletteId } from "./types";
import { PureTasksView, VIEW_TYPE_PURE_TASKS, setNativeStatusBarHidden } from "./view";
import { PureTasksSettingTab } from "./settings";
import { QuickAddModal } from "./quickAddModal";
import { loadVaultData, migrateTypeToSectionFrontmatter, recordSubtaskCompletionChanges, toggleTaskComplete } from "./parser";
import { formatPomodoroTime, PomodoroEngine } from "./pomodoroEngine";
import { openPomodoroPopover } from "./pomodoroView";

export default class PureTasksPlugin extends Plugin {
  settings: PureTasksSettings = DEFAULT_SETTINGS;
  pomodoro!: PomodoroEngine;
  private refreshTimer: number | null = null;
  private pomodoroStatusBarEl: HTMLElement | null = null;
  private pomodoroStatusUnsub: (() => void) | null = null;
  private activePomodoroPopoverCleanup: (() => void) | null = null;
  private activePomodoroPopoverTrigger: HTMLElement | null = null;

  async onload(): Promise<void> {
    await this.loadSettings();

    this.pomodoro = new PomodoroEngine({
      getSettings: () => this.settings.pomodoro,
      getLog: () => this.settings.pomodoroLog,
      onLogSession: async (entry) => {
        this.settings.pomodoroLog = [...(this.settings.pomodoroLog || []), entry];
        await this.saveData(this.settings);
        this.refreshOpenViews();
      },
    });

    this.registerView(VIEW_TYPE_PURE_TASKS, (leaf) => new PureTasksView(leaf, this));

    this.addRibbonIcon("check-circle-2", "Open Pure Tasks", () => {
      void this.activateView();
    });

    this.addCommand({
      id: "open",
      name: "Open view",
      callback: () => {
        void this.activateView();
      },
    });

    this.addCommand({
      id: "quick-add",
      name: "Quick add task",
      callback: () => new QuickAddModal(this.app, this).open(),
    });

    this.addCommand({
      id: "search",
      name: "Search & jump",
      callback: () => {
        void (async () => {
          await this.activateView();
          const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_PURE_TASKS)[0];
          if (leaf?.view instanceof PureTasksView) {
            leaf.view.openSearchModal();
          }
        })();
      },
    });

    this.addCommand({
      id: "random-picker",
      name: "Pick a random task",
      callback: () => {
        void (async () => {
          await this.activateView();
          const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_PURE_TASKS)[0];
          if (leaf?.view instanceof PureTasksView) {
            leaf.view.openRandomPickerModal();
          }
        })();
      },
    });

    this.addCommand({
      id: "toggle-focus-mode",
      name: "Toggle immersive focus mode",
      callback: () => {
        const view = this.app.workspace.getActiveViewOfType(PureTasksView);
        if (view) view.toggleImmersiveMode();
      },
    });

    this.addCommand({
      id: "toggle-pomodoro",
      name: "Toggle Pomodoro timer",
      callback: () => {
        this.pomodoro.toggle();
      },
    });

    this.addCommand({
      id: "open-pomodoro-popover",
      name: "Open Pomodoro timer",
      callback: () => {
        this.togglePomodoroPopover(this.pomodoroStatusBarEl, window.innerWidth - 180, 56);
      },
    });

    this.setupPomodoroStatusBar();

    this.addSettingTab(new PureTasksSettingTab(this.app, this));

    // Auto-refresh open Pure Tasks views whenever vault files change
    const scheduleRefresh = () => {
      if (this.refreshTimer) window.clearTimeout(this.refreshTimer);
      this.refreshTimer = window.setTimeout(() => {
        this.refreshOpenViews();
      }, 250);
    };

    this.registerEvent(this.app.vault.on("modify", scheduleRefresh));
    this.registerEvent(this.app.vault.on("create", scheduleRefresh));
    this.registerEvent(this.app.vault.on("delete", scheduleRefresh));
    this.registerEvent(this.app.vault.on("rename", scheduleRefresh));

    // Add one-click "Open in Pure Tasks" header action on Markdown views
    const attachMdBtns = () => this.attachMarkdownHeaderButtons();
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        if (!leaf || !(leaf.view instanceof PureTasksView)) {
          if (document.body.hasClass("pt-immersive-mode")) {
            document.body.removeClass("pt-immersive-mode");
            setNativeStatusBarHidden(false);
          }
        }
        attachMdBtns();
      })
    );
    this.registerEvent(this.app.workspace.on("file-open", attachMdBtns));
    this.registerEvent(this.app.workspace.on("layout-change", attachMdBtns));
    this.app.workspace.onLayoutReady(() => {
      attachMdBtns();
      if (!this.settings.migratedTypeToSection) {
        void (async () => {
          try {
            await migrateTypeToSectionFrontmatter(this.app, this.settings);
            this.settings.migratedTypeToSection = true;
            await this.saveSettings();
            this.refreshOpenViews();
          } catch {
            // Non-fatal: will retry on next startup
          }
        })();
      }
    });
  }

  private attachMarkdownHeaderButtons(): void {
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (!(leaf.view instanceof MarkdownView)) return;
      const view = leaf.view;
      const existing = view.containerEl.querySelector(".pure-tasks-switch-action");
      if (existing) return;
      const btn = view.addAction("check-circle-2", "Open in Pure Tasks", (evt) => {
        if (view.file) {
          void this.handleOpenFileInPureTasks(view.file, evt);
        }
      });
      btn.addClass("pure-tasks-switch-action");
    });
  }

  public async recordExternalTaskCompletions(
    file: TFile,
    changes: Array<{ title: string; completed: boolean }>
  ): Promise<void> {
    const mutated = await recordSubtaskCompletionChanges(
      this.app,
      this.settings.tasksFolder,
      file,
      changes
    );
    if (mutated) {
      this.refreshOpenViews();
    }
  }

  public async handleOpenFileInPureTasks(file: TFile, evt?: MouseEvent): Promise<void> {
    const tasksRoot = this.settings.tasksFolder.replace(/\/+$/, "");
    const inTasksFolder = file.path.startsWith(`${tasksRoot}/`);
    const cache = this.app.metadataCache.getFileCache(file);
    const fm: Record<string, unknown> | undefined = cache?.frontmatter;
    const isExternalTracked = Boolean(fm && (fm["pure-task"] === true || fm["pure_task"] === true));

    if (inTasksFolder || isExternalTracked) {
      await this.openFileInPureTasksView(file.path);
      return;
    }

    // External note (e.g., Books/ or Resources/): offer Track in Place vs Move to Pure Tasks
    const menu = new Menu();
    menu.addItem((item) =>
      item
        .setTitle("Track in Place (External)")
        .setIcon("link")
        .onClick(() => {
          void (async () => {
            await this.app.fileManager.processFrontMatter(file, (frontmatter: Record<string, unknown>) => {
              frontmatter["pure-task"] = true;
              if (!frontmatter.status) frontmatter.status = "Todo";
            });
            await this.openFileInPureTasksView(file.path);
          })();
        })
    );

    // Discover Pure Tasks project folders for "Move to Pure Tasks"
    const projectFolders: TFolder[] = [];
    const rootAbstract = this.app.vault.getAbstractFileByPath(tasksRoot);
    const skipNames = new Set(["templates", "active", "shopping"]);
    if (rootAbstract instanceof TFolder) {
      for (const child of rootAbstract.children) {
        if (child instanceof TFolder && !skipNames.has(child.name.toLowerCase())) {
          projectFolders.push(child);
        }
      }
      projectFolders.sort((a, b) => {
        if (a.name.toLowerCase() === "inbox") return -1;
        if (b.name.toLowerCase() === "inbox") return 1;
        return a.name.localeCompare(b.name);
      });
    }

    if (projectFolders.length > 0) {
      menu.addSeparator();
      for (const folder of projectFolders) {
        menu.addItem((item) =>
          item
            .setTitle(`Move to ${folder.name}`)
            .setIcon(folder.name.toLowerCase() === "inbox" ? "inbox" : "folder-input")
            .onClick(() => {
              void (async () => {
                let targetPath = `${folder.path}/${file.name}`;
                let idx = 2;
                while (this.app.vault.getAbstractFileByPath(targetPath)) {
                  targetPath = `${folder.path}/${file.basename} ${idx++}.md`;
                }
                await this.app.fileManager.processFrontMatter(
                  file,
                  (frontmatter: Record<string, unknown>) => {
                    if (!frontmatter.status) frontmatter.status = "Todo";
                  }
                );
                await this.app.fileManager.renameFile(file, targetPath);
                await this.openFileInPureTasksView(targetPath);
              })();
            })
        );
      }
    }

    if (evt) {
      menu.showAtMouseEvent(evt);
    } else {
      menu.showAtPosition({ x: Math.round(window.innerWidth / 2), y: 120 });
    }
  }

  private async openFileInPureTasksView(filePath: string): Promise<void> {
    await this.activateView();
    const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_PURE_TASKS)[0];
    if (leaf?.view instanceof PureTasksView) {
      await leaf.view.openTaskByPath(filePath);
    }
  }

  private setupPomodoroStatusBar(): void {
    const el = this.addStatusBarItem();
    el.addClass("pt-pomo-statusbar");
    this.pomodoroStatusBarEl = el;

    const ico = el.createSpan({ cls: "pt-pomo-sb-ico" });
    setIcon(ico, "timer");
    const txt = el.createSpan({ cls: "pt-pomo-sb-time" });

    const updateBar = () => {
      const enabled = this.settings.enablePomodoroModule !== false;
      el.toggleClass("is-hidden", !enabled);
      if (!enabled) return;
      const snap = this.pomodoro.getSnapshot();
      el.toggleClass("is-running", snap.status === "running");
      el.toggleClass("is-break", snap.phase === "shortBreak");
      el.toggleClass("is-long-break", snap.phase === "longBreak");
      el.setCssProps({
        "--pt-pomo-focus": snap.settings.focusColor || DEFAULT_POMODORO_SETTINGS.focusColor,
        "--pt-pomo-break": snap.settings.breakColor || DEFAULT_POMODORO_SETTINGS.breakColor,
        "--pt-pomo-long-break":
          snap.settings.longBreakColor || DEFAULT_POMODORO_SETTINGS.longBreakColor,
      });
      txt.setText(formatPomodoroTime(snap.remainingSec));
      const label =
        snap.target.kind === "task"
          ? `${snap.target.title} (${formatPomodoroTime(snap.remainingSec)})`
          : `Pomodoro (${formatPomodoroTime(snap.remainingSec)})`;
      el.setAttr("aria-label", label);
      el.setAttr("title", label);
    };

    el.addEventListener("click", (e) => {
      e.stopPropagation();
      this.togglePomodoroPopover(el, e.clientX, e.clientY);
    });

    this.pomodoroStatusUnsub = this.pomodoro.subscribe(() => updateBar());
    updateBar();
  }

  public togglePomodoroPopover(
    triggerEl: HTMLElement | null,
    clientX: number,
    clientY: number,
    initOpts?: { initialMode?: "timer" | "tasks"; initialTaskFilter?: "today" | "all" | "random" }
  ): void {
    if (this.activePomodoroPopoverCleanup) {
      const sameTrigger = Boolean(triggerEl && this.activePomodoroPopoverTrigger === triggerEl);
      this.activePomodoroPopoverCleanup();
      this.activePomodoroPopoverCleanup = null;
      this.activePomodoroPopoverTrigger = null;
      if (sameTrigger) return;
    }

    const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_PURE_TASKS)[0];
    const openView = leaf?.view instanceof PureTasksView ? leaf.view : null;
    let cachedTasks = openView ? openView.getLoadedTasks() : [];
    let cachedProjects = openView ? openView.getLoadedProjects() : [];

    if (!openView) {
      void loadVaultData(this.app, this.settings).then((data) => {
        cachedTasks = data.tasks;
        cachedProjects = data.projects;
      });
    }

    this.activePomodoroPopoverTrigger = triggerEl;
    this.activePomodoroPopoverCleanup = openPomodoroPopover({
      app: this.app,
      engine: this.pomodoro,
      triggerEl,
      clientX,
      clientY,
      initialMode: initOpts?.initialMode,
      initialTaskFilter: initOpts?.initialTaskFilter,
      getTasks: () => (openView ? openView.getLoadedTasks() : cachedTasks),
      getProjects: () => (openView ? openView.getLoadedProjects() : cachedProjects),
      getWheelPalette: () => this.settings.wheelPalette || "decide",
      onChangeWheelPalette: (palette: WheelPaletteId) => {
        this.settings.wheelPalette = palette;
        void this.saveData(this.settings);
      },
      getPickerPrefs: () => this.settings.pickerPrefs,
      onSavePickerPrefs: (prefs: PickerPreferences) => {
        this.settings.pickerPrefs = prefs;
        void this.saveData(this.settings);
      },
      onOpenTask: (task) => {
        if (openView) {
          openView.openTaskFromPopover(task);
        } else {
          void this.app.workspace.openLinkText(task.filePath, "", false);
        }
      },
      onToggleTaskComplete: async (task) => {
        await toggleTaskComplete(this.app, task, this.settings.tasksFolder);
        this.refreshOpenViews();
      },
      onOpenDashboard: () => {
        void this.openDashboardFocusSection();
      },
      onOpenSettings: () => {
        this.openPomodoroSettings();
      },
      onUpdateSettings: (patch: Partial<PomodoroSettings>) => {
        this.settings.pomodoro = { ...this.settings.pomodoro, ...patch };
        void this.saveSettings();
      },
      onChangeFace: (face: PomodoroFaceId) => {
        this.settings.pomodoro.timerFace = face;
        void this.saveSettings();
      },
      onClose: () => {
        this.activePomodoroPopoverCleanup = null;
        this.activePomodoroPopoverTrigger = null;
      },
    });
  }

  public async openDashboardFocusSection(): Promise<void> {
    await this.activateView();
    const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_PURE_TASKS)[0];
    if (leaf?.view instanceof PureTasksView) {
      leaf.view.openDashboardView(true);
    }
  }

  public openPomodoroSettings(): void {
    const settingMgr = (
      this.app as unknown as {
        setting?: { open?: () => void; openTabById?: (id: string) => void };
      }
    ).setting;
    settingMgr?.open?.();
    settingMgr?.openTabById?.(this.manifest.id);
  }

  onunload(): void {
    if (document.body.hasClass("pt-immersive-mode")) {
      document.body.removeClass("pt-immersive-mode");
      setNativeStatusBarHidden(false);
    }
    if (this.refreshTimer) window.clearTimeout(this.refreshTimer);
    this.activePomodoroPopoverCleanup?.();
    this.activePomodoroPopoverCleanup = null;
    this.pomodoroStatusUnsub?.();
    this.pomodoroStatusUnsub = null;
    this.pomodoro?.destroy();
  }

  async activateView(): Promise<void> {
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(VIEW_TYPE_PURE_TASKS)[0] ?? null;
    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      await leaf.setViewState({ type: VIEW_TYPE_PURE_TASKS, active: true });
    }
    await workspace.revealLeaf(leaf);
  }

  refreshOpenViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_PURE_TASKS)) {
      const view = leaf.view;
      if (view instanceof PureTasksView) {
        void view.refresh();
      }
    }
  }

  async loadSettings(): Promise<void> {
    const saved = (await this.loadData()) as Partial<PureTasksSettings> | null;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, saved ?? {});
    this.settings.priorityColors = Object.assign(
      {},
      DEFAULT_SETTINGS.priorityColors,
      saved?.priorityColors ?? {}
    );
    this.settings.dateColors = Object.assign(
      {},
      DEFAULT_SETTINGS.dateColors,
      saved?.dateColors ?? {}
    );
    this.settings.surfaces = Object.assign(
      {},
      DEFAULT_SETTINGS.surfaces,
      saved?.surfaces ?? {}
    );
    this.settings.pomodoro = Object.assign(
      {},
      DEFAULT_POMODORO_SETTINGS,
      saved?.pomodoro ?? {}
    );
    if (!Array.isArray(saved?.pomodoroLog)) {
      this.settings.pomodoroLog = [];
    }
    if (!saved?.wheelPalette || (saved.wheelPalette as string) === "vibrant") {
      this.settings.wheelPalette = "decide";
    }
    if (!Array.isArray(saved?.savedFilters)) {
      this.settings.savedFilters = DEFAULT_SETTINGS.savedFilters.map((f) => ({
        ...f,
        rules: f.rules.map((r) => ({ ...r })),
      }));
    }
    if (!Array.isArray(saved?.favoriteTags)) {
      this.settings.favoriteTags = [];
    }
    if (!Array.isArray(saved?.favoriteProjects)) {
      this.settings.favoriteProjects = [];
    }
    if (!this.settings.viewSettings || typeof this.settings.viewSettings !== "object") {
      this.settings.viewSettings = {};
    }
    if (saved && !saved.visiblePropertiesMigrated) {
      const merged = new Set(Array.isArray(saved.visibleProperties) ? saved.visibleProperties : []);
      merged.add("date");
      merged.add("subtasks");
      this.settings.visibleProperties = Array.from(merged);
      this.settings.visiblePropertiesMigrated = true;
    }
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.pomodoro?.syncSettings();
    this.refreshOpenViews();
  }

  async saveSettingsQuiet(): Promise<void> {
    await this.saveData(this.settings);
  }
}
