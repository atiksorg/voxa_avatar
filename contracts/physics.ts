export type SmoothnessPreset = 'natural' | 'cinematic' | 'crisp' | 'raw';

export const SMOOTHNESS_PRESETS: readonly SmoothnessPreset[] = Object.freeze([
  'natural',
  'cinematic',
  'crisp',
  'raw',
] as const);

export interface MotionPhysicsConfig {
  original: boolean;
  smoothness: SmoothnessPreset;
  intensity: number;
  softness: number;
  leadMs: number;
  lipLeadRatio: number;
  jawMix: number;
  jawOmega: number;
  lipOmega: number;
  spreadOmega: number;
  sealStrength: number;
  sealReleaseMs: number;
  cornerCoupling: number;
  biteTuck: number;
}

export const DEFAULT_MOTION_PHYSICS: Readonly<MotionPhysicsConfig> = Object.freeze({
  original: false,
  smoothness: 'natural',
  intensity: 1,
  softness: 0.45,
  leadMs: 36,
  lipLeadRatio: 1.35,
  jawMix: 0.23,
  jawOmega: 40,
  lipOmega: 58,
  spreadOmega: 43,
  sealStrength: 1,
  sealReleaseMs: 26,
  cornerCoupling: 0.55,
  biteTuck: 0.88,
});

function clampNum(val: unknown, fallback: number, min: number, max: number, decimals = 3): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  const clamped = Math.min(max, Math.max(min, val));
  const factor = 10 ** decimals;
  return Math.round(clamped * factor) / factor;
}

export function normalizeSmoothness(
  value: unknown,
  fallback: SmoothnessPreset = 'natural'
): SmoothnessPreset {
  if (typeof value !== 'string') return fallback;
  const k = value.toLowerCase().trim();
  if (k === 'natural' || k === 'cinematic' || k === 'crisp' || k === 'raw') {
    return k;
  }
  return fallback;
}

export function sanitizeMotionPhysics(
  input: unknown,
  base: MotionPhysicsConfig = DEFAULT_MOTION_PHYSICS
): MotionPhysicsConfig {
  const src = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  return {
    original: typeof src.original === 'boolean' ? src.original : base.original,
    smoothness: normalizeSmoothness(src.smoothness, base.smoothness),
    intensity: clampNum(src.intensity, base.intensity, 0, 1.6, 3),
    softness: clampNum(src.softness, base.softness, 0, 1, 3),
    leadMs: clampNum(src.leadMs, base.leadMs, 0, 90, 1),
    lipLeadRatio: clampNum(src.lipLeadRatio, base.lipLeadRatio, 0.8, 2.0, 3),
    jawMix: clampNum(src.jawMix, base.jawMix, 0, 0.6, 3),
    jawOmega: clampNum(src.jawOmega, base.jawOmega, 15, 80, 1),
    lipOmega: clampNum(src.lipOmega, base.lipOmega, 20, 100, 1),
    spreadOmega: clampNum(src.spreadOmega, base.spreadOmega, 15, 80, 1),
    sealStrength: clampNum(src.sealStrength, base.sealStrength, 0, 1, 3),
    sealReleaseMs: clampNum(src.sealReleaseMs, base.sealReleaseMs, 10, 60, 1),
    cornerCoupling: clampNum(src.cornerCoupling, base.cornerCoupling, 0, 1, 3),
    biteTuck: clampNum(src.biteTuck, base.biteTuck, 0, 1, 3),
  };
}

export function mergeMotionPhysics(
  globalConfig: MotionPhysicsConfig,
  override?: unknown,
  smoothnessOverride?: unknown
): MotionPhysicsConfig {
  const merged = sanitizeMotionPhysics(override, globalConfig);
  if (typeof smoothnessOverride === 'string' && smoothnessOverride.trim()) {
    merged.smoothness = normalizeSmoothness(smoothnessOverride, merged.smoothness);
  }
  return merged;
}
