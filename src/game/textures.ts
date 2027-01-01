import * as THREE from "three";
import { mulberry32 } from "./constants";

type Ctx = CanvasRenderingContext2D;

export function makeCanvas(w: number, h: number): [HTMLCanvasElement, Ctx] {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d", { willReadFrequently: false }) as Ctx;
  return [c, g];
}

export function toTexture(c: HTMLCanvasElement, srgb = false, aniso = 8) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Sobel filter a height canvas into a tangent space normal map (tileable). */
export function normalFromHeight(src: HTMLCanvasElement, strength = 2) {
  const w = src.width;
  const h = src.height;
  const s = src.getContext("2d")!.getImageData(0, 0, w, h).data;
  const [c, g] = makeCanvas(w, h);
  const out = g.createImageData(w, h);
  const H = (x: number, y: number) => s[(((y + h) % h) * w + ((x + w) % w)) * 4] / 255;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (H(x + 1, y) - H(x - 1, y)) * strength;
      const dy = (H(x, y + 1) - H(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * w + x) * 4;
      out.data[i] = (-dx / len) * 127 + 128;
      out.data[i + 1] = (dy / len) * 127 + 128;
      out.data[i + 2] = (1 / len) * 127 + 128;
      out.data[i + 3] = 255;
    }
  }
  g.putImageData(out, 0, 0);
  return c;
}

/** Tileable value noise in [0,1]. */
function tileNoise(size: number, cells: number, seed: number) {
  const r = mulberry32(seed);
  const grid = new Float32Array(cells * cells).map(() => r());
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const fy = (y / size) * cells;
    const iy = Math.floor(fy);
    let ty = fy - iy;
    ty = ty * ty * (3 - 2 * ty);
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * cells;
      const ix = Math.floor(fx);
      let tx = fx - ix;
      tx = tx * tx * (3 - 2 * tx);
      const a = grid[(iy % cells) * cells + (ix % cells)];
      const b = grid[(iy % cells) * cells + ((ix + 1) % cells)];
      const c = grid[((iy + 1) % cells) * cells + (ix % cells)];
      const d = grid[((iy + 1) % cells) * cells + ((ix + 1) % cells)];
      out[y * size + x] = a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
    }
  }
  return out;
}

function fbmTile(size: number, base: number, seed: number, octaves = 4) {
  const out = new Float32Array(size * size);
  let amp = 0.5;
  for (let o = 0; o < octaves; o++) {
    const n = tileNoise(size, base << o, seed + o * 17);
    for (let i = 0; i < out.length; i++) out[i] += n[i] * amp;
    amp *= 0.5;
  }
  return out;
}

function fromArray(size: number, fn: (i: number) => [number, number, number]) {
  const [c, g] = makeCanvas(size, size);
  const img = g.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const [r, gg, b] = fn(i);
    img.data[i * 4] = r;
    img.data[i * 4 + 1] = gg;
    img.data[i * 4 + 2] = b;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return c;
}

