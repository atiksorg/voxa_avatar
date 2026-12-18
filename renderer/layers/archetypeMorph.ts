import type { AvatarAppearanceConfig } from '../types';
import { clamp, gauss, ramp } from '../math';

export interface ResolvedMorphParams {
  faceWidth: number;
  jawWidth: number;
  cheekbone: number;
  eyeScale: number;
  noseLength: number;
  lipFullness: number;
  browArch: number;
  browThickness: number;
  lashBoost: number;
  neckSlim: number;
  warmthShift: number;
}

/**
 * Resolves high-level archetype preset (neutral / feminine / masculine)
 * combined with explicit per-feature geometry sliders.
 * Future photo-to-face landmarks can feed directly into this same morph vector.
 */
export function resolveMorphParams(config: AvatarAppearanceConfig): ResolvedMorphParams {
  const { preset, blend } = config.archetype;
  const g = config.geometry;
  const b = clamp(blend, 0, 1);

  let baseFaceWidth = 0;
  let baseJawWidth = 0;
  let baseCheekbone = 0;
  let baseEyeScale = 0;
  let baseNoseLength = 0;
  let baseLipFullness = 0;
  let baseBrowArch = 0;
  let browThickness = 1;
  let lashBoost = 0;
  let neckSlim = 0;
  let warmthShift = 0;

  if (preset === 'feminine') {
    baseFaceWidth = -0.26 * b;
    baseJawWidth = -0.58 * b;
    baseCheekbone = 0.48 * b;
    baseEyeScale = 0.36 * b;
    baseNoseLength = -0.24 * b;
    baseLipFullness = 0.44 * b;
    baseBrowArch = 0.52 * b;
    browThickness = 1 - 0.34 * b;
    lashBoost = 0.65 * b;
    neckSlim = 0.34 * b;
    warmthShift = 0.22 * b;
  } else if (preset === 'masculine') {
    baseFaceWidth = 0.28 * b;
    baseJawWidth = 0.64 * b;
    baseCheekbone = -0.14 * b;
    baseEyeScale = -0.2 * b;
    baseNoseLength = 0.28 * b;
    baseLipFullness = -0.26 * b;
    baseBrowArch = -0.45 * b;
    browThickness = 1 + 0.42 * b;
    lashBoost = -0.18 * b;
    neckSlim = -0.3 * b;
    warmthShift = -0.2 * b;
  }

  return {
    faceWidth: clamp(baseFaceWidth + g.faceWidth, -1.25, 1.25),
    jawWidth: clamp(baseJawWidth + g.jawWidth, -1.25, 1.25),
    cheekbone: clamp(baseCheekbone + g.cheekbone, -1.25, 1.25),
    eyeScale: clamp(baseEyeScale + g.eyeScale, -1.25, 1.25),
    noseLength: clamp(baseNoseLength + g.noseLength, -1.25, 1.25),
    lipFullness: clamp(baseLipFullness + g.lipFullness, -1.25, 1.25),
    browArch: clamp(baseBrowArch + g.browArch, -1.25, 1.25),
    browThickness: clamp(browThickness, 0.55, 1.65),
    lashBoost: clamp(lashBoost, -0.3, 1),
    neckSlim: clamp(neckSlim, -0.5, 0.5),
    warmthShift: clamp(warmthShift, -0.35, 0.35),
  };
}

export function morphFaceCoords(
  x: number,
  y: number,
  z: number,
  m: ResolvedMorphParams
): [number, number, number] {
  const u = Math.abs(x);
  const s = x < 0 ? -1 : 1;

  // Overall face width
  let nx = x * (1 + m.faceWidth * 0.11);
  let ny = y;
  let nz = z;

  // Jawline & chin contour (y around -1.08 .. -0.32)
  const jawZone = ramp(-0.22, -0.78, y) * ramp(-1.32, -0.92, y);
  const chinZone = gauss(u / 0.24) * gauss((y + 0.96) / 0.16);
  nx *= 1 + m.jawWidth * 0.155 * jawZone;
  nz += m.jawWidth * 0.045 * chinZone;
  // Slightly sharpen or square chin tip
  ny -= m.jawWidth * 0.025 * chinZone;

  // Cheekbone lift & prominence
  const cheekZone = gauss((u - 0.44) / 0.2) * gauss((y + 0.17) / 0.18);
  nx += s * m.cheekbone * 0.048 * cheekZone;
  ny += m.cheekbone * 0.032 * cheekZone;
  nz += m.cheekbone * 0.055 * cheekZone;

  // Nose bridge & tip
  const noseZone = gauss(u / 0.145) * gauss((y + 0.33) / 0.18);
  ny -= m.noseLength * 0.042 * noseZone;
  nz += m.noseLength * 0.052 * noseZone;
  nx *= 1 + m.noseLength * 0.06 * noseZone;

  // Brow ridge prominence
  const browRidge = gauss((u - 0.3) / 0.25) * gauss((y - 0.16) / 0.09);
  ny += m.browArch * 0.028 * browRidge;
  nz -= m.browArch * 0.026 * browRidge;

  // Neck taper (y < -0.95)
  const neckZone = ramp(-0.92, -1.42, y);
  if (neckZone > 0) {
    nx *= 1 - m.neckSlim * 0.17 * neckZone;
  }

  return [nx, ny, nz];
}

export function morphLipCoords(
  x: number,
  y: number,
  z: number,
  side: number,
  bell: number,
  m: ResolvedMorphParams
): [number, number, number] {
  const nx = x * (1 + m.faceWidth * 0.05 + m.lipFullness * 0.055);
  const lipOffset = m.lipFullness * 0.024 * bell;
  const ny = y + side * lipOffset;
  const nz = z + m.lipFullness * 0.036 * bell;
  return [nx, ny, nz];
}

export function morphEyeLocal(
  x: number,
  y: number,
  m: ResolvedMorphParams
): [number, number] {
  const sx = 1 + m.eyeScale * 0.13;
  const sy = 1 + m.eyeScale * 0.19;
  return [x * sx, y * sy];
}

export function getEyeCenterX(m: ResolvedMorphParams): number {
  return 0.32 * (1 + m.faceWidth * 0.085);
}
