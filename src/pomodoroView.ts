import { App, setIcon } from "obsidian";
import {
  DEFAULT_POMODORO_SETTINGS,
  POMODORO_FACE_OPTIONS,
  PRIORITY_LABELS,
  PickerPreferences,
  PomodoroFaceId,
  PomodoroPhase,
  PomodoroSessionEntry,
  PomodoroSettings,
  PriorityLevel,
  PureProject,
  PureTask,
  WheelPaletteId,
} from "./types";

const SVG_NS = "http://www.w3.org/2000/svg";

const POPOVER_WHEEL_THEMES: Array<{
  id: Exclude<WheelPaletteId, "accent">;
  label: string;
  colors: string[];
}> = [
  {
    id: "decide",
    label: "Color Wheel",
    colors: ["#0086c9", "#0055d4", "#7c2ae8", "#e6192e", "#f26419", "#65a30d"],
  },
  {
    id: "mono",
    label: "Monochrome",
    colors: ["#1f2937", "#374151", "#4b5563", "#6b7280", "#9ca3af", "#cbd5e1"],
  },
  {
    id: "pastel",
    label: "Pastel",
    colors: ["#5b7cfa", "#3aa675", "#e08a3c", "#8b6ce8", "#d95d67", "#3898b8"],
  },
  {
    id: "ocean",
    label: "Ocean",
    colors: ["#0972c8", "#0284c7", "#0d9488", "#2563eb", "#0891b2", "#4f46e5"],
  },
  {
    id: "sunset",
    label: "Sunset",
    colors: ["#dc2626", "#ea580c", "#d97706", "#e11d48", "#f59e0b", "#be123c"],
  },
];
import { addDays, formatDateISO, parseDateISO, todayISO } from "./recurrence";
import {
  formatPomodoroTime,
  PomodoroEngine,
  PomodoroSnapshot,
} from "./pomodoroEngine";

export interface PomodoroDashboardState {
  period: "7d" | "14d" | "30d" | "all";
  units: "intervals" | "hours";
}

export function createInitialPomodoroDashboardState(): PomodoroDashboardState {
  return {
    period: "14d",
    units: "intervals",
  };
}

interface DialHandles {
  root: HTMLElement;
  update: (snap: PomodoroSnapshot) => void;
}

function buildRingArcPath(
  cx: number,
  cy: number,
  r: number,
  progress: number,
  startOffsetRad = 0
): {
  d: string;
  endX: number;
  endY: number;
} {
  const clamped = Math.max(0.0001, Math.min(0.9999, progress));
  const startAngle = -Math.PI / 2 + startOffsetRad;
  const endAngle = startAngle + clamped * Math.PI * 2;
  const startX = cx + r * Math.cos(startAngle);
  const startY = cy + r * Math.sin(startAngle);
  const endX = cx + r * Math.cos(endAngle);
  const endY = cy + r * Math.sin(endAngle);
  const largeArc = clamped > 0.5 ? 1 : 0;
  return {
    d: `M ${startX.toFixed(2)} ${startY.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${endX.toFixed(2)} ${endY.toFixed(2)}`,
    endX,
    endY,
  };
}

function getCycleMeta(snap: PomodoroSnapshot): {
  cycleTotal: number;
  cycleIndex: number;
  completedInCycle: number;
  phaseLabel: string;
} {
  const cycleTotal = Math.max(1, snap.settings.intervalsBeforeLongBreak || 4);
  const completedInCycle = snap.completedWorkInCycle % cycleTotal;
  const cycleIndex =
    snap.phase === "work"
      ? Math.min(cycleTotal, completedInCycle + 1)
      : snap.phase === "longBreak"
      ? Math.max(1, completedInCycle || cycleTotal)
      : Math.max(1, completedInCycle || 1);
  const phaseLabel =
    snap.phase === "work"
      ? "Focus"
      : snap.phase === "shortBreak"
      ? "Short Break"
      : "Long Break";
  return { cycleTotal, cycleIndex, completedInCycle, phaseLabel };
}

