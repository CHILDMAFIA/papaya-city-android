import * as THREE from "three";
import {
  BLOCK, CURB_H, GRID_N, LAMP_ALONG, LAMP_ARM, LAMP_OFFSET, LAYER_NO_REFLECT, LOT_HALF, ROAD_HALF,
  mulberry32,
} from "./constants";
import { GeoBuilder, hex, trs } from "./geo";
import {
  FACADE_H, FACADE_W, billboardAtlas, bladeAtlas, facadeMaps, leafTexture, neonAtlas, paverMaps, storefrontMaps,
} from "./textures";
import type { Lighting } from "./sky";

const HB = BLOCK / 2;
const SW_OUT = HB - ROAD_HALF; // outer sidewalk edge (39)

type Side = 0 | 1 | 2 | 3; // +z, +x, -z, -x

export class CityMaterials {
  facades: THREE.MeshStandardMaterial[] = [];
  mats: Record<string, THREE.Material> = {};
  sidewalk!: THREE.MeshStandardMaterial;
  private paverRough!: THREE.Texture;
  private facadeOrm: THREE.Texture[] = [];
  /** NS: r,y,g  EW: r,y,g  + rooftop beacon */
  signalColors = Array.from({ length: 7 }, () => new THREE.Color());
  lampGlow = new THREE.MeshBasicMaterial({ color: 0xffd9a0, vertexColors: true });

  build() {
    for (let i = 0; i < 4; i++) {
      const m = facadeMaps(i, 100 + i * 7);
      this.facadeOrm.push(m.orm);
      const mat = new THREE.MeshStandardMaterial({
        map: m.map,
        emissiveMap: m.emissive,
        emissive: 0xffffff,
        roughnessMap: m.orm,
        metalnessMap: m.orm,
        roughness: 1,
        metalness: 1,
        normalMap: m.normal,
        vertexColors: true,
      });
      this.facades.push(mat);
      this.mats["f" + i] = mat;
    }
    const s = storefrontMaps();
    this.mats.store = new THREE.MeshStandardMaterial({
      map: s.map, emissiveMap: s.emissive, emissive: 0xffffff, roughnessMap: s.orm, metalnessMap: s.orm,
      roughness: 1, metalness: 1, vertexColors: true,
    });
    const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ vertexColors: true, ...o });
    this.mats.concrete = std({ roughness: 0.85, metalness: 0.02 });
    this.mats.roof = std({ roughness: 0.95, color: 0x55524e });
    this.mats.metal = std({ roughness: 0.38, metalness: 0.85 });
    this.mats.paint = std({ roughness: 0.45, metalness: 0.3 });
    this.mats.grass = std({ roughness: 1, color: 0x2f4a1e });

    const leaf = std({ map: leafTexture(), alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.8 });
    this.mats.leaf = leaf;

    const basic = (map: THREE.Texture) => new THREE.MeshBasicMaterial({ map, vertexColors: true });
    this.mats.neon = basic(neonAtlas());
    this.mats.blade = basic(bladeAtlas());
    this.mats.billboard = basic(billboardAtlas());
    this.mats.lampGlow = this.lampGlow;
    this.mats.signals = new THREE.ShaderMaterial({
      uniforms: { uCols: { value: this.signalColors } },
      vertexShader: "attribute vec3 color; varying float vIdx; void main(){ vIdx = color.r; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
      fragmentShader: "uniform vec3 uCols[7]; varying float vIdx; void main(){ gl_FragColor = vec4(uCols[int(vIdx+0.5)], 1.0); }",
    });

    const p = paverMaps();
    this.paverRough = p.rough;
    this.sidewalk = new THREE.MeshStandardMaterial({
      map: p.albedo,
      normalMap: p.normal,
      roughnessMap: p.rough,
      displacementMap: p.height,
      displacementScale: 0.07,
      displacementBias: -0.045,
      roughness: 1,
      metalness: 0,
    });
  }

  applyLighting(l: Lighting) {
    for (const f of this.facades) f.emissiveIntensity = l.windowGlow * 1.25;
    (this.mats.store as THREE.MeshStandardMaterial).emissiveIntensity = Math.max(0.25, l.windowGlow * 0.9);
    const n = l.neonGlow;
    (this.mats.neon as THREE.MeshBasicMaterial).color.setScalar(n);
    (this.mats.blade as THREE.MeshBasicMaterial).color.setScalar(n);
    (this.mats.billboard as THREE.MeshBasicMaterial).color.setScalar(0.35 + n * 0.28);
    this.lampGlow.color.setRGB(1, 0.78, 0.48).multiplyScalar(0.4 + l.lamps * 9);
  }

  setRoughnessMaps(on: boolean) {
    this.facades.forEach((f, i) => {
      f.roughnessMap = on ? this.facadeOrm[i] : null;
      f.metalnessMap = on ? this.facadeOrm[i] : null;
      f.roughness = on ? 1 : 0.75;
      f.metalness = on ? 1 : 0.15;
      f.needsUpdate = true;
    });
    this.sidewalk.roughnessMap = on ? this.paverRough : null;
    this.sidewalk.roughness = on ? 1 : 0.8;
    this.sidewalk.needsUpdate = true;
  }

  setDisplacement(on: boolean) {
    this.sidewalk.displacementScale = on ? 0.07 : 0;
    this.sidewalk.displacementBias = on ? -0.045 : 0;
  }

  setSignals(ns: number, ew: number) {
    // 0 = red, 1 = yellow, 2 = green
    const on = [new THREE.Color(9, 0.35, 0.2), new THREE.Color(8, 4.2, 0.2), new THREE.Color(0.2, 7, 2.6)];
    const off = [new THREE.Color(0.09, 0.01, 0.01), new THREE.Color(0.09, 0.06, 0.01), new THREE.Color(0.01, 0.07, 0.03)];
    for (let i = 0; i < 3; i++) {
      this.signalColors[i].copy(ns === i ? on[i] : off[i]);
      this.signalColors[3 + i].copy(ew === i ? on[i] : off[i]);
    }
  }
}

