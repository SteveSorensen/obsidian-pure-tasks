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

export interface PomodoroWorkspaceState {
  tab: "focus" | "reports";
  queueFilter: "today" | "all";
  queueSearch: string;
  reportPeriod: "today" | "7d" | "14d" | "30d" | "all";
  reportUnits: "intervals" | "hours";
  reportChart: "bar" | "breakdown";
  reportProject: string; // "" = all, "__general__" = General Focus
  reportTags: Set<string> | null; // null = all selected
}

export function createInitialPomodoroState(): PomodoroWorkspaceState {
  return {
    tab: "focus",
    queueFilter: "today",
    queueSearch: "",
    reportPeriod: "14d",
    reportUnits: "intervals",
    reportChart: "bar",
    reportProject: "",
    reportTags: null,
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
      ? "FOCUS"
      : snap.phase === "shortBreak"
      ? "SHORT BREAK"
      : "LONG BREAK";
  return { cycleTotal, cycleIndex, completedInCycle, phaseLabel };
}

function createPomodoroRing(
  parent: HTMLElement,
  engine: PomodoroEngine,
  compact: boolean
): DialHandles {
  const size = compact ? 204 : 252;
  const cx = size / 2;
  const cy = size / 2;

  const root = parent.createDiv({ cls: `pt-pomo-ring-wrap ${compact ? "is-compact" : ""}` });

  const resetBtn = root.createEl("button", {
    cls: "pt-pomo-ring-skip",
    attr: {
      type: "button",
      title: "Skip or reset interval",
      "aria-label": "Skip or reset interval",
    },
  });
  setIcon(resetBtn, "x");
  resetBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const snap = engine.getSnapshot();
    if (snap.status === "idle") {
      engine.skip();
    } else {
      engine.reset();
    }
  });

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
      // Concept 01: Concentric Multi-Cycle Rings
      const rOuter = compact ? 92 : 114;
      const rMid = rOuter - (compact ? 11 : 13);
      const rInner = rMid - (compact ? 11 : 13);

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
        attr: { cx: String(cx), cy: String(cy - rInner), r: compact ? "3.5" : "4.2" },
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
        const cycleFrac = Math.max(0.12, (completedInCycle + (snap.phase === "work" ? 1 - remainFrac : 0)) / cycleTotal);
        const longFrac = snap.phase === "longBreak" ? Math.max(0.05, remainFrac) : Math.max(0.25, cycleFrac);

        outerArc.setAttr("d", buildRingArcPath(cx, cy, rOuter, longFrac).d);
        midArc.setAttr("d", buildRingArcPath(cx, cy, rMid, cycleFrac).d);
        const inner = buildRingArcPath(cx, cy, rInner, innerFrac);
        innerArc.setAttr("d", inner.d);
        dot.setAttr("cx", inner.endX.toFixed(2));
        dot.setAttr("cy", inner.endY.toFixed(2));

        timeEl.setText(formatPomodoroTime(snap.remainingSec));
        subEl.setText(`${phaseLabel} · CYCLE ${cycleIndex} OF ${cycleTotal}`);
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
      // Concept 02: Segmented Radial Chronograph (60x 1px radial ticks + active sector arc)
      const rOuter = compact ? 92 : 114;
      const rArc = rOuter - (compact ? 6 : 7);

      for (let i = 0; i < 60; i++) {
        const angle = -Math.PI / 2 + (i / 60) * Math.PI * 2;
        const isMajor = i % 5 === 0;
        const tickLen = isMajor ? (compact ? 11 : 14) : compact ? 6 : 8;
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
        // Represent remaining minutes directly on the 60-minute bezel (falls back to ratio if > 60m)
        const sectorFrac =
          snap.totalSec <= 3600
            ? Math.max(0.008, Math.min(0.999, snap.remainingSec / 3600))
            : Math.max(0.008, snap.remainingSec / snap.totalSec);
        sectorArc.setAttr("d", buildRingArcPath(cx, cy, rArc, sectorFrac).d);

        timeEl.setText(formatPomodoroTime(snap.remainingSec));
        subEl.setText(`${phaseLabel} SESSION ${cycleIndex}`);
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
      // Concept 03: Dual-Arc Compass Dial (Work vs. Rest split gauge)
      const rOuter = compact ? 90 : 112;
      const rInner = rOuter - (compact ? 11 : 13);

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

      const center = stageHost.createDiv({ cls: "pt-pomo-ring-center" });
      const timeEl = center.createDiv({ cls: "pt-pomo-time pt-pomo-time-geo" });
      const subEl = center.createDiv({ cls: "pt-pomo-sub-meta" });
      const playBtn = center.createEl("button", {
        cls: "pt-pomo-play-btn is-sm",
        attr: { type: "button", "aria-label": "Start or pause timer" },
      });
      playBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        engine.toggle();
      });
      const pipsEl = center.createDiv({ cls: "pt-pomo-micro-pips" });

      updateFaceDom = (snap) => {
        const { cycleTotal, cycleIndex, completedInCycle } = getCycleMeta(snap);
        const remainFrac = snap.totalSec > 0 ? snap.remainingSec / snap.totalSec : 1;
        const workFrac = snap.phase === "work" ? Math.max(0.02, remainFrac) : 0.45;
        const breakRatio =
          snap.settings.shortBreakMinutes /
          Math.max(1, snap.settings.workMinutes + snap.settings.shortBreakMinutes);
        const breakFrac = snap.phase !== "work" ? Math.max(0.04, remainFrac) : Math.max(0.14, breakRatio);

        workArc.setAttr("d", buildRingArcPath(cx, cy, rOuter, workFrac).d);
        breakArc.setAttr("d", buildRingArcPath(cx, cy, rInner, breakFrac).d);

        timeEl.setText(formatPomodoroTime(snap.remainingSec));
        subEl.setText(`CYCLE ${cycleIndex} OF ${cycleTotal}`);
        playBtn.empty();
        setIcon(playBtn, snap.status === "running" ? "pause" : "play");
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
      // Concept 04: Minimal Orbital Timer (thin gauge + single glowing orbital dot + micro timeline + text controls)
      const rOrb = compact ? 88 : 110;

      svg.createSvg("circle", {
        cls: "pt-pomo-orbital-track",
        attr: { cx: String(cx), cy: String(cy), r: String(rOrb), fill: "none" },
      });
      const orbGlow = svg.createSvg("circle", {
        cls: "pt-pomo-orbital-glow",
        attr: { cx: String(cx), cy: String(cy - rOrb), r: compact ? "10" : "12" },
      });
      const orbDot = svg.createSvg("circle", {
        cls: "pt-pomo-orbital-dot",
        attr: { cx: String(cx), cy: String(cy - rOrb), r: compact ? "4.5" : "5.5" },
      });

      const center = stageHost.createDiv({ cls: "pt-pomo-ring-center" });
      const topMeta = center.createDiv({ cls: "pt-pomo-orbital-meta" });
      const timeEl = center.createDiv({ cls: "pt-pomo-time pt-pomo-time-orbital" });
      const timeline = center.createDiv({ cls: "pt-pomo-orbital-timeline" });
      const ctrls = center.createDiv({ cls: "pt-pomo-orbital-ctrls" });
      const toggleTxt = ctrls.createEl("button", {
        cls: "pt-pomo-orbital-btn",
        attr: { type: "button" },
      });
      toggleTxt.addEventListener("click", (e) => {
        e.stopPropagation();
        engine.toggle();
      });
      const skipTxt = ctrls.createEl("button", {
        cls: "pt-pomo-orbital-btn",
        text: "SKIP",
        attr: { type: "button" },
      });
      skipTxt.addEventListener("click", (e) => {
        e.stopPropagation();
        engine.skip();
      });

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
        toggleTxt.setText(snap.status === "running" ? "PAUSE" : "START");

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
      // Halo Ring (Be Focused + PureNode outer halo)
      const r = compact ? 78 : 98;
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
        attr: { cx: String(cx), cy: String(cy - r), r: compact ? "6.5" : "7.5" },
      });

      const center = stageHost.createDiv({ cls: "pt-pomo-ring-center" });
      const timeEl = center.createDiv({ cls: "pt-pomo-time", text: "25:00" });
      const playBtn = center.createEl("button", {
        cls: "pt-pomo-play-btn",
        attr: { type: "button", "aria-label": "Start or pause timer" },
      });
      playBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        engine.toggle();
      });

      updateFaceDom = (snap) => {
        const elapsedFrac =
          snap.totalSec > 0 ? (snap.totalSec - snap.remainingSec) / snap.totalSec : 0;
        const visualProgress =
          snap.status === "idle" && elapsedFrac === 0 ? 0.9999 : Math.max(0.002, elapsedFrac);
        const arc = buildRingArcPath(cx, cy, r, visualProgress);
        progressArc.setAttr("d", arc.d);
        knobDot.setAttr("cx", arc.endX.toFixed(2));
        knobDot.setAttr("cy", arc.endY.toFixed(2));
        timeEl.setText(formatPomodoroTime(snap.remainingSec));
        playBtn.empty();
        setIcon(playBtn, snap.status === "running" ? "pause" : "play");
        playBtn.setAttr("title", snap.status === "running" ? "Pause" : "Start");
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
    resetBtn.setAttr("title", snap.status === "idle" ? "Skip to next interval" : "Reset interval");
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

/**
 * Opens the compact Be Focused-style floating Pomodoro popover anchored near a toolbar/status bar trigger.
 */
export function openPomodoroPopover(opts: {
  app: App;
  engine: PomodoroEngine;
  triggerEl: HTMLElement | null;
  clientX: number;
  clientY: number;
  getTasks: () => PureTask[];
  onToggleTaskComplete: (task: PureTask) => Promise<void>;
  onOpenFullView: () => void;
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
  let activePhaseBtns: Partial<Record<PomodoroPhase, HTMLButtonElement>> = {};

  const clampPosition = () => {
    const popRect = pop.getBoundingClientRect();
    let left = rect ? rect.left + rect.width / 2 - popRect.width / 2 : opts.clientX - popRect.width / 2;
    let top = rect ? rect.bottom + 8 : opts.clientY + 8;
    // If triggered near the bottom (status bar), open upward cleanly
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
    activePhaseBtns = {};

    const snap = opts.engine.getSnapshot();
    applyPomodoroColorVars(pop, snap);
    pop.toggleClass("is-break", snap.phase !== "work");

    if (mode === "timer") {
      // Top header: optional task check-circle, focus title, switcher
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

      // Signature Circular Ring
      const stage = pop.createDiv({ cls: "pt-pomo-pop-stage" });
      activeRing = createPomodoroRing(stage, opts.engine, true);

      // Footer: Tasks list icon | Today 3/10 | Expand / Settings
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
        attr: { type: "button", title: "Open Pomodoro & Reports" },
      });
      goalWrap.createSpan({ cls: "pt-pomo-goal-lbl", text: "Today" });
      activeGoalValueEl = goalWrap.createSpan({
        cls: "pt-pomo-goal-val",
        text: `${snap.todayWorkCount}/${snap.dailyGoal}`,
      });
      goalWrap.addEventListener("click", () => {
        cleanup();
        opts.onOpenFullView();
      });

      const rightActs = foot.createDiv({ cls: "pt-pomo-pop-foot-acts" });
      if (opts.onChangeFace) {
        const faceBtn = rightActs.createEl("button", {
          cls: "pt-pomo-icon-btn",
          attr: { type: "button", title: "Cycle timer face", "aria-label": "Cycle timer face" },
        });
        setIcon(faceBtn, "watch");
        faceBtn.addEventListener("click", () => {
          const curFace =
            opts.engine.getSnapshot().settings.timerFace || DEFAULT_POMODORO_SETTINGS.timerFace;
          const idx = POMODORO_FACE_OPTIONS.findIndex((f) => f.id === curFace);
          const next = POMODORO_FACE_OPTIONS[(idx + 1) % POMODORO_FACE_OPTIONS.length];
          opts.onChangeFace?.(next.id);
        });
      }

      const expandBtn = rightActs.createEl("button", {
        cls: "pt-pomo-icon-btn",
        attr: { type: "button", title: "Open Reports & Focus Studio", "aria-label": "Open Reports" },
      });
      setIcon(expandBtn, "bar-chart-2");
      expandBtn.addEventListener("click", () => {
        cleanup();
        opts.onOpenFullView();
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
    pop.toggleClass("is-break", snap.phase !== "work");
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
 * Full-page Pomodoro Focus Studio & Reports workspace rendered inside Pure Tasks.
 */
export function renderPomodoroWorkspace(opts: {
  container: HTMLElement;
  engine: PomodoroEngine;
  state: PomodoroWorkspaceState;
  tasks: PureTask[];
  log: PomodoroSessionEntry[];
  onToggleTaskComplete: (task: PureTask) => Promise<void>;
  onOpenTask: (task: PureTask) => void;
  onChangeFace?: (face: PomodoroFaceId) => void;
  onRerender: () => void;
}): () => void {
  const { container, engine, state, tasks, log } = opts;
  container.empty();

  const root = container.createDiv({ cls: "pt-pomo-workspace" });
  const snap = engine.getSnapshot();
  applyPomodoroColorVars(root, snap);
  root.toggleClass("is-break", snap.phase !== "work");

  // Top segmented bar: Focus | Reports
  const topBar = root.createDiv({ cls: "pt-pomo-ws-bar" });
  const tabSeg = topBar.createDiv({ cls: "pt-pomo-ws-seg" });
  const focusTab = tabSeg.createEl("button", {
    cls: `pt-pomo-ws-seg-btn ${state.tab === "focus" ? "is-active" : ""}`,
    text: "Focus",
    attr: { type: "button" },
  });
  focusTab.addEventListener("click", () => {
    state.tab = "focus";
    opts.onRerender();
  });
  const reportsTab = tabSeg.createEl("button", {
    cls: `pt-pomo-ws-seg-btn ${state.tab === "reports" ? "is-active" : ""}`,
    text: "Reports",
    attr: { type: "button" },
  });
  reportsTab.addEventListener("click", () => {
    state.tab = "reports";
    opts.onRerender();
  });

  const cyclePill = topBar.createDiv({ cls: "pt-pomo-ws-goal" });
  cyclePill.createSpan({ text: "Today" });
  const cycleVal = cyclePill.createSpan({
    cls: "pt-pomo-goal-val",
    text: `${snap.todayWorkCount}/${snap.dailyGoal}`,
  });

  if (state.tab === "focus") {
    const grid = root.createDiv({ cls: "pt-pomo-studio-grid" });

    // Left: Timer Stage
    const stageCard = grid.createDiv({ cls: "pt-pomo-studio-stage" });

    // Target header
    const targetRow = stageCard.createDiv({ cls: "pt-pomo-studio-target" });
    const checkBtn = targetRow.createEl("button", {
      cls: `pt-pomo-check-btn ${snap.target.kind === "task" ? "" : "is-hidden"}`,
      attr: { type: "button", title: "Complete focused task", "aria-label": "Complete focused task" },
    });
    setIcon(checkBtn, "check");
    checkBtn.addEventListener("click", () => {
      void (async () => {
        const cur = engine.getSnapshot();
        if (cur.target.kind !== "task") return;
        const targetId = cur.target.taskId;
        const t = tasks.find((x) => x.id === targetId);
        if (t) {
          await opts.onToggleTaskComplete(t);
          engine.setTargetGeneral();
        }
      })();
    });

    const targetTitle = targetRow.createDiv({
      cls: "pt-pomo-studio-target-title",
      text: snap.target.kind === "task" ? snap.target.title : "Focus Session",
    });

    const clearTargetBtn = targetRow.createEl("button", {
      cls: `pt-pomo-icon-btn ${snap.target.kind === "task" ? "" : "is-hidden"}`,
      attr: { type: "button", title: "Switch back to general focus" },
    });
    setIcon(clearTargetBtn, "x");
    clearTargetBtn.addEventListener("click", () => {
      engine.setTargetGeneral();
    });

    // Phase selector
    const phaseSeg = stageCard.createDiv({ cls: "pt-pomo-phase-seg" });
    const phaseBtns: Partial<Record<PomodoroPhase, HTMLButtonElement>> = {};
    for (const ph of [
      { id: "work" as PomodoroPhase, label: "Focus" },
      { id: "shortBreak" as PomodoroPhase, label: "Short Break" },
      { id: "longBreak" as PomodoroPhase, label: "Long Break" },
    ]) {
      const b = phaseSeg.createEl("button", {
        cls: `pt-pomo-phase-btn ${snap.phase === ph.id ? "is-active" : ""}`,
        text: ph.label,
        attr: { type: "button" },
      });
      b.addEventListener("click", () => engine.setPhase(ph.id));
      phaseBtns[ph.id] = b;
    }

    const ring = createPomodoroRing(stageCard, engine, false);

    // Secondary action row: Skip / Reset
    const actionRow = stageCard.createDiv({ cls: "pt-pomo-studio-actions" });
    const primaryBtn = actionRow.createEl("button", {
      cls: "pt-pomo-primary-btn",
      text: snap.status === "running" ? "Pause" : snap.status === "paused" ? "Resume" : "Start Focus",
      attr: { type: "button" },
    });
    primaryBtn.addEventListener("click", () => engine.toggle());

    const skipBtn = actionRow.createEl("button", {
      cls: "pt-pomo-secondary-btn",
      text: "Skip",
      attr: { type: "button" },
    });
    skipBtn.addEventListener("click", () => engine.skip());

    const resetBtn = actionRow.createEl("button", {
      cls: "pt-pomo-secondary-btn",
      text: "Reset",
      attr: { type: "button" },
    });
    resetBtn.addEventListener("click", () => engine.reset());

    // Live Timer Face switcher bar
    if (opts.onChangeFace) {
      const faceRow = stageCard.createDiv({ cls: "pt-pomo-face-picker" });
      const curFace = snap.settings.timerFace || DEFAULT_POMODORO_SETTINGS.timerFace;
      for (const f of POMODORO_FACE_OPTIONS) {
        const fb = faceRow.createEl("button", {
          cls: `pt-pomo-face-chip ${curFace === f.id ? "is-active" : ""}`,
          text: f.label,
          attr: { type: "button" },
        });
        fb.addEventListener("click", () => {
          opts.onChangeFace?.(f.id);
        });
      }
    }

    // Right: Focus Queue (pick any task or work across all tasks)
    const queueCard = grid.createDiv({ cls: "pt-pomo-studio-queue" });
    const qHead = queueCard.createDiv({ cls: "pt-pomo-queue-head" });
    qHead.createEl("h3", { cls: "pt-pomo-queue-title", text: "Focus Queue" });

    const qSeg = qHead.createDiv({ cls: "pt-pomo-mini-seg" });
    const qToday = qSeg.createEl("button", {
      cls: `pt-pomo-mini-seg-btn ${state.queueFilter === "today" ? "is-active" : ""}`,
      text: "Today",
      attr: { type: "button" },
    });
    qToday.addEventListener("click", () => {
      state.queueFilter = "today";
      opts.onRerender();
    });
    const qAll = qSeg.createEl("button", {
      cls: `pt-pomo-mini-seg-btn ${state.queueFilter === "all" ? "is-active" : ""}`,
      text: "All Open",
      attr: { type: "button" },
    });
    qAll.addEventListener("click", () => {
      state.queueFilter = "all";
      opts.onRerender();
    });

    const searchWrap = queueCard.createDiv({ cls: "pt-pomo-search-wrap" });
    const sIco = searchWrap.createSpan({ cls: "pt-pomo-search-ico" });
    setIcon(sIco, "search");
    const searchInput = searchWrap.createEl("input", {
      cls: "pt-pomo-search-input",
      attr: { type: "text", placeholder: "Search tasks to focus on...", value: state.queueSearch },
    });

    const listWrap = queueCard.createDiv({ cls: "pt-pomo-queue-list" });
    const renderQueue = () => {
      listWrap.empty();
      const cur = engine.getSnapshot();

      const genRow = listWrap.createDiv({
        cls: `pt-pomo-task-row is-general ${cur.target.kind === "general" ? "is-active" : ""}`,
      });
      const genIco = genRow.createSpan({ cls: "pt-pomo-task-gen-ico" });
      setIcon(genIco, "sparkles");
      const genInfo = genRow.createDiv({ cls: "pt-pomo-task-info" });
      genInfo.createDiv({ cls: "pt-pomo-task-title", text: "General Focus Session" });
      genInfo.createDiv({
        cls: "pt-pomo-task-sub",
        text: "Work freely across all tasks with timed breaks",
      });
      genRow.addEventListener("click", () => engine.setTargetGeneral());

      const today = todayISO();
      const q = state.queueSearch.trim().toLowerCase();
      const filtered = tasks.filter((t) => {
        if (t.completed || t.status === "Done" || t.status === "Canceled" || t.isActiveChecklist) {
          return false;
        }
        if (state.queueFilter === "today" && (!t.dueDate || t.dueDate > today)) return false;
        if (q && !t.title.toLowerCase().includes(q) && !t.projectName.toLowerCase().includes(q)) {
          return false;
        }
        return true;
      });

      for (const t of filtered.slice(0, 60)) {
        const isPinned = cur.target.kind === "task" && cur.target.taskId === t.id;
        const row = listWrap.createDiv({
          cls: `pt-pomo-task-row ${isPinned ? "is-active" : ""}`,
        });
        const cb = row.createEl("button", {
          cls: "pt-pomo-task-cb",
          attr: { type: "button", title: "Complete task", "aria-label": `Complete ${t.title}` },
        });
        cb.addEventListener("click", (e) => {
          e.stopPropagation();
          void opts.onToggleTaskComplete(t);
        });

        const info = row.createDiv({ cls: "pt-pomo-task-info" });
        const titleEl = info.createDiv({ cls: "pt-pomo-task-title", text: t.title });
        titleEl.addEventListener("dblclick", (e) => {
          e.stopPropagation();
          opts.onOpenTask(t);
        });
        if (t.projectName) {
          info.createDiv({
            cls: "pt-pomo-task-sub",
            text: t.section ? `${t.projectName} · ${t.section}` : t.projectName,
          });
        }

        const playBtn = row.createEl("button", {
          cls: "pt-pomo-task-play",
          attr: { type: "button", title: `Focus on ${t.title}` },
        });
        setIcon(playBtn, "play");
        playBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          engine.setTargetTask(t);
          if (engine.getSnapshot().status !== "running") engine.start();
        });
        row.addEventListener("click", () => engine.setTargetTask(t));
      }

      if (filtered.length === 0) {
        listWrap.createDiv({
          cls: "pt-pomo-empty",
          text: state.queueFilter === "today" ? "No open tasks due today." : "No matching open tasks.",
        });
      }
    };

    searchInput.addEventListener("input", () => {
      state.queueSearch = searchInput.value;
      renderQueue();
    });
    renderQueue();

    return engine.subscribe((next) => {
      applyPomodoroColorVars(root, next);
      root.toggleClass("is-break", next.phase !== "work");
      ring.update(next);
      cycleVal.setText(`${next.todayWorkCount}/${next.dailyGoal}`);
      targetTitle.setText(next.target.kind === "task" ? next.target.title : "Focus Session");
      checkBtn.toggleClass("is-hidden", next.target.kind !== "task");
      clearTargetBtn.toggleClass("is-hidden", next.target.kind !== "task");
      primaryBtn.setText(
        next.status === "running"
          ? "Pause"
          : next.status === "paused"
          ? "Resume"
          : next.phase === "work"
          ? "Start Focus"
          : "Start Break"
      );
      for (const ph of ["work", "shortBreak", "longBreak"] as PomodoroPhase[]) {
        phaseBtns[ph]?.toggleClass("is-active", next.phase === ph);
      }
      renderQueue();
    });
  }

  // --- REPORTS TAB (Be Focused Reports layout) ---
  renderReportsTab(root, state, tasks, log, snap.dailyGoal, opts.onRerender);
  return engine.subscribe((next) => {
    applyPomodoroColorVars(root, next);
    cycleVal.setText(`${next.todayWorkCount}/${next.dailyGoal}`);
  });
}

function renderReportsTab(
  root: HTMLElement,
  state: PomodoroWorkspaceState,
  tasks: PureTask[],
  log: PomodoroSessionEntry[],
  dailyGoal: number,
  onRerender: () => void
): void {
  const today = todayISO();
  const todayDate = parseDateISO(today);

  const periodDays =
    state.reportPeriod === "today"
      ? 1
      : state.reportPeriod === "7d"
      ? 7
      : state.reportPeriod === "14d"
      ? 14
      : state.reportPeriod === "30d"
      ? 30
      : 30;
  const startDate =
    state.reportPeriod === "all"
      ? ""
      : formatDateISO(addDays(todayDate, -(periodDays - 1)));

  // Collect all unique projects and tags present in log
  const projectSet = new Set<string>();
  const tagSet = new Set<string>();
  for (const e of log) {
    if (e.projectName) projectSet.add(e.projectName);
    if (e.tags) {
      for (const tg of e.tags) tagSet.add(tg);
    }
  }
  const allProjects = Array.from(projectSet).sort((a, b) => a.localeCompare(b));
  const allTags = Array.from(tagSet).sort((a, b) => a.localeCompare(b));

  const filtered = log.filter((e) => {
    if (startDate && e.date < startDate) return false;
    if (state.reportProject === "__general__" && e.projectName) return false;
    if (state.reportProject && state.reportProject !== "__general__" && e.projectName !== state.reportProject) {
      return false;
    }
    if (state.reportTags !== null) {
      const entryTags = e.tags && e.tags.length > 0 ? e.tags : ["__none__"];
      if (!entryTags.some((tg) => state.reportTags!.has(tg))) return false;
    }
    return true;
  });

  const workDone = filtered.filter((e) => e.phase === "work" && !e.skipped);
  const workSkipped = filtered.filter((e) => e.phase === "work" && e.skipped);
  const totalSec = workDone.reduce((sum, e) => sum + e.durationSec, 0);
  const totalHours = Math.floor(totalSec / 3600);
  const totalMins = Math.floor((totalSec % 3600) / 60);

  const completedTasksInRange = tasks.filter((t) => {
    if (t.isActiveChecklist || (!t.completed && t.status !== "Done")) return false;
    if (!t.completedDate) return false;
    if (startDate && t.completedDate < startDate) return false;
    return true;
  }).length;

  // Goal hit rate across active days in range
  const workByDay = new Map<string, number>();
  const secByDay = new Map<string, number>();
  for (const e of workDone) {
    workByDay.set(e.date, (workByDay.get(e.date) ?? 0) + 1);
    secByDay.set(e.date, (secByDay.get(e.date) ?? 0) + e.durationSec);
  }
  const activeDays = workByDay.size;
  const hitDays = Array.from(workByDay.values()).filter((c) => c >= dailyGoal).length;
  const goalRate = activeDays > 0 ? Math.round((hitDays / activeDays) * 100) : 0;

  const layout = root.createDiv({ cls: "pt-pomo-reports-layout" });
  const mainCol = layout.createDiv({ cls: "pt-pomo-reports-main" });

  // KPI strip
  const kpiStrip = mainCol.createDiv({ cls: "pt-pomo-kpi-strip" });
  const kpis: Array<{ label: string; value: string }> = [
    { label: "Work intervals", value: String(workDone.length) },
    { label: "Skipped intervals", value: String(workSkipped.length) },
    { label: "Completed tasks", value: String(completedTasksInRange) },
    {
      label: "Total duration",
      value: `${totalHours}:${String(totalMins).padStart(2, "0")}`,
    },
    { label: "Goal hit rate", value: `${goalRate}%` },
  ];
  for (const k of kpis) {
    const cell = kpiStrip.createDiv({ cls: "pt-pomo-kpi" });
    cell.createDiv({ cls: "pt-pomo-kpi-lbl", text: k.label });
    cell.createDiv({ cls: "pt-pomo-kpi-val", text: k.value });
  }

  // Chart switcher
  const chartTabs = mainCol.createDiv({ cls: "pt-pomo-chart-tabs" });
  const barTabBtn = chartTabs.createEl("button", {
    cls: `pt-pomo-chart-tab ${state.reportChart === "bar" ? "is-active" : ""}`,
    attr: { type: "button", title: "Daily bar chart", "aria-label": "Daily bar chart" },
  });
  setIcon(barTabBtn, "bar-chart-2");
  barTabBtn.addEventListener("click", () => {
    state.reportChart = "bar";
    onRerender();
  });

  const pieTabBtn = chartTabs.createEl("button", {
    cls: `pt-pomo-chart-tab ${state.reportChart === "breakdown" ? "is-active" : ""}`,
    attr: { type: "button", title: "Focus breakdown", "aria-label": "Focus breakdown" },
  });
  setIcon(pieTabBtn, "pie-chart");
  pieTabBtn.addEventListener("click", () => {
    state.reportChart = "breakdown";
    onRerender();
  });

  const chartStage = mainCol.createDiv({ cls: "pt-pomo-chart-stage" });

  if (state.reportChart === "bar") {
    const daysCount = state.reportPeriod === "all" ? 14 : periodDays;
    const days: Array<{ iso: string; label: string; val: number }> = [];
    for (let i = daysCount - 1; i >= 0; i--) {
      const d = addDays(todayDate, -i);
      const iso = formatDateISO(d);
      const val =
        state.reportUnits === "intervals"
          ? workByDay.get(iso) ?? 0
          : Math.round(((secByDay.get(iso) ?? 0) / 3600) * 10) / 10;
      days.push({ iso, label: `${d.getMonth() + 1}/${d.getDate()}`, val });
    }

    const goalTarget =
      state.reportUnits === "intervals"
        ? dailyGoal
        : Math.round(((dailyGoal * 25) / 60) * 10) / 10;
    const maxData = Math.max(goalTarget, ...days.map((d) => d.val), 1);
    const yMax = Math.ceil(maxData * 1.15);

    const w = 620;
    const h = 270;
    const padL = 36;
    const padR = 16;
    const padT = 18;
    const padB = 34;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const svg = chartStage.createSvg("svg", {
      cls: "pt-pomo-bar-svg",
      attr: { viewBox: `0 0 ${w} ${h}` },
    });

    // Horizontal gridlines
    const ticks = 3;
    for (let t = 0; t <= ticks; t++) {
      const frac = t / ticks;
      const y = padT + plotH * (1 - frac);
      const tickVal = Math.round(yMax * frac * 10) / 10;
      svg.createSvg("line", {
        cls: "pt-pomo-grid-line",
        attr: { x1: String(padL), x2: String(w - padR), y1: y.toFixed(1), y2: y.toFixed(1) },
      });
      const lbl = svg.createSvg("text", {
        cls: "pt-pomo-axis-lbl",
        attr: { x: String(padL - 8), y: (y + 3.5).toFixed(1), "text-anchor": "end" },
      });
      lbl.textContent = String(tickVal);
    }

    // Dashed daily goal line
    const goalY = padT + plotH * (1 - Math.min(1, goalTarget / yMax));
    svg.createSvg("line", {
      cls: "pt-pomo-goal-line",
      attr: {
        x1: String(padL),
        x2: String(w - padR),
        y1: goalY.toFixed(1),
        y2: goalY.toFixed(1),
        "stroke-dasharray": "5 5",
      },
    });

    // Bars
    const slotW = plotW / Math.max(1, days.length);
    const barW = Math.max(8, Math.min(28, slotW * 0.52));
    const labelEvery = days.length > 16 ? Math.ceil(days.length / 10) : 1;

    days.forEach((d, idx) => {
      const cx = padL + slotW * idx + slotW / 2;
      const barH = d.val > 0 ? Math.max(3, (d.val / yMax) * plotH) : 0;
      const bx = cx - barW / 2;
      const by = padT + plotH - barH;

      if (barH > 0) {
        const rectEl = svg.createSvg("rect", {
          cls: "pt-pomo-bar-rect",
          attr: {
            x: bx.toFixed(1),
            y: by.toFixed(1),
            width: barW.toFixed(1),
            height: barH.toFixed(1),
            rx: "4",
          },
        });
        const titleEl = rectEl.createSvg("title");
        titleEl.textContent = `${d.iso}: ${d.val} ${state.reportUnits}`;
      }

      if (idx % labelEvery === 0 || idx === days.length - 1) {
        const xl = svg.createSvg("text", {
          cls: "pt-pomo-axis-lbl",
          attr: { x: cx.toFixed(1), y: String(h - 10), "text-anchor": "middle" },
        });
        xl.textContent = d.label;
      }
    });
  } else {
    // Breakdown by Project / General Focus
    const totals = new Map<string, number>();
    for (const e of workDone) {
      const key = e.projectName || "General Focus";
      const inc = state.reportUnits === "intervals" ? 1 : e.durationSec / 3600;
      totals.set(key, (totals.get(key) ?? 0) + inc);
    }
    const rows = Array.from(totals.entries()).sort((a, b) => b[1] - a[1]);
    const grand = rows.reduce((s, r) => s + r[1], 0);

    if (rows.length === 0) {
      chartStage.createDiv({
        cls: "pt-pomo-empty",
        text: "Complete a focus interval to see your breakdown here.",
      });
    } else {
      const list = chartStage.createDiv({ cls: "pt-pomo-breakdown-list" });
      for (const [name, rawVal] of rows) {
        const pct = grand > 0 ? Math.round((rawVal / grand) * 100) : 0;
        const row = list.createDiv({ cls: "pt-pomo-breakdown-row" });
        const top = row.createDiv({ cls: "pt-pomo-breakdown-top" });
        top.createSpan({ cls: "pt-pomo-breakdown-name", text: name });
        const displayVal =
          state.reportUnits === "intervals"
            ? `${rawVal} ${rawVal === 1 ? "interval" : "intervals"} (${pct}%)`
            : `${rawVal.toFixed(1)} hrs (${pct}%)`;
        top.createSpan({ cls: "pt-pomo-breakdown-val", text: displayVal });
        const track = row.createDiv({ cls: "pt-pomo-breakdown-track" });
        const fill = track.createDiv({ cls: "pt-pomo-breakdown-fill" });
        fill.setCssProps({ width: `${Math.max(4, pct)}%` });
      }
    }
  }

  // Right Filter Rail (Screenshot 3 style)
  const rail = layout.createDiv({ cls: "pt-pomo-reports-rail" });

  // Period
  const periodFld = rail.createDiv({ cls: "pt-pomo-rail-field" });
  periodFld.createDiv({ cls: "pt-pomo-rail-lbl", text: "Period" });
  const periodSel = periodFld.createEl("select", { cls: "pt-pomo-rail-select" });
  const periodOpts: Array<{ val: PomodoroWorkspaceState["reportPeriod"]; label: string }> = [
    { val: "today", label: "Today" },
    { val: "7d", label: "Last 7 Days" },
    { val: "14d", label: "Last 14 Days" },
    { val: "30d", label: "Last 30 Days" },
    { val: "all", label: "All Time" },
  ];
  for (const o of periodOpts) {
    const opt = periodSel.createEl("option", { value: o.val, text: o.label });
    if (o.val === state.reportPeriod) opt.selected = true;
  }
  periodSel.addEventListener("change", () => {
    state.reportPeriod = periodSel.value as PomodoroWorkspaceState["reportPeriod"];
    onRerender();
  });

  // Units segmented control
  const unitsFld = rail.createDiv({ cls: "pt-pomo-rail-field" });
  unitsFld.createDiv({ cls: "pt-pomo-rail-lbl", text: "Units" });
  const uSeg = unitsFld.createDiv({ cls: "pt-pomo-mini-seg is-full" });
  const uInt = uSeg.createEl("button", {
    cls: `pt-pomo-mini-seg-btn ${state.reportUnits === "intervals" ? "is-active" : ""}`,
    text: "Intervals",
    attr: { type: "button" },
  });
  uInt.addEventListener("click", () => {
    state.reportUnits = "intervals";
    onRerender();
  });
  const uHrs = uSeg.createEl("button", {
    cls: `pt-pomo-mini-seg-btn ${state.reportUnits === "hours" ? "is-active" : ""}`,
    text: "Hours",
    attr: { type: "button" },
  });
  uHrs.addEventListener("click", () => {
    state.reportUnits = "hours";
    onRerender();
  });

  // Project filter
  const projFld = rail.createDiv({ cls: "pt-pomo-rail-field" });
  projFld.createDiv({ cls: "pt-pomo-rail-lbl", text: "Focus" });
  const projSel = projFld.createEl("select", { cls: "pt-pomo-rail-select" });
  projSel.createEl("option", { value: "", text: "All Focus Sessions" }).selected =
    state.reportProject === "";
  projSel.createEl("option", { value: "__general__", text: "General Focus Only" }).selected =
    state.reportProject === "__general__";
  for (const p of allProjects) {
    const opt = projSel.createEl("option", { value: p, text: p });
    if (state.reportProject === p) opt.selected = true;
  }
  projSel.addEventListener("change", () => {
    state.reportProject = projSel.value;
    onRerender();
  });

  // Tags checklist
  const tagFld = rail.createDiv({ cls: "pt-pomo-rail-field" });
  tagFld.createDiv({ cls: "pt-pomo-rail-lbl", text: "Tags" });
  const tagBox = tagFld.createDiv({ cls: "pt-pomo-rail-tags" });
  const tagItems = [{ key: "__none__", label: "No tags" }, ...allTags.map((t) => ({ key: t, label: t }))];
  const activeSet = state.reportTags ?? new Set(tagItems.map((x) => x.key));

  for (const item of tagItems) {
    const row = tagBox.createEl("label", { cls: "pt-pomo-rail-tag-row" });
    const cb = row.createEl("input", { attr: { type: "checkbox" } });
    cb.checked = activeSet.has(item.key);
    cb.addEventListener("change", () => {
      const next = new Set(activeSet);
      if (cb.checked) next.add(item.key);
      else next.delete(item.key);
      state.reportTags = next;
      onRerender();
    });
    row.createSpan({ text: item.label });
  }

  const tagFoot = tagBox.createDiv({ cls: "pt-pomo-rail-tag-foot" });
  const selAll = tagFoot.createEl("button", { cls: "pt-pomo-rail-link", text: "Select All", attr: { type: "button" } });
  selAll.addEventListener("click", () => {
    state.reportTags = null;
    onRerender();
  });
  const deselAll = tagFoot.createEl("button", { cls: "pt-pomo-rail-link", text: "Deselect All", attr: { type: "button" } });
  deselAll.addEventListener("click", () => {
    state.reportTags = new Set();
    onRerender();
  });
}
