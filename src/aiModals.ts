import { App, Modal, Notice, setIcon } from "obsidian";
import type PureTasksPlugin from "./main";
import { PRIORITY_LABELS, PureProject, PureTask, SavedFilter } from "./types";
import { createTaskNote, updateTaskTags } from "./parser";
import { ExtractedTaskDraft, extractTasksFromBrainDump, generateFilterFromPrompt } from "./ai";
import { attachModalCornerResizer } from "./taskDetailModal";

export class BrainDumpModal extends Modal {
  private plugin: PureTasksPlugin;
  private projects: PureProject[];
  private allTasks: PureTask[];
  private onCreated: () => Promise<void>;

  private rawText = "";
  private drafts: ExtractedTaskDraft[] = [];
  private loading = false;
  private errorMsg = "";
  private resizeCleanup: (() => void) | null = null;

  constructor(
    app: App,
    plugin: PureTasksPlugin,
    projects: PureProject[],
    allTasks: PureTask[],
    onCreated: () => Promise<void>
  ) {
    super(app);
    this.plugin = plugin;
    this.projects = projects;
    this.allTasks = allTasks;
    this.onCreated = onCreated;
  }

  onOpen(): void {
    this.modalEl.addClass("pt-ai-modal-shell");
    this.resizeCleanup = attachModalCornerResizer(this.modalEl, { minWidth: 460, minHeight: 320 });
    this.renderModal();
  }

  onClose(): void {
    this.resizeCleanup?.();
    this.resizeCleanup = null;
    this.contentEl.empty();
  }

  private renderModal(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("pt-ai-modal");
    const accent = this.plugin.settings.accentColor || "#3f4a5a";
    contentEl.style.setProperty("--pt-accent", accent);
    contentEl.style.setProperty("--pt-accent-soft", `color-mix(in srgb, ${accent} 12%, transparent)`);

    const head = contentEl.createDiv({ cls: "pt-ai-head" });
    const ico = head.createSpan({ cls: "pt-ai-ico" });
    setIcon(ico, "sparkles");
    head.createEl("h3", { cls: "pt-modal-title", text: "AI Quick Tasks" });

    contentEl.createDiv({
      cls: "pt-ai-sub",
      text: "Paste messy notes or thoughts—AI will split them into structured YAML tasks using your vault's projects, types, and tags.",
    });

    const textarea = contentEl.createEl("textarea", {
      cls: "pt-ai-textarea",
      attr: {
        rows: "5",
        placeholder: 'e.g. "Winterize RV before April, renew license next month, call HOA about fence p3, remind me to replace air filters every 3 months"',
      },
    });
    textarea.value = this.rawText;
    textarea.addEventListener("input", () => {
      this.rawText = textarea.value;
    });

    if (this.errorMsg) {
      contentEl.createDiv({ cls: "pt-ai-status-err", text: this.errorMsg });
    }

    const extractRow = contentEl.createDiv({ cls: "pt-ai-extract-row" });
    const extractBtn = extractRow.createEl("button", {
      cls: "pt-btn pt-btn-primary",
      text: this.loading ? "Extracting..." : this.drafts.length > 0 ? "Re-extract" : "Extract Tasks",
    });
    if (this.loading) extractBtn.disabled = true;

    extractBtn.addEventListener("click", () => { void (async () => {
      if (!this.rawText.trim()) {
        new Notice("Paste some notes first.", 0);
        return;
      }
      this.loading = true;
      this.errorMsg = "";
      this.renderModal();

      try {
        const types = Array.from(new Set(this.allTasks.map((t) => t.section).filter(Boolean))).sort();
        const tags = Array.from(new Set(this.allTasks.flatMap((t) => t.tags))).sort();
        this.drafts = await extractTasksFromBrainDump(this.plugin.settings, this.rawText, {
          projects: this.projects,
          types,
          tags,
        });
        if (this.drafts.length === 0) {
          this.errorMsg = "No actionable tasks found in that text.";
        }
      } catch (err) {
        this.errorMsg = err instanceof Error ? err.message : String(err);
      } finally {
        this.loading = false;
        this.renderModal();
      }
    })(); });

    if (this.drafts.length > 0) {
      const listEl = contentEl.createDiv({ cls: "pt-ai-drafts" });
      for (const d of this.drafts) {
        const row = listEl.createDiv({ cls: "pt-ai-draft-row" });
        const cb = row.createEl("input", { attr: { type: "checkbox" } });
        cb.checked = d.selected;
        cb.addEventListener("change", () => {
          d.selected = cb.checked;
        });

        const info = row.createDiv({ cls: "pt-ai-draft-info" });
        const titleInput = info.createEl("input", { cls: "pt-ai-draft-title", attr: { type: "text" } });
        titleInput.value = d.title;
        titleInput.addEventListener("input", () => {
          d.title = titleInput.value;
        });

        const meta = info.createDiv({ cls: "pt-ai-draft-meta" });
        meta.createSpan({ cls: "pt-pill pt-pill-proj", text: d.type ? `#${d.project} / ${d.type}` : `#${d.project}` });
        if (d.dueDate) {
          meta.createSpan({
            cls: "pt-pill pt-pill-today",
            text: d.dueTime ? `${d.dueDate} · ${d.dueTime}` : d.dueDate,
          });
        }
        if (d.recurrence) {
          meta.createSpan({ cls: "pt-pill pt-pill-rec", text: d.recurrence });
        }
        if (d.priority > 0) {
          meta.createSpan({ cls: `pt-pill pt-prio-${d.priority}`, text: PRIORITY_LABELS[d.priority] });
        }
        for (const tag of d.tags) {
          meta.createSpan({ cls: "pt-tag-chip", text: tag });
        }
      }

      const footer = contentEl.createDiv({ cls: "pt-modal-footer" });
      const cancelBtn = footer.createEl("button", { cls: "pt-btn", text: "Cancel" });
      const createBtn = footer.createEl("button", {
        cls: "pt-btn pt-btn-primary",
        text: `Create ${this.drafts.filter((x) => x.selected).length} Tasks`,
      });
      cancelBtn.addEventListener("click", () => this.close());
      createBtn.addEventListener("click", () => { void (async () => {
        const selected = this.drafts.filter((x) => x.selected && x.title.trim());
        if (selected.length === 0) return;
        createBtn.disabled = true;
        for (const item of selected) {
          const projMatch = this.projects.find((p) => p.name.toLowerCase() === item.project.toLowerCase());
          const folder = projMatch ? projMatch.folderPath : `${this.plugin.settings.tasksFolder}/Inbox`;
          const path = await createTaskNote(this.app, folder, item.type, {
            title: item.title.trim(),
            dueDate: item.dueDate,
            dueTime: item.dueTime,
            recurrence: item.recurrence,
            priority: item.priority,
          });
          if (item.tags.length > 0) {
            await updateTaskTags(
              this.app,
              {
                id: path,
                filePath: path,
                lineNumber: -1,
                projectName: item.project,
                projectFolder: folder,
                section: item.type,
                title: item.title.trim(),
                status: "Todo",
                completed: false,
                dueDate: item.dueDate,
                dueTime: item.dueTime,
                recurrence: item.recurrence,
                priority: item.priority,
                tags: [],
                notes: [],
                subtasks: [],
                isYamlNote: true,
              },
              item.tags
            );
          }
        }
        await this.onCreated();
        this.close();
      })(); });
    }
  }
}

