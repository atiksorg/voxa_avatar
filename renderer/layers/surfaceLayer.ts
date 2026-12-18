import type { AvatarPoint } from '../types';
import { clamp, mix, parseHexRgb } from '../math';

/**
 * Applies surface tint or 384x512 portrait texture UV color projection to face points
 * while keeping independent hair color intact when hair has an explicit color override.
 */
export function applySurfaceColors(
  points: AvatarPoint[],
  baseRgb: Float32Array,
  options: {
    textureData: Uint8ClampedArray | null;
    tintHex: string | null;
    strength: number;
    hairHasCustomColor: boolean;
    facialHairHasCustomColor?: boolean;
  }
): void {
  const amount = clamp(options.strength, 0, 1);
  const tint = parseHexRgb(options.tintHex);
  const data = options.textureData;

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    // Preserve glasses (kind 7), custom hair tint (kind 5), and custom facial hair tint (kind 6)
    if (
      p.kind === 7 ||
      (p.kind === 5 && options.hairHasCustomColor) ||
      (p.kind === 6 && options.facialHairHasCustomColor)
    ) {
      p.red = baseRgb[3 * i];
      p.green = baseRgb[3 * i + 1];
      p.blue = baseRgb[3 * i + 2];
      continue;
    }

    const x = clamp((p.x + 0.85) / 1.7);
    const y = clamp((1.13 - p.y) / 2.3);
    const offset = (Math.round(y * 511) * 384 + Math.round(x * 383)) * 4;
    const isHairMatched = p.kind === 5 || p.kind === 6;
    const hairFactor = isHairMatched ? 0.85 : 1;
    const a =
      data && !isHairMatched
        ? (amount * data[offset + 3]) / 255
        : tint
          ? amount * hairFactor
          : 0;

    for (let k = 0; k < 3; k++) {
      const base = baseRgb[3 * i + k];
      let val =
        data && !isHairMatched
          ? 0.057 + 0.943 * (data[offset + k] / 255)
          : tint
            ? (tint[k] / 255) * (0.95 + base * 0.16)
            : base;
      const result = mix(base, val, a);
      if (k === 0) p.red = result;
      else if (k === 1) p.green = result;
      else p.blue = result;
    }
  }
}
