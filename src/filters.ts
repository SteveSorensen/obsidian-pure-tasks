import {
  FilterField,
  FilterOperator,
  FilterRule,
  PRIORITY_LABELS,
  PriorityLevel,
  PureTask,
  SavedFilter,
} from "./types";
import { addDays, formatDateISO, parseDateISO, todayISO } from "./recurrence";

export interface OperatorSpec {
  op: FilterOperator;
  label: string;
  needsValue: boolean;
  valueKind?: "text" | "date" | "number" | "priority" | "project" | "status";
}

export const FILTER_FIELD_LABELS: Record<FilterField, string> = {
  dueDate: "Due Date",
  priority: "Priority",
  status: "Status",
  project: "Project",
  type: "Section",
  title: "Title",
  recurrence: "Recurrence",
  tags: "Tags",
  subtasks: "Subtasks",
  yaml: "YAML Property",
};

export const FIELD_OPERATORS: Record<FilterField, OperatorSpec[]> = {
  dueDate: [
    { op: "has_date", label: "has a date", needsValue: false },
    { op: "no_date", label: "has no date", needsValue: false },
    { op: "today", label: "is today", needsValue: false },
    { op: "overdue", label: "is overdue", needsValue: false },
    { op: "next_7_days", label: "is in next 7 days", needsValue: false },
    { op: "within_days", label: "within next N days", needsValue: true, valueKind: "number" },
    { op: "is", label: "is on", needsValue: true, valueKind: "date" },
    { op: "before", label: "is before", needsValue: true, valueKind: "date" },
    { op: "on_or_before", label: "is on or before", needsValue: true, valueKind: "date" },
    { op: "after", label: "is after", needsValue: true, valueKind: "date" },
    { op: "on_or_after", label: "is on or after", needsValue: true, valueKind: "date" },
  ],
  priority: [
    { op: "has_priority", label: "has priority (1–4)", needsValue: false },
    { op: "no_priority", label: "no priority (Someday)", needsValue: false },
    { op: "is", label: "is", needsValue: true, valueKind: "priority" },
    { op: "is_not", label: "is not", needsValue: true, valueKind: "priority" },
    { op: "gte", label: "is at least (≥)", needsValue: true, valueKind: "priority" },
    { op: "lte", label: "is at most (≤)", needsValue: true, valueKind: "priority" },
    { op: "gt", label: "is greater than (>)", needsValue: true, valueKind: "priority" },
    { op: "lt", label: "is less than (<)", needsValue: true, valueKind: "priority" },
  ],
  status: [
    { op: "is", label: "is", needsValue: true, valueKind: "status" },
    { op: "is_not", label: "is not", needsValue: true, valueKind: "status" },
  ],
  project: [
    { op: "is", label: "is", needsValue: true, valueKind: "project" },
    { op: "is_not", label: "is not", needsValue: true, valueKind: "project" },
    { op: "contains", label: "contains", needsValue: true, valueKind: "text" },
    { op: "not_contains", label: "does not contain", needsValue: true, valueKind: "text" },
    { op: "starts_with", label: "starts with", needsValue: true, valueKind: "text" },
    { op: "ends_with", label: "ends with", needsValue: true, valueKind: "text" },
  ],
  type: [
    { op: "is", label: "is", needsValue: true, valueKind: "text" },
    { op: "is_not", label: "is not", needsValue: true, valueKind: "text" },
    { op: "contains", label: "contains", needsValue: true, valueKind: "text" },
    { op: "not_contains", label: "does not contain", needsValue: true, valueKind: "text" },
    { op: "starts_with", label: "starts with", needsValue: true, valueKind: "text" },
    { op: "ends_with", label: "ends with", needsValue: true, valueKind: "text" },
    { op: "exists", label: "is set", needsValue: false },
    { op: "not_exists", label: "is empty", needsValue: false },
  ],
  title: [
    { op: "contains", label: "contains", needsValue: true, valueKind: "text" },
    { op: "not_contains", label: "does not contain", needsValue: true, valueKind: "text" },
    { op: "is", label: "is", needsValue: true, valueKind: "text" },
    { op: "is_not", label: "is not", needsValue: true, valueKind: "text" },
    { op: "starts_with", label: "starts with", needsValue: true, valueKind: "text" },
    { op: "ends_with", label: "ends with", needsValue: true, valueKind: "text" },
  ],
  recurrence: [
    { op: "is_recurring", label: "is recurring", needsValue: false },
    { op: "not_recurring", label: "is not recurring", needsValue: false },
    { op: "contains", label: "contains", needsValue: true, valueKind: "text" },
    { op: "not_contains", label: "does not contain", needsValue: true, valueKind: "text" },
    { op: "is", label: "is", needsValue: true, valueKind: "text" },
    { op: "is_not", label: "is not", needsValue: true, valueKind: "text" },
  ],
  tags: [
    { op: "includes", label: "includes tag", needsValue: true, valueKind: "text" },
    { op: "excludes", label: "excludes tag", needsValue: true, valueKind: "text" },
    { op: "contains", label: "tag contains", needsValue: true, valueKind: "text" },
    { op: "not_contains", label: "tag does not contain", needsValue: true, valueKind: "text" },
    { op: "contains_any", label: "contains any of (comma)", needsValue: true, valueKind: "text" },
    { op: "contains_all", label: "contains all of (comma)", needsValue: true, valueKind: "text" },
    { op: "has_any", label: "has any tag", needsValue: false },
    { op: "has_none", label: "has no tags", needsValue: false },
  ],
  subtasks: [
    { op: "has_open", label: "has open subtasks", needsValue: false },
    { op: "has_any", label: "has any subtasks", needsValue: false },
    { op: "has_none", label: "has no subtasks", needsValue: false },
  ],
  yaml: [
    { op: "is", label: "equals", needsValue: true, valueKind: "text" },
    { op: "is_not", label: "does not equal", needsValue: true, valueKind: "text" },
    { op: "contains", label: "contains", needsValue: true, valueKind: "text" },
    { op: "not_contains", label: "does not contain", needsValue: true, valueKind: "text" },
    { op: "starts_with", label: "starts with", needsValue: true, valueKind: "text" },
    { op: "ends_with", label: "ends with", needsValue: true, valueKind: "text" },
    { op: "exists", label: "is set", needsValue: false },
    { op: "not_exists", label: "is empty", needsValue: false },
  ],
};

