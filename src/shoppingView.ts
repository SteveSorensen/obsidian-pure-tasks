import { App, Menu, Modal, Notice, Platform, setIcon } from "obsidian";
import type PureTasksPlugin from "./main";
import { aiAssignStoresToItems, isAiEnabled } from "./ai";
import {
  CatalogItem,
  ShoppingData,
  ShoppingItem,
  ShoppingStore,
  UNASSIGNED_STORE,
  addCatalogAisle,
  addCatalogItem,
  addCatalogUsual,
  addRecurringItems,
  addShoppingItem,
  bulkMoveCatalogAisle,
  bulkRemoveCatalogItems,
  bulkSetCatalogDefaultStore,
  bulkSetCatalogRecurring,
  clearCompletedInStore,
  computeItemAutoRestockDays,
  createShoppingStore,
  deleteOrMergeCatalogAisle,
  deleteShoppingStore,
  dismissRestockSuggestion,
  moveShoppingItem,
  removeCatalogItem,
  removeCatalogUsual,
  removeShoppingItem,
  renameCatalogAisle,
  renameShoppingItem,
  renameShoppingStore,
  reorderCatalogAisles,
  restoreExcludedUsual,
  saveStoreOrder,
  setCatalogDefaultStore,
  setCatalogRecurring,
  setRestockDismissed,
  toggleShoppingItem,
  updateCatalogItem,
} from "./shopping";

interface ItemEditorOptions {
  mode: "list" | "pantry";
  title: string;
  aisle: string | null;
  inPantry: boolean;
  store: string;
  recurring: boolean;
  restockDays: number | null;
  restockOff: boolean;
  autoRestockDays: number | null;
  departments: string[];
  stores: string[];
  deleteLabel: string;
  onSave: (next: {
    title: string;
    aisle: string | null;
    store: string;
    recurring: boolean;
    restockMode: "auto" | "off" | "custom";
    restockDays: number | null;
  }) => Promise<void>;
  onDelete: () => Promise<void>;
}

/** Unified item editor used by Active List and Plan Trip (Pantry). */
class ShoppingItemEditorModal extends Modal {
  private opts: ItemEditorOptions;

  constructor(app: App, opts: ItemEditorOptions) {
    super(app);
    this.opts = opts;
  }

  onOpen(): void {
    const o = this.opts;
    const { contentEl, modalEl } = this;
    contentEl.empty();
    modalEl.addClass("pt-modal", "pt-shop-edit-modal");

    const head = contentEl.createDiv({ cls: "pt-shop-editor-head" });
    head.createEl("h2", { text: "Edit Item" });
    head.createSpan({
      cls: `pt-shop-editor-pill ${o.inPantry ? "is-pantry" : ""}`,
      text: o.inPantry ? "In Pantry" : "Not in Pantry",
    });

    contentEl.createDiv({ cls: "pt-shop-field-lbl", text: "Item Name" });
    const titleInput = contentEl.createEl("input", {
      cls: "pt-shop-modal-input pt-shop-editor-input",
      attr: { type: "text", value: o.title, placeholder: "Item name..." },
    });

    const grid = contentEl.createDiv({ cls: "pt-shop-editor-grid" });

    const aisleCol = grid.createDiv({ cls: "pt-shop-editor-col" });
    aisleCol.createDiv({ cls: "pt-shop-field-lbl", text: "Aisle" });
    const aisleSel = aisleCol.createEl("select", { cls: "pt-shop-modal-select" });
    if (o.mode === "list" && !o.inPantry) {
      aisleSel.createEl("option", { value: "", text: "Don't Add to Pantry" }).selected = true;
    }
    const depts = Array.from(new Set([...o.departments, ...(o.aisle ? [o.aisle] : [])]));
    for (const d of depts) {
      const opt = aisleSel.createEl("option", { value: d, text: d });
      if (o.aisle && d === o.aisle) opt.selected = true;
    }
    aisleSel.createEl("option", { value: "__NEW__", text: "+ New Aisle..." });
    const newAisleInput = aisleCol.createEl("input", {
      cls: "pt-shop-modal-input pt-shop-editor-input pt-shop-new-aisle-input is-hidden",
      attr: { type: "text", placeholder: "New aisle name..." },
    });
    aisleSel.addEventListener("change", () => {
      const isNew = aisleSel.value === "__NEW__";
      newAisleInput.toggleClass("is-hidden", !isNew);
      if (isNew) newAisleInput.focus();
    });

    const storeCol = grid.createDiv({ cls: "pt-shop-editor-col" });
    storeCol.createDiv({ cls: "pt-shop-field-lbl", text: o.mode === "pantry" ? "Default Store" : "Store" });
    const storeSel = storeCol.createEl("select", { cls: "pt-shop-modal-select" });
    const noneValue = o.mode === "pantry" ? "" : UNASSIGNED_STORE;
    const noneText = o.mode === "pantry" ? "No Default Store" : UNASSIGNED_STORE;
    const noneOpt = storeSel.createEl("option", { value: noneValue, text: noneText });
    if (!o.store || normKey(o.store) === normKey(UNASSIGNED_STORE)) noneOpt.selected = true;
    for (const st of o.stores.filter((s) => normKey(s) !== normKey(UNASSIGNED_STORE))) {
      const opt = storeSel.createEl("option", { value: st, text: st });
      if (o.store && normKey(st) === normKey(o.store)) opt.selected = true;
    }
    storeSel.createEl("option", { value: "__NEW__", text: "+ New Store..." });
    const newStoreInput = storeCol.createEl("input", {
      cls: "pt-shop-modal-input pt-shop-editor-input pt-shop-new-aisle-input is-hidden",
      attr: { type: "text", placeholder: "New store name..." },
    });
    storeSel.addEventListener("change", () => {
      const isNew = storeSel.value === "__NEW__";
      newStoreInput.toggleClass("is-hidden", !isNew);
      if (isNew) newStoreInput.focus();
    });

    contentEl.createDiv({ cls: "pt-shop-field-lbl", text: "Repeat" });
    const repeatHost = contentEl.createDiv({ cls: "pt-shop-repeat-host" });

    type ShopRepeatPreset = "auto" | "weekly" | "biweekly" | "monthly" | "off" | "custom";
    type ShopRepeatUnit = "day" | "week" | "month";

    const decomposeDays = (days: number): { interval: number; unit: ShopRepeatUnit } => {
      if (days % 30 === 0 && days / 30 >= 1 && days / 30 <= 12) {
        return { interval: days / 30, unit: "month" };
      }
      if (days % 7 === 0 && days / 7 >= 1 && days / 7 <= 52) {
        return { interval: days / 7, unit: "week" };
      }
      return { interval: Math.max(1, Math.min(365, days)), unit: "day" };
    };

    const toTotalDays = (interval: number, unit: ShopRepeatUnit): number => {
      const mult = unit === "month" ? 30 : unit === "week" ? 7 : 1;
      return Math.max(1, Math.min(365, Math.round(interval) * mult));
    };

    const formatCustomSummary = (interval: number, unit: ShopRepeatUnit): string => {
      if (interval === 1) {
        return unit === "day" ? "Every Day" : unit === "week" ? "Every Week" : "Every Month";
      }
      const unitLbl = unit === "day" ? "Days" : unit === "week" ? "Weeks" : "Months";
      return `Every ${interval} ${unitLbl}`;
    };

    let repeatPreset: ShopRepeatPreset = o.restockOff
      ? "off"
      : o.restockDays === 7
        ? "weekly"
        : o.restockDays === 14
          ? "biweekly"
          : o.restockDays === 30
            ? "monthly"
            : o.restockDays && o.restockDays >= 1
              ? "custom"
              : "auto";
    let customOpen = repeatPreset === "custom";
    const initialDecomp = decomposeDays(o.restockDays ?? o.autoRestockDays ?? 14);
    let customInterval = initialDecomp.interval;
    let customUnit: ShopRepeatUnit = initialDecomp.unit;

    const renderMiniRepeat = () => {
      repeatHost.empty();
      const drawer = repeatHost.createDiv({ cls: "pt-repeat-drawer pt-shop-mini-repeat" });

      // Row 1: Segmented Slider Bar matching Task Repeat (Auto | Weekly | Monthly | Off)
      const quickSeg = drawer.createDiv({ cls: "pt-rep-seg" });
      const topPresets: Array<{ id: ShopRepeatPreset; label: string }> = [
        { id: "auto", label: "Auto" },
        { id: "weekly", label: "Weekly" },
        { id: "monthly", label: "Monthly" },
        { id: "off", label: "Off" },
      ];
      for (const p of topPresets) {
        const isAct = !customOpen && repeatPreset === p.id;
        const btn = quickSeg.createEl("button", {
          cls: `pt-rep-seg-btn ${isAct ? "is-active" : ""}`,
          text: p.label,
          attr: { type: "button", "aria-pressed": isAct ? "true" : "false" },
        });
        btn.addEventListener("click", () => {
          repeatPreset = p.id;
          customOpen = false;
          renderMiniRepeat();
        });
      }

      // Row 2: Secondary Pill Row matching Task Repeat (Biweekly + Custom disclosure)
      const subRow = drawer.createDiv({ cls: "pt-rep-sub-actions" });

      const isBiweekly = !customOpen && repeatPreset === "biweekly";
      const biBtn = subRow.createEl("button", {
        cls: `pt-rep-pill-btn ${isBiweekly ? "is-active" : ""}`,
        attr: { type: "button", "aria-pressed": isBiweekly ? "true" : "false" },
      });
      biBtn.createSpan({ text: "Biweekly" });
      biBtn.createSpan({ cls: "pt-rep-pill-hint", text: "14d" });
      biBtn.addEventListener("click", () => {
        repeatPreset = "biweekly";
        customOpen = false;
        renderMiniRepeat();
      });

      const isCustomActive = customOpen || repeatPreset === "custom";
      const customBtn = subRow.createEl("button", {
        cls: `pt-rep-pill-btn pt-rep-custom-toggle ${isCustomActive ? "is-active" : ""} ${customOpen ? "is-expanded" : ""}`,
        attr: { type: "button", "aria-expanded": customOpen ? "true" : "false" },
      });
      const customIco = customBtn.createSpan({ cls: "pt-rep-pill-ico" });
      setIcon(customIco, "sliders-horizontal");
      customBtn.createSpan({ text: "Custom" });
      const customChev = customBtn.createSpan({ cls: "pt-rep-pill-chev" });
      setIcon(customChev, "chevron-down");
      customBtn.addEventListener("click", () => {
        if (!customOpen) {
          if (repeatPreset === "weekly") {
            customInterval = 1;
            customUnit = "week";
          } else if (repeatPreset === "biweekly") {
            customInterval = 2;
            customUnit = "week";
          } else if (repeatPreset === "monthly") {
            customInterval = 1;
            customUnit = "month";
          }
          repeatPreset = "custom";
          customOpen = true;
        } else {
          customOpen = false;
        }
        renderMiniRepeat();
      });

      const summaryText =
        repeatPreset === "auto"
          ? o.autoRestockDays
            ? `Auto · Every ~${o.autoRestockDays} days (from history)`
            : "Auto · Learns from purchase history"
          : repeatPreset === "weekly"
            ? "Every Week"
            : repeatPreset === "biweekly"
              ? "Every 2 Weeks"
              : repeatPreset === "monthly"
                ? "Every Month"
                : repeatPreset === "off"
                  ? "Off · Won't appear in Due to Restock"
                  : formatCustomSummary(customInterval, customUnit);

      if (!customOpen) {
        drawer.createDiv({ cls: "pt-rep-summary", text: summaryText });
        return;
      }

      // Level 2: Expanded Mini Custom Pattern Builder (matching Task Repeat)
      const customWrap = drawer.createDiv({ cls: "pt-rep-custom" });
      customWrap.createDiv({ cls: "pt-rep-divider" });

      const previewEl = customWrap.createDiv({ cls: "pt-rep-preview", text: formatCustomSummary(customInterval, customUnit) });

      const everyRow = customWrap.createDiv({ cls: "pt-rep-row" });
      everyRow.createSpan({ cls: "pt-rep-lbl", text: "Every" });
      const stepper = everyRow.createDiv({ cls: "pt-rep-stepper" });

      const decBtn = stepper.createEl("button", {
        cls: "pt-rep-step-btn",
        attr: { type: "button", "aria-label": "Decrease interval" },
      });
      setIcon(decBtn, "minus");

      const numInput = stepper.createEl("input", {
        cls: "pt-rep-step-input",
        attr: {
          type: "number",
          inputmode: "numeric",
          min: "1",
          max: "365",
          value: String(customInterval),
        },
      });

      const incBtn = stepper.createEl("button", {
        cls: "pt-rep-step-btn",
        attr: { type: "button", "aria-label": "Increase interval" },
      });
      setIcon(incBtn, "plus");

      const syncInterval = (nextVal: number) => {
        const maxVal = customUnit === "month" ? 12 : customUnit === "week" ? 52 : 365;
        customInterval = Math.max(1, Math.min(maxVal, Math.round(nextVal) || 1));
        numInput.value = String(customInterval);
        previewEl.setText(formatCustomSummary(customInterval, customUnit));
      };
      decBtn.addEventListener("click", () => syncInterval(customInterval - 1));
      incBtn.addEventListener("click", () => syncInterval(customInterval + 1));
      numInput.addEventListener("input", () => {
        const v = parseInt(numInput.value, 10);
        if (Number.isFinite(v) && v >= 1) {
          customInterval = Math.min(365, v);
          previewEl.setText(formatCustomSummary(customInterval, customUnit));
        }
      });

      const unitSeg = customWrap.createDiv({ cls: "pt-rep-seg pt-rep-mini-seg" });
      const units: Array<{ id: ShopRepeatUnit; label: string }> = [
        { id: "day", label: "Day" },
        { id: "week", label: "Week" },
        { id: "month", label: "Month" },
      ];
      for (const u of units) {
        const isAct = customUnit === u.id;
        const uBtn = unitSeg.createEl("button", {
          cls: `pt-rep-seg-btn ${isAct ? "is-active" : ""}`,
          text: u.label,
          attr: { type: "button", "aria-pressed": isAct ? "true" : "false" },
        });
        uBtn.addEventListener("click", () => {
          customUnit = u.id;
          syncInterval(customInterval);
          renderMiniRepeat();
        });
      }
      // Move preview cleanly below unit selector (matching Task Repeat)
      customWrap.appendChild(previewEl);
    };

    renderMiniRepeat();

    const recurRow = contentEl.createEl("label", { cls: "pt-shop-editor-recur" });
    const recurBox = recurRow.createEl("input", { attr: { type: "checkbox" } });
    recurBox.checked = o.recurring;
    const recurTxt = recurRow.createDiv({ cls: "pt-shop-editor-recur-txt" });
    recurTxt.createDiv({ cls: "pt-shop-editor-recur-title", text: "Recurring" });
    recurTxt.createDiv({
      cls: "pt-shop-editor-recur-sub",
      text: "Included when you tap Add Recurring. Saved to your Pantry.",
    });

    contentEl.createDiv({
      cls: "pt-shop-editor-hint",
      text: o.inPantry
        ? "Changes also update this item in your Pantry."
        : "Pick an aisle to save this item to your Pantry for next time.",
    });

    const footer = contentEl.createDiv({ cls: "pt-modal-footer pt-shop-edit-footer" });
    const delBtn = footer.createEl("button", {
      cls: "pt-btn pt-btn-danger",
      text: o.deleteLabel,
      attr: { type: "button" },
    });
    delBtn.addEventListener("click", () => {
      void (async () => {
        this.close();
        await o.onDelete();
      })();
    });
    const rightBtns = footer.createDiv({ cls: "pt-shop-edit-footer-right" });
    const cancelBtn = rightBtns.createEl("button", { cls: "pt-btn", text: "Cancel", attr: { type: "button" } });
    cancelBtn.addEventListener("click", () => this.close());
    const saveBtn = rightBtns.createEl("button", { cls: "pt-btn pt-btn-primary", text: "Save", attr: { type: "button" } });
    const doSave = () => {
      void (async () => {
        const title = titleInput.value.trim();
        if (!title) return;
        let aisle: string | null = aisleSel.value || null;
        if (aisle === "__NEW__") aisle = newAisleInput.value.trim() || o.aisle;
        let store = storeSel.value;
        if (store === "__NEW__") store = newStoreInput.value.trim() || o.store;
        let restockMode: "auto" | "off" | "custom" = "auto";
        let restockDays: number | null = null;
        if (repeatPreset === "off") {
          restockMode = "off";
        } else if (repeatPreset === "weekly") {
          restockMode = "custom";
          restockDays = 7;
        } else if (repeatPreset === "biweekly") {
          restockMode = "custom";
          restockDays = 14;
        } else if (repeatPreset === "monthly") {
          restockMode = "custom";
          restockDays = 30;
        } else if (repeatPreset === "custom") {
          restockMode = "custom";
          restockDays = toTotalDays(customInterval, customUnit);
        }
        this.close();
        await o.onSave({ title, aisle, store, recurring: recurBox.checked, restockMode, restockDays });
      })();
    };
    saveBtn.addEventListener("click", doSave);
    for (const inp of [titleInput, newAisleInput, newStoreInput]) {
      inp.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          doSave();
        }
      });
    }
    window.setTimeout(() => {
      titleInput.focus();
      titleInput.select();
    }, 30);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

function isItemRestockOff(data: ShoppingData, title: string): boolean {
  const k = normKey(title);
  return (
    data.dismissedRestock.some((t) => normKey(t) === k) ||
    data.excludedUsuals.some((t) => normKey(t) === k)
  );
}

/** Opens the unified editor for a Pantry (Plan Trip) item. */
function openEditPantryItem(
  app: App,
  data: ShoppingData,
  c: CatalogItem,
  onList: ShoppingItem | null | undefined,
  allStoreNames: string[],
  shoppingFolder: string,
  onRefresh: () => Promise<void>
): void {
  const initialRestockOff = isItemRestockOff(data, c.title);
  new ShoppingItemEditorModal(app, {
    mode: "pantry",
    title: c.title,
    aisle: c.department,
    inPantry: true,
    store: c.defaultStore ?? "",
    recurring: c.recurring,
    restockDays: c.restockDays,
    restockOff: initialRestockOff,
    autoRestockDays: computeItemAutoRestockDays(data.history, c.title),
    departments: data.departments,
    stores: allStoreNames,
    deleteLabel: "Remove from Pantry",
    onSave: async (next) => {
      let store = next.store.trim();
      if (store && !allStoreNames.some((s) => normKey(s) === normKey(store))) {
        store = (await createShoppingStore(app, shoppingFolder, store)) ?? store;
      }
      if (onList) {
        if (next.title !== onList.title) await renameShoppingItem(app, onList, next.title);
        if (store && normKey(onList.store) !== normKey(store)) {
          await moveShoppingItem(app, shoppingFolder, { ...onList, title: next.title }, store, false);
        }
      }
      const nextRestockDays = next.restockMode === "custom" ? next.restockDays : null;
      await updateCatalogItem(app, shoppingFolder, c, {
        title: next.title,
        department: next.aisle ?? c.department,
        defaultStore: store || null,
        recurring: next.recurring,
        restockDays: nextRestockDays,
      });
      if (next.restockMode === "off") {
        await setRestockDismissed(app, shoppingFolder, next.title, true);
      } else if (initialRestockOff) {
        await setRestockDismissed(app, shoppingFolder, next.title, false);
      }
      await onRefresh();
    },
    onDelete: async () => {
      await removeCatalogItem(app, shoppingFolder, c.lineNumber);
      await onRefresh();
    },
  }).open();
}

/** One-click: add every #recurring Pantry item to its store, with Undo. */
export function runAddRecurring(
  app: App,
  data: ShoppingData,
  shoppingFolder: string,
  onRefresh: () => Promise<void>
): void {
  void (async () => {
    await addRecurringItems(app, shoppingFolder, data);
    await onRefresh();
  })();
}

function findCatalogForTitle(data: ShoppingData, title: string): CatalogItem | null {
  const k = normKey(title);
  return data.catalog.find((c) => normKey(c.title) === k) ?? null;
}

function openEditShoppingItem(
  app: App,
  data: ShoppingData,
  item: ShoppingItem,
  allStoreNames: string[],
  shoppingFolder: string,
  onRefresh: () => Promise<void>
): void {
  const cat = findCatalogForTitle(data, item.title);
  const initialRestockOff = isItemRestockOff(data, item.title);
  new ShoppingItemEditorModal(app, {
    mode: "list",
    title: item.title,
    aisle: cat ? cat.department : null,
    inPantry: !!cat,
    store: item.store,
    recurring: cat?.recurring ?? false,
    restockDays: cat?.restockDays ?? null,
    restockOff: initialRestockOff,
    autoRestockDays: computeItemAutoRestockDays(data.history, item.title),
    departments: data.departments,
    stores: allStoreNames,
    deleteLabel: "Remove Item",
    onSave: async (next) => {
      let store = next.store;
      if (!allStoreNames.some((s) => normKey(s) === normKey(store)) && normKey(store) !== normKey(UNASSIGNED_STORE)) {
        store = (await createShoppingStore(app, shoppingFolder, store)) ?? store;
      }
      if (next.title !== item.title) await renameShoppingItem(app, item, next.title);
      const current: ShoppingItem = { ...item, title: next.title };
      if (normKey(store) !== normKey(item.store)) {
        await moveShoppingItem(app, shoppingFolder, current, store, false);
      }
      const defStore = normKey(store) === normKey(UNASSIGNED_STORE) ? null : store;
      const nextRestockDays = next.restockMode === "custom" ? next.restockDays : null;
      if (cat) {
        await updateCatalogItem(app, shoppingFolder, cat, {
          title: next.title,
          department: next.aisle ?? cat.department,
          defaultStore: defStore ?? cat.defaultStore,
          recurring: next.recurring,
          restockDays: nextRestockDays,
        });
      } else if (next.aisle || next.recurring || nextRestockDays) {
        const aisle = next.aisle ?? "General";
        await addCatalogItem(app, shoppingFolder, next.title, aisle, defStore, next.recurring, nextRestockDays);
      }
      if (next.restockMode === "off") {
        await setRestockDismissed(app, shoppingFolder, next.title, true);
      } else if (initialRestockOff) {
        await setRestockDismissed(app, shoppingFolder, next.title, false);
      }
      await onRefresh();
    },
    onDelete: async () => {
      await removeShoppingItem(app, item);
      await onRefresh();
    },
  }).open();
}

