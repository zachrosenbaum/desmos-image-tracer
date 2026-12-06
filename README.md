# Image to Bézier

Turn photos and MP4 clips into parametric Bézier curves for the Desmos Graphing Calculator. The app also exports traced outlines as SVG or PNG and renders traced clips as MP4. Media files are processed in your browser.

## Quick start

1. Open `index.html` in a modern browser. The app requires no installation or build step.
2. Pick **Photos** or **Video** and choose a source file.
3. Adjust the trace using the preview. Use **Find a setting** to jump to controls, or open the settings guide in either tab for suggested starting values.
4. Use the export controls to copy LaTeX or download a file.

## Trace a photo

- Start with a sharp PNG or JPEG. Use **Side by side** or **Show source overlay** to compare the trace against the original.
- For ink drawings and silhouettes, start in monochrome. Adjust **Brightness threshold** to capture more or less detail. Enable **Trace light areas** for a bright subject on a dark background.
- Enable **Trace in color** for artwork with distinct color regions. Start with six colors, then merge similar colors or remove unwanted colors in **Color cleanup**.
- Use **Remove background** for a plain backdrop. Try **Automatic** first, or choose **Pick a color** and adjust its tolerance. In the preview, open **Manual background tool** to erase or restore specific areas with the brush.
- Use **Crop image** to trim unwanted margins. For finer control, **Hyperadvanced settings** can remove tiny shapes, close gaps, adjust mask thickness, adapt to uneven lighting, preserve sharp turns, or follow stroke centerlines. **Show tracing mask** helps you see which pixels are being traced.

## Trace a video

Upload an MP4 and set **Start**, **End**, and **FPS**. Times are in seconds. A blank **End** uses the end of the source clip. Use **Preview a frame** to check the settings at a specific timestamp before tracing the clip.

| Preset | When to use it |
| --- | --- |
| **Outlines only** | Simple silhouettes where interior holes can be omitted. |
| **Low** | A first pass with fewer curves and a smaller Desmos export. |
| **Perfect** | Native-resolution tracing with no curve cap. It takes more time and memory. |
| **Custom** | Adjust brightness, simplification, curve budget, crop, and Hyperadvanced settings. |

**Reduce flicker** smooths small changes between frames. Color tracing uses a shared palette for the clip. While a clip is tracing, **Cancel tracing** keeps any completed frames for preview and export.

## Export and open in Desmos

| Export | Result |
| --- | --- |
| **Copy outline** | One Desmos expression for the full photo outline. |
| **Copy all colors** | RGB definitions and grouped curve expressions for each color. Assign the matching colors in Desmos. |
| **Download LaTeX** | A text file with the photo equations and a background polygon. |
| **Copy animation** | Frame data and expressions for an animation controlled by the `F` slider. |
| **SVG** | Vector paths for the photo or the selected video frame. |
| **PNG** | A transparent photo cutout or standalone outline at the original crop size. |
| **MP4** | The traced clip, with an option to include the original audio for the selected time range. |

Paste each exported line into its own expression in Desmos. For video, set the `F` slider from **1** to the exported frame count, with a step of **1**, then press play. Short clips, lower FPS, and a smaller curve budget help keep the graph responsive.

MP4 export requires a browser with H.264 encoding support. It uses the cropped source dimensions where possible, up to a 1920 × 1080 frame for landscape video or 1080 × 1920 for portrait video.

## Run locally or publish

Keep these files together when opening the app locally or uploading it to a static host such as GitHub Pages or Netlify.

| Path | Purpose |
| --- | --- |
| `index.html` | Photos and Video tabs, controls, previews, and export panels. |
| `app.js` | Image processing, contour tracing, Bézier fitting, and export logic. |
| `styles.css` | Responsive layout and independently scrolling panels on wide screens. |
| `vendor/` | The MP4 encoder bundle and its license. Include this folder when publishing. |

MP4 export uses [Mediabunny 1.66.5](https://www.npmjs.com/package/mediabunny/v/1.66.5) under MPL-2.0. See the [bundled license](vendor/mediabunny-LICENSE.txt).
