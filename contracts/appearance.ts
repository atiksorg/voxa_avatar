export type AvatarArchetypePreset = 'neutral' | 'feminine' | 'masculine';

export type AvatarHairStyle =
  | 'none'
  | 'buzz'
  | 'short'
  | 'parted'
  | 'bob'
  | 'long'
  | 'wavy'
  | 'updo';

export type AvatarFacialHairStyle =
  | 'none'
  | 'stubble'
  | 'mustache'
  | 'goatee'
  | 'short_beard'
  | 'full_beard';

export type AvatarGlassesStyle =
  | 'none'
  | 'round'
  | 'rectangular'
  | 'aviator'
  | 'cat_eye';

export interface AvatarArchetypeLayer {
  preset: AvatarArchetypePreset;
  /** 0..1 blend weight for feminine/masculine structural shift */
  blend: number;
}

export interface AvatarHairLayer {
  style: AvatarHairStyle;
  /** Optional hex override (#rrggbb); null inherits avatar palette */
  color: string | null;
  /** 0..1 volume/loft */
  volume: number;
  /** 0..1 strand length multiplier */
  length: number;
  /** 0..1 particle density */
  density: number;
}

export interface AvatarFacialHairLayer {
  style: AvatarFacialHairStyle;
  /** Optional hex override (#rrggbb); null inherits hair color or avatar palette */
  color: string | null;
  /** 0..1 follicle density */
  density: number;
  /** 0..1 beard/mustache fullness & drop length */
  length: number;
}

export interface AvatarGlassesLayer {
  style: AvatarGlassesStyle;
  /** Frame color (#rrggbb) */
  color: string;
  /** Optional lens tint (#rrggbb); null uses soft optical reflection */
  lensTint: string | null;
  /** 0..1 lens fill/sunglass opacity */
  lensOpacity: number;
}

export interface AvatarGeometryLayer {
  /** Normalized morph weights in [-1, 1]; ready for photo-to-face landmarks */
  faceWidth: number;
  jawWidth: number;
  cheekbone: number;
  eyeScale: number;
  noseLength: number;
  lipFullness: number;
  browArch: number;
}

export interface AvatarSurfaceLayer {
  tint: string | null;
  /** 0..1 tint or portrait texture blend strength */
  strength: number;
  /** Compact validated data:image/(png|jpeg|webp);base64,... URL */
  textureDataUrl: string | null;
}

export interface PhotoFaceLandmarks {
  /** Normalized 0..1 image coordinates (x left->right, y top->bottom) */
  leftEye: [number, number];
  rightEye: [number, number];
  noseTip?: [number, number];
  mouthCenter: [number, number];
  chinY?: number;
}

export type AvatarDetectedGender = 'female' | 'male';

export interface AvatarExtensionsSlot {
  /** Compact normalized landmarks / photo-fit metadata */
  photoRig?: {
    landmarks?: PhotoFaceLandmarks;
    eyeColor?: string | null;
    gender?: AvatarDetectedGender | null;
    faceSummary?: string | null;
  } | null;
  accessories?: Record<string, unknown> | null;
}

export interface AvatarAppearanceConfig {
  schemaVersion: 1;
  archetype: AvatarArchetypeLayer;
  hair: AvatarHairLayer;
  facialHair: AvatarFacialHairLayer;
  glasses: AvatarGlassesLayer;
  geometry: AvatarGeometryLayer;
  surface: AvatarSurfaceLayer;
  extensions?: AvatarExtensionsSlot;
}

