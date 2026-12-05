"use strict";

function foregroundValues(pixels, threshold, invert) {
  const foreground = new Uint8Array(pixels.length / 4);
  for (let i = 0; i < foreground.length; i++) {
    const offset = i * 4;
    const alpha = pixels[offset + 3] / 255;
    const r = pixels[offset];
    const g = pixels[offset + 1];
    const b = pixels[offset + 2];
    const brightness = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const strength = alpha * (invert ? brightness : 255 - brightness);
    foreground[i] = strength >= Math.max(16, invert ? threshold : 255 - threshold);
  }
  return foreground;
}

function colorForeground(pixels, width, height) {
  const foreground = new Uint8Array(width * height);
  const background = new Uint8Array(foreground.length);
  const nearWhite = i => {
    const offset = i * 4;
    return pixels[offset + 3] >= 128 &&
      Math.min(pixels[offset], pixels[offset + 1], pixels[offset + 2]) >= 246;
  };
  const queue = [];
  function addBackground(i) {
    if (!background[i] && nearWhite(i)) {
      background[i] = 1;
      queue.push(i);
    }
  }
  for (let x = 0; x < width; x++) {
    addBackground(x);
    addBackground((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    addBackground(y * width);
    addBackground((y + 1) * width - 1);
  }
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head];
    if (i % width > 0) addBackground(i - 1);
    if (i % width < width - 1) addBackground(i + 1);
    if (i >= width) addBackground(i - width);
    if (i < foreground.length - width) addBackground(i + width);
  }
  for (let i = 0; i < foreground.length; i++) {
    foreground[i] = !background[i] && pixels[i * 4 + 3] >= 128;
  }
  return foreground;
}

function buildPalette(pixels, foreground, limit) {
  const bins = new Map();
  const pixelBins = new Uint16Array(foreground.length);
  for (let i = 0; i < foreground.length; i++) {
    if (!foreground[i]) continue;
    const offset = i * 4;
    const r = pixels[offset];
    const g = pixels[offset + 1];
    const b = pixels[offset + 2];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    pixelBins[i] = key;
    if (!bins.has(key)) bins.set(key, { key, count: 0, sum: [0, 0, 0] });
    const bin = bins.get(key);
    bin.count++;
    bin.sum[0] += r;
    bin.sum[1] += g;
    bin.sum[2] += b;
  }
  if (!bins.size) return { colors: [], labels: foreground };

  function makeBox(bins) {
    const min = [255, 255, 255];
    const max = [0, 0, 0];
    const sum = [0, 0, 0];
    let count = 0;
    for (const bin of bins) {
      count += bin.count;
      for (let channel = 0; channel < 3; channel++) {
        const mean = bin.sum[channel] / bin.count;
        min[channel] = Math.min(min[channel], mean);
        max[channel] = Math.max(max[channel], mean);
        sum[channel] += bin.sum[channel];
      }
    }
    const ranges = max.map((value, channel) => value - min[channel]);
    const spread = Math.max(...ranges);
    return { bins, count, sum, channel: ranges.indexOf(spread), score: spread * Math.sqrt(count) };
  }

  // Split broad color ranges near their pixel-weighted median.
  const boxes = [makeBox([...bins.values()])];
  while (boxes.length < limit) {
    boxes.sort((a, b) => b.score - a.score);
    const box = boxes[0];
    if (!box.score) break;
    const { channel } = box;
    box.bins.sort((a, b) => a.sum[channel] / a.count - b.sum[channel] / b.count);
    let split = 1;
    let count = box.bins[0].count;
    while (split < box.bins.length - 1 && count < box.count / 2) {
      count += box.bins[split++].count;
    }
    boxes.splice(0, 1, makeBox(box.bins.slice(0, split)), makeBox(box.bins.slice(split)));
  }
  boxes.sort((a, b) => b.count - a.count);
  const binLabels = new Uint8Array(4096);
  const colors = boxes.map((box, index) => {
    for (const bin of box.bins) binLabels[bin.key] = index + 1;
    return box.sum.map(value => Math.round(value / box.count));
  });
  const labels = foreground.map((active, i) => active ? binLabels[pixelBins[i]] : 0);
  return { colors, labels };
}

