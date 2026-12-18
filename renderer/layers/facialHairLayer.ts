import type { AvatarAppearanceConfig, AvatarFacialHairStyle } from '../../contracts/appearance.js';
import { clamp, gauss, mix, parseHexRgb, ramp, type SeededRng } from '../math';
import { morphFaceCoords, type ResolvedMorphParams } from './archetypeMorph';

export interface FacialHairPointMeta {
  jaw: number;
  dx: number;
  dy: number;
  fw: number;
  round: number;
  smile: number;
}

export interface FacialHairEmitter {
  emit: (
    x: number,
    y: number,
    z: number,
    lum: number,
    size: number,
    white: number,
    meta: FacialHairPointMeta,
    rgbOverride?: [number, number, number] | null
  ) => void;
}

interface FacialHairContext {
  config: AvatarAppearanceConfig;
  morph: ResolvedMorphParams;
  rng: SeededRng;
  emitter: FacialHairEmitter;
  rgb: [number, number, number] | null;
}

/**
 * Computes approximate anatomical surface Z of the lower face / jawline
 * in unmorphed Voxa bust coordinates so beard fibers hug the jaw & chin cleanly.
 */
function lowerFaceSurfaceZ(x: number, y: number): number {
  const u = Math.abs(x);
  // Half-width of jaw contour from cheekbone (y=-0.2) down to chin (y=-1.04)
  const jawW = y > -0.3 ? 0.72 : mix(0.72, 0.34, ramp(-0.3, -1.04, y));
  const nx = clamp(u / Math.max(0.18, jawW), 0, 1.05);
  const arch = Math.sqrt(Math.max(0, 1 - nx * nx * 0.92));
  const chinProj = 0.08 * gauss(u / 0.22) * gauss((y + 0.93) / 0.14);
  const philtrumProj = 0.065 * gauss(u / 0.25) * gauss((y + 0.56) / 0.11);
  const baseZ = mix(0.72, 0.66, ramp(-0.25, -1.05, y));
  const depth = mix(0.84, 0.74, ramp(-0.25, -1.08, y));
  return baseZ + depth * arch + chinProj + philtrumProj;
}

/**
 * Computes jaw & mouth articulation weights identical to the face mesh
 * so the beard and mustache move seamlessly during lip-sync speech.
 */
function computeArticulationWeights(rawX: number, rawY: number, rawZ: number): FacialHairPointMeta {
  const u = Math.abs(rawX);
  const v = rawY + 0.67;
  const dist = u / 0.274;
  const seam = 0.003 + 0.019 * dist * dist + 0.006 * gauss((u - 0.086) / 0.048);
  const lo = v - seam;
  const lip = gauss(rawX / 0.245) * gauss(v / 0.101);

  if (v >= 0.32 || rawZ < 0.72) {
    return { jaw: 0, dx: 0, dy: 0, fw: 0, round: 0, smile: 0 };
  }

  const jaw = ramp(0.01, -0.21, lo) * ramp(0.69, 1.36, rawZ);
  const dx = rawX * gauss(u / 0.365) * gauss(v / 0.178);
  const dy =
    (lo < 0 ? -0.145 : 0.05) * gauss(u / 0.218) * gauss(v / 0.19) -
    0.041 * gauss((u - 0.255) / 0.114) * gauss(v / 0.12);
  const fw = lip * 0.055;
  const round = -rawX * 0.074 * gauss((u - 0.255) / 0.143) * gauss(v / 0.17);
  const smile = 0.036 * gauss((u - 0.22) / 0.126) * gauss(v / 0.15);

  return { jaw, dx, dy, fw, round, smile };
}

/** Returns true if point falls inside the articulated lip opening (keep lips crisp & clear) */
function isInsideLipClearance(rawX: number, rawY: number, margin = 0.02): boolean {
  const u = Math.abs(rawX);
  if (u > 0.295 + margin) return false;
  const v = rawY + 0.67;
  const dist = clamp(u / 0.278, 0, 1);
  const seam = 0.003 + 0.019 * dist * dist + 0.006 * gauss((u - 0.086) / 0.048);
  const halfH = (0.095 + margin) * Math.pow(Math.max(0, 1 - dist * dist), 0.65);
  return Math.abs(v - seam) < halfH;
}

