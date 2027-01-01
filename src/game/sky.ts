import * as THREE from "three";
import type { TimeOfDay } from "./constants";

export interface Lighting {
  sunDir: THREE.Vector3;
  sunColor: THREE.Color;
  sunIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  envIntensity: number;
  exposure: number;
  fogColor: THREE.Color;
  fogSunColor: THREE.Color;
  fogDensity: number;
  windowGlow: number;
  neonGlow: number;
  lamps: number; // 0..1 street lamps on
  headlights: number;
  bloom: number;
  rays: number;
  // sky shader
  zenith: THREE.Color;
  horizon: THREE.Color;
  sunDisc: THREE.Color;
  cloudLit: THREE.Color;
  cloudDark: THREE.Color;
  cloudCover: number;
  stars: number;
}

const dir = (azDeg: number, elDeg: number) => {
  const az = THREE.MathUtils.degToRad(azDeg);
  const el = THREE.MathUtils.degToRad(elDeg);
  // azimuth measured from +Z towards +X
  return new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).normalize();
};
const C = (r: number, g: number, b: number) => new THREE.Color(r, g, b);

export const LIGHTING: Record<TimeOfDay, Lighting> = {
  sunset: {
    sunDir: dir(-7, 13),
    sunColor: C(1.0, 0.56, 0.27),
    sunIntensity: 3.8,
    hemiSky: C(0.36, 0.44, 0.75),
    hemiGround: C(0.35, 0.2, 0.14),
    hemiIntensity: 0.95,
    envIntensity: 1.0,
    exposure: 1.06,
    fogColor: C(0.2, 0.16, 0.24),
    fogSunColor: C(1.25, 0.58, 0.24),
    fogDensity: 0.0036,
    windowGlow: 1.1,
    neonGlow: 2.6,
    lamps: 0.55,
    headlights: 0.35,
    bloom: 0.58,
    rays: 0.36,
    zenith: C(0.07, 0.14, 0.38),
    horizon: C(1.15, 0.48, 0.24),
    sunDisc: C(40, 20, 7),
    cloudLit: C(1.5, 0.55, 0.3),
    cloudDark: C(0.16, 0.1, 0.24),
    cloudCover: 0.5,
    stars: 0,
  },
  night: {
    sunDir: dir(-12, 26),
    sunColor: C(0.45, 0.58, 1.0),
    sunIntensity: 0.55,
    hemiSky: C(0.16, 0.2, 0.42),
    hemiGround: C(0.24, 0.12, 0.18),
    hemiIntensity: 0.65,
    envIntensity: 0.9,
    exposure: 1.15,
    fogColor: C(0.045, 0.032, 0.075),
    fogSunColor: C(0.06, 0.08, 0.17),
    fogDensity: 0.0045,
    windowGlow: 1.7,
    neonGlow: 3.4,
    lamps: 1,
    headlights: 1,
    bloom: 1.05,
    rays: 0.35,
    zenith: C(0.004, 0.007, 0.022),
    horizon: C(0.16, 0.06, 0.14),
    sunDisc: C(5, 5.5, 7),
    cloudLit: C(0.12, 0.07, 0.14),
    cloudDark: C(0.012, 0.012, 0.028),
    cloudCover: 0.48,
    stars: 1,
  },
  day: {
    sunDir: dir(-24, 46),
    sunColor: C(1.0, 0.93, 0.82),
    sunIntensity: 3.6,
    hemiSky: C(0.6, 0.74, 1.0),
    hemiGround: C(0.35, 0.3, 0.25),
    hemiIntensity: 1.35,
    envIntensity: 1.1,
    exposure: 1.08,
    fogColor: C(0.4, 0.55, 0.78),
    fogSunColor: C(0.95, 0.86, 0.68),
    fogDensity: 0.0015,
    windowGlow: 0.12,
    neonGlow: 1.1,
    lamps: 0,
    headlights: 0,
    bloom: 0.4,
    rays: 0.35,
    zenith: C(0.09, 0.24, 0.68),
    horizon: C(0.62, 0.74, 0.92),
    sunDisc: C(45, 40, 32),
    cloudLit: C(1.25, 1.22, 1.18),
    cloudDark: C(0.5, 0.56, 0.7),
    cloudCover: 0.46,
    stars: 0,
  },
};

const skyFrag = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform vec3 uSunDir, uZenith, uHorizon, uSunDisc, uCloudLit, uCloudDark;
uniform float uCover, uStars;

