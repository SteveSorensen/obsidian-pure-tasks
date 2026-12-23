import { App, Modal, Notice, setIcon } from "obsidian";
import type PureTasksPlugin from "./main";
import { AiShoppingSuggestion, aiBuildShoppingList } from "./ai";
import {
  ShoppingData,
  UNASSIGNED_STORE,
  addShoppingItem,
} from "./shopping";

export class ShoppingAiModal extends Modal {
  private plugin: PureTasksPlugin;
  private data: ShoppingData;
  private onDone: () => Promise<void>;
  private suggestions: AiShoppingSuggestion[] = [];
  private loading = false;
  private promptText = "";
  private resultsWrap: HTMLElement | null = null;
  private footerBtn: HTMLButtonElement | null = null;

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
    modalEl.addClass("pt-modal", "pt-shopping-ai-modal");

    const header = contentEl.createDiv({ cls: "pt-modal-header" });
    const titleWrap = header.createDiv({ cls: "pt-modal-title-row" });
    const ico = titleWrap.createSpan({ cls: "pt-modal-title-ico" });
    setIcon(ico, "sparkles");
    titleWrap.createEl("h2", { text: "AI Shopping Planner" });

    contentEl.createEl("p", {
      cls: "pt-modal-sub",
      text: "Describe meals, upcoming events, or ask for your usual restock items. Suggestions use your Pantry catalog and purchase history.",
    });

    const quickRow = contentEl.createDiv({ cls: "pt-shop-ai-presets" });
    const presets = [
      { label: "Usual Weekly Restock", prompt: "Build my usual weekly restock list from my purchase history and everyday staples." },
      { label: "Costco Bulk Run", prompt: "Suggest a Costco warehouse restock run from my catalog and history." },
      { label: "Healthy Weeknight Dinners", prompt: "Suggest groceries for 4 easy high-protein weeknight dinners using items from my catalog." },
    ];

    const input = contentEl.createEl("textarea", {
      cls: "pt-shop-ai-textarea",
      attr: {
        rows: "3",
        placeholder: "e.g. Taco night + usual weekly staples for Costco and Kings...",
      },
    });
    input.value = this.promptText;
    input.addEventListener("input", () => {
      this.promptText = input.value;
    });

    for (const p of presets) {
      const chip = quickRow.createEl("button", {
        cls: "pt-shop-ai-preset",
        text: p.label,
        attr: { type: "button" },
      });
      chip.addEventListener("click", () => {
        this.promptText = p.prompt;
        input.value = p.prompt;
        void this.runGenerate(genBtn);
      });
    }

    const actionRow = contentEl.createDiv({ cls: "pt-shop-ai-action-row" });
    const genBtn = actionRow.createEl("button", {
      cls: "pt-btn pt-btn-primary",
      text: "Generate Suggestions",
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

    const footer = contentEl.createDiv({ cls: "pt-modal-footer" });
    const cancelBtn = footer.createEl("button", {
      cls: "pt-btn",
      text: "Cancel",
      attr: { type: "button" },
    });
    cancelBtn.addEventListener("click", () => this.close());

    this.footerBtn = footer.createEl("button", {
      cls: "pt-btn pt-btn-primary",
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
        new Notice(`Added ${added} shopping ${added === 1 ? "item" : "items"}.`);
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
      genBtn.setText("Generate Suggestions");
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
}
