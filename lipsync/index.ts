import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_MOTION_PHYSICS,
  SMOOTHNESS_PRESETS,
  normalizeSmoothness,
  sanitizeMotionPhysics,
  type MotionPhysicsConfig,
  type SmoothnessPreset,
} from '../contracts/physics.js';
import type {
  AudioLipSyncInput,
  AudioLipSyncOutput,
  LipSyncEnginePlugin,
  PhonemeLipSyncOutput,
  StreamingAudioChunkOutput,
  StreamingAudioEndOutput,
  StreamingAudioLipSyncSessionHandle,
  StreamingAudioSessionOptions,
  TextLipSyncInput,
  TextLipSyncOutput,
} from '../contracts/plugin.js';
import type { AvatarPose, PhonemeItem, StrictTimedPoseFrame } from '../contracts/pose.js';

const require = createRequire(import.meta.url);
// Resolve relative to this module so the plugin folder works regardless of process.cwd() or host directory.
const enginePath = fileURLToPath(new URL('./core/lipsync_core.cjs', import.meta.url));

export type {
  AudioLipSyncInput,
  AudioLipSyncOutput,
  AvatarPose,
  LipSyncEnginePlugin,
  MotionPhysicsConfig,
  PhonemeItem,
  PhonemeLipSyncOutput,
  SmoothnessPreset,
  StreamingAudioChunkOutput,
  StreamingAudioEndOutput,
  StreamingAudioLipSyncSessionHandle,
  StreamingAudioSessionOptions,
  StrictTimedPoseFrame as TimedFrame,
  TextLipSyncInput,
  TextLipSyncOutput,
};

export { DEFAULT_MOTION_PHYSICS, SMOOTHNESS_PRESETS, normalizeSmoothness, sanitizeMotionPhysics };

interface MotionTrackHandle {
  duration: number;
  sample(ms: number): AvatarPose;
}

interface AvatarStreamInstance {
  duration: number;
  smoothness: SmoothnessPreset;
  start(opts?: Record<string, unknown>): AvatarStreamInstance;
  pushText(text: string, opts?: Record<string, unknown>): AvatarStreamInstance;
  pushPhonemes(items: PhonemeItem[]): AvatarStreamInstance;
  pushPCM(chunk: Uint8Array | Float32Array): AvatarStreamInstance;
  end(): AvatarStreamInstance;
  sample(tMs: number): AvatarPose;
  filterPose(raw: AvatarPose, dtMs: number): AvatarPose;
  motionPlayer(options?: Record<string, unknown>): MotionTrackHandle;
  motionTrack(options?: Record<string, unknown>): MotionTrackHandle;
  resetPhysics(): AvatarStreamInstance;
}

interface AvatarEngineCoreStatic {
  Stream: new (opts?: Record<string, unknown>) => AvatarStreamInstance;
  readWav: (buffer: ArrayBuffer) => {
    sampleRate: number;
    length: number;
    read: (from: number, count: number) => Float32Array;
  };
  detect: (text: string) => string;
  version: string;
  languages: readonly string[];
  visemes: readonly string[];
  smoothnessPresets: readonly SmoothnessPreset[];
  textVisemes: (text: string, lang?: string) => string;
  ipaVisemes: (ipa: string) => string;
}

const AvatarCore = require(enginePath) as AvatarEngineCoreStatic;

export function getEngineVersion(): string {
  return AvatarCore.version || '1.2.0';
}

export function getSupportedLanguages(): readonly string[] {
  return AvatarCore.languages;
}

export function getSupportedVisemes(): readonly string[] {
  return AvatarCore.visemes;
}

export function getSupportedSmoothnessPresets(): readonly SmoothnessPreset[] {
  return AvatarCore.smoothnessPresets ?? SMOOTHNESS_PRESETS;
}

