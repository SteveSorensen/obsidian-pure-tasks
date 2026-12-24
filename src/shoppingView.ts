import { App, Menu, Modal, Notice, TFile, setIcon } from "obsidian";
import type PureTasksPlugin from "./main";
import { aiAssignStoresToItems, isAiEnabled } from "./ai";
import {
  CATALOG_FILENAME,
  CatalogItem,
  ShoppingData,
  ShoppingItem,
  ShoppingStore,
  UNASSIGNED_STORE,
  addCatalogItem,
  addShoppingItem,
  clearCompletedInStore,
  createShoppingStore,
  ensureShoppingFolder,
  moveShoppingItem,
  removeCatalogItem,
  removeShoppingItem,
  setCatalogDefaultStore,
  toggleShoppingItem,
  updateCatalogItem,
} from "./shopping";

class EditPantryItemModal extends Modal {
  private item: CatalogItem;
  private departments: string[];
  private stores: string[];
  private onSave: (next: { title: string; department: string; defaultStore: string | null }) => Promise<void>;
  private onDelete: () => Promise<void>;

  constructor(
    app: App,
    item: CatalogItem,
    departments: string[],
    stores: string[],
    onSave: (next: { title: string; department: string; defaultStore: string | null }) => Promise<void>,
    onDelete: () => Promise<void>
  ) {
    super(app);
    this.item = item;
    this.departments = departments;
    this.stores = stores;
    this.onSave = onSave;
    this.onDelete = onDelete;
  }

  onOpen(): void {
    const { contentEl, modalEl } = this;
    contentEl.empty();
    modalEl.addClass("pt-modal", "pt-shop-edit-modal");

    contentEl.createEl("h2", { text: "Edit Pantry Item" });

    contentEl.createDiv({ cls: "pt-shop-field-lbl", text: "Item Name" });
    const titleInput = contentEl.createEl("input", {
      cls: "pt-shop-modal-input",
      attr: { type: "text", value: this.item.title, placeholder: "Item name..." },
    });

    contentEl.createDiv({ cls: "pt-shop-field-lbl", text: "Aisle" });
    const aisleSel = contentEl.createEl("select", { cls: "pt-shop-modal-select" });
    const allDepts = Array.from(new Set([...this.departments, this.item.department]));
    for (const d of allDepts) {
      const opt = aisleSel.createEl("option", { value: d, text: d });
      if (d === this.item.department) opt.selected = true;
    }
    aisleSel.createEl("option", { value: "__NEW__", text: "+ New Aisle..." });

    const newAisleInput = contentEl.createEl("input", {
      cls: "pt-shop-modal-input pt-shop-new-aisle-input is-hidden",
      attr: { type: "text", placeholder: "New aisle name..." },
    });
    aisleSel.addEventListener("change", () => {
      const isNew = aisleSel.value === "__NEW__";
      newAisleInput.toggleClass("is-hidden", !isNew);
      if (isNew) newAisleInput.focus();
    });

    contentEl.createDiv({ cls: "pt-shop-field-lbl", text: "Default Store" });
    const storeSel = contentEl.createEl("select", { cls: "pt-shop-modal-select" });
    const noneOpt = storeSel.createEl("option", { value: "", text: "No Default Store" });
    if (!this.item.defaultStore) noneOpt.selected = true;
    for (const st of this.stores) {
      const opt = storeSel.createEl("option", { value: st, text: st });
      if (this.item.defaultStore === st) opt.selected = true;
    }

    const footer = contentEl.createDiv({ cls: "pt-modal-footer pt-shop-edit-footer" });
    const delBtn = footer.createEl("button", {
      cls: "pt-btn pt-btn-danger",
      text: "Remove from Pantry",
      attr: { type: "button" },
    });
    delBtn.addEventListener("click", () => {
      void (async () => {
        this.close();
        await this.onDelete();
      })();
    });

    const rightBtns = footer.createDiv({ cls: "pt-shop-edit-footer-right" });
    const cancelBtn = rightBtns.createEl("button", {
      cls: "pt-btn",
      text: "Cancel",
      attr: { type: "button" },
    });
    cancelBtn.addEventListener("click", () => this.close());

    const saveBtn = rightBtns.createEl("button", {
      cls: "pt-btn pt-btn-primary",
      text: "Save",
      attr: { type: "button" },
    });
    const doSave = () => {
      void (async () => {
        const title = titleInput.value.trim();
        if (!title) return;
        const department =
          aisleSel.value === "__NEW__"
            ? newAisleInput.value.trim() || this.item.department
            : aisleSel.value;
        const defaultStore = storeSel.value.trim() || null;
        this.close();
        await this.onSave({ title, department, defaultStore });
      })();
    };
    saveBtn.addEventListener("click", doSave);
    titleInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        doSave();
      }
    });

    window.setTimeout(() => titleInput.focus(), 30);
  }
}

