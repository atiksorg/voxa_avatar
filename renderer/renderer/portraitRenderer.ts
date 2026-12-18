import {
  DEFAULT_AVATAR_APPEARANCE,
  sanitizeAvatarAppearance,
  type AvatarAppearanceConfig,
} from '../../contracts/appearance.js';
import {
  getEyeCenterX,
  morphEyeLocal,
  morphFaceCoords,
  morphLipCoords,
  resolveMorphParams,
} from '../layers/archetypeMorph';
import { buildFacialHairLayer } from '../layers/facialHairLayer';
import { buildGlassesLayer } from '../layers/glassesLayer';
import { buildHairLayer } from '../layers/hairLayer';
import { applySurfaceColors } from '../layers/surfaceLayer';
import { bytes64, clamp, createRng, gauss, mix, parseHexRgb, ramp } from '../math';
import { SURFACE } from '../surfaceData';
import type { AvatarPoint, RenderMotionState } from '../types';
import { createWebGLPipeline, type WebGLPipelineHandle } from './webglPipeline';

export interface PortraitRendererHandle {
  render: (t: number, m: RenderMotionState) => void;
  resize: () => void;
  setAppearance: (config: AvatarAppearanceConfig) => void;
  getAppearance: () => AvatarAppearanceConfig;
  repaint: (data: Uint8ClampedArray | null, amount?: number, tintHex?: string | null) => void;
  readonly type: 'webgl' | 'canvas';
  readonly count: number;
  destroy: () => void;
}

let forceCanvas: boolean | undefined;
function softwareOnly(): boolean {
  if (forceCanvas !== undefined) return forceCanvas;
  const ctx = document
    .createElement('canvas')
    .getContext('webgl', { failIfMajorPerformanceCaveat: true });
  if (!ctx) return (forceCanvas = true);
  const ext = ctx.getExtension('WEBGL_debug_renderer_info');
  forceCanvas = Boolean(
    ext &&
      /software|swiftshader|llvmpipe|softpipe|swrast/i.test(
        String(ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '')
      )
  );
  ctx.getExtension('WEBGL_lose_context')?.loseContext();
  return forceCanvas;
}

let cachedSurfaceBytes: Uint8Array | null = null;
function getSurfaceBytes(): Uint8Array {
  if (!cachedSurfaceBytes) {
    cachedSurfaceBytes = bytes64(SURFACE);
  }
  return cachedSurfaceBytes;
}

