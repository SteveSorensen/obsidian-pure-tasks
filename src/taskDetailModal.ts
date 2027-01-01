import { App, Component, MarkdownRenderer, Menu, Modal, Notice, Scope, setIcon } from "obsidian";
import type PureTasksPlugin from "./main";
import { askTaskAssistant, isAiEnabled, suggestTagsForTask, TaskAiResult } from "./ai";
import { PureAiModal } from "./aiKit/pureAiModal";
import { PureAiSkill } from "./aiKit/pureAiTypes";

const TASK_AI_SKILLS: PureAiSkill[] = [
  {
    id: "subtasks",
    label: "Break into Sub-tasks",
    prompt: "Break this task down into 4 to 6 concrete, ordered sub-tasks based on the full note.",
  },
  {
    id: "next-step",
    label: "Clarify Next Physical Step",
    prompt: "Identify the single clearest next physical action to move this task forward and add it as a sub-task (with a brief note if helpful).",
  },
  {
    id: "action-plan",
    label: "Draft Execution Plan",
    prompt: "Write a clean, concise execution plan in noteContent and propose 3 to 5 key milestone sub-tasks.",
  },
  {
    id: "tags",
    label: "Suggest Tags",
    prompt: "Suggest 2 to 4 relevant tags for this task, strongly preferring my existing vault tags when they fit.",
  },
  {
    id: "summarize-notes",
    label: "Summarize & Clean Up Notes",
    prompt: "Summarize and tighten the existing note content into a crisp, scannable reference in noteContent.",
  },
  {
    id: "blockers",
    label: "Identify Blockers & Risks",
    prompt: "List the top 3 to 5 potential blockers, prerequisites, or risks for completing this task as sub-tasks or a short note.",
  },
];
import {
  DEFAULT_PRIORITY_COLORS,
  PRIORITY_LABELS,
  PriorityLevel,
  PureProject,
  PureTask,
  STATUS_COLORS,
  TASK_STATUSES,
} from "./types";
import {
  addSubtask,
  deleteTask,
  loadVaultData,
  moveTask,
  readTaskNoteBody,
  renameTask,
  toggleSubtask,
  toggleTaskComplete,
  updateTaskPriority,
  updateTaskSchedule,
  updateTaskStatus,
  updateTaskTags,
  updateTaskType,
  writeTaskNoteBody,
} from "./parser";
import { addDays, formatDateISO, formatOrdinal, normalizeRecurrenceLabel, parseDateISO, parseQuickAdd, todayISO } from "./recurrence";
import {
  createProjectEntry,
  getAllVaultTags,
  openProjectTypePopover,
  openTagsPopover,
} from "./quickAddModal";

