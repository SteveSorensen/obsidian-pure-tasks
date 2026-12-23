import { Plugin, WorkspaceLeaf } from "obsidian";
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
    this.refreshOpenViews();
  }
}
