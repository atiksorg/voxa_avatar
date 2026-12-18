import type { AvatarAppearanceConfig, AvatarHairStyle } from '../../contracts/appearance.js';
import { clamp, gauss, mix, parseHexRgb, ramp, type SeededRng } from '../math';
import type { ResolvedMorphParams } from './archetypeMorph';

export interface HairPointEmitter {
  emit: (
    x: number,
    y: number,
    z: number,
    lum: number,
    size: number,
    white: number,
    swayX: number,
    swayY: number,
    rgbOverride?: [number, number, number] | null
  ) => void;
}

export interface HairBuildContext {
  config: AvatarAppearanceConfig;
  morph: ResolvedMorphParams;
  rng: SeededRng;
  emitter: HairPointEmitter;
  hairRgb: [number, number, number] | null;
  headWidthScale: number;
}

type HairStyleBuilder = (ctx: HairBuildContext) => void;

interface StrandSample {
  x: number;
  y: number;
  z: number;
  lum: number;
  size: number;
  white?: number;
  sway?: number;
}

/**
 * Exact anatomical half-width of the Voxa bust silhouette at height y.
 * Fitted directly to the 45k-point cranial/facial surface scan.
 */
function faceHalfWidth(y: number, headWidthScale: number): number {
  let w: number;
  if (y >= 0.32) {
    const h = clamp((y - 0.32) / 0.795, 0, 1);
    w = 0.755 * Math.pow(Math.max(0, 1 - Math.pow(h, 2.35)), 0.46);
  } else if (y >= -0.28) {
    w = mix(0.755, 0.712, ramp(0.32, -0.28, y));
  } else if (y >= -0.96) {
    w = mix(0.712, 0.435, ramp(-0.28, -0.96, y));
  } else if (y >= -1.42) {
    w = mix(0.435, 0.48, ramp(-0.96, -1.42, y));
  } else {
    w = mix(0.48, 0.96, ramp(-1.42, -1.8, y));
  }
  return w * headWidthScale;
}

/**
 * Smooth, truly rounded cranial dome surface coordinates fitted to the Voxa skull.
 * Uses true spherical sin/cos curvature at the apex (never a pointy cone) while
 * matching the skull's exact width (0.755 at temples) and height (1.115 at crown).
 */
function scalpPoint(
  phi: number,
  elev: number,
  loft: number,
  headWidthScale: number
): [number, number, number] {
  const e = clamp(elev, -0.32, 1);
  const theta = e * Math.PI * 0.5;
  const sinT = Math.sin(theta);
  const cosT = Math.cos(theta);
  const fullness = 1 + 0.085 * sinT * cosT;
  const radial = cosT * fullness;
  const heightFrac = sinT * (1 + 0.03 * (1 - sinT) * sinT);
  const rx = (0.752 + loft * 0.19) * headWidthScale;
  const ry = 0.835 + loft * 0.2;
  const rz = 0.855 + loft * 0.18;
  const x = Math.sin(phi) * radial * rx;
  const y = 0.28 + heightFrac * ry;
  const z = 0.66 + Math.cos(phi) * radial * rz;
  return [x, y, z];
}

/**
 * Natural crown arch around a part line:
 * Subtle soft cleft at the part itself, rounding gently up and outward on both sides.
 */
function partArchLoft(phi: number, partPhi: number, baseLoft: number): number {
  const d = Math.abs(phi - partPhi);
  const dip = -0.1 * gauss(d / 0.1);
  const swell = 0.22 * gauss((d - 0.4) / 0.45);
  return Math.max(0.01, baseLoft * (1 + dip + swell));
}

/**
 * Soft head-occlusion attenuation for additive rendering (which has no z-buffer).
 * Prevents back-of-head hair from bleeding glowing dots through the eyes, nose, or cheeks,
 * while letting lush inner hair sit naturally behind the jawline and beside the neck!
 */
function headOcclusion(x: number, y: number, z: number, headWidthScale: number): number {
  const absX = Math.abs(x);
  if (y < 0.5 && y > -1.04) {
    const fw = faceHalfWidth(y, headWidthScale);
    const nx = clamp(absX / Math.max(0.05, fw), 0, 1.2);
    const approxSurfaceZ = 0.66 + 0.86 * Math.sqrt(Math.max(0, 1 - nx * nx * 0.92));
    if (z < approxSurfaceZ - 0.03) {
      return ramp(fw * 0.82, fw * 1.0, absX);
    }
  }
  if (y <= -1.04 && y > -1.62) {
    const nw = faceHalfWidth(y, headWidthScale);
    if (z < 0.68) {
      return ramp(nw * 0.78, nw * 1.0, absX);
    }
  }
  if (y >= 0.5 && z < 0.62) {
    const fw = faceHalfWidth(y, headWidthScale);
    const edgeReveal = ramp(fw * 0.68, fw * 1.0, absX);
    const topReveal = ramp(0.96, 1.13, y);
    return clamp(Math.max(edgeReveal, topReveal), 0.14, 1);
  }
  return 1;
}

/**
 * Luminous directional key-light + anisotropic "angel ring" hair sheen matching Voxa's lighting.
 */
function hairShading(
  x: number,
  y: number,
  z: number,
  t: number,
  lockShade: number,
  headWidthScale: number
): { lumMul: number; specWhite: number } {
  const key = clamp(0.56 - x * 0.2 + (y + 0.35) * 0.2 + (z - 0.45) * 0.3, 0.38, 1.3);
  const crownSheen = gauss((y - 0.82) / 0.24) * ramp(0.42, 1.12, z);
  const midSheen = gauss((y + 0.35) / 0.44) * ramp(0.4, 1.05, z) * 0.55;
  const fw = faceHalfWidth(clamp(y, -1.5, 1.1), headWidthScale);
  const rim = 0.84 + 0.32 * ramp(fw * 0.72, fw * 1.18, Math.abs(x));
  const spec = clamp((crownSheen * 0.68 + midSheen) * lockShade, 0, 1);
  return {
    lumMul: clamp(key * rim * (0.72 + 0.42 * lockShade) * (1 + 0.28 * spec), 0.36, 1.55),
    specWhite: clamp(0.05 + 0.23 * spec * (1 - 0.3 * t), 0.03, 0.3),
  };
}

