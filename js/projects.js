"use strict";

const traceProjects = (() => {
  const { downloadBlob } = traceExports;
  const format = "image-to-bezier-project";
  const kinds = new Set(["photo", "video"]);

  function controls(panel) {
    const selectors = [
      ".settings input", ".settings select", ".preview-options input",
      "#photo-editor input", "#photo-editor select", "#photo-polygon-lines",
      "#video-polygon-lines", "#video-mp4-audio", "#video-sample-time",
    ];
    return [...panel.querySelectorAll(selectors.join(","))].filter(input => {
      return !["file", "search"].includes(input.type);
    }).map(input => {
      if (input.id) return [input.id, input];
      const background = input.closest(".background-controls");
      if (background) return [background.id + "-" + input.type, input];
      const hyper = input.closest('details[id$="-hyper"]');
      const name = [...input.attributes].find(attribute => attribute.name.startsWith("data-"))?.name;
      return [hyper && name ? hyper.id + "-" + name : "", input];
    }).filter(([key]) => key);
  }

  function snapshot(panel) {
    return Object.fromEntries(controls(panel).map(([key, input]) => [
      key, input.type === "checkbox" ? input.checked : input.value,
    ]));
  }

  function applySettings(panel, saved) {
    const pairs = controls(panel).filter(([key]) => Object.hasOwn(saved, key));
    function assign(key, input) {
      const value = saved[key];
      if (input.type === "checkbox" && typeof value === "boolean") input.checked = value;
      else if (typeof value === "string") {
        if (input.tagName === "SELECT" && ![...input.options].some(option => option.value === value)) return;
        input.value = value;
      }
    }
    for (const [key, input] of pairs) {
      if (input.tagName !== "SELECT") continue;
      assign(key, input);
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
    // Presets can update other values, including FPS. Restore the saved values after applying them.
    for (const [key, input] of pairs) if (input.tagName !== "SELECT") assign(key, input);
    for (const [, input] of pairs) {
      if (input.tagName === "SELECT") continue;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }

  function serializeMask(mask) {
    const runs = [];
    if (!mask) return runs;
    for (let i = 0; i < mask.length;) {
      if (!mask[i]) { i++; continue; }
      const start = i;
      while (mask[i]) i++;
      runs.push([start, i]);
    }
    return runs;
  }

  function restoreMask(mask, runs) {
    if (!Array.isArray(runs)) return 0;
    for (const run of runs) {
      if (!Array.isArray(run) || run.length !== 2) continue;
      const [start, end] = run;
      if (Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end > start && end <= mask.length) {
        mask.fill(1, start, end);
      }
    }
    return mask.reduce((total, value) => total + value, 0);
  }

  function decodeProject(value, kind) {
    if (!value || value.format !== format || value.version !== 1 || !kinds.has(value.kind) || value.kind !== kind) {
      throw new Error(`Choose an Image to Bézier ${kind} project.`);
    }
    if (typeof value.source?.name !== "string" || !Number.isSafeInteger(value.source.size) ||
      !value.settings || typeof value.settings !== "object") {
      throw new Error("The project file is missing source or setting information.");
    }
    return value;
  }

  function preparation(value) {
    if (!value || typeof value !== "object") return null;
    const range = (name, min, max, fallback) => Number.isFinite(value[name])
      ? Math.min(max, Math.max(min, value[name])) : fallback;
    return {
      brightness: range("brightness", -60, 60, 0), contrast: range("contrast", -50, 90, 0),
      saturation: range("saturation", 0, 160, 100), threshold: range("threshold", 0, 255, 150),
      clean: value.clean === true, binary: value.binary === true,
    };
  }

  function connect({ panel, kind, getSource, getExtra, restore }) {
    const container = panel.querySelector("[data-project-controls]");
    const save = container.querySelector("[data-save-project]");
    const open = container.querySelector("[data-open-project]");
    const filePicker = container.querySelector("input[type=file]");
    const cancel = container.querySelector("[data-cancel-project]");
    const status = container.querySelector("[data-project-status]");
    let pending;
    let busy = false;
    let operation = 0;
    const matches = file => file?.name === pending.source.name && file.size === pending.source.size;
    function refresh() {
      save.disabled = !getSource() || busy;
      open.disabled = busy;
    }

    async function reopen(file) {
      if (busy) return true;
      if (!pending) return false;
      if (!matches(file)) {
        status.textContent = `Choose the original file ${pending.source.name}, or cancel reopening.`;
        return true;
      }
      const project = pending;
      const current = ++operation;
      pending = undefined;
      cancel.hidden = true;
      busy = true;
      refresh();
      status.textContent = "Restoring project…";
      try {
        await restore(file, project);
        if (current === operation) status.textContent = "Project restored.";
      } catch (error) {
        if (current === operation) status.textContent = error.message;
      } finally {
        if (current === operation) {
          busy = false;
          refresh();
        }
      }
      return true;
    }

    open.addEventListener("click", () => filePicker.click());
    filePicker.addEventListener("change", async () => {
      const file = filePicker.files[0];
      filePicker.value = "";
      if (!file || busy) return;
      const current = ++operation;
      try {
        const text = await file.text();
        if (current !== operation) return;
        pending = decodeProject(JSON.parse(text), kind);
        cancel.hidden = false;
        if (matches(getSource())) await reopen(getSource());
        else {
          status.textContent = `Project loaded. Choose the original file ${pending.source.name} above.`;
          panel.querySelector('.upload-field input[type="file"]').focus();
        }
      } catch (error) {
        if (current !== operation) return;
        pending = undefined;
        cancel.hidden = true;
        status.textContent = error instanceof SyntaxError ? "This file isn’t a valid project." : error.message;
      }
    });
    cancel.addEventListener("click", () => {
      pending = undefined;
      cancel.hidden = true;
      status.textContent = "Project reopen canceled.";
    });
    save.addEventListener("click", () => {
      const file = getSource();
      if (!file || busy) return;
      const value = {
        format, version: 1, kind,
        source: { name: file.name, size: file.size },
        settings: snapshot(panel),
        extra: getExtra(),
      };
      const projectName = file.name.replace(/\.[^.]+$/, "") + ".bezier.json";
      downloadBlob(new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }), projectName);
      status.textContent = "Project saved. Keep the original media file to reopen it.";
    });
    refresh();
    function clear() {
      operation++;
      pending = undefined;
      busy = false;
      cancel.hidden = true;
      status.textContent = "";
      refresh();
    }
    return { reopen, refresh, clear };
  }

  return { connect, applySettings, serializeMask, restoreMask, preparation };
})();
