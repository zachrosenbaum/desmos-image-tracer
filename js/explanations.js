"use strict";

function initExplanations(panel) {
  panel.innerHTML = `
    <article class="panel explanations">
      <p class="explanations-intro">How does a photo turn into a graph? Open a section to follow one step at a time. Some sections include an interactive example you can try.</p>

      <details id="math-pixels">
        <summary>Pixels, coordinates, and image preparation</summary>
        <p>A photo is like graph paper filled with tiny squares called pixels. Each pixel stores red, green, and blue values from 0 to 255. It also stores alpha, which says how see-through it is. The app reads color at the middle of each square and finds outlines along the edges between squares.</p>
        <h3>Brightness, contrast, and saturation</h3>
        <p>The Prep tabs estimate brightness with <math><mi>L</mi><mo>=</mo><mn>0.2126</mn><mi>R</mi><mo>+</mo><mn>0.7152</mn><mi>G</mi><mo>+</mo><mn>0.0722</mn><mi>B</mi></math>. R, G, and B are the red, green, and blue values. Green counts most. Saturation controls how far a color is from gray: <math><msup><mi>C</mi><mo>′</mo></msup><mo>=</mo><mi>L</mi><mo>+</mo><mi>s</mi><mrow><mo>(</mo><mi>C</mi><mo>−</mo><mi>L</mi><mo>)</mo></mrow></math>. C is one color value, and s is the saturation multiplier. At s = 0 you get gray. At s = 1 the color stays the same. Contrast spreads dark and light values apart. Brightness shifts both up or down.</p>
        <h3>Automatic cleanup</h3>
        <p>The app averages similar colors in a 3 × 3 square around each pixel. This smooths speckles in a flat area while keeping a dark line beside a light area. It also makes larger changes in brightness a little stronger so edges are easier to follow.</p>
        <p>Cropping removes a percentage from each edge. The app may shrink the cropped image to trace it faster. A 2-pixel setting means two pixels in that tracing copy.</p>
      </details>

      <details id="math-segmentation">
        <summary>Brightness thresholds, backgrounds, and color palettes</summary>
        <h3>Turning pixels into regions</h3>
        <p>A threshold is a cutoff. For dark lines the app measures darkness with <math><mi>α</mi><mrow><mo>(</mo><mn>255</mn><mo>−</mo><mi>L</mi><mo>)</mo></mrow></math>. For light lines it measures brightness with <math><mi>α</mi><mi>L</mi></math>. L is brightness, and α runs from 0 for clear to 1 for fully solid. Raising the threshold lets fainter dark lines through in dark tracing. In light tracing, raising it keeps only brighter pixels. <strong>Adaptive brightness</strong> uses a local average, which helps when part of the page is in a shadow.</p>
        <h3>Picking and removing backgrounds</h3>
        <p>Automatic background removal checks which color appears most along the edge of the photo. It follows matching pixels inward, like the paint-bucket tool in an editor. A white eye inside a dark outline can survive because the bucket cannot reach it from the edge. <strong>Pick a color</strong> checks the whole image, so it can remove enclosed areas of that color too.</p>
        <h3>Grouping similar colors</h3>
        <p>A photo might have hundreds of blues that look almost the same. The app sorts similar colors into groups and replaces each group with its average. A small palette makes a simpler trace. A large palette shows more shades and may create more shapes. A video uses the same palette throughout the clip to keep its colors steady.</p>
      </details>

      <details id="math-cleanup">
        <summary>Pixel masks, gaps, and centerlines</summary>
        <p>A mask is a grid that says which pixels are in the trace. Growing the mask adds pixels beside the ones already marked. Shrinking it trims pixels from the edges. Growing and then shrinking can bridge a small gap in a broken line. The same setting can also close nearby holes.</p>
        <p>A group of marked pixels that touch forms a connected piece. Removing a tiny piece clears a speck altogether. Simplifying keeps the piece and makes its outline less detailed. Turn on the mask preview to see which pixels will be traced.</p>
        <p>Think of a thick pen stroke. <strong>Centerline</strong> follows the middle of the stroke and branches where two strokes meet. Outline tracing follows the outside edges and can make a closed shape you can fill.</p>
      </details>

      <details id="math-contours">
        <summary>How the app finds outlines and holes</summary>
        <p>The app marks the edge of a pixel when the color on the other side is different. It connects those edges into a path called a contour. When two pixels meet only at a corner, the app can keep them as two shapes instead of joining them.</p>
        <h3>How area tells the app which way a path goes</h3>
        <div class="math-equation"><math display="block"><mi>A</mi><mo>=</mo><mfrac><mn>1</mn><mn>2</mn></mfrac><munderover><mo>∑</mo><mrow><mi>i</mi><mo>=</mo><mn>0</mn></mrow><mrow><mi>n</mi><mo>−</mo><mn>1</mn></mrow></munderover><mrow><mo>(</mo><msub><mi>x</mi><mi>i</mi></msub><msub><mi>y</mi><mrow><mi>i</mi><mo>+</mo><mn>1</mn></mrow></msub><mo>−</mo><msub><mi>x</mi><mrow><mi>i</mi><mo>+</mo><mn>1</mn></mrow></msub><msub><mi>y</mi><mi>i</mi></msub><mo>)</mo></mrow></math></div>
        <p>The shoelace formula finds the area of a shape from its corner coordinates. Multiply the x-value of one corner by the y-value of the next, then subtract the product the other way around. Add those results as you go around the shape and divide by 2. In the app, a positive result marks the outside of a shape. A negative result marks a hole. The sign tells you the direction of the walk.</p>
        <p>If a red shape touches a blue shape, both can use the same curve along their shared edge. One shape follows the curve forward and the other follows it backward. This helps the fills meet without leaving a gap. The app can also shift some edges by part of a pixel to smooth stair-step shapes.</p>
      </details>

      <details id="math-simplification">
        <summary>Simplification, curve budgets, and fitting error</summary>
        <p>The app starts with many points along an outline. It tries connecting two points with a straight line, then checks which point in between is farthest from that line. If the distance is bigger than the allowed error, the app splits the line there and checks both parts again. A straight edge needs few points. A sharp bend often needs more.</p>
        <div class="math-equation"><math display="block"><mi>u</mi><mo>=</mo><mi>clamp</mi><mrow><mo>(</mo><mfrac><mrow><mrow><mo>(</mo><mi>P</mi><mo>−</mo><mi>A</mi><mo>)</mo></mrow><mo>·</mo><mrow><mo>(</mo><mi>B</mi><mo>−</mo><mi>A</mi><mo>)</mo></mrow></mrow><msup><mrow><mo>|</mo><mi>B</mi><mo>−</mo><mi>A</mi><mo>|</mo></mrow><mn>2</mn></msup></mfrac><mo>,</mo><mn>0</mn><mo>,</mo><mn>1</mn><mo>)</mo></mrow></math><math display="block"><mi>d</mi><mo>=</mo><mrow><mo>|</mo><mi>P</mi><mo>−</mo><mrow><mo>(</mo><mi>A</mi><mo>+</mo><mi>u</mi><mrow><mo>(</mo><mi>B</mi><mo>−</mo><mi>A</mi><mo>)</mo></mrow><mo>)</mo></mrow><mo>|</mo></mrow></math></div>
        <p>In the equations, A and B are the ends of the line segment, and P is the point being checked. The first equation finds u, the fraction of the way from A to B where the nearest point lies. A value of 0 means A, and 1 means B. Keeping u between 0 and 1 stops the nearest point from going past either end. The second equation measures the remaining distance d.</p>
        <p>A curve budget limits how many curves the app can keep. If it goes over the limit, it tries a simpler outline that can stray farther from the source. When the budget is very tight, it keeps larger shapes first and may skip small ones. A limit of 0 means unlimited. The fitting-error view highlights some of the biggest differences.</p>
      </details>

      <details id="math-bezier" open>
        <summary>Cubic Bézier curves and de Casteljau’s construction</summary>
        <p>A cubic B&eacute;zier curve is a smooth path controlled by four points. It starts at P<sub>0</sub> and ends at P<sub>3</sub>. The two middle points are handles that pull the curve toward them. Move the slider <var>t</var> from 0 to 1 to travel along the curve.</p>
        <div class="math-equation"><math display="block"><mi>B</mi><mrow><mo>(</mo><mi>t</mi><mo>)</mo></mrow><mo>=</mo><msup><mrow><mo>(</mo><mn>1</mn><mo>−</mo><mi>t</mi><mo>)</mo></mrow><mn>3</mn></msup><msub><mi>P</mi><mn>0</mn></msub><mo>+</mo><mn>3</mn><msup><mrow><mo>(</mo><mn>1</mn><mo>−</mo><mi>t</mi><mo>)</mo></mrow><mn>2</mn></msup><mi>t</mi><msub><mi>P</mi><mn>1</mn></msub><mo>+</mo><mn>3</mn><mrow><mo>(</mo><mn>1</mn><mo>−</mo><mi>t</mi><mo>)</mo></mrow><msup><mi>t</mi><mn>2</mn></msup><msub><mi>P</mi><mn>2</mn></msub><mo>+</mo><msup><mi>t</mi><mn>3</mn></msup><msub><mi>P</mi><mn>3</mn></msub></math></div>
        <p>The formula is a weighted average of four points. Some points have more pull than others, and the weights add up to 1. At <var>t</var> = 0, the first point has all the pull. At <var>t</var> = 1, the last point does. At <var>t</var> = 0.5, the weights are 1/8, 3/8, 3/8, and 1/8. Halfway through the slider may be a different spot from halfway along the path.</p>
        <h3>Build the curve one straight line at a time</h3>
        <p>You can also find the curve point using straight lines. Apply <math><mi>lerp</mi><mrow><mo>(</mo><mi>A</mi><mo>,</mo><mi>B</mi><mo>,</mo><mi>t</mi><mo>)</mo></mrow><mo>=</mo><mrow><mo>(</mo><mn>1</mn><mo>−</mo><mi>t</mi><mo>)</mo></mrow><mi>A</mi><mo>+</mo><mi>t</mi><mi>B</mi></math> to each neighboring pair. At <var>t</var> = 0.5, this means finding the midpoint of each line. Four points give three new points, then two, then one. That last point is on the curve. This is called de Casteljau's construction.</p>
        <div class="bezier-demo lesson-demo">
          <p class="hint" id="bezier-controls-help">Drag any control point, or focus it and use the arrow keys. Hold Shift for larger steps.</p>
          <div class="bezier-board">
            <canvas width="660" height="285" role="img" aria-label="Cubic Bézier curve and de Casteljau construction"></canvas>
          </div>
          <label for="math-bezier-t">Curve parameter <var>t</var> <output for="math-bezier-t">0.50</output></label>
          <input id="math-bezier-t" type="range" min="0" max="1" step="0.01" value="0.5">
          <div class="lesson-demo-footer">
            <p class="hint" data-demo-point></p>
            <button type="button" data-reset-bezier>Reset points</button>
          </div>
        </div>
      </details>

      <details id="math-fitting">
        <summary>Fitting the handles and preserving corners</summary>
        <p>The app uses points it kept from the outline as the ends of its curves. At a smooth bend, the curves on both sides aim in the same direction where they meet. At a sharp turn, they can point in different directions to keep the corner.</p>
        <div class="math-equation"><math display="block"><msup><mi>B</mi><mo>′</mo></msup><mrow><mo>(</mo><mn>0</mn><mo>)</mo></mrow><mo>=</mo><mn>3</mn><mrow><mo>(</mo><msub><mi>P</mi><mn>1</mn></msub><mo>−</mo><msub><mi>P</mi><mn>0</mn></msub><mo>)</mo></mrow></math><math display="block"><msup><mi>B</mi><mo>′</mo></msup><mrow><mo>(</mo><mn>1</mn><mo>)</mo></mrow><mo>=</mo><mn>3</mn><mrow><mo>(</mo><msub><mi>P</mi><mn>3</mn></msub><mo>−</mo><msub><mi>P</mi><mn>2</mn></msub><mo>)</mo></mrow></math></div>
        <p>The equations show which way the curve points right at the start and end. For example, if you drag the first handle directly above the start point, the curve heads straight up at first. The app also measures distance along the original outline to estimate where each original point should land along the new curve.</p>
        <p>The app adjusts the two handle lengths to make the curve pass closer to the original outline. It scores a fit by squaring each miss distance and adding up the results. A miss of 4 pixels adds 16 to the score, so large misses matter more than small ones. This is called least squares. The app only keeps the new fit if the score improves and the handles stay within a reasonable length.</p>
      </details>

      <details id="math-graph">
        <summary>Putting the curves on a Desmos graph</summary>
        <p>Image coordinates start in the top-left, with y increasing as you go down. On a Desmos graph, y increases as you go up. The formulas move the center of the cropped image to (0, 0), flip the y direction, and set the longer side of the crop to 16 graph units. W is the width in pixels, H is the height, and s is the scale.</p>
        <div class="math-equation"><math display="block"><mi>s</mi><mo>=</mo><mfrac><mn>16</mn><mrow><mi>max</mi><mrow><mo>(</mo><mi>W</mi><mo>,</mo><mi>H</mi><mo>)</mo></mrow></mrow></mfrac></math><math display="block"><mi>x</mi><mo>=</mo><mrow><mo>(</mo><msub><mi>x</mi><mi>p</mi></msub><mo>−</mo><mfrac><mi>W</mi><mn>2</mn></mfrac><mo>)</mo></mrow><mi>s</mi></math><math display="block"><mi>y</mi><mo>=</mo><mrow><mo>(</mo><mfrac><mi>H</mi><mn>2</mn></mfrac><mo>−</mo><msub><mi>y</mi><mi>p</mi></msub><mo>)</mo></mrow><mi>s</mi></math></div>
        <p>Using the same scale on both axes keeps the image from stretching. A 320 × 160 crop becomes a rectangle 16 graph units wide and 8 units tall. Its pixel location (240, 40) becomes the graph point (4, 2). Try turning on <strong>Graph paper</strong> in the preview to see these coordinates.</p>
        <p>Four control points with two coordinates each means eight numbers per curve. The app puts those numbers into eight lists so Desmos can draw many curves with one expression. The 12th entry in each list belongs to the 12th curve. The app splits the export into smaller batches if a list would hold more than 10,000 items.</p>
      </details>

      <details id="math-polygons">
        <summary>Straight segments, polygons, and filled regions</summary>
        <h3>When a cubic is a straight line</h3>
        <p>If all four control points sit on the line segment between the two ends, the Bézier curve stays on that straight line. When <strong>Export straight lines as polygons</strong> is on, connected straight segments can share a polygon path. The path goes back over the same edges so it does not fill the middle.</p>
        <p>Desmos treats <math><mfrac><mn>0</mn><mn>0</mn></mfrac></math> as undefined. The app puts an undefined point between separate paths, like lifting your pencil between strokes. It also puts breaks at the start and end of the list so Desmos does not connect the final path to the first.</p>
        <h3>Filling a shape with holes</h3>
        <p>To decide whether to fill a spot, count how many borders a straight line from that spot to the outside crosses. An odd number means fill it. An even number means leave it empty. A line from the hole in a ring crosses two borders, which is why the hole stays clear.</p>
        <p>The app turns curved edges into many short straight edges for Desmos fills. It cuts shapes with holes into triangles that go around the hole. Then it joins neighboring triangles where it can. Turn off the fill polygon outlines in Desmos to hide the inside edges.</p>
      </details>

      <details id="math-video">
        <summary>Video timing, frame selection, and flicker</summary>
        <p>FPS means frames per second. At 5 FPS, the app takes a frame every 0.2 seconds. The time of frame i is <math><mi>start</mi><mo>+</mo><mfrac><mi>i</mi><mi>f</mi></mfrac></math>, counting the first frame as i = 0. To estimate the total, multiply the clip length by FPS and round up, as shown by <math><mo>⌈</mo><mrow><mo>(</mo><mi>end</mi><mo>−</mo><mi>start</mi><mo>)</mo></mrow><mi>f</mi><mo>⌉</mo></math>. A 1.2-second clip at 5 FPS gives six frames.</p>
        <p>The app traces each frame like a photo. Higher FPS can make movement look smoother, but the export gets bigger. <strong>Reduce flicker</strong> averages nearby frames where the colors are already close. <strong>Sudden changes</strong> marks frames where the trace changes a lot. These marks can point to a tracing problem or a normal scene cut.</p>
        <h3>How the Desmos slider picks a frame</h3>
        <p>The Desmos slider F counts frames starting at 1. Say three frames use 2, 4, and 1 curves. Their curve counts are <math><mo>[</mo><mn>2</mn><mo>,</mo><mn>4</mn><mo>,</mo><mn>1</mn><mo>]</mo></math>, and the numbers of curves to skip before each frame are <math><mo>[</mo><mn>0</mn><mo>,</mo><mn>2</mn><mo>,</mo><mn>6</mn><mo>]</mo></math>. To draw frame 2, Desmos skips the first two curves and uses the next four, from positions 3 to 6.</p>
        <p>The app stores curve and polygon data in separate lists. If a list would get too long, it splits the data into smaller groups. A group draws nothing when the slider points to a frame outside that group.</p>
      </details>

      <details id="math-mp4">
        <summary>Turning the trace into a video with sound</summary>
        <p>For MP4 export, the app draws the traced lines and fills into images, then puts those images into a video file. Frame i starts at <math><mfrac><mi>i</mi><mi>f</mi></mfrac></math> seconds from the start of the exported video and normally lasts <math><mfrac><mn>1</mn><mi>f</mi></mfrac></math> seconds. The app can shorten the last frame to match the selected end time.</p>
        <p>The app trims the original audio to the same time range and starts it at zero in the new video. Digital audio is a list of sound measurements called samples. At 48,000 samples per second, a quarter of a second is 12,000 samples. Using the same start time for the sound and the pictures keeps them lined up.</p>
      </details>
    </article>`;
  initBezierExample(panel.querySelector(".bezier-demo"));
  initMathDemos(panel);
}


