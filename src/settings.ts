import { App, DropdownComponent, Notice, PluginSettingTab, Setting, SettingDefinitionItem } from "obsidian";
import type PureTasksPlugin from "./main";
import { AiProvider, DEFAULT_AI_MODELS } from "./types";
import { AiModelOption, isDesktopAiAvailable, listAvailableModels, testAiConnection } from "./ai";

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
        name: "Auto Title Case new tasks",
        desc: "Automatically convert newly created task titles to Title Case while preserving acronyms.",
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
                      new Notice(res.ok ? res.message : `AI test failed: ${res.message}`, 4000);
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