function openShoppingItemMenu(
  e: MouseEvent,
  app: App,
  data: ShoppingData,
  item: ShoppingItem,
  allStoreNames: string[],
  shoppingFolder: string,
  onRefresh: () => Promise<void>
): void {
  e.preventDefault();
  e.stopPropagation();
  const menu = new Menu();
  menu.addItem((mi) =>
    mi
      .setTitle("Edit Item")
      .setIcon("pencil")
      .onClick(() => openEditShoppingItem(app, data, item, allStoreNames, shoppingFolder, onRefresh))
  );
  if (!findCatalogForTitle(data, item.title)) {
    menu.addItem((mi) =>
      mi
        .setTitle("Add to Pantry")
        .setIcon("package-plus")
        .onClick(() => openEditShoppingItem(app, data, item, allStoreNames, shoppingFolder, onRefresh))
    );
  }
  const targets = [...allStoreNames, UNASSIGNED_STORE].filter((s) => normKey(s) !== normKey(item.store));
  if (targets.length > 0) {
    menu.addSeparator();
    menu.addItem((mi) => {
      mi.setTitle("Move to Store").setIcon("store");
      const sub = (mi as unknown as { setSubmenu?: () => Menu }).setSubmenu?.();
      if (sub) {
        for (const st of targets) {
          sub.addItem((subItem) =>
            subItem
              .setTitle(st)
              .setIcon("store")
              .onClick(() => {
                void (async () => {
                  await moveShoppingItem(app, shoppingFolder, item, st, true);
                  await onRefresh();
                })();
              })
          );
        }
      }
    });
  }
  menu.addSeparator();
  menu.addItem((mi) =>
    mi
      .setTitle("Remove Item")
      .setIcon("trash-2")
      .onClick(() => {
        void (async () => {
          await removeShoppingItem(app, item);
          await onRefresh();
        })();
      })
  );
  menu.showAtMouseEvent(e);
}

export type ShoppingLayoutMode = "list" | "board" | "card";
export type ShoppingGroupMode = "default" | "store" | "aisle" | "recurring" | "none";
export type ShoppingSortMode = "default" | "alpha" | "store" | "aisle" | "status";
export type ShoppingPropKey = "store" | "aisle" | "recurring";

export const DEFAULT_STORE_COLOR_PALETTE = [
  "#2563eb", // Blue
  "#d97706", // Amber
  "#059669", // Emerald
  "#dc2626", // Red
  "#7c3aed", // Violet
  "#0891b2", // Cyan
  "#db2777", // Pink
  "#4f46e5", // Indigo
];

export function resolveStoreColor(
  storeName: string | null | undefined,
  storeColors?: Record<string, string>
): string | null {
  if (!storeName || !storeColors) return null;
  if (normKey(storeName) === normKey(UNASSIGNED_STORE)) return null;
  if (storeColors[storeName]) return storeColors[storeName];
  const k = normKey(storeName);
  for (const [name, col] of Object.entries(storeColors)) {
    if (normKey(name) === k && col) return col;
  }
  return null;
}

export interface ShoppingViewState {
  mode: "active" | "pantry";
  layout: ShoppingLayoutMode;
  pantryLayout: ShoppingLayoutMode;
  groupBy: ShoppingGroupMode;
  sort: ShoppingSortMode;
  sortAsc: boolean;
  visibleProps: Set<ShoppingPropKey>;
  showBought: boolean;
  selectedStore: string; // "ALL" or store name
  addDrawerOpen: boolean;
  addDrawerMode: "item" | "store";
  quickAddStore: string; // "AUTO" or store name
  addDrawerStatusMsg: string;
  selectMode: boolean;
  selectedIds: Set<string>;
  selectedPantryTitles: Set<string>;
  confirmingPantryBulkDelete: boolean;
  pantryQuery: string;
  pantryTargetStore: string; // "AUTO" or store name
  pantryDeptFilters: Set<string>; // empty = All Aisles
  pantryActiveGroup: string; // "" = auto, "__USUALS__", "__ONLIST__", or group name
  pantryRailScrollTop: number;
  managingUsuals: boolean;
  usualsManageQuery: string;
  focusUsualsManageSearch: boolean;
  aisleMenuOpen: boolean;
  collapsedAisles: Set<string>;
  expandedBoughtStores: Set<string>;
  collapsedStores: Set<string>;
  focusQuickAdd: boolean;
  focusPantrySearch: boolean;
  draggingItem: ShoppingItem | null;
  draggingCatalogItem: CatalogItem | null;
  draggingColName: string | null;
  pendingCompletions: Map<string, { item: ShoppingItem; rowEl: HTMLElement; checkEl: HTMLButtonElement }>;
  pendingFadeTimer: number | null;
  pendingCommitTimer: number | null;
  pendingFadeActive: boolean;
  pendingPantryToggles: Map<
    string,
    {
      action: "add" | "remove";
      title: string;
      targetStore: string;
      existingItem: ShoppingItem | null;
      tileEl: HTMLElement;
      circleEl: HTMLElement | null;
      fadeOnCommit: boolean;
    }
  >;
  pendingPantryFadeTimer: number | null;
  pendingPantryCommitTimer: number | null;
  pendingPantryFadeActive: boolean;
}

export function createInitialShoppingState(): ShoppingViewState {
  return {
    mode: "active",
    layout: "board",
    pantryLayout: "card",
    groupBy: "default",
    sort: "default",
    sortAsc: true,
    visibleProps: new Set<ShoppingPropKey>(),
    showBought: false,
    selectedStore: "ALL",
    addDrawerOpen: false,
    addDrawerMode: "item",
    quickAddStore: "AUTO",
    addDrawerStatusMsg: "",
    selectMode: false,
    selectedIds: new Set<string>(),
    selectedPantryTitles: new Set<string>(),
    confirmingPantryBulkDelete: false,
    pantryQuery: "",
    pantryTargetStore: "AUTO",
    pantryDeptFilters: new Set<string>(),
    pantryActiveGroup: "",
    pantryRailScrollTop: 0,
    managingUsuals: false,
    usualsManageQuery: "",
    focusUsualsManageSearch: false,
    aisleMenuOpen: false,
    collapsedAisles: new Set<string>(),
    expandedBoughtStores: new Set<string>(),
    collapsedStores: new Set<string>(),
    focusQuickAdd: false,
    focusPantrySearch: false,
    draggingItem: null,
    draggingCatalogItem: null,
    draggingColName: null,
    pendingCompletions: new Map(),
    pendingFadeTimer: null,
    pendingCommitTimer: null,
    pendingFadeActive: false,
    pendingPantryToggles: new Map(),
    pendingPantryFadeTimer: null,
    pendingPantryCommitTimer: null,
    pendingPantryFadeActive: false,
  };
}

const SHOP_COMPLETION_FADE_DELAY_MS = 520;
const SHOP_COMPLETION_COMMIT_DELAY_MS = 700;

function clearShoppingCompletionTimers(state: ShoppingViewState): void {
  if (state.pendingFadeTimer !== null) {
    window.clearTimeout(state.pendingFadeTimer);
    state.pendingFadeTimer = null;
  }
  if (state.pendingCommitTimer !== null) {
    window.clearTimeout(state.pendingCommitTimer);
    state.pendingCommitTimer = null;
  }
  state.pendingFadeActive = false;
}

async function flushShoppingCompletions(
  app: App,
  tasksFolder: string,
  state: ShoppingViewState,
  onRefresh: () => Promise<void>
): Promise<void> {
  clearShoppingCompletionTimers(state);
  if (state.pendingCompletions.size === 0) return;
  const entries = Array.from(state.pendingCompletions.values());
  state.pendingCompletions.clear();
  for (const entry of entries) {
    await toggleShoppingItem(app, tasksFolder, entry.item);
  }
  await onRefresh();
}

function handleShoppingCheckClick(
  app: App,
  tasksFolder: string,
  item: ShoppingItem,
  rowEl: HTMLElement,
  checkEl: HTMLButtonElement,
  state: ShoppingViewState,
  onRefresh: () => Promise<void>
): void {
  // Unchecking an already-bought item executes immediately (matches task behavior)
  if (item.completed) {
    void (async () => {
      await toggleShoppingItem(app, tasksFolder, item);
      await onRefresh();
    })();
    return;
  }

  // Clicking again during the brief grace period cancels completion (accidental-click undo)
  if (state.pendingCompletions.has(item.id)) {
    state.pendingCompletions.delete(item.id);
    checkEl.removeClass("is-checked");
    checkEl.removeClass("is-popping");
    checkEl.empty();
    rowEl.removeClass("is-completed");
    rowEl.removeClass("is-completing");
    rowEl.removeClass("is-completing-out");
    if (state.pendingCompletions.size === 0) {
      clearShoppingCompletionTimers(state);
    }
    return;
  }

  // If a fade-out was already underway, keep existing checked items steady while tapping more
  if (state.pendingFadeActive) {
    state.pendingFadeActive = false;
    for (const entry of state.pendingCompletions.values()) {
      entry.rowEl.removeClass("is-completing-out");
    }
  }

  state.pendingCompletions.set(item.id, { item, rowEl, checkEl });
  checkEl.addClass("is-checked");
  checkEl.addClass("is-popping");
  checkEl.empty();
  setIcon(checkEl, "check");
  rowEl.addClass("is-completed");
  rowEl.addClass("is-completing");

  clearShoppingCompletionTimers(state);
  state.pendingFadeTimer = window.setTimeout(() => {
    state.pendingFadeTimer = null;
    state.pendingFadeActive = true;
    for (const entry of state.pendingCompletions.values()) {
      if (!state.showBought) {
        entry.rowEl.addClass("is-completing-out");
      }
    }
  }, SHOP_COMPLETION_FADE_DELAY_MS);

  state.pendingCommitTimer = window.setTimeout(() => {
    state.pendingCommitTimer = null;
    void flushShoppingCompletions(app, tasksFolder, state, onRefresh);
  }, SHOP_COMPLETION_COMMIT_DELAY_MS);
}

function clearPantryToggleTimers(state: ShoppingViewState): void {
  if (state.pendingPantryFadeTimer !== null) {
    window.clearTimeout(state.pendingPantryFadeTimer);
    state.pendingPantryFadeTimer = null;
  }
  if (state.pendingPantryCommitTimer !== null) {
    window.clearTimeout(state.pendingPantryCommitTimer);
    state.pendingPantryCommitTimer = null;
  }
  state.pendingPantryFadeActive = false;
}

async function flushPantryToggles(
  app: App,
  shoppingFolder: string,
  state: ShoppingViewState,
  onRefresh: () => Promise<void>
): Promise<void> {
  clearPantryToggleTimers(state);
  if (state.pendingPantryToggles.size === 0) return;
  const entries = Array.from(state.pendingPantryToggles.values());
  state.pendingPantryToggles.clear();
  for (const entry of entries) {
    if (entry.action === "remove" && entry.existingItem) {
      await removeShoppingItem(app, entry.existingItem);
    } else if (entry.action === "add") {
      await addShoppingItem(app, shoppingFolder, entry.title, entry.targetStore);
    }
  }
  await onRefresh();
}

function handlePantryTileToggle(
  app: App,
  shoppingFolder: string,
  c: CatalogItem,
  existingOnList: ShoppingItem | null,
  tileEl: HTMLElement,
  circleEl: HTMLElement | null,
  fadeOnCommit: boolean,
  state: ShoppingViewState,
  onRefresh: () => Promise<void>
): void {
  const key = normKey(c.title);
  const setVisualChecked = (checked: boolean) => {
    tileEl.toggleClass("is-on-list", checked);
    if (circleEl) {
      circleEl.toggleClass("is-checked", checked);
      circleEl.empty();
      if (checked) setIcon(circleEl, "check");
    }
  };

  // Tapping again during the grace period cancels the pending add/remove (accidental-tap undo)
  if (state.pendingPantryToggles.has(key)) {
    const prev = state.pendingPantryToggles.get(key);
    state.pendingPantryToggles.delete(key);
    setVisualChecked(prev?.action === "remove");
    tileEl.removeClass("is-completing");
    tileEl.removeClass("is-completing-out");
    if (state.pendingPantryToggles.size === 0) {
      clearPantryToggleTimers(state);
    }
    return;
  }

  // Keep other pending items steady while tapping additional tiles
  if (state.pendingPantryFadeActive) {
    state.pendingPantryFadeActive = false;
    for (const entry of state.pendingPantryToggles.values()) {
      entry.tileEl.removeClass("is-completing-out");
    }
  }

  const action: "add" | "remove" = existingOnList ? "remove" : "add";
  const targetStore =
    state.pantryTargetStore !== "AUTO"
      ? state.pantryTargetStore
      : c.defaultStore || UNASSIGNED_STORE;

  state.pendingPantryToggles.set(key, {
    action,
    title: c.title,
    targetStore,
    existingItem: existingOnList,
    tileEl,
    circleEl,
    fadeOnCommit,
  });

  setVisualChecked(action === "add");
  tileEl.addClass("is-completing");

  clearPantryToggleTimers(state);
  state.pendingPantryFadeTimer = window.setTimeout(() => {
    state.pendingPantryFadeTimer = null;
    state.pendingPantryFadeActive = true;
    for (const entry of state.pendingPantryToggles.values()) {
      if (entry.fadeOnCommit) {
        entry.tileEl.addClass("is-completing-out");
      }
    }
  }, SHOP_COMPLETION_FADE_DELAY_MS);

  state.pendingPantryCommitTimer = window.setTimeout(() => {
    state.pendingPantryCommitTimer = null;
    void flushPantryToggles(app, shoppingFolder, state, onRefresh);
  }, SHOP_COMPLETION_COMMIT_DELAY_MS);
}

function attachShopColResizer(
  colEl: HTMLElement,
  boardEl: HTMLElement,
  plugin: PureTasksPlugin
): void {
  const handle = colEl.createDiv({
    cls: "pt-board-col-resizer",
    attr: {
      title: "Drag to resize all columns • Double-click to reset",
      "aria-label": "Resize board columns",
    },
  });
  handle.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = plugin.settings.boardColWidth ?? 280;
    let latestW = startW;
    handle.addClass("is-resizing");
    boardEl.addClass("is-col-resizing");
    const onMove = (ev: PointerEvent) => {
      const delta = ev.clientX - startX;
      latestW = Math.round(Math.max(200, Math.min(520, startW + delta)));
      boardEl.setCssProps({ "--pt-board-col-w": `${latestW}px` });
    };
    const onEnd = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      handle.removeClass("is-resizing");
      boardEl.removeClass("is-col-resizing");
      if (latestW !== startW) {
        plugin.settings.boardColWidth = latestW;
        void plugin.saveData(plugin.settings);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
  });
  handle.addEventListener("dblclick", (e) => {
    e.preventDefault();
    e.stopPropagation();
    plugin.settings.boardColWidth = 280;
    boardEl.setCssProps({ "--pt-board-col-w": "280px" });
    void plugin.saveData(plugin.settings);
  });
}

function wireBoardColumnReorder(
  colEl: HTMLElement,
  headerEl: HTMLElement,
  colName: string,
  orderedNames: string[],
  state: ShoppingViewState,
  onReorder: (nextOrder: string[]) => Promise<void>
): void {
  headerEl.addClass("is-draggable-sec");
  headerEl.setAttr("draggable", "true");
  headerEl.addEventListener("dragstart", (e) => {
    state.draggingColName = colName;
    state.draggingItem = null;
    state.draggingCatalogItem = null;
    colEl.addClass("is-sec-dragging");
    e.dataTransfer?.setData("text/plain", `col:${colName}`);
  });
  headerEl.addEventListener("dragend", () => {
    state.draggingColName = null;
    colEl.removeClass("is-sec-dragging");
  });
  colEl.addEventListener("dragover", (e) => {
    if (!state.draggingColName || normKey(state.draggingColName) === normKey(colName)) return;
    e.preventDefault();
    e.stopPropagation();
    colEl.addClass("is-col-drop-target");
  });
  colEl.addEventListener("dragleave", (e) => {
    if (!colEl.contains(e.relatedTarget as Node | null)) {
      colEl.removeClass("is-col-drop-target");
    }
  });
  colEl.addEventListener("drop", (e) => {
    if (!state.draggingColName) return;
    e.preventDefault();
    e.stopPropagation();
    colEl.removeClass("is-col-drop-target");
    const dragged = state.draggingColName;
    state.draggingColName = null;
    if (normKey(dragged) === normKey(colName)) return;
    const next = [...orderedNames];
    const fromIdx = next.findIndex((n) => normKey(n) === normKey(dragged));
    const toIdx = next.findIndex((n) => normKey(n) === normKey(colName));
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    void onReorder(next);
  });
}

function renderBoardAddColumn(
  boardEl: HTMLElement,
  kind: "store" | "aisle",
  app: App,
  shoppingFolder: string,
  existingNames: string[],
  onRefresh: () => Promise<void>
): void {
  const addCol = boardEl.createDiv({ cls: "pt-board-add-col" });
  const label = kind === "store" ? "Add Store" : "Add Aisle";
  const placeholder = kind === "store" ? "Store name…" : "Aisle name…";

  const renderTrigger = () => {
    addCol.empty();
    const btn = addCol.createEl("button", {
      cls: "pt-board-add-col-btn",
      attr: { type: "button" },
    });
    const ico = btn.createSpan({ cls: "pt-board-add-col-ico" });
    setIcon(ico, "plus");
    btn.createSpan({ text: label });
    btn.addEventListener("click", () => {
      addCol.empty();
      const form = addCol.createDiv({ cls: "pt-board-add-col-form" });
      const inp = form.createEl("input", {
        cls: "pt-board-add-col-input",
        attr: { type: "text", placeholder, "aria-label": label },
      });
      const actions = form.createDiv({ cls: "pt-board-add-col-actions" });
      const saveBtn = actions.createEl("button", {
        cls: "pt-btn pt-btn-primary pt-board-add-col-save",
        text: "Add",
        attr: { type: "button" },
      });
      const cancelBtn = actions.createEl("button", {
        cls: "pt-btn pt-board-add-col-cancel",
        text: "Cancel",
        attr: { type: "button" },
      });
      const submit = async () => {
        const name = inp.value.trim();
        if (!name) return;
        if (kind === "store") {
          const created = await createShoppingStore(app, shoppingFolder, name);
          if (created) {
            await saveStoreOrder(app, shoppingFolder, [...existingNames, created]);
            await onRefresh();
          }
        } else {
          const ok = await addCatalogAisle(app, shoppingFolder, name);
          if (ok) await onRefresh();
          else new Notice(`Aisle "${name}" already exists.`, 0);
        }
      };
      saveBtn.addEventListener("click", () => { void submit(); });
      cancelBtn.addEventListener("click", () => renderTrigger());
      inp.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          void submit();
        } else if (e.key === "Escape") {
          e.preventDefault();
          renderTrigger();
        }
      });
      window.setTimeout(() => inp.focus(), 10);
    });
  };
  renderTrigger();
}

function normKey(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, " ");
}

export function renderShoppingWorkspace(
  container: HTMLElement,
  app: App,
  plugin: PureTasksPlugin,
  data: ShoppingData,
  state: ShoppingViewState,
  onRerender: () => void,
  onRefresh: () => Promise<void>
): void {
  const shoppingFolder = plugin.settings.shoppingFolder || `${plugin.settings.tasksFolder}/Shopping`;
  const tasksFolder = plugin.settings.tasksFolder;
  const isShoppingBoard =
    state.mode === "pantry"
      ? state.pantryLayout === "board"
      : state.layout === "board" &&
        (state.selectedStore === "ALL" || (state.groupBy !== "default" && state.groupBy !== "store"));
  container.toggleClass("is-board-view", isShoppingBoard);
  const wrap = container.createDiv({ cls: "pt-shop-wrap" });

  // Build quick lookup maps
  const catalogByKey = new Map<string, CatalogItem>();
  for (const c of data.catalog) catalogByKey.set(normKey(c.title), c);

  const openItemByKey = new Map<string, ShoppingItem>();
  for (const s of data.stores) {
    for (const it of s.items) {
      if (!it.completed) openItemByKey.set(normKey(it.title), it);
    }
  }

  const namedStores = data.stores.filter((s) => !s.isUnassigned);
  const unassignedStore = data.stores.find((s) => s.isUnassigned) ?? null;
  const allStoreNames = namedStores.map((s) => s.name);

  if (state.mode === "active") {
    renderActiveShoppingMode(
      wrap,
      app,
      plugin,
      data,
      state,
      shoppingFolder,
      tasksFolder,
      catalogByKey,
      namedStores,
      unassignedStore,
      allStoreNames,
      onRerender,
      onRefresh
    );
  } else {
    renderPantryMode(
      wrap,
      app,
      plugin,
      data,
      state,
      shoppingFolder,
      openItemByKey,
      allStoreNames,
      onRerender,
      onRefresh
    );
  }
}

