"use strict";

function createVideoTraceWorker(signal) {
  if (typeof Worker !== "function" || signal.aborted) return null;
  const code = `
    const traceCore = (${createTraceCore.toString()})();
    let previous;
    self.onmessage = ({ data: { pixels, settings, palette } }) => {
      try {
        const result = traceCore.traceVideoFrame(pixels, settings, palette, previous);
        if (settings.stabilize) previous = result.data;
        self.postMessage({ groups: result.groups, errors: result.errors, mask: settings.captureMask ? result.mask : null },
          settings.captureMask ? [result.mask.buffer] : []);
      } catch (error) {
        self.postMessage({ error: error.message || String(error) });
      }
    };
  `;
  let worker;
  const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
  try {
    worker = new Worker(url);
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
  let pending;
  let closed = false;

  function close() {
    if (closed) return;
    closed = true;
    worker.terminate();
    URL.revokeObjectURL(url);
    signal.removeEventListener("abort", abort);
  }
  function abort() {
    pending?.reject(signal.reason);
    pending = undefined;
    close();
  }
  worker.addEventListener("message", ({ data }) => {
    const request = pending;
    pending = undefined;
    if (data.error) request?.reject(new Error(data.error));
    else request?.resolve(data);
  });
  worker.addEventListener("error", event => {
    event.preventDefault();
    const error = new Error("Background tracing could not start.");
    error.workerUnavailable = true;
    pending?.reject(error);
    pending = undefined;
    close();
  });
  signal.addEventListener("abort", abort, { once: true });
  return {
    trace(pixels, settings, palette) {
      return new Promise((resolve, reject) => {
        if (closed) {
          const error = new Error("Background tracing is unavailable.");
          error.workerUnavailable = true;
          reject(signal.aborted ? signal.reason : error);
          return;
        }
        pending = { resolve, reject };
        worker.postMessage({ pixels, settings, palette });
      });
    },
    close,
  };
}
