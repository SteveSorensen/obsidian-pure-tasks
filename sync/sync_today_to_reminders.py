#!/usr/bin/env python3
"""
Pure Tasks <-> Apple Reminders (Today) Sync for macOS & Apple Watch.

1. Pulls completed items from the dedicated Apple Reminders list ("Pure Tasks")
   back into Obsidian Pure Tasks Markdown files (advancing recurring dates in place).
2. Pushes all tasks due Today or Overdue from Obsidian -> Apple Reminders ("Pure Tasks"),
   so your Apple Watch and iPhone Lock Screen always show what's on tap today.
3. Leaves your Apple Reminders "Shopping" list completely untouched.
"""

import argparse
import calendar
import datetime as dt
import json
import os
import re
import subprocess
import sys
from pathlib import Path

TASK_RE = re.compile(r"^(\s*)-\s+\[([ xX])\]\s+(.*)$")
DUE_RE = re.compile(r"📅\s*(\d{4}-\d{2}-\d{2})")
TIME_RE = re.compile(r"⏰\s*(\d{2}:\d{2})")
REC_RE = re.compile(r"🔁\s*([^📅⏰⏫🔼🔽]+?)(?=\s*(?:📅|⏰|⏫|🔼|🔽|$))")

DAY_MAP = {
    "mon": 0, "monday": 0, "tue": 1, "tues": 1, "tuesday": 1,
    "wed": 2, "wednesday": 2, "thu": 3, "thur": 3, "thurs": 3, "thursday": 3,
    "fri": 4, "friday": 4, "sat": 5, "saturday": 5, "sun": 6, "sunday": 6,
}
MONTH_MAP = {
    "jan": 1, "january": 1, "feb": 2, "february": 2, "mar": 3, "march": 3,
    "apr": 4, "april": 4, "may": 5, "jun": 6, "june": 6, "jul": 7, "july": 7,
    "aug": 8, "august": 8, "sep": 9, "sept": 9, "september": 9,
    "oct": 10, "october": 10, "nov": 11, "november": 11, "dec": 12, "december": 12,
}


def add_months(d: dt.date, months: int) -> dt.date:
    m0 = d.month - 1 + months
    y = d.year + m0 // 12
    m = m0 % 12 + 1
    max_d = calendar.monthrange(y, m)[1]
    return dt.date(y, m, min(d.day, max_d))


def first_workday(y: int, m: int) -> dt.date:
    d = dt.date(y, m, 1)
    while d.weekday() >= 5:
        d += dt.timedelta(days=1)
    return d


def nth_weekday(y: int, m: int, wd: int, nth: int) -> dt.date:
    if nth == -1:
        d = dt.date(y, m, calendar.monthrange(y, m)[1])
        while d.weekday() != wd:
            d -= dt.timedelta(days=1)
        return d
    d = dt.date(y, m, 1)
    diff = (wd - d.weekday()) % 7
    return d + dt.timedelta(days=diff + (nth - 1) * 7)


