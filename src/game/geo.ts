import * as THREE from "three";

type V3 = [number, number, number];

interface Bucket {
  pos: number[];
  nor: number[];
  uv: number[];
  col: number[];
}

const tmpColor = new THREE.Color();
const white = new THREE.Color(1, 1, 1);

/** Accumulates static geometry per material key, then emits merged buffers. */
export class GeoBuilder {
  buckets = new Map<string, Bucket>();

  private bucket(key: string) {
    let b = this.buckets.get(key);
    if (!b) {
      b = { pos: [], nor: [], uv: [], col: [] };
      this.buckets.set(key, b);
    }
    return b;
  }

  /** Quad p0..p3 counter-clockwise seen from the front. uv = [u0,v0,u1,v1] */
  quad(key: string, p0: V3, p1: V3, p2: V3, p3: V3, uv: [number, number, number, number] = [0, 0, 1, 1], color: THREE.Color = white) {
    const b = this.bucket(key);
    const ax = p1[0] - p0[0], ay = p1[1] - p0[1], az = p1[2] - p0[2];
    const bx = p3[0] - p0[0], by = p3[1] - p0[1], bz = p3[2] - p0[2];
    let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    const [u0, v0, u1, v1] = uv;
    const ps = [p0, p1, p2, p0, p2, p3];
    const us = [u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1];
    for (let i = 0; i < 6; i++) {
      b.pos.push(ps[i][0], ps[i][1], ps[i][2]);
      b.nor.push(nx, ny, nz);
      b.uv.push(us[i * 2], us[i * 2 + 1]);
      b.col.push(color.r, color.g, color.b);
    }
  }

  /** Axis aligned box; uvScale = metres per uv unit. */
  box(key: string, cx: number, cy: number, cz: number, w: number, h: number, d: number, color: THREE.Color = white, uvScale = 4) {
    const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - h / 2, y1 = cy + h / 2, z0 = cz - d / 2, z1 = cz + d / 2;
    const uw = w / uvScale, uh = h / uvScale, ud = d / uvScale;
    this.quad(key, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, uw, uh], color);
    this.quad(key, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, uw, uh], color);
    this.quad(key, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [0, 0, ud, uh], color);
    this.quad(key, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [0, 0, ud, uh], color);
    this.quad(key, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 0, uw, ud], color);
    if (y0 > 0.5) this.quad(key, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, 0, uw, ud], color);
  }

  add(key: string, geometry: THREE.BufferGeometry, matrix?: THREE.Matrix4, color: THREE.Color = white) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    if (matrix) g.applyMatrix4(matrix);
    const b = this.bucket(key);
    const p = g.attributes.position.array;
    const n = g.attributes.normal.array;
    const u = g.attributes.uv?.array;
    const count = g.attributes.position.count;
    for (let i = 0; i < count; i++) {
      b.pos.push(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
      b.nor.push(n[i * 3], n[i * 3 + 1], n[i * 3 + 2]);
      if (u) b.uv.push(u[i * 2], u[i * 2 + 1]);
      else b.uv.push(0, 0);
      b.col.push(color.r, color.g, color.b);
    }
    g.dispose();
  }

  build(): Map<string, THREE.BufferGeometry> {
    const out = new Map<string, THREE.BufferGeometry>();
    for (const [key, b] of this.buckets) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(b.pos, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(b.nor, 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute(b.uv, 2));
      g.setAttribute("color", new THREE.Float32BufferAttribute(b.col, 3));
      g.computeBoundingSphere();
      out.set(key, g);
    }
    return out;
  }
}

export const hex = (h: number) => tmpColor.setHex(h).clone();

export function trs(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz),
  );
}
