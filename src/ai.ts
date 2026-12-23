import { Platform, requestUrl } from "obsidian";
import {
  AiProvider,
  DEFAULT_AI_MODELS,
  PriorityLevel,
  PureProject,
  PureTask,
  PureTasksSettings,
  SavedFilter,
} from "./types";
import { todayISO } from "./recurrence";

export interface ExtractedTaskDraft {
  title: string;
  project: string;
  type: string;
  priority: PriorityLevel;
  dueDate: string | null;
  dueTime: string | null;
  recurrence: string | null;
  tags: string[];
  selected: boolean;
}

export function isDesktopAiAvailable(): boolean {
  return Platform.isDesktopApp && !Platform.isMobile;
}

export function isAiEnabled(settings: PureTasksSettings): boolean {
  return isDesktopAiAvailable() && Boolean(settings.aiApiKey && settings.aiApiKey.trim().length > 0);
}

function getEffectiveModel(settings: PureTasksSettings): string {
  const provider: AiProvider = settings.aiProvider || "gemini";
  return (settings.aiModel || "").trim() || DEFAULT_AI_MODELS[provider];
}

function extractJsonBlock(raw: string): string {
  const trimmed = raw.trim();
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) return fence[1].trim();
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

export async function callAiJson<T>(
  settings: PureTasksSettings,
  systemPrompt: string,
  userPrompt: string
): Promise<T> {
  const provider: AiProvider = settings.aiProvider || "gemini";
  const apiKey = (settings.aiApiKey || "").trim();
  if (!apiKey) throw new Error("No API key configured in Pure Tasks settings.");
  const model = getEffectiveModel(settings);

  let text = "";

  if (provider === "gemini") {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await requestUrl({
      url,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: userPrompt }] }],
        generationConfig: {
          responseMimeType: "application/json",
          temperature: 0.2,
        },
      }),
      throw: false,
    });
    const json = res.json as {
      error?: { message?: string };
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    } | null;
    if (res.status >= 400) {
      const msg = json?.error?.message || `HTTP ${res.status}`;
      throw new Error(`Gemini error: ${msg}`);
    }
    text = json?.candidates?.[0]?.content?.parts?.[0]?.text || "";
  } else if (provider === "openai") {
    const res = await requestUrl({
      url: "https://api.openai.com/v1/chat/completions",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      }),
      throw: false,
    });
    const json = res.json as {
      error?: { message?: string };
      choices?: Array<{ message?: { content?: string } }>;
    } | null;
    if (res.status >= 400) {
      const msg = json?.error?.message || `HTTP ${res.status}`;
      throw new Error(`OpenAI error: ${msg}`);
    }
    text = json?.choices?.[0]?.message?.content || "";
  } else {
    const res = await requestUrl({
      url: "https://api.anthropic.com/v1/messages",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: 1500,
        temperature: 0.2,
        system: `${systemPrompt}\nAlways respond with valid JSON only—no markdown fences or commentary.`,
        messages: [{ role: "user", content: userPrompt }],
      }),
      throw: false,
    });
    const json = res.json as {
      error?: { message?: string };
      content?: Array<{ text?: string }>;
    } | null;
    if (res.status >= 400) {
      const msg = json?.error?.message || `HTTP ${res.status}`;
      throw new Error(`Anthropic error: ${msg}`);
    }
    text = json?.content?.[0]?.text || "";
  }

  if (!text) throw new Error("Empty response from AI provider.");
  return JSON.parse(extractJsonBlock(text)) as T;
}

export interface AiModelOption {
  id: string;
  label: string;
}

