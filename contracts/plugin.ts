import type { AvatarAppearanceConfig } from './appearance.js';
import type { MotionPhysicsConfig, SmoothnessPreset } from './physics.js';
import type { AvatarPose, PhonemeItem, StrictTimedPoseFrame, TimedPoseFrame } from './pose.js';

export interface AvatarTransportTextRequest {
  text: string;
  lang?: string;
  rate?: number;
  fps?: number;
  smoothness?: string;
  motionPhysics?: Partial<MotionPhysicsConfig> | Record<string, unknown>;
  token?: string | null;
  apiKey?: string | null;
  apiBase?: string;
}

export interface AvatarTransportTextResponse {
  durationMs: number;
  frames: TimedPoseFrame[];
}

export interface AvatarTransportProfileRequest {
  apiKey?: string | null;
  avatarId?: string;
  apiBase?: string;
}

/**
 * Optional host-provided network adapter.
 * Keeps the core avatar renderer 100% independent of host URLs, auth headers, and API keys.
 */
export interface AvatarTransportAdapter {
  synthesizeText?(request: AvatarTransportTextRequest): Promise<AvatarTransportTextResponse>;
  resolveProfile?(request: AvatarTransportProfileRequest): Promise<AvatarAppearanceConfig>;
}

export interface PosePlayerOptions {
  clock?: () => number;
  bufferMs?: number;
  leadMs?: number;
  maxAheadMs?: number;
  apiBase?: string;
  apiKey?: string;
  transport?: AvatarTransportAdapter;
}

export interface AvatarEngineOptions extends PosePlayerOptions {
  renderer?: 'webgl' | 'canvas';
  autoplay?: boolean;
  motion?: boolean;
  idleFps?: number;
  motionPhysics?: Partial<MotionPhysicsConfig> | Record<string, unknown>;
  appearance?: AvatarAppearanceConfig;
}

export interface AvatarMotionTrack {
  duration: number;
  sample(ms: number): AvatarPose;
}

export interface AvatarEngineInstance {
  clock: () => number;
  limit: number;
  motionPhysics?: Partial<MotionPhysicsConfig> | Record<string, unknown>;
  readonly state: string;
  readonly duration: number;
  readonly position: number;
  readonly bufferedMs: number;
  connect(url: string, options?: { protocols?: string | string[]; retries?: number }): AvatarEngineInstance;
  disconnect(): AvatarEngineInstance;
  start(opts?: Record<string, unknown>): AvatarEngineInstance;
  pushText(text: string, opts?: Record<string, unknown>): AvatarEngineInstance;
  end(): AvatarEngineInstance;
  stop(): AvatarEngineInstance;
  pause(): AvatarEngineInstance;
  resume(): AvatarEngineInstance;
  loadFrames(
    frames: TimedPoseFrame[],
    options?: {
      durationMs?: number;
      originMs?: number | null;
      append?: boolean;
      streaming?: boolean;
      offsetMs?: number;
    }
  ): AvatarEngineInstance;
  pushFrames(
    frames: TimedPoseFrame[],
    options?: {
      durationMs?: number;
      originMs?: number | null;
      offsetMs?: number;
      append?: boolean;
      streaming?: boolean;
    }
  ): AvatarEngineInstance;
  speakText(
    text: string,
    opts?: {
      lang?: string;
      rate?: number;
      fps?: number;
      smoothness?: string;
      motionPhysics?: Partial<MotionPhysicsConfig> | Record<string, unknown>;
      token?: string | null;
      apiKey?: string | null;
    }
  ): Promise<{ durationMs: number; framesCount: number }>;
  sample(tMs: number): AvatarPose;
  render(pose: AvatarPose, ms?: number): void;
  setMotionPhysics(opts?: Partial<MotionPhysicsConfig> | Record<string, unknown>): AvatarEngineInstance;
  setAppearance(config: Partial<AvatarAppearanceConfig>): Promise<AvatarEngineInstance>;
  getAppearance(): AvatarAppearanceConfig;
  loadProfile(opts?: { apiKey?: string; avatarId?: string; apiBase?: string }): Promise<AvatarAppearanceConfig>;
  setGaze(x?: number, y?: number): AvatarEngineInstance;
  setTint(hex: string, strength?: number): AvatarEngineInstance;
  setTexture(
    src: HTMLCanvasElement | Blob | string | null,
    opts?: { strength?: number }
  ): Promise<AvatarEngineInstance>;
  on(event: string, fn: (payload?: unknown) => void): () => void;
  stats(): { renderer: string; points: number; fps: number; bufferedMs: number };
  destroy(): void;
}