function initBezierExample(demo) {
  const canvas = demo.querySelector("canvas");
  const context = canvas.getContext("2d");
  const board = canvas.parentElement;
  const slider = demo.querySelector("input");
  const output = demo.querySelector("output");
  const readout = demo.querySelector("[data-demo-point]");
  const initial = [[60, 210], [155, 20], [480, 245], [600, 80]];
  let controls = initial.map(point => [...point]);
  let drag;
  const keys = {
    ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
  };

  function position(event) {
    const rect = canvas.getBoundingClientRect();
    return [
      (event.clientX - rect.left) * canvas.width / rect.width,
      (event.clientY - rect.top) * canvas.height / rect.height,
    ];
  }

  function movePoint(index, x, y) {
    const rect = canvas.getBoundingClientRect();
    const edgeX = 15 * canvas.width / rect.width;
    const edgeY = 15 * canvas.height / rect.height;
    controls[index] = [
      Math.max(edgeX, Math.min(canvas.width - edgeX, x)),
      Math.max(edgeY, Math.min(canvas.height - edgeY, y)),
    ];
    draw();
  }

  const handles = controls.map((_, index) => {
    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = "bezier-handle";
    handle.innerHTML = "P<sub>" + index + "</sub>";
    handle.setAttribute("aria-describedby", "bezier-controls-help");
    handle.addEventListener("pointerdown", event => {
      if (event.button !== 0 || drag) return;
      const [x, y] = position(event);
      drag = { id: event.pointerId, x: controls[index][0] - x, y: controls[index][1] - y };
      handle.setPointerCapture(event.pointerId);
      handle.focus({ preventScroll: true });
      event.preventDefault();
    });
    handle.addEventListener("pointermove", event => {
      if (drag?.id !== event.pointerId || !handle.hasPointerCapture(event.pointerId)) return;
      const [x, y] = position(event);
      movePoint(index, x + drag.x, y + drag.y);
    });
    handle.addEventListener("lostpointercapture", () => { drag = undefined; });
    handle.addEventListener("keydown", event => {
      const direction = keys[event.key];
      if (!direction) return;
      event.preventDefault();
      const [x, y] = controls[index];
      const step = event.shiftKey ? 20 : 4;
      movePoint(index, x + step * direction[0], y + step * direction[1]);
    });
    board.append(handle);
    return handle;
  });
  const interpolate = (points, t) => points.slice(1).map(([x, y], i) => [
    (1 - t) * points[i][0] + t * x,
    (1 - t) * points[i][1] + t * y,
  ]);

  function line(points, color, width, dash = []) {
    context.beginPath();
    context.moveTo(...points[0]);
    for (const point of points.slice(1)) context.lineTo(...point);
    context.strokeStyle = color;
    context.lineWidth = width;
    context.setLineDash(dash);
    context.stroke();
    context.setLineDash([]);
  }

  function dot(point, color, radius = 4) {
    context.fillStyle = color;
    context.beginPath();
    context.arc(...point, radius, 0, Math.PI * 2);
    context.fill();
  }

  function draw() {
    const t = slider.valueAsNumber;
    const first = interpolate(controls, t);
    const second = interpolate(first, t);
    const [point] = interpolate(second, t);
    const dark = document.documentElement.dataset.theme === "dark";
    const neutral = dark ? "#aec7bc" : "#52695e";
    const accent = dark ? "#94e8c3" : "#08735c";
    const warm = dark ? "#ffbf82" : "#9d4c11";
    context.clearRect(0, 0, canvas.width, canvas.height);

    line(controls, neutral, 1.5, [6, 6]);
    line(first, neutral, 2);
    line(second, warm, 3);
    first.forEach(mark => dot(mark, neutral));
    second.forEach(mark => dot(mark, warm));

    context.beginPath();
    context.moveTo(...controls[0]);
    context.bezierCurveTo(...controls.slice(1).flat());
    context.strokeStyle = accent;
    context.lineWidth = 4;
    context.stroke();

    controls.forEach(([x, y], index) => {
      const handle = handles[index];
      handle.style.left = 100 * x / canvas.width + "%";
      handle.style.top = 100 * y / canvas.height + "%";
      const kind = index === 0 || index === 3 ? "endpoint" : "handle";
      handle.setAttribute("aria-label", "P" + index + " " + kind + " at " + Math.round(x) + ", " + Math.round(y));
    });
    dot(point, warm, 8);
    output.value = t.toFixed(2);
    readout.textContent = "Diagram coordinates: (" + point[0].toFixed(1) + ", " + point[1].toFixed(1) + ").";
  }

  demo.querySelector("[data-reset-bezier]").addEventListener("click", () => {
    controls = initial.map(point => [...point]);
    draw();
  });
  slider.addEventListener("input", draw);
  document.addEventListener("trace-theme-change", draw);
  draw();
}