export function detectLanguage(text: string): string {
  return AvatarCore.detect(text);
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function sampleStreamFrames(
  stream: AvatarStreamInstance,
  durationMs: number,
  fps: number,
  physics: MotionPhysicsConfig
): StrictTimedPoseFrame[] {
  const clampedFps = Math.min(60, Math.max(10, Math.round(fps || 30)));
  const stepMs = 1000 / clampedFps;
  const frames: StrictTimedPoseFrame[] = [];
  const maxFrames = 6000;
  const track = stream.motionTrack(physics as unknown as Record<string, unknown>);
  for (let t = 0; t <= durationMs && frames.length < maxFrames; t += stepMs) {
    const pose = track.sample(t);
    frames.push({
      atMs: Math.round(t),
      open: round3(pose.open),
      jaw: round3(pose.jaw ?? pose.open),
      wide: round3(pose.wide),
      pucker: round3(pose.pucker),
      seal: round3(pose.seal),
      bite: round3(pose.bite),
      key: pose.key,
      power: round3(pose.power),
    });
  }
  return frames;
}

export function generateTextLipSync(input: TextLipSyncInput): TextLipSyncOutput {
  const cleanText = String(input.text || '').trim();
  if (!cleanText) {
    throw new Error('Text is required');
  }
  if (cleanText.length > 8000) {
    throw new Error('Text exceeds 8000 characters');
  }
  const langRequested = typeof input.lang === 'string' && input.lang ? input.lang.toLowerCase() : 'auto';
  const langDetected = langRequested === 'auto' ? AvatarCore.detect(cleanText) : langRequested;
  const rate =
    typeof input.rate === 'number' && Number.isFinite(input.rate)
      ? Math.min(2.5, Math.max(0.5, input.rate))
      : 1;
  const fps =
    typeof input.fps === 'number' && Number.isFinite(input.fps)
      ? Math.min(60, Math.max(10, Math.round(input.fps)))
      : 30;
  const physics = sanitizeMotionPhysics(input.motionPhysics, DEFAULT_MOTION_PHYSICS);
  const smoothness = input.smoothness !== undefined ? normalizeSmoothness(input.smoothness) : physics.smoothness;
  const effectivePhysics: MotionPhysicsConfig = { ...physics, smoothness };

  const stream = new AvatarCore.Stream({
    clock: () => 0,
    bufferMs: 0,
    leadMs: 0,
    maxAheadMs: 600000,
    smoothness,
  });
  stream
    .start({ lang: langRequested, rate, smoothness, originMs: 0 })
    .pushText(cleanText, { final: true })
    .end();

  const durationMs = Math.round(stream.duration);
  const visemes = AvatarCore.textVisemes(cleanText, langRequested);
  const includeFrames = input.includeFrames !== false;
  const frames = includeFrames ? sampleStreamFrames(stream, durationMs, fps, effectivePhysics) : undefined;

  return {
    langRequested,
    langDetected,
    rate,
    fps,
    smoothness,
    motionPhysics: effectivePhysics,
    durationMs,
    visemes,
    framesCount: frames ? frames.length : Math.ceil((durationMs / 1000) * fps),
    ...(frames ? { frames } : {}),
  };
}

export function generateTextLipSyncWithWordTimings(input: TextLipSyncInput): TextLipSyncOutput & {
  wordTimingsMs: number[];
} {
  const cleanText = String(input.text || '').trim();
  if (!cleanText) {
    throw new Error('Text is required');
  }
  const langRequested = typeof input.lang === 'string' && input.lang ? input.lang.toLowerCase() : 'auto';
  const langDetected = langRequested === 'auto' ? AvatarCore.detect(cleanText) : langRequested;
  const rate =
    typeof input.rate === 'number' && Number.isFinite(input.rate)
      ? Math.min(2.5, Math.max(0.5, input.rate))
      : 1;
  const fps =
    typeof input.fps === 'number' && Number.isFinite(input.fps)
      ? Math.min(60, Math.max(10, Math.round(input.fps)))
      : 60;
  const physics = sanitizeMotionPhysics(input.motionPhysics, DEFAULT_MOTION_PHYSICS);
  const smoothness = input.smoothness !== undefined ? normalizeSmoothness(input.smoothness) : physics.smoothness;
  const effectivePhysics: MotionPhysicsConfig = { ...physics, smoothness };

  const stream = new AvatarCore.Stream({
    clock: () => 0,
    bufferMs: 0,
    leadMs: 0,
    maxAheadMs: 600000,
    smoothness,
  });
  stream.start({ lang: langRequested, rate, smoothness, originMs: 0 });
  const words = cleanText.split(/\s+/).filter(Boolean);
  const wordTimingsMs: number[] = [];
  for (let i = 0; i < words.length; i++) {
    wordTimingsMs.push(Math.round(stream.duration));
    stream.pushText(words[i] + (i < words.length - 1 ? ' ' : ''), { final: i === words.length - 1 });
  }
  stream.end();

  const durationMs = Math.round(stream.duration);
  const frames = sampleStreamFrames(stream, durationMs, fps, effectivePhysics);
  return {
    langRequested,
    langDetected,
    rate,
    fps,
    smoothness,
    motionPhysics: effectivePhysics,
    durationMs,
    visemes: AvatarCore.textVisemes(cleanText, langRequested),
    framesCount: frames.length,
    frames,
    wordTimingsMs,
  };
}

export function generatePhonemeLipSync(
  items: PhonemeItem[],
  fps = 30,
  smoothnessInput?: SmoothnessPreset | string,
  motionPhysicsInput?: Partial<MotionPhysicsConfig>
): PhonemeLipSyncOutput {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('At least one phoneme item is required');
  }
  if (items.length > 4096) {
    throw new Error('Phoneme items exceed 4096 limit');
  }
  const safeFps = Math.min(60, Math.max(10, Math.round(fps || 30)));
  const physics = sanitizeMotionPhysics(motionPhysicsInput, DEFAULT_MOTION_PHYSICS);
  const smoothness = smoothnessInput !== undefined ? normalizeSmoothness(smoothnessInput) : physics.smoothness;
  const effectivePhysics: MotionPhysicsConfig = { ...physics, smoothness };

  const stream = new AvatarCore.Stream({
    clock: () => 0,
    bufferMs: 0,
    leadMs: 0,
    maxAheadMs: 600000,
    smoothness,
  });
  stream.start({ originMs: 0, smoothness }).pushPhonemes(items).end();
  const durationMs = Math.round(stream.duration);
  const frames = sampleStreamFrames(stream, durationMs, safeFps, effectivePhysics);
  return {
    fps: safeFps,
    smoothness,
    motionPhysics: effectivePhysics,
    durationMs,
    framesCount: frames.length,
    frames,
  };
}

