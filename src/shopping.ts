import { App, TFile, TFolder } from "obsidian";
import { todayISO } from "./recurrence";
import { sanitizeFilename } from "./parser";

export const CATALOG_FILENAME = "_Catalog.md";
export const SHOPPING_HISTORY_FILENAME = ".puretasks-shopping-history.json";
export const UNASSIGNED_STORE = "Unassigned";

export interface ShoppingItem {
  id: string; // filePath::lineNumber
  filePath: string;
  lineNumber: number;
  title: string;
  store: string;
  completed: boolean;
}

export interface ShoppingStore {
  name: string;
  filePath: string;
  items: ShoppingItem[];
  openCount: number;
  completedCount: number;
  isUnassigned: boolean;
}

export interface CatalogItem {
  title: string;
  department: string;
  defaultStore: string | null;
  recurring: boolean;
  restockDays: number | null;
  lineNumber: number;
}

export interface ShoppingHistoryEntry {
  date: string; // YYYY-MM-DD
  item: string;
  store: string;
}

export interface RestockSuggestion {
  title: string;
  store: string;
  department: string | null;
  avgDays: number;
  isCustomCadence?: boolean;
  daysSinceLast: number;
  purchaseCount: number;
  lastBought: string;
  urgency: number; // daysSinceLast / avgDays
}

export interface ShoppingData {
  stores: ShoppingStore[];
  catalog: CatalogItem[];
  departments: string[];
  excludedUsuals: string[];
  dismissedRestock: string[];
  history: ShoppingHistoryEntry[];
  dueSuggestions: RestockSuggestion[];
  totalOpen: number;
  totalCompleted: number;
}

const CHECKBOX_RE = /^\s*-\s+\[([ xX])\]\s+(.*)$/;
const CATALOG_ITEM_RE = /^\s*(?:-\s+(?:\[[ xX]\]\s+)?)?(.*?)(?:\s+@([^\s@][^@]*?))?\s*$/;

const RECURRING_TAG_RE = /\s+#recurring\s*$/i;
const RESTOCK_DAYS_RE = /\s+~(\d+)d\s*$/i;

function splitCatalogLine(
  trimmed: string
): { title: string; store: string | null; recurring: boolean; restockDays: number | null } | null {
  let body = trimmed;
  let recurring = false;
  if (RECURRING_TAG_RE.test(body)) {
    recurring = true;
    body = body.replace(RECURRING_TAG_RE, "");
  }
  let restockDays: number | null = null;
  const rm = body.match(RESTOCK_DAYS_RE);
  if (rm) {
    const n = parseInt(rm[1], 10);
    if (Number.isFinite(n) && n >= 1 && n <= 365) restockDays = n;
    body = body.replace(RESTOCK_DAYS_RE, "");
  }
  const m = body.match(CATALOG_ITEM_RE);
  if (!m) return null;
  return { title: (m[1] || "").trim(), store: m[2] ? m[2].trim() : null, recurring, restockDays };
}

function catalogLineText(
  title: string,
  store: string | null,
  recurring: boolean,
  restockDays: number | null = null
): string {
  const suffix =
    store && normalizeKey(store) !== normalizeKey(UNASSIGNED_STORE) ? ` @${store.trim()}` : "";
  const cadence =
    restockDays && Number.isFinite(restockDays) && restockDays >= 1
      ? ` ~${Math.round(restockDays)}d`
      : "";
  return `- ${title.trim()}${suffix}${cadence}${recurring ? " #recurring" : ""}`;
}

function normalizeKey(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, " ");
}

function daysBetweenISO(a: string, b: string): number {
  const da = new Date(`${a}T00:00:00`);
  const db = new Date(`${b}T00:00:00`);
  if (Number.isNaN(da.getTime()) || Number.isNaN(db.getTime())) return 0;
  return Math.round((db.getTime() - da.getTime()) / 86400000);
}

export async function readShoppingHistory(
  app: App,
  tasksFolder: string
): Promise<ShoppingHistoryEntry[]> {
  const histPath = `${tasksFolder.replace(/\/+$/, "")}/${SHOPPING_HISTORY_FILENAME}`;
  try {
    if (await app.vault.adapter.exists(histPath)) {
      const raw = await app.vault.adapter.read(histPath);
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as ShoppingHistoryEntry[];
    }
  } catch {
    // ignore malformed history
  }
  return [];
}

export async function recordShoppingPurchase(
  app: App,
  tasksFolder: string,
  entry: ShoppingHistoryEntry
): Promise<void> {
  const cleanRoot = tasksFolder.replace(/\/+$/, "");
  const histPath = `${cleanRoot}/${SHOPPING_HISTORY_FILENAME}`;
  try {
    const entries = await readShoppingHistory(app, cleanRoot);
    // Avoid duplicate same-day same-item log
    const key = normalizeKey(entry.item);
    const exists = entries.some((e) => e.date === entry.date && normalizeKey(e.item) === key);
    if (!exists) {
      entries.push(entry);
      await app.vault.adapter.write(histPath, JSON.stringify(entries, null, 2) + "\n");
    }
  } catch {
    // ignore write failure
  }
}

export function parseStoreFile(content: string, filePath: string, storeName: string): ShoppingItem[] {
  const lines = content.split(/\r?\n/);
  const items: ShoppingItem[] = [];
  let inFrontmatter = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (i === 0 && line.trim() === "---") {
      inFrontmatter = true;
      continue;
    }
    if (inFrontmatter) {
      if (line.trim() === "---") inFrontmatter = false;
      continue;
    }
    const m = line.match(CHECKBOX_RE);
    if (!m) continue;
    const title = m[2].trim();
    if (!title) continue;
    items.push({
      id: `${filePath}::${i}`,
      filePath,
      lineNumber: i,
      title,
      store: storeName,
      completed: m[1].toLowerCase() === "x",
    });
  }
  return items;
}

export function parseCatalogFile(content: string): { items: CatalogItem[]; departments: string[] } {
  const lines = content.split(/\r?\n/);
  const items: CatalogItem[] = [];
  const departments: string[] = [];
  let currentDept = "General";
  let inFrontmatter = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (i === 0 && line.trim() === "---") {
      inFrontmatter = true;
      continue;
    }
    if (inFrontmatter) {
      if (line.trim() === "---") inFrontmatter = false;
      continue;
    }
    const trimmed = line.trim();
    if (!trimmed) continue;

    const hMatch = trimmed.match(/^#{1,3}\s+(.+)$/);
    if (hMatch) {
      const heading = hMatch[1].trim();
      // Skip the file's own title heading (e.g. "# \\_Catalog"); it is not an aisle.
      if (/^\\?_?catalog$/i.test(heading.replace(/\\/g, ""))) {
        currentDept = "General";
        continue;
      }
      currentDept = heading;
      if (!departments.includes(currentDept)) departments.push(currentDept);
      continue;
    }

    if (!trimmed.startsWith("- ")) continue;
    const parts = splitCatalogLine(trimmed);
    if (!parts || !parts.title) continue;
    const { title, store: defaultStore, recurring, restockDays } = parts;
    if (!departments.includes(currentDept)) departments.push(currentDept);
    items.push({
      title,
      department: currentDept,
      defaultStore,
      recurring,
      restockDays,
      lineNumber: i,
    });
  }

  return { items, departments };
}

