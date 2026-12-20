import { App, DropdownComponent, Notice, PluginSettingTab, Setting } from "obsidian";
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

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Pure Tasks Settings" });

    new Setting(containerEl)
      .setName("Tasks folder")
      .setDesc("Vault folder containing your project task lists (Inbox, Home, Life, etc.).")
      .addText((text) =>
        text
          .setValue(this.plugin.settings.tasksFolder)
          .onChange(async (value) => {
            this.plugin.settings.tasksFolder = value.trim() || "Pure Tasks";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Templates folder")
      .setDesc("Vault folder containing reusable checklist templates.")
      .addText((text) =>
        text
          .setValue(this.plugin.settings.templatesFolder)
          .onChange(async (value) => {
            this.plugin.settings.templatesFolder = value.trim() || "Pure Tasks/Templates";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Active checklists folder")
      .setDesc("Where newly spawned throwaway checklists live until discarded.")
      .addText((text) =>
        text
          .setValue(this.plugin.settings.activeFolder)
          .onChange(async (value) => {
            this.plugin.settings.activeFolder = value.trim() || "Pure Tasks/Active";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Include project Todo folders")
      .setDesc("Also surface frontmatter task notes from any */Todo/*.md folder in this vault.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.includeProjectTodoFolders)
          .onChange(async (value) => {
            this.plugin.settings.includeProjectTodoFolders = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Auto Title Case new tasks")
      .setDesc("Automatically convert newly created task titles to Title Case while preserving acronyms.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.autoTitleCase ?? true)
          .onChange(async (value) => {
            this.plugin.settings.autoTitleCase = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Apple Reminders sync script (macOS)")
      .setDesc("Local Python script run by the 'Sync Today → Reminders' button on macOS.")
      .addText((text) =>
        text
          .setValue(this.plugin.settings.remindersSyncScript)
          .onChange(async (value) => {
            this.plugin.settings.remindersSyncScript = value.trim();
            await this.plugin.saveSettings();
          })
      );

    // Desktop-only AI Power Features
    if (isDesktopAiAvailable()) {
      containerEl.createEl("h3", { text: "AI Power Features (Desktop Only)" });

      const currentProvider: AiProvider = this.plugin.settings.aiProvider || "gemini";
      let modelDropdown: DropdownComponent | null = null;
      let modelSetting: Setting | null = null;

      const populateModelDropdown = (models: AiModelOption[], loading = false, errorMsg = "") => {
        if (!modelDropdown || !modelSetting) return;
        const selectEl = modelDropdown.selectEl;
        selectEl.empty();

        if (loading) {
          modelDropdown.addOption("", "Loading available models...");
          modelDropdown.setDisabled(true);
          modelSetting.setDesc("Querying provider for available models...");
          return;
        }

        const apiKey = (this.plugin.settings.aiApiKey || "").trim();
        if (!apiKey) {
          modelDropdown.addOption("", "Enter an API key first");
          modelDropdown.setDisabled(true);
          modelSetting.setDesc("Paste your API key above to load available models.");
          return;
        }

        modelDropdown.setDisabled(false);

        const savedModel = (this.plugin.settings.aiModel || "").trim() || DEFAULT_AI_MODELS[currentProvider];
        const options = [...models];
        if (options.length === 0) {
          options.push({ id: savedModel, label: savedModel });
        } else if (!options.some((m) => m.id === savedModel)) {
          options.unshift({ id: savedModel, label: `${savedModel} (saved)` });
        }

        for (const m of options) {
          modelDropdown.addOption(m.id, m.label);
        }
        modelDropdown.setValue(savedModel);

        if (errorMsg) {
          modelSetting.setDesc(`Could not load models: ${errorMsg}`);
        } else if (models.length > 0) {
          modelSetting.setDesc(`${models.length} models available from ${currentProvider}.`);
        } else {
          modelSetting.setDesc(`Default: ${DEFAULT_AI_MODELS[currentProvider]}.`);
        }
      };

      const fetchModelsForCurrentKey = async (force = false) => {
        const apiKey = (this.plugin.settings.aiApiKey || "").trim();
        if (!apiKey) {
          populateModelDropdown([]);
          return;
        }
        if (!force && this.cachedModels[currentProvider] && this.cachedModels[currentProvider]!.length > 0) {
          populateModelDropdown(this.cachedModels[currentProvider]!);
          return;
        }
        populateModelDropdown([], true);
        try {
          const models = await listAvailableModels(currentProvider, apiKey);
          this.cachedModels[currentProvider] = models;
          // If current saved model isn't in the live list, auto-select the default (if present) or first model
          const cur = (this.plugin.settings.aiModel || "").trim();
          if (models.length > 0 && !models.some((m) => m.id === cur)) {
            const def = DEFAULT_AI_MODELS[currentProvider];
            const best = models.find((m) => m.id === def)?.id || models[0].id;
            this.plugin.settings.aiModel = best;
            await this.plugin.saveSettings();
          }
          populateModelDropdown(models);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          populateModelDropdown([], false, msg);
        }
      };

      new Setting(containerEl)
        .setName("AI Provider")
        .setDesc("Choose which AI provider powers AI Quick Tasks, Task Assistant, Tag Suggestions, and AI Filters.")
        .addDropdown((dd) =>
          dd
            .addOption("gemini", "Google Gemini")
            .addOption("openai", "OpenAI")
            .addOption("anthropic", "Anthropic Claude")
            .setValue(currentProvider)
            .onChange(async (value) => {
              const nextProvider = value as AiProvider;
              this.plugin.settings.aiProvider = nextProvider;
              this.plugin.settings.aiModel = DEFAULT_AI_MODELS[nextProvider];
              delete this.cachedModels[nextProvider];
              await this.plugin.saveSettings();
              this.display();
            })
        );

      new Setting(containerEl)
        .setName("API Key")
        .setDesc("Stored locally in this plugin's settings. Paste a key to load available models and unlock AI buttons.")
        .addText((text) => {
          text.inputEl.type = "password";
          text.inputEl.autocomplete = "off";
          text
            .setPlaceholder("Paste your API key...")
            .setValue(this.plugin.settings.aiApiKey || "")
            .onChange(async (value) => {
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
                  fetchModelsForCurrentKey(true);
                }, 600);
              }
            });
        });

      modelSetting = new Setting(containerEl)
        .setName("Model")
        .setDesc("Available models will load automatically after entering your API key.")
        .addDropdown((dd) => {
          modelDropdown = dd;
          dd.onChange(async (value) => {
            if (!value) return;
            this.plugin.settings.aiModel = value;
            await this.plugin.saveSettings();
          });
        })
        .addExtraButton((btn) =>
          btn
            .setIcon("refresh-cw")
            .setTooltip("Refresh available models")
            .onClick(() => {
              fetchModelsForCurrentKey(true);
            })
        );

      // Initial populate (or live fetch if key already saved)
      if ((this.plugin.settings.aiApiKey || "").trim()) {
        fetchModelsForCurrentKey(false);
      } else {
        populateModelDropdown([]);
      }

      const statusEl = containerEl.createDiv({ cls: "pt-ai-test-status" });

      new Setting(containerEl)
        .setName("Test connection")
        .setDesc("Verify your provider, model, and API key.")
        .addButton((btn) =>
          btn
            .setButtonText("Test API Key")
            .setCta()
            .onClick(async () => {
              if (!this.plugin.settings.aiApiKey?.trim()) {
                statusEl.setText("Enter an API key first.");
                statusEl.removeClass("pt-ai-status-ok");
                statusEl.addClass("pt-ai-status-err");
                return;
              }
              btn.setDisabled(true);
              btn.setButtonText("Testing...");
              statusEl.setText("Testing connection...");
              statusEl.removeClass("pt-ai-status-ok");
              statusEl.removeClass("pt-ai-status-err");

              const res = await testAiConnection(this.plugin.settings);
              btn.setDisabled(false);
              btn.setButtonText("Test API Key");
              statusEl.setText(res.message);
              statusEl.toggleClass("pt-ai-status-ok", res.ok);
              statusEl.toggleClass("pt-ai-status-err", !res.ok);
              new Notice(res.ok ? `Pure Tasks AI: ${res.message}` : `Connection failed: ${res.message}`, 4000);
            })
        );
    }
  }
}