// ------------------------------------------------------------------ buildings
interface BOpts {
  style: number;
  floors: number;
  tint: THREE.Color;
  streets: boolean[]; // which sides face a street [+z,+x,-z,-x]
}

const sideInfo = (cx: number, cz: number, w: number, d: number, side: Side) => {
  // returns start point, tangent and normal of a wall (viewed from outside, left -> right)
  const hw = w / 2, hd = d / 2;
  if (side === 0) return { x: cx - hw, z: cz + hd, tx: 1, tz: 0, nx: 0, nz: 1, len: w };
  if (side === 1) return { x: cx + hw, z: cz + hd, tx: 0, tz: -1, nx: 1, nz: 0, len: d };
  if (side === 2) return { x: cx + hw, z: cz - hd, tx: -1, tz: 0, nx: 0, nz: -1, len: w };
  return { x: cx - hw, z: cz - hd, tx: 0, tz: 1, nx: -1, nz: 0, len: d };
};

/** Quad on a wall: a = distance along, out = offset from wall. */
function wallQuad(
  g: GeoBuilder, key: string, s: ReturnType<typeof sideInfo>, a0: number, a1: number, y0: number, y1: number,
  out: number, uv: [number, number, number, number], color?: THREE.Color,
) {
  const px = (a: number): number => s.x + s.tx * a + s.nx * out;
  const pz = (a: number): number => s.z + s.tz * a + s.nz * out;
  g.quad(key, [px(a0), y0, pz(a0)], [px(a1), y0, pz(a1)], [px(a1), y1, pz(a1)], [px(a0), y1, pz(a0)], uv, color);
}

/** Box aligned with a wall. */
function wallBox(
  g: GeoBuilder, key: string, s: ReturnType<typeof sideInfo>, a: number, y: number, out: number,
  len: number, h: number, depth: number, color?: THREE.Color,
) {
  const x = s.x + s.tx * a + s.nx * out;
  const z = s.z + s.tz * a + s.nz * out;
  g.box(key, x, y, z, s.tx !== 0 ? len : depth, h, s.tx !== 0 ? depth : len, color);
}

const cylGeo = new THREE.CylinderGeometry(1, 1, 1, 14);
const coneGeo = new THREE.ConeGeometry(1, 1, 14);
const poleGeo = new THREE.CylinderGeometry(0.75, 1, 1, 8);
const discGeo = new THREE.CircleGeometry(1, 12);
const sphereGeo = new THREE.SphereGeometry(1, 8, 6);