export function computeItemAutoRestockDays(
  history: ShoppingHistoryEntry[],
  title: string
): number | null {
  const targetKey = normalizeKey(title);
  if (!targetKey) return null;
  const entries = history
    .filter((h) => normalizeKey(h.item) === targetKey)
    .sort((a, b) => a.date.localeCompare(b.date));
  const uniqueDates: ShoppingHistoryEntry[] = [];
  for (const e of entries) {
    if (uniqueDates.length === 0 || uniqueDates[uniqueDates.length - 1].date !== e.date) {
      uniqueDates.push(e);
    }
  }
  if (uniqueDates.length < 2) return null;
  let totalGap = 0;
  let gapCount = 0;
  for (let i = 1; i < uniqueDates.length; i++) {
    const gap = daysBetweenISO(uniqueDates[i - 1].date, uniqueDates[i].date);
    if (gap > 0) {
      totalGap += gap;
      gapCount++;
    }
  }
  if (gapCount === 0) return null;
  return Math.max(2, Math.round(totalGap / gapCount));
}

export function computeRestockSuggestions(
  history: ShoppingHistoryEntry[],
  catalog: CatalogItem[],
  openItemKeys: Set<string>,
  today: string = todayISO(),
  dismissedKeys?: Set<string>
): RestockSuggestion[] {
  const byKey = new Map<string, ShoppingHistoryEntry[]>();
  for (const h of history) {
    const k = normalizeKey(h.item);
    if (!k) continue;
    const list = byKey.get(k) ?? [];
    list.push(h);
    byKey.set(k, list);
  }

  const catalogMap = new Map<string, CatalogItem>();
  for (const c of catalog) {
    catalogMap.set(normalizeKey(c.title), c);
  }

  const suggestions: RestockSuggestion[] = [];
  for (const [key, entries] of byKey.entries()) {
    if (openItemKeys.has(key)) continue;
    if (dismissedKeys?.has(key)) continue;
    const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
    // Deduplicate same-day purchases
    const uniqueDates: ShoppingHistoryEntry[] = [];
    for (const e of sorted) {
      if (uniqueDates.length === 0 || uniqueDates[uniqueDates.length - 1].date !== e.date) {
        uniqueDates.push(e);
      }
    }

    const cat = catalogMap.get(key);
    const customDays = cat?.restockDays ?? null;
    let avgDays: number;
    let isCustomCadence = false;

    if (customDays && customDays >= 1) {
      if (uniqueDates.length < 1) continue;
      avgDays = customDays;
      isCustomCadence = true;
    } else {
      if (uniqueDates.length < 2) continue;
      let totalGap = 0;
      let gapCount = 0;
      for (let i = 1; i < uniqueDates.length; i++) {
        const gap = daysBetweenISO(uniqueDates[i - 1].date, uniqueDates[i].date);
        if (gap > 0) {
          totalGap += gap;
          gapCount++;
        }
      }
      if (gapCount === 0) continue;
      avgDays = Math.max(2, Math.round(totalGap / gapCount));
    }

    const latest = uniqueDates[uniqueDates.length - 1];
    const daysSinceLast = daysBetweenISO(latest.date, today);
    const urgency = daysSinceLast / avgDays;

    if (urgency >= 0.85) {
      suggestions.push({
        title: cat?.title || latest.item,
        store: cat?.defaultStore || latest.store || UNASSIGNED_STORE,
        department: cat?.department ?? null,
        avgDays,
        isCustomCadence,
        daysSinceLast,
        purchaseCount: uniqueDates.length,
        lastBought: latest.date,
        urgency,
      });
    }
  }

  suggestions.sort((a, b) => b.urgency - a.urgency || b.purchaseCount - a.purchaseCount);
  return suggestions.slice(0, 20);
}

export async function ensureShoppingFolder(app: App, shoppingFolder: string): Promise<string> {
  const clean = shoppingFolder.replace(/\/+$/, "");
  if (!(app.vault.getAbstractFileByPath(clean) instanceof TFolder)) {
    await app.vault.createFolder(clean);
  }
  return clean;
}