/**
 * Emits a continuous, jittered-stratified particle fiber along a curve.
 * Stratified per-step t jitter completely eliminates horizontal banding/striping.
 */
function emitFiber(
  ctx: HairBuildContext,
  steps: number,
  jitterScale: number,
  sampleFn: (t: number) => StrandSample | null
): void {
  const { emitter, hairRgb, rng, headWidthScale } = ctx;
  if (steps < 2) return;
  for (let s = 0; s < steps; s++) {
    const t = clamp((s + 0.08 + 0.84 * rng.rnd()) / steps, 0, 1);
    const pt = sampleFn(t);
    if (!pt || pt.lum < 0.025) continue;

    const occ = headOcclusion(pt.x, pt.y, pt.z, headWidthScale);
    const finalLum = pt.lum * occ;
    if (finalLum < 0.025) continue;

    const swayAmt = (pt.sway ?? t * t) * 0.022;
    const signX = pt.x >= 0 ? 1 : -1;
    emitter.emit(
      pt.x + rng.rand() * jitterScale,
      pt.y + rng.rand() * jitterScale,
      pt.z + rng.rand() * jitterScale * 1.1,
      finalLum,
      pt.size,
      pt.white ?? 0.07,
      signX * swayAmt * (0.65 + 0.45 * rng.rnd()),
      swayAmt * 0.48 * (0.5 + 0.5 * rng.rnd()),
      hairRgb
    );
  }
}

/**
 * Seamless full-scalp crown base layer hugging directly onto the skull (loft starting at 0).
 * For parted styles, fibers grow right along the full front-to-back part line down to the
 * forehead hairline and sweep in a gentle curved M-arch across the upper forehead — NEVER
 * leaving a dark triangular V-gap at the center forehead!
 */
function emitCrownCap(
  ctx: HairBuildContext,
  options: {
    partPhi: number;
    loft: number;
    density: number;
    hairlineBase: number;
    sideCover: number;
    sweptDir?: number;
    lumScale?: number;
    partedForehead?: boolean;
  }
): void {
  const { rng, headWidthScale } = ctx;
  const {
    partPhi,
    loft,
    density,
    hairlineBase,
    sideCover,
    sweptDir = 0,
    lumScale = 1,
    partedForehead = false,
  } = options;
  const fibers = Math.round((partedForehead ? 280 : 210) * density);
  const steps = 18;

  for (let i = 0; i < fibers; i++) {
    const side = rng.rnd() < 0.5 ? 1 : -1;
    // Start right from the part line (down to forehead hairline!) as well as across the upper crown
    const fromPartLine = partedForehead && rng.rnd() < 0.58;
    const u = fromPartLine ? rng.rnd() * 0.1 : Math.pow(rng.rnd(), 0.78);
    const startPhi = clamp(partPhi + side * (0.015 + u * 1.35), -Math.PI * 0.82, Math.PI * 0.82);
    const startElev = fromPartLine
      ? mix(hairlineBase + 0.05, 0.96, Math.pow(rng.rnd(), 0.82))
      : mix(hairlineBase + 0.1, 0.94, Math.pow(rng.rnd(), 0.7));

    const travelPhi =
      sweptDir !== 0
        ? sweptDir * (0.3 + 0.28 * rng.rnd())
        : side * (fromPartLine ? 0.58 + 0.48 * rng.rnd() : 0.3 + 0.38 * (1 - u * 0.35) + 0.14 * rng.rnd());

    // Gentle arch: fibers starting near the forehead hairline sweep outward smoothly before dropping at temples
    const endElev = clamp(
      Math.min(startElev - 0.05, startElev * 0.65 - sideCover * Math.pow(Math.abs(Math.sin(startPhi + travelPhi)), 1.2)) +
        rng.rand() * 0.05,
      -0.12,
      0.84
    );
    const layerDepth = rng.rnd();
    const localLoft = mix(0.015, loft, Math.pow(layerDepth, 0.72));
    const lockShade = 0.56 + 0.54 * rng.rnd();

    emitFiber(ctx, steps, 0.011, (t) => {
      const phi = startPhi + travelPhi * Math.pow(t, 0.84);
      // Curved M-arch: keep elevation slightly lifted over forehead before sweeping down at temples
      const archLift = partedForehead ? Math.sin(t * Math.PI) * 0.045 * ramp(0.65, 0.2, startElev) : 0;
      const elev = clamp(mix(startElev, endElev, Math.pow(t, 1.18)) + archLift, -0.14, 0.98);
      const absPhi = Math.abs(phi);
      const templeDip = sideCover * ramp(0.32, 1.15, absPhi);
      const minElev = hairlineBase + 0.02 * gauss((absPhi - 0.38) / 0.22) - templeDip;
      if (elev < minElev && absPhi < 1.28) return null;

      const crownLoft = partArchLoft(phi, partPhi, localLoft) * (0.8 + 0.22 * Math.sin(t * Math.PI * 0.85));
      const [x, y, z] = scalpPoint(phi, elev, crownLoft, headWidthScale);

      const env = ramp(0, 0.1, t) * ramp(1.03, 0.72, t);
      const hairlineFade = ramp(minElev, minElev + 0.075, elev);
      const partSoft = partedForehead
        ? 0.48 + 0.52 * ramp(0.01, 0.14, Math.abs(phi - partPhi))
        : 1;
      const { lumMul, specWhite } = hairShading(x, y, z, t, lockShade, headWidthScale);

      return {
        x,
        y,
        z,
        lum: (0.17 + 0.31 * env) * lumMul * hairlineFade * partSoft * lumScale,
        size: 1.06 + 0.46 * (1 - t * 0.25),
        white: specWhite * partSoft,
        sway: 0.05 + 0.1 * t,
      };
    });
  }
}

