# Image to Bézier

Turn photos and MP4 clips into parametric Bézier curves for the Desmos Graphing Calculator. The app also exports traced outlines as SVG or PNG and renders traced clips as MP4. Media files are processed in your browser.

## Quick start

1. Open `index.html` in a modern browser. The app requires no installation or build step.
2. Pick **Photos** or **Video**, then choose a source file or drag one onto the drop zone.
3. Adjust the trace using the preview. Use **Find a setting** to jump to controls, or open the settings guide in either tab for suggested starting values.
4. Open **Photo export options** to copy equations or download a file. Video export controls appear below playback. Photo export options are available in full mode.

**Simple mode** in the header keeps the core tracing and export controls visible. Turn it off to return to the prep tabs, project controls, and advanced editing. Your current settings and edits carry over when you switch views.

## Prepare an image or clip

Open **Prep photos** or **Prep videos** to compare the original and adjusted media in stacked previews. Start with **Line art**, **Silhouette**, or **Color artwork**, then fine-tune brightness, contrast, saturation, and edge cleanup. Use the black-and-white cutoff for silhouettes. In Prep videos, preview a frame with difficult lighting before sending the clip.

Select **Use in Photos** or **Use in Video** to send the source and its adjustments to the tracer. For video, those adjustments apply to every traced frame and MP4 export can still use the original audio.

## Trace a photo

- Start with a sharp PNG or JPEG. Use **Before / after** to drag a divider between the original and the trace. Use the preview toolbar to zoom, fit the canvas, or enter fullscreen.
- For ink drawings and silhouettes, start in monochrome. Adjust **Brightness threshold** to capture more or less detail. Enable **Trace light areas** for a bright subject on a dark background.
- Enable **Trace in color** for artwork with distinct color regions. Start with the default of ten colors, then merge similar colors or remove unwanted colors in **Color cleanup**.
- Use **Remove background** for a plain backdrop. **Automatic** is on by default. You can also choose **Pick a color** and adjust its tolerance. In the preview, open **Manual background tool** to erase or restore specific areas with the brush.
- Use **Crop image** to trim unwanted margins. For finer control, **Hyperadvanced settings** can remove tiny shapes, close gaps, adjust mask thickness, adapt to uneven lighting, preserve sharp turns, or follow stroke centerlines. **Show tracing mask** helps you see which pixels are being traced.

## Trace a video

Upload an MP4 and drag the start and end handles on the **Clip timeline**. Scrub the playhead and choose **Preview here** to test the trace at that frame. Use the **Start** and **End** fields in **Tracing** for precise timing, and set **FPS** there. A blank **End** uses the end of the clip.

| Preset | When to use it |
| --- | --- |
| **Outlines only** | Simple silhouettes where interior holes can be omitted. |
| **Low** | A first pass with fewer curves and a smaller Desmos export. |
| **Perfect** | Native-resolution tracing with no curve cap. It takes more time and memory. |
| **Custom** | Adjust brightness, simplification, curve budget, crop, and Hyperadvanced settings. |

**Reduce flicker between frames** smooths small changes between frames. Color tracing uses a shared palette for the clip. While a clip is tracing, **Cancel tracing** keeps any completed frames for preview and export.

## Save your work

Use **Save project** in either tab to download a `.bezier.json` file. Keep the original media alongside it. To resume, choose **Open project** and select the original photo or MP4 when prompted. Photo projects restore crop, brush edits, selected cleanup regions, and palette changes. Video projects restore preparation and tracing settings so you can trace the clip again.

In Photos, open **Manual background tool** and choose **Simplify region** or **Remove curves in region**. Drag a box around the area to edit. Press **Ctrl+Z** or **Command+Z** to undo a brush stroke or region edit.

## Export and open in Desmos

