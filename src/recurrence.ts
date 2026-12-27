export function normalizeRecurrenceLabel(rec: string | null | undefined): string {
  const raw = (rec || "").trim();
  if (!raw) return "";
  const low = raw.toLowerCase();
  if (low === "daily" || low === "every day" || low === "every 1 day") return "Daily";
  if (low === "weekdays" || low === "every weekday" || low === "every workday") return "Weekdays";
  if (low === "weekends" || low === "every weekend") return "Weekends";
  if (low === "weekly" || low === "every week" || low === "every 1 week") return "Weekly";
  if (low === "biweekly" || low === "every 2 weeks") return "Every 2 Weeks";
  if (low === "monthly" || low === "every month" || low === "every 1 month") return "Monthly";
  if (low === "quarterly" || low === "every 3 months") return "Quarterly";
  if (low === "yearly" || low === "annually" || low === "every year" || low === "every 1 year") return "Yearly";
  return raw.replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
}

const DAY_MAP: Record<string, number> = {
  sun: 0, sunday: 0,
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6,
};

const MONTH_MAP: Record<string, number> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

export function formatDateISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function parseDateISO(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d, 12, 0, 0, 0);
}

export function todayISO(): string {
  return formatDateISO(new Date());
}

export function addDays(d: Date, n: number): Date {
  const copy = new Date(d.getTime());
  copy.setDate(copy.getDate() + n);
  return copy;
}

function addMonthsClamped(d: Date, months: number): Date {
  const y = d.getFullYear();
  const m = d.getMonth() + months;
  const targetYear = y + Math.floor(m / 12);
  const targetMonth = ((m % 12) + 12) % 12;
  const maxDay = new Date(targetYear, targetMonth + 1, 0).getDate();
  return new Date(targetYear, targetMonth, Math.min(d.getDate(), maxDay), 12, 0, 0, 0);
}

function lastDayOfMonth(year: number, month: number): Date {
  return new Date(year, month + 1, 0, 12, 0, 0, 0);
}

function firstWorkdayOfMonth(year: number, month: number): Date {
  let d = new Date(year, month, 1, 12, 0, 0, 0);
  while (d.getDay() === 0 || d.getDay() === 6) {
    d = addDays(d, 1);
  }
  return d;
}

function lastWorkdayOfMonth(year: number, month: number): Date {
  let d = lastDayOfMonth(year, month);
  while (d.getDay() === 0 || d.getDay() === 6) {
    d = addDays(d, -1);
  }
  return d;
}

function nthWorkdayOfMonth(year: number, month: number, nth: number): Date {
  if (nth === -1) return lastWorkdayOfMonth(year, month);
  let d = new Date(year, month, 1, 12, 0, 0, 0);
  let count = 0;
  const maxDay = lastDayOfMonth(year, month).getDate();
  for (let day = 1; day <= maxDay; day++) {
    d = new Date(year, month, day, 12, 0, 0, 0);
    if (d.getDay() !== 0 && d.getDay() !== 6) {
      count++;
      if (count === nth) return d;
    }
  }
  return lastWorkdayOfMonth(year, month);
}

function nthDaySpecInMonth(year: number, month: number, nth: number, spec: string): Date | null {
  const s = spec.trim().toLowerCase();
  if (s === "day") {
    if (nth === -1) return lastDayOfMonth(year, month);
    const maxDay = lastDayOfMonth(year, month).getDate();
    return new Date(year, month, Math.min(nth, maxDay), 12, 0, 0, 0);
  }
  if (s === "workday" || s === "weekday") {
    return nthWorkdayOfMonth(year, month, nth);
  }
  const wd = DAY_MAP[s];
  if (wd !== undefined) {
    return nthWeekdayOfMonth(year, month, wd, nth);
  }
  return null;
}

function nthWeekdayOfMonth(year: number, month: number, weekday: number, nth: number): Date {
  if (nth === -1) {
    let d = lastDayOfMonth(year, month);
    while (d.getDay() !== weekday) d = addDays(d, -1);
    return d;
  }
  let d = new Date(year, month, 1, 12, 0, 0, 0);
  const diff = (weekday - d.getDay() + 7) % 7;
  d = addDays(d, diff + (nth - 1) * 7);
  return d;
}

