import { App, Menu, Modal, Notice, setIcon } from "obsidian";
import type PureTasksPlugin from "./main";
import { createOrMergeTaskNote, createProjectFolder, loadVaultData } from "./parser";
import { addDays, formatDateISO, parseDateISO, parseQuickAdd, todayISO } from "./recurrence";
import { PRIORITY_LABELS, PriorityLevel, PureProject } from "./types";

export async function createProjectEntry(
  app: App,
  tasksFolder: string,
  projects: PureProject[],
  rawName: string
): Promise<PureProject | null> {
  const trimmed = rawName.trim();
  if (!trimmed) return null;
  const created = await createProjectFolder(app, tasksFolder, trimmed);
  const existing = projects.find(
    (p) => p.folderPath.toLowerCase() === created.folderPath.toLowerCase()
  );
  if (existing) return existing;
  const nextProj: PureProject = {
    name: created.name,
    folderPath: created.folderPath,
    icon: "hash",
    color: "#6b7280",
    sections: [],
    openCount: 0,
    isInbox: created.name.toLowerCase() === "inbox",
  };
  projects.push(nextProj);
  projects.sort((a, b) => {
    if (a.isInbox !== b.isInbox) return a.isInbox ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return nextProj;
}

export function openProjectTypePopover(opts: {
  triggerEl: HTMLElement | null;
  clientX: number;
  clientY: number;
  accentColor: string;
  projects: PureProject[];
  selectedFolder: string;
  selectedType: string;
  onSelect: (project: PureProject, typeName: string) => void;
  onCreateProject?: (name: string) => Promise<PureProject | null>;
  onCreateSection?: (project: PureProject, sectionName: string) => void | Promise<void>;
}): () => void {
  const rect = opts.triggerEl?.getBoundingClientRect();
  const hostEl = (opts.triggerEl?.closest(".modal-container") as HTMLElement | null) ?? document.body;
  const pop = hostEl.createDiv({ cls: "pt-col-popover pt-proj-picker-pop" });
  pop.addEventListener("mousedown", (ev) => ev.stopPropagation());
  pop.addEventListener("click", (ev) => ev.stopPropagation());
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
    attr: { type: "text", placeholder: "Filter projects & sections…", "aria-label": "Filter projects and sections" },
  });

  const listEl = pop.createDiv({ cls: "pt-pp-list" });
  const footerEl = opts.onCreateProject ? pop.createDiv({ cls: "pt-pp-footer" }) : null;

  let addingSubForFolder: string | null = null;
  let addingProject = false;
  let closed = false;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener("mousedown", onOutside);
    document.removeEventListener("keydown", onKey);
    pop.remove();
  };

  const clampPosition = () => {
    const popRect = pop.getBoundingClientRect();
    const clampedLeft = Math.max(12, Math.min(popRect.left, window.innerWidth - popRect.width - 12));
    const clampedTop = Math.max(12, Math.min(popRect.top, window.innerHeight - popRect.height - 12));
    pop.setCssProps({
      "--pt-col-pop-left": `${Math.round(clampedLeft)}px`,
      "--pt-col-pop-top": `${Math.round(clampedTop)}px`,
    });
  };

  const renderFooter = () => {
    if (!footerEl || !opts.onCreateProject) return;
    footerEl.empty();

    if (addingProject) {
      const form = footerEl.createDiv({ cls: "pt-pp-inline-form" });
      const inp = form.createEl("input", {
        cls: "pt-pp-inline-input",
        attr: { type: "text", placeholder: "New project name…", "aria-label": "New project name" },
      });
      const addBtn = form.createEl("button", {
        cls: "pt-pp-inline-add",
        text: "Add",
        attr: { type: "button" },
      });

      const submitProject = async () => {
        const name = inp.value.trim();
        if (!name || !opts.onCreateProject) return;
        addBtn.disabled = true;
        try {
          const created = await opts.onCreateProject(name);
          if (created) {
            cleanup();
            opts.onSelect(created, "");
          } else {
            addBtn.disabled = false;
          }
        } catch (err) {
          addBtn.disabled = false;
          const msg = err instanceof Error ? err.message : String(err);
          new Notice(`Could not create project: ${msg}`);
        }
      };

      addBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        void submitProject();
      });
      inp.addEventListener("keydown", (ev) => {
        ev.stopPropagation();
        if (ev.key === "Enter") {
          ev.preventDefault();
          void submitProject();
        } else if (ev.key === "Escape") {
          ev.preventDefault();
          addingProject = false;
          renderFooter();
          filterInput.focus();
        }
      });
      window.setTimeout(() => inp.focus(), 0);
      return;
    }

    const rawQ = filterInput.value.trim();
    const exactMatch =
      rawQ.length > 0 &&
      opts.projects.some((p) => p.name.toLowerCase() === rawQ.toLowerCase());

    const btn = footerEl.createEl("button", {
      cls: "pt-col-pop-item pt-pp-new-proj-btn",
      attr: { type: "button" },
    });
    const plusIco = btn.createSpan({ cls: "pt-col-pop-ico" });
    setIcon(plusIco, "folder-plus");
    btn.createSpan({
      cls: "pt-col-pop-lbl",
      text: rawQ && !exactMatch ? `Create project "${rawQ}"` : "New Project",
    });

    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (rawQ && !exactMatch && opts.onCreateProject) {
        btn.disabled = true;
        void opts.onCreateProject(rawQ).then((created) => {
          if (created) {
            cleanup();
            opts.onSelect(created, "");
          } else {
            btn.disabled = false;
          }
        });
      } else {
        addingSubForFolder = null;
        addingProject = true;
        renderList();
        renderFooter();
        clampPosition();
      }
    });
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

      const projRow = listEl.createDiv({ cls: "pt-pp-proj-row" });
      const projSelected = opts.selectedFolder === p.folderPath && !opts.selectedType;
      const projBtn = projRow.createEl("button", {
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

      const addSubBtn = projRow.createEl("button", {
        cls: "pt-pp-add-sub-btn",
        attr: {
          type: "button",
          title: `Add section to ${p.name}`,
          "aria-label": `Add section to ${p.name}`,
        },
      });
      setIcon(addSubBtn, "plus");
      addSubBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        addingProject = false;
        addingSubForFolder = addingSubForFolder === p.folderPath ? null : p.folderPath;
        renderList();
        renderFooter();
        clampPosition();
      });

      if (addingSubForFolder === p.folderPath) {
        const subForm = listEl.createDiv({ cls: "pt-pp-inline-form pt-pp-sub-form" });
        const subInp = subForm.createEl("input", {
          cls: "pt-pp-inline-input",
          attr: {
            type: "text",
            placeholder: `New section for ${p.name}…`,
            "aria-label": `New section for ${p.name}`,
          },
        });
        const subAddBtn = subForm.createEl("button", {
          cls: "pt-pp-inline-add",
          text: "Add",
          attr: { type: "button" },
        });
        const submitSub = () => {
          const secName = subInp.value.trim();
          if (!secName) return;
          if (!p.sections.some((s) => s.toLowerCase() === secName.toLowerCase())) {
            p.sections.push(secName);
          }
          const matched =
            p.sections.find((s) => s.toLowerCase() === secName.toLowerCase()) ?? secName;
          void opts.onCreateSection?.(p, matched);
          cleanup();
          opts.onSelect(p, matched);
        };
        subAddBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          submitSub();
        });
        subInp.addEventListener("keydown", (ev) => {
          ev.stopPropagation();
          if (ev.key === "Enter") {
            ev.preventDefault();
            submitSub();
          } else if (ev.key === "Escape") {
            ev.preventDefault();
            addingSubForFolder = null;
            renderList();
            filterInput.focus();
          }
        });
        window.setTimeout(() => subInp.focus(), 0);
      }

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
      listEl.createDiv({ cls: "pt-pp-empty", text: "No matching projects or sections" });
    }
  };

  filterInput.addEventListener("input", () => {
    renderList();
    renderFooter();
  });
  renderList();
  renderFooter();
  clampPosition();

  const onOutside = (ev: MouseEvent) => {
    if (!pop.contains(ev.target as Node)) cleanup();
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") {
      if (addingSubForFolder || addingProject) {
        ev.stopPropagation();
        addingSubForFolder = null;
        addingProject = false;
        renderList();
        renderFooter();
        filterInput.focus();
        return;
      }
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

export function getAllVaultTags(app: App): string[] {
  const tagSet = new Set<string>();
  for (const file of app.vault.getMarkdownFiles()) {
    const cache = app.metadataCache.getFileCache(file);
    if (!cache) continue;
    const fm: Record<string, unknown> | undefined = cache.frontmatter;
    const fmTags: unknown = fm?.tags ?? fm?.tag;
    if (Array.isArray(fmTags)) {
      for (const t of fmTags) {
        const clean = String(t ?? "").trim().replace(/^#+/, "");
        if (clean) tagSet.add(clean);
      }
    } else if (typeof fmTags === "string") {
      for (const t of fmTags.split(/[,\s]+/)) {
        const clean = t.trim().replace(/^#+/, "");
        if (clean) tagSet.add(clean);
      }
    }
    if (cache.tags) {
      for (const tc of cache.tags) {
        const clean = tc.tag.trim().replace(/^#+/, "");
        if (clean) tagSet.add(clean);
      }
    }
  }
  return Array.from(tagSet).sort((a, b) => a.localeCompare(b));
}

export function openTagsPopover(opts: {
  triggerEl: HTMLElement | null;
  clientX: number;
  clientY: number;
  accentColor: string;
  pureTasksTags: string[];
  getVaultTags: () => string[];
  includeFullVault: boolean;
  onToggleIncludeFullVault: (val: boolean) => void;
  selectedTags: string[];
  onToggleTag: (tag: string, nextChecked: boolean) => void;
  onClearTags?: () => void;
  onClose?: () => void;
}): () => void {
  const rect = opts.triggerEl?.getBoundingClientRect();
  const hostEl = (opts.triggerEl?.closest(".modal-container") as HTMLElement | null) ?? document.body;
  const pop = hostEl.createDiv({ cls: "pt-col-popover pt-proj-picker-pop pt-tag-picker-pop" });
  pop.addEventListener("mousedown", (ev) => ev.stopPropagation());
  pop.addEventListener("click", (ev) => ev.stopPropagation());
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
    attr: { type: "text", placeholder: "Filter or add tag...", "aria-label": "Filter or add tag" },
  });

  const listEl = pop.createDiv({ cls: "pt-pp-list" });
  const footEl = pop.createDiv({ cls: "pt-tag-pop-foot" });

  let includeVault = opts.includeFullVault;
  let cachedVaultTags: string[] | null = null;
  const selectedSet = new Set(opts.selectedTags);
  const customAdded = new Set<string>();

  let closed = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener("mousedown", onOutside);
    document.removeEventListener("keydown", onKey);
    pop.remove();
    opts.onClose?.();
  };

  const getPool = (): string[] => {
    const merged = new Set<string>([...opts.pureTasksTags, ...selectedSet, ...customAdded]);
    if (includeVault) {
      if (!cachedVaultTags) cachedVaultTags = opts.getVaultTags();
      for (const t of cachedVaultTags) merged.add(t);
    }
    return Array.from(merged).sort((a, b) => a.localeCompare(b));
  };

  let topAction: (() => void) | null = null;

  const renderFooter = () => {
    footEl.empty();
    const scopeBtn = footEl.createEl("button", {
      cls: `pt-tag-pop-scope ${includeVault ? "is-on" : ""}`,
      attr: { type: "button", "aria-pressed": String(includeVault) },
    });
    const dot = scopeBtn.createSpan({ cls: "pt-tag-pop-check" });
    if (includeVault) setIcon(dot, "check");
    scopeBtn.createSpan({ text: "Full Vault" });
    scopeBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      includeVault = !includeVault;
      opts.onToggleIncludeFullVault(includeVault);
      renderAll();
    });

    if (selectedSet.size > 0 && opts.onClearTags) {
      const clearBtn = footEl.createEl("button", {
        cls: "pt-tag-pop-clear",
        text: "Clear",
        attr: { type: "button" },
      });
      clearBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        selectedSet.clear();
        opts.onClearTags?.();
        renderAll();
      });
    }
  };

  const renderList = () => {
    listEl.empty();
    topAction = null;
    const rawQ = filterInput.value.trim().replace(/^#+/, "");
    const q = rawQ.toLowerCase();
    const pool = getPool();
    const matches = q ? pool.filter((tg) => tg.toLowerCase().includes(q)) : pool;
    const exactExists = Boolean(rawQ) && pool.some((tg) => tg.toLowerCase() === q);

    if (rawQ && !exactExists) {
      const addNew = () => {
        customAdded.add(rawQ);
        selectedSet.add(rawQ);
        opts.onToggleTag(rawQ, true);
        filterInput.value = "";
        renderAll();
        filterInput.focus();
      };
      topAction = addNew;
      const createBtn = listEl.createEl("button", {
        cls: "pt-col-pop-item pt-tag-pop-create",
        attr: { type: "button" },
      });
      const pIco = createBtn.createSpan({ cls: "pt-col-pop-ico" });
      setIcon(pIco, "plus");
      createBtn.createSpan({ cls: "pt-col-pop-lbl", text: `Add "${rawQ}"` });
      createBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        addNew();
      });
    }

    for (const tg of matches) {
      const isChecked = selectedSet.has(tg);
      const toggleThis = () => {
        const nextChecked = !selectedSet.has(tg);
        if (nextChecked) selectedSet.add(tg);
        else selectedSet.delete(tg);
        opts.onToggleTag(tg, nextChecked);
        renderAll();
      };
      if (!topAction) topAction = toggleThis;

      const btn = listEl.createEl("button", {
        cls: `pt-col-pop-item ${isChecked ? "is-selected" : ""}`,
        attr: { type: "button" },
      });
      btn.createSpan({ cls: "pt-col-pop-lbl", text: tg });
      if (isChecked) {
        const chk = btn.createSpan({ cls: "pt-pp-check" });
        setIcon(chk, "check");
      }
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        toggleThis();
      });
    }

    if (matches.length === 0 && !rawQ) {
      listEl.createDiv({ cls: "pt-pp-empty", text: "No tags yet — type to add one" });
    }
  };

  const renderAll = () => {
    renderList();
    renderFooter();
  };

  filterInput.addEventListener("input", renderList);
  filterInput.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      ev.stopPropagation();
      topAction?.();
    }
  });
  renderAll();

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
        text: this.pickedTags.size > 0 ? Array.from(this.pickedTags).join(", ") : "Tags",
      });
      tagsBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        openTagsPopover({
          triggerEl: tagsBtn,
          clientX: e.clientX,
          clientY: e.clientY,
          accentColor: this.plugin.settings.accentColor || "#3f4a5a",
          pureTasksTags: this.vaultTags,
          getVaultTags: () => getAllVaultTags(this.app),
          includeFullVault: Boolean(this.plugin.settings.includeVaultTags),
          onToggleIncludeFullVault: (val) => {
            this.plugin.settings.includeVaultTags = val;
            void this.plugin.saveSettings();
          },
          selectedTags: Array.from(this.pickedTags),
          onToggleTag: (tg, nextChecked) => {
            if (nextChecked) this.pickedTags.add(tg);
            else this.pickedTags.delete(tg);
            renderPills();
            updatePreview();
          },
          onClearTags: () => {
            this.pickedTags.clear();
            renderPills();
            updatePreview();
          },
        });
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
          onCreateProject: async (name) =>
            createProjectEntry(this.app, this.plugin.settings.tasksFolder, this.projects, name),
          onCreateSection: async (proj, secName) => {
            const map = this.plugin.settings.projectSections ?? {};
            const arr = map[proj.folderPath] ?? [];
            if (!arr.some((s) => s.toLowerCase() === secName.toLowerCase())) {
              map[proj.folderPath] = [...arr, secName];
              this.plugin.settings.projectSections = map;
              await this.plugin.saveSettings();
            }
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