function buildPointCloud(
  appearance: AvatarAppearanceConfig,
  isWebGL: boolean
): { points: AvatarPoint[]; baseRgb: Float32Array } {
  const morph = resolveMorphParams(appearance);
  const rng = createRng(92);
  const { rnd, rand, G } = rng;
  const points: AvatarPoint[] = [];

  function pushPoint(
    x: number,
    y: number,
    z: number,
    lum: number,
    size: number,
    white = 0,
    kind = 0,
    rgbOverride: [number, number, number] | null = null
  ): AvatarPoint | undefined {
    if (lum < 0.032) return undefined;
    const hue = clamp(
      0.46 +
        x * 0.54 -
        y * 0.21 +
        0.1 * Math.sin(x * 5 + y * 4) +
        0.24 * rand() +
        morph.warmthShift * 0.45
    );
    const w = clamp(white + Math.max(0, lum - 1) * 0.25);

    let red: number;
    let green: number;
    let blue: number;
    if (rgbOverride) {
      const shade = 0.72 + 0.34 * clamp(0.5 + y * 0.3 + x * 0.2);
      red = mix((rgbOverride[0] / 255) * shade, 1, w * 0.55);
      green = mix((rgbOverride[1] / 255) * shade, 1, w * 0.55);
      blue = mix((rgbOverride[2] / 255) * shade, 1, w * 0.55);
    } else {
      red = mix(0.21 + 0.38 * hue + morph.warmthShift * 0.14, 1, w);
      green = mix(0.495 - 0.122 * hue + 0.065 * rand() - morph.warmthShift * 0.05, 1, w);
      blue = mix(1 - Math.max(0, morph.warmthShift) * 0.1, 1, w);
    }

    const p: AvatarPoint = {
      x,
      y,
      z,
      lum,
      size: size * 0.5,
      kind,
      phase: rnd() * 6.28 * (isWebGL ? 1 : 651.9),
      rate: (1 + rnd() * 2.2) * (isWebGL ? 1 : 651.9),
      red: clamp(red, 0, 1),
      green: clamp(green, 0, 1),
      blue: clamp(blue, 0, 1),
      lid: 0,
      dx: 0,
      dy: 0,
      dy2: 0,
      jaw: 0,
      round: 0,
      fw: 0,
      roll: 0,
      smile: 0,
      brow: 0,
    };
    points.push(p);
    return p;
  }

  // 1. Base facial surface with parametric archetype + geometry morphs
  const packed = getSurfaceBytes();
  const M = new DataView(packed.buffer, packed.byteOffset, packed.byteLength);
  for (let i = 0; i < packed.length; i += 9) {
    let x = M.getInt16(i, true) / 1e4;
    let y = M.getInt16(i + 2, true) / 1e4;
    let z = M.getInt16(i + 4, true) / 1e4;
    const nx = (packed[i + 6] - 128) / 127;
    const ny = (packed[i + 7] - 128) / 127;
    const nz = ((packed[i + 8] & 127) - 8) / 118;
    const noise = packed[i + 8] >= 128;
    const u = Math.abs(x);
    const v = y + 0.67;

    const eye = gauss((u - 0.321) / 0.179) * gauss(y / 0.121);
    const brow = gauss((u - 0.325) / 0.212) * gauss((y - 0.163 - 0.07 * (u - 0.3)) / 0.071);
    const lip = gauss(x / 0.245) * gauss(v / 0.101);
    const nose = gauss((y + 0.34) / 0.102) * gauss(x / 0.152);
    const dist = u / 0.274;
    const seam = 0.003 + 0.019 * dist * dist + 0.006 * gauss((u - 0.086) / 0.048);
    const lo = v - seam;

    if (u < 0.28 && Math.abs(lo) < 0.108 * (1 - Math.pow(dist, 1.56)) + 0.005) continue;
    const ex = (u - 0.321) / 0.15;
    if (
      Math.abs(ex) < 1.02 &&
      Math.abs(y - 0.004 - ex * 0.011) < 0.065 * Math.pow(1 - ex * ex, 0.74) + 0.006
    ) {
      continue;
    }

    const neck = ramp(1.11, 0.84, z) * ramp(-0.74, -1.16, y);
    const ear = ramp(0.72, 0.79, u) * ramp(1.15, 0.85, z);
    const rim = clamp(1 - nz);
    const key = clamp(-nx * 0.32 + ny * 0.76 + nz * 0.54);
    const glint = Math.pow(clamp(-nx * 0.23 + ny * 0.4 + nz * 0.886), 12);

    let shading = (0.163 + 0.6 * key + 0.18 * glint + 0.52 * Math.pow(rim, 4.5)) * (0.59 + 0.58 * rnd());
    shading *= 1 + (0.34 + 0.14 * morph.cheekbone) * gauss((u - 0.38) / 0.18) * gauss((y + 0.167) / 0.09) + 0.6 * nose;
    shading *=
      (1 - 0.87 * eye) * (1 - 0.66 * gauss((v + 0.126) / 0.067) * gauss(u / 0.212)) * (1 - 0.59 * lip);
    shading *= 1 - 0.54 * brow;
    shading *= 1 - 0.53 * ear;
    shading *= 1 - 0.45 * ramp(0.68, 1.12, y);
    if (appearance.hair.style !== 'none') {
      const hairlineY = 0.52 + 0.04 * gauss((u - 0.38) / 0.18) - 0.34 * ramp(0.48, 0.74, u);
      const scalpCover = ramp(hairlineY - 0.06, hairlineY + 0.14, y);
      const dimStrength = appearance.hair.style === 'buzz' ? 0.68 : 0.92;
      shading *= 1 - dimStrength * scalpCover;
      // Also soften top/side cranial rim so no glowing bald outline sits inside the hair
      const topRimCover = ramp(0.28, 0.58, y) * ramp(0.5, 0.74, u);
      shading *= 1 - (appearance.hair.style === 'buzz' ? 0.45 : 0.84) * topRimCover;
      if (
        appearance.hair.style === 'bob' ||
        appearance.hair.style === 'long' ||
        appearance.hair.style === 'wavy'
      ) {
        shading *= 1 - 0.72 * ear;
      }
    }
    shading *= 1 - 0.24 * gauss((y + 0.83) / 0.18);

    let size = 1.32 + 0.76 * rnd();
    if (neck > 0) {
      const trail = clamp((-0.91 - y) / 0.91);
      shading *= mix(
        1,
        (0.2 + 0.65 * Math.pow(Math.sin(x * 23 + y * 5), 4)) * ramp(-1.85, -1.12, y),
        neck
      );
      x += Math.sign(x) * trail * trail * (0.28 + rand() * 0.45) * neck;
      x += G() * 0.075 * trail * neck;
      y += G() * 0.097 * trail * neck;
    }

    const scatter = clamp(0.1 + 0.58 * ramp(0.48, 0.82, u) + 0.65 * ramp(0.58, 1.2, y) + neck * 0.65);
    if (noise) {
      shading *= 0.34 + rnd() * 0.56;
      size *= 0.45 + rnd() * 0.48;
      if (rnd() < scatter * 0.69) {
        x += G() * 0.12 * scatter;
        y += G() * 0.13 * scatter;
        z += G() * 0.09;
      }
    } else if (rnd() < scatter * scatter * 0.36) {
      x += G() * 0.065 * scatter;
      y += G() * 0.08 * scatter;
      z += G() * 0.075;
    }
    if (rnd() < 0.025) {
      size *= 1.33;
      shading *= 1.7;
    }

    const [mx, my, mz] = morphFaceCoords(x, y, z, morph);
    const p = pushPoint(mx, my, mz, shading, size, 0.1 * glint + 0.035 * key);
    if (!p) continue;
    p.brow = brow * 0.017;
    if (u < 0.52 && Math.abs(y) < 0.17) {
      p.lid =
        -0.066 * gauss((u - 0.32) / 0.112) * gauss((y - 0.048) / 0.042) +
        0.021 * gauss((u - 0.32) / 0.12) * gauss((y + 0.046) / 0.027);
    }
    if (v < 0.29 && z > 0.82) {
      p.jaw = ramp(0.01, -0.21, lo) * ramp(0.69, 1.36, z);
      p.dx = x * gauss(u / 0.365) * gauss(v / 0.178);
      p.dy = (lo < 0 ? -0.145 : 0.05) * gauss(u / 0.218) * gauss(v / 0.19);
      p.fw = lip * 0.055;
      p.dy -= 0.041 * gauss((u - 0.255) / 0.114) * gauss(v / 0.12);
      p.round = -x * 0.074 * gauss((u - 0.255) / 0.143) * gauss(v / 0.17);
      p.smile = 0.036 * gauss((u - 0.22) / 0.126) * gauss(v / 0.15);
    }
  }

  // 2. Brow arcs (morphed arch height & thickness)
  const browCount = Math.round(175 * clamp(morph.browThickness, 0.75, 1.45));
  for (const side of [-1, 1]) {
    for (let j = 0; j < browCount; j++) {
      const t = rnd();
      const x = (0.14 + t * 0.398) * (1 + morph.faceWidth * 0.085);
      const archCurve = 0.052 + morph.browArch * 0.028;
      const spreadY = 0.029 * morph.browThickness * (1.12 - t * 0.7);
      const y = 0.126 + archCurve * Math.sin(Math.PI * t) + morph.browArch * 0.015 * t + G() * spreadY;
      const p = pushPoint(
        side * x,
        y,
        1.508 - 0.48 * x * x - morph.browArch * 0.018,
        (0.23 + 0.39 * rnd()) * (0.85 + 0.25 * morph.browThickness),
        (1.15 + 0.77 * rnd()) * (0.9 + 0.15 * morph.browThickness),
        0.1
      );
      if (p) p.brow = 0.021;
    }
  }

  // 3. Articulated lip margins (morphed fullness)
  for (const side of [-1, 1]) {
    for (let row = 0; row < 6; row++) {
      const h = row / 5;
      const n = Math.round(50 - 4 * h);
      for (let i = 0; i <= n; i++) {
        const t = Math.sin(1.48 * clamp(-1 + (2 * (i + 0.22 * rand())) / n, -1, 1)) / Math.sin(1.48);
        const u = Math.abs(t);
        const taper = clamp(1 - t * t);
        const bell = Math.pow(taper, 0.73);
        const seam = 0.002 + 0.02 * u * u + 0.004 * gauss((u - 0.33) / 0.22);
        const fullnessMul = 1 + morph.lipFullness * 0.24;
        const height = (side > 0 ? 0.059 + 0.015 * gauss((u - 0.31) / 0.22) : 0.065) * fullnessMul;
        const rawX = t * 0.261;
        const rawY = -0.67 + seam + side * (0.01 + h * height) * bell;
        const rawZ = 1.584 - 0.132 * u * u + 0.032 * Math.sin(Math.PI * h) * (1 - u * u) - 0.009 * h;
        const [mx, my, mz] = morphLipCoords(rawX, rawY, rawZ, side, bell, morph);
        const strength =
          (side > 0 ? 0.36 + 0.51 * h : 0.31 + 0.64 * gauss((h - 0.26) / 0.43)) *
          (1 + Math.max(0, morph.lipFullness) * 0.16);
        const p = pushPoint(
          mx,
          my + rand() * 0.003,
          mz,
          1.23 * strength * (0.75 + 0.39 * rnd()) * (0.14 + 0.86 * Math.sqrt(bell)),
          1.53 + rnd() * 0.54,
          0.18,
          3
        );
        if (!p) continue;
        p.dx = mx * (1 - 0.24 * h * bell);
        p.round = -mx * (0.158 + (0.08 - 0.1 * h) * bell);
        p.brow = 0;
        p.lid = -0.02 * t * t + side * 0.021 * bell;
        p.dy = (side * 0.118 * Math.pow(taper, 0.54) - 0.055 - 0.026 * u * u) * (1 - 0.05 * h);
        p.jaw = 0;
        p.dy2 = side * (0.0097 + 0.011 * h) * bell;
        p.fw = (0.066 + 0.026 * Math.sin(h * Math.PI)) * bell;
        p.roll = side === -1 ? (0.72 + 0.28 * h) * bell : 0;
        p.smile = 0.041 * Math.pow(u, 1.75);
      }
    }
  }

  // 4. Eyes: iris, limbus, eyelids, lashes, catchlights
  const eyeCenterX = getEyeCenterX(morph);
  const irisRgb = parseHexRgb(appearance.extensions?.photoRig?.eyeColor ?? null);
  for (const s of [-1, 1]) {
    const emitEye = (
      lx: number,
      ly: number,
      z: number,
      lum: number,
      size: number,
      w: number,
      rgbOverride: [number, number, number] | null = null
    ) => {
      const [ex, ey] = morphEyeLocal(lx, ly, morph);
      const p = pushPoint(s * (ex + eyeCenterX), ey, z, lum, size, w, 1, rgbOverride);
      if (p) {
        p.dx = lx;
        p.dy = ly;
      }
    };
    for (let k = 0; k < 230; k++) {
      const x = rand() * 0.28;
      const y = rand() * 0.11;
      if ((x / 0.14) ** 2 + (y / 0.048) ** 2 < 1 && x * x + y * y > 0.0027) {
        emitEye(x, y, 1.392 - 0.47 * x - 0.35 * y, 0.11 + 0.27 * rnd(), 1.1 + rnd() * 0.5, 0.34);
      }
    }
    for (let row = 0; row < 5; row++) {
      const r = 0.022 + row * 0.0068;
      const n = 12 + row * 3;
      for (let j = 0; j < n; j++) {
        const a = ((j + rnd() * 0.38) * 6.283) / n;
        const x = Math.cos(a) * r;
        const y = Math.sin(a) * r;
        const power =
          (row === 4 ? 1.01 : row === 0 ? 0.79 : 0.46) *
          (0.69 + 0.44 * rnd()) *
          (1 - 0.32 * Math.sin(a));
        emitEye(x, y, 1.412 - r * 0.12, power, 1.51 + 0.23 * rnd(), 0.16, irisRgb);
      }
    }
    emitEye(-s * 0.018, 0.017, 1.417, 2.1, 3.21, 0.93);
    emitEye(s * 0.013, -0.012, 1.417, 1.02, 1.57, 0.6);

    for (const side of [-1, 1]) {
      const extraRows = side === 1 && morph.lashBoost > 0.2 ? 4 : 3;
      for (let row = 0; row < extraRows; row++) {
        for (let j = 0; j <= 32; j++) {
          const t = (j - 16) / 16;
          const bell = Math.pow(1 - t * t, 0.68);
          const wing = side === 1 && t > 0.25 && morph.lashBoost > 0 ? (t - 0.25) * 0.024 * morph.lashBoost : 0;
          const lx = 0.15 * t + (side === 1 && t > 0.4 ? (t - 0.4) * 0.03 * Math.max(0, morph.lashBoost) : 0);
          const ly =
            0.002 +
            0.011 * t +
            wing +
            bell * (side === 1 ? 0.051 + row * 0.011 : -0.045 - row * 0.01);
          const [ex, ey] = morphEyeLocal(lx, ly, morph);
          const lashLum = side === 1 ? 1 + morph.lashBoost * 0.32 : 0.76;
          const p = pushPoint(
            s * (eyeCenterX + ex),
            ey,
            1.399 - 0.24 * lx - 0.043 * t * t,
            (row === 0 ? 1.12 : row === 1 ? 0.6 : 0.42) * (0.55 + 0.51 * rnd()) * lashLum,
            (1.53 + rnd() * 0.41) * (side === 1 ? 1 + Math.max(0, morph.lashBoost) * 0.18 : 1),
            0.18
          );
          if (p) {
            p.lid = (-0.017 - ey + 0.012 * t) * Math.pow(bell, 0.28);
          }
        }
      }
    }
  }

  // 5. Free silhouette halo particles
  const haloCount = appearance.hair.style === 'none' ? 5700 : 2500;
  for (let j = 0; j < haloCount; j++) {
    const s = rnd() < 0.5 ? 1 : -1;
    const ang = rnd() * Math.PI;
    const db = Math.pow(rnd(), 2.3);
    const r = 1 + db * 1.04 + rand() * 0.22;
    const y = Math.cos(ang) * 1.13 * r - 0.16;
    let x = s * Math.sin(ang) * 0.795 * r * (1 + morph.faceWidth * 0.08);
    if (y < -0.22) x += s * db * 0.56;
    if (y < -0.85) x *= 0.92;
    if (y > 1.3 || y < -1.68) continue;
    const l =
      (0.08 + Math.pow(rnd(), 2) * 0.87) *
      (1 - 0.82 * db) *
      ramp(1.34, 0.93, y) *
      ramp(-1.76, -1.28, y);
    const p = pushPoint(x, y, 0.72 + G() * 0.65, l, 0.68 + 1.6 * rnd(), 0.03, 2);
    if (p) {
      p.dx = s * (0.007 + 0.063 * db);
      p.dy = 0.015 + 0.056 * db;
    }
  }

  // 6. Recessed mouth interior / teeth rows
  for (const side of [1, -1]) {
    for (let row = 0; row < 3; row++) {
      for (let i = -14; i <= 14; i++) {
        const u = (i + 0.26 * rand()) / 19;
        const bell = 1 - u * u;
        const x = u * 0.261 * (1 + morph.faceWidth * 0.05);
        const y = -0.669 + 0.02 * u * u + side * (0.008 - 0.007 * row) * bell;
        const strength = (side === 1 ? 0.29 : 0.17) * (0.72 + 0.33 * rnd()) * bell;
        const p = pushPoint(x, y, 1.505 - 0.115 * u * u, strength, 1.63, side === 1 ? 0.57 : 0.02, 4);
        if (!p) continue;
        if (side < 0) {
          p.red = 0.76;
          p.green = 0.42;
        }
        p.dx = x;
        p.round = -x * (0.158 + 0.08 * Math.pow(bell, 0.73));
        p.lid = -0.02 * u * u + side * 0.021 * bell;
        p.dy =
          side * 0.118 * Math.pow(bell, 0.54) -
          0.055 -
          0.026 * u * u -
          side * (0.023 + row * 0.005 + (side < 0 ? 0.02 * bell : 0)) * bell;
        p.smile = 0.041 * Math.pow(Math.abs(u), 1.75);
        p.fw = 0.05 * bell;
      }
    }
  }

  // 7. Procedural 3D Hair Layer (independent modular builder)
  buildHairLayer(appearance, morph, createRng(409), {
    emit(x, y, z, lum, size, white, swayX, swayY, rgbOverride) {
      const p = pushPoint(x, y, z, lum, size, white, 5, rgbOverride ?? null);
      if (p) {
        p.dx = swayX;
        p.dy = swayY;
      }
    },
  });

  // 8. Procedural 3D Facial Hair Layer (beard & mustache articulated with jaw/lips)
  buildFacialHairLayer(appearance, morph, createRng(733), {
    emit(x, y, z, lum, size, white, meta, rgbOverride) {
      const p = pushPoint(x, y, z, lum, size, white, 6, rgbOverride ?? null);
      if (p) {
        p.jaw = meta.jaw;
        p.dx = meta.dx;
        p.dy = meta.dy;
        p.fw = meta.fw;
        p.round = meta.round;
        p.smile = meta.smile;
      }
    },
  });

  // 9. Procedural 3D Glasses Layer (rigid head-mounted frames & lens sheen)
  buildGlassesLayer(appearance, morph, createRng(919), {
    emit(x, y, z, lum, size, white, rgbOverride) {
      pushPoint(x, y, z, lum, size, white, 7, rgbOverride);
    },
  });

  const baseRgb = new Float32Array(points.length * 3);
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    baseRgb[i * 3] = p.red;
    baseRgb[i * 3 + 1] = p.green;
    baseRgb[i * 3 + 2] = p.blue;
  }

  return { points, baseRgb };
}