float hash(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
float noise(vec2 p){
  vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y);
}
float fbm(vec2 p){
  float a=0.5, s=0.0;
  for(int i=0;i<6;i++){ s+=a*noise(p); p=mat2(1.6,1.2,-1.2,1.6)*p; a*=0.5; }
  return s;
}
void main(){
  float phi = (vUv.x - 0.5) * 6.28318530718;
  float th = (vUv.y - 0.5) * 3.14159265359;
  vec3 d = vec3(cos(th)*cos(phi), sin(th), cos(th)*sin(phi));
  float h = max(d.y, 0.0);
  float sd = max(dot(d, uSunDir), 0.0);

  vec3 col = mix(uHorizon, uZenith, pow(h, 0.42));
  // warm the horizon towards the sun, cool it away from it
  float away = 1.0 - max(dot(normalize(d.xz+1e-5), normalize(uSunDir.xz)), 0.0);
  col = mix(col, col*vec3(0.5,0.55,0.9), away*(1.0-h)*0.65);
  col += uHorizon * pow(sd, 8.0) * 0.7 * (1.0 - h*0.6);
  col += uSunDisc * 0.035 * pow(sd, 220.0);

  // stars
  if(uStars > 0.0 && d.y > 0.02){
    vec2 sp = vec2(phi*260.0, th*260.0);
    float s = hash(floor(sp));
    float st = smoothstep(0.992, 1.0, s) * smoothstep(0.45, 0.1, length(fract(sp)-0.5));
    col += vec3(st * 2.2 * uStars) * smoothstep(0.02, 0.25, d.y);
  }

  // sun / moon disc
  float disc = smoothstep(0.99955, 0.99975, dot(d,uSunDir));
  col += uSunDisc * disc;

  // clouds
  if(d.y > 0.0){
    vec2 uv = d.xz / (d.y + 0.14);
    float n = fbm(uv*1.15 + 3.7);
    float n2 = fbm(uv*3.1 + vec2(11.0, 5.0));
    float c = smoothstep(uCover, uCover+0.34, n*0.8 + n2*0.28);
    float nl = fbm(uv*1.15 + 3.7 + normalize(uSunDir.xz)*0.16);
    float lit = clamp((n - nl)*3.5 + 0.45 + pow(sd,4.0)*0.6, 0.0, 1.0);
    vec3 cc = mix(uCloudDark, uCloudLit, lit);
    float fade = smoothstep(0.0, 0.16, d.y);
    col = mix(col, cc, c*fade*0.92);
    col += uSunDisc * disc * (1.0 - c) * 0.0;
  }
  // below horizon: dim ground bounce
  if(d.y < 0.0){
    col = mix(uHorizon*0.35, vec3(0.03,0.028,0.03), clamp(-d.y*6.0,0.0,1.0));
  }
  gl_FragColor = vec4(col, 1.0);
}
`;

export class Sky {
  readonly target: THREE.WebGLRenderTarget;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private pmrem: THREE.PMREMGenerator;
  private mat: THREE.ShaderMaterial;
  private scene = new THREE.Scene();
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  constructor(private renderer: THREE.WebGLRenderer) {
    this.target = new THREE.WebGLRenderTarget(2048, 1024, {
      type: THREE.HalfFloatType,
      depthBuffer: false,
    });
    this.target.texture.mapping = THREE.EquirectangularReflectionMapping;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    const u = () => ({ value: new THREE.Color() });
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uSunDir: { value: new THREE.Vector3() },
        uZenith: u(),
        uHorizon: u(),
        uSunDisc: u(),
        uCloudLit: u(),
        uCloudDark: u(),
        uCover: { value: 0.5 },
        uStars: { value: 0 },
      },
      vertexShader: "varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.0,1.0); }",
      fragmentShader: skyFrag,
    });
    this.scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat));
  }

  render(l: Lighting): { background: THREE.Texture; environment: THREE.Texture } {
    const u = this.mat.uniforms;
    u.uSunDir.value.copy(l.sunDir);
    u.uZenith.value.copy(l.zenith);
    u.uHorizon.value.copy(l.horizon);
    u.uSunDisc.value.copy(l.sunDisc);
    u.uCloudLit.value.copy(l.cloudLit);
    u.uCloudDark.value.copy(l.cloudDark);
    u.uCover.value = l.cloudCover;
    u.uStars.value = l.stars;
    const prev = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.target);
    this.renderer.render(this.scene, this.cam);
    this.renderer.setRenderTarget(prev);
    this.envRT?.dispose();
    this.envRT = this.pmrem.fromEquirectangular(this.target.texture);
    // force the background cube conversion to refresh
    this.target.texture.dispose();
    this.renderer.setRenderTarget(this.target);
    this.renderer.render(this.scene, this.cam);
    this.renderer.setRenderTarget(prev);
    return { background: this.target.texture, environment: this.envRT.texture };
  }

  dispose() {
    this.envRT?.dispose();
    this.target.dispose();
    this.pmrem.dispose();
    this.mat.dispose();
  }
}
