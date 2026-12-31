import {
  AbstractInputSuggest,
  App,
  DropdownComponent,
  Modal,
  Notice,
  PluginSettingTab,
  Setting,
  SettingDefinitionItem,
  TFile,
  TFolder,
  TextComponent,
} from "obsidian";
import type PureTasksPlugin from "./main";
import { AiProvider, DEFAULT_AI_MODELS } from "./types";
import { AiModelOption, isDesktopAiAvailable, listAvailableModels, testAiConnection } from "./ai";
import { CATALOG_FILENAME, addCatalogItem, ensureShoppingFolder } from "./shopping";
import { attachModalCornerResizer } from "./taskDetailModal";

function normalizeFolderPath(raw: string): string {
  return raw.trim().replace(/^\/+|\/+$/g, "");
}

class FolderSuggest extends AbstractInputSuggest<TFolder> {
  private onPick: (folderPath: string) => void;

  constructor(app: App, inputEl: HTMLInputElement, onPick: (folderPath: string) => void) {
    super(app, inputEl);
    this.onPick = onPick;
  }

  getSuggestions(query: string): TFolder[] {
    const q = query.trim().toLowerCase();
    const folders = this.app.vault
      .getAllLoadedFiles()
      .filter((f): f is TFolder => f instanceof TFolder && f.path !== "" && f.path !== "/");
    const matching = q
      ? folders.filter((f) => f.path.toLowerCase().includes(q))
      : folders;
    return matching.sort((a, b) => {
      if (q) {
        const aStarts = a.path.toLowerCase().startsWith(q) ? 0 : 1;
        const bStarts = b.path.toLowerCase().startsWith(q) ? 0 : 1;
        if (aStarts !== bStarts) return aStarts - bStarts;
      }
      return a.path.localeCompare(b.path);
    });
  }

  renderSuggestion(folder: TFolder, el: HTMLElement): void {
    el.setText(folder.path);
  }

  selectSuggestion(folder: TFolder): void {
    this.setValue(folder.path);
    this.onPick(folder.path);
    this.close();
  }
}

class ImportCatalogModal extends Modal {
  private plugin: PureTasksPlugin;
  private resizeCleanup: (() => void) | null = null;

  constructor(app: App, plugin: PureTasksPlugin) {
    super(app);
    this.plugin = plugin;
  }

  onOpen(): void {
    const { contentEl, modalEl } = this;
    contentEl.empty();
    modalEl.addClass("pt-modal", "pt-shopping-ai-modal");
    this.resizeCleanup = attachModalCornerResizer(modalEl, { minWidth: 440, minHeight: 320 });

    contentEl.createEl("h2", { text: "Import Pantry Staples" });
    contentEl.createEl("p", {
      cls: "pt-modal-sub",
      text: "Load a .txt file or paste items (one per line). Existing items and @Store assignments are preserved.",
    });

    const fileRow = contentEl.createDiv({ cls: "pt-shop-ai-presets" });
    const fileInput = fileRow.createEl("input", {
      attr: { type: "file", accept: ".txt,.md,text/plain" },
    });

    const deptInput = contentEl.createEl("input", {
      cls: "pt-shop-modal-input",
      attr: { type: "text", placeholder: "Target aisle/section (default: General)", value: "General" },
    });

    const textarea = contentEl.createEl("textarea", {
      cls: "pt-shop-ai-textarea",
      attr: { rows: "8", placeholder: "Milk\nOrganic Eggs\nAvocado\n..." },
    });

    fileInput.addEventListener("change", () => {
      const f = fileInput.files?.[0];
      if (!f) return;
      void f.text().then((txt) => {
        textarea.value = txt;
      });
    });

    const footer = contentEl.createDiv({ cls: "pt-modal-footer" });
    const cancelBtn = footer.createEl("button", { cls: "pt-btn", text: "Cancel", attr: { type: "button" } });
    cancelBtn.addEventListener("click", () => this.close());

    const importBtn = footer.createEl("button", {
      cls: "pt-btn pt-btn-primary",
      text: "Import Items",
      attr: { type: "button" },
    });
    importBtn.addEventListener("click", () => {
      void (async () => {
        const lines = textarea.value
          .split(/\r?\n/)
          .map((l) => l.replace(/^\s*-\s+(?:\[[ xX]\]\s+)?/, "").trim())
          .filter((l) => l.length > 0 && !l.startsWith("#"));
        if (lines.length === 0) {
          new Notice("No items found to import.", 0);
          return;
        }
        const folder =
          this.plugin.settings.shoppingFolder || `${this.plugin.settings.tasksFolder}/Shopping`;
        const dept = deptInput.value.trim() || "General";
        for (const line of lines) {
          await addCatalogItem(this.app, folder, line, dept, null);
        }
        this.close();
      })();
    });
  }

