import { App, Component, MarkdownRenderer, Modal, Notice, setIcon } from "obsidian";
import {
  DEFAULT_PURE_AI_MODELS,
  PureAiModelOption,
  PureAiProvider,
  PureAiSettingsSlice,
  PureAiSkill,
} from "./pureAiTypes";
import {
  getCachedPureAiModels,
  isPureAiEnabled,
  listPureAiModels,
  resolvePureAiSkills,
} from "./pureAiCore";

export interface PureAiModalAction {
  label: string;
  icon?: string;
  primary?: boolean;
  onClick: (output: string, close: () => void) => Promise<void> | void;
}

export interface PureAiModalConfig {
  title: string;
  targetLabel?: string;
  targetValue?: string;
  placeholder?: string;
  generateLabel?: string;
  settings: PureAiSettingsSlice;
  saveSettings: () => Promise<void>;
  defaultSkills: PureAiSkill[];
  /**
   * Execute the AI prompt.
   * Return `{ close: true }` if the handler applied changes directly (e.g. Pure Node / Pure Tasks),
   * or return `{ previewMarkdown: string, actions?: PureAiModalAction[] }` to display the result inline!
   */
  onRun: (
    instruction: string,
    selectedSkill: PureAiSkill | null
  ) => Promise<{
    close?: boolean;
    emptyMessage?: string;
    previewMarkdown?: string;
    actions?: PureAiModalAction[];
  }>;
}

export class PureAiModal extends Modal {
  private cfg: PureAiModalConfig;
  private skills: PureAiSkill[] = [];
  private selectedSkillId = "custom";
  private managingSkills = false;
  private promptText = "";
  private mdComponent: Component | null = null;

  constructor(app: App, cfg: PureAiModalConfig) {
    super(app);
    this.cfg = cfg;
    this.skills = resolvePureAiSkills(cfg.settings, cfg.defaultSkills);
  }

  public onOpen(): void {
    this.modalEl.addClass("pure-ai-modal-shell");
    this.render();
  }

  public onClose(): void {
    if (this.mdComponent) {
      this.mdComponent.unload();
      this.mdComponent = null;
    }
    this.contentEl.empty();
  }

  private async persistSkills(): Promise<void> {
    this.cfg.settings.aiSkills = this.skills.map((s) => ({ ...s }));
    await this.cfg.saveSettings();
  }