// ---------------------------------------------------------------- ground
export function asphaltMaps() {
  const S = 512;
  const r = mulberry32(5);
  const coarse = fbmTile(S, 6, 11);
  const grain = tileNoise(S, 256, 3);
  const speck = new Float32Array(S * S).map(() => r());
  const albedo = fromArray(S, (i) => {
    let v = 40 + (coarse[i] - 0.5) * 26 + (grain[i] - 0.5) * 34;
    if (speck[i] > 0.985) v += 45;
    if (speck[i] < 0.02) v -= 18;
    return [v, v, v + 3];
  });
  // cracks
  const g = albedo.getContext("2d")!;
  g.strokeStyle = "rgba(8,8,10,0.75)";
  for (let k = 0; k < 9; k++) {
    let x = r() * S;
    let y = r() * S;
    let a = r() * 6.28;
    g.lineWidth = 0.6 + r() * 1.2;
    g.beginPath();
    g.moveTo(x, y);
    for (let s = 0; s < 22; s++) {
      a += (r() - 0.5) * 1.1;
      x += Math.cos(a) * 7;
      y += Math.sin(a) * 7;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  const height = fromArray(S, (i) => {
    const v = 90 + grain[i] * 110 + (speck[i] > 0.97 ? 50 : 0);
    return [v, v, v];
  });
  // roughness (G) + puddle mask (R)
  const puddle = fbmTile(S, 4, 91, 5);
  const wearN = fbmTile(S, 8, 47, 3);
  const rough = fromArray(S, (i) => {
    const p = Math.max(0, Math.min(1, (puddle[i] - 0.5) * 7));
    const rg = 150 + (wearN[i] - 0.5) * 190 + (grain[i] - 0.5) * 60;
    return [p * 255, rg, 0];
  });
  return {
    albedo: toTexture(albedo, true, 16),
    normal: toTexture(normalFromHeight(height, 1.6), false, 16),
    rough: toTexture(rough, false, 8),
  };
}

export function paverMaps() {
  const S = 512; // represents 4m x 4m
  const [a, ag] = makeCanvas(S, S);
  const [h, hg] = makeCanvas(S, S);
  const [ro, rg] = makeCanvas(S, S);
  const r = mulberry32(21);
  ag.fillStyle = "#2c2a28";
  ag.fillRect(0, 0, S, S);
  hg.fillStyle = "#000";
  hg.fillRect(0, 0, S, S);
  rg.fillStyle = "rgb(0,240,0)";
  rg.fillRect(0, 0, S, S);
  const rows = 8;
  const ph = S / rows;
  const pw = S / 4;
  for (let y = 0; y < rows; y++) {
    const off = y % 2 ? pw / 2 : 0;
    for (let x = -1; x < 5; x++) {
      const px = x * pw + off;
      const v = 112 + r() * 40;
      const warm = r() * 10;
      const seedRough = 130 + r() * 90;
      // wrap tiles
      ag.fillStyle = `rgb(${v + warm},${v + warm * 0.4},${v - 3})`;
      ag.fillRect(px + 3, y * ph + 3, pw - 6, ph - 6);
      const lift = 180 + r() * 50;
      hg.fillStyle = `rgb(${lift * 0.8},${lift * 0.8},${lift * 0.8})`;
      hg.fillRect(px + 3, y * ph + 3, pw - 6, ph - 6);
      hg.fillStyle = `rgb(${lift},${lift},${lift})`;
      hg.fillRect(px + 7, y * ph + 7, pw - 14, ph - 14);
      rg.fillStyle = `rgb(0,${seedRough},0)`;
      rg.fillRect(px + 3, y * ph + 3, pw - 6, ph - 6);
    }
  }
  for (let i = 0; i < 9000; i++) {
    const v = r() > 0.5 ? 255 : 0;
    ag.fillStyle = `rgba(${v},${v},${v},${0.05 + r() * 0.08})`;
    ag.fillRect(r() * S, r() * S, 2, 2);
  }
  // gum & stains
  for (let i = 0; i < 40; i++) {
    ag.fillStyle = `rgba(15,12,10,${0.1 + r() * 0.3})`;
    ag.beginPath();
    ag.arc(r() * S, r() * S, 2 + r() * 7, 0, 7);
    ag.fill();
  }
  return {
    albedo: toTexture(a, true, 16),
    height: toTexture(h, false, 4),
    normal: toTexture(normalFromHeight(h, 2.5), false, 16),
    rough: toTexture(ro, false, 8),
  };
}

// ---------------------------------------------------------------- facades
export interface FacadeMaps {
  map: THREE.Texture;
  emissive: THREE.Texture;
  orm: THREE.Texture; // G = roughness, B = metalness
  normal: THREE.Texture;
}

export const FACADE_W = 24; // metres covered by one texture tile
export const FACADE_H = 28;

/** style: 0 glass curtain wall, 1 brick, 2 concrete ribbon, 3 limestone classical */
export function facadeMaps(style: number, seed: number): FacadeMaps {
  const S = 1024;
  const r = mulberry32(seed);
  const [a, ag] = makeCanvas(S, S);
  const [e, eg] = makeCanvas(S, S);
  const [o, og] = makeCanvas(S / 2, S / 2);
  const [h, hg] = makeCanvas(S / 2, S / 2);
  og.scale(0.5, 0.5);
  hg.scale(0.5, 0.5);
  eg.fillStyle = "#000";
  eg.fillRect(0, 0, S, S);

  const rect = (g: Ctx, x: number, y: number, w: number, hh: number, col: string) => {
    g.fillStyle = col;
    g.fillRect(x, y, w, hh);
  };
  const noiseOver = (g: Ctx, n: number, alpha: number) => {
    for (let i = 0; i < n; i++) {
      const v = r() > 0.5 ? 255 : 0;
      g.fillStyle = `rgba(${v},${v},${v},${r() * alpha})`;
      g.fillRect(r() * S, r() * S, 1 + r() * 3, 1 + r() * 3);
    }
  };

  const bays = 8;
  const floors = 8;
  const bw = S / bays;
  const fh = S / floors;

  // base wall
  if (style === 0) {
    rect(ag, 0, 0, S, S, "#1a232d");
    rect(og, 0, 0, S, S, "rgb(0,110,150)");
    rect(hg, 0, 0, S, S, "#aaa");
  } else if (style === 1) {
    rect(ag, 0, 0, S, S, "#5b2e22");
    rect(og, 0, 0, S, S, "rgb(0,225,0)");
    rect(hg, 0, 0, S, S, "#999");
    const bh = 10;
    const bwid = 28;
    for (let y = 0; y < S; y += bh) {
      for (let x = (y / bh) % 2 ? -bwid / 2 : 0; x < S; x += bwid) {
        const t = r() * 40 - 20;
        rect(ag, x + 1, y + 1, bwid - 2, bh - 2, `rgb(${128 + t},${66 + t * 0.5},${48 + t * 0.3})`);
        rect(hg, x + 1, y + 1, bwid - 2, bh - 2, "#b4b4b4");
      }
    }
  } else if (style === 2) {
    rect(ag, 0, 0, S, S, "#a9a498");
    rect(og, 0, 0, S, S, "rgb(0,200,0)");
    rect(hg, 0, 0, S, S, "#aaa");
  } else {
    rect(ag, 0, 0, S, S, "#b8a88c");
    rect(og, 0, 0, S, S, "rgb(0,210,0)");
    rect(hg, 0, 0, S, S, "#999");
    for (let y = 0; y < S; y += 32) {
      rect(ag, 0, y, S, 2, "rgba(60,45,30,0.35)");
      rect(hg, 0, y, S, 2, "#666");
    }
  }

  const litColor = () => {
    const k = r();
    if (k < 0.62) return [255, 190 + r() * 40, 110 + r() * 50];
    if (k < 0.9) return [200 + r() * 40, 225, 255];
    return [255, 130, 80];
  };

  for (let f = 0; f < floors; f++) {
    // occasionally a whole floor is lit (offices)
    const floorBias = r() < 0.15 ? 0.85 : style === 0 ? 0.22 : 0.3;
    for (let b = 0; b < bays; b++) {
      const x = b * bw;
      const y = f * fh;
      let wx: number, wy: number, ww: number, wh: number;
      if (style === 0) [wx, wy, ww, wh] = [x + 4, y + 4, bw - 8, fh - 22];
      else if (style === 1) [wx, wy, ww, wh] = [x + 34, y + 24, bw - 68, fh - 46];
      else if (style === 2) [wx, wy, ww, wh] = [x + 2, y + 34, bw - 4, fh - 58];
      else [wx, wy, ww, wh] = [x + 32, y + 18, bw - 64, fh - 36];

      // sill / lintel
      if (style === 1 || style === 3) {
        rect(ag, wx - 8, wy - 12, ww + 16, 10, style === 1 ? "#b9ae9c" : "#d6c8ae");
        rect(ag, wx - 10, wy + wh + 2, ww + 20, 9, style === 1 ? "#a79c8a" : "#cdbd9f");
        rect(hg, wx - 8, wy - 12, ww + 16, 10, "#eee");
        rect(hg, wx - 10, wy + wh + 2, ww + 20, 9, "#fff");
        rect(ag, wx - 8, wy + wh + 11, ww + 16, 7, "rgba(0,0,0,0.3)");
      }

      // glass
      const grd = ag.createLinearGradient(wx, wy, wx + ww * 0.4, wy + wh);
      const tint = r() * 18;
      grd.addColorStop(0, `rgb(${52 + tint},${74 + tint},${98 + tint})`);
      grd.addColorStop(0.55, `rgb(${22 + tint},${32 + tint},${46 + tint})`);
      grd.addColorStop(1, `rgb(${34 + tint},${46 + tint},${62 + tint})`);
      ag.fillStyle = grd;
      ag.fillRect(wx, wy, ww, wh);
      rect(og, wx, wy, ww, wh, `rgb(0,${14 + r() * 26},${style === 0 ? 235 : 180})`);
      rect(hg, wx, wy, ww, wh, "#333");

      // blinds
      if (r() < 0.35) {
        const bh = wh * (0.15 + r() * 0.5);
        rect(ag, wx, wy, ww, bh, "rgba(190,185,170,0.45)");
      }

      // lit interior
      if (r() < floorBias) {
        const [cr, cg, cb] = litColor();
        const k = 0.35 + r() * 0.65;
        const lg = eg.createLinearGradient(0, wy, 0, wy + wh);
        lg.addColorStop(0, `rgb(${cr * k},${cg * k},${cb * k})`);
        lg.addColorStop(1, `rgb(${cr * k * 0.45},${cg * k * 0.4},${cb * k * 0.35})`);
        eg.fillStyle = lg;
        eg.fillRect(wx, wy, ww, wh);
        // furniture / silhouettes
        eg.fillStyle = "rgba(0,0,0,0.6)";
        for (let s = 0; s < 3; s++) {
          const sw = 6 + r() * 26;
          const sh = 6 + r() * wh * 0.4;
          eg.fillRect(wx + r() * (ww - sw), wy + wh - sh, sw, sh);
        }
        eg.fillStyle = `rgba(255,255,255,0.35)`;
        eg.fillRect(wx + ww * 0.15, wy + 3, ww * 0.7, 3);
      }

      // frames
      const frame = style === 0 ? "#6d7885" : style === 1 ? "#d8d2c4" : "#33312e";
      const fw = style === 0 ? 3 : 5;
      const bars: [number, number, number, number][] = [
        [wx, wy, ww, fw],
        [wx, wy + wh - fw, ww, fw],
        [wx, wy, fw, wh],
        [wx + ww - fw, wy, fw, wh],
        [wx + ww / 2 - fw / 2, wy, fw, wh],
      ];
      if (style !== 2) bars.push([wx, wy + wh * 0.38, ww, fw - 1]);
      for (const [fx, fy, w2, h2] of bars) {
        rect(ag, fx, fy, w2, h2, frame);
        rect(eg, fx, fy, w2, h2, "#000");
        rect(og, fx, fy, w2, h2, style === 0 ? "rgb(0,80,220)" : "rgb(0,140,60)");
        rect(hg, fx, fy, w2, h2, "#888");
      }
      if (style === 0) {
        // spandrel panel
        rect(ag, x, y + fh - 18, bw, 18, "#222c37");
        rect(ag, x, y + fh - 18, bw, 3, "#8a96a5");
        rect(og, x, y + fh - 18, bw, 18, "rgb(0,90,190)");
        rect(hg, x, y + fh - 18, bw, 18, "#ccc");
        rect(ag, x, y, 4, fh, "#798492");
        rect(hg, x, y, 4, fh, "#fff");
      }
    }
    if (style === 2) {
      rect(ag, 0, f * fh, S, 10, "#c4bfb2");
      rect(hg, 0, f * fh, S, 10, "#fff");
      rect(ag, 0, f * fh + fh - 22, S, 5, "rgba(0,0,0,0.25)");
    }
  }
  if (style === 3) {
    for (let b = 0; b <= bays; b += 2) {
      rect(ag, b * bw - 12, 0, 24, S, "#cbbb9c");
      rect(ag, b * bw + 12, 0, 6, S, "rgba(40,30,20,0.35)");
      rect(hg, b * bw - 12, 0, 24, S, "#fff");
    }
  }
  noiseOver(ag, style === 0 ? 2500 : 14000, style === 0 ? 0.08 : 0.16);
  // grime streaks
  if (style !== 0) {
    for (let i = 0; i < 160; i++) {
      const x = r() * S;
      const y = r() * S;
      const len = 30 + r() * 120;
      const gr = ag.createLinearGradient(0, y, 0, y + len);
      gr.addColorStop(0, "rgba(20,15,10,0.22)");
      gr.addColorStop(1, "rgba(20,15,10,0)");
      ag.fillStyle = gr;
      ag.fillRect(x, y, 2 + r() * 8, len);
    }
  }

  return {
    map: toTexture(a, true),
    emissive: toTexture(e, true),
    orm: toTexture(o),
    normal: toTexture(normalFromHeight(h, 3)),
  };
}

/** Ground floor shops. Tile covers 24m x 5m with 4 shops. */
export function storefrontMaps(seed = 99) {
  const W = 1024;
  const H = 256;
  const r = mulberry32(seed);
  const [a, ag] = makeCanvas(W, H);
  const [e, eg] = makeCanvas(W, H);
  const [o, og] = makeCanvas(W, H);
  eg.fillStyle = "#000";
  eg.fillRect(0, 0, W, H);
  og.fillStyle = "rgb(0,170,30)";
  og.fillRect(0, 0, W, H);
  ag.fillStyle = "#2b2725";
  ag.fillRect(0, 0, W, H);
  const names = ["MARKET", "ESPRESSO", "ATELIER", "RAMEN", "BOOKS", "PHARMACY", "GALLERY", "DELI"];
  const cols = ["#7a1f1f", "#123b2c", "#1c2a4a", "#3a2a18", "#2a2a2a", "#4a1a3a"];
  for (let i = 0; i < 4; i++) {
    const x = i * 256;
    ag.fillStyle = cols[Math.floor(r() * cols.length)];
    ag.fillRect(x + 6, 14, 244, 46);
    const name = names[Math.floor(r() * names.length)];
    for (const g of [ag, eg]) {
      g.fillStyle = g === ag ? "#f2ead8" : "#c9b98f";
      g.font = "bold 28px Georgia, serif";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(name, x + 128, 38);
    }
    // windows
    const warm = r() > 0.25;
    const lg = eg.createLinearGradient(0, 70, 0, 240);
    lg.addColorStop(0, warm ? "#ffd9a0" : "#cfe6ff");
    lg.addColorStop(1, warm ? "#7a4a20" : "#33506e");
    eg.fillStyle = lg;
    eg.fillRect(x + 16, 72, 160, 160);
    eg.fillRect(x + 188, 72, 52, 184);
    ag.fillStyle = "#3a4650";
    ag.fillRect(x + 16, 72, 160, 160);
    ag.fillRect(x + 188, 72, 52, 184);
    og.fillStyle = "rgb(0,14,200)";
    og.fillRect(x + 16, 72, 160, 160);
    og.fillRect(x + 188, 72, 52, 184);
    // merchandise silhouettes
    eg.fillStyle = "rgba(20,10,5,0.75)";
    for (let k = 0; k < 14; k++) {
      const sw = 6 + r() * 20;
      eg.fillRect(x + 20 + r() * (150 - sw), 160 + r() * 50, sw, 10 + r() * 50);
    }
    eg.fillRect(x + 16, 150, 160, 4);
    for (const g of [ag, eg]) {
      g.fillStyle = "#151515";
      g.fillRect(x + 94, 72, 5, 160);
      g.fillRect(x + 212, 72, 4, 184);
    }
    ag.fillStyle = "#171514";
    ag.fillRect(x, 0, 6, H);
    eg.fillStyle = "#000";
    eg.fillRect(x, 0, 6, H);
  }
  return { map: toTexture(a, true), emissive: toTexture(e, true), orm: toTexture(o) };
}

// ---------------------------------------------------------------- signage
function neonText(g: Ctx, text: string, x: number, y: number, color: string, font: string) {
  g.save();
  g.font = font;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.shadowColor = color;
  g.shadowBlur = 24;
  g.strokeStyle = color;
  g.lineWidth = 7;
  g.strokeText(text, x, y);
  g.shadowBlur = 8;
  g.fillStyle = color;
  g.fillText(text, x, y);
  g.shadowBlur = 0;
  g.fillStyle = "rgba(255,255,255,0.75)";
  g.fillText(text, x, y);
  g.restore();
}

export const NEON_COLORS = ["#ff2a8a", "#19e3ff", "#ffb11a", "#8a5cff", "#39ff88", "#ff3b30", "#2f8bff", "#ffe600"];

/** 2 x 8 atlas of horizontal neon signs (512x128 cells). */
export function neonAtlas() {
  const [c, g] = makeCanvas(1024, 1024);
  g.fillStyle = "#07060a";
  g.fillRect(0, 0, 1024, 1024);
  const names = [
    "SUSHI BAR", "HOTEL ORION", "NIGHT OWL", "TOKYO RAMEN", "CINEMA", "APEX MOTORS", "JAZZ CLUB", "ARCADE",
    "OPEN 24/7", "DINER", "PAPAYA", "KARAOKE", "NOODLES", "CASINO", "VINYL", "COCKTAILS",
  ];
  names.forEach((n, i) => {
    const x = (i % 2) * 512;
    const y = Math.floor(i / 2) * 128;
    const col = NEON_COLORS[i % NEON_COLORS.length];
    const col2 = NEON_COLORS[(i + 3) % NEON_COLORS.length];
    g.save();
    g.strokeStyle = col2;
    g.shadowColor = col2;
    g.shadowBlur = 16;
    g.lineWidth = 5;
    g.beginPath();
    g.roundRect(x + 18, y + 16, 476, 96, 20);
    g.stroke();
    g.restore();
    neonText(g, n, x + 256, y + 66, col, `bold ${n.length > 10 ? 50 : 62}px "Trebuchet MS", Arial, sans-serif`);
  });
  return toTexture(c, true);
}

/** 8 vertical blade signs (128x512 cells). */
export function bladeAtlas() {
  const [c, g] = makeCanvas(1024, 512);
  g.fillStyle = "#08070b";
  g.fillRect(0, 0, 1024, 512);
  const words = ["HOTEL", "BAR", "CLUB", "FOOD", "LIVE", "SPA", "PIZZA", "TATTOO"];
  words.forEach((w, i) => {
    const x = i * 128;
    const col = NEON_COLORS[(i + 1) % NEON_COLORS.length];
    g.save();
    g.strokeStyle = col;
    g.shadowColor = col;
    g.shadowBlur = 14;
    g.lineWidth = 5;
    g.strokeRect(x + 14, 14, 100, 484);
    g.restore();
    const step = Math.min(84, 450 / w.length);
    const start = 256 - (step * (w.length - 1)) / 2;
    [...w].forEach((ch, k) => neonText(g, ch, x + 64, start + k * step, col, `bold ${Math.min(68, step * 0.95)}px Arial`));
  });
  return toTexture(c, true);
}

/** 2 x 2 atlas of billboards (512x256 cells). */
export function billboardAtlas() {
  const [c, g] = makeCanvas(1024, 512);
  const panel = (i: number, bg: [string, string], title: string, sub: string, fg: string) => {
    const x = (i % 2) * 512;
    const y = Math.floor(i / 2) * 256;
    const gr = g.createLinearGradient(x, y, x + 512, y + 256);
    gr.addColorStop(0, bg[0]);
    gr.addColorStop(1, bg[1]);
    g.fillStyle = gr;
    g.fillRect(x, y, 512, 256);
    g.save();
    g.beginPath();
    g.rect(x, y, 512, 256);
    g.clip();
    g.globalAlpha = 0.25;
    g.strokeStyle = fg;
    g.lineWidth = 18;
    for (let k = 0; k < 6; k++) {
      g.beginPath();
      g.arc(x + 430, y + 230, 40 + k * 44, 0, 7);
      g.stroke();
    }
    g.restore();
    g.fillStyle = fg;
    g.textAlign = "left";
    g.font = "900 78px Arial Black, Arial, sans-serif";
    g.fillText(title, x + 34, y + 128, 450);
    g.font = "600 30px Arial, sans-serif";
    g.fillText(sub, x + 38, y + 184, 440);
  };
  panel(0, ["#ff7a00", "#ff3d00"], "McLAREN", "FEARLESSLY FORWARD", "#fff");
  panel(1, ["#041b4d", "#0a67c2"], "VOLT", "ELECTRIC ENERGY DRINK", "#b8f6ff");
  panel(2, ["#16001f", "#8a0f6b"], "NEO//CITY", "THE FUTURE LIVES HERE", "#ffd0f4");
  panel(3, ["#02140f", "#0d7a55"], "AURORA AIR", "FLY BEYOND THE SKYLINE", "#d5ffe9");
  return toTexture(c, true);
}

// ---------------------------------------------------------------- details
export function leafTexture() {
  const [c, g] = makeCanvas(256, 256);
  const r = mulberry32(77);
  for (let i = 0; i < 620; i++) {
    const a = r() * 6.28;
    const d = Math.sqrt(r()) * 112;
    const x = 128 + Math.cos(a) * d;
    const y = 128 + Math.sin(a) * d;
    const l = 20 + r() * 26;
    g.fillStyle = `hsl(${78 + r() * 38},${38 + r() * 24}%,${l}%)`;
    g.save();
    g.translate(x, y);
    g.rotate(r() * 6.28);
    g.beginPath();
    g.ellipse(0, 0, 10, 4.5, 0, 0, 7);
    g.fill();
    g.restore();
  }
  const t = toTexture(c, true);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

export function flakeNormal() {
  const S = 256;
  const r = mulberry32(4);
  const c = fromArray(S, () => [128 + (r() - 0.5) * 120, 128 + (r() - 0.5) * 120, 240]);
  const t = toTexture(c);
  t.repeat.set(9, 9);
  return t;
}

export function carbonTexture() {
  const [c, g] = makeCanvas(128, 128);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const horiz = (x + y) % 4 < 2;
      const gr = horiz
        ? g.createLinearGradient(0, y * 16, 0, y * 16 + 16)
        : g.createLinearGradient(x * 16, 0, x * 16 + 16, 0);
      gr.addColorStop(0, "#111215");
      gr.addColorStop(0.5, "#3a3d44");
      gr.addColorStop(1, "#111215");
      g.fillStyle = gr;
      g.fillRect(x * 16, y * 16, 16, 16);
    }
  }
  const t = toTexture(c, true);
  t.repeat.set(6, 6);
  return t;
}

export function treadHeight() {
  const [c, g] = makeCanvas(512, 128);
  g.fillStyle = "#fff";
  g.fillRect(0, 0, 512, 128);
  g.fillStyle = "#000";
  // circumferential grooves (v axis) and angled sipes
  for (const y of [46, 64, 82]) g.fillRect(0, y - 3, 512, 6);
  g.strokeStyle = "#000";
  g.lineWidth = 4;
  for (let x = 0; x < 512; x += 20) {
    g.beginPath();
    g.moveTo(x, 30);
    g.lineTo(x + 14, 58);
    g.moveTo(x + 14, 70);
    g.lineTo(x, 98);
    g.stroke();
  }
  return toTexture(c);
}

export function discTexture() {
  const [c, g] = makeCanvas(256, 256);
  g.fillStyle = "#6c6a68";
  g.fillRect(0, 0, 256, 256);
  for (let r = 40; r < 128; r += 3) {
    g.strokeStyle = r % 6 ? "#7b7977" : "#575553";
    g.beginPath();
    g.arc(128, 128, r, 0, 7);
    g.stroke();
  }
  g.fillStyle = "#1a1a1a";
  for (let k = 0; k < 36; k++) {
    for (let j = 0; j < 3; j++) {
      const a = (k / 36) * Math.PI * 2 + j * 0.09;
      const rr = 72 + j * 18;
      g.beginPath();
      g.arc(128 + Math.cos(a) * rr, 128 + Math.sin(a) * rr, 3, 0, 7);
      g.fill();
    }
  }
  return toTexture(c, true);
}

export function plateTexture(text: string) {
  const [c, g] = makeCanvas(256, 64);
  g.fillStyle = "#f4f1e6";
  g.fillRect(0, 0, 256, 64);
  g.strokeStyle = "#111";
  g.lineWidth = 4;
  g.strokeRect(3, 3, 250, 58);
  g.fillStyle = "#101418";
  g.font = "bold 40px monospace";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, 128, 35);
  return toTexture(c, true);
}

