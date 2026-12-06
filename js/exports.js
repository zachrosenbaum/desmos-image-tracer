"use strict";

const traceExports = (() => {
  const { dominantBorderColor, colorHex, frameCurveCount, closedColorShapes } = traceCore;
  const LIST_LIMIT = 10_000;
  // A noncollinear open path retraces its edges so the polygon adds no filled area.
  const LINE_RUN_LIMIT = Math.floor((LIST_LIMIT - 1) / 2);

  const bezierBasis = [String.raw`\left(1-t\right)^{3}`, String.raw`3\left(1-t\right)^{2}t`,
    String.raw`3\left(1-t\right)t^{2}`, "t^{3}"];

  function graphControlPoints(curve, width, height) {
    const scale = 16 / Math.max(width, height);
    return curve.map(point => ({
      x: Number(((point.x - width / 2) * scale).toFixed(5)),
      y: Number(((height / 2 - point.y) * scale).toFixed(5)),
    }));
  }

  const latexList = values => String.raw`\left[${values.join(",")}\right]`;
  const latexPoint = ({ x, y }) => String.raw`\left(${x},${y}\right)`;
  const undefinedPoint = String.raw`\left(\frac{0}{0},\frac{0}{0}\right)`;

  function isStraight([start, a, b, end]) {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const lengthSquared = dx * dx + dy * dy;
    if (!lengthSquared) return false;
    const tolerance = lengthSquared * 1e-7;
    return [a, b].every(point => {
      const x = point.x - start.x;
      const y = point.y - start.y;
      const projection = x * dx + y * dy;
      return Math.abs(x * dy - y * dx) <= tolerance &&
        projection >= -tolerance && projection <= lengthSquared + tolerance;
    });
  }

  function straightPrimitives(runs, width, height) {
    const primitives = [];
    for (const run of runs) {
      for (let start = 0; start < run.length - 1; start += LINE_RUN_LIMIT - 1) {
        const path = graphControlPoints(run.slice(start, start + LINE_RUN_LIMIT), width, height).map(latexPoint);
        primitives.push([...path, ...path.slice(0, -1).reverse()]);
      }
    }
    return primitives;
  }

  function polygonLatex(points) {
    return String.raw`\operatorname{polygon}\left(${points}\right)`;
  }

  function divideCurves(outlines, usePolygons) {
    const curved = [];
    const straight = [];
    for (const outline of outlines) {
      let run;
      for (const curve of outline) {
        const [start, , , end] = curve;
        if (usePolygons && isStraight(curve)) {
          if (!run || run.at(-1) !== start) {
            run = [start];
            straight.push(run);
          }
          run.push(end);
        } else {
          curved.push(curve);
          run = undefined;
        }
      }
    }
    return { curved, straight };
  }

  function mergeFillTriangles(triangles) {
    const directedEdges = new Map();
    const polygons = new Set();
    const edgeKey = (a, b) => a + "," + b;

    function store(polygon, include) {
      polygon.forEach((a, i) => {
        const key = edgeKey(a, polygon[(i + 1) % polygon.length]);
        if (include) directedEdges.set(key, { polygon, i });
        else directedEdges.delete(key);
      });
      if (include) polygons.add(polygon);
      else polygons.delete(polygon);
    }

    for (let start = 0; start < triangles.length; start += 3) {
      let polygon = triangles.slice(start, start + 3);
      for (let i = 0; i < polygon.length; i++) {
        const a = polygon[i], b = polygon[(i + 1) % polygon.length];
        const neighbor = directedEdges.get(edgeKey(b, a));
        if (!neighbor || polygon.length + neighbor.polygon.length > 34) continue;
        const joined = [...polygon.slice(i + 1), ...polygon.slice(0, i + 1)];
        for (let step = 2; step < neighbor.polygon.length; step++) {
          joined.push(neighbor.polygon[(neighbor.i + step) % neighbor.polygon.length]);
        }
        // A second shared edge or a pinch would produce a repeated vertex.
        // Keep the pieces separate in that case so holes stay open.
        if (new Set(joined).size !== joined.length) continue;
        store(neighbor.polygon, false);
        polygon = joined;
        i = -1;
      }
      store(polygon, true);
    }
    return polygons;
  }

  function fillPrimitives(outlines, width, height) {
    const primitives = [];
    const vertices = points => graphControlPoints(points, width, height).map(latexPoint);
    function closed(points) {
      return [...points, points[0]];
    }
    for (const ring of closedColorShapes(outlines)) {
      if (!ring.holes.length && ring.points.length + 3 <= LIST_LIMIT) {
        primitives.push(closed(vertices(ring.points)));
        continue;
      }
      const points = [...ring.points];
      const holes = [];
      for (const hole of ring.holes) {
        holes.push(points.length);
        points.push(...hole.points);
      }
      const triangulate = globalThis.earcut.default;
      const triangles = triangulate(points.flatMap(({ x, y }) => [x, y]), holes);
      const position = vertices(points);
      for (const polygon of mergeFillTriangles(triangles)) {
        primitives.push(closed(polygon.map(index => position[index])));
      }
    }
    return primitives;
  }

  function fillPolygonPoints(primitives) {
    const points = [];
    for (const shape of primitives) points.push(undefinedPoint, ...shape);
    if (points.length) points.push(undefinedPoint);
    return points;
  }

  function outlineLatex(outlines, width, height, usePolygons = false, fillRegions = false) {
    const { curved, straight } = divideCurves(outlines, usePolygons);
    const lines = [];
    if (fillRegions) {
      const filled = fillPrimitives(outlines, width, height);
      for (const block of chunkTrack([filled], shape => shape.length + 1, 1)) {
        lines.push(polygonLatex(latexList(fillPolygonPoints(block.frames[0]))));
      }
    }
    for (let i = 0; i < curved.length; i += LIST_LIMIT) {
      lines.push(groupedCurvesLatex([curved.slice(i, i + LIST_LIMIT)], width, height));
    }
    const paths = straightPrimitives(straight, width, height);
    for (const block of chunkTrack([paths], shape => shape.length + 1, 1)) {
      lines.push(polygonLatex(latexList(fillPolygonPoints(block.frames[0]))));
    }
    return lines;
  }

  function curveLatex(curve, width, height, usePolygons = false) {
    if (usePolygons && isStraight(curve)) return polygonLatex(latexList(fillPolygonPoints(straightPrimitives([[curve[0], curve[3]]], width, height))));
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

  function downloadOutlineSvg(groups, width, height, filename, fillRegions = false) {
    const format = value => Number(value.toFixed(2));
    const point = ({ x, y }) => `${format(x)} ${format(y)}`;
    const path = curves => {
      const commands = curves.map(([, a, b, end]) => `C ${point(a)} ${point(b)} ${point(end)}`);
      if (curves[0][0] === curves.at(-1)[3]) commands.push("Z");
      return [`M ${point(curves[0][0])}`, ...commands].join(" ");
    };
    const paths = fillRegions ? groups.flatMap(({ color, outlines, canFill }) => {
      if (!color || canFill === false) return [];
      const solids = closedColorShapes(outlines);
      if (!solids.length) return [];
      const d = solids.flatMap(ring => [ring.curves, ...ring.holes.map(hole => hole.curves)]).map(path).join(" ");
      return [`<path fill="${colorHex(color)}" fill-rule="evenodd" d="${d}"/>`];
    }) : [];
    for (const { color, outlines } of groups) {
      for (const curves of outlines) paths.push(`<path stroke="${color ? colorHex(color) : "#006B56"}" d="${path(curves)}"/>`);
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 ${width + 4} ${height + 4}" fill="none" stroke-width="1" stroke-linejoin="round">\n${paths.join("\n")}\n</svg>`;
    downloadText(svg, filename, "image/svg+xml;charset=utf-8");
  }

  function exportSizeText(curves, bytes) {
    const size = bytes < 1024 ? `${bytes} B` : bytes < 1048576
      ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
    return `${curves.toLocaleString()} curves · about ${size} of LaTeX`;
  }

  function showExportCheck(output, latex) {
    if (!latex) {
      output.textContent = "Trace something before checking the Desmos export.";
      return;
    }
    const lines = latex.trim().split("\n").length;
    const listPattern = /\\left\[([^\[\]]*)\\right\]/g;
    let lists = 0;
    let largest = 0;
    for (const [, entries] of latex.matchAll(listPattern)) {
      if (!/^(?:-?\d|\\left\()/.test(entries)) continue;
      const range = entries.match(/^1\\ldots (\d+)$/);
      let count = 1;
      let depth = 0;
      if (range) count = Number(range[1]);
      else for (const char of entries) {
        if (char === "(") depth++;
        else if (char === ")") depth--;
        else if (char === "," && depth === 0) count++;
      }
      lists++;
      largest = Math.max(largest, count);
    }
    const size = (new TextEncoder().encode(latex).length / 1024).toFixed(1);
    const warning = lines > 80 || Number(size) > 250
      ? " Large export. Desmos may take longer to load or redraw it." : "";
    output.textContent = `${lines.toLocaleString()} expressions · ${lists.toLocaleString()} lists · ${size} KB${lists ? ` · largest list ${largest.toLocaleString()} items` : ""}.${warning}`;
  }

  function colorLatex(color, index) {
    return String.raw`c_{${index + 1}}=\operatorname{rgb}\left(${color.join(",")}\right)`;
  }

  function videoFrameLatex(groups, width, height, usePolygons = false, fillRegions = false) {
    return groups.flatMap(({ color, outlines, canFill }, index) => {
      if (!outlines.length) return [];
      const graphs = outlineLatex(outlines, width, height, usePolygons, fillRegions && color && canFill !== false);
      return color ? [colorLatex(color, index), ...graphs] : graphs;
    }).join("\n");
  }

  function videoClipLatex({ frames, width, height }, usePolygons = false, fillRegions = false) {
    if (!frames.some(frameCurveCount)) return "";
    const lines = ["F=1"];
    frames[0].forEach(({ color }, index) => {
      const split = frames.map(groups => divideCurves(groups[index].outlines, usePolygons));
      const curved = split.map(frame => frame.curved);
      const straight = split.map(frame => straightPrimitives(frame.straight, width, height));
      const curveBlocks = chunkTrack(curved);
      const polygonBlocks = chunkTrack(straight, shape => shape.length + 1, 1);
      if (!curveBlocks.length && !polygonBlocks.length) return;
      if (color) lines.push(colorLatex(color, index));
      const suffix = color ? `${index + 1}p` : "";
      if (fillRegions && color) {
        const filled = frames.map(groups => groups[index].canFill === false
          ? [] : fillPrimitives(groups[index].outlines, width, height));
        const fillBlocks = chunkTrack(filled, shape => shape.length + 1, 1);
        for (const [blockIndex, block] of fillBlocks.entries()) {
          const key = `f${suffix}${fillBlocks.length > 1 ? `b${blockIndex + 1}` : ""}`;
          lines.push(...videoPolygonTrack(block.frames.map(fillPolygonPoints), key, block.firstFrame));
        }
      }
      for (const [blockIndex, block] of curveBlocks.entries()) {
        const key = `v${suffix}${curveBlocks.length > 1 ? `b${blockIndex + 1}` : ""}`;
        lines.push(...videoCurveTrack(block.frames, width, height, key, block.firstFrame));
      }
      for (const [blockIndex, block] of polygonBlocks.entries()) {
        const key = `s${suffix}${polygonBlocks.length > 1 ? `b${blockIndex + 1}` : ""}`;
        const polygons = block.frames.map(fillPolygonPoints);
        lines.push(...videoPolygonTrack(polygons, key, block.firstFrame));
      }
    });
    return lines.join("\n");
  }

  function chunkTrack(frames, itemSize = 1, frameOverhead = 0) {
    const blocks = [];
    const sizeOf = typeof itemSize === "function" ? itemSize : () => itemSize;
    let block;
    for (const [frameIndex, items] of frames.entries()) {
      for (const item of items) {
        const size = sizeOf(item);
        const frameStarted = block?.frames[frameIndex - block.firstFrame]?.length;
        const required = size + (frameStarted ? 0 : frameOverhead);
        if (!block || block.size + required > LIST_LIMIT || frameIndex - block.firstFrame >= LIST_LIMIT) {
          block = { firstFrame: frameIndex, frames: [], size: 0 };
          blocks.push(block);
        }
        const localIndex = frameIndex - block.firstFrame;
        while (block.frames.length <= localIndex) block.frames.push([]);
        const frame = block.frames[localIndex];
        const overhead = frame.length ? 0 : frameOverhead;
        frame.push(item);
        block.size += size + overhead;
      }
    }
    return blocks;
  }

  function frameIndex(frames, key, firstFrame) {
    const counts = frames.map(frame => frame.length);
    const largest = counts.reduce((maximum, count) => Math.max(maximum, count), 0);
    let offset = 0;
    const offsets = counts.map(count => {
      const previous = offset;
      offset += count;
      return previous;
    });
    const count = `N_{${key}}`;
    const start = `O_{${key}}`;
    const range = `K_{${key}}`;
    const index = `I_{${key}}`;
    // Clamp the lookup and select zero items when F is outside this block.
    const localFrame = firstFrame ? `F-${firstFrame}` : "F";
    const frame = String.raw`\left[\operatorname{max}\left(1,\operatorname{min}\left(${frames.length},${localFrame}\right)\right)\right]`;
    const activeCount = String.raw`\left\{F<${firstFrame + 1}:0,F>${firstFrame + frames.length}:0,${count}${frame}\right\}`;
    return {
      lines: [
        `${count}=${latexList(counts)}`,
        `${start}=${latexList(offsets)}`,
        largest === 1 ? `${range}=${latexList([1])}` : String.raw`${range}=\left[1\ldots ${largest}\right]`,
        String.raw`${index}=${start}${frame}+${range}\left[${range}\le ${activeCount}\right]`,
      ],
      selection: String.raw`\left[${index}\right]`,
    };
  }

  function videoCurveTrack(frames, width, height, key, firstFrame) {
    const { lines, selection } = frameIndex(frames, key, firstFrame);
    const curves = frames.flat().map(curve => graphControlPoints(curve, width, height));
    const component = axis => bezierBasis.map((basis, index) => {
      const name = `${axis.toUpperCase()}_{${key}${index + 1}}`;
      lines.push(`${name}=${latexList(curves.map(curve => curve[index][axis]))}`);
      return String.raw`${name}${selection}\cdot ${basis}`;
    }).join("+");
    lines.push(String.raw`\left(${component("x")},${component("y")}\right)`);
    return lines;
  }

  function videoPolygonTrack(frames, key, firstFrame) {
    const { lines, selection } = frameIndex(frames, key, firstFrame);
    const name = `P_{${key}}`;
    lines.push(`${name}=${latexList(frames.flat())}`);
    lines.push(polygonLatex(name + selection));
    return lines;
  }

  return {
    curveLatex, outlineLatex, backgroundExpressions, downloadText, downloadBlob,
    downloadOutlineSvg, exportSizeText, colorLatex, videoFrameLatex, videoClipLatex, showExportCheck,
  };
})();