function traceContours(labels, width, height, label) {
  const stride = width + 1;
  const outgoing = new Map();
  const edges = [];
  function addEdge(from, to, direction) {
    const edge = { from, to, direction, visited: false };
    if (!outgoing.has(from)) outgoing.set(from, []);
    outgoing.get(from).push(edge);
    edges.push(edge);
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = y * width + x;
      if (labels[pixel] !== label) continue;
      const top = y * stride + x;
      const bottom = top + stride;
      if (y === 0 || labels[pixel - width] !== label) addEdge(top, top + 1, 0);
      if (x === width - 1 || labels[pixel + 1] !== label) addEdge(top + 1, bottom + 1, 1);
      if (y === height - 1 || labels[pixel + width] !== label) addEdge(bottom + 1, bottom, 2);
      if (x === 0 || labels[pixel - 1] !== label) addEdge(bottom, top, 3);
    }
  }

  const contours = [];
  // At a diagonal contact, turn right first to keep the foreground on the right.
  const turns = [1, 0, 3, 2];
  for (const start of edges) {
    if (start.visited) continue;
    const points = [];
    let edge = start;
    do {
      edge.visited = true;
      points.push({ x: edge.from % stride, y: Math.floor(edge.from / stride) });
      const next = outgoing.get(edge.to);
      if (next.length === 1) {
        [edge] = next;
      } else {
        for (const turn of turns) {
          const direction = (edge.direction + turn) % 4;
          const candidate = next.find(option => option.direction === direction);
          if (candidate) {
            edge = candidate;
            break;
          }
        }
      }
    } while (edge !== start);
    contours.push(points);
  }
  return contours;
}

function distanceToSegmentSquared(point, start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  const projection = lengthSquared
    ? ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared
    : 0;
  const t = Math.max(0, Math.min(1, projection));
  return (point.x - start.x - t * dx) ** 2 + (point.y - start.y - t * dy) ** 2;
}

function simplifyContour(points, tolerance) {
  // Split the ring into two open paths so both halves have distinct endpoints.
  const closed = [...points, points[0]];
  const middle = Math.floor(points.length / 2);
  const keep = new Uint8Array(closed.length);
  keep[0] = keep[middle] = keep[points.length] = 1;
  const ranges = [[0, middle], [middle, points.length]];
  while (ranges.length) {
    const [first, last] = ranges.pop();
    let farthest = first;
    let maxDistance = tolerance ** 2;
    for (let i = first + 1; i < last; i++) {
      const distance = distanceToSegmentSquared(closed[i], closed[first], closed[last]);
      if (distance > maxDistance) {
        farthest = i;
        maxDistance = distance;
      }
    }
    if (farthest === first) continue;
    keep[farthest] = 1;
    ranges.push([first, farthest], [farthest, last]);
  }
  return points.filter((_, i) => keep[i]);
}

function contourArea(points) {
  let twiceArea = 0;
  for (let i = 0; i < points.length; i++) {
    const next = points[(i + 1) % points.length];
    twiceArea += points[i].x * next.y - next.x * points[i].y;
  }
  return Math.abs(twiceArea) / 2;
}

function simplifyClosed(points, tolerance) {
  for (let precision = tolerance; precision >= 0.25; precision /= 2) {
    const simplified = simplifyContour(points, precision);
    if (simplified.length >= 3 && contourArea(simplified) > 0) return simplified;
  }
  return simplifyContour(points, 0);
}

