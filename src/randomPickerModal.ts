import { App, Modal, Notice, setIcon } from "obsidian";
import type PureTasksPlugin from "./main";
import {
  DEFAULT_DATE_COLORS,
  DEFAULT_PRIORITY_COLORS,
  PRIORITY_LABELS,
  PriorityLevel,
  PureProject,
  PureTask,
  STATUS_COLORS,
  WHEEL_PALETTES,
  WheelPaletteId,
} from "./types";
import { toggleTaskComplete } from "./parser";
import { parseDateISO, todayISO } from "./recurrence";

function formatHumanDate(iso: string): string {
  const today = todayISO();
  if (iso === today) return "Today";
  const tDate = parseDateISO(today);
  const d = parseDateISO(iso);
  const diffDays = Math.round((d.getTime() - tDate.getTime()) / 86400000);
  if (diffDays === 1) return "Tomorrow";
  if (diffDays === -1) return "Yesterday";
  if (diffDays > 1 && diffDays <= 6) {
    return ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][d.getDay()];
  }
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const sameYear = d.getFullYear() === tDate.getFullYear();
  return sameYear ? `${months[d.getMonth()]} ${d.getDate()}` : `${months[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

function truncateSliceLabel(title: string, maxLen = 17): string {
  const clean = title.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

function isLightHex(hex: string): boolean {
  const clean = hex.replace(/^#/, "");
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  const num = parseInt(full, 16);
  if (isNaN(num)) return true;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  // Perceived luminance
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.64;
}

const SVG_NS = "http://www.w3.org/2000/svg";

export interface RandomPickerCallbacks {
  tasks: PureTask[];
  projects: PureProject[];
  onOpenTask: (task: PureTask) => void;
  onRefresh: () => Promise<void>;
}

export class RandomTaskPickerModal extends Modal {
  private plugin: PureTasksPlugin;
  private cb: RandomPickerCallbacks;

  private selectedPriorities = new Set<PriorityLevel>(); // empty = All
  private excludedProjects = new Set<string>(); // empty = All projects included
  private todayOnly = false;
  private activeProjMenuCleanup: (() => void) | null = null;

  private wheelTasks: PureTask[] = [];
  private winner: PureTask | null = null;
  private lastWinnerId: string | null = null;
  private currentRotation = 0;
  private isSpinning = false;
  private spinTimer: number | null = null;

  private poolCountEl!: HTMLElement;
  private filtersEl!: HTMLElement;
  private wheelRotatorEl!: HTMLElement;
  private hubBtn!: HTMLElement;
  private resultWrapEl!: HTMLElement;

  constructor(app: App, plugin: PureTasksPlugin, cb: RandomPickerCallbacks) {
    super(app);
    this.plugin = plugin;
    this.cb = cb;
  }

  onOpen(): void {
    const { contentEl, modalEl } = this;
    modalEl.addClass("pt-picker-modal-shell");
    const pColors = this.plugin.settings.priorityColors || DEFAULT_PRIORITY_COLORS;
    const dColors = this.plugin.settings.dateColors || DEFAULT_DATE_COLORS;
    modalEl.setCssProps({
      "--pt-accent": "var(--interactive-accent)",
      "--pt-accent-soft": "color-mix(in srgb, var(--interactive-accent) 12%, transparent)",
      "--pt-prio-0": pColors[0] || DEFAULT_PRIORITY_COLORS[0],
      "--pt-prio-1": pColors[1] || DEFAULT_PRIORITY_COLORS[1],
      "--pt-prio-2": pColors[2] || DEFAULT_PRIORITY_COLORS[2],
      "--pt-prio-3": pColors[3] || DEFAULT_PRIORITY_COLORS[3],
      "--pt-prio-4": pColors[4] || DEFAULT_PRIORITY_COLORS[4],
      "--pt-date-overdue": dColors.overdue || DEFAULT_DATE_COLORS.overdue,
      "--pt-date-today": dColors.today || DEFAULT_DATE_COLORS.today,
      "--pt-date-upcoming": dColors.upcoming || DEFAULT_DATE_COLORS.upcoming,
    });

    contentEl.empty();
    const shell = contentEl.createDiv({ cls: "pt-picker" });

    // Top Header
    const head = shell.createDiv({ cls: "pt-picker-head" });
    const headLeft = head.createDiv({ cls: "pt-picker-head-left" });
    const diceIco = headLeft.createSpan({ cls: "pt-picker-head-ico" });
    setIcon(diceIco, "dices");
    headLeft.createEl("h3", { cls: "pt-picker-title", text: "Pick a Task" });
    this.poolCountEl = headLeft.createSpan({ cls: "pt-picker-pool-count" });

    // Filter Controls Tray
    this.filtersEl = shell.createDiv({ cls: "pt-picker-filters" });

    // Wheel Stage — Decide Now! style (large wheel, center collar pointer, chunky double-ring hub)
    const stage = shell.createDiv({ cls: "pt-picker-stage" });
    const wheelFrame = stage.createDiv({ cls: "pt-wheel-frame" });
    this.wheelRotatorEl = wheelFrame.createDiv({ cls: "pt-wheel-rotator" });

    // Decide Now! dark translucent center collar with upward 12-o'clock pointer notch
    const collarWrap = wheelFrame.createDiv({ cls: "pt-wheel-collar" });
    const collarSvg = document.createElementNS(SVG_NS, "svg");
    collarSvg.setAttribute("viewBox", "0 0 180 180");
    collarSvg.setAttribute("class", "pt-wheel-collar-svg");
    const collarRing = document.createElementNS(SVG_NS, "circle");
    collarRing.setAttribute("cx", "90");
    collarRing.setAttribute("cy", "90");
    collarRing.setAttribute("r", "64");
    collarRing.setAttribute("class", "pt-wheel-collar-shape");
    collarSvg.appendChild(collarRing);
    const collarNotch = document.createElementNS(SVG_NS, "path");
    collarNotch.setAttribute("d", "M 70 32 L 90 4 L 110 32 Z");
    collarNotch.setAttribute("class", "pt-wheel-collar-shape");
    collarSvg.appendChild(collarNotch);
    collarWrap.appendChild(collarSvg);

    this.hubBtn = wheelFrame.createDiv({
      cls: "pt-wheel-hub",
      attr: {
        role: "button",
        tabindex: "0",
        title: "Spin the wheel",
        "aria-label": "Spin the wheel",
      },
    });
    this.hubBtn.createDiv({ cls: "pt-wheel-hub-inner", text: "Spin" });
    this.hubBtn.addEventListener("click", () => this.spin());
    this.hubBtn.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        this.spin();
      }
    });

    this.resultWrapEl = shell.createDiv({ cls: "pt-picker-result-wrap" });

    this.renderFilters();
    this.rebuildWheelPreview();
    this.renderResult();
  }

  onClose(): void {
    this.closeProjMenu();
    if (this.spinTimer !== null) {
      window.clearTimeout(this.spinTimer);
      this.spinTimer = null;
    }
    this.contentEl.empty();
  }

  private closeProjMenu(): void {
    if (this.activeProjMenuCleanup) {
      this.activeProjMenuCleanup();
      this.activeProjMenuCleanup = null;
    }
  }

  private getActiveProjects(): PureProject[] {
    return this.cb.projects.filter((p) => p.openCount > 0);
  }

  private getPool(): PureTask[] {
    const today = todayISO();
    return this.cb.tasks.filter((t) => {
      if (t.isActiveChecklist) return false;
      const isClosed = t.completed || t.status === "Done" || t.status === "Canceled";
      if (isClosed) return false;
      if (this.selectedPriorities.size > 0 && !this.selectedPriorities.has(t.priority)) {
        return false;
      }
      if (this.excludedProjects.has(t.projectFolder)) {
        return false;
      }
      if (this.todayOnly && !(t.dueDate && t.dueDate <= today)) {
        return false;
      }
      return true;
    });
  }

  private renderFilters(): void {
    this.filtersEl.empty();

    // Row 1: Priority
    const prioRow = this.filtersEl.createDiv({ cls: "pt-picker-filter-row" });
    prioRow.createSpan({ cls: "pt-picker-filter-lbl", text: "Priority" });
    const prioPills = prioRow.createDiv({ cls: "pt-picker-pills" });

    const allPrioBtn = prioPills.createEl("button", {
      cls: `pt-picker-pill ${this.selectedPriorities.size === 0 ? "is-active" : ""}`,
      text: "All",
      attr: { type: "button" },
    });
    allPrioBtn.addEventListener("click", () => {
      if (this.isSpinning) return;
      this.selectedPriorities.clear();
      this.onFiltersChanged();
    });

    for (const lvl of [4, 3, 2, 1, 0] as PriorityLevel[]) {
      const active = this.selectedPriorities.has(lvl);
      const btn = prioPills.createEl("button", {
        cls: `pt-picker-pill pt-picker-prio-${lvl} ${active ? "is-active" : ""}`,
        text: PRIORITY_LABELS[lvl],
        attr: { type: "button" },
      });
      btn.addEventListener("click", () => {
        if (this.isSpinning) return;
        if (this.selectedPriorities.has(lvl)) this.selectedPriorities.delete(lvl);
        else this.selectedPriorities.add(lvl);
        this.onFiltersChanged();
      });
    }

    // Row 2: Projects multi-select dropdown
    const projRow = this.filtersEl.createDiv({ cls: "pt-picker-filter-row" });
    projRow.createSpan({ cls: "pt-picker-filter-lbl", text: "Projects" });
    const activeProjects = this.getActiveProjects();
    const includedProjects = activeProjects.filter((p) => !this.excludedProjects.has(p.folderPath));
    const projSummary =
      includedProjects.length === activeProjects.length
        ? "All"
        : includedProjects.length === 0
        ? "None"
        : includedProjects.length <= 2
        ? includedProjects.map((p) => p.name).join(", ")
        : `${includedProjects.length} of ${activeProjects.length}`;

    const projDropBtn = projRow.createEl("button", {
      cls: "pt-picker-dropdown-btn",
      attr: { type: "button", "aria-label": "Select projects" },
    });
    projDropBtn.createSpan({ cls: "pt-picker-dropdown-lbl", text: projSummary });
    const chev = projDropBtn.createSpan({ cls: "pt-picker-dropdown-chev" });
    setIcon(chev, "chevron-down");
    projDropBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (this.isSpinning) return;
      if (this.activeProjMenuCleanup) {
        this.closeProjMenu();
        return;
      }
      this.openProjectsDropdown(projDropBtn);
    });

    // Row 3: Quick scope toggle + Wheel Colors palette selector
    const scopeRow = this.filtersEl.createDiv({ cls: "pt-picker-filter-row" });
    scopeRow.createSpan({ cls: "pt-picker-filter-lbl", text: "Schedule" });
    const scopePills = scopeRow.createDiv({ cls: "pt-picker-pills" });
    const anyDateBtn = scopePills.createEl("button", {
      cls: `pt-picker-pill ${!this.todayOnly ? "is-active" : ""}`,
      text: "Any date",
      attr: { type: "button" },
    });
    anyDateBtn.addEventListener("click", () => {
      if (this.isSpinning || !this.todayOnly) return;
      this.todayOnly = false;
      this.onFiltersChanged();
    });
    const todayBtn = scopePills.createEl("button", {
      cls: `pt-picker-pill ${this.todayOnly ? "is-active" : ""}`,
      text: "Today & Overdue",
      attr: { type: "button" },
    });
    todayBtn.addEventListener("click", () => {
      if (this.isSpinning || this.todayOnly) return;
      this.todayOnly = true;
      this.onFiltersChanged();
    });

    const palWrap = scopeRow.createDiv({ cls: "pt-picker-palette-wrap" });
    const palIco = palWrap.createSpan({ cls: "pt-picker-palette-ico" });
    setIcon(palIco, "palette");
    const palSel = palWrap.createEl("select", {
      cls: "pt-picker-palette-sel",
      attr: { "aria-label": "Wheel color palette", title: "Wheel color palette" },
    });
    const currentPal: WheelPaletteId = this.plugin.settings.wheelPalette || "decide";
    const palOpts: Array<{ id: WheelPaletteId; label: string }> = [
      ...Object.entries(WHEEL_PALETTES).map(([id, p]) => ({
        id: id as WheelPaletteId,
        label: p.label,
      })),
      { id: "accent", label: "Obsidian Accent" },
    ];
    for (const opt of palOpts) {
      const o = palSel.createEl("option", { text: opt.label, attr: { value: opt.id } });
      if (opt.id === currentPal) o.selected = true;
    }
    palSel.addEventListener("change", () => {
      this.plugin.settings.wheelPalette = palSel.value as WheelPaletteId;
      void this.plugin.saveData(this.plugin.settings);
      this.renderWheelSvg();
    });
  }

  private openProjectsDropdown(triggerEl: HTMLElement): void {
    this.closeProjMenu();
    const rect = triggerEl.getBoundingClientRect();
    const pop = this.modalEl.createDiv({ cls: "pt-col-popover pt-proj-multi-pop" });
    const accent = this.plugin.settings.accentColor || "#3f4a5a";
    pop.setCssProps({
      "--pt-accent": accent,
      "--pt-col-pop-left": `${Math.round(rect.left)}px`,
      "--pt-col-pop-top": `${Math.round(rect.bottom + 6)}px`,
    });
    pop.addEventListener("mousedown", (ev) => ev.stopPropagation());
    pop.addEventListener("click", (ev) => ev.stopPropagation());

    const listEl = pop.createDiv({ cls: "pt-pp-list" });
    const activeProjects = this.getActiveProjects();

    const updateSummary = () => {
      const included = activeProjects.filter((p) => !this.excludedProjects.has(p.folderPath));
      const summary =
        included.length === activeProjects.length
          ? "All"
          : included.length === 0
          ? "None"
          : included.length <= 2
          ? included.map((p) => p.name).join(", ")
          : `${included.length} of ${activeProjects.length}`;
      const lbl = triggerEl.querySelector(".pt-picker-dropdown-lbl");
      if (lbl) lbl.setText(summary);
    };

    const renderMenu = () => {
      listEl.empty();
      const allChecked = activeProjects.every((p) => !this.excludedProjects.has(p.folderPath));

      // All row
      const allRow = listEl.createEl("button", {
        cls: `pt-col-pop-item pt-multi-row ${allChecked ? "is-checked" : ""}`,
        attr: { type: "button" },
      });
      const allBox = allRow.createSpan({ cls: `pt-multi-box ${allChecked ? "is-checked" : ""}` });
      if (allChecked) setIcon(allBox, "check");
      allRow.createSpan({ cls: "pt-col-pop-lbl pt-pp-proj-item", text: "All" });
      allRow.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (allChecked) {
          for (const p of activeProjects) this.excludedProjects.add(p.folderPath);
        } else {
          this.excludedProjects.clear();
        }
        this.winner = null;
        updateSummary();
        this.rebuildWheelPreview();
        this.renderResult();
        renderMenu();
      });

      listEl.createDiv({ cls: "pt-col-pop-sep" });

      for (const p of activeProjects) {
        const checked = !this.excludedProjects.has(p.folderPath);
        const row = listEl.createEl("button", {
          cls: `pt-col-pop-item pt-multi-row ${checked ? "is-checked" : ""}`,
          attr: { type: "button" },
        });
        const box = row.createSpan({ cls: `pt-multi-box ${checked ? "is-checked" : ""}` });
        if (checked) setIcon(box, "check");
        const ico = row.createSpan({ cls: "pt-col-pop-ico" });
        setIcon(ico, p.icon || (p.isInbox ? "inbox" : "hash"));
        row.createSpan({ cls: "pt-col-pop-lbl", text: p.name });
        row.createSpan({ cls: "pt-multi-count", text: String(p.openCount) });
        row.addEventListener("click", (ev) => {
          ev.stopPropagation();
          if (checked) this.excludedProjects.add(p.folderPath);
          else this.excludedProjects.delete(p.folderPath);
          this.winner = null;
          updateSummary();
          this.rebuildWheelPreview();
          this.renderResult();
          renderMenu();
        });
      }
    };

    renderMenu();

    const popRect = pop.getBoundingClientRect();
    const clampedLeft = Math.max(12, Math.min(popRect.left, window.innerWidth - popRect.width - 12));
    const clampedTop = Math.max(12, Math.min(popRect.top, window.innerHeight - popRect.height - 12));
    pop.setCssProps({
      "--pt-col-pop-left": `${Math.round(clampedLeft)}px`,
      "--pt-col-pop-top": `${Math.round(clampedTop)}px`,
    });

    const onOutside = (ev: MouseEvent) => {
      if (!pop.contains(ev.target as Node) && !triggerEl.contains(ev.target as Node)) {
        this.closeProjMenu();
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.stopPropagation();
        this.closeProjMenu();
      }
    };
    window.setTimeout(() => {
      document.addEventListener("mousedown", onOutside);
      document.addEventListener("keydown", onKey);
    }, 0);

    this.activeProjMenuCleanup = () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
      pop.remove();
    };
  }

  private onFiltersChanged(): void {
    this.winner = null;
    this.renderFilters();
    this.rebuildWheelPreview();
    this.renderResult();
  }

  private rebuildWheelPreview(forcedSlices?: PureTask[]): void {
    const pool = this.getPool();
    this.poolCountEl.setText(`${pool.length} ${pool.length === 1 ? "task" : "tasks"}`);
    this.hubBtn.toggleClass("is-disabled", pool.length === 0 || this.isSpinning);

    if (forcedSlices) {
      this.wheelTasks = forcedSlices;
    } else if (pool.length <= 10) {
      this.wheelTasks = [...pool];
    } else {
      // Sample 10 representative tasks for a clean, legible wheel
      const shuffled = [...pool].sort(() => Math.random() - 0.5);
      this.wheelTasks = shuffled.slice(0, 10);
    }

    this.renderWheelSvg();
  }

  private renderWheelSvg(): void {
    this.wheelRotatorEl.empty();
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 420 420");
    svg.setAttribute("class", "pt-wheel-svg");

    const cx = 210;
    const cy = 210;
    const r = 204;
    const count = this.wheelTasks.length;

    if (count === 0) {
      const circle = document.createElementNS(SVG_NS, "circle");
      circle.setAttribute("cx", String(cx));
      circle.setAttribute("cy", String(cy));
      circle.setAttribute("r", String(r));
      circle.setAttribute("class", "pt-wheel-empty-circle");
      svg.appendChild(circle);

      const txt = document.createElementNS(SVG_NS, "text");
      txt.setAttribute("x", String(cx));
      txt.setAttribute("y", String(cy - 96));
      txt.setAttribute("text-anchor", "middle");
      txt.setAttribute("class", "pt-wheel-empty-label");
      txt.textContent = "No matching tasks";
      svg.appendChild(txt);
      this.wheelRotatorEl.appendChild(svg);
      return;
    }

    const paletteId: WheelPaletteId = this.plugin.settings.wheelPalette || "decide";
    let palette: string[];
    if (paletteId === "accent") {
      const resolved = getComputedStyle(document.body).getPropertyValue("--interactive-accent").trim() || "#4f46e5";
      palette = [
        resolved,
        `color-mix(in srgb, ${resolved} 78%, #ffffff)`,
        `color-mix(in srgb, ${resolved} 84%, #000000)`,
        `color-mix(in srgb, ${resolved} 64%, #ffffff)`,
        `color-mix(in srgb, ${resolved} 72%, #000000)`,
        `color-mix(in srgb, ${resolved} 50%, #ffffff)`,
      ];
    } else {
      palette = (WHEEL_PALETTES[paletteId] ?? WHEEL_PALETTES.decide).colors;
    }

    if (count === 1) {
      const sliceColor = palette[0];
      const circle = document.createElementNS(SVG_NS, "circle");
      circle.setAttribute("cx", String(cx));
      circle.setAttribute("cy", String(cy));
      circle.setAttribute("r", String(r));
      circle.setAttribute("fill", sliceColor);
      circle.setAttribute("class", "pt-wheel-slice");
      svg.appendChild(circle);

      const label = document.createElementNS(SVG_NS, "text");
      label.setAttribute("x", String(cx));
      label.setAttribute("y", String(cy - 110));
      label.setAttribute("text-anchor", "middle");
      label.setAttribute("class", `pt-wheel-label ${isLightHex(sliceColor) ? "is-dark-ink" : "is-light-ink"}`);
      label.textContent = truncateSliceLabel(this.wheelTasks[0].title, 22);
      svg.appendChild(label);
      this.wheelRotatorEl.appendChild(svg);
      return;
    }

    const sliceDeg = 360 / count;
    for (let i = 0; i < count; i++) {
      // Slice 0 starts at -90deg (12 o'clock) going clockwise
      const startDeg = -90 + i * sliceDeg;
      const endDeg = startDeg + sliceDeg;
      const startRad = (startDeg * Math.PI) / 180;
      const endRad = (endDeg * Math.PI) / 180;

      const x1 = cx + r * Math.cos(startRad);
      const y1 = cy + r * Math.sin(startRad);
      const x2 = cx + r * Math.cos(endRad);
      const y2 = cy + r * Math.sin(endRad);
      const largeArc = sliceDeg > 180 ? 1 : 0;

      const sliceColor = palette[i % palette.length];
      const d = `M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", d);
      path.setAttribute("fill", sliceColor);
      path.setAttribute("class", "pt-wheel-slice");
      svg.appendChild(path);

      // Bold radial label centered cleanly between inner collar and outer rim
      const midDeg = startDeg + sliceDeg / 2;
      const text = document.createElementNS(SVG_NS, "text");
      text.setAttribute("x", String(cx + r - 20));
      text.setAttribute("y", String(cy));
      text.setAttribute("text-anchor", "end");
      text.setAttribute("dominant-baseline", "central");
      text.setAttribute("transform", `rotate(${midDeg.toFixed(2)} ${cx} ${cy})`);
      text.setAttribute("class", `pt-wheel-label ${isLightHex(sliceColor) ? "is-dark-ink" : "is-light-ink"}`);
      text.textContent = truncateSliceLabel(this.wheelTasks[i].title, count >= 9 ? 16 : 20);
      svg.appendChild(text);
    }

    this.wheelRotatorEl.appendChild(svg);
  }

  private spin(): void {
    if (this.isSpinning) return;
    const pool = this.getPool();
    if (pool.length === 0) return;

    // Pick a true random winner across the entire filtered pool (avoid immediate repeat if 2+ tasks)
    const candidates =
      pool.length > 1 && this.lastWinnerId
        ? pool.filter((t) => t.id !== this.lastWinnerId)
        : pool;
    const chosen = candidates[Math.floor(Math.random() * candidates.length)];
    this.lastWinnerId = chosen.id;

    // Ensure chosen is on the wheel slices
    let slices = [...this.wheelTasks];
    let winnerIdx = slices.findIndex((t) => t.id === chosen.id);
    if (winnerIdx === -1) {
      const others = pool.filter((t) => t.id !== chosen.id).sort(() => Math.random() - 0.5).slice(0, 9);
      slices = [chosen, ...others].sort(() => Math.random() - 0.5);
      winnerIdx = slices.findIndex((t) => t.id === chosen.id);
      this.rebuildWheelPreview(slices);
    }

    // Calculate target rotation so slice `winnerIdx` lands directly under the 12 o'clock pointer
    const count = slices.length;
    const sliceDeg = 360 / count;
    const sliceCenterFromTop = winnerIdx * sliceDeg + sliceDeg / 2;
    const jitter = (Math.random() - 0.5) * Math.min(sliceDeg * 0.45, 14);
    const desiredMod = (360 - ((sliceCenterFromTop + jitter) % 360) + 360) % 360;

    const currentMod = ((this.currentRotation % 360) + 360) % 360;
    const delta = (desiredMod - currentMod + 360) % 360;
    const extraSpins = 5 * 360;
    this.currentRotation += extraSpins + delta;

    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    this.isSpinning = true;
    this.winner = null;
    this.hubBtn.addClass("is-disabled");
    const hubInner = this.hubBtn.querySelector(".pt-wheel-hub-inner");
    if (hubInner) hubInner.setText("…");
    this.renderResult();

    this.wheelRotatorEl.toggleClass("is-spinning", !reducedMotion);
    this.wheelRotatorEl.setCssProps({ "--pt-wheel-deg": `${this.currentRotation.toFixed(2)}deg` });

    const finish = () => {
      this.isSpinning = false;
      this.winner = chosen;
      this.hubBtn.removeClass("is-disabled");
      if (hubInner) hubInner.setText("Spin");
      this.renderResult();
    };

    if (reducedMotion) {
      finish();
    } else {
      this.spinTimer = window.setTimeout(finish, 3150);
    }
  }

  private renderResult(): void {
    this.resultWrapEl.empty();

    if (this.isSpinning) {
      this.resultWrapEl.createDiv({ cls: "pt-picker-status", text: "Choosing your next task…" });
      return;
    }

    if (!this.winner) {
      const pool = this.getPool();
      this.resultWrapEl.createDiv({
        cls: "pt-picker-status",
        text:
          pool.length === 0
            ? "Adjust your filters above to include at least one open task."
            : "Press Spin to pick a task at random.",
      });
      return;
    }

    const task = this.winner;
    const today = todayISO();
    const card = this.resultWrapEl.createDiv({ cls: "pt-picker-result-card" });

    const cb = card.createEl("button", {
      cls: `pt-check pt-check-p${task.priority} ${task.completed ? "is-checked" : ""}`,
      attr: {
        type: "button",
        "aria-label": `Complete ${task.title}`,
        title: PRIORITY_LABELS[task.priority],
      },
    });
    cb.addEventListener("click", (e) => {
      e.stopPropagation();
      void (async () => {
        await toggleTaskComplete(this.app, task, this.plugin.settings.tasksFolder);
        if (!task.completed && task.recurrence) {
          new Notice(`Rescheduled "${task.title}" (${task.recurrence})`);
        }
        task.completed = !task.completed;
        task.status = task.completed ? "Done" : "Todo";
        await this.cb.onRefresh();
        this.rebuildWheelPreview();
        this.renderResult();
      })();
    });

    const info = card.createDiv({ cls: "pt-picker-result-info" });
    info.createDiv({
      cls: `pt-picker-result-title ${task.completed ? "is-done" : ""}`,
      text: task.title,
    });

    const meta = info.createDiv({ cls: "pt-picker-result-meta" });
    const prioSpan = meta.createSpan({
      cls: `pt-card-prop pt-prop-priority is-prio-${task.priority}`,
    });
    prioSpan.createSpan({ cls: "pt-card-prop-val", text: PRIORITY_LABELS[task.priority] });

    const stSpan = meta.createSpan({ cls: "pt-card-prop pt-prop-status" });
    stSpan.setCssProps({ "--pt-prop-color": STATUS_COLORS[task.status] });
    stSpan.createSpan({ cls: "pt-card-prop-val", text: task.status });

    if (task.dueDate) {
      const isOverdue = !task.completed && task.dueDate < today;
      const isToday = task.dueDate === today;
      const dateCls = isOverdue ? "pt-meta-overdue" : isToday ? "pt-meta-today" : "pt-meta-date";
      meta.createSpan({ cls: `pt-picker-result-date ${dateCls}`, text: formatHumanDate(task.dueDate) });
    }

    const loc = meta.createSpan({ cls: "pt-picker-result-loc" });
    const proj = this.cb.projects.find((p) => p.folderPath === task.projectFolder);
    const pIco = loc.createSpan({ cls: "pt-card-prop-ico" });
    setIcon(pIco, proj?.icon || (proj?.isInbox ? "inbox" : "hash"));
    loc.createSpan({ text: task.projectName });
    if (task.section) {
      const tIco = loc.createSpan({ cls: "pt-card-prop-ico" });
      setIcon(tIco, "layers");
      loc.createSpan({ text: task.section });
    }

    const openBtn = card.createEl("button", {
      cls: "pt-btn pt-picker-open-btn",
      text: "Open",
      attr: { type: "button", title: "Open task details" },
    });
    const openWinner = () => {
      this.close();
      this.cb.onOpenTask(task);
    };
    openBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openWinner();
    });
    card.addEventListener("click", openWinner);
  }
}
