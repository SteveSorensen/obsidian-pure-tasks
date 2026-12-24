import { Platform, requestUrl } from "obsidian";
import {
  DEFAULT_PURE_AI_MODELS,
  PureAiModelOption,
  PureAiProvider,
  PureAiSettingsSlice,
  PureAiSkill,
} from "./pureAiTypes";

const cachedModelsByProvider: Partial<Record<PureAiProvider, PureAiModelOption[]>> = {};

export function isDesktopAiAvailable(): boolean {
  return Platform.isDesktopApp && !Platform.isMobile;
}

export function isPureAiEnabled(settings: PureAiSettingsSlice): boolean {
  return isDesktopAiAvailable() && Boolean(settings.aiApiKey && settings.aiApiKey.trim().length > 0);
}

export function getEffectivePureAiModel(settings: PureAiSettingsSlice): string {
  const provider: PureAiProvider = settings.aiProvider || "gemini";
  return (settings.aiModel || "").trim() || DEFAULT_PURE_AI_MODELS[provider];
}

export function resolvePureAiSkills(
  settings: PureAiSettingsSlice,
  defaultSkills: PureAiSkill[]
): PureAiSkill[] {
  if (Array.isArray(settings.aiSkills) && settings.aiSkills.length > 0) {
    return settings.aiSkills.map((s) => ({ ...s }));
  }
  return defaultSkills.map((s) => ({ ...s }));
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

export async function callPureAiText(
  settings: PureAiSettingsSlice,
  systemPrompt: string,
  userPrompt: string,
  opts?: { temperature?: number; maxTokens?: number; jsonMode?: boolean }
): Promise<string> {
  const provider: PureAiProvider = settings.aiProvider || "gemini";
  const apiKey = (settings.aiApiKey || "").trim();
  if (!apiKey) throw new Error("No API key configured in plugin settings.");
  const model = getEffectivePureAiModel(settings);
  const temperature = opts?.temperature ?? 0.35;
  const maxTokens = opts?.maxTokens ?? 4096;
  const jsonMode = Boolean(opts?.jsonMode);

  let text = "";

  if (provider === "gemini") {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const genCfg: Record<string, unknown> = { temperature };
    if (jsonMode) genCfg.responseMimeType = "application/json";
    const res = await requestUrl({
      url,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: userPrompt }] }],
        generationConfig: genCfg,
      }),
      throw: false,
    });
    const json = res.json as {
      error?: { message?: string };
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    } | null;
    if (res.status >= 400) {
      throw new Error(`Gemini error: ${json?.error?.message || `HTTP ${res.status}`}`);
    }
    text = json?.candidates?.[0]?.content?.parts?.[0]?.text || "";
  } else if (provider === "openai") {
    const bodyObj: Record<string, unknown> = {
      model,
      temperature,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
    };
    if (jsonMode) bodyObj.response_format = { type: "json_object" };
    const res = await requestUrl({
      url: "https://api.openai.com/v1/chat/completions",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(bodyObj),
      throw: false,
    });
    const json = res.json as {
      error?: { message?: string };
      choices?: Array<{ message?: { content?: string } }>;
    } | null;
    if (res.status >= 400) {
      throw new Error(`OpenAI error: ${json?.error?.message || `HTTP ${res.status}`}`);
    }
    text = json?.choices?.[0]?.message?.content || "";
  } else {
    const sysText = jsonMode
      ? `${systemPrompt}\nAlways respond with valid JSON only—no markdown fences or commentary.`
      : systemPrompt;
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
        max_tokens: maxTokens,
        temperature,
        system: sysText,
        messages: [{ role: "user", content: userPrompt }],
      }),
      throw: false,
    });
    const json = res.json as {
      error?: { message?: string };
      content?: Array<{ text?: string }>;
    } | null;
    if (res.status >= 400) {
      throw new Error(`Anthropic error: ${json?.error?.message || `HTTP ${res.status}`}`);
    }
    text = json?.content?.[0]?.text || "";
  }

  if (!text) throw new Error("Empty response from AI provider.");
  return text;
}

export async function callPureAiJson<T>(
  settings: PureAiSettingsSlice,
  systemPrompt: string,
  userPrompt: string,
  opts?: { temperature?: number; maxTokens?: number }
): Promise<T> {
  const raw = await callPureAiText(settings, systemPrompt, userPrompt, {
    ...opts,
    jsonMode: true,
  });
  return JSON.parse(extractJsonBlock(raw)) as T;
}

export function getCachedPureAiModels(provider: PureAiProvider): PureAiModelOption[] | null {
  const list = cachedModelsByProvider[provider];
  return list && list.length > 0 ? list : null;
}

export async function listPureAiModels(
  provider: PureAiProvider,
  apiKey: string,
  force = false
): Promise<PureAiModelOption[]> {
  const key = apiKey.trim();
  if (!key) return [];
  if (!force) {
    const cached = getCachedPureAiModels(provider);
    if (cached) return cached;
  }

  let out: PureAiModelOption[] = [];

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
      throw new Error(`Gemini error: ${json?.error?.message || `HTTP ${res.status}`}`);
    }
    const raw = Array.isArray(json?.models) ? json.models : [];
    out = raw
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
  } else if (provider === "openai") {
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
      throw new Error(`OpenAI error: ${json?.error?.message || `HTTP ${res.status}`}`);
    }
    const raw = Array.isArray(json?.data) ? json.data : [];
    out = raw
      .filter((m) => {
        const id = m.id || "";
        if (!/^(gpt-|o[1-9]|chatgpt-)/i.test(id)) return false;
        if (
          /(realtime|audio|transcribe|tts|search|image|instruct|embedding|moderation|whisper|dall-e)/i.test(
            id
          )
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => (b.created || 0) - (a.created || 0) || (a.id || "").localeCompare(b.id || ""))
      .map((m) => ({ id: m.id!, label: m.id! }));
  } else {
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
      throw new Error(`Anthropic error: ${json?.error?.message || `HTTP ${res.status}`}`);
    }
    const raw = Array.isArray(json?.data) ? json.data : [];
    out = raw
      .filter((m) => Boolean(m.id))
      .map((m) => ({
        id: m.id!,
        label: m.display_name && m.display_name !== m.id ? `${m.display_name} (${m.id})` : m.id!,
      }));
  }

  if (out.length > 0) {
    cachedModelsByProvider[provider] = out;
  }
  return out;
}

export async function testPureAiConnection(
  settings: PureAiSettingsSlice
): Promise<{ ok: boolean; message: string }> {
  try {
    const model = getEffectivePureAiModel(settings);
    const data = await callPureAiJson<{ ok?: boolean }>(
      settings,
      'Return JSON: {"ok": true}',
      "Ping",
      { temperature: 0 }
    );
    if (data && typeof data === "object") {
      return { ok: true, message: `Connected (${settings.aiProvider} · ${model})` };
    }
    return { ok: false, message: "Unexpected response format." };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}