export interface AvatarPresetRecord {
  id: string;
  name: string;
  config: AvatarAppearanceConfig;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export const AVATAR_ARCHETYPES: readonly AvatarArchetypePreset[] = [
  'neutral',
  'feminine',
  'masculine',
] as const;

export const AVATAR_HAIR_STYLES: readonly AvatarHairStyle[] = [
  'none',
  'buzz',
  'short',
  'parted',
  'bob',
  'long',
  'wavy',
  'updo',
] as const;

export const AVATAR_FACIAL_HAIR_STYLES: readonly AvatarFacialHairStyle[] = [
  'none',
  'stubble',
  'mustache',
  'goatee',
  'short_beard',
  'full_beard',
] as const;

export const AVATAR_GLASSES_STYLES: readonly AvatarGlassesStyle[] = [
  'none',
  'round',
  'rectangular',
  'aviator',
  'cat_eye',
] as const;

export const SURFACE_TINT_PRESETS: readonly { id: string; color: string | null }[] = [
  { id: 'default', color: null },
  { id: 'cyan', color: '#41c5ff' },
  { id: 'mint', color: '#58f5ca' },
  { id: 'amber', color: '#ffb04e' },
  { id: 'coral', color: '#ff688e' },
  { id: 'silver', color: '#eeeeff' },
] as const;

export const HAIR_COLOR_PRESETS: readonly { id: string; color: string | null }[] = [
  { id: 'match', color: null },
  { id: 'obsidian', color: '#3b4269' },
  { id: 'platinum', color: '#e6ecff' },
  { id: 'violet', color: '#9c7bff' },
  { id: 'auburn', color: '#e07a5f' },
  { id: 'gold', color: '#f2c572' },
  { id: 'cyan', color: '#57d4ff' },
] as const;

export const GLASSES_COLOR_PRESETS: readonly { id: string; color: string }[] = [
  { id: 'graphite', color: '#3c4257' },
  { id: 'silver', color: '#dce6ff' },
  { id: 'gold', color: '#e8c47a' },
  { id: 'amber', color: '#9e633c' },
  { id: 'cyan', color: '#5fd0ff' },
  { id: 'rose', color: '#f28db2' },
] as const;

export const MAX_AVATAR_PRESETS_PER_USER = 12;
export const MAX_TEXTURE_DATA_URL_LENGTH = 380_000;

export const DEFAULT_AVATAR_APPEARANCE: AvatarAppearanceConfig = {
  schemaVersion: 1,
  archetype: {
    preset: 'neutral',
    blend: 0.75,
  },
  hair: {
    style: 'none',
    color: null,
    volume: 0.55,
    length: 0.55,
    density: 0.75,
  },
  facialHair: {
    style: 'none',
    color: null,
    density: 0.72,
    length: 0.5,
  },
  glasses: {
    style: 'none',
    color: '#dce6ff',
    lensTint: null,
    lensOpacity: 0.16,
  },
  geometry: {
    faceWidth: 0,
    jawWidth: 0,
    cheekbone: 0,
    eyeScale: 0,
    noseLength: 0,
    lipFullness: 0,
    browArch: 0,
  },
  surface: {
    tint: null,
    strength: 0.85,
    textureDataUrl: null,
  },
};

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  const clamped = Math.min(max, Math.max(min, n));
  return Math.round(clamped * 1000) / 1000;
}

export function isValidHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value.trim());
}

export function sanitizeHexColor(value: unknown, fallback: string | null = null): string | null {
  if (value === null || value === '') return null;
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return /^#[0-9a-f]{6}$/i.test(trimmed) ? trimmed.toLowerCase() : fallback;
}

