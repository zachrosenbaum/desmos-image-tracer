"use strict";

function initSourcePicker(input, isVideo, remove) {
  const zone = document.createElement("div");
  zone.className = "source-dropzone";
  zone.setAttribute("role", "group");
  zone.setAttribute("aria-label", isVideo ? "Video file" : "Image file");
  const choose = document.createElement("button");
  choose.type = "button";
  choose.className = "source-choose";
  choose.addEventListener("click", () => input.click());

  const hint = document.createElement("span");
  hint.className = "hint source-drop-hint";
  hint.textContent = "or drop it here";

  const card = document.createElement("div");
  card.className = "source-card";
  const thumbnail = new Image();
  thumbnail.className = "source-thumbnail";
  thumbnail.alt = "";
  const info = document.createElement("div");
  info.className = "source-info";
  const name = document.createElement("strong");
  const dimensions = document.createElement("span");
  dimensions.className = "hint";
  const size = document.createElement("span");
  size.className = "hint source-size";
  info.append(name, dimensions, size);
  card.append(thumbnail, info);
  const actions = document.createElement("div");
  actions.className = "source-actions";
  actions.append(choose, hint);
  if (remove) {
    const oldRow = remove.parentElement;
    actions.append(remove);
    oldRow.remove();
  }
  const status = document.createElement("p");
  status.className = "status source-drop-status";
  status.setAttribute("role", "status");
  input.before(zone);
  input.classList.add("source-file-input");
  input.tabIndex = -1;
  input.addEventListener("focus", () => choose.focus());
  zone.append(input, card, actions, status);

  function dragFile(event) {
    return Array.from(event.dataTransfer.types).includes("Files");
  }

  for (const type of ["dragenter", "dragover"]) {
    zone.addEventListener(type, event => {
      if (!dragFile(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      zone.classList.add("is-dragging");
    });
  }
  zone.addEventListener("dragleave", event => {
    if (!zone.contains(event.relatedTarget instanceof Node ? event.relatedTarget : null)) zone.classList.remove("is-dragging");
  });
  zone.addEventListener("drop", event => {
    if (!dragFile(event)) return;
    event.preventDefault();
    zone.classList.remove("is-dragging");
    const file = event.dataTransfer.files[0];
    const accepts = isVideo
      ? file && (file.type === "video/mp4" || /\.mp4$/i.test(file.name))
      : file && (file.type.startsWith("image/") || (!file.type && /\.(png|jpe?g|webp|gif|avif|bmp|svg|ico|tiff?)$/i.test(file.name)));
    if (!accepts) {
      status.textContent = isVideo ? "Drop an MP4 video." : "Drop an image file.";
      return;
    }
    status.textContent = "";
    tracePrep.setInputFile(input, file);
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });

  let release = () => {};

  function show(file) {
    release();
    release = () => {};
    thumbnail.removeAttribute("src");
    thumbnail.hidden = true;
    card.classList.remove("has-thumbnail");
    status.textContent = "";
    card.hidden = !file;
    hint.hidden = Boolean(file);
    choose.textContent = file ? "Replace" : isVideo ? "Choose an MP4" : "Choose an image";
    choose.setAttribute("aria-label", file ? (isVideo ? "Replace video" : "Replace image") : choose.textContent);
    if (remove) remove.disabled = !file;
    if (!file) return;
    name.textContent = name.title = file.name;
    const mib = file.size / (1024 * 1024);
    size.textContent = mib >= 1 ? mib.toFixed(1) + " MB" : Math.max(1, Math.round(file.size / 1024)) + " KB";
    dimensions.textContent = "Reading dimensions\u2026";
    const url = URL.createObjectURL(file);

    if (!isVideo) {
      thumbnail.onload = () => {
        dimensions.textContent = thumbnail.naturalWidth + " \u00d7 " + thumbnail.naturalHeight;
        thumbnail.hidden = false;
        card.classList.add("has-thumbnail");
      };
      thumbnail.onerror = () => { dimensions.textContent = "Preview unavailable"; };
      thumbnail.src = url;
      release = () => {
        thumbnail.onload = thumbnail.onerror = null;
        URL.revokeObjectURL(url);
      };
      return;
    }

    const video = document.createElement("video");
    video.preload = "auto";
    video.muted = true;
    video.playsInline = true;
    function finish() {
      video.onloadeddata = video.onloadedmetadata = video.onerror = null;
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
    }
    const timeout = setTimeout(() => {
      if (!video.videoWidth) dimensions.textContent = "Preview unavailable";
      finish();
    }, 10000);
    release = () => {
      clearTimeout(timeout);
      if (video.hasAttribute("src")) finish();
    };
    video.onloadedmetadata = () => {
      dimensions.textContent = video.videoWidth + " \u00d7 " + video.videoHeight +
        (Number.isFinite(video.duration) ? " \u00b7 " + video.duration.toFixed(1) + " s" : "");
    };
    video.onloadeddata = () => {
      if (video.videoWidth) {
        const frame = document.createElement("canvas");
        frame.width = 120;
        frame.height = Math.max(1, Math.round(frame.width * video.videoHeight / video.videoWidth));
        frame.getContext("2d").drawImage(video, 0, 0, frame.width, frame.height);
        thumbnail.src = frame.toDataURL();
        thumbnail.hidden = false;
        card.classList.add("has-thumbnail");
      }
      release();
    };
    video.onerror = () => {
      dimensions.textContent = "Preview unavailable";
      release();
    };
    video.src = url;
  }

  show();
  return { show };
}