const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const FULL_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const FULL_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function formatHumanTime(hhmm: string): string {
  const m = hhmm.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return hhmm;
  let h = parseInt(m[1], 10);
  const min = m[2];
  const ampm = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${h}:${min} ${ampm}`;
}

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
  const sameYear = d.getFullYear() === tDate.getFullYear();
  return sameYear ? `${SHORT_MONTHS[d.getMonth()]} ${d.getDate()}` : `${SHORT_MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

function formatShortPresetDate(iso: string): string {
  const d = parseDateISO(iso);
  return `${SHORT_DAYS[d.getDay()]} ${SHORT_MONTHS[d.getMonth()]} ${d.getDate()}`;
}

function nextWeekdayISO(targetDow: number, minDaysAhead = 1): string {
  const base = parseDateISO(todayISO());
  for (let i = minDaysAhead; i <= 14; i++) {
    const cand = addDays(base, i);
    if (cand.getDay() === targetDow) return formatDateISO(cand);
  }
  return formatDateISO(addDays(base, 7));
}

export interface DatePickerValue {
  dueDate: string | null;
  dueTime: string | null;
  recurrence: string | null;
}

type RepeatUnit = "day" | "week" | "weekday" | "month" | "year";
type MonthOnMode = "same" | "first_day" | "last_day" | "nth";
type YearOnMode = "same" | "first_day" | "last_day" | "first_workday" | "last_workday" | "nth";
type OrdinalVal = "1st" | "2nd" | "3rd" | "4th" | "last";
type QuickRepeatPreset = "daily" | "weekly" | "monthly" | "yearly" | "weekdays" | "custom" | null;

interface RepeatDrawerState {
  open: boolean;
  customOpen: boolean;
  basedOn: "scheduled" | "completed";
  interval: number;
  unit: RepeatUnit;
  selectedDays: Set<number>;
  monthOnMode: MonthOnMode;
  yearOnMode: YearOnMode;
  nthOrdinal: OrdinalVal;
  nthDaySpec: string;
  yearMonthIdx: number;
  endsMode: "never" | "date";
  endDateISO: string;
}

function createRepeatDrawerState(refDateISO: string, existingRule: string | null): RepeatDrawerState {
  const refDate = parseDateISO(refDateISO);
  const st: RepeatDrawerState = {
    open: false,
    customOpen: false,
    basedOn: "scheduled",
    interval: 1,
    unit: "day",
    selectedDays: new Set<number>([refDate.getDay()]),
    monthOnMode: "same",
    yearOnMode: "same",
    nthOrdinal: "last",
    nthDaySpec: "workday",
    yearMonthIdx: refDate.getMonth(),
    endsMode: "never",
    endDateISO: formatDateISO(addDays(refDate, 30)),
  };
  syncRepeatDrawerFromRule(st, refDateISO, existingRule);
  return st;
}

function syncRepeatDrawerFromRule(st: RepeatDrawerState, refDateISO: string, existingRule: string | null): void {
  const refDate = parseDateISO(refDateISO);
  st.basedOn = "scheduled";
  st.interval = 1;
  st.unit = "day";
  st.selectedDays = new Set<number>([refDate.getDay()]);
  st.monthOnMode = "same";
  st.yearOnMode = "same";
  st.nthOrdinal = "last";
  st.nthDaySpec = "workday";
  st.yearMonthIdx = refDate.getMonth();
  st.endsMode = "never";
  st.endDateISO = formatDateISO(addDays(refDate, 30));

  if (!existingRule || !existingRule.trim()) return;

  let r = existingRule.trim().toLowerCase();
  const untilMatch = r.match(/\s+until\s+(\d{4}-\d{2}-\d{2})$/);
  if (untilMatch) {
    st.endsMode = "date";
    st.endDateISO = untilMatch[1];
    r = r.slice(0, untilMatch.index).trim();
  }
  if (r.startsWith("every!")) {
    st.basedOn = "completed";
    r = "every" + r.slice(6);
  }

  if (r === "daily" || r === "every daily" || r === "every day") {
    st.unit = "day";
    st.interval = 1;
    return;
  }
  if (r === "weekdays" || r === "every weekdays" || r === "every weekday" || r === "every workday") {
    st.unit = "weekday";
    st.interval = 1;
    return;
  }
  if (r === "weekends" || r === "every weekend" || r === "every weekends") {
    st.unit = "week";
    st.interval = 1;
    st.selectedDays = new Set<number>([0, 6]);
    return;
  }
  if (r === "weekly" || r === "every weekly") {
    st.unit = "week";
    st.interval = 1;
    return;
  }
  if (r === "biweekly" || r === "bi-weekly" || r === "every biweekly" || r === "every bi-weekly") {
    st.unit = "week";
    st.interval = 2;
    return;
  }
  if (r === "monthly" || r === "every monthly") {
    st.unit = "month";
    st.interval = 1;
    return;
  }
  if (r === "quarterly" || r === "every quarterly") {
    st.unit = "month";
    st.interval = 3;
    return;
  }
  if (r === "yearly" || r === "annually" || r === "every yearly" || r === "every annually") {
    st.unit = "year";
    st.interval = 1;
    return;
  }

  const ordNorm = (raw: string): OrdinalVal => {
    if (raw === "first" || raw === "1st") return "1st";
    if (raw === "second" || raw === "2nd") return "2nd";
    if (raw === "third" || raw === "3rd") return "3rd";
    if (raw === "fourth" || raw === "4th") return "4th";
    return "last";
  };

  const yearNth = r.match(
    /^every\s+(?:(\d+)\s+)?years?\s+on\s+(?:the\s+)?(1st|first|2nd|second|3rd|third|4th|fourth|last)\s+([a-z]+)\s+of\s+([a-z]+)$/
  );
  if (yearNth) {
    st.unit = "year";
    st.interval = yearNth[1] ? Math.max(1, parseInt(yearNth[1], 10)) : 1;
    st.yearOnMode = "nth";
    st.nthOrdinal = ordNorm(yearNth[2]);
    st.nthDaySpec = yearNth[3];
    const mIdx = FULL_MONTHS.findIndex((m) => m.toLowerCase().startsWith(yearNth[4].slice(0, 3)));
    if (mIdx >= 0) st.yearMonthIdx = mIdx;
    return;
  }

  if (r.includes("last workday of the year") || r.includes("years on the last workday") || r.includes("year on the last workday")) {
    st.unit = "year";
    st.yearOnMode = "last_workday";
    const m = r.match(/^every\s+(\d+)\s+years?/);
    if (m) st.interval = Math.max(1, parseInt(m[1], 10));
    return;
  }
  if (r.includes("first workday of the year") || r.includes("years on the first workday") || r.includes("year on the first workday")) {
    st.unit = "year";
    st.yearOnMode = "first_workday";
    const m = r.match(/^every\s+(\d+)\s+years?/);
    if (m) st.interval = Math.max(1, parseInt(m[1], 10));
    return;
  }
  if (r.includes("last day of the year") || r.includes("years on the last day") || r.includes("year on the last day")) {
    st.unit = "year";
    st.yearOnMode = "last_day";
    const m = r.match(/^every\s+(\d+)\s+years?/);
    if (m) st.interval = Math.max(1, parseInt(m[1], 10));
    return;
  }
  if (r.includes("first day of the year") || r.includes("1st day of the year") || r.includes("year on the first day") || r.includes("years on the first day")) {
    st.unit = "year";
    st.yearOnMode = "first_day";
    const m = r.match(/^every\s+(\d+)\s+years?/);
    if (m) st.interval = Math.max(1, parseInt(m[1], 10));
    return;
  }

  const monthNth = r.match(
    /^every\s+(?:(?:(\d+)\s+)?months?\s+on\s+(?:the\s+)?(1st|first|2nd|second|3rd|third|4th|fourth|last)\s+([a-z]+)|(1st|first|2nd|second|3rd|third|4th|fourth|last)\s+([a-z]+)\s+of\s+(?:the\s+)?month)$/
  );
  if (monthNth) {
    const ordRaw = monthNth[2] || monthNth[4];
    const specRaw = monthNth[3] || monthNth[5];
    st.unit = "month";
    st.interval = monthNth[1] ? Math.max(1, parseInt(monthNth[1], 10)) : 1;
    if ((ordRaw === "first" || ordRaw === "1st") && specRaw === "day") {
      st.monthOnMode = "first_day";
    } else if (ordRaw === "last" && specRaw === "day") {
      st.monthOnMode = "last_day";
    } else {
      st.monthOnMode = "nth";
      st.nthOrdinal = ordNorm(ordRaw);
      st.nthDaySpec = specRaw;
    }
    return;
  }

  if (r.includes("last day") && !r.includes("year")) {
    st.unit = "month";
    st.monthOnMode = "last_day";
    const m = r.match(/^every\s+(\d+)\s+months?/);
    if (m) st.interval = Math.max(1, parseInt(m[1], 10));
    return;
  }
  if ((r.includes("first day of") || r.includes("1st day of")) && r.includes("month")) {
    st.unit = "month";
    st.monthOnMode = "first_day";
    const m = r.match(/^every\s+(\d+)\s+months?/);
    if (m) st.interval = Math.max(1, parseInt(m[1], 10));
    return;
  }

  const m = r.match(/^every\s+(?:(\d+)\s+)?(weekday|workday|day|week|month|year)s?/);
  if (m) {
    st.interval = m[1] ? Math.max(1, parseInt(m[1], 10)) : 1;
    const u = m[2];
    if (u === "weekday" || u === "workday") st.unit = "weekday";
    else if (u === "day" || u === "week" || u === "month" || u === "year") st.unit = u;
  } else if (r.startsWith("every ")) {
    const rest = r.slice(6).trim();
    const parsedDays = new Set<number>();
    const dayNames = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
    for (const part of rest.split(/,\s*|\s+and\s+/)) {
      const idx = dayNames.findIndex((d) => part.trim().startsWith(d));
      if (idx >= 0) parsedDays.add(idx);
    }
    if (parsedDays.size > 0) {
      st.unit = "week";
      st.interval = 1;
      st.selectedDays = parsedDays;
      return;
    }
  }

  const onMatch = r.match(/\bon\s+(.+)$/);
  if (onMatch && st.unit === "week") {
    const parsedDays = new Set<number>();
    const dayNames = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
    for (const part of onMatch[1].split(/,\s*|\s+and\s+/)) {
      const idx = dayNames.findIndex((d) => part.trim().startsWith(d));
      if (idx >= 0) parsedDays.add(idx);
    }
    if (parsedDays.size > 0) st.selectedDays = parsedDays;
  }
}

function buildRepeatRule(st: RepeatDrawerState, refDate: Date): string {
  const prefix = st.basedOn === "completed" ? "every!" : "every";
  const n = Math.max(1, Math.floor(st.interval) || 1);
  const unitLabel = n === 1 ? st.unit : `${st.unit}s`;
  let rule = n === 1 ? `${prefix} ${st.unit}` : `${prefix} ${n} ${unitLabel}`;

  if (st.unit === "week" && st.selectedDays.size > 0) {
    const names = Array.from(st.selectedDays)
      .sort((a, b) => a - b)
      .map((d) => SHORT_DAYS[d]);
    rule += ` on ${names.join(", ")}`;
  } else if (st.unit === "month") {
    if (st.monthOnMode === "same") {
      const ord = formatOrdinal(refDate.getDate());
      rule = n === 1 ? `${prefix} month on the ${ord}` : `${prefix} ${n} months on the ${ord}`;
    } else if (st.monthOnMode === "first_day") {
      rule = n === 1 ? `${prefix} first day of the month` : `${prefix} ${n} months on the first day`;
    } else if (st.monthOnMode === "last_day") {
      rule = n === 1 ? `${prefix} last day of the month` : `${prefix} ${n} months on the last day`;
    } else if (st.monthOnMode === "nth") {
      rule = n === 1
        ? `${prefix} ${st.nthOrdinal} ${st.nthDaySpec} of the month`
        : `${prefix} ${n} months on the ${st.nthOrdinal} ${st.nthDaySpec}`;
    }
  } else if (st.unit === "year") {
    if (st.yearOnMode === "same") {
      rule = n === 1
        ? `${prefix} year on ${FULL_MONTHS[refDate.getMonth()]} ${formatOrdinal(refDate.getDate())}`
        : `${prefix} ${n} years on ${FULL_MONTHS[refDate.getMonth()]} ${formatOrdinal(refDate.getDate())}`;
    } else if (st.yearOnMode === "first_day") {
      rule = n === 1 ? `${prefix} first day of the year` : `${prefix} ${n} years on the first day`;
    } else if (st.yearOnMode === "last_day") {
      rule = n === 1 ? `${prefix} last day of the year` : `${prefix} ${n} years on the last day`;
    } else if (st.yearOnMode === "first_workday") {
      rule = n === 1 ? `${prefix} first workday of the year` : `${prefix} ${n} years on the first workday`;
    } else if (st.yearOnMode === "last_workday") {
      rule = n === 1 ? `${prefix} last workday of the year` : `${prefix} ${n} years on the last workday`;
    } else if (st.yearOnMode === "nth") {
      const monthName = FULL_MONTHS[st.yearMonthIdx];
      rule = n === 1
        ? `${prefix} year on the ${st.nthOrdinal} ${st.nthDaySpec} of ${monthName}`
        : `${prefix} ${n} years on the ${st.nthOrdinal} ${st.nthDaySpec} of ${monthName}`;
    }
  }

  if (st.endsMode === "date" && st.endDateISO) {
    rule += ` until ${st.endDateISO}`;
  }
  return rule;
}

function detectQuickRepeatPreset(rule: string | null, refDate: Date): QuickRepeatPreset {
  if (!rule || !rule.trim()) return null;
  const low = rule.trim().toLowerCase();
  const dowName = FULL_DAYS[refDate.getDay()].toLowerCase();
  const shortDow = SHORT_DAYS[refDate.getDay()].toLowerCase();
  const dayOrd = formatOrdinal(refDate.getDate()).toLowerCase();
  const monthName = FULL_MONTHS[refDate.getMonth()].toLowerCase();

  if (low === "daily" || low === "every day") return "daily";
  if (low === "weekdays" || low === "every weekday" || low === "every workday") return "weekdays";
  if (low === "weekly" || low === "every week" || low === `every week on ${dowName}` || low === `every week on ${shortDow}`) {
    return "weekly";
  }
  if (low === "monthly" || low === "every month" || low === `every month on the ${dayOrd}`) {
    return "monthly";
  }
  if (low === "yearly" || low === "annually" || low === "every year" || low === `every year on ${monthName} ${dayOrd}`) {
    return "yearly";
  }
  return "custom";
}

function renderRepeatDrawer(opts: {
  parent: HTMLElement;
  refDateISO: string;
  currentRule: string | null;
  drawerState: RepeatDrawerState;
  onApplyRule: (rule: string | null) => void;
  onRerender: () => void;
}): void {
  const { parent, refDateISO, currentRule, drawerState, onApplyRule, onRerender } = opts;
  const refDate = parseDateISO(refDateISO);
  const dowName = FULL_DAYS[refDate.getDay()];
  const dayOrd = formatOrdinal(refDate.getDate());
  const monthName = FULL_MONTHS[refDate.getMonth()];
  const activePreset = detectQuickRepeatPreset(currentRule, refDate);

  const drawer = parent.createDiv({ cls: "pt-repeat-drawer" });

  // 1. Touch-friendly Segmented Slider Bar: Daily | Weekly | Monthly | Yearly
  const quickSeg = drawer.createDiv({ cls: "pt-rep-seg" });
  const quickOptions: Array<{ id: "daily" | "weekly" | "monthly" | "yearly"; label: string; rule: string; detail: string }> = [
    { id: "daily", label: "Daily", rule: "Daily", detail: "Repeats every day" },
    { id: "weekly", label: "Weekly", rule: `every week on ${dowName}`, detail: `Every week on ${dowName}` },
    { id: "monthly", label: "Monthly", rule: `every month on the ${dayOrd}`, detail: `Every month on the ${dayOrd}` },
    { id: "yearly", label: "Yearly", rule: `every year on ${monthName} ${dayOrd}`, detail: `Every year on ${monthName} ${dayOrd}` },
  ];

  for (const q of quickOptions) {
    const isAct = !drawerState.customOpen && activePreset === q.id;
    const btn = quickSeg.createEl("button", {
      cls: `pt-rep-seg-btn ${isAct ? "is-active" : ""}`,
      text: q.label,
      attr: { type: "button", "aria-pressed": isAct ? "true" : "false" },
    });
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      drawerState.customOpen = false;
      syncRepeatDrawerFromRule(drawerState, refDateISO, q.rule);
      onApplyRule(q.rule);
    });
  }

  // 2. Secondary Touch Row: Weekdays quick toggle + Custom expandable disclosure
  const subRow = drawer.createDiv({ cls: "pt-rep-sub-actions" });

  const isWeekdays = !drawerState.customOpen && activePreset === "weekdays";
  const wdBtn = subRow.createEl("button", {
    cls: `pt-rep-pill-btn ${isWeekdays ? "is-active" : ""}`,
    attr: { type: "button", "aria-pressed": isWeekdays ? "true" : "false" },
  });
  wdBtn.createSpan({ text: "Weekdays" });
  wdBtn.createSpan({ cls: "pt-rep-pill-hint", text: "Mon–Fri" });
  wdBtn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    drawerState.customOpen = false;
    syncRepeatDrawerFromRule(drawerState, refDateISO, "Weekdays");
    onApplyRule("Weekdays");
  });

  const isCustomHighlighted = drawerState.customOpen || activePreset === "custom";
  const customBtn = subRow.createEl("button", {
    cls: `pt-rep-pill-btn pt-rep-custom-toggle ${isCustomHighlighted ? "is-active" : ""} ${drawerState.customOpen ? "is-expanded" : ""}`,
    attr: { type: "button", "aria-expanded": drawerState.customOpen ? "true" : "false" },
  });
  const customIco = customBtn.createSpan({ cls: "pt-rep-pill-ico" });
  setIcon(customIco, "sliders-horizontal");
  customBtn.createSpan({ text: "Custom" });
  const customChev = customBtn.createSpan({ cls: "pt-rep-pill-chev" });
  setIcon(customChev, "chevron-down");
  customBtn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    if (!drawerState.customOpen) {
      syncRepeatDrawerFromRule(drawerState, refDateISO, currentRule);
    }
    drawerState.customOpen = !drawerState.customOpen;
    onRerender();
  });

  // Contextual summary line when a quick preset is active and custom builder is closed
  if (!drawerState.customOpen && currentRule) {
    const matched = quickOptions.find((q) => q.id === activePreset);
    const summaryText = matched
      ? matched.detail
      : activePreset === "weekdays"
      ? "Every weekday (Mon – Fri)"
      : normalizeRecurrenceLabel(currentRule);
    drawer.createDiv({ cls: "pt-rep-summary", text: summaryText });
  }

  // 3. Level 2: Expanded Custom Pattern Builder (Pomodoro-style touch controls)
  if (!drawerState.customOpen) return;

  const customWrap = drawer.createDiv({ cls: "pt-rep-custom" });
  customWrap.createDiv({ cls: "pt-rep-divider" });

  let previewEl: HTMLElement | null = null;
  const updatePreview = () => {
    if (previewEl) previewEl.setText(normalizeRecurrenceLabel(buildRepeatRule(drawerState, refDate)));
  };

  // Every [ - N + ] Stepper row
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
      value: String(drawerState.interval),
      "aria-label": "Repeat interval",
    },
  });

  const incBtn = stepper.createEl("button", {
    cls: "pt-rep-step-btn",
    attr: { type: "button", "aria-label": "Increase interval" },
  });
  setIcon(incBtn, "plus");

  const commitInterval = (next: number) => {
    const clamped = Math.max(1, Math.min(365, Math.round(next)));
    drawerState.interval = clamped;
    numInput.value = String(clamped);
    updatePreview();
  };
  decBtn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    commitInterval(drawerState.interval - 1);
  });
  incBtn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    commitInterval(drawerState.interval + 1);
  });
  numInput.addEventListener("input", () => {
    const parsed = parseInt(numInput.value, 10);
    if (Number.isFinite(parsed) && parsed >= 1) {
      drawerState.interval = Math.min(365, parsed);
      updatePreview();
    }
  });
  numInput.addEventListener("change", () => {
    const parsed = parseInt(numInput.value, 10);
    commitInterval(Number.isFinite(parsed) ? parsed : drawerState.interval);
  });

  // Unit Segmented Slider Bar: Day | Week | Month | Year | Wkday
  const unitSeg = customWrap.createDiv({ cls: "pt-rep-seg pt-rep-unit-seg" });
  const units: Array<{ val: RepeatUnit; label: string }> = [
    { val: "day", label: "Day" },
    { val: "week", label: "Week" },
    { val: "month", label: "Month" },
    { val: "year", label: "Year" },
    { val: "weekday", label: "Wkday" },
  ];
  for (const u of units) {
    const isAct = drawerState.unit === u.val;
    const btn = unitSeg.createEl("button", {
      cls: `pt-rep-seg-btn ${isAct ? "is-active" : ""}`,
      text: u.label,
      attr: { type: "button", "aria-pressed": isAct ? "true" : "false" },
    });
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (drawerState.unit === u.val) return;
      drawerState.unit = u.val;
      onRerender();
    });
  }

  // Unit-specific touch controls
  if (drawerState.unit === "week") {
    const dowWrap = customWrap.createDiv({ cls: "pt-rep-dow-row" });
    const letters = ["S", "M", "T", "W", "T", "F", "S"];
    for (let i = 0; i < 7; i++) {
      const sel = drawerState.selectedDays.has(i);
      const btn = dowWrap.createEl("button", {
        cls: `pt-rep-dow-btn ${sel ? "is-selected" : ""}`,
        text: letters[i],
        attr: { type: "button", title: FULL_DAYS[i], "aria-label": FULL_DAYS[i], "aria-pressed": sel ? "true" : "false" },
      });
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (drawerState.selectedDays.has(i)) drawerState.selectedDays.delete(i);
        else drawerState.selectedDays.add(i);
        onRerender();
      });
    }
  }

  if (drawerState.unit === "month") {
    const onBlock = customWrap.createDiv({ cls: "pt-rep-subblock" });
    onBlock.createDiv({ cls: "pt-rep-sublbl", text: "On" });
    const mSeg = onBlock.createDiv({ cls: "pt-rep-seg" });
    const monthModes: Array<{ val: MonthOnMode; label: string }> = [
      { val: "same", label: formatOrdinal(refDate.getDate()) },
      { val: "first_day", label: "1st" },
      { val: "last_day", label: "Last" },
      { val: "nth", label: "Weekday" },
    ];
    for (const optDef of monthModes) {
      const isAct = drawerState.monthOnMode === optDef.val;
      const btn = mSeg.createEl("button", {
        cls: `pt-rep-seg-btn ${isAct ? "is-active" : ""}`,
        text: optDef.label,
        attr: { type: "button", "aria-pressed": isAct ? "true" : "false" },
      });
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        drawerState.monthOnMode = optDef.val;
        onRerender();
      });
    }

    if (drawerState.monthOnMode === "nth") {
      const ordSeg = onBlock.createDiv({ cls: "pt-rep-seg" });
      for (const ord of ["1st", "2nd", "3rd", "4th", "last"] as OrdinalVal[]) {
        const isAct = drawerState.nthOrdinal === ord;
        const btn = ordSeg.createEl("button", {
          cls: `pt-rep-seg-btn ${isAct ? "is-active" : ""}`,
          text: ord === "last" ? "Last" : ord,
          attr: { type: "button", "aria-pressed": isAct ? "true" : "false" },
        });
        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          drawerState.nthOrdinal = ord;
          onRerender();
        });
      }

      const daySel = onBlock.createEl("select", { cls: "pt-rep-select" });
      const daySpecs: Array<{ val: string; label: string }> = [
        { val: "day", label: "Day" },
        { val: "workday", label: "Workday" },
        ...FULL_DAYS.map((d) => ({ val: d, label: d })),
      ];
      for (const ds of daySpecs) {
        const opt = daySel.createEl("option", { text: ds.label, attr: { value: ds.val } });
        if (ds.val.toLowerCase() === drawerState.nthDaySpec.toLowerCase()) opt.selected = true;
      }
      daySel.addEventListener("change", () => {
        drawerState.nthDaySpec = daySel.value;
        updatePreview();
      });
    }
  }

  if (drawerState.unit === "year") {
    const onBlock = customWrap.createDiv({ cls: "pt-rep-subblock" });
    onBlock.createDiv({ cls: "pt-rep-sublbl", text: "On" });
    const yGrid = onBlock.createDiv({ cls: "pt-rep-chip-grid" });
    const yearModes: Array<{ val: YearOnMode; label: string }> = [
      { val: "same", label: `${SHORT_MONTHS[refDate.getMonth()]} ${refDate.getDate()}` },
      { val: "first_day", label: "Jan 1" },
      { val: "last_day", label: "Dec 31" },
      { val: "first_workday", label: "1st Workday" },
      { val: "last_workday", label: "Last Workday" },
      { val: "nth", label: "Nth Weekday" },
    ];
    for (const optDef of yearModes) {
      const isAct = drawerState.yearOnMode === optDef.val;
      const btn = yGrid.createEl("button", {
        cls: `pt-rep-chip-btn ${isAct ? "is-active" : ""}`,
        text: optDef.label,
        attr: { type: "button", "aria-pressed": isAct ? "true" : "false" },
      });
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        drawerState.yearOnMode = optDef.val;
        onRerender();
      });
    }

    if (drawerState.yearOnMode === "nth") {
      const ordSeg = onBlock.createDiv({ cls: "pt-rep-seg" });
      for (const ord of ["1st", "2nd", "3rd", "4th", "last"] as OrdinalVal[]) {
        const isAct = drawerState.nthOrdinal === ord;
        const btn = ordSeg.createEl("button", {
          cls: `pt-rep-seg-btn ${isAct ? "is-active" : ""}`,
          text: ord === "last" ? "Last" : ord,
          attr: { type: "button", "aria-pressed": isAct ? "true" : "false" },
        });
        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          drawerState.nthOrdinal = ord;
          onRerender();
        });
      }

      const pairRow = onBlock.createDiv({ cls: "pt-rep-pair-row" });
      const daySel = pairRow.createEl("select", { cls: "pt-rep-select" });
      const daySpecs: Array<{ val: string; label: string }> = [
        { val: "day", label: "Day" },
        { val: "workday", label: "Workday" },
        ...FULL_DAYS.map((d) => ({ val: d, label: d })),
      ];
      for (const ds of daySpecs) {
        const opt = daySel.createEl("option", { text: ds.label, attr: { value: ds.val } });
        if (ds.val.toLowerCase() === drawerState.nthDaySpec.toLowerCase()) opt.selected = true;
      }
      daySel.addEventListener("change", () => {
        drawerState.nthDaySpec = daySel.value;
        updatePreview();
      });

      const monthSel = pairRow.createEl("select", { cls: "pt-rep-select" });
      FULL_MONTHS.forEach((mName, idx) => {
        const opt = monthSel.createEl("option", { text: mName, attr: { value: String(idx) } });
        if (idx === drawerState.yearMonthIdx) opt.selected = true;
      });
      monthSel.addEventListener("change", () => {
        drawerState.yearMonthIdx = parseInt(monthSel.value, 10) || 0;
        updatePreview();
      });
    }
  }

  customWrap.createDiv({ cls: "pt-rep-divider" });

  // Based on: Scheduled | Completed
  const basedRow = customWrap.createDiv({ cls: "pt-rep-row" });
  basedRow.createSpan({ cls: "pt-rep-lbl", text: "Based on" });
  const basedSeg = basedRow.createDiv({ cls: "pt-rep-seg pt-rep-mini-seg" });
  for (const b of [
    { val: "scheduled" as const, label: "Scheduled" },
    { val: "completed" as const, label: "Completed" },
  ]) {
    const isAct = drawerState.basedOn === b.val;
    const btn = basedSeg.createEl("button", {
      cls: `pt-rep-seg-btn ${isAct ? "is-active" : ""}`,
      text: b.label,
      attr: { type: "button", "aria-pressed": isAct ? "true" : "false" },
    });
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      drawerState.basedOn = b.val;
      onRerender();
    });
  }

  // Ends: Never | On Date
  const endsRow = customWrap.createDiv({ cls: "pt-rep-row" });
  endsRow.createSpan({ cls: "pt-rep-lbl", text: "Ends" });
  const endsSeg = endsRow.createDiv({ cls: "pt-rep-seg pt-rep-mini-seg" });
  for (const em of [
    { val: "never" as const, label: "Never" },
    { val: "date" as const, label: "On Date" },
  ]) {
    const isAct = drawerState.endsMode === em.val;
    const btn = endsSeg.createEl("button", {
      cls: `pt-rep-seg-btn ${isAct ? "is-active" : ""}`,
      text: em.label,
      attr: { type: "button", "aria-pressed": isAct ? "true" : "false" },
    });
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      drawerState.endsMode = em.val;
      onRerender();
    });
  }

  if (drawerState.endsMode === "date") {
    const dateInp = customWrap.createEl("input", {
      cls: "pt-rep-date-input",
      attr: { type: "date", value: drawerState.endDateISO, "aria-label": "End date" },
    });
    dateInp.addEventListener("change", () => {
      drawerState.endDateISO = dateInp.value;
      updatePreview();
    });
  }

  // Live preview + Apply actions
  previewEl = customWrap.createDiv({
    cls: "pt-rep-preview",
    text: normalizeRecurrenceLabel(buildRepeatRule(drawerState, refDate)),
  });

  const actionRow = customWrap.createDiv({ cls: "pt-rep-actions" });
  if (currentRule) {
    const clearBtn = actionRow.createEl("button", {
      cls: "pt-rep-clear-btn",
      text: "Clear",
      attr: { type: "button" },
    });
    clearBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      drawerState.customOpen = false;
      onApplyRule(null);
    });
  }
  const applyBtn = actionRow.createEl("button", {
    cls: "pt-rep-apply-btn",
    text: "Apply Pattern",
    attr: { type: "button" },
  });
  applyBtn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    const nextRule = buildRepeatRule(drawerState, refDate);
    drawerState.customOpen = false;
    onApplyRule(nextRule);
  });
}