export type ShoppingLayoutMode = "list" | "board" | "card";
export type ShoppingSortMode = "default" | "alpha";

export interface ShoppingViewState {
  mode: "active" | "pantry";
  layout: ShoppingLayoutMode;
  sort: ShoppingSortMode;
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
  expandedBoughtStores: Set<string>;
  collapsedStores: Set<string>;
  focusQuickAdd: boolean;
  focusPantrySearch: boolean;
  draggingItem: ShoppingItem | null;
}

export function createInitialShoppingState(): ShoppingViewState {
  return {
    mode: "active",
    layout: "board",
    sort: "default",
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
    expandedBoughtStores: new Set<string>(),
    collapsedStores: new Set<string>(),
    focusQuickAdd: false,
    focusPantrySearch: false,
    draggingItem: null,
  };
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

    const qInput = card.createEl("input", {
      cls: "pt-add-drawer-input",
      attr: {
        type: "text",
        placeholder: state.addDrawerMode === "item" ? "Add an Item..." : "New Store Name...",
        enterkeyhint: "done",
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

    const submitDrawer = () => {
      void (async () => {
        const raw = qInput.value.trim();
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
    };

    qInput.addEventListener("keydown", (e) => {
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

  // 4. Render according to Layout (List | Board | Card)
  const sortItems = (list: ShoppingItem[]): ShoppingItem[] => {
    if (state.sort === "alpha") {
      return [...list].sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
    }
    return list;
  };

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
      const card = cardGrid.createDiv({
        cls: `pt-shop-card ${item.completed ? "is-completed" : ""} ${isSelected ? "is-selected" : ""}`,
        attr: { "data-shop-id": item.id },
      });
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
      const openMenu = (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        const menu = new Menu();
        const targets = [...allStoreNames, UNASSIGNED_STORE].filter(
          (s) => normKey(s) !== normKey(item.store)
        );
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
      };
      moreBtn.addEventListener("click", openMenu);
      card.addEventListener("contextmenu", openMenu);

      card.createDiv({ cls: "pt-shop-card-title", text: item.title });
      card.createDiv({ cls: "pt-shop-card-store", text: item.store });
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

  const attachShopColResizer = (colEl: HTMLElement, boardEl: HTMLElement) => {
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
  };

  for (const store of renderedStores) {
    const isCollapsed = isListLayout && state.collapsedStores.has(store.name);
    const col = grid.createDiv({
      cls: `pt-shop-col ${isListLayout ? "is-list-sec" : ""} ${store.isUnassigned ? "is-unassigned" : ""}`,
    });
    if (isBoard) {
      attachShopColResizer(col, grid);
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
      e.preventDefault();
      e.stopPropagation();
      col.removeClass("is-drop-target");
      const dragged = state.draggingItem;
      state.draggingItem = null;
      if (!dragged || normKey(dragged.store) === normKey(store.name)) return;
      void (async () => {
        await moveShoppingItem(app, shoppingFolder, dragged, store.name, true);
        await onRefresh();
      })();
    });

    const colHeader = col.createDiv({ cls: "pt-shop-col-header" });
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
            new Notice(`Sorted ${moved} ${moved === 1 ? "item" : "items"} into stores.`);
            await onRefresh();
          } catch (err) {
            new Notice(err instanceof Error ? err.message : "AI auto-sort failed.");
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
        item,
        allStoreNames,
        shoppingFolder,
        tasksFolder,
        state,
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
            item,
            allStoreNames,
            shoppingFolder,
            tasksFolder,
            state,
            onRerender,
            onRefresh
          );
        }
      }
    }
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
  item: ShoppingItem,
  allStoreNames: string[],
  shoppingFolder: string,
  tasksFolder: string,
  state: ShoppingViewState,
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

  row.createSpan({ cls: "pt-shop-item-title", text: item.title });

  const moreBtn = row.createEl("button", {
    cls: "pt-shop-item-more",
    attr: { type: "button", title: "Move store or remove", "aria-label": "Item options" },
  });
  setIcon(moreBtn, "more-horizontal");

  const openItemMenu = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const menu = new Menu();
    const targets = [...allStoreNames, UNASSIGNED_STORE].filter(
      (s) => normKey(s) !== normKey(item.store)
    );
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
  };

  moreBtn.addEventListener("click", openItemMenu);
  row.addEventListener("contextmenu", openItemMenu);
}

function renderPantryMode(
  wrap: HTMLElement,
  app: App,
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
        new Notice(`Added ${data.dueSuggestions.length} restock items.`);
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
    restockSec.createDiv({
      cls: "pt-shop-restock-hint",
      text: "Check off items as you shop and Pure Tasks will learn your buying cadence and surface restock suggestions here.",
    });
  }

  // 2. Pantry Search & Target Store Bar
  const filterBar = wrap.createDiv({ cls: "pt-shop-pantry-bar" });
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

  // Multi-select Aisles dropdown right inside the filter bar
  if (data.departments.length > 1) {
    const aisleWrap = filterBar.createDiv({ cls: "pt-shop-aisle-wrap" });
    const selCount = state.pantryDeptFilters.size;
    const aisleLabel =
      selCount === 0
        ? "All Aisles"
        : selCount === 1
        ? Array.from(state.pantryDeptFilters)[0]
        : `${selCount} Aisles`;
    const aisleBtn = aisleWrap.createEl("button", {
      cls: `pt-shop-aisle-btn ${selCount > 0 ? "has-val" : ""}`,
      attr: { type: "button", "aria-label": "Filter aisles" },
    });
    aisleBtn.createSpan({ text: aisleLabel });
    const chev = aisleBtn.createSpan({ cls: "pt-shop-mini-ico" });
    setIcon(chev, "chevron-down");

    aisleBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      state.aisleMenuOpen = !state.aisleMenuOpen;
      onRerender();
    });

    if (state.aisleMenuOpen) {
      const pop = aisleWrap.createDiv({ cls: "pt-shop-aisle-pop" });
      pop.addEventListener("click", (e) => e.stopPropagation());

      const allRow = pop.createEl("button", {
        cls: `pt-shop-aisle-opt ${selCount === 0 ? "is-checked" : ""}`,
        attr: { type: "button" },
      });
      const allChk = allRow.createSpan({ cls: "pt-shop-aisle-chk" });
      if (selCount === 0) setIcon(allChk, "check");
      allRow.createSpan({ cls: "pt-shop-aisle-name", text: "All Aisles" });
      allRow.createSpan({ cls: "pt-shop-aisle-cnt", text: String(data.catalog.length) });
      allRow.addEventListener("click", () => {
        state.pantryDeptFilters.clear();
        onRerender();
      });

      const deptCounts = new Map<string, number>();
      for (const c of data.catalog) {
        deptCounts.set(c.department, (deptCounts.get(c.department) ?? 0) + 1);
      }

      const listScroll = pop.createDiv({ cls: "pt-shop-aisle-list" });
      for (const d of data.departments) {
        const checked = state.pantryDeptFilters.has(d);
        const opt = listScroll.createEl("button", {
          cls: `pt-shop-aisle-opt ${checked ? "is-checked" : ""}`,
          attr: { type: "button" },
        });
        const chk = opt.createSpan({ cls: "pt-shop-aisle-chk" });
        if (checked) setIcon(chk, "check");
        opt.createSpan({ cls: "pt-shop-aisle-name", text: d });
        opt.createSpan({ cls: "pt-shop-aisle-cnt", text: String(deptCounts.get(d) ?? 0) });
        opt.addEventListener("click", () => {
          if (state.pantryDeptFilters.has(d)) state.pantryDeptFilters.delete(d);
          else state.pantryDeptFilters.add(d);
          onRerender();
        });
      }

      // Click-away closes the dropdown
      const closeOnOutside = () => {
        if (!state.aisleMenuOpen) return;
        state.aisleMenuOpen = false;
        document.removeEventListener("click", closeOnOutside);
        onRerender();
      };
      window.setTimeout(() => document.addEventListener("click", closeOnOutside), 0);
    }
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

  const openCatBtn = filterBar.createEl("button", {
    cls: "pt-shop-aisle-btn",
    attr: { type: "button", title: "Open _Catalog.md in editor", "aria-label": "Edit catalog file" },
  });
  const catIco = openCatBtn.createSpan({ cls: "pt-shop-mini-ico" });
  setIcon(catIco, "file-edit");
  openCatBtn.createSpan({ text: "Edit File" });
  openCatBtn.addEventListener("click", () => {
    void (async () => {
      const folder = await ensureShoppingFolder(app, shoppingFolder);
      const catPath = `${folder}/${CATALOG_FILENAME}`;
      let file = app.vault.getAbstractFileByPath(catPath);
      if (!(file instanceof TFile)) {
        file = await app.vault.create(catPath, "## Produce\n- Apples\n");
      }
      if (file instanceof TFile) {
        await app.workspace.getLeaf(false).openFile(file);
      }
    })();
  });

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

  // Group by department
  const byDept = new Map<string, CatalogItem[]>();
  for (const item of filtered) {
    const list = byDept.get(item.department) ?? [];
    list.push(item);
    byDept.set(item.department, list);
  }

  for (const [dept, items] of byDept.entries()) {
    const sec = wrap.createDiv({ cls: "pt-shop-pantry-sec" });
    const head = sec.createDiv({ cls: "pt-shop-pantry-head" });
    head.createEl("h3", { cls: "pt-shop-dept-title", text: dept });
    head.createSpan({ cls: "pt-shop-col-count", text: String(items.length) });

    const grid = sec.createDiv({ cls: "pt-shop-pantry-grid" });
    for (const c of items) {
      const existingOnList = openItemByKey.get(normKey(c.title)) ?? null;
      const isAdded = Boolean(existingOnList);
      const isPantrySel = state.selectedPantryTitles.has(c.title);
      const showPantrySel = state.selectMode || state.selectedPantryTitles.size > 0;

      const tile = grid.createDiv({
        cls: `pt-shop-pantry-tile ${isAdded ? "is-on-list" : ""} ${isPantrySel ? "is-selected" : ""}`,
        attr: { "data-pantry-title": c.title },
      });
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
      const checkIco = tile.createSpan({ cls: "pt-shop-pantry-check" });
      setIcon(checkIco, isAdded ? "check" : "plus");

      tile.createSpan({ cls: "pt-shop-pantry-name", text: c.title });

      const openEditPantryItem = () => {
        new EditPantryItemModal(
          app,
          c,
          data.departments,
          allStoreNames,
          async (next) => {
            await updateCatalogItem(app, shoppingFolder, c, next);
            await onRefresh();
          },
          async () => {
            await removeCatalogItem(app, shoppingFolder, c.lineNumber);
            new Notice(`Removed "${c.title}" from Pantry.`);
            await onRefresh();
          }
        ).open();
      };

      const storeLabel = existingOnList?.store || c.defaultStore || "";
      const storeBtn = tile.createEl("button", {
        cls: `pt-shop-pantry-store ${storeLabel ? "has-store" : ""}`,
        text: storeLabel || "Store",
        attr: { type: "button", title: "Set default store or edit item" },
      });

      const showTileMenu = (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        const menu = new Menu();
        menu.addItem((mi) =>
          mi
            .setTitle("Edit Item & Aisle")
            .setIcon("pencil")
            .onClick(() => openEditPantryItem())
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
          mi
            .setTitle("Clear Default Store")
            .onClick(() => {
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
                new Notice(`Removed "${c.title}" from Pantry.`);
                await onRefresh();
              })();
            })
        );
        menu.showAtMouseEvent(e);
      };

      storeBtn.addEventListener("click", showTileMenu);
      tile.addEventListener("contextmenu", showTileMenu);

      tile.addEventListener("click", (e) => {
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
