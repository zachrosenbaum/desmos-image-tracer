"use strict";

const tracePrep = (() => {
  const { prepareTracePixels } = traceCore;
  const { waitForVideo } = traceMp4;
  const defaults = { brightness: 0, contrast: 0, saturation: 100, clean: false, binary: false, threshold: 150 };
  const presets = {
    original: defaults,
    line: { ...defaults, brightness: 10, contrast: 45, saturation: 0, clean: true },
    silhouette: { ...defaults, contrast: 30, saturation: 0, clean: true, binary: true },
    color: { ...defaults, brightness: 4, contrast: 20, saturation: 120, clean: true },
  };
  const sliders = [
    ["brightness", "Brightness", -60, 60, "Lighten faint details or darken pale edges."],
    ["contrast", "Contrast", -50, 90, "Separate light and dark areas."],
    ["saturation", "Saturation", 0, 160, "Use 0 for grayscale or increase it to separate colors."],
    ["threshold", "Black and white cutoff", 0, 255, "Higher values turn more pixels black."],
  ];
  const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

  function apply(pixels, settings) {
    if (!settings || (!settings.brightness && !settings.contrast && settings.saturation === 100 && !settings.clean && !settings.binary)) {
      return pixels;
    }
    const { width, height } = pixels;
    const data = new Uint8ClampedArray(pixels.data);
    const contrast = 1 + settings.contrast / 100;
    const saturation = settings.saturation / 100;
    for (let i = 0; i < data.length; i += 4) {
      if (!data[i + 3]) continue;
      const gray = luma(data[i], data[i + 1], data[i + 2]);
      for (let channel = 0; channel < 3; channel++) {
        const value = gray + (data[i + channel] - gray) * saturation;
        data[i + channel] = (value - 128) * contrast + 128 + settings.brightness;
      }
    }
    const adjusted = settings.clean ? prepareTracePixels({ data, width, height }) : data;
    if (settings.binary) {
      for (let i = 0; i < adjusted.length; i += 4) {
        if (!adjusted[i + 3]) continue;
        const value = luma(adjusted[i], adjusted[i + 1], adjusted[i + 2]) < settings.threshold ? 0 : 255;
        adjusted[i] = adjusted[i + 1] = adjusted[i + 2] = value;
      }
    }
    return new ImageData(adjusted, width, height);
  }

  function setInputFile(input, file) {
    if (typeof DataTransfer !== "function") return;
    const transfer = new DataTransfer();
    transfer.items.add(file);
    input.files = transfer.files;
  }

  function init(panel, isVideo, usePrepared) {
    const media = isVideo ? "video" : "photo";
    const heading = `prep-${media}-heading`;
    const rangeFields = sliders.map(([name, label, min, max, hint]) => `
      <div class="setting-item" data-prep-field="${name}">
        <label for="prep-${media}-${name}">${label} <output for="prep-${media}-${name}"></output></label>
        <input id="prep-${media}-${name}" type="range" data-prep="${name}" min="${min}" max="${max}" value="${defaults[name]}" aria-describedby="prep-${media}-${name}-hint">
        <p id="prep-${media}-${name}-hint" class="hint">${hint}</p>
      </div>`).join("");
    panel.innerHTML = `
      <div class="workspace">
        <section class="panel settings" aria-labelledby="${heading}" tabindex="0">
          <h2 id="${heading}">Prepare a ${media}</h2>
          <div class="upload-field">
            <label for="prep-${media}-file">Source ${media}</label>
            <input id="prep-${media}-file" type="file" accept="${isVideo ? ".mp4,video/mp4" : "image/*"}">
          </div>
          ${isVideo ? `<div class="setting-item">
            <label>Preview time (seconds) <input type="number" data-prep-time min="0" step="any" value="0" disabled></label>
            <button type="button" data-prep-seek disabled>Preview frame</button>
          </div>` : ""}
          <label>Starting point <select data-prep-preset>
            <option value="original">Original</option>
            <option value="line">Line art</option>
            <option value="silhouette">Silhouette</option>
            <option value="color">Color artwork</option>
            <option value="custom" disabled>Custom adjustments</option>
          </select></label>
          ${rangeFields}
          <label class="checkbox"><input type="checkbox" data-prep="clean"> Reduce speckles and sharpen edges</label>
          <label class="checkbox"><input type="checkbox" data-prep="binary"> Convert to black and white</label>
          <div class="tool-actions">
            <button type="button" data-prep-send class="primary" disabled>Use in ${isVideo ? "Video" : "Photos"}</button>
            <button type="button" data-prep-reset>Reset adjustments</button>
          </div>
        </section>
        <div class="stage" role="region" aria-label="Preparation preview" tabindex="0">
          <section class="panel">
            <div class="section-heading">
              <h2>Before and after</h2>
              <p class="status" data-prep-status role="status">Choose a ${media} to get started.</p>
            </div>
            <div class="prep-compare" data-prep-compare hidden>
              <figure><figcaption>Original</figcaption><div class="preview-area"><canvas data-prep-original role="img" aria-label="Original ${media}"></canvas></div></figure>
              <figure><figcaption>Prepared</figcaption><div class="preview-area"><canvas data-prep-result role="img" aria-label="Prepared ${media}"></canvas></div></figure>
            </div>
          </section>
        </div>
      </div>`;

    const fileInput = panel.querySelector('input[type="file"]');
    const sourcePicker = initSourcePicker(fileInput, isVideo);
    const preset = panel.querySelector("[data-prep-preset]");
    const fields = [...panel.querySelectorAll("[data-prep]")];
    const threshold = panel.querySelector('[data-prep-field="threshold"]');
    const time = panel.querySelector("[data-prep-time]");
    const seek = panel.querySelector("[data-prep-seek]");
    const send = panel.querySelector("[data-prep-send]");
    const status = panel.querySelector("[data-prep-status]");
    const original = panel.querySelector("[data-prep-original]");
    const result = panel.querySelector("[data-prep-result]");
    const comparison = panel.querySelector("[data-prep-compare]");
    const sourceContext = original.getContext("2d", { willReadFrequently: true });
    const previewContext = result.getContext("2d");
    let settings = { ...defaults };
    let file;
    let sourcePixels;
    let loadVersion = 0;
    let frameRequest;
    let mediaElement;
    let mediaUrl;
    let mediaRequest;

    function syncFields() {
      for (const field of fields) {
        const value = settings[field.dataset.prep];
        if (field.type === "checkbox") field.checked = value;
        else {
          field.value = value;
          field.labels[0].querySelector("output").value = value;
        }
      }
      threshold.hidden = !settings.binary;
    }

    function redraw() {
      if (!sourcePixels) return;
      previewContext.putImageData(apply(sourcePixels, settings), 0, 0);
    }

    function showFrame(source, width, height) {
      const scale = Math.min(1, 768 / Math.max(width, height));
      original.width = result.width = Math.max(1, Math.round(width * scale));
      original.height = result.height = Math.max(1, Math.round(height * scale));
      sourceContext.imageSmoothingQuality = "high";
      sourceContext.drawImage(source, 0, 0, original.width, original.height);
      sourcePixels = sourceContext.getImageData(0, 0, original.width, original.height);
      comparison.hidden = false;
      send.disabled = false;
      redraw();
    }

    function releaseVideo() {
      mediaRequest?.abort();
      mediaRequest = undefined;
      if (mediaElement) {
        mediaElement.removeAttribute("src");
        mediaElement.load();
        mediaElement = undefined;
      }
      if (mediaUrl) {
        URL.revokeObjectURL(mediaUrl);
        mediaUrl = undefined;
      }
    }

    async function previewVideo() {
      const video = mediaElement;
      if (!video || video.readyState < 1) return;
      const timestamp = time.valueAsNumber;
      if (!Number.isFinite(timestamp) || timestamp < 0 || timestamp >= video.duration) {
        status.textContent = `Enter a time from 0 up to ${video.duration.toFixed(2)} seconds.`;
        return;
      }
      mediaRequest?.abort();
      const request = new AbortController();
      mediaRequest = request;
      status.textContent = "Finding frame…";
      try {
        if (video.seeking || Math.abs(video.currentTime - timestamp) > 0.00001) {
          const ready = waitForVideo(video, "seeked", request.signal);
          if (Math.abs(video.currentTime - timestamp) > 0.00001) video.currentTime = timestamp;
          await ready;
        }
        if (mediaRequest !== request) return;
        showFrame(video, video.videoWidth, video.videoHeight);
        status.textContent = `Frame at ${timestamp} s · clip length ${video.duration.toFixed(2)} s`;
      } catch (error) {
        if (mediaRequest === request && !request.signal.aborted) status.textContent = error.message;
      }
    }

    fileInput.addEventListener("change", async () => {
      const version = ++loadVersion;
      releaseVideo();
      file = fileInput.files[0];
      sourcePicker.show(file);
      sourcePixels = undefined;
      comparison.hidden = send.disabled = true;
      if (isVideo) time.disabled = seek.disabled = true;
      if (!file) {
        status.textContent = `Choose a ${media} to get started.`;
        return;
      }
      status.textContent = `Reading ${media}…`;
      const url = URL.createObjectURL(file);
      try {
        if (isVideo) {
          const video = document.createElement("video");
          const request = new AbortController();
          mediaElement = video;
          mediaRequest = request;
          mediaUrl = url;
          video.preload = "auto";
          video.muted = true;
          const loaded = waitForVideo(video, "loadeddata", request.signal);
          video.src = url;
          await loaded;
          if (version !== loadVersion) return;
          if (!(video.duration > 0) || !Number.isFinite(video.duration) || !video.videoWidth) {
            throw new Error("No readable frames were found in this MP4.");
          }
          time.value = 0;
          time.max = video.duration;
          time.disabled = seek.disabled = false;
          await previewVideo();
        } else {
          const image = new Image();
          image.src = url;
          await image.decode();
          if (version !== loadVersion) return;
          showFrame(image, image.naturalWidth, image.naturalHeight);
          status.textContent = `${image.naturalWidth} × ${image.naturalHeight} px`;
        }
      } catch (error) {
        if (version !== loadVersion) return;
        if (isVideo) releaseVideo();
        status.textContent = isVideo ? error.message : "This image couldn’t be opened. Try a PNG or JPEG.";
      } finally {
        if (!isVideo) URL.revokeObjectURL(url);
      }
    });

    for (const field of fields) {
      field.addEventListener("input", () => {
        settings[field.dataset.prep] = field.type === "checkbox" ? field.checked : field.valueAsNumber;
        preset.value = "custom";
        syncFields();
        cancelAnimationFrame(frameRequest);
        frameRequest = requestAnimationFrame(redraw);
      });
    }
    preset.addEventListener("change", () => {
      if (!presets[preset.value]) return;
      settings = { ...presets[preset.value] };
      syncFields();
      redraw();
    });
    panel.querySelector("[data-prep-reset]").addEventListener("click", () => {
      preset.value = "original";
      preset.dispatchEvent(new Event("change"));
    });
    if (isVideo) {
      seek.addEventListener("click", previewVideo);
      time.addEventListener("keydown", event => { if (event.key === "Enter") previewVideo(); });
    }
    send.addEventListener("click", () => {
      if (file && sourcePixels) usePrepared(file, { ...settings }, mediaElement?.currentTime ?? 0);
    });
    syncFields();
  }

  return { apply, setInputFile, init };
})();