export interface AvatarEngineConstructor {
  new (canvas: HTMLCanvasElement | string, opts?: AvatarEngineOptions | Record<string, unknown>): AvatarEngineInstance;
  languages: readonly string[];
  visemes: readonly string[];
  smoothnessPresets?: readonly string[];
  version: string;
  defaultAppearance?: AvatarAppearanceConfig;
}

export interface TextLipSyncInput {
  text: string;
  lang?: string;
  rate?: number;
  fps?: number;
  smoothness?: SmoothnessPreset | string;
  motionPhysics?: Partial<MotionPhysicsConfig>;
  includeFrames?: boolean;
}

export interface TextLipSyncOutput {
  langRequested: string;
  langDetected: string;
  rate: number;
  fps: number;
  smoothness: SmoothnessPreset;
  motionPhysics: MotionPhysicsConfig;
  durationMs: number;
  visemes: string;
  framesCount: number;
  frames?: StrictTimedPoseFrame[];
}

export interface PhonemeLipSyncOutput {
  fps: number;
  smoothness: SmoothnessPreset;
  motionPhysics: MotionPhysicsConfig;
  durationMs: number;
  framesCount: number;
  frames: StrictTimedPoseFrame[];
}

export interface AudioLipSyncInput {
  audioBase64: string;
  isWav?: boolean;
  sampleRate?: number;
  format?: 's16le' | 'f32le';
  fps?: number;
  smoothness?: SmoothnessPreset | string;
  motionPhysics?: Partial<MotionPhysicsConfig>;
}

export interface AudioLipSyncOutput {
  sampleRate: number;
  fps: number;
  smoothness: SmoothnessPreset;
  motionPhysics: MotionPhysicsConfig;
  durationMs: number;
  framesCount: number;
  frames: StrictTimedPoseFrame[];
}

export interface StreamingAudioSessionOptions {
  sampleRate?: number;
  format?: 's16le' | 'f32le';
  fps?: number;
  smoothness?: SmoothnessPreset | string;
  motionPhysics?: Partial<MotionPhysicsConfig>;
  relativeTimestamps?: boolean;
}

export interface StreamingAudioChunkOutput {
  sampleRate: number;
  format: 's16le' | 'f32le';
  fps: number;
  smoothness: SmoothnessPreset;
  chunkStartMs: number;
  chunkEndMs: number;
  chunkDurationMs: number;
  durationMs: number;
  framesCount: number;
  frames: StrictTimedPoseFrame[];
}

export interface StreamingAudioEndOutput {
  sampleRate: number;
  format: 's16le' | 'f32le';
  fps: number;
  smoothness: SmoothnessPreset;
  durationMs: number;
  framesCount: number;
  frames: StrictTimedPoseFrame[];
}

export interface StreamingAudioLipSyncSessionHandle {
  readonly sampleRate: number;
  readonly format: 's16le' | 'f32le';
  readonly fps: number;
  readonly smoothness: SmoothnessPreset;
  readonly motionPhysics: MotionPhysicsConfig;
  readonly totalDurationMs: number;
  readonly totalFramesCount: number;
  readonly isEnded: boolean;
  pushChunk(input: Buffer | Uint8Array | string): StreamingAudioChunkOutput;
  end(): StreamingAudioEndOutput;
  reset(): void;
}

export interface LipSyncEnginePlugin {
  getEngineVersion(): string;
  getSupportedLanguages(): readonly string[];
  getSupportedVisemes(): readonly string[];
  getSupportedSmoothnessPresets(): readonly SmoothnessPreset[];
  detectLanguage(text: string): string;
  generateTextLipSync(input: TextLipSyncInput): TextLipSyncOutput;
  generateTextLipSyncWithWordTimings(
    input: TextLipSyncInput
  ): TextLipSyncOutput & { wordTimingsMs: number[] };
  generatePhonemeLipSync(
    items: PhonemeItem[],
    fps?: number,
    smoothnessInput?: SmoothnessPreset | string,
    motionPhysicsInput?: Partial<MotionPhysicsConfig>
  ): PhonemeLipSyncOutput;
  generateAudioLipSync(input: AudioLipSyncInput): AudioLipSyncOutput;
  createStreamingAudioLipSyncSession(
    options?: StreamingAudioSessionOptions
  ): StreamingAudioLipSyncSessionHandle;
}
