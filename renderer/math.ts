export const clamp = (x: number, a = 0, b = 1): number => Math.min(b, Math.max(a, x));

export const gauss = (x: number): number => Math.exp(-x * x);

export const ramp = (a: number, b: number, x: number): number => {
  const u = clamp((x - a) / (b - a));
  return u * u * (3 - 2 * u);
};

export const mix = (a: number, b: number, k: number): number => a + (b - a) * k;

export function bytes64(s: string): Uint8Array {
  const bin = atob(s);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}

export function parseHexRgb(hex: string | null | undefined): [number, number, number] | null {
  if (!hex || !/^#[\da-f]{6}$/i.test(hex)) return null;
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

export interface SeededRng {
  rnd: () => number;
  rand: () => number;
  G: () => number;
}

export function createRng(initialSeed = 92): SeededRng {
  let seed = initialSeed >>> 0;
  const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const rand = () => rnd() - 0.5;
  const G = () => rand() + rand() + rand() + rand();
  return { rnd, rand, G };
}