export async function listAvailableModels(
  provider: AiProvider,
  apiKey: string
): Promise<AiModelOption[]> {
  const key = apiKey.trim();
  if (!key) return [];

  if (provider === "gemini") {
    const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(
      key
    )}&pageSize=100`;
    const res = await requestUrl({ url, method: "GET", throw: false });
    const json = res.json as {
      error?: { message?: string };
      models?: Array<{
        name?: string;
        displayName?: string;
        supportedGenerationMethods?: string[];
      }>;
    } | null;
    if (res.status >= 400) {
      const msg = json?.error?.message || `HTTP ${res.status}`;
      throw new Error(`Gemini error: ${msg}`);
    }
    const raw = Array.isArray(json?.models) ? json.models : [];

    return raw
      .filter((m) => {
        const methods = m.supportedGenerationMethods || [];
        const id = (m.name || "").replace(/^models\//, "");
        if (!methods.includes("generateContent")) return false;
        if (!id.toLowerCase().includes("gemini")) return false;
        if (/(embedding|imagen|veo|tts|audio|live|robotics|computer-use)/i.test(id)) return false;
        return true;
      })
      .map((m) => {
        const id = (m.name || "").replace(/^models\//, "");
        const label = m.displayName && m.displayName !== id ? `${m.displayName} (${id})` : id;
        return { id, label };
      })
      .sort((a, b) => b.id.localeCompare(a.id));
  }

  if (provider === "openai") {
    const res = await requestUrl({
      url: "https://api.openai.com/v1/models",
      method: "GET",
      headers: { Authorization: `Bearer ${key}` },
      throw: false,
    });
    const json = res.json as {
      error?: { message?: string };
      data?: Array<{ id?: string; created?: number }>;
    } | null;
    if (res.status >= 400) {
      const msg = json?.error?.message || `HTTP ${res.status}`;
      throw new Error(`OpenAI error: ${msg}`);
    }
    const raw = Array.isArray(json?.data) ? json.data : [];

    return raw
      .filter((m) => {
        const id = m.id || "";
        if (!/^(gpt-|o[1-9]|chatgpt-)/i.test(id)) return false;
        if (/(realtime|audio|transcribe|tts|search|image|instruct|embedding|moderation|whisper|dall-e)/i.test(id)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => (b.created || 0) - (a.created || 0) || (a.id || "").localeCompare(b.id || ""))
      .map((m) => ({ id: m.id!, label: m.id! }));
  }

  // Anthropic
  const res = await requestUrl({
    url: "https://api.anthropic.com/v1/models?limit=100",
    method: "GET",
    headers: {
      "x-api-key": key,
      "anthropic-version": "2023-06-01",
    },
    throw: false,
  });
  const json = res.json as {
    error?: { message?: string };
    data?: Array<{ id?: string; display_name?: string }>;
  } | null;
  if (res.status >= 400) {
    const msg = json?.error?.message || `HTTP ${res.status}`;
    throw new Error(`Anthropic error: ${msg}`);
  }
  const raw = Array.isArray(json?.data) ? json.data : [];

  return raw
    .filter((m) => Boolean(m.id))
    .map((m) => ({
      id: m.id!,
      label: m.display_name && m.display_name !== m.id ? `${m.display_name} (${m.id})` : m.id!,
    }));
}

export async function testAiConnection(
  settings: PureTasksSettings
): Promise<{ ok: boolean; message: string }> {
  try {
    const model = getEffectiveModel(settings);
    const data = await callAiJson<{ ok?: boolean }>(
      settings,
      'Return JSON: {"ok": true}',
      "Ping"
    );
    if (data && typeof data === "object") {
      return { ok: true, message: `Connected (${settings.aiProvider} · ${model})` };
    }
    return { ok: false, message: "Unexpected response format." };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}

export async function extractTasksFromBrainDump(
  settings: PureTasksSettings,
  rawText: string,
  context: {
    projects: PureProject[];
    types: string[];
    tags: string[];
  }
): Promise<ExtractedTaskDraft[]> {
  const today = todayISO();
  const projectNames = context.projects.map((p) => p.name);
  const systemPrompt = `You extract actionable tasks from a user's brain dump for an Obsidian task manager.
Today's date is ${today}.
Available Projects: ${JSON.stringify(projectNames)} (default to "Inbox" if unsure).
Available Types: ${JSON.stringify(context.types)} (use "" if none fits).
Available Tags: ${JSON.stringify(context.tags)} (only use relevant tags, or [] if none).
Priority scale: 4 = Critical, 3 = High, 2 = Medium, 1 = Low, 0 = Someday/None.
Recurrence syntax examples: "every day", "every week", "every weekday", "every 2 weeks on mon, thu", "every month", "every year", "every! 3 months" (from completion), optional "until YYYY-MM-DD".

Return JSON with this exact shape:
{
  "tasks": [
    {
      "title": "Short clear task title",
      "project": "Inbox",
      "type": "",
      "priority": 0,
      "dueDate": "YYYY-MM-DD or null",
      "dueTime": "HH:MM (24h) or null",
      "recurrence": "recurrence string or null",
      "tags": []
    }
  ]
}`;

  const result = await callAiJson<{ tasks?: Array<Partial<ExtractedTaskDraft>> }>(
    settings,
    systemPrompt,
    rawText
  );

  const rawTasks = Array.isArray(result.tasks) ? result.tasks : [];
  return rawTasks
    .filter((t) => typeof t.title === "string" && t.title.trim().length > 0)
    .map((t) => {
      const pNum = Number(t.priority ?? 0);
      const priority: PriorityLevel =
        pNum >= 0 && pNum <= 4 ? (Math.round(pNum) as PriorityLevel) : 0;
      const dueDate =
        typeof t.dueDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(t.dueDate.trim())
          ? t.dueDate.trim()
          : null;
      const dueTime =
        typeof t.dueTime === "string" && /^\d{2}:\d{2}$/.test(t.dueTime.trim())
          ? t.dueTime.trim()
          : null;
      return {
        title: t.title!.trim(),
        project: typeof t.project === "string" && t.project.trim() ? t.project.trim() : "Inbox",
        type: typeof t.type === "string" ? t.type.trim() : "",
        priority,
        dueDate,
        dueTime,
        recurrence: typeof t.recurrence === "string" && t.recurrence.trim() ? t.recurrence.trim() : null,
        tags: Array.isArray(t.tags) ? t.tags.map((x) => String(x).trim().replace(/^#/, "")).filter(Boolean) : [],
        selected: true,
      };
    });
}

export async function suggestSubtasks(
  settings: PureTasksSettings,
  task: PureTask,
  noteBody: string
): Promise<string[]> {
  const existing = task.subtasks.map((s) => s.title);
  const systemPrompt = `You break down a task into 4 to 7 concise, concrete, actionable sub-tasks.
Do not repeat existing sub-tasks. Keep each sub-task under 80 characters.
Return JSON: {"subtasks": ["Step 1", "Step 2"]}`;

  const userPrompt = `Task: ${task.title}
Project: ${task.projectName}${task.section ? ` / ${task.section}` : ""}
Existing subtasks: ${JSON.stringify(existing)}
Note context: ${noteBody.slice(0, 1200)}`;

  const res = await callAiJson<{ subtasks?: unknown[] }>(settings, systemPrompt, userPrompt);
  if (!Array.isArray(res.subtasks)) return [];
  return res.subtasks.map((s) => String(s).trim()).filter(Boolean).slice(0, 8);
}

export interface TaskAiResult {
  noteContent?: string;
  subtasks?: string[];
  tags?: string[];
}

export async function askTaskAssistant(
  settings: PureTasksSettings,
  task: PureTask,
  userInstruction: string,
  context: { noteBody: string; existingVaultTags: string[] }
): Promise<TaskAiResult> {
  const existingSubtasks = task.subtasks.map((s) => s.title);
  const systemPrompt = `You are a helpful AI assistant inside an Obsidian task & note modal.
You have full context of the current note (title, project, type, priority, due date, tags, sub-tasks, and note contents) plus the user's existing vault tags.
Fulfill the user's request by returning JSON with ONLY the relevant fields populated:
{
  "noteContent": "Optional concise markdown/plain text to add to the note body (e.g. a description, synopsis, key details, or answer). Omit or null if not requested.",
  "subtasks": ["Optional array of 3-7 concise actionable sub-tasks if requested. Do not duplicate existing subtasks."],
  "tags": ["Optional array of 2-5 clean tags WITHOUT leading # if requested. Strongly prefer matching tags from the user's existing vault tags first, and do not include tags already on this note."]
}
Keep noteContent concise, accurate, and directly useful (no YAML frontmatter, no filler intro).`;

  const userPrompt = `User request: ${userInstruction}

Note Context:
- Title: ${task.title}
- Project: ${task.projectName}
- Type: ${task.section || "None"}
- Priority: ${task.priority}
- Due Date: ${task.dueDate || "None"}
- Current Tags: ${JSON.stringify(task.tags)}
- Existing Sub-tasks: ${JSON.stringify(existingSubtasks)}
- Existing Note Contents: ${context.noteBody ? context.noteBody.slice(0, 1500) : "(empty)"}
- All Existing Vault Tags: ${JSON.stringify(context.existingVaultTags)}`;

  const res = await callAiJson<{
    noteContent?: unknown;
    subtasks?: unknown[];
    tags?: unknown[];
  }>(settings, systemPrompt, userPrompt);

  const out: TaskAiResult = {};
  if (typeof res.noteContent === "string" && res.noteContent.trim()) {
    out.noteContent = res.noteContent.trim();
  }
  if (Array.isArray(res.subtasks)) {
    const subs = res.subtasks.map((s) => String(s).trim()).filter(Boolean).slice(0, 8);
    if (subs.length > 0) out.subtasks = subs;
  }
  if (Array.isArray(res.tags)) {
    const currentLower = new Set(task.tags.map((t) => t.toLowerCase()));
    const tags = Array.from(
      new Set(
        res.tags
          .map((t) => String(t).trim().replace(/^#/, ""))
          .filter((t) => t.length > 0 && !currentLower.has(t.toLowerCase()))
      )
    ).slice(0, 6);
    if (tags.length > 0) out.tags = tags;
  }
  return out;
}

export async function suggestTagsForTask(
  settings: PureTasksSettings,
  task: PureTask,
  noteBody: string,
  existingVaultTags: string[]
): Promise<string[]> {
  const res = await askTaskAssistant(
    settings,
    task,
    "Suggest 2 to 5 relevant tags for this note, strongly preferring my existing vault tags when they fit.",
    { noteBody, existingVaultTags }
  );
  return res.tags ?? [];
}

export async function generateFilterFromPrompt(
  settings: PureTasksSettings,
  prompt: string,
  context: {
    projects: string[];
    types: string[];
    tags: string[];
    yamlKeys: string[];
  }
): Promise<SavedFilter> {
  const systemPrompt = `Convert a natural-language task filter request into a structured SavedFilter JSON object.
Available Projects: ${JSON.stringify(context.projects)}
Available Types: ${JSON.stringify(context.types)}
Available Tags: ${JSON.stringify(context.tags)}
Available Custom YAML Keys: ${JSON.stringify(context.yamlKeys)}

Valid rule fields & operators:
- field "dueDate": operators "has_date", "no_date", "today", "overdue", "next_7_days" (no value)
- field "priority": operators "has_priority", "no_priority" (no value), or "is", "gte", "lte" (value: "0"|"1"|"2"|"3"|"4")
- field "project": operators "is", "is_not" (value: project name)
- field "type": operators "is", "is_not" (value: type name), "exists", "not_exists"
- field "recurrence": operators "is_recurring", "not_recurring", "contains" (value: substring)
- field "tags": operators "includes", "excludes" (value: tag without #), "has_any", "has_none"
- field "subtasks": operators "has_open", "has_any", "has_none"
- field "yaml": operators "is", "is_not", "contains" (yamlKey + value), "exists", "not_exists" (yamlKey)

Return JSON:
{
  "name": "Short Filter Name",
  "matchMode": "all" | "any",
  "rules": [ { "field": "...", "operator": "...", "value": "...", "yamlKey": "..." } ]
}`;

  const res = await callAiJson<Partial<SavedFilter>>(settings, systemPrompt, prompt);
  return {
    id: `flt-${Date.now()}`,
    name: typeof res.name === "string" && res.name.trim() ? res.name.trim() : "AI Filter",
    matchMode: res.matchMode === "any" ? "any" : "all",
    rules: Array.isArray(res.rules) && res.rules.length > 0 ? res.rules : [{ field: "dueDate", operator: "no_date" }],
    favorite: false,
  };
}

export interface AiShoppingSuggestion {
  title: string;
  store: string;
  reason: string;
  selected: boolean;
}

export async function aiBuildShoppingList(
  settings: PureTasksSettings,
  prompt: string,
  context: {
    stores: string[];
    catalog: Array<{ title: string; department: string; defaultStore: string | null }>;
    recentHistory: Array<{ date: string; item: string; store: string }>;
    alreadyOnList: string[];
  }
): Promise<AiShoppingSuggestion[]> {
  const today = todayISO();
  const storeList = context.stores.length > 0 ? context.stores : ["Costco", "Kings", "Walmart", "Sam's"];
  const systemPrompt = `You are a practical household grocery planner.
Today's date is ${today}.
Available stores: ${JSON.stringify(storeList)}
Already on the active shopping list (do NOT duplicate these): ${JSON.stringify(context.alreadyOnList)}
User's known staples catalog (prefer exact item names & defaultStore when relevant):
${JSON.stringify(context.catalog.slice(0, 220))}
Recent purchase history (most recent entries):
${JSON.stringify(context.recentHistory.slice(-80))}

Based on the user's request (and purchase cadence when they ask for usual/weekly/restock items), return a clean, practical shopping list assigned to the best store from Available stores (or "Unassigned" only if truly unclear).
Keep reasons concise (3-7 words, e.g. "Usually bought every 7 days" or "For taco night").
Return strict JSON:
{
  "items": [
    { "title": "Organic Eggs", "store": "Costco", "reason": "Usually bought weekly" }
  ]
}`;

  const res = await callAiJson<{
    items?: Array<{ title?: string; store?: string; reason?: string }>;
  }>(settings, systemPrompt, prompt.trim() || "Suggest my weekly restock list based on purchase history and staples.");

  const existingLower = new Set(context.alreadyOnList.map((s) => s.toLowerCase().trim()));
  const out: AiShoppingSuggestion[] = [];
  const seen = new Set<string>();

  for (const raw of res.items ?? []) {
    const title = String(raw.title ?? "").trim();
    if (!title) continue;
    const key = title.toLowerCase();
    if (seen.has(key) || existingLower.has(key)) continue;
    seen.add(key);
    const store = String(raw.store ?? "").trim() || storeList[0] || "Unassigned";
    const reason = String(raw.reason ?? "").trim();
    out.push({ title, store, reason, selected: true });
  }
  return out;
}

export async function aiAssignStoresToItems(
  settings: PureTasksSettings,
  items: string[],
  stores: string[],
  catalogHints: Array<{ title: string; defaultStore: string | null }>
): Promise<Record<string, string>> {
  const systemPrompt = `Assign each grocery item to the single best store from this list: ${JSON.stringify(stores)}.
Existing user store preferences for reference: ${JSON.stringify(catalogHints.filter((c) => c.defaultStore).slice(0, 120))}
Use practical US grocery intuition (bulk/warehouse items -> Costco or Sam's, fresh everyday produce/specialty -> Kings, household/general -> Walmart or Costco).
Return strict JSON:
{ "assignments": { "Item Name": "Store Name" } }`;

  const res = await callAiJson<{ assignments?: Record<string, string> }>(
    settings,
    systemPrompt,
    `Assign stores for these items:\n${JSON.stringify(items)}`
  );
  return res.assignments ?? {};
}
