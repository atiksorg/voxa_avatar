import type { AvatarAppearanceConfig, AvatarGlassesStyle } from '../../contracts/appearance.js';
import { clamp, mix, parseHexRgb, type SeededRng } from '../math';
import { getEyeCenterX, type ResolvedMorphParams } from './archetypeMorph';

export interface GlassesEmitter {
  emit: (
    x: number,
    y: number,
    z: number,
    lum: number,
    size: number,
    white: number,
    rgbOverride: [number, number, number]
  ) => void;
}

interface LensShape {
  rx: number;
  ry: number;
  centerY: number;
  /** Parametric rim curve for theta in [0, 2*PI), side = -1 (left) | +1 (right) */
  point: (theta: number, side: number) => [number, number];
  doubleBridge?: boolean;
  frameThickness: number;
}

function getLensShape(style: AvatarGlassesStyle, eyeScale: number): LensShape | null {
  const sc = 1 + eyeScale * 0.08;
  switch (style) {
    case 'round':
      return {
        rx: 0.215 * sc,
        ry: 0.195 * sc,
        centerY: -0.008,
        frameThickness: 0.013,
        point(theta) {
          return [Math.cos(theta) * this.rx, Math.sin(theta) * this.ry];
        },
      };
    case 'rectangular':
      return {
        rx: 0.235 * sc,
        ry: 0.145 * sc,
        centerY: -0.004,
        frameThickness: 0.015,
        point(theta) {
          // Superellipse (n=4.2) for sleek rounded rectangular frames
          const c = Math.cos(theta);
          const s = Math.sin(theta);
          const p = 0.44;
          const x = Math.sign(c) * Math.pow(Math.abs(c), p) * this.rx;
          const y = Math.sign(s) * Math.pow(Math.abs(s), p) * this.ry;
          return [x, y];
        },
      };
    case 'aviator':
      return {
        rx: 0.242 * sc,
        ry: 0.198 * sc,
        centerY: -0.022,
        doubleBridge: true,
        frameThickness: 0.011,
        point(theta, side) {
          const c = Math.cos(theta);
          const s = Math.sin(theta);
          // Teardrop dip on outer lower corner + slight top brow flatten
          const outer = c * side > 0 ? c * side : 0;
          const lower = s < 0 ? -s : 0;
          const x = c * this.rx * (1 + 0.06 * lower * outer);
          const y =
            s > 0
              ? Math.pow(s, 0.78) * this.ry * 0.84
              : s * this.ry * (1 + 0.18 * outer);
          return [x, y];
        },
      };
    case 'cat_eye':
      return {
        rx: 0.232 * sc,
        ry: 0.16 * sc,
        centerY: -0.004,
        frameThickness: 0.016,
        point(theta, side) {
          const c = Math.cos(theta);
          const s = Math.sin(theta);
          const outer = Math.max(0, c * side);
          const top = Math.max(0, s);
          const lift = 0.055 * outer * outer * (0.4 + 0.6 * top);
          const flareX = 0.028 * outer * top;
          const x = c * this.rx + side * flareX;
          const y = s * this.ry + lift;
          return [x, y];
        },
      };
    default:
      return null;
  }
}