function renderActiveShoppingMode(
  wrap: HTMLElement,
  app: App,
  plugin: PureTasksPlugin,
  data: ShoppingData,
  state: ShoppingViewState,
  shoppingFolder: string,
  tasksFolder: string,
  catalogByKey: Map<string, CatalogItem>,
  namedStores: ShoppingStore[],
  unassignedStore: ShoppingStore | null,
  allStoreNames: string[],
  onRerender: () => void,
  onRefresh: () => Promise<void>
): void {
  // 1. Active single-store filter pill (only shown when filtered to one store via ≡ → Store)
  if (state.selectedStore !== "ALL") {
    const filterBar = wrap.createDiv({ cls: "pt-shop-active-filter-bar" });
    const pill = filterBar.createDiv({ cls: "pt-shop-active-filter-pill" });
    const col = resolveStoreColor(state.selectedStore, plugin.settings.storeColors);
    if (col) {
      const dot = pill.createSpan({ cls: "pt-shop-store-dot" });
      dot.setCssProps({ "--pt-store-color": col });
    }
    pill.createSpan({ text: state.selectedStore });
    const clearBtn = pill.createEl("button", {
      cls: "pt-shop-active-filter-clear",
      attr: { type: "button", title: "Show all stores", "aria-label": "Show all stores" },
    });
    setIcon(clearBtn, "x");
    clearBtn.addEventListener("click", () => {
      state.selectedStore = "ALL";
      state.quickAddStore = "AUTO";
      onRerender();
    });
  }

  // 2. Sticky Rapid-Entry Add Drawer (exact same markup & CSS as Pure Tasks Add Drawer)
  if (state.addDrawerOpen) {
    const drawerWrap = wrap.createDiv({ cls: "pt-add-drawer-wrap pt-shop-drawer-wrap" });
    const card = drawerWrap.createDiv({ cls: "pt-add-drawer-card" });
    const topRow = card.createDiv({ cls: "pt-add-drawer-top" });
    const seg = topRow.createDiv({ cls: "pt-add-drawer-seg" });
    const modes: Array<{ key: "item" | "store"; label: string }> = [
      { key: "item", label: "Item" },
      { key: "store", label: "Store" },
    ];
    for (const m of modes) {
      const mb = seg.createEl("button", {
        cls: `pt-add-drawer-tab ${state.addDrawerMode === m.key ? "is-active" : ""}`,
        text: m.label,
        attr: { type: "button" },
      });
      mb.addEventListener("click", () => {
        state.addDrawerMode = m.key;
        state.focusQuickAdd = true;
        onRerender();
      });
    }

    const topRight = topRow.createDiv({ cls: "pt-add-drawer-top-right" });
    if (state.addDrawerStatusMsg) {
      topRight.createSpan({ cls: "pt-add-drawer-status", text: state.addDrawerStatusMsg });
    }
    const closeBtn = topRight.createEl("button", {
      cls: "pt-add-drawer-close",
      attr: { type: "button", "aria-label": "Close" },
    });
    setIcon(closeBtn, "x");
    closeBtn.addEventListener("click", () => {
      state.addDrawerOpen = false;
      state.addDrawerStatusMsg = "";
      onRerender();
    });

    const ghostWrap = card.createDiv({ cls: "pt-shop-ghost-wrap" });
    const ghostEl = ghostWrap.createDiv({ cls: "pt-shop-ghost", attr: { "aria-hidden": "true" } });
    const listEl = card.createDiv({ cls: "pt-shop-suggest-list is-empty", attr: { role: "listbox" } });
    const qInput = ghostWrap.createEl("input", {
      cls: "pt-add-drawer-input",
      attr: {
        type: "text",
        placeholder: state.addDrawerMode === "item" ? "Add an Item..." : "New Store Name...",
        enterkeyhint: "done",
        autocomplete: "off",
        autocorrect: "off",
        autocapitalize: "sentences",
        spellcheck: "false",
      },
    });

    if (state.addDrawerMode === "item") {
      const pillsRow = card.createDiv({ cls: "pt-add-drawer-pills" });
      const storeChoices = ["AUTO", ...allStoreNames, UNASSIGNED_STORE];
      for (const st of storeChoices) {
        const label = st === "AUTO" ? "Auto" : st;
        const isSet = state.quickAddStore === st;
        const pill = pillsRow.createEl("button", {
          cls: `pt-add-drawer-pill ${isSet ? "has-val" : ""}`,
          text: label,
          attr: { type: "button" },
        });
        pill.addEventListener("click", () => {
          state.quickAddStore = st;
          state.focusQuickAdd = true;
          onRerender();
        });
      }
      const resetBtn = pillsRow.createEl("button", {
        cls: "pt-add-drawer-reset",
        text: "Reset",
        attr: { type: "button" },
      });
      resetBtn.addEventListener("click", () => {
        state.quickAddStore = state.selectedStore !== "ALL" ? state.selectedStore : "AUTO";
        state.addDrawerStatusMsg = "";
        state.focusQuickAdd = true;
        onRerender();
      });
    }

    // Search-as-you-type: ranked matches (prefix, word-start, contains) in a pick list,
    // plus inline ghost text when the top hit completes what you typed.
    interface Suggest {
      title: string;
      meta: string;
      onList: boolean;
    }
    const suggestionPool = (): Suggest[] => {
      const sel = state.quickAddStore;
      const seen = new Set<string>();
      const out: Suggest[] = [];
      const openOnList = new Set<string>();
      for (const s of data.stores) for (const i of s.items) if (!i.completed) openOnList.add(normKey(i.title));
      const push = (t: string, meta: string) => {
        const k = normKey(t);
        if (!k || seen.has(k)) return;
        seen.add(k);
        out.push({ title: t, meta, onList: openOnList.has(k) });
      };
      const isUnassigned = normKey(sel) === normKey(UNASSIGNED_STORE);
      if (sel === "AUTO") {
        for (const c of data.catalog) push(c.title, c.defaultStore ?? c.department);
        for (const s of data.stores) for (const i of s.items) push(i.title, s.name);
        return out;
      }
      // Items tied to this store first, then store list items, then untied staples.
      for (const c of data.catalog) {
        if (c.defaultStore && !isUnassigned && normKey(c.defaultStore) === normKey(sel)) push(c.title, c.department);
      }
      for (const s of data.stores) {
        if (normKey(s.name) === normKey(sel)) for (const i of s.items) push(i.title, s.name);
      }
      for (const c of data.catalog) if (!c.defaultStore) push(c.title, c.department);
      return out;
    };

    const scoreTitle = (title: string, tokens: string[]): number => {
      const t = title.toLowerCase();
      const words = t.split(/[\s\-/&]+/);
      let worst = 0;
      for (const tok of tokens) {
        let s: number;
        if (t === tok) s = 0;
        else if (t.startsWith(tok)) s = 1;
        else if (words.some((w) => w.startsWith(tok))) s = 2;
        else if (t.includes(tok)) s = 3;
        else return -1;
        if (s > worst) worst = s;
      }
      return worst;
    };

    let ghostSuggestion = "";
    let results: Suggest[] = [];
    let activeIdx = -1;

    const addFromSuggestion = (s: Suggest) => submitDrawer(s.title);

    const renderList = () => {
      listEl.empty();
      listEl.toggleClass("is-empty", results.length === 0);
      results.forEach((r, idx) => {
        const row = listEl.createDiv({
          cls: `pt-shop-suggest-row ${idx === activeIdx ? "is-active" : ""}`,
          attr: { role: "option" },
        });
        const typedLc = qInput.value.trim().toLowerCase();
        const pos = typedLc ? r.title.toLowerCase().indexOf(typedLc) : -1;
        const name = row.createSpan({ cls: "pt-shop-suggest-name" });
        if (pos >= 0) {
          name.createSpan({ text: r.title.slice(0, pos) });
          name.createEl("strong", { text: r.title.slice(pos, pos + typedLc.length) });
          name.createSpan({ text: r.title.slice(pos + typedLc.length) });
        } else {
          name.setText(r.title);
        }
        const right = row.createSpan({ cls: "pt-shop-suggest-meta" });
        if (r.onList) right.createSpan({ cls: "pt-shop-suggest-badge", text: "On list" });
        else if (r.meta) right.createSpan({ text: r.meta });
        // Keep focus (and the iPad keyboard) in the input while picking.
        row.addEventListener("pointerdown", (e) => e.preventDefault());
        row.addEventListener("mousedown", (e) => e.preventDefault());
        row.addEventListener("click", (e) => {
          e.preventDefault();
          addFromSuggestion(r);
        });
      });
      const act = listEl.querySelector(".is-active");
      if (act instanceof HTMLElement) act.scrollIntoView({ block: "nearest" });
    };

    const updateGhost = () => {
      ghostEl.empty();
      ghostSuggestion = "";
      results = [];
      activeIdx = -1;
      const typed = qInput.value;
      const q = typed.trim().toLowerCase();
      if (state.addDrawerMode === "item" && q) {
        const tokens = q.split(/\s+/);
        const pool = suggestionPool();
        results = pool
          .map((s, i) => ({ s, i, sc: scoreTitle(s.title, tokens) }))
          .filter((x) => x.sc >= 0)
          .sort((a, b) => a.sc - b.sc || a.i - b.i)
          .slice(0, 12)
          .map((x) => x.s);
        const atEnd = qInput.selectionStart === typed.length && qInput.selectionEnd === typed.length;
        const top = results[0];
        if (top && atEnd && top.title.length > typed.length && top.title.toLowerCase().startsWith(typed.toLowerCase())) {
          ghostSuggestion = top.title;
          ghostEl.createSpan({ cls: "pt-shop-ghost-typed", text: typed });
          ghostEl.createSpan({ cls: "pt-shop-ghost-rest", text: top.title.slice(typed.length) });
        }
      }
      renderList();
    };
    const acceptGhost = (wordOnly: boolean): boolean => {
      if (!ghostSuggestion) return false;
      const typed = qInput.value;
      if (wordOnly) {
        const rest = ghostSuggestion.slice(typed.length);
        const sp = rest.indexOf(" ");
        qInput.value = sp === -1 ? ghostSuggestion : ghostSuggestion.slice(0, typed.length + sp) + " ";
      } else {
        qInput.value = ghostSuggestion;
      }
      qInput.setSelectionRange(qInput.value.length, qInput.value.length);
      updateGhost();
      return true;
    };
    qInput.addEventListener("input", updateGhost);
    qInput.addEventListener("click", updateGhost);
    qInput.addEventListener("keyup", (e) => {
      if (e.key === "ArrowLeft" || e.key === "Home" || e.key === "End") updateGhost();
    });

    function submitDrawer(override?: string): void {
      void (async () => {
        const raw = (override ?? qInput.value).trim();
        if (!raw) return;
        qInput.value = "";
        state.focusQuickAdd = true;
        if (state.addDrawerMode === "store") {
          const created = await createShoppingStore(app, shoppingFolder, raw);
          if (created) {
            state.addDrawerStatusMsg = `Added ${created} ✓`;
            await onRefresh();
          }
          return;
        }
        let targetStore = state.quickAddStore;
        if (targetStore === "AUTO") {
          if (state.selectedStore !== "ALL") {
            targetStore = state.selectedStore;
          } else {
            const catMatch = catalogByKey.get(normKey(raw));
            targetStore = catMatch?.defaultStore || UNASSIGNED_STORE;
          }
        }
        await addShoppingItem(app, shoppingFolder, raw, targetStore);
        state.addDrawerStatusMsg = "Added ✓";
        await onRefresh();
      })();
    }

    qInput.addEventListener("keydown", (e) => {
      if (e.isComposing) return;
      if (e.key === "ArrowDown" && results.length > 0) {
        e.preventDefault();
        activeIdx = (activeIdx + 1) % results.length;
        ghostEl.empty();
        renderList();
        return;
      }
      if (e.key === "ArrowUp" && results.length > 0) {
        e.preventDefault();
        activeIdx = activeIdx <= 0 ? results.length - 1 : activeIdx - 1;
        ghostEl.empty();
        renderList();
        return;
      }
      if (e.key === "Tab" && !e.shiftKey && (activeIdx >= 0 || ghostSuggestion)) {
        e.preventDefault();
        if (activeIdx >= 0) {
          qInput.value = results[activeIdx].title;
          qInput.setSelectionRange(qInput.value.length, qInput.value.length);
          updateGhost();
        } else {
          acceptGhost(false);
        }
        return;
      }
      if (e.key === "Enter" && activeIdx >= 0 && results[activeIdx]) {
        e.preventDefault();
        addFromSuggestion(results[activeIdx]);
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        submitDrawer();
      } else if (e.key === "Escape") {
        e.preventDefault();
        state.addDrawerOpen = false;
        state.addDrawerStatusMsg = "";
        onRerender();
      }
    });

    if (state.focusQuickAdd) {
      state.focusQuickAdd = false;
      window.setTimeout(() => qInput.focus(), 10);
    }
  }

  // 3. Determine visible stores
  const visibleStores: ShoppingStore[] =
    state.selectedStore === "ALL"
      ? data.stores.filter((s) => !s.isUnassigned || s.openCount > 0 || s.completedCount > 0)
      : data.stores.filter((s) => s.name === state.selectedStore);

  if (visibleStores.length === 0) {
    const empty = wrap.createDiv({ cls: "pt-shop-empty" });
    empty.createEl("h3", { text: "No Stores Yet" });
    empty.createEl("p", { text: "Add a store above or switch to Plan Trip to browse your Pantry staples." });
    return;
  }

  const storeColors = plugin.settings.storeColors;
  const sortDir = state.sortAsc ? 1 : -1;

  // 4. Render according to Layout (List | Board | Card) + Group By + Sort By
  const sortItems = (list: ShoppingItem[]): ShoppingItem[] => {
    if (state.sort === "default") return list;
    return [...list].sort((a, b) => {
      let cmp = 0;
      if (state.sort === "alpha") {
        cmp = a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
      } else if (state.sort === "store") {
        cmp = a.store.localeCompare(b.store, undefined, { sensitivity: "base" }) || a.title.localeCompare(b.title);
      } else if (state.sort === "aisle") {
        const aa = catalogByKey.get(normKey(a.title))?.department || "zzz";
        const ab = catalogByKey.get(normKey(b.title))?.department || "zzz";
        cmp = aa.localeCompare(ab, undefined, { sensitivity: "base" }) || a.title.localeCompare(b.title);
      } else if (state.sort === "status") {
        cmp = Number(a.completed) - Number(b.completed) || a.title.localeCompare(b.title);
      }
      return cmp * sortDir;
    });
  };

  const effGroup: "store" | "aisle" | "recurring" | "none" =
    state.groupBy === "default" ? "store" : state.groupBy;

  if (state.selectMode || state.selectedIds.size > 0) {
    const visibleOpen = visibleStores.flatMap((s) => s.items.filter((i) => !i.completed));
    renderShoppingBulkBar(wrap, app, data, visibleOpen, allStoreNames, shoppingFolder, tasksFolder, state, onRerender, onRefresh);
  }

  if (state.layout === "card") {
    const cardGrid = wrap.createDiv({ cls: "pt-shop-card-grid" });
    const allOpen = sortItems(
      visibleStores.flatMap((s) => s.items.filter((i) => !i.completed))
    );
    const allBought = sortItems(
      visibleStores.flatMap((s) => s.items.filter((i) => i.completed))
    );

    if (allOpen.length === 0 && (!state.showBought || allBought.length === 0)) {
      return;
    }

    const renderCard = (item: ShoppingItem) => {
      const isSelected = state.selectedIds.has(item.id);
      const showSel = state.selectMode || state.selectedIds.size > 0;
      const cat = catalogByKey.get(normKey(item.title));
      const stCol = resolveStoreColor(item.store, storeColors);
      const isPending = state.pendingCompletions.has(item.id);
      const isVisDone = item.completed || isPending;
      const isFading = isPending && state.pendingFadeActive && !state.showBought;
      const card = cardGrid.createDiv({
        cls: `pt-shop-card ${isVisDone ? "is-completed" : ""} ${isPending ? "is-completing" : ""} ${isFading ? "is-completing-out" : ""} ${isSelected ? "is-selected" : ""} ${stCol ? "has-store-color" : ""}`,
        attr: { "data-shop-id": item.id },
      });
      if (stCol) card.setCssProps({ "--pt-store-color": stCol });
      card.addEventListener("click", (e) => {
        if (e.metaKey || e.ctrlKey || showSel) {
          e.preventDefault();
          e.stopPropagation();
          if (state.selectedIds.has(item.id)) state.selectedIds.delete(item.id);
          else state.selectedIds.add(item.id);
          onRerender();
        }
      });
      const top = card.createDiv({ cls: "pt-shop-card-top" });
      if (showSel) {
        const selBox = top.createEl("input", {
          cls: "pt-sel-box",
          attr: { type: "checkbox", "aria-label": `Select ${item.title}` },
        });
        selBox.checked = isSelected;
        selBox.addEventListener("click", (e) => e.stopPropagation());
        selBox.addEventListener("change", () => {
          if (selBox.checked) state.selectedIds.add(item.id);
          else state.selectedIds.delete(item.id);
          onRerender();
        });
      }
      const check = top.createEl("button", {
        cls: `pt-check ${isVisDone ? "is-checked" : ""}`,
        attr: { type: "button", "aria-label": item.completed ? "Uncheck item" : "Mark as bought" },
      });
      if (isVisDone) setIcon(check, "check");
      if (isPending) {
        const entry = state.pendingCompletions.get(item.id);
        if (entry) {
          entry.rowEl = card;
          entry.checkEl = check;
        }
      }
      check.addEventListener("click", (e) => {
        e.stopPropagation();
        handleShoppingCheckClick(app, tasksFolder, item, card, check, state, onRefresh);
      });

      const openMenu = (e: MouseEvent) =>
        openShoppingItemMenu(e, app, data, item, allStoreNames, shoppingFolder, onRefresh);
      if (Platform.isMobile) {
        const moreBtn = top.createEl("button", {
          cls: "pt-shop-item-more",
          attr: { type: "button", title: "Item options", "aria-label": "Item options" },
        });
        setIcon(moreBtn, "more-horizontal");
        moreBtn.addEventListener("click", openMenu);
      }
      card.addEventListener("contextmenu", openMenu);

      const cardTitle = card.createDiv({ cls: "pt-shop-card-title is-editable" });
      if (stCol) {
        const dot = cardTitle.createSpan({ cls: "pt-shop-store-dot" });
        dot.setCssProps({ "--pt-store-color": stCol });
      }
      cardTitle.createSpan({ text: item.title });
      cardTitle.addEventListener("click", (e) => {
        if (showSel || e.metaKey || e.ctrlKey) return;
        e.stopPropagation();
        openEditShoppingItem(app, data, item, allStoreNames, shoppingFolder, onRefresh);
      });
      const meta = card.createDiv({ cls: "pt-shop-card-store pt-shop-item-props" });
      if (state.visibleProps.has("store") || !stCol) {
        const stTag = meta.createSpan({ cls: "pt-shop-prop-tag pt-shop-prop-store", text: item.store });
        if (stCol) stTag.setCssProps({ "--pt-store-color": stCol });
      }
      if (state.visibleProps.has("aisle") && cat?.department) {
        meta.createSpan({ cls: "pt-shop-prop-tag", text: cat.department });
      }
      if (state.visibleProps.has("recurring") && cat?.recurring) {
        const rTag = meta.createSpan({ cls: "pt-shop-prop-tag pt-shop-prop-recur", attr: { title: "Recurring" } });
        setIcon(rTag, "repeat");
      }
    };

    for (const item of allOpen) renderCard(item);
    if (state.showBought) {
      for (const item of allBought) renderCard(item);
    }
    return;
  }

  // Non-store grouping (Aisle, Recurring, or None) for Active List
  if (effGroup !== "store") {
    const allItems = visibleStores.flatMap((s) =>
      state.showBought ? s.items : s.items.filter((i) => !i.completed)
    );
    const groups = new Map<string, ShoppingItem[]>();
    if (effGroup === "none") {
      groups.set("All Items", sortItems(allItems));
    } else if (effGroup === "aisle") {
      for (const item of allItems) {
        const dept = catalogByKey.get(normKey(item.title))?.department || "Unassigned Aisle";
        const list = groups.get(dept) ?? [];
        list.push(item);
        groups.set(dept, list);
      }
      for (const [k, list] of groups.entries()) groups.set(k, sortItems(list));
    } else if (effGroup === "recurring") {
      const rec: ShoppingItem[] = [];
      const std: ShoppingItem[] = [];
      for (const item of allItems) {
        if (catalogByKey.get(normKey(item.title))?.recurring) rec.push(item);
        else std.push(item);
      }
      if (rec.length > 0 || state.layout === "board") groups.set("Recurring", sortItems(rec));
      if (std.length > 0 || state.layout === "board") groups.set("Standard", sortItems(std));
    }

    const isBoardGrp = state.layout === "board";
    const gridGrp = wrap.createDiv({
      cls: isBoardGrp ? "pt-shop-board" : "pt-shop-list-view",
    });
    if (isBoardGrp) {
      gridGrp.setCssProps({ "--pt-board-col-w": `${plugin.settings.boardColWidth ?? 280}px` });
    }
    for (const [grpName, grpItems] of groups.entries()) {
      const col = gridGrp.createDiv({
        cls: `pt-shop-col ${!isBoardGrp ? "is-list-sec" : ""}`,
      });
      if (isBoardGrp) {
        attachShopColResizer(col, gridGrp, plugin);
      }
      if (effGroup === "aisle" || effGroup === "recurring") {
        col.addEventListener("dragover", (e) => {
          if (!state.draggingItem) return;
          e.preventDefault();
          col.addClass("is-drop-target");
        });
        col.addEventListener("dragleave", () => col.removeClass("is-drop-target"));
        col.addEventListener("drop", (e) => {
          if (!state.draggingItem) return;
          e.preventDefault();
          col.removeClass("is-drop-target");
          const dragged = state.draggingItem;
          state.draggingItem = null;
          void (async () => {
            const cat = catalogByKey.get(normKey(dragged.title));
            if (effGroup === "aisle" && grpName !== "Unassigned Aisle") {
              if (cat) {
                await updateCatalogItem(app, shoppingFolder, cat, {
                  title: cat.title,
                  department: grpName,
                  defaultStore: cat.defaultStore,
                  recurring: cat.recurring,
                });
              } else {
                const st = normKey(dragged.store) === normKey(UNASSIGNED_STORE) ? null : dragged.store;
                await addCatalogItem(app, shoppingFolder, dragged.title, grpName, st, false);
              }
              await onRefresh();
            } else if (effGroup === "recurring") {
              const nextRec = grpName === "Recurring";
              if (cat) {
                await setCatalogRecurring(app, shoppingFolder, cat, nextRec);
              } else if (nextRec) {
                const st = normKey(dragged.store) === normKey(UNASSIGNED_STORE) ? null : dragged.store;
                await addCatalogItem(app, shoppingFolder, dragged.title, "General", st, true);
              }
              await onRefresh();
            }
          })();
        });
      }

      if (effGroup !== "none") {
        const colHeader = col.createDiv({ cls: "pt-shop-col-header" });
        const colTitleWrap = colHeader.createDiv({ cls: "pt-shop-col-title-wrap" });
        colTitleWrap.createSpan({ cls: "pt-shop-col-title", text: grpName });
        colTitleWrap.createSpan({ cls: "pt-shop-col-count", text: String(grpItems.length) });
        if (isBoardGrp && effGroup === "aisle" && grpName !== "Unassigned Aisle") {
          wireBoardColumnReorder(col, colHeader, grpName, data.departments, state, async (next) => {
            await reorderCatalogAisles(app, shoppingFolder, next);
            await onRefresh();
          });
        }
      }
      const listEl = col.createDiv({ cls: "pt-shop-items" });
      if (grpItems.length === 0) {
        listEl.createDiv({ cls: "pt-shop-col-empty", text: "Drop items here" });
      } else {
        for (const item of grpItems) {
          renderShoppingItemRow(
            listEl,
            app,
            data,
            item,
            allStoreNames,
            shoppingFolder,
            tasksFolder,
            state,
            catalogByKey,
            storeColors,
            onRerender,
            onRefresh
          );
        }
      }
    }
    if (isBoardGrp && effGroup === "aisle") {
      renderBoardAddColumn(gridGrp, "aisle", app, shoppingFolder, data.departments, onRefresh);
    }
    return;
  }

  const isBoard = state.layout === "board" && state.selectedStore === "ALL";
  const isListLayout = state.layout === "list";
  const renderedStores =
    isListLayout && state.selectedStore === "ALL"
      ? visibleStores.filter((s) => s.openCount > 0 || (state.showBought && s.completedCount > 0))
      : visibleStores;
  const grid = wrap.createDiv({
    cls: isBoard ? "pt-shop-board" : isListLayout ? "pt-shop-list-view" : "pt-shop-single",
  });
  if (isBoard) {
    grid.setCssProps({ "--pt-board-col-w": `${plugin.settings.boardColWidth ?? 280}px` });
  }

  for (const store of renderedStores) {
    const isCollapsed = isListLayout && state.collapsedStores.has(store.name);
    const col = grid.createDiv({
      cls: `pt-shop-col ${isListLayout ? "is-list-sec" : ""} ${store.isUnassigned ? "is-unassigned" : ""}`,
    });
    if (isBoard) {
      attachShopColResizer(col, grid, plugin);
    }

    // Drag-and-drop dropzone on every store column/section
    col.addEventListener("dragover", (e) => {
      if (!state.draggingItem) return;
      e.preventDefault();
      e.stopPropagation();
      col.addClass("is-drop-target");
    });
    col.addEventListener("dragleave", () => {
      col.removeClass("is-drop-target");
    });
    col.addEventListener("drop", (e) => {
      if (!state.draggingItem) return;
      e.preventDefault();
      e.stopPropagation();
      col.removeClass("is-drop-target");
      const dragged = state.draggingItem;
      state.draggingItem = null;
      if (normKey(dragged.store) === normKey(store.name)) return;
      void (async () => {
        await moveShoppingItem(app, shoppingFolder, dragged, store.name, true);
        await onRefresh();
      })();
    });

    const colHeader = col.createDiv({ cls: "pt-shop-col-header" });
    if (isBoard && !store.isUnassigned) {
      wireBoardColumnReorder(col, colHeader, store.name, allStoreNames, state, async (next) => {
        await saveStoreOrder(app, shoppingFolder, next);
        await onRefresh();
      });
    }
    const colTitleWrap = colHeader.createDiv({ cls: `pt-shop-col-title-wrap ${isListLayout ? "is-collapsible" : ""}` });
    if (isListLayout) {
      const chev = colTitleWrap.createSpan({ cls: "pt-shop-sec-chev" });
      setIcon(chev, isCollapsed ? "chevron-right" : "chevron-down");
      colTitleWrap.addEventListener("click", () => {
        if (state.collapsedStores.has(store.name)) state.collapsedStores.delete(store.name);
        else state.collapsedStores.add(store.name);
        onRerender();
      });
    }
    const stHeaderCol = resolveStoreColor(store.name, storeColors);
    if (stHeaderCol) {
      const dot = colTitleWrap.createSpan({ cls: "pt-shop-store-dot" });
      dot.setCssProps({ "--pt-store-color": stHeaderCol });
    }
    colTitleWrap.createSpan({ cls: "pt-shop-col-title", text: store.name });
    colTitleWrap.createSpan({ cls: "pt-shop-col-count", text: String(store.openCount) });

    const colActions = colHeader.createDiv({ cls: "pt-shop-col-actions" });

    // AI auto-assign button specifically on Unassigned column when items exist
    if (store.isUnassigned && store.openCount > 0 && isAiEnabled(plugin.settings) && allStoreNames.length > 0) {
      const aiBtn = colActions.createEl("button", {
        cls: "pt-shop-col-action",
        attr: { type: "button", title: "AI Auto-Assign Stores" },
      });
      const aiIco = aiBtn.createSpan({ cls: "pt-shop-mini-ico" });
      setIcon(aiIco, "sparkles");
      aiBtn.createSpan({ text: "Auto-Sort" });
      aiBtn.addEventListener("click", () => {
        void (async () => {
          aiBtn.disabled = true;
          try {
            const openToSort = store.items
              .filter((i) => !i.completed)
              .sort((a, b) => b.lineNumber - a.lineNumber);
            const openTitles = openToSort.map((i) => i.title);
            const map = await aiAssignStoresToItems(
              plugin.settings,
              openTitles,
              allStoreNames,
              data.catalog.map((c) => ({ title: c.title, defaultStore: c.defaultStore }))
            );
            const normMap = new Map<string, string>();
            for (const [k, v] of Object.entries(map)) {
              normMap.set(normKey(k), v);
            }
            const storeByNorm = new Map<string, string>();
            for (const sn of allStoreNames) {
              storeByNorm.set(normKey(sn), sn);
            }
            for (const item of openToSort) {
              const rawTarget = map[item.title] ?? normMap.get(normKey(item.title));
              const matchedStore = rawTarget ? storeByNorm.get(normKey(rawTarget)) : undefined;
              if (matchedStore) {
                await moveShoppingItem(app, shoppingFolder, item, matchedStore, true);
              }
            }
            await onRefresh();
          } catch (err) {
            new Notice(err instanceof Error ? err.message : "AI auto-sort failed.", 0);
          } finally {
            aiBtn.disabled = false;
          }
        })();
      });
    }

    if (isCollapsed) continue;

    const openItems = sortItems(store.items.filter((i) => !i.completed));
    const boughtItems = sortItems(store.items.filter((i) => i.completed));

    const listEl = col.createDiv({
      cls: `pt-shop-items ${openItems.length === 0 ? "is-empty" : ""}`,
    });
    for (const item of openItems) {
      renderShoppingItemRow(
        listEl,
        app,
        data,
        item,
        allStoreNames,
        shoppingFolder,
        tasksFolder,
        state,
        catalogByKey,
        storeColors,
        onRerender,
        onRefresh
      );
    }

    if (boughtItems.length > 0) {
      const isExpanded = state.showBought || state.expandedBoughtStores.has(store.name);
      const boughtBar = col.createDiv({ cls: "pt-shop-bought-bar" });
      const boughtToggle = boughtBar.createEl("button", {
        cls: "pt-shop-bought-toggle",
        attr: { type: "button" },
      });
      const chev = boughtToggle.createSpan({ cls: "pt-shop-mini-ico" });
      setIcon(chev, isExpanded ? "chevron-down" : "chevron-right");
      boughtToggle.createSpan({ text: `Bought (${boughtItems.length})` });
      boughtToggle.addEventListener("click", () => {
        if (isExpanded) {
          state.expandedBoughtStores.delete(store.name);
          if (state.showBought) state.showBought = false;
        } else {
          state.expandedBoughtStores.add(store.name);
        }
        onRerender();
      });

      const clrBtn = boughtBar.createEl("button", {
        cls: "pt-shop-col-action",
        text: "Clear",
        attr: { type: "button", title: `Clear bought items in ${store.name}` },
      });
      clrBtn.addEventListener("click", () => {
        void (async () => {
          await clearCompletedInStore(app, store.filePath);
          await onRefresh();
        })();
      });

      if (isExpanded) {
        const boughtList = col.createDiv({ cls: "pt-shop-items is-bought-list" });
        for (const item of boughtItems) {
          renderShoppingItemRow(
            boughtList,
            app,
            data,
            item,
            allStoreNames,
            shoppingFolder,
            tasksFolder,
            state,
            catalogByKey,
            storeColors,
            onRerender,
            onRefresh
          );
        }
      }
    }
  }

  if (isBoard) {
    renderBoardAddColumn(grid, "store", app, shoppingFolder, allStoreNames, onRefresh);
  }
}