export function formatOrdinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1: return `${n}st`;
    case 2: return `${n}nd`;
    case 3: return `${n}rd`;
    default: return `${n}th`;
  }
}

function addWeekdays(d: Date, n: number): Date {
  let cur = new Date(d.getTime());
  let remaining = Math.max(1, n);
  while (remaining > 0) {
    cur = addDays(cur, 1);
    if (cur.getDay() !== 0 && cur.getDay() !== 6) remaining--;
  }
  return cur;
}

export function computeNextOccurrence(currentDueISO: string | null, ruleRaw: string): string | null {
  let rule = ruleRaw.trim().toLowerCase();

  // Extract optional end date ("until YYYY-MM-DD")
  let untilISO: string | null = null;
  const untilMatch = rule.match(/\s+until\s+(\d{4}-\d{2}-\d{2})$/i);
  if (untilMatch) {
    untilISO = untilMatch[1];
    rule = rule.slice(0, untilMatch.index).trim();
  }

  // Strip trailing "at HH:MM"
  rule = rule.replace(/\s+at\s+\d{1,2}(:\d{2})?\s*(am|pm)?$/i, "").trim();

  // "every!" = based on completed date (today); "every" = based on scheduled due date
  let fromCompleted = false;
  if (rule.startsWith("every!")) {
    fromCompleted = true;
    rule = "every" + rule.slice(6);
  }

  const base = fromCompleted
    ? parseDateISO(todayISO())
    : currentDueISO
    ? parseDateISO(currentDueISO)
    : parseDateISO(todayISO());

  const finalize = (nextDate: Date): string | null => {
    const iso = formatDateISO(nextDate);
    if (untilISO && iso > untilISO) return null;
    return iso;
  };

  if (rule === "every day" || rule === "daily") {
    return finalize(addDays(base, 1));
  }
  if (rule === "every weekend" || rule === "weekends") {
    let d = addDays(base, 1);
    while (d.getDay() !== 0 && d.getDay() !== 6) d = addDays(d, 1);
    return finalize(d);
  }
  if (rule === "every workday" || rule === "every weekday" || rule === "weekdays") {
    return finalize(addWeekdays(base, 1));
  }

  // "every N weeks on mon, wed, fri" or "every week on saturday"
  const weekOnMatch = rule.match(/^every\s+(?:(\d+)\s+)?weeks?\s+on\s+(.+)$/);
  if (weekOnMatch) {
    const nWeeks = weekOnMatch[1] ? parseInt(weekOnMatch[1], 10) : 1;
    const days = weekOnMatch[2]
      .split(/,\s*|\s+and\s+/)
      .map((p) => DAY_MAP[p.trim()])
      .filter((d) => d !== undefined);
    if (days.length > 0) {
      // Check later days in the same week first
      const curDow = base.getDay();
      const laterSameWeek = days.filter((d) => d > curDow).sort((a, b) => a - b);
      if (laterSameWeek.length > 0) {
        return finalize(addDays(base, laterSameWeek[0] - curDow));
      }
      // Otherwise jump nWeeks forward to the earliest selected weekday
      const earliest = Math.min(...days);
      const startOfNextCycle = addDays(base, nWeeks * 7 - curDow + earliest);
      return finalize(startOfNextCycle);
    }
  }

  // "every N months on the (first|1st|2nd|3rd|4th|last) (day|workday|weekday|mon..sun)"
  const monthOnSpecMatch = rule.match(
    /^every\s+(?:(\d+)\s+)?months?\s+on\s+(?:the\s+)?(1st|first|2nd|second|3rd|third|4th|fourth|last)\s+([a-z]+)$/
  );
  if (monthOnSpecMatch) {
    const ordMap: Record<string, number> = {
      "1st": 1, first: 1, "2nd": 2, second: 2, "3rd": 3, third: 3, "4th": 4, fourth: 4, last: -1,
    };
    const nMonths = monthOnSpecMatch[1] ? parseInt(monthOnSpecMatch[1], 10) : 1;
    const nth = ordMap[monthOnSpecMatch[2]];
    const target = addMonthsClamped(new Date(base.getFullYear(), base.getMonth(), 1, 12, 0, 0, 0), nMonths);
    const d = nthDaySpecInMonth(target.getFullYear(), target.getMonth(), nth, monthOnSpecMatch[3]);
    if (d) return finalize(d);
  }

  // "every month on the 19th" / "every 15th of the month"
  const monthOnMatch = rule.match(
    /^every\s+(?:(?:(\d+)\s+)?months?\s+on\s+the\s+(\d{1,2})(?:st|nd|rd|th)?|(\d{1,2})(?:st|nd|rd|th)\s+(?:day\s+)?of\s+(?:the\s+)?month)$/
  );
  if (monthOnMatch) {
    const nMonths = monthOnMatch[1] ? parseInt(monthOnMatch[1], 10) : 1;
    const dayNum = parseInt(monthOnMatch[2] || monthOnMatch[3], 10);
    const curMax = lastDayOfMonth(base.getFullYear(), base.getMonth()).getDate();
    const thisMonthCand = new Date(base.getFullYear(), base.getMonth(), Math.min(dayNum, curMax), 12, 0, 0, 0);
    if (!monthOnMatch[1] && thisMonthCand.getTime() > base.getTime()) {
      return finalize(thisMonthCand);
    }
    const target = addMonthsClamped(new Date(base.getFullYear(), base.getMonth(), 1, 12, 0, 0, 0), nMonths);
    const maxDay = lastDayOfMonth(target.getFullYear(), target.getMonth()).getDate();
    return finalize(new Date(target.getFullYear(), target.getMonth(), Math.min(dayNum, maxDay), 12, 0, 0, 0));
  }

  // "every N years on the first/last day" or "every first/last day of the year"
  const yearBoundaryMatch = rule.match(
    /^every\s+(?:(?:(\d+)\s+)?years?\s+on\s+(?:the\s+)?(first|1st|last)\s+(day|workday|weekday)|(first|1st|last)\s+(day|workday|weekday)\s+of\s+(?:the\s+)?year)$/
  );
  if (yearBoundaryMatch) {
    const nYears = yearBoundaryMatch[1] ? parseInt(yearBoundaryMatch[1], 10) : 1;
    const which = yearBoundaryMatch[2] || yearBoundaryMatch[4];
    const kind = yearBoundaryMatch[3] || yearBoundaryMatch[5];
    const isLast = which === "last";
    const buildForYear = (y: number): Date => {
      if (isLast) {
        return kind === "day" ? new Date(y, 11, 31, 12, 0, 0, 0) : lastWorkdayOfMonth(y, 11);
      }
      return kind === "day" ? new Date(y, 0, 1, 12, 0, 0, 0) : firstWorkdayOfMonth(y, 0);
    };
    const sameYearCand = buildForYear(base.getFullYear());
    if (!yearBoundaryMatch[1] && sameYearCand.getTime() > base.getTime()) {
      return finalize(sameYearCand);
    }
    return finalize(buildForYear(base.getFullYear() + nYears));
  }

  // "every N years on the (1st..4th|last) (day|workday|weekday|mon..sun) of <month>"
  const yearNthMatch = rule.match(
    /^every\s+(?:(\d+)\s+)?years?\s+on\s+(?:the\s+)?(1st|first|2nd|second|3rd|third|4th|fourth|last)\s+([a-z]+)\s+of\s+([a-z]+)$/
  );
  if (yearNthMatch && MONTH_MAP[yearNthMatch[4]] !== undefined) {
    const ordMap: Record<string, number> = {
      "1st": 1, first: 1, "2nd": 2, second: 2, "3rd": 3, third: 3, "4th": 4, fourth: 4, last: -1,
    };
    const nYears = yearNthMatch[1] ? parseInt(yearNthMatch[1], 10) : 1;
    const nth = ordMap[yearNthMatch[2]];
    const monthIdx = MONTH_MAP[yearNthMatch[4]];
    const d = nthDaySpecInMonth(base.getFullYear() + nYears, monthIdx, nth, yearNthMatch[3]);
    if (d) return finalize(d);
  }

  // "every year on december 19th"
  const yearOnMatch = rule.match(/^every\s+(?:(\d+)\s+)?years?\s+on\s+([a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?$/);
  if (yearOnMatch && MONTH_MAP[yearOnMatch[2]] !== undefined) {
    const nYears = yearOnMatch[1] ? parseInt(yearOnMatch[1], 10) : 1;
    const monthIdx = MONTH_MAP[yearOnMatch[2]];
    const dayNum = parseInt(yearOnMatch[3], 10);
    const targetYear = base.getFullYear() + nYears;
    const maxDay = lastDayOfMonth(targetYear, monthIdx).getDate();
    return finalize(new Date(targetYear, monthIdx, Math.min(dayNum, maxDay), 12, 0, 0, 0));
  }

  const intervalMatch = rule.match(/^every\s+(\d+)\s+(day|days|weekday|weekdays|workday|workdays|week|weeks|month|months|year|years)$/);
  if (intervalMatch) {
    const n = parseInt(intervalMatch[1], 10);
    const unit = intervalMatch[2];
    if (unit.startsWith("weekday") || unit.startsWith("workday")) return finalize(addWeekdays(base, n));
    if (unit.startsWith("day")) return finalize(addDays(base, n));
    if (unit.startsWith("week")) return finalize(addDays(base, n * 7));
    if (unit.startsWith("month")) return finalize(addMonthsClamped(base, n));
    if (unit.startsWith("year")) return finalize(addMonthsClamped(base, n * 12));
  }

  if (rule === "every week" || rule === "weekly") return finalize(addDays(base, 7));
  if (rule === "biweekly") return finalize(addDays(base, 14));
  if (rule === "every month" || rule === "monthly") return finalize(addMonthsClamped(base, 1));
  if (rule === "quarterly") return finalize(addMonthsClamped(base, 3));
  if (rule === "every year" || rule === "yearly" || rule === "annually") return finalize(addMonthsClamped(base, 12));

  if (rule === "every last day" || rule === "every last day of the month" || rule === "every last day of month") {
    const thisLast = lastDayOfMonth(base.getFullYear(), base.getMonth());
    if (thisLast.getTime() > base.getTime()) return finalize(thisLast);
    const nextMonth = new Date(base.getFullYear(), base.getMonth() + 1, 1, 12, 0, 0, 0);
    return finalize(lastDayOfMonth(nextMonth.getFullYear(), nextMonth.getMonth()));
  }
  if (rule === "every first day of the month" || rule === "every 1st day of the month" || rule === "every first day of month" || rule === "every 1st day of month") {
    const nextMonth = new Date(base.getFullYear(), base.getMonth() + 1, 1, 12, 0, 0, 0);
    return finalize(nextMonth);
  }
  if (rule === "every 1st workday" || rule === "every first workday" || rule === "every 1st workday of the month" || rule === "every first workday of the month") {
    const thisFirst = firstWorkdayOfMonth(base.getFullYear(), base.getMonth());
    if (thisFirst.getTime() > base.getTime()) return finalize(thisFirst);
    const nextMonth = new Date(base.getFullYear(), base.getMonth() + 1, 1, 12, 0, 0, 0);
    return finalize(firstWorkdayOfMonth(nextMonth.getFullYear(), nextMonth.getMonth()));
  }
  if (rule === "every last workday" || rule === "every last workday of the month" || rule === "every last weekday of the month") {
    const thisLast = lastWorkdayOfMonth(base.getFullYear(), base.getMonth());
    if (thisLast.getTime() > base.getTime()) return finalize(thisLast);
    const nextMonth = new Date(base.getFullYear(), base.getMonth() + 1, 1, 12, 0, 0, 0);
    return finalize(lastWorkdayOfMonth(nextMonth.getFullYear(), nextMonth.getMonth()));
  }

  // "every (1st|2nd|3rd|4th|last) (day|workday|weekday|mon..sun) of the month"
  const nthOfMonthMatch = rule.match(
    /^every\s+(1st|first|2nd|second|3rd|third|4th|fourth|last)\s+([a-z]+)\s+of\s+(?:the\s+)?month$/
  );
  if (nthOfMonthMatch) {
    const ordMap: Record<string, number> = {
      "1st": 1, first: 1, "2nd": 2, second: 2, "3rd": 3, third: 3, "4th": 4, fourth: 4, last: -1,
    };
    const nth = ordMap[nthOfMonthMatch[1]];
    const thisCand = nthDaySpecInMonth(base.getFullYear(), base.getMonth(), nth, nthOfMonthMatch[2]);
    if (thisCand && thisCand.getTime() > base.getTime()) return finalize(thisCand);
    const nextMonth = new Date(base.getFullYear(), base.getMonth() + 1, 1, 12, 0, 0, 0);
    const nextCand = nthDaySpecInMonth(nextMonth.getFullYear(), nextMonth.getMonth(), nth, nthOfMonthMatch[2]);
    if (nextCand) return finalize(nextCand);
  }

  const workMonthMatch = rule.match(/^every\s+(?:1st|first)\s+(?:workday|weekday)\s+of\s+(.+)$/);
  if (workMonthMatch) {
    const months = workMonthMatch[1].split(/[,\s]+and\s+|,\s*/).map((s) => MONTH_MAP[s.trim()]).filter((m) => m !== undefined);
    if (months.length > 0) {
      const candidates: Date[] = [];
      for (const y of [base.getFullYear(), base.getFullYear() + 1]) {
        for (const m of months) {
          const c = firstWorkdayOfMonth(y, m);
          if (c.getTime() > base.getTime()) candidates.push(c);
        }
      }
      candidates.sort((a, b) => a.getTime() - b.getTime());
      if (candidates.length > 0) return finalize(candidates[0]);
    }
  }

  const nthMatch = rule.match(/^every\s+(1st|first|2nd|second|3rd|third|4th|fourth|last)\s+([a-z]+)\s+of\s+(.+)$/);
  if (nthMatch) {
    const ordMap: Record<string, number> = {
      "1st": 1, first: 1, "2nd": 2, second: 2, "3rd": 3, third: 3, "4th": 4, fourth: 4, last: -1,
    };
    const nth = ordMap[nthMatch[1]];
    const weekday = DAY_MAP[nthMatch[2]];
    const months = nthMatch[3]
      .split(/,\s*|\s+and\s+/)
      .map((s) => MONTH_MAP[s.trim()])
      .filter((m) => m !== undefined);
    if (nth !== undefined && weekday !== undefined && months.length > 0) {
      const candidates: Date[] = [];
      for (const y of [base.getFullYear(), base.getFullYear() + 1]) {
        for (const m of months) {
          const c = nthWeekdayOfMonth(y, m, weekday, nth);
          if (c.getTime() > base.getTime()) candidates.push(c);
        }
      }
      candidates.sort((a, b) => a.getTime() - b.getTime());
      if (candidates.length > 0) return finalize(candidates[0]);
    }
  }

  if (rule.startsWith("every ")) {
    const rest = rule.slice(6).trim();
    const parts = rest.split(/,\s*|\s+and\s+/);
    const mdPairs: Array<{ m: number; d: number }> = [];
    for (const p of parts) {
      const m = p.trim().match(/^([a-z]+)\s+(\d{1,2})$/);
      if (m && MONTH_MAP[m[1]] !== undefined) {
        mdPairs.push({ m: MONTH_MAP[m[1]], d: parseInt(m[2], 10) });
      }
    }
    if (mdPairs.length > 0 && mdPairs.length === parts.length) {
      const candidates: Date[] = [];
      for (const y of [base.getFullYear(), base.getFullYear() + 1]) {
        for (const pair of mdPairs) {
          const maxD = lastDayOfMonth(y, pair.m).getDate();
          const c = new Date(y, pair.m, Math.min(pair.d, maxD), 12, 0, 0, 0);
          if (c.getTime() > base.getTime()) candidates.push(c);
        }
      }
      candidates.sort((a, b) => a.getTime() - b.getTime());
      if (candidates.length > 0) return finalize(candidates[0]);
    }

    const weekdays = parts.map((p) => DAY_MAP[p.trim()]).filter((d) => d !== undefined);
    if (weekdays.length > 0 && weekdays.length === parts.length) {
      for (let offset = 1; offset <= 7; offset++) {
        const c = addDays(base, offset);
        if (weekdays.includes(c.getDay())) return finalize(c);
      }
    }
  }

  return finalize(addDays(base, 1));
}

/**
 * Project future recurring due dates strictly after `startDueISO` within `[rangeStartISO, rangeEndISO]`.
 * Completion-based (`every!`) rules are projected forward from `startDueISO` as an estimated schedule.
 */
export function projectFutureOccurrences(
  startDueISO: string,
  ruleRaw: string,
  rangeStartISO: string,
  rangeEndISO: string,
  maxSteps = 450
): string[] {
  const trimmed = ruleRaw.trim();
  if (!trimmed || !startDueISO || startDueISO > rangeEndISO) return [];

  // Normalize "every!" -> "every" so each iteration advances from the previous
  // projected date instead of snapping back to todayISO().
  const projectedRule = trimmed.replace(/^every!/i, "every");

  const results: string[] = [];
  let cur = startDueISO;
  for (let step = 0; step < maxSteps; step++) {
    const next = computeNextOccurrence(cur, projectedRule);
    if (!next || next <= cur) break;
    if (next > rangeEndISO) break;
    if (next >= rangeStartISO) {
      results.push(next);
    }
    cur = next;
  }
  return results;
}

export interface QuickAddParsed {
  title: string;
  dueDate: string | null;
  dueTime: string | null;
  recurrence: string | null;
  priority: 0 | 1 | 2 | 3 | 4;
  projectHint: string | null; // from #Project
  sectionHint: string | null; // from /Section
}

function nextWeekdayDate(targetDay: number, forceNextWeek: boolean): string {
  const now = parseDateISO(todayISO());
  let diff = (targetDay - now.getDay() + 7) % 7;
  if (diff === 0 || forceNextWeek) diff += 7;
  return formatDateISO(addDays(now, diff));
}

/**
 * Natural-language Quick Add parser.
 * Supports:
 * - #Project and /Section routing (e.g. "#Home /Property")
 * - Priority: p0–p4 (4 = Critical, 3 = High, 2 = Medium, 1 = Low, 0 = Someday)
 * - Recurrence: daily, weekly, monthly, yearly, weekdays, weekends, every <rule>
 * - Dates: today/tod, tomorrow/tom, next week, in N days/weeks/months,
 *          (next|this) Monday..Sunday, Jan 15 (2027), MM/DD(/YY), YYYY-MM-DD
 * - Time: at 9am, at 14:30, 9:30pm
 */
export type QuickAddTokenKind = "date" | "recurrence" | "priority" | "project";

export function parseQuickAdd(raw: string, ignore?: Set<QuickAddTokenKind>): QuickAddParsed {
  let text = raw.trim();
  let dueDate: string | null = null;
  let dueTime: string | null = null;
  let recurrence: string | null = null;
  let priority: 0 | 1 | 2 | 3 | 4 = 0;
  let projectHint: string | null = null;
  let sectionHint: string | null = null;

  // 1. Project (#Home) and Section (/Property)
  if (!ignore?.has("project")) {
    const projMatch = text.match(/(?:^|\s)#([A-Za-z0-9_-]+)/);
    if (projMatch) {
      projectHint = projMatch[1];
      text = text.replace(projMatch[0], " ").trim();
    }
    const secMatch = text.match(/(?:^|\s)\/([A-Za-z0-9_-]+)/);
    if (secMatch) {
      sectionHint = secMatch[1];
      text = text.replace(secMatch[0], " ").trim();
    }
  }

  // 2. Priority (p0..p4, matching 0 - Someday .. 4 - Critical)
  if (!ignore?.has("priority")) {
    const prioMatch = text.match(/(?:^|\s)p([0-4])(?=\s|$)/i);
    if (prioMatch) {
      priority = parseInt(prioMatch[1], 10) as 0 | 1 | 2 | 3 | 4;
      text = text.replace(prioMatch[0], " ").trim();
    }
  }

  // 3. Time ("at 9am", "at 2:30pm", "at 14:00", "8:30am", "9:30pm", "2pm")
  if (!ignore?.has("date")) {
    const timeMatch = text.match(/(?:\bat\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b|\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b)/i);
    if (timeMatch) {
      let hr = parseInt(timeMatch[1] ?? timeMatch[4], 10);
      const minStr = timeMatch[2] ?? timeMatch[5];
      const min = minStr ? parseInt(minStr, 10) : 0;
      const ampm = (timeMatch[3] ?? timeMatch[6])?.toLowerCase();
      if (ampm === "pm" && hr < 12) hr += 12;
      if (ampm === "am" && hr === 12) hr = 0;
      dueTime = `${String(hr).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
      text = text.replace(timeMatch[0], " ").trim();
    }
  }

  // 4. Recurrence ("every ..." or standalone daily/weekly/monthly/yearly/weekends/weekdays)
  if (!ignore?.has("recurrence")) {
    const everyMatch = text.match(
      /\b(every!?\s+(?:(?:1st|first|2nd|second|3rd|third|4th|fourth|last)\s+(?:day|workday|weekday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?:\s+of\s+(?:the\s+(?:month|year)|[a-z,\s]+))?|\d{1,2}(?:st|nd|rd|th)\s+(?:day\s+)?of\s+(?:the\s+)?month|\d+\s+(?:days?|weekdays?|workdays?|weeks?|months?|years?)(?:\s+on\s+(?:the\s+)?(?:(?:1st|first|2nd|second|3rd|third|4th|fourth|last)\s+[a-z]+(?:\s+of\s+[a-z]+)?|\d{1,2}(?:st|nd|rd|th)?|[a-z]+\s+\d{1,2}(?:st|nd|rd|th)?|(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?:\s*(?:,|and)\s*(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday))*))?|(?:week|month|year)\s+on\s+(?:the\s+)?(?:(?:1st|first|2nd|second|3rd|third|4th|fourth|last)\s+[a-z]+(?:\s+of\s+[a-z]+)?|\d{1,2}(?:st|nd|rd|th)?|[a-z]+\s+\d{1,2}(?:st|nd|rd|th)?|(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?:\s*(?:,|and)\s*(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday))*)|(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?:\s*(?:,|and)\s*(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday))*|day|week|month|year|weekend|workday|weekday|last\s+day|last\s+workday|[a-z]+\s+\d{1,2}(?:\s*,\s*[a-z]+\s+\d{1,2})*))\b/i
    );
    if (everyMatch) {
      recurrence = normalizeRecurrenceLabel(everyMatch[1].trim());
      text = text.replace(everyMatch[0], " ").trim();
    } else {
      const simpleRec = text.match(/\b(daily|weekly|biweekly|monthly|quarterly|yearly|annually|weekends|weekdays)\b/i);
      if (simpleRec) {
        const map: Record<string, string> = {
          daily: "Daily",
          weekly: "Weekly",
          biweekly: "Every 2 Weeks",
          monthly: "Monthly",
          quarterly: "Quarterly",
          yearly: "Yearly",
          annually: "Yearly",
          weekends: "Weekends",
          weekdays: "Weekdays",
        };
        recurrence = map[simpleRec[1].toLowerCase()];
        text = text.replace(simpleRec[0], " ").trim();
      }
    }
  }

  // 5–9. Dates
  if (!ignore?.has("date")) {
    // 5. Explicit ISO date YYYY-MM-DD
    const isoMatch = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
    if (isoMatch) {
      dueDate = isoMatch[1];
      text = text.replace(isoMatch[0], " ").trim();
    }

    // 6. Relative dates: today/tod, tomorrow/tom, next week, in N days/weeks/months
    const now = parseDateISO(todayISO());
    if (!dueDate && /\b(today|tod)\b/i.test(text)) {
      dueDate = todayISO();
      text = text.replace(/\b(today|tod)\b/i, " ").trim();
    } else if (!dueDate && /\b(tomorrow|tom)\b/i.test(text)) {
      dueDate = formatDateISO(addDays(now, 1));
      text = text.replace(/\b(tomorrow|tom)\b/i, " ").trim();
    } else if (!dueDate && /\bnext\s+week\b/i.test(text)) {
      dueDate = formatDateISO(addDays(now, 7));
      text = text.replace(/\bnext\s+week\b/i, " ").trim();
    } else if (!dueDate) {
      const inMatch = text.match(/\bin\s+(\d+)\s+(day|days|week|weeks|month|months)\b/i);
      if (inMatch) {
        const n = parseInt(inMatch[1], 10);
        const u = inMatch[2].toLowerCase();
        if (u.startsWith("day")) dueDate = formatDateISO(addDays(now, n));
        else if (u.startsWith("week")) dueDate = formatDateISO(addDays(now, n * 7));
        else if (u.startsWith("month")) dueDate = formatDateISO(addMonthsClamped(now, n));
        text = text.replace(inMatch[0], " ").trim();
      }
    }

    // 7. Month + Day ("Jan 15", "Mar 2 2027", "April 1")
    if (!dueDate) {
      const mdMatch = text.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:(?:,?\s+)(\d{4}))?\b/i);
      if (mdMatch) {
        const m = MONTH_MAP[mdMatch[1].toLowerCase()];
        const day = parseInt(mdMatch[2], 10);
        let year = mdMatch[3] ? parseInt(mdMatch[3], 10) : now.getFullYear();
        let candidate = new Date(year, m, day, 12, 0, 0, 0);
        if (!mdMatch[3] && candidate.getTime() < now.getTime()) {
          candidate = new Date(year + 1, m, day, 12, 0, 0, 0);
        }
        dueDate = formatDateISO(candidate);
        text = text.replace(mdMatch[0], " ").trim();
      }
    }

    // 8. Slash date (MM/DD or MM/DD/YY or MM/DD/YYYY)
    if (!dueDate) {
      const slashMatch = text.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
      if (slashMatch) {
        const m = parseInt(slashMatch[1], 10) - 1;
        const d = parseInt(slashMatch[2], 10);
        let y = now.getFullYear();
        if (slashMatch[3]) {
          y = parseInt(slashMatch[3], 10);
          if (y < 100) y += 2000;
        }
        let candidate = new Date(y, m, d, 12, 0, 0, 0);
        if (!slashMatch[3] && candidate.getTime() < now.getTime()) {
          candidate = new Date(y + 1, m, d, 12, 0, 0, 0);
        }
        dueDate = formatDateISO(candidate);
        text = text.replace(slashMatch[0], " ").trim();
      }
    }

    // 9. Weekday ("next Friday", "Monday", "this Sat")
    if (!dueDate) {
      const wdMatch = text.match(/\b(?:(next|this)\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\b/i);
      if (wdMatch) {
        const forceNext = wdMatch[1]?.toLowerCase() === "next";
        const wd = DAY_MAP[wdMatch[2].toLowerCase()];
        if (wd !== undefined) {
          dueDate = nextWeekdayDate(wd, forceNext);
          text = text.replace(wdMatch[0], " ").trim();
        }
      }
    }
  }

  // If recurring was specified with no explicit date, default to today
  if (recurrence && !dueDate && !ignore?.has("date")) {
    dueDate = todayISO();
  }

  return {
    title: text.replace(/\s{2,}/g, " ").trim(),
    dueDate,
    dueTime,
    recurrence,
    priority,
    projectHint,
    sectionHint,
  };
}
