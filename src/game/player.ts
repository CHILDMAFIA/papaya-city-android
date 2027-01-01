import { BLOCK, LAMP_ALONG, LAMP_OFFSET, LOT_HALF, ROAD_HALF, clamp, mod } from "./constants";
import type { Body } from "./traffic";

export interface Controls {
  throttle: number;
  brake: number;
  steer: number; // +1 = left
  handbrake: boolean;
}

const GEARS = [0, 19, 31, 43, 55, 68, 81, 97];

export class Player implements Body {
  x = -5.9;
  z = 30;
  yaw = 0;
  vx = 0;
  vz = 0;
  halfL = 2.28;
  halfW = 0.99;
  steer = 0;
  gear = 1;
  rpm = 900;
  forward = 0; // signed speed
  slip = 0;
  accel = 0;
  lateral = 0;
  braking = false;
  pitch = 0;
  roll = 0;
  shifted = false;
  onSidewalk = false;

  get speed() {
    return Math.hypot(this.vx, this.vz);
  }

  reset() {
    // snap onto the nearest lane, pointing along the nearest road
    const nx = Math.round(this.x / BLOCK) * BLOCK;
    const nz = Math.round(this.z / BLOCK) * BLOCK;
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    if (Math.abs(this.x - nx) < Math.abs(this.z - nz)) {
      const dir = fz >= 0 ? 1 : -1;
      this.x = nx - dir * 5.9;
      this.yaw = dir > 0 ? 0 : Math.PI;
    } else {
      const dir = fx >= 0 ? 1 : -1;
      this.z = nz + dir * 5.9;
      this.yaw = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
    }
    this.vx = this.vz = 0;
    this.steer = 0;
  }

  update(dt: number, c: Controls, wet: boolean) {
    let fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    let vf = this.vx * fx + this.vz * fz;

    const maxSteer = 0.56 / (1 + Math.abs(vf) / 15);
    const target = c.steer * maxSteer;
    this.steer += clamp(target - this.steer, -dt * 2.2, dt * 2.2);

    let yawRate = (vf / 2.67) * Math.tan(this.steer);
    const maxLat = (c.handbrake ? 24 : wet ? 13 : 17) / Math.max(6, Math.abs(vf));
    yawRate = clamp(yawRate, -maxLat, maxLat) * (c.handbrake ? 1.35 : 1);
    this.yaw += yawRate * dt;

    fx = Math.sin(this.yaw);
    fz = Math.cos(this.yaw);
    const rx = -fz, rz = fx;
    vf = this.vx * fx + this.vz * fz;
    let vl = this.vx * rx + this.vz * rz;

    const grip = c.handbrake ? 1.5 : wet ? 6 : 9.5;
    const vlNew = vl * Math.exp(-grip * dt);
    if (!c.handbrake && Math.abs(vf) > 1) vf = Math.sign(vf) * Math.sqrt(vf * vf + (vl * vl - vlNew * vlNew) * 0.8);
    vl = vlNew;

    const before = vf;
    let a = 0;
    this.braking = false;
    if (c.throttle > 0) {
      if (vf > -0.5) a += c.throttle * Math.min(11.5, 15 * (1 - (vf / 96) ** 2));
      else {
        a += 16 * c.throttle;
        this.braking = true;
      }
    }
    if (c.brake > 0) {
      if (vf > 0.6) {
        a -= 19 * c.brake;
        this.braking = true;
      } else if (vf > -11) a -= 6 * c.brake;
    }
    const s = Math.sign(vf);
    a -= 0.00042 * vf * Math.abs(vf);
    if (c.throttle === 0) a -= s * Math.min(1.7, Math.abs(vf) * 2);
    if (c.handbrake) {
      a -= s * Math.min(6, Math.abs(vf) * 4);
      this.braking = true;
    }
    if (this.onSidewalk) a -= s * 1.5;
    vf += a * dt;
    if (c.throttle === 0 && c.brake === 0 && Math.abs(vf) < 0.25) vf = 0;

    this.vx = fx * vf + rx * vl;
    this.vz = fz * vf + rz * vl;
    this.x += this.vx * dt;
    this.z += this.vz * dt;

    this.forward = vf;
    this.slip = Math.abs(vl) + (c.handbrake && Math.abs(vf) > 5 ? 5 : 0) + (c.brake > 0 && vf > 20 ? 4.5 : 0) + (c.throttle > 0 && vf >= 0 && vf < 9 ? 5 : 0);
    this.accel += ((vf - before) / Math.max(dt, 1e-3) - this.accel) * Math.min(1, dt * 8);
    this.lateral += (yawRate * vf - this.lateral) * Math.min(1, dt * 6);
    this.pitch = clamp(-this.accel * 0.0016, -0.022, 0.022);
    this.roll = clamp(-this.lateral * 0.0019, -0.028, 0.028);

    // gearbox
    const sp = Math.abs(vf);
    let g = 1;
    while (g < 7 && sp > GEARS[g]) g++;
    this.shifted = g > this.gear && c.throttle > 0;
    this.gear = g;
    const lo = GEARS[g - 1], hi = GEARS[g];
    const f = clamp((sp - lo) / (hi - lo), 0, 1);
    const rpm = g === 1 ? 950 + f * 7200 + (sp < 2 ? c.throttle * 3000 : 0) : 5000 + f * 3100;
    this.rpm += (rpm - this.rpm) * Math.min(1, dt * 14);
  }