export function createPortraitRenderer(
  canvas: HTMLCanvasElement,
  options: { renderer?: 'webgl' | 'canvas'; appearance?: AvatarAppearanceConfig } = {}
): PortraitRendererHandle {
  const gl =
    options.renderer === 'canvas' || (options.renderer !== 'webgl' && softwareOnly())
      ? null
      : canvas.getContext('webgl', {
          alpha: false,
          antialias: false,
          depth: false,
          stencil: false,
          powerPreference: 'high-performance',
        });
  const ctx = gl ? null : canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  if (!ctx && !gl) throw new Error('Canvas unavailable');

  const glow = document.createElement('canvas');
  const gc = gl ? null : glow.getContext('2d', { alpha: false, willReadFrequently: true });
  const bloom = document.createElement('canvas');
  const bc = gl ? null : bloom.getContext('2d', { alpha: false, willReadFrequently: true });

  let appearance = sanitizeAvatarAppearance(options.appearance, DEFAULT_AVATAR_APPEARANCE);
  let { points, baseRgb } = buildPointCloud(appearance, Boolean(gl));
  let gpu: WebGLPipelineHandle | null = gl ? createWebGLPipeline(gl, points) : null;

  let activeTextureData: Uint8ClampedArray | null = null;
  let activeTintHex: string | null = appearance.surface.tint;
  let activeStrength = appearance.surface.strength;

  const sin = new Float32Array(4096);
  for (let i = 0; i < 4096; i++) sin[i] = Math.sin((i * Math.PI) / 2048);

  let W = 16;
  let H = 16;
  let k = 1;
  let frame: ImageData | null = null;
  let px: Uint8ClampedArray | null = null;
  let scale = 100;
  let cx = 8;
  let cy = 8;
  let ratio = 1;

  function applyCurrentColors() {
    applySurfaceColors(points, baseRgb, {
      textureData: activeTextureData,
      tintHex: activeTintHex,
      strength: activeStrength,
      hairHasCustomColor: Boolean(appearance.hair.color),
      facialHairHasCustomColor: Boolean(appearance.facialHair.color || appearance.hair.color),
    });
    gpu?.updateColors(points);
  }

  applyCurrentColors();

  function repaint(data: Uint8ClampedArray | null, amount = 1, tintHex: string | null = null) {
    activeTextureData = data;
    activeTintHex = data ? null : tintHex;
    activeStrength = clamp(amount, 0, 1);
    applyCurrentColors();
  }

  function setAppearance(nextConfig: AvatarAppearanceConfig) {
    const clean = sanitizeAvatarAppearance(nextConfig, DEFAULT_AVATAR_APPEARANCE);
    const geometryChanged =
      clean.archetype.preset !== appearance.archetype.preset ||
      clean.archetype.blend !== appearance.archetype.blend ||
      clean.hair.style !== appearance.hair.style ||
      clean.hair.color !== appearance.hair.color ||
      clean.hair.volume !== appearance.hair.volume ||
      clean.hair.length !== appearance.hair.length ||
      clean.hair.density !== appearance.hair.density ||
      clean.facialHair.style !== appearance.facialHair.style ||
      clean.facialHair.color !== appearance.facialHair.color ||
      clean.facialHair.density !== appearance.facialHair.density ||
      clean.facialHair.length !== appearance.facialHair.length ||
      clean.glasses.style !== appearance.glasses.style ||
      clean.glasses.color !== appearance.glasses.color ||
      clean.glasses.lensTint !== appearance.glasses.lensTint ||
      clean.glasses.lensOpacity !== appearance.glasses.lensOpacity ||
      clean.geometry.faceWidth !== appearance.geometry.faceWidth ||
      clean.geometry.jawWidth !== appearance.geometry.jawWidth ||
      clean.geometry.cheekbone !== appearance.geometry.cheekbone ||
      clean.geometry.eyeScale !== appearance.geometry.eyeScale ||
      clean.geometry.noseLength !== appearance.geometry.noseLength ||
      clean.geometry.lipFullness !== appearance.geometry.lipFullness ||
      clean.geometry.browArch !== appearance.geometry.browArch ||
      (clean.extensions?.photoRig?.eyeColor ?? null) !==
        (appearance.extensions?.photoRig?.eyeColor ?? null);

    appearance = clean;
    activeTintHex = clean.surface.tint;
    activeStrength = clean.surface.strength;
    if (!clean.surface.textureDataUrl) {
      activeTextureData = null;
    }

    if (geometryChanged) {
      const rebuilt = buildPointCloud(appearance, Boolean(gl));
      points = rebuilt.points;
      baseRgb = rebuilt.baseRgb;
      applySurfaceColors(points, baseRgb, {
        textureData: activeTextureData,
        tintHex: activeTintHex,
        strength: activeStrength,
        hairHasCustomColor: Boolean(appearance.hair.color),
        facialHairHasCustomColor: Boolean(appearance.facialHair.color || appearance.hair.color),
      });
      gpu?.uploadGeometry(points);
    } else {
      applyCurrentColors();
    }
  }

  function onContextLost(e: Event) {
    e.preventDefault();
    gpu = null;
  }

  function onContextRestored() {
    if (!gl) return;
    gpu = createWebGLPipeline(gl, points);
    resize();
  }

  if (gl) {
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    W = Math.max(16, rect.width);
    H = Math.max(16, rect.height);
    ratio = clamp(
      Math.min(window.devicePixelRatio || 1, Math.sqrt((gl ? 2450000 : 1100000) / (W * H))),
      1,
      2
    );
    if (ratio < 1.38 && W * H < 690000) ratio = 1.34;
    ratio = Math.min(ratio, Math.sqrt((gl ? 2850000 : 1280000) / (W * H)));
    W = canvas.width = Math.round(W * ratio);
    H = canvas.height = Math.round(H * ratio);
    cx = W * 0.5;
    scale = Math.min(H / 3.13, W / 2.29);
    cy = H * 0.49 - scale * 0.175;
    k = clamp(scale / 212, 0.56, 2.8);
    if (gl || !ctx) return;
    frame = ctx.createImageData(W, H);
    px = frame.data;
    glow.width = W >> 2;
    glow.height = H >> 2;
    bloom.width = W >> 3;
    bloom.height = H >> 3;
  }

  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);

  function dot(x: number, y: number, r: number, light: number, p: AvatarPoint) {
    if (!px || light < 0.021 || x < 9 || x > W - 9 || y < 9 || y > H - 9) return;
    const edge = r + 0.55;
    const startx = Math.ceil(x - edge);
    const endx = x + edge;
    const bright = light * 252 * Math.min(1, r * 1.52);
    const red = p.red * bright;
    const green = p.green * bright;
    const sqedge = edge * edge;
    const gain = 1 / (1.65 * r + 0.18);
    for (let yy = Math.ceil(y - edge); yy < y + edge; yy++) {
      const dy = yy - y;
      const dy2 = sqedge - dy * dy;
      for (let xx = startx, idx = (yy * W + xx) * 4; xx < endx; xx++, idx += 4) {
        const dx = xx - x;
        let lum = dy2 - dx * dx;
        if (lum <= 0) continue;
        lum = Math.min(1, lum * gain);
        px[idx] += red * lum;
        px[idx + 1] += green * lum;
        px[idx + 2] += p.blue * bright * lum;
      }
    }
  }

  function render(t: number, m: RenderMotionState) {
    const focus = clamp(m.closeup || 0);
    const zoomScale = mix(scale, Math.min(H / 0.75, W / 0.96), focus);
    const sizeScale = k * Math.pow(zoomScale / scale, 0.74);
    const offset = focus * (0.54 + 0.05 * m.open);
    if (gl) {
      gpu?.render(t, { ...m, focus: offset }, W, H, zoomScale, sizeScale);
      return;
    }
    if (!ctx || !frame || !px || !gc || !bc) return;

    const { turn, pitch, roll, blink, gazeX, gazeY, open, wide, pucker, seal, bite, smile, raise } = m;
    const co = Math.cos(turn);
    const si = Math.sin(turn);
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const cr = Math.cos(roll);
    const sr = Math.sin(roll);
    new Uint32Array(px.buffer).fill(0xff000000);
    const et = t * 0.7;
    const yp = H * 0.49 - zoomScale * (0.175 + offset - 0.008 * Math.sin(t * 1.57));

    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      let x = p.x;
      let y = p.y;
      let z = p.z - 0.99;
      if (p.kind === 1) {
        const u = p.dx + gazeX * Math.sign(x);
        const v = p.dy + gazeY;
        const tx = u / 0.15;
        const top = 0.002 + 0.011 * tx + 0.051 * Math.pow(Math.max(0, 1 - tx * tx), 0.68);
        if (blink > 0.92 || v > top - (top + 0.017) * blink || v < -0.043 + 0.025 * blink + 0.009 * tx) {
          continue;
        }
        x += gazeX;
        y += gazeY;
      } else if (p.kind === 2) {
        x += p.dx * sin[(et * p.rate * 0.47 + p.phase) & 4095];
        y += p.dy * sin[(et * 430 + p.phase + 1024) & 4095] * 0.8;
      } else if (p.kind === 5) {
        x += p.dx * sin[(t * 880 + p.phase + y * 1560) & 4095];
        y += p.dy * sin[(t * 717 + p.phase + 1024 + x * 1360) & 4095] * 0.65;
      } else if (p.kind === 6) {
        x += (wide - 0.026 * open) * p.dx + p.round * pucker;
        y += open * p.dy - 0.098 * (m.jaw ?? open) * p.jaw + smile * p.smile;
        z += p.fw * pucker - 0.047 * (m.jaw ?? open) * p.jaw;
      } else if (p.kind === 7) {
        // Rigid head-mounted glasses
      } else if (p.kind >= 3) {
        x += (wide - 0.026 * open) * p.dx + p.round * pucker;
        y +=
          open * p.dy +
          bite * p.roll * 0.013 +
          smile * p.smile +
          p.lid * pucker * (1 - seal) -
          seal * p.dy2 -
          0.035 * ((m.jaw ?? open) - open);
        z += p.fw * pucker + 0.18 * seal * Math.abs(p.dy2) - 0.043 * bite * p.roll;
      } else {
        x += (wide - 0.026 * open) * p.dx + p.round * pucker;
        y +=
          open * p.dy -
          0.098 * (m.jaw ?? open) * p.jaw +
          bite * p.roll * 0.013 +
          smile * p.smile +
          raise * p.brow +
          p.lid * blink -
          seal * p.dy2;
        z += p.fw * pucker - 0.047 * (m.jaw ?? open) * p.jaw - 0.046 * bite * p.roll;
      }
      const X = x * co + z * si;
      const Z = z * co - x * si;
      const Y = y * cp + Z * sp;
      const zoom = 1 + (Z * cp - y * sp) * 0.082;
      const amp = p.kind === 2 ? 0.35 : p.kind === 5 ? 0.14 : p.kind === 7 ? 0.055 : 0.106;
      let l =
        p.lum *
        (1 +
          amp * sin[(t * p.rate + p.phase) & 4095] +
          0.085 * sin[(6519 * y + 3259.5 * x - t * 1401.6) & 4095]);
      if (p.kind === 4) l *= ramp(0.105, 0.32, open) * (1 - 0.91 * pucker);
      dot(
        cx + (X * cr - Y * sr) * zoomScale * zoom,
        yp - (Y * cr + X * sr) * zoomScale * zoom,
        p.size * sizeScale * zoom,
        l,
        p
      );
    }

    ctx.putImageData(frame, 0, 0);
    gc.drawImage(canvas, 0, 0, glow.width, glow.height);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.39;
    ctx.drawImage(glow, 0, 0, W, H);
    bc.filter = 'blur(' + Math.max(1, Math.round(0.88 * k)) + 'px)';
    bc.drawImage(glow, 0, 0, bloom.width, bloom.height);
    ctx.globalAlpha = 0.54;
    ctx.drawImage(bloom, 0, 0, W, H);
    ctx.filter = 'none';
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  return {
    render,
    resize,
    setAppearance,
    getAppearance: () => appearance,
    repaint,
    get type() {
      return gl ? 'webgl' : 'canvas';
    },
    get count() {
      return points.length;
    },
    destroy() {
      observer.disconnect();
      if (gl) {
        canvas.removeEventListener('webglcontextlost', onContextLost);
        canvas.removeEventListener('webglcontextrestored', onContextRestored);
      }
      gpu?.destroy();
    },
  };
}
