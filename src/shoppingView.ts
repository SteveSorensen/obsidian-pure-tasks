import { App, Menu, Modal, Notice, setIcon } from "obsidian";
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
  addRecurringItems,
  addShoppingItem,
  clearCompletedInStore,
  createShoppingStore,
  deleteOrMergeCatalogAisle,
  deleteShoppingStore,
  moveShoppingItem,
  removeCatalogItem,
  removeShoppingItem,
  renameCatalogAisle,
  renameShoppingItem,
  renameShoppingStore,
  reorderCatalogAisles,
  saveStoreOrder,
  setCatalogDefaultStore,
  setCatalogRecurring,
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
  departments: string[];
  stores: string[];
  deleteLabel: string;
  onSave: (next: { title: string; aisle: string | null; store: string; recurring: boolean }) => Promise<void>;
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
        this.close();
        await o.onSave({ title, aisle, store, recurring: recurBox.checked });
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
  new ShoppingItemEditorModal(app, {
    mode: "pantry",
    title: c.title,
    aisle: c.department,
    inPantry: true,
    store: c.defaultStore ?? "",
    recurring: c.recurring,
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
      await updateCatalogItem(app, shoppingFolder, c, {
        title: next.title,
        department: next.aisle ?? c.department,
        defaultStore: store || null,
        recurring: next.recurring,
      });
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
  new ShoppingItemEditorModal(app, {
    mode: "list",
    title: item.title,
    aisle: cat ? cat.department : null,
    inPantry: !!cat,
    store: item.store,
    recurring: cat?.recurring ?? false,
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
      if (cat) {
        await updateCatalogItem(app, shoppingFolder, cat, {
          title: next.title,
          department: next.aisle ?? cat.department,
          defaultStore: defStore ?? cat.defaultStore,
          recurring: next.recurring,
        });
      } else if (next.aisle || next.recurring) {
        const aisle = next.aisle ?? "General";
        await addCatalogItem(app, shoppingFolder, next.title, aisle, defStore, next.recurring);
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
  menu.addSeparator();
  const targets = [...allStoreNames, UNASSIGNED_STORE].filter((s) => normKey(s) !== normKey(item.store));
  for (const st of targets) {
    menu.addItem((mi) =>
      mi
        .setTitle(`Move to ${st}`)
        .setIcon("store")
        .onClick(() => {
          void (async () => {
            await moveShoppingItem(app, shoppingFolder, item, st, true);
            await onRefresh();
          })();
        })
    );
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
  pantryQuery: string;
  pantryTargetStore: string; // "AUTO" or store name
  pantryDeptFilters: Set<string>; // empty = All Aisles
  aisleMenuOpen: boolean;
  collapsedAisles: Set<string>;
  expandedBoughtStores: Set<string>;
  collapsedStores: Set<string>;
  focusQuickAdd: boolean;
  focusPantrySearch: boolean;
  draggingItem: ShoppingItem | null;
  draggingCatalogItem: CatalogItem | null;
  draggingColName: string | null;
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
    pantryQuery: "",
    pantryTargetStore: "AUTO",
    pantryDeptFilters: new Set<string>(),
    aisleMenuOpen: false,
    collapsedAisles: new Set<string>(),
    expandedBoughtStores: new Set<string>(),
    collapsedStores: new Set<string>(),
    focusQuickAdd: false,
    focusPantrySearch: false,
    draggingItem: null,
    draggingCatalogItem: null,
    draggingColName: null,
  };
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
  // 1. Store Filter Strip (underline tabs)
  const tabBar = wrap.createDiv({ cls: "pt-shop-store-tabs" });

  const makeTab = (key: string, label: string, count: number) => {
    const active = state.selectedStore === key;
    const tab = tabBar.createEl("button", {
      cls: `pt-shop-store-tab ${active ? "is-active" : ""}`,
      attr: { type: "button" },
    });
    if (key !== "ALL" && normKey(key) !== normKey(UNASSIGNED_STORE)) {
      const col = resolveStoreColor(key, plugin.settings.storeColors);
      if (col) {
        const dot = tab.createSpan({ cls: "pt-shop-store-dot" });
        dot.setCssProps({ "--pt-store-color": col });
      }
    }
    tab.createSpan({ text: label });
    if (count > 0) {
      tab.createSpan({ cls: "pt-shop-tab-count", text: String(count) });
    }
    tab.addEventListener("click", () => {
      state.selectedStore = key;
      if (key !== "ALL") state.quickAddStore = key;
      else state.quickAddStore = "AUTO";
      onRerender();
    });
  };

  makeTab("ALL", "All Stores", data.totalOpen);
  if (unassignedStore && (unassignedStore.openCount > 0 || unassignedStore.completedCount > 0)) {
    makeTab(unassignedStore.name, UNASSIGNED_STORE, unassignedStore.openCount);
  }
  for (const s of namedStores) {
    makeTab(s.name, s.name, s.openCount);
  }

  const recurringCount = data.catalog.filter((c) => c.recurring).length;
  if (recurringCount > 0) {
    const recurBtn = tabBar.createEl("button", {
      cls: "pt-shop-recur-btn pt-shop-tab-recur",
      attr: { type: "button", title: "Add all items flagged Recurring to their stores" },
    });
    const rIco = recurBtn.createSpan({ cls: "pt-shop-mini-ico" });
    setIcon(rIco, "repeat");
    recurBtn.createSpan({ text: `Add Recurring (${recurringCount})` });
    recurBtn.addEventListener("click", () => runAddRecurring(app, data, shoppingFolder, onRefresh));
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
    // Virtual keyboards often report keydown as "Unidentified"; beforeinput is reliable for Space.
    qInput.addEventListener("beforeinput", (e) => {
      const ie = e as InputEvent;
      if (ie.inputType === "insertText" && ie.data === " " && ghostSuggestion && !ie.isComposing) {
        e.preventDefault();
        acceptGhost(true);
      }
    });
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
      if (e.key === "ArrowRight" && ghostSuggestion && qInput.selectionStart === qInput.value.length) {
        e.preventDefault();
        acceptGhost(false);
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
      const card = cardGrid.createDiv({
        cls: `pt-shop-card ${item.completed ? "is-completed" : ""} ${isSelected ? "is-selected" : ""} ${stCol ? "has-store-color" : ""}`,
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
        cls: `pt-check ${item.completed ? "is-checked" : ""}`,
        attr: { type: "button", "aria-label": item.completed ? "Uncheck item" : "Mark as bought" },
      });
      check.addEventListener("click", (e) => {
        e.stopPropagation();
        void (async () => {
          await toggleShoppingItem(app, tasksFolder, item);
          await onRefresh();
        })();
      });

      const moreBtn = top.createEl("button", {
        cls: "pt-shop-item-more",
        attr: { type: "button", title: "Move store or remove", "aria-label": "Item options" },
      });
      setIcon(moreBtn, "more-horizontal");
      const openMenu = (e: MouseEvent) =>
        openShoppingItemMenu(e, app, data, item, allStoreNames, shoppingFolder, onRefresh);
      moreBtn.addEventListener("click", openMenu);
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
    if (state.selectMode || state.selectedIds.size > 0) {
      renderShoppingBulkBar(wrap, app, data, allOpen, allStoreNames, shoppingFolder, tasksFolder, state, onRerender, onRefresh);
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
    if (state.selectMode || state.selectedIds.size > 0) {
      const visibleOpen = visibleStores.flatMap((s) => s.items.filter((i) => !i.completed));
      renderShoppingBulkBar(wrap, app, data, visibleOpen, allStoreNames, shoppingFolder, tasksFolder, state, onRerender, onRefresh);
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
            const openTitles = store.items.filter((i) => !i.completed).map((i) => i.title);
            const map = await aiAssignStoresToItems(
              plugin.settings,
              openTitles,
              allStoreNames,
              data.catalog.map((c) => ({ title: c.title, defaultStore: c.defaultStore }))
            );
            let moved = 0;
            for (const item of store.items.filter((i) => !i.completed)) {
              const target = map[item.title];
              if (target && allStoreNames.includes(target)) {
                await moveShoppingItem(app, shoppingFolder, item, target, true);
                moved++;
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

    if (store.completedCount > 0) {
      const clrBtn = colActions.createEl("button", {
        cls: "pt-shop-col-action",
        text: "Clear Bought",
        attr: { type: "button" },
      });
      clrBtn.addEventListener("click", () => {
        void (async () => {
          await clearCompletedInStore(app, store.filePath);
          await onRefresh();
        })();
      });
    }

    if (isCollapsed) continue;

    const openItems = sortItems(store.items.filter((i) => !i.completed));
    const boughtItems = sortItems(store.items.filter((i) => i.completed));

    const listEl = col.createDiv({ cls: "pt-shop-items" });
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
      const boughtToggle = col.createEl("button", {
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

  if (state.selectMode || state.selectedIds.size > 0) {
    const visibleOpen = visibleStores.flatMap((s) => s.items.filter((i) => !i.completed));
    renderShoppingBulkBar(wrap, app, data, visibleOpen, allStoreNames, shoppingFolder, tasksFolder, state, onRerender, onRefresh);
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
  const bar = parent.createDiv({ cls: "pt-bulk-bar" });

  const allChecked = visibleOpen.length > 0 && visibleOpen.every((it) => state.selectedIds.has(it.id));
  const selAllBtn = bar.createEl("button", {
    cls: "pt-bulk-btn",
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

  bar.createSpan({ cls: "pt-bulk-count", text: `${selected.length} selected` });

  if (selected.length > 0) {
    const moveBtn = bar.createEl("button", {
      cls: "pt-bulk-btn",
      text: "Move to Store",
      attr: { type: "button" },
    });
    moveBtn.addEventListener("click", (e) => {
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
                await onRefresh();
              })();
            })
        );
      }
      menu.showAtMouseEvent(e);
    });

    const boughtBtn = bar.createEl("button", {
      cls: "pt-bulk-btn",
      text: "Mark Bought",
      attr: { type: "button" },
    });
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

    const delBtn = bar.createEl("button", {
      cls: "pt-bulk-btn is-danger",
      text: "Remove",
      attr: { type: "button" },
    });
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

  const closeBtn = bar.createEl("button", {
    cls: "pt-bulk-close",
    attr: { type: "button", title: "Exit multi-select", "aria-label": "Exit multi-select" },
  });
  setIcon(closeBtn, "x");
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
  const row = parent.createDiv({
    cls: `pt-shop-item ${item.completed ? "is-completed" : ""} ${isSelected ? "is-selected" : ""}`,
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
    cls: `pt-check ${item.completed ? "is-checked" : ""}`,
    attr: { type: "button", "aria-label": item.completed ? "Uncheck item" : "Mark as bought" },
  });
  check.addEventListener("click", (e) => {
    e.stopPropagation();
    void (async () => {
      await toggleShoppingItem(app, tasksFolder, item);
      await onRefresh();
    })();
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

  const moreBtn = row.createEl("button", {
    cls: "pt-shop-item-more",
    attr: { type: "button", title: "Move store or remove", "aria-label": "Item options" },
  });
  setIcon(moreBtn, "more-horizontal");

  const openItemMenu = (e: MouseEvent) =>
    openShoppingItemMenu(e, app, data, item, allStoreNames, shoppingFolder, onRefresh);

  moreBtn.addEventListener("click", openItemMenu);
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
      const row = restockGrid.createEl("button", {
        cls: "pt-shop-restock-item",
        attr: { type: "button" },
      });
      const left = row.createDiv({ cls: "pt-shop-restock-info" });
      left.createDiv({ cls: "pt-shop-restock-name", text: s.title });
      left.createDiv({
        cls: "pt-shop-restock-meta",
        text: `Every ~${s.avgDays}d · last ${s.daysSinceLast}d ago · ${s.store}`,
      });
      const plus = row.createSpan({ cls: "pt-shop-restock-plus" });
      setIcon(plus, "plus");
      row.addEventListener("click", () => {
        void (async () => {
          await addShoppingItem(app, shoppingFolder, s.title, s.store);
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

  // Inline "+ Add new staple" when search has text and no exact match
  if (q && !data.catalog.some((c) => normKey(c.title) === normKey(q))) {
    const addNewBtn = wrap.createEl("button", {
      cls: "pt-shop-add-new-staple",
      attr: { type: "button" },
    });
    const pIco = addNewBtn.createSpan({ cls: "pt-shop-mini-ico" });
    setIcon(pIco, "plus");
    const targetName =
      state.pantryTargetStore !== "AUTO" ? state.pantryTargetStore : UNASSIGNED_STORE;
    addNewBtn.createSpan({
      text: `Add "${state.pantryQuery.trim()}" to Pantry & ${targetName}`,
    });
    addNewBtn.addEventListener("click", () => {
      void (async () => {
        const title = state.pantryQuery.trim();
        const dept =
          state.pantryDeptFilters.size === 1
            ? Array.from(state.pantryDeptFilters)[0]
            : "General";
        const defStore = state.pantryTargetStore !== "AUTO" ? state.pantryTargetStore : null;
        await addCatalogItem(app, shoppingFolder, title, dept, defStore);
        await addShoppingItem(app, shoppingFolder, title, targetName);
        state.pantryQuery = "";
        state.focusPantrySearch = true;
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

  const renderPantryItem = (containerEl: HTMLElement, c: CatalogItem, variant: "chip" | "list" | "board") => {
    const existingOnList = openItemByKey.get(normKey(c.title)) ?? null;
    const isAdded = Boolean(existingOnList);
    const isPantrySel = state.selectedPantryTitles.has(c.title);
    const showPantrySel = state.selectMode || state.selectedPantryTitles.size > 0;
    const effStore = existingOnList?.store || c.defaultStore || null;
    const storeColor = resolveStoreColor(effStore, storeColors);

    const variantCls =
      variant === "list"
        ? "pt-shop-pantry-row"
        : variant === "board"
        ? "pt-shop-pantry-bcard"
        : "pt-shop-chip";

    const tile = containerEl.createDiv({
      cls: `pt-shop-pantry-tile ${variantCls} ${isAdded ? "is-on-list" : ""} ${isPantrySel ? "is-selected" : ""} ${storeColor ? "has-store-color" : ""}`,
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
        onRerender();
      });
    }

    if (storeColor) {
      const dot = tile.createSpan({ cls: "pt-shop-store-dot" });
      dot.setCssProps({ "--pt-store-color": storeColor });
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

    const openEditor = () =>
      openEditPantryItem(app, data, c, existingOnList, allStoreNames, shoppingFolder, onRefresh);

    const showTileMenu = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const menu = new Menu();
      menu.addItem((mi) => mi.setTitle("Edit Item").setIcon("pencil").onClick(() => openEditor()));
      menu.addItem((mi) =>
        mi
          .setTitle(c.recurring ? "Remove from Recurring" : "Mark as Recurring")
          .setIcon("repeat")
          .onClick(() => {
            void (async () => {
              await setCatalogRecurring(app, shoppingFolder, c, !c.recurring);
              await onRefresh();
            })();
          })
      );
      menu.addSeparator();
      for (const st of allStoreNames) {
        menu.addItem((mi) =>
          mi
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
      menu.addSeparator();
      menu.addItem((mi) =>
        mi.setTitle("Clear Default Store").onClick(() => {
          void (async () => {
            await setCatalogDefaultStore(app, shoppingFolder, c.title, null, false);
            await onRefresh();
          })();
        })
      );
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
        onRerender();
        return;
      }
      void (async () => {
        if (existingOnList) {
          await removeShoppingItem(app, existingOnList);
        } else {
          const target =
            state.pantryTargetStore !== "AUTO"
              ? state.pantryTargetStore
              : c.defaultStore || UNASSIGNED_STORE;
          await addShoppingItem(app, shoppingFolder, c.title, target);
        }
        await onRefresh();
      })();
    });
    tile.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        tile.click();
      }
    });
  };

  // Collapsible Recurring section pinned at top (when grouped by aisle & not searching & not board)
  const RECURRING_KEY = "__RECURRING__";
  if (!q && effGroup === "aisle" && layout !== "board" && recurringItems.length > 0) {
    const sortedRecur = sortCatalog(recurringItems);
    const onListCount = sortedRecur.filter((c) => openItemByKey.has(normKey(c.title))).length;
    const collapsed = state.collapsedAisles.has(RECURRING_KEY);
    const sec = wrap.createDiv({ cls: `pt-shop-pantry-sec pt-shop-recurring-sec ${collapsed ? "is-collapsed" : ""}` });
    const head = sec.createEl("button", { cls: "pt-shop-pantry-head", attr: { type: "button" } });
    const chev = head.createSpan({ cls: "pt-shop-mini-ico pt-shop-head-chev" });
    setIcon(chev, collapsed ? "chevron-right" : "chevron-down");
    const rIco = head.createSpan({ cls: "pt-shop-mini-ico pt-shop-head-recur-ico" });
    setIcon(rIco, "repeat");
    head.createSpan({ cls: "pt-shop-dept-title", text: "Recurring" });
    head.createSpan({ cls: "pt-shop-col-count", text: String(sortedRecur.length) });
    if (onListCount > 0) head.createSpan({ cls: "pt-shop-head-onlist", text: `${onListCount} on list` });
    head.addEventListener("click", () => {
      if (state.collapsedAisles.has(RECURRING_KEY)) state.collapsedAisles.delete(RECURRING_KEY);
      else state.collapsedAisles.add(RECURRING_KEY);
      onRerender();
    });
    if (!collapsed) {
      const container = sec.createDiv({
        cls: layout === "list" ? "pt-shop-pantry-list" : "pt-shop-chip-cloud",
      });
      for (const c of sortedRecur) renderPantryItem(container, c, layout === "list" ? "list" : "chip");
    }
  }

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
  } else {
    // Card (chip cloud) or List (single-column rows) grouped sections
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

      const container = sec.createDiv({
        cls: layout === "list" ? "pt-shop-pantry-list" : "pt-shop-chip-cloud",
      });
      if (items.length === 0) {
        container.createDiv({ cls: "pt-shop-col-empty", text: "Drop items here" });
      } else {
        for (const c of items) renderPantryItem(container, c, layout === "list" ? "list" : "chip");
      }
    }
  }

  if (state.selectMode || state.selectedPantryTitles.size > 0) {
    const selectedTitles = Array.from(state.selectedPantryTitles);
    const bar = wrap.createDiv({ cls: "pt-bulk-bar" });
    bar.createSpan({ cls: "pt-bulk-count", text: `${selectedTitles.length} selected` });
    if (selectedTitles.length > 0) {
      const addBtn = bar.createEl("button", {
        cls: "pt-bulk-btn",
        text: "Add to List",
        attr: { type: "button" },
      });
      addBtn.addEventListener("click", () => {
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
          state.selectMode = false;
          await onRefresh();
        })();
      });

      const storeBtn = bar.createEl("button", {
        cls: "pt-bulk-btn",
        text: "Set Default Store",
        attr: { type: "button" },
      });
      storeBtn.addEventListener("click", (e) => {
        const menu = new Menu();
        for (const st of allStoreNames) {
          menu.addItem((mi) =>
            mi
              .setTitle(st)
              .setIcon("store")
              .onClick(() => {
                void (async () => {
                  for (const title of selectedTitles) {
                    await setCatalogDefaultStore(app, shoppingFolder, title, st, false);
                  }
                  state.selectedPantryTitles.clear();
                  state.selectMode = false;
                  await onRefresh();
                })();
              })
          );
        }
        menu.showAtMouseEvent(e);
      });
    }
    const closeBtn = bar.createEl("button", {
      cls: "pt-bulk-close",
      attr: { type: "button", title: "Exit multi-select", "aria-label": "Exit multi-select" },
    });
    setIcon(closeBtn, "x");
    closeBtn.addEventListener("click", () => {
      state.selectedPantryTitles.clear();
      state.selectMode = false;
      onRerender();
    });
  }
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