def compute_next_date(due_iso: str, rule_raw: str) -> str:
    base = dt.date.fromisoformat(due_iso)
    rule = re.sub(r"\s+at\s+\d{1,2}(:\d{2})?\s*(am|pm)?$", "", rule_raw.strip().lower()).strip()

    if rule in ("every day", "daily"):
        return (base + dt.timedelta(days=1)).isoformat()
    if rule in ("every weekend", "weekends"):
        d = base + dt.timedelta(days=1)
        while d.weekday() < 5:
            d += dt.timedelta(days=1)
        return d.isoformat()
    if rule in ("every workday", "every weekday"):
        d = base + dt.timedelta(days=1)
        while d.weekday() >= 5:
            d += dt.timedelta(days=1)
        return d.isoformat()

    m = re.match(r"^every\s+(\d+)\s+(day|days|week|weeks|month|months|year|years)$", rule)
    if m:
        n, unit = int(m.group(1)), m.group(2)
        if unit.startswith("day"):
            return (base + dt.timedelta(days=n)).isoformat()
        if unit.startswith("week"):
            return (base + dt.timedelta(weeks=n)).isoformat()
        if unit.startswith("month"):
            return add_months(base, n).isoformat()
        if unit.startswith("year"):
            return add_months(base, n * 12).isoformat()

    if rule in ("every week", "weekly"):
        return (base + dt.timedelta(weeks=1)).isoformat()
    if rule in ("every month", "monthly"):
        return add_months(base, 1).isoformat()
    if rule in ("every year", "yearly"):
        return add_months(base, 12).isoformat()
    if rule == "every last day":
        nm = add_months(dt.date(base.year, base.month, 1), 1)
        return dt.date(nm.year, nm.month, calendar.monthrange(nm.year, nm.month)[1]).isoformat()
    if rule in ("every 1st workday", "every first workday"):
        nm = add_months(dt.date(base.year, base.month, 1), 1)
        return first_workday(nm.year, nm.month).isoformat()

    m = re.match(r"^every\s+(?:1st|first)\s+(?:workday|weekday)\s+of\s+(.+)$", rule)
    if m:
        months = [MONTH_MAP[p.strip()] for p in re.split(r",\s*|\s+and\s+", m.group(1)) if p.strip() in MONTH_MAP]
        cands = [first_workday(y, mo) for y in (base.year, base.year + 1) for mo in months if first_workday(y, mo) > base]
        if cands:
            return min(cands).isoformat()

    m = re.match(r"^every\s+(1st|first|2nd|second|3rd|third|4th|fourth|last)\s+([a-z]+)\s+of\s+(.+)$", rule)
    if m:
        ords = {"1st": 1, "first": 1, "2nd": 2, "second": 2, "3rd": 3, "third": 3, "4th": 4, "fourth": 4, "last": -1}
        nth = ords[m.group(1)]
        wd = DAY_MAP.get(m.group(2))
        months = [MONTH_MAP[p.strip()] for p in re.split(r",\s*|\s+and\s+", m.group(3)) if p.strip() in MONTH_MAP]
        if wd is not None and months:
            cands = [nth_weekday(y, mo, wd, nth) for y in (base.year, base.year + 1) for mo in months if nth_weekday(y, mo, wd, nth) > base]
            if cands:
                return min(cands).isoformat()

    if rule.startswith("every "):
        parts = re.split(r",\s*|\s+and\s+", rule[6:].strip())
        # Month/day pairs
        pairs = []
        for p in parts:
            pm = re.match(r"^([a-z]+)\s+(\d{1,2})$", p.strip())
            if pm and pm.group(1) in MONTH_MAP:
                pairs.append((MONTH_MAP[pm.group(1)], int(pm.group(2))))
        if pairs and len(pairs) == len(parts):
            cands = []
            for y in (base.year, base.year + 1):
                for mo, day in pairs:
                    c = dt.date(y, mo, min(day, calendar.monthrange(y, mo)[1]))
                    if c > base:
                        cands.append(c)
            if cands:
                return min(cands).isoformat()
        # Weekdays
        wds = [DAY_MAP[p.strip()] for p in parts if p.strip() in DAY_MAP]
        if wds and len(wds) == len(parts):
            for offset in range(1, 8):
                c = base + dt.timedelta(days=offset)
                if c.weekday() in wds:
                    return c.isoformat()

    return (base + dt.timedelta(days=1)).isoformat()


def run_jxa(script: str, arg_json: str = "") -> dict:
    proc = subprocess.run(
        ["/usr/bin/osascript", "-l", "JavaScript", "-e", script, arg_json],
        capture_output=True,
        text=True,
        timeout=30,
    )
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip() or f"osascript failed ({proc.returncode})")
    out = proc.stdout.strip()
    return json.loads(out) if out else {}


JXA_READ = r"""
function run(argv) {
  const cfg = JSON.parse(argv[0]);
  const app = Application("Reminders");
  let list = null;
  const lists = app.lists.whose({name: cfg.listName})();
  if (lists.length > 0) {
    list = lists[0];
  } else {
    list = app.List({name: cfg.listName});
    app.lists.push(list);
  }
  const openItems = [];
  const completedItems = [];
  const rems = list.reminders();
  for (let i = 0; i < rems.length; i++) {
    const r = rems[i];
    const obj = {id: r.id(), name: r.name(), completed: r.completed()};
    if (obj.completed) completedItems.push(obj);
    else openItems.push(obj);
  }
  return JSON.stringify({open: openItems, completed: completedItems});
}
"""

JXA_APPLY = r"""
function run(argv) {
  const cfg = JSON.parse(argv[0]);
  const app = Application("Reminders");
  const list = app.lists.whose({name: cfg.listName})()[0];
  let added = 0, removed = 0;

  // Remove stale open reminders & already-synced completed reminders
  const removeSet = new Set(cfg.removeIds || []);
  const rems = list.reminders();
  for (let i = rems.length - 1; i >= 0; i--) {
    if (removeSet.has(rems[i].id())) {
      app.delete(rems[i]);
      removed++;
    }
  }

  // Add missing Today/Overdue reminders
  for (const t of (cfg.toAdd || [])) {
    const props = {name: t.title};
    if (t.dueDate) {
      const parts = t.dueDate.split("-").map(Number);
      const hr = t.dueTime ? Number(t.dueTime.split(":")[0]) : 9;
      const mn = t.dueTime ? Number(t.dueTime.split(":")[1]) : 0;
      props.dueDate = new Date(parts[0], parts[1] - 1, parts[2], hr, mn, 0);
    }
    if (t.body) props.body = t.body;
    const rem = app.Reminder(props);
    list.reminders.push(rem);
    added++;
  }
  return JSON.stringify({added, removed});
}
"""


