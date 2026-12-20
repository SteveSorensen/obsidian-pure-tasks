import EventKit
import Foundation

struct ReadConfig: Decodable {
    let listName: String
}

struct AddItem: Decodable {
    let title: String
    let dueDate: String?
    let dueTime: String?
    let body: String?
}

struct UpdateItem: Decodable {
    let id: String
    let body: String?
}

struct ApplyConfig: Decodable {
    let listName: String
    let toAdd: [AddItem]?
    let toUpdate: [UpdateItem]?
    let removeIds: [String]?
}

struct ReminderOut: Encodable {
    let id: String
    let name: String
    let completed: Bool
    let body: String
    let dueDate: String?
    let dueTime: String?
    let priority: Int
}

struct ReadOut: Encodable {
    let open: [ReminderOut]
    let completed: [ReminderOut]
}

struct ApplyOut: Encodable {
    let added: Int
    let removed: Int
    let updated: Int
}

func fail(_ msg: String) -> Never {
    FileHandle.standardError.write((msg + "\n").data(using: .utf8)!)
    exit(1)
}

let args = CommandLine.arguments
guard args.count >= 3 else {
    fail("Usage: reminders_bridge <read|apply> <json>")
}
let mode = args[1]
let jsonData = args[2].data(using: .utf8)!

let store = EKEventStore()
let authSem = DispatchSemaphore(value: 0)
var authGranted = false
var authError: Error?

if #available(macOS 14.0, *) {
    store.requestFullAccessToReminders { granted, error in
        authGranted = granted
        authError = error
        authSem.signal()
    }
} else {
    store.requestAccess(to: .reminder) { granted, error in
        authGranted = granted
        authError = error
        authSem.signal()
    }
}
_ = authSem.wait(timeout: .now() + 20)
if !authGranted {
    fail("Reminders access not granted: \(authError?.localizedDescription ?? "denied")")
}

func findOrCreateList(_ name: String) -> EKCalendar {
    let cals = store.calendars(for: .reminder)
    if let existing = cals.first(where: { $0.title == name }) {
        return existing
    }
    let cal = EKCalendar(for: .reminder, eventStore: store)
    cal.title = name
    if let defSource = store.defaultCalendarForNewReminders()?.source {
        cal.source = defSource
    } else if let icloud = store.sources.first(where: { $0.sourceType == .calDAV || $0.sourceType == .local }) {
        cal.source = icloud
    }
    do {
        try store.saveCalendar(cal, commit: true)
    } catch {
        fail("Failed to create list '\(name)': \(error.localizedDescription)")
    }
    return cal
}

func fetchReminders(in cal: EKCalendar) -> [EKReminder] {
    let pred = store.predicateForReminders(in: [cal])
    let sem = DispatchSemaphore(value: 0)
    var results: [EKReminder] = []
    store.fetchReminders(matching: pred) { rems in
        results = rems ?? []
        sem.signal()
    }
    _ = sem.wait(timeout: .now() + 20)
    return results
}

let encoder = JSONEncoder()

if mode == "read" {
    let cfg = try! JSONDecoder().decode(ReadConfig.self, from: jsonData)
    let cal = findOrCreateList(cfg.listName)
    let rems = fetchReminders(in: cal)

    var openItems: [ReminderOut] = []
    var compItems: [ReminderOut] = []

    for r in rems {
        var dueDateStr: String? = nil
        var dueTimeStr: String? = nil
        if let dc = r.dueDateComponents, let y = dc.year, let m = dc.month, let d = dc.day {
            dueDateStr = String(format: "%04d-%02d-%02d", y, m, d)
            if let h = dc.hour, let mn = dc.minute, !(h == 0 && mn == 0) {
                dueTimeStr = String(format: "%02d:%02d", h, mn)
            }
        }
        let item = ReminderOut(
            id: r.calendarItemIdentifier,
            name: (r.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines),
            completed: r.isCompleted,
            body: r.notes ?? "",
            dueDate: dueDateStr,
            dueTime: dueTimeStr,
            priority: r.priority
        )
        if item.completed {
            compItems.append(item)
        } else {
            openItems.append(item)
        }
    }

    let out = try! encoder.encode(ReadOut(open: openItems, completed: compItems))
    print(String(data: out, encoding: .utf8)!)
} else if mode == "apply" {
    let cfg = try! JSONDecoder().decode(ApplyConfig.self, from: jsonData)
    let cal = findOrCreateList(cfg.listName)
    let removeSet = Set(cfg.removeIds ?? [])
    var updateMap: [String: UpdateItem] = [:]
    for u in (cfg.toUpdate ?? []) {
        updateMap[u.id] = u
    }

    var added = 0
    var removed = 0
    var updated = 0

    if !removeSet.isEmpty || !updateMap.isEmpty {
        let rems = fetchReminders(in: cal)
        for r in rems {
            let rid = r.calendarItemIdentifier
            if removeSet.contains(rid) {
                try? store.remove(r, commit: false)
                removed += 1
            } else if let u = updateMap[rid] {
                if let b = u.body {
                    r.notes = b
                    try? store.save(r, commit: false)
                    updated += 1
                }
            }
        }
    }

    let calendar = Calendar.current
    for t in (cfg.toAdd ?? []) {
        let rem = EKReminder(eventStore: store)
        rem.calendar = cal
        rem.title = t.title
        if let b = t.body, !b.isEmpty {
            rem.notes = b
        }
        if let ds = t.dueDate {
            let parts = ds.split(separator: "-").compactMap { Int($0) }
            if parts.count == 3 {
                var dc = DateComponents()
                dc.year = parts[0]
                dc.month = parts[1]
                dc.day = parts[2]
                if let ts = t.dueTime, !ts.isEmpty {
                    let tp = ts.split(separator: ":").compactMap { Int($0) }
                    if tp.count == 2 {
                        dc.hour = tp[0]
                        dc.minute = tp[1]
                        dc.timeZone = calendar.timeZone
                    }
                }
                rem.dueDateComponents = dc
            }
        }
        try? store.save(rem, commit: false)
        added += 1
    }

    do {
        try store.commit()
    } catch {
        fail("Failed to commit Reminders changes: \(error.localizedDescription)")
    }

    let out = try! encoder.encode(ApplyOut(added: added, removed: removed, updated: updated))
    print(String(data: out, encoding: .utf8)!)
} else {
    fail("Unknown mode: \(mode)")
}
