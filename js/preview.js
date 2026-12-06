"use strict";

function previewInk() {
  return document.documentElement.dataset.theme === "dark" ? "#8bd4b8" : "#006b56";
}

function initPreviewWorkspace() {
  document.querySelectorAll("[data-preview-for]").forEach(initPreviewToolbar);

  const examples = createPreviewExample();
  for (const slot of document.querySelectorAll("[data-example-for]")) {
    const result = document.getElementById(slot.dataset.exampleFor);
    const file = document.getElementById(slot.dataset.fileInput);
    const pair = document.createElement("div");
    pair.className = "preview-example";
    pair.setAttribute("role", "group");
    pair.setAttribute("aria-label", "Example trace");
    examples.forEach(({ label, url }) => {
      const figure = document.createElement("figure");
      const image = new Image();
      image.alt = "";
      image.src = url;
      const caption = document.createElement("figcaption");
      caption.textContent = label;
      figure.append(image, caption);
      pair.append(figure);
    });
    const select = document.createElement("button");
    select.className = "example-select";
    select.type = "button";
    select.textContent = file.id === "image" ? "Choose an image" : "Choose an MP4";
    select.addEventListener("click", () => file.click());
    slot.append(pair, select);

    function update() { slot.hidden = !result.hidden; }
    new MutationObserver(update).observe(result, { attributeFilter: ["hidden"] });
    update();
  }
}

function initPreviewToolbar(toolbar) {
  const canvas = document.getElementById(toolbar.dataset.previewFor);
  const area = canvas.parentElement;
  const viewport = area.parentElement;
  const result = canvas.closest("#video-result, #video-sample-result") ?? canvas;
  const workbench = document.createElement("div");
  workbench.className = "preview-workbench";
  toolbar.before(workbench);
  workbench.append(toolbar, viewport);
  const adjacent = workbench.nextElementSibling;
  if (adjacent?.hasAttribute("data-preview-adjacent")) workbench.append(adjacent);
  initPreviewSplit(area);
  const copySection = canvas.id === "preview" ? document.querySelector("#photo-contour-export") : null;
  initTracePanels(canvas, workbench, copySection);
  const controls = document.createElement("div");
  controls.className = "zoom-controls";
  controls.setAttribute("role", "group");
  controls.setAttribute("aria-label", "Preview zoom");
  const zoomSteps = [1, 1.25, 1.5, 2, 3, 4];
  let index = 0;
  let fullscreenPending = false;
  let dialog;
  let returnPoint;

  function button(label, name, action) {
    const control = document.createElement("button");
    control.type = "button";
    control.textContent = label;
    if (name) {
      control.setAttribute("aria-label", name);
      control.title = name;
    }
    control.addEventListener("click", action);
    return control;
  }

  const smaller = button("\u2212", "Zoom out", () => zoomTo(index - 1));
  const larger = button("+", "Zoom in", () => zoomTo(index + 1));
  const fit = button("Fit", "Fit preview", () => zoomTo(0));
  const fullscreen = button("Fullscreen", "Fullscreen preview", toggleFullscreen);
  const zoomStatus = document.createElement("output");
  zoomStatus.className = "zoom-status";
  controls.append(smaller, zoomStatus, larger, fit);
  controls.append(fullscreen);
  toolbar.prepend(controls);

  const comparisonInputs = [
    [toolbar.dataset.compareInput, "Before / after"],
    [toolbar.dataset.overlayInput, "Source overlay"],
  ];
  if (!toolbar.querySelector(".preview-options") && comparisonInputs.some(([id]) => id)) {
    const toggles = document.createElement("div");
    toggles.className = "preview-options";
    for (const [id, label] of comparisonInputs) {
      if (!id) continue;
      const checkbox = document.getElementById(id);
      const toggle = button(label, "", () => checkbox.click());
      function sync() { toggle.setAttribute("aria-pressed", String(checkbox.checked)); }
      checkbox.addEventListener("change", sync);
      sync();
      toggles.append(toggle);
    }
    toolbar.append(toggles);
  }

  function isFullscreen() {
    return document.fullscreenElement === workbench || Boolean(dialog?.open);
  }

  function sizeFullscreenPreview() {
    if (isFullscreen() && viewport.clientHeight) {
      viewport.style.setProperty("--fullscreen-height", viewport.clientHeight + "px");
    }
  }

  function syncFullscreen() {
    const active = isFullscreen();
    fullscreen.textContent = active ? "Exit fullscreen" : "Fullscreen";
    fullscreen.title = active ? "Exit fullscreen preview" : "Fullscreen preview";
    fullscreen.setAttribute("aria-label", fullscreen.title);
    fullscreen.setAttribute("aria-pressed", String(active));
    if (active) sizeFullscreenPreview();
    else viewport.style.removeProperty("--fullscreen-height");
  }

  function restoreFullscreenDialog() {
    if (dialog?.open || !returnPoint) return;
    returnPoint.replaceWith(workbench);
    returnPoint = undefined;
    syncFullscreen();
    if (!result.hidden) fullscreen.focus();
  }

  function closeFullscreen() {
    if (dialog?.open) {
      dialog.close();
      restoreFullscreenDialog();
    } else if (document.fullscreenElement === workbench) {
      document.exitFullscreen().catch(() => {});
    }
  }

  function openFullscreenDialog() {
    if (!dialog) {
      dialog = document.createElement("dialog");
      dialog.className = "preview-fullscreen-dialog";
      dialog.setAttribute("aria-label", viewport.getAttribute("aria-label") + " fullscreen");
      dialog.addEventListener("close", restoreFullscreenDialog);
      document.body.append(dialog);
    }
    returnPoint = document.createComment("Preview position");
    workbench.before(returnPoint);
    dialog.append(workbench);
    dialog.showModal();
    syncFullscreen();
    fullscreen.focus();
  }

  async function toggleFullscreen() {
    if (isFullscreen()) {
      closeFullscreen();
      return;
    }
    if (fullscreenPending) return;
    fullscreenPending = true;
    try {
      if (document.fullscreenEnabled && workbench.requestFullscreen) {
        try {
          await workbench.requestFullscreen();
          if (document.fullscreenElement === workbench) {
            if (result.hidden) closeFullscreen();
            else syncFullscreen();
            return;
          }
        } catch {
          // Embedded pages can use the dialog when browser fullscreen is blocked.
        }
      }
      if (!result.hidden) openFullscreenDialog();
    } finally {
      fullscreenPending = false;
    }
  }

  document.addEventListener("fullscreenchange", syncFullscreen);
  new ResizeObserver(sizeFullscreenPreview).observe(viewport);
  syncFullscreen();

  function zoomTo(next) {
    const centerX = (viewport.scrollLeft + viewport.clientWidth / 2) / (area.offsetWidth || 1);
    const centerY = (viewport.scrollTop + viewport.clientHeight / 2) / (area.offsetHeight || 1);
    index = next;
    const scale = zoomSteps[index];
    area.style.setProperty("--preview-zoom", scale);
    smaller.disabled = index === 0;
    larger.disabled = index === zoomSteps.length - 1;
    zoomStatus.value = Math.round(scale * 100) + "%";
    viewport.scrollLeft = index ? centerX * area.offsetWidth - viewport.clientWidth / 2 : 0;
    viewport.scrollTop = index ? centerY * area.offsetHeight - viewport.clientHeight / 2 : 0;
  }

  function update() {
    const hidden = result.hidden;
    toolbar.hidden = viewport.hidden = hidden;
    if (hidden) {
      tracePanels.get(canvas).clear();
      if (index) zoomTo(0);
      if (fullscreen.getAttribute("aria-pressed") === "true") closeFullscreen();
    }
    if (canvas.height) area.style.setProperty("--preview-aspect", canvas.width / canvas.height);
  }

  const observer = new MutationObserver(update);
  observer.observe(canvas, { attributeFilter: ["width", "height", "hidden"] });
  if (result !== canvas) observer.observe(result, { attributeFilter: ["hidden"] });
  zoomTo(0);
  update();
}