function createPomodoroRing(
  parent: HTMLElement,
  engine: PomodoroEngine
): DialHandles {
  const size = 244;
  const cx = size / 2;
  const cy = size / 2;

  const root = parent.createDiv({ cls: "pt-pomo-ring-wrap" });
  const stageHost = root.createDiv({ cls: "pt-pomo-dial-host" });
  let renderedFace: PomodoroFaceId | null = null;
  let updateFaceDom: ((snap: PomodoroSnapshot) => void) | null = null;

  const mountFace = (face: PomodoroFaceId) => {
    renderedFace = face;
    stageHost.empty();
    root.removeClass(
      "face-concentric",
      "face-chronograph",
      "face-compass",
      "face-orbital",
      "face-halo"
    );
    root.addClass(`face-${face}`);

    const svg = stageHost.createSvg("svg", {
      cls: "pt-pomo-ring-svg",
      attr: {
        viewBox: `0 0 ${size} ${size}`,
        width: String(size),
        height: String(size),
      },
    });

    if (face === "concentric") {
      // Concentric Multi-Cycle Rings
      const rOuter = 112;
      const rMid = 99;
      const rInner = 86;

      for (const r of [rOuter, rMid, rInner]) {
        svg.createSvg("circle", {
          cls: "pt-pomo-con-track",
          attr: { cx: String(cx), cy: String(cy), r: String(r), fill: "none" },
        });
      }

      const outerArc = svg.createSvg("path", {
        cls: "pt-pomo-con-outer",
        attr: { d: "", fill: "none", "stroke-linecap": "round" },
      });
      const midArc = svg.createSvg("path", {
        cls: "pt-pomo-con-mid",
        attr: { d: "", fill: "none", "stroke-linecap": "round" },
      });
      const innerArc = svg.createSvg("path", {
        cls: "pt-pomo-con-inner",
        attr: { d: "", fill: "none", "stroke-linecap": "round" },
      });
      const dot = svg.createSvg("circle", {
        cls: "pt-pomo-con-dot",
        attr: { cx: String(cx), cy: String(cy - rInner), r: "4" },
      });

      const center = stageHost.createDiv({ cls: "pt-pomo-ring-center is-clickable" });
      center.addEventListener("click", (e) => {
        e.stopPropagation();
        engine.toggle();
      });
      const timeEl = center.createDiv({ cls: "pt-pomo-time pt-pomo-time-geo" });
      const subEl = center.createDiv({ cls: "pt-pomo-sub-meta" });
      const barsEl = center.createDiv({ cls: "pt-pomo-micro-bars" });

      updateFaceDom = (snap) => {
        const { cycleTotal, cycleIndex, completedInCycle, phaseLabel } = getCycleMeta(snap);
        const remainFrac = snap.totalSec > 0 ? snap.remainingSec / snap.totalSec : 1;
        const innerFrac = snap.status === "idle" ? 0.72 : Math.max(0.01, remainFrac);
        const cycleFrac = Math.max(
          0.12,
          (completedInCycle + (snap.phase === "work" ? 1 - remainFrac : 0)) / cycleTotal
        );
        const longFrac =
          snap.phase === "longBreak" ? Math.max(0.05, remainFrac) : Math.max(0.25, cycleFrac);

        outerArc.setAttr("d", buildRingArcPath(cx, cy, rOuter, longFrac).d);
        midArc.setAttr("d", buildRingArcPath(cx, cy, rMid, cycleFrac).d);
        const inner = buildRingArcPath(cx, cy, rInner, innerFrac);
        innerArc.setAttr("d", inner.d);
        dot.setAttr("cx", inner.endX.toFixed(2));
        dot.setAttr("cy", inner.endY.toFixed(2));

        timeEl.setText(formatPomodoroTime(snap.remainingSec));
        subEl.setText(`${phaseLabel} · ${cycleIndex} of ${cycleTotal}`);
        barsEl.empty();
        for (let i = 0; i < cycleTotal; i++) {
          const isDone = i < completedInCycle;
          const isCur = i === completedInCycle && snap.phase === "work";
          barsEl.createSpan({
            cls: `pt-pomo-micro-bar ${isDone ? "is-done" : isCur ? "is-current" : ""}`,
          });
        }
      };
    } else if (face === "chronograph") {
      // Segmented Radial Chronograph (60 radial ticks + active sector arc)
      const rOuter = 112;
      const rArc = 105;

      for (let i = 0; i < 60; i++) {
        const angle = -Math.PI / 2 + (i / 60) * Math.PI * 2;
        const isMajor = i % 5 === 0;
        const tickLen = isMajor ? 13 : 7;
        const x1 = cx + (rOuter - tickLen) * Math.cos(angle);
        const y1 = cy + (rOuter - tickLen) * Math.sin(angle);
        const x2 = cx + rOuter * Math.cos(angle);
        const y2 = cy + rOuter * Math.sin(angle);
        svg.createSvg("line", {
          cls: isMajor ? ["pt-pomo-chrono-tick", "is-major"] : "pt-pomo-chrono-tick",
          attr: {
            x1: x1.toFixed(2),
            y1: y1.toFixed(2),
            x2: x2.toFixed(2),
            y2: y2.toFixed(2),
          },
        });
      }

      const sectorArc = svg.createSvg("path", {
        cls: "pt-pomo-chrono-arc",
        attr: { d: "", fill: "none", "stroke-linecap": "butt" },
      });

      const center = stageHost.createDiv({ cls: "pt-pomo-ring-center is-clickable" });
      center.addEventListener("click", (e) => {
        e.stopPropagation();
        engine.toggle();
      });
      const timeEl = center.createDiv({ cls: "pt-pomo-time pt-pomo-time-geo" });
      const subEl = center.createDiv({ cls: "pt-pomo-sub-meta" });
      const dotsEl = center.createDiv({ cls: "pt-pomo-cycle-dots" });

      updateFaceDom = (snap) => {
        const { cycleTotal, cycleIndex, completedInCycle, phaseLabel } = getCycleMeta(snap);
        const sectorFrac =
          snap.totalSec <= 3600
            ? Math.max(0.008, Math.min(0.999, snap.remainingSec / 3600))
            : Math.max(0.008, snap.remainingSec / snap.totalSec);
        sectorArc.setAttr("d", buildRingArcPath(cx, cy, rArc, sectorFrac).d);

        timeEl.setText(formatPomodoroTime(snap.remainingSec));
        subEl.setText(`${phaseLabel} · ${cycleIndex} of ${cycleTotal}`);
        dotsEl.empty();
        for (let i = 0; i < cycleTotal; i++) {
          const isDone = i < completedInCycle;
          const isCur = i === completedInCycle && snap.phase === "work";
          dotsEl.createSpan({
            cls: `pt-pomo-cycle-dot ${isDone ? "is-done" : isCur ? "is-current" : ""}`,
          });
        }
      };
    } else if (face === "compass") {
      // Dual-Arc Compass Dial (Work vs. Rest split gauge)
      const rOuter = 110;
      const rInner = 97;

      svg.createSvg("circle", {
        cls: "pt-pomo-con-track",
        attr: { cx: String(cx), cy: String(cy), r: String(rOuter), fill: "none" },
      });
      svg.createSvg("circle", {
        cls: "pt-pomo-con-track",
        attr: { cx: String(cx), cy: String(cy), r: String(rInner), fill: "none" },
      });

      const workArc = svg.createSvg("path", {
        cls: "pt-pomo-compass-work",
        attr: { d: "", fill: "none", "stroke-linecap": "round" },
      });
      const breakArc = svg.createSvg("path", {
        cls: "pt-pomo-compass-break",
        attr: { d: "", fill: "none", "stroke-linecap": "round" },
      });

      const center = stageHost.createDiv({ cls: "pt-pomo-ring-center is-clickable" });
      center.addEventListener("click", (e) => {
        e.stopPropagation();
        engine.toggle();
      });
      const timeEl = center.createDiv({ cls: "pt-pomo-time pt-pomo-time-geo" });
      const subEl = center.createDiv({ cls: "pt-pomo-sub-meta" });
      const pipsEl = center.createDiv({ cls: "pt-pomo-micro-pips" });

      updateFaceDom = (snap) => {
        const { cycleTotal, cycleIndex, completedInCycle, phaseLabel } = getCycleMeta(snap);
        const remainFrac = snap.totalSec > 0 ? snap.remainingSec / snap.totalSec : 1;
        const workFrac = snap.phase === "work" ? Math.max(0.02, remainFrac) : 0.45;
        const breakRatio =
          snap.settings.shortBreakMinutes /
          Math.max(1, snap.settings.workMinutes + snap.settings.shortBreakMinutes);
        const breakFrac =
          snap.phase !== "work" ? Math.max(0.04, remainFrac) : Math.max(0.14, breakRatio);

        workArc.setAttr("d", buildRingArcPath(cx, cy, rOuter, workFrac).d);
        breakArc.setAttr("d", buildRingArcPath(cx, cy, rInner, breakFrac).d);

        timeEl.setText(formatPomodoroTime(snap.remainingSec));
        subEl.setText(`${phaseLabel} · ${cycleIndex} of ${cycleTotal}`);
        pipsEl.empty();
        for (let i = 0; i < cycleTotal; i++) {
          const isDone = i < completedInCycle;
          const isCur = i === completedInCycle && snap.phase === "work";
          pipsEl.createSpan({
            cls: `pt-pomo-micro-pip ${isDone ? "is-done" : isCur ? "is-current" : ""}`,
          });
        }
      };
    } else if (face === "orbital") {
      // Minimal Orbital Timer
      const rOrb = 108;

      svg.createSvg("circle", {
        cls: "pt-pomo-orbital-track",
        attr: { cx: String(cx), cy: String(cy), r: String(rOrb), fill: "none" },
      });
      const orbGlow = svg.createSvg("circle", {
        cls: "pt-pomo-orbital-glow",
        attr: { cx: String(cx), cy: String(cy - rOrb), r: "11" },
      });
      const orbDot = svg.createSvg("circle", {
        cls: "pt-pomo-orbital-dot",
        attr: { cx: String(cx), cy: String(cy - rOrb), r: "5" },
      });

      const center = stageHost.createDiv({ cls: "pt-pomo-ring-center is-clickable" });
      center.addEventListener("click", (e) => {
        e.stopPropagation();
        engine.toggle();
      });
      const topMeta = center.createDiv({ cls: "pt-pomo-orbital-meta" });
      const timeEl = center.createDiv({ cls: "pt-pomo-time pt-pomo-time-orbital" });
      const timeline = center.createDiv({ cls: "pt-pomo-orbital-timeline" });

      updateFaceDom = (snap) => {
        const { cycleTotal, cycleIndex, completedInCycle, phaseLabel } = getCycleMeta(snap);
        const elapsedFrac =
          snap.totalSec > 0 ? (snap.totalSec - snap.remainingSec) / snap.totalSec : 0;
        const pos = buildRingArcPath(cx, cy, rOrb, Math.max(0.0001, elapsedFrac));
        orbGlow.setAttr("cx", pos.endX.toFixed(2));
        orbGlow.setAttr("cy", pos.endY.toFixed(2));
        orbDot.setAttr("cx", pos.endX.toFixed(2));
        orbDot.setAttr("cy", pos.endY.toFixed(2));

        topMeta.empty();
        topMeta.createDiv({
          cls: "pt-pomo-orbital-count",
          text: `${String(cycleIndex).padStart(2, "0")} / ${String(cycleTotal).padStart(2, "0")}`,
        });
        topMeta.createDiv({ cls: "pt-pomo-sub-meta", text: phaseLabel });

        timeEl.setText(formatPomodoroTime(snap.remainingSec));

        timeline.empty();
        for (let i = 0; i < cycleTotal; i++) {
          const isDone = i < completedInCycle;
          const isCur = i === completedInCycle && snap.phase === "work";
          timeline.createSpan({
            cls: `pt-pomo-orbital-seg ${isDone ? "is-done" : isCur ? "is-current" : ""}`,
          });
        }
      };
    } else {
      // Halo Ring
      const r = 98;
      const haloR = r + 10;

      svg.createSvg("circle", {
        cls: "pt-pomo-ring-halo",
        attr: { cx: String(cx), cy: String(cy), r: String(haloR), fill: "none" },
      });
      svg.createSvg("circle", {
        cls: "pt-pomo-ring-track",
        attr: { cx: String(cx), cy: String(cy), r: String(r), fill: "none" },
      });
      const progressArc = svg.createSvg("path", {
        cls: "pt-pomo-ring-arc",
        attr: { d: "", fill: "none", "stroke-linecap": "round" },
      });
      const knobDot = svg.createSvg("circle", {
        cls: "pt-pomo-ring-knob",
        attr: { cx: String(cx), cy: String(cy - r), r: "7" },
      });

      const center = stageHost.createDiv({ cls: "pt-pomo-ring-center is-clickable" });
      center.addEventListener("click", (e) => {
        e.stopPropagation();
        engine.toggle();
      });
      const timeEl = center.createDiv({ cls: "pt-pomo-time", text: "25:00" });
      const subEl = center.createDiv({ cls: "pt-pomo-sub-meta" });

      updateFaceDom = (snap) => {
        const { cycleTotal, cycleIndex, phaseLabel } = getCycleMeta(snap);
        const elapsedFrac =
          snap.totalSec > 0 ? (snap.totalSec - snap.remainingSec) / snap.totalSec : 0;
        const visualProgress =
          snap.status === "idle" && elapsedFrac === 0 ? 0.9999 : Math.max(0.002, elapsedFrac);
        const arc = buildRingArcPath(cx, cy, r, visualProgress);
        progressArc.setAttr("d", arc.d);
        knobDot.setAttr("cx", arc.endX.toFixed(2));
        knobDot.setAttr("cy", arc.endY.toFixed(2));
        timeEl.setText(formatPomodoroTime(snap.remainingSec));
        subEl.setText(`${phaseLabel} · ${cycleIndex} of ${cycleTotal}`);
      };
    }
  };

  const update = (snap: PomodoroSnapshot) => {
    const face = snap.settings.timerFace || DEFAULT_POMODORO_SETTINGS.timerFace;
    if (face !== renderedFace) {
      mountFace(face);
    }
    root.toggleClass("is-break", snap.phase === "shortBreak");
    root.toggleClass("is-long-break", snap.phase === "longBreak");
    root.toggleClass("is-running", snap.status === "running");
    updateFaceDom?.(snap);
  };

  update(engine.getSnapshot());
  return { root, update };
}

