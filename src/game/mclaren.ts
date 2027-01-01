import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { carbonTexture, contactShadow, discTexture, flakeNormal, meshTexture, plateTexture, treadHeight, wordmarkTexture } from "./textures";

type Station = number[];

/** Catmull-Rom through a station table keyed on column 0 (descending z). */
function sampleStations(table: Station[], z: number): number[] {
  const n = table.length;
  let i = 0;
  while (i < n - 2 && z < table[i + 1][0]) i++;
  const p1 = table[i], p2 = table[i + 1];
  const p0 = table[Math.max(0, i - 1)], p3 = table[Math.min(n - 1, i + 2)];
  const t = THREE.MathUtils.clamp((z - p1[0]) / (p2[0] - p1[0]), 0, 1);
  const t2 = t * t, t3 = t2 * t;
  return p1.map((_, k) => {
    const m1 = (p2[k] - p0[k]) * 0.5, m2 = (p3[k] - p1[k]) * 0.5;
    return (2 * t3 - 3 * t2 + 1) * p1[k] + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2[k] + (t3 - t2) * m2;
  });
}

// z, halfWidth, yBottom, yMid, yShoulder, yFender, yCentre
const BODY: Station[] = [
  [2.28, 0.5, 0.2, 0.25, 0.29, 0.31, 0.31],
  [2.18, 0.75, 0.15, 0.27, 0.37, 0.41, 0.37],
  [1.98, 0.9, 0.13, 0.34, 0.51, 0.58, 0.44],
  [1.65, 0.965, 0.13, 0.46, 0.7, 0.79, 0.53],
  [1.34, 0.98, 0.13, 0.52, 0.79, 0.87, 0.6],
  [0.9, 0.945, 0.13, 0.46, 0.74, 0.83, 0.68],
  [0.35, 0.875, 0.13, 0.4, 0.71, 0.77, 0.73],
  [-0.35, 0.9, 0.13, 0.44, 0.76, 0.83, 0.75],
  [-0.95, 0.975, 0.13, 0.52, 0.84, 0.92, 0.79],
  [-1.33, 0.995, 0.15, 0.58, 0.88, 0.965, 0.82],
  [-1.85, 0.97, 0.22, 0.58, 0.87, 0.945, 0.85],
  [-2.24, 0.9, 0.34, 0.58, 0.84, 0.9, 0.84],
];

// z, baseHalfWidth, baseY, topHalfWidth, topY
const CANOPY: Station[] = [
  [1.15, 0.56, 0.61, 0.5, 0.63],
  [0.8, 0.67, 0.66, 0.52, 0.88],
  [0.38, 0.72, 0.69, 0.49, 1.11],
  [-0.08, 0.72, 0.71, 0.46, 1.195],
  [-0.52, 0.68, 0.73, 0.41, 1.16],
  [-1.0, 0.54, 0.77, 0.31, 1.04],
  [-1.55, 0.34, 0.81, 0.17, 0.89],
];

const WHEELS = { fz: 1.34, rz: -1.33, fr: 0.345, rr: 0.36, fx: 0.83, rx: 0.815 };

type Rails = [number, number][];

function bodyRails(z: number): Rails {
  const [, w, yb, ym, ys, yf, yc] = sampleStations(BODY, z);
  const rails: Rails = [
    [0, yb],
    [w * 0.86, yb],
    [w * 0.975, yb + 0.07],
    [w, ym],
    [w * 0.952, ys],
    [w * 0.765, yf],
    [w * 0.53, yc + (yf - yc) * 0.18],
    [w * 0.3, yc],
    [0, yc + 0.012],
  ];
  // wheel arches
  let arch = 0;
  for (const [wz, wr] of [[WHEELS.fz, WHEELS.fr], [WHEELS.rz, WHEELS.rr]]) {
    const R = wr + 0.07;
    const d = z - wz;
    if (Math.abs(d) < R) arch = Math.max(arch, wr + Math.sqrt(R * R - d * d));
  }
  if (arch > 0) {
    let floor = arch;
    for (let k = 1; k <= 5; k++) {
      if (rails[k][1] < floor) rails[k][1] = floor;
      floor = rails[k][1] + (k >= 3 ? 0.012 : 0.004);
    }
  }
  return rails;
}

