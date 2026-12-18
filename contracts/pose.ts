export const LANGUAGES = Object.freeze([
  'auto',
  'en',
  'kk',
  'ru',
  'es',
  'de',
  'fr',
  'it',
  'pt',
  'uk',
  'pl',
  'tr',
  'zh',
  'ja',
  'ko',
  'ar',
  'hi',
] as const);

export const VISEMES = Object.freeze([
  'A', 'E', 'I', 'O', 'U', 'Y', 'C', 'R', 'D', 'L', 'K', 'S', 'H', 'V', 'T', 'W', 'M', 'B', 'P', '_',
] as const);

export interface TimedPoseFrame {
  atMs: number;
  open: number;
  jaw?: number;
  wide: number;
  pucker: number;
  seal: number;
  bite: number;
  key?: string;
  power?: number;
}

export interface StrictTimedPoseFrame {
  atMs: number;
  open: number;
  jaw: number;
  wide: number;
  pucker: number;
  seal: number;
  bite: number;
  key: string;
  power: number;
}

export interface AvatarPose {
  open: number;
  jaw: number;
  wide: number;
  pucker: number;
  seal: number;
  bite: number;
  key: string;
  source: string;
  power: number;
  closeup?: number;
}

export interface RenderMotionState extends AvatarPose {
  turn: number;
  pitch: number;
  roll: number;
  gazeX: number;
  gazeY: number;
  blink: number;
  raise: number;
  smile: number;
  focus?: number;
}

export interface PhonemeItem {
  atMs: number;
  durationMs: number;
  ipa: string;
}

export const REST_POSE: Readonly<AvatarPose> = Object.freeze({
  open: 0.009,
  jaw: 0.009,
  wide: 0,
  pucker: 0,
  seal: 0.16,
  bite: 0,
  key: '_',
  source: 'idle',
  power: 0,
});
