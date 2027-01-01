import * as THREE from "three";
import { GeoBuilder, hex, trs } from "./geo";

export interface VehicleType {
  name: string;
  len: number;
  width: number;
  height: number;
  mass: number;
  weight: number; // spawn weight
  colors: number[];
  parts: Map<string, THREE.BufferGeometry>;
}

type P = [number, number]; // z, y

const COMMON = [0xf2f2f0, 0x101114, 0x8c9096, 0xbfc3c8, 0x8e1016, 0x10336b, 0x2f3b33, 0x4a4d52, 0xe8e2d0, 0x0d5c63];

/** Extrude a side profile (z,y) across the car width with bevelled hard-surface edges. */
function extrude(shape: THREE.Shape, width: number, bevel: number, taper?: { y0: number; y1: number; k: number }) {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: width - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2, curveSegments: 8,
  });
  g.rotateY(-Math.PI / 2);
  g.translate((width - bevel * 2) / 2, 0, 0);
  if (taper) {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const t = THREE.MathUtils.clamp((p.getY(i) - taper.y0) / (taper.y1 - taper.y0), 0, 1);
      p.setX(i, p.getX(i) * (1 - taper.k * t));
    }
    g.computeVertexNormals();
  }
  return g;
}

const poly = (pts: P[]) => {
  const s = new THREE.Shape();
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
  return s;
};

/** Lower body with wheel arches. `top` runs from the nose back to the tail. */
function hull(len: number, sill: number, axles: number[], r: number, top: P[]) {
  const s = new THREE.Shape();
  const h = len / 2;
  s.moveTo(-h, sill);
  for (const a of [...axles].sort((x, y) => x - y)) {
    const R = r + 0.07;
    const dx = Math.sqrt(Math.max(0, R * R - (sill - r) * (sill - r)));
    s.lineTo(a - dx, sill);
    const a0 = Math.atan2(sill - r, -dx), a1 = Math.atan2(sill - r, dx);
    s.absarc(a, r, R, a0, a1, true);
  }
  s.lineTo(h, sill);
  for (const p of top) s.lineTo(p[0], p[1]);
  return s;
}

function wheels(g: GeoBuilder, axles: number[], halfW: number, r: number) {
  const tyre = new THREE.CylinderGeometry(r, r, 0.26, 20);
  const rimRing = new THREE.CylinderGeometry(r * 0.66, r * 0.66, 0.04, 16);
  const hub = new THREE.CylinderGeometry(r * 0.18, r * 0.22, 0.05, 8);
  const spoke = new THREE.BoxGeometry(0.02, r * 1.2, r * 0.13);
  for (const z of axles) {
    for (const s of [-1, 1]) {
      const x = s * (halfW - 0.16);
      g.add("dark", tyre, trs(x, r, z, 0, 0, Math.PI / 2), hex(0x0b0b0c));
      g.add("dark", rimRing, trs(x + s * 0.115, r, z, 0, 0, Math.PI / 2), hex(0x26282b));
      for (let k = 0; k < 3; k++) g.add("rim", spoke, trs(x + s * 0.14, r, z, (k / 3) * Math.PI, 0, 0));
      g.add("rim", hub, trs(x + s * 0.15, r, z, 0, 0, Math.PI / 2));
    }
  }
  tyre.dispose();
  rimRing.dispose();
  hub.dispose();
  spoke.dispose();
}

function lights(g: GeoBuilder, len: number, halfW: number, yF: number, yR: number, w = 0.42) {
  for (const s of [-1, 1]) {
    g.box("head", s * (halfW - w / 2 - 0.1), yF, len / 2 - 0.02, w, 0.11, 0.07);
    g.box("tail", s * (halfW - w / 2 - 0.08), yR, -len / 2 + 0.02, w, 0.12, 0.07);
  }
  g.box("dark", 0, yF - 0.08, len / 2 - 0.02, halfW * 0.8, 0.22, 0.05, hex(0x101214));
  g.box("plate", 0, yR - 0.2, -len / 2 - 0.005, 0.42, 0.12, 0.02, hex(0xe8e8e0));
}