function canopyRails(z: number): Rails {
  const [, bw, by, tw, ty] = sampleStations(CANOPY, z);
  return [
    [bw, by - 0.06],
    [(bw + tw) * 0.5 + 0.04, by + (ty - by) * 0.56],
    [tw, ty - 0.035],
    [tw * 0.6, ty - 0.004],
    [0, ty + 0.012],
  ];
}

/** Evaluate a cross section at parameter u (rail index, fractional), smooth within [a,b]. */
function evalRails(r: Rails, u: number, strips: [number, number][]): [number, number] {
  let s = strips[strips.length - 1];
  for (const st of strips) {
    if (u <= st[1]) {
      s = st;
      break;
    }
  }
  const [a, b] = s;
  const i = Math.max(a, Math.min(b - 1, Math.floor(u)));
  const t = u - i;
  const p1 = r[i], p2 = r[i + 1];
  const p0 = i - 1 >= a ? r[i - 1] : [2 * p1[0] - p2[0], 2 * p1[1] - p2[1]];
  const p3 = i + 2 <= b ? r[i + 2] : [2 * p2[0] - p1[0], 2 * p2[1] - p1[1]];
  const t2 = t * t, t3 = t2 * t;
  const f = (k: 0 | 1) =>
    0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3);
  return [f(0), f(1)];
}

const BODY_STRIPS: [number, number][] = [[0, 1], [1, 2], [2, 4], [4, 6], [6, 8]];
const CANOPY_STRIPS: [number, number][] = [[0, 2], [2, 4]];

function gridGeometry(nu: number, nv: number, point: (i: number, j: number) => THREE.Vector3, flip: boolean) {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      const p = point(i, j);
      pos.push(p.x, p.y, p.z);
      uv.push(p.z * 0.8, (p.x + p.y) * 0.8);
    }
  }
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
      if (flip) idx.push(a, c, b, b, c, d);
      else idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const n = g.attributes.normal, p = g.attributes.position;
  for (let k = 0; k < p.count; k++) {
    if (Math.abs(p.getX(k)) < 1e-4) {
      const v = new THREE.Vector3(0, n.getY(k), n.getZ(k)).normalize();
      n.setXYZ(k, 0, v.y, v.z);
    }
  }
  return g;
}

function loft(
  rails: (z: number) => Rails, strips: [number, number][], strip: number,
  z0: number, z1: number, nz: number,
): THREE.BufferGeometry[] {
  const [a, b] = strips[strip];
  const nu = (b - a) * 6;
  return [1, -1].map((side) =>
    gridGeometry(
      nu,
      nz,
      (i, j) => {
        const z = z0 + ((z1 - z0) * j) / nz;
        const u = a + ((b - a) * i) / nu;
        const [x, y] = evalRails(rails(z), u, [[a, b]]);
        return new THREE.Vector3(x * side, y, z);
      },
      // z1 > z0, u runs bottom->top on +x
      side < 0,
    ),
  );
}

/** A panel conforming to a lofted surface: used for lights, intakes, vents and shut lines. */
function patch(
  rails: (z: number) => Rails, strips: [number, number][],
  z0: number, z1: number, u0: (t: number) => number, u1: (t: number) => number,
  lift: number, nz = 24, nu = 8,
) {
  const point = (side: number) => (i: number, j: number) => {
    const t = j / nz;
    const z = z0 + (z1 - z0) * t;
    const u = u0(t) + ((u1(t) - u0(t)) * i) / nu;
    const [x, y] = evalRails(rails(z), u, strips);
    const [xa, ya] = evalRails(rails(z), Math.max(0, u - 0.08), strips);
    const [xb, yb] = evalRails(rails(z), Math.min(strips[strips.length - 1][1], u + 0.08), strips);
    const tx = xb - xa, ty = yb - ya;
    const l = Math.hypot(tx, ty) || 1;
    // outward normal of the cross section
    const nx = ty / l, ny = -tx / l;
    return new THREE.Vector3((x + nx * lift) * side, y + ny * lift, z);
  };
  const flipped = z1 < z0;
  return [1, -1].map((side) => gridGeometry(nu, nz, point(side), side < 0 !== flipped));
}

