import { Notice, Platform, Plugin, WorkspaceLeaf } from "obsidian";
import { DEFAULT_SETTINGS, PureTasksSettings } from "./types";
import { PureTasksView, VIEW_TYPE_PURE_TASKS } from "./view";
import { PureTasksSettingTab } from "./settings";
import { QuickAddModal } from "./quickAddModal";

export default class PureTasksPlugin extends Plugin {
  settings: PureTasksSettings = DEFAULT_SETTINGS;
  private refreshTimer: number | null = null;

  async onload(): Promise<void> {
    await this.loadSettings();

    this.registerView(VIEW_TYPE_PURE_TASKS, (leaf) => new PureTasksView(leaf, this));

    this.addRibbonIcon("check-circle-2", "Open Pure Tasks", () => {
      this.activateView();
    });

    this.addCommand({
      id: "open-pure-tasks",
      name: "Open Pure Tasks",
      callback: () => this.activateView(),
    });

    this.addCommand({
      id: "pure-tasks-quick-add",
      name: "Quick Add Task",
      callback: () => new QuickAddModal(this.app, this).open(),
    });

    if (Platform.isDesktopApp) {
      this.addCommand({
        id: "sync-today-to-reminders",
        name: "Sync Today to Apple Reminders",
        callback: () => this.runRemindersSync(),
      });
    }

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
  }

  onunload(): void {
    if (this.refreshTimer) window.clearTimeout(this.refreshTimer);
  }

  async activateView(): Promise<void> {
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(VIEW_TYPE_PURE_TASKS)[0] ?? null;
    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      await leaf.setViewState({ type: VIEW_TYPE_PURE_TASKS, active: true });
    }
    workspace.revealLeaf(leaf);
  }

  refreshOpenViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_PURE_TASKS)) {
      const view = leaf.view;
      if (view instanceof PureTasksView) {
        view.refresh();
      }
    }
  }

  runRemindersSync(): void {
    if (!Platform.isDesktopApp) {
      new Notice("Apple Reminders sync runs on macOS desktop.");
      return;
    }
    const scriptPath = this.settings.remindersSyncScript;
    if (!scriptPath) {
      new Notice("Set the Apple Reminders sync script path in Pure Tasks settings.");
      return;
    }
    try {
      // Dynamic require keeps mobile bundle completely free of Node imports
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { execFile } = (window as unknown as { require: NodeRequire }).require("child_process");
      const adapter = this.app.vault.adapter as unknown as { getBasePath?: () => string };
      const vaultPath = adapter.getBasePath ? adapter.getBasePath() : "";
      new Notice("Syncing Today with Apple Reminders...");
      execFile(
        "/usr/bin/python3",
        [scriptPath, "--vault", vaultPath, "--list", this.settings.remindersListName],
        { timeout: 30000 },
        (err: Error | null, stdout: string, stderr: string) => {
          if (err) {
            new Notice(`Reminders sync failed: ${stderr || err.message}`, 6000);
          } else {
            const summary = stdout.trim().split("\n").pop() || "Sync complete.";
            new Notice(summary, 4000);
            this.refreshOpenViews();
          }
        }
      );
    } catch (e) {
      new Notice(`Sync error: ${String(e)}`);
    }
  }

  async loadSettings(): Promise<void> {
    const saved = await this.loadData();
    this.settings = Object.assign({}, DEFAULT_SETTINGS, saved);
    this.settings.priorityColors = Object.assign(
      {},
      DEFAULT_SETTINGS.priorityColors,
      saved?.priorityColors || {}
    );
    this.settings.dateColors = Object.assign(
      {},
      DEFAULT_SETTINGS.dateColors,
      saved?.dateColors || {}
    );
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
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.refreshOpenViews();
  }
}
