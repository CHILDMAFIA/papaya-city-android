import * as THREE from "three";
import { BLOCK, LANES, clamp } from "./constants";
import { createVehicleTypes, type VehicleType } from "./vehicles";
import { contactShadow } from "./textures";

export const MAX_TRAFFIC = 240;
const RANGE = 255;

export interface Body {
  x: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  halfL: number;
  halfW: number;
}

interface Turn {
  x0: number; z0: number; x1: number; z1: number; x2: number; z2: number;
  t: number; len: number;
  axis: number; dir: number; k: number; s: number;
}

interface Car {
  type: number;
  color: THREE.Color;
  axis: number; // 0 travels along z, 1 along x
  dir: number;
  k: number; // road index on the perpendicular axis
  lane: number;
  off: number; // current lateral offset (animates on lane change)
  s: number;
  v: number;
  v0: number;
  x: number;
  z: number;
  yaw: number;
  braking: boolean;
  turn: Turn | null;
  plan: number; // -1 left, 0 straight, 1 right
  planAt: number;
  wait: number;
  laneCooldown: number;
  knocked: { vx: number; vz: number; w: number; t: number } | null;
  prevAlong: number;
  hit: number;
  honk: number;
}

export interface Signals {
  ns: number; // 0 red 1 yellow 2 green
  ew: number;
}

export function signalsAt(t: number): Signals {
  const cycle = 30;
  const p = t % cycle;
  // NS green 0-12, yellow 12-14.5, all red, EW green 15-27, yellow 27-29.5, all red
  const ns = p < 12 ? 2 : p < 14.5 ? 1 : 0;
  const ew = p >= 15 && p < 27 ? 2 : p >= 27 && p < 29.5 ? 1 : 0;
  return { ns, ew };
}

/** 2D oriented box overlap. Returns push vector for `a` away from `b`, or null. */
export function overlap(a: Body, b: Body): [number, number, number] | null {
  const dx = a.x - b.x, dz = a.z - b.z;
  if (dx * dx + dz * dz > (a.halfL + b.halfL + 1) ** 2) return null;
  const axes: [number, number][] = [];
  for (const o of [a, b]) {
    const s = Math.sin(o.yaw), c = Math.cos(o.yaw);
    axes.push([s, c], [c, -s]);
  }
  let best = Infinity, bx = 0, bz = 0;
  for (const [ax, az] of axes) {
    const proj = (o: Body) => {
      const s = Math.sin(o.yaw), c = Math.cos(o.yaw);
      return o.halfL * Math.abs(s * ax + c * az) + o.halfW * Math.abs(c * ax - s * az);
    };
    const d = dx * ax + dz * az;
    const pen = proj(a) + proj(b) - Math.abs(d);
    if (pen <= 0) return null;
    if (pen < best) {
      best = pen;
      const sign = d < 0 ? -1 : 1;
      bx = ax * sign;
      bz = az * sign;
    }
  }
  return [bx, bz, best];
}

interface TypeMeshes {
  paint: THREE.InstancedMesh;
  tail: THREE.InstancedMesh;
  others: THREE.InstancedMesh[];
  count: number;
}

export class Traffic {
  group = new THREE.Group();
  types: VehicleType[];
  cars: Car[] = [];
  count = 150;
  paintMat: THREE.MeshPhysicalMaterial;
  glassMat: THREE.MeshPhysicalMaterial;
  envMaterials: { m: THREE.MeshStandardMaterial; k: number }[] = [];
  private headMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  private tailMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  private meshes: TypeMeshes[] = [];
  private shadows: THREE.InstancedMesh;
  private dummy = new THREE.Object3D();
  private lanes = new Map<number, Car[]>();
  private time = 0;

