import { App, Modal, Notice, setIcon } from "obsidian";
import type PureTasksPlugin from "./main";
import {
  FilterField,
  FilterOperator,
  FilterRule,
  GroupMode,
  LayoutMode,
  PRIORITY_LABELS,
  PriorityLevel,
  PureProject,
  PureTask,
  SavedFilter,
  SortMode,
  SwimlaneMode,
  TASK_STATUSES,
} from "./types";
import { evaluateFilter, FIELD_OPERATORS, FILTER_FIELD_LABELS } from "./filters";

export class FilterEditorModal extends Modal {
  private plugin: PureTasksPlugin;
  private allTasks: PureTask[];
  private projects: PureProject[];
  private existing: SavedFilter | null;
  private onSave: (filter: SavedFilter) => Promise<void>;
  private onDelete?: (filterId: string) => Promise<void>;

  private name: string;
  private matchMode: "all" | "any";
  private favorite: boolean;
  private rules: FilterRule[];
  private defaultLayout: LayoutMode | "";
  private defaultGroupMode: GroupMode | "";
  private defaultSwimlaneMode: SwimlaneMode | "";
  private defaultSortMode: SortMode | "";

  constructor(
    app: App,
    plugin: PureTasksPlugin,
    allTasks: PureTask[],
    projects: PureProject[],
    existing: SavedFilter | null,
    onSave: (filter: SavedFilter) => Promise<void>,
    onDelete?: (filterId: string) => Promise<void>
  ) {
    super(app);
    this.plugin = plugin;
    this.allTasks = allTasks;
    this.projects = projects;
    this.existing = existing;
    this.onSave = onSave;
    this.onDelete = onDelete;

    this.name = existing?.name ?? "";
    this.matchMode = existing?.matchMode ?? "all";
    this.favorite = Boolean(existing?.favorite);
    this.rules =
      existing && existing.rules.length > 0
        ? existing.rules.map((r) => ({ ...r }))
        : [{ field: "dueDate", operator: "no_date" }];
    this.defaultLayout = existing?.defaultLayout ?? "";
    this.defaultGroupMode = existing?.defaultGroupMode ?? "";
    this.defaultSwimlaneMode = existing?.defaultSwimlaneMode ?? "";
    this.defaultSortMode = existing?.defaultSortMode ?? "";
  }

  onOpen(): void {
    this.modalEl.addClass("pt-filter-modal-shell");
    this.renderModal();
  }

  private buildDraft(): SavedFilter {
    return {
      id: this.existing?.id || `flt-${Date.now()}`,
      name: this.name.trim() || "Untitled Filter",
      matchMode: this.matchMode,
      rules: this.rules.map((r) => ({ ...r })),
      favorite: this.favorite,
      defaultLayout: this.defaultLayout || undefined,
      defaultGroupMode: this.defaultGroupMode || undefined,
      defaultSwimlaneMode: this.defaultSwimlaneMode || undefined,
      defaultSortMode: this.defaultSortMode || undefined,
    };
  }

  private getMatchCount(): number {
    const draft = this.buildDraft();
    const includesStatusRule = this.rules.some((r) => r.field === "status");
    return this.allTasks.filter(
      (t) =>
        !t.isActiveChecklist &&
        (includesStatusRule || !t.completed) &&
        evaluateFilter(t, draft)
    ).length;
  }