const buildNone: HairStyleBuilder = () => {
  // Iconic bare Voxa silhouette
};

/**
 * Clean sculpted buzz cut with flush scalp fit, realistic curved hairline,
 * tapered temple fade, and rich directional micro-bristles across the crown.
 */
const buildBuzz: HairStyleBuilder = (ctx) => {
  const { config, rng, headWidthScale, emitter, hairRgb } = ctx;
  const density = clamp(config.hair.density, 0.25, 1);
  const vol = clamp(config.hair.volume, 0, 1);
  const len = clamp(config.hair.length, 0, 1);
  const count = Math.round(5200 * density);

  for (let i = 0; i < count; i++) {
    const phi = (rng.rnd() * 2 - 1) * Math.PI * 0.74;
    const elev = Math.pow(rng.rnd(), 0.56);
    const absPhi = Math.abs(phi);

    const templeCorner = 0.048 * gauss((absPhi - 0.52) / 0.2);
    const sideDrop = 0.32 * ramp(0.56, 1.32, absPhi);
    const hairlineElev = 0.21 + templeCorner - sideDrop;
    if (elev < hairlineElev) continue;

    const topWeight = ramp(0.14, 0.62, elev);
    const maxLoft = 0.015 + (0.045 + vol * 0.085 + len * 0.045) * topWeight;
    const bristleLoft = maxLoft * Math.pow(rng.rnd(), 0.55);
    const [x, y, z] = scalpPoint(phi, elev, bristleLoft, headWidthScale);

    const occ = headOcclusion(x, y, z, headWidthScale);
    if (occ < 0.05) continue;

    const hairlineFade = ramp(hairlineElev, hairlineElev + 0.09, elev);
    const sideFade = mix(0.45, 1, topWeight);
    const { lumMul, specWhite } = hairShading(x, y, z, 0.25, 0.55 + 0.55 * rng.rnd(), headWidthScale);
    const lum = (0.16 + 0.3 * rng.rnd()) * hairlineFade * sideFade * lumMul * occ;

    emitter.emit(
      x + rng.rand() * 0.008,
      y + rng.rand() * 0.008,
      z + rng.rand() * 0.008,
      lum,
      1.0 + 0.48 * rng.rnd(),
      specWhite * 0.85,
      0.001,
      0.001,
      hairRgb
    );
  }
};

/**
 * Modern textured short crop:
 * Full flush crown coverage, neat tapered sides hugging the temples,
 * cohesive directional locks with natural forehead texture & balanced rounded silhouette.
 */
const buildShort: HairStyleBuilder = (ctx) => {
  const { config, rng, headWidthScale } = ctx;
  const density = clamp(config.hair.density, 0.25, 1);
  const vol = clamp(config.hair.volume, 0, 1);
  const len = clamp(config.hair.length, 0, 1);

  emitCrownCap(ctx, {
    partPhi: -0.22,
    loft: 0.09 + vol * 0.15,
    density: density * 1.1,
    hairlineBase: 0.19,
    sideCover: 0.3,
    sweptDir: 0.22,
    lumScale: 0.94,
  });

  const lockCount = Math.round(34 + 18 * density);
  const fibersPerLock = Math.round(5 + 3 * density);
  const steps = 16;

  for (let l = 0; l < lockCount; l++) {
    const phiBase = ((l + 0.5 + rng.rand() * 0.7) / lockCount - 0.5) * Math.PI * 1.24;
    const elevBase = 0.22 + Math.pow(rng.rnd(), 0.7) * 0.7;
    const absPhi = Math.abs(phiBase);
    const isTop = absPhi < 0.9 && elevBase > 0.32;
    const crownProfile = gauss(phiBase / 0.85);
    const lockLoft = isTop
      ? 0.085 + vol * (0.15 + 0.14 * crownProfile)
      : 0.035 + vol * 0.075;
    const lockLen = (isTop ? 0.16 + len * 0.2 : 0.1 + len * 0.1) * (0.82 + 0.36 * rng.rnd());
    const sweepPhi = isTop ? 0.22 + 0.22 * rng.rnd() : Math.sign(phiBase || 1) * (0.06 + 0.1 * rng.rnd());
    const liftArch = isTop ? 0.03 + vol * 0.075 : 0.01;
    const lockShade = 0.54 + 0.52 * rng.rnd();

    for (let f = 0; f < fibersPerLock; f++) {
      const fPhiOff = rng.rand() * 0.09;
      const fElevOff = rng.rand() * 0.06;
      const fLenMul = 0.84 + 0.32 * rng.rnd();
      const fLoftMul = 0.65 + 0.45 * rng.rnd();

      emitFiber(ctx, steps, 0.01, (t) => {
        const tl = t * fLenMul;
        const phi = phiBase + fPhiOff + sweepPhi * tl;
        const elev = clamp(elevBase + fElevOff - tl * (isTop ? 0.22 : 0.3), -0.08, 0.95);
        const arch = Math.sin(t * Math.PI * 0.85);
        const [bx, by, bz] = scalpPoint(phi, elev, lockLoft * fLoftMul + arch * liftArch, headWidthScale);

        const frontLift = isTop ? arch * (0.02 + 0.045 * vol) * gauss(phi / 0.82) : 0;
        const y = by + frontLift - tl * lockLen * (isTop ? 0.42 : 0.9);
        const z = bz + (isTop && Math.abs(phi) < 0.8 ? arch * (0.035 + 0.045 * len) : -t * 0.02);
        const x = bx + (isTop ? Math.sin(t * 2.2) * 0.018 : Math.sign(phiBase || 1) * t * 0.015);

        if (y < 0.3 && Math.abs(x) < 0.52 * headWidthScale && z > 1.12) return null;

        const env = ramp(0, 0.14, t) * ramp(1.03, 0.66, t);
        const { lumMul, specWhite } = hairShading(x, y, z, t, lockShade, headWidthScale);

        return {
          x,
          y,
          z,
          lum: (0.17 + 0.33 * env) * lumMul,
          size: 1.06 + 0.48 * (1 - t * 0.3),
          white: specWhite,
          sway: t * 0.28,
        };
      });
    }
  }
};