export class AiFilterPromptModal extends Modal {
  private plugin: PureTasksPlugin;
  private projects: PureProject[];
  private allTasks: PureTask[];
  private onGenerated: (draft: SavedFilter) => void;

  constructor(
    app: App,
    plugin: PureTasksPlugin,
    projects: PureProject[],
    allTasks: PureTask[],
    onGenerated: (draft: SavedFilter) => void
  ) {
    super(app);
    this.plugin = plugin;
    this.projects = projects;
    this.allTasks = allTasks;
    this.onGenerated = onGenerated;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("pt-ai-modal");
    const accent = this.plugin.settings.accentColor || "#3f4a5a";
    contentEl.style.setProperty("--pt-accent", accent);
    contentEl.style.setProperty("--pt-accent-soft", `color-mix(in srgb, ${accent} 12%, transparent)`);

    const head = contentEl.createDiv({ cls: "pt-ai-head" });
    const ico = head.createSpan({ cls: "pt-ai-ico" });
    setIcon(ico, "sparkles");
    head.createEl("h3", { cls: "pt-modal-title", text: "Create Filter with AI" });

    contentEl.createDiv({
      cls: "pt-ai-sub",
      text: 'Describe what you want to see (e.g. "High priority Home tasks with no due date that are not recurring").',
    });

    const input = contentEl.createEl("input", {
      cls: "pt-quick-input pt-modal-input",
      attr: { type: "text", placeholder: "Describe your filter..." },
    });
    const statusEl = contentEl.createDiv({ cls: "pt-ai-status-err" });

    const footer = contentEl.createDiv({ cls: "pt-modal-footer" });
    const cancelBtn = footer.createEl("button", { cls: "pt-btn", text: "Cancel" });
    const genBtn = footer.createEl("button", { cls: "pt-btn pt-btn-primary", text: "Generate Filter" });

    const run = async () => {
      const q = input.value.trim();
      if (!q) return;
      genBtn.disabled = true;
      genBtn.setText("Generating...");
      statusEl.setText("");
      try {
        const types = Array.from(new Set(this.allTasks.map((t) => t.section).filter(Boolean))).sort();
        const tags = Array.from(new Set(this.allTasks.flatMap((t) => t.tags))).sort();
        const yamlKeys = Array.from(
          new Set(
            this.allTasks.flatMap((t) => (t.rawFrontmatter ? Object.keys(t.rawFrontmatter) : []))
          )
        ).filter((k) => !["position", "status", "title"].includes(k.toLowerCase()));

        const draft = await generateFilterFromPrompt(this.plugin.settings, q, {
          projects: this.projects.map((p) => p.name),
          types,
          tags,
          yamlKeys,
        });
        this.close();
        this.onGenerated(draft);
      } catch (err) {
        statusEl.setText(err instanceof Error ? err.message : String(err));
        genBtn.disabled = false;
        genBtn.setText("Generate Filter");
      }
    };

    cancelBtn.addEventListener("click", () => this.close());
    genBtn.addEventListener("click", () => { void run(); });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        void run();
      }
    });
    window.setTimeout(() => input.focus(), 10);
  }
}