def parse_frontmatter(text: str) -> dict:
    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        return {}
    fm = {}
    for line in lines[1:]:
        if line.strip() == "---":
            break
        if ":" in line:
            k, v = line.split(":", 1)
            fm[k.strip().lower()] = v.strip().strip('"').strip("'")
    return fm


def parse_vault_tasks(tasks_dir: Path):
    items = []
    skip_dirs = {"Templates", "Active"}
    for sub in sorted(tasks_dir.iterdir()):
        if not sub.is_dir() or sub.name in skip_dirs or sub.name.startswith("."):
            continue
        for md in sorted(sub.rglob("*.md")):
            text = md.read_text(encoding="utf-8")
            fm = parse_frontmatter(text)
            status = fm.get("status", "Todo").lower()
            if status == "archived":
                continue
            completed = status in ("done", "completed")
            due = fm.get("due")
            if due:
                m = re.match(r"^(\d{4}-\d{2}-\d{2})", due)
                due = m.group(1) if m else None
            items.append({
                "file": md,
                "project": sub.name,
                "completed": completed,
                "title": fm.get("title") or md.stem,
                "dueDate": due,
                "dueTime": fm.get("due_time") or None,
                "recurrence": fm.get("recurrence") or None,
            })
    return items


def complete_in_obsidian(item: dict):
    text = item["file"].read_text(encoding="utf-8")
    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        return
    end_idx = -1
    for i in range(1, len(lines)):
        if lines[i].strip() == "---":
            end_idx = i
            break
    if end_idx == -1:
        return

    if item["recurrence"] and item["dueDate"]:
        next_due = compute_next_date(item["dueDate"], item["recurrence"])
        replaced = False
        for i in range(1, end_idx):
            if re.match(r"^due\s*:", lines[i], re.I):
                lines[i] = f"due: {next_due}"
                replaced = True
                break
        if not replaced:
            lines.insert(end_idx, f"due: {next_due}")
    else:
        replaced = False
        for i in range(1, end_idx):
            if re.match(r"^status\s*:", lines[i], re.I):
                lines[i] = "status: Done"
                replaced = True
                break
        if not replaced:
            lines.insert(end_idx, "status: Done")

    item["file"].write_text("\n".join(lines) + "\n", encoding="utf-8")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--vault", default="/Users/Steve/GitHub/Sandbox")
    parser.add_argument("--folder", default="Pure Tasks")
    parser.add_argument("--list", default="Pure Tasks")
    args = parser.parse_args()

    tasks_dir = Path(args.vault) / args.folder
    if not tasks_dir.exists():
        print(f"Tasks folder not found: {tasks_dir}", file=sys.stderr)
        sys.exit(1)

    today = dt.date.today().isoformat()
    state = run_jxa(JXA_READ, json.dumps({"listName": args.list}))

    # 1. Pull Watch/Reminders completions back into Obsidian
    completed_names = {r["name"] for r in state.get("completed", [])}
    completed_ids = [r["id"] for r in state.get("completed", [])]
    pulled = 0
    if completed_names:
        all_tasks = parse_vault_tasks(tasks_dir)
        for item in all_tasks:
            if not item["completed"] and item["title"] in completed_names:
                complete_in_obsidian(item)
                pulled += 1

    # 2. Re-read Obsidian tasks due Today or Overdue
    all_tasks = parse_vault_tasks(tasks_dir)
    due_today = [
        t for t in all_tasks
        if not t["completed"] and t["dueDate"] is not None and t["dueDate"] <= today
    ]
    due_titles = {t["title"] for t in due_today}
    existing_open = {r["name"]: r["id"] for r in state.get("open", [])}

    to_add = [
        {
            "title": t["title"],
            "dueDate": t["dueDate"],
            "dueTime": t["dueTime"],
            "body": f"Pure Tasks · {t['project']}",
        }
        for t in due_today
        if t["title"] not in existing_open
    ]
    stale_open_ids = [rid for name, rid in existing_open.items() if name not in due_titles]
    remove_ids = completed_ids + stale_open_ids

    res = run_jxa(
        JXA_APPLY,
        json.dumps({"listName": args.list, "toAdd": to_add, "removeIds": remove_ids}),
    )
    print(f"Pure Tasks Sync: pulled {pulled} completed, pushed {res.get('added', 0)} today, cleaned {res.get('removed', 0)} stale.")


if __name__ == "__main__":
    main()
