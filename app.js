"use strict";

function prepareTracePixels({ data, width, height }) {
  const smoothed = new Uint8ClampedArray(data);
  const lightness = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = y * width + x;
      const offset = pixel * 4;
      if (!data[offset + 3]) continue;
      let weightSum = 0;
      let red = 0;
      let green = 0;
      let blue = 0;
      // Average similar neighbors while preserving color and alpha boundaries.
      for (let dy = -1; dy <= 1; dy++) {
        const neighborY = y + dy;
        if (neighborY < 0 || neighborY >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const neighborX = x + dx;
          if (neighborX < 0 || neighborX >= width) continue;
          const neighbor = (neighborY * width + neighborX) * 4;
          const difference = Math.max(
            Math.abs(data[neighbor] - data[offset]),
            Math.abs(data[neighbor + 1] - data[offset + 1]),
            Math.abs(data[neighbor + 2] - data[offset + 2]),
            Math.abs(data[neighbor + 3] - data[offset + 3]),
          );
          const similarity = Math.max(0, 1 - difference / 40);
          const weight = similarity * (2 - Math.abs(dx)) * (2 - Math.abs(dy));
          weightSum += weight;
          red += weight * data[neighbor];
          green += weight * data[neighbor + 1];
          blue += weight * data[neighbor + 2];
        }
      }
      smoothed[offset] = red / weightSum;
      smoothed[offset + 1] = green / weightSum;
      smoothed[offset + 2] = blue / weightSum;
      lightness[pixel] = 0.2126 * smoothed[offset] +
        0.7152 * smoothed[offset + 1] + 0.0722 * smoothed[offset + 2];
    }
  }

  const prepared = new Uint8ClampedArray(smoothed);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const pixel = y * width + x;
      const offset = pixel * 4;
      const alpha = smoothed[offset + 3];
      if (!alpha) continue;
      let sum = 0;
      let count = 0;
      for (const neighbor of [pixel - 1, pixel + 1, pixel - width, pixel + width]) {
        const neighborAlpha = smoothed[neighbor * 4 + 3];
        if (!neighborAlpha || Math.abs(alpha - neighborAlpha) > 24) continue;
        sum += lightness[neighbor];
        count++;
      }
      if (!count) continue;
      const contrast = lightness[pixel] - sum / count;
      // Leave small residual fluctuations alone and cap sharpening halos.
      const adjustment = Math.sign(contrast) * Math.min(18, Math.max(0, Math.abs(contrast) - 6) * 0.65);
      for (let channel = 0; channel < 3; channel++) {
        prepared[offset + channel] = smoothed[offset + channel] + adjustment;
      }
    }
  }
  return prepared;
}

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