function beardShading(x: number, y: number, z: number, lockShade: number): number {
  const key = clamp(0.54 - x * 0.22 + (y + 0.65) * 0.25 + (z - 0.72) * 0.38, 0.32, 1.25);
  return clamp(key * lockShade, 0.25, 1.35);
}

function emitMustache(
  ctx: FacialHairContext,
  opts: { densityMul: number; lengthScale: number; fullDrop: number }
): void {
  const { rng, morph, emitter, rgb } = ctx;
  const strands = Math.round(135 * opts.densityMul);
  const steps = 6;

  for (let i = 0; i < strands; i++) {
    const s = i % 2 === 0 ? 1 : -1;
    const u0 = 0.012 + Math.pow(rng.rnd(), 0.85) * 0.275;
    const rawX0 = s * u0;
    const archY = -0.528 - 0.048 * Math.pow(u0 / 0.28, 1.55);
    const rawY0 = archY + rng.rand() * 0.022;
    const rawZ0 = lowerFaceSurfaceZ(rawX0, rawY0) + 0.024 + rng.rnd() * 0.014;
    const fiberLen = (0.048 + opts.lengthScale * 0.055) * (0.72 + 0.48 * rng.rnd());
    const sweepOut = s * (0.028 + 0.036 * (u0 / 0.28)) * (0.7 + 0.5 * opts.lengthScale);
    const lockShade = 0.58 + 0.48 * rng.rnd();

    for (let k = 0; k < steps; k++) {
      const t = (k + 0.15 + 0.7 * rng.rnd()) / steps;
      const rx = rawX0 + sweepOut * t + rng.rand() * 0.005;
      const ry = rawY0 - fiberLen * t - opts.fullDrop * Math.pow(u0 / 0.28, 2) * t * 0.045;
      if (isInsideLipClearance(rx, ry, 0.008)) continue;
      const rz = rawZ0 + 0.016 * Math.sin(t * Math.PI * 0.85) - t * 0.008;
      const [mx, my, mz] = morphFaceCoords(rx, ry, rz, morph);
      const meta = computeArticulationWeights(rx, ry, rz);
      const env = ramp(0, 0.18, t) * ramp(1.05, 0.58, t);
      const lum = (0.19 + 0.34 * env) * beardShading(mx, my, mz, lockShade);
      emitter.emit(mx, my, mz, lum, 0.95 + 0.42 * (1 - t * 0.3), 0.08, meta, rgb);
    }
  }
}

