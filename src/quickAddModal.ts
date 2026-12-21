import { App, Menu, Modal, Notice, setIcon } from "obsidian";
import type PureTasksPlugin from "./main";
import { createOrMergeTaskNote, loadVaultData } from "./parser";
import { addDays, formatDateISO, parseDateISO, parseQuickAdd, todayISO } from "./recurrence";
import { PRIORITY_LABELS, PriorityLevel, PureProject } from "./types";

export function openProjectTypePopover(opts: {
  triggerEl: HTMLElement | null;
  clientX: number;
  clientY: number;
  accentColor: string;
  projects: PureProject[];
  selectedFolder: string;
  selectedType: string;
  onSelect: (project: PureProject, typeName: string) => void;
}): () => void {
  const rect = opts.triggerEl?.getBoundingClientRect();
  const pop = document.body.createDiv({ cls: "pt-col-popover pt-proj-picker-pop" });
  pop.setCssProps({
    "--pt-accent": opts.accentColor || "#3f4a5a",
    "--pt-col-pop-left": `${Math.round(rect ? rect.left : opts.clientX)}px`,
    "--pt-col-pop-top": `${Math.round(rect ? rect.bottom + 6 : opts.clientY + 6)}px`,
  });

  const searchWrap = pop.createDiv({ cls: "pt-pp-search-wrap" });
  const searchIco = searchWrap.createSpan({ cls: "pt-pp-search-ico" });
  setIcon(searchIco, "search");
  const filterInput = searchWrap.createEl("input", {
    cls: "pt-pp-search",
    attr: { type: "text", placeholder: "Filter projects & types…", "aria-label": "Filter projects and types" },
  });

  const listEl = pop.createDiv({ cls: "pt-pp-list" });

  let closed = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener("mousedown", onOutside);
    document.removeEventListener("keydown", onKey);
    pop.remove();
  };

  const renderList = () => {
    listEl.empty();
    const q = filterInput.value.trim().toLowerCase();
    let renderedGroups = 0;

    for (const p of opts.projects) {
      const projMatches = !q || p.name.toLowerCase().includes(q);
      const matchingTypes = p.sections.filter(
        (sec) => !q || sec.toLowerCase().includes(q) || projMatches
      );
      if (!projMatches && matchingTypes.length === 0) continue;

      if (renderedGroups > 0) {
        listEl.createDiv({ cls: "pt-col-pop-sep" });
      }
      renderedGroups++;

      const projSelected = opts.selectedFolder === p.folderPath && !opts.selectedType;
      const projBtn = listEl.createEl("button", {
        cls: `pt-col-pop-item pt-pp-proj-item ${projSelected ? "is-selected" : ""}`,
        attr: { type: "button" },
      });
      const pIco = projBtn.createSpan({ cls: "pt-col-pop-ico" });
      setIcon(pIco, p.icon || (p.isInbox ? "inbox" : "hash"));
      projBtn.createSpan({ cls: "pt-col-pop-lbl", text: p.name });
      if (projSelected) {
        const chk = projBtn.createSpan({ cls: "pt-pp-check" });
        setIcon(chk, "check");
      }
      projBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        cleanup();
        opts.onSelect(p, "");
      });

      for (const sec of matchingTypes) {
        const typeSelected = opts.selectedFolder === p.folderPath && opts.selectedType === sec;
        const typeBtn = listEl.createEl("button", {
          cls: `pt-col-pop-item pt-pp-type-item ${typeSelected ? "is-selected" : ""}`,
          attr: { type: "button" },
        });
        const tIco = typeBtn.createSpan({ cls: "pt-col-pop-ico pt-pp-type-ico" });
        setIcon(tIco, "layers");
        typeBtn.createSpan({ cls: "pt-col-pop-lbl", text: sec });
        if (typeSelected) {
          const chk = typeBtn.createSpan({ cls: "pt-pp-check" });
          setIcon(chk, "check");
        }
        typeBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          cleanup();
          opts.onSelect(p, sec);
        });
      }
    }

    if (renderedGroups === 0) {
      listEl.createDiv({ cls: "pt-pp-empty", text: "No matching projects or types" });
    }
  };

  filterInput.addEventListener("input", renderList);
  renderList();

  const popRect = pop.getBoundingClientRect();
  const clampedLeft = Math.max(12, Math.min(popRect.left, window.innerWidth - popRect.width - 12));
  const clampedTop = Math.max(12, Math.min(popRect.top, window.innerHeight - popRect.height - 12));
  pop.setCssProps({
    "--pt-col-pop-left": `${Math.round(clampedLeft)}px`,
    "--pt-col-pop-top": `${Math.round(clampedTop)}px`,
  });

  const onOutside = (ev: MouseEvent) => {
    if (!pop.contains(ev.target as Node)) cleanup();
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") {
      ev.stopPropagation();
      cleanup();
    }
  };
  window.setTimeout(() => {
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKey);
    filterInput.focus();
  }, 0);

  return cleanup;
}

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
        placeholder: "",
        "aria-label": "Task name",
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

      // Project / Type pill
      const projObj = this.projects.find((p) => p.folderPath === this.pickedProjectFolder);
      const projBtn = pillBar.createEl("button", {
        cls: `pt-qp-pill ${this.pickedProjectFolder ? "is-active" : ""}`,
        attr: { type: "button" },
      });
      const prIco = projBtn.createSpan({ cls: "pt-qp-ico" });
      setIcon(prIco, projObj?.icon || "inbox");
      const projLabel = this.pickedProjectName
        ? this.pickedSection
          ? `${this.pickedProjectName} / ${this.pickedSection}`
          : this.pickedProjectName
        : "Inbox";
      projBtn.createSpan({ text: projLabel });
      const chev = projBtn.createSpan({ cls: "pt-qp-chev" });
      setIcon(chev, "chevron-down");
      projBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        openProjectTypePopover({
          triggerEl: projBtn,
          clientX: e.clientX,
          clientY: e.clientY,
          accentColor: this.plugin.settings.accentColor || "#3f4a5a",
          projects: this.projects,
          selectedFolder: this.pickedProjectFolder || "",
          selectedType: this.pickedSection,
          onSelect: (p, sec) => {
            this.pickedProjectFolder = p.folderPath;
            this.pickedProjectName = p.name;
            this.pickedSection = sec;
            renderPills();
            updatePreview();
          },
        });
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