function renderShoppingBulkBar(
  parent: HTMLElement,
  app: App,
  data: ShoppingData,
  visibleOpen: ShoppingItem[],
  allStoreNames: string[],
  shoppingFolder: string,
  tasksFolder: string,
  state: ShoppingViewState,
  onRerender: () => void,
  onRefresh: () => Promise<void>
): void {
  const allItems = data.stores.flatMap((s) => s.items);
  const selected = allItems.filter((it) => state.selectedIds.has(it.id));
  const selectedTitles = selected.map((it) => it.title);
  const count = selected.length;
  const hasSelection = count > 0;
  const bar = parent.createDiv({ cls: "pt-bulk-bar" });
  const left = bar.createDiv({ cls: "pt-bulk-left" });

  const allChecked = visibleOpen.length > 0 && visibleOpen.every((it) => state.selectedIds.has(it.id));
  const selAllBtn = left.createEl("button", {
    cls: "pt-bulk-btn pt-bulk-link",
    text: allChecked ? "Deselect All" : "Select All",
    attr: { type: "button" },
  });
  selAllBtn.addEventListener("click", () => {
    if (allChecked) {
      for (const it of visibleOpen) state.selectedIds.delete(it.id);
    } else {
      for (const it of visibleOpen) state.selectedIds.add(it.id);
    }
    onRerender();
  });

  left.createSpan({
    cls: `pt-bulk-count ${hasSelection ? "" : "is-empty"}`,
    text: hasSelection ? `${count} selected` : "Tap items to select",
  });

  const actions = bar.createDiv({ cls: "pt-bulk-actions" });

  if (hasSelection) {
    const moveBtn = actions.createEl("button", {
      cls: "pt-bulk-btn",
      attr: { type: "button", title: "Move selected items to another store list" },
    });
    const moveIco = moveBtn.createSpan({ cls: "pt-bulk-ico" });
    setIcon(moveIco, "arrow-right-left");
    moveBtn.createSpan({ cls: "pt-bulk-lbl", text: "Move to Store" });
    const moveCaret = moveBtn.createSpan({ cls: "pt-bulk-caret" });
    setIcon(moveCaret, "chevron-down");
    moveBtn.addEventListener("click", () => {
      const menu = new Menu();
      for (const st of [...allStoreNames, UNASSIGNED_STORE]) {
        menu.addItem((mi) =>
          mi
            .setTitle(st)
            .setIcon("store")
            .onClick(() => {
              void (async () => {
                // Process in reverse line order per file so line numbers stay valid
                const sorted = [...selected].sort((a, b) => b.lineNumber - a.lineNumber);
                for (const item of sorted) {
                  await moveShoppingItem(app, shoppingFolder, item, st, true);
                }
                state.selectedIds.clear();
                state.selectMode = false;
                new Notice(`Moved ${count} item${count === 1 ? "" : "s"} to ${st}`);
                await onRefresh();
              })();
            })
        );
      }
      const rect = moveBtn.getBoundingClientRect();
      menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 });
    });

    const defStoreBtn = actions.createEl("button", {
      cls: "pt-bulk-btn",
      attr: { type: "button", title: "Set or clear default store in Pantry catalog" },
    });
    const defIco = defStoreBtn.createSpan({ cls: "pt-bulk-ico" });
    setIcon(defIco, "store");
    defStoreBtn.createSpan({ cls: "pt-bulk-lbl", text: "Default Store" });
    const defCaret = defStoreBtn.createSpan({ cls: "pt-bulk-caret" });
    setIcon(defCaret, "chevron-down");
    defStoreBtn.addEventListener("click", () => {
      const menu = new Menu();
      for (const st of allStoreNames) {
        menu.addItem((mi) =>
          mi
            .setTitle(st)
            .setIcon("store")
            .onClick(() => {
              void (async () => {
                const updated = await bulkSetCatalogDefaultStore(app, shoppingFolder, selectedTitles, st, true);
                state.selectedIds.clear();
                new Notice(`Set default store to ${st} for ${updated} item${updated === 1 ? "" : "s"}`);
                await onRefresh();
              })();
            })
        );
      }
      menu.addSeparator();
      menu.addItem((mi) =>
        mi
          .setTitle("Clear Default Store")
          .setIcon("x-circle")
          .onClick(() => {
            void (async () => {
              const updated = await bulkSetCatalogDefaultStore(app, shoppingFolder, selectedTitles, null, false);
              state.selectedIds.clear();
              new Notice(`Cleared default store for ${updated} item${updated === 1 ? "" : "s"}`);
              await onRefresh();
            })();
          })
      );
      const rect = defStoreBtn.getBoundingClientRect();
      menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 });
    });

    if (data.departments.length > 0) {
      const aisleBtn = actions.createEl("button", {
        cls: "pt-bulk-btn",
        attr: { type: "button", title: "Assign aisle in Pantry catalog" },
      });
      const aisleIco = aisleBtn.createSpan({ cls: "pt-bulk-ico" });
      setIcon(aisleIco, "folder");
      aisleBtn.createSpan({ cls: "pt-bulk-lbl", text: "Aisle" });
      const aisleCaret = aisleBtn.createSpan({ cls: "pt-bulk-caret" });
      setIcon(aisleCaret, "chevron-down");
      aisleBtn.addEventListener("click", () => {
        const menu = new Menu();
        for (const dept of data.departments) {
          menu.addItem((mi) =>
            mi
              .setTitle(dept)
              .setIcon("folder")
              .onClick(() => {
                void (async () => {
                  const updated = await bulkMoveCatalogAisle(app, shoppingFolder, selectedTitles, dept, true);
                  state.selectedIds.clear();
                  new Notice(`Moved ${updated} item${updated === 1 ? "" : "s"} to ${dept}`);
                  await onRefresh();
                })();
              })
          );
        }
        const rect = aisleBtn.getBoundingClientRect();
        menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 });
      });
    }

    const recurBtn = actions.createEl("button", {
      cls: "pt-bulk-btn",
      attr: { type: "button", title: "Toggle Recurring status in Pantry catalog" },
    });
    const recurIco = recurBtn.createSpan({ cls: "pt-bulk-ico" });
    setIcon(recurIco, "repeat");
    recurBtn.createSpan({ cls: "pt-bulk-lbl", text: "Recurring" });
    const recurCaret = recurBtn.createSpan({ cls: "pt-bulk-caret" });
    setIcon(recurCaret, "chevron-down");
    recurBtn.addEventListener("click", () => {
      const menu = new Menu();
      menu.addItem((mi) =>
        mi
          .setTitle("Mark as Recurring")
          .setIcon("repeat")
          .onClick(() => {
            void (async () => {
              const updated = await bulkSetCatalogRecurring(app, shoppingFolder, selectedTitles, true, true);
              state.selectedIds.clear();
              new Notice(`Marked ${updated} item${updated === 1 ? "" : "s"} as Recurring`);
              await onRefresh();
            })();
          })
      );
      menu.addItem((mi) =>
        mi
          .setTitle("Remove from Recurring")
          .setIcon("x-circle")
          .onClick(() => {
            void (async () => {
              const updated = await bulkSetCatalogRecurring(app, shoppingFolder, selectedTitles, false, false);
              state.selectedIds.clear();
              new Notice(`Removed Recurring from ${updated} item${updated === 1 ? "" : "s"}`);
              await onRefresh();
            })();
          })
      );
      const rect = recurBtn.getBoundingClientRect();
      menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 });
    });

    const boughtBtn = actions.createEl("button", {
      cls: "pt-bulk-btn",
      attr: { type: "button", title: "Mark selected items as bought" },
    });
    const bIco = boughtBtn.createSpan({ cls: "pt-bulk-ico" });
    setIcon(bIco, "check-circle-2");
    boughtBtn.createSpan({ cls: "pt-bulk-lbl", text: "Mark Bought" });
    boughtBtn.addEventListener("click", () => {
      void (async () => {
        const openSelected = selected.filter((i) => !i.completed);
        for (const item of openSelected) {
          await toggleShoppingItem(app, tasksFolder, item);
        }
        state.selectedIds.clear();
        state.selectMode = false;
        await onRefresh();
      })();
    });

    const delBtn = actions.createEl("button", {
      cls: "pt-bulk-btn is-danger",
      attr: { type: "button", title: "Remove selected items from active list" },
    });
    const dIco = delBtn.createSpan({ cls: "pt-bulk-ico" });
    setIcon(dIco, "trash-2");
    delBtn.createSpan({ cls: "pt-bulk-lbl", text: "Remove" });
    delBtn.addEventListener("click", () => {
      void (async () => {
        const sorted = [...selected].sort((a, b) => b.lineNumber - a.lineNumber);
        for (const item of sorted) {
          await removeShoppingItem(app, item);
        }
        state.selectedIds.clear();
        state.selectMode = false;
        await onRefresh();
      })();
    });
  }

  const closeBtn = actions.createEl("button", {
    cls: "pt-bulk-btn pt-bulk-exit",
    attr: { type: "button", title: "Exit multi-select", "aria-label": "Exit multi-select" },
  });
  const cIco = closeBtn.createSpan({ cls: "pt-bulk-ico" });
  setIcon(cIco, "x");
  closeBtn.createSpan({ cls: "pt-bulk-lbl", text: "Done" });
  closeBtn.addEventListener("click", () => {
    state.selectedIds.clear();
    state.selectMode = false;
    onRerender();
  });
}

function renderShoppingItemRow(
  parent: HTMLElement,
  app: App,
  data: ShoppingData,
  item: ShoppingItem,
  allStoreNames: string[],
  shoppingFolder: string,
  tasksFolder: string,
  state: ShoppingViewState,
  catalogByKey: Map<string, CatalogItem>,
  storeColors: Record<string, string> | undefined,
  onRerender: () => void,
  onRefresh: () => Promise<void>
): void {
  const isSelected = state.selectedIds.has(item.id);
  const showSel = state.selectMode || state.selectedIds.size > 0;
  const isPending = state.pendingCompletions.has(item.id);
  const isVisDone = item.completed || isPending;
  const isFading = isPending && state.pendingFadeActive && !state.showBought;
  const row = parent.createDiv({
    cls: `pt-shop-item ${isVisDone ? "is-completed" : ""} ${isPending ? "is-completing" : ""} ${isFading ? "is-completing-out" : ""} ${isSelected ? "is-selected" : ""}`,
    attr: { draggable: item.completed || showSel ? "false" : "true", "data-shop-id": item.id },
  });

  row.addEventListener("click", (e) => {
    if (e.metaKey || e.ctrlKey || showSel) {
      e.preventDefault();
      e.stopPropagation();
      if (state.selectedIds.has(item.id)) state.selectedIds.delete(item.id);
      else state.selectedIds.add(item.id);
      onRerender();
    }
  });

  if (!item.completed && !showSel) {
    row.addEventListener("dragstart", (e) => {
      state.draggingItem = item;
      row.addClass("is-dragging");
      e.dataTransfer?.setData("text/plain", item.id);
    });
    row.addEventListener("dragend", () => {
      state.draggingItem = null;
      row.removeClass("is-dragging");
    });
  }

  if (showSel) {
    const selBox = row.createEl("input", {
      cls: "pt-sel-box",
      attr: { type: "checkbox", "aria-label": `Select ${item.title}` },
    });
    selBox.checked = isSelected;
    selBox.addEventListener("click", (e) => e.stopPropagation());
    selBox.addEventListener("change", () => {
      if (selBox.checked) state.selectedIds.add(item.id);
      else state.selectedIds.delete(item.id);
      onRerender();
    });
  }

  const check = row.createEl("button", {
    cls: `pt-check ${isVisDone ? "is-checked" : ""}`,
    attr: { type: "button", "aria-label": item.completed ? "Uncheck item" : "Mark as bought" },
  });
  if (isVisDone) setIcon(check, "check");
  if (isPending) {
    const entry = state.pendingCompletions.get(item.id);
    if (entry) {
      entry.rowEl = row;
      entry.checkEl = check;
    }
  }
  check.addEventListener("click", (e) => {
    e.stopPropagation();
    handleShoppingCheckClick(app, tasksFolder, item, row, check, state, onRefresh);
  });

  const titleEl = row.createSpan({ cls: "pt-shop-item-title is-editable", text: item.title });
  titleEl.addEventListener("click", (e) => {
    if (showSel || e.metaKey || e.ctrlKey) return;
    e.stopPropagation();
    openEditShoppingItem(app, data, item, allStoreNames, shoppingFolder, onRefresh);
  });

  const cat = catalogByKey.get(normKey(item.title));
  const showStoreProp = state.visibleProps.has("store") && item.store && normKey(item.store) !== normKey(UNASSIGNED_STORE);
  const showAisleProp = state.visibleProps.has("aisle") && cat?.department;
  const showRecurProp = state.visibleProps.has("recurring") && cat?.recurring;
  if (showStoreProp || showAisleProp || showRecurProp) {
    const propsEl = row.createSpan({ cls: "pt-shop-item-props" });
    if (showStoreProp) {
      const stTag = propsEl.createSpan({ cls: "pt-shop-prop-tag pt-shop-prop-store", text: item.store });
      const stCol = resolveStoreColor(item.store, storeColors);
      if (stCol) stTag.setCssProps({ "--pt-store-color": stCol });
    }
    if (showAisleProp && cat) {
      propsEl.createSpan({ cls: "pt-shop-prop-tag", text: cat.department });
    }
    if (showRecurProp) {
      const rTag = propsEl.createSpan({ cls: "pt-shop-prop-tag pt-shop-prop-recur", attr: { title: "Recurring" } });
      setIcon(rTag, "repeat");
    }
  }

  const openItemMenu = (e: MouseEvent) =>
    openShoppingItemMenu(e, app, data, item, allStoreNames, shoppingFolder, onRefresh);

  if (Platform.isMobile) {
    const moreBtn = row.createEl("button", {
      cls: "pt-shop-item-more",
      attr: { type: "button", title: "Item options", "aria-label": "Item options" },
    });
    setIcon(moreBtn, "more-horizontal");
    moreBtn.addEventListener("click", openItemMenu);
  }
  row.addEventListener("contextmenu", openItemMenu);
}