function building(g: GeoBuilder, r: () => number, cx: number, cz: number, w: number, d: number, o: BOpts) {
  const { style, tint, streets } = o;
  const key = "f" + style;
  const floorH = FACADE_H / 8;
  const base = 5.4;
  const trimCols = [hex(0x7f8a96), hex(0xb7a793), hex(0xcdc8bb), hex(0xd3c4a6)];
  const trim = trimCols[style].clone();

  // ground floor
  const shopOff = Math.floor(r() * 4) / 4;
  for (let side = 0 as Side; side < 4; side++) {
    const s = sideInfo(cx, cz, w, d, side);
    wallQuad(g, "store", s, 0, s.len, CURB_H, base - 0.4, 0, [shopOff, 0, shopOff + s.len / 24, 1]);
    if (streets[side]) {
      // structural piers
      for (let a = 0; a <= s.len + 0.1; a += 6) wallBox(g, "concrete", s, Math.min(a, s.len - 0.01), base / 2, 0.08, 0.45, base - 0.3, 0.36, hex(0x3a3633));
      // awnings
      for (let a = 0.4; a + 5.2 < s.len; a += 6) {
        if (r() < 0.3) {
          const col = hex([0x7c1d22, 0x12423a, 0x1d2d55, 0x8a5a14, 0x2b2b2e][Math.floor(r() * 5)]);
          const p = (aa: number, out: number, y: number): [number, number, number] => [
            s.x + s.tx * aa + s.nx * out, y, s.z + s.tz * aa + s.nz * out,
          ];
          g.quad("paint", p(a, 1.35, 3.25), p(a + 5.2, 1.35, 3.25), p(a + 5.2, 0.05, 4.05), p(a, 0.05, 4.05), [0, 0, 1, 1], col);
          g.quad("paint", p(a, 1.35, 2.95), p(a + 5.2, 1.35, 2.95), p(a + 5.2, 1.35, 3.25), p(a, 1.35, 3.25), [0, 0, 1, 1], col);
          g.quad("paint", p(a, 0.05, 4.04), p(a + 5.2, 0.05, 4.04), p(a + 5.2, 1.35, 3.24), p(a, 1.35, 3.24), [0, 0, 1, 1], col);
        }
      }
    }
  }
  // cornice above shops
  g.box("concrete", cx, base - 0.2, cz, w + 0.9, 0.42, d + 0.9, trim);

  let tw = w, td = d;
  let y = base;
  const total = o.floors;
  const tiers = total > 22 ? 3 : total > 12 && r() < 0.6 ? 2 : 1;
  let left = total;
  for (let t = 0; t < tiers; t++) {
    const fl = t === tiers - 1 ? left : Math.max(3, Math.round(left * (0.45 + r() * 0.2)));
    left -= fl;
    const h = fl * floorH;
    const uo = Math.floor(r() * 8) / 8;
    const vo = Math.floor(r() * 8) / 8;
    for (let side = 0 as Side; side < 4; side++) {
      const s = sideInfo(cx, cz, tw, td, side);
      const u0 = uo + side * 0.375;
      wallQuad(g, key, s, 0, s.len, y, y + h, 0, [u0, vo, u0 + s.len / FACADE_W, vo + h / FACADE_H], tint);
      // relief
      if (style === 0) {
        for (let a = 0; a <= s.len + 0.01; a += 3) wallBox(g, "metal", s, a, y + h / 2, 0.14, 0.09, h, 0.28, hex(0x8b95a1));
      } else if (style === 2) {
        if (streets[side]) for (let f = 1; f < fl; f++) wallBox(g, "concrete", s, s.len / 2, y + f * floorH, 0.18, s.len + 0.2, 0.16, 0.42, trim);
      } else if (style === 3) {
        for (let a = 0; a <= s.len + 0.01; a += 6) wallBox(g, "concrete", s, a, y + h / 2, 0.12, 0.6, h, 0.28, trim);
        for (let f = 4; f < fl; f += 5) wallBox(g, "concrete", s, s.len / 2, y + f * floorH, 0.25, s.len + 0.6, 0.35, 0.55, trim);
      } else {
        for (let f = 3; f < fl; f += 4) wallBox(g, "concrete", s, s.len / 2, y + f * floorH, 0.12, s.len + 0.3, 0.2, 0.3, trim);
        // fire escapes
        if (t === 0 && streets[side] && r() < 0.45) {
          const a = 3 + r() * Math.max(0.1, s.len - 8);
          for (let f = 1; f < Math.min(fl, 8); f++) {
            wallBox(g, "metal", s, a + 1.5, y + f * floorH, 0.55, 3.2, 0.08, 1.1, hex(0x17191c));
            wallBox(g, "metal", s, a + 1.5, y + f * floorH + 0.95, 1.08, 3.2, 0.05, 0.05, hex(0x17191c));
            for (let k = 0; k <= 3.2; k += 0.8) wallBox(g, "metal", s, a - 0.1 + k, y + f * floorH + 0.48, 1.08, 0.05, 0.95, 0.05, hex(0x17191c));
          }
        }
      }
    }
    y += h;
    // parapet & roof
    g.quad("roof", [cx - tw / 2, y, cz + td / 2], [cx + tw / 2, y, cz + td / 2], [cx + tw / 2, y, cz - td / 2], [cx - tw / 2, y, cz - td / 2], [0, 0, tw / 8, td / 8]);
    for (let side = 0 as Side; side < 4; side++) {
      const s = sideInfo(cx, cz, tw, td, side);
      wallBox(g, "concrete", s, s.len / 2, y + 0.4, -0.05, s.len + 0.4, 0.8, 0.4, trim);
    }
    if (t < tiers - 1) {
      tw *= 0.72 + r() * 0.1;
      td *= 0.72 + r() * 0.1;
    }
  }

  // rooftop plant
  const nAC = 2 + Math.floor(r() * 4);
  for (let i = 0; i < nAC; i++) {
    const s = 1.4 + r() * 2.4;
    g.box("metal", cx + (r() - 0.5) * (tw - s - 1), y + s * 0.35, cz + (r() - 0.5) * (td - s - 1), s, s * 0.7, s * 0.9, hex(0x777c80));
  }
  if (style === 1 && r() < 0.6) {
    const wx = cx + (r() - 0.5) * tw * 0.4, wz = cz + (r() - 0.5) * td * 0.4;
    for (const [ox, oz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) g.box("metal", wx + ox * 1.1, y + 1.4, wz + oz * 1.1, 0.18, 2.8, 0.18, hex(0x222222));
    g.add("paint", cylGeo, trs(wx, y + 4.6, wz, 0, 0, 0, 1.8, 3.6, 1.8), hex(0x5a3a22));
    g.add("metal", coneGeo, trs(wx, y + 7.1, wz, 0, 0, 0, 2.0, 1.4, 2.0), hex(0x44403c));
  }
  if (total > 20 && r() < 0.7) {
    const h = 6 + r() * 14;
    g.add("metal", poleGeo, trs(cx, y + h / 2, cz, 0, 0, 0, 0.22, h, 0.22), hex(0x999999));
    g.add("beacon", sphereGeo, trs(cx, y + h, cz, 0, 0, 0, 0.3, 0.3, 0.3));
  }
  // glowing crown on some towers
  if (total > 24 && r() < 0.5) {
    const row = Math.floor(r() * 8);
    for (let side = 0 as Side; side < 4; side++) {
      const s = sideInfo(cx, cz, tw, td, side);
      wallQuad(g, "neon", s, 0.4, s.len - 0.4, y - 1.6, y - 1.25, 0.22, [0.1, 1 - row / 8 - 0.016, 0.4, 1 - row / 8 - 0.015], new THREE.Color(1, 1, 1));
    }
    // solid light band
    const col = hex([0x19e3ff, 0xff2a8a, 0xffb11a, 0x8a5cff][Math.floor(r() * 4)]);
    for (let side = 0 as Side; side < 4; side++) {
      const s = sideInfo(cx, cz, tw, td, side);
      wallBox(g, "lampGlow", s, s.len / 2, y - 0.25, 0.2, s.len, 0.22, 0.1, col);
    }
  }

  // signage
  for (let side = 0 as Side; side < 4; side++) {
    if (!streets[side]) continue;
    const s = sideInfo(cx, cz, w, d, side);
    // horizontal neon signs
    for (let a = 1; a + 7 < s.len; a += 9 + r() * 5) {
      if (r() < 0.76) {
        const idx = Math.floor(r() * 16);
        const col = idx % 2, row = Math.floor(idx / 2);
        const len = 5 + r() * 1.6;
        const y0 = 5.7 + (r() < 0.25 ? 3.5 : 0);
        wallBox(g, "metal", s, a + len / 2, y0 + len / 8, 0.28, len + 0.1, len / 4 + 0.1, 0.16, hex(0x0c0c10));
        wallQuad(g, "neon", s, a, a + len, y0, y0 + len / 4, 0.37, [col * 0.5, 1 - (row + 1) / 8, col * 0.5 + 0.5, 1 - row / 8]);
      }
    }
    // vertical blade signs, readable from along the street
    if (r() < 0.72) {
      const a = 2 + r() * (s.len - 4);
      const idx = Math.floor(r() * 8);
      const h = 6.4, wd = 1.6;
      const y0 = 6.5 + r() * 3;
      wallBox(g, "metal", s, a, y0 + h / 2, 0.15 + wd / 2, 0.24, h + 0.15, wd + 0.1, hex(0x0c0c10));
      const p = (along: number, out: number, yy: number): [number, number, number] => [
        s.x + s.tx * along + s.nx * out, yy, s.z + s.tz * along + s.nz * out,
      ];
      const uv: [number, number, number, number] = [idx / 8, 0, (idx + 1) / 8, 1];
      // two faces
      g.quad("blade", p(a + 0.14, 0.15 + wd, y0), p(a + 0.14, 0.15, y0), p(a + 0.14, 0.15, y0 + h), p(a + 0.14, 0.15 + wd, y0 + h), uv);
      g.quad("blade", p(a - 0.14, 0.15, y0), p(a - 0.14, 0.15 + wd, y0), p(a - 0.14, 0.15 + wd, y0 + h), p(a - 0.14, 0.15, y0 + h), uv);
    }
    // billboard
    if (total > 8 && s.len > 16 && r() < 0.28) {
      const idx = Math.floor(r() * 4);
      const bw = 13, bh = 6.5;
      const a = (s.len - bw) / 2;
      const y0 = 10 + r() * 8;
      const col = idx % 2, row = Math.floor(idx / 2);
      wallBox(g, "metal", s, a + bw / 2, y0 + bh / 2, 0.35, bw + 0.5, bh + 0.5, 0.3, hex(0x15161a));
      wallQuad(g, "billboard", s, a, a + bw, y0, y0 + bh, 0.52, [col * 0.5, 0.5 - row * 0.5, col * 0.5 + 0.5, 1 - row * 0.5]);
    }
  }
}

// ------------------------------------------------------------------ street props
function tree(g: GeoBuilder, r: () => number, x: number, z: number, scale = 1) {
  const h = (2.6 + r() * 1.2) * scale;
  g.add("paint", poleGeo, trs(x, h / 2 + CURB_H, z, (r() - 0.5) * 0.06, 0, (r() - 0.5) * 0.06, 0.18 * scale, h, 0.18 * scale), hex(0x3b2a1c));
  const cy = h + 1.2 * scale;
  const quad = new THREE.PlaneGeometry(1, 1);
  const tint = new THREE.Color().setHSL(0.22 + r() * 0.08, 0.25, 0.62 + r() * 0.2);
  for (let i = 0; i < 24; i++) {
    const a = r() * 6.28;
    const rad = Math.sqrt(r()) * 1.6 * scale;
    const oy = (r() - 0.45) * 2.3 * scale;
    const s = (1.4 + r() * 0.9) * scale;
    const m = trs(x + Math.cos(a) * rad, cy + oy, z + Math.sin(a) * rad, (r() - 0.5) * 1.8, r() * 6.28, (r() - 0.5) * 1.2, s, s, s);
    const q = quad.clone().applyMatrix4(m);
    // bend normals outwards from the crown centre for volumetric-looking shading
    const p = q.attributes.position, n = q.attributes.normal;
    for (let v = 0; v < p.count; v++) {
      const nv = new THREE.Vector3(p.getX(v) - x, p.getY(v) - cy + 0.8, p.getZ(v) - z).normalize();
      n.setXYZ(v, nv.x, nv.y, nv.z);
    }
    g.add("leaf", q, undefined, tint);
    q.dispose();
  }
  quad.dispose();
  g.box("metal", x, CURB_H + 0.015, z, 1.5, 0.03, 1.5, hex(0x1b1917));
}

function lamp(g: GeoBuilder, x: number, z: number, dx: number, dz: number) {
  const dark = hex(0x23272c);
  g.add("metal", poleGeo, trs(x, 3.4, z, 0, 0, 0, 0.14, 6.8, 0.14), dark);
  g.add("metal", cylGeo, trs(x, 0.4, z, 0, 0, 0, 0.24, 0.55, 0.24), dark);
  const ax = x + dx * LAMP_ARM, az = z + dz * LAMP_ARM;
  g.box("metal", (x + ax) / 2, 6.75, (z + az) / 2, dx ? LAMP_ARM : 0.1, 0.1, dz ? LAMP_ARM : 0.1, dark);
  g.box("metal", ax, 6.72, az, dx ? 0.75 : 0.42, 0.2, dz ? 0.75 : 0.42, dark);
  g.quad("lampGlow", [ax - 0.24, 6.61, az - 0.18], [ax + 0.24, 6.61, az - 0.18], [ax + 0.24, 6.61, az + 0.18], [ax - 0.24, 6.61, az + 0.18], [0, 0, 1, 1]);
  g.box("lampGlow", ax, 6.6, az, dx ? 0.55 : 0.3, 0.06, dz ? 0.55 : 0.3);
}

/** Signal mast at (x,z). arm = direction of the mast arm, face = direction lamps face. axis 0 = NS traffic */
function trafficLight(g: GeoBuilder, x: number, z: number, arm: [number, number], face: [number, number], axis: number) {
  const dark = hex(0x2a2d30);
  g.add("metal", poleGeo, trs(x, 3.3, z, 0, 0, 0, 0.17, 6.6, 0.17), dark);
  const len = 7.6;
  g.box("metal", x + (arm[0] * len) / 2, 6.35, z + (arm[1] * len) / 2, arm[0] ? len : 0.14, 0.14, arm[1] ? len : 0.14, dark);
  const ry = Math.atan2(face[0], face[1]);
  const head = (hx: number, hy: number, hz: number) => {
    g.box("metal", hx, hy, hz, face[0] ? 0.32 : 0.44, 1.18, face[0] ? 0.44 : 0.32, hex(0x14150f));
    for (let i = 0; i < 3; i++) {
      const yy = hy + 0.36 - i * 0.36;
      g.add("sig" + (axis * 3 + i), discGeo, trs(hx + face[0] * 0.175, yy, hz + face[1] * 0.175, 0, ry, 0, 0.13, 0.13, 0.13));
      g.box("metal", hx + face[0] * 0.25, yy + 0.16, hz + face[1] * 0.25, face[0] ? 0.18 : 0.3, 0.03, face[0] ? 0.3 : 0.18, dark);
    }
  };
  head(x + arm[0] * 3.6, 5.85, z + arm[1] * 3.6);
  head(x + arm[0] * 7.2, 5.85, z + arm[1] * 7.2);
  head(x + face[0] * 0.28, 3.8, z + face[1] * 0.28);
}

function hydrant(g: GeoBuilder, x: number, z: number) {
  const red = hex(0xb3220f);
  g.add("paint", cylGeo, trs(x, 0.46, z, 0, 0, 0, 0.17, 0.6, 0.17), red);
  g.add("paint", sphereGeo, trs(x, 0.78, z, 0, 0, 0, 0.17, 0.13, 0.17), red);
  g.box("paint", x, 0.55, z, 0.52, 0.13, 0.13, red);
}

function bench(g: GeoBuilder, x: number, z: number, along: boolean) {
  const wood = hex(0x6b4525);
  g.box("paint", x, 0.62, z, along ? 2.2 : 0.55, 0.08, along ? 0.55 : 2.2, wood);
  g.box("paint", x + (along ? 0 : 0.26), 0.98, z + (along ? 0.26 : 0), along ? 2.2 : 0.07, 0.4, along ? 0.07 : 2.2, wood);
  for (const k of [-0.9, 0.9]) g.box("metal", x + (along ? k : 0), 0.4, z + (along ? 0 : k), 0.1, 0.46, 0.4, hex(0x222222));
}

// ------------------------------------------------------------------ block
function buildBlock(i: number, j: number): Map<string, THREE.BufferGeometry> {
  const g = new GeoBuilder();
  const r = mulberry32(1000 + i * 131 + j * 977);

  // curb
  const curbCol = hex(0x9a958c);
  const L = SW_OUT * 2;
  for (let a = -SW_OUT + 1; a < SW_OUT; a += 2) {
    const w = 1.96;
    const clipped = Math.min(w, SW_OUT - (a - 1));
    g.box("concrete", a, CURB_H / 2, SW_OUT - 0.14, clipped, CURB_H + 0.02, 0.3, curbCol);
    g.box("concrete", a, CURB_H / 2, -SW_OUT + 0.14, clipped, CURB_H + 0.02, 0.3, curbCol);
    g.box("concrete", SW_OUT - 0.14, CURB_H / 2, a, 0.3, CURB_H + 0.02, clipped, curbCol);
    g.box("concrete", -SW_OUT + 0.14, CURB_H / 2, a, 0.3, CURB_H + 0.02, clipped, curbCol);
  }
  void L;

  // lot floor
  const isPark = (i * 3 + j * 5) % 11 === 4;
  g.quad(isPark ? "grass" : "concrete", [-LOT_HALF, CURB_H, LOT_HALF], [LOT_HALF, CURB_H, LOT_HALF], [LOT_HALF, CURB_H, -LOT_HALF], [-LOT_HALF, CURB_H, -LOT_HALF], [0, 0, 16, 16], isPark ? hex(0xffffff) : hex(0x57534e));

  const tint = () => new THREE.Color().setHSL(r(), 0.12 * r(), 0.72 + r() * 0.28);
  // distance of this block from the "downtown" core of the repeating tile
  const downtown = 1 - Math.min(1, Math.hypot(i - 3, j - 3) / 4);

  if (isPark) {
    for (let k = 0; k < 44; k++) {
      const x = (r() - 0.5) * 60, z = (r() - 0.5) * 60;
      if (Math.abs(x) < 5 || Math.abs(z) < 5) continue;
      tree(g, r, x, z, 0.9 + r() * 0.7);
    }
    g.box("concrete", 0, CURB_H + 0.02, 0, 6, 0.04, 68, hex(0x8d867a));
    g.box("concrete", 0, CURB_H + 0.03, 0, 68, 0.04, 6, hex(0x8d867a));
    g.add("concrete", cylGeo, trs(0, 0.55, 0, 0, 0, 0, 5, 0.8, 5), hex(0xb5ada0));
    g.add("metal", cylGeo, trs(0, 1.6, 0, 0, 0, 0, 0.5, 2.6, 0.5), hex(0xc8c8c8));
    g.add("metal", cylGeo, trs(0, 2.8, 0, 0, 0, 0, 2, 0.2, 2), hex(0xc8c8c8));
    // hedge
    for (const s of [-1, 1]) {
      for (const t of [-1, 1]) {
        g.box("grass", t * 19, 0.65, s * (LOT_HALF - 0.5), 28, 1.0, 0.9);
        g.box("grass", s * (LOT_HALF - 0.5), 0.65, t * 19, 0.9, 1.0, 28);
      }
    }
    for (const k of [-18, -8, 8, 18]) {
      bench(g, k, 4, true);
      bench(g, 4, k, false);
    }
  } else {
    const roll = r();
    if (roll < 0.2) {
      // signature tower on a podium
      building(g, r, 0, 0, 64, 64, { style: r() < 0.5 ? 3 : 2, floors: 3, tint: tint(), streets: [true, true, true, true] });
      const h = Math.round(24 + r() * 22 + downtown * 14);
      const w = 30 + r() * 8;
      // tower shaft sits above the podium
      const sub = new GeoBuilder();
      building(sub, r, 0, 0, w, w, { style: 0, floors: h, tint: tint(), streets: [false, false, false, false] });
      for (const [key, geo] of sub.build()) {
        g.add(key, geo, trs(0, 16, 0), new THREE.Color(1, 1, 1));
        geo.dispose();
      }
    } else if (roll < 0.72) {
      // 2 x 2 lots
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const style = Math.floor(r() * 4);
          const tall = r() < 0.2 + downtown * 0.35;
          const floors = Math.round(tall ? 14 + r() * 22 + downtown * 8 : 4 + r() * 8);
          const w = 30 + r() * 2.5, d = 30 + r() * 2.5;
          building(g, r, sx * (LOT_HALF - w / 2), sz * (LOT_HALF - d / 2), w, d, {
            style, floors, tint: tint(),
            streets: [sz > 0, sx > 0, sz < 0, sx < 0],
          });
        }
      }
    } else {
      // row of narrower walk-ups on both long sides
      for (const sz of [-1, 1]) {
        let x = -LOT_HALF;
        while (x < LOT_HALF - 8) {
          let w = 14 + r() * 10;
          if (LOT_HALF - x - w < 12) w = LOT_HALF - x;
          const d = 30 + r() * 2;
          building(g, r, x + w / 2, sz * (LOT_HALF - d / 2), w - 0.3, d, {
            style: r() < 0.55 ? 1 : 3, floors: Math.round(3 + r() * 7 + (r() < 0.12 ? 10 : 0)), tint: tint(),
            streets: [sz > 0, x + w >= LOT_HALF - 0.1, sz < 0, x <= -LOT_HALF + 0.1],
          });
          x += w;
        }
      }
    }
  }

  // street lamps
  const edge = HB - LAMP_OFFSET;
  for (const at of LAMP_ALONG) {
    const p = at - HB;
    lamp(g, -edge, p, -1, 0);
    lamp(g, edge, p, 1, 0);
    lamp(g, p, -edge, 0, -1);
    lamp(g, p, edge, 0, 1);
  }
  // trees and furniture between lamps
  for (const p of [-30, -12, 12, 30]) {
    const e = HB - ROAD_HALF - 1.4;
    if (r() < 0.55) tree(g, r, -e, p + (r() - 0.5) * 3, 0.85);
    if (r() < 0.55) tree(g, r, e, p + (r() - 0.5) * 3, 0.85);
    if (r() < 0.55) tree(g, r, p + (r() - 0.5) * 3, -e, 0.85);
    if (r() < 0.55) tree(g, r, p + (r() - 0.5) * 3, e, 0.85);
  }
  const fe = SW_OUT - 0.8;
  hydrant(g, -fe, -6 + r() * 4);
  hydrant(g, 8 + r() * 4, fe);
  bench(g, -LOT_HALF - 1, 5, false);
  bench(g, 6, -LOT_HALF - 1, true);
  for (const [x, z] of [[fe, 18], [-18, -fe], [-fe, 20], [19, fe]]) {
    g.add("paint", cylGeo, trs(x, 0.66, z, 0, 0, 0, 0.32, 1.0, 0.32), hex(0x1f3b2d));
    g.add("metal", cylGeo, trs(x, 1.18, z, 0, 0, 0, 0.35, 0.06, 0.35), hex(0x777777));
  }
  // bollards at the corners
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      for (let k = 2; k <= 5; k++) {
        g.add("metal", cylGeo, trs(sx * (SW_OUT - 0.7), 0.5, sz * (SW_OUT - k * 1.1), 0, 0, 0, 0.09, 0.75, 0.09), hex(0x33363a));
        g.add("metal", cylGeo, trs(sx * (SW_OUT - k * 1.1), 0.5, sz * (SW_OUT - 0.7), 0, 0, 0, 0.09, 0.75, 0.09), hex(0x33363a));
      }
    }
  }

  // traffic signals, one per corner (see lane conventions in traffic.ts)
  const c = HB - ROAD_HALF - 0.6;
  trafficLight(g, -c, -c, [0, -1], [-1, 0], 1); // +x traffic
  trafficLight(g, c, -c, [1, 0], [0, -1], 0); // +z traffic
  trafficLight(g, c, c, [0, 1], [1, 0], 1); // -x traffic
  trafficLight(g, -c, c, [-1, 0], [0, 1], 0); // -z traffic

  // fold look-alike materials together to keep the draw call count down
  const merge = (from: string, to: string, tint: (c: THREE.Color) => [number, number, number]) => {
    const src = g.buckets.get(from);
    if (!src) return;
    let dst = g.buckets.get(to);
    if (!dst) g.buckets.set(to, (dst = { pos: [], nor: [], uv: [], col: [] }));
    for (let k = 0; k < src.col.length; k += 3) {
      const [cr, cg, cb] = tint(new THREE.Color(src.col[k], src.col[k + 1], src.col[k + 2]));
      dst.col.push(cr, cg, cb);
    }
    for (const v of src.pos) dst.pos.push(v);
    for (const v of src.nor) dst.nor.push(v);
    for (const v of src.uv) dst.uv.push(v);
    g.buckets.delete(from);
  };
  const mul = (hexColor: number) => (c: THREE.Color): [number, number, number] => {
    c.multiply(new THREE.Color(hexColor));
    return [c.r, c.g, c.b];
  };
  merge("roof", "concrete", mul(0x55524e));
  merge("grass", "concrete", mul(0x2f4a1e));
  // signal lamps and aircraft beacons share one shader; the red channel selects the lamp
  for (let i = 0; i < 6; i++) merge("sig" + i, "signals", () => [i, 0, 0]);
  merge("beacon", "signals", () => [6, 0, 0]);

  return g.build();
}

