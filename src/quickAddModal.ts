import { App, Menu, Modal, Notice, setIcon } from "obsidian";
import type PureTasksPlugin from "./main";
import { createOrMergeTaskNote, loadVaultData } from "./parser";
import { addDays, formatDateISO, parseDateISO, parseQuickAdd, todayISO } from "./recurrence";
import { PRIORITY_LABELS, PriorityLevel, PureProject } from "./types";

function nextWeekdayISO(targetDow: number): string {
  const base = parseDateISO(todayISO());
  for (let i = 1; i <= 14; i++) {
    const cand = addDays(base, i);
    if (cand.getDay() === targetDow) return formatDateISO(cand);
  }
  return formatDateISO(addDays(base, 7));
}

export class QuickAddModal extends Modal {
  plugin: PureTasksPlugin;
  private projects: PureProject[] = [];
  private vaultTags: string[] = [];

  private pickedDate: string | null = null;
  private pickedPriority: PriorityLevel | null = null;
  private pickedTags = new Set<string>();
  private pickedProjectFolder: string | null = null;
  private pickedProjectName: string | null = null;
  private pickedSection = "";

  constructor(app: App, plugin: PureTasksPlugin) {
    super(app);
    this.plugin = plugin;
  }

  async onOpen(): Promise<void> {
    const data = await loadVaultData(this.app, this.plugin.settings);
    this.projects = data.projects;
    const tagSet = new Set<string>();
    for (const t of data.tasks) {
      for (const tg of t.tags) tagSet.add(tg);
    }
    this.vaultTags = Array.from(tagSet).sort((a, b) => a.localeCompare(b));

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

    // Todoist-style quick-pick pill bar
    const pillBar = contentEl.createDiv({ cls: "pt-qp-bar" });
    const preview = contentEl.createDiv({ cls: "pt-qa-preview" });

    const renderPills = () => {
      pillBar.empty();

      // Date pill
      const dateBtn = pillBar.createEl("button", {
        cls: `pt-qp-pill ${this.pickedDate ? "is-active" : ""}`,
        attr: { type: "button" },
      });
      const dIco = dateBtn.createSpan({ cls: "pt-qp-ico" });
      setIcon(dIco, "calendar");
      const today = todayISO();
      const tomorrow = formatDateISO(addDays(parseDateISO(today), 1));
      const dateLabel =
        this.pickedDate === today
          ? "Today"
          : this.pickedDate === tomorrow
          ? "Tomorrow"
          : this.pickedDate || "Date";
      dateBtn.createSpan({ text: dateLabel });
      dateBtn.addEventListener("click", (e) => {
        const menu = new Menu();
        menu.addItem((item) => item.setTitle("Today").setIcon("calendar-check-2").onClick(() => { this.pickedDate = today; renderPills(); updatePreview(); }));
        menu.addItem((item) => item.setTitle("Tomorrow").setIcon("sun").onClick(() => { this.pickedDate = tomorrow; renderPills(); updatePreview(); }));
        menu.addItem((item) => item.setTitle("Next week (Mon)").setIcon("calendar-arrow-up").onClick(() => { this.pickedDate = nextWeekdayISO(1); renderPills(); updatePreview(); }));
        menu.addItem((item) => item.setTitle("Next weekend (Sat)").setIcon("sofa").onClick(() => { this.pickedDate = nextWeekdayISO(6); renderPills(); updatePreview(); }));
        if (this.pickedDate) {
          menu.addSeparator();
          menu.addItem((item) => item.setTitle("Clear date").setIcon("x").onClick(() => { this.pickedDate = null; renderPills(); updatePreview(); }));
        }
        menu.showAtMouseEvent(e);
      });

      // Priority pill
      const prioBtn = pillBar.createEl("button", {
        cls: `pt-qp-pill ${this.pickedPriority !== null ? "is-active" : ""}`,
        attr: { type: "button" },
      });
      const pIco = prioBtn.createSpan({ cls: "pt-qp-ico" });
      setIcon(pIco, "flag");
      prioBtn.createSpan({ text: this.pickedPriority !== null ? `P${this.pickedPriority}` : "Priority" });
      prioBtn.addEventListener("click", (e) => {
        const menu = new Menu();
        for (const lvl of [4, 3, 2, 1, 0] as PriorityLevel[]) {
          menu.addItem((item) =>
            item
              .setTitle(PRIORITY_LABELS[lvl])
              .setChecked(this.pickedPriority === lvl)
              .onClick(() => {
                this.pickedPriority = lvl;
                renderPills();
                updatePreview();
              })
          );
        }
        if (this.pickedPriority !== null) {
          menu.addSeparator();
          menu.addItem((item) => item.setTitle("Clear priority").setIcon("x").onClick(() => { this.pickedPriority = null; renderPills(); updatePreview(); }));
        }
        menu.showAtMouseEvent(e);
      });

      // Tags pill
      const tagsBtn = pillBar.createEl("button", {
        cls: `pt-qp-pill ${this.pickedTags.size > 0 ? "is-active" : ""}`,
        attr: { type: "button" },
      });
      const tIco = tagsBtn.createSpan({ cls: "pt-qp-ico" });
      setIcon(tIco, "tag");
      tagsBtn.createSpan({
        text: this.pickedTags.size > 0 ? Array.from(this.pickedTags).map((t) => `#${t}`).join(" ") : "Tags",
      });
      tagsBtn.addEventListener("click", (e) => {
        const menu = new Menu();
        if (this.vaultTags.length === 0) {
          menu.addItem((item) => item.setTitle("No existing tags").setDisabled(true));
        } else {
          for (const tg of this.vaultTags.slice(0, 25)) {
            menu.addItem((item) =>
              item
                .setTitle(`#${tg}`)
                .setChecked(this.pickedTags.has(tg))
                .onClick(() => {
                  if (this.pickedTags.has(tg)) this.pickedTags.delete(tg);
                  else this.pickedTags.add(tg);
                  renderPills();
                  updatePreview();
                })
            );
          }
        }
        if (this.pickedTags.size > 0) {
          menu.addSeparator();
          menu.addItem((item) => item.setTitle("Clear tags").setIcon("x").onClick(() => { this.pickedTags.clear(); renderPills(); updatePreview(); }));
        }
        menu.showAtMouseEvent(e);
      });

      // Project / Section pill
      const projBtn = pillBar.createEl("button", {
        cls: `pt-qp-pill ${this.pickedProjectFolder ? "is-active" : ""}`,
        attr: { type: "button" },
      });
      const prIco = projBtn.createSpan({ cls: "pt-qp-ico" });
      setIcon(prIco, "hash");
      const projLabel = this.pickedProjectName
        ? this.pickedSection
          ? `${this.pickedProjectName} / ${this.pickedSection}`
          : this.pickedProjectName
        : "Inbox";
      projBtn.createSpan({ text: projLabel });
      projBtn.addEventListener("click", (e) => {
        const menu = new Menu();
        for (const p of this.projects) {
          menu.addItem((item) =>
            item
              .setTitle(p.name)
              .setIcon(p.icon || (p.isInbox ? "inbox" : "hash"))
              .setChecked(this.pickedProjectFolder === p.folderPath && !this.pickedSection)
              .onClick(() => {
                this.pickedProjectFolder = p.folderPath;
                this.pickedProjectName = p.name;
                this.pickedSection = "";
                renderPills();
                updatePreview();
              })
          );
          for (const sec of p.sections) {
            menu.addItem((item) =>
              item
                .setTitle(`  ${p.name} / ${sec}`)
                .setChecked(this.pickedProjectFolder === p.folderPath && this.pickedSection === sec)
                .onClick(() => {
                  this.pickedProjectFolder = p.folderPath;
                  this.pickedProjectName = p.name;
                  this.pickedSection = sec;
                  renderPills();
                  updatePreview();
                })
            );
          }
        }
        menu.showAtMouseEvent(e);
      });
    };

    const updatePreview = () => {
      preview.empty();
      const raw = input.value.trim();
      if (!raw) {
        preview.createSpan({ cls: "pt-qa-hint", text: "Tips: today, tomorrow, every last day of the month, #Home, /Property, p0–p4" });
        return;
      }
      const p = parseQuickAdd(raw);
      const effDate = this.pickedDate ?? p.dueDate;
      const effPrio = this.pickedPriority ?? p.priority;
      if (effDate) preview.createSpan({ cls: "pt-pill pt-pill-today", text: p.dueTime ? `${effDate} · ${p.dueTime}` : effDate });
      if (p.recurrence) preview.createSpan({ cls: "pt-pill pt-pill-rec", text: `↻ ${p.recurrence}` });
      if (effPrio > 0) preview.createSpan({ cls: `pt-pill pt-prio-${effPrio}`, text: PRIORITY_LABELS[effPrio] });
      if (p.projectHint || p.sectionHint) {
        const label = [p.projectHint ? `#${p.projectHint}` : "", p.sectionHint ? `/${p.sectionHint}` : ""]
          .filter(Boolean)
          .join(" ");
        preview.createSpan({ cls: "pt-pill pt-pill-proj", text: label });
      }
    };

    input.addEventListener("input", updatePreview);
    renderPills();
    updatePreview();

    const footer = contentEl.createDiv({ cls: "pt-modal-footer" });
    const cancelBtn = footer.createEl("button", { cls: "pt-btn", text: "Cancel" });
    const addBtn = footer.createEl("button", { cls: "pt-btn pt-btn-primary", text: "Add Task" });

    const submit = async () => {
      const raw = input.value.trim();
      if (!raw) return;
      const parsed = parseQuickAdd(raw);
      if (!parsed.title) return;

      let targetFolder = this.pickedProjectFolder || `${this.plugin.settings.tasksFolder}/Inbox`;
      const targetSection = parsed.sectionHint || this.pickedSection || "";
      if (parsed.projectHint) {
        const match = this.projects.find((pr) => pr.name.toLowerCase() === parsed.projectHint!.toLowerCase());
        targetFolder = match ? match.folderPath : `${this.plugin.settings.tasksFolder}/${parsed.projectHint}`;
      }

      const res = await createOrMergeTaskNote(
        this.app,
        targetFolder,
        targetSection,
        {
          title: parsed.title,
          dueDate: this.pickedDate ?? parsed.dueDate,
          dueTime: parsed.dueTime,
          recurrence: parsed.recurrence,
          priority: this.pickedPriority ?? parsed.priority,
          tags: Array.from(this.pickedTags),
        },
        [],
        { autoTitleCase: this.plugin.settings.autoTitleCase ?? true, mergeDuplicates: true }
      );

      new Notice(res.merged ? `Merged into existing task "${res.title}"` : `Added "${res.title}"`);
      this.plugin.refreshOpenViews();
      this.close();
    };

    cancelBtn.addEventListener("click", () => this.close());
    addBtn.addEventListener("click", () => { void submit(); });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        void submit();
      }
    });

    window.setTimeout(() => input.focus(), 20);
  }
}