function fitCurveBudget(contours, tolerance, maximum) {
  let fitted = contours.map(contour => ({ ...contour, vertices: simplifyClosed(contour.points, tolerance) }));
  const count = items => items.reduce((total, item) => total + item.vertices.length, 0);
  if (!maximum || count(fitted) <= maximum) return fitted;

  for (let precision = tolerance * 1.5; precision <= 48; precision *= 1.5) {
    fitted = fitted.map(item => {
      const vertices = simplifyContour(item.vertices, precision);
      return vertices.length >= 3 && contourArea(vertices) > 0 ? { ...item, vertices } : item;
    });
    if (count(fitted) <= maximum) return fitted;
  }

  // Keep whole contours in area order when simplification alone cannot fit.
  let remaining = maximum;
  const retained = new Set();
  for (const item of [...fitted].sort((a, b) => b.area - a.area)) {
    if (item.vertices.length > remaining) continue;
    retained.add(item);
    remaining -= item.vertices.length;
  }
  return fitted.filter(item => retained.has(item));
}

function cropBounds(width, height, [left, right, top, bottom]) {
  if (left + right >= 100 || top + bottom >= 100) return null;
  const x = Math.floor(width * left / 100);
  const y = Math.floor(height * top / 100);
  return {
    x, y,
    width: Math.ceil(width * (100 - right) / 100) - x,
    height: Math.ceil(height * (100 - bottom) / 100) - y,
  };
}

function makeCurves(points) {
  const tangents = points.map((point, i) => {
    const previous = points[(i + points.length - 1) % points.length];
    const next = points[(i + 1) % points.length];
    const inX = point.x - previous.x;
    const inY = point.y - previous.y;
    const outX = next.x - point.x;
    const outY = next.y - point.y;
    const inLength = Math.hypot(inX, inY);
    const outLength = Math.hypot(outX, outY);
    const alignment = (inX * outX + inY * outY) / (inLength * outLength);
    // Keep corners of roughly 60 degrees or sharper.
    if (!(alignment > 0.5)) return { x: 0, y: 0 };
    const x = inX / inLength + outX / outLength;
    const y = inY / inLength + outY / outLength;
    const handle = Math.min(inLength, outLength) / (3 * Math.hypot(x, y));
    return { x: x * handle, y: y * handle };
  });

  return points.map((start, i) => {
    const next = (i + 1) % points.length;
    const end = points[next];
    return [
      start,
      { x: start.x + tangents[i].x, y: start.y + tangents[i].y },
      { x: end.x - tangents[next].x, y: end.y - tangents[next].y },
      end,
    ];
  });
}

const bezierBasis = [String.raw`\left(1-t\right)^{3}`, String.raw`3\left(1-t\right)^{2}t`,
  String.raw`3\left(1-t\right)t^{2}`, "t^{3}"];

function graphControlPoints(curve, width, height) {
  const scale = 16 / Math.max(width, height);
  return curve.map(point => ({
    x: Number(((point.x - width / 2) * scale).toFixed(5)),
    y: Number(((height / 2 - point.y) * scale).toFixed(5)),
  }));
}

function curveLatex(curve, width, height) {
  const points = graphControlPoints(curve, width, height);
  const component = values => values.reduce((expression, value, i) => {
    if (value === 0) return expression;
    const sign = value < 0 ? "-" : expression ? "+" : "";
    return expression + sign + Math.abs(value) + String.raw`\cdot ` + bezierBasis[i];
  }, "") || "0";

  const x = component(points.map(point => point.x));
  const y = component(points.map(point => point.y));
  return String.raw`\left(${x},${y}\right)`;
}

function groupedCurvesLatex(outlines, width, height) {
  const curves = outlines.flat().map(curve => graphControlPoints(curve, width, height));
  // The same list index identifies a segment in all eight coefficient lists.
  const component = axis => bezierBasis.map((basis, i) => {
    const coefficients = curves.map(curve => curve[i][axis]).join(",");
    return String.raw`\left[${coefficients}\right]\cdot ${basis}`;
  }).join("+");
  return String.raw`\left(${component("x")},${component("y")}\right)`;
}

