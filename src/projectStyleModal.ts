import { App, Modal, getIconIds, setIcon } from "obsidian";
import type PureTasksPlugin from "./main";
import { PureProject } from "./types";

const COLOR_SWATCHES = [
  { name: "Charcoal", hex: "#808080" },
  { name: "Berry Red", hex: "#d1453b" },
  { name: "Orange", hex: "#eb8909" },
  { name: "Amber", hex: "#f59e0b" },
  { name: "Green", hex: "#299438" },
  { name: "Teal", hex: "#158fad" },
  { name: "Blue", hex: "#246fe0" },
  { name: "Indigo", hex: "#5856d6" },
  { name: "Purple", hex: "#af38eb" },
  { name: "Pink", hex: "#e05194" },
];

const FEATURED_ICONS = [
  "hash", "folder", "home", "heart", "star", "briefcase", "wrench", "hammer",
  "shopping-cart", "calendar", "check-circle-2", "list-todo", "bookmark", "flag",
  "flame", "sparkles", "sun", "moon", "car", "plane", "tent", "compass",
  "dumbbell", "activity", "apple", "utensils", "coffee", "book-open", "pen-line",
  "code-2", "terminal", "cpu", "gamepad-2", "music", "camera", "image",
  "dollar-sign", "piggy-bank", "credit-card", "receipt", "shield", "lock",
  "lightbulb", "rocket", "target", "trophy", "gift", "dog", "trees", "leaf",
];

export interface StyleModalTarget {
  name: string;
  icon?: string;
  color?: string;
  defaultIcon?: string;
  onSave: (icon: string, color: string) => Promise<void>;
  onReset: () => Promise<void>;
}

function isStyleModalTarget(target: PureProject | StyleModalTarget): target is StyleModalTarget {
  return "onSave" in target && typeof target.onSave === "function";
}

export class ProjectStyleModal extends Modal {
  plugin: PureTasksPlugin;
  private targetName: string;
  private onSaveStyle: (icon: string, color: string) => Promise<void>;
  private onResetStyle: () => Promise<void>;
  private selectedIcon: string;
  private selectedColor: string;
  private allIcons: string[] = [];

