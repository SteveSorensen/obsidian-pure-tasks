export type PureAiProvider = "gemini" | "openai" | "anthropic";

export const DEFAULT_PURE_AI_MODELS: Record<PureAiProvider, string> = {
  gemini: "gemini-2.5-flash",
  openai: "gpt-4o-mini",
  anthropic: "claude-3-5-haiku-latest",
};

export interface PureAiSkill {
  id: string;
  label: string;
  prompt: string;
}

export interface PureAiModelOption {
  id: string;
  label: string;
}

export interface PureAiSettingsSlice {
  aiProvider: PureAiProvider;
  aiApiKey: string;
  aiModel: string;
  aiSkills?: PureAiSkill[];
}