function parseCatalogFrontmatterList(content: string, key: string): string[] {
  const lines = content.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return [];
  const items: string[] = [];
  const keyRe = new RegExp(`^${key}\\s*:`);
  let inList = false;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === "---") break;
    if (keyRe.test(line)) {
      const inline = line.replace(keyRe, "").trim();
      if (inline.startsWith("[") && inline.endsWith("]")) {
        const inner = inline.slice(1, -1).trim();
        if (inner) {
          for (const part of inner.split(",")) {
            const val = part.trim().replace(/^["']|["']$/g, "");
            if (val) items.push(val);
          }
        }
        inList = false;
      } else {
        inList = true;
      }
      continue;
    }
    if (inList) {
      const m = line.match(/^\s+-\s+(.+)$/);
      if (m) {
        const val = m[1].trim().replace(/^["']|["']$/g, "");
        if (val) items.push(val);
      } else if (line.trim() !== "") {
        inList = false;
      }
    }
  }
  return items;
}

export function parseStoreOrder(content: string): string[] {
  return parseCatalogFrontmatterList(content, "store_order");
}

export function parseExcludedUsuals(content: string): string[] {
  return parseCatalogFrontmatterList(content, "excluded_usuals");
}

export function parseDismissedRestock(content: string): string[] {
  return parseCatalogFrontmatterList(content, "dismissed_restock");
}

export async function loadShoppingData(
  app: App,
  tasksFolder: string,
  shoppingFolder: string
): Promise<ShoppingData> {
  const cleanFolder = shoppingFolder.replace(/\/+$/, "");
  const folderAbstract = app.vault.getAbstractFileByPath(cleanFolder);
  const stores: ShoppingStore[] = [];
  let catalog: CatalogItem[] = [];
  let departments: string[] = [];
  let storeOrder: string[] = [];
  let excludedUsuals: string[] = [];
  let dismissedRestock: string[] = [];

  if (folderAbstract instanceof TFolder) {
    const mdFiles = folderAbstract.children
      .filter((c): c is TFile => c instanceof TFile && c.extension === "md")
      .sort((a, b) => a.basename.localeCompare(b.basename));

    for (const file of mdFiles) {
      const content = await app.vault.cachedRead(file);
      if (file.name === CATALOG_FILENAME || file.basename.startsWith("_")) {
        if (file.name === CATALOG_FILENAME) {
          const parsed = parseCatalogFile(content);
          catalog = parsed.items;
          departments = parsed.departments;
          storeOrder = parseStoreOrder(content);
          excludedUsuals = parseExcludedUsuals(content);
          dismissedRestock = parseDismissedRestock(content);
        }
        continue;
      }

      const items = parseStoreFile(content, file.path, file.basename);
      const openCount = items.filter((it) => !it.completed).length;
      const completedCount = items.length - openCount;
      stores.push({
        name: file.basename,
        filePath: file.path,
        items,
        openCount,
        completedCount,
        isUnassigned: file.basename.toLowerCase() === UNASSIGNED_STORE.toLowerCase(),
      });
    }
  }

  // Sort: Unassigned first (if present), then custom store_order, then alphabetical
  const orderIdx = new Map<string, number>();
  storeOrder.forEach((s, idx) => orderIdx.set(normalizeKey(s), idx));
  stores.sort((a, b) => {
    if (a.isUnassigned && !b.isUnassigned) return -1;
    if (!a.isUnassigned && b.isUnassigned) return 1;
    const ia = orderIdx.get(normalizeKey(a.name));
    const ib = orderIdx.get(normalizeKey(b.name));
    if (ia !== undefined && ib !== undefined) return ia - ib;
    if (ia !== undefined) return -1;
    if (ib !== undefined) return 1;
    return a.name.localeCompare(b.name);
  });

  const openItemKeys = new Set<string>();
  let totalOpen = 0;
  let totalCompleted = 0;
  for (const s of stores) {
    totalOpen += s.openCount;
    totalCompleted += s.completedCount;
    for (const it of s.items) {
      if (!it.completed) openItemKeys.add(normalizeKey(it.title));
    }
  }

  const history = await readShoppingHistory(app, tasksFolder);
  const hiddenRestockKeys = new Set(
    [...dismissedRestock, ...excludedUsuals].map((t) => normalizeKey(t))
  );
  const dueSuggestions = computeRestockSuggestions(history, catalog, openItemKeys, todayISO(), hiddenRestockKeys);

  return {
    stores,
    catalog,
    departments,
    excludedUsuals,
    dismissedRestock,
    history,
    dueSuggestions,
    totalOpen,
    totalCompleted,
  };
}

export async function createShoppingStore(
  app: App,
  shoppingFolder: string,
  rawName: string
): Promise<string | null> {
  const safe = sanitizeFilename(rawName).replace(/^_+/, "").trim();
  if (!safe) return null;
  const cleanFolder = await ensureShoppingFolder(app, shoppingFolder);
  const targetPath = `${cleanFolder}/${safe}.md`;
  if (!app.vault.getAbstractFileByPath(targetPath)) {
    await app.vault.create(targetPath, "");
  }
  return safe;
}

export async function addShoppingItem(
  app: App,
  shoppingFolder: string,
  rawTitle: string,
  storeName: string
): Promise<boolean> {
  const title = rawTitle.trim();
  if (!title) return false;
  const targetStore = storeName.trim() || UNASSIGNED_STORE;
  const cleanFolder = await ensureShoppingFolder(app, shoppingFolder);
  const filePath = `${cleanFolder}/${sanitizeFilename(targetStore)}.md`;

  let file = app.vault.getAbstractFileByPath(filePath);
  if (!(file instanceof TFile)) {
    file = await app.vault.create(filePath, `- [ ] ${title}\n`);
    return true;
  }

  const content = await app.vault.read(file);
  const lines = content.length ? content.split(/\r?\n/) : [];
  const targetKey = normalizeKey(title);

  // If already present as open, skip duplicate; if present as completed, reopen it
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(CHECKBOX_RE);
    if (m && normalizeKey(m[2]) === targetKey) {
      if (m[1].toLowerCase() === "x") {
        lines[i] = `- [ ] ${title}`;
        await app.vault.modify(file, lines.join("\n").replace(/\n*$/, "\n"));
        return true;
      }
      return false;
    }
  }

  // Trim trailing empty lines, append cleanly
  while (lines.length > 0 && lines[lines.length - 1].trim() === "") {
    lines.pop();
  }
  lines.push(`- [ ] ${title}`);
  await app.vault.modify(file, lines.join("\n") + "\n");
  return true;
}

export async function toggleShoppingItem(
  app: App,
  tasksFolder: string,
  item: ShoppingItem
): Promise<void> {
  const file = app.vault.getAbstractFileByPath(item.filePath);
  if (!(file instanceof TFile)) return;
  const content = await app.vault.read(file);
  const lines = content.split(/\r?\n/);
  const idx = findShoppingItemLineIndex(lines, item);
  if (idx < 0) return;

  const line = lines[idx];
  const m = line.match(CHECKBOX_RE);
  if (!m) return;

  const nextCompleted = !item.completed;
  lines[idx] = `- [${nextCompleted ? "x" : " "}] ${m[2].trim()}`;
  await app.vault.modify(file, lines.join("\n"));

  if (nextCompleted) {
    await recordShoppingPurchase(app, tasksFolder, {
      date: todayISO(),
      item: item.title,
      store: item.store,
    });
  }
}

function findShoppingItemLineIndex(lines: string[], item: ShoppingItem): number {
  const targetKey = normalizeKey(item.title);
  if (item.lineNumber >= 0 && item.lineNumber < lines.length) {
    const m = lines[item.lineNumber].match(CHECKBOX_RE);
    if (m && normalizeKey(m[2]) === targetKey) {
      return item.lineNumber;
    }
  }
  // Fallback scan by title (handles line shifts during bulk move/delete/auto-sort)
  let fallbackIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(CHECKBOX_RE);
    if (!m || normalizeKey(m[2]) !== targetKey) continue;
    const isChecked = m[1].toLowerCase() === "x";
    if (isChecked === item.completed) return i;
    if (fallbackIdx === -1) fallbackIdx = i;
  }
  return fallbackIdx;
}

export async function removeShoppingItem(app: App, item: ShoppingItem): Promise<void> {
  const file = app.vault.getAbstractFileByPath(item.filePath);
  if (!(file instanceof TFile)) return;
  const content = await app.vault.read(file);
  const lines = content.split(/\r?\n/);
  const idx = findShoppingItemLineIndex(lines, item);
  if (idx < 0) return;
  lines.splice(idx, 1);
  const next = lines.join("\n").replace(/\n{3,}/g, "\n\n");
  await app.vault.modify(file, next);
}

