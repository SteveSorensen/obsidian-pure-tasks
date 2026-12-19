import { FilterField, FilterOperator, FilterRule, PRIORITY_LABELS, PriorityLevel, PureTask, SavedFilter } from "./types";
import { addDays, formatDateISO, parseDateISO, todayISO } from "./recurrence";

export interface OperatorSpec {
  op: FilterOperator;
  label: string;
  needsValue: boolean;
}

export const FILTER_FIELD_LABELS: Record<FilterField, string> = {
  dueDate: "Due Date",
  priority: "Priority",
  project: "Project",
  type: "Type / Section",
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
  ],
  priority: [
    { op: "has_priority", label: "has priority (1–4)", needsValue: false },
    { op: "no_priority", label: "no priority (0 - Someday)", needsValue: false },
    { op: "is", label: "is", needsValue: true },
    { op: "gte", label: "is at least", needsValue: true },
    { op: "lte", label: "is at most", needsValue: true },
  ],
  project: [
    { op: "is", label: "is", needsValue: true },
    { op: "is_not", label: "is not", needsValue: true },
  ],
  type: [
    { op: "is", label: "is", needsValue: true },
    { op: "is_not", label: "is not", needsValue: true },
    { op: "exists", label: "is set", needsValue: false },
    { op: "not_exists", label: "is empty", needsValue: false },
  ],
  recurrence: [
    { op: "is_recurring", label: "is recurring", needsValue: false },
    { op: "not_recurring", label: "is not recurring", needsValue: false },
    { op: "contains", label: "rule contains", needsValue: true },
  ],
  tags: [
    { op: "includes", label: "includes tag", needsValue: true },
    { op: "excludes", label: "excludes tag", needsValue: true },
    { op: "has_any", label: "has any tag", needsValue: false },
    { op: "has_none", label: "has no tags", needsValue: false },
  ],
  subtasks: [
    { op: "has_open", label: "has open subtasks", needsValue: false },
    { op: "has_any", label: "has any subtasks", needsValue: false },
    { op: "has_none", label: "has no subtasks", needsValue: false },
  ],
  yaml: [
    { op: "is", label: "equals", needsValue: true },
    { op: "is_not", label: "does not equal", needsValue: true },
    { op: "contains", label: "contains", needsValue: true },
    { op: "exists", label: "exists", needsValue: false },
    { op: "not_exists", label: "does not exist", needsValue: false },
  ],
};

function stringifyYamlValue(val: unknown): string {
  if (val === null || val === undefined) return "";
  if (Array.isArray(val)) return val.map((v) => String(v)).join(", ");
  return String(val).trim();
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
      return true;
    }

    case "priority": {
      if (rule.operator === "has_priority") return task.priority > 0;
      if (rule.operator === "no_priority") return task.priority === 0;
      const target = Number(rule.value ?? 0);
      if (rule.operator === "is") return task.priority === target;
      if (rule.operator === "gte") return task.priority >= target;
      if (rule.operator === "lte") return task.priority <= target;
      return true;
    }

    case "project": {
      const p = task.projectName.trim().toLowerCase();
      if (rule.operator === "is") return p === val;
      if (rule.operator === "is_not") return p !== val;
      return true;
    }

    case "type": {
      const sec = task.section.trim().toLowerCase();
      if (rule.operator === "exists") return sec.length > 0;
      if (rule.operator === "not_exists") return sec.length === 0;
      if (rule.operator === "is") return sec === val;
      if (rule.operator === "is_not") return sec !== val;
      return true;
    }

    case "recurrence": {
      const rec = (task.recurrence ?? "").trim().toLowerCase();
      if (rule.operator === "is_recurring") return rec.length > 0;
      if (rule.operator === "not_recurring") return rec.length === 0;
      if (rule.operator === "contains") return rec.includes(val);
      return true;
    }

    case "tags": {
      const tags = task.tags.map((t) => t.toLowerCase());
      if (rule.operator === "has_any") return tags.length > 0;
      if (rule.operator === "has_none") return tags.length === 0;
      const needle = val.replace(/^#/, "");
      if (rule.operator === "includes") return tags.includes(needle);
      if (rule.operator === "excludes") return !tags.includes(needle);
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
      // Case-insensitive key lookup
      const matchedKey = Object.keys(fm).find((k) => k.toLowerCase() === key.toLowerCase());
      const rawVal = matchedKey ? fm[matchedKey] : undefined;
      const hasVal = rawVal !== undefined && rawVal !== null && stringifyYamlValue(rawVal) !== "";

      if (rule.operator === "exists") return hasVal;
      if (rule.operator === "not_exists") return !hasVal;
      if (!hasVal) return rule.operator === "is_not";

      if (Array.isArray(rawVal)) {
        const lowerArr = rawVal.map((x) => String(x).trim().toLowerCase());
        if (rule.operator === "is") return lowerArr.includes(val);
        if (rule.operator === "is_not") return !lowerArr.includes(val);
        if (rule.operator === "contains") return lowerArr.some((x) => x.includes(val));
      } else {
        const str = stringifyYamlValue(rawVal).toLowerCase();
        if (rule.operator === "is") return str === val;
        if (rule.operator === "is_not") return str !== val;
        if (rule.operator === "contains") return str.includes(val);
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