function renderPantryMode(
  wrap: HTMLElement,
  app: App,
  plugin: PureTasksPlugin,
  data: ShoppingData,
  state: ShoppingViewState,
  shoppingFolder: string,
  openItemByKey: Map<string, ShoppingItem>,
  allStoreNames: string[],
  onRerender: () => void,
  onRefresh: () => Promise<void>
): void {
  // 1. Due to Restock Strip (local purchase-cadence engine)
  const restockSec = wrap.createDiv({ cls: "pt-shop-restock" });
  const restockHead = restockSec.createDiv({ cls: "pt-shop-restock-head" });
  restockHead.createEl("h2", { cls: "pt-shop-sec-title", text: "Due to Restock" });

  if (data.dueSuggestions.length > 0) {
    const addAllBtn = restockHead.createEl("button", {
      cls: "pt-shop-col-action",
      text: `Add All (${data.dueSuggestions.length})`,
      attr: { type: "button" },
    });
    addAllBtn.addEventListener("click", () => {
      void (async () => {
        for (const s of data.dueSuggestions) {
          await addShoppingItem(app, shoppingFolder, s.title, s.store);
        }
        await onRefresh();
      })();
    });

    const restockGrid = restockSec.createDiv({ cls: "pt-shop-restock-grid" });
    for (const s of data.dueSuggestions) {
      const row = restockGrid.createDiv({ cls: "pt-shop-restock-item" });
      const mainBtn = row.createEl("button", {
        cls: "pt-shop-restock-main",
        attr: { type: "button", "aria-label": `Add ${s.title} to shopping list` },
      });
      const left = mainBtn.createDiv({ cls: "pt-shop-restock-info" });
      left.createDiv({ cls: "pt-shop-restock-name", text: s.title });
      left.createDiv({
        cls: "pt-shop-restock-meta",
        text: `Every ${s.isCustomCadence ? "" : "~"}${s.avgDays}d · last ${s.daysSinceLast}d ago · ${s.store}`,
      });
      const plus = mainBtn.createSpan({ cls: "pt-shop-restock-plus" });
      setIcon(plus, "plus");
      mainBtn.addEventListener("click", () => {
        void (async () => {
          await addShoppingItem(app, shoppingFolder, s.title, s.store);
          await onRefresh();
        })();
      });

      const editBtn = row.createEl("button", {
        cls: "pt-shop-restock-edit",
        attr: {
          type: "button",
          "aria-label": `Edit ${s.title}`,
          title: "Edit Item",
        },
      });
      setIcon(editBtn, "pencil");
      editBtn.addEventListener("click", () => {
        const cat = findCatalogForTitle(data, s.title);
        const existingOnList = openItemByKey.get(normKey(s.title));
        if (cat) {
          openEditPantryItem(app, data, cat, existingOnList, allStoreNames, shoppingFolder, onRefresh);
        } else {
          const initialRestockOff = isItemRestockOff(data, s.title);
          new ShoppingItemEditorModal(app, {
            mode: "pantry",
            title: s.title,
            aisle: s.department ?? "General",
            inPantry: false,
            store: normKey(s.store) === normKey(UNASSIGNED_STORE) ? "" : s.store,
            recurring: false,
            restockDays: null,
            restockOff: initialRestockOff,
            autoRestockDays: computeItemAutoRestockDays(data.history, s.title),
            departments: data.departments,
            stores: allStoreNames,
            deleteLabel: "Dismiss",
            onSave: async (next) => {
              let store = next.store.trim();
              if (store && !allStoreNames.some((st) => normKey(st) === normKey(store))) {
                store = (await createShoppingStore(app, shoppingFolder, store)) ?? store;
              }
              const nextRestockDays = next.restockMode === "custom" ? next.restockDays : null;
              await addCatalogItem(
                app,
                shoppingFolder,
                next.title,
                next.aisle ?? "General",
                store || null,
                next.recurring,
                nextRestockDays
              );
              if (next.restockMode === "off") {
                await setRestockDismissed(app, shoppingFolder, next.title, true);
              } else if (initialRestockOff) {
                await setRestockDismissed(app, shoppingFolder, next.title, false);
              }
              await onRefresh();
            },
            onDelete: async () => {
              await dismissRestockSuggestion(app, shoppingFolder, s.title);
              await onRefresh();
            },
          }).open();
        }
      });

      const dismissBtn = row.createEl("button", {
        cls: "pt-shop-restock-dismiss",
        attr: {
          type: "button",
          "aria-label": `Dismiss ${s.title} from Due to Restock`,
          title: "Dismiss",
        },
      });
      setIcon(dismissBtn, "x");
      dismissBtn.addEventListener("click", () => {
        void (async () => {
          await dismissRestockSuggestion(app, shoppingFolder, s.title);
          await onRefresh();
        })();
      });
    }
  } else {
    restockSec.detach();
  }

  // 2. Compact Sticky Pantry Search & Target Store Bar
  const stickyWrap = wrap.createDiv({ cls: "pt-shop-pantry-sticky" });
  const filterBar = stickyWrap.createDiv({ cls: "pt-shop-pantry-bar" });
  const sIco = filterBar.createSpan({ cls: "pt-shop-quick-ico" });
  setIcon(sIco, "search");

  const searchInput = filterBar.createEl("input", {
    cls: "pt-shop-quick-input",
    attr: {
      type: "text",
      placeholder: `Filter ${data.catalog.length} pantry staples or add new...`,
    },
  });
  searchInput.value = state.pantryQuery;
  searchInput.addEventListener("input", () => {
    state.pantryQuery = searchInput.value;
    state.focusPantrySearch = true;
    onRerender();
  });

  if (state.pantryQuery.trim()) {
    const clearSearch = filterBar.createEl("button", {
      cls: "pt-shop-clear-search",
      attr: { type: "button", "aria-label": "Clear filter" },
    });
    setIcon(clearSearch, "x");
    clearSearch.addEventListener("click", () => {
      state.pantryQuery = "";
      state.focusPantrySearch = true;
      onRerender();
    });
  }

  const targetSel = filterBar.createEl("select", {
    cls: "pt-shop-quick-store",
    attr: { "aria-label": "Add tapped items to store" },
  });
  const autoOpt = targetSel.createEl("option", { value: "AUTO", text: "Add to: Default Store" });
  if (state.pantryTargetStore === "AUTO") autoOpt.selected = true;
  for (const name of [...allStoreNames, UNASSIGNED_STORE]) {
    const opt = targetSel.createEl("option", { value: name, text: `Add to: ${name}` });
    if (state.pantryTargetStore === name) opt.selected = true;
  }
  targetSel.addEventListener("change", () => {
    state.pantryTargetStore = targetSel.value;
  });

  const recurringItems = data.catalog.filter((c) => c.recurring);
  const recurringCount = recurringItems.length;
  if (recurringCount > 0) {
    const recurBtn = filterBar.createEl("button", {
      cls: "pt-shop-recur-btn",
      attr: { type: "button", title: "Add all items flagged Recurring to their stores" },
    });
    const rIco = recurBtn.createSpan({ cls: "pt-shop-mini-ico" });
    setIcon(rIco, "repeat");
    recurBtn.createSpan({ text: `Add Recurring (${recurringCount})` });
    recurBtn.addEventListener("click", () => runAddRecurring(app, data, shoppingFolder, onRefresh));
  }

  if (state.focusPantrySearch) {
    state.focusPantrySearch = false;
    window.setTimeout(() => {
      searchInput.focus();
      const len = searchInput.value.length;
      searchInput.setSelectionRange(len, len);
    }, 5);
  }

  // Filter catalog items
  const q = state.pantryQuery.trim().toLowerCase();
  const filtered = data.catalog.filter((c) => {
    if (state.pantryDeptFilters.size > 0 && !state.pantryDeptFilters.has(c.department)) {
      return false;
    }
    if (q) {
      return (
        c.title.toLowerCase().includes(q) ||
        c.department.toLowerCase().includes(q) ||
        (c.defaultStore ?? "").toLowerCase().includes(q)
      );
    }
    return true;
  });

  // Sticky Bulk Action Bar inside stickyWrap so it stays pinned at top on iPad & Mac
  if (state.selectMode || state.selectedPantryTitles.size > 0) {
    renderPantryBulkBar(
      stickyWrap,
      app,
      data,
      filtered,
      allStoreNames,
      shoppingFolder,
      state,
      onRerender,
      onRefresh
    );
  }

  // Inline "+ Add new staple" bar with Aisle & Store selectors when search has text and no exact match
  if (q && !data.catalog.some((c) => normKey(c.title) === normKey(q))) {
    const newTitle = state.pantryQuery.trim();
    const addBar = wrap.createDiv({ cls: "pt-shop-add-new-bar" });
    const addInfo = addBar.createDiv({ cls: "pt-shop-add-new-info" });
    const pIco = addInfo.createSpan({ cls: "pt-shop-mini-ico" });
    setIcon(pIco, "plus");
    addInfo.createSpan({ cls: "pt-shop-add-new-title", text: `New staple: "${newTitle}"` });

    const controls = addBar.createDiv({ cls: "pt-shop-add-new-controls" });
    const aisleSel = controls.createEl("select", {
      cls: "pt-shop-add-new-select",
      attr: { "aria-label": "Select aisle for new pantry staple" },
    });
    const defaultAisle =
      state.pantryActiveGroup && !state.pantryActiveGroup.startsWith("__") && data.departments.includes(state.pantryActiveGroup)
        ? state.pantryActiveGroup
        : state.pantryDeptFilters.size === 1
        ? Array.from(state.pantryDeptFilters)[0]
        : data.departments[0] ?? "General";
    const aisleChoices = data.departments.length > 0 ? data.departments : ["General"];
    for (const d of aisleChoices) {
      const opt = aisleSel.createEl("option", { value: d, text: d });
      if (d === defaultAisle) opt.selected = true;
    }

    const storeSel = controls.createEl("select", {
      cls: "pt-shop-add-new-select",
      attr: { "aria-label": "Select default store for new pantry staple" },
    });
    const noneOpt = storeSel.createEl("option", { value: "", text: "No Default Store" });
    if (state.pantryTargetStore === "AUTO" || state.pantryTargetStore === UNASSIGNED_STORE) {
      noneOpt.selected = true;
    }
    for (const st of allStoreNames) {
      const opt = storeSel.createEl("option", { value: st, text: st });
      if (state.pantryTargetStore === st) opt.selected = true;
    }

    const addBothBtn = controls.createEl("button", {
      cls: "pt-bulk-btn is-primary",
      text: "Add to Pantry & List",
      attr: { type: "button" },
    });
    addBothBtn.addEventListener("click", () => {
      void (async () => {
        const dept = aisleSel.value || "General";
        const defStore = storeSel.value || null;
        const targetListStore = defStore || UNASSIGNED_STORE;
        await addCatalogItem(app, shoppingFolder, newTitle, dept, defStore);
        await addShoppingItem(app, shoppingFolder, newTitle, targetListStore);
        state.pantryQuery = "";
        state.pantryActiveGroup = dept;
        state.focusPantrySearch = true;
        new Notice(`Added "${newTitle}" to ${dept} & ${targetListStore}`);
        await onRefresh();
      })();
    });

    const addPantryBtn = controls.createEl("button", {
      cls: "pt-bulk-btn",
      text: "Pantry Only",
      attr: { type: "button" },
    });
    addPantryBtn.addEventListener("click", () => {
      void (async () => {
        const dept = aisleSel.value || "General";
        const defStore = storeSel.value || null;
        await addCatalogItem(app, shoppingFolder, newTitle, dept, defStore);
        state.pantryQuery = "";
        state.pantryActiveGroup = dept;
        state.focusPantrySearch = true;
        new Notice(`Added "${newTitle}" to ${dept}`);
        await onRefresh();
      })();
    });
  }

  if (filtered.length === 0) {
    wrap.createDiv({ cls: "pt-shop-col-empty", text: "No matching pantry staples." });
    return;
  }

  const storeColors = plugin.settings.storeColors;
  const effGroup: "aisle" | "store" | "recurring" | "none" =
    state.groupBy === "default" ? "aisle" : state.groupBy;
  const layout = state.pantryLayout;
  const dir = state.sortAsc ? 1 : -1;

  const sortCatalog = (items: CatalogItem[]): CatalogItem[] => {
    if (state.sort === "default") return items;
    return [...items].sort((a, b) => {
      let cmp = 0;
      if (state.sort === "alpha") {
        cmp = a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
      } else if (state.sort === "store") {
        const sa = openItemByKey.get(normKey(a.title))?.store || a.defaultStore || "zzz";
        const sb = openItemByKey.get(normKey(b.title))?.store || b.defaultStore || "zzz";
        cmp = sa.localeCompare(sb, undefined, { sensitivity: "base" }) || a.title.localeCompare(b.title);
      } else if (state.sort === "aisle") {
        cmp = a.department.localeCompare(b.department, undefined, { sensitivity: "base" }) || a.title.localeCompare(b.title);
      } else if (state.sort === "status") {
        const onA = openItemByKey.has(normKey(a.title)) ? 0 : 1;
        const onB = openItemByKey.has(normKey(b.title)) ? 0 : 1;
        cmp = onA - onB || a.title.localeCompare(b.title);
      }
      return cmp * dir;
    });
  };

  // Build ordered groups based on effGroup
  const groups = new Map<string, CatalogItem[]>();
  if (effGroup === "none") {
    groups.set("__ALL__", sortCatalog(filtered));
  } else if (effGroup === "aisle") {
    if (!q) {
      for (const d of data.departments) groups.set(d, []);
    }
    for (const item of filtered) {
      const list = groups.get(item.department) ?? [];
      list.push(item);
      groups.set(item.department, list);
    }
    for (const [k, list] of groups.entries()) groups.set(k, sortCatalog(list));
  } else if (effGroup === "store") {
    if (!q) {
      for (const st of allStoreNames) groups.set(st, []);
      groups.set(UNASSIGNED_STORE, []);
    }
    for (const item of filtered) {
      const st = openItemByKey.get(normKey(item.title))?.store || item.defaultStore || UNASSIGNED_STORE;
      const list = groups.get(st) ?? [];
      list.push(item);
      groups.set(st, list);
    }
    for (const [k, list] of groups.entries()) groups.set(k, sortCatalog(list));
  } else if (effGroup === "recurring") {
    groups.set("Recurring", sortCatalog(filtered.filter((c) => c.recurring)));
    groups.set("Standard", sortCatalog(filtered.filter((c) => !c.recurring)));
  }

  const handleGroupDrop = async (dragged: CatalogItem, targetGroup: string) => {
    if (effGroup === "aisle") {
      if (normKey(dragged.department) === normKey(targetGroup)) return;
      await updateCatalogItem(app, shoppingFolder, dragged, {
        title: dragged.title,
        department: targetGroup,
        defaultStore: dragged.defaultStore,
        recurring: dragged.recurring,
      });
      await onRefresh();
    } else if (effGroup === "store") {
      const nextStore = normKey(targetGroup) === normKey(UNASSIGNED_STORE) ? null : targetGroup;
      await setCatalogDefaultStore(app, shoppingFolder, dragged.title, nextStore, false);
      const onList = openItemByKey.get(normKey(dragged.title));
      if (onList && normKey(onList.store) !== normKey(targetGroup)) {
        await moveShoppingItem(app, shoppingFolder, onList, targetGroup, false);
      }
      await onRefresh();
    } else if (effGroup === "recurring") {
      const nextRecur = targetGroup === "Recurring";
      if (dragged.recurring === nextRecur) return;
      await setCatalogRecurring(app, shoppingFolder, dragged, nextRecur);
      await onRefresh();
    }
  };

  const wireDropTarget = (el: HTMLElement, targetGroup: string) => {
    if (effGroup === "none") return;
    el.addEventListener("dragover", (e) => {
      if (!state.draggingCatalogItem) return;
      e.preventDefault();
      el.addClass("is-drop-target");
    });
    el.addEventListener("dragleave", (e) => {
      if (!el.contains(e.relatedTarget as Node | null)) {
        el.removeClass("is-drop-target");
      }
    });
    el.addEventListener("drop", (e) => {
      e.preventDefault();
      el.removeClass("is-drop-target");
      const dragged = state.draggingCatalogItem;
      state.draggingCatalogItem = null;
      if (dragged) void handleGroupDrop(dragged, targetGroup);
    });
  };

  // Smart Usuals: pinned (#recurring) + repeat purchases (2+ distinct trips or due restock), minus explicitly excluded
  const historyDatesByKey = new Map<string, Set<string>>();
  const lastPurchaseByKey = new Map<string, string>();
  for (const h of data.history) {
    const k = normKey(h.item);
    if (!k) continue;
    let dateSet = historyDatesByKey.get(k);
    if (!dateSet) {
      dateSet = new Set<string>();
      historyDatesByKey.set(k, dateSet);
    }
    dateSet.add(h.date);
    const prevLast = lastPurchaseByKey.get(k) ?? "";
    if (h.date > prevLast) lastPurchaseByKey.set(k, h.date);
  }
  const purchaseCountOf = (title: string): number => historyDatesByKey.get(normKey(title))?.size ?? 0;
  const dueKeys = new Set(data.dueSuggestions.map((s) => normKey(s.title)));
  const excludedUsualKeys = new Set(data.excludedUsuals.map((t) => normKey(t)));
  const isAutoUsual = (c: CatalogItem): boolean =>
    purchaseCountOf(c.title) >= 2 || dueKeys.has(normKey(c.title));
  const isExcludedUsual = (c: CatalogItem): boolean => excludedUsualKeys.has(normKey(c.title));
  const isUsualItem = (c: CatalogItem): boolean =>
    c.recurring || (isAutoUsual(c) && !isExcludedUsual(c));

  const usualsItems = data.catalog
    .filter(isUsualItem)
    .sort((a, b) => {
      const ra = a.recurring ? 1 : 0;
      const rb = b.recurring ? 1 : 0;
      if (ra !== rb) return rb - ra;
      const ha = purchaseCountOf(a.title);
      const hb = purchaseCountOf(b.title);
      if (ha !== hb) return hb - ha;
      return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
    });
  const recentOneOffs = data.catalog
    .filter((c) => !isUsualItem(c) && !isExcludedUsual(c) && purchaseCountOf(c.title) === 1)
    .sort((a, b) => {
      const da = lastPurchaseByKey.get(normKey(a.title)) ?? "";
      const db = lastPurchaseByKey.get(normKey(b.title)) ?? "";
      if (da !== db) return db.localeCompare(da);
      return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
    });
  const excludedUsualItems = data.catalog
    .filter((c) => isExcludedUsual(c) && isAutoUsual(c))
    .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));

  const renderPantryItem = (containerEl: HTMLElement, c: CatalogItem, variant: "chip" | "check" | "list" | "board") => {
    const existingOnList = openItemByKey.get(normKey(c.title)) ?? null;
    const pendingToggle = state.pendingPantryToggles.get(normKey(c.title));
    const isAdded = pendingToggle ? pendingToggle.action === "add" : Boolean(existingOnList);
    const isPendingFade = Boolean(pendingToggle && pendingToggle.fadeOnCommit && state.pendingPantryFadeActive);
    const isPantrySel = state.selectedPantryTitles.has(c.title);
    const showPantrySel = state.selectMode || state.selectedPantryTitles.size > 0;
    const effStore = existingOnList?.store || c.defaultStore || null;
    const storeColor = resolveStoreColor(effStore, storeColors);

    const variantCls =
      variant === "check"
        ? "pt-shop-check-row"
        : variant === "list"
        ? "pt-shop-pantry-row"
        : variant === "board"
        ? "pt-shop-pantry-bcard"
        : "pt-shop-chip";

    const tile = containerEl.createDiv({
      cls: `pt-shop-pantry-tile ${variantCls} ${isAdded ? "is-on-list" : ""} ${pendingToggle ? "is-completing" : ""} ${isPendingFade ? "is-completing-out" : ""} ${isPantrySel ? "is-selected" : ""} ${storeColor ? "has-store-color" : ""}`,
      attr: {
        "data-pantry-title": c.title,
        draggable: showPantrySel || effGroup === "none" ? "false" : "true",
        role: "button",
        tabindex: "0",
        title: effStore ? `${c.title} · ${effStore}` : c.title,
      },
    });
    if (storeColor) {
      tile.setCssProps({ "--pt-store-color": storeColor });
    }

    if (!showPantrySel && effGroup !== "none") {
      tile.addEventListener("dragstart", (e) => {
        state.draggingCatalogItem = c;
        tile.addClass("is-dragging");
        e.dataTransfer?.setData("text/plain", c.title);
      });
      tile.addEventListener("dragend", () => {
        state.draggingCatalogItem = null;
        tile.removeClass("is-dragging");
      });
    }

    let circleEl: HTMLElement | null = null;
    if (showPantrySel) {
      const selBox = tile.createEl("input", {
        cls: "pt-sel-box",
        attr: { type: "checkbox", "aria-label": `Select ${c.title}` },
      });
      selBox.checked = isPantrySel;
      selBox.addEventListener("click", (e) => e.stopPropagation());
      selBox.addEventListener("change", () => {
        if (selBox.checked) state.selectedPantryTitles.add(c.title);
        else state.selectedPantryTitles.delete(c.title);
        state.confirmingPantryBulkDelete = false;
        onRerender();
      });
    } else {
      circleEl = tile.createSpan({ cls: `pt-shop-check-circle ${isAdded ? "is-checked" : ""}` });
      if (isAdded) {
        setIcon(circleEl, "check");
      }
    }

    tile.createSpan({ cls: "pt-shop-chip-name", text: c.title });

    // Optional visible properties (Store, Aisle, Recurring)
    const showStoreProp = state.visibleProps.has("store") && effStore && effStore !== UNASSIGNED_STORE;
    const showAisleProp = state.visibleProps.has("aisle") && c.department;
    const showRecurProp = state.visibleProps.has("recurring") && c.recurring;

    if (showStoreProp || showAisleProp || showRecurProp) {
      const propsEl = tile.createSpan({ cls: "pt-shop-item-props" });
      if (showStoreProp && effStore) {
        const stPill = propsEl.createSpan({ cls: "pt-shop-prop-tag pt-shop-prop-store", text: effStore });
        if (storeColor) stPill.setCssProps({ "--pt-store-color": storeColor });
      }
      if (showAisleProp) {
        propsEl.createSpan({ cls: "pt-shop-prop-tag", text: c.department });
      }
      if (showRecurProp) {
        const rTag = propsEl.createSpan({ cls: "pt-shop-prop-tag pt-shop-prop-recur", attr: { title: "Recurring" } });
        setIcon(rTag, "repeat");
      }
    }

    if (showPantrySel && isAdded) {
      const onMark = tile.createSpan({
        cls: "pt-shop-onlist-mark",
        attr: { title: "On shopping list" },
      });
      setIcon(onMark, "check");
    }

    if (storeColor && !showStoreProp) {
      const dot = tile.createSpan({
        cls: "pt-shop-store-dot pt-shop-check-dot",
        attr: { title: effStore ?? "" },
      });
      dot.setCssProps({ "--pt-store-color": storeColor });
    }

    const openEditor = () =>
      openEditPantryItem(app, data, c, existingOnList, allStoreNames, shoppingFolder, onRefresh);

    const showTileMenu = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const menu = new Menu();
      menu.addItem((mi) => mi.setTitle("Edit Item").setIcon("pencil").onClick(() => openEditor()));
      const inUsuals = isUsualItem(c);
      menu.addItem((mi) =>
        mi
          .setTitle(inUsuals ? "Remove from Usuals" : "Add to Usuals")
          .setIcon(inUsuals ? "x" : "repeat")
          .onClick(() => {
            void (async () => {
              if (inUsuals) {
                await removeCatalogUsual(app, shoppingFolder, c, isAutoUsual(c));
              } else {
                await addCatalogUsual(app, shoppingFolder, c);
              }
              await onRefresh();
            })();
          })
      );
      if (allStoreNames.length > 0 || c.defaultStore) {
        menu.addSeparator();
        menu.addItem((mi) => {
          mi.setTitle("Default Store").setIcon("store");
          const sub = (mi as unknown as { setSubmenu?: () => Menu }).setSubmenu?.();
          if (sub) {
            for (const st of allStoreNames) {
              sub.addItem((subItem) =>
                subItem
                  .setTitle(st)
                  .setChecked(c.defaultStore === st)
                  .onClick(() => {
                    void (async () => {
                      await setCatalogDefaultStore(app, shoppingFolder, c.title, st, false);
                      if (existingOnList && normKey(existingOnList.store) !== normKey(st)) {
                        await moveShoppingItem(app, shoppingFolder, existingOnList, st, false);
                      }
                      await onRefresh();
                    })();
                  })
              );
            }
            if (c.defaultStore) {
              sub.addSeparator();
              sub.addItem((subItem) =>
                subItem.setTitle("Clear Default Store").setIcon("x").onClick(() => {
                  void (async () => {
                    await setCatalogDefaultStore(app, shoppingFolder, c.title, null, false);
                    await onRefresh();
                  })();
                })
              );
            }
          }
        });
      }
      menu.addSeparator();
      menu.addItem((mi) =>
        mi
          .setTitle("Remove from Pantry")
          .setIcon("trash-2")
          .onClick(() => {
            void (async () => {
              await removeCatalogItem(app, shoppingFolder, c.lineNumber);
              await onRefresh();
            })();
          })
      );
      menu.showAtMouseEvent(e);
    };
    tile.addEventListener("contextmenu", showTileMenu);

    const moreBtn = tile.createEl("button", {
      cls: "pt-shop-item-more",
      attr: { type: "button", "aria-label": `Edit or manage ${c.title}`, title: "Edit Item" },
    });
    setIcon(moreBtn, "more-horizontal");
    moreBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      showTileMenu(e);
    });
    moreBtn.addEventListener("touchstart", (e) => e.stopPropagation(), { passive: true });

    let pressTimer: number | null = null;
    let longPressed = false;
    tile.addEventListener("touchstart", () => {
      longPressed = false;
      pressTimer = window.setTimeout(() => {
        longPressed = true;
        openEditor();
      }, 520);
    }, { passive: true });
    const cancelPress = () => {
      if (pressTimer !== null) window.clearTimeout(pressTimer);
      pressTimer = null;
    };
    tile.addEventListener("touchend", cancelPress);
    tile.addEventListener("touchmove", cancelPress, { passive: true });
    tile.addEventListener("touchcancel", cancelPress);

    tile.addEventListener("click", (e) => {
      if (longPressed) {
        longPressed = false;
        e.preventDefault();
        return;
      }
      if (e.metaKey || e.ctrlKey || state.selectMode || state.selectedPantryTitles.size > 0) {
        e.preventDefault();
        e.stopPropagation();
        if (state.selectedPantryTitles.has(c.title)) state.selectedPantryTitles.delete(c.title);
        else state.selectedPantryTitles.add(c.title);
        state.confirmingPantryBulkDelete = false;
        onRerender();
        return;
      }
      const fadeOnCommit = Boolean(existingOnList) && state.pantryActiveGroup === "__ON_LIST__";
      handlePantryTileToggle(
        app,
        shoppingFolder,
        c,
        existingOnList,
        tile,
        circleEl,
        fadeOnCommit,
        state,
        onRefresh
      );
    });
    tile.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        tile.click();
      }
    });
  };

  const onListCatalogItems = sortCatalog(
    data.catalog.filter((c) => openItemByKey.has(normKey(c.title)))
  );

  const propExtraWidth =
    (state.visibleProps.has("store") ? 76 : 0) +
    (state.visibleProps.has("aisle") ? 96 : 0) +
    (state.visibleProps.has("recurring") ? 28 : 0);
  const computeCheckColMin = (items: CatalogItem[]): number => {
    const maxLen = items.reduce((m, c) => Math.max(m, c.title.length), 0);
    return Math.min(390, Math.max(215, Math.ceil(maxLen * 8.8) + 68 + propExtraWidth));
  };

  // Board layout: horizontal columns per group (resizable, reorderable, independent scroll)
  if (layout === "board") {
    const boardEl = wrap.createDiv({ cls: "pt-shop-board pt-shop-pantry-board" });
    boardEl.setCssProps({ "--pt-board-col-w": `${plugin.settings.boardColWidth ?? 280}px` });
    for (const [groupName, items] of groups.entries()) {
      const col = boardEl.createDiv({ cls: "pt-shop-col pt-shop-pantry-col" });
      attachShopColResizer(col, boardEl, plugin);
      wireDropTarget(col, groupName);
      if (effGroup !== "none") {
        const head = col.createDiv({ cls: "pt-shop-col-header" });
        const left = head.createDiv({ cls: "pt-shop-col-title-wrap" });
        if (effGroup === "store") {
          const stCol = resolveStoreColor(groupName, storeColors);
          if (stCol) {
            const dot = left.createSpan({ cls: "pt-shop-store-dot" });
            dot.setCssProps({ "--pt-store-color": stCol });
          }
        }
        left.createSpan({ cls: "pt-shop-col-title", text: groupName });
        left.createSpan({ cls: "pt-shop-col-count", text: String(items.length) });

        if (effGroup === "aisle") {
          wireBoardColumnReorder(col, head, groupName, data.departments, state, async (next) => {
            await reorderCatalogAisles(app, shoppingFolder, next);
            await onRefresh();
          });
        } else if (effGroup === "store" && normKey(groupName) !== normKey(UNASSIGNED_STORE)) {
          wireBoardColumnReorder(col, head, groupName, allStoreNames, state, async (next) => {
            await saveStoreOrder(app, shoppingFolder, next);
            await onRefresh();
          });
        }
      }
      const listEl = col.createDiv({ cls: "pt-shop-items pt-shop-pantry-board-items" });
      if (items.length === 0) {
        listEl.createDiv({ cls: "pt-shop-col-empty", text: "Drop items here" });
      } else {
        for (const c of items) renderPantryItem(listEl, c, "board");
      }
    }
    if (effGroup === "aisle") {
      renderBoardAddColumn(boardEl, "aisle", app, shoppingFolder, data.departments, onRefresh);
    } else if (effGroup === "store") {
      renderBoardAddColumn(boardEl, "store", app, shoppingFolder, allStoreNames, onRefresh);
    }
  } else if (layout === "list") {
    // Classic List layout (single-column rows grouped by section)
    for (const [groupName, items] of groups.entries()) {
      const onListCount = items.filter((c) => openItemByKey.has(normKey(c.title))).length;
      const collapsed = effGroup !== "none" && state.collapsedAisles.has(groupName) && !q;
      const sec = wrap.createDiv({ cls: `pt-shop-pantry-sec ${collapsed ? "is-collapsed" : ""}` });
      wireDropTarget(sec, groupName);

      if (effGroup !== "none") {
        const head = sec.createEl("button", { cls: "pt-shop-pantry-head", attr: { type: "button" } });
        const chev = head.createSpan({ cls: "pt-shop-mini-ico pt-shop-head-chev" });
        setIcon(chev, collapsed ? "chevron-right" : "chevron-down");
        if (effGroup === "store") {
          const stCol = resolveStoreColor(groupName, storeColors);
          if (stCol) {
            const dot = head.createSpan({ cls: "pt-shop-store-dot" });
            dot.setCssProps({ "--pt-store-color": stCol });
          }
        }
        head.createSpan({ cls: "pt-shop-dept-title", text: groupName });
        head.createSpan({ cls: "pt-shop-col-count", text: String(items.length) });
        if (onListCount > 0) head.createSpan({ cls: "pt-shop-head-onlist", text: `${onListCount} on list` });
        head.addEventListener("click", () => {
          if (state.collapsedAisles.has(groupName)) state.collapsedAisles.delete(groupName);
          else state.collapsedAisles.add(groupName);
          onRerender();
        });
        if (collapsed) continue;
      }

      const container = sec.createDiv({ cls: "pt-shop-pantry-list" });
      if (items.length === 0) {
        container.createDiv({ cls: "pt-shop-col-empty", text: "Drop items here" });
      } else {
        for (const c of items) renderPantryItem(container, c, "list");
      }
    }
  } else if (q || effGroup === "none") {
    // Global Search Results or Flat View: Clean Check Grid
    const pane = wrap.createDiv({ cls: "pt-pantry-flat-pane" });
    if (q) {
      const head = pane.createDiv({ cls: "pt-pantry-pane-head" });
      const left = head.createDiv({ cls: "pt-pantry-pane-title-wrap" });
      left.createSpan({ cls: "pt-pantry-pane-title", text: "Search Results" });
      left.createSpan({ cls: "pt-pantry-pane-count", text: `${filtered.length} found` });
    }
    const grid = pane.createDiv({ cls: "pt-pantry-check-grid" });
    const sortedMatches = sortCatalog(filtered);
    grid.setCssProps({ "--pt-check-col-min": `${computeCheckColMin(sortedMatches)}px` });
    for (const c of sortedMatches) renderPantryItem(grid, c, "check");
  } else {
    // Default Plan Trip View: 2-Pane Aisle Split + Smart Usuals & On List + Clean Check Grid
    const groupKeys = Array.from(groups.keys());
    const USUALS_KEY = "__USUALS__";
    const ONLIST_KEY = "__ONLIST__";
    const hasUsuals = usualsItems.length > 0;

    // Resolve active group cleanly
    let activeKey = state.pantryActiveGroup;
    const isValidKey =
      activeKey === USUALS_KEY ||
      activeKey === ONLIST_KEY ||
      groups.has(activeKey);
    if (!isValidKey) {
      activeKey = hasUsuals ? USUALS_KEY : (groupKeys[0] ?? USUALS_KEY);
      state.pantryActiveGroup = activeKey;
    }

    const isRailCollapsed = Boolean(plugin.settings.pantryRailCollapsed);
    const railColorRaw = (plugin.settings.pantryRailColor ?? "").trim();
    let railToneCls = "";
    if (railColorRaw) {
      const hex = railColorRaw.replace(/^#/, "");
      const fullHex = hex.length === 3 ? hex.split("").map((ch) => ch + ch).join("") : hex;
      if (/^[0-9a-f]{6}$/i.test(fullHex)) {
        const r = parseInt(fullHex.slice(0, 2), 16) / 255;
        const g = parseInt(fullHex.slice(2, 4), 16) / 255;
        const b = parseInt(fullHex.slice(4, 6), 16) / 255;
        const toLin = (v: number) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
        const lum = 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
        railToneCls = lum < 0.36 ? "is-rail-dark" : "is-rail-light";
      }
    }

    const split = wrap.createDiv({
      cls: `pt-pantry-split ${isRailCollapsed ? "is-rail-collapsed" : ""} ${railToneCls}`,
    });
    if (plugin.settings.pantryRailWidth) {
      split.setCssProps({ "--pt-pantry-rail-w": `${plugin.settings.pantryRailWidth}px` });
    }
    if (railColorRaw) {
      split.setCssProps({ "--pt-pantry-rail-bg": railColorRaw });
    }

    const rail = split.createDiv({ cls: "pt-pantry-rail" });

    // Drag handle along the aisle column seam (drag left to hide, double-click to reset)
    const railResizer = split.createDiv({
      cls: "pt-pantry-resizer",
      attr: { title: "Drag to resize aisle column (drag left to hide, double-click to reset)" },
    });
    railResizer.addEventListener("pointerdown", (e) => {
      if ((e.pointerType !== "touch" && e.button !== 0) || plugin.settings.pantryRailCollapsed) return;
      e.preventDefault();
      e.stopPropagation();
      try {
        railResizer.setPointerCapture(e.pointerId);
      } catch {
        // ignore if unsupported
      }
      const startX = e.clientX;
      const startW = rail.getBoundingClientRect().width || plugin.settings.pantryRailWidth || 224;
      let latestW = Math.round(startW);
      let willCollapse = false;
      split.addClass("is-resizing-rail");
      railResizer.addClass("is-resizing");

      const onMove = (ev: PointerEvent) => {
        const rawW = Math.round(startW + (ev.clientX - startX));
        willCollapse = rawW < 105;
        rail.toggleClass("is-collapsing", willCollapse);
        const clampedW = Math.max(150, Math.min(380, rawW));
        if (!willCollapse) {
          latestW = clampedW;
        }
        split.setCssProps({ "--pt-pantry-rail-w": `${willCollapse ? Math.max(68, rawW) : clampedW}px` });
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        split.removeClass("is-resizing-rail");
        railResizer.removeClass("is-resizing");
        rail.removeClass("is-collapsing");
        if (willCollapse) {
          split.setCssProps({ "--pt-pantry-rail-w": `${latestW}px` });
          plugin.settings.pantryRailCollapsed = true;
          void plugin.saveSettings();
          onRerender();
          return;
        }
        plugin.settings.pantryRailWidth = latestW;
        void plugin.saveSettings();
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });
    railResizer.addEventListener("dblclick", (e) => {
      e.preventDefault();
      e.stopPropagation();
      plugin.settings.pantryRailWidth = undefined;
      split.setCssProps({ "--pt-pantry-rail-w": "224px" });
      void plugin.saveSettings();
    });

    // Smart Views pinned at top of rail
    const smartSec = rail.createDiv({ cls: "pt-pantry-rail-smart" });
    const makeRailBtn = (
      parentEl: HTMLElement,
      key: string,
      label: string,
      totalCnt: number,
      pickedCnt: number,
      opts?: { highlightZero?: boolean; storeColor?: string | null; dropGroup?: string }
    ) => {
      const isAct = activeKey === key;
      const btn = parentEl.createEl("button", {
        cls: `pt-pantry-rail-btn ${isAct ? "is-active" : ""}`,
        attr: { type: "button" },
      });
      if (opts?.dropGroup) wireDropTarget(btn, opts.dropGroup);
      const lblWrap = btn.createSpan({ cls: "pt-pantry-rail-lbl" });
      if (opts?.storeColor) {
        const dot = lblWrap.createSpan({ cls: "pt-shop-store-dot" });
        dot.setCssProps({ "--pt-store-color": opts.storeColor });
      }
      lblWrap.createSpan({ text: label });

      const showPicked = pickedCnt > 0 || opts?.highlightZero;
      btn.createSpan({
        cls: `pt-pantry-rail-cnt ${showPicked && pickedCnt > 0 ? "is-picked" : ""}`,
        text: String(showPicked ? pickedCnt : totalCnt),
      });
      btn.addEventListener("click", () => {
        if (key !== USUALS_KEY) {
          state.managingUsuals = false;
          state.usualsManageQuery = "";
        }
        state.pantryActiveGroup = key;
        onRerender();
      });
    };

    const usualsPicked = usualsItems.filter((c) => openItemByKey.has(normKey(c.title))).length;
    makeRailBtn(smartSec, USUALS_KEY, "Usuals", usualsItems.length, usualsPicked);
    makeRailBtn(smartSec, ONLIST_KEY, "On List", onListCatalogItems.length, onListCatalogItems.length, {
      highlightZero: true,
    });

    // Aisle / Group list
    const railList = rail.createDiv({ cls: "pt-pantry-rail-list" });
    for (const [groupName, items] of groups.entries()) {
      const pickedCnt = items.filter((c) => openItemByKey.has(normKey(c.title))).length;
      const stCol = effGroup === "store" ? resolveStoreColor(groupName, storeColors) : null;
      makeRailBtn(railList, groupName, groupName, items.length, pickedCnt, {
        storeColor: stCol,
        dropGroup: groupName,
      });
    }

    // Right Pane: Active Aisle Check Grid
    const pane = split.createDiv({ cls: "pt-pantry-pane" });
    let rightTitle = activeKey;
    let rightItems: CatalogItem[] = [];
    if (activeKey === USUALS_KEY) {
      rightTitle = "Usuals";
      rightItems = usualsItems;
    } else if (activeKey === ONLIST_KEY) {
      rightTitle = "On List";
      rightItems = onListCatalogItems;
    } else {
      rightTitle = activeKey;
      rightItems = groups.get(activeKey) ?? [];
    }

    const rightPickedCount = rightItems.filter((c) => openItemByKey.has(normKey(c.title))).length;
    const isUsualsPane = activeKey === USUALS_KEY;
    const isManagingUsuals = isUsualsPane && state.managingUsuals;

    const paneHead = pane.createDiv({ cls: "pt-pantry-pane-head" });
    const paneTitleWrap = paneHead.createDiv({ cls: "pt-pantry-pane-title-wrap" });
    paneTitleWrap.createEl("h3", { cls: "pt-pantry-pane-title", text: rightTitle });
    paneTitleWrap.createSpan({ cls: "pt-pantry-pane-count", text: String(rightItems.length) });

    const paneActions = paneHead.createDiv({ cls: "pt-pantry-pane-actions" });
    if (rightPickedCount > 0 && !isManagingUsuals) {
      paneActions.createSpan({
        cls: "pt-pantry-pane-onlist",
        text: `${rightPickedCount} on list`,
      });
    }
    if (isUsualsPane) {
      const manageBtn = paneActions.createEl("button", {
        cls: `pt-usuals-manage-btn ${isManagingUsuals ? "is-active" : ""}`,
        attr: {
          type: "button",
          "aria-pressed": String(isManagingUsuals),
        },
      });
      const mIco = manageBtn.createSpan({ cls: "pt-shop-mini-ico" });
      setIcon(mIco, isManagingUsuals ? "check" : "sliders-horizontal");
      manageBtn.createSpan({ text: isManagingUsuals ? "Done" : "Manage" });
      manageBtn.addEventListener("click", () => {
        state.managingUsuals = !state.managingUsuals;
        if (!state.managingUsuals) state.usualsManageQuery = "";
        onRerender();
      });
    }

    if (isManagingUsuals) {
      const manageWrap = pane.createDiv({ cls: "pt-usuals-manage" });

      // Inline search-to-add bar (updates results in-place for zero iPad keyboard flicker)
      const searchBox = manageWrap.createDiv({ cls: "pt-usuals-search" });
      const searchIco = searchBox.createSpan({ cls: "pt-usuals-search-ico" });
      setIcon(searchIco, "search");
      const addInput = searchBox.createEl("input", {
        cls: "pt-usuals-search-input",
        attr: {
          type: "text",
          placeholder: "Search pantry to add to Usuals...",
          "aria-label": "Search pantry to add to Usuals",
        },
      });
      addInput.value = state.usualsManageQuery;
      const clearBtn = searchBox.createEl("button", {
        cls: `pt-usuals-search-clear ${state.usualsManageQuery.trim() ? "" : "is-hidden"}`,
        attr: { type: "button", "aria-label": "Clear search" },
      });
      setIcon(clearBtn, "x");

      const resultsWrap = manageWrap.createDiv({ cls: "pt-usuals-search-results" });
      const sectionsWrap = manageWrap.createDiv({ cls: "pt-usuals-sections" });

      const addableCatalog = data.catalog
        .filter((c) => !isUsualItem(c))
        .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));

      const renderSearchResults = () => {
        const sq = state.usualsManageQuery.trim().toLowerCase();
        clearBtn.toggleClass("is-hidden", !sq);
        resultsWrap.empty();
        if (!sq) {
          resultsWrap.addClass("is-empty");
          sectionsWrap.removeClass("is-hidden");
          return;
        }
        resultsWrap.removeClass("is-empty");
        sectionsWrap.addClass("is-hidden");

        const matches = addableCatalog
          .filter(
            (c) =>
              c.title.toLowerCase().includes(sq) ||
              c.department.toLowerCase().includes(sq) ||
              (c.defaultStore && c.defaultStore.toLowerCase().includes(sq))
          )
          .slice(0, 18);

        if (matches.length === 0) {
          resultsWrap.createDiv({
            cls: "pt-usuals-empty-note",
            text: "No matching pantry items to add.",
          });
          return;
        }

        const grid = resultsWrap.createDiv({ cls: "pt-usuals-grid" });
        for (const c of matches) {
          const row = grid.createDiv({ cls: "pt-usuals-row" });
          const info = row.createDiv({ cls: "pt-usuals-row-info" });
          info.createSpan({ cls: "pt-usuals-name", text: c.title });
          info.createSpan({ cls: "pt-usuals-meta", text: c.department });
          const stCol = resolveStoreColor(c.defaultStore, storeColors);
          if (stCol) {
            const dot = row.createSpan({
              cls: "pt-shop-store-dot",
              attr: { title: c.defaultStore ?? "" },
            });
            dot.setCssProps({ "--pt-store-color": stCol });
          }
          const addBtn = row.createEl("button", {
            cls: "pt-usuals-action-btn is-add",
            attr: { type: "button", "aria-label": `Add ${c.title} to Usuals` },
          });
          setIcon(addBtn, "plus");
          addBtn.addEventListener("click", () => {
            void (async () => {
              await addCatalogUsual(app, shoppingFolder, c);
              if (matches.length <= 1) state.usualsManageQuery = "";
              state.focusUsualsManageSearch = true;
              await onRefresh();
            })();
          });
        }
      };

      addInput.addEventListener("input", () => {
        state.usualsManageQuery = addInput.value;
        renderSearchResults();
      });
      clearBtn.addEventListener("click", () => {
        state.usualsManageQuery = "";
        addInput.value = "";
        renderSearchResults();
        addInput.focus();
      });

      // Section 1: Current Usuals (tap × to remove)
      const curSec = sectionsWrap.createDiv({ cls: "pt-usuals-section" });
      if (usualsItems.length === 0) {
        curSec.createDiv({
          cls: "pt-usuals-empty-note",
          text: "No usuals yet. Items bought 2 or more times appear automatically, or search above to pin staples.",
        });
      } else {
        const curGrid = curSec.createDiv({ cls: "pt-usuals-grid" });
        for (const c of usualsItems) {
          const cnt = purchaseCountOf(c.title);
          const auto = isAutoUsual(c);
          const metaText = c.recurring
            ? cnt >= 2
              ? `Pinned · ${cnt}×`
              : "Pinned"
            : `Bought ${cnt}×`;

          const row = curGrid.createDiv({ cls: "pt-usuals-row" });
          const info = row.createDiv({ cls: "pt-usuals-row-info" });
          info.createSpan({ cls: "pt-usuals-name", text: c.title });
          info.createSpan({ cls: "pt-usuals-meta", text: metaText });

          const stCol = resolveStoreColor(c.defaultStore, storeColors);
          if (stCol) {
            const dot = row.createSpan({
              cls: "pt-shop-store-dot",
              attr: { title: c.defaultStore ?? "" },
            });
            dot.setCssProps({ "--pt-store-color": stCol });
          }

          const rmBtn = row.createEl("button", {
            cls: "pt-usuals-action-btn is-remove",
            attr: { type: "button", "aria-label": `Remove ${c.title} from Usuals` },
          });
          setIcon(rmBtn, "x");
          rmBtn.addEventListener("click", () => {
            void (async () => {
              await removeCatalogUsual(app, shoppingFolder, c, auto);
              await onRefresh();
            })();
          });
        }
      }

      // Section 2: Recent 1-time purchases (easy one-tap promote to Usuals)
      if (recentOneOffs.length > 0) {
        const recSec = sectionsWrap.createDiv({ cls: "pt-usuals-section" });
        const recHead = recSec.createDiv({ cls: "pt-usuals-subhead" });
        recHead.createEl("h4", { cls: "pt-usuals-subtitle", text: "Bought once recently" });
        recHead.createSpan({ cls: "pt-usuals-subcount", text: String(recentOneOffs.length) });

        const recGrid = recSec.createDiv({ cls: "pt-usuals-grid" });
        for (const c of recentOneOffs) {
          const row = recGrid.createDiv({ cls: "pt-usuals-row" });
          const info = row.createDiv({ cls: "pt-usuals-row-info" });
          info.createSpan({ cls: "pt-usuals-name", text: c.title });
          info.createSpan({ cls: "pt-usuals-meta", text: c.department });

          const stCol = resolveStoreColor(c.defaultStore, storeColors);
          if (stCol) {
            const dot = row.createSpan({
              cls: "pt-shop-store-dot",
              attr: { title: c.defaultStore ?? "" },
            });
            dot.setCssProps({ "--pt-store-color": stCol });
          }

          const addBtn = row.createEl("button", {
            cls: "pt-usuals-action-btn is-add",
            attr: { type: "button", "aria-label": `Add ${c.title} to Usuals` },
          });
          setIcon(addBtn, "plus");
          addBtn.addEventListener("click", () => {
            void (async () => {
              await addCatalogUsual(app, shoppingFolder, c);
              await onRefresh();
            })();
          });
        }
      }

      // Section 3: Hidden auto-learned Usuals (restore anytime)
      if (excludedUsualItems.length > 0) {
        const hidSec = sectionsWrap.createDiv({ cls: "pt-usuals-section" });
        const hidHead = hidSec.createDiv({ cls: "pt-usuals-subhead" });
        hidHead.createEl("h4", { cls: "pt-usuals-subtitle", text: "Hidden from Usuals" });
        hidHead.createSpan({ cls: "pt-usuals-subcount", text: String(excludedUsualItems.length) });

        const hidGrid = hidSec.createDiv({ cls: "pt-usuals-grid" });
        for (const c of excludedUsualItems) {
          const row = hidGrid.createDiv({ cls: "pt-usuals-row is-hidden-item" });
          const info = row.createDiv({ cls: "pt-usuals-row-info" });
          info.createSpan({ cls: "pt-usuals-name", text: c.title });
          info.createSpan({ cls: "pt-usuals-meta", text: `Bought ${purchaseCountOf(c.title)}×` });

          const restoreBtn = row.createEl("button", {
            cls: "pt-usuals-restore-btn",
            text: "Restore",
            attr: { type: "button", "aria-label": `Restore ${c.title} to Usuals` },
          });
          restoreBtn.addEventListener("click", () => {
            void (async () => {
              await restoreExcludedUsual(app, shoppingFolder, c.title);
              await onRefresh();
            })();
          });
        }
      }

      renderSearchResults();
      if (state.focusUsualsManageSearch) {
        state.focusUsualsManageSearch = false;
        window.setTimeout(() => {
          addInput.focus();
          const len = addInput.value.length;
          addInput.setSelectionRange(len, len);
        }, 5);
      }
    } else if (rightItems.length === 0) {
      if (isUsualsPane) {
        const emptyBox = pane.createDiv({ cls: "pt-usuals-empty" });
        emptyBox.createEl("p", {
          cls: "pt-usuals-empty-text",
          text: "Items you buy regularly appear here automatically, or you can add your everyday staples.",
        });
        const ctaBtn = emptyBox.createEl("button", {
          cls: "pt-usuals-manage-btn is-active",
          text: "Add Usuals",
          attr: { type: "button" },
        });
        ctaBtn.addEventListener("click", () => {
          state.managingUsuals = true;
          state.focusUsualsManageSearch = true;
          onRerender();
        });
      } else {
        pane.createDiv({
          cls: "pt-shop-col-empty",
          text: activeKey === ONLIST_KEY ? "No pantry items on your list yet." : "No items in this aisle.",
        });
      }
    } else {
      const grid = pane.createDiv({ cls: "pt-pantry-check-grid" });
      grid.setCssProps({ "--pt-check-col-min": `${computeCheckColMin(rightItems)}px` });
      for (const c of rightItems) renderPantryItem(grid, c, "check");
    }

    // Quiet store-color legend (no label text — just colored dot + store name)
    const coloredStores = allStoreNames
      .map((name) => ({ name, color: resolveStoreColor(name, storeColors) }))
      .filter((s): s is { name: string; color: string } => Boolean(s.color));
    let legendEl: HTMLElement | null = null;
    if (coloredStores.length > 0) {
      legendEl = wrap.createDiv({ cls: "pt-pantry-legend" });
      for (const st of coloredStores) {
        const item = legendEl.createSpan({ cls: "pt-pantry-legend-item" });
        const dot = item.createSpan({ cls: "pt-shop-store-dot" });
        dot.setCssProps({ "--pt-store-color": st.color });
        item.createSpan({ text: st.name });
      }
    }

    // Preserve left rail scroll position across re-renders
    if (state.pantryRailScrollTop > 0) {
      window.requestAnimationFrame(() => {
        rail.scrollTop = state.pantryRailScrollTop;
      });
    }
    rail.addEventListener("scroll", () => {
      state.pantryRailScrollTop = rail.scrollTop;
    }, { passive: true });

    // Dynamically fit 2-pane split height to remaining viewport so rail & pane scroll independently and legend stays visible
    const fitSplitHeight = () => {
      if (!split.isConnected) return;
      if (window.innerWidth <= 640) {
        split.setCssProps({ "--pt-pantry-split-h": "auto" });
        return;
      }
      const top = split.getBoundingClientRect().top;
      if (top <= 0) return;
      const legendH = legendEl ? legendEl.getBoundingClientRect().height + 8 : 16;
      const avail = Math.max(280, Math.floor(window.innerHeight - top - legendH - 18));
      split.setCssProps({ "--pt-pantry-split-h": `${avail}px` });
    };
    window.requestAnimationFrame(fitSplitHeight);
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(() => {
        if (!split.isConnected) {
          ro.disconnect();
          return;
        }
        fitSplitHeight();
      });
      ro.observe(wrap);
    }
  }
}

