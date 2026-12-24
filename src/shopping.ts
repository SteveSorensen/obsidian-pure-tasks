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
  daysSinceLast: number;
  purchaseCount: number;
  lastBought: string;
  urgency: number; // daysSinceLast / avgDays
}

export interface ShoppingData {
  stores: ShoppingStore[];
  catalog: CatalogItem[];
  departments: string[];
  history: ShoppingHistoryEntry[];
  dueSuggestions: RestockSuggestion[];
  totalOpen: number;
  totalCompleted: number;
}

const CHECKBOX_RE = /^\s*-\s+\[([ xX])\]\s+(.*)$/;
const CATALOG_ITEM_RE = /^\s*(?:-\s+(?:\[[ xX]\]\s+)?)?(.*?)(?:\s+@([^\s@][^@]*?))?\s*$/;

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
      currentDept = hMatch[1].trim();
      if (!departments.includes(currentDept)) departments.push(currentDept);
      continue;
    }

    if (!trimmed.startsWith("- ")) continue;
    const m = trimmed.match(CATALOG_ITEM_RE);
    if (!m) continue;
    const title = (m[1] || "").trim();
    if (!title) continue;
    const defaultStore = m[2] ? m[2].trim() : null;
    if (!departments.includes(currentDept)) departments.push(currentDept);
    items.push({
      title,
      department: currentDept,
      defaultStore,
      lineNumber: i,
    });
  }

  return { items, departments };
}

export function computeRestockSuggestions(
  history: ShoppingHistoryEntry[],
  catalog: CatalogItem[],
  openItemKeys: Set<string>,
  today: string = todayISO()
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
    const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
    // Deduplicate same-day purchases
    const uniqueDates: ShoppingHistoryEntry[] = [];
    for (const e of sorted) {
      if (uniqueDates.length === 0 || uniqueDates[uniqueDates.length - 1].date !== e.date) {
        uniqueDates.push(e);
      }
    }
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

    const avgDays = Math.max(2, Math.round(totalGap / gapCount));
    const latest = uniqueDates[uniqueDates.length - 1];
    const daysSinceLast = daysBetweenISO(latest.date, today);
    const urgency = daysSinceLast / avgDays;

    if (urgency >= 0.85) {
      const cat = catalogMap.get(key);
      suggestions.push({
        title: cat?.title || latest.item,
        store: cat?.defaultStore || latest.store || UNASSIGNED_STORE,
        department: cat?.department ?? null,
        avgDays,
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

  // Sort: Unassigned first (if present), then alphabetical stores
  stores.sort((a, b) => {
    if (a.isUnassigned && !b.isUnassigned) return -1;
    if (!a.isUnassigned && b.isUnassigned) return 1;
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
  const dueSuggestions = computeRestockSuggestions(history, catalog, openItemKeys);

  return {
    stores,
    catalog,
    departments,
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
  if (item.lineNumber < 0 || item.lineNumber >= lines.length) return;

  const line = lines[item.lineNumber];
  const m = line.match(CHECKBOX_RE);
  if (!m) return;

  const nextCompleted = !item.completed;
  lines[item.lineNumber] = `- [${nextCompleted ? "x" : " "}] ${m[2].trim()}`;
  await app.vault.modify(file, lines.join("\n"));

  if (nextCompleted) {
    await recordShoppingPurchase(app, tasksFolder, {
      date: todayISO(),
      item: item.title,
      store: item.store,
    });
  }
}

export async function removeShoppingItem(app: App, item: ShoppingItem): Promise<void> {
  const file = app.vault.getAbstractFileByPath(item.filePath);
  if (!(file instanceof TFile)) return;
  const content = await app.vault.read(file);
  const lines = content.split(/\r?\n/);
  if (item.lineNumber < 0 || item.lineNumber >= lines.length) return;
  lines.splice(item.lineNumber, 1);
  const next = lines.join("\n").replace(/\n{3,}/g, "\n\n");
  await app.vault.modify(file, next);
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
    const m = trimmed.match(CATALOG_ITEM_RE);
    if (!m) continue;
    if (normalizeKey(m[1] || "") === targetKey) {
      lines[i] = `- ${(m[1] || itemTitle).trim()}${suffix}`;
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
  defaultStore: string | null
): Promise<boolean> {
  const cleanTitle = title.trim();
  if (!cleanTitle) return false;
  const dept = department.trim() || "General";
  const cleanFolder = await ensureShoppingFolder(app, shoppingFolder);
  const catPath = `${cleanFolder}/${CATALOG_FILENAME}`;
  const suffix =
    defaultStore && normalizeKey(defaultStore) !== normalizeKey(UNASSIGNED_STORE)
      ? ` @${defaultStore.trim()}`
      : "";
  const newLine = `- ${cleanTitle}${suffix}`;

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
    const m = trimmed.match(CATALOG_ITEM_RE);
    if (m && normalizeKey(m[1] || "") === targetKey) return false;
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

export async function updateCatalogItem(
  app: App,
  shoppingFolder: string,
  original: CatalogItem,
  next: { title: string; department: string; defaultStore: string | null }
): Promise<void> {
  const cleanTitle = next.title.trim();
  const cleanDept = next.department.trim() || original.department || "General";
  if (!cleanTitle) return;

  const cleanFolder = shoppingFolder.replace(/\/+$/, "");
  const catPath = `${cleanFolder}/${CATALOG_FILENAME}`;
  const file = app.vault.getAbstractFileByPath(catPath);
  if (!(file instanceof TFile)) return;

  const suffix =
    next.defaultStore && normalizeKey(next.defaultStore) !== normalizeKey(UNASSIGNED_STORE)
      ? ` @${next.defaultStore.trim()}`
      : "";
  const updatedLine = `- ${cleanTitle}${suffix}`;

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
  await addCatalogItem(app, shoppingFolder, cleanTitle, cleanDept, next.defaultStore);
}
