"use strict";

const tracePanels = new WeakMap();
const geometryCache = new WeakMap();

function contourGeometry(outline) {
  if (geometryCache.has(outline)) return geometryCache.get(outline);
  const points = [];
  for (const [a, b, c, d] of outline) {
    const length = Math.hypot(a.x - b.x, a.y - b.y) + Math.hypot(b.x - c.x, b.y - c.y) +
      Math.hypot(c.x - d.x, c.y - d.y);
    const steps = Math.max(2, Math.min(24, Math.ceil(length / 5)));
    for (let i = 0; i < steps; i++) {
      const t = i / steps, u = 1 - t;
      points.push({
        x: u ** 3 * a.x + 3 * u * u * t * b.x + 3 * u * t * t * c.x + t ** 3 * d.x,
        y: u ** 3 * a.y + 3 * u * u * t * b.y + 3 * u * t * t * c.y + t ** 3 * d.y,
      });
    }
  }
  points.push(outline.at(-1)[3]);
  geometryCache.set(outline, points);
  return points;
}

function initTracePanels(canvas, workbench, copySection) {
  const stack = canvas.parentElement;
  const overlay = document.createElement("canvas");
  overlay.className = "trace-diagnostic-layer";
  overlay.setAttribute("aria-hidden", "true");
  overlay.hidden = true;
  stack.append(overlay);
  const context = overlay.getContext("2d");
  const panel = document.createElement("details");
  panel.className = "trace-diagnostics";
  panel.dataset.fullMode = "";
  panel.innerHTML = `
    <summary>Inspect trace</summary>
    <div class="diagnostic-options">
      <label class="checkbox"><input type="checkbox" data-inspect> Select contours</label>
      <label class="checkbox"><input type="checkbox" data-errors> Fitting error</label>
      <label class="checkbox"><input type="checkbox" data-axes> Graph paper</label>
    </div>
    <div class="contour-inspector" hidden>
      <div class="tool-actions">
        <button type="button" data-prev aria-label="Previous contour">Previous</button>
        <button type="button" data-next aria-label="Next contour">Next</button>
        <button type="button" data-copy>Copy this contour</button>
      </div>
      <p class="hint" data-contour role="status">Click a contour or choose Next.</p>
      <p class="status" data-contour-copy-status role="status"></p>
      <textarea data-contour-latex readonly aria-label="Contour LaTeX" rows="3" hidden></textarea>
    </div>
    <p class="hint" data-error-info hidden></p>
    <p class="hint graph-readout" data-coordinate hidden></p>`;
  workbench.append(panel);
  const select = panel.querySelector("[data-inspect]");
  const errors = panel.querySelector("[data-errors]");
  const axes = panel.querySelector("[data-axes]");
  const inspector = panel.querySelector(".contour-inspector");
  const copy = panel.querySelector("[data-copy]");
  const details = panel.querySelector("[data-contour]");
  const copyStatus = panel.querySelector("[data-contour-copy-status]");
  const latexFallback = panel.querySelector("[data-contour-latex]");
  const selectedForExport = copySection ? document.createElement("p") : null;
  if (copySection) {
    const actions = document.createElement("div");
    actions.className = "tool-actions";
    actions.append(copy);
    selectedForExport.className = "hint";
    copySection.append(actions, selectedForExport, copyStatus, latexFallback);
  }
  const errorInfo = panel.querySelector("[data-error-info]");
  const coordinate = panel.querySelector("[data-coordinate]");
  let view, selected = -1;
  let contours = [];
  let currentGroups;

  function clear() {
    view = undefined;
    contours = [];
    currentGroups = undefined;
    selected = -1;
    latexFallback.hidden = true;
    latexFallback.value = "";
    copyStatus.textContent = "";
    draw();
  }

  function update(next) {
    view = next;
    if (next.groups !== currentGroups) {
      copyStatus.textContent = "";
      latexFallback.hidden = true;
      latexFallback.value = "";
      const previous = contours[selected];
      contours = next.groups.flatMap(({ color, outlines }) =>
        outlines.filter(outline => outline.length).map(outline => ({ color, outline })));
      currentGroups = next.groups;
      const match = previous ? contours.findIndex(item => item.outline === previous.outline) : -1;
      selected = match;
    }
    draw();
  }

  function transform() {
    return { sx: (canvas.width - 6) / view.width, sy: (canvas.height - 6) / view.height };
  }

  function paintAxes(sx, sy) {
    const unit = Math.max(view.width, view.height) / 16;
    const cx = view.width / 2, cy = view.height / 2;
    const ink = document.documentElement.dataset.theme === "dark" ? "#a6e4ca" : "#32594e";
    context.lineWidth = 1;
    context.strokeStyle = document.documentElement.dataset.theme === "dark" ? "#a6e4ca3a" : "#32594e35";
    context.beginPath();
    for (let n = -7; n <= 7; n++) {
      if (!n) continue;
      const x = cx + n * unit, y = cy - n * unit;
      if (x > 0 && x < view.width) {
        context.moveTo(3 + x * sx, 3);
        context.lineTo(3 + x * sx, 3 + view.height * sy);
      }
      if (y > 0 && y < view.height) {
        context.moveTo(3, 3 + y * sy);
        context.lineTo(3 + view.width * sx, 3 + y * sy);
      }
    }
    context.stroke();
    context.strokeStyle = ink;
    context.fillStyle = ink;
    context.font = "10px system-ui";
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(3, 3 + cy * sy);
    context.lineTo(3 + view.width * sx, 3 + cy * sy);
    context.moveTo(3 + cx * sx, 3);
    context.lineTo(3 + cx * sx, 3 + view.height * sy);
    for (let n = -7; n <= 7; n++) {
      const x = cx + n * unit, y = cy - n * unit;
      if (x > 0 && x < view.width) {
        context.moveTo(3 + x * sx, cy * sy - 1);
        context.lineTo(3 + x * sx, cy * sy + 7);
      }
      if (y > 0 && y < view.height) {
        context.moveTo(cx * sx - 1, 3 + y * sy);
        context.lineTo(cx * sx + 7, 3 + y * sy);
      }
    }
    context.stroke();
    context.fillText("0", 7 + cx * sx, 15 + cy * sy);
    context.fillText("x", Math.max(3, canvas.width - 13), cy * sy - 2);
    context.fillText("y", 8 + cx * sx, 13);
  }

  function draw() {
    const enabled = panel.open && view;
    const item = contours[selected];
    overlay.hidden = !enabled || !(axes.checked || errors.checked || (select.checked && item));
    inspector.hidden = !select.checked;
    errorInfo.hidden = !errors.checked;
    coordinate.hidden = !axes.checked;
    copy.disabled = !item;
    panel.querySelector("[data-prev]").disabled = panel.querySelector("[data-next]").disabled = !contours.length;
    const description = item
      ? "Contour " + (selected + 1) + " of " + contours.length + " \u00b7 " +
        (item.color ? traceCore.colorHex(item.color) : "Monochrome") + " \u00b7 " + item.outline.length + " curves"
      : "";
    if (select.checked) details.textContent = description || "Click a contour or choose Next.";
    if (selectedForExport) selectedForExport.textContent = description || "Select a contour in Inspect trace.";
    if (!enabled || overlay.hidden) return;
    overlay.width = canvas.width;
    overlay.height = canvas.height;
    const { sx, sy } = transform();
    if (axes.checked) paintAxes(sx, sy);
    if (errors.checked) {
      errorInfo.textContent = view.errors.length
        ? "Warm spots mark sampled contour deviations or details omitted by the curve budget."
        : "No sampled deviations above 0.7 tracing pixels.";
      context.fillStyle = "#ef752a8c";
      context.strokeStyle = "#8c3209";
      for (const point of view.errors) {
        context.beginPath();
        context.arc(3 + sx * point.x, 3 + sy * point.y, Math.min(7, 2 + point.error), 0, 2 * Math.PI);
        context.fill();
        context.stroke();
      }
    }
    if (select.checked && item) {
      context.beginPath();
      for (const [i, [a, b, c, d]] of item.outline.entries()) {
        if (!i) context.moveTo(3 + a.x * sx, 3 + a.y * sy);
        context.bezierCurveTo(3 + b.x * sx, 3 + b.y * sy, 3 + c.x * sx, 3 + c.y * sy, 3 + d.x * sx, 3 + d.y * sy);
      }
      context.lineWidth = 5;
      context.strokeStyle = "#19322b";
      context.stroke();
      context.lineWidth = 2.5;
      context.strokeStyle = "#ffe783";
      context.stroke();
    }
  }

  function dragPoint(event) {
    const rect = stack.getBoundingClientRect();
    const { sx, sy } = transform();
    return {
      x: ((event.clientX - rect.left) * canvas.width / rect.width - 3) / sx,
      y: ((event.clientY - rect.top) * canvas.height / rect.height - 3) / sy,
      radius: 10 * view.width / rect.width,
    };
  }

  stack.addEventListener("pointermove", event => {
    if (!(panel.open && axes.checked && view)) return;
    const point = dragPoint(event);
    const scale = 16 / Math.max(view.width, view.height);
    coordinate.textContent = "x " + ((point.x - view.width / 2) * scale).toFixed(2) +
      "   y " + ((view.height / 2 - point.y) * scale).toFixed(2);
  });
  stack.addEventListener("pointerleave", () => { coordinate.textContent = "Move over the canvas for Desmos coordinates."; });
  function prepareSelection() {
    copyStatus.textContent = "";
    latexFallback.hidden = true;
    view?.onInspect?.();
  }

  stack.addEventListener("click", event => {
    if (!(panel.open && select.checked && view && event.target.matches("canvas"))) return;
    event.stopPropagation();
    prepareSelection();
    const { x, y, radius } = dragPoint(event);
    let closest = radius * radius;
    selected = -1;
    contours.forEach(({ outline }, index) => {
      const points = contourGeometry(outline);
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i];
        const dx = b.x - a.x, dy = b.y - a.y;
        const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
        const distance = (x - a.x - t * dx) ** 2 + (y - a.y - t * dy) ** 2;
        if (distance < closest) {
          selected = index;
          closest = distance;
        }
      }
    });
    draw();
  }, true);
  panel.querySelector("[data-prev]").addEventListener("click", () => {
    prepareSelection();
    selected = selected < 0 ? contours.length - 1 : (selected - 1 + contours.length) % contours.length;
    draw();
  });
  panel.querySelector("[data-next]").addEventListener("click", () => {
    prepareSelection();
    selected = (selected + 1) % contours.length;
    draw();
  });
  copy.addEventListener("click", async () => {
    const { color, outline } = contours[selected];
    const source = view;
    latexFallback.hidden = true;
    const latex = [
      ...(color ? [traceExports.colorLatex(color, 0)] : []),
      ...traceExports.outlineLatex([outline], view.width, view.height, view.polygons),
    ].join("\n");
    try {
      await navigator.clipboard.writeText(latex);
      if (view?.groups === source.groups) copyStatus.textContent = "Contour copied.";
    } catch {
      if (view?.groups !== source.groups) return;
      latexFallback.value = latex;
      latexFallback.hidden = false;
      latexFallback.focus();
      latexFallback.select();
      copyStatus.textContent = "Copy the selected LaTeX with Ctrl+C or Command+C.";
    }
  });
  axes.addEventListener("change", () => {
    coordinate.textContent = "Move over the canvas for Desmos coordinates.";
  });
  panel.addEventListener("change", draw);
  panel.addEventListener("toggle", draw);
  tracePanels.set(canvas, { update, clear });
}