function backgroundExpressions({ data, width, height }) {
  const samples = new Map();
  function sample(x, y) {
    const offset = 4 * (y * width + x);
    const alpha = data[offset + 3] / 255;
    const rgb = [0, 1, 2].map(channel => Math.round(255 + alpha * (data[offset + channel] - 255)));
    const key = rgb.map(channel => channel >> 4).join(",");
    if (!samples.has(key)) samples.set(key, { count: 0, sum: [0, 0, 0] });
    const sample = samples.get(key);
    sample.count++;
    rgb.forEach((channel, index) => { sample.sum[index] += channel; });
  }
  for (let x = 0; x < width; x++) {
    sample(x, 0);
    if (height > 1) sample(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    sample(0, y);
    if (width > 1) sample(width - 1, y);
  }
  const dominant = [...samples.values()].reduce((best, bin) => bin.count > best.count ? bin : best);
  const color = dominant.sum.map(value => Math.round(value / dominant.count));
  const corners = graphControlPoints(
    [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }],
    width, height,
  ).map(({ x, y }) => String.raw`\left(${x},${y}\right)`);
  return [
    String.raw`c_{bg}=\operatorname{rgb}\left(${color.join(",")}\right)`,
    String.raw`\operatorname{polygon}\left(${corners.join(",")}\right)`,
  ];
}

const fileInput = document.querySelector("#image");
const threshold = document.querySelector("#threshold");
const brightnessSettings = document.querySelector("#brightness-settings");
const detail = document.querySelector("#detail");
const budget = document.querySelector("#budget");
const invert = document.querySelector("#invert");
const lightAreaSetting = document.querySelector("#light-area-setting");
const colorMode = document.querySelector("#color-mode");
const paletteSettings = document.querySelector("#palette-settings");
const paletteSize = document.querySelector("#palette-size");
const cleanup = document.querySelector("#cleanup");
const cleanupColor = document.querySelector("#cleanup-color");
const cleanupSwatch = document.querySelector("#cleanup-swatch");
const mergeTarget = document.querySelector("#merge-target");
const mergeColor = document.querySelector("#merge-color");
const removeColor = document.querySelector("#remove-color");
const resetColors = document.querySelector("#reset-colors");
const crop = document.querySelector("#crop");
const cropInputs = ["left", "right", "top", "bottom"].map(edge => document.querySelector(`#crop-${edge}`));
const cropStatus = document.querySelector("#crop-status");
const colorExport = document.querySelector("#color-export");
const exportColor = document.querySelector("#export-color");
const colorDefinition = document.querySelector("#color-definition");
const copyColor = document.querySelector("#copy-color");
const copyColors = document.querySelector("#copy-colors");
const showImage = document.querySelector("#show-image");
const canvas = document.querySelector("#preview");
const status = document.querySelector("#status");
const curveNumber = document.querySelector("#curve-number");
const copyCurve = document.querySelector("#copy-curve");
const copyAll = document.querySelector("#copy-all");
const copyBackground = document.querySelector("#copy-background");
const download = document.querySelector("#download");
const latex = document.querySelector("#latex");
const copyStatus = document.querySelector("#copy-status");
const source = document.createElement("canvas");
const sourceContext = source.getContext("2d", { willReadFrequently: true });
const previewContext = canvas.getContext("2d");

let imagePixels;
let cropRect;
let palette;
let colorLabels = [];
let groups = [];
let allEquations = [];
let equations = [];
let frame = 0;
let loadVersion = 0;