/**
 * Classic refined side-parted hairstyle:
 * Crisp left-side part, smooth sweeping arch over upper forehead and crown to the right,
 * sleek tapered sides hugging the temples cleanly.
 */
const buildParted: HairStyleBuilder = (ctx) => {
  const { config, rng, headWidthScale } = ctx;
  const density = clamp(config.hair.density, 0.25, 1);
  const vol = clamp(config.hair.volume, 0, 1);
  const len = clamp(config.hair.length, 0, 1);
  const partPhi = -0.44;

  emitCrownCap(ctx, {
    partPhi,
    loft: 0.1 + vol * 0.17,
    density: density * 1.15,
    hairlineBase: 0.19,
    sideCover: 0.3,
    lumScale: 0.95,
    partedForehead: true,
  });

  const lockCount = Math.round(38 + 18 * density);
  const fibersPerLock = Math.round(5 + 3 * density);
  const steps = 19;

  for (let l = 0; l < lockCount; l++) {
    const isMajorSide = l < lockCount * 0.66;
    const side = isMajorSide ? 1 : -1;
    const u = rng.rnd();
    const phi0 = isMajorSide
      ? partPhi + 0.03 + Math.pow(u, 0.85) * 1.56
      : partPhi - 0.03 - Math.pow(u, 0.85) * 1.12;
    const elev0 = 0.24 + Math.pow(rng.rnd(), 0.72) * 0.68;
    const nearPart = gauss((phi0 - partPhi) / 0.55);
    const baseLoft = 0.09 + vol * (0.15 + 0.16 * nearPart);
    const strandDrop = (0.18 + len * 0.26) * (0.8 + 0.38 * rng.rnd());
    const sweepSpan = isMajorSide ? 0.42 + 0.22 * nearPart : -0.28 - 0.14 * nearPart;
    const lockShade = 0.56 + 0.5 * rng.rnd();

    for (let f = 0; f < fibersPerLock; f++) {
      const fPhi = rng.rand() * 0.075;
      const fElev = rng.rand() * 0.055;
      const fLoftMul = 0.65 + 0.45 * rng.rnd();
      const fDrop = strandDrop * (0.85 + 0.3 * rng.rnd());

      emitFiber(ctx, steps, 0.011, (t) => {
        const arch = Math.sin(t * Math.PI * 0.82);
        const phi = phi0 + fPhi + sweepSpan * Math.pow(t, 0.9);
        const elev = clamp(elev0 + fElev - t * 0.38, -0.14, 0.96);
        const loft = partArchLoft(phi, partPhi, baseLoft * fLoftMul) + arch * (0.04 + 0.07 * vol) * nearPart;
        const [bx, by, bz] = scalpPoint(phi, Math.max(-0.12, elev), loft, headWidthScale);

        const y = by - Math.pow(t, 1.2) * fDrop + arch * 0.035 * vol * nearPart;
        const x = bx + side * t * (0.025 + 0.04 * vol) * headWidthScale;
        const z = bz + (Math.abs(phi) < 0.8 ? arch * 0.048 : -t * 0.035);

        if (y < 0.26 && Math.abs(x) < 0.52 * headWidthScale && z > 1.1) return null;

        const env = ramp(0, 0.13, t) * ramp(1.03, 0.66, t);
        const { lumMul, specWhite } = hairShading(x, y, z, t, lockShade, headWidthScale);

        return {
          x,
          y,
          z,
          lum: (0.17 + 0.34 * env) * lumMul,
          size: 1.06 + 0.46 * (1 - t * 0.3),
          white: specWhite,
          sway: t * t * 0.42,
        };
      });
    }
  }
};

/** Smoothly pushes a value outward to stay >= target without flattening distinct strands onto a wall */
function smoothBarrier(val: number, target: number, softness: number): number {
  const deficit = target - val;
  if (deficit <= 0) return val;
  return target + softness * 0.22 * (1 - Math.exp(-deficit / softness));
}

/**
 * Shared cascading draped-lock generator for Bob, Long, and Wavy hairstyles.
 * Builds:
 *  1) Full parted crown cap with natural curved forehead M-arch (no V-triangle gap!)
 *  2) Soft face-framing forehead/cheek sweeps
 *  3) Inner back-curtain locks flowing directly beside the jawline and neck (no empty gap beside neck!)
 *  4) Layered outer cascading locks draping past cheeks & shoulders with wave/tuck silhouettes
 */
