"use strict";

function initPhotosPage() {
  const {
    prepareTracePixels, colorForeground, buildPalette, fitCurveBudget, cropBounds, makeFittedCurves, collectFitErrors,
    removeBackgroundColor, monochromeLabels, tracePaths, paintTraceMask, colorHex, paintOutlinePaths, simplifyContour,
  } = traceCore;
  const {
    curveLatex, outlineLatex, backgroundExpressions, downloadText, downloadBlob,
    downloadOutlineSvg, exportSizeText, colorLatex,
  } = traceExports;
  const { backgroundControl, hyperSettings } = traceSettings;

  const fileInput = document.querySelector("#image");
  const removePhoto = document.querySelector("#remove-photo");
  const removePhotoSource = document.querySelector("#remove-photo-source");
  const sourcePicker = initSourcePicker(fileInput, false, removePhotoSource);
  const prepNote = document.querySelector("#photo-prep-note");
  const threshold = document.querySelector("#threshold");
  const brightnessSettings = document.querySelector("#brightness-settings");
  const detail = document.querySelector("#detail");
  const budget = document.querySelector("#budget");
  const invert = document.querySelector("#invert");
  const lightAreaSetting = document.querySelector("#light-area-setting");
  const fillRegions = document.querySelector("#photo-fill-regions");
  const fillControl = document.querySelector("#photo-fill-control");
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
  const polygonLines = document.querySelector("#photo-polygon-lines");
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
  const photoRegionDetail = document.querySelector("#photo-region-detail");
  const clearPhotoRegions = document.querySelector("#clear-photo-regions");
  const refreshDesmosSummary = initDesmosSummary("photo-desmos-summary", () =>
    groups.length ? fullOutlineExpressions().join("\n") : "");
  const photoBrushValue = document.querySelector("#photo-brush-value");
  const undoPhotoBrush = document.querySelector("#undo-photo-brush");
  const resetPhotoBrush = document.querySelector("#reset-photo-brush");
  const brushCanvas = document.querySelector("#photo-brush-canvas");
  const brushContext = brushCanvas.getContext("2d", { willReadFrequently: true });
  const photoExportSize = document.querySelector("#photo-export-size");
  const photoExportPanel = photoExportSize.closest(".export");
  const latex = document.querySelector("#latex");
  const copyStatus = document.querySelector("#copy-status");
  const source = document.createElement("canvas");
  const sourceContext = source.getContext("2d", { willReadFrequently: true });
  const previewContext = canvas.getContext("2d");

  let imagePixels;
  let preparedPixels;
  let photoSourceImage;
  let photoPreparation;
  let activePhotoFile;
  let regions = [];
  let pendingPalette;
  let keyedPhotoPixels;
  let brushMask;
  let brushEdits = 0;
  let brushStroke;
  const brushHistory = [];
  let cropRect;
  let palette;
  let colorLabels = [];
  let groups = [];
  let fitErrors = [];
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

  function saveEdit() {
    brushHistory.push({ mask: brushMask.slice(), count: brushEdits, regions: [...regions] });
    if (brushHistory.length > 20) brushHistory.shift();
  }

  function undoPhotoEdit() {
    if (brushStroke || !brushHistory.length) return false;
    const previous = brushHistory.pop();
    brushMask = previous.mask;
    brushEdits = previous.count;
    regions = previous.regions;
    queueTrace();
    return true;
  }

  function boxBetween(start, end, mode, detail) {
    return {
      mode, detail,
      x: Math.min(start.x, end.x) + cropRect.x,
      y: Math.min(start.y, end.y) + cropRect.y,
      width: Math.abs(end.x - start.x),
      height: Math.abs(end.y - start.y),
    };
  }

  function paintRegionGuides() {
    const draft = brushStroke?.region ? boxBetween(brushStroke.start, brushStroke.point, brushStroke.mode, brushStroke.detail) : null;
    for (const box of draft ? [...regions, draft] : regions) {
      brushContext.strokeStyle = box.mode === "remove-region" ? "#b32d35" : "#087a65";
      brushContext.lineWidth = 2;
      brushContext.strokeRect(box.x - cropRect.x, box.y - cropRect.y, box.width, box.height);
    }
  }

  function localRegionBoxes() {
    return regions.map(box => ({ ...box, x: box.x - cropRect.x, y: box.y - cropRect.y }));
  }

  function inRegion(point, box) {
    return point.x >= box.x && point.y >= box.y &&
      point.x <= box.x + box.width && point.y <= box.y + box.height;
  }

  function simplifyRegions(points, boxes, closed) {
    for (const box of boxes) {
      const result = [];
      let run = [];
      function flush() {
        if (run.length) result.push(...(run.length > 2 ? simplifyContour(run, box.detail, false) : run));
        run = [];
      }
      for (const point of points) {
        if (inRegion(point, box)) run.push(point);
        else {
          flush();
          result.push(point);
        }
      }
      flush();
      if (result.length >= (closed ? 3 : 2)) points = result;
    }
    return points;
  }

  function omitRegionCurves(curves, boxes) {
    if (!boxes.length) return [curves];
    const paths = [];
    let run = [];
    for (const curve of curves) {
      const [a, b, c, d] = curve;
      const middle = { x: (a.x + 3 * b.x + 3 * c.x + d.x) / 8, y: (a.y + 3 * b.y + 3 * c.y + d.y) / 8 };
      if (boxes.some(box => inRegion(middle, box))) {
        if (run.length) paths.push(run);
        run = [];
      } else {
        run.push(curve);
      }
    }
    if (run.length) paths.push(run);
    return paths;
  }

  function restoreRegions(saved) {
    if (!Array.isArray(saved)) return [];
    return saved.filter(box => box && ["simplify-region", "remove-region"].includes(box.mode) &&
      ["x", "y", "width", "height", "detail"].every(key => Number.isFinite(box[key])) &&
      box.width > 0 && box.height > 0 && box.detail >= 1 && box.detail <= 20);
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
    clearPhotoRegions.disabled = !regions.length || Boolean(brushStroke);
    if (imagePixels && photoEditor.open) {
      paintPhotoCutout();
      paintRegionGuides();
    }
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
    if (brushStroke.region) {
      brushStroke.point = next;
      updatePhotoBrush();
      return;
    }
    if (paintBrushSegment(brushStroke.point, next, brushStroke.radius, brushStroke.value)) {
      brushStroke.changed = true;
      queueTrace();
    }
    brushStroke.point = next;
  }

  function finishPhotoBrush(event) {
    if (event.pointerId !== brushStroke?.pointer) return;
    if (brushStroke.region && event.type === "pointerup") {
      const box = boxBetween(brushStroke.start, brushStroke.point, brushStroke.mode, brushStroke.detail);
      if (box.width >= 2 && box.height >= 2) {
        regions.push(box);
        brushStroke.changed = true;
        queueTrace();
      }
    }
    if (brushStroke.changed) {
      brushHistory.push(brushStroke.before);
      if (brushHistory.length > 20) brushHistory.shift();
    }
    brushStroke = undefined;
    updatePhotoBrush();
  }

  function showPhotoEditorMode() {
    document.querySelector("#photo-brush-size-setting").hidden = photoBrushMode.value.endsWith("-region");
    document.querySelector("#photo-region-detail-setting").hidden = photoBrushMode.value !== "simplify-region";
  }

  photoBrushMode.addEventListener("change", showPhotoEditorMode);
  photoEditor.addEventListener("toggle", updatePhotoBrush);
  photoBrushSize.addEventListener("input", () => { photoBrushValue.value = `${photoBrushSize.value} px`; });
  brushCanvas.addEventListener("pointerdown", event => {
    if (!imagePixels || brushStroke || event.button !== 0) return;
    const point = brushPoint(event);
    if (!point) return;
    brushStroke = {
      pointer: event.pointerId,
      before: { mask: brushMask.slice(), count: brushEdits, regions: [...regions] },
      region: photoBrushMode.value.endsWith("-region"),
      mode: photoBrushMode.value,
      detail: Math.min(20, Math.max(1, photoRegionDetail.valueAsNumber || 5)),
      start: point,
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
  undoPhotoBrush.addEventListener("click", undoPhotoEdit);
  document.addEventListener("keydown", event => {
    if (document.querySelector("#photo-panel").hidden || !(event.ctrlKey || event.metaKey) ||
      event.shiftKey || event.altKey || event.key.toLowerCase() !== "z" ||
      event.target.closest?.("input, textarea, select, [contenteditable=true]")) return;
    if (undoPhotoEdit()) event.preventDefault();
  });
  clearPhotoRegions.addEventListener("click", () => {
    if (brushStroke || !regions.length) return;
    saveEdit();
    regions = [];
    queueTrace();
  });
  resetPhotoBrush.addEventListener("click", () => {
    if (brushStroke || !brushEdits) return;
    saveEdit();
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
      if (photoPreparation) {
        const nativePixels = context.getImageData(0, 0, output.width, output.height);
        context.putImageData(tracePrep.apply(nativePixels, photoPreparation), 0, 0);
      }
      const alpha = brushContext.getImageData(0, 0, width, height);
      if (photoEditor.open) paintRegionGuides();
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
      paintOutlinePaths(context, groups, fillRegions.checked);
    }
    return output;
  }

  async function downloadPhotoPng(cutout) {
    if (!imagePixels) return;
    const version = loadVersion;
    photoPngStatus.textContent = "Preparing PNG…";
    try {
      const output = photoPngCanvas(cutout);
      const blob = await new Promise(resolve => output.toBlob(resolve, "image/png"));
      if (version !== loadVersion) return;
      if (!blob) throw new Error("The browser could not create a PNG at this size.");
      downloadBlob(blob, cutout ? "photo-cutout.png" : "bezier-trace.png");
      photoPngStatus.textContent = "PNG ready.";
    } catch (error) {
      if (version === loadVersion) photoPngStatus.textContent = error.message;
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
    tracePanels.get(canvas)?.update({ groups, errors: fitErrors, width, height, polygons: polygonLines.checked });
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
    if (showImage.checked && !photoCompare.checked) {
      previewContext.globalAlpha = 0.55;
      previewContext.drawImage(source, x, y, width, height, 0, 0, width, height);
      previewContext.globalAlpha = 1;
    }
    previewContext.lineWidth = Math.max(1, Math.max(width, height) / 240);
    paintOutlinePaths(previewContext, groups, fillRegions.checked, previewInk());
  }

  function updateSelectedCurve() {
    const equation = equations[curveNumber.valueAsNumber - 1] || "";
    latex.classList.remove("clipboard-fallback");
    latex.value = equation;
    latex.setAttribute("aria-label", "LaTeX for the selected curve");
    copyCurve.disabled = !equation;
    copyStatus.textContent = "";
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
    photoExportPanel.hidden = !imagePixels;
    refreshDesmosSummary();
    if (cropRect) {
      const { width, height } = cropRect;
      for (const group of groups) {
        group.equations = group.outlines.flatMap(curves => curves.map(curve => curveLatex(curve, width, height, polygonLines.checked)));
      }
    }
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
      if (pendingPalette && JSON.stringify(palette.colors) === JSON.stringify(pendingPalette.colors) &&
        Array.isArray(pendingPalette.labels) && pendingPalette.labels.length === colorLabels.length &&
        pendingPalette.labels.every(label => Number.isInteger(label) && label >= 0 && label < colorLabels.length)) {
        colorLabels = pendingPalette.labels;
      }
      pendingPalette = undefined;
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
    const { contours, mask } = tracePaths(labels, width, height, colors, {
      ...hyper, minimumArea, excluded, data, threshold: threshold.valueAsNumber, invert: invert.checked,
    });
    photoMask = { mask, colors };
    const boxes = localRegionBoxes();
    const simplification = boxes.filter(box => box.mode === "simplify-region");
    const removal = boxes.filter(box => box.mode === "remove-region");
    const paths = simplification.length
      ? contours.map(contour => {
        if (contour.parts) {
          const parts = contour.parts.map(part => part.shared ? part
            : { ...part, samples: simplifyRegions(part.samples, simplification, false) });
          return { ...contour, parts };
        }
        return { ...contour, points: simplifyRegions(contour.points, simplification, contour.closed !== false) };
      }) : contours;
    const fitted = fitCurveBudget(paths, tolerance, maximum);
    const byLabel = colors.map(() => []);
    const curvePaths = new Map();
    for (const contour of fitted) {
      const curves = makeFittedCurves(contour, hyper.cornerAngle);
      curvePaths.set(contour, curves);
      byLabel[contour.index].push(...omitRegionCurves(curves, removal));
    }
    groups = colors.map((color, index) => ({ color, outlines: byLabel[index], canFill: !hyper.centerline }))
      .filter(group => group.outlines.length);
    fitErrors = collectFitErrors(fitted, paths, contour => curvePaths.get(contour));
    drawPreview();
    updateExport();
    const count = fitted.length;
    const budgetSummary = maximum ? ` / ${maximum} budget` : "";
    const omitted = contours.length - count;
    if (allEquations.length) {
      status.textContent = `${count} ${count === 1 ? "contour" : "contours"} · ${allEquations.length} ${allEquations.length === 1 ? "curve" : "curves"}${budgetSummary}${omitted ? ` · ${omitted} omitted` : ""}`;
    } else if (removal.length && fitted.length) {
      status.textContent = "Region cleanup hid every curve. Undo an edit or clear the regions to restore them.";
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
    fillControl.hidden = !colorMode.checked;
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
    if (!await project.reopen(file) && fileInput.files[0] === file) await loadPhoto(file);
  });

  function resetPhotoSource(file, preparation) {
    loadVersion++;
    cancelAnimationFrame(frame);
    activePhotoFile = file;
    photoPreparation = preparation;
    prepNote.hidden = !preparation;
    removePhoto.hidden = !file;
    sourcePicker.show(file);
    pendingPalette = undefined;
    regions = [];
    imagePixels = undefined;
    cropRect = undefined;
    photoMask = undefined;
    project.refresh();
    preparedPixels = undefined;
    keyedPhotoPixels = undefined;
    photoSourceImage = undefined;
    brushMask = undefined;
    brushEdits = 0;
    brushStroke = undefined;
    brushHistory.length = 0;
    photoPngStatus.textContent = copyStatus.textContent = "";
    palette = undefined;
    colorLabels = [];
    cropInputs.forEach(input => { input.value = 0; });
    for (const bitmap of [source, canvas, photoOriginal, brushCanvas]) {
      bitmap.width = bitmap.height = 1;
    }
    cleanup.hidden = true;
    crop.disabled = true;
    cropStatus.textContent = "";
    groups = [];
    fitErrors = [];
    drawPreview();
    updateExport();
  }

  function clearPhoto() {
    fileInput.value = "";
    resetPhotoSource(undefined, undefined);
    project.clear();
    photoEditor.open = false;
    status.textContent = "Choose an image to get started.";
    fileInput.closest(".sidebar-section").open = true;
    fileInput.focus();
  }
  removePhoto.addEventListener("click", clearPhoto);
  removePhotoSource.addEventListener("click", clearPhoto);

  async function loadPhoto(file, preparation = null) {
    if (!file) return;
    resetPhotoSource(file, preparation);
    const version = loadVersion;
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
      if (preparation) {
        const pixels = sourceContext.getImageData(0, 0, source.width, source.height);
        sourceContext.putImageData(tracePrep.apply(pixels, preparation), 0, 0);
      }
      photoSourceImage = image;
      brushMask = new Uint8Array(source.width * source.height);
      crop.disabled = false;
      applyCrop();
      project.refresh();
    } catch {
      if (version === loadVersion) status.textContent = "Could not read this image. Try a PNG, JPEG, or WebP.";
    } finally {
      URL.revokeObjectURL(url);
    }
  }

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
  document.addEventListener("trace-theme-change", drawPreview);
  photoCompare.addEventListener("change", drawPreview);
  curveNumber.addEventListener("input", updateSelectedCurve);

  async function copyEquations(value, label, message) {
    const version = loadVersion;
    latex.classList.remove("clipboard-fallback");
    try {
      await navigator.clipboard.writeText(value);
      if (version === loadVersion) copyStatus.textContent = message;
    } catch {
      if (version !== loadVersion) return;
      latex.value = value;
      latex.setAttribute("aria-label", label);
      latex.classList.add("clipboard-fallback");
      latex.focus();
      latex.select();
      copyStatus.textContent = "Press Ctrl+C or Command+C to copy the selected LaTeX.";
    }
  }

  copyCurve.addEventListener("click", () => {
    updateSelectedCurve();
    copyEquations(latex.value, "LaTeX for the selected curve", "Copied curve.");
  });

  function exportOutline(outlines, filled = false) {
    return outlineLatex(outlines, cropRect.width, cropRect.height, polygonLines.checked, filled);
  }

  function exportColorOutline(group) {
    return exportOutline(group.outlines, fillRegions.checked && group.canFill !== false);
  }

  function colorExpressions() {
    return groups.flatMap((group, index) => [colorLatex(group.color, index), ...exportColorOutline(group)]);
  }

  function fullOutlineExpressions() {
    return fillRegions.checked && groups.some(group => group.color)
      ? colorExpressions()
      : exportOutline(groups.flatMap(group => group.outlines));
  }

  fillRegions.addEventListener("change", () => {
    drawPreview();
    refreshDesmosSummary();
  });
  polygonLines.addEventListener("change", () => {
    updateExport();
    drawPreview();
  });

  copyAll.addEventListener("click", () => {
    const expressions = fullOutlineExpressions();
    copyEquations(expressions.join("\n"), "LaTeX for the full outline", `Copied ${expressions.length} Desmos ${expressions.length === 1 ? "expression" : "expressions"}.`);
  });

  copyBackground.addEventListener("click", () => {
    copyEquations(backgroundExpressions(imagePixels).join("\n"), "LaTeX for the background", "Copied the background color and polygon.");
  });

  copyColor.addEventListener("click", () => {
    const group = groups[Number(exportColor.value)];
    const expressions = exportColorOutline(group);
    copyEquations(expressions.join("\n"), "LaTeX for the selected color", "Copied the selected color.");
  });

  copyColors.addEventListener("click", () => {
    const colorLines = colorExpressions();
    const lines = [...backgroundExpressions(imagePixels), ...colorLines];
    copyEquations(lines.join("\n"), "LaTeX for the background and all colors", `Copied the background and ${groups.length} color groups.`);
  });

  download.addEventListener("click", () => {
    const expressions = polygonLines.checked || fillRegions.checked
      ? fullOutlineExpressions()
      : allEquations;
    const lines = [...backgroundExpressions(imagePixels), ...expressions];
    downloadText(lines.join("\n") + "\n", "bezier-curves.txt", "text/plain;charset=utf-8");
  });

  photoSvg.addEventListener("click", () => {
    downloadOutlineSvg(groups, cropRect.width, cropRect.height, "bezier-outline.svg", fillRegions.checked);
  });

  const project = traceProjects.connect({
    panel: document.querySelector("#photo-panel"), kind: "photo",
    getSource: () => imagePixels && activePhotoFile,
    getExtra: () => ({
      preparation: photoPreparation, brush: traceProjects.serializeMask(brushMask), regions,
      palette: palette ? { colors: palette.colors, labels: colorLabels } : null,
    }),
    async restore(file, saved) {
      tracePrep.setInputFile(fileInput, file);
      await loadPhoto(file, traceProjects.preparation(saved.extra?.preparation));
      if (activePhotoFile !== file) return;
      if (!imagePixels) throw new Error("Could not reopen the original image.");
      traceProjects.applySettings(document.querySelector("#photo-panel"), saved.settings);
      brushEdits = traceProjects.restoreMask(brushMask, saved.extra?.brush);
      regions = restoreRegions(saved.extra?.regions);
      pendingPalette = saved.extra?.palette;
      applyCrop();
    },
  });

  return function usePreparedPhoto(file, preparation) {
    tracePrep.setInputFile(fileInput, file);
    return loadPhoto(file, preparation);
  };
}