  private collectAllTypes(): string[] {
    const set = new Set<string>();
    for (const t of this.allTasks) {
      if (t.isYamlNote && t.section) set.add(t.section);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }

  private collectAllTags(): string[] {
    const set = new Set<string>();
    for (const t of this.allTasks) {
      for (const tag of t.tags) set.add(tag);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }

  private collectAllYamlKeys(): string[] {
    const skip = new Set(["position", "title"]);
    const set = new Set<string>();
    for (const t of this.allTasks) {
      if (!t.rawFrontmatter) continue;
      for (const k of Object.keys(t.rawFrontmatter)) {
        if (!skip.has(k.toLowerCase())) set.add(k);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }

  private renderModal(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("pt-filter-modal");
    const accent = this.plugin.settings.accentColor || "#3f4a5a";
    contentEl.style.setProperty("--pt-accent", accent);
    contentEl.style.setProperty("--pt-accent-soft", `color-mix(in srgb, ${accent} 12%, transparent)`);

    const isSavedExisting = Boolean(
      this.existing &&
        this.plugin.settings.savedFilters.some((f) => f.id === this.existing!.id)
    );

    const head = contentEl.createDiv({ cls: "pt-fm-head" });
    head.createEl("h3", {
      cls: "pt-modal-title",
      text: isSavedExisting ? "Edit Filter" : "New Filter",
    });

    const previewBadge = head.createSpan({ cls: "pt-fm-preview" });
    const updatePreview = () => {
      const count = this.getMatchCount();
      const includesStatusRule = this.rules.some((r) => r.field === "status");
      const noun = includesStatusRule ? (count === 1 ? "task" : "tasks") : count === 1 ? "open task" : "open tasks";
      previewBadge.setText(`Matches ${count} ${noun}`);
    };
    updatePreview();

    // Name & Favorite row
    const nameRow = contentEl.createDiv({ cls: "pt-fm-name-row" });
    const nameInput = nameRow.createEl("input", {
      cls: "pt-quick-input pt-fm-name-input",
      attr: { type: "text", placeholder: "Filter name (e.g. Priority & No Date)" },
    });
    nameInput.value = this.name;
    nameInput.addEventListener("input", () => {
      this.name = nameInput.value;
    });

    const favLabel = nameRow.createEl("label", { cls: "pt-fm-fav-toggle" });
    const favCheck = favLabel.createEl("input", { attr: { type: "checkbox" } });
    favCheck.checked = this.favorite;
    favCheck.addEventListener("change", () => {
      this.favorite = favCheck.checked;
    });
    favLabel.createSpan({ text: "Favorite" });

    // Match Mode
    const matchRow = contentEl.createDiv({ cls: "pt-fm-match-row" });
    matchRow.createSpan({ text: "Match" });
    const matchSel = matchRow.createEl("select", { cls: "pt-fm-select" });
    const optAll = matchSel.createEl("option", { text: "ALL rules (AND)", attr: { value: "all" } });
    const optAny = matchSel.createEl("option", { text: "ANY rule (OR)", attr: { value: "any" } });
    if (this.matchMode === "all") optAll.selected = true;
    else optAny.selected = true;
    matchSel.addEventListener("change", () => {
      this.matchMode = matchSel.value as "all" | "any";
      updatePreview();
    });

    // Rules Container
    const rulesList = contentEl.createDiv({ cls: "pt-fm-rules" });
    const allTypes = this.collectAllTypes();
    const allTags = this.collectAllTags();
    const allYamlKeys = this.collectAllYamlKeys();

    // Datalists for suggestions
    const makeDatalist = (id: string, values: string[]) => {
      const dl = contentEl.createEl("datalist", { attr: { id } });
      for (const v of values) dl.createEl("option", { attr: { value: v } });
    };
    makeDatalist("pt-dl-types", allTypes);
    makeDatalist("pt-dl-tags", allTags);
    makeDatalist("pt-dl-yaml-keys", allYamlKeys);
    makeDatalist("pt-dl-projects", this.projects.map((p) => p.name));

    this.rules.forEach((rule, idx) => {
      const row = rulesList.createDiv({ cls: "pt-rule-row" });

      // Field dropdown
      const fieldSel = row.createEl("select", { cls: "pt-fm-select pt-rule-field" });
      for (const fKey of Object.keys(FILTER_FIELD_LABELS) as FilterField[]) {
        const opt = fieldSel.createEl("option", {
          text: FILTER_FIELD_LABELS[fKey],
          attr: { value: fKey },
        });
        if (rule.field === fKey) opt.selected = true;
      }
      fieldSel.addEventListener("change", () => {
        const nextField = fieldSel.value as FilterField;
        const firstOp = FIELD_OPERATORS[nextField][0].op;
        this.rules[idx] = {
          field: nextField,
          operator: firstOp,
          value:
            nextField === "priority"
              ? "3"
              : nextField === "status"
              ? "Todo"
              : nextField === "project"
              ? this.projects[0]?.name ?? ""
              : "",
          yamlKey: nextField === "yaml" ? allYamlKeys[0] ?? "" : undefined,
        };
        this.renderModal();
      });

      // Custom YAML key input
      if (rule.field === "yaml") {
        const keyInput = row.createEl("input", {
          cls: "pt-fm-input pt-rule-yaml-key",
          attr: { type: "text", placeholder: "YAML key", list: "pt-dl-yaml-keys" },
        });
        keyInput.value = rule.yamlKey ?? "";
        keyInput.addEventListener("input", () => {
          this.rules[idx].yamlKey = keyInput.value;
          updatePreview();
        });
      }

      // Operator dropdown
      const ops = FIELD_OPERATORS[rule.field];
      const opSel = row.createEl("select", { cls: "pt-fm-select pt-rule-op" });
      for (const spec of ops) {
        const opt = opSel.createEl("option", { text: spec.label, attr: { value: spec.op } });
        if (rule.operator === spec.op) opt.selected = true;
      }
      opSel.addEventListener("change", () => {
        this.rules[idx].operator = opSel.value as FilterOperator;
        this.renderModal();
      });

      const currentSpec = ops.find((s) => s.op === rule.operator) ?? ops[0];

      // Value control (if needed)
      if (currentSpec.needsValue) {
        const kind = currentSpec.valueKind || "text";
        if (kind === "priority") {
          const valSel = row.createEl("select", { cls: "pt-fm-select pt-rule-val" });
          for (const lvl of [4, 3, 2, 1, 0] as PriorityLevel[]) {
            const opt = valSel.createEl("option", {
              text: PRIORITY_LABELS[lvl],
              attr: { value: String(lvl) },
            });
            if (String(lvl) === String(rule.value ?? "3")) opt.selected = true;
          }
          if (rule.value === undefined || rule.value === "") this.rules[idx].value = "3";
          valSel.addEventListener("change", () => {
            this.rules[idx].value = valSel.value;
            updatePreview();
          });
        } else if (kind === "status") {
          const valSel = row.createEl("select", { cls: "pt-fm-select pt-rule-val" });
          for (const st of TASK_STATUSES) {
            const opt = valSel.createEl("option", { text: st, attr: { value: st } });
            if (st.toLowerCase() === (rule.value ?? "todo").toLowerCase()) opt.selected = true;
          }
          if (!rule.value) this.rules[idx].value = "Todo";
          valSel.addEventListener("change", () => {
            this.rules[idx].value = valSel.value;
            updatePreview();
          });
        } else if (kind === "project") {
          const valSel = row.createEl("select", { cls: "pt-fm-select pt-rule-val" });
          for (const p of this.projects) {
            const opt = valSel.createEl("option", { text: p.name, attr: { value: p.name } });
            if (p.name.toLowerCase() === (rule.value ?? "").toLowerCase()) opt.selected = true;
          }
          if (!rule.value && this.projects.length > 0) this.rules[idx].value = this.projects[0].name;
          valSel.addEventListener("change", () => {
            this.rules[idx].value = valSel.value;
            updatePreview();
          });
        } else if (kind === "date") {
          const dateInput = row.createEl("input", {
            cls: "pt-fm-input pt-rule-val",
            attr: { type: "date" },
          });
          dateInput.value = rule.value ?? "";
          dateInput.addEventListener("change", () => {
            this.rules[idx].value = dateInput.value;
            updatePreview();
          });
        } else if (kind === "number") {
          const numInput = row.createEl("input", {
            cls: "pt-fm-input pt-rule-val",
            attr: { type: "number", min: "0", placeholder: "Days (e.g. 14)" },
          });
          numInput.value = rule.value ?? "7";
          if (!rule.value) this.rules[idx].value = "7";
          numInput.addEventListener("input", () => {
            this.rules[idx].value = numInput.value;
            updatePreview();
          });
        } else {
          const listId =
            rule.field === "type"
              ? "pt-dl-types"
              : rule.field === "tags"
              ? "pt-dl-tags"
              : rule.field === "project"
              ? "pt-dl-projects"
              : undefined;
          const placeholder =
            rule.field === "type"
              ? "Type & Enter..."
              : rule.field === "tags"
              ? "Tag & Enter..."
              : rule.field === "project"
              ? "Project & Enter..."
              : rule.field === "title"
              ? "Word & Enter..."
              : rule.field === "recurrence"
              ? "Pattern & Enter..."
              : "Value & Enter...";

          const pillsBox = row.createDiv({ cls: "pt-fm-pills-box pt-rule-val" });
          const parseValues = (raw: string | undefined): string[] =>
            (raw ?? "")
              .split(",")
              .map((s) => (rule.field === "tags" ? s.trim().replace(/^#+/, "") : s.trim()))
              .filter(Boolean);
          let terms = parseValues(rule.value);

          const syncValue = (draft = "") => {
            const cleanDraft = rule.field === "tags" ? draft.trim().replace(/^#+/, "") : draft.trim();
            const combined = cleanDraft
              ? Array.from(new Set([...terms, cleanDraft]))
              : terms;
            this.rules[idx].value = combined.join(", ");
            updatePreview();
          };

          const renderPillsBox = (focusInput = false) => {
            pillsBox.empty();
            for (const term of terms) {
              const pill = pillsBox.createSpan({ cls: "pt-fm-val-pill" });
              pill.createSpan({ text: term });
              const xBtn = pill.createEl("button", {
                cls: "pt-fm-val-pill-rm",
                text: "×",
                attr: { type: "button", "aria-label": `Remove ${term}` },
              });
              xBtn.addEventListener("click", (ev) => {
                ev.stopPropagation();
                terms = terms.filter((t) => t !== term);
                syncValue();
                renderPillsBox(true);
              });
            }

            const valInput = pillsBox.createEl("input", {
              cls: "pt-fm-pill-input",
              attr: listId
                ? { type: "text", placeholder: terms.length > 0 ? "Add..." : placeholder, list: listId }
                : { type: "text", placeholder: terms.length > 0 ? "Add..." : placeholder },
            });

            const commitDraft = (refocus: boolean) => {
              const raw = valInput.value;
              const additions = parseValues(raw);
              if (additions.length > 0) {
                for (const a of additions) {
                  if (!terms.some((t) => t.toLowerCase() === a.toLowerCase())) {
                    terms.push(a);
                  }
                }
                valInput.value = "";
                syncValue();
                renderPillsBox(refocus);
              } else {
                syncValue();
              }
            };

            valInput.addEventListener("input", () => {
              if (valInput.value.includes(",")) {
                commitDraft(true);
              } else {
                syncValue(valInput.value);
              }
            });
            valInput.addEventListener("keydown", (ev) => {
              if (ev.key === "Enter" || ev.key === ",") {
                ev.preventDefault();
                ev.stopPropagation();
                commitDraft(true);
              } else if (ev.key === "Backspace" && !valInput.value && terms.length > 0) {
                terms.pop();
                syncValue();
                renderPillsBox(true);
              }
            });
            valInput.addEventListener("blur", () => {
              commitDraft(false);
            });

            if (focusInput) {
              window.setTimeout(() => valInput.focus(), 0);
            }
          };

          pillsBox.addEventListener("click", () => {
            pillsBox.querySelector<HTMLInputElement>(".pt-fm-pill-input")?.focus();
          });

          renderPillsBox(false);
        }
      }

      // Remove rule button
      const rmBtn = row.createEl("button", {
        cls: "pt-mini-btn pt-mini-danger",
        attr: { title: "Remove rule" },
      });
      setIcon(rmBtn, "x");
      rmBtn.addEventListener("click", () => {
        this.rules.splice(idx, 1);
        this.renderModal();
      });
    });

    const addRuleBtn = contentEl.createEl("button", { cls: "pt-inline-add-btn" });
    const addIco = addRuleBtn.createSpan({ cls: "pt-inline-add-ico" });
    setIcon(addIco, "plus");
    addRuleBtn.createSpan({ text: "Add Rule" });
    addRuleBtn.addEventListener("click", () => {
      this.rules.push({ field: "priority", operator: "has_priority" });
      this.renderModal();
    });

    // Optional Saved View Defaults
    const viewSec = contentEl.createDiv({ cls: "pt-fm-view-sec" });
    viewSec.createDiv({ cls: "pt-style-label", text: "Default View Settings (optional)" });
    const viewGrid = viewSec.createDiv({ cls: "pt-fm-view-grid" });

    const addViewSelect = (
      label: string,
      value: string,
      options: Array<{ val: string; text: string }>,
      onChange: (v: string) => void
    ) => {
      const col = viewGrid.createDiv({ cls: "pt-fm-view-col" });
      col.createSpan({ cls: "pt-fm-view-lbl", text: label });
      const sel = col.createEl("select", { cls: "pt-fm-select" });
      for (const o of options) {
        const opt = sel.createEl("option", { text: o.text, attr: { value: o.val } });
        if (o.val === value) opt.selected = true;
      }
      sel.addEventListener("change", () => onChange(sel.value));
    };

    addViewSelect(
      "Layout",
      this.defaultLayout,
      [
        { val: "", text: "Keep current" },
        { val: "list", text: "List" },
        { val: "board", text: "Board" },
        { val: "calendar", text: "Calendar" },
        { val: "table", text: "Table" },
      ],
      (v) => (this.defaultLayout = v as LayoutMode | "")
    );

    addViewSelect(
      "Grouping",
      this.defaultGroupMode,
      [
        { val: "", text: "Keep current" },
        { val: "default", text: "Section" },
        { val: "none", text: "None" },
        { val: "status", text: "Status" },
        { val: "project", text: "Project" },
        { val: "priority", text: "Priority" },
        { val: "dueDate", text: "Due Date" },
        { val: "recurrence", text: "Recurrence" },
        { val: "tag", text: "Tag" },
      ],
      (v) => (this.defaultGroupMode = v as GroupMode | "")
    );

    addViewSelect(
      "Swimlanes (Board)",
      this.defaultSwimlaneMode,
      [
        { val: "", text: "Keep current" },
        { val: "none", text: "None" },
        { val: "section", text: "Section" },
        { val: "project", text: "Project" },
        { val: "priority", text: "Priority" },
        { val: "tag", text: "Tag" },
      ],
      (v) => (this.defaultSwimlaneMode = v as SwimlaneMode | "")
    );

    addViewSelect(
      "Sorting",
      this.defaultSortMode,
      [
        { val: "", text: "Keep current" },
        { val: "default", text: "Default" },
        { val: "priority", text: "Priority" },
        { val: "dueDate", text: "Due Date" },
        { val: "title", text: "Name (A–Z)" },
      ],
      (v) => (this.defaultSortMode = v as SortMode | "")
    );

    // Footer
    const footer = contentEl.createDiv({ cls: "pt-modal-footer" });
    if (isSavedExisting && this.onDelete) {
      const delBtn = footer.createEl("button", { cls: "pt-btn pt-btn-danger", text: "Delete" });
      delBtn.addEventListener("click", () => { void (async () => {
        await this.onDelete!(this.existing!.id);
        this.close();
      })(); });
      footer.createDiv({ cls: "pt-flex-1" });
    }
    const cancelBtn = footer.createEl("button", { cls: "pt-btn", text: "Cancel" });
    const saveBtn = footer.createEl("button", { cls: "pt-btn pt-btn-primary", text: "Save Filter" });

    cancelBtn.addEventListener("click", () => this.close());
    saveBtn.addEventListener("click", () => { void (async () => {
      if (!this.name.trim()) {
        new Notice("Please enter a filter name.");
        nameInput.focus();
        return;
      }
      await this.onSave(this.buildDraft());
      this.close();
    })(); });
  }
}
