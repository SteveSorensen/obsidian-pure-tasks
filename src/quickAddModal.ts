import { App, Modal, Notice } from "obsidian";
import type PureTasksPlugin from "./main";
import { createTaskNote, loadVaultData } from "./parser";
import { parseQuickAdd } from "./recurrence";
import { PRIORITY_LABELS, PureProject } from "./types";

export class QuickAddModal extends Modal {
  plugin: PureTasksPlugin;
  private projects: PureProject[] = [];

  constructor(app: App, plugin: PureTasksPlugin) {
    super(app);
    this.plugin = plugin;
  }

  async onOpen(): Promise<void> {
    const data = await loadVaultData(this.app, this.plugin.settings);
    this.projects = data.projects;

    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("pt-modal");
    const accent = this.plugin.settings.accentColor || "#3f4a5a";
    contentEl.style.setProperty("--pt-accent", accent);
    contentEl.style.setProperty("--pt-accent-soft", `color-mix(in srgb, ${accent} 12%, transparent)`);

    contentEl.createEl("h3", { text: "Quick Add Task", cls: "pt-modal-title" });

    const input = contentEl.createEl("input", {
      cls: "pt-quick-input pt-modal-input",
      attr: {
        type: "text",
        placeholder: 'e.g. "Change air filter next Friday every 6 months #Home /Property p2"',
      },
    });

    const preview = contentEl.createDiv({ cls: "pt-qa-preview" });

    const updatePreview = () => {
      preview.empty();
      const raw = input.value.trim();
      if (!raw) {
        preview.createSpan({ cls: "pt-qa-hint", text: "Tips: today, tomorrow, next Fri, daily, every 2 weeks, #Home, /Property, p0–p4" });
        return;
      }
      const p = parseQuickAdd(raw);
      if (p.dueDate) preview.createSpan({ cls: "pt-pill pt-pill-today", text: p.dueTime ? `${p.dueDate} · ${p.dueTime}` : p.dueDate });
      if (p.recurrence) preview.createSpan({ cls: "pt-pill pt-pill-rec", text: `↻ ${p.recurrence}` });
      if (p.priority > 0) preview.createSpan({ cls: `pt-pill pt-prio-${p.priority}`, text: PRIORITY_LABELS[p.priority] });
      if (p.projectHint || p.sectionHint) {
        const label = [p.projectHint ? `#${p.projectHint}` : "", p.sectionHint ? `/${p.sectionHint}` : ""]
          .filter(Boolean)
          .join(" ");
        preview.createSpan({ cls: "pt-pill pt-pill-proj", text: label });
      }
    };

    input.addEventListener("input", updatePreview);
    updatePreview();

    const footer = contentEl.createDiv({ cls: "pt-modal-footer" });
    const cancelBtn = footer.createEl("button", { cls: "pt-btn", text: "Cancel" });
    const addBtn = footer.createEl("button", { cls: "pt-btn pt-btn-primary", text: "Add Task" });

    const submit = async () => {
      const raw = input.value.trim();
      if (!raw) return;
      const parsed = parseQuickAdd(raw);
      if (!parsed.title) return;

      let targetFolder = `${this.plugin.settings.tasksFolder}/Inbox`;
      const targetSection = parsed.sectionHint || "";
      if (parsed.projectHint) {
        const match = this.projects.find((pr) => pr.name.toLowerCase() === parsed.projectHint!.toLowerCase());
        targetFolder = match ? match.folderPath : `${this.plugin.settings.tasksFolder}/${parsed.projectHint}`;
      }

      await createTaskNote(this.app, targetFolder, targetSection, {
        title: parsed.title,
        dueDate: parsed.dueDate,
        dueTime: parsed.dueTime,
        recurrence: parsed.recurrence,
        priority: parsed.priority,
      });

      new Notice(`Added "${parsed.title}"`);
      this.plugin.refreshOpenViews();
      this.close();
    };

    cancelBtn.addEventListener("click", () => this.close());
    addBtn.addEventListener("click", submit);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submit();
      }
    });

    setTimeout(() => input.focus(), 20);
  }
}
