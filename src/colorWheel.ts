import { setIcon } from "obsidian";

export type ColorHarmony =
  | "analogous"
  | "triadic"
  | "complementary"
  | "split"
  | "tetradic"
  | "monochromatic";

export const HARMONY_OPTIONS: Array<{ id: ColorHarmony; label: string }> = [
  { id: "analogous", label: "Analogous" },
  { id: "triadic", label: "Triadic" },
  { id: "complementary", label: "Complementary" },
  { id: "split", label: "Split Complementary" },
  { id: "tetradic", label: "Tetradic" },
  { id: "monochromatic", label: "Monochromatic" },
];

export function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const clean = hex.replace(/^#/, "");
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  const num = parseInt(full, 16);
  if (isNaN(num)) return { h: 225, s: 65, l: 55 };
  const r = ((num >> 16) & 255) / 255;
  const g = ((num >> 8) & 255) / 255;
  const b = (num & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
}

export function hslToHex(h: number, s: number, l: number): string {
  const hh = ((h % 360) + 360) % 360;
  const ss = Math.max(0, Math.min(100, s)) / 100;
  const ll = Math.max(0, Math.min(100, l)) / 100;
  const c = (1 - Math.abs(2 * ll - 1)) * ss;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = ll - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hh < 60) [r, g, b] = [c, x, 0];
  else if (hh < 120) [r, g, b] = [x, c, 0];
  else if (hh < 180) [r, g, b] = [0, c, x];
  else if (hh < 240) [r, g, b] = [0, x, c];
  else if (hh < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Generates 6 harmonious colors + their wheel coordinates (h, s) from a base color and harmony rule.
 */
export function generateHarmonyPalette(
  h: number,
  s: number,
  l: number,
  harmony: ColorHarmony
): Array<{ hex: string; h: number; s: number; l: number }> {
  const clampS = (v: number) => Math.max(18, Math.min(92, v));
  const clampL = (v: number) => Math.max(32, Math.min(72, v));
  const baseL = clampL(l);
  const baseS = clampS(s);

  let specs: Array<[number, number, number]> = [];
  if (harmony === "analogous") {
    specs = [
      [h, baseS, baseL],
      [h + 24, baseS, clampL(baseL + 4)],
      [h - 24, baseS, clampL(baseL + 4)],
      [h + 48, clampS(baseS - 6), clampL(baseL + 8)],
      [h - 48, clampS(baseS - 6), clampL(baseL + 8)],
      [h + 12, clampS(baseS - 14), clampL(baseL - 8)],
    ];
  } else if (harmony === "triadic") {
    specs = [
      [h, baseS, baseL],
      [h + 120, baseS, baseL],
      [h + 240, baseS, baseL],
      [h + 18, clampS(baseS - 10), clampL(baseL + 10)],
      [h + 138, clampS(baseS - 10), clampL(baseL + 10)],
      [h + 258, clampS(baseS - 10), clampL(baseL + 10)],
    ];
  } else if (harmony === "complementary") {
    specs = [
      [h, baseS, baseL],
      [h + 180, baseS, baseL],
      [h, clampS(baseS - 12), clampL(baseL + 12)],
      [h + 180, clampS(baseS - 12), clampL(baseL + 12)],
      [h + 15, clampS(baseS - 8), clampL(baseL - 8)],
      [h + 195, clampS(baseS - 8), clampL(baseL - 8)],
    ];
  } else if (harmony === "split") {
    specs = [
      [h, baseS, baseL],
      [h + 150, baseS, baseL],
      [h + 210, baseS, baseL],
      [h, clampS(baseS - 12), clampL(baseL + 12)],
      [h + 150, clampS(baseS - 10), clampL(baseL + 10)],
      [h + 210, clampS(baseS - 10), clampL(baseL + 10)],
    ];
  } else if (harmony === "tetradic") {
    specs = [
      [h, baseS, baseL],
      [h + 90, baseS, baseL],
      [h + 180, baseS, baseL],
      [h + 270, baseS, baseL],
      [h + 45, clampS(baseS - 10), clampL(baseL + 10)],
      [h + 225, clampS(baseS - 10), clampL(baseL + 10)],
    ];
  } else {
    // monochromatic
    specs = [
      [h, baseS, clampL(baseL - 14)],
      [h, baseS, baseL],
      [h, clampS(baseS - 8), clampL(baseL + 9)],
      [h, clampS(baseS - 16), clampL(baseL + 18)],
      [h, clampS(baseS - 24), clampL(baseL - 4)],
      [h, clampS(baseS - 30), clampL(baseL + 12)],
    ];
  }

  return specs.map(([hh, ss, ll]) => {
    const normH = ((hh % 360) + 360) % 360;
    return { hex: hslToHex(normH, ss, ll), h: normH, s: ss, l: ll };
  });
}

export function renderColorWheelPicker(
  container: HTMLElement,
  opts: {
    initialHex: string;
    initialHarmony?: ColorHarmony;
    initialApplyAccent?: boolean;
    onHarmonyChange?: (harmony: ColorHarmony) => void;
    onModeChange?: (applyAccent: boolean) => void;
    onPreview: (baseHex: string, palette: string[], applyAccent: boolean) => void;
    onCommit: (baseHex: string, palette: string[], applyAccent: boolean) => void;
  }
): void {
  const init = hexToHsl(opts.initialHex);
  let curH = init.h;
  let curS = Math.max(25, Math.min(92, init.s || 65));
  const curL = 52;
  let harmony: ColorHarmony = opts.initialHarmony || "analogous";
  let applyAccent = opts.initialApplyAccent !== false;

  const wrap = container.createDiv({ cls: "pt-cw-wrap" });

  // Top controls: Harmony dropdown + Randomize button
  const topRow = wrap.createDiv({ cls: "pt-cw-top" });
  const harmSel = topRow.createEl("select", {
    cls: "pt-pop-select pt-cw-select",
    attr: { "aria-label": "Color harmony" },
  });
  for (const opt of HARMONY_OPTIONS) {
    const o = harmSel.createEl("option", { text: opt.label, attr: { value: opt.id } });
    if (opt.id === harmony) o.selected = true;
  }

  const randBtn = topRow.createEl("button", {
    cls: "pt-cw-rand-btn",
    attr: { type: "button", title: "Random harmonious palette", "aria-label": "Random palette" },
  });
  setIcon(randBtn, "shuffle");

  // Interactive Canvas Wheel Stage
  const size = 168;
  const radius = size / 2;
  const stage = wrap.createDiv({ cls: "pt-cw-stage" });
  const canvas = stage.createEl("canvas", {
    cls: "pt-cw-canvas",
    attr: { width: String(size * 2), height: String(size * 2) },
  });

  // Draw crisp HiDPI HSL wheel once
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const dim = size * 2;
    const rad = dim / 2;
    const img = ctx.createImageData(dim, dim);
    const data = img.data;
    for (let y = 0; y < dim; y++) {
      for (let x = 0; x < dim; x++) {
        const dx = x - rad;
        const dy = y - rad;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist > rad) continue;
        let angle = (Math.atan2(dy, dx) * 180) / Math.PI;
        if (angle < 0) angle += 360;
        const sat = dist / rad;
        // Convert HSL(angle, sat, 0.54) -> RGB
        const c = (1 - Math.abs(2 * 0.54 - 1)) * sat;
        const xx = c * (1 - Math.abs(((angle / 60) % 2) - 1));
        const m = 0.54 - c / 2;
        let r = 0;
        let g = 0;
        let b = 0;
        if (angle < 60) [r, g, b] = [c, xx, 0];
        else if (angle < 120) [r, g, b] = [xx, c, 0];
        else if (angle < 180) [r, g, b] = [0, c, xx];
        else if (angle < 240) [r, g, b] = [0, xx, c];
        else if (angle < 300) [r, g, b] = [xx, 0, c];
        else [r, g, b] = [c, 0, xx];
        const idx = (y * dim + x) * 4;
        data[idx] = Math.round((r + m) * 255);
        data[idx + 1] = Math.round((g + m) * 255);
        data[idx + 2] = Math.round((b + m) * 255);
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  const handlesLayer = stage.createDiv({ cls: "pt-cw-handles" });

  // 6-color live palette bar
  const paletteBar = wrap.createDiv({ cls: "pt-cw-palette" });

  // Target mode row (Accent + Wheel vs Wheel only)
  const modeRow = wrap.createDiv({ cls: "pt-cw-mode-row" });
  const bothBtn = modeRow.createEl("button", {
    cls: `pt-cw-mode-btn ${applyAccent ? "is-active" : ""}`,
    text: "Theme + Wheel",
    attr: { type: "button" },
  });
  const wheelOnlyBtn = modeRow.createEl("button", {
    cls: `pt-cw-mode-btn ${!applyAccent ? "is-active" : ""}`,
    text: "Wheel only",
    attr: { type: "button" },
  });
  const hexReadout = modeRow.createSpan({ cls: "pt-cw-hex" });

  bothBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    applyAccent = true;
    bothBtn.addClass("is-active");
    wheelOnlyBtn.removeClass("is-active");
    opts.onModeChange?.(true);
  });
  wheelOnlyBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    applyAccent = false;
    wheelOnlyBtn.addClass("is-active");
    bothBtn.removeClass("is-active");
    opts.onModeChange?.(false);
  });

  const sync = (commit: boolean) => {
    const pal = generateHarmonyPalette(curH, curS, curL, harmony);
    const baseHex = pal[0].hex;
    const hexList = pal.map((p) => p.hex);
    hexReadout.setText(baseHex.toUpperCase());

    // Render handles on wheel
    handlesLayer.empty();
    pal.forEach((pt, idx) => {
      const angRad = (pt.h * Math.PI) / 180;
      const dist = (pt.s / 100) * (radius - 6);
      const px = radius + Math.cos(angRad) * dist;
      const py = radius + Math.sin(angRad) * dist;
      const dot = handlesLayer.createDiv({
        cls: `pt-cw-handle ${idx === 0 ? "is-primary" : "is-sat"}`,
      });
      dot.setCssProps({
        "--pt-hx": `${px.toFixed(1)}px`,
        "--pt-hy": `${py.toFixed(1)}px`,
        "--pt-hbg": pt.hex,
      });
    });

    // Render 6-swatch connected palette strip
    paletteBar.empty();
    for (const pt of pal) {
      const sw = paletteBar.createEl("button", {
        cls: "pt-cw-swatch",
        attr: { type: "button", title: `${pt.hex.toUpperCase()} — click to use as base` },
      });
      sw.setCssProps({ "--pt-sw-bg": pt.hex });
      sw.addEventListener("click", (e) => {
        e.stopPropagation();
        curH = pt.h;
        curS = pt.s;
        sync(true);
      });
    }

    if (commit) opts.onCommit(baseHex, hexList, applyAccent);
    else opts.onPreview(baseHex, hexList, applyAccent);
  };

  const updateFromPointer = (clientX: number, clientY: number, commit: boolean) => {
    const rect = stage.getBoundingClientRect();
    const dx = clientX - (rect.left + rect.width / 2);
    const dy = clientY - (rect.top + rect.height / 2);
    const maxR = rect.width / 2;
    const dist = Math.min(maxR, Math.sqrt(dx * dx + dy * dy));
    let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (deg < 0) deg += 360;
    curH = Math.round(deg);
    curS = Math.max(18, Math.min(92, Math.round((dist / maxR) * 100)));
    sync(commit);
  };

  let dragging = false;
  stage.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    dragging = true;
    stage.setPointerCapture(e.pointerId);
    updateFromPointer(e.clientX, e.clientY, false);
  });
  stage.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    updateFromPointer(e.clientX, e.clientY, false);
  });
  const endDrag = (e: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    updateFromPointer(e.clientX, e.clientY, true);
  };
  stage.addEventListener("pointerup", endDrag);
  stage.addEventListener("pointercancel", endDrag);

  harmSel.addEventListener("change", () => {
    harmony = harmSel.value as ColorHarmony;
    opts.onHarmonyChange?.(harmony);
    sync(true);
  });

  randBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    curH = Math.floor(Math.random() * 360);
    curS = 45 + Math.floor(Math.random() * 40);
    const hOpts: ColorHarmony[] = ["analogous", "triadic", "complementary", "split", "tetradic"];
    harmony = hOpts[Math.floor(Math.random() * hOpts.length)];
    harmSel.value = harmony;
    opts.onHarmonyChange?.(harmony);
    sync(true);
  });

  sync(false);
}
