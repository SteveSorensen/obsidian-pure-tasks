import { App, setIcon } from "obsidian";
import {
  DEFAULT_POMODORO_SETTINGS,
  POMODORO_FACE_OPTIONS,
  PomodoroFaceId,
  PomodoroPhase,
  PomodoroSessionEntry,
  PureTask,
} from "./types";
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
      : Math.max(1, completedInCycle || cycleTotal);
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
  getTasks: () => PureTask[];
  onToggleTaskComplete: (task: PureTask) => Promise<void>;
  onOpenDashboard: () => void;
  onOpenSettings: () => void;
  onChangeFace?: (face: PomodoroFaceId) => void;
  onClose?: () => void;
}): () => void {
  const hostEl =
    (opts.triggerEl?.closest(".modal-container") as HTMLElement | null) ?? document.body;
  const pop = hostEl.createDiv({ cls: "pt-col-popover pt-pomo-popover" });
  pop.addEventListener("mousedown", (ev) => ev.stopPropagation());
  pop.addEventListener("click", (ev) => ev.stopPropagation());

  const rect = opts.triggerEl?.getBoundingClientRect();
  pop.setCssProps({
    "--pt-col-pop-left": `${Math.round(rect ? rect.left : opts.clientX)}px`,
    "--pt-col-pop-top": `${Math.round(rect ? rect.bottom + 8 : opts.clientY + 8)}px`,
  });

  let mode: "timer" | "tasks" = "timer";
  let taskFilter: "today" | "all" = "today";
  let searchQuery = "";
  let closed = false;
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
        cls: "pt-pomo-icon-btn",
        attr: { type: "button", title: "Pomodoro Settings", "aria-label": "Pomodoro Settings" },
      });
      setIcon(gearBtn, "settings");
      gearBtn.addEventListener("click", () => {
        cleanup();
        opts.onOpenSettings();
      });
    } else {
      // Focus Picker View inside Popover
      const head = pop.createDiv({ cls: "pt-pomo-pop-head" });
      const backBtn = head.createEl("button", {
        cls: "pt-pomo-icon-btn",
        attr: { type: "button", title: "Back to timer", "aria-label": "Back to timer" },
      });
      setIcon(backBtn, "arrow-left");
      backBtn.addEventListener("click", () => {
        mode = "timer";
        render();
      });

      const seg = head.createDiv({ cls: "pt-pomo-mini-seg" });
      const todayBtn = seg.createEl("button", {
        cls: `pt-pomo-mini-seg-btn ${taskFilter === "today" ? "is-active" : ""}`,
        text: "Today",
        attr: { type: "button" },
      });
      todayBtn.addEventListener("click", () => {
        taskFilter = "today";
        render();
      });
      const allBtn = seg.createEl("button", {
        cls: `pt-pomo-mini-seg-btn ${taskFilter === "all" ? "is-active" : ""}`,
        text: "All Open",
        attr: { type: "button" },
      });
      allBtn.addEventListener("click", () => {
        taskFilter = "all";
        render();
      });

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