export function generateAudioLipSync(input: AudioLipSyncInput): AudioLipSyncOutput {
  if (!input.audioBase64 || typeof input.audioBase64 !== 'string') {
    throw new Error('audioBase64 is required');
  }
  const buf = Buffer.from(input.audioBase64, 'base64');
  if (buf.byteLength === 0 || buf.byteLength > 6 * 1024 * 1024) {
    throw new Error('Audio payload must be between 1 byte and 6 MB');
  }

  const fps = Math.min(60, Math.max(10, Math.round(input.fps || 30)));
  const physics = sanitizeMotionPhysics(input.motionPhysics, DEFAULT_MOTION_PHYSICS);
  const smoothness = input.smoothness !== undefined ? normalizeSmoothness(input.smoothness) : physics.smoothness;
  const effectivePhysics: MotionPhysicsConfig = { ...physics, smoothness };

  const stream = new AvatarCore.Stream({
    clock: () => 0,
    bufferMs: 0,
    leadMs: 0,
    maxAheadMs: 600000,
    smoothness,
  });

  let sampleRate = input.sampleRate || 16000;
  if (input.isWav || (buf.byteLength >= 12 && buf.toString('ascii', 0, 4) === 'RIFF')) {
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const decoded = AvatarCore.readWav(ab);
    sampleRate = decoded.sampleRate;
    stream.start({ sampleRate, format: 'f32le', smoothness, originMs: 0 });
    const chunkSamples = Math.round(sampleRate * 0.02);
    for (let offset = 0; offset < decoded.length; offset += chunkSamples) {
      stream.pushPCM(decoded.read(offset, chunkSamples));
    }
    stream.end();
  } else {
    const format = input.format === 'f32le' ? 'f32le' : 's16le';
    stream.start({ sampleRate, format, smoothness, originMs: 0 });
    stream.pushPCM(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
    stream.end();
  }

  const durationMs = Math.round(stream.duration);
  const frames = sampleStreamFrames(stream, durationMs, fps, effectivePhysics);
  return {
    sampleRate,
    fps,
    smoothness,
    motionPhysics: effectivePhysics,
    durationMs,
    framesCount: frames.length,
    frames,
  };
}

/**
 * Stateful real-time PCM lip-sync session that preserves acoustic spectrum overlap
 * and 240 Hz spring-damper lip inertia across small streaming chunks (e.g. 40–100 ms).
 */
export class StreamingAudioLipSyncSession implements StreamingAudioLipSyncSessionHandle {
  readonly sampleRate: number;
  readonly format: 's16le' | 'f32le';
  readonly fps: number;
  readonly smoothness: SmoothnessPreset;
  readonly motionPhysics: MotionPhysicsConfig;
  private readonly relativeTimestamps: boolean;
  private readonly stepMs: number;
  private stream!: AvatarStreamInstance;
  private player!: MotionTrackHandle;
  private cursorMs = 0;
  private nextSampleMs = 0;
  private emittedFrames = 0;
  private ended = false;

  constructor(options: StreamingAudioSessionOptions = {}) {
    const rawRate =
      typeof options.sampleRate === 'number' && Number.isFinite(options.sampleRate)
        ? Math.round(options.sampleRate)
        : 16000;
    this.sampleRate = Math.min(96000, Math.max(8000, rawRate));
    this.format = options.format === 'f32le' ? 'f32le' : 's16le';
    this.fps =
      typeof options.fps === 'number' && Number.isFinite(options.fps)
        ? Math.min(60, Math.max(10, Math.round(options.fps)))
        : 45;
    this.stepMs = 1000 / this.fps;
    const physics = sanitizeMotionPhysics(options.motionPhysics, DEFAULT_MOTION_PHYSICS);
    this.smoothness =
      options.smoothness !== undefined ? normalizeSmoothness(options.smoothness) : physics.smoothness;
    // Live streaming cannot look ahead into future audio that hasn't arrived yet;
    // setting leadMs = 0 avoids premature mouth closing at the tail of every 40–100 ms chunk.
    this.motionPhysics = { ...physics, smoothness: this.smoothness, leadMs: 0 };
    this.relativeTimestamps = Boolean(options.relativeTimestamps);
    this.initPipeline();
  }

  private initPipeline(): void {
    this.cursorMs = 0;
    this.nextSampleMs = 0;
    this.emittedFrames = 0;
    this.ended = false;
    this.stream = new AvatarCore.Stream({
      clock: () => this.cursorMs,
      bufferMs: 0,
      leadMs: 0,
      maxAheadMs: 600000,
      historyMs: 4000,
      smoothness: this.smoothness,
    });
    this.stream.start({
      sampleRate: this.sampleRate,
      format: this.format,
      smoothness: this.smoothness,
      originMs: 0,
    });
    this.player = this.stream.motionPlayer(this.motionPhysics as unknown as Record<string, unknown>);
  }

  get totalDurationMs(): number {
    return Math.round(this.stream.duration);
  }

  get totalFramesCount(): number {
    return this.emittedFrames;
  }

  get isEnded(): boolean {
    return this.ended;
  }

  private sampleUntil(targetEndMs: number, baseMs: number): StrictTimedPoseFrame[] {
    const frames: StrictTimedPoseFrame[] = [];
    const maxChunkFrames = 2400;
    while (this.nextSampleMs <= targetEndMs + 0.001 && frames.length < maxChunkFrames) {
      const t = this.nextSampleMs;
      const pose = this.player.sample(t);
      const atMs = this.relativeTimestamps ? Math.max(0, Math.round(t - baseMs)) : Math.round(t);
      frames.push({
        atMs,
        open: round3(pose.open),
        jaw: round3(pose.jaw ?? pose.open),
        wide: round3(pose.wide),
        pucker: round3(pose.pucker),
        seal: round3(pose.seal),
        bite: round3(pose.bite),
        key: pose.key,
        power: round3(pose.power),
      });
      this.nextSampleMs += this.stepMs;
      this.cursorMs = this.nextSampleMs;
      this.emittedFrames++;
    }
    return frames;
  }

  pushChunk(input: Buffer | Uint8Array | string): StreamingAudioChunkOutput {
    if (this.ended) {
      this.initPipeline();
    }
    const bytes =
      typeof input === 'string'
        ? Buffer.from(input, 'base64')
        : input instanceof Uint8Array
          ? input
          : Buffer.from(input);

    if (bytes.byteLength === 0 || bytes.byteLength > 2 * 1024 * 1024) {
      throw new Error('Streaming PCM chunk must be between 1 byte and 2 MB');
    }

    const prevDurationMs = this.stream.duration;
    const baseMs = this.nextSampleMs;
    this.stream.pushPCM(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    const endDurationMs = this.stream.duration;
    const frames = this.sampleUntil(endDurationMs, baseMs);

    const chunkStartMs = Math.round(prevDurationMs);
    const chunkEndMs = Math.round(endDurationMs);
    const chunkDurationMs = Math.max(0, chunkEndMs - chunkStartMs);

    return {
      sampleRate: this.sampleRate,
      format: this.format,
      fps: this.fps,
      smoothness: this.smoothness,
      chunkStartMs,
      chunkEndMs,
      chunkDurationMs,
      durationMs: chunkEndMs,
      framesCount: frames.length,
      frames,
    };
  }

  end(): StreamingAudioEndOutput {
    if (this.ended) {
      return {
        sampleRate: this.sampleRate,
        format: this.format,
        fps: this.fps,
        smoothness: this.smoothness,
        durationMs: this.totalDurationMs,
        framesCount: 0,
        frames: [],
      };
    }
    const baseMs = this.nextSampleMs;
    this.stream.end();
    const frames = this.sampleUntil(this.stream.duration, baseMs);
    this.ended = true;
    return {
      sampleRate: this.sampleRate,
      format: this.format,
      fps: this.fps,
      smoothness: this.smoothness,
      durationMs: this.totalDurationMs,
      framesCount: frames.length,
      frames,
    };
  }

  reset(): void {
    this.initPipeline();
  }
}

export function createStreamingAudioLipSyncSession(
  options: StreamingAudioSessionOptions = {}
): StreamingAudioLipSyncSession {
  return new StreamingAudioLipSyncSession(options);
}

export const defaultLipSyncPlugin: LipSyncEnginePlugin = {
  getEngineVersion,
  getSupportedLanguages,
  getSupportedVisemes,
  getSupportedSmoothnessPresets,
  detectLanguage,
  generateTextLipSync,
  generateTextLipSyncWithWordTimings,
  generatePhonemeLipSync,
  generateAudioLipSync,
  createStreamingAudioLipSyncSession,
};