function cap(rails: Rails, z: number, facing: 1 | -1) {
  const pts: THREE.Vector3[] = [];
  for (let u = 0; u <= 8.001; u += 0.25) {
    const [x, y] = evalRails(rails, Math.min(8, u), BODY_STRIPS);
    pts.push(new THREE.Vector3(x, y, z));
  }
  for (let i = pts.length - 2; i > 0; i--) pts.push(new THREE.Vector3(-pts[i].x, pts[i].y, z));
  const c = new THREE.Vector3(0, (rails[0][1] + rails[8][1]) / 2, z);
  const pos: number[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const tri = facing > 0 ? [c, a, b] : [c, b, a];
    for (const p of tri) pos.push(p.x, p.y, p.z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  const uv: number[] = [];
  for (let i = 0; i < pos.length; i += 3) uv.push(pos[i] * 0.6, pos[i + 1] * 0.6);
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

/** Collapse the many hard surface panels into one draw call per material. */
function mergeByMaterial(group: THREE.Object3D) {
  for (const child of group.children) if (!(child as THREE.Mesh).isMesh) mergeByMaterial(child);
  const sets = new Map<THREE.Material, THREE.Mesh[]>();
  for (const child of group.children) {
    const m = child as THREE.Mesh;
    if (!m.isMesh || m.renderOrder !== 0) continue;
    const mat = m.material as THREE.Material;
    if (!sets.has(mat)) sets.set(mat, []);
    sets.get(mat)!.push(m);
  }
  for (const [mat, meshes] of sets) {
    if (meshes.length < 2) continue;
    const geos = meshes.map((m) => {
      m.updateMatrix();
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      g.applyMatrix4(m.matrix);
      g.clearGroups();
      return g;
    });
    const merged = mergeGeometries(geos);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = mesh.receiveShadow = true;
    for (const m of meshes) {
      group.remove(m);
      m.geometry.dispose();
    }
    for (const g of geos) g.dispose();
    group.add(mesh);
  }
}

export class McLaren {
  root = new THREE.Group();
  body = new THREE.Group();
  paint: THREE.MeshPhysicalMaterial;
  envMaterials: { m: THREE.MeshStandardMaterial; k: number }[] = [];
  private carbon: THREE.MeshPhysicalMaterial;
  private gloss: THREE.MeshPhysicalMaterial;
  private glass: THREE.MeshPhysicalMaterial;
  private led = new THREE.MeshBasicMaterial({ color: 0xffffff });
  private tail = new THREE.MeshBasicMaterial({ color: 0xff0000 });
  private tire: THREE.MeshStandardMaterial;
  private wheels: { steer: THREE.Group; spin: THREE.Group; front: boolean; dir: number; radius: number }[] = [];
  headlights: THREE.SpotLight[] = [];
  fill = new THREE.PointLight(0xffc4a0, 0, 11, 1.7);
  exhaust = [new THREE.Vector3(-0.17, 0.69, -2.34), new THREE.Vector3(0.17, 0.69, -2.34)];
  private spinAngle = 0;

  constructor() {
    const flake = flakeNormal();
    this.paint = new THREE.MeshPhysicalMaterial({
      color: 0xff6a00, metalness: 0.55, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.025,
      normalMap: flake, normalScale: new THREE.Vector2(0.13, 0.13),
    });
    this.carbon = new THREE.MeshPhysicalMaterial({ map: carbonTexture(), roughness: 0.42, metalness: 0.4, clearcoat: 0.7, clearcoatRoughness: 0.08 });
    this.gloss = new THREE.MeshPhysicalMaterial({ color: 0x08090b, roughness: 0.22, metalness: 0.4, clearcoat: 1, clearcoatRoughness: 0.03 });
    this.glass = new THREE.MeshPhysicalMaterial({ color: 0x0b1219, roughness: 0.03, metalness: 0.85, clearcoat: 1, clearcoatRoughness: 0.02 });
    const matte = new THREE.MeshStandardMaterial({ color: 0x050506, roughness: 0.75, metalness: 0.2 });
    const chrome = new THREE.MeshStandardMaterial({ color: 0xcfd3d8, roughness: 0.14, metalness: 1 });
    const titanium = new THREE.MeshStandardMaterial({ color: 0x6e665e, roughness: 0.32, metalness: 1, side: THREE.DoubleSide });
    const rim = new THREE.MeshStandardMaterial({ color: 0x34373d, roughness: 0.27, metalness: 0.95 });
    const disc = new THREE.MeshStandardMaterial({ map: discTexture(), roughness: 0.4, metalness: 0.8 });
    const caliper = new THREE.MeshPhysicalMaterial({ color: 0xff7a00, roughness: 0.35, metalness: 0.2, clearcoat: 1 });
    this.tire = new THREE.MeshStandardMaterial({
      color: 0x101011, roughness: 0.9, metalness: 0, displacementMap: treadHeight(), displacementScale: 0.014, displacementBias: -0.012,
    });
    const sidewall = new THREE.MeshStandardMaterial({ color: 0x0e0e0f, roughness: 0.82, side: THREE.DoubleSide });
    this.envMaterials = [
      { m: this.paint, k: 1.25 }, { m: this.carbon, k: 1.0 }, { m: this.gloss, k: 1.2 }, { m: this.glass, k: 1.7 },
      { m: chrome, k: 1.4 }, { m: titanium, k: 0.8 }, { m: rim, k: 1.5 }, { m: disc, k: 1.0 }, { m: caliper, k: 1.0 }, { m: matte, k: 0.3 },
    ];

    const add = (geo: THREE.BufferGeometry | THREE.BufferGeometry[], mat: THREE.Material, parent: THREE.Object3D = this.body) => {
      let last!: THREE.Mesh;
      for (const g of Array.isArray(geo) ? geo : [geo]) {
        last = new THREE.Mesh(g, mat);
        last.castShadow = true;
        last.receiveShadow = true;
        parent.add(last);
      }
      return last;
    };

    // ---------------- main body shell
    const Z0 = -2.24, Z1 = 2.28;
    add(loft(bodyRails, BODY_STRIPS, 0, Z0, Z1, 90), matte);
    add(loft(bodyRails, BODY_STRIPS, 1, Z0, Z1, 180), this.carbon);
    add(loft(bodyRails, BODY_STRIPS, 2, Z0, Z1, 180), this.paint);
    add(loft(bodyRails, BODY_STRIPS, 3, Z0, Z1, 180), this.paint);
    add(loft(bodyRails, BODY_STRIPS, 4, Z0, Z1, 140), this.paint);
    add(cap(bodyRails(Z1), Z1, 1), this.gloss);
    add(cap(bodyRails(Z0), Z0, -1), new THREE.MeshStandardMaterial({ map: meshTexture(), roughness: 0.55, metalness: 0.5 }));

    // ---------------- greenhouse
    add(loft(canopyRails, CANOPY_STRIPS, 0, -0.95, 1.15, 70), this.glass);
    add(loft(canopyRails, CANOPY_STRIPS, 0, -1.55, -0.95, 20), this.paint);
    add(loft(canopyRails, CANOPY_STRIPS, 1, 0.14, 1.15, 36), this.glass);
    add(loft(canopyRails, CANOPY_STRIPS, 1, -0.6, 0.14, 24), this.paint);
    add(loft(canopyRails, CANOPY_STRIPS, 1, -1.55, -0.6, 30), this.glass);

    // pillars and window trim
    const tube = (rail: number, z0: number, z1: number, r: number, mat: THREE.Material, lift = 0.004) => {
      for (const s of [1, -1]) {
        const pts: THREE.Vector3[] = [];
        for (let k = 0; k <= 24; k++) {
          const z = z0 + ((z1 - z0) * k) / 24;
          const [x, y] = canopyRails(z)[rail];
          pts.push(new THREE.Vector3((x + lift) * s, y + lift, z));
        }
        add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, r, 6), mat);
      }
    };
    tube(2, 1.13, -1.52, 0.022, this.gloss);
    tube(0, 1.12, -0.95, 0.014, this.gloss, 0.012);
    add(patch(canopyRails, CANOPY_STRIPS, -0.46, -0.4, () => 0.25, () => 2, 0.006, 3), this.gloss);
    // engine cover louvres
    for (let k = 0; k < 5; k++) {
      const z = -0.74 - k * 0.15;
      add(patch(canopyRails, CANOPY_STRIPS, z, z - 0.055, () => 2.3, () => 4, 0.008, 2, 10), this.carbon);
    }
    // windscreen wiper
    add(new THREE.BoxGeometry(0.52, 0.012, 0.022), matte).position.set(-0.1, 0.728, 0.94);

    // ---------------- conforming details
    const taper = (a: number, b: number) => (t: number) => a + (b - a) * t;
    // headlight sockets with LED blades
    add(patch(bodyRails, BODY_STRIPS, 1.68, 2.17, (t) => 4.3 - Math.sin(t * Math.PI) * 0.45, (t) => 5.0 + Math.sin(t * Math.PI) * 0.55, 0.008), this.gloss);
    add(patch(bodyRails, BODY_STRIPS, 1.78, 2.12, (t) => 4.95 + Math.sin(t * Math.PI) * 0.36, (t) => 5.08 + Math.sin(t * Math.PI) * 0.38, 0.015, 24, 2), this.led);
    add(patch(bodyRails, BODY_STRIPS, 1.86, 2.08, taper(4.3, 4.45), taper(4.48, 4.62), 0.016, 8, 2), this.led);
    // front bumper intakes
    add(patch(bodyRails, BODY_STRIPS, 2.0, 2.27, taper(2.1, 2.2), taper(3.6, 2.9), 0.007), matte);
    // side intake (the McLaren "dihedral" scoop)
    add(patch(bodyRails, BODY_STRIPS, -0.92, 0.46, (t) => 2.55 + t * 0.35, (t) => 3.98 - t * 1.0, 0.008), matte);
    add(patch(bodyRails, BODY_STRIPS, -0.92, 0.5, (t) => 3.96 - t * 0.98, (t) => 4.06 - t * 1.01, 0.016, 24, 2), this.carbon);
    // sill blade
    add(patch(bodyRails, BODY_STRIPS, -0.9, 0.9, () => 1.95, () => 2.4, 0.018), this.carbon);
    // shut lines (panel gaps)
    const line = (z: number, a: number, b: number, w = 0.01) => add(patch(bodyRails, BODY_STRIPS, z - w / 2, z + w / 2, () => a, () => b, 0.003, 1, 24), matte);
    line(0.82, 2.2, 5.9);
    line(-0.98, 4.1, 6.0);
    line(1.56, 6.0, 8);
    line(-1.7, 4.2, 8);
    add(patch(bodyRails, BODY_STRIPS, -0.98, 0.82, () => 5.96, () => 6.04, 0.004, 40, 1), matte);
    // hood nostrils
    add(patch(bodyRails, BODY_STRIPS, 1.52, 1.95, (t) => 6.25 + t * 0.3, (t) => 7.1 - t * 0.4, 0.007), matte);
    // rear deck vents
    for (let k = 0; k < 4; k++) add(patch(bodyRails, BODY_STRIPS, -1.6 - k * 0.11, -1.655 - k * 0.11, () => 6.2, () => 7.6, 0.006, 2), matte);
    // centre stripe in carbon
    add(patch(bodyRails, BODY_STRIPS, 2.0, 2.27, () => 7.0, () => 8, 0.006), this.carbon);

    // ---------------- aero & trim
    const plate = (shape: THREE.Shape, thickness: number, y: number, mat: THREE.Material) => {
      const g = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.008, bevelSegments: 2, curveSegments: 20 });
      g.rotateX(Math.PI / 2); // shape (x,y) -> (x,z)
      g.translate(0, y, 0);
      return add(g, mat);
    };
    const splitter = new THREE.Shape();
    splitter.moveTo(-0.96, 1.86);
    splitter.bezierCurveTo(-0.9, 2.3, -0.55, 2.38, 0, 2.39);
    splitter.bezierCurveTo(0.55, 2.38, 0.9, 2.3, 0.96, 1.86);
    splitter.lineTo(0.7, 1.8);
    splitter.lineTo(-0.7, 1.8);
    plate(splitter, 0.025, 0.14, this.carbon);
    // diffuser
    const tray = add(new THREE.BoxGeometry(1.5, 0.02, 0.62), this.carbon);
    tray.position.set(0, 0.24, -2.04);
    tray.rotation.x = 0.28;
    for (let k = -3; k <= 3; k++) {
      const f = add(new THREE.BoxGeometry(0.016, 0.15, 0.55), this.carbon);
      f.position.set(k * 0.22, 0.24, -2.08);
      f.rotation.x = 0.28;
    }
    add(new RoundedBoxGeometry(1.5, 0.14, 0.05, 2, 0.02), this.carbon).position.set(0, 0.43, -2.25);
    // rear wing (airfoil)
    const foil = new THREE.Shape();
    foil.moveTo(0.17, 0);
    foil.bezierCurveTo(0.1, 0.045, -0.1, 0.05, -0.17, 0.028);
    foil.lineTo(-0.17, 0.012);
    foil.bezierCurveTo(-0.05, 0.0, 0.08, -0.02, 0.17, 0);
    const wing = new THREE.ExtrudeGeometry(foil, { depth: 1.7, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.006, bevelSegments: 2 });
    wing.translate(0, 0, -0.85);
    wing.rotateY(-Math.PI / 2);
    add(wing, this.carbon).position.set(0, 0.985, -2.06);
    for (const s of [-1, 1]) {
      const strut = add(new THREE.BoxGeometry(0.025, 0.16, 0.13), this.gloss);
      strut.position.set(s * 0.52, 0.91, -2.02);
      const end = add(new RoundedBoxGeometry(0.025, 0.11, 0.4, 2, 0.01), this.carbon);
      end.position.set(s * 0.86, 0.99, -2.06);
    }
    // mirrors
    for (const s of [-1, 1]) {
      const h = add(new THREE.SphereGeometry(1, 20, 14), this.paint);
      h.scale.set(0.13, 0.065, 0.085);
      h.position.set(s * 1.02, 0.935, 0.66);
      const face = add(new THREE.CircleGeometry(1, 20), chrome);
      face.scale.set(0.105, 0.05, 1);
      face.position.set(s * 1.02, 0.935, 0.575);
      face.rotation.y = Math.PI;
      const stalk = add(new THREE.BoxGeometry(0.28, 0.022, 0.07), this.carbon);
      stalk.position.set(s * 0.85, 0.89, 0.69);
      stalk.rotation.z = s * 0.22;
    }
    // exhausts
    for (const p of this.exhaust) {
      const pipe = add(new THREE.CylinderGeometry(0.072, 0.072, 0.18, 24, 1, true), titanium);
      pipe.rotation.x = Math.PI / 2;
      pipe.position.set(p.x, p.y, -2.25);
      const inner = add(new THREE.CircleGeometry(0.064, 24), matte);
      inner.rotation.y = Math.PI;
      inner.position.set(p.x, p.y, -2.255);
    }
    // rear mesh slats
    for (let k = 0; k < 3; k++) add(new THREE.BoxGeometry(1.34 - k * 0.1, 0.012, 0.02), this.gloss).position.set(0, 0.69 - k * 0.032, -2.252);
    // painted rear haunches framing the open mesh, with carbon vent blades
    for (const s of [-1, 1]) {
      const corner = add(new RoundedBoxGeometry(0.2, 0.28, 0.1, 3, 0.04), this.paint);
      corner.position.set(s * 0.76, 0.56, -2.215);
      corner.rotation.z = s * -0.12;
      for (let k = 0; k < 3; k++) add(new THREE.BoxGeometry(0.15, 0.016, 0.03), this.carbon).position.set(s * 0.755, 0.49 + k * 0.06, -2.268);
      const reflector = add(new THREE.BoxGeometry(0.14, 0.02, 0.012), this.tail);
      reflector.position.set(s * 0.6, 0.39, -2.278);
    }
    // chrome exhaust surround and wordmark
    const surround = add(new RoundedBoxGeometry(0.56, 0.2, 0.04, 3, 0.02), this.carbon);
    surround.position.set(0, 0.69, -2.236);
    const word = add(new THREE.PlaneGeometry(0.62, 0.078), new THREE.MeshStandardMaterial({ map: wordmarkTexture("McLAREN"), transparent: true, roughness: 0.25, metalness: 0.7, emissive: 0x333333 }));
    word.position.set(0, 0.448, -2.282);
    word.rotation.y = Math.PI;
    word.castShadow = false;
    // tail light blade
    const tailPts: THREE.Vector3[] = [];
    const rr = bodyRails(-2.22);
    for (let u = 3.6; u <= 5.6; u += 0.25) {
      const [x, y] = evalRails(rr, u, BODY_STRIPS);
      tailPts.push(new THREE.Vector3(-x * 0.985, y - 0.015, -2.256));
    }
    tailPts.push(new THREE.Vector3(-0.34, 0.815, -2.258), new THREE.Vector3(0.34, 0.815, -2.258));
    for (let i = tailPts.length - 3; i >= 0; i--) tailPts.push(new THREE.Vector3(-tailPts[i].x, tailPts[i].y, -2.256));
    add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(tailPts, false, "catmullrom", 0.1), 120, 0.014, 8), this.tail);
    add(new THREE.BoxGeometry(0.16, 0.035, 0.02), this.tail).position.set(0, 0.33, -2.285);
    const plateMat = new THREE.MeshStandardMaterial({ map: plateTexture("MCL 720"), roughness: 0.5 });
    const rearPlate = add(new THREE.PlaneGeometry(0.4, 0.1), plateMat);
    rearPlate.position.set(0, 0.56, -2.274);
    rearPlate.rotation.y = Math.PI;
    // speedmark badge
    const mark = new THREE.Shape();
    mark.moveTo(-0.08, 0);
    mark.bezierCurveTo(-0.02, 0.005, 0.03, 0.02, 0.085, 0.045);
    mark.bezierCurveTo(0.035, 0.05, -0.02, 0.035, -0.08, 0);
    const badge = add(new THREE.ShapeGeometry(mark, 16), chrome);
    badge.rotation.x = -Math.PI / 2 + 0.28;
    badge.position.set(0, 0.436, 2.07);

    // ---------------- wheel wells
    for (const [wz, wr] of [[WHEELS.fz, WHEELS.fr], [WHEELS.rz, WHEELS.rr]]) {
      for (const s of [-1, 1]) {
        const well = new THREE.CylinderGeometry(wr + 0.068, wr + 0.068, 0.36, 28, 1, true, 0, Math.PI);
        well.rotateZ(Math.PI / 2);
        well.rotateX(-Math.PI / 2);
        const m = add(well, matte);
        m.position.set(s * 0.74, wr, wz);
        const back = add(new THREE.CircleGeometry(wr + 0.068, 24, 0, Math.PI), matte);
        back.position.set(s * 0.6, wr, wz);
        back.rotation.y = (s * Math.PI) / 2;
        (back.material as THREE.Material).side = THREE.DoubleSide;
      }
    }

    // ---------------- wheels
    const makeWheel = (radius: number, width: number) => {
      const steer = new THREE.Group();
      const spin = new THREE.Group();
      steer.add(spin);
      const rimR = radius * 0.73;
      const tread = new THREE.CylinderGeometry(radius, radius, width * 0.82, 180, 20, true);
      tread.rotateZ(Math.PI / 2);
      const tuv = tread.attributes.uv;
      for (let k = 0; k < tuv.count; k++) tuv.setX(k, tuv.getX(k) * 4);
      add(tread, this.tire, spin);
      const w2 = width / 2;
      const profile = (s: number) => {
        const pts = [
          new THREE.Vector2(rimR, s * (w2 - 0.025)),
          new THREE.Vector2(rimR + 0.035, s * w2),
          new THREE.Vector2(radius - 0.035, s * (w2 + 0.002)),
          new THREE.Vector2(radius - 0.01, s * (w2 - 0.012)),
          new THREE.Vector2(radius - 0.006, s * width * 0.41),
        ];
        if (s < 0) pts.reverse();
        const g = new THREE.LatheGeometry(pts, 56);
        g.rotateZ(-Math.PI / 2);
        return g;
      };
      add(profile(1), sidewall, spin);
      add(profile(-1), sidewall, spin);
      const barrel = new THREE.CylinderGeometry(rimR, rimR, width * 0.86, 40, 1, true);
      barrel.rotateZ(Math.PI / 2);
      add(barrel, matte, spin);
      const face = w2 - 0.035;
      for (const [r, t, x] of [[rimR - 0.004, 0.012, face + 0.012], [rimR - 0.035, 0.006, face]]) {
        const lip = new THREE.TorusGeometry(r, t, 10, 56);
        lip.rotateY(Math.PI / 2);
        add(lip, chrome, spin).position.x = x;
      }
      // 5 twin spokes
      for (let k = 0; k < 5; k++) {
        for (const off of [-1, 1]) {
          const sp = new THREE.Shape();
          sp.moveTo(off * 0.012, 0.05);
          sp.lineTo(off * 0.04, 0.05);
          sp.lineTo(off * 0.095, rimR - 0.012);
          sp.lineTo(off * 0.068, rimR - 0.008);
          const g = new THREE.ExtrudeGeometry(sp, { depth: 0.022, bevelEnabled: true, bevelThickness: 0.007, bevelSize: 0.005, bevelSegments: 2 });
          g.rotateY(Math.PI / 2); // extrude along +x
          const pos = g.attributes.position;
          for (let v = 0; v < pos.count; v++) {
            const rad = Math.abs(pos.getY(v));
            pos.setX(v, pos.getX(v) + face - 0.06 + (rad / rimR) * 0.05); // concave face
          }
          g.computeVertexNormals();
          g.rotateX((k / 5) * Math.PI * 2);
          add(g, rim, spin);
        }
      }
      const hub = new THREE.CylinderGeometry(0.068, 0.078, 0.06, 28);
      hub.rotateZ(-Math.PI / 2);
      add(hub, rim, spin).position.x = face - 0.045;
      const nut = new THREE.CylinderGeometry(0.03, 0.034, 0.04, 6);
      nut.rotateZ(-Math.PI / 2);
      add(nut, caliper, spin).position.x = face - 0.005;
      const d = new THREE.CircleGeometry(rimR * 0.86, 40);
      d.rotateY(Math.PI / 2);
      add(d, disc, spin).position.x = face - 0.1;
      // caliper does not spin
      const arc = new THREE.Shape();
      arc.absarc(0, 0, rimR * 0.88, -0.55, 0.55, false);
      arc.absarc(0, 0, rimR * 0.56, 0.55, -0.55, true);
      const cg = new THREE.ExtrudeGeometry(arc, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 2, curveSegments: 20 });
      cg.rotateY(Math.PI / 2);
      cg.rotateX(Math.PI * 0.08);
      add(cg, caliper, steer).position.x = face - 0.105;
      return { steer, spin };
    };
    for (const front of [true, false]) {
      for (const s of [-1, 1]) {
        const radius = front ? WHEELS.fr : WHEELS.rr;
        const { steer, spin } = makeWheel(radius, front ? 0.27 : 0.34);
        const holder = new THREE.Group();
        holder.position.set(s * (front ? WHEELS.fx : WHEELS.rx), radius, front ? WHEELS.fz : WHEELS.rz);
        const flip = new THREE.Group();
        flip.rotation.y = s > 0 ? 0 : Math.PI;
        flip.add(steer);
        holder.add(flip);
        this.root.add(holder);
        this.wheels.push({ steer, spin, front, dir: s, radius });
      }
    }

    // contact shadow (baked ambient occlusion)
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.5, 5.3),
      new THREE.MeshBasicMaterial({ map: contactShadow(), transparent: true, depthWrite: false, opacity: 0.85, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.012;
    shadow.renderOrder = 1;
    this.root.add(shadow);
    this.root.add(this.body);
    mergeByMaterial(this.root);

    // soft key light that follows the car so the paint and clear coat keep their shape after dark
    this.fill.position.set(2.2, 3.4, -3.2);
    this.root.add(this.fill);

    for (const s of [-1, 1]) {
      const spot = new THREE.SpotLight(0xdfeaff, 0, 75, 0.46, 0.75, 1.4);
      spot.position.set(s * 0.66, 0.66, 2.1);
      spot.target.position.set(s * 1.2, -0.5, 18);
      this.root.add(spot, spot.target);
      this.headlights.push(spot);
    }
  }

  setEnv(env: THREE.Texture | null, k: number) {
    for (const e of this.envMaterials) {
      const had = !!e.m.envMap;
      e.m.envMap = env;
      e.m.envMapIntensity = e.k * k;
      if (had !== !!env) e.m.needsUpdate = true;
    }
  }

  setColor(c: number) {
    this.paint.color.setHex(c);
  }

  setClearCoat(on: boolean) {
    for (const m of [this.paint, this.carbon, this.gloss, this.glass]) m.clearcoat = on ? 1 : 0;
    this.paint.roughness = on ? 0.34 : 0.48;
  }

  setDisplacement(on: boolean) {
    this.tire.displacementScale = on ? 0.014 : 0;
    this.tire.displacementBias = on ? -0.012 : 0;
  }

  update(dt: number, speed: number, steer: number, braking: boolean, pitch: number, roll: number, lights: number) {
    this.spinAngle += (speed / 0.35) * dt;
    for (const w of this.wheels) {
      w.spin.rotation.x = this.spinAngle * w.dir;
      if (w.front) w.steer.rotation.y = steer;
    }
    this.body.rotation.x = pitch;
    this.body.rotation.z = roll;
    this.tail.color.setRGB(braking ? 11 : 2.6, braking ? 0.25 : 0.05, 0.03);
    this.led.color.setRGB(1, 1, 1).multiplyScalar(2.2 + lights * 5);
    for (const s of this.headlights) s.intensity = lights * 520;
    this.fill.intensity = 10 + lights * 14;
  }
}