export function buildGlassesLayer(
  config: AvatarAppearanceConfig,
  morph: ResolvedMorphParams,
  rng: SeededRng,
  emitter: GlassesEmitter
): void {
  const style = config.glasses?.style ?? 'none';
  if (style === 'none') return;

  const shape = getLensShape(style, morph.eyeScale);
  if (!shape) return;

  const frameRgb = parseHexRgb(config.glasses.color) ?? ([220, 230, 255] as [number, number, number]);
  const lensRgb = parseHexRgb(config.glasses.lensTint) ?? ([155, 205, 255] as [number, number, number]);
  const lensOpacity = clamp(config.glasses.lensOpacity, 0, 1);

  const eyeCenterX = getEyeCenterX(morph);
  const headWidth = 1 + morph.faceWidth * 0.105;
  // Slightly forward of lashes (z ~ 1.42) & curved cleanly around temples
  const frontZ = 1.565 + Math.max(0, morph.noseLength) * 0.022;
  const curveZ = (absX: number) => frontZ - 0.18 * Math.pow(clamp(absX / 0.76, 0, 1.2), 2.1);

  // 1. Left & right rims + subtle optical lens fill
  for (const side of [-1, 1]) {
    const cx = side * eyeCenterX;
    const cy = shape.centerY;

    // Rim outline: two concentric passes for solid crisp 3D frame silhouette
    const rimSteps = 108;
    for (let pass = 0; pass < 2; pass++) {
      const radialScale = pass === 0 ? 1.0 : 1.0 + shape.frameThickness / shape.rx;
      for (let i = 0; i < rimSteps; i++) {
        const theta = ((i + 0.35 * rng.rnd()) / rimSteps) * Math.PI * 2;
        const [lx, ly] = shape.point(theta, side);
        const x = cx + lx * radialScale;
        const y = cy + ly * radialScale;
        const z = curveZ(Math.abs(x)) + (pass === 0 ? 0.008 : -0.004);
        const spec = 0.22 + 0.45 * Math.pow(Math.max(0, Math.sin(theta + 0.6)), 3);
        const lum = (0.62 + 0.42 * spec) * (0.88 + 0.24 * rng.rnd());
        emitter.emit(x, y, z, lum, 1.08 + 0.26 * rng.rnd(), 0.14 + 0.32 * spec, frameRgb);
      }
    }

    // Subtle diagonal glass reflection + optional sunglass tint
    const lensPoints = Math.round(90 + lensOpacity * 340);
    for (let k = 0; k < lensPoints; k++) {
      const a = rng.rnd() * Math.PI * 2;
      const r = Math.sqrt(rng.rnd()) * 0.92;
      const [lx, ly] = shape.point(a, side);
      const x = cx + lx * r;
      const y = cy + ly * r;
      const z = curveZ(Math.abs(x)) - 0.006;

      // Diagonal specular sheen stripe across top-left of each lens
      const diag = Math.abs((lx * r) * 0.75 - (ly * r) + 0.03);
      const sheen = Math.exp(-(diag * diag) / 0.0018) * 0.24;
      const baseFill = lensOpacity * 0.34;
      const lum = (baseFill + sheen) * (0.75 + 0.35 * rng.rnd());
      if (lum < 0.04) continue;
      emitter.emit(x, y, z, lum, 1.0 + 0.4 * rng.rnd(), sheen > 0.08 ? 0.55 : 0.06, lensRgb);
    }

    // Temple arm sweeping from outer hinge back toward the ear
    const hingeX = cx + side * shape.rx * 1.02;
    const hingeY = cy + shape.ry * 0.36;
    const hingeZ = curveZ(Math.abs(hingeX));
    const earX = side * 0.77 * headWidth;
    const earY = hingeY - 0.035;
    const earZ = 0.86;
    const armSteps = 34;
    for (let i = 0; i <= armSteps; i++) {
      const t = i / armSteps;
      const x = mix(hingeX, earX, Math.pow(t, 0.75));
      const y = mix(hingeY, earY, t) - (t > 0.85 ? (t - 0.85) * 0.22 : 0);
      const z = mix(hingeZ, earZ, t);
      const lum = (0.48 + 0.3 * (1 - t * 0.45)) * (0.86 + 0.22 * rng.rnd());
      emitter.emit(x, y, z, lum, 1.02 + 0.2 * (1 - t * 0.4), 0.16 * (1 - t * 0.5), frameRgb);
    }
  }

  // 2. Nose bridge (and aviator top brow bar)
  const innerSpan = Math.max(0.04, eyeCenterX - shape.rx * 0.96);
  const bridgeY = shape.centerY + shape.ry * 0.24;
  const bridgeSteps = 22;
  for (let i = 0; i <= bridgeSteps; i++) {
    const u = (i / bridgeSteps) * 2 - 1;
    const x = u * innerSpan;
    const arch = Math.cos(u * Math.PI * 0.5) * 0.024;
    const y = bridgeY + arch;
    const z = frontZ + 0.012 + arch * 0.45;
    emitter.emit(x, y, z, 0.78 + 0.22 * rng.rnd(), 1.12, 0.26, frameRgb);
  }

  if (shape.doubleBridge) {
    const browBarSpan = Math.max(0.08, eyeCenterX - shape.rx * 0.42);
    const browBarY = shape.centerY + shape.ry * 0.76;
    for (let i = 0; i <= 26; i++) {
      const u = (i / 26) * 2 - 1;
      const x = u * browBarSpan;
      const y = browBarY + Math.cos(u * Math.PI * 0.5) * 0.012;
      const z = curveZ(Math.abs(x)) + 0.01;
      emitter.emit(x, y, z, 0.72 + 0.2 * rng.rnd(), 1.02, 0.24, frameRgb);
    }
  }
}