export async function renameShoppingItem(
  app: App,
  item: ShoppingItem,
  newTitle: string
): Promise<void> {
  const title = newTitle.trim();
  if (!title || title === item.title) return;
  const file = app.vault.getAbstractFileByPath(item.filePath);
  if (!(file instanceof TFile)) return;
  const content = await app.vault.read(file);
  const lines = content.split(/\r?\n/);
  const idx = findShoppingItemLineIndex(lines, item);
  if (idx < 0) return;
  const m = lines[idx].match(CHECKBOX_RE);
  if (!m) return;
  lines[idx] = `- [${m[1]}] ${title}`;
  await app.vault.modify(file, lines.join("\n"));
}

export async function moveShoppingItem(
  app: App,
  shoppingFolder: string,
  item: ShoppingItem,
  targetStore: string,
  rememberInCatalog = true
): Promise<void> {
  if (normalizeKey(item.store) === normalizeKey(targetStore)) return;
  await removeShoppingItem(app, item);
  await addShoppingItem(app, shoppingFolder, item.title, targetStore);
  if (rememberInCatalog && normalizeKey(targetStore) !== normalizeKey(UNASSIGNED_STORE)) {
    await setCatalogDefaultStore(app, shoppingFolder, item.title, targetStore, false);
  }
}

export async function clearCompletedInStore(app: App, filePath: string): Promise<number> {
  const file = app.vault.getAbstractFileByPath(filePath);
  if (!(file instanceof TFile)) return 0;
  const content = await app.vault.read(file);
  const lines = content.split(/\r?\n/);
  let removed = 0;
  const kept = lines.filter((line) => {
    const m = line.match(CHECKBOX_RE);
    if (m && m[1].toLowerCase() === "x") {
      removed++;
      return false;
    }
    return true;
  });
  if (removed > 0) {
    await app.vault.modify(file, kept.join("\n").replace(/\n{3,}/g, "\n\n"));
  }
  return removed;
}

export async function setCatalogDefaultStore(
  app: App,
  shoppingFolder: string,
  itemTitle: string,
  storeName: string | null,
  createIfMissing = false
): Promise<boolean> {
  const cleanFolder = await ensureShoppingFolder(app, shoppingFolder);
  const catPath = `${cleanFolder}/${CATALOG_FILENAME}`;
  const file = app.vault.getAbstractFileByPath(catPath);
  const targetKey = normalizeKey(itemTitle);
  const suffix = storeName && normalizeKey(storeName) !== normalizeKey(UNASSIGNED_STORE)
    ? ` @${storeName.trim()}`
    : "";

  if (!(file instanceof TFile)) {
    if (!createIfMissing) return false;
    await app.vault.create(catPath, `## General\n- ${itemTitle.trim()}${suffix}\n`);
    return true;
  }

  const content = await app.vault.read(file);
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed.startsWith("- ")) continue;
    const parts = splitCatalogLine(trimmed);
    if (!parts) continue;
    if (normalizeKey(parts.title) === targetKey) {
      lines[i] = catalogLineText(parts.title || itemTitle, storeName, parts.recurring, parts.restockDays);
      await app.vault.modify(file, lines.join("\n"));
      return true;
    }
  }

  if (createIfMissing) {
    while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();
    lines.push(`- ${itemTitle.trim()}${suffix}`);
    await app.vault.modify(file, lines.join("\n") + "\n");
    return true;
  }
  return false;
}

export async function addCatalogItem(
  app: App,
  shoppingFolder: string,
  title: string,
  department: string,
  defaultStore: string | null,
  recurring = false,
  restockDays: number | null = null
): Promise<boolean> {
  const cleanTitle = title.trim();
  if (!cleanTitle) return false;
  const dept = department.trim() || "General";
  const cleanFolder = await ensureShoppingFolder(app, shoppingFolder);
  const catPath = `${cleanFolder}/${CATALOG_FILENAME}`;
  const newLine = catalogLineText(cleanTitle, defaultStore, recurring, restockDays);

  const file = app.vault.getAbstractFileByPath(catPath);
  if (!(file instanceof TFile)) {
    await app.vault.create(catPath, `## ${dept}\n${newLine}\n`);
    return true;
  }

  const content = await app.vault.read(file);
  const lines = content.split(/\r?\n/);
  const targetKey = normalizeKey(cleanTitle);

  // Check for duplicate
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("- ")) continue;
    const parts = splitCatalogLine(trimmed);
    if (parts && normalizeKey(parts.title) === targetKey) return false;
  }

  // Insert under matching ## Department heading
  const deptKey = normalizeKey(dept);
  let insertIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const hm = lines[i].trim().match(/^#{1,3}\s+(.+)$/);
    if (hm && normalizeKey(hm[1]) === deptKey) {
      insertIdx = i + 1;
      while (insertIdx < lines.length && !/^#{1,3}\s+/.test(lines[insertIdx].trim())) {
        insertIdx++;
      }
      while (insertIdx > i + 1 && lines[insertIdx - 1].trim() === "") {
        insertIdx--;
      }
      break;
    }
  }

  if (insertIdx >= 0) {
    lines.splice(insertIdx, 0, newLine);
  } else {
    while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();
    if (lines.length > 0) lines.push("");
    lines.push(`## ${dept}`, newLine);
  }

  await app.vault.modify(file, lines.join("\n") + "\n");
  return true;
}

export async function removeCatalogItem(
  app: App,
  shoppingFolder: string,
  lineNumber: number
): Promise<void> {
  const cleanFolder = shoppingFolder.replace(/\/+$/, "");
  const catPath = `${cleanFolder}/${CATALOG_FILENAME}`;
  const file = app.vault.getAbstractFileByPath(catPath);
  if (!(file instanceof TFile)) return;
  const content = await app.vault.read(file);
  const lines = content.split(/\r?\n/);
  if (lineNumber < 0 || lineNumber >= lines.length) return;
  lines.splice(lineNumber, 1);
  await app.vault.modify(file, lines.join("\n"));
}

/** Atomically sets (or clears) the default store for multiple catalog items in one write. */
export async function bulkSetCatalogDefaultStore(
  app: App,
  shoppingFolder: string,
  itemTitles: string[],
  storeName: string | null,
  createIfMissing = false
): Promise<number> {
  if (itemTitles.length === 0) return 0;
  const cleanFolder = await ensureShoppingFolder(app, shoppingFolder);
  const catPath = `${cleanFolder}/${CATALOG_FILENAME}`;
  const file = app.vault.getAbstractFileByPath(catPath);
  const targetKeys = new Map<string, string>();
  for (const t of itemTitles) {
    const clean = t.trim();
    if (clean) targetKeys.set(normalizeKey(clean), clean);
  }

  if (!(file instanceof TFile)) {
    if (!createIfMissing) return 0;
    const newLines = Array.from(targetKeys.values()).map((t) => catalogLineText(t, storeName, false));
    await app.vault.create(catPath, `## General\n${newLines.join("\n")}\n`);
    return newLines.length;
  }

  const content = await app.vault.read(file);
  const lines = content.split(/\r?\n/);
  const matched = new Set<string>();
  let updated = 0;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed.startsWith("- ")) continue;
    const parts = splitCatalogLine(trimmed);
    if (!parts) continue;
    const k = normalizeKey(parts.title);
    if (targetKeys.has(k)) {
      lines[i] = catalogLineText(parts.title, storeName, parts.recurring, parts.restockDays);
      matched.add(k);
      updated++;
    }
  }

  if (createIfMissing) {
    const missing = Array.from(targetKeys.entries()).filter(([k]) => !matched.has(k));
    if (missing.length > 0) {
      while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();
      for (const [, title] of missing) {
        lines.push(catalogLineText(title, storeName, false));
        updated++;
      }
    }
  }

  if (updated > 0) {
    await app.vault.modify(file, lines.join("\n") + "\n");
  }
  return updated;
}