  onClose(): void {
    this.resizeCleanup?.();
    this.resizeCleanup = null;
    this.contentEl.empty();
  }
}

export class PureTasksSettingTab extends PluginSettingTab {
  plugin: PureTasksPlugin;
  private cachedModels: Partial<Record<AiProvider, AiModelOption[]>> = {};
  private modelFetchTimer: number | null = null;
  private folderInputs: Partial<Record<"templatesFolder" | "activeFolder" | "shoppingFolder", TextComponent>> = {};

  constructor(app: App, plugin: PureTasksPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  private applyTasksFolderChange(rawValue: string): void {
    const prevRoot = normalizeFolderPath(this.plugin.settings.tasksFolder || "Pure Tasks") || "Pure Tasks";
    const nextRoot = normalizeFolderPath(rawValue) || "Pure Tasks";
    this.plugin.settings.tasksFolder = nextRoot;

    const subfolders: Array<{
      key: "templatesFolder" | "activeFolder" | "shoppingFolder";
      leaf: string;
    }> = [
      { key: "templatesFolder", leaf: "Templates" },
      { key: "activeFolder", leaf: "Active" },
      { key: "shoppingFolder", leaf: "Shopping" },
    ];

    for (const sub of subfolders) {
      const current = normalizeFolderPath(this.plugin.settings[sub.key] || "");
      const currentLower = current.toLowerCase();
      const prevDefault = `${prevRoot}/${sub.leaf}`.toLowerCase();
      const factoryDefault = `Pure Tasks/${sub.leaf}`.toLowerCase();
      const nextDefault = `${nextRoot}/${sub.leaf}`;

      if (!current || currentLower === prevDefault || currentLower === factoryDefault) {
        this.plugin.settings[sub.key] = nextDefault;
        const input = this.folderInputs[sub.key];
        if (input) {
          input.setValue(nextDefault);
          input.setPlaceholder(nextDefault);
        }
      } else {
        this.folderInputs[sub.key]?.setPlaceholder(nextDefault);
      }
    }
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    if (key === "tasksFolder") {
      this.applyTasksFolderChange(String(value ?? ""));
    } else if (key === "templatesFolder") {
      const root = normalizeFolderPath(this.plugin.settings.tasksFolder || "Pure Tasks") || "Pure Tasks";
      this.plugin.settings.templatesFolder = normalizeFolderPath(String(value ?? "")) || `${root}/Templates`;
    } else if (key === "activeFolder") {
      const root = normalizeFolderPath(this.plugin.settings.tasksFolder || "Pure Tasks") || "Pure Tasks";
      this.plugin.settings.activeFolder = normalizeFolderPath(String(value ?? "")) || `${root}/Active`;
    } else if (key === "enableShoppingModule") {
      this.plugin.settings.enableShoppingModule = Boolean(value);
      await this.plugin.saveSettings();
      this.update();
      return;
    } else if (key === "enablePomodoroModule") {
      this.plugin.settings.enablePomodoroModule = Boolean(value);
      await this.plugin.saveSettings();
      this.update();
      return;
    } else if (key === "shoppingFolder") {
      const root = normalizeFolderPath(this.plugin.settings.tasksFolder || "Pure Tasks") || "Pure Tasks";
      this.plugin.settings.shoppingFolder = normalizeFolderPath(String(value ?? "")) || `${root}/Shopping`;
    } else if (key === "includeProjectTodoFolders") {
      this.plugin.settings.includeProjectTodoFolders = Boolean(value);
    } else if (key === "autoTitleCase") {
      this.plugin.settings.autoTitleCase = Boolean(value);
    } else if (key === "showTodayEmptyArt") {
      this.plugin.settings.showTodayEmptyArt = Boolean(value);
    } else if (key === "aiProvider") {
      const nextProvider = value as AiProvider;
      this.plugin.settings.aiProvider = nextProvider;
      this.plugin.settings.aiModel = DEFAULT_AI_MODELS[nextProvider];
      delete this.cachedModels[nextProvider];
      await this.plugin.saveSettings();
      this.update();
      return;
    }
    await this.plugin.saveSettings();
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    this.folderInputs = {};
    const currentRoot = normalizeFolderPath(this.plugin.settings.tasksFolder || "Pure Tasks") || "Pure Tasks";

    const items: SettingDefinitionItem[] = [
      {
        type: "group",
        heading: "Folders",
        items: [
          {
            name: "Tasks folder",
            desc: "Vault folder containing your task notes or project subfolders (Inbox, Home, Life, etc.). Changing this auto-fills default subfolders below.",
            render: (setting) => {
              setting.addText((text) => {
                const commit = (val: string) => {
                  this.applyTasksFolderChange(val);
                  void this.plugin.saveSettings();
                };
                text
                  .setPlaceholder("Pure Tasks")
                  .setValue(this.plugin.settings.tasksFolder || "Pure Tasks")
                  .onChange((value) => commit(value));
                new FolderSuggest(this.app, text.inputEl, (picked) => commit(picked));
              });
            },
          },
          {
            name: "Templates folder",
            desc: "Vault folder containing reusable checklist templates.",
            render: (setting) => {
              setting.addText((text) => {
                this.folderInputs.templatesFolder = text;
                const commit = (val: string) => {
                  const root = normalizeFolderPath(this.plugin.settings.tasksFolder || "Pure Tasks") || "Pure Tasks";
                  this.plugin.settings.templatesFolder = normalizeFolderPath(val) || `${root}/Templates`;
                  void this.plugin.saveSettings();
                };
                text
                  .setPlaceholder(`${currentRoot}/Templates`)
                  .setValue(this.plugin.settings.templatesFolder || `${currentRoot}/Templates`)
                  .onChange((value) => commit(value));
                new FolderSuggest(this.app, text.inputEl, (picked) => commit(picked));
              });
            },
          },
          {
            name: "Active checklists folder",
            desc: "Where newly spawned throwaway checklists live until discarded.",
            render: (setting) => {
              setting.addText((text) => {
                this.folderInputs.activeFolder = text;
                const commit = (val: string) => {
                  const root = normalizeFolderPath(this.plugin.settings.tasksFolder || "Pure Tasks") || "Pure Tasks";
                  this.plugin.settings.activeFolder = normalizeFolderPath(val) || `${root}/Active`;
                  void this.plugin.saveSettings();
                };
                text
                  .setPlaceholder(`${currentRoot}/Active`)
                  .setValue(this.plugin.settings.activeFolder || `${currentRoot}/Active`)
                  .onChange((value) => commit(value));
                new FolderSuggest(this.app, text.inputEl, (picked) => commit(picked));
              });
            },
          },
          {
            name: "Include project Todo folders",
            desc: "Also surface frontmatter task notes from any */Todo/*.md folder in this vault.",
            control: {
              type: "toggle",
              key: "includeProjectTodoFolders",
              defaultValue: false,
            },
          },
        ],
      },
      {
        type: "group",
        heading: "Behavior & Display",
        items: [
          {
            name: "Auto Title Case tasks, subtasks & headings",
            desc: "Automatically convert task titles, subtasks, and note headings to Title Case while leaving paragraphs as typed and preserving acronyms.",
            control: {
              type: "toggle",
              key: "autoTitleCase",
              defaultValue: true,
            },
          },
          {
            name: "Show Today completion artwork",
            desc: "Display a mountain illustration when all tasks for Today are completed.",
            control: {
              type: "toggle",
              key: "showTodayEmptyArt",
              defaultValue: true,
            },
          },
        ],
      },
      {
        type: "group",
        heading: "Modules",
        items: [
          {
            name: "Enable Pomodoro module",
            desc: "Show the floating Pomodoro timer, status bar countdown, and Focus analytics tiles on the Dashboard. Configure timer durations, faces, and colors from the gear icon inside the Pomodoro timer.",
            control: {
              type: "toggle",
              key: "enablePomodoroModule",
              defaultValue: true,
            },
          },
          {
            name: "Enable Shopping module",
            desc: "Show the Shopping view with per-store lists, Pantry catalog, and restock suggestions.",
            control: {
              type: "toggle",
              key: "enableShoppingModule",
              defaultValue: true,
            },
          },
          ...(this.plugin.settings.enableShoppingModule
            ? [
                {
                  name: "Shopping folder",
                  desc: "Vault folder containing per-store shopping lists and _Catalog.md.",
                  render: (setting: Setting) => {
                    setting.addText((text) => {
                      this.folderInputs.shoppingFolder = text;
                      const commit = (val: string) => {
                        const root = normalizeFolderPath(this.plugin.settings.tasksFolder || "Pure Tasks") || "Pure Tasks";
                        this.plugin.settings.shoppingFolder = normalizeFolderPath(val) || `${root}/Shopping`;
                        void this.plugin.saveSettings();
                      };
                      text
                        .setPlaceholder(`${currentRoot}/Shopping`)
                        .setValue(this.plugin.settings.shoppingFolder || `${currentRoot}/Shopping`)
                        .onChange((value) => commit(value));
                      new FolderSuggest(this.app, text.inputEl, (picked) => commit(picked));
                    });
                  },
                },
                {
                  name: "Pantry catalog",
                  desc: "Edit _Catalog.md (drives Plan Trip staples and @Store defaults) or import a .txt list.",
                  render: (setting: Setting) => {
                    setting
                      .addButton((btn) =>
                        btn
                          .setButtonText("Open Catalog")
                          .setCta()
                          .onClick(() => {
                            void (async () => {
                              const folder = await ensureShoppingFolder(
                                this.app,
                                this.plugin.settings.shoppingFolder || `${this.plugin.settings.tasksFolder}/Shopping`
                              );
                              const catPath = `${folder}/${CATALOG_FILENAME}`;
                              let file = this.app.vault.getAbstractFileByPath(catPath);
                              if (!(file instanceof TFile)) {
                                file = await this.app.vault.create(
                                  catPath,
                                  "## Produce\n- Apples\n- Bananas\n\n## Dairy & Eggs\n- Milk\n- Organic Eggs\n\n## Pantry\n- Bread\n"
                                );
                              }
                              if (file instanceof TFile) {
                                await this.app.workspace.getLeaf(false).openFile(file);
                              }
                            })();
                          })
                      )
                      .addButton((btn) =>
                        btn.setButtonText("Import List").onClick(() => {
                          new ImportCatalogModal(this.app, this.plugin).open();
                        })
                      );
                  },
                },
              ]
            : []),
        ],
      },
    ];

    if (isDesktopAiAvailable()) {
      const currentProvider: AiProvider = this.plugin.settings.aiProvider || "gemini";
      let modelDropdown: DropdownComponent | null = null;
      let modelSetting: Setting | null = null;

      const populateModelDropdown = (models: AiModelOption[], loading = false, errorMsg = "") => {
        if (!modelDropdown || !modelSetting) return;
        const selectEl = modelDropdown.selectEl;
        selectEl.empty();

        const savedModel = (this.plugin.settings.aiModel || "").trim() || DEFAULT_AI_MODELS[currentProvider];

        if (loading) {
          modelDropdown.addOption(savedModel, "Loading available models...");
          modelDropdown.setValue(savedModel);
          modelSetting.setDesc("Fetching live model list from your provider...");
          return;
        }

        if (errorMsg) {
          modelDropdown.addOption(savedModel, `${savedModel} (default)`);
          modelDropdown.setValue(savedModel);
          modelSetting.setDesc(`Could not load models: ${errorMsg}`);
          return;
        }

        if (models.length === 0) {
          modelDropdown.addOption(savedModel, `${savedModel} (default)`);
          modelDropdown.setValue(savedModel);
          modelSetting.setDesc("Enter your API key above to load live available models.");
          return;
        }

        const ids = new Set(models.map((m) => m.id));
        if (!ids.has(savedModel)) {
          modelDropdown.addOption(savedModel, `${savedModel} (current)`);
        }
        for (const m of models) {
          modelDropdown.addOption(m.id, m.label);
        }
        modelDropdown.setValue(savedModel);
        modelSetting.setDesc(`${models.length} models available for ${currentProvider}.`);
      };

      const fetchModelsForCurrentKey = async (force = false) => {
        const key = (this.plugin.settings.aiApiKey || "").trim();
        if (!key) {
          populateModelDropdown([]);
          return;
        }
        const cached = this.cachedModels[currentProvider];
        if (!force && cached && cached.length > 0) {
          populateModelDropdown(cached);
          return;
        }
        populateModelDropdown([], true);
        try {
          const models = await listAvailableModels(currentProvider, key);
          this.cachedModels[currentProvider] = models;
          if (models.length > 0 && !models.some((m) => m.id === this.plugin.settings.aiModel)) {
            this.plugin.settings.aiModel = models[0].id;
            await this.plugin.saveSettings();
          }
          populateModelDropdown(models);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          populateModelDropdown([], false, msg);
        }
      };

      items.push({
        type: "group",
        heading: "AI Power Features (Desktop Only)",
        items: [
          {
            name: "AI Provider",
            desc: "Choose which AI provider powers AI Quick Tasks, Task Assistant, Tag Suggestions, and AI Filters.",
            control: {
              type: "dropdown",
              key: "aiProvider",
              defaultValue: "gemini",
              options: {
                gemini: "Google Gemini",
                openai: "OpenAI",
                anthropic: "Anthropic Claude",
              },
            },
          },
          {
            name: "API Key",
            desc: "Stored locally in this plugin's settings. Paste a key to load available models and unlock AI buttons.",
            render: (setting) => {
              setting.addText((text) => {
                text.inputEl.type = "password";
                text.inputEl.autocomplete = "off";
                text
                  .setPlaceholder("Paste your API key...")
                  .setValue(this.plugin.settings.aiApiKey || "")
                  .onChange((value) => {
                    void (async () => {
                      this.plugin.settings.aiApiKey = value.trim();
                      delete this.cachedModels[currentProvider];
                      await this.plugin.saveSettings();

                      if (this.modelFetchTimer !== null) {
                        window.clearTimeout(this.modelFetchTimer);
                      }
                      if (!this.plugin.settings.aiApiKey) {
                        populateModelDropdown([]);
                      } else {
                        this.modelFetchTimer = window.setTimeout(() => {
                          void fetchModelsForCurrentKey(true);
                        }, 600);
                      }
                    })();
                  });
              });
            },
          },
          {
            name: "Model",
            desc: "Available models will load automatically after entering your API key.",
            render: (setting) => {
              modelSetting = setting;
              setting
                .addDropdown((dd) => {
                  modelDropdown = dd;
                  dd.onChange((value) => {
                    if (!value) return;
                    void (async () => {
                      this.plugin.settings.aiModel = value;
                      await this.plugin.saveSettings();
                    })();
                  });
                })
                .addExtraButton((btn) =>
                  btn
                    .setIcon("refresh-cw")
                    .setTooltip("Refresh available models")
                    .onClick(() => {
                      void fetchModelsForCurrentKey(true);
                    })
                );

              if ((this.plugin.settings.aiApiKey || "").trim()) {
                void fetchModelsForCurrentKey(false);
              } else {
                populateModelDropdown([]);
              }
            },
          },
          {
            name: "Test connection",
            desc: "Verify your provider, model, and API key.",
            render: (setting) => {
              const statusEl = setting.descEl.createDiv({ cls: "pt-ai-test-status" });
              setting.addButton((btn) =>
                btn
                  .setButtonText("Test API Key")
                  .setCta()
                  .onClick(() => {
                    void (async () => {
                      if (!this.plugin.settings.aiApiKey?.trim()) {
                        statusEl.setText("Enter an API key first.");
                        statusEl.removeClass("is-ok");
                        statusEl.addClass("is-err");
                        return;
                      }
                      btn.setDisabled(true);
                      btn.setButtonText("Testing...");
                      statusEl.setText("Contacting provider...");
                      statusEl.removeClass("is-ok", "is-err");
                      const res = await testAiConnection(this.plugin.settings);
                      btn.setDisabled(false);
                      btn.setButtonText("Test API Key");
                      statusEl.setText(res.message);
                      statusEl.toggleClass("is-ok", res.ok);
                      statusEl.toggleClass("is-err", !res.ok);
                      if (!res.ok) new Notice(`AI test failed: ${res.message}`, 0);
                    })();
                  })
              );
            },
          },
        ],
      });
    }

    return items;
  }
}