function simplifyContour(points, tolerance, closed = true) {
  // Split rings so the two paths each have distinct endpoints.
  const path = closed ? [...points, points[0]] : points;
  const lastIndex = path.length - 1;
  const middle = Math.floor(points.length / 2);
  const keep = new Uint8Array(path.length);
  keep[0] = keep[lastIndex] = 1;
  const ranges = closed ? [[0, middle], [middle, lastIndex]] : [[0, lastIndex]];
  if (closed) keep[middle] = 1;
  while (ranges.length) {
    const [first, last] = ranges.pop();
    let farthest = first;
    let maxDistance = tolerance ** 2;
    for (let i = first + 1; i < last; i++) {
      const distance = distanceToSegmentSquared(path[i], path[first], path[last]);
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

function signedContourArea(points) {
  let twiceArea = 0;
  for (let i = 0; i < points.length; i++) {
    const next = points[(i + 1) % points.length];
    twiceArea += points[i].x * next.y - next.x * points[i].y;
  }
  return twiceArea / 2;
}

function contourArea(points) {
  return Math.abs(signedContourArea(points));
}

function simplifyClosed(points, tolerance) {
  for (let precision = tolerance; precision >= 0.25; precision /= 2) {
    const simplified = simplifyContour(points, precision);
    if (simplified.length >= 3 && contourArea(simplified) > 0) return simplified;
  }
  return simplifyContour(points, 0);
}

function fitCurveBudget(contours, tolerance, maximum) {
  let fitted = contours.map(contour => ({
    ...contour,
    vertices: contour.closed === false ? simplifyContour(contour.points, tolerance, false) : simplifyClosed(contour.points, tolerance),
  }));
  const segments = item => item.vertices.length - (item.closed === false ? 1 : 0);
  const count = items => items.reduce((total, item) => total + segments(item), 0);
  if (!maximum || count(fitted) <= maximum) return fitted;

  for (let precision = tolerance * 1.5; precision <= 48; precision *= 1.5) {
    fitted = fitted.map(item => {
      const vertices = simplifyContour(item.vertices, precision, item.closed !== false);
      return item.closed === false || (vertices.length >= 3 && contourArea(vertices) > 0)
        ? { ...item, vertices } : item;
    });
    if (count(fitted) <= maximum) return fitted;
  }

  // Keep whole contours in area order when simplification alone cannot fit.
  let remaining = maximum;
  const retained = new Set();
  for (const item of [...fitted].sort((a, b) => b.area - a.area)) {
    if (segments(item) > remaining) continue;
    retained.add(item);
    remaining -= segments(item);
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

function makeCurves(points, closed = true, cornerAngle = 60) {
  const cornerAlignment = Math.cos(cornerAngle * Math.PI / 180);
  const tangents = points.map((point, i) => {
    if (!closed && (i === 0 || i === points.length - 1)) return { x: 0, y: 0 };
    const previous = points[(i + points.length - 1) % points.length];
    const next = points[(i + 1) % points.length];
    const inX = point.x - previous.x;
    const inY = point.y - previous.y;
    const outX = next.x - point.x;
    const outY = next.y - point.y;
    const inLength = Math.hypot(inX, inY);
    const outLength = Math.hypot(outX, outY);
    const alignment = (inX * outX + inY * outY) / (inLength * outLength);
    if (!(alignment > cornerAlignment)) return { x: 0, y: 0 };
    const x = inX / inLength + outX / outLength;
    const y = inY / inLength + outY / outLength;
    const handle = Math.min(inLength, outLength) / (3 * Math.hypot(x, y));
    return { x: x * handle, y: y * handle };
  });

  const starts = closed ? points : points.slice(0, -1);
  return starts.map((start, i) => {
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

function dominantBorderColor({ data, width, height }, opaqueOnly = false) {
  const samples = new Map();
  let opaque = 0;
  let perimeter = 0;
  function sample(x, y) {
    const offset = 4 * (y * width + x);
    const alpha = data[offset + 3] / 255;
    perimeter++;
    if (alpha >= 0.5) opaque++;
    else if (opaqueOnly) return;
    const rgb = [0, 1, 2].map(channel => opaqueOnly
      ? data[offset + channel] : Math.round(255 + alpha * (data[offset + channel] - 255)));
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
  if (opaqueOnly && opaque * 2 < perimeter) return null;
  const dominant = [...samples.values()].reduce((best, bin) => bin.count > best.count ? bin : best);
  return dominant.sum.map(value => Math.round(value / dominant.count));
}

function backgroundExpressions(pixels) {
  const { width, height } = pixels;
  const color = dominantBorderColor(pixels);
  const corners = graphControlPoints(
    [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }],
    width, height,
  ).map(({ x, y }) => String.raw`\left(${x},${y}\right)`);
  return [
    String.raw`c_{bg}=\operatorname{rgb}\left(${color.join(",")}\right)`,
    String.raw`\operatorname{polygon}\left(${corners.join(",")}\right)`,
  ];
}


function backgroundControl(container, onChange) {
  container.classList.add("background-controls");
  container.innerHTML = `
    <label><input type="checkbox" data-remove> Remove background</label>
    <div class="tool-actions" data-controls hidden>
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

function removeBackgroundColor({ data, width, height }, settings) {
  if (!settings) return data;
  const color = settings.automatic ? dominantBorderColor({ data, width, height }, true) : settings.rgb;
  if (!color) return data;
  const result = new Uint8ClampedArray(data);
  const [r, g, b] = color;
  const limit = settings.tolerance ** 2 * 3;
  const matches = offset => result[offset + 3] > 0 &&
    (result[offset] - r) ** 2 + (result[offset + 1] - g) ** 2 + (result[offset + 2] - b) ** 2 <= limit;
  if (!settings.automatic) {
    for (let i = 0; i < result.length; i += 4) {
      if (matches(i)) result[i + 3] = 0;
    }
    return result;
  }

  // Flood from the border so isolated details of the same color survive.
  const pending = [];
  function visit(pixel) {
    const offset = pixel * 4;
    if (!matches(offset)) return;
    result[offset + 3] = 0;
    pending.push(pixel);
  }
  for (let x = 0; x < width; x++) {
    visit(x);
    visit((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y++) {
    visit(y * width);
    visit(y * width + width - 1);
  }
  while (pending.length) {
    const pixel = pending.pop();
    if (pixel % width > 0) visit(pixel - 1);
    if (pixel % width < width - 1) visit(pixel + 1);
    if (pixel >= width) visit(pixel - width);
    if (pixel < (height - 1) * width) visit(pixel + width);
  }
  return result;
}

function downloadText(content, name, type) {
  downloadBlob(new Blob([content], { type }), name);
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadOutlineSvg(groups, width, height, filename) {
  const format = value => Number(value.toFixed(2));
  const point = ({ x, y }) => `${format(x)} ${format(y)}`;
  const paths = groups.flatMap(({ color, outlines }) => outlines.map(curves => {
    const commands = curves.map(([, a, b, end]) => `C ${point(a)} ${point(b)} ${point(end)}`);
    if (curves[0][0] === curves.at(-1)[3]) commands.push("Z");
    const d = [`M ${point(curves[0][0])}`, ...commands].join(" ");
    return `<path stroke="${color ? colorHex(color) : "#006B56"}" d="${d}"/>`;
  }));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 ${width + 4} ${height + 4}" fill="none" stroke-width="1" stroke-linejoin="round">\n${paths.join("\n")}\n</svg>`;
  downloadText(svg, filename, "image/svg+xml;charset=utf-8");
}

function exportSizeText(curves, bytes) {
  const size = bytes < 1024 ? `${bytes} B` : bytes < 1048576
    ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
  return `${curves.toLocaleString()} curves · about ${size} of LaTeX`;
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

function adaptiveForeground(data, width, height, threshold, invert, window) {
  const stride = width + 1;
  const totals = new Float64Array(stride * (height + 1));
  const weights = new Float64Array(totals.length);
  const strength = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    let sum = 0;
    let weight = 0;
    for (let x = 0; x < width; x++) {
      const pixel = y * width + x;
      const offset = pixel * 4;
      const alpha = data[offset + 3] / 255;
      const light = 0.2126 * data[offset] + 0.7152 * data[offset + 1] + 0.0722 * data[offset + 2];
      strength[pixel] = alpha * (invert ? light : 255 - light);
      sum += strength[pixel];
      weight += alpha;
      const cell = (y + 1) * stride + x + 1;
      totals[cell] = totals[cell - stride] + sum;
      weights[cell] = weights[cell - stride] + weight;
    }
  }
  const result = new Uint8Array(strength.length);
  const radius = Math.floor(window / 2);
  const offset = Math.max(2, 10 + (invert ? threshold - 150 : 150 - threshold) / 4);
  const area = (table, a, b, c, d) => table[d] - table[b] - table[c] + table[a];
  for (let y = 0; y < height; y++) {
    const top = Math.max(0, y - radius) * stride;
    const bottom = Math.min(height, y + radius + 1) * stride;
    for (let x = 0; x < width; x++) {
      const left = Math.max(0, x - radius);
      const right = Math.min(width, x + radius + 1);
      const weight = area(weights, top + left, top + right, bottom + left, bottom + right);
      if (!weight) continue;
      const mean = area(totals, top + left, top + right, bottom + left, bottom + right) / weight;
      result[y * width + x] = strength[y * width + x] >= Math.max(16, mean + offset);
    }
  }
  return result;
}

function monochromeLabels(data, width, height, threshold, invert, settings) {
  return settings.adaptive
    ? adaptiveForeground(data, width, height, threshold, invert, settings.window)
    : foregroundValues(data, threshold, invert);
}

function morphMask(mask, width, height, radius, grow) {
  const horizontal = new Uint8Array(mask.length);
  const result = new Uint8Array(mask.length);
  function sweep(source, target, lines, length, step, stride) {
    for (let line = 0; line < lines; line++) {
      const start = line * stride;
      let sum = 0;
      for (let i = 0; i < Math.min(radius, length); i++) sum += source[start + i * step];
      for (let i = 0; i < length; i++) {
        if (i + radius < length) sum += source[start + (i + radius) * step];
        if (i - radius - 1 >= 0) sum -= source[start + (i - radius - 1) * step];
        const size = Math.min(length - 1, i + radius) - Math.max(0, i - radius) + 1;
        target[start + i * step] = grow ? sum > 0 : sum === size;
      }
    }
  }
  sweep(mask, horizontal, height, width, 1, width);
  sweep(horizontal, result, width, height, width, 1);
  return result;
}

function cleanTraceLabels(labels, width, height, settings) {
  const gap = settings.gap || 0;
  const grow = settings.grow || 0;
  if (!gap && !grow) return labels;
  let mask = labels.map(Boolean);
  if (gap) mask = morphMask(morphMask(mask, width, height, gap, true), width, height, gap, false);
  if (grow) mask = morphMask(mask, width, height, Math.abs(grow), grow > 0);
  const radius = gap + Math.max(0, grow);
  return mask.map((active, pixel) => {
    if (!active || labels[pixel]) return active ? labels[pixel] : 0;
    const x = pixel % width;
    const y = Math.floor(pixel / width);
    let nearest = Infinity;
    let label = 0;
    for (let dy = -radius; dy <= radius; dy++) {
      if (y + dy < 0 || y + dy >= height) continue;
      for (let dx = -radius; dx <= radius; dx++) {
        const distance = dx * dx + dy * dy;
        if (distance >= nearest || x + dx < 0 || x + dx >= width) continue;
        const candidate = labels[(y + dy) * width + x + dx];
        if (!candidate) continue;
        nearest = distance;
        label = candidate;
      }
    }
    return label;
  });
}

function removeSmallComponents(mask, width, height, minimum) {
  if (minimum <= 1) return mask;
  const visited = new Uint8Array(mask.length);
  for (let seed = 0; seed < mask.length; seed++) {
    if (!mask[seed] || visited[seed]) continue;
    const component = [seed];
    visited[seed] = 1;
    for (let head = 0; head < component.length; head++) {
      const pixel = component[head];
      const x = pixel % width;
      const y = Math.floor(pixel / width);
      for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) {
        if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) continue;
        const neighbor = pixel + dy * width + dx;
        if (!mask[neighbor] || visited[neighbor]) continue;
        visited[neighbor] = 1;
        component.push(neighbor);
      }
    }
    if (component.length < minimum) for (const pixel of component) mask[pixel] = 0;
  }
  return mask;
}

function thinMask(mask, width, height) {
  const stride = width + 2;
  const padded = new Uint8Array(stride * (height + 2));
  for (let y = 0; y < height; y++) padded.set(mask.subarray(y * width, (y + 1) * width), (y + 1) * stride + 1);
  const directions = [-stride, -stride + 1, 1, stride + 1, stride, stride - 1, -1, -stride - 1];
  let changed;
  // Zhang–Suen thinning uses two alternating deletion passes to preserve connectivity.
  do {
    changed = false;
    for (const pass of [0, 1]) {
      const remove = [];
      for (let y = 1; y <= height; y++) {
        for (let x = 1; x <= width; x++) {
          const pixel = y * stride + x;
          if (!padded[pixel]) continue;
          let count = 0;
          let transitions = 0;
          for (let i = 0; i < directions.length; i++) {
            const current = padded[pixel + directions[i]];
            count += current;
            if (!current && padded[pixel + directions[(i + 1) % directions.length]]) transitions++;
          }
          if (count < 2 || count > 6 || transitions !== 1) continue;
          const north = padded[pixel - stride];
          const east = padded[pixel + 1];
          const south = padded[pixel + stride];
          const west = padded[pixel - 1];
          if (pass === 0 ? (north && east && south) || (east && south && west)
            : (north && east && west) || (north && south && west)) continue;
          remove.push(pixel);
        }
      }
      for (const pixel of remove) padded[pixel] = 0;
      if (remove.length) changed = true;
    }
  } while (changed);
  const skeleton = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) skeleton.set(padded.subarray((y + 1) * stride + 1, (y + 1) * stride + 1 + width), y * width);
  return skeleton;
}

function skeletonPaths(skeleton, width, height) {
  const neighbors = new Map();
  const visited = new Map();
  for (let i = 0; i < skeleton.length; i++) {
    if (!skeleton[i]) continue;
    const x = i % width;
    const y = Math.floor(i / width);
    const adjacent = [];
    for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) {
      if (!(dx || dy) || x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) continue;
      const next = i + dy * width + dx;
      if (!skeleton[next]) continue;
      // Avoid diagonal shortcuts where an orthogonal connection already exists.
      if (dx && dy && (skeleton[i + dx] || skeleton[i + dy * width])) continue;
      adjacent.push(next);
    }
    neighbors.set(i, adjacent);
  }
  const point = i => ({ x: i % width + 0.5, y: Math.floor(i / width) + 0.5 });
  const paths = [];
  function walk(start, next) {
    if (visited.get(start)?.has(next)) return;
    const points = [point(start)];
    let current = start;
    while (true) {
      if (!visited.has(current)) visited.set(current, new Set());
      if (!visited.has(next)) visited.set(next, new Set());
      visited.get(current).add(next);
      visited.get(next).add(current);
      if (next === start) break;
      points.push(point(next));
      const adjacent = neighbors.get(next);
      if (adjacent.length !== 2) break;
      const onward = adjacent.find(pixel => pixel !== current);
      if (visited.get(next).has(onward)) break;
      current = next;
      next = onward;
    }
    const closed = next === start;
    paths.push({ points, closed, area: points.length - (closed ? 0 : 1) });
  }
  for (const [start, adjacent] of neighbors) {
    if (adjacent.length !== 2) for (const next of adjacent) walk(start, next);
  }
  for (const [start, adjacent] of neighbors) for (const next of adjacent) walk(start, next);
  return paths;
}

function tracePaths(labels, width, height, colors, settings) {
  const mask = cleanTraceLabels(labels, width, height, settings);
  if (settings.excluded) {
    for (let i = 0; i < mask.length; i++) if (settings.excluded[i]) mask[i] = 0;
  }
  const displayMask = settings.centerline ? new Uint8Array(mask.length) : mask;
  const contours = colors.flatMap((_, index) => {
    const label = index + 1;
    if (settings.centerline) {
      const binary = removeSmallComponents(mask.map(value => value === label), width, height, settings.minimumArea);
      const skeleton = thinMask(binary, width, height);
      skeleton.forEach((on, pixel) => { if (on) displayMask[pixel] = label; });
      return skeletonPaths(skeleton, width, height).map(path => ({ ...path, index }));
    }
    return traceContours(mask, width, height, label)
      .map(points => ({ points, area: signedContourArea(points) }))
      .filter(({ area }) => (settings.outerOnly ? area : Math.abs(area)) >= settings.minimumArea)
      .map(({ points, area }) => ({ points, area: Math.abs(area), index }));
  });
  return { contours, mask: displayMask };
}

function paintTraceMask(context, labels, width, height, colors, padding) {
  const image = context.createImageData(width, height);
  for (let i = 0; i < labels.length; i++) {
    const label = labels[i];
    if (!label) continue;
    const color = colors[label - 1] || [8, 107, 88];
    image.data.set(color, i * 4);
    image.data[i * 4 + 3] = 255;
  }
  context.putImageData(image, padding, padding);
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
const photoCompare = document.querySelector("#photo-compare");
const photoOriginal = document.querySelector("#photo-source");
const photoOriginalContext = photoOriginal.getContext("2d");
const canvas = document.querySelector("#preview");
const status = document.querySelector("#status");
const curveNumber = document.querySelector("#curve-number");
const copyCurve = document.querySelector("#copy-curve");
const copyAll = document.querySelector("#copy-all");
const copyBackground = document.querySelector("#copy-background");
const download = document.querySelector("#download");
const photoSvg = document.querySelector("#photo-svg");
const photoTracePng = document.querySelector("#photo-trace-png");
const photoCutoutPng = document.querySelector("#photo-cutout-png");
const photoPngStatus = document.querySelector("#photo-png-status");
const photoEditor = document.querySelector("#photo-editor");
const photoBrushControls = document.querySelector("#photo-brush-controls");
const photoBrushMode = document.querySelector("#photo-brush-mode");
const photoBrushSize = document.querySelector("#photo-brush-size");
const photoBrushValue = document.querySelector("#photo-brush-value");
const undoPhotoBrush = document.querySelector("#undo-photo-brush");
const resetPhotoBrush = document.querySelector("#reset-photo-brush");
const brushCanvas = document.querySelector("#photo-brush-canvas");
const brushContext = brushCanvas.getContext("2d", { willReadFrequently: true });
const photoExportSize = document.querySelector("#photo-export-size");
const latex = document.querySelector("#latex");
const copyStatus = document.querySelector("#copy-status");
const source = document.createElement("canvas");
const sourceContext = source.getContext("2d", { willReadFrequently: true });
const previewContext = canvas.getContext("2d");

let imagePixels;
let preparedPixels;
let photoSourceImage;
let keyedPhotoPixels;
let brushMask;
let brushEdits = 0;
let brushStroke;
const brushHistory = [];
let cropRect;
let palette;
let colorLabels = [];
let groups = [];
let photoMask;
let allEquations = [];
let equations = [];
let frame = 0;
let loadVersion = 0;

const photoHyper = hyperSettings(document.querySelector("#photo-hyper"), queueTrace);
const photoBackground = backgroundControl(document.querySelector("#photo-background-controls"), () => {
  keyedPhotoPixels = undefined;
  palette = undefined;
  queueTrace();
});
for (const preview of [canvas, photoOriginal]) {
  preview.addEventListener("click", event => photoBackground.pick(event, imagePixels, 3));
}

function photoBrushRegion() {
  if (!brushEdits) return null;
  const { x, y, width, height } = cropRect;
  const region = new Uint8Array(width * height);
  for (let row = 0; row < height; row++) {
    const offset = (y + row) * source.width + x;
    region.set(brushMask.subarray(offset, offset + width), row * width);
  }
  return region;
}

function getPhotoKeyedPixels() {
  return keyedPhotoPixels ??= removeBackgroundColor({
    data: preparedPixels, width: imagePixels.width, height: imagePixels.height,
  }, photoBackground.settings());
}

function paintPhotoCutout() {
  const { width, height, data } = imagePixels;
  const keyed = getPhotoKeyedPixels();
  const erased = photoBrushRegion();
  const output = brushContext.createImageData(width, height);
  output.data.set(data);
  for (let i = 0; i < data.length / 4; i++) {
    if (!keyed[i * 4 + 3] || erased?.[i]) output.data[i * 4 + 3] = 0;
  }
  if (brushCanvas.width !== width || brushCanvas.height !== height) {
    brushCanvas.width = width;
    brushCanvas.height = height;
  }
  brushContext.putImageData(output, 0, 0);
}

function updatePhotoBrush() {
  photoBrushControls.disabled = !imagePixels;
  brushCanvas.hidden = !imagePixels;
  undoPhotoBrush.disabled = brushHistory.length === 0 || Boolean(brushStroke);
  resetPhotoBrush.disabled = !brushEdits || Boolean(brushStroke);
  if (imagePixels && photoEditor.open) paintPhotoCutout();
}

function brushPoint(event) {
  const limits = brushCanvas.getBoundingClientRect();
  if (!limits.width || !limits.height) return null;
  const x = (event.clientX - limits.left) * cropRect.width / limits.width;
  const y = (event.clientY - limits.top) * cropRect.height / limits.height;
  return {
    x: Math.max(0, Math.min(cropRect.width, x)),
    y: Math.max(0, Math.min(cropRect.height, y)),
  };
}

function paintBrushSegment(start, end, radius, value) {
  const distance = Math.hypot(end.x - start.x, end.y - start.y);
  const steps = Math.max(1, Math.ceil(distance / Math.max(1, radius / 2)));
  const { x, y, width, height } = cropRect;
  let changed = false;
  for (let step = 1; step <= steps; step++) {
    const cx = start.x + (end.x - start.x) * step / steps;
    const cy = start.y + (end.y - start.y) * step / steps;
    for (let row = Math.max(0, Math.floor(cy - radius)); row < Math.min(height, Math.ceil(cy + radius)); row++) {
      for (let col = Math.max(0, Math.floor(cx - radius)); col < Math.min(width, Math.ceil(cx + radius)); col++) {
        if ((col + 0.5 - cx) ** 2 + (row + 0.5 - cy) ** 2 > radius ** 2) continue;
        const index = (y + row) * source.width + x + col;
        if (brushMask[index] === value) continue;
        brushEdits += value - brushMask[index];
        brushMask[index] = value;
        changed = true;
      }
    }
  }
  return changed;
}

function movePhotoBrush(event) {
  if (event.pointerId !== brushStroke?.pointer) return;
  const next = brushPoint(event);
  if (!next) return;
  if (paintBrushSegment(brushStroke.point, next, brushStroke.radius, brushStroke.value)) {
    brushStroke.changed = true;
    queueTrace();
  }
  brushStroke.point = next;
}

function finishPhotoBrush(event) {
  if (event.pointerId !== brushStroke?.pointer) return;
  if (brushStroke.changed) {
    brushHistory.push(brushStroke.before);
    if (brushHistory.length > 20) brushHistory.shift();
  }
  brushStroke = undefined;
  updatePhotoBrush();
}

photoEditor.addEventListener("toggle", updatePhotoBrush);
photoBrushSize.addEventListener("input", () => { photoBrushValue.value = `${photoBrushSize.value} px`; });
brushCanvas.addEventListener("pointerdown", event => {
  if (!imagePixels || brushStroke || event.button !== 0) return;
  const point = brushPoint(event);
  if (!point) return;
  brushStroke = {
    pointer: event.pointerId,
    before: { mask: brushMask.slice(), count: brushEdits },
    point,
    radius: photoBrushSize.valueAsNumber / 2,
    value: photoBrushMode.value === "erase" ? 1 : 0,
    changed: false,
  };
  brushCanvas.setPointerCapture(event.pointerId);
  movePhotoBrush(event);
});
brushCanvas.addEventListener("pointermove", movePhotoBrush);
for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) {
  brushCanvas.addEventListener(event, finishPhotoBrush);
}
undoPhotoBrush.addEventListener("click", () => {
  if (brushStroke || !brushHistory.length) return;
  const previous = brushHistory.pop();
  brushMask = previous.mask;
  brushEdits = previous.count;
  queueTrace();
});
resetPhotoBrush.addEventListener("click", () => {
  if (brushStroke || !brushEdits) return;
  brushHistory.push({ mask: brushMask.slice(), count: brushEdits });
  if (brushHistory.length > 20) brushHistory.shift();
  brushMask.fill(0);
  brushEdits = 0;
  queueTrace();
});

function photoPngCanvas(cutout) {
  const { x, y, width, height } = cropRect;
  const resolutionX = photoSourceImage.naturalWidth / source.width;
  const resolutionY = photoSourceImage.naturalHeight / source.height;
  const left = Math.round(x * resolutionX);
  const top = Math.round(y * resolutionY);
  const output = document.createElement("canvas");
  output.width = Math.max(1, Math.round((x + width) * resolutionX) - left);
  output.height = Math.max(1, Math.round((y + height) * resolutionY) - top);
  const context = output.getContext("2d");
  if (!context) throw new Error("The image is too large to export at its original size.");
  if (cutout) {
    paintPhotoCutout();
    context.drawImage(photoSourceImage, left, top, output.width, output.height, 0, 0, output.width, output.height);
    const alpha = brushContext.getImageData(0, 0, width, height);
    // The full-resolution source already supplies its own original transparency.
    for (let i = 3; i < alpha.data.length; i += 4) alpha.data[i] = alpha.data[i] ? 255 : 0;
    const mask = document.createElement("canvas");
    mask.width = width;
    mask.height = height;
    mask.getContext("2d").putImageData(alpha, 0, 0);
    context.globalCompositeOperation = "destination-in";
    context.drawImage(mask, 0, 0, output.width, output.height);
  } else {
    context.scale(output.width / width, output.height / height);
    context.lineWidth = Math.max(1, Math.max(width, height) / 240);
    context.lineJoin = context.lineCap = "round";
    paintOutlinePaths(context, groups);
  }
  return output;
}

async function downloadPhotoPng(cutout) {
  if (!imagePixels) return;
  photoPngStatus.textContent = "Preparing PNG…";
  try {
    const output = photoPngCanvas(cutout);
    const blob = await new Promise(resolve => output.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("The browser could not create a PNG at this size.");
    downloadBlob(blob, cutout ? "photo-cutout.png" : "bezier-trace.png");
    photoPngStatus.textContent = "PNG ready.";
  } catch (error) {
    photoPngStatus.textContent = error.message;
  }
}

photoTracePng.addEventListener("click", () => downloadPhotoPng(false));
photoCutoutPng.addEventListener("click", () => downloadPhotoPng(true));

function drawPreview() {
  updatePhotoBrush();
  photoOriginal.hidden = !imagePixels || !photoCompare.checked;
  canvas.parentElement.classList.toggle("compare-frames", Boolean(imagePixels && photoCompare.checked));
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
  if (photoCompare.checked) {
    photoOriginal.width = canvas.width;
    photoOriginal.height = canvas.height;
    photoOriginalContext.drawImage(source, x, y, width, height, padding, padding, width, height);
  }
  if (photoHyper.mask.checked && photoMask) {
    paintTraceMask(previewContext, photoMask.mask, width, height, photoMask.colors, padding);
    return;
  }
  if (showImage.checked) {
    previewContext.globalAlpha = 0.55;
    previewContext.drawImage(source, x, y, width, height, 0, 0, width, height);
    previewContext.globalAlpha = 1;
  }
  previewContext.lineWidth = Math.max(1, Math.max(width, height) / 240);
  paintOutlinePaths(previewContext, groups);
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
  preparedPixels = prepareTracePixels(imagePixels);
  keyedPhotoPixels = undefined;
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
  copyAll.disabled = copyBackground.disabled = download.disabled = photoSvg.disabled = photoTracePng.disabled = allEquations.length === 0;
  photoCutoutPng.disabled = !imagePixels;
  photoExportSize.hidden = !allEquations.length;
  photoExportSize.textContent = exportSizeText(allEquations.length, allEquations.reduce((bytes, line) => bytes + line.length + 1, 0));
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
  const { width, height } = imagePixels;
  const data = getPhotoKeyedPixels();
  const excluded = photoBrushRegion();
  if (colorMode.checked && !palette) {
    palette = buildPalette(data, colorForeground(data, width, height), paletteSize.valueAsNumber);
    colorLabels = Array.from({ length: palette.colors.length + 1 }, (_, index) => index);
    updateCleanup();
  }
  const hyper = photoHyper.values();
  const { colors, labels } = colorMode.checked
    ? { colors: palette.colors, labels: palette.labels.map(label => colorLabels[label]) }
    : { colors: [null], labels: monochromeLabels(data, width, height, threshold.valueAsNumber, invert.checked, hyper) };
  const tolerance = detail.valueAsNumber;
  const minimumArea = hyper.minimumArea ?? Math.max(4, tolerance ** 2);
  const maximum = Math.max(0, Math.floor(budget.valueAsNumber || 0));
  if (excluded) {
    for (let i = 0; i < labels.length; i++) if (excluded[i]) labels[i] = 0;
  }
  const { contours, mask } = tracePaths(labels, width, height, colors, { ...hyper, minimumArea, excluded });
  photoMask = { mask, colors };
  const fitted = fitCurveBudget(contours, tolerance, maximum);
  const byLabel = colors.map(() => []);
  for (const { index, vertices, closed } of fitted) byLabel[index].push(makeCurves(vertices, closed, hyper.cornerAngle));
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
    status.textContent = "The curve budget is too low for the traced paths.";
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
  photoHyper.setColorMode(colorMode.checked);
  brightnessSettings.hidden = lightAreaSetting.hidden = colorMode.checked;
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(traceImage);
}

fileInput.addEventListener("change", async () => {
  const file = fileInput.files[0];
  if (!file) return;
  const version = ++loadVersion;
  imagePixels = undefined;
  preparedPixels = undefined;
  keyedPhotoPixels = undefined;
  photoSourceImage = undefined;
  brushMask = undefined;
  brushEdits = 0;
  brushStroke = undefined;
  brushHistory.length = 0;
  photoPngStatus.textContent = "";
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

    const scale = Math.min(1, 768 / Math.max(image.naturalWidth, image.naturalHeight));
    source.width = Math.max(1, Math.round(image.naturalWidth * scale));
    source.height = Math.max(1, Math.round(image.naturalHeight * scale));
    sourceContext.imageSmoothingQuality = "high";
    sourceContext.drawImage(image, 0, 0, source.width, source.height);
    photoSourceImage = image;
    brushMask = new Uint8Array(source.width * source.height);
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
photoCompare.addEventListener("change", drawPreview);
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
  downloadText(lines.join("\n") + "\n", "bezier-curves.txt", "text/plain;charset=utf-8");
});

photoSvg.addEventListener("click", () => {
  downloadOutlineSvg(groups, cropRect.width, cropRect.height, "bezier-outline.svg");
});

const viewTabs = [...document.querySelectorAll(".view-tabs [role='tab']")];

const viewTitle = document.querySelector("#view-title");
const viewSubtitle = document.querySelector("#view-subtitle");
const viewHeadings = {
  "photo-tab": {
    title: "Image to Bézier",
    subtitle: "Trace an image and export its outline as Desmos equations.",
  },
  "video-tab": {
    title: "Video to Bézier",
    subtitle: "Turn video frames into Desmos equations.",
  },
};

function selectViewTab(selectedTab) {
  const { title, subtitle } = viewHeadings[selectedTab.id];
  viewTitle.textContent = document.title = title;
  viewSubtitle.textContent = subtitle;
  for (const tab of viewTabs) {
    const active = tab === selectedTab;
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
    document.getElementById(tab.getAttribute("aria-controls")).hidden = !active;
  }
}

viewTabs.forEach((tab, index) => {
  tab.addEventListener("click", () => selectViewTab(tab));
  tab.addEventListener("keydown", event => {
    let nextIndex = index;
    switch (event.key) {
      case "ArrowLeft":
        nextIndex = (index - 1 + viewTabs.length) % viewTabs.length;
        break;
      case "ArrowRight":
        nextIndex = (index + 1) % viewTabs.length;
        break;
      case "Home":
        nextIndex = 0;
        break;
      case "End":
        nextIndex = viewTabs.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const nextTab = viewTabs[nextIndex];
    selectViewTab(nextTab);
    nextTab.focus();
  });
});

const videoPresets = {
  outlines: { fps: 3, resolution: 240, threshold: 120, tolerance: 3, budget: 35, outerOnly: true },
  low: { fps: 3, resolution: 320, threshold: 120, tolerance: 2.5, budget: 50 },
  perfect: { fps: 5, resolution: Infinity, threshold: 160, tolerance: 4.5, budget: 0, minimumArea: 1 },
};

function videoSampleRange(duration, { start, end = duration, fps, budget }) {
  if (!Number.isFinite(start) || start < 0 || start >= duration || !Number.isFinite(end) || end <= start || end > duration + 0.001) {
    throw new Error(`Choose a start and end between 0 and ${duration.toFixed(2)} seconds, with end after start.`);
  }
  if (!Number.isFinite(fps) || fps < 0.5 || fps > 30) {
    throw new Error("Set FPS between 0.5 and 30.");
  }
  if (!Number.isInteger(budget) || budget < 0) {
    throw new Error("Set the curve budget to a whole number, or 0 for unlimited.");
  }
  const boundedEnd = Math.min(end, duration);
  const count = Math.max(1, Math.ceil((boundedEnd - start) * fps - 1e-9));
  return { start, end: boundedEnd, count };
}

function stabilizeVideoPixels(current, previous) {
  if (!previous || previous.length !== current.length) return current;
  const result = new Uint8ClampedArray(current);
  for (let i = 0; i < current.length; i += 4) {
    if (current[i + 3] !== previous[i + 3] || !current[i + 3]) continue;
    if (Math.max(
      Math.abs(current[i] - previous[i]),
      Math.abs(current[i + 1] - previous[i + 1]),
      Math.abs(current[i + 2] - previous[i + 2]),
    ) > 30) continue;
    for (let channel = 0; channel < 3; channel++) {
      result[i + channel] = (current[i + channel] + previous[i + channel]) / 2;
    }
  }
  return result;
}

function labelVideoColors(data, foreground, palette) {
  const nearest = new Uint8Array(4096);
  const labels = new Uint8Array(foreground.length);
  for (let i = 0; i < foreground.length; i++) {
    if (!foreground[i]) continue;
    const [r, g, b] = [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    if (!nearest[key]) {
      let distance = Infinity;
      for (const [index, color] of palette.entries()) {
        const candidate = (r - color[0]) ** 2 + (g - color[1]) ** 2 + (b - color[2]) ** 2;
        if (candidate >= distance) continue;
        nearest[key] = index + 1;
        distance = candidate;
      }
    }
    labels[i] = nearest[key];
  }
  return labels;
}

function traceVideoFrame(pixels, settings, palette, previous) {
  const { width, height } = pixels;
  const filtered = removeBackgroundColor(pixels, settings.background);
  const prepared = prepareTracePixels({ data: filtered, width, height });
  const data = settings.stabilize ? stabilizeVideoPixels(prepared, previous) : prepared;
  const minimumArea = settings.minimumArea ?? Math.max(4, settings.tolerance ** 2);
  const colors = palette || [null];
  const labels = palette
    ? labelVideoColors(data, colorForeground(data, width, height), palette)
    : monochromeLabels(data, width, height, settings.threshold, settings.invert, settings);
  const { contours, mask } = tracePaths(labels, width, height, colors, { ...settings, minimumArea });
  const groups = colors.map(color => ({ color, outlines: [] }));
  for (const { index, vertices, closed } of fitCurveBudget(contours, settings.tolerance, settings.budget)) {
    groups[index].outlines.push(makeCurves(vertices, closed, settings.cornerAngle));
  }
  return { groups, data, mask };
}

function frameCurveCount(groups) {
  return groups.reduce((total, group) => total + group.outlines.reduce((sum, outline) => sum + outline.length, 0), 0);
}

function videoFrameLatex(groups, width, height) {
  return groups.flatMap(({ color, outlines }, index) => {
    if (!outlines.length) return [];
    const graph = groupedCurvesLatex(outlines, width, height);
    return color ? [colorLatex(color, index), graph] : [graph];
  }).join("\n");
}

function videoClipLatex({ frames, width, height }) {
  if (!frames.some(frameCurveCount)) return "";
  const palette = frames[0];
  if (!palette[0]?.color) {
    return videoAnimationLatex(frames.map(([group]) => group.outlines), width, height);
  }
  const lines = ["F=1"];
  palette.forEach(({ color }, index) => {
    const block = videoAnimationLatex(frames.map(groups => groups[index].outlines), width, height);
    if (!block) return;
    lines.push(colorLatex(color, index));
    // Each color has its own coefficient lists but shares the same F slider.
    lines.push(block.split("\n").slice(1).join("\n").replace(/_\{v(\d*)\}/g,
      (_, point) => `_{v${index + 1}p${point}}`));
  });
  return lines.join("\n");
}

function videoAnimationLatex(frames, width, height) {
  const counts = frames.map(outlines => outlines.reduce((total, curves) => total + curves.length, 0));
  const largestFrame = counts.reduce((largest, count) => Math.max(largest, count), 0);
  if (!largestFrame) return "";

  const curves = frames.flat(2).map(curve => graphControlPoints(curve, width, height));
  let offset = 0;
  const offsets = counts.map(count => {
    const previous = offset;
    offset += count;
    return previous;
  });
  const list = values => String.raw`\left[${values.join(",")}\right]`;
  const lines = [
    "F=1",
    `N_{v}=${list(counts)}`,
    `O_{v}=${list(offsets)}`,
    largestFrame === 1 ? `K_{v}=${list([1])}` : String.raw`K_{v}=\left[1\ldots ${largestFrame}\right]`,
    // Select the current frame's coefficient indices before graphing anything.
    String.raw`I_{v}=O_{v}\left[F\right]+K_{v}\left[K_{v}\le N_{v}\left[F\right]\right]`,
  ];
  const component = axis => bezierBasis.map((basis, index) => {
    const name = `${axis.toUpperCase()}_{v${index + 1}}`;
    lines.push(`${name}=${list(curves.map(curve => curve[index][axis]))}`);
    return String.raw`${name}\left[I_{v}\right]\cdot ${basis}`;
  }).join("+");
  lines.push(String.raw`\left(${component("x")},${component("y")}\right)`);
  return lines.join("\n");
}

function waitForVideo(video, eventName, signal) {
  return new Promise((resolve, reject) => {
    function finish(error) {
      clearTimeout(timeout);
      video.removeEventListener(eventName, ready);
      video.removeEventListener("error", failed);
      signal.removeEventListener("abort", aborted);
      if (error) reject(error);
      else resolve();
    }
    const ready = () => finish();
    const failed = () => finish(new Error("This MP4 could not be decoded. Try an MP4 encoded with H.264."));
    const aborted = () => finish(signal.reason);
    const timeout = setTimeout(() => finish(new Error("The video took too long to decode.")), 12000);
    if (signal.aborted) {
      aborted();
      return;
    }
    video.addEventListener(eventName, ready);
    video.addEventListener("error", failed);
    signal.addEventListener("abort", aborted);
  });
}

const videoFile = document.querySelector("#video-file");
const videoDetail = document.querySelector("#video-detail");
const videoCustomSettings = document.querySelector("#video-custom-settings");
const videoHyperDetails = document.querySelector("#video-hyper");
const videoHyper = hyperSettings(videoHyperDetails, refreshVideoPreviews);
const videoOptions = document.querySelector("#video-options");
const videoStart = document.querySelector("#video-start");
const videoEnd = document.querySelector("#video-end");
const videoFps = document.querySelector("#video-fps");
const videoThreshold = document.querySelector("#video-threshold");
const videoSimplification = document.querySelector("#video-simplification");
const videoBudget = document.querySelector("#video-budget");
const videoInvert = document.querySelector("#video-invert");
const videoShowSource = document.querySelector("#video-show-source");
const videoCompare = document.querySelector("#video-compare");
const videoStabilize = document.querySelector("#video-stabilize");
const videoColor = document.querySelector("#video-color");
const videoColors = document.querySelector("#video-colors");
const videoPaletteControl = document.querySelector("#video-palette-control");
const videoCropInputs = ["left", "right", "top", "bottom"].map(edge => document.querySelector(`#video-crop-${edge}`));
const traceVideo = document.querySelector("#trace-video");
const cancelVideo = document.querySelector("#cancel-video");
const videoProgress = document.querySelector("#video-progress");
const videoElapsed = document.querySelector("#video-elapsed");
const videoExportSize = document.querySelector("#video-export-size");
const videoSvg = document.querySelector("#video-svg");
const videoMp4 = document.querySelector("#video-mp4");
const videoMp4Audio = document.querySelector("#video-mp4-audio");
const videoMp4Status = document.querySelector("#video-mp4-status");
const cancelledByUser = Symbol("cancelled by user");
const sampleTime = document.querySelector("#video-sample-time");
const previewSample = document.querySelector("#preview-sample");
const sampleStatus = document.querySelector("#video-sample-status");
const sampleResult = document.querySelector("#video-sample-result");
const sampleCanvas = document.querySelector("#video-sample");
const sampleContext = sampleCanvas.getContext("2d");
const sampleSource = document.querySelector("#video-sample-source");
const videoStatus = document.querySelector("#video-status");
const videoResult = document.querySelector("#video-result");
const videoPreview = document.querySelector("#video-preview");
const videoPreviewContext = videoPreview.getContext("2d");
const playbackSource = document.querySelector("#video-source");
const videoBackground = backgroundControl(document.querySelector("#video-background-controls"), () => {
  if (sampledFrame && !videoJob) sampleStatus.textContent = "Click Preview frame to apply the new background settings.";
});
const frameSlider = document.querySelector("#video-frame");
const framePosition = document.querySelector("#video-position");
const playPreview = document.querySelector("#play-video");
const copyVideoFrame = document.querySelector("#copy-video-frame");
const copyVideoAnimation = document.querySelector("#copy-video-animation");
const videoLatex = document.querySelector("#video-latex");
const videoSourceCanvas = document.createElement("canvas");
const videoSourceContext = videoSourceCanvas.getContext("2d");
let videoJob;
let tracedVideo;
let sampledFrame;
let previewTimer;

function stopVideoPreview() {
  clearInterval(previewTimer);
  previewTimer = undefined;
  playPreview.textContent = "Play preview";
}

function resetVideoResult() {
  stopVideoPreview();
  tracedVideo = undefined;
  videoResult.hidden = true;
  videoExportSize.textContent = "";
  videoLatex.hidden = true;
  videoLatex.value = "";
}

function drawTracedFrame(canvas, context, groups, pixels, width, height, mask) {
  const original = canvas === sampleCanvas ? sampleSource : playbackSource;
  original.hidden = !videoCompare.checked;
  canvas.parentElement.classList.toggle("compare-frames", videoCompare.checked);
  if (videoCompare.checked) {
    original.width = pixels.width + 6;
    original.height = pixels.height + 6;
    original.getContext("2d").putImageData(pixels, 3, 3);
  }
  canvas.width = pixels.width + 6;
  canvas.height = pixels.height + 6;
  context.translate(3, 3);
  if (!videoHyperDetails.hidden && videoHyper.mask.checked && mask) {
    const maskCanvas = videoSourceCanvas;
    maskCanvas.width = width;
    maskCanvas.height = height;
    paintTraceMask(videoSourceContext, mask, width, height, groups.map(group => group.color), 0);
    context.imageSmoothingEnabled = false;
    context.drawImage(maskCanvas, 0, 0, pixels.width, pixels.height);
    return;
  }
  if (videoShowSource.checked) {
    if (videoSourceCanvas.width !== pixels.width || videoSourceCanvas.height !== pixels.height) {
      videoSourceCanvas.width = pixels.width;
      videoSourceCanvas.height = pixels.height;
    }
    videoSourceContext.putImageData(pixels, 0, 0);
    context.globalAlpha = 0.55;
    context.drawImage(videoSourceCanvas, 0, 0);
    context.globalAlpha = 1;
  }
  context.scale(pixels.width / width, pixels.height / height);
  context.lineWidth = Math.max(1, Math.max(width, height) / 240);
  paintOutlinePaths(context, groups);
}

function paintOutlinePaths(context, groups) {
  for (const { color, outlines } of groups) {
    context.beginPath();
    for (const curves of outlines) {
      const [first] = curves[0];
      context.moveTo(first.x, first.y);
      for (const [, a, b, end] of curves) {
        context.bezierCurveTo(a.x, a.y, b.x, b.y, end.x, end.y);
      }
      if (curves[0][0] === curves.at(-1)[3]) context.closePath();
    }
    context.strokeStyle = color ? colorHex(color) : "#006b56";
    context.stroke();
  }
}

function showVideoFrame() {
  if (!tracedVideo) return;
  const { frames, sourceFrames, masks, width, height } = tracedVideo;
  const index = frameSlider.valueAsNumber - 1;
  drawTracedFrame(videoPreview, videoPreviewContext, frames[index], sourceFrames[index], width, height, masks[index]);
  framePosition.value = `${index + 1} / ${frames.length}`;
  copyVideoFrame.disabled = videoSvg.disabled = !frameCurveCount(frames[index]);
}

function updateVideoSettingLabels() {
  document.querySelector("#video-threshold-value").value = videoThreshold.value;
  document.querySelector("#video-simplification-value").value = `${videoSimplification.value} px`;
}

videoDetail.addEventListener("change", () => {
  const preset = videoPresets[videoDetail.value];
  videoCustomSettings.hidden = videoHyperDetails.hidden = Boolean(preset);
  refreshVideoPreviews();
  if (preset) videoFps.value = preset.fps;
  else videoCustomSettings.open = true;
});

videoThreshold.addEventListener("input", updateVideoSettingLabels);
videoSimplification.addEventListener("input", updateVideoSettingLabels);
function refreshVideoPreviews() {
  showVideoFrame();
  if (sampledFrame) {
    const { groups, pixels, width, height, mask } = sampledFrame;
    drawTracedFrame(sampleCanvas, sampleContext, groups, pixels, width, height, mask);
  }
}

videoShowSource.addEventListener("change", refreshVideoPreviews);
videoCompare.addEventListener("change", refreshVideoPreviews);
videoColor.addEventListener("change", () => {
  videoPaletteControl.hidden = !videoColor.checked;
  videoHyper.setColorMode(videoColor.checked);
});
for (const canvas of [sampleCanvas, sampleSource, videoPreview, playbackSource]) {
  canvas.addEventListener("click", event => {
    const pixels = canvas === sampleCanvas || canvas === sampleSource
      ? sampledFrame?.pixels : tracedVideo?.sourceFrames[frameSlider.valueAsNumber - 1];
    videoBackground.pick(event, pixels, 3);
  });
}
cancelVideo.addEventListener("click", () => {
  cancelVideo.disabled = true;
  videoJob?.abort(cancelledByUser);
});
document.querySelector("#reset-video-crop").addEventListener("click", () => {
  videoCropInputs.forEach(input => { input.value = 0; });
});

videoFile.addEventListener("change", () => {
  if (videoJob) videoJob.abort();
  videoJob = undefined;
  resetVideoResult();
  sampledFrame = undefined;
  sampleResult.hidden = true;
  sampleStatus.textContent = "";
  cancelVideo.hidden = videoProgress.hidden = videoElapsed.hidden = true;
  videoOptions.disabled = false;
  traceVideo.disabled = previewSample.disabled = sampleTime.disabled = !videoFile.files.length;
  videoStatus.textContent = traceVideo.disabled ? "Choose an MP4 to get started." : "Ready to trace.";
});

async function runVideoTrace(previewOnly) {
  const status = previewOnly ? sampleStatus : videoStatus;
  const file = videoFile.files[0];
  if (!file || videoJob) return;
  if (file.type !== "video/mp4" && !/\.mp4$/i.test(file.name)) {
    status.textContent = "Choose an MP4 video.";
    return;
  }
  if (!previewOnly) resetVideoResult();
  const timestamp = sampleTime.valueAsNumber;
  const preset = videoPresets[videoDetail.value];
  const tracing = preset
    ? { ...preset, invert: false, crop: [0, 0, 0, 0] }
    : {
      ...videoHyper.values(),
      resolution: 640,
      captureMask: true,
      threshold: videoThreshold.valueAsNumber,
      tolerance: videoSimplification.valueAsNumber,
      budget: videoBudget.valueAsNumber,
      invert: videoInvert.checked,
      crop: videoCropInputs.map(input => input.valueAsNumber),
    };
  const settings = {
    ...tracing,
    background: videoBackground.settings(),
    stabilize: videoStabilize.checked,
    colors: videoColor.checked ? videoColors.valueAsNumber : 0,
    fps: videoFps.valueAsNumber,
    start: videoStart.valueAsNumber,
    end: videoEnd.value === "" && !videoEnd.validity.badInput ? undefined : videoEnd.valueAsNumber,
  };
  if (videoColor.checked && (!Number.isInteger(settings.colors) || settings.colors < 2 || settings.colors > 12)) {
    status.textContent = "Choose between 2 and 12 colors.";
    return;
  }
  const job = new AbortController();
  videoJob = job;
  videoOptions.disabled = traceVideo.disabled = previewSample.disabled = sampleTime.disabled = true;
  status.textContent = "Reading MP4…";
  const startedAt = performance.now();
  if (!previewOnly) {
    cancelVideo.hidden = videoProgress.hidden = videoElapsed.hidden = false;
    cancelVideo.disabled = false;
    videoProgress.removeAttribute("value");
    videoElapsed.value = "0.0 s";
  }
  const video = document.createElement("video");
  video.preload = "auto";
  video.muted = true;
  video.playsInline = true;
  const url = URL.createObjectURL(file);
  try {
    const loaded = waitForVideo(video, "loadeddata", job.signal);
    video.src = url;
    await loaded;
    if (!Number.isFinite(video.duration) || video.duration <= 0 || !video.videoWidth || !video.videoHeight) {
      throw new Error("This file has no readable video frames.");
    }
    let range;
    if (previewOnly) {
      if (!Number.isFinite(timestamp) || timestamp < 0 || timestamp >= video.duration) {
        throw new Error(`Enter a preview time from 0 up to ${video.duration.toFixed(2)} seconds.`);
      }
      if (!Number.isInteger(settings.budget) || settings.budget < 0) {
        throw new Error("Set the curve budget to a whole number, or 0 for unlimited.");
      }
      range = { start: timestamp, count: 1 };
    } else {
      range = videoSampleRange(video.duration, settings);
    }
    const { start, end, count } = range;
    const scale = Math.min(1, settings.resolution / Math.max(video.videoWidth, video.videoHeight));
    const frameCanvas = document.createElement("canvas");
    frameCanvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    frameCanvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const crop = cropBounds(frameCanvas.width, frameCanvas.height, settings.crop);
    if (!crop || settings.crop.some(value => !Number.isInteger(value) || value < 0 || value > 99)) {
      throw new Error("Use whole crop percentages from 0 to 99. Opposite edges must total less than 100%.");
    }
    const { x, y, width, height } = crop;
    const sourceX = x * video.videoWidth / frameCanvas.width;
    const sourceY = y * video.videoHeight / frameCanvas.height;
    const exportWidth = width * video.videoWidth / frameCanvas.width;
    const exportHeight = height * video.videoHeight / frameCanvas.height;
    const context = frameCanvas.getContext("2d", { willReadFrequently: true });
    context.imageSmoothingQuality = "high";
    // Keep the single-frame preview sharp without storing full-size frames for playback.
    const previewLimit = previewOnly ? 768 : 384;
    const thumbnailScale = Math.min(1, previewLimit / Math.max(exportWidth, exportHeight));
    const thumbnail = document.createElement("canvas");
    thumbnail.width = Math.max(1, Math.round(exportWidth * thumbnailScale));
    thumbnail.height = Math.max(1, Math.round(exportHeight * thumbnailScale));
    const thumbnailContext = thumbnail.getContext("2d", { willReadFrequently: true });
    thumbnailContext.imageSmoothingQuality = "high";

    async function seekFrame(time) {
      job.signal.throwIfAborted();
      if (Math.abs(time - video.currentTime) > 0.00001) {
        const seeked = waitForVideo(video, "seeked", job.signal);
        video.currentTime = time;
        await seeked;
      }
    }

    function readThumbnail() {
      thumbnailContext.drawImage(video, sourceX, sourceY, exportWidth, exportHeight,
        0, 0, thumbnail.width, thumbnail.height);
      return thumbnailContext.getImageData(0, 0, thumbnail.width, thumbnail.height);
    }

    const frames = [];
    const sourceFrames = [];
    const masks = [];
    let previous;
    try {
      let palette;
      if (settings.colors) {
        status.textContent = "Choosing a shared color palette…";
        const sampleIds = [...new Set([0, Math.floor(count / 2), count - 1])];
        const paletteData = new Uint8ClampedArray(thumbnail.width * thumbnail.height * 4 * sampleIds.length);
        for (const [index, frame] of sampleIds.entries()) {
          await seekFrame(previewOnly ? start : start + frame / settings.fps);
          const pixels = readThumbnail();
          const cleaned = prepareTracePixels({
            ...pixels, width: pixels.width, height: pixels.height,
            data: removeBackgroundColor(pixels, settings.background),
          });
          const foreground = colorForeground(cleaned, pixels.width, pixels.height);
          for (let pixel = 0; pixel < foreground.length; pixel++) {
            if (!foreground[pixel]) cleaned[pixel * 4 + 3] = 0;
          }
          paletteData.set(cleaned, index * cleaned.length);
        }
        const foreground = new Uint8Array(paletteData.length / 4);
        for (let i = 0; i < foreground.length; i++) foreground[i] = paletteData[i * 4 + 3] >= 128;
        palette = buildPalette(paletteData, foreground, settings.colors).colors;
      }
      if (!previewOnly) {
        videoProgress.max = count;
        videoProgress.value = 0;
      }
      for (let i = 0; i < count; i++) {
        status.textContent = previewOnly ? "Tracing preview…" : `Tracing frame ${i + 1} of ${count}…`;
        await seekFrame(previewOnly ? start : start + i / settings.fps);
        context.drawImage(video, 0, 0, frameCanvas.width, frameCanvas.height);
        const pixels = context.getImageData(x, y, width, height);
        const traced = traceVideoFrame(pixels, settings, palette, previous);
        if (settings.stabilize) previous = traced.data;
        sourceFrames.push(thumbnail.width === width && thumbnail.height === height ? pixels : readThumbnail());
        frames.push(traced.groups);
        if (settings.captureMask) masks.push(traced.mask);
        if (!previewOnly) {
          videoProgress.value = frames.length;
          videoElapsed.value = `${((performance.now() - startedAt) / 1000).toFixed(1)} s`;
          await new Promise(resolve => setTimeout(resolve, 0));
        }
      }
    } catch (error) {
      if (error !== cancelledByUser || !frames.length) throw error;
    }
    if (videoJob !== job) return;
    if (previewOnly) {
      sampledFrame = { groups: frames[0], pixels: sourceFrames[0], width, height, mask: masks[0] };
      drawTracedFrame(sampleCanvas, sampleContext, sampledFrame.groups, sampledFrame.pixels, width, height, sampledFrame.mask);
      sampleResult.hidden = false;
      const curves = frameCurveCount(sampledFrame.groups);
      status.textContent = curves
        ? `Preview at ${timestamp} s · ${curves} ${curves === 1 ? "curve" : "curves"}`
        : `No outlines found at ${timestamp} s. Try a different timestamp or adjust tracing detail.`;
      return;
    }
    const audioEnd = Math.min(end, start + frames.length / settings.fps);
    tracedVideo = { frames, sourceFrames, masks, width, height, exportWidth, exportHeight, fps: settings.fps, file, start, audioEnd };
    frameSlider.max = frames.length;
    frameSlider.value = 1;
    frameSlider.disabled = playPreview.disabled = frames.length < 2;
    const totalCurves = frames.reduce((total, frame) => total + frameCurveCount(frame), 0);
    copyVideoAnimation.disabled = !totalCurves;
    videoExportSize.textContent = exportSizeText(totalCurves, totalCurves * 64 + frames.length * 8);
    videoResult.hidden = false;
    showVideoFrame();
    if (job.signal.reason === cancelledByUser) {
      status.textContent = `Tracing stopped. Kept ${frames.length} of ${count} frames.`;
    } else if (!totalCurves) {
      status.textContent = "No outlines found. Try a different preset or adjust Custom settings.";
    } else {
      status.textContent = `${frames.length} frames at ${settings.fps} fps from ${start.toFixed(2)} to ${end.toFixed(2)} seconds.`;
    }
  } catch (error) {
    if (videoJob === job) {
      status.textContent = error === cancelledByUser ? "Tracing canceled before any frames were completed." : error.message;
    }
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
    if (videoJob === job) {
      videoJob = undefined;
      cancelVideo.hidden = true;
      if (!previewOnly) {
        if (!tracedVideo) videoProgress.hidden = true;
        videoElapsed.value = `${((performance.now() - startedAt) / 1000).toFixed(1)} s`;
      }
      videoOptions.disabled = traceVideo.disabled = previewSample.disabled = sampleTime.disabled = false;
    }
  }
}

traceVideo.addEventListener("click", () => runVideoTrace(false));
previewSample.addEventListener("click", () => runVideoTrace(true));
sampleTime.addEventListener("keydown", event => {
  if (event.key === "Enter") runVideoTrace(true);
});

frameSlider.addEventListener("input", () => {
  stopVideoPreview();
  showVideoFrame();
});

playPreview.addEventListener("click", () => {
  if (previewTimer !== undefined) {
    stopVideoPreview();
    return;
  }
  playPreview.textContent = "Pause preview";
  previewTimer = setInterval(() => {
    frameSlider.value = frameSlider.valueAsNumber % tracedVideo.frames.length + 1;
    showVideoFrame();
  }, 1000 / tracedVideo.fps);
});

async function copyVideoLatex(value, label) {
  if (!value) return;
  videoLatex.hidden = false;
  videoLatex.value = value;
  videoLatex.setAttribute("aria-label", label);
  try {
    await navigator.clipboard.writeText(value);
    videoStatus.textContent = `Copied ${label.toLowerCase()}.`;
  } catch {
    videoLatex.select();
    videoStatus.textContent = "Press Ctrl+C or Command+C to copy the selected LaTeX.";
  }
}

copyVideoFrame.addEventListener("click", () => {
  const { frames, width, height } = tracedVideo;
  copyVideoLatex(videoFrameLatex(frames[frameSlider.valueAsNumber - 1], width, height), "Frame LaTeX");
});

copyVideoAnimation.addEventListener("click", () => {
  copyVideoLatex(videoClipLatex(tracedVideo), "Animation LaTeX");
});

videoSvg.addEventListener("click", () => {
  const { frames, width, height } = tracedVideo;
  const index = frameSlider.valueAsNumber - 1;
  downloadOutlineSvg(frames[index], width, height, `video-frame-${index + 1}.svg`);
});

function drawMp4Frame(context, groups, width, height, sourceWidth, sourceHeight) {
  context.fillStyle = "#fff";
  context.fillRect(0, 0, width, height);
  context.save();
  context.scale(width / sourceWidth, height / sourceHeight);
  context.lineWidth = Math.max(1, Math.max(sourceWidth, sourceHeight) / 240);
  context.lineCap = "round";
  context.lineJoin = "round";
  paintOutlinePaths(context, groups);
  context.restore();
}

let mp4EncoderLoad;

function loadMp4Encoder() {
  if (globalThis.Mediabunny) return Promise.resolve(globalThis.Mediabunny);
  if (!mp4EncoderLoad) {
    mp4EncoderLoad = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "./vendor/mediabunny-1.66.5.min.js";
      const fail = () => {
        script.remove();
        reject(new Error("The MP4 encoder could not load. Make sure the app’s vendor folder is included."));
      };
      script.addEventListener("load", () => {
        if (globalThis.Mediabunny) resolve(globalThis.Mediabunny);
        else fail();
      }, { once: true });
      script.addEventListener("error", fail, { once: true });
      document.head.append(script);
    }).catch(error => {
      mp4EncoderLoad = undefined;
      throw error;
    });
  }
  return mp4EncoderLoad;
}

async function createTracedAudio(encoder, track, start, end) {
  const decoderConfig = await track.getDecoderConfig();
  const codec = await track.getCodec();
  const bitrate = 160000;
  // Keep compatible AAC-LC from the source without decoding or re-encoding it.
  const copyAac = codec === "aac" && decoderConfig?.codec === "mp4a.40.2";
  const exactTrim = !copyAac && decoderConfig && await track.canDecode() &&
    await encoder.canEncodeAudio("aac", {
      numberOfChannels: decoderConfig.numberOfChannels,
      sampleRate: decoderConfig.sampleRate,
      bitrate,
    });

  if (exactTrim) {
    const source = new encoder.AudioSampleSource({ codec: "aac", bitrate });
    return {
      source,
      async write() {
        const sink = new encoder.AudioSampleSink(track);
        const first = await sink.getSample(start);
        const from = first?.timestamp ?? start;
        first?.close();
        let written = 0;
        for await (const sample of sink.samples(from, end)) {
          try {
            const firstFrame = Math.max(0, Math.ceil((start - sample.timestamp) * sample.sampleRate - 1e-6));
            const lastFrame = Math.min(sample.numberOfFrames, Math.floor((end - sample.timestamp) * sample.sampleRate + 1e-6));
            if (lastFrame <= firstFrame) continue;
            const trimmed = sample.trim(firstFrame, lastFrame);
            try {
              trimmed.setTimestamp(Math.max(0, trimmed.timestamp - start));
              await source.add(trimmed);
              written++;
            } finally {
              trimmed.close();
            }
          } finally {
            sample.close();
          }
        }
        return written;
      },
    };
  }

  // AAC can still be copied in browsers that do not provide an AAC encoder.
  if (codec !== "aac" || !decoderConfig) {
    throw new Error("This browser cannot convert the source audio to AAC. Try a browser with AAC encoding support, or turn off Include source audio.");
  }
  const source = new encoder.EncodedAudioPacketSource("aac");
  return {
    source,
    async write() {
      const sink = new encoder.EncodedPacketSink(track);
      const first = await sink.getPacket(start) || await sink.getFirstPacket();
      if (!first) return 0;
      let written = 0;
      for await (const packet of sink.packets(first)) {
        if (packet.timestamp >= end) break;
        if (packet.timestamp + packet.duration <= start) continue;
        const timestamp = Math.max(packet.timestamp, start) - start;
        const duration = Math.min(packet.timestamp + packet.duration, end) - start - timestamp;
        if (duration <= 0) continue;
        await source.add(packet.clone({ timestamp, duration }), written ? undefined : { decoderConfig });
        written++;
      }
      return written;
    },
  };
}

async function exportTracedMp4(clip, includeAudio, onProgress) {
  const encoder = await loadMp4Encoder();
  const { frames, width, height, exportWidth = width, exportHeight = height, fps, start, audioEnd, file } = clip;
  const duration = audioEnd - start;
  if (!frames.length || !(duration > 0)) throw new Error("There are no traced frames to export.");
  const canvas = document.createElement("canvas");
  // Even frame dimensions work with H.264 encoders that require 4:2:0 input.
  const scale = Math.min(1, 1920 / Math.max(exportWidth, exportHeight), 1080 / Math.min(exportWidth, exportHeight));
  canvas.width = Math.max(2, Math.round(exportWidth * scale / 2) * 2);
  canvas.height = Math.max(2, Math.round(exportHeight * scale / 2) * 2);
  const context = canvas.getContext("2d", { alpha: false });
  const bitrate = Math.min(12_000_000, Math.max(750_000, canvas.width * canvas.height * fps * 0.4));
  if (!await encoder.canEncodeVideo("avc", { width: canvas.width, height: canvas.height, frameRate: fps, bitrate })) {
    throw new Error("This browser cannot encode H.264 MP4 at this size. Try a smaller trace or a browser with H.264 encoding support.");
  }

  const target = new encoder.BufferTarget();
  const output = new encoder.Output({ format: new encoder.Mp4OutputFormat({ fastStart: "in-memory" }), target });
  const video = new encoder.CanvasSource(canvas, { codec: "avc", bitrate });
  // Leave frameRate unset on the muxed track so the last frame can be shorter.
  output.addVideoTrack(video);
  const input = includeAudio ? new encoder.Input({ source: new encoder.BlobSource(file), formats: encoder.ALL_FORMATS }) : null;

  try {
    const track = await input?.getPrimaryAudioTrack();
    const audio = track ? await createTracedAudio(encoder, track, start, audioEnd) : null;
    if (audio) output.addAudioTrack(audio.source);
    await output.start();

    const writeVideo = async () => {
      for (const [index, groups] of frames.entries()) {
        const timestamp = index / fps;
        const frameDuration = Math.min(1 / fps, duration - timestamp);
        if (frameDuration <= 0) break;
        drawMp4Frame(context, groups, canvas.width, canvas.height, width, height);
        await video.add(timestamp, frameDuration);
        onProgress(index + 1, frames.length);
      }
      video.close();
    };
    const writeAudio = async () => {
      if (!audio) return 0;
      const written = await audio.write();
      audio.source.close();
      return written;
    };
    const [, audioSamples] = await Promise.all([writeVideo(), writeAudio()]);
    await output.finalize();
    if (!target.buffer?.byteLength) throw new Error("The encoder produced an empty MP4.");
    return {
      blob: new Blob([target.buffer], { type: "video/mp4" }),
      hasAudio: audioSamples > 0,
      dimensions: `${canvas.width} × ${canvas.height}`,
    };
  } catch (error) {
    await output.cancel().catch(() => {});
    throw error;
  } finally {
    input?.dispose();
  }
}

async function verifyExportedMp4(file, duration) {
  const player = document.createElement("video");
  player.preload = "auto";
  player.muted = true;
  const url = URL.createObjectURL(file);
  const job = new AbortController();
  try {
    const loaded = waitForVideo(player, "loadeddata", job.signal);
    player.src = url;
    await loaded;
    if (!player.videoWidth || Math.abs(player.duration - duration) > 0.1) {
      throw new Error("Unexpected video dimensions or duration.");
    }
  } catch {
    throw new Error("The browser could not play the finished MP4. No file was saved.");
  } finally {
    job.abort();
    player.removeAttribute("src");
    player.load();
    URL.revokeObjectURL(url);
  }
}

videoMp4.addEventListener("click", async () => {
  if (!tracedVideo || videoMp4.disabled) return;
  const clip = tracedVideo;
  const includeAudio = videoMp4Audio.checked;
  videoMp4.disabled = videoMp4Audio.disabled = true;
  videoMp4Status.textContent = "Preparing MP4…";
  try {
    const { blob, hasAudio, dimensions } = await exportTracedMp4(clip, includeAudio, (current, total) => {
      videoMp4Status.textContent = `Encoding MP4 · frame ${current} of ${total}`;
    });
    videoMp4Status.textContent = "Checking MP4 playback…";
    await verifyExportedMp4(blob, clip.audioEnd - clip.start);
    downloadBlob(blob, "traced-video-compatible.mp4");
    videoMp4Status.textContent = includeAudio && !hasAudio
      ? `MP4 ready · ${dimensions}. No source audio was found in this selection.`
      : `MP4 ready · ${dimensions}.`;
  } catch (error) {
    videoMp4Status.textContent = error.message;
  } finally {
    videoMp4.disabled = videoMp4Audio.disabled = false;
  }
});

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
    return { target: videoDetail, message: "Choose Custom under Tracing detail to reveal this setting." };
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
      const alias = control.matches("#photo-brush-mode, #photo-brush-size") ? "erase restore draw cutout" : "";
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

for (const panel of document.querySelectorAll("#app > [role='tabpanel']")) initSettingFinder(panel);