function mirrors(g: GeoBuilder, halfW: number, y: number, z: number) {
  for (const s of [-1, 1]) g.box("paint", s * (halfW + 0.07), y, z, 0.16, 0.11, 0.15);
}

interface CarSpec {
  len: number;
  width: number;
  sill: number;
  r: number;
  axle: number;
  top: P[];
  cabin: P[];
  roof: [number, number, number]; // z0, z1, y
  pillars: number[];
  beltY: number;
}

function car(spec: CarSpec, extra?: (g: GeoBuilder) => void) {
  const g = new GeoBuilder();
  const { len, width, sill, r, axle } = spec;
  const hw = width / 2;
  const body = extrude(hull(len, sill, [-axle, axle], r, spec.top), width, 0.09);
  g.add("paint", body);
  body.dispose();
  const roofY = spec.roof[2];
  const taper = { y0: spec.beltY, y1: roofY, k: 0.13 };
  const cab = extrude(poly(spec.cabin), width - 0.14, 0.05, taper);
  g.add("glass", cab);
  cab.dispose();
  const roof = extrude(poly([[spec.roof[0], roofY - 0.04], [spec.roof[1], roofY - 0.04], [spec.roof[1] + 0.06, roofY + 0.035], [spec.roof[0] - 0.08, roofY + 0.035]]), (width - 0.14) * (1 - taper.k) + 0.02, 0.025);
  g.add("paint", roof);
  roof.dispose();
  for (const z of spec.pillars) {
    for (const s of [-1, 1]) {
      const h = roofY - spec.beltY;
      g.add("paint", new THREE.BoxGeometry(0.05, h + 0.02, 0.09), trs(s * ((width - 0.14) / 2) * (1 - taper.k / 2), spec.beltY + h / 2, z, 0, 0, s * Math.atan(((width / 2) * taper.k) / h)));
    }
  }
  // sills, bumpers, shut lines
  g.box("dark", 0, sill + 0.05, 0, width + 0.02, 0.14, (axle - r - 0.08) * 2, hex(0x141517));
  g.box("dark", 0, sill + 0.08, len / 2 - 0.05, width - 0.16, 0.2, 0.14, hex(0x141517));
  g.box("dark", 0, sill + 0.08, -len / 2 + 0.05, width - 0.16, 0.2, 0.14, hex(0x141517));
  for (const z of spec.pillars) for (const s of [-1, 1]) g.box("dark", s * (hw + 0.002), (sill + spec.beltY) / 2 + 0.08, z, 0.004, spec.beltY - sill - 0.24, 0.012, hex(0x050505));
  wheels(g, [-axle, axle], hw, r);
  lights(g, len, hw, spec.beltY - 0.26, spec.beltY - 0.16);
  mirrors(g, hw, spec.beltY + 0.08, spec.cabin[0][0] - 0.12);
  extra?.(g);
  return g.build();
}

const SEDAN: CarSpec = {
  len: 4.6, width: 1.86, sill: 0.28, r: 0.34, axle: 1.42, beltY: 0.98,
  top: [[2.31, 0.62], [2.18, 0.8], [1.6, 0.9], [0.95, 0.99], [-1.5, 1.03], [-2.22, 0.99], [-2.31, 0.72]],
  cabin: [[1.05, 0.96], [0.3, 1.43], [-0.15, 1.48], [-0.85, 1.44], [-1.65, 0.99]],
  roof: [0.22, -0.88, 1.45],
  pillars: [-0.25],
};

