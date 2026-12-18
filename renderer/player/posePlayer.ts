import type { AvatarTransportAdapter, PosePlayerOptions } from '../../contracts/plugin.js';
import { REST_POSE, type AvatarPose, type TimedPoseFrame } from '../../contracts/pose.js';
import { mix } from '../math.js';

export { REST_POSE };
export type { PosePlayerOptions };

type EventHandler = (payload?: unknown) => void;

/**
 * Lightweight client-side 60fps pose track interpolator & WebSocket pose stream consumer.
 * Completely independent of host HTTP endpoints; optional network synthesis is injected via `transport`.
 */
export class PosePlayer {
  clock: () => number;
  bufferMs: number;
  limit: number;
  apiBase: string;
  apiKey: string | null;
  protected transport: AvatarTransportAdapter | null;

  state: 'idle' | 'streaming' | 'draining' | 'ended' = 'idle';
  private frames: TimedPoseFrame[] = [];
  private totalDurationMs = 0;
  private originMs: number | null = null;
  private holdPosMs: number | null = null;
  private handlers = new Map<string, Set<EventHandler>>();
  protected socket: WebSocket | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingStartOpts: Record<string, unknown> = {};
  private pendingTextBuffer: string[] = [];
  private playbackToken = 0;

  constructor(options: PosePlayerOptions = {}) {
    this.clock = typeof options.clock === 'function' ? options.clock : () => performance.now();
    this.bufferMs = typeof options.bufferMs === 'number' ? Math.max(0, options.bufferMs) : 32;
    this.limit = typeof options.maxAheadMs === 'number' ? options.maxAheadMs : 600000;
    this.apiBase = typeof options.apiBase === 'string' ? options.apiBase.replace(/\/+$/, '') : '';
    this.apiKey = typeof options.apiKey === 'string' ? options.apiKey : null;
    this.transport = options.transport ?? null;
  }

  get duration(): number {
    return this.totalDurationMs;
  }

  get position(): number {
    if (this.holdPosMs !== null) return this.holdPosMs;
    if (this.originMs === null) return 0;
    return Math.max(0, this.clock() - this.originMs);
  }

  get bufferedMs(): number {
    if (this.state === 'idle' || this.state === 'ended') return 0;
    return Math.max(0, this.totalDurationMs - this.position);
  }

