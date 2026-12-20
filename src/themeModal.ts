import { App, Modal, setIcon } from "obsidian";
import type PureTasksPlugin from "./main";
import { PureThemeId } from "./types";

export interface ThemeDef {
  id: PureThemeId;
  name: string;
  accent: string;
  barSoft: string;
  subtitle?: string;
}

export const THEMES: ThemeDef[] = [
  { id: "moonstone", name: "Moonstone", accent: "#3f4a5a", barSoft: "#e4e7eb", subtitle: "Grayscale" },
  { id: "indigo", name: "Pure Indigo", accent: "#2c2299", barSoft: "#e4e2f7" },
  { id: "todoist", name: "Todoist", accent: "#d1453b", barSoft: "#f9e3e1" },
  { id: "tangerine", name: "Tangerine", accent: "#c96f00", barSoft: "#fae9d4" },
  { id: "kale", name: "Kale", accent: "#297a36", barSoft: "#ddf0e0" },
  { id: "blueberry", name: "Blueberry", accent: "#246fe0", barSoft: "#dce9fc" },
  { id: "lavender", name: "Lavender", accent: "#7856c2", barSoft: "#eae4f7" },
  { id: "raspberry", name: "Raspberry", accent: "#b83b68", barSoft: "#f7dfe8" },
  { id: "gold", name: "Gold", accent: "#9e7808", barSoft: "#f4edd4" },
];

export class ThemePickerModal extends Modal {
  plugin: PureTasksPlugin;

  constructor(app: App, plugin: PureTasksPlugin) {
    super(app);
    this.plugin = plugin;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("pt-theme-modal");

    contentEl.createEl("h3", { text: "Theme", cls: "pt-modal-title" });
    contentEl.createDiv({
      cls: "pt-theme-sub",
      text: "Personalize Pure Tasks with a color palette. Moonstone keeps the sidebar sleek grayscale.",
    });

    const grid = contentEl.createDiv({ cls: "pt-theme-grid" });

    for (const t of THEMES) {
      const isSelected = (this.plugin.settings.theme || "moonstone") === t.id;
      const card = grid.createDiv({ cls: `pt-theme-card ${isSelected ? "is-selected" : ""}` });

      // Mini sidebar preview strip
      const miniSide = card.createDiv({ cls: "pt-theme-mini-side" });
      const bar1 = miniSide.createDiv({ cls: "pt-theme-mini-bar" });
      bar1.style.backgroundColor = t.accent;
      const bar2 = miniSide.createDiv({ cls: "pt-theme-mini-bar" });
      bar2.style.backgroundColor = t.barSoft;
      miniSide.createDiv({ cls: "pt-theme-mini-bar pt-theme-mini-muted" });

      // Mini content preview
      const miniBody = card.createDiv({ cls: "pt-theme-mini-body" });
      const topRow = miniBody.createDiv({ cls: "pt-theme-mini-top" });
      const nameEl = topRow.createSpan({ cls: "pt-theme-name", text: t.name });
      nameEl.style.color = t.accent;
      if (isSelected) {
        const chk = topRow.createSpan({ cls: "pt-theme-check" });
        setIcon(chk, "check");
        chk.style.color = t.accent;
      }

      const skel1 = miniBody.createDiv({ cls: "pt-theme-skel-row" });
      skel1.createSpan({ cls: "pt-theme-skel-dot" });
      skel1.createSpan({ cls: "pt-theme-skel-line" });

      const skel2 = miniBody.createDiv({ cls: "pt-theme-skel-row" });
      skel2.createSpan({ cls: "pt-theme-skel-line pt-theme-skel-short" });

      card.addEventListener("click", () => { void (async () => {
        this.plugin.settings.theme = t.id;
        await this.plugin.saveSettings();
        this.close();
      })(); });
    }
  }
}
