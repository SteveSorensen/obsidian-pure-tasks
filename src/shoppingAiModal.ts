import { App, Modal, setIcon } from "obsidian";
import type PureTasksPlugin from "./main";
import { AiShoppingSuggestion, aiBuildShoppingList } from "./ai";
import {
  DEFAULT_PURE_AI_MODELS,
  PureAiModelOption,
  PureAiProvider,
} from "./aiKit/pureAiTypes";
import { getCachedPureAiModels, listPureAiModels } from "./aiKit/pureAiCore";
import {
  ShoppingData,
  UNASSIGNED_STORE,
  addShoppingItem,
} from "./shopping";
import { attachModalCornerResizer } from "./taskDetailModal";

const SHOPPING_AI_SKILLS: Array<{ id: string; label: string; prompt: string }> = [
  { id: "custom", label: "Custom Prompt", prompt: "" },
  {
    id: "weekly",
    label: "Usual Weekly Restock",
    prompt: "Build my usual weekly restock list from my purchase history and everyday staples.",
  },
  {
    id: "costco",
    label: "Costco Bulk Run",
    prompt: "Suggest a Costco warehouse restock run from my catalog and history.",
  },
  {
    id: "dinners",
    label: "Healthy Weeknight Dinners",
    prompt: "Suggest groceries for 4 easy high-protein weeknight dinners using items from my catalog.",
  },
  {
    id: "hosting",
    label: "Weekend Hosting / BBQ",
    prompt: "Build a shopping list for hosting dinner and snacks for 6 people using my preferred stores.",
  },
];

export class ShoppingAiModal extends Modal {
  private plugin: PureTasksPlugin;
  private data: ShoppingData;
  private onDone: () => Promise<void>;
  private suggestions: AiShoppingSuggestion[] = [];
  private loading = false;
  private promptText = "";
  private resultsWrap: HTMLElement | null = null;
  private footerBtn: HTMLButtonElement | null = null;
  private resizeCleanup: (() => void) | null = null;

  constructor(
    app: App,
    plugin: PureTasksPlugin,
    data: ShoppingData,
    onDone: () => Promise<void>
  ) {
    super(app);
    this.plugin = plugin;
    this.data = data;
    this.onDone = onDone;
  }

