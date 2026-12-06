"use strict";

function initMathDemos(panel) {
  const examples = [
    ["pixels", "Mix and merge colors", [
      ["R", "Color A red", 0, 255, 220], ["G", "Color A green", 0, 255, 145], ["B", "Color A blue", 0, 255, 65],
      ["R2", "Color B red", 0, 255, 65], ["G2", "Color B green", 0, 255, 165], ["B2", "Color B blue", 0, 255, 230],
      ["share", "Share of color B (%)", 0, 100, 50],
    ], demoPixel],
    ["simplification", "Change how much detail stays", [["tolerance", "Allowed error (pixels)", 0, 20, 2]], demoSimplify],
    ["fitting", "Aim and lengthen a handle", [["angle", "First handle angle", -180, 180, -55], ["length", "First handle length", 0, 360, 100]], demoTangent],
    ["video", "See which frames the app samples", [["fps", "Frames per second", 1, 12, 5], ["end", "End time (seconds)", 1, 5, 3], ["frame", "Desmos frame", 1, 15, 1, values => values.fps * values.end]], demoFrames],
  ];
  for (const example of examples) {
    const [id] = example;
    const section = panel.querySelector("#math-" + id);
    const mount = () => {
      if (!section.open) return;
      section.removeEventListener("toggle", mount);
      section.append(createMathDemo(...example));
    };
    section.addEventListener("toggle", mount);
    mount();
  }
}

function createMathDemo(id, title, controls, draw) {
  const demo = document.createElement("section");
  demo.className = "math-demo lesson-demo";
  demo.innerHTML = '<h3></h3><canvas width="360" height="155"></canvas><div class="math-demo-controls"></div>' +
    '<div class="lesson-demo-footer"><p class="hint"></p><button type="button" data-reset-demo>Reset example</button></div>';
  demo.querySelector("h3").textContent = title;
  const canvas = demo.querySelector("canvas");
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", title);
  canvas.setAttribute("aria-describedby", "math-result-" + id);
  const context = canvas.getContext("2d");
  const points = id === "simplification"
    ? Array.from({ length: 17 }, (_, i) => [20 + 20 * i, 70 + 27 * Math.sin(i / 2) + (i % 2 ? 3 : -3)])
    : id === "fitting" ? [[52, 108], [109, 26], [235, 18], [306, 87]] : null;
  const readout = demo.querySelector("p");
  readout.id = "math-result-" + id;
  const originalPoints = points?.map(point => [...point]);
  const inputList = controls.map(([name, label, min, max, initial, maxFrom]) => {
    const row = document.createElement("label");
    const caption = document.createElement("span");
    caption.textContent = label;
    const input = document.createElement("input");
    input.type = "range";
    const output = document.createElement("output");
    input.min = min;
    input.max = max;
    input.value = initial;
    row.append(caption, output, input);
    input.setAttribute("aria-label", label);
    demo.querySelector(".math-demo-controls").append(row);
    input.addEventListener("input", id === "fitting" ? moveHandleFromSliders : update);
    return { name, input, output, maxFrom, initial };
  });

  function clampPoint(x, y) {
    return [Math.max(10, Math.min(canvas.width - 10, x)), Math.max(10, Math.min(canvas.height - 10, y))];
  }

  function syncHandleSliders() {
    const dx = points[1][0] - points[0][0], dy = points[1][1] - points[0][1];
    inputList[0].input.value = Math.round(Math.atan2(dy, dx) * 180 / Math.PI);
    inputList[1].input.value = Math.round(Math.hypot(dx, dy));
  }

  function moveHandleFromSliders() {
    const radians = inputList[0].input.valueAsNumber * Math.PI / 180;
    const length = inputList[1].input.valueAsNumber;
    points[1] = clampPoint(points[0][0] + length * Math.cos(radians), points[0][1] + length * Math.sin(radians));
    syncHandleSliders();
    update();
  }

  const labels = id === "fitting" ? ["Start", "First handle", "Second handle", "End"]
    : points?.map((_, index) => "Outline point " + (index + 1));
  const handles = points ? addMathDemoHandles(canvas, points, labels, (index, x, y) => {
    points[index] = clampPoint(x, y);
    if (id === "fitting" && index < 2) syncHandleSliders();
    update();
  }) : [];
  if (id === "fitting") syncHandleSliders();

  function update() {
    const values = {};
    for (const { name, input, output, maxFrom } of inputList) {
      if (maxFrom) input.max = maxFrom(values);
      values[name] = input.valueAsNumber;
      output.value = input.value;
    }
    const dark = document.documentElement.dataset.theme === "dark";
    const colors = dark ? { ink: "#e2efea", accent: "#8be0bb", warm: "#ffbf82", muted: "#8ba79a" }
      : { ink: "#172a27", accent: "#08735c", warm: "#9d4c11", muted: "#66877c" };
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.font = "12px system-ui";
    context.textAlign = "left";
    readout.textContent = draw(context, values, colors, points);
    handles.forEach((button, index) => {
      const [x, y] = points[index];
      button.style.left = 100 * x / canvas.width + "%";
      button.style.top = 100 * y / canvas.height + "%";
      button.setAttribute("aria-label", labels[index] + " at " + Math.round(x) + ", " + Math.round(y));
    });
  }
  demo.querySelector("[data-reset-demo]").addEventListener("click", () => {
    for (const { input, initial } of inputList) input.value = initial;
    if (points) originalPoints.forEach((point, index) => { points[index] = [...point]; });
    if (id === "fitting") syncHandleSliders();
    update();
  });
  document.addEventListener("trace-theme-change", update);
  update();
  return demo;
}