function buildCascadingStyle(
  ctx: HairBuildContext,
  opts: {
    partPhi: number;
    baseDrop: number;
    lengthRange: number;
    upperClearance: number;
    midVolume: number;
    inwardTuck: number;
    waveAmp: number;
    waveFreqMin: number;
    waveFreqMax: number;
    withWispyBangs: boolean;
    withInnerCurtain: boolean;
    lockBaseCount: number;
    fibersPerLock: number;
    stepsPerFiber: number;
    swayScale: number;
    tipKeepBright: number;
  }
): void {
  const { config, rng, headWidthScale } = ctx;
  const density = clamp(config.hair.density, 0.25, 1);
  const vol = clamp(config.hair.volume, 0, 1);
  const len = clamp(config.hair.length, 0, 1);
  const totalDrop = opts.baseDrop + len * opts.lengthRange;

  // 1. Full, flush-rooted crown cap with natural parted forehead curve (zero V-gap!)
  emitCrownCap(ctx, {
    partPhi: opts.partPhi,
    loft: 0.11 + vol * 0.18,
    density: density * 1.25,
    hairlineBase: 0.17,
    sideCover: 0.28,
    lumScale: 1.0,
    partedForehead: true,
  });

  // 2. Soft forehead-framing sweep / curtain bangs curving naturally from the part to the temples
  const frontSweepLocks = Math.round((opts.withWispyBangs ? 16 : 12) * density);
  for (let b = 0; b < frontSweepLocks; b++) {
    const s = b % 2 === 0 ? 1 : -1;
    const frac = Math.floor(b / 2) / Math.max(1, Math.floor(frontSweepLocks / 2));
    const phi0 = opts.partPhi + s * (0.025 + frac * 0.34);
    const sweepEndPhi = s * (0.72 + frac * 0.4);
    const sweepDrop = opts.withWispyBangs ? 0.5 + len * 0.14 : 0.78 + len * 0.24;
    const lockShade = 0.62 + 0.46 * rng.rnd();

    for (let f = 0; f < 4; f++) {
      const fPhi = rng.rand() * 0.055;
      const fLoft = mix(0.025, 0.11 + vol * 0.12, rng.rnd());
      const fDrop = sweepDrop * (0.86 + 0.26 * rng.rnd());
      emitFiber(ctx, 20, 0.008, (t) => {
        const phi = mix(phi0, sweepEndPhi, Math.pow(t, 0.72)) + fPhi;
        // Start along front part line (elev ~ 0.36..0.72) and arch smoothly outward over upper brow corners
        const startE = mix(0.42, 0.74, frac);
        const elev = clamp(mix(startE, 0.0, Math.pow(t, 1.05)) + Math.sin(t * Math.PI) * 0.05, -0.06, 0.92);
        const loft = partArchLoft(phi, opts.partPhi, fLoft) + Math.sin(t * Math.PI) * 0.025;
        const [bx, by, bz] = scalpPoint(phi, elev, loft, headWidthScale);
        const dropT = clamp((t - 0.36) / 0.64, 0, 1);
        const y = by - Math.pow(dropT, 1.12) * fDrop * 0.55;
        const fw = faceHalfWidth(y, headWidthScale);
        let x = bx + s * dropT * 0.035 * headWidthScale;
        if (y < 0.23 && Math.abs(x) < (opts.withWispyBangs ? 0.46 : 0.56) * headWidthScale) {
          x = s * smoothBarrier(Math.abs(x), (opts.withWispyBangs ? 0.48 : 0.58) * headWidthScale, 0.07);
        } else if (y < 0.32) {
          const minX = fw + 0.015 * headWidthScale;
          if (Math.abs(x) < minX) x = s * smoothBarrier(Math.abs(x), minX, 0.06);
        }
        const env = ramp(0, 0.1, t) * ramp(1.02, 0.62, t);
        const { lumMul, specWhite } = hairShading(x, y, bz, t, lockShade, headWidthScale);
        return {
          x,
          y,
          z: bz + 0.025 * Math.sin(t * Math.PI * 0.8),
          lum: (0.18 + 0.31 * env) * lumMul,
          size: 1.02 + 0.42 * (1 - t * 0.35),
          white: specWhite,
          sway: t * t * 0.48,
        };
      });
    }
  }

  // 3. Inner back-curtain locks (for Long & Wavy):
  //    Fills the full volume behind the jaw and right alongside the neck & trapezius
  //    so long/wavy hair flows as a lush, rich, unbroken mane instead of thin outer ropes!
  if (opts.withInnerCurtain) {
    const innerLocks = Math.round(22 * (0.65 + 0.45 * density));
    const innerFibers = Math.max(4, Math.round(5 * (0.65 + 0.45 * density)));
    for (let l = 0; l < innerLocks; l++) {
      const side = l % 2 === 0 ? 1 : -1;
      const rank = Math.floor(l / 2) / Math.max(1, Math.floor(innerLocks / 2));
      // Spans tightly from just beside the neck (0.48) out to mid-curtain (0.82)
      const lane = clamp(rank + rng.rand() * 0.12, 0, 1);
      const lockDrop = totalDrop * (0.88 + 0.22 * rng.rnd());
      const lockWaveFreq = mix(opts.waveFreqMin, opts.waveFreqMax, rng.rnd());
      const lockWavePhase = rng.rnd() * 6.283;
      const lockShade = 0.46 + 0.42 * rng.rnd(); // Slightly deeper inner shadow for realistic 3D depth!

      for (let f = 0; f < innerFibers; f++) {
        const fSpreadX = rng.rand() * 0.065 * headWidthScale;
        const fLenMul = 0.86 + 0.24 * rng.rnd();
        const fPhaseOff = rng.rand() * 0.22;
        const startY = mix(0.26, -0.05, lane * 0.5 + rng.rnd() * 0.5);
        const fSteps = Math.max(18, Math.round(opts.stepsPerFiber * 0.82 * fLenMul));

        emitFiber(ctx, fSteps, 0.011, (t) => {
          const y = startY - Math.pow(t, 1.02) * lockDrop * fLenMul;
          if (y < -1.94) return null;

          // Hugs behind the jaw (y ~ -0.5..-1.0) and flows richly right beside the neck (|x| ~ 0.47..0.80)
          const neckEdge = faceHalfWidth(y, headWidthScale);
          const innerBandW = mix(0.03, 0.34 + 0.12 * vol, lane) * headWidthScale;
          const waveEnv = Math.sin(t * Math.PI * 0.92) * ramp(0.06, 0.28, t);
          const waveVal = Math.sin(t * lockWaveFreq + lockWavePhase + fPhaseOff);
          const waveX = opts.waveAmp * 0.72 * (0.7 + 0.55 * vol) * waveEnv * waveVal;
          const shoulderRest = y < -1.35 ? ramp(-1.35, -1.85, y) * (0.08 + 0.1 * lane) * headWidthScale : 0;

          const x = side * (neckEdge + innerBandW + shoulderRest) + fSpreadX + waveX;
          // Sit cleanly behind the jaw & neck plane in Z (occlusion keeps the jaw/neck edge razor crisp!)
          const z = mix(0.46, 0.66, lane) - t * 0.12 + rng.rand() * 0.03;

          const topFade = ramp(0, 0.14, t);
          const tipFade = mix(opts.tipKeepBright, 1, ramp(1.02, 0.76, t)) * ramp(1.02, 0.88, t);
          const bottomFade = ramp(-1.94, -1.66, y);
          const env = topFade * tipFade * bottomFade;
          if (env < 0.025) return null;

          const crestBoost = opts.waveAmp > 0.025 ? 0.8 + 0.42 * Math.abs(waveVal) : 1;
          const { lumMul, specWhite } = hairShading(x, y, z, t, lockShade, headWidthScale);

          return {
            x,
            y,
            z,
            lum: (0.14 + 0.28 * env) * lumMul * crestBoost,
            size: 1.05 + 0.48 * (1 - t * 0.3),
            white: specWhite * 0.8 * crestBoost,
            sway: t * t * opts.swayScale * 0.85,
          };
        });
      }
    }
  }

  // 4. Layered outer cascading locks flowing continuously from rounded crown over temples & jaw
  const lockCount = Math.round(opts.lockBaseCount * (0.68 + 0.48 * density));
  const fibersPerLock = Math.max(4, Math.round(opts.fibersPerLock * (0.68 + 0.42 * density)));

  for (let l = 0; l < lockCount; l++) {
    const side = l % 2 === 0 ? 1 : -1;
    const rank = Math.floor(l / 2) / Math.max(1, Math.floor(lockCount / 2));
    const depthLayer = clamp(rank + rng.rand() * 0.08, 0, 1);

    const startPhi = opts.partPhi + side * (0.06 + depthLayer * 0.5 + rng.rnd() * 0.16);
    const startElev = mix(0.84, 0.5, Math.pow(depthLayer, 0.72) * 0.65 + rng.rnd() * 0.35);
    const targetSidePhi = side * (0.58 + Math.pow(depthLayer, 0.85) * 1.32);

    const isFaceFrame = depthLayer < 0.22;
    const layerLenMul = isFaceFrame
      ? 0.78 + 0.18 * (depthLayer / 0.22) + rng.rnd() * 0.08
      : 0.88 + 0.2 * rng.rnd();
    const lockDrop = totalDrop * layerLenMul;

    const baseClearance =
      (opts.upperClearance * (0.2 + 0.95 * Math.pow(depthLayer, 0.72)) +
        vol * (0.055 + 0.115 * Math.sin(depthLayer * Math.PI * 0.88))) *
      headWidthScale;
    const crownLoft = mix(0.03, 0.13 + vol * 0.19, Math.pow(depthLayer, 0.55) * (0.65 + 0.35 * rng.rnd()));
    const lockWaveFreq = mix(opts.waveFreqMin, opts.waveFreqMax, rng.rnd());
    const lockWavePhase = rng.rnd() * 6.283;
    const lockSwayCurve = (rng.rnd() - 0.5) * 0.06;
    const lockShade = 0.52 + 0.6 * rng.rnd();

    for (let f = 0; f < fibersPerLock; f++) {
      const ribbonU = f / Math.max(1, fibersPerLock - 1) - 0.5;
      const fPhiSpread = ribbonU * 0.085 + rng.rand() * 0.03;
      const fElevSpread = rng.rand() * 0.045;
      const fClearSpread = (ribbonU * 0.042 + rng.rand() * 0.025) * headWidthScale;
      const fZSpread = rng.rand() * 0.048;
      const fLenMul = 0.88 + 0.22 * rng.rnd();
      const fPhaseOff = rng.rand() * 0.24;
      const fSteps = Math.max(18, Math.round(opts.stepsPerFiber * fLenMul));

      emitFiber(ctx, fSteps, 0.009, (t) => {
        const crownBlend = ramp(0, 0.36, t);
        const drapeT = clamp((t - 0.2) / 0.8, 0, 1);

        const phi = mix(startPhi, targetSidePhi, Math.pow(crownBlend, 0.72)) + fPhiSpread * (0.35 + 0.85 * t);
        const domeElev = mix(startElev + fElevSpread, 0.02, Math.pow(clamp(t / 0.44, 0, 1), 0.92));
        const loft = partArchLoft(phi, opts.partPhi, crownLoft) * (0.88 + 0.16 * Math.sin(crownBlend * Math.PI));
        const [sx, sy, sz] = scalpPoint(phi, domeElev, loft, headWidthScale);

        const y = sy - Math.pow(drapeT, 1.04) * lockDrop * fLenMul;
        if (y < -1.94) return null;

        const contourX = faceHalfWidth(y, headWidthScale);
        const midBell = Math.sin(drapeT * Math.PI * 0.92) * opts.midVolume * (0.45 + 0.8 * vol);
        const tuckCurve = opts.inwardTuck * Math.pow(ramp(0.45, 1, drapeT), 1.55);
        const shoulderDrape =
          y < -1.35 ? ramp(-1.35, -1.85, y) * (0.05 + 0.09 * depthLayer) * headWidthScale : 0;

        const waveEnv = Math.sin(drapeT * Math.PI * 0.95) * ramp(0.04, 0.26, drapeT);
        const waveVal = Math.sin(drapeT * lockWaveFreq + lockWavePhase + fPhaseOff);
        const waveX = opts.waveAmp * (0.7 + 0.65 * vol) * waveEnv * waveVal;
        const waveZ =
          opts.waveAmp *
          0.7 *
          (0.7 + 0.65 * vol) *
          waveEnv *
          Math.cos(drapeT * lockWaveFreq + lockWavePhase + fPhaseOff);

        // Allow inner-front locks to hug closer to the jawline/neck while outer locks hold fuller width
        const minAnchor = mix(0.48, 0.68, Math.pow(depthLayer, 0.65)) * headWidthScale;
        const anchorHalfW = Math.max(contourX, mix(0.68 * headWidthScale, minAnchor, drapeT));
        const naturalDrapeX =
          side *
            (anchorHalfW +
              baseClearance +
              fClearSpread +
              midBell * headWidthScale -
              tuckCurve * headWidthScale +
              shoulderDrape) +
          waveX +
          lockSwayCurve * drapeT * drapeT;

        const drapeBlend = ramp(0.16, 0.46, t);
        let x = mix(sx, naturalDrapeX, drapeBlend);

        if (y < 0.42 && y > -1.08) {
          const minX = contourX + (0.015 + 0.036 * depthLayer) * headWidthScale;
          const absX = Math.abs(x);
          if (absX < minX) {
            x = side * smoothBarrier(absX, minX, 0.08);
          }
        }

        const frontBackZ = mix(1.06, 0.36, Math.pow(depthLayer, 0.9));
        const targetZ =
          frontBackZ -
          drapeT * (0.06 + 0.14 * depthLayer) +
          (isFaceFrame ? 0.14 * Math.sin(drapeT * Math.PI * 0.8) : 0) +
          waveZ +
          fZSpread;
        const z = mix(sz, targetZ, drapeBlend);

        const rootFade = ramp(0, 0.08, t);
        const tipFade = mix(opts.tipKeepBright, 1, ramp(1.02, 0.78, t)) * ramp(1.02, 0.88, t);
        const bottomFade = ramp(-1.94, -1.68, y);
        const env = rootFade * tipFade * bottomFade;
        if (env < 0.025) return null;

        const crestBoost = opts.waveAmp > 0.025 ? 0.78 + 0.48 * Math.abs(waveVal) : 1;
        const depthLight = mix(1.04, 0.78, depthLayer * 0.5);
        const { lumMul, specWhite } = hairShading(x, y, z, t, lockShade, headWidthScale);

        return {
          x,
          y,
          z,
          lum: (0.15 + 0.34 * env) * lumMul * crestBoost * depthLight,
          size: 1.05 + 0.5 * (1 - t * 0.32),
          white: specWhite * crestBoost,
          sway: drapeT * drapeT * opts.swayScale,
        };
      });
    }
  }
}