export function openDatePopover(opts: {
  app: App;
  triggerEl: HTMLElement | null;
  clientX: number;
  clientY: number;
  accentColor: string;
  dueDate: string | null;
  dueTime?: string | null;
  recurrence?: string | null;
  showTime?: boolean;
  showRepeat?: boolean;
  closeOnDateSelect?: boolean;
  onChange: (next: DatePickerValue) => void | Promise<void>;
  onClose?: () => void;
}): () => void {
  const showTime = opts.showTime ?? true;
  const showRepeat = opts.showRepeat ?? true;
  const closeOnDateSelect = opts.closeOnDateSelect ?? (!showTime && !showRepeat);

  const rect = opts.triggerEl?.getBoundingClientRect();
  const anchorLeft = rect ? rect.left : opts.clientX;
  const anchorTop = rect ? rect.bottom + 6 : opts.clientY + 6;
  const hostEl = (opts.triggerEl?.closest(".modal-container") as HTMLElement | null) ?? document.body;
  const pop = hostEl.createDiv({ cls: "pt-col-popover pt-date-picker-pop" });
  pop.addEventListener("mousedown", (ev) => ev.stopPropagation());
  pop.addEventListener("click", (ev) => ev.stopPropagation());
  pop.setCssProps({
    "--pt-accent": opts.accentColor || "#3f4a5a",
    "--pt-col-pop-left": `${Math.round(anchorLeft)}px`,
    "--pt-col-pop-top": `${Math.round(anchorTop)}px`,
  });

  const state: DatePickerValue = {
    dueDate: opts.dueDate ?? null,
    dueTime: opts.dueTime ?? null,
    recurrence: opts.recurrence ?? null,
  };

  const refInit = state.dueDate ? parseDateISO(state.dueDate) : new Date();
  let calYear = refInit.getFullYear();
  let calMonth = refInit.getMonth();
  let editingTime = false;
  const repeatDrawer = createRepeatDrawerState(state.dueDate || todayISO(), state.recurrence);
  let closed = false;

  const popScope = new Scope();
  popScope.register([], "Escape", () => {
    cleanup();
    return false;
  });
  opts.app.keymap.pushScope(popScope);

  const cleanup = () => {
    if (closed) return;
    closed = true;
    opts.app.keymap.popScope(popScope);
    document.removeEventListener("mousedown", onOutside);
    window.removeEventListener("keydown", onKey, true);
    pop.remove();
    opts.onClose?.();
  };

  const clampPosition = () => {
    const popRect = pop.getBoundingClientRect();
    const clampedLeft = Math.max(12, Math.min(anchorLeft, window.innerWidth - popRect.width - 12));
    const clampedTop = Math.max(12, Math.min(anchorTop, window.innerHeight - popRect.height - 12));
    pop.setCssProps({
      "--pt-col-pop-left": `${Math.round(clampedLeft)}px`,
      "--pt-col-pop-top": `${Math.round(clampedTop)}px`,
    });
  };

  const emit = (closeAfter = false) => {
    void opts.onChange({ ...state });
    if (closeAfter) {
      cleanup();
    } else {
      render();
    }
  };

  const render = () => {
    pop.empty();
    const today = todayISO();
    const tomorrow = formatDateISO(addDays(parseDateISO(today), 1));
    const nextMon = nextWeekdayISO(1, 1);
    const nextSat = nextWeekdayISO(6, 1);

    const picker = pop.createDiv({ cls: "pt-date-picker" });

    // Natural language input
    const nlInput = picker.createEl("input", {
      cls: "pt-dp-nl-input",
      attr: {
        type: "text",
        placeholder: showRepeat ? "Type date or pattern" : "Type date (e.g. next Fri)",
        value: state.recurrence || "",
      },
    });
    nlInput.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      e.stopPropagation();
      const raw = nlInput.value.trim();
      if (!raw) return;
      const parsed = parseQuickAdd(`placeholder ${raw}`);
      state.dueDate = parsed.dueDate ?? state.dueDate ?? today;
      if (showTime && parsed.dueTime) state.dueTime = parsed.dueTime;
      if (showRepeat) {
        state.recurrence =
          parsed.recurrence ?? (/^every!?\s+/i.test(raw) ? raw : state.recurrence);
      }
      if (state.dueDate) {
        const d = parseDateISO(state.dueDate);
        calYear = d.getFullYear();
        calMonth = d.getMonth();
      }
      emit(closeOnDateSelect);
    });

    // Quick Presets
    const presetsWrap = picker.createDiv({ cls: "pt-dp-presets" });
    const presets: Array<{ label: string; sub: string; icon: string; color: string; date: string | null }> = [
      { label: "Today", sub: SHORT_DAYS[parseDateISO(today).getDay()], icon: "calendar-check-2", color: "#299438", date: today },
      { label: "Tomorrow", sub: SHORT_DAYS[parseDateISO(tomorrow).getDay()], icon: "sun", color: "#eb8909", date: tomorrow },
      { label: "Next Week", sub: formatShortPresetDate(nextMon), icon: "calendar-arrow-up", color: "#7856c2", date: nextMon },
      { label: "Next Weekend", sub: formatShortPresetDate(nextSat), icon: "sofa", color: "#246fe0", date: nextSat },
      { label: "No Date", sub: "", icon: "ban", color: "var(--text-muted)", date: null },
    ];

    for (const p of presets) {
      const btn = presetsWrap.createEl("button", { cls: "pt-dp-preset", attr: { type: "button" } });
      const ico = btn.createSpan({ cls: "pt-dp-preset-ico" });
      setIcon(ico, p.icon);
      ico.setCssProps({ color: p.color });
      btn.createSpan({ cls: "pt-dp-preset-label", text: p.label });
      if (p.sub) btn.createSpan({ cls: "pt-dp-preset-sub", text: p.sub });
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        state.dueDate = p.date;
        if (p.date === null) {
          state.dueTime = null;
          state.recurrence = null;
        } else {
          const d = parseDateISO(p.date);
          calYear = d.getFullYear();
          calMonth = d.getMonth();
        }
        emit(closeOnDateSelect);
      });
    }

    // Mini Month Calendar
    const calWrap = picker.createDiv({ cls: "pt-dp-cal" });
    const calHead = calWrap.createDiv({ cls: "pt-dp-cal-head" });
    calHead.createSpan({
      cls: "pt-dp-cal-month",
      text: `${SHORT_MONTHS[calMonth]} ${calYear}`,
    });
    const nav = calHead.createDiv({ cls: "pt-dp-cal-nav" });
    const prevBtn = nav.createEl("button", { cls: "pt-mini-btn", attr: { type: "button", title: "Previous month" } });
    setIcon(prevBtn, "chevron-left");
    prevBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      calMonth--;
      if (calMonth < 0) {
        calMonth = 11;
        calYear--;
      }
      render();
    });
    const todayDotBtn = nav.createEl("button", { cls: "pt-mini-btn", attr: { type: "button", title: "Jump to today" } });
    setIcon(todayDotBtn, "circle");
    todayDotBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const now = new Date();
      calYear = now.getFullYear();
      calMonth = now.getMonth();
      render();
    });
    const nextBtn = nav.createEl("button", { cls: "pt-mini-btn", attr: { type: "button", title: "Next month" } });
    setIcon(nextBtn, "chevron-right");
    nextBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      calMonth++;
      if (calMonth > 11) {
        calMonth = 0;
        calYear++;
      }
      render();
    });

    const dowRow = calWrap.createDiv({ cls: "pt-dp-dow" });
    for (const d of ["S", "M", "T", "W", "T", "F", "S"]) {
      dowRow.createSpan({ text: d });
    }

    const firstOfMonth = new Date(calYear, calMonth, 1);
    const startOffset = firstOfMonth.getDay();
    const gridStart = new Date(calYear, calMonth, 1 - startOffset);
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
    const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;

    const daysGrid = calWrap.createDiv({ cls: "pt-dp-days" });
    for (let i = 0; i < totalCells; i++) {
      const cellDate = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
      const cellISO = formatDateISO(cellDate);
      const isOutside = cellDate.getMonth() !== calMonth;
      const isCellToday = cellISO === today;
      const isSelected = cellISO === state.dueDate;

      const dayBtn = daysGrid.createEl("button", {
        cls: `pt-dp-day ${isOutside ? "is-outside" : ""} ${isCellToday ? "is-today" : ""} ${isSelected ? "is-selected" : ""}`,
        text: String(cellDate.getDate()),
        attr: { type: "button" },
      });
      dayBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        state.dueDate = cellISO;
        emit(closeOnDateSelect);
      });
    }

    // Footer: Time + Repeat buttons
    if (showTime || showRepeat) {
      const footer = picker.createDiv({ cls: "pt-dp-footer" });

      if (showTime) {
        const timeRow = footer.createDiv({ cls: "pt-dp-foot-btn" });
        if (editingTime) {
          const clockIco = timeRow.createSpan({ cls: "pt-dp-preset-ico" });
          setIcon(clockIco, "clock");
          const timeInput = timeRow.createEl("input", {
            cls: "pt-dp-time-input",
            attr: { type: "time", value: state.dueTime || "09:00" },
          });
          timeInput.addEventListener("change", () => {
            editingTime = false;
            state.dueTime = timeInput.value || null;
            if (state.dueTime && !state.dueDate) state.dueDate = today;
            emit(false);
          });
          timeInput.addEventListener("blur", () => {
            editingTime = false;
            render();
          });
          window.setTimeout(() => timeInput.focus(), 10);
        } else {
          const timeBtn = timeRow.createEl("button", { cls: "pt-dp-foot-trigger", attr: { type: "button" } });
          const clockIco = timeBtn.createSpan({ cls: "pt-dp-preset-ico" });
          setIcon(clockIco, "clock");
          timeBtn.createSpan({ text: state.dueTime ? formatHumanTime(state.dueTime) : "Time" });
          timeBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            editingTime = true;
            render();
          });
          if (state.dueTime) {
            const clearTime = timeRow.createEl("button", {
              cls: "pt-dp-clear-x",
              text: "×",
              attr: { type: "button", title: "Clear time" },
            });
            clearTime.addEventListener("click", (ev) => {
              ev.stopPropagation();
              state.dueTime = null;
              emit(false);
            });
          }
        }
      }

      if (showRepeat) {
        pop.toggleClass("is-repeat-open", repeatDrawer.open);
        const repRow = footer.createDiv({ cls: `pt-dp-foot-btn pt-dp-rep-row ${repeatDrawer.open ? "is-open" : ""}` });
        const repBtn = repRow.createEl("button", {
          cls: "pt-dp-foot-trigger",
          attr: { type: "button", "aria-expanded": repeatDrawer.open ? "true" : "false" },
        });
        const repIco = repBtn.createSpan({ cls: "pt-dp-preset-ico" });
        setIcon(repIco, "repeat");
        repBtn.createSpan({
          cls: "pt-dp-rep-text",
          text: state.recurrence ? normalizeRecurrenceLabel(state.recurrence) : "Repeat",
        });
        const repChev = repBtn.createSpan({ cls: "pt-dp-rep-chev" });
        setIcon(repChev, "chevron-down");
        repBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          repeatDrawer.open = !repeatDrawer.open;
          if (repeatDrawer.open) {
            const refISO = state.dueDate || today;
            syncRepeatDrawerFromRule(repeatDrawer, refISO, state.recurrence);
            repeatDrawer.customOpen = detectQuickRepeatPreset(state.recurrence, parseDateISO(refISO)) === "custom";
          } else {
            repeatDrawer.customOpen = false;
          }
          render();
        });
        if (state.recurrence) {
          const clearRep = repRow.createEl("button", {
            cls: "pt-dp-clear-x",
            text: "×",
            attr: { type: "button", title: "Clear repeat" },
          });
          clearRep.addEventListener("click", (ev) => {
            ev.stopPropagation();
            state.recurrence = null;
            repeatDrawer.customOpen = false;
            emit(false);
          });
        }

        if (repeatDrawer.open) {
          renderRepeatDrawer({
            parent: footer,
            refDateISO: state.dueDate || today,
            currentRule: state.recurrence,
            drawerState: repeatDrawer,
            onApplyRule: (rule) => {
              if (rule) state.dueDate = state.dueDate || today;
              state.recurrence = rule;
              emit(false);
            },
            onRerender: () => render(),
          });
        }
      }
    }

    window.requestAnimationFrame(() => {
      clampPosition();
      if (repeatDrawer.open) {
        const drawerEl = pop.querySelector(".pt-repeat-drawer");
        if (drawerEl instanceof HTMLElement) {
          drawerEl.scrollIntoView({ block: "nearest" });
        }
      }
    });
  };

  const onOutside = (ev: MouseEvent) => {
    const target = ev.target as HTMLElement | null;
    if (target && (pop.contains(target) || target.closest(".menu"))) {
      return;
    }
    cleanup();
  };

  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation();
      cleanup();
    }
  };

  document.addEventListener("mousedown", onOutside);
  window.addEventListener("keydown", onKey, true);

  render();
  return cleanup;
}