function initPreviewSplit(area) {
  const stack = document.createElement("div");
  stack.className = "preview-stack";
  const canvases = [...area.children];
  stack.append(...canvases);
  area.append(stack);
  const [original, trace] = canvases;
  original.classList.add("preview-original-layer");
  trace.classList.add("preview-trace-layer");
  const range = document.createElement("input");
  range.type = "range";
  range.className = "preview-divider-control";
  range.min = 0;
  range.max = 100;
  range.value = 50;
  range.setAttribute("aria-label", "Before and after divider");
  range.title = "Drag to compare. Double-click to center.";

  const divider = document.createElement("span");
  divider.className = "preview-divider-line";
  divider.setAttribute("aria-hidden", "true");
  const labels = ["Original", "Trace"].map(text => {
    const label = document.createElement("span");
    label.className = "preview-split-label";
    label.textContent = text;
    label.setAttribute("aria-hidden", "true");
    return label;
  });
  function positionDivider() {
    stack.style.setProperty("--preview-split", range.value + "%");
    range.setAttribute("aria-valuetext", range.value + "% original");
    labels[0].hidden = range.valueAsNumber < 14;
    labels[1].hidden = range.valueAsNumber > 86;
  }
  range.addEventListener("input", positionDivider);
  range.addEventListener("dblclick", () => {
    range.value = 50;
    positionDivider();
  });
  stack.append(divider, range, ...labels);
  positionDivider();
}

function createPreviewExample() {
  const width = 320, height = 178;
  const original = document.createElement("canvas");
  original.width = width;
  original.height = height;
  const context = original.getContext("2d", { willReadFrequently: true });
  context.fillStyle = "#e69453";
  context.beginPath();
  context.arc(218, 52, 26, 0, 2 * Math.PI);
  context.fill();

  function mountain(color, coordinates) {
    context.fillStyle = color;
    context.beginPath();
    context.moveTo(coordinates[0], coordinates[1]);
    for (let i = 2; i < coordinates.length; i += 2) context.lineTo(coordinates[i], coordinates[i + 1]);
    context.closePath();
    context.fill();
  }
  mountain("#86ada1", [33, 142, 118, 62, 158, 96, 182, 74, 288, 143]);
  mountain("#265e55", [28, 151, 94, 119, 128, 133, 178, 103, 291, 151]);

  const pixels = context.getImageData(0, 0, width, height);
  const foreground = traceCore.colorForeground(pixels.data, width, height);
  const palette = traceCore.buildPalette(pixels.data, foreground, 3);
  const { contours } = traceCore.tracePaths(palette.labels, width, height, palette.colors, { minimumArea: 8 });
  const groups = palette.colors.map(color => ({ color, outlines: [] }));
  for (const contour of traceCore.fitCurveBudget(contours, 2, 0)) {
    groups[contour.index].outlines.push(traceCore.makeFittedCurves(contour, 60));
  }

  const trace = document.createElement("canvas");
  trace.width = width;
  trace.height = height;
  const traceContext = trace.getContext("2d");
  traceContext.lineWidth = 2.5;
  traceContext.lineJoin = "round";
  traceCore.paintOutlinePaths(traceContext, groups);
  return [
    { label: "Original", url: original.toDataURL() },
    { label: "Example trace", url: trace.toDataURL() },
  ];
}