const buildBob: HairStyleBuilder = (ctx) => {
  buildCascadingStyle(ctx, {
    partPhi: -0.09,
    baseDrop: 0.78,
    lengthRange: 0.44,
    upperClearance: 0.095,
    midVolume: 0.1,
    inwardTuck: 0.2,
    waveAmp: 0.014,
    waveFreqMin: 3.0,
    waveFreqMax: 4.2,
    withWispyBangs: true,
    withInnerCurtain: false,
    lockBaseCount: 44,
    fibersPerLock: 7,
    stepsPerFiber: 28,
    swayScale: 0.7,
    tipKeepBright: 0.45,
  });
};

const buildLong: HairStyleBuilder = (ctx) => {
  buildCascadingStyle(ctx, {
    partPhi: -0.06,
    baseDrop: 1.54,
    lengthRange: 0.58,
    upperClearance: 0.105,
    midVolume: 0.08,
    inwardTuck: 0.015,
    waveAmp: 0.024,
    waveFreqMin: 3.2,
    waveFreqMax: 4.8,
    withWispyBangs: false,
    withInnerCurtain: true,
    lockBaseCount: 44,
    fibersPerLock: 6,
    stepsPerFiber: 36,
    swayScale: 1.0,
    tipKeepBright: 0.55,
  });
};