  private render(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("pure-ai-modal");

    const head = contentEl.createDiv({ cls: "pure-ai-head" });
    const titleWrap = head.createDiv({ cls: "pure-ai-title-wrap" });
    const ico = titleWrap.createSpan({ cls: "pure-ai-ico" });
    setIcon(ico, "sparkles");
    titleWrap.createEl("h2", { cls: "pure-ai-title", text: this.cfg.title });

    if (!isPureAiEnabled(this.cfg.settings)) {
      contentEl.createEl("p", {
        cls: "pure-ai-sub",
        text: "Add an API key (Google Gemini, OpenAI, or Anthropic Claude) in plugin Settings → AI Power Features to unlock AI tools.",
      });
      const foot = contentEl.createDiv({ cls: "pure-ai-footer" });
      foot.createSpan();
      const closeBtn = foot.createEl("button", {
        cls: "pure-ai-btn-primary",
        text: "Got it",
        attr: { type: "button" },
      });
      closeBtn.addEventListener("click", () => this.close());
      return;
    }

    if (this.cfg.targetValue) {
      const targetRow = contentEl.createDiv({ cls: "pure-ai-target" });
      targetRow.createSpan({
        cls: "pure-ai-target-lbl",
        text: this.cfg.targetLabel || "Context",
      });
      const valSpan = targetRow.createSpan({ cls: "pure-ai-target-val" });
      const raw = this.cfg.targetValue;
      const linkRe = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;
      let lastIdx = 0;
      let m: RegExpExecArray | null;
      while ((m = linkRe.exec(raw)) !== null) {
        if (m.index > lastIdx) {
          valSpan.appendText(raw.slice(lastIdx, m.index));
        }
        const target = m[1].trim();
        const label = (m[2] ?? m[1]).trim();
        const a = valSpan.createEl("a", {
          cls: "pure-ai-wikilink",
          text: label,
          attr: { href: "#", title: `Open "${target}"` },
        });
        a.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          this.close();
          void this.app.workspace.openLinkText(target, "", ev.metaKey || ev.ctrlKey);
        });
        lastIdx = linkRe.lastIndex;
      }
      if (lastIdx < raw.length) {
        valSpan.appendText(raw.slice(lastIdx));
      }
    }

    // 2-column controls: AI Skill (+ inline Edit/Add) & live Model selector
    const controls = contentEl.createDiv({ cls: "pure-ai-controls" });

    const skillCol = controls.createDiv({ cls: "pure-ai-field" });
    const skillHead = skillCol.createDiv({ cls: "pure-ai-field-head" });
    skillHead.createSpan({ cls: "pure-ai-field-lbl", text: "AI Skill" });
    const manageBtn = skillHead.createEl("button", {
      cls: `pure-ai-inline-link ${this.managingSkills ? "is-active" : ""}`,
      text: this.managingSkills ? "Done" : "Edit Skills",
      attr: { type: "button", title: "Rename, edit, or add custom AI Skills" },
    });
    manageBtn.addEventListener("click", () => {
      this.managingSkills = !this.managingSkills;
      this.render();
    });

    const skillSelect = skillCol.createEl("select", { cls: "pure-ai-select" });
    skillSelect.createEl("option", { value: "custom", text: "Custom Prompt" });
    for (const sk of this.skills) {
      const opt = skillSelect.createEl("option", { value: sk.id, text: sk.label });
      if (this.selectedSkillId === sk.id) opt.selected = true;
    }
    if (this.selectedSkillId === "custom") skillSelect.value = "custom";

    const modelCol = controls.createDiv({ cls: "pure-ai-field" });
    const modelHead = modelCol.createDiv({ cls: "pure-ai-field-head" });
    modelHead.createSpan({ cls: "pure-ai-field-lbl", text: "Model" });
    const modelSelect = modelCol.createEl("select", { cls: "pure-ai-select" });

    const provider: PureAiProvider = this.cfg.settings.aiProvider || "gemini";
    const savedModel = (this.cfg.settings.aiModel || "").trim() || DEFAULT_PURE_AI_MODELS[provider];

    const populateModels = (models: PureAiModelOption[]) => {
      modelSelect.empty();
      const ids = new Set(models.map((m) => m.id));
      if (!ids.has(savedModel)) {
        modelSelect.createEl("option", { value: savedModel, text: savedModel });
      }
      for (const m of models) {
        modelSelect.createEl("option", { value: m.id, text: m.label });
      }
      modelSelect.value = this.cfg.settings.aiModel || savedModel;
    };

    const cached = getCachedPureAiModels(provider);
    if (cached) {
      populateModels(cached);
    } else {
      modelSelect.createEl("option", { value: savedModel, text: savedModel });
      void listPureAiModels(provider, this.cfg.settings.aiApiKey)
        .then((models) => {
          if (models.length > 0) populateModels(models);
        })
        .catch(() => {
          // Keep current model
        });
    }

    modelSelect.addEventListener("change", () => {
      const next = modelSelect.value.trim();
      if (!next) return;
      this.cfg.settings.aiModel = next;
      void this.cfg.saveSettings();
    });

    // Inline Skill Editor Drawer (rename, edit prompt, + New Skill, Delete, Reset Defaults)
    if (this.managingSkills) {
      this.renderSkillManager(contentEl);
    }

    const promptInput = contentEl.createEl("textarea", {
      cls: "pure-ai-textarea",
      attr: {
        rows: "4",
        placeholder:
          this.cfg.placeholder ||
          "Pick an AI Skill above or describe what to generate...",
      },
    });
    promptInput.value = this.promptText;
    promptInput.addEventListener("input", () => {
      this.promptText = promptInput.value;
    });

    skillSelect.addEventListener("change", () => {
      this.selectedSkillId = skillSelect.value;
      const chosen = this.skills.find((s) => s.id === this.selectedSkillId);
      this.promptText = chosen ? chosen.prompt : "";
      promptInput.value = this.promptText;
      if (this.managingSkills) {
        this.render();
      } else {
        promptInput.focus();
      }
    });

    const statusEl = contentEl.createDiv({ cls: "pure-ai-status" });
    const previewWrap = contentEl.createDiv({ cls: "pure-ai-preview-wrap is-hidden" });

    const footer = contentEl.createDiv({ cls: "pure-ai-footer" });
    footer.createSpan({ cls: "pure-ai-hint", text: "⌘↵ to generate" });
    const footerBtns = footer.createDiv({ cls: "pure-ai-footer-btns" });

    const cancelBtn = footerBtns.createEl("button", {
      cls: "pure-ai-btn",
      text: "Cancel",
      attr: { type: "button" },
    });
    cancelBtn.addEventListener("click", () => this.close());

    const runBtn = footerBtns.createEl("button", {
      cls: "pure-ai-btn-primary",
      text: this.cfg.generateLabel || "Generate",
      attr: { type: "button" },
    });

    const runPrompt = async () => {
      const instruction = promptInput.value.trim();
      if (!instruction) {
        new Notice("Pick an AI Skill or enter a prompt.");
        return;
      }
      runBtn.disabled = true;
      runBtn.setText("Generating...");
      const activeModel = this.cfg.settings.aiModel || DEFAULT_PURE_AI_MODELS[provider];
      statusEl.setText(`Running with ${activeModel}...`);
      previewWrap.addClass("is-hidden");
      previewWrap.empty();

      try {
        const chosenSkill = this.skills.find((s) => s.id === this.selectedSkillId) ?? null;
        const res = await this.cfg.onRun(instruction, chosenSkill);
        if (res.close) {
          this.close();
          return;
        }
        if (res.previewMarkdown) {
          statusEl.setText("");
          previewWrap.removeClass("is-hidden");
          const mdBody = previewWrap.createDiv({ cls: "pure-ai-preview-md" });
          if (this.mdComponent) this.mdComponent.unload();
          this.mdComponent = new Component();
          this.mdComponent.load();
          await MarkdownRenderer.render(this.app, res.previewMarkdown, mdBody, "", this.mdComponent);

          if (res.actions && res.actions.length > 0) {
            const actBar = previewWrap.createDiv({ cls: "pure-ai-preview-actions" });
            for (const act of res.actions) {
              const btn = actBar.createEl("button", {
                cls: act.primary ? "pure-ai-btn-primary" : "pure-ai-btn",
                attr: { type: "button" },
              });
              if (act.icon) {
                const bIco = btn.createSpan({ cls: "pure-ai-btn-ico" });
                setIcon(bIco, act.icon);
              }
              btn.createSpan({ text: act.label });
              btn.addEventListener("click", () => {
                void act.onClick(res.previewMarkdown!, () => this.close());
              });
            }
          }
          runBtn.disabled = false;
          runBtn.setText("Regenerate");
          return;
        }

        statusEl.setText(res.emptyMessage || "AI returned no changes. Try rephrasing your prompt.");
        runBtn.disabled = false;
        runBtn.setText(this.cfg.generateLabel || "Generate");
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        statusEl.setText(`Error: ${msg}`);
        runBtn.disabled = false;
        runBtn.setText(this.cfg.generateLabel || "Generate");
      }
    };

    runBtn.addEventListener("click", () => {
      void runPrompt();
    });
    promptInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        void runPrompt();
      }
    });

    if (!this.managingSkills) {
      window.requestAnimationFrame(() => promptInput.focus());
    }
  }

  private renderSkillManager(parent: HTMLElement): void {
    const box = parent.createDiv({ cls: "pure-ai-skill-mgr" });
    const topBar = box.createDiv({ cls: "pure-ai-skill-mgr-top" });
    topBar.createSpan({ cls: "pure-ai-skill-mgr-title", text: "Manage Skills" });

    const topBtns = topBar.createDiv({ cls: "pure-ai-skill-mgr-btns" });
    const addNewBtn = topBtns.createEl("button", {
      cls: "pure-ai-inline-link",
      text: "+ New Skill",
      attr: { type: "button" },
    });
    addNewBtn.addEventListener("click", () => {
      void (async () => {
        const newSkill: PureAiSkill = {
          id: `custom-${Date.now()}`,
          label: "New Skill",
          prompt: this.promptText.trim() || "Describe what this skill should do...",
        };
        this.skills.push(newSkill);
        this.selectedSkillId = newSkill.id;
        this.promptText = newSkill.prompt;
        await this.persistSkills();
        this.render();
      })();
    });

    const resetBtn = topBtns.createEl("button", {
      cls: "pure-ai-inline-link",
      text: "Reset Defaults",
      attr: { type: "button" },
    });
    resetBtn.addEventListener("click", () => {
      void (async () => {
        this.skills = this.cfg.defaultSkills.map((s) => ({ ...s }));
        this.cfg.settings.aiSkills = undefined;
        this.selectedSkillId = "custom";
        await this.cfg.saveSettings();
        new Notice("AI Skills reset to defaults.");
        this.render();
      })();
    });

    const activeSkill = this.skills.find((s) => s.id === this.selectedSkillId);
    if (!activeSkill) {
      box.createDiv({
        cls: "pure-ai-skill-mgr-hint",
        text: "Select a skill from the dropdown above to rename or edit it, or click + New Skill.",
      });
      return;
    }

    const editRow = box.createDiv({ cls: "pure-ai-skill-edit-row" });
    const nameInput = editRow.createEl("input", {
      cls: "pure-ai-input",
      attr: { type: "text", value: activeSkill.label, placeholder: "Skill name..." },
    });

    const saveBtn = editRow.createEl("button", {
      cls: "pure-ai-btn",
      text: "Save",
      attr: { type: "button" },
    });
    saveBtn.addEventListener("click", () => {
      void (async () => {
        const nextName = nameInput.value.trim();
        if (!nextName) return;
        activeSkill.label = nextName;
        activeSkill.prompt = this.promptText.trim();
        await this.persistSkills();
        new Notice(`Saved skill "${nextName}".`);
        this.render();
      })();
    });

    const delBtn = editRow.createEl("button", {
      cls: "pure-ai-btn is-danger",
      text: "Delete",
      attr: { type: "button" },
    });
    delBtn.addEventListener("click", () => {
      void (async () => {
        this.skills = this.skills.filter((s) => s.id !== activeSkill.id);
        this.selectedSkillId = "custom";
        this.promptText = "";
        await this.persistSkills();
        new Notice(`Deleted skill "${activeSkill.label}".`);
        this.render();
      })();
    });
  }
}
