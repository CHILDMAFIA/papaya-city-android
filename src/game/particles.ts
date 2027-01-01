import * as THREE from "three";

const MAX = 1600;

class Pool {
  points: THREE.Points;
  private pos = new Float32Array(MAX * 3);
  private col = new Float32Array(MAX * 4);
  private size = new Float32Array(MAX);
  private vel = new Float32Array(MAX * 3);
  private life = new Float32Array(MAX);
  private max = new Float32Array(MAX);
  private base = new Float32Array(MAX * 4); // size, grow, gravity, drag
  private alpha = new Float32Array(MAX);
  private next = 0;
  uniforms = { uScale: { value: 800 } };

  constructor(additive: boolean) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aColor", new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aSize", new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: /* glsl */ `
attribute vec4 aColor; attribute float aSize; varying vec4 vColor; varying float vSeed;
uniform float uScale;
void main(){
  vec4 mv = modelViewMatrix * vec4(position,1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = min(420.0, aSize * uScale / max(0.1, -mv.z));
  vColor = aColor; vSeed = float(gl_VertexID);
  vColor.a *= smoothstep(0.4, 2.5, -mv.z);
}`,
      fragmentShader: /* glsl */ `
varying vec4 vColor; varying float vSeed;
float h(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
void main(){
  vec2 p = gl_PointCoord*2.0-1.0;
  float d = dot(p,p);
  if(d > 1.0) discard;
  float a = (1.0-d)*(1.0-d);
  ${additive ? "" : "a *= 0.45 + 1.1*n(p*2.4 + vSeed*0.37);"}
  gl_FragColor = vec4(vColor.rgb, clamp(a*vColor.a,0.0,1.0));
}`,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  emit(
    x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number,
    size: number, grow: number, r: number, g: number, b: number, a: number, gravity = 0, drag = 0,
  ) {
    const i = this.next;
    this.next = (this.next + 1) % MAX;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.col.set([r, g, b, 0], i * 4);
    this.alpha[i] = a;
    this.life[i] = life;
    this.max[i] = life;
    this.base.set([size, grow, gravity, drag], i * 4);
  }

  update(dt: number) {
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) {
        this.size[i] = 0;
        continue;
      }
      this.life[i] -= dt;
      const [s, grow, grav, drag] = [this.base[i * 4], this.base[i * 4 + 1], this.base[i * 4 + 2], this.base[i * 4 + 3]];
      const f = Math.exp(-drag * dt);
      const v = i * 3;
      this.vel[v] *= f;
      this.vel[v + 1] = this.vel[v + 1] * f - grav * dt;
      this.vel[v + 2] *= f;
      this.pos[v] += this.vel[v] * dt;
      this.pos[v + 1] += this.vel[v + 1] * dt;
      this.pos[v + 2] += this.vel[v + 2] * dt;
      if (this.pos[v + 1] < 0.03 && grav > 0) {
        this.pos[v + 1] = 0.03;
        this.vel[v + 1] *= -0.35;
      }
      const age = 1 - this.life[i] / this.max[i];
      this.size[i] = s + grow * age;
      this.col[i * 4 + 3] = this.alpha[i] * Math.min(1, age * 7) * Math.max(0, 1 - age);
    }
    const a = this.points.geometry.attributes;
    a.position.needsUpdate = true;
    a.aColor.needsUpdate = true;
    a.aSize.needsUpdate = true;
  }
}

export class Rain {
  lines: THREE.LineSegments;
  uniforms = { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uColor: { value: new THREE.Color(0.35, 0.42, 0.55) } };

