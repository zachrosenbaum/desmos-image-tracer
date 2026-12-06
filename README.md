# Image to Bézier

Turn photos and MP4 videos into Bézier curves for Desmos. The app processes media in your browser and can also export SVG, PNG, and MP4 files.

## Quick start

1. Open `index.html` in a modern browser. No installation or build step is required.
2. Choose **Photos** or **Video**, then select or drop in a file. Use the **Prep** tabs if you want to adjust the source first.
3. For photos, adjust the trace in the sidebar. For videos, set the trim range on the **Clip timeline**, choose a preset, and click **Trace video**. Use **Preview here** to test one frame.
4. Choose **Copy to Desmos** under **Photo export options** or below video playback. Turn off **Simple mode** to see the full photo export panel.

Open **Explanations** for the tracing math and an interactive Bézier example.

## Desmos and downloads

Paste the exported lines as separate expressions. For video, set the `F` slider from **1** to the frame count with a step of **1**. For color traces, assign the exported RGB definitions to their matching graphs. If you export filled regions, enable **Fill** and disable **Lines** on the fill polygons.

Download SVG or PNG for photos, and SVG frames or MP4 for videos. MP4 export can include source audio and requires browser support for H.264 encoding.

## Save or publish

**Save project** downloads your settings and edits. Keep the original media so you can reopen the project later.

For static hosting, publish the app folder with `index.html`, the styles and background images, `app.js`, `js/`, and `vendor/`. The bundled libraries include their license files in `vendor/`.