function renderPantryBulkBar(
  parent: HTMLElement,
  app: App,
  data: ShoppingData,
  visibleCatalog: CatalogItem[],
  allStoreNames: string[],
  shoppingFolder: string,
  state: ShoppingViewState,
  onRerender: () => void,
  onRefresh: () => Promise<void>
): void {
  const selectedTitles = Array.from(state.selectedPantryTitles);
  const count = selectedTitles.length;
  const hasSelection = count > 0;
  if (!hasSelection) state.confirmingPantryBulkDelete = false;

  const bar = parent.createDiv({ cls: "pt-bulk-bar pt-pantry-bulk-bar" });
  const left = bar.createDiv({ cls: "pt-bulk-left" });

  left.createSpan({
    cls: `pt-bulk-count ${hasSelection ? "" : "is-empty"}`,
    text: hasSelection ? `${count} selected` : "Tap items to select",
  });

  if (state.pantryQuery.trim() && visibleCatalog.length > 0) {
    const allVisibleSelected = visibleCatalog.every((c) => state.selectedPantryTitles.has(c.title));
    const selVisBtn = left.createEl("button", {
      cls: "pt-bulk-btn pt-bulk-link",
      text: allVisibleSelected ? "Deselect Visible" : `Select Visible (${visibleCatalog.length})`,
      attr: { type: "button" },
    });
    selVisBtn.addEventListener("click", () => {
      if (allVisibleSelected) {
        for (const c of visibleCatalog) state.selectedPantryTitles.delete(c.title);
      } else {
        for (const c of visibleCatalog) state.selectedPantryTitles.add(c.title);
      }
      state.confirmingPantryBulkDelete = false;
      onRerender();
    });
  }

  if (hasSelection) {
    const clearBtn = left.createEl("button", {
      cls: "pt-bulk-btn pt-bulk-link",
      text: "Clear",
      attr: { type: "button" },
    });
    clearBtn.addEventListener("click", () => {
      state.selectedPantryTitles.clear();
      state.confirmingPantryBulkDelete = false;
      onRerender();
    });
  }

  const actions = bar.createDiv({ cls: "pt-bulk-actions" });

  // 1. Bulk Add to Shopping
  const addBtn = actions.createEl("button", {
    cls: `pt-bulk-btn ${hasSelection ? "is-primary" : ""}`,
    attr: { type: "button", title: "Add selected items to your active shopping list" },
  });
  addBtn.disabled = !hasSelection;
  const addIco = addBtn.createSpan({ cls: "pt-bulk-ico" });
  setIcon(addIco, "shopping-cart");
  addBtn.createSpan({ cls: "pt-bulk-lbl", text: "Add to Shopping" });
  addBtn.addEventListener("click", () => {
    if (!hasSelection) return;
    void (async () => {
      const catMap = new Map(data.catalog.map((c) => [c.title, c]));
      for (const title of selectedTitles) {
        const cat = catMap.get(title);
        const target =
          state.pantryTargetStore !== "AUTO"
            ? state.pantryTargetStore
            : cat?.defaultStore || UNASSIGNED_STORE;
        await addShoppingItem(app, shoppingFolder, title, target);
      }
      state.selectedPantryTitles.clear();
      state.confirmingPantryBulkDelete = false;
      new Notice(`Added ${count} item${count === 1 ? "" : "s"} to Shopping`);
      await onRefresh();
    })();
  });

  // 2. Bulk Set Default Store
  const storeBtn = actions.createEl("button", {
    cls: "pt-bulk-btn",
    attr: { type: "button", title: "Assign a default store to selected pantry items" },
  });
  storeBtn.disabled = !hasSelection;
  const storeIco = storeBtn.createSpan({ cls: "pt-bulk-ico" });
  setIcon(storeIco, "store");
  storeBtn.createSpan({ cls: "pt-bulk-lbl", text: "Default Store" });
  const storeCaret = storeBtn.createSpan({ cls: "pt-bulk-caret" });
  setIcon(storeCaret, "chevron-down");
  storeBtn.addEventListener("click", () => {
    if (!hasSelection) return;
    state.confirmingPantryBulkDelete = false;
    const menu = new Menu();
    for (const st of allStoreNames) {
      menu.addItem((mi) =>
        mi
          .setTitle(st)
          .setIcon("store")
          .onClick(() => {
            void (async () => {
              const updated = await bulkSetCatalogDefaultStore(app, shoppingFolder, selectedTitles, st);
              state.selectedPantryTitles.clear();
              state.confirmingPantryBulkDelete = false;
              new Notice(`Set default store to ${st} for ${updated} item${updated === 1 ? "" : "s"}`);
              await onRefresh();
            })();
          })
      );
    }
    menu.addSeparator();
    menu.addItem((mi) =>
      mi
        .setTitle("Clear Default Store")
        .setIcon("x-circle")
        .onClick(() => {
          void (async () => {
            const updated = await bulkSetCatalogDefaultStore(app, shoppingFolder, selectedTitles, null);
            state.selectedPantryTitles.clear();
            state.confirmingPantryBulkDelete = false;
            new Notice(`Cleared default store for ${updated} item${updated === 1 ? "" : "s"}`);
            await onRefresh();
          })();
        })
    );
    const rect = storeBtn.getBoundingClientRect();
    menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 });
  });

  // 2b. Bulk Move Aisle
  if (data.departments.length > 0) {
    const aisleBtn = actions.createEl("button", {
      cls: "pt-bulk-btn",
      attr: { type: "button", title: "Move selected pantry items to another aisle" },
    });
    aisleBtn.disabled = !hasSelection;
    const aisleIco = aisleBtn.createSpan({ cls: "pt-bulk-ico" });
    setIcon(aisleIco, "folder");
    aisleBtn.createSpan({ cls: "pt-bulk-lbl", text: "Aisle" });
    const aisleCaret = aisleBtn.createSpan({ cls: "pt-bulk-caret" });
    setIcon(aisleCaret, "chevron-down");
    aisleBtn.addEventListener("click", () => {
      if (!hasSelection) return;
      state.confirmingPantryBulkDelete = false;
      const menu = new Menu();
      for (const dept of data.departments) {
        menu.addItem((mi) =>
          mi
            .setTitle(dept)
            .setIcon("folder")
            .onClick(() => {
              void (async () => {
                const updated = await bulkMoveCatalogAisle(app, shoppingFolder, selectedTitles, dept, false);
                state.selectedPantryTitles.clear();
                state.confirmingPantryBulkDelete = false;
                new Notice(`Moved ${updated} item${updated === 1 ? "" : "s"} to ${dept}`);
                await onRefresh();
              })();
            })
        );
      }
      const rect = aisleBtn.getBoundingClientRect();
      menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 });
    });
  }

  // 2c. Bulk Recurring
  const recurBtn = actions.createEl("button", {
    cls: "pt-bulk-btn",
    attr: { type: "button", title: "Mark or unmark selected pantry items as Recurring" },
  });
  recurBtn.disabled = !hasSelection;
  const recurIco = recurBtn.createSpan({ cls: "pt-bulk-ico" });
  setIcon(recurIco, "repeat");
  recurBtn.createSpan({ cls: "pt-bulk-lbl", text: "Recurring" });
  const recurCaret = recurBtn.createSpan({ cls: "pt-bulk-caret" });
  setIcon(recurCaret, "chevron-down");
  recurBtn.addEventListener("click", () => {
    if (!hasSelection) return;
    state.confirmingPantryBulkDelete = false;
    const menu = new Menu();
    menu.addItem((mi) =>
      mi
        .setTitle("Mark as Recurring")
        .setIcon("repeat")
        .onClick(() => {
          void (async () => {
            const updated = await bulkSetCatalogRecurring(app, shoppingFolder, selectedTitles, true, false);
            state.selectedPantryTitles.clear();
            state.confirmingPantryBulkDelete = false;
            new Notice(`Marked ${updated} item${updated === 1 ? "" : "s"} as Recurring`);
            await onRefresh();
          })();
        })
    );
    menu.addItem((mi) =>
      mi
        .setTitle("Remove from Recurring")
        .setIcon("x-circle")
        .onClick(() => {
          void (async () => {
            const updated = await bulkSetCatalogRecurring(app, shoppingFolder, selectedTitles, false, false);
            state.selectedPantryTitles.clear();
            state.confirmingPantryBulkDelete = false;
            new Notice(`Removed Recurring from ${updated} item${updated === 1 ? "" : "s"}`);
            await onRefresh();
          })();
        })
    );
    const rect = recurBtn.getBoundingClientRect();
    menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 });
  });

  // 3. Bulk Delete from Pantry (two-tap inline confirmation for speed on iPad & Mac)
  const isConfirming = state.confirmingPantryBulkDelete && hasSelection;
  const delBtn = actions.createEl("button", {
    cls: `pt-bulk-btn ${isConfirming ? "is-danger-confirm" : "is-danger"}`,
    attr: {
      type: "button",
      title: isConfirming
        ? "Tap again to permanently remove selected items from Pantry"
        : "Remove selected items from Pantry catalog",
    },
  });
  delBtn.disabled = !hasSelection;
  const delIco = delBtn.createSpan({ cls: "pt-bulk-ico" });
  setIcon(delIco, "trash-2");
  delBtn.createSpan({
    cls: "pt-bulk-lbl",
    text: isConfirming ? `Confirm Delete (${count})` : "Delete",
  });
  delBtn.addEventListener("click", () => {
    if (!hasSelection) return;
    if (!state.confirmingPantryBulkDelete) {
      state.confirmingPantryBulkDelete = true;
      onRerender();
      return;
    }
    void (async () => {
      const removed = await bulkRemoveCatalogItems(app, shoppingFolder, selectedTitles);
      state.selectedPantryTitles.clear();
      state.confirmingPantryBulkDelete = false;
      new Notice(`Removed ${removed} item${removed === 1 ? "" : "s"} from Pantry`);
      await onRefresh();
    })();
  });

  // 4. Exit Multi-Select
  const doneBtn = actions.createEl("button", {
    cls: "pt-bulk-btn pt-bulk-exit",
    attr: { type: "button", title: "Exit multi-select", "aria-label": "Exit multi-select" },
  });
  const doneIco = doneBtn.createSpan({ cls: "pt-bulk-ico" });
  setIcon(doneIco, "x");
  doneBtn.createSpan({ cls: "pt-bulk-lbl", text: "Done" });
  doneBtn.addEventListener("click", () => {
    state.selectedPantryTitles.clear();
    state.confirmingPantryBulkDelete = false;
    state.selectMode = false;
    onRerender();
  });
}

