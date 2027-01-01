import * as THREE from "three";
import {
  BLOCK, LAMP_ALONG, LAMP_ARM, LAMP_OFFSET, LOT_HALF, LAYER_NO_REFLECT, clamp, lerp, mod,
  type Effects, type Grade, type Quality, type TimeOfDay, type TrafficDensity,
} from "./constants";
import { City, CityMaterials } from "./city";
import { Ground, PlanarReflector } from "./ground";
import { McLaren } from "./mclaren";
import { Traffic, signalsAt } from "./traffic";
import { LIGHTING, Sky, type Lighting } from "./sky";
import { LAMP_COUNT, PostFX } from "./postfx";
import { Particles } from "./particles";
import { GameAudio } from "./audio";
import { Player, type Controls } from "./player";

export interface Settings {
  effects: Effects;
  time: TimeOfDay;
  density: TrafficDensity;
  quality: Quality;
  grade: Grade;
  paint: number;
}

export interface Hud {
  speed: number;
  gear: string;
  rpm: number;
  score: number;
  combo: number;
  timer: number;
  targetDist: number;
  targetAngle: number;
  fps: number;
  camera: string;
  photo: boolean;
  paused: boolean;
  message: { id: number; title: string; sub: string } | null;
}

const DENSITY: Record<TrafficDensity, number> = { light: 90, heavy: 190, gridlock: 240 };

const QUALITY: Record<Quality, { ratio: number; samples: number; refl: number; ao: number; shadow: number; walk: number }> = {
  low: { ratio: 1, samples: 2, refl: 0.3, ao: 8, shadow: 1024, walk: 0.7 },
  medium: { ratio: 1, samples: 2, refl: 0.45, ao: 10, shadow: 2048, walk: 0.35 },
  high: { ratio: 1.5, samples: 4, refl: 0.55, ao: 14, shadow: 2048, walk: 0.24 },
};

const CAMERAS = ["Chase", "Close", "Hood", "Cinematic", "Drone"];
const nextFrame = () => new Promise<void>((r) => setTimeout(r, 0));

export class Game {
  input = { left: false, right: false, gas: false, brake: false, hand: false };
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(60, 1, 0.25, 1200);
  private sun = new THREE.DirectionalLight(0xffffff, 3);
  private hemi = new THREE.HemisphereLight(0xffffff, 0x222222, 1);
  private fog = new THREE.FogExp2(0x000000, 0);
  private sky!: Sky;
  private env: THREE.Texture | null = null;
  private skyTex: THREE.Texture | null = null;
  private materials = new CityMaterials();
  private city!: City;
  private ground!: Ground;
  private reflector!: PlanarReflector;
  private car!: McLaren;
  private traffic!: Traffic;
  private particles!: Particles;
  private post!: PostFX;
  private audio = new GameAudio();
  player = new Player();
  private beacon = new THREE.Group();
  private target = new THREE.Vector2();
  private timer = 60;
  private keys = new Set<string>();
  private raf = 0;
  private last = 0;
  private time = 2;
  private mode: "menu" | "drive" = "menu";
  private paused = false;
  private camMode = 0;
  private photo = false;
  private camYaw = 0;
  private camLift = 0;
  private camPos = new THREE.Vector3(6, 2, 38);
  private camLook = new THREE.Vector3();
  private shake = 0;
  private flash = 0;
  private score = 0;
  private combo = 1;
  private comboTimer = 0;
  private message: Hud["message"] = null;
  private messageTimer = 0;
  private msgId = 0;
  private hudTimer = 0;
  private fps = 60;
  private frameTime = 1 / 60;
  private scale = 1;
  private scaleTimer = -5; // ignore shader warm-up before judging frame rate
  private upscaleHold = 0;
  private intro = 1; // menu -> chase camera blend
  private introPos = new THREE.Vector3();
  private introLook = new THREE.Vector3();
  private lampPositions = Array.from({ length: LAMP_COUNT }, () => new THREE.Vector3());
  private minimap: HTMLCanvasElement | null = null;
  private lighting: Lighting = LIGHTING.sunset;
  private disposed = false;
  private ready = false;