function sidewalkRing(step: number) {
  const parts: THREE.PlaneGeometry[] = [];
  const add = (w: number, d: number, x: number, z: number) => {
    const p = new THREE.PlaneGeometry(w, d, Math.ceil(w / step), Math.ceil(d / step));
    p.rotateX(-Math.PI / 2);
    p.translate(x, CURB_H + 0.005, z);
    const pos = p.attributes.position, uv = p.attributes.uv;
    for (let k = 0; k < pos.count; k++) uv.setXY(k, pos.getX(k) / 4, -pos.getZ(k) / 4);
    parts.push(p);
  };
  const t = SW_OUT - 0.28 - LOT_HALF;
  const mid = LOT_HALF + t / 2;
  const full = (SW_OUT - 0.28) * 2;
  add(full, t, 0, -mid);
  add(full, t, 0, mid);
  add(t, LOT_HALF * 2, -mid, 0);
  add(t, LOT_HALF * 2, mid, 0);
  const g = new GeoBuilder();
  for (const p of parts) {
    g.add("s", p);
    p.dispose();
  }
  return g.build().get("s")!;
}

interface Block {
  i: number;
  j: number;
  group: THREE.Group;
  walk: THREE.Mesh;
}

export class City {
  group = new THREE.Group();
  blocks: Block[] = [];
  private walkHi!: THREE.BufferGeometry;
  private walkLo!: THREE.BufferGeometry;

