"use strict";

const traceMp4 = (() => {
  const { paintOutlinePaths } = traceCore;

  function waitForVideo(video, eventName, signal) {
    return new Promise((resolve, reject) => {
      function finish(error) {
        clearTimeout(timeout);
        video.removeEventListener(eventName, ready);
        video.removeEventListener("error", failed);
        signal.removeEventListener("abort", aborted);
        if (error) reject(error);
        else resolve();
      }
      const ready = () => finish();
      const failed = () => finish(new Error("This MP4 could not be decoded. Try an MP4 encoded with H.264."));
      const aborted = () => finish(signal.reason);
      const timeout = setTimeout(() => finish(new Error("The video took too long to decode.")), 12000);
      if (signal.aborted) {
        aborted();
        return;
      }
      video.addEventListener(eventName, ready);
      video.addEventListener("error", failed);
      signal.addEventListener("abort", aborted);
    });
  }

  function drawMp4Frame(context, groups, width, height, sourceWidth, sourceHeight, fillRegions) {
    context.fillStyle = "#fff";
    context.fillRect(0, 0, width, height);
    context.save();
    context.scale(width / sourceWidth, height / sourceHeight);
    context.lineWidth = Math.max(1, Math.max(sourceWidth, sourceHeight) / 240);
    context.lineCap = "round";
    context.lineJoin = "round";
    paintOutlinePaths(context, groups, fillRegions);
    context.restore();
  }

  let mp4EncoderLoad;

  function loadMp4Encoder() {
    if (globalThis.Mediabunny) return Promise.resolve(globalThis.Mediabunny);
    if (!mp4EncoderLoad) {
      mp4EncoderLoad = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "./vendor/mediabunny-1.66.5.min.js";
        const fail = () => {
          script.remove();
          reject(new Error("The MP4 encoder could not load. Make sure the app’s vendor folder is included."));
        };
        script.addEventListener("load", () => {
          if (globalThis.Mediabunny) resolve(globalThis.Mediabunny);
          else fail();
        }, { once: true });
        script.addEventListener("error", fail, { once: true });
        document.head.append(script);
      }).catch(error => {
        mp4EncoderLoad = undefined;
        throw error;
      });
    }
    return mp4EncoderLoad;
  }

  async function createTracedAudio(encoder, track, start, end) {
    const decoderConfig = await track.getDecoderConfig();
    const codec = await track.getCodec();
    const bitrate = 160000;
    // Keep compatible AAC-LC from the source without decoding or re-encoding it.
    const copyAac = codec === "aac" && decoderConfig?.codec === "mp4a.40.2";
    const exactTrim = !copyAac && decoderConfig && await track.canDecode() &&
      await encoder.canEncodeAudio("aac", {
        numberOfChannels: decoderConfig.numberOfChannels,
        sampleRate: decoderConfig.sampleRate,
        bitrate,
      });

    if (exactTrim) {
      const source = new encoder.AudioSampleSource({ codec: "aac", bitrate });
      return {
        source,
        async write() {
          const sink = new encoder.AudioSampleSink(track);
          const first = await sink.getSample(start);
          const from = first?.timestamp ?? start;
          first?.close();
          let written = 0;
          for await (const sample of sink.samples(from, end)) {
            try {
              const firstFrame = Math.max(0, Math.ceil((start - sample.timestamp) * sample.sampleRate - 1e-6));
              const lastFrame = Math.min(sample.numberOfFrames, Math.floor((end - sample.timestamp) * sample.sampleRate + 1e-6));
              if (lastFrame <= firstFrame) continue;
              const trimmed = sample.trim(firstFrame, lastFrame);
              try {
                trimmed.setTimestamp(Math.max(0, trimmed.timestamp - start));
                await source.add(trimmed);
                written++;
              } finally {
                trimmed.close();
              }
            } finally {
              sample.close();
            }
          }
          return written;
        },
      };
    }

    // AAC can still be copied in browsers that do not provide an AAC encoder.
    if (codec !== "aac" || !decoderConfig) {
      throw new Error("This browser cannot convert the source audio to AAC. Try a browser with AAC encoding support, or turn off Include source audio.");
    }
    const source = new encoder.EncodedAudioPacketSource("aac");
    return {
      source,
      async write() {
        const sink = new encoder.EncodedPacketSink(track);
        const first = await sink.getPacket(start) || await sink.getFirstPacket();
        if (!first) return 0;
        let written = 0;
        for await (const packet of sink.packets(first)) {
          if (packet.timestamp >= end) break;
          if (packet.timestamp + packet.duration <= start) continue;
          const timestamp = Math.max(packet.timestamp, start) - start;
          const duration = Math.min(packet.timestamp + packet.duration, end) - start - timestamp;
          if (duration <= 0) continue;
          await source.add(packet.clone({ timestamp, duration }), written ? undefined : { decoderConfig });
          written++;
        }
        return written;
      },
    };
  }

  async function exportTracedMp4(clip, includeAudio, onProgress) {
    const encoder = await loadMp4Encoder();
    const { frames, width, height, exportWidth = width, exportHeight = height, fps, start, audioEnd, file } = clip;
    const duration = audioEnd - start;
    if (!frames.length || !(duration > 0)) throw new Error("There are no traced frames to export.");
    const canvas = document.createElement("canvas");
    // Even frame dimensions work with H.264 encoders that require 4:2:0 input.
    const scale = Math.min(1, 1920 / Math.max(exportWidth, exportHeight), 1080 / Math.min(exportWidth, exportHeight));
    canvas.width = Math.max(2, Math.round(exportWidth * scale / 2) * 2);
    canvas.height = Math.max(2, Math.round(exportHeight * scale / 2) * 2);
    const context = canvas.getContext("2d", { alpha: false });
    const bitrate = Math.min(12_000_000, Math.max(750_000, canvas.width * canvas.height * fps * 0.4));
    if (!await encoder.canEncodeVideo("avc", { width: canvas.width, height: canvas.height, frameRate: fps, bitrate })) {
      throw new Error("This browser cannot encode H.264 MP4 at this size. Try a smaller trace or a browser with H.264 encoding support.");
    }

    const target = new encoder.BufferTarget();
    const output = new encoder.Output({ format: new encoder.Mp4OutputFormat({ fastStart: "in-memory" }), target });
    const video = new encoder.CanvasSource(canvas, { codec: "avc", bitrate });
    // Leave frameRate unset on the muxed track so the last frame can be shorter.
    output.addVideoTrack(video);
    const input = includeAudio ? new encoder.Input({ source: new encoder.BlobSource(file), formats: encoder.ALL_FORMATS }) : null;

    try {
      const track = await input?.getPrimaryAudioTrack();
      const audio = track ? await createTracedAudio(encoder, track, start, audioEnd) : null;
      if (audio) output.addAudioTrack(audio.source);
      await output.start();

      const writeVideo = async () => {
        for (const [index, groups] of frames.entries()) {
          const timestamp = index / fps;
          const frameDuration = Math.min(1 / fps, duration - timestamp);
          if (frameDuration <= 0) break;
          drawMp4Frame(context, groups, canvas.width, canvas.height, width, height, clip.fillRegions);
          await video.add(timestamp, frameDuration);
          onProgress(index + 1, frames.length);
        }
        video.close();
      };
      const writeAudio = async () => {
        if (!audio) return 0;
        const written = await audio.write();
        audio.source.close();
        return written;
      };
      const [, audioSamples] = await Promise.all([writeVideo(), writeAudio()]);
      await output.finalize();
      if (!target.buffer?.byteLength) throw new Error("The encoder produced an empty MP4.");
      return {
        blob: new Blob([target.buffer], { type: "video/mp4" }),
        hasAudio: audioSamples > 0,
        dimensions: `${canvas.width} × ${canvas.height}`,
      };
    } catch (error) {
      await output.cancel().catch(() => {});
      throw error;
    } finally {
      input?.dispose();
    }
  }

  async function verifyExportedMp4(file, duration) {
    const player = document.createElement("video");
    player.preload = "auto";
    player.muted = true;
    const url = URL.createObjectURL(file);
    const job = new AbortController();
    try {
      const loaded = waitForVideo(player, "loadeddata", job.signal);
      player.src = url;
      await loaded;
      if (!player.videoWidth || Math.abs(player.duration - duration) > 0.1) {
        throw new Error("Unexpected video dimensions or duration.");
      }
    } catch {
      throw new Error("The browser could not play the finished MP4. No file was saved.");
    } finally {
      job.abort();
      player.removeAttribute("src");
      player.load();
      URL.revokeObjectURL(url);
    }
  }

  return {
    waitForVideo, exportTracedMp4, verifyExportedMp4,
  };
})();
