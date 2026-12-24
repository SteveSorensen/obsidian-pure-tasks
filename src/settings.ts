import { App, DropdownComponent, Modal, Notice, PluginSettingTab, Setting, SettingDefinitionItem, TFile } from "obsidian";
import type PureTasksPlugin from "./main";
import { AiProvider, DEFAULT_AI_MODELS, DEFAULT_POMODORO_SETTINGS, POMODORO_FACE_OPTIONS, PomodoroFaceId } from "./types";
import { AiModelOption, isDesktopAiAvailable, listAvailableModels, testAiConnection } from "./ai";
import { CATALOG_FILENAME, addCatalogItem, ensureShoppingFolder } from "./shopping";
import { attachModalCornerResizer } from "./taskDetailModal";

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
        let added = 0;
        for (const line of lines) {
          const ok = await addCatalogItem(this.app, folder, line, dept, null);
          if (ok) added++;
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

  constructor(app: App, plugin: PureTasksPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    if (key === "tasksFolder") {
      this.plugin.settings.tasksFolder = String(value ?? "").trim() || "Pure Tasks";
    } else if (key === "templatesFolder") {
      this.plugin.settings.templatesFolder = String(value ?? "").trim() || "Pure Tasks/Templates";
    } else if (key === "activeFolder") {
      this.plugin.settings.activeFolder = String(value ?? "").trim() || "Pure Tasks/Active";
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
    } else if (key === "pomoWorkMinutes") {
      const n = Math.max(1, Math.min(180, Math.round(Number(value) || DEFAULT_POMODORO_SETTINGS.workMinutes)));
      this.plugin.settings.pomodoro.workMinutes = n;
    } else if (key === "pomoShortBreakMinutes") {
      const n = Math.max(1, Math.min(60, Math.round(Number(value) || DEFAULT_POMODORO_SETTINGS.shortBreakMinutes)));
      this.plugin.settings.pomodoro.shortBreakMinutes = n;
    } else if (key === "pomoLongBreakMinutes") {
      const n = Math.max(1, Math.min(90, Math.round(Number(value) || DEFAULT_POMODORO_SETTINGS.longBreakMinutes)));
      this.plugin.settings.pomodoro.longBreakMinutes = n;
    } else if (key === "pomoIntervalsBeforeLongBreak") {
      const n = Math.max(1, Math.min(12, Math.round(Number(value) || DEFAULT_POMODORO_SETTINGS.intervalsBeforeLongBreak)));
      this.plugin.settings.pomodoro.intervalsBeforeLongBreak = n;
    } else if (key === "pomoDailyGoal") {
      const n = Math.max(1, Math.min(40, Math.round(Number(value) || DEFAULT_POMODORO_SETTINGS.dailyGoal)));
      this.plugin.settings.pomodoro.dailyGoal = n;
    } else if (key === "pomoAutoStartBreak") {
      this.plugin.settings.pomodoro.autoStartBreak = Boolean(value);
    } else if (key === "pomoAutoStartWork") {
      this.plugin.settings.pomodoro.autoStartWork = Boolean(value);
    } else if (key === "pomoSoundEnabled") {
      this.plugin.settings.pomodoro.soundEnabled = Boolean(value);
    } else if (key === "shoppingFolder") {
      this.plugin.settings.shoppingFolder = String(value ?? "").trim() || "Pure Tasks/Shopping";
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
    const items: SettingDefinitionItem[] = [
      {
        name: "Tasks folder",
        desc: "Vault folder containing your project task lists (Inbox, Home, Life, etc.).",
        control: {
          type: "text",
          key: "tasksFolder",
          defaultValue: "Pure Tasks",
        },
      },
      {
        name: "Templates folder",
        desc: "Vault folder containing reusable checklist templates.",
        control: {
          type: "text",
          key: "templatesFolder",
          defaultValue: "Pure Tasks/Templates",
        },
      },
      {
        name: "Active checklists folder",
        desc: "Where newly spawned throwaway checklists live until discarded.",
        control: {
          type: "text",
          key: "activeFolder",
          defaultValue: "Pure Tasks/Active",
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
      {
        name: "Enable Pomodoro module",
        desc: "Show the floating Pomodoro timer, status bar countdown, and Focus analytics tiles on the Dashboard.",
        control: {
          type: "toggle",
          key: "enablePomodoroModule",
          defaultValue: true,
        },
      },
      ...(this.plugin.settings.enablePomodoroModule
        ? [
            {
              type: "group" as const,
              heading: "Pomodoro",
              items: [
                {
                  name: "Timer face",
                  desc: "Choose the visual dial style for the Pomodoro timer (adapts to light & dark modes).",
                  render: (setting: Setting) => {
                    setting.addDropdown((dd) => {
                      for (const f of POMODORO_FACE_OPTIONS) {
                        dd.addOption(f.id, f.label);
                      }
                      dd.setValue(
                        this.plugin.settings.pomodoro.timerFace ||
                          DEFAULT_POMODORO_SETTINGS.timerFace
                      );
                      dd.onChange((val) => {
                        this.plugin.settings.pomodoro.timerFace = val as PomodoroFaceId;
                        void this.plugin.saveSettings();
                      });
                    });
                  },
                },
                {
                  name: "Focus interval (minutes)",
              desc: "Length of each focus session.",
              render: (setting: Setting) => {
                setting.addText((text) =>
                  text
                    .setValue(String(this.plugin.settings.pomodoro.workMinutes))
                    .onChange((val) => {
                      const n = Math.round(Number(val));
                      if (Number.isFinite(n) && n >= 1 && n <= 180) {
                        this.plugin.settings.pomodoro.workMinutes = n;
                        void this.plugin.saveSettings();
                      }
                    })
                );
              },
            },
            {
              name: "Short break (minutes)",
              desc: "Length of each short break between focus intervals.",
              render: (setting: Setting) => {
                setting.addText((text) =>
                  text
                    .setValue(String(this.plugin.settings.pomodoro.shortBreakMinutes))
                    .onChange((val) => {
                      const n = Math.round(Number(val));
                      if (Number.isFinite(n) && n >= 1 && n <= 60) {
                        this.plugin.settings.pomodoro.shortBreakMinutes = n;
                        void this.plugin.saveSettings();
                      }
                    })
                );
              },
            },
            {
              name: "Long break (minutes)",
              desc: "Length of the longer recovery break after a full cycle.",
              render: (setting: Setting) => {
                setting.addText((text) =>
                  text
                    .setValue(String(this.plugin.settings.pomodoro.longBreakMinutes))
                    .onChange((val) => {
                      const n = Math.round(Number(val));
                      if (Number.isFinite(n) && n >= 1 && n <= 90) {
                        this.plugin.settings.pomodoro.longBreakMinutes = n;
                        void this.plugin.saveSettings();
                      }
                    })
                );
              },
            },
            {
              name: "Intervals before long break",
              desc: "Number of completed focus intervals before triggering a long break.",
              render: (setting: Setting) => {
                setting.addText((text) =>
                  text
                    .setValue(String(this.plugin.settings.pomodoro.intervalsBeforeLongBreak))
                    .onChange((val) => {
                      const n = Math.round(Number(val));
                      if (Number.isFinite(n) && n >= 1 && n <= 12) {
                        this.plugin.settings.pomodoro.intervalsBeforeLongBreak = n;
                        void this.plugin.saveSettings();
                      }
                    })
                );
              },
            },
            {
              name: "Daily interval goal",
              desc: "Target focus intervals per day (shown as Today 3/10 and dashed line on Reports).",
              render: (setting: Setting) => {
                setting.addText((text) =>
                  text
                    .setValue(String(this.plugin.settings.pomodoro.dailyGoal))
                    .onChange((val) => {
                      const n = Math.round(Number(val));
                      if (Number.isFinite(n) && n >= 1 && n <= 40) {
                        this.plugin.settings.pomodoro.dailyGoal = n;
                        void this.plugin.saveSettings();
                      }
                    })
                );
              },
            },
            {
              name: "Auto-start breaks",
              desc: "Automatically start the break timer when a focus interval completes.",
              render: (setting: Setting) => {
                setting.addToggle((tog) =>
                  tog
                    .setValue(Boolean(this.plugin.settings.pomodoro.autoStartBreak))
                    .onChange((val) => {
                      this.plugin.settings.pomodoro.autoStartBreak = val;
                      void this.plugin.saveSettings();
                    })
                );
              },
            },
            {
              name: "Auto-start next focus interval",
              desc: "Automatically start the next focus interval when a break finishes.",
              render: (setting: Setting) => {
                setting.addToggle((tog) =>
                  tog
                    .setValue(Boolean(this.plugin.settings.pomodoro.autoStartWork))
                    .onChange((val) => {
                      this.plugin.settings.pomodoro.autoStartWork = val;
                      void this.plugin.saveSettings();
                    })
                );
              },
            },
            {
              name: "Play gentle chime on completion",
              desc: "Play a soft two-note harmonic bell when an interval or break finishes.",
              render: (setting: Setting) => {
                setting.addToggle((tog) =>
                  tog
                    .setValue(Boolean(this.plugin.settings.pomodoro.soundEnabled))
                    .onChange((val) => {
                      this.plugin.settings.pomodoro.soundEnabled = val;
                      void this.plugin.saveSettings();
                    })
                );
              },
            },
            {
              name: "Focus timer color",
              desc: "Accent color for the focus countdown ring, active indicators, and goal line.",
              render: (setting: Setting) => {
                setting
                  .addColorPicker((picker) =>
                    picker
                      .setValue(
                        this.plugin.settings.pomodoro.focusColor ||
                          DEFAULT_POMODORO_SETTINGS.focusColor
                      )
                      .onChange((val) => {
                        this.plugin.settings.pomodoro.focusColor = val;
                        void this.plugin.saveSettings();
                      })
                  )
                  .addExtraButton((btn) =>
                    btn
                      .setIcon("rotate-ccw")
                      .setTooltip("Reset to default coral")
                      .onClick(() => {
                        this.plugin.settings.pomodoro.focusColor =
                          DEFAULT_POMODORO_SETTINGS.focusColor;
                        void this.plugin.saveSettings();
                        this.update();
                      })
                  );
              },
            },
            {
              name: "Short break & reports color",
              desc: "Accent color for short breaks, report KPIs, and bar charts.",
              render: (setting: Setting) => {
                setting
                  .addColorPicker((picker) =>
                    picker
                      .setValue(
                        this.plugin.settings.pomodoro.breakColor ||
                          DEFAULT_POMODORO_SETTINGS.breakColor
                      )
                      .onChange((val) => {
                        this.plugin.settings.pomodoro.breakColor = val;
                        void this.plugin.saveSettings();
                      })
                  )
                  .addExtraButton((btn) =>
                    btn
                      .setIcon("rotate-ccw")
                      .setTooltip("Reset to default emerald")
                      .onClick(() => {
                        this.plugin.settings.pomodoro.breakColor =
                          DEFAULT_POMODORO_SETTINGS.breakColor;
                        void this.plugin.saveSettings();
                        this.update();
                      })
                  );
              },
            },
            {
              name: "Long break color",
              desc: "Accent color for long recovery breaks and the outer cycle ring.",
              render: (setting: Setting) => {
                setting
                  .addColorPicker((picker) =>
                    picker
                      .setValue(
                        this.plugin.settings.pomodoro.longBreakColor ||
                          DEFAULT_POMODORO_SETTINGS.longBreakColor
                      )
                      .onChange((val) => {
                        this.plugin.settings.pomodoro.longBreakColor = val;
                        void this.plugin.saveSettings();
                      })
                  )
                  .addExtraButton((btn) =>
                    btn
                      .setIcon("rotate-ccw")
                      .setTooltip("Reset to default cobalt")
                      .onClick(() => {
                        this.plugin.settings.pomodoro.longBreakColor =
                          DEFAULT_POMODORO_SETTINGS.longBreakColor;
                        void this.plugin.saveSettings();
                        this.update();
                      })
                  );
              },
            },
              ],
            },
          ]
        : []),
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
              control: {
                type: "text" as const,
                key: "shoppingFolder",
                defaultValue: "Pure Tasks/Shopping",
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