function emitJawBeard(
  ctx: FacialHairContext,
  opts: {
    densityMul: number;
    lengthScale: number;
    maxAbsX: number;
    cheekTopY: number;
    sideburnTopY: number;
    chinDrop: number;
    loft: number;
    stubbleOnly?: boolean;
  }
): void {
  const { rng, morph, emitter, rgb } = ctx;

  if (opts.stubbleOnly) {
    const count = Math.round(2400 * opts.densityMul);
    for (let i = 0; i < count; i++) {
      const rawX = (rng.rnd() * 2 - 1) * opts.maxAbsX;
      const u = Math.abs(rawX);
      const cheekCurve = mix(opts.cheekTopY, opts.sideburnTopY, ramp(0.28, 0.68, u));
      const chinBottom = -1.03 + 0.24 * Math.pow(clamp(u / 0.72, 0, 1), 1.75);
      const rawY = mix(chinBottom, cheekCurve, rng.rnd());
      if (isInsideLipClearance(rawX, rawY, 0.022)) continue;
      // Leave clean skin under lower cheek corners on upper lip sides
      if (rawY > -0.52 && u < 0.34) continue;
      const jawHalfW = mix(0.72, 0.34, ramp(-0.3, -1.04, rawY));
      if (u > jawHalfW + 0.02) continue;

      const rawZ = lowerFaceSurfaceZ(rawX, rawY) + 0.012 + rng.rnd() * 0.012;
      const [mx, my, mz] = morphFaceCoords(rawX, rawY, rawZ, morph);
      const meta = computeArticulationWeights(rawX, rawY, rawZ);
      const topFade = ramp(cheekCurve + 0.01, cheekCurve - 0.08, rawY);
      const lum = (0.12 + 0.22 * rng.rnd()) * topFade * beardShading(mx, my, mz, 0.75);
      emitter.emit(
        mx + rng.rand() * 0.005,
        my + rng.rand() * 0.005,
        mz,
        lum,
        0.78 + 0.35 * rng.rnd(),
        0.04,
        meta,
        rgb
      );
    }
    return;
  }

  const strands = Math.round((opts.maxAbsX > 0.4 ? 540 : 210) * opts.densityMul);
  const steps = Math.max(6, Math.round(7 + opts.lengthScale * 7));

  for (let i = 0; i < strands; i++) {
    const rawX0 = (rng.rnd() * 2 - 1) * opts.maxAbsX;
    const u = Math.abs(rawX0);
    const s = rawX0 < 0 ? -1 : 1;

    const cheekCurve =
      opts.maxAbsX > 0.4
        ? mix(opts.cheekTopY, opts.sideburnTopY, ramp(0.28, 0.68, u))
        : opts.cheekTopY;
    const chinFloor = -1.02 + 0.25 * Math.pow(clamp(u / 0.72, 0, 1), 1.65);
    const rawY0 = mix(chinFloor, cheekCurve, Math.pow(rng.rnd(), 0.78));

    if (isInsideLipClearance(rawX0, rawY0, 0.025)) continue;
    // Keep upper mid-cheek clear above mustache line
    if (rawY0 > -0.525 && u < 0.34) continue;
    const jawHalfW = mix(0.73, 0.35, ramp(-0.3, -1.04, rawY0));
    if (u > jawHalfW + 0.025) continue;

    const isChinCenter = gauss(u / 0.28) * ramp(-0.74, -0.96, rawY0);
    const fiberLen =
      (0.065 + opts.chinDrop * (0.45 + 0.85 * isChinCenter)) *
      (0.75 + 0.45 * rng.rnd());
    const fiberLoft = opts.loft * (0.55 + 0.65 * rng.rnd()) * (0.7 + 0.45 * isChinCenter);
    const curlPhase = rng.rnd() * 6.28;
    const lockShade = 0.52 + 0.52 * rng.rnd();
    const topFade = ramp(cheekCurve + 0.015, cheekCurve - 0.075, rawY0);

    for (let k = 0; k < steps; k++) {
      const t = (k + 0.1 + 0.8 * rng.rnd()) / steps;
      const taperIn = t * 0.03 * (u > 0.25 ? -s : 0);
      const curlX = Math.sin(t * 4.5 + curlPhase) * 0.012 * opts.lengthScale * t;
      const rx = rawX0 + taperIn + curlX;
      const ry = rawY0 - Math.pow(t, 1.05) * fiberLen;
      if (isInsideLipClearance(rx, ry, 0.014)) continue;

      const baseZ = lowerFaceSurfaceZ(rx, Math.max(-1.03, ry));
      const dropBelowChin = Math.max(0, -1.01 - ry);
      const rz =
        baseZ +
        0.018 +
        fiberLoft * Math.sin(t * Math.PI * 0.75) -
        dropBelowChin * 0.16;

      const [mx, my, mz] = morphFaceCoords(rx, ry, rz, morph);
      const meta = computeArticulationWeights(rx, Math.max(-1.02, ry), Math.max(0.8, rz));
      // Full beard tips below the chin still move robustly with the jaw!
      if (ry < -0.9) {
        meta.jaw = Math.max(meta.jaw, 0.85 * ramp(0.7, 0.18, u));
      }
      const env = ramp(0, 0.14, t) * ramp(1.04, 0.55, t);
      const lum = (0.17 + 0.34 * env) * topFade * beardShading(mx, my, mz, lockShade);
      emitter.emit(
        mx + rng.rand() * 0.006,
        my + rng.rand() * 0.006,
        mz + rng.rand() * 0.006,
        lum,
        0.96 + 0.48 * (1 - t * 0.28),
        0.06,
        meta,
        rgb
      );
    }
  }
}