  on(event: string, fn: EventHandler): () => void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(fn);
    return () => set?.delete(fn);
  }

  protected emit(event: string, payload?: unknown): void {
    const set = this.handlers.get(event);
    if (!set) return;
    for (const fn of set) {
      try {
        fn(payload);
      } catch {
        // isolate subscriber errors
      }
    }
  }

  loadFrames(
    frames: TimedPoseFrame[],
    options: {
      durationMs?: number;
      originMs?: number | null;
      append?: boolean;
      streaming?: boolean;
      offsetMs?: number;
    } = {}
  ): this {
    const raw = Array.isArray(frames) ? frames : [];
    const offset =
      typeof options.offsetMs === 'number' && Number.isFinite(options.offsetMs) && options.offsetMs !== 0
        ? options.offsetMs
        : 0;
    const sorted = offset ? raw.map((f) => ({ ...f, atMs: Math.round(f.atMs + offset) })) : raw;

    if (options.append) {
      for (const f of sorted) this.frames.push(f);
      if (this.originMs === null) {
        this.holdPosMs = null;
        this.originMs =
          typeof options.originMs === 'number' ? options.originMs : this.clock() + this.bufferMs;
      }
    } else {
      this.frames = sorted.slice();
      this.holdPosMs = null;
      this.originMs =
        typeof options.originMs === 'number' ? options.originMs : this.clock() + this.bufferMs;
    }

    const lastAt = this.frames.length ? this.frames[this.frames.length - 1].atMs : 0;
    this.totalDurationMs = Math.max(this.totalDurationMs, options.durationMs ?? 0, lastAt);
    if (!options.append) {
      this.totalDurationMs = Math.max(options.durationMs ?? 0, lastAt);
    }
    this.state = options.streaming ? 'streaming' : this.totalDurationMs > 0 ? 'draining' : 'ended';
    return this;
  }

  pushFrames(
    frames: TimedPoseFrame[],
    options: {
      durationMs?: number;
      originMs?: number | null;
      offsetMs?: number;
      append?: boolean;
      streaming?: boolean;
    } = {}
  ): this {
    const shouldAppend =
      typeof options.append === 'boolean'
        ? options.append
        : this.frames.length > 0 && this.state === 'streaming';
    return this.loadFrames(frames, {
      ...options,
      append: shouldAppend,
      streaming: options.streaming !== false,
    });
  }

  start(opts: Record<string, unknown> = {}): this {
    this.playbackToken++;
    this.frames = [];
    this.totalDurationMs = typeof opts.durationMs === 'number' ? opts.durationMs : 0;
    this.holdPosMs = null;
    this.originMs = typeof opts.originMs === 'number' ? opts.originMs : null;
    this.pendingStartOpts = { ...opts };
    this.pendingTextBuffer = [];
    this.state = 'streaming';
    return this;
  }

  pushText(text: string): this {
    if (typeof text === 'string' && text) {
      this.pendingTextBuffer.push(text);
    }
    return this;
  }

  end(): this {
    if (this.pendingTextBuffer.length > 0) {
      const combined = this.pendingTextBuffer.join('').trim();
      this.pendingTextBuffer = [];
      if (combined) {
        void this.fetchBackendTextFrames(combined, this.pendingStartOpts);
        return this;
      }
    }
    if (this.state === 'streaming') {
      this.state = this.totalDurationMs > 0 ? 'draining' : 'ended';
    }
    return this;
  }

  async speakText(
    text: string,
    opts: {
      lang?: string;
      rate?: number;
      fps?: number;
      smoothness?: string;
      motionPhysics?: Record<string, unknown>;
      token?: string | null;
      apiKey?: string | null;
    } = {}
  ): Promise<{ durationMs: number; framesCount: number }> {
    const clean = String(text || '').trim();
    if (!clean) {
      this.stop();
      return { durationMs: 0, framesCount: 0 };
    }
    this.start(opts);
    return this.fetchBackendTextFrames(clean, opts);
  }

  private async fetchBackendTextFrames(
    text: string,
    opts: Record<string, unknown>
  ): Promise<{ durationMs: number; framesCount: number }> {
    const reqToken = this.playbackToken;
    const synthesize = this.transport?.synthesizeText;
    if (!synthesize) {
      if (reqToken === this.playbackToken) {
        this.stop();
        this.emit(
          'error',
          new Error('No transport adapter configured for speakText(); pass frames via loadFrames()/pushFrames()')
        );
      }
      return { durationMs: 0, framesCount: 0 };
    }

    try {
      const data = await synthesize({
        text,
        lang: typeof opts.lang === 'string' ? opts.lang : 'auto',
        rate: typeof opts.rate === 'number' ? opts.rate : 1,
        fps: typeof opts.fps === 'number' ? opts.fps : 45,
        smoothness: typeof opts.smoothness === 'string' ? opts.smoothness : undefined,
        motionPhysics:
          opts.motionPhysics && typeof opts.motionPhysics === 'object'
            ? (opts.motionPhysics as Record<string, unknown>)
            : undefined,
        token: typeof opts.token === 'string' ? opts.token : null,
        apiKey: (typeof opts.apiKey === 'string' ? opts.apiKey : null) || this.apiKey,
        apiBase: this.apiBase,
      });

      if (reqToken !== this.playbackToken) {
        return { durationMs: 0, framesCount: 0 };
      }
      const frames = Array.isArray(data.frames) ? data.frames : [];
      const dur = typeof data.durationMs === 'number' ? data.durationMs : 0;
      if (!frames.length || dur <= 0) {
        this.state = 'ended';
        this.emit('ended');
        return { durationMs: 0, framesCount: 0 };
      }
      this.loadFrames(frames, {
        durationMs: dur,
        originMs: this.clock() + Math.min(20, this.bufferMs),
        streaming: false,
      });
      return { durationMs: dur, framesCount: frames.length };
    } catch (err) {
      if (reqToken === this.playbackToken) {
        this.stop();
        this.emit('error', err instanceof Error ? err : new Error('Lip-sync request failed'));
      }
      return { durationMs: 0, framesCount: 0 };
    }
  }

  pause(): this {
    if (this.holdPosMs === null && (this.state === 'streaming' || this.state === 'draining')) {
      this.holdPosMs = this.position;
    }
    return this;
  }

  resume(): this {
    if (this.holdPosMs !== null) {
      this.originMs = this.clock() - this.holdPosMs;
      this.holdPosMs = null;
    }
    return this;
  }

  stop(): this {
    this.playbackToken++;
    this.frames = [];
    this.totalDurationMs = 0;
    this.originMs = null;
    this.holdPosMs = null;
    this.pendingTextBuffer = [];
    this.state = 'idle';
    return this;
  }

  sample(tMs: number): AvatarPose {
    const list = this.frames;
    if (!list.length || tMs < 0) return { ...REST_POSE };
    if (tMs >= this.totalDurationMs && this.state !== 'streaming') {
      return { ...REST_POSE };
    }

    // Binary search for fast O(log N) 60fps interpolation
    let lo = 0;
    let hi = list.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].atMs < tMs) lo = mid + 1;
      else hi = mid;
    }

    const b = list[lo];
    const a = lo > 0 ? list[lo - 1] : b;
    const span = b.atMs - a.atMs;
    const k = span > 0 ? Math.min(1, Math.max(0, (tMs - a.atMs) / span)) : 0;

    return {
      open: mix(a.open, b.open, k),
      jaw: mix(a.jaw ?? a.open, b.jaw ?? b.open, k),
      wide: mix(a.wide, b.wide, k),
      pucker: mix(a.pucker, b.pucker, k),
      seal: mix(a.seal, b.seal, k),
      bite: mix(a.bite, b.bite, k),
      key: b.key || '_',
      source: 'frames',
      power: mix(a.power ?? a.open, b.power ?? b.open, k),
    };
  }

  tick(leadMs = 0): AvatarPose {
    if (this.state === 'idle' || this.state === 'ended') {
      return { ...REST_POSE };
    }
    if (this.originMs === null) {
      return { ...REST_POSE };
    }
    const pos = this.position + leadMs;
    if (this.state === 'draining' && pos >= this.totalDurationMs + 140) {
      this.state = 'ended';
      this.emit('ended');
      return { ...REST_POSE };
    }
    return this.sample(pos);
  }

  ingest(raw: string | Record<string, unknown>): this {
    let msg: Record<string, unknown>;
    if (typeof raw === 'string') {
      if (!raw.trimStart().startsWith('{')) {
        return this;
      }
      msg = JSON.parse(raw) as Record<string, unknown>;
    } else {
      msg = raw;
    }

    const type = String(msg.type || '');
    switch (type) {
      case 'start':
        this.frames = [];
        this.totalDurationMs = typeof msg.durationMs === 'number' ? msg.durationMs : 0;
        this.originMs = null;
        this.holdPosMs = null;
        this.state = 'streaming';
        break;
      case 'frames': {
        const incoming = Array.isArray(msg.frames) ? (msg.frames as TimedPoseFrame[]) : [];
        if (incoming.length) {
          const isFirst = this.frames.length === 0;
          const shouldAppend =
            typeof msg.append === 'boolean' ? msg.append && !isFirst : !isFirst;
          if (!shouldAppend) {
            this.originMs = null;
          }
          if (this.originMs === null) {
            this.originMs = this.clock() + this.bufferMs;
          }
          this.loadFrames(incoming, {
            durationMs: typeof msg.durationMs === 'number' ? msg.durationMs : undefined,
            offsetMs: typeof msg.offsetMs === 'number' ? msg.offsetMs : undefined,
            append: shouldAppend,
            streaming:
              typeof msg.streaming === 'boolean' ? msg.streaming : this.state === 'streaming',
          });
        }
        break;
      }
      case 'end':
        if (typeof msg.durationMs === 'number' && msg.durationMs > this.totalDurationMs) {
          this.totalDurationMs = msg.durationMs;
        }
        this.state = this.totalDurationMs > 0 ? 'draining' : 'ended';
        break;
      case 'stop':
        this.stop();
        break;
      case 'appearance':
        this.emit('appearance', msg);
        break;
      default:
        break;
    }
    return this;
  }

  connect(url: string, options: { protocols?: string | string[]; retries?: number } = {}): this {
    const parsed = new URL(url);
    if (!['ws:', 'wss:'].includes(parsed.protocol) || parsed.username || parsed.password) {
      throw new Error('WebSocket URL');
    }
    const maxRetries = Math.min(20, Math.max(0, options.retries ?? 0));
    this.disconnect();
    if (this.state !== 'idle') this.stop();

    let attempts = 0;
    const open = () => {
      const ws = (this.socket = new WebSocket(parsed.href, options.protocols));
      ws.binaryType = 'arraybuffer';
      ws.onopen = () => this.emit('open');
      ws.onmessage = (e) => {
        if (this.socket !== ws) return;
        try {
          if (typeof e.data === 'string') {
            this.ingest(e.data);
          }
          attempts = 0;
        } catch (err) {
          this.emit('error', err);
        }
      };
      ws.onerror = () => this.emit('error', new Error('WebSocket'));
      ws.onclose = (e) => {
        if (this.socket !== ws) return;
        this.socket = null;
        if (this.state === 'streaming') {
          this.state = this.totalDurationMs > 0 ? 'draining' : 'ended';
        }
        const retry = !e.wasClean && attempts < maxRetries;
        if (retry) {
          this.retryTimer = setTimeout(
            () => {
              this.stop();
              open();
            },
            Math.min(8000, 300 * 2 ** attempts++)
          );
        }
        this.emit('close', { code: e.code, retry });
      };
    };

    open();
    return this;
  }

  disconnect(): this {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.socket) {
      const s = this.socket;
      this.socket = null;
      s.onmessage = s.onopen = s.onclose = s.onerror = null;
      s.close(1000);
    }
    return this;
  }

  stats(): { bufferedMs: number } {
    return { bufferedMs: Math.round(this.bufferedMs) };
  }

  destroy(): void {
    this.disconnect();
    this.stop();
    this.handlers.clear();
  }
}
