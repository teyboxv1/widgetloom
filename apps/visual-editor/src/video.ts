import type { StreamState } from "@widgetloom/protocol";
import { send } from "./vscode";

const PROBE_CODEC = "avc1.42E01F";

/** Research Q13: can this webview decode H.264 with WebCodecs? Reported to the host once. */
export async function reportVideoSupport(): Promise<void> {
  if (typeof VideoDecoder === "undefined") {
    send({ kind: "videoSupport", h264: false, detail: "WebCodecs VideoDecoder is not available" });
    return;
  }
  try {
    const r = await VideoDecoder.isConfigSupported({ codec: PROBE_CODEC, optimizeForLatency: true });
    send({ kind: "videoSupport", h264: !!r.supported, detail: `VideoDecoder ${PROBE_CODEC}: ${r.supported ? "supported" : "not supported"}` });
  } catch (e) {
    send({ kind: "videoSupport", h264: false, detail: `VideoDecoder check failed: ${(e as Error).message}` });
  }
}

/**
 * Decodes the device's H.264 access units and paints them on a canvas.
 * Lives outside React: chunks arrive at up to 60/s and never touch the store.
 */
interface Chunk {
  data: Uint8Array;
  key: boolean;
  timestamp: number;
}

/** Frames held while the decoder is being set up (the stream's only key frame is usually among them). */
const MAX_PENDING = 240;
/** Decode queue length at which we give up catching up and start again from a key frame. */
const MAX_QUEUE = 30;

class LiveVideo {
  private decoder: VideoDecoder | undefined;
  private config: VideoDecoderConfig | undefined;
  private configuring: Promise<void> | undefined;
  private pending: Chunk[] = [];
  private canvas: HTMLCanvasElement | undefined;
  private waitingForKey = true;
  private lastFrame: VideoFrame | undefined;
  private statsTimer: number | undefined;
  private lastKeyRequest = 0;
  decoded = 0;
  errors = 0;
  width = 0;
  height = 0;

  attach(canvas: HTMLCanvasElement | null): void {
    this.canvas = canvas ?? undefined;
    if (this.canvas && this.lastFrame) this.paint(this.lastFrame);
  }

  setState(state: StreamState): void {
    if (state.status !== "live" || !state.codec || !state.width || !state.height) {
      this.reset();
      return;
    }
    if (this.config?.codec === state.codec && this.config.codedWidth === state.width && this.config.codedHeight === state.height) return;
    this.reset();
    const config: VideoDecoderConfig = { codec: state.codec, codedWidth: state.width, codedHeight: state.height, optimizeForLatency: true };
    this.config = config;
    this.configuring = (async () => {
      const support = await VideoDecoder.isConfigSupported(config).catch(() => ({ supported: false }));
      if (this.config !== config) return;
      if (!support.supported) {
        this.config = undefined;
        send({ kind: "videoSupport", h264: false, detail: `VideoDecoder ${config.codec}: not supported` });
        return;
      }
      this.createDecoder();
      this.statsTimer = window.setInterval(() => {
        send({ kind: "videoStats", decoded: this.decoded, errors: this.errors, width: this.width, height: this.height });
      }, 1000);
    })().finally(() => {
      if (this.config !== config) return;
      this.configuring = undefined;
      const pending = this.pending;
      this.pending = [];
      const lastKey = pending.map((c) => c.key).lastIndexOf(true);
      if (lastKey < 0) this.requestKeyFrame();
      for (const c of pending.slice(Math.max(0, lastKey))) this.decode(c.data, c.key, c.timestamp);
    });
  }

  decode(data: Uint8Array, key: boolean, timestamp: number): void {
    if (this.configuring) {
      if (key) this.pending = [];
      if (this.pending.length < MAX_PENDING) this.pending.push({ data, key, timestamp });
      return;
    }
    const decoder = this.decoder;
    if (!decoder || decoder.state !== "configured") return;
    if (!key && (this.waitingForKey || decoder.decodeQueueSize > MAX_QUEUE)) {
      // A delta frame without its references only decodes into garbage.
      this.waitingForKey = true;
      this.requestKeyFrame();
      return;
    }
    this.waitingForKey = false;
    try {
      decoder.decode(new EncodedVideoChunk({ type: key ? "key" : "delta", timestamp, data }));
    } catch {
      this.errors++;
      this.waitingForKey = true;
    }
  }

  private createDecoder(): void {
    this.decoder = new VideoDecoder({
      output: (frame) => {
        this.decoded++;
        this.width = frame.displayWidth;
        this.height = frame.displayHeight;
        this.lastFrame?.close();
        this.lastFrame = frame;
        this.paint(frame);
      },
      error: () => {
        // A decode error closes the decoder: start a new one from the next key frame.
        this.errors++;
        this.waitingForKey = true;
        if (this.config) this.createDecoder();
        this.requestKeyFrame();
      },
    });
    this.decoder.configure(this.config!);
    this.waitingForKey = true;
  }

  private requestKeyFrame(): void {
    if (Date.now() - this.lastKeyRequest < 2000) return;
    this.lastKeyRequest = Date.now();
    send({ kind: "videoKeyFrame" });
  }

  private paint(frame: VideoFrame): void {
    const canvas = this.canvas;
    if (!canvas) return;
    if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) {
      canvas.width = frame.displayWidth;
      canvas.height = frame.displayHeight;
    }
    canvas.getContext("2d")?.drawImage(frame, 0, 0);
  }

  private reset(): void {
    window.clearInterval(this.statsTimer);
    this.statsTimer = undefined;
    if (this.decoder && this.decoder.state !== "closed") this.decoder.close();
    this.decoder = undefined;
    this.config = undefined;
    this.configuring = undefined;
    this.pending = [];
    this.lastFrame?.close();
    this.lastFrame = undefined;
  }
}

export const liveVideo = new LiveVideo();
