"use strict";

const traceSettings = (() => {
  const { colorHex } = traceCore;

  function backgroundControl(container, onChange) {
    container.classList.add("background-controls");
    container.innerHTML = `
      <label><input type="checkbox" data-remove checked> Remove background</label>
      <div class="tool-actions" data-controls>
        <label>Mode <select><option value="auto">Automatic</option><option value="color">Pick a color</option></select></label>
        <label data-manual hidden>Color <input type="color" value="#ffffff"></label>
        <label>Tolerance <input type="range" min="0" max="100" value="24" aria-label="Background color tolerance"></label>
        <button type="button" data-manual aria-pressed="false" hidden>Pick from preview</button>
        <p class="hint">Try Automatic on a plain background. Use Pick a color to remove matching pixels, including inside the subject. Start with tolerance 24, lower it to protect similar subject colors, or raise it for uneven backgrounds.</p>
      </div>
      <p class="hint" role="status"></p>`;
    const enabled = container.querySelector("[data-remove]");
    const controls = container.querySelector("[data-controls]");
    const mode = controls.querySelector("select");
    const color = controls.querySelector('[type="color"]');
    const tolerance = controls.querySelector('[type="range"]');
    const pick = controls.querySelector("button");
    const status = container.querySelector("[role='status']");
    let picking = false;
    function setPicking(active) {
      picking = active;
      pick.setAttribute("aria-pressed", String(active));
    }
    enabled.addEventListener("change", () => {
      controls.hidden = !enabled.checked;
      if (!enabled.checked) {
        setPicking(false);
        status.textContent = "";
      }
      onChange();
    });
    mode.addEventListener("change", () => {
      for (const control of controls.querySelectorAll("[data-manual]")) control.hidden = mode.value !== "color";
      setPicking(false);
      status.textContent = "";
      onChange();
    });
    color.addEventListener("input", onChange);
    tolerance.addEventListener("input", onChange);
    pick.addEventListener("click", () => {
      setPicking(!picking);
      status.textContent = picking ? "Click the background in the preview." : "";
    });
    return {
      settings() {
        if (!enabled.checked) return null;
        if (mode.value === "auto") return { automatic: true, tolerance: tolerance.valueAsNumber };
        const hex = color.value.slice(1);
        return {
          rgb: [0, 2, 4].map(index => parseInt(hex.slice(index, index + 2), 16)),
          tolerance: tolerance.valueAsNumber,
        };
      },
      pick(event, pixels, padding = 0) {
        if (!picking || !pixels) return;
        const canvas = event.currentTarget;
        const bounds = canvas.getBoundingClientRect();
        const x = Math.floor((event.clientX - bounds.left) * canvas.width / bounds.width) - padding;
        const y = Math.floor((event.clientY - bounds.top) * canvas.height / bounds.height) - padding;
        if (x < 0 || y < 0 || x >= pixels.width || y >= pixels.height) return;
        const offset = (y * pixels.width + x) * 4;
        if (!pixels.data[offset + 3]) {
          status.textContent = "Choose a pixel that is not transparent.";
          return;
        }
        color.value = colorHex(Array.from(pixels.data.subarray(offset, offset + 3)));
        setPicking(false);
        status.textContent = `Selected ${color.value.toUpperCase()}.`;
        onChange();
      },
    };
  }

  function hyperSettings(container, changed) {
    container.innerHTML = `
      <summary>Hyperadvanced settings</summary>
      <div class="settings">
        <div class="setting-item">
          <label>Minimum shape size (px²) <input type="number" data-size min="0" step="1" placeholder="Auto"></label>
          <p class="hint">Skips small contours. Leave blank for Auto, or try 8–16 for speckled JPEGs. Lower it if small details disappear.</p>
        </div>
        <div class="setting-item">
          <label>Close small gaps (px) <input type="number" data-gap min="0" max="6" step="1" value="0"></label>
          <p class="hint">Bridges breaks in strokes. Start at 1 px and try 2 px if needed. Higher values can join nearby features.</p>
        </div>
        <div class="setting-item">
          <label>Grow or shrink mask (px) <input type="number" data-grow min="-4" max="4" step="1" value="0"></label>
          <p class="hint">Expands or trims the foreground before tracing. Use 0 normally, +1 for thin strokes, or −1 for thick edges and halos.</p>
        </div>
        <div class="setting-item">
          <label>Preserve turns of at least (°) <input type="number" data-corner min="15" max="150" step="1" value="60"></label>
          <p class="hint">Keeps bends sharper when fitting Bézier handles. Start at 60°. Try 30–45° for angular artwork or 75–90° for rounder joins.</p>
        </div>
        <div class="setting-item" data-adaptive-row>
          <label class="checkbox"><input type="checkbox" data-adaptive> Adaptive brightness</label>
          <p class="hint">Compares brightness to nearby pixels. Start with it off. Turn it on for uneven lighting or shadows in monochrome traces.</p>
        </div>
        <div class="setting-item" data-window-row hidden>
          <label>Brightness window (px) <input type="number" data-window min="3" max="101" step="2" value="31"></label>
          <p class="hint">Sets the neighborhood used for adaptive brightness. Start at 31 px. Try 15–21 px for fine strokes or 41–61 px for broader shadows.</p>
        </div>
        <div class="setting-item">
          <label class="checkbox"><input type="checkbox" data-centerline> Trace stroke centerlines</label>
          <p class="hint">Follows the middle of each stroke. Try it for handwriting and line drawings. Leave it off for filled silhouettes.</p>
        </div>
        <div class="setting-item">
          <label class="checkbox"><input type="checkbox" data-mask> Show tracing mask</label>
          <p class="hint">Shows the pixels used for tracing before curve fitting. Turn it on while tuning brightness, gaps, or mask size. Preview or trace a video in Custom to generate its mask.</p>
        </div>
        <button type="button" data-reset>Reset hyperadvanced settings</button>
      </div>`;
    const control = name => container.querySelector(`[data-${name}]`);
    function update() {
      control("window-row").hidden = !control("adaptive").checked || control("adaptive-row").hidden;
      changed?.();
    }
    container.addEventListener("input", update);
    control("reset").addEventListener("click", () => {
      for (const input of container.querySelectorAll("input")) {
        input.value = input.defaultValue;
        input.checked = input.defaultChecked;
      }
      update();
    });
    function bounded(name, min, max, fallback) {
      const value = control(name).valueAsNumber;
      return Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
    }
    return {
      mask: control("mask"),
      setColorMode(active) {
        control("adaptive-row").hidden = active;
        control("window-row").hidden = active || !control("adaptive").checked;
      },
      values() {
        return {
          minimumArea: bounded("size", 0, Number.MAX_SAFE_INTEGER, undefined),
          gap: bounded("gap", 0, 6, 0),
          grow: bounded("grow", -4, 4, 0),
          cornerAngle: bounded("corner", 15, 150, 60),
          adaptive: control("adaptive").checked,
          window: bounded("window", 3, 101, 31),
          centerline: control("centerline").checked,
        };
      },
    };
  }

  function focusSetting(target) {
    for (let parent = target; parent; parent = parent.parentElement) {
      if (parent.tagName === "DETAILS") parent.open = true;
    }
    const focusTarget = target.tagName === "DETAILS" ? target.querySelector("summary") : target;
    if (!focusTarget.matches("input,select,button,summary,a,[tabindex]")) focusTarget.tabIndex = -1;
    focusTarget.focus({ preventScroll: true });
    focusTarget.scrollIntoView({ block: "start", inline: "nearest" });
  }

  function settingPrerequisite(control, panel) {
    if (control.closest("#video-custom-settings[hidden], #video-hyper[hidden]")) {
      return { target: panel.querySelector("#video-detail"), message: "Choose Custom under Tracing detail to reveal this setting." };
    }
    if (control.closest("#palette-settings[hidden], #video-palette-control[hidden]")) {
      return {
        target: panel.querySelector("#color-mode, #video-color"),
        message: "Turn on Trace in color to reveal this setting.",
      };
    }
    if (control.closest("#brightness-settings[hidden], #light-area-setting[hidden], [data-adaptive-row][hidden]")) {
      return {
        target: panel.querySelector("#color-mode, #video-color"),
        message: "Turn off Trace in color to use monochrome brightness settings.",
      };
    }
    const adaptiveWindow = control.closest("[data-window-row][hidden]");
    if (adaptiveWindow) {
      const adaptive = adaptiveWindow.closest("details").querySelector("[data-adaptive]");
      return settingPrerequisite(adaptive, panel) ||
        { target: adaptive, message: "Turn on Adaptive brightness to set its window size." };
    }
    const background = control.closest("[data-controls]");
    if (background?.hidden) {
      return {
        target: background.parentElement.querySelector("[data-remove]"),
        message: "Turn on Remove background to reveal these controls.",
      };
    }
    if (control.closest("[data-manual][hidden]")) {
      return { target: background.querySelector("select"), message: "Choose Pick a color in the background removal mode." };
    }
    if (control.closest("#video-result[hidden]") || control.matches(":disabled") || control.closest("[hidden]")) {
      return {
        target: panel.querySelector('input[type="file"]'),
        message: "Load or trace the source first, or wait for the current operation to finish.",
      };
    }
    return null;
  }

  function initSettingFinder(panel) {
    const bar = panel.querySelector(".settings-toolbar");
    const input = bar.querySelector("[data-find-setting]");
    const feedback = bar.querySelector("[data-setting-feedback]");
    const results = bar.querySelector("[data-setting-results]");
    const normalize = value => value.toLowerCase().normalize("NFKD").replace(/\p{Diacritic}/gu, "").replace(/colour/g, "color").trim();
    const words = value => normalize(value).match(/[a-z0-9]+/g) || [];
    const aliases = {
      "photo-brush-mode": "erase restore draw cutout",
      "photo-brush-size": "erase restore draw cutout",
      "photo-compare": "side by side comparison",
      "video-compare": "side by side comparison",
      "copy-all": "export copy outline",
      "copy-video-animation": "export copy animation",
    };
    const entries = Array.from(panel.querySelectorAll("input, select, button, summary"))
      .filter(control => !control.closest(".settings-toolbar") && !control.matches("[data-jump]"))
      .map(control => {
        const label = control.labels?.[0]?.cloneNode(true);
        label?.querySelectorAll("input, select, output, .hint").forEach(child => child.remove());
        const name = (control.dataset.settingName || control.getAttribute("aria-label") || label?.textContent ||
          (control.matches("button,summary") ? control.textContent : ""))
          .replace(/\s+/g, " ").trim();
        const fieldset = control.closest("fieldset");
        const section = control.closest("[data-setting-group]");
        const group = fieldset?.querySelector(":scope > legend")?.textContent.trim() ||
          section?.dataset.settingGroup || "Settings";
        const description = control.closest(".setting-item")?.querySelector(".hint")?.textContent || "";
        const alias = aliases[control.id] ?? "";
        const options = control.tagName === "SELECT" ? Array.from(control.options, option => option.text).join(" ") : "";
        return { control, name, group, title: normalize(name), keywords: normalize(`${name} ${group} ${alias} ${options}`), description: normalize(description) };
      }).filter(entry => entry.name);

    function clear() {
      input.value = "";
      results.replaceChildren();
      results.hidden = true;
      feedback.textContent = "";
    }

    function render() {
      const query = words(input.value);
      results.replaceChildren();
      results.hidden = !query.length;
      feedback.textContent = "";
      if (!query.length) return;
      const matches = entries.filter(entry => query.every(word => entry.keywords.includes(word) || entry.description.includes(word)));
      const score = entry => entry.title === query.join(" ") ? 0 :
        entry.title.startsWith(query[0]) ? 1 :
        query.every(word => entry.keywords.includes(word)) ? 2 : 3;
      matches.sort((a, b) => score(a) - score(b));
      if (!matches.length) {
        feedback.textContent = "No matching settings.";
        results.hidden = true;
        return;
      }
      feedback.textContent = `${Math.min(matches.length, 8)} of ${matches.length} matches`;
      for (const { control, name, group } of matches.slice(0, 8)) {
        const item = document.createElement("li");
        const button = document.createElement("button");
        const category = document.createElement("small");
        button.type = "button";
        button.textContent = name;
        category.textContent = group;
        button.append(category);
        item.append(button);
        results.append(item);
        button.addEventListener("click", () => {
          const prerequisite = settingPrerequisite(control, panel);
          clear();
          if (prerequisite) {
            feedback.textContent = prerequisite.message;
            focusSetting(prerequisite.target);
          } else {
            focusSetting(control.tagName === "SUMMARY" ? control.parentElement : control);
          }
        });
      }
    }

    input.addEventListener("input", render);
    input.addEventListener("keydown", event => {
      if (event.key === "Escape") clear();
      const first = results.querySelector("button");
      if (!first) return;
      if (event.key === "ArrowDown" || event.key === "Enter") {
        event.preventDefault();
        if (event.key === "Enter") first.click();
        else first.focus();
      }
    });
    panel.querySelectorAll("[data-jump]").forEach(button => {
      button.addEventListener("click", () => {
        clear();
        focusSetting(document.getElementById(button.dataset.jump));
      });
    });
  }

  return {
    backgroundControl, hyperSettings, initSettingFinder,
  };
})();