function drawPreview() {
  if (!imagePixels) {
    canvas.hidden = true;
    return;
  }
  const padding = 3;
  const { x, y, width, height } = cropRect;
  canvas.width = width + padding * 2;
  canvas.height = height + padding * 2;
  canvas.hidden = false;
  previewContext.translate(padding, padding);
  if (showImage.checked) {
    previewContext.globalAlpha = 0.4;
    previewContext.drawImage(source, x, y, width, height, 0, 0, width, height);
    previewContext.globalAlpha = 1;
  }
  previewContext.lineWidth = Math.max(1, Math.max(width, height) / 240);
  for (const { color, outlines } of groups) {
    previewContext.beginPath();
    for (const curves of outlines) {
      const [first] = curves[0];
      previewContext.moveTo(first.x, first.y);
      for (const [, a, b, end] of curves) {
        previewContext.bezierCurveTo(a.x, a.y, b.x, b.y, end.x, end.y);
      }
      previewContext.closePath();
    }
    previewContext.strokeStyle = color ? `rgb(${color.join(",")})` : "#006b56";
    previewContext.stroke();
  }
}

function updateSelectedCurve() {
  const equation = equations[curveNumber.valueAsNumber - 1] || "";
  latex.value = equation;
  latex.setAttribute("aria-label", "LaTeX for the selected curve");
  copyCurve.disabled = !equation;
  copyStatus.textContent = "";
}

function colorLatex(color, index) {
  return String.raw`c_{${index + 1}}=\operatorname{rgb}\left(${color.join(",")}\right)`;
}

function colorHex(color) {
  return "#" + color.map(value => value.toString(16).padStart(2, "0")).join("").toUpperCase();
}

function updateMergeTargets() {
  if (!palette) return;
  const selectedColor = palette.colors[Number(cleanupColor.value) - 1];
  cleanupSwatch.style.backgroundColor = selectedColor ? colorHex(selectedColor) : "";
  const previous = mergeTarget.value;
  mergeTarget.replaceChildren(...Array.from(cleanupColor.options)
    .filter(option => option.value !== cleanupColor.value)
    .map(option => new Option(option.text, option.value)));
  if (Array.from(mergeTarget.options).some(option => option.value === previous)) mergeTarget.value = previous;
  mergeColor.disabled = mergeTarget.options.length === 0;
}

function updateCleanup() {
  const previous = cleanupColor.value;
  cleanupColor.replaceChildren();
  palette.colors.forEach((color, index) => {
    const label = index + 1;
    if (colorLabels[label] === label) cleanupColor.add(new Option(colorHex(color), label));
  });
  if (Array.from(cleanupColor.options).some(option => option.value === previous)) cleanupColor.value = previous;
  removeColor.disabled = cleanupColor.options.length === 0;
  resetColors.disabled = colorLabels.every((label, index) => label === index);
  updateMergeTargets();
  cleanup.hidden = !palette.colors.length;
}

function editColor(destination) {
  const selected = Number(cleanupColor.value);
  if (!palette || !selected) return;
  colorLabels = colorLabels.map(label => label === selected ? destination : label);
  updateCleanup();
  queueTrace();
}

function applyCrop() {
  const values = cropInputs.map(input => input.valueAsNumber);
  const bounds = cropBounds(source.width, source.height, values);
  if (!bounds || values.some(value => !Number.isInteger(value) || value < 0 || value > 99)) {
    cropStatus.textContent = "Use whole percentages from 0 to 99. Opposite edges must total less than 100%.";
    return;
  }
  cropRect = bounds;
  imagePixels = sourceContext.getImageData(bounds.x, bounds.y, bounds.width, bounds.height);
  palette = undefined;
  cropStatus.textContent = `${bounds.width} × ${bounds.height} tracing pixels`;
  queueTrace();
}

function updateColorFilter() {
  const group = exportColor.value === "" ? undefined : groups[Number(exportColor.value)];
  equations = group ? group.equations : allEquations;
  colorDefinition.textContent = group ? `c_{${Number(exportColor.value) + 1}}=rgb(${group.color.join(",")})` : "";
  colorDefinition.style.borderInlineStart = group ? `1rem solid rgb(${group.color.join(",")})` : "";
  copyColor.disabled = !group;
  curveNumber.max = equations.length || 1;
  curveNumber.value = Math.min(curveNumber.valueAsNumber || 1, equations.length || 1);
  curveNumber.disabled = equations.length === 0;
  updateSelectedCurve();
}

