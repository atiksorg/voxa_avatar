import {
  DEFAULT_AVATAR_APPEARANCE,
  sanitizeAvatarAppearance,
  type AvatarAppearanceConfig,
} from '../contracts/appearance.js';
import { SMOOTHNESS_PRESETS } from '../contracts/physics.js';
import type { AvatarEngineOptions } from '../contracts/plugin.js';
import { LANGUAGES, VISEMES, type AvatarPose } from '../contracts/pose.js';
import { clamp, mix, ramp } from './math.js';
import { PosePlayer, REST_POSE } from './player/posePlayer.js';
import { createPortraitRenderer, type PortraitRendererHandle } from './renderer/portraitRenderer.js';

export type { AvatarEngineOptions };
export { PosePlayer, REST_POSE, createPortraitRenderer };

export class AvatarEngine extends PosePlayer {
  static version = '2.1.0-thin';
  static languages = LANGUAGES;
  static visemes = VISEMES;
  static smoothnessPresets = SMOOTHNESS_PRESETS;
  static defaultAppearance = DEFAULT_AVATAR_APPEARANCE;

  canvas: HTMLCanvasElement;
  renderer: PortraitRendererHandle;
  leadMs: number;
  motion: boolean;
  motionPhysics?: Record<string, unknown>;

  private _generation = 0;
  private _target: [number, number] = [0, 0];
  private _gaze: [number, number] = [0, 0];
  private _energy = 0;
  private _smile = 0.35;
  private _pose: AvatarPose = { ...REST_POSE };
  private _prior = 0;
  private _fps = 0;
  private _shift = 0;
  private _idleFps: number;
  private _rendering = false;
  private _raf = 0;
  private _lastTextureUrl: string | null = null;

  constructor(canvas: HTMLCanvasElement | string, options: AvatarEngineOptions = {}) {
    super(options);
    const el =
      typeof canvas === 'string' ? document.querySelector<HTMLCanvasElement>(canvas) : canvas;
    if (!el || typeof el.getContext !== 'function') {
      throw new TypeError('Expected canvas');
    }
    this.canvas = el;
    this.renderer = createPortraitRenderer(el, {
      renderer: options.renderer,
      appearance: options.appearance,
    });
    this.leadMs = typeof options.leadMs === 'number' ? clamp(options.leadMs, -500, 500) : 12;
    this.motion =
      options.motion ??
      (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? !window.matchMedia('(prefers-reduced-motion: reduce)').matches
        : true);
    this.motionPhysics = options.motionPhysics as Record<string, unknown> | undefined;
    this._idleFps = typeof options.idleFps === 'number' ? clamp(options.idleFps, 1, 240) : 30;
    this._frame = this._frame.bind(this);

    // Automatically apply saved user avatar pushed over WebSocket
    this.on('appearance', (payload) => {
      const msg = payload as { config?: AvatarAppearanceConfig } | undefined;
      if (msg?.config) {
        void this.setAppearance(msg.config);
      }
    });

    if (options.appearance?.surface?.textureDataUrl) {
      void this.setAppearance(options.appearance);
    }

    if (options.autoplay !== false) {
      this.run();
    }
  }

  run(): this {
    if (!this._rendering) {
      this._rendering = true;
      this._raf = requestAnimationFrame(this._frame);
    }
    return this;
  }

  suspend(): this {
    this._rendering = false;
    cancelAnimationFrame(this._raf);
    return this;
  }

  setMotionPhysics(options?: Record<string, unknown>): this {
    this.motionPhysics = options && typeof options === 'object' ? { ...options } : undefined;
    return this;
  }

  setGaze(x = 0, y = 0): this {
    this._target = [clamp(x, -1, 1) * 0.5, clamp(y, -1, 1) * 0.5];
    return this;
  }

  getAppearance(): AvatarAppearanceConfig {
    return this.renderer.getAppearance();
  }

  async setAppearance(config: Partial<AvatarAppearanceConfig>): Promise<this> {
    const clean = sanitizeAvatarAppearance(config, DEFAULT_AVATAR_APPEARANCE);
    this.renderer.setAppearance(clean);
    const nextTex = clean.surface.textureDataUrl;
    if (nextTex && nextTex !== this._lastTextureUrl) {
      this._lastTextureUrl = nextTex;
      await this.setTexture(nextTex, { strength: clean.surface.strength });
    } else if (!nextTex) {
      this._lastTextureUrl = null;
      if (clean.surface.tint) {
        this.renderer.repaint(null, clean.surface.strength, clean.surface.tint);
      } else {
        this.renderer.repaint(null, clean.surface.strength, null);
      }
    }
    return this;
  }