export type ShoppingManagerTab = "stores" | "aisles" | "recurring";

export function openShoppingManagerModal(
  app: App,
  initialTab: ShoppingManagerTab,
  getData: () => ShoppingData,
  shoppingFolder: string,
  storeColors: Record<string, string> | undefined,
  onRefresh: () => Promise<void>
): void {
  new ShoppingManagerModal(app, initialTab, getData, shoppingFolder, storeColors, onRefresh).open();
}

class ShoppingManagerModal extends Modal {
  private tab: ShoppingManagerTab;
  private getData: () => ShoppingData;
  private shoppingFolder: string;
  private storeColors: Record<string, string> | undefined;
  private onRefresh: () => Promise<void>;
  private renamingKey: string | null = null;
  private confirmingKey: string | null = null;
  private recurringQuery = "";
  private draggingIdx: number | null = null;

  constructor(
    app: App,
    initialTab: ShoppingManagerTab,
    getData: () => ShoppingData,
    shoppingFolder: string,
    storeColors: Record<string, string> | undefined,
    onRefresh: () => Promise<void>
  ) {
    super(app);
    this.tab = initialTab;
    this.getData = getData;
    this.shoppingFolder = shoppingFolder;
    this.storeColors = storeColors;
    this.onRefresh = onRefresh;
  }