  /** Collide with buildings, lamp posts and signal poles. Returns impact speed. */
  collideWorld(): { impact: number; x: number; z: number } {
    let impact = 0, ix = this.x, iz = this.z;
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const rx = -fz, rz = fx;
    const pts: [number, number][] = [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]];

    const bounce = (nx: number, nz: number, pen: number, px: number, pz: number) => {
      this.x += nx * pen;
      this.z += nz * pen;
      const vn = this.vx * nx + this.vz * nz;
      if (vn < 0) {
        this.vx -= nx * vn * 1.25;
        this.vz -= nz * vn * 1.25;
        this.vx *= 0.93;
        this.vz *= 0.93;
        if (-vn > impact) {
          impact = -vn;
          ix = px;
          iz = pz;
        }
        // scrape the nose away from the wall
        const cross = (px - this.x) * nz - (pz - this.z) * nx;
        this.yaw -= clamp(cross * vn * 0.004, -0.06, 0.06);
      }
    };

    for (const [l, w] of pts) {
      const px = this.x + fx * this.halfL * l + rx * this.halfW * w;
      const pz = this.z + fz * this.halfL * l + rz * this.halfW * w;
      // building lots
      const bx = Math.floor(px / BLOCK) * BLOCK + BLOCK / 2;
      const bz = Math.floor(pz / BLOCK) * BLOCK + BLOCK / 2;
      const dx = px - bx, dz = pz - bz;
      const ex = LOT_HALF + 0.35 - Math.abs(dx), ez = LOT_HALF + 0.35 - Math.abs(dz);
      if (ex > 0 && ez > 0) {
        if (ex < ez) bounce(Math.sign(dx) || 1, 0, ex, px, pz);
        else bounce(0, Math.sign(dz) || 1, ez, px, pz);
      }
    }

    // posts: lamps + signal poles
    const circle = (cx: number, cz: number, r: number) => {
      const dx = cx - this.x, dz = cz - this.z;
      const lz = dx * fx + dz * fz, lx = dx * rx + dz * rz;
      const qx = clamp(lx, -this.halfW, this.halfW), qz = clamp(lz, -this.halfL, this.halfL);
      const ox = lx - qx, oz = lz - qz;
      const d = Math.hypot(ox, oz);
      if (d < r && d > 1e-4) {
        const nx = -(rx * ox + fx * oz) / d, nz = -(rz * ox + fz * oz) / d;
        bounce(nx, nz, r - d, cx, cz);
      }
    };
    const kx = Math.round(this.x / BLOCK) * BLOCK;
    const kz = Math.round(this.z / BLOCK) * BLOCK;
    const sx = Math.floor(this.z / BLOCK) * BLOCK;
    const sz = Math.floor(this.x / BLOCK) * BLOCK;
    for (const side of [-1, 1]) {
      for (const at of LAMP_ALONG) {
        circle(kx + side * LAMP_OFFSET, sx + at, 0.18);
        circle(sz + at, kz + side * LAMP_OFFSET, 0.18);
      }
      for (const side2 of [-1, 1]) circle(kx + side * (ROAD_HALF + 0.6), kz + side2 * (ROAD_HALF + 0.6), 0.22);
    }

    const ax = Math.abs(mod(this.x + BLOCK / 2, BLOCK) - BLOCK / 2);
    const az = Math.abs(mod(this.z + BLOCK / 2, BLOCK) - BLOCK / 2);
    this.onSidewalk = ax > ROAD_HALF && az > ROAD_HALF;
    return { impact, x: ix, z: iz };
  }
}