  async loadProfile(
    options: { apiKey?: string; avatarId?: string; apiBase?: string } = {}
  ): Promise<AvatarAppearanceConfig> {
    const resolver = this.transport?.resolveProfile;
    if (!resolver) {
      throw new Error('No transport adapter configured for loadProfile()');
    }
    const rawConfig = await resolver({
      apiKey: options.apiKey || this.apiKey,
      avatarId: options.avatarId,
      apiBase: options.apiBase ?? this.apiBase,
    });
    const clean = sanitizeAvatarAppearance(rawConfig, DEFAULT_AVATAR_APPEARANCE);
    await this.setAppearance(clean);
    return clean;
  }

  setTint(hex: string, strength = 1): this {
    if (!/^#[\da-f]{6}$/i.test(hex)) throw new Error('Use #rrggbb');
    this._generation++;
    this._lastTextureUrl = null;
    this.renderer.repaint(null, clamp(strength), hex);
    return this;
  }

  async setTexture(
    source: HTMLCanvasElement | Blob | string | null,
    { strength = 1 }: { strength?: number } = {}
  ): Promise<this> {
    const id = ++this._generation;
    if (!source) {
      this._lastTextureUrl = null;
      this.renderer.repaint(null, clamp(strength), null);
      return this;
    }

    let img: CanvasImageSource;
    let shouldClose = false;
    if (typeof source === 'string') {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.src = source;
      await el.decode();
      img = el;
    } else if (source instanceof Blob) {
      img = await createImageBitmap(source);
      shouldClose = true;
    } else {
      img = source;
    }

    try {
      if (id !== this._generation) return this;
      const buf = document.createElement('canvas');
      buf.width = 384;
      buf.height = 512;
      const ctx = buf.getContext('2d');
      if (!ctx) return this;
      ctx.drawImage(img, 0, 0, 384, 512);
      this.renderer.repaint(ctx.getImageData(0, 0, 384, 512).data, clamp(strength), null);
      return this;
    } finally {
      if (shouldClose && 'close' in img && typeof img.close === 'function') {
        img.close();
      }
    }
  }

  private _frame(ms: number) {
    if (!this._rendering) return;
    this._raf = requestAnimationFrame(this._frame);
    const active = this.state === 'streaming' || this.state === 'draining';
    if (!active && ms - this._prior < 1000 / this._idleFps - 1.6) return;
    const dt = clamp(ms - this._prior, 1, 100);
    this._prior = ms;
    this._fps = mix(this._fps || 1000 / dt, 1000 / dt, 0.1);
    const p = this.tick(this.leadMs);
    this._pose = p;
    this.render(p, ms);
    this.emit('frame', p);
  }

  render(p: AvatarPose, ms = performance.now()): void {
    const dt = clamp(ms - this._shift, 1, 100);
    this._shift = ms;
    const motion = Number(this.motion);
    const t = motion * ms * 0.001;
    const g = this._gaze;

    this._energy = mix(this._energy, p.power || 0, 1 - Math.exp(-dt / 120));
    const targetSmile =
      p.source === 'idle' ? 0.35 + 0.092 * Math.cos(t * 0.82) : 0.14 + 0.08 * Math.sin(t * 2.54);
    this._smile = mix(this._smile, targetSmile, 1 - Math.exp(-dt / 240));
    for (let i = 0; i < 2; i++) {
      g[i] = mix(g[i], this._target[i], 1 - Math.exp(-dt / 275));
    }

    const cycle = t % 13.8;
    let blink = 0;
    for (const start of [3.38, 7.56, 8.05, 12.9]) {
      const ph = cycle - start;
      if (ph > 0 && ph < 0.221) {
        blink = Math.max(blink, ramp(0, 0.078, ph) * ramp(0.218, 0.091, ph));
      }
    }

    this.renderer.render(t, {
      ...p,
      turn:
        motion * (0.037 * Math.sin(t * 0.68 + 0.51) + 0.018 * Math.cos(t * 1.25) + 0.122 * g[0]),
      pitch: motion * (-0.011 + 0.017 * Math.cos(t * 0.75) - 0.064 * g[1] - 0.024 * this._energy),
      roll: motion * (0.018 * Math.sin(0.53 * t + 0.5) + 0.011 * Math.cos(0.82 * t)),
      gazeX: motion * (g[0] * 0.026 + 0.0025 * Math.sin(t * 1.67)),
      gazeY: motion * (-g[1] * 0.015 + 0.002 * Math.sin(t * 0.9)),
      blink,
      raise: motion * (0.19 * Math.sin(t * 1.03) + 0.86 * this._energy),
      smile: this._smile,
    });
  }

  override stats(): { renderer: string; points: number; fps: number; bufferedMs: number } {
    return {
      ...super.stats(),
      renderer: this.renderer.type,
      points: this.renderer.count,
      fps: Math.round(this._fps),
    };
  }

  override destroy(): void {
    this.suspend();
    this._generation++;
    this.renderer.destroy();
    super.destroy();
  }
}

export default AvatarEngine;