| Export | Result |
| --- | --- |
| **Copy to Desmos** (Photos) | Grouped Desmos expressions for the full photo outline. |
| **Copy all colors** | RGB definitions and grouped curve expressions for each color. Assign the matching colors in Desmos. |
| **Download LaTeX** | A text file with the photo equations and a background polygon. |
| **Copy to Desmos** (Video) | Frame data and expressions for an animation controlled by the `F` slider. |
| **SVG** | Vector paths for the photo or the selected video frame. |
| **PNG** | A transparent photo cutout or standalone outline at the original crop size. |
| **MP4** | The traced clip, with an option to include the original audio for the selected time range. |

Photo and video traces automatically refine contour edges, allocate curves by fitting error, and reuse boundaries between neighboring colors. In Photos, enable **Trace in color** to reveal **Fill color regions**. In Video, **Fill color regions** is under **Tracing** and enables color tracing. Desmos exports merge adjacent fill polygons where possible and preserve holes. In Desmos, enable **Fill** and disable **Lines** on the fill polygons to hide interior edges. Centerline traces remain open paths.

Open **Inspect trace** to select and copy a contour, highlight sampled fitting errors, or enable graph paper with Desmos coordinates. **Desmos export summary** reports the expression count and largest list. For video it also reports the frame with the most curves.

**Sudden changes** marks frames with large jumps between traces, including some normal motion or cuts.

**Export straight lines as polygons** is off by default. When enabled, connected straight sections share a polygon path. Undefined points separate distinct paths, and long lists are split at the Desmos limit of 10,000 elements. Curved sections are exported as parametric curves. Enable **Lines** in the polygon style menu if the straight paths are hidden.

Open **Desmos export summary** to see the expression count, list count, largest list, and estimated LaTeX size before copying. The exporter splits large drawings and animations into multiple expressions so every Desmos list stays within 10,000 elements. Paste each exported line into its own expression in Desmos. For video, set the `F` slider from **1** to the exported frame count, with a step of **1**, then press play. Short clips, lower FPS, and a smaller curve budget help keep the graph responsive.

MP4 export requires a browser with H.264 encoding support. It uses the cropped source dimensions where possible, up to a 1920 × 1080 frame for landscape video or 1080 × 1920 for portrait video.

## Run locally or publish

Keep these files together when opening the app locally or uploading it to a static host such as GitHub Pages or Netlify.

| Path | Purpose |
| --- | --- |
| `index.html` | Photos and Video tabs, controls, previews, and export panels. |
| `app.js` | App startup and tab switching. |
| `js/tracing.js` | Image cleanup, contour tracing, and Bézier fitting. |
| `js/settings.js` | Shared settings, background controls, and the setting finder. |
| `js/photos.js` | Photo upload, cropping, manual editing, and the photo workflow. |
| `js/video.js` | Video frame sampling, tracing progress, and playback. |
| `js/video-timeline.js` | Source playback position, trim handles, and precise timing fields. |
| `js/prep.js` | Photo and video preparation controls and preview filters. |
| `js/projects.js` | Saving and restoring project settings and edits. |
| `js/trace-worker.js` | Video frame processing in a background worker. |
| `js/exports.js` | Desmos LaTeX, SVG, and shared download helpers. |
| `js/mp4.js` | MP4 encoding, audio trimming, and playback checks. |
| `js/preview.js` | Preview zoom, fullscreen, comparison divider, and the example trace. |
| `js/diagnostics.js` | Contour inspector, fitting-error and coordinate overlays, export summaries, and video change markers. |
| `js/source.js` | File drop zones and source thumbnails. |
| `math-pattern.png`, `math-pattern-dark.png` | Decorative background tiles for the light and dark themes. |
| `styles.css` | Responsive layout and independently scrolling panels on wide screens. |
| `vendor/` | The MP4 encoder and polygon triangulation bundles with their licenses. Include this folder when publishing. |

MP4 export uses [Mediabunny 1.66.5](https://www.npmjs.com/package/mediabunny/v/1.66.5) under MPL-2.0. See the [bundled license](vendor/mediabunny-LICENSE.txt). Filled polygons use Earcut 3.0.2 under the [ISC license](vendor/earcut-LICENSE.txt).