  constructor(app: App, plugin: PureTasksPlugin, target: PureProject | StyleModalTarget) {
    super(app);
    this.plugin = plugin;
    if (isStyleModalTarget(target)) {
      this.targetName = target.name;
      this.selectedIcon = target.icon || target.defaultIcon || "droplet";
      this.selectedColor = target.color || "#808080";
      this.onSaveStyle = target.onSave;
      this.onResetStyle = target.onReset;
    } else {
      this.targetName = target.name;
      this.selectedIcon = target.icon || "hash";
      this.selectedColor = target.color || "#808080";
      this.onSaveStyle = async (icon, color) => {
        if (!this.plugin.settings.projectStyles) this.plugin.settings.projectStyles = {};
        this.plugin.settings.projectStyles[target.folderPath] = { icon, color };
        await this.plugin.saveSettings();
      };
      this.onResetStyle = async () => {
        delete this.plugin.settings.projectStyles[target.folderPath];
        await this.plugin.saveSettings();
      };
    }
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("pt-style-modal");
    const accent = this.plugin.settings.accentColor || "#3f4a5a";
    contentEl.style.setProperty("--pt-accent", accent);
    contentEl.style.setProperty("--pt-accent-soft", `color-mix(in srgb, ${accent} 12%, transparent)`);

    // Get the full open-source Lucide icon palette shipped with Obsidian
    this.allIcons = getIconIds().filter((id) => !id.startsWith("lucide-") || true);
    const cleanSet = new Set<string>();
    for (const id of getIconIds()) {
      cleanSet.add(id.startsWith("lucide-") ? id.slice(7) : id);
    }
    this.allIcons = Array.from(cleanSet).sort();

    // Header with live preview
    const head = contentEl.createDiv({ cls: "pt-style-head" });
    const previewIcon = head.createSpan({ cls: "pt-style-preview-ico" });
    const updatePreview = () => {
      previewIcon.empty();
      setIcon(previewIcon, this.selectedIcon);
      previewIcon.style.color = this.selectedColor;
    };
    updatePreview();
    head.createEl("h3", { text: `Customize "${this.targetName}"`, cls: "pt-modal-title" });

    const swatchRow = contentEl.createDiv({ cls: "pt-swatch-row" });
    const swatchEls: HTMLElement[] = [];
    for (const sw of COLOR_SWATCHES) {
      const btn = swatchRow.createEl("button", {
        cls: `pt-swatch ${this.selectedColor.toLowerCase() === sw.hex.toLowerCase() ? "is-selected" : ""}`,
        attr: { title: sw.name, "aria-label": sw.name },
      });
      btn.style.backgroundColor = sw.hex;
      swatchEls.push(btn);
      btn.addEventListener("click", () => {
        this.selectedColor = sw.hex;
        swatchEls.forEach((el) => el.removeClass("is-selected"));
        btn.addClass("is-selected");
        customInput.value = sw.hex;
        updatePreview();
      });
    }

    // Custom full-spectrum color picker chip at the far right
    const isCustomInit = !COLOR_SWATCHES.some((sw) => sw.hex.toLowerCase() === this.selectedColor.toLowerCase());
    const customBtn = swatchRow.createEl("label", {
      cls: `pt-swatch pt-swatch-overlay-host ${isCustomInit ? "is-selected" : "pt-swatch-custom"}`,
      attr: { title: "Custom color...", "aria-label": "Custom color" },
    });
    if (isCustomInit) {
      customBtn.setCssStyles({ backgroundColor: this.selectedColor });
    }
    swatchEls.push(customBtn);
    const customInput = customBtn.createEl("input", {
      cls: "pt-color-overlay-input",
      attr: {
        type: "color",
        value: /^#[0-9a-f]{6}$/i.test(this.selectedColor) ? this.selectedColor : "#2c2299",
        "aria-label": "Custom color",
      },
    });
    customInput.addEventListener("input", () => {
      this.selectedColor = customInput.value;
      customBtn.removeClass("pt-swatch-custom");
      customBtn.setCssStyles({ backgroundColor: customInput.value });
      swatchEls.forEach((el) => el.removeClass("is-selected"));
      customBtn.addClass("is-selected");
      updatePreview();
    });

    const searchInput = contentEl.createEl("input", {
      cls: "pt-quick-input pt-modal-input",
      attr: { type: "search", placeholder: `Search ${this.allIcons.length} Obsidian icons... (e.g. home, wrench, tent)` },
    });

    const iconGrid = contentEl.createDiv({ cls: "pt-icon-grid" });

    // Featured icons first, followed by all remaining Obsidian Lucide icons alphabetically
    const featuredSet = new Set(FEATURED_ICONS.filter((id) => cleanSet.has(id)));
    const orderedAllIcons = [
      ...Array.from(featuredSet),
      ...this.allIcons.filter((id) => !featuredSet.has(id)),
    ];

    let currentList: string[] = orderedAllIcons;
    let renderedCount = 0;
    const BATCH_SIZE = 120;

    const appendBatch = () => {
      const end = Math.min(renderedCount + BATCH_SIZE, currentList.length);
      for (let i = renderedCount; i < end; i++) {
        const iconId = currentList[i];
        const cell = iconGrid.createEl("button", {
          cls: `pt-icon-cell ${this.selectedIcon === iconId ? "is-selected" : ""}`,
          attr: { title: iconId, "aria-label": iconId },
        });
        setIcon(cell, iconId);
        cell.addEventListener("click", () => {
          this.selectedIcon = iconId;
          iconGrid.querySelectorAll(".pt-icon-cell.is-selected").forEach((el) => el.removeClass("is-selected"));
          cell.addClass("is-selected");
          updatePreview();
        });
      }
      renderedCount = end;
    };

    const renderIcons = (query: string) => {
      iconGrid.empty();
      iconGrid.scrollTop = 0;
      const q = query.trim().toLowerCase();
      currentList = q
        ? this.allIcons.filter((id) => id.toLowerCase().includes(q))
        : orderedAllIcons;
      renderedCount = 0;

      if (currentList.length === 0) {
        iconGrid.createDiv({ cls: "pt-icon-empty", text: "No matching icons." });
        return;
      }

      appendBatch();
    };

    iconGrid.addEventListener("scroll", () => {
      if (renderedCount < currentList.length) {
        if (iconGrid.scrollTop + iconGrid.clientHeight >= iconGrid.scrollHeight - 120) {
          appendBatch();
        }
      }
    });

    searchInput.addEventListener("input", () => renderIcons(searchInput.value));
    renderIcons("");

    // Footer
    const footer = contentEl.createDiv({ cls: "pt-modal-footer" });
    const resetBtn = footer.createEl("button", { cls: "pt-btn", text: "Reset" });
    const spacer = footer.createDiv({ cls: "pt-flex-1" });
    spacer.setText("");
    const cancelBtn = footer.createEl("button", { cls: "pt-btn", text: "Cancel" });
    const saveBtn = footer.createEl("button", { cls: "pt-btn pt-btn-primary", text: "Save" });

    resetBtn.addEventListener("click", () => { void (async () => {
      await this.onResetStyle();
      this.close();
    })(); });
    cancelBtn.addEventListener("click", () => this.close());
    saveBtn.addEventListener("click", () => { void (async () => {
      await this.onSaveStyle(this.selectedIcon, this.selectedColor);
      this.close();
    })(); });
  }
}