/** Atomically marks or unmarks multiple catalog items as Recurring in one write. */
export async function bulkSetCatalogRecurring(
  app: App,
  shoppingFolder: string,
  itemTitles: string[],
  recurring: boolean,
  createIfMissing = false
): Promise<number> {
  if (itemTitles.length === 0) return 0;
  const cleanFolder = await ensureShoppingFolder(app, shoppingFolder);
  const catPath = `${cleanFolder}/${CATALOG_FILENAME}`;
  const file = app.vault.getAbstractFileByPath(catPath);
  const targetKeys = new Map<string, string>();
  for (const t of itemTitles) {
    const clean = t.trim();
    if (clean) targetKeys.set(normalizeKey(clean), clean);
  }

  if (!(file instanceof TFile)) {
    if (!createIfMissing) return 0;
    const newLines = Array.from(targetKeys.values()).map((t) => catalogLineText(t, null, recurring));
    await app.vault.create(catPath, `## General\n${newLines.join("\n")}\n`);
    return newLines.length;
  }

  const content = await app.vault.read(file);
  const lines = content.split(/\r?\n/);
  const matched = new Set<string>();
  let updated = 0;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed.startsWith("- ")) continue;
    const parts = splitCatalogLine(trimmed);
    if (!parts) continue;
    const k = normalizeKey(parts.title);
    if (targetKeys.has(k)) {
      lines[i] = catalogLineText(parts.title, parts.store, recurring, parts.restockDays);
      matched.add(k);
      updated++;
    }
  }

  if (createIfMissing) {
    const missing = Array.from(targetKeys.entries()).filter(([k]) => !matched.has(k));
    if (missing.length > 0) {
      while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();
      for (const [, title] of missing) {
        lines.push(catalogLineText(title, null, recurring));
        updated++;
      }
    }
  }

  if (updated > 0) {
    await app.vault.modify(file, lines.join("\n") + "\n");
  }
  return updated;
}

/** Atomically moves multiple catalog items to a target aisle/department in one write. */
export async function bulkMoveCatalogAisle(
  app: App,
  shoppingFolder: string,
  itemTitles: string[],
  targetDept: string,
  createIfMissing = false
): Promise<number> {
  const cleanDept = targetDept.trim() || "General";
  if (itemTitles.length === 0) return 0;
  const cleanFolder = await ensureShoppingFolder(app, shoppingFolder);
  const catPath = `${cleanFolder}/${CATALOG_FILENAME}`;
  const file = app.vault.getAbstractFileByPath(catPath);
  const targetKeys = new Map<string, string>();
  for (const t of itemTitles) {
    const clean = t.trim();
    if (clean) targetKeys.set(normalizeKey(clean), clean);
  }

  if (!(file instanceof TFile)) {
    if (!createIfMissing) return 0;
    const newLines = Array.from(targetKeys.values()).map((t) => catalogLineText(t, null, false));
    await app.vault.create(catPath, `## ${cleanDept}\n${newLines.join("\n")}\n`);
    return newLines.length;
  }

  const content = await app.vault.read(file);
  const lines = content.split(/\r?\n/);
  const extracted: string[] = [];
  const matched = new Set<string>();
  const kept: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("- ")) {
      const parts = splitCatalogLine(trimmed);
      if (parts) {
        const k = normalizeKey(parts.title);
        if (targetKeys.has(k)) {
          extracted.push(catalogLineText(parts.title, parts.store, parts.recurring, parts.restockDays));
          matched.add(k);
          continue;
        }
      }
    }
    kept.push(line);
  }

  if (createIfMissing) {
    for (const [k, title] of targetKeys.entries()) {
      if (!matched.has(k)) {
        extracted.push(catalogLineText(title, null, false));
      }
    }
  }

  if (extracted.length === 0) return 0;

  // Insert extracted lines under matching ## targetDept heading
  const deptKey = normalizeKey(cleanDept);
  let insertIdx = -1;
  for (let i = 0; i < kept.length; i++) {
    const hm = kept[i].trim().match(/^#{1,3}\s+(.+)$/);
    if (hm && normalizeKey(hm[1]) === deptKey) {
      insertIdx = i + 1;
      while (insertIdx < kept.length && !/^#{1,3}\s+/.test(kept[insertIdx].trim())) {
        insertIdx++;
      }
      while (insertIdx > i + 1 && kept[insertIdx - 1].trim() === "") {
        insertIdx--;
      }
      break;
    }
  }

  if (insertIdx >= 0) {
    kept.splice(insertIdx, 0, ...extracted);
  } else {
    while (kept.length > 0 && kept[kept.length - 1].trim() === "") kept.pop();
    if (kept.length > 0) kept.push("");
    kept.push(`## ${cleanDept}`, ...extracted);
  }

  await app.vault.modify(file, kept.join("\n") + "\n");
  return extracted.length;
}

/** Atomically removes multiple catalog items by title in one write (no line-number drift). */
export async function bulkRemoveCatalogItems(
  app: App,
  shoppingFolder: string,
  itemTitles: string[]
): Promise<number> {
  if (itemTitles.length === 0) return 0;
  const cleanFolder = shoppingFolder.replace(/\/+$/, "");
  const catPath = `${cleanFolder}/${CATALOG_FILENAME}`;
  const file = app.vault.getAbstractFileByPath(catPath);
  if (!(file instanceof TFile)) return 0;

  const targetKeys = new Set(itemTitles.map((t) => normalizeKey(t)));
  const content = await app.vault.read(file);
  const lines = content.split(/\r?\n/);
  const kept: string[] = [];
  let removed = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("- ")) {
      const parts = splitCatalogLine(trimmed);
      if (parts && targetKeys.has(normalizeKey(parts.title))) {
        removed++;
        continue;
      }
    }
    kept.push(line);
  }

  if (removed > 0) {
    await app.vault.modify(file, kept.join("\n"));
  }
  return removed;
}