function updateExport() {
  allEquations = groups.flatMap(group => group.equations);
  copyAll.disabled = copyBackground.disabled = download.disabled = allEquations.length === 0;
  colorExport.hidden = !groups.some(group => group.color);
  copyColors.disabled = colorExport.hidden;
  exportColor.replaceChildren(new Option("All colors", ""));
  if (!colorExport.hidden) {
    groups.forEach(({ color, equations }, index) => {
      exportColor.add(new Option(`${colorHex(color)} (${equations.length})`, index));
    });
  }
  updateColorFilter();
}

function traceImage() {
  if (!imagePixels) return;
  const { data, width, height } = imagePixels;
  if (colorMode.checked && !palette) {
    palette = buildPalette(data, colorForeground(data, width, height), paletteSize.valueAsNumber);
    colorLabels = Array.from({ length: palette.colors.length + 1 }, (_, index) => index);
    updateCleanup();
  }
  const { colors, labels } = colorMode.checked
    ? { colors: palette.colors, labels: palette.labels.map(label => colorLabels[label]) }
    : { colors: [null], labels: foregroundValues(data, threshold.valueAsNumber, invert.checked) };
  const tolerance = detail.valueAsNumber;
  const minimumArea = Math.max(4, tolerance ** 2);
  const maximum = Math.max(0, Math.floor(budget.valueAsNumber || 0));
  const contours = colors.flatMap((_, index) => {
    const label = index + 1;
    if (colorMode.checked && colorLabels[label] !== label) return [];
    return traceContours(labels, width, height, label)
      .map(points => ({ label, points, area: contourArea(points) }))
      .filter(contour => contour.area >= minimumArea);
  });
  const fitted = fitCurveBudget(contours, tolerance, maximum);
  const byLabel = colors.map(() => []);
  for (const { label, vertices } of fitted) byLabel[label - 1].push(makeCurves(vertices));
  groups = colors.map((color, index) => {
    const outlines = byLabel[index];
    const equations = outlines.flatMap(curves => curves.map(curve => curveLatex(curve, width, height)));
    return { color, outlines, equations };
  }).filter(group => group.equations.length);
  drawPreview();
  updateExport();
  const count = fitted.length;
  const budgetSummary = maximum ? ` / ${maximum} budget` : "";
  const omitted = contours.length - count;
  if (allEquations.length) {
    status.textContent = `${count} ${count === 1 ? "contour" : "contours"} · ${allEquations.length} ${allEquations.length === 1 ? "curve" : "curves"}${budgetSummary}${omitted ? ` · ${omitted} omitted` : ""}`;
  } else if (contours.length) {
    status.textContent = "The curve budget is too low for a closed outline.";
  } else if (colorMode.checked && palette.colors.length && !colorLabels.some(Boolean)) {
    status.textContent = "All colors were removed. Reset the palette to restore them.";
  } else {
    status.textContent = colorMode.checked
      ? "No color regions found. Try reducing simplification."
      : "No outlines found. Adjust the threshold or try tracing light areas.";
  }
}

function queueTrace() {
  document.querySelector("#threshold-value").value = threshold.value;
  document.querySelector("#detail-value").value = `${detail.value} px`;
  document.querySelector("#palette-value").value = paletteSize.value;
  paletteSettings.hidden = !colorMode.checked;
  brightnessSettings.hidden = lightAreaSetting.hidden = colorMode.checked;
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(traceImage);
}