export function attachModalCornerResizer(
  modalEl: HTMLElement,
  opts?: { minWidth?: number; minHeight?: number }
): () => void {
  const minW = opts?.minWidth ?? 480;
  const minH = opts?.minHeight ?? 320;
  modalEl.addClass("pt-modal-resizable");

  const existing = modalEl.querySelector(":scope > .pt-modal-resize-handle");
  if (existing) existing.remove();

  const handle = modalEl.createDiv({
    cls: "pt-modal-resize-handle",
    attr: { title: "Drag to resize", "aria-label": "Drag to resize dialog" },
  });

  let activeMove: ((ev: PointerEvent) => void) | null = null;
  let activeUp: ((ev: PointerEvent) => void) | null = null;

  const stopDrag = () => {
    if (activeMove) {
      window.removeEventListener("pointermove", activeMove);
      activeMove = null;
    }
    if (activeUp) {
      window.removeEventListener("pointerup", activeUp);
      window.removeEventListener("pointercancel", activeUp);
      activeUp = null;
    }
    modalEl.removeClass("is-resizing");
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const rect = modalEl.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const startW = rect.width;
    const startH = rect.height;

    modalEl.addClass("is-resized", "is-resizing");
    modalEl.setCssProps({
      width: `${Math.round(startW)}px`,
      height: `${Math.round(startH)}px`,
    });

    activeMove = (ev: PointerEvent) => {
      const maxW = Math.floor(window.innerWidth * 0.96);
      const maxH = Math.floor(window.innerHeight * 0.92);
      // Obsidian modals are flex-centered, so dragging the bottom-right corner grows symmetrically or directly depending on layout;
      // use 1x delta clamped cleanly so the corner tracks naturally without jumping.
      const nextW = Math.max(minW, Math.min(maxW, Math.round(startW + (ev.clientX - startX))));
      const nextH = Math.max(minH, Math.min(maxH, Math.round(startH + (ev.clientY - startY))));
      modalEl.setCssProps({
        width: `${nextW}px`,
        height: `${nextH}px`,
      });
    };

    activeUp = () => {
      stopDrag();
    };

    window.addEventListener("pointermove", activeMove);
    window.addEventListener("pointerup", activeUp);
    window.addEventListener("pointercancel", activeUp);
  };

  handle.addEventListener("pointerdown", onPointerDown);

  return () => {
    stopDrag();
    handle.removeEventListener("pointerdown", onPointerDown);
    handle.remove();
    modalEl.removeClass("pt-modal-resizable", "is-resized", "is-resizing");
  };
}

class RecurrencePickerModal extends Modal {
  private refDateISO: string;
  private currentRule: string | null;
  private accentColor: string;
  private drawerState: RepeatDrawerState;
  private onApply: (rule: string | null) => Promise<void>;

  constructor(
    app: App,
    opts: {
      refDateISO: string;
      currentRule: string | null;
      accentColor: string;
      onApply: (rule: string | null) => Promise<void>;
    }
  ) {
    super(app);
    this.refDateISO = opts.refDateISO;
    this.currentRule = opts.currentRule;
    this.accentColor = opts.accentColor || "#3f4a5a";
    this.onApply = opts.onApply;
    this.drawerState = createRepeatDrawerState(this.refDateISO, this.currentRule);
    this.drawerState.open = true;
    const preset = detectQuickRepeatPreset(this.currentRule, parseDateISO(this.refDateISO));
    this.drawerState.customOpen = preset === "custom";
  }

  onOpen(): void {
    this.modalEl.addClass("pt-custom-repeat-shell", "pt-rec-mini-modal-shell");
    this.contentEl.setCssProps({
      "--pt-accent": this.accentColor,
      "--pt-accent-soft": `color-mix(in srgb, ${this.accentColor} 12%, transparent)`,
    });
    this.render();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private render(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("pt-rec-mini-modal");

    const header = contentEl.createDiv({ cls: "pt-rec-mini-head" });
    const iconWrap = header.createSpan({ cls: "pt-rec-mini-head-ico", attr: { "aria-hidden": "true" } });
    setIcon(iconWrap, "repeat");
    const titleGroup = header.createDiv({ cls: "pt-rec-mini-head-copy" });
    titleGroup.createDiv({ cls: "pt-rec-mini-title", text: "Repeat" });
    const refHuman = formatHumanDate(this.refDateISO);
    const refShort = formatShortPresetDate(this.refDateISO);
    const subText = refHuman === refShort ? `Based on ${refShort}` : `Based on ${refHuman} · ${refShort}`;
    titleGroup.createDiv({ cls: "pt-rec-mini-sub", text: subText });

    const body = contentEl.createDiv({ cls: "pt-rec-mini-body" });
    renderRepeatDrawer({
      parent: body,
      refDateISO: this.refDateISO,
      currentRule: this.currentRule,
      drawerState: this.drawerState,
      onApplyRule: (rule) => {
        void (async () => {
          await this.onApply(rule);
          this.close();
        })();
      },
      onRerender: () => this.render(),
    });

    if (this.currentRule && !this.drawerState.customOpen) {
      const footer = contentEl.createDiv({ cls: "pt-rec-mini-footer" });
      const clearBtn = footer.createEl("button", {
        cls: "pt-rep-clear-btn pt-rec-mini-clear-btn",
        text: "Remove Repeat",
        attr: { type: "button" },
      });
      clearBtn.addEventListener("click", () => {
        void (async () => {
          await this.onApply(null);
          this.close();
        })();
      });
    }
  }
}

export class TaskDetailModal extends Modal {
  private plugin: PureTasksPlugin;
  private taskPath: string;
  private task: PureTask;
  private allTasks: PureTask[];
  private projects: PureProject[];
  private onChanged: () => Promise<void>;

  private datePickerOpen = false;
  private openedFromPureNode = false;
  private calYear: number;
  private calMonth: number;
  private addingSubtask = false;
  private activeTagsPopoverCleanup: (() => void) | null = null;
  private resizeCleanup: (() => void) | null = null;
  private addingType = false;
  private editingTime = false;
  private repeatDrawer: RepeatDrawerState;
  private noteBody = "";
  private noteBodyLoaded = false;
  private noteSavedFlash = false;
  private editingNotes = false;
  private mdComponent: Component | null = null;
  private aiPanelOpen = false;
  private aiPrompt = "";
  private aiResult: TaskAiResult | null = null;
  private aiLoading = false;
  private aiTagSuggestions: string[] = [];
  private aiTagLoading = false;

