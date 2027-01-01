// World layout. Roads are centred on multiples of BLOCK on both axes.
export const BLOCK = 96; // pitch between parallel roads (m)
export const GRID_N = 7; // unique blocks per axis (city wraps infinitely)
export const ROAD_HALF = 9; // half width of the carriageway
export const SIDEWALK = 5;
export const LOT_HALF = BLOCK / 2 - ROAD_HALF - SIDEWALK; // building area half size (34)
export const LANES = [2.1, 5.9]; // lane centre offsets from road centre
export const CURB_H = 0.16;

// Street lamp placement (shared by geometry, ground shader, fog and collision)
export const LAMP_OFFSET = 9.7; // from road centre
export const LAMP_ARM = 1.9; // arm reaching over the road
export const LAMP_ALONG = [24, 48, 72]; // positions along each segment

export const LAYER_NO_REFLECT = 1;

export type TimeOfDay = "sunset" | "night" | "day";
export type TrafficDensity = "light" | "heavy" | "gridlock";
export type Quality = "low" | "medium" | "high";
export type Grade = "cinematic" | "tealOrange" | "vivid" | "noir" | "natural";

export interface Effects {
  clearCoat: boolean;
  reflections: boolean;
  bloom: boolean;
  godRays: boolean;
  motionBlur: boolean;
  displacement: boolean;
  ao: boolean;
  hdri: boolean;
  roughnessMap: boolean;
  particles: boolean;
  volumetricFog: boolean;
  dof: boolean;
  colorGrading: boolean;
  rain: boolean;
}

export const DEFAULT_EFFECTS: Effects = {
  clearCoat: true,
  reflections: true,
  bloom: true,
  godRays: true,
  motionBlur: true,
  displacement: true,
  ao: true,
  hdri: true,
  roughnessMap: true,
  particles: true,
  volumetricFog: true,
  dof: true,
  colorGrading: true,
  rain: false,
};

export const PAINTS: { name: string; color: number }[] = [
  { name: "Papaya Spark", color: 0xff6a00 },
  { name: "Volcano Blue", color: 0x0a4cc4 },
  { name: "Vermillion Red", color: 0xc40b16 },
  { name: "Onyx Black", color: 0x0b0c0f },
  { name: "Supernova Silver", color: 0xaeb4bd },
  { name: "Lantana Purple", color: 0x4b1480 },
  { name: "Mantis Green", color: 0x3fae12 },
];

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const mod = (a: number, n: number) => ((a % n) + n) % n;