const FACIAL_HAIR_BUILDERS: Record<AvatarFacialHairStyle, (ctx: FacialHairContext) => void> = {
  none: () => {},
  stubble: (ctx) => {
    const density = clamp(ctx.config.facialHair.density, 0.25, 1);
    emitMustache(ctx, { densityMul: density * 0.55, lengthScale: 0.18, fullDrop: 0.2 });
    emitJawBeard(ctx, {
      densityMul: density,
      lengthScale: 0.15,
      maxAbsX: 0.68,
      cheekTopY: -0.53,
      sideburnTopY: -0.18,
      chinDrop: 0.03,
      loft: 0.012,
      stubbleOnly: true,
    });
  },
  mustache: (ctx) => {
    const density = clamp(ctx.config.facialHair.density, 0.25, 1);
    const len = clamp(ctx.config.facialHair.length, 0, 1);
    emitMustache(ctx, { densityMul: density * 1.15, lengthScale: 0.4 + len * 0.65, fullDrop: 0.7 });
  },
  goatee: (ctx) => {
    const density = clamp(ctx.config.facialHair.density, 0.25, 1);
    const len = clamp(ctx.config.facialHair.length, 0, 1);
    emitMustache(ctx, { densityMul: density * 0.95, lengthScale: 0.35 + len * 0.5, fullDrop: 0.65 });
    emitJawBeard(ctx, {
      densityMul: density * 1.05,
      lengthScale: 0.3 + len * 0.6,
      maxAbsX: 0.27,
      cheekTopY: -0.74,
      sideburnTopY: -0.74,
      chinDrop: 0.08 + len * 0.14,
      loft: 0.032 + len * 0.04,
    });
  },
  short_beard: (ctx) => {
    const density = clamp(ctx.config.facialHair.density, 0.25, 1);
    const len = clamp(ctx.config.facialHair.length, 0, 1);
    emitMustache(ctx, { densityMul: density * 1.0, lengthScale: 0.32 + len * 0.45, fullDrop: 0.5 });
    emitJawBeard(ctx, {
      densityMul: density * 1.05,
      lengthScale: 0.35 + len * 0.45,
      maxAbsX: 0.69,
      cheekTopY: -0.52,
      sideburnTopY: -0.14,
      chinDrop: 0.07 + len * 0.11,
      loft: 0.03 + len * 0.035,
    });
  },
  full_beard: (ctx) => {
    const density = clamp(ctx.config.facialHair.density, 0.25, 1);
    const len = clamp(ctx.config.facialHair.length, 0, 1);
    emitMustache(ctx, { densityMul: density * 1.2, lengthScale: 0.45 + len * 0.55, fullDrop: 0.8 });
    emitJawBeard(ctx, {
      densityMul: density * 1.35,
      lengthScale: 0.55 + len * 0.75,
      maxAbsX: 0.72,
      cheekTopY: -0.44,
      sideburnTopY: -0.1,
      chinDrop: 0.16 + len * 0.26,
      loft: 0.055 + len * 0.065,
    });
  },
};

export function buildFacialHairLayer(
  config: AvatarAppearanceConfig,
  morph: ResolvedMorphParams,
  rng: SeededRng,
  emitter: FacialHairEmitter
): void {
  const style = config.facialHair?.style ?? 'none';
  if (style === 'none') return;
  const effectiveHex = config.facialHair.color ?? config.hair.color ?? null;
  const rgb = parseHexRgb(effectiveHex);
  const builder = FACIAL_HAIR_BUILDERS[style] ?? FACIAL_HAIR_BUILDERS.none;
  builder({ config, morph, rng, emitter, rgb });
}
