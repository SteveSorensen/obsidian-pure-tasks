#!/usr/bin/env python3
"""
Pure Tasks <-> Apple Reminders (Today) Two-Way Sync for macOS & Apple Watch.

1. Pulls remote Obsidian vault changes via git pull (--rebase --autostash) when in a git repo.
2. Pulls completed items from the dedicated Apple Reminders list ("Pure Tasks")
   back into Obsidian Pure Tasks Markdown files (marking Done or advancing recurring dates),
   writing completed_date and appending to .puretasks-history.json.
3. Imports new open reminders added to the "Pure Tasks" list in Apple Reminders
   into Obsidian's Pure Tasks/Inbox/ folder, and pulls due-date reschedules back to Obsidian.
4. Pushes all open Obsidian tasks due Today or Overdue -> Apple Reminders ("Pure Tasks")
   with NO notes/body clutter, clearing legacy "Pure Tasks · ..." notes on existing reminders,
   and cleans up stale synced reminders.
5. Commits and pushes any changes inside the Pure Tasks folder back to git so other devices
   stay in sync.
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

LEGACY_SYNC_MARKER = "Pure Tasks ·"
STATE_FILE = Path.home() / ".puretasks_reminders_state.json"
HISTORY_FILENAME = ".puretasks-history.json"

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
ORD_MAP = {
    "1st": 1, "first": 1, "2nd": 2, "second": 2, "3rd": 3, "third": 3,
    "4th": 4, "fourth": 4, "last": -1,
}


def add_months(d: dt.date, months: int) -> dt.date:
    m0 = d.month - 1 + months
    y = d.year + m0 // 12
    m = m0 % 12 + 1
    max_d = calendar.monthrange(y, m)[1]
    return dt.date(y, m, min(d.day, max_d))


def add_weekdays(d: dt.date, n: int) -> dt.date:
    cur = d
    rem = max(1, n)
    while rem > 0:
        cur += dt.timedelta(days=1)
        if cur.weekday() < 5:
            rem -= 1
    return cur


def first_workday(y: int, m: int) -> dt.date:
    d = dt.date(y, m, 1)
    while d.weekday() >= 5:
        d += dt.timedelta(days=1)
    return d


def last_workday(y: int, m: int) -> dt.date:
    d = dt.date(y, m, calendar.monthrange(y, m)[1])
    while d.weekday() >= 5:
        d -= dt.timedelta(days=1)
    return d


def nth_workday(y: int, m: int, nth: int) -> dt.date:
    if nth == -1:
        return last_workday(y, m)
    count = 0
    for day in range(1, calendar.monthrange(y, m)[1] + 1):
        d = dt.date(y, m, day)
        if d.weekday() < 5:
            count += 1
            if count == nth:
                return d
    return last_workday(y, m)


def nth_weekday(y: int, m: int, wd: int, nth: int) -> dt.date:
    if nth == -1:
        d = dt.date(y, m, calendar.monthrange(y, m)[1])
        while d.weekday() != wd:
            d -= dt.timedelta(days=1)
        return d
    d = dt.date(y, m, 1)
    diff = (wd - d.weekday()) % 7
    return d + dt.timedelta(days=diff + (nth - 1) * 7)


def nth_day_spec(y: int, m: int, nth: int, spec: str):
    s = spec.strip().lower()
    max_d = calendar.monthrange(y, m)[1]
    if s == "day":
        return dt.date(y, m, max_d if nth == -1 else min(nth, max_d))
    if s in ("workday", "weekday"):
        return nth_workday(y, m, nth)
    wd = DAY_MAP.get(s)
    if wd is not None:
        return nth_weekday(y, m, wd, nth)
    return None


def compute_next_date(due_iso: str, rule_raw: str) -> str:
    rule = rule_raw.strip().lower()
    until_iso = None
    um = re.search(r"\s+until\s+(\d{4}-\d{2}-\d{2})$", rule)
    if um:
        until_iso = um.group(1)
        rule = rule[:um.start()].strip()
    rule = re.sub(r"\s+at\s+\d{1,2}(:\d{2})?\s*(am|pm)?$", "", rule).strip()

    from_completed = False
    if rule.startswith("every!"):
        from_completed = True
        rule = "every" + rule[6:]

    base = dt.date.today() if from_completed else dt.date.fromisoformat(due_iso)

    def finish(d: dt.date) -> str:
        iso = d.isoformat()
        if until_iso and iso > until_iso:
            return ""
        return iso

    if rule in ("every day", "daily"):
        return finish(base + dt.timedelta(days=1))
    if rule in ("every weekend", "weekends"):
        d = base + dt.timedelta(days=1)
        while d.weekday() < 5:
            d += dt.timedelta(days=1)
        return finish(d)
    if rule in ("every workday", "every weekday", "weekdays"):
        return finish(add_weekdays(base, 1))

    # "every N weeks on mon, wed, fri"
    m = re.match(r"^every\s+(?:(\d+)\s+)?weeks?\s+on\s+(.+)$", rule)
    if m:
        n_weeks = int(m.group(1)) if m.group(1) else 1
        days = [DAY_MAP[p.strip()] for p in re.split(r",\s*|\s+and\s+", m.group(2)) if p.strip() in DAY_MAP]
        if days:
            # Convert Python Monday=0..Sunday=6 to Sunday=0..Saturday=6 for week-boundary parity
            py_to_sun0 = lambda wd: (wd + 1) % 7
            cur_s0 = py_to_sun0(base.weekday())
            days_s0 = sorted({py_to_sun0(d) for d in days})
            later = [d for d in days_s0 if d > cur_s0]
            if later:
                return finish(base + dt.timedelta(days=later[0] - cur_s0))
            return finish(base + dt.timedelta(days=n_weeks * 7 - cur_s0 + days_s0[0]))

    # "every N months on the (1st..4th|last) (day|workday|weekday|mon..sun)"
    m = re.match(r"^every\s+(?:(\d+)\s+)?months?\s+on\s+(?:the\s+)?(1st|first|2nd|second|3rd|third|4th|fourth|last)\s+([a-z]+)$", rule)
    if m:
        n_months = int(m.group(1)) if m.group(1) else 1
        nth = ORD_MAP[m.group(2)]
        target = add_months(dt.date(base.year, base.month, 1), n_months)
        cand = nth_day_spec(target.year, target.month, nth, m.group(3))
        if cand:
            return finish(cand)

    # "every N months on the 19th" / "every 15th of the month"
    m = re.match(r"^every\s+(?:(?:(\d+)\s+)?months?\s+on\s+the\s+(\d{1,2})(?:st|nd|rd|th)?|(\d{1,2})(?:st|nd|rd|th)\s+(?:day\s+)?of\s+(?:the\s+)?month)$", rule)
    if m:
        n_months = int(m.group(1)) if m.group(1) else 1
        day_num = int(m.group(2) or m.group(3))
        cur_max = calendar.monthrange(base.year, base.month)[1]
        this_cand = dt.date(base.year, base.month, min(day_num, cur_max))
        if not m.group(1) and this_cand > base:
            return finish(this_cand)
        target = add_months(dt.date(base.year, base.month, 1), n_months)
        max_d = calendar.monthrange(target.year, target.month)[1]
        return finish(dt.date(target.year, target.month, min(day_num, max_d)))

    # "every N years on the first/last day/workday" or "every first/last day of the year"
    m = re.match(r"^every\s+(?:(?:(\d+)\s+)?years?\s+on\s+(?:the\s+)?(first|1st|last)\s+(day|workday|weekday)|(first|1st|last)\s+(day|workday|weekday)\s+of\s+(?:the\s+)?year)$", rule)
    if m:
        n_years = int(m.group(1)) if m.group(1) else 1
        which = m.group(2) or m.group(4)
        kind = m.group(3) or m.group(5)
        is_last = which == "last"

        def for_year(y: int) -> dt.date:
            if is_last:
                return dt.date(y, 12, 31) if kind == "day" else last_workday(y, 12)
            return dt.date(y, 1, 1) if kind == "day" else first_workday(y, 1)

        same_y = for_year(base.year)
        if not m.group(1) and same_y > base:
            return finish(same_y)
        return finish(for_year(base.year + n_years))

    # "every N years on the (1st..4th|last) (day|workday|mon..sun) of <month>"
    m = re.match(r"^every\s+(?:(\d+)\s+)?years?\s+on\s+(?:the\s+)?(1st|first|2nd|second|3rd|third|4th|fourth|last)\s+([a-z]+)\s+of\s+([a-z]+)$", rule)
    if m and m.group(4) in MONTH_MAP:
        n_years = int(m.group(1)) if m.group(1) else 1
        nth = ORD_MAP[m.group(2)]
        cand = nth_day_spec(base.year + n_years, MONTH_MAP[m.group(4)], nth, m.group(3))
        if cand:
            return finish(cand)

    # "every N years on december 19th"
    m = re.match(r"^every\s+(?:(\d+)\s+)?years?\s+on\s+([a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?$", rule)
    if m and m.group(2) in MONTH_MAP:
        n_years = int(m.group(1)) if m.group(1) else 1
        mo = MONTH_MAP[m.group(2)]
        day_num = int(m.group(3))
        ty = base.year + n_years
        return finish(dt.date(ty, mo, min(day_num, calendar.monthrange(ty, mo)[1])))

    m = re.match(r"^every\s+(\d+)\s+(day|days|weekday|weekdays|workday|workdays|week|weeks|month|months|year|years)$", rule)
    if m:
        n, unit = int(m.group(1)), m.group(2)
        if unit.startswith(("weekday", "workday")):
            return finish(add_weekdays(base, n))
        if unit.startswith("day"):
            return finish(base + dt.timedelta(days=n))
        if unit.startswith("week"):
            return finish(base + dt.timedelta(weeks=n))
        if unit.startswith("month"):
            return finish(add_months(base, n))
        if unit.startswith("year"):
            return finish(add_months(base, n * 12))

    if rule in ("every week", "weekly"):
        return finish(base + dt.timedelta(weeks=1))
    if rule in ("every month", "monthly"):
        return finish(add_months(base, 1))
    if rule in ("every year", "yearly"):
        return finish(add_months(base, 12))

    if rule in ("every last day", "every last day of the month", "every last day of month"):
        this_last = dt.date(base.year, base.month, calendar.monthrange(base.year, base.month)[1])
        if this_last > base:
            return finish(this_last)
        nm = add_months(dt.date(base.year, base.month, 1), 1)
        return finish(dt.date(nm.year, nm.month, calendar.monthrange(nm.year, nm.month)[1]))
    if rule in ("every first day of the month", "every 1st day of the month", "every first day of month", "every 1st day of month"):
        return finish(add_months(dt.date(base.year, base.month, 1), 1))
    if rule in ("every 1st workday", "every first workday", "every 1st workday of the month", "every first workday of the month"):
        this_first = first_workday(base.year, base.month)
        if this_first > base:
            return finish(this_first)
        nm = add_months(dt.date(base.year, base.month, 1), 1)
        return finish(first_workday(nm.year, nm.month))
    if rule in ("every last workday", "every last workday of the month", "every last weekday of the month"):
        this_last = last_workday(base.year, base.month)
        if this_last > base:
            return finish(this_last)
        nm = add_months(dt.date(base.year, base.month, 1), 1)
        return finish(last_workday(nm.year, nm.month))

    m = re.match(r"^every\s+(1st|first|2nd|second|3rd|third|4th|fourth|last)\s+([a-z]+)\s+of\s+(?:the\s+)?month$", rule)
    if m:
        nth = ORD_MAP[m.group(1)]
        this_cand = nth_day_spec(base.year, base.month, nth, m.group(2))
        if this_cand and this_cand > base:
            return finish(this_cand)
        nm = add_months(dt.date(base.year, base.month, 1), 1)
        next_cand = nth_day_spec(nm.year, nm.month, nth, m.group(2))
        if next_cand:
            return finish(next_cand)

    m = re.match(r"^every\s+(?:1st|first)\s+(?:workday|weekday)\s+of\s+(.+)$", rule)
    if m:
        months = [MONTH_MAP[p.strip()] for p in re.split(r",\s*|\s+and\s+", m.group(1)) if p.strip() in MONTH_MAP]
        cands = [first_workday(y, mo) for y in (base.year, base.year + 1) for mo in months if first_workday(y, mo) > base]
        if cands:
            return finish(min(cands))

    m = re.match(r"^every\s+(1st|first|2nd|second|3rd|third|4th|fourth|last)\s+([a-z]+)\s+of\s+(.+)$", rule)
    if m:
        nth = ORD_MAP[m.group(1)]
        wd = DAY_MAP.get(m.group(2))
        months = [MONTH_MAP[p.strip()] for p in re.split(r",\s*|\s+and\s+", m.group(3)) if p.strip() in MONTH_MAP]
        if wd is not None and months:
            cands = [nth_weekday(y, mo, wd, nth) for y in (base.year, base.year + 1) for mo in months if nth_weekday(y, mo, wd, nth) > base]
            if cands:
                return finish(min(cands))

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
                return finish(min(cands))
        wds = [DAY_MAP[p.strip()] for p in parts if p.strip() in DAY_MAP]
        if wds and len(wds) == len(parts):
            for offset in range(1, 8):
                c = base + dt.timedelta(days=offset)
                if c.weekday() in wds:
                    return finish(c)

    return finish(base + dt.timedelta(days=1))


def sanitize_filename(name: str) -> str:
    cleaned = re.sub(r'[\\/:*?"<>|]', " ", name)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()[:120]
    return cleaned or "Untitled Task"


def has_legacy_marker(body: str) -> bool:
    return (body or "").lstrip().startswith(LEGACY_SYNC_MARKER)


def load_sync_state() -> dict:
    try:
        if STATE_FILE.exists():
            return json.loads(STATE_FILE.read_text(encoding="utf-8"))
    except Exception:
        pass
    return {"synced_ids": {}}


def save_sync_state(state: dict) -> None:
    try:
        STATE_FILE.write_text(json.dumps(state, indent=2), encoding="utf-8")
    except Exception as exc:
        print(f"Warning: could not save sync state: {exc}", file=sys.stderr)


def parse_priority_num(val: str) -> int:
    s = (val or "").strip().lower()
    if "critical" in s or s.startswith("4"):
        return 4
    if "high" in s or s.startswith("3"):
        return 3
    if "medium" in s or s.startswith("2"):
        return 2
    if "low" in s or s.startswith("1"):
        return 1
    return 0


def map_apple_priority(prio: int):
    if not prio or prio <= 0:
        return None
    if prio <= 4:
        return "3 - High"
    if prio == 5:
        return "2 - Medium"
    return "1 - Low"


def append_completion_history(tasks_dir: Path, item: dict, date_iso: str) -> None:
    hist_file = tasks_dir / HISTORY_FILENAME
    entries = []
    try:
        if hist_file.exists():
            data = json.loads(hist_file.read_text(encoding="utf-8"))
            if isinstance(data, list):
                entries = data
    except Exception:
        entries = []
    entries.append({
        "date": date_iso,
        "title": item["title"],
        "project": item["project"],
        "section": item.get("section") or "",
        "priority": item.get("priority", 0),
    })
    hist_file.write_text(json.dumps(entries, indent=2) + "\n", encoding="utf-8")


def _git_env() -> dict:
    env = os.environ.copy()
    env["PATH"] = f"/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:{env.get('PATH', '')}"
    return env


def git_pull_vault(vault_dir: Path) -> None:
    if not (vault_dir / ".git").exists():
        return
    try:
        proc = subprocess.run(
            ["git", "-C", str(vault_dir), "pull", "--rebase", "--autostash"],
            capture_output=True,
            text=True,
            timeout=30,
            env=_git_env(),
        )
        if proc.returncode != 0:
            err = (proc.stderr or proc.stdout).strip()
            print(f"Warning: git pull failed (continuing locally): {err}", file=sys.stderr)
    except Exception as exc:
        print(f"Warning: git pull error (continuing locally): {exc}", file=sys.stderr)


def git_commit_and_push(vault_dir: Path, folder: str, commit_msg: str) -> bool:
    if not (vault_dir / ".git").exists():
        return False
    env = _git_env()
    try:
        st = subprocess.run(
            ["git", "-C", str(vault_dir), "status", "--porcelain", "--", folder],
            capture_output=True,
            text=True,
            timeout=15,
            env=env,
        )
        if st.returncode != 0 or not st.stdout.strip():
            return False

        subprocess.run(
            ["git", "-C", str(vault_dir), "add", "-A", "--", folder],
            check=True,
            capture_output=True,
            text=True,
            timeout=15,
            env=env,
        )
        commit_proc = subprocess.run(
            ["git", "-C", str(vault_dir), "commit", "-m", commit_msg, "--", folder],
            capture_output=True,
            text=True,
            timeout=15,
            env=env,
        )
        if commit_proc.returncode != 0:
            out = (commit_proc.stderr or commit_proc.stdout).strip()
            if "nothing to commit" not in out.lower():
                print(f"Warning: git commit failed: {out}", file=sys.stderr)
            return False

        push_proc = subprocess.run(
            ["git", "-C", str(vault_dir), "push"],
            capture_output=True,
            text=True,
            timeout=30,
            env=env,
        )
        if push_proc.returncode != 0:
            # Retry once after pull --rebase --autostash
            subprocess.run(
                ["git", "-C", str(vault_dir), "pull", "--rebase", "--autostash"],
                capture_output=True,
                text=True,
                timeout=30,
                env=env,
            )
            push_retry = subprocess.run(
                ["git", "-C", str(vault_dir), "push"],
                capture_output=True,
                text=True,
                timeout=30,
                env=env,
            )
            if push_retry.returncode != 0:
                print(f"Warning: git push failed: {(push_retry.stderr or push_retry.stdout).strip()}", file=sys.stderr)
                return False
        return True
    except Exception as exc:
        print(f"Warning: git commit/push error: {exc}", file=sys.stderr)
        return False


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
    skip_dirs = {"Templates", "Active", "Shopping"}
    for sub in sorted(tasks_dir.iterdir()):
        if not sub.is_dir() or sub.name in skip_dirs or sub.name.startswith("."):
            continue
        for md in sorted(sub.rglob("*.md")):
            text = md.read_text(encoding="utf-8")
            fm = parse_frontmatter(text)
            status = fm.get("status", "Todo").lower()
            if status == "archived":
                continue
            completed = status in ("done", "completed", "canceled", "cancelled")
            due = fm.get("due")
            if due:
                m = re.match(r"^(\d{4}-\d{2}-\d{2})", due)
                due = m.group(1) if m else None
            items.append({
                "file": md,
                "project": sub.name,
                "section": fm.get("section") or fm.get("type") or "",
                "priority": parse_priority_num(fm.get("priority", "")),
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
    if body_text and not has_legacy_marker(body_text):
        fm_lines.extend([body_text, ""])

    target.write_text("\n".join(fm_lines), encoding="utf-8")
    return target


def complete_in_obsidian(item: dict, tasks_dir: Path):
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

    today = dt.date.today().isoformat()
    if item["recurrence"] and item["dueDate"]:
        next_due = compute_next_date(item["dueDate"], item["recurrence"])
        if next_due:
            replaced = False
            for i in range(1, end_idx):
                if re.match(r"^due\s*:", lines[i], re.I):
                    lines[i] = f"due: {next_due}"
                    replaced = True
                    break
            if not replaced:
                lines.insert(end_idx, f"due: {next_due}")
                end_idx += 1
            # Reset checked subtasks back to open for the next recurring cycle
            for i in range(end_idx + 1, len(lines)):
                if re.match(r"^\s*-\s+\[[xX]\]\s+", lines[i]):
                    lines[i] = re.sub(r"^(\s*-\s+\[)[xX](\])", r"\1 \2", lines[i])
        else:
            replaced = False
            for i in range(1, end_idx):
                if re.match(r"^status\s*:", lines[i], re.I):
                    lines[i] = "status: Done"
                    replaced = True
                    break
            if not replaced:
                lines.insert(end_idx, "status: Done")
                end_idx += 1
            lines.insert(end_idx, f"completed_date: {today}")
    else:
        replaced = False
        for i in range(1, end_idx):
            if re.match(r"^status\s*:", lines[i], re.I):
                lines[i] = "status: Done"
                replaced = True
                break
        if not replaced:
            lines.insert(end_idx, "status: Done")
            end_idx += 1
        replaced_cd = False
        for i in range(1, end_idx):
            if re.match(r"^completed_date\s*:", lines[i], re.I):
                lines[i] = f"completed_date: {today}"
                replaced_cd = True
                break
        if not replaced_cd:
            lines.insert(end_idx, f"completed_date: {today}")

    item["file"].write_text("\n".join(lines) + "\n", encoding="utf-8")
    append_completion_history(tasks_dir, item, today)


def rename_in_obsidian(item: dict, new_name: str) -> bool:
    old_path: Path = item["file"]
    if not old_path.exists():
        return False

    new_title = new_name.strip()
    if not new_title:
        return False

    new_base = sanitize_filename(new_title)
    target = old_path.parent / f"{new_base}.md"
    if target != old_path:
        # If the desired filename is already taken (e.g. by an archived/Done task with the same name)
        # and the current file is already a disambiguated copy ("Name 2.md"), keep it in place
        # instead of endlessly incrementing 2 -> 3 -> 4, and store the real title in YAML frontmatter.
        already_disambiguated = bool(re.match(rf"^{re.escape(new_base)}\s+\d+$", old_path.stem))
        if target.exists() and already_disambiguated:
            target = old_path
        else:
            counter = 2
            while target.exists() and target != old_path:
                target = old_path.parent / f"{new_base} {counter}.md"
                counter += 1
            if target != old_path:
                old_path.rename(target)
                item["file"] = target

    # Update YAML `title:` if it already exists OR if the final filename stem differs from new_title
    # (due to sanitization or collision counter like "Task 2.md")
    text = item["file"].read_text(encoding="utf-8")
    lines = text.splitlines()
    if lines and lines[0].strip() == "---":
        end_idx = -1
        for i in range(1, len(lines)):
            if lines[i].strip() == "---":
                end_idx = i
                break
        if end_idx != -1:
            safe_title = new_title.replace('"', '\\"')
            replaced_title = False
            for i in range(1, end_idx):
                if re.match(r"^title\s*:", lines[i], re.I):
                    lines[i] = f'title: "{safe_title}"'
                    replaced_title = True
                    break
            if not replaced_title and item["file"].stem != new_title:
                lines.insert(end_idx, f'title: "{safe_title}"')
                replaced_title = True
            if replaced_title:
                item["file"].write_text("\n".join(lines) + "\n", encoding="utf-8")

    item["title"] = new_title
    return True


def reopen_in_obsidian(item: dict, new_due: str = None, new_time: str = None):
    text = item["file"].read_text(encoding="utf-8")
    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        fm = ["---", "status: Todo"]
        if new_due:
            fm.append(f"due: {new_due}")
        if new_time:
            fm.append(f'due_time: "{new_time}"')
        fm.append("---")
        item["file"].write_text("\n".join(fm + lines) + "\n", encoding="utf-8")
        item["completed"] = False
        item["dueDate"] = new_due
        item["dueTime"] = new_time
        return

    end_idx = -1
    for i in range(1, len(lines)):
        if lines[i].strip() == "---":
            end_idx = i
            break
    if end_idx == -1:
        return

    # Remove completed_date, reset status -> Todo, and update due/due_time if provided
    new_fm = ["---"]
    replaced_status = False
    replaced_due = False
    replaced_time = False
    for i in range(1, end_idx):
        line = lines[i]
        if re.match(r"^completed_date\s*:", line, re.I):
            continue
        if re.match(r"^status\s*:", line, re.I):
            new_fm.append("status: Todo")
            replaced_status = True
        elif new_due and re.match(r"^due\s*:", line, re.I):
            new_fm.append(f"due: {new_due}")
            replaced_due = True
        elif new_time and re.match(r"^due_time\s*:", line, re.I):
            new_fm.append(f'due_time: "{new_time}"')
            replaced_time = True
        else:
            new_fm.append(line)

    if not replaced_status:
        new_fm.append("status: Todo")
    if new_due and not replaced_due:
        new_fm.append(f"due: {new_due}")
    if new_time and not replaced_time:
        new_fm.append(f'due_time: "{new_time}"')

    out_lines = new_fm + lines[end_idx:]
    item["file"].write_text("\n".join(out_lines) + "\n", encoding="utf-8")
    item["completed"] = False
    if new_due:
        item["dueDate"] = new_due
    if new_time:
        item["dueTime"] = new_time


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


SHOPPING_HISTORY_FILENAME = ".puretasks-shopping-history.json"
SHOPPING_CHECKBOX_RE = re.compile(r"^(\s*)-\s+\[([ xX])\]\s+(.*)$")
SHOPPING_CATALOG_RE = re.compile(r"^\s*(?:-\s+(?:\[[ xX]\]\s+)?)?(.*?)(?:\s+@([^\s@][^@]*?))?\s*$")


def _norm_shop_key(s: str) -> str:
    return re.sub(r"\s+", " ", s.strip().lower())


def parse_shopping_catalog_stores(shopping_dir: Path) -> dict:
    """Return { normalized_item_title -> default_store_name } from _Catalog.md."""
    cat_file = shopping_dir / "_Catalog.md"
    mapping = {}
    if not cat_file.exists():
        return mapping
    in_fm = False
    for idx, line in enumerate(cat_file.read_text(encoding="utf-8").splitlines()):
        s = line.strip()
        if idx == 0 and s == "---":
            in_fm = True
            continue
        if in_fm:
            if s == "---":
                in_fm = False
            continue
        if not s.startswith("- "):
            continue
        m = SHOPPING_CATALOG_RE.match(s)
        if not m:
            continue
        title = (m.group(1) or "").strip()
        store = (m.group(2) or "").strip()
        if title and store:
            mapping[_norm_shop_key(title)] = store
    return mapping


def record_shopping_purchase(tasks_dir: Path, title: str, store: str, today: str):
    hist_path = tasks_dir / SHOPPING_HISTORY_FILENAME
    entries = []
    if hist_path.exists():
        try:
            raw = json.loads(hist_path.read_text(encoding="utf-8"))
            if isinstance(raw, list):
                entries = raw
        except Exception:
            entries = []
    key = _norm_shop_key(title)
    if not any(e.get("date") == today and _norm_shop_key(str(e.get("item", ""))) == key for e in entries):
        entries.append({"date": today, "item": title, "store": store})
        hist_path.write_text(json.dumps(entries, indent=2) + "\n", encoding="utf-8")


def parse_shopping_stores(shopping_dir: Path):
    """Return (open_by_key, store_names_by_lower) from Pure Tasks/Shopping/*.md."""
    open_by_key = {}
    store_names = {}
    if not shopping_dir.exists():
        return open_by_key, store_names
    for md in sorted(shopping_dir.glob("*.md")):
        if md.stem.startswith("_"):
            continue
        store = md.stem
        store_names[store.lower()] = store
        lines = md.read_text(encoding="utf-8").splitlines()
        in_fm = False
        for idx, line in enumerate(lines):
            if idx == 0 and line.strip() == "---":
                in_fm = True
                continue
            if in_fm:
                if line.strip() == "---":
                    in_fm = False
                continue
            m = SHOPPING_CHECKBOX_RE.match(line)
            if not m:
                continue
            completed = m.group(2).lower() == "x"
            title = m.group(3).strip()
            if not title or completed:
                continue
            key = _norm_shop_key(title)
            if key not in open_by_key:
                open_by_key[key] = {
                    "title": title,
                    "store": store,
                    "file": md,
                    "line": idx,
                }
    return open_by_key, store_names


def add_shopping_item_obsidian(shopping_dir: Path, title: str, store: str):
    shopping_dir.mkdir(parents=True, exist_ok=True)
    target = shopping_dir / f"{store}.md"
    key = _norm_shop_key(title)
    if not target.exists():
        target.write_text(f"- [ ] {title}\n", encoding="utf-8")
        return
    lines = target.read_text(encoding="utf-8").splitlines()
    for i, line in enumerate(lines):
        m = SHOPPING_CHECKBOX_RE.match(line)
        if m and _norm_shop_key(m.group(3)) == key:
            if m.group(2).lower() == "x":
                lines[i] = f"- [ ] {title}"
                target.write_text("\n".join(lines).rstrip("\n") + "\n", encoding="utf-8")
            return
    while lines and not lines[-1].strip():
        lines.pop()
    lines.append(f"- [ ] {title}")
    target.write_text("\n".join(lines) + "\n", encoding="utf-8")


def mark_shopping_item_completed_obsidian(item: dict, tasks_dir: Path, today: str) -> bool:
    md: Path = item["file"]
    if not md.exists():
        return False
    lines = md.read_text(encoding="utf-8").splitlines()
    key = _norm_shop_key(item["title"])
    for i, line in enumerate(lines):
        m = SHOPPING_CHECKBOX_RE.match(line)
        if m and m.group(2) == " " and _norm_shop_key(m.group(3)) == key:
            lines[i] = f"{m.group(1)}- [x] {m.group(3).strip()}"
            md.write_text("\n".join(lines).rstrip("\n") + "\n", encoding="utf-8")
            record_shopping_purchase(tasks_dir, item["title"], item["store"], today)
            return True
    return False


def rename_shopping_item_obsidian(item: dict, new_title: str) -> bool:
    md: Path = item["file"]
    if not md.exists():
        return False
    lines = md.read_text(encoding="utf-8").splitlines()
    key = _norm_shop_key(item["title"])
    for i, line in enumerate(lines):
        m = SHOPPING_CHECKBOX_RE.match(line)
        if m and m.group(2) == " " and _norm_shop_key(m.group(3)) == key:
            lines[i] = f"{m.group(1)}- [ ] {new_title}"
            md.write_text("\n".join(lines).rstrip("\n") + "\n", encoding="utf-8")
            item["title"] = new_title
            return True
    return False


def sync_shopping(tasks_dir: Path, shopping_list_name: str, sync_state: dict, today: str) -> str:
    shopping_dir = tasks_dir / "Shopping"
    shopping_dir.mkdir(parents=True, exist_ok=True)
    shop_synced: dict = sync_state.get("shopping_synced_ids", {})

    state = run_bridge("read", {"listName": shopping_list_name})
    catalog_stores = parse_shopping_catalog_stores(shopping_dir)
    obs_open, store_names = parse_shopping_stores(shopping_dir)

    # 1. Pull completed reminders -> mark [x] in Obsidian + log purchase history
    completed_ids = []
    pulled_done = 0
    for r in state.get("completed", []):
        rid = r["id"]
        completed_ids.append(rid)
        names_to_try = []
        if r.get("name"):
            names_to_try.append(r["name"].strip())
        prev = shop_synced.get(rid)
        if isinstance(prev, dict) and prev.get("title"):
            names_to_try.append(prev["title"])
        for nm in names_to_try:
            k = _norm_shop_key(nm)
            obs_item = obs_open.get(k)
            if obs_item and mark_shopping_item_completed_obsidian(obs_item, tasks_dir, today):
                obs_open.pop(k, None)
                pulled_done += 1
                break
        shop_synced.pop(rid, None)

    # 2. Reconcile open reminders <-> Obsidian Shopping store files
    imported = 0
    renamed = 0
    to_update = []
    remove_ids = list(completed_ids)
    rem_open_keys = set()

    for r in state.get("open", []):
        rid = r["id"]
        name = (r.get("name") or "").strip()
        if not name:
            continue
        key = _norm_shop_key(name)
        note_store = (r.get("body") or "").strip()
        prev = shop_synced.get(rid)
        prev_title = prev.get("title") if isinstance(prev, dict) else None
        is_known = (rid in shop_synced) or (key in obs_open)

        if not is_known:
            # Brand new item added directly in Apple Reminders / Siri
            if key in catalog_stores:
                target_store = catalog_stores[key]
            else:
                target_store = "Unassigned"
            add_shopping_item_obsidian(shopping_dir, name, target_store)
            obs_open[key] = {
                "title": name,
                "store": target_store,
                "file": shopping_dir / f"{target_store}.md",
                "line": -1,
            }
            shop_synced[rid] = {"title": name, "store": target_store}
            rem_open_keys.add(key)
            imported += 1
        else:
            obs_item = obs_open.get(key)
            # Check if renamed in Apple Reminders
            if not obs_item and prev_title and _norm_shop_key(prev_title) != key:
                prev_key = _norm_shop_key(prev_title)
                prev_item = obs_open.get(prev_key)
                if prev_item and rename_shopping_item_obsidian(prev_item, name):
                    obs_open.pop(prev_key, None)
                    obs_open[key] = prev_item
                    obs_item = prev_item
                    renamed += 1

            if not obs_item:
                # Checked off or deleted in Obsidian -> remove from Apple Reminders
                remove_ids.append(rid)
                shop_synced.pop(rid, None)
            else:
                # Clear legacy store-name notes left over from earlier syncs without touching custom user notes
                if note_store and note_store.lower() in store_names:
                    to_update.append({"id": rid, "body": ""})
                shop_synced[rid] = {"title": obs_item["title"], "store": obs_item["store"]}
                rem_open_keys.add(key)

    # 3. Push open Obsidian shopping items not yet in Apple Reminders (no store name in notes)
    to_add = [
        {"title": item["title"]}
        for key, item in obs_open.items()
        if key not in rem_open_keys
    ]

    res = run_bridge(
        "apply",
        {
            "listName": shopping_list_name,
            "toAdd": to_add,
            "toUpdate": to_update,
            "removeIds": remove_ids,
        },
    )

    active_ids = {r["id"] for r in state.get("open", [])} - set(remove_ids)
    sync_state["shopping_synced_ids"] = {k: v for k, v in shop_synced.items() if k in active_ids}

    return (
        f"shopping: +{imported} from Reminders, {pulled_done} bought, "
        f"{renamed} renamed, +{res.get('added', 0)} pushed, {res.get('removed', 0)} removed"
    )


def resolve_tasks_folder(vault_dir: Path, explicit_folder=None) -> str:
    if explicit_folder:
        return explicit_folder
    data_json = vault_dir / ".obsidian" / "plugins" / "pure-tasks" / "data.json"
    if data_json.exists():
        try:
            cfg = json.loads(data_json.read_text(encoding="utf-8"))
            folder = str(cfg.get("tasksFolder") or "").strip().strip("/")
            if folder:
                return folder
        except Exception:
            pass
    return "Pure Tasks"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--vault", default="/Users/Steve/GitHub/Sandbox")
    parser.add_argument("--folder", default=None)
    parser.add_argument("--list", default="Pure Tasks")
    parser.add_argument("--shopping-list", default="Shopping")
    parser.add_argument("--no-shopping", action="store_true")
    parser.add_argument("--no-git", action="store_true")
    args = parser.parse_args()

    vault_dir = Path(args.vault)
    tasks_folder = resolve_tasks_folder(vault_dir, args.folder)
    tasks_dir = vault_dir / tasks_folder
    if not tasks_dir.exists():
        print(f"Tasks folder not found: {tasks_dir}", file=sys.stderr)
        sys.exit(1)

    # 0. Pull latest Obsidian vault changes from other devices
    if not args.no_git:
        git_pull_vault(vault_dir)

    today = dt.date.today().isoformat()
    sync_state = load_sync_state()
    synced_ids: dict = sync_state.get("synced_ids", {})

    state = run_bridge("read", {"listName": args.list})

    # 1. Pull Apple Watch / Reminders completions back into Obsidian
    completed_names = set()
    completed_ids = []
    for r in state.get("completed", []):
        cid = r["id"]
        completed_ids.append(cid)
        if r.get("name"):
            completed_names.add(r["name"].strip())
        if cid in synced_ids and synced_ids[cid]:
            completed_names.add(synced_ids[cid])
    pulled = 0
    if completed_names:
        all_tasks = parse_vault_tasks(tasks_dir)
        for item in all_tasks:
            if not item["completed"] and item["title"] in completed_names:
                complete_in_obsidian(item, tasks_dir)
                pulled += 1
    for cid in completed_ids:
        synced_ids.pop(cid, None)

    # 2. Import NEW open reminders added directly in Apple Reminders ("Pure Tasks" list),
    #    pull title renames and due-date reschedules made in Reminders back into Obsidian
    all_tasks = parse_vault_tasks(tasks_dir)
    open_tasks_by_title = {t["title"]: t for t in all_tasks if not t["completed"]}
    open_obsidian_titles = set(open_tasks_by_title.keys())
    completed_tasks_by_lower = {
        t["title"].strip().lower(): t
        for t in all_tasks
        if t["completed"] and t["title"].strip() not in completed_names
    }

    imported = 0
    reopened = 0
    renamed = 0
    rescheduled = 0
    to_update = []
    remove_ids = list(completed_ids)
    kept_open_titles = set()
    rescheduled_ids = set()
    synced_open: dict = {}

    for r in state.get("open", []):
        rid = r["id"]
        name = r.get("name", "").strip()
        if not name:
            continue
        rem_due = r.get("dueDate")
        rem_body = r.get("body", "")
        prev_name = synced_ids.get(rid)
        is_known = (rid in synced_ids) or has_legacy_marker(rem_body) or (name in open_obsidian_titles)

        if not is_known:
            # If a completed task with the same title already exists in Obsidian, reopen it
            # instead of creating a duplicate note in Inbox.
            comp_item = completed_tasks_by_lower.pop(name.lower(), None)
            if comp_item:
                reopen_in_obsidian(comp_item, rem_due, r.get("dueTime"))
                open_tasks_by_title[comp_item["title"]] = comp_item
                open_obsidian_titles.add(comp_item["title"])
                reopened += 1
            else:
                # User created a brand-new reminder directly in Apple Reminders
                create_inbox_task(tasks_dir, r)
                open_obsidian_titles.add(name)
                imported += 1

            # Keep in Reminders if due Today/Overdue (track by ID without modifying notes);
            # otherwise remove now that it's safely captured in Obsidian
            if rem_due and rem_due <= today:
                synced_ids[rid] = comp_item["title"] if comp_item else name
                kept_open_titles.add(comp_item["title"] if comp_item else name)
            else:
                remove_ids.append(rid)
        else:
            # Clear legacy "Pure Tasks · ..." notes if still present
            if has_legacy_marker(rem_body):
                to_update.append({"id": rid, "body": ""})

            # Already-synced reminder: check if user renamed it in Apple Reminders
            obs_item = open_tasks_by_title.get(name)
            if not obs_item and prev_name and prev_name != name:
                prev_item = open_tasks_by_title.get(prev_name)
                if prev_item and rename_in_obsidian(prev_item, name):
                    open_tasks_by_title.pop(prev_name, None)
                    open_obsidian_titles.discard(prev_name)
                    open_tasks_by_title[name] = prev_item
                    open_obsidian_titles.add(name)
                    obs_item = prev_item
                    renamed += 1

            # Check if user rescheduled it to a future date in Reminders
            if (
                obs_item
                and rem_due
                and rem_due > today
                and obs_item["dueDate"]
                and obs_item["dueDate"] <= today
            ):
                reschedule_in_obsidian(obs_item, rem_due, r.get("dueTime"))
                rescheduled += 1
                remove_ids.append(rid)
                rescheduled_ids.add(rid)
                synced_ids.pop(rid, None)
            else:
                synced_ids[rid] = name
                synced_open[name] = rid

    # 3. Re-read Obsidian tasks due Today or Overdue and reconcile with Reminders
    all_tasks = parse_vault_tasks(tasks_dir)
    due_today = [
        t for t in all_tasks
        if not t["completed"] and t["dueDate"] is not None and t["dueDate"] <= today
    ]
    due_titles = {t["title"] for t in due_today}

    # Push today/overdue tasks with NO notes/body
    to_add = [
        {
            "title": t["title"],
            "dueDate": t["dueDate"],
            "dueTime": t["dueTime"],
        }
        for t in due_today
        if t["title"] not in synced_open and t["title"] not in kept_open_titles
    ]
    stale_open_ids = [rid for name, rid in synced_open.items() if name not in due_titles]
    for rid in stale_open_ids:
        synced_ids.pop(rid, None)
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

    # Prune synced_ids to only items still relevant
    active_ids = {r["id"] for r in state.get("open", [])} - set(remove_ids)
    sync_state["synced_ids"] = {k: v for k, v in synced_ids.items() if k in active_ids}

    shop_summary = ""
    if not args.no_shopping and args.shopping_list:
        shop_summary = sync_shopping(tasks_dir, args.shopping_list, sync_state, today)

    save_sync_state(sync_state)

    summary = (
        f"imported {imported} new, reopened {reopened}, pulled {pulled} completed, "
        f"renamed {renamed}, rescheduled {rescheduled}, pushed {res.get('added', 0)} today, "
        f"cleaned {res.get('removed', 0)} stale, cleared {res.get('updated', 0)} notes"
    )
    if shop_summary:
        summary = f"{summary}; {shop_summary}"

    # 4. Commit and push any changes in the Pure Tasks folder back to git
    pushed_git = False
    if not args.no_git:
        pushed_git = git_commit_and_push(vault_dir, tasks_folder, f"Pure Tasks sync: {summary}")

    print(f"Pure Tasks Sync: {summary}." + (" (git pushed)" if pushed_git else ""))


if __name__ == "__main__":
    main()
