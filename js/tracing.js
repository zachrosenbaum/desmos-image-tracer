"use strict";

function createTraceCore() {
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

  function traceContours(labels, width, height, label, shareEdges) {
    const stride = width + 1;
    const outgoing = new Map();
    const edges = [];
    function addEdge(from, to, direction, opposite) {
      const edge = { from, to, direction, opposite, visited: false };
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
        if (y === 0 || labels[pixel - width] !== label) addEdge(top, top + 1, 0, y ? labels[pixel - width] : 0);
        if (x === width - 1 || labels[pixel + 1] !== label) addEdge(top + 1, bottom + 1, 1, x + 1 < width ? labels[pixel + 1] : 0);
        if (y === height - 1 || labels[pixel + width] !== label) addEdge(bottom + 1, bottom, 2, y + 1 < height ? labels[pixel + width] : 0);
        if (x === 0 || labels[pixel - 1] !== label) addEdge(bottom, top, 3, x ? labels[pixel - 1] : 0);
      }
    }

    const contours = [];
    // At a diagonal contact, turn right first to keep the foreground on the right.
    const turns = [1, 0, 3, 2];
    for (const start of edges) {
      if (start.visited) continue;
      const points = [];
      const opposite = shareEdges ? [] : null;
      let edge = start;
      do {
        edge.visited = true;
        opposite?.push(edge.opposite);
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
      contours.push({ points, opposite });
    }
    return contours;
  }

  function partitionColorBoundary(points, refined, opposite, width, height, labels, sharedParts) {
    if (!opposite?.some(Boolean)) return { points: refined };
    const count = points.length;
    const position = i => points[i].y * (width + 1) + points[i].x;
    const splitsAtJunction = i => {
      const { x, y } = points[i];
      if (!x || !y || x === width || y === height) return false;
      const p = y * width + x;
      const a = labels[p - width - 1], b = labels[p - width];
      const c = labels[p - 1], d = labels[p];
      return (a === d && a !== b && a !== c) || (b === c && b !== a && b !== d);
    };
    const cuts = [];
    for (let i = 0; i < count; i++) {
      if (opposite[i] !== opposite[(i + count - 1) % count] || splitsAtJunction(i)) cuts.push(i);
    }
    if (cuts.length < 2) {
      let first = cuts[0] ?? 0;
      if (!cuts.length) {
        for (let i = 1; i < count; i++) if (position(i) < position(first)) first = i;
      }
      let last = (first + 1) % count;
      for (let i = 0; i < count; i++) {
        if (i !== first && position(i) > position(last)) last = i;
      }
      cuts.splice(0, cuts.length, Math.min(first, last), Math.max(first, last));
    }

    const junctions = new Set(cuts);
    const local = refined.map((point, i) => junctions.has(i) || opposite[i] || opposite[(i + count - 1) % count]
      ? points[i] : point);
    const parts = cuts.map((start, index) => {
      const end = cuts[(index + 1) % cuts.length];
      const samples = end > start ? local.slice(start, end + 1) : [...local.slice(start), ...local.slice(0, end + 1)];
      if (!opposite[start]) return { samples };
      const reverse = position(start) > position(end);
      const canonical = reverse ? [...samples].reverse() : samples;
      const key = canonical.map(({ x, y }) => y * (width + 1) + x).join(",");
      if (!sharedParts.has(key)) sharedParts.set(key, { samples: canonical });
      return { samples, shared: sharedParts.get(key), reverse };
    });
    return { points: local, parts };
  }

  function refineContour(points, labels, width, height, label, data, threshold, invert) {
    function level(i) {
      const sign = labels[i] === label ? 1 : -1;
      if (!data) return sign;
      const offset = i * 4;
      const brightness = 0.2126 * data[offset] + 0.7152 * data[offset + 1] + 0.0722 * data[offset + 2];
      const strength = data[offset + 3] / 255 * (invert ? brightness : 255 - brightness);
      const cutoff = Math.max(16, invert ? threshold : 255 - threshold);
      return sign * Math.max(1, Math.abs(strength - cutoff));
    }
    const at = i => points[(i + points.length) % points.length];
    return points.map((point, i) => {
      const { x, y } = point;
      if (!x || !y || x === width || y === height) return point;
      if (points.length >= 7) {
        const before = at(i - 1), after = at(i + 1);
        const turn = (x - before.x) * (after.x - x) + (y - before.y) * (after.y - y);
        const axisRun = (a, b, c) => (a.x === b.x && b.x === c.x) || (a.y === b.y && b.y === c.y);
        if (turn === 0 && axisRun(at(i - 3), before, point) && axisRun(point, after, at(i + 3))) return point;
      }
      const pixel = y * width + x;
      const a = level(pixel - width - 1), b = level(pixel - width);
      const c = level(pixel - 1), d = level(pixel);
      // Move the lattice vertex toward the interpolated zero crossing.
      const gx = (b + d - a - c) / 2;
      const gy = (c + d - a - b) / 2;
      const magnitude = Math.hypot(gx, gy);
      if (magnitude < 1e-8) return point;
      const offset = Math.max(-0.45, Math.min(0.45, -(a + b + c + d) / (4 * magnitude)));
      return { x: x + offset * gx / magnitude, y: y + offset * gy / magnitude };
    });
  }

  function cubicPoint([a, b, c, d], t) {
    const u = 1 - t;
    const w0 = u ** 3, w1 = 3 * u * u * t, w2 = 3 * u * t * t, w3 = t ** 3;
    return { x: w0 * a.x + w1 * b.x + w2 * c.x + w3 * d.x,
      y: w0 * a.y + w1 * b.y + w2 * c.y + w3 * d.y };
  }

  function improveCurve(curve, samples) {
    if (samples.length < 3) return curve;
    const [a, b, c, d] = curve;
    const chord = Math.hypot(d.x - a.x, d.y - a.y);
    if (!chord) return curve;
    if (samples.every(point => distanceToSegmentSquared(point, a, d) < 0.0064)) return [a, a, d, d];

    function direction(start, control, nearby) {
      const target = start.x === control.x && start.y === control.y ? nearby : control;
      const dx = target.x - start.x, dy = target.y - start.y;
      const length = Math.hypot(dx, dy);
      return length ? { x: dx / length, y: dy / length } : { x: 0, y: 0 };
    }
    const step = Math.max(1, Math.min(4, Math.floor(samples.length / 4)));
    const u = direction(a, b, samples[step]), v = direction(d, c, samples.at(-1 - step));
    const distance = [0];
    for (let i = 1; i < samples.length; i++) {
      distance.push(distance[i - 1] + Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y));
    }
    const total = distance.at(-1);
    if (!total) return curve;
    const tAt = i => distance[i] / total;
    let uu = 0, uv = 0, vv = 0, ru = 0, rv = 0;
    for (let i = 1; i < samples.length - 1; i++) {
      const t = tAt(i), p = 1 - t;
      const w1 = 3 * p * p * t, w2 = 3 * p * t * t;
      const base = cubicPoint([a, a, d, d], t);
      const x = samples[i].x - base.x, y = samples[i].y - base.y;
      uu += w1 * w1 * (u.x * u.x + u.y * u.y);
      vv += w2 * w2 * (v.x * v.x + v.y * v.y);
      uv += w1 * w2 * (u.x * v.x + u.y * v.y);
      ru += w1 * (x * u.x + y * u.y);
      rv += w2 * (x * v.x + y * v.y);
    }
    const determinant = uu * vv - uv * uv;
    if (determinant < 1e-8) return curve;
    const left = (ru * vv - rv * uv) / determinant;
    const right = (rv * uu - ru * uv) / determinant;
    if (left < 0 || right < 0 || left > chord || right > chord) return curve;
    const fit = [a, { x: a.x + left * u.x, y: a.y + left * u.y },
      { x: d.x + right * v.x, y: d.y + right * v.y }, d];
    const error = candidate => samples.reduce((sum, point, i) => {
      const expected = cubicPoint(candidate, tAt(i));
      return sum + (point.x - expected.x) ** 2 + (point.y - expected.y) ** 2;
    }, 0);
    return error(fit) < error(curve) ? fit : curve;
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
    function fitAt(precision) {
      const sharedFits = new Map();
      return contours.map(contour => {
        const { points, closed, parts } = contour;
        if (!parts) {
          const vertices = closed === false ? simplifyContour(points, precision, false) : simplifyClosed(points, precision);
          return { ...contour, vertices };
        }
        const fittedParts = parts.map(({ samples, shared, reverse }) => {
          if (shared && sharedFits.has(shared)) return { samples, reverse, fit: sharedFits.get(shared) };
          const source = shared?.samples ?? samples;
          let vertices = simplifyContour(source, precision, false);
          if ((shared || parts.length === 2) && vertices.length === 2) {
            // A closed region with two runs needs at least one bend retained.
            vertices = simplifyContour(source, 0, false);
            if (vertices.length > 3) {
              const [first, last] = [source[0], source.at(-1)];
              const bend = vertices.reduce((best, point) =>
                distanceToSegmentSquared(point, first, last) > distanceToSegmentSquared(best, first, last) ? point : best);
              vertices = [first, bend, last];
            }
          }
          const fit = { source, vertices, curves: new Map() };
          if (shared) sharedFits.set(shared, fit);
          return { samples, reverse, fit };
        });
        const vertices = fittedParts.flatMap(({ reverse, fit }) =>
          (reverse ? [...fit.vertices].reverse() : fit.vertices).slice(0, -1));
        return { ...contour, vertices, fittedParts };
      });
    }
    const segments = item => item.vertices.length - (item.closed === false ? 1 : 0);
    const count = items => items.reduce((total, item) => total + segments(item), 0);
    const initial = fitAt(tolerance);
    if (!maximum || count(initial) <= maximum) return initial;

    // Find the smallest common error allowance that meets the budget. Fit from
    // the original samples each time so earlier approximations do not accumulate.
    let low = tolerance;
    let high = Math.max(tolerance, 0.25);
    let fitted = initial;
    while (high < 32_768 && count(fitted) > maximum) {
      high *= 2;
      fitted = fitAt(high);
    }
    if (count(fitted) <= maximum) {
      for (let i = 0; i < 12 && high - low > 0.05; i++) {
        const precision = (low + high) / 2;
        const candidate = fitAt(precision);
        if (count(candidate) > maximum) low = precision;
        else {
          high = precision;
          fitted = candidate;
        }
      }
      return fitted;
    }

    // If even the shared junctions and minimum rings exceed the budget,
    // retain whole contours, starting with the largest visible regions.
    let remaining = maximum;
    const retained = new Set();
    for (const item of [...fitted].sort((a, b) => b.area - a.area)) {
      if (segments(item) > remaining) continue;
      retained.add(item);
      remaining -= segments(item);
    }
    return fitted.filter(item => retained.has(item));
  }

  function makeFittedCurves({ points, vertices, closed, fittedParts }, cornerAngle) {
    if (!fittedParts) return makeCurves(vertices, closed, cornerAngle, points);
    return fittedParts.flatMap(({ samples, reverse, fit }) => {
      if (!fit.curves.has(cornerAngle)) fit.curves.set(cornerAngle, makeCurves(fit.vertices, false, cornerAngle, fit.source));
      const canonical = fit.curves.get(cornerAngle);
      const ordered = reverse ? [...canonical].reverse().map(curve => [...curve].reverse()) : canonical;
      return ordered.map(([a, b, c, d], i) =>
        [i === 0 ? samples[0] : a, b, c, i === ordered.length - 1 ? samples.at(-1) : d]);
    });
  }

  function collectFitErrors(fitted, contours, getCurves) {
    const errors = [];
    const keepLargest = () => {
      errors.sort((a, b) => b.error - a.error);
      errors.length = Math.min(64, errors.length);
    };
    const retained = new Set();
    const key = point => point.x + "," + point.y;
    function record(point, error) {
      if (error < 0.7) return;
      errors.push({ ...point, error });
      if (errors.length === 192) keepLargest();
    }
    for (const contour of fitted) {
      const points = contour.points;
      retained.add(points);
      const indices = new Map(points.map((point, i) => [key(point), i]));
      for (const curve of getCurves(contour)) {
        const start = indices.get(key(curve[0])), end = indices.get(key(curve[3]));
        const count = (end - start + points.length) % points.length;
        if (!count || !Number.isFinite(count)) continue;
        const polyline = Array.from({ length: 9 }, (_, i) => cubicPoint(curve, i / 8));
        const stride = Math.max(1, Math.floor(count / 24));
        for (let sample = 1; sample < count; sample += stride) {
          const point = points[(start + sample) % points.length];
          let distance = Infinity;
          for (let j = 1; j < polyline.length; j++) {
            distance = Math.min(distance, distanceToSegmentSquared(point, polyline[j - 1], polyline[j]));
          }
          record(point, Math.sqrt(distance));
        }
      }
    }
    for (const contour of contours) {
      if (retained.has(contour.points)) continue;
      const stride = Math.max(1, Math.ceil(contour.points.length / 5));
      for (let i = 0; i < contour.points.length; i += stride) record(contour.points[i], 2.5);
    }
    keepLargest();
    return errors;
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

  function makeCurves(points, closed = true, cornerAngle = 60, sourcePoints = points) {
    const sourceIndices = sourcePoints === points ? null : new Map(sourcePoints.map((point, index) => [point, index]));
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
      const curve = [
        start,
        { x: start.x + tangents[i].x, y: start.y + tangents[i].y },
        { x: end.x - tangents[next].x, y: end.y - tangents[next].y },
        end,
      ];
      if (!sourceIndices) return curve;
      const from = sourceIndices.get(start), to = sourceIndices.get(end);
      const samples = to >= from ? sourcePoints.slice(from, to + 1)
        : [...sourcePoints.slice(from), ...sourcePoints.slice(0, to + 1)];
      return improveCurve(curve, samples);
    });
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
    const sharedParts = new Map();
    const contours = colors.flatMap((_, index) => {
      const label = index + 1;
      if (settings.centerline) {
        const binary = removeSmallComponents(mask.map(value => value === label), width, height, settings.minimumArea);
        const skeleton = thinMask(binary, width, height);
        skeleton.forEach((on, pixel) => { if (on) displayMask[pixel] = label; });
        return skeletonPaths(skeleton, width, height).map(path => ({ ...path, index }));
      }
      return traceContours(mask, width, height, label, colors.length > 1)
        .map(contour => ({ ...contour, area: signedContourArea(contour.points) }))
        .filter(({ area }) => (settings.outerOnly ? area : Math.abs(area)) >= settings.minimumArea)
        .map(({ points, opposite, area }) => {
          const refined = refineContour(points, mask, width, height, label,
            colors[index] || settings.adaptive ? null : settings.data, settings.threshold, settings.invert);
          return {
            ...partitionColorBoundary(points, refined, opposite, width, height, mask, sharedParts),
            area: Math.abs(area), index,
          };
        });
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

  function colorHex(color) {
    return "#" + color.map(value => value.toString(16).padStart(2, "0")).join("").toUpperCase();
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
    const { contours, mask } = tracePaths(labels, width, height, colors, { ...settings, data, minimumArea });
    const groups = colors.map(color => ({ color, outlines: [], canFill: !settings.centerline }));
    const fitted = fitCurveBudget(contours, settings.tolerance, settings.budget);
    const curvesByContour = new Map();
    for (const contour of fitted) {
      const curves = makeFittedCurves(contour, settings.cornerAngle);
      if (settings.captureFitErrors) curvesByContour.set(contour, curves);
      groups[contour.index].outlines.push(curves);
    }
    const errors = settings.captureFitErrors
      ? collectFitErrors(fitted, contours, contour => curvesByContour.get(contour)) : [];
    return { groups, data, mask, errors };
  }

  function frameCurveCount(groups) {
    return groups.reduce((total, group) => total + group.outlines.reduce((sum, outline) => sum + outline.length, 0), 0);
  }

  const shapeCache = new WeakMap();

  function flattenRing(curves) {
    const points = [curves[0][0]];
    function flatten(a, b, c, d, depth) {
      if (depth === 8 || Math.max(distanceToSegmentSquared(b, a, d), distanceToSegmentSquared(c, a, d)) <= 0.1225) {
        points.push(d);
        return;
      }
      const midpoint = (p, q) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
      const ab = midpoint(a, b), bc = midpoint(b, c), cd = midpoint(c, d);
      const abc = midpoint(ab, bc), bcd = midpoint(bc, cd), middle = midpoint(abc, bcd);
      flatten(a, ab, abc, middle, depth + 1);
      flatten(middle, bcd, cd, d, depth + 1);
    }
    for (const [a, b, c, d] of curves) flatten(a, b, c, d, 0);
    points.pop();
    return points;
  }

  function ringContains(points, point) {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const a = points[i], b = points[j];
      if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) {
        inside = !inside;
      }
    }
    return inside;
  }

  function closedColorShapes(outlines) {
    if (shapeCache.has(outlines)) return shapeCache.get(outlines);
    const solids = [], holes = [];
    for (const curves of outlines) {
      if (!curves.length || curves[0][0] !== curves.at(-1)[3]) continue;
      const points = flattenRing(curves);
      const area = signedContourArea(points);
      if (points.length < 3 || Math.abs(area) < 1e-8) continue;
      const ring = { points, curves, area: Math.abs(area), holes: [] };
      if (area > 0) {
        ring.bounds = points.reduce(([left, top, right, bottom], { x, y }) =>
          [Math.min(left, x), Math.min(top, y), Math.max(right, x), Math.max(bottom, y)],
        [Infinity, Infinity, -Infinity, -Infinity]);
        solids.push(ring);
      } else holes.push(ring);
    }
    for (const hole of holes) {
      const point = hole.points[0];
      let parent;
      for (const solid of solids) {
        const [left, top, right, bottom] = solid.bounds;
        if (solid.area <= hole.area || (parent && solid.area >= parent.area) ||
          point.x < left || point.x > right || point.y < top || point.y > bottom) continue;
        if (ringContains(solid.points, point)) parent = solid;
      }
      parent?.holes.push(hole);
    }
    shapeCache.set(outlines, solids);
    return solids;
  }

  function appendOutlinePath(context, curves) {
    const [start] = curves[0];
    context.moveTo(start.x, start.y);
    for (const [, a, b, end] of curves) context.bezierCurveTo(a.x, a.y, b.x, b.y, end.x, end.y);
    if (curves[0][0] === curves.at(-1)[3]) context.closePath();
  }

  function paintOutlinePaths(context, groups, fillRegions = false, strokeColor = "#006b56") {
    if (fillRegions) {
      for (const { color, outlines, canFill } of groups) {
        if (!color || canFill === false) continue;
        context.beginPath();
        for (const ring of closedColorShapes(outlines)) {
          appendOutlinePath(context, ring.curves);
          for (const hole of ring.holes) appendOutlinePath(context, hole.curves);
        }
        context.fillStyle = colorHex(color);
        context.fill("evenodd");
      }
    }
    for (const { color, outlines } of groups) {
      context.beginPath();
      for (const curves of outlines) appendOutlinePath(context, curves);
      context.strokeStyle = color ? colorHex(color) : strokeColor;
      context.stroke();
    }
  }

  return {
    prepareTracePixels, colorForeground, buildPalette, fitCurveBudget, cropBounds, makeCurves, makeFittedCurves, collectFitErrors,
    dominantBorderColor, removeBackgroundColor, monochromeLabels, tracePaths, paintTraceMask,
    colorHex, traceVideoFrame, frameCurveCount, paintOutlinePaths, simplifyContour, closedColorShapes,
  };
}

const traceCore = createTraceCore();