  constructor(public materials: CityMaterials, private detail: number) {}

  async build(progress: (f: number) => Promise<void>) {
    this.walkHi = sidewalkRing(this.detail);
    this.walkLo = sidewalkRing(4);
    for (let i = 0; i < GRID_N; i++) {
      for (let j = 0; j < GRID_N; j++) {
        const geos = buildBlock(i, j);
        const group = new THREE.Group();
        for (const [key, geo] of geos) {
          const mesh = new THREE.Mesh(geo, this.materials.mats[key]);
          const glow = key === "neon" || key === "blade" || key === "billboard" || key === "lampGlow" || key === "signals";
          mesh.castShadow = !glow;
          mesh.receiveShadow = !glow;
          if (key === "leaf") {
            mesh.customDepthMaterial = new THREE.MeshDepthMaterial({
              depthPacking: THREE.RGBADepthPacking,
              map: (this.materials.mats.leaf as THREE.MeshStandardMaterial).map,
              alphaTest: 0.45,
            });
          }
          mesh.matrixAutoUpdate = false;
          group.add(mesh);
        }
        const walk = new THREE.Mesh(this.walkLo, this.materials.sidewalk);
        walk.receiveShadow = true;
        walk.layers.set(LAYER_NO_REFLECT);
        walk.matrixAutoUpdate = false;
        group.add(walk);
        group.matrixAutoUpdate = false;
        this.group.add(group);
        this.blocks.push({ i, j, group, walk });
      }
      await progress((i + 1) / GRID_N);
    }
  }

  /** Wraps the finite set of blocks around the player so the city never ends. */
  update(px: number, pz: number) {
    const span = GRID_N * BLOCK;
    for (const b of this.blocks) {
      let x = (b.i + 0.5) * BLOCK;
      let z = (b.j + 0.5) * BLOCK;
      x += span * Math.round((px - x) / span);
      z += span * Math.round((pz - z) / span);
      if (b.group.position.x !== x || b.group.position.z !== z) {
        b.group.position.set(x, 0, z);
        b.group.updateMatrix();
        b.group.updateMatrixWorld(true);
      }
      const near = Math.abs(px - x) < HB + 22 && Math.abs(pz - z) < HB + 22;
      const want = near ? this.walkHi : this.walkLo;
      if (b.walk.geometry !== want) b.walk.geometry = want;
    }
  }
}
