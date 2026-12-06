"use strict";

function initVideoTimeline(section, timing, previewHere) {
  const video = section.querySelector("video");
  const track = section.querySelector(".trim-track");
  const start = section.querySelector("[data-start]");
  const end = section.querySelector("[data-end]");
  const playhead = section.querySelector("[data-playhead]");
  const preview = section.querySelector("[data-preview-here]");
  const status = section.querySelector("[data-trim-status]");
  const length = section.querySelector("[data-trim-length]");
  const startTime = section.querySelector("[data-start-time]");
  const endTime = section.querySelector("[data-end-time]");
  const playheadTime = section.querySelector("[data-playhead-time]");
  const sliders = [start, end, playhead];
  const step = 0.001;
  let url;
  let duration = 0;
  let busy = false;
  let seekRequest = 0;

  function lastFrameTime() {
    return Math.max(0, duration - step);
  }

  function format(time) {
    return Number(time.toFixed(3)) + " s";
  }

  function setBusy(inProgress) {
    busy = inProgress;
    for (const control of [...sliders, preview]) control.disabled = busy || !duration;
  }

  function seek() {
    cancelAnimationFrame(seekRequest);
    seekRequest = requestAnimationFrame(() => {
      if (!duration || video.currentSrc !== url) return;
      video.currentTime = Math.min(playhead.valueAsNumber, lastFrameTime());
    });
  }

  function sync() {
    if (!duration) return;
    start.value = Math.max(0, Math.min(duration, timing.start.valueAsNumber || 0));
    const typedEnd = timing.end.valueAsNumber;
    end.value = Number.isFinite(typedEnd) ? Math.max(0, Math.min(duration, typedEnd)) : duration;
    playhead.value = Math.max(0, Math.min(lastFrameTime(), timing.sample.valueAsNumber || 0));
    const begin = start.valueAsNumber, finish = end.valueAsNumber, cursor = playhead.valueAsNumber;
    track.style.setProperty("--trim-start", (100 * begin / duration) + "%");
    track.style.setProperty("--trim-end", (100 * Math.max(begin, finish) / duration) + "%");
    startTime.value = "Start " + format(begin);
    endTime.value = "End " + format(finish);
    playheadTime.value = "Playhead " + format(cursor);
    length.value = finish > begin ? format(finish - begin) : "";
    start.setAttribute("aria-valuetext", format(begin));
    end.setAttribute("aria-valuetext", format(finish));
    playhead.setAttribute("aria-valuetext", format(cursor));
    status.textContent = begin >= finish ? "End must come after Start." : "";
    seek();
  }

  function setPlayhead(value) {
    timing.sample.value = Math.min(lastFrameTime(), Math.max(0, value)).toFixed(3);
    sync();
  }

  function moveTrim(boundary) {
    const lower = boundary === start;
    const raw = boundary.valueAsNumber;
    const position = lower ? Math.max(0, Math.min(raw, end.valueAsNumber - step))
      : Math.min(duration, Math.max(raw, start.valueAsNumber + step));
    const field = lower ? timing.start : timing.end;
    field.value = !lower && position >= duration - step ? "" : Number(position.toFixed(3));
    field.dispatchEvent(new Event("input", { bubbles: true }));
    setPlayhead(position);
  }

  for (const slider of sliders) {
    slider.addEventListener("keydown", event => {
      const direction = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
      if (!direction) return;
      event.preventDefault();
      const time = slider.valueAsNumber + direction * (event.shiftKey ? 1 : 0.1);
      slider.value = Math.max(0, Math.min(duration, time));
      slider.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  for (const boundary of [start, end]) boundary.addEventListener("input", () => moveTrim(boundary));
  playhead.addEventListener("input", () => setPlayhead(playhead.valueAsNumber));
  for (const field of Object.values(timing)) {
    field.addEventListener("input", sync);
    field.addEventListener("change", sync);
  }
  track.addEventListener("pointerdown", event => {
    if (busy || !duration || event.target.matches("input")) return;
    const rect = track.getBoundingClientRect();
    setPlayhead(duration * (event.clientX - rect.left) / rect.width);
    playhead.focus({ preventScroll: true });
  });

  preview.addEventListener("click", () => {
    setPlayhead(playhead.valueAsNumber);
    previewHere();
  });

  video.addEventListener("loadedmetadata", () => {
    if (!url || video.currentSrc !== url || !Number.isFinite(video.duration) || video.duration <= 0) return;
    duration = video.duration;
    for (const slider of sliders) slider.max = String(duration);
    sync();
    setBusy(busy);
  });

  video.addEventListener("error", () => {
    if (!url || video.currentSrc !== url) return;
    duration = 0;
    setBusy(busy);
    status.textContent = "Could not load the timeline for this file.";
  });

  function load(file) {
    cancelAnimationFrame(seekRequest);
    duration = 0;
    setBusy(false);
    startTime.value = endTime.value = playheadTime.value = length.value = "";
    status.textContent = file ? "Reading clip duration..." : "";
    section.hidden = !file;
    video.removeAttribute("src");
    video.load();
    if (url) URL.revokeObjectURL(url);
    url = file ? URL.createObjectURL(file) : undefined;
    if (url) video.src = url;
  }
  return { load, sync, setBusy };
}