export function createVehicleTypes(): VehicleType[] {
  const sedan = car(SEDAN);
  const taxi = car(SEDAN, (g) => {
    g.box("glow", 0, 1.59, -0.3, 0.7, 0.18, 0.26, new THREE.Color(5, 3.6, 0.8));
    for (const s of [-1, 1]) for (let k = 0; k < 14; k++) g.box("dark", s * 0.94, 0.7 + (k % 2) * 0.09, -0.8 + k * 0.11, 0.01, 0.09, 0.11, hex(0x0a0a0a));
  });
  const police = car(SEDAN, (g) => {
    g.box("dark", 0, 1.52, -0.3, 1.2, 0.05, 0.3, hex(0x111111));
    g.box("glow", -0.32, 1.6, -0.3, 0.5, 0.12, 0.24, new THREE.Color(9, 0.2, 0.2));
    g.box("glow", 0.32, 1.6, -0.3, 0.5, 0.12, 0.24, new THREE.Color(0.2, 0.6, 10));
    for (const s of [-1, 1]) g.box("dark", s * 0.935, 0.68, -0.15, 0.012, 0.44, 1.7, hex(0x0b0b0d));
  });
  const suv = car({
    len: 4.8, width: 1.98, sill: 0.36, r: 0.39, axle: 1.48, beltY: 1.12,
    top: [[2.4, 0.75], [2.28, 1.0], [1.2, 1.14], [-2.3, 1.18], [-2.4, 0.9]],
    cabin: [[1.15, 1.1], [0.55, 1.75], [-2.0, 1.78], [-2.32, 1.14]],
    roof: [0.5, -2.02, 1.77],
    pillars: [-0.1, -1.2],
  }, (g) => {
    for (const s of [-1, 1]) g.box("dark", s * 0.66, 1.86, -0.7, 0.05, 0.05, 2.2, hex(0x222222));
  });
  const hatch = car({
    len: 4.0, width: 1.8, sill: 0.28, r: 0.33, axle: 1.25, beltY: 0.98,
    top: [[2.02, 0.65], [1.85, 0.85], [0.9, 1.0], [-1.92, 1.05], [-2.01, 0.7]],
    cabin: [[0.98, 0.96], [0.2, 1.5], [-1.4, 1.5], [-1.93, 1.02]],
    roof: [0.14, -1.42, 1.5],
    pillars: [-0.35],
  });
  const coupe = car({
    len: 4.5, width: 1.94, sill: 0.22, r: 0.34, axle: 1.38, beltY: 0.86,
    top: [[2.27, 0.45], [2.05, 0.62], [0.9, 0.86], [-1.7, 0.94], [-2.25, 0.88], [-2.27, 0.55]],
    cabin: [[1.0, 0.83], [0.05, 1.22], [-0.6, 1.24], [-1.7, 0.91]],
    roof: [0.02, -0.65, 1.23],
    pillars: [-0.55],
  }, (g) => g.box("dark", 0, 1.03, -2.12, 1.75, 0.04, 0.28, hex(0x111111)));

  const vanG = car({
    len: 5.3, width: 2.04, sill: 0.34, r: 0.37, axle: 1.75, beltY: 1.3,
    top: [[2.66, 0.9], [2.45, 1.15], [1.85, 1.35], [-2.62, 1.35], [-2.66, 0.9]],
    cabin: [[1.9, 1.3], [1.25, 2.2], [0.35, 2.24], [0.35, 1.3]],
    roof: [1.2, 0.35, 2.22],
    pillars: [],
  }, (g) => {
    g.box("paint", 0, 1.82, -1.15, 1.94, 1.06, 2.98);
    for (let k = 0; k < 3; k++) for (const s of [-1, 1]) g.box("dark", s * 0.975, 1.85, -0.2 - k * 0.9, 0.012, 0.85, 0.02, hex(0x222222));
  });

  // city bus
  const bus = (() => {
    const g = new GeoBuilder();
    const L = 11, W = 2.55;
    const lower = extrude(hull(L, 0.38, [-3.5, 3.6], 0.5, [[5.5, 1.3], [-5.5, 1.3]]), W, 0.1);
    g.add("paint", lower);
    lower.dispose();
    g.box("glass", 0, 1.9, 0, W - 0.06, 1.2, L - 0.12);
    g.box("paint", 0, 2.82, 0, W, 0.66, L);
    for (let z = -5.45; z <= 5.5; z += 1.55) g.box("paint", 0, 1.9, Math.min(5.42, z), W, 1.22, 0.12);
    g.box("dark", 0, 3.28, -1.5, 1.8, 0.28, 4, hex(0x55585c));
    g.box("glow", 0, 2.75, L / 2 + 0.01, 1.7, 0.3, 0.02, new THREE.Color(3.2, 1.6, 0.2));
    g.box("glow", 1.285, 2.8, 0, 0.012, 0.07, L - 0.8, new THREE.Color(1.4, 1.6, 2.2));
    g.box("glow", -1.285, 2.8, 0, 0.012, 0.07, L - 0.8, new THREE.Color(1.4, 1.6, 2.2));
    wheels(g, [-3.5, 3.6], W / 2, 0.5);
    lights(g, L + 0.02, W / 2, 0.75, 0.9, 0.5);
    mirrors(g, W / 2 + 0.08, 2.1, 5.3);
    return g.build();
  })();

  // box truck
  const truck = (() => {
    const g = new GeoBuilder();
    const L = 7.6, W = 2.44;
    const cab = extrude(poly([[1.9, 0.6], [3.78, 0.6], [3.8, 1.6], [3.55, 2.55], [1.9, 2.6]]), 2.3, 0.1);
    g.add("paint", cab);
    cab.dispose();
    g.add("glass", new THREE.BoxGeometry(2.1, 0.78, 0.04), trs(0, 2.06, 3.69, -0.255));
    for (const s of [-1, 1]) g.box("glass", s * 1.155, 2.05, 2.85, 0.02, 0.7, 0.9);
    g.box("cargo", 0, 2.12, -1.0, W, 2.5, 5.6, hex(0xd9d9d6));
    for (let z = -3.7; z <= 1.7; z += 0.9) for (const s of [-1, 1]) g.box("cargo", s * (W / 2 + 0.01), 2.12, z, 0.03, 2.46, 0.07, hex(0xb9bab8));
    g.box("dark", 0, 0.75, -0.2, 1.2, 0.3, 7, hex(0x17181a));
    g.box("dark", 0, 0.72, 3.74, 2.34, 0.3, 0.16, hex(0x222326));
    wheels(g, [-2.7, -1.6, 2.75], 1.2, 0.48);
    lights(g, L + 0.04, 1.17, 0.95, 0.92, 0.36);
    mirrors(g, 1.2, 2.0, 3.45);
    return g.build();
  })();

  return [
    { name: "sedan", len: 4.6, width: 1.86, height: 1.5, mass: 1.5, weight: 26, colors: COMMON, parts: sedan },
    { name: "taxi", len: 4.6, width: 1.86, height: 1.6, mass: 1.5, weight: 18, colors: [0xf6b40e], parts: taxi },
    { name: "suv", len: 4.8, width: 1.98, height: 1.8, mass: 2.1, weight: 18, colors: COMMON, parts: suv },
    { name: "hatch", len: 4.0, width: 1.8, height: 1.5, mass: 1.2, weight: 13, colors: [...COMMON, 0xd9481c, 0x2a9d8f], parts: hatch },
    { name: "coupe", len: 4.5, width: 1.94, height: 1.25, mass: 1.5, weight: 7, colors: [0xc40b16, 0xffd000, 0x0a4cc4, 0x111111, 0xeeeeee], parts: coupe },
    { name: "van", len: 5.3, width: 2.04, height: 2.25, mass: 2.6, weight: 8, colors: [0xeeeeea, 0xeeeeea, 0x6a6e73, 0x1d3f6e], parts: vanG },
    { name: "police", len: 4.6, width: 1.86, height: 1.6, mass: 1.6, weight: 3, colors: [0xf1f3f5], parts: police },
    { name: "bus", len: 11, width: 2.55, height: 3.3, mass: 10, weight: 4, colors: [0x1c63b7, 0xb5231d, 0x117a65], parts: bus },
    { name: "truck", len: 7.6, width: 2.44, height: 3.4, mass: 7, weight: 5, colors: [0xeeeeee, 0x8e1016, 0x14365f, 0x2c6e49], parts: truck },
  ];
}