export async function updateCatalogItem(
  app: App,
  shoppingFolder: string,
  original: CatalogItem,
  next: {
    title: string;
    department: string;
    defaultStore: string | null;
    recurring?: boolean;
    restockDays?: number | null;
  }
): Promise<void> {
  const cleanTitle = next.title.trim();
  const cleanDept = next.department.trim() || original.department || "General";
  if (!cleanTitle) return;

  const cleanFolder = shoppingFolder.replace(/\/+$/, "");
  const catPath = `${cleanFolder}/${CATALOG_FILENAME}`;
  const file = app.vault.getAbstractFileByPath(catPath);
  if (!(file instanceof TFile)) return;

  const recurring = next.recurring ?? original.recurring;
  const restockDays = next.restockDays !== undefined ? next.restockDays : original.restockDays;
  const updatedLine = catalogLineText(cleanTitle, next.defaultStore, recurring, restockDays);

  // Same aisle -> edit in place
  if (normalizeKey(cleanDept) === normalizeKey(original.department)) {
    const content = await app.vault.read(file);
    const lines = content.split(/\r?\n/);
    if (original.lineNumber >= 0 && original.lineNumber < lines.length) {
      lines[original.lineNumber] = updatedLine;
      await app.vault.modify(file, lines.join("\n"));
    }
    return;
  }

  // Moved to a different aisle -> remove old line, then insert under target ## Aisle
  await removeCatalogItem(app, shoppingFolder, original.lineNumber);
  await addCatalogItem(app, shoppingFolder, cleanTitle, cleanDept, next.defaultStore, recurring, restockDays);
}

export async function setCatalogRecurring(
  app: App,
  shoppingFolder: string,
  item: CatalogItem,
  recurring: boolean
): Promise<void> {
  await updateCatalogItem(app, shoppingFolder, item, {
    title: item.title,
    department: item.department,
    defaultStore: item.defaultStore,
    recurring,
  });
}

/** Removes the first open (unchecked) line matching `title` from a store's list file. */
export async function removeOpenItemByTitle(
  app: App,
  shoppingFolder: string,
  store: string,
  title: string
): Promise<boolean> {
  const cleanFolder = shoppingFolder.replace(/\/+$/, "");
  const target = store.trim() || UNASSIGNED_STORE;
  const file = app.vault.getAbstractFileByPath(`${cleanFolder}/${sanitizeFilename(target)}.md`);
  if (!(file instanceof TFile)) return false;
  const lines = (await app.vault.read(file)).split(/\r?\n/);
  const key = normalizeKey(title);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(CHECKBOX_RE);
    if (m && m[1] === " " && normalizeKey(m[2]) === key) {
      lines.splice(i, 1);
      await app.vault.modify(file, lines.join("\n").replace(/\n{3,}/g, "\n\n"));
      return true;
    }
  }
  return false;
}

/** Adds every Pantry item flagged #recurring to its default store. Returns what was added. */
export async function addRecurringItems(
  app: App,
  shoppingFolder: string,
  data: ShoppingData
): Promise<{ added: Array<{ title: string; store: string }>; skipped: number }> {
  const added: Array<{ title: string; store: string }> = [];
  let skipped = 0;
  const open = new Set<string>();
  for (const st of data.stores) for (const i of st.items) if (!i.completed) open.add(normalizeKey(i.title));
  for (const c of data.catalog) {
    if (!c.recurring) continue;
    if (open.has(normalizeKey(c.title))) {
      skipped++;
      continue;
    }
    const store = c.defaultStore || UNASSIGNED_STORE;
    if (await addShoppingItem(app, shoppingFolder, c.title, store)) added.push({ title: c.title, store });
    else skipped++;
  }
  return { added, skipped };
}

// ── Store & Aisle Management ──────────────────────────────────────────────

async function ensureCatalogFile(app: App, shoppingFolder: string): Promise<TFile> {
  const cleanFolder = await ensureShoppingFolder(app, shoppingFolder);
  const catPath = `${cleanFolder}/${CATALOG_FILENAME}`;
  const existing = app.vault.getAbstractFileByPath(catPath);
  if (existing instanceof TFile) return existing;
  return await app.vault.create(catPath, "");
}

function splitFrontmatterAndBody(content: string): { fmLines: string[]; body: string } {
  const lines = content.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") {
    return { fmLines: [], body: content };
  }
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === "---") {
      return {
        fmLines: lines.slice(1, i),
        body: lines.slice(i + 1).join("\n"),
      };
    }
  }
  return { fmLines: [], body: content };
}

