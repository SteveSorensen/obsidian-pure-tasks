#!/usr/bin/env python3
"""
Pure Tasks <-> Apple Reminders (Today) Two-Way Sync for macOS & Apple Watch.

1. Pulls completed items from the dedicated Apple Reminders list ("Pure Tasks")
   back into Obsidian Pure Tasks Markdown files (marking Done or advancing recurring dates).
2. Imports new open reminders added to the "Pure Tasks" list in Apple Reminders
   into Obsidian's Pure Tasks/Inbox/ folder (keeping Today/Overdue items in Reminders
   for Apple Watch Today view, and clearing undated/future items once captured in Obsidian).
3. Pushes all open Obsidian tasks due Today or Overdue -> Apple Reminders ("Pure Tasks"),
   and cleans up stale synced reminders that were completed or rescheduled in Obsidian.
4. Leaves your Apple Reminders "Shopping" list and all other lists completely untouched.
"""

import argparse
import calendar
import datetime as dt
import json
import re
import subprocess
import sys
from pathlib import Path

SYNC_MARKER = "Pure Tasks ·"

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
        wds = [DAY_MAP[p.strip()] for p in parts if p.strip() in DAY_MAP]
        if wds and len(wds) == len(parts):
            for offset in range(1, 8):
                c = base + dt.timedelta(days=offset)
                if c.weekday() in wds:
                    return c.isoformat()

    return (base + dt.timedelta(days=1)).isoformat()


def sanitize_filename(name: str) -> str:
    cleaned = re.sub(r'[\\/:*?"<>|]', " ", name)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()[:120]
    return cleaned or "Untitled Task"


def is_synced_reminder(body: str) -> bool:
    return (body or "").lstrip().startswith(SYNC_MARKER)


def map_apple_priority(prio: int):
    if not prio or prio <= 0:
        return None
    if prio <= 4:
        return "3 - High"
    if prio == 5:
        return "2 - Medium"
    return "1 - Low"


BRIDGE_BIN = Path(__file__).resolve().parent / "reminders_bridge"


def run_bridge(mode: str, payload: dict) -> dict:
    arg_json = json.dumps(payload)
    if BRIDGE_BIN.exists():
        proc = subprocess.run(
            [str(BRIDGE_BIN), mode, arg_json],
            capture_output=True,
            text=True,
            timeout=25,
        )
        if proc.returncode != 0:
            raise RuntimeError(proc.stderr.strip() or f"reminders_bridge {mode} failed ({proc.returncode})")
        out = proc.stdout.strip()
        return json.loads(out) if out else {}
    script = JXA_READ if mode == "read" else JXA_APPLY
    proc = subprocess.run(
        ["/usr/bin/osascript", "-l", "JavaScript", "-e", script, arg_json],
        capture_output=True,
        text=True,
        timeout=25,
    )
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip() or f"osascript failed ({proc.returncode})")
    out = proc.stdout.strip()
    return json.loads(out) if out else {}