function addMathDemoHandles(canvas, points, labels, movePoint) {
  const board = document.createElement("div");
  board.className = "math-demo-board";
  const hint = document.createElement("p");
  hint.className = "hint";
  hint.textContent = "Drag a point, or focus it and use the arrow keys.";
  canvas.before(hint, board);
  board.append(canvas);
  const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

  return labels.map((label, index) => {
    const point = document.createElement("button");
    point.type = "button";
    point.className = "math-demo-point";
    point.title = label;
    let grab;

    function pointerPosition(event) {
      const box = canvas.getBoundingClientRect();
      return [(event.clientX - box.left) * canvas.width / box.width, (event.clientY - box.top) * canvas.height / box.height];
    }

    point.addEventListener("pointerdown", event => {
      if (event.button !== 0 || grab) return;
      const [x, y] = pointerPosition(event);
      const [px, py] = points[index];
      grab = { id: event.pointerId, dx: px - x, dy: py - y };
      point.setPointerCapture(event.pointerId);
      point.focus({ preventScroll: true });
      event.preventDefault();
    });
    point.addEventListener("pointermove", event => {
      if (grab?.id !== event.pointerId) return;
      const [x, y] = pointerPosition(event);
      movePoint(index, x + grab.dx, y + grab.dy);
    });
    point.addEventListener("lostpointercapture", () => { grab = undefined; });
    point.addEventListener("keydown", event => {
      const direction = directions[event.key];
      if (!direction) return;
      event.preventDefault();
      const [x, y] = points[index];
      const step = event.shiftKey ? 12 : 3;
      movePoint(index, x + step * direction[0], y + step * direction[1]);
    });
    board.append(point);
    return point;
  });
}

function demoPath(context, points, color, width = 2) {
  context.beginPath();
  context.moveTo(...points[0]);
  for (const point of points.slice(1)) context.lineTo(...point);
  context.strokeStyle = color;
  context.lineWidth = width;
  context.stroke();
}

function demoDot(context, x, y, color, radius = 4) {
  context.beginPath();
  context.arc(x, y, radius, 0, 2 * Math.PI);
  context.fillStyle = color;
  context.fill();
}

function demoLabel(context, text, x, y, color) {
  context.fillStyle = color;
  context.fillText(text, x, y);
}

function demoPixel(context, { R, G, B, R2, G2, B2, share }, { ink }) {
  const first = [R, G, B], second = [R2, G2, B2];
  const weight = share / 100;
  const mixed = first.map((channel, index) => Math.round((1 - weight) * channel + weight * second[index]));
  const light = Math.round(.2126 * mixed[0] + .7152 * mixed[1] + .0722 * mixed[2]);
  const swatches = [["Color A", first], ["Color B", second], ["Merged", mixed], ["Gray match", [light, light, light]]];
  swatches.forEach(([label, channels], index) => {
    const x = 10 + index * 87;
    context.fillStyle = "rgb(" + channels.join(",") + ")";
    context.fillRect(x, 23, 79, 88);
    demoLabel(context, label, x, 132, ink);
  });
  return (100 - share) + "% A and " + share + "% B merge to RGB (" + mixed.join(", ") + "), with brightness " + light + " out of 255.";
}


function demoSimplify(context, { tolerance }, { muted, accent }, points) {
  const samples = points.map(([x, y]) => ({ x, y }));
  const retained = traceCore.simplifyContour(samples, tolerance, false);
  for (const { x, y } of samples) demoDot(context, x, y, muted, 2);
  demoPath(context, retained.map(({ x, y }) => [x, y]), accent);
  for (const { x, y } of retained) demoDot(context, x, y, accent, 3);
  return "The outline keeps " + retained.length + " of " + samples.length + " points at this tolerance.";
}

function demoTangent(context, { angle, length }, { accent, warm }, [start, handle, second, end]) {
  context.beginPath();
  context.moveTo(...start);
  context.bezierCurveTo(...handle, ...second, ...end);
  context.strokeStyle = accent;
  context.lineWidth = 3;
  context.stroke();
  demoPath(context, [start, handle], warm);
  demoDot(context, ...handle, warm);
  demoDot(context, ...start, accent);
  demoPath(context, [second, end], warm);
  if (!length) return "The first handle overlaps the start. Drag it away to see the starting direction.";
  return "The curve leaves the start at a handle angle of " + angle + " degrees in diagram coordinates. A longer handle pulls it farther in that direction.";
}

function demoFrames(context, { fps, end, frame }, { accent, warm, ink, muted }) {
  const count = fps * end, chosen = frame;
  const left = 22, width = 315;
  demoPath(context, [[left, 80], [left + width, 80]], muted);
  for (let n = 0; n < count; n++) {
    const x = left + width * n / count;
    demoPath(context, [[x, 80], [x, n + 1 === chosen ? 43 : 65]], n + 1 === chosen ? warm : accent);
  }
  demoLabel(context, "0 s", left, 106, ink);
  context.textAlign = "right";
  demoLabel(context, end + " s", left + width, 106, ink);
  return count + " frames, spaced " + (1 / fps).toFixed(3) + " s apart. Desmos frame " + chosen +
    " shows the sample at " + ((chosen - 1) / fps).toFixed(3) + " s.";
}