  constructor(
    app: App,
    plugin: PureTasksPlugin,
    task: PureTask,
    allTasks: PureTask[],
    projects: PureProject[],
    onChanged: () => Promise<void>,
    openDatePicker = false,
    openedFromPureNode = false
  ) {
    super(app);
    this.plugin = plugin;
    this.task = task;
    this.taskPath = task.filePath;
    this.allTasks = allTasks;
    this.projects = projects;
    this.onChanged = onChanged;
    this.datePickerOpen = openDatePicker;
    this.openedFromPureNode = openedFromPureNode;

    const refDate = task.dueDate ? parseDateISO(task.dueDate) : new Date();
    this.calYear = refDate.getFullYear();
    this.calMonth = refDate.getMonth();
    this.repeatDrawer = createRepeatDrawerState(task.dueDate || todayISO(), task.recurrence);
  }

  onOpen(): void {
    this.modalEl.addClass("pt-detail-modal-shell");
    this.resizeCleanup = attachModalCornerResizer(this.modalEl, { minWidth: 540, minHeight: 360 });
    const accent = this.plugin.settings.accentColor || "#3f4a5a";
    const cssProps: Record<string, string> = {
      "--pt-accent": accent,
      "--pt-accent-soft": `color-mix(in srgb, ${accent} 12%, transparent)`,
    };
    const pColors = this.plugin.settings.priorityColors || DEFAULT_PRIORITY_COLORS;
    for (const lvl of [0, 1, 2, 3, 4] as PriorityLevel[]) {
      cssProps[`--pt-prio-${lvl}`] = pColors[lvl] || DEFAULT_PRIORITY_COLORS[lvl];
    }
    this.contentEl.setCssProps(cssProps);
    this.render();
    void this.loadNoteBody();
  }

  onClose(): void {
    this.activeTagsPopoverCleanup?.();
    this.activeTagsPopoverCleanup = null;
    this.resizeCleanup?.();
    this.resizeCleanup = null;
    if (this.mdComponent) {
      this.mdComponent.unload();
      this.mdComponent = null;
    }
    this.contentEl.empty();
  }

  private async loadNoteBody(): Promise<void> {
    this.noteBody = await readTaskNoteBody(this.app, this.task);
    this.noteBodyLoaded = true;
    this.render();
  }

  private collectVaultTags(): string[] {
    const set = new Set<string>();
    for (const t of this.allTasks) {
      for (const tg of t.tags) set.add(tg);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }

  private async runAiAssistant(instruction: string): Promise<void> {
    const trimmed = instruction.trim();
    if (!trimmed) return;
    this.aiPrompt = trimmed;
    this.aiLoading = true;
    this.aiPanelOpen = true;
    this.render();
    try {
      const body = this.noteBodyLoaded ? this.noteBody : await readTaskNoteBody(this.app, this.task);
      this.aiResult = await askTaskAssistant(this.plugin.settings, this.task, trimmed, {
        noteBody: body,
        existingVaultTags: this.collectVaultTags(),
      });
      const hasAnything =
        Boolean(this.aiResult.noteContent) ||
        Boolean(this.aiResult.subtasks?.length) ||
        Boolean(this.aiResult.tags?.length);
      if (!hasAnything) {
        new Notice("AI returned no changes for this prompt.", 0);
      }
    } catch (err) {
      new Notice(err instanceof Error ? err.message : String(err), 0);
    } finally {
      this.aiLoading = false;
      this.render();
    }
  }

  private async reloadTask(newPath?: string): Promise<void> {
    if (newPath) this.taskPath = newPath;
    // Brief yield so Obsidian's metadataCache reflects frontmatter changes
    await new Promise((r) => window.setTimeout(r, 80));
    const data = await loadVaultData(this.app, this.plugin.settings);
    this.allTasks = data.tasks;
    this.projects = data.projects;
    const found = data.tasks.find((t) => t.filePath === this.taskPath);
    if (found) {
      this.task = found;
    }
    this.noteBody = await readTaskNoteBody(this.app, this.task);
    this.noteBodyLoaded = true;
    await this.onChanged();
    this.render();
  }

  private render(): void {
    if (this.mdComponent) {
      this.mdComponent.unload();
    }
    this.mdComponent = new Component();
    this.mdComponent.load();

    const { contentEl } = this;
    const prevGridScroll = contentEl.querySelector(".pt-detail-grid")?.scrollTop ?? 0;
    const prevLeftScroll = contentEl.querySelector(".pt-detail-left")?.scrollTop ?? 0;
    const prevRightScroll = contentEl.querySelector(".pt-detail-right")?.scrollTop ?? 0;
    contentEl.empty();
    contentEl.addClass("pt-detail-modal");

    const task = this.task;
    const currentProj = this.projects.find((p) => p.folderPath === task.projectFolder);

    // --- TOP HEADER BAR ---
    const topBar = contentEl.createDiv({ cls: "pt-detail-top" });
    const crumb = topBar.createDiv({ cls: "pt-detail-crumb" });
    const crumbIco = crumb.createSpan({ cls: "pt-detail-crumb-ico" });
    setIcon(crumbIco, currentProj?.icon || (currentProj?.isInbox ? "inbox" : "hash"));
    if (currentProj && !this.plugin.settings.monochromeSidebar) {
      crumbIco.setCssProps({ color: currentProj.color });
    }
    crumb.createSpan({ text: task.projectName });
    if (task.section) {
      crumb.createSpan({ cls: "pt-detail-crumb-sep", text: "/" });
      crumb.createSpan({ text: task.section });
    }

    const topActs = topBar.createDiv({ cls: "pt-detail-top-acts" });

    // Optional Pure Node integration: show Mind Map button if Pure Node plugin is installed/enabled
    const pluginsApi = (
      this.app as unknown as {
        plugins?: { enabledPlugins?: Set<string>; getPlugin?: (id: string) => unknown };
      }
    ).plugins;
    const hasPureNode = Boolean(
      pluginsApi?.enabledPlugins?.has("pure-node") || pluginsApi?.getPlugin?.("pure-node")
    );
    if (this.openedFromPureNode) {
      const openTasksBtn = topActs.createEl("button", {
        cls: "pt-header-icon-btn",
        attr: { title: "Open in Pure Tasks", "aria-label": "Open in Pure Tasks" },
      });
      setIcon(openTasksBtn, "check-circle-2");
      openTasksBtn.addEventListener("click", () => {
        void (async () => {
          this.close();
          await this.plugin.openFileInPureTasksView(this.taskPath);
        })();
      });
    } else if (hasPureNode) {
      const openNodeBtn = topActs.createEl("button", {
        cls: "pt-header-icon-btn",
        attr: { title: "Open in Pure Node", "aria-label": "Open in Pure Node" },
      });
      setIcon(openNodeBtn, "git-fork");
      openNodeBtn.addEventListener("click", () => {
        void (async () => {
          this.close();
          await this.plugin.openFileInPureNode(this.taskPath);
        })();
      });
    }

    const openNoteBtn = topActs.createEl("button", {
      cls: "pt-header-icon-btn",
      attr: { title: "Open Markdown note", "aria-label": "Open Markdown note" },
    });
    setIcon(openNoteBtn, "file-text");
    openNoteBtn.addEventListener("click", () => {
      this.close();
      void this.app.workspace.openLinkText(task.filePath, "", false);
    });

    const delBtn = topActs.createEl("button", {
      cls: "pt-header-icon-btn pt-mini-danger",
      attr: { title: "Delete task", "aria-label": "Delete task" },
    });
    setIcon(delBtn, "trash-2");
    delBtn.addEventListener("click", () => { void (async () => {
      await deleteTask(this.app, task);
      this.close();
      await this.onChanged();
    })(); });



    // --- TWO-COLUMN BODY ---
    const grid = contentEl.createDiv({ cls: "pt-detail-grid" });
    const leftPane = grid.createDiv({ cls: "pt-detail-left" });
    const rightPane = grid.createDiv({ cls: "pt-detail-right" });

    // --- LEFT PANE: Title + Subtasks ---
    const titleRow = leftPane.createDiv({ cls: "pt-detail-title-row" });
    const cb = titleRow.createEl("button", {
      cls: `pt-check pt-check-p${task.priority} ${task.completed ? "is-checked" : ""}`,
      attr: { "aria-label": `Complete ${task.title}` },
    });
    cb.addEventListener("click", () => { void (async () => {
      await toggleTaskComplete(this.app, task);
      await this.reloadTask();
    })(); });

    const titleInput = titleRow.createEl("input", {
      cls: `pt-detail-title-input ${task.completed ? "is-done" : ""}`,
      attr: { type: "text", value: task.title, "aria-label": "Task title" },
    });
    const commitTitle = async () => {
      const next = titleInput.value.trim();
      if (!next || next === task.title) {
        titleInput.value = task.title;
        return;
      }
      const nextPath = await renameTask(this.app, task, next);
      await this.reloadTask(nextPath);
    };
    titleInput.addEventListener("blur", () => { void commitTitle(); });
    titleInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        titleInput.blur();
      }
    });

    if (isAiEnabled(this.plugin.settings)) {
      const aiBtn = titleRow.createEl("button", {
        cls: `pt-inline-add-btn pt-ai-sub-btn pt-ai-title-btn ${this.aiPanelOpen ? "is-active" : ""}`,
        attr: { title: "Ask AI about this task" },
      });
      const aiIco = aiBtn.createSpan({ cls: "pt-inline-add-ico" });
      setIcon(aiIco, "sparkles");
      aiBtn.createSpan({ text: this.aiLoading ? "Thinking..." : "Ask AI" });
      aiBtn.addEventListener("click", () => {
        new PureAiModal(this.app, {
          title: "Pure Tasks AI",
          targetLabel: "Task",
          targetValue: task.title,
          placeholder: "Pick an AI Skill above or ask AI to break down, plan, or tag this task...",
          settings: this.plugin.settings,
          saveSettings: () => this.plugin.saveSettings(),
          defaultSkills: TASK_AI_SKILLS,
          onRun: async (instruction) => {
            const body = this.noteBodyLoaded
              ? this.noteBody
              : await readTaskNoteBody(this.app, this.task);
            const res = await askTaskAssistant(this.plugin.settings, this.task, instruction, {
              noteBody: body,
              existingVaultTags: this.collectVaultTags(),
            });
            const hasAnything =
              Boolean(res.noteContent) ||
              Boolean(res.subtasks?.length) ||
              Boolean(res.tags?.length);
            if (!hasAnything) {
              return { emptyMessage: "AI returned no changes for this prompt." };
            }
            this.aiPrompt = instruction;
            this.aiResult = res;
            this.aiPanelOpen = true;
            this.render();
            return { close: true };
          },
        }).open();
      });
    }

    // Subtasks
    const subWrap = leftPane.createDiv({ cls: "pt-detail-subtasks" });
    if (task.subtasks.length > 0) {
      const doneCount = task.subtasks.filter((s) => s.completed).length;
      const subHeadRow = subWrap.createDiv({ cls: "pt-detail-section-head" });
      subHeadRow.createSpan({ cls: "pt-detail-sub-head", text: "Sub-tasks" });
      subHeadRow.createSpan({
        cls: "pt-detail-sub-count",
        text: `${doneCount}/${task.subtasks.length}`,
      });
      let lastHeading: string | undefined = undefined;
      for (const sub of task.subtasks) {
        if (sub.heading && sub.heading !== lastHeading) {
          subWrap.createDiv({ cls: "pt-subtask-heading", text: sub.heading });
          lastHeading = sub.heading;
        }
        const sRow = subWrap.createDiv({ cls: `pt-subtask-row ${sub.completed ? "is-done" : ""}` });
        const sCb = sRow.createEl("button", {
          cls: `pt-subtask-check ${sub.completed ? "is-checked" : ""}`,
          attr: { "aria-label": `Toggle subtask ${sub.title}` },
        });
        sCb.addEventListener("click", () => { void (async () => {
          await toggleSubtask(this.app, task, sub);
          await this.reloadTask();
        })(); });
        const sText = sRow.createSpan({ cls: "pt-subtask-text" });
        void MarkdownRenderer.render(this.app, sub.title, sText, task.filePath, this.mdComponent);
      }
    }