  constructor() {
    this.types = createVehicleTypes();
    this.paintMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0.45, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.04 });
    this.glassMat = new THREE.MeshPhysicalMaterial({ color: 0x0c141c, metalness: 0.85, roughness: 0.05, clearcoat: 1 });
    const dark = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.15 });
    const rim = new THREE.MeshStandardMaterial({ color: 0xb8bcc2, roughness: 0.3, metalness: 0.95 });
    const cargo = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.25 });
    const glow = new THREE.MeshBasicMaterial({ vertexColors: true });
    const plate = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 });
    const mats: Record<string, THREE.Material> = {
      paint: this.paintMat, glass: this.glassMat, dark, rim, cargo, glow, plate, head: this.headMat, tail: this.tailMat,
    };
    this.envMaterials = [
      { m: this.paintMat, k: 1.1 }, { m: this.glassMat, k: 1.5 }, { m: rim, k: 1.2 }, { m: cargo, k: 0.6 }, { m: dark, k: 0.4 },
    ];

    for (const type of this.types) {
      const tm: TypeMeshes = { paint: null!, tail: null!, others: [], count: 0 };
      for (const [key, geo] of type.parts) {
        const m = new THREE.InstancedMesh(geo, mats[key], MAX_TRAFFIC);
        m.frustumCulled = false;
        m.castShadow = key === "paint" || key === "glass" || key === "dark" || key === "cargo";
        m.receiveShadow = key !== "head" && key !== "tail" && key !== "glow";
        m.count = 0;
        if (key === "paint") {
          m.setColorAt(0, new THREE.Color(1, 1, 1));
          tm.paint = m;
        } else if (key === "tail") {
          m.setColorAt(0, new THREE.Color(1, 0, 0));
          tm.tail = m;
        } else tm.others.push(m);
        this.group.add(m);
      }
      this.meshes.push(tm);
    }
    const sg = new THREE.PlaneGeometry(1, 1);
    sg.rotateX(-Math.PI / 2);
    this.shadows = new THREE.InstancedMesh(
      sg,
      new THREE.MeshBasicMaterial({ map: contactShadow(), transparent: true, depthWrite: false, opacity: 0.8, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
      MAX_TRAFFIC,
    );
    this.shadows.frustumCulled = false;
    this.shadows.renderOrder = 1;
    this.group.add(this.shadows);

    const total = this.types.reduce((a, t) => a + t.weight, 0);
    for (let i = 0; i < MAX_TRAFFIC; i++) {
      let r = Math.random() * total;
      let type = 0;
      while (r > this.types[type].weight) r -= this.types[type++].weight;
      const cols = this.types[type].colors;
      this.cars.push({
        type, color: new THREE.Color(cols[Math.floor(Math.random() * cols.length)]),
        axis: 0, dir: 1, k: 0, lane: 0, off: LANES[0], s: 0, v: 8, v0: 12, x: 0, z: 0, yaw: 0,
        braking: false, turn: null, plan: 0, planAt: NaN, wait: 0, laneCooldown: 2, knocked: null, prevAlong: 0, hit: 0, honk: 0,
      });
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

  setClearCoat(on: boolean) {
    this.paintMat.clearcoat = on ? 1 : 0;
    this.glassMat.clearcoat = on ? 1 : 0;
    this.paintMat.roughness = on ? 0.32 : 0.46;
  }

  setLights(level: number) {
    this.headMat.color.setRGB(1, 0.93, 0.78).multiplyScalar(0.9 + level * 7);
    this.tailMat.color.setScalar(0.7 + level * 0.5);
  }

  private place(c: Car) {
    if (c.axis === 0) {
      c.x = c.k * BLOCK - c.dir * c.off;
      c.z = c.s;
      c.yaw = c.dir > 0 ? 0 : Math.PI;
    } else {
      c.x = c.s;
      c.z = c.k * BLOCK + c.dir * c.off;
      c.yaw = c.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
    }
  }

  spawn(i: number, px: number, pz: number, initial: boolean, pvx = 0, pvz = 0) {
    const c = this.cars[i];
    const len = this.types[c.type].len;
    for (let attempt = 0; attempt < 12; attempt++) {
      c.axis = Math.random() < 0.5 ? 0 : 1;
      const across = c.axis === 0 ? px : pz;
      const along = c.axis === 0 ? pz : px;
      const near = Math.round(across / BLOCK);
      const u = Math.random();
      // bias traffic towards the roads the player is actually on
      c.k = near + (u < 0.64 ? 0 : u < 0.86 ? (Math.random() < 0.5 ? 1 : -1) : Math.floor(Math.random() * 5) - 2);
      c.dir = Math.random() < 0.5 ? 1 : -1;
      c.lane = Math.random() < 0.5 ? 0 : 1;
      if (c.type >= 7) c.lane = 1;
      c.off = LANES[c.lane];
      const d = initial ? 10 + Math.random() * (RANGE - 20) : 135 + Math.random() * (RANGE - 145);
      // keep the road ahead busy when the player is moving fast
      const heading = c.axis === 0 ? pvz : pvx;
      const sign = Math.abs(heading) > 6 && Math.random() < 0.8 ? Math.sign(heading) : Math.random() < 0.5 ? -1 : 1;
      c.s = along + sign * d;
      // keep out of intersections
      const m = c.s - BLOCK * Math.round(c.s / BLOCK);
      if (Math.abs(m) < 16) c.s += (m < 0 ? -1 : 1) * (16 - Math.abs(m));
      this.place(c);
      if (initial && Math.hypot(c.x - px, c.z - pz) < 14) continue;
      let free = true;
      for (let j = 0; j < this.count; j++) {
        if (j === i) continue;
        const o = this.cars[j];
        if (o.axis === c.axis && o.k === c.k && o.dir === c.dir && o.lane === c.lane && Math.abs(o.s - c.s) < (len + this.types[o.type].len) / 2 + 3.5) {
          free = false;
          break;
        }
      }
      if (free) break;
    }
    c.v0 = 9 + Math.random() * 7 - (c.type >= 7 ? 2 : 0);
    c.v = c.v0 * 0.7;
    c.turn = null;
    c.plan = 0;
    c.planAt = NaN;
    c.knocked = null;
    c.wait = 0;
    c.hit = 0;
    c.prevAlong = 0;
  }

  reset(count: number, px: number, pz: number) {
    this.count = count;
    for (let i = 0; i < count; i++) {
      this.cars[i].x = 1e9;
      this.cars[i].s = 1e9;
    }
    for (let i = 0; i < count; i++) this.spawn(i, px, pz, true);
  }

  private key(axis: number, k: number, dir: number, lane: number) {
    return ((k + 5000) * 8 + axis * 4 + (dir > 0 ? 2 : 0) + lane) | 0;
  }

  update(dt: number, player: Body, signals: Signals, camera: THREE.Camera): { honk: number } {
    this.time += dt;
    let honk = 0;
    const lanes = this.lanes;
    lanes.clear();
    const obstacles: Body[] = [player];
    for (let i = 0; i < this.count; i++) {
      const c = this.cars[i];
      if (c.knocked) {
        const t = this.types[c.type];
        obstacles.push({ x: c.x, z: c.z, yaw: c.yaw, vx: c.knocked.vx, vz: c.knocked.vz, halfL: t.len / 2, halfW: t.width / 2 });
        continue;
      }
      if (c.turn) continue;
      const key = this.key(c.axis, c.k, c.dir, c.lane);
      let a = lanes.get(key);
      if (!a) lanes.set(key, (a = []));
      a.push(c);
    }
    for (const a of lanes.values()) a.sort((p, q) => (p.s - q.s) * p.dir);

    for (let i = 0; i < this.count; i++) {
      const c = this.cars[i];
      const t = this.types[c.type];
      c.honk -= dt;
      c.hit = Math.max(0, c.hit - dt);
      if (Math.abs(c.x - player.x) > RANGE || Math.abs(c.z - player.z) > RANGE) {
        this.spawn(i, player.x, player.z, false, player.vx, player.vz);
        continue;
      }
      if (c.knocked) {
        const k = c.knocked;
        c.x += k.vx * dt;
        c.z += k.vz * dt;
        c.yaw += k.w * dt;
        const f = Math.exp(-1.6 * dt);
        k.vx *= f;
        k.vz *= f;
        k.w *= Math.exp(-2 * dt);
        k.t += dt;
        c.braking = true;
        if (k.t > 9 && Math.hypot(c.x - player.x, c.z - player.z) > 55) this.spawn(i, player.x, player.z, false);
        continue;
      }

      const dx = Math.sin(c.yaw), dz = Math.cos(c.yaw);
      let gap = Infinity;
      let lead = 0;

      // player & wrecks act as obstacles
      for (const o of obstacles) {
        const rx = o.x - c.x, rz = o.z - c.z;
        const f = rx * dx + rz * dz;
        if (f <= 0 || f > 32) continue;
        const lat = Math.abs(rx * -dz + rz * dx);
        const oa = Math.abs(Math.sin(o.yaw) * dx + Math.cos(o.yaw) * dz);
        const ow = o.halfW * oa + o.halfL * (1 - oa);
        if (lat < t.width / 2 + ow + 0.35) {
          let g = f - t.len / 2 - (o.halfL * oa + o.halfW * (1 - oa));
          // polite gap behind the player so queues do not swallow the chase camera
          if (o === player && oa > 0.7) g -= Math.min(5.5, Math.max(0, g - 0.8));
          if (g < gap) {
            gap = g;
            lead = o.vx * dx + o.vz * dz;
            if (o === player && g < 5 && c.v > 3 && c.honk <= 0) {
              c.honk = 5 + Math.random() * 5;
              honk = Math.max(honk, 1 - g / 20);
            }
          }
        }
      }

      if (!c.turn) {
        // leader in lane
        const a = lanes.get(this.key(c.axis, c.k, c.dir, c.lane));
        if (a) {
          const idx = a.indexOf(c);
          const l = a[idx + 1];
          if (l) {
            const g = (l.s - c.s) * c.dir - (t.len + this.types[l.type].len) / 2;
            if (g < gap) {
              gap = g;
              lead = l.v;
            }
          }
        }
        // traffic light / turn planning
        const n = c.dir > 0 ? Math.ceil((c.s - 9) / BLOCK) : Math.floor((c.s + 9) / BLOCK);
        const center = n * BLOCK;
        const toCenter = (center - c.s) * c.dir;
        if (c.planAt !== n) {
          c.planAt = n;
          const u = Math.random();
          c.plan = c.type >= 7 ? 0 : c.lane === 1 ? (u < 0.2 ? 1 : 0) : u < 0.14 ? -1 : 0;
          c.wait = 0;
        }
        const light = c.axis === 0 ? signals.ns : signals.ew;
        const stop = toCenter - 13.8 - t.len / 2;
        if (stop > -1.2 && light !== 2) {
          const canStop = light === 0 || stop > (c.v * c.v) / 9;
          if (canStop && stop < gap) {
            gap = stop;
            lead = 0;
          }
        }
        // begin turn at the intersection mouth
        if (c.plan !== 0 && toCenter < 11 && toCenter > 6) {
          let blocked = false;
          if (c.plan === -1 && c.wait < 5) {
            const opp = lanes.get(this.key(c.axis, c.k, -c.dir, 0));
            const opp2 = lanes.get(this.key(c.axis, c.k, -c.dir, 1));
            for (const arr of [opp, opp2]) {
              if (!arr) continue;
              for (const o of arr) {
                const d = (o.s - center) * c.dir;
                if (d > -8 && d < 28 && o.v > 2) blocked = true;
              }
            }
          }
          if (blocked) {
            c.wait += dt;
            const g = toCenter - 7;
            if (g < gap) {
              gap = g;
              lead = 0;
            }
          } else {
            const ndir = c.axis === 0 ? (c.plan === 1 ? -c.dir : c.dir) : c.plan === 1 ? c.dir : -c.dir;
            const naxis = 1 - c.axis;
            const off = LANES[c.lane];
            const R = 11;
            let x1: number, z1: number, x2: number, z2: number, s2: number;
            if (naxis === 1) {
              z2 = n * BLOCK + ndir * off;
              s2 = c.k * BLOCK + ndir * R;
              x2 = s2;
              x1 = c.x;
              z1 = z2;
            } else {
              x2 = n * BLOCK - ndir * off;
              s2 = c.k * BLOCK + ndir * R;
              z2 = s2;
              z1 = c.z;
              x1 = x2;
            }
            const len = (Math.hypot(x1 - c.x, z1 - c.z) + Math.hypot(x2 - x1, z2 - z1) + Math.hypot(x2 - c.x, z2 - c.z)) / 2;
            c.turn = { x0: c.x, z0: c.z, x1, z1, x2, z2, t: 0, len, axis: naxis, dir: ndir, k: n, s: s2 };
          }
        }
        // lane change around slow traffic
        c.laneCooldown -= dt;
        if (c.laneCooldown <= 0 && gap < 12 && c.v > 3 && c.type < 7 && Math.abs(toCenter) > 35) {
          c.laneCooldown = 4 + Math.random() * 5;
          const other = lanes.get(this.key(c.axis, c.k, c.dir, 1 - c.lane)) ?? [];
          if (other.every((o) => Math.abs(o.s - c.s) > 12)) {
            c.lane = 1 - c.lane;
            c.planAt = NaN;
          }
        }
      }

      // intelligent driver model
      const v0 = c.turn ? Math.min(c.v0, 7.5) : c.v0;
      const aMax = c.type >= 7 ? 1.6 : 2.8;
      let acc = aMax * (1 - Math.pow(c.v / v0, 4));
      if (gap < Infinity) {
        const sStar = 2 + Math.max(0, c.v * 1.0 + (c.v * (c.v - lead)) / (2 * Math.sqrt(aMax * 3.5)));
        acc -= aMax * Math.pow(sStar / Math.max(0.3, gap), 2);
      }
      acc = clamp(acc, -14, aMax);
      c.braking = acc < -0.8 || c.v < 0.5;
      c.v = Math.max(0, c.v + acc * dt);
      if (gap < 0.3) c.v = 0;

      if (c.turn) {
        const tr = c.turn;
        tr.t += (c.v * dt) / tr.len;
        if (tr.t >= 1) {
          c.axis = tr.axis;
          c.dir = tr.dir;
          c.k = tr.k;
          c.s = tr.s;
          c.turn = null;
          c.planAt = NaN;
          this.place(c);
        } else {
          const u = tr.t, m = 1 - u;
          c.x = m * m * tr.x0 + 2 * m * u * tr.x1 + u * u * tr.x2;
          c.z = m * m * tr.z0 + 2 * m * u * tr.z1 + u * u * tr.z2;
          const tx = m * (tr.x1 - tr.x0) + u * (tr.x2 - tr.x1);
          const tz = m * (tr.z1 - tr.z0) + u * (tr.z2 - tr.z1);
          c.yaw = Math.atan2(tx, tz);
        }
      } else {
        c.s += c.dir * c.v * dt;
        const target = LANES[c.lane];
        const diff = target - c.off;
        const step = clamp(diff, -2.2 * dt * Math.min(1, c.v / 4), 2.2 * dt * Math.min(1, c.v / 4));
        c.off += step;
        this.place(c);
        // steer the nose into a lane change (right hand side is +offset)
        if (Math.abs(diff) > 0.05) c.yaw -= Math.sign(diff) * Math.min(0.14, Math.abs(diff) * 0.1);
      }
    }
    this.write(camera);
    return { honk };
  }

  private write(camera: THREE.Camera) {
    const d = this.dummy;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    const cp = camera.position;
    for (const m of this.meshes) m.count = 0;
    let shadows = 0;
    const brake = new THREE.Color(), run = new THREE.Color();
    brake.setRGB(8, 0.15, 0.06);
    run.setRGB(1.5, 0.04, 0.03);
    for (let i = 0; i < this.count; i++) {
      const c = this.cars[i];
      const rx = c.x - cp.x, rz = c.z - cp.z;
      // cheap view culling: keep things close by (shadows, mirrors) or ahead
      const ahead = rx * fwd.x + rz * fwd.z;
      const dist2 = rx * rx + rz * rz;
      if (dist2 > 45 * 45 && ahead < Math.sqrt(dist2) * 0.35) continue;
      const m = this.meshes[c.type];
      const idx = m.count++;
      d.position.set(c.x, 0, c.z);
      d.rotation.set(0, c.yaw, 0);
      d.scale.set(1, 1, 1);
      d.updateMatrix();
      m.paint.setMatrixAt(idx, d.matrix);
      m.paint.setColorAt(idx, c.color);
      m.tail.setMatrixAt(idx, d.matrix);
      m.tail.setColorAt(idx, c.braking ? brake : run);
      for (const o of m.others) o.setMatrixAt(idx, d.matrix);
      const t = this.types[c.type];
      d.position.y = 0.014;
      d.scale.set(t.width * 1.35, 1, t.len * 1.18);
      d.updateMatrix();
      this.shadows.setMatrixAt(shadows++, d.matrix);
    }
    for (const m of this.meshes) {
      for (const mesh of [m.paint, m.tail, ...m.others]) {
        mesh.count = m.count;
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    }
    this.shadows.count = shadows;
    this.shadows.instanceMatrix.needsUpdate = true;
  }

  /** Height of any vehicle occupying this spot on the ground (for the camera). */
  heightAt(x: number, z: number, margin: number) {
    let h = 0;
    for (let i = 0; i < this.count; i++) {
      const c = this.cars[i];
      const dx = x - c.x, dz = z - c.z;
      if (dx * dx + dz * dz > 64) continue;
      const t = this.types[c.type];
      const s = Math.sin(c.yaw), cs = Math.cos(c.yaw);
      if (Math.abs(dx * s + dz * cs) < t.len / 2 + margin && Math.abs(dx * cs - dz * s) < t.width / 2 + margin) h = Math.max(h, t.height);
    }
    return h;
  }

  /** Resolve player vs traffic. Mutates player velocity/position and returns impact strength. */
  collide(p: Body, playerMass = 1.4): { impact: number; x: number; z: number; nearMiss: number } {
    let impact = 0, ix = 0, iz = 0, nearMiss = 0;
    const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
    const speed = Math.hypot(p.vx, p.vz);
    for (let i = 0; i < this.count; i++) {
      const c = this.cars[i];
      const rx = c.x - p.x, rz = c.z - p.z;
      if (rx * rx + rz * rz > 150) {
        c.prevAlong = 0;
        continue;
      }
      const t = this.types[c.type];
      const b: Body = { x: c.x, z: c.z, yaw: c.yaw, vx: 0, vz: 0, halfL: t.len / 2, halfW: t.width / 2 };
      const o = overlap(p, b);
      if (o) {
        const [nx, nz, pen] = o;
        const share = t.mass / (t.mass + playerMass);
        p.x += nx * pen * share;
        p.z += nz * pen * share;
        c.x -= nx * pen * (1 - share);
        c.z -= nz * pen * (1 - share);
        const cvx = c.knocked ? c.knocked.vx : Math.sin(c.yaw) * c.v;
        const cvz = c.knocked ? c.knocked.vz : Math.cos(c.yaw) * c.v;
        const rel = (p.vx - cvx) * nx + (p.vz - cvz) * nz;
        if (rel < 0) {
          const j = (-(1 + 0.25) * rel) / (1 / playerMass + 1 / t.mass);
          p.vx += (nx * j) / playerMass;
          p.vz += (nz * j) / playerMass;
          const kvx = cvx - (nx * j) / t.mass;
          const kvz = cvz - (nz * j) / t.mass;
          if (-rel > 2.5 || c.knocked) {
            const spin = ((rx * nz - rz * nx) * j) / (t.mass * t.len * 2.2);
            if (!c.knocked) c.turn = null;
            c.knocked = { vx: kvx, vz: kvz, w: clamp(spin, -3, 3), t: 0 };
          } else c.v = Math.max(0, kvx * Math.sin(c.yaw) + kvz * Math.cos(c.yaw));
          if (-rel > impact) {
            impact = -rel;
            ix = p.x + (c.x - p.x) * 0.5;
            iz = p.z + (c.z - p.z) * 0.5;
          }
        }
        c.hit = 3;
      }
      // near miss detection
      const along = rx * fx + rz * fz;
      const lat = Math.abs(rx * fz - rz * fx);
      if (c.prevAlong > 0 && along <= 0 && c.hit <= 0 && speed > 17) {
        const margin = lat - p.halfW - t.width / 2;
        if (margin > 0 && margin < 1.35) nearMiss = Math.max(nearMiss, 1.4 - margin);
      }
      c.prevAlong = along;
    }
    return { impact, x: ix, z: iz, nearMiss };
  }
}