  constructor(private container: HTMLElement, private settings: Settings, private onHud: (h: Hud) => void) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance", stencil: false });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.toneMapping = THREE.NoToneMapping;
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.cssText = "width:100%;height:100%;display:block";
  }

  async init(progress: (f: number, label: string) => void) {
    const step = async (f: number, label: string) => {
      progress(f, label);
      await nextFrame();
      await nextFrame();
      if (this.disposed) throw new Error("disposed");
    };
    const q = QUALITY[this.settings.quality];
    await step(0.04, "Painting the HDRI sky");
    this.sky = new Sky(this.renderer);
    await step(0.1, "Laying wet asphalt");
    this.ground = new Ground();
    await step(0.2, "Generating facades & neon");
    this.materials.build();
    await step(0.34, "Raising the skyline");
    this.city = new City(this.materials, q.walk);
    await this.city.build((f) => step(0.34 + f * 0.4, "Raising the skyline"));
    await step(0.78, "Machining the McLaren");
    this.car = new McLaren();
    await step(0.86, "Filling the streets with traffic");
    this.traffic = new Traffic();
    this.particles = new Particles();

    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -75;
    sc.right = sc.top = 75;
    sc.near = 10;
    sc.far = 700;
    this.sun.shadow.bias = -0.0003;
    this.sun.shadow.normalBias = 0.05;
    this.sun.shadow.mapSize.set(q.shadow, q.shadow);

    this.car.root.traverse((o) => o.layers.enable(0));
    this.particles.group.traverse((o) => o.layers.set(LAYER_NO_REFLECT));

    // checkpoint beacon
    const beamMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 } },
      vertexShader: "varying vec2 vUv; void main(){ vUv=uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
      fragmentShader: "varying vec2 vUv; uniform float uTime; void main(){ float a = pow(1.0-vUv.y, 2.2); float s = 0.6+0.4*sin(vUv.y*90.0 - uTime*6.0); gl_FragColor = vec4(vec3(0.15,2.2,2.6), a*s*0.5); }",
    });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(5, 5, 60, 40, 1, true), beamMat);
    beam.position.y = 30;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(6, 0.14, 8, 64), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 5, 6) }));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.25;
    this.beacon.add(beam, ring);

    this.scene.add(this.sun, this.sun.target, this.hemi, this.ground.mesh, this.city.group, this.car.root, this.traffic.group, this.particles.group, this.beacon);
    this.scene.fog = this.fog;
    this.camera.layers.enable(LAYER_NO_REFLECT);
    this.sun.shadow.camera.layers.enableAll();

    this.reflector = new PlanarReflector(16, 16);
    this.ground.uniforms.uReflMap.value = this.reflector.target.texture;
    this.post = new PostFX(this.renderer, q.samples);
    this.post.aoSamples = q.ao;

    await step(0.93, "Lighting the city");
    this.car.setColor(this.settings.paint);
    this.applyTime();
    this.applyEffects();
    this.post.setGrade(this.settings.grade);
    this.resize();
    this.city.update(this.player.x, this.player.z);
    this.traffic.reset(DENSITY[this.settings.density], this.player.x, this.player.z);
    this.newTarget(true);
    this.bind();
    await step(0.98, "Compiling shaders");
    this.ready = true;
    this.frame(performance.now());
    progress(1, "Ready");
  }

  // ------------------------------------------------------------ settings
  private applyTime() {
    const l = (this.lighting = LIGHTING[this.settings.time]);
    const maps = this.sky.render(l);
    this.env = maps.environment;
    this.skyTex = maps.background;
    this.sun.color.copy(l.sunColor);
    this.sun.intensity = l.sunIntensity;
    this.hemi.color.copy(l.hemiSky);
    this.hemi.groundColor.copy(l.hemiGround);
    this.materials.applyLighting(l);
    this.traffic.setLights(l.lamps);
    this.ground.uniforms.uLamp.value = l.lamps;
    this.fog.color.copy(l.fogColor).lerp(l.fogSunColor, 0.12);
    this.applyEnv();
  }

  private applyEnv() {
    const l = this.lighting;
    const on = this.settings.effects.hdri;
    this.scene.background = on ? this.skyTex : l.horizon.clone().lerp(l.zenith, 0.6);
    this.scene.environment = on ? this.env : null;
    this.scene.environmentIntensity = l.envIntensity;
    this.hemi.intensity = l.hemiIntensity * (on ? 1 : 2);
    this.car.setEnv(on ? this.env : null, l.envIntensity);
    this.traffic.setEnv(on ? this.env : null, l.envIntensity);
  }

  private applyEffects() {
    const fx = this.settings.effects;
    this.car.setClearCoat(fx.clearCoat);
    this.traffic.setClearCoat(fx.clearCoat);
    this.car.setDisplacement(fx.displacement);
    this.materials.setDisplacement(fx.displacement);
    this.materials.setRoughnessMaps(fx.roughnessMap);
    const g = this.ground.uniforms;
    g.uRoughOn.value = fx.roughnessMap ? 1 : 0;
    g.uRefl.value = fx.reflections ? 1 : 0;
    g.uEnvSpec.value = fx.reflections ? 0.25 : 0.7;
    g.uRain.value = fx.rain ? 1 : 0;
    g.uWet.value = fx.rain ? 1 : 0.8;
    this.particles.rain.lines.visible = fx.rain;
    this.particles.group.visible = fx.particles || fx.rain;
    this.particles.glow.points.visible = fx.particles;
    this.particles.smoke.points.visible = fx.particles;
    this.applyEnv();
  }

  setSettings(next: Settings) {
    const prev = this.settings;
    this.settings = next;
    if (!this.ready) return;
    if (next.paint !== prev.paint) this.car.setColor(next.paint);
    if (next.time !== prev.time) this.applyTime();
    if (next.effects !== prev.effects) this.applyEffects();
    if (next.grade !== prev.grade) this.post.setGrade(next.grade);
    if (next.density !== prev.density) this.traffic.reset(DENSITY[next.density], this.player.x, this.player.z);
    if (next.quality !== prev.quality) {
      const q = QUALITY[next.quality];
      this.post.dispose();
      this.post = new PostFX(this.renderer, q.samples);
      this.post.aoSamples = q.ao;
      this.post.setGrade(next.grade);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
      this.sun.shadow.mapSize.set(q.shadow, q.shadow);
      this.scale = 1;
      this.resize();
    }
  }

  setMinimap(c: HTMLCanvasElement | null) {
    this.minimap = c;
  }

  drive() {
    if (this.mode === "menu") {
      this.intro = 0;
      this.introPos.copy(this.camPos);
      this.introLook.copy(this.camLook);
    }
    this.mode = "drive";
    this.paused = false;
    this.audio.start();
    this.timer = 60;
    this.score = 0;
    this.combo = 1;
    this.camYaw = this.player.yaw;
    this.post.resetHistory();
    this.newTarget(true);
    this.say("HIT THE STREETS", "Follow the cyan beacon · thread the traffic for near-miss points");
  }

  setPaused(p: boolean) {
    this.paused = p;
    if (p) this.audio.suspend();
    else if (this.mode === "drive") this.audio.start();
    this.emitHud();
  }

  cycleCamera() {
    this.camMode = (this.camMode + 1) % CAMERAS.length;
    this.post.resetHistory();
  }

  togglePhoto() {
    this.photo = !this.photo;
  }

  resetCar() {
    this.player.reset();
    this.camYaw = this.player.yaw;
    this.post.resetHistory();
  }

  horn() {
    this.audio.horn(true);
  }

  toggleMute() {
    this.audio.setMuted(!this.audio.muted);
    return this.audio.muted;
  }

  private say(title: string, sub = "", dur = 2.6) {
    this.message = { id: ++this.msgId, title, sub };
    this.messageTimer = dur;
  }

  private newTarget(first = false) {
    const p = this.player;
    const kx = Math.round(p.x / BLOCK), kz = Math.round(p.z / BLOCK);
    let tx: number, tz: number;
    if (first) {
      tx = kx * BLOCK;
      tz = (kz + 3) * BLOCK;
    } else {
      const dx = Math.floor(Math.random() * 9) - 4;
      let dz = Math.floor(Math.random() * 9) - 4;
      if (Math.abs(dx) + Math.abs(dz) < 3) dz += dz >= 0 ? 3 : -3;
      tx = (kx + dx) * BLOCK;
      tz = (kz + dz) * BLOCK;
    }
    this.target.set(tx, tz);
    const dist = Math.abs(tx - p.x) + Math.abs(tz - p.z);
    this.timer = Math.max(this.timer, 0) * 0.35 + 14 + dist / 14;
    this.beacon.position.set(tx, 0, tz);
  }

  // ------------------------------------------------------------ input
  private onKey = (e: KeyboardEvent) => {
    const down = e.type === "keydown";
    const k = e.key.toLowerCase();
    if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(k)) {
      if (this.mode === "drive") e.preventDefault();
    }
    if (down) {
      this.keys.add(k);
      if (e.repeat || this.mode !== "drive") return;
      if (k === "c") this.cycleCamera();
      if (k === "p") this.togglePhoto();
      if (k === "r") this.resetCar();
      if (k === "h") this.horn();
      if (k === "m") this.toggleMute();
    } else this.keys.delete(k);
  };

  private onBlur = () => {
    this.keys.clear();
    Object.assign(this.input, { left: false, right: false, gas: false, brake: false, hand: false });
  };

  private bind() {
    window.addEventListener("keydown", this.onKey);
    window.addEventListener("keyup", this.onKey);
    window.addEventListener("blur", this.onBlur);
    window.addEventListener("resize", this.resize);
  }

  private controls(): Controls {
    const k = this.keys;
    const i = this.input;
    let throttle = k.has("w") || k.has("arrowup") || i.gas ? 1 : 0;
    let brake = k.has("s") || k.has("arrowdown") || i.brake ? 1 : 0;
    let steer = (k.has("a") || k.has("arrowleft") || i.left ? 1 : 0) - (k.has("d") || k.has("arrowright") || i.right ? 1 : 0);
    let handbrake = k.has(" ") || i.hand;
    const pad = navigator.getGamepads?.()[0];
    if (pad) {
      if (Math.abs(pad.axes[0]) > 0.12) steer = -pad.axes[0];
      throttle = Math.max(throttle, pad.buttons[7]?.value ?? 0);
      brake = Math.max(brake, pad.buttons[6]?.value ?? 0);
      handbrake = handbrake || !!pad.buttons[0]?.pressed;
    }
    return { throttle, brake, steer, handbrake };
  }

  private resize = () => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const q = QUALITY[this.settings.quality];
    // cap the internal resolution so big screens stay playable
    let ratio = Math.min(window.devicePixelRatio || 1, q.ratio);
    const maxPixels = this.settings.quality === "high" ? 2560 * 1440 : this.settings.quality === "medium" ? 1920 * 1080 : 1280 * 720;
    ratio = Math.min(ratio, Math.sqrt(maxPixels / (w * h))) * this.scale;
    this.renderer.setPixelRatio(1);
    const rw = Math.max(2, Math.floor(w * ratio)), rh = Math.max(2, Math.floor(h * ratio));
    this.renderer.setSize(rw, rh, false);
    this.post?.setSize(rw, rh);
    this.reflector?.setSize(Math.max(2, Math.floor(rw * q.refl)), Math.max(2, Math.floor(rh * q.refl)));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  };

  // ------------------------------------------------------------ loop
  private frame = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    const raw = this.last ? (now - this.last) / 1000 : 1 / 60;
    this.last = now;
    const dt = Math.min(raw, 1 / 24);
    this.frameTime = raw;
    this.fps = lerp(this.fps, 1 / Math.max(raw, 1e-3), 0.05);
    this.adaptResolution(raw);
    if (!this.paused) this.update(dt);
    this.render(this.paused ? 0 : dt);
  };

  private adaptResolution(dt: number) {
    this.scaleTimer += Math.min(dt, 0.25);
    if (this.scaleTimer < 2.5 || document.hidden) return;
    this.scaleTimer = 0;
    this.upscaleHold--;
    if (this.fps < 38 && this.scale > 0.55) {
      this.scale = Math.max(0.55, this.scale - 0.12);
      this.upscaleHold = 8;
      this.resize();
    } else if (this.fps > 57 && this.scale < 1 && this.upscaleHold <= 0) {
      this.scale = Math.min(1, this.scale + 0.08);
      this.resize();
    }
  }

  private update(dt: number) {
    this.time += dt;
    const p = this.player;
    const fx = this.settings.effects;
    const driving = this.mode === "drive";
    const c: Controls = driving ? this.controls() : { throttle: 0, brake: 0, steer: 0, handbrake: false };

    // sub-step physics for stable high speed collisions
    let shifted = false;
    let impact = 0, ix = 0, iz = 0, near = 0;
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    for (let i = 0; i < steps; i++) {
      p.update(dt / steps, c, fx.rain);
      shifted = shifted || p.shifted;
      const w = p.collideWorld();
      const t = this.traffic.collide(p);
      if (w.impact > impact) [impact, ix, iz] = [w.impact, w.x, w.z];
      if (t.impact > impact) [impact, ix, iz] = [t.impact, t.x, t.z];
      near = Math.max(near, t.nearMiss);
    }

    const signals = signalsAt(this.time);
    this.materials.setSignals(signals.ns, signals.ew);
    const tr = this.traffic.update(dt, p, signals, this.camera);
    if (tr.honk > 0 && driving) this.audio.horn(false, tr.honk);

    if (impact > 2) {
      this.shake = Math.min(1, this.shake + impact * 0.05);
      this.particles.sparks(ix, 0.55, iz, Math.min(60, Math.floor(impact * 4)));
      if (driving) this.audio.crash(impact);
      if (impact > 5) {
        this.flash = Math.min(0.6, impact * 0.03);
        if (this.combo > 1) this.say("COMBO LOST", "", 1.2);
        this.combo = 1;
        this.score = Math.max(0, this.score - Math.round(impact * 10));
      }
    }

    if (driving) {
      if (near > 0) {
        const pts = Math.round((60 + near * 140) * this.combo * (p.speed / 40));
        this.score += pts;
        this.say("NEAR MISS", `+${pts}  ·  x${this.combo}`, 1.4);
        this.combo = Math.min(10, this.combo + 1);
        this.comboTimer = 6;
        this.audio.whoosh();
      }
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) this.combo = 1;
      this.score += p.speed > 25 ? (p.speed - 25) * dt * 1.5 : 0;
      this.timer -= dt;
      if (Math.hypot(this.target.x - p.x, this.target.y - p.z) < 10) {
        const bonus = 1000 + Math.round(this.timer * 40);
        this.score += bonus;
        this.audio.chime();
        this.say("CHECKPOINT", `+${bonus}`);
        this.newTarget();
      } else if (this.timer <= 0) {
        this.timer = 0;
        this.combo = 1;
        this.say("TIME UP", "New destination marked");
        this.newTarget();
      }
    }
    this.messageTimer -= dt;
    if (this.messageTimer <= 0) this.message = null;

    // ---------------- visuals
    this.car.root.position.set(p.x, p.onSidewalk ? 0.13 : 0, p.z);
    this.car.root.rotation.y = p.yaw;
    this.car.update(dt, p.forward, p.steer, p.braking, p.pitch, p.roll, this.lighting.headlights);
    this.car.root.updateMatrixWorld(true);
    this.city.update(p.x, p.z);
    this.ground.update(p.x, p.z);
    this.ground.uniforms.uTime.value = this.time;
    this.materials.signalColors[6].setRGB(Math.sin(this.time * 4) > 0.3 ? 12 : 0.4, 0.15, 0.1);

    this.emitParticles(dt, c, shifted);
    this.updateCamera(dt);

    const beam = this.beacon.children[0] as THREE.Mesh;
    (beam.material as THREE.ShaderMaterial).uniforms.uTime.value = this.time;
    this.beacon.visible = driving && !this.photo;

    if (driving) this.audio.update(p.rpm, c.throttle, p.speed, p.slip, fx.rain);

    // sun & shadow follow the action, snapped to shadow texels to stop shimmering
    const fwdx = Math.sin(this.camYaw), fwdz = Math.cos(this.camYaw);
    const focus = new THREE.Vector3(p.x + fwdx * 30, 0, p.z + fwdz * 30);
    const dir = this.lighting.sunDir;
    const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir).normalize();
    const up = new THREE.Vector3().crossVectors(dir, right).normalize();
    const texel = 150 / this.sun.shadow.mapSize.x;
    const a = focus.dot(right), b = focus.dot(up);
    focus.addScaledVector(right, Math.round(a / texel) * texel - a).addScaledVector(up, Math.round(b / texel) * texel - b);
    this.sun.target.position.copy(focus);
    this.sun.position.copy(focus).addScaledVector(dir, 350);

    this.flash = Math.max(0, this.flash - dt * 1.4);
    this.shake = Math.max(0, this.shake - dt * 1.8);

    this.hudTimer -= dt;
    if (this.hudTimer <= 0) {
      this.hudTimer = 0.066;
      this.emitHud();
      this.drawMinimap();
    }
  }

  private emitParticles(dt: number, c: Controls, shifted: boolean) {
    const p = this.player;
    const fx = this.settings.effects;
    const fwx = Math.sin(p.yaw), fwz = Math.cos(p.yaw);
    const rx = -fwz, rz = fwx;
    const wheel = (along: number, side: number): [number, number] => [p.x + fwx * along + rx * side, p.z + fwz * along + rz * side];
    if (fx.particles) {
      const smokeTint = this.settings.time === "night" ? new THREE.Color(0.3, 0.27, 0.36) : new THREE.Color(0.72, 0.68, 0.68);
      if (p.slip > 4 && (p.speed > 2 || c.throttle > 0)) {
        for (const s of [-0.82, 0.82]) {
          this.particles.tyreSmoke(...wheel(-1.35, s), p.vx, p.vz, smokeTint);
          if (p.slip > 8) this.particles.tyreSmoke(...wheel(-1.5, s), p.vx * 2, p.vz * 2, smokeTint);
        }
      }
      if ((fx.rain || p.speed > 32) && p.speed > 8 && Math.random() < (fx.rain ? 0.95 : 0.3)) {
        for (const s of [-0.85, 0.85]) this.particles.spray(...wheel(-1.75, s), p.vx, p.vz);
      }
      if (shifted || (c.throttle === 0 && p.rpm > 6200 && p.speed > 20 && Math.random() < dt * 3)) {
        for (const e of this.car.exhaust) {
          const w = e.clone().applyMatrix4(this.car.root.matrixWorld);
          this.particles.backfire(w.x, w.y, w.z, p.vx, p.vz, -fwx, -fwz);
        }
        this.audio.pop();
      }
      const vents: [number, number][] = [];
      const kx = Math.round(p.x / BLOCK), kz = Math.round(p.z / BLOCK);
      for (let i = -1; i <= 1; i++) {
        for (let j = -1; j <= 1; j++) {
          if (mod((kx + i) * 7 + (kz + j) * 3, 3) === 0) vents.push([(kx + i) * BLOCK + 4.5, (kz + j) * BLOCK + 27]);
          if (mod((kx + i) * 5 + (kz + j) * 11, 4) === 0) vents.push([(kx + i) * BLOCK + 33, (kz + j) * BLOCK - 5.5]);
        }
      }
      const motes = this.settings.time === "night" ? new THREE.Color(1.4, 0.5, 1.8) : new THREE.Color(2.4, 1.5, 0.7);
      this.particles.ambient(dt, this.camera.position, p.x, p.z, motes, vents);
    }
    this.particles.update(dt, this.camera.position);
  }

  private updateCamera(dt: number) {
    const p = this.player;
    const cam = this.camera;
    const speed = p.speed;
    let fov = 60;
    const carPos = this.car.root.position;

    if (this.mode === "menu") {
      const a = this.time * 0.09 + 2.35;
      const r = 6.6 + Math.sin(this.time * 0.13) * 0.8;
      this.camPos.set(p.x + Math.sin(a) * r, 1.25 + Math.sin(this.time * 0.17) * 0.4, p.z + Math.cos(a) * r);
      this.camLook.set(p.x, 0.65, p.z);
      fov = 46;
    } else {
      // aim between heading and travel direction so drifts read well
      let heading = p.yaw;
      if (speed > 4 && p.forward > 0) {
        const vyaw = Math.atan2(p.vx, p.vz);
        heading = p.yaw + Math.atan2(Math.sin(vyaw - p.yaw), Math.cos(vyaw - p.yaw)) * 0.5;
      }
      const diff = Math.atan2(Math.sin(heading - this.camYaw), Math.cos(heading - this.camYaw));
      this.camYaw += diff * Math.min(1, dt * 5.5);
      const fx = Math.sin(this.camYaw), fz = Math.cos(this.camYaw);
      const hx = Math.sin(p.yaw), hz = Math.cos(p.yaw);
      const look = this.keys.has("b") ? -1 : 1;
      const mode = CAMERAS[this.camMode];
      if (mode === "Chase" || mode === "Close") {
        const back = mode === "Chase" ? 6.7 : 5.0;
        const height = mode === "Chase" ? 2.15 : 1.45;
        const d = back + speed * 0.008 - p.accel * 0.025;
        this.camPos.set(p.x - fx * d * look, carPos.y + height, p.z - fz * d * look);
        this.camLook.set(p.x + fx * 4 * look, 0.85, p.z + fz * 4 * look);
        fov = 58 + Math.min(20, speed * 0.24);
      } else if (mode === "Hood") {
        this.camPos.set(p.x + hx * 0.55, carPos.y + 1.31, p.z + hz * 0.55);
        this.camLook.set(p.x + hx * 12 * look, 0.9, p.z + hz * 12 * look);
        fov = 68 + Math.min(18, speed * 0.2);
      } else if (mode === "Cinematic") {
        const a = this.time * 0.22;
        this.camPos.set(p.x + Math.sin(a) * 6.2, 0.75 + (Math.sin(a * 0.7) + 1) * 0.6, p.z + Math.cos(a) * 6.2);
        this.camLook.set(p.x, 0.65, p.z);
        fov = 48;
      } else {
        this.camPos.set(p.x - fx * 20, 34, p.z - fz * 20);
        this.camLook.set(p.x + fx * 8, 0, p.z + fz * 8);
        fov = 55;
      }
    }

    // keep the lens out of buildings
    if (this.camPos.y < 20) {
      const bx = Math.floor(this.camPos.x / BLOCK) * BLOCK + BLOCK / 2;
      const bz = Math.floor(this.camPos.z / BLOCK) * BLOCK + BLOCK / 2;
      const dx = this.camPos.x - bx, dz = this.camPos.z - bz;
      const lim = LOT_HALF - 0.5;
      const ex = lim - Math.abs(dx), ez = lim - Math.abs(dz);
      if (ex > 0 && ez > 0) {
        if (ex < ez) this.camPos.x = bx + Math.sign(dx) * lim;
        else this.camPos.z = bz + Math.sign(dz) * lim;
      }
    }

    // crane up over any vehicle that would otherwise swallow the camera
    let lift = 0;
    if (this.camPos.y < 6) {
      const vh = this.traffic.heightAt(this.camPos.x, this.camPos.z, 1.1);
      if (vh > 0) lift = Math.max(0, vh + 0.75 - this.camPos.y);
    }
    this.camLift += (lift - this.camLift) * Math.min(1, dt * (lift > this.camLift ? 9 : 2.5));
    this.camPos.y += this.camLift;

    let look = this.camLook;
    if (this.intro < 1) {
      this.intro = Math.min(1, this.intro + dt / 1.4);
      const k = this.intro * this.intro * (3 - 2 * this.intro);
      this.camPos.lerpVectors(this.introPos, this.camPos.clone(), k);
      look = this.introLook.clone().lerp(this.camLook, k);
    }

    const sh = this.shake * 0.16 + Math.max(0, speed - 45) * 0.00022;
    cam.position.copy(this.camPos);
    cam.position.x += (Math.random() - 0.5) * sh;
    cam.position.y += (Math.random() - 0.5) * sh;
    cam.lookAt(look);
    // portrait screens need a taller field of view to show the lanes either side
    if (cam.aspect < 1) fov = Math.min(92, fov + (1 - cam.aspect) * 30);
    if (Math.abs(cam.fov - fov) > 0.01) {
      cam.fov = lerp(cam.fov, fov, Math.min(1, dt * 4));
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld();
  }

  private updateLamps() {
    const cam = this.camera;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    const cx = cam.position.x + fwd.x * 24, cz = cam.position.z + fwd.z * 24;
    const list: [number, number, number][] = [];
    const kx = Math.round(cx / BLOCK), kz = Math.round(cz / BLOCK);
    const off = LAMP_OFFSET - LAMP_ARM;
    for (let k = -1; k <= 1; k++) {
      for (let s = -1; s <= 0; s++) {
        for (const at of LAMP_ALONG) {
          for (const side of [-off, off]) {
            const ax = (kx + k) * BLOCK + side, az = (Math.round(cz / BLOCK) + s) * BLOCK + at;
            list.push([ax, az, (ax - cx) ** 2 + (az - cz) ** 2]);
            const bz = (kz + k) * BLOCK + side, bx = (Math.round(cx / BLOCK) + s) * BLOCK + at;
            list.push([bx, bz, (bx - cx) ** 2 + (bz - cz) ** 2]);
          }
        }
      }
    }
    list.sort((a, b) => a[2] - b[2]);
    for (let i = 0; i < LAMP_COUNT; i++) this.lampPositions[i].set(list[i][0], 6.55, list[i][1]);
  }

  private render(dt: number) {
    if (!this.ready) return;
    const fx = this.settings.effects;
    const l = this.lighting;
    const r = this.renderer;
    const cam = this.camera;
    this.updateLamps();
    this.particles.setScale(this.post.sceneRT.height, cam.fov);

    if (fx.reflections) {
      // the mirrored pass uses cheap analytic fog to match the volumetrics
      this.fog.density = l.fogDensity * 0.85;
      this.reflector.render(r, this.scene, cam);
      this.ground.uniforms.uReflMatrix.value.copy(this.reflector.matrix);
    }
    this.fog.density = fx.volumetricFog ? 0 : l.fogDensity * 0.6;
    r.shadowMap.needsUpdate = true;
    r.setRenderTarget(this.post.sceneRT);
    r.clear();
    r.render(this.scene, cam);

    const dist = cam.position.distanceTo(this.car.root.position);
    this.post.render(fx, {
      camera: cam,
      sun: this.sun,
      sunDir: l.sunDir,
      carInverse: new THREE.Matrix4().copy(this.car.root.matrixWorld).invert(),
      fogColor: l.fogColor,
      fogSunColor: l.fogSunColor,
      fogDensity: l.fogDensity * (fx.rain ? 1.5 : 1),
      lampPositions: this.lampPositions,
      lampStrength: l.lamps,
      exposure: l.exposure,
      bloomStrength: l.bloom,
      rayStrength: l.rays,
      focus: Math.max(4, dist),
      dofStrength: this.photo ? 1.6 : this.mode === "menu" || this.camMode === 3 ? 1.0 : 0.62,
      speed: this.player.speed,
      time: this.time + dt,
      flash: this.flash,
      frameTime: this.frameTime,
    });
  }

  private emitHud() {
    const p = this.player;
    const dx = this.target.x - p.x, dz = this.target.y - p.z;
    const bearing = Math.atan2(dx, dz);
    this.onHud({
      speed: Math.round(p.speed * 3.6),
      gear: p.forward < -0.5 ? "R" : p.speed < 0.5 ? "N" : String(p.gear),
      rpm: p.rpm,
      score: Math.round(this.score),
      combo: this.combo,
      timer: this.timer,
      targetDist: Math.hypot(dx, dz),
      targetAngle: Math.atan2(Math.sin(this.camYaw - bearing), Math.cos(this.camYaw - bearing)),
      fps: Math.round(this.fps),
      camera: CAMERAS[this.camMode],
      photo: this.photo,
      paused: this.paused,
      message: this.message,
    });
  }

  private drawMinimap() {
    const c = this.minimap;
    if (!c) return;
    const g = c.getContext("2d")!;
    const S = c.width;
    const p = this.player;
    const scale = S / 240;
    g.clearRect(0, 0, S, S);
    g.save();
    g.beginPath();
    g.arc(S / 2, S / 2, S / 2, 0, Math.PI * 2);
    g.clip();
    g.fillStyle = "rgba(8,10,18,0.78)";
    g.fillRect(0, 0, S, S);
    g.translate(S / 2, S / 2);
    // heading-up: rotate so the camera's forward points to the top
    g.rotate(this.camYaw - Math.PI);
    g.scale(-scale, scale);
    g.scale(-1, 1);
    g.translate(-p.x, -p.z);
    g.strokeStyle = "rgba(148,163,200,0.38)";
    g.lineWidth = 18;
    const kx = Math.round(p.x / BLOCK), kz = Math.round(p.z / BLOCK);
    for (let i = -3; i <= 3; i++) {
      g.beginPath();
      g.moveTo((kx + i) * BLOCK, p.z - 250);
      g.lineTo((kx + i) * BLOCK, p.z + 250);
      g.moveTo(p.x - 250, (kz + i) * BLOCK);
      g.lineTo(p.x + 250, (kz + i) * BLOCK);
      g.stroke();
    }
    g.fillStyle = "#fbbf24";
    for (let i = 0; i < this.traffic.count; i++) {
      const t = this.traffic.cars[i];
      if (Math.abs(t.x - p.x) < 170 && Math.abs(t.z - p.z) < 170) g.fillRect(t.x - 2.2, t.z - 2.2, 4.4, 4.4);
    }
    // destination, clamped to the rim
    let tx = this.target.x - p.x, tz = this.target.y - p.z;
    const d = Math.hypot(tx, tz);
    if (d > 105) {
      tx *= 105 / d;
      tz *= 105 / d;
    }
    g.fillStyle = "#22d3ee";
    g.beginPath();
    g.arc(p.x + tx, p.z + tz, 7, 0, 7);
    g.fill();
    g.translate(p.x, p.z);
    g.rotate(-p.yaw);
    g.fillStyle = "#ff6a00";
    g.strokeStyle = "#fff";
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(0, 10);
    g.lineTo(6, -7);
    g.lineTo(0, -3);
    g.lineTo(-6, -7);
    g.closePath();
    g.fill();
    g.stroke();
    g.restore();
  }

  /** Used for automated visual checks. */
  debug(opts: { x?: number; z?: number; yaw?: number; cam?: number; speed?: number }) {
    this.intro = 1;
    const p = this.player;
    if (opts.x !== undefined) p.x = opts.x;
    if (opts.z !== undefined) p.z = opts.z;
    if (opts.yaw !== undefined) p.yaw = this.camYaw = opts.yaw;
    if (opts.cam !== undefined) this.camMode = clamp(opts.cam, 0, 4);
    this.post.resetHistory();
    if (opts.speed !== undefined) {
      p.vx = Math.sin(p.yaw) * opts.speed;
      p.vz = Math.cos(p.yaw) * opts.speed;
    }
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener("keydown", this.onKey);
    window.removeEventListener("keyup", this.onKey);
    window.removeEventListener("blur", this.onBlur);
    window.removeEventListener("resize", this.resize);
    this.audio.dispose();
    this.post?.dispose();
    this.reflector?.dispose();
    this.sky?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}