  onOpen(): void {
    this.modalEl.addClass("pt-modal", "pt-shop-mgr-modal");
    this.renderBody();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private async refreshAndRender(): Promise<void> {
    await this.onRefresh();
    this.renderBody();
  }

  private renderBody(): void {
    const { contentEl } = this;
    contentEl.empty();
    const data = this.getData();
    const namedStores = data.stores.filter((s) => !s.isUnassigned);
    const recurringCount = data.catalog.filter((c) => c.recurring).length;

    contentEl.createEl("h2", { cls: "pt-shop-mgr-title", text: "Manage Shopping" });

    // Segmented Tabs: Stores | Aisles | Recurring
    const tabs = contentEl.createDiv({ cls: "pt-shop-mgr-tabs" });
    const tabDefs: Array<{ key: ShoppingManagerTab; label: string; count: number }> = [
      { key: "stores", label: "Stores", count: namedStores.length },
      { key: "aisles", label: "Aisles", count: data.departments.length },
      { key: "recurring", label: "Recurring", count: recurringCount },
    ];
    for (const t of tabDefs) {
      const btn = tabs.createEl("button", {
        cls: `pt-shop-mgr-tab ${this.tab === t.key ? "is-active" : ""}`,
        attr: { type: "button" },
      });
      btn.createSpan({ text: t.label });
      btn.createSpan({ cls: "pt-shop-mgr-tab-cnt", text: String(t.count) });
      btn.addEventListener("click", () => {
        this.tab = t.key;
        this.renamingKey = null;
        this.confirmingKey = null;
        this.renderBody();
      });
    }

    const body = contentEl.createDiv({ cls: "pt-shop-mgr-body" });
    if (this.tab === "stores") {
      this.renderStoresTab(body, data, namedStores);
    } else if (this.tab === "aisles") {
      this.renderAislesTab(body, data);
    } else {
      this.renderRecurringTab(body, data);
    }

    // Footer
    const footer = contentEl.createDiv({ cls: "pt-modal-footer pt-shop-mgr-footer" });
    const doneBtn = footer.createEl("button", {
      cls: "pt-btn pt-btn-primary",
      text: "Done",
      attr: { type: "button" },
    });
    doneBtn.addEventListener("click", () => this.close());
  }

  private renderStoresTab(
    body: HTMLElement,
    data: ShoppingData,
    namedStores: ShoppingStore[]
  ): void {
    const addRow = body.createDiv({ cls: "pt-shop-mgr-add" });
    const addInput = addRow.createEl("input", {
      cls: "pt-shop-modal-input pt-shop-mgr-input",
      attr: { type: "text", placeholder: "Add a new store..." },
    });
    const addBtn = addRow.createEl("button", {
      cls: "pt-btn pt-btn-primary",
      text: "Add",
      attr: { type: "button" },
    });
    const doAdd = () => {
      void (async () => {
        const name = addInput.value.trim();
        if (!name) return;
        const created = await createShoppingStore(this.app, this.shoppingFolder, name);
        if (created) {
          const nextOrder = [...namedStores.map((s) => s.name), created];
          await saveStoreOrder(this.app, this.shoppingFolder, nextOrder);
          await this.refreshAndRender();
        }
      })();
    };
    addBtn.addEventListener("click", doAdd);
    addInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        doAdd();
      }
    });

    if (namedStores.length === 0) {
      body.createDiv({ cls: "pt-shop-mgr-empty", text: "No stores yet. Add one above." });
      return;
    }

    const list = body.createDiv({ cls: "pt-shop-mgr-list" });
    const storeNames = namedStores.map((s) => s.name);

    const moveStore = async (fromIdx: number, toIdx: number) => {
      if (toIdx < 0 || toIdx >= storeNames.length || fromIdx === toIdx) return;
      const next = [...storeNames];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      await saveStoreOrder(this.app, this.shoppingFolder, next);
      await this.refreshAndRender();
    };

    namedStores.forEach((store, idx) => {
      const defCount = data.catalog.filter(
        (c) => c.defaultStore && normKey(c.defaultStore) === normKey(store.name)
      ).length;
      const key = `store:${store.name}`;
      const isRenaming = this.renamingKey === key;
      const isConfirming = this.confirmingKey === key;

      const row = list.createDiv({
        cls: "pt-shop-mgr-row",
        attr: { draggable: isRenaming || isConfirming ? "false" : "true" },
      });

      row.addEventListener("dragstart", (e) => {
        this.draggingIdx = idx;
        row.addClass("is-dragging");
        e.dataTransfer?.setData("text/plain", String(idx));
      });
      row.addEventListener("dragend", () => {
        this.draggingIdx = null;
        row.removeClass("is-dragging");
      });
      row.addEventListener("dragover", (e) => {
        e.preventDefault();
        row.addClass("is-drag-over");
      });
      row.addEventListener("dragleave", () => row.removeClass("is-drag-over"));
      row.addEventListener("drop", (e) => {
        e.preventDefault();
        row.removeClass("is-drag-over");
        if (this.draggingIdx !== null && this.draggingIdx !== idx) {
          void moveStore(this.draggingIdx, idx);
        }
      });

      const handle = row.createSpan({ cls: "pt-shop-mgr-handle", attr: { title: "Drag to reorder" } });
      setIcon(handle, "grip-vertical");

      if (isRenaming) {
        const renInput = row.createEl("input", {
          cls: "pt-shop-modal-input pt-shop-mgr-ren-input",
          attr: { type: "text", value: store.name },
        });
        const doRename = () => {
          void (async () => {
            const nextName = renInput.value.trim();
            if (!nextName || normKey(nextName) === normKey(store.name)) {
              this.renamingKey = null;
              this.renderBody();
              return;
            }
            const renamed = await renameShoppingStore(this.app, this.shoppingFolder, store.name, nextName);
            if (!renamed) {
              new Notice(`Could not rename "${store.name}" (name may already exist).`, 0);
              return;
            }
            this.renamingKey = null;
            await this.refreshAndRender();
          })();
        };
        const saveBtn = row.createEl("button", { cls: "pt-btn pt-btn-primary pt-shop-mgr-sm-btn", text: "Save", attr: { type: "button" } });
        const cancelBtn = row.createEl("button", { cls: "pt-btn pt-shop-mgr-sm-btn", text: "Cancel", attr: { type: "button" } });
        saveBtn.addEventListener("click", doRename);
        cancelBtn.addEventListener("click", () => {
          this.renamingKey = null;
          this.renderBody();
        });
        renInput.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            doRename();
          } else if (e.key === "Escape") {
            this.renamingKey = null;
            this.renderBody();
          }
        });
        window.setTimeout(() => {
          renInput.focus();
          renInput.select();
        }, 15);
      } else {
        const info = row.createDiv({ cls: "pt-shop-mgr-info" });
        const nameRow = info.createDiv({ cls: "pt-shop-mgr-name-row" });
        const stCol = resolveStoreColor(store.name, this.storeColors);
        if (stCol) {
          const dot = nameRow.createSpan({ cls: "pt-shop-store-dot" });
          dot.setCssProps({ "--pt-store-color": stCol });
        }
        nameRow.createSpan({ cls: "pt-shop-mgr-name", text: store.name });
        const metaParts: string[] = [];
        metaParts.push(`${store.openCount} on list`);
        if (defCount > 0) metaParts.push(`${defCount} pantry default${defCount === 1 ? "" : "s"}`);
        info.createDiv({ cls: "pt-shop-mgr-meta", text: metaParts.join(" · ") });

        const acts = row.createDiv({ cls: "pt-shop-mgr-acts" });
        const upBtn = acts.createEl("button", {
          cls: "pt-shop-mgr-ico-btn pt-shop-mgr-move-btn",
          attr: { type: "button", title: "Move up", "aria-label": `Move ${store.name} up` },
        });
        setIcon(upBtn, "chevron-up");
        upBtn.disabled = idx === 0;
        upBtn.addEventListener("click", () => { void moveStore(idx, idx - 1); });

        const dnBtn = acts.createEl("button", {
          cls: "pt-shop-mgr-ico-btn pt-shop-mgr-move-btn",
          attr: { type: "button", title: "Move down", "aria-label": `Move ${store.name} down` },
        });
        setIcon(dnBtn, "chevron-down");
        dnBtn.disabled = idx === namedStores.length - 1;
        dnBtn.addEventListener("click", () => { void moveStore(idx, idx + 1); });

        const renBtn = acts.createEl("button", {
          cls: "pt-shop-mgr-ico-btn",
          attr: { type: "button", title: "Rename store", "aria-label": `Rename ${store.name}` },
        });
        setIcon(renBtn, "pencil");
        renBtn.addEventListener("click", () => {
          this.renamingKey = key;
          this.confirmingKey = null;
          this.renderBody();
        });

        const delBtn = acts.createEl("button", {
          cls: "pt-shop-mgr-ico-btn is-danger",
          attr: { type: "button", title: "Delete store", "aria-label": `Delete ${store.name}` },
        });
        setIcon(delBtn, "trash-2");
        delBtn.addEventListener("click", () => {
          this.confirmingKey = isConfirming ? null : key;
          this.renamingKey = null;
          this.renderBody();
        });
      }

      if (isConfirming) {
        const confirm = list.createDiv({ cls: "pt-shop-mgr-confirm" });
        const effects: string[] = [];
        if (store.openCount > 0) {
          effects.push(`${store.openCount} open item${store.openCount === 1 ? "" : "s"} will move to Unassigned`);
        }
        if (defCount > 0) {
          effects.push(`${defCount} pantry default${defCount === 1 ? "" : "s"} will be cleared`);
        }
        confirm.createDiv({
          cls: "pt-shop-mgr-confirm-msg",
          text:
            effects.length > 0
              ? `Delete "${store.name}"? ${effects.join(" and ")}.`
              : `Delete empty store "${store.name}"?`,
        });
        const cBtns = confirm.createDiv({ cls: "pt-shop-mgr-confirm-btns" });
        const cancelBtn = cBtns.createEl("button", { cls: "pt-btn pt-shop-mgr-sm-btn", text: "Cancel", attr: { type: "button" } });
        cancelBtn.addEventListener("click", () => {
          this.confirmingKey = null;
          this.renderBody();
        });
        const okBtn = cBtns.createEl("button", { cls: "pt-btn pt-btn-danger pt-shop-mgr-sm-btn", text: "Delete Store", attr: { type: "button" } });
        okBtn.addEventListener("click", () => {
          void (async () => {
            await deleteShoppingStore(this.app, this.shoppingFolder, store.name);
            this.confirmingKey = null;
            await this.refreshAndRender();
          })();
        });
      }
    });
  }

  private renderAislesTab(body: HTMLElement, data: ShoppingData): void {
    const addRow = body.createDiv({ cls: "pt-shop-mgr-add" });
    const addInput = addRow.createEl("input", {
      cls: "pt-shop-modal-input pt-shop-mgr-input",
      attr: { type: "text", placeholder: "Add a new aisle..." },
    });
    const addBtn = addRow.createEl("button", {
      cls: "pt-btn pt-btn-primary",
      text: "Add",
      attr: { type: "button" },
    });
    const doAdd = () => {
      void (async () => {
        const name = addInput.value.trim();
        if (!name) return;
        const ok = await addCatalogAisle(this.app, this.shoppingFolder, name);
        if (ok) {
          await this.refreshAndRender();
        } else {
          new Notice(`Aisle "${name}" already exists.`, 0);
        }
      })();
    };
    addBtn.addEventListener("click", doAdd);
    addInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        doAdd();
      }
    });

    if (data.departments.length === 0) {
      body.createDiv({ cls: "pt-shop-mgr-empty", text: "No aisles yet. Add one above." });
      return;
    }

    const list = body.createDiv({ cls: "pt-shop-mgr-list" });
    const aisles = [...data.departments];

    const moveAisle = async (fromIdx: number, toIdx: number) => {
      if (toIdx < 0 || toIdx >= aisles.length || fromIdx === toIdx) return;
      const next = [...aisles];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      await reorderCatalogAisles(this.app, this.shoppingFolder, next);
      await this.refreshAndRender();
    };

    aisles.forEach((aisle, idx) => {
      const itemCount = data.catalog.filter((c) => c.department === aisle).length;
      const key = `aisle:${aisle}`;
      const isRenaming = this.renamingKey === key;
      const isConfirming = this.confirmingKey === key;

      const row = list.createDiv({
        cls: "pt-shop-mgr-row",
        attr: { draggable: isRenaming || isConfirming ? "false" : "true" },
      });

      row.addEventListener("dragstart", (e) => {
        this.draggingIdx = idx;
        row.addClass("is-dragging");
        e.dataTransfer?.setData("text/plain", String(idx));
      });
      row.addEventListener("dragend", () => {
        this.draggingIdx = null;
        row.removeClass("is-dragging");
      });
      row.addEventListener("dragover", (e) => {
        e.preventDefault();
        row.addClass("is-drag-over");
      });
      row.addEventListener("dragleave", () => row.removeClass("is-drag-over"));
      row.addEventListener("drop", (e) => {
        e.preventDefault();
        row.removeClass("is-drag-over");
        if (this.draggingIdx !== null && this.draggingIdx !== idx) {
          void moveAisle(this.draggingIdx, idx);
        }
      });

      const handle = row.createSpan({ cls: "pt-shop-mgr-handle", attr: { title: "Drag to reorder" } });
      setIcon(handle, "grip-vertical");

      if (isRenaming) {
        const renInput = row.createEl("input", {
          cls: "pt-shop-modal-input pt-shop-mgr-ren-input",
          attr: { type: "text", value: aisle },
        });
        const doRename = () => {
          void (async () => {
            const nextName = renInput.value.trim();
            if (!nextName || normKey(nextName) === normKey(aisle)) {
              this.renamingKey = null;
              this.renderBody();
              return;
            }
            const ok = await renameCatalogAisle(this.app, this.shoppingFolder, aisle, nextName);
            if (!ok) {
              new Notice(`Could not rename "${aisle}" (aisle may already exist).`, 0);
              return;
            }
            this.renamingKey = null;
            await this.refreshAndRender();
          })();
        };
        const saveBtn = row.createEl("button", { cls: "pt-btn pt-btn-primary pt-shop-mgr-sm-btn", text: "Save", attr: { type: "button" } });
        const cancelBtn = row.createEl("button", { cls: "pt-btn pt-shop-mgr-sm-btn", text: "Cancel", attr: { type: "button" } });
        saveBtn.addEventListener("click", doRename);
        cancelBtn.addEventListener("click", () => {
          this.renamingKey = null;
          this.renderBody();
        });
        renInput.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            doRename();
          } else if (e.key === "Escape") {
            this.renamingKey = null;
            this.renderBody();
          }
        });
        window.setTimeout(() => {
          renInput.focus();
          renInput.select();
        }, 15);
      } else {
        const info = row.createDiv({ cls: "pt-shop-mgr-info" });
        info.createDiv({ cls: "pt-shop-mgr-name", text: aisle });
        info.createDiv({
          cls: "pt-shop-mgr-meta",
          text: `${itemCount} item${itemCount === 1 ? "" : "s"}`,
        });

        const acts = row.createDiv({ cls: "pt-shop-mgr-acts" });
        const upBtn = acts.createEl("button", {
          cls: "pt-shop-mgr-ico-btn pt-shop-mgr-move-btn",
          attr: { type: "button", title: "Move up", "aria-label": `Move ${aisle} up` },
        });
        setIcon(upBtn, "chevron-up");
        upBtn.disabled = idx === 0;
        upBtn.addEventListener("click", () => { void moveAisle(idx, idx - 1); });

        const dnBtn = acts.createEl("button", {
          cls: "pt-shop-mgr-ico-btn pt-shop-mgr-move-btn",
          attr: { type: "button", title: "Move down", "aria-label": `Move ${aisle} down` },
        });
        setIcon(dnBtn, "chevron-down");
        dnBtn.disabled = idx === aisles.length - 1;
        dnBtn.addEventListener("click", () => { void moveAisle(idx, idx + 1); });

        const renBtn = acts.createEl("button", {
          cls: "pt-shop-mgr-ico-btn",
          attr: { type: "button", title: "Rename aisle", "aria-label": `Rename ${aisle}` },
        });
        setIcon(renBtn, "pencil");
        renBtn.addEventListener("click", () => {
          this.renamingKey = key;
          this.confirmingKey = null;
          this.renderBody();
        });

        const delBtn = acts.createEl("button", {
          cls: "pt-shop-mgr-ico-btn is-danger",
          attr: { type: "button", title: "Merge or delete aisle", "aria-label": `Merge or delete ${aisle}` },
        });
        setIcon(delBtn, "trash-2");
        delBtn.addEventListener("click", () => {
          this.confirmingKey = isConfirming ? null : key;
          this.renamingKey = null;
          this.renderBody();
        });
      }

      if (isConfirming) {
        const confirm = list.createDiv({ cls: "pt-shop-mgr-confirm" });
        const otherAisles = aisles.filter((a) => a !== aisle);
        let mergeSel: HTMLSelectElement | null = null;

        if (itemCount > 0 && otherAisles.length > 0) {
          confirm.createDiv({
            cls: "pt-shop-mgr-confirm-msg",
            text: `"${aisle}" has ${itemCount} item${itemCount === 1 ? "" : "s"}. Move them to another aisle or delete them:`,
          });
          mergeSel = confirm.createEl("select", { cls: "pt-shop-modal-select pt-shop-mgr-merge-sel" });
          for (const other of otherAisles) {
            mergeSel.createEl("option", { value: other, text: `Merge into ${other}` });
          }
          mergeSel.createEl("option", {
            value: "__DELETE__",
            text: `Delete aisle and all ${itemCount} item${itemCount === 1 ? "" : "s"}`,
          });
        } else if (itemCount > 0) {
          confirm.createDiv({
            cls: "pt-shop-mgr-confirm-msg",
            text: `Delete "${aisle}" and its ${itemCount} item${itemCount === 1 ? "" : "s"}?`,
          });
        } else {
          confirm.createDiv({
            cls: "pt-shop-mgr-confirm-msg",
            text: `Delete empty aisle "${aisle}"?`,
          });
        }

        const cBtns = confirm.createDiv({ cls: "pt-shop-mgr-confirm-btns" });
        const cancelBtn = cBtns.createEl("button", { cls: "pt-btn pt-shop-mgr-sm-btn", text: "Cancel", attr: { type: "button" } });
        cancelBtn.addEventListener("click", () => {
          this.confirmingKey = null;
          this.renderBody();
        });
        const okBtn = cBtns.createEl("button", {
          cls: "pt-btn pt-btn-danger pt-shop-mgr-sm-btn",
          text: itemCount > 0 && otherAisles.length > 0 ? "Confirm" : "Delete Aisle",
          attr: { type: "button" },
        });
        okBtn.addEventListener("click", () => {
          void (async () => {
            const target =
              mergeSel && mergeSel.value !== "__DELETE__" ? mergeSel.value : null;
            await deleteOrMergeCatalogAisle(this.app, this.shoppingFolder, aisle, target);
            this.confirmingKey = null;
            await this.refreshAndRender();
          })();
        });
      }
    });
  }

  private renderRecurringTab(body: HTMLElement, data: ShoppingData): void {
    const topBar = body.createDiv({ cls: "pt-shop-mgr-add" });
    const searchInput = topBar.createEl("input", {
      cls: "pt-shop-modal-input pt-shop-mgr-input",
      attr: { type: "text", placeholder: "Filter pantry items to flag as recurring..." },
    });
    searchInput.value = this.recurringQuery;
    searchInput.addEventListener("input", () => {
      this.recurringQuery = searchInput.value;
      renderList();
    });

    const recurringCount = data.catalog.filter((c) => c.recurring).length;
    if (recurringCount > 0) {
      const seedBtn = topBar.createEl("button", {
        cls: "pt-btn pt-btn-primary",
        text: `Add All (${recurringCount})`,
        attr: { type: "button" },
      });
      seedBtn.addEventListener("click", () => {
        runAddRecurring(this.app, data, this.shoppingFolder, async () => {
          await this.refreshAndRender();
        });
      });
    }

    const list = body.createDiv({ cls: "pt-shop-mgr-list" });
    const renderList = () => {
      list.empty();
      const q = this.recurringQuery.trim().toLowerCase();
      const items = [...data.catalog]
        .filter((c) => !q || c.title.toLowerCase().includes(q) || c.department.toLowerCase().includes(q))
        .sort((a, b) => Number(b.recurring) - Number(a.recurring) || a.title.localeCompare(b.title));

      if (items.length === 0) {
        list.createDiv({ cls: "pt-shop-mgr-empty", text: "No matching pantry items." });
        return;
      }

      for (const c of items) {
        const row = list.createEl("label", { cls: `pt-shop-mgr-row pt-shop-mgr-recur-row ${c.recurring ? "is-recurring" : ""}` });
        const box = row.createEl("input", { attr: { type: "checkbox" } });
        box.checked = c.recurring;
        box.addEventListener("change", () => {
          void (async () => {
            await setCatalogRecurring(this.app, this.shoppingFolder, c, box.checked);
            await this.refreshAndRender();
          })();
        });
        const info = row.createDiv({ cls: "pt-shop-mgr-info" });
        info.createDiv({ cls: "pt-shop-mgr-name", text: c.title });
        const meta = c.defaultStore ? `${c.department} · ${c.defaultStore}` : c.department;
        info.createDiv({ cls: "pt-shop-mgr-meta", text: meta });
      }
    };
    renderList();
  }
}