/** Soft radial contact shadow used beneath every vehicle (baked AO). */
export function contactShadow() {
  const [c, g] = makeCanvas(128, 256);
  g.clearRect(0, 0, 128, 256);
  g.filter = "blur(14px)";
  g.fillStyle = "rgba(0,0,0,0.85)";
  g.beginPath();
  g.roundRect(24, 30, 80, 196, 26);
  g.fill();
  g.filter = "none";
  return toTexture(c);
}

/** Honeycomb vent mesh for the McLaren's open rear fascia. */
export function meshTexture() {
  const [c, g] = makeCanvas(128, 128);
  g.fillStyle = "#020203";
  g.fillRect(0, 0, 128, 128);
  g.strokeStyle = "#2b2e34";
  g.lineWidth = 3;
  const r = 128 / 12;
  for (let row = -1; row < 10; row++) {
    for (let col = -1; col < 9; col++) {
      const x = col * r * 1.5;
      const y = row * r * 1.732 + (col % 2 ? r * 0.866 : 0);
      g.beginPath();
      for (let k = 0; k < 7; k++) g.lineTo(x + Math.cos((k * Math.PI) / 3) * r, y + Math.sin((k * Math.PI) / 3) * r);
      g.stroke();
    }
  }
  const t = toTexture(c, true);
  t.repeat.set(6, 6);
  return t;
}

export function wordmarkTexture(text: string) {
  const [c, g] = makeCanvas(512, 64);
  g.fillStyle = "#e8ecf2";
  g.font = "italic 800 44px Arial, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text.split("").join(String.fromCharCode(8202) + " "), 256, 34, 500);
  return toTexture(c, true);
}