export function sanitizeTextureDataUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  const trimmed = value.trim();
  if (trimmed.length > MAX_TEXTURE_DATA_URL_LENGTH) return null;
  if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function sanitizePoint2D(raw: unknown): [number, number] | null {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const x = Number(raw[0]);
  const y = Number(raw[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (x < 0 || x > 1 || y < 0 || y > 1) return null;
  return [Math.round(x * 10000) / 10000, Math.round(y * 10000) / 10000];
}

export function sanitizePhotoLandmarks(raw: unknown): PhotoFaceLandmarks | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const leftEye = sanitizePoint2D(obj.leftEye);
  const rightEye = sanitizePoint2D(obj.rightEye);
  const mouthCenter = sanitizePoint2D(obj.mouthCenter);
  if (!leftEye || !rightEye || !mouthCenter) return null;
  // Ensure eyes are ordered left-to-right in image space
  const orderedLeft = leftEye[0] <= rightEye[0] ? leftEye : rightEye;
  const orderedRight = leftEye[0] <= rightEye[0] ? rightEye : leftEye;
  const eyeDist = Math.hypot(orderedRight[0] - orderedLeft[0], orderedRight[1] - orderedLeft[1]);
  if (eyeDist < 0.04 || eyeDist > 0.85) return null;

  const noseTip = sanitizePoint2D(obj.noseTip) ?? undefined;
  const chinNum = typeof obj.chinY === 'number' ? obj.chinY : Number(obj.chinY);
  const chinY =
    Number.isFinite(chinNum) && chinNum > mouthCenter[1] && chinNum <= 1
      ? Math.round(chinNum * 10000) / 10000
      : undefined;

  return {
    leftEye: orderedLeft,
    rightEye: orderedRight,
    noseTip,
    mouthCenter,
    chinY,
  };
}

export function sanitizeDetectedGender(value: unknown): AvatarDetectedGender | null {
  if (typeof value !== 'string') return null;
  const clean = value.trim().toLowerCase();
  if (clean === 'female' || clean === 'woman' || clean === 'feminine' || clean === 'f') {
    return 'female';
  }
  if (clean === 'male' || clean === 'man' || clean === 'masculine' || clean === 'm') {
    return 'male';
  }
  return null;
}

export function sanitizeFaceSummary(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  return clean.slice(0, 280);
}

export function cloneAvatarAppearance(src: AvatarAppearanceConfig): AvatarAppearanceConfig {
  return {
    schemaVersion: 1,
    archetype: { ...src.archetype },
    hair: { ...src.hair },
    facialHair: { ...src.facialHair },
    glasses: { ...src.glasses },
    geometry: { ...src.geometry },
    surface: { ...src.surface },
    ...(src.extensions
      ? {
          extensions: {
            ...(src.extensions.photoRig
              ? {
                  photoRig: {
                    eyeColor: src.extensions.photoRig.eyeColor ?? null,
                    ...(src.extensions.photoRig.gender
                      ? { gender: src.extensions.photoRig.gender }
                      : {}),
                    ...(src.extensions.photoRig.faceSummary
                      ? { faceSummary: src.extensions.photoRig.faceSummary }
                      : {}),
                    ...(src.extensions.photoRig.landmarks
                      ? {
                          landmarks: {
                            leftEye: [...src.extensions.photoRig.landmarks.leftEye] as [number, number],
                            rightEye: [...src.extensions.photoRig.landmarks.rightEye] as [number, number],
                            mouthCenter: [...src.extensions.photoRig.landmarks.mouthCenter] as [number, number],
                            ...(src.extensions.photoRig.landmarks.noseTip
                              ? {
                                  noseTip: [...src.extensions.photoRig.landmarks.noseTip] as [number, number],
                                }
                              : {}),
                            ...(src.extensions.photoRig.landmarks.chinY !== undefined
                              ? { chinY: src.extensions.photoRig.landmarks.chinY }
                              : {}),
                          },
                        }
                      : {}),
                  },
                }
              : {}),
          },
        }
      : {}),
  };
}

export function sanitizeAvatarAppearance(
  raw: unknown,
  base: AvatarAppearanceConfig = DEFAULT_AVATAR_APPEARANCE
): AvatarAppearanceConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const archRaw = obj.archetype && typeof obj.archetype === 'object' ? (obj.archetype as Record<string, unknown>) : {};
  const hairRaw = obj.hair && typeof obj.hair === 'object' ? (obj.hair as Record<string, unknown>) : {};
  const fhRaw =
    obj.facialHair && typeof obj.facialHair === 'object'
      ? (obj.facialHair as Record<string, unknown>)
      : {};
  const glRaw =
    obj.glasses && typeof obj.glasses === 'object'
      ? (obj.glasses as Record<string, unknown>)
      : {};
  const geoRaw = obj.geometry && typeof obj.geometry === 'object' ? (obj.geometry as Record<string, unknown>) : {};
  const surfRaw = obj.surface && typeof obj.surface === 'object' ? (obj.surface as Record<string, unknown>) : {};
  const extRaw =
    obj.extensions && typeof obj.extensions === 'object'
      ? (obj.extensions as Record<string, unknown>)
      : undefined;

  const baseFh = base.facialHair ?? DEFAULT_AVATAR_APPEARANCE.facialHair;
  const baseGl = base.glasses ?? DEFAULT_AVATAR_APPEARANCE.glasses;

  const presetVal = typeof archRaw.preset === 'string' ? archRaw.preset.toLowerCase().trim() : '';
  const preset: AvatarArchetypePreset = (AVATAR_ARCHETYPES as readonly string[]).includes(presetVal)
    ? (presetVal as AvatarArchetypePreset)
    : base.archetype.preset;

  const styleVal = typeof hairRaw.style === 'string' ? hairRaw.style.toLowerCase().trim() : '';
  const style: AvatarHairStyle = (AVATAR_HAIR_STYLES as readonly string[]).includes(styleVal)
    ? (styleVal as AvatarHairStyle)
    : base.hair.style;

  const fhStyleVal = typeof fhRaw.style === 'string' ? fhRaw.style.toLowerCase().trim() : '';
  const fhStyle: AvatarFacialHairStyle = (AVATAR_FACIAL_HAIR_STYLES as readonly string[]).includes(fhStyleVal)
    ? (fhStyleVal as AvatarFacialHairStyle)
    : baseFh.style;

  const glStyleVal = typeof glRaw.style === 'string' ? glRaw.style.toLowerCase().trim() : '';
  const glStyle: AvatarGlassesStyle = (AVATAR_GLASSES_STYLES as readonly string[]).includes(glStyleVal)
    ? (glStyleVal as AvatarGlassesStyle)
    : baseGl.style;

  const hairColor =
    hairRaw.color !== undefined ? sanitizeHexColor(hairRaw.color, null) : base.hair.color;
  const fhColor =
    fhRaw.color !== undefined ? sanitizeHexColor(fhRaw.color, null) : baseFh.color;
  const glColor =
    glRaw.color !== undefined
      ? sanitizeHexColor(glRaw.color, baseGl.color) ?? DEFAULT_AVATAR_APPEARANCE.glasses.color
      : baseGl.color;
  const glLensTint =
    glRaw.lensTint !== undefined ? sanitizeHexColor(glRaw.lensTint, null) : baseGl.lensTint;

  const surfaceTint =
    surfRaw.tint !== undefined ? sanitizeHexColor(surfRaw.tint, null) : base.surface.tint;
  const textureDataUrl =
    surfRaw.textureDataUrl !== undefined
      ? sanitizeTextureDataUrl(surfRaw.textureDataUrl)
      : base.surface.textureDataUrl;

  let extensions: AvatarExtensionsSlot | undefined;
  const photoRigRaw =
    extRaw?.photoRig && typeof extRaw.photoRig === 'object'
      ? (extRaw.photoRig as Record<string, unknown>)
      : null;
  if (photoRigRaw) {
    const landmarks = sanitizePhotoLandmarks(photoRigRaw.landmarks);
    const eyeColor = sanitizeHexColor(photoRigRaw.eyeColor, null);
    const gender = sanitizeDetectedGender(photoRigRaw.gender);
    const faceSummary = sanitizeFaceSummary(photoRigRaw.faceSummary);
    if (landmarks || eyeColor || gender || faceSummary) {
      extensions = {
        photoRig: {
          ...(landmarks ? { landmarks } : {}),
          ...(eyeColor ? { eyeColor } : {}),
          ...(gender ? { gender } : {}),
          ...(faceSummary ? { faceSummary } : {}),
        },
      };
    }
  } else if (extRaw === undefined && base.extensions?.photoRig) {
    extensions = { photoRig: { ...base.extensions.photoRig } };
  }

  return {
    schemaVersion: 1,
    archetype: {
      preset,
      blend: clampNum(archRaw.blend, 0, 1, base.archetype.blend),
    },
    hair: {
      style,
      color: hairColor,
      volume: clampNum(hairRaw.volume, 0, 1, base.hair.volume),
      length: clampNum(hairRaw.length, 0, 1, base.hair.length),
      density: clampNum(hairRaw.density, 0, 1, base.hair.density),
    },
    facialHair: {
      style: fhStyle,
      color: fhColor,
      density: clampNum(fhRaw.density, 0, 1, baseFh.density),
      length: clampNum(fhRaw.length, 0, 1, baseFh.length),
    },
    glasses: {
      style: glStyle,
      color: glColor,
      lensTint: glLensTint,
      lensOpacity: clampNum(glRaw.lensOpacity, 0, 1, baseGl.lensOpacity),
    },
    geometry: {
      faceWidth: clampNum(geoRaw.faceWidth, -1, 1, base.geometry.faceWidth),
      jawWidth: clampNum(geoRaw.jawWidth, -1, 1, base.geometry.jawWidth),
      cheekbone: clampNum(geoRaw.cheekbone, -1, 1, base.geometry.cheekbone),
      eyeScale: clampNum(geoRaw.eyeScale, -1, 1, base.geometry.eyeScale),
      noseLength: clampNum(geoRaw.noseLength, -1, 1, base.geometry.noseLength),
      lipFullness: clampNum(geoRaw.lipFullness, -1, 1, base.geometry.lipFullness),
      browArch: clampNum(geoRaw.browArch, -1, 1, base.geometry.browArch),
    },
    surface: {
      tint: surfaceTint,
      strength: clampNum(surfRaw.strength, 0, 1, base.surface.strength),
      textureDataUrl,
    },
    ...(extensions ? { extensions } : {}),
  };
}

export function isDefaultAppearance(cfg: AvatarAppearanceConfig): boolean {
  const d = DEFAULT_AVATAR_APPEARANCE;
  return (
    cfg.archetype.preset === d.archetype.preset &&
    cfg.hair.style === d.hair.style &&
    cfg.hair.color === d.hair.color &&
    cfg.facialHair.style === d.facialHair.style &&
    cfg.facialHair.color === d.facialHair.color &&
    cfg.glasses.style === d.glasses.style &&
    cfg.surface.tint === d.surface.tint &&
    cfg.surface.textureDataUrl === d.surface.textureDataUrl &&
    Math.abs(cfg.geometry.faceWidth) < 0.001 &&
    Math.abs(cfg.geometry.jawWidth) < 0.001 &&
    Math.abs(cfg.geometry.cheekbone) < 0.001 &&
    Math.abs(cfg.geometry.eyeScale) < 0.001 &&
    Math.abs(cfg.geometry.noseLength) < 0.001 &&
    Math.abs(cfg.geometry.lipFullness) < 0.001 &&
    Math.abs(cfg.geometry.browArch) < 0.001
  );
}