function initDesmosSummary(id, getLatex, extra = () => "") {
  const details = document.getElementById(id);
  const output = details.querySelector("output");
  let pending = 0;
  function invalidate() {
    cancelAnimationFrame(pending);
    if (!details.open) {
      output.textContent = "";
      return;
    }
    pending = requestAnimationFrame(() => {
      const latex = getLatex();
      traceExports.showExportCheck(output, latex);
      if (latex) output.textContent += extra();
    });
  }
  details.addEventListener("toggle", invalidate);
  return invalidate;
}

function videoFlickerFlags(frames, width, height) {
  function signature(groups) {
    const cells = new Uint8Array(144);
    let curves = 0;
    for (const { outlines } of groups) for (const outline of outlines) {
      curves += outline.length;
      for (const [a, b, c, d] of outline) {
        for (let i = 0; i <= 4; i++) {
          const t = i / 4, u = 1 - t;
          const x = u ** 3 * a.x + 3 * u * u * t * b.x + 3 * u * t * t * c.x + t ** 3 * d.x;
          const y = u ** 3 * a.y + 3 * u * u * t * b.y + 3 * u * t * t * c.y + t ** 3 * d.y;
          const col = Math.min(11, Math.max(0, Math.floor(x * 12 / width)));
          const row = Math.min(11, Math.max(0, Math.floor(y * 12 / height)));
          cells[row * 12 + col] = 1;
        }
      }
    }
    return { cells, curves };
  }
  const flags = [];
  let last;
  frames.forEach((groups, index) => {
    const current = signature(groups);
    if (last) {
      let changed = 0, occupied = 0;
      current.cells.forEach((value, cell) => {
        changed += value !== last.cells[cell];
        occupied += value || last.cells[cell];
      });
      const difference = Math.abs(current.curves - last.curves);
      if ((changed >= 4 && changed / occupied >= 0.45) ||
        (difference >= 3 && difference / Math.max(current.curves, last.curves) >= 0.4)) {
        flags.push({ index, difference });
      }
    }
    last = current;
  });
  return flags;
}

