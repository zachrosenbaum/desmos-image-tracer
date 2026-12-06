"use strict";

function initVideoPage() {
  const {
    prepareTracePixels, colorForeground, buildPalette, cropBounds, removeBackgroundColor,
    paintTraceMask, traceVideoFrame, frameCurveCount, paintOutlinePaths,
  } = traceCore;
  const { downloadBlob, downloadOutlineSvg, exportSizeText, videoFrameLatex, videoClipLatex } = traceExports;
  const { backgroundControl, hyperSettings } = traceSettings;
  const { waitForVideo, exportTracedMp4, verifyExportedMp4 } = traceMp4;

  const videoPresets = {
    outlines: { fps: 3, resolution: 240, threshold: 120, tolerance: 3, budget: 200, outerOnly: true },
    low: { fps: 5, resolution: 320, threshold: 120, tolerance: 2.5, budget: 400 },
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

  const videoFile = document.querySelector("#video-file");
  const removeVideo = document.querySelector("#remove-video");
  const removeVideoSource = document.querySelector("#remove-video-source");
  const sourcePicker = initSourcePicker(videoFile, true, removeVideoSource);
  const prepNote = document.querySelector("#video-prep-note");
  const videoDetail = document.querySelector("#video-detail");
  const performanceWarning = document.querySelector("#video-performance-warning");
  document.querySelector("#dismiss-video-warning").addEventListener("click", () => {
    performanceWarning.hidden = true;
    videoFile.closest(".source-dropzone").querySelector(".source-choose").focus({ preventScroll: true });
  });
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
  const fillRegions = document.querySelector("#video-fill-regions");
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
  const clipTimeline = initVideoTimeline(document.querySelector("#video-trim-timeline"),
    { start: videoStart, end: videoEnd, sample: sampleTime }, async () => {
      if (await runVideoTrace(true)) {
        const heading = document.querySelector("#video-preview-heading");
        heading.focus({ preventScroll: true });
        heading.closest("section").scrollIntoView({ block: "start" });
      }
    });
  const sampleCanvas = document.querySelector("#video-sample");
  const sampleContext = sampleCanvas.getContext("2d");
  const sampleSource = document.querySelector("#video-sample-source");
  const videoStatus = document.querySelector("#video-status");
  const videoCopyStatus = document.querySelector("#video-copy-status");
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
  const polygonLines = document.querySelector("#video-polygon-lines");
  const flickerPanel = document.querySelector("#video-flicker");
  const flickerMarks = document.querySelector("#video-flicker-marks");
  const flickerOptions = flickerPanel.querySelector("select");
  const refreshDesmosSummary = initDesmosSummary("video-desmos-summary", () =>
    tracedVideo ? videoClipLatex(tracedVideo, polygonLines.checked, fillRegions.checked) : "",
  () => tracedVideo ? " Heaviest frame: " + (tracedVideo.peak.index + 1) + " (" + tracedVideo.peak.curves + " curves)." : "");
  const videoLatex = document.querySelector("#video-latex");
  const videoSourceCanvas = document.createElement("canvas");
  const videoSourceContext = videoSourceCanvas.getContext("2d");
  let activeVideoFile;
  let videoPreparation;
  let videoJob;
  let tracedVideo;
  let sampledFrame;
  // Preserve the tracing detail of projects saved with the former export preview feature.
  let simplificationScale = 1;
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
    videoExportSize.textContent = videoCopyStatus.textContent = videoMp4Status.textContent = "";
    videoMp4.disabled = videoMp4Audio.disabled = false;
    refreshDesmosSummary();
    videoLatex.hidden = true;
    videoLatex.value = "";
    showFlickerFlags([]);
  }

  function drawTracedFrame(canvas, context, groups, pixels, width, height, mask, errors) {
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
    tracePanels.get(canvas)?.update({ groups, errors, width, height, polygons: polygonLines.checked,
      onInspect: canvas === videoPreview ? stopVideoPreview : undefined });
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
    if (videoShowSource.checked && !videoCompare.checked) {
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
    paintOutlinePaths(context, groups, fillRegions.checked, previewInk());
  }

  function showVideoFrame() {
    if (!tracedVideo) return;
    const { frames, sourceFrames, masks, errors, width, height } = tracedVideo;
    const index = frameSlider.valueAsNumber - 1;
    drawTracedFrame(videoPreview, videoPreviewContext, frames[index], sourceFrames[index], width, height, masks[index], errors[index]);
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
      const { groups, pixels, width, height, mask, errors } = sampledFrame;
      drawTracedFrame(sampleCanvas, sampleContext, groups, pixels, width, height, mask, errors);
    }
  }

  videoShowSource.addEventListener("change", refreshVideoPreviews);
  document.addEventListener("trace-theme-change", refreshVideoPreviews);
  videoCompare.addEventListener("change", refreshVideoPreviews);
  videoColor.addEventListener("change", () => {
    if (!videoColor.checked && fillRegions.checked) {
      fillRegions.checked = false;
      refreshVideoPreviews();
      refreshDesmosSummary();
    }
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

  videoFile.addEventListener("change", async () => {
    const file = videoFile.files[0];
    if (!await project.reopen(file) && videoFile.files[0] === file) loadVideoSource(file);
  });

  function clearVideo() {
    videoFile.value = "";
    loadVideoSource();
    project.clear();
    videoFile.closest(".sidebar-section").open = true;
    videoFile.focus();
  }
  removeVideo.addEventListener("click", clearVideo);
  removeVideoSource.addEventListener("click", clearVideo);

  function loadVideoSource(file, preparation = null) {
    activeVideoFile = file;
    videoPreparation = preparation;
    simplificationScale = 1;
    removeVideo.hidden = !file;
    sourcePicker.show(file);
    clipTimeline.load(file);
    project.refresh();
    prepNote.hidden = !preparation;
    if (videoJob) videoJob.abort();
    videoJob = undefined;
    resetVideoResult();
    sampledFrame = undefined;
    for (const bitmap of [sampleCanvas, sampleSource, videoPreview, playbackSource, videoSourceCanvas]) {
      bitmap.width = bitmap.height = 1;
    }
    sampleResult.hidden = true;
    sampleStatus.textContent = "";
    cancelVideo.hidden = videoProgress.hidden = videoElapsed.hidden = true;
    videoOptions.disabled = false;
    traceVideo.disabled = previewSample.disabled = sampleTime.disabled = !file;
    videoStatus.textContent = traceVideo.disabled ? "Choose an MP4 to get started." : "Ready to trace.";
  }

  async function runVideoTrace(previewOnly) {
    const status = previewOnly ? sampleStatus : videoStatus;
    const file = activeVideoFile;
    if (!file || videoJob) return;
    const preparation = videoPreparation;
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
      tolerance: Math.min(20, tracing.tolerance * simplificationScale),
      captureFitErrors: true,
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
    clipTimeline.setBusy(true);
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
    let frameWorker;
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
        const pixels = thumbnailContext.getImageData(0, 0, thumbnail.width, thumbnail.height);
        return tracePrep.apply(pixels, preparation);
      }

      const frames = [];
      const sourceFrames = [];
      const masks = [];
      const errors = [];
      let previous;
      frameWorker = createVideoTraceWorker(job.signal);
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
          const pixels = tracePrep.apply(context.getImageData(x, y, width, height), preparation);
          let traced;
          if (frameWorker) {
            try {
              traced = await frameWorker.trace(pixels, settings, palette);
            } catch (error) {
              if (!error?.workerUnavailable) throw error;
              frameWorker.close();
              frameWorker = null;
            }
          }
          if (!traced) {
            traced = traceVideoFrame(pixels, settings, palette, previous);
            if (settings.stabilize) previous = traced.data;
          }
          sourceFrames.push(thumbnail.width === width && thumbnail.height === height ? pixels : readThumbnail());
          frames.push(traced.groups);
          errors.push(traced.errors);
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
        sampledFrame = { groups: frames[0], pixels: sourceFrames[0], width, height, mask: masks[0], errors: errors[0] };
        drawTracedFrame(sampleCanvas, sampleContext, sampledFrame.groups, sampledFrame.pixels, width, height, sampledFrame.mask, sampledFrame.errors);
        sampleResult.hidden = false;
        const curves = frameCurveCount(sampledFrame.groups);
        status.textContent = curves
          ? `Preview at ${timestamp} s · ${curves} ${curves === 1 ? "curve" : "curves"}`
          : `No outlines found at ${timestamp} s. Try a different timestamp or adjust tracing detail.`;
        return true;
      }
      const audioEnd = Math.min(end, start + frames.length / settings.fps);
      const counts = frames.map(frameCurveCount);
      const peak = counts.reduce((best, curves, index) => curves > best.curves ? { curves, index } : best,
        { curves: 0, index: 0 });
      tracedVideo = { frames, sourceFrames, masks, errors, width, height, exportWidth, exportHeight,
        fps: settings.fps, file, start, audioEnd, peak };
      frameSlider.max = frames.length;
      frameSlider.value = 1;
      frameSlider.disabled = playPreview.disabled = frames.length < 2;
      const totalCurves = counts.reduce((total, count) => total + count, 0);
      copyVideoAnimation.disabled = !totalCurves;
      videoExportSize.textContent = exportSizeText(totalCurves, totalCurves * 64 + frames.length * 8);
      videoResult.hidden = false;
      showVideoFrame();
      showFlickerFlags(videoFlickerFlags(frames, width, height));
      refreshDesmosSummary();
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
      frameWorker?.close();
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
        clipTimeline.setBusy(false);
      }
    }
  }

  function showFlickerFlags(flags) {
    const frameCount = tracedVideo?.frames.length ?? 0;
    flickerMarks.replaceChildren();
    flickerOptions.replaceChildren(new Option("Choose a frame", ""));
    flickerPanel.querySelector("[data-flicker-picker]").hidden = !flags.length;
    flickerPanel.querySelector("[data-flicker-status]").textContent = flags.length
      ? flags.length + " possible jumps. Normal motion and cuts can also trigger a marker."
      : "No sudden changes detected between adjacent frames.";
    const markedPositions = new Set();
    for (const { index, difference } of flags) {
      const position = Math.round(150 * index / Math.max(1, frameCount - 1));
      if (!markedPositions.has(position)) {
        markedPositions.add(position);
        const mark = document.createElement("span");
        mark.style.left = (100 * index / Math.max(1, frameCount - 1)) + "%";
        flickerMarks.append(mark);
      }
      flickerOptions.add(new Option("Frame " + (index + 1) + " (" + difference + " curve change)", index + 1));
    }
  }

  flickerOptions.addEventListener("change", () => {
    if (!tracedVideo || !flickerOptions.value) return;
    stopVideoPreview();
    frameSlider.value = flickerOptions.value;
    showVideoFrame();
  });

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
    const clip = tracedVideo;
    videoLatex.hidden = false;
    videoLatex.classList.remove("clipboard-fallback");
    videoLatex.value = value;
    videoLatex.setAttribute("aria-label", label);
    try {
      await navigator.clipboard.writeText(value);
      if (tracedVideo === clip) videoCopyStatus.textContent = `Copied ${label.toLowerCase()}.`;
    } catch {
      if (tracedVideo !== clip) return;
      videoLatex.classList.add("clipboard-fallback");
      videoLatex.focus();
      videoLatex.select();
      videoCopyStatus.textContent = "Press Ctrl+C or Command+C to copy the selected LaTeX.";
    }
  }

  copyVideoFrame.addEventListener("click", () => {
    const { frames, width, height } = tracedVideo;
    copyVideoLatex(videoFrameLatex(frames[frameSlider.valueAsNumber - 1], width, height, polygonLines.checked, fillRegions.checked), "Frame LaTeX");
  });

  fillRegions.addEventListener("change", () => {
    if (fillRegions.checked && !videoColor.checked) {
      videoColor.checked = true;
      videoColor.dispatchEvent(new Event("change", { bubbles: true }));
    }
    refreshVideoPreviews();
    refreshDesmosSummary();
  });
  polygonLines.addEventListener("change", () => {
    refreshVideoPreviews();
    refreshDesmosSummary();
  });

  copyVideoAnimation.addEventListener("click", () => {
    copyVideoLatex(videoClipLatex(tracedVideo, polygonLines.checked, fillRegions.checked), "Animation LaTeX");
  });

  videoSvg.addEventListener("click", () => {
    const { frames, width, height } = tracedVideo;
    const index = frameSlider.valueAsNumber - 1;
    downloadOutlineSvg(frames[index], width, height, `video-frame-${index + 1}.svg`, fillRegions.checked);
  });

  videoMp4.addEventListener("click", async () => {
    if (!tracedVideo || videoMp4.disabled) return;
    const clip = tracedVideo;
    const includeAudio = videoMp4Audio.checked;
    videoMp4.disabled = videoMp4Audio.disabled = true;
    videoMp4Status.textContent = "Preparing MP4…";
    try {
      const { blob, hasAudio, dimensions } = await exportTracedMp4({ ...clip, fillRegions: fillRegions.checked }, includeAudio, (current, total) => {
        if (tracedVideo !== clip) return;
        videoMp4Status.textContent = `Encoding MP4 · frame ${current} of ${total}`;
      });
      if (tracedVideo !== clip) return;
      videoMp4Status.textContent = "Checking MP4 playback…";
      await verifyExportedMp4(blob, clip.audioEnd - clip.start);
      if (tracedVideo !== clip) return;
      downloadBlob(blob, "traced-video-compatible.mp4");
      videoMp4Status.textContent = includeAudio && !hasAudio
        ? `MP4 ready · ${dimensions}. No source audio was found in this selection.`
        : `MP4 ready · ${dimensions}.`;
    } catch (error) {
      if (tracedVideo === clip) videoMp4Status.textContent = error.message;
    } finally {
      if (tracedVideo === clip) videoMp4.disabled = videoMp4Audio.disabled = false;
    }
  });

  const project = traceProjects.connect({
    panel: document.querySelector("#video-panel"), kind: "video",
    getSource: () => activeVideoFile,
    getExtra: () => ({ preparation: videoPreparation, simplificationScale }),
    restore(file, saved) {
      tracePrep.setInputFile(videoFile, file);
      loadVideoSource(file, traceProjects.preparation(saved.extra?.preparation));
      traceProjects.applySettings(document.querySelector("#video-panel"), saved.settings);
      const scale = saved.extra?.simplificationScale;
      simplificationScale = Number.isFinite(scale) ? Math.max(1, Math.min(40, scale)) : 1;
    },
  });

  return function usePreparedVideo(file, preparation, previewTime) {
    tracePrep.setInputFile(videoFile, file);
    loadVideoSource(file, preparation);
    sampleTime.value = previewTime;
    clipTimeline.sync();
  };
}