JXA_READ = r"""
function pad2(n) { return n < 10 ? "0" + n : "" + n; }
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
  const remSpec = list.reminders;
  const ids = remSpec.id();
  if (!ids || ids.length === 0) {
    return JSON.stringify({open: [], completed: []});
  }
  const names = remSpec.name();
  const completeds = remSpec.completed();
  const bodies = remSpec.body();
  const priorities = remSpec.priority();
  const dueDates = remSpec.dueDate();

  for (let i = 0; i < ids.length; i++) {
    let dueDateStr = null;
    let dueTimeStr = null;
    const d = dueDates[i];
    if (d) {
      dueDateStr = d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
      const hh = pad2(d.getHours());
      const mm = pad2(d.getMinutes());
      if (!(hh === "00" && mm === "00")) {
        dueTimeStr = hh + ":" + mm;
      }
    }
    const obj = {
      id: ids[i],
      name: (names[i] || "").trim(),
      completed: !!completeds[i],
      body: bodies[i] || "",
      dueDate: dueDateStr,
      dueTime: dueTimeStr,
      priority: priorities[i] || 0,
    };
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
  let added = 0, removed = 0, updated = 0;

  const removeSet = new Set(cfg.removeIds || []);
  const updateMap = {};
  for (const u of (cfg.toUpdate || [])) {
    updateMap[u.id] = u;
  }

  if (removeSet.size > 0 || Object.keys(updateMap).length > 0) {
    const ids = list.reminders.id();
    const rems = list.reminders();
    for (let i = ids.length - 1; i >= 0; i--) {
      const rid = ids[i];
      if (removeSet.has(rid)) {
        app.delete(rems[i]);
        removed++;
      } else if (updateMap[rid]) {
        const u = updateMap[rid];
        if (u.body !== undefined) {
          rems[i].body = u.body;
          updated++;
        }
      }
    }
  }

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
  return JSON.stringify({added, removed, updated});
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


def create_inbox_task(tasks_dir: Path, rem: dict) -> Path:
    inbox_dir = tasks_dir / "Inbox"
    inbox_dir.mkdir(parents=True, exist_ok=True)

    title = rem["name"].strip()
    base = sanitize_filename(title)
    target = inbox_dir / f"{base}.md"
    counter = 2
    while target.exists():
        target = inbox_dir / f"{base} {counter}.md"
        counter += 1

    fm_lines = ["---", "status: Todo"]
    if base != title:
        safe_title = title.replace('"', '\\"')
        fm_lines.append(f'title: "{safe_title}"')
    if rem.get("dueDate"):
        fm_lines.append(f"due: {rem['dueDate']}")
    if rem.get("dueTime"):
        fm_lines.append(f'due_time: "{rem["dueTime"]}"')
    prio_label = map_apple_priority(rem.get("priority", 0))
    if prio_label:
        fm_lines.append(f"priority: {prio_label}")
    fm_lines.extend(["---", ""])

    body_text = (rem.get("body") or "").strip()
    if body_text:
        fm_lines.extend([body_text, ""])

    target.write_text("\n".join(fm_lines), encoding="utf-8")
    return target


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


def reschedule_in_obsidian(item: dict, new_due: str, new_time: str = None):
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

    replaced_due = False
    for i in range(1, end_idx):
        if re.match(r"^due\s*:", lines[i], re.I):
            lines[i] = f"due: {new_due}"
            replaced_due = True
            break
    if not replaced_due:
        lines.insert(end_idx, f"due: {new_due}")
        end_idx += 1

    if new_time:
        replaced_time = False
        for i in range(1, end_idx):
            if re.match(r"^due_time\s*:", lines[i], re.I):
                lines[i] = f'due_time: "{new_time}"'
                replaced_time = True
                break
        if not replaced_time:
            lines.insert(end_idx, f'due_time: "{new_time}"')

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
    state = run_bridge("read", {"listName": args.list})

    # 1. Pull Apple Watch / Reminders completions back into Obsidian
    completed_names = {r["name"] for r in state.get("completed", []) if r.get("name")}
    completed_ids = [r["id"] for r in state.get("completed", [])]
    pulled = 0
    if completed_names:
        all_tasks = parse_vault_tasks(tasks_dir)
        for item in all_tasks:
            if not item["completed"] and item["title"] in completed_names:
                complete_in_obsidian(item)
                pulled += 1

    # 2. Import NEW open reminders added directly in Apple Reminders ("Pure Tasks" list)
    #    and pull due-date reschedules made in Reminders back into Obsidian
    all_tasks = parse_vault_tasks(tasks_dir)
    open_tasks_by_title = {t["title"]: t for t in all_tasks if not t["completed"]}
    open_obsidian_titles = set(open_tasks_by_title.keys())

    imported = 0
    rescheduled = 0
    to_update = []
    remove_ids = list(completed_ids)
    kept_open_titles = set()
    rescheduled_ids = set()

    for r in state.get("open", []):
        name = r.get("name", "").strip()
        if not name:
            continue
        rem_due = r.get("dueDate")
        if not is_synced_reminder(r.get("body", "")):
            # User created this reminder directly in Apple Reminders
            if name not in open_obsidian_titles:
                create_inbox_task(tasks_dir, r)
                open_obsidian_titles.add(name)
                imported += 1

            # Keep in Reminders if due Today/Overdue (tag it as synced);
            # otherwise remove now that it's safely captured in Obsidian Inbox
            if rem_due and rem_due <= today:
                existing_body = (r.get("body") or "").strip()
                new_body = f"{SYNC_MARKER} Inbox\n\n{existing_body}" if existing_body else f"{SYNC_MARKER} Inbox"
                to_update.append({"id": r["id"], "body": new_body})
                kept_open_titles.add(name)
            else:
                remove_ids.append(r["id"])
        else:
            # Already-synced reminder: check if user rescheduled it to a future date in Reminders
            obs_item = open_tasks_by_title.get(name)
            if (
                obs_item
                and rem_due
                and rem_due > today
                and obs_item["dueDate"]
                and obs_item["dueDate"] <= today
            ):
                reschedule_in_obsidian(obs_item, rem_due, r.get("dueTime"))
                rescheduled += 1
                remove_ids.append(r["id"])
                rescheduled_ids.add(r["id"])

    # 3. Re-read Obsidian tasks due Today or Overdue and reconcile with Reminders
    all_tasks = parse_vault_tasks(tasks_dir)
    due_today = [
        t for t in all_tasks
        if not t["completed"] and t["dueDate"] is not None and t["dueDate"] <= today
    ]
    due_titles = {t["title"] for t in due_today}

    synced_open = {
        r["name"]: r["id"]
        for r in state.get("open", [])
        if is_synced_reminder(r.get("body", "")) and r["id"] not in rescheduled_ids
    }

    to_add = [
        {
            "title": t["title"],
            "dueDate": t["dueDate"],
            "dueTime": t["dueTime"],
            "body": f"{SYNC_MARKER} {t['project']}",
        }
        for t in due_today
        if t["title"] not in synced_open and t["title"] not in kept_open_titles
    ]
    stale_open_ids = [rid for name, rid in synced_open.items() if name not in due_titles]
    remove_ids.extend(stale_open_ids)

    res = run_bridge(
        "apply",
        {
            "listName": args.list,
            "toAdd": to_add,
            "toUpdate": to_update,
            "removeIds": remove_ids,
        },
    )
    print(
        f"Pure Tasks Sync: imported {imported} new, pulled {pulled} completed, "
        f"rescheduled {rescheduled}, pushed {res.get('added', 0)} today, cleaned {res.get('removed', 0)} stale."
    )


if __name__ == "__main__":
    main()