const buildWavy: HairStyleBuilder = (ctx) => {
  buildCascadingStyle(ctx, {
    partPhi: -0.07,
    baseDrop: 1.42,
    lengthRange: 0.56,
    upperClearance: 0.115,
    midVolume: 0.14,
    inwardTuck: 0.02,
    waveAmp: 0.095,
    waveFreqMin: 7.5,
    waveFreqMax: 10.5,
    withWispyBangs: false,
    withInnerCurtain: true,
    lockBaseCount: 42,
    fibersPerLock: 6,
    stepsPerFiber: 36,
    swayScale: 1.12,
    tipKeepBright: 0.52,
  });
};

/**
 * Elegant high chignon / sculpted updo:
 * Silky pulled-back crown strands converging seamlessly into a plush, rounded
 * woven chignon dome at the crown apex, framed by delicate cheekbone-hugging tendrils.
 */
const buildUpdo: HairStyleBuilder = (ctx) => {
  const { config, rng, headWidthScale } = ctx;
  const density = clamp(config.hair.density, 0.25, 1);
  const vol = clamp(config.hair.volume, 0, 1);
  const len = clamp(config.hair.length, 0, 1);

  const bunCenterY = 1.14 + vol * 0.08;
  const bunCenterZ = 0.58 - vol * 0.04;

  // 1. Silky flush pulled-back crown strands (randomized azimuth so zero comb striping)
  const crownFibers = Math.round(240 * density);
  for (let i = 0; i < crownFibers; i++) {
    const phiBase = (rng.rnd() * 2 - 1) * Math.PI * 0.78;
    const absPhi = Math.abs(phiBase);
    const templeCorner = 0.035 * gauss((absPhi - 0.52) / 0.22);
    const elevBase = clamp(0.19 + templeCorner - 0.26 * ramp(0.55, 1.32, absPhi) + rng.rand() * 0.06, -0.04, 0.38);
    const fLoft = mix(0.015, 0.075 + vol * 0.1, rng.rnd());
    const lockShade = 0.56 + 0.52 * rng.rnd();

    emitFiber(ctx, 18, 0.01, (t) => {
      const phi = mix(phiBase, phiBase * 0.14, Math.pow(t, 1.1));
      const elev = mix(elevBase, 0.98, Math.pow(t, 0.86));
      const [bx, by, bz] = scalpPoint(phi, elev, fLoft + Math.sin(t * Math.PI) * 0.025, headWidthScale);
      const y = mix(by, bunCenterY - 0.02, Math.pow(t, 3.0));
      const z = mix(bz, bunCenterZ, Math.pow(t, 2.2));
      const env = ramp(0, 0.12, t) * ramp(1.02, 0.84, t);
      const { lumMul, specWhite } = hairShading(bx, y, z, t, lockShade, headWidthScale);
      return {
        x: bx,
        y,
        z,
        lum: (0.17 + 0.33 * env) * lumMul,
        size: 1.04 + 0.44 * env,
        white: specWhite,
        sway: 0.04,
      };
    });
  }

  // 2. Plush, genuinely rounded dome chignon woven from diagonal crossing ribbon arcs
  const bunRadiusX = (0.28 + vol * 0.1 + len * 0.06) * headWidthScale;
  const bunRadiusY = 0.26 + vol * 0.1 + len * 0.055;
  const bunRadiusZ = 0.26 + vol * 0.09 + len * 0.055;
  const arcs = Math.round(64 * density);

  for (let c = 0; c < arcs; c++) {
    // Diagonal great-circle woven arcs over a rounded sphere -> soft, organic rounded dome!
    const az0 = rng.rnd() * 6.283;
    const tilt = (rng.rnd() * 2 - 1) * 1.15;
    const cosTilt = Math.cos(tilt);
    const sinTilt = Math.sin(tilt);
    const arcSpan = 1.9 + rng.rnd() * 1.6;
    const shell = 0.68 + 0.34 * Math.pow(rng.rnd(), 0.5);
    const lockShade = 0.58 + 0.56 * rng.rnd();

    for (let f = 0; f < 3; f++) {
      const fAz = az0 + rng.rand() * 0.18;
      const fShell = shell + rng.rand() * 0.05;
      emitFiber(ctx, 18, 0.008, (t) => {
        const u = (t - 0.5) * arcSpan;
        // Point on tilted great circle arc
        const lx = Math.cos(u);
        const ly = Math.sin(u) * sinTilt;
        const lz = Math.sin(u) * cosTilt;
        // Rotate around Y by fAz
        const cosA = Math.cos(fAz);
        const sinA = Math.sin(fAz);
        const rx = lx * cosA - lz * sinA;
        const rz = lx * sinA + lz * cosA;
        const ry = ly;

        // Tuck bottom gently into the crown apex so the chignon sits flush on the head
        const yVal = bunCenterY + ry * bunRadiusY * fShell;
        if (yVal < bunCenterY - bunRadiusY * 0.62) return null;

        const x = rx * bunRadiusX * fShell;
        const z = bunCenterZ + rz * bunRadiusZ * fShell;
        const env = ramp(0, 0.14, t) * ramp(1, 0.84, t);
        const topLight = 0.62 + 0.56 * clamp(ry * 0.55 + 0.55);
        const { lumMul, specWhite } = hairShading(x, yVal, z, t, lockShade, headWidthScale);

        return {
          x,
          y: yVal,
          z,
          lum: (0.17 + 0.35 * env) * topLight * lumMul,
          size: 1.05 + 0.46 * rng.rnd(),
          white: specWhite * 1.12,
          sway: 0.06,
        };
      });
    }
  }

  // 3. Delicate cheekbone-hugging curling temple tendrils (properly anchored in 3D Z!)
  const tendrilLocks = Math.round(10 * density);
  for (let i = 0; i < tendrilLocks; i++) {
    const s = i % 2 === 0 ? 1 : -1;
    const spread = Math.floor(i / 2) / Math.max(1, Math.floor(tendrilLocks / 2));
    // Anchor right at front temple hairline (phi ~ 0.72..0.90) so tendril hugs cheek from every angle
    const phi0 = s * (0.72 + spread * 0.2);
    const tendrilLen = (0.4 + len * 0.42) * (0.82 + 0.32 * rng.rnd());
    const phase = rng.rnd() * 6.28;
    const lockShade = 0.68 + 0.42 * rng.rnd();

    for (let f = 0; f < 3; f++) {
      const fOff = rng.rand() * 0.018;
      emitFiber(ctx, 20, 0.007, (t) => {
        const [bx, by, bz] = scalpPoint(phi0, mix(0.18, -0.02, clamp(t * 2, 0, 1)), 0.025, headWidthScale);
        const y = by - Math.pow(t, 1.04) * tendrilLen;
        const fw = faceHalfWidth(y, headWidthScale);
        const curl = Math.sin(t * 6.0 + phase) * 0.028 * Math.sin(t * Math.PI);
        const x = s * (fw + 0.012 + spread * 0.022) + fOff + curl;
        // Follow the actual cheek edge curvature closely in Z so tendrils hug the cheek in 3/4 turns
        const z =
          mix(bz, 0.76 - spread * 0.1, clamp(t * 1.15, 0, 1)) +
          Math.cos(t * 6.0 + phase) * 0.016 * Math.sin(t * Math.PI);
        const env = ramp(0, 0.12, t) * ramp(1.02, 0.55, t);
        const { lumMul, specWhite } = hairShading(x, y, z, t, lockShade, headWidthScale);
        return {
          x,
          y,
          z,
          lum: (0.17 + 0.3 * env) * lumMul,
          size: 0.98 + 0.38 * (1 - t * 0.4),
          white: specWhite,
          sway: t * t * 0.85,
        };
      });
    }
  }
};

export const HAIR_BUILDERS: Record<AvatarHairStyle, HairStyleBuilder> = {
  none: buildNone,
  buzz: buildBuzz,
  short: buildShort,
  parted: buildParted,
  bob: buildBob,
  long: buildLong,
  wavy: buildWavy,
  updo: buildUpdo,
};

export function buildHairLayer(
  config: AvatarAppearanceConfig,
  morph: ResolvedMorphParams,
  rng: SeededRng,
  emitter: HairPointEmitter
): void {
  const builder = HAIR_BUILDERS[config.hair.style] ?? buildNone;
  const hairRgb = parseHexRgb(config.hair.color);
  const headWidthScale = 1 + morph.faceWidth * 0.105;
  builder({
    config,
    morph,
    rng,
    emitter,
    hairRgb,
    headWidthScale,
  });
}
