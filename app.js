"use strict";

const themeSelect = document.querySelector("#theme-select");
const preferredTheme = matchMedia("(prefers-color-scheme: dark)");
const themeKey = "image-to-bezier-theme";
try {
  const savedTheme = localStorage.getItem(themeKey);
  if (["system", "light", "dark"].includes(savedTheme)) themeSelect.value = savedTheme;
} catch {
  // The system preference remains available with storage disabled.
}
function applyTheme() {
  document.documentElement.dataset.theme = themeSelect.value === "system"
    ? (preferredTheme.matches ? "dark" : "light")
    : themeSelect.value;
  document.dispatchEvent(new Event("trace-theme-change"));
}
themeSelect.addEventListener("change", () => {
  applyTheme();
  try { localStorage.setItem(themeKey, themeSelect.value); } catch { /* Optional persistence. */ }
});
preferredTheme.addEventListener("change", applyTheme);
applyTheme();

const usePreparedPhoto = initPhotosPage();
const usePreparedVideo = initVideoPage();
initPreviewWorkspace();

const viewTabs = [...document.querySelectorAll(".view-tabs [role='tab']")];

const viewTitle = document.querySelector("#view-title");
const viewSubtitle = document.querySelector("#view-subtitle");
const simpleModeSwitch = document.querySelector("#simple-mode-switch");
const customVideoPreset = document.querySelector('#video-detail option[value="custom"]');
const videoPreset = document.querySelector("#video-detail");
const modePreferenceKey = "image-to-bezier-simple-mode";
const viewHeadings = {
  "photo-tab": {
    title: "Image to Bézier",
    subtitle: "Trace an image and export its outline as Desmos equations.",
  },
  "video-tab": {
    title: "Video to Bézier",
    subtitle: "Turn video frames into Desmos equations.",
  },
  "prep-photo-tab": {
    title: "Prep photos",
    subtitle: "Clean up a photo before tracing its outlines.",
  },
  "prep-video-tab": {
    title: "Prep videos",
    subtitle: "Tune a sample frame, then apply the adjustments to the clip.",
  },
  "explanations-tab": {
    title: "How tracing works",
    subtitle: "The math behind image tracing, curves, and Desmos animation.",
  },
};

function selectViewTab(selectedTab) {
  const { title, subtitle } = viewHeadings[selectedTab.id];
  if (selectedTab.id === "explanations-tab") {
    const panel = document.getElementById("explanations-panel");
    if (!panel.firstElementChild) initExplanations(panel);
  }
  viewTitle.textContent = document.title = title;
  viewSubtitle.textContent = subtitle;
  for (const tab of viewTabs) {
    const active = tab === selectedTab;
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
    document.getElementById(tab.getAttribute("aria-controls")).hidden = !active;
  }
}

viewTabs.forEach(tab => {
  tab.addEventListener("click", () => selectViewTab(tab));
  tab.addEventListener("keydown", event => {
    const visibleTabs = viewTabs.filter(item => !item.hidden);
    const index = visibleTabs.indexOf(tab);
    let nextIndex = index;
    switch (event.key) {
      case "ArrowLeft":
        nextIndex = (index - 1 + visibleTabs.length) % visibleTabs.length;
        break;
      case "ArrowRight":
        nextIndex = (index + 1) % visibleTabs.length;
        break;
      case "Home":
        nextIndex = 0;
        break;
      case "End":
        nextIndex = visibleTabs.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const nextTab = visibleTabs[nextIndex];
    selectViewTab(nextTab);
    nextTab.focus();
  });
});

function updateVideoPresetVisibility() {
  customVideoPreset.hidden = simpleModeSwitch.checked && videoPreset.value !== "custom";
}

function applySimpleMode() {
  const enabled = simpleModeSwitch.checked;
  document.body.classList.toggle("simple-mode", enabled);
  const selected = viewTabs.find(tab => tab.getAttribute("aria-selected") === "true");
  if (enabled && selected?.hasAttribute("data-prep-tab")) {
    selectViewTab(document.getElementById(selected.id === "prep-video-tab" ? "video-tab" : "photo-tab"));
  }
  for (const tab of viewTabs) {
    if (tab.hasAttribute("data-prep-tab")) tab.hidden = enabled;
  }
  updateVideoPresetVisibility();
}

try {
  simpleModeSwitch.checked = localStorage.getItem(modePreferenceKey) === "true";
} catch {
  // The view can still be switched if the browser blocks local storage.
}
applySimpleMode();
simpleModeSwitch.addEventListener("change", () => {
  applySimpleMode();
  try {
    localStorage.setItem(modePreferenceKey, String(simpleModeSwitch.checked));
  } catch {
    // The preference lasts for the current page when storage is unavailable.
  }
});
videoPreset.addEventListener("change", updateVideoPresetVisibility);

function connectPreparation(prepPanel, isVideo, targetTab, usePrepared) {
  tracePrep.init(document.getElementById(prepPanel), isVideo, (...args) => {
    usePrepared(...args);
    const tab = document.getElementById(targetTab);
    selectViewTab(tab);
    tab.focus();
  });
}

connectPreparation("prep-photo-panel", false, "photo-tab", usePreparedPhoto);
connectPreparation("prep-video-panel", true, "video-tab", usePreparedVideo);
for (const id of ["photo-panel", "video-panel"]) {
  traceSettings.initSettingFinder(document.getElementById(id));
}