function stringifyYamlValue(val: unknown): string {
  if (val === null || val === undefined) return "";
  if (Array.isArray(val)) return val.map((v) => String(v)).join(", ");
  return String(val).trim();
}

function splitFilterValues(raw: string, stripHash = false): string[] {
  return raw
    .split(",")
    .map((s) => (stripHash ? s.trim().replace(/^#+/, "") : s.trim()).toLowerCase())
    .filter(Boolean);
}

function matchTextOp(haystack: string, op: FilterOperator, rawVal: string): boolean {
  const parts = splitFilterValues(rawVal);
  if (parts.length === 0) return true;
  if (op === "is") return parts.some((p) => haystack === p);
  if (op === "is_not") return parts.every((p) => haystack !== p);
  if (op === "contains") return parts.some((p) => haystack.includes(p));
  if (op === "not_contains") return parts.every((p) => !haystack.includes(p));
  if (op === "starts_with") return parts.some((p) => haystack.startsWith(p));
  if (op === "ends_with") return parts.some((p) => haystack.endsWith(p));
  return true;
}

export function evaluateFilterRule(
  task: PureTask,
  rule: FilterRule,
  today: string,
  weekEnd: string
): boolean {
  const val = (rule.value ?? "").trim().toLowerCase();

  switch (rule.field) {
    case "dueDate": {
      if (rule.operator === "has_date") return task.dueDate !== null;
      if (rule.operator === "no_date") return task.dueDate === null;
      if (rule.operator === "today") return task.dueDate === today;
      if (rule.operator === "overdue") return task.dueDate !== null && task.dueDate < today;
      if (rule.operator === "next_7_days") {
        return task.dueDate !== null && task.dueDate >= today && task.dueDate <= weekEnd;
      }
      if (rule.operator === "within_days") {
        const days = Math.max(0, Number(rule.value ?? 7) || 0);
        const endIso = formatDateISO(addDays(parseDateISO(today), days));
        return task.dueDate !== null && task.dueDate >= today && task.dueDate <= endIso;
      }
      if (!val) return true;
      if (!task.dueDate) return false;
      if (rule.operator === "is") return task.dueDate === val;
      if (rule.operator === "before") return task.dueDate < val;
      if (rule.operator === "on_or_before") return task.dueDate <= val;
      if (rule.operator === "after") return task.dueDate > val;
      if (rule.operator === "on_or_after") return task.dueDate >= val;
      return true;
    }

    case "priority": {
      if (rule.operator === "has_priority") return task.priority > 0;
      if (rule.operator === "no_priority") return task.priority === 0;
      const target = Number(rule.value ?? 0);
      if (rule.operator === "is") return task.priority === target;
      if (rule.operator === "is_not") return task.priority !== target;
      if (rule.operator === "gte") return task.priority >= target;
      if (rule.operator === "lte") return task.priority <= target;
      if (rule.operator === "gt") return task.priority > target;
      if (rule.operator === "lt") return task.priority < target;
      return true;
    }

    case "status": {
      const st = (task.status || "Todo").trim().toLowerCase();
      if (rule.operator === "is") return st === val;
      if (rule.operator === "is_not") return st !== val;
      return true;
    }

    case "project": {
      const p = task.projectName.trim().toLowerCase();
      return matchTextOp(p, rule.operator, val);
    }

    case "type": {
      const sec = task.section.trim().toLowerCase();
      if (rule.operator === "exists") return sec.length > 0;
      if (rule.operator === "not_exists") return sec.length === 0;
      return matchTextOp(sec, rule.operator, val);
    }

    case "title": {
      const title = task.title.trim().toLowerCase();
      return matchTextOp(title, rule.operator, val);
    }

    case "recurrence": {
      const rec = (task.recurrence ?? "").trim().toLowerCase();
      if (rule.operator === "is_recurring") return rec.length > 0;
      if (rule.operator === "not_recurring") return rec.length === 0;
      return matchTextOp(rec, rule.operator, val);
    }

    case "tags": {
      const tags = task.tags.map((t) => t.toLowerCase());
      if (rule.operator === "has_any") return tags.length > 0;
      if (rule.operator === "has_none") return tags.length === 0;
      const parts = splitFilterValues(val, true);
      if (parts.length === 0) return true;
      if (rule.operator === "includes") return parts.some((p) => tags.includes(p));
      if (rule.operator === "excludes") return parts.every((p) => !tags.includes(p));
      if (rule.operator === "contains") return parts.some((p) => tags.some((t) => t.includes(p)));
      if (rule.operator === "not_contains") return parts.every((p) => !tags.some((t) => t.includes(p)));
      if (rule.operator === "contains_any") return parts.some((p) => tags.includes(p));
      if (rule.operator === "contains_all") return parts.every((p) => tags.includes(p));
      return true;
    }

    case "subtasks": {
      if (rule.operator === "has_open") return task.subtasks.some((s) => !s.completed);
      if (rule.operator === "has_any") return task.subtasks.length > 0;
      if (rule.operator === "has_none") return task.subtasks.length === 0;
      return true;
    }

    case "yaml": {
      const key = (rule.yamlKey ?? "").trim();
      if (!key) return true;
      const fm = task.rawFrontmatter ?? {};
      const matchedKey = Object.keys(fm).find((k) => k.toLowerCase() === key.toLowerCase());
      const rawVal = matchedKey ? fm[matchedKey] : undefined;
      const hasVal = rawVal !== undefined && rawVal !== null && stringifyYamlValue(rawVal) !== "";

      if (rule.operator === "exists") return hasVal;
      if (rule.operator === "not_exists") return !hasVal;
      if (!hasVal) return rule.operator === "is_not" || rule.operator === "not_contains";

      if (Array.isArray(rawVal)) {
        const lowerArr = rawVal.map((x) => String(x).trim().toLowerCase());
        const parts = splitFilterValues(val);
        if (parts.length === 0) return true;
        if (rule.operator === "is") return parts.some((p) => lowerArr.includes(p));
        if (rule.operator === "is_not") return parts.every((p) => !lowerArr.includes(p));
        if (rule.operator === "contains") return parts.some((p) => lowerArr.some((x) => x.includes(p)));
        if (rule.operator === "not_contains") return parts.every((p) => !lowerArr.some((x) => x.includes(p)));
        if (rule.operator === "starts_with") return parts.some((p) => lowerArr.some((x) => x.startsWith(p)));
        if (rule.operator === "ends_with") return parts.some((p) => lowerArr.some((x) => x.endsWith(p)));
      } else {
        const str = stringifyYamlValue(rawVal).toLowerCase();
        return matchTextOp(str, rule.operator, val);
      }
      return true;
    }
  }
}

export function evaluateFilter(task: PureTask, filter: SavedFilter): boolean {
  if (task.isActiveChecklist) return false;
  if (!filter.rules || filter.rules.length === 0) return true;
  const today = todayISO();
  const weekEnd = formatDateISO(addDays(parseDateISO(today), 7));

  if (filter.matchMode === "any") {
    return filter.rules.some((r) => evaluateFilterRule(task, r, today, weekEnd));
  }
  return filter.rules.every((r) => evaluateFilterRule(task, r, today, weekEnd));
}

export function describeFilter(filter: SavedFilter): string {
  if (!filter.rules || filter.rules.length === 0) return "All tasks";
  const sep = filter.matchMode === "any" ? " OR " : " · ";
  return filter.rules
    .map((r) => {
      const specs = FIELD_OPERATORS[r.field] || [];
      const spec = specs.find((s) => s.op === r.operator);
      const opLabel = spec ? spec.label : r.operator;
      if (r.field === "yaml") {
        const key = r.yamlKey || "property";
        return spec?.needsValue ? `${key} ${opLabel} "${r.value || ""}"` : `${key} ${opLabel}`;
      }
      if (r.field === "priority" && spec?.needsValue) {
        const lbl = PRIORITY_LABELS[Number(r.value ?? 0) as PriorityLevel] || r.value;
        return `Priority ${opLabel} ${lbl}`;
      }
      if (spec?.needsValue) {
        return `${FILTER_FIELD_LABELS[r.field]} ${opLabel} ${r.value || ""}`;
      }
      return `${FILTER_FIELD_LABELS[r.field]} ${opLabel}`;
    })
    .join(sep);
}