    if (this.addingSubtask) {
      const addBox = subWrap.createDiv({ cls: "pt-detail-sub-editor" });
      const subInput = addBox.createEl("input", {
        cls: "pt-quick-input",
        attr: { type: "text", placeholder: "Sub-task name..." },
      });
      const subBtns = addBox.createDiv({ cls: "pt-detail-sub-btns" });
      const cancelSub = subBtns.createEl("button", { cls: "pt-btn", text: "Cancel" });
      const saveSub = subBtns.createEl("button", { cls: "pt-btn pt-btn-primary", text: "Add" });

      const submitSub = async () => {
        const val = subInput.value.trim();
        if (!val) return;
        await addSubtask(this.app, task, val, this.plugin.settings.autoTitleCase ?? true);
        this.addingSubtask = false;
        await this.reloadTask();
      };
      cancelSub.addEventListener("click", () => {
        this.addingSubtask = false;
        this.render();
      });
      saveSub.addEventListener("click", () => { void submitSub(); });
      subInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          void submitSub();
        } else if (e.key === "Escape") {
          this.addingSubtask = false;
          this.render();
        }
      });
      window.setTimeout(() => subInput.focus(), 10);
    } else {
      const subActs = subWrap.createDiv({ cls: "pt-detail-sub-actions" });
      const addSubBtn = subActs.createEl("button", { cls: "pt-inline-add-btn" });
      const plusIco = addSubBtn.createSpan({ cls: "pt-inline-add-ico" });
      setIcon(plusIco, "plus");
      addSubBtn.createSpan({ text: "Add sub-task" });
      addSubBtn.addEventListener("click", () => {
        this.addingSubtask = true;
        this.render();
      });
    }

    // Inline context-aware AI Assistant drawer
    if (isAiEnabled(this.plugin.settings) && this.aiPanelOpen) {
      const aiBox = subWrap.createDiv({ cls: "pt-ai-drawer" });
      const chipRow = aiBox.createDiv({ cls: "pt-ai-chips" });
      const quickChips: Array<{ label: string; prompt: string }> = [
        { label: "Fill in description", prompt: "Write a concise, helpful description and key details for this item." },
        { label: "Suggest sub-tasks", prompt: "Suggest 4 to 6 concrete, actionable sub-tasks for this item." },
        { label: "Suggest tags", prompt: "Suggest relevant tags for this note, strongly preferring my existing vault tags." },
      ];
      for (const chip of quickChips) {
        const cBtn = chipRow.createEl("button", { cls: "pt-ai-chip", text: chip.label });
        if (this.aiLoading) cBtn.disabled = true;
        cBtn.addEventListener("click", () => void this.runAiAssistant(chip.prompt));
      }

      const promptRow = aiBox.createDiv({ cls: "pt-ai-prompt-row" });
      const promptInput = promptRow.createEl("input", {
        cls: "pt-quick-input pt-ai-prompt-input",
        attr: {
          type: "text",
          placeholder: 'Ask AI (e.g. "Fill in a description of this show", "Add subtasks")...',
        },
      });
      promptInput.value = this.aiPrompt;
      promptInput.disabled = this.aiLoading;
      promptInput.addEventListener("input", () => {
        this.aiPrompt = promptInput.value;
      });
      promptInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          void this.runAiAssistant(promptInput.value);
        } else if (e.key === "Escape") {
          this.aiPanelOpen = false;
          this.render();
        }
      });

      const runBtn = promptRow.createEl("button", {
        cls: "pt-btn pt-btn-primary pt-ai-run-btn",
        text: this.aiLoading ? "..." : "Run",
      });
      runBtn.disabled = this.aiLoading;
      runBtn.addEventListener("click", () => void this.runAiAssistant(promptInput.value));

      if (this.aiResult) {
        const res = this.aiResult;
        const sugBox = aiBox.createDiv({ cls: "pt-ai-suggest-box" });
        const sugHead = sugBox.createDiv({ cls: "pt-ai-suggest-head" });
        sugHead.createSpan({ text: "AI Result" });
        const dismissBtn = sugHead.createEl("button", { cls: "pt-link-btn", text: "Dismiss" });
        dismissBtn.addEventListener("click", () => {
          this.aiResult = null;
          this.render();
        });

        if (res.noteContent) {
          sugBox.createDiv({ cls: "pt-ai-note-preview", text: res.noteContent });
          const noteActs = sugBox.createDiv({ cls: "pt-ai-note-acts" });
          if (this.noteBody.trim()) {
            const appendBtn = noteActs.createEl("button", { cls: "pt-btn pt-btn-primary", text: "Append to Note" });
            appendBtn.addEventListener("click", () => { void (async () => {
              const combined = `${this.noteBody.trim()}\n\n${res.noteContent!}`;
              await writeTaskNoteBody(this.app, this.task, combined, this.plugin.settings.autoTitleCase ?? true);
              this.aiResult = { ...res, noteContent: undefined };
              if (!this.aiResult.subtasks?.length && !this.aiResult.tags?.length) this.aiResult = null;
              await this.reloadTask();
            })(); });
            const replaceBtn = noteActs.createEl("button", { cls: "pt-btn", text: "Replace Note" });
            replaceBtn.addEventListener("click", () => { void (async () => {
              await writeTaskNoteBody(this.app, this.task, res.noteContent!, this.plugin.settings.autoTitleCase ?? true);
              this.aiResult = { ...res, noteContent: undefined };
              if (!this.aiResult.subtasks?.length && !this.aiResult.tags?.length) this.aiResult = null;
              await this.reloadTask();
            })(); });
          } else {
            const insertBtn = noteActs.createEl("button", { cls: "pt-btn pt-btn-primary", text: "Insert into Note" });
            insertBtn.addEventListener("click", () => { void (async () => {
              await writeTaskNoteBody(this.app, this.task, res.noteContent!, this.plugin.settings.autoTitleCase ?? true);
              this.aiResult = { ...res, noteContent: undefined };
              if (!this.aiResult.subtasks?.length && !this.aiResult.tags?.length) this.aiResult = null;
              await this.reloadTask();
            })(); });
          }
        }

        if (res.subtasks && res.subtasks.length > 0) {
          const subHead = sugBox.createDiv({ cls: "pt-ai-sub-section-head" });
          subHead.createSpan({ text: "Suggested Sub-tasks" });
          const addAllSub = subHead.createEl("button", { cls: "pt-link-btn", text: "Add all" });
          addAllSub.addEventListener("click", () => { void (async () => {
            const toAdd = [...(res.subtasks || [])];
            this.aiResult = { ...res, subtasks: undefined };
            if (!this.aiResult.noteContent && !this.aiResult.tags?.length) this.aiResult = null;
            for (const s of toAdd) await addSubtask(this.app, this.task, s, this.plugin.settings.autoTitleCase ?? true);
            await this.reloadTask();
          })(); });
          for (const s of res.subtasks) {
            const itemBtn = sugBox.createEl("button", { cls: "pt-ai-suggest-item" });
            itemBtn.createSpan({ cls: "pt-ai-suggest-plus", text: "+" });
            itemBtn.createSpan({ text: s });
            itemBtn.addEventListener("click", () => { void (async () => {
              const remaining = (res.subtasks || []).filter((x) => x !== s);
              this.aiResult = { ...res, subtasks: remaining.length ? remaining : undefined };
              if (!this.aiResult.noteContent && !this.aiResult.subtasks?.length && !this.aiResult.tags?.length) {
                this.aiResult = null;
              }
              await addSubtask(this.app, this.task, s, this.plugin.settings.autoTitleCase ?? true);
              await this.reloadTask();
            })(); });
          }
        }

        if (res.tags && res.tags.length > 0) {
          const tagHead = sugBox.createDiv({ cls: "pt-ai-sub-section-head" });
          tagHead.createSpan({ text: "Suggested Tags" });
          const addAllTags = tagHead.createEl("button", { cls: "pt-link-btn", text: "Add all" });
          addAllTags.addEventListener("click", () => { void (async () => {
            const nextTags = Array.from(new Set([...this.task.tags, ...(res.tags || [])]));
            this.aiResult = { ...res, tags: undefined };
            if (!this.aiResult.noteContent && !this.aiResult.subtasks?.length) this.aiResult = null;
            await updateTaskTags(this.app, this.task, nextTags);
            await this.reloadTask();
          })(); });
          const tagChips = sugBox.createDiv({ cls: "pt-tag-suggestions" });
          for (const tg of res.tags) {
            const tBtn = tagChips.createEl("button", { cls: "pt-tag-sug", text: `+ ${tg}` });
            tBtn.addEventListener("click", () => { void (async () => {
              const remaining = (res.tags || []).filter((x) => x !== tg);
              this.aiResult = { ...res, tags: remaining.length ? remaining : undefined };
              if (!this.aiResult.noteContent && !this.aiResult.subtasks?.length && !this.aiResult.tags?.length) {
                this.aiResult = null;
              }
              await updateTaskTags(this.app, this.task, Array.from(new Set([...this.task.tags, tg])));
              await this.reloadTask();
            })(); });
          }
        }
      }
    }

    // Note Contents box (below sub-tasks — rendered Markdown with inline Edit toggle)
    const noteWrap = leftPane.createDiv({ cls: "pt-detail-notes" });
    const noteHead = noteWrap.createDiv({ cls: "pt-detail-note-head" });
    noteHead.createSpan({ cls: "pt-detail-sub-head", text: "Notes" });
    const noteHeadActs = noteHead.createDiv({ cls: "pt-detail-note-head-acts" });
    if (this.noteSavedFlash) {
      noteHeadActs.createSpan({ cls: "pt-detail-note-saved", text: "Saved" });
    }

    const saveNotesAndExit = async (nextVal: string) => {
      if (!this.noteBodyLoaded) return;
      this.noteBody = nextVal;
      this.editingNotes = false;
      await writeTaskNoteBody(this.app, this.task, nextVal, this.plugin.settings.autoTitleCase ?? true);
      this.noteSavedFlash = true;
      await this.reloadTask();
      window.setTimeout(() => {
        this.noteSavedFlash = false;
        if (this.modalEl.isConnected) {
          const badge = this.contentEl.querySelector(".pt-detail-note-saved");
          if (badge) badge.remove();
        }
      }, 1800);
    };

    if (this.editingNotes) {
      const doneBtn = noteHeadActs.createEl("button", { cls: "pt-link-btn", text: "Done" });
      const noteArea = noteWrap.createEl("textarea", {
        cls: "pt-detail-note-box",
        attr: {
          rows: "5",
          placeholder: "Add notes, links, or a description...",
        },
      });
      noteArea.value = this.noteBody;
      const autoSizeNote = () => {
        noteArea.setCssProps({ height: "auto" });
        noteArea.setCssProps({ height: `${Math.max(120, noteArea.scrollHeight)}px` });
      };
      noteArea.addEventListener("input", () => {
        this.noteBody = noteArea.value;
        autoSizeNote();
      });
      doneBtn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        void saveNotesAndExit(noteArea.value);
      });
      noteArea.addEventListener("blur", () => {
        void saveNotesAndExit(noteArea.value);
      });
      noteArea.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          void saveNotesAndExit(noteArea.value);
        }
      });
      window.setTimeout(() => {
        autoSizeNote();
        noteArea.focus();
      }, 10);
    } else {
      const editBtn = noteHeadActs.createEl("button", {
        cls: "pt-mini-btn",
        attr: { title: "Edit notes", "aria-label": "Edit notes" },
      });
      setIcon(editBtn, "pencil");
      editBtn.addEventListener("click", () => {
        this.editingNotes = true;
        this.render();
      });

      const renderedEl = noteWrap.createDiv({ cls: "pt-detail-note-rendered markdown-rendered" });
      if (this.noteBody.trim()) {
        void MarkdownRenderer.render(this.app, this.noteBody, renderedEl, task.filePath, this.mdComponent);
        renderedEl.addEventListener("click", (e) => {
          const target = e.target as HTMLElement | null;
          const internalLink = target?.closest("a.internal-link") as HTMLAnchorElement | null;
          if (internalLink) {
            e.preventDefault();
            const href = internalLink.getAttribute("data-href") || internalLink.getAttribute("href");
            if (href) {
              this.close();
              void this.app.workspace.openLinkText(href, task.filePath, false);
            }
          }
        });
        renderedEl.addEventListener("dblclick", () => {
          this.editingNotes = true;
          this.render();
        });
      } else {
        renderedEl.addClass("is-empty");
        renderedEl.setText("Add notes, links, or a description...");
        renderedEl.addEventListener("click", () => {
          this.editingNotes = true;
          this.render();
        });
      }
    }

    // --- RIGHT SIDEBAR: Project, Section, Date & Repeat, Status, Priority, Tags ---
    // 1. Project
    const projField = rightPane.createDiv({ cls: "pt-detail-field" });
    projField.createDiv({ cls: "pt-detail-label", text: "Project" });
    const projBtn = projField.createEl("button", { cls: "pt-detail-row-btn", attr: { type: "button" } });
    const pIco = projBtn.createSpan({ cls: "pt-detail-row-ico" });
    setIcon(pIco, currentProj?.icon || (currentProj?.isInbox ? "inbox" : "hash"));
    if (currentProj && !this.plugin.settings.monochromeSidebar) {
      pIco.setCssProps({ color: currentProj.color });
    }
    projBtn.createSpan({ cls: "pt-detail-row-val", text: task.projectName });
    const pChev = projBtn.createSpan({ cls: "pt-detail-row-chev", attr: { "aria-hidden": "true" } });
    setIcon(pChev, "chevron-right");
    projBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.activeTagsPopoverCleanup?.();
      this.activeTagsPopoverCleanup = openProjectTypePopover({
        app: this.app,
        triggerEl: projBtn,
        clientX: e.clientX,
        clientY: e.clientY,
        accentColor: this.plugin.settings.accentColor,
        projects: this.projects,
        selectedFolder: task.projectFolder,
        selectedType: task.section,
        onSelect: (p, typeName) => {
          void (async () => {
            if (p.folderPath !== task.projectFolder) {
              const nextPath = await moveTask(this.app, task, p.folderPath, typeName);
              await this.reloadTask(nextPath);
            } else if (typeName !== task.section) {
              await updateTaskType(this.app, task, typeName || null);
              await this.reloadTask();
            }
          })();
        },
        onCreateProject: async (name) =>
          createProjectEntry(this.app, this.plugin.settings.tasksFolder, this.projects, name),
        onCreateSection: async (proj, secName) => {
          const map = this.plugin.settings.projectSections ?? {};
          const arr = map[proj.folderPath] ?? [];
          if (!arr.some((s) => s.toLowerCase() === secName.toLowerCase())) {
            map[proj.folderPath] = [...arr, secName];
            this.plugin.settings.projectSections = map;
            await this.plugin.saveSettings();
          }
        },
      });
    });

    // 2. Section (YAML section)
    const typeField = rightPane.createDiv({ cls: "pt-detail-field" });
    typeField.createDiv({ cls: "pt-detail-label", text: "Section" });
    if (this.addingType) {
      const tRow = typeField.createDiv({ cls: "pt-detail-inline-form" });
      const tInput = tRow.createEl("input", {
        cls: "pt-quick-input pt-detail-mini-input",
        attr: { type: "text", placeholder: "New section..." },
      });
      const saveT = async () => {
        const val = tInput.value.trim();
        this.addingType = false;
        if (val) {
          const map = this.plugin.settings.projectSections ?? {};
          const arr = map[task.projectFolder] ?? [];
          if (!arr.some((s) => s.toLowerCase() === val.toLowerCase())) {
            map[task.projectFolder] = [...arr, val];
            this.plugin.settings.projectSections = map;
            await this.plugin.saveSettings();
          }
          await updateTaskType(this.app, task, val);
          await this.reloadTask();
        } else {
          this.render();
        }
      };
      tInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          void saveT();
        } else if (e.key === "Escape") {
          this.addingType = false;
          this.render();
        }
      });
      tInput.addEventListener("blur", () => { void saveT(); });
      window.setTimeout(() => tInput.focus(), 10);
    } else {
      const typeBtn = typeField.createEl("button", { cls: "pt-detail-row-btn", attr: { type: "button" } });
      const tIco = typeBtn.createSpan({ cls: "pt-detail-row-ico" });
      setIcon(tIco, "layers");
      typeBtn.createSpan({
        cls: `pt-detail-row-val ${task.section ? "" : "pt-detail-muted"}`,
        text: task.section || "None",
      });
      const tChev = typeBtn.createSpan({ cls: "pt-detail-row-chev", attr: { "aria-hidden": "true" } });
      setIcon(tChev, "chevron-right");
      typeBtn.addEventListener("click", (e) => {
        const menu = new Menu();
        const typeSet = new Set<string>();
        if (currentProj) {
          for (const sec of currentProj.sections) {
            if (sec) typeSet.add(sec);
          }
        }
        for (const t of this.allTasks) {
          if (t.isYamlNote && t.section && t.projectFolder === task.projectFolder) {
            typeSet.add(t.section);
          }
        }
        const sortedTypes = Array.from(typeSet).sort((a, b) => a.localeCompare(b));
        for (const val of sortedTypes) {
          menu.addItem((item) =>
            item
              .setTitle(val)
              .setIcon("layers")
              .setChecked(task.section.toLowerCase() === val.toLowerCase())
              .onClick(() => { void (async () => {
                await updateTaskType(this.app, task, val);
                await this.reloadTask();
              })(); })
          );
        }
        if (sortedTypes.length > 0) menu.addSeparator();
        menu.addItem((item) =>
          item.setTitle("Add New Section...").setIcon("plus").onClick(() => {
            this.addingType = true;
            this.render();
          })
        );
        if (task.section) {
          menu.addItem((item) =>
            item.setTitle("Clear Section").setIcon("x-circle").onClick(() => { void (async () => {
              await updateTaskType(this.app, task, null);
              await this.reloadTask();
            })(); })
          );
        }
        menu.showAtMouseEvent(e);
      });
    }

    // 3. Date & Recurrence (expands into Todoist-style picker; clickable Recurrence pill opens mini-modal)
    const dateField = rightPane.createDiv({ cls: "pt-detail-field pt-detail-field-wide" });
    dateField.createDiv({ cls: "pt-detail-label", text: "Date" });
    const today = todayISO();
    const isOverdue = !task.completed && task.dueDate !== null && task.dueDate < today;
    const isToday = !task.completed && task.dueDate === today;
    const dateBtn = dateField.createEl("button", {
      cls: `pt-detail-row-btn pt-detail-date-btn ${this.datePickerOpen ? "is-open" : ""}`,
      attr: { type: "button", "aria-expanded": this.datePickerOpen ? "true" : "false" },
    });
    const dIco = dateBtn.createSpan({
      cls: `pt-detail-row-ico ${isOverdue ? "pt-meta-overdue" : isToday ? "pt-meta-today" : ""}`,
    });
    setIcon(dIco, "calendar");
    const dateText = task.dueDate
      ? task.dueTime
        ? `${formatHumanDate(task.dueDate)} · ${task.dueTime}`
        : formatHumanDate(task.dueDate)
      : "No Date";
    dateBtn.createSpan({
      cls: `pt-detail-row-val ${task.dueDate ? (isOverdue ? "pt-meta-overdue" : isToday ? "pt-meta-today" : "") : "pt-detail-muted"}`,
      text: dateText,
    });
    const dChev = dateBtn.createSpan({
      cls: `pt-detail-row-chev pt-detail-date-chev ${this.datePickerOpen ? "is-open" : ""}`,
      attr: { "aria-hidden": "true" },
    });
    setIcon(dChev, "chevron-down");
    dateBtn.addEventListener("click", () => {
      this.datePickerOpen = !this.datePickerOpen;
      if (this.datePickerOpen && task.dueDate) {
        const d = parseDateISO(task.dueDate);
        this.calYear = d.getFullYear();
        this.calMonth = d.getMonth();
      }
      this.render();
    });

    if (task.recurrence) {
      const recPattern = normalizeRecurrenceLabel(task.recurrence);
      const recBtn = dateField.createEl("button", {
        cls: "pt-detail-rec-btn",
        attr: {
          type: "button",
          title: `Repeats ${recPattern} (click to change)`,
          "aria-label": `Repeats ${recPattern}. Change recurrence`,
        },
      });
      const rIco = recBtn.createSpan({ cls: "pt-detail-rec-ico", attr: { "aria-hidden": "true" } });
      setIcon(rIco, "repeat");
      recBtn.createSpan({ cls: "pt-detail-rec-pattern", text: recPattern });
      const rChev = recBtn.createSpan({ cls: "pt-detail-row-chev", attr: { "aria-hidden": "true" } });
      setIcon(rChev, "chevron-right");
      recBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        new RecurrencePickerModal(this.app, {
          refDateISO: task.dueDate || today,
          currentRule: task.recurrence,
          accentColor: this.plugin.settings.accentColor || "#3f4a5a",
          onApply: async (nextRule) => {
            await updateTaskSchedule(this.app, task, {
              dueDate: nextRule ? (task.dueDate || today) : task.dueDate,
              recurrence: nextRule,
            });
            await this.reloadTask();
          },
        }).open();
      });
    }

    if (this.datePickerOpen) {
      this.renderDatePicker(dateField);
    }

    // 3b. Status (Todo / In Progress / Done / Canceled)
    const statusField = rightPane.createDiv({ cls: "pt-detail-field" });
    statusField.createDiv({ cls: "pt-detail-label", text: "Status" });
    const statusBtn = statusField.createEl("button", { cls: "pt-detail-row-btn", attr: { type: "button" } });
    const statusDot = statusBtn.createSpan({ cls: "pt-status-dot" });
    statusDot.setCssProps({ "--pt-dot-bg": STATUS_COLORS[task.status] || STATUS_COLORS.Todo });
    statusBtn.createSpan({ cls: "pt-detail-row-val", text: task.status || "Todo" });
    const stChev = statusBtn.createSpan({ cls: "pt-detail-row-chev", attr: { "aria-hidden": "true" } });
    setIcon(stChev, "chevron-right");
    statusBtn.addEventListener("click", (e) => {
      const menu = new Menu();
      for (const st of TASK_STATUSES) {
        menu.addItem((item) =>
          item
            .setTitle(st)
            .setIcon("circle")
            .setChecked(task.status === st)
            .onClick(() => { void (async () => {
              await updateTaskStatus(this.app, task, st);
              await this.reloadTask();
            })(); })
        );
      }
      menu.showAtMouseEvent(e);
    });

    // 4. Priority (0 - 4 with colored circle, or empty if unset)
    const prioField = rightPane.createDiv({ cls: "pt-detail-field" });
    prioField.createDiv({ cls: "pt-detail-label", text: "Priority" });
    const prioBtn = prioField.createEl("button", { cls: "pt-detail-row-btn", attr: { type: "button" } });
    const prioDot = prioBtn.createSpan({
      cls: `pt-detail-prio-dot ${task.hasPriority ? `pt-check-p${task.priority}` : "pt-check-p0"}`,
    });
    prioDot.setText("");
    prioBtn.createSpan({
      cls: `pt-detail-row-val ${task.hasPriority ? "" : "pt-detail-muted"}`,
      text: task.hasPriority ? PRIORITY_LABELS[task.priority] : "None",
    });
    const prChev = prioBtn.createSpan({ cls: "pt-detail-row-chev", attr: { "aria-hidden": "true" } });
    setIcon(prChev, "chevron-right");
    prioBtn.addEventListener("click", (e) => {
      const menu = new Menu();
      for (const lvl of [4, 3, 2, 1, 0] as PriorityLevel[]) {
        menu.addItem((item) =>
          item
            .setTitle(PRIORITY_LABELS[lvl])
            .setIcon("circle-dot")
            .setChecked(Boolean(task.hasPriority) && task.priority === lvl)
            .onClick(() => { void (async () => {
              await updateTaskPriority(this.app, task, lvl);
              await this.reloadTask();
            })(); })
        );
      }
      if (task.hasPriority) {
        menu.addSeparator();
        menu.addItem((item) =>
          item
            .setTitle("Clear Priority")
            .setIcon("x")
            .onClick(() => { void (async () => {
              await updateTaskPriority(this.app, task, null);
              await this.reloadTask();
            })(); })
        );
      }
      menu.showAtMouseEvent(e);
    });

    // 5. Tags (YAML tags property)
    const tagField = rightPane.createDiv({ cls: "pt-detail-field pt-detail-field-wide" });
    const tagHead = tagField.createDiv({ cls: "pt-detail-label-row" });
    tagHead.createSpan({ cls: "pt-detail-label", text: "Tags" });
    const tagHeadActs = tagHead.createDiv({ cls: "pt-detail-tag-head-acts" });
    if (isAiEnabled(this.plugin.settings)) {
      const aiTagBtn = tagHeadActs.createEl("button", {
        cls: "pt-mini-btn",
        attr: {
          title: "Suggest tags with AI (using existing vault tags)",
          "aria-label": "Suggest tags with AI",
        },
      });
      setIcon(aiTagBtn, "sparkles");
      if (this.aiTagLoading) aiTagBtn.disabled = true;
      aiTagBtn.addEventListener("click", () => { void (async () => {
        this.aiTagLoading = true;
        this.render();
        try {
          const body = this.noteBodyLoaded ? this.noteBody : await readTaskNoteBody(this.app, task);
          this.aiTagSuggestions = await suggestTagsForTask(
            this.plugin.settings,
            task,
            body,
            this.collectVaultTags()
          );
          if (this.aiTagSuggestions.length === 0) {
            new Notice("No additional tags suggested.", 0);
          }
        } catch (err) {
          new Notice(err instanceof Error ? err.message : String(err), 0);
        } finally {
          this.aiTagLoading = false;
          this.render();
        }
      })(); });
    }

    const openTagsPicker = (e: MouseEvent, triggerEl: HTMLElement) => {
      e.stopPropagation();
      this.activeTagsPopoverCleanup?.();
      const pureTasksTags = Array.from(new Set(this.allTasks.flatMap((t) => t.tags))).sort((a, b) => a.localeCompare(b));
      let currentTags = [...task.tags];

      this.activeTagsPopoverCleanup = openTagsPopover({
        triggerEl,
        clientX: e.clientX,
        clientY: e.clientY,
        accentColor: this.plugin.settings.accentColor || "#3f4a5a",
        pureTasksTags,
        getVaultTags: () => getAllVaultTags(this.app),
        includeFullVault: Boolean(this.plugin.settings.includeVaultTags),
        onToggleIncludeFullVault: (val) => {
          this.plugin.settings.includeVaultTags = val;
          void this.plugin.saveSettings();
        },
        selectedTags: currentTags,
        onToggleTag: (tg, nextChecked) => {
          currentTags = nextChecked
            ? Array.from(new Set([...currentTags, tg]))
            : currentTags.filter((x) => x !== tg);
          void (async () => {
            await updateTaskTags(this.app, task, currentTags);
            await this.reloadTask();
          })();
        },
        onClearTags: () => {
          currentTags = [];
          void (async () => {
            await updateTaskTags(this.app, task, []);
            await this.reloadTask();
          })();
        },
        onClose: () => {
          this.activeTagsPopoverCleanup = null;
        },
      });
    };

    const addTagIconBtn = tagHeadActs.createEl("button", {
      cls: "pt-mini-btn",
      attr: { title: "Add or toggle tags", "aria-label": "Add or toggle tags" },
    });
    setIcon(addTagIconBtn, "plus");
    addTagIconBtn.addEventListener("click", (e) => openTagsPicker(e, addTagIconBtn));

    if (task.tags.length > 0) {
      const tagList = tagField.createDiv({ cls: "pt-detail-tags" });
      for (const tag of task.tags) {
        const chip = tagList.createSpan({ cls: "pt-tag-chip" });
        chip.createSpan({ text: tag });
        const rm = chip.createEl("button", {
          cls: "pt-tag-rm",
          text: "×",
          attr: { title: `Remove ${tag}`, "aria-label": `Remove ${tag}` },
        });
        rm.addEventListener("click", () => { void (async () => {
          const nextTags = task.tags.filter((x) => x !== tag);
          await updateTaskTags(this.app, task, nextTags);
          await this.reloadTask();
        })(); });
      }
    } else {
      const emptyTagBtn = tagField.createEl("button", {
        cls: "pt-detail-row-btn pt-detail-empty-tags-btn",
        attr: { type: "button" },
      });
      const tagIco = emptyTagBtn.createSpan({ cls: "pt-detail-row-ico" });
      setIcon(tagIco, "tag");
      emptyTagBtn.createSpan({ cls: "pt-detail-row-val pt-detail-muted", text: "Add tags" });
      emptyTagBtn.addEventListener("click", (e) => openTagsPicker(e, emptyTagBtn));
    }

    if (this.aiTagLoading) {
      tagField.createDiv({ cls: "pt-detail-muted pt-ai-tag-status", text: "Suggesting tags..." });
    } else if (this.aiTagSuggestions.length > 0) {
      const aiTagBox = tagField.createDiv({ cls: "pt-ai-tag-box" });
      const aiTagHead = aiTagBox.createDiv({ cls: "pt-ai-suggest-head" });
      aiTagHead.createSpan({ text: "AI Tags" });
      const aiTagActs = aiTagHead.createDiv({ cls: "pt-ai-suggest-head-acts" });
      const addAllBtn = aiTagActs.createEl("button", { cls: "pt-link-btn", text: "Add all" });
      addAllBtn.addEventListener("click", () => { void (async () => {
        const nextTags = Array.from(new Set([...task.tags, ...this.aiTagSuggestions]));
        this.aiTagSuggestions = [];
        await updateTaskTags(this.app, task, nextTags);
        await this.reloadTask();
      })(); });
      const dismissBtn = aiTagActs.createEl("button", { cls: "pt-link-btn", text: "×" });
      dismissBtn.addEventListener("click", () => {
        this.aiTagSuggestions = [];
        this.render();
      });
      const sugWrap = aiTagBox.createDiv({ cls: "pt-tag-suggestions" });
      for (const tg of this.aiTagSuggestions) {
        const sBtn = sugWrap.createEl("button", { cls: "pt-tag-sug", text: `+ ${tg}` });
        sBtn.addEventListener("click", () => { void (async () => {
          this.aiTagSuggestions = this.aiTagSuggestions.filter((x) => x !== tg);
          await updateTaskTags(this.app, task, Array.from(new Set([...task.tags, tg])));
          await this.reloadTask();
        })(); });
      }
    }

    grid.scrollTop = prevGridScroll;
    leftPane.scrollTop = prevLeftScroll;
    rightPane.scrollTop = prevRightScroll;
    if (this.datePickerOpen && this.repeatDrawer.open) {
      window.requestAnimationFrame(() => {
        const drawerEl = rightPane.querySelector(".pt-repeat-drawer");
        if (drawerEl instanceof HTMLElement) {
          drawerEl.scrollIntoView({ block: "nearest" });
        }
      });
    }
  }

  private renderDatePicker(container: HTMLElement): void {
    const task = this.task;
    const today = todayISO();
    const tomorrow = formatDateISO(addDays(parseDateISO(today), 1));
    const nextMon = nextWeekdayISO(1, 1);
    const nextSat = nextWeekdayISO(6, 1);

    const picker = container.createDiv({ cls: "pt-date-picker" });

    // Natural language input (e.g. "every Saturday", "next Fri")
    const nlInput = picker.createEl("input", {
      cls: "pt-dp-nl-input",
      attr: {
        type: "text",
        placeholder: "Type date or pattern",
        value: task.recurrence || "",
      },
    });
    nlInput.addEventListener("keydown", (e) => { void (async () => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      const raw = nlInput.value.trim();
      if (!raw) return;
      const parsed = parseQuickAdd(`placeholder ${raw}`);
      const nextDue = parsed.dueDate ?? task.dueDate ?? today;
      if (nextDue) {
        const d = parseDateISO(nextDue);
        this.calYear = d.getFullYear();
        this.calMonth = d.getMonth();
      }
      await updateTaskSchedule(this.app, task, {
        dueDate: nextDue,
        dueTime: parsed.dueTime ?? task.dueTime,
        recurrence: parsed.recurrence ?? (/^every!?\s+/i.test(raw) ? raw : task.recurrence),
      });
      await this.reloadTask();
    })(); });

    // Quick Presets
    const presetsWrap = picker.createDiv({ cls: "pt-dp-presets" });
    const presets: Array<{ label: string; sub: string; icon: string; color: string; date: string | null }> = [
      { label: "Today", sub: SHORT_DAYS[parseDateISO(today).getDay()], icon: "calendar-check-2", color: "#299438", date: today },
      { label: "Tomorrow", sub: SHORT_DAYS[parseDateISO(tomorrow).getDay()], icon: "sun", color: "#eb8909", date: tomorrow },
      { label: "Next Week", sub: formatShortPresetDate(nextMon), icon: "calendar-arrow-up", color: "#7856c2", date: nextMon },
      { label: "Next Weekend", sub: formatShortPresetDate(nextSat), icon: "sofa", color: "#246fe0", date: nextSat },
      { label: "No Date", sub: "", icon: "ban", color: "var(--text-muted)", date: null },
    ];

    for (const p of presets) {
      const btn = presetsWrap.createEl("button", { cls: "pt-dp-preset" });
      const ico = btn.createSpan({ cls: "pt-dp-preset-ico" });
      setIcon(ico, p.icon);
      ico.setCssProps({ color: p.color });
      btn.createSpan({ cls: "pt-dp-preset-label", text: p.label });
      if (p.sub) btn.createSpan({ cls: "pt-dp-preset-sub", text: p.sub });
      btn.addEventListener("click", () => { void (async () => {
        if (p.date === null) {
          await updateTaskSchedule(this.app, task, { dueDate: null, dueTime: null, recurrence: null });
        } else {
          const d = parseDateISO(p.date);
          this.calYear = d.getFullYear();
          this.calMonth = d.getMonth();
          await updateTaskSchedule(this.app, task, { dueDate: p.date });
        }
        await this.reloadTask();
      })(); });
    }

    // Mini Month Calendar
    const calWrap = picker.createDiv({ cls: "pt-dp-cal" });
    const calHead = calWrap.createDiv({ cls: "pt-dp-cal-head" });
    calHead.createSpan({
      cls: "pt-dp-cal-month",
      text: `${SHORT_MONTHS[this.calMonth]} ${this.calYear}`,
    });
    const nav = calHead.createDiv({ cls: "pt-dp-cal-nav" });
    const prevBtn = nav.createEl("button", { cls: "pt-mini-btn", attr: { title: "Previous month" } });
    setIcon(prevBtn, "chevron-left");
    prevBtn.addEventListener("click", () => {
      this.calMonth--;
      if (this.calMonth < 0) {
        this.calMonth = 11;
        this.calYear--;
      }
      this.render();
    });
    const todayDotBtn = nav.createEl("button", { cls: "pt-mini-btn", attr: { title: "Jump to today" } });
    setIcon(todayDotBtn, "circle");
    todayDotBtn.addEventListener("click", () => {
      const now = new Date();
      this.calYear = now.getFullYear();
      this.calMonth = now.getMonth();
      this.render();
    });
    const nextBtn = nav.createEl("button", { cls: "pt-mini-btn", attr: { title: "Next month" } });
    setIcon(nextBtn, "chevron-right");
    nextBtn.addEventListener("click", () => {
      this.calMonth++;
      if (this.calMonth > 11) {
        this.calMonth = 0;
        this.calYear++;
      }
      this.render();
    });

    const dowRow = calWrap.createDiv({ cls: "pt-dp-dow" });
    for (const d of ["S", "M", "T", "W", "T", "F", "S"]) {
      dowRow.createSpan({ text: d });
    }

    const firstOfMonth = new Date(this.calYear, this.calMonth, 1);
    const startOffset = firstOfMonth.getDay();
    const gridStart = new Date(this.calYear, this.calMonth, 1 - startOffset);
    const daysInMonth = new Date(this.calYear, this.calMonth + 1, 0).getDate();
    const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;

    const daysGrid = calWrap.createDiv({ cls: "pt-dp-days" });
    for (let i = 0; i < totalCells; i++) {
      const cellDate = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
      const cellISO = formatDateISO(cellDate);
      const isOutside = cellDate.getMonth() !== this.calMonth;
      const isCellToday = cellISO === today;
      const isSelected = cellISO === task.dueDate;

      const dayBtn = daysGrid.createEl("button", {
        cls: `pt-dp-day ${isOutside ? "is-outside" : ""} ${isCellToday ? "is-today" : ""} ${isSelected ? "is-selected" : ""}`,
        text: String(cellDate.getDate()),
      });
      dayBtn.addEventListener("click", () => { void (async () => {
        await updateTaskSchedule(this.app, task, { dueDate: cellISO });
        await this.reloadTask();
      })(); });
    }

    // Footer: Clean Todoist-style Time + Repeat buttons
    const footer = picker.createDiv({ cls: "pt-dp-footer" });

    // Time row
    const timeRow = footer.createDiv({ cls: "pt-dp-foot-btn" });
    if (this.editingTime) {
      const clockIco = timeRow.createSpan({ cls: "pt-dp-preset-ico" });
      setIcon(clockIco, "clock");
      const timeInput = timeRow.createEl("input", {
        cls: "pt-dp-time-input",
        attr: { type: "time", value: task.dueTime || "09:00" },
      });
      timeInput.addEventListener("change", () => { void (async () => {
        this.editingTime = false;
        await updateTaskSchedule(this.app, task, { dueTime: timeInput.value || null });
        await this.reloadTask();
      })(); });
      timeInput.addEventListener("blur", () => {
        this.editingTime = false;
        this.render();
      });
      window.setTimeout(() => timeInput.focus(), 10);
    } else {
      const timeBtn = timeRow.createEl("button", { cls: "pt-dp-foot-trigger" });
      const clockIco = timeBtn.createSpan({ cls: "pt-dp-preset-ico" });
      setIcon(clockIco, "clock");
      timeBtn.createSpan({ text: task.dueTime ? formatHumanTime(task.dueTime) : "Time" });
      timeBtn.addEventListener("click", () => {
        this.editingTime = true;
        this.render();
      });
      if (task.dueTime) {
        const clearTime = timeRow.createEl("button", { cls: "pt-dp-clear-x", text: "×", attr: { title: "Clear time" } });
        clearTime.addEventListener("click", () => { void (async () => {
          await updateTaskSchedule(this.app, task, { dueTime: null });
          await this.reloadTask();
        })(); });
      }
    }

    // Repeat row (Inline touch-friendly drawer)
    const repRow = footer.createDiv({ cls: `pt-dp-foot-btn pt-dp-rep-row ${this.repeatDrawer.open ? "is-open" : ""}` });
    const repBtn = repRow.createEl("button", {
      cls: "pt-dp-foot-trigger",
      attr: { type: "button", "aria-expanded": this.repeatDrawer.open ? "true" : "false" },
    });
    const repIco = repBtn.createSpan({ cls: "pt-dp-preset-ico" });
    setIcon(repIco, "repeat");
    repBtn.createSpan({
      cls: "pt-dp-rep-text",
      text: task.recurrence ? normalizeRecurrenceLabel(task.recurrence) : "Repeat",
    });
    const repChev = repBtn.createSpan({ cls: "pt-dp-rep-chev" });
    setIcon(repChev, "chevron-down");
    repBtn.addEventListener("click", () => {
      this.repeatDrawer.open = !this.repeatDrawer.open;
      if (this.repeatDrawer.open) {
        const refISO = task.dueDate || today;
        syncRepeatDrawerFromRule(this.repeatDrawer, refISO, task.recurrence);
        this.repeatDrawer.customOpen = detectQuickRepeatPreset(task.recurrence, parseDateISO(refISO)) === "custom";
      } else {
        this.repeatDrawer.customOpen = false;
      }
      this.render();
    });
    if (task.recurrence) {
      const clearRep = repRow.createEl("button", { cls: "pt-dp-clear-x", text: "×", attr: { type: "button", title: "Clear repeat" } });
      clearRep.addEventListener("click", () => { void (async () => {
        this.repeatDrawer.customOpen = false;
        await updateTaskSchedule(this.app, task, { recurrence: null });
        await this.reloadTask();
      })(); });
    }

    if (this.repeatDrawer.open) {
      renderRepeatDrawer({
        parent: footer,
        refDateISO: task.dueDate || today,
        currentRule: task.recurrence,
        drawerState: this.repeatDrawer,
        onApplyRule: (rule) => {
          void (async () => {
            await updateTaskSchedule(this.app, task, {
              dueDate: rule ? (task.dueDate || today) : task.dueDate,
              recurrence: rule,
            });
            await this.reloadTask();
          })();
        },
        onRerender: () => this.render(),
      });
    }
  }
}