  onOpen(): void {
    const { contentEl, modalEl } = this;
    contentEl.empty();
    modalEl.addClass("pure-ai-modal-shell");
    contentEl.addClass("pure-ai-modal");
    this.resizeCleanup = attachModalCornerResizer(modalEl, { minWidth: 460, minHeight: 320 });

    const head = contentEl.createDiv({ cls: "pure-ai-head" });
    const titleWrap = head.createDiv({ cls: "pure-ai-title-wrap" });
    const ico = titleWrap.createSpan({ cls: "pure-ai-ico" });
    setIcon(ico, "sparkles");
    titleWrap.createEl("h2", { cls: "pure-ai-title", text: "Pure Tasks Shopping AI" });

    // Consistent 2-column Skill + Model dropdown controls (matches Pure AI Kit)
    const controls = contentEl.createDiv({ cls: "pure-ai-controls" });

    const skillCol = controls.createDiv({ cls: "pure-ai-field" });
    skillCol.createDiv({ cls: "pure-ai-field-lbl", text: "AI Skill" });
    const skillSel = skillCol.createEl("select", { cls: "pure-ai-select" });
    for (const sk of SHOPPING_AI_SKILLS) {
      skillSel.createEl("option", { value: sk.id, text: sk.label });
    }

    const modelCol = controls.createDiv({ cls: "pure-ai-field" });
    modelCol.createDiv({ cls: "pure-ai-field-lbl", text: "Model" });
    const modelSel = modelCol.createEl("select", { cls: "pure-ai-select" });
    const provider: PureAiProvider = this.plugin.settings.aiProvider || "gemini";
    const savedModel = (this.plugin.settings.aiModel || "").trim() || DEFAULT_PURE_AI_MODELS[provider];

    const populateModels = (models: PureAiModelOption[]) => {
      modelSel.empty();
      const ids = new Set(models.map((m) => m.id));
      if (!ids.has(savedModel)) {
        modelSel.createEl("option", { value: savedModel, text: savedModel });
      }
      for (const m of models) {
        modelSel.createEl("option", { value: m.id, text: m.label });
      }
      modelSel.value = this.plugin.settings.aiModel || savedModel;
    };

    const cached = getCachedPureAiModels(provider);
    if (cached) {
      populateModels(cached);
    } else {
      modelSel.createEl("option", { value: savedModel, text: savedModel });
      void listPureAiModels(provider, this.plugin.settings.aiApiKey)
        .then((models) => {
          if (models.length > 0) populateModels(models);
        })
        .catch(() => {
          // Keep current model
        });
    }

    modelSel.addEventListener("change", () => {
      const next = modelSel.value.trim();
      if (!next) return;
      this.plugin.settings.aiModel = next;
      void this.plugin.saveSettings();
    });

    const input = contentEl.createEl("textarea", {
      cls: "pure-ai-textarea",
      attr: {
        rows: "3",
        placeholder: "Pick a Skill above or describe meals & staples (e.g. Taco night + Costco restock)...",
      },
    });
    input.value = this.promptText;
    input.addEventListener("input", () => {
      this.promptText = input.value;
    });

    skillSel.addEventListener("change", () => {
      const chosen = SHOPPING_AI_SKILLS.find((s) => s.id === skillSel.value);
      if (chosen) {
        this.promptText = chosen.prompt;
        input.value = chosen.prompt;
        input.focus();
      }
    });

    const actionRow = contentEl.createDiv({ cls: "pt-shop-ai-action-row" });
    const genBtn = actionRow.createEl("button", {
      cls: "pure-ai-btn-primary",
      text: "Generate List",
      attr: { type: "button" },
    });
    genBtn.addEventListener("click", () => {
      void this.runGenerate(genBtn);
    });

    input.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        void this.runGenerate(genBtn);
      }
    });

    this.resultsWrap = contentEl.createDiv({ cls: "pt-shop-ai-results" });

    const footer = contentEl.createDiv({ cls: "pure-ai-footer" });
    footer.createSpan({ cls: "pure-ai-hint", text: "⌘↵ to generate" });
    const footerBtns = footer.createDiv({ cls: "pure-ai-footer-btns" });
    const cancelBtn = footerBtns.createEl("button", {
      cls: "pure-ai-btn",
      text: "Cancel",
      attr: { type: "button" },
    });
    cancelBtn.addEventListener("click", () => this.close());

    this.footerBtn = footerBtns.createEl("button", {
      cls: "pure-ai-btn-primary",
      text: "Add Selected",
      attr: { type: "button" },
    });
    this.footerBtn.disabled = true;
    this.footerBtn.addEventListener("click", () => {
      void (async () => {
        const chosen = this.suggestions.filter((s) => s.selected);
        if (chosen.length === 0) return;
        const folder = this.plugin.settings.shoppingFolder || `${this.plugin.settings.tasksFolder}/Shopping`;
        let added = 0;
        for (const item of chosen) {
          const ok = await addShoppingItem(this.app, folder, item.title, item.store);
          if (ok) added++;
        }
        this.close();
        await this.onDone();
      })();
    });

    window.setTimeout(() => input.focus(), 40);
  }

  private async runGenerate(genBtn: HTMLButtonElement): Promise<void> {
    if (this.loading) return;
    this.loading = true;
    genBtn.disabled = true;
    genBtn.setText("Thinking...");
    if (this.resultsWrap) {
      this.resultsWrap.empty();
      this.resultsWrap.createDiv({ cls: "pt-shop-ai-status", text: "Building your list from catalog & purchase history..." });
    }

    try {
      const storeNames = this.data.stores
        .filter((s) => !s.isUnassigned)
        .map((s) => s.name);
      const alreadyOnList = this.data.stores.flatMap((s) =>
        s.items.filter((i) => !i.completed).map((i) => i.title)
      );

      this.suggestions = await aiBuildShoppingList(
        this.plugin.settings,
        this.promptText,
        {
          stores: storeNames.length > 0 ? storeNames : ["Costco", "Kings", "Walmart", "Sam's"],
          catalog: this.data.catalog.map((c) => ({
            title: c.title,
            department: c.department,
            defaultStore: c.defaultStore,
          })),
          recentHistory: this.data.history,
          alreadyOnList,
        }
      );
      this.renderResults();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (this.resultsWrap) {
        this.resultsWrap.empty();
        this.resultsWrap.createDiv({ cls: "pt-shop-ai-error", text: msg });
      }
    } finally {
      this.loading = false;
      genBtn.disabled = false;
      genBtn.setText("Generate List");
    }
  }

  private renderResults(): void {
    const wrap = this.resultsWrap;
    if (!wrap) return;
    wrap.empty();

    if (this.suggestions.length === 0) {
      wrap.createDiv({ cls: "pt-shop-ai-status", text: "No new items suggested." });
      if (this.footerBtn) this.footerBtn.disabled = true;
      return;
    }

    const storeNames = Array.from(
      new Set([
        ...this.data.stores.filter((s) => !s.isUnassigned).map((s) => s.name),
        UNASSIGNED_STORE,
      ])
    );

    const list = wrap.createDiv({ cls: "pt-shop-ai-list" });
    for (const s of this.suggestions) {
      const row = list.createDiv({ cls: `pt-shop-ai-row ${s.selected ? "is-selected" : ""}` });
      const cb = row.createEl("input", { attr: { type: "checkbox" } });
      cb.checked = s.selected;
      cb.addEventListener("change", () => {
        s.selected = cb.checked;
        row.toggleClass("is-selected", s.selected);
        this.updateFooterButton();
      });

      const info = row.createDiv({ cls: "pt-shop-ai-info" });
      info.createDiv({ cls: "pt-shop-ai-title", text: s.title });
      if (s.reason) {
        info.createDiv({ cls: "pt-shop-ai-reason", text: s.reason });
      }

      const sel = row.createEl("select", { cls: "pt-shop-ai-store-sel" });
      if (!storeNames.includes(s.store)) storeNames.push(s.store);
      for (const st of storeNames) {
        const opt = sel.createEl("option", { value: st, text: st });
        if (st === s.store) opt.selected = true;
      }
      sel.addEventListener("change", () => {
        s.store = sel.value;
      });
    }

    this.updateFooterButton();
  }

  private updateFooterButton(): void {
    if (!this.footerBtn) return;
    const count = this.suggestions.filter((s) => s.selected).length;
    this.footerBtn.disabled = count === 0;
    this.footerBtn.setText(count > 0 ? `Add ${count} ${count === 1 ? "Item" : "Items"}` : "Add Selected");
  }

  onClose(): void {
    this.resizeCleanup?.();
    this.resizeCleanup = null;
    this.contentEl.empty();
  }
}