  constructor(n = 3500) {
    const pos = new Float32Array(n * 6);
    const end = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const x = Math.random() * 50, y = Math.random() * 24, z = Math.random() * 50;
      pos.set([x, y, z, x, y, z], i * 6);
      end[i * 2 + 1] = 1;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aEnd", new THREE.BufferAttribute(end, 1));
    const m = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
attribute float aEnd; uniform float uTime; uniform vec3 uCam; varying float vA;
void main(){
  vec3 p = position;
  p.y = mod(p.y - uTime*19.0, 24.0);
  p.xz = mod(p.xz - uCam.xz + 25.0, 50.0) - 25.0 + uCam.xz;
  p.y += aEnd*0.62; p.x += aEnd*0.05;
  vA = (1.0-aEnd)*0.6 + 0.1;
  gl_Position = projectionMatrix * viewMatrix * vec4(p,1.0);
}`,
      fragmentShader: "uniform vec3 uColor; varying float vA; void main(){ gl_FragColor = vec4(uColor, vA*0.55); }",
    });
    this.lines = new THREE.LineSegments(g, m);
    this.lines.frustumCulled = false;
    this.lines.visible = false;
  }
}

export class Particles {
  glow = new Pool(true);
  smoke = new Pool(false);
  rain = new Rain();
  group = new THREE.Group();
  private acc = 0;

  constructor() {
    this.group.add(this.smoke.points, this.glow.points, this.rain.lines);
  }

  setScale(pixelHeight: number, fov: number) {
    const s = pixelHeight / (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2));
    this.glow.uniforms.uScale.value = s;
    this.smoke.uniforms.uScale.value = s;
  }

  tyreSmoke(x: number, z: number, vx: number, vz: number, tint: THREE.Color) {
    this.smoke.emit(
      x + (Math.random() - 0.5) * 0.4, 0.15, z + (Math.random() - 0.5) * 0.4,
      vx * 0.15 + (Math.random() - 0.5) * 1.2, 0.5 + Math.random() * 0.9, vz * 0.15 + (Math.random() - 0.5) * 1.2,
      1.3 + Math.random(), 0.45, 2.6, tint.r, tint.g, tint.b, 0.32, -0.1, 1.2,
    );
  }

  spray(x: number, z: number, vx: number, vz: number) {
    this.smoke.emit(
      x, 0.12, z, vx * 0.55 + (Math.random() - 0.5) * 1.5, 0.8 + Math.random() * 1.4, vz * 0.55 + (Math.random() - 0.5) * 1.5,
      0.55, 0.25, 1.2, 0.35, 0.38, 0.45, 0.22, 3, 2,
    );
  }

  sparks(x: number, y: number, z: number, n: number) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.28, s = 2 + Math.random() * 9;
      this.glow.emit(x, y, z, Math.cos(a) * s, Math.random() * 6, Math.sin(a) * s, 0.35 + Math.random() * 0.7, 0.09, -0.06, 14, 6 + Math.random() * 4, 1.2, 1, 14, 0.6);
    }
  }

  backfire(x: number, y: number, z: number, vx: number, vz: number, bx: number, bz: number) {
    for (let i = 0; i < 9; i++) {
      const s = 2 + Math.random() * 5;
      const blue = i < 3;
      this.glow.emit(
        x, y, z, vx + bx * s + (Math.random() - 0.5), (Math.random() - 0.4) * 0.8, vz + bz * s + (Math.random() - 0.5),
        0.07 + Math.random() * 0.12, 0.22, blue ? -0.05 : 0.35, blue ? 1.5 : 12, blue ? 3 : 4.2, blue ? 12 : 0.6, 0.9, 0, 3,
      );
    }
  }

  /** Steam vents and drifting motes around the player. */
  ambient(dt: number, cam: THREE.Vector3, px: number, pz: number, motes: THREE.Color, vents: [number, number][]) {
    this.acc += dt;
    while (this.acc > 0.05) {
      this.acc -= 0.05;
      for (const [x, z] of vents) {
        if (Math.random() < 0.55 && Math.hypot(x - px, z - pz) < 90) {
          this.smoke.emit(
            x + (Math.random() - 0.5) * 0.5, 0.1, z + (Math.random() - 0.5) * 0.5,
            0.25 + (Math.random() - 0.5) * 0.3, 0.9 + Math.random() * 0.7, (Math.random() - 0.5) * 0.3,
            2.8, 0.5, 2.4, 0.5, 0.46, 0.5, 0.17, -0.08, 0.2,
          );
        }
      }
      for (let i = 0; i < 2; i++) {
        this.glow.emit(
          cam.x + (Math.random() - 0.5) * 34, 0.3 + Math.random() * 5, cam.z + (Math.random() - 0.5) * 34,
          (Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.25, (Math.random() - 0.5) * 0.4,
          3.5, 0.035, 0, motes.r, motes.g, motes.b, 0.7,
        );
      }
    }
  }

  update(dt: number, cam: THREE.Vector3) {
    this.glow.update(dt);
    this.smoke.update(dt);
    this.rain.uniforms.uTime.value += dt;
    this.rain.uniforms.uCam.value.copy(cam);
  }
}