function applyPomodoroColorVars(el: HTMLElement, snap: PomodoroSnapshot): void {
  const focusColor = snap.settings.focusColor || DEFAULT_POMODORO_SETTINGS.focusColor;
  const breakColor = snap.settings.breakColor || DEFAULT_POMODORO_SETTINGS.breakColor;
  const longBreakColor = snap.settings.longBreakColor || DEFAULT_POMODORO_SETTINGS.longBreakColor;
  const activeColor =
    snap.phase === "work"
      ? focusColor
      : snap.phase === "shortBreak"
      ? breakColor
      : longBreakColor;
  el.setCssProps({
    "--pt-pomo-focus": focusColor,
    "--pt-pomo-break": breakColor,
    "--pt-pomo-long-break": longBreakColor,
    "--pt-pomo-active": activeColor,
  });
}

function formatPrimaryButtonLabel(snap: PomodoroSnapshot): string {
  if (snap.status === "running") return "Pause";
  if (snap.status === "paused") return "Resume";
  return snap.phase === "work" ? "Start Focus" : "Start Break";
}

/**
 * Opens the floating Pomodoro modal/popover anchored near the toolbar or status bar trigger.
 */
export function openPomodoroPopover(opts: {
  app: App;
  engine: PomodoroEngine;
  triggerEl: HTMLElement | null;
  clientX: number;
  clientY: number;
  initialMode?: "timer" | "tasks";
  initialTaskFilter?: "today" | "all" | "random";
  getTasks: () => PureTask[];
  getProjects?: () => PureProject[];
  getWheelPalette?: () => WheelPaletteId;
  onChangeWheelPalette?: (palette: WheelPaletteId) => void;
  getPickerPrefs?: () => PickerPreferences | undefined;
  onSavePickerPrefs?: (prefs: PickerPreferences) => void;
  onOpenTask?: (task: PureTask) => void;
  onToggleTaskComplete: (task: PureTask) => Promise<void>;
  onOpenDashboard: () => void;
  onOpenSettings?: () => void;
  onUpdateSettings?: (patch: Partial<PomodoroSettings>) => void;
  onChangeFace?: (face: PomodoroFaceId) => void;
  onClose?: () => void;
}): () => void {
  const hostEl =
    (opts.triggerEl?.closest(".modal-container") as HTMLElement | null) ?? document.body;
  const pop = hostEl.createDiv({ cls: "pt-col-popover pt-pomo-popover" });
  pop.addEventListener("mousedown", (ev) => ev.stopPropagation());
  pop.addEventListener("click", (ev) => ev.stopPropagation());

  const rawRect = opts.triggerEl?.getBoundingClientRect();
  const rect = rawRect && (rawRect.width > 0 || rawRect.height > 0) ? rawRect : null;
  pop.setCssProps({
    "--pt-col-pop-left": `${Math.round(rect ? rect.left : opts.clientX)}px`,
    "--pt-col-pop-top": `${Math.round(rect ? rect.bottom + 8 : opts.clientY + 8)}px`,
  });

  let mode: "timer" | "tasks" = opts.initialMode ?? "timer";
  let settingsOpen = false;
  let settingsTab: "timers" | "theme" = "timers";
  let taskFilter: "today" | "all" | "random" = opts.initialTaskFilter ?? "today";
  let searchQuery = "";
  let closed = false;

  // Random Wheel Picker state inside the shared popover
  const initPrefs = opts.getPickerPrefs?.();
  const randPriorities = new Set<PriorityLevel>(initPrefs?.priorities ?? []);
  const randExcludedProjects = new Set<string>(initPrefs?.excludedProjects ?? []);
  let randTodayOnly = Boolean(initPrefs?.todayOnly);
  let randExcludeRecurring = Boolean(initPrefs?.excludeRecurring);
  let randSettingsOpen = false;
  let randSettingsTab: "filters" | "theme" = "filters";
  let randSpinning = false;
  let randRotation = 0;
  let randRafId: number | null = null;
  let randWinner: PureTask | null = null;
  let randLastWinnerId: string | null = null;

  const saveRandPrefs = () => {
    opts.onSavePickerPrefs?.({
      priorities: Array.from(randPriorities),
      excludedProjects: Array.from(randExcludedProjects),
      todayOnly: randTodayOnly,
      excludeRecurring: randExcludeRecurring,
    });
  };

  const getRandPool = (): PureTask[] => {
    const today = todayISO();
    return opts.getTasks().filter((t) => {
      if (t.completed || !t.isYamlNote) return false;
      if (randPriorities.size > 0 && !randPriorities.has(t.priority)) return false;
      if (randExcludedProjects.has(t.projectFolder)) return false;
      if (randTodayOnly && (!t.dueDate || t.dueDate > today)) return false;
      if (randExcludeRecurring && Boolean(t.recurrence)) return false;
      return true;
    });
  };

  const cancelRandSpin = () => {
    if (randRafId !== null) {
      window.cancelAnimationFrame(randRafId);
      randRafId = null;
    }
    randSpinning = false;
  };
  let activeRing: DialHandles | null = null;
  let activeHeaderTitle: HTMLElement | null = null;
  let activeCheckBtn: HTMLButtonElement | null = null;
  let activeGoalValueEl: HTMLElement | null = null;
  let activePrimaryBtn: HTMLButtonElement | null = null;
  let activePrimaryIco: HTMLElement | null = null;
  let activePrimaryText: HTMLElement | null = null;
  let activePhaseBtns: Partial<Record<PomodoroPhase, HTMLButtonElement>> = {};

  const clampPosition = () => {
    const popRect = pop.getBoundingClientRect();
    let left = rect
      ? rect.left + rect.width / 2 - popRect.width / 2
      : opts.clientX - popRect.width / 2;
    let top = rect ? rect.bottom + 8 : opts.clientY + 8;
    if (top + popRect.height > window.innerHeight - 12 && rect && rect.top > popRect.height + 16) {
      top = rect.top - popRect.height - 8;
    }
    left = Math.max(12, Math.min(left, window.innerWidth - popRect.width - 12));
    top = Math.max(12, Math.min(top, window.innerHeight - popRect.height - 12));
    pop.setCssProps({
      "--pt-col-pop-left": `${Math.round(left)}px`,
      "--pt-col-pop-top": `${Math.round(top)}px`,
    });
  };

  const render = () => {
    pop.empty();
    activeRing = null;
    activeHeaderTitle = null;
    activeCheckBtn = null;
    activeGoalValueEl = null;
    activePrimaryBtn = null;
    activePrimaryIco = null;
    activePrimaryText = null;
    activePhaseBtns = {};

    const snap = opts.engine.getSnapshot();
    applyPomodoroColorVars(pop, snap);
    pop.toggleClass("is-break", snap.phase === "shortBreak");
    pop.toggleClass("is-long-break", snap.phase === "longBreak");

    if (mode === "timer") {
      // Top header: optional task check-circle, focus title, task picker switcher
      const head = pop.createDiv({ cls: "pt-pomo-pop-head" });

      const checkBtn = head.createEl("button", {
        cls: `pt-pomo-check-btn ${snap.target.kind === "task" ? "" : "is-hidden"}`,
        attr: {
          type: "button",
          title: "Complete focused task",
          "aria-label": "Complete focused task",
        },
      });
      setIcon(checkBtn, "check");
      checkBtn.addEventListener("click", () => {
        void (async () => {
          const cur = opts.engine.getSnapshot();
          if (cur.target.kind !== "task") return;
          const targetId = cur.target.taskId;
          const t = opts.getTasks().find((x) => x.id === targetId);
          if (t) {
            await opts.onToggleTaskComplete(t);
            opts.engine.setTargetGeneral();
          }
        })();
      });
      activeCheckBtn = checkBtn;

      const titleBtn = head.createEl("button", {
        cls: "pt-pomo-pop-title",
        text: snap.target.kind === "task" ? snap.target.title : "Focus Session",
        attr: { type: "button", title: "Switch focus target" },
      });
      titleBtn.addEventListener("click", () => {
        mode = "tasks";
        render();
      });
      activeHeaderTitle = titleBtn;

      const switchBtn = head.createEl("button", {
        cls: "pt-pomo-icon-btn",
        attr: {
          type: "button",
          title: "Switch focus task",
          "aria-label": "Switch focus task",
        },
      });
      setIcon(switchBtn, "chevrons-up-down");
      switchBtn.addEventListener("click", () => {
        mode = "tasks";
        render();
      });

      // Phase segmented control
      const seg = pop.createDiv({ cls: "pt-pomo-phase-seg" });
      const phases: Array<{ id: PomodoroPhase; label: string }> = [
        { id: "work", label: "Focus" },
        { id: "shortBreak", label: "Short Break" },
        { id: "longBreak", label: "Long Break" },
      ];
      for (const ph of phases) {
        const b = seg.createEl("button", {
          cls: `pt-pomo-phase-btn ${snap.phase === ph.id ? "is-active" : ""}`,
          text: ph.label,
          attr: { type: "button" },
        });
        b.addEventListener("click", () => {
          opts.engine.setPhase(ph.id);
        });
        activePhaseBtns[ph.id] = b;
      }

      // Full-proportion Circular Dial (uncompressed, no floating X)
      const stage = pop.createDiv({ cls: "pt-pomo-pop-stage" });
      activeRing = createPomodoroRing(stage, opts.engine);

      // Clean transport controls below dial: Reset | Start/Pause | Skip
      const controls = pop.createDiv({ cls: "pt-pomo-pop-controls" });

      const resetBtn = controls.createEl("button", {
        cls: "pt-pomo-icon-btn pt-pomo-ctrl-icon",
        attr: { type: "button", title: "Reset interval", "aria-label": "Reset interval" },
      });
      setIcon(resetBtn, "rotate-ccw");
      resetBtn.addEventListener("click", () => {
        opts.engine.reset();
      });

      const primaryBtn = controls.createEl("button", {
        cls: "pt-pomo-primary-btn",
        attr: { type: "button" },
      });
      const primaryIco = primaryBtn.createSpan({ cls: "pt-pomo-primary-ico" });
      setIcon(primaryIco, snap.status === "running" ? "pause" : "play");
      const primaryTxt = primaryBtn.createSpan({ text: formatPrimaryButtonLabel(snap) });
      primaryBtn.addEventListener("click", () => {
        opts.engine.toggle();
      });
      activePrimaryBtn = primaryBtn;
      activePrimaryIco = primaryIco;
      activePrimaryText = primaryTxt;

      const skipBtn = controls.createEl("button", {
        cls: "pt-pomo-icon-btn pt-pomo-ctrl-icon",
        attr: { type: "button", title: "Skip interval", "aria-label": "Skip interval" },
      });
      setIcon(skipBtn, "skip-forward");
      skipBtn.addEventListener("click", () => {
        opts.engine.skip();
      });

      // Footer: Tasks list icon | Today 3/10 | Face switcher (clock-fading) / Dashboard / Settings
      const foot = pop.createDiv({ cls: "pt-pomo-pop-foot" });

      const listBtn = foot.createEl("button", {
        cls: "pt-pomo-icon-btn",
        attr: { type: "button", title: "Pick a focus task", "aria-label": "Pick a focus task" },
      });
      setIcon(listBtn, "list-checks");
      listBtn.addEventListener("click", () => {
        mode = "tasks";
        render();
      });

      const goalWrap = foot.createEl("button", {
        cls: "pt-pomo-goal-btn",
        attr: { type: "button", title: "View Focus analytics on Dashboard" },
      });
      goalWrap.createSpan({ cls: "pt-pomo-goal-lbl", text: "Today" });
      activeGoalValueEl = goalWrap.createSpan({
        cls: "pt-pomo-goal-val",
        text: `${snap.todayWorkCount}/${snap.dailyGoal}`,
      });
      goalWrap.addEventListener("click", () => {
        cleanup();
        opts.onOpenDashboard();
      });

      const rightActs = foot.createDiv({ cls: "pt-pomo-pop-foot-acts" });
      if (opts.onChangeFace) {
        const faceBtn = rightActs.createEl("button", {
          cls: "pt-pomo-icon-btn",
          attr: { type: "button", title: "Switch timer face", "aria-label": "Switch timer face" },
        });
        setIcon(faceBtn, "clock-fading");
        faceBtn.addEventListener("click", () => {
          const curFace =
            opts.engine.getSnapshot().settings.timerFace || DEFAULT_POMODORO_SETTINGS.timerFace;
          const idx = POMODORO_FACE_OPTIONS.findIndex((f) => f.id === curFace);
          const next = POMODORO_FACE_OPTIONS[(idx + 1) % POMODORO_FACE_OPTIONS.length];
          opts.onChangeFace?.(next.id);
        });
      }

      const dashBtn = rightActs.createEl("button", {
        cls: "pt-pomo-icon-btn",
        attr: {
          type: "button",
          title: "View Focus analytics on Dashboard",
          "aria-label": "View Focus analytics on Dashboard",
        },
      });
      setIcon(dashBtn, "bar-chart-2");
      dashBtn.addEventListener("click", () => {
        cleanup();
        opts.onOpenDashboard();
      });

      const gearBtn = rightActs.createEl("button", {
        cls: `pt-pomo-icon-btn ${settingsOpen ? "is-active" : ""}`,
        attr: { type: "button", title: "Pomodoro Settings", "aria-label": "Pomodoro Settings" },
      });
      setIcon(gearBtn, "settings");
      gearBtn.addEventListener("click", () => {
        if (!opts.onUpdateSettings && opts.onOpenSettings) {
          cleanup();
          opts.onOpenSettings();
          return;
        }
        settingsOpen = !settingsOpen;
        render();
      });

      if (settingsOpen && opts.onUpdateSettings) {
        const drawer = pop.createDiv({ cls: "pt-pomo-settings-drawer" });
        const tabBar = drawer.createDiv({ cls: "pt-pomo-phase-seg pt-pomo-set-tabs" });
        const tabs: Array<{ id: "timers" | "theme"; label: string }> = [
          { id: "timers", label: "Timers" },
          { id: "theme", label: "Theme" },
        ];
        for (const tab of tabs) {
          const tb = tabBar.createEl("button", {
            cls: `pt-pomo-phase-btn ${settingsTab === tab.id ? "is-active" : ""}`,
            text: tab.label,
            attr: { type: "button" },
          });
          tb.addEventListener("click", () => {
            if (settingsTab === tab.id) return;
            settingsTab = tab.id;
            render();
          });
        }

        const curSettings = opts.engine.getSnapshot().settings;
        const updatePatch = (patch: Partial<PomodoroSettings>, rerender = false) => {
          opts.onUpdateSettings?.(patch);
          if (rerender) render();
        };

        if (settingsTab === "timers") {
          const list = drawer.createDiv({ cls: "pt-pomo-set-list" });
          const addStepper = (
            label: string,
            key: keyof Pick<
              PomodoroSettings,
              "workMinutes" | "shortBreakMinutes" | "longBreakMinutes" | "intervalsBeforeLongBreak" | "dailyGoal"
            >,
            min: number,
            max: number,
            step: number,
            suffix: string
          ) => {
            const row = list.createDiv({ cls: "pt-pomo-set-row" });
            row.createSpan({ cls: "pt-pomo-set-lbl", text: label });
            const stepper = row.createDiv({ cls: "pt-pomo-stepper" });
            let val = curSettings[key];

            const decBtn = stepper.createEl("button", {
              cls: "pt-pomo-step-btn",
              attr: { type: "button", "aria-label": `Decrease ${label}` },
            });
            setIcon(decBtn, "minus");

            const valWrap = stepper.createDiv({ cls: "pt-pomo-step-val-wrap" });
            const numInput = valWrap.createEl("input", {
              cls: "pt-pomo-step-input",
              attr: {
                type: "number",
                inputmode: "numeric",
                min: String(min),
                max: String(max),
                value: String(val),
                "aria-label": label,
              },
            });
            if (suffix) {
              valWrap.createSpan({ cls: "pt-pomo-step-unit", text: suffix });
            }

            const incBtn = stepper.createEl("button", {
              cls: "pt-pomo-step-btn",
              attr: { type: "button", "aria-label": `Increase ${label}` },
            });
            setIcon(incBtn, "plus");

            const commit = (next: number) => {
              const clamped = Math.max(min, Math.min(max, Math.round(next)));
              val = clamped;
              numInput.value = String(clamped);
              const patch: Partial<PomodoroSettings> = {};
              patch[key] = clamped;
              updatePatch(patch);
            };

            decBtn.addEventListener("click", () => commit(val - step));
            incBtn.addEventListener("click", () => commit(val + step));
            numInput.addEventListener("change", () => {
              const parsed = Number(numInput.value);
              if (Number.isFinite(parsed)) commit(parsed);
              else numInput.value = String(val);
            });
          };

          addStepper("Focus", "workMinutes", 1, 180, 5, "m");
          addStepper("Short Break", "shortBreakMinutes", 1, 60, 1, "m");
          addStepper("Long Break", "longBreakMinutes", 1, 90, 5, "m");
          addStepper("Long Break After", "intervalsBeforeLongBreak", 1, 12, 1, "×");
          addStepper("Daily Goal", "dailyGoal", 1, 40, 1, "");

          list.createDiv({ cls: "pt-pomo-set-divider" });

          const addToggle = (
            label: string,
            key: keyof Pick<PomodoroSettings, "autoStartBreak" | "autoStartWork" | "soundEnabled">
          ) => {
            const row = list.createDiv({ cls: "pt-pomo-set-row" });
            row.createSpan({ cls: "pt-pomo-set-lbl", text: label });
            let checked = Boolean(curSettings[key]);
            const tog = row.createEl("button", {
              cls: `pt-pomo-toggle ${checked ? "is-on" : ""}`,
              attr: {
                type: "button",
                role: "switch",
                "aria-checked": checked ? "true" : "false",
                "aria-label": label,
              },
            });
            tog.createSpan({ cls: "pt-pomo-toggle-knob" });
            tog.addEventListener("click", () => {
              checked = !checked;
              tog.toggleClass("is-on", checked);
              tog.setAttr("aria-checked", checked ? "true" : "false");
              const patch: Partial<PomodoroSettings> = {};
              patch[key] = checked;
              updatePatch(patch);
            });
          };

          addToggle("Auto-start Breaks", "autoStartBreak");
          addToggle("Auto-start Focus", "autoStartWork");
          addToggle("Completion Chime", "soundEnabled");
        } else {
          const themeWrap = drawer.createDiv({ cls: "pt-pomo-set-list" });
          themeWrap.createDiv({ cls: "pt-pomo-set-section-lbl", text: "Timer Face" });
          const faceGrid = themeWrap.createDiv({ cls: "pt-pomo-face-grid" });
          const curFace = curSettings.timerFace || DEFAULT_POMODORO_SETTINGS.timerFace;
          for (const f of POMODORO_FACE_OPTIONS) {
            const chip = faceGrid.createEl("button", {
              cls: `pt-pomo-face-chip ${curFace === f.id ? "is-active" : ""}`,
              text: f.label,
              attr: { type: "button" },
            });
            chip.addEventListener("click", () => {
              if (curFace === f.id) return;
              updatePatch({ timerFace: f.id }, true);
            });
          }

          const colorHead = themeWrap.createDiv({ cls: "pt-pomo-color-head" });
          colorHead.createSpan({ cls: "pt-pomo-set-section-lbl", text: "Colors" });
          const resetColorsBtn = colorHead.createEl("button", {
            cls: "pt-pomo-reset-link",
            text: "Reset",
            attr: { type: "button", title: "Reset timer colors to defaults" },
          });
          resetColorsBtn.addEventListener("click", () => {
            updatePatch(
              {
                focusColor: DEFAULT_POMODORO_SETTINGS.focusColor,
                breakColor: DEFAULT_POMODORO_SETTINGS.breakColor,
                longBreakColor: DEFAULT_POMODORO_SETTINGS.longBreakColor,
              },
              true
            );
          });

          const addColorRow = (
            label: string,
            key: keyof Pick<PomodoroSettings, "focusColor" | "breakColor" | "longBreakColor">,
            fallback: string
          ) => {
            const row = themeWrap.createDiv({ cls: "pt-pomo-set-row" });
            row.createSpan({ cls: "pt-pomo-set-lbl", text: label });
            const col = curSettings[key] || fallback;
            const swatch = row.createDiv({ cls: "pt-pomo-color-swatch" });
            swatch.setCssStyles({ backgroundColor: col });
            const picker = swatch.createEl("input", {
              cls: "pt-color-overlay-input",
              attr: {
                type: "color",
                value: /^#[0-9a-f]{6}$/i.test(col) ? col : fallback,
                "aria-label": `Change ${label}`,
              },
            });
            picker.addEventListener("input", () => {
              swatch.setCssStyles({ backgroundColor: picker.value });
              const patch: Partial<PomodoroSettings> = {};
              patch[key] = picker.value;
              updatePatch(patch);
            });
          };

          addColorRow("Focus", "focusColor", DEFAULT_POMODORO_SETTINGS.focusColor);
          addColorRow("Short Break & Reports", "breakColor", DEFAULT_POMODORO_SETTINGS.breakColor);
          addColorRow("Long Break", "longBreakColor", DEFAULT_POMODORO_SETTINGS.longBreakColor);
        }
      }
    } else {
      // Focus Picker View inside Popover (Today | All Open | Random)
      const head = pop.createDiv({ cls: "pt-pomo-pop-head" });
      const backBtn = head.createEl("button", {
        cls: "pt-pomo-icon-btn",
        attr: { type: "button", title: "Back to timer", "aria-label": "Back to timer" },
      });
      setIcon(backBtn, "arrow-left");
      backBtn.addEventListener("click", () => {
        cancelRandSpin();
        mode = "timer";
        render();
      });

      const seg = head.createDiv({ cls: "pt-pomo-mini-seg" });
      const segItems: Array<{ id: "today" | "all" | "random"; label: string }> = [
        { id: "today", label: "Today" },
        { id: "all", label: "All Open" },
        { id: "random", label: "Random" },
      ];
      for (const s of segItems) {
        const btn = seg.createEl("button", {
          cls: `pt-pomo-mini-seg-btn ${taskFilter === s.id ? "is-active" : ""}`,
          text: s.label,
          attr: { type: "button" },
        });
        btn.addEventListener("click", () => {
          if (taskFilter === s.id) return;
          cancelRandSpin();
          taskFilter = s.id;
          render();
        });
      }

      if (taskFilter === "random") {
        const pool = getRandPool();
        if (randWinner && !pool.some((t) => t.id === randWinner?.id)) {
          randWinner = null;
        }

        const paletteId = opts.getWheelPalette?.() || "decide";
        const activeTheme =
          POPOVER_WHEEL_THEMES.find((t) => t.id === paletteId) ?? POPOVER_WHEEL_THEMES[0];
        const wheelColors = activeTheme.colors;

        const stage = pop.createDiv({ cls: "pt-pomo-rand-stage" });
        const frame = stage.createDiv({ cls: "pt-pomo-rand-frame" });
        const rotator = frame.createDiv({ cls: "pt-pomo-rand-rotator" });
        rotator.setCssStyles({ transform: `rotate(${randRotation}deg)` });

        const svg = document.createElementNS(SVG_NS, "svg");
        svg.setAttribute("viewBox", "0 0 240 240");
        svg.setAttribute("class", "pt-pomo-rand-svg");
        const cx = 120;
        const cy = 120;
        const r = 114;
        if (pool.length === 0) {
          const emptyC = document.createElementNS(SVG_NS, "circle");
          emptyC.setAttribute("cx", String(cx));
          emptyC.setAttribute("cy", String(cy));
          emptyC.setAttribute("r", String(r));
          emptyC.setAttribute("class", "pt-wheel-empty-circle");
          svg.appendChild(emptyC);
        } else {
          const sliceCount = wheelColors.length;
          const sliceDeg = 360 / sliceCount;
          for (let i = 0; i < sliceCount; i++) {
            const startRad = ((-90 + i * sliceDeg) * Math.PI) / 180;
            const endRad = ((-90 + (i + 1) * sliceDeg) * Math.PI) / 180;
            const x1 = cx + r * Math.cos(startRad);
            const y1 = cy + r * Math.sin(startRad);
            const x2 = cx + r * Math.cos(endRad);
            const y2 = cy + r * Math.sin(endRad);
            const d = `M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
            const path = document.createElementNS(SVG_NS, "path");
            path.setAttribute("d", d);
            path.setAttribute("fill", wheelColors[i]);
            path.setAttribute("class", "pt-wheel-slice");
            svg.appendChild(path);
          }
        }
        rotator.appendChild(svg);

        const collarWrap = frame.createDiv({ cls: "pt-pomo-rand-collar" });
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

        const resultWrap = pop.createDiv({ cls: "pt-pomo-rand-result" });

        const renderRandResult = () => {
          resultWrap.empty();
          if (randSpinning) {
            resultWrap.createDiv({ cls: "pt-pomo-rand-hint", text: "Spinning..." });
            return;
          }
          if (!randWinner) {
            resultWrap.createDiv({
              cls: "pt-pomo-rand-hint",
              text: pool.length === 0 ? "No matching tasks." : "Tap Spin to pick a task at random.",
            });
            return;
          }
          const winnerTask = randWinner;
          const card = resultWrap.createDiv({ cls: "pt-pomo-rand-winner" });
          const info = card.createDiv({ cls: "pt-pomo-rand-winner-info" });
          info.createDiv({ cls: "pt-pomo-rand-winner-title", text: winnerTask.title });
          if (winnerTask.projectName) {
            info.createDiv({ cls: "pt-pomo-rand-winner-sub", text: winnerTask.projectName });
          }
          const acts = card.createDiv({ cls: "pt-pomo-rand-winner-acts" });
          const focusBtn = acts.createEl("button", {
            cls: "pt-pomo-rand-focus-btn",
            text: "Focus",
            attr: { type: "button", title: "Focus on this task" },
          });
          focusBtn.addEventListener("click", () => {
            opts.engine.setTargetTask(winnerTask);
            mode = "timer";
            render();
          });
          if (opts.onOpenTask) {
            const openBtn = acts.createEl("button", {
              cls: "pt-pomo-icon-btn",
              attr: { type: "button", title: "Open task", "aria-label": "Open task" },
            });
            setIcon(openBtn, "external-link");
            openBtn.addEventListener("click", () => {
              cleanup();
              opts.onOpenTask?.(winnerTask);
            });
          }
        };

        const doSpin = () => {
          if (randSpinning || pool.length === 0) return;
          randSpinning = true;
          randWinner = null;
          renderRandResult();
          const candidates =
            pool.length > 1 && randLastWinnerId
              ? pool.filter((t) => t.id !== randLastWinnerId)
              : pool;
          const picked = candidates[Math.floor(Math.random() * candidates.length)];
          const targetSlice = Math.floor(Math.random() * wheelColors.length);
          const sliceDeg = 360 / wheelColors.length;
          const sliceCenter = targetSlice * sliceDeg + sliceDeg / 2;
          const desiredMod = (360 - sliceCenter) % 360;
          const currentMod = ((randRotation % 360) + 360) % 360;
          let delta = desiredMod - currentMod;
          if (delta <= 0) delta += 360;
          const fullSpins = 4 + Math.floor(Math.random() * 2);
          const startRot = randRotation;
          const endRot = startRot + fullSpins * 360 + delta;
          const duration = 2200;
          const startTime = performance.now();
          const tick = (now: number) => {
            if (closed) return;
            const t = Math.min(1, (now - startTime) / duration);
            const eased = 1 - Math.pow(1 - t, 3);
            randRotation = startRot + (endRot - startRot) * eased;
            rotator.setCssStyles({ transform: `rotate(${randRotation}deg)` });
            if (t < 1) {
              randRafId = window.requestAnimationFrame(tick);
            } else {
              randRafId = null;
              randSpinning = false;
              randWinner = picked;
              randLastWinnerId = picked.id;
              renderRandResult();
            }
          };
          randRafId = window.requestAnimationFrame(tick);
        };

        const hubBtn = frame.createEl("button", {
          cls: "pt-pomo-rand-hub",
          text: "Spin",
          attr: { type: "button", title: "Spin the wheel", "aria-label": "Spin the wheel" },
        });
        hubBtn.addEventListener("click", () => doSpin());

        renderRandResult();

        // Footer matching Focus Session: pool count + Gear icon for slide-out drawer
        const hasActiveFilters =
          randPriorities.size > 0 ||
          randExcludedProjects.size > 0 ||
          randTodayOnly ||
          randExcludeRecurring;
        const foot = pop.createDiv({ cls: "pt-pomo-pop-foot" });
        foot.createSpan({
          cls: "pt-pomo-goal-lbl",
          text: hasActiveFilters
            ? `Filtered · ${pool.length} ${pool.length === 1 ? "task" : "tasks"}`
            : `${pool.length} ${pool.length === 1 ? "task" : "tasks"}`,
        });
        const gearBtn = foot.createEl("button", {
          cls: `pt-pomo-icon-btn ${randSettingsOpen ? "is-active" : ""}`,
          attr: { type: "button", title: "Picker Settings", "aria-label": "Picker Settings" },
        });
        setIcon(gearBtn, "settings");
        gearBtn.addEventListener("click", () => {
          randSettingsOpen = !randSettingsOpen;
          render();
        });

        if (randSettingsOpen) {
          const drawer = pop.createDiv({ cls: "pt-pomo-settings-drawer" });
          const tabBar = drawer.createDiv({ cls: "pt-pomo-phase-seg pt-pomo-set-tabs" });
          const tabs: Array<{ id: "filters" | "theme"; label: string }> = [
            { id: "filters", label: "Filters" },
            { id: "theme", label: "Theme" },
          ];
          for (const tab of tabs) {
            const tb = tabBar.createEl("button", {
              cls: `pt-pomo-phase-btn ${randSettingsTab === tab.id ? "is-active" : ""}`,
              text: tab.label,
              attr: { type: "button" },
            });
            tb.addEventListener("click", () => {
              if (randSettingsTab === tab.id) return;
              randSettingsTab = tab.id;
              render();
            });
          }

          if (randSettingsTab === "filters") {
            const fWrap = drawer.createDiv({ cls: "pt-pomo-set-list" });
            fWrap.createDiv({ cls: "pt-pomo-set-section-lbl", text: "Priority" });
            const prioRow = fWrap.createDiv({ cls: "pt-pomo-rand-pills" });
            const allPrio = prioRow.createEl("button", {
              cls: `pt-pomo-rand-pill ${randPriorities.size === 0 ? "is-active" : ""}`,
              text: "All",
              attr: { type: "button" },
            });
            allPrio.addEventListener("click", () => {
              randPriorities.clear();
              saveRandPrefs();
              render();
            });
            for (const lvl of [4, 3, 2, 1, 0] as PriorityLevel[]) {
              const b = prioRow.createEl("button", {
                cls: `pt-pomo-rand-pill ${randPriorities.has(lvl) ? "is-active" : ""}`,
                text: PRIORITY_LABELS[lvl],
                attr: { type: "button" },
              });
              b.addEventListener("click", () => {
                if (randPriorities.has(lvl)) randPriorities.delete(lvl);
                else randPriorities.add(lvl);
                saveRandPrefs();
                render();
              });
            }

            fWrap.createDiv({ cls: "pt-pomo-set-section-lbl", text: "Schedule" });
            const schedRow = fWrap.createDiv({ cls: "pt-pomo-rand-pills" });
            const anyBtn = schedRow.createEl("button", {
              cls: `pt-pomo-rand-pill ${!randTodayOnly ? "is-active" : ""}`,
              text: "Any Date",
              attr: { type: "button" },
            });
            anyBtn.addEventListener("click", () => {
              if (!randTodayOnly) return;
              randTodayOnly = false;
              saveRandPrefs();
              render();
            });
            const tdBtn = schedRow.createEl("button", {
              cls: `pt-pomo-rand-pill ${randTodayOnly ? "is-active" : ""}`,
              text: "Today & Overdue",
              attr: { type: "button" },
            });
            tdBtn.addEventListener("click", () => {
              if (randTodayOnly) return;
              randTodayOnly = true;
              saveRandPrefs();
              render();
            });
            const recBtn = schedRow.createEl("button", {
              cls: `pt-pomo-rand-pill ${randExcludeRecurring ? "is-active" : ""}`,
              text: "Exclude Recurring",
              attr: { type: "button" },
            });
            recBtn.addEventListener("click", () => {
              randExcludeRecurring = !randExcludeRecurring;
              saveRandPrefs();
              render();
            });

            const activeProjects = (opts.getProjects?.() || []).filter((p) => p.openCount > 0);
            if (activeProjects.length > 0) {
              fWrap.createDiv({ cls: "pt-pomo-set-section-lbl", text: "Projects" });
              const projRow = fWrap.createDiv({ cls: "pt-pomo-rand-pills" });
              const allProj = projRow.createEl("button", {
                cls: `pt-pomo-rand-pill ${randExcludedProjects.size === 0 ? "is-active" : ""}`,
                text: "All",
                attr: { type: "button" },
              });
              allProj.addEventListener("click", () => {
                randExcludedProjects.clear();
                saveRandPrefs();
                render();
              });
              for (const proj of activeProjects) {
                const included = !randExcludedProjects.has(proj.folderPath);
                const pb = projRow.createEl("button", {
                  cls: `pt-pomo-rand-pill ${included && randExcludedProjects.size > 0 ? "is-active" : ""}`,
                  text: proj.name,
                  attr: { type: "button" },
                });
                pb.addEventListener("click", () => {
                  if (randExcludedProjects.size === 0) {
                    for (const p of activeProjects) {
                      if (p.folderPath !== proj.folderPath) randExcludedProjects.add(p.folderPath);
                    }
                  } else if (randExcludedProjects.has(proj.folderPath)) {
                    randExcludedProjects.delete(proj.folderPath);
                  } else {
                    randExcludedProjects.add(proj.folderPath);
                  }
                  saveRandPrefs();
                  render();
                });
              }
            }
          } else {
            const tWrap = drawer.createDiv({ cls: "pt-pomo-set-list" });
            tWrap.createDiv({ cls: "pt-pomo-set-section-lbl", text: "Wheel Theme" });
            const tGrid = tWrap.createDiv({ cls: "pt-pomo-face-grid" });
            for (const theme of POPOVER_WHEEL_THEMES) {
              const chip = tGrid.createEl("button", {
                cls: `pt-pomo-face-chip pt-pomo-rand-theme-chip ${paletteId === theme.id ? "is-active" : ""}`,
                attr: { type: "button" },
              });
              const dots = chip.createSpan({ cls: "pt-picker-theme-dots" });
              for (const col of theme.colors.slice(0, 4)) {
                const dot = dots.createSpan({ cls: "pt-picker-theme-dot" });
                dot.setCssStyles({ backgroundColor: col });
              }
              chip.createSpan({ text: theme.label });
              chip.addEventListener("click", () => {
                if (paletteId === theme.id) return;
                opts.onChangeWheelPalette?.(theme.id);
                render();
              });
            }
          }
        }
      } else {
        const searchWrap = pop.createDiv({ cls: "pt-pomo-search-wrap" });
        const sIco = searchWrap.createSpan({ cls: "pt-pomo-search-ico" });
        setIcon(sIco, "search");
        const searchInput = searchWrap.createEl("input", {
          cls: "pt-pomo-search-input",
          attr: { type: "text", placeholder: "Search tasks...", value: searchQuery },
        });

        const listEl = pop.createDiv({ cls: "pt-pomo-task-list" });
        const renderTaskList = () => {
        listEl.empty();
        const curSnap = opts.engine.getSnapshot();

        // Pinned General Focus option
        const genRow = listEl.createDiv({
          cls: `pt-pomo-task-row is-general ${curSnap.target.kind === "general" ? "is-active" : ""}`,
        });
        const genIco = genRow.createSpan({ cls: "pt-pomo-task-gen-ico" });
        setIcon(genIco, "sparkles");
        genRow.createSpan({ cls: "pt-pomo-task-title", text: "General Focus Session" });
        const genPlay = genRow.createEl("button", {
          cls: "pt-pomo-task-play",
          attr: { type: "button", title: "Focus across all tasks" },
        });
        setIcon(genPlay, "play");
        const pickGeneral = () => {
          opts.engine.setTargetGeneral();
          mode = "timer";
          render();
        };
        genRow.addEventListener("click", pickGeneral);
        genPlay.addEventListener("click", (e) => {
          e.stopPropagation();
          pickGeneral();
        });

        const today = todayISO();
        const q = searchQuery.trim().toLowerCase();
        const openTasks = opts.getTasks().filter((t) => {
          if (t.completed || t.status === "Done" || t.status === "Canceled" || t.isActiveChecklist) {
            return false;
          }
          if (taskFilter === "today" && (!t.dueDate || t.dueDate > today)) return false;
          if (q && !t.title.toLowerCase().includes(q) && !t.projectName.toLowerCase().includes(q)) {
            return false;
          }
          return true;
        });

        for (const t of openTasks.slice(0, 40)) {
          const isPinned = curSnap.target.kind === "task" && curSnap.target.taskId === t.id;
          const row = listEl.createDiv({
            cls: `pt-pomo-task-row ${isPinned ? "is-active" : ""}`,
          });
          const cb = row.createEl("button", {
            cls: "pt-pomo-task-cb",
            attr: { type: "button", title: "Complete task", "aria-label": `Complete ${t.title}` },
          });
          cb.addEventListener("click", (e) => {
            e.stopPropagation();
            void (async () => {
              await opts.onToggleTaskComplete(t);
              renderTaskList();
            })();
          });

          const info = row.createDiv({ cls: "pt-pomo-task-info" });
          info.createDiv({ cls: "pt-pomo-task-title", text: t.title });
          if (t.projectName) {
            info.createDiv({ cls: "pt-pomo-task-sub", text: t.projectName });
          }

          const play = row.createEl("button", {
            cls: "pt-pomo-task-play",
            attr: { type: "button", title: `Focus on ${t.title}` },
          });
          setIcon(play, "play");

          const pickTask = () => {
            opts.engine.setTargetTask(t);
            mode = "timer";
            render();
          };
          row.addEventListener("click", pickTask);
          play.addEventListener("click", (e) => {
            e.stopPropagation();
            opts.engine.setTargetTask(t);
            if (opts.engine.getSnapshot().status !== "running") {
              opts.engine.start();
            }
            mode = "timer";
            render();
          });
        }

        if (openTasks.length === 0) {
          listEl.createDiv({
            cls: "pt-pomo-empty",
            text: taskFilter === "today" ? "No open tasks due today." : "No matching open tasks.",
          });
        }
      };

      searchInput.addEventListener("input", () => {
          searchQuery = searchInput.value;
          renderTaskList();
        });
        renderTaskList();
        window.setTimeout(() => searchInput.focus(), 10);
      }
    }

    window.requestAnimationFrame(clampPosition);
  };

  const unsubscribe = opts.engine.subscribe((snap) => {
    if (closed) return;
    applyPomodoroColorVars(pop, snap);
    pop.toggleClass("is-break", snap.phase === "shortBreak");
    pop.toggleClass("is-long-break", snap.phase === "longBreak");
    if (mode === "timer") {
      activeRing?.update(snap);
      if (activeHeaderTitle) {
        activeHeaderTitle.setText(snap.target.kind === "task" ? snap.target.title : "Focus Session");
      }
      if (activeCheckBtn) {
        activeCheckBtn.toggleClass("is-hidden", snap.target.kind !== "task");
      }
      if (activeGoalValueEl) {
        activeGoalValueEl.setText(`${snap.todayWorkCount}/${snap.dailyGoal}`);
      }
      if (activePrimaryBtn && activePrimaryIco && activePrimaryText) {
        activePrimaryIco.empty();
        setIcon(activePrimaryIco, snap.status === "running" ? "pause" : "play");
        activePrimaryText.setText(formatPrimaryButtonLabel(snap));
      }
      for (const ph of ["work", "shortBreak", "longBreak"] as PomodoroPhase[]) {
        activePhaseBtns[ph]?.toggleClass("is-active", snap.phase === ph);
      }
    }
  });

  const onOutside = (ev: MouseEvent) => {
    const target = ev.target as HTMLElement | null;
    if (target && (pop.contains(target) || (opts.triggerEl && opts.triggerEl.contains(target)))) {
      return;
    }
    cleanup();
  };

  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      cleanup();
    }
  };

  const cleanup = () => {
    if (closed) return;
    closed = true;
    cancelRandSpin();
    unsubscribe();
    document.removeEventListener("mousedown", onOutside);
    document.removeEventListener("keydown", onKey);
    pop.remove();
    opts.onClose?.();
  };

  document.addEventListener("mousedown", onOutside);
  document.addEventListener("keydown", onKey);
  render();
  return cleanup;
}

/**
 * Renders the Pomodoro / Focus analytics tiles inside the main Dashboard view,
 * styled identically to the existing Dashboard KPI cards, bar charts, and breakdown tiles.
 */
export function renderDashboardPomodoroTiles(opts: {
  parent: HTMLElement;
  log: PomodoroSessionEntry[];
  engine: PomodoroEngine;
  state: PomodoroDashboardState;
  onRerender: () => void;
  onOpenTimer: (triggerEl: HTMLElement, clientX: number, clientY: number) => void;
}): HTMLElement {
  const { parent, log, engine, state, onRerender, onOpenTimer } = opts;
  const snap = engine.getSnapshot();
  const dailyGoal = snap.dailyGoal;
  const workMinutes = snap.settings.workMinutes || DEFAULT_POMODORO_SETTINGS.workMinutes;

  const today = todayISO();
  const todayDate = parseDateISO(today);
  const periodDays =
    state.period === "7d" ? 7 : state.period === "14d" ? 14 : state.period === "30d" ? 30 : 30;
  const startDate =
    state.period === "all" ? "" : formatDateISO(addDays(todayDate, -(periodDays - 1)));

  const inRange = log.filter((e) => !startDate || e.date >= startDate);
  const workDone = inRange.filter((e) => e.phase === "work" && !e.skipped);
  const workSkipped = inRange.filter((e) => e.phase === "work" && e.skipped);
  const totalSec = workDone.reduce((sum, e) => sum + e.durationSec, 0);
  const totalHours = Math.floor(totalSec / 3600);
  const totalMins = Math.floor((totalSec % 3600) / 60);

  const workByDay = new Map<string, number>();
  const secByDay = new Map<string, number>();
  for (const e of workDone) {
    workByDay.set(e.date, (workByDay.get(e.date) ?? 0) + 1);
    secByDay.set(e.date, (secByDay.get(e.date) ?? 0) + e.durationSec);
  }
  const activeDays = workByDay.size;
  const hitDays = Array.from(workByDay.values()).filter((c) => c >= dailyGoal).length;
  const goalRate = activeDays > 0 ? Math.round((hitDays / activeDays) * 100) : 0;

  const section = parent.createDiv({ cls: "pt-dash-focus-section" });

  // Section header matching Dashboard typography + segmented controls
  const secHead = section.createDiv({ cls: "pt-dash-section-head" });
  secHead.createEl("h3", { cls: "pt-dash-section-title", text: "Focus & Pomodoro" });

  const secControls = secHead.createDiv({ cls: "pt-dash-section-controls" });
  const unitTabs = secControls.createDiv({ cls: "pt-cal-subtabs" });
  const unitOpts: Array<{ key: PomodoroDashboardState["units"]; label: string }> = [
    { key: "intervals", label: "Intervals" },
    { key: "hours", label: "Hours" },
  ];
  for (const u of unitOpts) {
    const btn = unitTabs.createEl("button", {
      cls: `pt-cal-subtab ${state.units === u.key ? "is-active" : ""}`,
      text: u.label,
      attr: { type: "button" },
    });
    btn.addEventListener("click", () => {
      state.units = u.key;
      onRerender();
    });
  }

  const periodTabs = secControls.createDiv({ cls: "pt-cal-subtabs" });
  const periodOpts: Array<{ key: PomodoroDashboardState["period"]; label: string }> = [
    { key: "7d", label: "7d" },
    { key: "14d", label: "14d" },
    { key: "30d", label: "30d" },
    { key: "all", label: "All" },
  ];
  for (const p of periodOpts) {
    const btn = periodTabs.createEl("button", {
      cls: `pt-cal-subtab ${state.period === p.key ? "is-active" : ""}`,
      text: p.label,
      attr: { type: "button" },
    });
    btn.addEventListener("click", () => {
      state.period = p.key;
      onRerender();
    });
  }

  // Tile Set 1: Focus KPI Strip (matches top .pt-dash-kpis)
  const kpiGrid = section.createDiv({ cls: "pt-dash-kpis" });

  const todayCard = kpiGrid.createDiv({
    cls: "pt-dash-kpi is-clickable",
    attr: { role: "button", tabindex: "0", title: "Open Pomodoro Timer" },
  });
  todayCard.createDiv({
    cls: "pt-dash-kpi-val",
    text: `${snap.todayWorkCount}/${dailyGoal}`,
  });
  todayCard.createDiv({ cls: "pt-dash-kpi-lbl", text: "Today's Goal" });
  todayCard.addEventListener("click", (e) => {
    e.stopPropagation();
    onOpenTimer(todayCard, e.clientX, e.clientY);
  });
  todayCard.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const r = todayCard.getBoundingClientRect();
      onOpenTimer(todayCard, r.left + r.width / 2, r.bottom);
    }
  });

  const staticKpis: Array<{ label: string; value: string }> = [
    { label: "Focus Intervals", value: String(workDone.length) },
    { label: "Focus Time", value: `${totalHours}h ${String(totalMins).padStart(2, "0")}m` },
    { label: "Goal Hit Rate", value: `${goalRate}%` },
    { label: "Skipped", value: String(workSkipped.length) },
  ];
  for (const k of staticKpis) {
    const card = kpiGrid.createDiv({ cls: "pt-dash-kpi" });
    card.createDiv({ cls: "pt-dash-kpi-val", text: k.value });
    card.createDiv({ cls: "pt-dash-kpi-lbl", text: k.label });
  }

  // Tile Set 2: Focus Over Time (matches "Completions Over Time" bar tile)
  const chartCard = section.createDiv({ cls: "pt-dash-card" });
  const chartHead = chartCard.createDiv({ cls: "pt-dash-card-head" });
  chartHead.createSpan({ cls: "pt-dash-card-title", text: "Focus Over Time" });
  const goalHours = Math.round(((dailyGoal * workMinutes) / 60) * 10) / 10;
  chartHead.createSpan({
    cls: "pt-dash-card-sub",
    text:
      state.units === "intervals"
        ? `Daily goal: ${dailyGoal} intervals`
        : `Daily goal: ${goalHours}h`,
  });

  const daysCount = state.period === "all" ? 14 : periodDays;
  const bars: Array<{ label: string; displayVal: string; val: number; title: string }> = [];
  for (let i = daysCount - 1; i >= 0; i--) {
    const d = addDays(todayDate, -i);
    const iso = formatDateISO(d);
    const val =
      state.units === "intervals"
        ? workByDay.get(iso) ?? 0
        : Math.round(((secByDay.get(iso) ?? 0) / 3600) * 10) / 10;
    const displayVal =
      val > 0 ? (state.units === "intervals" ? String(val) : `${val}h`) : "";
    bars.push({
      label: `${d.getMonth() + 1}/${d.getDate()}`,
      displayVal,
      val,
      title:
        state.units === "intervals"
          ? `${iso}: ${val} ${val === 1 ? "interval" : "intervals"}`
          : `${iso}: ${val} hrs`,
    });
  }

  const goalTarget = state.units === "intervals" ? dailyGoal : goalHours;
  const maxBar = Math.max(goalTarget, ...bars.map((b) => b.val), 1);
  const labelEvery = bars.length > 16 ? Math.ceil(bars.length / 10) : 1;

  const barWrap = chartCard.createDiv({ cls: "pt-dash-bars-wrap" });
  const barChart = barWrap.createDiv({ cls: "pt-dash-bars" });
  bars.forEach((b, idx) => {
    const col = barChart.createDiv({ cls: "pt-dash-bar-col", attr: { title: b.title } });
    col.createDiv({ cls: "pt-dash-bar-num", text: b.displayVal });
    const track = col.createDiv({ cls: "pt-dash-bar-track" });
    const fill = track.createDiv({ cls: "pt-dash-bar-fill" });
    const pct = b.val > 0 ? Math.max(4, Math.round((b.val / maxBar) * 100)) : 0;
    fill.setCssProps({ height: `${pct}%` });
    const showLbl = idx % labelEvery === 0 || idx === bars.length - 1;
    col.createDiv({ cls: "pt-dash-bar-lbl", text: showLbl ? b.label : "" });
  });

  // Tile Set 3: 2-Column Split (matches "Completed by Project" & "Completed by Priority")
  const split = section.createDiv({ cls: "pt-dash-split" });

  // Focus by Project
  const projCard = split.createDiv({ cls: "pt-dash-card" });
  projCard.createDiv({ cls: "pt-dash-card-title", text: "Focus by Project" });
  const projTotals = new Map<string, number>();
  for (const e of workDone) {
    const key = e.projectName || "General Focus";
    const inc = state.units === "intervals" ? 1 : e.durationSec / 3600;
    projTotals.set(key, (projTotals.get(key) ?? 0) + inc);
  }
  const sortedProjs = Array.from(projTotals.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8);
  if (sortedProjs.length === 0) {
    projCard.createDiv({
      cls: "pt-fl-empty",
      text: "Complete a focus interval to see project breakdown.",
    });
  } else {
    const maxP = Math.max(0.01, sortedProjs[0][1]);
    const listEl = projCard.createDiv({ cls: "pt-dash-break-list" });
    for (const [name, rawVal] of sortedProjs) {
      const row = listEl.createDiv({ cls: "pt-dash-break-row" });
      const top = row.createDiv({ cls: "pt-dash-break-top" });
      top.createSpan({ text: name });
      top.createSpan({
        cls: "pt-dash-break-cnt",
        text: state.units === "intervals" ? String(rawVal) : `${rawVal.toFixed(1)}h`,
      });
      const bar = row.createDiv({ cls: "pt-dash-break-track" });
      const fill = bar.createDiv({ cls: "pt-dash-break-fill" });
      fill.setCssProps({ width: `${Math.max(4, Math.round((rawVal / maxP) * 100))}%` });
    }
  }

  // Focus by Tag
  const tagCard = split.createDiv({ cls: "pt-dash-card" });
  tagCard.createDiv({ cls: "pt-dash-card-title", text: "Focus by Tag" });
  const tagTotals = new Map<string, number>();
  for (const e of workDone) {
    const inc = state.units === "intervals" ? 1 : e.durationSec / 3600;
    if (e.tags && e.tags.length > 0) {
      for (const tg of e.tags) {
        tagTotals.set(`#${tg}`, (tagTotals.get(`#${tg}`) ?? 0) + inc);
      }
    } else {
      tagTotals.set("Untagged", (tagTotals.get("Untagged") ?? 0) + inc);
    }
  }
  const sortedTags = Array.from(tagTotals.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8);
  if (sortedTags.length === 0) {
    tagCard.createDiv({
      cls: "pt-fl-empty",
      text: "Complete a focus interval to see tag breakdown.",
    });
  } else {
    const maxT = Math.max(0.01, sortedTags[0][1]);
    const listEl = tagCard.createDiv({ cls: "pt-dash-break-list" });
    for (const [name, rawVal] of sortedTags) {
      const row = listEl.createDiv({ cls: "pt-dash-break-row" });
      const top = row.createDiv({ cls: "pt-dash-break-top" });
      top.createSpan({ text: name });
      top.createSpan({
        cls: "pt-dash-break-cnt",
        text: state.units === "intervals" ? String(rawVal) : `${rawVal.toFixed(1)}h`,
      });
      const bar = row.createDiv({ cls: "pt-dash-break-track" });
      const fill = bar.createDiv({ cls: "pt-dash-break-fill" });
      fill.setCssProps({ width: `${Math.max(4, Math.round((rawVal / maxT) * 100))}%` });
    }
  }

  return section;
}