fileInput.addEventListener("change", async () => {
  const file = fileInput.files[0];
  if (!file) return;
  const version = ++loadVersion;
  imagePixels = undefined;
  palette = undefined;
  cleanup.hidden = true;
  crop.disabled = true;
  cropStatus.textContent = "";
  groups = [];
  drawPreview();
  updateExport();
  status.textContent = "Loading image…";

  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (version !== loadVersion) return;

    const scale = Math.min(1, 384 / Math.max(image.naturalWidth, image.naturalHeight));
    source.width = Math.max(1, Math.round(image.naturalWidth * scale));
    source.height = Math.max(1, Math.round(image.naturalHeight * scale));
    sourceContext.drawImage(image, 0, 0, source.width, source.height);
    crop.disabled = false;
    cropInputs.forEach(input => { input.value = 0; });
    applyCrop();
  } catch {
    if (version === loadVersion) status.textContent = "Could not read this image. Try a PNG, JPEG, or WebP.";
  } finally {
    URL.revokeObjectURL(url);
  }
});

threshold.addEventListener("input", queueTrace);
detail.addEventListener("input", queueTrace);
budget.addEventListener("input", queueTrace);
invert.addEventListener("change", queueTrace);
colorMode.addEventListener("change", queueTrace);
paletteSize.addEventListener("input", () => {
  palette = undefined;
  queueTrace();
});
cleanupColor.addEventListener("change", updateMergeTargets);
mergeColor.addEventListener("click", () => editColor(Number(mergeTarget.value)));
removeColor.addEventListener("click", () => editColor(0));
resetColors.addEventListener("click", () => {
  if (!palette) return;
  colorLabels = colorLabels.map((_, index) => index);
  updateCleanup();
  queueTrace();
});
document.querySelector("#apply-crop").addEventListener("click", applyCrop);
document.querySelector("#reset-crop").addEventListener("click", () => {
  cropInputs.forEach(input => { input.value = 0; });
  applyCrop();
});
exportColor.addEventListener("change", updateColorFilter);
showImage.addEventListener("change", drawPreview);
curveNumber.addEventListener("input", updateSelectedCurve);

async function copyEquations(value, label, message) {
  try {
    await navigator.clipboard.writeText(value);
    copyStatus.textContent = message;
  } catch {
    latex.value = value;
    latex.setAttribute("aria-label", label);
    latex.focus();
    latex.select();
    copyStatus.textContent = "Press Ctrl+C or Command+C to copy the selected LaTeX.";
  }
}

copyCurve.addEventListener("click", () => {
  updateSelectedCurve();
  copyEquations(latex.value, "LaTeX for the selected curve", "Copied curve.");
});

copyAll.addEventListener("click", () => {
  const outlines = groups.flatMap(group => group.outlines);
  const expression = groupedCurvesLatex(outlines, cropRect.width, cropRect.height);
  copyEquations(expression, "Grouped LaTeX for all curves", `Copied all ${allEquations.length} curves as one expression.`);
});

copyBackground.addEventListener("click", () => {
  copyEquations(backgroundExpressions(imagePixels).join("\n"), "LaTeX for the background", "Copied the background color and polygon.");
});

copyColor.addEventListener("click", () => {
  const group = groups[Number(exportColor.value)];
  const expression = groupedCurvesLatex(group.outlines, cropRect.width, cropRect.height);
  copyEquations(expression, "Grouped LaTeX for the selected color", "Copied one Desmos expression for this color.");
});

copyColors.addEventListener("click", () => {
  const colorLines = groups.flatMap((group, index) => [
    colorLatex(group.color, index),
    groupedCurvesLatex(group.outlines, cropRect.width, cropRect.height),
  ]);
  const lines = [...backgroundExpressions(imagePixels), ...colorLines];
  copyEquations(lines.join("\n"), "LaTeX for the background and all colors", `Copied the background and ${groups.length} color groups.`);
});

download.addEventListener("click", () => {
  const lines = [...backgroundExpressions(imagePixels), ...allEquations];
  const file = new Blob([lines.join("\n"), "\n"], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = "bezier-curves.txt";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