function formatYamlString(val: string): string {
  if (/[:#[\]{}&*!|>'"%@`,]/.test(val) || val.trim() !== val) {
    return `"${val.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  return val;
}

async function saveCatalogFrontmatterList(
  app: App,
  shoppingFolder: string,
  key: string,
  values: string[]
): Promise<void> {
  const file = await ensureCatalogFile(app, shoppingFolder);
  const content = await app.vault.read(file);
  const { fmLines, body } = splitFrontmatterAndBody(content);

  const keyRe = new RegExp(`^${key}\\s*:`);
  const nextFm: string[] = [];
  let skipping = false;
  for (const line of fmLines) {
    if (keyRe.test(line)) {
      skipping = !line.includes("[");
      continue;
    }
    if (skipping) {
      if (/^\s+-\s+/.test(line) || line.trim() === "") continue;
      skipping = false;
    }
    nextFm.push(line);
  }

  const seen = new Set<string>();
  const cleanValues: string[] = [];
  for (const raw of values) {
    const trimmed = raw.trim();
    const k = normalizeKey(trimmed);
    if (!trimmed || seen.has(k)) continue;
    seen.add(k);
    cleanValues.push(trimmed);
  }

  if (cleanValues.length > 0) {
    nextFm.push(`${key}:`);
    for (const v of cleanValues) nextFm.push(`  - ${formatYamlString(v)}`);
  }

  const nextContent =
    nextFm.length > 0
      ? `---\n${nextFm.join("\n")}\n---\n${body.replace(/^\n+/, "")}`
      : body.replace(/^\n+/, "");
  await app.vault.modify(file, nextContent);
}

export async function saveStoreOrder(
  app: App,
  shoppingFolder: string,
  orderedStores: string[]
): Promise<void> {
  const cleanStores = orderedStores
    .map((s) => s.trim())
    .filter((s) => s && normalizeKey(s) !== normalizeKey(UNASSIGNED_STORE));
  await saveCatalogFrontmatterList(app, shoppingFolder, "store_order", cleanStores);
}

export async function saveExcludedUsuals(
  app: App,
  shoppingFolder: string,
  excludedTitles: string[]
): Promise<void> {
  await saveCatalogFrontmatterList(app, shoppingFolder, "excluded_usuals", excludedTitles);
}

export async function addCatalogUsual(
  app: App,
  shoppingFolder: string,
  item: CatalogItem
): Promise<void> {
  if (!item.recurring) {
    await setCatalogRecurring(app, shoppingFolder, item, true);
  }
  const file = await ensureCatalogFile(app, shoppingFolder);
  const content = await app.vault.read(file);
  const excluded = parseExcludedUsuals(content);
  const targetKey = normalizeKey(item.title);
  if (excluded.some((t) => normalizeKey(t) === targetKey)) {
    await saveExcludedUsuals(
      app,
      shoppingFolder,
      excluded.filter((t) => normalizeKey(t) !== targetKey)
    );
  }
  const dismissed = parseDismissedRestock(content);
  if (dismissed.some((t) => normalizeKey(t) === targetKey)) {
    await saveCatalogFrontmatterList(
      app,
      shoppingFolder,
      "dismissed_restock",
      dismissed.filter((t) => normalizeKey(t) !== targetKey)
    );
  }
}

export async function setRestockDismissed(
  app: App,
  shoppingFolder: string,
  title: string,
  dismissed: boolean
): Promise<void> {
  const cleanTitle = title.trim();
  if (!cleanTitle) return;
  const file = await ensureCatalogFile(app, shoppingFolder);
  const content = await app.vault.read(file);
  const targetKey = normalizeKey(cleanTitle);

  const curDismissed = parseDismissedRestock(content);
  const hasDismissed = curDismissed.some((t) => normalizeKey(t) === targetKey);
  if (dismissed && !hasDismissed) {
    await saveCatalogFrontmatterList(app, shoppingFolder, "dismissed_restock", [
      ...curDismissed,
      cleanTitle,
    ]);
  } else if (!dismissed) {
    if (hasDismissed) {
      await saveCatalogFrontmatterList(
        app,
        shoppingFolder,
        "dismissed_restock",
        curDismissed.filter((t) => normalizeKey(t) !== targetKey)
      );
    }
    const excluded = parseExcludedUsuals(content);
    if (excluded.some((t) => normalizeKey(t) === targetKey)) {
      await saveExcludedUsuals(
        app,
        shoppingFolder,
        excluded.filter((t) => normalizeKey(t) !== targetKey)
      );
    }
  }
}

export async function dismissRestockSuggestion(
  app: App,
  shoppingFolder: string,
  title: string
): Promise<void> {
  await setRestockDismissed(app, shoppingFolder, title, true);
}

export async function removeCatalogUsual(
  app: App,
  shoppingFolder: string,
  item: CatalogItem,
  excludeFromAuto: boolean
): Promise<void> {
  if (item.recurring) {
    await setCatalogRecurring(app, shoppingFolder, item, false);
  }
  if (excludeFromAuto) {
    const file = await ensureCatalogFile(app, shoppingFolder);
    const content = await app.vault.read(file);
    const excluded = parseExcludedUsuals(content);
    const targetKey = normalizeKey(item.title);
    if (!excluded.some((t) => normalizeKey(t) === targetKey)) {
      await saveExcludedUsuals(app, shoppingFolder, [...excluded, item.title]);
    }
  }
}

export async function restoreExcludedUsual(
  app: App,
  shoppingFolder: string,
  title: string
): Promise<void> {
  const file = await ensureCatalogFile(app, shoppingFolder);
  const content = await app.vault.read(file);
  const excluded = parseExcludedUsuals(content);
  const targetKey = normalizeKey(title);
  if (excluded.some((t) => normalizeKey(t) === targetKey)) {
    await saveExcludedUsuals(
      app,
      shoppingFolder,
      excluded.filter((t) => normalizeKey(t) !== targetKey)
    );
  }
  const dismissed = parseDismissedRestock(content);
  if (dismissed.some((t) => normalizeKey(t) === targetKey)) {
    await saveCatalogFrontmatterList(
      app,
      shoppingFolder,
      "dismissed_restock",
      dismissed.filter((t) => normalizeKey(t) !== targetKey)
    );
  }
}

export async function renameShoppingStore(
  app: App,
  shoppingFolder: string,
  oldName: string,
  rawNewName: string
): Promise<string | null> {
  const newName = sanitizeFilename(rawNewName).replace(/^_+/, "").trim();
  if (!newName || normalizeKey(newName) === normalizeKey(UNASSIGNED_STORE)) return null;
  if (normalizeKey(newName) === normalizeKey(oldName)) return oldName;

  const cleanFolder = shoppingFolder.replace(/\/+$/, "");
  const oldPath = `${cleanFolder}/${oldName}.md`;
  const newPath = `${cleanFolder}/${newName}.md`;
  const oldFile = app.vault.getAbstractFileByPath(oldPath);
  if (!(oldFile instanceof TFile)) return null;
  if (app.vault.getAbstractFileByPath(newPath)) return null;

  await app.fileManager.renameFile(oldFile, newPath);

  // Update @oldName -> @newName and store_order in _Catalog.md
  const catFile = app.vault.getAbstractFileByPath(`${cleanFolder}/${CATALOG_FILENAME}`);
  if (catFile instanceof TFile) {
    const content = await app.vault.read(catFile);
    const oldKey = normalizeKey(oldName);
    const { fmLines, body } = splitFrontmatterAndBody(content);
    const updatedBody = body
      .split(/\r?\n/)
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith("- ")) return line;
        const parts = splitCatalogLine(trimmed);
        if (!parts || !parts.store || normalizeKey(parts.store) !== oldKey) return line;
        return catalogLineText(parts.title, newName, parts.recurring, parts.restockDays);
      })
      .join("\n");

    const updatedFm = fmLines.map((line) => {
      const m = line.match(/^(\s+-\s+)(.+)$/);
      if (!m) return line;
      const val = m[2].trim().replace(/^["']|["']$/g, "");
      if (normalizeKey(val) === oldKey) return `${m[1]}${formatYamlString(newName)}`;
      return line;
    });

    const nextContent =
      updatedFm.length > 0 ? `---\n${updatedFm.join("\n")}\n---\n${updatedBody}` : updatedBody;
    await app.vault.modify(catFile, nextContent);
  }
  return newName;
}

export async function deleteShoppingStore(
  app: App,
  shoppingFolder: string,
  storeName: string
): Promise<{ movedItems: number; clearedDefaults: number }> {
  const cleanFolder = shoppingFolder.replace(/\/+$/, "");
  const storePath = `${cleanFolder}/${storeName}.md`;
  const storeFile = app.vault.getAbstractFileByPath(storePath);
  let movedItems = 0;
  let clearedDefaults = 0;

  if (storeFile instanceof TFile) {
    const content = await app.vault.read(storeFile);
    const items = parseStoreFile(content, storePath, storeName);
    for (const it of items) {
      if (!it.completed) {
        if (await addShoppingItem(app, shoppingFolder, it.title, UNASSIGNED_STORE)) movedItems++;
      }
    }
    await app.fileManager.trashFile(storeFile);
  }

  const catFile = app.vault.getAbstractFileByPath(`${cleanFolder}/${CATALOG_FILENAME}`);
  if (catFile instanceof TFile) {
    const content = await app.vault.read(catFile);
    const targetKey = normalizeKey(storeName);
    const { fmLines, body } = splitFrontmatterAndBody(content);
    const updatedBody = body
      .split(/\r?\n/)
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith("- ")) return line;
        const parts = splitCatalogLine(trimmed);
        if (!parts || !parts.store || normalizeKey(parts.store) !== targetKey) return line;
        clearedDefaults++;
        return catalogLineText(parts.title, null, parts.recurring, parts.restockDays);
      })
      .join("\n");

    const updatedFm = fmLines.filter((line) => {
      const m = line.match(/^\s+-\s+(.+)$/);
      if (!m) return true;
      const val = m[1].trim().replace(/^["']|["']$/g, "");
      return normalizeKey(val) !== targetKey;
    });

    const nextContent =
      updatedFm.length > 0 ? `---\n${updatedFm.join("\n")}\n---\n${updatedBody}` : updatedBody;
    await app.vault.modify(catFile, nextContent);
  }

  return { movedItems, clearedDefaults };
}

interface CatalogSection {
  name: string;
  headingLine: string;
  lines: string[];
}

function parseCatalogSections(body: string): { preamble: string[]; sections: CatalogSection[] } {
  const lines = body.split(/\r?\n/);
  const preamble: string[] = [];
  const sections: CatalogSection[] = [];
  let current: CatalogSection | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    const hm = trimmed.match(/^#{1,3}\s+(.+)$/);
    if (hm) {
      const heading = hm[1].trim();
      if (/^\\?_?catalog$/i.test(heading.replace(/\\/g, ""))) {
        if (!current) preamble.push(line);
        continue;
      }
      current = { name: heading, headingLine: line, lines: [] };
      sections.push(current);
      continue;
    }
    if (current) {
      current.lines.push(line);
    } else {
      preamble.push(line);
    }
  }
  return { preamble, sections };
}

function serializeCatalogSections(
  fmLines: string[],
  preamble: string[],
  sections: CatalogSection[]
): string {
  const out: string[] = [];
  if (fmLines.length > 0) {
    out.push("---", ...fmLines, "---");
  }
  const trimmedPreamble = [...preamble];
  while (trimmedPreamble.length > 0 && trimmedPreamble[trimmedPreamble.length - 1].trim() === "") {
    trimmedPreamble.pop();
  }
  if (trimmedPreamble.length > 0) {
    out.push(...trimmedPreamble, "");
  }
  sections.forEach((sec, idx) => {
    const bodyLines = [...sec.lines];
    while (bodyLines.length > 0 && bodyLines[bodyLines.length - 1].trim() === "") bodyLines.pop();
    out.push(sec.headingLine, ...bodyLines);
    if (idx < sections.length - 1) out.push("");
  });
  return out.join("\n").replace(/\n*$/, "\n");
}

export async function addCatalogAisle(
  app: App,
  shoppingFolder: string,
  rawName: string
): Promise<boolean> {
  const name = rawName.trim();
  if (!name) return false;
  const file = await ensureCatalogFile(app, shoppingFolder);
  const content = await app.vault.read(file);
  const { fmLines, body } = splitFrontmatterAndBody(content);
  const { preamble, sections } = parseCatalogSections(body);
  if (sections.some((s) => normalizeKey(s.name) === normalizeKey(name))) return false;
  sections.push({ name, headingLine: `## ${name}`, lines: [] });
  await app.vault.modify(file, serializeCatalogSections(fmLines, preamble, sections));
  return true;
}

export async function renameCatalogAisle(
  app: App,
  shoppingFolder: string,
  oldName: string,
  rawNewName: string
): Promise<boolean> {
  const newName = rawNewName.trim();
  if (!newName || normalizeKey(newName) === normalizeKey(oldName)) return false;
  const file = await ensureCatalogFile(app, shoppingFolder);
  const content = await app.vault.read(file);
  const { fmLines, body } = splitFrontmatterAndBody(content);
  const { preamble, sections } = parseCatalogSections(body);
  if (sections.some((s) => normalizeKey(s.name) === normalizeKey(newName))) return false;
  const sec = sections.find((s) => normalizeKey(s.name) === normalizeKey(oldName));
  if (!sec) return false;
  const hashes = sec.headingLine.match(/^(#{1,3})\s+/)?.[1] ?? "##";
  sec.name = newName;
  sec.headingLine = `${hashes} ${newName}`;
  await app.vault.modify(file, serializeCatalogSections(fmLines, preamble, sections));
  return true;
}

export async function reorderCatalogAisles(
  app: App,
  shoppingFolder: string,
  orderedAisles: string[]
): Promise<void> {
  const file = await ensureCatalogFile(app, shoppingFolder);
  const content = await app.vault.read(file);
  const { fmLines, body } = splitFrontmatterAndBody(content);
  const { preamble, sections } = parseCatalogSections(body);
  const byKey = new Map(sections.map((s) => [normalizeKey(s.name), s]));
  const next: CatalogSection[] = [];
  const used = new Set<string>();
  for (const name of orderedAisles) {
    const k = normalizeKey(name);
    const sec = byKey.get(k);
    if (sec && !used.has(k)) {
      next.push(sec);
      used.add(k);
    }
  }
  for (const sec of sections) {
    const k = normalizeKey(sec.name);
    if (!used.has(k)) next.push(sec);
  }
  await app.vault.modify(file, serializeCatalogSections(fmLines, preamble, next));
}

export async function deleteOrMergeCatalogAisle(
  app: App,
  shoppingFolder: string,
  aisleName: string,
  targetAisle: string | null
): Promise<number> {
  const file = await ensureCatalogFile(app, shoppingFolder);
  const content = await app.vault.read(file);
  const { fmLines, body } = splitFrontmatterAndBody(content);
  const { preamble, sections } = parseCatalogSections(body);
  const srcIdx = sections.findIndex((s) => normalizeKey(s.name) === normalizeKey(aisleName));
  if (srcIdx < 0) return 0;
  const src = sections[srcIdx];
  const itemLines = src.lines.filter((l) => l.trim().startsWith("- "));

  if (targetAisle) {
    const dest = sections.find((s) => normalizeKey(s.name) === normalizeKey(targetAisle));
    if (dest) {
      while (dest.lines.length > 0 && dest.lines[dest.lines.length - 1].trim() === "") {
        dest.lines.pop();
      }
      dest.lines.push(...itemLines);
    }
  }
  sections.splice(srcIdx, 1);
  await app.vault.modify(file, serializeCatalogSections(fmLines, preamble, sections));
  return itemLines.length;
}
